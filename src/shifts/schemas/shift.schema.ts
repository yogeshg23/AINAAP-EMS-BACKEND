import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

const DEFAULT_WORKING_DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'];

@Schema({ timestamps: true, collection: 'shifts' })
export class Shift {
  @Prop({ required: true, trim: true, unique: true })
  name: string;

  @Prop({ required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ })
  startTime: string;

  @Prop({ required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ })
  endTime: string;

  @Prop({ default: '13:00', match: /^([01]\d|2[0-3]):[0-5]\d$/ })
  breakStart: string;

  @Prop({ required: true, min: 1 })
  requiredMinutes: number;

  @Prop({ min: 0, default: 60 })
  allowedBreakMinutes: number;

  @Prop({ min: 0, default: 0 })
  gracePeriodMinutes: number;

  @Prop({ min: 1, default: 3 })
  halfDayAfterLateDays: number;

  @Prop({ type: [String], default: DEFAULT_WORKING_DAYS })
  workingDays: string[];

  @Prop({ default: false })
  isDefault: boolean;

  @Prop({ default: true, index: true })
  isActive: boolean;
}

export const ShiftSchema = SchemaFactory.createForClass(Shift);
