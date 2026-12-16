import { useConfirm } from '../components/ConfirmDialog';
import { Button } from '../components/ui';
import { useConfigFreshness } from './useConfigFreshness';

export function ConfigFreshnessNotice({ scope, baseline, read, busy = false }: {
  scope: string; baseline: unknown; read: (signal: AbortSignal) => Promise<unknown>; busy?: boolean;
}) {
  const changed = useConfigFreshness(scope, baseline, read, busy);
  const { guardDiscard, confirmDialog } = useConfirm();
  return <>{changed && <div role="status">
    <p>Saved settings have changed. Your unsaved edits have not been replaced.</p>
    <Button variant="secondary" disabled={busy} onClick={() => guardDiscard(true,
      'Reloading will discard unsaved changes on this page. Reload the latest saved settings?', () => window.location.reload())}>
      Reload saved settings
    </Button>
  </div>}{confirmDialog}</>;
}
