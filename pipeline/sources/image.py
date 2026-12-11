"""Proveedor de formas a partir de imágenes: ``<image_dir>/<id>.png`` -> contorno.

Por qué no basta con una convolución (Sobel, Laplaciano...): un filtro de bordes
devuelve *píxeles* de borde sin orden, y la DFT necesita un *camino* ordenado que
recorra el contorno. El procedimiento es:

1. Cargar la imagen y reducirla (el detalle fino no sobrevive a 64 círculos).
2. Máscara figura/fondo: transparencia (``alpha > 127``) o, si la imagen no
   tiene, umbral de Otsu sobre la luminancia.
3. Cierre morfológico (dilatar y erosionar) para unir huecos de 1-2 píxeles.
4. Quedarse con la componente conexa más grande y rellenar sus agujeros.
5. Trazar el borde exterior en orden (algoritmo de vecinos de Moore).
6. Invertir el eje *y* (en imágenes crece hacia abajo; ``Shape`` lo quiere hacia arriba).

Todo con numpy y Pillow, sin dependencias de visión artificial.
"""

from __future__ import annotations

from collections import deque
from pathlib import Path

import numpy as np

from pipeline.sources.base import Shape

MAX_SIDE = 256
# Agujeros que se conservan (ver open_holes): al menos este trozo del área de la
# figura y estos píxeles. Los más pequeños se rellenan.
HOLE_FRACTION = 0.02
HOLE_MIN_PX = 40
MAX_HOLES = 6
# Piezas sueltas que se unen al cuerpo (ver join_parts): al menos este trozo del total.
PART_FRACTION = 0.02
# Con cuántos círculos se mide el parecido al elegir qué agujeros abrir: de cuando
# ya se intuye (24) al dibujo completo (64).
SCORE_LEVELS = (24, 40, 64)
# Abrir un agujero más tiene que mejorar el parecido al menos esto (si no, mancha).
MIN_GAIN = 0.004
"""Lado máximo de la imagen reducida, en píxeles."""

# Vecinos de Moore en sentido horario (con y hacia abajo), empezando por el oeste.
_MOORE = [(-1, 0), (-1, -1), (0, -1), (1, -1), (1, 0), (1, 1), (0, 1), (-1, 1)]


# --------------------------------------------------------------------------- #
# Máscara
# --------------------------------------------------------------------------- #


def otsu_threshold(gray: np.ndarray) -> float:
    """Umbral de Otsu de una imagen en escala de grises (0-255)."""
    hist = np.bincount(gray.astype(np.uint8).ravel(), minlength=256).astype(float)
    total = hist.sum()
    levels = np.arange(256)
    weight_bg = np.cumsum(hist)
    weight_fg = total - weight_bg
    mean_bg = np.cumsum(hist * levels) / np.maximum(weight_bg, 1)
    mean_fg = ((hist * levels).sum() - np.cumsum(hist * levels)) / np.maximum(weight_fg, 1)
    between = weight_bg * weight_fg * (mean_bg - mean_fg) ** 2
    return float(np.argmax(between))


def load_mask(path: Path, max_side: int = MAX_SIDE) -> np.ndarray:
    """Máscara booleana (True = figura) de una imagen, reducida a ``max_side``."""
    from PIL import Image  # importación diferida: solo hace falta para imágenes

    with Image.open(path) as image:
        image = image.convert("RGBA")
        image.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
        rgba = np.asarray(image)
    alpha = rgba[..., 3]
    if alpha.min() < 250:  # tiene transparencia útil
        return alpha > 127
    gray = rgba[..., :3].astype(float) @ [0.299, 0.587, 0.114]
    mask = gray < otsu_threshold(gray)
    # Si "figura" ocupa más de la mitad, seguramente era el fondo: invertir.
    return ~mask if mask.mean() > 0.5 else mask


def _shift_any(mask: np.ndarray) -> np.ndarray:
    """Dilatación 3x3: True si algún vecino (o el propio píxel) es True."""
    padded = np.pad(mask, 1)
    out = np.zeros_like(mask)
    for dy in (0, 1, 2):
        for dx in (0, 1, 2):
            out |= padded[dy : dy + mask.shape[0], dx : dx + mask.shape[1]]
    return out


def close_mask(mask: np.ndarray, iterations: int = 1) -> np.ndarray:
    """Cierre morfológico: une huecos y grietas pequeñas sin engordar la figura."""
    out = mask
    for _ in range(iterations):
        out = _shift_any(out)
    for _ in range(iterations):
        out = ~_shift_any(~out)
    return out


def largest_component(mask: np.ndarray) -> np.ndarray:
    """Componente conexa (8-vecindad) más grande de la máscara."""
    labels = np.zeros(mask.shape, dtype=np.int32)
    height, width = mask.shape
    best_label, best_size, current = 0, 0, 0
    for y0, x0 in zip(*np.nonzero(mask), strict=True):
        if labels[y0, x0]:
            continue
        current += 1
        labels[y0, x0] = current
        queue, size = deque([(y0, x0)]), 0
        while queue:
            y, x = queue.popleft()
            size += 1
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    ny, nx = y + dy, x + dx
                    if 0 <= ny < height and 0 <= nx < width and mask[ny, nx] and not labels[ny, nx]:
                        labels[ny, nx] = current
                        queue.append((ny, nx))
        if size > best_size:
            best_label, best_size = current, size
    if best_label == 0:
        raise ValueError("La imagen no tiene ninguna figura.")
    return labels == best_label


def _components(mask: np.ndarray) -> list[np.ndarray]:
    """Piezas conexas (8-vecindad) de la máscara, de mayor a menor."""
    labels = np.zeros(mask.shape, dtype=np.int32)
    height, width = mask.shape
    parts = []
    for y0, x0 in zip(*np.nonzero(mask), strict=True):
        if labels[y0, x0]:
            continue
        labels[y0, x0] = len(parts) + 1
        queue, pixels = deque([(y0, x0)]), []
        while queue:
            y, x = queue.popleft()
            pixels.append((y, x))
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    ny, nx = y + dy, x + dx
                    inside = 0 <= ny < height and 0 <= nx < width
                    if inside and mask[ny, nx] and not labels[ny, nx]:
                        labels[ny, nx] = len(parts) + 1
                        queue.append((ny, nx))
        part = np.zeros(mask.shape, dtype=bool)
        part[tuple(np.array(pixels).T)] = True
        parts.append(part)
    return sorted(parts, key=lambda p: -int(p.sum()))


def _edge(mask: np.ndarray) -> np.ndarray:
    """Píxeles del borde de una figura, ``(N, 2)`` en ``(y, x)``."""
    inner = ~_shift_any(~mask)
    return np.argwhere(mask & ~inner)


def join_parts(mask: np.ndarray, min_fraction: float = PART_FRACTION) -> np.ndarray:
    """Une al cuerpo las piezas sueltas grandes con un hilo de 1 px.

    Un solo contorno no puede tener piezas separadas, y quedarse con la mayor dejaba
    a Iron Moth sin alas o a Weezing sin su gas. Con el hilo, el contorno va, rodea
    la pieza y vuelve. Las piezas pequeñas (motas, chispas) se descartan.
    """
    parts = _components(mask)
    if not parts:
        raise ValueError("La imagen no tiene ninguna figura.")
    body = parts[0].copy()
    total = mask.sum()
    for part in parts[1:]:
        if part.sum() < min_fraction * total:
            break
        a, b = _edge(body), _edge(part)
        # El par de puntos más cercano (con los bordes basta).
        d = ((a[:, None, :] - b[None, :, :]) ** 2).sum(axis=2)
        i, j = np.unravel_index(int(np.argmin(d)), d.shape)
        (y0, x0), (y1, x1) = a[i], b[j]
        steps = max(1, int(max(abs(y1 - y0), abs(x1 - x0))))
        for k in range(steps + 1):
            body[round(y0 + (y1 - y0) * k / steps), round(x0 + (x1 - x0) * k / steps)] = True
        body |= part
    return body


def fill_holes(mask: np.ndarray) -> np.ndarray:
    """Rellena los agujeros: todo el fondo no conectado con el borde pasa a figura."""
    padded = np.pad(~mask, 1, constant_values=True)
    outside = np.zeros_like(padded)
    outside[0, 0] = True
    queue = deque([(0, 0)])
    height, width = padded.shape
    while queue:
        y, x = queue.popleft()
        for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
            if 0 <= ny < height and 0 <= nx < width and padded[ny, nx] and not outside[ny, nx]:
                outside[ny, nx] = True
                queue.append((ny, nx))
    return ~outside[1:-1, 1:-1]


def _holes(mask: np.ndarray) -> tuple[np.ndarray, list[np.ndarray]]:
    """Fondo conectado con el exterior y cada agujero (máscaras) de una figura."""
    background = ~mask
    height, width = mask.shape
    labels = np.zeros(mask.shape, dtype=np.int32)
    outside = np.zeros(mask.shape, dtype=bool)
    holes = []
    current = 0
    for y0, x0 in zip(*np.nonzero(background), strict=True):
        if labels[y0, x0]:
            continue
        current += 1
        labels[y0, x0] = current
        queue, pixels, edge = deque([(y0, x0)]), [], False
        while queue:
            y, x = queue.popleft()
            pixels.append((y, x))
            edge |= y in (0, height - 1) or x in (0, width - 1)
            for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                inside = 0 <= ny < height and 0 <= nx < width
                if inside and background[ny, nx] and not labels[ny, nx]:
                    labels[ny, nx] = current
                    queue.append((ny, nx))
        ys, xs = np.array(pixels).T
        if edge:
            outside[ys, xs] = True
        else:
            hole = np.zeros(mask.shape, dtype=bool)
            hole[ys, xs] = True
            holes.append(hole)
    return outside, holes


def open_holes(
    mask: np.ndarray, min_fraction: float = HOLE_FRACTION, limit: int = MAX_HOLES
) -> np.ndarray:
    """Abre los agujeros grandes con un corte recto de 1 px hasta el exterior.

    Un solo contorno no puede tener agujeros, y rellenarlos convertía a Klefki (un
    llavero) o a Hoopa (sus aros) en manchas. Con el corte, el contorno entra,
    rodea el agujero en sentido contrario y sale: al rellenar, el agujero queda
    vacío. Se elige el corte más corto (en horizontal o vertical). Se abren como
    mucho ``limit``, de mayor a menor; el resto, y los pequeños, se rellenan.
    """
    out = mask.copy()
    min_area = max(HOLE_MIN_PX, min_fraction * mask.sum())
    opened = 0
    while opened < limit:
        outside, holes = _holes(out)
        holes = [h for h in holes if h.sum() >= min_area]
        if not holes:
            break
        hole = max(holes, key=np.sum)
        best = None
        for y, x in zip(*np.nonzero(hole), strict=True):
            for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                path = []
                ny, nx = y + dy, x + dx
                while 0 <= ny < out.shape[0] and 0 <= nx < out.shape[1] and not outside[ny, nx]:
                    if out[ny, nx]:
                        path.append((ny, nx))
                    ny, nx = ny + dy, nx + dx
                if not (0 <= ny < out.shape[0] and 0 <= nx < out.shape[1]):
                    continue  # llegó al borde de la imagen sin tocar el fondo exterior
                if best is None or len(path) < len(best):
                    best = path
        if not best:
            break
        cut = out.copy()
        cut[tuple(np.array(best).T)] = False
        # Si el corte parte la figura en dos, no vale: ese agujero se rellena.
        if largest_component(cut).sum() < 0.98 * cut.sum():
            out |= hole
            continue
        out = cut
        opened += 1
    return fill_holes(out)


def fill_small_holes(mask: np.ndarray, min_fraction: float = HOLE_FRACTION) -> np.ndarray:
    """La figura con los agujeros pequeños rellenos y los grandes tal cual."""
    min_area = max(HOLE_MIN_PX, min_fraction * mask.sum())
    out = mask.copy()
    for hole in _holes(mask)[1]:
        if hole.sum() < min_area:
            out |= hole
    return out


def count_holes(mask: np.ndarray, min_fraction: float = HOLE_FRACTION) -> int:
    """Cuántos agujeros podría abrir ``open_holes``."""
    min_area = max(HOLE_MIN_PX, min_fraction * mask.sum())
    return sum(1 for h in _holes(mask)[1] if h.sum() >= min_area)


def _fourier_mask(points: np.ndarray, shape: tuple[int, int], circles: int) -> np.ndarray:
    """Lo que dibuja el juego con ``circles`` círculos, relleno, en píxeles."""
    from PIL import Image, ImageDraw

    from pipeline.contour import ensure_clockwise, resample_arclength
    from pipeline.fourier import dft, reconstruct, to_complex

    z = to_complex(resample_arclength(ensure_clockwise(points), 1024))
    curve = reconstruct(dft(z), circles, 2048)
    image = Image.new("1", (shape[1], shape[0]), 0)
    ImageDraw.Draw(image).polygon(list(zip(curve.real, curve.imag, strict=True)), fill=1)
    return np.asarray(image, dtype=bool)


def likeness(
    target: np.ndarray, points: np.ndarray, levels: tuple[int, ...] = SCORE_LEVELS
) -> float:
    """Parecido (IoU medio) entre la silueta real y lo que dibuja el juego."""
    scores = []
    for circles in levels:
        drawn = _fourier_mask(points, target.shape, circles)
        scores.append((drawn & target).sum() / max(1, (drawn | target).sum()))
    return float(np.mean(scores))


# --------------------------------------------------------------------------- #
# Contorno
# --------------------------------------------------------------------------- #


def trace_boundary(mask: np.ndarray) -> np.ndarray:
    """Borde exterior de una figura conexa sin agujeros, en orden (vecinos de Moore).

    Los agujeros abiertos con ``open_holes`` cuentan como exterior: el borde entra
    por el corte y los rodea.

    Returns:
        Array ``(N, 2)`` de coordenadas ``(x, y)`` de píxel, con y hacia abajo.
    """
    padded = np.pad(mask, 1)
    ys, xs = np.nonzero(padded)
    order = np.lexsort((xs, ys))  # el más alto y, a igualdad, el más a la izquierda
    start = (int(xs[order[0]]), int(ys[order[0]]))
    # El vecino del oeste es fondo (start es el primero de su fila): punto de retroceso.
    start_back = (start[0] - 1, start[1])

    boundary = [start]
    current, back = start, start_back
    # Estado del recorrido -> posición en `boundary`. El recorrido es determinista:
    # en cuanto un estado se repite, el contorno es periódico desde ahí. El criterio
    # de Jacob (volver al estado inicial) no basta: con algunas formas (puentes de un
    # píxel junto al inicio) el estado inicial no vuelve nunca y el borde se daba
    # cientos de vueltas hasta el tope de pasos (Tapu Koko, Raichu, Palkia...).
    seen = {(current, back): 0}
    for _ in range(4 * padded.size):
        # Recorre los vecinos de `current` en sentido horario empezando tras `back`.
        first = _MOORE.index((back[0] - current[0], back[1] - current[1]))
        previous = back
        for k in range(1, 9):
            dx, dy = _MOORE[(first + k) % 8]
            candidate = (current[0] + dx, current[1] + dy)
            if padded[candidate[1], candidate[0]]:
                current, back = candidate, previous
                break
            previous = candidate
        else:
            break  # píxel aislado: el contorno es un punto
        state = (current, back)
        if state in seen:
            # Una vuelta exacta: lo anterior al ciclo (si lo hay) era un tramo de entrada.
            boundary = boundary[seen[state] :]
            break
        seen[state] = len(boundary)
        boundary.append(current)
    return np.array(boundary, dtype=float) - 1.0  # quitar el relleno


def image_contour(path: Path, max_side: int = MAX_SIDE) -> np.ndarray:
    """Contorno ordenado de la figura principal de una imagen, con y hacia arriba."""
    figure = join_parts(close_mask(load_mask(path, max_side)))
    # Qué agujeros abrir: se prueba con 0, 1, 2... (de mayor a menor) y se queda el
    # dibujo que más se parece a la silueta real. Abrirlos todos convertía a algunos
    # (Glameow, Ambipom) en un amasijo de tiras; no abrir ninguno, a Klefki en mancha.
    n_holes = min(MAX_HOLES, count_holes(figure))
    if not n_holes:
        points = trace_boundary(fill_holes(figure))
        points[:, 1] = -points[:, 1]
        return points
    target = fill_small_holes(figure)  # la silueta real, con sus agujeros grandes
    best, best_score = None, -1.0
    for limit in range(n_holes + 1):
        points = trace_boundary(open_holes(figure, limit=limit))
        score = likeness(target, points)
        if best is None or score > best_score + MIN_GAIN:
            best, best_score = points, score
    best[:, 1] = -best[:, 1]
    return best


# --------------------------------------------------------------------------- #
# Proveedor
# --------------------------------------------------------------------------- #


class ImageProvider:
    """Convierte imágenes ``<image_dir>/<id>.png`` en contornos."""

    def __init__(self, image_dir: Path, max_side: int = MAX_SIDE) -> None:
        """Guarda la carpeta de imágenes.

        Args:
            image_dir: Carpeta con un archivo PNG por elemento.
            max_side: Lado máximo al que se reduce cada imagen antes de trazar.
        """
        self.image_dir = Path(image_dir)
        self.max_side = max_side

    def available_ids(self) -> list[str]:
        """Devuelve los nombres (sin extensión) de las imágenes PNG de la carpeta."""
        return sorted(p.stem for p in self.image_dir.glob("*.png"))

    def get_shape(self, item_id: str) -> Shape:
        """Contorno de la imagen ``<image_dir>/<item_id>.png``.

        Raises:
            KeyError: Si no existe la imagen.
        """
        path = self.image_dir / f"{item_id}.png"
        if not path.exists():
            raise KeyError(f"No hay imagen para {item_id!r} en {self.image_dir}")
        return Shape(id=item_id, points=image_contour(path, self.max_side), source="image")
