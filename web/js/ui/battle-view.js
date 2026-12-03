/**
 * Pantalla del Duelo de epiciclos: la arena con los dos Pokémon, sus PS y su
 * guardia, los trazos (se llenan de energía; al lanzarlos sale el dial y se
 * toca a tiempo), la finta, el anillo de guardia, los cambios y el final.
 *
 * No sabe de dónde viene el combate: pinta lo que manda la sesión
 * (app/battle-session.js) y le pasa lo que decide el jugador.
 *
 * Teclado: 1 y 2 trazos · F finta · 3 y 4 cambiar · Espacio: tocar (dial y guardia).
 * Con el dial o el anillo a la vista, tocar en cualquier parte de la pantalla cuenta.
 * En los primeros combates salen consejos en la línea de texto (TIPS_KEY).
 */

import { aiInputs } from "../core/battle-ai.js";
import { effectivenessLabel, moveName, typeName } from "../core/battle-data.js";
import { FEINT_COST, GUARD_MAX, GUARD_MIN, TICK_MS, stateFromSnap } from "../core/battle.js";
import { avatarEl } from "./account-view.js";
import { burstConfetti } from "./confetti.js";
import { h, replayAnimation } from "./dom.js";

const svgIcon = (id, cls = "") => {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("aria-hidden", "true");
  if (cls) svg.setAttribute("class", cls);
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", `#${id}`);
  svg.append(use);
  return svg;
};

const mmss = (ticks) => {
  const s = Math.ceil((ticks * TICK_MS) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Dial del trazo: una vuelta (ms) y zonas (grados a cada lado) de [perfecto, bien]. */
const DIAL = { cheap: { period: 1250, zones: [11, 32] }, nuke: { period: 980, zones: [8, 24] } };
/** Anillo de guardia: lo que tarda en cerrarse y márgenes (ms) de [perfecto, bien]. */
const GUARD_MS = 1300;
const GUARD_ZONES = [110, 260];

/** Escudo de la guardia (para no confundir su barra con la de PS). */
const shieldIcon = () => {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "bt-shield");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "M12 2 4 5.2v6.1c0 5 3.4 9.3 8 10.7 4.6-1.4 8-5.7 8-10.7V5.2z");
  svg.append(path);
  return svg;
};

/** Primeros combates: consejos en la línea de texto (se guardan cuántos llevas). */
const TIPS_KEY = "epidex:bt-tips";
const TIP_BATTLES = 3;

const typeVar = (type) => `--type: var(--t-${type}); --type-ink: var(--t-${type}-ink, #fff)`;

/**
 * @param {Object} o
 * @param {HTMLDialogElement} o.dialog
 * @param {HTMLElement} o.root
 * @param {(key: string, values?: object) => string} o.t
 * @param {"es" | "en"} o.lang
 * @param {string} o.dataDir
 */
export function createBattleView({ dialog, root, t, lang, dataDir }) {
  /**
   * Juega un combate hasta el final. Se resuelve con lo que elija el jugador
   * en la pantalla final: {action: "rematch" | "exit", result}.
   *
   * @param {Object} o
   * @param {any} o.session                 LocalSession | HostSession | GuestSession
   * @param {any[][]} o.teams               Luchadores de cada lado
   * @param {Map<string, string>} o.names   id -> nombre
   * @param {{name: string, avatar?: string | null}[]} o.players
   * @param {boolean} [o.rematch]           ¿Ofrecer revancha al acabar?
   * @param {(result: {winner: number | null, reason: string, mySide: number}) => void} [o.onEnd]
   */
  function play({ session, teams, names, players, rematch = false, onEnd }) {
    const me = session.mySide;
    const foe = 1 - me;
    const nameOf = (side, index) => names.get(teams[side][index].id) ?? `#${teams[side][index].id}`;
    let snap = null;
    let ended = false;
    let resolveDone;
    const done = new Promise((resolve) => (resolveDone = resolve));
    const stats = { dealt: 0, crits: 0, supers: 0, charged: 0, perfect: 0, blocks: 0 };
    const shown = [null, null]; // índice que se ve en cada lado
    let countdown = 0;
    // Consejos en los primeros combates.
    let tips = false;
    try {
      const n = Number(localStorage.getItem(TIPS_KEY)) || 0;
      tips = n < TIP_BATTLES;
      localStorage.setItem(TIPS_KEY, String(n + 1));
    } catch {
      // sin almacenamiento: sin consejos
    }
    const tipped = { trace: false, guard: 0 };

    // Auto del invitado online: decide sobre el último turno recibido.
    if ("autoPolicy" in session) {
      session.autoPolicy = (s) => aiInputs(stateFromSnap(s, teams), me, "hard");
    }

    // ---- Estructura ---------------------------------------------------------------

    const hud = (side) => {
      const el = h("div", { class: `bt-hud bt-hud--${side === me ? "me" : "foe"}` });
      el.name = h("span", { class: "bt-hud-name" });
      el.cp = h("span", { class: "bt-hud-cp digits" });
      el.types = h("span", { class: "bt-hud-types" });
      el.fill = h("span", { class: "bt-hp-fill" });
      el.trail = h("span", { class: "bt-hp-trail" });
      el.nums = h("span", { class: "bt-hud-nums digits" });
      el.guard = h("span", { class: "bt-guard-fill" });
      el.append(
        h("div", { class: "bt-hud-top" }, el.name, el.cp),
        h("div", { class: "bt-hud-mid" }, el.types, el.nums),
        h("div", { class: "bt-hp-row" }, h("span", { class: "bt-bar-tag", text: t("btHp") }), h("div", { class: "bt-hp", role: "presentation" }, el.trail, el.fill)),
        h("div", { class: "bt-guard-row", title: t("btGuard") }, shieldIcon(), h("div", { class: "bt-guard", role: "presentation" }, el.guard)),
      );
      return el;
    };

    const spot = (side) => {
      const img = h("img", { class: "bt-mon", alt: "", decoding: "async", draggable: "false" });
      const el = h("div", { class: `bt-spot bt-spot--${side === me ? "me" : "foe"}` }, h("span", { class: "bt-plat", "aria-hidden": "true" }), img);
      el.img = img;
      return el;
    };

    const hudEls = [hud(0), hud(1)];
    const spots = [spot(0), spot(1)];
    const fx = h("div", { class: "bt-fx", "aria-hidden": "true" });
    const floats = h("div", { class: "bt-floats", "aria-hidden": "true" });
    const banner = h("div", { class: "bt-banner", "aria-hidden": "true" });
    const overlay = h("div", { class: "bt-overlay", hidden: true });
    const arena = h(
      "div",
      { class: "bt-arena" },
      h("div", { class: "bt-field", "aria-hidden": "true" }, h("span", { class: "bt-sun" })),
      spots[foe],
      spots[me],
      hudEls[foe],
      hudEls[me],
      fx,
      floats,
      banner,
      overlay,
    );

    const timer = h("span", { class: "bt-timer digits", title: t("btTime") });
    const autoBtn = h("button", { type: "button", class: "bt-chip bt-auto", "aria-pressed": "false", title: t("btAutoTitle") }, h("span", { class: "bt-auto-dot" }), t("btAuto"));
    const flagBtn = h("button", { type: "button", class: "bt-chip bt-flag", title: t("btForfeit"), "aria-label": t("btForfeit") }, "🏳");
    const foeChip = h(
      "div",
      { class: "bt-trainer" },
      avatarEl(players[foe]?.avatar, dataDir, "xs"),
      h("span", { class: "bt-trainer-name", text: players[foe]?.name ?? "" }),
    );
    const top = h("div", { class: "bt-top" }, foeChip, timer, h("div", { class: "bt-top-actions" }, autoBtn, flagBtn));

    const ticker = h("p", { class: "bt-ticker", "aria-live": "polite" });

    const moveBtns = [0, 1].map((i) => {
      const b = h("button", { type: "button", class: "bt-move", "data-key": String(i + 1) });
      b.liquid = h("span", { class: "bt-move-liquid", "aria-hidden": "true" });
      b.label = h("span", { class: "bt-move-name" });
      b.cost = h("span", { class: "bt-move-cost digits" });
      b.append(h("span", { class: "bt-move-orb" }, b.liquid, h("span", { class: "bt-move-glyph", "aria-hidden": "true", text: i === 0 ? "1" : "2" })), b.label, b.cost);
      b.addEventListener("click", () => openDial(i));
      return b;
    });

    const feintBtn = h("button", { type: "button", class: "bt-feint", "data-key": "F", title: t("btFeintTitle", { n: FEINT_COST }) },
      h("span", { class: "bt-feint-glyph", "aria-hidden": "true", text: "≈" }),
      h("span", { class: "bt-feint-name", text: t("btFeint") }),
      h("span", { class: "bt-move-cost digits", text: String(FEINT_COST) }));
    feintBtn.addEventListener("click", () => {
      if (feintBtn.disabled) return;
      session.input({ type: "charged", move: 1, quality: 1, feint: true });
      say(t("btFeintSent"));
    });

    const benchBtns = [0, 1].map((i) => {
      const b = h("button", { type: "button", class: "bt-bench-btn", "data-key": String(i + 3) });
      b.img = h("img", { alt: "", decoding: "async", draggable: "false" });
      b.wait = h("span", { class: "bt-bench-wait digits", "aria-hidden": "true" });
      // Nombre y PS: solo se ven en pantallas apaisadas (el banquillo va en filas).
      b.nameEl = h("span", { class: "bt-bench-name" });
      b.hpEl = h("span", { class: "bt-bench-hp digits" });
      b.append(h("span", { class: "bt-bench-ring" }, b.img, b.wait), h("span", { class: "bt-bench-text", "aria-hidden": "true" }, b.nameEl, h("span", { class: "bt-bench-bar" }), b.hpEl));
      b.addEventListener("click", () => {
        if (b.dataset.index !== undefined) session.input({ type: "switch", index: Number(b.dataset.index) });
      });
      return b;
    });

    const fastLabel = h("span", { class: "bt-fast" });
    const myGuard = h("span", { class: "bt-guard-fill" });
    const myGuardBox = h("span", { class: "bt-my-guard" }, shieldIcon(), h("span", { class: "bt-my-guard-label", text: t("btGuard") }), h("span", { class: "bt-guard" }, myGuard));
    const controls = h(
      "div",
      { class: "bt-controls" },
      h("div", { class: "bt-bench", role: "group", "aria-label": t("btBench"), "data-label": t("btBench") }, ...benchBtns),
      h("div", { class: "bt-moves", role: "group", "aria-label": t("btCharged"), "data-label": t("btCharged") }, ...moveBtns),
      h("div", { class: "bt-info" }, fastLabel, feintBtn, myGuardBox),
    );

    const screen = h("div", { class: "bt-screen" }, top, arena, ticker, controls);
    root.replaceChildren(screen);

    // ---- Pintar el estado -----------------------------------------------------------

    function setMon(side, index, entering) {
      const f = teams[side][index];
      const sp = spots[side];
      sp.img.src = `${dataDir}/${f.art}`;
      sp.img.alt = nameOf(side, index);
      sp.classList.remove("is-fainted");
      if (entering) replayAnimation(sp, "is-entering");
      const el = hudEls[side];
      el.name.textContent = nameOf(side, index);
      if (f.inspired) el.name.append(h("span", { class: "bt-inspired", title: t("btInspired"), text: " ✦" }));
      el.cp.textContent = `${t("btCp")} ${f.cp}`;
      el.types.replaceChildren(...f.types.map((ty) => h("span", { class: "type-pill", style: typeVar(ty), text: typeName(ty, lang) })));
      el.fill.style.transition = "none";
      el.trail.style.transition = "none";
      shown[side] = index;
      if (side === me) {
        fastLabel.replaceChildren(
          h("span", { class: "bt-fast-kicker", text: t("btPulse") }),
          h("span", { class: "type-dot", style: typeVar(f.fast.type) }),
          h("span", { class: "bt-fast-name", text: moveName(f.fast.key, lang) }),
        );
        fastLabel.title = t("btHowPulse");
        moveBtns.forEach((b, i) => {
          const m = f.charged[i];
          b.setAttribute("style", typeVar(m.type));
          b.label.textContent = moveName(m.key, lang);
          b.title = `${moveName(m.key, lang)} · ${typeName(m.type, lang)} · ${t("btPower")} ${m.power} · ${m.energy} ${t("btEnergy")}`;
          b.setAttribute("aria-label", b.title);
        });
      }
    }

    function render() {
      if (!snap) return;
      for (const side of [0, 1]) {
        const s = snap.sides[side];
        if (shown[side] !== s.active) setMon(side, s.active, shown[side] !== null);
        const f = teams[side][s.active];
        const [hp] = s.team[s.active];
        const ratio = Math.max(0, hp / f.hp);
        const el = hudEls[side];
        // Tras cambiar de Pokémon, la barra salta sin animación; después, anima.
        requestAnimationFrame(() => {
          el.fill.style.transition = "";
          el.trail.style.transition = "";
          el.fill.style.width = `${ratio * 100}%`;
          el.trail.style.width = `${ratio * 100}%`;
        });
        el.dataset.hp = ratio > 0.5 ? "high" : ratio > 0.2 ? "mid" : "low";
        el.nums.textContent = side === me ? `${hp} / ${f.hp}` : `${Math.ceil(ratio * 100)} %`;
        el.guard.style.width = `${(s.guard / GUARD_MAX) * 100}%`;
        el.dataset.guard = s.guard >= GUARD_MIN ? "ok" : "low";
      }
      const mine = snap.sides[me];
      myGuard.style.width = `${(mine.guard / GUARD_MAX) * 100}%`;
      myGuardBox.dataset.guard = mine.guard >= GUARD_MIN ? "ok" : "low";
      myGuardBox.title = t("btGuardTitle", { n: Math.round(mine.guard) });
      timer.textContent = mmss(snap.timeLeft);
      timer.classList.toggle("is-low", snap.timeLeft <= 40);

      const fighter = teams[me][mine.active];
      const [, energy] = mine.team[mine.active];
      const canAct = snap.phase === "fight" && !ended && countdown <= 0;
      moveBtns.forEach((b, i) => {
        const cost = fighter.charged[i].energy;
        const ready = energy >= cost;
        b.style.setProperty("--fill", String(Math.min(1, energy / cost)));
        b.classList.toggle("is-ready", ready);
        b.cost.textContent = ready ? t("btReady") : `${Math.floor(energy)}/${cost}`;
        b.disabled = !(ready && canAct) || dial !== null;
      });
      if (tips && !tipped.trace && canAct && !session.auto && moveBtns.some((b) => b.classList.contains("is-ready"))) {
        tipped.trace = true;
        say(t("btTipTrace"));
        moveBtns.find((b) => b.classList.contains("is-ready"))?.classList.add("is-hinted");
      }
      feintBtn.disabled = !(energy >= FEINT_COST && canAct) || dial !== null;
      feintBtn.classList.toggle("is-ready", energy >= FEINT_COST);
      if (dial && (snap.phase === "pick" || snap.phase === "over" || session.auto)) closeDial();

      const bench = mine.team.map((m, i) => ({ m, i })).filter(({ i }) => i !== mine.active);
      benchBtns.forEach((b, k) => {
        const slot = bench[k];
        b.hidden = !slot;
        if (!slot) return;
        const f = teams[me][slot.i];
        b.dataset.index = String(slot.i);
        if (!b.img.src.endsWith(f.art)) b.img.src = `${dataDir}/${f.art}`;
        const r = Math.max(0, slot.m[0] / f.hp);
        b.style.setProperty("--hp", String(r));
        b.nameEl.textContent = nameOf(me, slot.i);
        b.hpEl.textContent = `${slot.m[0]}/${f.hp}`;
        b.dataset.hp = r > 0.5 ? "high" : r > 0.2 ? "mid" : "low";
        b.classList.toggle("is-fainted", slot.m[0] <= 0);
        const waiting = mine.switchIn > 0 && slot.m[0] > 0;
        b.wait.textContent = waiting ? String(Math.ceil((mine.switchIn * TICK_MS) / 1000)) : "";
        b.classList.toggle("is-waiting", waiting);
        b.disabled = !canAct || waiting || slot.m[0] <= 0;
        const label = `${t("btSwitchTo", { name: nameOf(me, slot.i) })} · ${slot.m[0]}/${f.hp} ${t("btHp")}`;
        b.title = label;
        b.setAttribute("aria-label", label);
      });
      renderOverlay();
    }

    // ---- Avisos sobre la arena: elegir y final ---------------------------------

    let overlayKind = "";

    function renderOverlay() {
      if (snap.phase === "over") return; // lo pinta showEnd()
      if (snap.phase === "pick" && snap.picks[me] && !session.auto) {
        if (overlayKind !== "pick") {
          overlayKind = "pick";
          const mine = snap.sides[me];
          const choices = mine.team
            .map((m, i) => ({ m, i }))
            .filter(({ m }) => m[0] > 0)
            .map(({ m, i }) => {
              const f = teams[me][i];
              const b = h("button", { type: "button", class: "bt-pick" },
                h("img", { src: `${dataDir}/${f.art}`, alt: "" }),
                h("span", { class: "bt-pick-name", text: nameOf(me, i) }),
                h("span", { class: "bt-pick-types" }, ...f.types.map((ty) => h("span", { class: "type-pill", style: typeVar(ty), text: typeName(ty, lang) }))),
                h("span", { class: "bt-pick-hp", style: `--hp: ${m[0] / f.hp}` }),
              );
              b.addEventListener("click", () => {
                session.input({ type: "switch", index: i });
                hideOverlay();
              });
              return b;
            });
          overlay.replaceChildren(
            h("div", { class: "bt-prompt bt-prompt--pick" },
              h("p", { class: "bt-prompt-title", text: t("btPick") }),
              h("span", { class: "bt-countdown", style: `--dur: ${snap.pickLeft * TICK_MS}ms` }),
              h("div", { class: "bt-pick-list" }, ...choices),
              h("p", { class: "bt-prompt-sub", text: t("btPickAuto") }),
            ),
          );
          overlay.hidden = false;
          overlay.querySelector("button")?.focus({ preventScroll: true });
        }
        return;
      }
      if (overlayKind === "pick") hideOverlay();
    }

    function hideOverlay() {
      overlayKind = "";
      overlay.hidden = true;
      overlay.replaceChildren();
    }

    // ---- Dial del trazo y anillo de guardia: tocar a tiempo ----------------------------

    /** @type {null | {move: number, start: number, period: number, zones: number[], target: number, raf: number, el: HTMLElement, arm: SVGElement, epi: SVGElement, hint: HTMLElement, hot: boolean}} */
    let dial = null;
    /** @type {null | {start: number, el: HTMLElement, hint: HTMLElement, timers: number[]}} */
    let guardRing = null;
    const NS = "http://www.w3.org/2000/svg";
    const arcPath = (from, to, r) => {
      const p = (a) => `${(r * Math.sin((a * Math.PI) / 180)).toFixed(2)} ${(-r * Math.cos((a * Math.PI) / 180)).toFixed(2)}`;
      return `M ${p(from)} A ${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${p(to)}`;
    };
    /** Grados que sigue la aguja tras la primera pasada: da otra vuelta entera (dos pasadas por la marca). */
    const DIAL_AFTER = 360 + 40;

    function openDial(move) {
      if (dial || guardRing || session.auto || !snap || snap.phase !== "fight") return;
      const f = teams[me][snap.sides[me].active];
      const m = f.charged[move];
      const cfg = DIAL[move === 0 ? "cheap" : "nuke"];
      const target = 120 + Math.random() * 150; // en grados; la aguja sale de arriba (0)
      const [pz, gz] = cfg.zones;
      const svg = document.createElementNS(NS, "svg");
      svg.setAttribute("viewBox", "-60 -60 120 120");
      svg.setAttribute("class", "bt-dial-svg");
      // Pista punteada: el recorrido de la aguja.
      svg.innerHTML = `
        <circle class="bt-dial-ring" r="44"/>
        <circle class="bt-dial-inner" r="30"/>
        <circle class="bt-dial-track" r="37"/>
        <path class="bt-dial-edge" d="${arcPath(target - gz, target + gz, 44)}"/>
        <path class="bt-dial-good" d="${arcPath(target - gz, target + gz, 44)}"/>
        <path class="bt-dial-perfect" d="${arcPath(target - pz, target + pz, 44)}"/>
        <g class="bt-dial-arm"><line x1="0" y1="0" x2="0" y2="-44"/><circle class="bt-dial-epi" cx="0" cy="-44" r="7"/><g class="bt-dial-epi-arm"><line x1="0" y1="-44" x2="0" y2="-51"/></g></g>
        <circle class="bt-dial-hub" r="4"/>`;
      const hint = h("p", { class: "bt-dial-hint", text: t("btDialHint") });
      const el = h("div", { class: "bt-dial", style: typeVar(m.type) },
        h("p", { class: "bt-dial-title", text: moveName(m.key, lang) }),
        hint,
        svg);
      arena.append(el);
      screen.classList.add("is-tapping");
      moveBtns.forEach((b) => b.classList.remove("is-hinted"));
      dial = { move, start: performance.now(), period: cfg.period, zones: cfg.zones, target, raf: 0, el, hint, hot: false, arm: svg.querySelector(".bt-dial-arm"), epi: svg.querySelector(".bt-dial-epi-arm") };
      const spin = () => {
        if (!dial) return;
        const elapsed = performance.now() - dial.start;
        const angle = (elapsed / dial.period) * 360;
        dial.arm.setAttribute("transform", `rotate(${angle % 360})`);
        dial.epi.setAttribute("transform", `rotate(${(-angle * 3) % 360} 0 -44)`);
        // La marca se enciende mientras la aguja está dentro.
        const hot = Math.min(...[0, 360].map((k) => Math.abs(angle - (dial.target + k)))) <= dial.zones[1];
        if (hot !== dial.hot) {
          dial.hot = hot;
          dial.el.classList.toggle("is-hot", hot);
          dial.hint.textContent = hot ? t("btGuardNow") : t("btDialHint");
        }
        if (angle > dial.target + DIAL_AFTER + dial.zones[1]) return releaseDial(0); // se pasó: fallo
        dial.raf = requestAnimationFrame(spin);
      };
      spin();
      render();
    }

    function tapDial() {
      const angle = ((performance.now() - dial.start) / dial.period) * 360;
      const off = Math.min(...[-360, 0, 360].map((k) => Math.abs(angle - (dial.target + k))));
      releaseDial(off <= dial.zones[0] ? 2 : off <= dial.zones[1] ? 1 : 0);
    }

    function releaseDial(quality) {
      if (!dial) return;
      const { move, el } = dial;
      // La aguja se queda quieta un momento enseñando cómo ha ido.
      cancelAnimationFrame(dial.raf);
      el.classList.remove("is-hot");
      el.classList.add("is-done", `q${quality}`);
      dial.hint.textContent = [t("btTouchMiss"), t("btTouchGood"), t("btTouchPerfect")][quality];
      dial = null;
      setTimeout(() => el.remove(), 420);
      if (!guardRing) screen.classList.remove("is-tapping");
      session.input({ type: "charged", move, quality });
      floatText(me, [t("btTouchMiss"), t("btTouchGood"), t("btTouchPerfect")][quality], `bt-float--touch q${quality}`);
      render();
    }

    function closeDial() {
      if (!dial) return;
      cancelAnimationFrame(dial.raf);
      dial.el.remove();
      dial = null;
      if (!guardRing) screen.classList.remove("is-tapping");
      render();
    }

    function openGuard() {
      closeDial(); // su trazo llega antes: a defenderse
      const hint = h("span", { class: "bt-guard-hint", text: t("btGuardHint") });
      const ring = h("div", { class: "bt-guard-ring", style: `--dur: ${GUARD_MS}ms` },
        h("span", { class: "bt-guard-target" }),
        h("span", { class: "bt-guard-closing" }),
        hint);
      spots[me].append(ring);
      screen.classList.add("is-tapping");
      const [perfect, good] = GUARD_ZONES;
      // El anillo cambia de color en la ventana buena (amarillo) y en la perfecta (brilla).
      const at = (ms, fn) => setTimeout(fn, Math.max(0, ms));
      const timers = [
        at(GUARD_MS - good, () => {
          ring.classList.add("is-good");
          hint.textContent = t("btGuardNow");
        }),
        at(GUARD_MS - perfect, () => ring.classList.add("is-perfect")),
        at(GUARD_MS + perfect, () => ring.classList.remove("is-perfect")),
        at(GUARD_MS + good, () => ring.classList.replace("is-good", "is-late")),
        // Sin tocar: no se bloquea (y no se gasta guardia).
        at(GUARD_MS + good + 80, () => closeGuard()),
      ];
      guardRing = { start: performance.now(), el: ring, hint, timers };
      if (tips && tipped.guard < 2) {
        tipped.guard += 1;
        say(t("btTipGuard"));
      }
    }

    function tapGuard() {
      const delta = performance.now() - guardRing.start - GUARD_MS;
      const off = Math.abs(delta);
      const quality = off <= GUARD_ZONES[0] ? 2 : off <= GUARD_ZONES[1] ? 1 : 0;
      session.input({ type: "guard", quality });
      const miss = delta < 0 ? t("btGuardMiss") : t("btGuardLate");
      floatText(me, [miss, t("btGuardGood"), t("btGuardPerfect")][quality], `bt-float--touch q${quality}`);
      closeGuard();
    }

    function closeGuard() {
      if (!guardRing) return;
      guardRing.timers.forEach(clearTimeout);
      guardRing.el.remove();
      guardRing = null;
      if (!dial) screen.classList.remove("is-tapping");
    }

    /** Un toque (pantalla, Espacio): para el anillo de guardia o el dial. */
    function tap() {
      if (guardRing) tapGuard();
      else if (dial) tapDial();
    }

    // Con el dial o el anillo a la vista, cualquier toque en la pantalla cuenta
    // (menos los botones de arriba) y no pulsa lo que haya debajo.
    let swallowUntil = 0;
    screen.addEventListener("pointerdown", (e) => {
      if (!(dial || guardRing) || (e.target instanceof Element && e.target.closest(".bt-top"))) return;
      e.preventDefault();
      e.stopPropagation();
      swallowUntil = performance.now() + 700;
      tap();
    }, { capture: true });
    screen.addEventListener("click", (e) => {
      if (performance.now() < swallowUntil && !(e.target instanceof Element && e.target.closest(".bt-top"))) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, { capture: true });

    function showStatus(text, { cancel = false } = {}) {
      overlayKind = "status";
      const parts = [h("span", { class: "bt-ball-spin", "aria-hidden": "true" }), h("p", { class: "bt-prompt-title", text })];
      if (cancel) {
        const b = h("button", { type: "button", class: "big-btn big-btn--quiet", text: t("btCancel") });
        b.addEventListener("click", () => finish("cancel"));
        parts.push(b);
      }
      overlay.replaceChildren(h("div", { class: "bt-prompt" }, ...parts));
      overlay.hidden = false;
    }

    function showAborted(reason) {
      ended = true;
      screen.classList.add("is-over");
      overlayKind = "end";
      const b = h("button", { type: "button", class: "big-btn", text: t("btExit") });
      b.addEventListener("click", () => finish("exit"));
      overlay.replaceChildren(
        h("div", { class: "bt-prompt" },
          h("p", { class: "bt-prompt-title", text: reason === "no-show" ? t("btNoShow", { name: players[foe]?.name ?? "" }) : t("btNetwork") }),
          b,
        ),
      );
      overlay.hidden = false;
      b.focus();
    }

    function showEnd() {
      ended = true;
      closeDial();
      closeGuard();
      screen.classList.add("is-over"); // fuera los controles: el resultado tiene todo el sitio
      overlayKind = "end";
      const { winner, reason } = snap;
      const result = winner === null ? "draw" : winner === me ? "win" : "lose";
      const title = { win: t("btWin"), lose: t("btLose"), draw: t("btDraw") }[result];
      const loser = winner === null ? null : players[1 - winner]?.name ?? "";
      const why =
        reason === "time" ? t("btReasonTime")
          : reason === "forfeit" ? (winner === me ? t("btReasonForfeit", { name: loser }) : t("btYouForfeit"))
            : reason === "left" ? t("btReasonLeft", { name: loser })
              : t("btReasonKo");
      const buttons = [];
      if (rematch) {
        const again = h("button", { type: "button", class: "big-btn", text: t("btRematch") });
        again.addEventListener("click", () => finish("rematch"));
        buttons.push(again);
      }
      const exit = h("button", { type: "button", class: `big-btn${rematch ? " big-btn--quiet" : ""}`, text: t("btExit") });
      exit.addEventListener("click", () => finish("exit"));
      buttons.push(exit);
      const trainer = (side) =>
        h("div", { class: `bt-end-trainer${winner === side ? " is-winner" : ""}` },
          avatarEl(players[side]?.avatar, dataDir, "md"),
          h("span", { text: side === me ? t("btYou") : players[side]?.name ?? "" }),
          h("span", { class: "bt-end-team" }, ...teams[side].map((f, i) => {
            const down = snap.sides[side].team[i][0] <= 0;
            return h("img", { src: `${dataDir}/${f.art}`, alt: nameOf(side, i), class: down ? "is-down" : "" });
          })),
        );
      overlay.replaceChildren(
        h("div", { class: `bt-end bt-end--${result}` },
          h("p", { class: "bt-end-title", text: title }),
          h("p", { class: "bt-end-why", text: why }),
          h("div", { class: "bt-end-vs" }, trainer(me), h("span", { class: "bt-end-x", text: "VS" }), trainer(foe)),
          h("dl", { class: "bt-end-stats" },
            h("div", {}, h("dt", { text: t("btStatsDamage") }), h("dd", { class: "digits", text: String(stats.dealt) })),
            h("div", {}, h("dt", { text: t("btStatsSuper") }), h("dd", { class: "digits", text: String(stats.supers) })),
            h("div", {}, h("dt", { text: t("btStatsPerfect") }), h("dd", { class: "digits", text: String(stats.perfect) })),
            h("div", {}, h("dt", { text: t("btStatsBlocks") }), h("dd", { class: "digits", text: String(stats.blocks) })),
          ),
          h("div", { class: "bt-end-actions" }, ...buttons),
        ),
      );
      overlay.hidden = false;
      setTimeout(() => buttons[0]?.focus({ preventScroll: true }), 50);
      if (result === "win") burstConfetti(overlay.firstElementChild ?? overlay, { container: dialog, count: 90 });
      onEnd?.({ winner, reason, mySide: me });
    }

    // ---- Efectos de cada evento -----------------------------------------------------------

    function floatText(side, text, cls) {
      const el = h("span", { class: `bt-float ${cls}`, text });
      el.style.setProperty("--x", `${(Math.random() - 0.5) * 40}px`);
      (side === me ? el.classList.add("at-me") : el.classList.add("at-foe"));
      floats.append(el);
      el.addEventListener("animationend", () => el.remove(), { once: true });
      setTimeout(() => el.remove(), 2000);
    }

    function say(text) {
      ticker.textContent = text;
      replayAnimation(ticker, "is-new");
    }

    function showBanner(text, type, big = false, top = false) {
      banner.textContent = text;
      banner.className = `bt-banner${big ? " is-big" : ""}${top ? " is-top" : ""}`;
      if (type) banner.setAttribute("style", typeVar(type));
      else banner.removeAttribute("style");
      replayAnimation(banner, "is-on");
    }

    const effText = (eff) => ({ super: t("btSuper"), weak: t("btWeak"), immune: t("btImmune") })[effectivenessLabel(eff)];

    function onEvent(e) {
      const atkSide = e.side;
      const defSide = 1 - (e.side ?? 0);
      switch (e.type) {
        case "fast": {
          const f = teams[atkSide][snap.sides[atkSide].active];
          replayAnimation(spots[atkSide], "is-lunging");
          replayAnimation(spots[defSide], "is-hit");
          floatText(defSide, `-${e.dmg}`, `bt-float--dmg${e.crit ? " is-crit" : ""}`);
          if (e.crit) floatText(defSide, t("btCritShort"), "bt-float--crit");
          const label = effectivenessLabel(e.eff);
          if (label === "super") floatText(defSide, t("btSuperShort"), "bt-float--super");
          if (atkSide === me) {
            stats.dealt += e.dmg;
            if (e.crit) stats.crits += 1;
            if (label === "super") stats.supers += 1;
          }
          spots[atkSide].style.setProperty("--type", `var(--t-${f.fast.type})`);
          break;
        }
        case "chargeStart": {
          const f = teams[atkSide][snap.sides[atkSide].active];
          const m = f.charged[e.move];
          const guarding = atkSide === foe && e.guardable && !session.auto && !ended;
          // Si toca defenderse, el cartel va pequeño y arriba: que no tape el anillo.
          showBanner(t("btUses", { name: nameOf(atkSide, snap.sides[atkSide].active), move: moveName(m.key, lang) }), m.type, !guarding, guarding);
          say(t("btUses", { name: nameOf(atkSide, snap.sides[atkSide].active), move: moveName(m.key, lang) }));
          if (guarding) openGuard();
          else if (atkSide === foe && !e.guardable && !session.auto && !ended) {
            floatText(me, t("btNoGuard"), "bt-float--touch q0");
            say(t("btNoGuardSay"));
          }
          replayAnimation(spots[atkSide], "is-charging");
          break;
        }
        case "charged": {
          const f = teams[atkSide][snap.sides[atkSide].active];
          const m = f.charged[e.move];
          fx.setAttribute("style", typeVar(m.type));
          fx.className = `bt-fx to-${defSide === me ? "me" : "foe"}`;
          replayAnimation(fx, "is-burst");
          if (defSide === me) closeGuard();
          const defName = nameOf(defSide, snap.sides[defSide].active);
          if (e.feint) {
            fx.className = "bt-fx";
            say(e.guard !== null ? t("btFeintHit", { name: defName }) : t("btFeintMiss"));
            if (e.guard !== null) replayAnimation(spots[defSide], "is-hit");
          } else if (e.dmg === 0 || e.guard === 1) {
            replayAnimation(spots[defSide], "is-shielded");
            say(e.dmg === 0 ? t("btParry", { name: defName }) : t("btBlocked", { name: defName }));
            if (e.dmg) floatText(defSide, `-${e.dmg}`, "bt-float--dmg");
          } else {
            replayAnimation(spots[defSide], "is-hit-big");
            replayAnimation(arena, "is-shaking");
            floatText(defSide, `-${e.dmg}`, `bt-float--dmg bt-float--big${e.crit ? " is-crit" : ""}`);
            const parts = [e.quality === 2 ? t("btTracePerfect") : "", e.crit ? t("btCrit") : "", effText(e.eff) ?? ""].filter(Boolean);
            if (parts.length) say(parts.join(" "));
          }
          if (defSide === me && e.guard !== null && e.guard > 0) stats.blocks += 1;
          if (atkSide === me && !e.feint) {
            if (e.quality === 2) stats.perfect += 1;
            stats.charged += 1;
            stats.dealt += e.dmg;
            if (e.crit) stats.crits += 1;
            if (effectivenessLabel(e.eff) === "super") stats.supers += 1;
          }
          break;
        }
        case "faint": {
          spots[e.side].classList.add("is-fainted");
          say(t("btFainted", { name: nameOf(e.side, e.index) }));
          break;
        }
        case "switch": {
          const name = names.get(teams[e.side][e.index].id) ?? "";
          say(e.side === me ? t("btGo", { name }) : t("btFoeSends", { trainer: players[foe]?.name ?? "", name }));
          break;
        }
        default:
      }
    }

    // ---- Entrada del jugador ------------------------------------------------------------

    autoBtn.addEventListener("click", () => {
      const on = autoBtn.getAttribute("aria-pressed") !== "true";
      autoBtn.setAttribute("aria-pressed", String(on));
      session.setAuto(on);
      if (on) {
        if (overlayKind === "pick") hideOverlay();
        closeDial();
        closeGuard();
      }
      say(on ? t("btAutoOn") : t("btAutoOff"));
    });

    const askForfeit = () => {
      if (ended) return finish("exit");
      if (window.confirm(t("btForfeitConfirm"))) session.forfeit();
    };
    flagBtn.addEventListener("click", askForfeit);

    const onKey = (e) => {
      if (e.target instanceof HTMLInputElement || e.altKey || e.ctrlKey || e.metaKey) return;
      if ((e.key === "1" || e.key === "2") && dial) tap();
      else if (e.key === "1" || e.key === "2") moveBtns[Number(e.key) - 1].click();
      else if (e.key === "3" || e.key === "4") benchBtns[Number(e.key) - 3].click();
      else if (e.key.toLowerCase() === "f") feintBtn.click();
      else if (e.key === " " && (dial || guardRing)) {
        e.preventDefault();
        tap();
      }
    };
    const onCancel = (e) => {
      e.preventDefault(); // Esc no cierra el combate a lo loco
      askForfeit();
    };
    document.addEventListener("keydown", onKey);
    dialog.addEventListener("cancel", onCancel);

    function finish(action) {
      closeDial();
      closeGuard();
      document.removeEventListener("keydown", onKey);
      dialog.removeEventListener("cancel", onCancel);
      unsubscribe();
      if (!session.over && action === "cancel") session.stop?.();
      if (!session.over && action !== "cancel") session.forfeit?.();
      dialog.close();
      resolveDone({ action, result: snap ? { winner: snap.winner, reason: snap.reason, mySide: me } : null });
    }

    // ---- La sesión ---------------------------------------------------------------------

    const unsubscribe = session.onUpdate((u) => {
      if (u.kind === "status") {
        showStatus(u.status === "waiting" ? t("btWaiting", { name: players[foe]?.name ?? "" }) : t("btConnecting"), { cancel: true });
      } else if (u.kind === "aborted") {
        showAborted(u.reason);
      } else if (u.kind === "start") {
        if (overlayKind === "status") hideOverlay();
        startCountdown(u.in);
      } else if (u.kind === "tick") {
        snap = u.snap;
        if (u.events.length && countdown > 0) countdown = 0; // empezó (otro navegador)
        render();
        for (const e of u.events) onEvent(e);
        if (snap.phase === "over" && !ended) setTimeout(showEnd, 900);
      }
    });

    function startCountdown(ms) {
      if (ms <= 0) return;
      countdown = Math.ceil(ms / 1000);
      const stepDown = () => {
        if (countdown <= 0) return;
        const n = countdown;
        showBanner(n <= 1 ? t("btFight") : String(n - 1), null, true);
        countdown -= 1;
        if (countdown > 0) setTimeout(stepDown, 1000);
        render();
      };
      stepDown();
    }

    dialog.showModal();
    say(t("btIntro", { name: players[foe]?.name ?? "" }));
    session.start();
    return done;
  }

  return { play };
}
