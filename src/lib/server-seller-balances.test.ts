import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { computeSellerBalance, buildSellerBalanceInput, type SellerBalance } from "../../functions/src/seller-balance";
import { selectionStillOpen, sellerIdsWithOpenEntries, serverBalancesRefreshKey, serverBalancesStatus, type ServerSellerBalanceState } from "./server-seller-balances";
import type { WalletEntry } from "./types";

const entry = (id: string, fields: Partial<WalletEntry> = {}): WalletEntry =>
  ({ id, ownerType: "seller", ownerId: "s1", type: "cod_revenue", amountCop: 100, settlementId: "", createdAt: "2026-12-01T00:00:00.000Z", description: "", ...fields }) as WalletEntry;

const balanceWith = (entryIds: string[]): SellerBalance =>
  ({
    totalUnsettledCop: 0,
    payableCop: 0,
    codPendingCop: 0,
    codPendingOrderCount: 0,
    retentionTheoreticalCop: 0,
    streetOrderCount: 0,
    availableCop: 0,
    heldCop: 0,
    heldOrderCount: 0,
    unreadableEntryIds: [],
    selection: { entryIds, totalCop: 0, includedOrderIds: [], heldOrderIds: [] }
  });

describe("sellerIdsWithOpenEntries", () => {
  it("solo tiendas con asientos liquidables sin cortar, sin repetir y ordenadas", () => {
    const wallet = [
      entry("a", { ownerId: "s2" }),
      entry("b", { ownerId: "s1" }),
      entry("c", { ownerId: "s1" }),
      entry("d", { ownerId: "s3", settlementId: "stl-1" }),
      entry("e", { ownerId: "d1", ownerType: "driver", type: "driver_earning" }),
      entry("f", { ownerId: "s4", type: "inventory_adjustment" as WalletEntry["type"] })
    ];
    expect(sellerIdsWithOpenEntries(wallet)).toEqual(["s1", "s2"]);
  });
});

describe("serverBalancesRefreshKey", () => {
  it("no cambia con una entrega nueva (cada entrega escribiria tres asientos y una consulta grande)", () => {
    const before = [entry("a")];
    const after = [...before, entry("b"), entry("c", { type: "delivery_fee", amountCop: -10 })];
    expect(serverBalancesRefreshKey("sig", after)).toBe(serverBalancesRefreshKey("sig", before));
  });

  it("cambia con los cortes y con un abono nuevo, que bajan lo que se puede pagar", () => {
    const wallet = [entry("a")];
    expect(serverBalancesRefreshKey("sig-2", wallet)).not.toBe(serverBalancesRefreshKey("sig", wallet));
    const withAbono = [...wallet, entry("abono-1", { type: "seller_abono", amountCop: -50 })];
    expect(serverBalancesRefreshKey("sig", withAbono)).not.toBe(serverBalancesRefreshKey("sig", wallet));
  });
});

describe("serverBalancesStatus", () => {
  const ready: ServerSellerBalanceState = { status: "ready", balance: balanceWith([]), computedAt: "x" };
  it("espera a que contesten todas", () => {
    expect(serverBalancesStatus(["s1", "s2"], new Map([["s1", ready]]))).toBe("loading");
    expect(serverBalancesStatus(["s1"], new Map([["s1", { status: "loading" }]]))).toBe("loading");
  });
  it("lista cuando todas contestaron; fallida si alguna fallo", () => {
    expect(serverBalancesStatus(["s1"], new Map([["s1", ready]]))).toBe("ready");
    expect(serverBalancesStatus(["s1", "s2"], new Map<string, ServerSellerBalanceState>([["s1", ready], ["s2", { status: "failed", message: "x" }]]))).toBe("failed");
    expect(serverBalancesStatus([], new Map())).toBe("ready");
  });
});

describe("selectionStillOpen", () => {
  it("quita lo que se corto despues de la consulta y lo que el navegador no tiene abierto", () => {
    const live = [entry("a"), entry("b", { settlementId: "stl-9" })];
    expect(selectionStillOpen(balanceWith(["a", "b", "c"]), live)).toEqual(["a"]);
  });
});

describe("el caso de produccion del 2026-12-23", () => {
  it("con el pedido en memoria el servidor y el navegador coinciden; sin el, el navegador da $0 y el servidor no", () => {
    // Un pedido contraentrega ya entregado y con el efectivo recibido de la flota.
    const order = { id: "o1", sellerId: "s1", status: "delivered", paymentMethod: "cod", createdAt: "2026-11-25T00:00:00.000Z" };
    const settlements = [{ id: "stl-d", kind: "driver", status: "reconciled", orderIds: ["o1"] }];
    const wallet = [entry("we-o1-cod", { orderId: "o1", amountCop: 100000 }), entry("we-o1-fee", { orderId: "o1", type: "delivery_fee", amountCop: -12000 })];
    const input = (orders: Record<string, unknown>[]) =>
      buildSellerBalanceInput({ sellerId: "s1", wallet, orders, settlements, settings: {}, zones: [], now: "2026-12-23T12:00:00.000Z" });

    const server = computeSellerBalance(input([order]));
    expect(server.availableCop).toBe(88000);

    // Lo que veia el admin con el pedido fuera de memoria (tope de rescate agotado).
    const browser = computeSellerBalance(input([]));
    expect(browser.unreadableEntryIds).toHaveLength(2);
    expect(browser.availableCop).toBe(0);

    // La fila ahora se arma con la seleccion del servidor: los dos asientos del pedido.
    expect(selectionStillOpen(server, wallet)).toEqual(["we-o1-cod", "we-o1-fee"]);
  });
});

describe("guarda de fuente: 'Por pagar' toma el saldo de tienda del servidor", () => {
  const app = readFileSync("src/components/operations-app.tsx", "utf8");
  it("pide los saldos al servidor y no pinta 'Por pagar' hasta que contesten", () => {
    expect(app).toMatch(/useServerSellerBalances\(serverSellerIds, serverBalancesKey, loadSellerBalanceForAdmin\)/);
    expect(app).toMatch(/combineStatus\([^)]*serverBalancesState === "loading" \? "loading" : "ready"\)/);
  });
  it("con el servidor, la seleccion no se vuelve a filtrar con la compuerta local (que no ve los pedidos fuera de memoria)", () => {
    expect(app).toMatch(/serverSellerIds\s*\?\s*pendingEntries\.filter\(\(entry\) => entry\.ownerType === "seller" && selectedEntryIds\.has\(entry\.id\)\)/);
  });
});
