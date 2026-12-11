"""Exporta el arte de cada puzzle para la revelación final ("¡Es Pikachu!").

Uso::

    python -m pipeline.art        # después de python -m pipeline.build

Escribe ``web/data/<colección>/art/<id del puzzle>.webp``. El nombre es el id
opaco del puzzle (un hash), así que mirar las peticiones de red no desvela la
respuesta antes de tiempo: el navegador solo pide la imagen al acabar.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path

from pipeline.cli import build_parser, setup_logging
from pipeline.config import load_collection, load_settings

logger = logging.getLogger(__name__)

SIZE = 320
QUALITY = 82

# Iniciales de cada región, para las tarjetas del menú (quien no sepa qué es
# «Johto» reconoce a Chikorita, Cyndaquil y Totodile).
STARTERS = {
    "gen1": ("001", "004", "007"),
    "gen2": ("152", "155", "158"),
    "gen3": ("252", "255", "258"),
    "gen4": ("387", "390", "393"),
    "gen5": ("495", "498", "501"),
    "gen6": ("650", "653", "656"),
    "gen7": ("722", "725", "728"),
    "gen8": ("810", "813", "816"),
    "gen9": ("906", "909", "912"),
}
# Los verdes de la ventanita LCD (css/tokens.css: --lcd-1, --lcd-2, --lcd-3).
LCD = ((0x9B, 0xBC, 0x0F), (0x30, 0x62, 0x30), (0x0F, 0x38, 0x0F))
SPRITE = 64  # px de lado: se ven a ~26 px de CSS (nítidos en pantallas de móvil, ×2,5)
GAP = 6


def lcd_sprite(image: Path, size: int = SPRITE):
    """Miniatura pixelada con los tres verdes del LCD y contorno oscuro."""
    from PIL import Image, ImageFilter, ImageOps

    with Image.open(image) as im:
        im = im.convert("RGBA")
        im = im.crop(im.getchannel("A").point(lambda a: 255 if a > 16 else 0).getbbox())
        im.thumbnail((size - 4, size - 4), Image.Resampling.LANCZOS)
    im = ImageOps.expand(im, 2)  # aire: que el contorno no se corte en el borde
    alpha = im.getchannel("A").point(lambda a: 255 if a >= 110 else 0)
    # El borde de la figura, en la tinta más oscura: sin él, se pierde en el fondo.
    edge = alpha.filter(ImageFilter.MinFilter(5))  # 2 px
    # Tres tonos según la luz, y sin píxeles sueltos (salían manchas).
    lum = im.convert("L").point(lambda v: 0 if v < 60 else 128 if v < 125 else 255)
    lum = lum.filter(ImageFilter.ModeFilter(5))
    out = Image.new("RGBA", im.size, (0, 0, 0, 0))
    px, a, e, tones = out.load(), alpha.load(), edge.load(), lum.load()
    for y in range(im.height):
        for x in range(im.width):
            if not a[x, y]:
                continue
            tone = 2 if not e[x, y] else {0: 2, 128: 1}.get(tones[x, y], 0)
            px[x, y] = (*LCD[tone], 255)
    return out


def export_menu_sprites(raw_dir: Path, dest_dir: Path) -> list[Path]:
    """Una tira PNG por región con sus tres iniciales: ``menu/<gen>.png``."""
    from PIL import Image

    dest_dir.mkdir(parents=True, exist_ok=True)
    written = []
    for cid, ids in STARTERS.items():
        sprites = [lcd_sprite(raw_dir / f"{pid}.png") for pid in ids]
        # Juntos según su ancho real (no en huecos fijos): en móvil, donde la tira
        # se encoge para caber, así salen más grandes.
        width = sum(sp.width for sp in sprites) + GAP * (len(sprites) - 1)
        height = max(sp.height for sp in sprites)
        strip = Image.new("RGBA", (width, height), (0, 0, 0, 0))
        x = 0
        for sprite in sprites:
            strip.alpha_composite(sprite, (x, height - sprite.height))  # apoyados abajo
            x += sprite.width + GAP
        path = dest_dir / f"{cid}.png"
        strip.save(path, optimize=True)
        written.append(path)
    return written


def export_art(image: Path, dest: Path, size: int = SIZE) -> int:
    """Reduce una imagen a ``size`` px de lado como máximo y la guarda en WebP."""
    from PIL import Image

    with Image.open(image) as im:
        im = im.convert("RGBA")
        im.thumbnail((size, size), Image.Resampling.LANCZOS)
        dest.parent.mkdir(parents=True, exist_ok=True)
        im.save(dest, "WEBP", quality=QUALITY, method=6)
    size = dest.stat().st_size
    if size == 0:  # ya pasó con una exportación cortada: mejor fallar que publicar vacío
        raise OSError(f"Arte vacío tras exportar {image} -> {dest}")
    return size


def main(argv: list[str] | None = None) -> None:
    """Punto de entrada del comando."""
    parser = build_parser("Exporta el arte de revelación de cada puzzle.")
    args = parser.parse_args(argv)
    setup_logging(args.verbose)
    settings = load_settings(args.config)

    for path in sorted(settings.collections_dir.glob("*.json")):
        collection = load_collection(path)
        image_dir = collection.provider.get("image_dir")
        if collection.provider.get("type") != "image" or not image_dir:
            continue
        out = settings.web_data_dir / collection.id
        art_dir = out / "art"
        for old in art_dir.glob("*.webp"):
            old.unlink()
        total = 0
        for puzzle_file in sorted((out / "puzzles").glob("*.json")):
            puzzle = json.loads(puzzle_file.read_text(encoding="utf-8"))
            source = settings.root / image_dir / f"{puzzle['answer']}.png"
            total += export_art(source, art_dir / f"{puzzle['id']}.webp")
        logger.info("%s: arte exportado a %s (%.1f MB).", collection.id, art_dir, total / 1e6)

    raw = settings.root / "data" / "raw" / "pokemon"
    if raw.is_dir():
        sprites = export_menu_sprites(raw, settings.web_data_dir / "menu")
        logger.info("Iniciales del menú: %d tiras.", len(sprites))


if __name__ == "__main__":
    main()
