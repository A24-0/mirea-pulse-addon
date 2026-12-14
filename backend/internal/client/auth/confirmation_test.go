package auth

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"testing"
	"time"

	"pulse-backend/internal/config"
	"pulse-backend/internal/domain"
)

func TestConfirmationFormsRetryAndOIDCCallback(t *testing.T) {
	for _, tc := range []struct {
		page, field, kind string
		login             bool
	}{
		{"login-max-otp", "code", "max_otp", true},
		{"email-code-form", "emailCode", "email_code", true},
		{"login-otp", "otp", "totp", false},
	} {
		t.Run(tc.kind, func(t *testing.T) {
			var base string
			posts := 0
			page := func(step, message string) string {
				return fmt.Sprintf(`<script>var kcContext={"pageId":%q,"loginAction":%q,"message":%q};</script><form id="kc-form-otp" action="%s/realms/mirea/login-actions/authenticate?step=%s" method="post"><input type="hidden" name="csrf" value="token-%s" /></form>`, tc.page, base+"/realms/mirea/login-actions/authenticate?step="+step, message, base, step, step)
			}
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/realms/mirea/login-actions/authenticate":
					if r.Method == http.MethodGet {
						http.SetCookie(w, &http.Cookie{Name: "SSOTestSession", Value: "state", Path: "/realms/mirea/"})
						_, _ = w.Write([]byte(page("1", "")))
						return
					}
					posts++
					if err := r.ParseForm(); err != nil {
						t.Error(err)
						http.Error(w, "bad form", 400)
						return
					}
					cookie, err := r.Cookie("SSOTestSession")
					if err != nil || cookie.Value != "state" {
						t.Error("lost SSO cookie")
						http.Error(w, "session", 403)
						return
					}
					if r.PostForm.Get("csrf") != "token-"+r.URL.Query().Get("step") {
						t.Error("lost hidden field")
						http.Error(w, "csrf", 403)
						return
					}
					if r.Referer() == "" {
						t.Error("missing challenge page referer")
					}
					if tc.login && r.PostForm.Get("login") != "true" {
						t.Error("missing login=true")
						http.Error(w, "missing submit action", 400)
						return
					}
					for _, field := range []string{"code", "emailCode", "otp"} {
						if field != tc.field && r.PostForm.Has(field) {
							t.Errorf("wrong code field %s", field)
						}
					}
					if r.PostForm.Get(tc.field) != "123456" {
						_, _ = w.Write([]byte(page("2", "Invalid code")))
						return
					}
					_, _ = fmt.Fprintf(w, `<form method="post" action="%s/auth/oidc/"><input type="hidden" name="code" value="callback-code" /></form>`, base)
				case "/auth/oidc/":
					if err := r.ParseForm(); err != nil {
						t.Error(err)
					}
					if r.PostForm.Get("code") != "callback-code" {
						t.Error("lost callback code")
					}
					http.SetCookie(w, &http.Cookie{Name: "MoodleSession", Value: "verified-test-session", Path: "/"})
					http.Redirect(w, r, "/my/", http.StatusSeeOther)
				case "/my/", "/user/profile.php":
					cookie, err := r.Cookie("MoodleSession")
					if err != nil || cookie.Value != "verified-test-session" {
						t.Error("missing verified Moodle session")
						http.Error(w, "session", 403)
						return
					}
					_, _ = w.Write([]byte(`<div class="usertext">Тестовый Студент</div><dl><dt>Группа</dt><dd>ЭФБО-13-24</dd></dl>`))
				default:
					http.NotFound(w, r)
				}
			}))
			defer srv.Close()
			base = srv.URL
			cfg := config.Load()
			cfg.MireaSdoBase = base
			cfg.MireaSsoBase = base
			client := NewClient(cfg)
			jar, _ := cookiejar.New(nil)
			upstream := &http.Client{Jar: jar, Timeout: time.Second}
			body, pageURL, _, err := client.doRequest(context.Background(), upstream, http.MethodGet, base+"/realms/mirea/login-actions/authenticate?step=1", nil, "")
			if err != nil {
				t.Fatal(err)
			}
			_, err = client.finishKeycloakFlow(context.Background(), upstream, body, pageURL)
			var authErr *domain.AuthError
			if !errors.As(err, &authErr) || authErr.Challenge == nil || authErr.Challenge.Kind != tc.kind || authErr.Challenge.ChallengeID == "" {
				t.Fatalf("missing challenge: %v", err)
			}
			firstID := authErr.Challenge.ChallengeID
			_, err = client.Submit2FACode(context.Background(), firstID, "wrong-code")
			if !errors.As(err, &authErr) || authErr.Challenge == nil || authErr.Challenge.ChallengeID == firstID || authErr.Message != "Неверный код подтверждения 2FA" {
				t.Fatalf("incorrect code did not provide retry: %v", err)
			}
			secondID := authErr.Challenge.ChallengeID
			out, err := client.Submit2FACode(context.Background(), secondID, " 123456 ")
			if err != nil {
				t.Fatal(err)
			}
			if out.MoodleSession != "verified-test-session" || out.GroupTitle != "ЭФБО-13-24" || posts != 2 {
				t.Fatalf("unexpected result or duplicated submission: group=%s posts=%d", out.GroupTitle, posts)
			}
			if _, err = client.Submit2FACode(context.Background(), secondID, "123456"); !errors.Is(err, domain.ErrSessionExpired) {
				t.Fatalf("completed challenge reusable: %v", err)
			}
		})
	}
}
