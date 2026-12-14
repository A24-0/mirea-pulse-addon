package aligner

import (
	"fmt"
	"math"
	"regexp"
	"sort"
	"strconv"
	"time"

	"pulse-backend/internal/config"
	"pulse-backend/internal/domain"
)

var (
	krOrdinalRegex    = regexp.MustCompile(`(?i)(?:кр|контрольн[а-я]*\s+работ[а-я]*)\s*№?\s*(\d+)`)
	prOrdinalRegex    = regexp.MustCompile(`(?i)(?:пр|практическ[а-я]*\s+работ[а-я]*|этап)\s*№?\s*(\d+)`)
	labTitleRegex     = regexp.MustCompile(`(?i)(?:^|\b)(лаб|лр|лаборатор)`)
	inPersonQuizRegex = regexp.MustCompile(`(?i)(на\s+паре|очн|аудиторн)`)
)

// AlignGroupDeadlines maps SDO activities onto a specific student group's class schedule.
// Zero group IDs or weekdays are hardcoded: every date comes from lessons.
func AlignGroupDeadlines(
	groupID string,
	activities []domain.SdoActivity,
	lessons []domain.LessonItem,
	now time.Time,
) []domain.AlignedDeadline {
	nowMSK := now.In(config.MoscowLoc)
	semesterStartYear := inferSemesterStartYear(lessons, nowMSK)
	out := make([]domain.AlignedDeadline, 0, len(activities))

	for _, act := range activities {
		out = append(out, alignSingleActivity(groupID, act, lessons, nowMSK, semesterStartYear))
	}

	sort.Slice(out, func(i, j int) bool {
		ai, aj := out[i].EffectiveDueAt, out[j].EffectiveDueAt
		switch {
		case ai == nil && aj == nil:
			return out[i].Title < out[j].Title
		case ai == nil:
			return false
		case aj == nil:
			return true
		case !ai.Equal(*aj):
			return ai.Before(*aj)
		default:
			return out[i].Title < out[j].Title
		}
	})
	return out
}

func inferSemesterStartYear(lessons []domain.LessonItem, nowMSK time.Time) int {
	earliestYear := 0
	for _, l := range lessons {
		if l.StartAt.IsZero() {
			continue
		}
		y := l.StartAt.In(config.MoscowLoc).Year()
		if y > 2000 && (earliestYear == 0 || y < earliestYear) {
			earliestYear = y
		}
	}
	if earliestYear > 0 {
		return earliestYear
	}
	if nowMSK.Month() >= time.September {
		return nowMSK.Year()
	}
	return nowMSK.Year() - 1
}

func alignSingleActivity(
	groupID string,
	act domain.SdoActivity,
	lessons []domain.LessonItem,
	nowMSK time.Time,
	semesterStartYear int,
) domain.AlignedDeadline {
	strategy := act.Strategy
	if strategy == "" {
		strategy = domain.StrategyOnOrBeforeClass
	}

	subjectName := CleanSubjectDisplay(act.CourseName)
	if subjectName == "" {
		subjectName = act.CourseName
	}

	workKind := inferWorkKind(act)
	sessions := selectSubjectSessions(act.CourseName, workKind, lessons)

	var matched *domain.LessonItem
	var effectiveDue *time.Time
	var reason string
	isStale := act.IsStaleSdoDue

	switch {
	case act.SdoDueAt != nil && act.SdoDueAt.In(config.MoscowLoc).Year() < semesterStartYear:
		// Archived item from a previous academic year (e.g., 2024-12-25): never place onto current classes.
		isStale = true
		effectiveDue = nil
		reason = "archived_stale_sdo"

	case workKind == "QUIZ" && act.SdoDueAt == nil:
		effectiveDue = nil
		reason = "undated_sdo"

	case workKind == "QUIZ" && !isStale && act.SdoDueAt != nil && !inPersonQuizRegex.MatchString(act.Title):
		t := act.SdoDueAt.In(config.MoscowLoc)
		effectiveDue = &t
		reason = "quiz_sdo_due"

	case strategy == domain.StrategyEveryNthPR:
		matched, effectiveDue, reason = alignEveryNthPR(act, sessions, nowMSK)

	case strategy == domain.StrategyBufferMinus7D:
		matched, effectiveDue, reason = alignOnOrBefore(act, sessions, nowMSK, 7)

	case strategy == domain.StrategySplitSemesterWindow:
		matched, effectiveDue, reason = alignSplitSemester(act, sessions, nowMSK)

	case strategy == domain.StrategyProjectMilestones:
		matched, effectiveDue, reason = alignProjectMilestone(act, sessions, nowMSK)

	default:
		matched, effectiveDue, reason = alignOnOrBefore(act, sessions, nowMSK, 0)
	}

	var hint string
	if effectiveDue != nil && act.SdoDueAt != nil && !isStale {
		hint = FormatDivergenceHint(*effectiveDue, *act.SdoDueAt)
	}

	isSubmitted := act.IsSubmitted || act.SubmittedAt != nil
	status := computeDeadlineStatus(isSubmitted, act.SubmittedAt, effectiveDue, act.SdoDueAt, nowMSK)

	return domain.AlignedDeadline{
		ID:               fmt.Sprintf("%s:%s", groupID, act.SdoModID),
		GroupID:          groupID,
		CourseID:         act.CourseID,
		SdoModID:         act.SdoModID,
		Kind:             act.Kind,
		Title:            act.Title,
		SubjectName:      subjectName,
		SdoDueAt:         act.SdoDueAt,
		EffectiveDueAt:   effectiveDue,
		DueSource:        act.DueSource,
		IsStaleSdoDue:    isStale,
		DivergenceHint:   hint,
		MatchedLesson:    matched,
		Status:           status,
		IsSubmitted:      isSubmitted,
		SubmittedAt:      act.SubmittedAt,
		SubmissionStatus: act.SubmissionStatus,
		Points:           act.Points,
		MaxPoints:        act.MaxPoints,
		SdoURL:           act.SdoURL,
		Strategy:         strategy,
		AlignmentReason:  reason,
		UpdatedAt:        nowMSK,
	}
}

func inferWorkKind(act domain.SdoActivity) string {
	if act.Kind == "quiz" {
		return "QUIZ"
	}
	if labTitleRegex.MatchString(act.Title) {
		return "LAB"
	}
	return "PR"
}

func selectSubjectSessions(courseName, workKind string, lessons []domain.LessonItem) []domain.LessonItem {
	var matching []domain.LessonItem
	for _, l := range lessons {
		if MatchSubject(courseName, l.Subject) {
			matching = append(matching, l)
		}
	}
	if len(matching) == 0 {
		return nil
	}

	filterByTypes := func(allowed ...domain.LessonType) []domain.LessonItem {
		set := make(map[domain.LessonType]bool, len(allowed))
		for _, t := range allowed {
			set[t] = true
		}
		seenDate := make(map[string]bool)
		var out []domain.LessonItem
		for _, l := range matching {
			if !set[l.Type] {
				continue
			}
			// Deduplicate same-day classes of the same subject so pair numbering aligns cleanly.
			if seenDate[l.DateISO] {
				continue
			}
			seenDate[l.DateISO] = true
			out = append(out, l)
		}
		sort.Slice(out, func(i, j int) bool {
			return out[i].StartAt.Before(out[j].StartAt)
		})
		return out
	}

	if workKind == "LAB" {
		if labs := filterByTypes(domain.LessonTypeLAB); len(labs) > 0 {
			return labs
		}
		return filterByTypes(domain.LessonTypePR)
	}

	if prs := filterByTypes(domain.LessonTypePR); len(prs) > 0 {
		return prs
	}
	return filterByTypes(domain.LessonTypeLAB)
}

func alignOnOrBefore(act domain.SdoActivity, sessions []domain.LessonItem, nowMSK time.Time, bufferDays int) (*domain.LessonItem, *time.Time, string) {
	todayStr := nowMSK.Format("2006-01-02")

	if act.SdoDueAt == nil {
		return nil, nil, "undated_sdo"
	}

	if act.IsStaleSdoDue {
		if m := krOrdinalRegex.FindStringSubmatch(act.Title); len(m) == 2 && len(sessions) > 0 {
			if k, err := strconv.Atoi(m[1]); err == nil && k >= 1 && k <= 4 {
				idx := int(math.Round(float64(k)/4.0*float64(len(sessions)))) - 1
				if idx < 0 {
					idx = 0
				}
				if idx >= len(sessions) {
					idx = len(sessions) - 1
				}
				chosen := sessions[idx]
				t := chosen.StartAt.In(config.MoscowLoc)
				return &chosen, &t, "stale_kr_quarter_checkpoint"
			}
		}
		return nil, nil, "stale_sdo_no_rule"
	}

	sdoMSK := act.SdoDueAt.In(config.MoscowLoc)
	sdoDateStr := sdoMSK.Format("2006-01-02")
	targetCutoffStr := sdoMSK.AddDate(0, 0, -bufferDays).Format("2006-01-02")

	if len(sessions) == 0 {
		return nil, &sdoMSK, "exact_sdo_no_class"
	}

	var chosen *domain.LessonItem
	for i := range sessions {
		if sessions[i].DateISO <= targetCutoffStr {
			cp := sessions[i]
			chosen = &cp
		}
	}

	// Catch-up: if the pre-due class already passed while SDO is still open,
	// shift to the earliest upcoming class in [today, sdoDueDate].
	if chosen != nil && chosen.DateISO < todayStr && sdoDateStr >= todayStr {
		var catchUp *domain.LessonItem
		for i := range sessions {
			if sessions[i].DateISO >= todayStr && sessions[i].DateISO <= sdoDateStr {
				cp := sessions[i]
				catchUp = &cp
				break
			}
		}
		if catchUp != nil {
			t := catchUp.StartAt.In(config.MoscowLoc)
			return catchUp, &t, "catchup_next_class"
		}
		return nil, &sdoMSK, "catchup_sdo_window"
	}

	if chosen != nil {
		t := chosen.StartAt.In(config.MoscowLoc)
		if bufferDays > 0 {
			return chosen, &t, "buffer_minus_7d"
		}
		return chosen, &t, "on_or_before_class"
	}

	return nil, &sdoMSK, "exact_sdo_no_class"
}

func alignEveryNthPR(act domain.SdoActivity, sessions []domain.LessonItem, nowMSK time.Time) (*domain.LessonItem, *time.Time, string) {
	if len(sessions) == 0 {
		if act.SdoDueAt != nil && !act.IsStaleSdoDue {
			t := act.SdoDueAt.In(config.MoscowLoc)
			return nil, &t, "exact_sdo_no_class"
		}
		if act.SdoDueAt == nil {
			return nil, nil, "undated_sdo"
		}
		return nil, nil, "stale_sdo_no_rule"
	}

	targetIdx := -1
	if m := krOrdinalRegex.FindStringSubmatch(act.Title); len(m) == 2 {
		if n, err := strconv.Atoi(m[1]); err == nil && n > 0 {
			targetIdx = n*4 - 1
		}
	} else if m := prOrdinalRegex.FindStringSubmatch(act.Title); len(m) == 2 {
		if n, err := strconv.Atoi(m[1]); err == nil && n > 0 {
			targetIdx = n - 1
		}
	}

	if targetIdx < 0 {
		return alignOnOrBefore(act, sessions, nowMSK, 0)
	}
	if targetIdx >= len(sessions) {
		targetIdx = len(sessions) - 1
	}

	chosen := sessions[targetIdx]
	t := chosen.StartAt.In(config.MoscowLoc)
	return &chosen, &t, "every_nth_pr"
}

func alignSplitSemester(act domain.SdoActivity, sessions []domain.LessonItem, nowMSK time.Time) (*domain.LessonItem, *time.Time, string) {
	if act.SdoDueAt == nil || act.IsStaleSdoDue {
		return alignOnOrBefore(act, sessions, nowMSK, 0)
	}
	sdoMSK := act.SdoDueAt.In(config.MoscowLoc)
	diffDays := calendarDaysDiff(nowMSK, sdoMSK)
	if diffDays <= 21 || len(sessions) == 0 {
		return alignOnOrBefore(act, sessions, nowMSK, 0)
	}

	todayStr := nowMSK.Format("2006-01-02")
	sdoStr := sdoMSK.Format("2006-01-02")
	for i := range sessions {
		if sessions[i].DateISO >= todayStr && sessions[i].DateISO <= sdoStr {
			cp := sessions[i]
			t := cp.StartAt.In(config.MoscowLoc)
			return &cp, &t, "split_semester_window"
		}
	}
	return alignOnOrBefore(act, sessions, nowMSK, 0)
}

func alignProjectMilestone(act domain.SdoActivity, sessions []domain.LessonItem, nowMSK time.Time) (*domain.LessonItem, *time.Time, string) {
	if act.SdoDueAt != nil && !act.IsStaleSdoDue {
		return alignOnOrBefore(act, sessions, nowMSK, 0)
	}
	if len(sessions) == 0 {
		if act.SdoDueAt == nil {
			return nil, nil, "undated_sdo"
		}
		return nil, nil, "stale_sdo_no_rule"
	}
	idx := -1
	if m := prOrdinalRegex.FindStringSubmatch(act.Title); len(m) == 2 {
		if n, err := strconv.Atoi(m[1]); err == nil && n > 0 {
			idx = n - 1
		}
	}
	if idx < 0 {
		if act.SdoDueAt == nil {
			return nil, nil, "undated_sdo"
		}
		return nil, nil, "stale_sdo_no_rule"
	}
	if idx >= len(sessions) {
		idx = len(sessions) - 1
	}
	chosen := sessions[idx]
	t := chosen.StartAt.In(config.MoscowLoc)
	return &chosen, &t, "project_milestones"
}

// FormatDivergenceHint produces a Russian UI hint when the group's class is earlier than SDO due within 21 days.
func FormatDivergenceHint(effectiveDue, sdoDue time.Time) string {
	effMSK := effectiveDue.In(config.MoscowLoc)
	sdoMSK := sdoDue.In(config.MoscowLoc)
	diff := calendarDaysDiff(effMSK, sdoMSK)
	if diff <= 0 || diff > 21 {
		return ""
	}
	return fmt.Sprintf("в СДО срок %s — сдаём раньше на паре %s", sdoMSK.Format("02.01"), effMSK.Format("02.01"))
}

func calendarDaysDiff(from, to time.Time) int {
	f := time.Date(from.Year(), from.Month(), from.Day(), 0, 0, 0, 0, config.MoscowLoc)
	t := time.Date(to.Year(), to.Month(), to.Day(), 0, 0, 0, 0, config.MoscowLoc)
	return int(t.Sub(f).Hours() / 24)
}

func computeDeadlineStatus(isSubmitted bool, submittedAt, effectiveDue, sdoDue *time.Time, nowMSK time.Time) string {
	if isSubmitted || submittedAt != nil {
		return "submitted"
	}
	ref := effectiveDue
	if ref == nil {
		ref = sdoDue
	}
	if ref != nil && ref.In(config.MoscowLoc).Before(nowMSK) {
		return "overdue"
	}
	return "upcoming"
}
