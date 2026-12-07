/**
 * Pantalla del "Duelo de siluetas": la arena con los dos Pokémon y sus PS; en
 * cada ronda, la silueta de epiciclos se dibuja en la pantalla (cada vez con
 * más círculos) y abajo salen cuatro nombres. Acertar ataca: cuanto antes,
 * más fuerte (lo dice la barra de potencia). Luego se ve quién era.
 *
 * No sabe de dónde viene el combate: pinta lo que manda la sesión
 * (app/battle-session.js) y le pasa lo que decide el jugador. Mide el tiempo
 * de cada respuesta con su propio reloj desde que sale la silueta (así la red
 * no le quita potencia a nadie).
 *
 * Teclado: 1-4 (o A, B, C, D): contestar · S: Súper · Q y W: cambiar.
 */

import { aiInputs } from "../core/battle-ai.js";
import { effectivenessLabel, moveName, typeName } from "../core/battle-data.js";
import { CIRCLES, GUESS_MAX, STAGE_MS, SUPER_MAX, TICK_MS, circlesAt, guessPower, stateFromSnap } from "../core/battle.js";
import { EpicycleRenderer } from "../render/epicycles.js";
import { avatarEl } from "./account-view.js";
import { burstConfetti } from "./confetti.js";
import { h, replayAnimation } from "./dom.js";

const mmss = (ticks) => {
  const s = Math.ceil((ticks * TICK_MS) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Combo: a partir de cuántos aciertos seguidos sale cada rótulo. */
const COMBO_TIERS = [3, 5, 8];
/** Primeros combates: consejos (se guardan cuántos llevas). */
const TIPS_KEY = "epidex:bt-tips4";
const TIP_BATTLES = 3;
const LETTERS = ["A", "B", "C", "D"];
/** Lo que tarda en trazarse el dibujo de cada tramo (luego se queda quieto). */
const TRACE_MS = 1000;

const typeVar = (type) => `--type: var(--t-${type}); --type-ink: var(--t-${type}-ink, #fff)`;
const buzz = (ms) => {
  try {
    navigator.vibrate?.(ms);
  } catch {
    // sin vibración
  }
};

/** Dibujos de las siluetas (data/all/puzzles/<art>.json), con caché. */
const puzzles = new Map();
function loadPuzzle(dataDir, art) {
  if (!art) return Promise.resolve(null);
  if (!puzzles.has(art)) {
    const p = fetch(`${dataDir}/all/puzzles/${art}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    puzzles.set(art, p);
    p.then((v) => {
      if (!v) puzzles.delete(art); // que se pueda reintentar
    });
  }
  return puzzles.get(art);
}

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
   * Juega un combate y resuelve cuando el jugador sale.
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
    const pokeName = (id) => names.get(id) ?? `#${id}`;
    const nameOf = (side, index) => pokeName(teams[side][index].id);
    const activeName = (side) => nameOf(side, snap.sides[side].active);
    const activeFighter = (side) => teams[side][snap.sides[side].active];
    /** @type {any} */
    let snap = null;
    let ended = false;
    let resolveDone;
    const done = new Promise((resolve) => (resolveDone = resolve));
    const stats = { dealt: 0, right: 0, fastest: Infinity, supers: 0, best: 0 };
    const shown = [null, null]; // índice que se ve en cada lado
    let countdown = 0;
    let tips = false;
    try {
      const n = Number(localStorage.getItem(TIPS_KEY)) || 0;
      tips = n < TIP_BATTLES;
      localStorage.setItem(TIPS_KEY, String(n + 1));
    } catch {
      // sin almacenamiento: sin consejos
    }
    const tipped = new Set();
    const tip = (key) => {
      if (!tips || tipped.has(key) || session.auto) return;
      tipped.add(key);
      say(t(key));
    };

    /** La silueta en marcha: su reloj, sus opciones y lo que he contestado. */
    /** @type {null | {n: number, t0: number, art: string, options: string[], answer: number, picked: number, result: null | boolean, stage: number, drawn: number, terms: any}} */
    let round = null;

    // Auto del invitado online: decide sobre el último turno recibido (con la
    // respuesta que trae el dibujo, que ya tenemos).
    if ("autoPolicy" in session) {
      session.autoPolicy = (s) => aiInputs(stateFromSnap(s, teams, round && s.phase === "guess" ? round.answer : -1), me, "hard");
    }

    // ---- Estructura ---------------------------------------------------------------

    const hud = (side) => {
      const el = h("div", { class: `bt-hud bt-hud--${side === me ? "me" : "foe"}` });
      el.name = h("span", { class: "bt-hud-name" });
      el.types = h("span", { class: "bt-hud-types" });
      el.fill = h("span", { class: "bt-hp-fill" });
      el.trail = h("span", { class: "bt-hp-trail" });
      el.nums = h("span", { class: "bt-hud-nums digits" });
      el.sup = h("span", { class: "bt-hud-sup-fill" });
      el.dots = h("span", { class: "bt-hud-team", "aria-hidden": "true" });
      el.mark = h("span", { class: "bt-hud-mark", hidden: true });
      el.append(
        el.mark,
        h("div", { class: "bt-hud-top" }, el.name, el.dots),
        h("div", { class: "bt-hp", role: "presentation" }, el.trail, el.fill),
        h("div", { class: "bt-hud-mid" }, el.types, el.nums),
        h("div", { class: "bt-hud-sup", title: t("btSuperTitle") }, el.sup),
      );
      return el;
    };

    const spot = (side) => {
      const img = h("img", { class: "bt-mon", alt: "", decoding: "async", draggable: "false" });
      const el = h("div", { class: `bt-spot bt-spot--${side === me ? "me" : "foe"}` },
        h("span", { class: "bt-plat", "aria-hidden": "true" }, h("span", { class: "bt-plat-orbit" })),
        img);
      el.img = img;
      return el;
    };

    const comboEl = (side) => {
      const el = h("div", { class: `bt-combo bt-combo--${side === me ? "me" : "foe"}`, "aria-hidden": "true" });
      el.num = h("span", { class: "bt-combo-num digits" });
      el.label = h("span", { class: "bt-combo-label", text: t("btCombo") });
      el.append(el.num, el.label);
      return el;
    };

    const hudEls = [hud(0), hud(1)];
    const spots = [spot(0), spot(1)];
    const combos = [comboEl(0), comboEl(1)];
    const fx = h("div", { class: "bt-fx", "aria-hidden": "true" });
    const floats = h("div", { class: "bt-floats", "aria-hidden": "true" });
    const banner = h("div", { class: "bt-banner", "aria-hidden": "true" });
    const overlay = h("div", { class: "bt-overlay", hidden: true });

    // La silueta: en el centro de la pantalla, con sus círculos.
    const silCanvas = h("canvas", { class: "bt-sil-canvas", "aria-hidden": "true" });
    const silArt = h("img", { class: "bt-sil-art", alt: "", draggable: "false", hidden: true });
    const silName = h("p", { class: "bt-sil-name" });
    const sil = h("div", { class: "bt-sil", hidden: true }, h("div", { class: "bt-sil-box" }, silCanvas, silArt), silName);
    let renderer = null;

    const arena = h(
      "div",
      { class: "bt-arena" },
      h("div", { class: "bt-field", "aria-hidden": "true" }, h("span", { class: "bt-grid" })),
      spots[foe],
      spots[me],
      sil,
      hudEls[foe],
      hudEls[me],
      combos[foe],
      combos[me],
      fx,
      floats,
      banner,
      overlay,
    );

    const timer = h("span", { class: "bt-timer digits", title: t("btTime") });
    const roundEl = h("span", { class: "bt-round digits" });
    const autoBtn = h("button", { type: "button", class: "bt-chip bt-auto", "aria-pressed": "false", title: t("btAutoTitle") }, h("span", { class: "bt-auto-dot" }), t("btAuto"));
    const flagBtn = h("button", { type: "button", class: "bt-chip bt-flag", title: t("btForfeit"), "aria-label": t("btForfeit") }, "🏳");
    const foeChip = h(
      "div",
      { class: "bt-trainer" },
      avatarEl(players[foe]?.avatar, dataDir, "xs"),
      h("span", { class: "bt-trainer-name", text: players[foe]?.name ?? "" }),
    );
    const top = h("div", { class: "bt-top" }, foeChip, timer, h("div", { class: "bt-top-actions" }, autoBtn, flagBtn));
    // La arena va en la pantalla del aparato, con su marco gris y su rótulo.
    const bezel = h("div", { class: "bt-bezel" },
      h("p", { class: "bt-bezel-label" },
        h("span", { class: "bt-bezel-led", "aria-hidden": "true" }),
        roundEl,
        h("span", { class: "bt-bezel-vs", text: "VS" })),
      arena);

    const ticker = h("p", { class: "bt-ticker", "aria-live": "polite" });

    // El panel de respuestas: la potencia que queda y los cuatro nombres.
    const powerFill = h("span", { class: "bt-power-fill" });
    const powerText = h("span", { class: "bt-power-text" });
    const quizTitle = h("span", { class: "bt-quiz-title" });
    const quizFoe = h("span", { class: "bt-quiz-foe" });
    const answerBtns = LETTERS.map((letter, i) => {
      const b = h("button", { type: "button", class: "bt-answer", "data-key": letter, disabled: true });
      b.nameEl = h("span", { class: "bt-answer-name" });
      b.append(h("span", { class: "bt-answer-key", "aria-hidden": "true", text: letter }), b.nameEl);
      b.addEventListener("click", () => answer(i));
      return b;
    });
    const pad = h("div", { class: "bt-pad bt-quiz", "data-state": "idle" },
      h("div", { class: "bt-quiz-head" }, quizTitle, quizFoe),
      h("div", { class: "bt-power", "aria-hidden": "true" }, powerFill, powerText),
      h("div", { class: "bt-answers", role: "group" }, ...answerBtns));

    const benchBtns = [0, 1].map((i) => {
      const b = h("button", { type: "button", class: "bt-bench-btn", "data-key": i ? "W" : "Q" });
      b.img = h("img", { alt: "", decoding: "async", draggable: "false" });
      b.nameEl = h("span", { class: "bt-bench-name" });
      b.append(h("span", { class: "bt-bench-ring" }, b.img, h("span", { class: "bt-bench-swap", "aria-hidden": "true", text: "⇄" })), b.nameEl);
      b.addEventListener("click", () => {
        if (b.dataset.index !== undefined && !b.disabled) session.input({ type: "switch", index: Number(b.dataset.index) });
      });
      return b;
    });

    const superBtn = h("button", { type: "button", class: "bt-super-btn", "data-key": "S", title: t("btSuperTitle") });
    superBtn.pct = h("span", { class: "bt-super-pct digits" });
    superBtn.append(h("span", { class: "bt-super-btn-fill", "aria-hidden": "true" }), h("span", { class: "bt-super-btn-text" }, h("span", { class: "bt-super-btn-name", text: t("btSuperBtn") }), superBtn.pct));
    superBtn.addEventListener("click", () => {
      if (superBtn.disabled) return;
      session.input({ type: "super" });
      superBtn.classList.add("is-armed");
      buzz(20);
    });

    const dock = h("div", { class: "bt-dock" },
      h("div", { class: "bt-bench", role: "group", "aria-label": t("btBench") }, ...benchBtns),
      superBtn);

    const screen = h("div", { class: "bt-screen" }, top, bezel, ticker, pad, dock);
    root.replaceChildren(screen);

    // ---- Pintar el estado -----------------------------------------------------------

    function setMon(side, index, entering) {
      const f = teams[side][index];
      const sp = spots[side];
      sp.img.src = `${dataDir}/${f.art}`;
      sp.img.alt = nameOf(side, index);
      sp.setAttribute("style", typeVar(f.types[0]));
      sp.classList.remove("is-fainted");
      if (entering) replayAnimation(sp, "is-entering");
      const el = hudEls[side];
      el.name.textContent = nameOf(side, index);
      if (f.inspired) el.name.append(h("span", { class: "bt-inspired", title: t("btInspired"), text: " ✦" }));
      el.types.replaceChildren(...f.types.map((ty) => h("span", { class: "type-pill", style: typeVar(ty), text: typeName(ty, lang) })));
      el.fill.style.transition = "none";
      el.trail.style.transition = "none";
      shown[side] = index;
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
        el.nums.textContent = side === me ? `${hp}/${f.hp}` : `${Math.ceil(ratio * 100)}%`;
        el.sup.style.width = `${(s.super / SUPER_MAX) * 100}%`;
        el.classList.toggle("is-super", s.super >= SUPER_MAX);
        el.dots.replaceChildren(...s.team.map(([mhp], i) => h("i", { class: mhp <= 0 ? "is-down" : i === s.active ? "is-on" : "" })));
        setCombo(side, s.combo);
      }
      roundEl.textContent = t("btRound", { n: snap.round?.n ?? 1 });
      timer.textContent = mmss(snap.timeLeft);
      timer.classList.toggle("is-low", snap.timeLeft <= 80);

      const mine = snap.sides[me];
      const live = !ended && countdown <= 0 && !session.auto;
      // Súper
      const full = mine.super >= SUPER_MAX;
      superBtn.style.setProperty("--p", String(Math.min(1, mine.super / SUPER_MAX)));
      superBtn.classList.toggle("is-ready", full && !mine.armed);
      superBtn.classList.toggle("is-armed", mine.armed);
      superBtn.pct.textContent = mine.armed ? t("btSuperArmedShort") : full ? t("btSuperNow") : `${Math.floor(mine.super)}%`;
      superBtn.disabled = !live || !full || mine.armed || snap.phase === "pick" || snap.phase === "over";
      if (full && !mine.armed) tip("btTipSuper");

      // Banquillo: solo al prepararse.
      const bench = mine.team.map((m, i) => ({ m, i })).filter(({ i }) => i !== mine.active);
      const canSwap = live && snap.phase === "ready" && !mine.switched;
      benchBtns.forEach((b, k) => {
        const slot = bench[k];
        b.hidden = !slot;
        if (!slot) return;
        const f = teams[me][slot.i];
        b.dataset.index = String(slot.i);
        if (!b.img.src.endsWith(f.art)) b.img.src = `${dataDir}/${f.art}`;
        const r = Math.max(0, slot.m[0] / f.hp);
        b.style.setProperty("--hp", String(r));
        b.dataset.hp = r > 0.5 ? "high" : r > 0.2 ? "mid" : "low";
        b.nameEl.textContent = nameOf(me, slot.i);
        b.classList.toggle("is-fainted", slot.m[0] <= 0);
        b.disabled = !canSwap || slot.m[0] <= 0;
        b.classList.toggle("is-open", !b.disabled);
        const label = `${t("btSwitchTo", { name: nameOf(me, slot.i) })} · ${slot.m[0]}/${f.hp} ${t("btHp")}`;
        b.title = label;
        b.setAttribute("aria-label", label);
      });
      if (canSwap) tip("btTipSwitch");

      // Panel de respuestas
      const phase = countdown > 0 ? "ready" : snap.phase;
      pad.dataset.state = phase;
      if (phase === "guess") {
        if (!round || round.n !== snap.round.n) startRound(snap.round.n, snap.round.art, snap.round.options, snap.round.at);
        // Online, el invitado recibe los términos poco a poco (sin saber qué dibujo es).
        if (snap.round.terms && snap.round.terms.length > (round.terms?.length ?? 0)) round.terms = snap.round.terms;
        const foeAns = snap.round.answered?.[foe];
        quizFoe.textContent = foeAns ? (foeAns.correct ? t("btFoeRight") : t("btFoeWrong")) : "";
        quizFoe.dataset.result = foeAns ? (foeAns.correct ? "right" : "wrong") : "";
        answerBtns.forEach((b) => {
          b.disabled = !live || round?.picked !== -1;
        });
      } else if (phase !== "reveal") {
        quizTitle.textContent = phase === "pick" ? "" : t("btGetReady");
        quizFoe.textContent = "";
        answerBtns.forEach((b, i) => {
          b.disabled = true;
          b.className = "bt-answer";
          b.nameEl.textContent = "?";
          b.dataset.key = LETTERS[i];
        });
        powerFill.style.setProperty("--p", "1");
        powerText.textContent = "";
      }
      renderOverlay();
    }

    function setCombo(side, combo) {
      const el = combos[side];
      const prev = Number(el.dataset.combo || 0);
      el.dataset.combo = String(combo);
      el.hidden = combo < 2;
      el.num.textContent = `×${combo}`;
      const tier = COMBO_TIERS.filter((n) => combo >= n).length;
      el.dataset.tier = String(tier);
      if (combo > prev && combo >= 2) replayAnimation(el, "is-bump");
      if (side === me) {
        stats.best = Math.max(stats.best, combo);
        screen.dataset.tier = String(tier);
        const crossed = COMBO_TIERS.findIndex((n) => prev < n && combo >= n);
        if (crossed >= 0) {
          showBanner(t(`btComboTier${crossed + 1}`), activeFighter(me).types[0], false, "is-combo");
          buzz([10, 30, 10]);
        }
      }
    }

    // ---- La silueta ---------------------------------------------------------------------

    function startRound(n, art, options, atTicks = 0) {
      round = {
        n,
        t0: performance.now() - Math.max(0, atTicks) * TICK_MS,
        art,
        options,
        answer: -1,
        picked: -1,
        result: null,
        stage: -1,
        drawn: 0,
        terms: null,
      };
      const mine = round;
      answerBtns.forEach((b, i) => {
        b.className = "bt-answer";
        b.nameEl.textContent = options[i] ? pokeName(options[i]) : "";
        b.hidden = !options[i];
      });
      quizTitle.textContent = t("btWho");
      quizFoe.textContent = "";
      silArt.hidden = true;
      silName.textContent = "";
      sil.dataset.state = "guess";
      sil.hidden = false;
      screen.classList.add("is-guess");
      screen.classList.remove("is-reveal");
      renderer ??= new EpicycleRenderer(silCanvas, { period: TRACE_MS / 1000, showCircles: true, loop: false, fillWhenComplete: true, padding: 0.06 });
      renderer.setTerms([], 0);
      if (art) loadPuzzle(dataDir, art).then((p) => {
        if (round !== mine || !p) return;
        mine.terms = p.terms;
        const id = String(p.answer);
        mine.answer = options.indexOf(id);
        mine.stage = -1; // que el bucle pinte el tramo que toca
      });
      if (!raf) raf = requestAnimationFrame(frame);
      tip("btTipGuess");
    }

    let raf = 0;
    function frame() {
      raf = 0;
      if (!round || snap?.phase !== "guess") return;
      const elapsed = performance.now() - round.t0;
      const stage = Math.min(CIRCLES.length - 1, Math.floor(elapsed / STAGE_MS));
      if (round.terms && (stage !== round.stage || round.terms.length !== round.drawn)) {
        const restart = stage !== round.stage;
        round.stage = stage;
        round.drawn = round.terms.length;
        if (!restart) {
          renderer.setTerms(round.terms, CIRCLES[stage]); // llegan los que faltaban
          renderer.play();
          raf = requestAnimationFrame(frame);
          return;
        }
        renderer.setTerms(round.terms, CIRCLES[stage]);
        renderer.play();
        replayAnimation(pad.querySelector(".bt-power"), "is-bump");
      }
      if (round.picked === -1) {
        const p = guessPower(elapsed) / GUESS_MAX;
        powerFill.style.setProperty("--p", p.toFixed(3));
        powerText.textContent = `${t("btPower", { n: Math.round(p * 100) })} · ${t("btCircles", { n: circlesAt(elapsed) })}`;
        pad.dataset.power = p > 0.7 ? "high" : p > 0.45 ? "mid" : "low";
      }
      raf = requestAnimationFrame(frame);
    }

    function answer(i) {
      if (!round || round.picked !== -1 || session.auto || ended || snap?.phase !== "guess" || !round.options[i]) return;
      const ms = Math.round(performance.now() - round.t0);
      round.picked = i;
      session.input({ type: "answer", choice: i, ms });
      answerBtns.forEach((b, k) => {
        b.disabled = true;
        b.classList.toggle("is-picked", k === i);
      });
      quizTitle.textContent = t("btAnswered");
      buzz(10);
    }

    /** Lo que ha contestado cada uno (lo dice el motor). */
    function onAnswer(e) {
      if (e.side === me) {
        if (round) round.result = e.correct;
        const b = round && round.picked >= 0 ? answerBtns[round.picked] : null;
        b?.classList.add(e.correct ? "is-right" : "is-wrong");
        if (b) replayAnimation(b, "is-judged");
        quizTitle.textContent = e.correct ? t("btRight") : t("btWrong");
        if (e.correct) {
          stats.right += 1;
          stats.fastest = Math.min(stats.fastest, e.ms);
        } else {
          replayAnimation(screen, "is-buzz");
          buzz(60);
        }
      } else {
        const mark = hudEls[foe].mark;
        mark.hidden = false;
        mark.textContent = e.correct ? "✓" : "✗";
        mark.dataset.result = e.correct ? "right" : "wrong";
        replayAnimation(mark, "is-on");
        say(e.correct ? t("btFoeRightSay", { name: players[foe]?.name ?? "" }) : t("btFoeWrongSay", { name: players[foe]?.name ?? "" }));
      }
    }

    function revealRound(e) {
      cancelAnimationFrame(raf);
      raf = 0;
      const r = round && round.n === e.round ? round : null;
      // El dibujo entero y, encima, quién era.
      loadPuzzle(dataDir, e.art).then((p) => {
        if (!p || (round && round.n !== e.round)) return;
        renderer?.setTerms(p.terms, CIRCLES.at(-1));
        renderer?.complete();
      });
      silArt.src = `${dataDir}/all/art/${e.art}.webp`;
      silArt.hidden = false;
      silName.textContent = t("btItWas", { name: pokeName(e.id) });
      sil.dataset.state = "reveal";
      replayAnimation(sil, "is-revealed");
      screen.classList.add("is-reveal");
      answerBtns.forEach((b, i) => {
        b.disabled = true;
        b.classList.toggle("is-answer", i === e.answer);
      });
      const mineAns = e.answered?.[me];
      if (!mineAns && !session.auto) {
        quizTitle.textContent = t("btTooLate");
      }
      powerText.textContent = "";
      if (r) r.answer = e.answer;
      hudEls[foe].mark.hidden = true;
    }

    function endRound() {
      cancelAnimationFrame(raf);
      raf = 0;
      round = null;
      sil.hidden = true;
      renderer?.pause();
      screen.classList.remove("is-guess", "is-reveal");
      hudEls[foe].mark.hidden = true;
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
              const b = h("button", { type: "button", class: "bt-pick", style: typeVar(f.types[0]) },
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
              h("span", { class: "bt-countdown", style: `--dur: ${snap.left * TICK_MS}ms` }),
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

    // ---- Estados de espera, abandono y final ---------------------------------------------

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
      endRound();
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
            const down = (snap.sides?.[side]?.team?.[i]?.[0] ?? 1) <= 0;
            return h("img", { src: `${dataDir}/${f.art}`, alt: nameOf(side, i), class: down ? "is-down" : "" });
          })),
        );
      const best = Math.max(stats.best, snap.sides?.[me]?.best ?? 0);
      const right = Math.max(stats.right, snap.sides?.[me]?.right ?? 0);
      overlay.replaceChildren(
        h("div", { class: `bt-end bt-end--${result}` },
          h("p", { class: "bt-end-title", text: title }),
          h("p", { class: "bt-end-why", text: why }),
          h("div", { class: "bt-end-vs" }, trainer(me), h("span", { class: "bt-end-x", text: "VS" }), trainer(foe)),
          h("dl", { class: "bt-end-stats" },
            h("div", {}, h("dt", { text: t("btStatsRight") }), h("dd", { class: "digits", text: String(right) })),
            h("div", {}, h("dt", { text: t("btStatsFastest") }), h("dd", { class: "digits", text: Number.isFinite(stats.fastest) ? `${(stats.fastest / 1000).toFixed(1).replace(".", lang === "es" ? "," : ".")}s` : "—" })),
            h("div", {}, h("dt", { text: t("btStatsCombo") }), h("dd", { class: "digits", text: `×${best}` })),
            h("div", {}, h("dt", { text: t("btStatsDamage") }), h("dd", { class: "digits", text: String(stats.dealt) })),
          ),
          h("div", { class: "bt-end-actions" }, ...buttons),
        ),
      );
      overlay.hidden = false;
      setTimeout(() => buttons[0]?.focus({ preventScroll: true }), 50);
      if (result === "win") burstConfetti(overlay.firstElementChild ?? overlay, { container: dialog, count: 110 });
      onEnd?.({ winner, reason, mySide: me });
    }

    // ---- Efectos de cada evento -----------------------------------------------------------

    function floatText(side, text, cls) {
      const el = h("span", { class: `bt-float ${cls}`, text });
      el.style.setProperty("--x", `${(Math.random() - 0.5) * 56}px`);
      el.style.setProperty("--r", `${(Math.random() - 0.5) * 16}deg`);
      el.classList.add(side === me ? "at-me" : "at-foe");
      floats.append(el);
      el.addEventListener("animationend", () => el.remove(), { once: true });
      setTimeout(() => el.remove(), 2200);
    }

    function say(text) {
      ticker.textContent = text;
      replayAnimation(ticker, "is-new");
    }

    function showBanner(text, type, big = false, extra = "") {
      banner.textContent = text;
      banner.className = `bt-banner${big ? " is-big" : ""}${extra ? ` ${extra}` : ""}`;
      if (type) banner.setAttribute("style", typeVar(type));
      else banner.removeAttribute("style");
      replayAnimation(banner, "is-on");
    }

    function blast(defSide, type, big) {
      fx.setAttribute("style", typeVar(type));
      fx.className = `bt-fx at-${defSide === me ? "me" : "foe"}${big ? " is-big" : ""}`;
      replayAnimation(fx, "is-burst");
    }

    const effText = (eff) => ({ super: t("btSuper"), weak: t("btWeak"), immune: t("btImmune") })[effectivenessLabel(eff)];

    function onEvent(e) {
      const atkSide = e.side;
      const defSide = 1 - (e.side ?? 0);
      switch (e.type) {
        case "ready": {
          endRound();
          if (e.next) loadPuzzle(dataDir, e.next); // que esté listo cuando salga
          showBanner(t("btRound", { n: e.round }), null, false, "is-round");
          break;
        }
        case "guess": {
          startRound(e.round, e.art, e.options, 0);
          showBanner(t("btWho"), null, true, "is-clash");
          buzz(25);
          break;
        }
        case "answer": {
          onAnswer(e);
          break;
        }
        case "hit": {
          const f = activeFighter(atkSide);
          const m = f.charged[e.move];
          replayAnimation(spots[atkSide], "is-lunging");
          replayAnimation(spots[defSide], e.super || e.dmg > 40 ? "is-hit-big" : "is-hit");
          blast(defSide, m.type, e.super);
          floatText(defSide, String(e.dmg), `bt-float--dmg${e.super ? " bt-float--huge" : e.first ? " bt-float--big" : ""}${e.crit ? " is-crit" : ""}`);
          if (e.counter) floatText(defSide, t("btCounter"), "bt-float--eff is-super");
          else if (e.first) floatText(atkSide, t("btFirst"), "bt-float--first");
          if (e.crit) floatText(defSide, t("btCritShort"), "bt-float--crit");
          const label = effectivenessLabel(e.eff);
          if (label !== "normal") floatText(defSide, label === "super" ? t("btSuperShort") : effText(e.eff), `bt-float--eff is-${label}`);
          if (e.super) {
            showBanner(moveName(m.key, lang).toUpperCase(), m.type, true, "is-clash");
            replayAnimation(arena, "is-shaking-big");
            replayAnimation(arena, "is-flash");
            if (atkSide === me) stats.supers += 1;
            buzz([40, 30, 90]);
          } else {
            replayAnimation(arena, e.crit ? "is-shaking-big" : "is-shaking");
            buzz(atkSide === me ? [15, 30, 25] : 40);
          }
          const extra = effText(e.eff);
          say(`${t("btUses", { name: activeName(atkSide), move: moveName(m.key, lang) })}${extra ? ` ${extra}` : ""}`);
          if (atkSide === me) stats.dealt += e.dmg;
          break;
        }
        case "comboBreak": {
          if (e.combo >= 3) floatText(e.side, t("btComboBreak"), "bt-float--break");
          break;
        }
        case "reveal": {
          revealRound(e);
          break;
        }
        case "superReady": {
          if (atkSide === me) {
            replayAnimation(superBtn, "is-charged");
            say(t("btSuperReady"));
          }
          break;
        }
        case "superArmed": {
          if (atkSide === foe) say(t("btSuperFoe", { name: activeName(foe) }));
          else say(t("btSuperArmed"));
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
      if (on && overlayKind === "pick") hideOverlay();
      say(on ? t("btAutoOn") : t("btAutoOff"));
      render();
    });

    const askForfeit = () => {
      if (ended) return finish("exit");
      if (window.confirm(t("btForfeitConfirm"))) session.forfeit();
    };
    flagBtn.addEventListener("click", askForfeit);

    const onKey = (e) => {
      if (e.target instanceof HTMLInputElement || e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
      const key = e.key.toLowerCase();
      const byNumber = ["1", "2", "3", "4"].indexOf(key);
      const byLetter = ["a", "b", "c", "d"].indexOf(key);
      if (byNumber >= 0 || byLetter >= 0) {
        e.preventDefault();
        answer(byNumber >= 0 ? byNumber : byLetter);
      } else if (key === "s") superBtn.click();
      else if (key === "q" || key === "w") benchBtns[key === "q" ? 0 : 1].click();
    };
    const onCancel = (e) => {
      e.preventDefault(); // Esc no cierra el combate a lo loco
      askForfeit();
    };
    document.addEventListener("keydown", onKey);
    dialog.addEventListener("cancel", onCancel);

    function finish(action) {
      cancelAnimationFrame(raf);
      renderer?.destroy();
      renderer = null;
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
        // Primero los eventos (empiezan la ronda con su reloj), luego el estado.
        for (const e of u.events) onEvent(e);
        render();
        if (snap.phase === "over" && !ended) setTimeout(showEnd, 1100);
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
