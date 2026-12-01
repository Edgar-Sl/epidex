/**
 * Amigos (funciones puras, sin DOM ni red): códigos, rachas y regalos.
 *
 * Datos de cada amigo: lo que devuelve friends_overview() (supabase/schema.sql).
 */

import { GENERATION_RANGES } from "./dex.js";
import { previousDate } from "./stats.js";

/** Caracteres de los códigos de amigo (sin 0/O ni 1/I/L, que se confunden). */
const CODE_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/;

/** Pegatinas del regalo diario (las mismas que acepta el servidor). */
export const STICKERS = ["hi", "cheer", "fire", "win", "gg"];

/**
 * Código de amigo a partir de lo que se pegue: el código ("abcd-2345"), o un
 * enlace con ?amigo=…  Devuelve null si no hay un código válido.
 * @param {string} input
 */
export function parseFriendCode(input) {
  const text = String(input ?? "").trim();
  const fromUrl = /[?&#]amigo=([\w-]+)/i.exec(text)?.[1];
  const code = (fromUrl ?? text).replace(/[\s-]/g, "").toUpperCase();
  return CODE_RE.test(code) ? code : null;
}

/** "ABCD2345" -> "ABCD-2345" (para leerlo y dictarlo). */
export const formatFriendCode = (code) => (code ? `${code.slice(0, 4)}-${code.slice(4)}` : "");

/**
 * Días seguidos (acabando hoy o ayer) en que se cumple `ok(fecha)`.
 * Si hoy aún no se cumple, la racha sigue viva desde ayer.
 */
function streakUntil(today, ok) {
  let day = ok(today) ? today : previousDate(today);
  let n = 0;
  while (ok(day)) {
    n += 1;
    day = previousDate(day);
  }
  return n;
}

/**
 * Racha de amistad: días seguidos en que os habéis enviado regalo los dos.
 * @param {{mine: boolean, day: string}[]} gifts
 * @param {string} today
 */
export function friendStreak(gifts, today) {
  const mine = new Set(gifts.filter((g) => g.mine).map((g) => g.day));
  const theirs = new Set(gifts.filter((g) => !g.mine).map((g) => g.day));
  return streakUntil(today, (d) => mine.has(d) && theirs.has(d));
}

/**
 * Cómo va el regalo de hoy con un amigo.
 * @returns {{sent: string | null, received: string | null, streak: number, atRisk: boolean}}
 *   sent/received: la pegatina de hoy (o null). atRisk: hay racha y hoy aún no
 *   está completa (si no se envían los dos, mañana se pierde).
 */
export function giftState(gifts, today) {
  const sent = gifts.find((g) => g.mine && g.day === today)?.sticker ?? null;
  const received = gifts.find((g) => !g.mine && g.day === today)?.sticker ?? null;
  const streak = friendStreak(gifts, today);
  return { sent, received, streak, atRisk: streak > 0 && !(sent && received) };
}

/**
 * Racha de juego de un amigo: días seguidos con al menos una partida.
 * @param {string[]} days Fechas con partida.
 */
export function playStreak(days, today) {
  const set = new Set(days);
  return streakUntil(today, (d) => set.has(d));
}

/** Capturados por generación (índice 0 = Gen I) a partir de los ids. */
export function caughtByGeneration(ids) {
  const counts = GENERATION_RANGES.map(() => 0);
  for (const id of ids) {
    const n = Number(id);
    const gen = GENERATION_RANGES.findIndex(([from, to]) => n >= from && n <= to);
    if (gen >= 0) counts[gen] += 1;
  }
  return counts;
}

/** Regalos recibidos hoy que aún no se han visto (para el aviso del botón). */
export function unseenGifts(friends, today, seen) {
  let n = 0;
  for (const f of friends) {
    const got = f.gifts?.find((g) => !g.mine && g.day === today);
    if (got && !seen.has(`${f.id}:${today}`)) n += 1;
  }
  return n;
}
