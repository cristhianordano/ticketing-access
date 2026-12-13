import { describe, expect, it } from 'vitest';
import { asciiText, buildTicketZpl, type TicketLabel } from './zpl';

const ticket: TicketLabel = {
  eventName: 'Final Demo',
  sectorName: 'General',
  holderName: 'Ana Gómez ^ñ\\',
  holderDocument: '1234567',
  shortId: 'a1b2c3d4',
  revision: 0,
  qr: 'AC1.AQEBkKAAAABwAIAAAAAAAAABAZCgAAAAcACAAAAAAAAA4QGQoAAAAHAAgAAAAAAAAMEABQLV_ZX1sZFWY01bRfdUaOzIgqfgs4pbODl3Y8-wAphxym3MObEQOFShygpl0dokjgGUSNWkvwDLaP9CtRnLwSAF',
};
const opts = { widthMm: 80, dpi: 203, heightMm: 60 };

describe('etiqueta ZPL de entrada', () => {
  it('es una etiqueta completa con el QR de la entrada', () => {
    const zpl = buildTicketZpl(ticket, opts);
    expect(zpl.startsWith('^XA')).toBe(true);
    expect(zpl.trim().endsWith('^XZ')).toBe(true);
    expect(zpl).toContain(`^FDQA,${ticket.qr}^FS`);
    expect(zpl).toContain('^BQN');
  });

  it('sin nombre ni documento no imprime líneas vacías', () => {
    const zpl = buildTicketZpl({ ...ticket, holderName: '', holderDocument: '' }, opts);
    expect(zpl).not.toContain('Doc.');
    expect(zpl).not.toContain('^FD^FS');
    expect(zpl).toContain(`^FDQA,${ticket.qr}^FS`);
  });

  it('dimensiona la etiqueta en puntos según el ancho y la resolución', () => {
    const zpl = buildTicketZpl(ticket, opts);
    // 80 mm a 203 dpi = 639 puntos; 60 mm = 480
    expect(zpl).toContain('^PW639');
    expect(zpl).toContain('^LL480');
    const at300 = buildTicketZpl(ticket, { ...opts, dpi: 300 });
    expect(at300).toContain('^PW945');
  });

  it('no deja caracteres que rompan el protocolo ni tildes en el texto', () => {
    const zpl = buildTicketZpl(ticket, opts);
    expect(zpl).toContain('Ana Gomez n');
    expect(zpl).not.toContain('^ñ');
    expect(zpl).not.toContain('\\');
    expect(asciiText('Línea\u0001 "ok" ~^')).toBe('Linea "ok"');
  });

  it('muestra la reimpresión cuando la entrada fue reemplazada', () => {
    expect(buildTicketZpl({ ...ticket, revision: 2 }, opts)).toContain('reimpresa 2');
    expect(buildTicketZpl(ticket, opts)).not.toContain('reimpresa');
  });

  it('rechaza tamaños inválidos antes de enviar nada', () => {
    expect(() => buildTicketZpl(ticket, { ...opts, widthMm: 0 })).toThrow(RangeError);
  });
});
