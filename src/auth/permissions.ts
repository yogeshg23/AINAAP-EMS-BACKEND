import { ForbiddenException } from '@nestjs/common';
import type { AuthenticatedRequestUser } from './auth.types';
import { UserRole } from '../common/enums/hrms.enums';

export const Permission = {
  MANAGE_ADMINS: 'manage_admins',
  MANAGE_EMPLOYEES: 'manage_employees',
  VIEW_ALL_ATTENDANCE: 'view_all_attendance',
  VIEW_OWN_ATTENDANCE: 'view_own_attendance',
  EDIT_ATTENDANCE: 'edit_attendance',
  CLOCK_IN_OUT: 'clock_in_out',
  MANAGE_LEAVE: 'manage_leave',
  APPLY_LEAVE: 'apply_leave',
  CONFIGURE_COMPANY_SETTINGS: 'configure_company_settings',
  MANAGE_SCHEDULES: 'manage_schedules',
  VIEW_REPORTS: 'view_reports',
  MANAGE_PROJECTS: 'manage_projects',
  VIEW_PROJECTS: 'view_projects',
  MANAGE_ROLES: 'manage_roles',
} as const;

export type Permission = (typeof Permission)[keyof typeof Permission];

export const RolePermissions: Record<UserRole, readonly Permission[]> = {
  [UserRole.SUPERADMIN]: [
    Permission.MANAGE_ADMINS,
    Permission.MANAGE_EMPLOYEES,
    Permission.VIEW_ALL_ATTENDANCE,
    Permission.VIEW_OWN_ATTENDANCE,
    Permission.EDIT_ATTENDANCE,
    Permission.CLOCK_IN_OUT,
    Permission.MANAGE_LEAVE,
    Permission.APPLY_LEAVE,
    Permission.CONFIGURE_COMPANY_SETTINGS,
    Permission.MANAGE_SCHEDULES,
    Permission.VIEW_REPORTS,
    Permission.MANAGE_PROJECTS,
    Permission.VIEW_PROJECTS,
    Permission.MANAGE_ROLES,
  ],
  [UserRole.ADMIN]: [
    Permission.MANAGE_EMPLOYEES,
    Permission.VIEW_ALL_ATTENDANCE,
    Permission.VIEW_OWN_ATTENDANCE,
    Permission.EDIT_ATTENDANCE,
    Permission.CLOCK_IN_OUT,
    Permission.MANAGE_LEAVE,
    Permission.APPLY_LEAVE,
    Permission.MANAGE_SCHEDULES,
    Permission.VIEW_REPORTS,
    Permission.MANAGE_PROJECTS,
    Permission.VIEW_PROJECTS,
  ],
  [UserRole.EMPLOYEE]: [
    Permission.VIEW_OWN_ATTENDANCE,
    Permission.CLOCK_IN_OUT,
    Permission.APPLY_LEAVE,
    Permission.VIEW_REPORTS,
    Permission.VIEW_PROJECTS,
  ],
};

export function hasPermission(actor: AuthenticatedRequestUser | undefined, permission: Permission): boolean {
  if (!actor || actor.impersonatedBy) return false;
  return actor.roles.some((role) => RolePermissions[role]?.includes(permission));
}

export function assertPermission(actor: AuthenticatedRequestUser, permission: Permission): void {
  if (!hasPermission(actor, permission)) {
    throw new ForbiddenException(`Permission denied: ${permission}`);
  }
}
