import { useState } from 'react';
import { ApiError } from '../../api/client';
import { applyAssignmentSuggestions, applyWorkShiftPeriod, previewWorkShiftPeriod, suggestAssignments,
  type AssignmentSuggestions, type WorkShiftPeriodPreview, type WorkShiftPeriodRequest } from '../../api/planning';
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

export function AssignmentSuggestionsDialog({ week, onClose, onDone }: {
  week: string; onClose: () => void; onDone: (message: string) => void;
}) {
  const [preview, setPreview] = useState<AssignmentSuggestions | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [onlyGaps, setOnlyGaps] = useState(false);
  async function generate() {
    setBusy(true); setError(''); setPreview(null);
    try { setPreview(await suggestAssignments(week)); }
    catch (reason) { setError(problem(reason)); }
    finally { setBusy(false); }
  }
  async function apply() {
    if (!preview) return;
    setBusy(true); setError('');
    try {
      const result = await applyAssignmentSuggestions(week, preview.fingerprint);
      onDone(`Added ${result.created} draft assignment${result.created === 1 ? '' : 's'}. ${result.remainingGaps} Zone shift${result.remainingGaps === 1 ? '' : 's'} still ${result.remainingGaps === 1 ? 'needs' : 'need'} staff.`);
    } catch (reason) {
      setError(problem(reason));
      if (reason instanceof ApiError && reason.code === 'PLANNING_PREVIEW_CHANGED') setPreview(null);
    } finally { setBusy(false); }
  }
  return <Dialog title="Suggest assignments" busy={busy} onClose={onClose} className={t.dialog}>
    <div className={s.form}>
      <div className={t.content}>
      <p className={s.note}>{longDayLabel(week)} – {longDayLabel(addDays(week, 6))}. Review suggestions before applying as drafts.</p>
      <details className={t.ruleDetails}>
        <summary>Scheduling rules</summary>
        <ul className={t.rules}>
          <li>Cashiers: Checkout only, with priority there. Other specialties: any Zone.</li>
          <li>Prefer fewer weekly hours. No overlap or leave; max 8 h/day and 48 h/week.</li>
          <li>Keep existing assignments. Plan before the 24-hour deadline; Publish separately.</li>
        </ul>
      </details>
      <Button variant="secondary" disabled={busy} onClick={() => void generate()}>{busy && !preview ? 'Preparing…' : preview ? 'Regenerate suggestions' : 'Generate suggestions'}</Button>
      {preview && <>
        <div className={t.summary}><strong>{preview.assignments.length} proposed assignments</strong><span className={preview.gaps.length > 0 ? t.exceptionText : undefined}>{preview.gaps.length} Zone shifts still need staff</span></div>
        {preview.assignments.length === 0 && preview.gaps.length > 0 && <p className={s.error} role="alert">No eligible Staff. Check Unfilled and adjust staffing.</p>}
        <div className={t.tabs}><Button variant={onlyGaps ? 'secondary' : 'primary'} onClick={() => setOnlyGaps(false)}>Suggestions ({preview.assignments.length})</Button>
          <Button variant={onlyGaps ? 'primary' : 'secondary'} onClick={() => setOnlyGaps(true)}>Unfilled ({preview.gaps.length})</Button></div>
        <div className={t.results}>{onlyGaps ? preview.gaps.length === 0 ? <p className={s.note}>All upcoming Zone shifts are covered by existing assignments and these suggestions.</p>
          : <table className={s.table}><thead><tr><th>Day / shift</th><th>Zone</th><th>Reason</th></tr></thead><tbody>{preview.gaps.map(g =>
            <tr key={`${g.workDate}-${g.shiftId}-${g.zoneId}`}><td>{longDayLabel(g.workDate)}<small className={t.detail}>{g.shiftName}</small></td><td>{g.zoneName}</td><td className={t.exceptionText}>{g.reason}</td></tr>)}</tbody></table>
          : preview.assignments.length === 0 ? <p className={s.note}>No new assignments could be suggested. Review the Unfilled tab or adjust existing drafts in Schedule.</p>
          : <table className={s.table}><thead><tr><th>Day / shift</th><th>Zone</th><th>Staff</th><th>Week hours after</th></tr></thead><tbody>{preview.assignments.map(a =>
            <tr key={`${a.workDate}-${a.shiftId}-${a.zoneId}`}><td>{longDayLabel(a.workDate)}<small className={t.detail}>{a.shiftName}</small></td><td>{a.zoneName}</td>
              <td><strong>{a.fullName}</strong><small className={t.detail}>{a.specialtyName}</small></td><td>{a.weeklyHoursAfter} / 48 h</td></tr>)}</tbody></table>}</div>
      </>}
      {error && <p className={s.error} role="alert">{error}</p>}
      </div>
      <div className={s.formActions}><Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button disabled={busy || !preview?.assignments.length} onClick={() => void apply()}>{busy && preview ? 'Saving…' : 'Apply as drafts'}</Button></div>
    </div>
  </Dialog>;
}
