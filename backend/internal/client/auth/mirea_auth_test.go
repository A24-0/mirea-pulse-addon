package auth

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"pulse-backend/internal/config"
	"pulse-backend/internal/domain"
)

func TestLoginWithMoodleSessionValidAndInvalid(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/login/index.php" {
			_, _ = w.Write([]byte(`<html><body><form id="login"><input type="hidden" name="logintoken" value="abc"></form></body></html>`))
			return
		}
		ck, err := r.Cookie("MoodleSession")
		if err != nil || ck.Value != "valid-demo-cookie" {
			http.Redirect(w, r, "/login/index.php", http.StatusFound)
			return
		}
		switch r.URL.Path {
		case "/my/":
			_, _ = w.Write([]byte(`<html><body><div class="usertext">Студентов Алексей Борисович</div><h1>Личный кабинет</h1></body></html>`))
		case "/user/profile.php":
			_, _ = w.Write([]byte(`<html><body><dl><dt>Группа</dt><dd>ЭФБО-13-24</dd><dt>Email</dt><dd>student01@edu.mirea.ru</dd></dl></body></html>`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	cfg := config.Load()
	cfg.MireaSdoBase = srv.URL
	c := NewClient(cfg)

	out, err := c.LoginWithMoodleSession(context.Background(), "MoodleSession=valid-demo-cookie; path=/")
	if err != nil {
		t.Fatalf("expected valid MoodleSession, got err: %v", err)
	}
	if out.DisplayName != "Студентов Алексей Борисович" || out.GroupTitle != "ЭФБО-13-24" {
		t.Fatalf("unexpected profile outcome: %+v", out)
	}

	_, err = c.LoginWithMoodleSession(context.Background(), "expired-cookie")
	if !errors.Is(err, domain.ErrSessionExpired) {
		t.Fatalf("expected ErrSessionExpired for invalid cookie, got: %v", err)
	}
}

func TestLoginWithCredentialsOIDCAndChallenges(t *testing.T) {
	var sdoURL, ssoURL string

	ssoSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/realms/mirea/protocol/openid-connect/auth":
			_, _ = w.Write([]byte(`<html><script>var kcContext={"pageId":"login.ftl","loginAction":"` + ssoURL + `/realms/mirea/login-actions/authenticate?execution=exec1"};</script><form id="kc-form-login" action="` + ssoURL + `/realms/mirea/login-actions/authenticate?execution=exec1" method="post"><input type="hidden" name="execution" value="exec1"></form></html>`))
		case r.Method == http.MethodPost && strings.HasPrefix(r.URL.Path, "/realms/mirea/login-actions/authenticate"):
			_ = r.ParseForm()
			u := r.FormValue("username")
			p := r.FormValue("password")
			switch {
			case u == "otp-user":
				_, _ = w.Write([]byte(`<html><script>var kcContext={"pageId":"login-otp","loginAction":"` + ssoURL + `/realms/mirea/login-actions/authenticate?execution=otp1"};</script><input name="otp"/></html>`))
			case u == "good-user" && p == "good-pass":
				_, _ = w.Write([]byte(`<html><body onload="document.forms[0].submit()"><form method="post" action="` + sdoURL + `/auth/oidc/"><input type="hidden" name="code" value="auth-code-123"/><input type="hidden" name="state" value="st1"/></form></body></html>`))
			default:
				_, _ = w.Write([]byte(`<html><script>var kcContext={"pageId":"login.ftl","message":"Invalid username or password."};</script></html>`))
			}
		default:
			http.NotFound(w, r)
		}
	}))
	defer ssoSrv.Close()
	ssoURL = ssoSrv.URL

	sdoSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/auth/oidc/":
			if r.Method == http.MethodGet {
				http.Redirect(w, r, ssoURL+"/realms/mirea/protocol/openid-connect/auth?client_id=moodle", http.StatusSeeOther)
				return
			}
			_ = r.ParseForm()
			if r.FormValue("code") == "auth-code-123" {
				http.SetCookie(w, &http.Cookie{Name: "MoodleSession", Value: "sso-issued-session", Path: "/"})
				http.Redirect(w, r, sdoURL+"/my/", http.StatusFound)
				return
			}
			http.Error(w, "bad oidc code", http.StatusBadRequest)
		case "/my/":
			ck, err := r.Cookie("MoodleSession")
			if err != nil || ck.Value != "sso-issued-session" {
				http.Redirect(w, r, "/login/index.php", http.StatusFound)
				return
			}
			_, _ = w.Write([]byte(`<html><body><div class="usertext">Иванова Мария Сергеевна (ЭФБО-17-24)</div></body></html>`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer sdoSrv.Close()
	sdoURL = sdoSrv.URL

	cfg := config.Load()
	cfg.MireaSdoBase = sdoURL
	cfg.MireaSsoBase = ssoURL
	c := NewClient(cfg)

	// 1. Valid credentials via OIDC form_post.
	out, err := c.LoginWithCredentials(context.Background(), "good-user", "good-pass")
	if err != nil {
		t.Fatalf("expected OIDC login success, got %v", err)
	}
	if out.DisplayName != "Иванова Мария Сергеевна" || out.GroupTitle != "ЭФБО-17-24" || out.MoodleSession != "sso-issued-session" {
		t.Fatalf("unexpected OIDC outcome: %+v", out)
	}

	// 2. 2FA challenge must return ERR_2FA_REQUIRED without faking login.
	_, err = c.LoginWithCredentials(context.Background(), "otp-user", "any-pass")
	if !errors.Is(err, domain.Err2FARequired) {
		t.Fatalf("expected Err2FARequired, got: %v", err)
	}

	// 3. Invalid password must return ErrInvalidCredentials.
	_, err = c.LoginWithCredentials(context.Background(), "good-user", "wrong")
	if !errors.Is(err, domain.ErrInvalidCredentials) {
		t.Fatalf("expected ErrInvalidCredentials, got: %v", err)
	}
}

func TestLoginWithMoodleSessionDetectsGroupFromUserEditFallback(t *testing.T) {
	editHits := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ck, err := r.Cookie("MoodleSession")
		if err != nil || ck.Value != "baso-cookie" {
			http.Redirect(w, r, "/login/index.php", http.StatusFound)
			return
		}
		switch r.URL.Path {
		case "/my/":
			_, _ = w.Write([]byte(`<html><body><div class="usertext">Соколов Дмитрий Андреевич</div><h1>Личный кабинет</h1></body></html>`))
		case "/user/profile.php":
			_, _ = w.Write([]byte(`<html><body><dl><dt>Email</dt><dd>sokolov@edu.mirea.ru</dd></dl></body></html>`))
		case "/user/edit.php":
			editHits++
			_, _ = w.Write([]byte(`<html><body><form><input type="text" name="department" value="БАСО-01-22" /></form></body></html>`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	cfg := config.Load()
	cfg.MireaSdoBase = srv.URL
	c := NewClient(cfg)

	out, err := c.LoginWithMoodleSession(context.Background(), "baso-cookie")
	if err != nil {
		t.Fatalf("expected valid MoodleSession with /user/edit.php fallback, got err: %v", err)
	}
	if editHits != 1 {
		t.Fatalf("expected /user/edit.php to be fetched once, got %d", editHits)
	}
	if out.GroupTitle != "БАСО-01-22" {
		t.Fatalf("expected GroupTitle=БАСО-01-22, got %q", out.GroupTitle)
	}
	if out.DisplayName != "Соколов Дмитрий Андреевич" || out.Email != "sokolov@edu.mirea.ru" {
		t.Fatalf("unexpected profile outcome: %+v", out)
	}
}

func TestSubmit2FACodeEmailSendsLoginTrue(t *testing.T) {
	var sdoURL string
	var ssoURL string
	var gotLoginParam string
	var gotEmailCode string

	ssoSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/realms/mirea/protocol/openid-connect/auth":
			_, _ = w.Write([]byte(`<html><body><script>var kcContext={"pageId":"login.ftl","loginAction":"` + ssoURL + `/login-actions/authenticate"};</script></body></html>`))
		case "/login-actions/authenticate":
			_ = r.ParseForm()
			if r.FormValue("username") == "email-2fa-user" {
				_, _ = w.Write([]byte(`<html><body><script>var kcContext={"pageId":"email-code-form","loginAction":"` + ssoURL + `/login-actions/email-verify"};</script></body></html>`))
				return
			}
			_, _ = w.Write([]byte(`<html><body><span class="kc-feedback-text">Invalid username or password.</span></body></html>`))
		case "/login-actions/email-verify":
			_ = r.ParseForm()
			gotLoginParam = r.FormValue("login")
			gotEmailCode = r.FormValue("emailCode")
			// Real MIREA Keycloak reloads email-code-form if login=true is missing.
			if gotLoginParam != "true" || gotEmailCode != "482910" {
				_, _ = w.Write([]byte(`<html><body><script>var kcContext={"pageId":"email-code-form","loginAction":"` + ssoURL + `/login-actions/email-verify"};</script></body></html>`))
				return
			}
			_, _ = w.Write([]byte(`<html><body><form action="` + sdoURL + `/auth/oidc/" method="post"><input type="hidden" name="code" value="email-oidc-ok" /><input type="hidden" name="state" value="s2" /></form></body></html>`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer ssoSrv.Close()
	ssoURL = ssoSrv.URL

	sdoSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/auth/oidc/":
			if r.Method == http.MethodGet {
				http.Redirect(w, r, ssoURL+"/realms/mirea/protocol/openid-connect/auth", http.StatusFound)
				return
			}
			http.SetCookie(w, &http.Cookie{Name: "MoodleSession", Value: "email-2fa-session", Path: "/"})
			http.Redirect(w, r, "/my/", http.StatusFound)
		case "/my/":
			ck, err := r.Cookie("MoodleSession")
			if err != nil || ck.Value != "email-2fa-session" {
				http.Redirect(w, r, "/login/index.php", http.StatusFound)
				return
			}
			_, _ = w.Write([]byte(`<html><body><div class="usertext">Петров Алексей Игоревич (ЭФБО-13-24)</div></body></html>`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer sdoSrv.Close()
	sdoURL = sdoSrv.URL

	cfg := config.Load()
	cfg.MireaSdoBase = sdoURL
	cfg.MireaSsoBase = ssoURL
	c := NewClient(cfg)

	_, err := c.LoginWithCredentials(context.Background(), "email-2fa-user", "secret")
	if !errors.Is(err, domain.Err2FARequired) {
		t.Fatalf("expected Err2FARequired, got: %v", err)
	}
	var authErr *domain.AuthError
	if !errors.As(err, &authErr) || authErr.Challenge == nil || authErr.Challenge.ChallengeID == "" {
		t.Fatalf("expected structured challengeId, got: %v", err)
	}

	out, err := c.Submit2FACode(context.Background(), authErr.Challenge.ChallengeID, "482910")
	if err != nil {
		t.Fatalf("expected email 2FA completion success, got: %v", err)
	}
	if gotLoginParam != "true" || gotEmailCode != "482910" {
		t.Fatalf("expected login=true & emailCode=482910, got login=%q emailCode=%q", gotLoginParam, gotEmailCode)
	}
	if out.MoodleSession != "email-2fa-session" || out.GroupTitle != "ЭФБО-13-24" {
		t.Fatalf("unexpected outcome after email 2FA: %+v", out)
	}
}

func TestLoginPageRetriesTimeoutOnce(t *testing.T) {
	var count atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" {
			t.Errorf("unexpected method %s", r.Method)
		}
		if count.Add(1) == 1 {
			<-r.Context().Done()
			return
		}
		w.WriteHeader(503)
	}))
	defer srv.Close()
	c := NewClient(config.Config{MireaSdoBase: srv.URL, RequestTimeout: 250 * time.Millisecond})
	_, err := c.LoginWithCredentials(context.Background(), "test", "test")
	var authErr *domain.AuthError
	if count.Load() != 2 || !errors.As(err, &authErr) || !strings.Contains(authErr.Message, "503") {
		t.Fatalf("requests=%d err=%v", count.Load(), err)
	}
}

func TestNameFromProfileFields(t *testing.T) {
	full, _, _, _ := parseMoodleProfileHTML(`<input name="firstname" value="Иван Петрович"><input name="middlename" value="Петрович"><input name="lastname" value="Иванов">`)
	if full != "Иванов Иван Петрович" {
		t.Fatal("duplicate middle name")
	}
	name, _, _, _ := parseMoodleProfileHTML(`<div class="usertext">Иванов Иван</div><input name="firstname" value="Иван"><input name="middlename" value="Петрович"><input name="lastname" value="Иванов">`)
	if name != "Иванов Иван Петрович" {
		t.Fatal("missing full name")
	}
}
