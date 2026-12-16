import type { UserRole } from '../employees/schemas/employee.schema';

export interface AuthenticatedRequestUser {
  uid: string;
  roles: UserRole[];
  impersonatedBy?: string;
}
