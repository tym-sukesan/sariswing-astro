#!/usr/bin/env node
/**
 * Gosaki production Deploy gate. Runs after the package build and before FTP.
 * Stops when the public Turnstile site key is missing, invalid, a test key,
 * or absent from the JavaScript executed by the admin login pages and the
 * reset-email page. Stops when About did not come from Supabase.
 * Does not connect, upload, or print the site key or About text.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assessGosakiAboutPublicBuildReadForDeploy } from "./lib/gosaki-about-content.mjs";
import { ABOUT_PUBLIC_BUILD_READ_REPORT_NAME } from "./lib/package-run-marker.mjs";
import {
  GOSAKI_TURNSTILE_SITE_KEY_ENV,
  assertGosakiTurnstileProductionDeployEnv,
} from "../templates/site-extensions/gosaki-piano/gosaki-turnstile.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TOOL_ROOT = path.resolve(__dirname, "..");

/** Admin routes that render the password login form. */
export const GOSAKI_TURNSTILE_LOGIN_PAGES = Object.freeze([
  "admin/index.html",
  "admin/schedule/index.html",
  "admin/discography/index.html",
  "admin/youtube/index.html",
  "admin/about/index.html",
  "admin/link/index.html",
]);

/** Page that sends the password reset email. */
export const GOSAKI_TURNSTILE_RESET_EMAIL_PAGE = "admin/forgot-password/index.html";

const EXECUTABLE_SCRIPT_TYPES = new Set(["", "module", "text/javascript", "application/javascript"]);

/**
 * @param {string} fromRel
 * @param {string} spec
 * @returns {string | null}
 */
function resolvePublicDistSpec(fromRel, spec) {
  const raw = String(spec ?? "").trim();
  if (!raw || raw.startsWith("data:") || /^[a-z]+:/i.test(raw)) return null;
  const clean = raw.split("#")[0].split("?")[0];
  if (!clean || !/\.(?:js|mjs)$/i.test(clean)) return null;
  const rel = clean.startsWith("/")
    ? clean.slice(1)
    : path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), clean));
  if (!rel || rel === ".." || rel.startsWith("../") || rel.startsWith("/")) return null;
  return rel;
}

/**
 * @param {string} html
 * @returns {Array<{ kind: "src", src: string } | { kind: "inline", text: string }>}
 */
function extractExecutableScripts(html) {
  /** @type {Array<{ kind: "src", src: string } | { kind: "inline", text: string }>} */
  const refs = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = re.exec(html))) {
    const attrs = match[1];
    const typeMatch = attrs.match(/\stype\s*=\s*["']([^"']*)["']/i);
    const type = typeMatch ? typeMatch[1].trim().toLowerCase() : "";
    if (!EXECUTABLE_SCRIPT_TYPES.has(type)) continue;
    const srcMatch = attrs.match(/\ssrc\s*=\s*["']([^"']+)["']/i);
    if (srcMatch) refs.push({ kind: "src", src: srcMatch[1] });
    else refs.push({ kind: "inline", text: match[2] });
  }
  return refs;
}

/**
 * @param {string} source
 * @returns {string[]}
 */
function extractJavaScriptImports(source) {
  /** @type {string[]} */
  const specs = [];
  const re = /(?:\bfrom\s*|import\s*\(\s*|\bimport\s*)["']([^"']+)["']/g;
  let match;
  while ((match = re.exec(source))) specs.push(match[1]);
  return specs;
}

/**
 * JavaScript executed by one HTML page, including static and dynamic imports.
 * Source maps, JSON, and files that the page does not reference are omitted.
 *
 * @param {string} publicDist
 * @param {string} pageRel
 * @returns {{ missingPage: boolean, texts: string[] }}
 */
export function collectExecutedJavaScript(publicDist, pageRel) {
  const pageAbs = path.join(publicDist, pageRel);
  if (!fs.existsSync(pageAbs)) return { missingPage: true, texts: [] };
  const html = fs.readFileSync(pageAbs, "utf8");
  /** @type {string[]} */
  const texts = [];
  /** @type {string[]} */
  const queue = [];
  /** @type {Set<string>} */
  const seen = new Set();
  for (const ref of extractExecutableScripts(html)) {
    if (ref.kind === "inline") {
      texts.push(ref.text);
      for (const spec of extractJavaScriptImports(ref.text)) {
        const rel = resolvePublicDistSpec(pageRel, spec);
        if (rel) queue.push(rel);
      }
      continue;
    }
    const rel = resolvePublicDistSpec(pageRel, ref.src);
    if (rel) queue.push(rel);
  }
  while (queue.length) {
    const rel = queue.pop();
    if (!rel || seen.has(rel)) continue;
    seen.add(rel);
    const abs = path.join(publicDist, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
    const source = fs.readFileSync(abs, "utf8");
    texts.push(source);
    for (const spec of extractJavaScriptImports(source)) {
      const next = resolvePublicDistSpec(rel, spec);
      if (next && !seen.has(next)) queue.push(next);
    }
  }
  return { missingPage: false, texts };
}

/**
 * The site key must be present in JavaScript executed by every admin login
 * page and by the reset-email page. A key that appears only in robots.txt,
 * JSON, a source map, or an unreferenced file does not count.
 *
 * @param {string} rootDir
 * @param {string} siteKey
 * @returns {{
 *   ok: boolean,
 *   loginPages: number,
 *   loginBaked: number,
 *   resetEmailBaked: boolean,
 *   missingPage: boolean,
 * }}
 */
export function scanGosakiPublicDistForTurnstile(rootDir, siteKey) {
  const key = String(siteKey ?? "");
  const empty = {
    ok: false,
    loginPages: GOSAKI_TURNSTILE_LOGIN_PAGES.length,
    loginBaked: 0,
    resetEmailBaked: false,
    missingPage: true,
  };
  if (!key || !fs.existsSync(rootDir)) return empty;
  let loginBaked = 0;
  let missingPage = false;
  for (const page of GOSAKI_TURNSTILE_LOGIN_PAGES) {
    const executed = collectExecutedJavaScript(rootDir, page);
    if (executed.missingPage) {
      missingPage = true;
      continue;
    }
    if (executed.texts.some((text) => text.includes(key))) loginBaked += 1;
  }
  const reset = collectExecutedJavaScript(rootDir, GOSAKI_TURNSTILE_RESET_EMAIL_PAGE);
  if (reset.missingPage) missingPage = true;
  const resetEmailBaked = !reset.missingPage && reset.texts.some((text) => text.includes(key));
  return {
    ok: !missingPage && loginBaked === GOSAKI_TURNSTILE_LOGIN_PAGES.length && resetEmailBaked,
    loginPages: GOSAKI_TURNSTILE_LOGIN_PAGES.length,
    loginBaked,
    resetEmailBaked,
    missingPage,
  };
}

/**
 * @param {string} packageDir
 * @returns {{ report: Record<string, unknown> | null, reason: "missing" | "invalid" | null }}
 */
export function readGosakiAboutDeployReport(packageDir) {
  const target = path.join(packageDir, ABOUT_PUBLIC_BUILD_READ_REPORT_NAME);
  if (!fs.existsSync(target)) return { report: null, reason: "missing" };
  try {
    const parsed = JSON.parse(fs.readFileSync(target, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { report: null, reason: "invalid" };
    }
    return { report: parsed, reason: null };
  } catch {
    return { report: null, reason: "invalid" };
  }
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function safeFallbackReason(value) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  if (/service_role|eyJ[A-Za-z0-9_-]{8,}|TURNSTILE_SECRET/i.test(text)) return "redacted";
  return text.slice(0, 180);
}

/**
 * @param {{
 *   env?: Record<string, unknown> | NodeJS.ProcessEnv,
 *   packageDir: string,
 * }} opts
 * @returns {{ ok: boolean, lines: string[] }}
 */
export function evaluateGosakiProductionDeployPreFtpGate(opts) {
  /** @type {string[]} */
  const lines = [];
  let ok = true;
  const env = opts.env ?? process.env;
  const packageDir = path.resolve(opts.packageDir);
  const publicDist = path.join(packageDir, "public-dist");

  /** @type {{ siteKey: string, presence: "SET" } | null} */
  let turnstile = null;
  try {
    turnstile = assertGosakiTurnstileProductionDeployEnv(env);
    lines.push("turnstile_presence SET");
  } catch (err) {
    ok = false;
    const message = err instanceof Error ? err.message : "";
    const presence = / is (UNSET|INVALID|TEST)$/.exec(message)?.[1] ?? "INVALID";
    lines.push(`turnstile_presence ${presence}`);
    lines.push(`Gosaki production deploy stopped: ${GOSAKI_TURNSTILE_SITE_KEY_ENV} is ${presence}`);
  }

  if (!fs.existsSync(publicDist)) {
    ok = false;
    lines.push("public_dist_exists false");
    lines.push("turnstile_baked false");
  } else if (turnstile) {
    const scanned = scanGosakiPublicDistForTurnstile(publicDist, turnstile.siteKey);
    lines.push(`turnstile_login_pages ${scanned.loginBaked}`);
    lines.push(`turnstile_reset_email ${scanned.resetEmailBaked ? "true" : "false"}`);
    if (scanned.ok) {
      lines.push("turnstile_baked true");
    } else {
      ok = false;
      lines.push("turnstile_baked false");
      lines.push(
        "Gosaki production deploy stopped: site key was not baked into the admin login and reset-email scripts",
      );
    }
  } else {
    lines.push("turnstile_baked false");
  }

  const loaded = readGosakiAboutDeployReport(packageDir);
  const assessment = loaded.reason
    ? { ok: false, reason: loaded.reason }
    : assessGosakiAboutPublicBuildReadForDeploy(loaded.report);
  lines.push(`about_build_read ${assessment.ok ? "ok" : "stop"}`);
  lines.push(`about_reason ${assessment.reason}`);
  if (loaded.report) {
    lines.push(`about_page_field_data_source ${String(loaded.report.pageFieldDataSource ?? "")}`);
    lines.push(`about_overlay_outcome ${String(loaded.report.overlayOutcome ?? "")}`);
    lines.push(`about_field_count ${String(loaded.report.fieldCount ?? "")}`);
    lines.push(
      `about_fallback_present ${
        loaded.report.fallbackReason != null && String(loaded.report.fallbackReason).trim()
          ? "true"
          : "false"
      }`,
    );
    const fallback = safeFallbackReason(loaded.report.fallbackReason);
    if (fallback) lines.push(`about_fallback_reason ${fallback}`);
  }
  if (!assessment.ok) {
    ok = false;
    lines.push("Gosaki production deploy stopped: About public build-read did not come from Supabase");
  }
  return { ok, lines };
}

/**
 * Recognizes Cloudflare's published dummy secret strings and secret env names.
 * This is not a production secret-leak scan. A format check cannot prove that
 * an arbitrary value is a site key rather than a secret, and the deploy gate
 * does not call this function.
 *
 * @param {string} text
 * @returns {"" | "test-secret" | "secret-name"}
 */
export function findTurnstileSecretMarker(text) {
  const raw = String(text ?? "");
  if (
    raw.includes("1x0000000000000000000000000000000AA") ||
    raw.includes("2x0000000000000000000000000000000AA") ||
    raw.includes("3x0000000000000000000000000000000AA")
  ) {
    return "test-secret";
  }
  if (/TURNSTILE_SECRET|CLOUDFLARE_TURNSTILE_SECRET|CF_TURNSTILE_SECRET/.test(raw)) {
    return "secret-name";
  }
  return "";
}

function main() {
  const packageDir =
    process.env.GOSAKI_PRODUCTION_PACKAGE_DIR ||
    path.join(TOOL_ROOT, "output/manual-upload/gosaki-piano-production");
  const result = evaluateGosakiProductionDeployPreFtpGate({
    env: process.env,
    packageDir,
  });
  for (const line of result.lines) console.log(line);
  if (!result.ok) process.exit(1);
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) main();
