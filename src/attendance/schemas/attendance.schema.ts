import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { ApprovalStatus, AttendanceStatus } from '../../common/enums/hrms.enums';

@Schema({ _id: false })
export class BreakRecord {
  @Prop({ required: true })
  startTime: Date;

  @Prop()
  endTime?: Date;

  @Prop({ min: 0, default: 0 })
  durationMinutes: number;
}

export const BreakRecordSchema = SchemaFactory.createForClass(BreakRecord);

@Schema({ timestamps: true, collection: 'attendance' })
export class Attendance {
  @Prop({ type: Types.ObjectId, ref: 'Employee', required: true, index: true })
  employeeId: Types.ObjectId;

  // Local calendar date in YYYY-MM-DD format, interpreted in company timezone.
  @Prop({ required: true, match: /^\d{4}-\d{2}-\d{2}$/ })
  date: string;

  @Prop()
  clockIn?: Date;

  @Prop()
  clockOut?: Date;

  @Prop({ type: [BreakRecordSchema], default: [] })
  breaks: BreakRecord[];

  // These totals are derived and should only be written by trusted server logic.
  @Prop({ min: 0, default: 0 })
  totalOfficeMinutes: number;

  @Prop({ min: 0, default: 0 })
  totalBreakMinutes: number;

  @Prop({ min: 0, default: 0 })
  netWorkingMinutes: number;

  @Prop({ min: 0, default: 0 })
  lateMinutes: number;

  @Prop({ min: 0, default: 0 })
  overtimeMinutes: number;

  @Prop({ type: String, enum: Object.values(AttendanceStatus), default: AttendanceStatus.PRESENT, index: true })
  status: AttendanceStatus;

  @Prop({ type: String, enum: Object.values(ApprovalStatus), default: ApprovalStatus.APPROVED })
  approvalStatus: ApprovalStatus;

  @Prop({ type: Types.ObjectId, ref: 'Shift', default: null })
  shiftId?: Types.ObjectId | null;

  @Prop({ min: 0, default: 0 })
  monthlyLateCount: number;

  @Prop({ default: null })
  halfDayReason?: string | null;
}

export const AttendanceSchema = SchemaFactory.createForClass(Attendance);
AttendanceSchema.index({ employeeId: 1, date: 1 }, { unique: true });
AttendanceSchema.index({ date: 1, status: 1 });
AttendanceSchema.index({ employeeId: 1, date: -1 });
