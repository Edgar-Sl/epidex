/**
 * Modo teclado en el móvil (pantallas táctiles en vertical).
 *
 * - Al escribir, el dibujo se encoge para que quepa entero encima del buscador en
 *   lo que deja visible el teclado, y la pantalla se coloca con el tablero arriba:
 *   se ve el dibujo mientras escribes.
 * - Tocar fuera del buscador cierra el teclado; entonces la pantalla se recoloca
 *   con el dibujo arriba y las opciones (pista, saltar, responder) debajo.
 *
 * visualViewport es lo que queda visible con el teclado abierto (iOS y Android).
 */

const MIN_SCREEN = 140; // px: por debajo, el dibujo ya no se distingue
const MARGIN = 8;

/**
 * @param {HTMLInputElement} input
 * @param {HTMLElement} board Tablero (.screen-bezel), con el dibujo (.screen) dentro.
 */
export function enableTypingMode(input, board) {
  const touch = () =>
    window.matchMedia("(pointer: coarse)").matches && window.matchMedia("(orientation: portrait)").matches;
  const root = document.documentElement;
  const screen = /** @type {HTMLElement | null} */ (board.querySelector(".screen"));
  const vv = window.visualViewport;
  let on = false;

  /** Coloca el tablero arriba de lo visible. */
  const boardToTop = (smooth) => {
    const top = board.getBoundingClientRect().top - (vv ? vv.offsetTop : 0) - MARGIN;
    if (Math.abs(top) > 1) window.scrollBy({ top, behavior: smooth ? "smooth" : "auto" });
  };

  const fit = () => {
    if (!on || !screen) return;
    const visible = vv ? vv.height : window.innerHeight;
    // Lo que hay entre el borde de arriba del tablero y el de abajo del buscador,
    // quitando el dibujo: cabecera, escalera, márgenes y el propio buscador.
    const span = input.getBoundingClientRect().bottom - board.getBoundingClientRect().top;
    const extra = span - screen.getBoundingClientRect().height;
    const size = Math.max(MIN_SCREEN, Math.floor(visible - extra - 2 * MARGIN));
    root.style.setProperty("--typing-screen", `${size}px`);
    requestAnimationFrame(() => boardToTop(false));
  };

  input.addEventListener("focus", () => {
    if (!touch()) return;
    on = true;
    root.classList.add("is-typing");
    fit();
    // El teclado tarda en salir: se vuelve a ajustar cuando cambia lo visible.
    setTimeout(fit, 350);
  });

  input.addEventListener("blur", () => {
    if (!on) return;
    on = false;
    root.classList.remove("is-typing");
    root.style.removeProperty("--typing-screen");
    // Cuando el teclado se ha ido: el dibujo arriba y las opciones debajo.
    setTimeout(() => boardToTop(true), 300);
  });

  vv?.addEventListener("resize", fit);

  // Tocar fuera del buscador (y de su lista y del botón de responder) cierra el teclado.
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!on || document.activeElement !== input) return;
      const target = /** @type {Element} */ (e.target);
      if (target.closest?.(".combo, #submit")) return;
      input.blur();
    },
    true,
  );
}
