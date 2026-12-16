package sdo

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	"pulse-backend/internal/client"
	"pulse-backend/internal/config"
	"pulse-backend/internal/domain"
)

var sesskeyRegex = regexp.MustCompile(`(?:"sesskey"\s*:\s*"([^"]+)"|'sesskey'\s*:\s*'([^']+)'|sesskey=([a-zA-Z0-9]+))`)

// Collector performs 2-phase Moodle scraping when a MoodleSession cookie is supplied,
// falling back gracefully to depersonalized synthetic SDO items when unauthenticated/offline,
// and explicitly surfacing domain.ErrSessionExpired when a supplied session hits Moodle/Keycloak login.
type Collector struct {
	sdoBase       string
	semesterStart time.Time
	userAgent     string
	httpClient    *http.Client
	breaker       *client.CircuitBreaker
}

// NewCollector constructs a 2-phase SDO collector.
func NewCollector(cfg config.Config) *Collector {
	timeout := cfg.RequestTimeout
	if timeout <= 0 {
		timeout = 12 * time.Second
	}
	return &Collector{
		sdoBase:       strings.TrimRight(cfg.MireaSdoBase, "/"),
		semesterStart: cfg.SemesterStart,
		userAgent:     cfg.UserAgent,
		httpClient: &http.Client{
			Timeout: timeout,
			CheckRedirect: func(req *http.Request, via []*http.Request) error {
				if isUnauthenticatedURL(req.URL) {
					return http.ErrUseLastResponse
				}
				if len(via) >= 10 {
					return http.ErrUseLastResponse
				}
				return nil
			},
		},
		breaker: client.NewCircuitBreaker("mirea_sdo_collector", 5, 25*time.Second, 2),
	}
}

// BreakerSnapshot returns collector circuit breaker state.
func (c *Collector) BreakerSnapshot() client.BreakerSnapshot {
	return c.breaker.Snapshot()
}

// Collect scrapes SDO courses (Phase 1) and activity pages (Phase 2) if moodleSession is set,
// returning ("live", nil) or falling back to realistic synthetic items ("fallback", nil).
// If the supplied moodleSession is expired/rejected by Moodle or MIREA Keycloak SSO, Collect returns domain.ErrSessionExpired.
func (c *Collector) Collect(ctx context.Context, moodleSession string, courseIDs []int64, now time.Time) ([]domain.SdoActivity, string, error) {
	session := strings.TrimSpace(moodleSession)
	if session == "" {
		return FallbackSdoActivities(c.sdoBase, now), "fallback", nil
	}

	if allowed, _ := c.breaker.Allow(); !allowed {
		return nil, "", fmt.Errorf("sdo circuit breaker open: %w", domain.ErrUpstreamUnavailable)
	}

	refTime := c.semesterStart
	if refTime.IsZero() {
		refTime = now
	}

	ids := courseIDs
	if len(ids) == 0 {
		discovered, err := c.discoverEnrolledCourseIDs(ctx, session, refTime)
		if err != nil {
			if errors.Is(err, domain.ErrSessionExpired) {
				return nil, "", err
			}
			c.breaker.RecordFailure()
			return nil, "", fmt.Errorf("sdo course discovery failed: %w", domain.ErrUpstreamUnavailable)
		}
		ids = discovered
		if len(ids) == 0 {
			c.breaker.RecordSuccess()
			return []domain.SdoActivity{}, "live", nil
		}
	}

	var p1All []Phase1Item
	var activeCourseIDs []int64
	fetchedAnyCourse := false
	for _, cid := range ids {
		courseURL := fmt.Sprintf("%s/course/view.php?id=%d", c.sdoBase, cid)
		courseHTML, err := c.fetchHTML(ctx, courseURL, session)
		if err != nil {
			if errors.Is(err, domain.ErrSessionExpired) {
				return nil, "", err
			}
			continue
		}
		fetchedAnyCourse = true
		courseName, items, err := ParseCoursePage(courseHTML, cid, c.sdoBase, refTime)
		if err != nil {
			continue
		}
		if isArchivedSemesterCourse(courseName, refTime) {
			continue
		}
		activeCourseIDs = append(activeCourseIDs, cid)
		if len(items) > 0 {
			p1All = append(p1All, items...)
		}
	}

	if len(p1All) == 0 {
		if fetchedAnyCourse {
			c.breaker.RecordSuccess()
			return []domain.SdoActivity{}, "live", nil
		}
		c.breaker.RecordFailure()
		return nil, "", fmt.Errorf("sdo course pages unavailable: %w", domain.ErrUpstreamUnavailable)
	}
	c.breaker.RecordSuccess()

	// Phase 2: fetch mod/assign/view.php and mod/quiz/view.php with bounded worker pool.
	detailsByMod := make([]*Phase2Details, len(p1All))
	jobs := make(chan int, len(p1All))
	for idx := range p1All {
		jobs <- idx
	}
	close(jobs)

	phase2Ctx, cancelPhase2 := context.WithCancel(ctx)
	defer cancelPhase2()

	var expiredOnce sync.Once
	var expiredErr error

	workers := 4
	if len(p1All) < workers {
		workers = len(p1All)
	}
	var wg sync.WaitGroup
	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for idx := range jobs {
				if phase2Ctx.Err() != nil {
					return
				}
				item := p1All[idx]
				modHTML, err := c.fetchHTML(phase2Ctx, item.SdoURL, session)
				if err != nil {
					if errors.Is(err, domain.ErrSessionExpired) {
						expiredOnce.Do(func() {
							expiredErr = err
							cancelPhase2()
						})
					}
					continue
				}
				det := ParseActivityPage(modHTML, item.Kind, c.semesterStart)
				detailsByMod[idx] = &det
			}
		}()
	}
	wg.Wait()

	if expiredErr != nil {
		return nil, "", expiredErr
	}

	// Phase 2b: enrich grades from course gradebook (/grade/report/user/index.php?id=<courseId>).
	gradebook := make(map[string]GradebookEntry)
	for _, cid := range activeCourseIDs {
		gbURL := fmt.Sprintf("%s/grade/report/user/index.php?id=%d", c.sdoBase, cid)
		gbHTML, err := c.fetchHTML(ctx, gbURL, session)
		if err != nil {
			if errors.Is(err, domain.ErrSessionExpired) {
				return nil, "", err
			}
			continue
		}
		for modID, entry := range ParseCourseGradebook(gbHTML) {
			gradebook[modID] = entry
		}
	}

	out := make([]domain.SdoActivity, 0, len(p1All))
	for idx, p1 := range p1All {
		p2 := detailsByMod[idx]
		act := MergePhase1And2(p1, p2, c.semesterStart, now)
		if gb, ok := gradebook[act.SdoModID]; ok {
			if act.Points == nil && gb.Points != nil {
				v := *gb.Points
				act.Points = &v
			}
			if act.MaxPoints == nil && gb.MaxPoints != nil {
				v := *gb.MaxPoints
				act.MaxPoints = &v
			}
			completedBadge := p1.IsCompletedBadge || (p2 != nil && p2.IsCompletedBadge)
			act.IsSubmitted = domain.ComputeIsSubmitted(act.AnswerStatus, act.GradingStatus, act.Points, completedBadge, act.Kind)
			if act.Points != nil && *act.Points > 0 && act.SubmissionStatus == "" {
				act.SubmissionStatus = "Оценено"
			}
		}
		out = append(out, act)
	}
	return out, "live", nil
}

func (c *Collector) discoverEnrolledCourseIDs(ctx context.Context, session string, refTime time.Time) ([]int64, error) {
	seen := make(map[int64]bool)
	var merged []int64
	addIDs := func(list []int64) {
		for _, id := range list {
			if id <= 1 || seen[id] {
				continue
			}
			seen[id] = true
			merged = append(merged, id)
		}
	}

	var sesskey string
	var anyOK bool
	var lastErr error

	for _, path := range []string{"/my/courses.php", "/my/"} {
		body, err := c.fetchHTML(ctx, c.sdoBase+path, session)
		if err != nil {
			if errors.Is(err, domain.ErrSessionExpired) {
				return nil, err
			}
			lastErr = err
			continue
		}
		anyOK = true
		addIDs(ParseEnrolledCourseIDs(body))
		if sesskey == "" {
			sesskey = extractSesskey(body)
		}
	}

	if !anyOK {
		return nil, lastErr
	}

	if sesskey != "" {
		ajaxIDs, err := c.fetchEnrolledCoursesAJAX(ctx, session, sesskey, refTime)
		if err != nil {
			if errors.Is(err, domain.ErrSessionExpired) {
				return nil, err
			}
		} else {
			addIDs(ajaxIDs)
		}
	}

	return merged, nil
}

func extractSesskey(htmlBody string) string {
	if m := sesskeyRegex.FindStringSubmatch(htmlBody); len(m) > 1 {
		for _, g := range m[1:] {
			if s := strings.TrimSpace(g); s != "" {
				return s
			}
		}
	}
	return ""
}

func (c *Collector) fetchEnrolledCoursesAJAX(ctx context.Context, moodleSession, sesskey string, refTime time.Time) ([]int64, error) {
	ids, err := c.fetchEnrolledCoursesAJAXByClassification(ctx, moodleSession, sesskey, "inprogress", refTime)
	if err != nil {
		return nil, err
	}
	if len(ids) > 0 {
		return ids, nil
	}
	return c.fetchEnrolledCoursesAJAXByClassification(ctx, moodleSession, sesskey, "all", refTime)
}

func (c *Collector) fetchEnrolledCoursesAJAXByClassification(ctx context.Context, moodleSession, sesskey, classification string, refTime time.Time) ([]int64, error) {
	endpoint := fmt.Sprintf(
		"%s/lib/ajax/service.php?sesskey=%s&info=core_course_get_enrolled_courses_by_timeline_classification",
		c.sdoBase,
		url.QueryEscape(sesskey),
	)
	payload := fmt.Sprintf(
		`[{"index":0,"methodname":"core_course_get_enrolled_courses_by_timeline_classification","args":{"classification":%q,"limit":0,"offset":0}}]`,
		classification,
	)

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewBufferString(payload))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Cookie", "MoodleSession="+moodleSession)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", c.userAgent)

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 300 && resp.StatusCode < 400 {
		loc := strings.TrimSpace(resp.Header.Get("Location"))
		if loc != "" && resp.Request != nil && resp.Request.URL != nil {
			if targetURL, parseErr := resp.Request.URL.Parse(loc); parseErr == nil && isUnauthenticatedURL(targetURL) {
				return nil, fmt.Errorf("sdo ajax session expired: %w", domain.ErrSessionExpired)
			}
		}
		return nil, fmt.Errorf("sdo ajax HTTP %d", resp.StatusCode)
	}
	if resp.StatusCode == http.StatusUnauthorized {
		return nil, fmt.Errorf("sdo ajax HTTP 401: %w", domain.ErrSessionExpired)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("sdo ajax HTTP %d", resp.StatusCode)
	}
	if resp.Request != nil && isUnauthenticatedURL(resp.Request.URL) {
		return nil, fmt.Errorf("sdo ajax session expired: %w", domain.ErrSessionExpired)
	}

	b, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return nil, err
	}
	if hasLoginOrSSOBody(string(b)) {
		return nil, fmt.Errorf("sdo ajax session expired (login page): %w", domain.ErrSessionExpired)
	}

	var parsed []struct {
		Error bool `json:"error"`
		Data  struct {
			Courses []struct {
				ID       int64  `json:"id"`
				Fullname string `json:"fullname"`
			} `json:"courses"`
		} `json:"data"`
	}
	if err := json.Unmarshal(b, &parsed); err != nil {
		return nil, err
	}

	var ids []int64
	for _, entry := range parsed {
		if entry.Error {
			continue
		}
		for _, course := range entry.Data.Courses {
			if course.ID <= 1 {
				continue
			}
			if course.Fullname != "" && isArchivedSemesterCourse(course.Fullname, refTime) {
				continue
			}
			ids = append(ids, course.ID)
		}
	}
	return ids, nil
}

func (c *Collector) fetchHTML(ctx context.Context, rawURL, moodleSession string) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Cookie", "MoodleSession="+moodleSession)
	req.Header.Set("User-Agent", c.userAgent)
	req.Header.Set("Accept", "text/html,application/xhtml+xml")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 300 && resp.StatusCode < 400 {
		loc := strings.TrimSpace(resp.Header.Get("Location"))
		if loc != "" && resp.Request != nil && resp.Request.URL != nil {
			if targetURL, parseErr := resp.Request.URL.Parse(loc); parseErr == nil && isUnauthenticatedURL(targetURL) {
				return "", fmt.Errorf("sdo session expired (redirect to %s%s): %w", targetURL.Host, targetURL.Path, domain.ErrSessionExpired)
			}
		}
		return "", fmt.Errorf("sdo fetch %s HTTP %d", rawURL, resp.StatusCode)
	}

	if resp.StatusCode == http.StatusUnauthorized {
		return "", fmt.Errorf("sdo fetch %s HTTP 401: %w", rawURL, domain.ErrSessionExpired)
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		snippetBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
		if hasLoginOrSSOBody(string(snippetBytes)) {
			return "", fmt.Errorf("sdo session expired (HTTP %d login page): %w", resp.StatusCode, domain.ErrSessionExpired)
		}
		return "", fmt.Errorf("sdo fetch %s HTTP %d", rawURL, resp.StatusCode)
	}

	if resp.Request != nil && isUnauthenticatedURL(resp.Request.URL) {
		return "", fmt.Errorf("sdo session expired (url %s%s): %w", resp.Request.URL.Host, resp.Request.URL.Path, domain.ErrSessionExpired)
	}

	b, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return "", err
	}
	body := string(b)
	if hasLoginOrSSOBody(body) {
		return "", fmt.Errorf("sdo session expired (login page): %w", domain.ErrSessionExpired)
	}
	return body, nil
}

func isUnauthenticatedURL(u *url.URL) bool {
	if u == nil {
		return false
	}
	host := strings.ToLower(u.Host)
	path := strings.ToLower(u.Path)
	raw := strings.ToLower(u.String())

	if strings.Contains(host, "sso.mirea.ru") {
		return true
	}
	if strings.Contains(path, "/login/index.php") || (strings.Contains(path, "/login/") && !strings.Contains(path, "/login/logout")) {
		return true
	}
	if strings.Contains(path, "/auth/oidc") ||
		strings.Contains(path, "openid-connect/auth") ||
		strings.Contains(path, "/realms/") ||
		strings.Contains(path, "/login-actions/") {
		return true
	}
	return strings.Contains(raw, "openid-connect/auth")
}

func hasLoginOrSSOBody(body string) bool {
	low := strings.ToLower(body)
	if strings.Contains(low, `name="logintoken"`) ||
		strings.Contains(low, `name='logintoken'`) ||
		strings.Contains(low, "вы не вошли в систему") ||
		strings.Contains(low, "you are not logged in") ||
		strings.Contains(low, "kc-form-login") ||
		strings.Contains(low, "openid-connect/auth") ||
		strings.Contains(low, "sso.mirea.ru") {
		return true
	}
	return strings.Contains(low, `"loginaction"`) && strings.Contains(low, "kccontext")
}
