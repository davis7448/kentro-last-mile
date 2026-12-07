import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ABONO_DUPLICATE_WINDOW_MS, abonoFingerprint, findDuplicateAbono, type AbonoGuard } from "../../functions/src/abono-guard";

const at = "2026-12-07T13:51:03.801Z";
const atMs = Date.parse(at);
const guardFor = (fingerprint: string): AbonoGuard => ({ fingerprint, entryId: "we-abono-x-1", gmfEntryId: "we-abono-x-1-gmf", at });

describe("freno de abonos repetidos", () => {
  it("el doble clic de DANDA (mismo formulario, 58 ms despues) devuelve el abono ya registrado", () => {
    const fp = abonoFingerprint({ amountCop: 2_400_000, chargeGmf: true, note: "nequi", requestId: "abc123def" });
    expect(findDuplicateAbono(guardFor(fp), fp, atMs + 58)?.entryId).toBe("we-abono-x-1");
  });

  it("un formulario nuevo por el mismo valor es otro abono", () => {
    const first = abonoFingerprint({ amountCop: 2_400_000, chargeGmf: true, requestId: "form-1xxxx" });
    const second = abonoFingerprint({ amountCop: 2_400_000, chargeGmf: true, requestId: "form-2xxxx" });
    expect(findDuplicateAbono(guardFor(first), second, atMs + 1_000)).toBeNull();
  });

  it("sin requestId (app vieja) frena el mismo valor, 4x1000 y nota", () => {
    const fp = abonoFingerprint({ amountCop: 2_400_000, chargeGmf: true, note: " nequi " });
    const same = abonoFingerprint({ amountCop: 2_400_000, chargeGmf: true, note: "nequi" });
    expect(findDuplicateAbono(guardFor(fp), same, atMs + 58)).not.toBeNull();
    expect(findDuplicateAbono(guardFor(fp), abonoFingerprint({ amountCop: 2_400_001, chargeGmf: true, note: "nequi" }), atMs + 58)).toBeNull();
    expect(findDuplicateAbono(guardFor(fp), abonoFingerprint({ amountCop: 2_400_000, chargeGmf: false, note: "nequi" }), atMs + 58)).toBeNull();
  });

  it("pasada la ventana, el mismo abono vuelve a ser posible", () => {
    const fp = abonoFingerprint({ amountCop: 100, chargeGmf: false });
    expect(findDuplicateAbono(guardFor(fp), fp, atMs + ABONO_DUPLICATE_WINDOW_MS)).not.toBeNull();
    expect(findDuplicateAbono(guardFor(fp), fp, atMs + ABONO_DUPLICATE_WINDOW_MS + 1)).toBeNull();
  });

  it("sin freno previo o con fecha invalida, no hay duplicado", () => {
    const fp = abonoFingerprint({ amountCop: 100, chargeGmf: false });
    expect(findDuplicateAbono(undefined, fp, atMs)).toBeNull();
    expect(findDuplicateAbono({ ...guardFor(fp), at: "no-es-fecha" }, fp, atMs)).toBeNull();
  });

  it("recordSellerAbono escribe el abono y el freno en la MISMA transaccion", () => {
    const source = readFileSync(resolve(__dirname, "../../functions/src/orders.ts"), "utf8");
    const body = source.slice(source.indexOf("export const recordSellerAbono"), source.indexOf("export async function loadDriverCashInputs"));
    expect(body).toContain("runTransaction");
    expect(body).toContain("sellerAbonoGuards");
    expect(body).toContain("findDuplicateAbono");
    expect(body).not.toContain("db.batch()");
  });
});
