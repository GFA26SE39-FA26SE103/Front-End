import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockNativeDialogs } from '../test/dialog';
import { CameraEditor } from './CameraEditor';
import { updateCamera, type CameraRecord } from '../api/cameras';
import { ApiError } from '../api/client';
vi.mock('../api/cameras', async importOriginal => ({ ...await importOriginal<typeof import('../api/cameras')>(), updateCamera: vi.fn() }));
mockNativeDialogs();
const camera: CameraRecord = { cameraId: 'camera-1', floorId: 'floor-2', code: 'CAM-1', name: 'Camera',
  manufacturer: null, model: null, serialNumber: null, installedAt: '2026-01-01T00:00:00Z', warrantyExpiresAt: '2027-01-01T00:00:00Z',
  mapX: .2, mapY: .4, mapRotationDeg: 45, status: 'ACTIVE', healthStatus: 'ONLINE', lastSeenAt: null };
const floors = [{ id: 'floor-1', label: 'Ground floor' }, { id: 'floor-2', label: 'Upper floor' }];
const moved = { ...camera, floorId: 'floor-1', mapX: null, mapY: null, mapRotationDeg: null };
function show() {
  const onSaved = vi.fn();
  render(<CameraEditor camera={camera} floorLabel="Upper floor" floors={floors} onSaved={onSaved} onClose={vi.fn()} />);
  return onSaved;
}
beforeEach(() => vi.mocked(updateCamera).mockReset());
describe('Camera floor changes', () => {
  it('moves an unmapped camera without changing the source contract', async () => {
    vi.mocked(updateCamera).mockResolvedValue(moved);
    const onSaved = show();
    await userEvent.selectOptions(screen.getByLabelText('Camera floor'), 'floor-1');
    await userEvent.click(screen.getByRole('button', { name: 'Save camera' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(moved));
    expect(updateCamera).toHaveBeenCalledWith('camera-1', expect.objectContaining({ floorId: 'floor-1' }), expect.any(AbortSignal));
    expect(vi.mocked(updateCamera).mock.calls[0][1]).not.toHaveProperty('clearFloorMappings');
    expect(vi.mocked(updateCamera).mock.calls[0][1]).not.toHaveProperty('streamUri');
  });
  it('requires explicit confirmation before clearing old placement and ROIs', async () => {
    vi.mocked(updateCamera).mockRejectedValueOnce(new ApiError(409, 'CAMERA_FLOOR_CONFIRMATION_REQUIRED', 'Confirm move')).mockResolvedValueOnce(moved);
    const onSaved = show();
    await userEvent.selectOptions(screen.getByLabelText('Camera floor'), 'floor-1');
    await userEvent.click(screen.getByRole('button', { name: 'Save camera' }));
    const confirm = await screen.findByRole('dialog', { name: 'Move camera to another floor?' });
    expect(updateCamera).toHaveBeenCalledTimes(1);
    await userEvent.click(within(confirm).getByRole('button', { name: 'Move camera' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(moved));
    expect(updateCamera).toHaveBeenLastCalledWith('camera-1', expect.objectContaining({ floorId: 'floor-1', clearFloorMappings: true }), expect.any(AbortSignal));
  });
  it('keeps edits and does not retry when the move is cancelled', async () => {
    vi.mocked(updateCamera).mockRejectedValueOnce(new ApiError(409, 'CAMERA_FLOOR_CONFIRMATION_REQUIRED', 'Confirm move'));
    const onSaved = show();
    await userEvent.selectOptions(screen.getByLabelText('Camera floor'), 'floor-1');
    await userEvent.click(screen.getByRole('button', { name: 'Save camera' }));
    const confirm = await screen.findByRole('dialog', { name: 'Move camera to another floor?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Keep editing' }));
    expect(updateCamera).toHaveBeenCalledTimes(1); expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Camera floor')).toHaveValue('floor-1');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save camera' })).toBeEnabled());
  });
});
