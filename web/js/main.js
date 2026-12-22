/**
 * Arranque: sin ?modo= enseña el menú principal (regiones y tu Pokédex); con
 * ?modo=<región> carga el Pokémon del día de esa región y crea la partida.
 *
 * Estructura de js/:
 *   core/    lógica pura, sin DOM (reglas, pistas, Pokédex, estadísticas, fechas,
 *            búsqueda, texto para compartir). Se prueba en dev/tests.html.
 *   render/  animación de epiciclos en canvas.
 *   ui/      piezas de interfaz (combobox, toasts, estadísticas, menú, Pokédex).
 *   app/     lo propio de esta página: configuración, datos, guardado,
 *            compartir y el controlador de la partida.
 */

import { SITE } from "./app/config.js";
import { GameController } from "./app/controller.js";
import {
  NoPuzzleError,
  homeUrl,
  loadCollections,
  loadToday,
  modeUrl,
  pickCollection,
  shareUrl,
  today,
  loadDexEntry,
} from "./app/data.js";
import { LANG, LOCALE, setupLanguage, t } from "./app/i18n.js";
import {
  clearProgressHash,
  importProgress,
  movedProgressInHash,
  moveToHome,
  progressInHash,
  progressLink,
} from "./app/progress.js";
import { accountsEnabled } from "./app/account-config.js";
import * as cloud from "./app/cloud.js";
import { copyToClipboard } from "./app/share-action.js";
import { GameStorage, dexStore } from "./app/storage.js";
import { DEX_SIZE, dexCounts, emptyDex } from "./core/dex.js";
import { avatarEl, createAccountView } from "./ui/account-view.js";
import { createFriendsView } from "./ui/friends-view.js";
import { FRIEND_PARAM } from "./app/friends-api.js";
import { parseFriendCode } from "./core/friends.js";
import { openDexEntry } from "./ui/dex-entry.js";
import { renderDex, renderDexKeys } from "./ui/dex-view.js";
import { byId } from "./ui/dom.js";
import { fitToViewport } from "./ui/fit.js";
import { renderHomeDex, renderModes } from "./ui/home-view.js";
import { createToaster } from "./ui/toast.js";

const toast = createToaster(byId("toasts"));
const prefs = new GameStorage("app");

/**
 * Cómo va hoy un modo, según su partida guardada: "won", "lost", "playing" o
 * "new" (no jugado hoy). Con la puntuación si ya ha acabado.
 * @param {string} collectionId
 * @param {string} today Fecha del puzzle de hoy (YYYY-MM-DD).
 */
function modeStatus(collectionId, today) {
  const saved = new GameStorage(collectionId).read("game", null);
  if (!saved || saved.date !== today) return { kind: "new" };
  if (saved.status === "playing") return { kind: "playing" };
  const score = `${saved.attempts?.length ?? 0}/${saved.levels?.length ?? 6}`;
  return { kind: saved.status === "won" ? "won" : "lost", score };
}

/** Pestaña con la que se abre la Pokédex (0 = Gen I): la del modo que se juega. */
let dexGeneration = 0;

/** Cuenta de la Pokédex en la tapa (escritorio). */
function updateDexFlap() {
  const dex = dexStore.load(emptyDex());
  const { caught, seen } = dexCounts(dex);
  byId("dex-flap-count").textContent = `${t("dexCount", { caught, seen })} · ${t("dexOf", { total: DEX_SIZE })}`;
  renderDexKeys(byId("dex-flap-gens"), dex);
}

function openDex() {
  const dex = dexStore.load(emptyDex());
  const { caught, seen } = dexCounts(dex);
  byId("dex-caught").textContent = String(caught);
  byId("dex-seen").textContent = String(seen);
  byId("dex-total").textContent = t("dexOf", { total: DEX_SIZE });
  renderDex({
    tabs: byId("dex-tabs"),
    grid: byId("dex-grid"),
    dex,
    generation: dexGeneration,
    dataDir: SITE.dataDir,
    locale: LOCALE,
    t,
    onOpen: (slot, from) =>
      openDexEntry({
        dialog: /** @type {HTMLDialogElement} */ (byId("dex-entry")),
        title: byId("dex-entry-title"),
        num: byId("dex-entry-num"),
        body: byId("dex-entry-body"),
        slot,
        from,
        load: loadDexEntry,
        dataDir: SITE.dataDir,
        lang: LANG,
        locale: LOCALE,
        t,
      }),
  });
  /** @type {HTMLDialogElement} */ (byId("dex-dialog")).showModal();
}

/** Diálogos de ayuda y estadísticas; la ayuda se abre sola la primera vez. */
function setupDialogs(getGame) {
  const help = /** @type {HTMLDialogElement} */ (byId("help-dialog"));
  byId("open-help").addEventListener("click", () => help.showModal());
  for (const id of ["open-dex", "dex-flap", "result-dex", "result-dex-link"]) {
    byId(id).addEventListener("click", openDex);
  }
  updateDexFlap();
  byId("open-stats").addEventListener("click", () => getGame()?.openStats());
  byId("result-stats").addEventListener("click", () => getGame()?.openStats());
  // Clic en el fondo (fuera de la tarjeta) cierra el diálogo.
  for (const dialog of document.querySelectorAll("dialog")) {
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) dialog.close();
    });
  }
  if (!prefs.read("seenHelp", false)) {
    help.showModal();
    help.addEventListener("close", () => prefs.write("seenHelp", true), { once: true });
  }
}

// ---- Combate (se carga la primera vez que hace falta) -------------------------------

let battleHubPromise = null;

/** "Combate": combates y ranking (ui/battle-hub.js, import dinámico). */
function battleHub() {
  battleHubPromise ??= import("./ui/battle-hub.js").then(({ createBattleHub }) =>
    createBattleHub({
      dialog: /** @type {HTMLDialogElement} */ (byId("battle-hub")),
      body: byId("battle-hub-body"),
      battleDialog: /** @type {HTMLDialogElement} */ (byId("battle-dialog")),
      battleRoot: byId("battle-root"),
      inviteDialog: /** @type {HTMLDialogElement} */ (byId("battle-invite")),
      inviteBody: byId("battle-invite-body"),
      t,
      lang: LANG,
      dataDir: SITE.dataDir,
      toast,
      openAccount: () => account?.open(),
    }),
  );
  battleHubPromise.catch((error) => {
    console.error(error);
    battleHubPromise = null;
    toast(t("btLoadError"), { tone: "error" });
  });
  return battleHubPromise;
}

function setupBattle() {
  const open = (tab) => () => {
    for (const d of document.querySelectorAll("dialog[open]")) /** @type {HTMLDialogElement} */ (d).close();
    battleHub().then((hub) => hub.open(tab));
  };
  byId("home-battle").addEventListener("click", open("fight"));
  byId("home-rank").addEventListener("click", open("rank"));
  byId("result-battle").addEventListener("click", open("fight"));
  // Enlace directo: epidex.app/#combate (o #ranking).
  const fromHash = { "#combate": "fight", "#battle": "fight", "#ranking": "rank" }[window.location.hash];
  if (fromHash) open(fromHash)();
}

/** Enseña las zonas de una pantalla ("home" o "game") y deja ocultas las de la otra. */
function show(view) {
  document.body.dataset.view = view;
  for (const el of document.querySelectorAll(`[data-${view}]`)) el.hidden = false;
}

/**
 * Con la web guardada en el móvil (sw.js), guarda también esta página y lo que ha
 * usado (se cargó antes de que el guardado estuviera activo) y trae por detrás la
 * partida de hoy de cada modo: al cambiar de pantalla ya está todo y no espera a la red.
 * @param {Array<{id: string}>} collections
 * @param {string} [current] la que ya está abierta
 */
function prefetchModes(collections, current) {
  const sw = navigator.serviceWorker;
  if (!sw) return;
  const idle = window.requestIdleCallback ?? ((fn) => setTimeout(fn, 1));
  const run = () =>
    idle(async () => {
      const own = performance
        .getEntriesByType("resource")
        .map((e) => e.name)
        .filter((u) => u.startsWith(`${location.origin}/`));
      for (const url of [location.pathname, ...new Set(own)]) {
        await fetch(url).catch(() => {});
      }
      for (const c of collections) {
        if (c.id !== current) await loadToday(c).catch(() => {});
      }
    });
  if (sw.controller) setTimeout(run, 2000);
  else sw.addEventListener("controllerchange", () => setTimeout(run, 500), { once: true });
}

async function start() {
  let game = null;
  setupDialogs(() => game);
  const refit = fitToViewport(byId("device"), () => game?.renderer.resize());
  try {
    const collections = await loadCollections();
    allCollections = collections;
    const collection = pickCollection(collections);

    if (!collection) {
      // Menú principal: regiones a un lado y tu Pokédex al otro.
      const date = await today(collections[0]);
      // Se puede repetir: si la nube trae progreso nuevo, se repinta sin recargar.
      refreshHome = () => {
        renderModes({
          collections,
          status: (id) => modeStatus(id, date),
          href: modeUrl,
          t,
          dataDir: SITE.dataDir,
        });
        renderHomeDex({ dex: dexStore.load(emptyDex()), collections, dataDir: SITE.dataDir, t });
        updateDexFlap();
      };
      refreshHome();
      byId("home-open-dex").addEventListener("click", openDex);
      show("home");
      prefetchModes(collections);
      return;
    }

    const data = await loadToday(collection);
    for (const id of ["open-modes", "other-mode"]) byId(id).setAttribute("href", homeUrl());
    const gen = /^gen(\d)$/.exec(collection.id);
    // En "todas" no se abre por la generación del Pokémon de hoy: sería una pista gratis.
    dexGeneration = gen ? Number(gen[1]) - 1 : 0;
    // Primero la vista y después la partida: así lo que oculta la partida (los controles
    // si ya ha acabado, p. ej. al recargar) no lo vuelve a enseñar show().
    show("game");
    game = new GameController({
      collection,
      shareLink: shareUrl(collection.id),
      toast,
      onDexChange: updateDexFlap,
      ...data,
    });
    byId("open-stats").hidden = false;
    prefetchModes(collections, collection.id);
    window.game = game; // accesible desde la consola para depurar
  } catch (error) {
    if (!(error instanceof NoPuzzleError)) console.error(error);
    const notice = byId("notice");
    notice.textContent = error.message;
    notice.hidden = false;
  } finally {
    byId("loading").remove();
    refit();
  }
}

/** Aviso tras unir progreso (también tras recargar, si se unió desde el diálogo). */
function announceSync(changes) {
  if (changes === 0) return toast(t("syncNothing"));
  const { caught } = dexCounts(dexStore.load(emptyDex()));
  toast(t("syncDone", { caught }), { tone: "success" });
}

/** "Pasar mi progreso": copiar el enlace y unir uno pegado. */
function setupSync() {
  byId("sync-copy").addEventListener("click", async () => {
    const ok = await copyToClipboard(await progressLink());
    toast(t(ok ? "syncCopied" : "copyFailed"), { tone: ok ? "success" : "error" });
  });
  byId("sync-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = /** @type {HTMLInputElement} */ (byId("sync-input"));
    if (!input.value.trim()) return;
    try {
      const changes = await importProgress(input.value);
      // Recarga para que todo (partida, rachas, menú) lea lo unido.
      sessionStorage.setItem("epidex:synced", String(changes));
      window.location.reload();
    } catch {
      toast(t("syncError"), { tone: "error" });
    }
  });
}

/** Si se ha abierto un enlace con progreso, se une antes de arrancar. */
async function syncFromLink() {
  const moved = movedProgressInHash();
  if (moved) {
    // Viene del dominio viejo: es su propio progreso, se une sin preguntar.
    clearProgressHash();
    try {
      await importProgress(moved);
    } catch {
      toast(t("syncError"), { tone: "error" });
    }
    return;
  }
  const code = progressInHash();
  if (!code) return;
  clearProgressHash();
  if (!window.confirm(t("syncConfirm"))) return;
  try {
    announceSync(await importProgress(code));
  } catch {
    toast(t("syncError"), { tone: "error" });
  }
}

// ---- Cuenta (Supabase) ---------------------------------------------------------

/**
 * Lo que se espera a la nube antes de enseñar la partida (con ?modo=): así sale ya
 * acabada si se jugó en otro dispositivo. El menú no espera nada: se pinta con lo
 * guardado y se repinta si llega algo nuevo (antes se esperaban hasta 3,5 s con la
 * pantalla de carga y, si tardaba más, se recargaba la página entera).
 */
const CLOUD_WAIT_MS = 1500;
/** Si ya se sincronizó hace menos de esto (p. ej. en el menú), la partida no espera. */
const RECENT_SYNC_MS = 10 * 60 * 1000;

/** Menú principal ya pintado: vuelve a pintarlo con el progreso guardado. */
let refreshHome = null;

/** Ha llegado progreso nuevo de la nube: el menú se repinta; en una partida, aviso. */
function progressArrived() {
  if (document.body.dataset.view === "home" && refreshHome) refreshHome();
  toast(t("acctUpdated"), { tone: "success", duration: 4000 });
}

let account = null;
let friends = null;
/** Modos de juego (se cargan al arrancar; los usa "Amigos"). */
let allCollections = [];

const AFTER_RELOAD_KEY = "epidex:after-reload";

/**
 * Recarga para que todo (partida, rachas, menú) lea el progreso nuevo. Tras
 * recargar se enseñan los avisos y, si se pide, se vuelve a abrir la ficha.
 * @param {{reopen?: boolean | "always", notes?: string[]}} [after]  "always": también sin sesión
 */
function reloadWithProgress(after = {}) {
  try {
    sessionStorage.setItem(AFTER_RELOAD_KEY, JSON.stringify(after));
  } catch {
    // Sin sessionStorage: se recarga sin avisos.
  }
  window.location.reload();
}

/** Lo pendiente de reloadWithProgress (después de arrancar). */
function afterReload() {
  let after = null;
  try {
    after = JSON.parse(sessionStorage.getItem(AFTER_RELOAD_KEY) ?? "null");
    sessionStorage.removeItem(AFTER_RELOAD_KEY);
  } catch {
    return;
  }
  if (!after) return;
  for (const note of after.notes ?? []) toast(note, { tone: "success", duration: 3200 });
  if (after.reopen === "always" || (after.reopen && cloud.state.status === "signed-in")) account?.open();
}

/** Botón de la cabecera y ficha del menú: la foto y el nombre, o "Entrar". */
function renderAccountBadges() {
  const { status, profile } = cloud.state;
  const signedIn = status === "signed-in";
  const btn = byId("open-account");
  const chip = byId("home-trainer");
  btn.classList.toggle("is-signed-in", signedIn);
  btn.setAttribute("aria-label", signedIn ? t("acctTrainerCard") : t("acctTitle"));
  btn.title = btn.getAttribute("aria-label") ?? "";
  byId("open-account-face").replaceChildren(
    ...(signedIn ? [avatarEl(profile?.avatar, SITE.dataDir, "fill")] : []),
  );
  chip.classList.toggle("is-signed-in", signedIn);
  byId("home-trainer-avatar").replaceChildren(avatarEl(signedIn ? profile?.avatar : null, SITE.dataDir, "sm"));
  byId("home-trainer-kicker").textContent = signedIn
    ? cloud.state.syncError
      ? t("acctSyncError")
      : cloud.state.syncing
        ? t("acctSyncing")
        : t("acctSynced")
    : t("acctGuestShort");
  byId("home-trainer-name").textContent = signedIn ? (profile?.name ?? "…") : t("acctSaveCta");
  byId("home-trainer-cta").textContent = signedIn ? t("acctView") : t("acctSignInShort");
}

/** Botón "Amigos" del menú: caras de los primeros y regalos sin ver. */
function renderFriendsBadge({ count, friends: list }) {
  const badge = byId("home-friends-badge");
  badge.hidden = count === 0;
  badge.textContent = String(count);
  badge.title = t("frBadge", { n: count });
  byId("home-friends-faces").replaceChildren(
    ...list.slice(0, 3).map((f) => avatarEl(f.avatar, SITE.dataDir, "xs")),
  );
}

/** Enlace de amigo (?amigo=CÓDIGO): se quita de la URL y se ofrece añadirlo. */
function friendFromLink() {
  const url = new URL(window.location.href);
  const raw = url.searchParams.get(FRIEND_PARAM);
  if (raw === null) return;
  url.searchParams.delete(FRIEND_PARAM);
  window.history.replaceState(null, "", url);
  const code = parseFriendCode(raw);
  if (code && friends) friends.openInvite(code);
}

/** Cuentas: botón, diálogo y subir lo guardado. Sin Supabase configurado, nada. */
function setupAccount() {
  if (!accountsEnabled()) return;
  account = createAccountView({
    dialog: /** @type {HTMLDialogElement} */ (byId("account-dialog")),
    body: byId("account-body"),
    t,
    dataDir: SITE.dataDir,
    locale: LOCALE,
    legalHref: byId("legal-link").getAttribute("href") ?? "legal/",
    toast,
    getDex: () => dexStore.load(emptyDex()),
    onProgressChanged: reloadWithProgress,
    onOpenFriends: () => friends?.open(),
  });
  friends = createFriendsView({
    dialog: /** @type {HTMLDialogElement} */ (byId("friends-dialog")),
    body: byId("friends-body"),
    t,
    dataDir: SITE.dataDir,
    locale: LOCALE,
    getCollections: () => allCollections,
    getDex: () => dexStore.load(emptyDex()),
    toast,
    openAccount: () => account?.open(),
    onSummary: renderFriendsBadge,
    onBattle: (friend, mode) => battleHub().then((hub) => hub.withFriend(friend, mode)),
  });
  for (const id of ["home-friends", "result-friends"]) {
    byId(id).hidden = false;
    byId(id).addEventListener("click", () => friends?.open());
  }
  // Al entrar: el aviso de regalos y, si se abrió el enlace de un amigo sin sesión, añadirlo.
  let wasSignedIn = false;
  cloud.events.addEventListener("change", () => {
    const signedIn = cloud.state.status === "signed-in";
    if (signedIn && !wasSignedIn) {
      friends?.refresh();
      friends?.resumePending();
      // Retos que te lleguen y "en línea" para tus amigos (sin frenar el arranque).
      setTimeout(() => battleHub().then((hub) => hub.watch()), 1200);
    }
    wasSignedIn = signedIn;
  });
  for (const id of ["open-account", "home-trainer"]) {
    byId(id).hidden = false;
    byId(id).addEventListener("click", () => account.open());
  }
  renderAccountBadges();
  cloud.events.addEventListener("change", renderAccountBadges);

  // La partida a medias se sube enseguida (para seguirla en otro dispositivo).
  window.addEventListener("epidex:saved", (e) => {
    if (/** @type {CustomEvent} */ (e).detail === "game") cloud.scheduleSync();
  });
  // Partida terminada: con cuenta, al servidor (que la comprueba); sin cuenta,
  // una invitación a crearla (como mucho una vez al día).
  window.addEventListener("epidex:finished", (e) => {
    const { mode, game } = /** @type {CustomEvent} */ (e).detail;
    if (cloud.state.status === "signed-in") cloud.submitResult(mode, game);
    else if (prefs.read("nudgeDate", "") !== game.date) {
      prefs.write("nudgeDate", game.date);
      setTimeout(() => openNudge(game), NUDGE_DELAY_MS);
    }
  });
  setupNudge();
  // Al volver a la pestaña, trae lo jugado en otro dispositivo.
  document.addEventListener("visibilitychange", () => {
    if (cloud.state.status !== "signed-in") return;
    if (document.visibilityState === "hidden") {
      cloud.scheduleSync(0);
      return;
    }
    cloud.sync().then(
      (changes) => {
        if (changes > 0) progressArrived();
      },
      () => {},
    );
  });
}

/** Tras acabar, se deja ver el resultado antes de invitar a crear la cuenta. */
const NUDGE_DELAY_MS = 2600;

/** "Inicia sesión para no perder tu progreso", tras una partida sin cuenta. */
function openNudge(game) {
  const dialog = /** @type {HTMLDialogElement} */ (byId("nudge-dialog"));
  if (cloud.state.status === "signed-in" || document.querySelector("dialog[open]")) return;
  const won = game.status === "won";
  const art = document.getElementById("reveal")?.getAttribute("src");
  // El Pokémon de la partida (o Pikachu) en la pantalla LCD.
  const face = avatarEl(null, SITE.dataDir, "lg");
  if (art) face.querySelector("img")?.setAttribute("src", art);
  byId("nudge-art").replaceChildren(face);
  const name = byId("result-answer").textContent ?? "";
  byId("nudge-kicker").textContent = won && name ? t("nudgeCaught", { name }) : t("nudgeKicker");
  dialog.showModal();
  // Botón oficial de Google (si carga, sustituye al nuestro).
  const slot = byId("nudge-google-slot");
  cloud
    .renderGoogleButton(slot, {
      locale: LOCALE,
      onCredential: (signIn) => {
        dialog.close();
        account?.completeSignIn(signIn);
      },
    })
    .then((ok) => {
      slot.hidden = !ok;
      byId("nudge-google").hidden = ok;
    });
}

function setupNudge() {
  const dialog = /** @type {HTMLDialogElement} */ (byId("nudge-dialog"));
  byId("nudge-google").addEventListener("click", () =>
    cloud.signInWithGoogle().catch(() => toast(t("authErrNetwork"), { tone: "error" })),
  );
  byId("nudge-email").addEventListener("click", () => {
    dialog.close();
    account?.open();
  });
}

/** Recupera la sesión y une el progreso de la nube antes de empezar (con un límite). */
async function cloudBeforeStart() {
  if (!account) return;
  const returning = new URLSearchParams(window.location.search).has("code");
  const ready = cloud.init().catch((error) => {
    console.warn("Cuenta no disponible:", error);
    return { changes: 0, error: null };
  });
  const mode = new URLSearchParams(window.location.search).get("modo");
  const inGame = mode !== null;
  // Recién sincronizado (se viene del menú): se juega ya. Si la nube trae otra
  // partida de este modo (jugada en otro dispositivo), se recarga para enseñarla.
  const wait = inGame && !cloud.syncedWithin(RECENT_SYNC_MS) ? CLOUD_WAIT_MS : 0;
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), wait));
  const first = await Promise.race([ready, timeout]);
  const after = (result) => {
    if (result?.error) account.showError(result.error);
    else if (result?.confirmedElsewhere) account.showError(t("acctConfirmed"), "ok");
    else if (cloud.state.recovery && cloud.state.user) account.open();
    else if (returning && cloud.state.user) {
      toast(t("acctWelcome", { name: cloud.state.profile?.name ?? "" }), { tone: "success" });
      if (cloud.state.imported > 0) toast(t("acctImported"), { tone: "success", duration: 3500 });
    }
  };
  if (first) return after(first);
  // La nube tarda: se juega ya y, si trae algo nuevo, se avisa.
  ready.then((result) => {
    after(result);
    if (result.changes === 0) return;
    if (inGame && cloud.state.changedKeys.includes(`${mode}:game`)) reloadWithProgress({ notes: [t("acctUpdated")] });
    else progressArrived();
  });
}

/**
 * Tu ficha y el botón de amigos: en escritorio, junto a tu Pokédex; en móvil,
 * arriba del todo (si no, quedan al fondo, después de todas las regiones).
 */
function placeMeChips() {
  const wide = window.matchMedia("(min-width: 900px) and (min-height: 540px), (min-width: 900px) and (hover: hover) and (pointer: fine)");
  const place = () => {
    const chips = [byId("home-trainer"), byId("home-friends"), byId("home-arena")];
    if (wide.matches) byId("home-dex-title").closest(".home-dex").prepend(...chips);
    else byId("home-me").append(...chips);
  };
  place();
  wide.addEventListener("change", place);
}

async function boot() {
  placeMeChips();
  setupBattle();
  setupSync();
  setupAccount();
  try {
    const after = sessionStorage.getItem("epidex:synced");
    if (after !== null) {
      sessionStorage.removeItem("epidex:synced");
      announceSync(Number(after));
    }
  } catch {
    // Sin sessionStorage: no hay aviso pendiente.
  }
  await syncFromLink();
  await cloudBeforeStart();
  await start();
  afterReload();
  friendFromLink();
}

moveToHome(SITE).then((leaving) => {
  if (!leaving && !setupLanguage()) boot();
});
