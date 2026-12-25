import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { LeaveRequestStatus, type LeaveType } from '../common/enums/hrms.enums';
import { LeaveBalance } from './schemas/leave-balance.schema';
import { LeavePolicy } from './schemas/leave-policy.schema';
import { LeaveRequest } from './schemas/leave-request.schema';

export interface LeaveRequestSummaryDto {
  readonly id: Types.ObjectId;
  readonly employeeId: Types.ObjectId;
  readonly leaveType: LeaveType;
  readonly startDate: Date;
  readonly endDate: Date;
  readonly totalDays: number | null;
  readonly isHalfDay: boolean;
  readonly status: LeaveRequestStatus;
  readonly reason: string;
}

export interface LeavePolicyDto {
  readonly leaveType: LeaveType;
  readonly label: string;
  readonly annualQuota: number;
  readonly isActive: boolean;
  readonly description: string;
}

export interface LeaveBalanceAdjustmentDto {
  readonly employeeId: Types.ObjectId;
  readonly year: number;
  readonly leaveType: LeaveType;
  readonly adjustmentDays: number;
  readonly note: string | null;
}

@Injectable()
export class LeaveRequestsPublicApi {
  constructor(
    @InjectModel(LeaveRequest.name) private readonly leaveRequests: Model<LeaveRequest>,
    @InjectModel(LeavePolicy.name) private readonly leavePolicies: Model<LeavePolicy>,
    @InjectModel(LeaveBalance.name) private readonly leaveBalances: Model<LeaveBalance>,
  ) {}

  async findApprovedOverlapping(params: {
    employeeIds: readonly Types.ObjectId[];
    rangeStart: Date;
    rangeEnd: Date;
  }): Promise<LeaveRequestSummaryDto[]> {
    if (params.employeeIds.length === 0) return [];
    const docs = await this.leaveRequests
      .find({
        status: LeaveRequestStatus.APPROVED,
        startDate: { $lte: params.rangeEnd },
        endDate: { $gte: params.rangeStart },
        employeeId: { $in: [...params.employeeIds] },
      })
      .lean()
      .exec();
    return docs.map((doc) => this.toRequestDto(doc));
  }

  async findOverlapping(params: {
    employeeIds?: readonly Types.ObjectId[];
    rangeStart: Date;
    rangeEnd: Date;
    statuses?: readonly LeaveRequestStatus[];
  }): Promise<LeaveRequestSummaryDto[]> {
    const query: Record<string, unknown> = {
      startDate: { $lte: params.rangeEnd },
      endDate: { $gte: params.rangeStart },
    };
    if (params.employeeIds) {
      if (params.employeeIds.length === 0) return [];
      query['employeeId'] = { $in: [...params.employeeIds] };
    }
    if (params.statuses && params.statuses.length > 0) {
      query['status'] = { $in: [...params.statuses] };
    }
    const docs = await this.leaveRequests.find(query).lean().exec();
    return docs.map((doc) => this.toRequestDto(doc));
  }

  async countPending(employeeId?: Types.ObjectId): Promise<number> {
    return this.leaveRequests
      .countDocuments({
        status: LeaveRequestStatus.PENDING,
        ...(employeeId ? { employeeId } : {}),
      })
      .exec();
  }

  async listPolicies(): Promise<LeavePolicyDto[]> {
    const docs = await this.leavePolicies.find().lean().exec();
    return docs.map((doc) => ({
      leaveType: doc.leaveType,
      label: doc.label,
      annualQuota: doc.annualQuota,
      isActive: Boolean(doc.isActive),
      description: doc.description ?? '',
    }));
  }

  async listBalanceAdjustments(params: {
    year: number;
    employeeIds?: readonly Types.ObjectId[];
  }): Promise<LeaveBalanceAdjustmentDto[]> {
    const query: Record<string, unknown> = { year: params.year };
    if (params.employeeIds) {
      if (params.employeeIds.length === 0) return [];
      query['employeeId'] = { $in: [...params.employeeIds] };
    }
    const docs = await this.leaveBalances.find(query).lean().exec();
    return docs.map((doc) => ({
      employeeId: doc.employeeId,
      year: doc.year,
      leaveType: doc.leaveType,
      adjustmentDays: doc.adjustmentDays,
      note: doc.note ?? null,
    }));
  }

  private toRequestDto(doc: {
    _id: unknown;
    employeeId: Types.ObjectId;
    leaveType: LeaveType;
    startDate: Date;
    endDate: Date;
    totalDays?: number;
    isHalfDay?: boolean;
    status: LeaveRequestStatus;
    reason: string;
  }): LeaveRequestSummaryDto {
    return {
      id: doc._id as Types.ObjectId,
      employeeId: doc.employeeId,
      leaveType: doc.leaveType,
      startDate: doc.startDate,
      endDate: doc.endDate,
      totalDays: typeof doc.totalDays === 'number' ? doc.totalDays : null,
      isHalfDay: Boolean(doc.isHalfDay),
      status: doc.status,
      reason: doc.reason,
    };
  }
}
