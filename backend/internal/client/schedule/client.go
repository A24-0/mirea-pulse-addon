package schedule

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"pulse-backend/internal/client"
	"pulse-backend/internal/config"
	"pulse-backend/internal/domain"
)

const (
	searchPageLimit     = 100
	maxSearchPages      = 5
	maxSearchItemsTotal = 300
)

type apiSearchResponse struct {
	Data []struct {
		ID             int64  `json:"id"`
		TargetTitle    string `json:"targetTitle"`
		FullTitle      string `json:"fullTitle"`
		ScheduleTarget int    `json:"scheduleTarget"`
		ICalLink       string `json:"iCalLink"`
	} `json:"data"`
	NextPageToken *string `json:"nextPageToken"`
}

type cacheEntry[V any] struct {
	val       V
	expiresAt time.Time
}

// Client fetches MIREA schedules from schedule-of.mirea.ru with fallback to english.mirea.ru and offline fixtures.
type Client struct {
	baseURL       string
	fallbackBase  string
	clientName    string
	userAgent     string
	httpClient    *http.Client
	cacheTTL      time.Duration
	enableFallback bool

	breaker       *client.CircuitBreaker
	searchFlight  client.SingleFlight[[]domain.ScheduleTarget]
	icalFlight    client.SingleFlight[*ParsedCalendar]

	mu          sync.RWMutex
	searchCache map[string]cacheEntry[[]domain.ScheduleTarget]
	icalCache   map[string]cacheEntry[*ParsedCalendar]
}

// NewClient constructs a resilient schedule client with circuit breaker, single-flight, and TTL cache.
func NewClient(cfg config.Config) *Client {
	timeout := cfg.RequestTimeout
	if timeout <= 0 {
		timeout = 12 * time.Second
	}
	ttl := cfg.ScheduleCacheTTL
	if ttl <= 0 {
		ttl = 1 * time.Hour
	}
	return &Client{
		baseURL:        strings.TrimRight(cfg.MireaScheduleBase, "/"),
		fallbackBase:   strings.TrimRight(cfg.MireaScheduleFallback, "/"),
		clientName:     cfg.ClientNameHeader,
		userAgent:      cfg.UserAgent,
		httpClient:     &http.Client{Timeout: timeout},
		cacheTTL:       ttl,
		enableFallback: cfg.EnableLiveMireaFallback,
		breaker:        client.NewCircuitBreaker("schedule_api", 4, 25*time.Second, 2),
		searchCache:    make(map[string]cacheEntry[[]domain.ScheduleTarget]),
		icalCache:      make(map[string]cacheEntry[*ParsedCalendar]),
	}
}

// BreakerSnapshot returns current schedule_api circuit breaker telemetry.
func (c *Client) BreakerSnapshot() client.BreakerSnapshot {
	return c.breaker.Snapshot()
}

// Search queries MIREA schedule targets (groups, teachers, auditoriums) with TTL cache and fallback catalog.
func (c *Client) Search(ctx context.Context, query string, target string) ([]domain.ScheduleTarget, string, error) {
	q := strings.TrimSpace(query)
	targetFilter := normalizeTargetFilter(target)
	cacheKey := strings.ToLower(q)

	if cached, ok := c.getSearchCache(cacheKey); ok {
		return filterTargets(cached, targetFilter), "cache", nil
	}

	var usedFallback bool
	items, err := c.searchFlight.Do(ctx, cacheKey, func(callCtx context.Context) ([]domain.ScheduleTarget, error) {
		if allowed, _ := c.breaker.Allow(); allowed {
			live, liveErr := c.fetchSearchLive(callCtx, q)
			if liveErr == nil {
				c.breaker.RecordSuccess()
				c.setSearchCache(cacheKey, live)
				return live, nil
			}
			c.breaker.RecordFailure()
			if !c.enableFallback {
				return nil, liveErr
			}
		} else if !c.enableFallback {
			return nil, domain.ErrUpstreamUnavailable
		}

		usedFallback = true
		fb := searchFallbackCatalog(q)
		return fb, nil
	})
	if err != nil {
		return nil, "", err
	}

	source := "live"
	if usedFallback {
		source = "fallback"
	}
	return filterTargets(items, targetFilter), source, nil
}

// ResolveTarget turns a group name, "type:id", numeric ID, teacher, or room query into a ScheduleTarget.
func (c *Client) ResolveTarget(ctx context.Context, targetQuery string) (domain.ScheduleTarget, error) {
	q := strings.TrimSpace(targetQuery)
	if q == "" {
		return domain.ScheduleTarget{}, fmt.Errorf("%w: empty schedule target", domain.ErrInvalidInput)
	}

	// Support explicit "1:5024" or "2:1282" format.
	if parts := strings.SplitN(q, ":", 2); len(parts) == 2 {
		tType, err1 := strconv.Atoi(strings.TrimSpace(parts[0]))
		id, err2 := strconv.ParseInt(strings.TrimSpace(parts[1]), 10, 64)
		if err1 == nil && err2 == nil && tType >= 1 && tType <= 3 && id > 0 {
			if fb, ok := findFallbackByTypeID(tType, id); ok {
				return fb, nil
			}
			return domain.ScheduleTarget{
				ID:          id,
				TargetType:  tType,
				TargetTitle: fmt.Sprintf("%d:%d", tType, id),
				FullTitle:   fmt.Sprintf("%d:%d", tType, id),
				Kind:        kindFromTargetType(tType),
				ICalLink:    fmt.Sprintf("%s/schedule/api/ical/%d/%d", c.baseURL, tType, id),
			}, nil
		}
	}

	// Support plain numeric ID -> assume group target 1.
	if id, err := strconv.ParseInt(q, 10, 64); err == nil && id > 0 {
		if fb, ok := findFallbackByTypeID(1, id); ok {
			return fb, nil
		}
		return domain.ScheduleTarget{
			ID:          id,
			TargetType:  1,
			TargetTitle: q,
			FullTitle:   q,
			Kind:        "group",
			ICalLink:    fmt.Sprintf("%s/schedule/api/ical/1/%d", c.baseURL, id),
		}, nil
	}

	items, _, err := c.Search(ctx, q, "all")
	if err != nil {
		return domain.ScheduleTarget{}, err
	}
	if len(items) > 0 {
		return selectBestTargetMatch(q, items), nil
	}

	for _, cand := range deriveFallbackQueries(q) {
		candItems, _, candErr := c.Search(ctx, cand, "all")
		if candErr != nil {
			return domain.ScheduleTarget{}, candErr
		}
		if len(candItems) > 0 {
			return selectBestTargetMatch(q, candItems), nil
		}
	}

	return domain.ScheduleTarget{}, fmt.Errorf("%w: schedule target %q not found", domain.ErrNotFound, q)
}

// GetSchedule fetches, parses, and expands lessons for targetQuery over [from, to].
func (c *Client) GetSchedule(ctx context.Context, targetQuery string, from, to time.Time) (domain.ScheduleResult, error) {
	target, err := c.ResolveTarget(ctx, targetQuery)
	if err != nil {
		return domain.ScheduleResult{}, err
	}

	cacheKey := fmt.Sprintf("%d:%d", target.TargetType, target.ID)
	if cal, ok := c.getICalCache(cacheKey); ok {
		lessons := cal.ExpandLessons(from, to, target.TargetTitle)
		return domain.ScheduleResult{
			Target:        target,
			Lessons:       lessons,
			LessonsByDate: GroupLessonsByDate(lessons),
			Versions:      cal.Versions,
			Source:        "cache",
		}, nil
	}

	var usedFallback bool
	cal, err := c.icalFlight.Do(ctx, cacheKey, func(callCtx context.Context) (*ParsedCalendar, error) {
		if allowed, _ := c.breaker.Allow(); allowed {
			rawICS, liveErr := c.fetchICalLive(callCtx, target)
			if liveErr == nil {
				parsed, parseErr := ParseICal(rawICS)
				if parseErr == nil {
					c.breaker.RecordSuccess()
					c.setICalCache(cacheKey, parsed)
					return parsed, nil
				}
			}
			c.breaker.RecordFailure()
			if !c.enableFallback {
				if liveErr != nil {
					return nil, liveErr
				}
				return nil, domain.ErrUpstreamUnavailable
			}
		} else if !c.enableFallback {
			return nil, domain.ErrUpstreamUnavailable
		}

		usedFallback = true
		rawFB := fallbackICalForTarget(target)
		return ParseICal(rawFB)
	})
	if err != nil {
		return domain.ScheduleResult{}, err
	}

	source := "live"
	if usedFallback {
		source = "fallback"
	}
	lessons := cal.ExpandLessons(from, to, target.TargetTitle)
	return domain.ScheduleResult{
		Target:        target,
		Lessons:       lessons,
		LessonsByDate: GroupLessonsByDate(lessons),
		Versions:      cal.Versions,
		Source:        source,
	}, nil
}

func (c *Client) fetchSearchLive(ctx context.Context, match string) ([]domain.ScheduleTarget, error) {
	out := make([]domain.ScheduleTarget, 0)
	seenTargets := make(map[string]struct{})
	seenTokens := make(map[string]struct{})

	pageToken := ""
	for page := 0; page < maxSearchPages; page++ {
		if err := ctx.Err(); err != nil {
			return nil, err
		}

		payload, err := c.fetchSearchPage(ctx, match, pageToken)
		if err != nil {
			return nil, err
		}

		for _, d := range payload.Data {
			key := fmt.Sprintf("%d:%d", d.ScheduleTarget, d.ID)
			if _, exists := seenTargets[key]; exists {
				continue
			}
			seenTargets[key] = struct{}{}

			link := strings.TrimSpace(d.ICalLink)
			if link == "" {
				link = fmt.Sprintf("%s/schedule/api/ical/%d/%d", c.baseURL, d.ScheduleTarget, d.ID)
			}
			out = append(out, domain.ScheduleTarget{
				ID:          d.ID,
				TargetType:  d.ScheduleTarget,
				TargetTitle: d.TargetTitle,
				FullTitle:   d.FullTitle,
				Kind:        kindFromTargetType(d.ScheduleTarget),
				ICalLink:    link,
			})
			if len(out) >= maxSearchItemsTotal {
				return out, nil
			}
		}

		if payload.NextPageToken == nil {
			break
		}
		nextToken := strings.TrimSpace(*payload.NextPageToken)
		if nextToken == "" {
			break
		}
		if _, looped := seenTokens[nextToken]; looped {
			break
		}
		seenTokens[nextToken] = struct{}{}
		pageToken = nextToken
	}

	return out, nil
}

func (c *Client) fetchSearchPage(ctx context.Context, match, pageToken string) (apiSearchResponse, error) {
	u, err := url.Parse(c.baseURL + "/schedule/api/search")
	if err != nil {
		return apiSearchResponse{}, err
	}
	q := u.Query()
	q.Set("limit", strconv.Itoa(searchPageLimit))
	if match != "" {
		q.Set("match", match)
	}
	if pageToken != "" {
		q.Set("pageToken", pageToken)
	}
	u.RawQuery = q.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return apiSearchResponse{}, err
	}
	req.Header.Set("Client-Name", c.clientName)
	req.Header.Set("User-Agent", c.userAgent)
	req.Header.Set("Accept", "application/json")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return apiSearchResponse{}, err
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return apiSearchResponse{}, fmt.Errorf("schedule search HTTP %d", resp.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return apiSearchResponse{}, err
	}

	var payload apiSearchResponse
	if err := json.Unmarshal(body, &payload); err != nil {
		return apiSearchResponse{}, err
	}
	return payload, nil
}

func (c *Client) fetchICalLive(ctx context.Context, target domain.ScheduleTarget) (string, error) {
	primaryURL := c.resolvePrimaryICalURL(target)

	if body, err := c.doGetText(ctx, primaryURL); err == nil && strings.Contains(body, "BEGIN:VCALENDAR") {
		return body, nil
	}

	if c.fallbackBase != "" {
		fallbackURL := fmt.Sprintf("%s/schedule/api/ical/%d/%d?includeMeta=true", c.fallbackBase, target.TargetType, target.ID)
		if body, err := c.doGetText(ctx, fallbackURL); err == nil && strings.Contains(body, "BEGIN:VCALENDAR") {
			return body, nil
		}
	}

	return "", domain.ErrUpstreamUnavailable
}

func (c *Client) resolvePrimaryICalURL(target domain.ScheduleTarget) string {
	link := strings.TrimSpace(target.ICalLink)
	if link == "" {
		return fmt.Sprintf("%s/schedule/api/ical/%d/%d?includeMeta=true", c.baseURL, target.TargetType, target.ID)
	}
	if strings.HasPrefix(link, "/") {
		return appendIncludeMeta(c.baseURL + link)
	}
	// If MIREA_SCHEDULE_BASE was overridden (e.g. proxy or test server), route canonical links through c.baseURL.
	const defaultHost = "https://schedule-of.mirea.ru"
	if c.baseURL != defaultHost && strings.HasPrefix(link, defaultHost) {
		return appendIncludeMeta(c.baseURL + strings.TrimPrefix(link, defaultHost))
	}
	return appendIncludeMeta(link)
}

func (c *Client) doGetText(ctx context.Context, rawURL string) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Client-Name", c.clientName)
	req.Header.Set("User-Agent", c.userAgent)
	req.Header.Set("Accept", "text/calendar, text/plain, */*")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("ical fetch HTTP %d", resp.StatusCode)
	}

	b, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return "", err
	}
	return string(b), nil
}

func appendIncludeMeta(raw string) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Scheme == "" {
		return ""
	}
	q := u.Query()
	q.Set("includeMeta", "true")
	u.RawQuery = q.Encode()
	return u.String()
}

func (c *Client) getSearchCache(key string) ([]domain.ScheduleTarget, bool) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	ent, ok := c.searchCache[key]
	if !ok || time.Now().After(ent.expiresAt) {
		return nil, false
	}
	out := make([]domain.ScheduleTarget, len(ent.val))
	copy(out, ent.val)
	return out, true
}

func (c *Client) setSearchCache(key string, val []domain.ScheduleTarget) {
	c.mu.Lock()
	defer c.mu.Unlock()
	cp := make([]domain.ScheduleTarget, len(val))
	copy(cp, val)
	c.searchCache[key] = cacheEntry[[]domain.ScheduleTarget]{
		val:       cp,
		expiresAt: time.Now().Add(c.cacheTTL),
	}
}

func (c *Client) getICalCache(key string) (*ParsedCalendar, bool) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	ent, ok := c.icalCache[key]
	if !ok || time.Now().After(ent.expiresAt) {
		return nil, false
	}
	return ent.val, true
}

func (c *Client) setICalCache(key string, val *ParsedCalendar) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.icalCache[key] = cacheEntry[*ParsedCalendar]{
		val:       val,
		expiresAt: time.Now().Add(c.cacheTTL),
	}
}

func kindFromTargetType(t int) string {
	switch t {
	case 1:
		return "group"
	case 2:
		return "teacher"
	case 3:
		return "room"
	default:
		return "group"
	}
}

func normalizeTargetFilter(target string) int {
	switch strings.ToLower(strings.TrimSpace(target)) {
	case "1", "group", "groups":
		return 1
	case "2", "teacher", "teachers":
		return 2
	case "3", "auditorium", "auditoriums", "room", "rooms":
		return 3
	default:
		return 0
	}
}

func filterTargets(items []domain.ScheduleTarget, targetType int) []domain.ScheduleTarget {
	if targetType == 0 {
		if items == nil {
			return []domain.ScheduleTarget{}
		}
		return items
	}
	out := make([]domain.ScheduleTarget, 0)
	for _, it := range items {
		if it.TargetType == targetType {
			out = append(out, it)
		}
	}
	return out
}

var (
	trailingParenRegex    = regexp.MustCompile(`\s*\([^)]*\)\s*$`)
	parenSuffixRegex      = regexp.MustCompile(`^(.*?)\s*\(([^)]+)\)\s*$`)
	trailingInitialsRegex = regexp.MustCompile(`(?i)\s+[\p{L}]\.\s*(?:[\p{L}]\.\s*)*$`)
)

// deriveFallbackQueries builds deduplicated fallback search queries when exact search returns 0 items.
func deriveFallbackQueries(q string) []string {
	origLower := strings.ToLower(strings.TrimSpace(q))
	seen := map[string]struct{}{origLower: {}}
	out := make([]string, 0, 3)

	add := func(cand string) {
		c := strings.TrimSpace(cand)
		if c == "" {
			return
		}
		key := strings.ToLower(c)
		if _, exists := seen[key]; exists {
			return
		}
		seen[key] = struct{}{}
		out = append(out, c)
	}

	// 1. Strip parenthesized campus/qualifier suffix (e.g. "В-401-1 (В-78)" -> "В-401-1").
	if stripped := strings.TrimSpace(trailingParenRegex.ReplaceAllString(q, "")); stripped != "" {
		add(stripped)
	}

	// 2. Strip trailing abbreviated initials (e.g. "Гиматдинов Д. М.", "Иванов А.Б." -> "Гиматдинов").
	if stripped := strings.TrimSpace(trailingInitialsRegex.ReplaceAllString(q, "")); stripped != "" {
		add(stripped)
	}

	// 3. First whitespace-delimited token (if >= 2 runes and different from earlier candidates).
	if fields := strings.Fields(q); len(fields) > 0 {
		first := fields[0]
		if utf8.RuneCountInString(first) >= 2 {
			add(first)
		}
	}

	return out
}

// normalizeTargetText lowercases, normalizes optional spaces after dots in initials ("Д.М." -> "д. м."),
// and collapses repeated whitespace.
func normalizeTargetText(s string) string {
	lower := strings.ToLower(strings.TrimSpace(s))
	if lower == "" {
		return ""
	}
	spaced := strings.ReplaceAll(lower, ".", ". ")
	return strings.Join(strings.Fields(spaced), " ")
}

func extractParenSuffix(q string) (base string, suffix string, ok bool) {
	m := parenSuffixRegex.FindStringSubmatch(strings.TrimSpace(q))
	if len(m) != 3 {
		return "", "", false
	}
	base = strings.TrimSpace(m[1])
	suffix = strings.TrimSpace(m[2])
	if suffix == "" {
		return "", "", false
	}
	return base, suffix, true
}

func parseAbbrevTeacher(q string) (surname string, initials []rune, ok bool) {
	norm := normalizeTargetText(q)
	fields := strings.Fields(norm)
	if len(fields) < 2 {
		return "", nil, false
	}
	surname = fields[0]
	if utf8.RuneCountInString(surname) < 2 || strings.Contains(surname, ".") {
		return "", nil, false
	}
	initials = make([]rune, 0, len(fields)-1)
	for _, f := range fields[1:] {
		rs := []rune(f)
		if len(rs) != 2 || !unicode.IsLetter(rs[0]) || rs[1] != '.' {
			return "", nil, false
		}
		initials = append(initials, rs[0])
	}
	if len(initials) == 0 {
		return "", nil, false
	}
	return surname, initials, true
}

func matchesFullTeacherName(candidate, surname string, initials []rune) bool {
	fields := strings.Fields(normalizeTargetText(candidate))
	if len(fields) < 1+len(initials) || fields[0] != surname {
		return false
	}
	for i, want := range initials {
		rs := []rune(fields[1+i])
		if len(rs) == 0 || rs[0] != want {
			return false
		}
	}
	return true
}

// selectBestTargetMatch chooses the best ScheduleTarget from items for original query q.
func selectBestTargetMatch(q string, items []domain.ScheduleTarget) domain.ScheduleTarget {
	qNorm := normalizeTargetText(q)

	// 1. Exact case-insensitive normalized match on TargetTitle or FullTitle.
	for _, it := range items {
		if normalizeTargetText(it.TargetTitle) == qNorm || normalizeTargetText(it.FullTitle) == qNorm {
			return it
		}
	}

	// 2. If q contains a parenthesized campus suffix (e.g. "(В-78)"), prefer items matching that campus suffix.
	if base, suffix, hasParen := extractParenSuffix(q); hasParen {
		baseNorm := normalizeTargetText(base)
		parenToken := "(" + normalizeTargetText(suffix) + ")"
		for _, it := range items {
			tNorm := normalizeTargetText(it.TargetTitle)
			fNorm := normalizeTargetText(it.FullTitle)
			hasCampus := strings.Contains(tNorm, parenToken) || strings.Contains(fNorm, parenToken)
			if !hasCampus {
				continue
			}
			if baseNorm == "" || strings.Contains(tNorm, baseNorm) || strings.Contains(fNorm, baseNorm) {
				return it
			}
		}
		for _, it := range items {
			tNorm := normalizeTargetText(it.TargetTitle)
			fNorm := normalizeTargetText(it.FullTitle)
			if strings.Contains(tNorm, parenToken) || strings.Contains(fNorm, parenToken) {
				return it
			}
		}
	}

	// 3. If q is an abbreviated teacher name ("Surname I. P."), match against full teacher names ("Surname Firstname Patronymic").
	if surname, initials, isTeacherAbbrev := parseAbbrevTeacher(q); isTeacherAbbrev {
		for _, it := range items {
			if it.TargetType == 2 && (matchesFullTeacherName(it.FullTitle, surname, initials) || matchesFullTeacherName(it.TargetTitle, surname, initials)) {
				return it
			}
		}
		for _, it := range items {
			if matchesFullTeacherName(it.FullTitle, surname, initials) || matchesFullTeacherName(it.TargetTitle, surname, initials) {
				return it
			}
		}
	}

	// 4. Best prefix / substring match against qNorm (or baseNorm without parens).
	matchKey := qNorm
	if base, _, hasParen := extractParenSuffix(q); hasParen && base != "" {
		matchKey = normalizeTargetText(base)
	}
	if matchKey != "" {
		for _, it := range items {
			tNorm := normalizeTargetText(it.TargetTitle)
			fNorm := normalizeTargetText(it.FullTitle)
			if tNorm == matchKey || fNorm == matchKey {
				return it
			}
		}
		for _, it := range items {
			tNorm := normalizeTargetText(it.TargetTitle)
			fNorm := normalizeTargetText(it.FullTitle)
			if strings.HasPrefix(tNorm, matchKey) || strings.HasPrefix(fNorm, matchKey) {
				return it
			}
		}
		for _, it := range items {
			tNorm := normalizeTargetText(it.TargetTitle)
			fNorm := normalizeTargetText(it.FullTitle)
			if strings.Contains(tNorm, matchKey) || strings.Contains(fNorm, matchKey) {
				return it
			}
		}
	}

	// 5. Fallback to first candidate item.
	return items[0]
}
