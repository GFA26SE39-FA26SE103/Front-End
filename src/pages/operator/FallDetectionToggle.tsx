import { useEffect, useState } from 'react';
import { getFallDetection, setFallDetection } from '../../api/monitoringRuntime';
import { Button } from '../../components/ui';

/** Turns the Fallen Person AI on for a demo and off afterwards; while off the pose model does not run. */
export function FallDetectionToggle() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void getFallDetection(controller.signal).then(status => setEnabled(status.enabled))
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
  if (error && enabled === null) return null;
  return <>
    <Button variant={enabled ? 'primary' : 'secondary'} aria-pressed={enabled ?? false} disabled={enabled === null || busy} onClick={() => void toggle()}>
      {enabled === null ? 'Fall detection…' : busy ? 'Switching…' : enabled ? 'Fall detection: On' : 'Fall detection: Off'}
    </Button>
    {error && <span role="alert">{error}</span>}
  </>;
}
