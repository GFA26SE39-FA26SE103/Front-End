import { useEffect, useState } from 'react';
import { getCrowdHeatmapSettings, updateCrowdHeatmapSettings, type CrowdHeatmapParameters, type CrowdHeatmapSettings } from '../api/crowdHeatmap';
import { Button, Card, CardHeader } from '../components/ui';
import s from './NotificationCenter.module.css';

type Draft = Record<keyof CrowdHeatmapParameters, string>;
type Props = { onDirtyChange?: (dirty: boolean) => void };

const fields: { key: keyof CrowdHeatmapParameters; label: string; unit: string; step: string }[] = [
  { key: 'windowSeconds', label: 'Averaging time', unit: 'seconds', step: '1' },
  { key: 'mediumDensity', label: 'Medium from', unit: 'people/m²', step: '0.01' },
  { key: 'highDensity', label: 'High from', unit: 'people/m²', step: '0.01' },
  { key: 'veryHighDensity', label: 'Very high from', unit: 'people/m²', step: '0.01' },
];
const draftOf = (values: CrowdHeatmapParameters | null): Draft => ({
  windowSeconds: String(values?.windowSeconds ?? ''), mediumDensity: String(values?.mediumDensity ?? ''),
  highDensity: String(values?.highDensity ?? ''), veryHighDensity: String(values?.veryHighDensity ?? ''),
});

export default function CrowdHeatmapSettingsCard({ onDirtyChange }: Props) {
  const [settings, setSettings] = useState<CrowdHeatmapSettings>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    getCrowdHeatmapSettings(controller.signal).then(setSettings)
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [attempt]);
  return <Card>
    <CardHeader title="Floor map heatmap" />
    {settings ? <SettingsForm initial={settings} onDirtyChange={onDirtyChange} /> : failed
      ? <div className={s.state}><p role="alert">Could not load heatmap settings.</p>
        <Button variant="secondary" onClick={() => { setFailed(false); setAttempt(attempt + 1); }}>Retry</Button></div>
      : <p role="status">Loading heatmap settings…</p>}
  </Card>;
}

function SettingsForm({ initial, onDirtyChange }: Props & { initial: CrowdHeatmapSettings }) {
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(() => draftOf(initial.values));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(saved.values));
  const complete = fields.every(({ key }) => draft[key].trim() !== '' && Number.isFinite(Number(draft[key])));
  useEffect(() => { onDirtyChange?.(dirty); return () => onDirtyChange?.(false); }, [dirty, onDirtyChange]);

  const save = async () => {
    setBusy(true); setError(''); setMessage('');
    try {
      const value = await updateCrowdHeatmapSettings({
        windowSeconds: Number(draft.windowSeconds), mediumDensity: Number(draft.mediumDensity),
        highDensity: Number(draft.highDensity), veryHighDensity: Number(draft.veryHighDensity), expectedUpdatedAt: saved.updatedAt,
      });
      setSaved(value); setDraft(draftOf(value.values)); setMessage('Heatmap settings saved.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Heatmap settings could not be saved.');
    } finally { setBusy(false); }
  };

  return <form className={s.settingsBody} noValidate onSubmit={(event) => { event.preventDefault(); void save(); }}>
    {!saved.values && <p role="status">Not configured</p>}
    <div className={s.numberFields}>
      {fields.map(({ key, label, unit, step }) => <label key={key}>{label} ({unit})
        <input type="number" min="0" step={step} value={draft[key]} disabled={busy}
          onChange={(event) => { setDraft({ ...draft, [key]: event.target.value }); setMessage(''); }} />
      </label>)}
    </div>
    {error && <p className={s.error} role="alert">{error}</p>}
    {message && <p className={s.success} role="status">{message}</p>}
    <div className={s.actions}>
      <Button variant="secondary" type="button" disabled={!dirty || busy} onClick={() => { setDraft(draftOf(saved.values)); setError(''); setMessage(''); }}>Discard heatmap changes</Button>
      <Button type="submit" disabled={!dirty || !complete || busy}>{busy ? 'Saving…' : 'Save heatmap'}</Button>
    </div>
  </form>;
}
