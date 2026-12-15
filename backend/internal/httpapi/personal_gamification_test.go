package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"

	"pulse-backend/internal/domain"
)

func TestPersonalGamificationLevelBoundariesAndIsolation(t *testing.T) {
	now := time.Date(2027, 3, 10, 12, 0, 0, 0, time.UTC)
	srv, cleanup := newTestServer(t, now)
	defer cleanup()
	srv.cfg.XPPerLevel = 100
	ctx := context.Background()
	for _, id := range []string{"level-A", "level-B"} {
		if _, err := srv.store.UpsertUser(ctx, domain.User{ID: id, DisplayName: id, AuthSource: domain.AuthSourceMirea}); err != nil {
			t.Fatal(err)
		}
		if err := srv.store.CreateSession(ctx, domain.Session{Token: id, UserID: id, ExpiresAt: now.Add(time.Hour), CreatedAt: now}); err != nil {
			t.Fatal(err)
		}
	}
	read := func(token, query string, total, level, inLevel, remaining, rewarded int) {
		t.Helper()
		rec := doReq(t, srv.Handler(), http.MethodGet, "/api/profile/gamification"+query, token, nil)
		if rec.Code != 200 {
			t.Fatalf("progress: %d %s", rec.Code, rec.Body.String())
		}
		var result struct {
			TotalXP   int `json:"totalXp"`
			Level     int `json:"level"`
			InLevel   int `json:"xpInLevel"`
			Remaining int `json:"xpRemaining"`
			Rewarded  int `json:"rewardedAssignments"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		if result.TotalXP != total || result.Level != level || result.InLevel != inLevel || result.Remaining != remaining || result.Rewarded != rewarded {
			t.Fatalf("wrong personal progress: %+v", result)
		}
	}
	read("level-A", "", 0, 1, 0, 100, 0)
	due := now.Add(-time.Hour)
	sent := due.Add(-time.Minute)
	acts := []domain.SdoActivity{}
	for i := 0; i < 9; i++ {
		acts = append(acts, domain.SdoActivity{SdoModID: fmt.Sprint(i), CourseID: int64(i%2 + 1), IsSubmitted: true, SdoDueAt: &due, SubmittedAt: &sent})
	}
	if err := srv.store.AwardSubmissionXP(ctx, "level-A", acts, 10, now); err != nil {
		t.Fatal(err)
	}
	read("level-A", "", 90, 1, 90, 10, 9)
	acts = append(acts, domain.SdoActivity{SdoModID: "10", CourseID: 2, IsSubmitted: true, SdoDueAt: &due, SubmittedAt: &sent})
	if err := srv.store.AwardSubmissionXP(ctx, "level-A", acts, 10, now); err != nil {
		t.Fatal(err)
	}
	read("level-A", "", 100, 2, 0, 100, 10)
	read("level-B", "?userId=level-A", 0, 1, 0, 100, 0)
	if rec := doReq(t, srv.Handler(), http.MethodGet, "/api/profile/gamification?userId=level-A", "", nil); rec.Code != 401 {
		t.Fatal("guest progress access was not rejected")
	}
	srv.cfg.XPPerLevel = 0 // Invalid/disabled interval must never divide by zero.
	read("level-A", "", 100, 2, 0, 100, 10)
}

func TestDemoXPAfterRepeatedSync(t *testing.T) {
	now := time.Date(2026, 12, 15, 9, 0, 0, 0, time.UTC)
	srv, cleanup := newTestServer(t, now)
	defer cleanup()
	srv.cfg.OnTimeSubmissionXP = 10
	h := srv.Handler()
	rec := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{"mode": "demo", "accountId": "demo-efbo-13"})
	var login domain.AuthLoginResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &login); err != nil || login.SessionToken == "" {
		t.Fatal("demo login", rec.Code, err)
	}
	for i := 0; i < 2; i++ {
		sync := doReq(t, h, http.MethodPost, "/api/sdo/sync", login.SessionToken, map[string]any{"group": login.User.GroupTitle})
		if sync.Code != 200 {
			t.Fatal(sync.Body.String())
		}
		rec = doReq(t, h, http.MethodGet, "/api/subjects/roadmap?subjectId=18590", login.SessionToken, nil)
		var result domain.SubjectRoadmapResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil || result.EarnedXP != 10 || result.EarnedPoints != 8 || result.DataSource != "demo" {
			t.Fatal(rec.Body.String(), err)
		}
		statuses := map[string]bool{}
		for _, node := range result.Nodes {
			statuses[string(node.Status)] = true
		}
		if !statuses["submitted"] || !statuses["overdue"] || !statuses["upcoming"] {
			t.Fatal(statuses)
		}
	}
	ledger, err := srv.store.ListSubmissionXP(context.Background(), login.User.ID)
	if err != nil || len(ledger) != 0 {
		t.Fatal(ledger, err)
	}
}
