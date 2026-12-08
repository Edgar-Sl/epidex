/**
 * Liga (puro, sin DOM): los puntos (tipo Elo) los lleva el servidor
 * (supabase/schema.sql, rate_pending). Aquí solo el rango que corresponde a
 * cada puntuación.
 */

/** Rangos: clave y puntos mínimos. Se empieza con 1000 (Bronce). */
export const TIERS = [
  ["bronze", 0],
  ["silver", 1100],
  ["gold", 1250],
  ["platinum", 1400],
  ["diamond", 1550],
  ["master", 1700],
];
export const START_RATING = 1000;

/**
 * @param {number} rating
 * @returns {{key: string, min: number, next: number | null, progress: number}}
 */
export function tierOf(rating) {
  let i = 0;
  while (i + 1 < TIERS.length && rating >= TIERS[i + 1][1]) i += 1;
  const [key, min] = TIERS[i];
  const next = TIERS[i + 1]?.[1] ?? null;
  const from = i === 0 ? START_RATING - 100 : min;
  const progress = next === null ? 1 : Math.max(0, Math.min(1, (rating - from) / (next - from)));
  return { key, min, next, progress };
}
