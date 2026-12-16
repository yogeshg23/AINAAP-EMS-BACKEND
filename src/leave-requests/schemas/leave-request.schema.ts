import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { HalfDayPeriod, LeaveRequestStatus, LeaveType } from '../../common/enums/hrms.enums';

@Schema({ timestamps: true, collection: 'leave_requests' })
export class LeaveRequest {
  @Prop({ type: Types.ObjectId, ref: 'Employee', required: true, index: true })
  employeeId: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(LeaveType), required: true })
  leaveType: LeaveType;

  @Prop({ required: true })
  startDate: Date;

  @Prop({ required: true })
  endDate: Date;

  @Prop({ required: true, min: 0.5, default: 1 })
  totalDays: number;

  @Prop({ min: 0, default: 0 })
  sandwichDays: number;

  @Prop({ type: [String], default: [] })
  sandwichDates: string[];

  @Prop({ default: false })
  isHalfDay: boolean;

  @Prop({ type: String, enum: Object.values(HalfDayPeriod), default: null })
  halfDayPeriod?: HalfDayPeriod | null;

  @Prop({ required: true, trim: true, maxlength: 2000 })
  reason: string;

  @Prop({ type: String, enum: Object.values(LeaveRequestStatus), default: LeaveRequestStatus.PENDING, index: true })
  status: LeaveRequestStatus;

  @Prop({ type: Types.ObjectId, ref: 'Employee', default: null })
  reviewedBy?: Types.ObjectId | null;

  @Prop({ type: String, trim: true, maxlength: 1000, default: null })
  reviewNote?: string | null;

  @Prop({ type: Date, default: null })
  reviewedAt?: Date | null;
}

export const LeaveRequestSchema = SchemaFactory.createForClass(LeaveRequest);
LeaveRequestSchema.index({ employeeId: 1, startDate: -1 });
LeaveRequestSchema.index({ status: 1, startDate: 1 });
