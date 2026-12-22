/**
 * Ficha de un Pokémon de tu Pokédex, al pulsar su casilla.
 *
 *   capturado -> dibujo grande, tipos, estadísticas base, tamaño, habilidad...
 *   visto     -> silueta y nombre; los datos salen al capturarlo
 */

import { typeName } from "../core/battle-data.js";
import { hintText } from "../core/hints.js";
import { h } from "./dom.js";

const STATS = ["hp", "atk", "def", "spa", "spd", "spe"];
/** Barra llena. Solo un puñado lo pasa (Blissey, Shuckle...). */
const STAT_FULL = 200;
const level = (value) => (value >= 90 ? "high" : value >= 60 ? "mid" : "low");

/**
 * @param {Object} o
 * @param {HTMLDialogElement} o.dialog
 * @param {HTMLElement} o.title
 * @param {HTMLElement} o.body
 * @param {{number: number, id: string, entry: import("../core/dex.js").DexEntry}} o.slot
 * @param {HTMLElement} o.from Casilla pulsada: la ficha crece desde ella.
 * @param {(id: string) => Promise<any>} o.load
 * @param {string} o.dataDir
 * @param {string} o.lang
 * @param {string} o.locale
 * @param {(key: string, values?: object) => string} o.t
 */
export function openDexEntry({ dialog, title, body, slot, from, load, dataDir, lang, locale, t }) {
  const { number, id, entry } = slot;
  const caught = entry.status === "caught";
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" }).format(
    new Date(`${entry.date}T12:00:00`),
  );

  title.textContent = entry.name;
  const art = h("img", { class: "entry-art", alt: "", width: 320, height: 320 });
  if (entry.art) art.src = `${dataDir}/${entry.art}`;
  const genus = h("p", { class: "entry-genus" });
  const types = h("p", { class: "entry-types" });
  const data = h("div", { class: "entry-data", "aria-live": "polite" });
  body.className = `entry entry--${entry.status}`;
  body.replaceChildren(
    h(
      "div",
      { class: "entry-screen" },
      h("span", { class: "entry-num digits", text: `#${String(number).padStart(4, "0")}` }),
      art,
      genus,
    ),
    types,
    data,
    h("p", { class: "entry-date", text: t(caught ? "dexCaughtTitle" : "dexSeenTitle", { date }) }),
  );

  const fill = async () => {
    data.replaceChildren(h("p", { class: "entry-note", text: t("dexEntryLoading") }));
    let info;
    try {
      info = await load(id);
    } catch {
      const retry = h("button", { type: "button", class: "big-btn big-btn--quiet", text: t("dexEntryRetry") });
      retry.addEventListener("click", fill);
      data.replaceChildren(h("p", { class: "entry-note", text: t("dexEntryError") }), retry);
      return;
    }
    // Si entretanto se abrió otra ficha, estos nodos ya no están en la página: no molestan.
    if (!entry.art) art.src = `${dataDir}/all/art/${info.art}.webp`;
    const words = {
      lang,
      locale,
      startsWith: "",
      stages: Object.fromEntries(["single", "basic", "middle", "final"].map((s) => [s, t(`stage_${s}`)])),
    };
    const hint = (kind) => hintText(kind, info.hints, words);
    genus.textContent = hint("genus");
    types.replaceChildren(
      ...info.types.map((type) =>
        h("span", {
          class: "type-pill",
          style: `--type: var(--t-${type}); --type-ink: var(--t-${type}-ink, #fff)`,
          text: typeName(type, lang),
        }),
      ),
    );

    const unit = (value, name) => `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value)} ${name}`;
    const facts = [
      [t("dexHeight"), info.size && unit(info.size[0], "m")],
      [t("dexWeight"), info.size && unit(info.size[1], "kg")],
      [t("hint_ability"), hint("ability")],
      [t("hint_stage"), hint("stage")],
    ].filter(([, value]) => value);
    data.replaceChildren(
      h(
        "dl",
        { class: "entry-stats", "aria-label": t("dexStats") },
        ...STATS.map((stat, i) => {
          const value = info.stats[i];
          return h(
            "div",
            { class: "entry-stat" },
            h("dt", { text: t(`stat_${stat}`) }),
            h(
              "dd",
              {},
              h("span", { class: "digits", text: String(value) }),
              h("span", {
                class: `entry-bar entry-bar--${level(value)}`,
                "aria-hidden": "true",
                style: `--value: ${Math.min(100, (100 * value) / STAT_FULL)}%`,
              }),
            ),
          );
        }),
        h(
          "div",
          { class: "entry-stat entry-stat--total" },
          h("dt", { text: t("dexStatTotal") }),
          h("dd", {}, h("span", { class: "digits", text: String(info.stats.reduce((a, b) => a + b, 0)) })),
        ),
      ),
      h(
        "dl",
        { class: "entry-facts" },
        ...facts.map(([name, value]) => h("div", {}, h("dt", { text: name }), h("dd", { text: value }))),
      ),
    );
  };
  if (caught) fill();
  else data.replaceChildren(h("p", { class: "entry-note", text: t("dexEntryLocked") }));

  // Crece desde la casilla: distancia del centro de la ventana al de la casilla.
  const box = from.getBoundingClientRect();
  dialog.style.setProperty("--from-x", `${box.left + box.width / 2 - window.innerWidth / 2}px`);
  dialog.style.setProperty("--from-y", `${box.top + box.height / 2 - window.innerHeight / 2}px`);
  dialog.showModal();
  dialog.scrollTop = 0;
}
