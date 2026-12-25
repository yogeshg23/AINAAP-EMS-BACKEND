import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth';
import { CompanySettingsModule } from '../company-settings';
import { EmployeesModule } from '../employees';
import { LeaveRequestsController } from './leave-requests.controller';
import { LeaveRequestsPublicApi } from './leave-requests.public-api';
import { LeaveRequestsService } from './leave-requests.service';
import { LeaveBalance, LeaveBalanceSchema } from './schemas/leave-balance.schema';
import { LeavePolicy, LeavePolicySchema } from './schemas/leave-policy.schema';
import { LeaveRequest, LeaveRequestSchema } from './schemas/leave-request.schema';

@Module({
  imports: [
    AuthModule,
    EmployeesModule,
    CompanySettingsModule,
    MongooseModule.forFeature([
      { name: LeaveRequest.name, schema: LeaveRequestSchema },
      { name: LeavePolicy.name, schema: LeavePolicySchema },
      { name: LeaveBalance.name, schema: LeaveBalanceSchema },
    ]),
  ],
  controllers: [LeaveRequestsController],
  providers: [LeaveRequestsService, LeaveRequestsPublicApi],
  exports: [LeaveRequestsService, LeaveRequestsPublicApi],
})
export class LeaveRequestsModule {}
