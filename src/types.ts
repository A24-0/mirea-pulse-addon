export type NavTab = 'lessons' | 'services' | 'quick' | 'settings';

export type QuickServiceId =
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

export interface LessonItem {
  id: string;
  pairNumber: number;
  type: LessonType;
  attendance: AttendanceStatus;
  timeStart: string;
  timeEnd: string;
  subject: string;
  groupName: string;
  campusId: string;
  room: string;
  teacher: string;
  sdoUrl: string;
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

export interface SavedScheduleItem {
  id: string;
  title: string;
  kind: 'group' | 'teacher' | 'room';
  subtitle: string;
  recentChanges: string[];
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
