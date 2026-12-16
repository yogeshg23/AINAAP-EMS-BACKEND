import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { setServers } from 'node:dns';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { HrmsModelsModule } from './database/hrms-models.module';
import { EmployeesModule } from './employees/employees.module';
import { LeaveRequestsModule } from './leave-requests/leave-requests.module';
import { AttendanceModule } from './attendance/attendance.module';
import { ShiftsModule } from './shifts/shifts.module';
import { ReportsModule } from './reports/reports.module';
import { CompanySettingsModule } from './company-settings/company-settings.module';
import { ProjectsModule } from './projects/projects.module';
import { RemoteConfigModule } from './remote-config/remote-config.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const dnsServers = config
          .get<string>('MONGODB_DNS_SERVERS', '')
          .split(',')
          .map((server) => server.trim())
          .filter(Boolean);
        if (dnsServers.length) setServers(dnsServers);

        return {
          uri: config.getOrThrow<string>('MONGODB_URI'),
          dbName: config.get<string>('MONGODB_DATABASE') ?? 'hrms',
          serverSelectionTimeoutMS: 15000,
        };
      },
    }),
    HrmsModelsModule,
    AuthModule,
    EmployeesModule,
    LeaveRequestsModule,
    AttendanceModule,
    ShiftsModule,
    ReportsModule,
    CompanySettingsModule,
    ProjectsModule,
    RemoteConfigModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
