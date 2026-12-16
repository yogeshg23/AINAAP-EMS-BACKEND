import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { LeaveRequestsController } from './leave-requests.controller';
import { LeaveRequestsService } from './leave-requests.service';

@Module({
  imports: [AuthModule],
  controllers: [LeaveRequestsController],
  providers: [LeaveRequestsService, JwtAuthGuard],
  exports: [LeaveRequestsService],
})
export class LeaveRequestsModule {}
