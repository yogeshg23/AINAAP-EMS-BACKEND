# HRMS Backend

Standalone NestJS API application with its own dependencies, environment, and run commands. The API prefix is `/api`; the starter status route is available at `/api` on port `3001` by default.

## Setup

1. Run `npm install` from this folder.
2. Copy `.env.example` to `.env`, set `MONGODB_URI`, generate independent random values for `JWT_SECRET` and `SUPERADMIN_BOOTSTRAP_KEY`, and configure SMTP (`SMTP_SERVICE`, `SMTP_USER`, `SMTP_PASS`, and `MAIL_FROM`). For Gmail, set `SMTP_SERVICE=gmail` and create a Google App Password for the sending account (do not use its regular Gmail password). Set `SMTP_USER` and the address in `MAIL_FROM` to that account. Set `FRONTEND_BASE_URL` to the URL of the frontend that handles `/invite/:token`. Keep all credentials in the ignored `.env` file. `AUTHORIZED_EMAILS` is only needed for the separate direct-signup flow.
3. Run `npm run start:dev` from this folder.

The backend connects to MongoDB through Mongoose using `MONGODB_URI` and uses `hrms` as the database name unless `MONGODB_DATABASE` is set. If your MongoDB password contains reserved URL characters, URL-encode it in the connection string. Email/password authentication uses bcrypt-hashed passwords and signed JWT access tokens.

## Swagger / OpenAPI

With the backend running, open `http://localhost:3001/api/docs` for Swagger UI or `http://localhost:3001/api/docs-json` for the generated OpenAPI JSON. Use the **Authorize** button with the JWT returned by login/onboarding to try protected endpoints. The bootstrap endpoint is also documented and requires the `x-bootstrap-key` header.

## Authentication and bootstrap

Create the first superadmin once from Postman using `POST /api/auth/bootstrap/superadmin`, header `x-bootstrap-key: <SUPERADMIN_BOOTSTRAP_KEY>`, and JSON `{ "name": "Full Name", "email": "admin@company.com", "password": "a-long-password" }`. The endpoint is disabled until the bootstrap key is configured and refuses to create another superadmin after the first exists. The key protects the endpoint; it does not make the endpoint technically Postman-only.

Admins can invite an employee with `POST /api/auth/invitations` and JSON `{ "email": "new.employee@company.com" }`, using an admin/superadmin bearer token. The API sends a branded HTML and plain-text invitation email with a secure seven-day link to `FRONTEND_BASE_URL/invite/:token`. The frontend should read the token from that route and submit it with the employee's name and chosen password to `POST /api/auth/invitations/accept`; the response contains the new account and access token. Invitation delivery fails explicitly if SMTP is missing or unavailable; configure working SMTP before inviting employees.

Direct signup is a separate endpoint: `POST /api/auth/signup` accepts `employeeCode`, `name`, `email`, `password`, `designation`, and optional `phone`, `departmentId`, and `joiningDate`; it is restricted to emails listed in `AUTHORIZED_EMAILS`. Login uses `POST /api/auth/login` with email and password. Send the returned access token as `Authorization: Bearer <accessToken>` to access `GET /api/auth/me`.

Users have a `roles` array so one employee record can have both `admin` and `employee` roles. Only a superadmin can assign roles with `PUT /api/auth/users/:uid/roles` and JSON `{ "roles": ["admin", "employee"] }`. Admins can fetch the active employee directory from `GET /api/auth/employees`, then view an employee context using `POST /api/auth/impersonate/:uid`; it returns a separate employee-scoped token that lasts 15 minutes, cannot be nested, and includes `impersonatedBy` for audit attribution. Do not treat this as a replacement for auditing data changes made while impersonating. Other protected feature routes must apply the JWT/role guards and use the token subject as the employee whose data is being accessed.

## MongoDB collections

Mongoose registers these collections at startup: `employees`, `attendance`, `shifts`, `company_settings`, `attendance_corrections`, and `leave_requests`. Employee authorization uses a `roles` array (for example `['admin', 'employee']`) rather than a single `role` so the same account can have both capabilities. Password hashes and the internal superadmin singleton marker are excluded from normal employee queries.

Attendance embeds its break records and stores `date` as `YYYY-MM-DD` in the company timezone. Its server-calculated minute totals must not be accepted directly from client requests. The schema creates a unique `{ employeeId: 1, date: 1 }` index to enforce one record per employee/day, plus `{ date: 1, status: 1 }` and `{ employeeId: 1, date: -1 }` indexes for common reporting and history queries. Shifts, company settings, correction requests, and leave requests are defined as separate collections with ObjectId references to employees and the related attendance record.

## Employee and leave APIs

All routes below require `Authorization: Bearer <accessToken>` except the superadmin bootstrap and login/signup routes described above.

- `POST /api/employees`: admin/superadmin onboards an employee with `employeeCode`, `name`, `email`, `password`, `designation`, and optional `phone`, `departmentId`, `joiningDate`.
- `GET /api/employees`: admin directory. `GET /api/employees/:uid` reads the caller's own profile; admin/superadmin can read other profiles.
- `PATCH /api/employees/:uid`: employees can change their own `name`, `phone`, and `photoUrl`; the signup email is immutable. Admin/superadmin can edit department, designation, joining date, and active/inactive status.
- `PATCH /api/employees/:uid/profile-photo`: upload a JPG, PNG, or WebP photo (maximum 5 MB) for the authenticated employee. The public URL is returned as `photoUrl`.
- `PATCH /api/employees/:uid/designation`: admin/superadmin updates one employee designation with JSON `{ "designation": "Senior Developer" }`.
- `DELETE /api/employees/:uid`: admin/superadmin deactivates an account (soft delete). Self-deactivation and removing/deactivating the last superadmin are blocked.
- `PUT /api/employees/:uid/roles`: superadmin-only; JSON `{ "roles": ["admin", "employee"] }`.
- `POST /api/leave-requests`: create a pending request with `leaveType`, `startDate`, `endDate`, and `reason`. Dates must be valid and ordered; overlapping pending/approved requests are rejected.
- `GET /api/leave-requests` and `GET /api/leave-requests/:id`: employees see only their own requests; admins see the directory.
- `PATCH /api/leave-requests/:id` and `DELETE /api/leave-requests/:id`: owner may edit/cancel only pending requests. Delete performs a status transition to `cancelled`.
- `PUT /api/leave-requests/:id/review`: admin/superadmin reviews a pending request with JSON `{ "status": "approved" }` or `{ "status": "rejected" }`. Self-review and actions from impersonated sessions are blocked.

Impersonation tokens may be used for read-only access to the selected employee's leave records/profile. Leave mutations and employee/profile administration are denied while impersonating.

## Attendance APIs

- Default schedule: clock-in `11:00`, clock-out `17:00`, scheduled break `14:30–15:30`, and 20-minute grace period.
- `POST /api/attendance/clock-in`: clock in. Arrivals after `11:20` are late. The third late day in the current month is recorded as `half-day`; impersonated sessions are blocked.
- `POST /api/attendance/break/start` and `POST /api/attendance/break/end`: track actual break minutes. Only one break may be active at a time.
- `POST /api/attendance/clock-out`: finalize office, break, net working, and overtime minutes.
- `GET /api/attendance/today`: get today's attendance and schedule.
- `GET /api/attendance`: employees see their own records; admin/superadmin see the directory.
- `GET /api/attendance/dashboard`: returns total active users, active/present/on-leave/absent counts for today, a seven-day organization attendance bar chart for admin/superadmin, and a seven-day own-attendance chart for every authorized role.

Set `COMPANY_TIMEZONE` to the IANA timezone for attendance dates and wall-clock calculations. The default is `Asia/Kathmandu`.

## Shift management

Admin and superadmin accounts can manage shifts:

- `POST /api/shifts` — create a shift with `name`, `startTime`, `endTime`, `requiredMinutes`, optional `allowedBreakMinutes`, `gracePeriodMinutes`, and `isActive`.
- `GET /api/shifts` — list shifts.
- `GET /api/shifts/:id` — get a shift.
- `PATCH /api/shifts/:id` — update shift settings.
- `DELETE /api/shifts/:id` — deactivate a shift.
- `PUT /api/shifts/:id/employees/:uid` — assign an active shift to an employee.
- `DELETE /api/shifts/employees/:uid/assignment` — remove an employee's shift assignment.

Assigned shift start and grace times are used when an employee clocks in. Employee and authentication profile responses include `shiftId`.
