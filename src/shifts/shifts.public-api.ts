import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import { Shift } from './schemas/shift.schema';

export interface ShiftScheduleDto {
  readonly id: Types.ObjectId;
  readonly name: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly breakStart: string;
  readonly requiredMinutes: number;
  readonly allowedBreakMinutes: number;
  readonly gracePeriodMinutes: number;
  readonly halfDayAfterLateDays: number;
  readonly workingDays: string[];
  readonly isDefault: boolean;
  readonly isActive: boolean;
}

@Injectable()
export class ShiftsPublicApi {
  constructor(@InjectModel(Shift.name) private readonly shifts: Model<Shift>) {}

  async findActiveById(shiftId: Types.ObjectId | string | null | undefined): Promise<ShiftScheduleDto | null> {
    if (!shiftId || !isValidObjectId(shiftId)) return null;
    const shift = await this.shifts.findOne({ _id: shiftId, isActive: true }).lean().exec();
    return shift ? this.toDto(shift) : null;
  }

  async listActiveShifts(): Promise<ShiftScheduleDto[]> {
    const shifts = await this.shifts.find({ isActive: true }).lean().exec();
    return shifts.map((shift) => this.toDto(shift));
  }

  private toDto(shift: {
    _id: unknown;
    name: string;
    startTime: string;
    endTime: string;
    breakStart?: string;
    requiredMinutes: number;
    allowedBreakMinutes: number;
    gracePeriodMinutes: number;
    halfDayAfterLateDays?: number;
    workingDays?: string[];
    isDefault?: boolean;
    isActive: boolean;
  }): ShiftScheduleDto {
    return {
      id: shift._id as Types.ObjectId,
      name: shift.name,
      startTime: shift.startTime,
      endTime: shift.endTime,
      breakStart: shift.breakStart ?? '13:00',
      requiredMinutes: shift.requiredMinutes,
      allowedBreakMinutes: shift.allowedBreakMinutes,
      gracePeriodMinutes: shift.gracePeriodMinutes,
      halfDayAfterLateDays: shift.halfDayAfterLateDays ?? 3,
      workingDays: Array.isArray(shift.workingDays) ? [...shift.workingDays] : [],
      isDefault: Boolean(shift.isDefault),
      isActive: Boolean(shift.isActive),
    };
  }
}
