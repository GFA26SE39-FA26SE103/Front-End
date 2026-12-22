import { useEffect, useState } from 'react';
import { TextModelPicker } from './TextModelPicker';
import { loadTextModels, loadAiSettings, saveAiSettings, testAiSettings, type RecommendationSettings } from '../api/recommendationSettings';
import { Button, Card, CardHeader } from '../components/ui';
import s from './NotificationCenter.module.css';
import { ConfigFreshnessNotice } from '../realtime/ConfigFreshnessNotice';

// Exact IDs keep specialist variants and dated snapshots out of the picker.
const preferredModels = [
  'gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna',
  'gpt-5-mini', 'gpt-4.1-mini', 'gpt-4o-mini',
];

type Props = { onDirtyChange?: (dirty: boolean) => void };

export default function RecommendationSettingsCard({ onDirtyChange }: Props) {
  const [settings, setSettings] = useState<RecommendationSettings>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    loadAiSettings().then(value => { if (active) setSettings(value); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [attempt]);
  return <Card>
    <CardHeader title="AI recommendations" />
    {settings ? <SettingsForm initial={settings} onDirtyChange={onDirtyChange} /> : failed ?
      <div className={s.state}><p role="alert">Could not load AI settings.</p>
        <Button variant="secondary" onClick={() => { setFailed(false); setAttempt(attempt + 1); }}>Retry</Button></div>
      : <p>Loading AI settings…</p>}
  </Card>;
}

function SettingsForm({ initial, onDirtyChange }: Props & { initial: RecommendationSettings }) {
  const [saved, setSaved] = useState(initial);
  const [model, setModel] = useState(initial.model);
  const [keyMode, setKeyMode] = useState<'keep' | 'replace' | 'default'>('keep');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<'test' | 'save' | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const effectiveModel = model || saved.defaultModel;
  const [catalog, setCatalog] = useState<string[]>([]);
  const [catalogError, setCatalogError] = useState('');
  const [loading, setLoading] = useState(false);
  const [requested, setRequested] = useState(false);
  const [retry, setRetry] = useState(0);
  const models = preferredModels.filter(m => catalog.includes(m));
  const current = saved.model ?? saved.defaultModel;
  const dirty = model !== saved.model || keyMode !== 'keep';
  useEffect(() => { onDirtyChange?.(dirty); return () => onDirtyChange?.(false); }, [dirty, onDirtyChange]);
  const hasKey = keyMode === 'replace' ? Boolean(key.trim()) :
    keyMode === 'default' || saved.keySource === 'default' ? saved.hasDefaultKey : saved.keySource === 'custom';
  const ready = !!effectiveModel && hasKey && !busy && (effectiveModel === current || models.includes(effectiveModel));
  useEffect(() => {
    const controller = new AbortController();
    if (!hasKey || (keyMode === 'replace' && !requested)) return;
    loadTextModels(keyMode === 'replace' ? key.trim() : undefined, keyMode === 'default', controller.signal)
      .then(items => { if (!controller.signal.aborted) setCatalog(items); })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setCatalogError(e instanceof Error ? e.message : 'Could not load models.');
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [saved.revision, keyMode, hasKey, key, requested, retry]);
  function switchKey(mode: 'keep' | 'replace' | 'default', next = '') {
    if (mode !== 'keep' && model !== saved.model) setModel(saved.model);
    setKeyMode(mode); setKey(next); setRequested(false); setCatalog([]); setCatalogError(''); setLoading(false);
  }
  const clear = () => { setError(''); setMessage(''); };
  function reset(value: RecommendationSettings) {
    setSaved(value); setModel(value.model);
    if (keyMode !== 'keep') switchKey('keep');
    clear();
  }
  async function submit(action: 'test' | 'save') {
    const change = { revision: saved.revision, model, reasoningEffort: model === saved.model ? saved.reasoningEffort : null,
      apiKey: keyMode === 'replace' ? key.trim() : undefined, useDefaultKey: keyMode === 'default' };
    setBusy(action); clear();
    try {
      if (action === 'test') {
        await testAiSettings(change);
        setMessage(dirty ? 'Connected. Save to apply these changes.' : 'Connection successful.');
      } else {
        reset(await saveAiSettings(change));
        setMessage('AI settings saved.');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not verify the AI settings.');
    } finally { setBusy(null); }
  }
  return <div className={s.settingsBody}>
    <ConfigFreshnessNotice scope="recommendation-settings" baseline={saved} read={loadAiSettings} busy={busy !== null} />
    <div className={s.aiFields}>
      <TextModelPicker models={models} value={effectiveModel ?? ''} disabled={!!busy}
        onChange={m => { clear(); setModel(m === saved.defaultModel ? null : m); }} />
      <div className={s.aiKey}>
        <div><strong>API key</strong>
          {keyMode === 'replace' ?
            <input type="password" aria-label="New API key" autoComplete="new-password" placeholder="Enter new API key"
              disabled={!!busy} value={key} onChange={e => { clear(); switchKey('replace', e.target.value); }} /> :
            <span className={s.maskedKey} aria-label={hasKey ? 'API key configured' : undefined}>
              {hasKey ? '••••••' : saved.keySource === 'unreadable' ? 'Key unavailable' : 'Not configured'}
            </span>}
        </div>
        {keyMode === 'replace' && <Button variant="secondary" disabled={!!busy || loading || key.trim().length < 8}
          onClick={() => { setCatalogError(''); setLoading(true); setRequested(true); setRetry(v => v + 1); }}>
          {loading ? 'Loading…' : 'Load models'}</Button>}
        {saved.keySource !== 'default' && saved.hasDefaultKey && keyMode !== 'default' &&
          <Button variant="secondary" disabled={!!busy} onClick={() => { clear(); switchKey('default'); }}>Use server key</Button>}
        {keyMode !== 'replace' && <Button variant="secondary" disabled={!!busy}
          onClick={() => { clear(); switchKey('replace'); }}>{hasKey ? 'Change key' : 'Set key'}</Button>}
      </div>
    </div>
    {catalog.length > 0 && !models.length && <p role="status">No suggested models available for this key.</p>}
    {catalogError && <div className={s.error} role="alert">{catalogError} {keyMode !== 'replace' &&
      <Button variant="secondary" disabled={!!busy} onClick={() => { setCatalogError(''); setRetry(v => v + 1); }}>Retry</Button>}</div>}
    {error && <p role="alert" className={s.error}>{error}</p>}
    {message && <p role="status" className={s.success}>{message}</p>}
    {dirty && <p>Unsaved AI changes</p>}
    <div className={s.actions}>
      {dirty && <Button variant="secondary" disabled={!!busy} onClick={() => reset(saved)}>Discard AI changes</Button>}
      <Button variant="secondary" disabled={!ready} onClick={() => void submit('test')}>{busy === 'test' ? 'Testing…' : 'Test connection'}</Button>
      <Button disabled={!ready || !dirty} onClick={() => void submit('save')}>{busy === 'save' ? 'Verifying…' : 'Save AI settings'}</Button>
    </div>
  </div>;
}
