import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth';
import { EmployeesModule } from '../employees';
import { AttendanceModule } from '../attendance';
import { LeaveRequestsModule } from '../leave-requests';
import { ProjectsModule } from '../projects';
import { ShiftsModule } from '../shifts';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { ProjectTimeline, ProjectTimelineSchema } from './schemas/project-timeline.schema';

@Module({
  imports: [
    AuthModule,
    EmployeesModule,
    AttendanceModule,
    LeaveRequestsModule,
    ShiftsModule,
    ProjectsModule,
    MongooseModule.forFeature([{ name: ProjectTimeline.name, schema: ProjectTimelineSchema }]),
  ],
  controllers: [ReportsController],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}
