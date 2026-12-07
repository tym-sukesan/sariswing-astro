/**
 * Gosaki-only Cloudflare Turnstile helper.
 *
 * The site key is public. The secret stays in the Supabase Auth dashboard
 * and must never be passed here, rendered, or logged. A format check cannot
 * prove that a value is a site key rather than a secret.
 *
 * No client-side "captcha required" flag: a missing token still allows the
 * auth request, and Supabase decides. Turning Dashboard CAPTCHA off restores
 * sign-in without a redeploy. Whether a request that still carries a token
 * succeeds while Dashboard CAPTCHA is off is not verified here.
 */

export const GOSAKI_TURNSTILE_SITE_KEY_ENV = "PUBLIC_GOSAKI_TURNSTILE_SITE_KEY";

export const GOSAKI_TURNSTILE_SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

export const GOSAKI_TURNSTILE_CAPTCHA_MESSAGE =
  "セキュリティ確認に失敗しました。もう一度お試しください。";

export const GOSAKI_TURNSTILE_LOADING_MESSAGE =
  "セキュリティ確認を読み込んでいます。表示されない場合も、このまま送信できます。";

export const GOSAKI_TURNSTILE_UNAVAILABLE_MESSAGE =
  "セキュリティ確認を表示できませんでした。ページを再読み込みすると再取得できます。このまま送信することもできます。";

export const GOSAKI_TURNSTILE_EXPIRED_MESSAGE =
  "セキュリティ確認の有効期限が切れました。表示が更新されてから、もう一度お試しください。";

/** Turnstile tokens last 300 seconds. Leave a margin before that. */
export const GOSAKI_TURNSTILE_TOKEN_TTL_MS = 290_000;

/**
 * Official Cloudflare dummy site keys. These are public test keys.
 * Production builds must not bake them.
 */
const TURNSTILE_TEST_SITE_KEYS = new Set([
  "1x00000000000000000000AA",
  "2x00000000000000000000AB",
  "3x00000000000000000000FF",
]);

/**
 * Official Cloudflare dummy secret keys. They are longer than the dummy
 * site keys and must never be treated as a public site key.
 */
const TURNSTILE_TEST_SECRET_KEYS = new Set([
  "1x0000000000000000000000000000000AA",
  "2x0000000000000000000000000000000AA",
  "3x0000000000000000000000000000000AA",
]);

/** Cloudflare Turnstile API: sitekey max length is 32 characters. */
const TURNSTILE_SITE_KEY_MAX_LENGTH = 32;
const PRODUCTION_SITE_KEY_PATTERN = /^0x[A-Za-z0-9_-]{16,30}$/;

/**
 * @param {unknown} value
 * @returns {{ kind: "unset" | "invalid" | "test" | "production", siteKey: string }}
 */
export function classifyGosakiTurnstileSiteKey(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return { kind: "unset", siteKey: "" };
  if (TURNSTILE_TEST_SECRET_KEYS.has(raw) || raw.length > TURNSTILE_SITE_KEY_MAX_LENGTH) {
    return { kind: "invalid", siteKey: "" };
  }
  if (TURNSTILE_TEST_SITE_KEYS.has(raw)) return { kind: "test", siteKey: raw };
  if (
    PRODUCTION_SITE_KEY_PATTERN.test(raw) &&
    !raw.includes("service_role") &&
    !/eyJ[A-Za-z0-9_-]{8,}/.test(raw)
  ) {
    return { kind: "production", siteKey: raw };
  }
  return { kind: "invalid", siteKey: "" };
}

/**
 * @param {unknown} value
 * @returns {string}
 */
export function resolveGosakiTurnstileSiteKey(value) {
  const classified = classifyGosakiTurnstileSiteKey(value);
  if (classified.kind === "production" || classified.kind === "test") return classified.siteKey;
  return "";
}

/**
 * @param {Record<string, unknown> | null | undefined} env
 * @returns {{ siteKey: string, presence: "UNSET" | "INVALID" | "TEST" | "SET" }}
 */
export function gosakiTurnstileBuildEnv(env) {
  const classified = classifyGosakiTurnstileSiteKey(env?.[GOSAKI_TURNSTILE_SITE_KEY_ENV]);
  if (classified.kind === "unset") return { siteKey: "", presence: "UNSET" };
  if (classified.kind === "invalid") return { siteKey: "", presence: "INVALID" };
  if (classified.kind === "test") return { siteKey: classified.siteKey, presence: "TEST" };
  return { siteKey: classified.siteKey, presence: "SET" };
}

/**
 * Production package builds stop on an invalid value or a Cloudflare test key.
 * An unset site key still builds, so a local production package can be verified
 * before a key exists. Production Deploy uses
 * assertGosakiTurnstileProductionDeployEnv, which also stops when the key is unset.
 * The thrown message never includes the key.
 *
 * @param {Record<string, unknown> | null | undefined} env
 * @param {string | null | undefined} profileName
 * @returns {{ siteKey: string, presence: "UNSET" | "INVALID" | "TEST" | "SET" }}
 */
export function assertGosakiTurnstileBuildEnv(env, profileName) {
  const result = gosakiTurnstileBuildEnv(env);
  const production = String(profileName ?? "") === "production";
  if (result.presence === "INVALID" || (production && result.presence === "TEST")) {
    throw new Error(
      `Gosaki ${production ? "production" : "package"} build stopped: ${GOSAKI_TURNSTILE_SITE_KEY_ENV} is ${result.presence}`,
    );
  }
  return result;
}

/**
 * Production Deploy requires a real public site key.
 * UNSET, INVALID, and TEST all stop the deploy. The message never includes the key.
 *
 * @param {Record<string, unknown> | null | undefined} env
 * @returns {{ siteKey: string, presence: "SET" }}
 */
export function assertGosakiTurnstileProductionDeployEnv(env) {
  const result = gosakiTurnstileBuildEnv(env);
  if (result.presence !== "SET") {
    throw new Error(
      `Gosaki production deploy stopped: ${GOSAKI_TURNSTILE_SITE_KEY_ENV} is ${result.presence}`,
    );
  }
  return { siteKey: result.siteKey, presence: "SET" };
}

/**
 * @param {number} occurrences
 */
export function assertGosakiTurnstileSiteKeyBaked(occurrences) {
  const count = Number(occurrences);
  if (!Number.isFinite(count) || count < 1) {
    throw new Error("Gosaki production deploy stopped: site key was not baked into public-dist");
  }
}

/**
 * @param {unknown} error
 * @returns {{ message: string, code: string, error_code: string, status: number, error: string, name: string }}
 */
export function normalizeGosakiAuthError(error) {
  if (!error || typeof error !== "object") {
    return { message: String(error ?? ""), code: "", error_code: "", status: 0, error: "", name: "" };
  }
  const record = /** @type {Record<string, unknown>} */ (error);
  const nested =
    record.error && typeof record.error === "object"
      ? /** @type {Record<string, unknown>} */ (record.error)
      : null;
  const text = (value) => (value == null ? "" : String(value));
  return {
    name: text(record.name),
    message: text(record.message || nested?.message),
    code: text(record.code || nested?.code),
    error_code: text(record.error_code || nested?.error_code),
    status: Number(record.status || nested?.status || 0),
    error: typeof record.error === "string" ? record.error : "",
  };
}

/**
 * @param {unknown} error
 * @returns {boolean}
 */
export function isGosakiCaptchaRejection(error) {
  const normalized = normalizeGosakiAuthError(error);
  const text = [normalized.code, normalized.error_code, normalized.error, normalized.message]
    .join(" ")
    .toLowerCase();
  return text.includes("captcha");
}

/**
 * @param {{
 *   siteKey?: unknown,
 *   root?: ParentNode | null,
 *   autoload?: boolean,
 *   documentRef?: Document | null,
 *   globalTarget?: Record<string, unknown> | null,
 *   now?: () => number,
 *   loadScript?: (src: string) => Promise<void>,
 *   getTurnstile?: () => { render?: Function, reset?: Function } | null,
 * }} [options]
 */
export function installGosakiTurnstile(options = {}) {
  const siteKey = resolveGosakiTurnstileSiteKey(options.siteKey);
  const doc =
    options.documentRef ?? (typeof document !== "undefined" ? document : null);
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  /** @type {WeakMap<object, { token: string, issuedAt: number, widgetId: unknown, inFlight: boolean, mountStarted: boolean, mountPromise: Promise<boolean> | null }>} */
  const slots = new WeakMap();
  /** @type {Set<string>} */
  const consumedTokens = new Set();

  /** @type {Promise<boolean> | null} */
  let scriptPromise = null;
  let scriptFailed = false;

  function rememberConsumed(token) {
    if (!token) return;
    consumedTokens.add(token);
  }

  function slotFor(el) {
    let slot = slots.get(el);
    if (!slot) {
      slot = {
        token: "",
        issuedAt: 0,
        widgetId: null,
        inFlight: false,
        mountStarted: false,
        mountPromise: null,
      };
      slots.set(el, slot);
    }
    return slot;
  }

  function statusNodeFor(el) {
    if (!el) return null;
    const scope =
      (typeof el.closest === "function" ? el.closest("form") : null) || el.parentElement || null;
    if (!scope || typeof scope.querySelector !== "function") return null;
    return scope.querySelector("[data-gosaki-turnstile-status]");
  }

  function setStatus(el, message) {
    const node = statusNodeFor(el);
    if (!node) return;
    node.textContent = message || "";
    node.hidden = !message;
  }

  function getTurnstile() {
    if (typeof options.getTurnstile === "function") return options.getTurnstile();
    const host = options.globalTarget ?? (typeof window !== "undefined" ? window : null);
    return host && /** @type {any} */ (host).turnstile ? /** @type {any} */ (host).turnstile : null;
  }

  function resetWidget(slot) {
    if (!slot || slot.widgetId == null) return;
    let turnstile = null;
    try {
      turnstile = getTurnstile();
    } catch {
      turnstile = null;
    }
    if (!turnstile || typeof turnstile.reset !== "function") return;
    try {
      turnstile.reset(slot.widgetId);
    } catch {
      /* A widget reset failure must not block the auth request. */
    }
  }

  function defaultLoadScript(src) {
    return new Promise((resolve, reject) => {
      if (!doc || typeof doc.createElement !== "function" || !doc.head) {
        reject(new Error("turnstile document unavailable"));
        return;
      }
      const existing = doc.querySelector?.("script[data-gosaki-turnstile-api]");
      const script = existing || doc.createElement("script");
      if (existing && existing.dataset?.loaded === "true") {
        resolve();
        return;
      }
      script.src = src;
      script.async = true;
      script.defer = true;
      script.dataset.gosakiTurnstileApi = "true";
      script.onload = () => {
        script.dataset.loaded = "true";
        resolve();
      };
      script.onerror = () => reject(new Error("turnstile script failed"));
      if (!existing) doc.head.appendChild(script);
    });
  }

  function ensureScript() {
    if (!siteKey || scriptFailed) return Promise.resolve(false);
    if (scriptPromise) return scriptPromise;
    const load = options.loadScript ?? defaultLoadScript;
    scriptPromise = Promise.resolve()
      .then(() => load(GOSAKI_TURNSTILE_SCRIPT_SRC))
      .then(() => true)
      .catch(() => {
        scriptFailed = true;
        return false;
      });
    return scriptPromise;
  }

  /**
   * @param {object | null | undefined} el
   * @returns {Promise<boolean>}
   */
  function mount(el) {
    if (!el || !siteKey) return Promise.resolve(false);
    const slot = slotFor(el);
    if (slot.mountStarted) return slot.mountPromise ?? Promise.resolve(false);
    slot.mountStarted = true;
    setStatus(el, GOSAKI_TURNSTILE_LOADING_MESSAGE);
    slot.mountPromise = ensureScript().then((ok) => {
      if (!ok) {
        el.hidden = true;
        setStatus(el, GOSAKI_TURNSTILE_UNAVAILABLE_MESSAGE);
        return false;
      }
      let turnstile = null;
      try {
        turnstile = getTurnstile();
      } catch {
        turnstile = null;
      }
      if (!turnstile || typeof turnstile.render !== "function") {
        el.hidden = true;
        setStatus(el, GOSAKI_TURNSTILE_UNAVAILABLE_MESSAGE);
        return false;
      }
      try {
        slot.widgetId = turnstile.render(el, {
          sitekey: siteKey,
          callback(token) {
            const next = String(token ?? "").trim();
            if (!next || consumedTokens.has(next)) return;
            slot.token = next;
            slot.issuedAt = now();
            setStatus(el, "");
          },
          "expired-callback"() {
            slot.token = "";
            slot.issuedAt = 0;
            setStatus(el, GOSAKI_TURNSTILE_EXPIRED_MESSAGE);
            resetWidget(slot);
          },
          "error-callback"() {
            slot.token = "";
            slot.issuedAt = 0;
            setStatus(el, GOSAKI_TURNSTILE_UNAVAILABLE_MESSAGE);
          },
        });
        el.hidden = false;
        return true;
      } catch {
        el.hidden = true;
        slot.widgetId = null;
        setStatus(el, GOSAKI_TURNSTILE_UNAVAILABLE_MESSAGE);
        return false;
      }
    });
    return slot.mountPromise;
  }

  /**
   * @param {ParentNode | null | undefined} root
   */
  function mountAll(root) {
    const scope = root || doc;
    if (!scope || !siteKey || typeof scope.querySelectorAll !== "function") {
      return Promise.resolve(false);
    }
    const nodes = Array.from(scope.querySelectorAll("[data-gosaki-turnstile]"));
    return Promise.all(nodes.map((node) => mount(node))).then(() => true);
  }

  /**
   * Mark the current token consumed. The widget is reset later, from finishAttempt.
   *
   * @param {object | null | undefined} el
   * @returns {{ send: boolean, captchaToken: string | undefined }}
   */
  function beginAttempt(el) {
    /** @type {ReturnType<typeof slotFor> | null} */
    let slot = null;
    try {
      slot = el ? slotFor(el) : null;
      if (slot?.inFlight) return { send: false, captchaToken: undefined };
      if (slot) slot.inFlight = true;
      const token = slot?.token ? String(slot.token) : "";
      const issuedAt = slot?.issuedAt || 0;
      if (slot) {
        slot.token = "";
        slot.issuedAt = 0;
      }
      const fresh =
        Boolean(token) &&
        !consumedTokens.has(token) &&
        issuedAt > 0 &&
        now() - issuedAt < GOSAKI_TURNSTILE_TOKEN_TTL_MS;
      if (token) rememberConsumed(token);
      if (!fresh) {
        if (token) setStatus(el, GOSAKI_TURNSTILE_EXPIRED_MESSAGE);
        return { send: true, captchaToken: undefined };
      }
      return { send: true, captchaToken: token };
    } catch {
      if (slot) slot.inFlight = false;
      return { send: true, captchaToken: undefined };
    }
  }

  /**
   * @param {object | null | undefined} el
   */
  function finishAttempt(el) {
    if (!el || !slots.has(el)) return;
    const slot = slots.get(el);
    if (!slot) return;
    slot.inFlight = false;
    const arrivedDuringRequest = slot.token ? String(slot.token) : "";
    if (arrivedDuringRequest) rememberConsumed(arrivedDuringRequest);
    slot.token = "";
    slot.issuedAt = 0;
    resetWidget(slot);
  }

  const api = {
    siteKeyEnabled: Boolean(siteKey),
    mount,
    mountAll,
    beginAttempt,
    finishAttempt,
    isCaptchaRejection: isGosakiCaptchaRejection,
    normalizeAuthError: normalizeGosakiAuthError,
  };

  const host =
    options.globalTarget === undefined
      ? typeof window !== "undefined"
        ? window
        : null
      : options.globalTarget;
  if (host) host.gosakiTurnstile = api;
  if (options.autoload) void mountAll(options.root);
  return api;
}
