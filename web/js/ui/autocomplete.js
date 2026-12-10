/**
 * Combobox accesible para escribir la respuesta (patrón ARIA "combobox with
 * listbox popup"). La búsqueda la hace un AnswerIndex (core/answer-index.js).
 */

/** @typedef {import("../core/answer-index.js").Answer} Answer */
/** @typedef {import("../core/answer-index.js").Suggestion} Suggestion */
/** @typedef {import("../core/answer-index.js").AnswerIndex} AnswerIndex */

let instanceCounter = 0;

export class Autocomplete {
  /**
   * @param {Object} options
   * @param {HTMLInputElement} options.input
   * @param {HTMLUListElement} options.list Lista donde se pintan las sugerencias.
   * @param {AnswerIndex} options.index
   * @param {(answer: Answer | null) => void} [options.onChange]
   *   Se llama cuando cambia la respuesta válida actual (o deja de haberla).
   */
  constructor({ input, list, index, onChange = () => {} }) {
    this.input = input;
    this.list = list;
    this.index = index;
    this.onChange = onChange;
    this.exclude = new Set();
    /** @type {Suggestion[]} */
    this.suggestions = [];
    this.active = -1;
    /** @type {Answer | null} */
    this.current = null;
    this.prefix = `ac${++instanceCounter}`;

    if (!list.id) list.id = `${this.prefix}-list`;
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-controls", list.id);
    input.setAttribute("aria-expanded", "false");
    input.autocomplete = "off";
    input.spellcheck = false;
    list.setAttribute("role", "listbox");
    list.hidden = true;

    input.addEventListener("input", () => this.update());
    input.addEventListener("keydown", (e) => this.onKeyDown(e));
    input.addEventListener("blur", () => setTimeout(() => this.close(), 120));
    input.addEventListener("focus", () => this.update());
    // mousedown (y no click) para elegir antes de que el input pierda el foco.
    // Con el teclado del móvil abierto cambia el hueco visible: se recoloca la lista.
    const replace = () => this.place();
    window.visualViewport?.addEventListener("resize", replace);
    window.visualViewport?.addEventListener("scroll", replace);
    window.addEventListener("resize", replace);
    list.addEventListener("mousedown", (e) => {
      const option = e.target.closest("[role=option]");
      if (!option) return;
      e.preventDefault();
      this.choose(Number(option.dataset.index));
    });
  }

  /** Respuesta válida escrita o elegida ahora, o null. */
  value() {
    return this.current;
  }

  /** @param {Set<string>} ids Ids que no se deben sugerir. */
  setExclude(ids) {
    this.exclude = new Set(ids);
  }

  /** Vacía el campo. */
  clear() {
    this.input.value = "";
    this.setCurrent(null);
    this.close();
  }

  /** @param {boolean} disabled */
  setDisabled(disabled) {
    this.input.disabled = disabled;
    if (disabled) this.close();
  }

  // ---- internos ----------------------------------------------------------

  update() {
    const text = this.input.value;
    this.setCurrent(this.index.resolve(text));
    this.suggestions = this.index.search(text, { exclude: this.exclude });
    this.active = this.suggestions.length > 0 ? 0 : -1;
    this.render();
  }

  setCurrent(answer) {
    if (answer !== this.current) {
      this.current = answer;
      this.onChange(answer);
    }
  }

  /** @param {number} i */
  choose(i) {
    const suggestion = this.suggestions[i];
    if (!suggestion) return;
    this.input.value = suggestion.answer.name;
    this.setCurrent(suggestion.answer);
    this.close();
  }

  close() {
    this.suggestions = [];
    this.active = -1;
    this.render();
  }

  /** @param {KeyboardEvent} e */
  onKeyDown(e) {
    const open = this.suggestions.length > 0;
    if (e.key === "ArrowDown" && open) {
      e.preventDefault();
      this.active = (this.active + 1) % this.suggestions.length;
      this.render();
    } else if (e.key === "ArrowUp" && open) {
      e.preventDefault();
      this.active = (this.active - 1 + this.suggestions.length) % this.suggestions.length;
      this.render();
    } else if (e.key === "Enter" && open && this.active >= 0) {
      // Si la lista está abierta, Enter elige; un segundo Enter envía el formulario.
      const already = this.current && this.current.id === this.suggestions[this.active].answer.id;
      if (!already) {
        e.preventDefault();
        this.choose(this.active);
      } else {
        this.close();
      }
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      this.close();
    }
  }

  render() {
    const open = this.suggestions.length > 0;
    this.list.hidden = !open;
    this.input.setAttribute("aria-expanded", String(open));
    this.list.replaceChildren(
      ...this.suggestions.map(({ answer, alias }, i) => {
        const li = document.createElement("li");
        li.id = `${this.prefix}-opt-${i}`;
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", String(i === this.active));
        li.dataset.index = String(i);
        li.textContent = answer.name;
        if (alias) {
          const small = document.createElement("small");
          small.textContent = ` (${alias})`;
          li.append(small);
        }
        return li;
      }),
    );
    this.place();
    if (this.active >= 0) {
      this.input.setAttribute("aria-activedescendant", `${this.prefix}-opt-${this.active}`);
      this.revealActive();
    } else {
      this.input.removeAttribute("aria-activedescendant");
    }
  }

  /**
   * Coloca la lista donde quepa en la parte VISIBLE de la pantalla. El CSS la abre
   * hacia arriba (o hacia abajo) con 240 px, pero con el teclado del móvil abierto
   * encima del campo quedan unos 200: la lista se salía por arriba y se cortaba.
   * Se mira el hueco real (visualViewport descuenta el teclado en iOS y Android);
   * si en el lado del CSS no cabe y en el otro hay más sitio, se abre hacia el otro.
   */
  place() {
    const list = this.list;
    list.style.top = list.style.bottom = list.style.maxHeight = "";
    if (list.hidden) return;
    const field = this.input.getBoundingClientRect();
    const box = list.getBoundingClientRect();
    // En escritorio el aparato va con zoom: rectángulos en px de pantalla, estilos en px de CSS.
    const scale = field.height / (this.input.offsetHeight || field.height) || 1;
    const cssMax = parseFloat(getComputedStyle(list).maxHeight) || 240;
    const vv = window.visualViewport;
    const top = vv ? vv.offsetTop : 0;
    const bottom = top + (vv ? vv.height : window.innerHeight);
    const GAP = 8;
    const room = {
      up: (field.top - top) / scale - GAP - 6,
      down: (bottom - field.bottom) / scale - GAP - 6,
    };
    const preferred = box.bottom <= field.top + 1 ? "up" : "down";
    const other = preferred === "up" ? "down" : "up";
    const side = room[preferred] >= Math.min(cssMax, 150) || room[preferred] >= room[other] ? preferred : other;
    if (side !== preferred) {
      list.style.top = side === "down" ? `calc(100% + ${GAP}px)` : "auto";
      list.style.bottom = side === "up" ? `calc(100% + ${GAP}px)` : "auto";
    }
    list.style.maxHeight = `${Math.max(88, Math.min(cssMax, room[side]))}px`;
  }

  /** Lleva la opción activa a la vista moviendo solo la lista, no la página. */
  revealActive() {
    const item = /** @type {HTMLElement | undefined} */ (this.list.children[this.active]);
    if (!item) return;
    const list = this.list;
    if (item.offsetTop < list.scrollTop) list.scrollTop = item.offsetTop - 6;
    else if (item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight + 6;
    }
  }
}
