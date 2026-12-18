# Daily Check in OpsDesk

Open /p/waymo-spain/daily-check for the management workspace or /me for a worker. Each active employee needs an active OpsDesk login with a matching roster email. The former app's PIN is not a login credential here.

## Rollout

1. Use a staging database with MongoDB transaction support and the existing unique attendance and roster indexes on project, employee and date. New request records use the dailyitems collection.
2. In /admin/rbac check any customized roles. Existing overrides remain in force. Daily Check adds manage:daily, review:hr, review:operations and archive:daily. Project Lead and Operations Lead handle Operations by default. HR / Compliance handles HR. Program Head and Admin have both capabilities. Assign two distinct reviewers. A project settings manager can configure the depot. Attendance and roster editing retain their existing permissions.
3. In Daily Check → Depot set the verified latitude, longitude and radius in metres if depot checks are required. Until configured, check-ins work without a location. Use HTTPS. Browser location is a client-reported signal. OpsDesk checks the coordinates on submission and does not retain worker coordinates.
4. Test a worker check-in, checkout, another worker's access, attendance approval, request replies, HR and Operations clearance, and archive/restore on staging. Verify analytics and the audit log. A clocked span is separate from manager-entered productive hours.
5. Deploy after validation. Native attendance is the default for every project. For a temporary return to the previous attendance connector set LEGACY_DAILY_CHECK_PROJECTS to a comma-separated list of project slugs and restart the server. This restores the previous connection settings and pauses portal clocking for those projects. It does not roll back new requests or leave approvals.

## Workflow

Use /me/attendance for the driver workspace. Drivers see 28 local dates, including approved leave. A shift confirmation is stored separately and applies to the displayed time and overtime flag. A driver can review 60 days of attendance. Team assignments come from planned OpsDesk crews.

Chronomaster is a manual outbound link. OpsDesk records the driver's confirmation using server time without retrieving any external records. Alertmeter images use the existing document upload flow. A driver can request a breathalyzer check after submitting evidence. Neither action grants clearance. Staff with attendance management, attendance view and document view permissions can record results in Daily Check → Staff. Checkout remains available if checks are incomplete. Volunteer selection does not change the roster.

 Check-ins create pending attendance. Checkout uses the original work date for overnight shifts. Managers correct errors through Attendance. Senior reviewers see completed portal shifts in Approvals. An existing mark blocks duplicate entry.

Use Request leave in the worker profile for vacation with evidence. New leave requests require HR clearance in Daily Check → Leave review and a separate Operations decision in Leave. The final reviewer needs manage:leave and review:operations. Existing leave requests retain their former workflow. A conflict with an existing attendance mark blocks new leave approval.

Roster changes use one date at a time. Other private requests accept an optional end date. Workers can ask for a change or cancellation before a roster action is applied. A manager can claim a request, edit its description and reply. HR clearance is reset when details change before the Operations decision. Approved day-off, shift and overtime changes can fill an empty roster day. Existing plans need review in Shift Roster Plan. Confirm partial shift hours in Attendance. Use the profile upload control to respond to document requests. Broadcasts and yes/no polls are project-wide. Archive is reversible. Closed requests remain under All or Closed.

## Optional historical import

Already synchronized attendance remains in place. Export any additional legacy data to a private JSON file outside the repository. Normalize the entries as shown below. Use the roster LDAP and dates before today in project time. Only include request history safe for the worker to see.

```json
[
  {"type":"attendance","ldap":"example","date":"2025-06-01","status":"present","checkIn":"08:00","checkOut":"17:00"},
  {"type":"request","ldap":"example","date":"2025-06-01","reference":"R-001","text":"Day off","outcome":"Resolved"}
]
```

Preview with Node 22.18+ using a staging environment file, then compare counts against the source.

```sh
node --env-file=.env.staging scripts/import-daily.mjs waymo-spain /private/history.json
```

The preview reads project, employee and existing record keys. No inserts occur unless the operator adds --apply. Unknown or ambiguous LDAPs and invalid rows block the batch. Existing employee/date pairs are skipped, as are previously imported request references. Attendance enters pending review. Request history is imported as closed with the original outcome in the description. This importer does not transfer attachments, accounts, PINs, live workflows or leave balances. Never put exports or credentials in a public directory.

Run the isolated checks with `node --test tests/daily*.mjs`. The route tests use in-memory substitutes. They do not exercise a real database or browser.
