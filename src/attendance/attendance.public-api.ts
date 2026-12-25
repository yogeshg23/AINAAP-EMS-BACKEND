import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AttendanceCorrection } from '../attendance-corrections/schemas/attendance-correction.schema';
import type { ApprovalStatus, AttendanceStatus } from '../common/enums/hrms.enums';
import { Attendance } from './schemas/attendance.schema';

export interface AttendanceRecordDto {
  readonly id: Types.ObjectId;
  readonly employeeId: Types.ObjectId;
  readonly date: string;
  readonly clockIn: Date | null;
  readonly clockOut: Date | null;
  readonly totalOfficeMinutes: number;
  readonly totalBreakMinutes: number;
  readonly netWorkingMinutes: number;
  readonly lateMinutes: number;
  readonly overtimeMinutes: number;
  readonly status: AttendanceStatus;
  readonly shiftId: Types.ObjectId | null;
  readonly monthlyLateCount: number;
  readonly halfDayReason: string | null;
}

export interface AttendanceCorrectionSummaryDto {
  readonly id: Types.ObjectId;
  readonly employeeId: Types.ObjectId;
  readonly date: string | null;
  readonly status: ApprovalStatus;
  readonly createdAt: Date | null;
}

@Injectable()
export class AttendancePublicApi {
  constructor(
    @InjectModel(Attendance.name) private readonly attendances: Model<Attendance>,
    @InjectModel(AttendanceCorrection.name) private readonly corrections: Model<AttendanceCorrection>,
  ) {}

  async findByDateRange(params: {
    startDate: string;
    endDate: string;
    employeeIds?: readonly Types.ObjectId[];
  }): Promise<AttendanceRecordDto[]> {
    const query: Record<string, unknown> = {
      date: { $gte: params.startDate, $lte: params.endDate },
    };
    if (params.employeeIds) {
      if (params.employeeIds.length === 0) return [];
      query['employeeId'] = { $in: [...params.employeeIds] };
    }
    const docs = await this.attendances.find(query).lean().exec();
    return docs.map((doc) => ({
      id: doc._id as Types.ObjectId,
      employeeId: doc.employeeId,
      date: doc.date,
      clockIn: doc.clockIn ?? null,
      clockOut: doc.clockOut ?? null,
      totalOfficeMinutes: doc.totalOfficeMinutes,
      totalBreakMinutes: doc.totalBreakMinutes,
      netWorkingMinutes: doc.netWorkingMinutes,
      lateMinutes: doc.lateMinutes,
      overtimeMinutes: doc.overtimeMinutes,
      status: doc.status,
      shiftId: doc.shiftId ?? null,
      monthlyLateCount: doc.monthlyLateCount,
      halfDayReason: doc.halfDayReason ?? null,
    }));
  }

  async findCorrections(params: {
    employeeIds?: readonly Types.ObjectId[];
    statuses?: readonly ApprovalStatus[];
  }): Promise<AttendanceCorrectionSummaryDto[]> {
    const query: Record<string, unknown> = {};
    if (params.employeeIds) {
      if (params.employeeIds.length === 0) return [];
      query['employeeId'] = { $in: [...params.employeeIds] };
    }
    if (params.statuses && params.statuses.length > 0) {
      query['status'] = { $in: [...params.statuses] };
    }
    const docs = await this.corrections.find(query).lean().exec();
    return docs.map((doc) => ({
      id: doc._id as Types.ObjectId,
      employeeId: doc.employeeId,
      date: doc.date ?? null,
      status: doc.status,
      createdAt: (doc as { createdAt?: Date }).createdAt ?? null,
    }));
  }
}
