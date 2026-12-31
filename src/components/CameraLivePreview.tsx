import { useEffect, useRef, useState } from 'react';
import { ApiError, apiResourceUrl } from '../api/client';
import { getCameraPreview, prepareCameraPlayback, type CameraPlayback } from '../api/cameras';
import { loadSession } from '../auth/session';
import { appTokenEnabledForWebRtc } from '../config/webrtc';
import { PreviewRegions, type PreviewRegion } from './PreviewRegions';
import s from './AnnotatedPreview.module.css';

export type CameraLiveViewState = 'idle' | 'starting' | 'live' | 'reconnecting' | 'error' | 'unauthorized';

export type CameraLivePreviewProps = {
  cameraId: string;
  enabled: boolean;
  recorded?: boolean;
  whepUrl?: string | null;
  pollInterval?: number;
  regions?: PreviewRegion[];
  onStateChange?: (state: CameraLiveViewState, error?: ApiError) => void;
};

/** Uses native file playback for recordings and WebRTC for configured RTSP cameras. */
export function CameraLivePreview(props: CameraLivePreviewProps) {
  const [playback, setPlayback] = useState<CameraPlayback | null | undefined>();
  const onStateChangeRef = useRef(props.onStateChange);

  useEffect(() => {
    onStateChangeRef.current = props.onStateChange;
  }, [props.onStateChange]);

  useEffect(() => {
    if (!props.enabled || props.whepUrl) {
      setPlayback(undefined);
      return;
    }
    const controller = new AbortController();
    void prepareCameraPlayback(props.cameraId, controller.signal)
      .then(playback => {
        if (!controller.signal.aborted) setPlayback(playback);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setPlayback(null);
        if (props.recorded) {
          const apiError = error instanceof ApiError ? error
            : new ApiError(503, 'RECORDED_PLAYBACK_UNAVAILABLE', 'The uploaded recording could not be opened.');
          onStateChangeRef.current?.(apiError.status === 401 ? 'unauthorized' : 'error', apiError);
        }
      });
    return () => controller.abort();
  }, [props.cameraId, props.enabled, props.recorded, props.whepUrl]);

  if (props.enabled && !props.whepUrl && playback === undefined) {
    return <div className={s.preview} aria-live="polite"><div className={s.state}>Connecting to camera…</div></div>;
  }
  if (props.enabled && !props.whepUrl && playback?.transport === 'MP4') {
    return <RecordedVideoPreview key={playback.url} url={apiResourceUrl(playback.url)} onStateChange={props.onStateChange} regions={props.regions} />;
  }
  if (props.enabled && !props.whepUrl && props.recorded) {
    return <div className={s.preview}><div className={s.state}>The uploaded recording could not be opened.</div></div>;
  }
  const resolvedWhepUrl = props.whepUrl ?? (playback?.transport === 'WEBRTC' ? playback.url : null);
  return resolvedWhepUrl
    ? <WebRtcLivePreview {...props} whepUrl={resolvedWhepUrl} />
    : <PolledLivePreview {...props} />;
}

function RecordedVideoPreview({ url, onStateChange, regions = [] }: {
  url: string; onStateChange?: CameraLivePreviewProps['onStateChange']; regions?: PreviewRegion[];
}) {
  const [playing, setPlaying] = useState(false);
  const [frameSize, setFrameSize] = useState<{ width: number; height: number } | null>(null);
  const [failed, setFailed] = useState(false);
  return (
    <div className={s.preview}>
      <video
        src={url}
        className={s.image}
        aria-label="Recorded video preview"
        autoPlay
        muted
        playsInline
        controls
        onLoadedMetadata={({ currentTarget: video }) => {
          if (video.videoWidth > 0 && video.videoHeight > 0) setFrameSize({ width: video.videoWidth, height: video.videoHeight });
        }}
        onPlaying={() => { setPlaying(true); setFailed(false); onStateChange?.('live'); }}
        onError={() => {
          setFailed(true);
          onStateChange?.('error', new ApiError(422, 'RECORDED_PLAYBACK_FAILED', 'Could not play the uploaded video. Try an H.264 MP4.'));
        }}
      />
      {!failed && frameSize && regions.length > 0 && <PreviewRegions regions={regions} {...frameSize} />}
      {failed && <div className={s.state} role="alert">Could not play the uploaded video.</div>}
      {!failed && playing && <span className={s.badge}>RECORDING</span>}
    </div>
  );
}

function WebRtcLivePreview({ enabled, whepUrl, onStateChange }: CameraLivePreviewProps & { whepUrl: string }) {
  const [viewState, setViewState] = useState<CameraLiveViewState>('idle');
  const videoRef = useRef<HTMLVideoElement>(null);
  const onStateChangeRef = useRef(onStateChange);

  useEffect(() => {
    onStateChangeRef.current = onStateChange;
  }, [onStateChange]);

  useEffect(() => {
    if (!enabled) return;

    let active = true;
    let sessionUrl: string | null = null;
    const controller = new AbortController();
    const peer = new RTCPeerConnection();
    const video = videoRef.current;
    const updateState = (next: CameraLiveViewState, error?: ApiError) => {
      if (!active) return;
      setViewState(next);
      onStateChangeRef.current?.(next, error);
    };

    // The track arrives before any picture does, so wait for a decoded frame before calling it live.
    let hasPicture = false;
    const showPicture = () => {
      if (hasPicture || !video || video.videoWidth === 0) return;
      hasPicture = true;
      updateState('live');
    };
    const pictureEvents = ['loadeddata', 'resize', 'playing'] as const;
    pictureEvents.forEach((name) => video?.addEventListener(name, showPicture));

    updateState('starting');
    peer.addTransceiver('video', { direction: 'recvonly' });
    peer.addTransceiver('audio', { direction: 'recvonly' });
    peer.ontrack = (event) => {
      if (!active || !video) return;
      video.srcObject = event.streams[0] ?? new MediaStream([event.track]);
      void video.play().catch(() => undefined);
    };
    peer.onconnectionstatechange = () => {
      if (!active) return;
      if (peer.connectionState === 'failed') {
        updateState('error', new ApiError(503, 'WEBRTC_CONNECTION_FAILED', 'The WebRTC media connection failed.'));
      } else if (peer.connectionState === 'disconnected') {
        updateState('reconnecting');
      } else if (peer.connectionState === 'connected' && hasPicture) {
        updateState('live');
      }
    };

    const connect = async () => {
      try {
        const offer = await peer.createOffer();
        await peer.setLocalDescription(offer);
        await waitForIceGathering(peer, controller.signal);
        if (!peer.localDescription?.sdp) throw new Error('The browser did not create a WebRTC offer.');

        const headers = new Headers({ 'Content-Type': 'application/sdp' });
        if (appTokenEnabledForWebRtc()) {
          const token = loadSession()?.accessToken;
          if (token) headers.set('Authorization', `Bearer ${token}`);
        }
        const response = await fetch(whepUrl, {
          method: 'POST',
          headers,
          body: peer.localDescription.sdp,
          signal: controller.signal,
        });
        if (!response.ok) {
          const unauthorized = response.status === 401 || response.status === 403;
          throw new ApiError(
            response.status,
            unauthorized ? 'WEBRTC_UNAUTHORIZED' : 'WEBRTC_SESSION_FAILED',
            unauthorized ? 'The stream session is not authorized.' : 'The stream server could not create a WebRTC session.',
          );
        }
        const location = response.headers.get('Location');
        if (location) sessionUrl = new URL(location, response.url || whepUrl).toString();
        await peer.setRemoteDescription({ type: 'answer', sdp: await response.text() });
      } catch (error) {
        if (!active || controller.signal.aborted) return;
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
          updateState('unauthorized', error);
        } else {
          updateState('error', error instanceof ApiError
            ? error
            : new ApiError(503, 'WEBRTC_UNAVAILABLE', error instanceof Error ? error.message : 'The WebRTC stream is unavailable.'));
        }
      }
    };

    void connect();
    return () => {
      active = false;
      controller.abort();
      peer.close();
      pictureEvents.forEach((name) => video?.removeEventListener(name, showPicture));
      if (video) video.srcObject = null;
      if (sessionUrl) {
        const headers = new Headers();
        if (appTokenEnabledForWebRtc()) {
          const token = loadSession()?.accessToken;
          if (token) headers.set('Authorization', `Bearer ${token}`);
        }
        void fetch(sessionUrl, { method: 'DELETE', headers, keepalive: true }).catch(() => undefined);
      }
    };
  }, [enabled, whepUrl]);

  const visibleState: CameraLiveViewState = !enabled ? 'idle' : viewState === 'idle' ? 'starting' : viewState;
  return (
    <div className={s.preview} aria-live="polite">
      {enabled && <video ref={videoRef} className={s.image} aria-label="Live camera preview" autoPlay muted playsInline />}
      {visibleState !== 'live' && <div className={s.state}>{stateLabel(visibleState)}</div>}
      {visibleState === 'live' && <span className={s.badge}>WEBRTC · LIVE</span>}
    </div>
  );
}

function PolledLivePreview({ cameraId, enabled, pollInterval = 750, onStateChange }: CameraLivePreviewProps) {
  const [viewState, setViewState] = useState<CameraLiveViewState>('idle');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const imageUrlRef = useRef<string | null>(null);
  const staleUrlsRef = useRef<string[]>([]);
  const onStateChangeRef = useRef(onStateChange);

  useEffect(() => {
    onStateChangeRef.current = onStateChange;
  }, [onStateChange]);

  useEffect(() => {
    if (!enabled) return;

    let active = true;
    let timer: number | undefined;
    let failures = 0;
    const controller = new AbortController();
    const staleUrls = staleUrlsRef.current;
    const updateState = (next: CameraLiveViewState, error?: ApiError) => {
      if (!active) return;
      setViewState(next);
      onStateChangeRef.current?.(next, error);
    };

    const replaceImage = (blob: Blob) => {
      const next = URL.createObjectURL(blob);
      if (imageUrlRef.current) staleUrls.push(imageUrlRef.current);
      while (staleUrls.length > 4) URL.revokeObjectURL(staleUrls.shift()!);
      imageUrlRef.current = next;
      setImageUrl(next);
      updateState('live');
    };

    const poll = async () => {
      try {
        replaceImage(await getCameraPreview(cameraId, controller.signal));
        failures = 0;
        if (active) timer = window.setTimeout(poll, pollInterval);
      } catch (error) {
        if (!active || controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) {
          updateState('unauthorized', error);
          return;
        }
        failures += 1;
        updateState(failures >= 3 ? 'error' : 'reconnecting', error instanceof ApiError ? error : undefined);
        if (failures < 3) timer = window.setTimeout(poll, 1200);
      }
    };

    void poll();
    return () => {
      active = false;
      controller.abort();
      if (timer !== undefined) window.clearTimeout(timer);
      if (imageUrlRef.current) {
        URL.revokeObjectURL(imageUrlRef.current);
        imageUrlRef.current = null;
      }
      staleUrls.splice(0).forEach((url) => URL.revokeObjectURL(url));
    };
  }, [cameraId, enabled, pollInterval]);

  const visibleState: CameraLiveViewState = !enabled ? 'idle' : viewState === 'idle' ? 'starting' : viewState;
  return (
    <div className={s.preview} aria-live="polite">
      {enabled && imageUrl && (
        <img
          className={s.image}
          src={imageUrl}
          alt="Live camera preview"
          onLoad={() => staleUrlsRef.current.splice(0).forEach((url) => URL.revokeObjectURL(url))}
        />
      )}
      {visibleState !== 'live' && <div className={s.state}>{stateLabel(visibleState)}</div>}
      {visibleState === 'live' && <span className={s.badge}>DIRECT · LIVE</span>}
    </div>
  );
}

function waitForIceGathering(peer: RTCPeerConnection, signal: AbortSignal): Promise<void> {
  if (peer.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(done, 5000);
    function done() {
      cleanup();
      resolve();
    }
    function aborted() {
      cleanup();
      reject(new DOMException('WebRTC setup was cancelled.', 'AbortError'));
    }
    function changed() {
      if (peer.iceGatheringState === 'complete') done();
    }
    function cleanup() {
      window.clearTimeout(timeout);
      signal.removeEventListener('abort', aborted);
      peer.removeEventListener('icegatheringstatechange', changed);
    }
    signal.addEventListener('abort', aborted, { once: true });
    peer.addEventListener('icegatheringstatechange', changed);
  });
}

function stateLabel(state: CameraLiveViewState): string {
  if (state === 'idle') return 'Live view is stopped';
  if (state === 'starting') return 'Connecting to camera…';
  if (state === 'reconnecting') return 'Camera stream interrupted · reconnecting…';
  if (state === 'unauthorized') return 'Stream access expired';
  if (state === 'error') return 'Live view is unavailable';
  return '';
}
