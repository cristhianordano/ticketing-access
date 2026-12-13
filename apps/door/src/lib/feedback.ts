import type { Tone } from '../core/gate';

let ctx: AudioContext | undefined;

/** Se llama desde un toque del usuario: sin eso el navegador no deja sonar nada. */
export function unlockAudio() {
  try {
    ctx ??= new AudioContext();
    void ctx.resume();
  } catch {
    // sin audio: la pantalla de color alcanza
  }
}

function beep(freq: number, start: number, duration: number) {
  if (!ctx) return;
  // iOS suspende el audio al pasar a segundo plano.
  void ctx.resume();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = freq;
  osc.connect(gain).connect(ctx.destination);
  gain.gain.setValueAtTime(0.25, ctx.currentTime + start);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + duration);
  osc.start(ctx.currentTime + start);
  osc.stop(ctx.currentTime + start + duration);
}

/** Falla del sistema (no de la persona ni del QR): descendente y largo, distinto de aviso y de rechazo. */
export function fault() {
  beep(440, 0, 0.15);
  beep(300, 0.18, 0.15);
  beep(200, 0.36, 0.3);
  navigator.vibrate?.([80, 40, 80, 40, 300]);
}

/** Sonido y vibración distintos por resultado: se entiende sin mirar la pantalla. */
export function feedback(tone: Tone) {
  if (tone === 'ok') {
    beep(880, 0, 0.12);
    navigator.vibrate?.(60);
  } else if (tone === 'warn') {
    beep(520, 0, 0.25);
    navigator.vibrate?.([120, 60, 120]);
  } else {
    beep(200, 0, 0.18);
    beep(200, 0.25, 0.3);
    navigator.vibrate?.([250, 100, 250]);
  }
}
