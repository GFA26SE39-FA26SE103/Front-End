import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCameraPreview, prepareCameraPlayback } from '../api/cameras';
import { CameraLivePreview } from './CameraLivePreview';

vi.mock('../api/cameras', () => ({
  getCameraPreview: vi.fn(),
  prepareCameraPlayback: vi.fn(),
}));

class FakePeerConnection {
  iceGatheringState: RTCIceGatheringState = 'complete';
  connectionState: RTCPeerConnectionState = 'new';
  localDescription: RTCSessionDescription | null = null;
  ontrack: ((event: RTCTrackEvent) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  close = vi.fn();
  addTransceiver = vi.fn();
  addEventListener = vi.fn();
  removeEventListener = vi.fn();
  createOffer = vi.fn(async () => ({ type: 'offer' as RTCSdpType, sdp: 'offer-sdp' }));
  setLocalDescription = vi.fn(async (offer: RTCSessionDescriptionInit) => {
    this.localDescription = { type: offer.type!, sdp: offer.sdp! } as RTCSessionDescription;
  });
  setRemoteDescription = vi.fn(async () => {
    this.ontrack?.({ streams: [{} as MediaStream] } as unknown as RTCTrackEvent);
  });
}

describe('CameraLivePreview WebRTC', () => {
  let peer: FakePeerConnection;
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.mocked(prepareCameraPlayback).mockReset();
    peer = new FakePeerConnection();
    function PeerConnectionMock() { return peer; }
    vi.stubGlobal('RTCPeerConnection', PeerConnectionMock);
    vi.stubGlobal('fetch', fetchMock);
    Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', { configurable: true, writable: true, value: null });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    fetchMock.mockResolvedValue(new Response('answer-sdp', {
      status: 201,
      headers: { Location: '/iphone/whep/session-id' },
    }));
  });

  afterEach(() => vi.unstubAllGlobals());

  /** jsdom decodes nothing, so stand in for the first picture. */
  async function firstPicture() {
    await waitFor(() => expect(peer.setRemoteDescription).toHaveBeenCalled());
    const video = screen.getByLabelText('Live camera preview');
    Object.defineProperty(video, 'videoWidth', { configurable: true, value: 1280 });
    fireEvent.loadedData(video);
  }

  it('creates a WHEP session and reports live only once a picture is shown', async () => {
    const onStateChange = vi.fn();
    render(<CameraLivePreview cameraId="camera-1" enabled whepUrl="https://stream.example.test/iphone/whep" onStateChange={onStateChange} />);

    expect(screen.getByText('Connecting to camera…')).toBeInTheDocument();
    await waitFor(() => expect(peer.setRemoteDescription).toHaveBeenCalled());
    fireEvent.loadedData(screen.getByLabelText('Live camera preview'));
    expect(screen.getByText('Connecting to camera…')).toBeInTheDocument();
    expect(onStateChange).not.toHaveBeenCalledWith('live', undefined);
    await firstPicture();
    expect(screen.getByText('WEBRTC · LIVE')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('https://stream.example.test/iphone/whep', expect.objectContaining({
      method: 'POST',
      body: 'offer-sdp',
    }));
    expect(onStateChange).toHaveBeenLastCalledWith('live', undefined);
  });

  it('gets the WHEP URL from the backend when no build-time mapping is present', async () => {
    vi.mocked(prepareCameraPlayback).mockResolvedValue({ cameraId: 'camera-1', transport: 'WEBRTC', url: 'https://stream.example.test/cam-camera-1/whep' });

    render(<CameraLivePreview cameraId="camera-1" enabled />);

    await firstPicture();
    expect(await screen.findByText('WEBRTC · LIVE')).toBeInTheDocument();
    expect(prepareCameraPlayback).toHaveBeenCalledWith('camera-1', expect.any(AbortSignal));
    expect(fetchMock).toHaveBeenCalledWith('https://stream.example.test/cam-camera-1/whep', expect.objectContaining({ method: 'POST' }));
  });

  it('plays uploaded video as an MP4 instead of polling snapshots', async () => {
    vi.mocked(getCameraPreview).mockClear();
    vi.mocked(prepareCameraPlayback).mockResolvedValue({
      cameraId: 'camera-1',
      transport: 'MP4',
      url: '/api/cameras/camera-1/recorded-video/content/asset?ticket=recorded',
    });
    const onStateChange = vi.fn();
    const { rerender } = render(<CameraLivePreview cameraId="camera-1" enabled onStateChange={onStateChange} />);
    const video = await screen.findByLabelText('Recorded video preview');
    expect(video).toHaveAttribute('src', expect.stringContaining('/recorded-video/content/asset?ticket=recorded'));
    expect(video).toHaveAttribute('controls');
    fireEvent.playing(video);
    expect(onStateChange).toHaveBeenCalledWith('live');
    expect(getCameraPreview).not.toHaveBeenCalled();
    expect(peer.createOffer).not.toHaveBeenCalled();

    rerender(<CameraLivePreview cameraId="camera-1" enabled={false} />);
    expect(screen.queryByLabelText('Recorded video preview')).not.toBeInTheDocument();
  });

  it('returns to live when an interrupted connection recovers', async () => {
    render(<CameraLivePreview cameraId="camera-1" enabled whepUrl="https://stream.example.test/iphone/whep" />);
    await firstPicture();
    const change = (state: RTCPeerConnectionState) => act(() => { peer.connectionState = state; peer.onconnectionstatechange?.(); });
    change('disconnected');
    expect(screen.getByText('Camera stream interrupted · reconnecting…')).toBeInTheDocument();
    change('connected');
    expect(screen.getByText('WEBRTC · LIVE')).toBeInTheDocument();
    expect(screen.queryByText('Camera stream interrupted · reconnecting…')).toBeNull();
  });

  it('closes both the peer and WHEP session when preview stops', async () => {
    const { rerender } = render(<CameraLivePreview cameraId="camera-1" enabled whepUrl="https://stream.example.test/iphone/whep" />);
    await firstPicture();
    await screen.findByText('WEBRTC · LIVE');

    rerender(<CameraLivePreview cameraId="camera-1" enabled={false} whepUrl="https://stream.example.test/iphone/whep" />);

    expect(peer.close).toHaveBeenCalled();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      'https://stream.example.test/iphone/whep/session-id',
      expect.objectContaining({ method: 'DELETE' }),
    ));
    expect(screen.getByText('Live view is stopped')).toBeInTheDocument();
  });
});
