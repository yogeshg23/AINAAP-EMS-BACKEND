import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import type { AuthenticatedRequestUser } from '../auth/auth.types';
import { assertPermission, Permission } from '../auth/permissions';
import { EmployeeStatus, UserRole } from '../common/enums/hrms.enums';
import { Employee } from './schemas/employee.schema';

export interface EmployeePublicRef {
  readonly id: Types.ObjectId;
  readonly uid: string;
  readonly employeeCode: string | null;
  readonly name: string;
  readonly email: string;
  readonly designation: string | null;
  readonly roles: UserRole[];
  readonly status: EmployeeStatus;
  readonly shiftId: Types.ObjectId | null;
}

@Injectable()
export class EmployeesPublicApi {
  constructor(@InjectModel(Employee.name) private readonly employees: Model<Employee>) {}

  async findActiveByUid(uid: string): Promise<EmployeePublicRef | null> {
    const employee = await this.employees
      .findOne({ uid, status: EmployeeStatus.ACTIVE })
      .select('_id uid employeeCode name email designation roles status shiftId')
      .lean()
      .exec();
    return employee ? this.toRef(employee) : null;
  }

  async findByUid(uid: string): Promise<EmployeePublicRef | null> {
    const employee = await this.employees
      .findOne({ uid })
      .select('_id uid employeeCode name email designation roles status shiftId')
      .lean()
      .exec();
    return employee ? this.toRef(employee) : null;
  }

  async findById(id: Types.ObjectId | string): Promise<EmployeePublicRef | null> {
    if (!isValidObjectId(id)) return null;
    const employee = await this.employees
      .findById(id)
      .select('_id uid employeeCode name email designation roles status shiftId')
      .lean()
      .exec();
    return employee ? this.toRef(employee) : null;
  }

  async findActiveByUids(uids: readonly string[]): Promise<EmployeePublicRef[]> {
    if (uids.length === 0) return [];
    const records = await this.employees
      .find({ uid: { $in: [...uids] }, status: EmployeeStatus.ACTIVE })
      .select('_id uid employeeCode name email designation roles status shiftId')
      .lean()
      .exec();
    return records.map((item) => this.toRef(item));
  }

  async listActiveEmployeesExcludingSuperadmin(): Promise<EmployeePublicRef[]> {
    const records = await this.employees
      .find({ status: EmployeeStatus.ACTIVE, roles: { $ne: UserRole.SUPERADMIN } })
      .select('_id uid employeeCode name email designation roles status shiftId')
      .sort({ name: 1 })
      .lean()
      .exec();
    return records.map((item) => this.toRef(item));
  }

  async listActiveIdsExcludingSuperadmin(): Promise<Types.ObjectId[]> {
    const records = await this.employees
      .find({ status: EmployeeStatus.ACTIVE, roles: { $ne: UserRole.SUPERADMIN } }, { _id: 1 })
      .lean()
      .exec();
    return records.map((item) => item._id as Types.ObjectId);
  }

  async assignShift(
    employeeUid: string,
    shiftId: Types.ObjectId,
    actor: AuthenticatedRequestUser,
  ): Promise<void> {
    const employee = await this.employees.findOne({ uid: employeeUid }).exec();
    if (!employee) throw new NotFoundException('Employee profile not found');
    if (employee.roles.includes(UserRole.SUPERADMIN)) {
      assertPermission(actor, Permission.MANAGE_ADMINS);
    }
    employee.shiftId = shiftId;
    await employee.save();
  }

  async clearShift(employeeUid: string, actor: AuthenticatedRequestUser): Promise<void> {
    const employee = await this.employees.findOne({ uid: employeeUid }).exec();
    if (!employee) throw new NotFoundException('Employee profile not found');
    if (employee.roles.includes(UserRole.SUPERADMIN)) {
      assertPermission(actor, Permission.MANAGE_ADMINS);
    }
    employee.shiftId = null;
    await employee.save();
  }

  private toRef(doc: {
    _id: unknown;
    uid: string;
    employeeCode?: string | null;
    name: string;
    email: string;
    designation?: string | null;
    roles: UserRole[];
    status: EmployeeStatus;
    shiftId?: Types.ObjectId | null;
  }): EmployeePublicRef {
    return {
      id: doc._id as Types.ObjectId,
      uid: doc.uid,
      employeeCode: doc.employeeCode ?? null,
      name: doc.name,
      email: doc.email,
      designation: doc.designation ?? null,
      roles: [...doc.roles],
      status: doc.status,
      shiftId: doc.shiftId ?? null,
    };
  }
}
