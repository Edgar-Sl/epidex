"""Tests del proveedor de imágenes (máscara, componentes, agujeros y trazado)."""

import numpy as np
import pytest
from PIL import Image

from pipeline.contour import signed_area
from pipeline.sources.image import (
    ImageProvider,
    close_mask,
    fill_holes,
    largest_component,
    otsu_threshold,
    trace_boundary,
)


def test_trazado_de_un_rectangulo_en_orden():
    mask = np.zeros((6, 7), bool)
    mask[1:4, 2:6] = True
    points = trace_boundary(mask)
    # Perímetro de un rectángulo de 4x3 píxeles: 10 píxeles de borde, sin repetir.
    assert len(points) == 10
    assert len({tuple(p) for p in points}) == 10
    assert points[0].tolist() == [2, 1]  # empieza por el más alto y a la izquierda


def test_trazado_sigue_entrantes():
    # Una "U": el borde debe entrar en la muesca.
    mask = np.ones((5, 5), bool)
    mask[0:3, 2] = False
    points = {tuple(p) for p in trace_boundary(mask)}
    assert (1.0, 2.0) in points and (3.0, 2.0) in points


def test_trazado_da_una_sola_vuelta_aunque_no_vuelva_al_estado_inicial():
    # Con el criterio de Jacob solo, esta figura (como Tapu Koko o Raichu) no
    # volvía nunca al estado inicial y el borde se recorría decenas de veces.
    mask = np.array(
        [[1, 1, 1, 1], [0, 1, 1, 0], [0, 0, 1, 1], [0, 0, 1, 1]], dtype=bool
    )
    points = trace_boundary(mask)
    pixels = {tuple(p) for p in points}
    assert len(points) <= 2 * len(pixels)  # una vuelta (algún píxel puente se pisa dos veces)
    edge = {(x, y) for y, x in zip(*np.nonzero(mask), strict=True)}
    assert pixels == edge  # todos los píxeles son borde aquí


def test_componente_mayor_y_agujeros():
    mask = np.zeros((10, 10), bool)
    mask[1:8, 1:8] = True
    mask[3:5, 3:5] = False  # agujero
    mask[9, 9] = True  # mota suelta
    main = largest_component(mask)
    assert not main[9, 9]
    filled = fill_holes(main)
    assert filled[3:5, 3:5].all()


def test_cierre_une_grietas_pequeñas():
    mask = np.zeros((9, 9), bool)
    mask[2:7, 2:7] = True
    mask[2:7, 4] = False  # grieta de un píxel
    assert close_mask(mask)[2:7, 4].all()


def test_otsu_separa_dos_niveles():
    gray = np.array([[20] * 10 + [220] * 10] * 4, dtype=float)
    assert 20 <= otsu_threshold(gray) < 220


def test_proveedor_con_png_transparente(tmp_path):
    rgba = np.zeros((60, 80, 4), np.uint8)
    rgba[10:50, 20:60] = (255, 0, 0, 255)
    Image.fromarray(rgba, "RGBA").save(tmp_path / "001.png")
    provider = ImageProvider(tmp_path)
    assert provider.available_ids() == ["001"]
    shape = provider.get_shape("001")
    width = np.ptp(shape.points[:, 0])
    height = np.ptp(shape.points[:, 1])
    assert width == pytest.approx(39) and height == pytest.approx(39)
    # El trazado va en sentido horario tal como se ve (área con signo negativo).
    assert signed_area(shape.points) < 0
    with pytest.raises(KeyError):
        provider.get_shape("999")


def test_iniciales_del_menu_en_los_verdes_del_lcd(tmp_path):
    from PIL import Image, ImageDraw

    from pipeline.art import LCD, STARTERS, export_menu_sprites

    raw = tmp_path / "raw"
    raw.mkdir()
    for ids in STARTERS.values():
        for pid in ids:
            im = Image.new("RGBA", (200, 200), (0, 0, 0, 0))
            ImageDraw.Draw(im).ellipse((40, 30, 160, 190), fill=(200, 80, 40, 255))
            im.save(raw / f"{pid}.png")
    paths = export_menu_sprites(raw, tmp_path / "menu")
    assert [p.stem for p in paths] == list(STARTERS)
    strip = Image.open(paths[0]).convert("RGBA")
    assert strip.height <= 64
    colors = {c[:3] for _, c in strip.getcolors(10_000) if c[3]}
    assert colors <= set(LCD) and (LCD[2] in colors)  # solo verdes, y con contorno


def test_agujeros_grandes_se_abren_y_los_pequenos_se_rellenan():
    from pipeline.sources.image import fill_holes, open_holes, trace_boundary

    yy, xx = np.mgrid[:80, :80]
    r = np.hypot(yy - 40, xx - 40)
    ring = (r < 35) & (r >= 15)  # un aro, como el llavero de Klefki
    ring[5:8, 38:41] = False  # y un agujerito que no importa
    ring[4:9, 37:42] &= ~((yy[4:9, 37:42] - 6) ** 2 + (xx[4:9, 37:42] - 39) ** 2 <= 2)
    out = open_holes(ring)
    assert not out[40, 40]  # el centro del aro sigue vacío...
    assert fill_holes(out).sum() == out.sum()  # ...pero ya no es un agujero: un solo contorno
    assert out.sum() >= ring.sum() - 40  # el corte es fino
    points = trace_boundary(out)
    # El contorno pasa por dentro del aro (rodea el agujero).
    assert (np.hypot(points[:, 1] - 40, points[:, 0] - 40) < 16).any()


def test_piezas_sueltas_se_unen_al_cuerpo():
    from pipeline.sources.image import _components, join_parts

    yy, xx = np.mgrid[:60, :100]
    body = np.hypot(yy - 30, xx - 25) < 18  # el cuerpo
    wing = np.hypot(yy - 30, xx - 80) < 10  # un ala suelta, como las de Iron Moth
    dust = (yy == 5) & (xx == 95)  # una mota: se descarta
    joined = join_parts(body | wing | dust)
    assert len(_components(joined)) == 1
    assert joined[30, 80] and not joined[5, 95]
    assert joined.sum() - (body | wing).sum() < 40  # el hilo es fino
