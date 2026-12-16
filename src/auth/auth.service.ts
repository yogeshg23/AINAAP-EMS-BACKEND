import {
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { compare, hash } from 'bcryptjs';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { isValidObjectId, Model } from 'mongoose';
import { Employee, type EmployeeDocument } from '../employees/schemas/employee.schema';
import { EmployeeInvitation } from './schemas/employee-invitation.schema';
import { PasswordReset } from './schemas/password-reset.schema';
import { CompanySettings } from '../company-settings/schemas/company-settings.schema';
import { EmployeeStatus, UserRole } from '../common/enums/hrms.enums';
import type { AuthenticatedRequestUser } from './auth.types';
import { assertPermission, hasPermission, Permission } from './permissions';
import { MailService } from '../mail/mail.service';

export interface SignupInput {
  employeeCode: string;
  name: string;
  email: string;
  password: string;
  phone?: string;
  departmentId?: string;
  designation?: string;
  joiningDate?: string;
}
export interface InviteEmployeeInput {
  email: string;
  employeeCode?: string;
  designation?: string;
  welcomeNote?: string;
  roles?: UserRole[];
}
export interface AcceptEmployeeInvitationInput {
  token: string;
  name: string;
  password: string;
  phone?: string;
}
export interface BootstrapInput { name: string; email: string; password: string }
export interface LoginInput { email: string; password: string }
export interface ChangePasswordInput { currentPassword: string; newPassword: string }
export interface ForgotPasswordInput { email: string }
export interface ResetPasswordInput { token: string; newPassword: string }
export interface AuthResponse {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  user: Record<string, unknown>;
}

@Injectable()
export class AuthService {
  constructor(
    @InjectModel(Employee.name) private readonly employeeModel: Model<Employee>,
    @InjectModel(EmployeeInvitation.name) private readonly invitationModel: Model<EmployeeInvitation>,
    @InjectModel(PasswordReset.name) private readonly passwordResetModel: Model<PasswordReset>,
    @InjectModel(CompanySettings.name) private readonly companySettingsModel: Model<CompanySettings>,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly mailService: MailService,
  ) {}

  async createEmployeeInvitation(
    input: InviteEmployeeInput,
    actor: AuthenticatedRequestUser,
  ): Promise<{
    id: string;
    email: string;
    invitationUrl: string;
    expiresAt: Date;
    emailSent: boolean;
    designation: string | null;
    employeeCode: string | null;
    roles: UserRole[];
  }> {
    assertPermission(actor, Permission.MANAGE_EMPLOYEES);
    if (actor.impersonatedBy) {
      throw new ForbiddenException('An impersonated session is read-only');
    }

    if (typeof input?.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
      throw new ConflictException('A valid employee email address is required');
    }

    const canAssignRoles =
      !actor.impersonatedBy &&
      actor.roles.includes(UserRole.SUPERADMIN) &&
      hasPermission(actor, Permission.MANAGE_ROLES);

    let assignedRoles: UserRole[] = [UserRole.EMPLOYEE];
    if (input.roles !== undefined) {
      if (!Array.isArray(input.roles) || input.roles.length === 0) {
        throw new ConflictException('Select at least one valid role');
      }
      if (input.roles.some((role) => !Object.values(UserRole).includes(role))) {
        throw new ConflictException('One or more selected roles are invalid');
      }
      const uniqueRoles = [...new Set(input.roles)];
      if (uniqueRoles.includes(UserRole.SUPERADMIN)) {
        throw new ForbiddenException('The superadmin role cannot be assigned on an invitation');
      }
      const hasElevatedRole = uniqueRoles.some((role) => role !== UserRole.EMPLOYEE);
      if (hasElevatedRole && !canAssignRoles) {
        throw new ForbiddenException(
          'Only a superadmin can assign elevated roles on an invitation. Admins can only invite employees.',
        );
      }
      assignedRoles = uniqueRoles;
    }

    const email = this.normalizeEmail(input.email);
    if (await this.employeeModel.exists({ email })) {
      throw new ConflictException('An employee account already exists for this email');
    }

    const employeeCode = input.employeeCode?.trim() || null;
    if (employeeCode) {
      if (employeeCode.length > 64) {
        throw new ConflictException('Employee code must be 64 characters or fewer');
      }
      if (await this.employeeModel.exists({ employeeCode })) {
        throw new ConflictException('An employee account already uses that employee code');
      }
    }

    const designation = input.designation?.trim().slice(0, 120) || null;
    const welcomeNote = input.welcomeNote?.trim().slice(0, 500) || null;

    const [inviter, settings] = await Promise.all([
      this.employeeModel.findOne({ uid: actor.uid }).select('name').lean().exec(),
      this.companySettingsModel.findOne({ key: 'default' }).select('companyName').lean().exec(),
    ]);
    const invitedByName = inviter?.name?.trim() || 'Your administrator';
    const companyName = settings?.companyName?.trim() || 'Ainaap Studio';

    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const now = new Date();
    const invitation = await this.invitationModel.create({
      email,
      tokenHash: createHash('sha256').update(token).digest('hex'),
      invitedBy: actor.uid,
      invitedByName,
      employeeCode,
      designation,
      roles: assignedRoles,
      welcomeNote,
      lastSentAt: now,
      expiresAt,
    });

    const frontendBaseUrl = this.config.get<string>('FRONTEND_BASE_URL', 'http://localhost:3000').replace(/\/$/, '');
    const invitationUrl = `${frontendBaseUrl}/invite/${encodeURIComponent(token)}`;
    try {
      await this.mailService.sendEmployeeInvitation({
        email,
        invitationUrl,
        expiresAt,
        companyName,
        invitedByName,
        designation,
        employeeCode,
        welcomeNote,
      });
    } catch (error) {
      await this.invitationModel.deleteOne({ _id: invitation._id }).exec();
      if (error instanceof ServiceUnavailableException) throw error;
      throw new ServiceUnavailableException('The invitation email could not be sent. Please try again later.');
    }

    await this.invitationModel.deleteMany({
      email,
      acceptedAt: null,
      _id: { $ne: invitation._id },
    }).exec();

    return {
      id: String(invitation._id),
      email,
      invitationUrl,
      expiresAt,
      emailSent: true,
      designation,
      employeeCode,
      roles: assignedRoles,
    };
  }

  async listEmployeeInvitations(actor: AuthenticatedRequestUser): Promise<{
    configured: boolean;
    sender: string | null;
    invitations: Array<{
      id: string;
      email: string;
      employeeCode: string | null;
      designation: string | null;
      roles: UserRole[];
      invitedByName: string | null;
      status: 'pending' | 'accepted' | 'expired';
      expiresAt: Date;
      acceptedAt: Date | null;
      lastSentAt: Date | null;
      createdAt: Date | null;
    }>;
  }> {
    assertPermission(actor, Permission.MANAGE_EMPLOYEES);
    const smtpStatus = this.mailService.getSmtpStatus();
    const now = new Date();
    const docs = await this.invitationModel
      .find()
      .sort({ createdAt: -1 })
      .limit(50)
      .lean()
      .exec();

    return {
      ...smtpStatus,
      invitations: docs.map((doc) => ({
        id: String(doc._id),
        email: doc.email,
        employeeCode: doc.employeeCode ?? null,
        designation: doc.designation ?? null,
        roles: doc.roles?.length ? doc.roles : [UserRole.EMPLOYEE],
        invitedByName: doc.invitedByName ?? null,
        status: doc.acceptedAt ? 'accepted' : doc.expiresAt <= now ? 'expired' : 'pending',
        expiresAt: doc.expiresAt,
        acceptedAt: doc.acceptedAt ?? null,
        lastSentAt: doc.lastSentAt ?? null,
        createdAt: doc.createdAt ?? null,
      })),
    };
  }

  async resendEmployeeInvitation(
    id: string,
    actor: AuthenticatedRequestUser,
  ): Promise<{
    id: string;
    email: string;
    invitationUrl: string;
    expiresAt: Date;
    emailSent: boolean;
  }> {
    assertPermission(actor, Permission.MANAGE_EMPLOYEES);
    if (actor.impersonatedBy) {
      throw new ForbiddenException('An impersonated session is read-only');
    }
    if (!isValidObjectId(id)) {
      throw new ConflictException('Invalid invitation id');
    }

    const invitation = await this.invitationModel.findById(id).exec();
    if (!invitation) {
      throw new NotFoundException('Invitation was not found');
    }
    const inviteRoles = invitation.roles?.length ? invitation.roles : [UserRole.EMPLOYEE];
    const hasElevatedRole = inviteRoles.some((role) => role !== UserRole.EMPLOYEE);
    const canAssignRoles =
      !actor.impersonatedBy &&
      actor.roles.includes(UserRole.SUPERADMIN) &&
      hasPermission(actor, Permission.MANAGE_ROLES);
    if (hasElevatedRole && !canAssignRoles) {
      throw new ForbiddenException('Only a superadmin can resend an invitation with elevated roles');
    }
    if (invitation.acceptedAt) {
      throw new ConflictException('This invitation has already been accepted');
    }
    if (await this.employeeModel.exists({ email: invitation.email })) {
      throw new ConflictException('An employee account already exists for this email');
    }

    const [inviter, settings] = await Promise.all([
      this.employeeModel.findOne({ uid: actor.uid }).select('name').lean().exec(),
      this.companySettingsModel.findOne({ key: 'default' }).select('companyName').lean().exec(),
    ]);
    const invitedByName = inviter?.name?.trim() || invitation.invitedByName || 'Your administrator';
    const companyName = settings?.companyName?.trim() || 'Ainaap Studio';

    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const now = new Date();
    const frontendBaseUrl = this.config.get<string>('FRONTEND_BASE_URL', 'http://localhost:3000').replace(/\/$/, '');
    const invitationUrl = `${frontendBaseUrl}/invite/${encodeURIComponent(token)}`;

    await this.mailService.sendEmployeeInvitation({
      email: invitation.email,
      invitationUrl,
      expiresAt,
      companyName,
      invitedByName,
      designation: invitation.designation ?? null,
      employeeCode: invitation.employeeCode ?? null,
      welcomeNote: invitation.welcomeNote ?? null,
    });

    invitation.tokenHash = createHash('sha256').update(token).digest('hex');
    invitation.expiresAt = expiresAt;
    invitation.lastSentAt = now;
    invitation.invitedByName = invitedByName;
    await invitation.save();

    return {
      id: String(invitation._id),
      email: invitation.email,
      invitationUrl,
      expiresAt,
      emailSent: true,
    };
  }

  async revokeEmployeeInvitation(
    id: string,
    actor: AuthenticatedRequestUser,
  ): Promise<{ success: true; id: string }> {
    assertPermission(actor, Permission.MANAGE_EMPLOYEES);
    if (actor.impersonatedBy) {
      throw new ForbiddenException('An impersonated session is read-only');
    }
    if (!isValidObjectId(id)) {
      throw new ConflictException('Invalid invitation id');
    }
    const deleted = await this.invitationModel.findOneAndDelete({ _id: id, acceptedAt: null }).exec();
    if (!deleted) {
      throw new NotFoundException('Pending invitation was not found');
    }
    return { success: true, id: String(deleted._id) };
  }

  async verifyEmployeeInvitation(token: string): Promise<
    | { valid: false; reason: 'invalid' | 'accepted' | 'expired' }
    | {
        valid: true;
        email: string;
        companyName: string;
        invitedByName: string;
        designation: string | null;
        employeeCode: string | null;
        roles: UserRole[];
        welcomeNote: string | null;
        expiresAt: Date;
      }
  > {
    if (typeof token !== 'string' || !token.trim()) {
      return { valid: false, reason: 'invalid' };
    }
    const tokenHash = createHash('sha256').update(token.trim()).digest('hex');
    const invitation = await this.invitationModel.findOne({ tokenHash }).lean().exec();
    if (!invitation) {
      return { valid: false, reason: 'invalid' };
    }
    if (invitation.acceptedAt) {
      return { valid: false, reason: 'accepted' };
    }
    if (invitation.expiresAt <= new Date()) {
      return { valid: false, reason: 'expired' };
    }

    const settings = await this.companySettingsModel
      .findOne({ key: 'default' })
      .select('companyName')
      .lean()
      .exec();

    return {
      valid: true,
      email: invitation.email,
      companyName: settings?.companyName?.trim() || 'Ainaap Studio',
      invitedByName: invitation.invitedByName?.trim() || 'Your administrator',
      designation: invitation.designation ?? null,
      employeeCode: invitation.employeeCode ?? null,
      roles: invitation.roles?.length ? invitation.roles : [UserRole.EMPLOYEE],
      welcomeNote: invitation.welcomeNote ?? null,
      expiresAt: invitation.expiresAt,
    };
  }

  async acceptEmployeeInvitation(input: AcceptEmployeeInvitationInput): Promise<AuthResponse> {
    if (typeof input?.name !== 'string' || !input.name.trim()) {
      throw new ConflictException('A full name is required');
    }
    this.validateCredentials('invitee@example.test', input.password);
    if (typeof input.token !== 'string' || !input.token) {
      throw new ForbiddenException('This employee invitation is invalid or has expired');
    }

    const emailHash = createHash('sha256').update(input.token).digest('hex');
    const acceptedAt = new Date();
    const invitation = await this.invitationModel.findOneAndUpdate(
      { tokenHash: emailHash, acceptedAt: null, expiresAt: { $gt: acceptedAt } },
      { $set: { acceptedAt } },
      { new: true },
    ).exec();
    if (!invitation) throw new ForbiddenException('This employee invitation is invalid or has expired');
    if (await this.employeeModel.exists({ email: invitation.email })) {
      throw new ConflictException('An employee account already exists for this email');
    }

    let employeeCode = invitation.employeeCode?.trim() || '';
    if (!employeeCode || (await this.employeeModel.exists({ employeeCode }))) {
      employeeCode = `EMP-${randomUUID().slice(0, 6).toUpperCase()}`;
    }

    const employee = await this.createEmployee({
      uid: randomUUID(),
      employeeCode,
      name: input.name.trim(),
      email: invitation.email,
      ...(input.phone?.trim() ? { phone: input.phone.trim() } : {}),
      ...(invitation.designation?.trim() ? { designation: invitation.designation.trim() } : {}),
      passwordHash: await hash(input.password, 12),
      roles: invitation.roles?.length ? [...new Set(invitation.roles)] : [UserRole.EMPLOYEE],
      status: EmployeeStatus.ACTIVE,
      joiningDate: new Date(),
    });
    return this.issueAuthResponse(employee);
  }

  async signup(input: SignupInput): Promise<AuthResponse> {
    this.validateProfile(input);
    const email = this.normalizeEmail(input.email);
    this.assertAuthorizedEmail(email);
    const employee = await this.createEmployee({
      uid: randomUUID(), employeeCode: input.employeeCode.trim(),
      name: input.name.trim(), email, passwordHash: await hash(input.password, 12),
      phone: input.phone?.trim(),
      departmentId: input.departmentId ? input.departmentId as never : null,
      ...(input.designation?.trim() ? { designation: input.designation.trim() } : {}),
      roles: [UserRole.EMPLOYEE],
      joiningDate: input.joiningDate ? new Date(input.joiningDate) : new Date(), status: EmployeeStatus.ACTIVE,
    });
    return this.issueAuthResponse(employee);
  }

  async bootstrapSuperadmin(input: BootstrapInput, suppliedKey?: string): Promise<AuthResponse> {
    this.assertBootstrapKey(suppliedKey);
    this.validateCredentials(input.email, input.password);
    if (!input.name?.trim()) throw new ConflictException('A full name is required');
    await this.employeeModel.init();
    if (await this.employeeModel.exists({ roles: UserRole.SUPERADMIN })) {
      throw new ForbiddenException('The initial superadmin has already been created');
    }
    const employee = await this.createEmployee({
      uid: randomUUID(), name: input.name.trim(), email: this.normalizeEmail(input.email),
      passwordHash: await hash(input.password, 12), roles: [UserRole.SUPERADMIN, UserRole.ADMIN],
      superadminSingleton: true, status: EmployeeStatus.ACTIVE, joiningDate: new Date(),
    });
    return this.issueAuthResponse(employee);
  }

  async login(input: LoginInput): Promise<AuthResponse> {
    this.validateCredentials(input.email, input.password);
    const employee = await this.employeeModel.findOne({ email: this.normalizeEmail(input.email) }).select('+passwordHash').exec();
    if (!employee || employee.status !== EmployeeStatus.ACTIVE || !(await compare(input.password, employee.passwordHash))) {
      throw new UnauthorizedException('Invalid email or password');
    }
    return this.issueAuthResponse(employee);
  }

  async forgotPassword(input: ForgotPasswordInput): Promise<{ message: string; emailSent: boolean }> {
    if (typeof input?.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
      throw new ConflictException('A valid work email address is required');
    }
    const email = this.normalizeEmail(input.email);
    const employee = await this.employeeModel.findOne({ email }).exec();
    if (!employee) {
      throw new NotFoundException('No workspace account was found for that email address.');
    }
    if (employee.status !== EmployeeStatus.ACTIVE) {
      throw new ForbiddenException(
        'This account is inactive. Ask an administrator to reactivate your account before resetting your password.',
      );
    }

    const settings = await this.companySettingsModel
      .findOne({ key: 'default' })
      .select('companyName')
      .lean()
      .exec();
    const companyName = settings?.companyName?.trim() || 'Ainaap Studio';

    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    const resetRecord = await this.passwordResetModel.create({
      email,
      tokenHash,
      expiresAt,
      usedAt: null,
    });

    const frontendBaseUrl = this.config
      .get<string>('FRONTEND_BASE_URL', 'http://localhost:3000')
      .replace(/\/$/, '');
    const resetUrl = `${frontendBaseUrl}/reset-password/${encodeURIComponent(token)}`;

    try {
      await this.mailService.sendPasswordReset({
        email,
        name: employee.name,
        resetUrl,
        expiresAt,
        companyName,
      });
    } catch (error) {
      await this.passwordResetModel.deleteOne({ _id: resetRecord._id }).exec();
      if (error instanceof ServiceUnavailableException) throw error;
      throw new ServiceUnavailableException('Unable to send password reset email. Please try again later.');
    }

    await this.passwordResetModel
      .deleteMany({ email, usedAt: null, _id: { $ne: resetRecord._id } })
      .exec();

    return {
      message: 'If an active account exists for that email, a password reset link has been sent.',
      emailSent: true,
    };
  }

  async verifyPasswordReset(token: string): Promise<
    | { valid: false; reason: 'invalid' | 'used' | 'expired' }
    | { valid: true; email: string; expiresAt: Date }
  > {
    if (typeof token !== 'string' || !token.trim()) {
      return { valid: false, reason: 'invalid' };
    }
    const tokenHash = createHash('sha256').update(token.trim()).digest('hex');
    const resetRecord = await this.passwordResetModel.findOne({ tokenHash }).lean().exec();
    if (!resetRecord) {
      return { valid: false, reason: 'invalid' };
    }
    if (resetRecord.usedAt) {
      return { valid: false, reason: 'used' };
    }
    if (resetRecord.expiresAt <= new Date()) {
      return { valid: false, reason: 'expired' };
    }
    return {
      valid: true,
      email: resetRecord.email,
      expiresAt: resetRecord.expiresAt,
    };
  }

  async resetPassword(input: ResetPasswordInput): Promise<{ message: string }> {
    if (typeof input?.token !== 'string' || !input.token.trim()) {
      throw new ForbiddenException('This password reset link is invalid or has expired');
    }
    if (typeof input.newPassword !== 'string' || input.newPassword.length < 10) {
      throw new ConflictException('New password must be at least 10 characters long');
    }

    const tokenHash = createHash('sha256').update(input.token.trim()).digest('hex');
    const usedAt = new Date();
    const resetRecord = await this.passwordResetModel
      .findOneAndUpdate(
        { tokenHash, usedAt: null, expiresAt: { $gt: usedAt } },
        { $set: { usedAt } },
        { new: true },
      )
      .exec();

    if (!resetRecord) {
      throw new ForbiddenException('This password reset link is invalid or has expired');
    }

    const employee = await this.employeeModel
      .findOne({ email: resetRecord.email, status: EmployeeStatus.ACTIVE })
      .select('+passwordHash')
      .exec();
    if (!employee) {
      throw new NotFoundException('Active account was not found for this email');
    }

    employee.passwordHash = await hash(input.newPassword, 12);
    await employee.save();
    return { message: 'Password reset successfully. You can now sign in with your new password.' };
  }

  async changePassword(
    actor: AuthenticatedRequestUser,
    input: ChangePasswordInput,
  ): Promise<{ message: string }> {
    if (actor.impersonatedBy) {
      throw new ForbiddenException('An impersonated session cannot change the account password');
    }
    if (typeof input?.currentPassword !== 'string' || !input.currentPassword) {
      throw new ConflictException('Current password is required');
    }
    if (typeof input.newPassword !== 'string' || input.newPassword.length < 10) {
      throw new ConflictException('New password must be at least 10 characters long');
    }
    if (input.newPassword === input.currentPassword) {
      throw new ConflictException('New password must be different from your current password');
    }
    const employee = await this.employeeModel.findOne({ uid: actor.uid }).select('+passwordHash').exec();
    if (!employee || employee.status !== EmployeeStatus.ACTIVE) {
      throw new UnauthorizedException('Active employee account was not found');
    }
    if (!(await compare(input.currentPassword, employee.passwordHash))) {
      throw new UnauthorizedException('Current password is incorrect');
    }
    employee.passwordHash = await hash(input.newPassword, 12);
    await employee.save();
    return { message: 'Password updated successfully' };
  }

  async updateRoles(uid: string, roles: UserRole[]): Promise<Record<string, unknown>> {
    if (!Array.isArray(roles) || roles.length === 0 || roles.some((role) => !Object.values(UserRole).includes(role))) {
      throw new ConflictException('At least one valid role is required');
    }
    if (roles.includes(UserRole.SUPERADMIN)) {
      throw new ForbiddenException('The superadmin role cannot be assigned or updated');
    }
    const employee = await this.employeeModel.findOne({ uid }).exec();
    if (!employee) throw new ConflictException('User was not found');
    if (employee.roles.includes(UserRole.SUPERADMIN)) {
      throw new ForbiddenException('The superadmin singleton account roles cannot be modified');
    }
    employee.roles = [...new Set(roles)];
    await employee.save();
    return this.publicUser(employee);
  }

  async updateRolesFromSuperadmin(
    actor: AuthenticatedRequestUser,
    uid: string,
    roles: UserRole[],
  ): Promise<Record<string, unknown>> {
    assertPermission(actor, Permission.MANAGE_ROLES);
    if (actor.impersonatedBy || !actor.roles.includes(UserRole.SUPERADMIN)) {
      throw new ForbiddenException('Only a superadmin can change account roles');
    }
    return this.updateRoles(uid, roles);
  }

  async impersonate(actor: AuthenticatedRequestUser, targetUid: string): Promise<AuthResponse> {
    assertPermission(actor, Permission.MANAGE_ADMINS);
    if (actor.impersonatedBy || !actor.roles.includes(UserRole.SUPERADMIN)) {
      throw new ForbiddenException('Only a superadmin can switch to an employee account');
    }
    const target = await this.employeeModel.findOne({ uid: targetUid }).exec();
    if (!target || target.status !== EmployeeStatus.ACTIVE || !target.roles.includes(UserRole.EMPLOYEE)) {
      throw new ConflictException('An active employee account was not found');
    }
    const expiresIn = 15 * 60;
    const accessToken = await this.jwtService.signAsync(
      { sub: target.uid, roles: [UserRole.EMPLOYEE], impersonatedBy: actor.uid }, { expiresIn },
    );
    return { accessToken, tokenType: 'Bearer', expiresIn, user: { ...this.publicUser(target), impersonatedBy: actor.uid } };
  }

  async getEmployeeProfile(uid: string): Promise<Record<string, unknown>> {
    const employee = await this.employeeModel.findOne({ uid }).exec();
    if (!employee) throw new ConflictException('Employee record was not found');
    return this.publicUser(employee);
  }

  async listEmployees(): Promise<Record<string, unknown>[]> {
    const employees = await this.employeeModel
      .find({ status: EmployeeStatus.ACTIVE, roles: UserRole.EMPLOYEE })
      .sort({ name: 1 })
      .exec();
    return employees.map((employee) => this.publicUser(employee));
  }

  private async createEmployee(data: Partial<Employee>): Promise<EmployeeDocument> {
    try { return await this.employeeModel.create(data); }
    catch (error) {
      if ((error as { code?: number }).code === 11000) throw new ConflictException('An account already exists for this email or employee code');
      throw error;
    }
  }

  private async issueAuthResponse(employee: EmployeeDocument): Promise<AuthResponse> {
    const expiresIn = 60 * 60;
    const accessToken = await this.jwtService.signAsync({ sub: employee.uid, roles: employee.roles }, { expiresIn });
    return { accessToken, tokenType: 'Bearer', expiresIn, user: this.publicUser(employee) };
  }

  private publicUser(employee: Employee): Record<string, unknown> {
    return {
      uid: employee.uid, employeeCode: employee.employeeCode, name: employee.name,
      email: employee.email, phone: employee.phone, departmentId: employee.departmentId,
      photoUrl: employee.photoUrl,
      shiftId: employee.shiftId ?? null,
      designation: employee.designation, roles: employee.roles,
      joiningDate: employee.joiningDate, status: employee.status,
    };
  }

  private assertAuthorizedEmail(email: string): void {
    const allowlist = this.config.get<string>('AUTHORIZED_EMAILS', '').split(',').map((value) => value.trim().toLowerCase()).filter(Boolean);
    if (!allowlist.length) throw new InternalServerErrorException('Employee signup is disabled until AUTHORIZED_EMAILS is configured');
    if (!allowlist.includes(email)) throw new ForbiddenException('This email is not authorized to sign up');
  }

  private assertBootstrapKey(supplied?: string): void {
    const expectedKey = this.config.get<string>('SUPERADMIN_BOOTSTRAP_KEY');
    if (!expectedKey || !supplied) throw new ForbiddenException('Superadmin bootstrap is not enabled');
    const expected = Buffer.from(expectedKey);
    const candidate = Buffer.from(supplied);
    if (expected.length !== candidate.length || !timingSafeEqual(expected, candidate)) throw new ForbiddenException('Invalid bootstrap key');
  }

  private validateProfile(input: SignupInput): void {
    this.validateCredentials(input.email, input.password);
    if (!input.name?.trim() || !input.employeeCode?.trim()) {
      throw new ConflictException('Name and employee code are required');
    }
    if (input.departmentId && !isValidObjectId(input.departmentId)) throw new ConflictException('departmentId must be a valid MongoDB ObjectId');
    if (input.joiningDate && Number.isNaN(new Date(input.joiningDate).getTime())) throw new ConflictException('joiningDate must be a valid date');
  }

  private validateCredentials(email: string, password: string): void {
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) throw new ConflictException('A valid email address is required');
    if (typeof password !== 'string' || password.length < 10) throw new ConflictException('Password must be at least 10 characters long');
  }

  private normalizeEmail(email: string): string { return email.trim().toLowerCase(); }
}
