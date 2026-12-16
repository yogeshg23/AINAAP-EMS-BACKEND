import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

export type PasswordResetDocument = HydratedDocument<PasswordReset>;

@Schema({ timestamps: true, collection: 'password_resets' })
export class PasswordReset {
  @Prop({ required: true, lowercase: true, trim: true, index: true })
  email: string;

  @Prop({ required: true, unique: true, index: true, select: false })
  tokenHash: string;

  @Prop({ required: true, expires: 0 })
  expiresAt: Date;

  @Prop({ default: null })
  usedAt: Date | null;

  createdAt?: Date;
}

export const PasswordResetSchema = SchemaFactory.createForClass(PasswordReset);
