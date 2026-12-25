import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { ProjectCategory, ProjectPriority, ProjectStatus } from '../common/enums/hrms.enums';
import { Project } from './schemas/project.schema';

export interface ProjectSummaryDto {
  readonly id: Types.ObjectId;
  readonly title: string;
  readonly code: string;
  readonly category: ProjectCategory;
  readonly status: ProjectStatus;
  readonly priority: ProjectPriority;
  readonly progressPercent: number;
  readonly startDate: Date | null;
  readonly dueDate: Date | null;
  readonly assigneeIds: Types.ObjectId[];
  readonly leadId: Types.ObjectId | null;
}

@Injectable()
export class ProjectsPublicApi {
  constructor(@InjectModel(Project.name) private readonly projects: Model<Project>) {}

  async listAllProjects(): Promise<ProjectSummaryDto[]> {
    const docs = await this.projects.find().lean().exec();
    return docs.map((doc) => ({
      id: doc._id as Types.ObjectId,
      title: doc.title,
      code: doc.code ?? '',
      category: doc.category,
      status: doc.status,
      priority: doc.priority,
      progressPercent: doc.progressPercent,
      startDate: doc.startDate ?? null,
      dueDate: doc.dueDate ?? null,
      assigneeIds: Array.isArray(doc.assigneeIds) ? [...doc.assigneeIds] : [],
      leadId: doc.leadId ?? null,
    }));
  }
}
