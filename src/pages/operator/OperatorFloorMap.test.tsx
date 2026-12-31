import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getCrowdHeatmap } from '../../api/crowdHeatmap';
import { getCameraPreview, listCameraMappings, listCameras } from '../../api/cameras';
import { listCheckoutCounters, listCounterCheckoutMappings } from '../../api/checkout';
import { getFloorMap, listFloors, listSupermarkets, listZones } from '../../api/floors';
import OperatorFloorMap from './OperatorFloorMap';

vi.mock('../../api/cameras', () => ({
  getCameraPreview: vi.fn(),
  listCameraMappings: vi.fn(),
  listCameras: vi.fn(),
}));

vi.mock('../../api/crowdHeatmap', () => ({ getCrowdHeatmap: vi.fn() }));

vi.mock('../../api/checkout', () => ({
  listCheckoutCounters: vi.fn(),
  listCounterCheckoutMappings: vi.fn(),
}));

vi.mock('../../api/floors', () => ({
  getFloorMap: vi.fn(),
  listFloors: vi.fn(),
  listSupermarkets: vi.fn(),
  listZones: vi.fn(),
}));

const floor = {
  floorId: 'floor-1',
  supermarketId: 'store-1',
  floorNumber: 1,
  name: 'Ground floor',
  mapAssetUrl: 'http://api.test/api/floors/floor-1/map?v=one.png',
  mapWidth: 1200,
  mapHeight: 800,
  status: 'ACTIVE',
};

const zone = (zoneId: string, name: string, x: number) => ({
  zoneId,
  floorId: 'floor-1',
  code: zoneId.toUpperCase(),
  name,
  zoneType: 'CHECKOUT',
  mapPolygon: [{ x, y: 0.1 }, { x: x + 0.2, y: 0.1 }, { x: x + 0.2, y: 0.4 }],
  colorHex: null,
  minStaff: 1,
  status: 'ACTIVE',
  updatedAt: '2026-10-03T00:00:00Z',
});

const camera = (cameraId: string, code: string, healthStatus: string) => ({
  cameraId,
  floorId: 'floor-1',
  code,
  name: `${code} name`,
  manufacturer: null,
  model: null,
  serialNumber: null,
  installedAt: '2026-10-01T00:00:00Z',
  warrantyExpiresAt: '2027-10-01T00:00:00Z',
  mapX: 0.3,
  mapY: 0.3,
  mapRotationDeg: 0,
  status: 'ACTIVE',
  healthStatus,
  lastSeenAt: null,
});

const renderPage = () => render(
  <MemoryRouter initialEntries={['/operator/floor-map']}>
    <Routes>
      <Route path="/operator/floor-map" element={<OperatorFloorMap />} />
      <Route path="/operator/cameras/:cameraId" element={<p>Live page</p>} />
    </Routes>
  </MemoryRouter>,
);

const renderAdminPage = () => render(
  <MemoryRouter initialEntries={['/admin/live-floor-map']}>
    <Routes>
      <Route path="/admin/live-floor-map" element={<OperatorFloorMap workspace="admin" />} />
      <Route path="/admin/live-cameras/:cameraId" element={<p>Admin live page</p>} />
    </Routes>
  </MemoryRouter>,
);

const renderManagerPage = (path = '/manager/floor-map') => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/manager/floor-map" element={<OperatorFloorMap workspace="manager" />} />
    </Routes>
  </MemoryRouter>,
);

const heatSettings = { windowSeconds: 60, mediumDensity: 0.25, highDensity: 0.5, veryHighDensity: 1 };
const heatZones = [
  { zoneId: 'zone-a', peopleCount: 6, averagePeople: 5.4, density: 0.54, level: 'HIGH' as const },
  { zoneId: 'zone-b', peopleCount: 1, averagePeople: 1, density: null, level: null },
  { zoneId: 'zone-c', peopleCount: null, averagePeople: null, density: null, level: null },
];

beforeEach(() => {
  vi.mocked(listCheckoutCounters).mockResolvedValue([]);
  vi.mocked(listCounterCheckoutMappings).mockResolvedValue([]);
  vi.mocked(listSupermarkets).mockResolvedValue([{ supermarketId: 'store-1', code: 'STORE', name: 'Central store', address: null, status: 'ACTIVE' }]);
  vi.mocked(listFloors).mockResolvedValue([floor]);
  vi.mocked(listZones).mockResolvedValue([zone('zone-a', 'Checkout', 0.1), zone('zone-b', 'Entrance', 0.4), zone('zone-c', 'Aisles', 0.7)]);
  vi.mocked(listCameras).mockResolvedValue([camera('cam-1', 'CAM-01', 'ONLINE'), camera('cam-2', 'CAM-02', 'OFFLINE')]);
  vi.mocked(listCameraMappings).mockImplementation(async (cameraId) => cameraId === 'cam-1'
    ? [{ cameraZoneId: 'm1', cameraId: 'cam-1', zoneId: 'zone-a', roiPolygon: [], status: 'ACTIVE' }]
    : [{ cameraZoneId: 'm2', cameraId: 'cam-2', zoneId: 'zone-b', roiPolygon: [], status: 'ACTIVE' }]);
  vi.mocked(getFloorMap).mockResolvedValue(new Blob(['map'], { type: 'image/png' }));
  vi.mocked(getCameraPreview).mockResolvedValue(new Blob(['frame'], { type: 'image/jpeg' }));
  URL.createObjectURL = vi.fn(() => 'blob:test');
  URL.revokeObjectURL = vi.fn();
});

describe('OperatorFloorMap heatmap', () => {
  it('colours measured Zones and never shows a missing signal as zero', async () => {
    vi.mocked(getCrowdHeatmap).mockResolvedValue({ generatedAt: '', settings: heatSettings, zones: heatZones });
    renderPage();
    await userEvent.click(await screen.findByRole('tab', { name: 'Heatmap' }));
    expect(await screen.findByRole('img', { name: 'Checkout: 6 people' })).toHaveTextContent('6');
    expect(screen.getByRole('img', { name: 'Entrance: 1 person' })).toBeVisible();
    expect(screen.getByRole('img', { name: 'Aisles: No data' })).toHaveTextContent('–');
    expect([...document.querySelectorAll('[data-heat-level]')].map((node) => node.getAttribute('data-heat-level'))).toEqual(['HIGH']);
    const legend = screen.getByRole('list', { name: 'Heatmap legend' });
    expect(within(legend).getByText('High ≥ 0.50')).toBeVisible();
    expect(screen.getByText('People/m² · 1 min average')).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: /6 people · High/ }));
    const crowd = screen.getByRole('region', { name: 'Crowd in selected zone' });
    expect(within(crowd).getByText('0.54 people/m²')).toBeVisible();
    expect(within(crowd).getByText('5.4')).toBeVisible();

    await userEvent.click(screen.getByRole('tab', { name: 'Coverage' }));
    expect(screen.queryByRole('img', { name: 'Checkout: 6 people' })).toBeNull();
    expect(screen.getByRole('list', { name: 'Camera coverage legend' })).toBeVisible();
  });

  it('hides old counts when the heatmap cannot be read', async () => {
    vi.mocked(getCrowdHeatmap).mockRejectedValue(new Error('Heatmap offline.'));
    renderPage();
    await userEvent.click(await screen.findByRole('tab', { name: 'Heatmap' }));
    expect(await screen.findByText('Heatmap offline.')).toBeVisible();
    expect(screen.getByRole('img', { name: 'Checkout: No data' })).toBeVisible();
  });

  it('is not offered to the Manager', async () => {
    vi.mocked(getCrowdHeatmap).mockReset();
    renderManagerPage('/manager/floor-map?view=heatmap');
    expect(await screen.findByRole('list', { name: 'Camera coverage legend' })).toBeVisible();
    expect(screen.queryByRole('tab', { name: 'Heatmap' })).toBeNull();
    expect(getCrowdHeatmap).not.toHaveBeenCalled();
  });
});

describe('OperatorFloorMap', () => {
  it('shows the floor plan and derives each zone status from its mapped cameras', async () => {
    renderPage();

    expect(await screen.findByRole('img', { name: 'Floor plan' })).toHaveAttribute('src', 'blob:test');
    const cards = await screen.findAllByRole('button', { name: /Checkout.*camera online|Entrance.*No cameras online|Aisles.*No camera mapped/ });
    expect(cards).toHaveLength(3);
    expect(screen.getByRole('list', { name: 'Camera coverage legend' })).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Live cameras' })).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Floor' })).toHaveValue('floor-1');
    expect(within(cards[0]).getByText(/1 camera online/)).toBeInTheDocument();
    expect(within(cards[1]).getByText('No cameras online')).toBeInTheDocument();
    expect(within(cards[2]).getByText('No camera mapped')).toBeInTheDocument();
  });

  it('opens a camera popup with its zones and navigates to the live view', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Inspect camera CAM-01' }));
    const popup = screen.getByRole('dialog', { name: 'Camera CAM-01' });
    expect(within(popup).getByText('Online')).toBeInTheDocument();
    expect(within(popup).getByText('Checkout')).toBeInTheDocument();
    expect(within(popup).getByText('Latest snapshot · refreshes every 10s')).toBeInTheDocument();
    expect(await within(popup).findByRole('img', { name: 'Latest frame from CAM-01' })).toBeInTheDocument();

    await user.click(within(popup).getByRole('button', { name: 'Open live' }));
    expect(screen.getByText('Live page')).toBeInTheDocument();
  });

  it('refreshes changed camera health within the ten-second dashboard window', async () => {
    vi.useFakeTimers();
    try {
      renderPage();
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(screen.getByRole('button', { name: /Checkout.*1 camera online/ })).toBeInTheDocument();
      vi.mocked(listCameras).mockResolvedValue([camera('cam-1', 'CAM-01', 'OFFLINE')]);
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(screen.getByRole('button', { name: /Checkout.*No cameras online/ })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('opens the selected zone camera from the side panel', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /Checkout.*camera online/ }));
    const panel = screen.getByRole('region', { name: 'Cameras in selected zone' });
    await user.click(within(panel).getByRole('button', { name: /CAM-01/ }));
    await user.click(screen.getByRole('button', { name: 'Open live' }));
    expect(screen.getByText('Live page')).toBeInTheDocument();
  });

  it('shows checkout-only mappings in the selected zone panel', async () => {
    const user = userEvent.setup();
    const timestamp = '2026-11-24T08:00:00Z';
    vi.mocked(listCameraMappings).mockResolvedValue([]);
    vi.mocked(listCheckoutCounters).mockImplementation(async (zoneId) => zoneId === 'zone-a' ? [{
      checkoutCounterId: 'counter-1', zoneId, code: 'C01', name: 'Counter 1', isEnabled: true, createdAt: timestamp, updatedAt: timestamp,
    }] : []);
    vi.mocked(listCounterCheckoutMappings).mockResolvedValue([{
      mappingId: 'checkout-1', cameraId: 'cam-1', checkoutCounterId: 'counter-1', laneRoi: [], staffRoi: [],
      isEnabled: true, isQueueSource: true, createdAt: timestamp, updatedAt: timestamp,
    }]);
    renderPage();

    await user.click(await screen.findByRole('button', { name: /Checkout.*camera online/ }));
    expect(within(screen.getByRole('region', { name: 'Cameras in selected zone' })).getByText('CAM-01')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Checkout.*camera online/ })).toHaveTextContent('1 camera online');
  });

  it('keeps the Admin sidebar and uses Admin live camera routes', async () => {
    const user = userEvent.setup();
    renderAdminPage();

    expect(await screen.findByRole('navigation', { name: 'Admin' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Floor map' })).toHaveAttribute('href', '/admin/live-floor-map');
    await user.click(await screen.findByRole('button', { name: 'Inspect camera CAM-01' }));
    await user.click(screen.getByRole('button', { name: 'Open live' }));
    expect(screen.getByText('Admin live page')).toBeInTheDocument();
  });

  it('shows Managers which cameras belong to a Zone without exposing snapshots or live streaming', async () => {
    const user = userEvent.setup();
    renderManagerPage();

    expect(await screen.findByRole('navigation', { name: 'Manager' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Floor map' })).toHaveAttribute('href', '/manager/floor-map');
    expect(screen.queryByRole('region', { name: 'Live cameras' })).not.toBeInTheDocument();

    const checkout = await screen.findByRole('button', { name: /Checkout.*camera online/ });
    await user.click(checkout);
    const cameras = screen.getByRole('region', { name: 'Cameras in selected zone' });
    expect(within(cameras).getByText('CAM-01')).toBeInTheDocument();
    expect(within(cameras).queryByText('CAM-02')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Inspect camera CAM-01' }));
    const popup = screen.getByLabelText('Camera CAM-01');
    expect(within(popup).getByText('Checkout')).toBeInTheDocument();
    expect(within(popup).queryByRole('button', { name: 'Open live' })).not.toBeInTheDocument();
    expect(within(popup).queryByText(/Latest snapshot/)).not.toBeInTheDocument();
    expect(getCameraPreview).not.toHaveBeenCalled();
  });

  it('explains when the floor has no uploaded plan', async () => {
    vi.mocked(listFloors).mockResolvedValue([{ ...floor, mapAssetUrl: null }]);
    renderPage();

    expect(await screen.findByText(/has no floor plan yet/)).toBeInTheDocument();
    expect(getFloorMap).not.toHaveBeenCalled();
  });

  it.each([true, false])('opens an unplaced camera from the Dashboard link even when hasMap=%s', async (hasMap) => {
    const user = userEvent.setup();
    vi.mocked(listCameras).mockResolvedValue([{ ...camera('iphone', 'IPHONE-13', 'OFFLINE'), mapX: null, mapY: null }]);
    if (!hasMap) vi.mocked(listFloors).mockResolvedValue([{ ...floor, mapAssetUrl: null }]);
    renderManagerPage('/manager/floor-map?floor=floor-1&camera=iphone');
    const card = await screen.findByRole('button', { name: 'Inspect camera IPHONE-13 details' });
    await waitFor(() => expect(card).toHaveAttribute('aria-expanded', 'true'));
    expect(within(card).getByText('Offline')).toBeInTheDocument();
    expect(within(card).getByText('Not placed on floor plan')).toBeInTheDocument();
    // The details open inside the camera's own card, without a second heading.
    const facts = screen.getByLabelText('Camera IPHONE-13');
    expect(card.parentElement).toContainElement(facts);
    expect(within(facts).getByText('Last seen')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(getCameraPreview).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Open live' })).not.toBeInTheDocument();
    await user.click(card);
    expect(card).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText('Camera IPHONE-13')).not.toBeInTheDocument();
    await user.click(card);
    expect(screen.getByLabelText('Camera IPHONE-13')).toBeInTheDocument();
  });

  it('opens and closes a camera repeatedly when the browser returns a promise from scrolling', async () => {
    const user = userEvent.setup();
    // Newer browsers return a promise here; an effect must not hand it to React as its cleanup.
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = vi.fn(() => Promise.resolve()) as unknown as typeof original;
    try {
      renderManagerPage();
      const card = await screen.findByRole('button', { name: 'Inspect camera CAM-01 details' });
      for (let i = 0; i < 6; i += 1) await user.click(card);
      expect(screen.getByRole('button', { name: 'Inspect camera CAM-01 details' })).toHaveAttribute('aria-expanded', 'false');
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('reports a missing or other-floor camera target instead of selecting an unrelated camera', async () => {
    renderManagerPage('/manager/floor-map?floor=floor-1&camera=other-floor-camera');
    expect(await screen.findByText('Camera not found on this floor.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(getCameraPreview).not.toHaveBeenCalled();
  });
});
