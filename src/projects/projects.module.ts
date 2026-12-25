import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth';
import { EmployeesModule } from '../employees';
import { ProjectsController } from './projects.controller';
import { ProjectsPublicApi } from './projects.public-api';
import { ProjectsService } from './projects.service';
import { ProjectMeeting, ProjectMeetingSchema } from './schemas/project-meeting.schema';
import { Project, ProjectSchema } from './schemas/project.schema';

@Module({
  imports: [
    AuthModule,
    EmployeesModule,
    MongooseModule.forFeature([
      { name: Project.name, schema: ProjectSchema },
      { name: ProjectMeeting.name, schema: ProjectMeetingSchema },
    ]),
  ],
  controllers: [ProjectsController],
  providers: [ProjectsService, ProjectsPublicApi],
  exports: [ProjectsService, ProjectsPublicApi],
})
export class ProjectsModule {}
