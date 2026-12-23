import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiFetch } from '../../api/client';
import { getSchedule, listWorkShifts, type Requirement, type WorkShift } from '../../api/planning';
import { Button, Card, Chip } from '../../components/ui';
import { Dialog } from '../../components/Dialog';
import { addDays, isoDate, longDayLabel, parseDate, problem, weekStart } from './dates';
import s from '../Recommendations.module.css';
import styles from './Staffing.module.css';

type Option = { zoneId: string; zoneName: string; specialtyId: string; specialty: string; capacity: number | null; checkout: boolean };

const fulfilled = (target: Requirement) => target.published >= target.requiredStaff;
const understaffed = (target: Requirement) => target.progress === 'UNDERSTAFFED' || (target.published > 0 && !fulfilled(target));
const targetPath = (id: string) => '/api/schedule/requirements/' + encodeURIComponent(id);
const updateTarget = (target: Requirement, requiredStaff: number) => apiFetch(targetPath(target.id), {
  method: 'PATCH', body: JSON.stringify({ requiredStaff, expectedRequiredStaff: target.requiredStaff }),
});

export function PlanStaffing({ id, zone, coverage, hour }: { id: string; zone: string; coverage: boolean; hour?: number | null }) {
  const [open, setOpen] = useState(false);
  return <><Button onClick={() => setOpen(true)}>Plan staffing</Button>
    {open && <StaffingForm id={id} zone={zone} coverage={coverage} hour={hour} close={() => setOpen(false)} />}</>;
}

function StaffingForm({ id, zone, coverage, hour, close }: {
  id: string; zone: string; coverage: boolean; hour?: number | null; close: () => void;
}) {
  const navigate = useNavigate();
  const [today] = useState(() => isoDate(new Date()));
  const [date, setDate] = useState(() => addDays(weekStart(new Date()), 7));
  const week = date ? weekStart(parseDate(date)) : '';
  const [options, setOptions] = useState<Option[]>();
  const [shifts, setShifts] = useState<WorkShift[]>();
  const [shiftId, setShift] = useState('');
  const [selected, select] = useState(0);
  const [targets, setTargets] = useState<Requirement[]>([]);
  const [input, setInput] = useState<string>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const option = options?.[selected];
  const capacity = option?.capacity;
  const slotTargets = targets.filter(r => r.workDate === date && r.shiftId === shiftId);
  const target = slotTargets.find(r => r.zoneId === option?.zoneId && r.specialtyId === option.specialtyId);
  const conflict = target ? target.recommendationId !== id : slotTargets.some(r => r.recommendationId === id);
  const locked = target && fulfilled(target);
  const count = input ?? String(target?.requiredStaff ?? 1);

  useEffect(() => {
    if (!week) return;
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all([apiFetch<Option[]>('/api/manager/recommendations/staffing-options', { signal }), listWorkShifts(week, signal),
      getSchedule(week, addDays(week, 6), signal)])
      .then(([choices, rows, schedule]) => {
        if (signal.aborted) return;
        const possible = choices.filter(o => o.zoneId === zone || (coverage && o.checkout))
          .sort((a, b) => Number(b.zoneId === zone) - Number(a.zoneId === zone)
            || Number(a.capacity === 1) - Number(b.capacity === 1));
        const active = rows.filter(row => row.status === 'ACTIVE');
        const preferred = hour == null ? undefined : active.find(row => {
          const minutes = (time: string) => +time.slice(0, 2) * 60 + +time.slice(3, 5);
          const start = minutes(row.startTime), end = minutes(row.endTime);
          return start < (hour + 1) * 60 && (end <= start || end > hour * 60);
        });
        setTargets(schedule.requirements ?? []);
        setOptions(possible);
        select(0);
        setShifts(active);
        setShift(preferred?.shiftId ?? active[0]?.shiftId ?? '');
      }).catch(reason => { if (!signal.aborted) setError(problem(reason)); });
    return () => controller.abort();
  }, [week, zone, coverage, hour]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!option || !shiftId || busy || conflict) return;
    setBusy(true);
    setError('');
    try {
      if (locked) { navigate('/manager/schedule?date=' + date); return; }
      if (target) await updateTarget(target, Number(count));
      else await apiFetch('/api/manager/recommendations/' + encodeURIComponent(id) + '/staffing', {
        method: 'POST', body: JSON.stringify({ workDate: date, shiftId, zoneId: option.zoneId,
          specialtyId: option.specialtyId, requiredStaff: Number(count) }),
      });
      navigate('/manager/schedule?date=' + date);
    } catch (reason) { setError(problem(reason)); setBusy(false); }
  }

  return <Dialog title="Plan staffing" busy={busy} onClose={close}>
    <form onSubmit={submit} className={s.form}>
      <label className={s.field}>Date<input required disabled={busy} type="date" min={today} value={date}
        onChange={e => {
          const next = e.target.value;
          if (!next || weekStart(parseDate(next)) !== week) { setShift(''); setShifts(undefined); }
          setInput(undefined); setError(''); setDate(next);
        }} /></label>
      <label className={s.field}>Shift<select required disabled={busy || !shifts?.length} value={shiftId} onChange={e => { setInput(undefined); setError(''); setShift(e.target.value); }}>
        {!shifts?.length && <option value="">{shifts ? 'No active shifts this week' : 'Select a date'}</option>}
        {shifts?.map(row => <option key={row.shiftId} value={row.shiftId}>{row.name} · {row.startTime.slice(0,5)}–{row.endTime.slice(0,5)}</option>)}
      </select></label>
      <label className={s.field}>Zone · Specialty<select disabled={busy} value={selected} onChange={e => { select(Number(e.target.value)); setInput(undefined); setError(''); }}>
        {options?.map((o, i) => <option key={o.zoneId + o.specialtyId} value={i}>{o.zoneName} · {o.specialty}{o.checkout && o.capacity == null ? ' (Queue support)' : ''}</option>)}
      </select></label>
      {coverage && option?.checkout && !options?.some(o => o.zoneId === option.zoneId && o.capacity != null)
        && <p role="status">Enable a counter here to schedule cashiers.</p>}
      <label className={s.field}>Total staff for this shift{option ? ' · ' + option.specialty : ''}
        <input type="number" required disabled={busy || locked} min={1} aria-describedby={option?.checkout ? "staffing-capacity" : undefined} max={capacity ?? undefined} value={count} onChange={e => setInput(e.target.value)} /></label>
      {option?.checkout && <p id="staffing-capacity" className={s.muted}>
        {capacity != null
          ? capacity + (capacity === 1 ? ' configured counter · Up to 1 cashier in total' : ' configured counters · Up to ' + capacity + ' cashiers in total')
          : 'Floor staff help manage the queue. They do not count toward the cashier target.'}
      </p>}
      {conflict ? <p role="alert" className={s.error}>Another target already covers this shift. Edit it in Schedule.</p>
        : locked ? <Chip tone="success">Fulfilled</Chip>
        : target && understaffed(target) ? <Chip tone="warning">Understaffed</Chip>
        : target && <p className={s.muted}>Approved total · {target.requiredStaff}. Existing assignments stay unchanged.</p>}
      {options?.length === 0 && <p role="alert">No eligible zone or specialty.</p>}
      {error && <p role="alert" className={s.error}>{error}</p>}
      <Button type="submit" disabled={busy || !option || !shiftId || !date || conflict}>{locked ? 'Open schedule' : target ? 'Update & open schedule' : 'Approve & open schedule'}</Button>
    </form>
  </Dialog>;
}

export function StaffingTargets({ rows, shifts, refresh, onRoster }: { onRoster?: (target: Requirement) => void; rows: Requirement[]; shifts: WorkShift[]; refresh: () => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [action, setAction] = useState<{ target: Requirement; cancel: boolean }>();
  const [total, setTotal] = useState('');
  function open(target: Requirement, cancel: boolean) {
    setError('');
    setTotal(String(target.requiredStaff));
    setAction({ target, cancel });
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!action || busy) return;
    setBusy(true); setError('');
    try {
      if (action.cancel) await apiFetch(targetPath(action.target.id), { method: 'DELETE' });
      else await updateTarget(action.target, Number(total));
      setAction(undefined);
      refresh();
    } catch (reason) { setError(problem(reason)); }
    finally { setBusy(false); }
  }
  return <Card className={styles.targets}>
    <details open><summary>Staffing targets · {rows.length}</summary>
      {rows.map(r => <div key={r.id} className={styles.row}>
        <strong>{longDayLabel(r.workDate)} · {shifts.find(x => x.shiftId === r.shiftId)?.name}</strong>
        <span>{r.zoneName} · {r.specialty}</span>
        <b className={r.planned < r.requiredStaff ? styles.short : styles.met}>{r.planned}/{r.requiredStaff} planned</b>
        <span>{r.published} published</span>
        {fulfilled(r) ? <Chip tone="success">Fulfilled</Chip> : <>
          {understaffed(r) && <>
            <Chip tone="warning">Understaffed</Chip>
            {onRoster && <Button variant="secondary" onClick={() => onRoster(r)}>View roster</Button>}
          </>}
          <Button variant="secondary" disabled={busy} onClick={() => open(r, false)}>Edit target</Button>
          <Button variant="secondary" disabled={busy} onClick={() => open(r, true)}>Cancel target</Button>
        </>}
      </div>)}
    </details>
    {action && rows.some(row => row.id === action.target.id && !fulfilled(row)) && <Dialog title={action.cancel ? 'Cancel staffing target?' : 'Edit staffing target'} busy={busy} onClose={() => setAction(undefined)}>
      <form className={s.form} onSubmit={submit}>
        <strong>{longDayLabel(action.target.workDate)} · {shifts.find(x => x.shiftId === action.target.shiftId)?.name}</strong>
        <span>{action.target.zoneName} · {action.target.specialty} · {action.target.requiredStaff} required</span>
        {!action.cancel && <label className={s.field}>Total staff for this shift
          <input type="number" min={1} max={action.target.capacity ?? undefined} required disabled={busy}
            value={total} onChange={e => setTotal(e.target.value)} />
          {action.target.capacity != null && <span className={s.muted}>Configured counters · {action.target.capacity}</span>}
        </label>}
        <p className={s.muted}>Existing assignments stay unchanged.</p>
        {error && <p role="alert" className={s.error}>{error}</p>}
        <div className={styles.row}>
          <Button type="button" variant="secondary" disabled={busy} onClick={() => setAction(undefined)}>{action.cancel ? 'Keep target' : 'Close'}</Button>
          <Button type="submit" variant={action.cancel ? 'dangerGhost' : 'primary'} disabled={busy || (!action.cancel && Number(total) === action.target.requiredStaff)}>
            {action.cancel ? 'Confirm cancellation' : 'Save target'}
          </Button>
        </div>
      </form>
    </Dialog>}
  </Card>;
}
