/**
 * Spec 041: comprueba las reglas de `settings` y `zones` en el EMULADOR local. No toca produccion.
 * Uso: firebase emulators:exec --only firestore --project demo-kentro "node scripts/verify-041-rules.mjs"
 */
import { initializeApp } from "firebase/app";
import { connectFirestoreEmulator, doc, getDoc, getFirestore, serverTimestamp, setDoc, setLogLevel, writeBatch } from "firebase/firestore";

const target = process.env.FIRESTORE_EMULATOR_HOST;
if (!target) throw new Error("Falta el emulador: este guion no corre contra produccion.");
const [host, port] = target.split(":");
setLogLevel("silent");
const session = (name, token) => {
  const db = getFirestore(initializeApp({ projectId: "demo-kentro", apiKey: "demo" }, name));
  connectFirestoreEmulator(db, host, Number(port), { mockUserToken: token });
  return db;
};
const admin = session("admin", { sub: "admin-1", role: "admin" });
const seller = session("seller", { sub: "seller-1", role: "seller", sellerId: "seller-1", profileId: "seller-1" });
const seed = async (path, data) => {
  const url = `http://${target}/v1/projects/demo-kentro/databases/(default)/documents/${path}`;
  const fields = Object.fromEntries(Object.entries(data).map(([key, value]) => [key, typeof value === "number" ? { integerValue: value } : { stringValue: value }]));
  const response = await fetch(url, { method: "PATCH", headers: { Authorization: "Bearer owner" }, body: JSON.stringify({ fields }) });
  if (!response.ok) throw new Error(await response.text());
};
await seed("settings/global", { driverDeliveredPayCop: 8000 });
await seed("zones/zone-south", { id: "zone-south", name: "Sur", driverDeliveredPayCop: 8000 });

let failures = 0;
const check = async (label, allowed, action) => {
  const result = await action().then(() => true, (error) => (error.code === "permission-denied" ? false : Promise.reject(error)));
  if (result !== allowed) failures += 1;
  console.log(`${result === allowed ? "OK   " : "FALLA"} ${label}: ${result ? "permitido" : "rechazado"}`);
};
const zone = (db) => doc(db, "zones/zone-south");
const stamp = () => ({ savedBy: "admin-1", savedAt: serverTimestamp() });

await check("copia vieja guarda las tarifas de fabrica en ajustes", false, () => setDoc(doc(admin, "settings/global"), { driverDeliveredPayCop: 9000, updatedAt: serverTimestamp() }, { merge: true }));
await check("copia vieja guarda la zona entera, sin sello", false, () => setDoc(zone(admin), { id: "zone-south", name: "Sur", driverDeliveredPayCop: 9000 }, { merge: true }));
await check("copia vieja: el lote con ajustes y ciudad cae entero", false, () => {
  const batch = writeBatch(admin);
  batch.set(doc(admin, "settings/global"), { driverDeliveredPayCop: 9000 }, { merge: true });
  batch.set(doc(admin, "cities/city-cali"), { id: "city-cali" }, { merge: true });
  return batch.commit();
});
await check("version nueva cambia el nombre de la zona", true, () => setDoc(zone(admin), { id: "zone-south", name: "Sur nuevo", ...stamp() }, { merge: true }));
await check("copia vieja tras un guardado bueno del mismo admin", false, () => setDoc(zone(admin), { name: "Sur", driverDeliveredPayCop: 9000 }, { merge: true }));
await check("version nueva crea una zona", true, () => setDoc(doc(admin, "zones/zone-nueva"), { id: "zone-nueva", name: "Nueva", ...stamp() }));
await check("admin firma con el nombre de otro", false, () => setDoc(zone(admin), { name: "X", savedBy: "otro", savedAt: serverTimestamp() }, { merge: true }));
await check("una tienda cambia una zona", false, () => setDoc(zone(seller), { name: "X", savedBy: "seller-1", savedAt: serverTimestamp() }, { merge: true }));
await check("el admin lee los ajustes", true, () => getDoc(doc(admin, "settings/global")));
await check("una tienda lee los ajustes", true, () => getDoc(doc(seller, "settings/global")));
const [settings, south] = [(await getDoc(doc(admin, "settings/global"))).data(), (await getDoc(zone(admin))).data()];
const kept = settings.driverDeliveredPayCop === 8000 && south.driverDeliveredPayCop === 8000 && south.name === "Sur nuevo";
console.log(`${kept ? "OK   " : "FALLA"} al final siguen en 8.000 los ajustes y la zona`);
process.exit(failures === 0 && kept ? 0 : 1);
