import { type RefObject, useEffect, useRef, useState } from 'react';

const SCAN_WIDTH = 640; // se reduce la imagen: lee más rápido y alcanza para un QR a 30-40 cm
const SCAN_EVERY_MS = 90;

/** Abre la cámara trasera, lee QR continuamente y mantiene la pantalla encendida. */
export function useCamera(video: RefObject<HTMLVideoElement | null>, onCode: (code: string) => void) {
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [torch, setTorch] = useState<{ supported: boolean; on: boolean }>({ supported: false, on: false });
  const track = useRef<MediaStreamTrack | undefined>(undefined);
  const handler = useRef(onCode);
  handler.current = onCode;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` reabre la cámara al reintentar
  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | undefined;
    let wake: WakeLockSentinel | undefined;
    let raf = 0;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    let lastScan = 0;
    // El decodificador pesa y solo hace falta al abrir el escáner: se descarga entonces (y queda en el precache sin conexión).
    let decode: typeof import('jsqr').default | undefined;
    void import('jsqr').then((m) => {
      decode = m.default;
    });

    const keepAwake = async () => {
      try {
        wake = await navigator.wakeLock?.request('screen');
      } catch {
        // no es crítico
      }
    };
    const onVisible = () => document.visibilityState === 'visible' && keepAwake();

    function loop(now: number) {
      const v = video.current;
      if (!stopped && decode && v && ctx && v.readyState >= 2 && now - lastScan > SCAN_EVERY_MS) {
        lastScan = now;
        canvas.width = SCAN_WIDTH;
        canvas.height = Math.round((v.videoHeight / v.videoWidth) * SCAN_WIDTH);
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const found = decode(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
        if (found?.data) handler.current(found.data);
      }
      raf = requestAnimationFrame(loop);
    }

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('Este navegador no permite la cámara. Abra la app con https.');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } },
          audio: false,
        });
        if (stopped) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }
        const t = stream.getVideoTracks()[0];
        track.current = t;
        const caps = (t?.getCapabilities?.() ?? {}) as { torch?: boolean };
        setTorch({ supported: !!caps.torch, on: false });
        if (video.current) {
          video.current.srcObject = stream;
          await video.current.play();
        }
        await keepAwake();
        document.addEventListener('visibilitychange', onVisible);
        raf = requestAnimationFrame(loop);
      } catch (e) {
        const denied = e instanceof DOMException && e.name === 'NotAllowedError';
        setError(
          denied
            ? 'Sin permiso de cámara. Permítalo en el navegador para este sitio y toque Reintentar.'
            : 'No se pudo abrir la cámara. Cierre otras apps que la usen y toque Reintentar.',
        );
      }
    })();

    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVisible);
      for (const t of stream?.getTracks() ?? []) t.stop();
      void wake?.release();
    };
  }, [video, attempt]);

  async function toggleTorch() {
    const next = !torch.on;
    try {
      await track.current?.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorch({ supported: true, on: next });
    } catch {
      setTorch({ supported: false, on: false });
    }
  }

  const retry = () => {
    setError('');
    setAttempt((n) => n + 1);
  };

  return { error, torch, toggleTorch, retry };
}
