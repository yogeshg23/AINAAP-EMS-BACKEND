import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AttendancePolicy, Weekday } from '../common/enums/hrms.enums';
import { CompanySettings } from './schemas/company-settings.schema';

export interface CompanySettingsSnapshot {
  readonly companyName: string;
  readonly tagline: string;
  readonly timezone: string;
  readonly workingDays: Weekday[];
  readonly weeklyOffDay: Weekday;
  readonly defaultClockInTime: string;
  readonly defaultClockOutTime: string;
  readonly breakStartTime: string;
  readonly breakDurationMinutes: number;
  readonly gracePeriodMinutes: number;
  readonly halfDayAfterLateDays: number;
  readonly allowHalfDayLeave: boolean;
  readonly requireLeaveReason: boolean;
  readonly sandwichLeaveEnabled: boolean;
}

@Injectable()
export class CompanySettingsPublicApi {
  constructor(
    @InjectModel(CompanySettings.name) private readonly settingsModel: Model<CompanySettings>,
  ) {}

  async getCurrentSettings(): Promise<CompanySettingsSnapshot | null> {
    try {
      const settings = await this.settingsModel.findOne({ key: 'default' }).lean().exec();
      if (!settings) return null;
      return {
        companyName: settings.companyName,
        tagline: settings.tagline,
        timezone: settings.timezone,
        workingDays: [...settings.workingDays],
        weeklyOffDay: settings.weeklyOffDay,
        defaultClockInTime: settings.defaultClockInTime,
        defaultClockOutTime: settings.defaultClockOutTime,
        breakStartTime: settings.breakStartTime,
        breakDurationMinutes: settings.breakDurationMinutes,
        gracePeriodMinutes: settings.gracePeriodMinutes,
        halfDayAfterLateDays: settings.halfDayAfterLateDays,
        allowHalfDayLeave: settings.allowHalfDayLeave,
        requireLeaveReason: settings.requireLeaveReason,
        sandwichLeaveEnabled: settings.sandwichLeaveEnabled,
      };
    } catch {
      return null;
    }
  }

  async updateSandwichLeaveEnabled(enabled: boolean): Promise<{
    enabled: boolean;
    weeklyOffDay: Weekday;
    workingDays: Weekday[];
  }> {
    const existing = await this.settingsModel.findOne({ key: 'default' }).exec();
    if (existing) {
      existing.sandwichLeaveEnabled = enabled;
      await existing.save();
      return {
        enabled: existing.sandwichLeaveEnabled,
        weeklyOffDay: existing.weeklyOffDay,
        workingDays: [...existing.workingDays],
      };
    }

    try {
      const created = await this.settingsModel.create({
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
        sandwichLeaveEnabled: enabled,
      });
      return {
        enabled: created.sandwichLeaveEnabled,
        weeklyOffDay: created.weeklyOffDay,
        workingDays: [...created.workingDays],
      };
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        const retried = await this.settingsModel.findOne({ key: 'default' }).exec();
        if (retried) {
          retried.sandwichLeaveEnabled = enabled;
          await retried.save();
          return {
            enabled: retried.sandwichLeaveEnabled,
            weeklyOffDay: retried.weeklyOffDay,
            workingDays: [...retried.workingDays],
          };
        }
      }
      throw error;
    }
  }
}
