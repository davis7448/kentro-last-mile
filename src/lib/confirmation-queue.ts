import type { Order } from "./types";

/**
 * Bandeja "Confirmar" del lider logistico que atiende una tienda (hoy DANDA). Llegan TODOS los pedidos de
 * sus tiendas que aun no tienen lider (functions/src/confirmation-queue.ts) y aqui se reparten en las
 * secciones que ve. Puro, para probarlo sin pintar.
 *
 *  - `message`: el cliente dijo "si" al bot, falta que el lider lo confirme. Es lo primero que hay que hacer.
 *  - `pending`: nadie lo ha confirmado todavia, ni el cliente ni el lider.
 *  - `address`: direccion en revision. La resuelve el admin; el lider solo lo ve.
 *  - `released`: confirmado y en el pozo, sin lider. Ya no hay nada que confirmar: se ve para saber cuanto
 *    queda por salir.
 */
export type ConfirmationSection = "message" | "pending" | "address" | "released";

export const CONFIRMATION_SECTIONS: ReadonlyArray<{ key: ConfirmationSection; label: string; hint: string }> = [
  { key: "message", label: "Confirmo por mensaje", hint: "El cliente confirmo por WhatsApp. Revisa los datos y confirma para que se pueda imprimir el rotulo." },
  { key: "pending", label: "Sin confirmar", hint: "El cliente aun no confirma. Llamalo, corrige lo que haga falta y confirma o anula." },
  { key: "address", label: "Direccion en revision", hint: "La direccion la tiene que revisar el administrador antes de confirmar." },
  { key: "released", label: "Listos sin ruta", hint: "Ya estan confirmados y en el pozo de pedidos. Falta asignarlos a una ruta." }
];

export function confirmationSectionOf(order: Pick<Order, "status" | "messageConfirmedAt">): ConfirmationSection | null {
  if (order.status === "imported") return order.messageConfirmedAt ? "message" : "pending";
  if (order.status === "address_risk") return "address";
  if (order.status === "ready_to_assign") return "released";
  return null;
}

/** Sin acentos ni mayusculas, y el telefono sin separadores: lo que el lider teclea rara vez coincide letra a letra. */
function normalize(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

export function matchesConfirmationSearch(order: Order, search: string): boolean {
  const needle = normalize(search.trim());
  if (!needle) return true;
  const digits = needle.replace(/\D/g, "");
  const text = normalize([order.trackingCode, order.shopifyOrderId, order.customerName, order.addressRaw, order.productName].filter(Boolean).join(" "));
  if (text.includes(needle)) return true;
  return digits.length >= 4 && String(order.customerPhone ?? "").replace(/\D/g, "").includes(digits);
}

export type ConfirmationQueue = Record<ConfirmationSection, Order[]>;

/**
 * Reparte y ordena: el mas reciente primero, para que el lider vea arriba lo que acaba de entrar.
 *
 * Se compara la HORA, no el texto: `createdAt` llega con zonas distintas segun la via (Shopify manda
 * `-05:00`, lo demas `Z`), y como cadenas `2026-11-29T20:55:04-05:00` queda antes que `2026-11-30T00:10:00Z`
 * aunque sea despues. Se calcula una vez por pedido, no en cada comparacion (ver docs/rendimiento.md).
 */
export function buildConfirmationQueue(orders: Order[], search = ""): ConfirmationQueue {
  const queue: ConfirmationQueue = { message: [], pending: [], address: [], released: [] };
  for (const order of orders) {
    const section = confirmationSectionOf(order);
    if (!section || !matchesConfirmationSearch(order, search)) continue;
    queue[section].push(order);
  }
  const time = new Map<Order, number>();
  const timeOf = (order: Order): number => {
    let value = time.get(order);
    if (value === undefined) {
      value = Date.parse(order.createdAt);
      if (Number.isNaN(value)) value = Number.NEGATIVE_INFINITY; // sin fecha legible: al final
      time.set(order, value);
    }
    return value;
  };
  const newestFirst = (left: Order, right: Order) => timeOf(right) - timeOf(left) || 0;
  for (const key of Object.keys(queue) as ConfirmationSection[]) queue[key].sort(newestFirst);
  return queue;
}

/** El pedido que acaba de cambiar en el servidor, reflejado en la bandeja sin volver a pedirla entera. */
export function applyConfirmationResult(orders: Order[], updated: Order): Order[] {
  return orders.map((order) => (order.id === updated.id ? updated : order));
}
