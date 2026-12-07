/**
 * "Combate": tu equipo, contra quién combatir y el ranking.
 *
 *   Combatir  entrenamiento contra la máquina (fácil, normal, difícil), buscar
 *             rival online al azar y tus amigos: retarlos en directo o luchar
 *             contra su equipo (lo lleva la máquina) si no están.
 *   Equipo    elige 3 de los Pokémon que has capturado (o de los de siempre).
 *   Ranking   capturados, racha y combates ganados, entre amigos o de todos.
 *
 * También avisa de los retos que te llegan (watch()) y mantiene tu "en línea".
 * Se carga la primera vez que hace falta (import dinámico desde main.js).
 */

import * as api from "../app/battle-api.js";
import { GuestSession, HostSession, LocalSession } from "../app/battle-session.js";
import * as cloud from "../app/cloud.js";
import { friendsOverview } from "../app/friends-api.js";
import { TEAM_SIZE, moveName, typeName } from "../core/battle-data.js";
import { BOT_AVATAR, BOT_MAX_LEVEL, availableIds, botTeam, cleanTeam, cpuTeam, defaultTeam, fightersOf, teamCp } from "../core/battle-team.js";
import { duelPool } from "../core/battle.js";
import { TIERS, tierOf } from "../core/league.js";
import { avatarEl } from "./account-view.js";
import { createBattleView } from "./battle-view.js";
import { h } from "./dom.js";

const typeVar = (type) => `--type: var(--t-${type})`;
const LEVELS = ["easy", "normal", "hard"];
const RANK_KINDS = ["caught", "league"];
const INVITE_MS = 110000;

function icon(id) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", `#${id}`);
  svg.append(use);
  return svg;
}

function button(props, children, onClick) {
  const el = h("button", { type: "button", ...props }, ...[].concat(children));
  if (onClick) el.addEventListener("click", onClick);
  return el;
}

const errCode = (e) => e?.code ?? "";

/**
 * @param {Object} o
 * @param {HTMLDialogElement} o.dialog
 * @param {HTMLElement} o.body
 * @param {HTMLDialogElement} o.battleDialog
 * @param {HTMLElement} o.battleRoot
 * @param {HTMLDialogElement} o.inviteDialog
 * @param {HTMLElement} o.inviteBody
 * @param {(key: string, values?: object) => string} o.t
 * @param {"es" | "en"} o.lang
 * @param {string} o.dataDir
 * @param {(m: string, opts?: object) => void} o.toast
 * @param {() => any} o.getDex
 * @param {() => void} o.openAccount
 */
export function createBattleHub({ dialog, body, battleDialog, battleRoot, inviteDialog, inviteBody, t, lang, dataDir, toast, getDex, openAccount }) {
  const view = createBattleView({ dialog: battleDialog, root: battleRoot, t, lang, dataDir });

  /** @type {"fight" | "team" | "rank"} */
  let tab = "fight";
  let data = null; // {index, names}
  let loadError = false;
  let team = [];
  let available = [];
  let serverChecked = false;
  let saveTimer = 0;
  let friends = null;
  let friendsError = false;
  let filter = "";
  let sort = "cp";
  let rankKind = "caught";
  /** Editando el @usuario (en la pestaña Ranking). */
  let editingUser = false;
  let userError = "";
  let rankScope = "friends";
  let rank = null;
  let rankError = false;
  let ranked = true;
  /** Reto mío que espera respuesta: {id, friend, until}. */
  let waiting = null;
  /** Buscando rival online: {since}. */
  let searching = null;
  let inBattle = false;

  const signedIn = () => cloud.state.status === "signed-in";
  const nameOf = (id) => data?.names.get(id) ?? `#${id}`;
  const me = () => ({ name: cloud.state.profile?.name ?? t("btYou"), avatar: cloud.state.profile?.avatar ?? null });

  // ---- Datos y equipo -------------------------------------------------------------

  async function ensureData() {
    if (data) return data;
    try {
      data = await api.loadBattleData();
      loadError = false;
      refreshAvailable();
    } catch (error) {
      console.warn("Sin datos de combate:", error);
      loadError = true;
    }
    return data;
  }

  function refreshAvailable() {
    if (!data) return;
    available = availableIds(getDex(), data.index);
    const saved = cleanTeam(team.length ? team : api.readLocalTeam(), available);
    team = saved.length ? saved : defaultTeam(available, data.index);
  }

  /** Con cuenta: el equipo del servidor manda (puede venir de otro dispositivo). */
  async function syncServerTeam() {
    if (!signedIn() || serverChecked || !data) return;
    try {
      const profile = await api.serverProfile();
      serverChecked = true;
      ranked = profile?.ranked ?? true;
      const server = cleanTeam(profile?.team, available);
      if (server.length) {
        team = server;
        api.writeLocalTeam(team);
      } else if (team.length) {
        await api.saveServerTeam(team);
      }
    } catch (error) {
      console.warn("No se pudo leer el equipo:", error);
    }
  }

  function setTeam(next) {
    team = next;
    api.writeLocalTeam(team);
    if (signedIn() && team.length) {
      clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => {
        api.saveServerTeam(team).catch((error) => {
          console.warn(error);
          toast(t("btTeamSaveError"), { tone: "error" });
        });
      }, 700);
    }
    render();
  }

  /** Antes de combatir online: tu equipo guardado en el servidor tal cual. */
  async function pushTeamNow() {
    clearTimeout(saveTimer);
    if (team.length) await api.saveServerTeam(team);
  }

  const myFighters = () => fightersOf(team, data.index, data.cup);
  /** Siluetas del Duelo: todos los Pokémon con dibujo. */
  let poolCache = null;
  const pool = () => (poolCache ??= duelPool(data.index).filter((p) => !data.upcoming?.has(p.art)));

  // ---- Cabecera y pestañas ------------------------------------------------------------

  function header() {
    const tabs = [
      ["fight", t("btTabFight")],
      ["team", t("btTabTeam")],
      ["rank", t("btTabRank")],
    ];
    return [
      h("div", { class: "card-header" },
        h("span"),
        h("h2", { id: "battle-hub-title", text: t("btTitle") }),
        button({ class: "round-btn round-btn--plain", "aria-label": t("acctClose") }, icon("i-close"), () => dialog.close()),
      ),
      h("div", { class: "acct-tabs bh-tabs", role: "tablist" },
        ...tabs.map(([id, label]) =>
          button({ class: "acct-tab", role: "tab", "aria-selected": String(tab === id) }, label, () => go(id)),
        ),
      ),
    ];
  }

  function go(next) {
    tab = next;
    render();
    body.scrollTop = 0;
    dialog.scrollTop = 0;
    if (tab === "rank") loadRank();
    if (tab === "fight") {
      loadFriends();
      loadMyLeague();
    }
  }

  // ---- Combatir -------------------------------------------------------------------------

  function teamStrip() {
    const fighters = myFighters();
    return button({ class: "bh-strip", title: t("btEditTeam") }, [
      h("span", { class: "bh-strip-mons" }, ...fighters.map((f) => h("img", { src: `${dataDir}/${f.art}`, alt: nameOf(f.id) }))),
      h("span", { class: "bh-strip-text" },
        h("span", { class: "bh-strip-kicker", text: t("btYourTeam") }),
        h("strong", { class: "digits", text: `${t("btCp")} ${teamCp(fighters)}` })),
      h("span", { class: "bh-strip-cta", text: t("btEdit") }),
    ], () => go("team"));
  }

  /** Las reglas, en corto (plegadas). */
  function howTo() {
    return h("details", { class: "bh-howto" },
      h("summary", { text: t("btHowTo") }),
      h("ul", {}, ...["Guess", "Speed", "Combo", "Super", "Switch", "Fair"].map((k) => h("li", {}, h("strong", { text: t(`btHow${k}Title`) }), " ", t(`btHow${k}`)))));
  }

  /** Copa del día: el Pokémon de ayer inspira a los de su tipo. */
  function cupCard() {
    const cup = data.cup;
    if (!cup || !data.index.has(cup.id)) return "";
    const [f] = fightersOf([cup.id], data.index, null);
    const types = cup.types.map((ty) => typeName(ty, lang)).join(" / ");
    const mine = myFighters().filter((x) => x.inspired);
    return h("section", { class: "bh-card bh-cup", style: typeVar(cup.types[0]) },
      h("img", { class: "bh-cup-art", src: `${dataDir}/${f.art}`, alt: "" }),
      h("div", { class: "bh-cup-text" },
        h("p", { class: "bh-cup-kicker", text: t("btCupKicker") }),
        h("h3", { text: t("btCupTitle", { name: nameOf(cup.id) }) }),
        h("p", { text: t("btCupText", { types, name: nameOf(cup.id) }) }),
        h("p", { class: "bh-cup-mine", text: mine.length ? t("btCupMine", { n: mine.length }) : t("btCupNone") })),
    );
  }

  function trainingCard() {
    return h("section", { class: "bh-card" },
      h("div", { class: "bh-card-head" },
        h("span", { class: "bh-card-icon", "aria-hidden": "true", text: "🎯" }),
        h("div", {}, h("h3", { text: t("btTraining") }), h("p", { text: t("btTrainingText") }))),
      h("div", { class: "bh-levels" },
        ...LEVELS.map((level) => button({ class: `bh-level bh-level--${level}` }, [h("span", { class: "bh-level-pips", "aria-hidden": "true" }), t(`btLevel_${level}`)], () => playCpu(level)))),
    );
  }

  /** Mi rango en la liga (si ya se ha cargado). */
  let myLeague = null;
  function tierBadge(rating, size = "") {
    const tier = tierOf(rating);
    return h("span", { class: `tier-badge tier--${tier.key}${size ? ` tier-badge--${size}` : ""}`, title: `${t(`btTier_${tier.key}`)} · ${rating}` },
      h("span", { class: "tier-gem", "aria-hidden": "true" }),
      h("span", { class: "tier-name", text: t(`btTier_${tier.key}`) }));
  }
  function leagueChip() {
    if (!myLeague) return "";
    const tier = tierOf(myLeague.value);
    return h("div", { class: "bh-league-chip" },
      tierBadge(myLeague.value),
      h("span", { class: "bh-league-pts digits", text: t("btLeaguePts", { n: myLeague.value }) }),
      h("span", { class: "bh-league-bonus", text: myLeague.bonus_left ? t("btBonusLeft", { n: myLeague.bonus_left }) : t("btBonusDone") }),
      h("span", { class: "bh-league-bar", style: `--p: ${tier.progress}` }));
  }
  async function loadMyLeague() {
    if (!signedIn()) return;
    try {
      const result = await api.leaderboard("league", "friends");
      myLeague = result?.me ?? null;
      if (tab === "fight" && dialog.open) render();
    } catch {
      // Sin liga a la vista: no pasa nada.
    }
  }

  function onlineCard() {
    if (!signedIn()) {
      return h("section", { class: "bh-card bh-card--online" },
        h("div", { class: "bh-card-head" },
          h("span", { class: "bh-card-icon", "aria-hidden": "true", text: "🌐" }),
          h("div", {}, h("h3", { text: t("btOnline") }), h("p", { text: t("btSignInText") }))),
        button({ class: "big-btn" }, t("acctSignInShort"), () => {
          dialog.close();
          openAccount();
        }),
      );
    }
    const action = searching
      ? h("div", { class: "bh-search" },
          h("span", { class: "bt-ball-spin", "aria-hidden": "true" }),
          h("span", { class: "bh-search-text", text: t("btSearching") }),
          button({ class: "text-btn" }, t("btCancel"), stopSearch))
      : button({ class: "big-btn bh-find" }, [h("span", { "aria-hidden": "true", text: "⚔️" }), t("btFindRival")], startSearch);
    return h("section", { class: "bh-card bh-card--online" },
      h("div", { class: "bh-card-head" },
        h("span", { class: "bh-card-icon", "aria-hidden": "true", text: "🌐" }),
        h("div", {}, h("h3", { text: t("btOnline") }), h("p", { text: t("btOnlineText") }))),
      leagueChip(),
      action,
    );
  }

  function friendRow(f) {
    const teamIds = (f.team ?? []).filter((id) => data.index.has(id));
    const isWaiting = waiting?.friend.id === f.id;
    const sub = [f.online ? t("btOnlineNow") : t("btOffline"), t("btWins", { n: f.wins ?? 0 })].join(" · ");
    const actions = isWaiting
      ? h("div", { class: "bh-wait" },
          h("span", { class: "bt-ball-spin bt-ball-spin--sm", "aria-hidden": "true" }),
          h("span", { class: "bh-wait-text", text: t("btWaitingShort") }),
          button({ class: "text-btn" }, t("btCancel"), cancelWaiting))
      : h("div", { class: "bh-friend-actions" },
          button({ class: `bh-mini-btn${f.online ? " is-primary" : ""}`, disabled: Boolean(waiting) || searching !== null, title: t("btChallengeTitle", { name: f.name }) }, t("btChallenge"), () => challenge(f)),
          teamIds.length
            ? button({ class: "bh-mini-btn", title: t("btVsTeamTitle", { name: f.name }) }, t("btVsTeam"), () => playTeam(f))
            : "");
    return h("li", { class: "bh-friend" },
      h("span", { class: `bh-friend-avatar${f.online ? " is-online" : ""}` }, avatarEl(f.avatar, dataDir, "sm")),
      h("span", { class: "bh-friend-text" },
        h("strong", { text: f.name }),
        h("span", { class: "bh-friend-sub", text: sub }),
        teamIds.length ? h("span", { class: "bh-friend-team" }, ...teamIds.map((id) => h("img", { src: `${dataDir}/${fightersOf([id], data.index, data.cup)[0].art}`, alt: nameOf(id), title: nameOf(id) }))) : ""),
      actions,
    );
  }

  // ---- EpiBot: el amigo de práctica de todo el mundo --------------------------

  const botLevel = () => Math.min(BOT_MAX_LEVEL, 1 + api.loadBotWins());
  /** Su equipo de hoy para tu equipo y su nivel (el que se ve es con el que lucha). */
  function botIds() {
    const mine = myFighters();
    const avg = mine.length ? teamCp(mine) / mine.length : 1500;
    const day = Math.floor(Date.now() / 86400000);
    return botTeam(data.index, avg, botLevel(), day * 7 + botLevel(), undefined, data.cup?.id);
  }

  function botRow() {
    const ids = botIds();
    const wins = api.loadBotWins();
    const sub = [t("btBotLevel", { n: botLevel() }), t("btWins", { n: wins })].join(" · ");
    return h("li", { class: "bh-friend bh-friend--bot" },
      h("span", { class: "bh-friend-avatar is-online" }, avatarEl(BOT_AVATAR, dataDir, "sm")),
      h("span", { class: "bh-friend-text" },
        h("strong", {}, t("btBotName"), h("span", { class: "bh-bot-tag", text: t("btBotTag") })),
        h("span", { class: "bh-friend-sub", text: sub }),
        h("span", { class: "bh-friend-team" }, ...ids.map((id) => h("img", { src: `${dataDir}/${fightersOf([id], data.index, data.cup)[0].art}`, alt: nameOf(id), title: nameOf(id) })))),
      h("div", { class: "bh-friend-actions" },
        button({ class: "bh-mini-btn is-primary", title: t("btChallengeTitle", { name: t("btBotName") }) }, t("btChallenge"), playBot)),
    );
  }

  function playBot() {
    if (needTeam()) return;
    const mine = myFighters();
    const theirs = fightersOf(botIds(), data.index, data.cup);
    const level = botLevel();
    const session = new LocalSession({ teams: [mine, theirs], seed: randomSeed(), pool: pool(), level: level <= 2 ? "easy" : level <= 4 ? "normal" : "hard" });
    return run({
      session,
      teams: [mine, theirs],
      names: data.names,
      players: [me(), { name: t("btBotName"), avatar: BOT_AVATAR }],
      rematch: true,
      onEnd: ({ winner }) => {
        if (winner !== 0) return;
        api.saveBotWins(api.loadBotWins() + 1);
        const next = botLevel();
        toast(next > level ? t("btBotUp", { n: next }) : t("btBotMax"), { tone: "success", duration: 3200 });
      },
    }, playBot);
  }

  function friendsCard() {
    const rows = [botRow()];
    let note = "";
    if (!signedIn()) note = h("p", { class: "acct-text", text: t("btFriendsSignIn") });
    else if (friendsError && !friends) note = h("p", { class: "acct-msg acct-msg--error", text: t("authErrNetwork") });
    else if (!friends) note = h("p", { class: "acct-text", text: t("acctWait") });
    else if (!friends.length) note = h("p", { class: "acct-text", text: t("btNoFriends") });
    else {
      const sorted = [...friends].sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
      rows.push(...sorted.map(friendRow));
    }
    const content = [h("ul", { class: "bh-friends" }, ...rows), note];
    return h("section", { class: "bh-card" },
      h("div", { class: "bh-card-head" },
        h("span", { class: "bh-card-icon", "aria-hidden": "true", text: "🤝" }),
        h("div", {}, h("h3", { text: t("btFriends") }), h("p", { text: t("btFriendsText") }))),
      ...content,
    );
  }

  function fightView() {
    return [teamStrip(), howTo(), cupCard(), onlineCard(), trainingCard(), friendsCard()];
  }

  // ---- Equipo -----------------------------------------------------------------------------

  function slot(i) {
    const id = team[i];
    if (!id) {
      return h("li", { class: "bh-slot bh-slot--empty" }, h("span", { class: "bh-slot-plus", "aria-hidden": "true", text: "+" }), h("span", { text: t("btEmptySlot") }));
    }
    const f = fightersOf([id], data.index, data.cup)[0];
    return h("li", { class: "bh-slot" },
      button({ class: "bh-slot-btn", title: t("btRemove", { name: nameOf(id) }), "aria-label": t("btRemove", { name: nameOf(id) }) }, [
        h("img", { src: `${dataDir}/${f.art}`, alt: "" }),
        h("span", { class: "bh-slot-name", text: `${nameOf(id)}${f.inspired ? " ✦" : ""}` }),
        h("span", { class: "bh-slot-cp digits", text: `${t("btCp")} ${f.cp}` }),
        h("span", { class: "bh-slot-x", "aria-hidden": "true", text: "×" }),
      ], () => setTeam(team.filter((x) => x !== id))),
    );
  }

  function teamView() {
    const fighters = myFighters();
    const list = available
      .map((id) => fightersOf([id], data.index, data.cup)[0])
      .filter((f) => !filter || nameOf(f.id).toLowerCase().includes(filter) || f.id.includes(filter) || f.types.some((ty) => typeName(ty, lang).toLowerCase().includes(filter)))
      .sort((a, b) => (sort === "cp" ? b.cp - a.cp : Number(a.id) - Number(b.id)));
    const grid = h("ul", { class: "bh-grid" },
      ...list.map((f) => {
        const picked = team.includes(f.id);
        const card = button({ class: `bh-mon${picked ? " is-picked" : ""}`, "aria-pressed": String(picked), title: `${nameOf(f.id)} · ${moveName(f.fast.key, lang)} · ${f.charged.map((m) => moveName(m.key, lang)).join(" · ")}` }, [
          h("span", { class: "bh-mon-num digits", text: `#${f.id}` }),
          h("img", { src: `${dataDir}/${f.art}`, alt: "", loading: "lazy", decoding: "async" }),
          h("span", { class: "bh-mon-name", text: nameOf(f.id) }),
          f.inspired ? h("span", { class: `bh-inspired${f.inspired === 2 ? " is-star" : ""}`, title: t("btInspired"), text: "✦" }) : "",
          h("span", { class: "bh-mon-cp digits", text: `${t("btCp")} ${f.cp}` }),
          h("span", { class: "bh-mon-types" }, ...f.types.map((ty) => h("span", { class: "type-dot", style: typeVar(ty), title: typeName(ty, lang) }))),
        ], () => {
          if (picked) setTeam(team.filter((x) => x !== f.id));
          else if (team.length >= TEAM_SIZE) toast(t("btTeamFull"));
          else setTeam([...team, f.id]);
        });
        return h("li", {}, card);
      }),
    );
    const search = h("input", { type: "search", class: "bh-search-input", placeholder: t("btSearchMon"), "aria-label": t("btSearchMon"), value: filter, autocomplete: "off", spellcheck: "false" });
    search.addEventListener("input", () => {
      filter = search.value.trim().toLowerCase();
      const pos = search.selectionStart;
      render();
      const again = /** @type {HTMLInputElement | null} */ (body.querySelector(".bh-search-input"));
      again?.focus();
      if (again && pos !== null) again.setSelectionRange(pos, pos);
    });
    const sorter = h("div", { class: "bh-seg", role: "group", "aria-label": t("btSort") },
      ...[["cp", t("btSortCp")], ["num", t("btSortNum")]].map(([k, label]) => button({ class: "bh-seg-btn", "aria-pressed": String(sort === k) }, label, () => {
        sort = k;
        render();
      })));
    const caught = available.length;
    return [
      h("p", { class: "acct-text", text: t("btTeamIntro") }),
      h("ol", { class: "bh-slots" }, ...Array.from({ length: TEAM_SIZE }, (_, i) => slot(i))),
      h("p", { class: "bh-team-total" }, h("span", { text: t("btTeamPower") }), h("strong", { class: "digits", text: `${t("btCp")} ${teamCp(fighters)}` })),
      h("div", { class: "bh-filter" }, search, sorter),
      grid,
      h("p", { class: "acct-text bh-note", text: t("btAvailableNote", { n: caught }) }),
    ];
  }

  // ---- Ranking -------------------------------------------------------------------------------

  async function loadRank() {
    if (!signedIn()) return;
    rank = null;
    rankError = false;
    render();
    const want = `${rankKind}:${rankScope}`;
    try {
      const result = await api.leaderboard(rankKind, rankScope);
      if (`${rankKind}:${rankScope}` !== want) return;
      rank = result;
      if (rankKind === "league") myLeague = result?.me ?? null;
      if (typeof result?.me?.ranked === "boolean") ranked = result.me.ranked;
    } catch (error) {
      console.warn(error);
      // PGRST202: el servidor aún no tiene las funciones (falta aplicar supabase/schema.sql).
      rankError = error?.code === "PGRST202" ? "soon" : true;
      if (rankError === "soon") console.warn("Epidex: aplica supabase/schema.sql en Supabase para activar el ranking.");
    }
    if (tab === "rank" && dialog.open) render();
  }

  function userEditor() {
    const current = rank?.me?.username ?? null;
    if (!editingUser) {
      return h("div", { class: "bh-user" },
        h("span", { class: `bh-user-handle${current ? "" : " is-empty"}`, text: current ? `@${current}` : t("btNoUsername") }),
        button({ class: "bh-mini-btn" }, current ? t("btEditUsername") : t("btPickUsername"), () => {
          editingUser = true;
          userError = "";
          render();
          body.querySelector(".bh-user-input")?.focus();
        }));
    }
    const input = h("input", { class: "bh-user-input", type: "text", maxlength: 16, value: current ?? "", autocomplete: "off", autocapitalize: "none", spellcheck: "false", "aria-label": t("btUsernameLabel"), placeholder: t("btUsernamePh") });
    const form = h("form", { class: "bh-user bh-user--edit" },
      h("span", { class: "bh-user-at", "aria-hidden": "true", text: "@" }),
      input,
      h("button", { type: "submit", class: "bh-mini-btn is-primary", text: t("btSaveUsername") }),
      button({ class: "text-btn" }, t("btCancel"), () => {
        editingUser = false;
        render();
      }),
      userError ? h("p", { class: "acct-msg acct-msg--error bh-user-error", text: userError }) : h("p", { class: "bh-user-help", text: t("btUsernameHelp") }));
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const value = input.value.trim().replace(/^@/, "").toLowerCase();
      if (!/^[a-z0-9_]{3,16}$/.test(value)) {
        userError = t("btUsernameBad");
        render();
        return;
      }
      try {
        const saved = await api.setUsername(value);
        if (rank?.me) rank.me.username = saved;
        editingUser = false;
        toast(t("btUsernameSaved", { name: saved }), { tone: "success" });
        loadRank();
      } catch (error) {
        userError = errCode(error) === "23505" ? t("btUsernameTaken") : t("authErrGeneric");
        render();
      }
    });
    return form;
  }

  /** Tu ficha: nombre, @usuario y, en la liga, rango, puntos y extra de hoy. */
  function meCard() {
    const mine = rank?.me;
    const p = me();
    const parts = [
      avatarEl(p.avatar, dataDir, "md"),
      h("div", { class: "bh-me-text" }, h("strong", { class: "bh-me-name", text: p.name }), userEditor()),
    ];
    if (rankKind === "league" && mine) {
      const tier = tierOf(mine.value);
      const nextKey = TIERS.find(([, min]) => min === tier.next)?.[0];
      parts.push(h("div", { class: "bh-me-league" },
        tierBadge(mine.value, "lg"),
        h("span", { class: "bh-me-pts digits", text: t("btLeaguePts", { n: mine.value }) }),
        h("span", { class: "bh-league-bar", style: `--p: ${tier.progress}` }),
        h("span", { class: "bh-me-next", text: nextKey ? t("btNextTier", { n: tier.next - mine.value, tier: t(`btTier_${nextKey}`) }) : t("btTopTier") }),
        h("span", { class: "bh-me-record", text: t("btRecord", { games: mine.games, wins: mine.wins }) }),
        h("span", { class: "bh-league-bonus", text: mine.bonus_left ? t("btBonusLeft", { n: mine.bonus_left }) : t("btBonusDone") })));
    }
    return h("section", { class: `bh-me${rankKind === "league" ? " bh-me--league" : ""}` }, ...parts);
  }

  const seasonName = (season) => {
    const [y, m] = String(season ?? "").split("-").map(Number);
    if (!y || !m) return "";
    return new Intl.DateTimeFormat(lang, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
  };

  function podium(rows) {
    const spots = [rows[1], rows[0], rows[2]]; // 2.º, 1.º, 3.º
    return h("ol", { class: "bh-podium", "aria-label": t("btPodium") },
      ...spots.map((r, k) => {
        if (!r) return h("li", { class: "bh-podium-spot is-empty", "aria-hidden": "true" });
        const place = [2, 1, 3][k];
        return h("li", { class: `bh-podium-spot is-${place}${r.me ? " is-me" : ""}`, value: r.pos },
          h("span", { class: "bh-podium-avatar" }, avatarEl(r.avatar, dataDir, place === 1 ? "lg" : "md"), place === 1 ? h("span", { class: "bh-crown", "aria-hidden": "true", text: "👑" }) : ""),
          h("strong", { class: "bh-podium-name", text: r.me ? t("btYou") : r.name }),
          r.username ? h("span", { class: "bh-podium-user", text: `@${r.username}` }) : "",
          rankKind === "league" ? tierBadge(r.value) : "",
          h("span", { class: "bh-podium-value digits", text: t(`btUnit_${rankKind}`, { n: r.value }) }),
          h("span", { class: "bh-podium-unit", text: t(`btUnitLabel_${rankKind}`) }),
          h("span", { class: "bh-podium-block digits", "aria-hidden": "true", text: String(r.pos) }));
      }));
  }

  function rankRow(r, outside = false) {
    return h("li", { class: `bh-rank-row${r.me ? " is-me" : ""}${outside ? " is-outside" : ""}` },
      h("span", { class: "bh-rank-pos digits", text: String(r.pos) }),
      avatarEl(r.avatar, dataDir, "sm"),
      h("span", { class: "bh-rank-name" },
        h("strong", { text: r.me ? `${r.name} (${t("btYou")})` : r.name }),
        r.username ? h("span", { class: "bh-rank-user", text: `@${r.username}` }) : "",
        r.friend && rankScope === "global" ? h("span", { class: "bh-rank-tag", text: t("btFriendTag") }) : ""),
      rankKind === "league" ? tierBadge(r.value, "sm") : "",
      h("span", { class: "bh-rank-value digits", text: t(`btUnit_${rankKind}`, { n: r.value }) }));
  }

  function rankView() {
    const kinds = h("div", { class: "bh-seg bh-seg--two", role: "group", "aria-label": t("btRankKind") },
      ...RANK_KINDS.map((k) => button({ class: "bh-seg-btn", "aria-pressed": String(rankKind === k) }, [h("span", { "aria-hidden": "true", text: { league: "🏆", caught: "📕" }[k] }), t(`btRank_${k}`)], () => {
        rankKind = k;
        if (signedIn()) loadRank();
        else render();
      })));
    if (!signedIn()) {
      return [
        kinds,
        h("div", { class: "friends-empty bh-rank-teaser" },
          h("span", { class: "bh-rank-teaser-icon", "aria-hidden": "true", text: rankKind === "league" ? "🏆" : "📕" }),
          h("p", { class: "acct-hero-title", text: t(`btRankTeaser_${rankKind}`) }),
          h("p", { class: "acct-text", text: t("btRankSignInText") })),
        button({ class: "big-btn" }, t("acctSignInShort"), () => {
          dialog.close();
          openAccount();
        }),
      ];
    }
    const scopes = h("div", { class: "bh-seg", role: "group", "aria-label": t("btRankScope") },
      ...["friends", "global"].map((sc) => button({ class: "bh-seg-btn", "aria-pressed": String(rankScope === sc) }, t(`btScope_${sc}`), () => {
        rankScope = sc;
        loadRank();
      })));
    let list = [];
    if (rankError === "soon") list = [h("p", { class: "acct-msg", text: t("btRankSoon") })];
    else if (rankError) list = [h("p", { class: "acct-msg acct-msg--error", text: t("btRankError") }), button({ class: "big-btn big-btn--quiet" }, t("btRetry"), loadRank)];
    else if (!rank) list = [h("p", { class: "acct-text acct-text--center", text: t("acctWait") })];
    else if (!rank.rows.length) list = [h("p", { class: "acct-text acct-text--center", text: t("btRankEmpty") })];
    else {
      const top = rank.rows.slice(0, 3);
      const rest = rank.rows.slice(3);
      const meOutside = rank.me && !rank.rows.some((r) => r.me)
        ? rankRow({ ...rank.me, name: me().name, avatar: me().avatar, me: true }, true)
        : "";
      list = [podium(top), rest.length || meOutside ? h("ol", { class: "bh-rank" }, ...rest.map((r) => rankRow(r)), meOutside) : ""];
    }
    const toggle = h("input", { type: "checkbox", checked: ranked });
    toggle.addEventListener("change", async () => {
      try {
        await api.setRanked(toggle.checked);
        ranked = toggle.checked;
        if (rankScope === "global") loadRank();
      } catch {
        toggle.checked = ranked;
        toast(t("authErrGeneric"), { tone: "error" });
      }
    });
    const hint = rankKind === "league" && rank?.season
      ? t("btRankHint_league", { season: seasonName(rank.season) })
      : t(`btRankHint_${rankKind}`);
    return [
      kinds,
      meCard(),
      scopes,
      h("p", { class: "acct-text bh-rank-hint", text: hint }),
      ...list,
      rankScope === "global" ? h("label", { class: "bh-check" }, toggle, h("span", { text: t("btRankedToggle") })) : "",
    ];
  }

  // ---- Pintar ---------------------------------------------------------------------------------

  function render() {
    if (!dialog.open && !inBattle) return;
    let content;
    if (loadError) {
      content = [h("p", { class: "acct-msg acct-msg--error", text: t("btLoadError") }), button({ class: "big-btn" }, t("btRetry"), () => open(tab))];
    } else if (!data) content = [h("p", { class: "acct-text acct-text--center", text: t("acctWait") })];
    else content = { fight: fightView, team: teamView, rank: rankView }[tab]();
    body.replaceChildren(...header(), ...[].concat(content).filter(Boolean));
    body.dataset.tab = tab;
  }

  async function loadFriends() {
    if (!signedIn()) return;
    try {
      const overview = await friendsOverview();
      friends = overview.friends;
      friendsError = false;
    } catch (error) {
      console.warn(error);
      friendsError = true;
    }
    if (tab === "fight" && dialog.open) render();
  }

  async function open(which = tab) {
    tab = which;
    if (!dialog.open) dialog.showModal();
    render();
    await ensureData();
    refreshAvailable();
    render();
    await syncServerTeam();
    render();
    if (tab === "fight") loadFriends();
    if (tab === "rank") loadRank();
  }

  // ---- Combates ---------------------------------------------------------------------------------

  const randomSeed = () => (Math.random() * 2 ** 31) | 0;

  function needTeam() {
    if (team.length) return false;
    toast(t("btNeedTeam"), { tone: "error" });
    go("team");
    return true;
  }

  /** Juega con la pantalla de combate y vuelve aquí al acabar. */
  async function run(options, again) {
    inBattle = true;
    if (dialog.open) dialog.close();
    try {
      const { action } = await view.play(options);
      if (action === "rematch" && again) return again();
    } finally {
      inBattle = false;
    }
    open("fight");
  }

  function playCpu(level) {
    if (needTeam()) return;
    const mine = myFighters();
    const avg = teamCp(mine) / mine.length;
    const ids = cpuTeam(data.index, avg * { easy: 0.85, normal: 1, hard: 1.1 }[level], randomSeed());
    const theirs = fightersOf(ids, data.index, data.cup);
    const session = new LocalSession({ teams: [mine, theirs], seed: randomSeed(), pool: pool(), level });
    return run({
      session,
      teams: [mine, theirs],
      names: data.names,
      players: [me(), { name: t(`btCpu_${level}`), avatar: `pk:${theirs[0].art}` }],
      rematch: true,
    }, () => playCpu(level));
  }

  function playTeam(friend) {
    if (needTeam()) return;
    const mine = myFighters();
    const theirs = fightersOf(friend.team, data.index, data.cup);
    const session = new LocalSession({ teams: [mine, theirs], seed: randomSeed(), pool: pool(), level: "hard" });
    return run({
      session,
      teams: [mine, theirs],
      names: data.names,
      players: [me(), { name: friend.name, avatar: friend.avatar }],
      rematch: true,
      onEnd: ({ winner }) => {
        if (winner !== 0 || !signedIn()) return;
        api.recordTeamWin(friend.id).then(
          (counted) => toast(counted ? t("btWinCounted") : t("btWinAlready", { name: friend.name }), { tone: counted ? "success" : "info", duration: 3200 }),
          () => toast(t("btWinNotSaved"), { tone: "error" }),
        );
      },
    }, () => playTeam(friend));
  }

  /** Combate en directo (reto de amigo u online). */
  function playLive(info) {
    const uid = cloud.state.user?.id;
    const host = info.p1.id === uid;
    const teams = [fightersOf(info.p1.team, data.index, data.cup), fightersOf(info.p2.team, data.index, data.cup)];
    if (!teams[0].length || !teams[1].length) {
      toast(t("btLoadError"), { tone: "error" });
      return;
    }
    const session = host
      ? new HostSession({ teams, seed: info.seed, pool: pool(), battleId: info.id, openChannel: api.openChannel })
      : new GuestSession({ battleId: info.id, openChannel: api.openChannel });
    let reported = false;
    return run({
      session,
      teams,
      names: data.names,
      players: [
        { name: info.p1.username ? `@${info.p1.username}` : info.p1.name, avatar: info.p1.avatar },
        { name: info.p2.username ? `@${info.p2.username}` : info.p2.name, avatar: info.p2.avatar },
      ],
      onEnd: ({ winner }) => {
        if (reported) return;
        reported = true;
        const result = winner === 0 ? "p1" : winner === 1 ? "p2" : "draw";
        api.reportBattle(info.id, result).then(
          (r) => {
            if (info.kind !== "online") return;
            if (r?.status === "disputed") {
              toast(t("btLeagueDisputed", { n: Math.abs(r.delta ?? 0), total: r.rating }), { tone: "error", duration: 6000 });
            } else if (typeof r?.delta === "number") {
              toast(t(r.delta >= 0 ? "btLeagueUp" : "btLeagueDown", { n: Math.abs(r.delta), total: r.rating }), { tone: r.delta >= 0 ? "success" : "info", duration: 4000 });
            } else toast(t("btLeaguePending"), { duration: 3200 });
            myLeague = null;
            loadMyLeague();
          },
          (error) => console.warn("No se pudo enviar el resultado:", error),
        );
      },
    });
  }

  async function challenge(friend) {
    if (needTeam()) return;
    try {
      await pushTeamNow();
      const id = await api.challengeFriend(friend.id);
      waiting = { id, friend, until: Date.now() + INVITE_MS };
      render();
      toast(t("btChallengeSent", { name: friend.name }), { tone: "success" });
      pollWaiting();
    } catch (error) {
      console.warn(error);
      toast(t(errCode(error) === "22023" ? "btNeedTeam" : "authErrGeneric"), { tone: "error" });
    }
  }

  let waitPoll = 0;
  function pollWaiting() {
    clearTimeout(waitPoll);
    if (!waiting) return;
    if (Date.now() > waiting.until) {
      const name = waiting.friend.name;
      cancelWaiting();
      toast(t("btNoAnswer", { name }));
      return;
    }
    waitPoll = window.setTimeout(async () => {
      if (!waiting) return;
      try {
        const info = await api.battleInfo(waiting.id);
        handleMine(info?.status, info);
      } catch {
        // Se reintenta en el siguiente.
      }
      pollWaiting();
    }, 3000);
  }

  /** Mi reto ha cambiado de estado. */
  async function handleMine(status, info) {
    if (!waiting || !status || status === "invited") return;
    const friend = waiting.friend;
    const id = waiting.id;
    waiting = null;
    clearTimeout(waitPoll);
    if (status === "active") {
      const full = info?.p2?.team ? info : await api.battleInfo(id);
      playLive(full);
    } else if (status === "declined") {
      toast(t("btDeclined", { name: friend.name }));
      render();
    } else render();
  }

  function cancelWaiting() {
    if (!waiting) return;
    const id = waiting.id;
    waiting = null;
    clearTimeout(waitPoll);
    api.cancelChallenge(id).catch(() => {});
    render();
  }

  let searchTimer = 0;
  async function startSearch() {
    if (needTeam()) return;
    try {
      await pushTeamNow();
    } catch (error) {
      console.warn(error);
      toast(t("authErrGeneric"), { tone: "error" });
      return;
    }
    searching = { since: Date.now() };
    render();
    const tick = async () => {
      if (!searching) return;
      try {
        const match = await api.findMatch();
        if (match && searching) {
          searching = null;
          playLive(match);
          return;
        }
      } catch (error) {
        console.warn(error);
        searching = null;
        toast(t("authErrNetwork"), { tone: "error" });
        render();
        return;
      }
      searchTimer = window.setTimeout(tick, 2000);
    };
    tick();
  }

  function stopSearch() {
    searching = null;
    clearTimeout(searchTimer);
    api.leaveQueue().catch(() => {});
    render();
  }

  dialog.addEventListener("close", () => {
    if (searching && !inBattle) stopSearch();
  });

  // ---- Retos que te llegan ----------------------------------------------------------------------

  const seenInvites = new Set();
  let inviteTimer = 0;

  async function showInvite(invite) {
    if (!invite || seenInvites.has(invite.id) || inBattle) return;
    seenInvites.add(invite.id);
    await ensureData();
    // Lo que le queda al reto (acotado: un reloj mal puesto no lo deja abierto ni lo cierra al instante).
    const sent = new Date(invite.created_at).getTime();
    const left = Math.min(INVITE_MS, Math.max(5000, (Number.isFinite(sent) ? sent : Date.now()) + INVITE_MS - Date.now()));
    const accept = button({ class: "big-btn" }, t("btAccept"), async () => {
      accept.disabled = true;
      try {
        if (needTeam()) {
          inviteDialog.close();
          open("team");
          return;
        }
        await pushTeamNow();
        const info = await api.answerChallenge(invite.id, true);
        inviteDialog.close();
        playLive(info);
      } catch (error) {
        inviteDialog.close();
        toast(t(errCode(error) === "P0002" ? "btExpired" : "authErrGeneric"), { tone: "error" });
      }
    });
    const decline = button({ class: "big-btn big-btn--quiet" }, t("btDecline"), () => {
      api.answerChallenge(invite.id, false).catch(() => {});
      inviteDialog.close();
    });
    inviteBody.replaceChildren(
      h("div", { class: "invite-pair", "aria-hidden": "true" },
        avatarEl(invite.from?.avatar, dataDir, "lg"),
        h("span", { class: "invite-plus", text: "⚔" }),
        avatarEl(cloud.state.profile?.avatar, dataDir, "lg")),
      h("h2", { id: "battle-invite-title", class: "nudge-title", text: t("btInviteTitle", { name: invite.from?.name ?? "" }) }),
      h("p", { class: "nudge-text", text: t("btInviteText") }),
      h("span", { class: "bt-countdown bt-countdown--light", style: `--dur: ${left}ms` }),
      accept,
      decline,
    );
    if (dialog.open) dialog.close();
    inviteDialog.showModal();
    clearTimeout(inviteTimer);
    inviteTimer = window.setTimeout(() => inviteDialog.open && inviteDialog.close(), left);
  }

  async function checkInbox() {
    if (!signedIn() || inBattle || document.visibilityState === "hidden") return;
    try {
      const list = await api.battleInbox();
      const fresh = (list ?? []).find((i) => !seenInvites.has(i.id));
      if (fresh) showInvite(fresh);
    } catch {
      // Sin conexión: se mira en la siguiente.
    }
  }

  let unwatch = null;
  let pollTimer = 0;
  let beatTimer = 0;

  /** Con sesión: retos al momento (Realtime), por si acaso cada 20 s, y "en línea". */
  async function watch() {
    stopWatching();
    if (!signedIn()) return;
    const uid = cloud.state.user.id;
    try {
      unwatch = await api.watchBattles((row) => {
        if (!row) return;
        if (row.p2 === uid && row.status === "invited") checkInbox();
        if (row.p1 === uid && waiting?.id === row.id) handleMine(row.status);
      });
    } catch (error) {
      console.warn("Sin avisos en directo:", error);
    }
    const beat = () => {
      if (document.visibilityState === "visible") api.heartbeat().catch(() => {});
    };
    beat();
    beatTimer = window.setInterval(beat, 60000);
    pollTimer = window.setInterval(checkInbox, 20000);
    checkInbox();
  }

  function stopWatching() {
    unwatch?.();
    unwatch = null;
    window.clearInterval(pollTimer);
    window.clearInterval(beatTimer);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && signedIn()) {
      api.heartbeat().catch(() => {});
      checkInbox();
    }
  });

  cloud.events.addEventListener("change", () => {
    if (!signedIn()) {
      stopWatching();
      serverChecked = false;
      friends = null;
      rank = null;
    }
  });

  return {
    open,
    watch,
    /** Desde la ficha de un amigo: abre "Combatir" con él a la vista. */
    async withFriend(friend, mode) {
      await open("fight");
      if (!data) return;
      if (mode === "team" && friend.team?.length) playTeam(friend);
      else if (mode === "live") challenge(friend);
    },
  };
}
