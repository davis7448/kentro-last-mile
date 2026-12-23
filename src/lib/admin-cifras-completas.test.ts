import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildCodReceivedSet, isSellerEntryEligible } from "../../functions/src/seller-ledger";
import { mergeOrdersPreferringLive, missingSellerOrderIds } from "./wallet-supplement";
import type { WalletEntry } from "./types";

const entry = (id: string, fields: Partial<WalletEntry> = {}): WalletEntry =>
  ({ id, ownerType: "seller", ownerId: "s1", type: "cod_revenue", amountCop: 100, settlementId: "", createdAt: "2026-12-01T00:00:00.000Z", description: "", ...fields }) as WalletEntry;

describe("missingSellerOrderIds", () => {
  it("solo pedidos de asientos de tienda sin cortar que no estan en memoria, sin repetir y ordenados", () => {
    const wallet = [
      entry("a", { orderId: "o3" }),
      entry("b", { orderId: "o1", type: "product_cost", amountCop: -50 }),
      entry("c", { orderId: "o1" }),
      entry("d", { orderId: "o2" }),
      // Ya cortado con la tienda (aunque siga pendiente con el proveedor): no hace falta su pedido.
      entry("e", { orderId: "o4", type: "product_cost", settlementId: "stl-1" }),
      entry("f", { orderId: "o5", ownerType: "driver", type: "driver_earning" }),
      entry("g", { type: "seller_abono", amountCop: -10 })
    ];
    expect(missingSellerOrderIds(wallet, [{ id: "o2" }])).toEqual(["o1", "o3"]);
  });
});

describe("mergeOrdersPreferringLive", () => {
  it("el pedido del estado gana sobre el leido aparte; los demas se suman", () => {
    const live = [{ id: "o1", status: "in_route" }];
    const extra = [{ id: "o1", status: "imported" }, { id: "o2", status: "delivered" }];
    expect(mergeOrdersPreferringLive(live, extra)).toEqual([{ id: "o1", status: "in_route" }, { id: "o2", status: "delivered" }]);
    expect(mergeOrdersPreferringLive(live, [])).toBe(live);
  });
});

describe("el caso de produccion del 2026-12-23: proveedores y Bloqueado por COD", () => {
  // Un contra entrega entregado con el efectivo ya recibido (o1) y otro aun en manos del domiciliario (o2), los
  // dos fuera de la ventana de descarga y fuera del tope de rescate.
  const o1 = { id: "o1", sellerId: "s1", status: "delivered", paymentMethod: "cod" };
  const o2 = { id: "o2", sellerId: "s1", status: "delivered", paymentMethod: "cod" };
  const codReceived = buildCodReceivedSet([{ id: "stl-d", kind: "driver", status: "reconciled", orderIds: ["o1"] }]);
  const cost = entry("we-o1-product-cost", { orderId: "o1", type: "product_cost", amountCop: -30000, supplierId: "p1" });

  it("sin el pedido en memoria el costo de producto no se le pagaba al proveedor; con el pedido leido aparte si", () => {
    expect(isSellerEntryEligible(cost, new Map(), codReceived)).toBe(false);
    const pageOrders = mergeOrdersPreferringLive([] as { id: string }[], [o1, o2]);
    expect(isSellerEntryEligible(cost, new Map(pageOrders.map((order) => [order.id, order])), codReceived)).toBe(true);
  });

  it("el pedido con el efectivo sin llegar solo cuenta como bloqueado si su pedido esta: por eso se lee", () => {
    const wallet = [cost, entry("we-o2-cod", { orderId: "o2", amountCop: 80000 })];
    expect(missingSellerOrderIds(wallet, [])).toEqual(["o1", "o2"]);
    expect(missingSellerOrderIds(wallet, [o1, o2])).toEqual([]);
    expect(codReceived.has("o2")).toBe(false);
  });
});

describe("guarda de fuente: las cifras del admin no dependen del tope de rescate", () => {
  const app = readFileSync("src/components/operations-app.tsx", "utf8");
  const store = readFileSync("src/lib/firebase/state-store.ts", "utf8");

  it("Liquidaciones lee aparte los pedidos que faltan y no pinta hasta tenerlos", () => {
    expect(app).toMatch(/useOrdersByIds\(missingOrderIds, fetchOrdersByIdsStrict\)/);
    expect(app).toMatch(/combineStatus\([^)]*missingOrders\.status[^)]*\)/);
  });

  it("proveedores, auditorias y filas se arman con los pedidos completos de la pagina", () => {
    expect(app).toMatch(/const pageState = \{ \.\.\.state, orders: pageOrders \}/);
    expect(app).toMatch(/buildLiquidationOrderAudits\(pageState, openEntries\)/);
    expect(app).toMatch(/buildSupplierLiquidationRows\(pageState, supplierPendingEntries\)/);
    expect(app).toMatch(/new Map\(pageOrders\.map\(\(order\) => \[order\.id, order\]\)\)/);
  });

  it("la lectura de pedidos es estricta: un lote que falla no se traga", () => {
    const body = store.match(/export async function fetchOrdersByIdsStrict[\s\S]*?\n}\n/)?.[0] ?? "";
    expect(body).toContain("requireClient()");
    expect(body).not.toContain(".catch(");
  });

  it("Wallets vendedores toma del servidor el saldo de cada tienda con asientos abiertos", () => {
    expect(app).toMatch(/sellerIdsWithOpenEntries\(state\.wallet\)/);
    expect(app).toMatch(/const balanceState: SellerBalanceState = ownBalance \?\? adminBalanceState\(seller\.id\)/);
  });
});
