import { DefaultHttpClient, HubConnectionBuilder, LogLevel, NullLogger, type HttpRequest, type HttpResponse } from '@microsoft/signalr';
import { apiResourceUrl } from '../api/client';
import { loadSession, type AuthSession } from '../auth/session';

export type RealtimeEvent = 'tasks' | 'notifications' | 'events' | 'incidents' | 'camera' | 'health' | 'workforce' | 'manager' | 'recommendations' | 'config' | 'resync' | 'connection';
export type RealtimeConnection = {
  start(): Promise<void>; stop(): Promise<void>; invoke(method: string, ...args: unknown[]): Promise<unknown>;
  on(name: string, handler: (cameraId?: string) => void): void;
  onclose(handler: () => void): void; onreconnecting(handler: () => void): void; onreconnected(handler: () => void): void;
};
// SignalR sends Close without awaiting it. Let the pending send finish before
// long polling deletes that connection. Never delay GETs or swallow HTTP errors.
export class OperationsHttpClient extends DefaultHttpClient {
  private pending?: Promise<HttpResponse>;

  override async send(request: HttpRequest): Promise<HttpResponse> {
    if (request.method === 'DELETE' && this.pending) {
      await this.pending.catch(() => undefined);
    }
    if (request.method !== 'POST') return super.send(request);
    const send = this.pending = super.send(request);
    try { return await send; }
    finally { if (this.pending === send) this.pending = undefined; }
  }
}

const buildConnection = (token: () => string): RealtimeConnection => new HubConnectionBuilder()
  .withUrl(apiResourceUrl('/hubs/operations'), {
    accessTokenFactory: token, withCredentials: false, httpClient: new OperationsHttpClient(NullLogger.instance),
  })
  .withAutomaticReconnect([0, 2000, 10000, 30000]).configureLogging(LogLevel.None).build();

/** One reference-counted connection. Messages invalidate existing REST loaders, never patch business state. */
export function createRealtimeClient(getSession = loadSession, build = buildConnection) {
  const listeners = new Set<(event: RealtimeEvent) => void>();
  const cameras = new Map<string, number>();
  const readyCameras = new Set<string>();
  let joinCamera: ((id: string) => Promise<void>) | undefined;
  let socket: RealtimeConnection | undefined;
  let key = '';
  let activeToken = '';
  let activeUntil = 0;
  let online = false;
  let generation = 0;
  let failures = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  const identity = (session: AuthSession | null) => session && Date.parse(session.expiresAt) > Date.now()
    && ['ADMIN', 'OPERATOR', 'MANAGER'].includes(session.user.role)
    && session.user.status === 'ACTIVE' && session.accessToken
    ? `${session.user.userId}:${session.user.role}` : '';
  const emit = (event: RealtimeEvent) => listeners.forEach(listener => listener(event));
  const setOnline = (value: boolean) => { if (online !== value) { online = value; emit('connection'); } };
  function stop() {
    generation++;
    activeToken = ''; activeUntil = 0;
    clearTimeout(retry); clearTimeout(expiry); clearInterval(heartbeat);
    const previous = socket; socket = undefined;
    readyCameras.clear(); joinCamera = undefined;
    setOnline(false);
    if (previous) void previous.stop().catch(() => {});
  }
  function scheduleRetry() {
    clearTimeout(retry);
    retry = setTimeout(() => { key = ''; check(); }, Math.min(5000 * 2 ** failures++, 30000));
  }
  function check() {
    if (!listeners.size) return;
    const session = getSession();
    const next = identity(session);
    if (next === key && (!session || !next || !socket || session.accessToken === activeToken)) return;
    // A normal renewal for the same principal leaves the original transport
    // valid only until its original expiry. Reconnects use the latest token.
    if (next === key && session && online && Date.parse(session.expiresAt) > activeUntil && Date.now() < activeUntil) {
      activeToken = session.accessToken;
      return;
    }
    stop(); key = next;
    if (!next || !session) return;
    const epoch = generation;
    activeToken = session.accessToken;
    activeUntil = Date.parse(session.expiresAt);
    const connection = build(() => {
      const latest = getSession();
      return generation === epoch && latest && identity(latest) === next ? latest.accessToken : '';
    });
    socket = connection;
    const valid = () => socket === connection && generation === epoch && identity(getSession()) === next;
    joinCamera = async id => {
      if (!valid() || !online || !cameras.has(id) || readyCameras.has(id)) return;
      try {
        await connection.invoke('WatchCamera', id);
        if (!valid()) return;
        if (!cameras.has(id)) { await connection.invoke('UnwatchCamera', id); return; }
        readyCameras.add(id); emit('resync');
      } catch { /* Unauthorized/unavailable subscriptions retain REST polling. */ }
    };
    let validating = false;
    async function validate(resync = false) {
      if (!valid() || validating) return;
      validating = true;
      try {
        await connection.invoke('Ping');
        if (!valid()) return;
        setOnline(true); failures = 0;
        if (resync) emit('resync');
        for (const id of cameras.keys()) void joinCamera?.(id);
      } catch {
        if (!valid()) return;
        stop(); scheduleRetry();
      } finally { validating = false; }
    }
    connection.on('TasksChanged', () => { if (valid()) emit('tasks'); });
    connection.on('NotificationsChanged', () => { if (valid()) emit('notifications'); });
    connection.on('EventsChanged', () => { if (valid()) emit('events'); });
    connection.on('IncidentsChanged', () => { if (valid()) emit('incidents'); });
    connection.on('HealthChanged', () => { if (valid()) emit('health'); });
    connection.on('WorkforceChanged', () => { if (valid()) emit('workforce'); });
    connection.on('ManagerChanged', () => { if (valid()) emit('manager'); });
    connection.on('RecommendationsChanged', () => { if (valid()) emit('recommendations'); });
    connection.on('ConfigChanged', () => { if (valid()) emit('config'); });
    connection.on('CameraRuntimeChanged', id => { if (valid() && id && readyCameras.has(id)) emit('camera'); });
    connection.onreconnecting(() => { if (valid()) { readyCameras.clear(); setOnline(false); } });
    connection.onreconnected(() => { if (valid()) void validate(true); });
    connection.onclose(() => { if (valid()) { stop(); scheduleRetry(); } });
    expiry = setTimeout(() => { stop(); key = ''; check(); }, Math.min(Math.max(1, Date.parse(session.expiresAt) - Date.now()), 2147483647));
    void connection.start().then(() => {
      if (!valid()) return;
      heartbeat = setInterval(() => void validate(), 30000);
      void validate(true);
    }).catch(() => { if (valid()) { stop(); scheduleRetry(); } });
  }
  function visible() { check(); if (document.visibilityState !== 'hidden') emit('resync'); }
  return {
    connected: () => online,
    cameraReady: (id: string) => online && readyCameras.has(id),
    watchCamera(id: string) {
      if (!cameras.has(id) && cameras.size >= 16) return () => {};
      cameras.set(id, (cameras.get(id) ?? 0) + 1);
      void joinCamera?.(id);
      return () => {
        const remaining = (cameras.get(id) ?? 1) - 1;
        if (remaining > 0) { cameras.set(id, remaining); return; }
        cameras.delete(id); readyCameras.delete(id);
        if (online) void socket?.invoke('UnwatchCamera', id).catch(() => {});
      };
    },
    subscribe(listener: (event: RealtimeEvent) => void) {
      listeners.add(listener);
      if (listeners.size === 1) {
        window.addEventListener('auth:changed', check);
        window.addEventListener('auth:expired', check);
        window.addEventListener('storage', check);
        document.addEventListener('visibilitychange', visible);
        check();
      }
      return () => {
        listeners.delete(listener);
        // React disposes the old route before subscribing the new route.
        if (!listeners.size) queueMicrotask(() => {
          if (listeners.size) return;
          window.removeEventListener('auth:changed', check);
          window.removeEventListener('auth:expired', check);
          window.removeEventListener('storage', check);
          document.removeEventListener('visibilitychange', visible);
          stop(); key = ''; failures = 0;
        });
      };
    },
  };
}

const client = createRealtimeClient();
// Existing page tests own their API mocks. The connection manager has dedicated transport tests.
export const subscribeRealtime = (listener: (event: RealtimeEvent) => void): (() => void) =>
  import.meta.env.MODE === 'test' || import.meta.env.VITE_REALTIME_ENABLED === 'false' ? () => {} : client.subscribe(listener);
export const isRealtimeConnected = client.connected;
export const REALTIME_RECONCILE_MS = 30000;

export const watchRealtimeCamera = (id: string): (() => void) =>
  import.meta.env.MODE === 'test' || import.meta.env.VITE_REALTIME_ENABLED === 'false' ? () => {} : client.watchCamera(id);
export const isRealtimeCameraReady = client.cameraReady;
