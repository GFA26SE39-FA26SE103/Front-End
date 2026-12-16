import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useLoad } from './useLoad';

const transport = vi.hoisted(() => ({ listener: (_event: string) => {} }));
vi.mock('../../realtime/operations', () => ({
  isRealtimeConnected: () => true, REALTIME_RECONCILE_MS: 30000,
  subscribeRealtime: (listener: (event: string) => void) => { transport.listener = listener; return () => {}; },
}));
afterEach(() => vi.useRealTimers());

it('refreshes workforce data without blanking it, pauses during editing and resyncs when closed', async () => {
  vi.useFakeTimers();
  const load = vi.fn(async (_signal: AbortSignal) => 'first');
  const hook = renderHook(({ paused }) => useLoad('week-a', load, 'week-a', { topic: 'workforce', paused }),
    { initialProps: { paused: false } });
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(hook.result.current.data).toBe('first');
  load.mockResolvedValue('updated');
  await act(async () => { transport.listener('workforce'); await vi.advanceTimersByTimeAsync(100); });
  expect(hook.result.current.data).toBe('updated');
  hook.rerender({ paused: true });
  await act(() => vi.advanceTimersByTimeAsync(0));
  const calls = load.mock.calls.length;
  await act(async () => { transport.listener('workforce'); await vi.advanceTimersByTimeAsync(60000); });
  expect(load).toHaveBeenCalledTimes(calls);
  hook.rerender({ paused: false });
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(load).toHaveBeenCalledTimes(calls + 1);
  hook.unmount();
});

it('keeps the previous snapshot after a background failure and discards late results from another week', async () => {
  vi.useFakeTimers();
  let finish!: (value: string) => void;
  const load = vi.fn(async (_signal: AbortSignal) => 'first');
  const hook = renderHook(({ week }) => useLoad(week, load, week, { topic: 'workforce' }), { initialProps: { week: 'a' } });
  await act(() => vi.advanceTimersByTimeAsync(0));
  load.mockRejectedValueOnce(new Error('Offline'));
  await act(async () => { transport.listener('workforce'); await vi.advanceTimersByTimeAsync(100); });
  expect(hook.result.current.data).toBe('first'); expect(hook.result.current.error).toContain('Could not reach the server');
  load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => { transport.listener('workforce'); await vi.advanceTimersByTimeAsync(100); });
  hook.rerender({ week: 'b' }); await act(() => vi.advanceTimersByTimeAsync(0));
  await act(async () => { finish('old-week'); });
  expect(hook.result.current.data).toBe('first'); expect(hook.result.current.error).toBe('');
  hook.unmount();
});
