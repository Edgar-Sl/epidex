"""Cuentas en Supabase: calendario secreto y configuración del proyecto.

El servidor comprueba cada partida contra el calendario (``daily_answers``), así
que necesita saber la respuesta de cada día y modo. Este módulo la saca de lo
que genera ``python -m pipeline.build`` (``web/data/<modo>/schedule.json`` y sus
puzzles) y:

``python -m pipeline.supabase seed``
    Escribe ``supabase/daily_answers.sql`` para pegarlo en el SQL Editor.

``python -m pipeline.supabase calendar --ref <ref>``
    Sube solo el calendario (token en ``SUPABASE_ACCESS_TOKEN``). Hay que hacerlo
    cada vez que ``pipeline.build`` cambie días aún no jugados: si no, el servidor
    rechaza esas partidas («wrong puzzle») y no entran en la Pokédex de quien juega
    con cuenta (pasó el 2026-12-11).

``python -m pipeline.supabase setup --ref <ref> --token <token> [--google-id … --google-secret …]``
    Lo hace todo con la Management API de Supabase: crea las tablas
    (``supabase/schema.sql``), sube el calendario, configura el inicio de sesión
    (URLs de vuelta, Google) y escribe la URL y la clave pública en
    ``web/js/app/account-config.js``. Se puede repetir sin romper nada (por
    ejemplo, al ampliar el calendario con ``[schedule] end_date``).

El token es un *personal access token* (supabase.com/dashboard/account/tokens):
no se guarda en ningún sitio. Se puede pasar en ``SUPABASE_ACCESS_TOKEN``.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
API = "https://api.supabase.com/v1"
ROWS_PER_QUERY = 2500


def daily_answers(web_data_dir: Path) -> list[tuple[str, str, int, str, str]]:
    """(modo, fecha, número, puzzle, respuesta) de todos los días de todos los modos."""
    rows = []
    for schedule_path in sorted(web_data_dir.glob("*/schedule.json")):
        mode = schedule_path.parent.name
        schedule = json.loads(schedule_path.read_text(encoding="utf-8"))
        answers: dict[str, str] = {}
        for day in schedule["days"]:
            pid = day["puzzle"]
            if pid not in answers:
                puzzle = json.loads(
                    (schedule_path.parent / "puzzles" / f"{pid}.json").read_text(encoding="utf-8")
                )
                answers[pid] = str(puzzle["answer"])
            rows.append((mode, day["date"], int(day["number"]), pid, answers[pid]))
    return rows


def _safe(value: str) -> str:
    if not re.fullmatch(r"[\w-]+", value):
        raise ValueError(f"Valor inesperado en el calendario: {value!r}")
    return value


def daily_answers_sql(rows: list[tuple[str, str, int, str, str]]) -> list[str]:
    """Sentencias ``insert … on conflict do update`` (en trozos)."""
    statements = []
    for start in range(0, len(rows), ROWS_PER_QUERY):
        chunk = rows[start : start + ROWS_PER_QUERY]
        values = ",\n".join(
            f"('{_safe(m)}','{_safe(d)}',{n},'{_safe(p)}','{_safe(a)}')" for m, d, n, p, a in chunk
        )
        statements.append(
            "insert into public.daily_answers (mode, date, number, puzzle_id, answer) values\n"
            f"{values}\n"
            "on conflict (mode, date) do update set number = excluded.number, "
            "puzzle_id = excluded.puzzle_id, answer = excluded.answer;"
        )
    return statements


# ---- Management API ------------------------------------------------------------------


def _api(token: str, method: str, path: str, body: Any = None) -> Any:
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(
        f"{API}{path}",
        data=data,
        method=method,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "User-Agent": "epidex-setup",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            raw = response.read()
    except urllib.error.HTTPError as error:
        detail = error.read().decode(errors="replace")[:500]
        raise SystemExit(f"Supabase respondió {error.code} en {method} {path}: {detail}") from None
    return json.loads(raw) if raw else None


def run_sql(token: str, ref: str, sql: str) -> Any:
    """Ejecuta SQL en la base de datos del proyecto."""
    return _api(token, "POST", f"/projects/{ref}/database/query", {"query": sql})


def public_key(token: str, ref: str) -> str:
    """La clave pública del proyecto (la "anon" o la "publishable")."""
    keys = _api(token, "GET", f"/projects/{ref}/api-keys?reveal=true") or []
    for wanted in ("publishable", "anon"):
        for key in keys:
            if wanted in (key.get("type"), key.get("name")) and key.get("api_key"):
                return key["api_key"]
    raise SystemExit("No encuentro la clave pública (anon/publishable) del proyecto.")


def write_js_config(url: str, key: str, path: Path) -> None:
    """Pone la URL y la clave pública en ``account-config.js``."""
    text = path.read_text(encoding="utf-8")
    text = re.sub(r'url: ".*?"', f'url: "{url}"', text, count=1)
    text = re.sub(r'anonKey: ".*?"', f'anonKey: "{key}"', text, count=1)
    path.write_text(text, encoding="utf-8")


def _token(args: argparse.Namespace) -> str:
    token = args.token or os.environ.get("SUPABASE_ACCESS_TOKEN", "")
    if not token:
        raise SystemExit("Falta el token (--token o SUPABASE_ACCESS_TOKEN).")
    return token


def upload_calendar(token: str, ref: str) -> int:
    """Sube (o actualiza) el calendario secreto entero. Devuelve cuántos días."""
    rows = daily_answers(ROOT / "web" / "data")
    for statement in daily_answers_sql(rows):
        run_sql(token, ref, statement)
    return len(rows)


def setup(args: argparse.Namespace) -> None:
    """Configura el proyecto entero (tablas, calendario, inicio de sesión, clave)."""
    token = _token(args)
    ref = args.ref
    site = args.site.rstrip("/") + "/"

    print("1/4 Tablas y reglas (supabase/schema.sql)…")
    run_sql(token, ref, (ROOT / "supabase" / "schema.sql").read_text(encoding="utf-8"))

    print(f"2/4 Calendario secreto: {upload_calendar(token, ref)} días")

    print("3/4 Inicio de sesión…")
    auth: dict[str, Any] = {
        "site_url": site,
        "uri_allow_list": ",".join(
            [f"{site}**", "https://epidex.pages.dev/**", "http://localhost:8000/**", "http://127.0.0.1:8000/**"]
        ),
        "password_min_length": 6,
        "external_email_enabled": True,
    }
    if args.google_id and args.google_secret:
        auth |= {
            "external_google_enabled": True,
            "external_google_client_id": args.google_id,
            "external_google_secret": args.google_secret,
        }
    _api(token, "PATCH", f"/projects/{ref}/config/auth", auth)

    print("4/4 Clave pública -> web/js/app/account-config.js")
    write_js_config(
        f"https://{ref}.supabase.co",
        public_key(token, ref),
        ROOT / "web" / "js" / "app" / "account-config.js",
    )
    print("Listo. Callback para Google:", f"https://{ref}.supabase.co/auth/v1/callback")


def main(argv: list[str] | None = None) -> None:
    """Punto de entrada del comando."""
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("seed", help="Escribe supabase/daily_answers.sql")
    c = sub.add_parser("calendar", help="Sube solo el calendario secreto")
    c.add_argument("--ref", required=True, help="Id del proyecto (lo de antes de .supabase.co)")
    c.add_argument("--token", help="Personal access token (o SUPABASE_ACCESS_TOKEN)")
    s = sub.add_parser("setup", help="Configura el proyecto de Supabase entero")
    s.add_argument("--ref", required=True, help="Id del proyecto (lo de antes de .supabase.co)")
    s.add_argument("--token", help="Personal access token (o SUPABASE_ACCESS_TOKEN)")
    s.add_argument("--site", default="https://epidex.app/", help="URL pública del juego")
    s.add_argument("--google-id", help="Client ID de OAuth de Google")
    s.add_argument("--google-secret", help="Client secret de OAuth de Google")
    args = parser.parse_args(argv)

    if args.command == "seed":
        rows = daily_answers(ROOT / "web" / "data")
        out = ROOT / "supabase" / "daily_answers.sql"
        header = (
            "-- GENERADO por `python -m pipeline.supabase seed`: calendario secreto.\n"
            "-- Pégalo en el SQL Editor DESPUÉS de schema.sql.\n"
            "-- Vuelve a generarlo si cambia el calendario.\n"
        )
        out.write_text(header + "\n\n".join(daily_answers_sql(rows)) + "\n", encoding="utf-8")
        print(f"{out.relative_to(ROOT)}: {len(rows)} días")
    elif args.command == "calendar":
        print(f"Calendario subido: {upload_calendar(_token(args), args.ref)} días")
    else:
        setup(args)


if __name__ == "__main__":
    sys.exit(main())
