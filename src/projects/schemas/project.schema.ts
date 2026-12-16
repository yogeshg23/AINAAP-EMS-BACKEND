import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import {
  ProjectCategory,
  ProjectPriority,
  ProjectProductionStage,
  ProjectResourceCategory,
  ProjectResourceStatus,
  ProjectStatus,
} from '../../common/enums/hrms.enums';

export type ProjectDocument = HydratedDocument<Project>;

export interface ProjectResourceItem {
  name: string;
  category: ProjectResourceCategory;
  requiredQty: number;
  usedQty: number;
  unit: string;
  status: ProjectResourceStatus;
  notes?: string | null;
}

export interface ProjectChecklistItem {
  label: string;
  done: boolean;
}

@Schema({ timestamps: true, collection: 'projects' })
export class Project {
  @Prop({ required: true, trim: true, maxlength: 140 })
  title: string;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  code?: string | null;

  @Prop({ type: String, trim: true, maxlength: 2000, default: null })
  description?: string | null;

  @Prop({ type: String, trim: true, maxlength: 120, default: null })
  clientOrTeam?: string | null;

  @Prop({
    type: String,
    enum: Object.values(ProjectCategory),
    default: ProjectCategory.ASSIGNED,
    index: true,
  })
  category: ProjectCategory;

  @Prop({
    type: String,
    enum: Object.values(ProjectStatus),
    default: ProjectStatus.PLANNED,
    index: true,
  })
  status: ProjectStatus;

  @Prop({
    type: String,
    enum: Object.values(ProjectPriority),
    default: ProjectPriority.MEDIUM,
  })
  priority: ProjectPriority;

  @Prop({
    type: String,
    enum: Object.values(ProjectProductionStage),
    default: ProjectProductionStage.CONCEPT_SCRIPT,
  })
  productionStage: ProjectProductionStage;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  scaleRatio?: string | null;

  @Prop({ type: String, trim: true, maxlength: 80, default: null })
  videoFormat?: string | null;

  @Prop({ type: String, trim: true, maxlength: 120, default: null })
  setLocation?: string | null;

  @Prop({ type: String, trim: true, maxlength: 240, default: null })
  asmrSoundFocus?: string | null;

  @Prop({ type: Number, min: 1, max: 600, default: null })
  targetDurationMinutes?: number | null;

  @Prop({ type: Number, min: 0, max: 240, default: null })
  dryingCureHours?: number | null;

  @Prop({
    type: [
      {
        name: { type: String, required: true, trim: true, maxlength: 120 },
        category: {
          type: String,
          enum: Object.values(ProjectResourceCategory),
          default: ProjectResourceCategory.MATERIAL,
        },
        requiredQty: { type: Number, min: 0, default: 1 },
        usedQty: { type: Number, min: 0, default: 0 },
        unit: { type: String, trim: true, maxlength: 32, default: 'pcs' },
        status: {
          type: String,
          enum: Object.values(ProjectResourceStatus),
          default: ProjectResourceStatus.NEEDED,
        },
        notes: { type: String, trim: true, maxlength: 200, default: null },
      },
    ],
    default: [],
  })
  resources: ProjectResourceItem[];

  @Prop({
    type: [
      {
        label: { type: String, required: true, trim: true, maxlength: 160 },
        done: { type: Boolean, default: false },
      },
    ],
    default: [],
  })
  checklist: ProjectChecklistItem[];

  @Prop({ type: [{ type: Types.ObjectId, ref: 'Employee' }], default: [], index: true })
  assigneeIds: Types.ObjectId[];

  @Prop({ type: Types.ObjectId, ref: 'Employee', default: null })
  leadId?: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  startDate?: Date | null;

  @Prop({ type: Date, default: null })
  dueDate?: Date | null;

  @Prop({ type: Date, default: null })
  expectedStartDate?: Date | null;

  @Prop({ min: 0, max: 100, default: 0 })
  progressPercent: number;

  @Prop({ type: String, trim: true, maxlength: 1000, default: null })
  notes?: string | null;

  @Prop({ type: Types.ObjectId, ref: 'Employee', default: null })
  createdBy?: Types.ObjectId | null;
}

export const ProjectSchema = SchemaFactory.createForClass(Project);
ProjectSchema.index({ category: 1, dueDate: 1 });
ProjectSchema.index({ assigneeIds: 1, category: 1 });
