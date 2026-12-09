import { useEffect, useState } from 'react';
import { getFallDetection, setFallDetection, setFallDetectionParameters, type FallDetectionParameters } from '../../api/monitoringRuntime';
import { Dialog } from '../../components/Dialog';
import { Button, Field, TextInput } from '../../components/ui';
import s from './FallDetectionToggle.module.css';

const DEFAULTS: FallDetectionParameters = { sustainSeconds: 5, clearSeconds: 10, minConfidencePercent: 50 };
type Draft = { sustainSeconds: string; clearSeconds: string; minConfidencePercent: string };
const toDraft = (p: FallDetectionParameters): Draft =>
  ({ sustainSeconds: String(p.sustainSeconds), clearSeconds: String(p.clearSeconds), minConfidencePercent: String(p.minConfidencePercent) });

function parametersOf(status: Partial<FallDetectionParameters>): FallDetectionParameters {
  return {
    sustainSeconds: status.sustainSeconds ?? DEFAULTS.sustainSeconds,
    clearSeconds: status.clearSeconds ?? DEFAULTS.clearSeconds,
    minConfidencePercent: status.minConfidencePercent ?? DEFAULTS.minConfidencePercent,
  };
}

function validate(draft: Draft): FallDetectionParameters | string {
  const value = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : NaN);
  const parsed = { sustainSeconds: value(draft.sustainSeconds), clearSeconds: value(draft.clearSeconds), minConfidencePercent: value(draft.minConfidencePercent) };
  if (!(parsed.sustainSeconds >= 1 && parsed.sustainSeconds <= 60)) return 'Lying time must be a whole number from 1 to 60 seconds.';
  if (!(parsed.clearSeconds >= 1 && parsed.clearSeconds <= 300)) return 'Clear time must be a whole number from 1 to 300 seconds.';
  if (!(parsed.minConfidencePercent >= 0 && parsed.minConfidencePercent <= 100)) return 'Minimum confidence must be a whole number from 0 to 100%.';
  return parsed;
}

/**
 * Turns the Fallen Person AI on for a demo and off afterwards; while off the pose model does not run.
 * The criteria are saved on the server, so they no longer need a backend configuration change.
 */
export function FallDetectionToggle({ canSwitch = true }: { canSwitch?: boolean }) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [parameters, setParameters] = useState<FallDetectionParameters>(DEFAULTS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void getFallDetection(controller.signal).then(status => { setEnabled(status.enabled); setParameters(parametersOf(status)); })
      .catch(() => { if (!controller.signal.aborted) setError('Fall detection is unavailable.'); });
    return () => controller.abort();
  }, []);
  async function toggle() {
    if (enabled === null || busy) return;
    setBusy(true); setError('');
    try { setEnabled((await setFallDetection(!enabled)).enabled); }
    catch { setError('Could not change fall detection.'); }
    finally { setBusy(false); }
  }
  async function save() {
    if (!draft || saving) return;
    const checked = validate(draft);
    if (typeof checked === 'string') { setFormError(checked); return; }
    setSaving(true); setFormError('');
    try {
      const status = await setFallDetectionParameters(checked);
      setParameters(parametersOf(status));
      setDraft(null);
    } catch { setFormError('Could not save the fall detection settings.'); }
    finally { setSaving(false); }
  }
  if (error && enabled === null) return null;
  return <>
    {canSwitch && <Button variant={enabled ? 'primary' : 'secondary'} aria-pressed={enabled ?? false} disabled={enabled === null || busy} onClick={() => void toggle()}>
      {enabled === null ? 'Fall detection…' : busy ? 'Switching…' : enabled ? 'Fall detection: On' : 'Fall detection: Off'}
    </Button>}
    <Button variant="secondary" disabled={enabled === null} onClick={() => { setDraft(toDraft(parameters)); setFormError(''); }}>Fall settings</Button>
    {error && <span role="alert">{error}</span>}
    {draft && <Dialog title="Fall detection settings" busy={saving} onClose={() => setDraft(null)}>
      <div className={s.fields}>
        <Field label="Lying time before alert">
          <TextInput type="number" value={draft.sustainSeconds} suffix="s" disabled={saving} onChange={sustainSeconds => setDraft({ ...draft, sustainSeconds })} />
        </Field>
        <Field label="Clear after up or out of view">
          <TextInput type="number" value={draft.clearSeconds} suffix="s" disabled={saving} onChange={clearSeconds => setDraft({ ...draft, clearSeconds })} />
        </Field>
        <Field label="Minimum person confidence">
          <TextInput type="number" value={draft.minConfidencePercent} suffix="%" disabled={saving} onChange={minConfidencePercent => setDraft({ ...draft, minConfidencePercent })} />
        </Field>
      </div>
      {formError && <p className={s.error} role="alert">{formError}</p>}
      <div className={s.actions}>
        <Button variant="secondary" disabled={saving} onClick={() => setDraft(null)}>Cancel</Button>
        <Button disabled={saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save settings'}</Button>
      </div>
    </Dialog>}
  </>;
}
