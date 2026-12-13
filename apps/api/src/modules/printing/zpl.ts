// Etiqueta de entrada en ZPL II (lenguaje de la Honeywell PM45 en emulación ZSim).
// La impresora trabaja en puntos: width_mm y dpi determinan el tamaño de la etiqueta.

export interface TicketLabel {
  eventName: string;
  sectorName: string;
  holderName: string;
  holderDocument: string;
  shortId: string;
  revision: number;
  /** Contenido del QR: el mismo que valida la puerta. */
  qr: string;
}

export interface LabelOptions {
  widthMm: number;
  dpi: number;
  /** Alto de la etiqueta en mm. Ajustar al rollo de papel real. */
  heightMm: number;
}

/** ZPL usa ^FD como delimitador: se quitan caracteres de control y las barras invertidas. Sin tildes: la fuente de la impresora es ASCII. */
export function asciiText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/[\\^~]/g, '')
    .trim()
    .slice(0, 60);
}

const mm = (value: number, dpi: number) => Math.round((value / 25.4) * dpi);

export function buildTicketZpl(t: TicketLabel, o: LabelOptions): string {
  if (!(o.widthMm > 0 && o.heightMm > 0 && o.dpi > 0)) throw new RangeError('Tamaño de etiqueta inválido');
  const w = mm(o.widthMm, o.dpi);
  const h = mm(o.heightMm, o.dpi);
  const pad = mm(3, o.dpi);
  const qrMag = Math.max(2, Math.min(10, Math.floor(mm(o.widthMm * 0.5, o.dpi) / 33)));
  const qrX = Math.round((w - 33 * qrMag) / 2);
  const reissued = t.revision > 0 ? `  reimpresa ${t.revision}` : '';
  return [
    '^XA',
    `^PW${w}`,
    `^LL${h}`,
    '^LH0,0',
    `^FO${pad},${pad}^A0N,${mm(4.5, o.dpi)},${mm(3.5, o.dpi)}^FB${w - 2 * pad},1,0,C^FD${asciiText(t.eventName)}^FS`,
    `^FO${pad},${pad + mm(7, o.dpi)}^A0N,${mm(3.2, o.dpi)},${mm(2.6, o.dpi)}^FB${w - 2 * pad},1,0,C^FD${asciiText(t.sectorName).toUpperCase()}^FS`,
    `^FO${qrX},${pad + mm(12, o.dpi)}^BQN,2,${qrMag}^FDQA,${t.qr}^FS`,
    // Evento sin nombre o sin documento obligatorio: no se imprime una línea vacía.
    t.holderName.trim() &&
      `^FO${pad},${h - mm(17, o.dpi)}^A0N,${mm(4, o.dpi)},${mm(3.2, o.dpi)}^FB${w - 2 * pad},1,0,C^FD${asciiText(t.holderName)}^FS`,
    t.holderDocument.trim() &&
      `^FO${pad},${h - mm(11, o.dpi)}^A0N,${mm(3, o.dpi)},${mm(2.4, o.dpi)}^FB${w - 2 * pad},1,0,C^FDDoc. ${asciiText(t.holderDocument)}^FS`,
    `^FO${pad},${h - mm(6, o.dpi)}^A0N,${mm(2.6, o.dpi)},${mm(2.2, o.dpi)}^FB${w - 2 * pad},1,0,C^FDN. ${asciiText(t.shortId)}${reissued}^FS`,
    '^PQ1',
    '^XZ',
    '',
  ].join('\n');
}

export interface NumberedLabel {
  eventName: string;
  sectorName: string;
  number: number;
  price: number;
  /** QR firmado de la entrada física. */
  qr: string;
}

/** Etiqueta de una entrada física pre-impresa: número, sector y precio. Sin titular: se asigna al venderla. */
export function buildNumberedLabelZpl(t: NumberedLabel, o: LabelOptions): string {
  if (!(o.widthMm > 0 && o.heightMm > 0 && o.dpi > 0)) throw new RangeError('Tamaño de etiqueta inválido');
  const w = mm(o.widthMm, o.dpi);
  const h = mm(o.heightMm, o.dpi);
  const pad = mm(3, o.dpi);
  const qrMag = Math.max(2, Math.min(10, Math.floor(mm(o.widthMm * 0.5, o.dpi) / 33)));
  const qrX = Math.round((w - 33 * qrMag) / 2);
  const price = `Gs ${t.price.toLocaleString('es-PY')}`;
  return [
    '^XA',
    `^PW${w}`,
    `^LL${h}`,
    '^LH0,0',
    `^FO${pad},${pad}^A0N,${mm(4.5, o.dpi)},${mm(3.5, o.dpi)}^FB${w - 2 * pad},1,0,C^FD${asciiText(t.eventName)}^FS`,
    `^FO${pad},${pad + mm(7, o.dpi)}^A0N,${mm(3.2, o.dpi)},${mm(2.6, o.dpi)}^FB${w - 2 * pad},1,0,C^FD${asciiText(t.sectorName).toUpperCase()}  ${asciiText(price)}^FS`,
    `^FO${qrX},${pad + mm(12, o.dpi)}^BQN,2,${qrMag}^FDQA,${t.qr}^FS`,
    `^FO${pad},${h - mm(7, o.dpi)}^A0N,${mm(6, o.dpi)},${mm(5, o.dpi)}^FB${w - 2 * pad},1,0,C^FDN. ${String(t.number).padStart(5, '0')}^FS`,
    '^PQ1',
    '^XZ',
    '',
  ].join('\n');
}
