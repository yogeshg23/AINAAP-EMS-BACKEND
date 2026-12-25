import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth';
import { EmployeesController } from './employees.controller';
import { EmployeesPublicApi } from './employees.public-api';
import { EmployeesService } from './employees.service';
import { Employee, EmployeeSchema } from './schemas/employee.schema';

@Module({
  imports: [
    AuthModule,
    MongooseModule.forFeature([{ name: Employee.name, schema: EmployeeSchema }]),
  ],
  controllers: [EmployeesController],
  providers: [EmployeesService, EmployeesPublicApi],
  exports: [EmployeesService, EmployeesPublicApi],
})
export class EmployeesModule {}
