import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { compile, type TemplateDelegate } from 'handlebars';
import * as nodemailer from 'nodemailer';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

interface EmployeeInvitationEmail {
  email: string;
  invitationUrl: string;
  expiresAt: Date;
  companyName?: string;
  invitedByName?: string;
  designation?: string | null;
  employeeCode?: string | null;
  welcomeNote?: string | null;
}

interface InvitationTemplateContext {
  email: string;
  invitationUrl: string;
  expiryText: string;
  companyName: string;
  invitedByName: string;
  designation: string;
  employeeCode: string;
  welcomeNote: string;
}

interface PasswordResetEmail {
  email: string;
  name: string;
  resetUrl: string;
  expiresAt: Date;
  companyName?: string;
}

interface PasswordResetTemplateContext {
  email: string;
  name: string;
  resetUrl: string;
  expiryText: string;
  companyName: string;
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private invitationTemplate?: TemplateDelegate<InvitationTemplateContext>;
  private passwordResetTemplate?: TemplateDelegate<PasswordResetTemplateContext>;

  constructor(private readonly config: ConfigService) {}

  getSmtpStatus(): { configured: boolean; sender: string | null } {
    const resolved = this.resolveTransportConfig();
    if (!resolved) {
      return { configured: false, sender: null };
    }
    return { configured: true, sender: resolved.from };
  }

  async sendEmployeeInvitation({
    email,
    invitationUrl,
    expiresAt,
    companyName = 'Ainaap',
    invitedByName = 'Your team',
    designation = null,
    employeeCode = null,
    welcomeNote = null,
  }: EmployeeInvitationEmail): Promise<void> {
    const smtpConfig = this.resolveTransportConfig();
    if (!smtpConfig) {
      throw new ServiceUnavailableException(
        'Email delivery is not configured. Set the SMTP environment variables.',
      );
    }

    const transporter = nodemailer.createTransport({
      ...(smtpConfig.service
        ? { service: smtpConfig.service }
        : { host: smtpConfig.host, port: smtpConfig.port, secure: smtpConfig.secure }),
      auth: { user: smtpConfig.user, pass: smtpConfig.pass },
    });

    const expiryText = expiresAt.toLocaleString('en', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'UTC',
    });

    const templateContext: InvitationTemplateContext = {
      email,
      invitationUrl,
      expiryText,
      companyName: companyName.trim() || 'Ainaap',
      invitedByName: invitedByName.trim() || 'Your team',
      designation: designation?.trim() ?? '',
      employeeCode: employeeCode?.trim() ?? '',
      welcomeNote: welcomeNote?.trim() ?? '',
    };

    let html: string;
    try {
      html = await this.renderInvitation(templateContext);
    } catch (error) {
      this.logger.error(
        'Could not render the employee invitation template',
        error instanceof Error ? error.stack : undefined,
      );
      throw new ServiceUnavailableException(
        'The invitation email template could not be loaded. Check the backend build assets.',
      );
    }

    try {
      const info = await transporter.sendMail({
        from: smtpConfig.from,
        to: email,
        subject: `You’re invited to join ${templateContext.companyName} on Ainaap`,
        text: [
          `Welcome to ${templateContext.companyName}!`,
          `${templateContext.invitedByName} invited you to join the company workspace as ${email}${templateContext.designation ? ` (${templateContext.designation})` : ''}.`,
          ...(templateContext.welcomeNote ? [`Note: "${templateContext.welcomeNote}"`] : []),
          `Accept invitation: ${invitationUrl}`,
          `This one-time invitation expires on ${expiryText} UTC.`,
          'If you were not expecting this invitation, you can ignore this email.',
        ].join('\n\n'),
        html,
      });
      if (info.rejected?.length && !info.accepted?.length) {
        throw new ServiceUnavailableException('SMTP server rejected the recipient email address.');
      }
      this.logger.log(`Invitation email queued for ${email} (messageId=${info.messageId})`);
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      const mailError = error as {
        code?: string;
        command?: string;
        responseCode?: number;
        response?: string;
      };
      this.logger.error(
        `SMTP invitation delivery failed: ${JSON.stringify({
          code: mailError.code,
          command: mailError.command,
          responseCode: mailError.responseCode,
          response: mailError.response,
        })}`,
      );
      throw new ServiceUnavailableException(
        'SMTP delivery failed. Verify your Nodemailer SMTP credentials and host settings in backend .env.',
      );
    }
  }

  async sendPasswordReset({
    email,
    name,
    resetUrl,
    expiresAt,
    companyName = 'Ainaap',
  }: PasswordResetEmail): Promise<void> {
    const smtpConfig = this.resolveTransportConfig();
    if (!smtpConfig) {
      throw new ServiceUnavailableException(
        'Email delivery is not configured. Set the SMTP environment variables.',
      );
    }

    const transporter = nodemailer.createTransport({
      ...(smtpConfig.service
        ? { service: smtpConfig.service }
        : { host: smtpConfig.host, port: smtpConfig.port, secure: smtpConfig.secure }),
      auth: { user: smtpConfig.user, pass: smtpConfig.pass },
    });

    const expiryText = expiresAt.toLocaleString('en', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'UTC',
    });

    const templateContext: PasswordResetTemplateContext = {
      email,
      name: name.trim() || 'Team member',
      resetUrl,
      expiryText,
      companyName: companyName.trim() || 'Ainaap',
    };

    let html: string;
    try {
      html = await this.renderPasswordReset(templateContext);
    } catch (error) {
      this.logger.error(
        'Could not render the password reset template',
        error instanceof Error ? error.stack : undefined,
      );
      throw new ServiceUnavailableException(
        'The password reset email template could not be loaded. Check the backend build assets.',
      );
    }

    try {
      const info = await transporter.sendMail({
        from: smtpConfig.from,
        to: email,
        subject: `Reset your ${templateContext.companyName} password`,
        text: [
          `Hi ${templateContext.name},`,
          `We received a request to reset the password for your ${templateContext.companyName} account (${email}).`,
          `Reset your password: ${resetUrl}`,
          `This link expires on ${expiryText} UTC (in 30 minutes).`,
          'If you did not request this, you can safely ignore this email.',
        ].join('\n\n'),
        html,
      });
      if (info.rejected?.length && !info.accepted?.length) {
        throw new ServiceUnavailableException('SMTP server rejected the recipient email address.');
      }
      this.logger.log(`Password reset email queued for ${email} (messageId=${info.messageId})`);
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      const mailError = error as {
        code?: string;
        command?: string;
        responseCode?: number;
        response?: string;
      };
      this.logger.error(
        `SMTP password reset delivery failed: ${JSON.stringify({
          code: mailError.code,
          command: mailError.command,
          responseCode: mailError.responseCode,
          response: mailError.response,
        })}`,
      );
      throw new ServiceUnavailableException(
        'SMTP delivery failed. Verify your Nodemailer SMTP credentials and host settings in backend .env.',
      );
    }
  }

  private resolveTransportConfig(): {
    service?: string;
    host?: string;
    port: number;
    secure: boolean;
    user: string;
    pass: string;
    from: string;
  } | null {
    const service = this.config.get<string>('SMTP_SERVICE')?.trim();
    const host = this.config.get<string>('SMTP_HOST')?.trim();
    const port = Number(this.config.get<string>('SMTP_PORT', '587'));
    const secureRaw = this.config.get<string>('SMTP_SECURE');
    const secure =
      secureRaw !== undefined
        ? secureRaw.trim().toLowerCase() === 'true'
        : port === 465;
    const user = this.config.get<string>('SMTP_USER')?.trim();
    // Google displays App Passwords in groups; whitespace is not part of the credential.
    const pass = this.config.get<string>('SMTP_PASS')?.replace(/\s+/g, '');
    const from = this.config.get<string>('MAIL_FROM')?.trim() || user;

    if (
      (!service && (!host || !Number.isInteger(port) || port < 1)) ||
      !from ||
      !user ||
      !pass
    ) {
      return null;
    }

    return {
      ...(service ? { service } : {}),
      ...(host ? { host } : {}),
      port,
      secure,
      user,
      pass,
      from,
    };
  }

  private async renderInvitation(context: InvitationTemplateContext): Promise<string> {
    if (!this.invitationTemplate) {
      const templatePath = join(__dirname, 'templates', 'employee-invitation.hbs');
      const source = await readFile(templatePath, 'utf8');
      this.invitationTemplate = compile(source, { strict: true });
    }
    return this.invitationTemplate(context);
  }

  private async renderPasswordReset(context: PasswordResetTemplateContext): Promise<string> {
    if (!this.passwordResetTemplate) {
      const templatePath = join(__dirname, 'templates', 'password-reset.hbs');
      const source = await readFile(templatePath, 'utf8');
      this.passwordResetTemplate = compile(source, { strict: true });
    }
    return this.passwordResetTemplate(context);
  }
}
