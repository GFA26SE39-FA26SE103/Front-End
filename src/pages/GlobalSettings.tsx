import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useConfirm } from '../components/ConfirmDialog';
import { getNotificationSettings, updateNotificationSettings, type NotificationSettings } from '../api/notifications';
import { AdminLayout } from '../components/AdminLayout';
import { Button, Card, CardHeader, Callout, Toggle } from '../components/ui';
import CrowdHeatmapSettingsCard from './CrowdHeatmapSettingsCard';
import RecommendationSettingsCard from './RecommendationSettingsCard';
import s from './NotificationCenter.module.css';

type Draft = Pick<NotificationSettings, 'pushEnabled' | 'taskOfferPushEnabled' | 'taskUpdatePushEnabled' | 'shiftSwapPushEnabled'>;
const draftOf = (value: NotificationSettings): Draft => ({
  pushEnabled: value.pushEnabled,
  taskOfferPushEnabled: value.taskOfferPushEnabled,
  taskUpdatePushEnabled: value.taskUpdatePushEnabled,
  shiftSwapPushEnabled: value.shiftSwapPushEnabled,
});

export default function GlobalSettings() {
  const navigate = useNavigate();
  const { confirm, confirmDialog } = useConfirm();
  const [aiDirty, setAiDirty] = useState(false);
  const [heatmapDirty, setHeatmapDirty] = useState(false);
  const [saved, setSaved] = useState<NotificationSettings | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = async () => {
    setError('');
    try {
      const value = await getNotificationSettings();
      setSaved(value);
      setDraft(draftOf(value));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Notification settings could not be loaded.');
    }
  };

  useEffect(() => {
    let active = true;
    getNotificationSettings().then((value) => {
      if (!active) return;
      setSaved(value);
      setDraft(draftOf(value));
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'Notification settings could not be loaded.');
    });
    return () => { active = false; };
  }, []);
  const dirty = useMemo(() => saved && draft ? JSON.stringify(draftOf(saved)) !== JSON.stringify(draft) : false, [saved, draft]);

  useEffect(() => {
    if (!dirty && !aiDirty && !heatmapDirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    const intercept = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(anchor instanceof HTMLAnchorElement) || anchor.hasAttribute('download') || (anchor.target && anchor.target !== '_self')) return;
      const target = new URL(anchor.href, window.location.href);
      if (target.origin !== window.location.origin || target.pathname + target.search === window.location.pathname + window.location.search) return;
      event.preventDefault();
      event.stopPropagation();
      void confirm({ title: 'Discard changes?', message: 'Notification, heatmap or AI settings have unsaved changes.', confirmLabel: 'Discard changes', cancelLabel: 'Keep editing' })
        .then(discard => { if (discard) navigate(target.pathname + target.search + target.hash); });
    };
    window.addEventListener('beforeunload', warn);
    document.addEventListener('click', intercept, true);
    return () => { window.removeEventListener('beforeunload', warn); document.removeEventListener('click', intercept, true); };
  }, [dirty, aiDirty, heatmapDirty, confirm, navigate]);

  const save = async () => {
    if (!saved || !draft || busy) return;
    if (saved.pushEnabled && !draft.pushEnabled && !await confirm({ title: 'Pause Staff mobile push?', message: 'Staff will no longer receive mobile push notifications. Web and in-app notifications remain enabled.', confirmLabel: 'Pause mobile push' })) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const value = await updateNotificationSettings({ ...draft, expectedUpdatedAt: saved.updatedAt });
      setSaved(value); setDraft(draftOf(value)); setMessage('Notification settings saved.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Notification settings could not be saved.');
    } finally { setBusy(false); }
  };

  return (
    <AdminLayout title="Global settings">
      <div className={s.settingsPage}>
        <Card>
          <CardHeader title="Staff mobile notifications" />
          {!saved || !draft ? (
            <div className={s.state}>
              {error ? <><p role="alert">{error}</p><Button variant="secondary" onClick={() => void load()}>Retry</Button></> : <p role="status">Loading notification settings…</p>}
            </div>
          ) : (
            <div className={s.settingsBody}>
              {!saved.pushConfigured && (
                <Callout tone="warning" icon="alert-warning">
                  Mobile push unavailable — server configuration required.
                </Callout>
              )}
              <SettingRow title="Enable mobile push" detail="Push delivery to Staff mobile devices only.">
                <Toggle size="md" label="Enable mobile push" on={draft.pushEnabled} disabled={!saved.pushConfigured || busy}
                  onChange={(pushEnabled) => setDraft({ ...draft, pushEnabled })} />
              </SettingRow>
              {!draft.pushEnabled && <p>Mobile push paused. Category preferences are preserved.</p>}
              <div className={s.categoryGroup} aria-label="Push categories">
                <SettingRow title="Task offers" detail="New task offers sent to eligible Staff devices.">
                  <Toggle label="Task offers" on={draft.taskOfferPushEnabled} disabled={!saved.pushConfigured || !draft.pushEnabled || busy}
                    onChange={(taskOfferPushEnabled) => setDraft({ ...draft, taskOfferPushEnabled })} />
                </SettingRow>
                <SettingRow title="Task updates" detail="Assignments, withdrawals, escalations and event-clear updates.">
                  <Toggle label="Task updates" on={draft.taskUpdatePushEnabled} disabled={!saved.pushConfigured || !draft.pushEnabled || busy}
                    onChange={(taskUpdatePushEnabled) => setDraft({ ...draft, taskUpdatePushEnabled })} />
                </SettingRow>
                <SettingRow title="Shifts & swaps" detail="Published schedules, shift changes and swap updates.">
                  <Toggle label="Shifts & swaps" on={draft.shiftSwapPushEnabled} disabled={!saved.pushConfigured || !draft.pushEnabled || busy}
                    onChange={(shiftSwapPushEnabled) => setDraft({ ...draft, shiftSwapPushEnabled })} />
                </SettingRow>
              </div>
              <Callout tone="info" icon="info">Web and in-app notifications are unaffected.</Callout>
              {error && <p className={s.error} role="alert">{error}</p>}
              {message && <p className={s.success} role="status">{message}</p>}
              {dirty && <p>Unsaved notification changes</p>}
              <div className={s.actions}>
                <Button variant="secondary" disabled={!dirty || busy} onClick={() => { setDraft(draftOf(saved)); setError(''); setMessage(''); }}>Discard changes</Button>
                <Button disabled={!dirty || busy || !saved.pushConfigured} onClick={() => void save()}>{busy ? 'Saving…' : 'Save notifications'}</Button>
              </div>
            </div>
          )}
        </Card>
        <CrowdHeatmapSettingsCard onDirtyChange={setHeatmapDirty} />
        <RecommendationSettingsCard onDirtyChange={setAiDirty} />
      </div>
      {confirmDialog}
    </AdminLayout>
  );
}

function SettingRow({ title, detail, children }: { title: string; detail: string; children: ReactNode }) {
  return <div className={s.settingRow}><div><h3>{title}</h3><p>{detail}</p></div>{children}</div>;
}
