/**
 * Equipos de combate (puro, sin DOM): qué Pokémon puedes llevar, cómo se
 * guarda tu equipo y cómo se arma el de la máquina.
 *
 * Puedes llevar los que hayas capturado en tu Pokédex y, siempre, los de las
 * fotos de perfil (Pikachu, los iniciales de Kanto y Eevee). El servidor lo
 * vuelve a comprobar al guardar el equipo (set_team en supabase/schema.sql).
 */

import { STARTERS, TEAM_SIZE, makeFighter } from "./battle-data.js";
import { nextRandom } from "./battle.js";
import { CUP_STAR_BOOST, CUP_TYPE_BOOST, cupLevel } from "./league.js";

/**
 * Ids que puedes llevar, en orden de Pokédex.
 * @param {{entries?: Record<string, {status: string}>}} dex
 * @param {Map<string, any>} index  data/battle.json
 */
export function availableIds(dex, index) {
  const ids = new Set(STARTERS);
  for (const [id, entry] of Object.entries(dex?.entries ?? {})) {
    if (entry.status === "caught") ids.add(id);
  }
  return [...ids].filter((id) => index.has(id)).sort((a, b) => Number(a) - Number(b));
}

/**
 * Equipo válido a partir de lo guardado: sin repetidos, solo los disponibles,
 * máximo TEAM_SIZE. Si queda vacío, los tres primeros de siempre.
 * @param {unknown} saved
 * @param {string[]} available
 */
export function cleanTeam(saved, available) {
  const ok = new Set(available);
  const team = [];
  for (const id of Array.isArray(saved) ? saved : []) {
    if (typeof id === "string" && ok.has(id) && !team.includes(id)) team.push(id);
    if (team.length === TEAM_SIZE) break;
  }
  return team;
}

/** Equipo por defecto: los tres disponibles con más PC. */
export function defaultTeam(available, index) {
  return [...available]
    .map((id) => ({ id, cp: makeFighter(id, index.get(id)).cp }))
    .sort((a, b) => b.cp - a.cp)
    .slice(0, TEAM_SIZE)
    .map((x) => x.id);
}

/** Luchadores de un equipo (los ids que no existan se saltan). */
export function fightersOf(ids, index, cup = null) {
  return (ids ?? []).filter((id) => index.has(id)).map((id) => {
    const f = makeFighter(id, index.get(id));
    // Copa del día: los de su tipo pegan más hoy (y el propio Pokémon, más aún).
    const inspired = cupLevel(f, cup);
    if (inspired) f.atk *= inspired === 2 ? CUP_STAR_BOOST : CUP_TYPE_BOOST;
    return Object.assign(f, { inspired });
  });
}

/** PC total de un equipo. */
export const teamCp = (fighters) => fighters.reduce((sum, f) => sum + f.cp, 0);

/**
 * Equipo de la máquina, parecido en fuerza al tuyo (PC medio ±18 %), sin
 * repetir y con tipos variados. Con la misma semilla sale el mismo.
 * @param {Map<string, any>} index
 * @param {number} targetCp PC medio de tu equipo
 * @param {number} seed
 * @param {number} [size]
 */
export function cpuTeam(index, targetCp, seed, size = TEAM_SIZE) {
  let s = seed | 0;
  const rand = () => {
    const [v, next] = nextRandom(s);
    s = next;
    return v;
  };
  const all = [...index.keys()].map((id) => makeFighter(id, index.get(id)));
  let pool = all.filter((f) => Math.abs(f.cp - targetCp) <= targetCp * 0.18);
  if (pool.length < size * 4) {
    pool = [...all].sort((a, b) => Math.abs(a.cp - targetCp) - Math.abs(b.cp - targetCp)).slice(0, 60);
  }
  const team = [];
  const used = new Set();
  for (let tries = 0; team.length < size && tries < 400; tries++) {
    const f = pool[Math.floor(rand() * pool.length)];
    if (used.has(f.id)) continue;
    // Que no se repita el tipo principal (si se puede).
    if (tries < 200 && team.some((x) => x.types[0] === f.types[0])) continue;
    used.add(f.id);
    team.push(f);
  }
  return team.map((f) => f.id);
}

/** EpiBot, el amigo de práctica que tiene todo el mundo. */
export const BOT_AVATAR = "pk:all/art/d683f72071.webp"; // Porygon
/** Su línea (siempre abre con uno de ellos) y el resto de Pokémon "mecánicos" que puede llevar. */
const BOT_LEADS = ["137", "233", "474"];
const BOT_POOL = [
  "081", "082", "100", "101", "343", "344", "374", "375", "376", "379", "436", "437", "462",
  "479", "599", "600", "601", "622", "623", "649", "707", "801", "990", "992", "995", "1006",
];
/** Cuántos niveles tiene: cada victoria contra él lo sube uno. */
export const BOT_MAX_LEVEL = 6;

/**
 * Equipo de EpiBot: tan fuerte como el tuyo (un poco menos al principio, más
 * según le vas ganando), siempre con un Porygon delante y el resto mecánicos,
 * sin repetir tipo principal. Mismo día, nivel y PC → mismo equipo.
 * @param {Map<string, any>} index
 * @param {number} targetCp  PC medio de tu equipo
 * @param {number} level     1..BOT_MAX_LEVEL
 * @param {number} seed
 */
export function botTeam(index, targetCp, level, seed, size = TEAM_SIZE, cupId = null) {
  const lvl = Math.max(1, Math.min(BOT_MAX_LEVEL, level | 0));
  const target = targetCp * (0.82 + 0.06 * lvl);
  const fighters = (ids) => ids.filter((id) => index.has(id)).map((id) => makeFighter(id, index.get(id)));
  const near = (a, b) => Math.abs(a.cp - target) - Math.abs(b.cp - target);
  const lead = fighters(BOT_LEADS).sort(near)[0];
  const team = lead ? [lead] : [];
  // Con Copa del día, EpiBot lleva al Pokémon de la Copa (para practicarla).
  if (cupId && index.has(cupId) && !team.some((f) => f.id === cupId)) team.push(makeFighter(cupId, index.get(cupId)));
  const pool = fighters(BOT_POOL).sort(near).slice(0, 8);
  let s = seed | 0;
  for (let tries = 0; team.length < size && pool.length && tries < 200; tries++) {
    const [v, next] = nextRandom(s);
    s = next;
    const f = pool[Math.floor(v * pool.length)];
    if (team.some((x) => x.id === f.id)) continue;
    if (tries < 100 && team.some((x) => x.types[0] === f.types[0])) continue;
    team.push(f);
  }
  return team.map((f) => f.id);
}
