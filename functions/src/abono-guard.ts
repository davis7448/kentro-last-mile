/**
 * Freno de abonos repetidos a una tienda.
 *
 * El 2026-12-07 un doble clic registro dos abonos de $2.400.000 a DANDA con 58 ms de
 * diferencia y la tienda quedo en negativo. El tope por saldo de `recordSellerAbono` no
 * los freno: las dos llamadas leyeron el saldo antes de que cualquiera escribiera.
 *
 * Por eso el freno vive en un documento por tienda (`sellerAbonoGuards/{sellerId}`) que se
 * lee y escribe DENTRO de la misma transaccion que crea el abono: dos llamadas simultaneas
 * se serializan sobre ese documento y la segunda ve la huella de la primera.
 *
 * La huella:
 * - con `requestId` (el cliente lo genera UNA vez por cada vez que abre el formulario) es
 *   solo ese id. Un doble clic o un reintento tras un error de red reusan el id; un abono
 *   nuevo, aunque sea por el mismo valor, trae otro.
 * - sin `requestId` (pestanas abiertas con una version vieja de la app) es valor + 4x1000
 *   + nota. Dos abonos identicos en menos de la ventana se tratan como uno.
 *
 * Puro: sin firebase-admin, para poder probarlo.
 */

export const ABONO_DUPLICATE_WINDOW_MS = 2 * 60 * 1000;

export interface AbonoGuard {
  fingerprint: string;
  entryId: string;
  gmfEntryId: string | null;
  at: string;
}

export function abonoFingerprint(input: { amountCop: number; note?: string; chargeGmf: boolean; requestId?: string }): string {
  const requestId = input.requestId?.trim();
  if (requestId) return `req:${requestId}`;
  return `amt:${Math.round(Number(input.amountCop))}|gmf:${input.chargeGmf ? 1 : 0}|note:${input.note?.trim() ?? ""}`;
}

/** El abono ya registrado del que esta llamada es una repeticion, o null si es uno nuevo. */
export function findDuplicateAbono(guard: AbonoGuard | undefined | null, fingerprint: string, nowMs: number): AbonoGuard | null {
  if (!guard || guard.fingerprint !== fingerprint || !guard.entryId) return null;
  const atMs = Date.parse(guard.at);
  if (!Number.isFinite(atMs)) return null;
  const ageMs = nowMs - atMs;
  return ageMs >= 0 && ageMs <= ABONO_DUPLICATE_WINDOW_MS ? guard : null;
}
