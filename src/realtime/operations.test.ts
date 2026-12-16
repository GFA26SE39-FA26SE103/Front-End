import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthSession } from '../auth/session';
import { createRealtimeClient, type RealtimeConnection } from './operations';

function connection() {
  const handlers = new Map<string, (id?: string) => void>();
  let closed = () => {};
  let reconnecting = () => {};
  let reconnected = () => {};
  const value: RealtimeConnection = {
    start: vi.fn().mockResolvedValue(undefined), stop: vi.fn().mockResolvedValue(undefined), invoke: vi.fn().mockResolvedValue(undefined),
    on: (name, handler) => { handlers.set(name, handler); },
    onclose: handler => { closed = handler; }, onreconnecting: handler => { reconnecting = handler; },
    onreconnected: handler => { reconnected = handler; },
  };
  return { value, emit: (name: string, id?: string) => handlers.get(name)?.(id), closed: () => closed(), reconnecting: () => reconnecting(), reconnected: () => reconnected() };
}
const session = (): AuthSession => ({ accessToken: 'test-token', expiresAt: new Date(Date.now() + 600_000).toISOString(),
  user: { userId: 'user-1', role: 'OPERATOR', status: 'ACTIVE', roleId: 'role', email: 'a@test', fullName: 'A' } });

describe('operations realtime', () => {
  afterEach(() => vi.useRealTimers());
  it('shares one connection, resyncs after connect/reconnect and falls back during disconnect', async () => {
    vi.useFakeTimers();
    const socket = connection();
    const build = vi.fn(() => socket.value);
    const client = createRealtimeClient(session, build);
    const events = vi.fn();
    const a = client.subscribe(events), b = client.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(build).toHaveBeenCalledTimes(1);
    expect(client.connected()).toBe(true);
    expect(events).toHaveBeenCalledWith('resync');
    socket.emit('EventsChanged'); expect(events).toHaveBeenCalledWith('events');
    socket.emit('IncidentsChanged'); expect(events).toHaveBeenCalledWith('incidents');
    socket.emit('HealthChanged'); expect(events).toHaveBeenCalledWith('health');
    socket.emit('WorkforceChanged'); expect(events).toHaveBeenCalledWith('workforce');
    socket.emit('ManagerChanged'); expect(events).toHaveBeenCalledWith('manager');
    socket.emit('RecommendationsChanged'); expect(events).toHaveBeenCalledWith('recommendations');
    socket.emit('ConfigChanged'); expect(events).toHaveBeenCalledWith('config');
    socket.emit('TasksChanged');
    expect(events).toHaveBeenCalledWith('tasks');
    socket.emit('NotificationsChanged');
    expect(events).toHaveBeenCalledWith('notifications');
    socket.reconnecting();
    expect(client.connected()).toBe(false);
    socket.reconnected();
    await vi.advanceTimersByTimeAsync(0);
    expect(client.connected()).toBe(true);
    a(); expect(socket.value.stop).not.toHaveBeenCalled();
    b(); expect(socket.value.stop).toHaveBeenCalledTimes(1);
  });
  it('authorizes camera watches, rejoins after reconnect and filters stale camera hints', async () => {
    vi.useFakeTimers();
    const socket = connection();
    const client = createRealtimeClient(session, () => socket.value);
    const events = vi.fn();
    const dispose = client.subscribe(events);
    const unwatch = client.watchCamera('camera-a');
    await vi.advanceTimersByTimeAsync(0);
    expect(socket.value.invoke).toHaveBeenCalledWith('WatchCamera', 'camera-a');
    expect(client.cameraReady('camera-a')).toBe(true);
    events.mockClear(); socket.emit('CameraRuntimeChanged', 'other-camera');
    expect(events).not.toHaveBeenCalled();
    socket.emit('CameraRuntimeChanged', 'camera-a'); expect(events).toHaveBeenCalledWith('camera');
    socket.reconnecting(); expect(client.cameraReady('camera-a')).toBe(false);
    socket.reconnected(); await vi.advanceTimersByTimeAsync(0);
    expect(vi.mocked(socket.value.invoke).mock.calls.filter(call => call[0] === 'WatchCamera')).toHaveLength(2);
    unwatch(); expect(client.cameraReady('camera-a')).toBe(false);
    expect(socket.value.invoke).toHaveBeenCalledWith('UnwatchCamera', 'camera-a');
    events.mockClear(); socket.emit('CameraRuntimeChanged', 'camera-a'); expect(events).not.toHaveBeenCalled();
    dispose();
  });
  it('keeps runtime polling when camera subscription is rejected without breaking tasks', async () => {
    vi.useFakeTimers(); const socket = connection();
    vi.mocked(socket.value.invoke).mockImplementation(async method => { if (method === 'WatchCamera') throw new Error('Forbidden'); });
    const client = createRealtimeClient(session, () => socket.value);
    const dispose = client.subscribe(() => {}), unwatch = client.watchCamera('camera-a');
    await vi.advanceTimersByTimeAsync(0);
    expect(client.connected()).toBe(true); expect(client.cameraReady('camera-a')).toBe(false);
    unwatch(); dispose();
  });
  it('retries initial failure and never accepts callbacks after logout', async () => {
    vi.useFakeTimers();
    let current: AuthSession | null = session();
    const first = connection(), second = connection();
    vi.mocked(first.value.start).mockRejectedValue(new Error('Offline'));
    const build = vi.fn().mockReturnValueOnce(first.value).mockReturnValue(second.value);
    const client = createRealtimeClient(() => current, build);
    const events = vi.fn();
    const dispose = client.subscribe(events);
    await vi.advanceTimersByTimeAsync(0);
    expect(client.connected()).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(client.connected()).toBe(true);
    current = null;
    window.dispatchEvent(new Event('auth:changed'));
    await vi.advanceTimersByTimeAsync(0);
    events.mockClear();
    second.emit('TasksChanged');
    expect(client.connected()).toBe(false);
    expect(events).not.toHaveBeenCalled();
    dispose();
  });
  it('reconnects with renewed credentials and closes at session expiry', async () => {
    vi.useFakeTimers();
    let current = { ...session(), expiresAt: new Date(Date.now() + 2000).toISOString() };
    const first = connection(), second = connection();
    const build = vi.fn().mockReturnValueOnce(first.value).mockReturnValue(second.value);
    const client = createRealtimeClient(() => current, build);
    const events = vi.fn();
    const dispose = client.subscribe(events);
    await vi.advanceTimersByTimeAsync(0);
    current = { ...current, accessToken: 'renewed' };
    window.dispatchEvent(new Event('auth:changed'));
    await vi.advanceTimersByTimeAsync(0);
    expect(first.value.stop).toHaveBeenCalledOnce();
    expect(build).toHaveBeenCalledTimes(2);
    events.mockClear(); first.emit('TasksChanged');
    expect(events).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2001);
    expect(client.connected()).toBe(false);
    expect(second.value.stop).toHaveBeenCalledOnce();
    dispose();
  });
});
