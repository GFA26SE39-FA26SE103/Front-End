import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiFetch } from '../../api/client';
import { getSchedule, listWorkShifts, type Requirement, type WorkShift } from '../../api/planning';
import { Button, Card, Chip } from '../../components/ui';
import { Dialog } from '../../components/Dialog';
import { addDays, dayLabel, longDayLabel, parseDate, problem, weekStart } from './dates';
import { assignmentWindowClosed } from './planningData';
import s from '../Recommendations.module.css';
import styles from './Staffing.module.css';

type Option = { zoneId: string; zoneName: string; specialtyId: string; specialty: string; capacity: number | null; checkout: boolean };

const fulfilled = (target: Requirement) => target.published >= target.requiredStaff;
const understaffed = (target: Requirement) => target.progress === 'UNDERSTAFFED' || (target.published > 0 && !fulfilled(target));
const targetPath = (id: string) => '/api/schedule/requirements/' + encodeURIComponent(id);
const updateTarget = (target: Requirement, requiredStaff: number) => apiFetch(targetPath(target.id), {
  method: 'PATCH', body: JSON.stringify({ requiredStaff, expectedRequiredStaff: target.requiredStaff }),
});

type PlanProps = { id: string; zone: string; coverage: boolean; hour?: number | null; role?: string;
  records?: { recordedAt: string }[] | null };

export function PlanStaffing({ startOpen = false, ...plan }: PlanProps & { startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  return <><Button onClick={() => setOpen(true)}>Plan staffing</Button>
    {open && <StaffingForm {...plan} close={() => setOpen(false)} />}</>;
}

const storeDay = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Ho_Chi_Minh', weekday: 'short' });
const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short' });
const storeHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', hourCycle: 'h23' });

function StaffingForm({ id, zone, coverage, hour, role = 'Floor Staff', records, close }: PlanProps & { close: () => void }) {
  const navigate = useNavigate();
  const [now] = useState(() => new Date());
  const thisWeek = weekStart(now);
  const [week, setWeek] = useState(() => addDays(thisWeek, 7));
  const [options, setOptions] = useState<Option[]>();
  const [shifts, setShifts] = useState<WorkShift[]>();
  const [shiftId, setShift] = useState('');
  const [selected, select] = useState(0);
  const [targets, setTargets] = useState<Requirement[]>([]);
  const [picked, setPicked] = useState<string[]>();
  const [count, setCount] = useState('1');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const option = options?.[selected];
  const shift = shifts?.find(row => row.shiftId === shiftId);

  // Start from the weekdays on which the problem was recorded.
  const usual = new Set((records ?? []).filter(row => hour == null || Number(storeHour.format(new Date(row.recordedAt))) === hour)
    .map(row => storeDay.format(new Date(row.recordedAt))));
  const days = Array.from({ length: 7 }, (_, index) => addDays(week, index)).map(day => {
    const planned = targets.some(r => r.workDate === day && r.shiftId === shiftId
      && r.zoneId === option?.zoneId && r.specialtyId === option.specialtyId);
    return { day, planned, open: !!shift && !planned && !assignmentWindowClosed(day, shift.startTime, now) };
  });
  const chosen = days.filter(({ day, open }) => open && (picked ? picked.includes(day)
    : !usual.size || usual.has(weekday.format(parseDate(day))))).map(({ day }) => day);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all([apiFetch<Option[]>('/api/manager/recommendations/staffing-options', { signal }), listWorkShifts(week, signal),
      getSchedule(week, addDays(week, 6), signal)])
      .then(([choices, rows, schedule]) => {
        if (signal.aborted) return;
        const possible = choices.filter(o => o.zoneId === zone || (coverage && o.checkout))
          .sort((a, b) => Number(b.zoneId === zone) - Number(a.zoneId === zone) || Number(b.specialty === role) - Number(a.specialty === role));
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
  }, [week, zone, coverage, hour, role]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!option || !chosen.length || busy) return;
    setBusy(true);
    setError('');
    try {
      await apiFetch('/api/manager/recommendations/' + encodeURIComponent(id) + '/staffing', {
        method: 'POST', body: JSON.stringify({ workDate: chosen[0], workDates: chosen, shiftId, zoneId: option.zoneId,
          specialtyId: option.specialtyId, requiredStaff: Number(count) }),
      });
      navigate('/manager/schedule?date=' + chosen[0]);
    } catch (reason) { setError(problem(reason)); setBusy(false); }
  }

  return <Dialog title="Plan staffing" busy={busy} onClose={close}>
    <form onSubmit={submit} className={s.form}>
      <label className={s.field}>Week<select disabled={busy} value={week} onChange={e => {
        setWeek(e.target.value); setShifts(undefined); setShift(''); setPicked(undefined); setError('');
      }}>
        {[0, 7, 14, 21].map(offset => addDays(thisWeek, offset)).map((start, index) => <option key={start} value={start}>
          {index === 0 ? 'This week' : index === 1 ? 'Next week' : longDayLabel(start)} · {longDayLabel(start)} – {longDayLabel(addDays(start, 6))}</option>)}
      </select></label>
      <label className={s.field}>Shift<select required disabled={busy || !shifts?.length} value={shiftId} onChange={e => { setError(''); setShift(e.target.value); }}>
        {!shifts?.length && <option value="">{shifts ? 'No active shifts this week' : 'Loading…'}</option>}
        {shifts?.map(row => <option key={row.shiftId} value={row.shiftId}>{row.name} · {row.startTime.slice(0,5)}–{row.endTime.slice(0,5)}</option>)}
      </select></label>
      <fieldset className={styles.days} disabled={busy || !shift}><legend>Days</legend>
        {days.map(({ day, planned, open }) => <label key={day}>
          <input type="checkbox" disabled={!open} checked={chosen.includes(day)}
            onChange={e => { setError(''); setPicked(e.target.checked ? [...chosen, day] : chosen.filter(value => value !== day)); }} />
          {dayLabel(day)}{planned && ' · planned'}</label>)}
      </fieldset>
      <label className={s.field}>Zone · Role<select disabled={busy} value={selected} onChange={e => { select(Number(e.target.value)); setCount('1'); setError(''); }}>
        {options?.map((o, i) => <option key={o.zoneId + o.specialtyId} value={i}>{o.zoneName} · {o.specialty}{o.checkout && o.capacity == null ? ' (Queue support)' : ''}</option>)}
      </select></label>
      <label className={s.field}>{'Total ' + (option?.specialty ?? 'staff') + ' per shift'}
        <input type="number" required disabled={busy} min={1} max={option?.capacity ?? undefined} value={count} onChange={e => setCount(e.target.value)} /></label>
      {options?.length === 0 && <p role="alert">No eligible zone or role.</p>}
      {error && <p role="alert" className={s.error}>{error}</p>}
      <Button type="submit" disabled={busy || !option || !chosen.length}>Approve & open schedule</Button>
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
