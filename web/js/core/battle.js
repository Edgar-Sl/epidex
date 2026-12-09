/**
 * Motor del "Duelo de epiciclos" (puro, sin DOM ni red).
 *
 * Es el juego diario, pero a dos. Cada uno tiene HP puntos de vida. Cada ronda
 * sale un Pokémon al azar dibujado con epiciclos y se juega por pasos, con los
 * mismos círculos que el diario (CIRCLES):
 *  1. Preparados (READY_TICKS).
 *  2. Paso k (hasta STAGE_TICKS): el dibujo con CIRCLES[k] círculos. Cada uno
 *     tiene UN intento: escribe un Pokémon o pasa. El paso acaba en cuanto los
 *     dos han respondido (o se acaba el tiempo).
 *  3. Resultado del paso (RESULT_TICKS): se ve lo que ha dicho cada uno. Quien
 *     acierta ataca: cuanto antes (menos círculos), más daño (DAMAGE[k]); si
 *     aciertan los dos, pegan los dos y el más rápido suma FAST_BONUS.
 *     Si alguien ha acertado, se destapa; si no, siguiente paso (más círculos).
 *  4. Si nadie lo saca con el último dibujo: cuatro opciones (OPTIONS_TICKS).
 *     Acertar quita OPTION_DAMAGE.
 *  5. Respuesta (REVEAL_TICKS): el dibujo entero y quién era.
 *  Gana quien deja al otro sin vida. Si los dos caen a la vez, quien tenga más
 *  (o empate). Tras MAX_ROUNDS rondas, gana quien tenga más vida.
 *
 * Las decisiones entran como "inputs" en step(): el mismo motor sirve contra
 * la máquina (battle-ai.js) y online (el anfitrión ejecuta el motor y el
 * invitado le manda sus inputs). Misma semilla y mismos inputs: mismo combate.
 * El tiempo de cada respuesta lo mide la pantalla de cada jugador (sin la red de
 * por medio) y viaja en el input; el motor solo lo acota.
 *
 * Inputs: {side: 0|1, type: "guess", id: "025", ms}   (ms desde que salió el paso)
 *         {side, type: "pass"}
 *         {side, type: "choice", choice: 0..3, ms}     (en las opciones)
 *         {side, type: "forfeit"}
 */

export const TICK_MS = 250;
const ms = (n) => Math.round(n / TICK_MS);
/** Círculos de cada paso (algunos de los del juego diario, para que sea corto). */
export const CIRCLES = [6, 16, 40, 64];
/** Daño de un acierto en cada paso, y con las opciones. */
export const DAMAGE = [50, 40, 30, 20];
export const OPTION_DAMAGE = 15;
/** Si aciertan los dos en el mismo paso, el más rápido suma esto. */
export const FAST_BONUS = 5;
export const HP = 100;
export const MAX_ROUNDS = 6;
/** Tiempo para pensar en cada paso (acaba antes si responden los dos). */
export const STAGE_MS = 12000;
export const STAGE_TICKS = ms(STAGE_MS);
export const OPTIONS_MS = 8000;
export const OPTIONS_TICKS = ms(OPTIONS_MS);
export const READY_TICKS = ms(1500);
export const RESULT_TICKS = ms(1250);
export const REVEAL_TICKS = ms(2000);
/** Margen para las respuestas que llegan tarde por la red. */
export const GRACE_TICKS = 3;
/** Lo más que se cree a un jugador que dice haber contestado antes de lo que ve el motor. */
export const LAG_MS = 1000;
/** Opciones del final. */
export const OPTIONS = 4;
/** No repetir Pokémon hasta pasadas estas rondas. */
const RECENT = 40;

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
 * Pokémon posibles a partir de data/battle.json: {id, art (= id del puzzle en all/), types}.
 * @param {Map<string, any[]>} index
 */
export const duelPool = (index) => [...index].map(([id, row]) => ({ id, art: row[2], types: row[0] }));

/** @typedef {{id: string, art: string, types: string[]}} PoolEntry */
/** @typedef {{id: string | null, correct: boolean, ms: number, pass?: boolean}} Reply */

/**
 * @param {{pool: PoolEntry[], seed?: number}} options
 */
export function createBattle({ pool, seed = 1 }) {
  if (!pool?.length) throw new Error("Hacen falta Pokémon");
  const state = {
    tick: 0,
    seed: seed | 0,
    /** @type {"ready" | "stage" | "result" | "options" | "reveal" | "over"} */
    phase: "ready",
    /** Turno en que acaba la fase actual. */
    until: READY_TICKS,
    pool,
    sides: [0, 1].map(() => ({ hp: HP, right: 0, dealt: 0, best: -1, fastest: 0 })),
    round: {
      n: 1,
      /** Turno en que empezó el paso (o las opciones). */
      start: 0,
      /** Paso actual (índice de CIRCLES); CIRCLES.length = opciones. */
      stage: 0,
      id: "",
      art: "",
      options: /** @type {string[]} */ ([]),
      answer: -1,
      /** Lo que ha respondido cada lado en este paso. */
      replies: /** @type {(Reply | null)[]} */ ([null, null]),
      /** ¿Alguien ha acertado ya en esta ronda? */
      solved: false,
      next: /** @type {any} */ (null),
      recent: /** @type {string[]} */ ([]),
    },
    /** @type {0 | 1 | null} */
    winner: null,
    /** @type {"ko" | "rounds" | "forfeit" | null} */
    reason: null,
  };
  rollNext(state);
  return state;
}

/** Elige el Pokémon de la próxima ronda y sus opciones (por si hacen falta). */
function rollNext(state) {
  const r = state.round;
  const pool = state.pool;
  const pickIndex = () => Math.floor(random(state) * pool.length);
  let target = pool[pickIndex()];
  for (let i = 0; i < 30 && r.recent.includes(target.id); i++) target = pool[pickIndex()];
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

/** ¿Estamos en las opciones? */
export const inOptions = (state) => state.round.stage >= CIRCLES.length;

/** Círculos del paso `stage` (en las opciones, todos). */
export const circlesOf = (stage) => CIRCLES[Math.min(stage, CIRCLES.length - 1)];

/** Milisegundos que lleva el paso (o las opciones), según el motor. */
export const stageElapsed = (state) =>
  state.phase === "stage" || state.phase === "options" ? (state.tick - state.round.start) * TICK_MS : -1;

function end(state, winner, reason, events) {
  state.phase = "over";
  state.winner = winner;
  state.reason = reason;
  events.push({ type: "end", winner, reason });
}

function startReady(state, events) {
  state.phase = "ready";
  state.until = state.tick + READY_TICKS;
  events.push({ type: "ready", round: state.round.n, next: state.round.next.art });
}

function startStage(state, stage, events) {
  const r = state.round;
  r.stage = stage;
  r.start = state.tick;
  r.replies = [null, null];
  if (stage >= CIRCLES.length) {
    state.phase = "options";
    state.until = state.tick + OPTIONS_TICKS + GRACE_TICKS;
    events.push({ type: "options", round: r.n, options: [...r.options] });
  } else {
    state.phase = "stage";
    state.until = state.tick + STAGE_TICKS + GRACE_TICKS;
    events.push({ type: "stage", round: r.n, stage, circles: CIRCLES[stage], art: r.art });
  }
}

function startRound(state, events) {
  const r = state.round;
  const next = r.next;
  r.id = next.id;
  r.art = next.art;
  r.options = next.options;
  r.answer = next.answer;
  r.solved = false;
  startStage(state, 0, events);
}

/** Fin del paso: se ve lo que ha dicho cada uno y pegan los que han acertado. */
function resolveStage(state, events) {
  const r = state.round;
  const options = inOptions(state);
  const replies = r.replies.map((a) => a ?? { id: null, correct: false, ms: 0, pass: true });
  const right = [0, 1].filter((side) => replies[side].correct);
  const hits = [];
  for (const side of right) {
    let dmg = options ? OPTION_DAMAGE : DAMAGE[r.stage];
    const fast = right.length === 2 && replies[side].ms < replies[1 - side].ms;
    if (fast) dmg += FAST_BONUS;
    const s = state.sides[side];
    const foe = state.sides[1 - side];
    foe.hp = Math.max(0, foe.hp - dmg);
    s.right += 1;
    s.dealt += dmg;
    if (!options && (s.best < 0 || r.stage < s.best)) s.best = r.stage;
    if (!s.fastest || replies[side].ms < s.fastest) s.fastest = replies[side].ms;
    hits.push({ side, dmg, fast, hp: foe.hp });
  }
  r.solved = right.length > 0;
  state.phase = "result";
  state.until = state.tick + RESULT_TICKS;
  events.push({
    type: "result",
    round: r.n,
    stage: r.stage,
    options,
    // Lo que ha dicho cada uno (con su nombre: ya no hay nada que esconder).
    replies: replies.map((a) => ({ id: a.id, correct: a.correct, pass: Boolean(a.pass), ms: a.ms })),
    hits,
  });
}

function startReveal(state, events) {
  const r = state.round;
  state.phase = "reveal";
  state.until = state.tick + REVEAL_TICKS;
  events.push({ type: "reveal", round: r.n, id: r.id, art: r.art, answer: r.answer, solved: r.solved });
  r.n += 1;
  rollNext(state);
}

/** Tras la respuesta: ¿se acaba el combate? */
function checkEnd(state, events) {
  const [a, b] = state.sides.map((s) => s.hp);
  const byHp = a === b ? null : a > b ? 0 : 1;
  if (a <= 0 || b <= 0) {
    end(state, byHp, "ko", events);
    return true;
  }
  if (state.round.n > MAX_ROUNDS) {
    end(state, byHp, "rounds", events);
    return true;
  }
  return false;
}

function reply(state, side, value, reported, events) {
  const r = state.round;
  const seen = (state.tick - r.start) * TICK_MS;
  const at = Number.isFinite(reported) ? Math.max(Math.max(0, seen - LAG_MS), Math.min(seen, reported)) : seen;
  r.replies[side] = { ...value, ms: at };
  events.push({ type: "replied", side });
}

function applyInput(state, input, events) {
  const side = input?.side;
  if (side !== 0 && side !== 1) return;
  const r = state.round;
  switch (input.type) {
    case "forfeit":
      if (state.phase !== "over") end(state, 1 - side, "forfeit", events);
      return;
    case "guess": {
      if (state.phase !== "stage" || r.replies[side]) return;
      const id = String(input.id ?? "");
      if (!/^\d{1,4}$/.test(id)) return;
      reply(state, side, { id, correct: id === r.id }, Number(input.ms), events);
      return;
    }
    case "pass":
      if ((state.phase !== "stage" && state.phase !== "options") || r.replies[side]) return;
      reply(state, side, { id: null, correct: false, pass: true }, NaN, events);
      return;
    case "choice": {
      const choice = Number(input.choice);
      if (state.phase !== "options" || r.replies[side] || !Number.isInteger(choice) || choice < 0 || choice >= r.options.length) return;
      reply(state, side, { id: r.options[choice], correct: choice === r.answer }, Number(input.ms), events);
      return;
    }
    default:
  }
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

  for (const input of inputs) {
    applyInput(state, input, events);
    if (state.phase === "over") return events;
  }

  const r = state.round;
  switch (state.phase) {
    case "ready":
      if (state.tick >= state.until) startRound(state, events);
      break;
    case "stage":
    case "options":
      if ((r.replies[0] && r.replies[1]) || state.tick >= state.until) resolveStage(state, events);
      break;
    case "result":
      if (state.tick < state.until) break;
      if (r.solved || inOptions(state)) startReveal(state, events);
      else startStage(state, r.stage + 1, events);
      break;
    case "reveal":
      if (state.tick >= state.until && !checkEnd(state, events)) startReady(state, events);
      break;
    default:
  }
  return events;
}

/**
 * Lo que se ve del combate (para pintarlo o mandarlo por la red): pequeño y sin
 * la respuesta hasta que se destapa (el dibujo, `art`, solo lo usa este
 * navegador; al invitado online se le quita, ver app/battle-session.js).
 */
export function snapshot(state) {
  const r = state.round;
  const playing = state.phase === "stage" || state.phase === "options" || state.phase === "result";
  return {
    tick: state.tick,
    phase: state.phase,
    left: Math.max(0, state.until - state.tick),
    round: {
      n: state.phase === "reveal" ? r.n - 1 : r.n,
      stage: playing ? r.stage : -1,
      art: playing ? r.art : "",
      options: state.phase === "options" || (state.phase === "result" && inOptions(state)) ? [...r.options] : [],
      at: state.phase === "stage" || state.phase === "options" ? state.tick - r.start : -1,
      // Durante el paso solo se sabe si el otro ya ha respondido, no qué.
      replied: r.replies.map(Boolean),
      next: r.next?.art ?? "",
    },
    sides: state.sides.map((s) => ({ hp: s.hp, right: s.right, dealt: s.dealt, best: s.best, fastest: s.fastest })),
    winner: state.winner,
    reason: state.reason,
  };
}

/**
 * Estado aproximado a partir de un snapshot: lo justo para que la máquina decida
 * (modo Auto del invitado online, que no ejecuta el motor).
 * @param {string} [answerId] El Pokémon de la ronda, si la pantalla lo sabe ("" si no).
 * @param {PoolEntry[]} [pool]
 */
export function stateFromSnap(snap, answerId = "", pool = []) {
  const r = snap.round ?? { n: 1, stage: 0, art: "", options: [], at: -1, replied: [false, false] };
  const options = r.options ?? [];
  return {
    tick: snap.tick,
    seed: 0,
    phase: snap.phase,
    until: snap.tick + (snap.left ?? 0),
    pool,
    sides: snap.sides.map((s) => ({ ...s })),
    round: {
      n: r.n,
      start: snap.tick - Math.max(0, r.at),
      stage: r.stage,
      id: answerId,
      art: r.art,
      options,
      answer: answerId ? options.indexOf(answerId) : -1,
      replies: (r.replied ?? [false, false]).map((x) => (x ? { id: null, correct: false, ms: 0 } : null)),
      solved: false,
      next: null,
      recent: [],
    },
    winner: snap.winner,
    reason: snap.reason,
  };
}
