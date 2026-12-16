import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Attendance, AttendanceSchema } from '../attendance/schemas/attendance.schema';
import { AttendanceCorrection, AttendanceCorrectionSchema } from '../attendance-corrections/schemas/attendance-correction.schema';
import { CompanySettings, CompanySettingsSchema } from '../company-settings/schemas/company-settings.schema';
import { Employee, EmployeeSchema } from '../employees/schemas/employee.schema';
import { EmployeeInvitation, EmployeeInvitationSchema } from '../auth/schemas/employee-invitation.schema';
import { PasswordReset, PasswordResetSchema } from '../auth/schemas/password-reset.schema';
import { LeaveBalance, LeaveBalanceSchema } from '../leave-requests/schemas/leave-balance.schema';
import { LeavePolicy, LeavePolicySchema } from '../leave-requests/schemas/leave-policy.schema';
import { LeaveRequest, LeaveRequestSchema } from '../leave-requests/schemas/leave-request.schema';
import { Project, ProjectSchema } from '../projects/schemas/project.schema';
import { ProjectMeeting, ProjectMeetingSchema } from '../projects/schemas/project-meeting.schema';
import { ProjectTimeline, ProjectTimelineSchema } from '../reports/schemas/project-timeline.schema';
import {
  RemoteConfigParameter,
  RemoteConfigParameterSchema,
  RemoteConfigVersion,
  RemoteConfigVersionSchema,
} from '../remote-config/schemas/remote-config.schema';
import { Shift, ShiftSchema } from '../shifts/schemas/shift.schema';

@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Employee.name, schema: EmployeeSchema },
      { name: EmployeeInvitation.name, schema: EmployeeInvitationSchema },
      { name: PasswordReset.name, schema: PasswordResetSchema },
      { name: Attendance.name, schema: AttendanceSchema },
      { name: Shift.name, schema: ShiftSchema },
      { name: CompanySettings.name, schema: CompanySettingsSchema },
      { name: AttendanceCorrection.name, schema: AttendanceCorrectionSchema },
      { name: LeaveRequest.name, schema: LeaveRequestSchema },
      { name: LeavePolicy.name, schema: LeavePolicySchema },
      { name: LeaveBalance.name, schema: LeaveBalanceSchema },
      { name: ProjectTimeline.name, schema: ProjectTimelineSchema },
      { name: Project.name, schema: ProjectSchema },
      { name: ProjectMeeting.name, schema: ProjectMeetingSchema },
      { name: RemoteConfigParameter.name, schema: RemoteConfigParameterSchema },
      { name: RemoteConfigVersion.name, schema: RemoteConfigVersionSchema },
    ]),
  ],
  exports: [MongooseModule],
})
export class HrmsModelsModule {}
