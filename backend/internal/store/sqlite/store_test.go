package sqlite

import (
	"context"
	"database/sql"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"pulse-backend/internal/domain"
)

func TestSQLiteDurablePersistenceAndIdempotentUpserts(t *testing.T) {
	dbFile := filepath.Join(t.TempDir(), "pulse.db")
	st, err := Open(dbFile)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}

	ctx := context.Background()
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC)

	_, err = st.UpsertUser(ctx, domain.User{
		ID:          "demo-efbo-13",
		DisplayName: "Студентов Алексей Борисович",
		Email:       "student01@edu.mirea.ru",
		Role:        domain.RoleStudent,
		GroupTitle:  "ЭФБО-13-24",
		AuthSource:  domain.AuthSourceDemo,
	})
	if err != nil {
		t.Fatalf("UpsertUser: %v", err)
	}

	mode := domain.CalendarModeDeadlinesOnly
	if _, err := st.UpdatePreferences(ctx, "demo-efbo-13", "ЭФБО-13-24", domain.PreferencesPatch{
		CalendarMode: &mode,
	}); err != nil {
		t.Fatalf("UpdatePreferences: %v", err)
	}

	due1 := now.Add(48 * time.Hour)
	due2 := now.Add(72 * time.Hour)
	act := domain.SdoActivity{
		CourseID:   18691,
		CourseName: "ПЭПС",
		SdoModID:   "942942",
		Kind:       "assign",
		Title:      "КР №4",
		SdoDueAt:   &due1,
		DueSource:  domain.DueSourceAssignPage,
		SdoURL:     "https://online-edu.mirea.ru/mod/assign/view.php?id=942942",
		Strategy:   domain.StrategyOnOrBeforeClass,
		UpdatedAt:  now,
	}
	if err := st.UpsertSdoActivities(ctx, []domain.SdoActivity{act}); err != nil {
		t.Fatalf("UpsertSdoActivities 1: %v", err)
	}
	act.SdoDueAt = &due2
	if err := st.UpsertSdoActivities(ctx, []domain.SdoActivity{act}); err != nil {
		t.Fatalf("UpsertSdoActivities 2: %v", err)
	}

	dl := domain.AlignedDeadline{
		ID:             "ЭФБО-13-24:942942",
		GroupID:        "ЭФБО-13-24",
		CourseID:       18691,
		SdoModID:       "942942",
		Kind:           "assign",
		Title:          "КР №4",
		SubjectName:    "ПЭПС",
		SdoDueAt:       &due1,
		EffectiveDueAt: &due1,
		DueSource:      domain.DueSourceAssignPage,
		Status:         "upcoming",
		SdoURL:         act.SdoURL,
		Strategy:       domain.StrategyOnOrBeforeClass,
		UpdatedAt:      now,
	}
	if err := st.UpsertGroupDeadlines(ctx, "ЭФБО-13-24", []domain.AlignedDeadline{dl}); err != nil {
		t.Fatalf("UpsertGroupDeadlines 1: %v", err)
	}
	dl.EffectiveDueAt = &due2
	if err := st.UpsertGroupDeadlines(ctx, "ЭФБО-13-24", []domain.AlignedDeadline{dl}); err != nil {
		t.Fatalf("UpsertGroupDeadlines 2: %v", err)
	}
	_ = st.Close()

	// Reopen DB from disk and verify durable state & idempotency.
	st2, err := Open(dbFile)
	if err != nil {
		t.Fatalf("Reopen: %v", err)
	}
	defer st2.Close()

	prefs, err := st2.GetPreferences(ctx, "demo-efbo-13", "ЭФБО-13-24")
	if err != nil || prefs.CalendarMode != domain.CalendarModeDeadlinesOnly || prefs.DeadlinePeriod != domain.DeadlinePeriod7D {
		t.Fatalf("unexpected persisted preferences: %+v err=%v", prefs, err)
	}
	acts, err := st2.ListSdoActivities(ctx)
	if err != nil || len(acts) != 1 || !acts[0].SdoDueAt.Equal(due2) {
		t.Fatalf("expected 1 idempotent sdo_activity updated to due2, got %+v err=%v", acts, err)
	}
	dls, err := st2.ListGroupDeadlines(ctx, "ЭФБО-13-24")
	if err != nil || len(dls) != 1 || !dls[0].EffectiveDueAt.Equal(due2) {
		t.Fatalf("expected 1 idempotent group_deadline updated to due2, got %+v err=%v", dls, err)
	}
}

func TestGroupDeadlineCacheMetaMissInsertUpdate(t *testing.T) {
	dbFile := filepath.Join(t.TempDir(), "cache_meta.db")
	st, err := Open(dbFile)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}

	ctx := context.Background()
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC)

	// 1. Cache miss.
	if meta, found, err := st.GetGroupCacheMeta(ctx, "ЭФБО-13-24"); err != nil || found {
		t.Fatalf("expected cache miss, got found=%v meta=%+v err=%v", found, meta, err)
	}

	// 2. Insert initial fallback metadata.
	first := domain.GroupDeadlineCacheMeta{
		Group:           "ЭФБО-13-24",
		Source:          "fallback",
		ContentHash:     "aaaa1111",
		SyncedAt:        now,
		ExpiresAt:       now.Add(1 * time.Hour),
		ActivitiesCount: 10,
		AlignedCount:    9,
	}
	if err := st.UpsertGroupCacheMeta(ctx, first); err != nil {
		t.Fatalf("UpsertGroupCacheMeta insert: %v", err)
	}

	got, found, err := st.GetGroupCacheMeta(ctx, "ЭФБО-13-24")
	if err != nil || !found {
		t.Fatalf("expected cache hit after insert, got found=%v err=%v", found, err)
	}
	if got.Group != first.Group || got.Source != "fallback" || got.ContentHash != "aaaa1111" ||
		!got.SyncedAt.Equal(first.SyncedAt) || !got.ExpiresAt.Equal(first.ExpiresAt) ||
		got.ActivitiesCount != 10 || got.AlignedCount != 9 {
		t.Fatalf("unexpected inserted cache meta: %+v", got)
	}

	// 3. Update (upgrade to live).
	updated := domain.GroupDeadlineCacheMeta{
		Group:           "ЭФБО-13-24",
		Source:          "live",
		ContentHash:     "bbbb2222",
		SyncedAt:        now.Add(5 * time.Minute),
		ExpiresAt:       now.Add(65 * time.Minute),
		ActivitiesCount: 12,
		AlignedCount:    12,
	}
	if err := st.UpsertGroupCacheMeta(ctx, updated); err != nil {
		t.Fatalf("UpsertGroupCacheMeta update: %v", err)
	}
	_ = st.Close()

	// 4. Reopen and verify updated values persisted.
	st2, err := Open(dbFile)
	if err != nil {
		t.Fatalf("Reopen: %v", err)
	}
	defer st2.Close()

	got2, found2, err := st2.GetGroupCacheMeta(ctx, "ЭФБО-13-24")
	if err != nil || !found2 {
		t.Fatalf("expected cache hit after reopen, got found=%v err=%v", found2, err)
	}
	if got2.Source != "live" || got2.ContentHash != "bbbb2222" ||
		!got2.SyncedAt.Equal(updated.SyncedAt) || !got2.ExpiresAt.Equal(updated.ExpiresAt) ||
		got2.ActivitiesCount != 12 || got2.AlignedCount != 12 {
		t.Fatalf("unexpected updated cache meta after reopen: %+v", got2)
	}
}

func TestUpsertGroupDeadlinesPrunesStaleFallbackRows(t *testing.T) {
	dbFile := filepath.Join(t.TempDir(), "prune_fallback.db")
	st, err := Open(dbFile)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer st.Close()

	ctx := context.Background()
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC)
	due := now.Add(48 * time.Hour)

	makeDL := func(group, modID, title string) domain.AlignedDeadline {
		return domain.AlignedDeadline{
			ID:             group + ":" + modID,
			GroupID:        group,
			CourseID:       18691,
			SdoModID:       modID,
			Kind:           "assign",
			Title:          title,
			SubjectName:    "Тестовый предмет",
			SdoDueAt:       &due,
			EffectiveDueAt: &due,
			DueSource:      domain.DueSourceAssignPage,
			Status:         "upcoming",
			SdoURL:         "https://online-edu.mirea.ru/mod/assign/view.php?id=" + modID,
			Strategy:       domain.StrategyOnOrBeforeClass,
			UpdatedAt:      now,
		}
	}

	// Seed initial fallback rows (951104, 948210, 964050) for ЭФБО-13-24 and a separate row for ЭФБО-17-24.
	fallbackRows := []domain.AlignedDeadline{
		makeDL("ЭФБО-13-24", "951104", "Этап 3: Защита MVP"),
		makeDL("ЭФБО-13-24", "948210", "Практические работы: Сборка модели"),
		makeDL("ЭФБО-13-24", "964050", "ПР №8: REST API"),
	}
	if err := st.UpsertGroupDeadlines(ctx, "ЭФБО-13-24", fallbackRows); err != nil {
		t.Fatalf("UpsertGroupDeadlines fallback: %v", err)
	}
	if err := st.UpsertGroupDeadlines(ctx, "ЭФБО-17-24", []domain.AlignedDeadline{
		makeDL("ЭФБО-17-24", "951104", "Другая группа"),
	}); err != nil {
		t.Fatalf("UpsertGroupDeadlines other group: %v", err)
	}

	// Upgrade ЭФБО-13-24 to authoritative live rows.
	liveRows := []domain.AlignedDeadline{
		makeDL("ЭФБО-13-24", "942942", "ПЭПС КР №4"),
		makeDL("ЭФБО-13-24", "942578", "DevOps КР №4"),
	}
	if err := st.UpsertGroupDeadlines(ctx, "ЭФБО-13-24", liveRows); err != nil {
		t.Fatalf("UpsertGroupDeadlines live: %v", err)
	}

	got13, err := st.ListGroupDeadlines(ctx, "ЭФБО-13-24")
	if err != nil {
		t.Fatalf("ListGroupDeadlines ЭФБО-13-24: %v", err)
	}
	if len(got13) != 2 {
		t.Fatalf("expected exactly 2 live rows after pruning fallback rows, got %d: %+v", len(got13), got13)
	}
	for _, d := range got13 {
		if d.SdoModID == "951104" || d.SdoModID == "948210" || d.SdoModID == "964050" {
			t.Fatalf("leftover fallback row %s was not pruned", d.SdoModID)
		}
	}

	// Verify ЭФБО-17-24 was untouched.
	got17, err := st.ListGroupDeadlines(ctx, "ЭФБО-17-24")
	if err != nil || len(got17) != 1 || got17[0].SdoModID != "951104" {
		t.Fatalf("expected ЭФБО-17-24 to remain untouched, got %+v err=%v", got17, err)
	}
}

func TestStudentSubmissionsLedgerAndGroupDeadlineStripping(t *testing.T) {
	dbFile := filepath.Join(t.TempDir(), "student_subs.db")
	st, err := Open(dbFile)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer st.Close()

	ctx := context.Background()
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC)
	subAt := now.Add(-2 * time.Hour)
	pts := 18.5
	maxPts := 20.0

	// 1. UpsertGroupDeadlines must strip personal fields so group_deadlines never stores them.
	dl := domain.AlignedDeadline{
		ID:               "ЭФБО-13-24:942942",
		GroupID:          "ЭФБО-13-24",
		CourseID:         18691,
		SdoModID:         "942942",
		Kind:             "assign",
		Title:            "КР №4",
		SubjectName:      "ПЭПС",
		EffectiveDueAt:   &now,
		DueSource:        domain.DueSourceAssignPage,
		Status:           "submitted",
		IsSubmitted:      true,
		SubmittedAt:      &subAt,
		SubmissionStatus: "Отправлено · Оценено",
		Points:           &pts,
		MaxPoints:        &maxPts,
		SdoURL:           "https://online-edu.mirea.ru/mod/assign/view.php?id=942942",
		Strategy:         domain.StrategyOnOrBeforeClass,
		UpdatedAt:        now,
	}
	if err := st.UpsertGroupDeadlines(ctx, "ЭФБО-13-24", []domain.AlignedDeadline{dl}); err != nil {
		t.Fatalf("UpsertGroupDeadlines: %v", err)
	}
	dls, err := st.ListGroupDeadlines(ctx, "ЭФБО-13-24")
	if err != nil || len(dls) != 1 {
		t.Fatalf("ListGroupDeadlines: %v len=%d", err, len(dls))
	}
	if dls[0].Status != "upcoming" || dls[0].SubmittedAt != nil || dls[0].Points != nil || dls[0].IsSubmitted {
		t.Fatalf("expected personal fields stripped from group_deadlines, got %+v", dls[0])
	}

	// 2. Per-student ledger upsert, replace, and sync meta.
	if err := st.UpsertStudentSubmissions(ctx, "user-A", []domain.StudentSubmission{
		{
			UserID:           "user-A",
			CourseID:         18691,
			SdoModID:         "942942",
			IsSubmitted:      true,
			SubmittedAt:      &subAt,
			AnswerStatus:     "Отправлено для оценивания",
			GradingStatus:    "Оценено",
			SubmissionStatus: "Отправлено · Оценено",
			Points:           &pts,
			MaxPoints:        &maxPts,
			UpdatedAt:        now,
		},
	}); err != nil {
		t.Fatalf("UpsertStudentSubmissions user-A: %v", err)
	}

	if err := st.UpsertStudentSubmissionSync(ctx, domain.StudentSubmissionSyncMeta{
		UserID:    "user-A",
		GroupID:   "ЭФБО-13-24",
		Source:    "live",
		SyncedAt:  now,
		ExpiresAt: now.Add(30 * time.Minute),
	}); err != nil {
		t.Fatalf("UpsertStudentSubmissionSync: %v", err)
	}

	gotA, err := st.ListStudentSubmissions(ctx, "user-A")
	if err != nil || len(gotA) != 1 || !gotA[0].IsSubmitted || gotA[0].Points == nil || *gotA[0].Points != 18.5 {
		t.Fatalf("unexpected user-A submissions: %+v err=%v", gotA, err)
	}
	gotB, err := st.ListStudentSubmissions(ctx, "user-B")
	if err != nil || len(gotB) != 0 {
		t.Fatalf("expected 0 submissions for user-B, got %+v err=%v", gotB, err)
	}
	meta, found, err := st.GetStudentSubmissionSync(ctx, "user-A")
	if err != nil || !found || meta.Source != "live" || meta.GroupID != "ЭФБО-13-24" {
		t.Fatalf("unexpected sync meta: %+v found=%v err=%v", meta, found, err)
	}
}

func TestUserPreferencesPeriodDaysMigrationFromLegacySchema(t *testing.T) {
	dbFile := filepath.Join(t.TempDir(), "legacy_pulse.db")

	// 1. Create a legacy SQLite DB with user_preferences WITHOUT period_days_json.
	rawDB, err := sql.Open("sqlite", dbFile)
	if err != nil {
		t.Fatalf("open raw sqlite: %v", err)
	}
	legacySchema := `
CREATE TABLE users (
	id TEXT PRIMARY KEY,
	display_name TEXT NOT NULL,
	email TEXT NOT NULL DEFAULT '',
	student_code TEXT NOT NULL DEFAULT '',
	role TEXT NOT NULL DEFAULT 'student',
	group_id INTEGER NOT NULL DEFAULT 0,
	group_title TEXT NOT NULL DEFAULT '',
	auth_source TEXT NOT NULL DEFAULT 'demo',
	sdo_connected INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL
);
CREATE TABLE user_preferences (
	user_id TEXT PRIMARY KEY,
	active_group TEXT NOT NULL,
	saved_schedules_json TEXT NOT NULL DEFAULT '[]',
	calendar_mode TEXT NOT NULL DEFAULT 'schedule_and_deadlines',
	deadline_period TEXT NOT NULL DEFAULT '7d',
	updated_at TEXT NOT NULL,
	FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
INSERT INTO users (id, display_name, email, role, group_title, auth_source, created_at)
VALUES ('legacy-user', 'Тестовый Пользователь', 'legacy@edu.mirea.ru', 'student', 'ЭФБО-13-24', 'demo', '2026-12-01T00:00:00Z');
INSERT INTO user_preferences (user_id, active_group, saved_schedules_json, calendar_mode, deadline_period, updated_at)
VALUES ('legacy-user', 'ЭФБО-13-24', '[]', 'deadlines_only', '7d', '2026-12-01T00:00:00Z');
`
	if _, err := rawDB.Exec(legacySchema); err != nil {
		_ = rawDB.Close()
		t.Fatalf("seed legacy schema: %v", err)
	}
	if err := rawDB.Close(); err != nil {
		t.Fatalf("close raw sqlite: %v", err)
	}

	// 2. Open via sqlite.Open -> seamless ALTER TABLE migration.
	st, err := Open(dbFile)
	if err != nil {
		t.Fatalf("Open legacy db: %v", err)
	}
	ctx := context.Background()

	prefs, err := st.GetPreferences(ctx, "legacy-user", "ЭФБО-13-24")
	if err != nil {
		_ = st.Close()
		t.Fatalf("GetPreferences after migration: %v", err)
	}
	wantDefault := []int{1, 7, 30}
	if !reflect.DeepEqual(prefs.PeriodDays, wantDefault) {
		_ = st.Close()
		t.Fatalf("expected default PeriodDays %v, got %v", wantDefault, prefs.PeriodDays)
	}
	if prefs.CalendarMode != domain.CalendarModeDeadlinesOnly || prefs.DeadlinePeriod != domain.DeadlinePeriod7D {
		_ = st.Close()
		t.Fatalf("legacy row fields lost during migration: %+v", prefs)
	}

	// 3. UpdatePreferences to [1, 4, 10] and verify persistence across reopen.
	customDays := []int{1, 4, 10}
	updated, err := st.UpdatePreferences(ctx, "legacy-user", "ЭФБО-13-24", domain.PreferencesPatch{
		PeriodDays: &customDays,
	})
	if err != nil {
		_ = st.Close()
		t.Fatalf("UpdatePreferences: %v", err)
	}
	if !reflect.DeepEqual(updated.PeriodDays, customDays) || updated.DeadlinePeriod != domain.DeadlinePeriod("4d") {
		_ = st.Close()
		t.Fatalf("expected PeriodDays=%v and snapped DeadlinePeriod=4d, got %+v", customDays, updated)
	}
	_ = st.Close()

	st2, err := Open(dbFile)
	if err != nil {
		t.Fatalf("Reopen migrated db: %v", err)
	}
	defer st2.Close()

	reloaded, err := st2.GetPreferences(ctx, "legacy-user", "ЭФБО-13-24")
	if err != nil {
		t.Fatalf("GetPreferences after reopen: %v", err)
	}
	if !reflect.DeepEqual(reloaded.PeriodDays, customDays) ||
		reloaded.DeadlinePeriod != domain.DeadlinePeriod("4d") ||
		reloaded.CalendarMode != domain.CalendarModeDeadlinesOnly {
		t.Fatalf("unexpected persisted preferences after reopen: %+v", reloaded)
	}
}
