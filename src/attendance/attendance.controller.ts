import { Controller, Delete, Get, Patch, Param, Post, Query, Req, UseGuards, Body } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AttendanceService } from './attendance.service';

@Controller('attendance')
@UseGuards(JwtAuthGuard)
@ApiTags('Attendance')
@ApiBearerAuth('access-token')
export class AttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  @Post('clock-in')
  @ApiOperation({ summary: 'Clock in using the 11:00 AM company schedule' })
  @ApiOkResponse({ description: 'Clock-in attendance record.' })
  clockIn(@Req() request: AuthenticatedRequest) {
    return this.attendance.clockIn(request.user);
  }

  @Post('clock-out')
  @ApiOperation({ summary: 'Clock out using the 5:00 PM company schedule' })
  @ApiOkResponse({ description: 'Finalized clock-out attendance record.' })
  clockOut(@Req() request: AuthenticatedRequest) {
    return this.attendance.clockOut(request.user);
  }

  @Post('break/start')
  @ApiOperation({ summary: 'Start the employee break' })
  @ApiOkResponse({ description: 'Attendance record with an active break.' })
  startBreak(@Req() request: AuthenticatedRequest) {
    return this.attendance.startBreak(request.user);
  }

  @Post('break/end')
  @ApiOperation({ summary: 'End the current employee break' })
  @ApiOkResponse({ description: 'Attendance record with completed break minutes.' })
  endBreak(@Req() request: AuthenticatedRequest) {
    return this.attendance.endBreak(request.user);
  }

  @Get('today')
  @ApiOperation({ summary: 'Get current employee attendance for today' })
  @ApiOkResponse({ description: 'Today attendance record or empty schedule data.' })
  today(@Req() request: AuthenticatedRequest) {
    return this.attendance.today(request.user);
  }

  @Get()
  @ApiOperation({ summary: 'List own attendance or the full attendance directory as admin' })
  @ApiOkResponse({ description: 'Attendance records.' })
  list(@Req() request: AuthenticatedRequest) {
    return this.attendance.list(request.user);
  }

  @Get('mine')
  @ApiOperation({ summary: 'List current employee attendance history' })
  mine(@Req() request: AuthenticatedRequest) {
    return this.attendance.mine(request.user);
  }

  @Post('correction')
  @ApiOperation({ summary: 'Request a correction to an attendance record' })
  requestCorrection(
    @Req() request: AuthenticatedRequest,
    @Body() body: { date: string; requestedClockIn?: string; requestedClockOut?: string; reason: string },
  ) {
    return this.attendance.requestCorrection(request.user, body);
  }

  @Get('correction/mine')
  @ApiOperation({ summary: 'List current employee attendance correction requests' })
  mineCorrections(@Req() request: AuthenticatedRequest) {
    return this.attendance.mineCorrections(request.user);
  }

  @Get('correction')
  @ApiOperation({ summary: 'List all attendance correction requests (superadmin)' })
  corrections(@Req() request: AuthenticatedRequest) {
    return this.attendance.listCorrections(request.user);
  }

  @Patch('correction/:id/review')
  @ApiOperation({ summary: 'Approve or reject an attendance correction (admin or superadmin)' })
  reviewCorrection(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: { status: string; reviewNote?: string },
  ) {
    return this.attendance.reviewCorrection(request.user, id, body?.status, body?.reviewNote);
  }

  @Delete('correction/:id')
  @ApiOperation({ summary: 'Cancel an own pending attendance correction request' })
  cancelCorrection(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.attendance.cancelCorrection(request.user, id);
  }

  @Get('dashboard')
  @ApiOperation({ summary: 'Get individual attendance dashboard metrics and bar-chart data (admins may pass employeeUid)' })
  @ApiOkResponse({ description: 'Individual attendance counts and 7-day chart.' })
  dashboard(
    @Req() request: AuthenticatedRequest,
    @Query('employeeUid') employeeUid?: string,
  ) {
    return this.attendance.dashboard(request.user, employeeUid);
  }
}
