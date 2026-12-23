import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCameraRoi, getCameraPreview, listCameraMappings, listCameras, updateCamera, type CameraZoneMapping } from '../api/cameras';
import { createFloor, createZone, deleteFloor, deleteZone, getFloorMap, getZoneUsage, listFloors, listSupermarkets, listZoneAdjacency, listZones, replaceZoneAdjacency, updateFloorDetails, updateZone, uploadFloorMap } from '../api/floors';
import { getMonitoring } from '../api/monitoring';
import StoreLayout from './StoreLayout';
import { ApiError } from '../api/client';
import { mockNativeDialogs } from '../test/dialog';
mockNativeDialogs();

vi.mock('../api/monitoring', () => ({ getMonitoring: vi.fn() }));
vi.mock('../api/cameras', () => ({
  getCameraPreview: vi.fn(),
  listCameraMappings: vi.fn(),
  listCameras: vi.fn(),
  createCameraRoi: vi.fn(),
  updateCamera: vi.fn(),
}));

vi.mock('../api/floors', () => ({
  createFloor: vi.fn(),
  createZone: vi.fn(),
  deleteFloor: vi.fn(),
  deleteZone: vi.fn(),
  getFloorMap: vi.fn(),
  getZoneUsage: vi.fn(),
  listFloors: vi.fn(),
  listSupermarkets: vi.fn(),
  listZoneAdjacency: vi.fn(),
  listZones: vi.fn(),
  replaceZoneAdjacency: vi.fn(),
  updateZone: vi.fn(),
  updateFloorDetails: vi.fn(),
  uploadFloorMap: vi.fn(),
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

const camera = {
  cameraId: 'camera-1',
  floorId: 'floor-1',
  code: 'CAM-01',
  name: 'Entrance camera',
  manufacturer: 'Acme',
  model: 'Vision',
  serialNumber: 'SN-1',
  installedAt: '2026-10-01T00:00:00Z',
  warrantyExpiresAt: '2027-10-01T00:00:00Z',
  mapX: 0.25,
  mapY: 0.5,
  mapRotationDeg: 0,
  status: 'ACTIVE',
  healthStatus: 'ONLINE',
  lastSeenAt: null,
};

const renderPage = (path = '/admin/store-layout') => { const result = render(<MemoryRouter initialEntries={[path]}><StoreLayout /></MemoryRouter>); fireEvent.click(screen.getByRole('tab', { name: 'Cameras' })); return result; };

describe('StoreLayout', () => {
  beforeEach(() => {
    vi.mocked(getMonitoring).mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'No monitoring configuration.'));
    vi.mocked(listSupermarkets).mockResolvedValue([{ supermarketId: 'store-1', code: 'STORE', name: 'Central store', address: null, status: 'ACTIVE' }]);
    vi.mocked(listFloors).mockResolvedValue([floor]);
    vi.mocked(createFloor).mockResolvedValue({ ...floor, floorId: 'floor-2', floorNumber: 2, name: 'Upper floor', mapAssetUrl: null, mapWidth: null, mapHeight: null });
    vi.mocked(deleteZone).mockResolvedValue(undefined);
    vi.mocked(getZoneUsage).mockResolvedValue({ dependencies: [], monitoring: null, recentStaffNames: [] });
    vi.mocked(updateFloorDetails).mockResolvedValue({ ...floor, floorNumber: 0, name: 'Lobby' });
    vi.mocked(listZones).mockResolvedValue([]);
    vi.mocked(listZoneAdjacency).mockResolvedValue([]);
    vi.mocked(replaceZoneAdjacency).mockResolvedValue([]);
    vi.mocked(listCameras).mockResolvedValue([camera]);
    vi.mocked(listCameraMappings).mockResolvedValue([]);
    vi.mocked(getCameraPreview).mockResolvedValue(new Blob(['preview'], { type: 'image/jpeg' }));
    vi.mocked(getFloorMap).mockResolvedValue(new Blob(['map'], { type: 'image/png' }));
    vi.mocked(uploadFloorMap).mockResolvedValue({
      floorId: floor.floorId,
      mapUrl: 'http://api.test/api/floors/floor-1/map?v=two.png',
      mapWidth: 1200,
      mapHeight: 800,
      contentType: 'image/png',
      updatedAt: '2026-10-03T00:00:00Z',
    });
    vi.mocked(updateCamera).mockResolvedValue({ ...camera, mapX: 0.26 });
    vi.mocked(createZone).mockResolvedValue({
      zoneId: 'zone-1', floorId: floor.floorId, code: 'PRODUCE', name: 'Produce', zoneType: null,
      mapPolygon: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }, { x: 0.5, y: 0.5 }, { x: 0.1, y: 0.5 }],
      colorHex: '#22C55E', minStaff: 0, status: 'ACTIVE', updatedAt: '2026-10-03T00:00:00Z',
    });
    vi.mocked(updateZone).mockRejectedValue(new Error('Unexpected zone update'));
    URL.createObjectURL = vi.fn(() => 'blob:floor-map');
    URL.revokeObjectURL = vi.fn();
  });

  it('collapses the object list without hiding the map and closes the contextual panel', async () => {
    const user = userEvent.setup();
    renderPage();
    const map = await screen.findByRole('img', { name: /uploaded floor plan/i });
    expect(screen.queryByRole('complementary', { name: 'Camera details' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Hide list' }));
    expect(screen.getByRole('button', { name: 'Show list' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('region', { name: 'Floor objects' })).not.toBeInTheDocument();
    expect(map).toBeVisible();
    await user.click(screen.getByRole('button', { name: /place cam-01/i }));
    const panel = screen.getByRole('complementary', { name: 'Camera details' });
    await user.click(within(panel).getByRole('button', { name: 'Close panel' }));
    expect(screen.queryByRole('complementary', { name: 'Camera details' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show list' }));
    expect(screen.getByRole('region', { name: 'Floor objects' })).toBeVisible();
    expect(map).toBeVisible();
    expect(updateCamera).not.toHaveBeenCalled();
  });

  it('loads real floor, zone, camera, and authenticated map data', async () => {
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Ground floor' })).toBeInTheDocument();
    expect(await screen.findByRole('img', { name: /uploaded floor plan/i })).toHaveAttribute('src', 'blob:floor-map');
    expect(screen.getByRole('button', { name: /place cam-01/i })).toBeInTheDocument();
    expect(listZones).toHaveBeenCalledWith('floor-1', expect.any(AbortSignal));
    expect(listCameras).toHaveBeenCalledWith('floor-1', expect.any(AbortSignal));
  });

  it('creates the first floor, selects it and offers floor-plan upload', async () => {
    vi.mocked(listFloors).mockResolvedValue([]);
    vi.mocked(listCameras).mockResolvedValue([]);
    const user = userEvent.setup(); renderPage();
    await screen.findByText('No floors yet. Create the first floor, then upload its floor plan.');
    await user.click(screen.getByRole('button', { name: 'Create floor' }));
    const dialog = screen.getByRole('dialog', { name: 'Create floor' });
    expect(within(dialog).getByLabelText('Floor name')).toHaveFocus();
    await user.type(within(dialog).getByLabelText('Floor name'), 'Upper floor');
    fireEvent.change(within(dialog).getByLabelText('Floor number'), { target: { value: '2' } });
    await user.click(within(dialog).getByRole('button', { name: 'Create floor' }));
    await screen.findByText('Floor created. Upload its floor plan to continue setup.');
    expect(createFloor).toHaveBeenCalledWith('store-1', { name: 'Upper floor', floorNumber: 2 }, expect.any(AbortSignal));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Select floor' })).toHaveValue('floor-2');
    expect(screen.getByLabelText('Upload floor plan')).toBeEnabled();
    expect(screen.getByRole('heading', { name: 'Upper floor' })).toBeInTheDocument();
  });

  it('suggests the lowest unused positive floor number', async () => {
    const thirdFloor = { ...floor, floorId: 'floor-3', floorNumber: 3, name: 'Third floor', mapAssetUrl: null };
    vi.mocked(listFloors).mockResolvedValueOnce([floor, thirdFloor]);
    const user = userEvent.setup();
    const firstView = renderPage();
    await screen.findByRole('heading', { name: 'Ground floor' });
    await user.click(screen.getByRole('button', { name: 'Create floor' }));
    let dialog = screen.getByRole('dialog', { name: 'Create floor' });
    expect(within(dialog).getByLabelText('Floor number')).toHaveValue(2);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    firstView.unmount();

    vi.mocked(listFloors).mockResolvedValueOnce([floor, { ...floor, floorId: 'floor-2', floorNumber: 2 }, thirdFloor]);
    renderPage();
    await screen.findByRole('heading', { name: 'Ground floor' });
    await user.click(screen.getByRole('button', { name: 'Create floor' }));
    dialog = screen.getByRole('dialog', { name: 'Create floor' });
    expect(within(dialog).getByLabelText('Floor number')).toHaveValue(4);
  });

  it('edits floor details and keeps the map and loaded cameras', async () => {
    const user = userEvent.setup(); renderPage();
    await screen.findByRole('img', { name: /uploaded floor plan/i });
    await user.click(screen.getByRole('button', { name: 'Edit floor' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit floor' });
    await user.clear(within(dialog).getByLabelText('Floor name'));
    await user.type(within(dialog).getByLabelText('Floor name'), 'Lobby');
    fireEvent.change(within(dialog).getByLabelText('Floor number'), { target: { value: '0' } });
    await user.click(within(dialog).getByRole('button', { name: 'Save floor' }));
    await screen.findByText('Floor details updated.');
    expect(updateFloorDetails).toHaveBeenCalledWith('floor-1', { name: 'Lobby', floorNumber: 0 }, expect.any(AbortSignal));
    expect(screen.getByRole('heading', { name: 'Lobby' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /uploaded floor plan/i })).toHaveAttribute('src', 'blob:floor-map');
    expect(screen.getByRole('button', { name: /CAM-01 Entrance camera/i })).toBeInTheDocument();
    expect(getFloorMap).toHaveBeenCalledTimes(1);
  });

  it('confirms deleting the selected floor and selects a remaining floor after success', async () => {
    const extraFloor = { ...floor, floorId: 'floor-2', floorNumber: 2, name: 'Test floor', mapAssetUrl: null };
    vi.mocked(listFloors).mockResolvedValueOnce([floor, extraFloor]);
    vi.mocked(deleteFloor).mockResolvedValueOnce(undefined);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    try {
      const user = userEvent.setup();
      renderPage('/admin/store-layout?floorId=floor-2');
      await screen.findByRole('heading', { name: 'Test floor' });
      await user.click(screen.getByRole('button', { name: 'Edit floor' }));
      const deleteButton = within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete floor' });
      await user.click(deleteButton);
      expect(deleteFloor).not.toHaveBeenCalled();

      expect(confirm).not.toHaveBeenCalled();
      await user.click(within(screen.getByRole('dialog', { name: 'Delete floor?' })).getByRole('button', { name: 'Delete floor' }));
      expect(await screen.findByRole('heading', { name: 'Ground floor' })).toBeVisible();
      expect(screen.getByText('Deleted floor "Test floor".')).toBeVisible();
      expect(screen.queryByRole('button', { name: /Test floor/ })).not.toBeInTheDocument();
      expect(deleteFloor).toHaveBeenCalledWith('floor-2', expect.any(AbortSignal));
    } finally {
      confirm.mockRestore();
    }
  });

  it('displays a floor deletion conflict and leaves the editor open', async () => {
    const message = 'Cannot delete Ground floor. This floor still has 0 zone(s) and 1 camera(s).';
    vi.mocked(deleteFloor).mockRejectedValueOnce(new ApiError(409, 'FLOOR_IN_USE', message));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    try {
      const user = userEvent.setup();
      renderPage();
      await screen.findByRole('heading', { name: 'Ground floor' });
      await user.click(screen.getByRole('button', { name: 'Edit floor' }));
      const dialog = screen.getByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: 'Delete floor' }));
      await user.click(within(screen.getByRole('dialog', { name: 'Delete floor?' })).getByRole('button', { name: 'Delete floor' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(message);
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
      expect(screen.getByRole('heading', { name: 'Ground floor' })).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: 'Save floor' })).toBeEnabled();
    } finally {
      confirm.mockRestore();
    }
  });

  it('cancels floor editing and retains input after duplicate-number rejection', async () => {
    vi.mocked(updateFloorDetails).mockRejectedValueOnce(new ApiError(409, 'DUPLICATE', 'Duplicate resource.'));
    const user = userEvent.setup(); renderPage();
    await screen.findByRole('img', { name: /uploaded floor plan/i });
    await user.click(screen.getByRole('button', { name: 'Edit floor' }));
    let dialog = screen.getByRole('dialog');
    await user.clear(within(dialog).getByLabelText('Floor name')); await user.type(within(dialog).getByLabelText('Floor name'), 'Pending');
    await user.click(within(dialog).getByRole('button', { name: 'Save floor' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('This floor number already exists.');
    expect(within(dialog).getByLabelText('Floor name')).toHaveValue('Pending');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('heading', { name: 'Ground floor' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit floor' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Edit floor' })); dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText('Floor name')).toHaveValue('Ground floor');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(updateFloorDetails).toHaveBeenCalledTimes(1);
  });

  it('rejects missing names and fractional floor numbers without sending requests', async () => {
    const user = userEvent.setup(); renderPage();
    await screen.findByRole('img', { name: /uploaded floor plan/i });
    await user.click(screen.getByRole('button', { name: 'Create floor' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Create floor' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Floor name is required.');
    await user.type(within(dialog).getByLabelText('Floor name'), 'Upper');
    fireEvent.change(within(dialog).getByLabelText('Floor number'), { target: { value: '1.5' } });
    await user.click(within(dialog).getByRole('button', { name: 'Create floor' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Enter a whole floor number.');
    expect(createFloor).not.toHaveBeenCalled();
  });

  it('blocks floor creation when the default seed is missing or placement has unsaved changes', async () => {
    vi.mocked(listSupermarkets).mockResolvedValueOnce([]);
    const view = renderPage();
    await screen.findByText(/No default store is configured/i);
    expect(screen.getByRole('button', { name: 'Create floor' })).toBeDisabled(); view.unmount();
    renderPage();
    fireEvent.keyDown(await screen.findByRole('button', { name: /place cam-01/i }), { key: 'ArrowRight' });
    expect(screen.getByRole('button', { name: 'Create floor' })).toBeDisabled();
    expect(screen.getByText('Finish the current camera or zone edits before changing floors.')).toBeInTheDocument();
  });

  it('opens the requested floor and camera from a dashboard action', async () => {
    const upperFloor = { ...floor, floorId: 'floor-2', floorNumber: 2, name: 'Upper floor' };
    const target = { ...camera, cameraId: 'camera-2', floorId: 'floor-2', code: 'CAM-02', name: 'Upper aisle' };
    vi.mocked(listFloors).mockResolvedValue([floor, upperFloor]);
    vi.mocked(listCameras).mockImplementation(async id => id === 'floor-2' ? [target] : [camera]);
    renderPage('/admin/store-layout?floorId=floor-2&cameraId=camera-2');

    await screen.findByRole('heading', { name: 'Upper floor' });
    expect(await screen.findByRole('heading', { name: 'Camera placement' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /CAM-02 Upper aisle/i })).toHaveAttribute('aria-pressed', 'true');
    expect(listZones).toHaveBeenCalledWith('floor-2', expect.any(AbortSignal));
    expect(listCameras).not.toHaveBeenCalledWith('floor-1', expect.any(AbortSignal));
    expect(getFloorMap).toHaveBeenCalledWith('floor-2', expect.any(AbortSignal));
  });

  it('rejects a requested camera outside the selected floor and allows manual selection', async () => {
    const user = userEvent.setup();
    renderPage('/admin/store-layout?floorId=floor-1&cameraId=other-floor-camera');

    expect(await screen.findByRole('alert')).toHaveTextContent('The requested camera was not found on this floor.');
    expect(screen.queryByRole('heading', { name: 'Camera placement' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /CAM-01 Entrance camera/i }));
    expect(screen.getByRole('heading', { name: 'Camera placement' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows camera placement only after a camera is selected and hides it for zone editing', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('img', { name: /uploaded floor plan/i });

    expect(screen.queryByRole('heading', { name: 'Camera placement' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /CAM-01 Entrance camera/i }));
    expect(screen.getByRole('heading', { name: 'Camera placement' })).toBeInTheDocument();
    expect(screen.queryByText('Normalized coordinates persist across screen sizes')).not.toBeInTheDocument();
    expect(screen.queryByText('X position')).not.toBeInTheDocument();
    expect(screen.queryByText('Y position')).not.toBeInTheDocument();
    expect(screen.queryByText('Direction')).not.toBeInTheDocument();
    expect(screen.queryByText(/Arrow keys move the selected camera/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Saving placement does not test/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add new zone' }));
    expect(screen.queryByRole('heading', { name: 'Camera placement' })).not.toBeInTheDocument();
  });

  it('opens camera coverage for the selected camera using zones from its floor', async () => {
    vi.mocked(listZones).mockResolvedValueOnce([{
      zoneId: 'zone-1', floorId: floor.floorId, code: 'FROZEN', name: 'Frozen aisle', zoneType: 'AISLES',
      mapPolygon: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }, { x: 0.5, y: 0.5 }],
      colorHex: '#3B82F6', minStaff: 1, status: 'ACTIVE', updatedAt: '2026-10-03T00:00:00Z',
    }]);
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('img', { name: /uploaded floor plan/i });

    await user.click(screen.getByRole('button', { name: /CAM-01 Entrance camera/i }));
    await user.click(screen.getByRole('button', { name: 'Configure coverage' }));

    expect(await screen.findByRole('heading', { name: 'Camera coverage' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Frozen aisle' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Select floor' }), { target: { value: 'floor-1' } });
    expect(await screen.findByRole('img', { name: /uploaded floor plan/i })).toHaveAttribute('src', 'blob:floor-map');
    expect(screen.queryByRole('heading', { name: 'Camera coverage' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Camera placement' })).not.toBeInTheDocument();
  });

  describe('coverage dismissal guards', () => {
    const upperFloor = { ...floor, floorId: 'floor-2', floorNumber: 2, name: 'Upper floor' };
    const secondCamera = { ...camera, cameraId: 'camera-2', code: 'CAM-02', name: 'Aisle camera' };
    const zone = {
      zoneId: 'zone-1', floorId: floor.floorId, code: 'FROZEN', name: 'Frozen aisle', zoneType: 'AISLES',
      mapPolygon: [{ x: .1, y: .1 }, { x: .5, y: .1 }, { x: .5, y: .5 }],
      colorHex: '#3B82F6', minStaff: 0, status: 'ACTIVE', updatedAt: '2026-10-03T00:00:00Z',
    };
    it('opens the zone selected on the dashboard directly in the editor', async () => {
      vi.mocked(listZones).mockResolvedValueOnce([zone]);
      renderPage('/admin/store-layout?floorId=floor-1&zoneId=zone-1');
      await waitFor(() => expect(screen.getByLabelText('Zone name')).toHaveValue('Frozen aisle'));
      expect(screen.getByRole('button', { name: 'Save zone' })).toBeEnabled();
    });

    const dismissals = [
      { action: 'camera selection', name: 'CAM-02 Aisle camera' },
      { action: 'floor selection', name: /Upper floor.*Floor 2/ },
    ];

    const openCoverage = async (placementDirty = false) => {
      vi.mocked(listFloors).mockResolvedValue([floor, upperFloor]);
      vi.mocked(listZones).mockResolvedValue([zone]);
      vi.mocked(listCameras).mockImplementation(async floorId => floorId === floor.floorId ? [camera, secondCamera] : []);
      const user = userEvent.setup(); renderPage();
      const sprite = await screen.findByRole('button', { name: /place cam-01/i });
      if (placementDirty) fireEvent.keyDown(sprite, { key: 'ArrowRight' });
      await user.click(screen.getByRole('button', { name: 'CAM-01 Entrance camera' }));
      await user.click(screen.getByRole('button', { name: 'Configure coverage' }));
      await screen.findByRole('img', { name: 'Camera preview for CAM-01' });
      await user.selectOptions(screen.getByLabelText('Target zone'), zone.zoneId);
      await screen.findByRole('toolbar', { name: 'ROI drawing tools' });
      return user;
    };

    it.each(dismissals)('confirms dirty ROI dismissal through $action without losing a rejected draft', async ({ name }) => {
      const user = await openCoverage();
      const layer = screen.getByTestId('roi-drawing-layer');
      vi.spyOn(layer, 'getBoundingClientRect').mockReturnValue({
        x: 0, y: 0, left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100, toJSON: () => ({}),
      });
      fireEvent.click(layer, { clientX: 10, clientY: 10 });
      if (typeof name === 'string') await user.click(screen.getByRole('button', { name })); else fireEvent.change(screen.getByRole('combobox', { name: 'Select floor' }), { target: { value: 'floor-2' } });
      await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
      expect(screen.getByRole('heading', { name: 'Camera coverage' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'CAM-01 Entrance camera' })).toHaveAttribute('aria-pressed', 'true');

      if (typeof name === 'string') await user.click(screen.getByRole('button', { name })); else fireEvent.change(screen.getByRole('combobox', { name: 'Select floor' }), { target: { value: 'floor-2' } });
      await user.click(await screen.findByRole('button', { name: 'Discard changes' }));
      await waitFor(() => expect(screen.queryByRole('heading', { name: 'Camera coverage' })).not.toBeInTheDocument());
    });

    it.each(dismissals)('blocks $action during ROI save and allows clean dismissal once saving completes', async ({ name }) => {
      let finishSave!: (mapping: CameraZoneMapping) => void;
      vi.mocked(createCameraRoi).mockReturnValueOnce(new Promise(resolve => { finishSave = resolve; }));
      const user = await openCoverage();
      const layer = screen.getByTestId('roi-drawing-layer');
      vi.spyOn(layer, 'getBoundingClientRect').mockReturnValue({
        x: 0, y: 0, left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100, toJSON: () => ({}),
      });
      for (const [clientX, clientY] of [[10, 10], [80, 10], [70, 80]]) fireEvent.click(layer, { clientX, clientY });
      await user.click(screen.getByRole('button', { name: 'Finish shape' }));
      await user.click(screen.getByRole('button', { name: 'Save ROI' }));
      await waitFor(() => expect(createCameraRoi).toHaveBeenCalledOnce());

      if (typeof name === 'string') await user.click(screen.getByRole('button', { name })); else fireEvent.change(screen.getByRole('combobox', { name: 'Select floor' }), { target: { value: 'floor-2' } });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Camera coverage' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'CAM-01 Entrance camera' })).toHaveAttribute('aria-pressed', 'true');

      await act(async () => finishSave({ cameraZoneId: 'mapping-1', cameraId: camera.cameraId,
        zoneId: zone.zoneId, roiPolygon: [{ x: .1, y: .1 }, { x: .8, y: .1 }, { x: .7, y: .8 }], status: 'ACTIVE' }));
      expect(await screen.findByText('ROI saved for Frozen aisle.')).toBeInTheDocument();
      if (typeof name === 'string') await user.click(screen.getByRole('button', { name })); else fireEvent.change(screen.getByRole('combobox', { name: 'Select floor' }), { target: { value: 'floor-2' } });
      await waitFor(() => expect(screen.queryByRole('heading', { name: 'Camera coverage' })).not.toBeInTheDocument());
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('preserves placement drafts and coverage dirty state when another floor guard rejects dismissal', async () => {
      const user = await openCoverage(true);
      const layer = screen.getByTestId('roi-drawing-layer');
      vi.spyOn(layer, 'getBoundingClientRect').mockReturnValue({
        x: 0, y: 0, left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100, toJSON: () => ({}),
      });
      fireEvent.click(layer, { clientX: 10, clientY: 10 });
      fireEvent.change(screen.getByRole('combobox', { name: 'Select floor' }), { target: { value: 'floor-2' } });
      expect(screen.getByRole('heading', { name: 'Camera coverage' })).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Select floor' })).toHaveValue('floor-1');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'CAM-02 Aisle camera' }));
      await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
      expect(screen.getByRole('heading', { name: 'Camera coverage' })).toBeInTheDocument();
      expect(screen.getByText('Unsaved')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Create floor' })).toBeDisabled();
      expect(updateCamera).not.toHaveBeenCalled();
    });
  });

  it('saves zone details and adjacency together without opening the old popup', async () => {
    const queue = {
      zoneId: 'zone-queue', floorId: floor.floorId, code: 'QUEUE', name: 'Queue', zoneType: 'CHECKOUT',
      mapPolygon: [{x:.1,y:.1},{x:.3,y:.1},{x:.3,y:.4},{x:.1,y:.4}], colorHex: '#3B82F6', minStaff: 0, status: 'ACTIVE', updatedAt: '2026-11-09T00:00:00Z',
    };
    const checkout = { ...queue, zoneId: 'zone-checkout', code: 'CHECKOUT', name: 'Checkout' };
    vi.mocked(listZones).mockResolvedValueOnce([queue, checkout]);
    vi.mocked(listZoneAdjacency).mockResolvedValueOnce([checkout]);
    vi.mocked(updateZone).mockResolvedValueOnce(queue);
    const user = userEvent.setup(); renderPage();
    await screen.findByRole('img', { name: /uploaded floor plan/i });
    await user.click(screen.getByRole('tab', { name: 'Zones' }));
    await user.click(within(screen.getByRole('region', { name: 'Zones on this floor' })).getByRole('button', { name: 'Queue' }));
    await user.click(screen.getByText('Adjacent zones'));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Checkout' })).toBeChecked());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Checkout' }));
    await user.click(screen.getByRole('button', { name: 'Save zone' }));
    await waitFor(() => expect(updateZone).toHaveBeenCalledWith(queue.zoneId, expect.objectContaining({ adjacentZoneIds: [] })));
    expect(replaceZoneAdjacency).not.toHaveBeenCalled();
  });

  it('adds an already registered camera to the map instead of registering a new one', async () => {
    const spare = { ...camera, cameraId: 'camera-2', code: 'CAM-02', name: 'Spare camera', mapX: null, mapY: null, mapRotationDeg: null };
    vi.mocked(listCameras).mockResolvedValue([camera, spare]);
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('img', { name: /uploaded floor plan/i });

    expect(screen.queryByRole('button', { name: /place cam-02 at/i })).not.toBeInTheDocument();
    expect(screen.getByText('Not on map')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'CAM-02 Spare camera' }));
    expect(screen.queryByRole('button', { name: /^(Reset|Cancel|Save placement)$/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Place on map' }));

    expect(screen.getByRole('button', { name: 'Place CAM-02 at 50%, 50%' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Camera placement' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save placement' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('button', { name: /place cam-02 at/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save placement' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Place on map' })).toBeEnabled();
  });

  it('lists only active cameras under the floor', async () => {
    vi.mocked(listCameras).mockResolvedValue([camera, { ...camera, cameraId: 'camera-9', code: 'CAM-09', name: 'Retired camera', status: 'INACTIVE', mapX: null, mapY: null }]);
    renderPage();
    expect(await screen.findByRole('button', { name: 'CAM-01 Entrance camera' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'CAM-09 Retired camera' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Place camera on map' })).not.toBeInTheDocument();
  });

  it('uploads a replacement floor plan and refreshes its blob', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('img', { name: /uploaded floor plan/i });
    const replacement = new File(['new-map'], 'replacement.png', { type: 'image/png' });

    await user.upload(screen.getByLabelText('Upload floor plan'), replacement);

    await waitFor(() => expect(uploadFloorMap).toHaveBeenCalledWith('floor-1', replacement));
    await waitFor(() => expect(getFloorMap).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Floor plan uploaded.')).toBeInTheDocument();
  });

  it('keeps a placement dirty until the complete camera update succeeds', async () => {
    const user = userEvent.setup();
    renderPage();
    const sprite = await screen.findByRole('button', { name: /place cam-01/i });

    fireEvent.keyDown(sprite, { key: 'ArrowRight' });
    expect(screen.getAllByText('Unsaved').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Save placement' }));

    await waitFor(() => expect(updateCamera).toHaveBeenCalledWith('camera-1', {
      code: camera.code,
      name: camera.name,
      manufacturer: camera.manufacturer,
      model: camera.model,
      serialNumber: camera.serialNumber,
      installedAt: camera.installedAt,
      warrantyExpiresAt: camera.warrantyExpiresAt,
      mapX: 0.26,
      mapY: 0.5,
      mapRotationDeg: 0,
      status: 'ACTIVE',
    }));
    await waitFor(() => expect(screen.queryByText('Unsaved')).not.toBeInTheDocument());
  });

  it('keeps the edited placement visible when saving fails', async () => {
    vi.mocked(updateCamera).mockRejectedValueOnce(new Error('Network unavailable'));
    const user = userEvent.setup();
    renderPage();
    fireEvent.keyDown(await screen.findByRole('button', { name: /place cam-01/i }), { key: 'ArrowRight' });

    await user.click(screen.getByRole('button', { name: 'Save placement' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Network unavailable');
    expect(screen.getAllByText('Unsaved').length).toBeGreaterThan(0);
  });

  it('removes a saved camera placement without deleting the camera', async () => {
    vi.mocked(updateCamera).mockResolvedValueOnce({ ...camera, mapX: null, mapY: null, mapRotationDeg: null });
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('button', { name: /place cam-01/i });
    await user.click(screen.getByRole('button', { name: 'CAM-01 Entrance camera' }));

    await user.click(screen.getByRole('button', { name: 'Remove from map' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove camera from map?' });
    await user.click(within(dialog).getByRole('button', { name: 'Remove from map' }));

    await waitFor(() => expect(updateCamera).toHaveBeenCalledWith('camera-1', {
      code: camera.code,
      name: camera.name,
      manufacturer: camera.manufacturer,
      model: camera.model,
      serialNumber: camera.serialNumber,
      installedAt: camera.installedAt,
      warrantyExpiresAt: camera.warrantyExpiresAt,
      mapX: null,
      mapY: null,
      mapRotationDeg: null,
      status: camera.status,
    }));
    expect(await screen.findByText('CAM-01 was removed from the map.')).toBeInTheDocument();
    expect(screen.getByText('Not on map')).toBeInTheDocument();
  });

  it('opens the zone overlay and saves a dragged rectangle', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('img', { name: /uploaded floor plan/i });
    await user.click(screen.getByRole('button', { name: 'Add new zone' }));
    const layer = screen.getByTestId('zone-drawing-layer');
    vi.spyOn(layer, 'getBoundingClientRect').mockReturnValue({
      left: 100, top: 50, width: 800, height: 400, right: 900, bottom: 450, x: 100, y: 50, toJSON: () => ({}),
    });
    fireEvent.pointerDown(layer, { pointerId: 4, clientX: 180, clientY: 90 });
    fireEvent.pointerMove(layer, { pointerId: 4, clientX: 500, clientY: 250 });
    fireEvent.pointerUp(layer, { pointerId: 4, clientX: 500, clientY: 250 });
    await user.type(screen.getByLabelText('Zone name'), 'Produce');
    await user.selectOptions(screen.getByLabelText('Zone type'), 'Store Aisle');
    await user.click(screen.getByRole('button', { name: 'Green' }));
    await user.click(screen.getByRole('button', { name: 'Save zone' }));

    await waitFor(() => expect(createZone).toHaveBeenCalledWith('floor-1', {
      code: 'PRODUCE', name: 'Produce', zoneType: 'STORE_AISLE', colorHex: '#22C55E', status: 'ACTIVE', adjacentZoneIds: [],
      mapPolygon: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }, { x: 0.5, y: 0.5 }, { x: 0.1, y: 0.5 }],
    }));
    expect(await screen.findByText('Zone saved.')).toBeInTheDocument();
  });

  it('deletes a selected zone only after confirmation', async () => {
    const user = userEvent.setup();
    const zone = {
      zoneId: 'zone-1', floorId: floor.floorId, code: 'PRODUCE', name: 'Produce', zoneType: 'FRESH_FOOD',
      mapPolygon: [{ x: .1, y: .1 }, { x: .5, y: .1 }, { x: .5, y: .5 }, { x: .1, y: .5 }],
      colorHex: '#22C55E', minStaff: 0, status: 'ACTIVE', updatedAt: '2026-10-03T00:00:00Z',
    };
    vi.mocked(listZones).mockResolvedValue([zone]);
    renderPage();
    await screen.findByRole('img', { name: /uploaded floor plan/i });
    await user.click(screen.getByRole('button', { name: 'Add new zone' }));
    vi.spyOn(screen.getByTestId('zone-drawing-layer'), 'getBoundingClientRect').mockReturnValue({
      left: 100, top: 50, width: 800, height: 400, right: 900, bottom: 450, x: 100, y: 50, toJSON: () => ({}),
    });
    await user.click(screen.getByRole('button', { name: 'Edit zone Produce' }));
    await user.click(screen.getByRole('button', { name: 'Delete zone' }));
    expect(deleteZone).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Delete permanently' }));

    await waitFor(() => expect(deleteZone).toHaveBeenCalledWith('zone-1'));
    expect(await screen.findByText('Zone deleted.')).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'Zone details' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('zone-editor-overlay')).not.toBeInTheDocument();
  });

  it('shows the selected zone draft rule, linked staff and the server reason for blocked deletion', async () => {
    const zone = {
      zoneId: 'zone-density', floorId: floor.floorId, code: 'DENSITY', name: 'Section B', zoneType: 'AISLES',
      mapPolygon: [{ x: .1, y: .1 }, { x: .5, y: .1 }, { x: .5, y: .5 }, { x: .1, y: .5 }],
      colorHex: '#F59E0B', minStaff: 0, status: 'ACTIVE', updatedAt: '2026-10-03T00:00:00Z',
    };
    vi.mocked(listZones).mockResolvedValue([zone]);
    vi.mocked(getZoneUsage).mockResolvedValue({
      dependencies: [
        { kind: 'MONITORING', label: 'Monitoring configurations', count: 1 },
        { kind: 'SHIFT', label: 'Staff zone assignments', count: 1 },
      ],
      monitoring: {
        name: 'Household Aisle Crowd Monitoring', status: 'DRAFT',
        rules: [{ ruleId: 'rule-density', name: 'Crowd Density', enabled: true }],
      },
      recentStaffNames: ['Floor Staff A'],
    });
    const message = 'Cannot delete Section B. Still used by monitoring.';
    vi.mocked(deleteZone).mockRejectedValueOnce(new ApiError(409, 'ZONE_IN_USE', message));
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('img', { name: /uploaded floor plan/i });
    await user.click(screen.getByRole('button', { name: 'Add new zone' }));
    fireEvent.keyDown(screen.getByRole('button', { name: 'Edit zone Section B' }), { key: 'Enter' });

    await user.click(screen.getByText('Usage'));
    const usage = within(screen.getByRole('region', { name: 'Zone usage' }));
    expect(await usage.findByText('Crowd Density · Enabled')).toBeInTheDocument();
    expect(usage.getByText('Draft')).toBeInTheDocument();
    expect(usage.getByText('Recent staff: Floor Staff A')).toBeInTheDocument();
    expect(usage.getByRole('link', { name: /view ai configuration/i })).toHaveAttribute('href', '/admin/ai-config?zoneId=zone-density');

    await user.click(screen.getByRole('button', { name: 'Delete zone' }));
    await user.click(screen.getByRole('button', { name: 'Delete permanently' }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save zone' })).toBeEnabled();
  });
});
