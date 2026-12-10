# Manager activity analysis and recommendations

Updated 2026-12-10. This describes local implementation, not a Main deployment or an update to official reports/Figma.

The Manager starts with **Analyze activity**, reviews **Activity summary** and **What happened**, opens supporting Event/Incident records, then reviews AI **Suggested improvements**. Default filters are the last seven calendar days, both record types and operational data. Seven-day and thirty-day presets include today; results explicitly flag today's incomplete day. A single-day summary is supported even though a recurring pattern requires two dates.

`POST /api/manager/recommendations/analyze` returns the authoritative summary independently of whether AI finds a useful suggestion. Empty scope, missing recurrence, daily-only summary, AI unavailable and changed evidence have distinct plain-language messages. Changing filters clears the previous analysis so results cannot appear to describe unapplied filters. A source excluded by the Events/Incidents filter displays as not analyzed rather than zero activity.

Operational data includes historically identified live-camera records and reported incidents. Recorded-video results are a separate demo mode, visibly labeled in both analysis and recommendation history/detail. Unknown historical camera sources are excluded and counted; old recommendations explicitly disclose that sources were not separated. Do not infer the original source from today's camera connection.

Counts, dates and record links come from Backend, not generated AI text. Event patterns use eligible cleared events of the same type, zone and local hour on two dates. Incident patterns use the same type and zone on two dates, independent of hour. The summary initially shows three groups, with an expander for additional previews (up to twenty); AI may suggest improvements for up to eight recurring groups. Supporting-record previews show up to one hundred latest records with the full count stated. Dates without records are not proof of available monitoring or absence of problems.

New saved recommendations retain their supporting-record snapshots. Event links open Manager Event detail; Incident links use `/manager/incidents?incidentId=...` to open the existing read-only Incident panel. Old recommendations without saved record IDs offer a fresh analysis rather than fabricated links.

Manager must explicitly choose **Accept suggestion**, **Review later**, or **Do not accept** before saving. The latter two require a reason. Decisions retain the existing Backend lifecycle and audit. Acceptance records intent to consider an improvement; it does not complete work, create tasks, notify Operators, modify shifts or change policies. Accepted checkout suggestions link to Schedule for an authorized manual review. Changed evidence links back to analysis with dates, source, demo/operational scope and zone.

Backend persists snapshots in the existing Recommendation JSON and retains original video source in new IncidentDetection metadata. This release requires matching Backend and Frontend, with no database migration or history rewrite. Live AI/provider and shared-database acceptance must be verified separately after deployment. The Manager web shell retains its existing desktop minimum width; this change does not introduce a phone layout for the web application.
