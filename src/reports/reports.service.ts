import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Attendance } from '../attendance/schemas/attendance.schema';
import { AttendanceCorrection } from '../attendance-corrections/schemas/attendance-correction.schema';
import type { AuthenticatedRequestUser } from '../auth/auth.types';
import { hasPermission, Permission, RolePermissions } from '../auth/permissions';
import {
  ApprovalStatus,
  AttendanceStatus,
  DefaultLeaveQuotas,
  EmployeeStatus,
  LeaveRequestStatus,
  LeaveType,
  ProjectCategory,
  ProjectStatus,
  ProjectTimelineStatus,
  UserRole,
} from '../common/enums/hrms.enums';
import { Employee } from '../employees/schemas/employee.schema';
import { LeaveBalance } from '../leave-requests/schemas/leave-balance.schema';
import { LeavePolicy } from '../leave-requests/schemas/leave-policy.schema';
import { LeaveRequest } from '../leave-requests/schemas/leave-request.schema';
import { Project } from '../projects/schemas/project.schema';
import { Shift } from '../shifts/schemas/shift.schema';
import { ProjectTimeline } from './schemas/project-timeline.schema';

const MS_PER_DAY = 86_400_000;
const LEAVE_TYPE_ORDER: LeaveType[] = [
  LeaveType.ANNUAL,
  LeaveType.SICK,
  LeaveType.MOURNING,
  LeaveType.PATERNAL,
  LeaveType.UNPAID,
];
const PROJECT_STATUSES: ProjectTimelineStatus[] = [
  ProjectTimelineStatus.PLANNED,
  ProjectTimelineStatus.IN_PROGRESS,
  ProjectTimelineStatus.COMPLETED,
  ProjectTimelineStatus.DELAYED,
  ProjectTimelineStatus.ON_HOLD,
];

export interface CreateProjectTimelineInput {
  employeeUid?: string;
  projectName: string;
  role?: string;
  status?: ProjectTimelineStatus;
  startDate: string;
  dueDate: string;
  progressPercent?: number;
  notes?: string;
}

function roundHalfDays(value: number): number {
  return Math.round(value * 2) / 2;
}

@Injectable()
export class ReportsService {
  constructor(
    @InjectModel(Employee.name) private readonly employees: Model<Employee>,
    @InjectModel(Attendance.name) private readonly attendances: Model<Attendance>,
    @InjectModel(AttendanceCorrection.name) private readonly corrections: Model<AttendanceCorrection>,
    @InjectModel(LeaveRequest.name) private readonly leaveRequests: Model<LeaveRequest>,
    @InjectModel(LeavePolicy.name) private readonly leavePolicies: Model<LeavePolicy>,
    @InjectModel(LeaveBalance.name) private readonly leaveBalances: Model<LeaveBalance>,
    @InjectModel(Shift.name) private readonly shifts: Model<Shift>,
    @InjectModel(ProjectTimeline.name) private readonly projectTimelines: Model<ProjectTimeline>,
    @InjectModel(Project.name) private readonly assignedProjectsModel: Model<Project>,
    private readonly config: ConfigService,
  ) {}

  async overview(
    actor: AuthenticatedRequestUser,
    monthParam?: string,
    yearParam?: number,
  ): Promise<Record<string, unknown>> {
    this.assertCanReadReports(actor);

    const currentEmployee = await this.findActiveEmployee(actor.uid);
    const organizationScope = this.hasOrgReportAccess(actor);

    const todayKey = this.getLocalDate(new Date());
    const month = this.normalizeMonth(monthParam, todayKey.slice(0, 7));
    const year = this.normalizeYear(yearParam, Number(month.slice(0, 4)));

    const monthDates = this.getMonthDates(month);
    const monthStart = new Date(`${monthDates[0]}T00:00:00.000Z`);
    const monthEnd = new Date(`${monthDates[monthDates.length - 1]}T23:59:59.999Z`);
    const yearStart = new Date(Date.UTC(year, 0, 1, 0, 0, 0, 0));
    const yearEnd = new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999));

    const scopedEmployees = organizationScope
      ? await this.employees
          .find({ status: EmployeeStatus.ACTIVE, roles: { $ne: UserRole.SUPERADMIN } })
          .sort({ name: 1 })
          .exec()
      : [currentEmployee];
    const employeeIds = scopedEmployees.map((emp) => emp._id);

    const [
      attendanceRecords,
      pendingCorrectionsCount,
      monthLeaves,
      yearLeaves,
      policies,
      yearAdjustments,
      activeShifts,
      projectEntries,
    ] = await Promise.all([
      this.attendances
        .find({
          employeeId: { $in: employeeIds },
          date: { $gte: monthDates[0], $lte: monthDates[monthDates.length - 1] },
        })
        .lean()
        .exec(),
      this.corrections.countDocuments({
        ...(organizationScope ? {} : { employeeId: currentEmployee._id }),
        status: ApprovalStatus.PENDING,
      }),
      this.leaveRequests
        .find({
          employeeId: { $in: employeeIds },
          startDate: { $lte: monthEnd },
          endDate: { $gte: monthStart },
        })
        .lean()
        .exec(),
      this.leaveRequests
        .find({
          employeeId: { $in: employeeIds },
          status: { $in: [LeaveRequestStatus.PENDING, LeaveRequestStatus.APPROVED] },
          startDate: { $lte: yearEnd },
          endDate: { $gte: yearStart },
        })
        .lean()
        .exec(),
      this.leavePolicies.find().lean().exec(),
      this.leaveBalances.find({ employeeId: { $in: employeeIds }, year }).lean().exec(),
      this.shifts.find({ isActive: true }).sort({ name: 1 }).lean().exec(),
      this.projectTimelines.find({ employeeId: { $in: employeeIds } }).lean().exec(),
    ]);

    const shiftMap = new Map(activeShifts.map((shift) => [shift._id.toString(), shift]));

    const presentDays = attendanceRecords.filter((r) => r.status === AttendanceStatus.PRESENT).length;
    const lateDays = attendanceRecords.filter((r) => r.status === AttendanceStatus.LATE).length;
    const halfDays = attendanceRecords.filter((r) => r.status === AttendanceStatus.HALF_DAY).length;
    const totalWorkedMinutes = attendanceRecords.reduce((sum, r) => sum + (r.netWorkingMinutes || 0), 0);
    const totalBreakMinutes = attendanceRecords.reduce((sum, r) => sum + (r.totalBreakMinutes || 0), 0);
    const totalOvertimeMinutes = attendanceRecords.reduce((sum, r) => sum + (r.overtimeMinutes || 0), 0);
    const clockedInDays = attendanceRecords.filter((r) => Boolean(r.clockIn)).length;
    const punctualityRate = clockedInDays > 0 ? Math.round((presentDays / clockedInDays) * 100) : 100;

    const approvedMonthLeaves = monthLeaves.filter((l) => l.status === LeaveRequestStatus.APPROVED);
    const dailyTrend = monthDates.map((date) => {
      const dayRecords = attendanceRecords.filter((r) => r.date === date);
      const dayMidUtc = new Date(`${date}T12:00:00.000Z`);
      const onLeaveIds = new Set(
        approvedMonthLeaves
          .filter((l) => new Date(l.startDate) <= dayMidUtc && new Date(l.endDate) >= dayMidUtc)
          .map((l) => l.employeeId.toString()),
      );

      return {
        date,
        present: dayRecords.filter((r) => r.status === AttendanceStatus.PRESENT).length,
        late: dayRecords.filter((r) => r.status === AttendanceStatus.LATE).length,
        halfDay: dayRecords.filter((r) => r.status === AttendanceStatus.HALF_DAY).length,
        onLeave: onLeaveIds.size,
        workedHours:
          Math.round(
            (dayRecords.reduce((sum, r) => sum + (r.netWorkingMinutes || 0), 0) / 60) * 10,
          ) / 10,
      };
    });

    const onLeaveDays = dailyTrend.reduce((sum, day) => sum + day.onLeave, 0);

    const byCategory = LEAVE_TYPE_ORDER.map((leaveType) => {
      const policy = policies.find((p) => p.leaveType === leaveType);
      const defaults = DefaultLeaveQuotas[leaveType];
      const annualQuota = policy?.annualQuota ?? defaults.days;
      const categoryYearLeaves = yearLeaves.filter((l) => l.leaveType === leaveType);

      const approvedDays = roundHalfDays(
        categoryYearLeaves
          .filter((l) => l.status === LeaveRequestStatus.APPROVED)
          .reduce(
            (sum, l) =>
              sum + this.countDaysInRange(l.startDate, l.endDate, yearStart, yearEnd, Boolean(l.isHalfDay)),
            0,
          ),
      );
      const pendingDays = roundHalfDays(
        categoryYearLeaves
          .filter((l) => l.status === LeaveRequestStatus.PENDING)
          .reduce(
            (sum, l) =>
              sum + this.countDaysInRange(l.startDate, l.endDate, yearStart, yearEnd, Boolean(l.isHalfDay)),
            0,
          ),
      );
      const requestsCount = monthLeaves.filter((l) => l.leaveType === leaveType).length;

      return {
        leaveType,
        label: policy?.label ?? defaults.label,
        annualQuota,
        approvedDays,
        pendingDays,
        requestsCount,
      };
    });

    const leaveSummary = {
      year,
      totalRequestsInMonth: monthLeaves.length,
      approvedRequestsInMonth: approvedMonthLeaves.length,
      pendingRequestsInMonth: monthLeaves.filter((l) => l.status === LeaveRequestStatus.PENDING).length,
      rejectedRequestsInMonth: monthLeaves.filter((l) => l.status === LeaveRequestStatus.REJECTED).length,
      halfDayRequestsInMonth: monthLeaves.filter((l) => Boolean(l.isHalfDay)).length,
      totalApprovedDaysInYear: roundHalfDays(byCategory.reduce((s, c) => s + c.approvedDays, 0)),
      totalPendingDaysInYear: roundHalfDays(byCategory.reduce((s, c) => s + c.pendingDays, 0)),
      byCategory,
    };

    const employeeBreakdown = scopedEmployees.map((emp) => {
      const empId = emp._id.toString();
      const empAttendance = attendanceRecords.filter((r) => r.employeeId.toString() === empId);
      const empYearLeaves = yearLeaves.filter((l) => l.employeeId.toString() === empId);
      const empAdjustments = yearAdjustments.filter((a) => a.employeeId.toString() === empId);
      const empProjects = projectEntries.filter((p) => p.employeeId.toString() === empId);
      const assignedShift = emp.shiftId ? shiftMap.get(emp.shiftId.toString()) : undefined;

      return this.buildEmployeeRowSummary(
        emp,
        empAttendance,
        empYearLeaves,
        empAdjustments,
        policies,
        empProjects,
        assignedShift?.name ?? 'Default schedule',
        yearStart,
        yearEnd,
      );
    });

    const shiftCounts = new Map<string, number>();
    for (const row of employeeBreakdown) {
      shiftCounts.set(row.shiftName, (shiftCounts.get(row.shiftName) ?? 0) + 1);
    }
    const shiftDistribution = Array.from(shiftCounts.entries()).map(([shiftName, employeeCount]) => {
      const matched = activeShifts.find((s) => s.name === shiftName);
      return {
        shiftName,
        schedule: matched ? `${matched.startTime} – ${matched.endTime}` : '11:00 – 17:00',
        employeeCount,
      };
    });

    const monthDateObj = new Date(`${month}-01T12:00:00.000Z`);
    const monthLabel = new Intl.DateTimeFormat('en', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(monthDateObj);

    return {
      scope: organizationScope ? 'organization' : 'employee',
      period: {
        month,
        year,
        monthLabel,
        startDate: monthDates[0],
        endDate: monthDates[monthDates.length - 1],
      },
      headcount: scopedEmployees.length,
      attendanceSummary: {
        totalRecords: attendanceRecords.length,
        clockedInDays,
        presentDays,
        lateDays,
        halfDays,
        onLeaveDays,
        totalWorkedMinutes,
        totalBreakMinutes,
        totalOvertimeMinutes,
        averageWorkedMinutesPerDay:
          clockedInDays > 0 ? Math.round(totalWorkedMinutes / clockedInDays) : 0,
        punctualityRate,
        pendingCorrections: pendingCorrectionsCount,
      },
      dailyTrend,
      leaveSummary,
      shiftDistribution,
      employeeBreakdown,
    };
  }

  async employeeReport(
    actor: AuthenticatedRequestUser,
    targetUid: string,
    monthParam?: string,
    yearParam?: number,
  ): Promise<Record<string, unknown>> {
    this.assertCanReadReports(actor);
    const organizationScope = this.hasOrgReportAccess(actor);
    if (!organizationScope && targetUid !== actor.uid) {
      throw new ForbiddenException('You can only view your own individual report');
    }

    const employee = await this.findActiveEmployee(targetUid);
    const todayKey = this.getLocalDate(new Date());
    const month = this.normalizeMonth(monthParam, todayKey.slice(0, 7));
    const year = this.normalizeYear(yearParam, Number(month.slice(0, 4)));

    const monthDates = this.getMonthDates(month);
    const trailingMonths = this.getTrailingMonths(month, 6);
    const trendStartDate = `${trailingMonths[0]}-01`;
    const monthEndDate = monthDates[monthDates.length - 1];
    const monthStart = new Date(`${monthDates[0]}T00:00:00.000Z`);
    const monthEnd = new Date(`${monthEndDate}T23:59:59.999Z`);
    const yearStart = new Date(Date.UTC(year, 0, 1, 0, 0, 0, 0));
    const yearEnd = new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999));

    const [
      trailingAttendance,
      teamMonthAttendance,
      yearLeaves,
      recentLeaves,
      policies,
      yearAdjustments,
      assignedShift,
      projectEntries,
      hubProjects,
    ] = await Promise.all([
      this.attendances
        .find({
          employeeId: employee._id,
          date: { $gte: trendStartDate, $lte: monthEndDate },
        })
        .sort({ date: 1 })
        .lean()
        .exec(),
      this.attendances
        .find({
          date: { $gte: monthDates[0], $lte: monthEndDate },
        })
        .select('status clockIn netWorkingMinutes')
        .lean()
        .exec(),
      this.leaveRequests
        .find({
          employeeId: employee._id,
          status: { $in: [LeaveRequestStatus.PENDING, LeaveRequestStatus.APPROVED] },
          startDate: { $lte: yearEnd },
          endDate: { $gte: yearStart },
        })
        .lean()
        .exec(),
      this.leaveRequests
        .find({
          employeeId: employee._id,
          startDate: { $lte: yearEnd },
          endDate: { $gte: yearStart },
        })
        .sort({ startDate: -1 })
        .limit(10)
        .lean()
        .exec(),
      this.leavePolicies.find().lean().exec(),
      this.leaveBalances.find({ employeeId: employee._id, year }).lean().exec(),
      employee.shiftId ? this.shifts.findById(employee.shiftId).lean().exec() : Promise.resolve(null),
      this.projectTimelines
        .find({ employeeId: employee._id })
        .sort({ dueDate: 1 })
        .lean()
        .exec(),
      this.assignedProjectsModel
        .find({
          category: ProjectCategory.ASSIGNED,
          $or: [{ assigneeIds: employee._id }, { leadId: employee._id }],
        })
        .sort({ dueDate: 1 })
        .lean()
        .exec(),
    ]);

    const monthAttendance = trailingAttendance.filter((r) => r.date >= monthDates[0] && r.date <= monthEndDate);
    const presentDays = monthAttendance.filter((r) => r.status === AttendanceStatus.PRESENT).length;
    const lateDays = monthAttendance.filter((r) => r.status === AttendanceStatus.LATE).length;
    const halfDays = monthAttendance.filter((r) => r.status === AttendanceStatus.HALF_DAY).length;
    const clockedInDays = monthAttendance.filter((r) => Boolean(r.clockIn)).length;
    const totalWorkedMinutes = monthAttendance.reduce((s, r) => s + (r.netWorkingMinutes || 0), 0);
    const totalBreakMinutes = monthAttendance.reduce((s, r) => s + (r.totalBreakMinutes || 0), 0);
    const totalOvertimeMinutes = monthAttendance.reduce((s, r) => s + (r.overtimeMinutes || 0), 0);
    const totalLateMinutes = monthAttendance.reduce((s, r) => s + (r.lateMinutes || 0), 0);
    const lateOccurrences = monthAttendance.filter((r) => (r.lateMinutes || 0) > 0);
    const punctualityRate = clockedInDays > 0 ? Math.round((presentDays / clockedInDays) * 100) : 100;

    // Longest consecutive on-time streak in the selected month
    let currentStreak = 0;
    let onTimeStreak = 0;
    for (const rec of monthAttendance) {
      if (!rec.clockIn) continue;
      if (rec.status === AttendanceStatus.PRESENT) {
        currentStreak += 1;
        if (currentStreak > onTimeStreak) onTimeStreak = currentStreak;
      } else {
        currentStreak = 0;
      }
    }

    const teamClocked = teamMonthAttendance.filter((r) => Boolean(r.clockIn));
    const teamPresent = teamMonthAttendance.filter((r) => r.status === AttendanceStatus.PRESENT).length;
    const teamAveragePunctualityRate =
      teamClocked.length > 0 ? Math.round((teamPresent / teamClocked.length) * 100) : 100;
    const teamAverageWorkedMinutesPerDay =
      teamClocked.length > 0
        ? Math.round(
            teamClocked.reduce((s, r) => s + (r.netWorkingMinutes || 0), 0) / teamClocked.length,
          )
        : 0;

    const monthlyTrend = this.buildMonthlyPunctualityTrend(trailingMonths, trailingAttendance);

    const approvedMonthLeaves = yearLeaves.filter(
      (l) =>
        l.status === LeaveRequestStatus.APPROVED &&
        new Date(l.startDate) <= monthEnd &&
        new Date(l.endDate) >= monthStart,
    );

    const dailyLog = monthDates
      .map((date) => {
        const record = monthAttendance.find((r) => r.date === date);
        const midUtc = new Date(`${date}T12:00:00.000Z`);
        const leave = approvedMonthLeaves.find(
          (l) => new Date(l.startDate) <= midUtc && new Date(l.endDate) >= midUtc,
        );
        if (!record && !leave) return null;
        return {
          date,
          status: record ? record.status : AttendanceStatus.ON_LEAVE,
          clockIn: record?.clockIn ?? null,
          clockOut: record?.clockOut ?? null,
          lateMinutes: record?.lateMinutes ?? 0,
          workedMinutes: record?.netWorkingMinutes ?? 0,
          overtimeMinutes: record?.overtimeMinutes ?? 0,
          leaveType: leave?.leaveType ?? null,
          isHalfDay: leave ? Boolean(leave.isHalfDay) : false,
        };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

    const leaveBalances = LEAVE_TYPE_ORDER.map((leaveType) => {
      const policy = policies.find((p) => p.leaveType === leaveType);
      const defaults = DefaultLeaveQuotas[leaveType];
      const baseQuotaDays = policy?.annualQuota ?? defaults.days;
      const adjustmentDays =
        yearAdjustments.find((a) => a.leaveType === leaveType)?.adjustmentDays ?? 0;
      const allocatedDays = Math.max(0, roundHalfDays(baseQuotaDays + adjustmentDays));
      const usedDays = roundHalfDays(
        yearLeaves
          .filter((l) => l.leaveType === leaveType && l.status === LeaveRequestStatus.APPROVED)
          .reduce(
            (s, l) =>
              s + this.countDaysInRange(l.startDate, l.endDate, yearStart, yearEnd, Boolean(l.isHalfDay)),
            0,
          ),
      );
      const pendingDays = roundHalfDays(
        yearLeaves
          .filter((l) => l.leaveType === leaveType && l.status === LeaveRequestStatus.PENDING)
          .reduce(
            (s, l) =>
              s + this.countDaysInRange(l.startDate, l.endDate, yearStart, yearEnd, Boolean(l.isHalfDay)),
            0,
          ),
      );
      return {
        leaveType,
        label: policy?.label ?? defaults.label,
        allocatedDays,
        usedDays,
        pendingDays,
        availableDays: Math.max(0, roundHalfDays(allocatedDays - usedDays - pendingDays)),
      };
    });

    const formattedProjects = projectEntries.map((project) => this.toProjectResponse(project));
    const projectSummary = this.summarizeProjects(formattedProjects);
    const recognition = this.buildEmployeeRecognition({
      employeeName: employee.name,
      punctualityRate,
      teamAveragePunctualityRate,
      clockedInDays,
      lateDays,
      onTimeStreak,
      projectSummary,
      formattedProjects,
      hubProjects,
    });

    const monthDateObj = new Date(`${month}-01T12:00:00.000Z`);
    const monthLabel = new Intl.DateTimeFormat('en', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(monthDateObj);

    return {
      period: {
        month,
        year,
        monthLabel,
        startDate: monthDates[0],
        endDate: monthEndDate,
      },
      employee: {
        uid: employee.uid,
        employeeCode: employee.employeeCode ?? null,
        name: employee.name,
        email: employee.email,
        designation: employee.designation ?? null,
        joiningDate: employee.joiningDate ?? null,
        photoUrl: employee.photoUrl ?? null,
        shiftName: assignedShift?.name ?? 'Default schedule',
        shiftSchedule: assignedShift ? `${assignedShift.startTime} – ${assignedShift.endTime}` : '11:00 – 17:00',
      },
      punctuality: {
        punctualityRate,
        teamAveragePunctualityRate,
        punctualityDeltaVsTeam: punctualityRate - teamAveragePunctualityRate,
        clockedInDays,
        presentDays,
        lateDays,
        halfDays,
        totalLateMinutes,
        averageLateMinutes:
          lateOccurrences.length > 0 ? Math.round(totalLateMinutes / lateOccurrences.length) : 0,
        onTimeStreak,
        totalWorkedMinutes,
        totalBreakMinutes,
        totalOvertimeMinutes,
        averageWorkedMinutesPerDay:
          clockedInDays > 0 ? Math.round(totalWorkedMinutes / clockedInDays) : 0,
        teamAverageWorkedMinutesPerDay,
        monthlyTrend,
        dailyLog,
      },
      leave: {
        year,
        balances: leaveBalances,
        recentRequests: recentLeaves.map((req) => ({
          _id: (req as { _id?: Types.ObjectId })._id,
          leaveType: req.leaveType,
          startDate: req.startDate,
          endDate: req.endDate,
          totalDays: req.totalDays ?? 1,
          isHalfDay: Boolean(req.isHalfDay),
          halfDayPeriod: req.halfDayPeriod ?? null,
          status: req.status,
          reason: req.reason,
        })),
      },
      projectTimeline: {
        summary: projectSummary,
        items: formattedProjects,
      },
      recognition,
    };
  }

  async compareEmployees(
    actor: AuthenticatedRequestUser,
    uidsParam?: string,
    monthParam?: string,
    yearParam?: number,
  ): Promise<Record<string, unknown>> {
    this.assertCanReadReports(actor);
    if (!this.hasOrgReportAccess(actor)) {
      throw new ForbiddenException('Employee comparison requires organization report permissions');
    }

    const todayKey = this.getLocalDate(new Date());
    const month = this.normalizeMonth(monthParam, todayKey.slice(0, 7));
    const year = this.normalizeYear(yearParam, Number(month.slice(0, 4)));

    const monthDates = this.getMonthDates(month);
    const trailingMonths = this.getTrailingMonths(month, 6);
    const trendStartDate = `${trailingMonths[0]}-01`;
    const monthEndDate = monthDates[monthDates.length - 1];
    const yearStart = new Date(Date.UTC(year, 0, 1, 0, 0, 0, 0));
    const yearEnd = new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999));

    const allActive = await this.employees
      .find({ status: EmployeeStatus.ACTIVE, roles: { $ne: UserRole.SUPERADMIN } })
      .sort({ name: 1 })
      .exec();
    const requestedUids = (uidsParam ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);

    const selectedEmployees = requestedUids.length
      ? allActive.filter((emp) => requestedUids.includes(emp.uid)).slice(0, 6)
      : allActive.slice(0, Math.min(4, allActive.length));

    const allIds = allActive.map((emp) => emp._id);
    const [
      trailingAttendance,
      yearLeaves,
      policies,
      yearAdjustments,
      activeShifts,
      projectEntries,
    ] = await Promise.all([
      this.attendances
        .find({
          employeeId: { $in: allIds },
          date: { $gte: trendStartDate, $lte: monthEndDate },
        })
        .lean()
        .exec(),
      this.leaveRequests
        .find({
          employeeId: { $in: allIds },
          status: { $in: [LeaveRequestStatus.PENDING, LeaveRequestStatus.APPROVED] },
          startDate: { $lte: yearEnd },
          endDate: { $gte: yearStart },
        })
        .lean()
        .exec(),
      this.leavePolicies.find().lean().exec(),
      this.leaveBalances.find({ employeeId: { $in: allIds }, year }).lean().exec(),
      this.shifts.find({ isActive: true }).lean().exec(),
      this.projectTimelines.find({ employeeId: { $in: allIds } }).lean().exec(),
    ]);

    const shiftMap = new Map(activeShifts.map((s) => [s._id.toString(), s]));

    // Compute org-wide benchmark across all active employees
    const allMonthAttendance = trailingAttendance.filter(
      (r) => r.date >= monthDates[0] && r.date <= monthEndDate,
    );
    const allSummaries = allActive.map((emp) => {
      const empId = emp._id.toString();
      const empMonthAtt = allMonthAttendance.filter((r) => r.employeeId.toString() === empId);
      const empYearLeaves = yearLeaves.filter((l) => l.employeeId.toString() === empId);
      const empAdjustments = yearAdjustments.filter((a) => a.employeeId.toString() === empId);
      const empProjects = projectEntries.filter((p) => p.employeeId.toString() === empId);
      const shiftName = emp.shiftId ? (shiftMap.get(emp.shiftId.toString())?.name ?? 'Default schedule') : 'Default schedule';

      return {
        emp,
        row: this.buildEmployeeRowSummary(
          emp,
          empMonthAtt,
          empYearLeaves,
          empAdjustments,
          policies,
          empProjects,
          shiftName,
          yearStart,
          yearEnd,
        ),
        projectsSummary: this.summarizeProjects(empProjects.map((p) => this.toProjectResponse(p))),
        monthlyTrend: this.buildMonthlyPunctualityTrend(
          trailingMonths,
          trailingAttendance.filter((r) => r.employeeId.toString() === empId),
        ),
      };
    });

    const headcount = Math.max(1, allSummaries.length);
    const teamBenchmark = {
      headcount: allSummaries.length,
      avgPunctualityRate: Math.round(
        allSummaries.reduce((s, item) => s + item.row.punctualityRate, 0) / headcount,
      ),
      avgWorkedHours:
        Math.round(
          (allSummaries.reduce((s, item) => s + item.row.workedMinutes, 0) / 60 / headcount) * 10,
        ) / 10,
      avgOvertimeHours:
        Math.round(
          (allSummaries.reduce((s, item) => s + item.row.overtimeMinutes, 0) / 60 / headcount) * 10,
        ) / 10,
      avgLateMinutes: Math.round(
        allSummaries.reduce((s, item) => s + item.row.lateMinutes, 0) / headcount,
      ),
      avgApprovedLeaveDays:
        Math.round((allSummaries.reduce((s, item) => s + item.row.approvedLeaveDaysYear, 0) / headcount) * 10) /
        10,
      avgProjectProgress: Math.round(
        allSummaries.reduce((s, item) => s + item.projectsSummary.averageProgress, 0) / headcount,
      ),
    };

    const selectedUidSet = new Set(selectedEmployees.map((e) => e.uid));
    const comparedEmployees = allSummaries
      .filter((item) => selectedUidSet.has(item.emp.uid))
      .map((item) => ({
        uid: item.row.uid,
        employeeCode: item.row.employeeCode,
        name: item.row.name,
        email: item.row.email,
        designation: item.row.designation,
        shiftName: item.row.shiftName,
        attendance: {
          presentDays: item.row.presentDays,
          lateDays: item.row.lateDays,
          halfDays: item.row.halfDays,
          workedMinutes: item.row.workedMinutes,
          overtimeMinutes: item.row.overtimeMinutes,
          lateMinutes: item.row.lateMinutes,
          punctualityRate: item.row.punctualityRate,
          punctualityDeltaVsTeam: item.row.punctualityRate - teamBenchmark.avgPunctualityRate,
          monthlyTrend: item.monthlyTrend,
        },
        leave: {
          approvedDaysYear: item.row.approvedLeaveDaysYear,
          pendingDaysYear: item.row.pendingLeaveDaysYear,
          remainingBalances: item.row.remainingBalances,
        },
        projects: item.projectsSummary,
      }));

    const monthDateObj = new Date(`${month}-01T12:00:00.000Z`);
    const monthLabel = new Intl.DateTimeFormat('en', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(monthDateObj);

    return {
      period: { month, year, monthLabel },
      availableEmployees: allActive.map((emp) => ({
        uid: emp.uid,
        employeeCode: emp.employeeCode ?? null,
        name: emp.name,
        designation: emp.designation ?? null,
      })),
      teamBenchmark,
      employees: comparedEmployees,
    };
  }

  async listProjects(
    actor: AuthenticatedRequestUser,
    uidParam?: string,
  ): Promise<Record<string, unknown>[]> {
    this.assertCanReadReports(actor);
    const organizationScope = this.hasOrgReportAccess(actor);

    let filter: Record<string, unknown> = {};
    if (organizationScope) {
      if (uidParam) {
        const target = await this.findActiveEmployee(uidParam);
        filter = { employeeId: target._id };
      }
    } else {
      const self = await this.findActiveEmployee(actor.uid);
      if (uidParam && uidParam !== actor.uid) {
        throw new ForbiddenException('You can only view your own project timelines');
      }
      filter = { employeeId: self._id };
    }

    const items = await this.projectTimelines
      .find(filter)
      .sort({ dueDate: 1 })
      .populate('employeeId', 'uid employeeCode name email designation')
      .exec();
    return items.map((item) => this.toProjectResponse(item));
  }

  async createProject(
    actor: AuthenticatedRequestUser,
    input: CreateProjectTimelineInput,
  ): Promise<Record<string, unknown>> {
    this.assertCanReadReports(actor);
    if (actor.impersonatedBy) {
      throw new ForbiddenException('An impersonated session is read-only');
    }

    const organizationScope = this.hasOrgReportAccess(actor);
    const targetUid = input.employeeUid?.trim() || actor.uid;
    if (!organizationScope && targetUid !== actor.uid) {
      throw new ForbiddenException('You can only create project timelines for yourself');
    }

    const targetEmployee = await this.findActiveEmployee(targetUid);
    const creator = await this.findActiveEmployee(actor.uid);
    const validated = this.validateProjectInput(input);

    const created = await this.projectTimelines.create({
      employeeId: targetEmployee._id,
      projectName: validated.projectName,
      role: validated.role,
      status: validated.status,
      startDate: validated.startDate,
      dueDate: validated.dueDate,
      completedAt: validated.status === ProjectTimelineStatus.COMPLETED ? new Date() : null,
      progressPercent: validated.progressPercent,
      notes: validated.notes,
      createdBy: creator._id,
    });

    const populated = await this.projectTimelines
      .findById(created._id)
      .populate('employeeId', 'uid employeeCode name email designation')
      .exec();
    return this.toProjectResponse(populated ?? created);
  }

  async updateProject(
    actor: AuthenticatedRequestUser,
    id: string,
    input: Partial<CreateProjectTimelineInput>,
  ): Promise<Record<string, unknown>> {
    this.assertCanReadReports(actor);
    if (actor.impersonatedBy) {
      throw new ForbiddenException('An impersonated session is read-only');
    }
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Project timeline not found');

    const project = await this.projectTimelines.findById(id).exec();
    if (!project) throw new NotFoundException('Project timeline not found');

    const organizationScope = this.hasOrgReportAccess(actor);
    const currentEmployee = await this.findActiveEmployee(actor.uid);
    if (!organizationScope && project.employeeId.toString() !== currentEmployee._id.toString()) {
      throw new ForbiddenException('You can only edit your own project timelines');
    }

    const merged: CreateProjectTimelineInput = {
      projectName: input.projectName ?? project.projectName,
      role: input.role ?? project.role,
      status: input.status ?? project.status,
      startDate: input.startDate ?? project.startDate.toISOString(),
      dueDate: input.dueDate ?? project.dueDate.toISOString(),
      progressPercent:
        input.progressPercent !== undefined ? input.progressPercent : project.progressPercent,
      notes: input.notes !== undefined ? input.notes : (project.notes ?? undefined),
    };
    const validated = this.validateProjectInput(merged);

    project.projectName = validated.projectName;
    project.role = validated.role;
    project.status = validated.status;
    project.startDate = validated.startDate;
    project.dueDate = validated.dueDate;
    project.progressPercent = validated.progressPercent;
    project.notes = validated.notes;
    if (validated.status === ProjectTimelineStatus.COMPLETED && !project.completedAt) {
      project.completedAt = new Date();
    } else if (validated.status !== ProjectTimelineStatus.COMPLETED) {
      project.completedAt = null;
    }

    await project.save();
    const populated = await this.projectTimelines
      .findById(project._id)
      .populate('employeeId', 'uid employeeCode name email designation')
      .exec();
    return this.toProjectResponse(populated ?? project);
  }

  async deleteProject(
    actor: AuthenticatedRequestUser,
    id: string,
  ): Promise<{ message: string }> {
    this.assertCanReadReports(actor);
    if (actor.impersonatedBy) {
      throw new ForbiddenException('An impersonated session is read-only');
    }
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Project timeline not found');

    const project = await this.projectTimelines.findById(id).exec();
    if (!project) throw new NotFoundException('Project timeline not found');

    const organizationScope = this.hasOrgReportAccess(actor);
    const currentEmployee = await this.findActiveEmployee(actor.uid);
    if (!organizationScope && project.employeeId.toString() !== currentEmployee._id.toString()) {
      throw new ForbiddenException('You can only delete your own project timelines');
    }

    await this.projectTimelines.deleteOne({ _id: project._id }).exec();
    return { message: 'Project timeline deleted' };
  }

  private buildEmployeeRowSummary(
    emp: Employee & { _id: Types.ObjectId },
    empAttendance: Array<{
      status: AttendanceStatus;
      clockIn?: Date;
      netWorkingMinutes?: number;
      overtimeMinutes?: number;
      lateMinutes?: number;
    }>,
    empYearLeaves: Array<{
      leaveType: LeaveType;
      status: LeaveRequestStatus;
      startDate: Date;
      endDate: Date;
      isHalfDay?: boolean;
    }>,
    empAdjustments: Array<{ leaveType: LeaveType; adjustmentDays: number }>,
    policies: Array<{ leaveType: LeaveType; annualQuota: number }>,
    empProjects: Array<any>,
    shiftName: string,
    yearStart: Date,
    yearEnd: Date,
  ) {
    const empPresent = empAttendance.filter((r) => r.status === AttendanceStatus.PRESENT).length;
    const empLate = empAttendance.filter((r) => r.status === AttendanceStatus.LATE).length;
    const empHalf = empAttendance.filter((r) => r.status === AttendanceStatus.HALF_DAY).length;
    const empClocked = empAttendance.filter((r) => Boolean(r.clockIn)).length;
    const empWorkedMinutes = empAttendance.reduce((s, r) => s + (r.netWorkingMinutes || 0), 0);
    const empOvertimeMinutes = empAttendance.reduce((s, r) => s + (r.overtimeMinutes || 0), 0);
    const empLateMinutes = empAttendance.reduce((s, r) => s + (r.lateMinutes || 0), 0);

    const remainingByType = Object.fromEntries(
      LEAVE_TYPE_ORDER.map((leaveType) => {
        const policy = policies.find((p) => p.leaveType === leaveType);
        const base = policy?.annualQuota ?? DefaultLeaveQuotas[leaveType].days;
        const adj = empAdjustments.find((a) => a.leaveType === leaveType)?.adjustmentDays ?? 0;
        const allocated = Math.max(0, roundHalfDays(base + adj));
        const used = roundHalfDays(
          empYearLeaves
            .filter((l) => l.leaveType === leaveType && l.status === LeaveRequestStatus.APPROVED)
            .reduce(
              (s, l) =>
                s + this.countDaysInRange(l.startDate, l.endDate, yearStart, yearEnd, Boolean(l.isHalfDay)),
              0,
            ),
        );
        const pending = roundHalfDays(
          empYearLeaves
            .filter((l) => l.leaveType === leaveType && l.status === LeaveRequestStatus.PENDING)
            .reduce(
              (s, l) =>
                s + this.countDaysInRange(l.startDate, l.endDate, yearStart, yearEnd, Boolean(l.isHalfDay)),
              0,
            ),
        );
        return [leaveType, Math.max(0, roundHalfDays(allocated - used - pending))];
      }),
    );

    const approvedLeaveDaysYear = roundHalfDays(
      empYearLeaves
        .filter((l) => l.status === LeaveRequestStatus.APPROVED)
        .reduce(
          (s, l) =>
            s + this.countDaysInRange(l.startDate, l.endDate, yearStart, yearEnd, Boolean(l.isHalfDay)),
          0,
        ),
    );
    const pendingLeaveDaysYear = roundHalfDays(
      empYearLeaves
        .filter((l) => l.status === LeaveRequestStatus.PENDING)
        .reduce(
          (s, l) =>
            s + this.countDaysInRange(l.startDate, l.endDate, yearStart, yearEnd, Boolean(l.isHalfDay)),
          0,
        ),
    );

    const projectSummary = this.summarizeProjects(empProjects.map((p) => this.toProjectResponse(p)));

    return {
      uid: emp.uid,
      employeeCode: emp.employeeCode ?? null,
      name: emp.name,
      email: emp.email,
      designation: emp.designation ?? null,
      shiftName,
      presentDays: empPresent,
      lateDays: empLate,
      halfDays: empHalf,
      workedMinutes: empWorkedMinutes,
      overtimeMinutes: empOvertimeMinutes,
      lateMinutes: empLateMinutes,
      punctualityRate: empClocked > 0 ? Math.round((empPresent / empClocked) * 100) : 100,
      approvedLeaveDaysYear,
      pendingLeaveDaysYear,
      remainingBalances: {
        annual: remainingByType[LeaveType.ANNUAL] ?? 0,
        sick: remainingByType[LeaveType.SICK] ?? 0,
        mourning: remainingByType[LeaveType.MOURNING] ?? 0,
        paternal: remainingByType[LeaveType.PATERNAL] ?? 0,
        unpaid: remainingByType[LeaveType.UNPAID] ?? 0,
      },
      projectStats: projectSummary,
    };
  }

  private buildMonthlyPunctualityTrend(
    months: string[],
    records: Array<{
      date: string;
      status: AttendanceStatus;
      clockIn?: Date;
      netWorkingMinutes?: number;
      lateMinutes?: number;
    }>,
  ) {
    return months.map((monthKey) => {
      const mRecords = records.filter((r) => r.date.startsWith(monthKey));
      const clocked = mRecords.filter((r) => Boolean(r.clockIn));
      const present = mRecords.filter((r) => r.status === AttendanceStatus.PRESENT).length;
      const late = mRecords.filter((r) => r.status === AttendanceStatus.LATE).length;
      const halfDay = mRecords.filter((r) => r.status === AttendanceStatus.HALF_DAY).length;
      const workedMinutes = mRecords.reduce((s, r) => s + (r.netWorkingMinutes || 0), 0);
      const lateMinutes = mRecords.reduce((s, r) => s + (r.lateMinutes || 0), 0);
      const dateObj = new Date(`${monthKey}-01T12:00:00.000Z`);
      const monthLabel = new Intl.DateTimeFormat('en', {
        month: 'short',
        year: '2-digit',
        timeZone: 'UTC',
      }).format(dateObj);

      return {
        month: monthKey,
        monthLabel,
        clockedInDays: clocked.length,
        presentDays: present,
        lateDays: late,
        halfDays: halfDay,
        punctualityRate: clocked.length > 0 ? Math.round((present / clocked.length) * 100) : 100,
        workedHours: Math.round((workedMinutes / 60) * 10) / 10,
        lateMinutes,
      };
    });
  }

  private validateProjectInput(input: CreateProjectTimelineInput) {
    if (!input || typeof input.projectName !== 'string' || !input.projectName.trim()) {
      throw new ConflictException('projectName is required');
    }
    if (input.projectName.trim().length > 140) {
      throw new ConflictException('projectName must be at most 140 characters');
    }
    const role = typeof input.role === 'string' && input.role.trim() ? input.role.trim() : 'Contributor';
    if (role.length > 100) {
      throw new ConflictException('role must be at most 100 characters');
    }
    const status = input.status ?? ProjectTimelineStatus.IN_PROGRESS;
    if (!PROJECT_STATUSES.includes(status)) {
      throw new ConflictException(`status must be one of: ${PROJECT_STATUSES.join(', ')}`);
    }
    const startDate = new Date(input.startDate);
    const dueDate = new Date(input.dueDate);
    if (!input.startDate || !input.dueDate || Number.isNaN(startDate.getTime()) || Number.isNaN(dueDate.getTime())) {
      throw new ConflictException('startDate and dueDate must be valid dates');
    }
    if (startDate > dueDate) {
      throw new ConflictException('startDate must be on or before dueDate');
    }
    let progressPercent =
      input.progressPercent !== undefined ? Number(input.progressPercent) : status === ProjectTimelineStatus.COMPLETED ? 100 : 0;
    if (!Number.isFinite(progressPercent) || progressPercent < 0 || progressPercent > 100) {
      throw new ConflictException('progressPercent must be between 0 and 100');
    }
    progressPercent = Math.round(progressPercent);
    if (status === ProjectTimelineStatus.COMPLETED && input.progressPercent === undefined) {
      progressPercent = 100;
    }
    if (input.notes !== undefined && input.notes !== null && (typeof input.notes !== 'string' || input.notes.length > 1000)) {
      throw new ConflictException('notes must be a string up to 1000 characters');
    }

    return {
      projectName: input.projectName.trim(),
      role,
      status,
      startDate,
      dueDate,
      progressPercent,
      notes: input.notes?.trim() || null,
    };
  }

  private toProjectResponse(project: any) {
    const dueDate = new Date(project.dueDate);
    const completedAt = project.completedAt ? new Date(project.completedAt) : null;
    const now = new Date();
    const isCompleted = project.status === ProjectTimelineStatus.COMPLETED;
    const isOverdue = !isCompleted && dueDate < now;
    const deliveredOnTime = isCompleted ? (completedAt ? completedAt <= dueDate : true) : false;

    return {
      _id: project._id,
      employeeId: project.employeeId,
      projectName: project.projectName,
      role: project.role,
      status: project.status,
      startDate: project.startDate,
      dueDate: project.dueDate,
      completedAt: project.completedAt ?? null,
      progressPercent: project.progressPercent ?? 0,
      notes: project.notes ?? null,
      isOverdue,
      deliveredOnTime,
    };
  }

  private summarizeProjects(items: Array<ReturnType<ReportsService['toProjectResponse']>>) {
    const total = items.length;
    const completed = items.filter((p) => p.status === ProjectTimelineStatus.COMPLETED).length;
    const inProgress = items.filter((p) => p.status === ProjectTimelineStatus.IN_PROGRESS).length;
    const delayed = items.filter((p) => p.status === ProjectTimelineStatus.DELAYED || p.isOverdue).length;
    const onTimeCompleted = items.filter(
      (p) => p.status === ProjectTimelineStatus.COMPLETED && p.deliveredOnTime,
    ).length;
    const averageProgress =
      total > 0 ? Math.round(items.reduce((s, p) => s + p.progressPercent, 0) / total) : 0;
    const onTimeRate = completed > 0 ? Math.round((onTimeCompleted / completed) * 100) : 100;

    return {
      total,
      completed,
      inProgress,
      delayed,
      averageProgress,
      onTimeRate,
    };
  }

  private buildEmployeeRecognition(input: {
    employeeName: string;
    punctualityRate: number;
    teamAveragePunctualityRate: number;
    clockedInDays: number;
    lateDays: number;
    onTimeStreak: number;
    projectSummary: {
      total: number;
      completed: number;
      inProgress: number;
      delayed: number;
      averageProgress: number;
      onTimeRate: number;
    };
    formattedProjects: Array<{
      projectName: string;
      status: ProjectTimelineStatus;
      deliveredOnTime: boolean;
      notes: string | null;
      progressPercent: number;
    }>;
    hubProjects: Array<{
      title: string;
      status: ProjectStatus;
      progressPercent: number;
      dueDate?: Date | null;
      notes?: string | null;
      checklist?: Array<{ label: string; done: boolean }>;
      resources?: Array<{ usedQty: number; requiredQty: number; status: string }>;
    }>;
  }) {
    const firstName = input.employeeName.trim().split(/\s+/)[0] || input.employeeName;

    // 1. Punctuality pillar
    const hasClockIns = input.clockedInDays > 0;
    const punctualityGold = hasClockIns && input.punctualityRate >= 95 && input.lateDays === 0;
    const punctualitySilver = hasClockIns && input.punctualityRate >= 85;
    const punctualityTier = punctualityGold ? 'gold' : punctualitySilver ? 'silver' : 'growing';
    const punctualityPraise = !hasClockIns
      ? `Ready to build a strong attendance streak, ${firstName}. Consistent on-time check-ins help keep quiet studio setups and morning prep running seamlessly.`
      : punctualityGold
        ? `Exceptional punctuality, ${firstName}! ${input.punctualityRate}% on-time across ${input.clockedInDays} shift(s) with a ${input.onTimeStreak}-day streak sets the gold standard for studio discipline.`
        : punctualitySilver
          ? `Strong reliability, ${firstName} — ${input.punctualityRate}% on-time (${input.onTimeStreak}-day current streak) keeps set prep, mic checks, and crew handoffs moving smoothly.`
          : `${firstName} logged ${input.clockedInDays} shift(s) at ${input.punctualityRate}% on-time. Keep tightening arrival timing to match the ${input.teamAveragePunctualityRate}% team benchmark.`;

    // 2. Timely project completion pillar (combining ProjectTimeline + Projects Hub)
    const completedHubProjects = input.hubProjects.filter((p) => p.status === ProjectStatus.COMPLETED);
    const completedTimelineProjects = input.formattedProjects.filter(
      (p) => p.status === ProjectTimelineStatus.COMPLETED,
    );
    const totalTrackedProjects = input.formattedProjects.length + input.hubProjects.length;
    const totalCompletedProjects = completedTimelineProjects.length + completedHubProjects.length;
    const latestCompletedTitle =
      completedHubProjects[0]?.title ??
      completedTimelineProjects[0]?.projectName ??
      input.hubProjects[0]?.title ??
      input.formattedProjects[0]?.projectName ??
      null;
    const combinedOnTimeRate =
      input.formattedProjects.length > 0
        ? input.projectSummary.onTimeRate
        : completedHubProjects.length > 0
          ? 100
          : input.hubProjects.length > 0
            ? Math.round(
                input.hubProjects.reduce((sum, p) => sum + (p.progressPercent || 0), 0) /
                  input.hubProjects.length,
              )
            : 0;
    const completionGold = totalCompletedProjects > 0 && combinedOnTimeRate >= 90;
    const completionSilver =
      totalCompletedProjects > 0 ||
      input.projectSummary.averageProgress >= 60 ||
      input.hubProjects.some((p) => p.progressPercent >= 60);
    const completionTier = completionGold ? 'gold' : completionSilver ? 'silver' : 'growing';
    const completionPraise =
      totalTrackedProjects === 0
        ? `No assigned projects recorded for this period yet. Once builds are assigned, timely milestone execution and deadline tracking will unlock delivery badges.`
        : completionGold
          ? `Outstanding deadline execution, ${firstName}! Completing ${totalCompletedProjects} project(s)${latestCompletedTitle ? ` including "${latestCompletedTitle}"` : ''} on schedule kept our production calendar locked.`
          : completionSilver
            ? `Solid build momentum, ${firstName}! Steady milestone progress${latestCompletedTitle ? ` on "${latestCompletedTitle}"` : ''} is keeping upcoming shooting and editing windows on track.`
            : `Building momentum across ${totalTrackedProjects} assigned project(s). Focusing on stage milestones and cure buffers will help wrap "${latestCompletedTitle ?? 'active builds'}" cleanly on time.`;

    // 3. Clean project & asset handover pillar
    let totalChecklistItems = 0;
    let doneChecklistItems = 0;
    let loggedResourceCount = 0;
    let documentedNotesCount = 0;
    for (const p of input.hubProjects) {
      for (const item of p.checklist ?? []) {
        totalChecklistItems += 1;
        if (item.done) doneChecklistItems += 1;
      }
      for (const res of p.resources ?? []) {
        if (res.usedQty > 0 || res.status === 'ready') loggedResourceCount += 1;
      }
      if (p.notes && p.notes.trim().length > 0) documentedNotesCount += 1;
    }
    for (const p of input.formattedProjects) {
      if (p.notes && p.notes.trim().length > 0) documentedNotesCount += 1;
    }
    const checklistRatio =
      totalChecklistItems > 0 ? Math.round((doneChecklistItems / totalChecklistItems) * 100) : 0;
    const handoverGold =
      (totalChecklistItems > 0 && checklistRatio >= 85) ||
      (totalCompletedProjects > 0 && documentedNotesCount > 0 && loggedResourceCount > 0);
    const handoverSilver =
      doneChecklistItems > 0 || loggedResourceCount > 0 || documentedNotesCount > 0;
    const handoverTier = handoverGold ? 'gold' : handoverSilver ? 'silver' : 'growing';
    const handoverMetricLabel =
      totalChecklistItems > 0
        ? `${doneChecklistItems}/${totalChecklistItems} checks · ${loggedResourceCount} resources logged`
        : documentedNotesCount > 0 || loggedResourceCount > 0
          ? `${documentedNotesCount} handover note(s) · ${loggedResourceCount} resource log(s)`
          : totalCompletedProjects > 0
            ? `${totalCompletedProjects} wrapped build(s)`
            : 'Awaiting handover logs';
    const handoverPraise = handoverGold
      ? `Gold-standard handover, ${firstName}! Verified shoot checklists (${doneChecklistItems}/${totalChecklistItems}), logged material usage, and clear handover notes let the next crew or editor step in with zero guesswork.`
      : handoverSilver
        ? `Clean studio coordination, ${firstName} — keeping resource counts and handover notes updated saves valuable prep time for the rest of the production team.`
        : `Log consumed materials, verify shoot checklists, and add brief shift handover notes on your projects to make transitions effortless for teammates.`;

    const badges: string[] = [];
    if (punctualityGold) badges.push('Pillar of Punctuality');
    else if (punctualitySilver) badges.push('On-Time Reliability');
    if (input.onTimeStreak >= 5) badges.push(`${input.onTimeStreak}-Day On-Time Streak`);
    if (completionGold) badges.push('On-Time Project Delivery');
    if (handoverGold) badges.push('Gold-Standard Handover');
    if (badges.length === 0) badges.push('Studio Contributor');

    const goldCount = [punctualityTier, completionTier, handoverTier].filter((t) => t === 'gold').length;
    const headline =
      goldCount === 3
        ? `All-Round Studio MVP — Punctuality, On-Time Delivery & Clean Handover`
        : goldCount >= 1
          ? `Recognized Contributor — ${badges[0]}`
          : `Active Studio Progress — ${input.employeeName}`;

    const summaryMessage =
      goldCount >= 2
        ? `Thank you, ${firstName}, for raising the bar across attendance reliability, deadline execution, and organized project handovers.`
        : `Thank you for your ongoing contribution, ${firstName}. Here is your personalized breakdown across punctuality, timely delivery, and handover readiness.`;

    return {
      headline,
      summaryMessage,
      badges,
      pillars: [
        {
          category: 'punctuality',
          title: 'Punctuality & Studio Discipline',
          badgeTitle: punctualityGold
            ? 'Pillar of Punctuality'
            : punctualitySilver
              ? 'Reliable Attendance'
              : 'Arrival Focus',
          tier: punctualityTier,
          metricLabel: hasClockIns
            ? `${input.punctualityRate}% on-time · ${input.onTimeStreak}d streak`
            : 'No clock-ins in period',
          praiseText: punctualityPraise,
        },
        {
          category: 'completion',
          title: 'Timely Project Completion',
          badgeTitle: completionGold
            ? 'On-Time Delivery Champion'
            : completionSilver
              ? 'Steady Build Progress'
              : 'Milestone Kickoff',
          tier: completionTier,
          metricLabel:
            totalTrackedProjects > 0
              ? `${totalCompletedProjects}/${totalTrackedProjects} completed · ${combinedOnTimeRate}% on-time/progress`
              : 'No assigned projects yet',
          praiseText: completionPraise,
        },
        {
          category: 'handover',
          title: 'Clean Project & Asset Handover',
          badgeTitle: handoverGold
            ? 'Gold-Standard Handover'
            : handoverSilver
              ? 'Organized Handoff'
              : 'Handover Readiness',
          tier: handoverTier,
          metricLabel: handoverMetricLabel,
          praiseText: handoverPraise,
        },
      ],
    };
  }

  private hasOrgReportAccess(actor: AuthenticatedRequestUser): boolean {
    return (
      !actor.impersonatedBy &&
      (hasPermission(actor, Permission.VIEW_ALL_ATTENDANCE) ||
        hasPermission(actor, Permission.MANAGE_LEAVE))
    );
  }

  private assertCanReadReports(actor: AuthenticatedRequestUser): void {
    const allowed = actor.roles.some((role) => RolePermissions[role]?.includes(Permission.VIEW_REPORTS));
    if (!allowed) {
      throw new ForbiddenException('Permission denied: view_reports');
    }
  }

  private async findActiveEmployee(uid: string) {
    const employee = await this.employees.findOne({ uid, status: EmployeeStatus.ACTIVE }).exec();
    if (!employee) throw new NotFoundException('Active employee not found');
    return employee;
  }

  private normalizeMonth(monthParam: string | undefined, fallback: string): string {
    if (!monthParam) return fallback;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam)) {
      throw new ConflictException('month must use YYYY-MM format');
    }
    return monthParam;
  }

  private normalizeYear(yearParam: number | undefined, fallback: number): number {
    if (yearParam === undefined || yearParam === null || Number.isNaN(yearParam)) return fallback;
    if (!Number.isInteger(yearParam) || yearParam < 2000 || yearParam > 2100) {
      throw new ConflictException('year must be a valid 4-digit year');
    }
    return yearParam;
  }

  private getMonthDates(month: string): string[] {
    const [yearStr, monthStr] = month.split('-');
    const year = Number(yearStr);
    const monthIndex = Number(monthStr) - 1;
    const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
    return Array.from({ length: daysInMonth }, (_, i) => {
      const day = String(i + 1).padStart(2, '0');
      return `${yearStr}-${monthStr}-${day}`;
    });
  }

  private getTrailingMonths(endMonth: string, count: number): string[] {
    const [yearStr, monthStr] = endMonth.split('-');
    const endYear = Number(yearStr);
    const endMonthIdx = Number(monthStr) - 1;
    return Array.from({ length: count }, (_, index) => {
      const offset = index - (count - 1);
      const d = new Date(Date.UTC(endYear, endMonthIdx + offset, 1));
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    });
  }

  private countDaysInRange(
    startDate: Date,
    endDate: Date,
    rangeStart: Date,
    rangeEnd: Date,
    isHalfDay: boolean,
  ): number {
    const startUtc = Date.UTC(
      new Date(startDate).getUTCFullYear(),
      new Date(startDate).getUTCMonth(),
      new Date(startDate).getUTCDate(),
    );
    const endUtc = Date.UTC(
      new Date(endDate).getUTCFullYear(),
      new Date(endDate).getUTCMonth(),
      new Date(endDate).getUTCDate(),
    );
    const rangeStartUtc = Date.UTC(
      rangeStart.getUTCFullYear(),
      rangeStart.getUTCMonth(),
      rangeStart.getUTCDate(),
    );
    const rangeEndUtc = Date.UTC(
      rangeEnd.getUTCFullYear(),
      rangeEnd.getUTCMonth(),
      rangeEnd.getUTCDate(),
    );
    const overlapStart = Math.max(startUtc, rangeStartUtc);
    const overlapEnd = Math.min(endUtc, rangeEndUtc);
    if (overlapStart > overlapEnd) return 0;
    if (isHalfDay) return 0.5;
    return Math.round((overlapEnd - overlapStart) / MS_PER_DAY) + 1;
  }

  private getLocalDate(date: Date): string {
    const timeZone = this.config.get<string>('COMPANY_TIMEZONE') || 'Asia/Kathmandu';
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const values = Object.fromEntries(
      parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]),
    );
    return `${values.year}-${values.month}-${values.day}`;
  }
}
