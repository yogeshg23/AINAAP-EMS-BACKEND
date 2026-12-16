import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { UserRole } from '../../common/enums/hrms.enums';

export type EmployeeInvitationDocument = HydratedDocument<EmployeeInvitation>;

@Schema({ timestamps: true, collection: 'employee_invitations' })
export class EmployeeInvitation {
  @Prop({ required: true, lowercase: true, trim: true, index: true })
  email: string;

  @Prop({ required: true, unique: true, index: true, select: false })
  tokenHash: string;

  @Prop({ required: true })
  invitedBy: string;

  @Prop({ type: String, trim: true, default: null })
  invitedByName?: string | null;

  @Prop({ type: String, trim: true, maxlength: 64, default: null })
  employeeCode?: string | null;

  @Prop({ type: String, trim: true, maxlength: 120, default: null })
  designation?: string | null;

  @Prop({
    type: [String],
    enum: Object.values(UserRole),
    default: [UserRole.EMPLOYEE],
  })
  roles: UserRole[];

  @Prop({ type: String, trim: true, maxlength: 500, default: null })
  welcomeNote?: string | null;

  @Prop({ type: Date, default: null })
  lastSentAt?: Date | null;

  @Prop({ required: true, expires: 0 })
  expiresAt: Date;

  @Prop({ default: null })
  acceptedAt: Date | null;

  createdAt?: Date;
}

export const EmployeeInvitationSchema = SchemaFactory.createForClass(EmployeeInvitation);
