package sdo

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"pulse-backend/internal/config"
)

func TestCollectorDiscoversEnrolledCoursesViaPagesAndMoodleAJAX(t *testing.T) {
	var ajaxHits atomic.Int32

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ck, err := r.Cookie("MoodleSession")
		if err != nil || ck.Value != "valid-session" {
			http.Error(w, "unauth", http.StatusUnauthorized)
			return
		}

		switch r.URL.Path {
		case "/my/courses.php":
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = w.Write([]byte(`<html><head><script>M.cfg = {"wwwroot":"https://online-edu.mirea.ru","sesskey":"TestSessKey99"};</script></head>
			<body><a href="/course/view.php?id=18691">ПЭПС</a></body></html>`))

		case "/my/":
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = w.Write([]byte(`<html><body><a href="/course/view.php?id=18590">DevOps</a></body></html>`))

		case "/lib/ajax/service.php":
			if r.Method != http.MethodPost {
				http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
				return
			}
			if r.URL.Query().Get("sesskey") != "TestSessKey99" {
				http.Error(w, "bad sesskey", http.StatusBadRequest)
				return
			}
			if r.URL.Query().Get("info") != "core_course_get_enrolled_courses_by_timeline_classification" {
				http.Error(w, "bad info", http.StatusBadRequest)
				return
			}
			if !strings.Contains(r.Header.Get("Content-Type"), "application/json") {
				http.Error(w, "missing content-type", http.StatusBadRequest)
				return
			}
			rawBody, _ := io.ReadAll(r.Body)
			var reqPayload []map[string]any
			if err := json.Unmarshal(rawBody, &reqPayload); err != nil || len(reqPayload) != 1 ||
				reqPayload[0]["methodname"] != "core_course_get_enrolled_courses_by_timeline_classification" {
				http.Error(w, "bad payload", http.StatusBadRequest)
				return
			}

			ajaxHits.Add(1)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`[{
				"error": false,
				"data": {
					"courses": [
						{"id": 18590, "fullname": "Инструменты девопс"},
						{"id": 18844, "fullname": "Компьютерный дизайн"}
					]
				}
			}]`))

		case "/course/view.php":
			cid := r.URL.Query().Get("id")
			switch cid {
			case "18691":
				_, _ = w.Write([]byte(`<html><body>
					<div class="page-header-headings"><h1>ПЭПС</h1></div>
					<li class="activity assign">
						<a href="/mod/assign/view.php?id=9001"><span class="instancename">КР №4 Задание</span></a>
						<div class="activity-dates"><div>Срок сдачи: 20 декабря 2026, 23:55</div></div>
					</li>
				</body></html>`))
			case "18590":
				_, _ = w.Write([]byte(`<html><body>
					<div class="page-header-headings"><h1>Инструменты девопс</h1></div>
					<li class="activity assign">
						<a href="/mod/assign/view.php?id=9002"><span class="instancename">КР №4 Задание</span></a>
						<div class="activity-dates"><div>Срок сдачи: 21 декабря 2026, 23:55</div></div>
					</li>
				</body></html>`))
			case "18844":
				_, _ = w.Write([]byte(`<html><body>
					<div class="page-header-headings"><h1>Компьютерный дизайн</h1></div>
					<li class="activity assign">
						<a href="/mod/assign/view.php?id=9003"><span class="instancename">ПР №5: Композиция Задание</span></a>
						<div class="activity-dates"><div>Срок сдачи: 18 декабря 2026, 23:55</div></div>
					</li>
				</body></html>`))
			default:
				http.NotFound(w, r)
			}

		case "/mod/assign/view.php":
			_, _ = w.Write([]byte(`<html><body><div class="activity-dates"><div>Срок сдачи: 21 декабря 2026, 23:55</div></div></body></html>`))

		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	cfg := config.Load()
	cfg.MireaSdoBase = srv.URL
	cfg.SemesterStart = time.Date(2026, 9, 1, 0, 0, 0, 0, config.MoscowLoc)
	collector := NewCollector(cfg)

	now := time.Date(2026, 12, 14, 12, 0, 0, 0, config.MoscowLoc)
	items, src, err := collector.Collect(context.Background(), "valid-session", nil, now)
	if err != nil {
		t.Fatalf("Collect error: %v", err)
	}
	if src != "live" {
		t.Fatalf("expected live source, got %s", src)
	}
	if ajaxHits.Load() != 1 {
		t.Fatalf("expected Moodle AJAX discovery to be called once, got %d", ajaxHits.Load())
	}

	gotCourses := make(map[int64]bool)
	for _, it := range items {
		gotCourses[it.CourseID] = true
	}
	for _, wantCID := range []int64{18691, 18590, 18844} {
		if !gotCourses[wantCID] {
			t.Errorf("expected discovered course %d in collected items, got %v", wantCID, gotCourses)
		}
	}

	// Verify 18844 (Компьютерный дизайн) is also present in DefaultCourseIDs.
	found18844 := false
	for _, id := range DefaultCourseIDs {
		if id == 18844 {
			found18844 = true
			break
		}
	}
	if !found18844 {
		t.Fatalf("expected 18844 in DefaultCourseIDs, got %v", DefaultCourseIDs)
	}
}

func TestCollectorSemesterFilteringAjaxAllFallbackAndNoFakeFallbackOnLiveSession(t *testing.T) {
	semStart := time.Date(2026, 9, 1, 0, 0, 0, 0, config.MoscowLoc)
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, config.MoscowLoc)

	// 1. Unit check for isArchivedSemesterCourse and widened extractSesskey.
	if isArchivedSemesterCourse("Разработка баз данных [I.26-27]", semStart) {
		t.Fatalf("[I.26-27] must NOT be archived in Fall 2026")
	}
	if !isArchivedSemesterCourse("Физика [II.25-26]", semStart) {
		t.Fatalf("[II.25-26] MUST be archived in Fall 2026")
	}
	if isArchivedSemesterCourse("Инструменты девопс", semStart) {
		t.Fatalf("course without semester bracket tag must always be kept")
	}
	if got := extractSesskey(`<a href="/login/logout.php?sesskey=AbC123XyZ">Выход</a>`); got != "AbC123XyZ" {
		t.Fatalf("extractSesskey query param failed: got %q", got)
	}
	if got := extractSesskey(`<script>var cfg = {'sesskey': 'SingleQuoteKey7'};</script>`); got != "SingleQuoteKey7" {
		t.Fatalf("extractSesskey single quote failed: got %q", got)
	}

	// 2. Live session with empty inprogress -> falls back to AJAX "all", skips archived [II.25-26] course.
	var ajaxClassifications []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ck, err := r.Cookie("MoodleSession")
		if err != nil {
			http.Error(w, "unauth", http.StatusUnauthorized)
			return
		}
		if ck.Value == "empty-student-session" {
			switch r.URL.Path {
			case "/my/courses.php", "/my/":
				_, _ = w.Write([]byte(`<html><body><h1>Мои курсы</h1></body></html>`))
			default:
				http.NotFound(w, r)
			}
			return
		}
		if ck.Value != "ikbo-session" {
			http.Error(w, "unauth", http.StatusUnauthorized)
			return
		}

		switch r.URL.Path {
		case "/my/courses.php":
			_, _ = w.Write([]byte(`<html><body><a href="/login/logout.php?sesskey=IkboSessKey1">Выход</a><a href="/course/view.php?id=55501">Физика [II.25-26]</a></body></html>`))
		case "/my/":
			_, _ = w.Write([]byte(`<html><body><h1>Личный кабинет</h1></body></html>`))
		case "/lib/ajax/service.php":
			rawBody, _ := io.ReadAll(r.Body)
			var reqPayload []struct {
				Args struct {
					Classification string `json:"classification"`
				} `json:"args"`
			}
			_ = json.Unmarshal(rawBody, &reqPayload)
			cls := ""
			if len(reqPayload) == 1 {
				cls = reqPayload[0].Args.Classification
			}
			ajaxClassifications = append(ajaxClassifications, cls)
			w.Header().Set("Content-Type", "application/json")
			if cls == "inprogress" {
				_, _ = w.Write([]byte(`[{"error": false, "data": {"courses": []}}]`))
				return
			}
			_, _ = w.Write([]byte(`[{
				"error": false,
				"data": {
					"courses": [
						{"id": 55501, "fullname": "Физика [II.25-26]"},
						{"id": 55502, "fullname": "Разработка баз данных [I.26-27]"}
					]
				}
			}]`))
		case "/course/view.php":
			switch r.URL.Query().Get("id") {
			case "55501":
				_, _ = w.Write([]byte(`<html><body>
					<div class="page-header-headings"><h1>Физика [II.25-26]</h1></div>
					<li class="activity assign">
						<a href="/mod/assign/view.php?id=77001"><span class="instancename">Старая ЛР Задание</span></a>
						<div class="activity-dates"><div>Срок сдачи: 20 мая 2026, 23:55</div></div>
					</li>
				</body></html>`))
			case "55502":
				_, _ = w.Write([]byte(`<html><body>
					<div class="page-header-headings"><h1>Разработка баз данных [I.26-27]</h1></div>
					<li class="activity assign">
						<a href="/mod/assign/view.php?id=77002"><span class="instancename">ПР №3: Нормализация БД Задание</span></a>
						<div class="activity-dates"><div>Срок сдачи: 20 декабря 2026, 23:55</div></div>
					</li>
				</body></html>`))
			default:
				http.NotFound(w, r)
			}
		case "/mod/assign/view.php":
			_, _ = w.Write([]byte(`<html><body><div class="activity-dates"><div>Срок сдачи: 20 декабря 2026, 23:55</div></div></body></html>`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	cfg := config.Load()
	cfg.MireaSdoBase = srv.URL
	cfg.SemesterStart = semStart
	collector := NewCollector(cfg)

	items, src, err := collector.Collect(context.Background(), "ikbo-session", nil, now)
	if err != nil {
		t.Fatalf("Collect ikbo-session error: %v", err)
	}
	if src != "live" {
		t.Fatalf("expected live source, got %q", src)
	}
	if len(ajaxClassifications) != 2 || ajaxClassifications[0] != "inprogress" || ajaxClassifications[1] != "all" {
		t.Fatalf("expected AJAX fallback [inprogress, all], got %v", ajaxClassifications)
	}
	if len(items) != 1 || items[0].CourseID != 55502 {
		t.Fatalf("expected only active course 55502 (archived 55501 skipped), got %+v", items)
	}

	// 3. Live session with 0 enrolled courses returns empty live slice (NEVER DefaultCourseIDs / FallbackSdoActivities).
	emptyItems, emptySrc, err := collector.Collect(context.Background(), "empty-student-session", nil, now)
	if err != nil {
		t.Fatalf("Collect empty-student-session error: %v", err)
	}
	if emptySrc != "live" || len(emptyItems) != 0 {
		t.Fatalf("expected ([]SdoActivity{}, \"live\"), got len=%d src=%q", len(emptyItems), emptySrc)
	}
}

func TestCollectorCourseGradebookEnrichment(t *testing.T) {
	semStart := time.Date(2026, 9, 1, 0, 0, 0, 0, config.MoscowLoc)
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, config.MoscowLoc)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ck, err := r.Cookie("MoodleSession")
		if err != nil || ck.Value != "gb-session" {
			http.Error(w, "unauth", http.StatusUnauthorized)
			return
		}

		switch r.URL.Path + "?" + r.URL.RawQuery {
		case "/course/view.php?id=18691":
			_, _ = w.Write([]byte(`<html><body>
				<div class="page-header-headings"><h1>ПЭПС</h1></div>
				<ul>
					<li class="activity assign">
						<a href="/mod/assign/view.php?id=5001"><span class="instancename">ПР №1 Задание</span></a>
						<div class="activity-dates"><div>Срок сдачи: 20 декабря 2026, 23:55</div></div>
					</li>
					<li class="activity quiz">
						<a href="/mod/quiz/view.php?id=5002"><span class="instancename">Тест №1 Тест</span></a>
						<div class="activity-dates"><div>Срок сдачи: 21 декабря 2026, 23:55</div></div>
					</li>
					<li class="activity assign">
						<a href="/mod/assign/view.php?id=5003"><span class="instancename">ПР №2 Задание</span></a>
						<div class="activity-dates"><div>Срок сдачи: 22 декабря 2026, 23:55</div></div>
					</li>
				</ul>
			</body></html>`))
		case "/mod/assign/view.php?id=5001":
			// No grade shown on activity page; graded in person and recorded in gradebook.
			_, _ = w.Write([]byte(`<html><body>
				<table class="generaltable">
					<tr><th>Состояние ответа</th><td>Ответы на задание еще не представлены</td></tr>
					<tr><th>Состояние оценивания</th><td>Не оценено</td></tr>
				</table>
			</body></html>`))
		case "/mod/quiz/view.php?id=5002":
			_, _ = w.Write([]byte(`<html><body><div class="quizinfo"><p>Тест закроется: 21 декабря 2026, 23:55</p></div></body></html>`))
		case "/mod/assign/view.php?id=5003":
			_, _ = w.Write([]byte(`<html><body>
				<table class="generaltable">
					<tr><th>Состояние ответа</th><td>Ответы на задание еще не представлены</td></tr>
					<tr><th>Состояние оценивания</th><td>Не оценено</td></tr>
				</table>
			</body></html>`))
		case "/grade/report/user/index.php?id=18691":
			_, _ = w.Write([]byte(`<html><body>
				<table class="generaltable user-grade">
					<tbody>
						<tr>
							<th class="column-itemname"><a href="/mod/assign/view.php?id=5001">ПР №1</a></th>
							<td class="column-grade">18,50</td>
							<td class="column-range">0–20,00</td>
						</tr>
						<tr>
							<th class="column-itemname"><a href="/mod/quiz/view.php?id=5002">Тест №1</a></th>
							<td class="column-grade">0,00</td>
							<td class="column-range">0-10</td>
						</tr>
						<tr>
							<th class="column-itemname"><a href="/mod/assign/view.php?id=5003">ПР №2</a></th>
							<td class="column-grade">-</td>
							<td class="column-range">0–15</td>
						</tr>
					</tbody>
				</table>
			</body></html>`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	cfg := config.Load()
	cfg.MireaSdoBase = srv.URL
	cfg.SemesterStart = semStart
	collector := NewCollector(cfg)

	items, src, err := collector.Collect(context.Background(), "gb-session", []int64{18691}, now)
	if err != nil {
		t.Fatalf("Collect error: %v", err)
	}
	if src != "live" || len(items) != 3 {
		t.Fatalf("expected 3 live items, got src=%q len=%d", src, len(items))
	}

	byID := make(map[string]int, len(items))
	for i, it := range items {
		byID[it.SdoModID] = i
	}

	a1 := items[byID["5001"]]
	if !a1.IsSubmitted || a1.Points == nil || *a1.Points != 18.5 || a1.MaxPoints == nil || *a1.MaxPoints != 20 {
		t.Fatalf("5001 gradebook enrichment failed: isSub=%v pts=%v max=%v", a1.IsSubmitted, a1.Points, a1.MaxPoints)
	}

	q1 := items[byID["5002"]]
	if q1.IsSubmitted {
		t.Fatalf("5002 with 0.00 gradebook points must NOT be marked submitted")
	}
	if q1.Points == nil || *q1.Points != 0 || q1.MaxPoints == nil || *q1.MaxPoints != 10 {
		t.Fatalf("5002 expected 0/10, got pts=%v max=%v", q1.Points, q1.MaxPoints)
	}

	a2 := items[byID["5003"]]
	if a2.IsSubmitted || a2.Points != nil {
		t.Fatalf("5003 with '-' in gradebook must remain unsubmitted and nil points, got isSub=%v pts=%v", a2.IsSubmitted, a2.Points)
	}
	if a2.MaxPoints == nil || *a2.MaxPoints != 15 {
		t.Fatalf("5003 expected MaxPoints=15 from range, got %v", a2.MaxPoints)
	}
}
