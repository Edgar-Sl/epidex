/**
 * Pantalla del "Duelo de epiciclos": arriba, los dos entrenadores con su vida;
 * en el centro, el Pokémon dibujado con epiciclos, que gana círculos en cada
 * paso; abajo, el buscador para decir quién es (un intento por paso) o pasar.
 * Si nadie lo saca con el último dibujo, salen cuatro opciones.
 *
 * No sabe de dónde viene el combate: pinta lo que manda la sesión
 * (app/battle-session.js) y le pasa lo que decide el jugador. Mide el tiempo
 * de cada respuesta con su propio reloj desde que sale el paso (así la red no
 * le quita a nadie el desempate por rapidez).
 *
 * Teclado: Enter para responder · 1-4 (o A-D) en las opciones.
 */

import { AnswerIndex } from "../core/answer-index.js";
import { aiInputs } from "../core/battle-ai.js";
import { CIRCLES, DAMAGE, HP, OPTION_DAMAGE, TICK_MS, circlesOf, stateFromSnap } from "../core/battle.js";
import { EpicycleRenderer } from "../render/epicycles.js";
import { avatarEl } from "./account-view.js";
import { Autocomplete } from "./autocomplete.js";
import { burstConfetti } from "./confetti.js";
import { h, replayAnimation } from "./dom.js";

/** Primeros combates: consejos (se guardan cuántos llevas). */
const TIPS_KEY = "epidex:bt-tips5";
const TIP_BATTLES = 3;
const LETTERS = ["A", "B", "C", "D"];
/** Lo que tarda en trazarse el dibujo de cada paso (luego se queda quieto). */
const TRACE_MS = 1600;

const buzz = (ms) => {
  try {
    navigator.vibrate?.(ms);
  } catch {
    // sin vibración
  }
};

/** Dibujos (data/all/puzzles/<art>.json), con caché. */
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

let answerIndex = null;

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
   * @param {Map<string, string>} o.names   id -> nombre
   * @param {{id: string, name: string, aliases: string[]}[]} o.answers  para el buscador
   * @param {any[]} [o.pool]                Pokémon del Duelo (para el Auto del invitado)
   * @param {{name: string, avatar?: string | null}[]} o.players
   * @param {boolean} [o.rematch]           ¿Ofrecer revancha al acabar?
   * @param {(result: {winner: number | null, reason: string, mySide: number}) => void} [o.onEnd]
   */
  function play({ session, names, answers, pool = [], players, rematch = false, onEnd }) {
    const me = session.mySide;
    const foe = 1 - me;
    const pokeName = (id) => names.get(id) ?? `#${id}`;
    const who = (side) => (side === me ? t("btYou") : players[side]?.name ?? "");
    /** @type {any} */
    let snap = null;
    let ended = false;
    let resolveDone;
    const done = new Promise((resolve) => (resolveDone = resolve));
    const stats = { right: 0, best: -1, dealt: 0, rounds: 0 };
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

    /**
     * El paso en marcha: cuándo empezó (en mi reloj), su dibujo y lo que he dicho.
     * @type {null | {n: number, stage: number, t0: number, art: string, terms: any[] | null, mine: null | {id: string | null, choice?: number}, wrong: Set<string>}}
     */
    let round = null;

    if ("autoPolicy" in session) {
      session.autoPolicy = (s) => aiInputs(stateFromSnap(s, "", pool), me, "normal");
    }

    // ---- Estructura ---------------------------------------------------------------

    const card = (side) => {
      const el = h("div", { class: `bt-card bt-card--${side === me ? "me" : "foe"}` });
      el.fill = h("span", { class: "bt-hp-fill" });
      el.trail = h("span", { class: "bt-hp-trail" });
      el.nums = h("span", { class: "bt-card-hp digits" });
      el.say = h("span", { class: "bt-card-say", "aria-live": "polite" });
      el.append(
        avatarEl(players[side]?.avatar, dataDir, "sm"),
        h("span", { class: "bt-card-text" },
          h("span", { class: "bt-card-name", text: who(side) }),
          h("span", { class: "bt-hp", role: "presentation" }, el.trail, el.fill)),
        el.nums,
        el.say,
      );
      return el;
    };
    const cards = [card(0), card(1)];

    const floats = h("div", { class: "bt-floats", "aria-hidden": "true" });
    const banner = h("div", { class: "bt-banner", "aria-hidden": "true" });
    const overlay = h("div", { class: "bt-overlay", hidden: true });

    // El dibujo, en el centro de la pantalla.
    const silCanvas = h("canvas", { class: "bt-sil-canvas", "aria-hidden": "true" });
    const silArt = h("img", { class: "bt-sil-art", alt: "", draggable: "false", hidden: true });
    const silName = h("p", { class: "bt-sil-name" });
    const sil = h("div", { class: "bt-sil", hidden: true }, h("div", { class: "bt-sil-box" }, silCanvas, silArt), silName);
    let renderer = null;

    const arena = h("div", { class: "bt-arena" }, h("div", { class: "bt-field", "aria-hidden": "true" }), sil, floats, banner, overlay);

    const timer = h("span", { class: "bt-timer digits", title: t("btTime") });
    const autoBtn = h("button", { type: "button", class: "bt-chip bt-auto", "aria-pressed": "false", title: t("btAutoTitle") }, h("span", { class: "bt-auto-dot" }), t("btAuto"));
    const flagBtn = h("button", { type: "button", class: "bt-chip bt-flag", title: t("btForfeit"), "aria-label": t("btForfeit") }, "🏳");
    const top = h("div", { class: "bt-top" },
      h("div", { class: "bt-cards" }, cards[me], h("span", { class: "bt-vs", text: "VS" }), cards[foe]),
      h("div", { class: "bt-top-actions" }, timer, autoBtn, flagBtn));

    // Rótulo de la pantalla: ronda, círculos y los pasos (el que toca, encendido).
    const roundEl = h("span", { class: "bt-round digits" });
    const circlesEl = h("span", { class: "bt-circles digits" });
    const pips = [...CIRCLES.map((n) => h("i", { title: t("btCircles", { n }) })), h("i", { class: "is-options", title: t("btOptionsPip") })];
    const bezel = h("div", { class: "bt-bezel" },
      h("p", { class: "bt-bezel-label" },
        h("span", { class: "bt-bezel-led", "aria-hidden": "true" }),
        roundEl,
        circlesEl,
        h("span", { class: "bt-pips", "aria-hidden": "true" }, ...pips)),
      arena);

    const ticker = h("p", { class: "bt-ticker", "aria-live": "polite" });

    // Abajo: el buscador (un intento por paso) o las cuatro opciones.
    const padTitle = h("p", { class: "bt-pad-title" });
    const padHint = h("span", { class: "bt-pad-hint" });
    const input = /** @type {HTMLInputElement} */ (h("input", { class: "guess-input bt-guess-input", type: "text", enterkeyhint: "go", autocapitalize: "off", placeholder: t("btGuessPh"), "aria-label": t("btGuessPh") }));
    const list = /** @type {HTMLUListElement} */ (h("ul", { class: "suggestions" }));
    answerIndex ??= new AnswerIndex(answers);
    const ac = new Autocomplete({ input, list, index: answerIndex });
    const sendBtn = h("button", { type: "submit", class: "big-btn bt-send", text: t("btSend") });
    const passBtn = h("button", { type: "button", class: "big-btn big-btn--quiet bt-pass", text: t("btPass") });
    const form = h("form", { class: "bt-guess", autocomplete: "off" },
      h("div", { class: "combo" }, list, input),
      h("div", { class: "bt-guess-actions" }, passBtn, sendBtn));
    const optionBtns = LETTERS.map((letter, i) => {
      const b = h("button", { type: "button", class: "bt-answer", "data-key": letter, disabled: true });
      b.nameEl = h("span", { class: "bt-answer-name" });
      b.append(h("span", { class: "bt-answer-key", "aria-hidden": "true", text: letter }), b.nameEl);
      b.addEventListener("click", () => choose(i));
      return b;
    });
    const optionsEl = h("div", { class: "bt-answers", role: "group" }, ...optionBtns);
    const pad = h("div", { class: "bt-pad", "data-mode": "idle" }, h("div", { class: "bt-pad-head" }, padTitle, padHint), form, optionsEl);

    const screen = h("div", { class: "bt-screen" }, top, bezel, ticker, pad);
    root.replaceChildren(screen);

    // ---- Pintar el estado -----------------------------------------------------------

    function render() {
      if (!snap) return;
      for (const side of [0, 1]) {
        const s = snap.sides[side];
        const ratio = Math.max(0, s.hp / HP);
        const el = cards[side];
        el.fill.style.width = `${ratio * 100}%`;
        el.trail.style.width = `${ratio * 100}%`;
        el.dataset.hp = ratio > 0.5 ? "high" : ratio > 0.2 ? "mid" : "low";
        el.nums.textContent = String(s.hp);
      }
      const r = snap.round;
      const playing = snap.phase === "stage" || snap.phase === "options";
      roundEl.textContent = t("btRound", { n: r.n });
      const stage = r.stage;
      circlesEl.textContent = stage < 0 ? "" : stage >= CIRCLES.length ? t("btOptionsPip") : t("btCircles", { n: CIRCLES[stage] });
      pips.forEach((p, i) => {
        p.classList.toggle("is-on", i === stage);
        p.classList.toggle("is-done", stage >= 0 && i < stage);
      });
      const secs = Math.ceil((snap.left * TICK_MS) / 1000);
      timer.textContent = playing ? `${secs}s` : "··";
      timer.classList.toggle("is-low", playing && secs <= 5);
      screen.classList.toggle("is-guess", playing);

      // ¿Ha respondido el rival? (solo eso: qué ha dicho se ve al acabar el paso)
      if (playing) {
        const replied = r.replied?.[foe];
        setSay(foe, replied ? t("btFoeReplied") : t("btThinking"), replied ? "ready" : "thinking");
      }

      // Online, el invitado recibe los círculos del paso poco a poco (sin saber qué dibujo es).
      if (round && r.terms && r.n === round.n && r.stage === round.stage && r.terms.length > (round.terms?.length ?? 0)) {
        round.terms = r.terms;
        drawStage();
      }
      renderPad();
    }

    function setSay(side, text, kind = "") {
      const el = cards[side].say;
      if (el.textContent === text && el.dataset.kind === kind) return;
      el.textContent = text;
      el.dataset.kind = kind;
      if (text) replayAnimation(el, "is-new");
    }

    function renderPad() {
      const live = !ended && countdown <= 0 && !session.auto;
      const phase = countdown > 0 ? "ready" : snap?.phase;
      let mode = "idle";
      if (phase === "stage" && round) mode = round.mine ? "wait" : "type";
      else if (phase === "options" && round) mode = round.mine ? "wait-options" : "options";
      else if (phase === "result" || phase === "reveal") mode = snap.round.options?.length ? "result-options" : "result";
      if (session.auto && (mode === "type" || mode === "options")) mode = "auto";
      pad.dataset.mode = mode;

      const typing = mode === "type" && live;
      input.disabled = !typing;
      sendBtn.disabled = !typing;
      passBtn.disabled = !typing && !(mode === "options" && live);
      const choosing = mode === "options" && live;
      optionBtns.forEach((b) => (b.disabled = !choosing));

      if (mode === "type") {
        const stage = snap.round.stage;
        padTitle.textContent = t("btWho");
        padHint.textContent = t("btStageHint", { n: DAMAGE[stage] });
      } else if (mode === "options") {
        padTitle.textContent = t("btPickOne");
        padHint.textContent = t("btStageHint", { n: OPTION_DAMAGE });
      } else if (mode === "wait" || mode === "wait-options") {
        const mine = round.mine;
        padTitle.textContent = mine.id ? t("btYouSaid", { name: pokeName(mine.id) }) : t("btYouPassed");
        padHint.textContent = snap.round.replied?.[foe] ? "" : t("btWaitFoe", { name: players[foe]?.name ?? "" });
      } else if (mode === "result" || mode === "result-options") {
        const mine = round?.mine;
        padTitle.textContent = !mine ? "" : mine.id ? t("btYouSaid", { name: pokeName(mine.id) }) : mine.choice >= 0 ? "" : t("btYouPassed");
        padHint.textContent = "";
      } else if (mode === "auto") {
        padTitle.textContent = t("btAutoOn");
        padHint.textContent = "";
      } else if (mode === "idle") {
        padTitle.textContent = t("btGetReady");
        padHint.textContent = "";
      }
    }

    // ---- El dibujo ----------------------------------------------------------------------

    function ensureRenderer() {
      renderer ??= new EpicycleRenderer(silCanvas, { period: TRACE_MS / 1000, showCircles: true, loop: false, fillWhenComplete: true, padding: 0.06 });
    }

    function drawStage() {
      if (!round?.terms) return;
      ensureRenderer();
      renderer.setTerms(round.terms, circlesOf(round.stage));
      renderer.play();
    }

    /** Empieza un paso (o las opciones): sale el dibujo con sus círculos. */
    function startStage(n, stage, art, atTicks = 0, options = []) {
      const same = round && round.n === n;
      const prev = same ? round : null;
      round = {
        n,
        stage,
        t0: performance.now() - Math.max(0, atTicks) * TICK_MS,
        art: art || prev?.art || "",
        terms: prev?.terms ?? null,
        mine: null,
        wrong: prev?.wrong ?? new Set(),
      };
      const mine = round;
      silArt.hidden = true;
      silName.textContent = "";
      sil.dataset.state = "guess";
      sil.hidden = false;
      screen.classList.remove("is-reveal");
      setSay(me, "");
      setSay(foe, "");
      if (stage >= CIRCLES.length) {
        optionBtns.forEach((b, i) => {
          b.className = "bt-answer";
          b.nameEl.textContent = options[i] ? pokeName(options[i]) : "";
          b.hidden = !options[i];
        });
      } else {
        ac.setExclude(round.wrong);
        ac.clear();
      }
      if (mine.art) {
        loadPuzzle(dataDir, mine.art).then((p) => {
          if (round !== mine || !p) return;
          mine.terms = p.terms;
          drawStage();
        });
      } else drawStage();
      // Escribir sin tener que tocar el campo (en pantallas con teclado físico).
      if (stage < CIRCLES.length && !session.auto && matchMedia("(hover: hover) and (pointer: fine)").matches) {
        setTimeout(() => !input.disabled && input.focus({ preventScroll: true }), 60);
      }
      tip(stage === 0 ? "btTipGuess" : stage >= CIRCLES.length ? "btTipOptions" : "btTipMore");
    }

    function guess(e) {
      e?.preventDefault();
      if (!round || round.mine || session.auto || ended || snap?.phase !== "stage") return;
      const answer = ac.value();
      if (!answer) {
        replayAnimation(form, "is-buzz");
        say(t(input.value.trim() ? "btPickFromList" : "btTypeName"));
        input.focus();
        return;
      }
      round.mine = { id: answer.id };
      session.input({ type: "guess", id: answer.id, ms: Math.round(performance.now() - round.t0) });
      ac.clear();
      input.blur();
      buzz(10);
      renderPad();
    }

    function pass() {
      if (!round || round.mine || session.auto || ended || (snap?.phase !== "stage" && snap?.phase !== "options")) return;
      round.mine = { id: null };
      session.input({ type: "pass" });
      input.blur();
      renderPad();
    }

    function choose(i) {
      if (!round || round.mine || session.auto || ended || snap?.phase !== "options" || optionBtns[i].hidden) return;
      round.mine = { id: null, choice: i };
      session.input({ type: "choice", choice: i, ms: Math.round(performance.now() - round.t0) });
      optionBtns.forEach((b, k) => b.classList.toggle("is-picked", k === i));
      buzz(10);
      renderPad();
    }

    form.addEventListener("submit", guess);
    passBtn.addEventListener("click", pass);

    // ---- Lo que pasa en cada paso ------------------------------------------------------

    function onResult(e) {
      const right = e.replies.map((a) => a.correct);
      for (const side of [0, 1]) {
        const a = e.replies[side];
        const text = a.pass ? t("btPassed") : a.id ? `${a.correct ? "✓" : "✗"} ${pokeName(a.id)}` : t("btPassed");
        setSay(side, text, a.correct ? "right" : a.pass ? "pass" : "wrong");
        if (!a.correct && a.id && round) round.wrong.add(a.id);
      }
      if (e.options) {
        const mine = e.replies[me];
        optionBtns.forEach((b) => {
          const id = b.nameEl.textContent;
          b.classList.toggle("is-wrong", Boolean(mine.id && !mine.correct && pokeName(mine.id) === id));
          b.classList.toggle("is-right", Boolean(mine.correct && pokeName(mine.id) === id));
        });
      }
      for (const hit of e.hits) {
        const target = 1 - hit.side;
        floatText(target, `-${hit.dmg}`, `bt-float--dmg${hit.dmg >= 30 ? " bt-float--big" : ""}`);
        if (hit.fast) floatText(hit.side, t("btFaster"), "bt-float--first");
        replayAnimation(cards[target], "is-hit");
        if (hit.side === me) {
          stats.dealt += hit.dmg;
          stats.right += 1;
          if (!e.options && (stats.best < 0 || e.stage < stats.best)) stats.best = e.stage;
        }
      }
      const iWin = right[me];
      const theyWin = right[foe];
      if (iWin && theyWin) {
        showBanner(t("btBothRight"), "is-tie");
        say(t("btBothRightSay"));
        buzz([15, 30, 25]);
      } else if (iWin) {
        showBanner(e.options ? t("btRight") : t("btRightCircles", { n: circlesOf(e.stage) }), "is-good");
        say(t("btYouHit", { n: e.hits.find((x) => x.side === me)?.dmg ?? 0 }));
        buzz([15, 30, 25]);
      } else if (theyWin) {
        showBanner(t("btFoeGotIt", { name: players[foe]?.name ?? "" }), "is-bad");
        say(t("btFoeHit", { name: players[foe]?.name ?? "", n: e.hits.find((x) => x.side === foe)?.dmg ?? 0 }));
        replayAnimation(screen, "is-buzz");
        buzz(60);
      } else if (e.options) {
        showBanner(t("btNobody"), "is-tie");
        say(t("btNobodySay"));
      } else {
        const last = e.stage >= CIRCLES.length - 1;
        showBanner(last ? t("btToOptions") : t("btMoreCircles", { n: circlesOf(e.stage + 1) }), "is-round");
        say(last ? t("btToOptionsSay") : t("btMoreSay"));
      }
    }

    function revealRound(e) {
      stats.rounds = e.round;
      loadPuzzle(dataDir, e.art).then((p) => {
        if (!p || (round && round.n !== e.round)) return;
        ensureRenderer();
        renderer.setTerms(p.terms, CIRCLES.at(-1));
        renderer.complete();
      });
      // La imagen se enseña cuando la nueva ya está cargada: al cambiar el src, el
      // navegador sigue pintando la anterior hasta tener la nueva (se veía un segundo
      // el Pokémon de la ronda pasada).
      const artUrl = `${dataDir}/all/art/${e.art}.webp`;
      silArt.hidden = true;
      silArt.removeAttribute("src");
      silArt.src = artUrl;
      silArt.decode().then(
        () => {
          if (silArt.getAttribute("src") !== artUrl || (round && round.n !== e.round)) return;
          silArt.hidden = false;
          replayAnimation(silArt, "is-in");
        },
        () => {},
      );
      silName.textContent = t("btItWas", { name: pokeName(e.id) });
      sil.dataset.state = "reveal";
      sil.hidden = false;
      replayAnimation(sil, "is-revealed");
      screen.classList.add("is-reveal");
      if (e.answer >= 0) optionBtns[e.answer]?.classList.add("is-answer");
    }

    function endRound() {
      round = null;
      sil.hidden = true;
      renderer?.pause();
      screen.classList.remove("is-guess", "is-reveal");
      setSay(0, "");
      setSay(1, "");
    }

    // ---- Estados de espera, abandono y final ---------------------------------------------

    let overlayKind = "";

    function hideOverlay() {
      overlayKind = "";
      overlay.hidden = true;
      overlay.replaceChildren();
    }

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
        reason === "rounds" ? t("btReasonRounds")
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
          h("span", { text: who(side) }),
          h("span", { class: "bt-end-hp digits", text: `${snap.sides[side].hp} ${t("btHp")}` }),
        );
      const mine = snap.sides[me];
      const best = mine.best >= 0 ? mine.best : stats.best;
      const rounds = Math.max(stats.rounds, (snap.round?.n ?? 1) - (snap.phase === "over" ? 0 : 1));
      overlay.replaceChildren(
        h("div", { class: `bt-end bt-end--${result}` },
          h("p", { class: "bt-end-title", text: title }),
          h("p", { class: "bt-end-why", text: why }),
          h("div", { class: "bt-end-vs" }, trainer(me), h("span", { class: "bt-end-x", text: "VS" }), trainer(foe)),
          h("dl", { class: "bt-end-stats" },
            h("div", {}, h("dt", { text: t("btStatsRight") }), h("dd", { class: "digits", text: String(Math.max(stats.right, mine.right)) })),
            h("div", {}, h("dt", { text: t("btStatsBest") }), h("dd", { class: "digits", text: best >= 0 ? String(CIRCLES[best]) : "—" })),
            h("div", {}, h("dt", { text: t("btStatsDamage") }), h("dd", { class: "digits", text: String(Math.max(stats.dealt, mine.dealt)) })),
            h("div", {}, h("dt", { text: t("btStatsRounds") }), h("dd", { class: "digits", text: String(rounds) })),
          ),
          h("div", { class: "bt-end-actions" }, ...buttons),
        ),
      );
      overlay.hidden = false;
      setTimeout(() => buttons[0]?.focus({ preventScroll: true }), 50);
      if (result === "win") burstConfetti(overlay.firstElementChild ?? overlay, { container: dialog, count: 110 });
      onEnd?.({ winner, reason, mySide: me });
    }

    // ---- Efectos ---------------------------------------------------------------------------

    function floatText(side, text, cls) {
      const el = h("span", { class: `bt-float ${cls}`, text });
      el.style.setProperty("--x", `${(Math.random() - 0.5) * 40}px`);
      el.classList.add(side === me ? "at-me" : "at-foe");
      floats.append(el);
      el.addEventListener("animationend", () => el.remove(), { once: true });
      setTimeout(() => el.remove(), 2200);
    }

    function say(text) {
      ticker.textContent = text;
      replayAnimation(ticker, "is-new");
    }

    function showBanner(text, extra = "") {
      banner.textContent = text;
      banner.className = `bt-banner${extra ? ` ${extra}` : ""}`;
      replayAnimation(banner, "is-on");
    }

    function onEvent(e) {
      switch (e.type) {
        case "ready":
          endRound();
          if (e.next) loadPuzzle(dataDir, e.next); // que esté listo cuando salga
          showBanner(t("btRound", { n: e.round }), "is-round");
          break;
        case "stage":
          startStage(e.round, e.stage, e.art, 0);
          if (e.stage === 0) showBanner(t("btWho"), "is-clash");
          buzz(20);
          break;
        case "options":
          startStage(e.round, CIRCLES.length, "", 0, e.options);
          showBanner(t("btPickOne"), "is-clash");
          buzz(20);
          break;
        case "replied":
          if (e.side === foe) say(t("btFoeRepliedSay", { name: players[foe]?.name ?? "" }));
          break;
        case "result":
          onResult(e);
          break;
        case "reveal":
          revealRound(e);
          break;
        default:
      }
    }

    // ---- Entrada del jugador ------------------------------------------------------------

    autoBtn.addEventListener("click", () => {
      const on = autoBtn.getAttribute("aria-pressed") !== "true";
      autoBtn.setAttribute("aria-pressed", String(on));
      session.setAuto(on);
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
      if (pad.dataset.mode !== "options") return;
      const key = e.key.toLowerCase();
      const i = Math.max(["1", "2", "3", "4"].indexOf(key), ["a", "b", "c", "d"].indexOf(key));
      if (i >= 0) {
        e.preventDefault();
        choose(i);
      }
    };
    const onCancel = (e) => {
      e.preventDefault(); // Esc no cierra el combate a lo loco
      askForfeit();
    };
    document.addEventListener("keydown", onKey);
    dialog.addEventListener("cancel", onCancel);

    function finish(action) {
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
        const first = !snap;
        snap = u.snap;
        if (u.events.length && countdown > 0) countdown = 0; // empezó (otro navegador)
        for (const e of u.events) onEvent(e);
        // Entrando a mitad (o tras perder turnos por la red): el paso que toca.
        const r = snap.round;
        const playing = snap.phase === "stage" || snap.phase === "options";
        if (playing && (!round || round.n !== r.n || round.stage !== r.stage)) {
          startStage(r.n, r.stage, r.art, r.at, r.options);
        }
        if (first && overlayKind === "status") hideOverlay();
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
        showBanner(n <= 1 ? t("btFight") : String(n - 1), "is-clash");
        countdown -= 1;
        if (countdown > 0) setTimeout(stepDown, 1000);
        renderPad();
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
