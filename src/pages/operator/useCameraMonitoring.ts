import { useEffect, useState } from 'react';
import { isRealtimeConnected, isRealtimeCameraReady, watchRealtimeCamera, REALTIME_RECONCILE_MS, subscribeRealtime } from '../../realtime/operations';
import type { Tone } from '../../components/ui';
import { getCameraIncidents, getCameraMonitoringRuntime, type CameraMonitoringRuntime, type IncidentFeed } from '../../api/monitoringRuntime';
import { getOperationalEvent, listOperationalEvents, type EventDetail, type OperationalEvent } from '../../api/operationalEvents';
import { listTasks } from '../../api/tasks';

/** What the Operator needs to know about the Task(s) raised for one Event. */
export type EventTaskSummary = { label: string; tone: Tone; taskId?: string; needsAssignment?: boolean };
export type CameraMonitoringState = { runtime: CameraMonitoringRuntime | null; feed: IncidentFeed | null; runtimeError: string; feedError: string; loading: boolean;
  events?: OperationalEvent[] | null; eventsError?: string; eventTasks?: Record<string, EventTaskSummary>; eventTasksLoading?: boolean; eventTasksError?: string;
  /** Zones whose checkout counters still have no reading after the start-up grace period. */
  stuckZoneIds?: string[] };
/** A checkout counter without a reading is normal for the first seconds after start; a fault only if it lasts. */
export const WARMUP_ISSUE = 'CHECKOUT_COVERAGE_UNAVAILABLE';
const WARMUP_GRACE_MS = 30_000;
const empty = (): CameraMonitoringState => ({ runtime: null, feed: null, events: null, runtimeError: '', feedError: '', eventsError: '', loading: true });

/** One status for the camera header: is AI actually watching this camera right now? */
export function monitoringStatus(runtime: CameraMonitoringRuntime | null, error = ''): { label: string; tone: Tone } | null {
  if (error) return { label: 'Status unavailable', tone: 'warning' };
  if (!runtime) return null;
  if (runtime.state === 'RUNNING' && !runtime.isStale) return { label: 'Monitoring', tone: 'success' };
  if (runtime.state === 'STARTING' || runtime.state === 'STOPPING') return { label: runtime.state === 'STARTING' ? 'Starting…' : 'Stopping…', tone: 'neutral' };
  // A finished demo video is not a fault; the camera's own health chip says enough.
  if (runtime.state === 'COMPLETED') return null;
  return { label: 'Not monitoring', tone: 'danger' };
}

export function summarizeEventTasks(tasks: EventDetail['tasks'], needsAssignment: Set<string>): EventTaskSummary {
  if (!tasks.length) return { label: 'No task yet', tone: 'neutral' };
  const newest = [...tasks].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const open = newest.filter(task => task.status !== 'VERIFIED' && task.status !== 'CANCELLED');
  const waiting = open.find(task => needsAssignment.has(task.taskId));
  if (waiting) return { label: 'Needs manual assignment', tone: 'danger', taskId: waiting.taskId, needsAssignment: true };
  const task = open[0];
  if (!task) return newest.some(item => item.status === 'VERIFIED') ? { label: 'Task verified', tone: 'success', taskId: newest.find(item => item.status === 'VERIFIED')!.taskId } : { label: 'Task cancelled', tone: 'neutral', taskId: newest[0].taskId };
  const who = task.assigneeName;
  switch (task.status) {
    case 'OFFERED': return { label: who ? `Waiting for ${who} to accept` : 'Offering to Staff…', tone: 'warning', taskId: task.taskId };
    case 'ACCEPTED': return { label: who ? `Accepted by ${who}` : 'Accepted', tone: 'primary', taskId: task.taskId };
    case 'IN_PROGRESS': return { label: who ? `In progress · ${who}` : 'In progress', tone: 'primary', taskId: task.taskId };
    case 'SUBMITTED': return { label: 'Awaiting verification', tone: 'warning', taskId: task.taskId };
    default: return { label: task.status.replaceAll('_', ' ').toLowerCase(), tone: 'neutral', taskId: task.taskId };
  }
}

export type LiveWorkspace = 'operator' | 'admin';

export function useCameraMonitoring(cameraId: string, enabled = true, pollInterval = 1000, workspace: LiveWorkspace = 'admin', taskInterval = 5000): CameraMonitoringState {
  const withTasks = workspace === 'operator';
  const [state, setState] = useState<CameraMonitoringState & { cameraId: string }>({ ...empty(), cameraId });
  const [eventTasks, setEventTasks] = useState<{ key: string; value: Record<string, EventTaskSummary>; error: string }>({ error: '', key: '', value: {} });
  useEffect(() => {
    if (!enabled || !cameraId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const message = (e: unknown) => e instanceof Error ? e.message : 'Monitoring request failed.';
    const warmupSince = new Map<string, number>();
    let loading = false, queued = false;
    let pushTimer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (!active) return;
      if (loading) { queued = true; return; }
      clearTimeout(timer); loading = true;
      const [runtime, feed, events] = await Promise.allSettled([
        getCameraMonitoringRuntime(cameraId, controller.signal),
        workspace === 'admin' ? getCameraIncidents(cameraId, { limit: 20 }, controller.signal) : null,
        // Events have no camera filter on the API; active ones are few, so filter here.
        listOperationalEvents({ status: 'ACTIVE', pageSize: 100 }, controller.signal)
          .then(page => page.items.filter(event => event.cameraId === cameraId)),
      ]);
      if (!active || controller.signal.aborted) return;
      const now = Date.now();
      const warming = runtime.status === 'fulfilled' ? runtime.value.zones.filter(zone => zone.issueCode === WARMUP_ISSUE).map(zone => zone.zoneId) : [];
      for (const id of [...warmupSince.keys()]) if (!warming.includes(id)) warmupSince.delete(id);
      for (const id of warming) if (!warmupSince.has(id)) warmupSince.set(id, now);
      const stuckZoneIds = warming.filter(id => now - warmupSince.get(id)! > WARMUP_GRACE_MS);
      setState(previous => ({ cameraId, loading: false, stuckZoneIds,
        runtime: runtime.status === 'fulfilled' ? runtime.value : previous.cameraId === cameraId ? previous.runtime : null,
        runtimeError: runtime.status === 'fulfilled' ? '' : message(runtime.reason),
        feed: feed.status === 'fulfilled' ? feed.value : previous.cameraId === cameraId ? previous.feed : null,
        feedError: feed.status === 'fulfilled' ? '' : message(feed.reason),
        events: events.status === 'fulfilled' ? events.value : previous.cameraId === cameraId ? previous.events : null,
        eventsError: events.status === 'fulfilled' ? '' : message(events.reason),
      }));
      loading = false;
      timer = setTimeout(() => void poll(), queued ? 100 : isRealtimeCameraReady(cameraId) ? 5000 : Math.max(20, pollInterval));
      queued = false;
    };
    const unsubscribe = subscribeRealtime(event => {
      if (!['camera', 'events', 'incidents', 'resync', 'connection'].includes(event)) return;
      if (loading) { queued = true; return; }
      if (pushTimer !== undefined) return;
      pushTimer = setTimeout(() => { pushTimer = undefined; void poll(); }, 100);
    });
    const unwatch = watchRealtimeCamera(cameraId);
    void poll();
    return () => { active = false; controller.abort(); clearTimeout(timer); clearTimeout(pushTimer); unwatch(); unsubscribe(); };
  }, [cameraId, enabled, pollInterval, workspace]);

  // Task status changes slowly, so it is refreshed on its own, slower timer and only while events are active.
  const eventKey = state.cameraId === cameraId ? (state.events ?? []).map(event => event.eventId).join(',') : '';
  useEffect(() => {
    if (!enabled || !withTasks || !eventKey) return;
    let active = true;
    let loading = false;
    let queued = false;
    let pushTimer: ReturnType<typeof setTimeout> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const load = async () => {
      if (!active) return;
      if (loading) { queued = true; return; }
      loading = true;
      clearTimeout(timer);
      const ids = eventKey.split(',');
      const [waiting, ...details] = await Promise.allSettled([
        listTasks({ needsAssignment: true }, controller.signal),
        ...ids.map(id => getOperationalEvent(id, controller.signal)),
      ]);
      if (!active || controller.signal.aborted) return;
      const needs = new Set(waiting.status === 'fulfilled' ? (waiting.value as { taskId: string }[]).map(task => task.taskId) : []);
      const value: Record<string, EventTaskSummary> = {};
      ids.forEach((id, index) => {
        const detail = details[index];
        if (waiting.status === 'fulfilled' && detail.status === 'fulfilled') value[id] = summarizeEventTasks((detail.value as EventDetail).tasks, needs);
      });
      setEventTasks(previous => ({ key: eventKey, error: waiting.status === 'rejected' || details.some(detail => detail.status === 'rejected') ? 'Task status could not be refreshed. Any displayed task status may be out of date.' : '', value: { ...(previous.key === eventKey ? previous.value : {}), ...value } }));
      loading = false;
      timer = setTimeout(() => void load(), queued ? 100 : isRealtimeConnected() ? REALTIME_RECONCILE_MS : Math.max(20, taskInterval));
      queued = false;
    };
    const unsubscribe = subscribeRealtime(event => {
      if (event !== 'tasks' && event !== 'resync' && event !== 'connection') return;
      if (loading) { queued = true; return; }
      if (pushTimer !== undefined) return;
      pushTimer = setTimeout(() => { pushTimer = undefined; void load(); }, 100);
    });
    void load();
    return () => { active = false; unsubscribe(); controller.abort(); clearTimeout(pushTimer); if (timer !== undefined) clearTimeout(timer); };
  }, [enabled, withTasks, eventKey, taskInterval]);

  if (!enabled || state.cameraId !== cameraId) return empty();
  return withTasks ? { ...state, eventTasks: eventTasks.key === eventKey ? eventTasks.value : {}, eventTasksLoading: !!eventKey && eventTasks.key !== eventKey, eventTasksError: eventTasks.key === eventKey ? eventTasks.error : '' } : state;
}
