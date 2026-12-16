package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"sync"
	"testing"
	"time"

	"pulse-backend/internal/config"
	"pulse-backend/internal/domain"
	"pulse-backend/internal/store/sqlite"
)

type isolatedRoadmapCollector struct {
	entered chan string
	release chan struct{}
	due     time.Time
}

func (c *isolatedRoadmapCollector) Collect(ctx context.Context, session string, _ []int64, _ time.Time) ([]domain.SdoActivity, string, error) {
	c.entered <- session
	select {
	case <-c.release:
	case <-ctx.Done():
		return nil, "", ctx.Err()
	}
	act := domain.SdoActivity{CourseID: 1, CourseName: "П1", SdoModID: "Р1", Title: "Р1", Kind: "assign", SdoDueAt: &c.due}
	if session == "C1" {
		sent := c.due.Add(-time.Minute)
		act.SubmittedAt = &sent
		act.IsSubmitted = true
	}
	return []domain.SdoActivity{act}, "live", nil
}

func TestConcurrentStudentsDoNotSharePersonalSDOResults(t *testing.T) {
	now := time.Date(2027, 3, 10, 12, 0, 0, 0, config.MoscowLoc)
	st, err := sqlite.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	ctx := context.Background()
	for _, id := range []string{"C1", "C2"} {
		if _, err := st.UpsertUser(ctx, domain.User{ID: id, DisplayName: id, GroupTitle: "G", AuthSource: domain.AuthSourceSdoSession}); err != nil {
			t.Fatal(err)
		}
		if err := st.CreateSession(ctx, domain.Session{Token: id, UserID: id, MoodleSession: id, ExpiresAt: now.Add(time.Hour), CreatedAt: now}); err != nil {
			t.Fatal(err)
		}
	}
	c := &isolatedRoadmapCollector{entered: make(chan string, 2), release: make(chan struct{}), due: now.Add(-time.Hour)}
	cfg := config.Load()
	cfg.OnTimeSubmissionXP = 10
	srv := NewServer(cfg, st, &roadmapStubSchedule{group: "G"}, c, nil, nil).WithClock(func() time.Time { return now })
	var wg sync.WaitGroup
	results := make(chan int, 2)
	for _, id := range []string{"C1", "C2"} {
		wg.Add(1)
		go func(id string) {
			defer wg.Done()
			results <- doReq(t, srv.Handler(), http.MethodPost, "/api/sdo/sync", id, map[string]any{"group": "G"}).Code
		}(id)
	}
	// Both collectors must enter before either result is released. A group-only
	// singleflight key would cause the second student's call to disappear here.
	seen := map[string]bool{}
	for i := 0; i < 2; i++ {
		select {
		case id := <-c.entered:
			seen[id] = true
		case <-time.After(3 * time.Second):
			close(c.release)
			wg.Wait()
			t.Fatal("personal SDO requests were shared")
		}
	}
	close(c.release)
	wg.Wait()
	close(results)
	for status := range results {
		if status != 200 {
			t.Fatalf("sync status %d", status)
		}
	}
	if len(seen) != 2 {
		t.Fatalf("expected distinct sessions: %v", seen)
	}
	for _, id := range []string{"C1", "C2"} {
		rewards, err := st.ListSubmissionXP(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		want := 0
		if id == "C1" {
			want = 10
		}
		if rewards["Р1"] != want {
			t.Fatalf("%s: rewards %v", id, rewards)
		}
		subs, err := st.ListStudentSubmissions(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		if len(subs) != 1 || subs[0].IsSubmitted != (id == "C1") {
			t.Fatalf("%s: submissions %+v", id, subs)
		}
	}
}

func TestGamificationSyncAndRoadmapAcceptance(t *testing.T) {
	now := time.Date(2027, 3, 10, 12, 0, 0, 0, config.MoscowLoc)
	due := time.Date(2027, 3, 10, 10, 0, 0, 0, config.MoscowLoc)
	sent, yesterday, tomorrow := due.Add(-time.Minute), due.AddDate(0, 0, -1), due.AddDate(0, 0, 1).Add(8*time.Hour)
	points := 8.0
	acts := []domain.SdoActivity{
		{CourseID: 1, CourseName: "П1", SdoModID: "Р3", Title: "Р3", Kind: "assign", SdoDueAt: &tomorrow, SdoURL: "https://online-edu.mirea.ru/mod/assign/view.php?id=3"},
		{CourseID: 1, CourseName: "П1", SdoModID: "Р1", Title: "Р1", Kind: "assign", SdoDueAt: &due, SubmittedAt: &sent, IsSubmitted: true, Points: &points, SdoURL: "https://online-edu.mirea.ru/mod/assign/view.php?id=1"},
		{CourseID: 1, CourseName: "П1", SdoModID: "Р2", Title: "Р2", Kind: "assign", SdoDueAt: &yesterday, SdoURL: "https://online-edu.mirea.ru/mod/assign/view.php?id=2"},
		{CourseID: 2, CourseName: "Другой предмет", SdoModID: "other", Title: "Other", Kind: "assign", SdoDueAt: &due},
	}
	st, err := sqlite.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	ctx := context.Background()
	for _, id := range []string{"C1", "C2"} {
		if _, err := st.UpsertUser(ctx, domain.User{ID: id, DisplayName: id, GroupTitle: "G", AuthSource: domain.AuthSourceSdoSession}); err != nil {
			t.Fatal(err)
		}
		if err := st.CreateSession(ctx, domain.Session{Token: id, UserID: id, MoodleSession: id, ExpiresAt: now.Add(time.Hour), CreatedAt: now}); err != nil {
			t.Fatal(err)
		}
	}
	cfg := config.Load()
	cfg.OnTimeSubmissionXP = 10
	cfg.SemesterStart = time.Date(2027, 2, 1, 0, 0, 0, 0, config.MoscowLoc)
	srv := NewServer(cfg, st, &roadmapStubSchedule{group: "G"}, &roadmapStubSdo{activities: acts}, nil, nil).WithClock(func() time.Time { return now })
	h := srv.Handler()
	for i := 0; i < 2; i++ {
		rec := doReq(t, h, http.MethodPost, "/api/sdo/sync", "C1", map[string]any{"group": "G"})
		if rec.Code != 200 {
			t.Fatalf("sync: %d %s", rec.Code, rec.Body.String())
		}
	}
	rec := doReq(t, h, http.MethodGet, "/api/subjects/roadmap?group=G&subjectId=1", "C1", nil)
	if rec.Code != 200 {
		t.Fatalf("roadmap: %d %s", rec.Code, rec.Body.String())
	}
	var resp domain.SubjectRoadmapResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.TotalNodes != 3 || resp.SubmittedNodes != 1 || resp.EarnedXP != 10 || resp.EarnedPoints != 8 || resp.SubjectID != "1" {
		t.Fatalf("acceptance: %+v", resp)
	}
	if resp.Nodes[0].SdoModID != "Р2" || resp.Nodes[1].SdoModID != "Р1" || resp.Nodes[2].SdoModID != "Р3" || !resp.Nodes[2].IsCurrentNext {
		t.Fatalf("order/nearest: %+v", resp.Nodes)
	}
	if resp.Nodes[0].Status != "overdue" || resp.Nodes[1].Status != "submitted" || resp.Nodes[2].Status != "upcoming" {
		t.Fatalf("statuses: %+v", resp.Nodes)
	}
	// Other users and guests never receive the first student's reward ledger.
	for _, token := range []string{"C2", ""} {
		if token == "C2" {
			if err := st.UpsertStudentSubmissionSync(ctx, domain.StudentSubmissionSyncMeta{UserID: "C2", GroupID: "G", Source: "live", SyncedAt: now, ExpiresAt: now.Add(time.Hour)}); err != nil {
				t.Fatal(err)
			}
		}
		rec = doReq(t, h, http.MethodGet, "/api/subjects/roadmap?group=G&subjectId=1", token, nil)
		if rec.Code != 200 {
			t.Fatalf("isolation: %d %s", rec.Code, rec.Body.String())
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatal(err)
		}
		if resp.EarnedXP != 0 || resp.SubmittedNodes != 0 || resp.EarnedPoints != 0 {
			t.Fatalf("leaked personal data: %+v", resp)
		}
	}
	for _, id := range []string{"bad", "-1", "0"} {
		if rec := doReq(t, h, http.MethodGet, "/api/subjects/roadmap?subjectId="+id, "C1", nil); rec.Code != 400 {
			t.Fatalf("invalid ID accepted: %s", id)
		}
	}
	if rec := doReq(t, h, http.MethodPost, "/api/sdo/sync", "C1", map[string]any{"group": "G", "moodleSession": "C2"}); rec.Code != 403 {
		t.Fatalf("foreign session accepted: %d", rec.Code)
	}
	// Fallback examples cannot award real XP, even if they look submitted.
	if err := srv.saveStudentSubmissionsFromActivities(ctx, "C2", "G", "fallback", acts, now); err != nil {
		t.Fatal(err)
	}
	rewards, err := st.ListSubmissionXP(ctx, "C2")
	if err != nil || len(rewards) != 0 {
		t.Fatalf("fixture rewarded: %v %v", rewards, err)
	}
}

func TestRoadmapEmptyAllDoneAndDateOrdering(t *testing.T) {
	now := time.Date(2027, 3, 10, 12, 0, 0, 0, config.MoscowLoc)
	early, late := now.Add(-time.Hour), now.Add(time.Hour)
	dl := []domain.AlignedDeadline{
		{CourseID: 1, SubjectName: "П1", SdoModID: "one", Title: "Практика №1", SdoDueAt: &late, IsSubmitted: true},
		{CourseID: 1, SubjectName: "П1", SdoModID: "nine", Title: "Практика №9", SdoDueAt: &early, IsSubmitted: true},
		{CourseID: 2, SubjectName: "П1", SdoModID: "other", Title: "Same name, other ID"},
	}
	resp := buildSubjectRoadmap("G", "", 1, dl, now)
	if resp.TotalNodes != 2 || resp.ProgressPercent != 100 || resp.Nodes[0].SdoModID != "nine" {
		t.Fatalf("all done/order/filter: %+v", resp)
	}
	for _, n := range resp.Nodes {
		if n.IsCurrentNext {
			t.Fatal("all done has nearest node")
		}
	}
	empty := buildSubjectRoadmap("G", "", 3, dl, now)
	if empty.Nodes == nil || empty.TotalNodes != 0 || empty.ProgressPercent != 0 || empty.SubjectID != "3" {
		t.Fatalf("empty: %+v", empty)
	}
}
