/**
 * Fotos de perfil (funciones puras, sin DOM).
 *
 * Un avatar es un texto:
 *   "pk:<ruta del arte>"   un Pokémon, p. ej. "pk:all/art/da5bfb3112.webp" (Pikachu)
 *   "https://…"            una foto subida (Supabase Storage) o la de Google
 *   vacío / null           el de por defecto (Pikachu)
 *
 * Los Pokémon se desbloquean capturándolos: los iniciales de Kanto, Pikachu y
 * Eevee están siempre; el resto, los que haya capturados en tu Pokédex.
 */

/** Siempre disponibles. Las rutas son las del arte de la colección "all" (si cambia `id_salt`, cambian). */
export const STARTER_AVATARS = [
  { id: "025", name: "Pikachu", art: "all/art/da5bfb3112.webp" },
  { id: "001", name: "Bulbasaur", art: "all/art/514792fedf.webp" },
  { id: "004", name: "Charmander", art: "all/art/d9878ca1fb.webp" },
  { id: "007", name: "Squirtle", art: "all/art/d3fb458bcf.webp" },
  { id: "133", name: "Eevee", art: "all/art/1ce4c3a899.webp" },
];

export const DEFAULT_AVATAR = `pk:${STARTER_AVATARS[0].art}`;

/** Prefijo de los avatares de Pokémon. */
const PK = "pk:";

/**
 * Pokémon que se pueden elegir: los de siempre y los capturados (por número).
 * @param {{entries?: Record<string, {status: string, name?: string, art?: string}>}} dex
 * @returns {{id: string, name: string, art: string, value: string}[]}
 */
export function avatarChoices(dex) {
  const byId = new Map(STARTER_AVATARS.map((s) => [s.id, s]));
  for (const [id, entry] of Object.entries(dex?.entries ?? {})) {
    if (entry.status === "caught" && entry.art && !byId.has(id)) {
      byId.set(id, { id, name: entry.name ?? `#${id}`, art: entry.art });
    }
  }
  const starters = STARTER_AVATARS.map((s) => s.id);
  return [...byId.values()]
    .sort((a, b) => {
      const sa = starters.indexOf(a.id);
      const sb = starters.indexOf(b.id);
      if (sa >= 0 || sb >= 0) return (sa < 0 ? 99 : sa) - (sb < 0 ? 99 : sb);
      return Number(a.id) - Number(b.id);
    })
    .map((c) => ({ ...c, value: PK + c.art }));
}

/**
 * URL de la imagen de un avatar.
 * @param {string | null | undefined} avatar
 * @param {string} dataDir Carpeta de datos (SITE.dataDir).
 */
export function avatarSrc(avatar, dataDir) {
  const value = avatar || DEFAULT_AVATAR;
  if (value.startsWith(PK)) {
    const art = value.slice(PK.length);
    // Solo rutas de arte nuestras: nada de "../" ni de otros sitios.
    return /^[\w-]+\/art\/[\w-]+\.webp$/.test(art) ? `${dataDir}/${art}` : avatarSrc(null, dataDir);
  }
  return PHOTO_SOURCES.some((re) => re.test(value)) ? value : avatarSrc(null, dataDir);
}

/**
 * De dónde puede venir una foto: la subida a nuestro almacén (bucket "avatars" del
 * proyecto de Supabase) o la de la cuenta de Google. La columna admite cualquier
 * https:// y se ve en amigos, combates y ranking: con una URL propia, cualquiera
 * podría enseñar otra imagen o saber la IP de quien la ve.
 */
const PHOTO_SOURCES = [
  /^https:\/\/hhhrziyqcffkffbdezae\.supabase\.co\/storage\/v1\/object\/public\/avatars\/[\w-]+\/[\w.-]+(\?[\w=&.-]*)?$/,
  /^https:\/\/lh\d\.googleusercontent\.com\/[\w\-/=.]+$/,
];

/** ¿Es un Pokémon (se dibuja con fondo de pantalla LCD) o una foto (llena el círculo)? */
export const isPokemonAvatar = (avatar) => !avatar || avatar.startsWith(PK);

/** Nombre visible: recortado, sin espacios dobles, máximo 24 caracteres. */
export function cleanName(name) {
  return String(name ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 24);
}

/** Iniciales de reserva si no hay nombre: lo de antes de la @ del correo. */
export function fallbackName(email) {
  return cleanName(String(email ?? "").split("@")[0]) || "Trainer";
}
