import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth';
import { EmployeesModule } from '../employees';
import { RemoteConfigController } from './remote-config.controller';
import { RemoteConfigService } from './remote-config.service';
import {
  RemoteConfigParameter,
  RemoteConfigParameterSchema,
  RemoteConfigVersion,
  RemoteConfigVersionSchema,
} from './schemas/remote-config.schema';

@Module({
  imports: [
    AuthModule,
    EmployeesModule,
    MongooseModule.forFeature([
      { name: RemoteConfigParameter.name, schema: RemoteConfigParameterSchema },
      { name: RemoteConfigVersion.name, schema: RemoteConfigVersionSchema },
    ]),
  ],
  controllers: [RemoteConfigController],
  providers: [RemoteConfigService],
  exports: [RemoteConfigService],
})
export class RemoteConfigModule {}
