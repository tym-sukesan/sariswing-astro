/**
 * Gosaki Turnstile checks.
 * Widget tests are mocked. HTTP checks load the vendored Supabase JS 2.50.0
 * and a fake fetch. They do not contact Supabase or Cloudflare.
 *
 * Run: node scripts/verify-gosaki-turnstile.mjs
 */

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { findTurnstileSecretMarker } from "./gosaki-production-deploy-pre-ftp-gate.mjs";
import {
  classifyResetEmailFailure,
  resetEmailStatusMessage,
} from "../templates/site-extensions/gosaki-piano/gosaki-admin-password-reset.mjs";
import {
  GOSAKI_TURNSTILE_CAPTCHA_MESSAGE,
  GOSAKI_TURNSTILE_EXPIRED_MESSAGE,
  GOSAKI_TURNSTILE_LOADING_MESSAGE,
  GOSAKI_TURNSTILE_SCRIPT_SRC,
  GOSAKI_TURNSTILE_SITE_KEY_ENV,
  GOSAKI_TURNSTILE_TOKEN_TTL_MS,
  GOSAKI_TURNSTILE_UNAVAILABLE_MESSAGE,
  assertGosakiTurnstileBuildEnv,
  assertGosakiTurnstileProductionDeployEnv,
  assertGosakiTurnstileSiteKeyBaked,
  gosakiTurnstileBuildEnv,
  installGosakiTurnstile,
  normalizeGosakiAuthError,
  resolveGosakiTurnstileSiteKey,
} from "../templates/site-extensions/gosaki-piano/gosaki-turnstile.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../..");
const toolRoot = path.resolve(__dirname, "..");
const siteKey = "0x4AAAAAAAABCdefghijk";
const testSiteKey = "1x00000000000000000000AA";
const testSecretKey = "1x0000000000000000000000000000000AA";
const fixtureEmail = "gosaki-turnstile-fixture@example.invalid";
const fixturePassword = "fixture-password-not-real";
const fixtureRedirect = "https://example.invalid/admin/reset-password/";

let passed = 0;
let failed = 0;

function assert(name, cond, detail = "") {
  if (cond) {
    passed += 1;
    console.log(`PASS ${name}`);
  } else {
    failed += 1;
    console.error(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const helperSrc = fs.readFileSync(
  path.join(toolRoot, "templates/site-extensions/gosaki-piano/gosaki-turnstile.mjs"),
  "utf8",
);
const adminPage = fs.readFileSync(
  path.join(toolRoot, "templates/site-extensions/gosaki-piano/GosakiStagingReadOnlyAdminPage.astro"),
  "utf8",
);
const resetPage = fs.readFileSync(
  path.join(toolRoot, "templates/site-extensions/gosaki-piano/GosakiAdminPasswordResetPage.astro"),
  "utf8",
);
const authBar = fs.readFileSync(
  path.join(toolRoot, "templates/admin-cms/gosaki/components/AdminGosakiStagingCompactAuthBar.astro"),
  "utf8",
);
const preflight = fs.readFileSync(
  path.join(toolRoot, "scripts/lib/gosaki-package-build-env-preflight.mjs"),
  "utf8",
);
const applySrc = fs.readFileSync(
  path.join(toolRoot, "scripts/lib/gosaki-staging-read-only-admin.mjs"),
  "utf8",
);
const toolPackage = JSON.parse(fs.readFileSync(path.join(toolRoot, "package.json"), "utf8"));
const rootPackage = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));

assert(
  "official turnstile script",
  GOSAKI_TURNSTILE_SCRIPT_SRC === "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit",
);
assert("helper does not log", !/console\.(log|debug|info|warn|error)/.test(helperSrc));
assert(
  "helper does not embed a secret",
  !/TURNSTILE_SECRET|CLOUDFLARE_SECRET|sb_secret/.test(helperSrc),
);
assert("no turnstile npm dependency", !JSON.stringify(toolPackage.dependencies ?? {}).includes("turnstile"));
assert("root package has no turnstile dependency", !JSON.stringify(rootPackage.dependencies ?? {}).includes("turnstile"));
assert(
  "site key unset stays empty",
  resolveGosakiTurnstileSiteKey(undefined) === "" && resolveGosakiTurnstileSiteKey("  ") === "",
);
assert("valid site key is kept", resolveGosakiTurnstileSiteKey(`  ${siteKey}  `) === siteKey);
assert(
  "malformed site key is ignored by the client",
  resolveGosakiTurnstileSiteKey("https://challenges.cloudflare.com") === "" &&
    resolveGosakiTurnstileSiteKey("eyJhbGciOiJIUzI1NiJ9.payload.sig") === "" &&
    resolveGosakiTurnstileSiteKey("service_role_secret") === "" &&
    resolveGosakiTurnstileSiteKey(testSecretKey) === "",
);
assert(
  "unset and invalid are different",
  gosakiTurnstileBuildEnv({}).presence === "UNSET" &&
    gosakiTurnstileBuildEnv({ [GOSAKI_TURNSTILE_SITE_KEY_ENV]: "not a site key" }).presence === "INVALID" &&
    gosakiTurnstileBuildEnv({ [GOSAKI_TURNSTILE_SITE_KEY_ENV]: testSecretKey }).presence === "INVALID" &&
    gosakiTurnstileBuildEnv({ [GOSAKI_TURNSTILE_SITE_KEY_ENV]: testSiteKey }).presence === "TEST" &&
    gosakiTurnstileBuildEnv({ [GOSAKI_TURNSTILE_SITE_KEY_ENV]: siteKey }).presence === "SET",
);
assert("test secret is longer than the test site key", testSecretKey.length > testSiteKey.length);
assert("staging may keep an official test site key", assertGosakiTurnstileBuildEnv(
  { [GOSAKI_TURNSTILE_SITE_KEY_ENV]: testSiteKey },
  "staging",
).presence === "TEST");
assert("production may keep an unset site key", assertGosakiTurnstileBuildEnv({}, "production").presence === "UNSET");
let deployUnsetMessage = "";
try {
  assertGosakiTurnstileProductionDeployEnv({});
} catch (err) {
  deployUnsetMessage = err instanceof Error ? err.message : String(err);
}
assert(
  "production deploy stops when the site key is unset",
  deployUnsetMessage.includes("production deploy stopped") &&
    deployUnsetMessage.includes("UNSET") &&
    !deployUnsetMessage.includes(siteKey),
);
let deployTestMessage = "";
try {
  assertGosakiTurnstileProductionDeployEnv({ [GOSAKI_TURNSTILE_SITE_KEY_ENV]: testSiteKey });
} catch (err) {
  deployTestMessage = err instanceof Error ? err.message : String(err);
}
assert(
  "production deploy stops on a test site key without logging it",
  deployTestMessage.includes("TEST") && !deployTestMessage.includes(testSiteKey),
);
let deployInvalidMessage = "";
try {
  assertGosakiTurnstileProductionDeployEnv({ [GOSAKI_TURNSTILE_SITE_KEY_ENV]: testSecretKey });
} catch (err) {
  deployInvalidMessage = err instanceof Error ? err.message : String(err);
}
assert(
  "production deploy stops on a test secret without logging it",
  deployInvalidMessage.includes("INVALID") && !deployInvalidMessage.includes(testSecretKey),
);
const deploySet = assertGosakiTurnstileProductionDeployEnv({
  [GOSAKI_TURNSTILE_SITE_KEY_ENV]: siteKey,
});
assert("production deploy keeps a real site key", deploySet.presence === "SET" && deploySet.siteKey === siteKey);
let bakedMessage = "";
try {
  assertGosakiTurnstileSiteKeyBaked(0);
} catch (err) {
  bakedMessage = err instanceof Error ? err.message : String(err);
}
assert(
  "production deploy stops when the site key was not baked",
  bakedMessage.includes("was not baked") && !bakedMessage.includes(siteKey),
);
assert("baked site key count is accepted", assertGosakiTurnstileSiteKeyBaked(2) === undefined);
assert(
  "dummy secret marker is not a production leak scan",
  findTurnstileSecretMarker(`prefix ${testSecretKey} suffix`) === "test-secret" &&
    findTurnstileSecretMarker("TURNSTILE_SECRET_KEY") === "secret-name" &&
    findTurnstileSecretMarker(siteKey) === "",
);
assert(
  "published helper does not name a turnstile secret",
  !/TURNSTILE_SECRET|CLOUDFLARE_TURNSTILE_SECRET|CF_TURNSTILE_SECRET/.test(helperSrc),
);
const maxSiteKey = `0x${"B".repeat(30)}`;
const overlongSiteKey = `0x${"C".repeat(31)}`;
assert("a 32 character site key is accepted", maxSiteKey.length === 32 && resolveGosakiTurnstileSiteKey(maxSiteKey) === maxSiteKey);
assert(
  "a 33 character value is not a site key",
  overlongSiteKey.length === 33 &&
    resolveGosakiTurnstileSiteKey(overlongSiteKey) === "" &&
    gosakiTurnstileBuildEnv({ [GOSAKI_TURNSTILE_SITE_KEY_ENV]: overlongSiteKey }).presence === "INVALID",
);
let overlongMessage = "";
try {
  assertGosakiTurnstileBuildEnv({ [GOSAKI_TURNSTILE_SITE_KEY_ENV]: overlongSiteKey }, "production");
} catch (err) {
  overlongMessage = err instanceof Error ? err.message : String(err);
}
assert(
  "production build rejects a site key longer than 32 characters",
  overlongMessage.includes("production build stopped") &&
    overlongMessage.includes("INVALID") &&
    !overlongMessage.includes(overlongSiteKey),
);
let productionTestMessage = "";
try {
  assertGosakiTurnstileBuildEnv({ [GOSAKI_TURNSTILE_SITE_KEY_ENV]: testSiteKey }, "production");
} catch (err) {
  productionTestMessage = err instanceof Error ? err.message : String(err);
}
assert(
  "production build stops on a test site key",
  productionTestMessage.includes("production build stopped") &&
    productionTestMessage.includes("TEST") &&
    !productionTestMessage.includes(testSiteKey),
);
let productionInvalidMessage = "";
try {
  assertGosakiTurnstileBuildEnv({ [GOSAKI_TURNSTILE_SITE_KEY_ENV]: testSecretKey }, "production");
} catch (err) {
  productionInvalidMessage = err instanceof Error ? err.message : String(err);
}
assert(
  "production build stops on a test secret key without logging it",
  productionInvalidMessage.includes("INVALID") && !productionInvalidMessage.includes(testSecretKey),
);
assert(
  "preflight stops instead of clearing an invalid production key",
  preflight.includes("assertGosakiTurnstileBuildEnv(base, ctx.profileName)") &&
    preflight.includes("[GOSAKI_TURNSTILE_SITE_KEY_ENV]: turnstile.siteKey") &&
    preflight.includes("turnstile.presence") &&
    !preflight.includes("TURNSTILE_SECRET"),
);

function controller(options) {
  const globalTarget = {};
  const seen = [];
  const widgets = [];
  const status = { textContent: "", hidden: true };
  const el = {
    hidden: true,
    parentElement: {
      querySelector(selector) {
        return String(selector).includes("turnstile-status") ? status : null;
      },
    },
  };
  const api = installGosakiTurnstile({
    siteKey: options.siteKey,
    globalTarget,
    autoload: false,
    now: options.now,
    root: { querySelectorAll: () => [] },
    loadScript: async (src) => {
      seen.push(src);
      if (options.failScript) throw new Error("script failed");
    },
    getTurnstile: () => {
      if (options.missingWidget) return null;
      return {
        render(node, opts) {
          if (options.failRender) throw new Error("render failed");
          widgets.push({ el: node, opts });
          return "widget-1";
        },
        reset(id) {
          widgets.push({ reset: id });
        },
      };
    },
  });
  return { api, seen, widgets, globalTarget, el, status };
}

const unset = controller({ siteKey: "" });
const unsetMounted = await unset.api.mount(unset.el);
assert("unset site key does not load the script", unsetMounted === false && unset.seen.length === 0);
const unsetFirst = unset.api.beginAttempt(unset.el);
assert("unset site key still allows the auth request", unsetFirst.send === true && unsetFirst.captchaToken === undefined);
assert("unset site key blocks a second in-flight submit", unset.api.beginAttempt(unset.el).send === false);
unset.api.finishAttempt(unset.el);
assert("unset site key allows a later manual retry", unset.api.beginAttempt(unset.el).send === true);
unset.api.finishAttempt(unset.el);

const ok = controller({ siteKey });
assert("widget mounts from the official script", (await ok.api.mount(ok.el)) === true);
assert("script src is the official url", ok.seen.length === 1 && ok.seen[0] === GOSAKI_TURNSTILE_SCRIPT_SRC);
assert("loading message stays until a token arrives", ok.status.textContent === GOSAKI_TURNSTILE_LOADING_MESSAGE);
ok.widgets[0].opts.callback("token-a");
assert("a fresh token clears the loading message", ok.status.textContent === "");
const firstToken = ok.api.beginAttempt(ok.el);
assert("successful token is sent once", firstToken.send === true && firstToken.captchaToken === "token-a");
assert("widget is not reset before the auth request ends", !ok.widgets.some((item) => item.reset === "widget-1"));
assert("in-flight submit is not sent again", ok.api.beginAttempt(ok.el).send === false);
ok.api.finishAttempt(ok.el);
assert("widget resets after the auth request ends", ok.widgets.some((item) => item.reset === "widget-1"));

const race = controller({ siteKey });
await race.api.mount(race.el);
const emptyAttempt = race.api.beginAttempt(race.el);
assert("race starts without a token", emptyAttempt.send === true && emptyAttempt.captchaToken === undefined);
race.widgets[0].opts.callback("token-during-request");
race.api.finishAttempt(race.el);
const afterReset = race.api.beginAttempt(race.el);
assert(
  "a token acquired during the request is not reused after reset",
  afterReset.send === true && afterReset.captchaToken === undefined,
);
race.api.finishAttempt(race.el);
race.widgets[0].opts.callback("token-after-reset");
const freshAfterRace = race.api.beginAttempt(race.el);
assert(
  "a token issued after reset can be used on the next attempt",
  freshAfterRace.send === true && freshAfterRace.captchaToken === "token-after-reset",
);
race.api.finishAttempt(race.el);
for (let i = 1; i <= 33; i += 1) {
  race.widgets[0].opts.callback(`consumed-${i}`);
  const sent = race.api.beginAttempt(race.el);
  assert(`consumed token ${i} is sent once`, sent.captchaToken === `consumed-${i}`);
  race.api.finishAttempt(race.el);
}
race.widgets[0].opts.callback("consumed-1");
const oldest = race.api.beginAttempt(race.el);
assert(
  "a consumed token is still rejected after more than 32 attempts",
  oldest.send === true && oldest.captchaToken === undefined,
);
race.api.finishAttempt(race.el);
ok.widgets[0].opts.callback("token-a");
const reused = ok.api.beginAttempt(ok.el);
assert("a spent token is not reused", reused.send === true && reused.captchaToken === undefined);
ok.api.finishAttempt(ok.el);
ok.widgets[0].opts.callback("token-b");
const retried = ok.api.beginAttempt(ok.el);
assert("login failure can be retried with a new token", retried.send === true && retried.captchaToken === "token-b");
ok.api.finishAttempt(ok.el);
ok.widgets[0].opts.callback("token-a");
const historical = ok.api.beginAttempt(ok.el);
assert("an older consumed token is not reused", historical.send === true && historical.captchaToken === undefined);
ok.api.finishAttempt(ok.el);
ok.widgets[0].opts.callback("token-c");
ok.widgets[0].opts["expired-callback"]();
const expired = ok.api.beginAttempt(ok.el);
assert("expired token is not sent", expired.send === true && expired.captchaToken === undefined);
assert("expiry tells the operator how to retry", ok.status.textContent === GOSAKI_TURNSTILE_EXPIRED_MESSAGE);
ok.api.finishAttempt(ok.el);
ok.widgets[0].opts.callback("token-d");
ok.widgets[0].opts["error-callback"]();
const errored = ok.api.beginAttempt(ok.el);
assert("widget error clears the token and still allows the request", errored.send === true && errored.captchaToken === undefined);
assert(
  "widget error explains reload and that submit can continue",
  ok.status.textContent === GOSAKI_TURNSTILE_UNAVAILABLE_MESSAGE,
);
ok.api.finishAttempt(ok.el);

let clock = 1_000_000;
const aged = controller({ siteKey, now: () => clock });
await aged.api.mount(aged.el);
aged.widgets[0].opts.callback("token-old");
clock += GOSAKI_TURNSTILE_TOKEN_TTL_MS;
const stale = aged.api.beginAttempt(aged.el);
assert("a token older than the turnstile lifetime is not sent", stale.send === true && stale.captchaToken === undefined);
assert("an aged token explains how to get another", aged.status.textContent === GOSAKI_TURNSTILE_EXPIRED_MESSAGE);
aged.api.finishAttempt(aged.el);

const scriptFail = controller({ siteKey, failScript: true });
assert("script failure does not throw", (await scriptFail.api.mount(scriptFail.el)) === false && scriptFail.el.hidden === true);
assert("script failure explains reload without blocking submit", scriptFail.status.textContent === GOSAKI_TURNSTILE_UNAVAILABLE_MESSAGE);
const scriptAttempt = scriptFail.api.beginAttempt(scriptFail.el);
assert("script failure still allows the auth request", scriptAttempt.send === true && scriptAttempt.captchaToken === undefined);
scriptFail.api.finishAttempt(scriptFail.el);

const widgetFail = controller({ siteKey, failRender: true });
assert("widget render failure does not throw", (await widgetFail.api.mount(widgetFail.el)) === false && widgetFail.el.hidden === true);
const widgetAttempt = widgetFail.api.beginAttempt(widgetFail.el);
assert("widget failure still allows the auth request", widgetAttempt.send === true && widgetAttempt.captchaToken === undefined);
widgetFail.api.finishAttempt(widgetFail.el);

const missing = controller({ siteKey, missingWidget: true });
assert("missing turnstile global does not throw", (await missing.api.mount(missing.el)) === false);
const missingAttempt = missing.api.beginAttempt(missing.el);
assert("missing widget still allows one auth request", missingAttempt.send === true && missingAttempt.captchaToken === undefined);
assert("missing widget blocks a second in-flight submit", missing.api.beginAttempt(missing.el).send === false);
missing.api.finishAttempt(missing.el);

const thrownCaptcha = Object.assign(new Error("rejected"), {
  code: "captcha_failed",
  error_code: "captcha_failed",
});
assert(
  "a thrown captcha error keeps its code",
  classifyResetEmailFailure(normalizeGosakiAuthError(thrownCaptcha)) === "captcha" &&
    !normalizeGosakiAuthError(thrownCaptcha).message.toLowerCase().includes("captcha"),
);
const captchaError = { message: "captcha verification process failed", code: "captcha_failed" };
assert("captcha rejection is classified", classifyResetEmailFailure(captchaError) === "captcha");
assert(
  "captcha rejection is not treated as a sent reset email",
  resetEmailStatusMessage("captcha") === GOSAKI_TURNSTILE_CAPTCHA_MESSAGE &&
    resetEmailStatusMessage("captcha") !== resetEmailStatusMessage("generic_success"),
);
assert(
  "unknown account still uses the generic success result",
  classifyResetEmailFailure({ message: "user not found" }) === "generic_success" &&
    classifyResetEmailFailure({ message: "captcha verification failed for user not found" }) === "captcha",
);
assert("loading guidance is defined", GOSAKI_TURNSTILE_LOADING_MESSAGE.includes("このまま送信できます"));

const updateStart = resetPage.indexOf('id="gosaki-password-update-form"');
const updateForm = resetPage.slice(updateStart, resetPage.indexOf("</form>", updateStart));
const signedInStart = adminPage.indexOf("function setAuthUiSignedIn");
const signedOutStart = adminPage.indexOf("function setAuthUiSignedOut");
const signedInBody = adminPage.slice(signedInStart, signedOutStart);
assert("login page does not autoload turnstile", adminPage.includes("autoload: false"));
assert("signed-in admin does not mount turnstile", !signedInBody.includes(".mount("));
assert("signed-out admin mounts turnstile", adminPage.slice(signedOutStart).includes("gosakiTurnstile.mount("));
assert("login page has a widget slot", authBar.includes('data-gosaki-turnstile="login"'));
assert("login page has turnstile guidance", authBar.includes("data-gosaki-turnstile-status"));
assert(
  "login passes captchaToken through options",
  adminPage.includes("credentials.options = {") &&
    adminPage.includes("captchaToken: attempt.captchaToken"),
);
assert("login does not put captchaToken on the credentials root", !adminPage.includes("credentials.captchaToken ="));
assert("login has one password sign-in call", adminPage.split("signInWithPassword(").length === 2);
assert("login has its own in-flight lock", adminPage.includes("var loginSubmitInFlight = false") && adminPage.includes("if (loginSubmitInFlight) return"));
assert("login captcha failure uses the Japanese message", adminPage.includes(GOSAKI_TURNSTILE_CAPTCHA_MESSAGE));
assert("reset email page loads turnstile only for the email form", resetPage.includes("autoload: true"));
assert("reset email page has a widget slot", resetPage.includes('data-gosaki-turnstile="reset-email"'));
assert("reset email page has turnstile guidance", resetPage.includes("data-gosaki-turnstile-status"));
assert("password update form has no turnstile slot", !updateForm.includes("data-gosaki-turnstile"));
assert("captcha rejection stays on the reset error path", resetPage.includes('kind === "captcha"'));
assert("reset email keeps a thrown error code", resetPage.includes("failure = normalizeGosakiAuthError(err)"));
assert("reset email has its own in-flight lock", resetPage.includes("let resetEmailInFlight = false") && resetPage.includes("if (resetEmailInFlight) return"));
assert("reset email success text is unchanged", resetPage.includes('resetEmailStatusMessage("generic_success")'));
assert("password update call is unchanged", resetPage.includes("updateUser({ password })"));
assert("one reset email call", resetPage.split("resetPasswordForEmail(").length === 2);
assert("generated admin copies the helper", applySrc.includes('path.join(path.dirname(libDest), "gosaki-turnstile.mjs")'));

for (const rel of [
  "src/scripts/admin/login.ts",
  "src/scripts/admin/forgot-password.ts",
  "src/lib/admin/staging-auth/staging-auth-ui.ts",
  "src/lib/admin/staging-auth/staging-forgot-password.ts",
  "tools/static-to-astro/templates/site-extensions/gosaki-piano/gosaki-production-deploy.ts",
  "tools/static-to-astro/templates/site-extensions/gosaki-piano/gosaki-staging-one-click-save.ts",
]) {
  const src = fs.readFileSync(path.join(repoRoot, rel), "utf8");
  assert(`${rel} is outside turnstile`, !src.includes("gosaki-turnstile") && !src.includes("captchaToken"));
}

const umdPath = path.join(
  toolRoot,
  "templates/site-extensions/gosaki-piano/vendor/supabase-js/2.50.0/umd/supabase.js",
);
const umdSandbox = {
  console,
  crypto: globalThis.crypto,
  TextEncoder: globalThis.TextEncoder,
  TextDecoder: globalThis.TextDecoder,
  URL,
  URLSearchParams,
  Response,
  Headers,
  Request,
  fetch: async () => {
    throw new Error("blocked external fetch");
  },
};
umdSandbox.self = umdSandbox;
umdSandbox.window = umdSandbox;
umdSandbox.globalThis = umdSandbox;
umdSandbox.module = { exports: {} };
umdSandbox.exports = umdSandbox.module.exports;
vm.runInNewContext(fs.readFileSync(umdPath, "utf8"), umdSandbox, { filename: "supabase-js-2.50.0-umd.js" });
const supabaseLib = umdSandbox.module.exports;
const createClient = supabaseLib.createClient || supabaseLib.default?.createClient;
assert("vendored supabase 2.50.0 exports createClient", typeof createClient === "function");

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "x-supabase-api-version": "2024-01-01",
    },
  });
}

async function withBlockedFetch(run) {
  const previous = globalThis.fetch;
  const blocked = [];
  globalThis.fetch = async (url) => {
    blocked.push(String(url));
    throw new Error("blocked external fetch");
  };
  try {
    return await run(blocked);
  } finally {
    globalThis.fetch = previous;
  }
}

function parseBody(body) {
  return JSON.parse(String(body || "{}"));
}

await withBlockedFetch(async (blocked) => {
  const calls = [];
  const client = createClient("https://gosaki-turnstile-test.example.invalid", "test-anon-key-not-real", {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      flowType: "implicit",
      storage: memoryStorage(),
    },
    global: {
      fetch: async (url, init) => {
        calls.push({ url: String(url), method: init?.method, body: String(init?.body ?? "") });
        const parsed = parseBody(init?.body);
        if (String(url).includes("grant_type=password")) {
          if (parsed.gotrue_meta_security?.captcha_token) {
            return jsonResponse(400, {
              error_code: "captcha_failed",
              msg: "captcha verification process failed",
            });
          }
          return jsonResponse(400, { error_code: "invalid_credentials", msg: "Invalid login credentials" });
        }
        if (String(url).includes("/recover")) {
          if (parsed.gotrue_meta_security?.captcha_token) {
            return jsonResponse(400, {
              error_code: "captcha_failed",
              msg: "captcha verification process failed",
            });
          }
          return jsonResponse(200, {});
        }
        throw new Error("unexpected auth url");
      },
    },
  });

  const login = await client.auth.signInWithPassword({
    email: fixtureEmail,
    password: fixturePassword,
    options: { captchaToken: "fixture-captcha-token" },
  });
  const loginBody = parseBody(calls[0]?.body);
  assert("login request is the password grant", String(calls[0]?.url).includes("/token?grant_type=password"));
  assert("login keeps the fixture email and password", loginBody.email === fixtureEmail && loginBody.password === fixturePassword);
  assert(
    "login sends gotrue_meta_security.captcha_token",
    loginBody.gotrue_meta_security?.captcha_token === "fixture-captcha-token",
  );
  assert(
    "vendored client surfaces a captcha rejection",
    classifyResetEmailFailure(normalizeGosakiAuthError(login.error)) === "captcha" &&
      normalizeGosakiAuthError(login.error).code === "captcha_failed",
  );
  assert("captcha rejection does not retry the login", calls.length === 1);

  const plain = await client.auth.signInWithPassword({
    email: fixtureEmail,
    password: fixturePassword,
  });
  const plainBody = parseBody(calls[1]?.body);
  assert(
    "login without a token still sends the auth request",
    calls.length === 2 && plainBody.email === fixtureEmail && plainBody.password === fixturePassword,
  );
  assert(
    "login without a token omits captcha_token",
    plainBody.gotrue_meta_security?.captcha_token == null,
  );
  assert(
    "a normal login failure is not classified as captcha",
    classifyResetEmailFailure(normalizeGosakiAuthError(plain.error)) !== "captcha",
  );

  const recover = await client.auth.resetPasswordForEmail(fixtureEmail, {
    redirectTo: fixtureRedirect,
    captchaToken: "fixture-recover-token",
  });
  const recoverCall = calls[2];
  const recoverBody = parseBody(recoverCall?.body);
  assert("reset email request is recover", String(recoverCall?.url).includes("/recover"));
  assert("reset email keeps the fixture address", recoverBody.email === fixtureEmail);
  assert(
    "reset email keeps redirectTo",
    decodeURIComponent(String(recoverCall?.url)).includes(fixtureRedirect),
  );
  assert(
    "reset email sends captcha_token",
    recoverBody.gotrue_meta_security?.captcha_token === "fixture-recover-token",
  );
  assert(
    "reset email captcha rejection is not success",
    classifyResetEmailFailure(normalizeGosakiAuthError(recover.error)) === "captcha",
  );

  const recoverPlain = await client.auth.resetPasswordForEmail(fixtureEmail, {
    redirectTo: fixtureRedirect,
  });
  const recoverPlainBody = parseBody(calls[3]?.body);
  assert(
    "reset email without a token still sends and keeps redirectTo",
    calls.length === 4 &&
      recoverPlainBody.email === fixtureEmail &&
      decodeURIComponent(String(calls[3]?.url)).includes(fixtureRedirect) &&
      recoverPlain.error == null,
  );
  assert(
    "reset email without a token omits captcha_token",
    recoverPlainBody.gotrue_meta_security?.captcha_token == null,
  );
  assert("mocked fetch never used the real fetch", blocked.length === 0);
});

console.log(`${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
