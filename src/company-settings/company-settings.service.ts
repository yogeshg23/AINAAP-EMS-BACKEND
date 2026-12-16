import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { unlink } from 'node:fs/promises';
import { basename } from 'node:path';
import type { AuthenticatedRequestUser } from '../auth/auth.types';
import { assertPermission, hasPermission, Permission } from '../auth/permissions';
import { AttendancePolicy, Weekday } from '../common/enums/hrms.enums';
import { Employee } from '../employees/schemas/employee.schema';
import { CompanySettings } from './schemas/company-settings.schema';

export interface UpdateCompanySettingsInput {
  companyName?: string;
  tagline?: string;
  logoUrl?: string | null;
  contactEmail?: string | null;
  website?: string | null;
  address?: string | null;
  workingDays?: Weekday[];
  weeklyOffDay?: Weekday;
  timezone?: string;
  defaultClockInTime?: string;
  defaultClockOutTime?: string;
  breakStartTime?: string;
  breakDurationMinutes?: number;
  gracePeriodMinutes?: number;
  halfDayAfterLateDays?: number;
  leaveYearResetMonth?: number;
  leaveYearResetDay?: number;
  allowHalfDayLeave?: boolean;
  requireLeaveReason?: boolean;
  sandwichLeaveEnabled?: boolean;
}

const VALID_WEEKDAYS = Object.values(Weekday);
const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

@Injectable()
export class CompanySettingsService {
  constructor(
    @InjectModel(CompanySettings.name) private readonly settingsModel: Model<CompanySettings>,
    @InjectModel(Employee.name) private readonly employees: Model<Employee>,
  ) {}

  async getSettings(actor: AuthenticatedRequestUser): Promise<Record<string, unknown>> {
    this.assertCanView(actor);
    const settings = await this.ensureDefaultSettings();
    return this.toResponse(settings);
  }

  async getPublicBrand(): Promise<{
    companyName: string;
    tagline: string;
    logoUrl: string | null;
  }> {
    const settings = await this.ensureDefaultSettings();
    return {
      companyName: settings.companyName ?? 'Ainaap Studio',
      tagline: settings.tagline ?? 'People workspace',
      logoUrl: settings.logoUrl ?? null,
    };
  }

  async uploadLogo(
    file: { filename: string } | undefined,
    actor: AuthenticatedRequestUser,
  ): Promise<Record<string, unknown>> {
    assertPermission(actor, Permission.CONFIGURE_COMPANY_SETTINGS);
    if (actor.impersonatedBy) {
      throw new ForbiddenException('An impersonated session is read-only');
    }
    if (!file?.filename) {
      throw new ConflictException('Please upload a JPG, PNG, or WebP logo file');
    }

    const settings = await this.ensureDefaultSettings();
    if (settings.logoUrl?.startsWith('/uploads/company-logos/')) {
      const oldFilename = basename(settings.logoUrl);
      await unlink(`uploads/company-logos/${oldFilename}`).catch(() => undefined);
    }

    const actorEmployee = await this.employees.findOne({ uid: actor.uid }).select('_id').exec();
    settings.logoUrl = `/uploads/company-logos/${file.filename}`;
    settings.updatedBy = actorEmployee ? (actorEmployee._id as Types.ObjectId) : null;
    await settings.save();
    return this.toResponse(settings);
  }

  async removeLogo(actor: AuthenticatedRequestUser): Promise<Record<string, unknown>> {
    assertPermission(actor, Permission.CONFIGURE_COMPANY_SETTINGS);
    if (actor.impersonatedBy) {
      throw new ForbiddenException('An impersonated session is read-only');
    }

    const settings = await this.ensureDefaultSettings();
    if (settings.logoUrl?.startsWith('/uploads/company-logos/')) {
      const oldFilename = basename(settings.logoUrl);
      await unlink(`uploads/company-logos/${oldFilename}`).catch(() => undefined);
    }

    const actorEmployee = await this.employees.findOne({ uid: actor.uid }).select('_id').exec();
    settings.logoUrl = null;
    settings.updatedBy = actorEmployee ? (actorEmployee._id as Types.ObjectId) : null;
    await settings.save();
    return this.toResponse(settings);
  }

  async updateSettings(
    input: UpdateCompanySettingsInput,
    actor: AuthenticatedRequestUser,
  ): Promise<Record<string, unknown>> {
    assertPermission(actor, Permission.CONFIGURE_COMPANY_SETTINGS);
    if (actor.impersonatedBy) {
      throw new ForbiddenException('An impersonated session is read-only');
    }

    const settings = await this.ensureDefaultSettings();
    const actorEmployee = await this.employees.findOne({ uid: actor.uid }).select('_id').exec();

    if (input.companyName !== undefined) {
      if (typeof input.companyName !== 'string' || !input.companyName.trim() || input.companyName.trim().length > 120) {
        throw new ConflictException('companyName must be a non-empty string up to 120 characters');
      }
      settings.companyName = input.companyName.trim();
    }

    if (input.tagline !== undefined) {
      if (typeof input.tagline !== 'string' || !input.tagline.trim() || input.tagline.trim().length > 160) {
        throw new ConflictException('tagline must be a non-empty string up to 160 characters');
      }
      settings.tagline = input.tagline.trim();
    }

    if (input.contactEmail !== undefined) {
      if (input.contactEmail === null || input.contactEmail === '') {
        settings.contactEmail = null;
      } else if (typeof input.contactEmail !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.contactEmail.trim())) {
        throw new ConflictException('contactEmail must be a valid email address');
      } else {
        settings.contactEmail = input.contactEmail.trim().toLowerCase();
      }
    }

    if (input.website !== undefined) {
      if (input.website === null || input.website === '') {
        settings.website = null;
      } else if (typeof input.website !== 'string' || input.website.trim().length > 200) {
        throw new ConflictException('website must be a string up to 200 characters');
      } else {
        settings.website = input.website.trim();
      }
    }

    if (input.address !== undefined) {
      if (input.address === null || input.address === '') {
        settings.address = null;
      } else if (typeof input.address !== 'string' || input.address.trim().length > 300) {
        throw new ConflictException('address must be a string up to 300 characters');
      } else {
        settings.address = input.address.trim();
      }
    }

    if (input.workingDays !== undefined) {
      if (
        !Array.isArray(input.workingDays) ||
        input.workingDays.length === 0 ||
        !input.workingDays.every((day) => VALID_WEEKDAYS.includes(day))
      ) {
        throw new ConflictException('workingDays must contain at least one valid weekday');
      }
      const uniqueDays = Array.from(new Set(input.workingDays));
      settings.workingDays = VALID_WEEKDAYS.filter((day) => uniqueDays.includes(day));
    }

    if (input.weeklyOffDay !== undefined) {
      if (!VALID_WEEKDAYS.includes(input.weeklyOffDay)) {
        throw new ConflictException('weeklyOffDay must be a valid weekday');
      }
      settings.weeklyOffDay = input.weeklyOffDay;
    }

    if (input.timezone !== undefined) {
      if (typeof input.timezone !== 'string' || !this.isValidTimezone(input.timezone.trim())) {
        throw new ConflictException('timezone must be a valid IANA timezone (e.g. Asia/Kathmandu)');
      }
      settings.timezone = input.timezone.trim();
    }

    if (input.defaultClockInTime !== undefined) {
      if (!TIME_REGEX.test(input.defaultClockInTime)) {
        throw new ConflictException('defaultClockInTime must use HH:mm format');
      }
      settings.defaultClockInTime = input.defaultClockInTime;
    }

    if (input.defaultClockOutTime !== undefined) {
      if (!TIME_REGEX.test(input.defaultClockOutTime)) {
        throw new ConflictException('defaultClockOutTime must use HH:mm format');
      }
      settings.defaultClockOutTime = input.defaultClockOutTime;
    }

    if (input.breakStartTime !== undefined) {
      if (!TIME_REGEX.test(input.breakStartTime)) {
        throw new ConflictException('breakStartTime must use HH:mm format');
      }
      settings.breakStartTime = input.breakStartTime;
    }

    if (input.breakDurationMinutes !== undefined) {
      if (!Number.isInteger(input.breakDurationMinutes) || input.breakDurationMinutes < 0 || input.breakDurationMinutes > 480) {
        throw new ConflictException('breakDurationMinutes must be an integer between 0 and 480');
      }
      settings.breakDurationMinutes = input.breakDurationMinutes;
    }

    if (input.gracePeriodMinutes !== undefined) {
      if (!Number.isInteger(input.gracePeriodMinutes) || input.gracePeriodMinutes < 0 || input.gracePeriodMinutes > 240) {
        throw new ConflictException('gracePeriodMinutes must be an integer between 0 and 240');
      }
      settings.gracePeriodMinutes = input.gracePeriodMinutes;
    }

    if (input.halfDayAfterLateDays !== undefined) {
      if (!Number.isInteger(input.halfDayAfterLateDays) || input.halfDayAfterLateDays < 1 || input.halfDayAfterLateDays > 31) {
        throw new ConflictException('halfDayAfterLateDays must be an integer between 1 and 31');
      }
      settings.halfDayAfterLateDays = input.halfDayAfterLateDays;
    }

    if (input.leaveYearResetMonth !== undefined) {
      if (!Number.isInteger(input.leaveYearResetMonth) || input.leaveYearResetMonth < 1 || input.leaveYearResetMonth > 12) {
        throw new ConflictException('leaveYearResetMonth must be an integer between 1 and 12');
      }
      settings.leaveYearResetMonth = input.leaveYearResetMonth;
    }

    if (input.leaveYearResetDay !== undefined) {
      if (!Number.isInteger(input.leaveYearResetDay) || input.leaveYearResetDay < 1 || input.leaveYearResetDay > 31) {
        throw new ConflictException('leaveYearResetDay must be an integer between 1 and 31');
      }
      settings.leaveYearResetDay = input.leaveYearResetDay;
    }

    if (input.allowHalfDayLeave !== undefined) {
      if (typeof input.allowHalfDayLeave !== 'boolean') {
        throw new ConflictException('allowHalfDayLeave must be a boolean');
      }
      settings.allowHalfDayLeave = input.allowHalfDayLeave;
    }

    if (input.requireLeaveReason !== undefined) {
      if (typeof input.requireLeaveReason !== 'boolean') {
        throw new ConflictException('requireLeaveReason must be a boolean');
      }
      settings.requireLeaveReason = input.requireLeaveReason;
    }

    if (input.sandwichLeaveEnabled !== undefined) {
      if (typeof input.sandwichLeaveEnabled !== 'boolean') {
        throw new ConflictException('sandwichLeaveEnabled must be a boolean');
      }
      settings.sandwichLeaveEnabled = input.sandwichLeaveEnabled;
    }

    if (actorEmployee?._id) {
      settings.updatedBy = actorEmployee._id as Types.ObjectId;
    }

    await settings.save();
    return this.toResponse(settings);
  }

  private async ensureDefaultSettings() {
    const existing = await this.settingsModel.findOne({ key: 'default' }).exec();
    if (existing) return existing;

    try {
      return await this.settingsModel.create({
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
        sandwichLeaveEnabled: true,
      });
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        const retried = await this.settingsModel.findOne({ key: 'default' }).exec();
        if (retried) return retried;
      }
      throw error;
    }
  }

  private assertCanView(actor: AuthenticatedRequestUser): void {
    if (
      !hasPermission(actor, Permission.CONFIGURE_COMPANY_SETTINGS) &&
      !hasPermission(actor, Permission.MANAGE_EMPLOYEES)
    ) {
      throw new ForbiddenException('Permission denied: company settings access requires admin or superadmin role');
    }
  }

  private isValidTimezone(timeZone: string): boolean {
    if (!timeZone) return false;
    try {
      new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
      return true;
    } catch {
      return false;
    }
  }

  private toResponse(settings: CompanySettings): Record<string, unknown> {
    return {
      key: settings.key,
      companyName: settings.companyName ?? 'Ainaap Studio',
      tagline: settings.tagline ?? 'People workspace',
      logoUrl: settings.logoUrl ?? null,
      contactEmail: settings.contactEmail ?? null,
      website: settings.website ?? null,
      address: settings.address ?? null,
      workingDays: settings.workingDays,
      weeklyOffDay: settings.weeklyOffDay,
      timezone: settings.timezone,
      defaultClockInTime: settings.defaultClockInTime ?? '11:00',
      defaultClockOutTime: settings.defaultClockOutTime ?? '17:00',
      breakStartTime: settings.breakStartTime ?? '14:30',
      breakDurationMinutes: settings.breakDurationMinutes ?? AttendancePolicy.BREAK_DURATION_MINUTES,
      gracePeriodMinutes: settings.gracePeriodMinutes ?? AttendancePolicy.GRACE_MINUTES,
      halfDayAfterLateDays: settings.halfDayAfterLateDays ?? AttendancePolicy.HALF_DAY_AFTER_LATE_DAYS,
      leaveYearResetMonth: settings.leaveYearResetMonth ?? 1,
      leaveYearResetDay: settings.leaveYearResetDay ?? 1,
      allowHalfDayLeave: settings.allowHalfDayLeave ?? true,
      requireLeaveReason: settings.requireLeaveReason ?? true,
      sandwichLeaveEnabled: settings.sandwichLeaveEnabled ?? true,
      updatedAt: settings.updatedAt ?? null,
    };
  }
}
