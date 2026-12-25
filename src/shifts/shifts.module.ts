import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth';
import { EmployeesModule } from '../employees';
import { Shift, ShiftSchema } from './schemas/shift.schema';
import { ShiftsController } from './shifts.controller';
import { ShiftsPublicApi } from './shifts.public-api';
import { ShiftsService } from './shifts.service';

@Module({
  imports: [
    AuthModule,
    EmployeesModule,
    MongooseModule.forFeature([{ name: Shift.name, schema: ShiftSchema }]),
  ],
  controllers: [ShiftsController],
  providers: [ShiftsService, ShiftsPublicApi],
  exports: [ShiftsService, ShiftsPublicApi],
})
export class ShiftsModule {}
