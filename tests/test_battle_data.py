"""Datos de combate (pipeline/battle_data.py)."""

import json
from pathlib import Path

from pipeline.battle_data import art_ids, build

ROOT = Path(__file__).resolve().parent.parent


def test_build_types_stats_and_art():
    types = [{"id": "13", "identifier": "electric"}, {"id": "3", "identifier": "flying"}]
    pokemon_types = [
        {"pokemon_id": "25", "type_id": "13", "slot": "1"},
        {"pokemon_id": "10080", "type_id": "3", "slot": "1"},  # forma alternativa: fuera
    ]
    stats = [
        {"pokemon_id": "25", "stat_id": str(i), "base_stat": str(v)}
        for i, v in zip(range(1, 7), [35, 55, 40, 50, 50, 90], strict=True)
    ]
    out = build(pokemon_types, types, stats, {"025": "abc"}, {"025": [0.4, 6.0]})
    assert out == {"025": [["electric"], [35, 55, 40, 50, 50, 90], "abc", [0.4, 6.0]]}


def test_build_skips_without_art_or_stats():
    types = [{"id": "13", "identifier": "electric"}]
    pokemon_types = [{"pokemon_id": "25", "type_id": "13", "slot": "1"}]
    assert build(pokemon_types, types, [], {"025": "abc"}, {}) == {}


def test_published_file_matches_art():
    data = json.loads((ROOT / "web" / "data" / "battle.json").read_text(encoding="utf-8"))
    arts = art_ids()
    assert len(data["pokemon"]) == len(arts) == 1025
    for pid, (types, stats, art, size) in data["pokemon"].items():
        assert 1 <= len(types) <= 2 and len(stats) == 6
        assert arts[pid] == art
        assert len(size) == 2 and min(size) > 0
