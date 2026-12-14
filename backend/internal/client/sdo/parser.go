package sdo

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"golang.org/x/net/html"

	"pulse-backend/internal/config"
	"pulse-backend/internal/domain"
)

var (
	courseLinkRegex   = regexp.MustCompile(`/course/view\.php\?id=(\d+)`)
	modLinkRegex      = regexp.MustCompile(`/mod/(assign|quiz)/view\.php\?id=(\d+)`)
	ruDateFullRegex     = regexp.MustCompile(`(?i)(\d{1,2})\s+(января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)\s+(\d{4})(?:[^\d]{1,10}(\d{1,2}):(\d{2}))?`)
	numDateFullRegex    = regexp.MustCompile(`(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[^\d]{1,6}(\d{1,2}):(\d{2}))?`)
	descRuDateCueRegex  = regexp.MustCompile(`(?i)(?:(?:срок\s+сдачи|сдать\s+до|сда[её]м\s+до|дедлайн|выполнить\s+до|не\s+позднее)[^\d\n]{0,16}|(?:^|[\s(,;—–-])(?:до|к)\s+)(\d{1,2})\s+(января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)(?:\s+(\d{4}))?(?:[^\d\n]{1,10}(\d{1,2}):(\d{2}))?`)
	descNumDateCueRegex = regexp.MustCompile(`(?i)(?:(?:срок\s+сдачи|сдать\s+до|сда[её]м\s+до|дедлайн|выполнить\s+до|не\s+позднее)[^\d\n]{0,16}|(?:^|[\s(,;—–-])(?:до|к)\s+)(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?(?:[^\d\n]{1,6}(\d{1,2}):(\d{2}))?`)
	devopsBufferRegex   = regexp.MustCompile(`(?i)(?:^|[^а-яa-z])(?:пр|кр)(?:[^а-яa-z]|$)|практическ|контрольн|отч[её]т`)
	pointsSlashRegex     = regexp.MustCompile(`(\d+(?:[.,]\d+)?)\s*(?:/|из)\s*(\d+(?:[.,]\d+)?)`)
	quizFinalGradeRegex  = regexp.MustCompile(`(?i)(?:итоговая\s+оценка\s+за\s+этот\s+тест|высшая\s+оценка)\s*:?\s*(\d+(?:[.,]\d+)?)\s*(?:/|из)\s*(\d+(?:[.,]\d+)?)`)
	quizFeedbackGradeRe  = regexp.MustCompile(`(?i)оценка\s*:?\s*(\d+(?:[.,]\d+)?)\s*(?:/|из)\s*(\d+(?:[.,]\d+)?)`)
	headerMaxPointsRegex = regexp.MustCompile(`(?:/|из)\s*(\d+(?:[.,]\d+)?)`)
	gradeRangeRegex      = regexp.MustCompile(`(\d+(?:[.,]\d+)?)\s*[–—-]\s*(\d+(?:[.,]\d+)?)`)
	singleNumberRegex    = regexp.MustCompile(`^\s*(\d+(?:[.,]\d+)?)\s*$`)
	lateControlRegex     = regexp.MustCompile(`(?i)(кр\s*№?\s*[2-9]|контрольн[а-я]*\s+работ[а-я]*\s*№?\s*[2-9]|пр\s*№?\s*([5-9]|1\d)|итогов|зач[её]т|экзамен|защит|рубежн|проект)`)
	noiseRetakeRegex  = regexp.MustCompile(`(?i)пересдач`)
	noiseForumRegex   = regexp.MustCompile(`(?i)(объявлени|консультацион|новост|форум)`)
	noiseSelfRegex    = regexp.MustCompile(`(?i)(самостоятельн[а-я]*\s+работ|для\s+самостоятельного\s+выполнения|вариант\s*\d*|методическ)`)
	semesterTagRegex  = regexp.MustCompile(`(?i)\[(I|II)\.(\d{2})-(\d{2})\]`)
)

var ruMonths = map[string]time.Month{
	"января":   time.January,
	"февраля":  time.February,
	"марта":    time.March,
	"апреля":   time.April,
	"мая":      time.May,
	"июня":     time.June,
	"июля":     time.July,
	"августа":  time.August,
	"сентября": time.September,
	"октября":  time.October,
	"ноября":   time.November,
	"декабря":  time.December,
}

// Phase1Item holds an assign or quiz discovered on course/view.php.
type Phase1Item struct {
	CourseID         int64
	CourseName       string
	SdoModID         string
	Kind             string // "assign" | "quiz"
	Section          string
	Title            string
	SdoURL           string
	CardDates        []string
	CardDueAt        *time.Time
	OpenAt           *time.Time
	IsCompletedBadge bool
}

// Phase2Details holds exact dates, overrides, submission status, and description extracted from mod/*/view.php.
type Phase2Details struct {
	PageDueAt        *time.Time
	OpenAt           *time.Time
	IsOverride       bool
	DescriptionDueAt *time.Time
	Description      string
	SubmittedAt      *time.Time
	GradedAt         *time.Time
	AnswerStatus     string
	GradingStatus    string
	SubmissionStatus string
	IsCompletedBadge bool
	IsSubmitted      bool
	Points           *float64
	MaxPoints        *float64
}

// GradebookEntry holds gradebook points extracted from /grade/report/user/index.php?id=<courseId>.
type GradebookEntry struct {
	SdoModID  string
	Kind      string
	Points    *float64
	MaxPoints *float64
}

// ComputeIsSubmitted determines whether an SDO activity counts as submitted by the student.
func ComputeIsSubmitted(answerStatus, gradingStatus string, points *float64, isCompletedBadge bool, kind string) bool {
	return domain.ComputeIsSubmitted(answerStatus, gradingStatus, points, isCompletedBadge, kind)
}

// isArchivedSemesterCourse checks whether a course title carries an explicit MIREA semester tag
// (e.g. [I.26-27] or [II.25-26]) that does not match the active academic semester.
// Courses without an explicit semester bracket tag are always kept.
func isArchivedSemesterCourse(courseName string, semesterStart time.Time) bool {
	m := semesterTagRegex.FindStringSubmatch(courseName)
	if len(m) != 4 {
		return false
	}

	ref := semesterStart
	if ref.IsZero() {
		ref = time.Now()
	}
	refMSK := ref.In(config.MoscowLoc)

	var curTerm string
	var curStartYear, curEndYear int
	if refMSK.Month() >= time.August {
		curTerm = "I"
		curStartYear = refMSK.Year() % 100
		curEndYear = (refMSK.Year() + 1) % 100
	} else {
		curTerm = "II"
		curStartYear = (refMSK.Year() - 1) % 100
		curEndYear = refMSK.Year() % 100
	}

	tagTerm := strings.ToUpper(m[1])
	tagStartYear, err1 := strconv.Atoi(m[2])
	tagEndYear, err2 := strconv.Atoi(m[3])
	if err1 != nil || err2 != nil {
		return false
	}

	return tagTerm != curTerm || tagStartYear != curStartYear || tagEndYear != curEndYear
}

// ParseEnrolledCourseIDs discovers course IDs linked from Moodle /my/.
func ParseEnrolledCourseIDs(htmlBody string) []int64 {
	seen := make(map[int64]bool)
	var ids []int64
	for _, m := range courseLinkRegex.FindAllStringSubmatch(htmlBody, -1) {
		id, err := strconv.ParseInt(m[1], 10, 64)
		if err != nil || id <= 1 || seen[id] {
			continue
		}
		seen[id] = true
		ids = append(ids, id)
	}
	return ids
}

// ParseCoursePage extracts assign and quiz activities from course/view.php HTML, filtering out non-graded noise.
func ParseCoursePage(htmlBody string, courseID int64, sdoBase string, semesterStart time.Time) (string, []Phase1Item, error) {
	doc, err := html.Parse(strings.NewReader(htmlBody))
	if err != nil {
		return "", nil, err
	}

	courseName := extractCourseTitle(doc)
	var items []Phase1Item
	seenMod := make(map[string]bool)

	var walkSections func(n *html.Node, curSection string)
	walkSections = func(n *html.Node, curSection string) {
		if n.Type == html.ElementNode {
			if hasClass(n, "section") {
				if secTitle := extractSectionName(n); secTitle != "" {
					curSection = secTitle
				}
			}
			if hasClass(n, "activity") {
				if item, ok := parseActivityNode(n, courseID, courseName, curSection, sdoBase, semesterStart); ok {
					if !seenMod[item.SdoModID] {
						seenMod[item.SdoModID] = true
						items = append(items, item)
					}
				}
				return
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walkSections(c, curSection)
		}
	}
	walkSections(doc, "Общее")

	// Fallback: if course theme lacks .activity classes, scan direct links to mod/assign & mod/quiz.
	if len(items) == 0 {
		items = fallbackScanModLinks(doc, courseID, courseName, sdoBase, seenMod)
	}

	return courseName, items, nil
}

// ParseActivityPage extracts Phase-2 exact dates, Group Overrides, submission status, points, and intro dates.
func ParseActivityPage(htmlBody string, kind string, semesterStart time.Time) Phase2Details {
	var details Phase2Details
	doc, err := html.Parse(strings.NewReader(htmlBody))
	if err != nil {
		return details
	}

	lowHTML := strings.ToLower(htmlBody)
	if strings.Contains(lowHTML, "переопределен") || strings.Contains(lowHTML, "group override") || strings.Contains(lowHTML, "user override") {
		details.IsOverride = true
	}

	// Parse key-value tables (submissionstatustable, generaltable, quizinfo; excluding multi-column quizattemptsummary).
	rows := extractTableRows(doc)
	var lastModifiedAt *time.Time
	for _, row := range rows {
		label := strings.ToLower(strings.TrimSpace(row[0]))
		val := strings.TrimSpace(row[1])
		if val == "" {
			continue
		}

		switch {
		case strings.Contains(label, "состояние оценивания") ||
			strings.Contains(label, "grading status"):
			details.GradingStatus = val
		case strings.Contains(label, "состояние ответа") ||
			strings.Contains(label, "submission status"):
			details.AnswerStatus = val
		case strings.Contains(label, "оценено в") ||
			strings.Contains(label, "graded on"):
			if dt := ParseMoodleDateTime(val, semesterStart, 12, 0); dt != nil {
				details.GradedAt = dt
			}
		case strings.Contains(label, "время последнего изменения") ||
			strings.Contains(label, "последнее изменение") ||
			strings.Contains(label, "последнее обновление") ||
			strings.Contains(label, "дата изменения") ||
			strings.Contains(label, "last modified"):
			if dt := ParseMoodleDateTime(val, semesterStart, 12, 0); dt != nil {
				lastModifiedAt = dt
			}
		case strings.Contains(label, "завершено") ||
			strings.Contains(label, "completed"):
			if dt := ParseMoodleDateTime(val, semesterStart, 12, 0); dt != nil {
				details.SubmittedAt = dt
			}
		case strings.Contains(label, "открыто") ||
			strings.Contains(label, "открывается") ||
			strings.Contains(label, "тест откроется") ||
			strings.Contains(label, "opened"):
			if dt := ParseMoodleDateTime(val, semesterStart, 0, 0); dt != nil {
				details.OpenAt = dt
			}
		case strings.Contains(label, "последний срок сдачи") ||
			strings.Contains(label, "срок сдачи") ||
			strings.Contains(label, "due date") ||
			strings.Contains(label, "тест закроется") ||
			strings.Contains(label, "закрывается") ||
			strings.Contains(label, "закрыт") ||
			strings.Contains(label, "closes"):
			if dt := ParseMoodleDateTime(val, semesterStart, 23, 55); dt != nil {
				details.PageDueAt = dt
			}
			if strings.Contains(label, "переопределен") || strings.Contains(val, "переопределен") {
				details.IsOverride = true
			}
		case strings.Contains(label, "оценка") ||
			strings.Contains(label, "grade") ||
			strings.Contains(label, "балл"):
			if pts, maxPts, ok := parsePoints(val); ok {
				details.Points = &pts
				if maxPts > 0 {
					details.MaxPoints = &maxPts
				}
			}
		}
	}

	// Parse multi-column quiz attempt summary and final quiz grade blocks.
	parseQuizAttempts(doc, semesterStart, &details)

	// Official Moodle 4 activity header dates (.activity-dates / data-region="activity-information").
	for _, line := range extractActivityInfoDates(doc) {
		lowLine := strings.ToLower(line)
		if strings.Contains(lowLine, "последнее изменение") ||
			strings.Contains(lowLine, "последнее обновление") ||
			strings.Contains(lowLine, "дата изменения") ||
			strings.Contains(lowLine, "last modified") {
			continue
		}
		if strings.Contains(lowLine, "открыто:") ||
			strings.Contains(lowLine, "открывается:") ||
			strings.Contains(lowLine, "откроется:") ||
			strings.Contains(lowLine, "opened:") {
			if details.OpenAt == nil {
				details.OpenAt = ParseMoodleDateTime(line, semesterStart, 0, 0)
			}
			continue
		}
		if details.PageDueAt == nil &&
			(strings.Contains(lowLine, "срок сдачи") ||
				strings.Contains(lowLine, "закрывается") ||
				strings.Contains(lowLine, "закроется") ||
				strings.Contains(lowLine, "due:") ||
				strings.Contains(lowLine, "closes:")) {
			if dt := ParseMoodleDateTime(line, semesterStart, 23, 55); dt != nil {
				details.PageDueAt = dt
			}
		}
	}

	// For quizinfo paragraphs (Moodle quizzes often render "Тест закроется: ..." in .quizinfo <p> tags).
	if details.PageDueAt == nil {
		for _, line := range extractQuizInfoLines(doc) {
			if isNoiseDateLine(line) {
				continue
			}
			lowLine := strings.ToLower(line)
			if strings.Contains(lowLine, "закроется") ||
				strings.Contains(lowLine, "закрывается") ||
				strings.Contains(lowLine, "закрыт") ||
				strings.Contains(lowLine, "closes") ||
				strings.Contains(lowLine, "срок сдачи") {
				if dt := ParseMoodleDateTime(line, semesterStart, 23, 55); dt != nil {
					details.PageDueAt = dt
					break
				}
			}
		}
	}

	// Assign SubmittedAt from Last Modified ONLY when AnswerStatus indicates an active submission.
	if details.SubmittedAt == nil && lastModifiedAt != nil && domain.IsActiveSubmissionStatus(details.AnswerStatus) {
		details.SubmittedAt = lastModifiedAt
	}
	if details.SubmittedAt == nil && details.GradedAt != nil && details.Points != nil && *details.Points > 0 {
		details.SubmittedAt = details.GradedAt
	}

	details.SubmissionStatus = domain.FormatSubmissionStatus(details.AnswerStatus, details.GradingStatus)
	details.IsSubmitted = domain.ComputeIsSubmitted(details.AnswerStatus, details.GradingStatus, details.Points, details.IsCompletedBadge, kind)

	// Extract description (#intro / .activity-description / .intro) excluding attachments/modification timestamps,
	// and check for explicit deadline-cued inline hints only.
	introLines := extractIntroLines(doc)
	if len(introLines) > 0 {
		details.Description = strings.Join(introLines, " ")
		details.DescriptionDueAt = ParseDescriptionDueDate(strings.Join(introLines, "\n"), semesterStart)
	}

	return details
}

// MergePhase1And2 applies strict dueSource priority, stale date detection, and strategy defaults.
func MergePhase1And2(p1 Phase1Item, p2 *Phase2Details, semesterStart, now time.Time) domain.SdoActivity {
	act := domain.SdoActivity{
		CourseID:   p1.CourseID,
		CourseName: p1.CourseName,
		SdoModID:   p1.SdoModID,
		Kind:       p1.Kind,
		Section:    p1.Section,
		Title:      p1.Title,
		OpenAt:     p1.OpenAt,
		SdoURL:     p1.SdoURL,
		Strategy:   InferStrategy(p1.CourseName, p1.Title),
		UpdatedAt:  now,
	}

	var due *time.Time
	var source domain.DueSource = domain.DueSourceScheduleRule

	if p2 != nil {
		act.Description = p2.Description
		act.SubmittedAt = p2.SubmittedAt
		act.GradedAt = p2.GradedAt
		act.AnswerStatus = p2.AnswerStatus
		act.GradingStatus = p2.GradingStatus
		act.SubmissionStatus = p2.SubmissionStatus
		act.Points = p2.Points
		act.MaxPoints = p2.MaxPoints
		if p2.OpenAt != nil {
			act.OpenAt = p2.OpenAt
		}

		switch {
		case p2.PageDueAt != nil && p2.IsOverride:
			due = p2.PageDueAt
			source = domain.DueSourceAssignOverride
		case p2.PageDueAt != nil:
			due = p2.PageDueAt
			if p1.Kind == "quiz" {
				source = domain.DueSourceQuizPage
			} else {
				source = domain.DueSourceAssignPage
			}
		case p2.DescriptionDueAt != nil:
			due = p2.DescriptionDueAt
			source = domain.DueSourceDescriptionText
		case p1.CardDueAt != nil:
			due = p1.CardDueAt
			source = domain.DueSourceCourseCard
		default:
			source = domain.DueSourceScheduleRule
		}
	} else if p1.CardDueAt != nil {
		due = p1.CardDueAt
		source = domain.DueSourceCourseCard
	}

	act.SdoDueAt = due
	act.DueSource = source

	if IsStaleSdoDate(act.Title, act.Section, act.SdoDueAt, semesterStart) {
		act.IsStaleSdoDue = true
		act.DueSource = domain.DueSourceScheduleRule
	}

	completedBadge := p1.IsCompletedBadge || (p2 != nil && p2.IsCompletedBadge)
	act.IsSubmitted = domain.ComputeIsSubmitted(act.AnswerStatus, act.GradingStatus, act.Points, completedBadge, act.Kind)

	return act
}

// IsStaleSdoDate detects copied/stale SDO deadlines near semester start on late/final controls.
func IsStaleSdoDate(title, section string, sdoDueAt *time.Time, semesterStart time.Time) bool {
	if sdoDueAt == nil || semesterStart.IsZero() {
		return false
	}
	cutoff := semesterStart.In(config.MoscowLoc).AddDate(0, 0, 14)
	if sdoDueAt.In(config.MoscowLoc).After(cutoff) {
		return false
	}
	combined := title + " " + section
	return lateControlRegex.MatchString(combined)
}

// IsNoiseActivity enforces smart-deadlines-rules Section 2.5 noise filtering.
func IsNoiseActivity(kind, title, rawURL string, hasExplicitDue bool) bool {
	lowTitle := strings.ToLower(strings.TrimSpace(title))
	lowURL := strings.ToLower(strings.TrimSpace(rawURL))
	if lowTitle == "" {
		return true
	}

	// Retakes are always excluded from primary deadline flow by default.
	if noiseRetakeRegex.MatchString(lowTitle) {
		return true
	}

	// Non-graded Moodle modules are excluded.
	switch kind {
	case "assign", "quiz":
	default:
		return true
	}

	if strings.HasSuffix(lowURL, ".pdf") || strings.Contains(lowURL, "/mod/resource/") || strings.Contains(lowURL, "/mod/folder/") {
		return true
	}

	if !hasExplicitDue {
		if noiseForumRegex.MatchString(lowTitle) || noiseSelfRegex.MatchString(lowTitle) {
			return true
		}
	}

	return false
}

// InferStrategy selects the default alignment strategy for a subject/work per smart-deadlines-rules Section 3.4.
func InferStrategy(courseName, title string) domain.AlignmentStrategy {
	lowCourse := strings.ToLower(courseName)
	lowTitle := strings.ToLower(title)

	switch {
	case strings.Contains(lowCourse, "фреймворк"):
		return domain.StrategyEveryNthPR
	case strings.Contains(lowCourse, "трехмер") || strings.Contains(lowCourse, "трёхмер") || strings.Contains(lowCourse, "3d"):
		return domain.StrategySplitSemesterWindow
	case strings.Contains(lowCourse, "создание программного обеспечения") || strings.Contains(lowCourse, "спо"):
		if strings.Contains(lowTitle, "этап") {
			return domain.StrategyProjectMilestones
		}
	case strings.Contains(lowCourse, "девопс") || strings.Contains(lowCourse, "devops"):
		if devopsBufferRegex.MatchString(lowTitle) {
			return domain.StrategyBufferMinus7D
		}
	}
	return domain.StrategyOnOrBeforeClass
}

// ParseMoodleDateTime parses Russian or numeric Moodle date strings in Europe/Moscow.
func ParseMoodleDateTime(text string, semesterStart time.Time, defHour, defMin int) *time.Time {
	s := strings.TrimSpace(text)
	if s == "" {
		return nil
	}
	if m := ruDateFullRegex.FindStringSubmatch(s); len(m) >= 4 {
		day, _ := strconv.Atoi(m[1])
		month := ruMonths[strings.ToLower(m[2])]
		year, _ := strconv.Atoi(m[3])
		h, min := defHour, defMin
		if len(m) >= 6 && m[4] != "" && m[5] != "" {
			h, _ = strconv.Atoi(m[4])
			min, _ = strconv.Atoi(m[5])
		}
		if month != 0 && day >= 1 && day <= 31 {
			t := time.Date(year, month, day, h, min, 0, 0, config.MoscowLoc)
			return &t
		}
	}
	if m := numDateFullRegex.FindStringSubmatch(s); len(m) >= 4 {
		day, _ := strconv.Atoi(m[1])
		month, _ := strconv.Atoi(m[2])
		year, _ := strconv.Atoi(m[3])
		h, min := defHour, defMin
		if len(m) >= 6 && m[4] != "" && m[5] != "" {
			h, _ = strconv.Atoi(m[4])
			min, _ = strconv.Atoi(m[5])
		}
		if month >= 1 && month <= 12 && day >= 1 && day <= 31 {
			t := time.Date(year, time.Month(month), day, h, min, 0, 0, config.MoscowLoc)
			return &t
		}
	}
	return nil
}

// ParseDescriptionDueDate extracts inline deadlines from #intro / .activity-description text.
// Only dates explicitly preceded by a deadline cue (e.g. "сдать до 18.12.2026", "до 20 декабря")
// are accepted; bare standalone dates/timestamps and modification/opened lines are ignored.
func ParseDescriptionDueDate(text string, semesterStart time.Time) *time.Time {
	var cleanLines []string
	for _, rawLine := range strings.Split(text, "\n") {
		line := strings.Join(strings.Fields(rawLine), " ")
		if line == "" || isNoiseDateLine(line) {
			continue
		}
		cleanLines = append(cleanLines, line)
	}
	if len(cleanLines) == 0 {
		return nil
	}
	cleaned := strings.Join(cleanLines, "\n")

	baseYear := semesterStart.In(config.MoscowLoc).Year()
	if baseYear < 2020 {
		baseYear = 2026
	}
	inferYear := func(m time.Month) int {
		if m < time.August {
			return baseYear + 1
		}
		return baseYear
	}

	if m := descRuDateCueRegex.FindStringSubmatch(cleaned); len(m) >= 3 {
		day, _ := strconv.Atoi(m[1])
		month := ruMonths[strings.ToLower(m[2])]
		year := inferYear(month)
		if len(m) >= 4 && m[3] != "" {
			year, _ = strconv.Atoi(m[3])
		}
		h, min := 23, 55
		if len(m) >= 6 && m[4] != "" && m[5] != "" {
			h, _ = strconv.Atoi(m[4])
			min, _ = strconv.Atoi(m[5])
		}
		if month != 0 && day >= 1 && day <= 31 {
			t := time.Date(year, month, day, h, min, 0, 0, config.MoscowLoc)
			return &t
		}
	}
	if m := descNumDateCueRegex.FindStringSubmatch(cleaned); len(m) >= 3 {
		day, _ := strconv.Atoi(m[1])
		monInt, _ := strconv.Atoi(m[2])
		if monInt >= 1 && monInt <= 12 && day >= 1 && day <= 31 {
			year := inferYear(time.Month(monInt))
			if len(m) >= 4 && m[3] != "" {
				year, _ = strconv.Atoi(m[3])
			}
			h, min := 23, 55
			if len(m) >= 6 && m[4] != "" && m[5] != "" {
				h, _ = strconv.Atoi(m[4])
				min, _ = strconv.Atoi(m[5])
			}
			t := time.Date(year, time.Month(monInt), day, h, min, 0, 0, config.MoscowLoc)
			return &t
		}
	}
	return nil
}

func isNoiseDateLine(line string) bool {
	low := strings.ToLower(line)
	return strings.Contains(low, "последнее изменение") ||
		strings.Contains(low, "последнее обновление") ||
		strings.Contains(low, "дата изменения") ||
		strings.Contains(low, "last modified") ||
		strings.Contains(low, "открыто:") ||
		strings.Contains(low, "открывается:") ||
		strings.Contains(low, "opened:")
}

func parseActivityNode(n *html.Node, courseID int64, courseName, section, sdoBase string, semesterStart time.Time) (Phase1Item, bool) {
	classes := strings.Fields(attrVal(n, "class"))
	kind := ""
	for _, c := range classes {
		switch c {
		case "assign":
			kind = "assign"
		case "quiz":
			kind = "quiz"
		case "resource", "folder", "forum", "url", "page", "label":
			return Phase1Item{}, false
		}
	}

	link := findFirstAnchor(n)
	if link == nil {
		return Phase1Item{}, false
	}
	href := attrVal(link, "href")
	if m := modLinkRegex.FindStringSubmatch(href); len(m) == 3 {
		kind = m[1]
	}
	if kind != "assign" && kind != "quiz" {
		return Phase1Item{}, false
	}

	modID := extractModID(href)
	if modID == "" {
		return Phase1Item{}, false
	}

	title := extractInstanceName(link)
	if title == "" {
		title = strings.Join(strings.Fields(nodeText(link)), " ")
	}
	title = cleanActivityTitle(title)

	cardDates := extractActivityDates(n)
	var cardDue, openAt *time.Time
	for _, line := range cardDates {
		low := strings.ToLower(line)
		if (strings.Contains(low, "срок") || strings.Contains(low, "закроется") || strings.Contains(low, "закрыт") || strings.Contains(low, "due") || strings.Contains(low, "closes")) && cardDue == nil {
			cardDue = ParseMoodleDateTime(line, semesterStart, 23, 55)
		}
		if (strings.Contains(low, "открыто") || strings.Contains(low, "откроется") || strings.Contains(low, "opened")) && openAt == nil {
			openAt = ParseMoodleDateTime(line, semesterStart, 0, 0)
		}
	}

	if IsNoiseActivity(kind, title, href, cardDue != nil) {
		return Phase1Item{}, false
	}

	fullURL := href
	if !strings.HasPrefix(fullURL, "http") {
		fullURL = fmt.Sprintf("%s/mod/%s/view.php?id=%s", strings.TrimRight(sdoBase, "/"), kind, modID)
	}

	return Phase1Item{
		CourseID:         courseID,
		CourseName:       courseName,
		SdoModID:         modID,
		Kind:             kind,
		Section:          section,
		Title:            title,
		SdoURL:           fullURL,
		CardDates:        cardDates,
		CardDueAt:        cardDue,
		OpenAt:           openAt,
		IsCompletedBadge: hasCompletedBadge(n),
	}, true
}

func fallbackScanModLinks(doc *html.Node, courseID int64, courseName, sdoBase string, seen map[string]bool) []Phase1Item {
	var out []Phase1Item
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.ElementNode && n.Data == "a" {
			href := attrVal(n, "href")
			if m := modLinkRegex.FindStringSubmatch(href); len(m) == 3 {
				kind, modID := m[1], m[2]
				if !seen[modID] {
					title := cleanActivityTitle(strings.Join(strings.Fields(nodeText(n)), " "))
					if !IsNoiseActivity(kind, title, href, false) {
						seen[modID] = true
						fullURL := href
						if !strings.HasPrefix(fullURL, "http") {
							fullURL = fmt.Sprintf("%s/mod/%s/view.php?id=%s", strings.TrimRight(sdoBase, "/"), kind, modID)
						}
						out = append(out, Phase1Item{
							CourseID:   courseID,
							CourseName: courseName,
							SdoModID:   modID,
							Kind:       kind,
							Section:    "Общее",
							Title:      title,
							SdoURL:     fullURL,
						})
					}
				}
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(doc)
	return out
}

func cleanActivityTitle(raw string) string {
	s := strings.Join(strings.Fields(raw), " ")
	for _, suffix := range []string{" Задание", " Тест"} {
		if strings.HasSuffix(strings.ToLower(s), strings.ToLower(suffix)) {
			s = strings.TrimSpace(s[:len(s)-len(suffix)])
		}
	}
	return s
}

func extractCourseTitle(doc *html.Node) string {
	if h1 := findTextByClass(doc, "page-header-headings"); h1 != "" {
		return h1
	}
	if h1 := findTextByTag(doc, "h1"); h1 != "" {
		return h1
	}
	return findTextByTag(doc, "title")
}

func extractSectionName(secNode *html.Node) string {
	return findTextByClass(secNode, "sectionname")
}

func extractInstanceName(linkNode *html.Node) string {
	if name := findTextByClass(linkNode, "instancename"); name != "" {
		return name
	}
	return ""
}

func extractActivityDates(actNode *html.Node) []string {
	var lines []string
	var walk func(*html.Node, bool)
	walk = func(n *html.Node, inDates bool) {
		if n.Type == html.ElementNode {
			if hasClass(n, "activity-dates") || hasClass(n, "activitydate") || hasClass(n, "dates") {
				inDates = true
			}
			if inDates && (n.Data == "div" || n.Data == "span" || n.Data == "p") {
				if txt := strings.Join(strings.Fields(directTextOrLeaf(n)), " "); txt != "" {
					lines = append(lines, txt)
				}
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c, inDates)
		}
	}
	walk(actNode, false)
	if len(lines) == 0 {
		if block := findTextByClass(actNode, "activity-dates"); block != "" {
			lines = append(lines, block)
		}
	}
	return lines
}

func extractTableRows(doc *html.Node) [][2]string {
	var rows [][2]string
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.ElementNode && n.Data == "table" && hasClass(n, "quizattemptsummary") {
			return
		}
		if n.Type == html.ElementNode && n.Data == "tr" {
			var cells []string
			for c := n.FirstChild; c != nil; c = c.NextSibling {
				if c.Type == html.ElementNode && (c.Data == "th" || c.Data == "td") {
					cells = append(cells, strings.Join(strings.Fields(nodeText(c)), " "))
				}
			}
			if len(cells) >= 2 {
				rows = append(rows, [2]string{cells[0], cells[1]})
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(doc)
	return rows
}

func parseQuizAttempts(doc *html.Node, semesterStart time.Time, details *Phase2Details) {
	// 1. Parse multi-column table.quizattemptsummary
	var walkTables func(*html.Node)
	walkTables = func(n *html.Node) {
		if n.Type == html.ElementNode && n.Data == "table" && hasClass(n, "quizattemptsummary") {
			parseQuizAttemptTable(n, semesterStart, details)
			return
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walkTables(c)
		}
	}
	walkTables(doc)

	// 2. Parse final quiz grade from #feedback, .quizgradefeedback, or full document text.
	var candidates []string
	if fb := findByID(doc, "feedback"); fb != nil {
		candidates = append(candidates, strings.Join(strings.Fields(nodeText(fb)), " "))
	}
	if qgf := findFirstByClass(doc, "quizgradefeedback"); qgf != nil {
		candidates = append(candidates, strings.Join(strings.Fields(nodeText(qgf)), " "))
	}
	for _, txt := range candidates {
		if pts, maxPts, ok := matchQuizGradeText(txt, true); ok {
			details.Points = &pts
			if maxPts > 0 {
				details.MaxPoints = &maxPts
			}
			return
		}
	}

	fullText := strings.Join(strings.Fields(nodeText(doc)), " ")
	if pts, maxPts, ok := matchQuizGradeText(fullText, false); ok {
		details.Points = &pts
		if maxPts > 0 {
			details.MaxPoints = &maxPts
		}
	}
}

func matchQuizGradeText(txt string, allowShortGradeLabel bool) (float64, float64, bool) {
	if m := quizFinalGradeRegex.FindStringSubmatch(txt); len(m) >= 3 {
		pts, err1 := parseFloatComma(m[1])
		maxPts, err2 := parseFloatComma(m[2])
		if err1 == nil && err2 == nil {
			return pts, maxPts, true
		}
	}
	if allowShortGradeLabel {
		if m := quizFeedbackGradeRe.FindStringSubmatch(txt); len(m) >= 3 {
			pts, err1 := parseFloatComma(m[1])
			maxPts, err2 := parseFloatComma(m[2])
			if err1 == nil && err2 == nil {
				return pts, maxPts, true
			}
		}
	}
	return 0, 0, false
}

func parseQuizAttemptTable(table *html.Node, semesterStart time.Time, details *Phase2Details) {
	stateCol := -1
	gradeCol := -1
	marksCol := -1
	var gradeHeaderMax, marksHeaderMax float64

	var headerCells []string
	var bodyRows [][]string

	var walk func(*html.Node, bool)
	walk = func(n *html.Node, inThead bool) {
		if n.Type == html.ElementNode {
			switch n.Data {
			case "thead":
				inThead = true
			case "tbody":
				inThead = false
			case "tr":
				var cells []string
				allTH := true
				for c := n.FirstChild; c != nil; c = c.NextSibling {
					if c.Type == html.ElementNode && (c.Data == "th" || c.Data == "td") {
						if c.Data == "td" {
							allTH = false
						}
						cells = append(cells, strings.Join(strings.Fields(nodeText(c)), " "))
					}
				}
				if len(cells) > 0 {
					if (inThead || allTH) && len(headerCells) == 0 {
						headerCells = cells
					} else {
						bodyRows = append(bodyRows, cells)
					}
				}
				return
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c, inThead)
		}
	}
	walk(table, false)

	for i, h := range headerCells {
		low := strings.ToLower(h)
		switch {
		case strings.Contains(low, "состояние") || strings.Contains(low, "state"):
			stateCol = i
		case strings.Contains(low, "оценка") || strings.Contains(low, "grade"):
			gradeCol = i
			if m := headerMaxPointsRegex.FindStringSubmatch(h); len(m) >= 2 {
				if v, err := parseFloatComma(m[1]); err == nil && v > 0 {
					gradeHeaderMax = v
				}
			}
		case strings.Contains(low, "балл") || strings.Contains(low, "marks"):
			marksCol = i
			if m := headerMaxPointsRegex.FindStringSubmatch(h); len(m) >= 2 {
				if v, err := parseFloatComma(m[1]); err == nil && v > 0 {
					marksHeaderMax = v
				}
			}
		}
	}

	for _, row := range bodyRows {
		// Check state cell (or scan all cells if header not matched).
		checkState := func(cell string) {
			low := strings.ToLower(cell)
			if strings.Contains(low, "завершен") || strings.Contains(low, "finished") {
				details.AnswerStatus = "Завершено"
				if dt := ParseMoodleDateTime(cell, semesterStart, 12, 0); dt != nil {
					if details.SubmittedAt == nil || dt.After(*details.SubmittedAt) {
						details.SubmittedAt = dt
					}
				}
			}
		}
		if stateCol >= 0 && stateCol < len(row) {
			checkState(row[stateCol])
		} else {
			for _, cell := range row {
				checkState(cell)
			}
		}

		// Extract grade/marks from gradeCol (preferred) or marksCol.
		tryGradeCell := func(idx int, headerMax float64) bool {
			if idx < 0 || idx >= len(row) {
				return false
			}
			cell := strings.TrimSpace(row[idx])
			if cell == "" || cell == "-" || cell == "–" || cell == "—" {
				return false
			}
			if pts, maxPts, ok := parsePoints(cell); ok {
				if details.Points == nil || pts > *details.Points {
					p := pts
					details.Points = &p
					if maxPts > 0 {
						mp := maxPts
						details.MaxPoints = &mp
					}
				}
				return true
			}
			if m := singleNumberRegex.FindStringSubmatch(cell); len(m) >= 2 {
				if pts, err := parseFloatComma(m[1]); err == nil {
					if details.Points == nil || pts > *details.Points {
						p := pts
						details.Points = &p
						if headerMax > 0 {
							mp := headerMax
							details.MaxPoints = &mp
						}
					}
					return true
				}
			}
			return false
		}

		if !tryGradeCell(gradeCol, gradeHeaderMax) {
			tryGradeCell(marksCol, marksHeaderMax)
		}
	}
}

func hasCompletedBadge(actNode *html.Node) bool {
	found := false
	var walk func(*html.Node, bool)
	walk = func(n *html.Node, inComp bool) {
		if found {
			return
		}
		if n.Type == html.ElementNode {
			region := strings.ToLower(strings.TrimSpace(attrVal(n, "data-region")))
			if region == "completion-info" || hasClass(n, "completion-info") {
				inComp = true
			}
			if inComp {
				txt := strings.ToLower(strings.Join(strings.Fields(nodeText(n)), " "))
				if txt != "" {
					if strings.Contains(txt, "не выполнено") ||
						strings.Contains(txt, "to do") ||
						strings.Contains(txt, "отметить как выполненное") ||
						strings.Contains(txt, "mark as done") {
						return
					}
					if strings.Contains(txt, "выполнено") || containsWord(txt, "done") {
						found = true
						return
					}
				}
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c, inComp)
		}
	}
	walk(actNode, false)
	return found
}

func containsWord(s, word string) bool {
	for _, f := range strings.FieldsFunc(s, func(r rune) bool {
		return !(r >= 'a' && r <= 'z' || r >= 'а' && r <= 'я' || r == 'ё' || r >= '0' && r <= '9')
	}) {
		if f == word {
			return true
		}
	}
	return false
}

// ParseCourseGradebook parses /grade/report/user/index.php?id=<courseId> HTML and returns
// a map of sdoModID -> GradebookEntry for assign/quiz rows.
func ParseCourseGradebook(htmlBody string) map[string]GradebookEntry {
	out := make(map[string]GradebookEntry)
	doc, err := html.Parse(strings.NewReader(htmlBody))
	if err != nil {
		return out
	}

	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.ElementNode && n.Data == "tr" {
			var modID, kind string
			var findModLink func(*html.Node)
			findModLink = func(cur *html.Node) {
				if modID != "" {
					return
				}
				if cur.Type == html.ElementNode && cur.Data == "a" {
					if m := modLinkRegex.FindStringSubmatch(attrVal(cur, "href")); len(m) == 3 {
						kind, modID = m[1], m[2]
						return
					}
				}
				for c := cur.FirstChild; c != nil; c = c.NextSibling {
					findModLink(c)
				}
			}
			findModLink(n)

			if modID != "" {
				var pts, maxPts *float64
				for c := n.FirstChild; c != nil; c = c.NextSibling {
					if c.Type != html.ElementNode || c.Data != "td" {
						continue
					}
					cls := strings.ToLower(attrVal(c, "class"))
					txt := strings.TrimSpace(strings.Join(strings.Fields(nodeText(c)), " "))
					if txt == "" || txt == "-" || txt == "–" || txt == "—" {
						continue
					}

					isGradeCol := strings.Contains(cls, "column-grade")
					isRangeCol := strings.Contains(cls, "column-range")

					if isRangeCol {
						if m := gradeRangeRegex.FindStringSubmatch(txt); len(m) >= 3 {
							if hi, err := parseFloatComma(m[2]); err == nil && hi > 0 {
								v := hi
								maxPts = &v
							}
						}
						continue
					}

					if isGradeCol {
						if p, mp, ok := parsePoints(txt); ok {
							pv := p
							pts = &pv
							if mp > 0 {
								mpv := mp
								maxPts = &mpv
							}
						} else if m := singleNumberRegex.FindStringSubmatch(txt); len(m) >= 2 {
							if p, err := parseFloatComma(m[1]); err == nil {
								pv := p
								pts = &pv
							}
						}
						continue
					}

					// Fallback for gradebook tables without explicit column-grade / column-range classes.
					if maxPts == nil {
						if m := gradeRangeRegex.FindStringSubmatch(txt); len(m) >= 3 && !strings.Contains(txt, "%") {
							if hi, err := parseFloatComma(m[2]); err == nil && hi > 0 {
								v := hi
								maxPts = &v
								continue
							}
						}
					}
					if pts == nil && !strings.Contains(cls, "column-weight") && !strings.Contains(cls, "column-percentage") && !strings.Contains(txt, "%") {
						if p, mp, ok := parsePoints(txt); ok {
							pv := p
							pts = &pv
							if mp > 0 && maxPts == nil {
								mpv := mp
								maxPts = &mpv
							}
						} else if m := singleNumberRegex.FindStringSubmatch(txt); len(m) >= 2 {
							if p, err := parseFloatComma(m[1]); err == nil {
								pv := p
								pts = &pv
							}
						}
					}
				}

				if pts != nil || maxPts != nil {
					out[modID] = GradebookEntry{
						SdoModID:  modID,
						Kind:      kind,
						Points:    pts,
						MaxPoints: maxPts,
					}
				}
			}
			return
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(doc)
	return out
}

func parseFloatComma(s string) (float64, error) {
	return strconv.ParseFloat(strings.ReplaceAll(strings.TrimSpace(s), ",", "."), 64)
}

func extractActivityInfoDates(doc *html.Node) []string {
	var lines []string
	var walk func(*html.Node, bool)
	walk = func(n *html.Node, inDates bool) {
		if isSkippedAttachmentNode(n) {
			return
		}
		if n.Type == html.ElementNode {
			region := strings.ToLower(strings.TrimSpace(attrVal(n, "data-region")))
			if hasClass(n, "activity-dates") || hasClass(n, "activitydate") ||
				region == "activity-information" || region == "activity-dates" {
				inDates = true
			}
			if inDates && (n.Data == "div" || n.Data == "span" || n.Data == "p" || n.Data == "li") {
				if txt := strings.Join(strings.Fields(directTextOrLeaf(n)), " "); txt != "" {
					lines = append(lines, txt)
				}
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c, inDates)
		}
	}
	walk(doc, false)
	return lines
}

func extractQuizInfoLines(doc *html.Node) []string {
	var out []string
	var walk func(*html.Node, bool)
	walk = func(n *html.Node, inQuizInfo bool) {
		if isSkippedAttachmentNode(n) {
			return
		}
		if n.Type == html.ElementNode {
			if hasClass(n, "quizinfo") {
				inQuizInfo = true
			}
			if inQuizInfo && n.Data == "p" {
				if txt := strings.Join(strings.Fields(nodeText(n)), " "); txt != "" {
					out = append(out, txt)
				}
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c, inQuizInfo)
		}
	}
	walk(doc, false)
	return out
}

func extractIntroLines(doc *html.Node) []string {
	var target *html.Node
	if n := findByID(doc, "intro"); n != nil {
		target = n
	}
	if target == nil {
		for _, cls := range []string{"activity-description", "intro"} {
			if n := findFirstByClass(doc, cls); n != nil {
				target = n
				break
			}
		}
	}
	if target == nil {
		return nil
	}
	rawLines := nodeTextLines(target)
	out := make([]string, 0, len(rawLines))
	for _, line := range rawLines {
		if isNoiseDateLine(line) {
			continue
		}
		out = append(out, line)
	}
	return out
}

func findFirstByClass(root *html.Node, cls string) *html.Node {
	var found *html.Node
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if found != nil || isSkippedAttachmentNode(n) {
			return
		}
		if n.Type == html.ElementNode && hasClass(n, cls) {
			found = n
			return
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(root)
	return found
}

func parsePoints(val string) (float64, float64, bool) {
	m := pointsSlashRegex.FindStringSubmatch(val)
	if len(m) >= 3 {
		pts, err1 := strconv.ParseFloat(strings.ReplaceAll(m[1], ",", "."), 64)
		maxPts, err2 := strconv.ParseFloat(strings.ReplaceAll(m[2], ",", "."), 64)
		if err1 == nil && err2 == nil {
			return pts, maxPts, true
		}
	}
	return 0, 0, false
}

func extractModID(href string) string {
	if m := modLinkRegex.FindStringSubmatch(href); len(m) == 3 {
		return m[2]
	}
	return ""
}

func findFirstAnchor(root *html.Node) *html.Node {
	var found *html.Node
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if found != nil {
			return
		}
		if n.Type == html.ElementNode && n.Data == "a" && attrVal(n, "href") != "" {
			found = n
			return
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(root)
	return found
}

func findTextByClass(root *html.Node, cls string) string {
	var found string
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if found != "" {
			return
		}
		if n.Type == html.ElementNode && hasClass(n, cls) {
			found = strings.Join(strings.Fields(nodeText(n)), " ")
			if found != "" {
				return
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(root)
	return found
}

func findTextByTag(root *html.Node, tag string) string {
	var found string
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if found != "" {
			return
		}
		if n.Type == html.ElementNode && n.Data == tag {
			found = strings.Join(strings.Fields(nodeText(n)), " ")
			if found != "" {
				return
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(root)
	return found
}

func findByID(root *html.Node, id string) *html.Node {
	var found *html.Node
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if found != nil {
			return
		}
		if n.Type == html.ElementNode && attrVal(n, "id") == id {
			found = n
			return
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(root)
	return found
}

func hasClass(n *html.Node, cls string) bool {
	for _, c := range strings.Fields(attrVal(n, "class")) {
		if c == cls {
			return true
		}
	}
	return false
}

func attrVal(n *html.Node, key string) string {
	for _, a := range n.Attr {
		if strings.EqualFold(a.Key, key) {
			return a.Val
		}
	}
	return ""
}

func isSkippedAttachmentNode(n *html.Node) bool {
	if n == nil || n.Type != html.ElementNode {
		return false
	}
	if hasClass(n, "fileuploadsubmissiontime") ||
		hasClass(n, "activity-attachments") ||
		hasClass(n, "attachments") {
		return true
	}
	lowClass := strings.ToLower(attrVal(n, "class"))
	lowID := strings.ToLower(attrVal(n, "id"))
	if strings.Contains(lowClass, "filemanager") ||
		strings.Contains(lowID, "filemanager") ||
		strings.Contains(lowClass, "fileuploadsubmission") ||
		strings.Contains(lowID, "fileuploadsubmission") {
		return true
	}
	return false
}

func nodeText(n *html.Node) string {
	if n.Type == html.TextNode {
		return n.Data
	}
	if n.Type == html.ElementNode && (n.Data == "script" || n.Data == "style" || isSkippedAttachmentNode(n)) {
		return ""
	}
	var sb strings.Builder
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		sb.WriteString(nodeText(c))
		sb.WriteByte(' ')
	}
	return sb.String()
}

func nodeTextLines(root *html.Node) []string {
	var sb strings.Builder
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.TextNode {
			sb.WriteString(n.Data)
			return
		}
		if n.Type == html.ElementNode {
			if n.Data == "script" || n.Data == "style" || isSkippedAttachmentNode(n) {
				return
			}
			isBlock := false
			switch n.Data {
			case "br", "p", "div", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "dd", "dt", "section", "article":
				isBlock = true
			}
			if isBlock {
				sb.WriteByte('\n')
			}
			for c := n.FirstChild; c != nil; c = c.NextSibling {
				walk(c)
			}
			if isBlock {
				sb.WriteByte('\n')
			}
			return
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(root)

	var lines []string
	for _, raw := range strings.Split(sb.String(), "\n") {
		if cleaned := strings.Join(strings.Fields(raw), " "); cleaned != "" {
			lines = append(lines, cleaned)
		}
	}
	return lines
}

func directTextOrLeaf(n *html.Node) string {
	hasBlockChild := false
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		if c.Type == html.ElementNode && (c.Data == "div" || c.Data == "p") {
			hasBlockChild = true
			break
		}
	}
	if hasBlockChild {
		return ""
	}
	return nodeText(n)
}
