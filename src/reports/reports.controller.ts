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
import { ProjectTimelineStatus } from '../common/enums/hrms.enums';
import { type CreateProjectTimelineInput, ReportsService } from './reports.service';

@Controller('reports')
@UseGuards(JwtAuthGuard)
@ApiTags('Reports')
@ApiBearerAuth('access-token')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Get attendance, leave, and workforce analytics report' })
  @ApiQuery({ name: 'month', required: false, example: '2026-12' })
  @ApiQuery({ name: 'year', required: false, type: Number, example: 2026 })
  @ApiOkResponse({ description: 'Structured attendance, leave, and workforce report.' })
  overview(
    @Query('month') month: string | undefined,
    @Query('year') year: string | undefined,
    @Req() request: AuthenticatedRequest,
  ) {
    const parsedYear = year !== undefined && year !== '' ? Number(year) : undefined;
    return this.reports.overview(request.user, month, parsedYear);
  }

  @Get('compare')
  @ApiOperation({ summary: 'Compare multiple employees across punctuality, hours, leave, and project timelines' })
  @ApiQuery({ name: 'uids', required: false, description: 'Comma-separated employee UIDs' })
  @ApiQuery({ name: 'month', required: false, example: '2026-12' })
  @ApiQuery({ name: 'year', required: false, type: Number, example: 2026 })
  @ApiOkResponse({ description: 'Employee comparison dataset.' })
  compare(
    @Query('uids') uids: string | undefined,
    @Query('month') month: string | undefined,
    @Query('year') year: string | undefined,
    @Req() request: AuthenticatedRequest,
  ) {
    const parsedYear = year !== undefined && year !== '' ? Number(year) : undefined;
    return this.reports.compareEmployees(request.user, uids, month, parsedYear);
  }

  @Get('employees/:uid')
  @ApiOperation({ summary: 'Get detailed individual report with punctuality trend and project timeline' })
  @ApiParam({ name: 'uid', description: 'Employee UID' })
  @ApiQuery({ name: 'month', required: false, example: '2026-12' })
  @ApiQuery({ name: 'year', required: false, type: Number, example: 2026 })
  @ApiOkResponse({ description: 'Individual employee report.' })
  employeeReport(
    @Param('uid') uid: string,
    @Query('month') month: string | undefined,
    @Query('year') year: string | undefined,
    @Req() request: AuthenticatedRequest,
  ) {
    const parsedYear = year !== undefined && year !== '' ? Number(year) : undefined;
    return this.reports.employeeReport(request.user, uid, month, parsedYear);
  }

  @Get('projects')
  @ApiOperation({ summary: 'List project timeline entries' })
  @ApiQuery({ name: 'uid', required: false, description: 'Optional employee UID filter (admin)' })
  @ApiOkResponse({ description: 'Project timeline entries.' })
  listProjects(@Query('uid') uid: string | undefined, @Req() request: AuthenticatedRequest) {
    return this.reports.listProjects(request.user, uid);
  }

  @Post('projects')
  @ApiOperation({ summary: 'Create a project timeline entry for an employee' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['projectName', 'startDate', 'dueDate'],
      properties: {
        employeeUid: { type: 'string' },
        projectName: { type: 'string', maxLength: 140 },
        role: { type: 'string', maxLength: 100 },
        status: { type: 'string', enum: Object.values(ProjectTimelineStatus) },
        startDate: { type: 'string', format: 'date' },
        dueDate: { type: 'string', format: 'date' },
        progressPercent: { type: 'number', minimum: 0, maximum: 100 },
        notes: { type: 'string', maxLength: 1000 },
      },
    },
  })
  @ApiCreatedResponse({ description: 'Created project timeline entry.' })
  createProject(@Body() body: CreateProjectTimelineInput, @Req() request: AuthenticatedRequest) {
    return this.reports.createProject(request.user, body);
  }

  @Patch('projects/:id')
  @ApiOperation({ summary: 'Update a project timeline entry' })
  @ApiParam({ name: 'id', description: 'MongoDB ObjectId' })
  @ApiOkResponse({ description: 'Updated project timeline entry.' })
  updateProject(
    @Param('id') id: string,
    @Body() body: Partial<CreateProjectTimelineInput>,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.reports.updateProject(request.user, id, body);
  }

  @Delete('projects/:id')
  @ApiOperation({ summary: 'Delete a project timeline entry' })
  @ApiParam({ name: 'id', description: 'MongoDB ObjectId' })
  @ApiOkResponse({ description: 'Deleted project timeline entry.' })
  deleteProject(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.reports.deleteProject(request.user, id);
  }
}
