import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import { assertPermission, Permission } from '../auth/permissions';
import type { AuthenticatedRequestUser } from '../auth/auth.types';
import { Employee } from '../employees/schemas/employee.schema';
import { UserRole } from '../common/enums/hrms.enums';
import { Shift } from './schemas/shift.schema';

const VALID_WEEKDAYS = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
] as const;

export interface CreateShiftInput {
  name: string;
  startTime?: string;
  endTime?: string;
  clockIn?: string;
  clockOut?: string;
  breakStart?: string;
  requiredMinutes?: number;
  allowedBreakMinutes?: number;
  breakDurationMinutes?: number;
  gracePeriodMinutes?: number;
  graceMinutes?: number;
  halfDayAfterLateDays?: number;
  workingDays?: string[];
  isDefault?: boolean;
  isActive?: boolean;
}

@Injectable()
export class ShiftsService {
  constructor(
    @InjectModel(Shift.name) private readonly shifts: Model<Shift>,
    @InjectModel(Employee.name) private readonly employees: Model<Employee>,
  ) {}

  async create(input: CreateShiftInput, actor: AuthenticatedRequestUser) {
    assertPermission(actor, Permission.MANAGE_SCHEDULES);
    const normalized = this.normalizeAndValidate(input);

    try {
      if (normalized.isDefault) {
        await this.shifts.updateMany({ isDefault: true }, { $set: { isDefault: false } }).exec();
      }
      const shift = await this.shifts.create(normalized);
      return this.toResponse(shift);
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        throw new ConflictException('A shift with this name already exists');
      }
      throw error;
    }
  }

  async list(actor: AuthenticatedRequestUser) {
    assertPermission(actor, Permission.MANAGE_SCHEDULES);
    const shifts = await this.shifts.find().sort({ name: 1 }).exec();
    return shifts.map((shift) => this.toResponse(shift));
  }

  async get(id: string, actor: AuthenticatedRequestUser) {
    assertPermission(actor, Permission.MANAGE_SCHEDULES);
    const shift = await this.findShift(id);
    return this.toResponse(shift);
  }

  async update(id: string, input: Partial<CreateShiftInput>, actor: AuthenticatedRequestUser) {
    assertPermission(actor, Permission.MANAGE_SCHEDULES);
    const shift = await this.findShift(id);
    const normalized = this.normalizeAndValidate(input, shift);

    try {
      if (normalized.isDefault) {
        await this.shifts
          .updateMany({ _id: { $ne: shift._id }, isDefault: true }, { $set: { isDefault: false } })
          .exec();
      }
      shift.name = normalized.name;
      shift.startTime = normalized.startTime;
      shift.endTime = normalized.endTime;
      shift.breakStart = normalized.breakStart;
      shift.requiredMinutes = normalized.requiredMinutes;
      shift.allowedBreakMinutes = normalized.allowedBreakMinutes;
      shift.gracePeriodMinutes = normalized.gracePeriodMinutes;
      shift.halfDayAfterLateDays = normalized.halfDayAfterLateDays;
      shift.workingDays = normalized.workingDays;
      shift.isDefault = normalized.isDefault;
      shift.isActive = normalized.isActive;
      await shift.save();
      return this.toResponse(shift);
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        throw new ConflictException('A shift with this name already exists');
      }
      throw error;
    }
  }

  async deactivate(id: string, actor: AuthenticatedRequestUser) {
    assertPermission(actor, Permission.MANAGE_SCHEDULES);
    const shift = await this.findShift(id);
    shift.isActive = false;
    await shift.save();
    return { message: 'Shift deactivated', shift: this.toResponse(shift) };
  }

  async assign(shiftId: string, employeeUid: string, actor: AuthenticatedRequestUser) {
    assertPermission(actor, Permission.MANAGE_SCHEDULES);
    const shift = await this.findShift(shiftId);
    if (!shift.isActive) throw new ConflictException('An inactive shift cannot be assigned');

    const employee = await this.employees.findOne({ uid: employeeUid }).exec();
    if (!employee) throw new NotFoundException('Employee profile not found');
    if (employee.roles.includes(UserRole.SUPERADMIN)) {
      assertPermission(actor, Permission.MANAGE_ADMINS);
    }

    employee.shiftId = shift._id as Types.ObjectId;
    await employee.save();
    return { message: 'Shift assigned to employee', employeeUid, shift: this.toResponse(shift) };
  }

  async unassign(employeeUid: string, actor: AuthenticatedRequestUser) {
    assertPermission(actor, Permission.MANAGE_SCHEDULES);
    const employee = await this.employees.findOne({ uid: employeeUid }).exec();
    if (!employee) throw new NotFoundException('Employee profile not found');
    if (employee.roles.includes(UserRole.SUPERADMIN)) {
      assertPermission(actor, Permission.MANAGE_ADMINS);
    }

    employee.shiftId = null;
    await employee.save();
    return { message: 'Shift unassigned from employee', employeeUid };
  }

  private async findShift(id: string) {
    if (!isValidObjectId(id)) throw new NotFoundException('Shift not found');
    const shift = await this.shifts.findById(id).exec();
    if (!shift) throw new NotFoundException('Shift not found');
    return shift;
  }

  private normalizeAndValidate(input: Partial<CreateShiftInput>, existing?: Shift) {
    const name = (input.name ?? existing?.name ?? '').trim();
    if (!name) throw new ConflictException('name is required');

    const startTime = this.normalizeTimeString(
      input.startTime ?? input.clockIn ?? existing?.startTime,
      'startTime',
    );
    const endTime = this.normalizeTimeString(
      input.endTime ?? input.clockOut ?? existing?.endTime,
      'endTime',
    );
    const breakStart = this.normalizeTimeString(
      input.breakStart ?? existing?.breakStart ?? '13:00',
      'breakStart',
    );

    const allowedBreakMinutes =
      input.allowedBreakMinutes ??
      input.breakDurationMinutes ??
      existing?.allowedBreakMinutes ??
      60;
    if (!Number.isInteger(allowedBreakMinutes) || allowedBreakMinutes < 0 || allowedBreakMinutes > 480) {
      throw new ConflictException('allowedBreakMinutes must be a non-negative integer');
    }

    const gracePeriodMinutes =
      input.gracePeriodMinutes ??
      input.graceMinutes ??
      existing?.gracePeriodMinutes ??
      0;
    if (!Number.isInteger(gracePeriodMinutes) || gracePeriodMinutes < 0 || gracePeriodMinutes > 240) {
      throw new ConflictException('gracePeriodMinutes must be a non-negative integer');
    }

    const halfDayAfterLateDays =
      input.halfDayAfterLateDays ?? existing?.halfDayAfterLateDays ?? 3;
    if (!Number.isInteger(halfDayAfterLateDays) || halfDayAfterLateDays < 1 || halfDayAfterLateDays > 31) {
      throw new ConflictException('halfDayAfterLateDays must be between 1 and 31');
    }

    const rawDays = input.workingDays ?? existing?.workingDays ?? [
      'monday',
      'tuesday',
      'wednesday',
      'thursday',
      'friday',
    ];
    const workingDays = [
      ...new Set(
        rawDays
          .map((day) => String(day).trim().toLowerCase())
          .filter((day): day is (typeof VALID_WEEKDAYS)[number] =>
            (VALID_WEEKDAYS as readonly string[]).includes(day),
          ),
      ),
    ];
    if (workingDays.length === 0) {
      throw new ConflictException('Select at least one working day');
    }

    let requiredMinutes = input.requiredMinutes;
    if (requiredMinutes === undefined) {
      const startTotal = this.toMinutes(startTime);
      let endTotal = this.toMinutes(endTime);
      if (endTotal <= startTotal) {
        endTotal += 24 * 60;
      }
      requiredMinutes = Math.max(1, endTotal - startTotal - allowedBreakMinutes);
    }
    if (!Number.isInteger(requiredMinutes) || requiredMinutes < 1) {
      throw new ConflictException('requiredMinutes must be a positive integer');
    }

    return {
      name,
      startTime,
      endTime,
      breakStart,
      requiredMinutes,
      allowedBreakMinutes,
      gracePeriodMinutes,
      halfDayAfterLateDays,
      workingDays,
      isDefault: input.isDefault ?? existing?.isDefault ?? false,
      isActive: input.isActive ?? existing?.isActive ?? true,
    };
  }

  private normalizeTimeString(value: unknown, fieldName: string): string {
    if (typeof value !== 'string') {
      throw new ConflictException(`${fieldName} must use HH:mm format`);
    }
    const trimmed = value.trim();
    const match = /^(\d{1,2}):([0-5]\d)(?::[0-5]\d)?$/.exec(trimmed);
    if (!match) {
      throw new ConflictException(`${fieldName} must use HH:mm format`);
    }
    const hour = Number(match[1]);
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
      throw new ConflictException(`${fieldName} must use HH:mm format`);
    }
    return `${String(hour).padStart(2, '0')}:${match[2]}`;
  }

  private toMinutes(time: string): number {
    const [h, m] = time.split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  }

  private toResponse(shift: Shift & { _id?: Types.ObjectId }) {
    const workingDays =
      Array.isArray(shift.workingDays) && shift.workingDays.length > 0
        ? shift.workingDays
        : ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'];
    return {
      id: shift._id ? String(shift._id) : undefined,
      _id: shift._id,
      name: shift.name,
      startTime: shift.startTime,
      endTime: shift.endTime,
      clockIn: shift.startTime,
      clockOut: shift.endTime,
      breakStart: shift.breakStart ?? '13:00',
      requiredMinutes: shift.requiredMinutes,
      allowedBreakMinutes: shift.allowedBreakMinutes,
      breakDurationMinutes: shift.allowedBreakMinutes,
      gracePeriodMinutes: shift.gracePeriodMinutes,
      graceMinutes: shift.gracePeriodMinutes,
      halfDayAfterLateDays: shift.halfDayAfterLateDays ?? 3,
      workingDays,
      isDefault: Boolean(shift.isDefault),
      isActive: Boolean(shift.isActive),
    };
  }
}
