import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { ProjectMeetingStatus } from '../../common/enums/hrms.enums';

export type ProjectMeetingDocument = HydratedDocument<ProjectMeeting>;

@Schema({ timestamps: true, collection: 'project_meetings' })
export class ProjectMeeting {
  @Prop({ type: Types.ObjectId, ref: 'Project', default: null, index: true })
  projectId?: Types.ObjectId | null;

  @Prop({ required: true, trim: true, maxlength: 160 })
  title: string;

  @Prop({ required: true, index: true })
  scheduledAt: Date;

  @Prop({ min: 10, max: 480, default: 30 })
  durationMinutes: number;

  @Prop({ type: String, trim: true, maxlength: 300, default: null })
  locationOrLink?: string | null;

  @Prop({ type: String, trim: true, maxlength: 1200, default: null })
  agenda?: string | null;

  @Prop({ type: [{ type: Types.ObjectId, ref: 'Employee' }], default: [] })
  participantIds: Types.ObjectId[];

  @Prop({
    type: String,
    enum: Object.values(ProjectMeetingStatus),
    default: ProjectMeetingStatus.SCHEDULED,
    index: true,
  })
  status: ProjectMeetingStatus;

  @Prop({ type: Types.ObjectId, ref: 'Employee', default: null })
  createdBy?: Types.ObjectId | null;
}

export const ProjectMeetingSchema = SchemaFactory.createForClass(ProjectMeeting);
ProjectMeetingSchema.index({ scheduledAt: 1, status: 1 });
