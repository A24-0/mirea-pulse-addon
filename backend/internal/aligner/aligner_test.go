package aligner

import (
	"testing"
	"time"

	"pulse-backend/internal/client/schedule"
	"pulse-backend/internal/client/sdo"
	"pulse-backend/internal/config"
	"pulse-backend/internal/domain"
)

func TestFuzzySubjectMatcherAvoidsCrossMatch(t *testing.T) {
	if !MatchSubject("Программирование корпоративных систем_Зачет (часть 1/2)", "Программирование корпоративных систем") {
		t.Fatalf("expected ПКС course to match ПКС lesson")
	}
	if MatchSubject("Программирование корпоративных систем_Зачет", "Программирование электронных приборов и систем") {
		t.Fatalf("ПКС must NEVER match ПЭПС despite shared stop-words")
	}
	if !MatchSubject("ПЭПС", "Программирование электронных приборов и систем") {
		t.Fatalf("expected ПЭПС alias match")
	}
	if !MatchSubject("Инструменты девопс [I.26-27]", "Инструменты девопс") {
		t.Fatalf("expected DevOps suffix stripping match")
	}
	if !MatchSubject("3D", "Трехмерное моделирование индустриальных объектов (2 п/г)") {
		t.Fatalf("expected 3D alias match")
	}
	if MatchSubject("Дискретная математика", "Высшая математика") {
		t.Fatalf("Дискретная математика must NOT match Высшая математика")
	}
	if MatchSubject("Веб-дизайн", "Компьютерный дизайн") {
		t.Fatalf("Веб-дизайн must NOT match Компьютерный дизайн")
	}
	if !MatchSubject("Разработка баз данных_Экзамен [I.26-27]", "Разработка баз данных") {
		t.Fatalf("expected Разработка баз данных_Экзамен [I.26-27] to match Разработка баз данных")
	}
}

func TestMultiGroupAlignmentCatchUpAndStaleEveryNthPR(t *testing.T) {
	cfg := config.Load()
	cfg.MireaScheduleBase = "http://127.0.0.1:1" // Force deterministic offline fallback iCal
	cfg.MireaScheduleFallback = ""
	schedClient := schedule.NewClient(cfg)

	semStart := time.Date(2026, 9, 1, 0, 0, 0, 0, config.MoscowLoc)
	semEnd := time.Date(2026, 12, 31, 23, 59, 59, 0, config.MoscowLoc)

	sched13, err := schedClient.GetSchedule(t.Context(), "ЭФБО-13-24", semStart, semEnd)
	if err != nil {
		t.Fatalf("GetSchedule ЭФБО-13-24: %v", err)
	}
	sched17, err := schedClient.GetSchedule(t.Context(), "ЭФБО-17-24", semStart, semEnd)
	if err != nil {
		t.Fatalf("GetSchedule ЭФБО-17-24: %v", err)
	}

	now := time.Date(2026, 12, 14, 12, 0, 0, 0, config.MoscowLoc)
	acts := sdo.FallbackSdoActivities(cfg.MireaSdoBase, now)

	aligned13 := AlignGroupDeadlines("ЭФБО-13-24", acts, sched13.Lessons, now)
	aligned17 := AlignGroupDeadlines("ЭФБО-17-24", acts, sched17.Lessons, now)

	findMod := func(list []domain.AlignedDeadline, modID string) domain.AlignedDeadline {
		for _, d := range list {
			if d.SdoModID == modID {
				return d
			}
		}
		t.Fatalf("missing mod %s", modID)
		return domain.AlignedDeadline{}
	}

	// Case 1: ПЭПС КР №4 (SDO Sunday 20.12) -> ЭФБО-13-24 Saturday 19.12 vs ЭФБО-17-24 Thursday 17.12!
	peps13 := findMod(aligned13, "demo-942942")
	peps17 := findMod(aligned17, "demo-942942")

	if peps13.EffectiveDueAt == nil || peps13.EffectiveDueAt.In(config.MoscowLoc).Format("2006-01-02") != "2026-12-19" {
		t.Fatalf("ЭФБО-13-24 ПЭПС expected 2026-12-19, got %v", peps13.EffectiveDueAt)
	}
	if peps13.DivergenceHint != "в СДО срок 20.12 — сдаём раньше на паре 19.12" {
		t.Fatalf("unexpected divergence hint for 13-24: %q", peps13.DivergenceHint)
	}

	if peps17.EffectiveDueAt == nil || peps17.EffectiveDueAt.In(config.MoscowLoc).Format("2006-01-02") != "2026-12-17" {
		t.Fatalf("ЭФБО-17-24 ПЭПС expected 2026-12-17, got %v", peps17.EffectiveDueAt)
	}
	if peps17.DivergenceHint != "в СДО срок 20.12 — сдаём раньше на паре 17.12" {
		t.Fatalf("unexpected divergence hint for 17-24: %q", peps17.DivergenceHint)
	}

	// Case 2: Фреймворки КР №4 (stale 01.09.2026) -> 16th PR on 2026-12-19 via every_nth_pr.
	fw13 := findMod(aligned13, "demo-964076")
	if !fw13.IsStaleSdoDue || fw13.EffectiveDueAt == nil || fw13.EffectiveDueAt.In(config.MoscowLoc).Format("2006-01-02") != "2026-12-19" {
		t.Fatalf("expected stale Фреймворки КР №4 -> 2026-12-19, got eff=%v stale=%v", fw13.EffectiveDueAt, fw13.IsStaleSdoDue)
	}
	if fw13.DivergenceHint != "" {
		t.Fatalf("stale SDO due should not emit early SDO hint, got %q", fw13.DivergenceHint)
	}

	// Case 3: Catch-up rule when pre-due class passed while SDO is still open.
	// Suppose today is Dec 18 (Friday), SDO due is Dec 20 (Sunday), and group has PR on Dec 16 (passed) and Dec 23 (after close) vs Dec 19 (still in [18, 20]).
	sdoDue20 := time.Date(2026, 12, 20, 23, 55, 0, 0, config.MoscowLoc)
	catchupAct := domain.SdoActivity{
		CourseID:   18590,
		CourseName: "Инструменты девопс",
		SdoModID:   "catchup-1",
		Kind:       "assign",
		Title:      "Добор практики",
		SdoDueAt:   &sdoDue20,
		DueSource:  domain.DueSourceAssignPage,
		Strategy:   domain.StrategyOnOrBeforeClass,
	}
	// If group only has class on Dec 16 (< today Dec 18), catch-up falls back to SDO close Dec 20!
	dec18 := time.Date(2026, 12, 18, 12, 0, 0, 0, config.MoscowLoc)
	resNoUpcoming := AlignGroupDeadlines("ЭФБО-13-24", []domain.SdoActivity{catchupAct}, sched13.Lessons, dec18)
	if len(resNoUpcoming) != 1 || resNoUpcoming[0].AlignmentReason != "catchup_sdo_window" || resNoUpcoming[0].EffectiveDueAt.In(config.MoscowLoc).Format("2006-01-02") != "2026-12-20" {
		t.Fatalf("expected catchup_sdo_window -> 2026-12-20, got %+v", resNoUpcoming)
	}

	// Case 4: buffer_minus_7d catch-up rule when buffered class (<= Dec 13 -> Dec 9) passed
	// while SDO (Dec 20) is still open and an upcoming class exists on Dec 19 in [Dec 18, Dec 20].
	bufferAct := catchupAct
	bufferAct.SdoModID = "catchup-buf-1"
	bufferAct.Strategy = domain.StrategyBufferMinus7D
	extraLessons := append(sched13.Lessons, domain.LessonItem{
		ID:         "extra-dec19",
		DateISO:    "2026-12-19",
		PairNumber: 1,
		Type:       domain.LessonTypePR,
		TimeStart:  "09:00",
		TimeEnd:    "10:30",
		StartAt:    time.Date(2026, 12, 19, 9, 0, 0, 0, config.MoscowLoc),
		EndAt:      time.Date(2026, 12, 19, 10, 30, 0, 0, config.MoscowLoc),
		Subject:    "Инструменты девопс",
		GroupName:  "ЭФБО-13-24",
	})
	resCatchupClass := AlignGroupDeadlines("ЭФБО-13-24", []domain.SdoActivity{bufferAct}, extraLessons, dec18)
	if resCatchupClass[0].AlignmentReason != "catchup_next_class" || resCatchupClass[0].EffectiveDueAt.In(config.MoscowLoc).Format("2006-01-02") != "2026-12-19" {
		t.Fatalf("expected catchup_next_class -> 2026-12-19, got %+v", resCatchupClass[0])
	}
}

func TestAlignerUndatedArchivedStaleAndCourseStrategies(t *testing.T) {
	cfg := config.Load()
	cfg.MireaScheduleBase = "http://127.0.0.1:1"
	cfg.MireaScheduleFallback = ""
	schedClient := schedule.NewClient(cfg)

	semStart := time.Date(2026, 9, 1, 0, 0, 0, 0, config.MoscowLoc)
	semEnd := time.Date(2026, 12, 31, 23, 59, 59, 0, config.MoscowLoc)
	sched13, err := schedClient.GetSchedule(t.Context(), "ЭФБО-13-24", semStart, semEnd)
	if err != nil {
		t.Fatalf("GetSchedule ЭФБО-13-24: %v", err)
	}

	ts := func(y int, m time.Month, d, hh, mm int) *time.Time {
		v := time.Date(y, m, d, hh, mm, 0, 0, config.MoscowLoc)
		return &v
	}

	// 1. Undated quiz -> EffectiveDueAt == nil, AlignmentReason == "undated_sdo"
	// 2. Archived previous-year quiz (2024-12-25) -> EffectiveDueAt == nil, IsStaleSdoDue == true, AlignmentReason == "archived_stale_sdo"
	// 3. DevOps КР №4 (SDO 2026-12-21, StrategyBufferMinus7D) with Wed PRs (2026-12-09, 2026-12-16) -> 2026-12-09
	// 4. Фреймворки КР №4 (stale 2026-09-01, StrategyEveryNthPR) with 16 PRs -> 16th PR (2026-12-19)
	// 5. ПКС КР №4 (SDO 2026-12-21, Wed PR 2026-12-16) -> 2026-12-16
	// 6. Stale current-semester КР №2 (not every_nth_pr) -> 2nd quarter checkpoint (not dumped onto tomorrow's class)
	acts := []domain.SdoActivity{
		{
			CourseID:   18688,
			CourseName: "Программирование корпоративных систем_Зачет",
			SdoModID:   "undated-quiz-1",
			Kind:       "quiz",
			Title:      "Тест без даты",
			SdoDueAt:   nil,
			DueSource:  domain.DueSourceScheduleRule,
			Strategy:   domain.StrategyOnOrBeforeClass,
		},
		{
			CourseID:   18688,
			CourseName: "Программирование корпоративных систем_Зачет",
			SdoModID:   "archived-quiz-2024",
			Kind:       "quiz",
			Title:      "Архивный тест 2024",
			SdoDueAt:   ts(2024, time.December, 25, 23, 55),
			DueSource:  domain.DueSourceQuizPage,
			Strategy:   domain.StrategyOnOrBeforeClass,
		},
		{
			CourseID:   18590,
			CourseName: "Инструменты девопс [I.26-27]",
			SdoModID:   "devops-kr4",
			Kind:       "assign",
			Title:      "КР №4: Оркестрация контейнеров",
			SdoDueAt:   ts(2026, time.December, 21, 23, 55),
			DueSource:  domain.DueSourceAssignPage,
			Strategy:   domain.StrategyBufferMinus7D,
		},
		{
			CourseID:      18739,
			CourseName:    "Технологии разработки приложений на базе фреймворков",
			SdoModID:      "fw-kr4",
			Kind:          "assign",
			Title:         "КР №4: Архитектура веб-приложений",
			SdoDueAt:      ts(2026, time.September, 1, 23, 55),
			DueSource:     domain.DueSourceScheduleRule,
			IsStaleSdoDue: true,
			Strategy:      domain.StrategyEveryNthPR,
		},
		{
			CourseID:   18688,
			CourseName: "Программирование корпоративных систем_Зачет",
			SdoModID:   "pks-kr4",
			Kind:       "assign",
			Title:      "КР №4: Распределённые транзакции",
			SdoDueAt:   ts(2026, time.December, 21, 23, 55),
			DueSource:  domain.DueSourceAssignPage,
			Strategy:   domain.StrategyOnOrBeforeClass,
		},
		{
			CourseID:      18688,
			CourseName:    "Программирование корпоративных систем_Зачет",
			SdoModID:      "pks-stale-kr2",
			Kind:          "assign",
			Title:         "КР №2: Сервисный слой",
			SdoDueAt:      ts(2026, time.August, 30, 23, 55),
			DueSource:     domain.DueSourceScheduleRule,
			IsStaleSdoDue: true,
			Strategy:      domain.StrategyOnOrBeforeClass,
		},
	}

	// Use 2026-12-07 so DevOps КР №4's buffered class (2026-12-09) has not yet passed.
	nowDec07 := time.Date(2026, 12, 7, 12, 0, 0, 0, config.MoscowLoc)
	aligned := AlignGroupDeadlines("ЭФБО-13-24", acts, sched13.Lessons, nowDec07)

	byMod := make(map[string]domain.AlignedDeadline, len(aligned))
	for _, d := range aligned {
		byMod[d.SdoModID] = d
	}

	// 1. Undated quiz
	uq := byMod["undated-quiz-1"]
	if uq.EffectiveDueAt != nil || uq.AlignmentReason != "undated_sdo" {
		t.Fatalf("undated quiz: expected EffectiveDueAt=nil reason=undated_sdo, got eff=%v reason=%q", uq.EffectiveDueAt, uq.AlignmentReason)
	}

	// 2. Archived 2024 quiz
	aq := byMod["archived-quiz-2024"]
	if aq.EffectiveDueAt != nil || !aq.IsStaleSdoDue || aq.AlignmentReason != "archived_stale_sdo" {
		t.Fatalf("archived quiz: expected EffectiveDueAt=nil stale=true reason=archived_stale_sdo, got eff=%v stale=%v reason=%q", aq.EffectiveDueAt, aq.IsStaleSdoDue, aq.AlignmentReason)
	}

	// 3. DevOps КР №4 -> 2026-12-09 (buffer_minus_7d)
	dv := byMod["devops-kr4"]
	if dv.EffectiveDueAt == nil || dv.EffectiveDueAt.In(config.MoscowLoc).Format("2006-01-02") != "2026-12-09" || dv.AlignmentReason != "buffer_minus_7d" {
		t.Fatalf("DevOps КР №4: expected 2026-12-09 (buffer_minus_7d), got eff=%v reason=%q", dv.EffectiveDueAt, dv.AlignmentReason)
	}

	// 4. Фреймворки КР №4 -> 16th PR (2026-12-19)
	fw := byMod["fw-kr4"]
	if fw.EffectiveDueAt == nil || fw.EffectiveDueAt.In(config.MoscowLoc).Format("2006-01-02") != "2026-12-19" || fw.AlignmentReason != "every_nth_pr" {
		t.Fatalf("Фреймворки КР №4: expected 2026-12-19 (every_nth_pr), got eff=%v reason=%q", fw.EffectiveDueAt, fw.AlignmentReason)
	}

	// 5. ПКС КР №4 -> Wed PR 2026-12-16
	pks := byMod["pks-kr4"]
	if pks.EffectiveDueAt == nil || pks.EffectiveDueAt.In(config.MoscowLoc).Format("2006-01-02") != "2026-12-16" {
		t.Fatalf("ПКС КР №4: expected 2026-12-16, got eff=%v reason=%q", pks.EffectiveDueAt, pks.AlignmentReason)
	}

	// 6. Stale current-semester ПКС КР №2 -> 2nd quarter checkpoint (Oct/Nov, NOT tomorrow Dec 8/9/16)
	kr2 := byMod["pks-stale-kr2"]
	if kr2.EffectiveDueAt == nil || kr2.AlignmentReason != "stale_kr_quarter_checkpoint" {
		t.Fatalf("stale ПКС КР №2: expected stale_kr_quarter_checkpoint, got eff=%v reason=%q", kr2.EffectiveDueAt, kr2.AlignmentReason)
	}
	kr2Month := kr2.EffectiveDueAt.In(config.MoscowLoc).Month()
	if kr2Month != time.October && kr2Month != time.November {
		t.Fatalf("stale ПКС КР №2: expected Oct/Nov quarter checkpoint (not Dec), got %s", kr2.EffectiveDueAt.In(config.MoscowLoc).Format("2006-01-02"))
	}
}
