# Backend Architecture Rules — Vertical Slices with Explicit Public APIs

Follow this architecture for every new and refactored feature in `backend/src/`.

## Core Principles

1. **Vertical Slices (one folder per business capability)**:
   - Each slice owns its controller, service/use-cases, Mongoose schemas, DTOs/types, module, and Public API facade:
     ```text
     src/<slice>/
     ├── <slice>.module.ts       # Registers OWN Mongoose schemas via MongooseModule.forFeature()
     ├── <slice>.controller.ts   # Thin HTTP adapter (guards, validation, delegates to service)
     ├── <slice>.service.ts      # Internal domain logic (not injected directly across slices)
     ├── <slice>.public-api.ts   # Explicit facade returning read-only DTOs / safe commands
     ├── schemas/                # Private to this slice — NEVER imported by other slices
     └── index.ts                # Public API barrel (Module + PublicApi + public DTO types ONLY)
     ```

2. **Explicit Public APIs (no deep cross-slice imports)**:
   - Cross-slice imports must target `../<slice>` (the `index.ts` barrel), never `../<slice>/schemas/*` or `../<slice>/<slice>.service`.
   - Prefer `<Slice>PublicApi` facades returning plain readonly DTOs (`EmployeePublicRef`, `ShiftScheduleDto`, `CompanySettingsSnapshot`) rather than leaking mutable Mongoose documents.
   - Never mutate another slice's database collection via `@InjectModel()`. Delegate state changes to the owning slice's Public API (e.g., `ShiftsService` calls `EmployeesPublicApi.assignShift()`).

3. **Slice-Owned Persistence**:
   - Every slice registers only its own schemas via `MongooseModule.forFeature([...])` inside `<slice>.module.ts`.
   - Do not add new schemas to `src/database/hrms-models.module.ts`. That module exists only as a temporary bridge for legacy slices pending migration (`auth`, `leave-requests`, `projects`, `reports`, `remote-config`).

4. **Shared Auth Guards Without Re-Registration**:
   - Import `AuthModule` from `../auth`. Do not re-list `JwtAuthGuard`, `RolesGuard`, or `PermissionsGuard` inside feature module `providers`.

5. **Keep Dependencies Acyclic**:
   - Flow dependencies strictly downward (`common` → `auth` → `employees` → `shifts` / `company-settings` → `attendance` → `leave-requests` / `reports`).
   - Avoid `forwardRef()`; introduce domain events or extract shared read-only contracts if two slices appear mutually dependent.

6. **Always Verify**:
   - Run `tsc -p tsconfig.build.json --noEmit` and `node scripts/build.js` after every slice change.
