import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { CameraConnectionConfiguration } from './CameraConnectionConfiguration';
import { configureCameraConnection, getCameraConnection, type CameraConnection } from '../api/cameras';
import { mockNativeDialogs } from '../test/dialog';
vi.mock('../api/cameras', () => ({ configureCameraConnection: vi.fn(), getCameraConnection: vi.fn() }));
mockNativeDialogs();
it('locks connection fields while saving and keeps the draft after a failed write', async () => {
  const connection: CameraConnection = { cameraId: 'camera-1', sourceType: 'LIVE', protocol: 'RTSP',
    streamUri: 'rtsp://camera.test/live', username: null, hasCredentials: false, isEnabled: false,
    lastTestedAt: null, lastTestResult: null, lastTestMessage: null };
  vi.mocked(getCameraConnection).mockResolvedValue(connection);
  let fail!: (reason: Error) => void;
  vi.mocked(configureCameraConnection).mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
  render(<CameraConnectionConfiguration cameraId="camera-1" onCancel={vi.fn()} onSaved={vi.fn()} />);
  await waitFor(() => expect(screen.getByLabelText('Stream URL')).toHaveValue(connection.streamUri));
  fireEvent.change(screen.getByLabelText('Username (optional)'), { target: { value: 'current-user' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save connection' }));
  for (const label of ['Stream URL', 'Username (optional)', 'Password (optional)']) expect(screen.getByLabelText(label)).toBeDisabled();
  await act(async () => fail(new Error('Write failed')));
  await screen.findByRole('alert');
  expect(screen.getByLabelText('Username (optional)')).toBeEnabled();
  expect(screen.getByLabelText('Username (optional)')).toHaveValue('current-user');
});
