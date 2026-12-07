# Cuentas de Epidex (Supabase + Google)

Las cuentas son opcionales: sin cuenta se juega como siempre y el progreso se queda en el
navegador. Con cuenta (Google o correo y contraseña):

- **El progreso va con la cuenta**: capturas, rachas, estadísticas y Pokédex en cualquier
  navegador o dispositivo. La partida a medias también se puede seguir en otro.
- **No se puede hacer trampa con el progreso**: cada partida terminada se manda al servidor
  (`record_result`), que la comprueba contra el calendario secreto (`daily_answers`): solo
  la de hoy (o ayer, pasada la medianoche), una por día y modo, sin poder repetirla para
  mejorarla, y ganada solo si de verdad se acertó. Las estadísticas, las rachas y la
  Pokédex se reconstruyen a partir de eso (`web/js/core/account-progress.js`). Cambiar el
  `localStorage` a mano no sirve: se sobrescribe.
- **Lo jugado sin cuenta se añade una sola vez**: la primera vez que se entra con progreso
  de invitado en un navegador (`import_guest_progress`, revisado contra el calendario).
  Después manda la cuenta: si entras en otro navegador, lo que hubiera ahí sin cuenta se
  sustituye por lo de la cuenta. Al cerrar sesión, el navegador se queda vacío.
- **Foto de perfil**: un Pokémon (los iniciales de Kanto, Pikachu y Eevee siempre; el resto
  se desbloquea al capturarlo), la foto de Google o una foto subida (se recorta y se reduce
  a 256×256 en el navegador).
- **Amigos**: cada cuenta tiene un código de amigo y su QR (`?amigo=CÓDIGO`); al abrirlo se
  ofrece añadir al dueño (amistad mutua). De cada amigo se ve cómo le ha ido hoy (sin el
  Pokémon), su racha, su Pokédex junto a la tuya y sus capturas de días anteriores
  (`friends_overview`). **Regalo diario**: una pegatina predefinida por amigo y día; los días
  en que os enviáis los dos suman la **racha de amistad 🔥** (`web/js/core/friends.js`).
- **Combates y ranking**: tu equipo se guarda en el servidor (`set_team` comprueba que lo
  hayas capturado) y tu `@usuario` único con `set_username`. Retos a amigos
  (`challenge_friend`, `answer_challenge`; llegan al momento con Realtime y, por si acaso, se
  consultan cada 20 s), liga online (`find_match`, una cola que empareja por puntos) y
  victorias contra el equipo de un amigo ausente (`record_team_win`, una al día por amigo). El
  combate en directo lo ejecuta el navegador del anfitrión, y los dos se hablan por un canal de
  Realtime Broadcast (`battle-<id>`) que solo conocen ellos. Al acabar, cada uno manda quién ha
  ganado (`report_battle`): cuenta si coinciden, o lo que dijo uno si el otro no dice nada en 3
  minutos. Los combates online acabados dan puntos de liga (`rate_pending`, tabla `league`, una
  fila por jugador y temporada). `leaderboard` da el ranking de liga o capturados, entre amigos
  o de todos (quien no se haya quitado, `profiles.ranked`). `heartbeat` marca quién está en
  línea.
- **Invitación**: al acabar una partida sin cuenta sale «Que no se te escape tu Pokédex»
  (como mucho una vez al día).

Lo que **no** impide: mirar la respuesta del día en los archivos de la web (el puzzle y el
arte se descargan en el navegador). Eso pasa en cualquier juego diario sin servidor de
partidas, como Wordle. Cerrarlo del todo obligaría a que el servidor comprobase cada intento
y sirviese el arte al acabar. Vale la pena si algún día hay clasificaciones.

## Archivos

| Archivo | Qué es |
|---|---|
| `supabase/schema.sql` | Tablas, reglas (RLS), funciones y bucket de fotos. Se puede ejecutar varias veces |
| `supabase/daily_answers.sql` | Calendario secreto (no está en git: `python -m pipeline.supabase seed`) |
| `pipeline/supabase.py` | `seed` (genera el anterior) y `setup` (configura el proyecto entero) |
| `web/js/app/account-config.js` | URL y clave pública. Vacías = sin cuentas |
| `web/js/app/cloud.js` | Sesión, sincronización y perfil (sin DOM) |
| `web/js/ui/account-view.js` | Diálogo «Tu cuenta», ficha de entrenador y selector de foto |
| `web/js/core/friends.js`, `web/js/app/friends-api.js`, `web/js/ui/friends-view.js` | Amigos: rachas y códigos, llamadas a Supabase, interfaz |
| `web/js/app/battle-api.js`, `web/js/app/battle-session.js` | Combates: llamadas a Supabase y canal en directo |
| `web/vendor/qrcode.js` | qrcode-generator 1.4.4 (MIT), para el QR de amigo; se carga al abrir «Añadir amigo» |
| `web/vendor/supabase.js` | supabase-js 2.120.0 en un solo módulo; solo se descarga si hay sesión o se abre «Tu cuenta» |

## Puesta en marcha

### 1. Proyecto de Supabase

En [supabase.com](https://supabase.com) (plan gratuito): *New project*, región en Europa
(p. ej. Frankfurt). Apunta el **Reference ID** (Project Settings > General; es lo de antes
de `.supabase.co`).

Crea un **personal access token** en
[supabase.com/dashboard/account/tokens](https://supabase.com/dashboard/account/tokens).

### 2. Cliente OAuth de Google

En [console.cloud.google.com](https://console.cloud.google.com):

1. Crea un proyecto (p. ej. «Epidex»).
2. *Google Auth Platform* (o *APIs y servicios > Pantalla de consentimiento de OAuth*):
   tipo **Externo**, nombre «Epidex», correo de asistencia `epidex.dev@gmail.com`,
   dominio autorizado `supabase.co`. Ámbitos: solo los básicos (`email`, `profile`,
   `openid`), así no hace falta verificación de Google. Pásala a **En producción**
   (si no, solo podrán entrar los usuarios de prueba).
3. *Clientes > Crear cliente* > **Aplicación web**:
   - Orígenes de JavaScript autorizados: `https://epidex.app` (y `https://epidex.pages.dev`,
     que manda a epidex.app con el progreso)
   - URI de redireccionamiento autorizado: `https://<REF>.supabase.co/auth/v1/callback`
4. Copia el **ID de cliente** y el **secreto**.

### 3. Configurarlo todo de una vez

```sh
.venv/bin/python -m pipeline.supabase setup --ref <REF> --token <TOKEN> \
    --google-id <ID_DE_CLIENTE> --google-secret <SECRETO>
```

Crea las tablas y las funciones, sube el calendario, configura las URLs de vuelta
(`https://epidex.app/**`, `https://epidex.pages.dev/**` y `localhost:8000`) y Google, y escribe la URL y la clave
pública en `web/js/app/account-config.js`. Después solo falta commit + push.

<details>
<summary>A mano, sin el script</summary>

1. SQL Editor: pega y ejecuta `supabase/schema.sql`; después `supabase/daily_answers.sql`
   (generado con `python -m pipeline.supabase seed`).
2. Authentication > URL Configuration: *Site URL* `https://epidex.app/`, *Redirect URLs*
   `https://epidex.app/**`, `https://epidex.pages.dev/**` y `http://localhost:8000/**`.
3. Authentication > Sign In / Providers > Google: activa y pega el ID y el secreto.
4. Project Settings > API: copia la *Project URL* y la clave *anon public* (o *publishable*)
   en `web/js/app/account-config.js`.

</details>

### Actualizar el esquema (p. ej. al añadir los combates)

`schema.sql` se puede ejecutar todas las veces que haga falta: pégalo entero en el SQL Editor y
dale a *Run* (o repite el `setup` de arriba). No borra nada. Para los combates no hace falta
nada más: la tabla `battles` se añade sola a Realtime y los canales de los combates son
públicos (Realtime > Settings > «Allow public access» activado, que es lo que viene por defecto).

### 4. Correos (importante con el plan gratuito)

El servidor de correo de Supabase solo envía **unos pocos correos por hora** (confirmar la
cuenta, recuperar la contraseña). Para que funcione con gente de verdad, configura un SMTP
propio en *Authentication > Emails > SMTP Settings*, por ejemplo [Resend](https://resend.com)
(gratis hasta 3000 correos al mes). Con Google no hacen falta correos.

### Mantenimiento

- **Al cambiar `schema.sql`** (por ejemplo, cuando se añadieron los amigos): Supabase >
  SQL Editor > New query, pega el archivo **entero** y pulsa Run. Se puede ejecutar todas
  las veces que haga falta: no borra datos.

- **Al ampliar el calendario** (`[schedule] end_date`) o cambiarlo: `python -m pipeline.build`
  y después `python -m pipeline.supabase setup …` otra vez (o vuelve a pegar el seed). Si el
  servidor no conoce el día, rechaza las partidas.
- Si cambia `id_salt`, cambian las rutas del arte: actualiza `STARTER_AVATARS` en
  `web/js/core/avatar.js`.
