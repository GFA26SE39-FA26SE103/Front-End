import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { useConfigFreshness } from './useConfigFreshness';
import { ConfigFreshnessNotice } from './ConfigFreshnessNotice';
const transport = vi.hoisted(() => ({ listener: (_event: string) => {} }));
vi.mock('./operations', () => ({ isRealtimeConnected: () => true, REALTIME_RECONCILE_MS: 30000,
  subscribeRealtime: (listener: (event: string) => void) => { transport.listener = listener; return () => {}; },
}));
afterEach(() => vi.useRealTimers());
it('renders a conflict notice without overwriting the editor input', async () => {
  vi.useFakeTimers();
  const read = vi.fn(async (_signal: AbortSignal) => ({ version: 1 }));
  function Editor() {
    const [title, setTitle] = useState('Saved title');
    return <><input aria-label="Title" value={title} onChange={event => setTitle(event.target.value)} />
      <ConfigFreshnessNotice scope="policy" baseline={{ version: 1 }} read={read} /></>;
  }
  render(<Editor />);
  await act(() => vi.advanceTimersByTimeAsync(0));
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'My unsaved title' } });
  read.mockResolvedValue({ version: 2 });
  await act(async () => { transport.listener('config'); await vi.advanceTimersByTimeAsync(100); });
  expect(screen.getByRole('status')).toHaveTextContent('Saved settings have changed');
  expect(screen.getByLabelText('Title')).toHaveValue('My unsaved title');
  expect(screen.getByRole('button', { name: 'Reload saved settings' })).toBeEnabled();
});
it('checks the saved snapshot on hints but never replaces unsaved form data', async () => {
  vi.useFakeTimers(); const baseline = { version: 1 }; const draft = { title: 'My unsaved input' };
  const read = vi.fn(async (_signal: AbortSignal) => baseline);
  const hook = renderHook(() => useConfigFreshness('policy-a', baseline, read));
  await act(() => vi.advanceTimersByTimeAsync(0)); expect(hook.result.current).toBe(false);
  read.mockResolvedValue({ version: 2 });
  await act(async () => { transport.listener('config'); await vi.advanceTimersByTimeAsync(100); });
  expect(hook.result.current).toBe(true); expect(draft.title).toBe('My unsaved input'); hook.unmount();
});
it('ignores unrelated snapshots, clears after save/reload and pauses during writes', async () => {
  vi.useFakeTimers(); const read = vi.fn(async (_signal: AbortSignal) => ({ version: 1 }));
  const hook = renderHook(({ version, busy }) => useConfigFreshness('a', { version }, read, busy),
    { initialProps: { version: 1, busy: false } });
  await act(() => vi.advanceTimersByTimeAsync(0));
  await act(async () => { transport.listener('config'); await vi.advanceTimersByTimeAsync(100); });
  expect(hook.result.current).toBe(false);
  hook.rerender({ version: 1, busy: true }); const calls = read.mock.calls.length;
  await act(async () => { transport.listener('config'); await vi.advanceTimersByTimeAsync(60000); });
  expect(read).toHaveBeenCalledTimes(calls);
  read.mockResolvedValue({ version: 2 }); hook.rerender({ version: 2, busy: false });
  await act(() => vi.advanceTimersByTimeAsync(0)); expect(hook.result.current).toBe(false); hook.unmount();
});
