/**
 * Conexión con Supabase (cuentas y progreso en la nube).
 *
 * Supabase > Project Settings > API (o "Connect"):
 *   url      Project URL, p. ej. "https://abcdefghijkl.supabase.co"
 *   anonKey  la clave pública: "anon public" o "publishable" (sb_publishable_…).
 *            Es pública a propósito: lo que protege los datos son las reglas
 *            de supabase/schema.sql. NUNCA pongas aquí la "service_role"/"secret".
 *
 * Mientras estén vacíos, el juego funciona igual que siempre, sin cuentas.
 */

export const SUPABASE = {
  url: "https://hhhrziyqcffkffbdezae.supabase.co",
  anonKey: "sb_publishable_cPzYn2mBaFHwbrh-vtsfyw_3zy9wkKi",
};

/**
 * ID de cliente de Google (público). Con él, "Continuar con Google" se hace desde
 * esta web (Google enseña epidex.pages.dev, no la dirección de Supabase). Hace
 * falta que la web esté en "Orígenes autorizados de JavaScript" de ese cliente.
 * Vacío: se entra pasando por Supabase (redirección).
 */
export const GOOGLE_CLIENT_ID = "292526213427-05af8fb9bm01q4e2r8hsj2oj3rkmhcpb.apps.googleusercontent.com";

/** ¿Hay cuentas? */
export const accountsEnabled = () => Boolean(SUPABASE.url && SUPABASE.anonKey);
