/**
 * Combates en Supabase: tu equipo, retos a amigos, buscar rival, resultados,
 * ranking y el canal en directo de cada combate. Las reglas (quién puede qué)
 * están en supabase/schema.sql, sección "Combates y ranking".
 *
 * Datos de combate (data/battle.json) y nombres de los Pokémon: se descargan
 * una vez, al abrir "Combate" por primera vez.
 */

import { client, state } from "./cloud.js";
import { SITE } from "./config.js";
import { battleIndex } from "../core/battle-data.js";
import { dateInTimeZone, dateOverride } from "../core/dates.js";
import { dailyCup } from "../core/league.js";

async function rpc(name, args) {
  const sb = await client();
  const { data, error } = await sb.rpc(name, args);
  if (error) throw error;
  return data;
}

// ---- Datos ---------------------------------------------------------------------

let dataPromise = null;

/** @returns {Promise<{index: Map<string, any>, names: Map<string, string>, cup: {date: string, id: string, types: string[]} | null}>} */
export function loadBattleData() {
  dataPromise ??= Promise.all([
    fetch(`${SITE.dataDir}/battle.json`).then((r) => {
      if (!r.ok) throw new Error(`battle.json: ${r.status}`);
      return r.json();
    }),
    fetch(`${SITE.dataDir}/all/answers.json`).then((r) => r.json()),
    fetch(`${SITE.dataDir}/all/schedule.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]).then(([battle, answers, schedule]) => {
    const index = battleIndex(battle);
    const today = schedule ? dateOverride() ?? dateInTimeZone(schedule.timezone) : null;
    return {
      index,
      names: new Map(answers.answers.map((a) => [a.id, a.name])),
      cup: today ? dailyCup(schedule, today, index) : null,
      /** Dibujos del diario de hoy y de la próxima semana: no salen en el Duelo (no destripar). */
      upcoming: new Set(today ? schedule.days.filter((d) => d.date >= today).slice(0, 8).map((d) => d.puzzle) : []),
    };
  });
  dataPromise.catch(() => {
    dataPromise = null; // que se pueda reintentar
  });
  return dataPromise;
}

// ---- Equipo (en este navegador y, con cuenta, en el servidor) --------------------

const TEAM_KEY = "epidex:battle-team";

export function readLocalTeam() {
  try {
    return JSON.parse(window.localStorage.getItem(TEAM_KEY) ?? "null");
  } catch {
    return null;
  }
}

export function writeLocalTeam(ids) {
  try {
    window.localStorage.setItem(TEAM_KEY, JSON.stringify(ids));
  } catch {
    // Sin almacenamiento: el equipo dura lo que la visita.
  }
}

/** Tu equipo y si sales en el ranking global, según el servidor. */
export async function serverProfile() {
  const sb = await client();
  const { data, error } = await sb.from("profiles").select("team, ranked").eq("id", state.user.id).single();
  if (error) throw error;
  return data;
}

export const saveServerTeam = (ids) => rpc("set_team", { p_team: ids });

export async function setRanked(ranked) {
  const sb = await client();
  const { error } = await sb.from("profiles").update({ ranked }).eq("id", state.user.id);
  if (error) throw error;
}

// ---- Combates -------------------------------------------------------------------

export const challengeFriend = (id) => rpc("challenge_friend", { p_friend: id });
export const answerChallenge = (id, accept) => rpc("answer_challenge", { p_battle: id, p_accept: accept });
export const cancelChallenge = (id) => rpc("cancel_challenge", { p_battle: id });
export const battleInbox = () => rpc("battle_inbox");
export const battleInfo = (id) => rpc("battle_info", { p_battle: id });
export const findMatch = () => rpc("find_match");
export const leaveQueue = () => rpc("leave_queue");
/** @param {"p1" | "p2" | "draw"} result */
export const reportBattle = (id, result) => rpc("report_battle", { p_battle: id, p_result: result });
export const recordTeamWin = (friendId) => rpc("record_team_win", { p_friend: friendId });
export const heartbeat = () => rpc("heartbeat");

/**
 * @param {"league" | "caught" | "streak" | "wins"} kind
 * @param {"friends" | "global"} scope
 */
export const setUsername = (name) => rpc("set_username", { p_username: name });

export const leaderboard = (kind, scope) => rpc("leaderboard", { p_kind: kind, p_scope: scope });

/**
 * Avisa al momento de cambios en tus combates (retos que te llegan, el tuyo
 * aceptado o rechazado). Devuelve una función para dejar de escuchar.
 * @param {(row: any) => void} onChange
 */
export async function watchBattles(onChange) {
  const sb = await client();
  const uid = state.user?.id;
  if (!uid) return () => {};
  const channel = sb.channel(`battles-of-${uid}`);
  for (const column of ["p1", "p2"]) {
    channel.on("postgres_changes", { event: "*", schema: "public", table: "battles", filter: `${column}=eq.${uid}` }, (payload) => onChange(payload.new));
  }
  channel.subscribe();
  return () => sb.removeChannel(channel);
}

/**
 * Canal en directo de un combate (Realtime Broadcast). Solo lo conocen sus dos
 * jugadores: el id del combate es aleatorio y solo ellos pueden leerlo.
 * @param {string} battleId
 * @param {(type: string, payload: any) => void} onMessage
 * @returns {Promise<{send: (type: string, payload?: any) => void, close: () => void}>}
 */
export async function openChannel(battleId, onMessage) {
  const sb = await client();
  const channel = sb.channel(`battle-${battleId}`, { config: { broadcast: { self: false, ack: false } } });
  channel.on("broadcast", { event: "m" }, ({ payload }) => {
    if (payload && typeof payload.type === "string") onMessage(payload.type, payload.data);
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("realtime timeout")), 10000);
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        clearTimeout(timer);
        resolve(undefined);
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        clearTimeout(timer);
        reject(new Error(`realtime ${status}`));
      }
    });
  });
  return {
    send(type, data) {
      channel.send({ type: "broadcast", event: "m", payload: { type, data } });
    },
    close() {
      sb.removeChannel(channel);
    },
  };
}

// ---- EpiBot (solo en este navegador: no cuenta para el ranking) -------------

const BOT_KEY = "epidex:battle-bot";

/** Veces que le has ganado a EpiBot. */
export function loadBotWins() {
  try {
    return Math.max(0, Number(JSON.parse(window.localStorage.getItem(BOT_KEY) ?? "{}").wins) || 0);
  } catch {
    return 0;
  }
}

export function saveBotWins(wins) {
  try {
    window.localStorage.setItem(BOT_KEY, JSON.stringify({ wins }));
  } catch {
    // Sin almacenamiento: vale para esta visita.
  }
}
