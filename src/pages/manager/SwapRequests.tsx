import { displayStatus } from '../../displayStatus';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  approveSwap, assignManagerCover, getManagerCoverCandidates, getSwapRequest, getSwapPage, rejectSwap,
  type SwapCandidate, type SwapRequest, type SwapShift,
} from '../../api/planning';
import { Pager } from '../../components/Pager';
import { Dialog } from '../../components/Dialog';
import { ManagerLayout } from '../../components/ManagerLayout';
import { Badge, Button, Card } from '../../components/ui';
import { dateTime, longDayLabel, problem, range } from './dates';
import { DirectSwapDialog } from './DirectSwapDialog';
import { requestLink } from './planningData';
import { useLoad } from './useLoad';
import s from './manager.module.css';

const PAGE_SIZE = 10;
const TABS = [
  { key: 'PENDING_MANAGER', label: 'Pending requests' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'REJECTED', label: 'Rejected' },
  { key: 'PENDING_PEER,DECLINED_BY_PEER,CANCELLED,EXPIRED', label: 'Other' },
] as const;

const STATUS: Record<string, { label: string; tone: 'success' | 'warning' | 'danger' | 'primary' | 'neutral' }> = {
  PENDING_PEER: { label: 'Waiting for colleague', tone: 'neutral' },
  PENDING_MANAGER: { label: 'Pending approval', tone: 'warning' },
  APPROVED: { label: 'Approved', tone: 'success' },
  REJECTED: { label: 'Rejected', tone: 'danger' },
  DECLINED_BY_PEER: { label: 'Declined by colleague', tone: 'danger' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
  EXPIRED: { label: 'Expired', tone: 'danger' },
};
const REASONS: Record<string, string> = { PERSONAL: 'Personal matter', HEALTH: 'Health', STUDY: 'Study or exam', OTHER: 'Other' };
const conflicts: Record<string, string> = {
  ACTIVE_STAFF: 'Choose two different active staff members.',
  SPECIALTY_COMPATIBLE: 'The staff members have different specialties.',
  SHIFT_LENGTH: 'Choose an active four-hour shift.',
  WORK_SHIFT_NO_OVERLAP: 'The shift times overlap. Check Work Shifts.',
  ZONE_REQUIRED: 'Each shift needs one active zone.',
  FUTURE_SHIFT: 'Only upcoming published shifts without a check-in can change.',
  DECISION_DEADLINE: 'The deadline has passed.',
  DIFFERENT_SHIFT: 'Choose two different shifts.',
  ONE_OPEN_REQUEST: 'Another request is open for this shift.',
};

const storeDeadline = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});

// Check messages contain both UTC instants and local work dates. Only instants need conversion.
function checkMessage(message: string) {
  return message.replace(/\b\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?\b/g, value => {
    if (value.length === 10) return longDayLabel(value);
    const instant = new Date(/(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : value + 'Z');
    return storeDeadline.format(instant);
  });
}

const needsAssignment = (r: SwapRequest) => r.status === 'PENDING_MANAGER' && !r.target;
const statusOf = (r: SwapRequest) => needsAssignment(r)
  ? { label: 'Manager assignment needed', tone: 'warning' as const }
  : STATUS[r.status] ?? { label: displayStatus(r.status), tone: 'neutral' as const };
const shiftLine = (shift: SwapShift) => `${longDayLabel(shift.workDate)} · ${shift.shiftName}`;
const zonesOf = (shift: SwapShift) => shift.zones.map((z) => z.zoneName).join(', ') || 'No zone';
function title(r: SwapRequest) {
  const name = r.requester.fullName;
  if (!r.target) return `${name} · Cover request`;
  return `${name} ${r.type === 'COVER' ? '→' : '↔'} ${r.target.fullName}`;
}

function ShiftTransfer({ shift, from, to, approved }: {
  shift: SwapShift; from: string; to?: string; approved: boolean;
}) {
  return (
    <div className={s.transfer}>
      <ShiftValue shift={shift} />
      <div className={s.transferNames}>
        <span>{from}</span>
        <span aria-hidden="true">→</span>
        <strong><span className={s.srOnly}>{approved ? 'Assigned to' : 'Proposed for'} </span>{to || 'Cover needed'}</strong>
      </div>
    </div>
  );
}

function ShiftValue({ shift }: { shift: SwapShift }) {
  return (
    <div className={s.shiftValue}>
      <strong>{shiftLine(shift)}</strong>
      <span>{range(shift.startsAt, shift.endsAt)} · {zonesOf(shift)}</span>
    </div>
  );
}

function ShiftHistory({ name, original, next, approved }: {
  name: string; original: SwapShift; next: SwapShift; approved: boolean;
}) {
  return (
    <section className={s.historyPerson} aria-label={name}>
      <h3>{name}</h3>
      <div className={s.historyPair}>
        <div>
          <span>Original shift</span>
          <ShiftValue shift={original} />
        </div>
        <span aria-hidden="true">→</span>
        <div className={approved ? s.newShift : undefined}>
          <span>{approved ? 'New shift' : 'Proposed shift'}</span>
          <ShiftValue shift={next} />
        </div>
      </div>
    </section>
  );
}

export function SwapRequests() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.find(t => t.key === params.get('status'))?.key ?? TABS[0].key;
  const [reload, setReload] = useState(0);
  const [showDirectSwap, setShowDirectSwap] = useState(false);
  const [notice, setNotice] = useState('');
  const [pages, setPages] = useState<Record<string, number>>({});
  const page = pages[tab] ?? 1;
  const { data, error } = useLoad(`${tab}|${page}|${reload}`, signal => getSwapPage(tab, page, PAGE_SIZE, signal),
    `${tab}|${page}`, { topic: 'workforce', paused: showDirectSwap || !!params.get('request') });
  const requests = data?.items;
  return (
    <ManagerLayout title="Shift changes"
      actions={<div className={s.tabs}>
        <Button variant="secondary" onClick={() => setReload((n) => n + 1)}>Refresh</Button>
        <Button aria-haspopup="dialog" onClick={() => setShowDirectSwap(true)}>Swap two shifts</Button>
      </div>}>
      <div className={s.page}>
          {notice && <p className={s.success} role="status">{notice}</p>}
          <div className={s.tabsBar}>
            <div className={s.tabs} role="tablist" aria-label="Request status">
              {TABS.map((t) => (
                <Button key={t.key} role="tab" aria-selected={tab === t.key} variant={tab === t.key ? 'primary' : 'secondary'} onClick={() => setParams(t.key === TABS[0].key ? {} : { status: t.key }, { replace: true })}>
                  {t.label}
                </Button>
              ))}
            </div>
          </div>
          <Card>
            {error ? <p className={s.error} role="alert">{error}</p>
              : !requests ? <p className={s.note} role="status">Loading requests…</p>
              : requests.length === 0 ? <p className={s.note}>{tab === 'PENDING_MANAGER' ? 'No Manager action is needed right now.' : 'No requests here.'}</p>
              : (
                <div className={s.list}>
                  {requests.map((r) => (
                    <article key={r.swapRequestId} className={s.swapCard} aria-label={title(r)}>
                      <div className={s.swapHead}>
                        <Badge tone={r.type === 'COVER' ? 'neutral' : 'primary'}>{r.type === 'COVER' ? 'Cover' : 'Swap'}</Badge>
                        {tab.includes(',') && <Badge tone={statusOf(r).tone}>{statusOf(r).label}</Badge>}
                      </div>
                      <div className={s.shiftLines}>
                        <ShiftTransfer shift={r.requesterShift} from={r.requester.fullName} to={r.target?.fullName} approved={r.status === 'APPROVED'} />
                        {r.targetShift && r.target && <ShiftTransfer shift={r.targetShift} from={r.target.fullName} to={r.requester.fullName} approved={r.status === 'APPROVED'} />}
                      </div>
                      <div className={s.swapFoot}>
                        <Link state={{ requestOverlay: true }} to={requestLink(params, r.swapRequestId)} className={s.back}>{needsAssignment(r) ? 'Assign cover' : r.canDecide ? 'Review request' : 'View details'} →</Link>
                      </div>
                    </article>
                  ))}
                  {data && <Pager label="Shift changes" page={data.page} pageSize={data.pageSize} total={data.total}
                    onChange={next => setPages(current => ({ ...current, [tab]: next }))} />}
                </div>
              )}
          </Card>
      </div>
      {showDirectSwap && (
        <DirectSwapDialog onClose={() => setShowDirectSwap(false)} onDone={(message) => {
          setShowDirectSwap(false);
          setNotice(message);
          setReload((n) => n + 1);
        }} />
      )}
      <SwapRequestDetail onChanged={() => setReload(n => n + 1)} />
    </ManagerLayout>
  );
}

export function SwapRequestDetail({ onChanged }: { onChanged?: () => void }) {
  const { swapRequestId } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const id = swapRequestId || params.get('request');
  function close() {
    if (location.state?.requestOverlay) navigate(-1);
    else if (swapRequestId) navigate('/manager/swaps', { replace: true });
    else {
      const next = new URLSearchParams(params);
      next.delete('request');
      setParams(next, { replace: true });
    }
  }
  return id ? <RequestDialog key={id} swapRequestId={id} onClose={close} onChanged={onChanged} /> : null;
}

function RequestDialog({ swapRequestId, onClose, onChanged }: {
  swapRequestId: string; onClose: () => void; onChanged?: () => void;
}) {
  const loaded = useLoad(swapRequestId, (signal) => getSwapRequest(swapRequestId, signal));
  const [decided, setRequest] = useState<SwapRequest | null>(null);
  const request = decided?.swapRequestId === swapRequestId ? decided : loaded.data;
  const loadError = loaded.error;
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [candidates, setCandidates] = useState<SwapCandidate[] | null>(null);
  const [targetUserId, setTargetUserId] = useState('');

  useEffect(() => {
    if (!request || !needsAssignment(request)) return;
    const controller = new AbortController();
    void getManagerCoverCandidates(request.swapRequestId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setCandidates(result.candidates);
          setTargetUserId((current) => current || result.candidates[0]?.colleague.userId || '');
        }
      })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setError(problem(reason)); });
    return () => controller.abort();
  }, [request]);

  async function decide(approve: boolean) {
    if (!request) return;
    if (!approve && !note.trim()) {
      setError('Write a reason before rejecting. Both Staff members see it.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const decided = approve ? await approveSwap(request.swapRequestId, note.trim() || null) : await rejectSwap(request.swapRequestId, note.trim());
      setRequest(decided);
      onChanged?.();
      setNotice(approve ? 'Approved. Schedule updated.' : 'Rejected. Schedule unchanged.');
    } catch (reason) {
      setError(problem(reason));
    } finally {
      setBusy(false);
    }
  }

  async function assignCover() {
    if (!request || !targetUserId) return setError('Choose a Staff member to cover this shift.');
    if (!note.trim()) return setError('Write the reason for the Manager assignment.');
    setBusy(true); setError('');
    try {
      const assigned = await assignManagerCover(request.swapRequestId, targetUserId, note.trim());
      setRequest(assigned);
      setBusy(false);
      onChanged?.();
      setNotice('Cover assigned. Schedule updated.');
    } catch (reason) { setError(problem(reason)); setBusy(false); }
  }

  const r = request;
  const failing = r?.checks.filter((c) => !c.passed) ?? [];
  const issues = [...new Set(failing.map(check => conflicts[check.code] ?? checkMessage(check.message)))];
  const approved = r?.status === 'APPROVED';
  const closed = r && !['PENDING_MANAGER', 'PENDING_PEER'].includes(r.status);
  return (
    <Dialog title={r ? title(r) : 'Shift change details'} busy={busy} onClose={onClose}
      className={s.requestDialog}>
      {loadError ? <p className={s.error} role="alert">{loadError}</p>
        : !r ? <p className={s.note} role="status">Loading the request…</p>
        : (
          <>
            {notice && <p className={s.success} role="status">{notice}</p>}
            <div className={s.reviewCard}>
              <div className={s.reviewHead}>
                <div>
                  <p className={s.reviewMeta}>
                    {r.type === 'COVER' ? 'Cover' : 'Swap'} · {approved && r.decidedAt ? `Approved on ${dateTime(r.decidedAt)}` : approved ? `Submitted on ${dateTime(r.createdAt)}` : dateTime(r.createdAt)}
                    {r.reasonCode && ` · ${REASONS[r.reasonCode] ?? displayStatus(r.reasonCode)}`}
                  </p>
                  {r.note && <p className={s.requestNote}>{r.note}</p>}
                </div>
                <div className={s.reviewStatus}>
                  <Badge tone={statusOf(r).tone}>{statusOf(r).label}</Badge>
                </div>
              </div>
              {r.type === 'COVER' ? (
                <div className={s.coverShift}>
                  <ShiftValue shift={r.requesterShift} />
                  {closed && <span>Originally assigned to <strong>{r.requester.fullName}</strong></span>}
                  {r.target && <span>{approved ? 'Covered by' : closed ? 'Requested cover' : 'Proposed cover'} · <strong>{r.target.fullName}</strong></span>}
                </div>
              ) : r.targetShift && r.target && (
                closed ? (
                  <section className={s.history} aria-label={approved ? 'Approved shifts' : 'Proposed shifts'}>
                    <ShiftHistory name={r.requester.fullName} original={r.requesterShift} next={r.targetShift} approved={approved} />
                    <ShiftHistory name={r.target.fullName} original={r.targetShift} next={r.requesterShift} approved={approved} />
                  </section>
                ) : <section className={s.previewSwap} aria-label="Schedule after approval">
                  <h3>After approval</h3>
                  <div><strong>{r.requester.fullName}</strong><ShiftValue shift={r.targetShift} /></div>
                  <div><strong>{r.target.fullName}</strong><ShiftValue shift={r.requesterShift} /></div>
                </section>
              )}
              {r.status === 'PENDING_MANAGER' && issues.length > 0 && (
                <div className={`${s.ruleSummary} ${s.ruleSummaryFail}`}>
                  <strong>Scheduling conflict</strong>
                  <ul className={s.ruleList}>{issues.map(issue => <li key={issue}>{issue}</li>)}</ul>
                </div>
              )}
              {needsAssignment(r) ? (
                <form className={s.decision} onSubmit={(event) => { event.preventDefault(); void assignCover(); }}>
                  <label htmlFor="cover-staff">Staff member assigned to cover</label>
                  {!candidates && !error && <p className={s.note}>Checking eligible Staff…</p>}
                  <select id="cover-staff" className={s.noteInput} value={targetUserId} onChange={(event) => setTargetUserId(event.target.value)} disabled={busy}>
                    <option value="" disabled>Choose Staff</option>
                    {(candidates ?? []).map((candidate) => (
                      <option key={candidate.colleague.userId} value={candidate.colleague.userId}>
                        {candidate.colleague.fullName} · {candidate.weeklyHoursAfter}/48 h{candidate.recommended ? ' · recommended' : ' · high workload'}
                      </option>
                    ))}
                  </select>
                  {candidates?.length === 0 && <p className={s.error}>No one is available to cover this shift.</p>}
                  <label htmlFor="cover-reason">Manager assignment reason</label>
                  <textarea id="cover-reason" className={s.noteInput} rows={2} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Required for audit and Staff notification" disabled={busy} />
                  {error && <p className={s.error} role="alert">{error}</p>}
                  <div className={s.formActions}>
                    <Button variant="dangerGhost" disabled={busy} onClick={() => void decide(false)}>Cannot assign</Button>
                    <Button type="submit" disabled={busy || !targetUserId || issues.length > 0}>{busy ? 'Assigning…' : 'Assign cover'}</Button>
                  </div>
                </form>
              ) : r.canDecide ? (
                <form className={s.decision} onSubmit={(e) => { e.preventDefault(); void decide(!rejecting); }}>
                  {rejecting && <>
                    <label htmlFor="decision-note">Reason for rejection</label>
                    <textarea id="decision-note" className={s.noteInput} rows={2} value={note} onChange={(e) => setNote(e.target.value)} disabled={busy} />
                  </>}
                  {error && <p className={s.error} role="alert">{error}</p>}
                  <div className={s.formActions}>
                    <Button type="button" variant={rejecting ? 'secondary' : 'dangerGhost'} disabled={busy}
                      onClick={() => { setRejecting(!rejecting); setNote(''); setError(''); }}>
                      {rejecting ? 'Cancel' : 'Reject request'}
                    </Button>
                    <Button type="submit" variant={rejecting ? 'dangerGhost' : 'primary'} disabled={busy || (!rejecting && issues.length > 0)}>
                      {busy ? 'Saving…' : rejecting ? 'Confirm rejection' : r.type === 'COVER' ? 'Approve cover' : 'Approve swap'}
                    </Button>
                  </div>
                </form>
              ) : approved ? (
                r.decisionNote && <div className={s.reviewHistory}>{r.decisionNote}</div>
              ) : (
                <div className={s.reviewHistory}>
                  {r.decidedAt ? <span>{statusOf(r).label}{r.decidedBy && ` by ${r.decidedBy.fullName}`} · {dateTime(r.decidedAt)}</span>
                    : r.cancelledAt ? <span>Cancelled{r.cancelledBy && ` by ${r.cancelledBy.fullName}`} · {dateTime(r.cancelledAt)}</span>
                    : r.status === 'PENDING_PEER' ? 'Waiting for a response.' : 'Schedule unchanged.'}
                  {(r.decisionNote || r.cancellationReason) && <span>{r.decisionNote || r.cancellationReason}</span>}
                </div>
              )}
            </div>
          </>
        )}
    </Dialog>
  );
}
