import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSession } from '../auth/session';
import type { SetupOverview } from '../api/setup';
import SystemHealth from './SystemHealth';

const transport = vi.hoisted(() => ({ listeners: new Set<(event: string) => void>() }));
vi.mock('../realtime/operations', () => ({
  isRealtimeConnected: () => false, REALTIME_RECONCILE_MS: 30000,
  subscribeRealtime: (listener: (event: string) => void) => {
    transport.listeners.add(listener); return () => transport.listeners.delete(listener);
  },
}));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const overview = (): SetupOverview => ({
  generatedAt: '2026-10-04T10:00:00Z', hasDefaultStore: true,
  totals: { floorCount: 1, zoneCount: 1, cameraCount: 1, configuredZoneCount: 1, activeConfigurationCount: 1, readyToActivateCount: 0, onlineCameraCount: 0, enabledCameraCount: 1, unresolvedHealthEventCount: 1 },
  steps: [], floors: [],
  cameras: [{ cameraId: 'camera-1', floorId: 'floor-1', floorName: 'Ground floor', code: 'CAM-01', name: 'Checkout camera', status: 'ACTIVE', healthStatus: 'OFFLINE', monitoringReadiness: 'NOT_READY', processingAvailability: 'UNKNOWN', activeHealthIssues: ['STREAM_UNAVAILABLE'], lastSeenAt: null, hasConnection: true, connectionValid: true, isEnabled: true, sourceType: 'LIVE', protocol: 'RTSP', lastTestResult: 'SUCCESS', lastTestedAt: '2026-10-04T09:00:00Z', issues: [{ code: 'CAMERA_HEALTH_OFFLINE', message: 'Investigate camera connectivity.' }] }],
  healthEvents: [{ healthEventId: 'event-1', cameraId: 'camera-1', cameraCode: 'CAM-01', eventType: 'STREAM_UNAVAILABLE', status: 'OPEN', detectedAt: '2026-10-04T09:30:00Z' }],
});

describe('System health', () => {
  let data: SetupOverview;
  let calls: { path: string; method: string }[];

  beforeEach(() => {
    transport.listeners.clear();
    data = overview(); calls = [];
    saveSession({ accessToken: 'admin-token', expiresAt: '2099-01-01T00:00:00Z', user: { userId: 'admin', email: 'admin@test.example', fullName: 'Admin', roleId: 'role', role: 'ADMIN', status: 'ACTIVE' } }, true);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname; const method = init?.method ?? 'GET';
      // The service-health panel has its own suite; keep these assertions about camera calls only.
      if (path === '/api/admin/service-health') return json({ services: [], issues: [], historyAvailable: true });
      calls.push({ path, method });
      if (path === '/api/setup/overview') return json(data);
      if (path === '/api/cameras/camera-1/health/check' && method === 'POST') {
        data.cameras[0].healthStatus = 'ONLINE'; data.cameras[0].monitoringReadiness = 'READY'; data.cameras[0].processingAvailability = 'AVAILABLE';
        data.cameras[0].activeHealthIssues = []; data.cameras[0].issues = []; data.cameras[0].lastSeenAt = '2026-10-04T10:01:00Z';
        data.totals.onlineCameraCount = 1; data.totals.unresolvedHealthEventCount = 0; data.healthEvents = [];
        return json({ cameraId: 'camera-1', connectionStatus: 'ONLINE', monitoringReadiness: 'READY', processingAvailability: 'AVAILABLE', activeHealthIssues: [] });
      }
      return json({ code: 'UNEXPECTED_REQUEST' }, 500);
    });
  });

  it('renders live camera health from the API without mock infrastructure metrics', async () => {
    const timer = vi.spyOn(window, 'setTimeout');
    render(<MemoryRouter><SystemHealth /></MemoryRouter>);
    const table = await screen.findByRole('table', { name: 'Camera health' });
    expect(within(table).getByRole('link')).toHaveAttribute('href', '/admin/cameras?cameraId=camera-1');
    expect(within(table).getByText('Offline')).toBeInTheDocument();
    expect(within(table).getByText('Not ready')).toBeInTheDocument();
    expect(within(table).getByText('Investigate camera connectivity.')).toBeInTheDocument();
    expect(within(table).queryByText(/Processing:/)).not.toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Camera monitoring health' })).getByText('Needs attention')).toBeInTheDocument();
    expect(screen.getByText(/Unresolved camera alerts/)).toBeInTheDocument();
    expect(screen.queryByText('AI PROCESSING')).not.toBeInTheDocument();
    expect(screen.queryByText('MOBILE SYNC')).not.toBeInTheDocument();
    expect(calls).toEqual([{ path: '/api/setup/overview', method: 'GET' }]);
    expect(timer).toHaveBeenCalledWith(expect.any(Function), 5000);
  });

  it.each(['UNAVAILABLE', 'UNKNOWN'] as const)('explains %s visual checks under Needs attention', async processingAvailability => {
    data.cameras[0].healthStatus = 'ONLINE';
    data.cameras[0].processingAvailability = processingAvailability;
    data.cameras[0].issues = [];
    render(<MemoryRouter><SystemHealth /></MemoryRouter>);
    const table = await screen.findByRole('table', { name: 'Camera health' });
    expect(within(table).getByText(processingAvailability === 'UNAVAILABLE'
      ? 'AI image check unavailable' : 'Awaiting image check')).toBeInTheDocument();
    expect(within(table).queryByText(/Processing:|No current issues/)).not.toBeInTheDocument();
  });

  it('checks a real configured camera and reloads server health', async () => {
    render(<MemoryRouter><SystemHealth /></MemoryRouter>);
    await screen.findByText('Offline');
    fireEvent.click(screen.getByRole('button', { name: 'Check health' }));
    await screen.findByText('Online');
    expect(within(screen.getByRole('table', { name: 'Camera health' })).getByText('Ready')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Camera monitoring health' })).getByText('Healthy')).toBeInTheDocument();
    expect(calls).toEqual([
      { path: '/api/setup/overview', method: 'GET' },
      { path: '/api/cameras/camera-1/health/check', method: 'POST' },
      { path: '/api/setup/overview', method: 'GET' },
    ]);
    expect(screen.queryByText(/Unresolved camera alerts/)).not.toBeInTheDocument();
  });

  it('shows paused checks instead of an old online status for inactive cameras', async () => {
    data.cameras[0].status='INACTIVE'; data.cameras[0].healthStatus='ONLINE';
    render(<MemoryRouter><SystemHealth /></MemoryRouter>);
    const table=await screen.findByRole('table',{name:'Camera health'});
    expect(within(table).getByText('Checks paused')).toBeInTheDocument();
    expect(within(table).getByText('Camera inactive')).toBeInTheDocument();
    expect(within(table).queryByText('Online')).not.toBeInTheDocument();
    expect(screen.getByRole('button',{name:'Check health'})).toBeDisabled();
  });
  it('does not report a successful request as a healthy camera when checks still find issues', async () => {
    const original=vi.mocked(globalThis.fetch).getMockImplementation()!;
    vi.mocked(globalThis.fetch).mockImplementation((input,init)=>new URL(String(input)).pathname.endsWith('/health/check')
      ? Promise.resolve(json({cameraId:'camera-1',connectionStatus:'ONLINE',monitoringReadiness:'NOT_READY',processingAvailability:'UNAVAILABLE',activeHealthIssues:['CAMERA_VIEW_BLURRED']})) : original(input,init));
    render(<MemoryRouter><SystemHealth /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button',{name:'Check health'}));
    const result=await screen.findByRole('status');
    expect(result).toHaveTextContent('Needs attention');
    expect(result).toHaveTextContent('Camera view blurred');
    expect(result).toHaveTextContent('Checkout camera');
    expect(result).not.toHaveTextContent('Connection:');
    expect(result).not.toHaveTextContent('Monitoring:');
  });

  it('refreshes camera health on a server hint without waiting for the polling interval', async () => {
    render(<MemoryRouter><SystemHealth /></MemoryRouter>);
    await screen.findByText('Offline');
    data = { ...data, cameras: data.cameras.map(camera => ({ ...camera, healthStatus: 'ONLINE' })) };
    act(() => transport.listeners.forEach(listener => listener('health')));
    await screen.findByText('Online');
    expect(calls.filter(call => call.path === '/api/setup/overview')).toHaveLength(2);
  });
});
