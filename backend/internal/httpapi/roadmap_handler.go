package httpapi

import (
	"errors"
	"fmt"
	"math"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"pulse-backend/internal/aligner"
	"pulse-backend/internal/config"
	"pulse-backend/internal/domain"
)

var (
	// Cyrillic-safe word boundaries: Go's RE2 \b only recognizes ASCII [0-9A-Za-z_].
	roadmapMilestoneRegex = regexp.MustCompile(
		`(?i)(?:(?:^|[^\p{L}\p{N}])кр(?:$|[^\p{L}\p{N}]|\s*№?\s*\d+)|контрольн[а-яё]*\s+работ|рубежн|защит[а-яё]*\s+проект|индивидуальн[а-яё]*\s+проект|(?:^|[^\p{L}\p{N}])этап\s*№?\s*\d+|презентац|итогов|контрольн[а-яё]*\s+тестир|(?:^|[^\p{L}\p{N}])зач[её]т|экзамен)`,
	)
	roadmapFinalMilestoneRegex = regexp.MustCompile(
		`(?i)(?:итогов|(?:^|[^\p{L}\p{N}])зач[её]т|экзамен)`,
	)
	roadmapLabKindRegex = regexp.MustCompile(
		`(?i)(?:(?:^|[^\p{L}\p{N}])(?:лаб|лр)(?:$|[^\p{L}\p{N}])|лаборатор)`,
	)
	roadmapQuizFinalRegex = regexp.MustCompile(`(?i)(?:итогов|контрольн)`)

	shortLabelKRRegex     = regexp.MustCompile(`(?i)(?:(?:^|[^\p{L}\p{N}])кр|контрольн[а-яё]*\s+работ[а-яё]*)\s*(?:№\s*)?(\d+)`)
	shortLabelLabRegex    = regexp.MustCompile(`(?i)(?:(?:^|[^\p{L}\p{N}])(?:лаб|лр)|лабораторн[а-яё]*(?:\s+работ[а-яё]*)?)\s*(?:№\s*)?(\d+)`)
	shortLabelPZRegex     = regexp.MustCompile(`(?i)(?:(?:^|[^\p{L}\p{N}])пз|практическ[а-яё]*\s+задани[а-яё]*)\s*(?:№\s*)?(\d+)`)
	shortLabelPRRegex     = regexp.MustCompile(`(?i)(?:(?:^|[^\p{L}\p{N}])пр|практическ[а-яё]*\s+работ[а-яё]*)\s*(?:№\s*)?(\d+)`)
	shortLabelTKRegex     = regexp.MustCompile(`(?i)(?:^|[^\p{L}\p{N}])тк\s*(?:№\s*)?(\d+(?:[-–]\d+)?)`)
	shortLabelStageRegex  = regexp.MustCompile(`(?i)(?:^|[^\p{L}\p{N}])этап\s*(?:№\s*)?(\d+)`)
	shortLabelModuleRegex = regexp.MustCompile(`(?i)(?:^|[^\p{L}\p{N}])модуль\s*(?:№\s*)?(\d+)`)

	genericWorkOrdinalRegex = regexp.MustCompile(`(?i)(?:№\s*|(?:\b|[^\p{L}\p{N}])(?:задани[а-яё]*|работ[а-яё]*|тем[а-яё]*|раздел[а-яё]*|тест[а-яё]*)\s*№?\s*)(\d{1,2})(?:$|[^\p{L}\p{N}])`)
)

func (s *Server) handleGetSubjectRoadmap(w http.ResponseWriter, r *http.Request) {
	subject := strings.TrimSpace(r.URL.Query().Get("subject"))
	if subject == "" {
		s.writeError(w, http.StatusBadRequest, "ERR_INVALID_INPUT", "Параметр subject обязателен")
		return
	}

	var authUser domain.User
	var authSess domain.Session
	var isAuth bool
	if u, sess, ok := s.authenticateRequest(r); ok {
		authUser, authSess, isAuth = u, sess, true
	}

	group := strings.TrimSpace(r.URL.Query().Get("group"))
	if isAuth {
		if group == "" {
			if prefs, err := s.store.GetPreferences(r.Context(), authUser.ID, authUser.GroupTitle); err == nil && strings.TrimSpace(prefs.ActiveGroup) != "" {
				group = strings.TrimSpace(prefs.ActiveGroup)
			}
		}
		if group == "" {
			group = strings.TrimSpace(authUser.GroupTitle)
		}
	}
	if group == "" {
		group = "ЭФБО-13-24"
	}

	now := s.nowFn()
	if nowParam := strings.TrimSpace(r.URL.Query().Get("now")); nowParam != "" {
		parsed, err := parseFlexTime(nowParam, false)
		if err != nil {
			s.writeError(w, http.StatusBadRequest, "ERR_INVALID_NOW", "Некорректный формат now (ожидается RFC3339 или YYYY-MM-DD)")
			return
		}
		now = parsed
	}
	nowMSK := now.In(config.MoscowLoc)

	var moodleSession string
	if isAuth && canUseUserMoodleSession(authUser, group) {
		moodleSession = authSess.MoodleSession
	}

	stored, freshActs, cacheMeta, err := s.ensureGroupDeadlines(r.Context(), group, moodleSession, nil, nowMSK, false)
	if err != nil {
		status, code, msg := mapDomainErrStatus(err)
		s.writeError(w, status, code, msg)
		return
	}

	if isAuth {
		if freshActs != nil && strings.TrimSpace(moodleSession) != "" {
			if err := s.saveStudentSubmissionsFromActivities(r.Context(), authUser.ID, cacheMeta.Group, cacheMeta.Source, freshActs, nowMSK); err != nil {
				s.logger.Warn("save_student_submissions_roadmap_failed", "userId", authUser.ID, "err", err)
			}
		} else {
			if err := s.ensureStudentSubmissions(r.Context(), authUser, moodleSession, group, nowMSK, false); err != nil {
				if errors.Is(err, domain.ErrSessionExpired) {
					status, code, msg := mapDomainErrStatus(err)
					s.writeError(w, status, code, msg)
					return
				}
				s.logger.Warn("ensure_student_submissions_roadmap_failed", "userId", authUser.ID, "err", err)
			}
		}
		subs, _ := s.store.ListStudentSubmissions(r.Context(), authUser.ID)
		stored = overlayStudentSubmissions(stored, subs, nowMSK)
	} else {
		stored = overlayStudentSubmissions(stored, nil, nowMSK)
	}

	var schedLessons []domain.LessonItem
	if s.schedule != nil {
		semStart, semEnd := semesterWindowForDate(s.cfg.SemesterStart, nowMSK)
		if schedRes, schedErr := s.schedule.GetSchedule(r.Context(), group, semStart, semEnd); schedErr == nil {
			schedLessons = schedRes.Lessons
		} else {
			s.logger.Warn("roadmap_schedule_fetch_failed", "group", group, "err", schedErr)
		}
	}

	resp := buildSubjectRoadmap(group, subject, stored, schedLessons, nowMSK, s.cfg.MireaSdoBase)
	s.writeJSON(w, http.StatusOK, resp)
}

func semesterWindowForDate(cfgStart, nowMSK time.Time) (time.Time, time.Time) {
	if !cfgStart.IsZero() {
		startMSK := cfgStart.In(config.MoscowLoc)
		if !nowMSK.Before(startMSK.AddDate(0, -1, 0)) && nowMSK.Before(startMSK.AddDate(0, 6, 0)) {
			return startMSK, startMSK.AddDate(0, 5, 0)
		}
	}
	if nowMSK.Month() >= time.August {
		start := time.Date(nowMSK.Year(), time.September, 1, 0, 0, 0, 0, config.MoscowLoc)
		end := time.Date(nowMSK.Year()+1, time.January, 31, 23, 59, 59, 0, config.MoscowLoc)
		return start, end
	}
	start := time.Date(nowMSK.Year(), time.February, 1, 0, 0, 0, 0, config.MoscowLoc)
	end := time.Date(nowMSK.Year(), time.July, 31, 23, 59, 59, 0, config.MoscowLoc)
	return start, end
}

func buildSubjectRoadmap(
	group, subject string,
	deadlines []domain.AlignedDeadline,
	schedLessons []domain.LessonItem,
	nowMSK time.Time,
	sdoBase string,
) domain.SubjectRoadmapResponse {
	matched := make([]domain.AlignedDeadline, 0)
	for _, d := range deadlines {
		if d.AlignmentReason == "archived_stale_sdo" {
			continue
		}
		if aligner.MatchSubject(d.SubjectName, subject) {
			matched = append(matched, d)
		}
	}

	if len(matched) == 0 {
		displaySubject := aligner.CleanSubjectDisplay(subject)
		if displaySubject == "" {
			displaySubject = strings.TrimSpace(subject)
		}
		return domain.SubjectRoadmapResponse{
			Group:       group,
			SubjectName: displaySubject,
			Nodes:       []domain.RoadmapNode{},
		}
	}

	steps := make([]domain.RoadmapNode, 0, len(matched))
	milestones := make([]domain.RoadmapNode, 0, len(matched))
	practiceLabStepCount := 0
	var courseID int64
	subjectName := matched[0].SubjectName

	for _, d := range matched {
		if courseID == 0 && d.CourseID > 0 {
			courseID = d.CourseID
		}
		nodeTier, stepKind, shortLabel := classifyRoadmapNode(d)
		node := domain.RoadmapNode{
			AlignedDeadline: d,
			NodeTier:        nodeTier,
			StepKind:        stepKind,
			ShortLabel:      shortLabel,
		}
		if nodeTier == "milestone" {
			milestones = append(milestones, node)
		} else {
			if stepKind == "practice" || stepKind == "lab" {
				practiceLabStepCount++
			}
			steps = append(steps, node)
		}
	}

	if practiceLabStepCount < 2 && len(schedLessons) > 0 {
		synthesized := synthesizeSemesterLessonSteps(group, subject, subjectName, courseID, sdoBase, schedLessons, milestones, nowMSK)
		steps = append(steps, synthesized...)
	}

	sortRoadmapSteps(steps)
	sortRoadmapMilestones(milestones)

	nodes := interleaveRoadmapNodes(steps, milestones)

	// Mark IsCurrentNext = true on the first unsubmitted node in the ordered path.
	for i := range nodes {
		if nodes[i].Status != domain.DeadlineStatusSubmitted {
			nodes[i].IsCurrentNext = true
			break
		}
	}

	resp := domain.SubjectRoadmapResponse{
		Group:       group,
		SubjectName: subjectName,
		CourseID:    courseID,
		TotalNodes:  len(nodes),
		Nodes:       nodes,
	}

	for _, n := range nodes {
		if resp.CourseID == 0 && n.CourseID != 0 {
			resp.CourseID = n.CourseID
		}
		isSub := n.Status == domain.DeadlineStatusSubmitted
		if isSub {
			resp.SubmittedNodes++
		}
		if n.NodeTier == "milestone" {
			resp.MilestonesTotal++
			if isSub {
				resp.MilestonesSubmitted++
			}
		}
		if n.Points != nil {
			resp.EarnedPoints += *n.Points
		}
		if n.MaxPoints != nil {
			resp.MaxPoints += *n.MaxPoints
		}
	}
	if resp.TotalNodes > 0 {
		resp.ProgressPercent = int(math.Round(float64(resp.SubmittedNodes) * 100 / float64(resp.TotalNodes)))
	}

	return resp
}

func synthesizeSemesterLessonSteps(
	group, subject, subjectName string,
	courseID int64,
	sdoBase string,
	schedLessons []domain.LessonItem,
	milestones []domain.RoadmapNode,
	nowMSK time.Time,
) []domain.RoadmapNode {
	filtered := make([]domain.LessonItem, 0)
	for _, l := range schedLessons {
		if l.Type != domain.LessonTypePR && l.Type != domain.LessonTypeLAB {
			continue
		}
		if !aligner.MatchSubject(subject, l.Subject) {
			continue
		}
		filtered = append(filtered, l)
	}
	if len(filtered) == 0 {
		return nil
	}

	sort.Slice(filtered, func(i, j int) bool {
		if !filtered[i].StartAt.Equal(filtered[j].StartAt) {
			return filtered[i].StartAt.Before(filtered[j].StartAt)
		}
		if filtered[i].PairNumber != filtered[j].PairNumber {
			return filtered[i].PairNumber < filtered[j].PairNumber
		}
		if filtered[i].Type != filtered[j].Type {
			return filtered[i].Type < filtered[j].Type
		}
		return filtered[i].ID < filtered[j].ID
	})

	deduped := make([]domain.LessonItem, 0, len(filtered))
	seen := make(map[string]struct{}, len(filtered))
	for _, l := range filtered {
		key := l.DateISO + "|" + string(l.Type) + "|" + strconv.Itoa(l.PairNumber)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		deduped = append(deduped, l)
	}

	base := strings.TrimRight(strings.TrimSpace(sdoBase), "/")
	if base == "" {
		base = "https://online-edu.mirea.ru"
	}
	courseURL := "https://online-edu.mirea.ru/my/courses.php"
	if courseID > 0 {
		courseURL = fmt.Sprintf("%s/course/view.php?id=%d", base, courseID)
	}

	latestSubmittedMilestoneDate := ""
	for _, ms := range milestones {
		if !ms.IsSubmitted {
			continue
		}
		if d := roadmapNodeDateKey(ms.AlignedDeadline); d != "" && d > latestSubmittedMilestoneDate {
			latestSubmittedMilestoneDate = d
		}
	}

	out := make([]domain.RoadmapNode, 0, len(deduped))
	prNum := 0
	labNum := 0
	for _, l := range deduped {
		lessonCopy := l
		startMSK := l.StartAt.In(config.MoscowLoc)
		endMSK := l.EndAt.In(config.MoscowLoc)
		stepDate := startMSK.Format("2006-01-02")

		stepKind := "practice"
		var shortLabel, title string
		if l.Type == domain.LessonTypeLAB {
			labNum++
			stepKind = "lab"
			shortLabel = fmt.Sprintf("ЛАБ №%d", labNum)
			title = fmt.Sprintf("Лабораторная работа №%d", labNum)
		} else {
			prNum++
			stepKind = "practice"
			shortLabel = fmt.Sprintf("ПР №%d", prNum)
			title = fmt.Sprintf("Практическое занятие №%d", prNum)
		}

		status := domain.DeadlineStatusUpcoming
		isSubmitted := false
		submissionStatus := ""
		if endMSK.Before(nowMSK) || (latestSubmittedMilestoneDate != "" && stepDate <= latestSubmittedMilestoneDate) {
			status = domain.DeadlineStatusSubmitted
			isSubmitted = true
			submissionStatus = "Занятие пройдено"
		}

		out = append(out, domain.RoadmapNode{
			AlignedDeadline: domain.AlignedDeadline{
				ID:               fmt.Sprintf("%s:lesson-step:%s:%d", group, l.DateISO, l.PairNumber),
				GroupID:          group,
				CourseID:         courseID,
				SdoModID:         fmt.Sprintf("lesson-step:%s:%d", l.DateISO, l.PairNumber),
				Kind:             "assign",
				Title:            title,
				SubjectName:      subjectName,
				EffectiveDueAt:   &startMSK,
				MatchedLesson:    &lessonCopy,
				AlignmentReason:  "schedule_session_step",
				SdoURL:           courseURL,
				Status:           status,
				IsSubmitted:      isSubmitted,
				SubmissionStatus: submissionStatus,
			},
			NodeTier:   "step",
			StepKind:   stepKind,
			ShortLabel: shortLabel,
		})
	}
	return out
}

func classifyRoadmapNode(d domain.AlignedDeadline) (nodeTier, stepKind, shortLabel string) {
	title := strings.TrimSpace(d.Title)

	if roadmapMilestoneRegex.MatchString(title) {
		nodeTier = "milestone"
	} else {
		nodeTier = "step"
	}

	switch {
	case strings.EqualFold(d.Kind, "quiz"):
		stepKind = "quiz"
	case nodeTier == "milestone":
		stepKind = "kr"
	case roadmapLabKindRegex.MatchString(title):
		stepKind = "lab"
	default:
		stepKind = "practice"
	}

	shortLabel = extractShortLabel(title, d.Kind)
	return nodeTier, stepKind, shortLabel
}

func extractShortLabel(title, kind string) string {
	if m := shortLabelKRRegex.FindStringSubmatch(title); len(m) > 1 {
		return "КР №" + m[1]
	}
	if m := shortLabelLabRegex.FindStringSubmatch(title); len(m) > 1 {
		return "ЛАБ " + m[1]
	}
	if m := shortLabelPZRegex.FindStringSubmatch(title); len(m) > 1 {
		return "ПЗ " + m[1]
	}
	if m := shortLabelPRRegex.FindStringSubmatch(title); len(m) > 1 {
		return "ПР №" + m[1]
	}
	if m := shortLabelTKRegex.FindStringSubmatch(title); len(m) > 1 {
		return "ТК " + m[1]
	}
	if m := shortLabelStageRegex.FindStringSubmatch(title); len(m) > 1 {
		return "Этап " + m[1]
	}
	if m := shortLabelModuleRegex.FindStringSubmatch(title); len(m) > 1 {
		return "Модуль " + m[1]
	}
	if strings.EqualFold(kind, "quiz") {
		if roadmapQuizFinalRegex.MatchString(title) {
			return "Итог. тест"
		}
		return "Тест"
	}
	return truncateRunes(title, 14)
}

func truncateRunes(s string, maxRunes int) string {
	s = strings.Join(strings.Fields(s), " ")
	runes := []rune(s)
	if len(runes) <= maxRunes {
		return s
	}
	return strings.TrimSpace(string(runes[:maxRunes-1])) + "…"
}

func extractStepOrdinal(title string) (int, bool) {
	patterns := []*regexp.Regexp{
		shortLabelPRRegex,
		shortLabelLabRegex,
		shortLabelPZRegex,
		shortLabelTKRegex,
		shortLabelModuleRegex,
		shortLabelStageRegex,
		genericWorkOrdinalRegex,
	}
	for _, re := range patterns {
		if m := re.FindStringSubmatch(title); len(m) > 1 {
			token := m[1]
			if idx := strings.IndexAny(token, "-–"); idx > 0 {
				token = token[:idx]
			}
			if n, err := strconv.Atoi(token); err == nil && n > 0 && n <= 99 {
				return n, true
			}
		}
	}
	return 0, false
}

func extractMilestoneOrdinal(title string) (int, bool) {
	for _, re := range []*regexp.Regexp{shortLabelKRRegex, shortLabelStageRegex, shortLabelModuleRegex, genericWorkOrdinalRegex} {
		if m := re.FindStringSubmatch(title); len(m) > 1 {
			if n, err := strconv.Atoi(m[1]); err == nil && n > 0 && n <= 99 {
				return n, true
			}
		}
	}
	return 0, false
}

func roadmapSortTime(d domain.AlignedDeadline) *time.Time {
	if d.EffectiveDueAt != nil {
		return d.EffectiveDueAt
	}
	return d.SdoDueAt
}

func compareOptionalTimes(a, b *time.Time) int {
	switch {
	case a == nil && b == nil:
		return 0
	case a == nil:
		return 1
	case b == nil:
		return -1
	case a.Before(*b):
		return -1
	case a.After(*b):
		return 1
	default:
		return 0
	}
}

func sortRoadmapSteps(steps []domain.RoadmapNode) {
	type stepKey struct {
		hasOrd bool
		ord    int
		due    *time.Time
		title  string
		modID  string
	}
	keys := make(map[string]stepKey, len(steps))
	for _, st := range steps {
		ord, hasOrd := extractStepOrdinal(st.Title)
		keys[st.SdoModID+"|"+st.Title] = stepKey{
			hasOrd: hasOrd,
			ord:    ord,
			due:    roadmapSortTime(st.AlignedDeadline),
			title:  st.Title,
			modID:  st.SdoModID,
		}
	}

	sort.Slice(steps, func(i, j int) bool {
		ki := keys[steps[i].SdoModID+"|"+steps[i].Title]
		kj := keys[steps[j].SdoModID+"|"+steps[j].Title]

		if ki.hasOrd != kj.hasOrd {
			return ki.hasOrd
		}
		if ki.hasOrd && ki.ord != kj.ord {
			return ki.ord < kj.ord
		}
		if cmp := compareOptionalTimes(ki.due, kj.due); cmp != 0 {
			return cmp < 0
		}
		if ki.title != kj.title {
			return ki.title < kj.title
		}
		return ki.modID < kj.modID
	})
}

func sortRoadmapMilestones(milestones []domain.RoadmapNode) {
	type milestoneKey struct {
		rank  int // 0 = numbered KR/stage, 1 = other non-final milestone, 2 = non-numbered final (Итоговое/Зачёт/Экзамен)
		ord   int
		due   *time.Time
		title string
		modID string
	}
	keys := make(map[string]milestoneKey, len(milestones))
	for _, ms := range milestones {
		ord, hasOrd := extractMilestoneOrdinal(ms.Title)
		rank := 1
		if hasOrd {
			rank = 0
		} else if roadmapFinalMilestoneRegex.MatchString(ms.Title) {
			rank = 2
		}
		keys[ms.SdoModID+"|"+ms.Title] = milestoneKey{
			rank:  rank,
			ord:   ord,
			due:   roadmapSortTime(ms.AlignedDeadline),
			title: ms.Title,
			modID: ms.SdoModID,
		}
	}

	sort.Slice(milestones, func(i, j int) bool {
		ki := keys[milestones[i].SdoModID+"|"+milestones[i].Title]
		kj := keys[milestones[j].SdoModID+"|"+milestones[j].Title]

		if ki.rank != kj.rank {
			return ki.rank < kj.rank
		}
		if ki.rank == 0 && ki.ord != kj.ord {
			return ki.ord < kj.ord
		}
		if cmp := compareOptionalTimes(ki.due, kj.due); cmp != 0 {
			return cmp < 0
		}
		if ki.title != kj.title {
			return ki.title < kj.title
		}
		return ki.modID < kj.modID
	})
}

func roadmapNodeDateKey(d domain.AlignedDeadline) string {
	if d.EffectiveDueAt != nil {
		return d.EffectiveDueAt.In(config.MoscowLoc).Format("2006-01-02")
	}
	if d.SdoDueAt != nil && !d.IsStaleSdoDue {
		return d.SdoDueAt.In(config.MoscowLoc).Format("2006-01-02")
	}
	return ""
}

func isFinalQuizStep(n domain.RoadmapNode) bool {
	if n.StepKind != "quiz" {
		return false
	}
	lower := strings.ToLower(n.Title)
	return roadmapQuizFinalRegex.MatchString(n.Title) ||
		strings.Contains(lower, "теоретическим вопросам") ||
		strings.Contains(lower, "итоговый") ||
		strings.Contains(lower, "итоговое")
}

func interleaveRoadmapNodes(steps, milestones []domain.RoadmapNode) []domain.RoadmapNode {
	if len(milestones) == 0 {
		out := make([]domain.RoadmapNode, len(steps))
		for i, st := range steps {
			st.StageIndex = 1
			out[i] = st
		}
		return out
	}

	mCount := len(milestones)
	regularSteps := make([]domain.RoadmapNode, 0, len(steps))
	for _, st := range steps {
		if !isFinalQuizStep(st) {
			regularSteps = append(regularSteps, st)
		}
	}

	// Build anchor calendar dates (YYYY-MM-DD MSK) for each milestone.
	// Undated milestones receive proportional anchors across regular steps (1/M, 2/M, ..., M/M).
	anchorDates := make([]string, mCount)
	lastRealMilestoneDate := ""
	hasAnyAnchor := false
	for b, ms := range milestones {
		if d := roadmapNodeDateKey(ms.AlignedDeadline); d != "" {
			anchorDates[b] = d
			hasAnyAnchor = true
			if d > lastRealMilestoneDate {
				lastRealMilestoneDate = d
			}
			continue
		}
		if len(regularSteps) > 0 {
			targetIdx := ((b + 1) * len(regularSteps)) / mCount - 1
			if targetIdx < 0 {
				targetIdx = 0
			}
			if targetIdx >= len(regularSteps) {
				targetIdx = len(regularSteps) - 1
			}
			if d := roadmapNodeDateKey(regularSteps[targetIdx].AlignedDeadline); d != "" {
				anchorDates[b] = d
				hasAnyAnchor = true
			}
		}
	}

	buckets := make([][]domain.RoadmapNode, mCount)
	var postMilestoneSteps []domain.RoadmapNode
	var finalQuizTail []domain.RoadmapNode

	for stepIdx, st := range steps {
		stDate := roadmapNodeDateKey(st.AlignedDeadline)

		if isFinalQuizStep(st) {
			if stDate != "" && lastRealMilestoneDate != "" && stDate <= lastRealMilestoneDate {
				assigned := -1
				for b := 0; b < mCount; b++ {
					if anchorDates[b] != "" && stDate <= anchorDates[b] {
						assigned = b
						break
					}
				}
				if assigned >= 0 {
					buckets[assigned] = append(buckets[assigned], st)
					continue
				}
			}
			finalQuizTail = append(finalQuizTail, st)
			continue
		}

		if stDate != "" && hasAnyAnchor {
			assigned := -1
			for b := 0; b < mCount; b++ {
				if anchorDates[b] != "" && stDate <= anchorDates[b] {
					assigned = b
					break
				}
			}
			if assigned >= 0 {
				buckets[assigned] = append(buckets[assigned], st)
			} else {
				postMilestoneSteps = append(postMilestoneSteps, st)
			}
			continue
		}

		assigned := (stepIdx * mCount) / max(len(steps), 1)
		if assigned >= mCount {
			assigned = mCount - 1
		}
		buckets[assigned] = append(buckets[assigned], st)
	}

	out := make([]domain.RoadmapNode, 0, len(steps)+len(milestones))
	for b := 0; b < mCount; b++ {
		stage := b + 1
		for _, st := range buckets[b] {
			st.StageIndex = stage
			out = append(out, st)
		}
		ms := milestones[b]
		ms.StageIndex = stage
		out = append(out, ms)
	}

	if len(postMilestoneSteps) > 0 || len(finalQuizTail) > 0 {
		tailStage := mCount + 1
		for _, st := range postMilestoneSteps {
			st.StageIndex = tailStage
			out = append(out, st)
		}
		for _, st := range finalQuizTail {
			st.StageIndex = tailStage
			out = append(out, st)
		}
	}

	return out
}
