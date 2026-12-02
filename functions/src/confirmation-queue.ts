import { getFirestore } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { loadDriverConfirmSellerIds } from "./orders";

/**
 * Estados de la bandeja de confirmacion: lo que aun no tiene lider ni se ha recogido. `imported` es lo que
 * hay que confirmar; `address_risk` espera al admin; `ready_to_assign` ya esta confirmado y en el pozo, y
 * se muestra para que el lider vea el total pendiente de salir, no para actuar sobre el.
 */
export const CONFIRMATION_QUEUE_STATUSES = ["imported", "address_risk", "ready_to_assign"] as const;

/** Tope por tienda: DANDA tenia ~380 pedidos en estos estados el 2026-12-02. */
const MAX_ORDERS_PER_SELLER = 1000;

/**
 * Bandeja del lider logistico que confirma pedidos de ciertas tiendas (`drivers/{id}.confirmsSellerIds`).
 * Va por servidor y no por las reglas de Firestore a proposito: el lider no puede leer pedidos de una
 * tienda que no tienen lider (regla 7 del CLAUDE.md: un id ajeno tumba el lote), y abrirle esa lectura en
 * las reglas le daria acceso a TODOS los `imported` de la tienda tambien fuera de esta pantalla.
 * Consulta por igualdad en `sellerId` y `driverId` + `in` en `status`: no pide indice compuesto
 * (comprobado contra produccion).
 */
export const getConfirmationQueue = onCall({ memory: "512MiB" }, async (request) => {
  if (!request.auth || request.auth.token.role !== "driver") {
    throw new HttpsError("permission-denied", "Only logistics leaders can read the confirmation queue.");
  }
  const driverId = typeof request.auth.token.driverId === "string" ? request.auth.token.driverId : "";
  const sellerIds = await loadDriverConfirmSellerIds(driverId);
  if (sellerIds.length === 0) return { sellers: [], orders: [] };

  const db = getFirestore();
  const [sellerSnaps, ordersBySeller] = await Promise.all([
    db.getAll(...sellerIds.map((sellerId) => db.collection("sellers").doc(sellerId))),
    Promise.all(sellerIds.map((sellerId) =>
      db.collection("orders")
        .where("sellerId", "==", sellerId)
        .where("driverId", "==", null)
        .where("status", "in", [...CONFIRMATION_QUEUE_STATUSES])
        .limit(MAX_ORDERS_PER_SELLER)
        .get()
    ))
  ]);

  return {
    sellers: sellerSnaps.filter((snap) => snap.exists).map((snap) => ({ id: snap.id, name: String(snap.data()?.name ?? snap.id) })),
    orders: ordersBySeller.flatMap((snap) => snap.docs.map((doc) => ({ ...doc.data(), id: doc.id }))),
    truncated: ordersBySeller.some((snap) => snap.size >= MAX_ORDERS_PER_SELLER)
  };
});
