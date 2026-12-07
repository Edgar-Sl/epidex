/**
 * Datos de combate (puros, sin DOM): tabla de tipos, movimientos y cómo se
 * calculan las estadísticas de cada Pokémon.
 *
 * El "Duelo de siluetas" de Epidex (ver battle.js):
 *  - Al acertar una silueta, tu Pokémon ataca con su primer ataque cargado;
 *    el segundo es su Súper. El tipo del ataque cuenta contra el del rival.
 *  - Potencia igualada: las estadísticas base se comprimen hacia un mismo total
 *    (POWER_CURVE) conservando su forma. Un legendario es algo más fuerte, pero
 *    deciden los tipos, el equipo y la habilidad, no tener "el mejor".
 *  - Eficacia: ×1,5 eficaz, ×0,67 poco eficaz y ×0,4 "apenas afecta" (no hay
 *    inmunidades: nadie se queda atascado sin hacer daño).
 *
 * Los datos de cada Pokémon están en data/battle.json (pipeline/battle_data.py):
 *   "025": [["electric"], [35, 55, 40, 50, 50, 90], "da5bfb3112"]
 *          tipos           PS At Df AtE DfE Vel      arte en all/art/
 */

export const TYPES = [
  "normal", "fire", "water", "electric", "grass", "ice", "fighting", "poison", "ground",
  "flying", "psychic", "bug", "rock", "ghost", "dragon", "dark", "steel", "fairy",
];

export const SUPER = 1.5;
export const WEAK = 0.67;
export const IMMUNE = 0.4;

/** Ataque -> {súper eficaz contra, poco eficaz contra, no afecta a}. */
const CHART = {
  normal: [[], ["rock", "steel"], ["ghost"]],
  fire: [["grass", "ice", "bug", "steel"], ["fire", "water", "rock", "dragon"], []],
  water: [["fire", "ground", "rock"], ["water", "grass", "dragon"], []],
  electric: [["water", "flying"], ["electric", "grass", "dragon"], ["ground"]],
  grass: [["water", "ground", "rock"], ["fire", "grass", "poison", "flying", "bug", "dragon", "steel"], []],
  ice: [["grass", "ground", "flying", "dragon"], ["fire", "water", "ice", "steel"], []],
  fighting: [["normal", "ice", "rock", "dark", "steel"], ["poison", "flying", "psychic", "bug", "fairy"], ["ghost"]],
  poison: [["grass", "fairy"], ["poison", "ground", "rock", "ghost"], ["steel"]],
  ground: [["fire", "electric", "poison", "rock", "steel"], ["grass", "bug"], ["flying"]],
  flying: [["grass", "fighting", "bug"], ["electric", "rock", "steel"], []],
  psychic: [["fighting", "poison"], ["psychic", "steel"], ["dark"]],
  bug: [["grass", "psychic", "dark"], ["fire", "fighting", "poison", "flying", "ghost", "steel", "fairy"], []],
  rock: [["fire", "ice", "flying", "bug"], ["fighting", "ground", "steel"], []],
  ghost: [["psychic", "ghost"], ["dark"], ["normal"]],
  dragon: [["dragon"], ["steel"], ["fairy"]],
  dark: [["psychic", "ghost"], ["fighting", "dark", "fairy"], []],
  steel: [["ice", "rock", "fairy"], ["fire", "water", "electric", "steel"], []],
  fairy: [["fighting", "dragon", "dark"], ["fire", "poison", "steel"], []],
};

/**
 * Multiplicador de un ataque de tipo `attack` contra un Pokémon de `defender` tipos.
 * @param {string} attack
 * @param {string[]} defender
 */
export function effectiveness(attack, defender) {
  const [strong, weak, none] = CHART[attack] ?? [[], [], []];
  let m = 1;
  for (const type of defender) {
    if (strong.includes(type)) m *= SUPER;
    else if (weak.includes(type)) m *= WEAK;
    else if (none.includes(type)) m *= IMMUNE;
  }
  return m;
}

/** "super" | "weak" | "immune" | "normal": para el mensaje del ataque. */
export function effectivenessLabel(m) {
  if (m > 1.01) return "super";
  if (m < 0.4) return "immune";
  if (m < 0.99) return "weak";
  return "normal";
}

/**
 * Movimientos: uno rápido y dos cargados (uno barato y otro devastador) por tipo.
 * Rápido: {power, energy (que gana), turns (de 0,5 s)}. Cargado: {power, energy (que cuesta)}.
 */
export const MOVES = {
  normal: { fast: ["tackle", 8, 6, 2], cheap: ["body-slam", 60, 35], nuke: ["hyper-beam", 150, 80] },
  fire: { fast: ["ember", 7, 7, 2], cheap: ["flamethrower", 70, 45], nuke: ["fire-blast", 130, 75] },
  water: { fast: ["water-gun", 7, 7, 2], cheap: ["water-pulse", 65, 40], nuke: ["hydro-pump", 130, 75] },
  electric: { fast: ["thunder-shock", 6, 8, 2], cheap: ["thunderbolt", 70, 45], nuke: ["thunder", 130, 75] },
  grass: { fast: ["razor-leaf", 13, 7, 3], cheap: ["seed-bomb", 60, 40], nuke: ["solar-beam", 150, 85] },
  ice: { fast: ["ice-shard", 7, 7, 2], cheap: ["ice-beam", 70, 45], nuke: ["blizzard", 130, 75] },
  fighting: { fast: ["karate-chop", 8, 6, 2], cheap: ["brick-break", 60, 40], nuke: ["close-combat", 120, 65] },
  poison: { fast: ["poison-sting", 6, 8, 2], cheap: ["sludge-bomb", 70, 45], nuke: ["gunk-shot", 130, 75] },
  ground: { fast: ["mud-slap", 13, 8, 3], cheap: ["dig", 65, 40], nuke: ["earthquake", 120, 70] },
  flying: { fast: ["wing-attack", 7, 7, 2], cheap: ["aerial-ace", 55, 35], nuke: ["brave-bird", 130, 70] },
  psychic: { fast: ["confusion", 14, 7, 3], cheap: ["psybeam", 65, 40], nuke: ["psychic", 120, 70] },
  bug: { fast: ["bug-bite", 7, 7, 2], cheap: ["x-scissor", 60, 40], nuke: ["bug-buzz", 110, 65] },
  rock: { fast: ["rock-throw", 8, 6, 2], cheap: ["rock-slide", 70, 45], nuke: ["stone-edge", 130, 75] },
  ghost: { fast: ["lick", 6, 8, 2], cheap: ["shadow-claw", 60, 40], nuke: ["shadow-ball", 120, 70] },
  dragon: { fast: ["dragon-breath", 8, 6, 2], cheap: ["dragon-claw", 60, 35], nuke: ["outrage", 130, 75] },
  dark: { fast: ["bite", 7, 7, 2], cheap: ["crunch", 70, 45], nuke: ["dark-pulse", 120, 70] },
  steel: { fast: ["metal-claw", 7, 7, 2], cheap: ["iron-head", 70, 45], nuke: ["flash-cannon", 120, 70] },
  fairy: { fast: ["fairy-wind", 7, 7, 2], cheap: ["dazzling-gleam", 70, 45], nuke: ["moonblast", 130, 75] },
};

/** Nombres de los movimientos (oficiales en cada idioma). */
export const MOVE_NAMES = {
  "tackle": ["Placaje", "Tackle"], "body-slam": ["Golpe Cuerpo", "Body Slam"], "hyper-beam": ["Hiperrayo", "Hyper Beam"],
  "ember": ["Ascuas", "Ember"], "flamethrower": ["Lanzallamas", "Flamethrower"], "fire-blast": ["Llamarada", "Fire Blast"],
  "water-gun": ["Pistola Agua", "Water Gun"], "water-pulse": ["Hidropulso", "Water Pulse"], "hydro-pump": ["Hidrobomba", "Hydro Pump"],
  "thunder-shock": ["Impactrueno", "Thunder Shock"], "thunderbolt": ["Rayo", "Thunderbolt"], "thunder": ["Trueno", "Thunder"],
  "razor-leaf": ["Hoja Afilada", "Razor Leaf"], "seed-bomb": ["Bomba Germen", "Seed Bomb"], "solar-beam": ["Rayo Solar", "Solar Beam"],
  "ice-shard": ["Canto Helado", "Ice Shard"], "ice-beam": ["Rayo Hielo", "Ice Beam"], "blizzard": ["Ventisca", "Blizzard"],
  "karate-chop": ["Golpe Karate", "Karate Chop"], "brick-break": ["Demolición", "Brick Break"], "close-combat": ["A Bocajarro", "Close Combat"],
  "poison-sting": ["Picotazo Veneno", "Poison Sting"], "sludge-bomb": ["Bomba Lodo", "Sludge Bomb"], "gunk-shot": ["Lanzamugre", "Gunk Shot"],
  "mud-slap": ["Bofetón Lodo", "Mud-Slap"], "dig": ["Excavar", "Dig"], "earthquake": ["Terremoto", "Earthquake"],
  "wing-attack": ["Ataque Ala", "Wing Attack"], "aerial-ace": ["Golpe Aéreo", "Aerial Ace"], "brave-bird": ["Pájaro Osado", "Brave Bird"],
  "confusion": ["Confusión", "Confusion"], "psybeam": ["Psicorrayo", "Psybeam"], "psychic": ["Psíquico", "Psychic"],
  "bug-bite": ["Picadura", "Bug Bite"], "x-scissor": ["Tijera X", "X-Scissor"], "bug-buzz": ["Zumbido", "Bug Buzz"],
  "rock-throw": ["Lanzarrocas", "Rock Throw"], "rock-slide": ["Avalancha", "Rock Slide"], "stone-edge": ["Roca Afilada", "Stone Edge"],
  "lick": ["Lengüetazo", "Lick"], "shadow-claw": ["Garra Umbría", "Shadow Claw"], "shadow-ball": ["Bola Sombra", "Shadow Ball"],
  "dragon-breath": ["Dragoaliento", "Dragon Breath"], "dragon-claw": ["Garra Dragón", "Dragon Claw"], "outrage": ["Enfado", "Outrage"],
  "bite": ["Mordisco", "Bite"], "crunch": ["Triturar", "Crunch"], "dark-pulse": ["Pulso Umbrío", "Dark Pulse"],
  "metal-claw": ["Garra Metal", "Metal Claw"], "iron-head": ["Cabeza de Hierro", "Iron Head"], "flash-cannon": ["Foco Resplandor", "Flash Cannon"],
  "fairy-wind": ["Viento Feérico", "Fairy Wind"], "dazzling-gleam": ["Brillo Mágico", "Dazzling Gleam"], "moonblast": ["Fuerza Lunar", "Moonblast"],
};

/** Nombres de los tipos. */
export const TYPE_NAMES = {
  normal: ["Normal", "Normal"], fire: ["Fuego", "Fire"], water: ["Agua", "Water"], electric: ["Eléctrico", "Electric"],
  grass: ["Planta", "Grass"], ice: ["Hielo", "Ice"], fighting: ["Lucha", "Fighting"], poison: ["Veneno", "Poison"],
  ground: ["Tierra", "Ground"], flying: ["Volador", "Flying"], psychic: ["Psíquico", "Psychic"], bug: ["Bicho", "Bug"],
  rock: ["Roca", "Rock"], ghost: ["Fantasma", "Ghost"], dragon: ["Dragón", "Dragon"], dark: ["Siniestro", "Dark"],
  steel: ["Acero", "Steel"], fairy: ["Hada", "Fairy"],
};

export const moveName = (key, lang) => MOVE_NAMES[key]?.[lang === "es" ? 0 : 1] ?? key;
export const typeName = (type, lang) => TYPE_NAMES[type]?.[lang === "es" ? 0 : 1] ?? type;

/** Pokémon que se pueden llevar siempre (aunque no se hayan capturado): los de las fotos de perfil. */
export const STARTERS = ["025", "001", "004", "007", "133"];

export const TEAM_SIZE = 3;

/** Total de estadísticas base al que se acercan todos (un Pokémon "medio"). */
const POWER_TOTAL = 500;
/** Cuánto cuenta el total propio: 0 = todos iguales, 1 = como en los juegos. */
const POWER_CURVE = 0.12;

/**
 * Estadísticas de combate a partir de las base: potencia igualada.
 * @param {number[]} base [PS, At, Df, AtE, DfE, Vel]
 * @returns {{atk: number, def: number, hp: number, speed: number, power: number}}
 */
export function battleStats(base) {
  const [hp, at, df, sa, sd, spe] = base;
  const total = base.reduce((a, b) => a + b, 0);
  const target = POWER_TOTAL * (total / POWER_TOTAL) ** POWER_CURVE;
  const k = target / total;
  return {
    atk: (0.8 * Math.max(at, sa) + 0.2 * Math.min(at, sa)) * k * 1.35,
    def: ((df + sd) / 2) * k * 1.35,
    hp: Math.round(hp * k * 1.3 + 60),
    speed: spe * k,
    power: Math.round(target),
  };
}

/**
 * @typedef {Object} Move
 * @property {string} key
 * @property {string} type
 * @property {number} power
 * @property {number} energy  Rápido: la que gana. Cargado: la que cuesta.
 * @property {number} [turns] Solo rápidos: cuánto dura (en turnos de 0,5 s).
 */

/**
 * @typedef {Object} Fighter
 * @property {string} id      "025"
 * @property {string[]} types
 * @property {number} atk
 * @property {number} def
 * @property {number} hp      PS máximos
 * @property {number} speed   Desempata dos Súper a la vez
 * @property {number} cp      Potencia (para mostrar y para equilibrar equipos)
 * @property {Move} fast
 * @property {Move[]} charged [barato, devastador]
 * @property {string} art     Ruta del arte relativa a data/
 */

/** Movimientos de un Pokémon según sus tipos. */
export function movesFor(types) {
  const [first, second] = types;
  const fastType = first === "normal" && second ? second : first;
  const [fk, fp, fe, ft] = MOVES[fastType].fast;
  const [ck, cp, ce] = MOVES[first].cheap;
  const nukeType = second ?? first;
  const [nk, np, ne] = MOVES[nukeType].nuke;
  return {
    fast: { key: fk, type: fastType, power: fp, energy: fe, turns: ft },
    charged: [
      { key: ck, type: first, power: cp, energy: ce },
      { key: nk, type: nukeType, power: np, energy: ne },
    ],
  };
}

/**
 * Luchador listo para el combate a partir de su fila de data/battle.json.
 * @param {string} id
 * @param {[string[], number[], string]} row
 * @returns {Fighter}
 */
export function makeFighter(id, row) {
  const [types, base, art] = row;
  const st = battleStats(base);
  return {
    id,
    types,
    atk: st.atk,
    def: st.def,
    hp: st.hp,
    speed: st.speed,
    cp: st.power,
    ...movesFor(types),
    art: `all/art/${art}.webp`,
  };
}

/**
 * Datos de combate (data/battle.json) como mapa id -> fila.
 * @param {{pokemon: Record<string, any>}} json
 */
export const battleIndex = (json) => new Map(Object.entries(json?.pokemon ?? {}));
