import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSession } from '../auth/session';
import { mockNativeDialogs } from '../test/dialog';
import Cameras from './Cameras';

const storeId = '10000000-0000-0000-0000-000000000001';
const floorId = '20000000-0000-0000-0000-000000000001';
const cameraId = '30000000-0000-0000-0000-000000000001';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
});

mockNativeDialogs();

describe('Cameras registration', () => {
  beforeEach(() => {
    saveSession({
      accessToken: 'admin-token',
      expiresAt: '2099-01-01T00:00:00Z',
      user: { userId: '1', email: 'admin@example.test', fullName: 'Admin', roleId: '2', role: 'ADMIN', status: 'ACTIVE' },
    }, true);
  });

  it.each(['ONLINE', 'OFFLINE'])('refreshes health once after preview starts, using the server %s result', async healthStatus => {
    const timer = vi.spyOn(window, 'setInterval');
    let checks = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/supermarkets') return json([{ supermarketId: storeId }]);
      if (path === `/api/supermarkets/${storeId}/floors`) return json([{ floorId, floorNumber: 1, name: 'Ground floor' }]);
      if (path.endsWith('/zones')) return json([]);
      if (path === `/api/floors/${floorId}/cameras`) return json([{ cameraId, floorId, code: 'CAM-HEALTH', name: 'Health camera', status: 'ACTIVE', healthStatus: 'UNKNOWN', lastSeenAt: null }]);
      if (path.endsWith('/zone-mappings')) return json([]);
      if (path === `/api/cameras/${cameraId}/connection`) return json({ cameraId, protocol: 'FILE', isEnabled: true, lastTestResult: 'SUCCESS' });
      if (path === `/api/cameras/${cameraId}/playback`) return json({ cameraId, transport: 'MP4', url: '/video.mp4' });
      if (path === `/api/cameras/${cameraId}/health/check` && init?.method === 'POST') {
        checks++;
        return json({ cameraId, connectionStatus: healthStatus, lastSeenAt: '2026-12-08T12:00:00Z' });
      }
      return json([], 200);
    });
    render(<MemoryRouter><Cameras /></MemoryRouter>);
    const row = await screen.findByRole('row', { name: /CAM-HEALTH/ });
    expect(within(row).getByText('Not checked')).toBeInTheDocument();
    await waitFor(() => expect(timer).toHaveBeenCalledWith(expect.any(Function), 5000));
    await screen.findByText('FILE');
    fireEvent.click(screen.getByRole('button', { name: 'Start preview' }));
    const player = await screen.findByLabelText('Recorded video preview');
    fireEvent.playing(player);
    await waitFor(() => expect(within(row).getByText(healthStatus === 'ONLINE' ? 'Online' : 'Offline')).toBeInTheDocument());
    fireEvent.playing(player);
    expect(checks).toBe(1);
  });

  it.each([cameraId, 'missing-camera'])('handles a dashboard camera link (%s) without selecting another camera', async requested => {
    const secondFloorId = '20000000-0000-0000-0000-000000000002';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/supermarkets') return json([{ supermarketId: storeId }]);
      if (path === `/api/supermarkets/${storeId}/floors`) return json([
        { floorId, floorNumber: 1, name: 'Ground floor' },
        { floorId: secondFloorId, floorNumber: 2, name: 'Upper floor' },
      ]);
      if (path === `/api/floors/${floorId}/cameras`) return json([]);
      if (path === `/api/floors/${secondFloorId}/cameras`) return json([{ cameraId, floorId: secondFloorId, code: 'CAM-TARGET', name: 'Upper aisle camera', manufacturer: null, model: null, serialNumber: null, installedAt: '2026-01-01T00:00:00Z', warrantyExpiresAt: '2027-01-01T00:00:00Z', status: 'ACTIVE', healthStatus: 'UNKNOWN', lastSeenAt: null }]);
      if (path.endsWith('/zones')) return json([]);
      return json({}, 500);
    });
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={['/admin/cameras?cameraId=' + requested]}><Cameras /></MemoryRouter>);
    await screen.findByRole('row', { name: /CAM-TARGET/i });
    if (requested === cameraId) {
      expect(screen.getByText('Upper floor · CAM-TARGET')).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Filter by floor' })).toHaveValue(secondFloorId);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    } else {
      expect(screen.getByRole('alert')).toHaveTextContent('The requested camera was not found.');
      expect(screen.queryByText('Upper floor · CAM-TARGET')).not.toBeInTheDocument();
      await user.click(screen.getByRole('row', { name: /CAM-TARGET/i }));
      expect(screen.getByText('Upper floor · CAM-TARGET')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    }
  });

  it('registers a recorded camera without a phone URL, uploads video, then tests and enables it', async () => {
    const calls: string[] = [];
    const content = `/api/cameras/${cameraId}/recorded-video/content/40b8811cbf274a729253e052accf358b?ticket=example`;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname;
      calls.push(`${init?.method ?? 'GET'} ${path}`);
      if (path === '/api/supermarkets') return json([{ supermarketId: storeId }]);
      if (path === `/api/supermarkets/${storeId}/floors`) return json([{ floorId, floorNumber: 1, name: 'Ground floor' }]);
      if (path === `/api/floors/${floorId}/zones`) return json([]);
      if (path === `/api/floors/${floorId}/cameras`) {
        if (init?.method !== 'POST') return json([]);
        return json({ cameraId, floorId, ...JSON.parse(String(init.body)), healthStatus: 'UNKNOWN', lastSeenAt: null }, 201);
      }
      if (path === `/api/cameras/${cameraId}/recorded-video`) return json({ cameraId, sourceType: 'RECORDED', protocol: 'FILE' });
      if (path === `/api/cameras/${cameraId}/connection/test`) return json({ cameraId, protocol: 'FILE', lastTestResult: 'SUCCESS', lastTestMessage: 'FRAME_RECEIVED', isEnabled: false });
      if (path === `/api/cameras/${cameraId}/connection/enable`) return json({ cameraId, protocol: 'FILE', isEnabled: true });
      if (path === `/api/cameras/${cameraId}/playback`) return json({ cameraId, transport: 'MP4', url: content });
      return json({ code: 'UNEXPECTED_REQUEST' }, 500);
    });
    const user = userEvent.setup();
    render(<MemoryRouter><Cameras /></MemoryRouter>);
    await screen.findByText('No cameras registered yet.');
    await user.click(screen.getByRole('button', { name: 'Add camera' }));
    await user.selectOptions(screen.getByLabelText('Camera source'), 'RECORDED');
    expect(screen.queryByLabelText('Stream URL')).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Camera code'), 'CAM-VIDEO');
    await user.click(screen.getByRole('button', { name: 'Save camera' }));
    await screen.findByRole('form', { name: 'Upload recorded video' });
    expect(screen.getByRole('dialog', { name: 'Upload video as camera source' })).toBeInTheDocument();
    await user.upload(screen.getByLabelText('Video file'), new File(['video'], 'sample.mp4', { type: 'video/mp4' }));
    await user.click(screen.getByRole('button', { name: 'Save video source' }));
    await screen.findByText('FILE');
    await user.click(screen.getByRole('button', { name: 'Start preview' }));
    const player = await screen.findByLabelText('Recorded video preview');
    expect(player).toHaveAttribute('src', expect.stringContaining(content));
    fireEvent.playing(player);
    await screen.findByRole('button', { name: 'Stop preview' });
    expect(screen.getByText('RECORDED VIDEO')).toBeInTheDocument();
    expect(calls).not.toContain(`GET /api/cameras/${cameraId}/preview`);
    expect(calls).not.toContain(`PUT /api/cameras/${cameraId}/connection`);
    expect(calls).toContain(`POST /api/cameras/${cameraId}/recorded-video`);
    expect(calls).toContain(`POST /api/cameras/${cameraId}/connection/enable`);
  });

  it('registers an active camera and its LIVE HTTP connection, then selects it', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/supermarkets') return json([{ supermarketId: storeId, code: 'STORE', name: 'Store', address: null, status: 'ACTIVE' }]);
      if (url.pathname === `/api/supermarkets/${storeId}/floors`) return json([{ floorId, supermarketId: storeId, floorNumber: 1, name: 'Ground floor' }]);
      if (url.pathname === `/api/floors/${floorId}/cameras` && (!init?.method || init.method === 'GET')) return json([]);
      if (url.pathname === `/api/floors/${floorId}/zones`) return json([]);
      if (url.pathname === `/api/floors/${floorId}/cameras` && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        if (body.code !== 'CAM-PHONE' || body.name !== 'Phone entrance' || body.status !== 'ACTIVE') return json({ code: 'BAD_CAMERA_BODY' }, 400);
        return json({ cameraId, floorId, ...body, healthStatus: 'UNKNOWN', lastSeenAt: null }, 201);
      }
      if (url.pathname === `/api/cameras/${cameraId}/connection` && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        if (body.sourceType !== 'LIVE' || body.protocol !== 'HTTP' || body.streamUri !== 'http://192.168.1.25:8080/video') return json({ code: 'BAD_CONNECTION_BODY' }, 400);
        return json({ cameraId, ...body, hasCredentials: false, isEnabled: false, lastTestedAt: null, lastTestResult: null, lastTestMessage: null });
      }
      return json({ code: 'UNEXPECTED_REQUEST', path: url.pathname }, 500);
    });
    const user = userEvent.setup();
    render(<MemoryRouter><Cameras /></MemoryRouter>);
    await screen.findByText('No cameras registered yet.');

    await user.click(screen.getByRole('button', { name: 'Add camera' }));
    await user.type(screen.getByLabelText('Camera code'), 'CAM-PHONE');
    await user.clear(screen.getByLabelText('Camera name'));
    await user.type(screen.getByLabelText('Camera name'), 'Phone entrance');
    await user.type(screen.getByLabelText('Stream URL'), 'http://192.168.1.25:8080/video');
    await user.click(screen.getByRole('button', { name: 'Save camera' }));

    expect((await screen.findAllByText('CAM-PHONE')).length).toBeGreaterThanOrEqual(1);
    expect(within(screen.getByRole('row', { name: /CAM-PHONE/ })).getByText('Phone entrance')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start preview' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Live feed' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'AI detection' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Add camera' })).not.toBeInTheDocument());
  });

  it('accepts an RTSP stream URL and sends the RTSP protocol', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      const path = url.pathname;
      if (path === '/api/supermarkets') return json([{ supermarketId: storeId, code: 'STORE', name: 'Store', address: null, status: 'ACTIVE' }]);
      if (path === `/api/supermarkets/${storeId}/floors`) return json([{ floorId, supermarketId: storeId, floorNumber: 1, name: 'Ground floor' }]);
      if (path === `/api/floors/${floorId}/cameras` && (!init?.method || init.method === 'GET')) return json([]);
      if (path === `/api/floors/${floorId}/zones`) return json([]);
      if (path === `/api/floors/${floorId}/cameras` && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        return json({ cameraId, floorId, ...body, healthStatus: 'UNKNOWN', lastSeenAt: null }, 201);
      }
      if (path === `/api/cameras/${cameraId}/connection` && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        if (body.protocol !== 'RTSP' || body.streamUri !== 'rtsp://192.168.1.198:554/stream2') return json({ code: 'BAD_CONNECTION_BODY' }, 400);
        return json({ cameraId, ...body, hasCredentials: false, isEnabled: false, lastTestedAt: null, lastTestResult: null, lastTestMessage: null });
      }
      return json({}, 500);
    });
    const user = userEvent.setup();
    render(<MemoryRouter><Cameras /></MemoryRouter>);
    await screen.findByText('No cameras registered yet.');

    await user.click(screen.getByRole('button', { name: 'Add camera' }));
    await user.type(screen.getByLabelText('Camera code'), 'CAM-PHONE');
    await user.type(screen.getByLabelText('Stream URL'), 'rtsp://192.168.1.198:554/stream2');
    await user.click(screen.getByRole('button', { name: 'Save camera' }));

    expect(await screen.findByRole('row', { name: /CAM-PHONE/ })).toBeInTheDocument();
    const connectionCall = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(connectionCall).toBeDefined();
    expect(JSON.parse(String(connectionCall?.[1]?.body)).protocol).toBe('RTSP');
  });

  it('rejects credentials embedded in the stream URL', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/supermarkets') return json([{ supermarketId: storeId, code: 'STORE', name: 'Store', address: null, status: 'ACTIVE' }]);
      if (path === `/api/supermarkets/${storeId}/floors`) return json([{ floorId, supermarketId: storeId, floorNumber: 1, name: 'Ground floor' }]);
      if (path === `/api/floors/${floorId}/cameras` || path === `/api/floors/${floorId}/zones`) return json([]);
      return json({}, 500);
    });
    const user = userEvent.setup();
    render(<MemoryRouter><Cameras /></MemoryRouter>);
    await screen.findByText('No cameras registered yet.');

    await user.click(screen.getByRole('button', { name: 'Add camera' }));
    await user.type(screen.getByLabelText('Camera code'), 'CAM-PHONE');
    await user.type(screen.getByLabelText('Stream URL'), 'http://viewer:secret@192.168.1.25:8080/video');
    await user.click(screen.getByRole('button', { name: 'Save camera' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Enter camera credentials in the separate username and password fields.');
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('stops the selected preview before selecting a newly registered camera', async () => {
    const oldCameraId = '30000000-0000-0000-0000-000000000099';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/supermarkets') return json([{ supermarketId: storeId, code: 'STORE', name: 'Store', address: null, status: 'ACTIVE' }]);
      if (path === `/api/supermarkets/${storeId}/floors`) return json([{ floorId, supermarketId: storeId, floorNumber: 1, name: 'Ground floor' }]);
      if (path === `/api/floors/${floorId}/cameras` && (!init?.method || init.method === 'GET')) return json([{ cameraId: oldCameraId, floorId, code: 'CAM-OLD', name: 'Old camera', manufacturer: null, model: null, serialNumber: null, installedAt: '2026-01-01T00:00:00Z', warrantyExpiresAt: '2027-01-01T00:00:00Z', status: 'ACTIVE', healthStatus: 'UNKNOWN', lastSeenAt: null }]);
      if (path === `/api/floors/${floorId}/zones` || path === `/api/cameras/${oldCameraId}/zones`) return json([]);
      if (path === `/api/cameras/${oldCameraId}/preview`) return new Response(new Blob(['frame'], { type: 'image/jpeg' }), { headers: { 'Content-Type': 'image/jpeg' } });
      if (path === `/api/cameras/${oldCameraId}/playback`) return json({ cameraId: oldCameraId, transport: 'MP4', url: '/video.mp4' });
      if (path === `/api/cameras/${oldCameraId}/connection/test`) return json({ cameraId: oldCameraId, protocol: 'HTTP', lastTestResult: 'SUCCESS', lastTestMessage: 'FRAME_RECEIVED', isEnabled: false });
      if (path === `/api/cameras/${oldCameraId}/connection/enable`) return json({ cameraId: oldCameraId, protocol: 'HTTP', lastTestResult: 'SUCCESS', isEnabled: true });
      if (path === `/api/floors/${floorId}/cameras` && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        return json({ cameraId, floorId, ...body, healthStatus: 'UNKNOWN', lastSeenAt: null }, 201);
      }
      if (path === `/api/cameras/${cameraId}/connection` && init?.method === 'PUT') return json({ cameraId, sourceType: 'LIVE', protocol: 'HTTP', streamUri: 'http://camera/video', hasCredentials: false, isEnabled: false, lastTestedAt: null, lastTestResult: null, lastTestMessage: null });
      return json({ code: 'UNEXPECTED_REQUEST', path }, 500);
    });
    const user = userEvent.setup();
    render(<MemoryRouter><Cameras /></MemoryRouter>);
    await screen.findAllByText('CAM-OLD');
    await user.click(screen.getByRole('button', { name: 'Start preview' }));
    fireEvent.playing(await screen.findByLabelText('Recorded video preview'));
    expect(await screen.findByRole('button', { name: 'Stop preview' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add camera' }));
    await user.type(screen.getByLabelText('Camera code'), 'CAM-NEW');
    await user.type(screen.getByLabelText('Stream URL'), 'http://camera/video');
    await user.click(screen.getByRole('button', { name: 'Save camera' }));

    expect(await screen.findByRole('button', { name: 'Start preview' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stop preview' })).not.toBeInTheDocument();
  });

  it('can configure an existing camera after a reload interrupted registration', async () => {
    const existingCameraId = '30000000-0000-0000-0000-000000000088';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/supermarkets') return json([{ supermarketId: storeId, code: 'STORE', name: 'Store', address: null, status: 'ACTIVE' }]);
      if (path === `/api/supermarkets/${storeId}/floors`) return json([{ floorId, supermarketId: storeId, floorNumber: 1, name: 'Ground floor' }]);
      if (path === `/api/floors/${floorId}/cameras`) return json([{ cameraId: existingCameraId, floorId, code: 'CAM-PENDING', name: 'Pending phone', manufacturer: null, model: null, serialNumber: null, installedAt: '2026-01-01T00:00:00Z', warrantyExpiresAt: '2027-01-01T00:00:00Z', status: 'ACTIVE', healthStatus: 'UNKNOWN', lastSeenAt: null }]);
      if (path === `/api/floors/${floorId}/zones` || path === `/api/cameras/${existingCameraId}/zones`) return json([]);
      if (path === `/api/cameras/${existingCameraId}/connection` && (!init?.method || init.method === 'GET')) return json({ code: 'CAMERA_CONNECTION_NOT_FOUND' }, 404);
      if (path === `/api/cameras/${existingCameraId}/connection` && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        if (body.streamUri !== 'http://192.168.1.25:8080/video') return json({ code: 'BAD_CONNECTION_BODY' }, 400);
        return json({ cameraId: existingCameraId, ...body, hasCredentials: false, isEnabled: false, lastTestedAt: null, lastTestResult: null, lastTestMessage: null });
      }
      if (path === `/api/cameras/${existingCameraId}/connection/test`) return json({ cameraId: existingCameraId, protocol: 'HTTP', lastTestResult: 'SUCCESS', lastTestMessage: 'FRAME_RECEIVED', isEnabled: false });
      if (path === `/api/cameras/${existingCameraId}/connection/enable`) return json({ cameraId: existingCameraId, protocol: 'HTTP', lastTestResult: 'SUCCESS', lastTestMessage: 'FRAME_RECEIVED', isEnabled: true });
      return json({ code: 'UNEXPECTED_REQUEST', path }, 500);
    });
    const user = userEvent.setup();
    render(<MemoryRouter><Cameras /></MemoryRouter>);
    await screen.findAllByText('CAM-PENDING');

    await user.click(screen.getByRole('button', { name: 'Connection settings' }));
    expect(screen.getByRole('dialog', { name: 'Configure camera connection' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Stream URL'), 'http://192.168.1.25:8080/video');
    await user.click(screen.getByRole('button', { name: 'Save connection' }));

    expect(await screen.findByText('Configured')).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Configure camera connection' })).not.toBeInTheDocument();
  });

  it('filters the camera registry by health status', async () => {
    const offlineId = '30000000-0000-0000-0000-000000000077';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/supermarkets') return json([{ supermarketId: storeId }]);
      if (path === `/api/supermarkets/${storeId}/floors`) return json([{ floorId, floorNumber: 1, name: 'Ground floor' }]);
      if (path === `/api/floors/${floorId}/cameras`) return json([
        { cameraId, floorId, code: 'CAM-ONLINE', name: 'Online camera', manufacturer: null, model: null, serialNumber: null, installedAt: '2026-01-01T00:00:00Z', warrantyExpiresAt: '2027-01-01T00:00:00Z', status: 'ACTIVE', healthStatus: 'ONLINE', lastSeenAt: '2026-10-20T00:00:00Z' },
        { cameraId: offlineId, floorId, code: 'CAM-OFFLINE', name: 'Offline camera', manufacturer: null, model: null, serialNumber: null, installedAt: '2026-01-01T00:00:00Z', warrantyExpiresAt: '2027-01-01T00:00:00Z', status: 'ACTIVE', healthStatus: 'OFFLINE', lastSeenAt: null },
      ]);
      if (path === `/api/floors/${floorId}/zones` || path.endsWith('/zones')) return json([]);
      return json({}, 500);
    });
    const user = userEvent.setup();
    render(<MemoryRouter><Cameras /></MemoryRouter>);
    await screen.findByRole('row', { name: /CAM-ONLINE/i });

    await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by status' }), 'Offline');

    expect(screen.queryByRole('row', { name: /CAM-ONLINE/i })).not.toBeInTheDocument();
    expect(screen.getByRole('row', { name: /CAM-OFFLINE/i })).toBeInTheDocument();
  });

  it('pages ten cameras at a time with inactive ones last, and searches by name or code only', async () => {
    const zoneId = '40000000-0000-0000-0000-000000000001';
    const records = Array.from({ length: 12 }, (_, i) => ({ cameraId: `cam-${i + 1}`, floorId, code: `CODE-${i + 1}`, name: `Camera ${String(i + 1).padStart(2, '0')}`,
      manufacturer: null, model: null, serialNumber: null, installedAt: null, warrantyExpiresAt: null, status: i === 0 ? 'INACTIVE' : 'ACTIVE', healthStatus: 'UNKNOWN', lastSeenAt: null }));
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/supermarkets') return json([{ supermarketId: storeId }]);
      if (path === `/api/supermarkets/${storeId}/floors`) return json([{ floorId, floorNumber: 1, name: 'Ground floor' }]);
      if (path === `/api/floors/${floorId}/cameras`) return json(records);
      if (path === `/api/floors/${floorId}/zones`) return json([{ zoneId, floorId, code: 'D1-SNACKS', name: 'Snack Aisle' }]);
      if (path === '/api/cameras/cam-2/zones') return json([{ cameraZoneId: 'm', cameraId: 'cam-2', zoneId, roiPolygon: [], status: 'ACTIVE' }]);
      if (path.endsWith('/zones')) return json([]);
      return json({}, 500);
    });
    const user = userEvent.setup();
    render(<MemoryRouter><Cameras /></MemoryRouter>);
    const first = await screen.findByRole('row', { name: /Camera 02/ });
    expect(first).toHaveTextContent('F1 · Snack Aisle');
    expect(first).not.toHaveTextContent('D1-SNACKS');
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();
    expect(screen.queryByRole('row', { name: /Camera 01/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getAllByRole('row').slice(1).map(row => row.textContent)).toEqual([expect.stringContaining('Camera 12'), expect.stringContaining('Camera 01')]);
    expect(screen.queryByText(/Configure camera coverage|Configure monitoring/)).not.toBeInTheDocument();

    await user.type(screen.getByRole('textbox', { name: 'Search name or code' }), 'snack');
    expect(screen.getByText(/No camera matches/)).toBeInTheDocument();
    await user.clear(screen.getByRole('textbox', { name: 'Search name or code' }));
    await user.type(screen.getByRole('textbox', { name: 'Search name or code' }), 'code-12');
    expect(screen.getByRole('row', { name: /Camera 12/ })).toBeInTheDocument();
  });

  it('edits camera metadata and deactivates it without deleting its record', async () => {
    const patches: Record<string, unknown>[] = [];
    const original = {
      cameraId, floorId, code: 'CAM-EDIT', name: 'Old name', manufacturer: 'Acme', model: 'A1', serialNumber: 'SN-1',
      installedAt: '2026-01-01T00:00:00Z', warrantyExpiresAt: '2027-01-01T00:00:00Z', mapX: 0.25, mapY: 0.75,
      mapRotationDeg: 90, status: 'ACTIVE', healthStatus: 'ONLINE', lastSeenAt: '2026-10-04T01:00:00Z',
    };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/supermarkets') return json([{ supermarketId: storeId }]);
      if (path === `/api/supermarkets/${storeId}/floors`) return json([{ floorId, floorNumber: 1, name: 'Ground floor' }]);
      if (path === `/api/floors/${floorId}/cameras`) return json([original]);
      if (path === `/api/floors/${floorId}/zones` || path === `/api/cameras/${cameraId}/zones`) return json([]);
      if (path === `/api/cameras/${cameraId}` && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        patches.push(body);
        return json({ ...original, ...body, healthStatus: body.status === 'INACTIVE' ? 'UNKNOWN' : 'ONLINE' });
      }
      return json({ code: 'UNEXPECTED_REQUEST', path }, 500);
    });
    const user = userEvent.setup();
    render(<MemoryRouter><Cameras /></MemoryRouter>);
    await screen.findAllByText('CAM-EDIT');

    await user.click(screen.getByRole('button', { name: 'More actions ⋯' }));
    await user.click(screen.getByRole('menuitem', { name: 'Edit camera' }));
    await user.clear(screen.getByLabelText('Camera name'));
    await user.type(screen.getByLabelText('Camera name'), 'Checkout camera');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save camera' }));
    await waitFor(() => expect(within(screen.getByRole('row', { name: /CAM-EDIT/ })).getByText('Checkout camera')).toBeInTheDocument());

    expect(patches[0]).toMatchObject({ name: 'Checkout camera', mapX: 0.25, mapY: 0.75, mapRotationDeg: 90, status: 'ACTIVE' });
    await user.click(screen.getByRole('button', { name: 'More actions ⋯' }));
    await user.click(screen.getByRole('menuitem', { name: 'Deactivate camera' }));
    const confirmation = screen.getByRole('dialog');
    expect(confirmation).toHaveTextContent('stop health checks');
    expect(confirmation).toHaveTextContent('disable its connection and stop health checks');
    expect(confirmation).not.toHaveTextContent('Camera metadata');
    await user.click(within(confirmation).getByRole('button', { name: 'Deactivate camera' }));

    await screen.findByText('Reactivate this camera to edit or preview it.');
    expect(patches[1]).toMatchObject({ name: 'Checkout camera', status: 'INACTIVE', mapX: 0.25, mapY: 0.75, mapRotationDeg: 90 });
    expect(screen.getAllByText('Inactive')).toHaveLength(4);
    expect(screen.getByRole('button', { name: 'Start preview' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Test & enable' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'More actions ⋯' }));
    expect(screen.getByRole('menuitem', { name: 'Reactivate camera' })).toBeInTheDocument();
  });

  it('uses one preview control and prepares the connection before switching view modes', async () => {
    const calls: string[] = [];
    const stopBodies: unknown[] = [];
    const viewerLeaseId = '00000000-0000-0000-0000-000000000099';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      const path = url.pathname;
      calls.push(`${init?.method ?? 'GET'} ${path}`);
      if (path === '/api/supermarkets') return json([{ supermarketId: storeId }]);
      if (path === `/api/supermarkets/${storeId}/floors`) return json([{ floorId, floorNumber: 1, name: 'Ground floor' }]);
      if (path === `/api/floors/${floorId}/cameras`) return json([{ cameraId, floorId, code: 'CAM-PREVIEW', name: 'Preview camera', manufacturer: null, model: null, serialNumber: null, installedAt: '2026-01-01T00:00:00Z', warrantyExpiresAt: '2027-01-01T00:00:00Z', status: 'ACTIVE', healthStatus: 'ONLINE', lastSeenAt: null }]);
      if (path === `/api/floors/${floorId}/zones` || path === `/api/cameras/${cameraId}/zones`) return json([]);
      if (path === `/api/cameras/${cameraId}/connection` && (!init?.method || init.method === 'GET')) return json({ cameraId, protocol: 'HTTP', isEnabled: false, lastTestResult: null, lastTestMessage: null, lastTestedAt: null });
      if (path === `/api/cameras/${cameraId}/connection/test`) return json({ cameraId, protocol: 'HTTP', isEnabled: false, lastTestResult: 'SUCCESS', lastTestMessage: 'FRAME_RECEIVED', lastTestedAt: '2026-10-20T09:30:00Z' });
      if (path === `/api/cameras/${cameraId}/connection/enable`) return json({ cameraId, protocol: 'HTTP', isEnabled: true, lastTestResult: 'SUCCESS', lastTestMessage: 'FRAME_RECEIVED', lastTestedAt: '2026-10-20T09:30:00Z' });
      if (path === `/api/cameras/${cameraId}/playback`) return json({ cameraId, transport: 'MP4', url: '/video.mp4' });
      if (path === `/api/cameras/${cameraId}/preview`) return new Response(new Blob(['frame'], { type: 'image/jpeg' }), { headers: { 'Content-Type': 'image/jpeg' } });
      if (path === `/api/cameras/${cameraId}/ai-preview/start`) return json({ cameraId, state: 'STOPPED', startedAt: null, updatedAt: '2026-10-20T09:30:00Z', frameSequence: 0, errorCode: null, sessionId: 'session-1', purpose: 'PREVIEW', viewerLeaseId });
      if (path === `/api/cameras/${cameraId}/ai-preview/status`) return json({ cameraId, state: 'STOPPED', startedAt: null, updatedAt: '2026-10-20T09:30:00Z', frameSequence: 0, errorCode: null, sessionId: 'session-1', purpose: 'PREVIEW', viewerLeaseId });
      if (path === `/api/cameras/${cameraId}/ai-preview/stop`) { stopBodies.push(JSON.parse(String(init?.body))); return json({ cameraId, state: 'STOPPED', startedAt: null, updatedAt: '2026-10-20T09:30:00Z', frameSequence: 0, errorCode: null }); }
      return json({ code: 'UNEXPECTED_REQUEST', path }, 500);
    });
    const user = userEvent.setup();
    render(<MemoryRouter><Cameras /></MemoryRouter>);

    await screen.findAllByText('CAM-PREVIEW');
    expect(await screen.findByText('Not configured')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Test & enable' })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Live feed' })).toHaveAttribute('aria-selected', 'true');

    await user.click(screen.getByRole('button', { name: 'Start preview' }));
    fireEvent.playing(await screen.findByLabelText('Recorded video preview'));

    expect(await screen.findByRole('button', { name: 'Stop preview' })).toBeInTheDocument();
    expect(screen.getByText('LIVE FEED')).toBeInTheDocument();
    expect(calls).toContain(`POST /api/cameras/${cameraId}/connection/test`);
    expect(calls).toContain(`POST /api/cameras/${cameraId}/connection/enable`);

    await user.click(screen.getByRole('tab', { name: 'AI detection' }));

    await waitFor(() => expect(calls).toContain(`POST /api/cameras/${cameraId}/ai-preview/start`));
    expect(screen.getByText('AI DETECTION')).toBeInTheDocument();
    expect(screen.queryByAltText('Live camera preview')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop preview' })).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Live feed' }));
    await waitFor(() => expect(calls.filter((call) => call === `POST /api/cameras/${cameraId}/ai-preview/stop`)).toHaveLength(1));
    expect(stopBodies).toEqual([{ viewerLeaseId }]);
  });

  it('shows the connection error code with retry and edit actions', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/supermarkets') return json([{ supermarketId: storeId }]);
      if (path === `/api/supermarkets/${storeId}/floors`) return json([{ floorId, floorNumber: 1, name: 'Ground floor' }]);
      if (path === `/api/floors/${floorId}/cameras`) return json([{ cameraId, floorId, code: 'CAM-FAIL', name: 'Failed camera', manufacturer: null, model: null, serialNumber: null, installedAt: '2026-01-01T00:00:00Z', warrantyExpiresAt: '2027-01-01T00:00:00Z', status: 'ACTIVE', healthStatus: 'OFFLINE', lastSeenAt: null }]);
      if (path === `/api/floors/${floorId}/zones` || path === `/api/cameras/${cameraId}/zones`) return json([]);
      if (path === `/api/cameras/${cameraId}/connection` && (!init?.method || init.method === 'GET')) return json({ cameraId, protocol: 'RTSP', isEnabled: false, lastTestResult: null, lastTestMessage: null, lastTestedAt: null });
      if (path === `/api/cameras/${cameraId}/connection/test`) return json({ code: 'AUTHENTICATION_FAILED', detail: 'Camera credentials were rejected.' }, 422);
      return json({ code: 'UNEXPECTED_REQUEST', path }, 500);
    });
    const user = userEvent.setup();
    render(<MemoryRouter><Cameras /></MemoryRouter>);
    await screen.findAllByText('CAM-FAIL');

    await user.click(screen.getByRole('button', { name: 'Start preview' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not connect to camera');
    expect(alert).not.toHaveTextContent('AUTHENTICATION_FAILED');
    expect(within(alert).getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(within(alert).getByRole('button', { name: 'Edit connection' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stop preview' })).not.toBeInTheDocument();
  });

  it('marks source readiness failed when a previously ready live view stops returning frames', async () => {
    const otherCameraId = '30000000-0000-0000-0000-000000000066';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/supermarkets') return json([{ supermarketId: storeId }]);
      if (path === `/api/supermarkets/${storeId}/floors`) return json([{ floorId, floorNumber: 1, name: 'Ground floor' }]);
      if (path === `/api/floors/${floorId}/cameras`) return json([
        { cameraId, floorId, code: 'CAM-RUNTIME-FAIL', name: 'Runtime failure camera', manufacturer: null, model: null, serialNumber: null, installedAt: '2026-01-01T00:00:00Z', warrantyExpiresAt: '2027-01-01T00:00:00Z', status: 'ACTIVE', healthStatus: 'UNKNOWN', lastSeenAt: null },
        { cameraId: otherCameraId, floorId, code: 'CAM-OTHER', name: 'Other camera', manufacturer: null, model: null, serialNumber: null, installedAt: '2026-01-01T00:00:00Z', warrantyExpiresAt: '2027-01-01T00:00:00Z', status: 'ACTIVE', healthStatus: 'UNKNOWN', lastSeenAt: null },
      ]);
      if (path === `/api/floors/${floorId}/zones` || path.endsWith('/zones')) return json([]);
      if (path === `/api/cameras/${cameraId}/connection` && (!init?.method || init.method === 'GET')) return json({ cameraId, protocol: 'RTSP', isEnabled: true, lastTestResult: 'SUCCESS', lastTestMessage: 'FRAME_RECEIVED', lastTestedAt: '2026-10-20T09:30:00Z' });
      if (path === `/api/cameras/${otherCameraId}/connection` && (!init?.method || init.method === 'GET')) return json({ cameraId: otherCameraId, protocol: 'RTSP', isEnabled: true, lastTestResult: 'SUCCESS', lastTestMessage: 'FRAME_RECEIVED', lastTestedAt: '2026-10-20T09:30:00Z' });
      if (path === `/api/cameras/${cameraId}/preview`) return json({ code: 'STREAM_UNAVAILABLE' }, 503);
      return json({ code: 'UNEXPECTED_REQUEST', path }, 500);
    });
    const user = userEvent.setup();
    render(<MemoryRouter><Cameras /></MemoryRouter>);
    await screen.findAllByText('CAM-RUNTIME-FAIL');
    await screen.findByText('Configured');

    await user.click(screen.getByRole('button', { name: 'Start preview' }));

    await waitFor(() => expect(screen.getByText('Preview could not read the camera source')).toBeInTheDocument(), { timeout: 4_000 });
    expect(screen.getByText('Preview unavailable')).toBeInTheDocument();
    expect(screen.queryByText('LIVE FEED')).not.toBeInTheDocument();

    await user.click(screen.getByRole('row', { name: /CAM-OTHER/i }));
    await screen.findByText('Ground floor · CAM-OTHER');
    await user.click(screen.getByRole('row', { name: /CAM-RUNTIME-FAIL/i }));

    expect(screen.getByText('Preview unavailable')).toBeInTheDocument();
    expect(screen.getByText('Preview could not read the camera source')).toBeInTheDocument();
    expect(screen.queryByText('Configured')).not.toBeInTheDocument();
  });

  it('tests and enables a newly saved connection without starting preview', async () => {
    const calls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname;
      calls.push(`${init?.method ?? 'GET'} ${path}`);
      if (path === '/api/supermarkets') return json([{ supermarketId: storeId }]);
      if (path === `/api/supermarkets/${storeId}/floors`) return json([{ floorId, floorNumber: 1, name: 'Ground floor' }]);
      if (path === `/api/floors/${floorId}/cameras`) return json([{ cameraId, floorId, code: 'CAM-SAVE', name: 'Saved camera', manufacturer: null, model: null, serialNumber: null, installedAt: '2026-01-01T00:00:00Z', warrantyExpiresAt: '2027-01-01T00:00:00Z', status: 'ACTIVE', healthStatus: 'UNKNOWN', lastSeenAt: null }]);
      if (path === `/api/floors/${floorId}/zones` || path === `/api/cameras/${cameraId}/zones`) return json([]);
      if (path === `/api/cameras/${cameraId}/connection` && (!init?.method || init.method === 'GET')) return json({ code: 'CAMERA_CONNECTION_NOT_FOUND' }, 404);
      if (path === `/api/cameras/${cameraId}/connection` && init?.method === 'PUT') return json({ cameraId, protocol: 'HTTP', isEnabled: false, lastTestResult: null, lastTestMessage: null, lastTestedAt: null });
      if (path === `/api/cameras/${cameraId}/connection/test`) return json({ cameraId, protocol: 'HTTP', isEnabled: false, lastTestResult: 'SUCCESS', lastTestMessage: 'FRAME_RECEIVED', lastTestedAt: '2026-10-20T09:30:00Z' });
      if (path === `/api/cameras/${cameraId}/connection/enable`) return json({ cameraId, protocol: 'HTTP', isEnabled: true, lastTestResult: 'SUCCESS', lastTestMessage: 'FRAME_RECEIVED', lastTestedAt: '2026-10-20T09:30:00Z' });
      return json({ code: 'UNEXPECTED_REQUEST', path }, 500);
    });
    const user = userEvent.setup();
    render(<MemoryRouter><Cameras /></MemoryRouter>);
    await screen.findAllByText('CAM-SAVE');

    await user.click(screen.getByRole('button', { name: 'Connection settings' }));
    await user.type(screen.getByLabelText('Stream URL'), 'http://camera/video');
    await user.click(screen.getByRole('button', { name: 'Save connection' }));

    expect(await screen.findByText('Configured')).toBeInTheDocument();
    expect(calls).toContain(`POST /api/cameras/${cameraId}/connection/test`);
    expect(calls).toContain(`POST /api/cameras/${cameraId}/connection/enable`);
    expect(calls).not.toContain(`GET /api/cameras/${cameraId}/preview`);
    expect(screen.getByRole('button', { name: 'Start preview' })).toBeInTheDocument();
  });

  it('prefills existing connection details and preserves the stored password', async () => {
    let savedBody: Record<string, unknown> | undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/supermarkets') return json([{ supermarketId: storeId }]);
      if (path === `/api/supermarkets/${storeId}/floors`) return json([{ floorId, floorNumber: 1, name: 'Ground floor' }]);
      if (path === `/api/floors/${floorId}/cameras`) return json([{ cameraId, floorId, code: 'CAM-SECURE', name: 'Secure camera', manufacturer: null, model: null, serialNumber: null, installedAt: '2026-01-01T00:00:00Z', warrantyExpiresAt: '2027-01-01T00:00:00Z', status: 'ACTIVE', healthStatus: 'ONLINE', lastSeenAt: '2026-10-22T06:00:00Z' }]);
      if (path === `/api/floors/${floorId}/zones` || path === `/api/cameras/${cameraId}/zones`) return json([]);
      if (path === `/api/cameras/${cameraId}/connection` && (!init?.method || init.method === 'GET')) return json({ cameraId, sourceType: 'LIVE', protocol: 'RTSP', streamUri: 'rtsp://camera.local/stream', username: 'viewer', hasCredentials: true, isEnabled: true, lastTestResult: 'SUCCESS', lastTestMessage: 'FRAME_RECEIVED', lastTestedAt: '2026-10-20T09:30:00Z' });
      if (path === `/api/cameras/${cameraId}/connection` && init?.method === 'PUT') {
        savedBody = JSON.parse(String(init.body));
        return json({ cameraId, ...savedBody, hasCredentials: true, isEnabled: false, lastTestResult: null, lastTestMessage: null, lastTestedAt: null });
      }
      if (path === `/api/cameras/${cameraId}/connection/test`) return json({ cameraId, protocol: 'RTSP', isEnabled: false, lastTestResult: 'SUCCESS', lastTestMessage: 'FRAME_RECEIVED', lastTestedAt: '2026-10-22T07:00:00Z' });
      if (path === `/api/cameras/${cameraId}/connection/enable`) return json({ cameraId, protocol: 'RTSP', isEnabled: true, lastTestResult: 'SUCCESS', lastTestMessage: 'FRAME_RECEIVED', lastTestedAt: '2026-10-22T07:00:00Z' });
      return json({ code: 'UNEXPECTED_REQUEST', path }, 500);
    });
    const user = userEvent.setup();
    render(<MemoryRouter><Cameras /></MemoryRouter>);
    await screen.findAllByText('CAM-SECURE');

    await user.click(screen.getByRole('button', { name: 'Connection settings' }));
    expect(await screen.findByDisplayValue('rtsp://camera.local/stream')).toBeInTheDocument();
    expect(screen.getByDisplayValue('viewer')).toBeInTheDocument();
    expect(screen.getByText('Leave the new password blank to keep the stored password.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save connection' }));

    await waitFor(() => expect(savedBody).toMatchObject({
      streamUri: 'rtsp://camera.local/stream',
      username: 'viewer',
      password: null,
      preservePassword: true,
    }));
  });

  it('offers an explicit source re-test without starting preview', async () => {
    const calls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname;
      calls.push(`${init?.method ?? 'GET'} ${path}`);
      if (path === '/api/supermarkets') return json([{ supermarketId: storeId }]);
      if (path === `/api/supermarkets/${storeId}/floors`) return json([{ floorId, floorNumber: 1, name: 'Ground floor' }]);
      if (path === `/api/floors/${floorId}/cameras`) return json([{ cameraId, floorId, code: 'CAM-RETEST', name: 'Retest camera', manufacturer: null, model: null, serialNumber: null, installedAt: '2026-01-01T00:00:00Z', warrantyExpiresAt: '2027-01-01T00:00:00Z', status: 'ACTIVE', healthStatus: 'OFFLINE', lastSeenAt: null }]);
      if (path === `/api/floors/${floorId}/zones` || path === `/api/cameras/${cameraId}/zones`) return json([]);
      if (path === `/api/cameras/${cameraId}/connection` && (!init?.method || init.method === 'GET')) return json({ cameraId, protocol: 'RTSP', isEnabled: true, lastTestResult: 'SUCCESS', lastTestMessage: 'FRAME_RECEIVED', lastTestedAt: '2026-10-20T09:30:00Z' });
      if (path === `/api/cameras/${cameraId}/connection/test`) return json({ cameraId, protocol: 'RTSP', isEnabled: true, lastTestResult: 'FAILED', lastTestMessage: 'TIMEOUT', lastTestedAt: '2026-10-22T07:30:00Z' });
      return json({ code: 'UNEXPECTED_REQUEST', path }, 500);
    });
    const user = userEvent.setup();
    render(<MemoryRouter><Cameras /></MemoryRouter>);
    await screen.findAllByText('CAM-RETEST');

    await user.click(screen.getByRole('button', { name: 'More actions ⋯' }));
    await user.click(screen.getByRole('menuitem', { name: 'Re-test source' }));

    expect(await screen.findByText('Source test failed')).toBeInTheDocument();
    expect(screen.getByText('The camera did not respond in time.')).toBeInTheDocument();
    expect(calls).toContain(`POST /api/cameras/${cameraId}/connection/test`);
    expect(calls).not.toContain(`GET /api/cameras/${cameraId}/preview`);
  });
});
