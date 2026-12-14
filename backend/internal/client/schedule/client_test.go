package schedule

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"pulse-backend/internal/config"
	"pulse-backend/internal/domain"
)

type mockSearchItem struct {
	ID             int64  `json:"id"`
	TargetTitle    string `json:"targetTitle"`
	FullTitle      string `json:"fullTitle"`
	ScheduleTarget int    `json:"scheduleTarget"`
	ICalLink       string `json:"iCalLink"`
}

func newTestScheduleClient(t *testing.T, serverURL string) *Client {
	t.Helper()
	cfg := config.Load()
	cfg.MireaScheduleBase = serverURL
	cfg.MireaScheduleFallback = ""
	cfg.EnableLiveMireaFallback = false
	cfg.RequestTimeout = 3 * time.Second
	cfg.ScheduleCacheTTL = 5 * time.Minute
	return NewClient(cfg)
}

func TestResolveTargetExplicitTypeIDAndNumeric(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Fatalf("unexpected upstream HTTP call for explicit/numeric ID: %s", r.URL.String())
	}))
	defer srv.Close()

	c := newTestScheduleClient(t, srv.URL)
	ctx := context.Background()

	// Teacher explicit type:id (in fallback catalog)
	teacher, err := c.ResolveTarget(ctx, "2:1282")
	if err != nil {
		t.Fatalf("ResolveTarget(2:1282) error: %v", err)
	}
	if teacher.TargetType != 2 || teacher.ID != 1282 || teacher.Kind != "teacher" {
		t.Fatalf("unexpected teacher target: %+v", teacher)
	}

	// Auditorium explicit type:id (not in fallback catalog)
	room, err := c.ResolveTarget(ctx, "3:456")
	if err != nil {
		t.Fatalf("ResolveTarget(3:456) error: %v", err)
	}
	if room.TargetType != 3 || room.ID != 456 || room.Kind != "room" {
		t.Fatalf("unexpected room target: %+v", room)
	}
	if !strings.HasSuffix(room.ICalLink, "/schedule/api/ical/3/456") {
		t.Fatalf("unexpected room iCalLink: %s", room.ICalLink)
	}

	// Group explicit type:id
	group, err := c.ResolveTarget(ctx, "1:5024")
	if err != nil {
		t.Fatalf("ResolveTarget(1:5024) error: %v", err)
	}
	if group.TargetType != 1 || group.ID != 5024 || group.Kind != "group" {
		t.Fatalf("unexpected group target: %+v", group)
	}

	// Plain numeric ID -> group target type 1
	numGroup, err := c.ResolveTarget(ctx, "7777")
	if err != nil {
		t.Fatalf("ResolveTarget(7777) error: %v", err)
	}
	if numGroup.TargetType != 1 || numGroup.ID != 7777 || numGroup.Kind != "group" {
		t.Fatalf("unexpected numeric group target: %+v", numGroup)
	}
	if !strings.HasSuffix(numGroup.ICalLink, "/schedule/api/ical/1/7777") {
		t.Fatalf("unexpected numeric group iCalLink: %s", numGroup.ICalLink)
	}
}

func TestResolveTargetExactGroupName(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/schedule/api/search" {
			http.NotFound(w, r)
			return
		}
		match := r.URL.Query().Get("match")
		var items []mockSearchItem
		if match == "ИКБО-10-24" {
			items = []mockSearchItem{
				{
					ID:             6100,
					TargetTitle:    "ИКБО-10-24",
					FullTitle:      "ИКБО-10-24",
					ScheduleTarget: 1,
					ICalLink:       "https://schedule-of.mirea.ru/schedule/api/ical/1/6100",
				},
			}
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"data": items})
	}))
	defer srv.Close()

	c := newTestScheduleClient(t, srv.URL)
	got, err := c.ResolveTarget(context.Background(), "ИКБО-10-24")
	if err != nil {
		t.Fatalf("ResolveTarget(ИКБО-10-24) error: %v", err)
	}
	if got.ID != 6100 || got.TargetType != 1 || got.TargetTitle != "ИКБО-10-24" {
		t.Fatalf("unexpected target: %+v", got)
	}
}

func TestResolveTargetAbbreviatedTeacherFallbackDisambiguation(t *testing.T) {
	var mu sync.Mutex
	var queries []string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/schedule/api/search" {
			http.NotFound(w, r)
			return
		}
		match := r.URL.Query().Get("match")
		mu.Lock()
		queries = append(queries, match)
		mu.Unlock()

		var items []mockSearchItem
		// Upstream returns empty for full abbreviated query, and returns multiple teachers for surname.
		if match == "Гиматдинов" {
			items = []mockSearchItem{
				{
					ID:             1280,
					TargetTitle:    "Гиматдинов А. С.",
					FullTitle:      "Гиматдинов Алексей Сергеевич",
					ScheduleTarget: 2,
					ICalLink:       "https://schedule-of.mirea.ru/schedule/api/ical/2/1280",
				},
				{
					ID:             1282,
					TargetTitle:    "Гиматдинов Д. М.",
					FullTitle:      "Гиматдинов Дамир Маратович",
					ScheduleTarget: 2,
					ICalLink:       "https://schedule-of.mirea.ru/schedule/api/ical/2/1282",
				},
			}
		} else if match == "Иванов" {
			// Upstream returns only full names without abbreviated initials in TargetTitle.
			items = []mockSearchItem{
				{
					ID:             2001,
					TargetTitle:    "Иванов Петр Сергеевич",
					FullTitle:      "Иванов Петр Сергеевич",
					ScheduleTarget: 2,
					ICalLink:       "https://schedule-of.mirea.ru/schedule/api/ical/2/2001",
				},
				{
					ID:             2002,
					TargetTitle:    "Иванов Андрей Борисович",
					FullTitle:      "Иванов Андрей Борисович",
					ScheduleTarget: 2,
					ICalLink:       "https://schedule-of.mirea.ru/schedule/api/ical/2/2002",
				},
			}
		}

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"data": items})
	}))
	defer srv.Close()

	c := newTestScheduleClient(t, srv.URL)
	ctx := context.Background()

	// Case 1: "Гиматдинов Д. М." -> falls back to "Гиматдинов" and picks ID 1282 over 1280.
	got, err := c.ResolveTarget(ctx, "Гиматдинов Д. М.")
	if err != nil {
		t.Fatalf("ResolveTarget(Гиматдинов Д. М.) error: %v", err)
	}
	if got.ID != 1282 || got.TargetType != 2 {
		t.Fatalf("expected teacher 2:1282, got %+v", got)
	}

	// Case 2: "Иванов А.Б." (no space after dot) -> falls back to "Иванов" and matches full name "Иванов Андрей Борисович".
	gotFull, err := c.ResolveTarget(ctx, "Иванов А.Б.")
	if err != nil {
		t.Fatalf("ResolveTarget(Иванов А.Б.) error: %v", err)
	}
	if gotFull.ID != 2002 || gotFull.TargetType != 2 {
		t.Fatalf("expected teacher 2:2002, got %+v", gotFull)
	}

	mu.Lock()
	defer mu.Unlock()
	if len(queries) < 4 {
		t.Fatalf("expected fallback queries to be issued, got: %v", queries)
	}
}

func TestResolveTargetAuditoriumCampusSuffixFallback(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/schedule/api/search" {
			http.NotFound(w, r)
			return
		}
		match := r.URL.Query().Get("match")
		var items []mockSearchItem
		// Upstream returns empty for "В-401-1 (В-78)" and returns multiple campuses for "В-401-1".
		if match == "В-401-1" {
			items = []mockSearchItem{
				{
					ID:             270,
					TargetTitle:    "В-401-1",
					FullTitle:      "В-401-1 (С-20)",
					ScheduleTarget: 3,
					ICalLink:       "https://schedule-of.mirea.ru/schedule/api/ical/3/270",
				},
				{
					ID:             273,
					TargetTitle:    "В-401-1",
					FullTitle:      "В-401-1 (В-78)",
					ScheduleTarget: 3,
					ICalLink:       "https://schedule-of.mirea.ru/schedule/api/ical/3/273",
				},
			}
		} else if match == "А-101" {
			// Test non-exact title where campus suffix is embedded in FullTitle.
			items = []mockSearchItem{
				{
					ID:             301,
					TargetTitle:    "А-101 (С-20) лек.",
					FullTitle:      "Аудитория А-101 (С-20)",
					ScheduleTarget: 3,
					ICalLink:       "https://schedule-of.mirea.ru/schedule/api/ical/3/301",
				},
				{
					ID:             302,
					TargetTitle:    "А-101 (В-78) лек.",
					FullTitle:      "Аудитория А-101 (В-78)",
					ScheduleTarget: 3,
					ICalLink:       "https://schedule-of.mirea.ru/schedule/api/ical/3/302",
				},
			}
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"data": items})
	}))
	defer srv.Close()

	c := newTestScheduleClient(t, srv.URL)
	ctx := context.Background()

	room, err := c.ResolveTarget(ctx, "В-401-1 (В-78)")
	if err != nil {
		t.Fatalf("ResolveTarget(В-401-1 (В-78)) error: %v", err)
	}
	if room.ID != 273 || room.TargetType != 3 {
		t.Fatalf("expected room 3:273 (В-78), got %+v", room)
	}

	room2, err := c.ResolveTarget(ctx, "А-101 (В-78)")
	if err != nil {
		t.Fatalf("ResolveTarget(А-101 (В-78)) error: %v", err)
	}
	if room2.ID != 302 || room2.TargetType != 3 {
		t.Fatalf("expected room 3:302 (В-78), got %+v", room2)
	}
}

func TestResolveTargetNotFound(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"data": []mockSearchItem{}})
	}))
	defer srv.Close()

	c := newTestScheduleClient(t, srv.URL)
	_, err := c.ResolveTarget(context.Background(), "Несуществующий Т. А.")
	if !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("expected domain.ErrNotFound, got: %v", err)
	}
}

func TestGetScheduleEmptyValidICalDoesNotFailOrTripBreaker(t *testing.T) {
	const emptyICS = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//MIREA//Schedule//RU\r\nX-WR-CALNAME:А-999\r\nEND:VCALENDAR\r\n"

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/schedule/api/ical/3/999") {
			w.Header().Set("Content-Type", "text/calendar")
			_, _ = w.Write([]byte(emptyICS))
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()

	c := newTestScheduleClient(t, srv.URL)
	from := time.Date(2026, 12, 14, 0, 0, 0, 0, config.MoscowLoc)
	to := from.AddDate(0, 0, 7)

	res, err := c.GetSchedule(context.Background(), "3:999", from, to)
	if err != nil {
		t.Fatalf("GetSchedule for empty valid iCal failed: %v", err)
	}
	if res.Source != "live" {
		t.Fatalf("expected source=live, got %q", res.Source)
	}
	if len(res.Lessons) != 0 {
		t.Fatalf("expected 0 lessons, got %d", len(res.Lessons))
	}
	if res.LessonsByDate == nil || len(res.LessonsByDate) != 0 {
		t.Fatalf("expected non-nil empty LessonsByDate, got %#v", res.LessonsByDate)
	}

	snap := c.BreakerSnapshot()
	if snap.ConsecutiveFailures != 0 || snap.FailuresTotal != 0 || snap.State != "closed" {
		t.Fatalf("empty valid iCal tripped circuit breaker: %+v", snap)
	}
}
