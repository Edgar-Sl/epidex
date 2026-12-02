/**
 * Tests de los módulos JS sin dependencias: se ejecutan abriendo
 * dev/tests.html en el navegador (con el servidor local en marcha).
 */

import { AnswerIndex } from "../js/core/answer-index.js";
import { IMMUNE, SUPER, WEAK, battleStats, effectiveness, makeFighter, movesFor } from "../js/core/battle-data.js";
import { CHARGE_ANIM, FEINT_COST, GUARD_COST, GUARD_MAX, GUARD_WINDOW, TRACE_MULT, canCharge, createBattle, damage, snapshot, stateFromSnap, step } from "../js/core/battle.js";
import { cupLevel, dailyCup, tierOf } from "../js/core/league.js";
import { aiInputs } from "../js/core/battle-ai.js";
import { availableIds, botTeam, cleanTeam, cpuTeam, fightersOf } from "../js/core/battle-team.js";
import { dateInTimeZone, findScheduleEntry, formatDuration, msUntilNextDay } from "../js/core/dates.js";
import { chainPositions, evaluate, truncate } from "../js/render/epicycles.js";
import {
  attemptResults,
  circlesToShow,
  createGame,
  guess,
  isOver,
  levelIndex,
  skip,
  takeHint,
} from "../js/core/game.js";
import { availableHints, hintText, pickHint } from "../js/core/hints.js";
import { dexCounts, dexId, dexSlots, emptyDex, generationOf, recentCatches, recordInDex } from "../js/core/dex.js";
import { buildShareText } from "../js/core/share.js";
import { appShareUrl } from "../js/app/share-action.js";
import { browserLang, t } from "../js/app/i18n.js";
import { displayedStreak, emptyStats, previousDate, recordResult, winRate } from "../js/core/stats.js";
import { GameStorage } from "../js/app/storage.js";
import { normalize } from "../js/core/text.js";
import { mergeDex, mergeGame, mergeProgress, mergeStats } from "../js/core/sync.js";
import { decodeProgress, encodeProgress } from "../js/app/progress.js";
import { deriveProgress, guestItems, playingGames, progressToWrite } from "../js/core/account-progress.js";
import { DEFAULT_AVATAR, avatarChoices, avatarSrc, cleanName } from "../js/core/avatar.js";
import {
  caughtByGeneration,
  formatFriendCode,
  friendStreak,
  giftState,
  parseFriendCode,
  playStreak,
  unseenGifts,
} from "../js/core/friends.js";

// ---- Mini framework ------------------------------------------------------
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

function assertEqual(actual, expected, message = "") {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${message} esperado ${e}, obtenido ${a}`);
}
function assert(condition, message = "") {
  if (!condition) throw new Error(message || "assert");
}

function assertClose(actual, expected, tol = 1e-9) {
  if (Math.abs(actual - expected) > tol) throw new Error(`esperado ${expected}, obtenido ${actual}`);
}

// ---- Datos de prueba -----------------------------------------------------
const PUZZLE = { id: "p1", answer: "ITA", levels: [2, 4, 8, 16, 32, 64], terms: [] };
const ENTRY = { number: 3, date: "2026-12-03" };
const ANSWERS = [
  { id: "ITA", name: "Italia", aliases: [] },
  { id: "NLD", name: "Países Bajos", aliases: ["Holanda"] },
  { id: "USA", name: "Estados Unidos", aliases: ["EE. UU.", "EEUU", "USA"] },
  { id: "JPN", name: "Japón", aliases: [] },
  { id: "IRL", name: "Irlanda", aliases: [] },
  { id: "ISL", name: "Islandia", aliases: [] },
];

// ---- text.js -------------------------------------------------------------
test("normalize igual que en Python", () => {
  assertEqual(normalize("  Japón "), "japon");
  assertEqual(normalize("REPÚBLICA   Checa"), "republica checa");
  assertEqual(normalize("Côte d'Ivoire"), "cote d'ivoire");
});

// ---- game.js -------------------------------------------------------------
test("partida nueva empieza en el nivel 0 con 2 círculos", () => {
  const s = createGame(PUZZLE, ENTRY);
  assertEqual([levelIndex(s), circlesToShow(s), s.status], [0, 2, "playing"]);
});

test("fallo y saltar avanzan de nivel", () => {
  let s = createGame(PUZZLE, ENTRY);
  let r = guess(s, "JPN");
  assertEqual(r.outcome, "wrong");
  s = r.state;
  assertEqual(circlesToShow(s), 4);
  r = skip(s);
  assertEqual(r.outcome, "skip");
  assertEqual(circlesToShow(r.state), 8);
});

test("respuesta repetida no consume intento", () => {
  const s = guess(createGame(PUZZLE, ENTRY), "JPN").state;
  const r = guess(s, "JPN");
  assertEqual([r.outcome, r.state.attempts.length], ["duplicate", 1]);
});

test("acertar gana y muestra el dibujo completo", () => {
  let s = skip(createGame(PUZZLE, ENTRY)).state;
  const r = guess(s, "ITA");
  s = r.state;
  assertEqual([r.outcome, s.status, circlesToShow(s)], ["correct", "won", 64]);
  assertEqual(attemptResults(s), ["skip", "correct", "unused", "unused", "unused", "unused"]);
  assertEqual(guess(s, "JPN").outcome, "over");
});

test("seis fallos pierden", () => {
  let s = createGame(PUZZLE, ENTRY);
  for (let i = 0; i < 6; i++) s = skip(s).state;
  assertEqual([s.status, isOver(s), levelIndex(s)], ["lost", true, 5]);
});

test("el estado no se modifica (inmutable)", () => {
  const s = createGame(PUZZLE, ENTRY);
  guess(s, "JPN");
  assertEqual(s.attempts.length, 0);
});

test("una sola pista por partida, y solo jugando", () => {
  const start = createGame(PUZZLE, ENTRY);
  const withHint = takeHint(start, "type");
  assertEqual(withHint.hint, "type");
  assertEqual(start.hint, undefined, "inmutable");
  assertEqual(takeHint(withHint, "color").hint, "type", "no se cambia");
  const over = guess(start, "ITA").state;
  assertEqual(takeHint(over, "type").hint, undefined, "al acabar no hay pistas");
});

// ---- hints.js ------------------------------------------------------------
const HINTS = {
  type: { es: "Eléctrico", en: "Electric" },
  stage: "middle",
  size: { m: 0.4, kg: 6 },
  letter: "P",
  generation: 3,
};
const WORDS_ES = {
  lang: "es", locale: "es-ES", stages: { middle: "Forma intermedia" }, startsWith: "Empieza por «{letter}»",
};
test("pistas disponibles en orden y su texto en cada idioma", () => {
  assertEqual(availableHints({ hints: HINTS }), ["type", "stage"]);
  assertEqual(
    availableHints({ hints: { ...HINTS, genus: { es: "Pokémon Ratón" }, ability: { es: "Electricidad Estática" }, tint: { es: "Amarillo", key: "yellow" } } }),
    ["type", "genus", "stage", "ability", "tint"],
  );
  assertEqual(hintText("ability", { ability: { es: "Electricidad Estática", en: "Static" } }, WORDS_ES), "Electricidad Estática");
  assertEqual(hintText("tint", { tint: { es: "Amarillo", en: "Yellow", key: "yellow" } }, { ...WORDS_ES, lang: "en" }), "Yellow");
  assertEqual(hintText("size", { type: { es: "Planta" } }, WORDS_ES), "", "pista guardada que ya no existe");
  assertEqual(hintText("size", undefined, WORDS_ES), "");
  assertEqual(availableHints({}), []);
  assertEqual(hintText("type", HINTS, WORDS_ES), "Eléctrico");
  assertEqual(hintText("type", HINTS, { ...WORDS_ES, lang: "en" }), "Electric");
  assertEqual(hintText("stage", HINTS, WORDS_ES), "Forma intermedia");
  assertEqual(hintText("size", HINTS, WORDS_ES), "0,4 m · 6 kg");
  assertEqual(hintText("letter", HINTS, WORDS_ES), "Empieza por «P»");
  assertEqual(hintText("generation", HINTS, WORDS_ES), "Gen III · Hoenn");
});

test("la pista sale al azar, pero igual para todos el mismo día", () => {
  const kinds = ["type", "stage", "size", "letter"];
  assertEqual(pickHint([], "x"), null);
  assertEqual(pickHint(kinds, "abc|2026-11-26"), pickHint(kinds, "abc|2026-11-26"), "determinista");
  const seen = new Set();
  for (let day = 1; day <= 60; day++) seen.add(pickHint(kinds, `abc|2026-12-${day}`));
  assertEqual(seen.size, kinds.length, "con días distintos salen todas");
});

test("compartir dice si se usó pista o no", () => {
  const base = { gameName: "Epidex", number: 1, emoji: "Gen I", maxAttempts: 6, won: true,
    attemptsUsed: 1, results: ["correct", "unused", "unused", "unused", "unused", "unused"] };
  assertEqual(buildShareText({ ...base, hint: "Tipo" }).split("\n").at(-1), "💡 Con pista: Tipo");
  assertEqual(buildShareText({ ...base, hint: null }).split("\n").at(-1), "🧠 Sin pistas");
  assertEqual(buildShareText(base).split("\n").length, 3, "sin pistas en el modo: nada");
});

// ---- dex.js --------------------------------------------------------------
test("la Pokédex anota capturados y vistos, y capturar es para siempre", () => {
  let dex = emptyDex();
  dex = recordInDex(dex, { id: "025", won: false, date: "2026-01-01", name: "Pikachu" });
  assertEqual(dex.entries["025"].status, "seen");
  dex = recordInDex(dex, { id: "025", won: true, date: "2026-01-05", name: "Pikachu", art: "gen1/art/x.webp" });
  assertEqual(dex.entries["025"], { status: "caught", date: "2026-01-05", name: "Pikachu", art: "gen1/art/x.webp" });
  const again = recordInDex(dex, { id: "025", won: false, date: "2026-02-01", name: "Pikachu" });
  assertEqual(again.entries["025"].status, "caught", "no baja a visto");
  dex = recordInDex(dex, { id: "1025", won: false, date: "2026-01-02", name: "Pecharunt" });
  assertEqual(dexCounts(dex), { caught: 1, seen: 1 });
  assertEqual(dexCounts(dex, [1, 151]), { caught: 1, seen: 0 });
});

test("casillas de la Pokédex por generación", () => {
  const dex = recordInDex(emptyDex(), { id: "152", won: true, date: "2026-01-01", name: "Chikorita" });
  const johto = dexSlots(dex, 1);
  assertEqual(johto.length, 100);
  assertEqual(johto[0].id, "152");
  assertEqual(johto[0].entry.name, "Chikorita");
  assertEqual(johto[1].entry, null);
  assertEqual(dexSlots(dex, 8).at(-1).id, "1025");
  assertEqual([dexId(7), generationOf(25), generationOf(1000)], ["007", 0, 8]);
});

test("últimas capturas, de la más reciente a la más antigua", () => {
  let dex = emptyDex();
  dex = recordInDex(dex, { id: "001", won: true, date: "2026-01-01", name: "Bulbasaur" });
  dex = recordInDex(dex, { id: "004", won: false, date: "2026-01-03", name: "Charmander" });
  dex = recordInDex(dex, { id: "007", won: true, date: "2026-01-02", name: "Squirtle" });
  assertEqual(recentCatches(dex, 5).map((e) => e.id), ["007", "001"]);
  assertEqual(recentCatches(dex, 1).length, 1);
});

// ---- autocomplete.js -----------------------------------------------------
const index = new AnswerIndex(ANSWERS);
const ids = (list) => list.map((s) => s.answer.id);

test("búsqueda sin tildes ni mayúsculas", () => {
  assertEqual(ids(index.search("JAPON")), ["JPN"]);
});

test("busca por alias y lo indica", () => {
  const [first] = index.search("holan");
  assertEqual([first.answer.id, first.alias], ["NLD", "Holanda"]);
});

test("prefijo del nombre antes que subcadena", () => {
  // "irl" es prefijo de Irlanda; "isl" no aparece en Irlanda.
  assertEqual(ids(index.search("i")).slice(0, 3), ["IRL", "ISL", "ITA"]);
  assertEqual(ids(index.search("bajos")), ["NLD"]);
});

test("excluye los ya probados", () => {
  assertEqual(ids(index.search("i", { exclude: new Set(["IRL"]) }))[0], "ISL");
});

test("resolve exige coincidencia exacta normalizada", () => {
  assertEqual(index.resolve("ee. uu.")?.id, "USA");
  assertEqual(index.resolve("italia ")?.id, "ITA");
  assertEqual(index.resolve("ital"), null);
});

// ---- dates.js ------------------------------------------------------------
test("fecha en Madrid cambia a medianoche de Madrid, no UTC", () => {
  // 23:30 UTC del 31-dic = 00:30 del 1-ene en Madrid (UTC+1 en invierno).
  assertEqual(dateInTimeZone("Europe/Madrid", new Date("2026-12-31T23:30:00Z")), "2027-01-01");
  assertEqual(dateInTimeZone("Europe/Madrid", new Date("2026-12-31T22:30:00Z")), "2026-12-31");
  // Verano (UTC+2).
  assertEqual(dateInTimeZone("Europe/Madrid", new Date("2027-07-01T22:30:00Z")), "2027-07-02");
});

test("findScheduleEntry", () => {
  const schedule = { days: [{ date: "2026-12-01", number: 1, puzzle: "a" }] };
  assertEqual(findScheduleEntry(schedule, "2026-12-01")?.puzzle, "a");
  assertEqual(findScheduleEntry(schedule, "2026-12-02"), null);
});

// ---- epicycles.js --------------------------------------------------------
test("un círculo horario de radio 1 empieza arriba y gira", () => {
  const terms = [[0, 0, 0], [-1, 0, 1]]; // c = i  ->  z(0) = i (arriba)
  const p0 = evaluate(terms, 0);
  assertClose(p0.x, 0);
  assertClose(p0.y, 1);
  const p = evaluate(terms, 0.25); // un cuarto de vuelta horaria -> derecha
  assertClose(p.x, 1);
  assertClose(p.y, 0);
});

test("chainPositions y truncate", () => {
  const terms = [[0, 0.5, 0], [1, 1, 0], [-1, 0.25, 0]];
  assertEqual(truncate(terms, 1).length, 2);
  const chain = chainPositions(terms, 0);
  assertEqual(chain.length, 4);
  assertClose(chain[3].x, 1.75);
});

// ---- stats.js ------------------------------------------------------------
test("previousDate cruza meses y años", () => {
  assertEqual(previousDate("2027-01-01"), "2026-12-31");
  assertEqual(previousDate("2028-03-01"), "2028-02-29");
});

test("racha sube con días consecutivos y se rompe al fallar", () => {
  let s = emptyStats();
  s = recordResult(s, { date: "2026-12-01", won: true, attemptsUsed: 3 });
  s = recordResult(s, { date: "2026-12-02", won: true, attemptsUsed: 1 });
  assertEqual([s.currentStreak, s.maxStreak, s.distribution["3"], s.distribution["1"]], [2, 2, 1, 1]);
  s = recordResult(s, { date: "2026-12-03", won: false, attemptsUsed: 6 });
  assertEqual([s.currentStreak, s.maxStreak, s.distribution.fail, s.played, winRate(s)], [0, 2, 1, 3, 67]);
});

test("saltarse un día reinicia la racha", () => {
  let s = recordResult(emptyStats(), { date: "2026-12-01", won: true, attemptsUsed: 2 });
  assertEqual(displayedStreak(s, "2026-12-02"), 1);
  assertEqual(displayedStreak(s, "2026-12-03"), 0);
  s = recordResult(s, { date: "2026-12-03", won: true, attemptsUsed: 2 });
  assertEqual(s.currentStreak, 1);
});

test("el mismo día no se cuenta dos veces", () => {
  const s = recordResult(emptyStats(), { date: "2026-12-01", won: true, attemptsUsed: 2 });
  assertEqual(recordResult(s, { date: "2026-12-01", won: true, attemptsUsed: 2 }), s);
});

// ---- share.js ------------------------------------------------------------
test("texto para compartir: resultado y enlace, sin la respuesta ni los círculos", () => {
  const base = { gameName: "[NOMBRE]", number: 12, emoji: "Gen I", maxAttempts: 6 };
  assertEqual(
    buildShareText({ ...base, won: true, attemptsUsed: 3, url: "https://x.test/",
      results: ["wrong", "skip", "correct", "unused", "unused", "unused"] }),
    "[NOMBRE] · Gen I #12\n🟥⬛🟩⬜⬜⬜\n✅ ¡Capturado en 3/6!\nhttps://x.test/",
  );
  assertEqual(
    buildShareText({ ...base, won: false, attemptsUsed: 6,
      results: ["skip", "wrong", "wrong", "wrong", "wrong", "wrong"] }),
    "[NOMBRE] · Gen I #12\n⬛🟥🟥🟥🟥🟥\n💨 Se escapó (X/6)",
  );
  assertEqual(
    buildShareText({ ...base, won: true, attemptsUsed: 1, lang: "en",
      results: ["correct", "unused", "unused", "unused", "unused", "unused"] }).split("\n")[2],
    "🎯 Caught on the first try!",
  );
});

test("enlaces de WhatsApp, Telegram y X con el mensaje y los emojis intactos", () => {
  const wa = new URL(appShareUrl("whatsapp", "Epidex #1 · 1/6\n🟩", "https://x.test/"));
  assertEqual(wa.origin + wa.pathname, "https://api.whatsapp.com/send");
  assertEqual(wa.searchParams.get("text"), "Epidex #1 · 1/6\n🟩\nhttps://x.test/");
  const tg = new URL(appShareUrl("telegram", "🟩", "https://x.test/"));
  assertEqual([tg.searchParams.get("url"), tg.searchParams.get("text")], ["https://x.test/", "🟩"]);
  const x = new URL(appShareUrl("x", "🟩", "https://x.test/"));
  assertEqual(x.hostname, "x.com");
  assertEqual(x.searchParams.get("text"), "🟩");
});

test("cuenta atrás hasta la medianoche de Madrid", () => {
  // 23:00:00 en Madrid (invierno, UTC+1) = 22:00 UTC: falta una hora.
  assertEqual(msUntilNextDay("Europe/Madrid", new Date("2026-12-01T22:00:00Z")), 3600 * 1000);
  assertEqual(formatDuration(3723 * 1000), "01:02:03");
});

// ---- sync.js -------------------------------------------------------------
function play(stats, games) {
  for (const [date, won, n] of games) stats = recordResult(stats, { date, won, attemptsUsed: n });
  return stats;
}

test("unir Pokédex: capturado gana a visto y se queda la primera fecha", () => {
  const a = { version: 1, entries: { "025": { status: "seen", date: "2026-11-20", name: "Pikachu" },
    "001": { status: "caught", date: "2026-11-22", name: "Bulbasaur" } } };
  const b = { version: 1, entries: { "025": { status: "caught", date: "2026-11-24", name: "Pikachu" },
    "001": { status: "caught", date: "2026-11-21", name: "Bulbasaur" }, "004": { status: "seen", date: "2026-11-23", name: "Charmander" } } };
  const m = mergeDex(a, b);
  assertEqual(m.entries["025"].status, "caught");
  assertEqual(m.entries["001"].date, "2026-11-21");
  assertEqual(Object.keys(m.entries).sort(), ["001", "004", "025"]);
  assertEqual(mergeDex(m, a), m, "unir otra vez no cambia nada");
  assertEqual(mergeDex(b, a).entries, m.entries, "da igual el orden");
});

test("unir estadísticas: el mismo día cuenta una vez y la racha se recalcula", () => {
  // Móvil: 1, 2 y 3 de diciembre. Ordenador: 3 (mejor) y 4 de diciembre.
  const phone = play(emptyStats(), [["2026-12-01", true, 3], ["2026-12-02", true, 2], ["2026-12-03", true, 5]]);
  const pc = play(emptyStats(), [["2026-12-03", true, 1], ["2026-12-04", true, 4]]);
  const m = mergeStats(phone, pc);
  assertEqual([m.played, m.won, m.currentStreak, m.maxStreak], [4, 4, 4, 4]);
  assertEqual(m.history["2026-12-03"], "1", "el mejor resultado del día");
  assertEqual(m.distribution["5"], 0);
  assertEqual(mergeStats(m, pc), m, "unir otra vez no cambia nada");
  const r = mergeStats(pc, phone);
  assertEqual([r.played, r.won, r.currentStreak, r.maxStreak], [4, 4, 4, 4], "da igual el orden");
});

test("unir estadísticas: una derrota posterior rompe la racha", () => {
  const a = play(emptyStats(), [["2026-12-01", true, 2], ["2026-12-02", true, 2]]);
  const b = play(emptyStats(), [["2026-12-03", false, 6]]);
  const m = mergeStats(a, b);
  assertEqual([m.played, m.won, m.currentStreak, m.maxStreak, m.distribution.fail], [3, 2, 0, 2, 1]);
});

test("unir estadísticas antiguas (sin historial): se suman", () => {
  const old = { ...play(emptyStats(), [["2026-11-20", true, 2], ["2026-11-21", false, 6]]), history: undefined };
  const now = play(emptyStats(), [["2026-12-01", true, 3]]);
  const m = mergeStats(old, now);
  assertEqual([m.played, m.won, m.distribution["2"], m.distribution.fail, m.distribution["3"]], [3, 2, 1, 1, 1]);
});

test("unir la partida del día: la más reciente, y si no, la acabada o la más avanzada", () => {
  const g = (date, status, attempts) => ({ date, status, attempts: Array(attempts).fill({}) });
  assertEqual(mergeGame(g("2026-12-01", "won", 2), g("2026-12-02", "playing", 1)).date, "2026-12-02");
  assertEqual(mergeGame(g("2026-12-02", "playing", 3), g("2026-12-02", "lost", 6)).status, "lost");
  assertEqual(mergeGame(g("2026-12-02", "playing", 1), g("2026-12-02", "playing", 3)).attempts.length, 3);
});

test("progreso: solo se unen las claves de partidas, estadísticas y Pokédex", () => {
  const changed = mergeProgress({}, { "gen1:stats": emptyStats(), "app:seenHelp": true, "app:lang": "es" });
  assertEqual(Object.keys(changed), ["gen1:stats"]);
  assertEqual(mergeProgress({ "gen1:stats": emptyStats() }, { "gen1:stats": emptyStats() }), {});
});

test("progreso: el código ida y vuelta da lo mismo", async () => {
  const data = { "pokedex:dex": { version: 1, entries: { "025": { status: "caught", date: "2026-11-25", name: "Pikachu" } } } };
  assertEqual(await decodeProgress(await encodeProgress(data)), data);
  const link = `https://x.test/es/#progreso=${await encodeProgress(data)}`;
  assertEqual(await decodeProgress(link), data, "también pegando el enlace entero");
});

// ---- storage.js ----------------------------------------------------------
function fakeBackend() {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test("guarda y recupera la partida del día", () => {
  const store = new GameStorage("countries", fakeBackend());
  const state = guess(createGame(PUZZLE, ENTRY), "JPN").state;
  store.saveGame(state);
  assertEqual(store.loadGame("p1", state.version), state);
  assertEqual(store.loadGame("otro-puzzle", state.version), null);
});

test("JSON corrupto o localStorage roto no rompen el juego", () => {
  const backend = fakeBackend();
  const store = new GameStorage("countries", backend);
  backend.map.set("fourier:v1:countries:game", "{no es json");
  assertEqual(store.loadGame("p1", 1), null);
  const broken = {
    getItem() { throw new Error("SecurityError"); },
    setItem() { throw new Error("QuotaExceededError"); },
    removeItem() {},
  };
  const store2 = new GameStorage("countries", broken);
  assertEqual(store2.saveGame({}), false);
  assertEqual(store2.loadStats(emptyStats()).played, 0);
});

// ---- i18n.js -------------------------------------------------------------
test("textos traducidos e idioma del navegador", () => {
  assertEqual(t("notIt", { name: "Pikachu" }, "en"), "It's not Pikachu");
  assertEqual(t("notIt", { name: "Pikachu" }, "es"), "No es Pikachu");
  assertEqual(browserLang(["es-MX", "en"]), "es");
  assertEqual(browserLang(["fr-FR"]), null);
});

// ---- account-progress.js ---------------------------------------------------
const ROWS = [
  { mode: "gen1", date: "2026-11-20", puzzle_id: "aa", answer: "025", status: "won", score: 3, game: null },
  { mode: "gen1", date: "2026-11-21", puzzle_id: "bb", answer: "004", status: "won", score: 1,
    game: { number: 3, levels: [6, 10, 16, 24, 40, 64], attempts: [{ type: "guess", id: "004" }], hint: "type" } },
  { mode: "gen1", date: "2026-11-19", puzzle_id: "cc", answer: "025", status: "lost", score: null, game: null },
  { mode: "gen2", date: "2026-11-21", puzzle_id: "dd", answer: "152", status: "lost", score: null, game: null },
];
const NAMES = new Map([["025", "Pikachu"], ["004", "Charmander"], ["152", "Chikorita"]]);

test("deriveProgress: estadísticas y rachas desde las partidas comprobadas", () => {
  const out = deriveProgress(ROWS, NAMES);
  const s = out["gen1:stats"];
  assertEqual([s.played, s.won, s.currentStreak, s.maxStreak], [3, 2, 2, 2]);
  assertEqual(s.history, { "2026-11-19": "fail", "2026-11-20": "3", "2026-11-21": "1" });
  assertEqual(out["gen2:stats"].won, 0);
});

test("deriveProgress: Pokédex (capturado gana a visto) y partida de hoy", () => {
  const { "pokedex:dex": dex, "gen1:game": game } = deriveProgress(ROWS, NAMES);
  assertEqual(dex.entries["025"], { status: "caught", date: "2026-11-20", name: "Pikachu", art: "gen1/art/aa.webp" });
  assertEqual(dex.entries["152"].status, "seen");
  assertEqual([game.date, game.status, game.puzzleId, game.hint, game.attempts.length], ["2026-11-21", "won", "bb", "type", 1]);
});

test("progressToWrite: la cuenta manda, salvo una partida local más reciente", () => {
  const derived = deriveProgress(ROWS, NAMES);
  const local = {
    "gen1:stats": { ...emptyStats(), played: 99, won: 99 }, // trucado a mano
    "gen1:game": { date: "2026-11-22", status: "playing", attempts: [] },
    "gen3:stats": { ...emptyStats(), played: 5 },
  };
  const out = progressToWrite(local, derived);
  assertEqual(out["gen1:stats"].played, 3, "lo trucado se sobrescribe");
  assertEqual("gen1:game" in out, false, "la partida a medias de hoy se queda");
  assertEqual(out["gen3:stats"], emptyStats(), "sin partidas en la cuenta: a cero");
  // Y una segunda vez ya no cambia nada (no hay recargas en bucle).
  const after = { ...local, ...out };
  assertEqual(Object.keys(progressToWrite(after, derived)), []);
});

test("guestItems y playingGames", () => {
  const local = {
    "gen1:stats": { history: { "2026-11-20": "3", "2026-11-21": "fail" } },
    "pokedex:dex": emptyDex(),
    "gen1:game": { status: "won" },
    "gen2:game": { status: "playing" },
  };
  assertEqual(guestItems(local), [
    { mode: "gen1", date: "2026-11-20", result: "3" },
    { mode: "gen1", date: "2026-11-21", result: "fail" },
  ]);
  assertEqual(Object.keys(playingGames(local)), ["gen2:game"]);
});

// ---- avatar.js ----------------------------------------------------------------
test("avatares: desbloqueados, rutas seguras y nombres", () => {
  const dex = recordInDex(emptyDex(), { id: "150", won: true, date: "2026-11-20", name: "Mewtwo", art: "gen1/art/x.webp" });
  const seen = recordInDex(dex, { id: "151", won: false, date: "2026-11-20", name: "Mew", art: "gen1/art/y.webp" });
  const choices = avatarChoices(seen);
  assertEqual(choices.map((c) => c.name), ["Pikachu", "Bulbasaur", "Charmander", "Squirtle", "Eevee", "Mewtwo"]);
  assertEqual(avatarSrc("pk:gen1/art/x.webp", "data"), "data/gen1/art/x.webp");
  assertEqual(avatarSrc("pk:../../evil.webp", "data"), avatarSrc(DEFAULT_AVATAR, "data"));
  assertEqual(avatarSrc("javascript:alert(1)", "data"), avatarSrc(null, "data"));
  assertEqual(avatarSrc("https://x.supabase.co/a.webp", "data"), "https://x.supabase.co/a.webp");
  assertEqual(cleanName("  Ash   Ketchum  "), "Ash Ketchum");
  assertEqual(cleanName("x".repeat(40)).length, 24);
});

// ---- friends.js ---------------------------------------------------------------
test("códigos de amigo: del enlace, con guion, en minúsculas", () => {
  assertEqual(parseFriendCode("abcd-2345"), "ABCD2345");
  assertEqual(parseFriendCode("https://epidex.pages.dev/es/?amigo=ABCD2345"), "ABCD2345");
  assertEqual(parseFriendCode("Mira: https://x.dev/?modo=gen1&amigo=abcd2345 ¡añádeme!"), "ABCD2345");
  assertEqual(parseFriendCode("ABCD1234"), null, "el 1 no existe");
  assertEqual(parseFriendCode("hola"), null);
  assertEqual(formatFriendCode("ABCD2345"), "ABCD-2345");
});

test("racha de amistad: días seguidos con regalo de los dos", () => {
  const g = (mine, day) => ({ mine, day, sticker: "hi" });
  const both = (d) => [g(true, d), g(false, d)];
  const gifts = [...both("2026-11-28"), ...both("2026-11-29"), ...both("2026-11-30"), g(true, "2026-12-01")];
  assertEqual(friendStreak(gifts, "2026-12-01"), 3, "hoy a medias: sigue viva desde ayer");
  assertEqual(giftState(gifts, "2026-12-01"), { sent: "hi", received: null, streak: 3, atRisk: true });
  const done = [...gifts, g(false, "2026-12-01")];
  assertEqual(giftState(done, "2026-12-01").streak, 4);
  assertEqual(giftState(done, "2026-12-01").atRisk, false);
  assertEqual(friendStreak(both("2026-11-29"), "2026-12-01"), 0, "un día sin regalos la rompe");
  assertEqual(friendStreak([g(true, "2026-11-30")], "2026-12-01"), 0, "solo uno no cuenta");
});

test("racha de juego, capturas por generación y regalos sin ver", () => {
  assertEqual(playStreak(["2026-11-30", "2026-11-29", "2026-11-27"], "2026-12-01"), 2);
  assertEqual(playStreak(["2026-12-01", "2026-11-30"], "2026-12-01"), 2);
  assertEqual(caughtByGeneration(["001", "151", "152", "1025"]), [2, 1, 0, 0, 0, 0, 0, 0, 1]);
  const friends = [
    { id: "a", gifts: [{ mine: false, day: "2026-12-01" }] },
    { id: "b", gifts: [{ mine: true, day: "2026-12-01" }] },
    { id: "c", gifts: [{ mine: false, day: "2026-11-30" }] },
  ];
  assertEqual(unseenGifts(friends, "2026-12-01", new Set()), 1);
  assertEqual(unseenGifts(friends, "2026-12-01", new Set(["a:2026-12-01"])), 0);
});

// ---- Combate ---------------------------------------------------------------
const BATTLE_ROWS = {
  "025": [["electric"], [35, 55, 40, 50, 50, 90], "a"],
  "006": [["fire", "flying"], [78, 84, 78, 109, 85, 100], "b"],
  "130": [["water", "flying"], [95, 125, 79, 60, 100, 81], "c"],
  "050": [["ground"], [10, 55, 25, 35, 45, 95], "d"],
  "150": [["psychic"], [106, 110, 90, 154, 90, 130], "e"],
  "143": [["normal"], [160, 110, 65, 65, 110, 30], "f"],
};
const battleMap = new Map(Object.entries(BATTLE_ROWS));
const fighter = (id) => makeFighter(id, BATTLE_ROWS[id]);

test("combate: tabla de tipos", () => {
  assertEqual(effectiveness("water", ["fire"]), SUPER);
  assertEqual(effectiveness("electric", ["water", "flying"]), SUPER * SUPER);
  assertEqual(effectiveness("electric", ["ground"]), IMMUNE);
  assertEqual(effectiveness("fire", ["water", "rock"]), WEAK * WEAK);
  assertEqual(effectiveness("normal", ["normal"]), 1);
});

test("combate: potencia igualada (un legendario no arrasa) y movimientos", () => {
  const mewtwo = fighter("150");
  const pika = fighter("025");
  assert(pika.cp < mewtwo.cp, "Mewtwo sigue siendo algo más fuerte");
  assert(mewtwo.cp / pika.cp < 1.2, "pero no mucho más");
  assertEqual(battleStats([35, 55, 40, 50, 50, 90]).power, pika.cp);
  const moves = movesFor(["normal", "flying"]);
  assertEqual(moves.fast.type, "flying"); // los normal/volador atacan con volador
  assertEqual(moves.charged.map((m) => m.type), ["normal", "flying"]);
  assertEqual(fighter("006").art, "all/art/b.webp");
});

test("combate: daño con afinidad, eficacia y crítico", () => {
  const pika = fighter("025");
  const gyara = fighter("130");
  const normal = damage(pika, pika.fast, gyara).dmg;
  const crit = damage(pika, pika.fast, gyara, true).dmg;
  assert(crit > normal, "el crítico hace más");
  assert(damage(pika, pika.fast, fighter("050")).dmg < normal, "eléctrico apenas afecta a tierra");
});

/** Combate parado con el lado 0 a punto de lanzar su trazo fuerte. */
function readyBattle(seed = 7) {
  const st = createBattle({ teams: [[fighter("150")], [fighter("143")]], seed });
  st.sides[0].team[0].energy = 100;
  return st;
}

test("combate: el toque del trazo cambia el daño", () => {
  const hitWith = (quality) => {
    const st = readyBattle(3);
    st.sides[1].guard = 0; // sin guardia: golpea tras el aviso
    step(st, [{ side: 0, type: "charged", move: 1, quality }]);
    let hit = null;
    for (let i = 0; i < GUARD_WINDOW + 1 && !hit; i++) hit = step(st).find((e) => e.type === "charged");
    return hit.dmg;
  };
  const [miss, good, perfect] = [0, 1, 2].map(hitWith);
  assert(miss < good && good < perfect, `fallo < bien < perfecto (${miss}, ${good}, ${perfect})`);
  assert(Math.abs(perfect / good - TRACE_MULT[2]) < 0.05, "perfecto ≈ ×1,3");
});

test("combate: guardia a tiempo (perfecto: sin daño y energía; bien: menos daño)", () => {
  const st = readyBattle();
  const events = step(st, [{ side: 0, type: "charged", move: 1, quality: 1 }]);
  assertEqual(st.phase, "charge");
  assert(events.some((e) => e.type === "chargeStart" && e.guardable), "se puede bloquear");
  const energyBefore = st.sides[1].team[0].energy;
  const hit = step(st, [{ side: 1, type: "guard", quality: 2 }]).find((e) => e.type === "charged");
  assertEqual([hit.dmg, hit.guard], [0, 2]);
  assertEqual(st.sides[1].guard, GUARD_MAX - GUARD_COST[2]);
  assert(st.sides[1].team[0].energy > energyBefore, "el bloqueo perfecto da energía");
  for (let i = 0; i < CHARGE_ANIM; i++) step(st);
  assertEqual(st.phase, "fight");

  const half = readyBattle();
  step(half, [{ side: 0, type: "charged", move: 1, quality: 1 }]);
  const blocked = step(half, [{ side: 1, type: "guard", quality: 1 }]).find((e) => e.type === "charged");
  const full = readyBattle();
  step(full, [{ side: 0, type: "charged", move: 1, quality: 1 }]);
  let open = null;
  for (let i = 0; i < GUARD_WINDOW + 1 && !open; i++) open = step(full).find((e) => e.type === "charged");
  assert(blocked.dmg > 0 && blocked.dmg < open.dmg * 0.6, "bloqueo bien: menos de la mitad");
  assertEqual(open.guard, null);
  assertEqual(full.sides[1].guard, GUARD_MAX); // sin tocar no se gasta guardia
});

test("combate: la finta engaña a quien bloquea", () => {
  const st = readyBattle();
  st.sides[0].team[0].energy = 50;
  step(st, [{ side: 0, type: "charged", move: 1, quality: 1, feint: true }]);
  assertEqual(st.sides[0].team[0].energy, 50 - FEINT_COST);
  const hit = step(st, [{ side: 1, type: "guard", quality: 2 }]).find((e) => e.type === "charged");
  assert(hit.feint && hit.dmg === 0, "no hace daño");
  assertEqual(st.sides[0].team[0].energy, 50); // recupera la energía
  assert(st.sides[1].guard < GUARD_MAX - GUARD_COST[2], "pierde guardia extra");
  assert(!canCharge(st, 0, 1), "en pausa no se lanza otro");
});

test("combate: KO, elegir el siguiente y fin", () => {
  const st = createBattle({ teams: [[fighter("150"), fighter("006")], [fighter("050")]], seed: 1 });
  st.sides[0].team[0].hp = 1;
  st.sides[1].cd = 1;
  st.sides[0].cd = 99;
  let events = step(st);
  assert(events.some((e) => e.type === "faint" && e.side === 0), "Mewtwo cae");
  assertEqual(st.phase, "pick");
  events = step(st, [{ side: 0, type: "switch", index: 1 }]);
  assertEqual(st.sides[0].active, 1);
  st.sides[1].team[0].hp = 1;
  st.phase = "fight";
  st.sides[0].cd = 1;
  for (let i = 0; i < 4 && st.phase !== "over"; i++) step(st);
  assertEqual(st.winner, 0);
  assertEqual(st.reason, "ko");
});

test("combate: cambio voluntario con espera y rendirse", () => {
  const st = createBattle({ teams: [[fighter("025"), fighter("130")], [fighter("006")]], seed: 1 });
  step(st, [{ side: 0, type: "switch", index: 1 }]);
  assertEqual(st.sides[0].active, 1);
  step(st, [{ side: 0, type: "switch", index: 0 }]);
  assertEqual(st.sides[0].active, 1); // aún no se puede volver a cambiar
  step(st, [{ side: 1, type: "forfeit" }]);
  assertEqual([st.phase, st.winner, st.reason], ["over", 0, "forfeit"]);
  assertEqual(step(st), []);
});

test("combate: misma semilla y mismos inputs, mismo combate (y siempre acaba)", () => {
  const teams = [[fighter("025"), fighter("006"), fighter("130")], [fighter("150"), fighter("143"), fighter("050")]];
  const play = () => {
    const st = createBattle({ teams, seed: 99 });
    let r = 1;
    const rand = () => ((r = (r * 16807) % 2147483647) / 2147483647);
    let n = 0;
    while (st.phase !== "over" && n++ < 3000) step(st, [...aiInputs(st, 0, "hard", rand), ...aiInputs(st, 1, "normal", rand)]);
    return st;
  };
  const a = play();
  const b = play();
  assertEqual(a.phase, "over");
  assertEqual([a.winner, a.tick, JSON.stringify(a.sides)], [b.winner, b.tick, JSON.stringify(b.sides)]);
});

test("combate: el snapshot basta para que la máquina decida (invitado online)", () => {
  const teams = [[fighter("025")], [fighter("130")]];
  const st = createBattle({ teams, seed: 5 });
  st.sides[1].team[0].energy = 100;
  const copy = stateFromSnap(snapshot(st), teams);
  const inputs = aiInputs(copy, 1, "hard", () => 0.5);
  assert(inputs.some((i) => i.type === "charged"), "lanza el trazo");
});

test("combate: equipos", () => {
  const dex = { entries: { "130": { status: "caught" }, "150": { status: "seen" }, "999": { status: "caught" } } };
  assertEqual(availableIds(dex, battleMap), ["025", "130"]); // los de siempre que existan + capturados
  assertEqual(cleanTeam(["130", "130", "150", 5, "025"], ["025", "130"]), ["130", "025"]);
  const cpu = cpuTeam(battleMap, 1500, 4);
  assertEqual(new Set(cpu).size, cpu.length);
  assertEqual(cpuTeam(battleMap, 1500, 4), cpu);
});

test("liga: rangos y Copa del día", () => {
  assertEqual(tierOf(1000).key, "bronze");
  assertEqual(tierOf(1100).key, "silver");
  assertEqual(tierOf(1800), { key: "master", min: 1700, next: null, progress: 1 });
  assert(tierOf(1175).progress > 0.4 && tierOf(1175).progress < 0.6, "a medio camino de Oro");
  const schedule = { days: [{ date: "2026-12-01", puzzle: "b" }, { date: "2026-12-02", puzzle: "a" }] };
  const cup = dailyCup(schedule, "2026-12-02", battleMap);
  assertEqual(cup, { date: "2026-12-01", id: "006", types: ["fire", "flying"] }); // el de ayer, no el de hoy
  assertEqual(dailyCup(schedule, "2026-12-01", battleMap), null);
  assertEqual([cupLevel(fighter("006"), cup), cupLevel(fighter("130"), cup), cupLevel(fighter("025"), cup)], [2, 1, 0]);
  const [star, gyara, pika] = fightersOf(["006", "130", "025"], battleMap, cup);
  assert(star.atk > fighter("006").atk * 1.15 && gyara.atk > fighter("130").atk && pika.atk === fighter("025").atk, "inspirados pegan más");
});

test("combate: equipo de EpiBot (Porygon delante, estable, sube con el nivel)", () => {
  const rows = {
    "137": [["normal"], [65, 60, 70, 85, 75, 40], "p"],
    "233": [["normal"], [85, 80, 90, 105, 95, 60], "q"],
    "081": [["electric", "steel"], [25, 35, 70, 95, 55, 45], "m"],
    "376": [["steel", "psychic"], [80, 135, 130, 95, 90, 70], "g"],
    "479": [["electric", "ghost"], [50, 50, 77, 95, 77, 91], "r"],
  };
  const index = new Map(Object.entries(rows));
  const team = botTeam(index, 1200, 1, 5);
  assertEqual(team.length, 3);
  assert(["137", "233"].includes(team[0]), "abre con un Porygon");
  assertEqual(new Set(team).size, 3);
  assertEqual(botTeam(index, 1200, 1, 5), team);
  const cp = (ids) => ids.reduce((sum, id) => sum + makeFighter(id, rows[id]).cp, 0);
  assert(cp(botTeam(index, 1200, 6, 5)) >= cp(team), "más nivel, no más flojo");
});

// ---- Ejecutar ------------------------------------------------------------
const out = document.getElementById("results");
let failed = 0;
for (const { name, fn } of tests) {
  const li = document.createElement("li");
  try {
    await fn(); // los hay asíncronos (comprimir el progreso)
    li.textContent = `✅ ${name}`;
  } catch (error) {
    failed++;
    li.textContent = `❌ ${name}: ${error.message}`;
    li.className = "fail";
  }
  out.append(li);
}
document.getElementById("summary").textContent =
  failed === 0 ? `${tests.length} tests OK` : `${failed} de ${tests.length} fallan`;
document.title = failed === 0 ? "✅ Tests" : "❌ Tests";
