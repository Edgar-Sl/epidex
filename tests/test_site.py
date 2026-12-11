"""Tests del generador de páginas (idiomas, hreflang, robots, sitemap)."""

import json

from pipeline.site import (
    SiteSettings,
    asset_versions,
    boot_script,
    build_site,
    module_graph,
    render_page,
    robots_txt,
    sitemap_xml,
)

TEMPLATE = (
    '<html lang="{{lang}}">{{base}}<title>{{title}}</title>{{canonical}}{{alternates}}'
    "<meta content='{{og_image}}'>{{lang_switch}}<p>{{t.hi}} {{levels}}</p>"
    "<script>{{json_ld}}</script>"
)
STRINGS = {
    "en": {"title": "{name} · EN", "description": "d", "hi": "Hi", "locale": "en_US"},
    "es": {"title": "{name} · ES", "description": "d", "hi": "Hola", "locale": "es_ES"},
}


def test_pagina_por_idioma():
    site = SiteSettings(name="Juego", languages=("en", "es"))
    en = render_page(TEMPLATE, site, "en", STRINGS)
    es = render_page(TEMPLATE, site, "es", STRINGS)
    assert '<html lang="en">' in en and "<base" not in en and "<title>Juego · EN</title>" in en
    assert '<base href="../">' in es and "<p>Hola 2 → 4 → 8 → 16 → 32 → 64</p>" in es
    assert 'href="./" hreflang="en"' in es and 'href="es/" hreflang="es"' in en
    assert "og/es/epidex.png" in es and "og/epidex.png" in en
    assert "canonical" not in en  # sin dominio
    assert json.loads(es.split("<script>")[1].split("</script>")[0])["inLanguage"] == "es"


def test_con_dominio_hay_canonica_hreflang_y_sitemap(tmp_path):
    site = SiteSettings(name="Juego", url="https://x.test/", languages=("en", "es"))
    es = render_page(TEMPLATE, site, "es", STRINGS)
    assert '<link rel="canonical" href="https://x.test/es/">' in es
    assert 'hreflang="en" href="https://x.test/"' in es
    assert 'hreflang="x-default" href="https://x.test/"' in es
    # Portada y legal (quiénes somos, contacto), por idioma.
    assert sitemap_xml(site).count("<url>") == 4
    assert "<loc>https://x.test/es/legal/</loc>" in sitemap_xml(site)
    assert "Sitemap: https://x.test/sitemap.xml" in robots_txt(site)
    template = tmp_path / "page.html"
    template.write_text(TEMPLATE, encoding="utf-8")
    (tmp_path / "strings.json").write_text(json.dumps(STRINGS), encoding="utf-8")
    build_site(template, tmp_path / "web", site)
    for path in ("index.html", "es/index.html", "robots.txt", "sitemap.xml"):
        assert (tmp_path / "web" / path).exists()


def test_aviso_legal_con_datos_y_anuncios():
    from pipeline.site import LegalSettings, render_legal

    template = "{{base}}<a href='{{home}}'>{{t.back}}</a><ul>{{identity}}</ul>{{t.body}}"
    strings = {
        "es": {
            "back": "Volver",
            "body": "<p>{{ads}} {{analytics}} © {{year}} {{owner}} {{contact}}</p>",
            "ads_on": "Con anuncios.",
            "ads_off": "Sin anuncios.",
            "analytics_on": "Con analítica.",
            "analytics_off": "Sin analítica.",
        }
    }
    legal = LegalSettings(owner="Ana <A>", email="a@x.test", ads=True, updated="2027-01-02")
    site = SiteSettings(languages=("en", "es"), legal=legal)
    es = render_legal(template, site, "es", strings)
    assert '<base href="../../">' in es and "href='es/'" in es
    assert "Con anuncios. Sin analítica. © 2027 Ana &lt;A&gt;" in es
    assert '<a href="mailto:a@x.test">a@x.test</a>' in es and "NIF" not in es
    assert LegalSettings().missing() == ["owner", "email"] and legal.missing() == []


def test_arranque_solo_redirige_desde_el_idioma_principal():
    site = SiteSettings(languages=("en", "es"))
    en, es = boot_script(site, "en"), boot_script(site, "es")
    assert "location.replace" in en and "location.replace" not in es
    assert "collections.json" in en and "collections.json" in es
    assert "</" not in en.removesuffix("</script>")


def test_redireccion_de_idioma_absoluta_con_dominio():
    # Relativa ("es/"), abierta desde /en/ saltaba sin fin a /en/es/es/...
    con = boot_script(SiteSettings(url="https://x.test/", languages=("en", "es")), "en")
    sin = boot_script(SiteSettings(languages=("en", "es")), "en")
    assert 'location.replace("/"+w' in con
    assert 'location.replace(""+w' in sin


def test_datos_estructurados_con_nombre_y_logo():
    site = SiteSettings(name="Juego", url="https://x.test/", languages=("en", "es"))
    data = json.loads(render_page("{{json_ld}}", site, "es", STRINGS))
    types = {node["@type"]: node for node in data["@graph"]}
    assert types["WebSite"]["name"] == "Juego" and types["WebSite"]["url"] == "https://x.test/"
    assert types["Organization"]["logo"] == "https://x.test/icon-512.png"
    assert types["VideoGame"]["url"] == "https://x.test/es/"
    sin_dominio = json.loads(render_page("{{json_ld}}", SiteSettings(name="Juego"), "en", STRINGS))
    assert sin_dominio["@type"] == "VideoGame"


def test_modulos_a_precargar(tmp_path):
    js = tmp_path / "js"
    (js / "app").mkdir(parents=True)
    (js / "main.js").write_text('import { a } from "./app/a.js";\nimport "./b.js";')
    (js / "app" / "a.js").write_text('import { c } from "../c.js";')
    (js / "b.js").write_text("")
    (js / "c.js").write_text('import { a } from "./app/a.js";')  # ciclo
    (js / "suelto.js").write_text("")
    assert module_graph(js) == ["js/app/a.js", "js/b.js", "js/c.js"]

    # En /es/ la ruta sube un nivel: Cloudflare la copia a la cabecera Link sin <base>.
    site = SiteSettings(name="Juego", languages=("en", "es"))
    page = lambda lang: render_page("{{modulepreload}}", site, lang, STRINGS, modules=["js/b.js"])  # noqa: E731
    assert page("en") == '<link rel="modulepreload" href="js/b.js">'
    assert page("es") == '<link rel="modulepreload" href="../js/b.js">'


def test_adsense_script_ads_txt_y_privacidad(tmp_path):
    raw = {"languages": ["en", "es"], "adsense": " pub-1234567890123456 "}
    site = SiteSettings.from_config(raw)
    assert site.adsense == "ca-pub-1234567890123456" and site.ads
    assert SiteSettings.from_config({"adsense": "hola"}).adsense == ""  # mal escrito: se ignora
    template = tmp_path / "page.html"
    template.write_text(TEMPLATE + "{{analytics}}", encoding="utf-8")
    (tmp_path / "strings.json").write_text(json.dumps(STRINGS), encoding="utf-8")
    web = tmp_path / "web"
    build_site(template, web, site)
    page = (web / "index.html").read_text(encoding="utf-8")
    assert "adsbygoogle.js?client=ca-pub-1234567890123456" in page
    assert (web / "ads.txt").read_text() == (
        "google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0\n"
    )
    # Quitarlo: sin ID desaparecen el script y ads.txt.
    build_site(template, web, SiteSettings(languages=("en", "es")))
    assert "adsbygoogle" not in (web / "index.html").read_text(encoding="utf-8")
    assert not (web / "ads.txt").exists()


def test_huecos_de_anuncios_solo_con_bloques(tmp_path):
    from pipeline.site import SiteSettings, ad_slots

    texts = {"ad_label": "Publicidad"}
    sin = SiteSettings.from_config({"adsense": "pub-1234567890123456"})
    assert ad_slots(sin, texts) == {
        "ads_rails": "",
        "ads_top": "",
        "ads_bottom": "",
        "ads_hub": "",
        "ads_battle": "",
        "ads_push": "",
    }
    con = SiteSettings.from_config(
        {
            "adsense": "pub-1234567890123456",
            "ad_slot_side": "111",
            "ad_slot_bottom": " 222 ",
            "ad_slot_x": "a",
        }
    )
    out = ad_slots(con, texts)
    assert out["ads_rails"].count('data-ad-slot="111"') == 1  # AdSense: un solo fijo
    assert "width:320px;height:50px" in out["ads_top"]
    assert (
        'data-ad-slot="222"' in out["ads_bottom"] and 'data-label="Publicidad"' in out["ads_bottom"]
    )
    assert ".push({})" in out["ads_push"] and "getClientRects" in out["ads_push"]
    # Combate: en diálogos, pedidos al abrirlos (cerrados no tienen tamaño).
    assert 'data-ad-slot="222"' in out["ads_battle"] and 'data-ad-slot="222"' in out["ads_hub"]
    assert "closest('dialog')" in out["ads_push"]
    # Nunca el <ins> suelto que AdSense pone en <body>: quitar su padre borraba la página.
    assert "querySelectorAll('aside > ins.adsbygoogle')" in out["ads_push"]
    malo = SiteSettings.from_config({"adsense": "pub-1234567890123456", "ad_slot_side": "abc"})
    assert ad_slots(malo, texts)["ads_rails"] == ""


def test_versiones_de_css_y_js(tmp_path):
    """Cada CSS/JS lleva ?v=<huella>: tras publicar no se mezcla con lo viejo de la caché."""
    web = tmp_path / "web"
    (web / "css").mkdir(parents=True)
    (web / "js" / "app").mkdir(parents=True)
    (web / "css" / "base.css").write_text("body{}")
    (web / "js" / "main.js").write_text('import "./app/a.js";')
    (web / "js" / "app" / "a.js").write_text("")
    v = asset_versions(web)
    assert set(v) == {"css/base.css", "js/main.js", "js/app/a.js"}
    site = SiteSettings(name="Juego", languages=("en", "es"))
    tpl = (
        '{{base}}{{boot}}<link rel="stylesheet" href="css/base.css">'
        '<script type="module" src="js/main.js"></script>{{modulepreload}}'
    )
    es = render_page(tpl, site, "es", STRINGS, modules=["js/app/a.js"], versions=v)
    assert f'href="css/base.css?v={v["css/base.css"]}"' in es
    assert f'src="js/main.js?v={v["js/main.js"]}"' in es
    assert f'href="../js/app/a.js?v={v["js/app/a.js"]}"' in es
    # El mapa va antes que cualquier módulo (si no, el navegador lo ignora) y tras <base>.
    imap = json.loads(es.split('<script type="importmap">')[1].split("</script>")[0])
    assert imap["imports"]["./js/app/a.js"] == f"./js/app/a.js?v={v['js/app/a.js']}"
    assert es.index("<base") < es.index("importmap") < es.index("modulepreload")
    # Cambia el archivo: cambia su URL.
    (web / "css" / "base.css").write_text("body{color:red}")
    assert asset_versions(web)["css/base.css"] != v["css/base.css"]


def test_recarga_si_la_pagina_se_queda_a_medias():
    script = boot_script(SiteSettings(languages=("en", "es")), "es")
    assert "location.reload()" in script
    # Vigila mientras llega la página, y solo cuenta archivos del propio sitio
    # (los anuncios no deben hacer creer que la página avanza).
    assert "document.readyState!=='loading'" in script and "location.origin+'/'" in script
    assert "sessionStorage" in script  # pocos reintentos seguidos: sin bucles
    # Los enlaces propios no llevan anuncio viñeta (dejaban la página amarilla en Android).
    assert "data-google-vignette','false'" in script
