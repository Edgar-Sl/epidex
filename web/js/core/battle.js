/**
 * Motor del "Duelo de siluetas" (puro, sin DOM ni red).
 *
 * El combate va por rondas. Cada ronda:
 *  1. Preparados (READY_TICKS): se puede cambiar de Pokémon y armar el Súper.
 *  2. Silueta (hasta GUESS_MS): a los dos os sale a la vez el dibujo de
 *     epiciclos de un Pokémon al azar, que gana círculos cada STAGE_MS (como
 *     en el juego diario), y cuatro nombres. Cada uno contesta una vez:
 *     - Acierto: tu Pokémon ataca al momento. Cuanto antes, más fuerte; el
 *       primero en acertar pega un poco más y, si el rival ha fallado, más aún
 *       (contraataque). Los aciertos seguidos suben el combo.
 *     - Fallo: no atacas y rompes el combo.
 *     La ronda acaba cuando los dos han contestado o se acaba el tiempo.
 *  3. Respuesta (REVEAL_TICKS): se ve el dibujo entero y quién era.
 *  - Tus Pokémon cuentan: el tipo de su ataque contra los del rival, sus
 *    estadísticas (poco, para que gane quien sabe) y cambiar entre rondas.
 *  - Súper: se llena acertando y recibiendo daño. Armado, tu siguiente acierto
 *    lanza tu ataque más fuerte.
 *  - Gana quien debilita a los tres del rival. Si se acaba el tiempo, quien
 *    tenga más Pokémon en pie (y, si empatan, más PS en porcentaje).
 *
 * Las decisiones entran como "inputs" en step(): el mismo motor sirve contra
 * la máquina (battle-ai.js) y online (el anfitrión ejecuta el motor y el
 * invitado le manda sus inputs). Misma semilla y mismos inputs: mismo combate.
 * El tiempo de respuesta lo mide la pantalla de cada jugador (su reloj, sin la
 * red de por medio) y viaja en el input; el motor solo lo acota.
 *
 * Inputs: {side: 0|1, type: "answer", choice: 0..3, ms}   (ms desde que salió la silueta)
 *         {side, type: "super"}                            (armar el Súper)
 *         {side, type: "switch", index: 0..2}
 *         {side, type: "forfeit"}
 */

import { effectiveness } from "./battle-data.js";

export const TICK_MS = 250;
const ms = (n) => Math.round(n / TICK_MS);
/** Preparados entre rondas. */
export const READY_TICKS = ms(2000);
/** Círculos del dibujo en cada tramo de la ronda y lo que dura cada tramo. */
export const CIRCLES = [4, 6, 9, 13, 18, 26, 40];
export const STAGE_MS = 1400;
export const GUESS_MS = STAGE_MS * CIRCLES.length;
export const GUESS_TICKS = ms(GUESS_MS);
/** Margen para las respuestas que llegan tarde por la red. */
export const GRACE_TICKS = 3;
/** Lo más que se cree a un jugador que dice haber contestado antes de lo que ve el motor. */
export const LAG_MS = 1000;
/** Ver la respuesta antes de la siguiente ronda. */
export const REVEAL_TICKS = ms(2000);
/** Para elegir el siguiente Pokémon tras un KO (6 s). */
export const PICK_TICKS = ms(6000);
/** Tiempo de combate (sin contar las elecciones): 4 minutos. */
export const TIME_LIMIT = ms(240000);
/** Opciones de cada silueta. */
export const OPTIONS = 4;
/** No repetir silueta hasta pasadas estas rondas. */
const RECENT = 30;

/** Potencia del ataque según lo rápido del acierto: de MIN (al final) a MAX (al momento). */
export const GUESS_MIN = 30;
export const GUESS_MAX = 85;
/** Primero en acertar y contraataque (acertar cuando el rival ha fallado). */
export const FIRST_BONUS = 1.15;
export const COUNTER_BONUS = 1.3;
/** Cada acierto seguido suma esto al multiplicador (hasta COMBO_CAP). */
export const COMBO_STEP = 0.1;
export const COMBO_CAP = 5;
/** Súper: escala del ataque devastador. */
export const SUPER_SCALE = 0.85;
export const SUPER_MAX = 100;
/** Súper por acierto y por recibir daño (por PS máximos). */
export const SUPER_GAIN = 30;
export const SUPER_FROM_DAMAGE = 40;
export const DAMAGE_SPREAD = 0.08;
export const CRIT_CHANCE = 1 / 10;
export const CRIT_MULT = 1.5;
export const STAB = 1.2;
export const DAMAGE_BONUS = 1.15;
/** Cuánto pesa el ataque contra la defensa (1: como en los juegos). Menos: decide más saber. */
export const STAT_WEIGHT = 0.3;

/** Generador pseudoaleatorio con semilla (mulberry32). Devuelve [número, nuevo estado]. */
export function nextRandom(seed) {
  let s = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return [((t ^ (t >>> 14)) >>> 0) / 4294967296, s];
}

function random(state) {
  const [value, seed] = nextRandom(state.seed);
  state.seed = seed;
  return value;
}

/**
 * Daño de un ataque (sin aleatoriedad: el crítico se decide fuera).
 * @param {import("./battle-data.js").Fighter} attacker
 * @param {{type: string, power: number}} move
 * @param {import("./battle-data.js").Fighter} defender
 * @param {boolean} [crit]
 */
export function damage(attacker, move, defender, crit = false) {
  const stab = attacker.types.includes(move.type) ? STAB : 1;
  const eff = effectiveness(move.type, defender.types);
  const raw = 0.5 * move.power * (attacker.atk / defender.def) ** STAT_WEIGHT * stab * eff * DAMAGE_BONUS * (crit ? CRIT_MULT : 1);
  return { dmg: Math.floor(raw) + 1, eff };
}

/** Multiplicador del combo. */
export const comboMult = (combo) => 1 + Math.min(combo, COMBO_CAP) * COMBO_STEP;

/** Círculos que se ven a los `elapsed` ms de la ronda. */
export const circlesAt = (elapsed) => CIRCLES[Math.max(0, Math.min(CIRCLES.length - 1, Math.floor(elapsed / STAGE_MS)))];

/** Potencia de un acierto a los `elapsed` ms. */
export const guessPower = (elapsed) => GUESS_MIN + (GUESS_MAX - GUESS_MIN) * Math.max(0, Math.min(1, 1 - elapsed / GUESS_MS));

/**
 * Siluetas posibles a partir de data/battle.json: {id, art (= id del puzzle en all/), types}.
 * @param {Map<string, any[]>} index
 */
export const duelPool = (index) => [...index].map(([id, row]) => ({ id, art: row[2], types: row[0] }));

/**
 * @param {{teams: import("./battle-data.js").Fighter[][], seed?: number, pool?: {id: string, art: string, types: string[]}[]}} options
 */
export function createBattle({ teams, seed = 1, pool }) {
  if (teams.length !== 2 || teams.some((t) => !t.length)) throw new Error("Hacen falta dos equipos");
  // Sin lista (pruebas): las siluetas de los propios equipos.
  const own = new Map();
  for (const f of teams.flat()) own.set(f.id, { id: f.id, art: f.art.replace(/^all\/art\/|\.webp$/g, ""), types: f.types });
  const state = {
    tick: 0,
    clock: 0,
    seed: seed | 0,
    /** @type {"ready" | "guess" | "reveal" | "pick" | "over"} */
    phase: "ready",
    /** Turno en que acaba la fase actual. */
    until: READY_TICKS,
    teams,
    pool: pool?.length ? pool : [...own.values()],
    sides: teams.map((team) => ({
      team: team.map((f) => ({ hp: f.hp })),
      active: 0,
      combo: 0,
      best: 0,
      right: 0,
      super: 0,
      armed: false,
      /** ¿Ya ha cambiado en esta preparación? */
      switched: false,
    })),
    round: {
      n: 1,
      start: 0,
      /** Silueta de la ronda: el Pokémon, su dibujo, las opciones (ids) y cuál es la buena. */
      id: "",
      art: "",
      options: /** @type {string[]} */ ([]),
      answer: 0,
      /** Lo que ha contestado cada lado: null o {correct, ms}. */
      answered: /** @type {({correct: boolean, ms: number} | null)[]} */ ([null, null]),
      /** La siguiente silueta (se elige antes, para ir cargando el dibujo). */
      next: /** @type {any} */ (null),
      recent: /** @type {string[]} */ ([]),
    },
    picks: [false, false],
    /** @type {0 | 1 | null} */
    winner: null,
    /** @type {"ko" | "time" | "forfeit" | null} */
    reason: null,
  };
  rollNext(state);
  return state;
}

/** El Pokémon en combate de un lado: {fighter, mon}. */
export function activeOf(state, side) {
  const s = state.sides[side];
  return { fighter: state.teams[side][s.active], mon: s.team[s.active] };
}

const alive = (state, side) => state.sides[side].team.filter((m) => m.hp > 0).length;

/** ¿Puede cambiar ahora a `index`? (al prepararse, una vez; o al elegir tras un KO). */
export function canSwitch(state, side, index) {
  const s = state.sides[side];
  const target = s.team[index];
  if (!target || target.hp <= 0 || index === s.active) return false;
  if (state.phase === "pick") return state.picks[side];
  return state.phase === "ready" && !s.switched;
}

/** ¿Puede armar el Súper? */
export function canSuper(state, side) {
  const s = state.sides[side];
  return s.super >= SUPER_MAX && !s.armed && state.phase !== "over" && state.phase !== "pick";
}

/** Milisegundos de silueta que lleva la ronda (según el motor). */
export const guessElapsed = (state) => (state.phase === "guess" ? (state.tick - state.round.start) * TICK_MS : -1);

/** Elige la silueta de la próxima ronda y sus opciones. */
function rollNext(state) {
  const r = state.round;
  const pool = state.pool;
  const pickIndex = () => Math.floor(random(state) * pool.length);
  let target = pool[pickIndex()];
  for (let i = 0; i < 20 && r.recent.includes(target.id); i++) target = pool[pickIndex()];
  const options = [target.id];
  // Una opción del mismo tipo (más difícil), el resto al azar.
  const sameType = pool.filter((p) => p.id !== target.id && p.types[0] === target.types[0]);
  if (sameType.length) options.push(sameType[Math.floor(random(state) * sameType.length)].id);
  for (let i = 0; options.length < Math.min(OPTIONS, pool.length) && i < 50; i++) {
    const p = pool[pickIndex()];
    if (!options.includes(p.id)) options.push(p.id);
  }
  for (let i = options.length - 1; i > 0; i--) {
    const j = Math.floor(random(state) * (i + 1));
    [options[i], options[j]] = [options[j], options[i]];
  }
  r.next = { id: target.id, art: target.art, options, answer: options.indexOf(target.id) };
  r.recent = [...r.recent, target.id].slice(-RECENT);
}

function end(state, winner, reason, events) {
  state.phase = "over";
  state.winner = winner;
  state.reason = reason;
  events.push({ type: "end", winner, reason });
}

function gainSuper(state, side, amount, events) {
  const s = state.sides[side];
  const before = s.super;
  s.super = Math.min(SUPER_MAX, s.super + amount);
  if (before < SUPER_MAX && s.super >= SUPER_MAX) events.push({ type: "superReady", side });
}

/** Daño a `defSide` (y el Súper que gana por recibirlo). */
function hurt(state, defSide, dmg, events) {
  const def = activeOf(state, defSide);
  const real = Math.min(def.mon.hp, dmg);
  def.mon.hp = Math.max(0, def.mon.hp - dmg);
  gainSuper(state, defSide, (real / def.fighter.hp) * SUPER_FROM_DAMAGE, events);
  return def.mon.hp;
}

/** Tras la ronda: KOs, fin del combate o a elegir el siguiente. Devuelve true si hay que parar. */
function checkFaints(state, events) {
  const down = [0, 1].filter((side) => activeOf(state, side).mon.hp <= 0);
  if (!down.length) return false;
  for (const side of down) {
    events.push({ type: "faint", side, index: state.sides[side].active });
    state.sides[side].combo = 0;
  }
  const out = [0, 1].map((side) => alive(state, side) === 0);
  if (out[0] || out[1]) {
    end(state, out[0] && out[1] ? null : out[0] ? 1 : 0, "ko", events);
    return true;
  }
  state.phase = "pick";
  state.picks = [0, 1].map((side) => down.includes(side));
  state.until = state.tick + PICK_TICKS;
  events.push({ type: "pick", sides: down });
  return true;
}

function startReady(state, events) {
  state.phase = "ready";
  state.until = state.tick + READY_TICKS;
  for (const s of state.sides) s.switched = false;
  events.push({ type: "ready", round: state.round.n, next: state.round.next.art });
}

function startGuess(state, events) {
  const r = state.round;
  const next = r.next;
  state.phase = "guess";
  r.start = state.tick;
  r.id = next.id;
  r.art = next.art;
  r.options = next.options;
  r.answer = next.answer;
  r.answered = [null, null];
  state.until = state.tick + GUESS_TICKS + GRACE_TICKS;
  events.push({ type: "guess", round: r.n, art: r.art, options: [...r.options] });
}

/** Fin de la silueta: los que no han contestado pierden el combo y se ve quién era. */
function startReveal(state, events) {
  const r = state.round;
  for (const side of [0, 1]) {
    if (r.answered[side]) continue;
    const s = state.sides[side];
    if (s.combo >= 2) events.push({ type: "comboBreak", side, combo: s.combo });
    s.combo = 0;
  }
  state.phase = "reveal";
  state.until = state.tick + REVEAL_TICKS;
  events.push({ type: "reveal", round: r.n, id: r.id, art: r.art, answer: r.answer, answered: r.answered.map((a) => a && { ...a }) });
  r.n += 1;
  rollNext(state);
}

function applyAnswer(state, side, choice, reported, events) {
  const r = state.round;
  if (state.phase !== "guess" || r.answered[side] || !Number.isInteger(choice) || choice < 0 || choice >= r.options.length) return;
  const seen = (state.tick - r.start) * TICK_MS;
  const at = Number.isFinite(reported) ? Math.max(Math.max(0, seen - LAG_MS), Math.min(seen, reported)) : seen;
  const correct = choice === r.answer;
  const other = r.answered[1 - side];
  r.answered[side] = { correct, ms: at };
  const s = state.sides[side];
  if (!correct) {
    if (s.combo >= 2) events.push({ type: "comboBreak", side, combo: s.combo });
    s.combo = 0;
    events.push({ type: "answer", side, correct, ms: at });
    return;
  }
  const first = !other?.correct;
  const counter = Boolean(other && !other.correct);
  events.push({ type: "answer", side, correct, ms: at, first });
  const atk = activeOf(state, side);
  const def = activeOf(state, 1 - side);
  if (def.mon.hp <= 0) return;
  const isSuper = s.armed;
  const move = atk.fighter.charged[isSuper ? 1 : 0];
  const quick = guessPower(at);
  // El Súper también premia la rapidez, pero menos (entre el 70 % y el 100 %).
  const power = isSuper ? move.power * SUPER_SCALE * (0.7 + (0.3 * (quick - GUESS_MIN)) / (GUESS_MAX - GUESS_MIN)) : quick;
  const crit = random(state) < CRIT_CHANCE;
  const spread = 1 + (random(state) * 2 - 1) * DAMAGE_SPREAD;
  const mult = comboMult(s.combo) * (first ? FIRST_BONUS : 1) * (counter ? COUNTER_BONUS : 1);
  const hit = damage(atk.fighter, { type: move.type, power }, def.fighter, crit);
  const dmg = Math.max(1, Math.round(hit.dmg * mult * spread));
  s.combo += 1;
  s.best = Math.max(s.best, s.combo);
  s.right += 1;
  if (isSuper) {
    s.armed = false;
    s.super = 0;
  }
  const hp = hurt(state, 1 - side, dmg, events);
  if (!isSuper) gainSuper(state, side, SUPER_GAIN, events);
  events.push({ type: "hit", side, move: isSuper ? 1 : 0, super: isSuper, dmg, eff: hit.eff, crit, first, counter, combo: s.combo, hp, ms: at });
}

function doSwitch(state, side, index, events) {
  const s = state.sides[side];
  s.active = index;
  s.switched = true;
  events.push({ type: "switch", side, index, forced: state.phase === "pick" });
}

function applyInput(state, input, events) {
  const side = input?.side;
  if (side !== 0 && side !== 1) return;
  switch (input.type) {
    case "forfeit":
      if (state.phase !== "over") end(state, 1 - side, "forfeit", events);
      return;
    case "answer":
      applyAnswer(state, side, Number(input.choice), Number(input.ms), events);
      return;
    case "super":
      if (canSuper(state, side)) {
        state.sides[side].armed = true;
        events.push({ type: "superArmed", side });
      }
      return;
    case "switch": {
      const index = Number(input.index);
      if (!canSwitch(state, side, index)) return;
      doSwitch(state, side, index, events);
      if (state.phase === "pick") {
        state.picks[side] = false;
        if (!state.picks[0] && !state.picks[1]) startReady(state, events);
      }
      return;
    }
    default:
  }
}

/** Tras un KO, el que no ha elegido a tiempo saca al primero que quede. */
function finishPicks(state, events) {
  for (const side of [0, 1]) {
    if (!state.picks[side]) continue;
    const next = state.sides[side].team.findIndex((m) => m.hp > 0);
    doSwitch(state, side, next, events);
    state.picks[side] = false;
  }
  startReady(state, events);
}

function timeUp(state, events) {
  const score = (side) => {
    const team = state.sides[side].team;
    return alive(state, side) * 1000 + team.reduce((sum, m, i) => sum + m.hp / state.teams[side][i].hp, 0);
  };
  const [a, b] = [score(0), score(1)];
  end(state, Math.abs(a - b) < 1e-9 ? null : a > b ? 0 : 1, "time", events);
}

/**
 * Avanza un turno. Modifica `state` y devuelve lo que ha pasado (para animarlo).
 * @param {ReturnType<typeof createBattle>} state
 * @param {any[]} [inputs]
 * @returns {any[]} eventos
 */
export function step(state, inputs = []) {
  const events = [];
  if (state.phase === "over") return events;
  state.tick += 1;
  if (state.phase !== "pick") state.clock += 1;

  for (const input of inputs) {
    applyInput(state, input, events);
    if (state.phase === "over") return events;
  }

  switch (state.phase) {
    case "ready":
      if (state.tick >= state.until) startGuess(state, events);
      break;
    case "guess": {
      const r = state.round;
      // Se acaba al contestar los dos, al acabarse el tiempo o si alguien cae.
      const ko = [0, 1].some((side) => activeOf(state, side).mon.hp <= 0);
      if ((r.answered[0] && r.answered[1]) || ko || state.tick >= state.until) startReveal(state, events);
      break;
    }
    case "reveal":
      if (state.tick >= state.until && !checkFaints(state, events)) startReady(state, events);
      break;
    case "pick":
      if (state.tick >= state.until) finishPicks(state, events);
      break;
    default:
  }
  // El tiempo no corta una silueta a medias: se mira entre rondas.
  if (state.phase !== "over" && state.phase !== "pick" && state.phase !== "guess" && state.clock >= TIME_LIMIT) timeUp(state, events);
  return events;
}

/**
 * Lo que se ve del combate (para pintarlo o mandarlo por la red): pequeño, sin
 * los datos fijos de los equipos y sin la respuesta hasta que se destapa.
 */
export function snapshot(state) {
  const r = state.round;
  const guessing = state.phase === "guess";
  return {
    tick: state.tick,
    phase: state.phase,
    left: Math.max(0, state.until - state.tick),
    timeLeft: Math.max(0, TIME_LIMIT - state.clock),
    round: {
      n: state.phase === "reveal" ? r.n - 1 : r.n,
      art: guessing ? r.art : "",
      options: guessing ? [...r.options] : [],
      at: guessing ? state.tick - r.start : -1,
      answered: guessing ? r.answered.map((a) => (a ? { correct: a.correct } : null)) : [null, null],
      next: r.next?.art ?? "",
    },
    sides: state.sides.map((s) => ({
      active: s.active,
      combo: s.combo,
      best: s.best,
      right: s.right,
      super: Math.round(s.super),
      armed: s.armed,
      switched: s.switched,
      team: s.team.map((m) => [m.hp]),
    })),
    picks: state.phase === "pick" ? [...state.picks] : [false, false],
    winner: state.winner,
    reason: state.reason,
  };
}

/**
 * Estado aproximado a partir de un snapshot y los equipos: lo justo para que la
 * máquina decida (modo Auto del invitado online, que no ejecuta el motor).
 * @param {number} [answer] La opción buena, si la pantalla la sabe (-1 si no).
 */
export function stateFromSnap(snap, teams, answer = -1) {
  const r = snap.round ?? { n: 1, art: "", options: [], at: -1, answered: [null, null] };
  return {
    tick: snap.tick,
    clock: TIME_LIMIT - snap.timeLeft,
    seed: 0,
    phase: snap.phase,
    until: snap.tick + (snap.left ?? 0),
    teams,
    pool: [],
    sides: snap.sides.map((s) => ({
      team: s.team.map(([hp]) => ({ hp })),
      active: s.active,
      combo: s.combo ?? 0,
      best: s.best ?? 0,
      right: s.right ?? 0,
      super: s.super ?? 0,
      armed: Boolean(s.armed),
      switched: Boolean(s.switched),
    })),
    round: {
      n: r.n,
      start: snap.tick - Math.max(0, r.at),
      id: "",
      art: r.art,
      options: r.options ?? [],
      answer,
      answered: (r.answered ?? [null, null]).map((a) => (a ? { correct: a.correct, ms: 0 } : null)),
      next: null,
      recent: [],
    },
    picks: snap.picks,
    winner: snap.winner,
    reason: snap.reason,
  };
}
