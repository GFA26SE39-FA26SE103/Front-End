import { useEffect, useState } from 'react';
import { ApiError } from '../../api/client';
import { getEvidenceImage, getTaskEvidence, rejectTask, verifyTask, type EvidencePhoto, type OperationalTask, type TaskEvidence, type TaskSubmission } from '../../api/tasks';
import { Button, Card, CardHeader, Chip } from '../../components/ui';
import s from './OperatorTasks.module.css';

const date = (value: string) => new Date(value).toLocaleString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'medium', timeStyle: 'short' });
const problem = (error: unknown) => error instanceof Error ? error.message : 'The request could not be completed.';
const photoLabel = { BEFORE_PHOTO: 'Before', AFTER_PHOTO: 'After' } as const;
const reviewTone = { PENDING: 'purple', VERIFIED: 'success', REJECTED: 'danger' } as const;
const reviewLabel = { PENDING: 'Waiting for review', VERIFIED: 'Verified', REJECTED: 'Rejected' } as const;

/** A stored photo; the image route needs the session token, so it is loaded as a blob. */
function EvidenceThumb({ photo }: { photo: EvidencePhoto }) {
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;
    void getEvidenceImage(photo.imageUrl, controller.signal).then(blob => {
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [photo.imageUrl]);
  return <figure className={s.photo}>
    {url ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={`${photoLabel[photo.evidenceType]} photo`} /></a>
      : <div className={s.photoPlaceholder}>{failed ? 'Photo unavailable' : 'Loading photo…'}</div>}
    <figcaption>{photoLabel[photo.evidenceType]} · {date(photo.capturedAt)}</figcaption>
  </figure>;
}

export function TaskSubmissionSummary({ submission, awaitingAuto }: { submission: TaskSubmission; awaitingAuto?: boolean }) {
  return <div className={s.submission}>
    <div className={s.badges}><Chip tone={awaitingAuto ? 'primary' : reviewTone[submission.reviewStatus]}>{awaitingAuto ? 'Submitted' : reviewLabel[submission.reviewStatus]}</Chip>
      <span className={s.muted}>{submission.submittedByName ?? 'Staff'} · {date(submission.submittedAt)}</span></div>
    <p className={s.instructions}>{submission.note}</p>
    {submission.photos.length > 0 ? <div className={s.photos}>{submission.photos.map(photo => <EvidenceThumb key={photo.evidenceId} photo={photo} />)}</div>
      : <p className={s.muted}>No photos attached.</p>}
    {submission.missingPhotoReason && <p className={s.info}>No photo · reason: {submission.missingPhotoReason}</p>}
    {submission.rejectReason && <p className={s.error}>Rejection reason: {submission.rejectReason}</p>}
  </div>;
}

/**
 * Report 3 Figure 21 Operator Evidence Verification: the pending completion record with its before/after photos and
 * Verify / Reject controls, plus earlier submissions. The performer cannot verify their own work (BR-27).
 */
export function TaskVerification({ task, canReview, stale = false, onRefresh, onDecided }: { task: OperationalTask; canReview: boolean; stale?: boolean; onRefresh?: () => void; onDecided: (message: string) => void }) {
  const [evidence, setEvidence] = useState<TaskEvidence>();
  const [loadError, setLoadError] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [evidenceVersion, setEvidenceVersion] = useState('');
  const [blockedVersion, setBlockedVersion] = useState('');
  const version = `${task.taskId}:${task.updatedAt}`;
  const reviewBlocked = stale || evidenceVersion !== version || blockedVersion === version || (!!evidence && evidence.taskStatus !== task.status);
  function retryEvidence() { setEvidenceVersion(''); setLoadError(''); setAttempt(value => value + 1); onRefresh?.(); }

  useEffect(() => { setRejecting(false); setReason(''); setError(''); }, [version]);

  useEffect(() => {
    const controller = new AbortController();
    void getTaskEvidence(task.taskId, controller.signal).then(next => {
      if (!controller.signal.aborted) { setEvidence(next); setEvidenceVersion(version); setLoadError(''); }
    }).catch(cause => { if (!controller.signal.aborted) setLoadError(problem(cause)); });
    return () => controller.abort();
  }, [task.taskId, task.updatedAt, version, attempt]);

  if (loadError) return <Card><CardHeader title="Evidence" /><p className={s.error} role="alert">{loadError}</p><Button variant="secondary" onClick={retryEvidence}>Retry evidence</Button></Card>;
  if (!evidence || evidenceVersion !== version) return <Card><CardHeader title="Evidence" /><p className={s.message} role="status">Loading evidence…</p></Card>;

  const pending = task.status === 'SUBMITTED' ? evidence.submissions.find(x => x.reviewStatus === 'PENDING') : undefined;
  const earlier = evidence.submissions.filter(x => x !== pending);
  const has = (type: EvidencePhoto['evidenceType']) => !!pending?.photos.some(p => p.evidenceType === type);
  const missing = [evidence.requiresBeforePhoto && !has('BEFORE_PHOTO') && 'before photo', evidence.requiresAfterPhoto && !has('AFTER_PHOTO') && 'after photo'].filter(Boolean);
  const priorRejections = pending ? evidence.submissions.filter(x => x.reviewStatus === 'REJECTED' && x.submittedByUserId === pending.submittedByUserId).length : 0;
  // BR-36: rejection 2 re-dispatches automatically; a rejected replacement goes back to the Operator.
  const isReplacement = !!pending && evidence.submissions.some(x => x.submittedByUserId !== pending.submittedByUserId);
  const mode = evidence.verificationMode ?? task.verificationMode;
  const awaitingAuto = mode === 'AUTO';
  const metricException = mode === 'MANUAL' && (evidence.verificationMethod ?? task.verificationMethod) === 'OPERATOR_METRIC_EXCEPTION';

  async function decide(action: 'verify' | 'reject') {
    if (reviewBlocked || busy || !canReview || !pending || awaitingAuto) return;
    if (action === 'verify' && missing.length > 0) return;
    if (action === 'reject' && !reason.trim()) return setError('Write why the work is rejected so the Staff member can fix it.');
    setBusy(true); setError('');
    try {
      const result = action === 'verify' ? await verifyTask(task.taskId, task.updatedAt) : await rejectTask(task.taskId, reason.trim(), task.updatedAt);
      setBlockedVersion(version);
      setRejecting(false); setReason('');
      onDecided(action === 'verify' ? 'Task verified.' : result.status !== 'OFFERED'
        ? 'Task returned to the Staff member for rework.'
        : isReplacement
          ? 'The replacement Staff member\'s work was rejected. Automatic dispatch stopped; assign a different Staff member below.'
          : 'Rejected twice: the task is being offered to a different Staff member with the same specialty.');
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'TASK_CHANGED') setBlockedVersion(version);
      setError(cause instanceof ApiError && cause.code === 'TASK_CHANGED' ? 'This task changed while you were reviewing. Refresh it and review again.' : problem(cause));
    } finally {
      setBusy(false);
    }
  }

  if (!pending && task.status === 'SUBMITTED') return <Card><CardHeader title="Evidence" />
    <p className={s.info}>No pending submission available. Refresh the task and evidence.</p>
    <Button variant="secondary" onClick={retryEvidence}>Retry evidence</Button>
  </Card>;
  if (!pending && earlier.length === 0) return null;
  return <Card>
    <CardHeader title={pending && !awaitingAuto ? 'Evidence verification' : 'Submissions'} />
    {pending && <>
      {(evidence.requiresBeforePhoto || evidence.requiresAfterPhoto || task.origin !== 'INCIDENT') && <div className={s.badges}>
        {evidence.requiresBeforePhoto && <Chip tone={has('BEFORE_PHOTO') ? 'success' : 'danger'}>Before photo required</Chip>}
        {evidence.requiresAfterPhoto && <Chip tone={has('AFTER_PHOTO') ? 'success' : 'danger'}>After photo required</Chip>}
        {!evidence.requiresBeforePhoto && !evidence.requiresAfterPhoto && <Chip tone="neutral">Completion note required · photos optional</Chip>}
      </div>}
      <TaskSubmissionSummary submission={pending} awaitingAuto={awaitingAuto} />
      {awaitingAuto ? <p className={s.info}>{task.eventClearedAt
        ? 'Automatic verification is pending.'
        : 'Waiting for the source event to clear before automatic verification.'}</p> : <>
        {missing.length > 0 && <p className={s.error}>Missing {missing.join(' and ')}. Reject the submission so the Staff member can add it.</p>}
        {metricException && <p className={s.info}>Automatic verification failed. Operator review required.</p>}
        {isReplacement
          ? <p className={s.info}>This is the replacement Staff member's work. Rejecting it stops automatic dispatch and returns the task to you for manual assignment.</p>
          : priorRejections > 0 && <p className={s.info}>This Staff member's work was rejected {priorRejections === 1 ? 'once' : `${priorRejections} times`} before. Another rejection sends the task to a different Staff member automatically.</p>}
        {canReview ? <>
          {reviewBlocked && <p className={s.info}>Refresh the task and evidence before reviewing.</p>}
          {reviewBlocked && onRefresh && <Button variant="secondary" disabled={busy} onClick={retryEvidence}>Refresh review</Button>}
          {rejecting && <label className={s.form}>Rejection reason (required)<textarea rows={3} maxLength={2000} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} placeholder="What still needs to be done?" /></label>}
          {error && <p className={s.error} role="alert">{error}</p>}
          <div className={s.actions}>
            {rejecting ? <>
              <Button variant="secondary" disabled={busy} onClick={() => { setRejecting(false); setError(''); }}>Cancel</Button>
              <Button variant="dangerGhost" disabled={busy || reviewBlocked} onClick={() => void decide('reject')}>{busy ? 'Rejecting…' : 'Confirm rejection'}</Button>
            </> : <>
              <Button variant="secondary" disabled={busy || reviewBlocked} onClick={() => setRejecting(true)}>Reject</Button>
              <Button disabled={busy || reviewBlocked || missing.length > 0} onClick={() => void decide('verify')}>{busy ? 'Verifying…' : 'Verify task'}</Button>
            </>}
          </div>
        </> : <p className={s.muted}>Verification requires an Operator account.</p>}
      </>}
    </>}
    {earlier.length > 0 && <details className={s.stack}><summary>Earlier submissions · {earlier.length}</summary>
      {earlier.map(x => <TaskSubmissionSummary key={x.submissionId} submission={x} />)}</details>}
  </Card>;
}
