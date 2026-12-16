import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { EmployeeStatus, UserRole } from '../common/enums/hrms.enums';
import { EmployeesService, type OnboardEmployeeInput } from './employees.service';
import { JwtAuthGuard, type AuthenticatedRequest } from '../auth/jwt-auth.guard';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { mkdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { UpdateEmployeeDesignationInput } from './employees.types';
import { BadRequestException } from '@nestjs/common';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermission } from '../auth/permissions.decorator';
import { Permission } from '../auth/permissions';

const profilePhotoDirectory = join(process.cwd(), 'uploads', 'profile-photos');
mkdirSync(profilePhotoDirectory, { recursive: true });

const profilePhotoStorage = diskStorage({
  destination: profilePhotoDirectory,
  filename: (_request, file, callback) => {
    const extension = extname(file.originalname).toLowerCase();
    callback(null, `${randomUUID()}${extension}`);
  },
});

@Controller('employees')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiTags('Employees')
@ApiBearerAuth('access-token')
export class EmployeesController {
  constructor(private readonly employeesService: EmployeesService) {}

  @Post()
  @ApiOperation({ summary: 'Onboard an employee (admin)' })
  @ApiBody({ schema: { type: 'object', required: ['employeeCode', 'name', 'email', 'password'], properties: {
    employeeCode: { type: 'string', example: 'EMP-001' },
    name: { type: 'string', example: 'Ram Sharma' },
    email: { type: 'string', format: 'email', example: 'ram@company.com' },
    password: { type: 'string', minLength: 10 },
    phone: { type: 'string' },
    departmentId: { type: 'string' },
    designation: { type: 'string', example: 'Frontend Developer', nullable: true },
    joiningDate: { type: 'string', format: 'date-time' },
  } } })
  @ApiCreatedResponse({ description: 'Employee profile created.' })
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission(Permission.MANAGE_EMPLOYEES)
  onboard(@Body() body: OnboardEmployeeInput, @Req() request: AuthenticatedRequest) {
    return this.employeesService.onboardByAdmin(body, request.user);
  }

  @Get()
  @ApiOperation({ summary: 'List employees (admin)' })
  @ApiOkResponse({ description: 'Employee profiles.' })
  @UseGuards(PermissionsGuard)
  @RequirePermission(Permission.MANAGE_EMPLOYEES)
  list(@Req() request: AuthenticatedRequest) {
    return this.employeesService.list(request.user);
  }

  @Get(':uid')
  @ApiOperation({ summary: 'Read own profile or another profile as admin' })
  @ApiParam({ name: 'uid', example: '3dc9457f-61a4-4a2d-b0a2-65a52a7138e1' })
  @ApiOkResponse({ description: 'Employee profile.' })
  get(@Param('uid') uid: string, @Req() request: AuthenticatedRequest) {
    return this.employeesService.getByUid(uid, request.user);
  }

  @Patch(':uid')
  @ApiOperation({ summary: 'Update own profile or edit another employee as admin' })
  @ApiParam({ name: 'uid' })
  @ApiBody({ schema: { type: 'object', properties: {
    name: { type: 'string' }, phone: { type: 'string' }, photoUrl: { type: 'string', nullable: true }, departmentId: { type: 'string', nullable: true },
    designation: { type: 'string' }, joiningDate: { type: 'string', format: 'date-time' },
    status: { type: 'string', enum: Object.values(EmployeeStatus) },
  } } })
  @ApiOkResponse({ description: 'Updated employee profile.' })
  update(
    @Param('uid') uid: string,
    @Body() body: Record<string, unknown>,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.employeesService.updateProfile(uid, body, request.user);
  }

  @Delete(':uid')
  @ApiOperation({ summary: 'Deactivate an employee (admin; soft delete)' })
  @ApiParam({ name: 'uid' })
  @ApiOkResponse({ description: 'Employee account deactivated.' })
  @UseGuards(PermissionsGuard)
  @RequirePermission(Permission.MANAGE_EMPLOYEES)
  deactivate(@Param('uid') uid: string, @Req() request: AuthenticatedRequest) {
    return this.employeesService.deactivate(uid, request.user);
  }

  @Put(':uid/roles')
  @ApiOperation({ summary: 'Set account roles (superadmin only)' })
  @ApiParam({ name: 'uid' })
  @ApiBody({ schema: { type: 'object', required: ['roles'], properties: {
    roles: { type: 'array', items: { type: 'string', enum: [UserRole.ADMIN, UserRole.EMPLOYEE] }, example: [UserRole.ADMIN, UserRole.EMPLOYEE] },
  } } })
  @ApiOkResponse({ description: 'Updated employee roles.' })
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission(Permission.MANAGE_ROLES)
  updateRoles(
    @Param('uid') uid: string,
    @Body('roles') roles: UserRole[],
    @Req() request: AuthenticatedRequest,
  ) {
    return this.employeesService.updateRoles(uid, roles, request.user);
  }

  @Patch(':uid/profile-photo')
  @UseInterceptors(FileInterceptor('photo', {
    storage: profilePhotoStorage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (_request, file, callback) => {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
        callback(new BadRequestException('Only JPG, PNG, and WebP images are allowed'), false);
        return;
      }
      callback(null, true);
    },
  }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload or replace the authenticated employee profile photo' })
  @ApiParam({ name: 'uid' })
  @ApiBody({ schema: { type: 'object', properties: {
    photo: { type: 'string', format: 'binary', nullable: true },
  } } })
  @ApiOkResponse({ description: 'Updated employee profile.' })
  updateProfilePhoto(
    @Param('uid') uid: string,
    @Req() request: AuthenticatedRequest,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (file) {
      return this.employeesService.updateProfilePhoto(uid, file, request.user);
    }
    return this.employeesService.updateProfilePhoto(uid, undefined, request.user);
  }

  @Patch(':uid/designation')
  @UseGuards(PermissionsGuard)
  @RequirePermission(Permission.MANAGE_EMPLOYEES)
  @ApiOperation({ summary: 'Update an employee designation (admin or superadmin)' })
  @ApiParam({ name: 'uid' })
  @ApiBody({ schema: { type: 'object', properties: {
    designation: { type: 'string', example: 'Senior Frontend Developer', nullable: true },
  } } })
  @ApiOkResponse({ description: 'Updated employee profile.' })
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission(Permission.MANAGE_EMPLOYEES)
  updateDesignation(
    @Param('uid') uid: string,
    @Body() body: UpdateEmployeeDesignationInput,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.employeesService.updateDesignation(uid, body, request.user);
  }
}
