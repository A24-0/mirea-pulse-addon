package httpapi

import (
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
)

func (s *Server) handleGetSubjectRoadmap(w http.ResponseWriter, r *http.Request) {
	subject := strings.TrimSpace(r.URL.Query().Get("subject"))
	subjectID := strings.TrimSpace(r.URL.Query().Get("subjectId"))
	var courseID int64
	if subjectID != "" {
		var err error
		courseID, err = strconv.ParseInt(subjectID, 10, 64)
		if err != nil || courseID <= 0 {
			s.writeError(w, http.StatusBadRequest, "ERR_INVALID_INPUT", "Некорректный subjectId")
			return
		}
	}
	if subject == "" && subjectID == "" {
		s.writeError(w, http.StatusBadRequest, "ERR_INVALID_INPUT", "Параметр subject или subjectId обязателен")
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
				s.writeError(w, http.StatusInternalServerError, "ERR_SUBMISSION_SYNC", "Не удалось сохранить сдачи и XP")
				return
			}
		} else {
			if err := s.ensureStudentSubmissions(r.Context(), authUser, moodleSession, group, nowMSK, false); err != nil {
				status, code, msg := mapDomainErrStatus(err)
				s.writeError(w, status, code, msg)
				return
			}
		}
		subs, err := s.store.ListStudentSubmissions(r.Context(), authUser.ID)
		if err != nil {
			s.writeError(w, 500, "ERR_STORAGE", "Не удалось загрузить прогресс")
			return
		}
		stored = overlayStudentSubmissions(stored, subs, nowMSK)
	} else {
		stored = overlayStudentSubmissions(stored, nil, nowMSK)
	}

	resp := buildSubjectRoadmap(group, subject, courseID, stored, nowMSK)
	resp.DataSource = cacheMeta.Source
	if isAuth && authUser.AuthSource == domain.AuthSourceDemo {
		resp.DataSource = "demo"
	}
	resp.XPPerAssignment = s.cfg.OnTimeSubmissionXP
	if isAuth {
		rewards, err := s.store.ListSubmissionXP(r.Context(), authUser.ID)
		if err != nil {
			s.writeError(w, 500, "ERR_STORAGE", "Не удалось загрузить XP")
			return
		}
		for i := range resp.Nodes {
			resp.Nodes[i].EarnedXP = rewards[resp.Nodes[i].SdoModID]
			resp.EarnedXP += resp.Nodes[i].EarnedXP
		}
	}
	s.writeJSON(w, http.StatusOK, resp)
}

// Only real SDO assignments contribute to progress. An elapsed lesson is not a submission.
func buildSubjectRoadmap(group, subject string, courseID int64, deadlines []domain.AlignedDeadline, now time.Time) domain.SubjectRoadmapResponse {
	resp := domain.SubjectRoadmapResponse{Group: group, SubjectName: aligner.CleanSubjectDisplay(subject), CourseID: courseID, Nodes: []domain.RoadmapNode{}}
	if courseID > 0 {
		resp.SubjectID = strconv.FormatInt(courseID, 10)
	}
	seen := make(map[string]bool)
	for _, d := range deadlines {
		if d.AlignmentReason == "archived_stale_sdo" || d.AlignmentReason == "schedule_session_step" {
			continue
		}
		if courseID > 0 {
			if d.CourseID != courseID {
				continue
			}
		} else if !aligner.MatchSubject(d.SubjectName, subject) {
			continue
		}
		if seen[d.SdoModID] {
			continue
		}
		seen[d.SdoModID] = true
		// Use the published SDO deadline, with aligned dates as a display fallback.
		due := roadmapSortTime(d)
		if d.IsSubmitted || d.SubmittedAt != nil {
			d.Status = domain.DeadlineStatusSubmitted
		} else if due != nil && due.Before(now) {
			d.Status = domain.DeadlineStatusOverdue
		} else {
			d.Status = domain.DeadlineStatusUpcoming
		}
		tier, kind, label := classifyRoadmapNode(d)
		resp.Nodes = append(resp.Nodes, domain.RoadmapNode{AlignedDeadline: d, NodeTier: tier, StepKind: kind, ShortLabel: label, StageIndex: 1})
		if len(resp.Nodes) == 1 {
			resp.SubjectName = aligner.CleanSubjectDisplay(d.SubjectName)
		}
		if resp.CourseID == 0 && d.CourseID > 0 {
			resp.CourseID = d.CourseID
			resp.SubjectID = strconv.FormatInt(d.CourseID, 10)
		}
	}
	sort.SliceStable(resp.Nodes, func(i, j int) bool {
		a, b := resp.Nodes[i], resp.Nodes[j]
		if cmp := compareOptionalTimes(roadmapSortTime(a.AlignedDeadline), roadmapSortTime(b.AlignedDeadline)); cmp != 0 {
			return cmp < 0
		}
		if a.Title != b.Title {
			return a.Title < b.Title
		}
		return a.SdoModID < b.SdoModID
	})
	stage := 1
	nextFound := false
	for i := range resp.Nodes {
		n := &resp.Nodes[i]
		n.StageIndex = stage
		if n.NodeTier == "milestone" {
			stage++
			resp.MilestonesTotal++
		}
		if n.Status == domain.DeadlineStatusSubmitted {
			resp.SubmittedNodes++
			if n.NodeTier == "milestone" {
				resp.MilestonesSubmitted++
			}
		}
		if !nextFound && n.Status == domain.DeadlineStatusUpcoming && roadmapSortTime(n.AlignedDeadline) != nil {
			n.IsCurrentNext = true
			nextFound = true
		}
		if n.Points != nil {
			resp.EarnedPoints += *n.Points
		}
		if n.MaxPoints != nil {
			resp.MaxPoints += *n.MaxPoints
		}
	}
	resp.TotalNodes = len(resp.Nodes)
	if resp.TotalNodes > 0 {
		resp.ProgressPercent = int(math.Round(float64(resp.SubmittedNodes) * 100 / float64(resp.TotalNodes)))
	}
	return resp
}

func roadmapSortTime(d domain.AlignedDeadline) *time.Time {
	if d.SdoDueAt != nil {
		return d.SdoDueAt
	}
	return d.EffectiveDueAt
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
