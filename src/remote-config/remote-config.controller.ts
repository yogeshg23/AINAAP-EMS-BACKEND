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
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  RemoteConfigService,
  type UpsertRemoteConfigParameterInput,
} from './remote-config.service';

@Controller('remote-config')
@ApiTags('Remote Config')
export class RemoteConfigController {
  constructor(private readonly remoteConfig: RemoteConfigService) {}

  @Get('public')
  @ApiOperation({ summary: 'Fetch public pre-login remote config flags' })
  @ApiOkResponse({ description: 'Public remote config values.' })
  getPublicConfig() {
    return this.remoteConfig.getPublicConfig();
  }

  @Get('client')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiQuery({ name: 'role', required: false, description: 'Optional role preview override (admin)' })
  @ApiOperation({ summary: 'Fetch published remote config values resolved for the active user' })
  getClientConfig(
    @Req() request: AuthenticatedRequest,
    @Query('role') role?: string,
  ) {
    return this.remoteConfig.getClientConfig(request.user, role);
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Inspect all remote config parameters, conditions, and version history' })
  getAdminDashboard(@Req() request: AuthenticatedRequest) {
    return this.remoteConfig.getAdminDashboard(request.user);
  }

  @Post('parameters')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Create or upsert a remote config parameter (superadmin)' })
  createParameter(
    @Body() body: UpsertRemoteConfigParameterInput,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.remoteConfig.upsertParameter(body, request.user);
  }

  @Patch('parameters/:key')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Update a remote config parameter (superadmin)' })
  updateParameter(
    @Param('key') key: string,
    @Body() body: UpsertRemoteConfigParameterInput,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.remoteConfig.upsertParameter(body, request.user, key);
  }

  @Delete('parameters/:key')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Delete a remote config parameter (superadmin)' })
  deleteParameter(@Param('key') key: string, @Req() request: AuthenticatedRequest) {
    return this.remoteConfig.deleteParameter(key, request.user);
  }

  @Post('publish')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Publish current remote config parameters as a new version (superadmin)' })
  publish(
    @Body() body: { changeSummary?: string },
    @Req() request: AuthenticatedRequest,
  ) {
    return this.remoteConfig.publishConfig(request.user, body?.changeSummary);
  }

  @Post('rollback/:version')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Rollback remote config parameters to a prior published version (superadmin)' })
  rollback(@Param('version') version: string, @Req() request: AuthenticatedRequest) {
    return this.remoteConfig.rollbackToVersion(Number(version), request.user);
  }
}
