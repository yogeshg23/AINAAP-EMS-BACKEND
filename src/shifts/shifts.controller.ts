import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard, type AuthenticatedRequest } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermission } from '../auth/permissions.decorator';
import { Permission } from '../auth/permissions';
import { CreateShiftInput, ShiftsService } from './shifts.service';

@Controller('shifts')
@UseGuards(JwtAuthGuard)
@ApiTags('Shifts')
@ApiBearerAuth('access-token')
export class ShiftsController {
  constructor(private readonly shifts: ShiftsService) {}

  @Post()
  @UseGuards(PermissionsGuard)
  @RequirePermission(Permission.MANAGE_SCHEDULES)
  @ApiOperation({ summary: 'Create a shift (admin or superadmin)' })
  create(@Body() body: CreateShiftInput, @Req() request: AuthenticatedRequest) {
    return this.shifts.create(body, request.user);
  }

  @Get()
  @UseGuards(PermissionsGuard)
  @RequirePermission(Permission.MANAGE_SCHEDULES)
  @ApiOkResponse({ description: 'Configured shifts.' })
  list(@Req() request: AuthenticatedRequest) {
    return this.shifts.list(request.user);
  }

  @Get(':id')
  @UseGuards(PermissionsGuard)
  @RequirePermission(Permission.MANAGE_SCHEDULES)
  get(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.shifts.get(id, request.user);
  }

  @Patch(':id')
  @UseGuards(PermissionsGuard)
  @RequirePermission(Permission.MANAGE_SCHEDULES)
  update(@Param('id') id: string, @Body() body: Partial<CreateShiftInput>, @Req() request: AuthenticatedRequest) {
    return this.shifts.update(id, body, request.user);
  }

  @Delete(':id')
  @UseGuards(PermissionsGuard)
  @RequirePermission(Permission.MANAGE_SCHEDULES)
  deactivate(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.shifts.deactivate(id, request.user);
  }

  @Put(':id/employees/:uid')
  @UseGuards(PermissionsGuard)
  @RequirePermission(Permission.MANAGE_SCHEDULES)
  @ApiOperation({ summary: 'Assign a shift to an employee' })
  assign(@Param('id') id: string, @Param('uid') uid: string, @Req() request: AuthenticatedRequest) {
    return this.shifts.assign(id, uid, request.user);
  }

  @Delete('employees/:uid/assignment')
  @UseGuards(PermissionsGuard)
  @RequirePermission(Permission.MANAGE_SCHEDULES)
  @ApiOperation({ summary: 'Remove an employee shift assignment' })
  unassign(@Param('uid') uid: string, @Req() request: AuthenticatedRequest) {
    return this.shifts.unassign(uid, request.user);
  }
}
