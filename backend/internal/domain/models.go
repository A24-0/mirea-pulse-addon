package domain

import (
	"fmt"
	"strconv"
	"strings"
	"time"
)

// UserRole represents access roles in the system.
type UserRole string

const (
	RoleStudent  UserRole = "student"
	RoleStarosta UserRole = "starosta"
	RoleOfficer  UserRole = "officer"
)

// AuthSource identifies how a user authenticated.
type AuthSource string

const (
	AuthSourceDemo       AuthSource = "demo"
	AuthSourceMirea      AuthSource = "mirea"
	AuthSourceSdoSession AuthSource = "sdo_session"
)

// CalendarMode controls whether class lessons are shown alongside deadlines.
type CalendarMode string

const (
	CalendarModeScheduleAndDeadlines CalendarMode = "schedule_and_deadlines"
	CalendarModeDeadlinesOnly        CalendarMode = "deadlines_only"
)

// DeadlinePeriod defines the active deadline filter window inclusive of today.
type DeadlinePeriod string

const (
	DeadlinePeriodToday DeadlinePeriod = "today"
	DeadlinePeriod7D    DeadlinePeriod = "7d"
	DeadlinePeriod30D   DeadlinePeriod = "30d"
)

// DefaultPeriodDays returns the default 3-slot deadline period presets in days.
func DefaultPeriodDays() []int {
	return []int{1, 7, 30}
}

// ParseDeadlinePeriod parses a deadline period token ("today", "all", or "<N>d" with 1 <= N <= 365).
func ParseDeadlinePeriod(raw string) (days int, isAll bool, ok bool) {
	s := strings.ToLower(strings.TrimSpace(raw))
	switch s {
	case "today":
		return 1, false, true
	case "all":
		return 0, true, true
	}
	if len(s) < 2 || !strings.HasSuffix(s, "d") {
		return 0, false, false
	}
	numStr := s[:len(s)-1]
	for i := 0; i < len(numStr); i++ {
		if numStr[i] < '0' || numStr[i] > '9' {
			return 0, false, false
		}
	}
	n, err := strconv.Atoi(numStr)
	if err != nil || n < 1 || n > 365 {
		return 0, false, false
	}
	return n, false, true
}

// PeriodCodeForDays returns the canonical DeadlinePeriod code for a positive number of days.
func PeriodCodeForDays(days int) DeadlinePeriod {
	if days == 1 {
		return DeadlinePeriodToday
	}
	return DeadlinePeriod(fmt.Sprintf("%dd", days))
}

// LessonType represents MIREA lesson classifications.
type LessonType string

const (
	LessonTypePR  LessonType = "ПР"
	LessonTypeLK  LessonType = "ЛК"
	LessonTypeLAB LessonType = "ЛАБ"
	LessonTypeDOP LessonType = "ДОП"
	LessonTypeZAC LessonType = "ЗАЧ"
)

// DueSource indicates where the official SDO due timestamp originated in priority order.
type DueSource string

const (
	DueSourceAssignOverride  DueSource = "assign_override"
	DueSourceAssignPage      DueSource = "assign_page"
	DueSourceQuizPage        DueSource = "quiz_page"
	DueSourceDescriptionText DueSource = "description_text"
	DueSourceCourseCard      DueSource = "course_card"
	DueSourceScheduleRule    DueSource = "schedule_rule"
)

// AlignmentStrategy configures how an SDO activity maps onto group class sessions.
type AlignmentStrategy string

const (
	StrategyOnOrBeforeClass     AlignmentStrategy = "on_or_before_class"
	StrategyBufferMinus7D       AlignmentStrategy = "buffer_minus_7d"
	StrategyEveryNthPR          AlignmentStrategy = "every_nth_pr"
	StrategySplitSemesterWindow AlignmentStrategy = "split_semester_window"
	StrategyProjectMilestones   AlignmentStrategy = "project_milestones"
)

// User represents an authenticated user (synthetic demo or verified MIREA account).
type User struct {
	ID           string     `json:"id"`
	DisplayName  string     `json:"displayName"`
	Email        string     `json:"email"`
	StudentCode  string     `json:"studentCode"`
	Role         UserRole   `json:"role"`
	GroupID      int64      `json:"groupId"`
	GroupTitle   string     `json:"groupTitle"`
	AuthSource   AuthSource `json:"authSource"`
	SdoConnected bool       `json:"sdoConnected"`
	CreatedAt    time.Time  `json:"createdAt"`
}

// DemoAccount describes a safe, depersonalized test persona for prototype demos.
type DemoAccount struct {
	ID          string   `json:"id"`
	DisplayName string   `json:"displayName"`
	Email       string   `json:"email"`
	StudentCode string   `json:"studentCode"`
	Role        UserRole `json:"role"`
	GroupID     int64    `json:"groupId"`
	GroupTitle  string   `json:"groupTitle"`
	Description string   `json:"description"`
}

// Session represents an active backend login session. Secret cookies never serialize to JSON.
type Session struct {
	Token         string    `json:"-"`
	UserID        string    `json:"userId"`
	MoodleSession string    `json:"-"`
	ExpiresAt     time.Time `json:"expiresAt"`
	CreatedAt     time.Time `json:"createdAt"`
}

// SavedSchedule stores a user's pinned schedule target (group, teacher, or room).
type SavedSchedule struct {
	ID          string `json:"id"`
	TargetType  int    `json:"targetType"`
	TargetTitle string `json:"targetTitle"`
	FullTitle   string `json:"fullTitle"`
	Kind        string `json:"kind"`
	ICalLink    string `json:"iCalLink,omitempty"`
	Subtitle    string `json:"subtitle,omitempty"`
}

// UserPreferences stores independent user-level calendar and schedule settings.
type UserPreferences struct {
	UserID         string          `json:"userId"`
	ActiveGroup    string          `json:"activeGroup"`
	SavedSchedules []SavedSchedule `json:"savedSchedules"`
	CalendarMode   CalendarMode    `json:"calendarMode"`
	DeadlinePeriod DeadlinePeriod  `json:"deadlinePeriod"`
	PeriodDays     []int           `json:"periodDays"`
	UpdatedAt      time.Time       `json:"updatedAt"`
}

// PreferencesPatch allows partial updates where omitted fields stay unchanged.
type PreferencesPatch struct {
	ActiveGroup    *string          `json:"activeGroup,omitempty"`
	SavedSchedules *[]SavedSchedule `json:"savedSchedules,omitempty"`
	CalendarMode   *CalendarMode    `json:"calendarMode,omitempty"`
	DeadlinePeriod *DeadlinePeriod  `json:"deadlinePeriod,omitempty"`
	PeriodDays     *[]int           `json:"periodDays,omitempty"`
}

// ScheduleTarget represents a searchable MIREA schedule target (group, teacher, or auditorium).
type ScheduleTarget struct {
	ID          int64  `json:"id"`
	TargetType  int    `json:"targetType"`
	TargetTitle string `json:"targetTitle"`
	FullTitle   string `json:"fullTitle"`
	Kind        string `json:"kind"`
	ICalLink    string `json:"iCalLink"`
}

// ScheduleVersion describes a semester/session/holiday block from X-SCHEDULE-VERSION.
type ScheduleVersion struct {
	SVID  int       `json:"svId"`
	Type  string    `json:"type"`
	Start time.Time `json:"start"`
	End   time.Time `json:"end"`
}

// LessonItem represents a single expanded class lesson occurrence.
type LessonItem struct {
	ID                  string     `json:"id"`
	DateISO             string     `json:"dateIso"`
	PairNumber          int        `json:"pairNumber"`
	Type                LessonType `json:"type"`
	FullType            string     `json:"fullType,omitempty"`
	Attendance          string     `json:"attendance"`
	TimeStart           string     `json:"timeStart"`
	TimeEnd             string     `json:"timeEnd"`
	StartAt             time.Time  `json:"startAt"`
	EndAt               time.Time  `json:"endAt"`
	Subject             string     `json:"subject"`
	GroupName           string     `json:"groupName"`
	CampusID            string     `json:"campusId"`
	Room                string     `json:"room"`
	Teacher             string     `json:"teacher"`
	SubGroup            int        `json:"subGroup,omitempty"`
	SubGroups           []int      `json:"subGroups,omitempty"`
	ScheduleVersionID   int        `json:"scheduleVersionId,omitempty"`
	ScheduleVersionType string     `json:"scheduleVersionType,omitempty"`
	SdoURL              string     `json:"sdoUrl"`
}

// SdoActivity holds a normalized assignment or quiz extracted from Moodle/SDO.
type SdoActivity struct {
	CourseID         int64             `json:"courseId"`
	CourseName       string            `json:"courseName"`
	SdoModID         string            `json:"sdoModId"`
	Kind             string            `json:"kind"` // "assign" | "quiz"
	Section          string            `json:"section,omitempty"`
	Title            string            `json:"title"`
	Description      string            `json:"description,omitempty"`
	SdoDueAt         *time.Time        `json:"sdoDueAt,omitempty"`
	OpenAt           *time.Time        `json:"openAt,omitempty"`
	DueSource        DueSource         `json:"dueSource"`
	IsStaleSdoDue    bool              `json:"isStaleSdoDue"`
	SubmittedAt      *time.Time        `json:"submittedAt,omitempty"`
	GradedAt         *time.Time        `json:"gradedAt,omitempty"`
	AnswerStatus     string            `json:"answerStatus,omitempty"`
	GradingStatus    string            `json:"gradingStatus,omitempty"`
	SubmissionStatus string            `json:"submissionStatus,omitempty"`
	IsSubmitted      bool              `json:"isSubmitted"`
	Points           *float64          `json:"points,omitempty"`
	MaxPoints        *float64          `json:"maxPoints,omitempty"`
	SdoURL           string            `json:"sdoUrl"`
	Strategy         AlignmentStrategy `json:"strategy,omitempty"`
	UpdatedAt        time.Time         `json:"updatedAt"`
}

// AlignedDeadline represents an SDO activity aligned to a specific student group's class schedule.
type AlignedDeadline struct {
	ID               string            `json:"id"`
	GroupID          string            `json:"groupId"`
	CourseID         int64             `json:"courseId"`
	SdoModID         string            `json:"sdoModId"`
	Kind             string            `json:"kind"`
	Title            string            `json:"title"`
	SubjectName      string            `json:"subjectName"`
	SdoDueAt         *time.Time        `json:"sdoDueAt,omitempty"`
	EffectiveDueAt   *time.Time        `json:"effectiveDueAt,omitempty"`
	DueSource        DueSource         `json:"dueSource"`
	IsStaleSdoDue    bool              `json:"isStaleSdoDue"`
	DivergenceHint   string            `json:"divergenceHint,omitempty"`
	MatchedLesson    *LessonItem       `json:"matchedLesson,omitempty"`
	Status           string            `json:"status"` // "submitted" | "upcoming" | "overdue"
	IsSubmitted      bool              `json:"isSubmitted"`
	SubmittedAt      *time.Time        `json:"submittedAt,omitempty"`
	SubmissionStatus string            `json:"submissionStatus,omitempty"`
	Points           *float64          `json:"points,omitempty"`
	MaxPoints        *float64          `json:"maxPoints,omitempty"`
	SdoURL           string            `json:"sdoUrl"`
	Strategy         AlignmentStrategy `json:"strategy"`
	AlignmentReason  string            `json:"alignmentReason,omitempty"`
	UpdatedAt        time.Time         `json:"updatedAt"`
}

// StudentSubmission stores an individual student's submission and grade state for a Moodle module.
type StudentSubmission struct {
	UserID           string     `json:"userId"`
	CourseID         int64      `json:"courseId"`
	SdoModID         string     `json:"sdoModId"`
	IsSubmitted      bool       `json:"isSubmitted"`
	SubmittedAt      *time.Time `json:"submittedAt,omitempty"`
	GradedAt         *time.Time `json:"gradedAt,omitempty"`
	AnswerStatus     string     `json:"answerStatus,omitempty"`
	GradingStatus    string     `json:"gradingStatus,omitempty"`
	SubmissionStatus string     `json:"submissionStatus,omitempty"`
	Points           *float64   `json:"points,omitempty"`
	MaxPoints        *float64   `json:"maxPoints,omitempty"`
	UpdatedAt        time.Time  `json:"updatedAt"`
}

// StudentSubmissionSyncMeta tracks freshness of a student's personal submission ledger.
type StudentSubmissionSyncMeta struct {
	UserID    string    `json:"userId"`
	GroupID   string    `json:"groupId"`
	Source    string    `json:"source"`
	SyncedAt  time.Time `json:"syncedAt"`
	ExpiresAt time.Time `json:"expiresAt"`
}

// StudentSubmissionSummary aggregates a student's submission progress across their group's deadlines.
type StudentSubmissionSummary struct {
	UserID            string     `json:"userId"`
	Group             string     `json:"group"`
	SubmittedCount    int        `json:"submittedCount"`
	PendingCount      int        `json:"pendingCount"`
	OverdueCount      int        `json:"overdueCount"`
	TotalGradedPoints float64    `json:"totalGradedPoints"`
	SyncedAt          *time.Time `json:"syncedAt,omitempty"`
}

// ScheduleResult wraps resolved schedule metadata and expanded lessons.
type ScheduleResult struct {
	Target        ScheduleTarget          `json:"target"`
	Lessons       []LessonItem            `json:"lessons"`
	LessonsByDate map[string][]LessonItem `json:"lessonsByDate"`
	Versions      []ScheduleVersion       `json:"versions,omitempty"`
	Source        string                  `json:"source"` // "live" | "cache" | "fallback"
}

// FreeSlot describes a common free pair slot across compared schedule targets.
type FreeSlot struct {
	DateISO    string `json:"dateIso"`
	PairNumber int    `json:"pairNumber"`
	TimeStart  string `json:"timeStart"`
	TimeEnd    string `json:"timeEnd"`
}

// ScheduleCompareResult holds side-by-side schedules and common free windows.
type ScheduleCompareResult struct {
	From            string           `json:"from"`
	To              string           `json:"to"`
	Schedules       []ScheduleResult `json:"schedules"`
	CommonFreeSlots []FreeSlot       `json:"commonFreeSlots"`
}

// AuthChallengeInfo surfaces structured upstream 2FA/OTP/challenge metadata without faking success.
type AuthChallengeInfo struct {
	Kind        string `json:"kind"`
	Message     string `json:"message"`
	ActionURL   string `json:"actionUrl,omitempty"`
	ChallengeID string `json:"challengeId,omitempty"`
}

// MireaAuthOutcome represents the verified identity returned by MIREA SDO/SSO.
type MireaAuthOutcome struct {
	DisplayName   string
	Email         string
	StudentCode   string
	GroupTitle    string
	MoodleSession string
	AuthSource    AuthSource
}

// AuthLoginRequest represents login request payloads across supported modes.
type AuthLoginRequest struct {
	Mode          string `json:"mode"` // "demo" | "mirea" | "mirea_2fa" | "sdo_session"
	AccountID     string `json:"accountId,omitempty"`
	Username      string `json:"username,omitempty"`
	Password      string `json:"password,omitempty"`
	ChallengeID   string `json:"challengeId,omitempty"`
	Code          string `json:"code,omitempty"`
	MoodleSession string `json:"moodleSession,omitempty"`
}

// GroupDeadlineCacheMeta describes the shared group deadlines cache entry in SQLite.
type GroupDeadlineCacheMeta struct {
	Group           string    `json:"group"`
	Source          string    `json:"source"`      // "live" | "fallback"
	ContentHash     string    `json:"contentHash"` // SHA-256 hex of normalized SDO activities + aligned schedule dates
	Cached          bool      `json:"cached"`      // true when served from existing fresh SQLite cache, false when freshly synced
	SyncedAt        time.Time `json:"syncedAt"`
	ExpiresAt       time.Time `json:"expiresAt"`
	ActivitiesCount int       `json:"activitiesCount"`
	AlignedCount    int       `json:"alignedCount"`
}

// AuthLoginResponse returns the active session, preferences, and preloaded group schedule.
type AuthLoginResponse struct {
	User                User                      `json:"user"`
	SessionToken        string                    `json:"sessionToken"`
	Preferences         UserPreferences           `json:"preferences"`
	ActiveGroupSchedule []LessonItem              `json:"activeGroupSchedule"`
	LessonsByDate       map[string][]LessonItem   `json:"lessonsByDate"`
	ScheduleSource      string                    `json:"scheduleSource"`
	Deadlines           []AlignedDeadline         `json:"deadlines,omitempty"`
	DeadlinesCache      *GroupDeadlineCacheMeta   `json:"deadlinesCache,omitempty"`
	StudentSummary      *StudentSubmissionSummary `json:"studentSummary,omitempty"`
}

// DeadlineStatus values describe the personal completion state of an aligned deadline.
const (
	DeadlineStatusSubmitted = "submitted"
	DeadlineStatusUpcoming  = "upcoming"
	DeadlineStatusOverdue   = "overdue"
)

// RoadmapNode represents a single ordered step or milestone in a subject roadmap.
type RoadmapNode struct {
	AlignedDeadline
	EarnedXP      int    `json:"earnedXp"`
	NodeTier      string `json:"nodeTier"`      // "milestone" | "step"
	StepKind      string `json:"stepKind"`      // "kr" | "lab" | "practice" | "quiz"
	ShortLabel    string `json:"shortLabel"`    // e.g. "КР №1", "ПР №3", "ЛАБ 2", "ТК 5-6", "ПЗ 4", "Тест"
	StageIndex    int    `json:"stageIndex"`    // 1-based stage bucket
	IsCurrentNext bool   `json:"isCurrentNext"` // true for the nearest dated upcoming assignment
}

// SubjectRoadmapResponse summarizes a student's complete ordered roadmap for a single subject.
type SubjectRoadmapResponse struct {
	DataSource          string        `json:"dataSource"`
	SubjectID           string        `json:"subjectId"`
	EarnedXP            int           `json:"earnedXp"`
	XPPerAssignment     int           `json:"xpPerAssignment"`
	Group               string        `json:"group"`
	SubjectName         string        `json:"subjectName"`
	CourseID            int64         `json:"courseId,omitempty"`
	TotalNodes          int           `json:"totalNodes"`
	SubmittedNodes      int           `json:"submittedNodes"`
	MilestonesTotal     int           `json:"milestonesTotal"`
	MilestonesSubmitted int           `json:"milestonesSubmitted"`
	EarnedPoints        float64       `json:"earnedPoints"`
	MaxPoints           float64       `json:"maxPoints"`
	ProgressPercent     int           `json:"progressPercent"`
	Nodes               []RoadmapNode `json:"nodes"`
}

// SyncResult summarizes an idempotent SDO sync + alignment run for a group.
type SyncResult struct {
	Group            string                    `json:"group"`
	Source           string                    `json:"source"` // "live" | "fallback"
	SyncedActivities int                       `json:"syncedActivities"`
	AlignedCount     int                       `json:"alignedCount"`
	Deadlines        []AlignedDeadline         `json:"deadlines"`
	SyncedAt         time.Time                 `json:"syncedAt"`
	ContentHash      string                    `json:"contentHash,omitempty"`
	Cached           bool                      `json:"cached,omitempty"`
	StudentSummary   *StudentSubmissionSummary `json:"studentSummary,omitempty"`
}
