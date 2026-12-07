#!/usr/bin/env node
/**
 * Local verifier for gosaki-admin-deploy-local-implementation (A–D).
 * Source-only. No Edge deploy, Secret set, workflow_dispatch, FTP, DB, or production build.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assessGosakiAboutPublicBuildReadForDeploy } from "./lib/gosaki-about-content.mjs";
import {
  GOSAKI_TURNSTILE_LOGIN_PAGES,
  GOSAKI_TURNSTILE_RESET_EMAIL_PAGE,
  evaluateGosakiProductionDeployPreFtpGate,
  scanGosakiPublicDistForTurnstile,
} from "./gosaki-production-deploy-pre-ftp-gate.mjs";
import {
  buildGosakiProductionLftpScript,
  classifyGosakiProductionFtpRelativePath,
  gosakiProductionFtpMirrorLine,
} from "./gosaki-production-ftp-upload.mjs";
import { GOSAKI_OPERATIONAL_CLIENT_SAVE_UI_ARMS } from "./lib/gosaki-operational-save-ui-arm-inventory.mjs";
import {
  assessGosakiProductionFtpRemoteDir,
  extractFtp257QuotedPath,
  inspectPwdOutput,
  inspectServerPwdReplies,
  pwdMatchesExpected,
} from "./gosaki-production-ftp-remote-dir-guard.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TOOL_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(TOOL_ROOT, "../..");

const WORKFLOW_FILE = "gosaki-piano-production-public-dist.yml";
const WORKFLOW_REL = `.github/workflows/${WORKFLOW_FILE}`;
const SITE_SLUG = "gosaki-piano";
const KMJQ = "kmjqppxjdnwwrtaeqjta";
const VSBVND = "vsbvndwuajjhnzpohghh";

/** @type {string[]} */
const failures = [];
/** @type {string[]} */
const passes = [];

function read(rel, root = REPO_ROOT) {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

function exists(rel, root = REPO_ROOT) {
  return fs.existsSync(path.join(root, rel));
}

function assert(name, condition, detail = "") {
  if (condition) {
    passes.push(name);
    return;
  }
  failures.push(detail ? `${name}: ${detail}` : name);
}

function byteEq(aRel, bRel) {
  const a = fs.readFileSync(path.join(REPO_ROOT, aRel));
  const b = fs.readFileSync(path.join(REPO_ROOT, bRel));
  return a.equals(b);
}

const sariswingDeployFiles = [
  ".github/workflows/deploy.yml",
  "supabase/functions/trigger-deploy/index.ts",
  "supabase/functions/deploy-status/index.ts",
  "src/components/admin/AdminDeployBar.astro",
  "src/scripts/admin/deploy-trigger.ts",
  "src/lib/admin/deploy-api.ts",
];

const workflow = exists(WORKFLOW_REL) ? read(WORKFLOW_REL) : "";
assert("workflow file exists", exists(WORKFLOW_REL));
assert("workflow_dispatch", workflow.includes("workflow_dispatch"));
assert("main ref required", workflow.includes('refs/heads/main'));
assert("gosaki-only name", workflow.includes("Gosaki piano production public-dist"));
assert("concurrency group gosaki", workflow.includes("gosaki-piano-production-deploy"));
assert("build:gosaki:production", workflow.includes("build:gosaki:production"));
assert("tracked fixture preflight", workflow.includes("gosaki-production-fixture-preflight.mjs"));
assert("preflight before lftp", workflow.indexOf("gosaki-production-fixture-preflight.mjs") < workflow.indexOf("lftp"));
assert("workflow does not crawl", !/crawl-static-site|--run-crawl/.test(workflow));
assert("tools/static-to-astro working dir", workflow.includes("working-directory: tools/static-to-astro"));
assert("GOSAKI_PRODUCTION_SUPABASE_URL", workflow.includes("GOSAKI_PRODUCTION_SUPABASE_URL"));
assert("GOSAKI_PRODUCTION_SUPABASE_ANON_KEY", workflow.includes("GOSAKI_PRODUCTION_SUPABASE_ANON_KEY"));
assert("kmjq URL required", workflow.includes(KMJQ));
assert("vsbvnd STOP in workflow", workflow.includes(VSBVND));
assert("Save arms unset", workflow.includes("PUBLIC_GOSAKI_SCHEDULE_SAVE_UI_ARMED"));
assert("public-dist exists check", workflow.includes("public-dist"));
assert("lftp", /\blftp\b/.test(workflow));
assert("phased ftp upload script", workflow.includes("gosaki-production-ftp-upload.mjs"));
assert("no --delete", !workflow.includes("--delete"));
assert("no --allow-delete", !workflow.includes("--allow-delete"));
assert("no LOLIPOP_FTP_*", !/LOLIPOP_FTP_/.test(workflow));
assert("no GOSAKI_STAGING_FTP_*", !/GOSAKI_STAGING_FTP_/.test(workflow));
assert("uses GOSAKI_PRODUCTION_FTP_*", workflow.includes("GOSAKI_PRODUCTION_FTP_REMOTE_DIR"));
assert(
  "pre-ftp gate before upload",
  workflow.indexOf("gosaki-production-deploy-pre-ftp-gate.mjs") < workflow.indexOf("--phase assets"),
);
assert(
  "turnstile site key comes from repository variable",
  workflow.includes("PUBLIC_GOSAKI_TURNSTILE_SITE_KEY: ${{ vars.PUBLIC_GOSAKI_TURNSTILE_SITE_KEY }}"),
);
assert("no extra turnstile required variable", !workflow.includes("GOSAKI_TURNSTILE_REQUIRED"));
assert("no turnstile secret env", !/TURNSTILE_SECRET|CLOUDFLARE_TURNSTILE_SECRET|CF_TURNSTILE_SECRET/.test(workflow));
assert("remote dir guard script", workflow.includes("gosaki-production-ftp-remote-dir-guard.mjs"));
assert("old pwd diagnostic step removed", !workflow.includes("Read-only FTP relative path"));
assert("temporary dry-run step removed", !workflow.includes("Temporary lftp mirror -R dry-run"));
assert("no --dry-run", !workflow.includes("--dry-run"));
assert("no quote PWD diagnostic", !/quote\s+PWD\b/.test(workflow));
assert("no pwd -p", !workflow.includes("pwd -p"));
assert("no match-pwd-file", !workflow.includes("--match-pwd-file"));
assert("upload if false absent", !workflow.includes("if: ${{ false }}"));

const UPLOAD_STEP = "- name: Upload public-dist via lftp mirror -R (delete disabled)";
const uploadStart = workflow.indexOf(UPLOAD_STEP);
const lftpInstall = workflow.indexOf("- name: Install lftp");
const uploadStep = uploadStart >= 0 ? workflow.slice(uploadStart) : "";
assert("upload step present", uploadStart >= 0);
assert("upload after lftp install", lftpInstall >= 0 && uploadStart > lftpInstall);
assert("upload step enabled", uploadStep.length > 0 && !/^\s+if:/m.test(uploadStep));
assert("upload set -e", uploadStep.includes("set -euo pipefail"));
assert("upload set +x", uploadStep.includes("set +x"));
assert("upload no set -x", !/set -x/.test(uploadStep));
assert("upload has no shell heredoc", !uploadStep.includes("<<"));
assert("upload runs remote-dir guard", uploadStep.includes("node scripts/gosaki-production-ftp-remote-dir-guard.mjs"));
assert("upload assets before html", uploadStep.indexOf("--phase assets") < uploadStep.indexOf("--phase html"));
assert("upload step timeout-minutes 5", /^\s+timeout-minutes:\s*5\s*$/m.test(uploadStep));
assert("upload no --delete", !uploadStep.includes("--delete") && !uploadStep.includes("--allow-delete"));
assert("upload no pwd", !/^\s+pwd\b/m.test(uploadStep));
assert("upload no quote", !/^\s+quote\b/m.test(uploadStep));
assert("upload no cls", !/^\s+cls\b/m.test(uploadStep));
assert("upload no ls", !/^\s+ls\b/m.test(uploadStep));
assert("upload no debug", !/\bdebug\b/i.test(uploadStep));
assert("upload no LOLIPOP", !/LOLIPOP_FTP_/.test(uploadStep));
assert("upload no staging ftp secrets", !/GOSAKI_STAGING_FTP_/.test(uploadStep));
assert("upload no echo secrets", !/echo\s+["']?\$\{?GOSAKI_PRODUCTION_FTP_/.test(uploadStep));
assert("upload no printenv", !/printenv|env\s*\|/.test(uploadStep));
assert("upload no shell lftp password", !uploadStep.includes("lftp -u"));
assert("upload gosaki host secret name only", uploadStep.includes("GOSAKI_PRODUCTION_FTP_HOST"));
assert("upload gosaki user secret name only", uploadStep.includes("GOSAKI_PRODUCTION_FTP_USER"));
assert("upload gosaki password secret name only", uploadStep.includes("GOSAKI_PRODUCTION_FTP_PASSWORD"));
assert("upload gosaki remote dir secret name only", uploadStep.includes("GOSAKI_PRODUCTION_FTP_REMOTE_DIR"));
assert("upload two phases", (uploadStep.match(/gosaki-production-ftp-upload\.mjs --phase /g) || []).length === 2);
assert("no service_role in workflow", !/SERVICE_ROLE/.test(workflow) || workflow.includes("unset") && workflow.includes("SUPABASE_SERVICE_ROLE_KEY"));
assert("contents: read only", workflow.includes("contents: read"));
assert("no Contents write permission", !/contents:\s*write/.test(workflow));

const rootRejected = assessGosakiProductionFtpRemoteDir("/");
const emptyRejected = assessGosakiProductionFtpRemoteDir("");
const dotRejected = assessGosakiProductionFtpRemoteDir(".");
const parentRejected = assessGosakiProductionFtpRemoteDir("../");
const okDir = assessGosakiProductionFtpRemoteDir("/home/users/2/example/web/gosaki");
assert("guard rejects /", rootRejected.ok === false);
assert("guard rejects empty", emptyRejected.ok === false);
assert("guard rejects .", dotRejected.ok === false);
assert("guard rejects ../", parentRejected.ok === false);
assert("guard accepts nested dir", okDir.ok === true);
assert(
  "pwd match helper nested exact",
  okDir.ok && pwdMatchesExpected(`${okDir.normalized}\n`, okDir.normalized),
);
assert(
  "relative expected matches absolute pwd",
  pwdMatchesExpected("/gosaki-piano\n", "gosaki-piano"),
);
assert(
  "relative expected matches relative pwd",
  pwdMatchesExpected("gosaki-piano\n", "gosaki-piano"),
);
assert("relative expected rejects root pwd", pwdMatchesExpected("/\n", "gosaki-piano") === false);
assert("relative expected rejects dot pwd", pwdMatchesExpected(".\n", "gosaki-piano") === false);
assert(
  "relative expected rejects not-gosaki-piano",
  pwdMatchesExpected("/not-gosaki-piano\n", "gosaki-piano") === false,
);
assert(
  "relative expected rejects nested lookalike",
  pwdMatchesExpected("/foo/gosaki-piano\n", "gosaki-piano") === false,
);
assert(
  "multi-segment expected still exact-only",
  pwdMatchesExpected("/home/users/2/example/web/gosaki\n", "/home/users/2/example/web/gosaki"),
);
assert(
  "multi-segment expected rejects relative basename",
  pwdMatchesExpected("gosaki\n", "/home/users/2/example/web/gosaki") === false,
);
assert(
  "ftp url host-only matches relative expected",
  pwdMatchesExpected("ftp://example.invalid/gosaki-piano\n", "gosaki-piano"),
);
assert(
  "ftp url user matches relative expected",
  pwdMatchesExpected("ftp://user@example.invalid/gosaki-piano\n", "gosaki-piano"),
);
assert(
  "ftp url dummy-pass matches relative expected",
  pwdMatchesExpected("ftp://user:dummy@example.invalid/gosaki-piano\n", "gosaki-piano"),
);
assert(
  "ftp url root rejected",
  pwdMatchesExpected("ftp://example.invalid/\n", "gosaki-piano") === false,
);
assert(
  "ftp url not-gosaki-piano rejected",
  pwdMatchesExpected("ftp://example.invalid/not-gosaki-piano\n", "gosaki-piano") === false,
);
assert(
  "ftp url nested lookalike rejected",
  pwdMatchesExpected("ftp://example.invalid/foo/gosaki-piano\n", "gosaki-piano") === false,
);
assert(
  "ftp url malformed rejected",
  pwdMatchesExpected("ftp://[\n", "gosaki-piano") === false,
);
assert(
  "ftp url does not partial-match",
  pwdMatchesExpected("ftp://example.invalid/xxgosaki-piano\n", "gosaki-piano") === false,
);
assert(
  "ftp url multi-segment expected still exact",
  pwdMatchesExpected(
    "ftp://example.invalid/home/users/2/example/web/gosaki\n",
    "/home/users/2/example/web/gosaki",
  ),
);
const urlInspect = inspectPwdOutput("ftp://user:dummy@example.invalid/gosaki-piano\n");
assert("ftp inspect has no credential fields", !("username" in urlInspect) && !("password" in urlInspect) && !("host" in urlInspect) && !("href" in urlInspect));
assert("ftp inspect path is pathname only", urlInspect.path === "/gosaki-piano");
assert("257 parser gosaki-piano", extractFtp257QuotedPath('257 "/gosaki-piano" is current directory.') === "/gosaki-piano");
assert("257 parser escaped quote", extractFtp257QuotedPath('257 "/foo""bar"') === '/foo"bar');
assert("257 parser malformed", extractFtp257QuotedPath("257 /gosaki-piano") === null);
assert("257 parser prefixed", extractFtp257QuotedPath('<--- 257 "/gosaki-piano" is current directory.') === "/gosaki-piano");
assert("257 parser 257- line", extractFtp257QuotedPath('257-"/gosaki-piano"') === "/gosaki-piano");
const serverInspect = inspectServerPwdReplies(
  '257 "/" is current directory.\n257 "/gosaki-piano" is current directory.\n',
  "gosaki-piano",
);
assert("server pwd parse ok", serverInspect.parseOk === true);
assert("server pwd eq gosaki-piano", serverInspect.eqGosakiPiano === true);
assert("server pwd not nested", serverInspect.nested === false);
assert("server pwd changed", serverInspect.changed === true);
assert("server pwd inspect has no path fields", !("path" in serverInspect) && !("raw" in serverInspect));
assert("upload remains enabled", !workflow.includes("if: ${{ false }}"));
assert("matcher source has no suffix compare", !read("tools/static-to-astro/scripts/gosaki-production-ftp-remote-dir-guard.mjs").includes(".endsWith("));

const triggerHandler = read("supabase/functions/gosaki-production-deploy-trigger/handler.ts");
const statusHandler = read("supabase/functions/gosaki-production-deploy-status/handler.ts");
const authShared = read("supabase/functions/_shared/gosaki-production-deploy-auth.ts");
const triggerIndex = read("supabase/functions/gosaki-production-deploy-trigger/index.ts");
const statusIndex = read("supabase/functions/gosaki-production-deploy-status/index.ts");
const configToml = read("supabase/config.toml");

assert("trigger handler exists", exists("supabase/functions/gosaki-production-deploy-trigger/handler.ts"));
assert("status handler exists", exists("supabase/functions/gosaki-production-deploy-status/handler.ts"));
assert("workflow hardcoded in auth", authShared.includes(`WORKFLOW_FILE = "${WORKFLOW_FILE}"`));
assert("ref main hardcoded", authShared.includes('DISPATCH_REF = "main"'));
assert("site_slug gosaki-piano", authShared.includes(`SITE_SLUG = "${SITE_SLUG}"`));
assert("can_write_site used", authShared.includes('rpc("can_write_site"') || authShared.includes("rpc('can_write_site'"));
assert("trigger can_write_site via authorize", triggerHandler.includes("authorizeGosakiProductionDeploy"));
assert("status can_write_site via authorize", statusHandler.includes("authorizeGosakiProductionDeploy"));
assert("trigger no requireAdminUser", !triggerHandler.includes("requireAdminUser") && !triggerIndex.includes("requireAdminUser"));
assert("status no requireAdminUser", !statusHandler.includes("requireAdminUser") && !statusIndex.includes("requireAdminUser"));
assert("auth no requireAdminUser", !authShared.includes("requireAdminUser"));
assert("no getGitHubConfig", !authShared.includes("getGitHubConfig") && !triggerHandler.includes("getGitHubConfig"));
assert("client cannot set workflow", authShared.includes("FORBIDDEN_CLIENT_KEYS") && authShared.includes('"workflow"'));
assert("trigger rejects client workflow/ref/repo", triggerHandler.includes("rejectForbiddenClientFields"));
assert("status rejects client workflow/ref/repo", statusHandler.includes("rejectForbiddenClientFields"));
assert("Deploy arm exact true", triggerHandler.includes('String(env.deployArmed ?? "") !== "true"'));
assert("status does not require Deploy arm for poll", !statusHandler.includes("deploy_not_armed"));
assert("vsbvnd STOP", authShared.includes(VSBVND) && authShared.includes("PRODUCTION_REF_STOP"));
assert("kmjq required", authShared.includes(KMJQ));
assert("GITHUB_REPO from secret/env not client", authShared.includes("githubRepo") && triggerIndex.includes('Deno.env.get("GITHUB_REPO")'));
assert("config.toml trigger verify_jwt", /\[functions\.gosaki-production-deploy-trigger\][\s\S]*verify_jwt = true/.test(configToml));
assert("config.toml status verify_jwt", /\[functions\.gosaki-production-deploy-status\][\s\S]*verify_jwt = true/.test(configToml));
assert("no service_role connected", authShared.includes("SUPABASE_SERVICE_ROLE_CONNECTED = false"));

const toolsAuth = "tools/static-to-astro/scripts/edge-functions/_shared/gosaki-production-deploy-auth.ts";
const toolsTrigger = "tools/static-to-astro/scripts/edge-functions/gosaki-production-deploy-trigger/handler.ts";
const toolsStatus = "tools/static-to-astro/scripts/edge-functions/gosaki-production-deploy-status/handler.ts";
assert("tools auth byte-eq", byteEq("supabase/functions/_shared/gosaki-production-deploy-auth.ts", toolsAuth));
assert("tools trigger handler byte-eq", byteEq("supabase/functions/gosaki-production-deploy-trigger/handler.ts", toolsTrigger));
assert("tools status handler byte-eq", byteEq("supabase/functions/gosaki-production-deploy-status/handler.ts", toolsStatus));
assert(
  "tools trigger index byte-eq",
  byteEq(
    "supabase/functions/gosaki-production-deploy-trigger/index.ts",
    "tools/static-to-astro/scripts/edge-functions/gosaki-production-deploy-trigger/index.ts",
  ),
);
assert(
  "tools status index byte-eq",
  byteEq(
    "supabase/functions/gosaki-production-deploy-status/index.ts",
    "tools/static-to-astro/scripts/edge-functions/gosaki-production-deploy-status/index.ts",
  ),
);

const operatorHome = read(
  "tools/static-to-astro/templates/admin-cms/gosaki/components/AdminGosakiStagingOperatorHome.astro",
  REPO_ROOT,
);
const deployBar = read(
  "tools/static-to-astro/templates/admin-cms/gosaki/components/AdminGosakiProductionDeployBar.astro",
  REPO_ROOT,
);
const deployTs = read(
  "tools/static-to-astro/templates/site-extensions/gosaki-piano/gosaki-production-deploy.ts",
  REPO_ROOT,
);
const adminPage = read(
  "tools/static-to-astro/templates/site-extensions/gosaki-piano/GosakiStagingReadOnlyAdminPage.astro",
  REPO_ROOT,
);
const applyLib = read("tools/static-to-astro/scripts/lib/gosaki-staging-read-only-admin.mjs", REPO_ROOT);
const inventory = read("tools/static-to-astro/scripts/lib/gosaki-operational-save-ui-arm-inventory.mjs", REPO_ROOT);

assert("OperatorHome includes DeployBar", operatorHome.includes("AdminGosakiProductionDeployBar"));
assert("Deploy button data attr", deployBar.includes('data-gosaki-production-deploy="true"'));
assert("unarmed reason visible", deployBar.includes("Deploy 未武装"));
assert("Save vs Deploy copy", deployBar.includes("Save とは別操作") || deployBar.includes("保存ボタンではありません"));
assert("polling 12s", deployTs.includes("12_000") || deployTs.includes("12000"));
assert("double-run lock", deployTs.includes("deployInFlight"));
assert("deploy init runs once", deployTs.includes("deployBarInitialized"));
assert("deploy retries after auth event", deployTs.includes('addEventListener("gosaki-admin-auth-changed"'));
assert("deploy waits for shared admin client", deployTs.includes("waitForSharedAdminClient"));
assert("deploy does not lock the first null token", !deployTs.includes("if (!token) {\n      message.textContent = LOGIN_READY_MESSAGE;\n      button.disabled = true;\n      return;\n    }"));
assert(
  "supabase umd is classic inline before auth",
  adminPage.includes("is:inline") &&
    adminPage.includes("src={supabaseUmdSrc}") &&
    adminPage.includes("integrity={GOSAKI_SUPABASE_UMD_INTEGRITY}") &&
    !adminPage.includes("cdn.jsdelivr.net/npm/@supabase/supabase-js") &&
    adminPage.indexOf("src={supabaseUmdSrc}") <
      adminPage.indexOf("Auth wiring must not depend on YouTube dry-run DOM"),
);
assert("portal-only init", adminPage.includes('dataset.gosakiAdminPage === "portal"'));
assert("portal-only OperatorHome", /page === "portal"[\s\S]*AdminGosakiStagingOperatorHome/.test(adminPage));
assert("deploy dataset on body", adminPage.includes("data-gosaki-production-deploy-armed"));
assert("apply copies DeployBar", applyLib.includes("AdminGosakiProductionDeployBar.astro"));
assert("apply copies deploy ts", applyLib.includes("gosaki-production-deploy.ts"));

const contentPanels = [
  "AdminGosakiStagingScheduleContentPanel.astro",
  "AdminGosakiStagingAboutContentPanel.astro",
  "AdminGosakiStagingDiscographyContentPanel.astro",
  "AdminGosakiStagingYoutubeContentPanel.astro",
];
for (const name of contentPanels) {
  const src = read(`tools/static-to-astro/templates/admin-cms/gosaki/components/${name}`, REPO_ROOT);
  assert(`${name} has no DeployBar`, !src.includes("AdminGosakiProductionDeployBar"));
}

assert(
  "Deploy arm not in Save inventory",
  !GOSAKI_OPERATIONAL_CLIENT_SAVE_UI_ARMS.some(
    (arm) => arm.clientEnv === "PUBLIC_GOSAKI_PRODUCTION_DEPLOY_UI_ARMED",
  ),
);
assert(
  "inventory source omits Deploy env",
  !inventory.includes("PUBLIC_GOSAKI_PRODUCTION_DEPLOY_UI_ARMED"),
);
assert("client Deploy vsbvnd STOP", deployTs.includes(VSBVND));
assert("trigger/status function names fixed", deployTs.includes("gosaki-production-deploy-trigger") && deployTs.includes("gosaki-production-deploy-status"));
assert("client does not send workflow", !/JSON\.stringify\(\{[\s\S]*workflow/.test(deployTs) && deployTs.includes("JSON.stringify(body)"));
assert("empty trigger body", deployTs.includes("GOSAKI_PRODUCTION_DEPLOY_TRIGGER_NAME") && deployTs.includes("{},"));

const srcAdminPages = path.join(REPO_ROOT, "src/pages/admin");
let srcAdminHasGosakiDeploy = false;
if (fs.existsSync(srcAdminPages)) {
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(astro|ts|js)$/.test(entry.name)) {
        const text = fs.readFileSync(full, "utf8");
        if (text.includes("AdminGosakiProductionDeployBar") || text.includes("gosaki-production-deploy")) {
          srcAdminHasGosakiDeploy = true;
        }
      }
    }
  };
  walk(srcAdminPages);
}
assert("src/pages/admin has no Gosaki Deploy UI", srcAdminHasGosakiDeploy === false);

for (const rel of sariswingDeployFiles) {
  assert(`sariswing file present ${rel}`, exists(rel));
}
const deployYml = read(".github/workflows/deploy.yml");
const triggerDeploy = read("supabase/functions/trigger-deploy/index.ts");
const deployStatus = read("supabase/functions/deploy-status/index.ts");
assert("Sariswing deploy.yml still LOLIPOP", /LOLIPOP_FTP_/.test(deployYml));
assert("Sariswing trigger-deploy still requireAdminUser", triggerDeploy.includes("requireAdminUser"));
assert("Sariswing deploy-status still requireAdminUser", deployStatus.includes("requireAdminUser"));
assert("Sariswing AdminDeployBar unchanged id", read("src/components/admin/AdminDeployBar.astro").includes('id="triggerDeploy"'));

const pkg = JSON.parse(read("tools/static-to-astro/package.json", REPO_ROOT));
assert(
  "npm verify:gosaki-production-deploy",
  pkg.scripts && pkg.scripts["verify:gosaki-production-deploy"] === "node scripts/verify-gosaki-production-deploy.mjs",
);
assert(
  "npm verify:gosaki-production-ci-fixture",
  pkg.scripts &&
    pkg.scripts["verify:gosaki-production-ci-fixture"] ===
      "node scripts/verify-gosaki-production-ci-fixture.mjs",
);
assert(
  "npm verify:gosaki-production-ftp-remote-dir",
  pkg.scripts &&
    pkg.scripts["verify:gosaki-production-ftp-remote-dir"] ===
      "node scripts/verify-gosaki-production-ftp-remote-dir.mjs",
);

const sessionBehavior = spawnSync(
  process.execPath,
  ["--experimental-strip-types", "--input-type=module"],
  {
    cwd: TOOL_ROOT,
    encoding: "utf8",
    input: `
import { initGosakiProductionDeployBar } from "./templates/site-extensions/gosaki-piano/gosaki-production-deploy.ts";

function el(tag) {
  const listeners = [];
  return {
    tagName: String(tag).toUpperCase(),
    disabled: false,
    textContent: "",
    dataset: {},
    attributes: {},
    classList: { add() {}, remove() {} },
    getAttribute(name) { return this.attributes[name] ?? null; },
    setAttribute(name, value) { this.attributes[name] = String(value); },
    addEventListener(type, fn) { listeners.push({ type, fn }); },
    listenerCount(type) { return listeners.filter((entry) => entry.type === type).length; },
  };
}

function installDom({ armed, token }) {
  let currentToken = token;
  const button = new HTMLButtonElement();
  Object.assign(button, el("button"));
  const message = el("p");
  const status = el("p");
  const hint = el("p");
  const last = el("p");
  const bar = el("aside");
  bar.setAttribute("data-gosaki-production-deploy-bar", "true");
  bar.setAttribute("data-gosaki-production-deploy-armed", armed ? "true" : "false");
  const body = el("body");
  body.dataset.gosakiProductionDeployArmed = armed ? "true" : "false";
  body.dataset.gosakiSupabaseAuthConfigured = "true";
  body.dataset.gosakiSupabaseUrl = "https://kmjqppxjdnwwrtaeqjta.supabase.co";
  body.dataset.gosakiSupabaseAnonKey = "test-anon";
  const ids = {
    gosakiTriggerProductionDeploy: button,
    gosakiDeployMessage: message,
    gosakiDeployStatus: status,
    gosakiDeployHint: hint,
    gosakiDeployLastRun: last,
  };
  const windowListeners = [];
  globalThis.HTMLButtonElement = HTMLButtonElement;
  globalThis.document = {
    body,
    getElementById(id) { return ids[id] ?? null; },
    querySelector(sel) { return String(sel).includes("deploy-bar") ? bar : null; },
  };
  globalThis.window = {
    addEventListener(type, fn) { windowListeners.push({ type, fn }); },
    dispatchEvent(event) {
      for (const entry of windowListeners) {
        if (entry.type === event.type) entry.fn(event);
      }
    },
    listenerCount(type) { return windowListeners.filter((entry) => entry.type === type).length; },
  };
  globalThis.localStorage = { getItem() { return null; }, setItem() {} };
  globalThis.confirm = () => false;
  const client = {
    auth: {
      getSession: async () => ({
        data: { session: currentToken ? { access_token: currentToken } : null },
      }),
    },
  };
  return {
    button,
    message,
    setToken(next) { currentToken = next; },
    setClient() { globalThis.window.__gosakiAdminSupabaseClient = client; },
    clearClient() { delete globalThis.window.__gosakiAdminSupabaseClient; },
  };
}

function waitFor(pred, timeoutMs = 800) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (pred()) { resolve(); return; }
      if (Date.now() - started > timeoutMs) { reject(new Error("timeout")); return; }
      setTimeout(tick, 20);
    };
    tick();
  });
}

class HTMLButtonElement {}

const results = [];
function check(name, cond) {
  results.push(cond ? "PASS " + name : "FAIL " + name);
}

{
  const dom = installDom({ armed: true, token: null });
  dom.clearClient();
  initGosakiProductionDeployBar();
  check("starts disabled before client", dom.button.disabled === true);
  setTimeout(() => dom.setToken("token-1"), 40);
  setTimeout(() => dom.setClient(), 40);
  await waitFor(() => dom.button.disabled === false);
  check("enabled after shared client session", dom.button.disabled === false && dom.message.textContent === "");
  initGosakiProductionDeployBar();
  check("click listener once", dom.button.listenerCount("click") === 1);
  check("auth listener once", globalThis.window.listenerCount("gosaki-admin-auth-changed") === 1);
  dom.setToken(null);
  globalThis.window.dispatchEvent(new Event("gosaki-admin-auth-changed"));
  await waitFor(() => dom.button.disabled === true && dom.message.textContent.includes("ログイン後に"));
  check("disabled after logout event", dom.button.disabled === true);
  dom.setToken("token-2");
  globalThis.window.dispatchEvent(new Event("gosaki-admin-auth-changed"));
  await waitFor(() => dom.button.disabled === false);
  check("enabled after later auth event", dom.button.disabled === false);
}

console.log(results.join("\\n"));
if (results.some((line) => line.startsWith("FAIL"))) process.exit(1);
`,
  },
);

const behaviorOut = `${sessionBehavior.stdout || ""}\n${sessionBehavior.stderr || ""}`;
assert(
  "deploy session retry behavior",
  sessionBehavior.status === 0 &&
    behaviorOut.includes("PASS starts disabled before client") &&
    behaviorOut.includes("PASS enabled after shared client session") &&
    behaviorOut.includes("PASS click listener once") &&
    behaviorOut.includes("PASS auth listener once") &&
    behaviorOut.includes("PASS disabled after logout event") &&
    behaviorOut.includes("PASS enabled after later auth event"),
  behaviorOut.trim(),
);

const unarmedBehavior = spawnSync(
  process.execPath,
  ["--experimental-strip-types", "--input-type=module"],
  {
    cwd: TOOL_ROOT,
    encoding: "utf8",
    input: `
import { initGosakiProductionDeployBar } from "./templates/site-extensions/gosaki-piano/gosaki-production-deploy.ts";
class HTMLButtonElement {}
function el(tag) {
  const listeners = [];
  return {
    tagName: String(tag).toUpperCase(),
    disabled: false,
    textContent: "",
    dataset: {},
    attributes: {},
    classList: { add() {}, remove() {} },
    getAttribute(name) { return this.attributes[name] ?? null; },
    setAttribute(name, value) { this.attributes[name] = String(value); },
    addEventListener(type, fn) { listeners.push({ type, fn }); },
    listenerCount(type) { return listeners.filter((entry) => entry.type === type).length; },
  };
}
const button = new HTMLButtonElement();
Object.assign(button, el("button"));
const message = el("p");
const bar = el("aside");
bar.setAttribute("data-gosaki-production-deploy-armed", "false");
const body = el("body");
body.dataset.gosakiProductionDeployArmed = "false";
body.dataset.gosakiSupabaseAuthConfigured = "true";
body.dataset.gosakiSupabaseUrl = "https://kmjqppxjdnwwrtaeqjta.supabase.co";
body.dataset.gosakiSupabaseAnonKey = "test-anon";
const ids = {
  gosakiTriggerProductionDeploy: button,
  gosakiDeployMessage: message,
  gosakiDeployStatus: el("p"),
  gosakiDeployHint: el("p"),
  gosakiDeployLastRun: el("p"),
};
globalThis.HTMLButtonElement = HTMLButtonElement;
globalThis.document = {
  body,
  getElementById(id) { return ids[id] ?? null; },
  querySelector() { return bar; },
};
globalThis.window = {
  __gosakiAdminSupabaseClient: {
    auth: { getSession: async () => ({ data: { session: { access_token: "token" } } }) },
  },
  addEventListener() {},
  dispatchEvent() {},
};
globalThis.localStorage = { getItem() { return null; }, setItem() {} };
initGosakiProductionDeployBar();
await new Promise((resolve) => setTimeout(resolve, 50));
if (button.disabled !== true) {
  console.error("unarmed button was enabled");
  process.exit(1);
}
if (message.textContent.includes("ログイン後に")) {
  console.error("unarmed showed login message");
  process.exit(1);
}
console.log("PASS unarmed stays disabled");
`,
  },
);
assert(
  "deploy unarmed stays disabled",
  unarmedBehavior.status === 0 && (unarmedBehavior.stdout || "").includes("PASS unarmed stays disabled"),
  `${unarmedBehavior.stdout || ""}\n${unarmedBehavior.stderr || ""}`.trim(),
);

const preservedArms = [
  "export PUBLIC_GOSAKI_SCHEDULE_SAVE_UI_ARMED=true",
  "export PUBLIC_GOSAKI_DISCOGRAPHY_SAVE_UI_ARMED=true",
  "export PUBLIC_GOSAKI_DISCOGRAPHY_CREATE_UI_ARMED=true",
  "export PUBLIC_GOSAKI_DISCOGRAPHY_SET_PUBLISHED_UI_ARMED=true",
  "export PUBLIC_GOSAKI_DISCOGRAPHY_EXTRA_FIELDS_UI_ARMED=true",
  "export PUBLIC_ADMIN_GOSAKI_YOUTUBE_SUPABASE_SAVE_ARMED=true",
  "export PUBLIC_ADMIN_GOSAKI_ABOUT_SUPABASE_SAVE_UI_ARMED=true",
  "export CMS_KIT_SITE_EMBEDS_BUILD_READ=true",
  "export CMS_KIT_SITE_PAGE_FIELDS_BUILD_READ=true",
];
for (const line of preservedArms) {
  assert(`workflow keeps ${line}`, workflow.includes(line));
}
assert(
  "workflow keeps deploy ui arm",
  workflow.includes('PUBLIC_GOSAKI_PRODUCTION_DEPLOY_UI_ARMED: "true"'),
);
assert(
  "workflow still unsets contents save arms",
  workflow.includes("PUBLIC_ADMIN_GOSAKI_YOUTUBE_URL_WEB_SAVE_NON_DRY_RUN_ARMED") &&
    workflow.includes("PUBLIC_ADMIN_GOSAKI_ABOUT_CONTENT_WEB_SAVE_NON_DRY_RUN_ARMED") &&
    workflow.includes("unset"),
);

const assetScript = buildGosakiProductionLftpScript({
  phase: "assets",
  remoteDir: "/home/users/2/example/web/gosaki",
});
const htmlScript = buildGosakiProductionLftpScript({
  phase: "html",
  remoteDir: "/home/users/2/example/web/gosaki",
});
const explicitFtps = [
  "set ftp:ssl-allow yes",
  "set ftp:ssl-force yes",
  "set ftp:ssl-protect-data yes",
  "set ssl:verify-certificate yes",
  "set ssl:check-hostname yes",
];
for (const script of [assetScript, htmlScript]) {
  assert(
    "ftp script requires explicit ftps",
    explicitFtps.every((line, index) => {
      const at = script.indexOf(line);
      return at >= 0 && (index === 0 || at > script.indexOf(explicitFtps[index - 1]));
    }) && !script.includes("set ftp:ssl-allow no"),
  );
  assert("ftp script fail-exit", script.includes("set cmd:fail-exit true"));
  assert("ftp script passive", script.includes("set ftp:passive-mode on"));
  assert("ftp script clobber", script.includes("set xfer:clobber on"));
  assert("ftp script excludes ftpaccess", script.includes("--exclude-glob .ftpaccess"));
  assert("ftp script excludes welcome", script.includes("--exclude-glob welcome.html"));
  assert("ftp script excludes htaccess", script.includes("--exclude-glob .htaccess"));
  assert("ftp script excludes htpasswd", script.includes("--exclude-glob .htpasswd"));
  assert("ftp script no delete", !script.includes("--delete"));
  assert("ftp script lcd", script.includes("lcd output/manual-upload/gosaki-piano-production/public-dist/"));
  assert("ftp script cd guarded dir", script.includes('cd "/home/users/2/example/web/gosaki"'));
}
assert(
  "asset mirror excludes html",
  gosakiProductionFtpMirrorLine("assets") ===
    "mirror -R --verbose --parallel=3 --exclude-glob .ftpaccess --exclude-glob welcome.html --exclude-glob .htaccess --exclude-glob .htpasswd --exclude-glob *.html ./",
);
assert(
  "html mirror includes only html",
  gosakiProductionFtpMirrorLine("html") ===
    "mirror -R --verbose --parallel=3 --include \\.html$ --exclude-glob .ftpaccess --exclude-glob welcome.html --exclude-glob .htaccess --exclude-glob .htpasswd ./",
);
let rejectedRemote = false;
try {
  buildGosakiProductionLftpScript({ phase: "assets", remoteDir: "/" });
} catch {
  rejectedRemote = true;
}
assert("ftp script rejects root remote dir", rejectedRemote);

const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "gosaki-ftp-plan-"));
const fixtureSource = fs.mkdtempSync(path.join(os.tmpdir(), "gosaki-ftp-src-"));
const fixtureFiles = [
  "vendor/js/supabase.js",
  "_astro/index.abc.css",
  "images/a.jpg",
  "robots.txt",
  "index.html",
  "about/index.html",
  "admin/reset-password/index.html",
  "2026-07/index.html",
  "welcome.html",
  ".htaccess",
  ".htpasswd",
  ".ftpaccess",
];
for (const rel of fixtureFiles) {
  const abs = path.join(fixtureSource, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, rel);
}
const buckets = { asset: [], html: [], excluded: [] };
for (const rel of fixtureFiles) buckets[classifyGosakiProductionFtpRelativePath(rel)].push(rel);
assert(
  "ftp plan covers every fixture file once",
  buckets.asset.length + buckets.html.length + buckets.excluded.length === fixtureFiles.length,
);
assert(
  "ftp plan assets are the non-html files",
  ["vendor/js/supabase.js", "_astro/index.abc.css", "images/a.jpg", "robots.txt"].every((rel) =>
    buckets.asset.includes(rel),
  ),
);
assert(
  "ftp plan html waits behind assets",
  ["index.html", "about/index.html", "admin/reset-password/index.html", "2026-07/index.html"].every(
    (rel) => buckets.html.includes(rel),
  ) && buckets.asset.every((rel) => !rel.endsWith(".html")),
);
assert(
  "ftp plan keeps the previous excludes and htpasswd",
  ["welcome.html", ".htaccess", ".htpasswd", ".ftpaccess"].every((rel) => buckets.excluded.includes(rel)),
);

function runWorkflowUploadWithMockLftp(mode) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "gosaki-mock-lftp-"));
  const log = path.join(bin, "phases");
  const mock = path.join(bin, "lftp");
  if (mode === "spawn-fail") {
    fs.writeFileSync(mock, "");
    fs.chmodSync(mock, 0o644);
  } else {
    fs.writeFileSync(
      mock,
      `#!/bin/sh
script=$(cat)
printf '%s' "$script" | grep -F -- 'set ftp:ssl-force yes' >/dev/null || exit 1
printf '%s' "$script" | grep -F -- 'set ftp:ssl-allow no' >/dev/null && exit 1
phase=other
printf '%s' "$script" | grep -F -- '--exclude-glob *.html' >/dev/null && phase=assets
printf '%s' "$script" | grep -F -- '--include' >/dev/null && phase=html
printf '%s\\n' "$phase" >> ${JSON.stringify(log)}
if [ "$phase" = "assets" ] && [ ${JSON.stringify(mode)} = "fail-assets" ]; then exit 1; fi
if [ "$phase" = "html" ] && [ ${JSON.stringify(mode)} = "fail-html" ]; then exit 1; fi
exit 0
`,
    );
    fs.chmodSync(mock, 0o755);
  }
  const result = spawnSync(
    "bash",
    [
      "-c",
      [
        "set -euo pipefail",
        "node scripts/gosaki-production-ftp-remote-dir-guard.mjs",
        "node scripts/gosaki-production-ftp-upload.mjs --phase assets",
        "node scripts/gosaki-production-ftp-upload.mjs --phase html",
      ].join("\n"),
    ],
    {
      cwd: TOOL_ROOT,
      encoding: "utf8",
      env: {
        PATH: `${bin}${path.delimiter}${path.dirname(process.execPath)}${path.delimiter}/usr/bin${path.delimiter}/bin`,
        HOME: process.env.HOME || "",
        GOSAKI_PRODUCTION_FTP_HOST: "127.0.0.1",
        GOSAKI_PRODUCTION_FTP_USER: "fixture-user",
        GOSAKI_PRODUCTION_FTP_PASSWORD: "fixture-password",
        GOSAKI_PRODUCTION_FTP_REMOTE_DIR: "/home/users/2/example/web/gosaki",
      },
    },
  );
  const phases = fs.existsSync(log)
    ? fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean)
    : [];
  return { status: result.status, phases, stderr: result.stderr || "" };
}
const uploadSuccess = runWorkflowUploadWithMockLftp("ok");
assert(
  "mock lftp starts html only after assets succeed",
  uploadSuccess.status === 0 && uploadSuccess.phases.join(",") === "assets,html",
  uploadSuccess.phases.join(",") || uploadSuccess.stderr,
);
const uploadAssetFail = runWorkflowUploadWithMockLftp("fail-assets");
assert(
  "mock lftp asset failure does not start html",
  uploadAssetFail.status !== 0 && uploadAssetFail.phases.join(",") === "assets",
  uploadAssetFail.phases.join(",") || uploadAssetFail.stderr,
);
const uploadHtmlFail = runWorkflowUploadWithMockLftp("fail-html");
assert(
  "mock lftp html failure fails the deploy",
  uploadHtmlFail.status !== 0 && uploadHtmlFail.phases.join(",") === "assets,html",
  uploadHtmlFail.phases.join(",") || uploadHtmlFail.stderr,
);
const uploadSpawnFail = runWorkflowUploadWithMockLftp("spawn-fail");
assert(
  "mock lftp startup failure fails the deploy before html",
  uploadSpawnFail.status !== 0 && uploadSpawnFail.phases.length === 0,
  String(uploadSpawnFail.status),
);

const lftpBin = spawnSync("lftp", ["--version"], { encoding: "utf8" });
if (lftpBin.status === 0) {
  const src = fixtureSource;
  function mirrorPhase(phase, destName) {
    const dest = path.join(fixtureRoot, destName);
    fs.mkdirSync(dest);
    const script = [
      "set cmd:fail-exit true",
      "set ftp:ssl-allow no",
      `open file://${dest}`,
      `lcd ${src}`,
      gosakiProductionFtpMirrorLine(phase),
      "bye",
      "",
    ].join("\n");
    const scriptPath = path.join(fixtureRoot, `${phase}.lftp`);
    fs.writeFileSync(scriptPath, script);
    return spawnSync("lftp", ["-f", scriptPath], { encoding: "utf8" });
  }
  const assetMirror = mirrorPhase("assets", "asset-out");
  const htmlMirror = mirrorPhase("html", "html-out");
  function filesUnder(dir) {
    /** @type {string[]} */
    const found = [];
    const stack = [dir];
    while (stack.length) {
      const current = stack.pop();
      if (!current || !fs.existsSync(current)) continue;
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const abs = path.join(current, entry.name);
        if (entry.isDirectory()) stack.push(abs);
        else if (entry.isFile()) found.push(path.relative(dir, abs).split(path.sep).join("/"));
      }
    }
    return found.sort();
  }
  const assetFiles = filesUnder(path.join(fixtureRoot, "asset-out"));
  const htmlFiles = filesUnder(path.join(fixtureRoot, "html-out"));
  assert(
    "local lftp asset phase omits html and excludes",
    assetMirror.status === 0 &&
      assetFiles.join(",") === ["_astro/index.abc.css", "images/a.jpg", "robots.txt", "vendor/js/supabase.js"].join(","),
    assetMirror.stderr || assetFiles.join(","),
  );
  assert(
    "local lftp html phase transfers only publishable html",
    htmlMirror.status === 0 &&
      htmlFiles.join(",") ===
        ["2026-07/index.html", "about/index.html", "admin/reset-password/index.html", "index.html"].join(","),
    htmlMirror.stderr || htmlFiles.join(","),
  );
} else {
  assert("local lftp mirror available", false, "lftp is not installed");
}

const siteKey = "0xDEPLOYGATEFIXTURE01";
const gateRoot = fs.mkdtempSync(path.join(os.tmpdir(), "gosaki-deploy-gate-"));
const gateDist = path.join(gateRoot, "public-dist");
function writeTurnstilePackage(dist, key, options = {}) {
  const loginKey = options.login === false ? "" : key;
  const resetKey = options.reset === false ? "" : key;
  const sharedKey = options.shared === true ? key : "";
  fs.mkdirSync(path.join(dist, "_astro"), { recursive: true });
  const page = (scriptSrc, extra = "") =>
    `<!doctype html><script type="module" src="${scriptSrc}"></script>${extra}`;
  for (const rel of GOSAKI_TURNSTILE_LOGIN_PAGES) {
    const abs = path.join(dist, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, page("/_astro/admin-login.js", options.jsonKey ? `<script type="application/json">{"siteKey":"${key}"}</script>` : ""));
  }
  const forgotAbs = path.join(dist, GOSAKI_TURNSTILE_RESET_EMAIL_PAGE);
  fs.mkdirSync(path.dirname(forgotAbs), { recursive: true });
  fs.writeFileSync(forgotAbs, page("/_astro/reset-email.js"));
  fs.writeFileSync(
    path.join(dist, "_astro/admin-login.js"),
    `import{a as o}from"./gosaki-turnstile.js";o({siteKey:"${loginKey}",autoload:!1});`,
  );
  fs.writeFileSync(
    path.join(dist, "_astro/reset-email.js"),
    `import{a as K}from"./gosaki-turnstile.js";K({siteKey:"${resetKey}",root:null,autoload:!0});`,
  );
  fs.writeFileSync(
    path.join(dist, "_astro/gosaki-turnstile.js"),
    `export function a(options){return options&&options.siteKey==="${sharedKey}"}`,
  );
  if (options.robots) fs.writeFileSync(path.join(dist, "robots.txt"), key);
  if (options.orphan) fs.writeFileSync(path.join(dist, "_astro/unreferenced.js"), `var siteKey="${key}"`);
  if (options.map) fs.writeFileSync(path.join(dist, "_astro/admin-login.js.map"), JSON.stringify({ sourcesContent: [key] }));
}
writeTurnstilePackage(gateDist, siteKey);
fs.writeFileSync(
  path.join(gateRoot, "ABOUT_PUBLIC_BUILD_READ_REPORT.json"),
  `${JSON.stringify({
    pageFieldDataSource: "supabase",
    profileLedeOverlayApplied: false,
    overlayOutcome: "noop_equal",
    fieldCount: 1,
  })}\n`,
);
const gateOk = evaluateGosakiProductionDeployPreFtpGate({
  env: { PUBLIC_GOSAKI_TURNSTILE_SITE_KEY: siteKey },
  packageDir: gateRoot,
});
assert(
  "deploy gate passes a baked key and supabase about",
  gateOk.ok === true &&
    gateOk.lines.includes("turnstile_presence SET") &&
    gateOk.lines.includes("turnstile_baked true") &&
    gateOk.lines.includes("about_build_read ok") &&
    !gateOk.lines.join("\n").includes(siteKey),
);
const missingKey = evaluateGosakiProductionDeployPreFtpGate({
  env: {},
  packageDir: gateRoot,
});
assert(
  "missing site key stops before a successful gate",
  missingKey.ok === false &&
    missingKey.lines.includes("turnstile_presence UNSET") &&
    missingKey.lines.some((line) => line.includes("production deploy stopped") && line.includes("UNSET")) &&
    !missingKey.lines.join("\n").includes(siteKey),
);
const testKey = "1x00000000000000000000AA";
const testKeyGate = evaluateGosakiProductionDeployPreFtpGate({
  env: { PUBLIC_GOSAKI_TURNSTILE_SITE_KEY: testKey },
  packageDir: gateRoot,
});
assert(
  "test site key stops the deploy gate",
  testKeyGate.ok === false &&
    testKeyGate.lines.includes("turnstile_presence TEST") &&
    !testKeyGate.lines.join("\n").includes(testKey),
);
fs.writeFileSync(
  path.join(gateRoot, "ABOUT_PUBLIC_BUILD_READ_REPORT.json"),
  `${JSON.stringify({
    pageFieldDataSource: "json",
    profileLedeOverlayApplied: false,
    overlayOutcome: "skipped",
    fieldCount: 0,
  })}\n`,
);
const jsonFallback = evaluateGosakiProductionDeployPreFtpGate({
  env: { PUBLIC_GOSAKI_TURNSTILE_SITE_KEY: siteKey },
  packageDir: gateRoot,
});
assert(
  "about json fallback stops the deploy gate",
  jsonFallback.ok === false &&
    jsonFallback.lines.includes("about_build_read stop") &&
    jsonFallback.lines.includes("about_reason json") &&
    jsonFallback.lines.includes("turnstile_baked true"),
);
fs.rmSync(path.join(gateRoot, "ABOUT_PUBLIC_BUILD_READ_REPORT.json"));
const missingReport = evaluateGosakiProductionDeployPreFtpGate({
  env: { PUBLIC_GOSAKI_TURNSTILE_SITE_KEY: siteKey },
  packageDir: gateRoot,
});
assert(
  "missing about report stops the deploy gate",
  missingReport.ok === false && missingReport.lines.includes("about_reason missing"),
);
assert(
  "about success accepts applied and several fields",
  assessGosakiAboutPublicBuildReadForDeploy({
    pageFieldDataSource: "supabase",
    overlayOutcome: "applied",
    profileLedeOverlayApplied: true,
    fieldCount: 2,
  }).ok === true,
);
assert(
  "about fallback reason stops even if the source says supabase",
  assessGosakiAboutPublicBuildReadForDeploy({
    pageFieldDataSource: "supabase",
    overlayOutcome: "applied",
    profileLedeOverlayApplied: true,
    fieldCount: 1,
    fallbackReason: "supabase_read_failed",
  }).ok === false,
);
assert(
  "about empty supabase read stops",
  assessGosakiAboutPublicBuildReadForDeploy({
    pageFieldDataSource: "supabase-empty",
    overlayOutcome: "failed",
    profileLedeOverlayApplied: false,
    fieldCount: 0,
    fallbackReason: "no_published_site_page_fields_rows",
  }).reason === "fallback",
);
const baked = scanGosakiPublicDistForTurnstile(gateDist, siteKey);
assert(
  "executed login and reset-email scripts contain the site key",
  baked.ok === true && baked.loginBaked === 6 && baked.resetEmailBaked === true,
);
const robotsOnly = fs.mkdtempSync(path.join(os.tmpdir(), "gosaki-robots-only-"));
writeTurnstilePackage(robotsOnly, siteKey, { login: false, reset: false, robots: true, orphan: true, map: true, jsonKey: true });
const robotsScan = scanGosakiPublicDistForTurnstile(robotsOnly, siteKey);
assert(
  "site key outside executed admin scripts does not pass",
  robotsScan.ok === false && robotsScan.loginBaked === 0 && robotsScan.resetEmailBaked === false,
);
const sharedOnly = fs.mkdtempSync(path.join(os.tmpdir(), "gosaki-shared-key-"));
writeTurnstilePackage(sharedOnly, siteKey, { login: false, reset: false, shared: true });
const sharedScan = scanGosakiPublicDistForTurnstile(sharedOnly, siteKey);
assert(
  "site key in an imported bundle counts for both paths",
  sharedScan.ok === true && sharedScan.loginBaked === 6 && sharedScan.resetEmailBaked === true,
);
const loginOnly = fs.mkdtempSync(path.join(os.tmpdir(), "gosaki-login-only-"));
writeTurnstilePackage(loginOnly, siteKey, { reset: false });
assert(
  "reset-email path without the site key does not pass",
  scanGosakiPublicDistForTurnstile(loginOnly, siteKey).ok === false,
);
const emptyKeyGate = evaluateGosakiProductionDeployPreFtpGate({
  env: { PUBLIC_GOSAKI_TURNSTILE_SITE_KEY: "" },
  packageDir: gateRoot,
});
assert(
  "empty site key uses a fixed deploy error",
  emptyKeyGate.ok === false &&
    emptyKeyGate.lines.includes("turnstile_presence UNSET") &&
    emptyKeyGate.lines.includes("Gosaki production deploy stopped: PUBLIC_GOSAKI_TURNSTILE_SITE_KEY is UNSET") &&
    !emptyKeyGate.lines.some((line) => line.includes("[redacted]")),
);
const gateSource = read("tools/static-to-astro/scripts/gosaki-production-deploy-pre-ftp-gate.mjs");
const evaluateSource = gateSource.slice(
  gateSource.indexOf("export function evaluateGosakiProductionDeployPreFtpGate"),
  gateSource.indexOf("Recognizes Cloudflare's published dummy secret"),
);
assert(
  "deploy gate does not use the dummy secret marker",
  evaluateSource.length > 0 && !evaluateSource.includes("findTurnstileSecretMarker"),
);
const realDist = path.join(TOOL_ROOT, "output/manual-upload/gosaki-piano-production/public-dist");
const realKey = "0xBROWSERVERIFYFIXT01";
if (fs.existsSync(path.join(realDist, "admin/index.html"))) {
  const realScan = scanGosakiPublicDistForTurnstile(realDist, realKey);
  assert(
    "existing production package bakes the site key into both paths",
    realScan.ok === true && realScan.loginBaked === 6 && realScan.resetEmailBaked === true && !realScan.missingPage,
  );
  const stripped = fs.mkdtempSync(path.join(os.tmpdir(), "gosaki-stripped-package-"));
  fs.cpSync(path.join(realDist, "admin"), path.join(stripped, "admin"), { recursive: true });
  fs.cpSync(path.join(realDist, "_astro"), path.join(stripped, "_astro"), { recursive: true });
  const replaceKey = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) replaceKey(abs);
      else if (/\.(html|js|mjs)$/i.test(entry.name)) {
        const text = fs.readFileSync(abs, "utf8");
        if (text.includes(realKey)) fs.writeFileSync(abs, text.split(realKey).join("0xREMOVED000000000000"));
      }
    }
  };
  replaceKey(stripped);
  fs.writeFileSync(path.join(stripped, "robots.txt"), `${realKey}\n`);
  fs.writeFileSync(path.join(stripped, "_astro/unreferenced-only.js"), `var siteKey="${realKey}"`);
  fs.writeFileSync(path.join(stripped, "_astro/admin-only.js.map"), realKey);
  const strippedScan = scanGosakiPublicDistForTurnstile(stripped, realKey);
  assert(
    "existing package fails when the site key remains only outside executed scripts",
    strippedScan.ok === false && strippedScan.loginBaked === 0 && strippedScan.resetEmailBaked === false,
  );
} else {
  assert("existing production package available for turnstile bake", false, "public-dist missing");
}

console.log(`verify-gosaki-production-deploy: ${passes.length} passed, ${failures.length} failed`);
for (const name of passes) console.log(`PASS ${name}`);
for (const name of failures) console.log(`FAIL ${name}`);
if (failures.length > 0) process.exit(1);
