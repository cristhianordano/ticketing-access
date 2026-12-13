import QRCode from 'qrcode';
import { useEffect, useRef, useState } from 'react';
import type { PrintableTicket } from '../lib/api';

/** La entrada como una sola imagen, para mandarla al comprador (WhatsApp, correo) cuando no hay impresora. */
async function ticketImage(t: PrintableTicket): Promise<File> {
  const W = 720;
  const canvas = Object.assign(document.createElement('canvas'), { width: W, height: 1000 });
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Sin canvas');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, 1000);
  ctx.fillStyle = '#000000';
  ctx.textAlign = 'center';
  const line = (text: string, y: number, size: number, weight = 400) => {
    ctx.font = `${weight} ${size}px system-ui, sans-serif`;
    ctx.fillText(text, W / 2, y, W - 48);
  };
  line(t.eventName, 80, 40, 700);
  line(t.sectorName, 150, 52, 800);
  const qr = new Image();
  qr.src = await QRCode.toDataURL(t.qr, { margin: 2, width: 600, errorCorrectionLevel: 'M' });
  await qr.decode();
  ctx.drawImage(qr, 60, 180, 600, 600);
  if (t.holderName.trim()) line(t.holderName, 850, 40, 700);
  if (t.holderDocument.trim()) line(`Doc. ${t.holderDocument}`, 905, 32);
  line(`N.º ${t.ticketId.slice(-8)}`, 955, 28);
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'));
  if (!blob) throw new Error('No se pudo crear la imagen');
  return new File([blob], `entrada-${t.ticketId.slice(-8)}.png`, { type: 'image/png' });
}

export function ShareTicket({ ticket }: { ticket: PrintableTicket }) {
  // Se prepara antes de tocar el botón: el teléfono solo deja compartir en el mismo toque.
  const [file, setFile] = useState<File>();
  useEffect(() => {
    let alive = true;
    ticketImage(ticket).then(
      (f) => alive && setFile(f),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [ticket]);

  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (file) button.current?.focus();
  }, [file]);

  function send() {
    if (!file) return;
    if (navigator.canShare?.({ files: [file] })) return void navigator.share({ files: [file] }).catch(() => {});
    // Sin menú de compartir (computadora): se descarga la imagen.
    const url = URL.createObjectURL(file);
    Object.assign(document.createElement('a'), { href: url, download: file.name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <button ref={button} type="button" className="primary" onClick={send} disabled={!file}>
      Compartir
    </button>
  );
}
