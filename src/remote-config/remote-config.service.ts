import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { AuthenticatedRequestUser } from '../auth/auth.types';
import { assertPermission, hasPermission, Permission } from '../auth/permissions';
import {
  RemoteConfigGroup,
  RemoteConfigKey,
  RemoteConfigValueType,
  UserRole,
} from '../common/enums/hrms.enums';
import { Employee } from '../employees/schemas/employee.schema';
import {
  RemoteConfigParameter,
  type RemoteConfigCondition,
  type RemoteConfigParameterDocument,
  type RemoteConfigSnapshotItem,
  RemoteConfigVersion,
} from './schemas/remote-config.schema';

export interface UpsertRemoteConfigParameterInput {
  key: string;
  valueType: RemoteConfigValueType;
  defaultValue: unknown;
  conditions?: Array<{ role: UserRole; value: unknown }>;
  description?: string;
  group?: string;
  isActive?: boolean;
  publishNow?: boolean;
}

const KEY_REGEX = /^[a-z][a-z0-9_]{1,79}$/;
const PUBLIC_SAFE_KEYS = new Set<string>([
  RemoteConfigKey.FORGOT_PASSWORD_ENABLED,
  RemoteConfigKey.MAINTENANCE_BANNER_ENABLED,
  RemoteConfigKey.MAINTENANCE_BANNER_MESSAGE,
]);

const DEFAULT_PARAMETERS: RemoteConfigSnapshotItem[] = [
  {
    key: RemoteConfigKey.MAINTENANCE_BANNER_ENABLED,
    valueType: RemoteConfigValueType.BOOLEAN,
    defaultValue: false,
    conditions: [],
    description: 'Show a workspace-wide announcement or maintenance banner at the top of the dashboard.',
    group: RemoteConfigGroup.UI,
    isActive: true,
  },
  {
    key: RemoteConfigKey.MAINTENANCE_BANNER_MESSAGE,
    valueType: RemoteConfigValueType.STRING,
    defaultValue: 'Scheduled studio & system maintenance tonight from 11:00 PM – 11:30 PM.',
    conditions: [],
    description: 'Message displayed inside the global workspace announcement banner when enabled.',
    group: RemoteConfigGroup.UI,
    isActive: true,
  },
  {
    key: RemoteConfigKey.FORGOT_PASSWORD_ENABLED,
    valueType: RemoteConfigValueType.BOOLEAN,
    defaultValue: true,
    conditions: [],
    description: 'Allow users to access Forgot Password email recovery from the sign-in form.',
    group: RemoteConfigGroup.AUTH,
    isActive: true,
  },
  {
    key: RemoteConfigKey.PEOPLE_MODULE_ENABLED,
    valueType: RemoteConfigValueType.BOOLEAN,
    defaultValue: true,
    conditions: [],
    description: 'Toggle visibility and access to the People directory and onboarding module.',
    group: RemoteConfigGroup.MODULES,
    isActive: true,
  },
  {
    key: RemoteConfigKey.ATTENDANCE_MODULE_ENABLED,
    valueType: RemoteConfigValueType.BOOLEAN,
    defaultValue: true,
    conditions: [],
    description: 'Toggle visibility and access to the Attendance & Leave management module.',
    group: RemoteConfigGroup.MODULES,
    isActive: true,
  },
  {
    key: RemoteConfigKey.SHIFTS_MODULE_ENABLED,
    valueType: RemoteConfigValueType.BOOLEAN,
    defaultValue: true,
    conditions: [],
    description: 'Toggle visibility and access to the Shifts configuration module.',
    group: RemoteConfigGroup.MODULES,
    isActive: true,
  },
  {
    key: RemoteConfigKey.REPORTS_MODULE_ENABLED,
    valueType: RemoteConfigValueType.BOOLEAN,
    defaultValue: true,
    conditions: [],
    description: 'Toggle visibility and access to the Reports & Analytics module.',
    group: RemoteConfigGroup.MODULES,
    isActive: true,
  },
  {
    key: RemoteConfigKey.PROJECTS_MODULE_ENABLED,
    valueType: RemoteConfigValueType.BOOLEAN,
    defaultValue: true,
    conditions: [],
    description: 'Toggle visibility and access to the Projects & Discussion Meetings module.',
    group: RemoteConfigGroup.MODULES,
    isActive: true,
  },
  {
    key: RemoteConfigKey.REPORTS_RECOGNITION_ENABLED,
    valueType: RemoteConfigValueType.BOOLEAN,
    defaultValue: true,
    conditions: [],
    description: 'Display dynamic employee praising & recognition cards in Individual Reports.',
    group: RemoteConfigGroup.REPORTS,
    isActive: true,
  },
  {
    key: RemoteConfigKey.EMPLOYEE_SELF_PROGRESS_UPDATE,
    valueType: RemoteConfigValueType.BOOLEAN,
    defaultValue: true,
    conditions: [],
    description: 'Allow assigned crew members to log resource usage, checklist checks, and build progress.',
    group: RemoteConfigGroup.PROJECTS,
    isActive: true,
  },
  {
    key: RemoteConfigKey.MAX_UPLOAD_SIZE_MB,
    valueType: RemoteConfigValueType.NUMBER,
    defaultValue: 5,
    conditions: [],
    description: 'Maximum profile photo and company logo upload size in megabytes.',
    group: RemoteConfigGroup.LIMITS,
    isActive: true,
  },
];

@Injectable()
export class RemoteConfigService {
  constructor(
    @InjectModel(RemoteConfigParameter.name)
    private readonly parameters: Model<RemoteConfigParameterDocument>,
    @InjectModel(RemoteConfigVersion.name)
    private readonly versions: Model<RemoteConfigVersion>,
    @InjectModel(Employee.name)
    private readonly employees: Model<Employee>,
  ) {}

  async getPublicConfig(): Promise<{
    version: number;
    fetchedAt: string;
    values: Record<string, unknown>;
  }> {
    const published = await this.getPublishedSnapshot();
    const values: Record<string, unknown> = {};
    for (const item of published.snapshot) {
      if (!PUBLIC_SAFE_KEYS.has(item.key)) continue;
      if (!item.isActive) {
        if (item.valueType === RemoteConfigValueType.BOOLEAN) {
          values[item.key] = false;
        }
        continue;
      }
      values[item.key] = item.defaultValue;
    }
    return {
      version: published.version,
      fetchedAt: new Date().toISOString(),
      values,
    };
  }

  async getClientConfig(
    actor: AuthenticatedRequestUser,
    roleOverride?: string,
  ): Promise<{
    version: number;
    fetchedAt: string;
    values: Record<string, unknown>;
  }> {
    const published = await this.getPublishedSnapshot();
    let effectiveRoles = actor.roles;
    if (
      roleOverride &&
      Object.values(UserRole).includes(roleOverride as UserRole) &&
      !actor.impersonatedBy &&
      hasPermission(actor, Permission.CONFIGURE_COMPANY_SETTINGS)
    ) {
      effectiveRoles = [roleOverride as UserRole];
    }

    const values: Record<string, unknown> = {};
    for (const item of published.snapshot) {
      if (!item.isActive) {
        if (item.valueType === RemoteConfigValueType.BOOLEAN) {
          values[item.key] = false;
        }
        continue;
      }
      values[item.key] = this.resolveForRoles(item, effectiveRoles);
    }

    return {
      version: published.version,
      fetchedAt: new Date().toISOString(),
      values,
    };
  }

  async getAdminDashboard(actor: AuthenticatedRequestUser): Promise<Record<string, unknown>> {
    this.assertCanView(actor);
    await this.ensureDefaults();

    const [parameterDocs, versionDocs] = await Promise.all([
      this.parameters.find().sort({ group: 1, key: 1 }).lean().exec(),
      this.versions.find().sort({ version: -1 }).limit(20).lean().exec(),
    ]);

    const currentSnapshot: RemoteConfigSnapshotItem[] = parameterDocs.map((doc) => ({
      key: doc.key,
      valueType: doc.valueType,
      defaultValue: doc.defaultValue,
      conditions: (doc.conditions ?? []).map((cond) => ({ role: cond.role, value: cond.value })),
      description: doc.description ?? '',
      group: doc.group ?? 'general',
      isActive: Boolean(doc.isActive),
    }));

    const latestVersion = versionDocs[0] ?? null;
    const hasUnpublishedChanges = latestVersion
      ? JSON.stringify(this.canonicalizeSnapshot(currentSnapshot)) !==
        JSON.stringify(this.canonicalizeSnapshot(latestVersion.snapshot ?? []))
      : currentSnapshot.length > 0;

    return {
      currentVersion: latestVersion?.version ?? 0,
      lastPublishedAt: latestVersion?.publishedAt ?? null,
      hasUnpublishedChanges,
      parameters: parameterDocs.map((doc) => ({
        id: String(doc._id),
        key: doc.key,
        valueType: doc.valueType,
        defaultValue: doc.defaultValue,
        conditions: (doc.conditions ?? []).map((cond) => ({ role: cond.role, value: cond.value })),
        description: doc.description ?? '',
        group: doc.group ?? 'general',
        isActive: Boolean(doc.isActive),
        updatedAt: doc.updatedAt ?? null,
      })),
      versions: versionDocs.map((ver) => ({
        version: ver.version,
        changeSummary: ver.changeSummary,
        publishedByName: ver.publishedByName,
        publishedAt: ver.publishedAt,
        parameterCount: Array.isArray(ver.snapshot) ? ver.snapshot.length : 0,
      })),
    };
  }

  async upsertParameter(
    input: UpsertRemoteConfigParameterInput,
    actor: AuthenticatedRequestUser,
    keyParam?: string,
  ): Promise<Record<string, unknown>> {
    this.assertCanManage(actor);

    const normalizedKey = (keyParam ?? input.key ?? '').trim().toLowerCase();
    if (!KEY_REGEX.test(normalizedKey)) {
      throw new ConflictException(
        'Parameter key must start with a lowercase letter and use only lowercase letters, numbers, and underscores (2–80 chars)',
      );
    }

    const valueType = this.parseValueType(input.valueType);
    const defaultValue = this.coerceTypedValue(input.defaultValue, valueType, 'defaultValue');
    const conditions = this.parseConditions(input.conditions ?? [], valueType);
    const description = typeof input.description === 'string' ? input.description.trim().slice(0, 240) : '';
    const group =
      typeof input.group === 'string' && input.group.trim()
        ? input.group.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40) || 'general'
        : 'general';
    const isActive = input.isActive !== undefined ? Boolean(input.isActive) : true;

    await this.ensureDefaults();
    const actorEmployee = await this.employees.findOne({ uid: actor.uid }).select('_id name').lean().exec();

    const existing = await this.parameters.findOne({ key: normalizedKey }).exec();
    if (!existing && keyParam) {
      throw new NotFoundException(`Remote config parameter "${normalizedKey}" was not found`);
    }

    if (existing) {
      existing.valueType = valueType;
      existing.defaultValue = defaultValue;
      existing.conditions = conditions;
      existing.description = description;
      existing.group = group;
      existing.isActive = isActive;
      existing.updatedBy = actorEmployee ? (actorEmployee._id as Types.ObjectId) : null;
      await existing.save();
    } else {
      await this.parameters.create({
        key: normalizedKey,
        valueType,
        defaultValue,
        conditions,
        description,
        group,
        isActive,
        updatedBy: actorEmployee ? (actorEmployee._id as Types.ObjectId) : null,
      });
    }

    if (input.publishNow) {
      await this.publishConfig(
        actor,
        `${existing ? 'Updated' : 'Added'} parameter ${normalizedKey}`,
      );
    }

    return this.getAdminDashboard(actor);
  }

  async deleteParameter(key: string, actor: AuthenticatedRequestUser): Promise<Record<string, unknown>> {
    this.assertCanManage(actor);
    const normalizedKey = key.trim().toLowerCase();
    const deleted = await this.parameters.findOneAndDelete({ key: normalizedKey }).exec();
    if (!deleted) {
      throw new NotFoundException(`Remote config parameter "${normalizedKey}" was not found`);
    }
    return this.getAdminDashboard(actor);
  }

  async publishConfig(
    actor: AuthenticatedRequestUser,
    changeSummary?: string,
  ): Promise<Record<string, unknown>> {
    this.assertCanManage(actor);
    await this.ensureDefaults();

    const [parameterDocs, latestVersion, actorEmployee] = await Promise.all([
      this.parameters.find().sort({ group: 1, key: 1 }).lean().exec(),
      this.versions.findOne().sort({ version: -1 }).lean().exec(),
      this.employees.findOne({ uid: actor.uid }).select('name').lean().exec(),
    ]);

    const nextVersion = (latestVersion?.version ?? 0) + 1;
    const snapshot: RemoteConfigSnapshotItem[] = parameterDocs.map((doc) => ({
      key: doc.key,
      valueType: doc.valueType,
      defaultValue: doc.defaultValue,
      conditions: (doc.conditions ?? []).map((cond) => ({ role: cond.role, value: cond.value })),
      description: doc.description ?? '',
      group: doc.group ?? 'general',
      isActive: Boolean(doc.isActive),
    }));

    await this.versions.create({
      version: nextVersion,
      changeSummary: changeSummary?.trim().slice(0, 200) || `Published version ${nextVersion}`,
      publishedByName: actorEmployee?.name?.trim() || 'Administrator',
      snapshot,
      publishedAt: new Date(),
    });

    return this.getAdminDashboard(actor);
  }

  async rollbackToVersion(
    versionNumber: number,
    actor: AuthenticatedRequestUser,
  ): Promise<Record<string, unknown>> {
    this.assertCanManage(actor);
    if (!Number.isInteger(versionNumber) || versionNumber < 1) {
      throw new ConflictException('A valid version number is required');
    }

    const targetVersion = await this.versions.findOne({ version: versionNumber }).lean().exec();
    if (!targetVersion) {
      throw new NotFoundException(`Remote config version v${versionNumber} was not found`);
    }

    const actorEmployee = await this.employees.findOne({ uid: actor.uid }).select('_id name').lean().exec();
    const snapshot = Array.isArray(targetVersion.snapshot) ? targetVersion.snapshot : [];
    const targetKeys = snapshot.map((item) => item.key);

    await this.parameters.deleteMany({ key: { $nin: targetKeys } }).exec();
    for (const item of snapshot) {
      await this.parameters
        .findOneAndUpdate(
          { key: item.key },
          {
            $set: {
              valueType: item.valueType,
              defaultValue: item.defaultValue,
              conditions: item.conditions ?? [],
              description: item.description ?? '',
              group: item.group ?? 'general',
              isActive: Boolean(item.isActive),
              updatedBy: actorEmployee ? (actorEmployee._id as Types.ObjectId) : null,
            },
          },
          { upsert: true, new: true },
        )
        .exec();
    }

    return this.publishConfig(actor, `Rolled back to v${versionNumber}`);
  }

  private async getPublishedSnapshot(): Promise<{
    version: number;
    snapshot: RemoteConfigSnapshotItem[];
  }> {
    await this.ensureDefaults();
    const latest = await this.versions.findOne().sort({ version: -1 }).lean().exec();
    if (latest && Array.isArray(latest.snapshot)) {
      return { version: latest.version, snapshot: latest.snapshot };
    }
    const docs = await this.parameters.find().lean().exec();
    return {
      version: 1,
      snapshot: docs.map((doc) => ({
        key: doc.key,
        valueType: doc.valueType,
        defaultValue: doc.defaultValue,
        conditions: doc.conditions ?? [],
        description: doc.description ?? '',
        group: doc.group ?? 'general',
        isActive: Boolean(doc.isActive),
      })),
    };
  }

  private async ensureDefaults(): Promise<void> {
    const [existingDocs, versionDocs] = await Promise.all([
      this.parameters.find().select('key').lean().exec(),
      this.versions.find().sort({ version: -1 }).lean().exec(),
    ]);
    const existingKeys = new Set(existingDocs.map((doc) => doc.key));
    const everVersionedKeys = new Set<string>();
    for (const ver of versionDocs) {
      if (Array.isArray(ver.snapshot)) {
        for (const item of ver.snapshot) {
          if (item?.key) everVersionedKeys.add(item.key);
        }
      }
    }

    const missingDefaults = DEFAULT_PARAMETERS.filter(
      (item) => !existingKeys.has(item.key) && !everVersionedKeys.has(item.key),
    );
    if (missingDefaults.length > 0) {
      try {
        await this.parameters.insertMany(missingDefaults, { ordered: false });
      } catch {
        // Ignore duplicate insert races during concurrent startup.
      }
    }

    if (versionDocs.length === 0) {
      const docs = await this.parameters.find().sort({ group: 1, key: 1 }).lean().exec();
      const snapshot: RemoteConfigSnapshotItem[] = docs.map((doc) => ({
        key: doc.key,
        valueType: doc.valueType,
        defaultValue: doc.defaultValue,
        conditions: doc.conditions ?? [],
        description: doc.description ?? '',
        group: doc.group ?? 'general',
        isActive: Boolean(doc.isActive),
      }));
      try {
        await this.versions.create({
          version: 1,
          changeSummary: 'Initial workspace configuration',
          publishedByName: 'System',
          snapshot,
          publishedAt: new Date(),
        });
      } catch {
        // Ignore race condition on initial version creation.
      }
    }
  }

  private resolveForRoles(item: RemoteConfigSnapshotItem, roles: readonly UserRole[]): unknown {
    const conditions = Array.isArray(item.conditions) ? item.conditions : [];
    const rolePriority: UserRole[] = [UserRole.SUPERADMIN, UserRole.ADMIN, UserRole.EMPLOYEE];
    for (const candidateRole of rolePriority) {
      if (!roles.includes(candidateRole)) continue;
      const match = conditions.find((cond) => cond.role === candidateRole);
      if (match) return match.value;
    }
    return item.defaultValue;
  }

  private canonicalizeSnapshot(items: RemoteConfigSnapshotItem[]): RemoteConfigSnapshotItem[] {
    return [...items]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((item) => ({
        key: item.key,
        valueType: item.valueType,
        defaultValue: item.defaultValue,
        conditions: [...(item.conditions ?? [])]
          .sort((a, b) => a.role.localeCompare(b.role))
          .map((cond) => ({ role: cond.role, value: cond.value })),
        description: item.description ?? '',
        group: item.group ?? 'general',
        isActive: Boolean(item.isActive),
      }));
  }

  private parseValueType(value: unknown): RemoteConfigValueType {
    if (value === 'boolean' || value === 'string' || value === 'number' || value === 'json') {
      return value;
    }
    throw new ConflictException('valueType must be boolean, string, number, or json');
  }

  private coerceTypedValue(
    raw: unknown,
    valueType: RemoteConfigValueType,
    fieldLabel: string,
  ): unknown {
    if (valueType === 'boolean') {
      if (typeof raw === 'boolean') return raw;
      if (raw === 'true') return true;
      if (raw === 'false') return false;
      throw new ConflictException(`${fieldLabel} must be a boolean`);
    }
    if (valueType === 'number') {
      const num = typeof raw === 'number' ? raw : Number(raw);
      if (!Number.isFinite(num)) {
        throw new ConflictException(`${fieldLabel} must be a valid number`);
      }
      return num;
    }
    if (valueType === 'string') {
      if (typeof raw !== 'string') {
        throw new ConflictException(`${fieldLabel} must be a string`);
      }
      return raw;
    }
    // json
    if (typeof raw === 'string') {
      try {
        return JSON.parse(raw);
      } catch {
        throw new ConflictException(`${fieldLabel} must contain valid JSON`);
      }
    }
    if (raw === undefined) {
      throw new ConflictException(`${fieldLabel} is required for json parameters`);
    }
    return raw;
  }

  private parseConditions(
    rawConditions: Array<{ role: UserRole; value: unknown }>,
    valueType: RemoteConfigValueType,
  ): RemoteConfigCondition[] {
    if (!Array.isArray(rawConditions)) {
      throw new ConflictException('conditions must be an array');
    }
    const seenRoles = new Set<UserRole>();
    const parsed: RemoteConfigCondition[] = [];
    for (const item of rawConditions) {
      if (!item || !Object.values(UserRole).includes(item.role)) {
        throw new ConflictException('Each condition must specify a valid role');
      }
      if (seenRoles.has(item.role)) {
        throw new ConflictException(`Duplicate role condition for ${item.role}`);
      }
      seenRoles.add(item.role);
      parsed.push({
        role: item.role,
        value: this.coerceTypedValue(item.value, valueType, `condition(${item.role})`),
      });
    }
    return parsed;
  }

  private assertCanView(actor: AuthenticatedRequestUser): void {
    if (
      !hasPermission(actor, Permission.CONFIGURE_COMPANY_SETTINGS) &&
      !hasPermission(actor, Permission.MANAGE_EMPLOYEES)
    ) {
      throw new ForbiddenException('Permission denied: remote config administration requires admin access');
    }
  }

  private assertCanManage(actor: AuthenticatedRequestUser): void {
    if (actor.impersonatedBy) {
      throw new ForbiddenException('An impersonated session is read-only');
    }
    assertPermission(actor, Permission.CONFIGURE_COMPANY_SETTINGS);
  }
}
