import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { LeaveType } from '../../common/enums/hrms.enums';

@Schema({ timestamps: true, collection: 'leave_balances' })
export class LeaveBalance {
  @Prop({ type: Types.ObjectId, ref: 'Employee', required: true, index: true })
  employeeId: Types.ObjectId;

  @Prop({ required: true, index: true })
  year: number;

  @Prop({ type: String, enum: Object.values(LeaveType), required: true })
  leaveType: LeaveType;

  @Prop({ default: 0 })
  adjustmentDays: number;

  @Prop({ type: String, trim: true, maxlength: 500, default: null })
  note?: string | null;

  @Prop({ type: Types.ObjectId, ref: 'Employee', default: null })
  updatedBy?: Types.ObjectId | null;
}

export const LeaveBalanceSchema = SchemaFactory.createForClass(LeaveBalance);
LeaveBalanceSchema.index({ employeeId: 1, year: 1, leaveType: 1 }, { unique: true });
