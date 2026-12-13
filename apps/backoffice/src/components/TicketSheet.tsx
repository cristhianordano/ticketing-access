import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import type { PrintableTicket } from '../lib/api';

/** Entradas listas para imprimir (80 mm). Cada una lleva su QR y, en texto, lo que el operario necesita leer. */
export function TicketSheet({ tickets }: { tickets: PrintableTicket[] }) {
  const [images, setImages] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    Promise.all(
      tickets.map(async (t) => [t.ticketId, await QRCode.toDataURL(t.qr, { margin: 1, width: 240, errorCorrectionLevel: 'M' })] as const),
    ).then((e) => alive && setImages(Object.fromEntries(e)));
    return () => {
      alive = false;
    };
  }, [tickets]);

  return (
    <div className="print-area">
      {tickets.map((t) => (
        <article key={t.ticketId} className="ticket">
          <p className="ticket-event">{t.eventName}</p>
          <p className="ticket-sector">{t.sectorName}</p>
          {images[t.ticketId] ? (
            <img src={images[t.ticketId]} alt={`QR de ${t.holderName}`} width={180} height={180} />
          ) : (
            <div className="qr-wait" />
          )}
          {t.holderName.trim() && <p className="ticket-name">{t.holderName}</p>}
          {t.holderDocument.trim() && <p className="ticket-doc">Doc. {t.holderDocument}</p>}
          <p className="ticket-meta">
            N.º {t.ticketId.slice(-8)}
            {t.revision > 0 ? ` · reimpresa ${t.revision}` : ''}
          </p>
        </article>
      ))}
    </div>
  );
}
