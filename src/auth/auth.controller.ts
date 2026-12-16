import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  AuthService,
  type AcceptEmployeeInvitationInput,
  type BootstrapInput,
  type ChangePasswordInput,
  type ForgotPasswordInput,
  type InviteEmployeeInput,
  type LoginInput,
  type ResetPasswordInput,
  type SignupInput,
} from './auth.service';
import { Roles } from './auth.decorators';
import { JwtAuthGuard, type AuthenticatedRequest } from './jwt-auth.guard';
import { RolesGuard } from './roles.guard';
import { UserRole } from '../common/enums/hrms.enums';
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { RequirePermission } from './permissions.decorator';
import { PermissionsGuard } from './permissions.guard';
import { Permission } from './permissions';

@Controller('auth')
@ApiTags('Authentication')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('bootstrap/superadmin')
  @ApiOperation({ summary: 'Create the initial superadmin account (one-time)' })
  @ApiHeader({ name: 'x-bootstrap-key', required: true, description: 'Must match SUPERADMIN_BOOTSTRAP_KEY.' })
  @ApiBody({ schema: { type: 'object', required: ['name', 'email', 'password'], properties: {
    name: { type: 'string', example: 'Admin User' },
    email: { type: 'string', format: 'email', example: 'admin@company.com' },
    password: { type: 'string', minLength: 10, example: 'use-a-strong-password' },
  } } })
  @ApiCreatedResponse({ description: 'Superadmin created; returns an access token.' })
  @ApiForbiddenResponse({ description: 'Invalid key or initial superadmin already exists.' })
  bootstrapSuperadmin(
    @Body() body: BootstrapInput,
    @Headers('x-bootstrap-key') bootstrapKey?: string,
  ) {
    return this.authService.bootstrapSuperadmin(body, bootstrapKey);
  }

  @Post('signup')
  @ApiOperation({ summary: 'Sign up an allowlisted employee' })
  @ApiBody({ schema: { type: 'object', required: ['employeeCode', 'name', 'email', 'password'], properties: {
    employeeCode: { type: 'string', example: 'EMP-001' },
    name: { type: 'string', example: 'Ram Sharma' },
    email: { type: 'string', format: 'email', example: 'ram@company.com' },
    password: { type: 'string', minLength: 10 },
    phone: { type: 'string', example: '9800000000' },
    departmentId: { type: 'string', example: '665f0c5f85a6ab547b9d1c01' },
    designation: { type: 'string', example: 'Frontend Developer', nullable: true },
    joiningDate: { type: 'string', format: 'date-time' },
  } } })
  @ApiCreatedResponse({ description: 'Employee account created; returns an access token.' })
  @ApiForbiddenResponse({ description: 'Email is not allowlisted.' })
  signup(@Body() body: SignupInput) {
    return this.authService.signup(body);
  }

  @Get('invitations')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'List employee invitations and Nodemailer SMTP status (admin)' })
  @ApiOkResponse({ description: 'Invitations and SMTP configuration status.' })
  listEmployeeInvitations(@Req() request: AuthenticatedRequest) {
    return this.authService.listEmployeeInvitations(request.user);
  }

  @Post('invitations')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Send an employee email invitation via Nodemailer (admin)' })
  @ApiBody({ schema: { type: 'object', required: ['email'], properties: {
    email: { type: 'string', format: 'email', example: 'new.employee@company.com' },
    employeeCode: { type: 'string', example: 'EMP-108' },
    designation: { type: 'string', example: 'Miniature Builder' },
    welcomeNote: { type: 'string', example: 'Welcome to the Ainaap production crew!' },
    roles: { type: 'array', items: { type: 'string', enum: [UserRole.EMPLOYEE, UserRole.ADMIN] }, example: [UserRole.EMPLOYEE] },
  } } })
  @ApiCreatedResponse({ description: 'Invitation email sent and link generated.' })
  createEmployeeInvitation(@Body() body: InviteEmployeeInput, @Req() request: AuthenticatedRequest) {
    return this.authService.createEmployeeInvitation(body, request.user);
  }

  @Post('invitations/:id/resend')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Regenerate and resend an employee invitation email (admin)' })
  @ApiOkResponse({ description: 'Invitation email resent.' })
  resendEmployeeInvitation(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.authService.resendEmployeeInvitation(id, request.user);
  }

  @Delete('invitations/:id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Revoke a pending employee invitation (admin)' })
  @ApiOkResponse({ description: 'Pending invitation revoked.' })
  revokeEmployeeInvitation(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.authService.revokeEmployeeInvitation(id, request.user);
  }

  @Get('invitations/verify/:token')
  @ApiOperation({ summary: 'Verify an employee invitation token before account setup' })
  @ApiOkResponse({ description: 'Invitation validity and metadata.' })
  verifyEmployeeInvitation(@Param('token') token: string) {
    return this.authService.verifyEmployeeInvitation(token);
  }

  @Post('invitations/accept')
  @ApiOperation({ summary: 'Accept an employee invitation and create an account' })
  @ApiBody({ schema: { type: 'object', required: ['token', 'name', 'password'], properties: {
    token: { type: 'string' },
    name: { type: 'string', example: 'New Employee' },
    phone: { type: 'string', example: '9800000000' },
    password: { type: 'string', minLength: 10 },
  } } })
  @ApiCreatedResponse({ description: 'Employee account created; returns an access token.' })
  @ApiForbiddenResponse({ description: 'Invitation is invalid or expired.' })
  acceptEmployeeInvitation(@Body() body: AcceptEmployeeInvitationInput) {
    return this.authService.acceptEmployeeInvitation(body);
  }

  @Post('login')
  @ApiOperation({ summary: 'Log in with email and password' })
  @ApiBody({ schema: { type: 'object', required: ['email', 'password'], properties: {
    email: { type: 'string', format: 'email', example: 'ram@company.com' },
    password: { type: 'string', example: 'your-password' },
  } } })
  @ApiOkResponse({ description: 'Authenticated; returns a JWT access token.' })
  @ApiUnauthorizedResponse({ description: 'Invalid credentials or inactive account.' })
  login(@Body() body: LoginInput) {
    return this.authService.login(body);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Get the current authenticated employee' })
  @ApiOkResponse({ description: 'Current employee profile.' })
  getMe(@Req() request: AuthenticatedRequest) {
    return this.authService.getEmployeeProfile(request.user.uid).then((profile) => ({
      ...profile,
      ...(request.user.impersonatedBy ? { impersonatedBy: request.user.impersonatedBy } : {}),
    }));
  }

  @Get('employees')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission(Permission.MANAGE_EMPLOYEES)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'List active employee accounts for admin switching' })
  @ApiOkResponse({ description: 'Active employee profiles.' })
  listEmployees() {
    return this.authService.listEmployees();
  }

  @Post('impersonate/:uid')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission(Permission.MANAGE_ADMINS)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Start a short-lived, read-only employee context (superadmin only)' })
  @ApiCreatedResponse({ description: 'Returns a 15-minute employee-scoped access token.' })
  impersonate(@Req() request: AuthenticatedRequest, @Param('uid') uid: string) {
    return this.authService.impersonate(request.user, uid);
  }

  @Put('users/:uid/roles')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission(Permission.MANAGE_ROLES)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Set roles for an account (superadmin only)' })
  @ApiBody({ schema: { type: 'object', required: ['roles'], properties: {
    roles: { type: 'array', items: { type: 'string', enum: [UserRole.ADMIN, UserRole.EMPLOYEE] }, example: [UserRole.ADMIN, UserRole.EMPLOYEE] },
  } } })
  @ApiOkResponse({ description: 'Updated employee profile.' })
  updateRoles(
    @Req() request: AuthenticatedRequest,
    @Param('uid') uid: string,
    @Body('roles') roles: UserRole[],
  ) {
    return this.authService.updateRolesFromSuperadmin(request.user, uid, roles);
  }

  @Post('change-password')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Change password for the currently signed-in employee' })
  @ApiBody({ schema: { type: 'object', required: ['currentPassword', 'newPassword'], properties: {
    currentPassword: { type: 'string' },
    newPassword: { type: 'string', minLength: 10 },
  } } })
  @ApiOkResponse({ description: 'Password updated successfully.' })
  changePassword(
    @Req() request: AuthenticatedRequest,
    @Body() body: ChangePasswordInput,
  ) {
    return this.authService.changePassword(request.user, body);
  }

  @Post('forgot-password')
  @ApiOperation({ summary: 'Send a password reset email link via Nodemailer (public)' })
  @ApiBody({ schema: { type: 'object', required: ['email'], properties: {
    email: { type: 'string', format: 'email' },
  } } })
  @ApiOkResponse({ description: 'Password reset request processed.' })
  forgotPassword(@Body() body: ForgotPasswordInput) {
    return this.authService.forgotPassword(body);
  }

  @Get('reset-password/verify/:token')
  @ApiOperation({ summary: 'Verify a password reset token (public)' })
  @ApiOkResponse({ description: 'Token validity status.' })
  verifyPasswordReset(@Param('token') token: string) {
    return this.authService.verifyPasswordReset(token);
  }

  @Post('reset-password')
  @ApiOperation({ summary: 'Reset account password using a valid reset token (public)' })
  @ApiBody({ schema: { type: 'object', required: ['token', 'newPassword'], properties: {
    token: { type: 'string' },
    newPassword: { type: 'string', minLength: 10 },
  } } })
  @ApiOkResponse({ description: 'Password reset successfully.' })
  resetPassword(@Body() body: ResetPasswordInput) {
    return this.authService.resetPassword(body);
  }
}
