'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { buttonClasses } from '@/ui/button';

type CameraErrorKey = 'insecureContext' | 'noCamera' | 'permissionDenied' | 'generic';
type CameraState = 'idle' | 'starting' | 'active' | 'error';

type QrCameraHandle = {
  readFrame: (canvas: unknown) => Promise<unknown>;
  stop: () => void;
};

function classifyCameraError(err: unknown): CameraErrorKey {
  if (typeof err === 'object' && err !== null && 'name' in err) {
    const name = String((err as { name?: unknown }).name ?? '');
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
      return 'permissionDenied';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'noCamera';
    }
  }
  return 'generic';
}

function useQrCamera(
  disabled: boolean,
  onDecoded: (raw: string) => void,
  onFallbackToManual: () => void,
) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const cameraRef = useRef<QrCameraHandle | null>(null);
  const cancelLoopRef = useRef<(() => void) | null>(null);
  const inFlightRef = useRef(false);
  const activeSessionRef = useRef(0);
  // The camera keeps running while staff turn sound or vibration on and off, so it always calls the newest handler.
  const onDecodedRef = useRef(onDecoded);
  useLayoutEffect(() => { onDecodedRef.current = onDecoded; }, [onDecoded]);
  const [state, setState] = useState<CameraState>('idle');
  const [errorKey, setErrorKey] = useState<CameraErrorKey | null>(null);

  const stopCamera = useCallback((nextState: CameraState = 'idle') => {
    activeSessionRef.current += 1;
    inFlightRef.current = false;
    cancelLoopRef.current?.();
    cancelLoopRef.current = null;
    try { cameraRef.current?.stop(); } catch { /* ignore */ }
    cameraRef.current = null;
    setState(nextState);
  }, []);

  const failCamera = useCallback((key: CameraErrorKey) => {
    stopCamera('error');
    setErrorKey(key);
    onFallbackToManual();
  }, [onFallbackToManual, stopCamera]);

  useEffect(() => {
    if (disabled && (state === 'active' || state === 'starting')) {
      const id = window.setTimeout(() => stopCamera('idle'), 0);
      return () => window.clearTimeout(id);
    }
    return undefined;
  }, [disabled, state, stopCamera]);

  useEffect(() => {
    const onVis = () => { if (document.hidden && cameraRef.current) stopCamera('idle'); };
    document.addEventListener('visibilitychange', onVis);
    return () => { document.removeEventListener('visibilitychange', onVis); stopCamera('idle'); };
  }, [stopCamera]);

  const startCamera = useCallback(async () => {
    if (typeof window === 'undefined') return;
    if (!window.isSecureContext) { failCamera('insecureContext'); return; }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') { failCamera('noCamera'); return; }
    const video = videoRef.current;
    if (!video) return;
    setErrorKey(null);
    setState('starting');
    const session = ++activeSessionRef.current;
    try {
      const qrDom = await import('qr/dom.js');
      if (session !== activeSessionRef.current) return;
      const camera = await qrDom.rearCamera(video);
      if (session !== activeSessionRef.current) { camera.stop(); return; }
      const canvas = new qrDom.QRCanvas({ overlay: overlayRef.current ?? undefined });
      cameraRef.current = camera as QrCameraHandle;
      setState('active');
      cancelLoopRef.current = qrDom.frameLoop(() => {
        if (inFlightRef.current || session !== activeSessionRef.current) return;
        inFlightRef.current = true;
        void camera.readFrame(canvas).then((decoded) => {
          if (session === activeSessionRef.current && typeof decoded === 'string' && decoded.trim().length > 0) {
            stopCamera('idle');
            onDecodedRef.current(decoded);
          }
        }).catch(() => undefined).finally(() => { inFlightRef.current = false; });
      }, video);
    } catch (err) {
      if (session === activeSessionRef.current) failCamera(classifyCameraError(err));
    }
  }, [failCamera, stopCamera]);

  return { videoRef, overlayRef, state, errorKey, startCamera, stopCamera };
}

export function GateCameraScanner({
  disabled,
  onDecoded,
  onFallbackToManual,
}: {
  disabled: boolean;
  onDecoded: (raw: string) => void;
  onFallbackToManual: () => void;
}) {
  const t = useTranslations('gate.camera');
  const { videoRef, overlayRef, state, errorKey, startCamera, stopCamera } = useQrCamera(
    disabled,
    onDecoded,
    onFallbackToManual,
  );
  const isRunning = state === 'active' || state === 'starting';

  return (
    <section
      aria-labelledby="gate-camera-heading"
      className="flex flex-col gap-3 rounded-[6px] border border-rule bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="gate-camera-heading" className="text-[1.125rem] font-semibold text-ink">
          {t('heading')}
        </h2>
        <button
          type="button"
          disabled={disabled}
          onClick={() => { if (isRunning) stopCamera('idle'); else void startCamera(); }}
          className={`${buttonClasses(isRunning ? 'quiet' : 'primary')} min-h-[48px] px-5 text-base`}
        >
          {isRunning ? t('stop') : t('start')}
        </button>
      </div>
      <p role="status" aria-live="polite" aria-atomic="true" className="text-base text-muted">
        {state === 'starting' ? t('starting') : state === 'active' ? t('scanning') : t('hint')}
      </p>
      <p
        id="gate-camera-error"
        role="alert"
        aria-atomic="true"
        className={
          errorKey
            ? 'rounded-[6px] border-2 border-finish bg-paper p-3 text-base font-medium text-finish'
            : 'sr-only'
        }
      >
        {errorKey ? t(`errors.${errorKey}`) : ''}
      </p>
      <div className={`relative aspect-square w-full overflow-hidden rounded-[6px] bg-ink ${isRunning ? 'block' : 'hidden'}`}>
        <video ref={videoRef} aria-hidden="true" playsInline muted autoPlay className="h-full w-full object-cover" />
        <canvas ref={overlayRef} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" />
      </div>
    </section>
  );
}
