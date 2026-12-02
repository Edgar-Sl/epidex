/**
 * Liga y Copa del día (puro, sin DOM).
 *
 * Liga: los puntos (tipo Elo) los lleva el servidor (supabase/schema.sql,
 * rate_pending). Aquí solo el rango que corresponde a cada puntuación.
 *
 * Copa del día: el Pokémon del día anterior del juego nacional (ya resuelto,
 * así no destripa el de hoy) "inspira" a los de su tipo: pegan un poco más
 * hoy. Así cada día sirven Pokémon distintos y capturar variedad compensa.
 */

import { previousDate } from "./stats.js";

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

/** Ataque extra de la Copa: los de su tipo y el propio Pokémon. */
export const CUP_TYPE_BOOST = 1.1;
export const CUP_STAR_BOOST = 1.2;

/**
 * La Copa de `date`: el Pokémon del día anterior en el calendario nacional.
 * @param {{days: {date: string, puzzle: string}[]}} schedule  all/schedule.json
 * @param {string} date  hoy, "AAAA-MM-DD"
 * @param {Map<string, [string[], number[], string]>} index  data/battle.json
 * @returns {{date: string, id: string, types: string[]} | null}
 */
export function dailyCup(schedule, date, index) {
  const day = previousDate(date);
  const entry = schedule?.days?.find((d) => d.date === day);
  if (!entry) return null;
  for (const [id, row] of index) {
    if (row[2] === entry.puzzle) return { date: day, id, types: row[0] };
  }
  return null;
}

/** 0 = nada, 1 = comparte tipo, 2 = es el de la Copa. */
export function cupLevel(fighter, cup) {
  if (!cup) return 0;
  if (fighter.id === cup.id) return 2;
  return fighter.types.some((t) => cup.types.includes(t)) ? 1 : 0;
}
