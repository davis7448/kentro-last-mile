/**
 * El lider logistico confirma los pedidos de DANDA (2026-12-02).
 *
 * 1) `message-confirmation.ts`: en una tienda con modo `mark`, el bot ya no libera el pedido, solo deja la
 *    marca "cliente confirmo por mensaje". El pedido sigue `imported`, asi que no se puede imprimir rotulo.
 * 2) `order-seller-actions.ts`: el lider con `confirmsSellerIds` actua como la tienda, pero solo en esas
 *    tiendas y solo sobre lo que aun no tiene lider.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { planMessageConfirmation, resolveConfirmMode } from "../../functions/src/message-confirmation";
import { planCancel, planConfirm, planDeliveryCorrection } from "../../functions/src/order-seller-actions";
import { canPrintAdminLabel, canPrintSellerLabel } from "./order-labels";
import type { Order } from "./types";

const NOW = "2026-12-02T15:00:00.000Z";
const DANDA = "seller-danda";
const OTHER = "seller-otra";

function order(overrides: Record<string, unknown> = {}) {
  return {
    id: "order-1",
    sellerId: DANDA,
    status: "imported",
    driverId: null,
    trackingCode: "KNT-000001",
    customerName: "Ana Perez",
    customerPhone: "+573001234567",
    addressRaw: "Calle 5 # 10-20",
    ...overrides
  };
}

const LEADER = { kind: "user", uid: "uid-lider", role: "driver", driverId: "driver-1", confirmsSellerIds: [DANDA] } as const;
const LEADER_WITHOUT_STORES = { ...LEADER, confirmsSellerIds: [] } as const;

describe("modo de confirmacion del bot", () => {
  it("solo `mark` es mark; ausente o desconocido sigue liberando como siempre", () => {
    expect(resolveConfirmMode("mark")).toBe("mark");
    expect(resolveConfirmMode("release")).toBe("release");
    expect(resolveConfirmMode(undefined)).toBe("release");
    expect(resolveConfirmMode("MARK")).toBe("release");
  });

  it("marca sin cambiar estado: el pedido sigue `imported` y sin rotulo", () => {
    const patch = planMessageConfirmation(order(), "uchat_pull", null, NOW);
    expect(patch).toEqual({ messageConfirmedAt: NOW, messageConfirmedVia: "uchat_pull", updatedAt: NOW });
    expect(patch).not.toHaveProperty("status");
    expect(patch).not.toHaveProperty("addressRisk");
    const marked = { ...order(), ...patch } as unknown as Order;
    expect(canPrintSellerLabel(marked, DANDA)).toBe(false);
    expect(canPrintAdminLabel(marked)).toBe(false);
  });

  it("no pisa direccion ni nombre: los del chat quedan aparte, y solo si difieren", () => {
    const patch = planMessageConfirmation(order(), "uchat_pull", { addressRaw: "Carrera 1 # 2-3, Cali", customerName: "Ana Perez" }, NOW);
    expect(patch).toMatchObject({ messageConfirmedAddress: "Carrera 1 # 2-3, Cali" });
    expect(patch).not.toHaveProperty("messageConfirmedName");
    expect(patch).not.toHaveProperty("addressRaw");
    expect(patch).not.toHaveProperty("customerName");
  });

  it("idempotente y solo en `imported`", () => {
    expect(planMessageConfirmation(order({ messageConfirmedAt: "2026-12-01T00:00:00.000Z" }), "uchat_pull", null, NOW)).toBeNull();
    expect(planMessageConfirmation(order({ status: "ready_to_assign" }), "uchat_pull", null, NOW)).toBeNull();
    expect(planMessageConfirmation(order({ status: "cancelled" }), "uchat", null, NOW)).toBeNull();
  });

  it("el pull y el webhook respetan el modo (guarda de fuente)", () => {
    const pull = readFileSync("functions/src/uchat-pull.ts", "utf8");
    expect(pull).toMatch(/secret\.mode === "mark"\s*\?\s*await markOrderConfirmedByMessage/);
    const webhook = readFileSync("functions/src/uchat-webhook.ts", "utf8");
    const markAt = webhook.indexOf('resolveConfirmMode(config.uchatConfirmMode) === "mark"');
    const releaseAt = webhook.indexOf('status: "ready_to_assign", confirmedVia: "uchat"');
    expect(markAt).toBeGreaterThan(0);
    expect(markAt, "el modo mark se decide antes de liberar").toBeLessThan(releaseAt);
  });

  it("solo el admin cambia el modo", () => {
    const pull = readFileSync("functions/src/uchat-pull.ts", "utf8");
    expect(pull).toMatch(/role !== "admin" && input\.confirmMode !== undefined/);
  });
});

describe("el lider logistico como actor de confirmacion", () => {
  it("confirma un pedido de su tienda", () => {
    const plan = planConfirm({ policy: "panel", actor: LEADER, order: order({ messageConfirmedAt: NOW }), input: {}, now: NOW });
    expect(plan).toMatchObject({ outcome: "applied", patch: { status: "ready_to_assign", confirmedVia: "manual" } });
    expect((plan as { audit: { summary: string; actorRole: string } }).audit).toMatchObject({ actorRole: "driver" });
    expect((plan as { audit: { summary: string } }).audit.summary).toContain("lider logistico");
  });

  it("no toca pedidos de otra tienda ni, sin tiendas asignadas, ninguno", () => {
    expect(planConfirm({ policy: "panel", actor: LEADER, order: order({ sellerId: OTHER }), input: {}, now: NOW })).toMatchObject({ code: "panel_precondition", httpsCode: "permission-denied" });
    expect(planConfirm({ policy: "panel", actor: LEADER_WITHOUT_STORES, order: order(), input: {}, now: NOW })).toMatchObject({ code: "panel_precondition", httpsCode: "permission-denied" });
    expect(planDeliveryCorrection({ policy: "panel", actor: LEADER, order: order({ sellerId: OTHER }), input: { customerName: "X", city: null }, now: NOW })).toMatchObject({ httpsCode: "permission-denied" });
    expect(planCancel({ policy: "panel", actor: LEADER, order: order({ sellerId: OTHER }), input: {}, now: NOW })).toMatchObject({ httpsCode: "permission-denied" });
  });

  it("edita antes de confirmar", () => {
    const plan = planDeliveryCorrection({ policy: "panel", actor: LEADER, order: order(), input: { addressRaw: "Calle 9 # 9-9", city: null }, now: NOW });
    expect(plan).toMatchObject({ outcome: "applied", patch: { addressRaw: "Calle 9 # 9-9" } });
  });

  it("anula lo que aun esta en su bandeja, pero no lo que ya tiene lider", () => {
    expect(planCancel({ policy: "panel", actor: LEADER, order: order(), input: { reason: "Cliente no quiere" }, now: NOW })).toMatchObject({ outcome: "applied", patch: { status: "cancelled" } });
    expect(planCancel({ policy: "panel", actor: LEADER, order: order({ status: "ready_to_assign" }), input: {}, now: NOW })).toMatchObject({ outcome: "applied" });
    expect(planCancel({ policy: "panel", actor: LEADER, order: order({ status: "assigned", driverId: "driver-2" }), input: {}, now: NOW })).toMatchObject({ code: "panel_precondition", httpsCode: "failed-precondition" });
    expect(planCancel({ policy: "panel", actor: LEADER, order: order({ status: "picked_up", driverId: "driver-1" }), input: {}, now: NOW })).toMatchObject({ code: "panel_precondition" });
  });

  it("las tiendas del lider salen del documento del lider, no del cliente (guarda de fuente)", () => {
    const orders = readFileSync("functions/src/orders.ts", "utf8");
    expect(orders).toMatch(/collection\("drivers"\)\.doc\(driverId\)\.get\(\)/);
    expect(orders).toMatch(/const confirmsSellerIds = await loadDriverConfirmSellerIds\(driverId\)/);
    const rules = readFileSync("firestore.rules", "utf8");
    expect(rules, "solo el admin escribe en drivers").toMatch(/match \/drivers\/\{driverId\} \{\s*allow read: if isAdmin\(\) \|\| isDriver\(driverId\);\s*allow write: if isAdmin\(\);/);
  });
});

describe("bandeja del lider (src/lib/confirmation-queue.ts)", async () => {
  const { buildConfirmationQueue, confirmationSectionOf, matchesConfirmationSearch } = await import("./confirmation-queue");
  const base = order() as unknown as Order;
  const at = (createdAt: string, extra: Record<string, unknown> = {}) => ({ ...base, id: createdAt, createdAt, ...extra }) as Order;

  it("reparte por estado y marca; lo demas no entra", () => {
    expect(confirmationSectionOf({ status: "imported", messageConfirmedAt: NOW })).toBe("message");
    expect(confirmationSectionOf({ status: "imported" })).toBe("pending");
    expect(confirmationSectionOf({ status: "address_risk" })).toBe("address");
    expect(confirmationSectionOf({ status: "ready_to_assign" })).toBe("released");
    expect(confirmationSectionOf({ status: "assigned" })).toBeNull();
    expect(confirmationSectionOf({ status: "picked_up" })).toBeNull();
  });

  it("el mas reciente primero en cada seccion", () => {
    const queue = buildConfirmationQueue([
      at("2026-12-01T10:00:00.000Z"),
      at("2026-12-02T10:00:00.000Z"),
      at("2026-11-30T10:00:00.000Z", { messageConfirmedAt: NOW }),
      at("2026-11-29T10:00:00.000Z", { status: "assigned" })
    ]);
    expect(queue.pending.map((item) => item.id)).toEqual(["2026-12-02T10:00:00.000Z", "2026-12-01T10:00:00.000Z"]);
    expect(queue.message).toHaveLength(1);
    expect(queue.released).toHaveLength(0);
  });

  it("ordena por la hora real aunque las fechas traigan zonas distintas", () => {
    // 20:55 en Bogota = 01:55Z del dia siguiente: es POSTERIOR a las 00:10Z, aunque como texto vaya antes.
    const queue = buildConfirmationQueue([at("2026-11-30T00:10:00.000Z"), at("2026-11-29T20:55:04-05:00"), at("sin-fecha")]);
    expect(queue.pending.map((item) => item.id)).toEqual(["2026-11-29T20:55:04-05:00", "2026-11-30T00:10:00.000Z", "sin-fecha"]);
  });

  it("busca por codigo, nombre sin acentos y telefono con o sin separadores", () => {
    const item = at("x", { customerName: "José Pérez", customerPhone: "+57 300 123 4567", trackingCode: "KNT-004242" });
    expect(matchesConfirmationSearch(item, "jose")).toBe(true);
    expect(matchesConfirmationSearch(item, "knt-0042")).toBe(true);
    expect(matchesConfirmationSearch(item, "3001234567")).toBe(true);
    expect(matchesConfirmationSearch(item, "maria")).toBe(false);
  });
});
