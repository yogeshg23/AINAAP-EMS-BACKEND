import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth';
import { EmployeesModule } from '../employees';
import { CompanySettingsController } from './company-settings.controller';
import { CompanySettingsPublicApi } from './company-settings.public-api';
import { CompanySettingsService } from './company-settings.service';
import { CompanySettings, CompanySettingsSchema } from './schemas/company-settings.schema';

@Module({
  imports: [
    AuthModule,
    EmployeesModule,
    MongooseModule.forFeature([{ name: CompanySettings.name, schema: CompanySettingsSchema }]),
  ],
  controllers: [CompanySettingsController],
  providers: [CompanySettingsService, CompanySettingsPublicApi],
  exports: [CompanySettingsService, CompanySettingsPublicApi],
})
export class CompanySettingsModule {}
