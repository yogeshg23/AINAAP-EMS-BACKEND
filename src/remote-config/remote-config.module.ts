import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RemoteConfigController } from './remote-config.controller';
import { RemoteConfigService } from './remote-config.service';

@Module({
  imports: [AuthModule],
  controllers: [RemoteConfigController],
  providers: [RemoteConfigService, JwtAuthGuard],
  exports: [RemoteConfigService],
})
export class RemoteConfigModule {}
