// Const objects provide enum-style members while their value types remain
// assignable from API/Mongoose string literals (e.g. "admin").
export const UserRole = {
  SUPERADMIN: 'superadmin',
  ADMIN: 'admin',
  EMPLOYEE: 'employee',
} as const;
export type UserRole = (typeof UserRole)[keyof typeof UserRole];

export const EmployeeStatus = {
  ACTIVE: 'active',
  INACTIVE: 'inactive',
} as const;
export type EmployeeStatus = (typeof EmployeeStatus)[keyof typeof EmployeeStatus];

export const AttendanceStatus = {
  PRESENT: 'present',
  ABSENT: 'absent',
  LATE: 'late',
  HALF_DAY: 'half-day',
  ON_LEAVE: 'on-leave',
} as const;
export type AttendanceStatus =
  (typeof AttendanceStatus)[keyof typeof AttendanceStatus];

export const ApprovalStatus = {
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
} as const;
export type ApprovalStatus = (typeof ApprovalStatus)[keyof typeof ApprovalStatus];

export const LeaveType = {
  ANNUAL: 'annual',
  SICK: 'sick',
  MOURNING: 'mourning',
  PATERNAL: 'paternal',
  UNPAID: 'unpaid',
} as const;
export type LeaveType = (typeof LeaveType)[keyof typeof LeaveType];

export const DefaultLeaveQuotas: Record<
  LeaveType,
  { label: string; days: number; description: string }
> = {
  [LeaveType.ANNUAL]: {
    label: 'Annual Leave',
    days: 18,
    description: 'Paid annual vacation and personal time off.',
  },
  [LeaveType.SICK]: {
    label: 'Sick Leave',
    days: 12,
    description: 'Medical recovery, illness, and health appointments.',
  },
  [LeaveType.MOURNING]: {
    label: 'Mourning Leave',
    days: 13,
    description: 'Bereavement and mourning period for family loss.',
  },
  [LeaveType.PATERNAL]: {
    label: 'Paternal Leave',
    days: 15,
    description: 'Paternity leave to support family and newborn care.',
  },
  [LeaveType.UNPAID]: {
    label: 'Unpaid Leave',
    days: 30,
    description: 'Unpaid time off beyond paid annual leave entitlements.',
  },
};

export const LeaveRequestStatus = {
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  CANCELLED: 'cancelled',
} as const;
export type LeaveRequestStatus =
  (typeof LeaveRequestStatus)[keyof typeof LeaveRequestStatus];
export type LeaveReviewStatus =
  | typeof LeaveRequestStatus.APPROVED
  | typeof LeaveRequestStatus.REJECTED;

export const HalfDayPeriod = {
  FIRST_HALF: 'first-half',
  SECOND_HALF: 'second-half',
} as const;
export type HalfDayPeriod = (typeof HalfDayPeriod)[keyof typeof HalfDayPeriod];

export const ProjectTimelineStatus = {
  PLANNED: 'planned',
  IN_PROGRESS: 'in-progress',
  COMPLETED: 'completed',
  DELAYED: 'delayed',
  ON_HOLD: 'on-hold',
} as const;
export type ProjectTimelineStatus =
  (typeof ProjectTimelineStatus)[keyof typeof ProjectTimelineStatus];

export const Weekday = {
  SUNDAY: 'Sunday',
  MONDAY: 'Monday',
  TUESDAY: 'Tuesday',
  WEDNESDAY: 'Wednesday',
  THURSDAY: 'Thursday',
  FRIDAY: 'Friday',
  SATURDAY: 'Saturday',
} as const;
export type Weekday = (typeof Weekday)[keyof typeof Weekday];

export const EmployeeProfileField = {
  NAME: 'name',
  PHONE: 'phone',
  PHOTO_URL: 'photoUrl',
} as const;
export type EmployeeProfileField =
  (typeof EmployeeProfileField)[keyof typeof EmployeeProfileField];

export const EmployeeAdminField = {
  NAME: 'name',
  PHONE: 'phone',
  PHOTO_URL: 'photoUrl',
  DEPARTMENT_ID: 'departmentId',
  DESIGNATION: 'designation',
  JOINING_DATE: 'joiningDate',
  STATUS: 'status',
} as const;
export type EmployeeAdminField =
  (typeof EmployeeAdminField)[keyof typeof EmployeeAdminField];

export const AttendancePolicy = {
  DEFAULT_CLOCK_IN_HOUR: 11,
  DEFAULT_CLOCK_IN_MINUTE: 0,
  DEFAULT_CLOCK_OUT_HOUR: 17,
  DEFAULT_CLOCK_OUT_MINUTE: 0,
  BREAK_START_HOUR: 14,
  BREAK_START_MINUTE: 30,
  BREAK_DURATION_MINUTES: 60,
  GRACE_MINUTES: 20,
  HALF_DAY_AFTER_LATE_DAYS: 3,
} as const;

export const ProjectCategory = {
  ASSIGNED: 'assigned',
  UPCOMING: 'upcoming',
} as const;
export type ProjectCategory =
  (typeof ProjectCategory)[keyof typeof ProjectCategory];

export const ProjectPriority = {
  LOW: 'low',
  MEDIUM: 'medium',
  HIGH: 'high',
  URGENT: 'urgent',
} as const;
export type ProjectPriority =
  (typeof ProjectPriority)[keyof typeof ProjectPriority];

export const ProjectStatus = {
  PLANNED: 'planned',
  IN_PROGRESS: 'in_progress',
  IN_REVIEW: 'in_review',
  COMPLETED: 'completed',
  ON_HOLD: 'on_hold',
} as const;
export type ProjectStatus =
  (typeof ProjectStatus)[keyof typeof ProjectStatus];

export const ProjectMeetingStatus = {
  SCHEDULED: 'scheduled',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
} as const;
export type ProjectMeetingStatus =
  (typeof ProjectMeetingStatus)[keyof typeof ProjectMeetingStatus];

export const ProjectProductionStage = {
  CONCEPT_SCRIPT: 'concept_script',
  SET_PREP: 'set_prep',
  SHOOTING: 'shooting',
  FOLEY_AUDIO: 'foley_audio',
  EDITING: 'editing',
  QA_PUBLISH: 'qa_publish',
} as const;
export type ProjectProductionStage =
  (typeof ProjectProductionStage)[keyof typeof ProjectProductionStage];

export const ProjectResourceCategory = {
  MATERIAL: 'material',
  TOOL: 'tool',
  AUDIO_VIDEO: 'audio_video',
  PROP_SET: 'prop_set',
} as const;
export type ProjectResourceCategory =
  (typeof ProjectResourceCategory)[keyof typeof ProjectResourceCategory];

export const ProjectResourceStatus = {
  NEEDED: 'needed',
  ORDERED: 'ordered',
  READY: 'ready',
  DEPLETED: 'depleted',
} as const;
export type ProjectResourceStatus =
  (typeof ProjectResourceStatus)[keyof typeof ProjectResourceStatus];

export const RemoteConfigKey = {
  MAINTENANCE_BANNER_ENABLED: 'maintenance_banner_enabled',
  MAINTENANCE_BANNER_MESSAGE: 'maintenance_banner_message',
  FORGOT_PASSWORD_ENABLED: 'forgot_password_enabled',
  PEOPLE_MODULE_ENABLED: 'people_module_enabled',
  ATTENDANCE_MODULE_ENABLED: 'attendance_module_enabled',
  SHIFTS_MODULE_ENABLED: 'shifts_module_enabled',
  REPORTS_MODULE_ENABLED: 'reports_module_enabled',
  PROJECTS_MODULE_ENABLED: 'projects_module_enabled',
  REPORTS_RECOGNITION_ENABLED: 'reports_recognition_enabled',
  EMPLOYEE_SELF_PROGRESS_UPDATE: 'employee_self_progress_update',
  MAX_UPLOAD_SIZE_MB: 'max_upload_size_mb',
} as const;
export type RemoteConfigKey = (typeof RemoteConfigKey)[keyof typeof RemoteConfigKey];

export const RemoteConfigGroup = {
  MODULES: 'modules',
  FEATURES: 'features',
  UI: 'ui',
  AUTH: 'auth',
  REPORTS: 'reports',
  PROJECTS: 'projects',
  LIMITS: 'limits',
  ANNOUNCEMENTS: 'announcements',
  GENERAL: 'general',
} as const;
export type RemoteConfigGroup = (typeof RemoteConfigGroup)[keyof typeof RemoteConfigGroup];

export const RemoteConfigValueType = {
  BOOLEAN: 'boolean',
  STRING: 'string',
  NUMBER: 'number',
  JSON: 'json',
} as const;
export type RemoteConfigValueType =
  (typeof RemoteConfigValueType)[keyof typeof RemoteConfigValueType];
