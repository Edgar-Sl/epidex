"""Páginas HTML, ``robots.txt`` y ``sitemap.xml`` a partir de ``site/page.html``.

Hay una página por idioma, con su título, descripción, texto e imagen para
compartir, para que los buscadores y las vistas previas de WhatsApp/X muestren
lo correcto. El primer idioma va en la raíz y los demás en su carpeta::

    web/index.html      -> inglés
    web/es/index.html   -> español (con <base href="../">: comparte CSS, JS y datos)

Y, si existe ``site/legal.json``, una página de aviso legal y privacidad por
idioma (``web/legal/``, ``web/es/legal/``) con los datos de ``[site.legal]``.

Los textos están en ``site/strings.json``. Lo que depende del dominio (URL
canónica, ``hreflang``, ``og:url``, sitemap) solo se genera si ``[site] url``
está definido en ``config.toml``.
"""

from __future__ import annotations

import datetime
import html
import json
import logging
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

logger = logging.getLogger(__name__)

DEFAULT_LEVELS = (2, 4, 8, 16, 32, 64)


@dataclass(frozen=True)
class LegalSettings:
    """Bloque ``[site.legal]``: quién responde de la web (aviso legal y privacidad)."""

    owner: str = ""  # nombre del titular
    email: str = ""  # contacto para retiradas de contenido y protección de datos
    nif: str = ""  # opcional (obligatorio en España si hay actividad económica)
    address: str = ""  # opcional; con el correo suele bastar para un particular
    ads: bool = False  # si la web muestra anuncios (cambia el texto de privacidad)
    updated: str = ""  # fecha de la última revisión del texto

    @classmethod
    def from_config(cls, raw: dict[str, Any]) -> LegalSettings:
        """Lee el bloque ``[site.legal]``."""
        return cls(
            owner=str(raw.get("owner", "")),
            email=str(raw.get("email", "")),
            nif=str(raw.get("nif", "")),
            address=str(raw.get("address", "")),
            ads=bool(raw.get("ads", False)),
            updated=str(raw.get("updated", "")),
        )

    def missing(self) -> list[str]:
        """Datos imprescindibles sin rellenar."""
        return [key for key in ("owner", "email") if not getattr(self, key)]


@dataclass(frozen=True)
class SiteSettings:
    """Bloque ``[site]`` de ``config.toml``."""

    name: str = "Epidex"
    url: str = ""  # p. ej. "https://ejemplo.com/" (con / final); vacío = aún sin dominio
    languages: tuple[str, ...] = ("en", "es")  # el primero va en la raíz
    goatcounter: str = ""  # código de GoatCounter (analítica sin cookies); vacío = sin analítica
    donate_url: str = ""  # enlace de donaciones (Ko-fi...); vacío = sin bloque «Apoya al creador»
    adsense: str = ""  # ID de editor de AdSense ("ca-pub-…"); vacío = sin anuncios
    ad_slot_side: str = ""  # bloque vertical de los lados (escritorio); vacío = sin él
    ad_slot_bottom: str = ""  # bloque horizontal bajo la Pokédex; vacío = sin él
    legal: LegalSettings = field(default_factory=LegalSettings)

    @classmethod
    def from_config(cls, raw: dict[str, Any]) -> SiteSettings:
        """Lee el bloque ``[site]`` (las claves que no son de aquí se ignoran)."""
        return cls(
            name=str(raw.get("name", cls.name)),
            url=str(raw.get("url", "")),
            languages=tuple(str(lang) for lang in raw.get("languages", cls.languages)),
            goatcounter=str(raw.get("goatcounter", "")),
            donate_url=str(raw.get("donate_url", "")),
            adsense=_adsense_id(str(raw.get("adsense", ""))),
            ad_slot_side=_ad_slot(raw.get("ad_slot_side", "")),
            ad_slot_bottom=_ad_slot(raw.get("ad_slot_bottom", "")),
            legal=LegalSettings.from_config(raw.get("legal", {})),
        )

    @property
    def ads(self) -> bool:
        """¿Hay anuncios? (con AdSense configurado, o marcado a mano en ``[site.legal]``)."""
        return bool(self.adsense) or self.legal.ads

    def path(self, lang: str) -> str:
        """Carpeta de la página de un idioma ("" para el principal, "es/"...)."""
        return "" if lang == self.languages[0] else f"{lang}/"

    def absolute(self, path: str) -> str:
        """URL absoluta de una ruta del sitio (o la ruta tal cual si no hay dominio)."""
        return f"{self.url.rstrip('/')}/{path}" if self.url else path


def load_strings(path: Path) -> dict[str, dict[str, Any]]:
    """Textos de la plantilla por idioma (``site/strings.json``)."""
    data = json.loads(path.read_text(encoding="utf-8"))
    return {k: v for k, v in data.items() if not k.startswith("_")}


def json_ld(site: SiteSettings, lang: str, texts: dict[str, Any]) -> str:
    """Datos estructurados (schema.org) del juego."""
    game: dict[str, Any] = {
        "@context": "https://schema.org",
        "@type": "VideoGame",
        "name": site.name,
        "description": texts["description"],
        "genre": texts.get("genre", ["Puzzle"]),
        "inLanguage": lang,
        "isAccessibleForFree": True,
        "playMode": "SinglePlayer",
        "applicationCategory": "Game",
        "operatingSystem": "Web",
        "gamePlatform": texts.get("platform", "Web"),
        "offers": {"@type": "Offer", "price": "0", "priceCurrency": "EUR"},
    }
    data: dict[str, Any] = game
    if site.url:
        url = site.absolute(site.path(lang))
        home = site.absolute("")
        game["url"] = url
        game["image"] = site.absolute("icon-512.png")
        # WebSite: el nombre que Google pone encima del resultado («Epidex» y no
        # «epidex.app»). Organization: el logo. El icono del resultado es el favicon.
        data = {
            "@context": "https://schema.org",
            "@graph": [
                {
                    "@type": "WebSite",
                    "@id": f"{home}#website",
                    "name": site.name,
                    "alternateName": [site.url.split("//", 1)[-1].rstrip("/")],
                    "url": home,
                    "inLanguage": list(site.languages),
                },
                {
                    "@type": "Organization",
                    "@id": f"{home}#organization",
                    "name": site.name,
                    "url": home,
                    "logo": site.absolute("icon-512.png"),
                    **({"sameAs": [site.donate_url]} if site.donate_url else {}),
                },
                {k: v for k, v in game.items() if k != "@context"},
            ],
        }
    return json.dumps(data, ensure_ascii=False).replace("</", "<\\/")


ADSENSE_ID = re.compile(r"^ca-pub-\d{10,20}$")


def _adsense_id(value: str) -> str:
    """Normaliza el ID de editor ("pub-123…" o "ca-pub-123…"); vacío si no es válido."""
    value = value.strip()
    if value.startswith("pub-"):
        value = f"ca-{value}"
    if value and not ADSENSE_ID.match(value):
        logger.warning("[site] adsense no parece un ID de editor (ca-pub-…): se ignora.")
        return ""
    return value


def _ad_slot(value: Any) -> str:
    """Número de un bloque de anuncios (``data-ad-slot``); vacío si no lo es."""
    value = str(value).strip()
    if value and not value.isdigit():
        logger.warning("[site] ad_slot_* debe ser el número del bloque (data-ad-slot): se ignora.")
        return ""
    return value


def _ad_unit(site: SiteSettings, slot: str, style: str, extra: str = "") -> str:
    return (
        f'<ins class="adsbygoogle" style="{style}" data-ad-client="{site.adsense}" '
        f'data-ad-slot="{slot}"{extra}></ins>'
    )


def ad_slots(site: SiteSettings, texts: dict[str, Any]) -> dict[str, str]:
    """Huecos fijos para anuncios, que nunca tapan el juego.

    Siguen las normas de AdSense sobre anuncios fijos: como mucho uno fijo a la vista,
    vertical, de ≤ 300 px de ancho y solo en escritorio (en móvil, ninguno fijo).

    - ``ads_rails``: uno vertical fijo a la derecha, solo en pantallas anchas (la
      Pokédex se aparta para dejarle sitio, ver ``ui/fit.js``).
    - ``ads_top``: un 320×50 arriba del todo, solo en móvil, dentro de la página.
    - ``ads_bottom``: uno horizontal bajo la Pokédex, al hacer scroll.
    - ``ads_hub`` / ``ads_battle``: uno horizontal al pie del menú de combate y otro
      bajo el tablero del duelo, apartado de los botones. Van en diálogos cerrados
      al cargar: se piden al abrirlos por primera vez.

    Si Google no tiene anuncio que poner, el hueco se esconde (CSS). Los huecos que
    no se ven en esa pantalla se quitan antes de pedir anuncios.
    """
    out = {
        "ads_rails": "",
        "ads_top": "",
        "ads_bottom": "",
        "ads_hub": "",
        "ads_battle": "",
        "ads_push": "",
    }
    if not site.adsense:
        return out
    label = html.escape(texts.get("ad_label", "Ad"))
    units = 0
    if site.ad_slot_side:
        unit = _ad_unit(site, site.ad_slot_side, "display:inline-block;width:160px;height:600px")
        out["ads_rails"] = f'<aside class="ad-rail" data-label="{label}">{unit}</aside>'
        units += 1
    if site.ad_slot_bottom:
        unit = _ad_unit(
            site,
            site.ad_slot_bottom,
            "display:block",
            ' data-ad-format="horizontal" data-full-width-responsive="true"',
        )
        out["ads_bottom"] = f'<aside class="ad-bottom" data-label="{label}">{unit}</aside>'
        top = _ad_unit(site, site.ad_slot_bottom, "display:inline-block;width:320px;height:50px")
        out["ads_top"] = f'<aside class="ad-top" data-label="{label}">{top}</aside>'
        wide = _ad_unit(
            site,
            site.ad_slot_bottom,
            "display:block;width:100%;height:50px",
            ' data-ad-format="horizontal"',
        )
        hub = "ad-battle ad-battle--hub"
        out["ads_hub"] = f'<aside class="{hub}" data-label="{label}">{wide}</aside>'
        out["ads_battle"] = f'<aside class="ad-battle" data-label="{label}">{wide}</aside>'
        units += 2
    if units:
        # Los huecos que no se ven en esta pantalla (el lateral en móvil, el de arriba
        # en escritorio) se quitan; push({}) rellena los <ins> que quedan, en orden.
        out["ads_push"] = (
            "<script>(() => {"
            "const push = () => (window.adsbygoogle = window.adsbygoogle || []).push({});"
            # Solo los nuestros (<aside> > <ins>): AdSense mete los suyos sueltos en
            # <body> (adsbygoogle-noablate, ocultos) y, si su script corría antes que
            # este (página desde caché), «quitar el padre» borraba el <body> entero:
            # pantalla amarilla en Chrome para Android.
            "document.querySelectorAll('aside > ins.adsbygoogle').forEach((ins) => {"
            # En un diálogo (combate): se pide al abrirlo por primera vez.
            "const d = ins.closest('dialog');"
            "if (d) return new MutationObserver((m, o) => {"
            "if (d.open) {o.disconnect(); requestAnimationFrame(push);}"
            "}).observe(d, {attributes: true, attributeFilter: ['open']});"
            "if (!ins.getClientRects().length) return ins.parentElement.remove();"
            "push();"
            "});})();</script>"
        )
    return out


def adsense_tag(site: SiteSettings) -> str:
    """Script de AdSense, o nada.

    Los anuncios van en huecos fijos (``ad_slots``); los automáticos conviene
    tenerlos desactivados en AdSense (el ancla y la viñeta tapan el juego).
    """
    if not site.adsense:
        return ""
    return (
        '<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js'
        f'?client={site.adsense}" crossorigin="anonymous"></script>'
    )


def ads_txt(site: SiteSettings) -> str:
    """``ads.txt``: declara quién puede vender anuncios en este dominio."""
    return f"google.com, {site.adsense.removeprefix('ca-')}, DIRECT, f08c47fec0942fa0\n"


def analytics_tag(site: SiteSettings) -> str:
    """Script de GoatCounter (sin cookies, no necesita aviso) o nada."""
    if not site.goatcounter:
        return ""
    code = html.escape(site.goatcounter)
    return (
        f'<script data-goatcounter="https://{code}.goatcounter.com/count" '
        'async src="https://gc.zgo.at/count.js"></script>'
    )


def donate_box(site: SiteSettings, texts: dict[str, Any]) -> str:
    """Bloque «Apoya al creador» de la pantalla de resultado, o nada sin ``donate_url``."""
    if not site.donate_url:
        return ""
    url = html.escape(site.donate_url)
    return (
        '<div class="donate-box">'
        f'<p class="donate-text">{texts["donate_text"]}</p>'
        f'<a id="donate" class="share-pill donate-btn" href="{url}" target="_blank" '
        f'rel="noopener">☕ <span>{texts["donate_btn"]}</span></a>'
        "</div>"
    )


# En el móvil, a veces la respuesta se queda colgada a medias (p. ej. tras el <head>:
# solo se ve el fondo amarillo, sin rayas ni Pokédex, hasta recargar a mano). Si la
# página sigue cargando y en STALL_MS no ha llegado nada (ni HTML nuevo ni ningún
# archivo), se recarga. Una conexión lenta que avanza no se toca.
STALL_MS = 3000
# Al tocar un enlace propio: si en NAV_RETRY_MS no se ha ido de la página (la
# petición ni empezó a llegar), se vuelve a pedir.
NAV_RETRY_MS = 4000
CSS_STALL_MS = 20000  # con una hoja de estilos aún bajando: red lenta, no atasco
# Reintentos por dirección en 2 minutos (luego se deja, para no recargar sin fin).
RETRIES = 3


def boot_script(site: SiteSettings, lang: str, versions: dict[str, str] | None = None) -> str:
    """Script en línea que va al principio del ``<head>``, antes que nada más.

    - Vigila que la página llegue entera (``STALL_MS``) y que los enlaces propios
      naveguen (``NAV_RETRY_MS``): si algo se queda colgado, lo vuelve a pedir. Como
      mucho ``RETRIES`` veces en 2 minutos por dirección (``sessionStorage``): nunca
      en bucle. También recarga si una hoja de estilos no ha llegado.
    - En la página del idioma principal, primera visita con el navegador en otro
      idioma: salta a esa versión ya, sin descargar antes el juego en inglés.
      (``js/app/i18n.js`` hace lo mismo; esto solo lo adelanta.)
    - Empieza a descargar los datos que va a pedir el juego (índice de modos y,
      con ``?modo=``, su calendario y sus respuestas) a la vez que el JS, en vez
      de esperar a que este arranque.
    """
    redirect = ""
    if lang == site.languages[0] and len(site.languages) > 1:
        langs = json.dumps(list(site.languages))
        # Con dominio, a la ruta absoluta ("/es/"): relativa ("es/"), si esta página
        # se abría desde otra ruta (/en/...), saltaba sin fin a /en/es/es/...
        root = json.dumps(urlsplit(site.url).path or "/" if site.url else "")
        redirect = (
            f"var L={langs},w=null;"
            'try{w=localStorage.getItem("epidex:lang")}catch(e){}'
            "if(L.indexOf(w)<0){w=null;var n=navigator.languages||[navigator.language];"
            "for(var i=0;i<n.length&&!w;i++){var c=String(n[i]).slice(0,2).toLowerCase();"
            "if(L.indexOf(c)>=0)w=c}}"
            f"if(w&&w!==L[0]){{location.replace({root}+w+'/'+location.search+location.hash);return}}"
        )
    supabase = versioned("vendor/supabase.js", versions)
    watchdog = (
        # again(u): ¿se puede volver a pedir u? Hasta RETRIES veces en 2 minutos: si el
        # reintento también se atasca, hay otro (con uno solo se quedaba amarilla).
        "var K='epidex:stall';function again(u){try{var n=Date.now(),"
        "r=JSON.parse(sessionStorage.getItem(K)||'null');if(!r||r.u!==u||!r.l)r={u:u,l:[]};"
        "r.l=r.l.filter(function(x){return n-x<120000});"
        f"if(r.l.length>={RETRIES})return false;r.l.push(n);"
        "sessionStorage.setItem(K,JSON.stringify(r));return true}catch(e){return false}}"
        # Una hoja de estilos que no ha llegado (la página se ve «sin CSS»): recarga.
        "addEventListener('DOMContentLoaded',function(){"
        "var l=document.querySelectorAll('link[rel=stylesheet]');"
        # (si falla, Chrome deja una hoja vacía: sin reglas)
        "for(var i=0;i<l.length;i++){var c=0;try{c=l[i].sheet.cssRules.length}catch(e){}"
        "if(!c){if(again(location.href))location.reload();return}}});"
        # Carga parada: mientras llega la página, ni elementos nuevos ni archivos propios
        # terminados en STALL_MS. Solo cuentan los del propio sitio: los anuncios cargan
        # cosas sin parar y hacían creer que avanzaba (se quedaba amarilla con rayas).
        # Si aún falta alguna hoja de estilos, puede ser red lenta y no atasco (con poca
        # cobertura una hoja tarda más de STALL_MS y recargaba sin motivo): se espera
        # hasta CSS_STALL_MS.
        "var g='',q=0,iv=setInterval(function(){"
        "if(document.readyState!=='loading'){clearInterval(iv);return}"
        "var r=performance.getEntriesByType('resource'),o=0;"
        "for(var i=0;i<r.length;i++)if(r[i].name.indexOf(location.origin+'/')===0)o++;"
        "var s=document.getElementsByTagName('*').length+':'+o;"
        "if(s!==g){g=s;q=0;return}"
        "var c=document.querySelectorAll('link[rel=stylesheet]'),m=" + str(STALL_MS) + ";"
        f"for(i=0;i<c.length;i++)if(!c[i].sheet)m={CSS_STALL_MS};"
        "if((q+=500)>=m){clearInterval(iv);if(again(location.href))location.reload()}"
        "},500);"
        # Enlaces propios sin anuncio viñeta de AdSense: Google intercepta el toque,
        # añade #google_vignette y, sin anuncio que poner (p. ej. en revisión), en
        # Chrome para Android la página se quedaba amarilla. Se marca el enlace al
        # empezar a tocarlo, antes de que el clic llegue a AdSense.
        "addEventListener('pointerdown',function(e){"
        "var a=e.target&&e.target.closest&&e.target.closest('a[href]');"
        "if(a&&a.origin===location.origin){a.setAttribute('data-google-vignette','false');"
        "a.setAttribute('data-google-interstitial','false')}},true);"
        # Enlace propio que no navega: se vuelve a pedir.
        "addEventListener('click',function(e){"
        "var a=e.target&&e.target.closest&&e.target.closest('a[href]');"
        "if(!a||e.defaultPrevented||e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey"
        "||a.target||a.hasAttribute('download')||a.origin!==location.origin"
        "||(a.pathname===location.pathname&&a.search===location.search))return;"
        f"var h=a.href,t=setTimeout(function(){{if(again(h))location.assign(h)}},{NAV_RETRY_MS});"
        "addEventListener('pagehide',function(){clearTimeout(t)},{once:true})});"
    )
    # La web se guarda en el móvil (web/sw.js): cambiar de pantalla no espera a la red.
    # Solo con https (en local, con python -m http.server, se vería siempre lo de la
    # visita anterior); epidex:sw lo activa a mano para probarlo.
    offline = (
        "try{if('serviceWorker'in navigator&&(location.protocol==='https:'"
        "||localStorage.getItem('epidex:sw')))addEventListener('load',function(){"
        "navigator.serviceWorker.register('sw.js').catch(function(){})})}catch(e){}"
    )
    return (
        "<script>(function(){"
        + redirect
        + watchdog
        + offline
        + "function p(h){var l=document.createElement('link');l.rel='preload';l.as='fetch';"
        "l.crossOrigin='anonymous';l.href='data/'+h;document.head.appendChild(l)}"
        "p('collections.json');"
        "var m=new URLSearchParams(location.search).get('modo');"
        "if(m&&/^[a-z0-9_-]+$/i.test(m)){p(m+'/schedule.json');p(m+'/answers.json')}"
        # Con sesión guardada, la librería de Supabase (≈230 KB) se pide ya, a la vez
        # que el juego, y no cuando el JS llega a necesitarla (eso retrasaba el arranque).
        "try{if(localStorage.getItem('epidex:auth')){var s=document.createElement('link');"
        f"s.rel='modulepreload';s.href='{supabase}';document.head.appendChild(s)}}}}catch(e){{}}"
        "})()</script>"
    )


def asset_versions(web_dir: Path) -> dict[str, str]:
    """Huella (8 hex del contenido) de cada CSS y JS: ``{"css/base.css": "1a2b3c4d"}``.

    Cloudflare deja CSS y JS 4 h en la caché del navegador, pero el HTML se pide
    siempre: tras publicar, el móvil juntaba la página nueva con archivos viejos.
    Con ``?v=<huella>`` cada versión tiene su propia URL y nunca se mezclan.
    """
    import hashlib

    out = {}
    for pattern in ("css/*.css", "js/**/*.js", "vendor/*.js"):
        for path in sorted(web_dir.glob(pattern)):
            rel = path.relative_to(web_dir).as_posix()
            out[rel] = hashlib.md5(path.read_bytes()).hexdigest()[:8]
    return out


def versioned(rel: str, versions: dict[str, str] | None) -> str:
    """``rel`` con ``?v=<huella>`` si se conoce su versión."""
    v = (versions or {}).get(rel)
    return f"{rel}?v={v}" if v else rel


def version_links(page: str, versions: dict[str, str] | None) -> str:
    """Añade ``?v=`` a las hojas de estilo y scripts de la plantilla (``href="css/…"``)."""
    if not versions:
        return page
    return re.sub(
        r'((?:href|src)=")((?:\.\./)*)((?:css|js)/[^"?]+)(")',
        lambda m: m[1] + m[2] + versioned(m[3], versions) + m[4],
        page,
    )


def import_map(versions: dict[str, str] | None) -> str:
    """``<script type="importmap">``: cada módulo, a su URL con versión.

    Los ``import "./x.js"`` de dentro de los módulos no llevan versión; el mapa
    los lleva a ``x.js?v=…``. Va antes de cualquier módulo o ``modulepreload``
    (si no, el navegador lo ignora). Las rutas se resuelven con ``<base>``.
    """
    mods = {k: v for k, v in (versions or {}).items() if k.endswith(".js")}
    if not mods:
        return ""
    imports = {f"./{k}": f"./{k}?v={v}" for k, v in mods.items()}
    data = json.dumps({"imports": imports}, separators=(",", ":"))
    return f'<script type="importmap">{data}</script>'


def module_graph(js_dir: Path, entry: str = "main.js") -> list[str]:
    """Módulos que importa ``entry`` (directa o indirectamente), sin él, ordenados.

    Sirven para ``<link rel="modulepreload">``: así el navegador los pide todos a
    la vez en vez de descubrirlos nivel a nivel.
    """
    seen: set[Path] = set()
    pending = [js_dir / entry]
    while pending:
        path = pending.pop().resolve()
        if path in seen or not path.exists():
            continue
        seen.add(path)
        text = path.read_text(encoding="utf-8")
        for spec in re.findall(r'(?:from|import)\s*"(\.{1,2}/[^"]+)"', text):
            pending.append(path.parent / spec)
    root = js_dir.resolve()
    return sorted(
        f"js/{p.relative_to(root).as_posix()}" for p in seen if p != (js_dir / entry).resolve()
    )


def render_page(
    template: str,
    site: SiteSettings,
    lang: str,
    strings: dict[str, dict[str, Any]],
    levels: tuple[int, ...] = DEFAULT_LEVELS,
    modules: list[str] | None = None,
    versions: dict[str, str] | None = None,
) -> str:
    """Rellena la plantilla para un idioma.

    Marcadores: ``{{clave}}`` (valores calculados) y ``{{t.clave}}`` (textos de
    ``site/strings.json``, que pueden llevar HTML y los marcadores de niveles).
    """
    texts = strings[lang]
    path = site.path(lang)
    others = [other for other in site.languages if other != lang and other in strings]
    canonical = alternates = ""
    if site.url:
        url = html.escape(site.absolute(path))
        canonical = (
            f'<link rel="canonical" href="{url}">\n  <meta property="og:url" content="{url}">'
        )
        alternates = "\n  ".join(
            [
                f'<link rel="alternate" hreflang="{other}" '
                f'href="{html.escape(site.absolute(site.path(other)))}">'
                for other in site.languages
            ]
            + [
                '<link rel="alternate" hreflang="x-default" '
                f'href="{html.escape(site.absolute(""))}">'
            ]
        )
    switch = " ".join(
        f'<a class="lang-switch" href="{site.path(other) or "./"}" hreflang="{other}" '
        f'lang="{other}" data-lang="{other}" '
        f'title="{html.escape(strings[other].get("lang_name", other))}">{other.upper()}</a>'
        for other in others
    )
    og_locales = "\n  ".join(
        f'<meta property="og:locale:alternate" content="{html.escape(strings[o]["locale"])}">'
        for o in others
        if "locale" in strings[o]
    )
    up = "../" * path.count("/")
    og_image = "og/epidex.png" if lang == site.languages[0] else f"og/{lang}/epidex.png"
    values = {
        "lang": lang,
        "base": f'<base href="{"../" * path.count("/")}">' if path else "",
        "name": html.escape(site.name),
        "title": html.escape(texts["title"].replace("{name}", site.name)),
        "description": html.escape(texts["description"]),
        "canonical": canonical,
        "alternates": alternates,
        "og_locale_alternates": og_locales,
        "og_image": html.escape(site.absolute(og_image)),
        "lang_switch": switch,
        "json_ld": json_ld(site, lang, texts),
        "analytics": analytics_tag(site) + adsense_tag(site),
        **ad_slots(site, texts),
        "boot": import_map(versions) + boot_script(site, lang, versions),
        # Con la ruta desde la propia página (sin contar con <base>): Cloudflare las
        # copia a la cabecera Link (Early Hints) y ahí <base> no cuenta.
        "modulepreload": "\n  ".join(
            f'<link rel="modulepreload" href="{up}{html.escape(versioned(m, versions))}">'
            for m in modules or []
        ),
        "donate": donate_box(site, texts),
        "levels": " → ".join(str(k) for k in levels),
        "first_level": str(levels[0]),
        "attempts": str(len(levels)),
        "legal_href": f"{path}legal/",
    }
    out = template
    for key, value in texts.items():
        if isinstance(value, str):
            out = out.replace("{{t." + key + "}}", value)
    for key, value in values.items():
        out = out.replace("{{" + key + "}}", value)
    if "{{" in out:
        raise ValueError(f"Marcadores sin rellenar en la plantilla: {out[out.index('{{') :][:40]}")
    return version_links(out, versions)


LEGAL_LABELS = {
    "en": {"owner": "Owner", "nif": "Tax ID", "address": "Address", "email": "Contact"},
    "es": {"owner": "Titular", "nif": "NIF", "address": "Domicilio", "email": "Contacto"},
}


def render_legal(
    template: str,
    site: SiteSettings,
    lang: str,
    strings: dict[str, dict[str, Any]],
    versions: dict[str, str] | None = None,
) -> str:
    """Página de aviso legal y privacidad de un idioma (``site/legal.html``).

    Los datos que falten en ``[site.legal]`` salen como «—»: hay que rellenarlos
    antes de publicar (``build_site`` avisa).
    """
    texts = strings[lang]
    legal = site.legal
    path = f"{site.path(lang)}legal/"
    labels = LEGAL_LABELS.get(lang, LEGAL_LABELS["en"])
    email = html.escape(legal.email)
    contact = f'<a href="mailto:{email}">{email}</a>' if legal.email else "—"
    identity = "".join(
        f"<li><strong>{labels[key]}:</strong> {value}</li>"
        for key, value in (
            ("owner", html.escape(legal.owner) or "—"),
            ("nif", html.escape(legal.nif)),
            ("address", html.escape(legal.address)),
            ("email", contact),
        )
        if value
    )
    year = legal.updated[:4] if legal.updated[:4].isdigit() else str(datetime.date.today().year)
    values = {
        # Primero los párrafos que a su vez llevan marcadores.
        "ads": texts["ads_on" if site.ads else "ads_off"],
        "analytics": texts["analytics_on" if site.goatcounter else "analytics_off"],
        "donations": texts.get("donations_on", "") if site.donate_url else "",
        "lang": lang,
        "base": f'<base href="{"../" * path.count("/")}">',
        "home": site.path(lang) or "./",
        "name": html.escape(site.name),
        "owner": html.escape(legal.owner) or "—",
        "contact": contact,
        "identity": identity,
        "year": year,
        "updated": html.escape(legal.updated) or "—",
    }
    out = template
    for key, value in texts.items():
        out = out.replace("{{t." + key + "}}", value)
    for key, value in values.items():
        out = out.replace("{{" + key + "}}", value)
    if "{{" in out:
        raise ValueError(f"Marcadores sin rellenar en legal: {out[out.index('{{') :][:40]}")
    return version_links(out, versions)


def robots_txt(site: SiteSettings) -> str:
    """``robots.txt``: todo indexable salvo las herramientas de desarrollo."""
    lines = ["User-agent: *", "Allow: /", "Disallow: /dev/"]
    if site.url:
        lines.append(f"Sitemap: {site.absolute('sitemap.xml')}")
    return "\n".join(lines) + "\n"


def sitemap_xml(site: SiteSettings) -> str:
    """``sitemap.xml`` con la página de cada idioma y sus alternativas (necesita ``url``)."""
    links = "".join(
        f'\n    <xhtml:link rel="alternate" hreflang="{lang}" '
        f'href="{html.escape(site.absolute(site.path(lang)))}"/>'
        for lang in site.languages
    )
    entries = "\n".join(
        f"  <url>\n    <loc>{html.escape(site.absolute(site.path(lang)))}</loc>{links}"
        "\n    <changefreq>daily</changefreq>\n  </url>"
        for lang in site.languages
    )
    # Quiénes somos, contacto y aviso legal: también para los buscadores.
    legal_links = "".join(
        f'\n    <xhtml:link rel="alternate" hreflang="{lang}" '
        f'href="{html.escape(site.absolute(site.path(lang) + "legal/"))}"/>'
        for lang in site.languages
    )
    entries += "".join(
        f"\n  <url>\n    <loc>{html.escape(site.absolute(site.path(lang) + 'legal/'))}</loc>"
        f"{legal_links}\n    <changefreq>monthly</changefreq>\n  </url>"
        for lang in site.languages
    )
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" '
        'xmlns:xhtml="http://www.w3.org/1999/xhtml">\n' + entries + "\n</urlset>\n"
    )


def build_site(
    template_path: Path,
    web_dir: Path,
    site: SiteSettings,
    levels: tuple[int, ...] = DEFAULT_LEVELS,
) -> list[Path]:
    """Genera una página por idioma, ``robots.txt`` y (con dominio) ``sitemap.xml``.

    Los textos se leen de ``strings.json``, junto a la plantilla.

    Returns:
        Rutas escritas.
    """
    template = template_path.read_text(encoding="utf-8")
    strings = load_strings(template_path.parent / "strings.json")
    written = []
    modules = module_graph(web_dir / "js")
    versions = asset_versions(web_dir)
    for lang in site.languages:
        dest = web_dir / site.path(lang) / "index.html"
        dest.parent.mkdir(parents=True, exist_ok=True)
        page = render_page(template, site, lang, strings, levels, modules, versions)
        dest.write_text(page, encoding="utf-8")
        written.append(dest)
    legal_template = template_path.parent / "legal.html"
    if legal_template.exists():
        legal_strings = load_strings(template_path.parent / "legal.json")
        legal_html = legal_template.read_text(encoding="utf-8")
        for lang in site.languages:
            dest = web_dir / site.path(lang) / "legal" / "index.html"
            dest.parent.mkdir(parents=True, exist_ok=True)
            page = render_legal(legal_html, site, lang, legal_strings, versions)
            dest.write_text(page, encoding="utf-8")
            written.append(dest)
        if site.legal.missing():
            logger.warning(
                "Aviso legal incompleto: rellena %s en [site.legal] de config.toml.",
                ", ".join(site.legal.missing()),
            )
    ads_file = web_dir / "ads.txt"
    if site.adsense:
        ads_file.write_text(ads_txt(site), encoding="utf-8")
        written.append(ads_file)
    else:
        ads_file.unlink(missing_ok=True)
    (web_dir / "robots.txt").write_text(robots_txt(site), encoding="utf-8")
    written.append(web_dir / "robots.txt")
    sitemap = web_dir / "sitemap.xml"
    if site.url:
        sitemap.write_text(sitemap_xml(site), encoding="utf-8")
        written.append(sitemap)
    else:
        sitemap.unlink(missing_ok=True)
        logger.info("Sin [site] url: se omiten canónica, hreflang y sitemap (falta el dominio).")
    return written
