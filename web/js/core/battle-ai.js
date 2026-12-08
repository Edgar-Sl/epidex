/**
 * La máquina que juega (pura, sin DOM): decide los inputs de un lado del
 * combate en cada turno. La usan el rival de los entrenamientos y el modo
 * "Auto" del jugador.
 *
 * En cada paso "piensa" un rato y responde una vez: con más círculos, más
 * fácil lo reconoce (KNOW, por nivel y paso). Si no lo reconoce, a veces
 * prueba suerte con otro y a veces pasa. En las opciones casi siempre acierta.
 */

import { CIRCLES, TICK_MS } from "./battle.js";

/**
 * Por nivel: probabilidad de reconocerlo en cada paso (6, 10, 16, 24, 40 y 64
 * círculos), de acertar con las opciones, cuánto piensa como mínimo (ms) y la
 * probabilidad de responder en cada turno a partir de ahí.
 */
export const LEVELS = {
  easy: { know: [0.02, 0.06, 0.15, 0.3, 0.5, 0.65], options: 0.7, think: 6000, rate: 0.06 },
  normal: { know: [0.05, 0.14, 0.3, 0.5, 0.72, 0.85], options: 0.85, think: 4500, rate: 0.08 },
  hard: { know: [0.1, 0.24, 0.45, 0.66, 0.85, 0.95], options: 0.95, think: 3000, rate: 0.1 },
};

/**
 * Inputs de la máquina para `side` en este turno.
 * @param {ReturnType<import("./battle.js").createBattle>} state
 * @param {0 | 1} side
 * @param {"easy" | "normal" | "hard"} [level]
 * @param {() => number} [rand] Aleatoriedad propia (no la del combate, para no cambiarlo).
 */
export function aiInputs(state, side, level = "normal", rand = Math.random) {
  const cfg = LEVELS[level] ?? LEVELS.normal;
  const r = state.round;
  if ((state.phase !== "stage" && state.phase !== "options") || r.replies[side]) return [];
  const elapsed = (state.tick - r.start) * TICK_MS;
  const options = state.phase === "options";
  const think = options ? cfg.think / 2 : cfg.think;
  if (elapsed < think || rand() > cfg.rate * (options ? 2 : 1)) return [];
  const ms = elapsed;

  if (options) {
    if (!r.options.length) return [];
    let choice = r.answer;
    if (choice < 0 || rand() > cfg.options) {
      const wrong = r.options.map((_, i) => i).filter((i) => i !== r.answer);
      choice = wrong[Math.floor(rand() * wrong.length)];
    }
    return [{ side, type: "choice", choice, ms }];
  }

  const stage = Math.min(r.stage, CIRCLES.length - 1);
  if (r.id && rand() < cfg.know[stage]) return [{ side, type: "guess", id: r.id, ms }];
  // No lo reconoce: con pocos círculos suele pasar; con muchos, prueba suerte.
  const pool = state.pool ?? [];
  if (pool.length && rand() < 0.25 + stage * 0.1) {
    let other = pool[Math.floor(rand() * pool.length)];
    if (other.id === r.id) other = pool[(pool.indexOf(other) + 1) % pool.length];
    return [{ side, type: "guess", id: other.id, ms }];
  }
  return [{ side, type: "pass" }];
}
