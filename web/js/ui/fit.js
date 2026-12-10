/**
 * Ajusta la Pokédex al tamaño de la ventana en escritorio.
 *
 * El aparato se diseña a un tamaño fijo y luego se amplía o reduce con `zoom`
 * para llenar la pantalla sin hacer scroll: en un portátil se ve igual de
 * cómodo que en un monitor de 27". En móvil no hace falta (ya ocupa el ancho).
 *
 * En pantallas anchas se ensancha (hasta MAX_WIDTH) en vez de dejar franjas vacías
 * a los lados. Y respeta el zoom del navegador (Ctrl + / Ctrl -): antes lo
 * compensaba y la Pokédex se hacía más pequeña al ampliar.
 */

// Con ratón, siempre el aparato entero (aunque la ventana sea baja o haya zoom).
const DESKTOP = "(min-width: 900px) and (min-height: 540px), (min-width: 900px) and (hover: hover) and (pointer: fine)";
const MARGIN_X = 48;
const MARGIN_Y = 56;
// Caja de diseño fija (la del menú con capturas, la vista más alta). La escala se calcula con ella
// y no con lo que mida cada vista: así el menú, el juego y el combate se ven al mismo
// tamaño en una misma pantalla, y en cada pantalla ocupan la misma proporción.
// Solo si una vista es más alta que la caja (p. ej. al acabar) se encoge para caber.
const DESIGN_WIDTH = 1040;
const DESIGN_HEIGHT = 880; // = min-height de .device en desktop.css
const MAX_WIDTH = 1400;
const MIN_SCALE = 0.5;
const MAX_SCALE = 1.8;

// Zoom del navegador: Chrome, Edge y Safari no lo cuentan en outerWidth pero sí en
// innerWidth. Solo se acepta si es uno de sus niveles de zoom y cuadra con
// devicePixelRatio (si no, p. ej. un panel lateral abierto, se toma 1). Donde no se
// puede saber (Firefox), se comporta como antes.
const ZOOM_LEVELS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
const SCREEN_RATIOS = [1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 3.5, 4];

/** Zoom del navegador (1 = 100 %, o si no se puede saber). */
export function browserZoom(outer = window.outerWidth, inner = window.innerWidth, dpr = window.devicePixelRatio) {
  if (!outer || !inner || !dpr) return 1;
  const ratio = outer / inner;
  const zoom = ZOOM_LEVELS.find((z) => Math.abs(ratio - z) / z < 0.03);
  if (!zoom) return 1;
  return SCREEN_RATIOS.some((r) => Math.abs(dpr / zoom - r) < 0.03) ? zoom : 1;
}

const clamp = (s) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));

/**
 * @param {HTMLElement} element
 * @param {() => void} [after] Para repintar lo que dependa del tamaño (canvas).
 * @returns {() => void} Función para reajustar (p. ej. al cambiar de pantalla).
 */
export function fitToViewport(element, after = () => {}) {
  const query = window.matchMedia(DESKTOP);
  const fit = () => {
    element.style.zoom = "";
    element.style.width = "";
    if (query.matches) {
      // Sitio para los anuncios de los lados, si los hay (css: --rail-space).
      const rails = parseFloat(getComputedStyle(document.body).getPropertyValue("--rail-space")) || 0;
      // Medidas como si el navegador estuviera al 100 %: así Ctrl + amplía de verdad.
      const zoom = browserZoom();
      const w = (window.innerWidth - MARGIN_X - 2 * rails) * zoom;
      const h = (window.innerHeight - MARGIN_Y) * zoom;
      // 1) Escala por la caja de diseño y, con esa escala, todo el ancho que quepa.
      let scale = clamp(Math.min(w / DESIGN_WIDTH, h / DESIGN_HEIGHT));
      const width = Math.round(Math.min(MAX_WIDTH, Math.max(DESIGN_WIDTH, w / scale)));
      element.style.width = `${width}px`;
      // 2) Si una vista es más alta que la caja (p. ej. al acabar), se encoge para caber.
      scale = clamp(Math.min(w / width, h / Math.max(DESIGN_HEIGHT, element.offsetHeight)));
      element.style.zoom = scale.toFixed(3);
    }
    after();
  };
  let frame = 0;
  const schedule = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(fit);
  };
  window.addEventListener("resize", schedule);
  // También cuando cambia lo de dentro (al acabar sale el resultado, se abre la lista
  // de pistas...). Se vigilan las mitades: su tamaño no cambia con el zoom del aparato,
  // así que ajustar no vuelve a disparar el observador.
  const sizes = new Map();
  const observer = new ResizeObserver(() => {
    let changed = false;
    for (const child of element.children) {
      const size = `${child.offsetWidth}x${child.offsetHeight}`;
      if (sizes.get(child) !== size) changed = true;
      sizes.set(child, size);
    }
    if (changed) schedule();
  });
  for (const child of element.children) observer.observe(child);
  // El anuncio lateral aparece (o desaparece) después de cargar: cambia el sitio libre.
  const rail = document.querySelector(".ad-rail");
  if (rail) new ResizeObserver(schedule).observe(rail);
  query.addEventListener("change", schedule);
  document.fonts?.ready.then(schedule);
  fit();
  return schedule;
}
