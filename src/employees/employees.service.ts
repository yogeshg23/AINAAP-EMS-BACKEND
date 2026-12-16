import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { hash } from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { isValidObjectId, Model, Types } from 'mongoose';
import { Employee, type EmployeeDocument } from './schemas/employee.schema';
import { EmployeeStatus, EmployeeProfileField, EmployeeAdminField, UserRole } from '../common/enums/hrms.enums';
import type { AuthenticatedRequestUser } from '../auth/auth.types';
import { pick } from 'lodash';
import { unlink } from 'node:fs/promises';
import { basename } from 'node:path';
import type { UpdateEmployeeDesignationInput, UploadedProfilePhoto } from './employees.types';
import { assertPermission, Permission } from '../auth/permissions';

export interface OnboardEmployeeInput {
  employeeCode: string;
  name: string;
  email: string;
  password: string;
  phone?: string;
  departmentId?: string;
  designation?: string;
  joiningDate?: string;
}

@Injectable()
export class EmployeesService {
  constructor(@InjectModel(Employee.name) private readonly employees: Model<Employee>) {}

  async onboardByAdmin(
    input: OnboardEmployeeInput,
    actor: AuthenticatedRequestUser,
  ): Promise<Record<string, unknown>> {
    assertPermission(actor, Permission.MANAGE_EMPLOYEES);
    return this.onboard(input);
  }

  async onboard(input: OnboardEmployeeInput): Promise<Record<string, unknown>> {
    this.validateProfile(input, true);
    try {
      const employee = await this.employees.create({
        uid: randomUUID(),
        employeeCode: input.employeeCode.trim(),
        name: input.name.trim(),
        email: input.email.trim().toLowerCase(),
        passwordHash: await hash(input.password, 12),
        phone: input.phone?.trim(),
        departmentId: input.departmentId ? new Types.ObjectId(input.departmentId) : null,
        ...(input.designation?.trim() ? { designation: input.designation.trim() } : {}),
        roles: [UserRole.EMPLOYEE],
        joiningDate: input.joiningDate ? new Date(input.joiningDate) : new Date(),
        status: EmployeeStatus.ACTIVE,
      });
      return this.toProfile(employee);
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        throw new ConflictException('An account already exists for this email or employee code');
      }
      throw error;
    }
  }

  async list(actor: AuthenticatedRequestUser): Promise<Record<string, unknown>[]> {
    this.assertAdmin(actor);
    const employees = await this.employees
      .find({ roles: { $ne: UserRole.SUPERADMIN } })
      .sort({ name: 1 })
      .populate('shiftId', 'name startTime endTime')
      .exec();
    return employees.map((employee) => this.toProfile(employee));
  }

  async getByUid(uid: string, actor: AuthenticatedRequestUser): Promise<Record<string, unknown>> {
    if (actor.uid !== uid) this.assertAdmin(actor);
    const employee = await this.employees
      .findOne({ uid })
      .populate('shiftId', 'name startTime endTime')
      .exec();
    if (!employee) throw new NotFoundException('Employee profile not found');
    return this.toProfile(employee);
  }

  async updateProfile(
    uid: string,
    input: Record<string, unknown>,
    actor: AuthenticatedRequestUser,
  ): Promise<Record<string, unknown>> {
    const isSelf = uid === actor.uid;
    if (actor.impersonatedBy) {
      throw new ForbiddenException('An impersonated employee context is read-only');
    }
    if (!isSelf) {
      this.assertAdmin(actor);
      const target = await this.employees.findOne({ uid }).exec();
      if (!target) throw new NotFoundException('Employee profile not found');
      if (target.roles.includes(UserRole.SUPERADMIN)) {
        assertPermission(actor, Permission.MANAGE_ADMINS);
      }
    }

    const allowed: string[] = isSelf
      ? [EmployeeProfileField.NAME, EmployeeProfileField.PHONE, EmployeeProfileField.PHOTO_URL]
      : [
          EmployeeAdminField.NAME,
          EmployeeAdminField.PHONE,
          EmployeeAdminField.PHOTO_URL,
          EmployeeAdminField.DEPARTMENT_ID,
          EmployeeAdminField.DESIGNATION,
          EmployeeAdminField.JOINING_DATE,
          EmployeeAdminField.STATUS,
        ];
    const updates = pick(input, allowed) as Record<string, unknown>;
    if (!Object.keys(updates).length) {
      throw new ConflictException(`Provide one or more editable fields: ${allowed.join(', ')}. Email cannot be changed.`);
    }

    if (updates.name !== undefined) {
      if (typeof updates.name !== 'string' || !updates.name.trim()) throw new ConflictException('name must be a non-empty string');
      updates.name = updates.name.trim();
    }
    if (updates.phone !== undefined && typeof updates.phone !== 'string') throw new ConflictException('phone must be a string');
    if (typeof updates.phone === 'string') updates.phone = updates.phone.trim();
    if (updates.photoUrl !== undefined) {
      if (updates.photoUrl !== null && typeof updates.photoUrl !== 'string') {
        throw new ConflictException('photoUrl must be a string or null');
      }
      if (typeof updates.photoUrl === 'string') {
        const value = updates.photoUrl.trim();
        if (!value || (!/^https?:\/\//i.test(value) && !/^\/uploads\//.test(value))) {
          throw new ConflictException('photoUrl must be an http(s) URL or uploaded /uploads/ path');
        }
        updates.photoUrl = value;
      }
    }
    if (updates.departmentId !== undefined) {
      if (updates.departmentId === null || updates.departmentId === '') updates.departmentId = null;
      else if (typeof updates.departmentId !== 'string' || !isValidObjectId(updates.departmentId)) {
        throw new ConflictException('departmentId must be a valid MongoDB ObjectId');
      } else updates.departmentId = new Types.ObjectId(updates.departmentId);
    }
    if (updates.designation !== undefined && (typeof updates.designation !== 'string' || !updates.designation.trim())) {
      throw new ConflictException('designation must be a non-empty string');
    }
    if (typeof updates.designation === 'string') updates.designation = updates.designation.trim();
    if (updates.joiningDate !== undefined) {
      const date = new Date(String(updates.joiningDate));
      if (Number.isNaN(date.getTime())) throw new ConflictException('joiningDate must be a valid date');
      updates.joiningDate = date;
    }
    if (updates.status !== undefined && !Object.values(EmployeeStatus).includes(updates.status as EmployeeStatus)) {
      throw new ConflictException('status must be active or inactive');
    }

    const employee = await this.employees.findOneAndUpdate({ uid }, { $set: updates }, { new: true, runValidators: true }).exec();
    if (!employee) throw new NotFoundException('Employee profile not found');
    return this.toProfile(employee);
  }

  async deactivate(uid: string, actor: AuthenticatedRequestUser): Promise<{ message: string }> {
    this.assertAdmin(actor);
    if (actor.impersonatedBy) throw new ForbiddenException('An impersonated session cannot deactivate accounts');
    if (uid === actor.uid) throw new ForbiddenException('You cannot deactivate your own account');
    const employee = await this.employees.findOne({ uid }).exec();
    if (!employee) throw new NotFoundException('Employee profile not found');
    if (employee.roles.includes(UserRole.SUPERADMIN)) {
      assertPermission(actor, Permission.MANAGE_ADMINS);
      const count = await this.employees.countDocuments({ roles: UserRole.SUPERADMIN, status: EmployeeStatus.ACTIVE });
      if (count <= 1) throw new ForbiddenException('The last active superadmin cannot be deactivated');
    }
    employee.status = EmployeeStatus.INACTIVE;
    await employee.save();
    return { message: 'Employee account deactivated' };
  }

  async updateRoles(uid: string, roles: UserRole[], actor: AuthenticatedRequestUser): Promise<Record<string, unknown>> {
    assertPermission(actor, Permission.MANAGE_ROLES);
    if (actor.impersonatedBy || !actor.roles.includes(UserRole.SUPERADMIN)) {
      throw new ForbiddenException('Only a superadmin can change account roles');
    }
    if (!Array.isArray(roles) || roles.length === 0 || roles.some((role) => !Object.values(UserRole).includes(role))) {
      throw new ConflictException('At least one valid role is required');
    }
    if (roles.includes(UserRole.SUPERADMIN)) {
      throw new ForbiddenException('The superadmin role cannot be assigned or updated');
    }
    const employee = await this.employees.findOne({ uid }).exec();
    if (!employee) throw new NotFoundException('Employee profile not found');
    if (employee.roles.includes(UserRole.SUPERADMIN)) {
      throw new ForbiddenException('The superadmin singleton account roles cannot be modified');
    }
    employee.roles = [...new Set(roles)];
    await employee.save();
    return this.toProfile(employee);
  }

  async updateProfilePhoto(
    uid: string,
    file: UploadedProfilePhoto | undefined,
    actor: AuthenticatedRequestUser,
  ): Promise<Record<string, unknown>> {
    if (uid !== actor.uid) throw new ForbiddenException('Employees can update only their own profile photo');
    if (actor.impersonatedBy) throw new ForbiddenException('An impersonated session cannot edit profiles');

    const employee = await this.employees.findOne({ uid }).exec();
    if (!employee) throw new NotFoundException('Employee profile not found');

    if (file) {
      if (employee.photoUrl?.startsWith('/uploads/profile-photos/')) {
        const oldFilename = basename(employee.photoUrl);
        await unlink(`uploads/profile-photos/${oldFilename}`).catch(() => undefined);
      }
      employee.photoUrl = `/uploads/profile-photos/${file.filename}`;
      await employee.save();
    }
    return this.toProfile(employee);
  }

  async updateDesignation(
    uid: string,
    input: UpdateEmployeeDesignationInput,
    actor: AuthenticatedRequestUser,
  ): Promise<Record<string, unknown>> {
    this.assertAdmin(actor);
    if (actor.impersonatedBy) throw new ForbiddenException('An impersonated session cannot edit employee profiles');
    const target = await this.employees.findOne({ uid }).exec();
    if (!target) throw new NotFoundException('Employee profile not found');
    if (target.roles.includes(UserRole.SUPERADMIN)) {
      assertPermission(actor, Permission.MANAGE_ADMINS);
    }
    if (input?.designation === undefined) {
      const current = await this.employees.findOne({ uid }).exec();
      if (!current) throw new NotFoundException('Employee profile not found');
      return this.toProfile(current);
    }
    if (!input.designation.trim()) throw new ConflictException('designation must be a non-empty string');

    const employee = await this.employees.findOneAndUpdate(
      { uid },
      { $set: { designation: input.designation.trim() } },
      { new: true, runValidators: true },
    ).exec();
    if (!employee) throw new NotFoundException('Employee profile not found');
    return this.toProfile(employee);
  }

  private validateProfile(input: OnboardEmployeeInput, requireEmployeeCode: boolean): void {
    if (!input || typeof input !== 'object') throw new ConflictException('Employee profile is required');
    if (typeof input.name !== 'string' || !input.name.trim()) throw new ConflictException('name is required');
    if (typeof input.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
      throw new ConflictException('A valid email address is required');
    }
    if (typeof input.password !== 'string' || input.password.length < 10) throw new ConflictException('Password must be at least 10 characters long');
    if (input.designation !== undefined && (typeof input.designation !== 'string' || !input.designation.trim())) {
      throw new ConflictException('designation must be a non-empty string when provided');
    }
    if (requireEmployeeCode && (typeof input.employeeCode !== 'string' || !input.employeeCode.trim())) {
      throw new ConflictException('employeeCode is required');
    }
    if (input.departmentId && !isValidObjectId(input.departmentId)) throw new ConflictException('departmentId must be a valid MongoDB ObjectId');
    if (input.joiningDate && Number.isNaN(new Date(input.joiningDate).getTime())) throw new ConflictException('joiningDate must be a valid date');
  }

  private assertAdmin(actor: AuthenticatedRequestUser): void {
    assertPermission(actor, Permission.MANAGE_EMPLOYEES);
  }

  private toProfile(employee: EmployeeDocument): Record<string, unknown> {
    const rawShift = employee.shiftId as unknown as
      | Types.ObjectId
      | { _id?: Types.ObjectId; name?: string; startTime?: string; endTime?: string }
      | null
      | undefined;
    const populatedShift =
      rawShift && typeof rawShift === 'object' && 'name' in rawShift ? rawShift : null;
    const shiftId = populatedShift
      ? (populatedShift._id?.toString() ?? null)
      : rawShift
        ? rawShift.toString()
        : null;

    return {
      _id: employee._id,
      uid: employee.uid,
      employeeCode: employee.employeeCode,
      name: employee.name,
      email: employee.email,
      phone: employee.phone,
      photoUrl: employee.photoUrl ?? null,
      shiftId,
      shiftName: populatedShift?.name ?? null,
      shiftSchedule:
        populatedShift?.startTime && populatedShift?.endTime
          ? `${populatedShift.startTime} – ${populatedShift.endTime}`
          : null,
      departmentId: employee.departmentId,
      designation: employee.designation,
      roles: employee.roles,
      joiningDate: employee.joiningDate,
      status: employee.status,
      createdAt: employee.createdAt,
      updatedAt: employee.updatedAt,
    };
  }
}
