---
version: 1
slug: "apps-backoffice-src-app-tsx"
primary_target: "apps/backoffice/src/App.tsx"
related_targets: ["apps/door/src/App.tsx"]
---

# Superficies operativas: taquilla y puerta

Modo: Operate. Superficies: panel de taquilla (apps/backoffice) y app de puerta (apps/door), un solo sistema visual.
Audiencia y trabajo: operarios de mostrador (venta, cobro, cierre de caja) y de puerta (validación, a menudo al sol o de noche), soporte, administración y contabilidad. Acción principal: cobrar y validar sin ambigüedad. Restricciones: español de Paraguay, guaraníes enteros, estado nunca solo por color, objetivos táctiles de 44 px, tema claro y oscuro, la puerta funciona sin conexión.

## Direction contract

THESIS: Cada sector es una placa de color con su letra, como los carteles de tribuna y de puerta, y ese color ordena toda la interfaz. Rechaza el panel gris con una retícula visible y un solo rojo que significa acción, error y rechazo a la vez.

OWN-WORLD: Hormigón claro (#E9EBEC) y hojas blancas; tinta casi negra (#101418). La acción principal es tinta, no rojo. El rojo queda para error, rechazo y destructivo; verde y ámbar para permitido y aviso. Los sectores toman un color de una paleta fija de seis (cobalto, naranja quemado, turquesa, magenta, pizarra, óxido) que nunca coincide con los de estado. Barlow y Barlow Semi Condensed, esquinas de 4 px, placas cuadradas de 6 px, sin sombras ni degradados. Oscuro: grafito con las mismas placas.

STORY: El operario reconoce el sector por su placa antes de leer, cobra con el total en una placa negra y valida en la puerta viendo la placa del sector del asistente a pantalla completa.

FIRST VIEWPORT: Venta: riel lateral claro de 232 px con la marca en bloque negro y los grupos Operar, Consultar y Administrar. Centro: tarifas como filas con su placa de sector de 56 px, nombre, precio y cupo, y el control de cantidad a la derecha. Derecha, siempre visible: placa negra con el total en cifra enorme, medio de pago, recibido, vuelto y Cobrar a ancho completo. Puerta: estado y puerta arriba; el resultado ocupa el centro con la placa del sector grande; acciones de 56 px abajo. Firma: la placa de sector.

FORM: Candidata 1 de 7 de mi lista, señalética de estadio, elegida por el usuario como IMPECCABLE'S PICK. seed: seed:5f468eefaf3e3166

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
