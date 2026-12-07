/**
 * Sesiones de combate: lo que une el motor (core/battle.js) con quien juega.
 *
 *   LocalSession  contra la máquina (entrenamiento o el equipo de un amigo).
 *   HostSession   online, el anfitrión: ejecuta el motor, recibe los inputs del
 *                 rival por el canal del combate y le manda cada turno.
 *   GuestSession  online, el invitado: manda sus inputs y pinta lo que llega.
 *
 * Todas avisan igual a la interfaz (onUpdate):
 *   {kind: "status", status: "connecting" | "waiting"}
 *   {kind: "start", in: ms}                       cuenta atrás antes del primer turno
 *   {kind: "tick", snap, events}                  cada turno (snapshot() del motor)
 *   {kind: "aborted", reason: "no-show" | "network"}  el combate no llega a empezar
 * y reciben las decisiones del jugador con input({type: "answer", choice, ms}...),
 * siempre de su lado (mySide).
 *
 * Online, el anfitrión no le manda al invitado qué dibujo es (con su id se
 * sabría la respuesta): le manda los términos de Fourier justos para los
 * círculos que tocan en cada momento. El nombre solo viaja al destaparse.
 */

import { aiInputs } from "../core/battle-ai.js";
import { TICK_MS, circlesAt, createBattle, snapshot, step } from "../core/battle.js";
import { SITE } from "./config.js";

/** Términos de Fourier de cada dibujo (data/all/puzzles/<art>.json), con caché. */
const termsCache = new Map();
function loadTerms(art) {
  if (!art || termsCache.has(art)) return;
  termsCache.set(art, null);
  fetch(`${SITE.dataDir}/all/puzzles/${art}.json`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((p) => termsCache.set(art, p.terms))
    .catch(() => termsCache.delete(art)); // que se pueda reintentar
}

/**
 * Lo que se le manda al invitado: sin el id del dibujo (ni el de la siguiente
 * ronda) hasta que se destapa; en su lugar, los términos de los círculos que
 * ya se ven.
 */
function forGuest(state, snap, events) {
  loadTerms(state.round.next?.art);
  const round = { ...snap.round, art: "", next: "" };
  if (snap.phase === "guess") {
    loadTerms(state.round.art);
    const terms = termsCache.get(state.round.art);
    if (terms) round.terms = terms.slice(0, circlesAt(snap.round.at * TICK_MS) + 1);
  }
  const clean = events.map((e) => {
    if (e.type === "guess") return { ...e, art: "" };
    if (e.type === "ready") return { ...e, next: "" };
    return e;
  });
  return { snap: { ...snap, round }, events: clean };
}

const COUNTDOWN_MS = 3200;
/** Online: sin noticias del rival durante esto, se da por ido. */
const PEER_TIMEOUT_MS = 12000;
/** Online: si el rival no aparece en este tiempo, no hay combate. */
const NO_SHOW_MS = 30000;
const VALID = new Set(["answer", "super", "switch", "forfeit"]);

/** Solo lo que el motor entiende, con números donde tocan. */
function cleanInput(raw, side) {
  if (!raw || !VALID.has(raw.type)) return null;
  const input = { side, type: raw.type };
  if (raw.type === "answer") {
    input.choice = Math.max(0, Math.min(3, Number(raw.choice) | 0));
    input.ms = Math.max(0, Math.min(30000, Math.round(Number(raw.ms) || 0)));
  }
  if (raw.type === "switch") input.index = Math.max(0, Math.min(5, Number(raw.index) || 0));
  return input;
}

class Session {
  /** @param {0 | 1} mySide */
  constructor(mySide) {
    this.mySide = mySide;
    this.listeners = new Set();
    this.over = false;
    /** El modo Auto: la máquina juega por ti. */
    this.auto = false;
  }

  onUpdate(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(update) {
    if (update.kind === "tick" && update.snap.phase === "over") this.over = true;
    for (const fn of this.listeners) fn(update);
  }

  setAuto(on) {
    this.auto = Boolean(on);
  }
}

/** Motor que corre en este navegador (contra la máquina o como anfitrión). */
class EngineSession extends Session {
  /**
   * @param {{teams: any[][], seed: number, pool?: any[], mySide?: 0 | 1}} o
   */
  constructor({ teams, seed, pool, mySide = 0 }) {
    super(mySide);
    this.state = createBattle({ teams, seed, pool });
    this.queue = [];
    this.timer = 0;
    this.startedAt = 0;
    this.done = 0; // turnos ya jugados (para recuperar si el navegador frena el temporizador)
    this.paused = false;
    this.pausedFor = 0;
    this.leftReason = null;
  }

  /** Inputs del otro lado en este turno. */
  opponentInputs() {
    return [];
  }

  input(action) {
    const input = cleanInput(action, this.mySide);
    if (input) this.queue.push(input);
  }

  forfeit() {
    this.input({ type: "forfeit" });
    this.runTick();
  }

  begin(delay = COUNTDOWN_MS) {
    this.emit({ kind: "start", in: delay });
    this.emit({ kind: "tick", snap: snapshot(this.state), events: [] });
    setTimeout(() => {
      if (this.stopped) return;
      this.startedAt = performance.now();
      this.timer = window.setInterval(() => this.loop(), TICK_MS / 4);
    }, delay);
  }

  loop() {
    if (this.paused) return;
    const due = Math.floor((performance.now() - this.startedAt - this.pausedFor) / TICK_MS);
    // Si el navegador ha frenado el temporizador (pestaña de fondo), se recupera, sin pasarse.
    for (let n = 0; this.done < due && n < 20 && !this.over; n++) {
      this.done += 1;
      this.runTick();
    }
  }

  runTick() {
    if (this.over) return;
    const mine = this.queue.splice(0);
    const inputs = [...mine];
    if (this.auto && !mine.some((i) => i.type === "forfeit")) inputs.push(...aiInputs(this.state, this.mySide, "hard"));
    inputs.push(...this.opponentInputs());
    const events = step(this.state, inputs);
    const snap = snapshot(this.state);
    if (this.leftReason && snap.phase === "over") snap.reason = this.leftReason;
    this.emit({ kind: "tick", snap, events });
    this.afterTick(snap, events);
    if (snap.phase === "over") this.stop();
  }

  afterTick() {}

  pause(on) {
    if (on && !this.paused) {
      this.paused = true;
      this.pauseStart = performance.now();
    } else if (!on && this.paused) {
      this.paused = false;
      this.pausedFor += performance.now() - this.pauseStart;
    }
  }

  stop() {
    this.stopped = true;
    window.clearInterval(this.timer);
  }
}

/** Contra la máquina. Se para si la pestaña se oculta (no se pierde por despistarse). */
export class LocalSession extends EngineSession {
  /** @param {{teams: any[][], seed: number, pool?: any[], level?: "easy" | "normal" | "hard"}} o */
  constructor({ teams, seed, pool, level = "normal" }) {
    super({ teams, seed, pool, mySide: 0 });
    this.level = level;
    this.onVisibility = () => this.pause(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", this.onVisibility);
  }

  opponentInputs() {
    return aiInputs(this.state, 1, this.level);
  }

  start() {
    this.begin();
  }

  stop() {
    super.stop();
    document.removeEventListener("visibilitychange", this.onVisibility);
  }
}

/** Online, anfitrión (p1, lado 0). */
export class HostSession extends EngineSession {
  /**
   * @param {{teams: any[][], seed: number, pool?: any[], battleId: string, openChannel: typeof import("./battle-api.js").openChannel}} o
   */
  constructor({ teams, seed, pool, battleId, openChannel }) {
    super({ teams, seed, pool, mySide: 0 });
    this.battleId = battleId;
    this.openChannel = openChannel;
    this.remote = [];
    this.lastPeer = 0;
    this.started = false;
  }

  async start() {
    this.emit({ kind: "status", status: "connecting" });
    try {
      this.channel = await this.openChannel(this.battleId, (type, data) => this.onMessage(type, data));
    } catch {
      this.emit({ kind: "aborted", reason: "network" });
      return;
    }
    this.emit({ kind: "status", status: "waiting" });
    this.noShow = setTimeout(() => {
      if (!this.started) {
        this.emit({ kind: "aborted", reason: "no-show" });
        this.stop();
      }
    }, NO_SHOW_MS);
    this.watch = window.setInterval(() => {
      if (this.started && !this.over && performance.now() - this.lastPeer > PEER_TIMEOUT_MS) {
        this.leftReason = "left";
        this.remote.push({ side: 1, type: "forfeit" });
      }
    }, 1000);
  }

  onMessage(type, data) {
    this.lastPeer = performance.now();
    if (type === "hello") {
      // El invitado está: empezamos (o le repetimos la cuenta atrás si se la perdió).
      if (!this.started) {
        this.started = true;
        clearTimeout(this.noShow);
        this.channel?.send("start", { in: COUNTDOWN_MS });
        this.begin(COUNTDOWN_MS);
        // Que vea la arena (sus Pokémon y los míos) durante la cuenta atrás.
        this.channel?.send("tick", forGuest(this.state, snapshot(this.state), []));
      } else {
        this.channel?.send("start", { in: 0 });
      }
    } else if (type === "input") {
      const input = cleanInput(data, 1);
      if (input) this.remote.push(input);
    } else if (type === "bye") {
      this.leftReason = "left";
      this.remote.push({ side: 1, type: "forfeit" });
    }
  }

  opponentInputs() {
    return this.remote.splice(0);
  }

  afterTick(snap, events) {
    this.channel?.send("tick", forGuest(this.state, snap, events));
  }

  stop() {
    super.stop();
    clearTimeout(this.noShow);
    window.clearInterval(this.watch);
    // Se deja el canal abierto un poco para que llegue el último turno.
    const channel = this.channel;
    this.channel = null;
    if (channel) setTimeout(() => channel.close(), 4000);
  }
}

/** Online, invitado (p2, lado 1). */
export class GuestSession extends Session {
  /**
   * @param {{battleId: string, openChannel: typeof import("./battle-api.js").openChannel}} o
   */
  constructor({ battleId, openChannel }) {
    super(1);
    this.battleId = battleId;
    this.openChannel = openChannel;
    this.started = false;
    this.lastPeer = 0;
    this.lastSnap = null;
  }

  async start() {
    this.emit({ kind: "status", status: "connecting" });
    try {
      this.channel = await this.openChannel(this.battleId, (type, data) => this.onMessage(type, data));
    } catch {
      this.emit({ kind: "aborted", reason: "network" });
      return;
    }
    this.emit({ kind: "status", status: "waiting" });
    const since = performance.now();
    this.hello = window.setInterval(() => {
      if (this.started) return;
      if (performance.now() - since > NO_SHOW_MS) {
        this.emit({ kind: "aborted", reason: "no-show" });
        this.stop();
        return;
      }
      this.channel?.send("hello");
    }, 1000);
    this.channel.send("hello");
    this.ping = window.setInterval(() => {
      this.channel?.send("ping");
      if (this.started && !this.over && performance.now() - this.lastPeer > PEER_TIMEOUT_MS) this.peerLeft();
    }, 2000);
    // Auto: la máquina decide con lo que sabemos (el último turno) y se manda como siempre.
    this.autoTimer = window.setInterval(() => this.autoPlay(), TICK_MS);
  }

  onMessage(type, data) {
    this.lastPeer = performance.now();
    if (type === "start" && !this.started) {
      this.started = true;
      this.emit({ kind: "start", in: Math.max(0, Number(data?.in) || 0) });
    } else if (type === "tick" && data?.snap) {
      if (!this.started) {
        this.started = true;
        this.emit({ kind: "start", in: 0 });
      }
      this.lastSnap = data.snap;
      this.emit({ kind: "tick", snap: data.snap, events: Array.isArray(data.events) ? data.events : [] });
      if (data.snap.phase === "over") this.stop();
    }
  }

  /** El anfitrión ya no contesta: ganas tú. */
  peerLeft() {
    const snap = { ...(this.lastSnap ?? {}), phase: "over", winner: this.mySide, reason: "left" };
    this.emit({ kind: "tick", snap, events: [{ type: "end", winner: this.mySide, reason: "left" }] });
    this.stop();
  }

  /** @type {((snap: any) => any[]) | null} Lo pone la interfaz: decide con la máquina sobre el snapshot. */
  autoPolicy = null;

  autoPlay() {
    if (!this.auto || !this.lastSnap || this.over || !this.autoPolicy) return;
    for (const input of this.autoPolicy(this.lastSnap)) this.input(input);
  }

  input(action) {
    const input = cleanInput(action, this.mySide);
    if (!input || this.over) return;
    this.channel?.send("input", input);
  }

  forfeit() {
    this.channel?.send("input", { type: "forfeit" });
    this.channel?.send("bye");
  }

  stop() {
    this.over = true;
    window.clearInterval(this.hello);
    window.clearInterval(this.ping);
    window.clearInterval(this.autoTimer);
    const channel = this.channel;
    this.channel = null;
    if (channel) setTimeout(() => channel.close(), 1500);
  }
}
