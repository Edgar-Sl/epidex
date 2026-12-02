/**
 * "Amigos": tu QR y tu código para que te añadan, la lista de amigos con su
 * racha de amistad y el regalo diario, la ficha de cada amigo (cómo le ha ido
 * hoy, su Pokédex al lado de la tuya, sus últimas capturas) y la invitación que
 * sale al abrir el enlace de un amigo (?amigo=…).
 */

import * as cloud from "../app/cloud.js";
import * as api from "../app/friends-api.js";
import { copyToClipboard } from "../app/share-action.js";
import { GENERATION_RANGES, dexCounts } from "../core/dex.js";
import {
  STICKERS,
  caughtByGeneration,
  formatFriendCode,
  giftState,
  parseFriendCode,
  playStreak,
  unseenGifts,
} from "../core/friends.js";
import { avatarEl } from "./account-view.js";
import { h } from "./dom.js";

const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX"];
const STICKER_EMOJI = { hi: "👋", cheer: "⚡", fire: "🔥", win: "🏆", gg: "🤝" };
const SEEN_KEY = "epidex:gifts-seen";
const PENDING_KEY = "epidex:pending-friend";

function icon(id, cls = "") {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("aria-hidden", "true");
  if (cls) svg.setAttribute("class", cls);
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

/** QR como SVG, con los colores de la pantalla LCD. */
async function qrSvg(text) {
  const { default: qrcode } = await import("../../vendor/qrcode.js");
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const margin = 2;
  let d = "";
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + margin} ${y + margin}h1v1h-1z`;
  }
  const size = n + margin * 2;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
  svg.setAttribute("class", "qr");
  svg.setAttribute("shape-rendering", "crispEdges");
  const bg = document.createElementNS(ns, "rect");
  bg.setAttribute("width", String(size));
  bg.setAttribute("height", String(size));
  bg.setAttribute("class", "qr-bg");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", d);
  path.setAttribute("class", "qr-fg");
  svg.append(bg, path);
  return svg;
}

function readSeen() {
  try {
    return new Set(JSON.parse(window.localStorage.getItem(SEEN_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}

function writeSeen(set) {
  try {
    window.localStorage.setItem(SEEN_KEY, JSON.stringify([...set].slice(-300)));
  } catch {
    // Sin almacenamiento: el aviso vuelve a salir, nada más.
  }
}

/** Código de amigo pendiente (abierto el enlace sin sesión: se añade al entrar). */
export function pendingFriendCode() {
  try {
    return window.localStorage.getItem(PENDING_KEY);
  } catch {
    return null;
  }
}

function setPending(code) {
  try {
    if (code) window.localStorage.setItem(PENDING_KEY, code);
    else window.localStorage.removeItem(PENDING_KEY);
  } catch {
    // Sin almacenamiento: habrá que abrir el enlace otra vez.
  }
}

/**
 * @param {Object} o
 * @param {HTMLDialogElement} o.dialog
 * @param {HTMLElement} o.body
 * @param {(key: string, values?: object) => string} o.t
 * @param {string} o.dataDir
 * @param {string} o.locale
 * @param {() => any[]} o.getCollections Modos de juego (para "cómo le ha ido hoy").
 * @param {() => any} o.getDex Tu Pokédex.
 * @param {(m: string, opts?: object) => void} o.toast
 * @param {() => void} o.openAccount
 * @param {(badge: {count: number, friends: any[]}) => void} o.onSummary Para el botón del menú.
 * @param {(friend: any, mode: "live" | "team") => void} [o.onBattle] Retar o luchar contra su equipo.
 */
export function createFriendsView({ dialog, body, t, dataDir, locale, getCollections, getDex, toast, openAccount, onSummary, onBattle }) {
  /** @type {"list" | "add" | "friend" | "invite" | "signed-out"} */
  let view = "list";
  let data = null; // friends_overview()
  let loading = false;
  let loadError = false;
  let current = null; // id del amigo abierto
  let picking = null; // id del amigo con el selector de pegatina abierto
  let invite = null; // {code, preview}
  let busy = false;
  let names = new Map();

  const loadNames = () =>
    fetch(`${dataDir}/all/answers.json`)
      .then((r) => r.json())
      .then((d) => {
        names = new Map(d.answers.map((a) => [a.id, a.name]));
      })
      .catch(() => {});

  const header = (title, back) =>
    h(
      "div",
      { class: "card-header" },
      back ? button({ class: "round-btn round-btn--plain", "aria-label": t("acctBack") }, icon("i-back"), back) : h("span"),
      h("h2", { id: "friends-title", text: title }),
      button({ class: "round-btn round-btn--plain", "aria-label": t("acctClose") }, icon("i-close"), () => dialog.close()),
    );

  const go = (next) => {
    view = next;
    render();
    dialog.scrollTop = 0;
  };

  async function refresh() {
    if (cloud.state.status !== "signed-in") return;
    loading = true;
    loadError = false;
    if (dialog.open) render();
    try {
      data = await api.friendsOverview();
      summarize();
    } catch (error) {
      console.warn("No se pudieron cargar los amigos:", error);
      loadError = true;
    } finally {
      loading = false;
      if (dialog.open) render();
    }
  }

  function summarize() {
    if (!data) return;
    onSummary({ count: unseenGifts(data.friends, data.today, readSeen()), friends: data.friends });
  }

  function markSeen() {
    if (!data) return;
    const seen = readSeen();
    for (const f of data.friends) if (f.gifts?.some((g) => !g.mine && g.day === data.today)) seen.add(`${f.id}:${data.today}`);
    writeSeen(seen);
    summarize();
  }

  async function gift(friend, sticker) {
    if (busy) return;
    busy = true;
    try {
      await api.sendGift(friend.id, sticker);
      // Al momento, sin esperar a recargar todo.
      friend.gifts = [{ mine: true, day: data.today, sticker }, ...friend.gifts.filter((g) => !(g.mine && g.day === data.today))];
      picking = null;
      const { streak, received } = giftState(friend.gifts, data.today);
      toast(received && streak > 0 ? t("frGiftStreak", { name: friend.name, n: streak }) : t("frGiftSent", { name: friend.name }), { tone: "success" });
    } catch (error) {
      console.warn(error);
      toast(t("authErrGeneric"), { tone: "error" });
    } finally {
      busy = false;
      render();
    }
  }

  const stickerLabel = (s) => `${STICKER_EMOJI[s]} ${t(`sticker_${s}`)}`;

  /** Pegatinas para elegir. `compact`: solo el emoji (en la lista). */
  function stickerPicker(friend, selected, compact = false) {
    return h(
      "div",
      { class: `sticker-picker${compact ? " sticker-picker--compact" : ""}`, role: "group", "aria-label": t("frPickSticker") },
      ...STICKERS.map((s) =>
        button(
          { class: "sticker", "aria-pressed": String(selected === s), disabled: busy, title: t(`sticker_${s}`), "aria-label": t(`sticker_${s}`) },
          [h("span", { class: "sticker-emoji", "aria-hidden": "true", text: STICKER_EMOJI[s] }), compact ? "" : h("span", { text: t(`sticker_${s}`) })],
          () => gift(friend, s),
        ),
      ),
    );
  }

  // ---- Lista ----------------------------------------------------------------------

  function todayLine(friend) {
    const won = friend.today.filter((r) => r.status === "won").length;
    if (!friend.today.length) return t("frTodayNone");
    return t("frTodayPlayed", { n: friend.today.length, won });
  }

  function friendRow(friend) {
    const g = giftState(friend.gifts, data.today);
    const open = button({ class: "friend-main" }, [
      h("span", { class: "friend-avatar" }, avatarEl(friend.avatar, dataDir, "sm"), g.received ? h("span", { class: "friend-got", title: t("frGotGift"), text: STICKER_EMOJI[g.received] }) : ""),
      h("span", { class: "friend-text" }, h("strong", { class: "friend-name", text: friend.name }), h("span", { class: "friend-sub", text: todayLine(friend) })),
    ], () => {
      current = friend.id;
      go("friend");
    });
    const streak = h("span", { class: `friend-streak${g.streak ? "" : " friend-streak--zero"}${g.atRisk ? " is-at-risk" : ""}`, title: t("frStreakTitle") }, "🔥", h("span", { class: "digits", text: String(g.streak) }));
    const giftBtn = g.sent
      ? button({ class: "gift-btn gift-btn--sent", title: t("frSentToday"), "aria-label": t("frSentToday") }, h("span", { text: STICKER_EMOJI[g.sent] }), () => { picking = picking === friend.id ? null : friend.id; render(); })
      : button({ class: "gift-btn", title: t("frSendGift"), "aria-label": t("frSendGift", { name: friend.name }) }, h("span", { text: "🎁" }), () => { picking = picking === friend.id ? null : friend.id; render(); });
    return h(
      "li",
      { class: `friend-row${g.received && !g.sent ? " friend-row--waiting" : ""}` },
      h("div", { class: "friend-line" }, open, streak, giftBtn),
      picking === friend.id ? stickerPicker(friend, g.sent, true) : "",
    );
  }

  function listView() {
    const add = button({ class: "big-btn" }, [icon("i-qr"), t("frAdd")], () => go("add"));
    const parts = [header(t("frTitle")), add];
    if (loading && !data) parts.push(h("p", { class: "acct-text acct-text--center", text: t("acctWait") }));
    else if (loadError && !data) parts.push(h("p", { class: "acct-msg acct-msg--error", text: t("authErrNetwork") }));
    else if (data && data.friends.length === 0) {
      parts.push(
        h(
          "div",
          { class: "friends-empty" },
          h("p", { class: "acct-hero-title", text: t("frEmptyTitle") }),
          h("p", { class: "acct-text", text: t("frEmptyText") }),
        ),
      );
    } else if (data) {
      const pending = data.friends.filter((f) => !giftState(f.gifts, data.today).sent).length;
      parts.push(
        h("p", { class: "acct-text", text: pending ? t("frGiftHint", { n: pending }) : t("frGiftAllDone") }),
        h("ul", { class: "friend-list" }, ...data.friends.map(friendRow)),
      );
    }
    return parts;
  }

  // ---- Añadir: QR y código ------------------------------------------------------------

  function addView() {
    const screen = h("div", { class: "qr-screen" }, h("p", { class: "qr-wait", text: t("acctWait") }));
    const codeEl = h("p", { class: "friend-code digits", text: "····-····" });
    const copy = button({ class: "big-btn big-btn--quiet", disabled: true }, [icon("i-copy"), t("frCopyLink")]);
    const share = button({ class: "big-btn", disabled: true, hidden: !navigator.share }, [icon("i-share"), t("frShareLink")]);

    api.myFriendCode().then(async (code) => {
      const link = api.friendLink(code);
      codeEl.textContent = formatFriendCode(code);
      screen.replaceChildren(await qrSvg(link));
      copy.disabled = false;
      share.disabled = false;
      copy.addEventListener("click", async () => {
        const ok = await copyToClipboard(t("frInviteText", { link }));
        toast(t(ok ? "frCopied" : "copyFailed"), { tone: ok ? "success" : "error" });
      });
      share.addEventListener("click", () => navigator.share?.({ title: "Epidex", text: t("frInviteShort"), url: link }).catch(() => {}));
    }, () => {
      screen.replaceChildren(h("p", { class: "qr-wait", text: t("authErrNetwork") }));
    });

    const input = h("input", { name: "code", type: "text", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", placeholder: "ABCD-2345", "aria-label": t("frCodeLabel"), maxlength: 120 });
    const form = h("form", { class: "sync-form" }, input, h("button", { type: "submit", class: "big-btn big-btn--quiet", text: t("frAddBtn") }));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const code = parseFriendCode(input.value);
      if (!code) return toast(t("frBadCode"), { tone: "error" });
      openInvite(code);
    });

    return [
      header(t("frAdd"), () => go("list")),
      h("p", { class: "acct-text acct-text--center", text: t("frQrHint") }),
      h("div", { class: "qr-card" }, screen, h("p", { class: "qr-label", text: t("frYourCode") }), codeEl),
      h("div", { class: "acct-actions acct-actions--row" }, share, copy),
      h("p", { class: "acct-section-title", text: t("frHaveCode") }),
      form,
    ];
  }

  // ---- Invitación (enlace o código de otro) ---------------------------------------------

  function inviteView() {
    const { code, preview, error } = invite ?? {};
    const signedIn = cloud.state.status === "signed-in";
    const name = preview?.name ?? "";
    const parts = [header(t("frInviteTitle"), signedIn && data ? () => go("list") : undefined)];
    if (error) {
      parts.push(h("p", { class: "acct-msg acct-msg--error", text: error }));
      return parts;
    }
    parts.push(
      h(
        "div",
        { class: "invite" },
        h("div", { class: "invite-pair", "aria-hidden": "true" },
          avatarEl(signedIn ? cloud.state.profile?.avatar : null, dataDir, "lg"),
          h("span", { class: "invite-plus", text: "+" }),
          avatarEl(preview?.avatar, dataDir, "lg"),
        ),
        h("p", { class: "acct-hero-title", text: preview ? t("frInviteAsk", { name }) : t("acctWait") }),
        h("p", { class: "acct-text", text: signedIn ? t("frInviteText2") : t("frInviteSignIn") }),
      ),
    );
    if (!preview) return parts;
    if (signedIn) {
      parts.push(
        button({ class: "big-btn", disabled: busy }, busy ? t("acctWait") : t("frInviteYes"), async () => {
          busy = true;
          render();
          try {
            const friend = await api.addFriend(code);
            setPending(null);
            toast(t("frAdded", { name: friend.name }), { tone: "success" });
            await refresh();
            current = friend.id;
            busy = false;
            go(data?.friends.some((f) => f.id === friend.id) ? "friend" : "list");
          } catch (error) {
            busy = false;
            invite = { ...invite, error: t(error?.code === "22023" ? "frOwnCode" : error?.code === "P0002" ? "frBadCode" : "authErrGeneric") };
            render();
          }
        }),
        button({ class: "big-btn big-btn--quiet" }, t("frNotNow"), () => {
          setPending(null);
          dialog.close();
        }),
      );
    } else {
      parts.push(
        button({ class: "big-btn" }, t("acctSignInShort"), () => {
          setPending(code);
          dialog.close();
          openAccount();
        }),
      );
    }
    return parts;
  }

  // ---- Ficha de un amigo -------------------------------------------------------------

  function friendView() {
    const friend = data?.friends.find((f) => f.id === current);
    if (!friend) return listView();
    const g = giftState(friend.gifts, data.today);
    const since = new Intl.DateTimeFormat(locale, { month: "short", year: "numeric" }).format(new Date(friend.since));

    const mine = getDex();
    const myIds = Object.entries(mine.entries ?? {}).filter(([, e]) => e.status === "caught").map(([id]) => id);
    const theirGens = caughtByGeneration(friend.caught_ids);
    const myGens = caughtByGeneration(myIds);

    const todayByMode = new Map(friend.today.map((r) => [r.mode, r]));
    const modes = h(
      "ul",
      { class: "friend-modes" },
      ...getCollections().map((c) => {
        const r = todayByMode.get(c.id);
        const [cls, label] = !r ? ["none", "—"] : r.status === "won" ? ["won", `✓ ${r.score}/6`] : ["lost", "✗"];
        return h("li", { class: `friend-mode friend-mode--${cls}` }, h("span", { class: "friend-mode-name", text: c.menu?.kicker ?? c.title }), h("span", { class: "digits", text: label }));
      }),
    );

    const gens = h(
      "ol",
      { class: "compare" },
      ...GENERATION_RANGES.map(([from, to], i) => {
        const total = to - from + 1;
        return h(
          "li",
          { class: "compare-row" },
          h("span", { class: "compare-gen", text: ROMAN[i] }),
          h("span", { class: "compare-bars" },
            h("span", { class: "compare-bar compare-bar--them", style: `--w: ${(100 * theirGens[i]) / total}%` }),
            h("span", { class: "compare-bar compare-bar--me", style: `--w: ${(100 * myGens[i]) / total}%` }),
          ),
          h("span", { class: "compare-nums digits", text: `${theirGens[i]}·${myGens[i]}` }),
        );
      }),
    );

    const recent = friend.recent.length
      ? h("ul", { class: "friend-recent" }, ...friend.recent.map((r) => h("li", { title: names.get(r.answer) ?? `#${r.answer}` },
          h("img", { src: `${dataDir}/${r.mode}/art/${r.puzzle_id}.webp`, alt: names.get(r.answer) ?? "", loading: "lazy", decoding: "async" }))))
      : h("p", { class: "acct-text", text: t("frNoRecent") });

    const giftText = g.received
      ? t("frTheySent", { name: friend.name, sticker: stickerLabel(g.received) })
      : g.sent
        ? t("frWaiting", { name: friend.name })
        : t("frSendFirst", { name: friend.name });

    const remove = button({ class: "text-btn text-btn--danger" }, t("frRemove"), async () => {
      if (!window.confirm(t("frRemoveConfirm", { name: friend.name }))) return;
      try {
        await api.removeFriend(friend.id);
        data.friends = data.friends.filter((f) => f.id !== friend.id);
        summarize();
        go("list");
      } catch {
        toast(t("authErrGeneric"), { tone: "error" });
      }
    });

    return [
      header(friend.name, () => go("list")),
      h(
        "section",
        { class: "trainer-card" },
        h("div", { class: "trainer-card-top" }, h("span", { class: "trainer-card-kicker", text: "TRAINER ID" }), h("span", { class: "trainer-since", text: t("frSince", { date: since }) })),
        h(
          "div",
          { class: "trainer-card-main" },
          h("span", { class: "trainer-photo" }, avatarEl(friend.avatar, dataDir, "xl")),
          h("div", { class: "trainer-card-info" }, h("p", { class: "friend-card-name", text: friend.name }),
            h("p", { class: `friend-card-streak${g.atRisk ? " is-at-risk" : ""}` }, `🔥 ${t("frStreakDays", { n: g.streak })}`)),
        ),
        h(
          "dl",
          { class: "trainer-stats trainer-stats--3" },
          h("div", {}, h("dt", { text: t("acctCaught") }), h("dd", { class: "digits", text: String(friend.caught) })),
          h("div", {}, h("dt", { text: t("frPlayStreak") }), h("dd", { class: "digits", text: String(playStreak(friend.days, data.today)) })),
          h("div", {}, h("dt", { text: t("frYourCatches") }), h("dd", { class: "digits", text: String(dexCounts(mine).caught) })),
        ),
      ),
      onBattle
        ? h("div", { class: "acct-actions acct-actions--row friend-battle" },
            button({ class: "big-btn" }, [icon("i-swords"), t("btChallenge")], () => {
              dialog.close();
              onBattle(friend, "live");
            }),
            friend.team?.length
              ? button({ class: "big-btn big-btn--quiet" }, t("btVsTeam"), () => {
                  dialog.close();
                  onBattle(friend, "team");
                })
              : "")
        : "",
      h("p", { class: "acct-section-title", text: t("frGiftTitle") }),
      h("p", { class: "acct-text", text: giftText }),
      g.atRisk ? h("p", { class: "acct-msg acct-msg--warn", text: t("frAtRisk", { n: g.streak }) }) : "",
      stickerPicker(friend, g.sent),
      h("p", { class: "acct-section-title", text: t("frToday") }),
      modes,
      h("p", { class: "acct-section-title" }, t("frDexTitle"), h("span", { class: "compare-legend" },
        h("i", { class: "compare-dot compare-dot--them" }), friend.name, h("i", { class: "compare-dot compare-dot--me" }), t("frYou"))),
      gens,
      h("p", { class: "acct-section-title", text: t("frRecent") }),
      recent,
      h("div", { class: "acct-extras" }, remove),
    ];
  }

  function signedOutView() {
    return [
      header(t("frTitle")),
      h("div", { class: "friends-empty" },
        h("p", { class: "acct-hero-title", text: t("frSignedOutTitle") }),
        h("p", { class: "acct-text", text: t("frSignedOutText") })),
      button({ class: "big-btn" }, t("acctSignInShort"), () => {
        dialog.close();
        openAccount();
      }),
    ];
  }

  function render() {
    const signedIn = cloud.state.status === "signed-in";
    if (!signedIn && view !== "invite") view = "signed-out";
    if (signedIn && view === "signed-out") view = "list";
    const views = { list: listView, add: addView, friend: friendView, invite: inviteView, "signed-out": signedOutView };
    body.replaceChildren(...views[view]().filter(Boolean));
    body.dataset.view = view;
  }

  async function openInvite(code) {
    invite = { code, preview: null };
    view = "invite";
    render();
    if (!dialog.open) dialog.showModal();
    try {
      const preview = await api.previewFriend(code);
      invite = preview ? { code, preview } : { code, error: t("frBadCode") };
    } catch {
      invite = { code, error: t("authErrNetwork") };
    }
    render();
  }

  cloud.events.addEventListener("change", () => {
    if (cloud.state.status !== "signed-in") {
      data = null;
      onSummary({ count: 0, friends: [] });
    }
  });

  return {
    open() {
      view = cloud.state.status === "signed-in" ? "list" : "signed-out";
      render();
      dialog.showModal();
      if (cloud.state.status === "signed-in") {
        if (!names.size) loadNames().then(() => dialog.open && view === "friend" && render());
        refresh().then(markSeen);
      }
    },
    openInvite,
    refresh,
    /** Tras iniciar sesión: si había un enlace de amigo pendiente, se ofrece añadirlo. */
    resumePending() {
      const code = pendingFriendCode();
      if (code && cloud.state.status === "signed-in") openInvite(code);
    },
  };
}
