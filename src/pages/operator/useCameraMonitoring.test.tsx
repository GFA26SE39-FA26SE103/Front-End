import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCameraIncidents, getCameraMonitoringRuntime } from '../../api/monitoringRuntime';
import { listOperationalEvents } from '../../api/operationalEvents';
import { monitoringStatus, summarizeEventTasks, useCameraMonitoring } from './useCameraMonitoring';
vi.mock('../../api/monitoringRuntime', () => ({ getCameraIncidents: vi.fn(), getCameraMonitoringRuntime: vi.fn() }));
vi.mock('../../api/operationalEvents', () => ({ listOperationalEvents: vi.fn() }));
const runtime = { cameraId: 'a', state: 'STOPPED', reason: 'NO_ACTIVE_CONFIGURATION', zones: [], errorCode: null, videoSourceType: null, sessionId: null, sourceElapsedMs: null, observedAt: null, isStale: false, annotationContext: null };
const feed = { items: [], hasMore: false, nextCreatedAt: null, nextIncidentId: null };
describe('camera monitoring polling', () => {
  beforeEach(() => { vi.mocked(getCameraMonitoringRuntime).mockResolvedValue(runtime as Awaited<ReturnType<typeof getCameraMonitoringRuntime>>); vi.mocked(getCameraIncidents).mockResolvedValue(feed); vi.mocked(listOperationalEvents).mockResolvedValue({ items: [{ eventId: 'e', cameraId: 'a' }, { eventId: 'x', cameraId: 'b' }], totalCount: 2, page: 1, pageSize: 100, generatedAt: '', timeZone: '' } as unknown as Awaited<ReturnType<typeof listOperationalEvents>>); });
  afterEach(() => vi.useRealTimers());
  it('polls monitoring without the incident feed in the operator camera view', async () => {
    vi.mocked(getCameraIncidents).mockClear();
    vi.mocked(listOperationalEvents).mockResolvedValueOnce({ items: [], totalCount: 0, page: 1, pageSize: 100, generatedAt: '', timeZone: '' });
    const { result, unmount } = renderHook(() => useCameraMonitoring('a', true, 1000, 'operator'));
    await waitFor(() => expect(result.current.runtime).toEqual(runtime));
    expect(result.current.events).toEqual([]);
    expect(getCameraIncidents).not.toHaveBeenCalled();
    unmount();
  });
  it('waits for both requests before scheduling another cycle and aborts on unmount', async () => {
    vi.useFakeTimers();
    let resolve!: (value: typeof feed) => void;
    vi.mocked(getCameraIncidents).mockImplementation(() => new Promise(r => { resolve = r; }));
    const { unmount } = renderHook(() => useCameraMonitoring('a', true, 100));
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(getCameraMonitoringRuntime).toHaveBeenCalledTimes(1);
    expect(getCameraIncidents).toHaveBeenCalledTimes(1);
    await act(async () => { resolve(feed); await Promise.resolve(); await vi.advanceTimersByTimeAsync(100); });
    expect(getCameraIncidents).toHaveBeenCalledTimes(2);
    const signal = vi.mocked(getCameraMonitoringRuntime).mock.calls[0][1]!;
    unmount(); expect(signal.aborted).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(getCameraIncidents).toHaveBeenCalledTimes(2);
  });
  it('retains stale runtime after error without erasing the successful feed', async () => {
    const { result, unmount } = renderHook(() => useCameraMonitoring('a', true, 20));
    await waitFor(() => expect(result.current.runtime?.cameraId).toBe('a'));
    vi.mocked(getCameraMonitoringRuntime).mockRejectedValue(new Error('Runtime unavailable'));
    await waitFor(() => expect(result.current.runtimeError).toBe('Runtime unavailable'));
    expect(result.current.runtime?.cameraId).toBe('a');
    expect(monitoringStatus(result.current.runtime, result.current.runtimeError)?.label).toBe('Status unavailable');
    expect(result.current.feed).toEqual(feed);
    expect(result.current.feedError).toBe('');
    expect(result.current.events?.map(event => event.eventId)).toEqual(['e']);
    expect(listOperationalEvents).toHaveBeenCalledWith({ status: 'ACTIVE', pageSize: 100 }, expect.anything());
    unmount();
  });
  it('does not treat a failed feed as genuinely empty', async () => {
    vi.mocked(getCameraIncidents).mockRejectedValue(new Error('Feed unavailable'));
    const { result, unmount } = renderHook(() => useCameraMonitoring('a'));
    await waitFor(() => expect(result.current.feedError).toBe('Feed unavailable'));
    expect(result.current.feed).toBeNull();
    expect(result.current.runtime?.cameraId).toBe('a'); unmount();
  });
  it('ignores a late response from the previous camera', async () => {
    let resolve!: (value: typeof runtime) => void;
    vi.mocked(getCameraMonitoringRuntime).mockImplementation(id => id === 'a' ? new Promise(r => { resolve = r; }) : Promise.resolve({ ...runtime, cameraId: id } as Awaited<ReturnType<typeof getCameraMonitoringRuntime>>));
    const { result, rerender, unmount } = renderHook(({ id }) => useCameraMonitoring(id), { initialProps: { id: 'a' } });
    rerender({ id: 'b' }); await waitFor(() => expect(result.current.runtime?.cameraId).toBe('b'));
    await act(async () => resolve(runtime));
    expect(result.current.runtime?.cameraId).toBe('b'); unmount();
  });
  it('summarizes what the Operator must do about an event task', () => {
    const task = (status: string, assigneeName: string | null = null) => ({ taskId: 't1', title: 'Open checkout', status, priority: 'HIGH', assigneeName, createdAt: '2026-11-28T16:00:00Z' });
    expect(summarizeEventTasks([], new Set())).toEqual({ label: 'No task yet', tone: 'neutral' });
    expect(summarizeEventTasks([task('OFFERED')], new Set(['t1']))).toMatchObject({ label: 'Needs manual assignment', needsAssignment: true, taskId: 't1' });
    expect(summarizeEventTasks([task('OFFERED')], new Set()).label).toBe('Offering to Staff…');
    expect(summarizeEventTasks([task('ACCEPTED', 'Lan')], new Set()).label).toBe('Accepted by Lan');
    expect(summarizeEventTasks([task('SUBMITTED', 'Lan')], new Set()).label).toBe('Awaiting verification');
    expect(summarizeEventTasks([task('VERIFIED', 'Lan')], new Set()).label).toBe('Task verified');
  });
  it('gives the camera header one monitoring status', () => {
    const base = runtime as unknown as Parameters<typeof monitoringStatus>[0];
    expect(monitoringStatus(null)).toBeNull();
    expect(monitoringStatus({ ...base!, state: 'RUNNING' })?.label).toBe('Monitoring');
    expect(monitoringStatus({ ...base!, state: 'RUNNING', isStale: true })?.label).toBe('Not monitoring');
    expect(monitoringStatus({ ...base!, state: 'ERROR' })?.label).toBe('Not monitoring');
    expect(monitoringStatus({ ...base!, state: 'COMPLETED' })).toBeNull();
  });
});
