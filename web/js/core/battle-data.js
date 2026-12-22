/**
 * Datos de los Pokémon del Duelo (puros, sin DOM).
 *
 * data/battle.json (pipeline/battle_data.py) trae, por id, sus tipos, sus
 * estadísticas base, su dibujo en all/ y su altura (m) y peso (kg):
 *   "025": [["electric"], [35, 55, 40, 50, 50, 90], "da5bfb3112", [0.4, 6]]
 * El Duelo usa el dibujo (y el tipo, para las opciones parecidas y los colores);
 * la ficha de la Pokédex (ui/dex-entry.js), todo.
 */

/** Nombres de los tipos. */
export const TYPE_NAMES = {
  normal: ["Normal", "Normal"], fire: ["Fuego", "Fire"], water: ["Agua", "Water"], electric: ["Eléctrico", "Electric"],
  grass: ["Planta", "Grass"], ice: ["Hielo", "Ice"], fighting: ["Lucha", "Fighting"], poison: ["Veneno", "Poison"],
  ground: ["Tierra", "Ground"], flying: ["Volador", "Flying"], psychic: ["Psíquico", "Psychic"], bug: ["Bicho", "Bug"],
  rock: ["Roca", "Rock"], ghost: ["Fantasma", "Ghost"], dragon: ["Dragón", "Dragon"], dark: ["Siniestro", "Dark"],
  steel: ["Acero", "Steel"], fairy: ["Hada", "Fairy"],
};

export const typeName = (type, lang) => TYPE_NAMES[type]?.[lang === "es" ? 0 : 1] ?? type;

/**
 * Datos de combate (data/battle.json) como mapa id -> fila.
 * @param {{pokemon: Record<string, any>}} json
 */
export const battleIndex = (json) => new Map(Object.entries(json?.pokemon ?? {}));
