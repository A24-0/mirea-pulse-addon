package domain

import (
	"context"
	"time"
)

// Store defines durable persistence across users, sessions, preferences, and deadlines.
type Store interface {
	ListGroupStudents(context.Context, string, bool) ([]User, error)
	ListDemoAccounts(ctx context.Context) ([]DemoAccount, error)
	GetDemoAccount(ctx context.Context, id string) (DemoAccount, error)

	UpsertUser(ctx context.Context, user User) (User, error)
	GetUser(ctx context.Context, userID string) (User, error)

	CreateSession(ctx context.Context, sess Session) error
	GetSession(ctx context.Context, token string) (Session, error)
	DeleteSession(ctx context.Context, token string) error

	GetPreferences(ctx context.Context, userID string, defaultGroup string) (UserPreferences, error)
	UpdatePreferences(ctx context.Context, userID string, defaultGroup string, patch PreferencesPatch) (UserPreferences, error)

	UpsertSdoActivities(ctx context.Context, activities []SdoActivity) error
	ListSdoActivities(ctx context.Context) ([]SdoActivity, error)

	UpsertGroupDeadlines(ctx context.Context, groupID string, deadlines []AlignedDeadline) error
	ListGroupDeadlines(ctx context.Context, groupID string) ([]AlignedDeadline, error)

	GetGroupCacheMeta(ctx context.Context, groupID string) (GroupDeadlineCacheMeta, bool, error)
	UpsertGroupCacheMeta(ctx context.Context, meta GroupDeadlineCacheMeta) error

	UpsertStudentSubmissions(ctx context.Context, userID string, subs []StudentSubmission) error
	ListStudentSubmissions(ctx context.Context, userID string) ([]StudentSubmission, error)
	GetStudentSubmissionSync(ctx context.Context, userID string) (StudentSubmissionSyncMeta, bool, error)
	UpsertStudentSubmissionSync(ctx context.Context, meta StudentSubmissionSyncMeta) error
	AwardSubmissionXP(ctx context.Context, userID string, activities []SdoActivity, amount int, now time.Time) error
	ListSubmissionXP(ctx context.Context, userID string) (map[string]int, error)

	Kind() string
	Close() error
}

// ScheduleProvider resolves MIREA schedules (groups, teachers, auditoriums) and expands lessons.
type ScheduleProvider interface {
	Search(ctx context.Context, query string, target string) ([]ScheduleTarget, string, error)
	ResolveTarget(ctx context.Context, targetQuery string) (ScheduleTarget, error)
	GetSchedule(ctx context.Context, targetQuery string, from, to time.Time) (ScheduleResult, error)
}

// MireaAuthClient validates MIREA SDO sessions or authenticates via SSO/Moodle.
type MireaAuthClient interface {
	LoginWithMoodleSession(ctx context.Context, cookie string) (MireaAuthOutcome, error)
	LoginWithCredentials(ctx context.Context, username, password string) (MireaAuthOutcome, error)
	Submit2FACode(ctx context.Context, challengeID, code string) (MireaAuthOutcome, error)
}

// SdoCollector extracts graded SDO activities (assign & quiz) via 2-phase crawling or fallback fixtures.
type SdoCollector interface {
	Collect(ctx context.Context, moodleSession string, courseIDs []int64, now time.Time) ([]SdoActivity, string, error)
}
