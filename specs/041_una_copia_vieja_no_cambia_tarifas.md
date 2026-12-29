# Spec 041 — Una copia vieja de la app no cambia tarifas

- **Estado:** aprobada
- **Aprobada por:** el responsable, 2026-12-29 («apruebo la spec 041 y quiero que unas la solicitud 30 a main»).
- **Publicada:** 2026-12-29, hora de Colombia: hosting a las 4:11 y reglas de Firestore a las 4:12.

## 1. Contexto

El 2026-11-11 a las 02:08 (Colombia) `settings/global` volvio a las tarifas de fabrica: el pago al
domiciliario paso de 8.000 a 9.000. La spec 028, que evita ese guardado, estaba publicada desde el
2026-11-10 a las 13:37. Quien escribio fue, por tanto, un cliente con codigo anterior: una copia de la app
que seguia abierta, o un servidor local con una rama vieja. No se puede saber cual: no quedo autor.

Efecto medido: 312 pagos a 9.000 desde entonces. La tarifa y lo que seguia abierto se corrigieron el 2026-12-28.

Ademas, en la version publicada, `zones` y `sellers` se leen una vez al entrar y al editar una ficha se
guarda entera. Dos administradores con la app abierta pueden devolverse tarifas o la comunidad de una tienda.

## 2. Requisitos

- **RF_01:** Ningun navegador MUST poder escribir en `settings/*`. Solo el Admin SDK. La app no tiene editor de
  esos ajustes, asi que no se pierde ninguna funcion.
- **RF_02:** Al guardar una zona, tienda u otra ficha del autoguardado, el sistema MUST escribir solo los campos
  que cambiaron en esa pantalla. Las fichas nuevas van enteras.
- **RF_03:** Cada guardado de zona MUST llevar `savedBy` (la cuenta) y `savedAt` (hora del servidor), y las reglas
  MUST rechazar el que no los traiga.

## 3. Fuera de alcance

- Historial de cambios de tarifa en `auditEvents`. `savedBy`/`savedAt` dicen quien guardo la zona por ultima vez,
  no los valores anteriores. Un historial pide una funcion nueva en el servidor.
- Las fichas de tienda escritas por una copia vieja: siguen protegidas solo por recargar.
- Los valores de las tarifas y los pagos ya hechos.

## 4. Pruebas

- `src/lib/autosave-plan.test.ts`: dos pestanas, punto de recogida, ficha sin cambios.
- `src/lib/spec-041-guards.test.ts`: reglas y sello.
- `scripts/verify-041-rules.mjs`: reglas en el emulador. Con las reglas publicadas falla; con las nuevas pasa.

## 5. Publicacion

1. Hosting (la version nueva ya manda el sello; con las reglas viejas funciona igual).
2. Recargar la app en los equipos de administracion.
3. Reglas de Firestore.

Si se publican las reglas antes que el hosting, editar una zona falla con aviso hasta publicarlo.
Marcha atras: volver a publicar las reglas y el hosting anteriores. No hay datos que deshacer.
