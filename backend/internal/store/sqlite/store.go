package sqlite

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"

	"pulse-backend/internal/domain"
)

var demoAccountsSeed = []domain.DemoAccount{
	{
		ID:          "demo-efbo-13",
		DisplayName: "Студентов Алексей Борисович",
		Email:       "student01@edu.mirea.ru",
		StudentCode: "00Д0001",
		Role:        domain.RoleStudent,
		GroupID:     5024,
		GroupTitle:  "ЭФБО-13-24",
		Description: "Студент бакалавриата (ЭФБО-13-24, 3 курс)",
	},
	{
		ID:          "demo-efbo-17",
		DisplayName: "Иванова Мария Сергеевна",
		Email:       "student02@edu.mirea.ru",
		StudentCode: "00Д0002",
		Role:        domain.RoleStudent,
		GroupID:     5028,
		GroupTitle:  "ЭФБО-17-24",
		Description: "Студентка бакалавриата (ЭФБО-17-24, 3 курс)",
	},
	{
		ID:          "demo-starosta-13",
		DisplayName: "Смирнов Артём Игоревич",
		Email:       "starosta13@edu.mirea.ru",
		StudentCode: "00Д0003",
		Role:        domain.RoleStarosta,
		GroupID:     5024,
		GroupTitle:  "ЭФБО-13-24",
		Description: "Староста группы ЭФБО-13-24",
	},
	{
		ID:          "demo-officer",
		DisplayName: "Петрова Ольга Николаевна",
		Email:       "officer01@mirea.ru",
		StudentCode: "00У0001",
		Role:        domain.RoleOfficer,
		GroupID:     5024,
		GroupTitle:  "ЭФБО-13-24",
		Description: "Сотрудник учебного отдела (УО)",
	},
}

// Store provides zero-CGO SQLite persistence behind domain.Store.
type Store struct {
	db *sql.DB
}

// Open opens or initializes the SQLite database at dbPath (supports ":memory:").
func Open(dbPath string) (*Store, error) {
	dsn := dbPath
	if dsn == "" {
		dsn = "data/pulse.db"
	}
	if dsn != ":memory:" && !strings.HasPrefix(dsn, "file:") {
		if dir := filepath.Dir(dsn); dir != "" && dir != "." {
			if err := os.MkdirAll(dir, 0o755); err != nil {
				return nil, fmt.Errorf("mkdir db dir: %w", err)
			}
		}
	}

	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	db.SetMaxOpenConns(1)

	s := &Store{db: db}
	if err := s.migrate(context.Background()); err != nil {
		_ = db.Close()
		return nil, err
	}
	return s, nil
}

func (s *Store) Kind() string {
	return "sqlite"
}

func (s *Store) Close() error {
	return s.db.Close()
}

func (s *Store) migrate(ctx context.Context) error {
	pragmas := []string{
		`PRAGMA journal_mode=WAL;`,
		`PRAGMA foreign_keys=ON;`,
		`PRAGMA busy_timeout=5000;`,
	}
	for _, p := range pragmas {
		if _, err := s.db.ExecContext(ctx, p); err != nil {
			return fmt.Errorf("sqlite pragma %q: %w", p, err)
		}
	}

	schema := `
CREATE TABLE IF NOT EXISTS submission_xp (
 user_id TEXT NOT NULL REFERENCES users(id),
 sdo_mod_id TEXT NOT NULL,
 course_id INTEGER NOT NULL,
 amount INTEGER NOT NULL CHECK(amount > 0),
 submitted_at TEXT NOT NULL,
 due_at TEXT NOT NULL,
 awarded_at TEXT NOT NULL,
 PRIMARY KEY(user_id, sdo_mod_id)
);
CREATE TABLE IF NOT EXISTS users (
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

CREATE TABLE IF NOT EXISTS sessions (
	token TEXT PRIMARY KEY,
	user_id TEXT NOT NULL,
	moodle_session TEXT NOT NULL DEFAULT '',
	expires_at TEXT NOT NULL,
	created_at TEXT NOT NULL,
	FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_preferences (
	user_id TEXT PRIMARY KEY,
	active_group TEXT NOT NULL,
	saved_schedules_json TEXT NOT NULL DEFAULT '[]',
	calendar_mode TEXT NOT NULL DEFAULT 'schedule_and_deadlines',
	deadline_period TEXT NOT NULL DEFAULT '7d',
	period_days_json TEXT NOT NULL DEFAULT '[1,7,30]',
	updated_at TEXT NOT NULL,
	FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS sdo_activities (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	course_id INTEGER NOT NULL,
	course_name TEXT NOT NULL,
	sdo_mod_id TEXT NOT NULL,
	kind TEXT NOT NULL,
	section TEXT NOT NULL DEFAULT '',
	title TEXT NOT NULL,
	description TEXT NOT NULL DEFAULT '',
	sdo_due_at TEXT,
	open_at TEXT,
	due_source TEXT NOT NULL,
	is_stale_sdo_due INTEGER NOT NULL DEFAULT 0,
	submitted_at TEXT,
	submission_status TEXT NOT NULL DEFAULT '',
	points REAL,
	max_points REAL,
	sdo_url TEXT NOT NULL,
	strategy TEXT NOT NULL DEFAULT 'on_or_before_class',
	updated_at TEXT NOT NULL,
	UNIQUE(course_id, sdo_mod_id)
);

CREATE TABLE IF NOT EXISTS group_deadlines (
	id TEXT NOT NULL,
	group_id TEXT NOT NULL,
	course_id INTEGER NOT NULL,
	sdo_mod_id TEXT NOT NULL,
	kind TEXT NOT NULL,
	title TEXT NOT NULL,
	subject_name TEXT NOT NULL,
	sdo_due_at TEXT,
	effective_due_at TEXT,
	due_source TEXT NOT NULL,
	is_stale_sdo_due INTEGER NOT NULL DEFAULT 0,
	divergence_hint TEXT NOT NULL DEFAULT '',
	matched_lesson_json TEXT,
	status TEXT NOT NULL,
	submitted_at TEXT,
	points REAL,
	sdo_url TEXT NOT NULL,
	strategy TEXT NOT NULL,
	alignment_reason TEXT NOT NULL DEFAULT '',
	updated_at TEXT NOT NULL,
	UNIQUE(group_id, sdo_mod_id)
);

CREATE INDEX IF NOT EXISTS idx_group_deadlines_group ON group_deadlines(group_id, effective_due_at);

CREATE TABLE IF NOT EXISTS group_deadline_cache (
	group_id TEXT PRIMARY KEY,
	source TEXT NOT NULL,
	content_hash TEXT NOT NULL,
	synced_at TEXT NOT NULL,
	expires_at TEXT NOT NULL,
	activities_count INTEGER NOT NULL DEFAULT 0,
	aligned_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS student_submissions (
	user_id TEXT NOT NULL,
	course_id INTEGER NOT NULL DEFAULT 0,
	sdo_mod_id TEXT NOT NULL,
	is_submitted INTEGER NOT NULL DEFAULT 0,
	submitted_at TEXT,
	graded_at TEXT,
	answer_status TEXT NOT NULL DEFAULT '',
	grading_status TEXT NOT NULL DEFAULT '',
	submission_status TEXT NOT NULL DEFAULT '',
	points REAL,
	max_points REAL,
	updated_at TEXT NOT NULL,
	PRIMARY KEY (user_id, sdo_mod_id)
);

CREATE INDEX IF NOT EXISTS idx_student_submissions_user ON student_submissions(user_id);

CREATE TABLE IF NOT EXISTS student_submission_sync (
	user_id TEXT PRIMARY KEY,
	group_id TEXT NOT NULL,
	source TEXT NOT NULL,
	synced_at TEXT NOT NULL,
	expires_at TEXT NOT NULL
);
`
	if _, err := s.db.ExecContext(ctx, schema); err != nil {
		return fmt.Errorf("migrate schema: %w", err)
	}
	if err := s.ensureColumn(ctx, "user_preferences", "period_days_json",
		`ALTER TABLE user_preferences ADD COLUMN period_days_json TEXT NOT NULL DEFAULT '[1,7,30]'`); err != nil {
		return fmt.Errorf("migrate user_preferences.period_days_json: %w", err)
	}
	return nil
}

func (s *Store) ensureColumn(ctx context.Context, table, column, alterSQL string) error {
	rows, err := s.db.QueryContext(ctx, fmt.Sprintf("PRAGMA table_info(%s)", table))
	if err != nil {
		return err
	}
	defer rows.Close()

	var (
		cid       int
		name      string
		colType   string
		notNull   int
		dfltValue sql.NullString
		pk        int
	)
	for rows.Next() {
		if err := rows.Scan(&cid, &name, &colType, &notNull, &dfltValue, &pk); err != nil {
			return err
		}
		if strings.EqualFold(name, column) {
			return nil
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	_, err = s.db.ExecContext(ctx, alterSQL)
	return err
}

func (s *Store) ListDemoAccounts(_ context.Context) ([]domain.DemoAccount, error) {
	out := make([]domain.DemoAccount, len(demoAccountsSeed))
	copy(out, demoAccountsSeed)
	return out, nil
}

func (s *Store) GetDemoAccount(_ context.Context, id string) (domain.DemoAccount, error) {
	for _, acc := range demoAccountsSeed {
		if acc.ID == id {
			return acc, nil
		}
	}
	return domain.DemoAccount{}, domain.ErrNotFound
}

func (s *Store) UpsertUser(ctx context.Context, u domain.User) (domain.User, error) {
	if u.CreatedAt.IsZero() {
		u.CreatedAt = time.Now().UTC()
	}
	sdoInt := 0
	if u.SdoConnected {
		sdoInt = 1
	}
	_, err := s.db.ExecContext(ctx, `
INSERT INTO users (id, display_name, email, student_code, role, group_id, group_title, auth_source, sdo_connected, created_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
	display_name = excluded.display_name,
	email = CASE WHEN excluded.auth_source != 'demo' THEN '' WHEN excluded.email != '' THEN excluded.email ELSE users.email END,
	student_code = CASE WHEN excluded.student_code != '' THEN excluded.student_code ELSE users.student_code END,
	role = excluded.role,
	group_id = CASE WHEN excluded.group_id > 0 THEN excluded.group_id ELSE users.group_id END,
	group_title = CASE WHEN excluded.group_title != '' THEN excluded.group_title ELSE users.group_title END,
	auth_source = excluded.auth_source,
	sdo_connected = excluded.sdo_connected
`, u.ID, u.DisplayName, u.Email, u.StudentCode, string(u.Role), u.GroupID, u.GroupTitle, string(u.AuthSource), sdoInt, u.CreatedAt.UTC().Format(time.RFC3339Nano))
	if err != nil {
		return domain.User{}, fmt.Errorf("upsert user: %w", err)
	}
	return s.GetUser(ctx, u.ID)
}

func (s *Store) GetUser(ctx context.Context, userID string) (domain.User, error) {
	row := s.db.QueryRowContext(ctx, `
SELECT id, display_name, email, student_code, role, group_id, group_title, auth_source, sdo_connected, created_at
FROM users WHERE id = ?
`, userID)
	var u domain.User
	var role, src, createdStr string
	var sdoInt int
	if err := row.Scan(&u.ID, &u.DisplayName, &u.Email, &u.StudentCode, &role, &u.GroupID, &u.GroupTitle, &src, &sdoInt, &createdStr); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return domain.User{}, domain.ErrNotFound
		}
		return domain.User{}, err
	}
	u.Role = domain.UserRole(role)
	u.AuthSource = domain.AuthSource(src)
	u.SdoConnected = sdoInt == 1
	u.CreatedAt, _ = time.Parse(time.RFC3339Nano, createdStr)
	return u, nil
}

func (s *Store) CreateSession(ctx context.Context, sess domain.Session) error {
	if sess.CreatedAt.IsZero() {
		sess.CreatedAt = time.Now().UTC()
	}
	_, err := s.db.ExecContext(ctx, `
INSERT INTO sessions (token, user_id, moodle_session, expires_at, created_at)
VALUES (?, ?, ?, ?, ?)
ON CONFLICT(token) DO UPDATE SET
	user_id = excluded.user_id,
	moodle_session = excluded.moodle_session,
	expires_at = excluded.expires_at
`, sess.Token, sess.UserID, sess.MoodleSession, sess.ExpiresAt.UTC().Format(time.RFC3339Nano), sess.CreatedAt.UTC().Format(time.RFC3339Nano))
	return err
}

func (s *Store) GetSession(ctx context.Context, token string) (domain.Session, error) {
	row := s.db.QueryRowContext(ctx, `
SELECT token, user_id, moodle_session, expires_at, created_at
FROM sessions WHERE token = ?
`, token)
	var sess domain.Session
	var expStr, crStr string
	if err := row.Scan(&sess.Token, &sess.UserID, &sess.MoodleSession, &expStr, &crStr); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return domain.Session{}, domain.ErrUnauthorized
		}
		return domain.Session{}, err
	}
	sess.ExpiresAt, _ = time.Parse(time.RFC3339Nano, expStr)
	sess.CreatedAt, _ = time.Parse(time.RFC3339Nano, crStr)
	if !sess.ExpiresAt.IsZero() && time.Now().UTC().After(sess.ExpiresAt) {
		_ = s.DeleteSession(ctx, token)
		return domain.Session{}, domain.ErrSessionExpired
	}
	return sess, nil
}

func (s *Store) DeleteSession(ctx context.Context, token string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM sessions WHERE token = ?`, token)
	return err
}

func defaultPreferences(userID, defaultGroup string) domain.UserPreferences {
	if defaultGroup == "" {
		defaultGroup = "ЭФБО-13-24"
	}
	return domain.UserPreferences{
		UserID:      userID,
		ActiveGroup: defaultGroup,
		SavedSchedules: []domain.SavedSchedule{
			{
				ID:          fmt.Sprintf("group:%s", defaultGroup),
				TargetType:  1,
				TargetTitle: defaultGroup,
				FullTitle:   defaultGroup,
				Kind:        "group",
				Subtitle:    "Основная учебная группа",
			},
		},
		CalendarMode:   domain.CalendarModeScheduleAndDeadlines,
		DeadlinePeriod: domain.DeadlinePeriod7D,
		PeriodDays:     domain.DefaultPeriodDays(),
		UpdatedAt:      time.Now().UTC(),
	}
}

func normalizePeriodDays(days []int) []int {
	if len(days) != 3 {
		return domain.DefaultPeriodDays()
	}
	seen := make(map[int]struct{}, 3)
	out := make([]int, 3)
	for i, v := range days {
		if v < 1 || v > 365 {
			return domain.DefaultPeriodDays()
		}
		if _, dup := seen[v]; dup {
			return domain.DefaultPeriodDays()
		}
		seen[v] = struct{}{}
		out[i] = v
	}
	return out
}

func (s *Store) GetPreferences(ctx context.Context, userID string, defaultGroup string) (domain.UserPreferences, error) {
	prefs, found, err := s.readPreferencesRow(ctx, userID)
	if err != nil {
		return domain.UserPreferences{}, err
	}
	if found {
		return prefs, nil
	}
	def := defaultPreferences(userID, defaultGroup)
	if err := s.savePreferencesRow(ctx, def); err != nil {
		return domain.UserPreferences{}, err
	}
	return def, nil
}

func (s *Store) UpdatePreferences(ctx context.Context, userID string, defaultGroup string, patch domain.PreferencesPatch) (domain.UserPreferences, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return domain.UserPreferences{}, err
	}
	defer func() { _ = tx.Rollback() }()

	prefs, found, err := s.readPreferencesRowTx(ctx, tx, userID)
	if err != nil {
		return domain.UserPreferences{}, err
	}
	if !found {
		prefs = defaultPreferences(userID, defaultGroup)
	}

	oldDays := normalizePeriodDays(prefs.PeriodDays)
	prefs.PeriodDays = oldDays

	if patch.ActiveGroup != nil {
		if g := strings.TrimSpace(*patch.ActiveGroup); g != "" {
			prefs.ActiveGroup = g
		}
	}
	if patch.SavedSchedules != nil {
		cp := make([]domain.SavedSchedule, len(*patch.SavedSchedules))
		copy(cp, *patch.SavedSchedules)
		prefs.SavedSchedules = cp
	}
	if patch.CalendarMode != nil {
		prefs.CalendarMode = *patch.CalendarMode
	}
	if patch.PeriodDays != nil {
		newDays := make([]int, len(*patch.PeriodDays))
		copy(newDays, *patch.PeriodDays)
		prefs.PeriodDays = newDays

		if patch.DeadlinePeriod == nil && len(newDays) > 0 {
			curDays, _, ok := domain.ParseDeadlinePeriod(string(prefs.DeadlinePeriod))
			stillPresent := false
			if ok {
				for _, d := range newDays {
					if d == curDays {
						stillPresent = true
						break
					}
				}
			}
			if !stillPresent {
				matchedIdx := -1
				if ok {
					for i, d := range oldDays {
						if d == curDays {
							matchedIdx = i
							break
						}
					}
				}
				if matchedIdx >= 0 && matchedIdx < len(newDays) {
					prefs.DeadlinePeriod = domain.PeriodCodeForDays(newDays[matchedIdx])
				} else if len(newDays) > 1 {
					prefs.DeadlinePeriod = domain.PeriodCodeForDays(newDays[1])
				} else {
					prefs.DeadlinePeriod = domain.PeriodCodeForDays(newDays[0])
				}
			}
		}
	}
	if patch.DeadlinePeriod != nil {
		prefs.DeadlinePeriod = *patch.DeadlinePeriod
	}
	prefs.UpdatedAt = time.Now().UTC()

	if err := s.savePreferencesRowTx(ctx, tx, prefs); err != nil {
		return domain.UserPreferences{}, err
	}
	if err := tx.Commit(); err != nil {
		return domain.UserPreferences{}, err
	}
	return prefs, nil
}

func (s *Store) readPreferencesRow(ctx context.Context, userID string) (domain.UserPreferences, bool, error) {
	row := s.db.QueryRowContext(ctx, `
SELECT user_id, active_group, saved_schedules_json, calendar_mode, deadline_period, period_days_json, updated_at
FROM user_preferences WHERE user_id = ?
`, userID)
	return scanPreferences(row)
}

func (s *Store) readPreferencesRowTx(ctx context.Context, tx *sql.Tx, userID string) (domain.UserPreferences, bool, error) {
	row := tx.QueryRowContext(ctx, `
SELECT user_id, active_group, saved_schedules_json, calendar_mode, deadline_period, period_days_json, updated_at
FROM user_preferences WHERE user_id = ?
`, userID)
	return scanPreferences(row)
}

func scanPreferences(row *sql.Row) (domain.UserPreferences, bool, error) {
	var prefs domain.UserPreferences
	var savedJSON, calMode, period, periodDaysJSON, updatedStr string
	err := row.Scan(&prefs.UserID, &prefs.ActiveGroup, &savedJSON, &calMode, &period, &periodDaysJSON, &updatedStr)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return domain.UserPreferences{}, false, nil
		}
		return domain.UserPreferences{}, false, err
	}
	_ = json.Unmarshal([]byte(savedJSON), &prefs.SavedSchedules)
	if prefs.SavedSchedules == nil {
		prefs.SavedSchedules = []domain.SavedSchedule{}
	}
	var parsedDays []int
	if err := json.Unmarshal([]byte(periodDaysJSON), &parsedDays); err == nil {
		prefs.PeriodDays = normalizePeriodDays(parsedDays)
	} else {
		prefs.PeriodDays = domain.DefaultPeriodDays()
	}
	prefs.CalendarMode = domain.CalendarMode(calMode)
	prefs.DeadlinePeriod = domain.DeadlinePeriod(period)
	prefs.UpdatedAt, _ = time.Parse(time.RFC3339Nano, updatedStr)
	return prefs, true, nil
}

func (s *Store) savePreferencesRow(ctx context.Context, prefs domain.UserPreferences) error {
	rawSaved, err := json.Marshal(prefs.SavedSchedules)
	if err != nil {
		return err
	}
	rawPeriodDays, err := json.Marshal(normalizePeriodDays(prefs.PeriodDays))
	if err != nil {
		return err
	}
	_, err = s.db.ExecContext(ctx, `
INSERT INTO user_preferences (user_id, active_group, saved_schedules_json, calendar_mode, deadline_period, period_days_json, updated_at)
VALUES (?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(user_id) DO UPDATE SET
	active_group = excluded.active_group,
	saved_schedules_json = excluded.saved_schedules_json,
	calendar_mode = excluded.calendar_mode,
	deadline_period = excluded.deadline_period,
	period_days_json = excluded.period_days_json,
	updated_at = excluded.updated_at
`, prefs.UserID, prefs.ActiveGroup, string(rawSaved), string(prefs.CalendarMode), string(prefs.DeadlinePeriod), string(rawPeriodDays), prefs.UpdatedAt.UTC().Format(time.RFC3339Nano))
	return err
}

func (s *Store) savePreferencesRowTx(ctx context.Context, tx *sql.Tx, prefs domain.UserPreferences) error {
	rawSaved, err := json.Marshal(prefs.SavedSchedules)
	if err != nil {
		return err
	}
	rawPeriodDays, err := json.Marshal(normalizePeriodDays(prefs.PeriodDays))
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `
INSERT INTO user_preferences (user_id, active_group, saved_schedules_json, calendar_mode, deadline_period, period_days_json, updated_at)
VALUES (?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(user_id) DO UPDATE SET
	active_group = excluded.active_group,
	saved_schedules_json = excluded.saved_schedules_json,
	calendar_mode = excluded.calendar_mode,
	deadline_period = excluded.deadline_period,
	period_days_json = excluded.period_days_json,
	updated_at = excluded.updated_at
`, prefs.UserID, prefs.ActiveGroup, string(rawSaved), string(prefs.CalendarMode), string(prefs.DeadlinePeriod), string(rawPeriodDays), prefs.UpdatedAt.UTC().Format(time.RFC3339Nano))
	return err
}

func (s *Store) UpsertSdoActivities(ctx context.Context, activities []domain.SdoActivity) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	stmt, err := tx.PrepareContext(ctx, `
INSERT INTO sdo_activities (
	course_id, course_name, sdo_mod_id, kind, section, title, description,
	sdo_due_at, open_at, due_source, is_stale_sdo_due, submitted_at, submission_status,
	points, max_points, sdo_url, strategy, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(course_id, sdo_mod_id) DO UPDATE SET
	course_name = excluded.course_name,
	kind = excluded.kind,
	section = excluded.section,
	title = excluded.title,
	description = excluded.description,
	sdo_due_at = excluded.sdo_due_at,
	open_at = excluded.open_at,
	due_source = excluded.due_source,
	is_stale_sdo_due = excluded.is_stale_sdo_due,
	submitted_at = excluded.submitted_at,
	submission_status = excluded.submission_status,
	points = excluded.points,
	max_points = excluded.max_points,
	sdo_url = excluded.sdo_url,
	strategy = excluded.strategy,
	updated_at = excluded.updated_at
`)
	if err != nil {
		return err
	}
	defer stmt.Close()

	for _, act := range activities {
		staleInt := 0
		if act.IsStaleSdoDue {
			staleInt = 1
		}
		_, err := stmt.ExecContext(ctx,
			act.CourseID,
			act.CourseName,
			act.SdoModID,
			act.Kind,
			act.Section,
			act.Title,
			act.Description,
			nullableTime(act.SdoDueAt),
			nullableTime(act.OpenAt),
			string(act.DueSource),
			staleInt,
			nullableTime(act.SubmittedAt),
			act.SubmissionStatus,
			nullableFloat(act.Points),
			nullableFloat(act.MaxPoints),
			act.SdoURL,
			string(act.Strategy),
			act.UpdatedAt.UTC().Format(time.RFC3339Nano),
		)
		if err != nil {
			return err
		}
	}

	return tx.Commit()
}

func (s *Store) ListSdoActivities(ctx context.Context) ([]domain.SdoActivity, error) {
	rows, err := s.db.QueryContext(ctx, `
SELECT course_id, course_name, sdo_mod_id, kind, section, title, description,
       sdo_due_at, open_at, due_source, is_stale_sdo_due, submitted_at, submission_status,
       points, max_points, sdo_url, strategy, updated_at
FROM sdo_activities
ORDER BY course_id, sdo_mod_id
`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []domain.SdoActivity
	for rows.Next() {
		var act domain.SdoActivity
		var dueStr, openStr, subStr, updatedStr sql.NullString
		var pts, maxPts sql.NullFloat64
		var dueSrc, strat string
		var staleInt int
		if err := rows.Scan(
			&act.CourseID, &act.CourseName, &act.SdoModID, &act.Kind, &act.Section, &act.Title, &act.Description,
			&dueStr, &openStr, &dueSrc, &staleInt, &subStr, &act.SubmissionStatus,
			&pts, &maxPts, &act.SdoURL, &strat, &updatedStr,
		); err != nil {
			return nil, err
		}
		act.SdoDueAt = parseNullableTime(dueStr)
		act.OpenAt = parseNullableTime(openStr)
		act.SubmittedAt = parseNullableTime(subStr)
		act.Points = parseNullableFloat(pts)
		act.MaxPoints = parseNullableFloat(maxPts)
		act.DueSource = domain.DueSource(dueSrc)
		act.Strategy = domain.AlignmentStrategy(strat)
		act.IsStaleSdoDue = staleInt == 1
		if updatedStr.Valid {
			act.UpdatedAt, _ = time.Parse(time.RFC3339Nano, updatedStr.String)
		}
		out = append(out, act)
	}
	return out, rows.Err()
}

func (s *Store) UpsertGroupDeadlines(ctx context.Context, groupID string, deadlines []domain.AlignedDeadline) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.ExecContext(ctx, `DELETE FROM group_deadlines WHERE group_id = ?`, groupID); err != nil {
		return err
	}

	stmt, err := tx.PrepareContext(ctx, `
INSERT INTO group_deadlines (
	id, group_id, course_id, sdo_mod_id, kind, title, subject_name,
	sdo_due_at, effective_due_at, due_source, is_stale_sdo_due, divergence_hint,
	matched_lesson_json, status, submitted_at, points, sdo_url, strategy, alignment_reason, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(group_id, sdo_mod_id) DO UPDATE SET
	id = excluded.id,
	course_id = excluded.course_id,
	kind = excluded.kind,
	title = excluded.title,
	subject_name = excluded.subject_name,
	sdo_due_at = excluded.sdo_due_at,
	effective_due_at = excluded.effective_due_at,
	due_source = excluded.due_source,
	is_stale_sdo_due = excluded.is_stale_sdo_due,
	divergence_hint = excluded.divergence_hint,
	matched_lesson_json = excluded.matched_lesson_json,
	status = excluded.status,
	submitted_at = excluded.submitted_at,
	points = excluded.points,
	sdo_url = excluded.sdo_url,
	strategy = excluded.strategy,
	alignment_reason = excluded.alignment_reason,
	updated_at = excluded.updated_at
`)
	if err != nil {
		return err
	}
	defer stmt.Close()

	for _, d := range deadlines {
		staleInt := 0
		if d.IsStaleSdoDue {
			staleInt = 1
		}
		var lessonJSON sql.NullString
		if d.MatchedLesson != nil {
			if raw, err := json.Marshal(d.MatchedLesson); err == nil {
				lessonJSON = sql.NullString{String: string(raw), Valid: true}
			}
		}
		// Strip personal student submission/grade fields before writing to shared group_deadlines
		// so one student's grades/submissions can NEVER leak to classmates in the same group.
		_, err := stmt.ExecContext(ctx,
			d.ID,
			groupID,
			d.CourseID,
			d.SdoModID,
			d.Kind,
			d.Title,
			d.SubjectName,
			nullableTime(d.SdoDueAt),
			nullableTime(d.EffectiveDueAt),
			string(d.DueSource),
			staleInt,
			d.DivergenceHint,
			lessonJSON,
			"upcoming",
			sql.NullString{},
			sql.NullFloat64{},
			d.SdoURL,
			string(d.Strategy),
			d.AlignmentReason,
			d.UpdatedAt.UTC().Format(time.RFC3339Nano),
		)
		if err != nil {
			return err
		}
	}

	return tx.Commit()
}

func (s *Store) ListGroupDeadlines(ctx context.Context, groupID string) ([]domain.AlignedDeadline, error) {
	rows, err := s.db.QueryContext(ctx, `
SELECT id, group_id, course_id, sdo_mod_id, kind, title, subject_name,
       sdo_due_at, effective_due_at, due_source, is_stale_sdo_due, divergence_hint,
       matched_lesson_json, status, submitted_at, points, sdo_url, strategy, alignment_reason, updated_at
FROM group_deadlines
WHERE group_id = ?
ORDER BY effective_due_at ASC, title ASC
`, groupID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []domain.AlignedDeadline
	for rows.Next() {
		var d domain.AlignedDeadline
		var sdoDueStr, effDueStr, lessonJSON, subStr, updatedStr sql.NullString
		var pts sql.NullFloat64
		var dueSrc, strat string
		var staleInt int
		if err := rows.Scan(
			&d.ID, &d.GroupID, &d.CourseID, &d.SdoModID, &d.Kind, &d.Title, &d.SubjectName,
			&sdoDueStr, &effDueStr, &dueSrc, &staleInt, &d.DivergenceHint,
			&lessonJSON, &d.Status, &subStr, &pts, &d.SdoURL, &strat, &d.AlignmentReason, &updatedStr,
		); err != nil {
			return nil, err
		}
		d.SdoDueAt = parseNullableTime(sdoDueStr)
		d.EffectiveDueAt = parseNullableTime(effDueStr)
		d.SubmittedAt = parseNullableTime(subStr)
		d.Points = parseNullableFloat(pts)
		d.DueSource = domain.DueSource(dueSrc)
		d.Strategy = domain.AlignmentStrategy(strat)
		d.IsStaleSdoDue = staleInt == 1
		if lessonJSON.Valid && lessonJSON.String != "" {
			var lesson domain.LessonItem
			if err := json.Unmarshal([]byte(lessonJSON.String), &lesson); err == nil {
				d.MatchedLesson = &lesson
			}
		}
		if updatedStr.Valid {
			d.UpdatedAt, _ = time.Parse(time.RFC3339Nano, updatedStr.String)
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

func (s *Store) GetGroupCacheMeta(ctx context.Context, groupID string) (domain.GroupDeadlineCacheMeta, bool, error) {
	key := strings.TrimSpace(groupID)
	if key == "" {
		return domain.GroupDeadlineCacheMeta{}, false, nil
	}
	row := s.db.QueryRowContext(ctx, `
SELECT group_id, source, content_hash, synced_at, expires_at, activities_count, aligned_count
FROM group_deadline_cache
WHERE group_id = ?
`, key)

	var meta domain.GroupDeadlineCacheMeta
	var syncedStr, expiresStr string
	if err := row.Scan(
		&meta.Group,
		&meta.Source,
		&meta.ContentHash,
		&syncedStr,
		&expiresStr,
		&meta.ActivitiesCount,
		&meta.AlignedCount,
	); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return domain.GroupDeadlineCacheMeta{}, false, nil
		}
		return domain.GroupDeadlineCacheMeta{}, false, err
	}
	meta.SyncedAt, _ = time.Parse(time.RFC3339Nano, syncedStr)
	meta.ExpiresAt, _ = time.Parse(time.RFC3339Nano, expiresStr)
	return meta, true, nil
}

func (s *Store) UpsertGroupCacheMeta(ctx context.Context, meta domain.GroupDeadlineCacheMeta) error {
	key := strings.TrimSpace(meta.Group)
	if key == "" {
		return domain.ErrInvalidInput
	}
	if meta.SyncedAt.IsZero() {
		meta.SyncedAt = time.Now().UTC()
	}
	_, err := s.db.ExecContext(ctx, `
INSERT INTO group_deadline_cache (group_id, source, content_hash, synced_at, expires_at, activities_count, aligned_count)
VALUES (?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(group_id) DO UPDATE SET
	source = excluded.source,
	content_hash = excluded.content_hash,
	synced_at = excluded.synced_at,
	expires_at = excluded.expires_at,
	activities_count = excluded.activities_count,
	aligned_count = excluded.aligned_count
`, key, meta.Source, meta.ContentHash, meta.SyncedAt.UTC().Format(time.RFC3339Nano), meta.ExpiresAt.UTC().Format(time.RFC3339Nano), meta.ActivitiesCount, meta.AlignedCount)
	return err
}

func (s *Store) UpsertStudentSubmissions(ctx context.Context, userID string, subs []domain.StudentSubmission) error {
	uid := strings.TrimSpace(userID)
	if uid == "" {
		return domain.ErrInvalidInput
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.ExecContext(ctx, `DELETE FROM student_submissions WHERE user_id = ?`, uid); err != nil {
		return err
	}

	if len(subs) > 0 {
		stmt, err := tx.PrepareContext(ctx, `
INSERT INTO student_submissions (
	user_id, course_id, sdo_mod_id, is_submitted, submitted_at, graded_at,
	answer_status, grading_status, submission_status, points, max_points, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(user_id, sdo_mod_id) DO UPDATE SET
	course_id = excluded.course_id,
	is_submitted = excluded.is_submitted,
	submitted_at = excluded.submitted_at,
	graded_at = excluded.graded_at,
	answer_status = excluded.answer_status,
	grading_status = excluded.grading_status,
	submission_status = excluded.submission_status,
	points = excluded.points,
	max_points = excluded.max_points,
	updated_at = excluded.updated_at
`)
		if err != nil {
			return err
		}
		defer stmt.Close()

		for _, sub := range subs {
			isSubInt := 0
			if sub.IsSubmitted {
				isSubInt = 1
			}
			upd := sub.UpdatedAt
			if upd.IsZero() {
				upd = time.Now().UTC()
			}
			_, err := stmt.ExecContext(ctx,
				uid,
				sub.CourseID,
				strings.TrimSpace(sub.SdoModID),
				isSubInt,
				nullableTime(sub.SubmittedAt),
				nullableTime(sub.GradedAt),
				sub.AnswerStatus,
				sub.GradingStatus,
				sub.SubmissionStatus,
				nullableFloat(sub.Points),
				nullableFloat(sub.MaxPoints),
				upd.UTC().Format(time.RFC3339Nano),
			)
			if err != nil {
				return err
			}
		}
	}

	return tx.Commit()
}

func (s *Store) ListStudentSubmissions(ctx context.Context, userID string) ([]domain.StudentSubmission, error) {
	uid := strings.TrimSpace(userID)
	if uid == "" {
		return []domain.StudentSubmission{}, nil
	}
	rows, err := s.db.QueryContext(ctx, `
SELECT user_id, course_id, sdo_mod_id, is_submitted, submitted_at, graded_at,
       answer_status, grading_status, submission_status, points, max_points, updated_at
FROM student_submissions
WHERE user_id = ?
ORDER BY course_id ASC, sdo_mod_id ASC
`, uid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]domain.StudentSubmission, 0)
	for rows.Next() {
		var sub domain.StudentSubmission
		var isSubInt int
		var subStr, gradedStr, updatedStr sql.NullString
		var pts, maxPts sql.NullFloat64
		if err := rows.Scan(
			&sub.UserID,
			&sub.CourseID,
			&sub.SdoModID,
			&isSubInt,
			&subStr,
			&gradedStr,
			&sub.AnswerStatus,
			&sub.GradingStatus,
			&sub.SubmissionStatus,
			&pts,
			&maxPts,
			&updatedStr,
		); err != nil {
			return nil, err
		}
		sub.IsSubmitted = isSubInt == 1
		sub.SubmittedAt = parseNullableTime(subStr)
		sub.GradedAt = parseNullableTime(gradedStr)
		sub.Points = parseNullableFloat(pts)
		sub.MaxPoints = parseNullableFloat(maxPts)
		if updatedStr.Valid {
			sub.UpdatedAt, _ = time.Parse(time.RFC3339Nano, updatedStr.String)
		}
		out = append(out, sub)
	}
	return out, rows.Err()
}

func (s *Store) GetStudentSubmissionSync(ctx context.Context, userID string) (domain.StudentSubmissionSyncMeta, bool, error) {
	uid := strings.TrimSpace(userID)
	if uid == "" {
		return domain.StudentSubmissionSyncMeta{}, false, nil
	}
	row := s.db.QueryRowContext(ctx, `
SELECT user_id, group_id, source, synced_at, expires_at
FROM student_submission_sync
WHERE user_id = ?
`, uid)
	var meta domain.StudentSubmissionSyncMeta
	var syncedStr, expiresStr string
	if err := row.Scan(&meta.UserID, &meta.GroupID, &meta.Source, &syncedStr, &expiresStr); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return domain.StudentSubmissionSyncMeta{}, false, nil
		}
		return domain.StudentSubmissionSyncMeta{}, false, err
	}
	meta.SyncedAt, _ = time.Parse(time.RFC3339Nano, syncedStr)
	meta.ExpiresAt, _ = time.Parse(time.RFC3339Nano, expiresStr)
	return meta, true, nil
}

func (s *Store) UpsertStudentSubmissionSync(ctx context.Context, meta domain.StudentSubmissionSyncMeta) error {
	uid := strings.TrimSpace(meta.UserID)
	if uid == "" {
		return domain.ErrInvalidInput
	}
	if meta.SyncedAt.IsZero() {
		meta.SyncedAt = time.Now().UTC()
	}
	_, err := s.db.ExecContext(ctx, `
INSERT INTO student_submission_sync (user_id, group_id, source, synced_at, expires_at)
VALUES (?, ?, ?, ?, ?)
ON CONFLICT(user_id) DO UPDATE SET
	group_id = excluded.group_id,
	source = excluded.source,
	synced_at = excluded.synced_at,
	expires_at = excluded.expires_at
`, uid, strings.TrimSpace(meta.GroupID), meta.Source, meta.SyncedAt.UTC().Format(time.RFC3339Nano), meta.ExpiresAt.UTC().Format(time.RFC3339Nano))
	return err
}

func nullableTime(t *time.Time) sql.NullString {
	if t == nil {
		return sql.NullString{}
	}
	return sql.NullString{String: t.UTC().Format(time.RFC3339Nano), Valid: true}
}

func parseNullableTime(s sql.NullString) *time.Time {
	if !s.Valid || s.String == "" {
		return nil
	}
	if t, err := time.Parse(time.RFC3339Nano, s.String); err == nil {
		return &t
	}
	return nil
}

func nullableFloat(f *float64) sql.NullFloat64 {
	if f == nil {
		return sql.NullFloat64{}
	}
	return sql.NullFloat64{Float64: *f, Valid: true}
}

func parseNullableFloat(f sql.NullFloat64) *float64 {
	if !f.Valid {
		return nil
	}
	v := f.Float64
	return &v
}
