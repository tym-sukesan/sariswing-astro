#!/usr/bin/env node
/**
 * Gosaki password reset is 12 characters.
 * Production admin omits Discography developer details.
 * Login and the shared staging callback stay unchanged.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  formatPasswordUpdateError,
  gosakiResetPasswordLengthError,
  GOSAKI_PASSWORD_MIN_LENGTH,
  GOSAKI_PRODUCTION_PASSWORD_RESET_REDIRECT,
  GOSAKI_SUPABASE_LIBRARY_LOAD_FAILURE_MESSAGE,
} from "../templates/site-extensions/gosaki-piano/gosaki-admin-password-reset.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

let passed = 0;
let failed = 0;
function assert(name, ok) {
  if (ok) {
    passed += 1;
    console.log(`  ok  ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL ${name}`);
  }
}

const resetPage = read("templates/site-extensions/gosaki-piano/GosakiAdminPasswordResetPage.astro");
const adminPage = read("templates/site-extensions/gosaki-piano/GosakiStagingReadOnlyAdminPage.astro");
const discPanel = read(
  "templates/admin-cms/gosaki/components/AdminGosakiStagingDiscographyContentPanel.astro",
);
const operatorPage = read(
  "templates/admin-cms/gosaki/components/AdminGosakiStagingDiscographyOperatorPage.astro",
);
const stagingResetPage = read(
  "templates/admin-cms/gosaki/pages/GosakiStagingAdminResetPasswordPage.astro",
);
const stagingResetClient = read("../../src/lib/admin/staging-auth/staging-reset-password-page.ts");
const sharedCallback = read(
  "templates/admin-cms/auth/components/AdminStagingPasswordResetCallback.astro",
);
const sharedResetUi = read("../../src/lib/admin/staging-auth/staging-password-reset-ui.ts");

assert("reset minimum is 12", GOSAKI_PASSWORD_MIN_LENGTH === 12);
assert(
  "provider weak-password message uses 12",
  formatPasswordUpdateError("Password should be at least 6 characters") ===
    "パスワードの条件を満たしていません。12文字以上で、推測されにくいものにしてください。",
);
assert(
  "other update errors stay generic",
  formatPasswordUpdateError("unexpected") === "保存できませんでした。もう一度お試しください。",
);
assert("11 characters are rejected", gosakiResetPasswordLengthError("a".repeat(11)) === "パスワードは12文字以上で入力してください。");
assert("12 characters pass the client check", gosakiResetPasswordLengthError("a".repeat(12)) === null);
assert("13 characters pass the client check", gosakiResetPasswordLengthError("a".repeat(13)) === null);
assert("reset page uses the shared length check", resetPage.includes("gosakiResetPasswordLengthError(password)"));
assert(
  "reset redirect is the allowed production URL",
  GOSAKI_PRODUCTION_PASSWORD_RESET_REDIRECT === "https://www.gosaki-piano.com/admin/reset-password/",
);
assert(
  "reset page sends only that exact redirect",
  resetPage.includes("redirectTo !== GOSAKI_PRODUCTION_PASSWORD_RESET_REDIRECT") &&
    resetPage.includes("data-gosaki-password-reset-redirect={GOSAKI_PRODUCTION_PASSWORD_RESET_REDIRECT}"),
);
assert("reset page states 12 characters before the link is opened", resetPage.includes("{GOSAKI_PASSWORD_MIN_LENGTH}文字以上にしてください。"));
const resetLoadFailure = resetPage.slice(
  resetPage.lastIndexOf("if (!createClient)"),
  resetPage.indexOf("const client = createClient(", resetPage.lastIndexOf("if (!createClient)")),
);
assert(
  "library load failure asks for a reload",
  GOSAKI_SUPABASE_LIBRARY_LOAD_FAILURE_MESSAGE.includes("ページを再読み込みしてください。") &&
    resetLoadFailure.includes("GOSAKI_SUPABASE_LIBRARY_LOAD_FAILURE_MESSAGE"),
);
assert(
  "library load failure does not clear the recovery address",
  !resetLoadFailure.includes("clearAuthFromAddress") && !resetLoadFailure.includes("invalidEl"),
);
assert(
  "unacceptable recovery hash still clears the address",
  /if \(!parsed\.acceptable\) \{\s*clearAuthFromAddress\(\);\s*hide\(updateForm\);/.test(resetPage),
);
assert(
  "initialized invalid recovery still clears the address",
  /if \(ui === "invalid"\) \{\s*clearAuthFromAddress\(\);\s*show\(invalidEl\);/.test(resetPage),
);
assert("reset page has no CDN fallback", !resetPage.includes("cdn.jsdelivr.net"));
assert("reset page does not log the recovery address", !/console\.(log|debug|info|warn|error)/.test(resetPage));
assert(
  "shared staging reset script is unchanged by this message",
  !stagingResetClient.includes("GOSAKI_SUPABASE_LIBRARY_LOAD_FAILURE_MESSAGE"),
);
assert("reset inputs use the shared minimum", resetPage.includes("minlength={GOSAKI_PASSWORD_MIN_LENGTH}"));
assert("login does not apply the reset minimum", !adminPage.includes("GOSAKI_PASSWORD_MIN_LENGTH"));
assert(
  "login still sends the typed password without a length gate",
  adminPage.includes("signInWithPassword(credentials)") &&
    adminPage.includes("email: email") &&
    adminPage.includes("password: password") &&
    !/password\.length\s*</.test(adminPage),
);

assert("staging shell reset constant is 12", stagingResetClient.includes("const MIN_PASSWORD_LENGTH = 12"));
assert("staging shell reset inputs are 12", stagingResetPage.includes('minlength="12"'));
assert("staging shell reset guidance is 12", stagingResetPage.includes("12文字以上で入力してください。"));
assert("shared callback minimum stays 8", sharedCallback.includes('minlength="8"'));
assert("shared reset UI minimum stays 8", sharedResetUi.includes("const MIN_PASSWORD_LENGTH = 8"));

assert("discography details render only when requested", discPanel.includes("showDeveloperDetails ? ("));
assert("discography details default stays available", discPanel.includes("showDeveloperDetails = true"));
assert("production admin turns discography details off", adminPage.includes("showDeveloperDetails={!isProductionAdmin}"));
assert("local discography page does not force details off", !operatorPage.includes("showDeveloperDetails={false}"));
assert(
  "developer copy remains in the dev-only branch",
  discPanel.includes("開発者情報") && discPanel.includes("Save default disabled"),
);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
