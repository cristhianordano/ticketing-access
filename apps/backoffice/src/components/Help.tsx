/** Ayuda de la pantalla, plegada: está donde se la necesita sin estorbar a quien ya sabe. */
const HELP: Record<string, string[]> = {
  shift: [
    'Abra el turno anotando el efectivo con el que empieza.',
    'Venda con el turno abierto: cada cobro y cada devolución quedan en su caja.',
    'Para cerrar, cuente el dinero y escriba lo que hay. Recién después se muestra la diferencia.',
  ],
  sell: [
    'Elija el evento, la cantidad por tarifa y anote a quién va cada entrada.',
    'En efectivo escriba lo recibido: se muestra el vuelto. Si falta plata, no deja cobrar.',
    'Necesita un turno abierto en Caja.',
  ],
  puesto: [
    'Aquí registra lo que vendió en papel, por número: "Desde" y "Hasta", o números salteados.',
    'En efectivo escriba lo recibido y verá el vuelto.',
    'Lo que no vendió se devuelve desde Control físico.',
  ],
  live: [
    'Muestra los ingresos y los aforos por puerta, al momento.',
    'Una alerta lleva directo a la entrada para revisarla.',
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
  batches: [
    'Un lote son entradas de papel numeradas de un sector y una tarifa.',
    'Revise la cantidad antes de crear: un lote no se puede borrar.',
    'Después entregue los números desde Control físico. Sin entregar, no se pueden vender.',
  ],
};

export function Help({ topic }: { topic: string }) {
  const steps = HELP[topic];
  if (!steps) return null;
  return (
    <details className="more help">
      <summary>¿Cómo se usa esta pantalla?</summary>
      <ol>
        {steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
    </details>
  );
}
