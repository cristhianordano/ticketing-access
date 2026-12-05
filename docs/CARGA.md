# Prueba de carga

Mide cuánto aguanta el servidor con un evento de escala estadio. Se corre con:

```bash
docker compose -f infra/docker/docker-compose.yml up --build -d
DATABASE_URL=postgres://acceso:acceso_dev@localhost:5432/acceso SLUG=carga1 TICKETS=50000 pnpm --filter @acceso/api load
```

Crea un organizador aparte (`SLUG`), así que no toca los datos de demostración. Para dejar todo limpio: `docker compose ... down -v`.

## Resultado (50.000 entradas)

Equipo: PC de desarrollo con Docker Desktop, **la API, la base y el script de prueba compartiendo la misma máquina** (los números en un
servidor dedicado deberían ser mejores). Un solo proceso de API.

| Prueba | Resultado |
|---|---|
| Venta de 50.000 entradas (pedidos de 50, 8 en paralelo) | 465–617 entradas/s · 108 s en total |
| Descarga inicial de la puerta, 50.000 entradas | 9,8 MB sin comprimir · **0,8 MB comprimido** · 0,3 s |
| Escaneos en línea, 20 puertas simultáneas | 268 escaneos/s · p50 73 ms · p95 90 ms |
| 50 puertas simultáneas | 290 escaneos/s · p50 170 ms · p95 196 ms |
| 100 puertas simultáneas | 286 escaneos/s · p50 344 ms · p95 403 ms |
| **Mixto:** 50 puertas escaneando + 100 celulares sincronizando cada 3 s | 250 escaneos/s · escaneo p95 227 ms · sincronización p95 221 ms (~78 KB por consulta) |
| 2.000 reescaneos de entradas ya usadas | 2.000 de 2.000 rechazados correctamente · p95 208 ms |
| Subida de escaneos sin conexión (lotes de 500) | ~2,8 s por lote (≈ 180 escaneos/s) |
| Entradas aceptadas en las fases de escaneo | 100 % (ninguna perdida ni duplicada) |
| Memoria de la API tras la prueba | ≈ 1 GiB |

## Cómo leerlo

- **El objetivo era 100 escaneos/s sostenidos.** Se logra 2,5 a 3 veces eso con un solo proceso. Para dimensionar: 50.000 personas entrando
  en 90 minutos son ≈ 9 escaneos/s de promedio; un pico fuerte de 30 a 60/s queda con holgura.
- **Con más puertas la latencia sube, no el caudal.** El servidor se satura cerca de 280 escaneos/s y las colas se alargan. Si hiciera falta
  más, se agregan instancias de la API detrás del balanceador (el diseño no guarda estado en el proceso).
- **Descargar 50.000 entradas en un celular es barato**: menos de 1 MB por la red.

## Hallazgo que cambió el código

La primera corrida de la fase mixta dio **11 escaneos/s con p50 de 4 s**. Dos causas:

1. La prueba simulaba celulares que siempre pedían "desde el mismo instante", algo que la app real no hace (avanza su cursor). Corregido en la prueba.
2. El servidor repetía en cada consulta los ingresos de los últimos **30 s** (margen de seguridad para transacciones lentas). Con mucho ritmo, cada
   celular recibía miles de ingresos repetidos y esas respuestas frenaban los escaneos. Las transacciones de este sistema duran milisegundos,
   así que el margen se bajó a **5 s** (`OVERLAP_MS` en `apps/api/src/modules/access/sync.ts`).

## Lo que esta prueba NO cubre

- Celulares reales, redes saturadas de estadio ni latencia de internet móvil: todo corrió por la misma máquina.
- Varias instancias de la API (solo se probó una).
- Más de ~25.000 escaneos seguidos, ni el comportamiento a lo largo de horas.
- Escaneos que cruzan el proxy HTTPS de Caddy (se midió contra la API directa).
