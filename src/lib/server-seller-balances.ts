/**
 * Saldo de tienda en "Liquidaciones > Por pagar", calculado en el SERVIDOR.
 *
 * Por que: el admin calculaba el saldo de cada tienda con los pedidos que tenia en memoria. Los pedidos
 * cerrados se descargan solo de los ultimos dias; los anteriores con plata sin cortar se rescatan por id con
 * un tope de 800 por carga (`MAX_PINNED_ORDERS`). Cuando hacen falta mas (el 2026-12-23 hacian falta unos
 * 1.195, porque DANDA llevaba tres semanas sin corte), a la tienda le queda algun asiento "sin pedido
 * legible" y su fila sale en $0, aunque el servidor le calcula $15 millones disponibles. El tope no se puede
 * quitar sin mas: es lo que evita que el navegador baje miles de pedidos.
 *
 * El servidor ya tiene la regla unica (`computeSellerBalance`, spec 018) y la sirve por tienda con
 * `getSellerBalance`, que acepta al admin. Este modulo es la parte pura de usarla: a que tiendas preguntar,
 * cuando volver a preguntar y como queda la fila. Sin React ni Firestore, para poder probarlo.
 */
import type { SellerBalance } from "../../functions/src/seller-balance";
import { SELLER_LIQUIDATION_TYPES } from "../../functions/src/seller-ledger";
import type { WalletEntry } from "./types";

export type ServerSellerBalanceState =
  | { status: "loading" }
  | { status: "ready"; balance: SellerBalance; computedAt: string }
  | { status: "failed"; message: string };

const isOpenSellerEntry = (entry: WalletEntry) =>
  entry.ownerType === "seller" && !entry.settlementId && SELLER_LIQUIDATION_TYPES.has(String(entry.type));

/** Tiendas con algun asiento liquidable sin cortar: las unicas que pueden tener fila. Ordenadas, para una clave estable. */
export function sellerIdsWithOpenEntries(wallet: readonly WalletEntry[]): string[] {
  return [...new Set(wallet.filter(isOpenSellerEntry).map((entry) => String(entry.ownerId)))].sort();
}

/**
 * Cuando volver a pedir los saldos. NO en cada asiento nuevo: cada entrega escribe tres, y cada consulta de
 * DANDA lee sus ~3.600 asientos abiertos. Si cuando cambia algo que puede BAJAR lo que se paga o lo que ya
 * esta habilitado:
 *  - los cortes (`settlementSignature`): pagar uno se lleva asientos; marcar recibido el efectivo de un
 *    domiciliario habilita pedidos contra entrega;
 *  - los abonos y el 4x1000 abiertos: un abono nuevo descuenta del siguiente pago, y un saldo viejo sin el
 *    pagaria de mas.
 * Lo que solo SUBE el saldo (entregas nuevas) espera al boton "Actualizar" o a la siguiente apertura: pagar
 * un poco menos de lo disponible no es un error, el resto sale en el siguiente corte.
 */
export function serverBalancesRefreshKey(settlementSignature: string, wallet: readonly WalletEntry[]): string {
  const deductions = wallet
    .filter((entry) => isOpenSellerEntry(entry) && (entry.type === "seller_abono" || entry.type === "gmf_tax"))
    .map((entry) => entry.id)
    .sort()
    .join(",");
  return `${settlementSignature}#${deductions}`;
}

/** Estado conjunto: listo solo si todas las tiendas lo estan; si alguna fallo, fallido (las demas se pintan igual). */
export function serverBalancesStatus(sellerIds: readonly string[], states: ReadonlyMap<string, ServerSellerBalanceState>): "loading" | "ready" | "failed" {
  let failed = false;
  for (const sellerId of sellerIds) {
    const state = states.get(sellerId);
    if (!state || state.status === "loading") return "loading";
    if (state.status === "failed") failed = true;
  }
  return failed ? "failed" : "ready";
}

/**
 * El saldo del servidor, ajustado a lo que el navegador ve en vivo: de la seleccion del servidor se quitan los
 * asientos que ya no estan abiertos (un corte posterior a la consulta). El corte los volveria a rechazar de
 * todos modos; quitarlos aqui evita mostrar como "a pagar" algo ya pagado mientras llega la nueva consulta.
 */
export function selectionStillOpen(balance: SellerBalance, liveWallet: readonly WalletEntry[]): string[] {
  const open = new Set(liveWallet.filter((entry) => !entry.settlementId).map((entry) => entry.id));
  return balance.selection.entryIds.filter((entryId) => open.has(entryId));
}

/** Por que una tienda no tiene cifra, en palabras del admin. */
export function serverBalanceFailureMessage(message: string): string {
  return `No se pudo calcular el saldo en el servidor: ${message} No se paga hasta que se calcule.`;
}
