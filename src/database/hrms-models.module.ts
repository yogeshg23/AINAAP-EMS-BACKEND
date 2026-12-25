import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Attendance, AttendanceSchema } from '../attendance/schemas/attendance.schema';
import { AttendanceCorrection, AttendanceCorrectionSchema } from '../attendance-corrections/schemas/attendance-correction.schema';
import { CompanySettings, CompanySettingsSchema } from '../company-settings/schemas/company-settings.schema';
import { Employee, EmployeeSchema } from '../employees/schemas/employee.schema';
import { LeaveBalance, LeaveBalanceSchema } from '../leave-requests/schemas/leave-balance.schema';
import { LeavePolicy, LeavePolicySchema } from '../leave-requests/schemas/leave-policy.schema';
import { LeaveRequest, LeaveRequestSchema } from '../leave-requests/schemas/leave-request.schema';
import { Project, ProjectSchema } from '../projects/schemas/project.schema';
import { Shift, ShiftSchema } from '../shifts/schemas/shift.schema';

/**
 * Temporary bridge strictly for legacy read-only queries in `reports` and
 * `auth` credential/company-name lookups. All other vertical slices own and
 * register their own schemas directly and communicate via explicit Public APIs.
 */
@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Employee.name, schema: EmployeeSchema },
      { name: CompanySettings.name, schema: CompanySettingsSchema },
      { name: Attendance.name, schema: AttendanceSchema },
      { name: AttendanceCorrection.name, schema: AttendanceCorrectionSchema },
      { name: LeaveRequest.name, schema: LeaveRequestSchema },
      { name: LeavePolicy.name, schema: LeavePolicySchema },
      { name: LeaveBalance.name, schema: LeaveBalanceSchema },
      { name: Project.name, schema: ProjectSchema },
      { name: Shift.name, schema: ShiftSchema },
    ]),
  ],
  exports: [MongooseModule],
})
export class HrmsModelsModule {}
