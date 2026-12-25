import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isSellerEntryEligible, isSupplierEntryEligible, isSupplierOffsetEntry, supplierCutGrossCop } from "../../functions/src/seller-ledger";
import { settlementTotals } from "../../functions/src/settlement-math";

// El caso de produccion: ADMA COMPANY con +$48.000 de "cruce de fletes" (sin pedido, ya cortado con la
// tienda ADMA COMERCIAL el 5-ago-2026) que el corte de proveedor nunca restaba.
const cruce = {
  id: "we-cruce-fletes-seller-1783783071241-1785966764476",
  ownerType: "seller",
  ownerId: "seller-adma-comercial",
  type: "product_cost",
  amountCop: 48000,
  orderId: "",
  supplierId: "sup-adma-company",
  settlementId: "stl-tienda-5-ago",
  supplierSettlementId: ""
};
const cost = (id: string, orderId: string, amountCop: number, extra: Record<string, unknown> = {}) => ({
  id, ownerType: "seller", ownerId: "s1", type: "product_cost", amountCop, orderId, supplierId: "sup-adma-company", settlementId: "", supplierSettlementId: "", ...extra
});
const orders = new Map<string, Record<string, unknown>>([
  ["o-cobrado", { paymentMethod: "cod", status: "delivered" }],
  ["o-en-calle", { paymentMethod: "cod", status: "delivered" }]
]);
const codReceived = new Set(["o-cobrado"]);

describe("corte de proveedor: cruces ya cortados con la tienda", () => {
  it("el cruce entra en el corte de proveedor y no en la regla de tienda", () => {
    expect(isSupplierOffsetEntry(cruce)).toBe(true);
    expect(isSupplierEntryEligible(cruce, orders, codReceived)).toBe(true);
    expect(isSellerEntryEligible(cruce, orders, codReceived)).toBe(false);
  });

  it("un cruce que la tienda aun no ha cortado no se resta", () => {
    expect(isSupplierEntryEligible({ ...cruce, settlementId: "" }, orders, codReceived)).toBe(false);
  });

  it("un cruce ya cortado con el proveedor no se resta dos veces", () => {
    expect(isSupplierEntryEligible({ ...cruce, supplierSettlementId: "stl-prov-1" }, orders, codReceived)).toBe(false);
  });

  it("los costos de pedidos cuyo efectivo no se ha recibido siguen fuera", () => {
    expect(isSupplierEntryEligible(cost("c1", "o-cobrado", -10000), orders, codReceived)).toBe(true);
    expect(isSupplierEntryEligible(cost("c2", "o-en-calle", -10000), orders, codReceived)).toBe(false);
    // Un costo sin pedido y sin corte de tienda tampoco entra.
    expect(isSupplierEntryEligible(cost("c3", "", -10000), orders, codReceived)).toBe(false);
  });

  it("ADMA COMPANY: $531.000 de costos menos el cruce = $483.000, lo mismo que la pantalla", () => {
    const entries = [cost("c1", "o-cobrado", -531000), cruce];
    const eligible = entries.filter((entry) => isSupplierEntryEligible(entry, orders, codReceived));
    expect(eligible).toHaveLength(2);
    expect(supplierCutGrossCop(eligible)).toBe(483000);
    const totals = settlementTotals("supplier", eligible as never, true);
    expect(totals.productCostCop).toBe(483000);
    expect(totals.netCop).toBe(483000);
    // La formula de la pantalla (buildSupplierLiquidationRows): max(0, -suma).
    expect(Math.max(0, -entries.reduce((sum, entry) => sum + entry.amountCop, 0))).toBe(483000);
  });

  it("si los cruces superan lo habilitado, el neto es negativo (el corte se rechaza)", () => {
    const eligible = [cost("c1", "o-cobrado", -20000), cruce];
    expect(supplierCutGrossCop(eligible)).toBe(-28000);
    // settlementTotals lo recorta a 0: por eso el rechazo se decide con supplierCutGrossCop.
    expect(settlementTotals("supplier", eligible as never, true).netCop).toBe(0);
    expect(supplierCutGrossCop([cruce])).toBe(-48000);
  });

  it("abono parcial y despues corte: el cruce se descuenta una sola vez", () => {
    // recordSupplierAbono: el pendiente ya resta los positivos y solo marca negativos.
    const costs = [cost("c1", "o-cobrado", -483000), cost("c2", "o-cobrado", -48000)];
    const pendingCop = Math.max(0, -[...costs, cruce].reduce((sum, entry) => sum + entry.amountCop, 0));
    expect(pendingCop).toBe(483000);
    // Un abono por todo el pendiente cubre c1 (483.000); quedan c2 y el cruce, que se anulan.
    const left = [{ ...costs[1] }, cruce];
    expect(supplierCutGrossCop(left.filter((entry) => isSupplierEntryEligible(entry, orders, codReceived)))).toBe(0);
    // Total girado: 483.000 = 531.000 - 48.000.
  });
});

describe("guarda de fuente: createSettlement usa la regla de proveedor", () => {
  const orders = readFileSync("functions/src/orders.ts", "utf8");
  const create = orders.slice(orders.indexOf("export const createSettlement"), orders.indexOf("export const updateSettlementStatus"));
  it("filtra con isSupplierEntryEligible solo para proveedor", () => {
    expect(create).toMatch(/input\.kind === "supplier" \? isSupplierEntryEligible : isSellerEntryEligible/);
  });
  it("rechaza el neto negativo dentro de la transaccion, con los asientos releidos", () => {
    const tx = create.slice(create.indexOf("runTransaction"));
    expect(tx).toMatch(/input\.kind === "supplier" && supplierCutGrossCop\(entries\) < 0/);
    expect(tx.indexOf("supplierCutGrossCop(entries) < 0")).toBeLessThan(tx.indexOf("transaction.set(settlementRef"));
  });
});
