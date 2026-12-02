/**
 * La máquina que juega (pura, sin DOM): decide los inputs de un lado del
 * combate en cada turno. La usan el rival de los entrenamientos, el equipo de
 * un amigo cuando no está conectado y el modo "Auto" del jugador.
 *
 * Niveles: "easy" (tarda en reaccionar y falla toques), "normal" y "hard"
 * (toca casi siempre bien, bloquea con cabeza, finta y cambia de Pokémon).
 * La calidad de sus toques sale al azar según el nivel (TOUCH).
 */

import { effectiveness } from "./battle-data.js";
import { FEINT_COST, GUARD_MIN, activeOf, canCharge, canGuard, canSwitch, damage } from "./battle.js";

const LEVELS = {
  easy: { think: 0.35, guard: 0.45, switches: false, feint: 0 },
  normal: { think: 0.7, guard: 0.8, switches: true, feint: 0.1 },
  hard: { think: 1, guard: 1, switches: true, feint: 0.22 },
};

/** Probabilidad de [perfecto, bien] en cada toque (lo que queda es fallo). */
const TOUCH = { easy: [0.12, 0.48], normal: [0.3, 0.5], hard: [0.45, 0.45] };

function touch(level, rand) {
  const [p, g] = TOUCH[level] ?? TOUCH.normal;
  const r = rand();
  return r < p ? 2 : r < p + g ? 1 : 0;
}

/**
 * Lo bien que le va a `a` contra `b` (positivo: ventaja). Mira la eficacia de
 * los ataques de cada uno contra el otro y lo fuerte que es cada uno.
 * @param {import("./battle-data.js").Fighter} a
 * @param {import("./battle-data.js").Fighter} b
 */
export function matchup(a, b) {
  const best = (f, target) =>
    Math.max(
      effectiveness(f.fast.type, target.types),
      ...f.charged.map((m) => effectiveness(m.type, target.types)),
    );
  const offense = Math.log2(best(a, b)) - Math.log2(best(b, a));
  const bulk = Math.log2((a.atk * a.def * a.hp) / (b.atk * b.def * b.hp));
  return offense + bulk * 0.6;
}

/** El mejor Pokémon vivo (y que no sea el que está) contra el rival en combate. */
export function bestPick(state, side) {
  const foe = activeOf(state, 1 - side).fighter;
  const s = state.sides[side];
  let best = -1;
  let score = -Infinity;
  s.team.forEach((m, i) => {
    if (m.hp <= 0 || i === s.active) return;
    const value = matchup(state.teams[side][i], foe) + (m.hp / state.teams[side][i].hp) * 0.5;
    if (value > score) {
      score = value;
      best = i;
    }
  });
  return { index: best, score };
}

/**
 * Inputs de la máquina para `side` en este turno.
 * @param {ReturnType<import("./battle.js").createBattle>} state
 * @param {0 | 1} side
 * @param {"easy" | "normal" | "hard"} [level]
 * @param {() => number} [rand] Aleatoriedad propia (no la del combate, para no cambiarlo).
 */
export function aiInputs(state, side, level = "normal", rand = Math.random) {
  const cfg = LEVELS[level] ?? LEVELS.normal;
  const me = state.sides[side];
  const foeSide = state.sides[1 - side];

  // Elegir tras un KO: al momento (la máquina no hace esperar).
  if (state.phase === "pick") {
    if (!state.picks[side]) return [];
    const { index } = bestPick(state, side);
    const fallback = me.team.findIndex((m) => m.hp > 0);
    return [{ side, type: "switch", index: index >= 0 ? index : fallback }];
  }

  // ¿Bloquear el trazo del rival? (no sabe si es una finta)
  if (state.phase === "charge" && state.charge && state.charge.side !== side && state.charge.guard === null) {
    if (!canGuard(state, side)) return [];
    const atk = activeOf(state, 1 - side);
    const def = activeOf(state, side);
    const { dmg } = damage(atk.fighter, atk.fighter.charged[state.charge.move], def.fighter);
    const share = dmg / Math.max(1, def.mon.hp);
    // Lo que mata o quita mucho se bloquea; lo flojo, menos (para no gastar guardia).
    const wants = share >= 1 || share > 0.4 || (me.guard > 70 && share > 0.2);
    if (rand() > cfg.guard ? rand() < 0.5 : wants) return [{ side, type: "guard", quality: touch(level, rand) }];
    return [];
  }
  if (state.phase !== "fight") return [];
  if (rand() > cfg.think) return []; // reacción más lenta

  const { fighter, mon } = activeOf(state, side);
  const foe = activeOf(state, 1 - side);

  // Cambiar si el enfrentamiento es muy malo y hay alguien mejor.
  if (cfg.switches && state.tick >= me.switchAt && mon.hp / fighter.hp > 0.3 && rand() < 0.25) {
    const now = matchup(fighter, foe.fighter);
    const { index, score } = bestPick(state, side);
    if (index >= 0 && now < -0.9 && score > now + 1 && canSwitch(state, side, index)) {
      return [{ side, type: "switch", index }];
    }
  }

  // Trazos.
  const options = fighter.charged
    .map((m, i) => ({ i, m, ...damage(fighter, m, foe.fighter) }))
    .filter(({ i }) => canCharge(state, side, i));
  const trace = (i) => [{ side, type: "charged", move: i, quality: touch(level, rand) }];
  // Finta: cuando el rival tiene guardia para bloquear y sobra energía.
  if (cfg.feint && foeSide.guard >= GUARD_MIN && mon.energy >= FEINT_COST + 35 && rand() < cfg.feint * 0.25) {
    return [{ side, type: "charged", move: 1, quality: 1, feint: true }];
  }
  if (!options.length) return [];
  const strongest = [...fighter.charged].sort((a, b) => damage(fighter, b, foe.fighter).dmg - damage(fighter, a, foe.fighter).dmg)[0];
  const kills = options.filter((o) => o.dmg >= foe.mon.hp);
  if (kills.length && foeSide.guard < GUARD_MIN) return trace(kills[0].i);
  // Con el rival sin guardia, el más fuerte que tenga.
  const best = options.find((o) => o.m === strongest);
  if (best) return trace(best.i);
  // Si va a caer pronto, o la energía está llena, que no se la lleve a la tumba.
  const danger = mon.hp / fighter.hp < 0.25;
  if (danger || foeSide.guard < GUARD_MIN || mon.energy >= 100 - fighter.fast.energy) {
    const top = options.sort((a, b) => b.dmg - a.dmg)[0];
    return trace(top.i);
  }
  return [];
}
