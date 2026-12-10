# Manager task oversight — 2026-12-10

The dedicated **Tasks** sidebar item opens `/manager/tasks`, defaulting to active work. A compact table shows Task/source, Zone, priority, status, assignee and resolution SLA. Status, Zone and title search apply on submit; server pagination is 25 rows with an exact filtered total. Filters and page are stored in the URL and retained on return from detail. Read failures hide cached rows and offer refresh/reset; no action buttons modify Tasks.

The list/detail omit the visible Read-only subtitle and badge. This is a copy-only change: Manager permissions and the absence of mutation controls remain unchanged.

The list uses Manager-only `GET /api/manager/tasks` with `status`, `zoneId`, `search`, `page`; the response includes server `asOf`, verified times and store-scoped Zone options. Both list and detail require the matching Backend release.

`/manager/tasks/:taskId` is a Manager-only read-only detail page. SLA task notifications, linked Event Tasks and linked Incident Tasks open it directly. Source links and return navigation preserve the originating Event/Incident context. Notifications without a Task ID fall back to the relevant source or Dashboard & Analytics rather than Schedule; workforce notification routes remain unchanged.

The page reads `GET /api/manager/tasks/{taskId}` for status, assignee, source IDs, assignment history, verified time and server `asOf`. Existing authorized Task evidence/image endpoints supply completion notes/photos and detection evidence. No assignment, Staff execution or Operator verification actions are provided. Loading/access failures hide cached details and allow retry.

Response SLA stops at first acceptance; resolution stops at verification. Pending deadlines are evaluated against server `asOf`, not the browser clock. Missing timestamps are shown as unavailable; cancelled Tasks do not keep counting overdue time. Dates display in Vietnam time. A breached Task suggests coordinating with the Operator; Manager does not acquire Operator authority.

Local verification: 13 dedicated frontend tests cover list/detail permissions and requests, applied filters, pagination/return context, empty results, lost access and SLA boundaries; the final full frontend run passed 560 tests and the production build passed. The tests also confirm the Read-only labels are absent while write controls stay absent. Backend authorization tests separately reject Manager assignment/execution/verification. Playwright/Edge checked the dedicated sidebar/list and a submitted Task with a met response SLA and overdue resolution using fixture APIs only. These local checks did not change the shared database, official reports or deployment.
