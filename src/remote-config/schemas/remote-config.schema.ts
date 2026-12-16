import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import {
  RemoteConfigGroup,
  RemoteConfigValueType,
  UserRole,
} from '../../common/enums/hrms.enums';

export {
  RemoteConfigGroup,
  RemoteConfigKey,
  RemoteConfigValueType,
} from '../../common/enums/hrms.enums';

export interface RemoteConfigCondition {
  role: UserRole;
  value: unknown;
}

export type RemoteConfigParameterDocument = HydratedDocument<RemoteConfigParameter>;

@Schema({ timestamps: true, collection: 'remote_config_parameters' })
export class RemoteConfigParameter {
  @Prop({ required: true, unique: true, trim: true, lowercase: true, maxlength: 80 })
  key: string;

  @Prop({
    type: String,
    required: true,
    enum: Object.values(RemoteConfigValueType),
    default: RemoteConfigValueType.BOOLEAN,
  })
  valueType: RemoteConfigValueType;

  @Prop({ type: MongooseSchema.Types.Mixed, required: true })
  defaultValue: unknown;

  @Prop({
    type: [
      {
        role: { type: String, enum: Object.values(UserRole), required: true },
        value: { type: MongooseSchema.Types.Mixed, required: true },
      },
    ],
    default: [],
  })
  conditions: RemoteConfigCondition[];

  @Prop({ type: String, trim: true, maxlength: 240, default: '' })
  description: string;

  @Prop({
    type: String,
    trim: true,
    lowercase: true,
    maxlength: 40,
    default: RemoteConfigGroup.GENERAL,
    index: true,
  })
  group: string;

  @Prop({ default: true })
  isActive: boolean;

  @Prop({ type: Types.ObjectId, ref: 'Employee', default: null })
  updatedBy?: Types.ObjectId | null;

  updatedAt?: Date;
}

export const RemoteConfigParameterSchema = SchemaFactory.createForClass(RemoteConfigParameter);

export interface RemoteConfigSnapshotItem {
  key: string;
  valueType: RemoteConfigValueType;
  defaultValue: unknown;
  conditions: RemoteConfigCondition[];
  description: string;
  group: string;
  isActive: boolean;
}

export type RemoteConfigVersionDocument = HydratedDocument<RemoteConfigVersion>;

@Schema({ timestamps: true, collection: 'remote_config_versions' })
export class RemoteConfigVersion {
  @Prop({ required: true, unique: true, min: 1 })
  version: number;

  @Prop({ type: String, trim: true, maxlength: 200, default: 'Published configuration' })
  changeSummary: string;

  @Prop({ type: String, trim: true, default: 'Administrator' })
  publishedByName: string;

  @Prop({ type: [MongooseSchema.Types.Mixed], default: [] })
  snapshot: RemoteConfigSnapshotItem[];

  @Prop({ type: Date, default: () => new Date() })
  publishedAt: Date;
}

export const RemoteConfigVersionSchema = SchemaFactory.createForClass(RemoteConfigVersion);
