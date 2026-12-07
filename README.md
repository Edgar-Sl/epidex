<div align="center">

# Epidex

**¿Quién es ese Pokémon? Su silueta se dibuja sola con círculos que giran.**

Un Pokémon nuevo cada día en cada región. Empieza con 6 círculos y cada fallo añade más:
6 → 10 → 16 → 24 → 40 → 64. Si te atascas, pide una pista. Los que adivinas van a tu Pokédex.

<img src="docs/img/escritorio-menu.png" alt="Menú principal de Epidex en escritorio: la Pokédex abierta con los cartuchos de las regiones a la izquierda y, a la derecha, tu Pokédex con el total capturado, una barra por generación y las últimas capturas" width="820">

</div>

> [!WARNING]
> El arte y los nombres de Pokémon tienen copyright y son marcas de Nintendo / Creatures /
> GAME FREAK / The Pokémon Company. La web lleva aviso de proyecto de fans y una página de aviso
> legal con vía de retirada (`/legal/`), pero eso **no da permiso** para usarlos: si los titulares
> lo piden, hay que retirarlos. El motor no depende de ellos (sirve con criaturas propias).

**El nombre**: *Epidex* = epiciclo + Pokédex, sin «Poké», que es marca registrada.

## Cómo se juega

<table>
  <tr>
    <td align="center" width="33%"><img src="docs/img/movil-inicio.png" alt="Primer intento: un borrón de pocos círculos en la pantalla de la Pokédex" width="240"></td>
    <td align="center" width="33%"><img src="docs/img/movil-pista.png" alt="Dos fallos y la pista de evolución («Forma final») en la pantalla del registro" width="240"></td>
    <td align="center" width="33%"><img src="docs/img/movil-resultado.png" alt="Resultado: se revela el Pokémon y se puede retar a un amigo por WhatsApp" width="240"></td>
  </tr>
  <tr>
    <td align="center"><b>1. Una sombra</b><br>La silueta se dibuja con 6 círculos. Escribe un Pokémon o salta.</td>
    <td align="center"><b>2. Más círculos y una pista</b><br>Cada fallo afina la silueta. Tienes 6 intentos y una pista.</td>
    <td align="center"><b>3. ¡Es…!</b><br>Se revela el Pokémon y retas a un amigo sin destripárselo.</td>
  </tr>
</table>

### Menú principal: regiones y tu Pokédex

La portada (`/`) es el menú principal. A un lado, un cartucho por región (de Kanto a Paldea,
Gen I a IX) y uno con **todas mezcladas** (1025 Pokémon); al otro, **tu Pokédex**: cuántos llevas,
una barra por generación y tus últimas capturas. Cada región tiene su Pokémon del día, su
calendario, su racha y sus estadísticas, y su cartucho enseña cómo te ha ido hoy (✓ 3/6, ✗ o a
medias). Al elegir una se juega en `?modo=gen1`, `?modo=all`…, que es también el enlace que se
comparte. La etiqueta de la pantalla (`GEN I · #10 ▾`) y «Volver al menú» llevan de vuelta.

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/img/movil-menu.png" alt="Menú principal en el móvil: los cartuchos de las regiones y, debajo, tu Pokédex" width="240"></td>
    <td align="center" width="50%"><img src="docs/img/escritorio.png" alt="Partida en escritorio: la silueta a la izquierda y, a la derecha, tu Pokédex, el buscador, las teclas Pista, B y A y la pista elegida en la pantalla del registro" width="400"></td>
  </tr>
  <tr>
    <td align="center"><b>Móvil</b><br>Regiones arriba y tu Pokédex debajo.</td>
    <td align="center"><b>Escritorio</b><br>La Pokédex abierta como un libro.</td>
  </tr>
</table>

### Se adapta a cada pantalla

En el móvil, las dos mitades de la Pokédex van una encima de otra y ocupan todo el ancho; en una
tablet en vertical, igual pero más grandes. En el ordenador la Pokédex se abre como un libro y se
amplía o reduce (con `zoom`, en [`web/js/ui/fit.js`](web/js/ui/fit.js)) para llenar la ventana
sin scroll, desde un portátil de 1280×720 hasta un monitor grande; se reajusta sola al cambiar de
tamaño o de contenido (al acabar la partida, al pedir la pista…).

### Pistas: una por partida, al azar

La tecla **Pista** (a la izquierda de B y A) enseña en la pantalla del registro **una** de las pistas
que tiene ese Pokémon, elegida al azar (la misma para todo el mundo ese día):

| Pista | Ejemplo (Pikachu) |
|---|---|
| Tipo | Eléctrico |
| Categoría | Pokémon Ratón |
| Evolución | Fase inicial · Forma intermedia · Forma final · No evoluciona |
| Habilidad | Electricidad Estática |
| Color | Amarillo (y la silueta se pinta de amarillo) |

No gasta intento, pero queda en el resultado que compartes («Con pista: Tipo» o
«Sin pistas»). Los datos salen de PokeAPI y van dentro de cada puzzle (`hints`).

### Tu Pokédex

Cada Pokémon que adivinas queda **capturado** en tu Pokédex, con su ilustración; los que se te
escapan quedan como **vistos**, en silueta. Capturar es para siempre: fallar después contra el
mismo Pokémon no lo baja a visto. Su resumen está en el menú principal, y la Pokédex completa se abre
con el botón del libro, desde el resultado o, durante la partida en escritorio, desde la tapa
derecha, donde hay una tecla por generación que se va llenando.

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/img/movil-pokedex.png" alt="Mi Pokédex en el móvil: capturados con su ilustración, vistos en silueta y los que faltan con su número" width="240"></td>
    <td align="center" width="50%"><img src="docs/img/movil-estadisticas.png" alt="Estadísticas: partidas, aciertos, racha y distribución" width="240"></td>
  </tr>
  <tr>
    <td align="center"><b>Mi Pokédex</b><br>Una pestaña por generación: 1025 casillas para llenar.</td>
    <td align="center"><b>Estadísticas</b><br>Racha y en qué intento sueles acertar.</td>
  </tr>
</table>

Sin cuenta, todo (partidas, rachas, estadísticas y Pokédex) se guarda en el navegador: si borras
los datos del sitio, se pierde.

### Cuentas (opcionales)

Con **Google** o con **correo y contraseña** (Supabase), el progreso va con la cuenta a cualquier
dispositivo, y no se puede falsear: el servidor comprueba cada partida contra el calendario y las
estadísticas y la Pokédex salen de ahí. Lo jugado sin cuenta se añade la primera vez que entras.
La ficha de entrenador lleva tu nombre y tu foto: un Pokémon que hayas capturado, la de Google o
una tuya. Al acabar una partida sin cuenta, una invitación a crearla (como mucho una vez al día).
Cómo se monta: [`supabase/README.md`](supabase/README.md). Sin configurar, el juego funciona igual
que siempre.

### Combate: el Duelo de siluetas

El botón **Combate** del menú (y «Combatir» en la ficha de cada amigo y al acabar una partida)
abre el centro de combate, con tres pestañas:

- **Equipo**: eliges 3 Pokémon de los que has capturado (más Pikachu, los iniciales de Kanto y
  Eevee, que están siempre). Cada uno tiene su potencia, sus tipos y sus movimientos.
- **Combatir**: la **Copa del día**, la **liga online** (contra alguien de tu nivel),
  entrenamiento contra la máquina (fácil, normal o difícil) y tus **amigos**: retarlos en
  directo (les llega el reto al momento) o, si no están, luchar contra su equipo, que lleva la
  máquina. Todo el mundo tiene además a **EpiBot**, un amigo de práctica (también sin cuenta)
  que lleva un Porygon, el Pokémon de la Copa y otros mecánicos, y sube de nivel cada vez que le
  ganas (hasta el 6). Sus victorias se guardan en el navegador y no cuentan para el ranking.
- **Ranking**: **Liga** (puntos y rango de la temporada) y **Capturados**, entre tus amigos o
  de todos, con podio. Aquí eliges tu **@usuario** (único). Se puede salir del ranking de todos.

Es un sistema propio que entrena lo mismo que el juego diario: reconocer un Pokémon por su dibujo
de epiciclos.

- **Silueta** (cada ronda, hasta 9,8 s): a los dos os sale a la vez el dibujo de un Pokémon al
  azar, que gana círculos cada 1,4 s (4, 6, 9, 13, 18, 26 y 40), y cuatro nombres (uno del
  mismo tipo, para que no sea regalado). Se contesta una vez (con el dedo, 1-4 o A-D).
- **Rápido = fuerte**: acertar hace que tu Pokémon ataque al momento con su primer ataque
  cargado; la potencia baja con el tiempo (de 85 a 30, lo enseña la barra). El primero en
  acertar pega un 15 % más y, si el rival ha fallado, es un contraataque (×1,3). Fallar no
  ataca. Se ve al momento si el rival ha acertado o fallado (no qué ha elegido).
- **Respuesta**: al acabar la ronda se ve el dibujo entero, el Pokémon y su nombre.
- **Combo**: los aciertos seguidos suben el daño (+10 % cada uno, hasta +50 %); fallar o no
  contestar lo rompe.
- **Súper** (S): se llena acertando y recibiendo daño. Armado, tu siguiente acierto lanza el
  segundo ataque cargado (también premia la rapidez, algo menos).
- **Cambio** (Q y W): entre rondas, uno por ronda. Si uno se debilita, eliges.
- Siguen contando tus Pokémon: la **tabla de tipos** (×1,5 eficaz, ×0,67 poco eficaz, ×0,4 si
  apenas afecta), la afinidad de tipo (×1,2), un pequeño azar (±8 %) y críticos (1 de cada 10,
  ×1,5).
- **Potencia igualada**: las estadísticas base se comprimen hacia un mismo total y el ataque
  frente a la defensa pesa poco (`STAT_WEIGHT`). Simulado: sabiendo lo mismo, un equipo de
  legendarios gana unos 3 de cada 4 a uno normal; sabiendo menos, pierde 3 o 4 de cada 4.
- **Sin destripes**: no salen los Pokémon del diario de hoy ni de la próxima semana.
- **Contra trampas, online**: el anfitrión no le manda al invitado qué dibujo es (con su id se
  sabría la respuesta), sino solo los círculos que ya se ven en cada momento; el nombre viaja
  al destaparse. El tiempo de cada respuesta lo mide la pantalla de cada uno (sin la red de por
  medio) y el motor no acepta más de 1 s de adelanto sobre lo que él ha visto llegar.
- Si los dos jugadores dicen resultados distintos, el combate cuenta como **derrota para los
  dos** en la liga: mentir nunca evita perder puntos. Las victorias contra el equipo de un amigo
  sin conectar no cuentan para el ranking (no hay rival que las confirme).
- **Copa del día**: el Pokémon de ayer del modo nacional (ya resuelto, no destripa el de hoy)
  inspira a los de su tipo: pegan un 10 % más ese día (él mismo, un 20 %).

Gana quien debilita a los tres del rival; si pasan 4 minutos, quien tenga más en pie. Un
combate dura unos 10-12 dibujos (1,5 minutos).

**Liga**: los combates online dan o quitan puntos (tipo Elo, empezando en 1000) en temporadas
mensuales, con rangos Bronce, Plata (1100), Oro (1250), Platino (1400), Diamante (1550) y
Maestro (1700). Las 3 primeras victorias del día valen un 50 % más, y contra el mismo rival solo
puntúan 3 combates al día. Para emparejar se busca a alguien con puntos parecidos (el margen
crece cuanto más se espera). Los retos entre amigos son amistosos: no dan puntos.

| Pieza | Dónde |
|---|---|
| Motor (turnos de 0,25 s, siluetas, opciones, daño por rapidez, combo, Súper, cambios; con semilla, reproducible) | [`web/js/core/battle.js`](web/js/core/battle.js) |
| Tabla de tipos, ataques y estadísticas | [`web/js/core/battle-data.js`](web/js/core/battle-data.js) |
| La máquina (rival y modo Auto) | [`web/js/core/battle-ai.js`](web/js/core/battle-ai.js) |
| Equipos, EpiBot | [`web/js/core/battle-team.js`](web/js/core/battle-team.js) |
| Rangos de liga y Copa del día | [`web/js/core/league.js`](web/js/core/league.js) |
| Contra la máquina, anfitrión e invitado online | [`web/js/app/battle-session.js`](web/js/app/battle-session.js) |
| Servidor: retos, emparejar, resultados, ranking | [`web/js/app/battle-api.js`](web/js/app/battle-api.js), [`supabase/schema.sql`](supabase/schema.sql) |
| Pantalla de combate y centro de combate | [`web/js/ui/battle-view.js`](web/js/ui/battle-view.js), [`web/js/ui/battle-hub.js`](web/js/ui/battle-hub.js), [`web/css/battle.css`](web/css/battle.css) |
| Tipos y estadísticas de los 1025 | `web/data/battle.json` (`python -m pipeline.battle_data`) |

Se carga solo al abrir «Combate» (o al entrar con cuenta, para avisar de los retos), así que no
frena el juego diario.

### Compartir

Al acabar, un botón grande de **WhatsApp** abre la app con el mensaje ya escrito, y debajo hay
Telegram, X, Copiar y «Más» (la hoja de compartir del sistema, solo con HTTPS). El mensaje no
destripa la respuesta:

```
Epidex · Gen I #12
🟥⬛🟩⬜⬜⬜
✅ ¡Capturado en 3/6!
💡 Con pista: Tipo
https://…
```

### En escritorio: la Pokédex abierta

A la izquierda, la pantalla con la silueta lo más grande que cabe. A la derecha, de arriba abajo:
tu Pokédex, el buscador, las teclas **Pista**, **B** (saltar) y **A** (¡es este!) y la segunda
pantalla con la pista y el registro de los 6 intentos. Se juega con el teclado: escribe en
cualquier momento, <kbd>Enter</kbd> para responder y <kbd>Esc</kbd> para borrar.

<img src="docs/img/escritorio-pokedex.png" alt="Mi Pokédex en escritorio, con las pestañas de las nueve generaciones" width="820">

### El estilo

Una Pokédex roja con contornos negros gruesos, la pantalla LCD verde de las consolas portátiles
(rejilla de píxeles y letra de puntos DotGothic16) y M PLUS Rounded 1c para el aparato. La lente
azul parpadea cada vez que la pantalla dibuja algo nuevo; la escalera de círculos marca el intento
actual en amarillo. Las fuentes van incluidas en `web/fonts/`.

---

## Cómo funciona

Cualquier contorno cerrado se puede escribir como una suma de giros (una **serie de Fourier**).
Ordenando los círculos de mayor a menor, los primeros K dan la mejor aproximación con K círculos:

<img src="docs/img/fourier-niveles.png" alt="Bulbasaur con 2, 4, 8, 16, 32 y 64 círculos y el contorno original" width="820">

El contorno sale **de la ilustración** ([`pipeline/sources/image.py`](pipeline/sources/image.py)):

1. Máscara figura/fondo con la transparencia (o umbral de Otsu si no hay).
2. Cierre morfológico para unir grietas pequeñas.
3. Componente conexa más grande y relleno de agujeros.
4. Trazado del borde exterior con el algoritmo de vecinos de Moore.

Una convolución (Sobel, etc.) no basta: da píxeles de borde *sin orden*, y la DFT necesita
recorrer el contorno en orden. Después: remuestreo, DFT, niveles y calendario.

---

## Desarrollo

```bash
python -m venv .venv
source .venv/bin/activate              # Windows: .venv\Scripts\Activate.ps1
pip install -r requirements.txt
python -m pipeline.pokemon_collections # modos y pistas desde PokeAPI (data/)
python -m pipeline.download            # 1025 imágenes (≈130 MB) a data/raw/pokemon/ (no se suben)
python -m pipeline.build               # contornos -> Fourier -> web/data/ y páginas (≈10 min)
python -m pipeline.art                 # arte de la revelación (web/data/<modo>/art/)
python -m pipeline.serve               # http://localhost:8005/, sin caché (ver abajo)
```

| Qué | Dónde |
|---|---|
| Menú principal | <http://localhost:8005/> (inglés) y <http://localhost:8005/es/> |
| Jugar una región, otro día | `?modo=gen3`, `?modo=all&fecha=2026-11-25` |
| Abrir directamente el combate o el ranking | `/#combate`, `/#ranking` |
| Tests de JavaScript | <http://localhost:8005/dev/tests.html> |
| Cualquier estado, para capturas | `dev/capture.html?modo=gen1&jugadas=fallo,pista:type&pokedex=40&ancho=390` (sin `modo`, el menú) |

```bash
pytest                                                     # tests del pipeline
ruff check . && ruff format --check .
python -m pipeline.preview --collection gen1 --levels      # cada silueta en cada nivel
python -m pipeline.screenshots                             # capturas de este README (docs/img/)
```

`pipeline.screenshots` busca Chrome o Edge; si no lo encuentra, indícalo con la variable `CHROME`.

Usa `python -m pipeline.serve` y no `python -m http.server`: este último no manda cabeceras de
caché, el navegador se guarda los módulos JS durante horas y, tras un cambio, mezcla archivos
nuevos con viejos y el juego se queda en «Encendiendo la Pokédex…». Si te pasa, recarga con
<kbd>Ctrl</kbd>+<kbd>Mayús</kbd>+<kbd>R</kbd>. En la web publicada no ocurre: Cloudflare Pages
revalida cada archivo.

### Dónde está cada cosa

| | |
|---|---|
| [`config.toml`](config.toml) | Niveles, calendario, rango de imágenes, web y datos del aviso legal |
| `data/collections/` | Los modos (`gen1.json` … `gen9.json`, `all.json`) |
| `data/pokemon_hints.json` | Pistas de los 1025 (tipo, evolución, categoría, color, tamaño…) |
| [`pipeline/pokemon_collections.py`](pipeline/pokemon_collections.py) | Genera los dos anteriores desde PokeAPI |
| [`site/page.html`](site/page.html), [`site/strings.json`](site/strings.json) | Plantilla y textos de la página (no edites `web/index.html`) |
| `web/js/core/` | Lógica pura con tests: reglas, pistas, Pokédex, estadísticas, texto para compartir |
| `web/js/app/`, `web/js/ui/` | Controlador, guardado, idiomas y piezas de interfaz |
| `web/css/` | Tokens, componentes, la versión de escritorio y el combate |
| [`pipeline/battle_data.py`](pipeline/battle_data.py) | Genera `web/data/battle.json` (tipos y estadísticas) desde PokeAPI |

Si sale una generación nueva: añade su región en `pipeline/pokemon_collections.py`, sube `last`
en `[images]` y el rango en `GENERATION_RANGES` de `web/js/core/dex.js`.

### Idiomas y SEO

El juego está en **inglés** (raíz, `/`) y en **español** (`/es/`). Las dos páginas se generan
desde la plantilla, cada una con su título, descripción, imagen para compartir (`web/og/`), datos
estructurados y un texto con cómo se juega y preguntas frecuentes. La primera vez, quien llega con
el navegador en español pasa solo a `/es/`; el botón `ES`/`EN` lo cambia. Con dominio en
`[site] url` se añaden URL canónica, `hreflang` y `sitemap.xml`.

### Publicar

Es una web estática: se publica `web/` **sin `web/dev/`** (demos que enseñan las respuestas), por
ejemplo en Cloudflare Pages conectado al repo, sin comando de build (o `rm -rf web/dev`) y con
`web` como carpeta de salida. `web/data/` se genera en local y se sube.

El juego vive en **https://epidex.app** (comprado en Spaceship, con los DNS en Cloudflare y
conectado como dominio propio). Quien entra por el dominio viejo, `epidex.pages.dev` (o por `www.epidex.app`), se muda
solo a epidex.app **con su progreso**: el del navegador no se ve de un dominio a otro, así que
viaja en el enlace (`#mudanza=…`, como «pasar el progreso») y se une al llegar
(`SITE.home` y `SITE.oldHosts` en [`web/js/app/config.js`](web/js/app/config.js)). Quien tiene
cuenta solo tiene que volver a entrar.

Antes de publicar:

- Rellena `[site.legal]` en `config.toml` (titular y correo; `build` avisa si faltan).
- Pon el dominio en `[site] url` para que la vista previa de los enlaces lleve imagen.
- Con anuncios: `ads = true` y, en la UE, un aviso de cookies con consentimiento (CMP certificado
  por Google si son de AdSense) que cargue los anuncios solo tras aceptar.

## Licencia

**Todos los derechos reservados.** El código y el diseño del juego son del autor y no se pueden
usar, copiar, modificar ni publicar sin su permiso por escrito; ver [`LICENSE`](LICENSE).
Pokémon y todo su material son de Nintendo / Creatures / GAME FREAK / The Pokémon Company; los
nombres, generaciones y datos de las pistas, de [PokeAPI](https://github.com/PokeAPI/pokeapi)
(BSD-3), y las fuentes, con licencia SIL OFL.
