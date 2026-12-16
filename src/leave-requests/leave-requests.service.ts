import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AttendancePolicy, DefaultLeaveQuotas, EmployeeStatus, HalfDayPeriod, LeaveRequestStatus, LeaveReviewStatus, LeaveType, UserRole, Weekday } from '../common/enums/hrms.enums';
import { CompanySettings } from '../company-settings/schemas/company-settings.schema';
import { Employee } from '../employees/schemas/employee.schema';
import { LeaveBalance } from './schemas/leave-balance.schema';
import { LeavePolicy } from './schemas/leave-policy.schema';
import { LeaveRequest } from './schemas/leave-request.schema';
import type { AuthenticatedRequestUser } from '../auth/auth.types';
import { assertPermission, hasPermission, Permission } from '../auth/permissions';

export interface CreateLeaveRequestInput {
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  reason: string;
  isHalfDay?: boolean;
  halfDayPeriod?: HalfDayPeriod | null;
}

export interface ReviewLeaveRequestInput {
  status: LeaveReviewStatus;
  reviewNote?: string;
}

export interface UpdateLeavePolicyInput {
  annualQuota?: number;
  label?: string;
  description?: string;
  isActive?: boolean;
}

export interface AdjustLeaveBalanceInput {
  year?: number;
  leaveType: LeaveType;
  adjustmentDays: number;
  note?: string;
}

const MS_PER_DAY = 86_400_000;
const LEAVE_TYPE_ORDER: LeaveType[] = [
  LeaveType.ANNUAL,
  LeaveType.SICK,
  LeaveType.MOURNING,
  LeaveType.PATERNAL,
  LeaveType.UNPAID,
];
const HALF_DAY_PERIODS: HalfDayPeriod[] = [
  HalfDayPeriod.FIRST_HALF,
  HalfDayPeriod.SECOND_HALF,
];

const WEEKDAY_TO_INDEX: Record<Weekday, number> = {
  [Weekday.SUNDAY]: 0,
  [Weekday.MONDAY]: 1,
  [Weekday.TUESDAY]: 2,
  [Weekday.WEDNESDAY]: 3,
  [Weekday.THURSDAY]: 4,
  [Weekday.FRIDAY]: 5,
  [Weekday.SATURDAY]: 6,
};

function roundHalfDays(value: number): number {
  return Math.round(value * 2) / 2;
}

function toUtcIsoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

@Injectable()
export class LeaveRequestsService {
  constructor(
    @InjectModel(LeaveRequest.name) private readonly leaveRequests: Model<LeaveRequest>,
    @InjectModel(LeavePolicy.name) private readonly leavePolicies: Model<LeavePolicy>,
    @InjectModel(LeaveBalance.name) private readonly leaveBalances: Model<LeaveBalance>,
    @InjectModel(Employee.name) private readonly employees: Model<Employee>,
    @InjectModel(CompanySettings.name) private readonly companySettings: Model<CompanySettings>,
  ) {}

  async getSandwichPolicy(actor: AuthenticatedRequestUser): Promise<Record<string, unknown>> {
    if (!hasPermission(actor, Permission.APPLY_LEAVE) && !hasPermission(actor, Permission.MANAGE_LEAVE)) {
      throw new ForbiddenException('Permission denied: leave policy access requires apply_leave or manage_leave');
    }
    const workweek = await this.getWorkweekPolicy();
    return {
      enabled: workweek.sandwichLeaveEnabled,
      weeklyOffDay: workweek.weeklyOffDay,
      workingDays: workweek.workingDays,
    };
  }

  async updateSandwichPolicy(
    input: { enabled: boolean },
    actor: AuthenticatedRequestUser,
  ): Promise<Record<string, unknown>> {
    this.assertAdmin(actor);
    this.assertNotImpersonating(actor);
    if (typeof input?.enabled !== 'boolean') {
      throw new ConflictException('enabled must be a boolean');
    }

    const existing = await this.companySettings.findOne({ key: 'default' }).exec();
    if (existing) {
      existing.sandwichLeaveEnabled = input.enabled;
      await existing.save();
      return {
        enabled: existing.sandwichLeaveEnabled,
        weeklyOffDay: existing.weeklyOffDay,
        workingDays: existing.workingDays,
      };
    }

    try {
      const created = await this.companySettings.create({
        key: 'default',
        companyName: 'Ainaap Studio',
        tagline: 'People workspace',
        workingDays: [
          Weekday.SUNDAY,
          Weekday.MONDAY,
          Weekday.TUESDAY,
          Weekday.WEDNESDAY,
          Weekday.THURSDAY,
          Weekday.FRIDAY,
        ],
        weeklyOffDay: Weekday.SATURDAY,
        timezone: 'Asia/Kathmandu',
        defaultClockInTime: '11:00',
        defaultClockOutTime: '17:00',
        breakStartTime: '14:30',
        breakDurationMinutes: AttendancePolicy.BREAK_DURATION_MINUTES,
        gracePeriodMinutes: AttendancePolicy.GRACE_MINUTES,
        halfDayAfterLateDays: AttendancePolicy.HALF_DAY_AFTER_LATE_DAYS,
        leaveYearResetMonth: 1,
        leaveYearResetDay: 1,
        allowHalfDayLeave: true,
        requireLeaveReason: true,
        sandwichLeaveEnabled: input.enabled,
      });
      return {
        enabled: created.sandwichLeaveEnabled,
        weeklyOffDay: created.weeklyOffDay,
        workingDays: created.workingDays,
      };
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        const retried = await this.companySettings.findOne({ key: 'default' }).exec();
        if (retried) {
          retried.sandwichLeaveEnabled = input.enabled;
          await retried.save();
          return {
            enabled: retried.sandwichLeaveEnabled,
            weeklyOffDay: retried.weeklyOffDay,
            workingDays: retried.workingDays,
          };
        }
      }
      throw error;
    }
  }

  async listPolicies(actor: AuthenticatedRequestUser): Promise<Record<string, unknown>[]> {
    if (!hasPermission(actor, Permission.APPLY_LEAVE) && !hasPermission(actor, Permission.MANAGE_LEAVE)) {
      throw new ForbiddenException('Permission denied: leave policy access requires apply_leave or manage_leave');
    }
    const policies = await this.ensurePoliciesExist();
    return policies.map((policy) => this.toPolicyResponse(policy));
  }

  async updatePolicy(
    leaveType: string,
    input: UpdateLeavePolicyInput,
    actor: AuthenticatedRequestUser,
  ): Promise<Record<string, unknown>> {
    this.assertAdmin(actor);
    this.assertNotImpersonating(actor);
    if (!LEAVE_TYPE_ORDER.includes(leaveType as LeaveType)) {
      throw new ConflictException(`leaveType must be one of: ${LEAVE_TYPE_ORDER.join(', ')}`);
    }
    const validLeaveType = leaveType as LeaveType;
    await this.ensurePoliciesExist();
    const policy = await this.leavePolicies.findOne({ leaveType: validLeaveType }).exec();
    if (!policy) throw new NotFoundException('Leave policy not found');

    if (input.annualQuota !== undefined) {
      if (!Number.isInteger(input.annualQuota) || input.annualQuota < 0 || input.annualQuota > 365) {
        throw new ConflictException('annualQuota must be an integer between 0 and 365');
      }
      policy.annualQuota = input.annualQuota;
    }
    if (input.label !== undefined) {
      if (typeof input.label !== 'string' || !input.label.trim() || input.label.trim().length > 100) {
        throw new ConflictException('label must be a non-empty string up to 100 characters');
      }
      policy.label = input.label.trim();
    }
    if (input.description !== undefined) {
      if (typeof input.description !== 'string' || input.description.length > 500) {
        throw new ConflictException('description must be a string up to 500 characters');
      }
      policy.description = input.description.trim();
    }
    if (input.isActive !== undefined) {
      if (typeof input.isActive !== 'boolean') {
        throw new ConflictException('isActive must be a boolean');
      }
      policy.isActive = input.isActive;
    }

    await policy.save();
    return this.toPolicyResponse(policy);
  }

  async getMyBalances(
    actor: AuthenticatedRequestUser,
    yearParam?: number,
  ): Promise<Record<string, unknown>> {
    if (!hasPermission(actor, Permission.APPLY_LEAVE) && !hasPermission(actor, Permission.MANAGE_LEAVE)) {
      throw new ForbiddenException('Permission denied: leave balance access requires apply_leave or manage_leave');
    }
    const year = this.normalizeYear(yearParam);
    const employee = await this.findEmployee(actor.uid);
    const [policies, workweek] = await Promise.all([
      this.ensurePoliciesExist(),
      this.getWorkweekPolicy(),
    ]);
    return this.buildEmployeeBalanceReport(employee, year, policies, workweek);
  }

  async getTeamBalances(
    actor: AuthenticatedRequestUser,
    yearParam?: number,
  ): Promise<Record<string, unknown>> {
    this.assertAdmin(actor);
    const year = this.normalizeYear(yearParam);
    const [policies, workweek] = await Promise.all([
      this.ensurePoliciesExist(),
      this.getWorkweekPolicy(),
    ]);
    const activeEmployees = await this.employees
      .find({ status: EmployeeStatus.ACTIVE, roles: { $ne: UserRole.SUPERADMIN } })
      .sort({ name: 1 })
      .exec();

    const employeeIds = activeEmployees.map((emp) => emp._id);
    const yearStart = new Date(Date.UTC(year, 0, 1, 0, 0, 0, 0));
    const yearEnd = new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999));

    const [adjustments, yearRequests] = await Promise.all([
      this.leaveBalances.find({ employeeId: { $in: employeeIds }, year }).lean().exec(),
      this.leaveRequests
        .find({
          employeeId: { $in: employeeIds },
          status: { $in: [LeaveRequestStatus.PENDING, LeaveRequestStatus.APPROVED] },
          startDate: { $lte: yearEnd },
          endDate: { $gte: yearStart },
        })
        .lean()
        .exec(),
    ]);

    const employees = activeEmployees.map((emp) => {
      const empId = emp._id.toString();
      const empAdjustments = adjustments.filter((item) => item.employeeId.toString() === empId);
      const empRequests = yearRequests.filter((item) => item.employeeId.toString() === empId);
      return this.formatBalanceReport(emp, year, policies, empAdjustments, empRequests, workweek);
    });

    return {
      year,
      resetsOn: `${year + 1}-01-01`,
      resetPolicy: 'Annual reset on January 1',
      sandwichPolicy: {
        enabled: workweek.sandwichLeaveEnabled,
        weeklyOffDay: workweek.weeklyOffDay,
        workingDays: workweek.workingDays,
      },
      policies: policies.map((policy) => this.toPolicyResponse(policy)),
      employees,
    };
  }

  async adjustEmployeeBalance(
    uid: string,
    input: AdjustLeaveBalanceInput,
    actor: AuthenticatedRequestUser,
  ): Promise<Record<string, unknown>> {
    this.assertAdmin(actor);
    this.assertNotImpersonating(actor);

    if (!input || !LEAVE_TYPE_ORDER.includes(input.leaveType)) {
      throw new ConflictException(`leaveType must be one of: ${LEAVE_TYPE_ORDER.join(', ')}`);
    }
    if (
      typeof input.adjustmentDays !== 'number' ||
      !Number.isFinite(input.adjustmentDays) ||
      Math.round(input.adjustmentDays * 2) !== input.adjustmentDays * 2 ||
      input.adjustmentDays < -365 ||
      input.adjustmentDays > 365
    ) {
      throw new ConflictException('adjustmentDays must be a valid 0.5-day increment between -365 and 365');
    }
    if (input.note !== undefined && (typeof input.note !== 'string' || input.note.length > 500)) {
      throw new ConflictException('note must be a string up to 500 characters');
    }

    const year = this.normalizeYear(input.year);
    const employee = await this.findEmployee(uid);
    const reviewer = await this.findEmployee(actor.uid);
    const [policies, workweek] = await Promise.all([
      this.ensurePoliciesExist(),
      this.getWorkweekPolicy(),
    ]);
    const policy = policies.find((item) => item.leaveType === input.leaveType);
    const baseQuota = policy?.annualQuota ?? DefaultLeaveQuotas[input.leaveType].days;

    if (baseQuota + input.adjustmentDays < 0) {
      throw new ConflictException('Resulting allocated leave days cannot be negative');
    }

    const report = await this.buildEmployeeBalanceReport(employee, year, policies, workweek);
    const currentCategory = (report.balances as Array<Record<string, unknown>>).find(
      (item) => item.leaveType === input.leaveType,
    );
    const usedDays = Number(currentCategory?.usedDays ?? 0);
    if (baseQuota + input.adjustmentDays < usedDays) {
      throw new ConflictException(
        `Allocated days (${baseQuota + input.adjustmentDays}) cannot be less than already approved leave (${usedDays} days)`,
      );
    }

    await this.leaveBalances.findOneAndUpdate(
      { employeeId: employee._id, year, leaveType: input.leaveType },
      {
        $set: {
          adjustmentDays: input.adjustmentDays,
          note: input.note?.trim() || null,
          updatedBy: reviewer._id,
        },
      },
      { upsert: true, new: true },
    ).exec();

    return this.buildEmployeeBalanceReport(employee, year, policies, workweek);
  }

  async create(input: CreateLeaveRequestInput, actor: AuthenticatedRequestUser): Promise<Record<string, unknown>> {
    assertPermission(actor, Permission.APPLY_LEAVE);
    this.assertNotImpersonating(actor);
    const parsed = this.validateInput(input);
    const employee = await this.findEmployee(actor.uid);
    const [policies, workweek] = await Promise.all([
      this.ensurePoliciesExist(),
      this.getWorkweekPolicy(),
    ]);

    await this.assertNoOverlap(
      employee._id,
      parsed.startDate,
      parsed.endDate,
      parsed.isHalfDay,
      parsed.halfDayPeriod,
    );

    const duration = await this.computeLeaveDuration(
      employee._id,
      parsed.startDate,
      parsed.endDate,
      parsed.isHalfDay,
      workweek,
    );

    await this.assertSufficientBalance(
      employee._id,
      input.leaveType,
      parsed.startDate,
      parsed.endDate,
      parsed.isHalfDay,
      duration.totalDays,
      'apply',
      policies,
    );

    const created = await this.leaveRequests.create({
      employeeId: employee._id,
      leaveType: input.leaveType,
      startDate: parsed.startDate,
      endDate: parsed.endDate,
      totalDays: duration.totalDays,
      sandwichDays: duration.sandwichDays,
      sandwichDates: duration.sandwichDates,
      isHalfDay: parsed.isHalfDay,
      halfDayPeriod: parsed.halfDayPeriod,
      reason: input.reason.trim(),
      status: LeaveRequestStatus.PENDING,
    });

    const populated = await this.leaveRequests
      .findById(created._id)
      .populate('employeeId', 'uid employeeCode name email')
      .populate('reviewedBy', 'uid name email')
      .exec();
    return this.toResponse(populated ?? created);
  }

  async list(actor: AuthenticatedRequestUser): Promise<Record<string, unknown>[]> {
    const query = hasPermission(actor, Permission.MANAGE_LEAVE)
      ? {}
      : { employeeId: (await this.findEmployee(actor.uid))._id };
    const requests = await this.leaveRequests
      .find(query)
      .sort({ createdAt: -1 })
      .populate('employeeId', 'uid employeeCode name email')
      .populate('reviewedBy', 'uid name email')
      .exec();
    return requests.map((request) => this.toResponse(request));
  }

  async getById(id: string, actor: AuthenticatedRequestUser): Promise<Record<string, unknown>> {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Leave request not found');
    const request = await this.leaveRequests
      .findById(id)
      .populate('employeeId', 'uid employeeCode name email')
      .populate('reviewedBy', 'uid name email')
      .exec();
    if (!request) throw new NotFoundException('Leave request not found');
    await this.assertRequestAccess(request.employeeId, actor);
    return this.toResponse(request);
  }

  async updateOwn(
    id: string,
    input: Partial<CreateLeaveRequestInput>,
    actor: AuthenticatedRequestUser,
  ): Promise<Record<string, unknown>> {
    this.assertNotImpersonating(actor);
    const request = await this.findRequest(id);
    await this.assertOwner(request.employeeId, actor);
    if (request.status !== LeaveRequestStatus.PENDING) {
      throw new ConflictException('Only pending leave requests can be edited');
    }

    const nextIsHalfDay = input.isHalfDay !== undefined ? Boolean(input.isHalfDay) : Boolean(request.isHalfDay);
    const nextHalfDayPeriod = nextIsHalfDay
      ? (input.halfDayPeriod !== undefined ? input.halfDayPeriod : request.halfDayPeriod ?? null)
      : null;

    const merged: CreateLeaveRequestInput = {
      leaveType: (input.leaveType ?? request.leaveType) as LeaveType,
      startDate: input.startDate ?? request.startDate.toISOString(),
      endDate: nextIsHalfDay
        ? (input.endDate ?? input.startDate ?? request.startDate.toISOString())
        : (input.endDate ?? request.endDate.toISOString()),
      reason: input.reason ?? request.reason,
      isHalfDay: nextIsHalfDay,
      halfDayPeriod: nextHalfDayPeriod,
    };
    const parsed = this.validateInput(merged);
    const [policies, workweek] = await Promise.all([
      this.ensurePoliciesExist(),
      this.getWorkweekPolicy(),
    ]);

    await this.assertNoOverlap(
      request.employeeId,
      parsed.startDate,
      parsed.endDate,
      parsed.isHalfDay,
      parsed.halfDayPeriod,
      request._id,
    );

    const duration = await this.computeLeaveDuration(
      request.employeeId,
      parsed.startDate,
      parsed.endDate,
      parsed.isHalfDay,
      workweek,
      request._id,
    );

    await this.assertSufficientBalance(
      request.employeeId,
      merged.leaveType,
      parsed.startDate,
      parsed.endDate,
      parsed.isHalfDay,
      duration.totalDays,
      'apply',
      policies,
      request._id,
    );

    request.leaveType = merged.leaveType;
    request.startDate = parsed.startDate;
    request.endDate = parsed.endDate;
    request.totalDays = duration.totalDays;
    request.sandwichDays = duration.sandwichDays;
    request.sandwichDates = duration.sandwichDates;
    request.isHalfDay = parsed.isHalfDay;
    request.halfDayPeriod = parsed.halfDayPeriod;
    request.reason = merged.reason.trim();
    await request.save();

    const populated = await this.leaveRequests
      .findById(request._id)
      .populate('employeeId', 'uid employeeCode name email')
      .populate('reviewedBy', 'uid name email')
      .exec();
    return this.toResponse(populated ?? request);
  }

  async cancelOwn(id: string, actor: AuthenticatedRequestUser): Promise<{ message: string }> {
    this.assertNotImpersonating(actor);
    const request = await this.findRequest(id);
    await this.assertOwner(request.employeeId, actor);
    if (request.status !== LeaveRequestStatus.PENDING) {
      throw new ConflictException('Only pending leave requests can be cancelled');
    }
    request.status = LeaveRequestStatus.CANCELLED;
    await request.save();
    return { message: 'Leave request cancelled' };
  }

  async review(
    id: string,
    input: ReviewLeaveRequestInput | LeaveReviewStatus,
    actor: AuthenticatedRequestUser,
  ): Promise<Record<string, unknown>> {
    this.assertAdmin(actor);
    this.assertNotImpersonating(actor);

    const status = typeof input === 'string' ? input : input?.status;
    const reviewNote = typeof input === 'string' ? undefined : input?.reviewNote;

    if (status !== LeaveRequestStatus.APPROVED && status !== LeaveRequestStatus.REJECTED) {
      throw new ConflictException('status must be approved or rejected');
    }
    if (reviewNote !== undefined && (typeof reviewNote !== 'string' || reviewNote.length > 1000)) {
      throw new ConflictException('reviewNote must be a string up to 1000 characters');
    }

    const request = await this.findRequest(id);
    const reviewer = await this.findEmployee(actor.uid);
    if (request.employeeId.toString() === reviewer._id.toString()) {
      throw new ForbiddenException('You cannot review your own leave request');
    }
    if (request.status !== LeaveRequestStatus.PENDING) {
      throw new ConflictException('Only pending leave requests can be reviewed');
    }

    if (status === LeaveRequestStatus.APPROVED) {
      const policies = await this.ensurePoliciesExist();
      const effectiveDays =
        typeof request.totalDays === 'number' && request.totalDays >= 0.5
          ? request.totalDays
          : request.isHalfDay
            ? 0.5
            : this.calculateInclusiveDays(request.startDate, request.endDate);
      await this.assertSufficientBalance(
        request.employeeId,
        request.leaveType,
        request.startDate,
        request.endDate,
        Boolean(request.isHalfDay),
        effectiveDays,
        'approve',
        policies,
        request._id,
      );
    }

    request.status = status;
    request.reviewedBy = reviewer._id;
    request.reviewedAt = new Date();
    request.reviewNote = reviewNote?.trim() || null;
    await request.save();

    const populated = await this.leaveRequests
      .findById(request._id)
      .populate('employeeId', 'uid employeeCode name email')
      .populate('reviewedBy', 'uid name email')
      .exec();
    return this.toResponse(populated ?? request);
  }

  private async getWorkweekPolicy(): Promise<{
    workingDays: Weekday[];
    workingDayIndices: Set<number>;
    weeklyOffDay: Weekday;
    sandwichLeaveEnabled: boolean;
  }> {
    const doc = await this.companySettings.findOne({ key: 'default' }).lean().exec();
    const workingDays: Weekday[] =
      doc?.workingDays && doc.workingDays.length > 0
        ? doc.workingDays
        : [
            Weekday.SUNDAY,
            Weekday.MONDAY,
            Weekday.TUESDAY,
            Weekday.WEDNESDAY,
            Weekday.THURSDAY,
            Weekday.FRIDAY,
          ];
    const weeklyOffDay = doc?.weeklyOffDay ?? Weekday.SATURDAY;
    const sandwichLeaveEnabled = doc?.sandwichLeaveEnabled ?? true;
    const workingDayIndices = new Set(
      workingDays.map((day) => WEEKDAY_TO_INDEX[day]).filter((idx) => idx !== undefined),
    );
    return { workingDays, workingDayIndices, weeklyOffDay, sandwichLeaveEnabled };
  }

  private async computeLeaveDuration(
    employeeId: Types.ObjectId,
    startDate: Date,
    endDate: Date,
    isHalfDay: boolean,
    workweek: {
      workingDayIndices: Set<number>;
      sandwichLeaveEnabled: boolean;
    },
    excludeRequestId?: Types.ObjectId,
  ): Promise<{ totalDays: number; sandwichDays: number; sandwichDates: string[] }> {
    if (isHalfDay) {
      return { totalDays: 0.5, sandwichDays: 0, sandwichDates: [] };
    }

    const startUtc = Date.UTC(
      startDate.getUTCFullYear(),
      startDate.getUTCMonth(),
      startDate.getUTCDate(),
    );
    const endUtc = Date.UTC(
      endDate.getUTCFullYear(),
      endDate.getUTCMonth(),
      endDate.getUTCDate(),
    );

    const workingDates: string[] = [];
    const internalOffDates: string[] = [];

    for (let cursor = startUtc; cursor <= endUtc; cursor += MS_PER_DAY) {
      const dayOfWeek = new Date(cursor).getUTCDay();
      const iso = toUtcIsoDate(cursor);
      if (workweek.workingDayIndices.has(dayOfWeek)) {
        workingDates.push(iso);
      } else {
        internalOffDates.push(iso);
      }
    }

    if (!workweek.sandwichLeaveEnabled) {
      if (workingDates.length === 0) {
        throw new ConflictException('Selected dates fall entirely on weekly off days');
      }
      return {
        totalDays: workingDates.length,
        sandwichDays: 0,
        sandwichDates: [],
      };
    }

    // Check adjacent full-day leave requests within a 4-day window before startDate and after endDate
    const windowStart = new Date(startUtc - 4 * MS_PER_DAY);
    const windowEnd = new Date(endUtc + 4 * MS_PER_DAY + (MS_PER_DAY - 1));
    const nearbyRequests = await this.leaveRequests
      .find({
        ...(excludeRequestId ? { _id: { $ne: excludeRequestId } } : {}),
        employeeId,
        isHalfDay: { $ne: true },
        status: { $in: [LeaveRequestStatus.PENDING, LeaveRequestStatus.APPROVED] },
        startDate: { $lte: windowEnd },
        endDate: { $gte: windowStart },
      })
      .select('startDate endDate')
      .lean()
      .exec();

    const coveredByOther = new Set<string>();
    for (const req of nearbyRequests) {
      const rStart = Date.UTC(
        new Date(req.startDate).getUTCFullYear(),
        new Date(req.startDate).getUTCMonth(),
        new Date(req.startDate).getUTCDate(),
      );
      const rEnd = Date.UTC(
        new Date(req.endDate).getUTCFullYear(),
        new Date(req.endDate).getUTCMonth(),
        new Date(req.endDate).getUTCDate(),
      );
      for (let c = rStart; c <= rEnd; c += MS_PER_DAY) {
        coveredByOther.add(toUtcIsoDate(c));
      }
    }

    const bridgedOffDates: string[] = [];
    // Backward check: contiguous off-days immediately preceding startUtc, ending at another leave day
    const backwardGap: string[] = [];
    for (let step = 1; step <= 3; step += 1) {
      const checkMs = startUtc - step * MS_PER_DAY;
      const iso = toUtcIsoDate(checkMs);
      if (coveredByOther.has(iso)) {
        if (backwardGap.length > 0) bridgedOffDates.push(...backwardGap);
        break;
      }
      const dow = new Date(checkMs).getUTCDay();
      if (!workweek.workingDayIndices.has(dow)) {
        backwardGap.push(iso);
      } else {
        break;
      }
    }

    // Forward check: contiguous off-days immediately following endUtc, ending at another leave day
    const forwardGap: string[] = [];
    for (let step = 1; step <= 3; step += 1) {
      const checkMs = endUtc + step * MS_PER_DAY;
      const iso = toUtcIsoDate(checkMs);
      if (coveredByOther.has(iso)) {
        if (forwardGap.length > 0) bridgedOffDates.push(...forwardGap);
        break;
      }
      const dow = new Date(checkMs).getUTCDay();
      if (!workweek.workingDayIndices.has(dow)) {
        forwardGap.push(iso);
      } else {
        break;
      }
    }

    if (workingDates.length === 0 && bridgedOffDates.length === 0) {
      throw new ConflictException('Selected dates fall entirely on weekly off days');
    }

    const sandwichDates = Array.from(new Set([...internalOffDates, ...bridgedOffDates])).sort();
    const sandwichDays = sandwichDates.length;
    const totalDays = workingDates.length + sandwichDays;

    return { totalDays, sandwichDays, sandwichDates };
  }

  private async ensurePoliciesExist(): Promise<Array<LeavePolicy & { _id: Types.ObjectId }>> {
    const existing = await this.leavePolicies.find().exec();
    const existingTypes = new Set(existing.map((item) => item.leaveType));

    for (const leaveType of LEAVE_TYPE_ORDER) {
      if (existingTypes.has(leaveType)) continue;
      const defaults = DefaultLeaveQuotas[leaveType];
      try {
        await this.leavePolicies.create({
          leaveType,
          label: defaults.label,
          annualQuota: defaults.days,
          description: defaults.description,
          isActive: true,
        });
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
      }
    }

    const all = await this.leavePolicies.find().exec();
    return all.sort(
      (left, right) => LEAVE_TYPE_ORDER.indexOf(left.leaveType) - LEAVE_TYPE_ORDER.indexOf(right.leaveType),
    ) as Array<LeavePolicy & { _id: Types.ObjectId }>;
  }

  private async buildEmployeeBalanceReport(
    employee: Employee & { _id: Types.ObjectId },
    year: number,
    policies: Array<LeavePolicy & { _id: Types.ObjectId }>,
    workweek: {
      workingDays: Weekday[];
      weeklyOffDay: Weekday;
      sandwichLeaveEnabled: boolean;
    },
  ): Promise<Record<string, unknown>> {
    const yearStart = new Date(Date.UTC(year, 0, 1, 0, 0, 0, 0));
    const yearEnd = new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999));

    const [adjustments, yearRequests] = await Promise.all([
      this.leaveBalances.find({ employeeId: employee._id, year }).lean().exec(),
      this.leaveRequests
        .find({
          employeeId: employee._id,
          status: { $in: [LeaveRequestStatus.PENDING, LeaveRequestStatus.APPROVED] },
          startDate: { $lte: yearEnd },
          endDate: { $gte: yearStart },
        })
        .lean()
        .exec(),
    ]);

    return this.formatBalanceReport(employee, year, policies, adjustments, yearRequests, workweek);
  }

  private formatBalanceReport(
    employee: Employee & { _id: Types.ObjectId },
    year: number,
    policies: Array<LeavePolicy & { _id: Types.ObjectId }>,
    adjustments: Array<{ leaveType: LeaveType; adjustmentDays: number; note?: string | null }>,
    yearRequests: Array<{
      leaveType: LeaveType;
      startDate: Date;
      endDate: Date;
      totalDays?: number;
      status: LeaveRequestStatus;
      isHalfDay?: boolean;
    }>,
    workweek: {
      workingDays: Weekday[];
      weeklyOffDay: Weekday;
      sandwichLeaveEnabled: boolean;
    },
  ): Record<string, unknown> {
    const balances = LEAVE_TYPE_ORDER.map((leaveType) => {
      const policy = policies.find((item) => item.leaveType === leaveType);
      const defaults = DefaultLeaveQuotas[leaveType];
      const adjustment = adjustments.find((item) => item.leaveType === leaveType);
      const baseQuotaDays = policy?.annualQuota ?? defaults.days;
      const adjustmentDays = adjustment?.adjustmentDays ?? 0;
      const allocatedDays = Math.max(0, roundHalfDays(baseQuotaDays + adjustmentDays));

      const typeRequests = yearRequests.filter((req) => req.leaveType === leaveType);
      const usedDays = roundHalfDays(
        typeRequests
          .filter((req) => req.status === LeaveRequestStatus.APPROVED)
          .reduce((sum, req) => sum + this.countRequestDaysInYear(req, year), 0),
      );
      const pendingDays = roundHalfDays(
        typeRequests
          .filter((req) => req.status === LeaveRequestStatus.PENDING)
          .reduce((sum, req) => sum + this.countRequestDaysInYear(req, year), 0),
      );

      return {
        leaveType,
        label: policy?.label ?? defaults.label,
        description: policy?.description ?? defaults.description,
        isActive: policy?.isActive ?? true,
        baseQuotaDays,
        adjustmentDays,
        allocatedDays,
        usedDays,
        pendingDays,
        remainingDays: Math.max(0, roundHalfDays(allocatedDays - usedDays)),
        availableDays: Math.max(0, roundHalfDays(allocatedDays - usedDays - pendingDays)),
        adjustmentNote: adjustment?.note ?? null,
      };
    });

    const summary = balances.reduce(
      (acc, item) => ({
        totalAllocatedDays: roundHalfDays(acc.totalAllocatedDays + item.allocatedDays),
        totalUsedDays: roundHalfDays(acc.totalUsedDays + item.usedDays),
        totalPendingDays: roundHalfDays(acc.totalPendingDays + item.pendingDays),
        totalRemainingDays: roundHalfDays(acc.totalRemainingDays + item.remainingDays),
        totalAvailableDays: roundHalfDays(acc.totalAvailableDays + item.availableDays),
      }),
      {
        totalAllocatedDays: 0,
        totalUsedDays: 0,
        totalPendingDays: 0,
        totalRemainingDays: 0,
        totalAvailableDays: 0,
      },
    );

    return {
      year,
      resetsOn: `${year + 1}-01-01`,
      resetPolicy: 'Annual reset on January 1',
      sandwichPolicy: {
        enabled: workweek.sandwichLeaveEnabled,
        weeklyOffDay: workweek.weeklyOffDay,
        workingDays: workweek.workingDays,
      },
      employee: {
        _id: employee._id,
        uid: employee.uid,
        employeeCode: employee.employeeCode ?? null,
        name: employee.name,
        email: employee.email,
        designation: employee.designation ?? null,
      },
      summary,
      balances,
    };
  }

  private async assertNoOverlap(
    employeeId: Types.ObjectId,
    startDate: Date,
    endDate: Date,
    isHalfDay: boolean,
    halfDayPeriod: HalfDayPeriod | null,
    excludeRequestId?: Types.ObjectId,
  ): Promise<void> {
    const overlapping = await this.leaveRequests
      .find({
        ...(excludeRequestId ? { _id: { $ne: excludeRequestId } } : {}),
        employeeId,
        status: { $in: [LeaveRequestStatus.PENDING, LeaveRequestStatus.APPROVED] },
        startDate: { $lte: endDate },
        endDate: { $gte: startDate },
      })
      .lean()
      .exec();

    if (!overlapping.length) return;

    if (!isHalfDay) {
      throw new ConflictException('A pending or approved leave request overlaps these dates');
    }

    const hasConflictingHalfOrFull = overlapping.some(
      (existing) => !existing.isHalfDay || existing.halfDayPeriod === halfDayPeriod,
    );
    if (hasConflictingHalfOrFull) {
      const periodLabel = halfDayPeriod === HalfDayPeriod.FIRST_HALF ? 'first half' : 'second half';
      throw new ConflictException(
        `A pending or approved leave request already covers the ${periodLabel} of this date`,
      );
    }
  }

  private async assertSufficientBalance(
    employeeId: Types.ObjectId,
    leaveType: LeaveType,
    startDate: Date,
    endDate: Date,
    isHalfDay: boolean,
    totalRequestDays: number,
    mode: 'apply' | 'approve',
    policies: Array<LeavePolicy & { _id: Types.ObjectId }>,
    excludeRequestId?: Types.ObjectId,
  ): Promise<void> {
    const policy = policies.find((item) => item.leaveType === leaveType);
    const label = policy?.label ?? DefaultLeaveQuotas[leaveType].label;
    if (mode === 'apply' && policy && !policy.isActive) {
      throw new ConflictException(`${label} is currently disabled by company policy`);
    }

    const years = this.getLeaveYears(startDate, endDate);
    for (const year of years) {
      const requestedDays =
        years.length === 1
          ? totalRequestDays
          : this.countDaysInYear(startDate, endDate, year, isHalfDay);
      if (requestedDays <= 0) continue;

      const yearStart = new Date(Date.UTC(year, 0, 1, 0, 0, 0, 0));
      const yearEnd = new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999));

      const [adjustment, existingRequests] = await Promise.all([
        this.leaveBalances.findOne({ employeeId, year, leaveType }).lean().exec(),
        this.leaveRequests
          .find({
            ...(excludeRequestId ? { _id: { $ne: excludeRequestId } } : {}),
            employeeId,
            leaveType,
            status: { $in: [LeaveRequestStatus.PENDING, LeaveRequestStatus.APPROVED] },
            startDate: { $lte: yearEnd },
            endDate: { $gte: yearStart },
          })
          .lean()
          .exec(),
      ]);

      const baseQuota = policy?.annualQuota ?? DefaultLeaveQuotas[leaveType].days;
      const allocatedDays = Math.max(0, roundHalfDays(baseQuota + (adjustment?.adjustmentDays ?? 0)));
      const usedDays = roundHalfDays(
        existingRequests
          .filter((item) => item.status === LeaveRequestStatus.APPROVED)
          .reduce((sum, item) => sum + this.countRequestDaysInYear(item, year), 0),
      );
      const pendingDays = roundHalfDays(
        existingRequests
          .filter((item) => item.status === LeaveRequestStatus.PENDING)
          .reduce((sum, item) => sum + this.countRequestDaysInYear(item, year), 0),
      );

      const available =
        mode === 'approve'
          ? Math.max(0, roundHalfDays(allocatedDays - usedDays))
          : Math.max(0, roundHalfDays(allocatedDays - usedDays - pendingDays));

      if (requestedDays > available) {
        throw new ConflictException(
          `Insufficient ${label} balance for ${year}: ${available} day${available === 1 ? '' : 's'} available (${allocatedDays} allocated, ${usedDays} used, ${pendingDays} pending), but ${requestedDays} day${requestedDays === 1 ? '' : 's'} requested.`,
        );
      }
    }
  }

  private countRequestDaysInYear(
    req: { startDate: Date; endDate: Date; totalDays?: number; isHalfDay?: boolean },
    year: number,
  ): number {
    const start = new Date(req.startDate);
    const end = new Date(req.endDate);
    if (
      start.getUTCFullYear() === year &&
      end.getUTCFullYear() === year &&
      typeof req.totalDays === 'number' &&
      req.totalDays >= 0.5
    ) {
      return req.totalDays;
    }
    return this.countDaysInYear(start, end, year, Boolean(req.isHalfDay));
  }

  private async findEmployee(uid: string) {
    const employee = await this.employees.findOne({ uid }).exec();
    if (!employee || employee.status !== EmployeeStatus.ACTIVE) {
      throw new NotFoundException('Active employee not found');
    }
    return employee;
  }

  private async findRequest(id: string) {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Leave request not found');
    const request = await this.leaveRequests.findById(id).exec();
    if (!request) throw new NotFoundException('Leave request not found');
    return request;
  }

  private async assertRequestAccess(employeeId: unknown, actor: AuthenticatedRequestUser): Promise<void> {
    if (this.isAdmin(actor)) return;
    await this.assertOwner(employeeId, actor);
  }

  private async assertOwner(employeeId: unknown, actor: AuthenticatedRequestUser): Promise<void> {
    const employee = await this.findEmployee(actor.uid);
    const referencedId =
      employeeId && typeof employeeId === 'object' && '_id' in employeeId
        ? (employeeId as { _id: Types.ObjectId })._id
        : (employeeId as Types.ObjectId);
    if (referencedId?.toString() !== employee._id.toString()) {
      throw new ForbiddenException('You can only access your own leave requests');
    }
  }

  private isAdmin(actor: AuthenticatedRequestUser): boolean {
    return hasPermission(actor, Permission.MANAGE_LEAVE);
  }

  private assertAdmin(actor: AuthenticatedRequestUser): void {
    assertPermission(actor, Permission.MANAGE_LEAVE);
  }

  private assertNotImpersonating(actor: AuthenticatedRequestUser): void {
    if (actor.impersonatedBy) throw new ForbiddenException('An impersonated session is read-only');
  }

  private normalizeYear(yearParam?: number): number {
    const currentYear = new Date().getUTCFullYear();
    if (yearParam === undefined || yearParam === null) return currentYear;
    if (!Number.isInteger(yearParam) || yearParam < 2000 || yearParam > 2100) {
      throw new ConflictException('year must be a valid 4-digit year');
    }
    return yearParam;
  }

  private validateInput(input: CreateLeaveRequestInput): {
    startDate: Date;
    endDate: Date;
    totalDays: number;
    isHalfDay: boolean;
    halfDayPeriod: HalfDayPeriod | null;
  } {
    if (!input || !LEAVE_TYPE_ORDER.includes(input.leaveType)) {
      throw new ConflictException(`leaveType must be one of: ${LEAVE_TYPE_ORDER.join(', ')}`);
    }
    if (typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 2000) {
      throw new ConflictException('reason is required and must be at most 2000 characters');
    }

    const startDay = this.parseUtcCalendarDate(input.startDate);
    const endDay = this.parseUtcCalendarDate(input.endDate);
    if (!startDay || !endDay) {
      throw new ConflictException('startDate and endDate must be valid dates');
    }

    const startDate = new Date(Date.UTC(startDay.year, startDay.month - 1, startDay.day, 0, 0, 0, 0));
    const endDate = new Date(Date.UTC(endDay.year, endDay.month - 1, endDay.day, 23, 59, 59, 999));
    if (startDate > endDate) {
      throw new ConflictException('startDate must be on or before endDate');
    }

    const isHalfDay = Boolean(input.isHalfDay);
    if (isHalfDay) {
      const sameCalendarDay =
        startDay.year === endDay.year &&
        startDay.month === endDay.month &&
        startDay.day === endDay.day;
      if (!sameCalendarDay) {
        throw new ConflictException('Half-day leave must be requested for a single date');
      }
      if (!input.halfDayPeriod || !HALF_DAY_PERIODS.includes(input.halfDayPeriod)) {
        throw new ConflictException(`halfDayPeriod must be one of: ${HALF_DAY_PERIODS.join(', ')}`);
      }
      return {
        startDate,
        endDate,
        totalDays: 0.5,
        isHalfDay: true,
        halfDayPeriod: input.halfDayPeriod,
      };
    }

    const totalDays = this.calculateInclusiveDays(startDate, endDate);
    return {
      startDate,
      endDate,
      totalDays,
      isHalfDay: false,
      halfDayPeriod: null,
    };
  }

  private parseUtcCalendarDate(value: string): { year: number; month: number; day: number } | null {
    if (typeof value !== 'string' || !value.trim()) return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
    if (match) {
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      const candidate = new Date(Date.UTC(year, month - 1, day));
      if (
        candidate.getUTCFullYear() === year &&
        candidate.getUTCMonth() === month - 1 &&
        candidate.getUTCDate() === day
      ) {
        return { year, month, day };
      }
      return null;
    }

    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return null;
    return {
      year: parsed.getUTCFullYear(),
      month: parsed.getUTCMonth() + 1,
      day: parsed.getUTCDate(),
    };
  }

  private calculateInclusiveDays(startDate: Date, endDate: Date): number {
    const startUtc = Date.UTC(
      startDate.getUTCFullYear(),
      startDate.getUTCMonth(),
      startDate.getUTCDate(),
    );
    const endUtc = Date.UTC(
      endDate.getUTCFullYear(),
      endDate.getUTCMonth(),
      endDate.getUTCDate(),
    );
    return Math.max(1, Math.round((endUtc - startUtc) / MS_PER_DAY) + 1);
  }

  private countDaysInYear(
    startDate: Date,
    endDate: Date,
    year: number,
    isHalfDay = false,
  ): number {
    const startUtc = Date.UTC(
      startDate.getUTCFullYear(),
      startDate.getUTCMonth(),
      startDate.getUTCDate(),
    );
    const endUtc = Date.UTC(
      endDate.getUTCFullYear(),
      endDate.getUTCMonth(),
      endDate.getUTCDate(),
    );
    const yearStartUtc = Date.UTC(year, 0, 1);
    const yearEndUtc = Date.UTC(year, 11, 31);
    const overlapStart = Math.max(startUtc, yearStartUtc);
    const overlapEnd = Math.min(endUtc, yearEndUtc);
    if (overlapStart > overlapEnd) return 0;
    if (isHalfDay) return 0.5;
    return Math.round((overlapEnd - overlapStart) / MS_PER_DAY) + 1;
  }

  private getLeaveYears(startDate: Date, endDate: Date): number[] {
    const startYear = startDate.getUTCFullYear();
    const endYear = endDate.getUTCFullYear();
    const years: number[] = [];
    for (let year = startYear; year <= endYear; year += 1) {
      years.push(year);
    }
    return years;
  }

  private toPolicyResponse(policy: LeavePolicy & { _id?: Types.ObjectId }): Record<string, unknown> {
    return {
      _id: policy._id,
      leaveType: policy.leaveType,
      label: policy.label,
      annualQuota: policy.annualQuota,
      description: policy.description,
      isActive: policy.isActive,
    };
  }

  private toResponse(request: any): Record<string, unknown> {
    const startDate = new Date(request.startDate);
    const endDate = new Date(request.endDate);
    const isHalfDay = Boolean(request.isHalfDay);
    const totalDays =
      typeof request.totalDays === 'number' && request.totalDays >= 0.5
        ? request.totalDays
        : isHalfDay
          ? 0.5
          : this.calculateInclusiveDays(startDate, endDate);

    return {
      _id: request._id,
      employeeId: request.employeeId,
      leaveType: request.leaveType,
      startDate: request.startDate,
      endDate: request.endDate,
      totalDays,
      sandwichDays: typeof request.sandwichDays === 'number' ? request.sandwichDays : 0,
      sandwichDates: Array.isArray(request.sandwichDates) ? request.sandwichDates : [],
      isHalfDay,
      halfDayPeriod: isHalfDay ? (request.halfDayPeriod ?? null) : null,
      reason: request.reason,
      status: request.status,
      reviewedBy: request.reviewedBy ?? null,
      reviewNote: request.reviewNote ?? null,
      reviewedAt: request.reviewedAt ?? null,
      createdAt: request.createdAt,
      updatedAt: request.updatedAt,
    };
  }
}
