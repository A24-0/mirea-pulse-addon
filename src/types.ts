export type NavTab = 'lessons' | 'services' | 'quick' | 'settings';

export type QuickServiceId =
  | 'events'
  | 'schedule'
  | 'my-schedule'
  | 'acs'
  | 'group'
  | 'disciplines'
  | 'reservations'
  | 'maps';

export type ThemeMode = 'dark' | 'light' | 'system';

export type LessonType = 'ПР' | 'ЛК' | 'ЛАБ' | 'ДОП' | 'ЗАЧ';

export type AttendanceStatus = 'present' | 'absent' | 'none';

export type UserRole = 'student' | 'starosta' | 'officer';

export type AuthSource = 'demo' | 'mirea' | 'sdo_session';

export type CalendarMode = 'schedule_and_deadlines' | 'deadlines_only';

export type DeadlinePeriod = 'today' | '7d' | '30d' | `${number}d`;

export type DueSource =
  | 'assign_override'
  | 'assign_page'
  | 'quiz_page'
  | 'description_text'
  | 'course_card'
  | 'schedule_rule';

export type AlignmentStrategy =
  | 'on_or_before_class'
  | 'buffer_minus_7d'
  | 'every_nth_pr'
  | 'split_semester_window'
  | 'project_milestones';

export interface User {
  id: string;
  displayName: string;
  email: string;
  studentCode: string;
  role: UserRole;
  groupId: number;
  groupTitle: string;
  authSource: AuthSource;
  sdoConnected: boolean;
  createdAt: string;
}

export interface DemoAccount {
  id: string;
  displayName: string;
  email: string;
  studentCode: string;
  role: UserRole;
  groupId: number;
  groupTitle: string;
  description: string;
}

export interface SavedSchedule {
  id: string;
  targetType: number;
  targetTitle: string;
  fullTitle: string;
  kind: string;
  iCalLink?: string;
  subtitle?: string;
}

export interface UserPreferences {
  userId: string;
  activeGroup: string;
  savedSchedules: SavedSchedule[];
  calendarMode: CalendarMode;
  deadlinePeriod: DeadlinePeriod;
  periodDays?: number[];
  updatedAt: string;
}

export interface PreferencesPatch {
  activeGroup?: string;
  savedSchedules?: SavedSchedule[];
  calendarMode?: CalendarMode;
  deadlinePeriod?: DeadlinePeriod;
  periodDays?: number[];
}

export interface ScheduleTarget {
  id: number;
  targetType: number;
  targetTitle: string;
  fullTitle: string;
  kind: string;
  iCalLink: string;
}

export interface ScheduleVersion {
  svId: number;
  type: string;
  start: string;
  end: string;
}

export interface LessonItem {
  id: string;
  dateIso?: string;
  pairNumber: number;
  type: LessonType;
  fullType?: string;
  attendance: AttendanceStatus;
  timeStart: string;
  timeEnd: string;
  startAt?: string;
  endAt?: string;
  subject: string;
  groupName: string;
  campusId: string;
  room: string;
  teacher: string;
  subGroup?: number;
  subGroups?: number[];
  scheduleVersionId?: number;
  scheduleVersionType?: string;
  sdoUrl: string;
}

export interface ScheduleResult {
  target: ScheduleTarget;
  lessons: LessonItem[];
  lessonsByDate: Record<string, LessonItem[]>;
  versions?: ScheduleVersion[];
  source: string;
}

export interface FreeSlot {
  dateIso: string;
  pairNumber: number;
  timeStart: string;
  timeEnd: string;
}

export interface ScheduleCompareResult {
  from: string;
  to: string;
  schedules: ScheduleResult[];
  commonFreeSlots: FreeSlot[];
}

export interface StudentSubmissionSummary {
  userId: string;
  group: string;
  submittedCount: number;
  pendingCount: number;
  overdueCount: number;
  totalGradedPoints: number;
  syncedAt?: string;
}

export interface AlignedDeadline {
  id: string;
  groupId: string;
  courseId: number;
  sdoModId: string;
  kind: string;
  title: string;
  subjectName: string;
  sdoDueAt?: string | null;
  effectiveDueAt?: string | null;
  dueSource: DueSource;
  isStaleSdoDue: boolean;
  divergenceHint?: string;
  matchedLesson?: LessonItem | null;
  status: 'submitted' | 'upcoming' | 'overdue';
  isSubmitted?: boolean;
  submissionStatus?: string;
  submittedAt?: string | null;
  points?: number | null;
  maxPoints?: number | null;
  sdoUrl: string;
  strategy: AlignmentStrategy;
  alignmentReason?: string;
  updatedAt: string;
}

export interface DeadlinesCacheMeta {
  group: string;
  source: 'live' | 'fallback' | string;
  contentHash: string;
  cached: boolean;
  syncedAt: string;
  expiresAt?: string;
  activitiesCount?: number;
  alignedCount?: number;
}

export interface DeadlinesResponse {
  group: string;
  period: DeadlinePeriod | 'all';
  now: string;
  windowStart: string;
  windowEnd: string;
  deadlines: AlignedDeadline[];
  totalCount: number;
  undatedCount: number;
  cache?: DeadlinesCacheMeta;
  studentSummary?: StudentSubmissionSummary;
}

export type RoadmapNodeTier = 'milestone' | 'step';
export type RoadmapStepKind = 'kr' | 'lab' | 'practice' | 'quiz';

export interface RoadmapNode extends AlignedDeadline {
  earnedXp: number;
  nodeTier: RoadmapNodeTier;
  stepKind: RoadmapStepKind;
  shortLabel: string;
  stageIndex: number;
  isCurrentNext: boolean;
  sectionName?: string;
}

export interface SubjectRoadmapResponse {
  dataSource: string;
  subjectId: string;
  earnedXp: number;
  xpPerAssignment: number;
  group: string;
  subjectName: string;
  courseId?: number;
  totalNodes: number;
  submittedNodes: number;
  milestonesTotal: number;
  milestonesSubmitted: number;
  earnedPoints: number;
  maxPoints: number;
  progressPercent: number;
  nodes: RoadmapNode[];
}

export interface PersonalGamification {
  totalXp: number;
  level: number;
  xpInLevel: number;
  xpPerLevel: number;
  xpRemaining: number;
  rewardedAssignments: number;
  dataSource: string;
}

export interface AuthChallengeInfo {
  kind: string;
  message: string;
  actionUrl?: string;
  challengeId?: string;
}

export type AuthLoginRequest =
  | { mode: 'demo'; accountId: string; password?: string }
  | { mode: 'mirea'; username: string; password: string }
  | { mode: 'mirea_2fa'; challengeId: string; code: string }
  | { mode: 'sdo_session'; moodleSession: string };

export interface AuthLoginResponse {
  user: User;
  sessionToken: string;
  preferences: UserPreferences;
  activeGroupSchedule: LessonItem[];
  lessonsByDate: Record<string, LessonItem[]>;
  scheduleSource: string;
  deadlines?: AlignedDeadline[];
  deadlinesCache?: DeadlinesCacheMeta;
  studentSummary?: StudentSubmissionSummary;
}

export interface AuthMeResponse {
  user: User;
  preferences: UserPreferences;
  sessionToken?: string;
}

export interface SyncResult {
  group: string;
  source: string;
  syncedActivities: number;
  alignedCount: number;
  deadlines: AlignedDeadline[];
  syncedAt: string;
  contentHash?: string;
  cached?: boolean;
  studentSummary?: StudentSubmissionSummary;
}

export interface ApiErrorPayload {
  code?: string;
  error?: string;
  challenge?: AuthChallengeInfo;
}

export interface DisciplineItem {
  id: string;
  title: string;
  controlType: 'ЗАЧ' | 'ЭКЗ';
  termIndex: number;
  totalTerms: number;
  semester: number;
  score: number;
  maxScore: number;
  passThreshold: number;
  fiveThreshold?: number;
  attendanceBonus?: number;
  forecast: string;
}

export interface GroupStudent {
  id: string;
  num: number;
  name: string;
  email: string;
  isStarosta?: boolean;
}

export interface NotificationItem {
  id: string;
  dateGroup: string;
  time: string;
  title: string;
  body: string;
  unread: boolean;
  targetPath?: string;
}

export interface AcsEvent {
  id: string;
  dateIso: string;
  time: string;
  direction: 'in' | 'out';
  campus: string;
  checkpoint: string;
}

export interface EquipmentItem {
  id: string;
  title: string;
  category: string;
  tags: string[];
  isNew?: boolean;
  available: boolean;
  accentColor: string;
  specs: string;
}

export interface ReservationBooking {
  id: string;
  equipmentId: string;
  equipmentTitle: string;
  dateIso: string;
  slot: string;
  status: 'active' | 'pending' | 'completed';
}
