import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { LeaveType } from '../../common/enums/hrms.enums';

@Schema({ timestamps: true, collection: 'leave_policies' })
export class LeavePolicy {
  @Prop({ type: String, enum: Object.values(LeaveType), required: true, unique: true })
  leaveType: LeaveType;

  @Prop({ required: true, trim: true, maxlength: 100 })
  label: string;

  @Prop({ required: true, min: 0 })
  annualQuota: number;

  @Prop({ default: '', trim: true, maxlength: 500 })
  description: string;

  @Prop({ default: true })
  isActive: boolean;
}

export const LeavePolicySchema = SchemaFactory.createForClass(LeavePolicy);
