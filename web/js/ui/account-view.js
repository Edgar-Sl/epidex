/**
 * "Tu cuenta": el diálogo para entrar (Google o correo), la ficha de entrenador
 * con su foto y su nombre, y el selector de foto de perfil.
 *
 * Pinta según `cloud.state` y una vista local ("auth", "forgot", "sent",
 * "recovery", "profile", "avatar"). Las llamadas a Supabase están en app/cloud.js.
 */

import * as cloud from "../app/cloud.js";
import { avatarChoices, avatarSrc, cleanName, isPokemonAvatar } from "../core/avatar.js";
import { dexCounts } from "../core/dex.js";
import { h } from "./dom.js";

/** Lado de la foto subida (cuadrada, en WebP). */
const UPLOAD_SIZE = 256;

/** <svg><use href="#id"/></svg> (h() no crea elementos SVG). */
function icon(id, cls = "") {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("aria-hidden", "true");
  if (cls) svg.setAttribute("class", cls);
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", `#${id}`);
  svg.append(use);
  return svg;
}

/**
 * Círculo con la foto de perfil. Los Pokémon van sobre la pantalla LCD; las
 * fotos llenan el círculo.
 * @param {string | null | undefined} avatar
 * @param {string} dataDir
 * @param {string} [size] "sm" | "md" | "lg"
 */
export function avatarEl(avatar, dataDir, size = "md") {
  const kind = isPokemonAvatar(avatar) ? "pk" : "photo";
  const img = h("img", { src: avatarSrc(avatar, dataDir), alt: "", decoding: "async", referrerpolicy: "no-referrer" });
  // Si la foto ya no existe (borrada, Google caducada...), Pikachu.
  img.addEventListener("error", () => {
    const fallback = avatarSrc(null, dataDir);
    if (!img.src.endsWith(fallback)) {
      img.src = fallback;
      img.parentElement?.classList.replace("avatar--photo", "avatar--pk");
    }
  }, { once: true });
  return h("span", { class: `avatar avatar--${size} avatar--${kind}` }, img);
}

/** Recorta al centro, reduce y comprime una imagen elegida por el usuario. */
async function toSquareWebp(file) {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = UPLOAD_SIZE;
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(
    bitmap,
    (bitmap.width - side) / 2,
    (bitmap.height - side) / 2,
    side,
    side,
    0,
    0,
    UPLOAD_SIZE,
    UPLOAD_SIZE,
  );
  bitmap.close?.();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", 0.86));
  // Safari antiguo no sabe hacer WebP: entonces JPEG.
  if (blob && blob.type === "image/webp") return blob;
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.86));
}

/**
 * @param {Object} options
 * @param {HTMLDialogElement} options.dialog
 * @param {HTMLElement} options.body
 * @param {(key: string, values?: object) => string} options.t
 * @param {string} options.dataDir
 * @param {string} options.locale
 * @param {string} options.legalHref
 * @param {(message: string, options?: object) => void} options.toast
 * @param {() => any} options.getDex
 * @param {() => void} [options.onOpenFriends] Abre "Amigos".
 * @param {(after?: {reopen?: boolean, notes?: string[]}) => void} options.onProgressChanged
 *   Al entrar con progreso nuevo o al salir: recarga (y, tras recargar, reabre la ficha y avisa).
 */
export function createAccountView({ dialog, body, t, dataDir, locale, legalHref, toast, getDex, onProgressChanged, onOpenFriends }) {
  /** @type {"auth" | "forgot" | "sent" | "recovery" | "profile" | "avatar"} */
  let view = "auth";
  let authMode = "signin"; // o "signup"
  let busy = false;
  let message = { text: "", tone: "" };
  let sentTo = "";
  let lastEmail = "";

  const setMessage = (text = "", tone = "error") => {
    message = { text, tone };
  };

  /** Ejecuta una acción con el formulario bloqueado y el error explicado. */
  async function run(action) {
    if (busy) return;
    busy = true;
    setMessage();
    render();
    try {
      await action();
    } catch (error) {
      console.warn(error);
      setMessage(t(cloud.errorKey(error)));
    } finally {
      busy = false;
      render();
    }
  }

  const header = (title, back) =>
    h(
      "div",
      { class: "card-header" },
      back
        ? (() => {
            const btn = h("button", { type: "button", class: "round-btn round-btn--plain acct-back", "aria-label": t("acctBack") }, icon("i-back"));
            btn.addEventListener("click", back);
            return btn;
          })()
        : h("span"),
      h("h2", { id: "account-title", text: title }),
      (() => {
        const close = h("button", { type: "button", class: "round-btn round-btn--plain", "aria-label": t("acctClose") }, icon("i-close"));
        close.addEventListener("click", () => dialog.close());
        return close;
      })(),
    );

  const msg = () =>
    message.text ? h("p", { class: `acct-msg acct-msg--${message.tone}`, role: "alert", text: message.text }) : "";

  const field = ({ label, ...attrs }) =>
    h("label", { class: "acct-field" }, h("span", { text: label }), h("input", { ...attrs, disabled: busy }));

  // ---- Sin sesión: Google o correo y contraseña ----------------------------------

  function authView() {
    // Mientras carga el botón oficial de Google (o si no carga), el nuestro.
    const fallback = h("button", { type: "button", class: "google-btn", disabled: busy }, icon("i-google", "google-g"), h("span", { text: t("acctGoogle") }));
    fallback.addEventListener("click", () => run(() => cloud.signInWithGoogle()));
    const google = h("div", { class: "google-slot" }, fallback);
    if (!busy) {
      cloud.renderGoogleButton(google, { locale, onCredential: (signIn) => completeSignIn(signIn) }).then((ok) => {
        if (ok) google.classList.add("is-official");
      });
    }

    const tabs = h(
      "div",
      { class: "acct-tabs", role: "tablist" },
      ...["signin", "signup"].map((mode) => {
        const tab = h("button", {
          type: "button",
          role: "tab",
          class: "acct-tab",
          "aria-selected": String(authMode === mode),
          text: t(mode === "signin" ? "acctTabSignIn" : "acctTabSignUp"),
        });
        tab.addEventListener("click", () => {
          authMode = mode;
          setMessage();
          render();
          body.querySelector("input")?.focus();
        });
        return tab;
      }),
    );

    const signup = authMode === "signup";
    const form = h(
      "form",
      { class: "acct-form", novalidate: true },
      signup ? field({ label: t("acctName"), name: "name", type: "text", autocomplete: "nickname", maxlength: 24, placeholder: t("acctNamePh") }) : "",
      field({ label: t("acctEmail"), name: "email", type: "email", autocomplete: "email", required: true, value: lastEmail, inputmode: "email" }),
      field({
        label: t("acctPassword"),
        name: "password",
        type: "password",
        autocomplete: signup ? "new-password" : "current-password",
        required: true,
        minlength: 6,
        placeholder: signup ? t("acctPasswordPh") : "",
      }),
      msg(),
      h("button", { type: "submit", class: "big-btn", disabled: busy, text: busy ? t("acctWait") : t(signup ? "acctSignUp" : "acctSignIn") }),
    );
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const data = new FormData(form);
      const email = String(data.get("email") ?? "").trim();
      const password = String(data.get("password") ?? "");
      lastEmail = email;
      if (!/^\S+@\S+\.\S+$/.test(email)) return (setMessage(t("authErrEmail")), render());
      if (password.length < 6) return (setMessage(t("authErrWeak")), render());
      run(async () => {
        if (signup) {
          const { needsConfirmation } = await cloud.signUp(email, password, String(data.get("name") ?? ""));
          if (needsConfirmation) {
            sentTo = email;
            view = "sent";
            return;
          }
        } else {
          await cloud.signIn(email, password);
        }
        await afterSignIn();
      });
    });

    const forgot = h("button", { type: "button", class: "text-btn acct-forgot", text: t("acctForgot") });
    forgot.addEventListener("click", () => {
      view = "forgot";
      setMessage();
      render();
    });

    return [
      header(t("acctTitle")),
      h(
        "div",
        { class: "acct-hero" },
        h(
          "div",
          { class: "acct-hero-team", "aria-hidden": "true" },
          avatarEl("pk:all/art/514792fedf.webp", dataDir, "md"),
          avatarEl(null, dataDir, "lg"),
          avatarEl("pk:all/art/d9878ca1fb.webp", dataDir, "md"),
        ),
        h("p", { class: "acct-hero-title", text: t("acctHeroTitle") }),
        h("p", { class: "acct-hero-text", text: t("acctHeroText") }),
      ),
      google,
      h("p", { class: "acct-divider" }, h("span", { text: t("acctOrEmail") })),
      tabs,
      form,
      signup ? "" : forgot,
      h(
        "p",
        { class: "acct-foot" },
        t("acctGuest") + " ",
        h("a", { href: legalHref, text: t("acctPrivacy") }),
      ),
    ];
  }

  /** Termina de entrar con Google (botón oficial) con la ficha abierta. */
  function completeSignIn(signIn) {
    view = "auth";
    if (!dialog.open) dialog.showModal();
    return run(async () => {
      await signIn();
      await afterSignIn();
    });
  }

  async function afterSignIn() {
    const changes = await cloud.sync().catch(() => 0);
    view = "profile";
    const notes = [t("acctWelcome", { name: cloud.state.profile?.name ?? "" })];
    if (cloud.state.imported > 0) notes.push(t("acctImported"));
    // Con progreso nuevo se recarga (para que la partida y el menú lo lean) y la
    // ficha se vuelve a abrir; los avisos se enseñan después.
    if (changes > 0) onProgressChanged({ reopen: true, notes });
    else for (const note of notes) toast(note, { tone: "success", duration: 3200 });
  }

  function forgotView() {
    const form = h(
      "form",
      { class: "acct-form", novalidate: true },
      h("p", { class: "acct-text", text: t("acctForgotText") }),
      field({ label: t("acctEmail"), name: "email", type: "email", autocomplete: "email", required: true, value: lastEmail }),
      msg(),
      h("button", { type: "submit", class: "big-btn", disabled: busy, text: busy ? t("acctWait") : t("acctSendLink") }),
    );
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const email = String(new FormData(form).get("email") ?? "").trim();
      lastEmail = email;
      if (!/^\S+@\S+\.\S+$/.test(email)) return (setMessage(t("authErrEmail")), render());
      run(async () => {
        await cloud.resetPassword(email);
        sentTo = email;
        view = "sent";
      });
    });
    return [header(t("acctForgotTitle"), () => ((view = "auth"), setMessage(), render())), form];
  }

  function sentView() {
    const back = h("button", { type: "button", class: "big-btn big-btn--quiet", text: t("acctBackToSignIn") });
    back.addEventListener("click", () => {
      view = "auth";
      authMode = "signin";
      render();
    });
    return [
      header(t("acctSentTitle")),
      h(
        "div",
        { class: "acct-sent" },
        h("span", { class: "acct-sent-icon", "aria-hidden": "true" }, icon("i-mail")),
        h("p", {}, t("acctSentText") + " ", h("strong", { text: sentTo })),
        h("p", { class: "acct-text", text: t("acctSentHint") }),
      ),
      back,
    ];
  }

  function recoveryView() {
    const form = h(
      "form",
      { class: "acct-form", novalidate: true },
      h("p", { class: "acct-text", text: t("acctNewPasswordText") }),
      field({ label: t("acctNewPassword"), name: "password", type: "password", autocomplete: "new-password", required: true, minlength: 6 }),
      msg(),
      h("button", { type: "submit", class: "big-btn", disabled: busy, text: busy ? t("acctWait") : t("acctSavePassword") }),
    );
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const password = String(new FormData(form).get("password") ?? "");
      if (password.length < 6) return (setMessage(t("authErrWeak")), render());
      run(async () => {
        await cloud.updatePassword(password);
        toast(t("acctPasswordSaved"), { tone: "success" });
        view = "profile";
      });
    });
    const back = cloud.state.user && !cloud.state.recovery ? () => ((view = "profile"), setMessage(), render()) : undefined;
    return [header(t("acctNewPasswordTitle"), back), form];
  }

  // ---- Con sesión: ficha de entrenador -------------------------------------------

  function syncPill() {
    const s = cloud.state;
    const [cls, key] = s.syncing
      ? ["busy", "acctSyncing"]
      : s.syncError
        ? ["error", "acctSyncError"]
        : s.lastSync
          ? ["ok", "acctSynced"]
          : ["busy", "acctSyncing"];
    const pill = h("button", { type: "button", class: `sync-pill sync-pill--${cls}`, title: t("acctSyncNow") }, h("i", { "aria-hidden": "true" }), h("span", { text: t(key) }));
    pill.addEventListener("click", () =>
      cloud.sync().then(
        (n) => n > 0 && onProgressChanged({ reopen: true, notes: [t("acctUpdated")] }),
        () => {},
      ),
    );
    return pill;
  }

  function friendsBtn() {
    if (!onOpenFriends) return "";
    const btn = h("button", { type: "button", class: "big-btn big-btn--yellow" }, icon("i-friends"), t("frTitle"));
    btn.addEventListener("click", () => {
      dialog.close();
      onOpenFriends();
    });
    return btn;
  }

  function profileView() {
    const s = cloud.state;
    const profile = s.profile ?? { name: "…", avatar: null };
    const { caught, seen } = dexCounts(getDex());
    const since = profile.created_at
      ? new Intl.DateTimeFormat(locale, { month: "short", year: "numeric" }).format(new Date(profile.created_at))
      : "";

    const photo = h("button", { type: "button", class: "trainer-photo", "aria-label": t("acctChangePhoto"), title: t("acctChangePhoto") },
      avatarEl(profile.avatar, dataDir, "xl"),
      h("span", { class: "trainer-photo-edit", "aria-hidden": "true" }, icon("i-pencil")),
    );
    photo.addEventListener("click", () => {
      view = "avatar";
      setMessage();
      render();
    });

    const nameForm = h(
      "form",
      { class: "trainer-name-form" },
      h("label", { class: "visually-hidden", for: "trainer-name", text: t("acctName") }),
      h("input", { id: "trainer-name", name: "name", type: "text", maxlength: 24, value: profile.name ?? "", autocomplete: "nickname", class: "trainer-name-input", disabled: busy }),
      h("button", { type: "submit", class: "trainer-name-save", disabled: busy, text: t("acctSave") }),
    );
    nameForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = cleanName(new FormData(nameForm).get("name"));
      if (!name || name === profile.name) return;
      run(async () => {
        await cloud.updateProfile({ name });
        toast(t("acctNameSaved"), { tone: "success" });
      });
    });

    const changePhoto = h("button", { type: "button", class: "big-btn" }, icon("i-camera"), t("acctChangePhoto"));
    changePhoto.addEventListener("click", () => {
      view = "avatar";
      setMessage();
      render();
    });

    const signOut = h("button", { type: "button", class: "big-btn big-btn--quiet", disabled: busy, text: t("acctSignOut") });
    signOut.addEventListener("click", () =>
      run(async () => {
        let ok = await cloud.signOut();
        if (!ok && window.confirm(t("acctSignOutOffline"))) ok = await cloud.signOut({ force: true });
        if (!ok) return;
        view = "auth";
        onProgressChanged({ notes: [t("acctSignedOut")] });
      }),
    );

    const switchAcct = h("button", { type: "button", class: "big-btn big-btn--quiet", disabled: busy, text: t("acctSwitch") });
    switchAcct.addEventListener("click", () =>
      run(async () => {
        let ok = await cloud.signOut();
        if (!ok && window.confirm(t("acctSignOutOffline"))) ok = await cloud.signOut({ force: true });
        if (!ok) return;
        view = "auth";
        onProgressChanged({ reopen: "always", notes: [t("acctSignedOut")] });
      }),
    );

    const extras = h("div", { class: "acct-extras" });
    if (cloud.hasPassword()) {
      const pw = h("button", { type: "button", class: "text-btn", text: t("acctChangePassword") });
      pw.addEventListener("click", () => ((view = "recovery"), setMessage(), render()));
      extras.append(pw);
    }
    const del = h("button", { type: "button", class: "text-btn text-btn--danger", text: t("acctDelete") });
    del.addEventListener("click", () => {
      if (!window.confirm(t("acctDeleteConfirm"))) return;
      run(async () => {
        await cloud.deleteAccount();
        view = "auth";
        toast(t("acctDeleted"));
      });
    });
    extras.append(del);

    return [
      header(t("acctTrainerCard")),
      h(
        "section",
        { class: "trainer-card" },
        h("div", { class: "trainer-card-top" }, h("span", { class: "trainer-card-kicker", text: "TRAINER ID" }), syncPill()),
        h(
          "div",
          { class: "trainer-card-main" },
          photo,
          h(
            "div",
            { class: "trainer-card-info" },
            nameForm,
            h("p", { class: "trainer-email", text: s.user?.email ?? "" }),
            since ? h("p", { class: "trainer-since", text: t("acctSince", { date: since }) }) : "",
          ),
        ),
        h(
          "dl",
          { class: "trainer-stats" },
          h("div", {}, h("dt", { text: t("acctCaught") }), h("dd", { class: "digits", text: String(caught) })),
          h("div", {}, h("dt", { text: t("acctSeen") }), h("dd", { class: "digits", text: String(seen) })),
        ),
      ),
      msg(),
      h("p", { class: "acct-text acct-text--center", text: t("acctSyncInfo") }),
      h("div", { class: "acct-actions" }, friendsBtn(), changePhoto),
      h("div", { class: "acct-actions acct-actions--row" }, switchAcct, signOut),
      extras,
    ];
  }

  // ---- Selector de foto ----------------------------------------------------------------

  function avatarView() {
    const current = cloud.state.profile?.avatar ?? null;
    const choices = avatarChoices(getDex());
    const choose = (value) =>
      run(async () => {
        await cloud.setAvatar(value);
        toast(t("acctPhotoSaved"), { tone: "success" });
        view = "profile";
      });

    const grid = h(
      "ul",
      { class: "avatar-grid" },
      ...choices.map((c) => {
        const selected = (current ?? "pk:all/art/da5bfb3112.webp") === c.value;
        const btn = h(
          "button",
          { type: "button", class: "avatar-choice", "aria-pressed": String(selected), title: c.name, "aria-label": c.name, disabled: busy },
          avatarEl(c.value, dataDir, "md"),
        );
        btn.addEventListener("click", () => !selected && choose(c.value));
        return h("li", {}, btn);
      }),
    );

    const file = h("input", { type: "file", accept: "image/*", class: "visually-hidden", id: "avatar-file" });
    file.addEventListener("change", () => {
      const picked = file.files?.[0];
      if (!picked) return;
      run(async () => {
        const blob = await toSquareWebp(picked).catch(() => null);
        if (!blob) throw new Error("bad image");
        await cloud.uploadAvatar(blob);
        toast(t("acctPhotoSaved"), { tone: "success" });
        view = "profile";
      }).then(() => {
        if (message.text && message.text === t("authErrGeneric")) setMessage(t("acctPhotoError"));
      });
    });
    const upload = h("label", { class: "photo-option", for: "avatar-file" }, icon("i-camera"), h("span", { text: t("acctUpload") }));

    const options = h("div", { class: "photo-options" }, upload, file);
    const google = cloud.providerPhoto();
    if (google) {
      const g = h("button", { type: "button", class: "photo-option", "aria-pressed": String(current === google), disabled: busy },
        avatarEl(google, dataDir, "sm"),
        h("span", { text: t("acctGooglePhoto") }),
      );
      g.addEventListener("click", () => current !== google && choose(google));
      options.prepend(g);
    }

    const locked = choices.length <= 5;
    return [
      header(t("acctPickTitle"), () => ((view = "profile"), setMessage(), render())),
      h("p", { class: "acct-section-title" }, t("acctPickPokemon"), h("span", { class: "acct-count digits", text: String(choices.length) })),
      h("p", { class: "acct-text", text: t(locked ? "acctPickLocked" : "acctPickUnlocked") }),
      grid,
      h("p", { class: "acct-section-title", text: t("acctPickPhoto") }),
      options,
      msg(),
    ];
  }

  // ---- Pintar ----------------------------------------------------------------------------

  function render() {
    const s = cloud.state;
    if (s.status === "signed-in") {
      if (s.recovery) view = "recovery";
      else if (["auth", "forgot", "sent"].includes(view)) view = "profile";
    } else if (["profile", "avatar", "recovery"].includes(view)) {
      view = "auth";
    }
    const views = { auth: authView, forgot: forgotView, sent: sentView, recovery: recoveryView, profile: profileView, avatar: avatarView };
    const focused = document.activeElement?.getAttribute("name");
    // Lo que se estaba escribiendo sobrevive al repintado.
    const typed = new Map(
      [...body.querySelectorAll("input[name]")].map((i) => [i.getAttribute("name"), /** @type {HTMLInputElement} */ (i).value]),
    );
    const sameView = body.dataset.view === view && ["auth", "forgot", "recovery"].includes(view);
    body.replaceChildren(...views[view]().filter(Boolean));
    if (sameView) {
      for (const input of /** @type {NodeListOf<HTMLInputElement>} */ (body.querySelectorAll("input[name]"))) {
        const value = typed.get(input.getAttribute("name"));
        if (value !== undefined && input.type !== "file") input.value = value;
      }
    }
    body.dataset.view = view;
    body.setAttribute("aria-busy", String(busy));
    // Que al repintar no se pierda el campo en el que se escribía.
    if (focused && dialog.open) /** @type {HTMLElement | null} */ (body.querySelector(`[name="${focused}"]`))?.focus();
  }

  cloud.events.addEventListener("change", () => {
    if (dialog.open && !busy) render();
  });

  return {
    completeSignIn,
    open() {
      setMessage();
      if (cloud.state.status !== "signed-in" && !["sent", "forgot"].includes(view)) view = "auth";
      render();
      dialog.showModal();
      // Precarga la librería mientras se elige cómo entrar.
      if (cloud.state.status !== "signed-in") cloud.client().catch(() => {});
    },
    render,
    /** Para enseñar un aviso que vuelve en la URL (enlace caducado, correo confirmado...). */
    showError(text, tone = "error") {
      setMessage(text, tone);
      view = "auth";
      render();
      dialog.showModal();
    },
  };
}
