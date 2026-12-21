import { useState } from 'react';
import { useLoad } from './useLoad';
import { ApiError } from '../../api/client';
import { applyAssignmentSuggestions, applyWorkShiftPeriod, previewWorkShiftPeriod, suggestAssignments,
  type WorkShiftPeriodPreview, type WorkShiftPeriodRequest } from '../../api/planning';
import { Dialog } from '../../components/Dialog';
import { Badge, Button } from '../../components/ui';
import { addDays, clock, isoDate, longDayLabel, parseDate, problem, weekStart } from './dates';
import s from './manager.module.css';
import t from './PlanningTools.module.css';

export function WorkShiftPeriodDialog({ sourceWeek, onClose, onDone }: {
  sourceWeek: string; onClose: () => void; onDone: (message: string) => void;
}) {
  const [today] = useState(() => isoDate(new Date()));
  const initialPeriod = sourceWeek <= today && today <= addDays(sourceWeek, 6) ? today : sourceWeek;
  const [source, setSource] = useState(sourceWeek);
  const [kind, setKind] = useState<'MONTH' | 'QUARTER'>('MONTH');
  const [month, setMonth] = useState(initialPeriod.slice(0, 7));
  const [year, setYear] = useState(parseDate(initialPeriod).getFullYear());
  const [quarter, setQuarter] = useState(Math.floor(parseDate(initialPeriod).getMonth() / 3) + 1);
  const [preview, setPreview] = useState<WorkShiftPeriodPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request: WorkShiftPeriodRequest = { sourceWeekStart: source, kind,
    year: kind === 'MONTH' ? Number(month.split('-')[0]) : year,
    period: kind === 'MONTH' ? Number(month.split('-')[1]) : quarter };
  function changePeriod(update: () => void) { update(); setPreview(null); setError(''); }
  async function generate() {
    setBusy(true); setError(''); setPreview(null);
    try { setPreview(await previewWorkShiftPeriod(request)); }
    catch (reason) { setError(problem(reason)); }
    finally { setBusy(false); }
  }
  async function apply() {
    if (!preview) return;
    setBusy(true); setError('');
    try {
      const result = await applyWorkShiftPeriod(request, preview.fingerprint);
      onDone(`Created ${result.createdShifts} Work Shifts across ${result.createdWeeks} week${result.createdWeeks === 1 ? '' : 's'}. ${result.skippedWeeks} week${result.skippedWeeks === 1 ? '' : 's'} kept unchanged.`);
    } catch (reason) {
      setError(problem(reason));
      if (reason instanceof ApiError && reason.code === 'PLANNING_PREVIEW_CHANGED') setPreview(null);
    } finally { setBusy(false); }
  }
  const count = preview?.weeks.filter(w => w.action === 'CREATE').length ?? 0;
  const skipped = preview?.weeks.filter(w => w.action !== 'CREATE') ?? [];
  const allPast = skipped.length > 0 && skipped.every(w => w.reason === 'Week has ended');
  return <Dialog title="Create Work Shifts for a period" busy={busy} onClose={onClose} className={t.dialog}>
    <div className={s.form}>
      <div className={t.content}>
      <p className={s.note}>Copy shift times. Assign Staff in Schedule.</p>
      <div className={t.fields}>
        <label>Source week<input type="date" value={source} disabled={busy} onChange={e => changePeriod(() => setSource(e.target.value ? weekStart(parseDate(e.target.value)) : ''))} /></label>
        <label>Period<select value={kind} disabled={busy} onChange={e => changePeriod(() => setKind(e.target.value as 'MONTH' | 'QUARTER'))}>
          <option value="MONTH">Month</option><option value="QUARTER">Quarter</option>
        </select></label>
        {kind === 'MONTH' ? <label>Month<input type="month" value={month} disabled={busy} onChange={e => changePeriod(() => setMonth(e.target.value))} /></label>
          : <><label>Year<input type="number" min="1" max="9998" value={year} disabled={busy} onChange={e => changePeriod(() => setYear(Number(e.target.value)))} /></label>
            <label>Quarter<select value={quarter} disabled={busy} onChange={e => changePeriod(() => setQuarter(Number(e.target.value)))}>
              {[1, 2, 3, 4].map(q => <option key={q} value={q}>Q{q}</option>)}
            </select></label></>}
      </div>
      <Button variant="secondary" disabled={busy || !source || (kind === 'MONTH' && !month) || !request.year} onClick={() => void generate()}>
        {busy && !preview ? 'Preparing…' : 'Preview weeks'}
      </Button>
      {preview && <>
        {skipped.length > 0 && <p className={`${s.error} ${t.exception}`} role={count === 0 ? 'alert' : 'status'}>
          {count === 0
            ? allPast ? 'This period has ended. Choose a current or future period.' : 'No new weeks to create. Choose another period.'
            : `${skipped.length} week${skipped.length === 1 ? '' : 's'} skipped. See reasons below.`}
        </p>}
        {count > 0 && <>
          <div className={t.summary}><strong>{count} week{count === 1 ? '' : 's'} to create</strong><span>{preview.sourceShifts.length} shifts per week</span></div>
          <p className={s.note}>{longDayLabel(preview.from)} – {longDayLabel(preview.to)}. Full Monday–Sunday weeks.</p>
          <div className={t.chips}>{preview.sourceShifts.map(shift => <span key={shift.shiftId}>{shift.name} · {clock(shift.startTime)}–{clock(shift.endTime)}</span>)}</div>
        </>}
        {!(count === 0 && allPast) && <div className={t.results}><table className={s.table}>
          <thead><tr><th>Week</th><th>Action</th></tr></thead>
          <tbody>{preview.weeks.map(w => <tr key={w.weekStart}><td>{longDayLabel(w.weekStart)} – {longDayLabel(addDays(w.weekStart, 6))}</td>
            <td>{w.action === 'CREATE' ? <Badge tone="success">Create</Badge> : <div className={t.skippedWeek}><Badge tone="danger">Skipped</Badge><span className={t.exceptionText}>{w.reason ?? 'This week cannot be created.'}</span></div>}</td></tr>)}</tbody>
        </table></div>}
      </>}
      {error && <p className={s.error} role="alert">{error}</p>}
      </div>
      <div className={s.formActions}><Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button disabled={busy || count === 0} onClick={() => void apply()}>{busy && preview ? 'Creating…' : 'Create Work Shifts'}</Button></div>
    </div>
  </Dialog>;
}

function remaining(count: number) {
  return count === 1 ? '1 spot still needs staff.' : `${count} spots still need staff.`;
}

export function AssignmentSuggestionsDialog({ week, onClose, onDone }: {
  week: string; onClose: () => void; onDone: (message: string) => void;
}) {
  const [revision, setRevision] = useState(0);
  const { data: preview, loading, error: loadError } = useLoad(`${week}|${revision}`, () => suggestAssignments(week));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [onlyGaps, setOnlyGaps] = useState(false);
  const gaps = preview?.gaps.length ?? 0;
  const showGaps = gaps > 0 && (onlyGaps || !preview?.assignments.length);
  function retry() {
    setStale(false); setError(''); setOnlyGaps(false); setRevision(n => n + 1);
  }
  async function apply() {
    if (!preview) return;
    setBusy(true); setError('');
    try {
      const result = await applyAssignmentSuggestions(week, preview.fingerprint);
      onDone(`Saved ${result.created} draft ${result.created === 1 ? 'assignment' : 'assignments'}. ${result.remainingGaps ? remaining(result.remainingGaps) : 'Review the schedule before publishing.'}`);
    } catch (reason) {
      setError(problem(reason));
      if (reason instanceof ApiError && reason.code === 'PLANNING_PREVIEW_CHANGED') setStale(true);
    } finally { setBusy(false); }
  }
  return <Dialog title="Suggest assignments" busy={busy} onClose={onClose} className={t.dialog}>
    <div className={s.form}>
      <div className={t.content}>
        <div className={t.previewInfo}>
          <strong>{longDayLabel(week)} – {longDayLabel(addDays(week, 6))}</strong>
          {preview?.assignments.some(a => a.additional) && <span>{preview.assignments.filter(a => a.additional).length} extra for staffing targets</span>}
          {loading && <span role="status">Finding available staff…</span>}
        </div>
        {(loadError || error) && <p className={s.error} role="alert">{loadError || error}</p>}
        {(loadError || stale) && <Button onClick={retry}>Generate suggestions</Button>}
        {preview && !stale && <>
          {!!gaps && !!preview.assignments.length && <div className={t.tabs}>
            <Button aria-pressed={!showGaps} variant={showGaps ? 'secondary' : 'primary'} onClick={() => setOnlyGaps(false)}>Suggestions</Button>
            <Button aria-pressed={showGaps} variant={showGaps ? 'primary' : 'secondary'} onClick={() => setOnlyGaps(true)}>Unfilled</Button>
          </div>}
          {(showGaps || !!preview.assignments.length) && <div key={String(showGaps)} className={t.results}>{showGaps
          ? <table className={s.table}><thead><tr><th>Day / shift</th><th>Zone</th><th>Reason</th></tr></thead><tbody>{preview.gaps.map(g =>
            <tr key={`${g.workDate}-${g.shiftId}-${g.zoneId}-${g.reason}`}><td>{longDayLabel(g.workDate)}<small className={t.detail}>{g.shiftName}</small></td><td>{g.zoneName}</td><td className={t.exceptionText}>{g.reason}</td></tr>)}</tbody></table>
          : <table className={s.table}><thead><tr><th>Day / shift</th><th>Zone</th><th>Staff</th><th>Weekly hours incl. shift</th></tr></thead><tbody>{preview.assignments.map(a =>
            <tr key={`${a.workDate}-${a.shiftId}-${a.zoneId}-${a.userId}`}><td>{longDayLabel(a.workDate)}<small className={t.detail}>{a.shiftName}</small></td><td>{a.zoneName}</td>
              <td><strong>{a.fullName}</strong><small className={t.detail}>{a.specialtyName}{a.additional && ' · Extra coverage'}</small></td><td>{a.weeklyHoursAfter} / 48 h</td></tr>)}</tbody></table>}</div>}
          {!gaps && !preview.assignments.length && <p>No suggestions for this week.</p>}
        </>}
      </div>
      <div className={s.formActions}><Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button disabled={busy || stale || !preview?.assignments.length} onClick={() => void apply()}>{busy && preview ? 'Saving…' : 'Apply as drafts'}</Button></div>
    </div>
  </Dialog>;
}
