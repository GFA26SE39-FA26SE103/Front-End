import { HubConnectionBuilder, LogLevel } from '@microsoft/signalr';
import { apiResourceUrl } from '../api/client';
import { loadSession, type AuthSession } from '../auth/session';

export type RealtimeEvent = 'tasks' | 'notifications' | 'resync' | 'connection';
export type RealtimeConnection = {
  start(): Promise<void>; stop(): Promise<void>; invoke(method: string): Promise<unknown>;
  on(name: string, handler: () => void): void;
  onclose(handler: () => void): void; onreconnecting(handler: () => void): void; onreconnected(handler: () => void): void;
};
const buildConnection = (token: () => string): RealtimeConnection => new HubConnectionBuilder()
  .withUrl(apiResourceUrl('/hubs/operations'), { accessTokenFactory: token, withCredentials: false })
  .withAutomaticReconnect([0, 2000, 10000, 30000]).configureLogging(LogLevel.None).build();

/** One reference-counted connection. Messages invalidate existing REST loaders, never patch business state. */
export function createRealtimeClient(getSession = loadSession, build = buildConnection) {
  const listeners = new Set<(event: RealtimeEvent) => void>();
  let socket: RealtimeConnection | undefined;
  let key = '';
  let online = false;
  let generation = 0;
  let failures = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  const identity = (session: AuthSession | null) => session && Date.parse(session.expiresAt) > Date.now()
    && ['ADMIN', 'OPERATOR', 'MANAGER'].includes(session.user.role)
    ? `${session.user.userId}:${session.user.role}:${session.accessToken}` : '';
  const emit = (event: RealtimeEvent) => listeners.forEach(listener => listener(event));
  const setOnline = (value: boolean) => { if (online !== value) { online = value; emit('connection'); } };
  function stop() {
    generation++;
    clearTimeout(retry); clearTimeout(expiry); clearInterval(heartbeat);
    const previous = socket; socket = undefined;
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
    if (next === key) return;
    stop(); key = next;
    if (!next || !session) return;
    const epoch = generation;
    const connection = build(() => identity(getSession()) === next ? getSession()!.accessToken : '');
    socket = connection;
    const valid = () => socket === connection && generation === epoch && identity(getSession()) === next;
    let validating = false;
    async function validate(resync = false) {
      if (!valid() || validating) return;
      validating = true;
      try {
        await connection.invoke('Ping');
        if (!valid()) return;
        setOnline(true); failures = 0;
        if (resync) emit('resync');
      } catch {
        if (!valid()) return;
        stop(); scheduleRetry();
      } finally { validating = false; }
    }
    connection.on('TasksChanged', () => { if (valid()) emit('tasks'); });
    connection.on('NotificationsChanged', () => { if (valid()) emit('notifications'); });
    connection.onreconnecting(() => { if (valid()) setOnline(false); });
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
        if (!listeners.size) {
          window.removeEventListener('auth:changed', check);
          window.removeEventListener('auth:expired', check);
          window.removeEventListener('storage', check);
          document.removeEventListener('visibilitychange', visible);
          stop(); key = ''; failures = 0;
        }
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
