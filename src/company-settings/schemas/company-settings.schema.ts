import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { AttendancePolicy, Weekday } from '../../common/enums/hrms.enums';

@Schema({ timestamps: true, collection: 'company_settings' })
export class CompanySettings {
  @Prop({ required: true, unique: true, default: 'default' })
  key: string;

  @Prop({ required: true, trim: true, maxlength: 120, default: 'Ainaap Studio' })
  companyName: string;

  @Prop({ required: true, trim: true, maxlength: 160, default: 'People workspace' })
  tagline: string;

  @Prop({ type: String, trim: true, maxlength: 300, default: null })
  logoUrl?: string | null;

  @Prop({ type: String, trim: true, maxlength: 160, default: null })
  contactEmail?: string | null;

  @Prop({ type: String, trim: true, maxlength: 200, default: null })
  website?: string | null;

  @Prop({ type: String, trim: true, maxlength: 300, default: null })
  address?: string | null;

  @Prop({
    type: [String],
    enum: Object.values(Weekday),
    default: [
      Weekday.SUNDAY,
      Weekday.MONDAY,
      Weekday.TUESDAY,
      Weekday.WEDNESDAY,
      Weekday.THURSDAY,
      Weekday.FRIDAY,
    ],
  })
  workingDays: Weekday[];

  @Prop({ type: String, enum: Object.values(Weekday), default: Weekday.SATURDAY })
  weeklyOffDay: Weekday;

  @Prop({ required: true, default: 'Asia/Kathmandu' })
  timezone: string;

  @Prop({ required: true, default: '11:00' })
  defaultClockInTime: string;

  @Prop({ required: true, default: '17:00' })
  defaultClockOutTime: string;

  @Prop({ required: true, default: '14:30' })
  breakStartTime: string;

  @Prop({ min: 0, max: 480, default: AttendancePolicy.BREAK_DURATION_MINUTES })
  breakDurationMinutes: number;

  @Prop({ min: 0, max: 240, default: AttendancePolicy.GRACE_MINUTES })
  gracePeriodMinutes: number;

  @Prop({ min: 1, max: 31, default: AttendancePolicy.HALF_DAY_AFTER_LATE_DAYS })
  halfDayAfterLateDays: number;

  @Prop({ min: 1, max: 12, default: 1 })
  leaveYearResetMonth: number;

  @Prop({ min: 1, max: 31, default: 1 })
  leaveYearResetDay: number;

  @Prop({ default: true })
  allowHalfDayLeave: boolean;

  @Prop({ default: true })
  requireLeaveReason: boolean;

  @Prop({ default: true })
  sandwichLeaveEnabled: boolean;

  @Prop({ type: Types.ObjectId, ref: 'Employee', default: null })
  updatedBy?: Types.ObjectId | null;

  updatedAt?: Date;
}

export const CompanySettingsSchema = SchemaFactory.createForClass(CompanySettings);
