"""Datos de combate y de la ficha de la Pokédex: tipos, estadísticas base y tamaño.

A partir de las tablas CSV de PokeAPI (licencia BSD-3) y del arte que ya
genera ``build`` (``web/data/all/puzzles``), escribe ``web/data/battle.json``::

    {"version": 1, "pokemon": {
        "025": [["electric"], [35, 55, 40, 50, 50, 90], "da5bfb3112", [0.4, 6]], ...}}

Cada Pokémon: sus tipos (claves en inglés), sus estadísticas base (PS, Ataque,
Defensa, At. Esp., Def. Esp., Velocidad), el id de su arte en ``all/art/`` y su
altura (m) y peso (kg), que salen de ``data/pokemon_hints.json``.
Los movimientos y la tabla de tipos van en ``web/js/core/battle-data.js``.

Se sube al repo, así que solo hace falta volver a ejecutarlo si cambian los
Pokémon o su arte (``id_salt``)::

    python -m pipeline.battle_data
"""

from __future__ import annotations

import json
from pathlib import Path

from pipeline.pokemon_collections import LAST_ID, read_csv

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web" / "data" / "battle.json"
HINTS = ROOT / "data" / "pokemon_hints.json"
PUZZLES = ROOT / "web" / "data" / "all" / "puzzles"

# PokeAPI: stat_id 1..6 = hp, attack, defense, special-attack, special-defense, speed.
STAT_IDS = ["1", "2", "3", "4", "5", "6"]


def art_ids(puzzles_dir: Path = PUZZLES) -> dict[str, str]:
    """Id del Pokémon -> id del puzzle (y de su arte) en la colección "all"."""
    out = {}
    for path in puzzles_dir.glob("*.json"):
        puzzle = json.loads(path.read_text(encoding="utf-8"))
        out[str(puzzle["answer"])] = puzzle["id"]
    return out


def sizes(hints_path: Path = HINTS) -> dict[str, list[float]]:
    """Id del Pokémon -> [altura en metros, peso en kilos]."""
    hints = json.loads(hints_path.read_text(encoding="utf-8"))["pokemon"]
    return {pid: [h["size"]["m"], h["size"]["kg"]] for pid, h in hints.items() if h.get("size")}


def build(
    pokemon_types: list[dict[str, str]],
    types: list[dict[str, str]],
    pokemon_stats: list[dict[str, str]],
    arts: dict[str, str],
    size: dict[str, list[float]],
    last_id: int = LAST_ID,
) -> dict[str, list]:
    """``{"025": [[tipos], [6 estadísticas], arte, [m, kg]]}``, de la forma por defecto."""
    type_key = {r["id"]: r["identifier"] for r in types}
    own_types: dict[int, list[tuple[int, str]]] = {}
    for r in pokemon_types:
        pid = int(r["pokemon_id"])
        if pid <= last_id:
            own_types.setdefault(pid, []).append((int(r["slot"]), type_key[r["type_id"]]))
    stats: dict[int, dict[str, int]] = {}
    for r in pokemon_stats:
        pid = int(r["pokemon_id"])
        if pid <= last_id:
            stats.setdefault(pid, {})[r["stat_id"]] = int(r["base_stat"])
    out = {}
    for pid in range(1, last_id + 1):
        key = f"{pid:03d}"
        if key not in arts or pid not in own_types or len(stats.get(pid, {})) < 6:
            continue
        out[key] = [
            [t for _, t in sorted(own_types[pid])],
            [stats[pid][s] for s in STAT_IDS],
            arts[key],
            size.get(key),
        ]
    return out


def main() -> None:
    """Punto de entrada del comando."""
    data = build(
        read_csv("pokemon_types.csv"),
        read_csv("types.csv"),
        read_csv("pokemon_stats.csv"),
        art_ids(),
        sizes(),
    )
    lines = ",\n".join(
        f"{json.dumps(k)}:{json.dumps(v, separators=(',', ':'))}" for k, v in data.items()
    )
    OUT.write_text(
        '{"version":1,"_comment":"Tipos, estadísticas base y tamaño (PokeAPI, BSD-3) y arte '
        'de cada Pokémon. Lo genera pipeline/battle_data.py.",\n"pokemon":{\n' + lines + "\n}}\n",
        encoding="utf-8",
    )
    print(f"Guardado {OUT} ({len(data)} Pokémon)")


if __name__ == "__main__":
    main()
