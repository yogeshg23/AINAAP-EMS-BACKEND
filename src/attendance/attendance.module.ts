import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AttendanceCorrection, AttendanceCorrectionSchema } from '../attendance-corrections/schemas/attendance-correction.schema';
import { AuthModule } from '../auth';
import { CompanySettingsModule } from '../company-settings';
import { EmployeesModule } from '../employees';
import { LeaveRequestsModule } from '../leave-requests';
import { ShiftsModule } from '../shifts';
import { AttendanceController } from './attendance.controller';
import { AttendancePublicApi } from './attendance.public-api';
import { AttendanceService } from './attendance.service';
import { Attendance, AttendanceSchema } from './schemas/attendance.schema';

@Module({
  imports: [
    AuthModule,
    EmployeesModule,
    ShiftsModule,
    CompanySettingsModule,
    LeaveRequestsModule,
    MongooseModule.forFeature([
      { name: Attendance.name, schema: AttendanceSchema },
      { name: AttendanceCorrection.name, schema: AttendanceCorrectionSchema },
    ]),
  ],
  controllers: [AttendanceController],
  providers: [AttendanceService, AttendancePublicApi],
  exports: [AttendanceService, AttendancePublicApi],
})
export class AttendanceModule {}
