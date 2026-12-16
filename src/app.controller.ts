import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AppService } from './app.service';
import { AuthService } from './auth/auth.service';
import { JwtAuthGuard, type AuthenticatedRequest } from './auth/jwt-auth.guard';

@Controller()
@ApiTags('Status')
export class AppController {
  constructor(
    private readonly appService: AppService,
    private readonly authService: AuthService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Check API status' })
  @ApiOkResponse({ description: 'API is ready', schema: { type: 'string', example: 'HRMS API is ready' } })
  getStatus(): string {
    return this.appService.getStatus();
  }

  // Compatibility for clients that previously used /api/backend/auth/me.
  @Get('backend/auth/me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Get the current employee (compatibility route)' })
  @ApiOkResponse({ description: 'Current employee profile.' })
  getBackendAuthMe(@Req() request: AuthenticatedRequest) {
    return this.authService.getEmployeeProfile(request.user.uid).then((profile) => ({
      ...profile,
      ...(request.user.impersonatedBy ? { impersonatedBy: request.user.impersonatedBy } : {}),
    }));
  }
}
