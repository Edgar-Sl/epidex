/**
 * La máquina que juega (pura, sin DOM): decide los inputs de un lado del
 * combate en cada turno. La usan el rival de los entrenamientos, el equipo de
 * un amigo cuando no está conectado y el modo "Auto" del jugador.
 *
 * En cada silueta espera un poco (según el nivel) y, a partir de ahí, en cada
 * turno puede "reconocerla" y contestar. Cuanto más ha esperado, más acierta.
 * "easy" tarda y falla a menudo; "hard" contesta pronto y casi siempre bien,
 * cambia de Pokémon con cabeza y arma el Súper en cuanto puede.
 */

import { effectiveness } from "./battle-data.js";
import { GUESS_MS, TICK_MS, activeOf, canSuper, canSwitch } from "./battle.js";

/**
 * Por nivel: desde cuándo puede contestar (ms), probabilidad de contestar en
 * cada turno a partir de ahí y de acertar al principio (sube con el tiempo).
 */
export const LEVELS = {
  easy: { from: 3800, rate: 0.09, accuracy: 0.55, switches: false, superChance: 0.5 },
  normal: { from: 2600, rate: 0.13, accuracy: 0.7, switches: true, superChance: 0.85 },
  hard: { from: 1700, rate: 0.17, accuracy: 0.82, switches: true, superChance: 1 },
};

/**
 * Lo bien que le va a `a` contra `b` (positivo: ventaja). Mira la eficacia de
 * los ataques de cada uno contra el otro y lo fuerte que es cada uno.
 * @param {import("./battle-data.js").Fighter} a
 * @param {import("./battle-data.js").Fighter} b
 */
export function matchup(a, b) {
  const best = (f, target) => Math.max(...f.charged.map((m) => effectiveness(m.type, target.types)));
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
  const out = [];

  // Elegir tras un KO: al momento (la máquina no hace esperar).
  if (state.phase === "pick") {
    if (!state.picks[side]) return out;
    const { index } = bestPick(state, side);
    const fallback = me.team.findIndex((m) => m.hp > 0);
    return [{ side, type: "switch", index: index >= 0 ? index : fallback }];
  }

  // Súper: armarlo (los flojos, a veces se les olvida un rato).
  if (canSuper(state, side) && rand() < cfg.superChance) out.push({ side, type: "super" });

  // Preparados: cambiar si el enfrentamiento es muy malo y hay alguien mejor.
  if (state.phase === "ready" && cfg.switches && !me.switched && rand() < 0.3) {
    const { fighter, mon } = activeOf(state, side);
    const foe = activeOf(state, 1 - side).fighter;
    const now = matchup(fighter, foe);
    const { index, score } = bestPick(state, side);
    if (index >= 0 && now < -0.9 && score > now + 1 && mon.hp / fighter.hp > 0.25 && canSwitch(state, side, index)) {
      out.push({ side, type: "switch", index });
    }
  }

  // Silueta: contestar cuando la "reconoce".
  const r = state.round;
  if (state.phase === "guess" && !r.answered[side] && r.options.length) {
    const elapsed = (state.tick - r.start) * TICK_MS;
    if (elapsed >= cfg.from && rand() < cfg.rate) {
      const accuracy = cfg.accuracy + (1 - cfg.accuracy) * Math.min(1, elapsed / GUESS_MS) * 0.8;
      let choice;
      if (r.answer >= 0 && rand() < accuracy) choice = r.answer;
      else {
        const wrong = r.options.map((_, i) => i).filter((i) => i !== r.answer);
        choice = wrong[Math.floor(rand() * wrong.length)];
      }
      out.push({ side, type: "answer", choice, ms: elapsed });
    }
  }
  return out;
}
