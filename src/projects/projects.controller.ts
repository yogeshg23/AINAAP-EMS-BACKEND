import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  ProjectCategory,
  ProjectMeetingStatus,
  ProjectPriority,
  ProjectProductionStage,
  ProjectStatus,
} from '../common/enums/hrms.enums';
import {
  type CreateProjectInput,
  type CreateProjectMeetingInput,
  ProjectsService,
  type UpdateProjectInput,
  type UpdateProjectMeetingInput,
} from './projects.service';

@Controller('projects')
@UseGuards(JwtAuthGuard)
@ApiTags('Projects')
@ApiBearerAuth('access-token')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  @ApiOperation({ summary: 'List assigned and upcoming projects' })
  @ApiQuery({ name: 'category', required: false, enum: Object.values(ProjectCategory) })
  @ApiOkResponse({ description: 'Project list.' })
  listProjects(
    @Query('category') category: string | undefined,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.projects.listProjects(request.user, category);
  }

  @Post()
  @ApiOperation({ summary: 'Create and assign a project or upcoming project entry (admin)' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['title'],
      properties: {
        title: { type: 'string', maxLength: 140 },
        code: { type: 'string', maxLength: 32 },
        description: { type: 'string', maxLength: 2000 },
        clientOrTeam: { type: 'string', maxLength: 120 },
        category: { type: 'string', enum: Object.values(ProjectCategory) },
        status: { type: 'string', enum: Object.values(ProjectStatus) },
        priority: { type: 'string', enum: Object.values(ProjectPriority) },
        productionStage: { type: 'string', enum: Object.values(ProjectProductionStage) },
        scaleRatio: { type: 'string', nullable: true },
        videoFormat: { type: 'string', nullable: true },
        setLocation: { type: 'string', nullable: true },
        asmrSoundFocus: { type: 'string', nullable: true },
        targetDurationMinutes: { type: 'number', nullable: true },
        dryingCureHours: { type: 'number', nullable: true },
        resources: { type: 'array', items: { type: 'object' } },
        checklist: { type: 'array', items: { type: 'object' } },
        assigneeUids: { type: 'array', items: { type: 'string' } },
        leadUid: { type: 'string', nullable: true },
        startDate: { type: 'string', format: 'date', nullable: true },
        dueDate: { type: 'string', format: 'date', nullable: true },
        expectedStartDate: { type: 'string', format: 'date', nullable: true },
        progressPercent: { type: 'number', minimum: 0, maximum: 100 },
        notes: { type: 'string', maxLength: 1000, nullable: true },
      },
    },
  })
  @ApiCreatedResponse({ description: 'Created project.' })
  createProject(@Body() body: CreateProjectInput, @Req() request: AuthenticatedRequest) {
    return this.projects.createProject(request.user, body);
  }

  @Get('meetings')
  @ApiOperation({ summary: 'List scheduled project discussion meetings' })
  @ApiOkResponse({ description: 'Project discussion meetings.' })
  listMeetings(@Req() request: AuthenticatedRequest) {
    return this.projects.listMeetings(request.user);
  }

  @Post('meetings')
  @ApiOperation({ summary: 'Schedule a project discussion meeting time (admin)' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['title', 'scheduledAt'],
      properties: {
        projectId: { type: 'string', nullable: true },
        title: { type: 'string', maxLength: 160 },
        scheduledAt: { type: 'string', format: 'date-time' },
        durationMinutes: { type: 'number', minimum: 10, maximum: 480 },
        locationOrLink: { type: 'string', maxLength: 300, nullable: true },
        agenda: { type: 'string', maxLength: 1200, nullable: true },
        participantUids: { type: 'array', items: { type: 'string' } },
        status: { type: 'string', enum: Object.values(ProjectMeetingStatus) },
      },
    },
  })
  @ApiCreatedResponse({ description: 'Created project discussion meeting.' })
  createMeeting(@Body() body: CreateProjectMeetingInput, @Req() request: AuthenticatedRequest) {
    return this.projects.createMeeting(request.user, body);
  }

  @Patch('meetings/:id')
  @ApiOperation({ summary: 'Update a project discussion meeting (admin)' })
  @ApiParam({ name: 'id', description: 'MongoDB ObjectId' })
  @ApiOkResponse({ description: 'Updated project discussion meeting.' })
  updateMeeting(
    @Param('id') id: string,
    @Body() body: UpdateProjectMeetingInput,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.projects.updateMeeting(request.user, id, body);
  }

  @Delete('meetings/:id')
  @ApiOperation({ summary: 'Delete a project discussion meeting (admin)' })
  @ApiParam({ name: 'id', description: 'MongoDB ObjectId' })
  @ApiOkResponse({ description: 'Deleted project discussion meeting.' })
  deleteMeeting(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.projects.deleteMeeting(request.user, id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update project details, assignment, or progress' })
  @ApiParam({ name: 'id', description: 'MongoDB ObjectId' })
  @ApiOkResponse({ description: 'Updated project.' })
  updateProject(
    @Param('id') id: string,
    @Body() body: UpdateProjectInput,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.projects.updateProject(request.user, id, body);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a project and its scheduled meetings (admin)' })
  @ApiParam({ name: 'id', description: 'MongoDB ObjectId' })
  @ApiOkResponse({ description: 'Deleted project.' })
  deleteProject(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.projects.deleteProject(request.user, id);
  }
}
