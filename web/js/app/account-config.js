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

/** ¿Hay cuentas? */
export const accountsEnabled = () => Boolean(SUPABASE.url && SUPABASE.anonKey);
