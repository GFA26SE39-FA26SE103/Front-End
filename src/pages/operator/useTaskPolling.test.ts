import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useTaskPolling } from './useTaskPolling';
const realtime = vi.hoisted(() => ({ online: true, listener: (_event: string) => {} }));
vi.mock('../../realtime/operations', () => ({
  REALTIME_RECONCILE_MS: 30000,
  isRealtimeConnected: () => realtime.online,
  subscribeRealtime: (listener: (event: string) => void) => { realtime.listener = listener; return () => {}; },
}));
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('task polling lifecycle', () => {
  it('does not starve refresh under continuous task invalidations', async () => {
    vi.useFakeTimers(); realtime.online = true;
    const load = vi.fn(async (_signal: AbortSignal) => 'saved');
    const hook = renderHook(() => useTaskPolling(load, false, true));
    await act(() => vi.advanceTimersByTimeAsync(0));
    const burst = setInterval(() => realtime.listener('tasks'), 20);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(load.mock.calls.length).toBeGreaterThan(2);
    clearInterval(burst); hook.unmount();
  });
  it('refreshes on push and reconnect; keeps slow reconciliation and fast offline fallback', async () => {
    vi.useFakeTimers(); realtime.online = true;
    const load = vi.fn(async (_signal: AbortSignal) => 'saved');
    const hook = renderHook(() => useTaskPolling(load, false, true));
    await act(() => vi.advanceTimersByTimeAsync(0));
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(load).toHaveBeenCalledTimes(1);
    await act(async () => { realtime.listener('tasks'); await vi.advanceTimersByTimeAsync(100); });
    expect(load).toHaveBeenCalledTimes(2);
    await act(async () => { realtime.online = false; realtime.listener('connection'); await vi.advanceTimersByTimeAsync(100); });
    const calls = load.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(load.mock.calls.length).toBeGreaterThan(calls);
    await act(async () => { realtime.online = true; realtime.listener('resync'); await vi.advanceTimersByTimeAsync(100); });
    const restored = load.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(30000));
    expect(load.mock.calls.length).toBeGreaterThan(restored);
    hook.unmount();
  });
  it('never overlaps a pending request and aborts it on unmount', async () => {
    vi.useFakeTimers();
    const load = vi.fn((_signal: AbortSignal) => new Promise<string>(() => {}));
    const hook = renderHook(() => useTaskPolling(load));
    await act(() => vi.advanceTimersByTimeAsync(20000));
    expect(load).toHaveBeenCalledTimes(1);
    const signal = load.mock.calls[0][0];
    hook.unmount();
    expect(signal.aborted).toBe(true);
  });
  it('pauses in a hidden tab and refreshes on resume', async () => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const load = vi.fn(async (_signal: AbortSignal) => 'saved');
    const hook = renderHook(() => useTaskPolling(load));
    await act(async () => { await Promise.resolve(); });
    expect(hook.result.current.data).toBe('saved');
    visibility.mockReturnValue('hidden');
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    await act(() => vi.advanceTimersByTimeAsync(20000));
    expect(load).toHaveBeenCalledTimes(1);
    visibility.mockReturnValue('visible');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await Promise.resolve(); });
    expect(load).toHaveBeenCalledTimes(2);
    hook.unmount();
  });
  it('preserves the last result with an error instead of fabricating replacement data', async () => {
    vi.useFakeTimers();
    const load = vi.fn(async (_signal: AbortSignal) => 'saved');
    const hook = renderHook(() => useTaskPolling(load));
    await act(async () => { await Promise.resolve(); });
    load.mockRejectedValue(new Error('Backend unavailable'));
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(hook.result.current.data).toBe('saved');
    expect(hook.result.current.error).toBe('Backend unavailable');
    hook.unmount();
  });
});
