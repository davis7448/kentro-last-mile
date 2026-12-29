/**
 * Spec 041: guardas de fuente. El paso real contra las reglas lo prueba `scripts/verify-041-rules.mjs` en el
 * emulador; aqui se vigila que nadie reabra la puerta ni quite el sello que las reglas exigen.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const rules = read("../../firestore.rules");
const store = read("./firebase/state-store.ts");
const app = read("../components/operations-app.tsx");
const block = (name: string) => {
  const start = rules.indexOf(`match /${name}/{`);
  expect(start).toBeGreaterThan(-1);
  return rules.slice(start, rules.indexOf("\n    }", start));
};

describe("spec 041 — guardas", () => {
  it("RF_01: ningun navegador escribe en settings", () => {
    const writes = block("settings").match(/allow (?:write|create|update|delete)[^;]*;/g);
    expect(writes).toEqual(["allow write: if false;"]);
  });

  it("RF_03: las reglas exigen quien y cuando en cada guardado de zona", () => {
    const zones = block("zones");
    expect(zones).toContain("request.resource.data.savedBy == request.auth.uid");
    expect(zones).toContain("request.resource.data.savedAt == request.time");
    expect(zones).not.toMatch(/allow write/);
  });

  it("RF_03: las dos vias que guardan zonas mandan el sello", () => {
    expect(store.match(/zoneStamp\(client\.auth\.currentUser\?\.uid\)/g)).toHaveLength(2);
  });

  it("RF_02: la pantalla entrega la zona anterior para guardar solo lo cambiado", () => {
    expect(app).toContain("saveFirestoreZone(zone, existing)");
    expect(app).toContain("saveFirestoreZone(nextZone, zone)");
  });
});
