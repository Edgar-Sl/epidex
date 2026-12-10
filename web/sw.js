/*
 * Service worker de Epidex: la web se guarda en el móvil y cambiar de pantalla
 * (menú ↔ generación, volver atrás) no espera a la red.
 *
 * Por qué: cada cambio de pantalla es una página nueva, y en el móvil la red a veces
 * se atasca a mitad de la página (pantalla amarilla). Con esto, la página, el CSS,
 * el JS y los datos salen de la copia guardada al instante, y la copia se pone al
 * día por detrás para la próxima vez (tras publicar, el cambio llega en la segunda
 * visita).
 *
 * - Páginas: la copia guardada (sin mirar ?modo=: es el mismo HTML) y se actualiza
 *   por detrás. Sin copia, de la red.
 * - CSS y JS con ?v=<huella> y fuentes: no cambian nunca; guardados para siempre.
 * - Lo demás del sitio (datos, dibujos, iconos): la copia guardada, y se vuelve a
 *   pedir por detrás si tiene más de una hora.
 * - Otros dominios (cuenta, anuncios, estadísticas) no pasan por aquí.
 *
 * Para quitarlo si algún día da problemas: publicar este archivo con solo
 *   self.addEventListener("install", () => self.skipWaiting());
 *   self.addEventListener("activate", (e) => e.waitUntil(self.registration.unregister()));
 * El navegador comprueba este archivo en cada visita (no usa la caché HTTP para él).
 */

const CACHE = "epidex-v1";
const REVALIDATE_MS = 60 * 60 * 1000;
const BASE = new URL("./", self.location.href).pathname; // "/" en epidex.app

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const path = url.pathname.slice(BASE.length);
  if (path.startsWith("dev/") || path === "sw.js") return;

  if (request.mode === "navigate") {
    event.respondWith(page(event, url));
  } else if (url.searchParams.has("v") || path.startsWith("fonts/")) {
    event.respondWith(forever(request));
  } else {
    event.respondWith(recent(event, request));
  }
});

/** Guarda una respuesta si es buena: 200 del propio sitio y sin redirección. */
async function keep(key, response) {
  if (!response.ok || response.type !== "basic" || response.redirected) return false;
  const cache = await caches.open(CACHE);
  await cache.put(key, response);
  return true;
}

/** Página: la copia guardada al momento; la red, por detrás. */
async function page(event, url) {
  const key = url.origin + url.pathname; // ?modo= y compañía: mismo HTML
  const cached = await caches.match(key);
  const update = fetch(key, { cache: "no-cache" }).then(async (response) => {
    if (await keep(key, response.clone())) await prune();
    return response;
  });
  if (cached) {
    event.waitUntil(update.catch(() => {}));
    return cached;
  }
  // Sin copia: la red, tal cual (redirecciones incluidas).
  return update.catch(() => fetch(event.request));
}

/** Archivo que no cambia nunca (su URL lleva la huella). */
async function forever(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  keep(request, response.clone()).catch(() => {});
  return response;
}

/** Datos: la copia guardada; si es de hace más de una hora, se renueva por detrás. */
async function recent(event, request) {
  const cached = await caches.match(request);
  const age = cached ? Date.now() - Date.parse(cached.headers.get("date") ?? "") : Infinity;
  if (cached && age < REVALIDATE_MS) return cached;
  const update = fetch(request).then(async (response) => {
    await keep(request, response.clone());
    return response;
  });
  if (cached) {
    event.waitUntil(update.catch(() => {}));
    return cached;
  }
  return update;
}

/** Quita el CSS y JS de versiones que ya no usa ninguna página guardada. */
async function prune() {
  const cache = await caches.open(CACHE);
  const keys = await cache.keys();
  const pages = keys.filter((r) => r.url.endsWith("/"));
  const html = (await Promise.all(pages.map((r) => cache.match(r).then((x) => x.text())))).join("\n");
  for (const request of keys) {
    const url = new URL(request.url);
    if (!url.searchParams.has("v")) continue;
    if (!html.includes(url.pathname.slice(BASE.length) + url.search)) await cache.delete(request);
  }
}
