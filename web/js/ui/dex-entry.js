/**
 * Ficha de un Pokémon de tu Pokédex, al pulsar su casilla.
 *
 *   capturado -> dibujo grande, tipos, hexágono de estadísticas, tamaño, habilidad...
 *   visto     -> silueta, nombre y el hexágono vacío; los datos salen al capturarlo
 *
 * Es una hoja de datos antigua: papel claro, el dibujo en su recuadro y los datos
 * a tinta; en escritorio, uno al lado de los otros.
 */

import { typeName } from "../core/battle-data.js";
import { hintText } from "../core/hints.js";
import { h } from "./dom.js";

/** Estadísticas en el orden de battle.json. */
const STATS = ["hp", "atk", "def", "spa", "spd", "spe"];
/** Vértices del hexágono desde arriba y en el sentido del reloj, como en los juegos. */
const VERTICES = ["hp", "atk", "def", "spe", "spd", "spa"];
/** Valor que llega al borde. Los pocos que lo pasan se quedan en él (el número sale igual). */
const STAT_FULL = 160;
const CX = 160;
const CY = 118;
const RADIUS = 80;

function svg(tag, props = {}, ...children) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(props)) el.setAttribute(key, String(value));
  el.append(...children);
  return el;
}

/** Punto del vértice i a una distancia del centro (1 = el borde). */
function vertex(i, ratio) {
  const angle = (Math.PI / 3) * i - Math.PI / 2;
  return [CX + RADIUS * ratio * Math.cos(angle), CY + RADIUS * ratio * Math.sin(angle)];
}

const hexPoints = (ratios) =>
  ratios.map((r, i) => vertex(i, r).map((n) => n.toFixed(1)).join(",")).join(" ");

/**
 * Hexágono de estadísticas; sin datos (cargando o sin capturar), vacío y con «?».
 * @param {number[] | null} stats
 * @param {(key: string, values?: object) => string} t
 */
function hexagon(stats, t) {
  const values = VERTICES.map((key) => stats?.[STATS.indexOf(key)] ?? null);
  const labels = VERTICES.map((key, i) => {
    const name = t(`stat_${key}`);
    const value = values[i] ?? "?";
    const [x, y] = vertex(i, 1);
    if (i % 3 === 0) {
      // Arriba y abajo: nombre y número en una línea.
      const number = svg("tspan", { class: "hex-value", dx: 6 }, String(value));
      return svg("text", { x, y: i === 0 ? y - 10 : y + 23, "text-anchor": "middle" }, name, number);
    }
    const right = i < 3;
    const at = { x: x + (right ? 12 : -12), "text-anchor": right ? "start" : "end" };
    return svg(
      "g",
      {},
      svg("text", { ...at, y: y - 4 }, name),
      svg("text", { ...at, y: y + 17, class: "hex-value" }, String(value)),
    );
  });
  const shape = [];
  if (stats) {
    const ratios = values.map((v) => Math.min(1, v / STAT_FULL));
    shape.push(
      svg(
        "g",
        { class: "hex-shape" },
        svg("polygon", { points: hexPoints(ratios) }),
        ...ratios.map((r, i) => {
          const [cx, cy] = vertex(i, r);
          return svg("circle", { cx: cx.toFixed(1), cy: cy.toFixed(1), r: 3 });
        }),
      ),
    );
  }
  const spokes = [0, 1, 2].map((i) => {
    const [x1, y1] = vertex(i, 1);
    const [x2, y2] = vertex(i + 3, 1);
    return svg("line", { x1, y1, x2, y2 });
  });
  const summary = VERTICES.map((key, i) => `${t(`stat_${key}`)} ${values[i] ?? "?"}`).join(", ");
  return svg(
    "svg",
    { class: "hex", viewBox: "0 8 320 218", role: "img", "aria-label": `${t("dexStats")}: ${summary}` },
    svg(
      "g",
      { class: "hex-grid" },
      ...[1, 0.75, 0.5, 0.25].map((r) => svg("polygon", { points: hexPoints(Array(6).fill(r)) })),
      ...spokes,
    ),
    ...shape,
    ...labels,
  );
}

/**
 * @param {Object} o
 * @param {HTMLDialogElement} o.dialog
 * @param {HTMLElement} o.title
 * @param {HTMLElement} o.num
 * @param {HTMLElement} o.body
 * @param {{number: number, id: string, entry: import("../core/dex.js").DexEntry}} o.slot
 * @param {HTMLElement} o.from Casilla pulsada: la ficha crece desde ella.
 * @param {(id: string) => Promise<any>} o.load
 * @param {string} o.dataDir
 * @param {string} o.lang
 * @param {string} o.locale
 * @param {(key: string, values?: object) => string} o.t
 */
export function openDexEntry({ dialog, title, num, body, slot, from, load, dataDir, lang, locale, t }) {
  const { number, id, entry } = slot;
  const caught = entry.status === "caught";
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" }).format(
    new Date(`${entry.date}T12:00:00`),
  );

  title.textContent = entry.name;
  num.textContent = `#${String(number).padStart(4, "0")}`;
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
      art,
      genus,
      types,
    ),
    h(
      "div",
      { class: "entry-log" },
      data,
      h("p", { class: "entry-date", text: t(caught ? "dexCaughtTitle" : "dexSeenTitle", { date }) }),
    ),
  );

  const show = (stats, ...rest) => {
    const total = stats ? stats.reduce((a, b) => a + b, 0) : "?";
    data.replaceChildren(
      h(
        "p",
        { class: "entry-heading" },
        h("span", { text: t("dexStats") }),
        h("span", { class: "entry-total", text: `${t("dexStatTotal")} ${total}` }),
      ),
      hexagon(stats, t),
      ...rest,
    );
  };

  const fill = async () => {
    show(null, h("p", { class: "entry-note", text: t("dexEntryLoading") }));
    let info;
    try {
      info = await load(id);
    } catch {
      const retry = h("button", { type: "button", class: "big-btn big-btn--quiet", text: t("dexEntryRetry") });
      retry.addEventListener("click", fill);
      show(null, h("p", { class: "entry-note", text: t("dexEntryError") }), retry);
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
    show(
      info.stats,
      h(
        "dl",
        { class: "entry-facts" },
        ...facts.map(([name, value]) => h("div", {}, h("dt", { text: name }), h("dd", { text: value }))),
      ),
    );
  };
  if (caught) fill();
  else show(null, h("p", { class: "entry-note", text: t("dexEntryLocked") }));

  // Crece desde la casilla: distancia del centro de la ventana al de la casilla.
  const box = from.getBoundingClientRect();
  dialog.style.setProperty("--from-x", `${box.left + box.width / 2 - window.innerWidth / 2}px`);
  dialog.style.setProperty("--from-y", `${box.top + box.height / 2 - window.innerHeight / 2}px`);
  dialog.showModal();
  dialog.scrollTop = 0;
}
