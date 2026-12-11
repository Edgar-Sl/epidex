/**
 * Cuentas y progreso en la nube (Supabase): iniciar sesión con Google o con
 * correo y contraseña, perfil (nombre y foto) y sincronizar el progreso.
 *
 * Con sesión, manda la cuenta: cada partida terminada se envía al servidor, que
 * la comprueba contra el calendario (supabase/schema.sql, record_result), y las
 * estadísticas, las rachas y la Pokédex se reconstruyen a partir de lo
 * comprobado (core/account-progress.js). Lo jugado sin cuenta se añade solo la
 * primera vez que se entra con él (import_guest_progress).
 *
 * La librería de Supabase (vendor/supabase.js, ~60 KB comprimida) solo se
 * descarga si hay sesión guardada o cuando se abre "Tu cuenta": quien juega sin
 * cuenta no la descarga nunca.
 *
 * Nada aquí toca el DOM; la interfaz está en ui/account-view.js.
 */

import { GOOGLE_CLIENT_ID, SUPABASE, accountsEnabled } from "./account-config.js";
import { SITE } from "./config.js";
import { readProgress } from "./progress.js";
import { deriveProgress, guestItems, playingGames, progressToWrite } from "../core/account-progress.js";
import { isSyncedKey, mergeProgress, sameJson } from "../core/sync.js";
import { dateInTimeZone } from "../core/dates.js";
import { cleanName, fallbackName } from "../core/avatar.js";

const PREFIX = "epidex:v1:"; // el de app/storage.js
const AUTH_KEY = "epidex:auth"; // dónde guarda Supabase la sesión
const URL_FLAG = "cuenta"; // ?cuenta=nueva-clave al volver del correo de "olvidé la contraseña"
const AUTH_PARAMS = ["code", "error", "error_code", "error_description", URL_FLAG];

/**
 * @typedef {{id: string, name: string, avatar: string | null, created_at?: string}} Profile
 * @typedef {{
 *   status: "off" | "signed-out" | "signed-in",
 *   user: any,
 *   profile: Profile | null,
 *   syncing: boolean,
 *   lastSync: number | null,
 *   syncError: boolean,
 *   recovery: boolean,
 * }} CloudState
 */

/** @type {CloudState} */
export const state = {
  status: accountsEnabled() ? "signed-out" : "off",
  user: null,
  profile: null,
  syncing: false,
  lastSync: null,
  syncError: false,
  recovery: false, // vuelve del correo para poner una contraseña nueva
  imported: 0, // días de invitado añadidos a la cuenta en esta visita
  /** @type {string[]} Claves que cambió la última sincronización ("gen1:game"...). */
  changedKeys: [],
};

const LAST_SYNC_KEY = "epidex:last-sync"; // {user, t}: la última sincronización buena
/** Sincronizado hace menos de esto: al abrir otra página no se vuelve a sincronizar. */
const SKIP_SYNC_MS = 2 * 60 * 1000;

/**
 * ¿Se sincronizó esta cuenta en este navegador hace menos de `ms`? Al pasar del
 * menú a una partida (otra página) no hace falta volver a esperar a la nube.
 * @param {number} ms
 */
export function syncedWithin(ms) {
  try {
    const last = JSON.parse(window.localStorage.getItem(LAST_SYNC_KEY) ?? "null");
    const auth = window.localStorage.getItem(AUTH_KEY) ?? "";
    return Boolean(last?.user && auth.includes(last.user) && Date.now() - last.t < ms && Date.now() >= last.t);
  } catch {
    return false;
  }
}

/** Avisa a la interfaz de cualquier cambio de `state`. */
export const events = new EventTarget();
const emit = () => events.dispatchEvent(new Event("change"));

// ---- Cliente (carga diferida) ------------------------------------------------

let clientPromise = null;

/** Cliente de Supabase; la primera llamada descarga la librería. */
export function client() {
  clientPromise ??= import("../../vendor/supabase.js").then(({ createClient }) => {
    const sb = createClient(SUPABASE.url, SUPABASE.anonKey, {
      auth: {
        storageKey: AUTH_KEY,
        flowType: "pkce",
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
    sb.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") state.recovery = true;
      // Fuera del callback: Supabase no deja llamarse a sí mismo desde aquí.
      setTimeout(() => setUser(session?.user ?? null), 0);
    });
    return sb;
  });
  return clientPromise;
}

/** ¿Hay una sesión guardada o se vuelve de iniciar sesión (Google, correo)? */
function sessionHint() {
  try {
    if (window.localStorage.getItem(AUTH_KEY)) return true;
  } catch {
    // Sin almacenamiento no hay sesión guardada.
  }
  const params = new URLSearchParams(window.location.search);
  return AUTH_PARAMS.some((p) => params.has(p));
}

/** Quita de la barra de direcciones lo que deja el inicio de sesión (?code=...). */
function cleanUrl() {
  const url = new URL(window.location.href);
  let dirty = false;
  for (const p of AUTH_PARAMS) {
    if (url.searchParams.has(p)) {
      url.searchParams.delete(p);
      dirty = true;
    }
  }
  if (dirty) window.history.replaceState(null, "", url);
}

/** Error que trae la URL al volver de Google o del correo (enlace caducado...). */
let urlError = null;

/** A dónde volver tras iniciar sesión: esta misma página y modo. */
function returnUrl(extra = {}) {
  const url = new URL(window.location.pathname, window.location.origin);
  const mode = new URLSearchParams(window.location.search).get("modo");
  if (mode) url.searchParams.set("modo", mode);
  for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v);
  return url.toString();
}

let lastUserId = null;
/** La próxima sincronización es la primera de esta sesión. */
let freshSignIn = false;

async function setUser(user) {
  const was = lastUserId;
  lastUserId = user?.id ?? null;
  state.user = user;
  state.status = user ? "signed-in" : accountsEnabled() ? "signed-out" : "off";
  if (!user) state.profile = null;
  emit();
  if (user && user.id !== was) {
    try {
      state.profile = await loadProfile(user);
    } catch (error) {
      console.warn("No se pudo leer el perfil:", error);
      state.profile = { id: user.id, name: displayNameOf(user), avatar: googlePhoto(user) };
    }
    emit();
  }
}

/**
 * Arranque. Si hay sesión (o se vuelve de Google), la recupera y une el
 * progreso antes de que empiece la partida.
 * @returns {Promise<{changes: number, error: string | null, confirmedElsewhere?: boolean}>}
 */
export async function init() {
  if (!accountsEnabled()) return { changes: 0, error: null };
  const params = new URLSearchParams(window.location.search);
  state.recovery = params.get(URL_FLAG) === "nueva-clave";
  urlError = params.get("error_description");
  if (!sessionHint()) return { changes: 0, error: null };
  const sb = await client();
  const { data } = await sb.auth.getSession();
  freshSignIn = params.has("code"); // vuelve de Google o de confirmar el correo
  cleanUrl();
  await setUser(data.session?.user ?? null);
  let changes = 0;
  // Al cambiar de página (menú -> partida -> menú) no hace falta volver a traerlo
  // todo: si se sincronizó hace nada, se usa lo guardado. Al volver a la pestaña y
  // al acabar una partida se sincroniza igual (main.js).
  if (state.user && (freshSignIn || !syncedWithin(SKIP_SYNC_MS))) changes = await sync().catch(() => 0);
  // Con ?code= pero sin sesión: suele ser el enlace de confirmación abierto en
  // otro dispositivo o navegador. La cuenta ya está confirmada: basta con entrar.
  const confirmedElsewhere = params.has("code") && !state.user && !urlError;
  return { changes, error: urlError, confirmedElsewhere };
}

// ---- Progreso ------------------------------------------------------------------

const PENDING_KEY = "epidex:pending"; // partidas acabadas aún sin enviar (sin conexión...)

function readPending() {
  try {
    const list = JSON.parse(window.localStorage.getItem(PENDING_KEY) ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writePending(list) {
  try {
    if (list.length) window.localStorage.setItem(PENDING_KEY, JSON.stringify(list));
    else window.localStorage.removeItem(PENDING_KEY);
  } catch {
    // Sin almacenamiento: se intentará solo en esta visita.
  }
}

/**
 * Manda al servidor una partida terminada para que la compruebe y la apunte.
 * Si no hay conexión, queda pendiente y se manda en la siguiente sincronización.
 * @param {string} mode
 * @param {object} game Estado de core/game.js.
 */
export function submitResult(mode, game) {
  if (!state.user) return;
  const list = readPending().filter((p) => !(p.mode === mode && p.date === game.date));
  list.push({ mode, date: game.date, game, user: state.user.id });
  writePending(list);
  scheduleSync(0);
}

/** Envía las partidas pendientes de este usuario. */
async function flushPending(sb) {
  const left = [];
  for (const item of readPending()) {
    if (item.user !== state.user.id) continue; // de otra cuenta: se descarta
    const { error } = await sb.rpc("record_result", { p_mode: item.mode, p_date: item.date, p_game: item.game });
    // 22023 = el servidor la rechaza (día pasado, partida no válida...): no se reintenta.
    if (error && error.code !== "22023") left.push(item);
    else if (error) console.warn("Partida rechazada por el servidor:", error.message);
  }
  writePending(left);
}

let namesPromise = null;

/** Nombres de todos los Pokémon (para la Pokédex que se reconstruye). */
function pokemonNames() {
  namesPromise ??= fetch(`${SITE.dataDir}/all/answers.json`)
    .then((r) => r.json())
    .then((data) => new Map(data.answers.map((a) => [a.id, a.name])))
    .catch(() => {
      namesPromise = null;
      return new Map();
    });
  return namesPromise;
}

function writeLocal(entries) {
  for (const [key, value] of Object.entries(entries)) {
    window.localStorage.setItem(PREFIX + key, JSON.stringify(value));
  }
}

/** Partidas ya reenviadas en esta visita (para no insistir con las que no valen). */
const resent = new Set();

/**
 * Partidas acabadas en este navegador que no están en la cuenta, de `since` en
 * adelante (el servidor solo acepta las de hoy y ayer).
 * @param {Record<string, any>} local
 * @param {{mode: string, date: string}[]} rows
 * @param {string} since "AAAA-MM-DD"
 * @returns {{mode: string, date: string, game: object}[]}
 */
export function finishedNotInAccount(local, rows, since) {
  const have = new Set(rows.map((r) => `${r.mode}|${r.date}`));
  const out = [];
  for (const [key, game] of Object.entries(local)) {
    if (!key.endsWith(":game") || !game?.date || game.date < since || game.status === "playing") continue;
    const mode = key.slice(0, -5);
    if (!have.has(`${mode}|${game.date}`)) out.push({ mode, date: game.date, game });
  }
  return out;
}

let syncChain = Promise.resolve(0);

/**
 * Sincroniza con la cuenta. Las llamadas se hacen de una en una.
 * @returns {Promise<number>} Cuántas cosas han cambiado en este navegador.
 */
export function sync() {
  const run = syncChain.then(syncNow, syncNow);
  syncChain = run.catch(() => 0);
  return run;
}

/**
 * 1. Envía las partidas acabadas pendientes (el servidor las comprueba).
 * 2. La primera vez, añade a la cuenta lo jugado sin cuenta en este navegador.
 * 3. Reconstruye estadísticas, Pokédex y partidas acabadas a partir de lo
 *    comprobado y lo guarda aquí (sustituyendo lo que hubiera).
 * 4. Une las partidas a medias con las de otros dispositivos.
 */
async function syncNow() {
  const user = state.user;
  if (!user) return 0;
  const sb = await client();
  state.syncing = true;
  emit();
  try {
    // El perfil dice si ya se añadió el progreso de invitado: sin él no se sigue
    // (no vaya a borrarse lo de este navegador antes de añadirlo).
    state.profile ??= await loadProfile(user);

    if (freshSignIn) {
      // Recién entrado: las partidas acabadas aquí sin cuenta (hoy o ayer) también
      // se envían; el servidor solo acepta las que sean válidas.
      freshSignIn = false;
      const pending = readPending();
      for (const [key, game] of Object.entries(readProgress())) {
        const mode = key.endsWith(":game") ? key.slice(0, -5) : null;
        if (!mode || game?.status === "playing" || !game?.date) continue;
        if (pending.some((p) => p.mode === mode && p.date === game.date)) continue;
        pending.push({ mode, date: game.date, game, user: user.id });
      }
      writePending(pending);
    }
    await flushPending(sb);

    // Lo jugado sin cuenta se une a la cuenta una sola vez (la primera vez que se
    // entra con progreso de invitado). El servidor solo añade los días que no tenga.
    if (!state.profile.imported_at) {
      const items = guestItems(readProgress());
      if (items.length) {
        const { data: added, error } = await sb.rpc("import_guest_progress", { p_items: items });
        if (error) throw error;
        if (added > 0) state.profile = { ...state.profile, imported_at: new Date().toISOString() };
        state.imported = Number(added) || 0;
      }
    }

    const [{ data: rows, error }, { data: row, error: gameError }, names] = await Promise.all([
      sb.from("results").select("mode, date, puzzle_id, answer, status, score, game").eq("user_id", user.id),
      sb.from("progress").select("data").eq("user_id", user.id).maybeSingle(),
      pokemonNames(),
    ]);
    if (error) throw error;
    if (gameError) throw gameError;

    // Partidas acabadas aquí que la cuenta no tiene (p. ej. rechazadas porque el
    // calendario del servidor estaba sin actualizar): se reenvían, una vez por visita.
    // Si no, la Pokédex se rehacía sin ellas. Lo repetido el servidor lo ignora.
    let results = rows ?? [];
    const yesterday = dateInTimeZone("Europe/Madrid", new Date(Date.now() - 86400000)); // «ayer» con el reloj del servidor (game_today)
    const missing = finishedNotInAccount(readProgress(), results, yesterday).filter((p) => !resent.has(`${p.mode}|${p.date}`));
    if (missing.length) {
      for (const p of missing) resent.add(`${p.mode}|${p.date}`);
      writePending([...readPending(), ...missing.map((p) => ({ ...p, user: user.id }))]);
      await flushPending(sb);
      const again = await sb.from("results").select("mode, date, puzzle_id, answer, status, score, game").eq("user_id", user.id);
      if (again.error) throw again.error;
      results = again.data ?? [];
    }

    const changed = progressToWrite(readProgress(), deriveProgress(results, names));
    writeLocal(changed);
    let count = Object.keys(changed).length;

    // Partidas a medias: las de otros dispositivos que vayan más adelantadas.
    const local = readProgress();
    const remote = row?.data && typeof row.data === "object" ? row.data : {};
    const arrived = mergeProgress(local, playingGames(remote));
    writeLocal(arrived);
    count += Object.keys(arrived).length;
    const mine = playingGames(readProgress());
    if (!sameJson(mine, remote)) {
      const { error: upError } = await sb.from("progress").upsert({ user_id: user.id, data: mine });
      if (upError) throw upError;
    }

    state.lastSync = Date.now();
    state.syncError = false;
    state.changedKeys = [...Object.keys(changed), ...Object.keys(arrived)];
    try {
      window.localStorage.setItem(LAST_SYNC_KEY, JSON.stringify({ user: user.id, t: state.lastSync }));
    } catch {
      // Sin almacenamiento: la próxima página volverá a esperar a la nube.
    }
    return count;
  } catch (error) {
    console.warn("No se pudo sincronizar:", error);
    state.syncError = true;
    throw error;
  } finally {
    state.syncing = false;
    emit();
  }
}

let pushTimer = 0;

/** Sube lo guardado poco después de guardar (agrupa varios guardados seguidos). */
export function scheduleSync(delay = 1500) {
  if (!state.user) return;
  clearTimeout(pushTimer);
  pushTimer = window.setTimeout(() => sync().catch(() => {}), delay);
}

/** Borra de este navegador el progreso (al cerrar sesión: ya está en la nube). */
function clearLocalProgress() {
  try {
    const keys = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const full = window.localStorage.key(i);
      if (full?.startsWith(PREFIX) && isSyncedKey(full.slice(PREFIX.length))) keys.push(full);
    }
    for (const key of keys) window.localStorage.removeItem(key);
  } catch {
    // Nada que borrar.
  }
}

// ---- Perfil --------------------------------------------------------------------

const googlePhoto = (user) => user?.user_metadata?.avatar_url || user?.user_metadata?.picture || null;
const displayNameOf = (user) =>
  cleanName(user?.user_metadata?.name || user?.user_metadata?.full_name) || fallbackName(user?.email);

/** Foto de Google (o de otro proveedor), si la hay. */
export const providerPhoto = () => googlePhoto(state.user);

/** ¿Entró con correo y contraseña? (para enseñar "Cambiar contraseña"). */
export const hasPassword = () =>
  (state.user?.identities ?? []).some((i) => i.provider === "email") ||
  state.user?.app_metadata?.provider === "email";

/** @returns {Promise<Profile>} */
async function loadProfile(user) {
  const sb = await client();
  const { data, error } = await sb.from("profiles").select("id, name, avatar, created_at, imported_at, friend_code").eq("id", user.id).maybeSingle();
  if (error) throw error;
  if (data) return data;
  // Sin perfil (p. ej. cuentas de antes de crear el trigger): se crea.
  const fresh = { id: user.id, name: displayNameOf(user), avatar: googlePhoto(user) };
  const { data: created, error: insertError } = await sb.from("profiles").insert(fresh).select().single();
  if (insertError) throw insertError;
  return created;
}

/** Cambia el nombre y/o la foto. */
export async function updateProfile(changes) {
  const sb = await client();
  const patch = { ...changes };
  if ("name" in patch) patch.name = cleanName(patch.name) || displayNameOf(state.user);
  const { data, error } = await sb.from("profiles").update(patch).eq("id", state.user.id).select().single();
  if (error) throw error;
  state.profile = data;
  emit();
  return data;
}

/** Fotos subidas por este usuario (rutas dentro del bucket). */
async function ownUploads(sb) {
  const { data } = await sb.storage.from("avatars").list(state.user.id, { limit: 100 });
  return (data ?? []).map((f) => `${state.user.id}/${f.name}`);
}

/**
 * Sube una foto (ya recortada y comprimida) y la pone de perfil. Borra las anteriores.
 * @param {Blob} blob
 */
export async function uploadAvatar(blob) {
  const sb = await client();
  const old = await ownUploads(sb);
  const path = `${state.user.id}/${Date.now().toString(36)}.webp`;
  const { error } = await sb.storage.from("avatars").upload(path, blob, {
    contentType: blob.type || "image/webp",
    cacheControl: "31536000",
    upsert: false,
  });
  if (error) throw error;
  const { data } = sb.storage.from("avatars").getPublicUrl(path);
  await updateProfile({ avatar: data.publicUrl });
  if (old.length) await sb.storage.from("avatars").remove(old);
}

/** Pone un Pokémon o la foto de Google de perfil (y borra las fotos subidas). */
export async function setAvatar(value) {
  await updateProfile({ avatar: value });
  const sb = await client();
  const old = await ownUploads(sb).catch(() => []);
  if (old.length) await sb.storage.from("avatars").remove(old);
}

// ---- Iniciar y cerrar sesión ------------------------------------------------------

// Botón oficial de Google (Google Identity Services): se entra sin salir de la
// página y Google enseña el dominio de la web. Si no carga (bloqueadores...), se
// usa signInWithGoogle(), que pasa por Supabase.
const GSI_URL = "https://accounts.google.com/gsi/client";
let gsiPromise = null;
let googleInit = null; // promesa de initialize() con la nonce actual
let googleNonce = "";
let onGoogleCredential = null;

function loadGsi() {
  gsiPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const timer = setTimeout(() => reject(new Error("gsi timeout")), 8000);
    script.src = GSI_URL;
    script.async = true;
    script.onload = () => {
      clearTimeout(timer);
      const id = window.google?.accounts?.id;
      if (id) resolve(id);
      else reject(new Error("gsi"));
    };
    script.onerror = () => {
      clearTimeout(timer);
      reject(new Error("gsi"));
    };
    document.head.append(script);
  }).catch((error) => {
    gsiPromise = null;
    throw error;
  });
  return gsiPromise;
}

async function sha256Hex(text) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Prepara Google con una nonce nueva (cada inicio de sesión usa la suya). */
async function initGoogle(id) {
  const raw = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");
  googleNonce = raw;
  id.initialize({
    client_id: GOOGLE_CLIENT_ID,
    nonce: await sha256Hex(raw),
    auto_select: false,
    use_fedcm_for_button: true,
    callback: (response) => {
      const nonce = googleNonce;
      googleInit = null; // la próxima vez, otra nonce
      const signInNow = async () => {
        const sb = await client();
        const { data, error } = await sb.auth.signInWithIdToken({ provider: "google", token: response.credential, nonce });
        if (error) throw error;
        freshSignIn = true;
        await setUser(data.user);
      };
      onGoogleCredential?.(signInNow);
    },
  });
}

/**
 * Pone el botón oficial de "Continuar con Google" en `el`.
 * @param {HTMLElement} el
 * @param {{locale: string, onCredential: (signIn: () => Promise<void>) => void}} options
 *   onCredential: se llama al elegir cuenta; `signIn()` inicia la sesión.
 * @returns {Promise<boolean>} false si no se pudo (entonces, signInWithGoogle()).
 */
export async function renderGoogleButton(el, { locale, onCredential }) {
  if (!GOOGLE_CLIENT_ID || !window.crypto?.subtle) return false;
  try {
    const id = await loadGsi();
    googleInit ??= initGoogle(id).catch((error) => {
      googleInit = null;
      throw error;
    });
    await googleInit;
    onGoogleCredential = onCredential;
    if (!el.isConnected) return false;
    const width = Math.round(Math.min(400, Math.max(200, el.clientWidth || 300)));
    el.replaceChildren();
    id.renderButton(el, { type: "standard", theme: "outline", size: "large", shape: "pill", text: "continue_with", logo_alignment: "center", locale, width });
    return true;
  } catch (error) {
    console.warn("Sin botón de Google:", error);
    return false;
  }
}

/** Va a Google y vuelve a esta página con la sesión iniciada. */
export async function signInWithGoogle() {
  const sb = await client();
  const { error } = await sb.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: returnUrl(), queryParams: { prompt: "select_account" } },
  });
  if (error) throw error;
}

/** @returns {Promise<{needsConfirmation: boolean}>} */
export async function signUp(email, password, name) {
  const sb = await client();
  const { data, error } = await sb.auth.signUp({
    email,
    password,
    options: { emailRedirectTo: returnUrl(), data: { name: cleanName(name) || undefined } },
  });
  if (error) throw error;
  // Si el correo ya tenía cuenta, Supabase responde sin error pero sin identidades.
  if (data.user && (data.user.identities ?? []).length === 0) {
    throw Object.assign(new Error("User already registered"), { code: "user_already_exists" });
  }
  if (data.session) {
    freshSignIn = true;
    await setUser(data.user);
  }
  return { needsConfirmation: !data.session };
}

export async function signIn(email, password) {
  const sb = await client();
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
  freshSignIn = true;
  await setUser(data.user);
}

export async function resetPassword(email) {
  const sb = await client();
  const { error } = await sb.auth.resetPasswordForEmail(email, {
    redirectTo: returnUrl({ [URL_FLAG]: "nueva-clave" }),
  });
  if (error) throw error;
}

export async function updatePassword(password) {
  const sb = await client();
  const { error } = await sb.auth.updateUser({ password });
  if (error) throw error;
  state.recovery = false;
  emit();
}

/**
 * Cierra la sesión. Antes sube lo que falte y, como ya está en la nube, borra
 * el progreso de este navegador (para que no se mezcle con el de otra cuenta).
 * @returns {Promise<boolean>} false si no se pudo subir (y no se ha borrado nada).
 */
export async function signOut({ force = false } = {}) {
  const sb = await client();
  try {
    await sync();
  } catch {
    if (!force) return false;
  }
  await sb.auth.signOut({ scope: "local" });
  clearLocalProgress();
  await setUser(null);
  return true;
}

/** Borra la cuenta, su progreso en la nube y sus fotos. Este navegador se queda con su copia. */
export async function deleteAccount() {
  const sb = await client();
  const uploads = await ownUploads(sb).catch(() => []);
  if (uploads.length) await sb.storage.from("avatars").remove(uploads);
  const { error } = await sb.rpc("delete_my_account");
  if (error) throw error;
  await sb.auth.signOut({ scope: "local" });
  await setUser(null);
}

/**
 * Clave del texto que explica un error de Supabase (ver i18n.js, "authErr…").
 * @param {any} error
 */
export function errorKey(error) {
  const code = error?.code ?? "";
  const msg = String(error?.message ?? "").toLowerCase();
  if (code === "invalid_credentials" || msg.includes("invalid login")) return "authErrCredentials";
  if (code === "email_not_confirmed" || msg.includes("not confirmed")) return "authErrNotConfirmed";
  if (code === "user_already_exists" || msg.includes("already registered")) return "authErrExists";
  if (code === "weak_password" || msg.includes("password should")) return "authErrWeak";
  if (code === "same_password") return "authErrSamePassword";
  if (code === "over_email_send_rate_limit" || code === "over_request_rate_limit" || error?.status === 429)
    return "authErrRate";
  if (code === "email_address_invalid" || msg.includes("invalid email") || msg.includes("is invalid"))
    return "authErrEmail";
  if (msg.includes("fetch") || msg.includes("network")) return "authErrNetwork";
  return "authErrGeneric";
}
