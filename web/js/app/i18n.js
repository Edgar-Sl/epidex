/**
 * Idioma de la página y textos de la interfaz que se generan desde JS.
 *
 * El idioma lo fija la página generada (<html lang>, ver pipeline/site.py): la
 * versión en inglés está en la raíz y la española en /es/. Los textos fijos del
 * HTML están en site/strings.json; aquí solo los que pinta el JavaScript.
 *
 * Uso: t("notIt", { name: "Francia" }) -> "No es Francia".
 */

export const LANGS = ["en", "es"];

/** Idioma de esta página ("en" o "es"). */
export const LANG = document.documentElement.lang?.startsWith("es") ? "es" : "en";

/** Configuración regional para Intl (números y fechas). */
export const LOCALE = LANG === "es" ? "es-ES" : "en-US";

const STRINGS = {
  en: {
    loadFailed: "Couldn't load {path} ({status})",
    firstPuzzle: "The first puzzle arrives on {date}.",
    noPuzzle: "There's no puzzle today.",
    tryOtherDay: "Meanwhile you can try another day with ?fecha={date}",
    alreadyTried: "You already tried {name}",
    notIt: "It's not {name}",
    nowCircles: "Now with {n} circles",
    copied: "Result copied. Paste it in the chat!",
    copyFailed: "Couldn't copy the result",
    fullDrawing: "full drawing",
    circles: "{n} circles",
    canvasFull: "Complete shape drawn with epicycles",
    canvasCircles: "Shape drawn with {n} circles",
    tileTitle: "{n} circles · {result}",
    correct: "Correct! {score}",
    lost: "It got away!",
    streakStart: "🔥 Streak started: 1 day",
    streak: "🔥 Streak: {n} days in a row",
    reload: "It's here! Reload",
    resultCorrect: "correct",
    resultWrong: "miss",
    resultSkip: "skipped",
    resultUnused: "unused",
    now: "now",
    played: "Played",
    wins: "Win %",
    currentStreak: "Streak",
    maxStreak: "Best streak",
    distribution: "Guess distribution",
    placeholder: "Who's that Pokémon?",
    subject: "Pokémon",
    modeNew: "new",
    modePlaying: "half done",
    modeHere: "you're here",
    modesProgress: "Today: {done} of {total} done",
    hint_type: "Type",
    hint_stage: "Evolution",
    hint_genus: "Category",
    hint_color: "Color",
    hint_size: "Size",
    hint_letter: "First letter",
    hint_generation: "Generation",
    hint_ability: "Ability",
    hint_tint: "Color",
    stage_single: "Doesn't evolve",
    stage_basic: "Basic stage",
    stage_middle: "Middle stage",
    stage_final: "Final stage",
    startsWith: "Starts with “{letter}”",
    hintUsed: "Clue used",
    hintNone: "This mode has no clues",
    dexCaught: "Caught! Added to your Pokédex",
    dexCaughtAgain: "Already in your Pokédex",
    dexSeen: "Seen: it's in your Pokédex as seen",
    dexCount: "{caught} caught · {seen} seen",
    syncConfirm: "This link carries progress from another device. Merge it with the one in this browser? Nothing will be lost.",
    syncDone: "Progress merged: {caught} caught in your Pokédex",
    syncNothing: "You already had all that progress",
    syncError: "That link or code isn't valid",
    syncCopied: "Link copied. Open it on your other device",
    dexOf: "of {total}",
    dexEmpty: "Nothing here yet. Play the {gen} daily to fill it.",
    dexUnknown: "Not seen yet",
    dexSeenTitle: "Seen on {date}, not caught",
    dexCaughtTitle: "Caught on {date}",
    acctTitle: "Your account",
    acctTrainerCard: "Trainer card",
    acctClose: "Close",
    acctBack: "Back",
    acctHeroTitle: "Save your Pokédex in the cloud",
    acctHeroText: "Your catches, streaks and stats on every device. Your games are checked by the server, so nobody can fake theirs.",
    acctGoogle: "Continue with Google",
    acctOrEmail: "or with your email",
    acctTabSignIn: "Sign in",
    acctTabSignUp: "Create account",
    acctName: "Trainer name",
    acctNamePh: "Optional",
    acctEmail: "Email",
    acctPassword: "Password",
    acctPasswordPh: "At least 6 characters",
    acctSignIn: "Sign in",
    acctSignUp: "Create account",
    acctWait: "One moment…",
    acctForgot: "Forgot your password?",
    acctGuest: "You can also play without an account: your progress stays in this browser.",
    acctPrivacy: "Privacy",
    acctForgotTitle: "New password",
    acctForgotText: "We'll email you a link to choose a new password.",
    acctSendLink: "Send link",
    acctSentTitle: "Check your email",
    acctSentText: "We've sent you a link to",
    acctSentHint: "Open it on this device to continue. If it doesn't arrive, check your spam folder.",
    acctBackToSignIn: "Back to sign in",
    acctNewPasswordTitle: "Choose a new password",
    acctNewPasswordText: "Type your new password (at least 6 characters).",
    acctNewPassword: "New password",
    acctSavePassword: "Save password",
    acctPasswordSaved: "Password saved",
    acctChangePassword: "Change password",
    acctWelcome: "Welcome, {name}!",
    acctSyncing: "Syncing…",
    acctSynced: "Synced",
    acctSyncError: "Offline",
    acctSyncNow: "Sync now",
    acctSince: "Trainer since {date}",
    acctCaught: "Caught",
    acctSeen: "Seen",
    acctSyncInfo: "Every finished game is checked by the server and saved to your account.",
    acctChangePhoto: "Change photo",
    acctSave: "Save",
    acctNameSaved: "Name saved",
    acctSignOut: "Sign out",
    acctSignedOut: "Signed out. Your progress is safe in your account.",
    acctSignOutOffline: "Some progress couldn't be uploaded (no connection). Sign out anyway? What's missing from this browser will be lost.",
    acctDelete: "Delete account",
    acctDeleteConfirm: "Delete your account and all its progress? This can't be undone.",
    acctDeleted: "Account deleted",
    acctPickTitle: "Profile photo",
    acctPickPokemon: "Your Pokémon",
    acctPickLocked: "Catch Pokémon in the daily games to unlock them as your photo.",
    acctPickUnlocked: "Every Pokémon you catch is unlocked here.",
    acctPickPhoto: "Or a photo",
    acctUpload: "Upload a photo",
    acctGooglePhoto: "Google photo",
    acctPhotoSaved: "Photo updated",
    acctPhotoError: "Couldn't use that image. Try a JPG or PNG.",
    acctUpdated: "Progress updated from your account",
    acctConfirmed: "Email confirmed. Sign in with your email and password.",
    acctImported: "Your progress from this browser was added to your account",
    acctGuestShort: "Playing without an account",
    acctSaveCta: "Save your progress",
    acctSignInShort: "Sign in",
    acctView: "View",
    nudgeKicker: "Game over!",
    nudgeCaught: "You caught {name}!",
    authErrCredentials: "Wrong email or password.",
    authErrNotConfirmed: "Confirm your email first: open the link we sent you.",
    authErrExists: "That email already has an account. Sign in instead.",
    authErrWeak: "The password needs at least 6 characters.",
    authErrSamePassword: "The new password must be different.",
    authErrRate: "Too many attempts. Wait a minute and try again.",
    authErrEmail: "That email doesn't look right.",
    authErrNetwork: "No connection. Try again in a moment.",
    authErrGeneric: "Something went wrong. Try again.",
  },
  es: {
    loadFailed: "No se pudo cargar {path} ({status})",
    firstPuzzle: "El primer puzzle llega el {date}.",
    noPuzzle: "Hoy no hay puzzle.",
    tryOtherDay: "Mientras tanto puedes probar otro día con ?fecha={date}",
    alreadyTried: "Ya has probado {name}",
    notIt: "No es {name}",
    nowCircles: "Ahora con {n} círculos",
    copied: "Resultado copiado. ¡Pégalo en el chat!",
    copyFailed: "No se pudo copiar el resultado",
    fullDrawing: "dibujo completo",
    circles: "{n} círculos",
    canvasFull: "Figura completa dibujada con epiciclos",
    canvasCircles: "Figura dibujada con {n} círculos",
    tileTitle: "{n} círculos · {result}",
    correct: "¡Correcto! {score}",
    lost: "¡Otra vez será!",
    streakStart: "🔥 Empiezas racha: 1 día",
    streak: "🔥 Racha: {n} días seguidos",
    reload: "¡Ya está! Recarga",
    resultCorrect: "acierto",
    resultWrong: "fallo",
    resultSkip: "saltado",
    resultUnused: "sin usar",
    now: "ahora",
    played: "Jugadas",
    wins: "Victorias",
    currentStreak: "Racha",
    maxStreak: "Mejor racha",
    distribution: "Distribución de intentos",
    placeholder: "¿Quién es ese Pokémon?",
    subject: "Pokémon",
    modeNew: "nuevo",
    modePlaying: "a medias",
    modeHere: "aquí estás",
    modesProgress: "Hoy llevas {done} de {total}",
    hint_type: "Tipo",
    hint_stage: "Evolución",
    hint_genus: "Categoría",
    hint_color: "Color",
    hint_size: "Tamaño",
    hint_letter: "Inicial",
    hint_generation: "Generación",
    hint_ability: "Habilidad",
    hint_tint: "Color",
    stage_single: "No evoluciona",
    stage_basic: "Fase inicial",
    stage_middle: "Forma intermedia",
    stage_final: "Forma final",
    startsWith: "Empieza por «{letter}»",
    hintUsed: "Pista usada",
    hintNone: "Este modo no tiene pistas",
    dexCaught: "¡Capturado! Ya está en tu Pokédex",
    dexCaughtAgain: "Ya lo tenías en tu Pokédex",
    dexSeen: "Visto: queda en tu Pokédex como visto",
    dexCount: "{caught} capturados · {seen} vistos",
    syncConfirm: "Este enlace trae el progreso de otro dispositivo. ¿Lo unimos con el de este navegador? No se pierde nada.",
    syncDone: "Progreso unido: {caught} capturados en tu Pokédex",
    syncNothing: "Ya tenías todo ese progreso",
    syncError: "Ese enlace o código no es válido",
    syncCopied: "Enlace copiado. Ábrelo en tu otro dispositivo",
    dexOf: "de {total}",
    dexEmpty: "Aún no hay nada. Juega el diario de {gen} para llenarla.",
    dexUnknown: "Sin ver",
    dexSeenTitle: "Visto el {date}, no capturado",
    dexCaughtTitle: "Capturado el {date}",
    acctTitle: "Tu cuenta",
    acctTrainerCard: "Ficha de entrenador",
    acctClose: "Cerrar",
    acctBack: "Volver",
    acctHeroTitle: "Guarda tu Pokédex en la nube",
    acctHeroText: "Tus capturas, rachas y estadísticas en todos tus dispositivos. El servidor comprueba cada partida: nadie puede inventarse las suyas.",
    acctGoogle: "Continuar con Google",
    acctOrEmail: "o con tu correo",
    acctTabSignIn: "Entrar",
    acctTabSignUp: "Crear cuenta",
    acctName: "Nombre de entrenador",
    acctNamePh: "Opcional",
    acctEmail: "Correo",
    acctPassword: "Contraseña",
    acctPasswordPh: "Mínimo 6 caracteres",
    acctSignIn: "Entrar",
    acctSignUp: "Crear cuenta",
    acctWait: "Un momento…",
    acctForgot: "¿Has olvidado la contraseña?",
    acctGuest: "También puedes jugar sin cuenta: tu progreso se queda en este navegador.",
    acctPrivacy: "Privacidad",
    acctForgotTitle: "Nueva contraseña",
    acctForgotText: "Te enviamos un enlace por correo para elegir una contraseña nueva.",
    acctSendLink: "Enviar enlace",
    acctSentTitle: "Mira tu correo",
    acctSentText: "Te hemos enviado un enlace a",
    acctSentHint: "Ábrelo en este dispositivo para seguir. Si no llega, mira en spam.",
    acctBackToSignIn: "Volver a entrar",
    acctNewPasswordTitle: "Elige una contraseña nueva",
    acctNewPasswordText: "Escribe tu nueva contraseña (mínimo 6 caracteres).",
    acctNewPassword: "Contraseña nueva",
    acctSavePassword: "Guardar contraseña",
    acctPasswordSaved: "Contraseña guardada",
    acctChangePassword: "Cambiar contraseña",
    acctWelcome: "¡Hola, {name}!",
    acctSyncing: "Sincronizando…",
    acctSynced: "Sincronizado",
    acctSyncError: "Sin conexión",
    acctSyncNow: "Sincronizar ahora",
    acctSince: "Con cuenta desde {date}",
    acctCaught: "Capturados",
    acctSeen: "Vistos",
    acctSyncInfo: "El servidor comprueba cada partida que acabas y la guarda en tu cuenta.",
    acctChangePhoto: "Cambiar foto",
    acctSave: "Guardar",
    acctNameSaved: "Nombre guardado",
    acctSignOut: "Cerrar sesión",
    acctSignedOut: "Sesión cerrada. Tu progreso sigue a salvo en tu cuenta.",
    acctSignOutOffline: "No se ha podido subir parte del progreso (sin conexión). ¿Cerrar sesión igualmente? Lo que falte se perderá de este navegador.",
    acctDelete: "Borrar cuenta",
    acctDeleteConfirm: "¿Borrar tu cuenta y todo su progreso? No se puede deshacer.",
    acctDeleted: "Cuenta borrada",
    acctPickTitle: "Foto de perfil",
    acctPickPokemon: "Tus Pokémon",
    acctPickLocked: "Captura Pokémon en las partidas diarias para desbloquearlos como foto.",
    acctPickUnlocked: "Cada Pokémon que capturas se desbloquea aquí.",
    acctPickPhoto: "O una foto",
    acctUpload: "Subir una foto",
    acctGooglePhoto: "Foto de Google",
    acctPhotoSaved: "Foto cambiada",
    acctPhotoError: "No se ha podido usar esa imagen. Prueba con un JPG o PNG.",
    acctUpdated: "Progreso actualizado desde tu cuenta",
    acctConfirmed: "Correo confirmado. Entra con tu correo y tu contraseña.",
    acctImported: "Lo jugado en este navegador se ha añadido a tu cuenta",
    acctGuestShort: "Juegas sin cuenta",
    acctSaveCta: "Guarda tu progreso",
    acctSignInShort: "Entrar",
    acctView: "Ver",
    nudgeKicker: "¡Partida terminada!",
    nudgeCaught: "¡Has capturado a {name}!",
    authErrCredentials: "Correo o contraseña incorrectos.",
    authErrNotConfirmed: "Antes confirma tu correo: abre el enlace que te enviamos.",
    authErrExists: "Ese correo ya tiene cuenta. Entra con él.",
    authErrWeak: "La contraseña necesita al menos 6 caracteres.",
    authErrSamePassword: "La contraseña nueva tiene que ser distinta.",
    authErrRate: "Demasiados intentos. Espera un minuto y vuelve a probar.",
    authErrEmail: "Ese correo no parece válido.",
    authErrNetwork: "Sin conexión. Prueba otra vez en un momento.",
    authErrGeneric: "Algo ha fallado. Prueba otra vez.",
  },
};

/**
 * Texto traducido con sus huecos rellenos.
 * @param {string} key
 * @param {Record<string, string | number>} [values]
 * @param {string} [lang]
 */
export function t(key, values = {}, lang = LANG) {
  const text = STRINGS[lang]?.[key] ?? STRINGS.en[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? `{${name}}`));
}

const PREF_KEY = "epidex:lang";

/** Idioma elegido a mano por el jugador (con el selector), o null. */
export function savedLang() {
  try {
    const value = window.localStorage.getItem(PREF_KEY);
    return LANGS.includes(value) ? value : null;
  } catch {
    return null;
  }
}

/** @param {string} lang */
export function saveLang(lang) {
  try {
    window.localStorage.setItem(PREF_KEY, lang);
  } catch {
    // Sin almacenamiento: el idioma se elige por la URL igualmente.
  }
}

/**
 * Idioma que prefiere el navegador entre los disponibles, o null.
 * @param {readonly string[]} [languages] navigator.languages
 */
export function browserLang(languages = navigator.languages ?? [navigator.language]) {
  for (const tag of languages) {
    const lang = String(tag).slice(0, 2).toLowerCase();
    if (LANGS.includes(lang)) return lang;
  }
  return null;
}

/**
 * Selector de idioma y primera visita.
 *
 * - Pulsar el enlace de idioma guarda la elección.
 * - En la primera visita (sin elección guardada) a la página en inglés, si el
 *   navegador está en español, se pasa a la versión española. Solo se redirige
 *   desde la raíz en inglés: los buscadores indexan cada versión por su URL
 *   (hreflang) y un enlace a /es/ siempre abre en español.
 *
 * @returns {boolean} true si va a redirigir (no hace falta arrancar el juego).
 */
export function setupLanguage() {
  const links = /** @type {NodeListOf<HTMLAnchorElement>} */ (document.querySelectorAll("a[data-lang]"));
  for (const link of links) {
    link.addEventListener("click", () => saveLang(link.dataset.lang ?? ""));
    // Conserva ?fecha= al cambiar de idioma (pruebas de otro día).
    if (window.location.search) link.search = window.location.search;
  }
  const wanted = savedLang() ?? browserLang();
  if (wanted && wanted !== LANG && LANG === "en") {
    const target = [...links].find((a) => a.dataset.lang === wanted);
    if (target) {
      window.location.replace(target.href);
      return true;
    }
  }
  return false;
}
