package auth

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	"golang.org/x/net/html"

	"pulse-backend/internal/client"
	"pulse-backend/internal/config"
	"pulse-backend/internal/domain"
)

var (
	groupCodeRegex   = regexp.MustCompile(`[А-ЯЁ]{4}-\d{2}-\d{2}`)
	emailRegex       = regexp.MustCompile(`[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}`)
	studentCodeRegex = regexp.MustCompile(`\b\d{2}[А-ЯЁA-Z]\d{4}\b`)
	loginActionRegex = regexp.MustCompile(`"loginAction"\s*:\s*"(https?://[^"]+)"`)
	kcPageIDRegex    = regexp.MustCompile(`"pageId"\s*:\s*"([^"\n]+)"`)
	kcMessageRegex   = regexp.MustCompile(`"message"\s*:\s*"([^"]+)"`)
)

type pendingChallenge struct {
	httpClient   *http.Client
	actionURL    string
	referer      string
	kind         string
	hiddenFields map[string]string
	expiresAt    time.Time
}

// Client handles real MIREA MoodleSession validation and SSO/OIDC credential login.
type Client struct {
	sdoBase    string
	ssoBase    string
	timeout    time.Duration
	userAgent  string
	breaker    *client.CircuitBreaker
	ssoBreaker *client.CircuitBreaker
	mu         sync.Mutex
	challenges map[string]pendingChallenge
}

// NewClient constructs a MIREA authentication client with bounded HTTP timeouts and circuit breakers.
func NewClient(cfg config.Config) *Client {
	timeout := cfg.RequestTimeout
	if timeout <= 0 {
		timeout = 12 * time.Second
	}
	return &Client{
		sdoBase:    strings.TrimRight(cfg.MireaSdoBase, "/"),
		ssoBase:    strings.TrimRight(cfg.MireaSsoBase, "/"),
		timeout:    timeout,
		userAgent:  cfg.UserAgent,
		breaker:    client.NewCircuitBreaker("mirea_sdo_auth", 5, 25*time.Second, 2),
		ssoBreaker: client.NewCircuitBreaker("mirea_sso", 5, 25*time.Second, 2),
		challenges: make(map[string]pendingChallenge),
	}
}

// BreakerSnapshots exposes circuit breaker states for health diagnostics.
func (c *Client) BreakerSnapshots() []client.BreakerSnapshot {
	return []client.BreakerSnapshot{c.breaker.Snapshot(), c.ssoBreaker.Snapshot()}
}

// LoginWithMoodleSession validates a MoodleSession cookie against SDO /my/ and /user/profile.php.
func (c *Client) LoginWithMoodleSession(ctx context.Context, rawCookie string) (domain.MireaAuthOutcome, error) {
	sessionCookie := cleanMoodleCookie(rawCookie)
	if sessionCookie == "" {
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:    "ERR_INVALID_INPUT",
			Message: "MoodleSession cookie не указан",
			Cause:   domain.ErrInvalidInput,
		}
	}
	if allowed, _ := c.breaker.Allow(); !allowed {
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:    "ERR_UPSTREAM_UNAVAILABLE",
			Message: "Сервер СДО временно недоступен",
			Cause:   domain.ErrUpstreamUnavailable,
		}
	}

	jar, _ := cookiejar.New(nil)
	sdoURL, err := url.Parse(c.sdoBase)
	if err != nil {
		return domain.MireaAuthOutcome{}, err
	}
	jar.SetCookies(sdoURL, []*http.Cookie{{
		Name:  "MoodleSession",
		Value: sessionCookie,
		Path:  "/",
	}})

	httpClient := &http.Client{
		Timeout: c.timeout,
		Jar:     jar,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			path := strings.ToLower(req.URL.Path)
			if strings.Contains(path, "/login/") || strings.Contains(path, "/auth/oidc") || c.isSSOURL(req.URL) {
				return http.ErrUseLastResponse
			}
			if len(via) >= 5 {
				return http.ErrUseLastResponse
			}
			return nil
		},
	}

	outcome, err := c.fetchProfileWithClient(ctx, httpClient, sessionCookie, domain.AuthSourceSdoSession)
	if err != nil {
		if errors.Is(err, domain.ErrUpstreamUnavailable) {
			c.breaker.RecordFailure()
		}
		return domain.MireaAuthOutcome{}, err
	}
	c.breaker.RecordSuccess()
	return outcome, nil
}

// LoginWithCredentials attempts real MIREA Keycloak OIDC or Moodle form login.
// It never fabricates success when 2FA/OTP, anti-bot challenge, or invalid credentials occur.
func (c *Client) LoginWithCredentials(ctx context.Context, username, password string) (domain.MireaAuthOutcome, error) {
	user := strings.TrimSpace(username)
	if user == "" || password == "" {
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:    "ERR_INVALID_INPUT",
			Message: "Введите логин и пароль от учётной записи МИРЭА",
			Cause:   domain.ErrInvalidInput,
		}
	}

	if allowed, _ := c.ssoBreaker.Allow(); !allowed {
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:    "ERR_UPSTREAM_UNAVAILABLE",
			Message: "Сервер авторизации МИРЭА временно недоступен",
			Cause:   domain.ErrUpstreamUnavailable,
		}
	}

	jar, _ := cookiejar.New(nil)
	httpClient := &http.Client{
		Timeout: c.timeout,
		Jar:     jar,
	}

	startURL := c.sdoBase + "/auth/oidc/?source=loginpage"
	body, finalURL, status, err := c.doRequest(ctx, httpClient, http.MethodGet, startURL, nil, "")
	var timeout net.Error
	if err != nil && ctx.Err() == nil && errors.As(err, &timeout) && timeout.Timeout() {
		httpClient.Jar, _ = cookiejar.New(nil)
		body, finalURL, status, err = c.doRequest(ctx, httpClient, http.MethodGet, startURL, nil, "")
	}
	if err != nil {
		message := "Не удалось открыть страницу входа МИРЭА. Проверьте подключение к интернету."
		if errors.As(err, &timeout) && timeout.Timeout() {
			message = "Страница входа МИРЭА не ответила вовремя. Пароль не отправлен. Попробуйте позже."
		}
		if ctx.Err() == nil {
			c.ssoBreaker.RecordFailure()
		}
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:    "ERR_UPSTREAM_UNAVAILABLE",
			Message: message,
			Cause:   domain.ErrUpstreamUnavailable,
		}
	}

	if status >= 500 {
		c.ssoBreaker.RecordFailure()
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:    "ERR_UPSTREAM_UNAVAILABLE",
			Message: fmt.Sprintf("Сервер авторизации МИРЭА вернул HTTP %d", status),
			Cause:   domain.ErrUpstreamUnavailable,
		}
	}

	if challenge := detectUpstreamChallenge(body, status); challenge != nil {
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:      "ERR_UPSTREAM_CHALLENGE",
			Message:   challenge.Message,
			Cause:     domain.ErrUpstreamChallenge,
			Challenge: challenge,
		}
	}

	// Case 1: Redirected to Keycloak SSO (sso.mirea.ru).
	if c.isSSOURL(finalURL) || strings.Contains(body, `"loginAction"`) || strings.Contains(body, "kc-form-login") {
		outcome, authErr := c.handleKeycloakLogin(ctx, httpClient, finalURL, body, user, password)
		if authErr == nil {
			c.ssoBreaker.RecordSuccess()
		}
		return outcome, authErr
	}

	// Case 2: Moodle local login form (/login/index.php with logintoken).
	outcome, authErr := c.handleMoodleFormLogin(ctx, httpClient, finalURL, body, user, password)
	if authErr == nil {
		c.ssoBreaker.RecordSuccess()
	}
	return outcome, authErr
}

func (c *Client) handleKeycloakLogin(ctx context.Context, httpClient *http.Client, pageURL *url.URL, htmlBody, username, password string) (domain.MireaAuthOutcome, error) {
	actionURL, formFields := extractKeycloakLoginForm(htmlBody, pageURL)
	if actionURL == "" {
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:    "ERR_UPSTREAM_UNAVAILABLE",
			Message: "Не удалось распознать форму входа SSO МИРЭА",
			Cause:   domain.ErrUpstreamUnavailable,
		}
	}

	form := url.Values{}
	for k, v := range formFields {
		form.Set(k, v)
	}
	form.Set("username", username)
	form.Set("password", password)
	form.Set("rememberMe", "on")
	if _, ok := formFields["credentialId"]; !ok {
		form.Set("credentialId", "")
	}

	respBody, respURL, status, err := c.doRequest(ctx, httpClient, http.MethodPost, actionURL, form, pageURL.String())
	if err != nil {
		c.ssoBreaker.RecordFailure()
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:    "ERR_UPSTREAM_UNAVAILABLE",
			Message: "Таймаут при отправке данных в SSO МИРЭА",
			Cause:   domain.ErrUpstreamUnavailable,
		}
	}
	if status >= 500 {
		c.ssoBreaker.RecordFailure()
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:    "ERR_UPSTREAM_UNAVAILABLE",
			Message: fmt.Sprintf("SSO МИРЭА вернул HTTP %d", status),
			Cause:   domain.ErrUpstreamUnavailable,
		}
	}
	if challenge := detectUpstreamChallenge(respBody, status); challenge != nil {
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:      "ERR_UPSTREAM_CHALLENGE",
			Message:   challenge.Message,
			Cause:     domain.ErrUpstreamChallenge,
			Challenge: challenge,
		}
	}

	return c.finishKeycloakFlow(ctx, httpClient, respBody, respURL)
}

// Submit2FACode completes a pending Keycloak 2FA challenge (email code, TOTP, MAX OTP) using the saved session jar.
func (c *Client) Submit2FACode(ctx context.Context, challengeID, code string) (domain.MireaAuthOutcome, error) {
	cid := strings.TrimSpace(challengeID)
	trimmedCode := strings.TrimSpace(code)
	if cid == "" || trimmedCode == "" {
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:    "ERR_INVALID_INPUT",
			Message: "Введите код подтверждения",
			Cause:   domain.ErrInvalidInput,
		}
	}

	c.mu.Lock()
	now := time.Now()
	for k, v := range c.challenges {
		if now.After(v.expiresAt) {
			delete(c.challenges, k)
		}
	}
	ch, ok := c.challenges[cid]
	if ok {
		delete(c.challenges, cid)
	}
	c.mu.Unlock()

	if !ok || ch.httpClient == nil || ch.actionURL == "" {
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:    "ERR_SESSION_INVALID",
			Message: "Сессия подтверждения истекла. Войдите заново по логину и паролю.",
			Cause:   domain.ErrSessionExpired,
		}
	}

	form := url.Values{}
	for k, v := range ch.hiddenFields {
		form.Set(k, v)
	}
	switch ch.kind {
	case "max_otp":
		form.Set("code", trimmedCode)
		form.Set("login", "true")
	case "email_code":
		// MIREA Keycloak JS submit handler appends login=true; emailCode alone reloads the form.
		form.Set("login", "true")
		form.Set("emailCode", trimmedCode)
	default:
		form.Set("otp", trimmedCode)
	}

	referer := ch.referer
	if referer == "" {
		referer = ch.actionURL
	}
	respBody, respURL, status, err := c.doRequest(ctx, ch.httpClient, http.MethodPost, ch.actionURL, form, referer)
	if err != nil {
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:    "ERR_UPSTREAM_UNAVAILABLE",
			Message: "Таймаут при отправке кода в SSO МИРЭА",
			Cause:   domain.ErrUpstreamUnavailable,
		}
	}
	if status >= 500 {
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:    "ERR_UPSTREAM_UNAVAILABLE",
			Message: fmt.Sprintf("SSO МИРЭА вернул HTTP %d", status),
			Cause:   domain.ErrUpstreamUnavailable,
		}
	}
	if challenge := detectUpstreamChallenge(respBody, status); challenge != nil {
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:      "ERR_UPSTREAM_CHALLENGE",
			Message:   challenge.Message,
			Cause:     domain.ErrUpstreamChallenge,
			Challenge: challenge,
		}
	}

	return c.finishKeycloakFlow(ctx, ch.httpClient, respBody, respURL)
}

func (c *Client) finishKeycloakFlow(ctx context.Context, httpClient *http.Client, respBody string, respURL *url.URL) (domain.MireaAuthOutcome, error) {
	// Optional MAX account setup skip (matches pymirea logic: only if explicit showSkip=true).
	for hops := 0; hops < 2; hops++ {
		pageID := extractKCPageID(respBody)
		if pageID == "max-account-config" || pageID == "max-account-config.ftl" ||
			(pageID == "login-max-otp" && strings.Contains(respBody, `"showSkip":true`)) {
			nextAction, _ := extractKeycloakLoginForm(respBody, respURL)
			if nextAction == "" {
				break
			}
			skipForm := url.Values{"skip": {"true"}}
			var err error
			respBody, respURL, _, err = c.doRequest(ctx, httpClient, http.MethodPost, nextAction, skipForm, respURL.String())
			if err != nil {
				break
			}
			continue
		}
		break
	}

	// Check for OIDC form_post callback to SDO (/auth/oidc/).
	if cbAction, cbFields := extractAutoPostCallbackForm(respBody, respURL); cbAction != "" {
		cbForm := url.Values{}
		for k, v := range cbFields {
			cbForm.Set(k, v)
		}
		var err error
		respBody, respURL, _, err = c.doRequest(ctx, httpClient, http.MethodPost, cbAction, cbForm, respURL.String())
		if err != nil {
			return domain.MireaAuthOutcome{}, &domain.AuthError{
				Code:    "ERR_UPSTREAM_UNAVAILABLE",
				Message: "Не удалось завершить OIDC callback в СДО",
				Cause:   domain.ErrUpstreamUnavailable,
			}
		}
	}

	// Detect 2FA / OTP / Email / QR challenge.
	if twoFA, hiddenFields := detect2FAChallenge(respBody, respURL); twoFA != nil {
		if twoFA.ActionURL != "" {
			ref := ""
			if respURL != nil {
				ref = respURL.String()
			}
			twoFA.ChallengeID = c.savePendingChallenge(httpClient, twoFA.ActionURL, ref, twoFA.Kind, hiddenFields)
		}
		message := twoFA.Message
		if upstreamError := extractKeycloakError(respBody); upstreamError != "" {
			message = upstreamError
		}
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:      "ERR_2FA_REQUIRED",
			Message:   message,
			Cause:     domain.Err2FARequired,
			Challenge: twoFA,
		}
	}

	// Detect explicit Keycloak credential errors.
	if kcMsg := extractKeycloakError(respBody); kcMsg != "" {
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:    "ERR_INVALID_CREDENTIALS",
			Message: kcMsg,
			Cause:   domain.ErrInvalidCredentials,
		}
	}

	// Verify whether MoodleSession cookie was issued.
	cookieVal := c.extractMoodleSessionFromJar(httpClient.Jar)
	if cookieVal == "" {
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:    "ERR_INVALID_CREDENTIALS",
			Message: "Не удалось получить сессию СДО (проверьте логин/пароль или подтвердите 2FA)",
			Cause:   domain.ErrInvalidCredentials,
		}
	}

	return c.fetchProfileWithClient(ctx, httpClient, cookieVal, domain.AuthSourceMirea)
}

func (c *Client) savePendingChallenge(httpClient *http.Client, actionURL, referer, kind string, hiddenFields map[string]string) string {
	buf := make([]byte, 16)
	_, _ = rand.Read(buf)
	id := hex.EncodeToString(buf)
	fieldsCopy := make(map[string]string, len(hiddenFields))
	for k, v := range hiddenFields {
		fieldsCopy[k] = v
	}
	c.mu.Lock()
	c.challenges[id] = pendingChallenge{
		httpClient:   httpClient,
		actionURL:    actionURL,
		referer:      referer,
		kind:         kind,
		hiddenFields: fieldsCopy,
		expiresAt:    time.Now().Add(5 * time.Minute),
	}
	c.mu.Unlock()
	return id
}

func (c *Client) handleMoodleFormLogin(ctx context.Context, httpClient *http.Client, pageURL *url.URL, htmlBody, username, password string) (domain.MireaAuthOutcome, error) {
	loginURL := c.sdoBase + "/login/index.php"
	if pageURL == nil || !strings.Contains(htmlBody, "logintoken") {
		var status int
		var err error
		htmlBody, pageURL, status, err = c.doRequest(ctx, httpClient, http.MethodGet, loginURL, nil, "")
		if err != nil || status >= 500 {
			c.breaker.RecordFailure()
			return domain.MireaAuthOutcome{}, &domain.AuthError{
				Code:    "ERR_UPSTREAM_UNAVAILABLE",
				Message: "СДО МИРЭА временно недоступен",
				Cause:   domain.ErrUpstreamUnavailable,
			}
		}
	}

	actionURL, hidden := extractMoodleLoginForm(htmlBody, pageURL)
	if actionURL == "" {
		actionURL = loginURL
	}
	form := url.Values{}
	for k, v := range hidden {
		form.Set(k, v)
	}
	form.Set("username", username)
	form.Set("password", password)

	respBody, respURL, status, err := c.doRequest(ctx, httpClient, http.MethodPost, actionURL, form, pageURL.String())
	if err != nil || status >= 500 {
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:    "ERR_UPSTREAM_UNAVAILABLE",
			Message: "Ошибка при входе в СДО МИРЭА",
			Cause:   domain.ErrUpstreamUnavailable,
		}
	}

	if challenge := detectUpstreamChallenge(respBody, status); challenge != nil {
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:      "ERR_UPSTREAM_CHALLENGE",
			Message:   challenge.Message,
			Cause:     domain.ErrUpstreamChallenge,
			Challenge: challenge,
		}
	}

	if isUnauthenticatedMoodlePage(respBody, respURL) {
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:    "ERR_INVALID_CREDENTIALS",
			Message: "Неверный логин или пароль СДО МИРЭА",
			Cause:   domain.ErrInvalidCredentials,
		}
	}

	cookieVal := c.extractMoodleSessionFromJar(httpClient.Jar)
	if cookieVal == "" {
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:    "ERR_INVALID_CREDENTIALS",
			Message: "СДО не выдал сессию MoodleSession",
			Cause:   domain.ErrInvalidCredentials,
		}
	}
	return c.fetchProfileWithClient(ctx, httpClient, cookieVal, domain.AuthSourceMirea)
}

func (c *Client) fetchProfileWithClient(ctx context.Context, httpClient *http.Client, moodleSession string, source domain.AuthSource) (domain.MireaAuthOutcome, error) {
	myURL := c.sdoBase + "/my/"
	body, finalURL, status, err := c.doRequest(ctx, httpClient, http.MethodGet, myURL, nil, "")
	if err != nil {
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:    "ERR_UPSTREAM_UNAVAILABLE",
			Message: "Не удалось подключиться к СДО МИРЭА",
			Cause:   domain.ErrUpstreamUnavailable,
		}
	}
	if status >= 500 {
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:    "ERR_UPSTREAM_UNAVAILABLE",
			Message: fmt.Sprintf("СДО МИРЭА вернул HTTP %d", status),
			Cause:   domain.ErrUpstreamUnavailable,
		}
	}
	if challenge := detectUpstreamChallenge(body, status); challenge != nil {
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:      "ERR_UPSTREAM_CHALLENGE",
			Message:   challenge.Message,
			Cause:     domain.ErrUpstreamChallenge,
			Challenge: challenge,
		}
	}
	if status >= 300 && status < 400 {
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:    "ERR_SESSION_INVALID",
			Message: "Сессия MoodleSession недействительна или истекла",
			Cause:   domain.ErrSessionExpired,
		}
	}
	if isUnauthenticatedMoodlePage(body, finalURL) || c.isSSOURL(finalURL) {
		return domain.MireaAuthOutcome{}, &domain.AuthError{
			Code:    "ERR_SESSION_INVALID",
			Message: "Сессия MoodleSession недействительна или истекла",
			Cause:   domain.ErrSessionExpired,
		}
	}

	name, group, email, code := parseMoodleProfileHTML(body)

	// Fetch /user/profile.php when group or student name wasn't present on /my/.
	if group == "" || len(strings.Fields(name)) < 3 {
		profBody, profURL, profStatus, profErr := c.doRequest(ctx, httpClient, http.MethodGet, c.sdoBase+"/user/profile.php", nil, myURL)
		if profErr == nil && profStatus == 200 && !isUnauthenticatedMoodlePage(profBody, profURL) {
			pName, pGroup, pEmail, pCode := parseMoodleProfileHTML(profBody)
			if len(strings.Fields(pName)) > len(strings.Fields(name)) {
				name = pName
			}
			if group == "" {
				group = pGroup
			}
			if email == "" {
				email = pEmail
			}
			if code == "" {
				code = pCode
			}
		}
	}

	// Fallback to /user/edit.php when group code is still missing after /my/ and /user/profile.php.
	if group == "" || len(strings.Fields(name)) < 3 {
		editBody, editURL, editStatus, editErr := c.doRequest(ctx, httpClient, http.MethodGet, c.sdoBase+"/user/edit.php", nil, c.sdoBase+"/user/profile.php")
		if editErr == nil && editStatus == 200 && !isUnauthenticatedMoodlePage(editBody, editURL) {
			eName, eGroup, eEmail, eCode := parseMoodleProfileHTML(editBody)
			if len(strings.Fields(eName)) >= 3 || len(strings.Fields(eName)) > len(strings.Fields(name)) {
				name = eName
			}
			if group == "" {
				group = eGroup
			}
			if email == "" {
				email = eEmail
			}
			if code == "" {
				code = eCode
			}
		}
	}

	if name == "" {
		name = "Студент СДО МИРЭА"
	}

	return domain.MireaAuthOutcome{
		DisplayName:   name,
		Email:         email,
		StudentCode:   code,
		GroupTitle:    group,
		MoodleSession: moodleSession,
		AuthSource:    source,
	}, nil
}

func (c *Client) doRequest(ctx context.Context, httpClient *http.Client, method, targetURL string, form url.Values, referer string) (string, *url.URL, int, error) {
	var bodyReader io.Reader
	if form != nil {
		bodyReader = strings.NewReader(form.Encode())
	}
	req, err := http.NewRequestWithContext(ctx, method, targetURL, bodyReader)
	if err != nil {
		return "", nil, 0, err
	}
	req.Header.Set("User-Agent", c.userAgent)
	req.Header.Set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
	if form != nil {
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	}
	if referer != "" {
		req.Header.Set("Referer", referer)
	}

	resp, err := httpClient.Do(req)
	if err != nil {
		return "", nil, 0, err
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return "", resp.Request.URL, resp.StatusCode, err
	}
	return string(raw), resp.Request.URL, resp.StatusCode, nil
}

func (c *Client) extractMoodleSessionFromJar(jar http.CookieJar) string {
	if jar == nil {
		return ""
	}
	u, err := url.Parse(c.sdoBase)
	if err != nil {
		return ""
	}
	for _, ck := range jar.Cookies(u) {
		if ck.Name == "MoodleSession" && strings.TrimSpace(ck.Value) != "" {
			return ck.Value
		}
	}
	return ""
}

func cleanMoodleCookie(raw string) string {
	s := strings.TrimSpace(raw)
	s = strings.TrimPrefix(s, "MoodleSession=")
	if idx := strings.IndexByte(s, ';'); idx >= 0 {
		s = s[:idx]
	}
	s = strings.TrimSpace(s)
	if strings.ContainsAny(s, "\r\n\t ") {
		return ""
	}
	return s
}

func (c *Client) isSSOURL(u *url.URL) bool {
	if u == nil {
		return false
	}
	if strings.Contains(strings.ToLower(u.Host), "sso.mirea.ru") {
		return true
	}
	ssoParsed, err1 := url.Parse(c.ssoBase)
	sdoParsed, err2 := url.Parse(c.sdoBase)
	if err1 == nil && ssoParsed.Host != "" && strings.EqualFold(u.Host, ssoParsed.Host) {
		if err2 != nil || !strings.EqualFold(ssoParsed.Host, sdoParsed.Host) {
			return true
		}
		return strings.Contains(u.Path, "/realms/") || strings.Contains(u.Path, "/login-actions/")
	}
	return false
}

func isUnauthenticatedMoodlePage(body string, finalURL *url.URL) bool {
	if finalURL != nil {
		path := strings.ToLower(finalURL.Path)
		if strings.Contains(path, "/login/index.php") || strings.Contains(path, "/login/") {
			return true
		}
	}
	low := strings.ToLower(body)
	if strings.Contains(low, `name="logintoken"`) ||
		strings.Contains(low, "вы не вошли в систему") ||
		strings.Contains(low, "вход в систему") ||
		strings.Contains(low, "you are not logged in") {
		return true
	}
	return false
}

func detectUpstreamChallenge(body string, status int) *domain.AuthChallengeInfo {
	low := strings.ToLower(body)
	switch {
	case status == 403 && (strings.Contains(low, "ddos-guard") || strings.Contains(low, "__ddg")):
		return &domain.AuthChallengeInfo{
			Kind:    "ddos_guard",
			Message: "Сработала защита DDoS-Guard на сервере МИРЭА. Используйте вход по MoodleSession.",
		}
	case strings.Contains(low, "ddos-guard") && !strings.Contains(low, "moodle"):
		return &domain.AuthChallengeInfo{
			Kind:    "ddos_guard",
			Message: "Сервер МИРЭА потребовал проверку DDoS-Guard.",
		}
	case strings.Contains(low, "g-recaptcha") || strings.Contains(low, "hcaptcha") || strings.Contains(low, "cf-turnstile") || strings.Contains(low, "smart-captcha"):
		return &domain.AuthChallengeInfo{
			Kind:    "captcha",
			Message: "Сервер МИРЭА запросил CAPTCHA. Автоматический вход невозможен — войдите через MoodleSession.",
		}
	default:
		return nil
	}
}

func detect2FAChallenge(body string, finalURL *url.URL) (*domain.AuthChallengeInfo, map[string]string) {
	pageID := extractKCPageID(body)
	low := strings.ToLower(body)
	actionURL, hidden := extractKeycloakLoginForm(body, finalURL)

	switch pageID {
	case "login-otp", "login-otp.ftl":
		return &domain.AuthChallengeInfo{Kind: "totp", Message: "Требуется одноразовый код 2FA (TOTP)", ActionURL: actionURL}, hidden
	case "login-max-otp", "login-max-otp.ftl":
		return &domain.AuthChallengeInfo{Kind: "max_otp", Message: "Требуется код подтверждения MAX OTP", ActionURL: actionURL}, hidden
	case "email-code-form", "email-code-form.ftl":
		return &domain.AuthChallengeInfo{Kind: "email_code", Message: "Требуется код подтверждения с электронной почты", ActionURL: actionURL}, hidden
	case "qr-login", "qr-login.ftl":
		return &domain.AuthChallengeInfo{Kind: "qr_login", Message: "Требуется подтверждение входа по QR-коду", ActionURL: actionURL}, hidden
	case "select-authenticator", "select-authenticator.ftl":
		return &domain.AuthChallengeInfo{Kind: "select_authenticator", Message: "Требуется выбор способа двухфакторной аутентификации", ActionURL: actionURL}, hidden
	}

	if strings.Contains(low, `name="emailcode"`) {
		return &domain.AuthChallengeInfo{
			Kind:      "email_code",
			Message:   "Требуется код подтверждения с электронной почты",
			ActionURL: actionURL,
		}, hidden
	}

	if strings.Contains(low, `name="otp"`) || strings.Contains(low, "код подтверждения") {
		return &domain.AuthChallengeInfo{
			Kind:      "otp",
			Message:   "Требуется подтверждение 2FA",
			ActionURL: actionURL,
		}, hidden
	}
	return nil, nil
}

func extractKCPageID(htmlBody string) string {
	if m := kcPageIDRegex.FindStringSubmatch(htmlBody); len(m) > 1 {
		return strings.TrimSpace(m[1])
	}
	return ""
}

func extractKeycloakError(htmlBody string) string {
	if m := kcMessageRegex.FindStringSubmatch(htmlBody); len(m) > 1 {
		msg := strings.TrimSpace(m[1])
		low := strings.ToLower(msg)
		if strings.Contains(low, "invalid") || strings.Contains(low, "неверн") {
			if strings.Contains(low, "otp") || strings.Contains(low, "code") || strings.Contains(low, "код") {
				return "Неверный код подтверждения 2FA"
			}
			return "Неверный логин или пароль МИРЭА"
		}
		return msg
	}
	doc, err := html.Parse(strings.NewReader(htmlBody))
	if err == nil {
		if txt := findElementTextByClass(doc, "kc-feedback-text"); txt != "" {
			return txt
		}
		if txt := findElementTextByClass(doc, "alert-error"); txt != "" {
			return txt
		}
	}
	return ""
}

func extractKeycloakLoginForm(htmlBody string, baseURL *url.URL) (string, map[string]string) {
	fields := make(map[string]string)
	var action string

	if m := loginActionRegex.FindStringSubmatch(htmlBody); len(m) > 1 {
		action = strings.ReplaceAll(strings.ReplaceAll(m[1], `\u0026`, "&"), `\/`, "/")
	}

	doc, err := html.Parse(strings.NewReader(htmlBody))
	if err == nil {
		if form := findFormNode(doc, func(n *html.Node) bool {
			id := attrVal(n, "id")
			act := attrVal(n, "action")
			return id == "kc-form-login" || strings.Contains(act, "login-actions")
		}); form != nil {
			if action == "" {
				action = resolveURL(baseURL, attrVal(form, "action"))
			}
			collectHiddenInputs(form, fields)
		}
	}
	if action != "" {
		action = resolveURL(baseURL, action)
	}
	return action, fields
}

func extractAutoPostCallbackForm(htmlBody string, baseURL *url.URL) (string, map[string]string) {
	if strings.Contains(htmlBody, `"pageId"`) {
		return "", nil
	}
	doc, err := html.Parse(strings.NewReader(htmlBody))
	if err != nil {
		return "", nil
	}
	form := findFormNode(doc, func(n *html.Node) bool {
		if !strings.EqualFold(attrVal(n, "method"), "post") {
			return false
		}
		act := strings.ToLower(attrVal(n, "action"))
		return strings.Contains(act, "/auth/oidc") || strings.Contains(act, "signin-oidc")
	})
	if form == nil {
		return "", nil
	}
	fields := make(map[string]string)
	collectHiddenInputs(form, fields)
	return resolveURL(baseURL, attrVal(form, "action")), fields
}

func extractMoodleLoginForm(htmlBody string, baseURL *url.URL) (string, map[string]string) {
	fields := make(map[string]string)
	doc, err := html.Parse(strings.NewReader(htmlBody))
	if err != nil {
		return "", fields
	}
	form := findFormNode(doc, func(n *html.Node) bool {
		act := strings.ToLower(attrVal(n, "action"))
		id := attrVal(n, "id")
		return id == "login" || strings.Contains(act, "/login/index.php")
	})
	if form == nil {
		return "", fields
	}
	collectHiddenInputs(form, fields)
	return resolveURL(baseURL, attrVal(form, "action")), fields
}

func profileFields(doc *html.Node) string {
	parts := map[string]string{}
	var visit func(*html.Node)
	visit = func(n *html.Node) {
		if n.Type == html.ElementNode && n.Data == "input" {
			key := attrVal(n, "name")
			switch key {
			case "firstname", "lastname", "middlename", "patronymic":
				parts[key] = strings.TrimSpace(attrVal(n, "value"))
			}
		}
		for child := n.FirstChild; child != nil; child = child.NextSibling {
			visit(child)
		}
	}
	visit(doc)
	if parts["firstname"] == "" || parts["lastname"] == "" {
		return ""
	}
	middle := parts["middlename"]
	if middle == "" {
		middle = parts["patronymic"]
	}
	if strings.HasSuffix(strings.ToLower(parts["firstname"]), " "+strings.ToLower(middle)) {
		middle = ""
	}
	return cleanProfileName(parts["lastname"] + " " + parts["firstname"] + " " + middle)
}

func parseMoodleProfileHTML(htmlBody string) (displayName, groupTitle, email, studentCode string) {
	doc, err := html.Parse(strings.NewReader(htmlBody))
	if err == nil {
		displayName = profileFields(doc)
		for _, cls := range []string{"userfullname", "usertext"} {
			if txt := cleanProfileName(findElementTextByClass(doc, cls)); len(strings.Fields(txt)) > len(strings.Fields(displayName)) {
				displayName = txt
			}
		}
		if len(strings.Fields(displayName)) < 3 {
			if h1 := findTagText(doc, "h1"); h1 != "" {
				cand := cleanProfileName(h1)
				if (displayName == "" || (len(strings.Fields(cand)) == 3 && strings.Contains(cand, strings.Fields(displayName)[0]))) && !strings.Contains(strings.ToLower(cand), "личный кабинет") && !strings.Contains(strings.ToLower(cand), "dashboard") {
					displayName = cand
				}
			}
		}
		if groupTitle == "" {
			groupTitle = extractGroupFromNodes(doc)
		}
	}

	plain := stripTags(htmlBody)
	if groupTitle == "" {
		if m := groupCodeRegex.FindString(plain); m != "" {
			groupTitle = m
		}
	}
	if email == "" {
		if m := emailRegex.FindString(plain); m != "" && !strings.Contains(strings.ToLower(m), "noreply") && !strings.Contains(strings.ToLower(m), "support@") {
			email = m
		}
	}
	if studentCode == "" {
		if m := studentCodeRegex.FindString(plain); m != "" {
			studentCode = m
		}
	}
	return displayName, groupTitle, email, studentCode
}

func extractGroupFromNodes(doc *html.Node) string {
	var found string
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if found != "" {
			return
		}
		if n.Type == html.TextNode {
			if m := groupCodeRegex.FindString(n.Data); m != "" {
				found = m
				return
			}
		} else if n.Type == html.ElementNode && n.Data == "input" {
			if val := attrVal(n, "value"); val != "" {
				if m := groupCodeRegex.FindString(val); m != "" {
					found = m
					return
				}
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(doc)
	return found
}

func cleanProfileName(raw string) string {
	s := strings.Join(strings.Fields(raw), " ")
	s = strings.TrimSpace(s)
	low := strings.ToLower(s)
	if s == "" || strings.Contains(s, "@") || strings.Contains(low, "сдо мирэа") || strings.Contains(low, "личный кабинет") || strings.Contains(low, "вход") {
		return ""
	}
	if m := groupCodeRegex.FindString(s); m != "" {
		s = strings.TrimSpace(strings.ReplaceAll(s, m, ""))
		s = strings.Trim(s, "()-—· ")
	}
	return s
}

func resolveURL(base *url.URL, ref string) string {
	ref = strings.TrimSpace(ref)
	if ref == "" {
		return ""
	}
	u, err := url.Parse(ref)
	if err != nil {
		return ref
	}
	if base != nil {
		return base.ResolveReference(u).String()
	}
	return u.String()
}

func findFormNode(doc *html.Node, match func(*html.Node) bool) *html.Node {
	var res *html.Node
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if res != nil {
			return
		}
		if n.Type == html.ElementNode && n.Data == "form" && match(n) {
			res = n
			return
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(doc)
	return res
}

func collectHiddenInputs(root *html.Node, out map[string]string) {
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.ElementNode && n.Data == "input" {
			t := strings.ToLower(attrVal(n, "type"))
			name := attrVal(n, "name")
			if name != "" && (t == "hidden" || t == "") {
				out[name] = attrVal(n, "value")
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(root)
}

func findElementTextByClass(root *html.Node, className string) string {
	var found string
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if found != "" {
			return
		}
		if n.Type == html.ElementNode && hasClass(n, className) {
			found = strings.Join(strings.Fields(nodeText(n)), " ")
			if found != "" {
				return
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(root)
	return found
}

func findTagText(root *html.Node, tag string) string {
	var found string
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if found != "" {
			return
		}
		if n.Type == html.ElementNode && n.Data == tag {
			found = strings.Join(strings.Fields(nodeText(n)), " ")
			if found != "" {
				return
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(root)
	return found
}

func hasClass(n *html.Node, className string) bool {
	for _, c := range strings.Fields(attrVal(n, "class")) {
		if c == className {
			return true
		}
	}
	return false
}

func attrVal(n *html.Node, key string) string {
	for _, a := range n.Attr {
		if strings.EqualFold(a.Key, key) {
			return a.Val
		}
	}
	return ""
}

func nodeText(n *html.Node) string {
	if n.Type == html.TextNode {
		return n.Data
	}
	if n.Type == html.ElementNode && (n.Data == "script" || n.Data == "style") {
		return ""
	}
	var sb strings.Builder
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		sb.WriteString(nodeText(c))
		sb.WriteByte(' ')
	}
	return sb.String()
}

func stripTags(raw string) string {
	doc, err := html.Parse(strings.NewReader(raw))
	if err != nil {
		return raw
	}
	return strings.Join(strings.Fields(nodeText(doc)), " ")
}
