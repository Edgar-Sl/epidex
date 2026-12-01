/**
 * Amigos en Supabase: código propio, añadir y quitar, regalo diario y el
 * resumen de cada amigo. Las reglas (quién ve qué) están en supabase/schema.sql.
 */

import { client, state } from "./cloud.js";

/** Para añadir amigos por enlace: ?amigo=<código>. */
export const FRIEND_PARAM = "amigo";

async function rpc(name, args) {
  const sb = await client();
  const { data, error } = await sb.rpc(name, args);
  if (error) throw error;
  return data;
}

/** Mi código de amigo. */
export async function myFriendCode() {
  if (state.profile?.friend_code) return state.profile.friend_code;
  const sb = await client();
  const { data, error } = await sb.from("profiles").select("friend_code").eq("id", state.user.id).single();
  if (error) throw error;
  if (state.profile) state.profile.friend_code = data.friend_code;
  return data.friend_code;
}

/** Enlace que abre Epidex y ofrece añadirme (va en el QR). */
export function friendLink(code, base = window.location.href) {
  const url = new URL(base);
  url.search = `?${FRIEND_PARAM}=${code}`;
  url.hash = "";
  return url.toString();
}

/** Nombre y foto del dueño de un código, o null si no existe. */
export const previewFriend = (code) => rpc("friend_preview", { p_code: code });

/** @returns {Promise<{id: string, name: string, avatar: string | null}>} */
export const addFriend = (code) => rpc("add_friend", { p_code: code });

export const removeFriend = (id) => rpc("remove_friend", { p_friend: id });

export const sendGift = (id, sticker) => rpc("send_gift", { p_friend: id, p_sticker: sticker });

/** @returns {Promise<{today: string, friends: any[]}>} */
export const friendsOverview = () => rpc("friends_overview");
