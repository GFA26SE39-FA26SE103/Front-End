import { StaffingTargets } from './Staffing';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  assignShift, cancelAssignment, directShiftChange, getSchedule, getStaffOptions, listSwapRequests, listWorkShifts, publishSchedule, updateAssignment,
  type PublishResult, type ScheduleView, type ScheduledShift, type WorkShift, type StaffOption, type ZoneCoverage,
} from '../../api/planning';
import { ApiError } from '../../api/client';
import { Dialog } from '../../components/Dialog';
import { ManagerLayout } from '../../components/ManagerLayout';
import { Badge, Button, Card, CardHeader } from '../../components/ui';
import { addDays, clock, dateTime, dayLabel, isoDate, longDayLabel, parseDate, problem, range, time, weekStart } from './dates';
import { SwapRequestDetail } from './SwapRequests';
import { DirectSwapDialog } from './DirectSwapDialog';
import { ASSIGNMENT_NOTICE_MS, assignmentDeadline, assignmentWindowClosed, listStoreZones, requestLink, type StoreZone } from './planningData';
import { useLoad } from './useLoad';
import { AssignmentSuggestionsDialog } from './PlanningTools';
import s from './manager.module.css';

type Loaded = { schedule: ScheduleView; workShifts: WorkShift[]; zones: StoreZone[] };
type ShiftSlot = { shift: WorkShift; workDate: string };
type RosterFilters = { floor: string; onlyGaps: boolean };
type Editing =
  | (ShiftSlot & { kind: 'assign' | 'roster'; initialZoneId?: string })
  | (ShiftSlot & { kind: 'edit' | 'swap'; assignment: ScheduledShift })
  | { kind: 'publish' | 'suggest' };

const live = (a: ScheduledShift) => a.status !== 'CANCELLED';

function AssignmentCheckIn({ assignment }: { assignment: ScheduledShift }) {
  const { checkInAt, startsAt } = assignment;
  if (!checkInAt) return null;
  const checkedAt = Date.parse(checkInAt);
  if (!Number.isFinite(checkedAt)) return <span className={s.checkedIn}>Checked in</span>;

  const delay = checkedAt - Date.parse(startsAt);
  const minutes = Math.floor(delay / 60_000);
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  const lateBy = minutes === 0 ? '<1m' : [hours && `${hours}h`, remaining && `${remaining}m`].filter(Boolean).join(' ');

  return (
    <span className={s.checkInDetails}>
      <time dateTime={checkInAt} title={dateTime(checkInAt)} className={s.checkedIn}>Checked in at {time(checkInAt)}</time>
      {delay > 0 && <>{' '}<span className={s.lateCheckIn}>Late by {lateBy}</span></>}
    </span>
  );
}

function coverageForSlot(coverage: ZoneCoverage[], shiftId: string, workDate: string) {
  return coverage.filter((zone) => zone.shiftId === shiftId && zone.workDate === workDate && (zone.minStaff > 0 || zone.planned > 0));
}

const lateNotice = 'All draft shifts must start more than 24 hours from now.';
const missingStaff = 'Each zone needs at least one staff member per shift.';

export default function Schedule() {
  const [search, setSearch] = useSearchParams();
  const requestedDate = search.get('date') ?? '';
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) && !Number.isNaN(parseDate(requestedDate).getTime());
  const week = validDate ? weekStart(parseDate(requestedDate)) : weekStart(new Date());
  const [now, setNow] = useState(() => new Date());
  const today = isoDate(now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const [notice, setNotice] = useState('');
  const [highlightWeek, setHighlightWeek] = useState('');
  const [editing, setEditing] = useState<Editing | null>(null);
  const [rosterFilters, setRosterFilters] = useState<RosterFilters>({ floor: '', onlyGaps: false });
  const [reload, setReload] = useState(0);
  const to = addDays(week, 6);
  const completed = to < today;
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(week, i)), [week]);
  const { data, error: loadError } = useLoad<Loaded>(`${week}|${reload}`, async (signal) => {
    const [schedule, workShifts, zones] = await Promise.all([
      getSchedule(week, to, signal),
      listWorkShifts(week, signal),
      listStoreZones(signal),
    ]);
    return { schedule, workShifts, zones };
  }, week, { topic: 'workforce', paused: (editing !== null && editing.kind !== 'roster') || !!search.get('request') });

  const refresh = (message = '', next: Editing | null = null) => {
    setEditing(next);
    setNotice(message);
    setReload((n) => n + 1);
  };

  const assignments = data?.schedule.assignments.filter(live) ?? [];
  const hasChanges = assignments.some(person => person.pendingSwapRequestId);
  const { data: changes } = useLoad(`${week}|${reload}|${hasChanges}`, async signal => {
    if (!hasChanges) return null;
    const requests = await listSwapRequests('PENDING_MANAGER,PENDING_PEER', signal);
    return new Map(requests.map(request => [request.swapRequestId, request]));
  }, undefined, { topic: 'workforce', paused: editing !== null || !!search.get('request') });
  const activeZoneIds = new Set(data?.zones.map((zone) => zone.zoneId) ?? []);
  const inactiveZones = [...new Map(assignments
    .flatMap((assignment) => assignment.zones)
    .filter((zone) => !activeZoneIds.has(zone.zoneId))
    .map((zone) => [zone.zoneId, zone])).values()];
  // Active Work Shifts, plus inactive ones still used this week, earliest first.
  const rows = (data?.workShifts ?? [])
    .filter((t) => t.status === 'ACTIVE' || assignments.some((a) => a.shiftId === t.shiftId))
    .sort((a, b) => a.startTime.localeCompare(b.startTime));
  const openRoster = (shift: WorkShift, workDate: string, onlyGaps = false) => {
    setRosterFilters({ floor: '', onlyGaps });
    setEditing({ kind: 'roster', shift, workDate });
  };
  // Targets guide planning. Publishing still uses the store's minimum zone coverage.
  const planningCoverage = useMemo(() => {
    const targets = data?.schedule.requirements ?? [];
    return (data?.schedule.coverage ?? []).map(zone => {
      const roles = targets.filter(r => r.workDate === zone.workDate && r.shiftId === zone.shiftId && r.zoneId === zone.zoneId);
      if (!roles.length) return zone;
      return { ...zone, roles, minStaff: Math.max(zone.minStaff, roles.reduce((n, r) => n + r.requiredStaff, 0)),
        belowMinimum: zone.belowMinimum || roles.some(r => r.planned < r.requiredStaff) };
    });
  }, [data?.schedule]);
  const coverageForEditing = editing && 'shift' in editing && data
    ? coverageForSlot(planningCoverage, editing.shift.shiftId, editing.workDate) : [];
  const upcomingGaps = data?.schedule.coverage.filter((zone) => {
    const shift = rows.find((item) => item.shiftId === zone.shiftId);
    return zone.belowMinimum && shift?.status === 'ACTIVE' && !assignmentWindowClosed(zone.workDate, shift.startTime, now);
  }) ?? [];
  const shortSlots = [...new Map(upcomingGaps.map((zone) => [`${zone.workDate}|${zone.shiftId}`, zone])).values()]
    .sort((a, b) => a.workDate.localeCompare(b.workDate) ||
      (rows.find((shift) => shift.shiftId === a.shiftId)?.startTime ?? '').localeCompare(rows.find((shift) => shift.shiftId === b.shiftId)?.startTime ?? ''));
  const firstGap = shortSlots[0];
  const viewFirstGap = () => {
    const shift = rows.find(item => item.shiftId === firstGap?.shiftId);
    if (shift) openRoster(shift, firstGap.workDate, true);
  };
  const futureDrafts = assignments.filter(a => a.status === 'DRAFT' && Date.parse(a.startsAt) > now.getTime());
  const lateDrafts = futureDrafts.filter(a => Date.parse(a.startsAt) - ASSIGNMENT_NOTICE_MS <= now.getTime());
  function requestPublish() {
    setNow(new Date());
    setNotice('');
    setEditing({ kind: 'publish' });
  }
  const changeWeek = (nextWeek: string) => {
    setHighlightWeek('');
    setNotice(''); setEditing(null);
    const next = new URLSearchParams(search);
    next.set('date', nextWeek);
    setSearch(next, { replace: true });
  };

  const actions = (
    <div className={s.weekToolbar}>
      <div className={s.weekNav}>
        <Button variant="secondary" aria-label="Previous week" onClick={() => changeWeek(addDays(week, -7))}>‹</Button>
        <span className={s.weekLabel}>{longDayLabel(week)} – {longDayLabel(to)}</span>
        <Button variant="secondary" aria-label="Next week" onClick={() => changeWeek(addDays(week, 7))}>›</Button>
        <Button variant="secondary" onClick={() => changeWeek(weekStart(new Date()))}>This week</Button>
      </div>
      <div className={s.weekButtons}>
        {!completed && <Button variant="secondary" disabled={!data || !rows.some(row => row.status === 'ACTIVE')}
          onClick={() => setEditing({ kind: 'suggest' })}>Suggest assignments</Button>}
        {!completed && <Button disabled={!data || (!futureDrafts.length && !firstGap)} onClick={requestPublish}>
          Publish schedule
        </Button>}
      </div>
    </div>
  );

  return (
    <ManagerLayout title="Schedule" actions={actions}>
      <div className={s.page}>
        {notice && <p className={s.success} role="status">{notice}</p>}
        {loadError ? (
          <div className={s.error} role="alert">{loadError} <Button variant="secondary" onClick={() => refresh()}>Retry</Button></div>
        ) : !data ? (
          <p className={s.note} role="status">Loading the schedule…</p>
        ) : (
          <>
            {!!data.schedule.requirements?.length && <StaffingTargets rows={data.schedule.requirements} shifts={data.workShifts} refresh={() => refresh()}
              onRoster={target => {
                const shift = rows.find(row => row.shiftId === target.shiftId);
                if (shift) openRoster(shift, target.workDate);
              }} />}
            {inactiveZones.length > 0 && (
              <p className={s.warning} role="status">
                Published assignments in this week still reference inactive {inactiveZones.length === 1 ? 'Zone' : 'Zones'}: {inactiveZones.map((zone) => zone.zoneName).join(', ')}.
                {' '}They remain visible as schedule history, but cannot be selected for new assignments. Update or remove future assignments that still use them.
              </p>
            )}
            <Card className={`${s.weekPlan} ${completed ? s.completedWeek : ''}`}>
              <div className={s.weekHeading}>
                <CardHeader title="Week plan" />
                {completed && <Badge tone="neutral">Week ended</Badge>}
              </div>
              {completed ? <p className={s.weekHistory}>This week has ended. Open a roster to review its assignments.</p> : firstGap && (
                <button type="button" className={s.staffingNotice} onClick={viewFirstGap}>{shortSlots.length} {shortSlots.length === 1 ? 'shift needs' : 'shifts need'} staff <span>View first →</span></button>
              )}
              {rows.length === 0 ? (
                <p className={s.note}>No Work Shifts are configured for this week. <Link className={s.back} to="/manager/shifts">Configure or copy Work Shifts</Link> first.</p>
              ) : (
                <div className={`${s.gridWrap} ${s.weekGridWrap}`}>
                  <table className={s.grid}>
                    <thead>
                      <tr>
                        <th className={s.shiftHead}>Work Shift</th>
                        {days.map((d) => <th key={d} className={d === today ? s.today : undefined}>{dayLabel(d)}{d === today ? ' · today' : ''}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((shift) => (
                        <tr key={shift.shiftId}>
                          <td>
                            <div className={s.shiftTitle}>
                              <span className={s.shiftName}>{shift.name}</span>
                              {shift.status !== 'ACTIVE' && <Badge tone="neutral">Inactive</Badge>}
                            </div>
                            <div className={s.shiftTime}>{clock(shift.startTime)}–{clock(shift.endTime)} · {shift.hours} h</div>
                          </td>
                          {days.map((day) => {
                            const people = assignments.filter((a) => a.shiftId === shift.shiftId && a.workDate === day);
                            const pending = people.filter(person => person.pendingSwapRequestId);
                            const coverage = coverageForSlot(planningCoverage, shift.shiftId, day);
                            const zoneCount = new Set([
                              ...coverage.map((zone) => zone.zoneId),
                              ...people.flatMap((person) => person.zones.map((zone) => zone.zoneId)),
                            ]).size;
                            const gapCount = coverage.filter((zone) => zone.belowMinimum).length;
                            const missing = highlightWeek === week
                              ? upcomingGaps.filter(zone => zone.shiftId === shift.shiftId && zone.workDate === day) : [];
                            const overdue = highlightWeek === week && lateDrafts.some(a => a.shiftId === shift.shiftId && a.workDate === day);
                            const draftCount = people.filter((person) => person.status === 'DRAFT').length;
                            const summary = `${people.length} staff · ${zoneCount} ${zoneCount === 1 ? 'zone' : 'zones'}`;
                            const gapLabel = `${gapCount} ${gapCount === 1 ? 'zone' : 'zones'} below minimum`;
                            const draftLabel = `${draftCount} ${draftCount === 1 ? 'draft' : 'drafts'}`;
                            const past = day < today;
                            return (
                              <td key={day} className={past ? s.past : undefined}>
                                <div className={s.cell}>
                                  {(people.length > 0 || zoneCount > 0) && (
                                    <button type="button" className={missing.length || overdue ? `${s.slotSummary} ${s.blockedSlot}` : s.slotSummary}
                                      onClick={() => openRoster(shift, day, !!missing.length && !overdue)}
                                      aria-haspopup="dialog"
                                      aria-label={[`View roster for ${shift.name} on ${dayLabel(day)}`, summary, gapCount > 0 && gapLabel, draftCount > 0 && draftLabel,
                                        overdue && 'Past deadline', ...missing.map(zone => zone.zoneName)].filter(Boolean).join(', ')}>
                                      <span className={s.slotSummaryLine}>
                                        <strong>{people.length} staff</strong><span aria-hidden="true">›</span>
                                      </span>
                                      {zoneCount > 0 && <span className={gapCount > 0 && !completed ? s.coveragePending : s.rosterCount}>{zoneCount - gapCount}/{zoneCount} zones covered</span>}
                                      {overdue && <strong className={s.missingZones}>Past deadline</strong>}
                                      {missing.length > 0 && <span className={s.missingZones}>
                                        {missing.slice(0, 2).map(zone => zone.zoneName).join(', ')}
                                        {missing.length > 2 && ` +${missing.length - 2} more`}
                                      </span>}
                                      {draftCount > 0 && <span className={s.draftCount}>{draftLabel}</span>}
                                    </button>
                                  )}
                                  {pending.map(person => {
                                    const id = person.pendingSwapRequestId!;
                                    const change = changes?.get(id);
                                    const next = change?.requesterShift.shiftAssignmentId === person.shiftAssignmentId
                                      ? change.target : change?.requester;
                                    return (
                                      <Link key={person.shiftAssignmentId} className={s.pendingChange} state={{ requestOverlay: true }} to={requestLink(search, id)}>
                                        <strong>{change ? change.type === 'SWAP' ? 'Swap' : 'Cover' : 'Change'} pending</strong>
                                        <span>{person.fullName}{next && ` → ${next.fullName}`}</span>
                                      </Link>
                                    );
                                  })}
                                </div>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </>
        )}
      </div>
      {editing?.kind === 'publish' && data && (
        <PublishDialog week={week} weekEnd={to} current={data} now={now}
          onClose={failed => {
            if (failed) setHighlightWeek(week);
            if (failed) setReload(n => n + 1);
            setEditing(null);
          }}
          onDone={({ published, notified }) => {
            setHighlightWeek('');
            const result = published
              ? `Published ${published} ${published === 1 ? 'assignment' : 'assignments'}. Notified ${notified} staff.`
              : 'No new assignments published.';
            refresh(result);
          }} />
      )}
      {editing?.kind === 'suggest' && <AssignmentSuggestionsDialog week={week} onClose={() => setEditing(null)} onDone={refresh} />}
      {editing?.kind === 'assign' && data && (
        <AssignmentDialog shiftId={editing.shift.shiftId} title={`Assign · ${editing.shift.name} · ${longDayLabel(editing.workDate)}`}
          now={now} deadline={assignmentDeadline(editing.workDate, editing.shift.startTime)}
          workDate={editing.workDate} zones={data.zones} coverage={coverageForEditing} initialZoneId={editing.initialZoneId}
          onClose={() => setEditing({ ...editing, kind: 'roster' })}
          onDone={(name) => refresh(`${name} added as a draft. Publish to notify them.`, { ...editing, kind: 'roster' })} />
      )}
      {editing?.kind === 'roster' && data && (
        <ShiftRosterDialog slot={editing} now={now}
          people={assignments.filter((person) => person.shiftId === editing.shift.shiftId && person.workDate === editing.workDate)}
          coverage={coverageForSlot(planningCoverage, editing.shift.shiftId, editing.workDate)}
          activeZoneIds={activeZoneIds} zones={data.zones} filters={rosterFilters} onFilters={setRosterFilters} onClose={() => setEditing(null)}
          onAssign={(zoneId) => setEditing({ ...editing, kind: 'assign', initialZoneId: zoneId })}
          onSelect={(assignment) => setEditing({ ...editing, kind: 'edit', assignment })} />
      )}
      {editing?.kind === 'edit' && data && (
        <AssignmentDialog shiftId={editing.assignment.shiftId} assignment={editing.assignment}
          now={now} deadline={assignmentDeadline(editing.workDate, editing.shift.startTime)}
          title={`${editing.assignment.shiftName} · ${longDayLabel(editing.assignment.workDate)}`}
          workDate={editing.assignment.workDate} zones={data.zones} coverage={coverageForEditing}
          onSwap={() => setEditing({ ...editing, kind: 'swap' })}
          onClose={() => setEditing({ kind: 'roster', shift: editing.shift, workDate: editing.workDate })}
          onDone={(name) => refresh(`${name}'s shift was updated.`, { kind: 'roster', shift: editing.shift, workDate: editing.workDate })} />
      )}
      {editing?.kind === 'swap' && (
        <DirectSwapDialog initialWeek={week} initialAssignmentId={editing.assignment.shiftAssignmentId}
          onClose={() => setEditing({ ...editing, kind: 'edit' })} onDone={refresh} />
      )}
      <SwapRequestDetail onChanged={() => refresh()} />
    </ManagerLayout>
  );
}

type RosterGroup = { name: string; coverage?: ZoneCoverage & { roles?: ScheduleView['requirements'] }; people: ScheduledShift[] };

function ShiftRosterDialog({ slot, now, people, coverage, activeZoneIds, zones, filters, onFilters, onClose, onSelect, onAssign }: {
  now: Date;
  slot: ShiftSlot; people: ScheduledShift[]; coverage: ZoneCoverage[]; activeZoneIds: Set<string>;
  onClose: () => void; onSelect: (assignment: ScheduledShift) => void;
  onAssign: (zoneId: string) => void; zones: StoreZone[]; filters: RosterFilters; onFilters: (filters: RosterFilters) => void;
}) {
  const groups = new Map<string | null, RosterGroup>();
  const closed = assignmentWindowClosed(slot.workDate, slot.shift.startTime, now);
  for (const zone of coverage) {
    groups.set(zone.zoneId, { name: zone.zoneName, coverage: zone, people: [] });
  }
  for (const person of people) {
    const zones = person.zones.length ? person.zones : [{ zoneId: null, zoneName: 'No zone' }];
    for (const zone of zones) {
      const group = groups.get(zone.zoneId) ?? { name: zone.zoneName, people: [] };
      group.people.push(person);
      groups.set(zone.zoneId, group);
    }
  }
  const orderedGroups = [...groups].sort(([leftId, left], [rightId, right]) =>
    Number(!!right.coverage?.belowMinimum) - Number(!!left.coverage?.belowMinimum)
    || Number(leftId === null) - Number(rightId === null)
    || left.name.localeCompare(right.name));
  const zoneFloors = new Map(zones.map((zone) => [zone.zoneId, zone.floorId]));
  const floors = [...new Map(zones.filter((zone) => zone.floorId).map((zone) => [zone.floorId!, zone.floorName ?? 'Floor'])).entries()];
  const visible = orderedGroups.filter(([zoneId, group]) =>
    (!filters.floor || (zoneId !== null && zoneFloors.get(zoneId) === filters.floor)) && (!filters.onlyGaps || group.coverage?.belowMinimum));

  return (
    <Dialog title={`Roster · ${slot.shift.name} · ${longDayLabel(slot.workDate)}`}
      className={s.rosterDialog} busy={false} onClose={onClose}>
      <p className={closed ? s.error : s.note} role={closed ? 'alert' : undefined}>
        {closed ? 'Assignments are locked. Deadline:' : 'Assignment deadline:'}{' '}
        {dateTime(assignmentDeadline(slot.workDate, slot.shift.startTime))}
      </p>
      <div className={s.rosterFilters}>
        <label>Floor<select value={filters.floor} onChange={(event) => onFilters({ ...filters, floor: event.target.value })}>
          <option value="">All floors</option>{floors.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <label className={s.checkRow}><input type="checkbox" checked={filters.onlyGaps} onChange={(event) => onFilters({ ...filters, onlyGaps: event.target.checked })} />Needs staff only</label>
      </div>
      <div className={s.rosterList}>
        {visible.map(([zoneId, group]) => {
          const minStaff = group.coverage?.minStaff ?? 0;
          const planned = group.coverage?.planned ?? group.people.length;
          const inactive = zoneId !== null && !activeZoneIds.has(zoneId);
          return (
            <section key={zoneId ?? 'unassigned'} className={group.coverage?.belowMinimum ? `${s.rosterGroup} ${s.blockedSlot}` : s.rosterGroup}>
              <div className={s.rosterGroupHeader}>
                <h3>{group.name}{inactive ? ' (inactive)' : ''}</h3>
                <span className={group.coverage?.belowMinimum ? s.coverageGap : s.rosterCount}
                  title={group.coverage ? `${planned} planned, ${group.coverage.published} published` : undefined}>
                  {minStaff > 0 ? `${planned} of ${minStaff} staff` : `${planned} staff`}
                  {group.coverage?.belowMinimum && (group.coverage.roles ? ' · Target unmet' : ' · Below minimum')}
                </span>
              </div>
              {group.coverage?.roles?.map(role => <span key={role.id} className={role.planned < role.requiredStaff ? s.coverageGap : s.rosterCount}>
                {role.specialty} · {role.planned}/{role.requiredStaff} planned
              </span>)}
              {zoneId !== null && !inactive && slot.shift.status === 'ACTIVE' && !closed && (
                <Button variant="secondary" className={s.rosterAssign} aria-label={`Assign staff to ${group.name}`} onClick={() => onAssign(zoneId)}>Assign</Button>
              )}
              {group.people.length > 0 ? (
                <ul className={s.rosterPeople}>
                  {group.people.map((person) => (
                    <li key={person.shiftAssignmentId}>
                      <button type="button" className={s.rosterPerson} onClick={() => onSelect(person)} aria-haspopup="dialog">
                        <strong>{person.fullName}</strong>{' '}
                        <span className={s.rosterPersonStatus}>
                          {person.status === 'DRAFT' && <><span className={s.draftCount}>Draft</span>{' '}</>}
                          {person.pendingSwapRequestId && <><span className={s.draftCount}>Change pending</span>{' '}</>}
                          {person.checkInAt
                            ? <AssignmentCheckIn assignment={person} />
                            : person.status !== 'DRAFT' && <span className={s.rosterCount}>Not checked in</span>}
                          <span className={s.rosterChevron} aria-hidden="true">›</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <p className={s.rosterEmpty}>No staff assigned</p>}
            </section>
          );
        })}
        {!visible.length && <p className={s.note}>{filters.onlyGaps ? 'No Zones need staff in this view. Clear the filter to see all Zones.' : 'No Zones in this view.'}</p>}
      </div>
      <div className={s.formActions}><Button variant="secondary" onClick={onClose}>Close</Button></div>
    </Dialog>
  );
}

function PublishDialog({ week, weekEnd, current, now, onClose, onDone }: {
  week: string; weekEnd: string; current: Loaded; now: Date;
  onClose: (failed: boolean) => void; onDone: (result: PublishResult) => void;
}) {
  const [from, setFrom] = useState(week);
  const [to, setTo] = useState(weekEnd);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const invalid = !from || !to || from > to || to > addDays(from, 30);
  const inWeek = from >= week && to <= weekEnd;
  const remote = !invalid && !inWeek;
  const rangeData = useLoad(remote ? from + '/' + to : '', async signal => {
    if (!remote) return null;
    const weeks: string[] = [];
    for (let start = weekStart(parseDate(from)); start <= to; start = addDays(start, 7)) weeks.push(start);
    const [schedule, shifts] = await Promise.all([
      getSchedule(from, to, signal), Promise.all(weeks.map(start => listWorkShifts(start, signal))),
    ]);
    return { schedule, workShifts: shifts.flat() };
  });
  const data = inWeek ? current : rangeData.data;
  const includes = (date: string) => date >= from && date <= to;
  const drafts = data?.schedule.assignments.filter(a => includes(a.workDate)
    && a.status === 'DRAFT' && Date.parse(a.startsAt) > now.getTime()) ?? [];
  const late = drafts.find(a => Date.parse(a.startsAt) - ASSIGNMENT_NOTICE_MS <= now.getTime());
  const gap = data?.schedule.coverage.find(zone => {
    if (!includes(zone.workDate) || !zone.belowMinimum) return false;
    const shift = data.workShifts.find(row => row.shiftId === zone.shiftId);
    return shift?.status === 'ACTIVE' && !assignmentWindowClosed(zone.workDate, shift.startTime, now);
  });
  const message = error || (invalid ? 'Select 1–31 consecutive days.'
    : remote && rangeData.error ? rangeData.error
    : !data ? ''
    : late ? longDayLabel(late.workDate) + ' · ' + late.shiftName + ' — ' + lateNotice
    : gap ? longDayLabel(gap.workDate) + ' · ' + gap.shiftName + ' · ' + gap.zoneName + ' — ' + missingStaff
    : !drafts.length ? 'No upcoming drafts to publish.' : '');
  const close = () => onClose(!!message);
  async function publish() {
    if (busy || message || !data) return;
    setBusy(true);
    try {
      onDone(await publishSchedule(from, to));
    } catch (reason) {
      const code = reason instanceof ApiError ? reason.code : '';
      setError(code === 'COVERAGE_GAPS' ? missingStaff
        : code === 'SCHEDULE_DEADLINE' ? lateNotice
        : code === 'SCHEDULE_CONFLICT' ? 'Check staff availability, overlapping shifts and working hours.'
        : problem(reason));
      setBusy(false);
    }
  }
  return (
    <Dialog title="Publish schedule" busy={busy} onClose={close}>
      <div className={s.form}>
        <div className={s.publishDates}>
          <label>From<input type="date" disabled={busy} value={from} onChange={e => {
            setError('');
            const start = e.target.value;
            setFrom(start);
            if (start && to < start) setTo(start);
          }} /></label>
          <label>To<input type="date" disabled={busy} value={to} min={from} max={from ? addDays(from, 30) : undefined}
            onChange={e => { setError(''); setTo(e.target.value); }} /></label>
        </div>
        {message ? <p role="alert" className={s.error}>{message}</p> : !data ? <p>Checking schedule…</p>
          : <p>{drafts.length} {drafts.length === 1 ? 'assignment' : 'assignments'} · Notify {new Set(drafts.map(a => a.userId)).size} staff</p>}
      </div>
      <div className={s.formActions}>
        <Button variant="secondary" disabled={busy} onClick={close}>{message ? 'Close' : 'Cancel'}</Button>
        {!message && data && <Button disabled={busy} onClick={() => void publish()}>{busy ? 'Publishing…' : 'Publish'}</Button>}
      </div>
    </Dialog>
  );
}

// Staff options contain failed check descriptions, some phrased as passing conditions.
function assignmentBlocker({ problems, fullName }: StaffOption) {
  const reasons = problems.map(text => text.startsWith(fullName + ' ') ? text.slice(fullName.length + 1) : text);
  if (reasons.includes('is already on this shift.')) return 'Already assigned to this shift.';
  if (reasons.some(text => text.startsWith('has no other shift overlapping '))) return 'Overlaps another shift.';
  if (reasons.some(text => text.startsWith('is not marked unavailable during '))) return 'Marked unavailable.';
  if (reasons.some(text => text.includes('same assigned specialty'))) return 'Specialty mismatch.';
  if (reasons.some(text => text.includes('/8 hours on '))) return 'Exceeds 8 hours per day.';
  if (reasons.some(text => text.includes('/48 hours that week') || text.includes('limit 48 h'))) return 'Exceeds 48 hours per week.';
  return problems[0] || 'Unavailable for this shift.';
}

/** Adds a Staff member to a shift, or changes the person or Zone of an existing one. */
function AssignmentDialog({ shiftId, workDate, title, now, deadline, zones, coverage = [], initialZoneId, assignment, backLabel = 'Back to roster', onSwap, onClose, onDone }: {
  now: Date; deadline: string;
  shiftId: string; workDate: string; title: string; zones: StoreZone[];
  assignment?: ScheduledShift; onSwap?: () => void; onClose: () => void; onDone: (name: string) => void;
  coverage?: ZoneCoverage[]; initialZoneId?: string; backLabel?: string;
}) {
  const [search] = useSearchParams();
  const [options, setOptions] = useState<StaffOption[] | null>(null);
  const [userId, setUserId] = useState(assignment?.userId ?? '');
  const [zoneId, setZoneId] = useState(assignment?.zones[0]?.zoneId ?? initialZoneId ?? (zones.length === 1 ? zones[0].zoneId : ''));
  const [reason, setReason] = useState('');
  const [showReplacement, setShowReplacement] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const deadlinePassed = now.getTime() >= Date.parse(deadline);
  const locked = deadlinePassed || (assignment && !assignment.editable);
  const published = assignment?.status === 'SCHEDULED';
  const showStaff = !published || showReplacement;

  useEffect(() => {
    if (locked || !showStaff) return;
    const controller = new AbortController();
    void getStaffOptions(shiftId, workDate, assignment?.shiftAssignmentId, controller.signal)
      .then((list) => { if (!controller.signal.aborted) setOptions(list); })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setError(problem(reason)); });
    return () => controller.abort();
  }, [shiftId, workDate, assignment?.shiftAssignmentId, locked, showStaff]);

  const replacing = published && showReplacement;
  const targetZone = zones.find(zone => zone.zoneId === (replacing ? assignment.zones[0]?.zoneId : zoneId));
  // An approved target asks for a role, so people with that role come first.
  const needed = replacing ? [] : (coverage as RosterGroup['coverage'][]).find(zone => zone?.zoneId === zoneId)?.roles
    ?.filter(role => role.planned < role.requiredStaff).map(role => role.specialty) ?? [];
  const fits = (option: StaffOption) => !needed.length || needed.includes(option.specialtyName ?? '');
  const outsideCheckout = targetZone && targetZone.zoneType !== 'CHECKOUT';
  const sorted = (options ?? []).filter((option) => !replacing || option.userId !== assignment.userId)
    .map(option => outsideCheckout && option.eligible && (option.specialtyCode === 'SPC-01' || option.specialtyCode === 'CASHIER')
      ? { ...option, eligible: false, problems: ['Cashiers can only be assigned to checkout zones.'] }
      : option)
    .sort((a, b) => Number(b.eligible) - Number(a.eligible) || Number(fits(b)) - Number(fits(a)) || a.fullName.localeCompare(b.fullName));
  const chosen = sorted.find((o) => o.userId === userId);
  const canSave = replacing ? chosen?.eligible && userId !== assignment.userId && reason.trim().length > 0
    : showStaff ? chosen?.eligible : !(assignment?.checkoutOnly && outsideCheckout);
  const coverageByZone = new Map(coverage.map((zone) => [zone.zoneId, zone]));
  const orderedZones = [...zones].sort((a, b) => Number(!!coverageByZone.get(b.zoneId)?.belowMinimum) - Number(!!coverageByZone.get(a.zoneId)?.belowMinimum) || a.name.localeCompare(b.name));
  const zonePicker = !replacing && <label>
    Zone
    <select value={zoneId} onChange={(event) => setZoneId(event.target.value)} disabled={busy || zones.length === 0}>
      <option value="" disabled>Choose a zone</option>
      {orderedZones.map((zone) => {
        const current = coverageByZone.get(zone.zoneId);
        return <option key={zone.zoneId} value={zone.zoneId} disabled={!showStaff && assignment?.checkoutOnly && zone.zoneType !== 'CHECKOUT'}>{zone.name}{current ? ` — ${current.planned}/${current.minStaff} · ${current.belowMinimum ? 'Needs staff' : 'Covered'}` : ''}{zone.floorName ? ` · ${zone.floorName}` : ''}</option>;
      })}
    </select>
    {zones.length === 0 && <span className={s.note}>No active zones. The Administrator sets them up in Store layout.</span>}
  </label>;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || !canSave) return;
    if (!replacing && !zoneId) return setError('Choose a Zone.');
    setBusy(true);
    setError('');
    try {
      if (replacing) {
        await directShiftChange({ type: 'COVER', requesterShiftAssignmentId: assignment.shiftAssignmentId,
          targetUserId: userId, targetShiftAssignmentId: null, note: reason.trim() });
        onDone(chosen?.fullName ?? 'Staff');
      } else {
        const saved = assignment
          ? await updateAssignment(assignment.shiftAssignmentId, { ...(userId !== assignment.userId ? { userId } : {}), zoneIds: [zoneId] })
          : await assignShift({ userId, shiftId, workDate, zoneIds: [zoneId] });
        onDone(saved.fullName);
      }
    } catch (reason) {
      setError(problem(reason));
      setBusy(false);
    }
  }

  async function cancel() {
    if (!assignment) return;
    setBusy(true);
    setError('');
    try {
      await cancelAssignment(assignment.shiftAssignmentId, reason.trim() || null);
      onDone(assignment.fullName);
    } catch (reason) {
      setError(problem(reason));
      setBusy(false);
    }
  }

  if (locked && !assignment) {
    return <Dialog title={title} busy={false} onClose={onClose}>
      <p className={s.error} role="alert">Assignment deadline passed (24 hours before Shift start).</p>
      <div className={s.formActions}><Button variant="secondary" onClick={onClose}>{backLabel}</Button></div>
    </Dialog>;
  }
  if (locked && assignment) {
    return (
      <Dialog title={title} busy={false} onClose={onClose}>
        <dl className={s.facts}>
          <dt>Staff</dt><dd>{assignment.fullName}</dd>
          <dt>Time</dt><dd>{range(assignment.startsAt, assignment.endsAt)}</dd>
          <dt>Zones</dt><dd>{assignment.zones.map((z) => z.zoneName).join(', ')}</dd>
          <dt>Status</dt><dd>{assignment.status === 'DRAFT' ? 'Draft' : 'Published'}</dd>
          {assignment.status !== 'DRAFT' && (
            <>
              <dt className={s.checkInLabel}>Check-in</dt>
              <dd className={s.checkInValue}>
                {assignment.checkInAt
                  ? <AssignmentCheckIn assignment={assignment} />
                  : <span className={s.notCheckedIn}>Not checked in</span>}
              </dd>
            </>
          )}
        </dl>
        {deadlinePassed && <p className={s.error} role="alert">Assignment deadline passed (24 hours before Shift start).</p>}
        {assignment.pendingSwapRequestId && <p className={s.error} role="alert">A shift change request is pending for this assignment. Resolve it before editing.</p>}
        {assignment.pendingSwapRequestId && <Link className={s.back} state={{ requestOverlay: true }} to={requestLink(search, assignment.pendingSwapRequestId)}>Open request</Link>}
        <div className={s.formActions}><Button variant="secondary" onClick={onClose}>{backLabel}</Button></div>
      </Dialog>
    );
  }

  return (
    <Dialog title={title} busy={busy} onClose={onClose}>
      <form className={s.form} onSubmit={(e) => void save(e)}>
        {published && (
          <>
            <dl className={s.facts}>
              <dt>Staff</dt><dd>{assignment.fullName}</dd>
              {replacing && <><dt>Zone</dt><dd>{assignment.zones.map((zone) => zone.zoneName).join(', ') || 'No zone'}</dd></>}
            </dl>
            <div className={s.tabs}>
              <Button variant="secondary" aria-expanded={showReplacement} disabled={busy} onClick={() => {
                setShowReplacement(!showReplacement);
                setUserId(assignment.userId);
                setReason('');
                setError('');
              }}>Assign replacement</Button>
              <Button variant="secondary" aria-haspopup="dialog" disabled={busy} onClick={onSwap}>Swap two shifts</Button>
            </div>
          </>
        )}
        {zonePicker}
        {!showStaff && assignment?.checkoutOnly && <p className={s.note}>Cashiers can only be assigned to checkout zones.</p>}
        {showStaff && (
        <fieldset className={s.fieldset}>
          <legend>{replacing ? 'Replacement staff member' : 'Staff member'}</legend>
          {replacing && <p className={s.note}>The replacement must have the same specialty as {assignment.fullName}.</p>}
          {!options && !error && <p className={s.note} role="status">Checking who can work this shift…</p>}
          {options && sorted.length === 0 && <p className={s.note}>{replacing ? 'There are no other active Staff accounts.' : 'There are no active Staff accounts.'}</p>}
          <div className={s.options}>
            {sorted.map((o) => (
              <label key={o.userId} className={`${s.option} ${o.userId === userId ? s.selected : ''} ${o.eligible ? '' : s.blocked}`}>
                <input type="radio" name="staff" value={o.userId} checked={o.userId === userId} disabled={!o.eligible || busy}
                  onChange={() => setUserId(o.userId)} />
                <span>
                  <span className={s.optionName}>{o.fullName}</span>
                  {o.specialtyName === null && <span className={s.optionNote}> · No specialty assigned</span>}
                  {o.specialtyName && <span className={s.optionNote}> · {o.specialtyName}</span>}
                  {o.eligible
                    ? <span className={s.optionNote}> · {o.weeklyHoursAfter} / 48 h{o.weeklyHoursAfter > 40 ? ' · high workload' : fits(o) ? ' · recommended' : ''}</span>
                    : <span className={s.optionProblem} style={{ display: 'block' }}>{assignmentBlocker(o)}</span>}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        )}
        {assignment && (
          <label>
            {replacing ? 'Manager assignment reason (required)' : 'Reason if you remove this shift (optional)'}
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Emergency coverage adjustment" required={replacing} disabled={busy} />
          </label>
        )}
        {error && <p className={s.error} role="alert">{error}</p>}
        <div className={assignment ? s.split : s.formActions}>
          {assignment && <Button variant="dangerGhost" disabled={busy} onClick={() => void cancel()}>Remove from shift</Button>}
          <div className={s.actions}>
            <Button variant="secondary" disabled={busy} onClick={onClose}>{assignment ? backLabel : 'Close'}</Button>
            <Button type="submit" disabled={busy || !canSave}>
              {busy ? 'Saving…' : replacing ? 'Assign cover' : assignment ? 'Save changes' : 'Add as draft'}
            </Button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}
