/**
 * "El cliente confirmo por mensaje": lo que hace la confirmacion automatica del bot (ChatBy/Chateapro/
 * LucidBot, por pull o por webhook) en una tienda con modo `mark`. PURO: decide el parche, no escribe.
 *
 * Por que existe: en DANDA la confirmacion la hace una persona (el lider logistico que la atiende), no el
 * bot. Que el cliente diga "si" por WhatsApp no basta para despachar: el pedido sigue en `imported`, NO
 * se puede imprimir su rotulo (ver `src/lib/order-labels.ts`) y no aparece en el pozo de los lideres.
 * Solo queda la marca, y el lider lo confirma desde su bandeja con `confirmImportedOrder`.
 *
 * Modo `release` (el de siempre, y el de toda tienda sin modo guardado): el bot confirma y libera
 * (`imported` → `ready_to_assign`).
 *
 * La direccion y el nombre que el cliente dio en el chat NO pisan los del pedido en modo `mark`: los
 * puede haber corregido ya el lider a mano. Se guardan aparte como sugerencia, y solo si difieren.
 */
import { stripUndefined } from "./wallet-entries";

export const UCHAT_CONFIRM_MODES = ["release", "mark"] as const;
export type UchatConfirmMode = (typeof UCHAT_CONFIRM_MODES)[number];

/** Cualquier valor que no sea exactamente `mark` es `release`: una tienda sin modo guardado sigue como hoy. */
export function resolveConfirmMode(value: unknown): UchatConfirmMode {
  return value === "mark" ? "mark" : "release";
}

export type MessageConfirmationVia = "uchat_pull" | "uchat";

/** Lo que el bot sabe del cliente (de `buildSyncPatch`), si sabe algo. */
export type ChatCustomerData = { addressRaw?: string; customerName?: string };

/**
 * Parche que deja la marca, o `null` si no hay nada que escribir: el pedido ya no esta en `imported`
 * (lo confirmo alguien o se anulo) o ya tiene la marca (el pull pasa cada 2 h por los mismos pedidos).
 */
export function planMessageConfirmation(
  order: Record<string, unknown>,
  via: MessageConfirmationVia,
  chat: ChatCustomerData | null,
  now: string
): Record<string, unknown> | null {
  if (order.status !== "imported") return null;
  if (typeof order.messageConfirmedAt === "string" && order.messageConfirmedAt) return null;
  const chatAddress = chat?.addressRaw?.trim();
  const chatName = chat?.customerName?.trim();
  return stripUndefined({
    messageConfirmedAt: now,
    messageConfirmedVia: via,
    messageConfirmedAddress: chatAddress && chatAddress !== String(order.addressRaw ?? "").trim() ? chatAddress : undefined,
    messageConfirmedName: chatName && chatName !== String(order.customerName ?? "").trim() ? chatName : undefined,
    updatedAt: now
  });
}
