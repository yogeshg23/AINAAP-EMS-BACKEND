import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { ProjectTimelineStatus } from '../../common/enums/hrms.enums';

@Schema({ timestamps: true, collection: 'project_timelines' })
export class ProjectTimeline {
  @Prop({ type: Types.ObjectId, ref: 'Employee', required: true, index: true })
  employeeId: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 140 })
  projectName: string;

  @Prop({ default: 'Contributor', trim: true, maxlength: 100 })
  role: string;

  @Prop({
    type: String,
    enum: Object.values(ProjectTimelineStatus),
    default: ProjectTimelineStatus.IN_PROGRESS,
    index: true,
  })
  status: ProjectTimelineStatus;

  @Prop({ required: true })
  startDate: Date;

  @Prop({ required: true })
  dueDate: Date;

  @Prop({ type: Date, default: null })
  completedAt?: Date | null;

  @Prop({ min: 0, max: 100, default: 0 })
  progressPercent: number;

  @Prop({ type: String, trim: true, maxlength: 1000, default: null })
  notes?: string | null;

  @Prop({ type: Types.ObjectId, ref: 'Employee', default: null })
  createdBy?: Types.ObjectId | null;
}

export const ProjectTimelineSchema = SchemaFactory.createForClass(ProjectTimeline);
ProjectTimelineSchema.index({ employeeId: 1, dueDate: 1 });
