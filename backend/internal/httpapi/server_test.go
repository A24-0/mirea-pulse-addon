package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"pulse-backend/internal/client/auth"
	"pulse-backend/internal/client/schedule"
	"pulse-backend/internal/client/sdo"
	"pulse-backend/internal/config"
	"pulse-backend/internal/domain"
	"pulse-backend/internal/store/sqlite"
)

func newTestServer(t *testing.T, clock time.Time) (*Server, func()) {
	t.Helper()
	st, err := sqlite.Open(":memory:")
	if err != nil {
		t.Fatalf("open sqlite memory: %v", err)
	}

	cfg := config.Load()
	cfg.MireaScheduleBase = "http://127.0.0.1:1"
	cfg.MireaScheduleFallback = ""
	cfg.MireaSdoBase = "http://127.0.0.1:1"
	cfg.MireaSsoBase = "http://127.0.0.1:1"
	cfg.SemesterStart = time.Date(2026, 9, 1, 0, 0, 0, 0, config.MoscowLoc)

	schedClient := schedule.NewClient(cfg)
	sdoCollector := sdo.NewCollector(cfg)
	authClient := auth.NewClient(cfg)

	srv := NewServer(cfg, st, schedClient, sdoCollector, authClient, nil).WithClock(func() time.Time {
		return clock
	})
	return srv, func() { _ = st.Close() }
}

func doReq(t *testing.T, handler http.Handler, method, path, token string, body any) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Fatalf("encode body: %v", err)
		}
	}
	req := httptest.NewRequest(method, path, &buf)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec
}

func TestAuthDemoAccountsPreferencesAndLogoutFlow(t *testing.T) {
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, config.MoscowLoc)
	srv, cleanup := newTestServer(t, now)
	defer cleanup()
	h := srv.Handler()

	// 1. Health check.
	rec := doReq(t, h, http.MethodGet, "/api/health", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("health expected 200, got %d", rec.Code)
	}

	// 2. Demo accounts must contain zero real PII.
	rec = doReq(t, h, http.MethodGet, "/api/auth/accounts", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("accounts expected 200, got %d", rec.Code)
	}
	rawBody := rec.Body.String()
	if strings.Contains(rawBody, "Ахмеров") || strings.Contains(rawBody, "24Т0752") {
		t.Fatalf("demo accounts leaked real PII")
	}
	var accResp struct {
		Accounts []domain.DemoAccount `json:"accounts"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &accResp)
	if len(accResp.Accounts) < 3 {
		t.Fatalf("expected at least 3 demo accounts, got %d", len(accResp.Accounts))
	}

	// 3. Demo login auto-detects ЭФБО-13-24 and returns initial group schedule.
	rec = doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode":      "demo",
		"accountId": "demo-efbo-13",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("demo-efbo-13 login failed (%d): %s", rec.Code, rec.Body.String())
	}
	var login13 domain.AuthLoginResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &login13)
	if login13.User.GroupTitle != "ЭФБО-13-24" || login13.SessionToken == "" || len(login13.ActiveGroupSchedule) == 0 {
		t.Fatalf("unexpected login13 response: user=%+v schedLen=%d", login13.User, len(login13.ActiveGroupSchedule))
	}
	assertLessonsByDateMatches(t, "POST /api/auth/login demo-efbo-13", login13.ActiveGroupSchedule, login13.LessonsByDate)

	// 4. Demo login for ЭФБО-17-24 auto-detects ЭФБО-17-24.
	rec = doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode":      "demo",
		"accountId": "demo-efbo-17",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("demo-efbo-17 login failed (%d): %s", rec.Code, rec.Body.String())
	}
	var login17 domain.AuthLoginResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &login17)
	if login17.User.GroupTitle != "ЭФБО-17-24" || len(login17.ActiveGroupSchedule) == 0 {
		t.Fatalf("unexpected login17 response: user=%+v schedLen=%d", login17.User, len(login17.ActiveGroupSchedule))
	}
	assertLessonsByDateMatches(t, "POST /api/auth/login demo-efbo-17", login17.ActiveGroupSchedule, login17.LessonsByDate)

	// 5. GET /api/auth/me works with Bearer token.
	rec = doReq(t, h, http.MethodGet, "/api/auth/me", login13.SessionToken, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("/api/auth/me expected 200, got %d", rec.Code)
	}

	// 6. PUT /api/profile/preferences independent updates:
	// First set deadlinePeriod = "30d", then change ONLY calendarMode = "deadlines_only",
	// and verify deadlinePeriod stays "30d" and activeGroup stays "ЭФБО-13-24"!
	rec = doReq(t, h, http.MethodPut, "/api/profile/preferences", login13.SessionToken, map[string]any{
		"deadlinePeriod": "30d",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("PUT deadlinePeriod failed (%d): %s", rec.Code, rec.Body.String())
	}

	rec = doReq(t, h, http.MethodPut, "/api/profile/preferences", login13.SessionToken, map[string]any{
		"calendarMode": "deadlines_only",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("PUT calendarMode failed (%d): %s", rec.Code, rec.Body.String())
	}

	rec = doReq(t, h, http.MethodGet, "/api/profile/preferences", login13.SessionToken, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET preferences failed: %d", rec.Code)
	}
	var prefResp struct {
		Preferences domain.UserPreferences `json:"preferences"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &prefResp)
	if prefResp.Preferences.CalendarMode != domain.CalendarModeDeadlinesOnly ||
		prefResp.Preferences.DeadlinePeriod != domain.DeadlinePeriod30D ||
		prefResp.Preferences.ActiveGroup != "ЭФБО-13-24" {
		t.Fatalf("preferences overwrite bug detected: %+v", prefResp.Preferences)
	}

	// 7. Logout invalidates token.
	rec = doReq(t, h, http.MethodPost, "/api/auth/logout", login13.SessionToken, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("logout expected 200, got %d", rec.Code)
	}
	rec = doReq(t, h, http.MethodGet, "/api/auth/me", login13.SessionToken, nil)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 after logout, got %d", rec.Code)
	}
}

func TestScheduleEndpointsDeadlinesPeriodAndSyncIdempotency(t *testing.T) {
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, config.MoscowLoc)
	srv, cleanup := newTestServer(t, now)
	defer cleanup()
	h := srv.Handler()

	// 1. Schedule search (group, teacher, room).
	rec := doReq(t, h, http.MethodGet, "/api/schedule/search?q=ЭФБО&target=group", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("search failed (%d): %s", rec.Code, rec.Body.String())
	}
	var searchResp struct {
		Items []domain.ScheduleTarget `json:"items"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &searchResp)
	if len(searchResp.Items) < 2 {
		t.Fatalf("expected >=2 EFBO groups in search, got %d", len(searchResp.Items))
	}

	// 2. Schedule fetch & compare.
	rec = doReq(t, h, http.MethodGet, "/api/schedule?target=ЭФБО-13-24&from=2026-12-14&to=2026-12-20", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("get schedule failed: %d", rec.Code)
	}
	var schedResp domain.ScheduleResult
	_ = json.Unmarshal(rec.Body.Bytes(), &schedResp)
	if len(schedResp.Lessons) == 0 {
		t.Fatalf("expected lessons for ЭФБО-13-24")
	}
	assertLessonsByDateMatches(t, "GET /api/schedule", schedResp.Lessons, schedResp.LessonsByDate)

	// Empty schedule range must emit {} for lessonsByDate and [] for lessons (never null).
	emptyRec := doReq(t, h, http.MethodGet, "/api/schedule?target=ЭФБО-13-24&from=2026-07-01&to=2026-07-02", "", nil)
	if emptyRec.Code != http.StatusOK {
		t.Fatalf("empty range schedule failed: %d", emptyRec.Code)
	}
	emptyJSON := emptyRec.Body.String()
	if !strings.Contains(emptyJSON, `"lessons":[]`) || !strings.Contains(emptyJSON, `"lessonsByDate":{}`) {
		t.Fatalf("expected empty JSON array and object for empty range, got: %s", emptyJSON)
	}

	rec = doReq(t, h, http.MethodGet, "/api/schedule/compare?targets=ЭФБО-13-24,ЭФБО-17-24&from=2026-12-14&to=2026-12-20", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("compare failed (%d): %s", rec.Code, rec.Body.String())
	}
	var cmpResp domain.ScheduleCompareResult
	_ = json.Unmarshal(rec.Body.Bytes(), &cmpResp)
	if len(cmpResp.Schedules) != 2 || len(cmpResp.CommonFreeSlots) == 0 {
		t.Fatalf("unexpected compare result: scheds=%d free=%d", len(cmpResp.Schedules), len(cmpResp.CommonFreeSlots))
	}
	for _, sc := range cmpResp.Schedules {
		assertLessonsByDateMatches(t, "GET /api/schedule/compare "+sc.Target.TargetTitle, sc.Lessons, sc.LessonsByDate)
	}

	// 3. Repeated POST /api/sdo/sync must be strictly idempotent (zero duplicate rows).
	authRec := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{"mode": "demo", "accountId": "demo-efbo-13"})
	var authRes domain.AuthLoginResponse
	_ = json.Unmarshal(authRec.Body.Bytes(), &authRes)
	rec1 := doReq(t, h, http.MethodPost, "/api/sdo/sync", authRes.SessionToken, map[string]any{"group": "ЭФБО-13-24"})
	if rec1.Code != http.StatusOK {
		t.Fatalf("sync1 failed (%d): %s", rec1.Code, rec1.Body.String())
	}
	var sync1 domain.SyncResult
	_ = json.Unmarshal(rec1.Body.Bytes(), &sync1)

	rec2 := doReq(t, h, http.MethodPost, "/api/sdo/sync", authRes.SessionToken, map[string]any{"group": "ЭФБО-13-24"})
	if rec2.Code != http.StatusOK {
		t.Fatalf("sync2 failed (%d): %s", rec2.Code, rec2.Body.String())
	}
	var sync2 domain.SyncResult
	_ = json.Unmarshal(rec2.Body.Bytes(), &sync2)

	if sync1.AlignedCount == 0 || sync1.AlignedCount != sync2.AlignedCount {
		t.Fatalf("expected idempotent aligned count across syncs: %d vs %d", sync1.AlignedCount, sync2.AlignedCount)
	}
	listAfter, err := srv.store.ListGroupDeadlines(t.Context(), "ЭФБО-13-24")
	if err != nil || len(listAfter) != sync1.AlignedCount {
		t.Fatalf("expected %d rows in DB after 2 syncs, got %d (err=%v)", sync1.AlignedCount, len(listAfter), err)
	}

	// 4. Period filtering: today vs 7d vs 30d.
	// Check today=2026-12-19T12:00:00+03:00 (must include 10:40 ПЭПС pair earlier the same day!).
	recToday := doReq(t, h, http.MethodGet, "/api/deadlines?group=ЭФБО-13-24&period=today&now=2026-12-19T12:00:00%2B03:00", "", nil)
	if recToday.Code != http.StatusOK {
		t.Fatalf("deadlines today failed (%d): %s", recToday.Code, recToday.Body.String())
	}
	var dlToday struct {
		Deadlines []domain.AlignedDeadline `json:"deadlines"`
	}
	_ = json.Unmarshal(recToday.Body.Bytes(), &dlToday)
	if len(dlToday.Deadlines) == 0 {
		t.Fatalf("expected 2026-12-19 deadlines included in period=today even at 12:00 MSK")
	}

	// Check 7d vs 30d from 2026-12-14: 30d includes Dec 28 items while 7d excludes them.
	rec7d := doReq(t, h, http.MethodGet, "/api/deadlines?group=ЭФБО-13-24&period=7d&now=2026-12-14T12:00:00%2B03:00", "", nil)
	rec30d := doReq(t, h, http.MethodGet, "/api/deadlines?group=ЭФБО-13-24&period=30d&now=2026-12-14T12:00:00%2B03:00", "", nil)
	var dl7d, dl30d struct {
		Deadlines []domain.AlignedDeadline `json:"deadlines"`
	}
	_ = json.Unmarshal(rec7d.Body.Bytes(), &dl7d)
	_ = json.Unmarshal(rec30d.Body.Bytes(), &dl30d)
	if len(dl7d.Deadlines) == 0 || len(dl30d.Deadlines) <= len(dl7d.Deadlines) {
		t.Fatalf("expected 30d strictly larger than 7d (due to late-Dec items): 7d=%d 30d=%d", len(dl7d.Deadlines), len(dl30d.Deadlines))
	}
}

func TestSdoSessionCookieLoginAndBrowserSessionCookie(t *testing.T) {
	sdoSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/login/index.php" {
			_, _ = w.Write([]byte(`<html><input type="hidden" name="logintoken" value="x"></html>`))
			return
		}
		if r.URL.Path == "/auth/oidc/" {
			_, _ = w.Write([]byte(`<html><script>var kcContext={"pageId":"login.ftl","loginAction":"http://` + r.Host + `/realms/mirea/login-actions/authenticate"};</script></html>`))
			return
		}
		if r.URL.Path == "/realms/mirea/login-actions/authenticate" {
			_, _ = w.Write([]byte(`<html><script>var kcContext={"pageId":"login-otp","loginAction":"http://` + r.Host + `/realms/mirea/login-actions/authenticate"};</script><input name="otp"/></html>`))
			return
		}
		ck, err := r.Cookie("MoodleSession")
		if err != nil || ck.Value != "real-test-moodle-cookie" {
			http.Redirect(w, r, "/login/index.php", http.StatusFound)
			return
		}
		switch r.URL.Path {
		case "/my/":
			_, _ = w.Write([]byte(`<html><body><div class="usertext">Тестовый Студент СДО</div><a href="/course/view.php?id=18691">ПЭПС</a></body></html>`))
		case "/user/profile.php":
			_, _ = w.Write([]byte(`<html><body><dd>ЭФБО-17-24</dd></body></html>`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer sdoSrv.Close()

	st, err := sqlite.Open(":memory:")
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer st.Close()

	cfg := config.Load()
	cfg.MireaScheduleBase = "http://127.0.0.1:1"
	cfg.MireaScheduleFallback = ""
	cfg.MireaSdoBase = sdoSrv.URL
	cfg.MireaSsoBase = sdoSrv.URL
	cfg.SemesterStart = time.Date(2026, 9, 1, 0, 0, 0, 0, config.MoscowLoc)
	cfg.EnableLiveMireaAuth = true

	srv := NewServer(cfg, st, schedule.NewClient(cfg), sdo.NewCollector(cfg), auth.NewClient(cfg), nil).
		WithClock(func() time.Time { return time.Date(2026, 12, 14, 12, 0, 0, 0, config.MoscowLoc) })
	h := srv.Handler()

	// 1. Invalid sdo_session fails with 401.
	badRec := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode":          "sdo_session",
		"moodleSession": "bad-cookie",
	})
	if badRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on invalid sdo_session, got %d: %s", badRec.Code, badRec.Body.String())
	}

	// 2. Valid sdo_session succeeds, auto-detects ЭФБО-17-24, sets pulse_session cookie.
	okRec := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode":          "sdo_session",
		"moodleSession": "real-test-moodle-cookie",
	})
	if okRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on valid sdo_session, got %d: %s", okRec.Code, okRec.Body.String())
	}
	var loginRes domain.AuthLoginResponse
	_ = json.Unmarshal(okRec.Body.Bytes(), &loginRes)
	if loginRes.User.GroupTitle != "ЭФБО-17-24" || !loginRes.User.SdoConnected {
		t.Fatalf("unexpected sdo_session login user: %+v", loginRes.User)
	}
	assertLessonsByDateMatches(t, "POST /api/auth/login sdo_session", loginRes.ActiveGroupSchedule, loginRes.LessonsByDate)

	var sessionCookie *http.Cookie
	for _, ck := range okRec.Result().Cookies() {
		if ck.Name == sessionCookieName {
			sessionCookie = ck
			break
		}
	}
	if sessionCookie == nil || sessionCookie.Value == "" {
		t.Fatalf("expected pulse_session cookie set on login")
	}

	// 3. Authenticate GET /api/auth/me using ONLY the pulse_session cookie.
	meReq := httptest.NewRequest(http.MethodGet, "/api/auth/me", nil)
	meReq.AddCookie(sessionCookie)
	meRec := httptest.NewRecorder()
	h.ServeHTTP(meRec, meReq)
	if meRec.Code != http.StatusOK {
		t.Fatalf("expected 200 with pulse_session cookie, got %d", meRec.Code)
	}

	// 4. mirea credential login hitting 2FA surfaces 428 ERR_2FA_REQUIRED cleanly.
	twoFARec := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode":     "mirea",
		"username": "student",
		"password": "secret",
	})
	if twoFARec.Code != http.StatusPreconditionRequired {
		t.Fatalf("expected 428 ERR_2FA_REQUIRED, got %d: %s", twoFARec.Code, twoFARec.Body.String())
	}

	// 5. POST /api/sdo/sync with expired MoodleSession hitting Keycloak SSO must return 401 (never silent fallback).
	kcSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "https://sso.mirea.ru/realms/mirea/protocol/openid-connect/auth?client_id=moodle", http.StatusFound)
	}))
	defer kcSrv.Close()

	cfgKC := config.Load()
	cfgKC.MireaScheduleBase = "http://127.0.0.1:1"
	cfgKC.MireaScheduleFallback = ""
	cfgKC.MireaSdoBase = kcSrv.URL
	cfgKC.SemesterStart = time.Date(2026, 9, 1, 0, 0, 0, 0, config.MoscowLoc)
	cfgKC.EnableLiveMireaAuth = true
	srvKC := NewServer(cfgKC, st, schedule.NewClient(cfgKC), sdo.NewCollector(cfgKC), auth.NewClient(cfgKC), nil).
		WithClock(func() time.Time { return time.Date(2026, 12, 14, 12, 0, 0, 0, config.MoscowLoc) })
	syncExpiredRec := doReq(t, srvKC.Handler(), http.MethodPost, "/api/sdo/sync", loginRes.SessionToken, map[string]any{
		"group": loginRes.User.GroupTitle,
	})
	if syncExpiredRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on expired SDO session hitting Keycloak SSO, got %d: %s", syncExpiredRec.Code, syncExpiredRec.Body.String())
	}
}

func assertLessonsByDateMatches(t *testing.T, label string, lessons []domain.LessonItem, byDate map[string][]domain.LessonItem) {
	t.Helper()
	if len(lessons) == 0 {
		t.Fatalf("%s: expected non-empty lessons", label)
	}
	if len(byDate) == 0 {
		t.Fatalf("%s: expected non-empty lessonsByDate", label)
	}
	totalGrouped := 0
	for dateKey, dayLessons := range byDate {
		if len(dateKey) != 10 || dateKey[4] != '-' || dateKey[7] != '-' {
			t.Fatalf("%s: invalid dateIso key %q", label, dateKey)
		}
		if len(dayLessons) == 0 {
			t.Fatalf("%s: empty lesson list for date %s", label, dateKey)
		}
		for i, l := range dayLessons {
			totalGrouped++
			if l.DateISO != dateKey {
				t.Fatalf("%s: lesson DateISO %q != map key %q", label, l.DateISO, dateKey)
			}
			if i > 0 {
				prev := dayLessons[i-1]
				if prev.PairNumber > l.PairNumber || (prev.PairNumber == l.PairNumber && prev.TimeStart > l.TimeStart) {
					t.Fatalf("%s: date %s lessons not sorted by pairNumber/timeStart: %+v before %+v", label, dateKey, prev, l)
				}
			}
		}
	}
	if totalGrouped != len(lessons) {
		t.Fatalf("%s: grouped lessons count %d != flat lessons count %d", label, totalGrouped, len(lessons))
	}
}

type countingSdoCollector struct {
	calls         atomic.Int64
	liveCalls     atomic.Int64
	fallbackCalls atomic.Int64
	collectFn     func(ctx context.Context, moodleSession string, courseIDs []int64, now time.Time) ([]domain.SdoActivity, string, error)
}

func (c *countingSdoCollector) Collect(ctx context.Context, moodleSession string, courseIDs []int64, now time.Time) ([]domain.SdoActivity, string, error) {
	c.calls.Add(1)
	if strings.TrimSpace(moodleSession) != "" {
		c.liveCalls.Add(1)
	} else {
		c.fallbackCalls.Add(1)
	}
	if c.collectFn != nil {
		return c.collectFn(ctx, moodleSession, courseIDs, now)
	}
	return sdo.FallbackSdoActivities("https://online-edu.mirea.ru", now), "fallback", nil
}

type stubMireaAuthClient struct {
	loginSessionFn func(ctx context.Context, cookie string) (domain.MireaAuthOutcome, error)
}

func (a *stubMireaAuthClient) LoginWithMoodleSession(ctx context.Context, cookie string) (domain.MireaAuthOutcome, error) {
	if a.loginSessionFn != nil {
		return a.loginSessionFn(ctx, cookie)
	}
	return domain.MireaAuthOutcome{
		DisplayName:   "Студент СДО",
		Email:         cookie + "@edu.mirea.ru",
		StudentCode:   "00Т0001",
		GroupTitle:    "ЭФБО-13-24",
		MoodleSession: cookie,
		AuthSource:    domain.AuthSourceSdoSession,
	}, nil
}

func (a *stubMireaAuthClient) LoginWithCredentials(_ context.Context, _, _ string) (domain.MireaAuthOutcome, error) {
	return domain.MireaAuthOutcome{}, domain.ErrInvalidCredentials
}

func (a *stubMireaAuthClient) Submit2FACode(_ context.Context, _, _ string) (domain.MireaAuthOutcome, error) {
	return domain.MireaAuthOutcome{}, domain.ErrInvalidCredentials
}

func newTestServerWithMocks(t *testing.T, clock time.Time, collector domain.SdoCollector, authClient domain.MireaAuthClient) (*Server, func()) {
	t.Helper()
	st, err := sqlite.Open(":memory:")
	if err != nil {
		t.Fatalf("open sqlite memory: %v", err)
	}
	cfg := config.Load()
	cfg.MireaScheduleBase = "http://127.0.0.1:1"
	cfg.MireaScheduleFallback = ""
	cfg.MireaSdoBase = "http://127.0.0.1:1"
	cfg.MireaSsoBase = "http://127.0.0.1:1"
	cfg.SemesterStart = time.Date(2026, 9, 1, 0, 0, 0, 0, config.MoscowLoc)
	cfg.ScheduleCacheTTL = 1 * time.Hour
	cfg.EnableLiveMireaAuth = true

	if authClient == nil {
		authClient = auth.NewClient(cfg)
	}
	srv := NewServer(cfg, st, schedule.NewClient(cfg), collector, authClient, nil).WithClock(func() time.Time {
		return clock
	})
	return srv, func() { _ = st.Close() }
}

func TestSharedGroupDeadlinesCacheAcrossUsers(t *testing.T) {
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, config.MoscowLoc)
	collector := &countingSdoCollector{}
	srv, cleanup := newTestServerWithMocks(t, now, collector, nil)
	defer cleanup()
	h := srv.Handler()

	// 1. User A (demo-efbo-13, group ЭФБО-13-24) logs in -> triggers exactly 1 Collect call.
	recA := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode":      "demo",
		"accountId": "demo-efbo-13",
	})
	if recA.Code != http.StatusOK {
		t.Fatalf("user A login failed (%d): %s", recA.Code, recA.Body.String())
	}
	var loginA domain.AuthLoginResponse
	if err := json.Unmarshal(recA.Body.Bytes(), &loginA); err != nil {
		t.Fatalf("decode loginA: %v", err)
	}
	if collector.calls.Load() != 1 {
		t.Fatalf("expected exactly 1 Collect call after User A login, got %d", collector.calls.Load())
	}
	if len(loginA.Deadlines) == 0 || loginA.DeadlinesCache == nil {
		t.Fatalf("expected non-empty deadlines and deadlinesCache on User A login")
	}
	if loginA.DeadlinesCache.Cached {
		t.Fatalf("expected User A deadlinesCache.cached == false, got true")
	}
	if loginA.DeadlinesCache.ContentHash == "" {
		t.Fatalf("expected non-empty contentHash on User A login")
	}
	if loginA.DeadlinesCache.Source != "fallback" || loginA.DeadlinesCache.Group != "ЭФБО-13-24" {
		t.Fatalf("unexpected User A deadlinesCache: %+v", loginA.DeadlinesCache)
	}

	// 2. User B (demo-starosta-13, same group ЭФБО-13-24) logs in -> 0 additional Collect calls, cached: true, identical contentHash.
	recB := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode":      "demo",
		"accountId": "demo-starosta-13",
	})
	if recB.Code != http.StatusOK {
		t.Fatalf("user B login failed (%d): %s", recB.Code, recB.Body.String())
	}
	var loginB domain.AuthLoginResponse
	if err := json.Unmarshal(recB.Body.Bytes(), &loginB); err != nil {
		t.Fatalf("decode loginB: %v", err)
	}
	if collector.calls.Load() != 1 {
		t.Fatalf("expected 0 additional Collect calls for User B login (total 1), got %d", collector.calls.Load())
	}
	if len(loginB.Deadlines) != len(loginA.Deadlines) {
		t.Fatalf("expected User B deadlines len %d == User A %d", len(loginB.Deadlines), len(loginA.Deadlines))
	}
	if loginB.DeadlinesCache == nil || !loginB.DeadlinesCache.Cached {
		t.Fatalf("expected User B deadlinesCache.cached == true, got %+v", loginB.DeadlinesCache)
	}
	if loginB.DeadlinesCache.ContentHash != loginA.DeadlinesCache.ContentHash {
		t.Fatalf("expected identical contentHash across same-group users: %q vs %q", loginB.DeadlinesCache.ContentHash, loginA.DeadlinesCache.ContentHash)
	}

	// 3. GET /api/deadlines for User B -> cache.cached == true with 0 additional Collect calls.
	recDL := doReq(t, h, http.MethodGet, "/api/deadlines?period=all", loginB.SessionToken, nil)
	if recDL.Code != http.StatusOK {
		t.Fatalf("GET /api/deadlines failed (%d): %s", recDL.Code, recDL.Body.String())
	}
	var dlResp struct {
		Deadlines []domain.AlignedDeadline       `json:"deadlines"`
		Cache     *domain.GroupDeadlineCacheMeta `json:"cache"`
	}
	if err := json.Unmarshal(recDL.Body.Bytes(), &dlResp); err != nil {
		t.Fatalf("decode GET /api/deadlines: %v", err)
	}
	if collector.calls.Load() != 1 {
		t.Fatalf("expected 0 additional Collect calls on GET /api/deadlines (total 1), got %d", collector.calls.Load())
	}
	if dlResp.Cache == nil || !dlResp.Cache.Cached {
		t.Fatalf("expected GET /api/deadlines cache.cached == true, got %+v", dlResp.Cache)
	}
	if dlResp.Cache.ContentHash != loginA.DeadlinesCache.ContentHash {
		t.Fatalf("expected GET /api/deadlines contentHash %q == %q", dlResp.Cache.ContentHash, loginA.DeadlinesCache.ContentHash)
	}
}

func TestGroupCacheFallbackToLiveUpgrade(t *testing.T) {
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, config.MoscowLoc)
	collector := &countingSdoCollector{
		collectFn: func(_ context.Context, moodleSession string, _ []int64, now time.Time) ([]domain.SdoActivity, string, error) {
			acts := sdo.FallbackSdoActivities("https://online-edu.mirea.ru", now)
			if strings.TrimSpace(moodleSession) != "" {
				// Live scrape returns slightly updated due date to verify contentHash changes on upgrade.
				if len(acts) > 0 && acts[0].SdoDueAt != nil {
					shifted := acts[0].SdoDueAt.Add(2 * time.Hour)
					acts[0].SdoDueAt = &shifted
				}
				return acts, "live", nil
			}
			return acts, "fallback", nil
		},
	}
	srv, cleanup := newTestServerWithMocks(t, now, collector, &stubMireaAuthClient{})
	defer cleanup()
	h := srv.Handler()

	// 1. Demo login warms cache with source: "fallback".
	recDemo := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode":      "demo",
		"accountId": "demo-efbo-13",
	})
	if recDemo.Code != http.StatusOK {
		t.Fatalf("demo login failed (%d): %s", recDemo.Code, recDemo.Body.String())
	}
	var demoLogin domain.AuthLoginResponse
	_ = json.Unmarshal(recDemo.Body.Bytes(), &demoLogin)
	if demoLogin.DeadlinesCache == nil || demoLogin.DeadlinesCache.Source != "fallback" || demoLogin.DeadlinesCache.Cached {
		t.Fatalf("expected fallback uncached warmup, got %+v", demoLogin.DeadlinesCache)
	}
	if collector.calls.Load() != 1 || collector.fallbackCalls.Load() != 1 {
		t.Fatalf("expected 1 fallback collect call, got total=%d fallback=%d", collector.calls.Load(), collector.fallbackCalls.Load())
	}

	// 2. Live sdo_session login for ЭФБО-13-24 upgrades the shared cache once to source: "live".
	recLive1 := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode":          "sdo_session",
		"moodleSession": "live-cookie-user-1",
	})
	if recLive1.Code != http.StatusOK {
		t.Fatalf("live1 login failed (%d): %s", recLive1.Code, recLive1.Body.String())
	}
	var live1 domain.AuthLoginResponse
	_ = json.Unmarshal(recLive1.Body.Bytes(), &live1)
	if live1.DeadlinesCache == nil || live1.DeadlinesCache.Source != "live" || live1.DeadlinesCache.Cached {
		t.Fatalf("expected live uncached upgrade, got %+v", live1.DeadlinesCache)
	}
	if live1.DeadlinesCache.ContentHash == "" || live1.DeadlinesCache.ContentHash == demoLogin.DeadlinesCache.ContentHash {
		t.Fatalf("expected updated live contentHash, got %q vs fallback %q", live1.DeadlinesCache.ContentHash, demoLogin.DeadlinesCache.ContentHash)
	}
	if collector.calls.Load() != 2 || collector.liveCalls.Load() != 1 {
		t.Fatalf("expected 2 total calls (1 live), got total=%d live=%d", collector.calls.Load(), collector.liveCalls.Load())
	}

	// 3. Subsequent same-group live user receives live cached deadlines with 0 additional collector calls.
	recLive2 := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode":          "sdo_session",
		"moodleSession": "live-cookie-user-2",
	})
	if recLive2.Code != http.StatusOK {
		t.Fatalf("live2 login failed (%d): %s", recLive2.Code, recLive2.Body.String())
	}
	var live2 domain.AuthLoginResponse
	_ = json.Unmarshal(recLive2.Body.Bytes(), &live2)
	if live2.DeadlinesCache == nil || !live2.DeadlinesCache.Cached || live2.DeadlinesCache.Source != "live" {
		t.Fatalf("expected cached live deadlines for live2, got %+v", live2.DeadlinesCache)
	}
	if live2.DeadlinesCache.ContentHash != live1.DeadlinesCache.ContentHash {
		t.Fatalf("expected identical live contentHash for live2: %q vs %q", live2.DeadlinesCache.ContentHash, live1.DeadlinesCache.ContentHash)
	}
	if collector.calls.Load() != 2 {
		t.Fatalf("expected 0 additional Collect calls for live2 (total 2), got %d", collector.calls.Load())
	}
}

func TestLoginResilienceOnSdoErrorAndExplicitSyncExpiredSession(t *testing.T) {
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, config.MoscowLoc)
	var failAll atomic.Bool
	collector := &countingSdoCollector{
		collectFn: func(_ context.Context, moodleSession string, _ []int64, now time.Time) ([]domain.SdoActivity, string, error) {
			if failAll.Load() {
				return nil, "", domain.ErrUpstreamUnavailable
			}
			switch strings.TrimSpace(moodleSession) {
			case "transient-upstream-error":
				return nil, "", domain.ErrUpstreamUnavailable
			case "expired-moodle-session":
				return nil, "", &domain.AuthError{
					Code:    "ERR_SESSION_EXPIRED",
					Message: "Сессия СДО истекла",
					Cause:   domain.ErrSessionExpired,
				}
			default:
				return sdo.FallbackSdoActivities("https://online-edu.mirea.ru", now), "fallback", nil
			}
		},
	}
	srv, cleanup := newTestServerWithMocks(t, now, collector, &stubMireaAuthClient{})
	defer cleanup()
	h := srv.Handler()

	// 1. Live SDO scrape fails transiently during login -> login still succeeds (200) and falls back cleanly.
	rec1 := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode":          "sdo_session",
		"moodleSession": "transient-upstream-error",
	})
	if rec1.Code != http.StatusOK {
		t.Fatalf("expected 200 on transient SDO error during login, got %d: %s", rec1.Code, rec1.Body.String())
	}
	var login1 domain.AuthLoginResponse
	_ = json.Unmarshal(rec1.Body.Bytes(), &login1)
	if login1.SessionToken == "" || len(login1.Deadlines) == 0 || login1.DeadlinesCache == nil || login1.DeadlinesCache.Source != "fallback" {
		t.Fatalf("expected graceful fallback on login, got token=%v deadlines=%d cache=%+v", login1.SessionToken != "", len(login1.Deadlines), login1.DeadlinesCache)
	}

	// 2. Even if both live and fallback fail completely, login for another group still succeeds (200) without breaking auth.
	failAll.Store(true)
	rec2 := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode":      "demo",
		"accountId": "demo-efbo-17",
	})
	if rec2.Code != http.StatusOK {
		t.Fatalf("expected 200 even when SDO collector fails completely, got %d: %s", rec2.Code, rec2.Body.String())
	}
	failAll.Store(false)

	// 3. Explicit POST /api/sdo/sync with expired MoodleSession still returns 401 ERR_SESSION_EXPIRED.
	recExpLogin := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode":          "sdo_session",
		"moodleSession": "expired-moodle-session",
	})
	var loginExp domain.AuthLoginResponse
	_ = json.Unmarshal(recExpLogin.Body.Bytes(), &loginExp)
	recExpired := doReq(t, h, http.MethodPost, "/api/sdo/sync", loginExp.SessionToken, map[string]any{
		"group":         "ЭФБО-13-24",
		"moodleSession": "expired-moodle-session",
	})
	if recExpired.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on explicit sync with expired session, got %d: %s", recExpired.Code, recExpired.Body.String())
	}
	var errResp struct {
		Code string `json:"code"`
	}
	_ = json.Unmarshal(recExpired.Body.Bytes(), &errResp)
	if errResp.Code != "ERR_SESSION_EXPIRED" {
		t.Fatalf("expected ERR_SESSION_EXPIRED, got %q (%s)", errResp.Code, recExpired.Body.String())
	}

	// 4. Explicit POST /api/sdo/sync forces fresh sync and returns contentHash + cached: false.
	recDemo := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode":      "demo",
		"accountId": "demo-efbo-13",
	})
	var loginDemo domain.AuthLoginResponse
	_ = json.Unmarshal(recDemo.Body.Bytes(), &loginDemo)
	callsBefore := collector.calls.Load()
	recSync := doReq(t, h, http.MethodPost, "/api/sdo/sync", loginDemo.SessionToken, map[string]any{
		"group": "ЭФБО-13-24",
	})
	if recSync.Code != http.StatusOK {
		t.Fatalf("explicit sync failed (%d): %s", recSync.Code, recSync.Body.String())
	}
	var syncRes domain.SyncResult
	_ = json.Unmarshal(recSync.Body.Bytes(), &syncRes)
	if collector.calls.Load() != callsBefore+1 {
		t.Fatalf("expected explicit POST /api/sdo/sync to force refresh, calls %d -> %d", callsBefore, collector.calls.Load())
	}
	if syncRes.ContentHash == "" || syncRes.Cached {
		t.Fatalf("expected non-empty contentHash and cached=false in SyncResult, got %+v", syncRes)
	}
}

func TestNonEfboDirectionEndToEndDiscoveryAlignmentAndSharedCache(t *testing.T) {
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, config.MoscowLoc)
	semStart := time.Date(2026, 9, 1, 0, 0, 0, 0, config.MoscowLoc)

	var schedURL string
	schedSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/schedule/api/search":
			match := strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("match")))
			w.Header().Set("Content-Type", "application/json")
			if strings.Contains(match, "ИКБО-10-24") {
				_, _ = w.Write([]byte(`{"data":[{"id":71024,"targetTitle":"ИКБО-10-24","fullTitle":"ИКБО-10-24","scheduleTarget":1,"iCalLink":"` + schedURL + `/schedule/api/ical/1/71024"}]}`))
				return
			}
			_, _ = w.Write([]byte(`{"data":[]}`))
		case "/schedule/api/ical/1/71024":
			w.Header().Set("Content-Type", "text/calendar; charset=utf-8")
			_, _ = w.Write([]byte(`BEGIN:VCALENDAR
VERSION:2.0
X-WR-CALNAME:ИКБО-10-24
BEGIN:VTIMEZONE
TZID:Europe/Moscow
BEGIN:STANDARD
DTSTART:20000101T000000
TZOFFSETFROM:+0300
TZOFFSETTO:+0300
END:STANDARD
END:VTIMEZONE
BEGIN:VEVENT
CATEGORIES:ПР
DTSTART;TZID=Europe/Moscow:20261217T104000
DTEND;TZID=Europe/Moscow:20261217T121000
LOCATION:А-401 (В-78)
SUMMARY:ПР Разработка баз данных
X-META-DISCIPLINE;VALUE=TEXT:Разработка баз данных
X-META-LESSON_TYPE;VALUE=TEXT:ПР
UID:ikbo10-db-pr-dec17
END:VEVENT
BEGIN:VEVENT
CATEGORIES:ЛАБ
DTSTART;TZID=Europe/Moscow:20261218T124000
DTEND;TZID=Europe/Moscow:20261218T141000
LOCATION:А-405 (В-78)
SUMMARY:ЛАБ Моделирование бизнес-процессов
X-META-DISCIPLINE;VALUE=TEXT:Моделирование бизнес-процессов
X-META-LESSON_TYPE;VALUE=TEXT:ЛАБ
UID:ikbo10-mbp-lab-dec18
END:VEVENT
END:VCALENDAR
`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer schedSrv.Close()
	schedURL = schedSrv.URL

	var sdoCrawlHits atomic.Int64
	sdoSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ck, err := r.Cookie("MoodleSession")
		if err != nil || (ck.Value != "ikbo-cookie-1" && ck.Value != "ikbo-cookie-2") {
			http.Redirect(w, r, "/login/index.php", http.StatusFound)
			return
		}
		switch r.URL.Path {
		case "/my/":
			name := "Петров Иван Сергеевич"
			if ck.Value == "ikbo-cookie-2" {
				name = "Сидорова Анна Олеговна"
			}
			_, _ = w.Write([]byte(`<html><body><div class="usertext">` + name + `</div><h1>Личный кабинет</h1></body></html>`))
		case "/user/profile.php":
			email := "petrov@edu.mirea.ru"
			if ck.Value == "ikbo-cookie-2" {
				email = "sidorova@edu.mirea.ru"
			}
			_, _ = w.Write([]byte(`<html><body><dl><dt>Группа</dt><dd>ИКБО-10-24</dd><dt>Email</dt><dd>` + email + `</dd></dl></body></html>`))
		case "/my/courses.php":
			sdoCrawlHits.Add(1)
			_, _ = w.Write([]byte(`<html><head><script>M.cfg = {"sesskey":"IkboKey42"};</script></head><body><a href="/course/view.php?id=55501">Физика [II.25-26]</a></body></html>`))
		case "/lib/ajax/service.php":
			sdoCrawlHits.Add(1)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`[{
				"error": false,
				"data": {
					"courses": [
						{"id": 55501, "fullname": "Физика [II.25-26]"},
						{"id": 55502, "fullname": "Разработка баз данных [I.26-27]"},
						{"id": 55503, "fullname": "Моделирование бизнес-процессов [I.26-27]"}
					]
				}
			}]`))
		case "/course/view.php":
			sdoCrawlHits.Add(1)
			switch r.URL.Query().Get("id") {
			case "55501":
				_, _ = w.Write([]byte(`<html><body>
					<div class="page-header-headings"><h1>Физика [II.25-26]</h1></div>
					<li class="activity assign">
						<a href="/mod/assign/view.php?id=88001"><span class="instancename">Старая ЛР Задание</span></a>
						<div class="activity-dates"><div>Срок сдачи: 20 мая 2026, 23:55</div></div>
					</li>
				</body></html>`))
			case "55502":
				_, _ = w.Write([]byte(`<html><body>
					<div class="page-header-headings"><h1>Разработка баз данных [I.26-27]</h1></div>
					<li class="activity assign">
						<a href="/mod/assign/view.php?id=88002"><span class="instancename">ПР №4: SQL-запросы Задание</span></a>
						<div class="activity-dates"><div>Срок сдачи: 20 декабря 2026, 23:55</div></div>
					</li>
				</body></html>`))
			case "55503":
				_, _ = w.Write([]byte(`<html><body>
					<div class="page-header-headings"><h1>Моделирование бизнес-процессов [I.26-27]</h1></div>
					<li class="activity assign">
						<a href="/mod/assign/view.php?id=88003"><span class="instancename">ЛР №2: BPMN-диаграмма Задание</span></a>
						<div class="activity-dates"><div>Срок сдачи: 20 декабря 2026, 23:55</div></div>
					</li>
				</body></html>`))
			default:
				http.NotFound(w, r)
			}
		case "/mod/assign/view.php":
			sdoCrawlHits.Add(1)
			_, _ = w.Write([]byte(`<html><body><div class="activity-dates"><div>Срок сдачи: 20 декабря 2026, 23:55</div></div></body></html>`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer sdoSrv.Close()

	st, err := sqlite.Open(":memory:")
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer st.Close()

	cfg := config.Load()
	cfg.MireaScheduleBase = schedSrv.URL
	cfg.MireaScheduleFallback = ""
	cfg.MireaSdoBase = sdoSrv.URL
	cfg.MireaSsoBase = sdoSrv.URL
	cfg.SemesterStart = semStart
	cfg.ScheduleCacheTTL = 1 * time.Hour
	cfg.EnableLiveMireaAuth = true

	srv := NewServer(cfg, st, schedule.NewClient(cfg), sdo.NewCollector(cfg), auth.NewClient(cfg), nil).
		WithClock(func() time.Time { return now })
	h := srv.Handler()

	// 1. First ИКБО-10-24 student logs in -> discovers & crawls active courses, skips archived [II.25-26], aligns to ПР/ЛАБ.
	rec1 := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode":          "sdo_session",
		"moodleSession": "ikbo-cookie-1",
	})
	if rec1.Code != http.StatusOK {
		t.Fatalf("ikbo student 1 login failed (%d): %s", rec1.Code, rec1.Body.String())
	}
	var login1 domain.AuthLoginResponse
	if err := json.Unmarshal(rec1.Body.Bytes(), &login1); err != nil {
		t.Fatalf("decode login1: %v", err)
	}
	if login1.User.GroupTitle != "ИКБО-10-24" {
		t.Fatalf("expected GroupTitle ИКБО-10-24, got %q", login1.User.GroupTitle)
	}
	if login1.DeadlinesCache == nil || login1.DeadlinesCache.Source != "live" || login1.DeadlinesCache.Cached || login1.DeadlinesCache.Group != "ИКБО-10-24" {
		t.Fatalf("expected fresh live cache for ИКБО-10-24, got %+v", login1.DeadlinesCache)
	}
	if len(login1.Deadlines) != 2 {
		t.Fatalf("expected exactly 2 active deadlines (archived Физика skipped), got %d: %+v", len(login1.Deadlines), login1.Deadlines)
	}
	byMod := make(map[string]domain.AlignedDeadline, len(login1.Deadlines))
	for _, d := range login1.Deadlines {
		byMod[d.SdoModID] = d
	}
	if _, hasArchived := byMod["88001"]; hasArchived {
		t.Fatalf("archived [II.25-26] course must not appear in ИКБО-10-24 deadlines")
	}
	dbDL, ok := byMod["88002"]
	if !ok || dbDL.EffectiveDueAt == nil || dbDL.EffectiveDueAt.In(config.MoscowLoc).Format("2006-01-02") != "2026-12-17" || dbDL.MatchedLesson == nil {
		t.Fatalf("expected Разработка баз данных aligned to ПР 2026-12-17, got %+v", dbDL)
	}
	mbpDL, ok := byMod["88003"]
	if !ok || mbpDL.EffectiveDueAt == nil || mbpDL.EffectiveDueAt.In(config.MoscowLoc).Format("2006-01-02") != "2026-12-18" || mbpDL.MatchedLesson == nil {
		t.Fatalf("expected Моделирование бизнес-процессов aligned to ЛАБ 2026-12-18, got %+v", mbpDL)
	}

	crawlHitsAfterFirst := sdoCrawlHits.Load()
	if crawlHitsAfterFirst == 0 {
		t.Fatalf("expected SDO crawl hits > 0 after first student login")
	}

	// 2. Second ИКБО-10-24 classmate logs in -> receives shared live cache with 0 extra SDO crawl calls!
	rec2 := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode":          "sdo_session",
		"moodleSession": "ikbo-cookie-2",
	})
	if rec2.Code != http.StatusOK {
		t.Fatalf("ikbo student 2 login failed (%d): %s", rec2.Code, rec2.Body.String())
	}
	var login2 domain.AuthLoginResponse
	if err := json.Unmarshal(rec2.Body.Bytes(), &login2); err != nil {
		t.Fatalf("decode login2: %v", err)
	}
	if login2.DeadlinesCache == nil || !login2.DeadlinesCache.Cached || login2.DeadlinesCache.Source != "live" {
		t.Fatalf("expected cached live deadlines for classmate 2, got %+v", login2.DeadlinesCache)
	}
	if login2.DeadlinesCache.ContentHash != login1.DeadlinesCache.ContentHash {
		t.Fatalf("expected identical contentHash for classmate 2: %q vs %q", login2.DeadlinesCache.ContentHash, login1.DeadlinesCache.ContentHash)
	}
	if len(login2.Deadlines) != 2 {
		t.Fatalf("expected 2 cached deadlines for classmate 2, got %d", len(login2.Deadlines))
	}
	if sdoCrawlHits.Load() != crawlHitsAfterFirst {
		t.Fatalf("expected 0 extra SDO crawl calls for classmate 2: before=%d after=%d", crawlHitsAfterFirst, sdoCrawlHits.Load())
	}
}

func TestCrossGroupMoodleSessionIsolationAndGroupMismatch(t *testing.T) {
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, config.MoscowLoc)
	semStart := time.Date(2026, 9, 1, 0, 0, 0, 0, config.MoscowLoc)

	var schedURL string
	schedSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/schedule/api/search":
			match := strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("match")))
			w.Header().Set("Content-Type", "application/json")
			switch {
			case strings.Contains(match, "ЭФБО-13-24"):
				_, _ = w.Write([]byte(`{"data":[{"id":5024,"targetTitle":"ЭФБО-13-24","fullTitle":"ЭФБО-13-24","scheduleTarget":1,"iCalLink":"` + schedURL + `/schedule/api/ical/1/5024"}]}`))
			case strings.Contains(match, "БАСО-01-22"):
				_, _ = w.Write([]byte(`{"data":[{"id":80122,"targetTitle":"БАСО-01-22","fullTitle":"БАСО-01-22","scheduleTarget":1,"iCalLink":"` + schedURL + `/schedule/api/ical/1/80122"}]}`))
			default:
				_, _ = w.Write([]byte(`{"data":[]}`))
			}
		case "/schedule/api/ical/1/5024":
			w.Header().Set("Content-Type", "text/calendar; charset=utf-8")
			_, _ = w.Write([]byte(`BEGIN:VCALENDAR
VERSION:2.0
X-WR-CALNAME:ЭФБО-13-24
BEGIN:VEVENT
CATEGORIES:ПР
DTSTART;TZID=Europe/Moscow:20261219T104000
DTEND;TZID=Europe/Moscow:20261219T121000
SUMMARY:ПР Программирование электронных приборов и систем
X-META-DISCIPLINE;VALUE=TEXT:Программирование электронных приборов и систем
X-META-LESSON_TYPE;VALUE=TEXT:ПР
UID:efbo13-peps-dec19
END:VEVENT
END:VCALENDAR
`))
		case "/schedule/api/ical/1/80122":
			w.Header().Set("Content-Type", "text/calendar; charset=utf-8")
			_, _ = w.Write([]byte(`BEGIN:VCALENDAR
VERSION:2.0
X-WR-CALNAME:БАСО-01-22
BEGIN:VEVENT
CATEGORIES:ПР
DTSTART;TZID=Europe/Moscow:20261217T104000
DTEND;TZID=Europe/Moscow:20261217T121000
SUMMARY:ПР Криптографические методы защиты информации
X-META-DISCIPLINE;VALUE=TEXT:Криптографические методы защиты информации
X-META-LESSON_TYPE;VALUE=TEXT:ПР
UID:baso01-crypto-dec17
END:VEVENT
END:VCALENDAR
`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer schedSrv.Close()
	schedURL = schedSrv.URL

	collector := &countingSdoCollector{
		collectFn: func(_ context.Context, moodleSession string, _ []int64, now time.Time) ([]domain.SdoActivity, string, error) {
			if strings.TrimSpace(moodleSession) == "efbo-live-cookie" {
				return sdo.FallbackSdoActivities("https://online-edu.mirea.ru", now), "live", nil
			}
			if strings.TrimSpace(moodleSession) == "baso-live-empty-cookie" {
				return []domain.SdoActivity{}, "live", nil
			}
			return sdo.FallbackSdoActivities("https://online-edu.mirea.ru", now), "fallback", nil
		},
	}

	authStub := &stubMireaAuthClient{
		loginSessionFn: func(_ context.Context, cookie string) (domain.MireaAuthOutcome, error) {
			if cookie == "baso-live-empty-cookie" {
				return domain.MireaAuthOutcome{
					DisplayName:   "Студент БАСО",
					Email:         "baso@edu.mirea.ru",
					GroupTitle:    "БАСО-01-22",
					MoodleSession: cookie,
					AuthSource:    domain.AuthSourceSdoSession,
				}, nil
			}
			return domain.MireaAuthOutcome{
				DisplayName:   "Студент ЭФБО",
				Email:         "efbo@edu.mirea.ru",
				GroupTitle:    "ЭФБО-13-24",
				MoodleSession: cookie,
				AuthSource:    domain.AuthSourceSdoSession,
			}, nil
		},
	}

	st, err := sqlite.Open(":memory:")
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer st.Close()

	cfg := config.Load()
	cfg.MireaScheduleBase = schedSrv.URL
	cfg.MireaScheduleFallback = ""
	cfg.MireaSdoBase = "http://127.0.0.1:1"
	cfg.MireaSsoBase = "http://127.0.0.1:1"
	cfg.SemesterStart = semStart
	cfg.ScheduleCacheTTL = 1 * time.Hour
	cfg.EnableLiveMireaAuth = true

	srv := NewServer(cfg, st, schedule.NewClient(cfg), collector, authStub, nil).
		WithClock(func() time.Time { return now })
	h := srv.Handler()

	// 1. ЭФБО-13-24 student logs in with live MoodleSession.
	recEfbo := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode":          "sdo_session",
		"moodleSession": "efbo-live-cookie",
	})
	if recEfbo.Code != http.StatusOK {
		t.Fatalf("efbo login failed (%d): %s", recEfbo.Code, recEfbo.Body.String())
	}
	var efboLogin domain.AuthLoginResponse
	_ = json.Unmarshal(recEfbo.Body.Bytes(), &efboLogin)
	if collector.liveCalls.Load() != 1 {
		t.Fatalf("expected 1 live call after ЭФБО-13-24 login, got %d", collector.liveCalls.Load())
	}

	// 2. ЭФБО-13-24 student queries GET /api/deadlines?group=БАСО-01-22&period=all:
	//    - Must NOT pass ЭФБО-13-24's MoodleSession to Collect.
	//    - Must NOT return fake ЭФБО subjects for БАСО-01-22 (0 deadlines).
	recBasoDL := doReq(t, h, http.MethodGet, "/api/deadlines?group=БАСО-01-22&period=all", efboLogin.SessionToken, nil)
	if recBasoDL.Code != http.StatusOK {
		t.Fatalf("GET /api/deadlines?group=БАСО-01-22 failed (%d): %s", recBasoDL.Code, recBasoDL.Body.String())
	}
	if collector.liveCalls.Load() != 1 {
		t.Fatalf("ЭФБО-13-24 MoodleSession leaked into БАСО-01-22 sync! liveCalls=%d", collector.liveCalls.Load())
	}
	var basoDLResp struct {
		Deadlines []domain.AlignedDeadline       `json:"deadlines"`
		Cache     *domain.GroupDeadlineCacheMeta `json:"cache"`
	}
	_ = json.Unmarshal(recBasoDL.Body.Bytes(), &basoDLResp)
	if len(basoDLResp.Deadlines) != 0 {
		t.Fatalf("expected 0 fake ЭФБО deadlines for БАСО-01-22, got %d: %+v", len(basoDLResp.Deadlines), basoDLResp.Deadlines)
	}

	// 3. ЭФБО-13-24 student calls POST /api/sdo/sync for БАСО-01-22 -> 403 ERR_GROUP_MISMATCH.
	recMismatch := doReq(t, h, http.MethodPost, "/api/sdo/sync", efboLogin.SessionToken, map[string]any{
		"group": "БАСО-01-22",
	})
	if recMismatch.Code != http.StatusForbidden {
		t.Fatalf("expected 403 ERR_GROUP_MISMATCH, got %d: %s", recMismatch.Code, recMismatch.Body.String())
	}
	var errResp struct {
		Code string `json:"code"`
	}
	_ = json.Unmarshal(recMismatch.Body.Bytes(), &errResp)
	if errResp.Code != "ERR_GROUP_MISMATCH" {
		t.Fatalf("expected code ERR_GROUP_MISMATCH, got %q (%s)", errResp.Code, recMismatch.Body.String())
	}

	// 4. Real БАСО-01-22 student with 0 graded activities syncs live cache -> subsequent read hits cache with 0 extra Collect calls.
	recBasoLogin := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode":          "sdo_session",
		"moodleSession": "baso-live-empty-cookie",
	})
	if recBasoLogin.Code != http.StatusOK {
		t.Fatalf("baso login failed (%d): %s", recBasoLogin.Code, recBasoLogin.Body.String())
	}
	callsAfterBaso := collector.calls.Load()

	recBasoCached := doReq(t, h, http.MethodGet, "/api/deadlines?group=БАСО-01-22&period=all", efboLogin.SessionToken, nil)
	if recBasoCached.Code != http.StatusOK {
		t.Fatalf("GET cached БАСО-01-22 failed (%d): %s", recBasoCached.Code, recBasoCached.Body.String())
	}
	var cachedResp struct {
		Deadlines []domain.AlignedDeadline       `json:"deadlines"`
		Cache     *domain.GroupDeadlineCacheMeta `json:"cache"`
	}
	_ = json.Unmarshal(recBasoCached.Body.Bytes(), &cachedResp)
	if cachedResp.Cache == nil || !cachedResp.Cache.Cached || cachedResp.Cache.Source != "live" {
		t.Fatalf("expected fresh empty live cache hit for БАСО-01-22, got %+v", cachedResp.Cache)
	}
	if collector.calls.Load() != callsAfterBaso {
		t.Fatalf("expected 0 extra Collect calls on fresh empty live cache, calls %d -> %d", callsAfterBaso, collector.calls.Load())
	}
}

func TestTwoStudentsSameGroupSubmissionIsolationAndProfileSubmissions(t *testing.T) {
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, config.MoscowLoc)
	dueM1 := time.Date(2026, 12, 20, 23, 55, 0, 0, config.MoscowLoc)
	dueM2 := time.Date(2026, 12, 21, 23, 55, 0, 0, config.MoscowLoc)
	subTimeA := time.Date(2026, 12, 13, 18, 0, 0, 0, config.MoscowLoc)
	subTimeB := time.Date(2026, 12, 14, 10, 30, 0, 0, config.MoscowLoc)
	pts := func(v float64) *float64 { return &v }

	collector := &countingSdoCollector{
		collectFn: func(_ context.Context, moodleSession string, _ []int64, now time.Time) ([]domain.SdoActivity, string, error) {
			m1 := domain.SdoActivity{
				CourseID:   18691,
				CourseName: "Программирование электронных приборов и систем_Зачет",
				SdoModID:   "M1",
				Kind:       "assign",
				Title:      "КР №4: Микроконтроллеры",
				SdoDueAt:   &dueM1,
				DueSource:  domain.DueSourceAssignPage,
				SdoURL:     "https://online-edu.mirea.ru/mod/assign/view.php?id=M1",
				Strategy:   domain.StrategyOnOrBeforeClass,
				UpdatedAt:  now,
			}
			m2 := domain.SdoActivity{
				CourseID:   18590,
				CourseName: "Инструменты девопс [I.26-27]",
				SdoModID:   "M2",
				Kind:       "assign",
				Title:      "КР №4: Контейнеры",
				SdoDueAt:   &dueM2,
				DueSource:  domain.DueSourceAssignPage,
				SdoURL:     "https://online-edu.mirea.ru/mod/assign/view.php?id=M2",
				Strategy:   domain.StrategyOnOrBeforeClass,
				UpdatedAt:  now,
			}

			switch strings.TrimSpace(moodleSession) {
			case "cookie-student-A":
				m1.IsSubmitted = true
				m1.SubmittedAt = &subTimeA
				m1.AnswerStatus = "Отправлено для оценивания"
				m1.GradingStatus = "Оценено"
				m1.SubmissionStatus = "Отправлено · Оценено"
				m1.Points = pts(18.5)
				m1.MaxPoints = pts(20)
				return []domain.SdoActivity{m1, m2}, "live", nil
			case "cookie-student-B":
				m2.IsSubmitted = true
				m2.SubmittedAt = &subTimeB
				m2.AnswerStatus = "Отправлено для оценивания"
				m2.GradingStatus = "Не оценено"
				m2.SubmissionStatus = "Отправлено для оценивания"
				m2.Points = pts(12)
				m2.MaxPoints = pts(15)
				return []domain.SdoActivity{m1, m2}, "live", nil
			default:
				return []domain.SdoActivity{m1, m2}, "fallback", nil
			}
		},
	}

	authStub := &stubMireaAuthClient{
		loginSessionFn: func(_ context.Context, cookie string) (domain.MireaAuthOutcome, error) {
			switch cookie {
			case "cookie-student-A":
				return domain.MireaAuthOutcome{
					DisplayName:   "Студент А",
					Email:         "student-a@edu.mirea.ru",
					GroupTitle:    "ЭФБО-13-24",
					MoodleSession: cookie,
					AuthSource:    domain.AuthSourceSdoSession,
				}, nil
			case "cookie-student-B":
				return domain.MireaAuthOutcome{
					DisplayName:   "Студент Б",
					Email:         "student-b@edu.mirea.ru",
					GroupTitle:    "ЭФБО-13-24",
					MoodleSession: cookie,
					AuthSource:    domain.AuthSourceSdoSession,
				}, nil
			default:
				return domain.MireaAuthOutcome{}, domain.ErrSessionExpired
			}
		},
	}

	srv, cleanup := newTestServerWithMocks(t, now, collector, authStub)
	defer cleanup()
	h := srv.Handler()

	// 1. student-A logs in -> populates shared group_deadlines (stripped!) + student-A's personal ledger (M1 submitted).
	recLoginA := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode":          "sdo_session",
		"moodleSession": "cookie-student-A",
	})
	if recLoginA.Code != http.StatusOK {
		t.Fatalf("student-A login failed (%d): %s", recLoginA.Code, recLoginA.Body.String())
	}
	var loginA domain.AuthLoginResponse
	_ = json.Unmarshal(recLoginA.Body.Bytes(), &loginA)
	if loginA.StudentSummary == nil || loginA.StudentSummary.SubmittedCount != 1 || loginA.StudentSummary.TotalGradedPoints != 18.5 {
		t.Fatalf("unexpected student-A login summary: %+v", loginA.StudentSummary)
	}

	// Verify shared group_deadlines in SQLite has ZERO personal data leaked from student-A.
	storedGroupDLs, err := srv.store.ListGroupDeadlines(t.Context(), "ЭФБО-13-24")
	if err != nil || len(storedGroupDLs) != 2 {
		t.Fatalf("expected 2 shared group_deadlines, got %d err=%v", len(storedGroupDLs), err)
	}
	for _, gd := range storedGroupDLs {
		if gd.IsSubmitted || gd.SubmittedAt != nil || gd.Points != nil || gd.Status == "submitted" {
			t.Fatalf("personal data leaked into shared group_deadlines: %+v", gd)
		}
	}

	// 2. student-B (same group ЭФБО-13-24) logs in -> receives shared group cache without student-A's submissions!
	recLoginB := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode":          "sdo_session",
		"moodleSession": "cookie-student-B",
	})
	if recLoginB.Code != http.StatusOK {
		t.Fatalf("student-B login failed (%d): %s", recLoginB.Code, recLoginB.Body.String())
	}
	var loginB domain.AuthLoginResponse
	_ = json.Unmarshal(recLoginB.Body.Bytes(), &loginB)
	for _, d := range loginB.Deadlines {
		if d.SdoModID == "M1" && (d.IsSubmitted || d.Status == "submitted" || d.Points != nil) {
			t.Fatalf("student-A's M1 submission leaked to student-B on login: %+v", d)
		}
	}

	// 3. GET /api/deadlines with student-A's token -> ONLY M1 is submitted.
	recDLA := doReq(t, h, http.MethodGet, "/api/deadlines?group=ЭФБО-13-24&period=all", loginA.SessionToken, nil)
	if recDLA.Code != http.StatusOK {
		t.Fatalf("GET /api/deadlines student-A failed (%d): %s", recDLA.Code, recDLA.Body.String())
	}
	var respA struct {
		Deadlines      []domain.AlignedDeadline         `json:"deadlines"`
		StudentSummary *domain.StudentSubmissionSummary `json:"studentSummary"`
	}
	_ = json.Unmarshal(recDLA.Body.Bytes(), &respA)
	byModA := make(map[string]domain.AlignedDeadline)
	for _, d := range respA.Deadlines {
		byModA[d.SdoModID] = d
	}
	if !byModA["M1"].IsSubmitted || byModA["M1"].Status != "submitted" || byModA["M1"].Points == nil || *byModA["M1"].Points != 18.5 {
		t.Fatalf("student-A expected M1 submitted with 18.5 pts, got %+v", byModA["M1"])
	}
	if byModA["M2"].IsSubmitted || byModA["M2"].Status == "submitted" || byModA["M2"].Points != nil {
		t.Fatalf("student-A expected M2 NOT submitted, got %+v", byModA["M2"])
	}

	// 4. GET /api/deadlines with student-B's token -> syncs student-B's personal ledger -> ONLY M2 is submitted.
	recDLB := doReq(t, h, http.MethodGet, "/api/deadlines?group=ЭФБО-13-24&period=all", loginB.SessionToken, nil)
	if recDLB.Code != http.StatusOK {
		t.Fatalf("GET /api/deadlines student-B failed (%d): %s", recDLB.Code, recDLB.Body.String())
	}
	var respB struct {
		Deadlines      []domain.AlignedDeadline         `json:"deadlines"`
		StudentSummary *domain.StudentSubmissionSummary `json:"studentSummary"`
	}
	_ = json.Unmarshal(recDLB.Body.Bytes(), &respB)
	byModB := make(map[string]domain.AlignedDeadline)
	for _, d := range respB.Deadlines {
		byModB[d.SdoModID] = d
	}
	if byModB["M1"].IsSubmitted || byModB["M1"].Status == "submitted" || byModB["M1"].Points != nil {
		t.Fatalf("student-B expected M1 NOT submitted (zero cross-student leak), got %+v", byModB["M1"])
	}
	if !byModB["M2"].IsSubmitted || byModB["M2"].Status != "submitted" || byModB["M2"].Points == nil || *byModB["M2"].Points != 12 {
		t.Fatalf("student-B expected M2 submitted with 12 pts, got %+v", byModB["M2"])
	}
	if respB.StudentSummary == nil || respB.StudentSummary.SubmittedCount != 1 || respB.StudentSummary.TotalGradedPoints != 12 {
		t.Fatalf("unexpected student-B summary: %+v", respB.StudentSummary)
	}

	// 5. GET /api/profile/submissions returns each student's own ledger & studentSummary.
	recProfA := doReq(t, h, http.MethodGet, "/api/profile/submissions", loginA.SessionToken, nil)
	if recProfA.Code != http.StatusOK {
		t.Fatalf("GET /api/profile/submissions student-A failed (%d): %s", recProfA.Code, recProfA.Body.String())
	}
	var profA struct {
		Submissions    []domain.StudentSubmission       `json:"submissions"`
		StudentSummary *domain.StudentSubmissionSummary `json:"studentSummary"`
	}
	_ = json.Unmarshal(recProfA.Body.Bytes(), &profA)
	if profA.StudentSummary == nil || profA.StudentSummary.SubmittedCount != 1 || profA.StudentSummary.TotalGradedPoints != 18.5 {
		t.Fatalf("unexpected student-A profile summary: %+v", profA.StudentSummary)
	}

	recProfB := doReq(t, h, http.MethodGet, "/api/profile/submissions", loginB.SessionToken, nil)
	if recProfB.Code != http.StatusOK {
		t.Fatalf("GET /api/profile/submissions student-B failed (%d): %s", recProfB.Code, recProfB.Body.String())
	}
	var profB struct {
		Submissions    []domain.StudentSubmission       `json:"submissions"`
		StudentSummary *domain.StudentSubmissionSummary `json:"studentSummary"`
	}
	_ = json.Unmarshal(recProfB.Body.Bytes(), &profB)
	if profB.StudentSummary == nil || profB.StudentSummary.SubmittedCount != 1 || profB.StudentSummary.TotalGradedPoints != 12 {
		t.Fatalf("unexpected student-B profile summary: %+v", profB.StudentSummary)
	}

	// 6. Unauthenticated guest sees neither student's submissions.
	recGuest := doReq(t, h, http.MethodGet, "/api/deadlines?group=ЭФБО-13-24&period=all", "", nil)
	if recGuest.Code != http.StatusOK {
		t.Fatalf("GET /api/deadlines guest failed (%d): %s", recGuest.Code, recGuest.Body.String())
	}
	var guestResp struct {
		Deadlines []domain.AlignedDeadline `json:"deadlines"`
	}
	_ = json.Unmarshal(recGuest.Body.Bytes(), &guestResp)
	for _, d := range guestResp.Deadlines {
		if d.IsSubmitted || d.SubmittedAt != nil || d.Points != nil || d.Status == "submitted" {
			t.Fatalf("guest received leaked student submission: %+v", d)
		}
	}
}

func TestCustomDeadlinePeriodDaysAndDynamicWindows(t *testing.T) {
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, config.MoscowLoc)
	srv, cleanup := newTestServer(t, now)
	defer cleanup()
	h := srv.Handler()

	// 1. Login as demo user (default periodDays=[1,7,30], deadlinePeriod="7d").
	loginRec := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode":      "demo",
		"accountId": "demo-efbo-13",
	})
	if loginRec.Code != http.StatusOK {
		t.Fatalf("demo login failed (%d): %s", loginRec.Code, loginRec.Body.String())
	}
	var loginResp domain.AuthLoginResponse
	_ = json.Unmarshal(loginRec.Body.Bytes(), &loginResp)
	token := loginResp.SessionToken

	// 2. PUT calendarMode="deadlines_only", then PUT periodDays=[1,4,10] while deadlinePeriod was "7d".
	rec := doReq(t, h, http.MethodPut, "/api/profile/preferences", token, map[string]any{
		"calendarMode": "deadlines_only",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("PUT calendarMode failed (%d): %s", rec.Code, rec.Body.String())
	}

	rec = doReq(t, h, http.MethodPut, "/api/profile/preferences", token, map[string]any{
		"periodDays": []int{1, 4, 10},
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("PUT periodDays=[1,4,10] failed (%d): %s", rec.Code, rec.Body.String())
	}
	var prefResp struct {
		Preferences domain.UserPreferences `json:"preferences"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &prefResp)
	if !reflect.DeepEqual(prefResp.Preferences.PeriodDays, []int{1, 4, 10}) {
		t.Fatalf("expected periodDays=[1,4,10], got %v", prefResp.Preferences.PeriodDays)
	}
	if prefResp.Preferences.DeadlinePeriod != domain.DeadlinePeriod("4d") {
		t.Fatalf("expected deadlinePeriod snapped to 4d, got %q", prefResp.Preferences.DeadlinePeriod)
	}
	if prefResp.Preferences.CalendarMode != domain.CalendarModeDeadlinesOnly {
		t.Fatalf("expected calendarMode to stay deadlines_only, got %q", prefResp.Preferences.CalendarMode)
	}

	// Verify deadlinePeriod="1d" normalizes cleanly to "today".
	rec = doReq(t, h, http.MethodPut, "/api/profile/preferences", token, map[string]any{
		"deadlinePeriod": "1d",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("PUT deadlinePeriod=1d failed (%d): %s", rec.Code, rec.Body.String())
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &prefResp)
	if prefResp.Preferences.DeadlinePeriod != domain.DeadlinePeriodToday {
		t.Fatalf("expected deadlinePeriod 1d to normalize to today, got %q", prefResp.Preferences.DeadlinePeriod)
	}

	// 3. Seed deterministic group deadlines across [today, today+12d) to verify exact [today, today+4d) and [today, today+10d) windows.
	startOfToday := time.Date(2026, 12, 14, 0, 0, 0, 0, config.MoscowLoc)
	makeDue := func(modID, title string, offsetDays, hour int) domain.AlignedDeadline {
		due := startOfToday.AddDate(0, 0, offsetDays).Add(time.Duration(hour) * time.Hour)
		return domain.AlignedDeadline{
			ID:             "ЭФБО-13-24:" + modID,
			GroupID:        "ЭФБО-13-24",
			CourseID:       18691,
			SdoModID:       modID,
			Kind:           "assign",
			Title:          title,
			SubjectName:    "Тестовый предмет",
			SdoDueAt:       &due,
			EffectiveDueAt: &due,
			DueSource:      domain.DueSourceAssignPage,
			Status:         "upcoming",
			SdoURL:         "https://online-edu.mirea.ru/mod/assign/view.php?id=" + modID,
			Strategy:       domain.StrategyOnOrBeforeClass,
			UpdatedAt:      now.UTC(),
		}
	}
	seeded := []domain.AlignedDeadline{
		makeDue("d0", "Сегодня (+0d)", 0, 18),   // 2026-12-14 18:00 -> in 4d & 10d
		makeDue("d3", "Через 3 дня", 3, 23),     // 2026-12-17 23:00 -> in 4d & 10d
		makeDue("d4", "Ровно +4d 00:00", 4, 0),  // 2026-12-18 00:00 -> excluded from 4d, included in 10d
		makeDue("d9", "Через 9 дней", 9, 20),    // 2026-12-23 20:00 -> excluded from 4d, included in 10d
		makeDue("d10", "Ровно +10d 00:00", 10, 0), // 2026-12-24 00:00 -> excluded from both 4d & 10d
	}
	if err := srv.store.UpsertGroupDeadlines(t.Context(), "ЭФБО-13-24", seeded); err != nil {
		t.Fatalf("UpsertGroupDeadlines: %v", err)
	}
	if err := srv.store.UpsertGroupCacheMeta(t.Context(), domain.GroupDeadlineCacheMeta{
		Group:           "ЭФБО-13-24",
		Source:          "fallback",
		ContentHash:     "test-hash-windows",
		SyncedAt:        now.UTC(),
		ExpiresAt:       now.UTC().Add(1 * time.Hour),
		ActivitiesCount: len(seeded),
		AlignedCount:    len(seeded),
	}); err != nil {
		t.Fatalf("UpsertGroupCacheMeta: %v", err)
	}

	type deadlinesWindowResp struct {
		Period      string                   `json:"period"`
		WindowStart string                   `json:"windowStart"`
		WindowEnd   string                   `json:"windowEnd"`
		Deadlines   []domain.AlignedDeadline `json:"deadlines"`
	}

	// GET /api/deadlines?period=4d -> [2026-12-14T00:00:00+03:00, 2026-12-18T00:00:00+03:00)
	rec4d := doReq(t, h, http.MethodGet, "/api/deadlines?group=ЭФБО-13-24&period=4d&now=2026-12-14T12:00:00%2B03:00", "", nil)
	if rec4d.Code != http.StatusOK {
		t.Fatalf("GET /api/deadlines?period=4d failed (%d): %s", rec4d.Code, rec4d.Body.String())
	}
	var resp4d deadlinesWindowResp
	_ = json.Unmarshal(rec4d.Body.Bytes(), &resp4d)
	wantEnd4d := startOfToday.AddDate(0, 0, 4).Add(-time.Second).Format(time.RFC3339)
	if resp4d.Period != "4d" || resp4d.WindowStart != startOfToday.Format(time.RFC3339) || resp4d.WindowEnd != wantEnd4d {
		t.Fatalf("unexpected 4d window metadata: got period=%q start=%q end=%q, want end=%q",
			resp4d.Period, resp4d.WindowStart, resp4d.WindowEnd, wantEnd4d)
	}
	if len(resp4d.Deadlines) != 2 || resp4d.Deadlines[0].SdoModID != "d0" || resp4d.Deadlines[1].SdoModID != "d3" {
		t.Fatalf("expected [d0, d3] in 4d window, got %+v", resp4d.Deadlines)
	}

	// GET /api/deadlines?period=10d -> [2026-12-14T00:00:00+03:00, 2026-12-24T00:00:00+03:00)
	rec10d := doReq(t, h, http.MethodGet, "/api/deadlines?group=ЭФБО-13-24&period=10d&now=2026-12-14T12:00:00%2B03:00", "", nil)
	if rec10d.Code != http.StatusOK {
		t.Fatalf("GET /api/deadlines?period=10d failed (%d): %s", rec10d.Code, rec10d.Body.String())
	}
	var resp10d deadlinesWindowResp
	_ = json.Unmarshal(rec10d.Body.Bytes(), &resp10d)
	wantEnd10d := startOfToday.AddDate(0, 0, 10).Add(-time.Second).Format(time.RFC3339)
	if resp10d.Period != "10d" || resp10d.WindowStart != startOfToday.Format(time.RFC3339) || resp10d.WindowEnd != wantEnd10d {
		t.Fatalf("unexpected 10d window metadata: got period=%q start=%q end=%q, want end=%q",
			resp10d.Period, resp10d.WindowStart, resp10d.WindowEnd, wantEnd10d)
	}
	if len(resp10d.Deadlines) != 4 ||
		resp10d.Deadlines[0].SdoModID != "d0" ||
		resp10d.Deadlines[1].SdoModID != "d3" ||
		resp10d.Deadlines[2].SdoModID != "d4" ||
		resp10d.Deadlines[3].SdoModID != "d9" {
		t.Fatalf("expected [d0, d3, d4, d9] in 10d window, got %+v", resp10d.Deadlines)
	}

	// 4. Validation rejections: invalid periodDays payloads -> HTTP 400.
	invalidPeriodDaysCases := []struct {
		name string
		days []int
	}{
		{"duplicate", []int{1, 4, 4}},
		{"zero", []int{0, 4, 10}},
		{"above_365", []int{1, 4, 999}},
		{"wrong_length", []int{1, 4}},
	}
	for _, tc := range invalidPeriodDaysCases {
		badRec := doReq(t, h, http.MethodPut, "/api/profile/preferences", token, map[string]any{
			"periodDays": tc.days,
		})
		if badRec.Code != http.StatusBadRequest {
			t.Fatalf("PUT periodDays (%s: %v) expected 400, got %d: %s", tc.name, tc.days, badRec.Code, badRec.Body.String())
		}
	}

	// Validation rejections: invalid deadlinePeriod in preferences -> HTTP 400.
	for _, badPeriod := range []string{"0d", "400d", "all", "abc"} {
		badRec := doReq(t, h, http.MethodPut, "/api/profile/preferences", token, map[string]any{
			"deadlinePeriod": badPeriod,
		})
		if badRec.Code != http.StatusBadRequest {
			t.Fatalf("PUT deadlinePeriod=%q expected 400, got %d: %s", badPeriod, badRec.Code, badRec.Body.String())
		}
	}

	// Validation rejections: invalid period query param on GET /api/deadlines -> HTTP 400.
	for _, badPeriod := range []string{"0d", "400d", "abc"} {
		badRec := doReq(t, h, http.MethodGet, "/api/deadlines?group=ЭФБО-13-24&period="+badPeriod, "", nil)
		if badRec.Code != http.StatusBadRequest {
			t.Fatalf("GET /api/deadlines?period=%s expected 400, got %d: %s", badPeriod, badRec.Code, badRec.Body.String())
		}
	}
}

func TestFallbackSyncNeverOverwritesLiveSdoActivitiesAndReusesCatalogForSiblingGroup(t *testing.T) {
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, config.MoscowLoc)
	ts := func(y int, m time.Month, d, hh, mm int) *time.Time {
		v := time.Date(y, m, d, hh, mm, 0, 0, config.MoscowLoc)
		return &v
	}
	pts := func(v float64) *float64 { return &v }

	liveActs := []domain.SdoActivity{
		{
			CourseID:         18688,
			CourseName:       "Программирование корпоративных систем_Зачет",
			SdoModID:         "900101",
			Kind:             "assign",
			Section:          "Модуль 1",
			Title:            "КР №1: Live Корпоративная архитектура",
			SdoDueAt:         ts(2026, time.September, 27, 23, 55),
			DueSource:        domain.DueSourceAssignPage,
			SubmittedAt:      ts(2026, time.September, 23, 18, 0),
			GradedAt:         ts(2026, time.September, 24, 10, 0),
			AnswerStatus:     "Отправлено для оценивания",
			GradingStatus:    "Оценено",
			SubmissionStatus: "Отправлено · Оценено",
			IsSubmitted:      true,
			Points:           pts(19),
			MaxPoints:        pts(20),
			SdoURL:           "https://online-edu.mirea.ru/mod/assign/view.php?id=900101",
			Strategy:         domain.StrategyOnOrBeforeClass,
			UpdatedAt:        now,
		},
		{
			CourseID:         18688,
			CourseName:       "Программирование корпоративных систем_Зачет",
			SdoModID:         "900102",
			Kind:             "assign",
			Section:          "Модуль 4",
			Title:            "КР №4: Live Распределённые транзакции",
			SdoDueAt:         ts(2026, time.December, 21, 23, 55),
			DueSource:        domain.DueSourceAssignPage,
			SdoURL:           "https://online-edu.mirea.ru/mod/assign/view.php?id=900102",
			Strategy:         domain.StrategyOnOrBeforeClass,
			UpdatedAt:        now,
		},
		{
			CourseID:         18691,
			CourseName:       "Программирование электронных приборов и систем_Зачет (часть 1/2)",
			SdoModID:         "900201",
			Kind:             "assign",
			Section:          "Контрольные работы",
			Title:            "КР №4: Live Микроконтроллеры",
			SdoDueAt:         ts(2026, time.December, 20, 23, 55),
			DueSource:        domain.DueSourceAssignOverride,
			SubmittedAt:      ts(2026, time.December, 13, 19, 15),
			GradedAt:         ts(2026, time.December, 14, 9, 0),
			AnswerStatus:     "Отправлено для оценивания",
			GradingStatus:    "Оценено",
			SubmissionStatus: "Отправлено · Оценено",
			IsSubmitted:      true,
			Points:           pts(9.5),
			MaxPoints:        pts(10),
			SdoURL:           "https://online-edu.mirea.ru/mod/assign/view.php?id=900201",
			Strategy:         domain.StrategyOnOrBeforeClass,
			UpdatedAt:        now,
		},
	}

	collector := &countingSdoCollector{
		collectFn: func(_ context.Context, moodleSession string, _ []int64, now time.Time) ([]domain.SdoActivity, string, error) {
			if strings.TrimSpace(moodleSession) == "efbo13-live-session" {
				out := make([]domain.SdoActivity, len(liveActs))
				copy(out, liveActs)
				return out, "live", nil
			}
			return sdo.FallbackSdoActivities("https://online-edu.mirea.ru", now), "fallback", nil
		},
	}

	srv, cleanup := newTestServerWithMocks(t, now, collector, &stubMireaAuthClient{})
	defer cleanup()
	h := srv.Handler()

	// 1. Live sync for ЭФБО-13-24 populates sdo_activities with real numeric SdoModIDs.
	authRec := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode":          "sdo_session",
		"moodleSession": "efbo13-live-session",
	})
	var authRes domain.AuthLoginResponse
	_ = json.Unmarshal(authRec.Body.Bytes(), &authRes)
	recLive := doReq(t, h, http.MethodPost, "/api/sdo/sync", authRes.SessionToken, map[string]any{
		"group":         "ЭФБО-13-24",
		"moodleSession": "efbo13-live-session",
	})
	if recLive.Code != http.StatusOK {
		t.Fatalf("live sync ЭФБО-13-24 failed (%d): %s", recLive.Code, recLive.Body.String())
	}

	storedBefore, err := srv.store.ListSdoActivities(t.Context())
	if err != nil {
		t.Fatalf("ListSdoActivities before fallback: %v", err)
	}
	if len(storedBefore) != 3 {
		t.Fatalf("expected 3 live sdo_activities, got %d", len(storedBefore))
	}

	// 2. Fallback sync for sibling group ЭФБО-17-24 (no moodleSession) must:
	//    - NEVER overwrite sdo_activities with demo-* rows.
	//    - Reuse live numeric catalog items for ПКС & ПЭПС aligned to ЭФБО-17-24's schedule with personal fields stripped.
	//    - Supplement missing subjects (e.g. DevOps / ML / Фреймворки) from fallback without duplicating ПКС/ПЭПС.
	//    - Keep cache.source == "fallback" so a real ЭФБО-17-24 student can upgrade to "live".
	recSibling := doReq(t, h, http.MethodGet, "/api/deadlines?group=ЭФБО-17-24&period=all", "", nil)
	if recSibling.Code != http.StatusOK {
		t.Fatalf("GET /api/deadlines ЭФБО-17-24 failed (%d): %s", recSibling.Code, recSibling.Body.String())
	}

	var siblingResp struct {
		Deadlines []domain.AlignedDeadline       `json:"deadlines"`
		Cache     *domain.GroupDeadlineCacheMeta `json:"cache"`
	}
	if err := json.Unmarshal(recSibling.Body.Bytes(), &siblingResp); err != nil {
		t.Fatalf("decode sibling deadlines: %v", err)
	}

	if siblingResp.Cache == nil || siblingResp.Cache.Source != "fallback" {
		t.Fatalf("expected ЭФБО-17-24 cache source=fallback, got %+v", siblingResp.Cache)
	}

	// Verify sdo_activities table is completely untouched (no demo-* rows inserted, live rows preserved).
	storedAfter, err := srv.store.ListSdoActivities(t.Context())
	if err != nil {
		t.Fatalf("ListSdoActivities after fallback: %v", err)
	}
	if len(storedAfter) != 3 {
		t.Fatalf("fallback sync polluted sdo_activities! expected 3 live rows, got %d: %+v", len(storedAfter), storedAfter)
	}
	for _, act := range storedAfter {
		if strings.HasPrefix(act.SdoModID, "demo-") {
			t.Fatalf("demo-* fixture leaked into sdo_activities: %+v", act)
		}
	}

	byMod := make(map[string]domain.AlignedDeadline, len(siblingResp.Deadlines))
	for _, d := range siblingResp.Deadlines {
		byMod[d.SdoModID] = d
		// Personal grades/submissions from ЭФБО-13-24 student must NEVER leak to ЭФБО-17-24.
		if d.IsSubmitted || d.SubmittedAt != nil || d.Points != nil || d.MaxPoints != nil || d.SubmissionStatus != "" || d.Status == "submitted" {
			t.Fatalf("personal submission leaked into sibling group ЭФБО-17-24: %+v", d)
		}
	}

	// Live ПЭПС item (900201) must be reused and aligned to ЭФБО-17-24's Thursday 2026-12-17 (not ЭФБО-13-24's Saturday 2026-12-19).
	peps17, ok := byMod["900201"]
	if !ok {
		t.Fatalf("expected live ПЭПС 900201 reused for ЭФБО-17-24, got mods: %v", byMod)
	}
	if peps17.EffectiveDueAt == nil || peps17.EffectiveDueAt.In(config.MoscowLoc).Format("2006-01-02") != "2026-12-17" {
		t.Fatalf("expected reused ПЭПС 900201 aligned to ЭФБО-17-24 Thursday 2026-12-17, got %v", peps17.EffectiveDueAt)
	}

	// Live ПКС items (900101, 900102) must be reused; demo ПКС/ПЭПС items must NOT duplicate them.
	if _, ok := byMod["900101"]; !ok {
		t.Fatalf("expected live ПКС 900101 reused for ЭФБО-17-24")
	}
	if _, ok := byMod["900102"]; !ok {
		t.Fatalf("expected live ПКС 900102 reused for ЭФБО-17-24")
	}
	for _, forbiddenDemo := range []string{"demo-942913", "demo-942942"} {
		if _, dup := byMod[forbiddenDemo]; dup {
			t.Fatalf("fallback demo item %s duplicated already-covered live subject in ЭФБО-17-24", forbiddenDemo)
		}
	}

	// Uncovered subjects in ЭФБО-17-24's schedule (e.g. DevOps) should still be supplemented from fallback fixtures.
	if _, ok := byMod["demo-942578"]; !ok {
		t.Fatalf("expected uncovered DevOps subject supplemented from fallback (demo-942578)")
	}
}

func TestP0SecurityGuards(t *testing.T) {
	now := time.Date(2026, 12, 16, 12, 0, 0, 0, config.MoscowLoc)
	st, err := sqlite.Open(":memory:")
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer st.Close()

	cfg := config.Load()
	cfg.MireaScheduleBase = "http://127.0.0.1:1"
	cfg.MireaScheduleFallback = ""
	cfg.CORSOrigins = nil
	cfg.EnableLiveMireaAuth = false
	// sha256("secret-officer-pass")
	cfg.DemoPasswordHashes = map[string]string{
		"officer": "93f3b6f699e7790e26f2b3a9f3e7b8a846722d97fd1f1d1f21d7c46a3db9d8aa",
	}
	// Compute exact hash dynamically for clean assertion
	t.Setenv("DEMO_PASSWORD_OFFICER_HASH", "")
	cfg.DemoPasswordHashes = map[string]string{
		"officer": "5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8", // sha256("password")
	}

	srv := NewServer(cfg, st, schedule.NewClient(cfg), sdo.NewCollector(cfg), auth.NewClient(cfg), nil).
		WithClock(func() time.Time { return now })
	h := srv.Handler()

	// 1. Unauthenticated POST /api/sdo/sync must return 401.
	if rec := doReq(t, h, http.MethodPost, "/api/sdo/sync", "", map[string]any{"group": "ЭФБО-13-24"}); rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on unauthenticated /api/sdo/sync, got %d", rec.Code)
	}

	// 2. Live MIREA login disabled by default must return 403.
	if rec := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode": "mirea", "username": "u", "password": "p",
	}); rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when live MIREA auth is disabled, got %d", rec.Code)
	}

	// 3. Protected officer demo account rejects missing/wrong password with 401 and accepts valid password with 200.
	// Also verify fail-closed behavior: when DemoPasswordHashes is configured (e.g. only for "officer"),
	// another demo account ("demo-efbo-13") without a matching hash must NOT bypass password check.
	if rec := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode": "demo", "accountId": "demo-efbo-13",
	}); rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 (fail-closed) for student demo when DemoPasswordHashes only configures officer, got %d", rec.Code)
	}
	if rec := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode": "demo", "accountId": "demo-officer",
	}); rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on officer demo login without password, got %d", rec.Code)
	}
	if rec := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode": "demo", "accountId": "demo-officer", "password": "wrong",
	}); rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on officer demo login with wrong password, got %d", rec.Code)
	}
	if rec := doReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]any{
		"mode": "demo", "accountId": "demo-officer", "password": "password",
	}); rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on officer demo login with valid password, got %d: %s", rec.Code, rec.Body.String())
	}

	// 4. Empty CORSOrigins must NOT allow arbitrary origins.
	if srv.isOriginAllowed("https://evil.example") {
		t.Fatalf("empty CORSOrigins must reject arbitrary origin")
	}

	// 5. Security headers present.
	recHealth := doReq(t, h, http.MethodGet, "/api/health", "", nil)
	if recHealth.Header().Get("X-Content-Type-Options") != "nosniff" || recHealth.Header().Get("X-Frame-Options") != "DENY" {
		t.Fatalf("missing security headers: %+v", recHealth.Header())
	}
}
