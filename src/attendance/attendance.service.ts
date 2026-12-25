import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { countBy } from 'lodash';
import { Model, Types } from 'mongoose';
import { AttendanceStatus, AttendancePolicy, LeaveRequestStatus, UserRole, type AttendanceStatus as AttendanceStatusValue } from '../common/enums/hrms.enums';
import {
  assertPermission,
  hasPermission,
  Permission,
  RolePermissions,
  type AuthenticatedRequestUser,
} from '../auth';
import {
  CompanySettingsPublicApi,
  type CompanySettingsSnapshot,
} from '../company-settings';
import { EmployeesPublicApi, type EmployeePublicRef } from '../employees';
import { Attendance } from './schemas/attendance.schema';
import { AttendanceCorrection } from '../attendance-corrections/schemas/attendance-correction.schema';
import { ApprovalStatus } from '../common/enums/hrms.enums';
import { LeaveRequestsPublicApi, type LeaveRequestSummaryDto } from '../leave-requests';
import { ShiftsPublicApi, type ShiftScheduleDto } from '../shifts';

interface EffectiveSchedule {
  clockIn: string;
  clockOut: string;
  breakStart: string;
  breakDurationMinutes: number;
  graceMinutes: number;
  lateGraceEndsAt: string;
  halfDayAfterLateDays: number;
  requiredMinutes: number;
}

@Injectable()
export class AttendanceService {
  constructor(
    @InjectModel(Attendance.name) private readonly attendances: Model<Attendance>,
    @InjectModel(AttendanceCorrection.name) private readonly corrections: Model<AttendanceCorrection>,
    private readonly employeesApi: EmployeesPublicApi,
    private readonly leaveRequestsApi: LeaveRequestsPublicApi,
    private readonly shiftsApi: ShiftsPublicApi,
    private readonly config: ConfigService,
    @Optional() private readonly companySettingsApi?: CompanySettingsPublicApi,
  ) {}

  async clockIn(actor: AuthenticatedRequestUser): Promise<Record<string, unknown>> {
    this.assertNotImpersonating(actor);
    const employee = await this.findActiveEmployee(actor.uid);
    const settings = await this.getCompanySettings();
    const assignedShift = await this.getAssignedShift(employee);
    const schedule = this.buildEffectiveSchedule(assignedShift, settings);
    const timeZone = this.resolveTimezone(settings);
    const now = new Date();
    const date = this.getLocalDate(now, timeZone);
    const existing = await this.attendances.findOne({ employeeId: employee.id, date }).exec();
    if (existing?.clockIn) throw new ConflictException('Already clocked in for today');

    const clockMinutes = this.getLocalMinutes(now, timeZone);
    const scheduleMinutes = this.parseTimeToMinutes(schedule.clockIn);
    const graceMinutes = scheduleMinutes + schedule.graceMinutes;
    const minutesBeyondGrace = Math.max(0, clockMinutes - graceMinutes);

    let status: AttendanceStatusValue = AttendanceStatus.PRESENT;
    let monthlyLateCount = 0;
    let halfDayReason: string | null = null;

    if (minutesBeyondGrace > 0) {
      const monthPrefix = date.slice(0, 7);
      const lateRecords = await this.attendances.find({
        employeeId: employee.id,
        date: { $regex: `^${monthPrefix}` },
        status: { $in: [AttendanceStatus.LATE, AttendanceStatus.HALF_DAY] },
      }).select('status').lean().exec();
      monthlyLateCount = lateRecords.length + 1;

      if (monthlyLateCount >= schedule.halfDayAfterLateDays) {
        status = AttendanceStatus.HALF_DAY;
        halfDayReason = `Half-day counted after ${schedule.halfDayAfterLateDays} late days in ${monthPrefix}`;
      } else {
        status = AttendanceStatus.LATE;
      }
    }

    const attendance = existing ?? new this.attendances({ employeeId: employee.id, date });
    attendance.clockIn = now;
    attendance.clockOut = undefined;
    attendance.status = status;
    attendance.lateMinutes = minutesBeyondGrace;
    attendance.monthlyLateCount = monthlyLateCount;
    attendance.halfDayReason = halfDayReason;
    if (assignedShift) attendance.shiftId = assignedShift.id;
    await attendance.save();

    return this.toResponse(attendance, monthlyLateCount, schedule);
  }

  async clockOut(actor: AuthenticatedRequestUser): Promise<Record<string, unknown>> {
    this.assertNotImpersonating(actor);
    const employee = await this.findActiveEmployee(actor.uid);
    const settings = await this.getCompanySettings();
    const assignedShift = await this.getAssignedShift(employee);
    const schedule = this.buildEffectiveSchedule(assignedShift, settings);
    const timeZone = this.resolveTimezone(settings);
    const now = new Date();
    const date = this.getLocalDate(now, timeZone);
    const attendance = await this.attendances.findOne({ employeeId: employee.id, date }).exec();
    if (!attendance?.clockIn) throw new ConflictException('You must clock in before clocking out');
    if (attendance.clockOut) throw new ConflictException('Already clocked out for today');

    const openBreak = attendance.breaks.find((item) => !item.endTime);
    if (openBreak) {
      openBreak.endTime = now;
      openBreak.durationMinutes = Math.max(0, Math.round((now.getTime() - openBreak.startTime.getTime()) / 60000));
    }

    attendance.clockOut = now;
    attendance.totalOfficeMinutes = Math.max(0, Math.round((now.getTime() - attendance.clockIn.getTime()) / 60000));
    attendance.breaks = attendance.breaks.map((item) => ({
      ...item,
      durationMinutes: item.endTime
        ? Math.max(0, Math.round((item.endTime.getTime() - item.startTime.getTime()) / 60000))
        : item.durationMinutes,
    }));
    attendance.totalBreakMinutes = attendance.breaks.reduce((total, item) => total + item.durationMinutes, 0);
    attendance.netWorkingMinutes = Math.max(0, attendance.totalOfficeMinutes - attendance.totalBreakMinutes);

    attendance.overtimeMinutes = Math.max(0, attendance.netWorkingMinutes - schedule.requiredMinutes);
    await attendance.save();

    return this.toResponse(attendance, attendance.monthlyLateCount, schedule);
  }

  async startBreak(actor: AuthenticatedRequestUser): Promise<Record<string, unknown>> {
    this.assertNotImpersonating(actor);
    const employee = await this.findActiveEmployee(actor.uid);
    const settings = await this.getCompanySettings();
    const assignedShift = await this.getAssignedShift(employee);
    const schedule = this.buildEffectiveSchedule(assignedShift, settings);
    const now = new Date();
    const date = this.getLocalDate(now, this.resolveTimezone(settings));
    const attendance = await this.attendances.findOne({ employeeId: employee.id, date }).exec();
    if (!attendance?.clockIn) throw new ConflictException('You must clock in before starting a break');
    if (attendance.clockOut) throw new ConflictException('Cannot start a break after clocking out');
    if (attendance.breaks.some((item) => !item.endTime)) throw new ConflictException('A break is already in progress');

    attendance.breaks.push({ startTime: now, durationMinutes: 0 });
    await attendance.save();
    return this.toResponse(attendance, attendance.monthlyLateCount, schedule);
  }

  async endBreak(actor: AuthenticatedRequestUser): Promise<Record<string, unknown>> {
    this.assertNotImpersonating(actor);
    const employee = await this.findActiveEmployee(actor.uid);
    const settings = await this.getCompanySettings();
    const assignedShift = await this.getAssignedShift(employee);
    const schedule = this.buildEffectiveSchedule(assignedShift, settings);
    const now = new Date();
    const date = this.getLocalDate(now, this.resolveTimezone(settings));
    const attendance = await this.attendances.findOne({ employeeId: employee.id, date }).exec();
    if (!attendance) throw new ConflictException('No attendance record exists for today');

    const activeBreak = attendance.breaks.find((item) => !item.endTime);
    if (!activeBreak) throw new ConflictException('No break is currently in progress');

    activeBreak.endTime = now;
    activeBreak.durationMinutes = Math.max(0, Math.round((now.getTime() - activeBreak.startTime.getTime()) / 60000));
    attendance.totalBreakMinutes = attendance.breaks.reduce((total, item) => total + item.durationMinutes, 0);
    if (attendance.clockIn) {
      attendance.totalOfficeMinutes = attendance.clockOut
        ? Math.max(0, Math.round((attendance.clockOut.getTime() - attendance.clockIn.getTime()) / 60000))
        : Math.max(0, Math.round((now.getTime() - attendance.clockIn.getTime()) / 60000));
      attendance.netWorkingMinutes = Math.max(0, attendance.totalOfficeMinutes - attendance.totalBreakMinutes);
    }
    await attendance.save();
    return this.toResponse(attendance, attendance.monthlyLateCount, schedule);
  }

  async today(actor: AuthenticatedRequestUser): Promise<Record<string, unknown>> {
    const employee = await this.findActiveEmployee(actor.uid);
    const settings = await this.getCompanySettings();
    const assignedShift = await this.getAssignedShift(employee);
    const schedule = this.buildEffectiveSchedule(assignedShift, settings);
    const date = this.getLocalDate(new Date(), this.resolveTimezone(settings));
    const attendance = await this.attendances.findOne({ employeeId: employee.id, date }).exec();
    if (!attendance) {
      return {
        date,
        clockIn: null,
        clockOut: null,
        breaks: [],
        totalOfficeMinutes: 0,
        totalBreakMinutes: 0,
        netWorkingMinutes: 0,
        lateMinutes: 0,
        overtimeMinutes: 0,
        status: AttendanceStatus.ABSENT,
        monthlyLateCount: 0,
        halfDayReason: null,
        schedule: this.serializeSchedule(schedule),
      };
    }
    return this.toResponse(attendance, attendance.monthlyLateCount, schedule);
  }

  async dashboard(
    actor: AuthenticatedRequestUser,
    targetEmployeeUid?: string,
  ): Promise<Record<string, unknown>> {
    this.assertCanReadOwnScope(actor, Permission.VIEW_REPORTS);

    const requestedUid = targetEmployeeUid?.trim() || undefined;
    const canViewOthers = hasPermission(actor, Permission.VIEW_ALL_ATTENDANCE);
    if (requestedUid && requestedUid !== actor.uid && !canViewOthers) {
      throw new ForbiddenException('You can only view your own attendance metrics');
    }

    const employee = await this.findActiveEmployee(requestedUid ?? actor.uid);
    const settings = await this.getCompanySettings();
    const today = this.getLocalDate(new Date(), this.resolveTimezone(settings));
    const dateRange = this.getRecentDateRange(7, this.resolveTimezone(settings));

    const activeEmployeeIds: Types.ObjectId[] = [employee.id];
    const activeIdSet = new Set(activeEmployeeIds.map((id) => id.toString()));
    const todayStart = new Date(`${today}T00:00:00.000Z`);

    const todayLeaves = await this.leaveRequestsApi.findApprovedOverlapping({
      employeeIds: [employee.id],
      rangeStart: todayStart,
      rangeEnd: todayStart,
    });
    const todayLeaveIds = new Set(
      todayLeaves.map((leave) => leave.employeeId.toString()).filter((id) => activeIdSet.has(id)),
    );

    const todayRecords = await this.attendances.find({
      date: today,
      employeeId: employee.id,
    }).lean().exec();

    const totalUsers = 1;
    const activeUsersToday = new Set(
      todayRecords
        .filter((record) => record.clockIn)
        .map((record) => record.employeeId.toString()),
    ).size;
    const presentEmployeeIds = new Set(
      todayRecords
        .filter((record) =>
          record.clockIn &&
          (record.status === AttendanceStatus.PRESENT ||
            record.status === AttendanceStatus.LATE ||
            record.status === AttendanceStatus.HALF_DAY),
        )
        .map((record) => record.employeeId.toString())
        .filter((id) => !todayLeaveIds.has(id)),
    );
    const presentToday = presentEmployeeIds.size;
    const onLeaveToday = todayLeaveIds.size;
    const absentToday = Math.max(0, totalUsers - activeUsersToday - onLeaveToday);
    const openRequests = await this.leaveRequestsApi.countPending(employee.id);

    const rangeStart = new Date(`${dateRange[0]}T00:00:00.000Z`);
    const rangeEnd = new Date(`${dateRange[dateRange.length - 1]}T23:59:59.999Z`);

    const [ownAttendanceRecords, ownRangeLeaves] = await Promise.all([
      this.attendances.find({ date: { $in: dateRange }, employeeId: employee.id }).lean().exec(),
      this.leaveRequestsApi.findApprovedOverlapping({
        employeeIds: [employee.id],
        rangeStart,
        rangeEnd,
      }),
    ]);

    const buildChart = (
      records: Attendance[],
      leaves: readonly LeaveRequestSummaryDto[],
      employeeCount: number,
      employeeScoped: boolean,
    ) => dateRange.map((date) => {
      const dayRecords = records.filter((record) => record.date === date);
      const present = dayRecords.filter((record) => record.status === AttendanceStatus.PRESENT).length;
      const late = dayRecords.filter((record) =>
        record.status === AttendanceStatus.LATE || record.status === AttendanceStatus.HALF_DAY,
      ).length;

      const day = new Date(`${date}T12:00:00.000Z`);
      const leaveEmployeeIds = new Set(leaves
        .filter((leave) => leave.startDate <= day && leave.endDate >= day)
        .map((leave) => leave.employeeId.toString()));
      const onLeave = leaveEmployeeIds.size;
      const attendedEmployeeIds = new Set(
        dayRecords.filter((record) => record.clockIn).map((record) => record.employeeId.toString()),
      );
      const absent = employeeScoped
        ? (attendedEmployeeIds.size === 0 && onLeave === 0 ? 1 : 0)
        : Math.max(0, employeeCount - attendedEmployeeIds.size - onLeave);

      return { date, present, late, absent, onLeave };
    });

    const ownChart = buildChart(ownAttendanceRecords as Attendance[], ownRangeLeaves, 1, true);
    return {
      scope: 'employee',
      employeeUid: employee.uid,
      employeeName: employee.name,
      totalUsers,
      totalPeople: totalUsers,
      activeUsersToday,
      activeToday: activeUsersToday,
      presentToday,
      onLeaveToday,
      onLeave: onLeaveToday,
      openRequests,
      absentToday,
      cards: {
        totalPeople: totalUsers,
        presentToday,
        onLeave: onLeaveToday,
        openRequests,
      },
      today: { date: today, present: presentToday, active: activeUsersToday, onLeave: onLeaveToday, absent: absentToday },
      attendanceChart: ownChart,
      ownAttendanceChart: ownChart,
    };
  }

  async list(actor: AuthenticatedRequestUser): Promise<Record<string, unknown>[]> {
    const settings = await this.getCompanySettings();
    if (hasPermission(actor, Permission.VIEW_ALL_ATTENDANCE)) {
      const [records, activeShifts] = await Promise.all([
        this.attendances
          .find({})
          .sort({ date: -1 })
          .populate('employeeId', 'uid name email designation shiftId')
          .limit(100)
          .exec(),
        this.shiftsApi.listActiveShifts(),
      ]);
      const shiftMap = new Map(activeShifts.map((item) => [String(item.id), item]));
      return records.map((record) => {
        const employee = (record as Attendance & { employeeId?: unknown }).employeeId as unknown as {
          uid?: string;
          name?: string;
          email?: string;
          designation?: string;
          shiftId?: Types.ObjectId | null;
        } | null;
        const shiftIdKey = employee?.shiftId
          ? String(employee.shiftId)
          : record.shiftId
            ? String(record.shiftId)
            : null;
        const matchedShift = shiftIdKey ? (shiftMap.get(shiftIdKey) ?? null) : null;
        const schedule = this.buildEffectiveSchedule(matchedShift, settings);
        return {
          ...this.toResponse(record, record.monthlyLateCount, schedule),
          employeeUid: employee?.uid ?? null,
          employeeName: employee?.name ?? null,
          employeeEmail: employee?.email ?? null,
          employeeDesignation: employee?.designation ?? null,
        };
      });
    }

    this.assertCanReadOwnScope(actor, Permission.VIEW_OWN_ATTENDANCE);
    const employee = await this.findActiveEmployee(actor.uid);
    const assignedShift = await this.getAssignedShift(employee);
    const schedule = this.buildEffectiveSchedule(assignedShift, settings);
    const records = await this.attendances.find({ employeeId: employee.id }).sort({ date: -1 }).limit(100).exec();
    return records.map((record) => this.toResponse(record, record.monthlyLateCount, schedule));
  }

  async mine(actor: AuthenticatedRequestUser): Promise<Record<string, unknown>[]> {
    this.assertCanReadOwnScope(actor, Permission.VIEW_OWN_ATTENDANCE);
    const [employee, settings] = await Promise.all([
      this.findActiveEmployee(actor.uid),
      this.getCompanySettings(),
    ]);
    const assignedShift = await this.getAssignedShift(employee);
    const schedule = this.buildEffectiveSchedule(assignedShift, settings);
    const records = await this.attendances.find({ employeeId: employee.id }).sort({ date: -1 }).limit(100).exec();
    return records.map((record) => this.toResponse(record, record.monthlyLateCount, schedule));
  }

  async requestCorrection(
    actor: AuthenticatedRequestUser,
    input: { date: string; requestedClockIn?: string; requestedClockOut?: string; reason: string },
  ): Promise<Record<string, unknown>> {
    this.assertNotImpersonating(actor);
    const [employee, settings] = await Promise.all([
      this.findActiveEmployee(actor.uid),
      this.getCompanySettings(),
    ]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input?.date ?? '')) {
      throw new ConflictException('A valid attendance date is required');
    }
    const timeZone = this.resolveTimezone(settings);
    const today = this.getLocalDate(new Date(), timeZone);
    if (input.date > today) {
      throw new ConflictException('Cannot request an attendance correction for a future date');
    }
    if (!input.reason?.trim() || input.reason.trim().length > 1000) {
      throw new ConflictException('A reason is required (max 1000 characters)');
    }

    const attendance = await this.attendances.findOne({ employeeId: employee.id, date: input.date }).exec();

    const pending = await this.corrections.exists({
      employeeId: employee.id,
      status: ApprovalStatus.PENDING,
      ...(attendance ? { $or: [{ attendanceId: attendance._id }, { date: input.date }] } : { date: input.date }),
    });
    if (pending) throw new ConflictException('A pending attendance correction already exists for this date');

    const requestedClockIn = this.parseCorrectionTime(input.date, input.requestedClockIn, timeZone);
    const requestedClockOut = this.parseCorrectionTime(input.date, input.requestedClockOut, timeZone);
    if (!requestedClockIn && !requestedClockOut) {
      throw new ConflictException('Provide a corrected clock-in or clock-out time');
    }

    const effectiveClockIn = requestedClockIn ?? attendance?.clockIn;
    const effectiveClockOut = requestedClockOut ?? attendance?.clockOut;
    if (effectiveClockIn && effectiveClockOut && effectiveClockIn >= effectiveClockOut) {
      throw new ConflictException('Clock-in time must be before clock-out time');
    }

    const correction = await this.corrections.create({
      employeeId: employee.id,
      attendanceId: attendance?._id ?? null,
      date: input.date,
      originalClockIn: attendance?.clockIn ?? null,
      originalClockOut: attendance?.clockOut ?? null,
      ...(requestedClockIn ? { requestedClockIn } : {}),
      ...(requestedClockOut ? { requestedClockOut } : {}),
      reason: input.reason.trim(),
      status: ApprovalStatus.PENDING,
    });

    return {
      _id: (correction as AttendanceCorrection & { _id?: Types.ObjectId })._id,
      date: input.date,
      originalClockIn: correction.originalClockIn ?? null,
      originalClockOut: correction.originalClockOut ?? null,
      requestedClockIn: correction.requestedClockIn ?? null,
      requestedClockOut: correction.requestedClockOut ?? null,
      reason: correction.reason,
      status: correction.status,
      reviewNote: null,
      reviewedAt: null,
      createdAt: (correction as AttendanceCorrection & { createdAt?: Date }).createdAt ?? new Date(),
    };
  }

  async mineCorrections(actor: AuthenticatedRequestUser): Promise<Record<string, unknown>[]> {
    this.assertCanReadOwnScope(actor, Permission.VIEW_OWN_ATTENDANCE);
    const employee = await this.findActiveEmployee(actor.uid);
    const corrections = await this.corrections
      .find({ employeeId: employee.id })
      .populate('attendanceId', 'date clockIn clockOut')
      .sort({ createdAt: -1 })
      .limit(100)
      .exec();

    return corrections.map((correction) => {
      const attendance = correction.attendanceId as unknown as { date?: string; clockIn?: Date; clockOut?: Date } | null;
      return {
        _id: (correction as AttendanceCorrection & { _id?: Types.ObjectId })._id,
        date: correction.date ?? attendance?.date ?? null,
        originalClockIn: correction.originalClockIn ?? attendance?.clockIn ?? null,
        originalClockOut: correction.originalClockOut ?? attendance?.clockOut ?? null,
        requestedClockIn: correction.requestedClockIn ?? null,
        requestedClockOut: correction.requestedClockOut ?? null,
        reason: correction.reason,
        status: correction.status,
        reviewNote: correction.reviewNote ?? null,
        reviewedAt: correction.reviewedAt ?? null,
        createdAt: (correction as AttendanceCorrection & { createdAt?: Date }).createdAt ?? null,
      };
    });
  }

  async cancelCorrection(actor: AuthenticatedRequestUser, correctionId: string): Promise<{ message: string }> {
    this.assertNotImpersonating(actor);
    if (!Types.ObjectId.isValid(correctionId)) throw new NotFoundException('Attendance correction request not found');
    const employee = await this.findActiveEmployee(actor.uid);
    const correction = await this.corrections.findById(correctionId).exec();
    if (!correction) throw new NotFoundException('Attendance correction request not found');
    if (correction.employeeId.toString() !== employee.id.toString()) {
      throw new ForbiddenException('You can only cancel your own attendance correction requests');
    }
    if (correction.status !== ApprovalStatus.PENDING) {
      throw new ConflictException('Only pending attendance correction requests can be cancelled');
    }
    await this.corrections.deleteOne({ _id: correction._id }).exec();
    return { message: 'Attendance correction request cancelled' };
  }

  async listCorrections(actor: AuthenticatedRequestUser): Promise<Record<string, unknown>[]> {
    assertPermission(actor, Permission.VIEW_ALL_ATTENDANCE);
    const corrections = await this.corrections
      .find()
      .populate('employeeId', 'uid name email designation')
      .populate('attendanceId', 'date clockIn clockOut')
      .sort({ createdAt: -1 })
      .limit(200)
      .exec();

    return corrections.map((correction) => this.toCorrectionResponse(correction));
  }

  async reviewCorrection(
    actor: AuthenticatedRequestUser,
    correctionId: string,
    status: string,
    reviewNote?: string,
  ): Promise<Record<string, unknown>> {
    assertPermission(actor, Permission.EDIT_ATTENDANCE);
    this.assertNotImpersonating(actor);
    if (!Types.ObjectId.isValid(correctionId)) throw new ConflictException('A valid correction request ID is required');
    if (status !== ApprovalStatus.APPROVED && status !== ApprovalStatus.REJECTED) {
      throw new ConflictException('Status must be approved or rejected');
    }
    if (reviewNote !== undefined && (typeof reviewNote !== 'string' || reviewNote.length > 1000)) {
      throw new ConflictException('reviewNote must be a string up to 1000 characters');
    }

    const correction = await this.corrections.findById(correctionId).exec();
    if (!correction) throw new NotFoundException('Attendance correction request not found');
    if (correction.status !== ApprovalStatus.PENDING) {
      throw new ConflictException('This attendance correction request has already been reviewed');
    }

    const reviewer = await this.findActiveEmployee(actor.uid);
    if (correction.employeeId.toString() === reviewer.id.toString()) {
      throw new ForbiddenException('You cannot review your own attendance correction request');
    }

    if (status === ApprovalStatus.APPROVED) {
      let attendance = correction.attendanceId
        ? await this.attendances.findById(correction.attendanceId).exec()
        : null;
      if (!attendance && correction.date) {
        attendance = await this.attendances.findOne({ employeeId: correction.employeeId, date: correction.date }).exec();
      }
      if (!attendance) {
        if (!correction.date) throw new NotFoundException('The attendance record was not found');
        attendance = new this.attendances({ employeeId: correction.employeeId, date: correction.date });
      }

      if (correction.originalClockIn === undefined || correction.originalClockIn === null) {
        correction.originalClockIn = attendance.clockIn ?? null;
      }
      if (correction.originalClockOut === undefined || correction.originalClockOut === null) {
        correction.originalClockOut = attendance.clockOut ?? null;
      }

      if (correction.requestedClockIn) attendance.clockIn = correction.requestedClockIn;
      if (correction.requestedClockOut) attendance.clockOut = correction.requestedClockOut;

      const targetEmployee = await this.employeesApi.findById(correction.employeeId);
      const [assignedShift, settings] = await Promise.all([
        targetEmployee ? this.getAssignedShift(targetEmployee) : Promise.resolve(null),
        this.getCompanySettings(),
      ]);
      const schedule = this.buildEffectiveSchedule(assignedShift, settings);
      const timeZone = this.resolveTimezone(settings);

      if (attendance.clockIn) {
        const clockMinutes = this.getLocalMinutes(attendance.clockIn, timeZone);
        const scheduleMinutes = this.parseTimeToMinutes(schedule.clockIn);
        const minutesBeyondGrace = Math.max(0, clockMinutes - (scheduleMinutes + schedule.graceMinutes));
        attendance.lateMinutes = minutesBeyondGrace;
        attendance.status = minutesBeyondGrace > 0 ? AttendanceStatus.LATE : AttendanceStatus.PRESENT;
        if (assignedShift && !attendance.shiftId) {
          attendance.shiftId = assignedShift.id;
        }
      }

      if (attendance.clockIn && attendance.clockOut) {
        attendance.totalOfficeMinutes = Math.max(0, Math.round((attendance.clockOut.getTime() - attendance.clockIn.getTime()) / 60000));
        attendance.totalBreakMinutes = attendance.breaks.reduce((total, item) => total + item.durationMinutes, 0);
        attendance.netWorkingMinutes = Math.max(0, attendance.totalOfficeMinutes - attendance.totalBreakMinutes);
        attendance.overtimeMinutes = Math.max(0, attendance.netWorkingMinutes - schedule.requiredMinutes);
      }
      await attendance.save();
      correction.attendanceId = attendance._id as Types.ObjectId;
    }

    correction.status = status as typeof ApprovalStatus.APPROVED | typeof ApprovalStatus.REJECTED;
    correction.approvedBy = reviewer.id;
    correction.reviewNote = reviewNote?.trim() || null;
    correction.reviewedAt = new Date();
    await correction.save();

    const populated = await this.corrections
      .findById(correction._id)
      .populate('employeeId', 'uid name email designation')
      .populate('attendanceId', 'date clockIn clockOut')
      .exec();
    return populated ? this.toCorrectionResponse(populated) : this.toCorrectionResponse(correction);
  }

  private async getCompanySettings(): Promise<CompanySettingsSnapshot | null> {
    if (!this.companySettingsApi) return null;
    return this.companySettingsApi.getCurrentSettings();
  }

  private buildEffectiveSchedule(
    shift: Pick<
      ShiftScheduleDto,
      'startTime' | 'endTime' | 'breakStart' | 'requiredMinutes' | 'allowedBreakMinutes' | 'gracePeriodMinutes' | 'halfDayAfterLateDays'
    > | null | undefined,
    settings: CompanySettingsSnapshot | null | undefined,
  ): EffectiveSchedule {
    const fallbackClockIn = `${String(AttendancePolicy.DEFAULT_CLOCK_IN_HOUR).padStart(2, '0')}:${String(AttendancePolicy.DEFAULT_CLOCK_IN_MINUTE).padStart(2, '0')}`;
    const fallbackClockOut = `${String(AttendancePolicy.DEFAULT_CLOCK_OUT_HOUR).padStart(2, '0')}:${String(AttendancePolicy.DEFAULT_CLOCK_OUT_MINUTE).padStart(2, '0')}`;
    const fallbackBreakStart = `${String(AttendancePolicy.BREAK_START_HOUR).padStart(2, '0')}:${String(AttendancePolicy.BREAK_START_MINUTE).padStart(2, '0')}`;

    const clockIn = shift?.startTime ?? settings?.defaultClockInTime ?? fallbackClockIn;
    const clockOut = shift?.endTime ?? settings?.defaultClockOutTime ?? fallbackClockOut;
    const breakStart = shift?.breakStart ?? settings?.breakStartTime ?? fallbackBreakStart;
    const breakDurationMinutes =
      shift?.allowedBreakMinutes ?? settings?.breakDurationMinutes ?? AttendancePolicy.BREAK_DURATION_MINUTES;
    const graceMinutes =
      shift?.gracePeriodMinutes ?? settings?.gracePeriodMinutes ?? AttendancePolicy.GRACE_MINUTES;
    const halfDayAfterLateDays =
      shift?.halfDayAfterLateDays ?? settings?.halfDayAfterLateDays ?? AttendancePolicy.HALF_DAY_AFTER_LATE_DAYS;

    let requiredMinutes = shift?.requiredMinutes;
    if (typeof requiredMinutes !== 'number' || !Number.isFinite(requiredMinutes) || requiredMinutes < 1) {
      const startTotal = this.parseTimeToMinutes(clockIn);
      let endTotal = this.parseTimeToMinutes(clockOut);
      if (endTotal <= startTotal) endTotal += 24 * 60;
      requiredMinutes = Math.max(1, endTotal - startTotal - breakDurationMinutes);
    }

    const lateGraceEndsMinutes = (this.parseTimeToMinutes(clockIn) + graceMinutes) % (24 * 60);
    return {
      clockIn,
      clockOut,
      breakStart,
      breakDurationMinutes,
      graceMinutes,
      lateGraceEndsAt: this.formatMinutesToHHmm(lateGraceEndsMinutes),
      halfDayAfterLateDays,
      requiredMinutes,
    };
  }

  private serializeSchedule(schedule: EffectiveSchedule): Record<string, unknown> {
    return {
      clockIn: schedule.clockIn,
      clockOut: schedule.clockOut,
      breakStart: schedule.breakStart,
      breakDurationMinutes: schedule.breakDurationMinutes,
      graceMinutes: schedule.graceMinutes,
      lateGraceEndsAt: schedule.lateGraceEndsAt,
      halfDayAfterLateDays: schedule.halfDayAfterLateDays,
    };
  }

  private formatMinutesToHHmm(totalMinutes: number): string {
    const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
    const hours = Math.floor(normalized / 60);
    const minutes = normalized % 60;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  }

  private async findActiveEmployee(uid: string): Promise<EmployeePublicRef> {
    const employee = await this.employeesApi.findActiveByUid(uid);
    if (!employee) throw new NotFoundException('Active employee not found');
    return employee;
  }

  private assertNotImpersonating(actor: AuthenticatedRequestUser): void {
    if (actor.impersonatedBy) throw new ForbiddenException('An impersonated session is read-only');
  }

  private assertCanReadOwnScope(actor: AuthenticatedRequestUser, permission: Permission): void {
    const allowed = actor.roles.some((role) => RolePermissions[role]?.includes(permission));
    if (!allowed) {
      throw new ForbiddenException(`Permission denied: ${permission}`);
    }
  }

  private isAdmin(actor: AuthenticatedRequestUser): boolean {
    return !actor.impersonatedBy && actor.roles.some((role) => role === UserRole.ADMIN || role === UserRole.SUPERADMIN);
  }

  private resolveTimezone(settings?: CompanySettingsSnapshot | null): string {
    return settings?.timezone || this.config.get<string>('COMPANY_TIMEZONE') || 'Asia/Kathmandu';
  }

  private getTimezone(): string {
    return this.config.get<string>('COMPANY_TIMEZONE') || 'Asia/Kathmandu';
  }

  private getLocalDate(date: Date, timeZone = this.getTimezone()): string {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(date);
    const values = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  }

  private getLocalMinutes(date: Date, timeZone = this.getTimezone()): number {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(date);
    const values = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
    return Number(values.hour) * 60 + Number(values.minute);
  }

  private toResponse(
    attendance: Attendance,
    monthlyLateCount: number,
    schedule?: EffectiveSchedule,
  ): Record<string, unknown> {
    const resolvedSchedule = schedule ?? this.buildEffectiveSchedule(null, null);
    return {
      _id: (attendance as Attendance & { _id?: Types.ObjectId })._id,
      date: attendance.date,
      clockIn: attendance.clockIn ?? null,
      clockOut: attendance.clockOut ?? null,
      breaks: attendance.breaks,
      totalOfficeMinutes: attendance.totalOfficeMinutes,
      totalBreakMinutes: attendance.totalBreakMinutes,
      netWorkingMinutes: attendance.netWorkingMinutes,
      lateMinutes: attendance.lateMinutes,
      overtimeMinutes: attendance.overtimeMinutes,
      status: attendance.status,
      monthlyLateCount,
      halfDayReason: attendance.halfDayReason ?? null,
      schedule: this.serializeSchedule(resolvedSchedule),
    };
  }

  private toCorrectionResponse(correction: AttendanceCorrection & { employeeId?: unknown; attendanceId?: unknown; _id?: Types.ObjectId; createdAt?: Date }): Record<string, unknown> {
    const employee = correction.employeeId as unknown as { uid?: string; name?: string; email?: string; designation?: string } | null;
    const attendance = correction.attendanceId as unknown as { date?: string; clockIn?: Date; clockOut?: Date } | null;
    return {
      _id: correction._id,
      employeeUid: employee?.uid ?? null,
      employeeName: employee?.name ?? null,
      employeeEmail: employee?.email ?? null,
      employeeDesignation: employee?.designation ?? null,
      date: correction.date ?? attendance?.date ?? null,
      originalClockIn: correction.originalClockIn ?? attendance?.clockIn ?? null,
      originalClockOut: correction.originalClockOut ?? attendance?.clockOut ?? null,
      requestedClockIn: correction.requestedClockIn ?? null,
      requestedClockOut: correction.requestedClockOut ?? null,
      reason: correction.reason,
      status: correction.status,
      reviewNote: correction.reviewNote ?? null,
      reviewedAt: correction.reviewedAt ?? null,
      createdAt: correction.createdAt ?? null,
    };
  }

  private getTimeZoneOffsetMs(date: Date, timeZone: string): number {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    const values = Object.fromEntries(
      parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]),
    );
    const asUtc = Date.UTC(
      Number(values.year),
      Number(values.month) - 1,
      Number(values.day),
      Number(values.hour) % 24,
      Number(values.minute),
      Number(values.second),
    );
    const truncatedUtc = Math.floor(date.getTime() / 1000) * 1000;
    return asUtc - truncatedUtc;
  }

  private parseCorrectionTime(date: string, time?: string, timeZone = this.getTimezone()): Date | undefined {
    if (!time) return undefined;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      throw new ConflictException('Corrected times must use HH:mm format');
    }
    const [year, month, day] = date.split('-').map(Number);
    const [hour, minute] = time.split(':').map(Number);
    const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
    if (Number.isNaN(utcGuess)) throw new ConflictException('A valid corrected time is required');

    const guessDate = new Date(utcGuess);
    if (
      guessDate.getUTCFullYear() !== year ||
      guessDate.getUTCMonth() !== month - 1 ||
      guessDate.getUTCDate() !== day
    ) {
      throw new ConflictException('A valid attendance date is required');
    }

    const initialOffset = this.getTimeZoneOffsetMs(guessDate, timeZone);
    let resolvedMs = utcGuess - initialOffset;
    const adjustedOffset = this.getTimeZoneOffsetMs(new Date(resolvedMs), timeZone);
    if (adjustedOffset !== initialOffset) {
      resolvedMs = utcGuess - adjustedOffset;
    }

    const parsed = new Date(resolvedMs);
    if (Number.isNaN(parsed.getTime())) throw new ConflictException('A valid corrected time is required');
    return parsed;
  }

  private getRecentDateRange(days: number, timeZone = this.getTimezone()): string[] {
    const today = new Date(`${this.getLocalDate(new Date(), timeZone)}T12:00:00.000Z`);
    return Array.from({ length: days }, (_, index) => {
      const date = new Date(today);
      date.setUTCDate(today.getUTCDate() - (days - 1 - index));
      return date.toISOString().slice(0, 10);
    });
  }

  private async getAssignedShift(employee: EmployeePublicRef): Promise<ShiftScheduleDto | null> {
    return this.shiftsApi.findActiveById(employee.shiftId);
  }

  private parseTimeToMinutes(time: string): number {
    const [hours, minutes] = time.split(':').map(Number);
    return hours * 60 + minutes;
  }
}
