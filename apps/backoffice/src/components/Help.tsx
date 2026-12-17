import { useState } from 'react';
import { Dialog } from './Dialog';

/** Ayuda de la pantalla, tras un botón junto al título: no ocupa alto ni estorba a quien ya sabe. */
const HELP: Record<string, string[]> = {
  shift: [
    'Abra el turno anotando el efectivo con el que empieza.',
    'Venda con el turno abierto: cada cobro y cada devolución quedan en su caja.',
    'Para cerrar, cuente el dinero y escriba lo que hay. Recién después se muestra la diferencia. El administrador ve el efectivo esperado en el resumen: conviene contar antes de abrirlo.',
  ],
  sell: [
    'Elija el evento, la cantidad por tarifa y anote a quién va cada entrada.',
    'En efectivo escriba lo recibido: se muestra el vuelto. Si falta plata, no deja cobrar.',
    'Necesita un turno abierto en Caja.',
  ],
  puesto: [
    'Aquí registra lo que vendió en papel, por número: "Desde" y "Hasta", o números salteados.',
    'En efectivo toque "Justo" o un billete, o escriba lo recibido: verá el vuelto.',
    'Lo que no vendió o se dañó se devuelve abajo, en "Devolver o anular".',
  ],
  live: [
    'Muestra los ingresos y los aforos por puerta, al momento.',
    'En "Entró dos veces", el nombre lleva directo a esa entrada para revisarla.',
  ],
  support: [
    'Busque por cédula, nombre o número de entrada.',
    'Reimprimir da un QR nuevo y el anterior deja de valer.',
    'Cambiar nombre sirve mientras la entrada no se haya usado.',
    'Anular lo hace un supervisor o un administrador. Si no ve el botón, llámelo.',
  ],
  control: [
    'Primero cree el lote en Lotes: son las entradas de papel numeradas.',
    'Entregue un tramo de números a cada cajero.',
    'El cajero registra lo que vende en Mi puesto y devuelve lo que no vendió.',
    'En esta pantalla se ve cuánto tiene sin vender y cuánto debe rendir cada uno.',
  ],
  reports: [
    'Elija el evento: verá el dinero, la asistencia y las ventas por sector.',
    'En Cierres de caja van primero los turnos con diferencia entre lo contado y lo esperado.',
    'Descargar Excel baja el detalle del evento.',
  ],
  events: [
    'Cree el evento sobre un local. Después ábralo para cargar sus sectores, tarifas y funciones.',
    'Sin sectores ni tarifas no se puede vender.',
  ],
  batches: [
    'Un lote son entradas de papel numeradas de un sector y una tarifa.',
    'Revise la cantidad antes de crear: un lote no se puede borrar.',
    'Después entregue los números desde Control físico. Sin entregar, no se pueden vender.',
  ],
};

export function Help({ topic }: { topic: string }) {
  const [open, setOpen] = useState(false);
  const steps = HELP[topic];
  if (!steps) return null;
  return (
    <>
      <button type="button" className="ghost help-btn" onClick={() => setOpen(true)} aria-label="Cómo se usa esta pantalla">
        <svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <circle cx="11" cy="11" r="9.5" />
          <path d="M8.5 8.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.6v.6" strokeLinecap="round" />
          <path d="M11 16h.01" strokeWidth="2.6" strokeLinecap="round" />
        </svg>
      </button>
      {open && (
        <Dialog title="Cómo se usa esta pantalla" onClose={() => setOpen(false)}>
          <ol className="help-steps">
            {steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </Dialog>
      )}
    </>
  );
}
