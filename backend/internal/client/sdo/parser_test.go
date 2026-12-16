package sdo

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"pulse-backend/internal/config"
	"pulse-backend/internal/domain"
)

func TestTwoPhaseSdoCollectorPriorityStaleAndNoiseFilter(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ck, err := r.Cookie("MoodleSession")
		if err != nil || ck.Value != "live-session-ok" {
			http.Error(w, "unauth", http.StatusUnauthorized)
			return
		}

		switch r.URL.Path + "?" + r.URL.RawQuery {
		case "/my/?":
			_, _ = w.Write([]byte(`<html><body>
				<a href="/course/view.php?id=18691">ПЭПС</a>
				<a href="/course/view.php?id=18739">Фреймворки</a>
			</body></html>`))
		case "/course/view.php?id=18691":
			_, _ = w.Write([]byte(`<html><body>
				<div class="page-header-headings"><h1>Программирование электронных приборов и систем</h1></div>
				<ul class="course-content">
					<li class="section">
						<h3 class="sectionname">Контрольные работы</h3>
						<ul>
							<li class="activity assign">
								<a href="/mod/assign/view.php?id=942942"><span class="instancename">КР №4: Микроконтроллеры Задание</span></a>
								<div class="activity-dates"><div>Срок сдачи: понедельник, 21 декабря 2026, 23:55</div></div>
							</li>
							<li class="activity assign">
								<a href="/mod/assign/view.php?id=942999"><span class="instancename">Пересдача КР №1 Задание</span></a>
								<div class="activity-dates"><div>Срок сдачи: среда, 23 декабря 2026, 23:55</div></div>
							</li>
							<li class="activity assign">
								<a href="/mod/assign/view.php?id=943000"><span class="instancename">Самостоятельная работа без срока Задание</span></a>
							</li>
							<li class="activity resource">
								<a href="/mod/resource/view.php?id=111"><span class="instancename">Методичка.pdf</span></a>
							</li>
							<li class="activity forum">
								<a href="/mod/forum/view.php?id=112"><span class="instancename">Объявления</span></a>
							</li>
						</ul>
					</li>
				</ul>
			</body></html>`))
		case "/course/view.php?id=18739":
			_, _ = w.Write([]byte(`<html><body>
				<div class="page-header-headings"><h1>Технологии разработки приложений на базе фреймворков</h1></div>
				<ul class="course-content">
					<li class="section">
						<h3 class="sectionname">Итоговый модуль</h3>
						<ul>
							<li class="activity assign">
								<a href="/mod/assign/view.php?id=964076"><span class="instancename">КР №4: Итоговая работа Задание</span></a>
							</li>
							<li class="activity quiz">
								<a href="/mod/quiz/view.php?id=931535"><span class="instancename">Итоговое тестирование Тест</span></a>
							</li>
						</ul>
					</li>
				</ul>
			</body></html>`))
		case "/mod/assign/view.php?id=942942":
			// Group override changes due date from 21 Dec (card) to 20 Dec 23:55!
			_, _ = w.Write([]byte(`<html><body>
				<div class="submissionstatustable">
					<div class="overridden">Групповое переопределение для ЭФБО-13-24</div>
					<table class="generaltable">
						<tr><th>Состояние ответа</th><td>Отправлено для оценивания</td></tr>
						<tr><th>Последний срок сдачи</th><td>воскресенье, 20 декабря 2026, 23:55</td></tr>
						<tr><th>Время последнего изменения</th><td>суббота, 19 декабря 2026, 13:10</td></tr>
						<tr><th>Оценка</th><td>19,50 / 20,00</td></tr>
					</table>
				</div>
			</body></html>`))
		case "/mod/assign/view.php?id=964076":
			// Stale date copied from Sept 1 on KR4!
			_, _ = w.Write([]byte(`<html><body>
				<table class="generaltable">
					<tr><th>Последний срок сдачи</th><td>вторник, 1 сентября 2026, 23:55</td></tr>
				</table>
			</body></html>`))
		case "/mod/quiz/view.php?id=931535":
			_, _ = w.Write([]byte(`<html><body>
				<div class="quizinfo">
					<p>Тест откроется: понедельник, 14 декабря 2026, 09:00</p>
					<p>Тест закроется: пятница, 18 декабря 2026, 23:55</p>
				</div>
			</body></html>`))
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
	items, src, err := collector.Collect(context.Background(), "live-session-ok", nil, now)
	if err != nil {
		t.Fatalf("Collect error: %v", err)
	}
	if src != "live" {
		t.Fatalf("expected live source, got %s", src)
	}

	// Expect 3 real items: 942942 (assign), 964076 (stale assign), 931535 (quiz).
	// Пересдача, Самостоятельная работа without date, PDF resource, and Объявления forum must be excluded!
	if len(items) != 3 {
		t.Fatalf("expected 3 filtered items, got %d: %+v", len(items), items)
	}

	byID := make(map[string]domain.SdoActivity)
	for _, it := range items {
		byID[it.SdoModID] = it
	}

	peps, ok := byID["942942"]
	if !ok {
		t.Fatalf("missing 942942")
	}
	if peps.DueSource != domain.DueSourceAssignOverride {
		t.Fatalf("expected assign_override priority over course_card, got %s", peps.DueSource)
	}
	if peps.SdoDueAt == nil || peps.SdoDueAt.In(config.MoscowLoc).Day() != 20 {
		t.Fatalf("expected override due 20 Dec, got %v", peps.SdoDueAt)
	}
	if peps.SubmittedAt == nil || peps.Points == nil || *peps.Points != 19.5 {
		t.Fatalf("expected submittedAt & 19.5 points, got sub=%v pts=%v", peps.SubmittedAt, peps.Points)
	}

	fw, ok := byID["964076"]
	if !ok || !fw.IsStaleSdoDue || fw.DueSource != domain.DueSourceScheduleRule {
		t.Fatalf("expected stale date flagged on 964076, got %+v", fw)
	}

	quiz, ok := byID["931535"]
	if !ok || quiz.Kind != "quiz" || quiz.DueSource != domain.DueSourceQuizPage {
		t.Fatalf("expected quiz 931535 with quiz_page dueSource, got %+v", quiz)
	}
	if quiz.SdoDueAt == nil || quiz.SdoDueAt.In(config.MoscowLoc).Day() != 18 {
		t.Fatalf("expected quiz due 18 Dec, got %v", quiz.SdoDueAt)
	}
}

func TestDueSourceDescriptionTextPriority(t *testing.T) {
	semStart := time.Date(2026, 9, 1, 0, 0, 0, 0, config.MoscowLoc)
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, config.MoscowLoc)

	cardDue := time.Date(2026, 12, 25, 23, 55, 0, 0, config.MoscowLoc)
	p1 := Phase1Item{
		CourseID:   18962,
		CourseName: "СПО",
		SdoModID:   "951104",
		Kind:       "assign",
		Title:      "Этап 3",
		CardDueAt:  &cardDue,
		SdoURL:     "https://online-edu.mirea.ru/mod/assign/view.php?id=951104",
	}

	// Page table has no due date, but .intro states "Сдать отчет до 20 декабря".
	p2 := ParseActivityPage(`<div class="intro">Необходимо сдать отчет до 20 декабря 23:55</div>`, "assign", semStart)
	merged := MergePhase1And2(p1, &p2, semStart, now)
	if merged.DueSource != domain.DueSourceDescriptionText {
		t.Fatalf("expected description_text to beat course_card, got %s", merged.DueSource)
	}
	if merged.SdoDueAt == nil || merged.SdoDueAt.In(config.MoscowLoc).Day() != 20 {
		t.Fatalf("expected 20 Dec from description text, got %v", merged.SdoDueAt)
	}
}

func TestSdoCollectorDetectsExpiredSessionOnKeycloakAndMoodleLogin(t *testing.T) {
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, config.MoscowLoc)

	// Case 1: Redirect to MIREA Keycloak SSO (sso.mirea.ru / openid-connect/auth).
	ssoRedirectSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "https://sso.mirea.ru/realms/mirea/protocol/openid-connect/auth?client_id=moodle", http.StatusFound)
	}))
	defer ssoRedirectSrv.Close()

	cfg1 := config.Load()
	cfg1.MireaSdoBase = ssoRedirectSrv.URL
	c1 := NewCollector(cfg1)

	if _, err := c1.fetchHTML(context.Background(), ssoRedirectSrv.URL+"/my/", "expired-cookie"); !errors.Is(err, domain.ErrSessionExpired) {
		t.Fatalf("expected fetchHTML ErrSessionExpired on sso.mirea.ru redirect, got: %v", err)
	}
	if _, src, err := c1.Collect(context.Background(), "expired-cookie", nil, now); !errors.Is(err, domain.ErrSessionExpired) {
		t.Fatalf("expected Collect ErrSessionExpired on Keycloak SSO redirect (not fallback src=%q), got: %v", src, err)
	}
	if snap := c1.BreakerSnapshot(); snap.FailuresTotal != 0 {
		t.Fatalf("expired user session must not trip circuit breaker, got failuresTotal=%d", snap.FailuresTotal)
	}

	// Case 2: Redirect to local SSO gate serving Keycloak kc-form-login HTML + openid-connect/auth.
	kcHTMLSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/my/":
			http.Redirect(w, r, "/sso-gate", http.StatusSeeOther)
		case "/sso-gate":
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = w.Write([]byte(`<html><body>
				<form id="kc-form-login" action="https://sso.mirea.ru/realms/mirea/login-actions/authenticate" method="post">
					<input name="username" /><input name="password" type="password" />
				</form>
			</body></html>`))
		case "/course/view.php":
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = w.Write([]byte(`<html><body><a href="/realms/mirea/protocol/openid-connect/auth">Вход через SSO</a></body></html>`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer kcHTMLSrv.Close()

	cfg2 := config.Load()
	cfg2.MireaSdoBase = kcHTMLSrv.URL
	c2 := NewCollector(cfg2)

	if _, err := c2.fetchHTML(context.Background(), kcHTMLSrv.URL+"/my/", "expired-cookie"); !errors.Is(err, domain.ErrSessionExpired) {
		t.Fatalf("expected fetchHTML ErrSessionExpired on kc-form-login page, got: %v", err)
	}
	if _, _, err := c2.Collect(context.Background(), "expired-cookie", nil, now); !errors.Is(err, domain.ErrSessionExpired) {
		t.Fatalf("expected Collect ErrSessionExpired on kc-form-login page, got: %v", err)
	}
	if _, _, err := c2.Collect(context.Background(), "expired-cookie", []int64{18691}, now); !errors.Is(err, domain.ErrSessionExpired) {
		t.Fatalf("expected Collect(courseIDs) ErrSessionExpired on openid-connect/auth page, got: %v", err)
	}

	// Case 3: Moodle /login/index.php redirect and "Вы не вошли в систему" / logintoken HTML.
	moodleLoginSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/my/":
			http.Redirect(w, r, "/login/index.php", http.StatusFound)
		case "/login/index.php":
			_, _ = w.Write([]byte(`<html><body><div>Вы не вошли в систему</div><form><input type="hidden" name="logintoken" value="abc"></form></body></html>`))
		default:
			_, _ = w.Write([]byte(`<html><body><div>Вы не вошли в систему</div></body></html>`))
		}
	}))
	defer moodleLoginSrv.Close()

	cfg3 := config.Load()
	cfg3.MireaSdoBase = moodleLoginSrv.URL
	c3 := NewCollector(cfg3)

	if _, err := c3.fetchHTML(context.Background(), moodleLoginSrv.URL+"/my/", "expired-cookie"); !errors.Is(err, domain.ErrSessionExpired) {
		t.Fatalf("expected fetchHTML ErrSessionExpired on Moodle /login/index.php redirect, got: %v", err)
	}
	if _, _, err := c3.Collect(context.Background(), "expired-cookie", nil, now); !errors.Is(err, domain.ErrSessionExpired) {
		t.Fatalf("expected Collect ErrSessionExpired on Moodle login page, got: %v", err)
	}
}

func TestParseActivityPageIgnoresAttachmentUploadAndModificationTimestamps(t *testing.T) {
	semStart := time.Date(2026, 9, 1, 0, 0, 0, 0, config.MoscowLoc)
	htmlBody := `<html><body>
		<div data-region="activity-information" class="activity-information">
			<div class="activity-dates">
				<div><strong>Открыто:</strong> четверг, 3 декабря 2026, 12:27</div>
				<div><strong>Срок сдачи:</strong> понедельник, 21 декабря 2026, 23:55</div>
			</div>
		</div>
		<div id="intro" class="box generalbox">
			<p>Задание по контейнеризации.</p>
			<p>Последнее изменение: 30 августа 2026, 17:54</p>
			<div class="activity-attachments">
				<a href="/pluginfile.php/123/task.pdf">task.pdf</a>
				<span class="fileuploadsubmissiontime">4 декабря 2026, 20:56</span>
			</div>
			<div id="filemanager-123" class="filemanager">
				<span>4 декабря 2026, 20:56</span>
			</div>
		</div>
		<table class="generaltable">
			<tr><th>Состояние ответа</th><td>Ни одной попытки</td></tr>
			<tr><th>Последнее изменение</th><td>30 августа 2026, 17:54</td></tr>
		</table>
	</body></html>`

	det := ParseActivityPage(htmlBody, "assign", semStart)
	if det.PageDueAt == nil {
		t.Fatalf("expected PageDueAt 2026-12-21 23:55, got nil")
	}
	gotDue := det.PageDueAt.In(config.MoscowLoc).Format("2006-01-02 15:04")
	if gotDue != "2026-12-21 23:55" {
		t.Fatalf("expected PageDueAt 2026-12-21 23:55, got %s", gotDue)
	}
	if det.OpenAt == nil || det.OpenAt.In(config.MoscowLoc).Format("2006-01-02 15:04") != "2026-12-03 12:27" {
		t.Fatalf("expected OpenAt 2026-12-03 12:27, got %v", det.OpenAt)
	}
	if det.DescriptionDueAt != nil {
		t.Fatalf("expected DescriptionDueAt == nil (must ignore attachment & Last modified timestamps), got %v", det.DescriptionDueAt)
	}
}

func TestParseDescriptionDueDateRequiresExplicitDeadlineCue(t *testing.T) {
	semStart := time.Date(2026, 9, 1, 0, 0, 0, 0, config.MoscowLoc)

	// Bare timestamp inside #intro with no deadline cue must NOT be extracted.
	bareHTML := `<html><body>
		<div id="intro">
			<p>Методические указания обновлены 4 декабря 2026, 20:56</p>
			<p>Версия от 03.12.2026 12:27</p>
			<div class="attachments"><span class="fileuploadsubmissiontime">30 августа 2026, 17:54</span></div>
		</div>
	</body></html>`
	detBare := ParseActivityPage(bareHTML, "assign", semStart)
	if detBare.DescriptionDueAt != nil {
		t.Fatalf("expected nil DescriptionDueAt for bare timestamp without cue, got %v", detBare.DescriptionDueAt)
	}

	// Explicit cue "Сдать до 18.12.2026" inside #intro MUST extract 2026-12-18.
	cuedHTML := `<html><body>
		<div id="intro">
			<p>Последнее изменение: 30 августа 2026, 17:54</p>
			<p>Сдать до 18.12.2026</p>
		</div>
	</body></html>`
	detCued := ParseActivityPage(cuedHTML, "assign", semStart)
	if detCued.DescriptionDueAt == nil {
		t.Fatalf("expected DescriptionDueAt 2026-12-18 for explicit cue, got nil")
	}
	if got := detCued.DescriptionDueAt.In(config.MoscowLoc).Format("2006-01-02"); got != "2026-12-18" {
		t.Fatalf("expected DescriptionDueAt 2026-12-18, got %s", got)
	}
}

func TestInferStrategyDevOpsAndFrameworks(t *testing.T) {
	cases := []struct {
		course string
		title  string
		want   domain.AlignmentStrategy
	}{
		{"Инструменты девопс [I.26-27]", "КР №4: Оркестрация контейнеров", domain.StrategyBufferMinus7D},
		{"Инструменты девопс [I.26-27]", "ПР №3: CI/CD пайплайны", domain.StrategyBufferMinus7D},
		{"DevOps", "КР №3", domain.StrategyBufferMinus7D},
		{"Технологии разработки приложений на базе фреймворков", "КР №1: Основы", domain.StrategyEveryNthPR},
		{"Технологии разработки приложений на базе фреймворков", "КР №2: Компоненты", domain.StrategyEveryNthPR},
		{"Технологии разработки приложений на базе фреймворков", "КР №3: Состояние", domain.StrategyEveryNthPR},
		{"Технологии разработки приложений на базе фреймворков", "КР №4: Архитектура", domain.StrategyEveryNthPR},
	}
	for _, tc := range cases {
		if got := InferStrategy(tc.course, tc.title); got != tc.want {
			t.Errorf("InferStrategy(%q, %q) = %q, want %q", tc.course, tc.title, got, tc.want)
		}
	}
}

func TestParseActivityPageSubmissionAndGradingSeparation(t *testing.T) {
	semStart := time.Date(2026, 9, 1, 0, 0, 0, 0, config.MoscowLoc)

	// Case 1: Submitted for grading + Not graded -> AnswerStatus preserved (not overwritten by GradingStatus!), IsSubmitted == true.
	html1 := `<html><body>
		<div class="submissionstatustable">
			<table class="generaltable">
				<tr><th>Состояние ответа</th><td>Отправлено для оценивания</td></tr>
				<tr><th>Состояние оценивания</th><td>Не оценено</td></tr>
				<tr><th>Последний срок сдачи</th><td>воскресенье, 20 декабря 2026, 23:55</td></tr>
				<tr><th>Последнее изменение</th><td>суббота, 19 декабря 2026, 14:30</td></tr>
			</table>
		</div>
	</body></html>`
	det1 := ParseActivityPage(html1, "assign", semStart)
	if det1.AnswerStatus != "Отправлено для оценивания" {
		t.Fatalf("expected AnswerStatus preserved, got %q", det1.AnswerStatus)
	}
	if det1.GradingStatus != "Не оценено" {
		t.Fatalf("expected GradingStatus 'Не оценено', got %q", det1.GradingStatus)
	}
	if !det1.IsSubmitted {
		t.Fatalf("expected IsSubmitted == true for submitted+ungraded assignment")
	}
	if det1.SubmittedAt == nil || det1.SubmittedAt.In(config.MoscowLoc).Format("2006-01-02 15:04") != "2026-12-19 14:30" {
		t.Fatalf("expected SubmittedAt 2026-12-19 14:30, got %v", det1.SubmittedAt)
	}
	if det1.SubmissionStatus != "Отправлено для оценивания" {
		t.Fatalf("expected SubmissionStatus 'Отправлено для оценивания', got %q", det1.SubmissionStatus)
	}

	// Case 2: No online submission + Graded with positive score 15,00 / 20,00 -> IsSubmitted == true, Points == 15, MaxPoints == 20, SubmittedAt == nil.
	html2 := `<html><body>
		<table class="generaltable">
			<tr><th>Состояние ответа</th><td>Ответы на задание еще не представлены</td></tr>
			<tr><th>Состояние оценивания</th><td>Оценено</td></tr>
			<tr><th>Последнее изменение</th><td>понедельник, 14 декабря 2026, 10:00</td></tr>
			<tr><th>Оценка</th><td>15,00 / 20,00</td></tr>
		</table>
	</body></html>`
	det2 := ParseActivityPage(html2, "assign", semStart)
	if !det2.IsSubmitted {
		t.Fatalf("expected IsSubmitted == true when positively graded (15/20)")
	}
	if det2.Points == nil || *det2.Points != 15 || det2.MaxPoints == nil || *det2.MaxPoints != 20 {
		t.Fatalf("expected Points=15 MaxPoints=20, got pts=%v max=%v", det2.Points, det2.MaxPoints)
	}
	if det2.SubmittedAt != nil {
		t.Fatalf("expected SubmittedAt == nil when AnswerStatus is not submitted and GradedAt is absent, got %v", det2.SubmittedAt)
	}
	if det2.SubmissionStatus != "Оценено" {
		t.Fatalf("expected SubmissionStatus 'Оценено', got %q", det2.SubmissionStatus)
	}

	// Case 3: Graded with 0,00 / 15,00 and no active submission -> IsSubmitted == false!
	html3 := `<html><body>
		<table class="generaltable">
			<tr><th>Состояние ответа</th><td>Ответы на задание еще не представлены</td></tr>
			<tr><th>Состояние оценивания</th><td>Оценено</td></tr>
			<tr><th>Оценка</th><td>0,00 / 15,00</td></tr>
		</table>
	</body></html>`
	det3 := ParseActivityPage(html3, "assign", semStart)
	if det3.IsSubmitted {
		t.Fatalf("expected IsSubmitted == false for graded 0/15 with no active submission")
	}
	if det3.Points == nil || *det3.Points != 0 || det3.MaxPoints == nil || *det3.MaxPoints != 15 {
		t.Fatalf("expected Points=0 MaxPoints=15, got pts=%v max=%v", det3.Points, det3.MaxPoints)
	}
}

func TestParseActivityPageQuizAttemptSummaryAndFinalGrade(t *testing.T) {
	semStart := time.Date(2026, 9, 1, 0, 0, 0, 0, config.MoscowLoc)
	quizHTML := `<html><body>
		<div class="quizinfo">
			<p>Тест закроется: пятница, 18 декабря 2026, 23:55</p>
		</div>
		<table class="generaltable quizattemptsummary">
			<thead>
				<tr>
					<th>Попытка</th>
					<th>Состояние</th>
					<th>Баллы / 5,00</th>
					<th>Оценка / 5,00</th>
					<th>Просмотр</th>
				</tr>
			</thead>
			<tbody>
				<tr>
					<td>1</td>
					<td>Завершено<span class="statedetails">Отправлено четверг, 17 декабря 2026, 15:40</span></td>
					<td>4,50</td>
					<td>4,50 из 5,00</td>
					<td><a href="#">Просмотр</a></td>
				</tr>
			</tbody>
		</table>
		<div id="feedback" class="quizgradefeedback">
			<h3>Итоговая оценка за этот тест: 4,50 из 5,00.</h3>
		</div>
	</body></html>`

	det := ParseActivityPage(quizHTML, "quiz", semStart)
	if !det.IsSubmitted {
		t.Fatalf("expected quiz IsSubmitted == true")
	}
	if det.AnswerStatus != "Завершено" || det.SubmissionStatus != "Завершено" {
		t.Fatalf("expected AnswerStatus/SubmissionStatus 'Завершено', got ans=%q sub=%q", det.AnswerStatus, det.SubmissionStatus)
	}
	if det.SubmittedAt == nil || det.SubmittedAt.In(config.MoscowLoc).Format("2006-01-02 15:04") != "2026-12-17 15:40" {
		t.Fatalf("expected quiz SubmittedAt 2026-12-17 15:40, got %v", det.SubmittedAt)
	}
	if det.Points == nil || *det.Points != 4.5 || det.MaxPoints == nil || *det.MaxPoints != 5 {
		t.Fatalf("expected quiz Points=4.5 MaxPoints=5, got pts=%v max=%v", det.Points, det.MaxPoints)
	}
}

func TestParseCoursePageCompletionBadgeAndGradebook(t *testing.T) {
	semStart := time.Date(2026, 9, 1, 0, 0, 0, 0, config.MoscowLoc)
	courseHTML := `<html><body>
		<div class="page-header-headings"><h1>DevOps</h1></div>
		<ul>
			<li class="activity assign">
				<a href="/mod/assign/view.php?id=1001"><span class="instancename">ПР №1 Задание</span></a>
				<div data-region="completion-info"><span class="badge">Выполнено: получить оценку</span></div>
			</li>
			<li class="activity assign">
				<a href="/mod/assign/view.php?id=1002"><span class="instancename">ПР №2 Задание</span></a>
				<div data-region="completion-info"><span class="badge">Не выполнено: отправить ответ</span></div>
			</li>
			<li class="activity assign">
				<a href="/mod/assign/view.php?id=1003"><span class="instancename">ПР №3 Задание</span></a>
				<div class="completion-info"><button>Отметить как выполненное</button></div>
			</li>
		</ul>
	</body></html>`

	_, items, err := ParseCoursePage(courseHTML, 18590, "https://online-edu.mirea.ru", semStart)
	if err != nil || len(items) != 3 {
		t.Fatalf("ParseCoursePage expected 3 items, got len=%d err=%v", len(items), err)
	}
	if !items[0].IsCompletedBadge {
		t.Fatalf("expected item 1001 IsCompletedBadge == true")
	}
	if items[1].IsCompletedBadge {
		t.Fatalf("expected item 1002 ('Не выполнено') IsCompletedBadge == false")
	}
	if items[2].IsCompletedBadge {
		t.Fatalf("expected item 1003 ('Отметить как выполненное') IsCompletedBadge == false")
	}
}
