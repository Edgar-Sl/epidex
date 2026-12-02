/**
 * Motor del "Duelo de epiciclos" (puro, sin DOM ni red).
 *
 * El tiempo avanza en turnos de 0,5 s (step()). En cada turno:
 *  - Los pulsos salen solos: cada uno dura sus turnos, hace daño y da energía.
 *  - Con energía suficiente lanzas un trazo. La interfaz enseña un epiciclo
 *    girando y tocas cuando la aguja pasa por la marca: la calidad del toque
 *    (0 fallo, 1 bien, 2 perfecto) multiplica el daño (TRACE_MULT).
 *  - Guardia: cuando el rival lanza un trazo, un anillo se
 *    cierra sobre tu Pokémon; si tocas a tiempo, bloqueas. Bloqueo perfecto: no
 *    hay daño y ganas energía; bien: daño reducido; fallo: daño entero. Cada
 *    intento gasta guardia (barra de 0 a 100 que se recarga sola).
 *  - Finta: amagas un trazo (cuesta FEINT_COST). No hace daño, pero el rival no
 *    lo distingue: si bloquea, pierde guardia extra y recuperas la energía.
 *  - Se puede cambiar de Pokémon cuando quieras (luego hay que esperar
 *    SWITCH_COOLDOWN). Si uno se debilita, se elige el siguiente.
 *  - Algo de azar: daño ±8 % y golpe crítico (1 de cada 16, ×1,5).
 *  - Gana quien debilita a los tres del rival. Si se acaba el tiempo, quien
 *    tenga más Pokémon en pie (y, si empatan, más PS en porcentaje).
 *
 * Las decisiones entran como "inputs" en step(): el mismo motor sirve contra
 * la máquina (battle-ai.js) y online (el anfitrión ejecuta el motor y el
 * invitado le manda sus inputs). Misma semilla y mismos inputs: mismo combate.
 *
 * Inputs: {side: 0|1, type: "charged", move: 0|1, quality: 0|1|2, feint?: boolean}
 *         {side, type: "guard", quality: 0|1|2}
 *         {side, type: "switch", index: 0..2}
 *         {side, type: "forfeit"}
 * (En el código los trazos se llaman "charged" y los pulsos "fast".)
 */

import { effectiveness } from "./battle-data.js";

export const TICK_MS = 500;
/** Turnos que dura el anillo de guardia (y tiempo de red) antes de que golpee el trazo. */
export const GUARD_WINDOW = 4;
/** Sin guardia suficiente, el aviso del trazo dura esto. */
export const CHARGE_WARN = 2;
/** Turnos de la animación del ataque cargado. */
export const CHARGE_ANIM = 3;
/** Turnos para elegir el siguiente Pokémon tras un KO (6 s). */
export const PICK_WINDOW = 12;
/** Turnos de espera entre cambios voluntarios (12 s). */
export const SWITCH_COOLDOWN = 24;
/** Turnos de combate (sin contar pausas): 3 minutos. */
export const TIME_LIMIT = 360;
export const MAX_ENERGY = 100;
export const GUARD_MAX = 100;
/** Guardia mínima para intentar un bloqueo. */
export const GUARD_MIN = 25;
/** Lo que se recarga por turno de combate (lleno en ~25 s). */
export const GUARD_REGEN = 2;
/** Gasto de guardia por intento: [fallo, bien, perfecto]. */
export const GUARD_COST = [30, 30, 15];
/** Daño que pasa según el bloqueo: [fallo, bien, perfecto]. */
export const GUARD_PASS = [1, 0.4, 0];
/** Energía que gana quien bloquea perfecto. */
export const PARRY_ENERGY = 15;
/** Daño del trazo según el toque: [fallo, bien, perfecto]. */
export const TRACE_MULT = [0.6, 1, 1.3];
export const FEINT_COST = 20;
/** Guardia extra que pierde quien bloquea una finta. */
export const FEINT_DRAIN = 25;
export const DAMAGE_SPREAD = 0.08;
export const CRIT_CHANCE = 1 / 16;
export const CRIT_MULT = 1.5;
export const STAB = 1.2;
/** Ajuste global de daño: combates de minuto y medio o dos. */
export const DAMAGE_BONUS = 1.15;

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
 * @param {import("./battle-data.js").Move} move
 * @param {import("./battle-data.js").Fighter} defender
 * @param {boolean} [crit]
 */
export function damage(attacker, move, defender, crit = false) {
  const stab = attacker.types.includes(move.type) ? STAB : 1;
  const eff = effectiveness(move.type, defender.types);
  const raw = 0.5 * move.power * (attacker.atk / defender.def) * stab * eff * DAMAGE_BONUS * (crit ? CRIT_MULT : 1);
  return { dmg: Math.floor(raw) + 1, eff };
}

/**
 * @param {{teams: import("./battle-data.js").Fighter[][], seed?: number}} options
 */
export function createBattle({ teams, seed = 1 }) {
  if (teams.length !== 2 || teams.some((t) => !t.length)) throw new Error("Hacen falta dos equipos");
  return {
    tick: 0,
    clock: 0,
    seed: seed | 0,
    /** @type {"fight" | "charge" | "pause" | "pick" | "over"} */
    phase: "fight",
    teams,
    sides: teams.map((team) => ({
      team: team.map((f) => ({ hp: f.hp, energy: 0 })),
      active: 0,
      guard: GUARD_MAX,
      switchAt: 0,
      cd: 1,
    })),
    /** @type {{side: number, move: number, quality: number, feint: boolean, until: number, guard: number | null} | null} */
    charge: null,
    /** Trazo que espera a que acabe el otro (los dos a la vez, o lanzado durante otro). */
    queued: /** @type {{side: number, move: number, quality: number, feint: boolean} | null} */ (null),
    pauseUntil: 0,
    /** Tras la pausa, mirar si alguien se ha debilitado. */
    checkAfterPause: false,
    picks: [false, false],
    pickUntil: 0,
    /** @type {0 | 1 | null} */
    winner: null,
    /** @type {"ko" | "time" | "forfeit" | null} */
    reason: null,
  };
}

/** El Pokémon en combate de un lado: {fighter, mon}. */
export function activeOf(state, side) {
  const s = state.sides[side];
  return { fighter: state.teams[side][s.active], mon: s.team[s.active] };
}

const alive = (state, side) => state.sides[side].team.filter((m) => m.hp > 0).length;

/** Energía que cuesta: el trazo `move` o, con `feint`, una finta. */
export const traceCost = (fighter, move, feint = false) => (feint ? FEINT_COST : fighter.charged[move]?.energy ?? Infinity);

/** ¿Tiene energía para el trazo `move` (o la finta)? Sin mirar la fase. */
export function canAfford(state, side, move, feint = false) {
  const { fighter, mon } = activeOf(state, side);
  return Boolean(fighter.charged[move]) && mon.hp > 0 && mon.energy >= traceCost(fighter, move, feint);
}

/** ¿Puede lanzar ahora el trazo `move` (o la finta)? */
export function canCharge(state, side, move, feint = false) {
  return state.phase === "fight" && canAfford(state, side, move, feint);
}

/** ¿Puede intentar bloquear ahora el trazo del rival? */
export function canGuard(state, side) {
  return state.phase === "charge" && Boolean(state.charge) && state.charge.side !== side && state.charge.guard === null && state.sides[side].guard >= GUARD_MIN;
}

/** ¿Puede cambiar ahora a `index`? (en combate, con el cambio listo; o al elegir tras un KO). */
export function canSwitch(state, side, index) {
  const s = state.sides[side];
  const target = s.team[index];
  if (!target || target.hp <= 0 || index === s.active) return false;
  if (state.phase === "pick") return state.picks[side];
  return state.phase === "fight" && state.tick >= s.switchAt;
}

function end(state, winner, reason, events) {
  state.phase = "over";
  state.winner = winner;
  state.reason = reason;
  state.charge = null;
  state.queued = null;
  events.push({ type: "end", winner, reason });
}

function startCharge(state, side, { move, quality, feint }, events) {
  const { mon, fighter } = activeOf(state, side);
  mon.energy -= traceCost(fighter, move, feint);
  const guardable = state.sides[1 - side].guard >= GUARD_MIN;
  state.phase = "charge";
  state.charge = { side, move, quality, feint, until: state.tick + (guardable ? GUARD_WINDOW : CHARGE_WARN), guard: guardable ? null : -1 };
  // La finta no se anuncia: el rival ve un trazo como cualquier otro.
  events.push({ type: "chargeStart", side, move, guardable });
}

function resolveCharge(state, events) {
  const { side, move, quality, feint, guard } = /** @type {NonNullable<typeof state.charge>} */ (state.charge);
  const atk = activeOf(state, side);
  const def = activeOf(state, 1 - side);
  const defSide = state.sides[1 - side];
  const guarded = guard !== null && guard >= 0;
  if (guarded) defSide.guard = Math.max(0, defSide.guard - GUARD_COST[guard]);
  let dmg = 0;
  let eff = 1;
  let crit = false;
  if (feint) {
    if (guarded) {
      defSide.guard = Math.max(0, defSide.guard - FEINT_DRAIN);
      atk.mon.energy = Math.min(MAX_ENERGY, atk.mon.energy + FEINT_COST);
    }
  } else {
    const m = atk.fighter.charged[move];
    crit = random(state) < CRIT_CHANCE;
    const spread = 1 + (random(state) * 2 - 1) * DAMAGE_SPREAD;
    const hit = damage(atk.fighter, m, def.fighter, crit);
    eff = hit.eff;
    const pass = guarded ? GUARD_PASS[guard] : 1;
    dmg = pass === 0 ? 0 : Math.max(1, Math.round(hit.dmg * TRACE_MULT[quality] * spread * pass));
    if (guarded && guard === 2) def.mon.energy = Math.min(MAX_ENERGY, def.mon.energy + PARRY_ENERGY);
  }
  def.mon.hp = Math.max(0, def.mon.hp - dmg);
  events.push({ type: "charged", side, move, dmg, eff, crit: crit && dmg > 0, quality, feint, guard: guarded ? guard : null, hp: def.mon.hp });
  state.charge = null;
  state.phase = "pause";
  state.pauseUntil = state.tick + CHARGE_ANIM;
  state.checkAfterPause = true;
}

/** Tras daño: KOs, fin del combate o a elegir el siguiente. Devuelve true si hay que parar. */
function checkFaints(state, events) {
  const down = [0, 1].filter((side) => activeOf(state, side).mon.hp <= 0 && !state.picks[side]);
  if (!down.length) return false;
  for (const side of down) events.push({ type: "faint", side, index: state.sides[side].active });
  const out = [0, 1].map((side) => alive(state, side) === 0);
  if (out[0] || out[1]) {
    end(state, out[0] && out[1] ? null : out[0] ? 1 : 0, "ko", events);
    return true;
  }
  state.queued = null;
  state.phase = "pick";
  state.picks = [0, 1].map((side) => down.includes(side));
  state.pickUntil = state.tick + PICK_WINDOW;
  events.push({ type: "pick", sides: down });
  return true;
}

function doSwitch(state, side, index, forced, events) {
  const s = state.sides[side];
  s.active = index;
  s.cd = 1;
  if (!forced) s.switchAt = state.tick + SWITCH_COOLDOWN;
  events.push({ type: "switch", side, index, forced });
}

function finishPicks(state, events) {
  for (const side of [0, 1]) {
    if (!state.picks[side]) continue;
    const next = state.sides[side].team.findIndex((m) => m.hp > 0);
    doSwitch(state, side, next, true, events);
  }
  state.picks = [false, false];
  for (const s of state.sides) s.cd = 2;
  state.phase = "pause";
  state.pauseUntil = state.tick + 2;
  state.checkAfterPause = false;
}

function applyInput(state, input, events) {
  const side = input?.side;
  if (side !== 0 && side !== 1) return;
  switch (input.type) {
    case "forfeit":
      if (state.phase !== "over") end(state, 1 - side, "forfeit", events);
      return;
    case "guard":
      if (canGuard(state, side)) {
        state.charge.guard = Math.max(0, Math.min(2, Number(input.quality) | 0));
      }
      return;
    case "switch": {
      const index = Number(input.index);
      if (!canSwitch(state, side, index)) return;
      if (state.phase === "pick") {
        const s = state.sides[side];
        s.active = index;
        state.picks[side] = false;
        events.push({ type: "switch", side, index, forced: true });
        // Si el otro también elegía, aún no se sigue (finishPicks lo hace al acabar).
        if (!state.picks[0] && !state.picks[1]) finishPicks(state, events);
        return;
      }
      doSwitch(state, side, index, false, events);
      return;
    }
    case "charged": {
      const trace = { side, move: Number(input.move) === 1 ? 1 : 0, quality: Math.max(0, Math.min(2, Number(input.quality) | 0)), feint: Boolean(input.feint) };
      if (state.phase === "fight") {
        if (canAfford(state, side, trace.move, trace.feint)) startCharge(state, side, trace, events);
      } else if ((state.phase === "charge" || state.phase === "pause") && !state.queued && state.charge?.side !== side && canAfford(state, side, trace.move, trace.feint)) {
        // Lanzado mientras el rival trazaba: sale en cuanto acabe el suyo.
        state.queued = trace;
      }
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

  // Trazos a la vez: primero el más rápido.
  const charged = inputs.filter((i) => i?.type === "charged");
  if (charged.length === 2 && charged[0].side !== charged[1].side && state.phase === "fight") {
    const [a, b] = charged.map((i) => ({ ...i, speed: activeOf(state, i.side).fighter.speed }));
    const [first, second] = a.speed > b.speed || (a.speed === b.speed && random(state) < 0.5) ? [a, b] : [b, a];
    applyInput(state, first, events);
    applyInput(state, second, events); // queda en espera (fase "charge")
    for (const input of inputs) if (input?.type !== "charged") applyInput(state, input, events);
  } else {
    for (const input of inputs) applyInput(state, input, events);
  }
  if (state.phase === "over") return events;

  switch (state.phase) {
    case "charge":
      if (state.charge && ((state.charge.guard !== null && state.charge.guard >= 0) || state.tick >= state.charge.until)) resolveCharge(state, events);
      break;
    case "pause":
      if (state.tick >= state.pauseUntil) {
        if (state.checkAfterPause) {
          state.checkAfterPause = false;
          if (checkFaints(state, events)) break;
        }
        const q = state.queued;
        state.queued = null;
        state.phase = "fight";
        if (q && canCharge(state, q.side, q.move, q.feint)) startCharge(state, q.side, q, events);
      }
      break;
    case "pick":
      if (state.tick >= state.pickUntil) finishPicks(state, events);
      break;
    case "fight":
      fight(state, events);
      break;
    default:
  }
  return events;
}

function fight(state, events) {
  state.clock += 1;
  for (const s of state.sides) s.guard = Math.min(GUARD_MAX, s.guard + GUARD_REGEN);
  // Ataques rápidos: se calculan los dos y después se aplican (a la vez).
  const hits = [];
  for (const side of [0, 1]) {
    const s = state.sides[side];
    s.cd -= 1;
    if (s.cd > 0) continue;
    const atk = activeOf(state, side);
    const def = activeOf(state, 1 - side);
    s.cd = atk.fighter.fast.turns;
    const crit = random(state) < CRIT_CHANCE;
    const base = damage(atk.fighter, atk.fighter.fast, def.fighter, crit);
    const dmg = Math.max(1, Math.round(base.dmg * (1 + (random(state) * 2 - 1) * DAMAGE_SPREAD)));
    const eff = base.eff;
    hits.push({ side, dmg, eff, crit, atk, def });
  }
  for (const { side, dmg, eff, crit, atk, def } of hits) {
    def.mon.hp = Math.max(0, def.mon.hp - dmg);
    atk.mon.energy = Math.min(MAX_ENERGY, atk.mon.energy + atk.fighter.fast.energy);
    events.push({ type: "fast", side, dmg, eff, crit, hp: def.mon.hp });
  }
  if (checkFaints(state, events)) return;
  if (state.clock >= TIME_LIMIT) {
    const score = (side) => {
      const team = state.sides[side].team;
      return alive(state, side) * 1000 + team.reduce((sum, m, i) => sum + m.hp / state.teams[side][i].hp, 0);
    };
    const [a, b] = [score(0), score(1)];
    end(state, Math.abs(a - b) < 1e-9 ? null : a > b ? 0 : 1, "time", events);
  }
}

/**
 * Lo que se ve del combate (para pintarlo o mandarlo por la red): pequeño y sin
 * los datos fijos de los equipos.
 */
export function snapshot(state) {
  return {
    tick: state.tick,
    phase: state.phase,
    timeLeft: Math.max(0, TIME_LIMIT - state.clock),
    sides: state.sides.map((s) => ({
      active: s.active,
      guard: Math.round(s.guard),
      switchIn: Math.max(0, s.switchAt - state.tick),
      team: s.team.map((m) => [m.hp, m.energy]),
    })),
    charge: state.charge
      ? { side: state.charge.side, move: state.charge.move, left: Math.max(0, state.charge.until - state.tick), decided: state.charge.guard !== null }
      : null,
    picks: state.phase === "pick" ? [...state.picks] : [false, false],
    pickLeft: state.phase === "pick" ? Math.max(0, state.pickUntil - state.tick) : 0,
    winner: state.winner,
    reason: state.reason,
  };
}

/**
 * Estado aproximado a partir de un snapshot y los equipos: lo justo para que la
 * máquina decida (modo Auto del invitado online, que no ejecuta el motor).
 */
export function stateFromSnap(snap, teams) {
  return {
    tick: snap.tick,
    clock: TIME_LIMIT - snap.timeLeft,
    seed: 0,
    phase: snap.phase,
    teams,
    sides: snap.sides.map((s) => ({
      team: s.team.map(([hp, energy]) => ({ hp, energy })),
      active: s.active,
      guard: s.guard,
      switchAt: snap.tick + s.switchIn,
      cd: 1,
    })),
    charge: snap.charge ? { side: snap.charge.side, move: snap.charge.move, quality: 1, feint: false, until: snap.tick + snap.charge.left, guard: snap.charge.decided ? -1 : null } : null,
    queued: null,
    pauseUntil: 0,
    checkAfterPause: false,
    picks: snap.picks,
    pickUntil: snap.tick + snap.pickLeft,
    winner: snap.winner,
    reason: snap.reason,
  };
}
