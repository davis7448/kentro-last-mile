import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { productFormError } from "./product-catalog";

const base = { sellerId: "seller-1", supplierId: "sup-adma-company", productName: "Cepillo giratorio", supplierIds: ["sup-danda", "sup-adma-company"] };

describe("productFormError: el producto nuevo exige elegir proveedor", () => {
  it("sin proveedor no deja guardar", () => {
    expect(productFormError({ ...base, supplierId: "" })).toMatch(/Elige el proveedor/);
  });
  it("un proveedor que ya no existe tampoco vale", () => {
    expect(productFormError({ ...base, supplierId: "sup-borrado" })).toMatch(/ya no existe/);
  });
  it("con tienda, proveedor existente y nombre, se puede guardar", () => {
    expect(productFormError(base)).toBeNull();
  });
  it("sigue pidiendo tienda y nombre", () => {
    expect(productFormError({ ...base, sellerId: "" })).toMatch(/tienda/);
    expect(productFormError({ ...base, productName: "  " })).toMatch(/nombre/);
  });
});

describe("guarda de fuente: el formulario de producto no trae proveedor marcado", () => {
  const app = readFileSync("src/components/operations-app.tsx", "utf8");
  const start = app.indexOf("function SupplierProductAdminPanel(");
  const panel = app.slice(start, app.indexOf("\nfunction ", start + 10));

  it("arranca vacio y no se rellena solo con el primer proveedor (DANDA, el id mas bajo)", () => {
    expect(panel).toMatch(/const \[supplierId, setSupplierId\] = useState\(""\)/);
    expect(panel.includes("suppliers[0]")).toBe(false);
  });
  it("cada producto nuevo vuelve a empezar sin proveedor (crear otro y 'Asociar')", () => {
    const reset = panel.slice(panel.indexOf("const resetProduct"), panel.indexOf("const loadProduct"));
    expect(reset).toMatch(/setSupplierId\(""\)/);
    const associate = panel.slice(panel.indexOf("setSellerId(row.sellerId)"), panel.indexOf("Asociar"));
    expect(associate).toMatch(/setSupplierId\(""\)/);
  });
  it("guardar pasa por productFormError antes de escribir", () => {
    const save = panel.slice(panel.indexOf("const saveProduct"));
    expect(save.indexOf("productFormError(")).toBeGreaterThan(-1);
    expect(save.indexOf("productFormError(")).toBeLessThan(save.indexOf("saveFirestoreProductCatalogItem("));
  });
  it("la lista de proveedores tiene la opcion vacia", () => {
    expect(panel).toMatch(/<option value="">Proveedor<\/option>/);
  });
});
