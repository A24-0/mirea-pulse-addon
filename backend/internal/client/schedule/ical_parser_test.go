package schedule

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"pulse-backend/internal/config"
	"pulse-backend/internal/domain"
)

const testEFBO1324ICS = `BEGIN:VCALENDAR
PRODID:-//github.com/ical-org/ical.net//NONSGML ical.net//EN
VERSION:2.0
X-WR-CALNAME:ЭФБО-13-24
BEGIN:VTIMEZONE
TZID:Europe/Moscow
BEGIN:STANDARD
DTSTART:20000101T000000
TZOFFSETFROM:+0300
TZOFFSETTO:+0300
END:STANDARD
END:VTIMEZONE
BEGIN:X-SCHEDULE-VERSION
SVID:4772
X-SV-START:2026-08-31T21:00:00.0000000Z
X-SV-END:2026-12-30T21:00:00.0000000Z
X-SV-TYPE:SEMESTER
END:X-SCHEDULE-VERSION
BEGIN:X-SCHEDULE-VERSION
SVID:5920
X-SV-START:2026-12-31T21:00:00.0000000Z
X-SV-END:2027-01-24T21:00:00.0000000Z
X-SV-TYPE:SESSION
END:X-SCHEDULE-VERSION
BEGIN:VEVENT
DTSTART;VALUE=DATE:20261214
DTEND;VALUE=DATE:20261221
SUMMARY:16 неделя
TRANSP:TRANSPARENT
UID:week-16
END:VEVENT
BEGIN:VEVENT
CATEGORIES:ЛАБ
DESCRIPTION:Преподаватель: Преподаватель Кафедры\n
DTSTART;TZID=Europe/Moscow:20260907T124000
DTEND;TZID=Europe/Moscow:20260907T141000
EXDATE;TZID=Europe/Moscow:20260921T124000,20261214T124000
LOCATION:419 (СГ-22)
RRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=20261230T210000Z
SUMMARY:ЛАБ Трехмерное моделир
 ование индустриальных объектов 2 п/г
TRANSP:OPAQUE
UID:6d5c31b5-00b1-569a-9f9d-719fe6cd15c2
X-META-AUDITORIUM;VALUE=TEXT;ID=987;TYPE=3;NUMBER=419;CAMPUS=СГ-22:419 (СГ-22)
X-META-DISCIPLINE;VALUE=TEXT:Трехмерное моделирование индустриальных объектов
X-META-FULL_LESSON_TYPE;VALUE=TEXT:Лабораторные занятия
X-META-GROUP;VALUE=TEXT;ID=5024;TYPE=1:ЭФБО-13-24
X-META-LESSON_TYPE;VALUE=TEXT:ЛАБ
X-META-SUB_GROUP;VALUE=INTEGER:2
X-META-TEACHER;VALUE=TEXT;ID=376;TYPE=2:Преподаватель Кафедры
X-SCHEDULE_VERSION-ID:4772
END:VEVENT
BEGIN:VEVENT
CATEGORIES:ПР
DTSTART;TZID=Europe/Moscow:20260905T124000
DTEND;TZID=Europe/Moscow:20260905T141000
RRULE:FREQ=WEEKLY;INTERVAL=1;COUNT=16;BYDAY=SA
LOCATION:В-401-1 (В-78)
SUMMARY:ПР Технологии разработки приложений на базе фреймворков
TRANSP:OPAQUE
UID:fw-pr-sat
X-META-AUDITORIUM;VALUE=TEXT;ID=273;TYPE=3;NUMBER=В-401-1;CAMPUS=В-78:В-401-1 (В-78)
X-META-DISCIPLINE;VALUE=TEXT:Технологии разработки приложений на базе фреймворков
X-META-FULL_LESSON_TYPE;VALUE=TEXT:Практические занятия
X-META-GROUP;VALUE=TEXT;ID=5024;TYPE=1:ЭФБО-13-24
X-META-LESSON_TYPE;VALUE=TEXT:ПР
X-META-TEACHER;VALUE=TEXT;ID=1282;TYPE=2:Гиматдинов Д. М.
X-SCHEDULE_VERSION-ID:4772
END:VEVENT
BEGIN:VEVENT
CATEGORIES:ЗАЧ
DTSTART;TZID=Europe/Moscow:20261226T142000
DTEND;TZID=Europe/Moscow:20261226T155000
LOCATION:ИВЦ-103 (В-78)
SUMMARY:ЗАЧ Технологии разработки приложений на базе фреймворков
TRANSP:OPAQUE
UID:fw-zac
X-META-AUDITORIUM;VALUE=TEXT;ID=103;TYPE=3;NUMBER=ИВЦ-103;CAMPUS=В-78:ИВЦ-103 (В-78)
X-META-DISCIPLINE;VALUE=TEXT:Технологии разработки приложений на базе фреймворков
X-META-FULL_LESSON_TYPE;VALUE=TEXT:Зачёт
X-META-GROUP;VALUE=TEXT;ID=5024;TYPE=1:ЭФБО-13-24
X-META-LESSON_TYPE;VALUE=TEXT:ЗАЧ
X-SCHEDULE_VERSION-ID:5920
END:VEVENT
END:VCALENDAR`

func TestParseICalRRuleExdateTranspMetaAndPairNumber(t *testing.T) {
	parsed, err := ParseICal(testEFBO1324ICS)
	if err != nil {
		t.Fatalf("ParseICal error: %v", err)
	}
	if len(parsed.Versions) != 2 {
		t.Fatalf("expected 2 X-SCHEDULE-VERSION blocks, got %d", len(parsed.Versions))
	}

	from := time.Date(2026, 9, 1, 0, 0, 0, 0, config.MoscowLoc)
	to := time.Date(2026, 12, 31, 23, 59, 59, 0, config.MoscowLoc)
	lessons := parsed.ExpandLessons(from, to, "ЭФБО-13-24")

	// Check TRANSP:TRANSPARENT week banner was filtered out and EXDATE dates were skipped.
	var labCount, satPRCount, zacCount int
	for _, l := range lessons {
		if l.Subject == "16 неделя" {
			t.Fatalf("TRANSP:TRANSPARENT week banner must be filtered out")
		}
		if l.DateISO == "2026-09-21" || l.DateISO == "2026-12-14" {
			if l.Type == domain.LessonTypeLAB {
				t.Fatalf("EXDATE %s should have been excluded", l.DateISO)
			}
		}
		switch l.Type {
		case domain.LessonTypeLAB:
			labCount++
			if l.PairNumber != 3 {
				t.Fatalf("expected 12:40 -> pair 3, got %d", l.PairNumber)
			}
			if l.CampusID != "sg22" || l.Room != "419" {
				t.Fatalf("expected room 419 campus sg22, got %q %q", l.Room, l.CampusID)
			}
			if l.SubGroup != 2 || l.FullType != "Лабораторные занятия" {
				t.Fatalf("unexpected subGroup/fullType: %d %q", l.SubGroup, l.FullType)
			}
		case domain.LessonTypePR:
			satPRCount++
			if l.Teacher != "Гиматдинов Д. М." || l.CampusID != "v78" || l.Room != "В-401-1" {
				t.Fatalf("unexpected PR metadata: %+v", l)
			}
		case domain.LessonTypeZAC:
			zacCount++
			if l.PairNumber != 4 || l.ScheduleVersionType != "SESSION" {
				t.Fatalf("expected pair 4 and SESSION version, got pair=%d ver=%q", l.PairNumber, l.ScheduleVersionType)
			}
		}
	}

	if satPRCount != 16 {
		t.Fatalf("expected 16 COUNT=16 Saturday PR lessons, got %d", satPRCount)
	}
	if labCount == 0 || zacCount != 1 {
		t.Fatalf("expected labCount>0 and zacCount=1, got lab=%d zac=%d", labCount, zacCount)
	}

	// Verify MIREA bell-schedule mapping across all 7 pairs.
	cases := map[string]int{
		"09:00": 1,
		"10:40": 2,
		"12:40": 3,
		"14:20": 4,
		"16:20": 5,
		"18:00": 6,
		"19:40": 7,
	}
	for hm, wantPair := range cases {
		parsedTime, _ := time.ParseInLocation("15:04", hm, config.MoscowLoc)
		if got := BellPairNumber(parsedTime); got != wantPair {
			t.Fatalf("time %s: want pair %d, got %d", hm, wantPair, got)
		}
	}
}

func TestScheduleClientLiveAndFallbackWithHTTPTest(t *testing.T) {
	var seenClientName string
	var seenIncludeMeta string

	primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seenClientName = r.Header.Get("Client-Name")
		switch r.URL.Path {
		case "/schedule/api/search":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"data":[{"id":5024,"targetTitle":"ЭФБО-13-24","fullTitle":"ЭФБО-13-24","scheduleTarget":1,"iCalLink":"` + "http://" + r.Host + `/schedule/api/ical/1/5024"}],"nextPageToken":null}`))
		case "/schedule/api/ical/1/5024":
			seenIncludeMeta = r.URL.Query().Get("includeMeta")
			w.Header().Set("Content-Type", "text/calendar")
			_, _ = w.Write([]byte(testEFBO1324ICS))
		default:
			http.NotFound(w, r)
		}
	}))
	defer primary.Close()

	cfg := config.Load()
	cfg.MireaScheduleBase = primary.URL
	cfg.MireaScheduleFallback = primary.URL
	c := NewClient(cfg)

	items, src, err := c.Search(context.Background(), "ЭФБО-13-24", "group")
	if err != nil {
		t.Fatalf("Search error: %v", err)
	}
	if src != "live" || len(items) != 1 || items[0].ID != 5024 {
		t.Fatalf("unexpected Search result: src=%s items=%+v", src, items)
	}
	if seenClientName == "" {
		t.Fatalf("expected Client-Name header sent")
	}

	from := time.Date(2026, 12, 14, 0, 0, 0, 0, config.MoscowLoc)
	to := time.Date(2026, 12, 27, 23, 59, 59, 0, config.MoscowLoc)
	sched, err := c.GetSchedule(context.Background(), "ЭФБО-13-24", from, to)
	if err != nil {
		t.Fatalf("GetSchedule error: %v", err)
	}
	if sched.Source != "live" || seenIncludeMeta != "true" || len(sched.Lessons) == 0 {
		t.Fatalf("unexpected GetSchedule result: src=%s includeMeta=%s count=%d", sched.Source, seenIncludeMeta, len(sched.Lessons))
	}
	if len(sched.LessonsByDate) == 0 {
		t.Fatalf("expected non-empty LessonsByDate in GetSchedule result")
	}
	groupedCount := 0
	for dateKey, dayLessons := range sched.LessonsByDate {
		if len(dayLessons) == 0 {
			t.Fatalf("empty day slice for %s", dateKey)
		}
		for idx, l := range dayLessons {
			groupedCount++
			if l.DateISO != dateKey {
				t.Fatalf("lesson DateISO %q does not match map key %q", l.DateISO, dateKey)
			}
			if idx > 0 {
				prev := dayLessons[idx-1]
				if prev.PairNumber > l.PairNumber || (prev.PairNumber == l.PairNumber && prev.TimeStart > l.TimeStart) {
					t.Fatalf("lessonsByDate[%s] not sorted by pair/timeStart: %+v before %+v", dateKey, prev, l)
				}
			}
		}
	}
	if groupedCount != len(sched.Lessons) {
		t.Fatalf("LessonsByDate total count %d != len(Lessons) %d", groupedCount, len(sched.Lessons))
	}

	// Verify english.mirea.ru fallback when primary iCal fails.
	failPrimary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "upstream down", http.StatusBadGateway)
	}))
	defer failPrimary.Close()

	fallbackSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/schedule/api/ical/1/5028" {
			_, _ = w.Write([]byte(fallbackEFBO1724ICS))
			return
		}
		http.NotFound(w, r)
	}))
	defer fallbackSrv.Close()

	cfg2 := config.Load()
	cfg2.MireaScheduleBase = failPrimary.URL
	cfg2.MireaScheduleFallback = fallbackSrv.URL
	c2 := NewClient(cfg2)

	sched2, err := c2.GetSchedule(context.Background(), "1:5028", from, to)
	if err != nil || sched2.Source != "live" || len(sched2.Lessons) == 0 || len(sched2.LessonsByDate) == 0 {
		t.Fatalf("expected fallback base to succeed with lessonsByDate: err=%v src=%s len=%d dates=%d", err, sched2.Source, len(sched2.Lessons), len(sched2.LessonsByDate))
	}
}

func TestScheduleSearchPaginationAndLimit100WithHTTPTest(t *testing.T) {
	var seenLimits []string
	var seenTokens []string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/schedule/api/search" {
			http.NotFound(w, r)
			return
		}
		seenLimits = append(seenLimits, r.URL.Query().Get("limit"))
		tok := r.URL.Query().Get("pageToken")
		seenTokens = append(seenTokens, tok)
		w.Header().Set("Content-Type", "application/json")

		switch tok {
		case "":
			_, _ = w.Write([]byte(`{
				"data": [
					{"id":5012,"targetTitle":"ЭФБО-01-24","fullTitle":"ЭФБО-01-24","scheduleTarget":1,"iCalLink":"/schedule/api/ical/1/5012"},
					{"id":5024,"targetTitle":"ЭФБО-13-24","fullTitle":"ЭФБО-13-24","scheduleTarget":1,"iCalLink":"/schedule/api/ical/1/5024"}
				],
				"nextPageToken": "page-2"
			}`))
		case "page-2":
			_, _ = w.Write([]byte(`{
				"data": [
					{"id":5026,"targetTitle":"ЭФБО-15-24","fullTitle":"ЭФБО-15-24","scheduleTarget":1,"iCalLink":"/schedule/api/ical/1/5026"}
				],
				"nextPageToken": "page-3"
			}`))
		case "page-3":
			_, _ = w.Write([]byte(`{
				"data": [
					{"id":5028,"targetTitle":"ЭФБО-17-24","fullTitle":"ЭФБО-17-24","scheduleTarget":1,"iCalLink":"/schedule/api/ical/1/5028"}
				],
				"nextPageToken": null
			}`))
		default:
			t.Fatalf("unexpected pageToken %q", tok)
		}
	}))
	defer srv.Close()

	cfg := config.Load()
	cfg.MireaScheduleBase = srv.URL
	cfg.MireaScheduleFallback = ""
	cfg.EnableLiveMireaFallback = false
	c := NewClient(cfg)

	items, src, err := c.Search(context.Background(), "ЭФБО", "group")
	if err != nil {
		t.Fatalf("Search error: %v", err)
	}
	if src != "live" {
		t.Fatalf("expected live source, got %s", src)
	}
	if len(items) != 4 {
		t.Fatalf("expected 4 paginated EFBO items, got %d: %+v", len(items), items)
	}
	for i, lim := range seenLimits {
		if lim != "100" {
			t.Fatalf("page %d expected limit=100, got %q", i, lim)
		}
	}
	if len(seenTokens) != 3 || seenTokens[0] != "" || seenTokens[1] != "page-2" || seenTokens[2] != "page-3" {
		t.Fatalf("unexpected pageToken sequence: %+v", seenTokens)
	}

	found13, found17 := false, false
	for _, it := range items {
		if it.TargetTitle == "ЭФБО-13-24" {
			found13 = true
		}
		if it.TargetTitle == "ЭФБО-17-24" {
			found17 = true
		}
	}
	if !found13 || !found17 {
		t.Fatalf("expected both ЭФБО-13-24 and ЭФБО-17-24 in paginated search results, got %+v", items)
	}

	// Verify pagination bounds (max 5 pages / 300 items) and context cancellation.
	var pageCalls int
	boundedSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		pageCalls++
		if r.URL.Query().Get("limit") != "100" {
			t.Fatalf("expected limit=100, got %q", r.URL.Query().Get("limit"))
		}
		w.Header().Set("Content-Type", "application/json")
		var sb strings.Builder
		sb.WriteString(`{"data":[`)
		for i := 0; i < 80; i++ {
			if i > 0 {
				sb.WriteByte(',')
			}
			id := pageCalls*1000 + i
			fmt.Fprintf(&sb, `{"id":%d,"targetTitle":"ЭФБО-%02d-24","fullTitle":"ЭФБО-%02d-24","scheduleTarget":1}`, id, i, i)
		}
		fmt.Fprintf(&sb, `],"nextPageToken":"tok-%d"}`, pageCalls+1)
		_, _ = w.Write([]byte(sb.String()))
	}))
	defer boundedSrv.Close()

	cfgBounded := config.Load()
	cfgBounded.MireaScheduleBase = boundedSrv.URL
	cfgBounded.EnableLiveMireaFallback = false
	cBounded := NewClient(cfgBounded)

	boundedItems, _, err := cBounded.Search(context.Background(), "ЭФБО-bounded", "group")
	if err != nil {
		t.Fatalf("bounded Search error: %v", err)
	}
	if len(boundedItems) != maxSearchItemsTotal || pageCalls > maxSearchPages {
		t.Fatalf("expected capped at %d items and <=%d pages, got items=%d pages=%d", maxSearchItemsTotal, maxSearchPages, len(boundedItems), pageCalls)
	}

	cancelCtx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, _, err := cBounded.Search(cancelCtx, "ЭФБО-canceled", "group"); err == nil {
		t.Fatalf("expected canceled context error")
	}
}

func TestGroupLessonsByDateAndEmptyShape(t *testing.T) {
	emptyRes := domain.ScheduleResult{
		Target:        domain.ScheduleTarget{ID: 5024, TargetType: 1, TargetTitle: "ЭФБО-13-24", Kind: "group"},
		Lessons:       []domain.LessonItem{},
		LessonsByDate: GroupLessonsByDate(nil),
		Source:        "fallback",
	}
	raw, err := json.Marshal(emptyRes)
	if err != nil {
		t.Fatalf("marshal empty ScheduleResult: %v", err)
	}
	rawStr := string(raw)
	if !strings.Contains(rawStr, `"lessons":[]`) || !strings.Contains(rawStr, `"lessonsByDate":{}`) {
		t.Fatalf("expected non-null empty arrays/maps in JSON, got %s", rawStr)
	}

	unsorted := []domain.LessonItem{
		{ID: "p3", DateISO: "2026-12-16", PairNumber: 3, TimeStart: "12:40", Subject: "ПКС"},
		{ID: "p1", DateISO: "2026-12-16", PairNumber: 1, TimeStart: "09:00", Subject: "DevOps"},
		{ID: "d2", DateISO: "2026-12-17", PairNumber: 2, TimeStart: "10:40", Subject: "СПО"},
	}
	grouped := GroupLessonsByDate(unsorted)
	if len(grouped) != 2 {
		t.Fatalf("expected 2 date keys, got %d", len(grouped))
	}
	if len(grouped["2026-12-16"]) != 2 || grouped["2026-12-16"][0].PairNumber != 1 || grouped["2026-12-16"][1].PairNumber != 3 {
		t.Fatalf("expected 2026-12-16 sorted by pairNumber (1 then 3), got %+v", grouped["2026-12-16"])
	}
	if len(grouped["2026-12-17"]) != 1 || grouped["2026-12-17"][0].ID != "d2" {
		t.Fatalf("unexpected 2026-12-17 grouping: %+v", grouped["2026-12-17"])
	}
}
