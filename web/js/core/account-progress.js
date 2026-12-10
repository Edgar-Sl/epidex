/**
 * Progreso de una cuenta (funciones puras, sin DOM ni red).
 *
 * Con sesión iniciada, lo que cuenta son las partidas que el servidor ha
 * comprobado (tabla `results`, ver supabase/schema.sql). A partir de ellas se
 * reconstruyen las estadísticas de cada modo, la Pokédex y la partida de hoy,
 * y se guardan en el navegador *en lugar de* lo que hubiera: cambiar el
 * localStorage a mano no sirve de nada, se sobrescribe en la siguiente sincronización.
 */

import { emptyDex, recordInDex } from "./dex.js";
import { emptyStats, recordResult } from "./stats.js";
import { sameJson } from "./sync.js";

/**
 * @typedef {Object} ResultRow  Una fila de `results`.
 * @property {string} mode
 * @property {string} date
 * @property {string} puzzle_id
 * @property {string} answer
 * @property {"won" | "lost"} status
 * @property {number | null} score
 * @property {object | null} [game]
 */

/**
 * Estadísticas, Pokédex y partidas terminadas, como claves del localStorage.
 * @param {ResultRow[]} rows
 * @param {Map<string, string>} names id -> nombre del Pokémon
 * @param {number} [maxAttempts]
 * @returns {Record<string, any>} {"gen1:stats": …, "pokedex:dex": …, "gen1:game": …}
 */
export function deriveProgress(rows, names, maxAttempts = 6) {
  // Por fecha y, el mismo día, por modo: el servidor no da las filas siempre en el
  // mismo orden y la Pokédex saldría cada vez con otro orden (y parecería un cambio).
  const order = (r) => `${r.date}|${r.mode}|${r.answer}`;
  const sorted = [...rows].sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0));
  const out = {};
  let dex = emptyDex();
  /** Última partida de cada modo (la que se guarda como "<modo>:game"). */
  const last = {};
  for (const row of sorted) {
    const won = row.status === "won";
    const key = `${row.mode}:stats`;
    out[key] = recordResult(out[key] ?? emptyStats(maxAttempts), {
      date: row.date,
      won,
      attemptsUsed: won ? Number(row.score) : maxAttempts,
    });
    dex = recordInDex(dex, {
      id: row.answer,
      won,
      date: row.date,
      name: names.get(row.answer) ?? row.answer,
      art: `${row.mode}/art/${row.puzzle_id}.webp`,
    });
    last[row.mode] = row;
  }
  out["pokedex:dex"] = dex;
  for (const [mode, row] of Object.entries(last)) {
    const game = finishedGame(row);
    if (game) out[`${mode}:game`] = game;
  }
  return out;
}

/** La partida guardada en el servidor, en el formato de core/game.js (o null si no se guardó). */
export function finishedGame(row) {
  const g = row.game;
  if (!g || !Array.isArray(g.attempts) || !Array.isArray(g.levels)) return null;
  return {
    version: 1,
    puzzleId: row.puzzle_id,
    number: Number(g.number),
    date: row.date,
    answer: row.answer,
    levels: g.levels.map(Number),
    attempts: g.attempts,
    status: row.status,
    ...(g.hint ? { hint: g.hint } : {}),
  };
}

/**
 * Qué guardar en este navegador: todo lo derivado, salvo la partida de un modo
 * si la de aquí es de un día más reciente (una partida a medias de hoy, p. ej.).
 * @param {Record<string, any>} local Progreso actual (app/progress.js readProgress).
 * @param {Record<string, any>} derived deriveProgress(...)
 * @returns {Record<string, any>} Solo lo que cambia.
 */
export function progressToWrite(local, derived) {
  const changed = {};
  for (const [key, value] of Object.entries(derived)) {
    if (key.endsWith(":game")) {
      const mine = local[key];
      if (mine && mine.date > value.date) continue;
      if (mine && mine.date === value.date && mine.status !== "playing" && mine.puzzleId === value.puzzleId) {
        // Ya acabada aquí: la del servidor manda (es la que cuenta), pero si es igual no se toca.
        if (sameJson(mine.attempts, value.attempts)) continue;
      }
    }
    if (!sameJson(local[key], value)) changed[key] = value;
  }
  // Modos con estadísticas aquí pero sin ninguna partida en la cuenta: a cero.
  for (const key of Object.keys(local)) {
    if (key.endsWith(":stats") && !(key in derived) && !sameJson(local[key], emptyStats())) {
      changed[key] = emptyStats();
    }
  }
  return changed;
}

/**
 * Lo jugado sin cuenta en este navegador, para añadirlo a la cuenta (una vez):
 * cada día de cada modo con su resultado.
 * @param {Record<string, any>} local
 * @returns {{mode: string, date: string, result: string}[]}
 */
export function guestItems(local) {
  const items = [];
  for (const [key, stats] of Object.entries(local)) {
    const match = /^([\w-]+):stats$/.exec(key);
    if (!match || !stats?.history) continue;
    for (const [date, result] of Object.entries(stats.history)) {
      items.push({ mode: match[1], date, result: String(result) });
    }
  }
  return items;
}

/** Partidas a medias (lo único que se sube tal cual, para seguirlas en otro dispositivo). */
export function playingGames(local) {
  const out = {};
  for (const [key, value] of Object.entries(local)) {
    if (key.endsWith(":game") && value?.status === "playing") out[key] = value;
  }
  return out;
}
