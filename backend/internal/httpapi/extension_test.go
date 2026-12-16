package httpapi

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"pulse-backend/internal/config"
	"pulse-backend/internal/domain"
)

func TestWeeklyScopeAndSources(t *testing.T) {
	now := time.Date(2026, 12, 15, 12, 0, 0, 0, config.MoscowLoc)
	srv, cleanup := newTestServer(t, now)
	defer cleanup()
	h := srv.Handler()
	var token string
	for _, id := range []string{"demo-efbo-17", "demo-starosta-13", "demo-efbo-13"} {
		res := doReq(t, h, "POST", "/api/auth/login", "", map[string]any{"mode": "demo", "accountId": id})
		var login domain.AuthLoginResponse
		if json.Unmarshal(res.Body.Bytes(), &login) != nil || login.SessionToken == "" {
			t.Fatal(res.Body.String())
		}
		token = login.SessionToken
	}
	for _, path := range []string{"/api/profile/weekly", "/api/subjects/study?course=18590"} {
		if doReq(t, h, http.MethodGet, path, "", nil).Code != 401 {
			t.Fatal("guest", path)
		}
	}
	prev := doReq(t, h, "GET", "/api/profile/weekly?back=1", token, nil)
	var response struct {
		Rows  []standing
		Start string
	}
	if err := json.Unmarshal(prev.Body.Bytes(), &response); err != nil || len(response.Rows) != 2 || response.Start != "07.12.2026" || !response.Rows[0].Me || response.Rows[0].Score != 1 {
		t.Fatal(prev.Body.String(), err)
	}
	current := doReq(t, h, "GET", "/api/profile/weekly", token, nil)
	if err := json.Unmarshal(current.Body.Bytes(), &response); err != nil || len(response.Rows) != 2 || response.Rows[0].Score != 0 || response.Rows[1].Place != 1 {
		t.Fatal(current.Body.String(), err)
	}
	res := doReq(t, h, "GET", "/api/subjects/study?course=18590", token, nil)
	var materials struct {
		Demo  bool
		Items []struct{ URL, Text string }
	}
	if err := json.Unmarshal(res.Body.Bytes(), &materials); err != nil || !materials.Demo || len(materials.Items) < 4 || materials.Items[0].URL == "" || materials.Items[0].Text == "" {
		t.Fatal(res.Body.String(), err)
	}
}

func TestMondayMoscow(t *testing.T) {
	if weekStart(time.Date(2026, 12, 13, 21, 0, 0, 0, time.UTC), 0).Day() != 14 {
		t.Fatal("incorrect Monday boundary")
	}
	if weekStart(time.Date(2026, 12, 13, 20, 59, 59, 0, time.UTC), 0).Day() != 7 {
		t.Fatal("incorrect Sunday boundary")
	}
}
