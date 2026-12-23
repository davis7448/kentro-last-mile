"use client";

/**
 * Saldos de tienda calculados en el servidor para "Liquidaciones > Por pagar". La parte pura (a quien
 * preguntar, cuando repetir) esta en `@/lib/server-seller-balances`.
 *
 * Una consulta por tienda con asientos abiertos, de pocas en pocas a la vez. Al cambiar `refreshKey` se
 * vuelven a pedir todas; si solo aparece una tienda nueva, solo se pide esa. Mientras se recalcula se sigue
 * mostrando la cifra anterior de cada tienda (no parpadea a "calculando").
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { SellerBalance } from "../../functions/src/seller-balance";
import type { ServerSellerBalanceState } from "@/lib/server-seller-balances";

const CONCURRENCY = 4;

export function useServerSellerBalances(
  sellerIds: readonly string[] | null,
  refreshKey: string,
  load: (sellerId: string) => Promise<SellerBalance>
): { states: ReadonlyMap<string, ServerSellerBalanceState>; refresh: () => void } {
  const [states, setStates] = useState<ReadonlyMap<string, ServerSellerBalanceState>>(new Map());
  const [token, setToken] = useState(0);
  // Que tienda se pidio en que generacion (refreshKey + token). Lo que ya se pidio en esta no se repite.
  const requested = useRef<{ generation: string; ids: Set<string> }>({ generation: "", ids: new Set() });
  const sellerKey = sellerIds ? sellerIds.join(",") : null;

  useEffect(() => {
    if (sellerKey === null || !sellerIds) return;
    const generation = `${refreshKey}|${token}`;
    if (requested.current.generation !== generation) requested.current = { generation, ids: new Set() };
    const pending = sellerIds.filter((sellerId) => !requested.current.ids.has(sellerId));
    if (pending.length === 0) return;
    for (const sellerId of pending) requested.current.ids.add(sellerId);
    let cancelled = false;
    setStates((current) => {
      const next = new Map(current);
      for (const sellerId of pending) if (next.get(sellerId)?.status !== "ready") next.set(sellerId, { status: "loading" });
      return next;
    });
    const queue = [...pending];
    const inflight = new Set<string>();
    const worker = async () => {
      for (let sellerId = queue.shift(); sellerId; sellerId = queue.shift()) {
        const id = sellerId;
        inflight.add(id);
        let state: ServerSellerBalanceState;
        try {
          state = { status: "ready", balance: await load(id), computedAt: new Date().toISOString() };
        } catch (error: unknown) {
          state = { status: "failed", message: error instanceof Error && error.message ? error.message : "Error desconocido." };
        }
        inflight.delete(id);
        if (cancelled) return;
        setStates((current) => new Map(current).set(id, state));
      }
    };
    void Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
    return () => {
      cancelled = true;
      // Lo que no llego a contestar (en cola o en vuelo) se vuelve a pedir en la siguiente pasada.
      if (requested.current.generation === generation) for (const sellerId of [...queue, ...inflight]) requested.current.ids.delete(sellerId);
    };
    // `sellerIds` va por su clave de texto; `load` es estable (funcion de modulo).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sellerKey, refreshKey, token]);

  const refresh = useCallback(() => setToken((value) => value + 1), []);
  return { states, refresh };
}
