import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { ApprovalStatus } from '../../common/enums/hrms.enums';

@Schema({ timestamps: true, collection: 'attendance_corrections' })
export class AttendanceCorrection {
  @Prop({ type: Types.ObjectId, ref: 'Employee', required: true, index: true })
  employeeId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Attendance', default: null, index: true })
  attendanceId?: Types.ObjectId | null;

  @Prop({ match: /^\d{4}-\d{2}-\d{2}$/, default: null })
  date?: string | null;

  @Prop({ type: Date, default: null })
  originalClockIn?: Date | null;

  @Prop({ type: Date, default: null })
  originalClockOut?: Date | null;

  @Prop()
  requestedClockIn?: Date;

  @Prop()
  requestedClockOut?: Date;

  @Prop({ required: true, trim: true, maxlength: 1000 })
  reason: string;

  @Prop({ type: String, enum: Object.values(ApprovalStatus), default: ApprovalStatus.PENDING, index: true })
  status: ApprovalStatus;

  @Prop({ type: Types.ObjectId, ref: 'Employee', default: null })
  approvedBy?: Types.ObjectId | null;

  @Prop({ type: String, trim: true, maxlength: 1000, default: null })
  reviewNote?: string | null;

  @Prop({ type: Date, default: null })
  reviewedAt?: Date | null;
}

export const AttendanceCorrectionSchema = SchemaFactory.createForClass(AttendanceCorrection);
AttendanceCorrectionSchema.index({ employeeId: 1, createdAt: -1 });
AttendanceCorrectionSchema.index({ status: 1, createdAt: 1 });
