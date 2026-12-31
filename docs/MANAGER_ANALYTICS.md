# Manager analytics integration — 2026-11-06

Camera identity display (2026-12-11): Dashboard, Admin camera registry/details, Store layout, System Health and Floor map camera lists/details use the saved camera name as the main label and its code as secondary text. Missing/blank names fall back to the code; matching names/codes are shown once (case-insensitive, trimmed). Map-marker identifiers and technical controls retain camera codes. No saved camera values or API contracts changed. Final full run: **576 Passed across 58 files**, build passed and lint zero errors with six existing warnings. Edge fixtures checked normal, matching and blank names in light/dark at 1894/1280 px with no document horizontal overflow. An initial full run exposed an existing polling-effect timing assertion; it now waits for the same required 5000-ms timer before continuing, and the full rerun passed. Official reports are unchanged.

Dashboard camera layout update (2026-12-11): all registered cameras, including the recorded source, are shown by their saved names without an extra backup label. The new optional `cameras` preview includes online and inactive cameras; older servers fall back to `cameraAttention`. Active health totals remain separate from inactive cameras. Camera cards fill the neighboring Task section on wide screens; sections stack at 1400 px or with fewer than three cameras/Tasks. This supersedes the recorded-source exclusion in the earlier entry below. Floor map legend labels now say Cameras online / Some cameras unavailable / No cameras online / No camera mapped; these describe existing reported health/mapping, not source readiness. Final verification: **576 frontend tests passed**, production build passed, lint zero errors with six existing warnings; matching backend **1444 non-SQL tests passed** and Release publish passed. Edge fixtures verified six-camera and one-camera layouts at 1894/1280 px, no horizontal overflow and retained record names/links. No shared DB or official report edits.

Analytics filter/export layout (2026-12-11): the applied period and Zone are shown inside the filter Card as `Showing …`, with a pending-change note when draft fields differ from the loaded data. The floating date/export toolbar is removed. A single header Export report action opens a modal with the applied scope and Excel/PDF/CSV selection; Cancel makes no export request, successful download closes the modal, and export errors keep the loaded analysis visible. Exports use applied server dates/Zone even when the filter form has unsaved edits. Validation: 10 focused Analytics tests and all 575 frontend tests passed; production build passed; lint zero errors with six existing warnings. Edge fixture checks at 1720×940 light and 1280×720 dark verified integrated scope, header export, modal/Cancel and no horizontal overflow. No backend, DB or hosting configuration change is part of this UI adjustment.

Update 2026-12-11: **Dashboard** (`/manager/dashboard`) and **Analytics** (`/manager/analytics`, page title Operational analytics) have separate menu entries. Manager login opens Dashboard. Dashboard reads the Manager-only `/api/manager/dashboard` endpoint for current outstanding work across all dates, distinct overdue Tasks and latest reported camera health; it refreshes while visible, hides stale figures on error and offers read-view links only. Analytics retains date/Zone filters, charts and exports; its calculations are unchanged. Neither page grants Manager operational Task actions or live-camera access.

Both routes are protected by the MANAGER route guard. The implementation uses existing design tokens, Card/Button primitives and the Manager shell, without adding dependencies.

Dashboard UI corrections (2026-12-11): the open-issues Card grows to fit its rows. Camera summaries exclude saved RECORDED sources; unplaced cameras link to their selected Floor/camera details in the read-only Floor map sidebar. Snapshot timestamps appear in the page header, formatted in the store's timezone without exposing the IANA ID or UTC label; Analytics uses its returned `period.timeZone` for the generated-at timestamp. Operational record dates stay with their records. These are loaded-data timestamps, not a separate real-time clock. Final checks: 574 frontend tests passed, build passed, lint has only six existing warnings. Edge fixture inspection verified issue-table containment and unplaced-camera navigation; matching backend checks passed 1443 non-SQL tests. No live-DB/browser acceptance or deployment is claimed for this correction.

## Backend contract

Requires the matching backend analytics increment:

- `GET /api/manager/analytics/overview`
- `GET /api/manager/analytics/trends`
- `GET /api/manager/analytics/zones`

Requests use the normal authenticated API client and identical applied `from`, `to`, `zoneId` filters. Initial requests omit filters and use the backend's default seven-day period and store timezone; returned dates populate the form. The all-zone result supplies the selector, including inactive historical zones. Selecting one Zone does not discard the original choices. Date range validation prevents reversed/over-93-day requests; the backend validates future dates in its configured timezone.

API types are in `src/api/analytics.ts`. KPI formulas and nullable duration/rate semantics follow the backend `docs/MANAGER_ANALYTICS_API.md` contract.

## Page layout (2026-12-31)

This supersedes the filter card, SLA, handling-time and Zone table descriptions below and the filter/export layout note above.

1. **Toolbar:** Last 7/14/30 days or Custom dates, and Zone. A change applies at once; previous figures stay dimmed while it loads and are hidden if it fails. Last 7 days uses the server default; longer presets end on the store's current date. Find improvements and Export report sit on the right and use the loaded dates/Zone.
2. **Figures:** Events, Incidents, Tasks, Response SLA met.
3. **Customers by hour** and **Daily activity**, side by side. Exact values are in each bar's tooltip and accessible label.
4. **Team performance:** current Task statuses, plus average time, SLA met and late count for Task response and completion. Event clearance and Incident resolution have average times only. Sample counts are tooltips.
5. **Staff performance:** name, role, Tasks done, on-time share and average response, by name with no score or ranking. It loads separately from `GET /api/manager/analytics/staff`, so a failure leaves the other figures visible.
6. **Zones:** one table for customers, records and response SLA, most Incidents first. Any column can be sorted; zones without a value stay last. Zones with nothing recorded are left out unless chosen in the Zone filter.

Manager pages (2026-12-31): Dashboard puts open work before the heatmap and shows Shift requests awaiting a decision. The full Heatmap opens on the last 7 days, the same period as the Dashboard preview. Periods are Day, 7 days, Month and Custom; the arrows move one period at a time. Tabs switch between Issues (Events and Incidents), Customers, Density, Queue and Wait: the last four show measured figures per Zone and hour, or on the floor map, from `/traffic`. Average people are shown as whole numbers here and in Analytics, with "Under 1" for a small average; other figures keep decimals. Density is people per m² and needs a Zone area; Wait is the longest checkout wait in minutes. They have a Live camera / Demo video choice, no View by Day, and leave unmeasured cells blank. View by offers Zone, Day or Floor map. Hours show 08–21 and widen when something was recorded outside them; the busiest Zones come first, and Zones without issues fold behind a "Show more zones" button. The color legend sits above the grid, and pointing at a square shows its figure beside it. Manager Events, Incidents and Tasks filters apply at once. Recommendation history adds the staffing result to accepted advice.

Pending/unavailable SLA counts, per-Zone active Events and verified Tasks, and the daily table are no longer on the page.

`GET /api/manager/analytics/traffic?source=LIVE|RECORDED` (Backend with Database V33; Average wait and Left queue need V35) loads separately, so a failure leaves the other figures visible. Live camera is the default; Demo video is a separate choice, never added to it, and also changes the Zones table's People, People/m², Queue, Average wait, Longest wait, Left queue and Busiest hour. Unmeasured hours have no bar and read `No data`, not zero.

## Visible behavior

- Four top-level KPI cards: detected Event episodes, non-dismissed Incidents, created Tasks and response SLA compliance.
- Daily metric selector and bar chart; expandable daily table supplies full values for keyboard/screen-reader users and longer date ranges.
- Current Task status breakdown; response/resolution SLA sections with met, breached, pending and unavailable counts; averages display their sample counts.
- Zone table uses the same applied date/Zone filter. Editing form values does not change displayed query context until Apply; Apply filters can also reload the current selection. The redundant Refresh control was removed. Polling pages retain automatic updates and error-only Retry controls; the Work Shift duration helper was removed without changing duration validation.
- Data is recorded business history with latest status, not historical end-of-day snapshots or proof of camera uptime. The on-screen method explanation states these limits. Incident dismissals and cancelled SLA records are excluded according to the contract.
- `null` averages/rates display `—`; a genuine zero-second sample displays `0 sec`. Empty cohorts have a distinct notice. Partial endpoint failures hide all earlier figures and offer Retry; no mock fallback, stale successful summary or manufactured zero is displayed.
- All requests abort on unmount/query replacement. The three endpoints are not a single transactional snapshot.

## Verification and remaining work

- Six focused UI tests cover authenticated endpoint calls, common filters and retained Zone options, daily metric/table, validation, partial refresh failure/retry, empty/null/zero values and in-flight request cancellation.
- Full frontend suite: **261 passed across 36 files**. An initial full run hit a Camera preview wait failure; its unchanged 16-test file passed separately, then the complete suite passed on rerun. Production build passed. Lint passed with existing ZoneStaffing/SwapRequests warnings and no new analytics warnings.
- Edge visual/interaction checks use mocked responses, not staging data: dashboard redirect, chart metric changes, selected Zone table, 503 hiding previous figures, retry recovery and no document horizontal overflow at 1280px/1440px. Screenshot artifacts are under ignored `output/playwright/analytics-ui*.png`.
- Manager UI still requires end-to-end verification with the deployed analytics backend and real SQL data. Export, AI recommendations and live monitoring availability remain separate increments; this page does not claim full WF-05 completion.
