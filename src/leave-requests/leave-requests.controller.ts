import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  type AdjustLeaveBalanceInput,
  type CreateLeaveRequestInput,
  LeaveRequestsService,
  type ReviewLeaveRequestInput,
  type UpdateLeavePolicyInput,
} from './leave-requests.service';
import { HalfDayPeriod, LeaveRequestStatus, LeaveType } from '../common/enums/hrms.enums';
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

@Controller('leave-requests')
@UseGuards(JwtAuthGuard)
@ApiTags('Leave requests')
@ApiBearerAuth('access-token')
export class LeaveRequestsController {
  constructor(private readonly leaveRequests: LeaveRequestsService) {}

  @Get('sandwich-policy')
  @ApiOperation({ summary: 'Get active sandwich leave policy and weekly off configuration' })
  @ApiOkResponse({ description: 'Sandwich leave policy.' })
  getSandwichPolicy(@Req() request: AuthenticatedRequest) {
    return this.leaveRequests.getSandwichPolicy(request.user);
  }

  @Put('sandwich-policy')
  @ApiOperation({ summary: 'Enable or disable sandwich leave policy (admin)' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['enabled'],
      properties: {
        enabled: { type: 'boolean' },
      },
    },
  })
  @ApiOkResponse({ description: 'Updated sandwich leave policy.' })
  updateSandwichPolicy(
    @Body() body: { enabled: boolean },
    @Req() request: AuthenticatedRequest,
  ) {
    return this.leaveRequests.updateSandwichPolicy(body, request.user);
  }

  @Get('policies')
  @ApiOperation({ summary: 'Get configured company leave policies and annual quotas' })
  @ApiOkResponse({ description: 'Leave policies.' })
  listPolicies(@Req() request: AuthenticatedRequest) {
    return this.leaveRequests.listPolicies(request.user);
  }

  @Put('policies/:leaveType')
  @ApiOperation({ summary: 'Update a leave policy annual quota or metadata (admin)' })
  @ApiParam({ name: 'leaveType', enum: Object.values(LeaveType) })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        annualQuota: { type: 'integer', minimum: 0, maximum: 365 },
        label: { type: 'string', maxLength: 100 },
        description: { type: 'string', maxLength: 500 },
        isActive: { type: 'boolean' },
      },
    },
  })
  @ApiOkResponse({ description: 'Updated leave policy.' })
  updatePolicy(
    @Param('leaveType') leaveType: string,
    @Body() body: UpdateLeavePolicyInput,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.leaveRequests.updatePolicy(leaveType, body, request.user);
  }

  @Get('balances')
  @ApiOperation({ summary: 'Get current employee leave balances for a calendar year' })
  @ApiQuery({ name: 'year', required: false, type: Number })
  @ApiOkResponse({ description: 'Leave balances summary.' })
  getMyBalances(@Query('year') year: string | undefined, @Req() request: AuthenticatedRequest) {
    const parsedYear = year !== undefined && year !== '' ? Number(year) : undefined;
    return this.leaveRequests.getMyBalances(request.user, parsedYear);
  }

  @Get('balances/team')
  @ApiOperation({ summary: 'Get leave balances for all active employees (admin)' })
  @ApiQuery({ name: 'year', required: false, type: Number })
  @ApiOkResponse({ description: 'Team leave balances.' })
  getTeamBalances(@Query('year') year: string | undefined, @Req() request: AuthenticatedRequest) {
    const parsedYear = year !== undefined && year !== '' ? Number(year) : undefined;
    return this.leaveRequests.getTeamBalances(request.user, parsedYear);
  }

  @Put('balances/employees/:uid')
  @ApiOperation({ summary: 'Adjust an employee leave balance for a year and category (admin)' })
  @ApiParam({ name: 'uid', description: 'Employee UID' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['leaveType', 'adjustmentDays'],
      properties: {
        year: { type: 'integer', example: 2026 },
        leaveType: { type: 'string', enum: Object.values(LeaveType) },
        adjustmentDays: { type: 'number', minimum: -365, maximum: 365 },
        note: { type: 'string', maxLength: 500 },
      },
    },
  })
  @ApiOkResponse({ description: 'Updated employee leave balance report.' })
  adjustEmployeeBalance(
    @Param('uid') uid: string,
    @Body() body: AdjustLeaveBalanceInput,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.leaveRequests.adjustEmployeeBalance(uid, body, request.user);
  }

  @Post()
  @ApiOperation({ summary: 'Create a leave request for the current employee' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['leaveType', 'startDate', 'endDate', 'reason'],
      properties: {
        leaveType: { type: 'string', enum: Object.values(LeaveType), example: LeaveType.ANNUAL },
        startDate: { type: 'string', format: 'date' },
        endDate: { type: 'string', format: 'date' },
        reason: { type: 'string', maxLength: 2000 },
        isHalfDay: { type: 'boolean', example: false },
        halfDayPeriod: { type: 'string', enum: Object.values(HalfDayPeriod), nullable: true },
      },
    },
  })
  @ApiCreatedResponse({ description: 'Pending leave request created.' })
  create(@Body() body: CreateLeaveRequestInput, @Req() request: AuthenticatedRequest) {
    return this.leaveRequests.create(body, request.user);
  }

  @Get()
  @ApiOperation({ summary: 'List own leave requests or all requests as admin' })
  @ApiOkResponse({ description: 'Leave requests.' })
  list(@Req() request: AuthenticatedRequest) {
    return this.leaveRequests.list(request.user);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a leave request by ID' })
  @ApiParam({ name: 'id', description: 'MongoDB ObjectId' })
  @ApiOkResponse({ description: 'Leave request.' })
  get(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.leaveRequests.getById(id, request.user);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Edit an own pending leave request' })
  @ApiParam({ name: 'id', description: 'MongoDB ObjectId' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        leaveType: { type: 'string', enum: Object.values(LeaveType) },
        startDate: { type: 'string', format: 'date' },
        endDate: { type: 'string', format: 'date' },
        reason: { type: 'string', maxLength: 2000 },
        isHalfDay: { type: 'boolean' },
        halfDayPeriod: { type: 'string', enum: Object.values(HalfDayPeriod), nullable: true },
      },
    },
  })
  @ApiOkResponse({ description: 'Updated leave request.' })
  update(
    @Param('id') id: string,
    @Body() body: Partial<CreateLeaveRequestInput>,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.leaveRequests.updateOwn(id, body, request.user);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Cancel an own pending leave request' })
  @ApiParam({ name: 'id', description: 'MongoDB ObjectId' })
  @ApiOkResponse({ description: 'Leave request cancelled.' })
  cancel(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.leaveRequests.cancelOwn(id, request.user);
  }

  @Put(':id/review')
  @ApiOperation({ summary: 'Approve or reject a pending request (admin)' })
  @ApiParam({ name: 'id', description: 'MongoDB ObjectId' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['status'],
      properties: {
        status: { type: 'string', enum: [LeaveRequestStatus.APPROVED, LeaveRequestStatus.REJECTED] },
        reviewNote: { type: 'string', maxLength: 1000 },
      },
    },
  })
  @ApiOkResponse({ description: 'Reviewed leave request.' })
  review(
    @Param('id') id: string,
    @Body() body: ReviewLeaveRequestInput,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.leaveRequests.review(id, body, request.user);
  }
}
