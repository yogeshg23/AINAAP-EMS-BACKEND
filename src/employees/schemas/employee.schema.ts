import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { EmployeeStatus, UserRole } from '../../common/enums/hrms.enums';

export { UserRole } from '../../common/enums/hrms.enums';
export type EmployeeDocument = HydratedDocument<Employee>;

@Schema({ timestamps: true, collection: 'employees' })
export class Employee {
  @Prop({ required: true, unique: true, index: true })
  uid: string;

  @Prop({ unique: true, sparse: true, select: false })
  superadminSingleton?: boolean;

  @Prop({ unique: true, sparse: true, trim: true })
  employeeCode?: string;

  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ required: true, unique: true, lowercase: true, trim: true, index: true })
  email: string;

  @Prop({ select: false, required: true })
  passwordHash: string;

  @Prop({ trim: true })
  phone?: string;

  @Prop({ type: Types.ObjectId, ref: 'Department', default: null })
  departmentId?: Types.ObjectId | null;

  @Prop({ trim: true })
  designation?: string;

  @Prop({ type: [String], enum: Object.values(UserRole), default: [UserRole.EMPLOYEE] })
  roles: UserRole[];

  @Prop({ default: Date.now })
  joiningDate: Date;

  @Prop({ type: String, enum: Object.values(EmployeeStatus), default: EmployeeStatus.ACTIVE })
  status: EmployeeStatus;

  @Prop({ trim: true, default: null })
  photoUrl?: string | null;

  @Prop({ type: Types.ObjectId, ref: 'Shift', default: null, index: true })
  shiftId?: Types.ObjectId | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const EmployeeSchema = SchemaFactory.createForClass(Employee);
