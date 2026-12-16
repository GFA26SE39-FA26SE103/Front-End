import { act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { observeRealtimeRefresh } from './refresh';

const transport = vi.hoisted(() => ({ online: true, listener: (_topic: string) => {}, unsubscribe: vi.fn() }));
vi.mock('./operations', () => ({
  isRealtimeConnected: () => transport.online, REALTIME_RECONCILE_MS: 30000,
  subscribeRealtime: (listener: (topic: string) => void) => { transport.listener = listener; return transport.unsubscribe; },
}));
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('realtime refresh scheduling', () => {
  it('coalesces push, reconciles while connected, restores fallback and cleans up', async () => {
    vi.useFakeTimers(); transport.online = true;
    const refresh = vi.fn(async () => {});
    const stop = observeRealtimeRefresh(refresh, ['notifications'], 5000);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(refresh).toHaveBeenCalledTimes(1);
    transport.listener('notifications'); transport.listener('notifications');
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(refresh).toHaveBeenCalledTimes(2);
    await act(() => vi.advanceTimersByTimeAsync(30000));
    expect(refresh).toHaveBeenCalledTimes(3);
    transport.online = false; transport.listener('connection');
    await act(() => vi.advanceTimersByTimeAsync(5100));
    expect(refresh).toHaveBeenCalledTimes(5);
    stop(); const calls = refresh.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(30000));
    expect(refresh).toHaveBeenCalledTimes(calls);
    expect(transport.unsubscribe).toHaveBeenCalled();
  });

  it('queues one refresh behind a slow request without overlapping or starving it', async () => {
    vi.useFakeTimers(); transport.online = true;
    let finish!: () => void;
    const refresh = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    const stop = observeRealtimeRefresh(refresh, ['events'], 5000);
    transport.listener('events'); transport.listener('events');
    await act(() => vi.advanceTimersByTimeAsync(20000));
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => { finish(); await vi.advanceTimersByTimeAsync(100); });
    expect(refresh).toHaveBeenCalledTimes(2);
    stop(); finish();
  });

  it('pauses hidden tabs and immediately resnapshots on return', async () => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const refresh = vi.fn(async () => {});
    const stop = observeRealtimeRefresh(refresh, ['events'], 5000);
    await act(() => vi.advanceTimersByTimeAsync(0));
    visibility.mockReturnValue('hidden'); document.dispatchEvent(new Event('visibilitychange'));
    transport.listener('events'); await act(() => vi.advanceTimersByTimeAsync(60000));
    expect(refresh).toHaveBeenCalledTimes(1);
    visibility.mockReturnValue('visible'); document.dispatchEvent(new Event('visibilitychange'));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(refresh).toHaveBeenCalledTimes(2); stop();
  });
});
