package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"pulse-backend/internal/config"
	"pulse-backend/internal/domain"
	"pulse-backend/internal/store/sqlite"
)

type roadmapStubSchedule struct {
	group   string
	lessons []domain.LessonItem
}

func (s *roadmapStubSchedule) Search(_ context.Context, _, _ string) ([]domain.ScheduleTarget, string, error) {
	return nil, "live", nil
}

func (s *roadmapStubSchedule) ResolveTarget(_ context.Context, targetQuery string) (domain.ScheduleTarget, error) {
	title := s.group
	if title == "" {
		title = targetQuery
	}
	return domain.ScheduleTarget{
		TargetType:  1,
		TargetTitle: title,
		FullTitle:   title,
		Kind:        "group",
	}, nil
}

func (s *roadmapStubSchedule) GetSchedule(_ context.Context, group string, _, _ time.Time) (domain.ScheduleResult, error) {
	title := s.group
	if title == "" {
		title = group
	}
	return domain.ScheduleResult{
		Target: domain.ScheduleTarget{
			TargetType:  1,
			TargetTitle: title,
			FullTitle:   title,
			Kind:        "group",
		},
		Lessons:       s.lessons,
		LessonsByDate: map[string][]domain.LessonItem{},
		Source:        "live",
	}, nil
}

type roadmapStubSdo struct {
	activities []domain.SdoActivity
}

func (s *roadmapStubSdo) Collect(_ context.Context, _ string, _ []int64, _ time.Time) ([]domain.SdoActivity, string, error) {
	return s.activities, "live", nil
}

func TestClassifyRoadmapNode(t *testing.T) {
	cases := []struct {
		name       string
		dl         domain.AlignedDeadline
		wantTier   string
		wantKind   string
		wantLabel  string
	}{
		{
			name:      "KR milestone",
			dl:        domain.AlignedDeadline{Title: "КР №1: Основы", Kind: "assign"},
			wantTier:  "milestone",
			wantKind:  "kr",
			wantLabel: "КР №1",
		},
		{
			name:      "Control work full Russian name",
			dl:        domain.AlignedDeadline{Title: "Контрольная работа №2", Kind: "assign"},
			wantTier:  "milestone",
			wantKind:  "kr",
			wantLabel: "КР №2",
		},
		{
			name:      "Final quiz milestone",
			dl:        domain.AlignedDeadline{Title: "Итоговое тестирование", Kind: "quiz"},
			wantTier:  "milestone",
			wantKind:  "quiz",
			wantLabel: "Итог. тест",
		},
		{
			name:      "Lab step",
			dl:        domain.AlignedDeadline{Title: "Лабораторная работа №2: Сокеты", Kind: "assign"},
			wantTier:  "step",
			wantKind:  "lab",
			wantLabel: "ЛАБ 2",
		},
		{
			name:      "Practice PR step",
			dl:        domain.AlignedDeadline{Title: "ПР №3: HTTP-сервер", Kind: "assign"},
			wantTier:  "step",
			wantKind:  "practice",
			wantLabel: "ПР №3",
		},
		{
			name:      "Practice PZ step",
			dl:        domain.AlignedDeadline{Title: "Практическое задание 4", Kind: "assign"},
			wantTier:  "step",
			wantKind:  "practice",
			wantLabel: "ПЗ 4",
		},
		{
			name:      "TK range step",
			dl:        domain.AlignedDeadline{Title: "ТК 5-6: Авторизация", Kind: "assign"},
			wantTier:  "step",
			wantKind:  "practice",
			wantLabel: "ТК 5-6",
		},
		{
			name:      "Regular quiz step",
			dl:        domain.AlignedDeadline{Title: "Тест по разделу", Kind: "quiz"},
			wantTier:  "step",
			wantKind:  "quiz",
			wantLabel: "Тест",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			tier, kind, label := classifyRoadmapNode(tc.dl)
			if tier != tc.wantTier || kind != tc.wantKind || label != tc.wantLabel {
				t.Fatalf("classifyRoadmapNode(%q) = (%q, %q, %q), want (%q, %q, %q)",
					tc.dl.Title, tier, kind, label, tc.wantTier, tc.wantKind, tc.wantLabel)
			}
		})
	}
}

func TestSubjectRoadmapEndpoint(t *testing.T) {
	now := time.Date(2026, time.November, 1, 12, 0, 0, 0, config.MoscowLoc)
	st, err := sqlite.Open(":memory:")
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer func() { _ = st.Close() }()

	cfg := config.Load()
	cfg.SemesterStart = time.Date(2026, time.September, 1, 0, 0, 0, 0, config.MoscowLoc)
	cfg.ScheduleCacheTTL = 2 * time.Hour

	group := "ЭФБО-13-24"
	subject := "Программирование корпоративных систем"
	courseID := int64(18590)

	srv := NewServer(
		cfg,
		st,
		&roadmapStubSchedule{group: group},
		&roadmapStubSdo{},
		nil,
		nil,
	).WithClock(func() time.Time { return now })

	ts := func(m time.Month, d int) *time.Time {
		v := time.Date(2026, m, d, 23, 59, 0, 0, config.MoscowLoc)
		return &v
	}
	pts := func(v float64) *float64 { return &v }

	// Seed pre-aligned group deadlines in SQLite cache (mixed order, undated current-semester quiz, archived previous-year quiz).
	seededDeadlines := []domain.AlignedDeadline{
		{
			ID:              "dl-kr2",
			GroupID:         group,
			CourseID:        courseID,
			SdoModID:        "mod-kr2",
			Kind:            "assign",
			Title:           "КР №2: Сервисы",
			SubjectName:     subject,
			EffectiveDueAt:  ts(time.November, 20),
			DueSource:       domain.DueSourceAssignPage,
			Status:          domain.DeadlineStatusUpcoming,
			Strategy:        domain.StrategyOnOrBeforeClass,
			AlignmentReason: "aligned_before_class",
		},
		{
			ID:              "dl-pr1",
			GroupID:         group,
			CourseID:        courseID,
			SdoModID:        "mod-pr1",
			Kind:            "assign",
			Title:           "ПР №1: Настройка среды",
			SubjectName:     subject,
			EffectiveDueAt:  ts(time.October, 10),
			DueSource:       domain.DueSourceAssignPage,
			Status:          domain.DeadlineStatusUpcoming,
			Strategy:        domain.StrategyOnOrBeforeClass,
			AlignmentReason: "aligned_before_class",
		},
		{
			ID:              "dl-lab2",
			GroupID:         group,
			CourseID:        courseID,
			SdoModID:        "mod-lab2",
			Kind:            "assign",
			Title:           "Лабораторная работа №2: REST API",
			SubjectName:     subject,
			EffectiveDueAt:  ts(time.October, 18),
			DueSource:       domain.DueSourceAssignPage,
			Status:          domain.DeadlineStatusUpcoming,
			Strategy:        domain.StrategyOnOrBeforeClass,
			AlignmentReason: "aligned_before_class",
		},
		{
			ID:              "dl-kr1",
			GroupID:         group,
			CourseID:        courseID,
			SdoModID:        "mod-kr1",
			Kind:            "assign",
			Title:           "КР №1: Базовый бэкенд",
			SubjectName:     subject,
			EffectiveDueAt:  ts(time.October, 25),
			DueSource:       domain.DueSourceAssignPage,
			Status:          domain.DeadlineStatusUpcoming,
			Strategy:        domain.StrategyOnOrBeforeClass,
			AlignmentReason: "aligned_before_class",
		},
		{
			ID:              "dl-pr3",
			GroupID:         group,
			CourseID:        courseID,
			SdoModID:        "mod-pr3",
			Kind:            "assign",
			Title:           "ПР №3: Базы данных",
			SubjectName:     subject,
			EffectiveDueAt:  ts(time.November, 10),
			DueSource:       domain.DueSourceAssignPage,
			Status:          domain.DeadlineStatusUpcoming,
			Strategy:        domain.StrategyOnOrBeforeClass,
			AlignmentReason: "aligned_before_class",
		},
		{
			ID:              "dl-undated-quiz",
			GroupID:         group,
			CourseID:        courseID,
			SdoModID:        "mod-undated-quiz",
			Kind:            "quiz",
			Title:           "Тест по архитектуре",
			SubjectName:     subject,
			EffectiveDueAt:  nil,
			DueSource:       domain.DueSourceCourseCard,
			Status:          domain.DeadlineStatusUpcoming,
			Strategy:        domain.StrategyOnOrBeforeClass,
			AlignmentReason: "undated_sdo",
		},
		{
			ID:              "dl-archived-quiz",
			GroupID:         group,
			CourseID:        courseID,
			SdoModID:        "mod-archived-quiz",
			Kind:            "quiz",
			Title:           "Старый тест 2025",
			SubjectName:     subject,
			EffectiveDueAt:  nil,
			IsStaleSdoDue:   true,
			DueSource:       domain.DueSourceQuizPage,
			Status:          domain.DeadlineStatusUpcoming,
			Strategy:        domain.StrategyOnOrBeforeClass,
			AlignmentReason: "archived_stale_sdo",
		},
		{
			ID:              "dl-other-subject",
			GroupID:         group,
			CourseID:        18739,
			SdoModID:        "mod-other",
			Kind:            "assign",
			Title:           "ПР №1: DevOps",
			SubjectName:     "DevOps и автоматизация",
			EffectiveDueAt:  ts(time.October, 12),
			DueSource:       domain.DueSourceAssignPage,
			Status:          domain.DeadlineStatusUpcoming,
			Strategy:        domain.StrategyOnOrBeforeClass,
			AlignmentReason: "aligned_before_class",
		},
	}

	ctx := context.Background()
	if err := st.UpsertGroupDeadlines(ctx, group, seededDeadlines); err != nil {
		t.Fatalf("seed deadlines: %v", err)
	}
	if err := st.UpsertGroupCacheMeta(ctx, domain.GroupDeadlineCacheMeta{
		Group:           group,
		Source:          "live",
		ContentHash:     "test-hash-roadmap",
		SyncedAt:        now.UTC(),
		ExpiresAt:       now.UTC().Add(2 * time.Hour),
		ActivitiesCount: len(seededDeadlines),
		AlignedCount:    len(seededDeadlines),
	}); err != nil {
		t.Fatalf("seed cache meta: %v", err)
	}

	// Create two distinct students in the same group to verify zero cross-student leakage.
	userA := domain.User{
		ID:          "student-a",
		DisplayName: "Студент А",
		Email:       "a@example.test",
		Role:        domain.RoleStudent,
		GroupTitle:  group,
		AuthSource:  domain.AuthSourceMirea,
		CreatedAt:   now.UTC(),
	}
	userB := domain.User{
		ID:          "student-b",
		DisplayName: "Студент Б",
		Email:       "b@example.test",
		Role:        domain.RoleStudent,
		GroupTitle:  group,
		AuthSource:  domain.AuthSourceMirea,
		CreatedAt:   now.UTC(),
	}
	for _, u := range []domain.User{userA, userB} {
		if _, err := st.UpsertUser(ctx, u); err != nil {
			t.Fatalf("upsert user %s: %v", u.ID, err)
		}
		if err := st.CreateSession(ctx, domain.Session{
			Token:     "tok-" + u.ID,
			UserID:    u.ID,
			ExpiresAt: time.Now().UTC().Add(24 * time.Hour),
			CreatedAt: time.Now().UTC(),
		}); err != nil {
			t.Fatalf("create session %s: %v", u.ID, err)
		}
		if err := st.UpsertStudentSubmissionSync(ctx, domain.StudentSubmissionSyncMeta{
			UserID:    u.ID,
			GroupID:   group,
			Source:    "live",
			SyncedAt:  now.UTC(),
			ExpiresAt: now.UTC().Add(2 * time.Hour),
		}); err != nil {
			t.Fatalf("upsert sync meta %s: %v", u.ID, err)
		}
	}

	// Student A submitted ПР №1, ЛАБ 2, КР №1, and the undated quiz.
	subAt := time.Date(2026, time.October, 9, 18, 0, 0, 0, config.MoscowLoc)
	if err := st.UpsertStudentSubmissions(ctx, userA.ID, []domain.StudentSubmission{
		{UserID: userA.ID, CourseID: courseID, SdoModID: "mod-pr1", IsSubmitted: true, SubmittedAt: &subAt, Points: pts(5), MaxPoints: pts(5), UpdatedAt: now.UTC()},
		{UserID: userA.ID, CourseID: courseID, SdoModID: "mod-lab2", IsSubmitted: true, SubmittedAt: &subAt, Points: pts(8), MaxPoints: pts(10), UpdatedAt: now.UTC()},
		{UserID: userA.ID, CourseID: courseID, SdoModID: "mod-kr1", IsSubmitted: true, SubmittedAt: &subAt, Points: pts(18), MaxPoints: pts(20), UpdatedAt: now.UTC()},
		{UserID: userA.ID, CourseID: courseID, SdoModID: "mod-undated-quiz", IsSubmitted: true, SubmittedAt: &subAt, Points: pts(4), MaxPoints: pts(5), UpdatedAt: now.UTC()},
		{UserID: userA.ID, CourseID: courseID, SdoModID: "mod-pr3", IsSubmitted: false, MaxPoints: pts(10), UpdatedAt: now.UTC()},
		{UserID: userA.ID, CourseID: courseID, SdoModID: "mod-kr2", IsSubmitted: false, MaxPoints: pts(20), UpdatedAt: now.UTC()},
	}); err != nil {
		t.Fatalf("upsert submissions A: %v", err)
	}

	// Student B submitted nothing.
	if err := st.UpsertStudentSubmissions(ctx, userB.ID, []domain.StudentSubmission{}); err != nil {
		t.Fatalf("upsert submissions B: %v", err)
	}

	h := srv.Handler()

	// 1. Missing subject -> 400 ERR_INVALID_INPUT.
	rec := doReq(t, h, http.MethodGet, "/api/subjects/roadmap?group="+url.QueryEscape(group), "", nil)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("missing subject: expected 400, got %d (%s)", rec.Code, rec.Body.String())
	}
	var errResp struct {
		Code string `json:"code"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &errResp)
	if errResp.Code != "ERR_INVALID_INPUT" {
		t.Fatalf("missing subject: expected ERR_INVALID_INPUT, got %q", errResp.Code)
	}

	// 2. Unknown subject -> 200 OK with empty nodes slice.
	rec = doReq(t, h, http.MethodGet, "/api/subjects/roadmap?group="+url.QueryEscape(group)+"&subject="+url.QueryEscape("Философия [2026]"), "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("unknown subject: expected 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	var emptyResp domain.SubjectRoadmapResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &emptyResp); err != nil {
		t.Fatalf("decode empty roadmap: %v", err)
	}
	if len(emptyResp.Nodes) != 0 || emptyResp.TotalNodes != 0 || emptyResp.SubjectName != "Философия" {
		t.Fatalf("unexpected empty roadmap: %+v", emptyResp)
	}

	// 3. Authenticated Student A: verify ordering, archived exclusion, undated inclusion, isCurrentNext, and stats.
	path := "/api/subjects/roadmap?group=" + url.QueryEscape(group) + "&subject=" + url.QueryEscape("ПКС")
	rec = doReq(t, h, http.MethodGet, path, "tok-"+userA.ID, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("student A roadmap: expected 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	var respA domain.SubjectRoadmapResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &respA); err != nil {
		t.Fatalf("decode roadmap A: %v", err)
	}

	// Expected 6 nodes (archived_stale_sdo excluded, undated_sdo included):
	// Stage 1: ПР №1 (step) -> ЛАБ 2 (step) -> КР №1 (milestone)
	// Stage 2: ПР №3 (step) -> Тест (undated step) -> КР №2 (milestone)
	wantOrder := []struct {
		modID      string
		tier       string
		kind       string
		stage      int
		status     string
		isNext     bool
		shortLabel string
	}{
		{"mod-pr1", "step", "practice", 1, domain.DeadlineStatusSubmitted, false, "ПР №1"},
		{"mod-lab2", "step", "lab", 1, domain.DeadlineStatusSubmitted, false, "ЛАБ 2"},
		{"mod-kr1", "milestone", "kr", 1, domain.DeadlineStatusSubmitted, false, "КР №1"},
		{"mod-pr3", "step", "practice", 2, domain.DeadlineStatusUpcoming, true, "ПР №3"},
		{"mod-undated-quiz", "step", "quiz", 2, domain.DeadlineStatusSubmitted, false, "Тест"},
		{"mod-kr2", "milestone", "kr", 2, domain.DeadlineStatusUpcoming, false, "КР №2"},
	}

	if len(respA.Nodes) != len(wantOrder) {
		t.Fatalf("student A: got %d nodes, want %d: %+v", len(respA.Nodes), len(wantOrder), respA.Nodes)
	}
	for i, w := range wantOrder {
		got := respA.Nodes[i]
		if got.SdoModID != w.modID || got.NodeTier != w.tier || got.StepKind != w.kind ||
			got.StageIndex != w.stage || got.Status != w.status || got.IsCurrentNext != w.isNext ||
			got.ShortLabel != w.shortLabel {
			t.Fatalf("node[%d] = {mod:%s tier:%s kind:%s stage:%d status:%s next:%v label:%s}, want %+v",
				i, got.SdoModID, got.NodeTier, got.StepKind, got.StageIndex, got.Status, got.IsCurrentNext, got.ShortLabel, w)
		}
	}

	if respA.CourseID != courseID || respA.TotalNodes != 6 || respA.SubmittedNodes != 4 ||
		respA.MilestonesTotal != 2 || respA.MilestonesSubmitted != 1 ||
		respA.EarnedPoints != 35 || respA.MaxPoints != 70 || respA.ProgressPercent != 67 {
		t.Fatalf("unexpected student A summary: %+v", respA)
	}

	// 4. Authenticated Student B: must NOT see Student A's submissions; first node (mod-pr1) is currentNext, undated quiz is "upcoming".
	rec = doReq(t, h, http.MethodGet, path, "tok-"+userB.ID, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("student B roadmap: expected 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	var respB domain.SubjectRoadmapResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &respB); err != nil {
		t.Fatalf("decode roadmap B: %v", err)
	}
	if respB.SubmittedNodes != 0 || respB.MilestonesSubmitted != 0 || respB.EarnedPoints != 0 || respB.ProgressPercent != 0 {
		t.Fatalf("student B leaked student A progress: %+v", respB)
	}
	nextCount := 0
	for i, n := range respB.Nodes {
		if n.IsCurrentNext {
			nextCount++
			if i != 0 || n.SdoModID != "mod-pr1" {
				t.Fatalf("student B: expected isCurrentNext on index 0 (mod-pr1), got index %d (%s)", i, n.SdoModID)
			}
		}
		if n.SdoModID == "mod-undated-quiz" && n.Status != domain.DeadlineStatusUpcoming {
			t.Fatalf("student B: undated quiz expected status upcoming, got %q", n.Status)
		}
		if n.SdoModID == "mod-pr1" && n.Status != domain.DeadlineStatusOverdue {
			t.Fatalf("student B: past due mod-pr1 expected status overdue, got %q", n.Status)
		}
	}
	if nextCount != 1 {
		t.Fatalf("student B: expected exactly 1 isCurrentNext node, got %d", nextCount)
	}
}

func TestPksRoadmapHasFullMilestonesAndSemesterPracticeSteps(t *testing.T) {
	now := time.Date(2026, time.December, 14, 12, 0, 0, 0, config.MoscowLoc)
	srv, cleanup := newTestServer(t, now)
	defer cleanup()
	h := srv.Handler()

	for _, group := range []string{"ЭФБО-13-24", "ЭФБО-17-24"} {
		t.Run(group, func(t *testing.T) {
			path := "/api/subjects/roadmap?group=" + url.QueryEscape(group) +
				"&subject=" + url.QueryEscape("Программирование корпоративных систем")
			rec := doReq(t, h, http.MethodGet, path, "", nil)
			if rec.Code != http.StatusOK {
				t.Fatalf("%s roadmap failed (%d): %s", group, rec.Code, rec.Body.String())
			}

			var resp domain.SubjectRoadmapResponse
			if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
				t.Fatalf("%s decode roadmap: %v", group, err)
			}

			if resp.CourseID != 18688 {
				t.Fatalf("%s expected courseId=18688, got %d", group, resp.CourseID)
			}
			if resp.TotalNodes < 12 || len(resp.Nodes) != resp.TotalNodes {
				t.Fatalf("%s expected full semester roadmap (totalNodes >= 12), got totalNodes=%d len=%d", group, resp.TotalNodes, len(resp.Nodes))
			}
			if resp.MilestonesTotal != 4 {
				t.Fatalf("%s expected 4 KR milestones, got %d", group, resp.MilestonesTotal)
			}

			krIdx := make(map[string]int)
			quizIdx := -1
			practiceStepCount := 0
			nextCount := 0

			for i, n := range resp.Nodes {
				if n.IsCurrentNext {
					nextCount++
				}
				if n.NodeTier == "milestone" && n.StepKind == "kr" {
					krIdx[n.ShortLabel] = i
					if !strings.Contains(n.SdoURL, "/mod/assign/view.php?id=") {
						t.Fatalf("%s milestone %q has invalid SdoURL %q", group, n.ShortLabel, n.SdoURL)
					}
				}
				if n.AlignmentReason == "schedule_session_step" {
					practiceStepCount++
					if n.NodeTier != "step" || n.StepKind != "practice" {
						t.Fatalf("%s synthesized step %+v expected tier=step kind=practice", group, n)
					}
					if !strings.Contains(n.SdoURL, "/course/view.php?id=18688") {
						t.Fatalf("%s synthesized step %q expected course/view.php?id=18688 link, got %q", group, n.ShortLabel, n.SdoURL)
					}
				}
				if n.StepKind == "quiz" {
					quizIdx = i
				}
			}

			for _, label := range []string{"КР №1", "КР №2", "КР №3", "КР №4"} {
				if _, ok := krIdx[label]; !ok {
					t.Fatalf("%s missing milestone %q in roadmap: %+v", group, label, resp.Nodes)
				}
			}
			if !(krIdx["КР №1"] < krIdx["КР №2"] && krIdx["КР №2"] < krIdx["КР №3"] && krIdx["КР №3"] < krIdx["КР №4"]) {
				t.Fatalf("%s milestones out of order: %+v", group, krIdx)
			}
			if practiceStepCount < 8 {
				t.Fatalf("%s expected >= 8 synthesized semester ПР steps, got %d", group, practiceStepCount)
			}
			// Verify practice steps are interleaved before each КР milestone (not all clumped at start or end).
			if krIdx["КР №1"] == 0 ||
				krIdx["КР №2"]-krIdx["КР №1"] <= 1 ||
				krIdx["КР №3"]-krIdx["КР №2"] <= 1 ||
				krIdx["КР №4"]-krIdx["КР №3"] <= 1 {
				t.Fatalf("%s expected ПР steps interleaved before every КР, got milestone indices %+v", group, krIdx)
			}
			if quizIdx <= krIdx["КР №4"] {
				t.Fatalf("%s expected final quiz after КР №4 (idx %d), got quizIdx=%d", group, krIdx["КР №4"], quizIdx)
			}
			if nextCount != 1 {
				t.Fatalf("%s expected exactly 1 isCurrentNext node, got %d", group, nextCount)
			}
		})
	}
}
