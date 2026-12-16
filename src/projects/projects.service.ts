import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import type { AuthenticatedRequestUser } from '../auth/auth.types';
import { hasPermission, Permission, RolePermissions } from '../auth/permissions';
import {
  EmployeeStatus,
  ProjectCategory,
  ProjectMeetingStatus,
  ProjectPriority,
  ProjectProductionStage,
  ProjectResourceCategory,
  ProjectResourceStatus,
  ProjectStatus,
} from '../common/enums/hrms.enums';
import { Employee } from '../employees/schemas/employee.schema';
import {
  Project,
  type ProjectChecklistItem,
  type ProjectDocument,
  type ProjectResourceItem,
} from './schemas/project.schema';
import { ProjectMeeting, type ProjectMeetingDocument } from './schemas/project-meeting.schema';

export interface InitialProjectMeetingInput {
  title?: string;
  scheduledAt: string;
  durationMinutes?: number;
  locationOrLink?: string | null;
  agenda?: string | null;
}

export interface ProjectResourceInput {
  name: string;
  category?: ProjectResourceCategory;
  requiredQty?: number;
  usedQty?: number;
  unit?: string;
  status?: ProjectResourceStatus;
  notes?: string | null;
}

export interface ProjectChecklistInput {
  label: string;
  done?: boolean;
}

export interface CreateProjectInput {
  title: string;
  code?: string | null;
  description?: string | null;
  clientOrTeam?: string | null;
  category?: ProjectCategory;
  status?: ProjectStatus;
  priority?: ProjectPriority;
  productionStage?: ProjectProductionStage;
  scaleRatio?: string | null;
  videoFormat?: string | null;
  setLocation?: string | null;
  asmrSoundFocus?: string | null;
  targetDurationMinutes?: number | null;
  dryingCureHours?: number | null;
  resources?: ProjectResourceInput[];
  checklist?: ProjectChecklistInput[];
  assigneeUids?: string[];
  leadUid?: string | null;
  startDate?: string | null;
  dueDate?: string | null;
  expectedStartDate?: string | null;
  progressPercent?: number;
  notes?: string | null;
  initialMeeting?: InitialProjectMeetingInput | null;
}

export type UpdateProjectInput = Partial<Omit<CreateProjectInput, 'initialMeeting'>>;

export interface CreateProjectMeetingInput {
  projectId?: string | null;
  title: string;
  scheduledAt: string;
  durationMinutes?: number;
  locationOrLink?: string | null;
  agenda?: string | null;
  participantUids?: string[];
  status?: ProjectMeetingStatus;
}

export type UpdateProjectMeetingInput = Partial<CreateProjectMeetingInput>;

interface PopulatedPerson {
  _id?: Types.ObjectId;
  uid?: string;
  employeeCode?: string;
  name?: string;
  email?: string;
  designation?: string;
  photoUrl?: string | null;
}

interface PopulatedProjectRef {
  _id?: Types.ObjectId;
  title?: string;
  code?: string | null;
  category?: ProjectCategory;
}

function serializePerson(value: unknown) {
  if (!value || typeof value !== 'object') return null;
  const person = value as PopulatedPerson;
  if (typeof person.uid !== 'string' || typeof person.name !== 'string') return null;
  return {
    uid: person.uid,
    employeeCode: person.employeeCode ?? null,
    name: person.name,
    email: person.email ?? '',
    designation: person.designation ?? null,
    photoUrl: person.photoUrl ?? null,
  };
}

@Injectable()
export class ProjectsService {
  constructor(
    @InjectModel(Project.name) private readonly projects: Model<ProjectDocument>,
    @InjectModel(ProjectMeeting.name) private readonly meetings: Model<ProjectMeetingDocument>,
    @InjectModel(Employee.name) private readonly employees: Model<Employee>,
  ) {}

  async listProjects(
    actor: AuthenticatedRequestUser,
    categoryParam?: string,
  ): Promise<Record<string, unknown>[]> {
    this.assertCanViewProjects(actor);
    const canManage = this.hasProjectManageAccess(actor);

    let categoryFilter: ProjectCategory | undefined;
    if (categoryParam !== undefined && categoryParam !== '') {
      if (!Object.values(ProjectCategory).includes(categoryParam as ProjectCategory)) {
        throw new ConflictException('category must be either assigned or upcoming');
      }
      categoryFilter = categoryParam as ProjectCategory;
    }

    let filter: Record<string, unknown> = {};
    if (canManage) {
      if (categoryFilter) filter = { category: categoryFilter };
    } else {
      const self = await this.findActiveEmployee(actor.uid);
      if (categoryFilter === ProjectCategory.UPCOMING) {
        filter = { category: ProjectCategory.UPCOMING };
      } else if (categoryFilter === ProjectCategory.ASSIGNED) {
        filter = {
          category: ProjectCategory.ASSIGNED,
          $or: [{ assigneeIds: self._id }, { leadId: self._id }],
        };
      } else {
        filter = {
          $or: [
            { category: ProjectCategory.UPCOMING },
            { category: ProjectCategory.ASSIGNED, assigneeIds: self._id },
            { category: ProjectCategory.ASSIGNED, leadId: self._id },
          ],
        };
      }
    }

    const docs = await this.projects
      .find(filter)
      .sort({ category: 1, dueDate: 1, expectedStartDate: 1, createdAt: -1 })
      .populate('assigneeIds', 'uid employeeCode name email designation photoUrl')
      .populate('leadId', 'uid employeeCode name email designation photoUrl')
      .populate('createdBy', 'uid name email')
      .exec();

    const projectIds = docs.map((doc) => doc._id);
    const now = new Date();
    const meetingDocs = projectIds.length
      ? await this.meetings
          .find({
            projectId: { $in: projectIds },
            status: ProjectMeetingStatus.SCHEDULED,
          })
          .sort({ scheduledAt: 1 })
          .exec()
      : [];

    const nextMeetingByProject = new Map<string, ProjectMeetingDocument>();
    const upcomingCountByProject = new Map<string, number>();
    for (const meeting of meetingDocs) {
      if (!meeting.projectId) continue;
      const key = String(meeting.projectId);
      if (meeting.scheduledAt >= now) {
        upcomingCountByProject.set(key, (upcomingCountByProject.get(key) ?? 0) + 1);
        if (!nextMeetingByProject.has(key)) {
          nextMeetingByProject.set(key, meeting);
        }
      }
    }

    return docs.map((doc) => {
      const key = String(doc._id);
      const nextMeeting = nextMeetingByProject.get(key);
      return this.toProjectResponse(
        doc,
        nextMeeting
          ? {
              id: String(nextMeeting._id),
              title: nextMeeting.title,
              scheduledAt: nextMeeting.scheduledAt.toISOString(),
              durationMinutes: nextMeeting.durationMinutes,
              locationOrLink: nextMeeting.locationOrLink ?? null,
            }
          : null,
        upcomingCountByProject.get(key) ?? 0,
      );
    });
  }

  async createProject(
    actor: AuthenticatedRequestUser,
    input: CreateProjectInput,
  ): Promise<Record<string, unknown>> {
    this.assertCanManageProjects(actor);
    const creator = await this.findActiveEmployee(actor.uid);

    const title = this.requireText(input.title, 'Project title', 140);
    const category = this.parseCategory(input.category, ProjectCategory.ASSIGNED);
    const defaultStatus =
      category === ProjectCategory.UPCOMING ? ProjectStatus.PLANNED : ProjectStatus.IN_PROGRESS;
    const status = this.parseStatus(input.status, defaultStatus);
    const priority = this.parsePriority(input.priority, ProjectPriority.MEDIUM);
    const productionStage = this.parseProductionStage(
      input.productionStage,
      category === ProjectCategory.UPCOMING
        ? ProjectProductionStage.CONCEPT_SCRIPT
        : ProjectProductionStage.SET_PREP,
    );
    const progressPercent = this.parseProgress(
      input.progressPercent,
      status === ProjectStatus.COMPLETED ? 100 : 0,
    );

    const startDate = this.parseOptionalDate(input.startDate, 'startDate');
    const dueDate = this.parseOptionalDate(input.dueDate, 'dueDate');
    const expectedStartDate = this.parseOptionalDate(input.expectedStartDate, 'expectedStartDate');
    if (startDate && dueDate && dueDate < startDate) {
      throw new ConflictException('Due date must be on or after start date');
    }

    const assigneeDocs = await this.resolveEmployeesByUids(input.assigneeUids ?? []);
    if (category === ProjectCategory.ASSIGNED && assigneeDocs.length === 0) {
      throw new ConflictException('Assign at least one employee to an assigned project');
    }

    const leadDoc = input.leadUid ? await this.findActiveEmployee(input.leadUid) : null;
    const assigneeIdSet = new Set(assigneeDocs.map((doc) => String(doc._id)));
    if (leadDoc && !assigneeIdSet.has(String(leadDoc._id))) {
      assigneeDocs.push(leadDoc);
    }

    const code = this.optionalText(input.code, 32) ?? this.generateProjectCode(title);
    const created = await this.projects.create({
      title,
      code,
      description: this.optionalText(input.description, 2000),
      clientOrTeam: this.optionalText(input.clientOrTeam, 120),
      category,
      status,
      priority,
      productionStage,
      scaleRatio: this.optionalText(input.scaleRatio, 32),
      videoFormat: this.optionalText(input.videoFormat, 80),
      setLocation: this.optionalText(input.setLocation, 120),
      asmrSoundFocus: this.optionalText(input.asmrSoundFocus, 240),
      targetDurationMinutes: this.parseOptionalInt(
        input.targetDurationMinutes,
        'targetDurationMinutes',
        1,
        600,
      ),
      dryingCureHours: this.parseOptionalInt(
        input.dryingCureHours,
        'dryingCureHours',
        0,
        240,
      ),
      resources: this.parseResources(input.resources ?? []),
      checklist: this.parseChecklist(input.checklist ?? []),
      assigneeIds: assigneeDocs.map((doc) => doc._id),
      leadId: leadDoc ? leadDoc._id : null,
      startDate,
      dueDate,
      expectedStartDate,
      progressPercent,
      notes: this.optionalText(input.notes, 1000),
      createdBy: creator._id,
    });

    if (input.initialMeeting?.scheduledAt) {
      const scheduledAt = this.parseRequiredDateTime(
        input.initialMeeting.scheduledAt,
        'initialMeeting.scheduledAt',
      );
      await this.meetings.create({
        projectId: created._id,
        title:
          this.optionalText(input.initialMeeting.title, 160) ?? `${title} · Kickoff Discussion`,
        scheduledAt,
        durationMinutes: this.parseDuration(input.initialMeeting.durationMinutes, 30),
        locationOrLink: this.optionalText(input.initialMeeting.locationOrLink, 300),
        agenda: this.optionalText(input.initialMeeting.agenda, 1200),
        participantIds: assigneeDocs.map((doc) => doc._id),
        status: ProjectMeetingStatus.SCHEDULED,
        createdBy: creator._id,
      });
    }

    return this.getPopulatedProjectResponse(created._id);
  }

  async updateProject(
    actor: AuthenticatedRequestUser,
    id: string,
    input: UpdateProjectInput,
  ): Promise<Record<string, unknown>> {
    this.assertCanViewProjects(actor);
    if (actor.impersonatedBy) {
      throw new ForbiddenException('An impersonated session is read-only');
    }
    if (!isValidObjectId(id)) {
      throw new ConflictException('Invalid project id');
    }

    const project = await this.projects.findById(id).exec();
    if (!project) {
      throw new NotFoundException('Project was not found');
    }

    const canManage = this.hasProjectManageAccess(actor);
    if (!canManage) {
      const self = await this.findActiveEmployee(actor.uid);
      const isAssigned =
        project.assigneeIds.some((assigneeId) => String(assigneeId) === String(self._id)) ||
        (project.leadId !== null &&
          project.leadId !== undefined &&
          String(project.leadId) === String(self._id));
      if (!isAssigned) {
        throw new ForbiddenException('You can only update projects assigned to you');
      }

      const forbiddenKeys = (
        [
          'title',
          'code',
          'description',
          'clientOrTeam',
          'category',
          'priority',
          'scaleRatio',
          'videoFormat',
          'setLocation',
          'asmrSoundFocus',
          'targetDurationMinutes',
          'dryingCureHours',
          'assigneeUids',
          'leadUid',
          'startDate',
          'dueDate',
          'expectedStartDate',
        ] as const
      ).filter((key) => input[key] !== undefined);
      if (forbiddenKeys.length > 0) {
        throw new ForbiddenException(
          'Only an admin can change project assignment, schedule, or spec details',
        );
      }

      if (input.status !== undefined) {
        project.status = this.parseStatus(input.status, project.status);
      }
      if (input.productionStage !== undefined) {
        project.productionStage = this.parseProductionStage(
          input.productionStage,
          project.productionStage,
        );
      }
      if (input.progressPercent !== undefined) {
        project.progressPercent = this.parseProgress(input.progressPercent, project.progressPercent);
      }
      if (input.notes !== undefined) {
        project.notes = this.optionalText(input.notes, 1000);
      }
      if (input.checklist !== undefined) {
        project.checklist = this.parseChecklist(input.checklist);
      }
      if (input.resources !== undefined) {
        // Crew members can update usedQty and status for existing resources
        const incomingByName = new Map(
          this.parseResources(input.resources).map((item) => [item.name.toLowerCase(), item]),
        );
        project.resources = (project.resources ?? []).map((existingItem) => {
          const match = incomingByName.get(existingItem.name.toLowerCase());
          if (!match) return existingItem;
          return {
            ...existingItem,
            usedQty: match.usedQty,
            status: match.status,
            notes: match.notes ?? existingItem.notes ?? null,
          };
        });
      }
      await project.save();
      return this.getPopulatedProjectResponse(project._id);
    }

    if (input.title !== undefined) {
      project.title = this.requireText(input.title, 'Project title', 140);
    }
    if (input.code !== undefined) {
      project.code = this.optionalText(input.code, 32);
    }
    if (input.description !== undefined) {
      project.description = this.optionalText(input.description, 2000);
    }
    if (input.clientOrTeam !== undefined) {
      project.clientOrTeam = this.optionalText(input.clientOrTeam, 120);
    }
    if (input.category !== undefined) {
      project.category = this.parseCategory(input.category, project.category);
    }
    if (input.status !== undefined) {
      project.status = this.parseStatus(input.status, project.status);
    }
    if (input.priority !== undefined) {
      project.priority = this.parsePriority(input.priority, project.priority);
    }
    if (input.productionStage !== undefined) {
      project.productionStage = this.parseProductionStage(
        input.productionStage,
        project.productionStage,
      );
    }
    if (input.scaleRatio !== undefined) {
      project.scaleRatio = this.optionalText(input.scaleRatio, 32);
    }
    if (input.videoFormat !== undefined) {
      project.videoFormat = this.optionalText(input.videoFormat, 80);
    }
    if (input.setLocation !== undefined) {
      project.setLocation = this.optionalText(input.setLocation, 120);
    }
    if (input.asmrSoundFocus !== undefined) {
      project.asmrSoundFocus = this.optionalText(input.asmrSoundFocus, 240);
    }
    if (input.targetDurationMinutes !== undefined) {
      project.targetDurationMinutes = this.parseOptionalInt(
        input.targetDurationMinutes,
        'targetDurationMinutes',
        1,
        600,
      );
    }
    if (input.dryingCureHours !== undefined) {
      project.dryingCureHours = this.parseOptionalInt(
        input.dryingCureHours,
        'dryingCureHours',
        0,
        240,
      );
    }
    if (input.resources !== undefined) {
      project.resources = this.parseResources(input.resources);
    }
    if (input.checklist !== undefined) {
      project.checklist = this.parseChecklist(input.checklist);
    }
    if (input.progressPercent !== undefined) {
      project.progressPercent = this.parseProgress(input.progressPercent, project.progressPercent);
    } else if (project.status === ProjectStatus.COMPLETED && project.progressPercent < 100) {
      project.progressPercent = 100;
    }
    if (input.notes !== undefined) {
      project.notes = this.optionalText(input.notes, 1000);
    }
    if (input.startDate !== undefined) {
      project.startDate = this.parseOptionalDate(input.startDate, 'startDate');
    }
    if (input.dueDate !== undefined) {
      project.dueDate = this.parseOptionalDate(input.dueDate, 'dueDate');
    }
    if (input.expectedStartDate !== undefined) {
      project.expectedStartDate = this.parseOptionalDate(
        input.expectedStartDate,
        'expectedStartDate',
      );
    }
    if (project.startDate && project.dueDate && project.dueDate < project.startDate) {
      throw new ConflictException('Due date must be on or after start date');
    }

    if (input.assigneeUids !== undefined) {
      const assignees = await this.resolveEmployeesByUids(input.assigneeUids);
      project.assigneeIds = assignees.map((emp) => emp._id);
    }
    if (input.leadUid !== undefined) {
      if (input.leadUid === null || input.leadUid === '') {
        project.leadId = null;
      } else {
        const lead = await this.findActiveEmployee(input.leadUid);
        project.leadId = lead._id;
        if (!project.assigneeIds.some((idVal) => String(idVal) === String(lead._id))) {
          project.assigneeIds.push(lead._id);
        }
      }
    }
    if (project.category === ProjectCategory.ASSIGNED && project.assigneeIds.length === 0) {
      throw new ConflictException('Assign at least one employee to an assigned project');
    }

    await project.save();
    return this.getPopulatedProjectResponse(project._id);
  }

  async deleteProject(
    actor: AuthenticatedRequestUser,
    id: string,
  ): Promise<{ success: true; id: string }> {
    this.assertCanManageProjects(actor);
    if (!isValidObjectId(id)) {
      throw new ConflictException('Invalid project id');
    }
    const deleted = await this.projects.findByIdAndDelete(id).exec();
    if (!deleted) {
      throw new NotFoundException('Project was not found');
    }
    await this.meetings.deleteMany({ projectId: deleted._id }).exec();
    return { success: true, id: String(deleted._id) };
  }

  async listMeetings(actor: AuthenticatedRequestUser): Promise<Record<string, unknown>[]> {
    this.assertCanViewProjects(actor);
    const canManage = this.hasProjectManageAccess(actor);

    let filter: Record<string, unknown> = {};
    if (!canManage) {
      const self = await this.findActiveEmployee(actor.uid);
      const visibleProjects = await this.projects
        .find({
          $or: [
            { category: ProjectCategory.UPCOMING },
            { assigneeIds: self._id },
            { leadId: self._id },
          ],
        })
        .select('_id')
        .exec();
      const visibleProjectIds = visibleProjects.map((project) => project._id);
      filter = {
        $or: [{ participantIds: self._id }, { projectId: { $in: visibleProjectIds } }],
      };
    }

    const docs = await this.meetings
      .find(filter)
      .sort({ scheduledAt: 1 })
      .populate('projectId', 'title code category')
      .populate('participantIds', 'uid employeeCode name email designation photoUrl')
      .populate('createdBy', 'uid name email')
      .exec();

    return docs.map((doc) => this.toMeetingResponse(doc));
  }

  async createMeeting(
    actor: AuthenticatedRequestUser,
    input: CreateProjectMeetingInput,
  ): Promise<Record<string, unknown>> {
    this.assertCanManageProjects(actor);
    const creator = await this.findActiveEmployee(actor.uid);
    const title = this.requireText(input.title, 'Meeting title', 160);
    const scheduledAt = this.parseRequiredDateTime(input.scheduledAt, 'scheduledAt');
    const durationMinutes = this.parseDuration(input.durationMinutes, 30);
    const status = this.parseMeetingStatus(input.status, ProjectMeetingStatus.SCHEDULED);

    let linkedProject: ProjectDocument | null = null;
    if (input.projectId) {
      if (!isValidObjectId(input.projectId)) {
        throw new ConflictException('Invalid projectId');
      }
      linkedProject = await this.projects.findById(input.projectId).exec();
      if (!linkedProject) {
        throw new NotFoundException('Linked project was not found');
      }
    }

    let participantIds: Types.ObjectId[] = [];
    if (input.participantUids && input.participantUids.length > 0) {
      const participants = await this.resolveEmployeesByUids(input.participantUids);
      participantIds = participants.map((emp) => emp._id);
    } else if (linkedProject?.assigneeIds.length) {
      participantIds = [...linkedProject.assigneeIds];
    }

    const created = await this.meetings.create({
      projectId: linkedProject ? linkedProject._id : null,
      title,
      scheduledAt,
      durationMinutes,
      locationOrLink: this.optionalText(input.locationOrLink, 300),
      agenda: this.optionalText(input.agenda, 1200),
      participantIds,
      status,
      createdBy: creator._id,
    });

    return this.getPopulatedMeetingResponse(created._id);
  }

  async updateMeeting(
    actor: AuthenticatedRequestUser,
    id: string,
    input: UpdateProjectMeetingInput,
  ): Promise<Record<string, unknown>> {
    this.assertCanManageProjects(actor);
    if (!isValidObjectId(id)) {
      throw new ConflictException('Invalid meeting id');
    }
    const meeting = await this.meetings.findById(id).exec();
    if (!meeting) {
      throw new NotFoundException('Project discussion meeting was not found');
    }

    if (input.title !== undefined) {
      meeting.title = this.requireText(input.title, 'Meeting title', 160);
    }
    if (input.scheduledAt !== undefined) {
      meeting.scheduledAt = this.parseRequiredDateTime(input.scheduledAt, 'scheduledAt');
    }
    if (input.durationMinutes !== undefined) {
      meeting.durationMinutes = this.parseDuration(input.durationMinutes, meeting.durationMinutes);
    }
    if (input.locationOrLink !== undefined) {
      meeting.locationOrLink = this.optionalText(input.locationOrLink, 300);
    }
    if (input.agenda !== undefined) {
      meeting.agenda = this.optionalText(input.agenda, 1200);
    }
    if (input.status !== undefined) {
      meeting.status = this.parseMeetingStatus(input.status, meeting.status);
    }
    if (input.projectId !== undefined) {
      if (!input.projectId) {
        meeting.projectId = null;
      } else {
        if (!isValidObjectId(input.projectId)) {
          throw new ConflictException('Invalid projectId');
        }
        const linkedProject = await this.projects.findById(input.projectId).exec();
        if (!linkedProject) {
          throw new NotFoundException('Linked project was not found');
        }
        meeting.projectId = linkedProject._id;
      }
    }
    if (input.participantUids !== undefined) {
      const participants = await this.resolveEmployeesByUids(input.participantUids);
      meeting.participantIds = participants.map((emp) => emp._id);
    }

    await meeting.save();
    return this.getPopulatedMeetingResponse(meeting._id);
  }

  async deleteMeeting(
    actor: AuthenticatedRequestUser,
    id: string,
  ): Promise<{ success: true; id: string }> {
    this.assertCanManageProjects(actor);
    if (!isValidObjectId(id)) {
      throw new ConflictException('Invalid meeting id');
    }
    const deleted = await this.meetings.findByIdAndDelete(id).exec();
    if (!deleted) {
      throw new NotFoundException('Project discussion meeting was not found');
    }
    return { success: true, id: String(deleted._id) };
  }

  private async getPopulatedProjectResponse(id: Types.ObjectId): Promise<Record<string, unknown>> {
    const doc = await this.projects
      .findById(id)
      .populate('assigneeIds', 'uid employeeCode name email designation photoUrl')
      .populate('leadId', 'uid employeeCode name email designation photoUrl')
      .populate('createdBy', 'uid name email')
      .exec();
    if (!doc) throw new NotFoundException('Project was not found');

    const now = new Date();
    const upcomingMeetings = await this.meetings
      .find({
        projectId: doc._id,
        status: ProjectMeetingStatus.SCHEDULED,
        scheduledAt: { $gte: now },
      })
      .sort({ scheduledAt: 1 })
      .exec();
    const next = upcomingMeetings[0] ?? null;

    return this.toProjectResponse(
      doc,
      next
        ? {
            id: String(next._id),
            title: next.title,
            scheduledAt: next.scheduledAt.toISOString(),
            durationMinutes: next.durationMinutes,
            locationOrLink: next.locationOrLink ?? null,
          }
        : null,
      upcomingMeetings.length,
    );
  }

  private async getPopulatedMeetingResponse(id: Types.ObjectId): Promise<Record<string, unknown>> {
    const doc = await this.meetings
      .findById(id)
      .populate('projectId', 'title code category')
      .populate('participantIds', 'uid employeeCode name email designation photoUrl')
      .populate('createdBy', 'uid name email')
      .exec();
    if (!doc) throw new NotFoundException('Project discussion meeting was not found');
    return this.toMeetingResponse(doc);
  }

  private toProjectResponse(
    doc: ProjectDocument,
    nextMeeting: {
      id: string;
      title: string;
      scheduledAt: string;
      durationMinutes: number;
      locationOrLink: string | null;
    } | null,
    upcomingMeetingCount: number,
  ): Record<string, unknown> {
    const assignees = Array.isArray(doc.assigneeIds)
      ? doc.assigneeIds.map(serializePerson).filter((item): item is NonNullable<typeof item> => item !== null)
      : [];
    const lead = serializePerson(doc.leadId);
    const creator = serializePerson(doc.createdBy);
    const resources = Array.isArray(doc.resources)
      ? doc.resources.map((item) => ({
          name: item.name,
          category: item.category,
          requiredQty: item.requiredQty,
          usedQty: item.usedQty,
          unit: item.unit,
          status: item.status,
          notes: item.notes ?? null,
        }))
      : [];
    const checklist = Array.isArray(doc.checklist)
      ? doc.checklist.map((item) => ({
          label: item.label,
          done: Boolean(item.done),
        }))
      : [];

    return {
      id: String(doc._id),
      title: doc.title,
      code: doc.code ?? null,
      description: doc.description ?? null,
      clientOrTeam: doc.clientOrTeam ?? null,
      category: doc.category,
      status: doc.status,
      priority: doc.priority,
      productionStage: doc.productionStage ?? ProjectProductionStage.CONCEPT_SCRIPT,
      scaleRatio: doc.scaleRatio ?? null,
      videoFormat: doc.videoFormat ?? null,
      setLocation: doc.setLocation ?? null,
      asmrSoundFocus: doc.asmrSoundFocus ?? null,
      targetDurationMinutes: doc.targetDurationMinutes ?? null,
      dryingCureHours: doc.dryingCureHours ?? null,
      resources,
      checklist,
      assignees,
      lead,
      startDate: doc.startDate ? doc.startDate.toISOString() : null,
      dueDate: doc.dueDate ? doc.dueDate.toISOString() : null,
      expectedStartDate: doc.expectedStartDate ? doc.expectedStartDate.toISOString() : null,
      progressPercent: doc.progressPercent,
      notes: doc.notes ?? null,
      nextMeeting,
      upcomingMeetingCount,
      createdBy: creator ? { uid: creator.uid, name: creator.name } : null,
    };
  }

  private toMeetingResponse(doc: ProjectMeetingDocument): Record<string, unknown> {
    const projectRef =
      doc.projectId && typeof doc.projectId === 'object' && 'title' in doc.projectId
        ? (doc.projectId as PopulatedProjectRef)
        : null;
    const participants = Array.isArray(doc.participantIds)
      ? doc.participantIds
          .map(serializePerson)
          .filter((item): item is NonNullable<typeof item> => item !== null)
      : [];
    const creator = serializePerson(doc.createdBy);

    return {
      id: String(doc._id),
      projectId: projectRef?._id ? String(projectRef._id) : null,
      projectTitle: projectRef?.title ?? null,
      projectCode: projectRef?.code ?? null,
      projectCategory: projectRef?.category ?? null,
      title: doc.title,
      scheduledAt: doc.scheduledAt.toISOString(),
      durationMinutes: doc.durationMinutes,
      locationOrLink: doc.locationOrLink ?? null,
      agenda: doc.agenda ?? null,
      participants,
      status: doc.status,
      createdBy: creator ? { uid: creator.uid, name: creator.name } : null,
    };
  }

  private assertCanViewProjects(actor: AuthenticatedRequestUser): void {
    const allowed = actor.roles.some((role) =>
      RolePermissions[role]?.includes(Permission.VIEW_PROJECTS),
    );
    if (!allowed) {
      throw new ForbiddenException('Permission denied: view_projects');
    }
  }

  private assertCanManageProjects(actor: AuthenticatedRequestUser): void {
    if (actor.impersonatedBy) {
      throw new ForbiddenException('An impersonated session is read-only');
    }
    if (!hasPermission(actor, Permission.MANAGE_PROJECTS)) {
      throw new ForbiddenException('Permission denied: manage_projects');
    }
  }

  private hasProjectManageAccess(actor: AuthenticatedRequestUser): boolean {
    return !actor.impersonatedBy && hasPermission(actor, Permission.MANAGE_PROJECTS);
  }

  private async findActiveEmployee(uid: string) {
    const employee = await this.employees.findOne({ uid, status: EmployeeStatus.ACTIVE }).exec();
    if (!employee) {
      throw new NotFoundException(`Active employee not found for uid ${uid}`);
    }
    return employee;
  }

  private async resolveEmployeesByUids(uids: string[]) {
    const cleanUids = [...new Set(uids.map((uid) => uid.trim()).filter(Boolean))];
    if (cleanUids.length === 0) return [];
    const found = await this.employees
      .find({ uid: { $in: cleanUids }, status: EmployeeStatus.ACTIVE })
      .exec();
    if (found.length !== cleanUids.length) {
      throw new ConflictException('One or more selected employees are invalid or inactive');
    }
    return found;
  }

  private requireText(value: string | undefined, label: string, maxLength: number): string {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (!trimmed) throw new ConflictException(`${label} is required`);
    if (trimmed.length > maxLength) {
      throw new ConflictException(`${label} must be ${maxLength} characters or fewer`);
    }
    return trimmed;
  }

  private optionalText(value: string | null | undefined, maxLength: number): string | null {
    if (value === null || value === undefined) return null;
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (!trimmed) return null;
    if (trimmed.length > maxLength) {
      throw new ConflictException(`Text must be ${maxLength} characters or fewer`);
    }
    return trimmed;
  }

  private parseCategory(value: string | undefined, fallback: ProjectCategory): ProjectCategory {
    if (!value) return fallback;
    if (!Object.values(ProjectCategory).includes(value as ProjectCategory)) {
      throw new ConflictException('Invalid project category');
    }
    return value as ProjectCategory;
  }

  private parseStatus(value: string | undefined, fallback: ProjectStatus): ProjectStatus {
    if (!value) return fallback;
    if (!Object.values(ProjectStatus).includes(value as ProjectStatus)) {
      throw new ConflictException('Invalid project status');
    }
    return value as ProjectStatus;
  }

  private parsePriority(value: string | undefined, fallback: ProjectPriority): ProjectPriority {
    if (!value) return fallback;
    if (!Object.values(ProjectPriority).includes(value as ProjectPriority)) {
      throw new ConflictException('Invalid project priority');
    }
    return value as ProjectPriority;
  }

  private parseProductionStage(
    value: string | undefined,
    fallback: ProjectProductionStage,
  ): ProjectProductionStage {
    if (!value) return fallback;
    if (!Object.values(ProjectProductionStage).includes(value as ProjectProductionStage)) {
      throw new ConflictException('Invalid project production stage');
    }
    return value as ProjectProductionStage;
  }

  private parseMeetingStatus(
    value: string | undefined,
    fallback: ProjectMeetingStatus,
  ): ProjectMeetingStatus {
    if (!value) return fallback;
    if (!Object.values(ProjectMeetingStatus).includes(value as ProjectMeetingStatus)) {
      throw new ConflictException('Invalid meeting status');
    }
    return value as ProjectMeetingStatus;
  }

  private parseResources(items: ProjectResourceInput[]): ProjectResourceItem[] {
    if (!Array.isArray(items)) {
      throw new ConflictException('resources must be an array');
    }
    return items.slice(0, 60).map((item, idx) => {
      const name = this.requireText(item.name, `Resource #${idx + 1} name`, 120);
      const category = item.category && Object.values(ProjectResourceCategory).includes(item.category)
        ? item.category
        : ProjectResourceCategory.MATERIAL;
      const status = item.status && Object.values(ProjectResourceStatus).includes(item.status)
        ? item.status
        : ProjectResourceStatus.NEEDED;
      const requiredQty =
        typeof item.requiredQty === 'number' && !Number.isNaN(item.requiredQty) && item.requiredQty >= 0
          ? item.requiredQty
          : 1;
      const usedQty =
        typeof item.usedQty === 'number' && !Number.isNaN(item.usedQty) && item.usedQty >= 0
          ? item.usedQty
          : 0;
      const unit = this.optionalText(item.unit, 32) ?? 'pcs';
      return {
        name,
        category,
        requiredQty,
        usedQty,
        unit,
        status,
        notes: this.optionalText(item.notes, 200),
      };
    });
  }

  private parseChecklist(items: ProjectChecklistInput[]): ProjectChecklistItem[] {
    if (!Array.isArray(items)) {
      throw new ConflictException('checklist must be an array');
    }
    return items.slice(0, 40).map((item, idx) => ({
      label: this.requireText(item.label, `Checklist item #${idx + 1}`, 160),
      done: Boolean(item.done),
    }));
  }

  private parseOptionalInt(
    value: number | null | undefined,
    label: string,
    min: number,
    max: number,
  ): number | null {
    if (value === null || value === undefined) return null;
    if (typeof value !== 'number' || Number.isNaN(value) || value < min || value > max) {
      throw new ConflictException(`${label} must be between ${min} and ${max}`);
    }
    return Math.round(value);
  }

  private parseProgress(value: number | undefined, fallback: number): number {
    if (value === undefined) return fallback;
    if (typeof value !== 'number' || Number.isNaN(value) || value < 0 || value > 100) {
      throw new ConflictException('progressPercent must be a number between 0 and 100');
    }
    return Math.round(value);
  }

  private parseDuration(value: number | undefined, fallback: number): number {
    if (value === undefined) return fallback;
    if (typeof value !== 'number' || Number.isNaN(value) || value < 10 || value > 480) {
      throw new ConflictException('durationMinutes must be between 10 and 480 minutes');
    }
    return Math.round(value);
  }

  private parseOptionalDate(value: string | null | undefined, label: string): Date | null {
    if (value === null || value === undefined || value === '') return null;
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new ConflictException(`${label} must be a valid date`);
    }
    return parsed;
  }

  private parseRequiredDateTime(value: string | undefined, label: string): Date {
    if (!value) throw new ConflictException(`${label} is required`);
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new ConflictException(`${label} must be a valid date and time`);
    }
    return parsed;
  }

  private generateProjectCode(title: string): string {
    const letters = title
      .replace(/[^a-zA-Z0-9 ]/g, '')
      .trim()
      .split(/\s+/)
      .slice(0, 3)
      .map((word) => word[0]?.toUpperCase() ?? '')
      .join('');
    const prefix = letters || 'PRJ';
    const suffix = String(Date.now()).slice(-3);
    return `${prefix}-${suffix}`;
  }
}
