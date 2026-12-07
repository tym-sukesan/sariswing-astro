#!/usr/bin/env node
/**
 * Legacy Contents Edge endpoints stay off unless explicitly enabled.
 * Production Supabase Save and Deploy wiring stays on its own path.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  resolveLegacyContentsEdgeEndpoint,
} from "../templates/site-extensions/gosaki-piano/gosaki-legacy-contents-edge.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TOOL_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(TOOL_ROOT, "../..");
const adminTs = fs.readFileSync(
  path.join(TOOL_ROOT, "templates/site-extensions/gosaki-piano/gosaki-staging-read-only-admin.ts"),
  "utf8",
);
const page = fs.readFileSync(
  path.join(TOOL_ROOT, "templates/site-extensions/gosaki-piano/GosakiStagingReadOnlyAdminPage.astro"),
  "utf8",
);

let failed = 0;
function assert(name, ok) {
  if (!ok) {
    failed += 1;
    console.error(`FAIL ${name}`);
    return;
  }
  console.log(`PASS ${name}`);
}

const legacyOff = {};
const legacyOn = { PUBLIC_GOSAKI_LEGACY_CONTENTS_EDGE_ENABLED: "true" };
const oldEndpoint = "https://kmjqppxjdnwwrtaeqjta.supabase.co/functions/v1/gosaki-youtube-url-dry-run";
assert("default legacy endpoint is empty", resolveLegacyContentsEdgeEndpoint(legacyOff, oldEndpoint, oldEndpoint) === "");
assert(
  "explicit legacy flag keeps an override",
  resolveLegacyContentsEdgeEndpoint(legacyOn, oldEndpoint, "fallback") === oldEndpoint,
);
assert(
  "explicit legacy flag uses the fallback when override is empty",
  resolveLegacyContentsEdgeEndpoint(legacyOn, "", "fallback") === "fallback",
);

const resolvers = [
  ["resolveG11c4aDryRunEndpoint", "G11C4A_STAGING_DRY_RUN_ENDPOINT", "gosaki-youtube-url-dry-run"],
  ["resolveG11c6aSaveEndpoint", "G11C6A_STAGING_SAVE_ENDPOINT", "gosaki-youtube-url-save"],
  ["resolveG12aAboutDryRunEndpoint", "G12A_ABOUT_DRY_RUN_ENDPOINT", "gosaki-about-content-dry-run"],
  ["resolveG12aAboutSaveEndpoint", "G12A_ABOUT_SAVE_ENDPOINT", "gosaki-about-content-save"],
];
for (const [fn, constant, name] of resolvers) {
  const body = adminTs.slice(adminTs.indexOf(`export function ${fn}`), adminTs.indexOf(`export function ${fn}`) + 400);
  assert(
    `${fn} is gated`,
    body.includes("resolveLegacyContentsEdgeEndpoint") && body.includes(constant) && adminTs.includes(`/functions/v1/${name}`),
  );
}
assert(
  "legacy save arms are gated before the exact-true check",
  /export function isG11c6aSaveEnabled[\s\S]*?isGosakiLegacyContentsEdgeEnabled[\s\S]*?isSaveArmExactTrue/.test(adminTs) &&
    /export function isG12aAboutSaveEnabled[\s\S]*?isGosakiLegacyContentsEdgeEnabled[\s\S]*?isSaveArmExactTrue/.test(adminTs),
);
assert(
  "production page still selects supabase endpoints from PATH_ENABLED",
  page.includes("youtubeSupabasePathEnabled") &&
    page.includes("? youtubeSupabaseEndpoint") &&
    page.includes(": resolveG11c4aDryRunEndpoint(import.meta.env)") &&
    page.includes("aboutSupabasePathEnabled ? \"supabase\" : \"contents\""),
);

const workflow = fs.readFileSync(
  path.join(REPO_ROOT, ".github/workflows/gosaki-piano-production-public-dist.yml"),
  "utf8",
);
const copySrc = fs.readFileSync(
  path.join(TOOL_ROOT, "scripts/lib/gosaki-staging-read-only-admin.mjs"),
  "utf8",
);
assert(
  "package copy includes the legacy edge module",
  copySrc.includes('path.join(templateRoot, "gosaki-legacy-contents-edge.mjs")') &&
    copySrc.includes('path.join(path.dirname(libDest), "gosaki-legacy-contents-edge.mjs")'),
);
for (const rel of [
  "templates/site-extensions/gosaki-piano/gosaki-staging-youtube-operational-edit.ts",
  "templates/site-extensions/gosaki-piano/gosaki-staging-youtube-multi-operational-edit.ts",
  "templates/site-extensions/gosaki-piano/gosaki-staging-about-operational-edit.ts",
]) {
  const src = fs.readFileSync(path.join(TOOL_ROOT, rel), "utf8");
  let from = 0;
  let fetches = 0;
  while (from < src.length) {
    const at = src.indexOf("fetchImpl(", from);
    if (at < 0) break;
    fetches += 1;
    const before = src.slice(Math.max(0, at - 4000), at);
    assert(
      `${path.basename(rel)} fetch ${fetches} waits for a non-empty endpoint`,
      /!\s*(?:save)?endpoint\b/i.test(before),
    );
    from = at + "fetchImpl(".length;
  }
  assert(`${path.basename(rel)} has fetch sites`, fetches > 0);
}

const bake = fs.readFileSync(
  path.join(TOOL_ROOT, "scripts/lib/gosaki-package-build-env-preflight.mjs"),
  "utf8",
);
assert(
  "production workflow does not arm legacy contents functions",
  !workflow.includes("PUBLIC_GOSAKI_LEGACY_CONTENTS_EDGE_ENABLED") &&
    workflow.includes("PUBLIC_ADMIN_GOSAKI_YOUTUBE_SUPABASE_SAVE_ARMED=true") &&
    workflow.includes("PUBLIC_ADMIN_GOSAKI_ABOUT_SUPABASE_SAVE_UI_ARMED=true") &&
    workflow.includes("PUBLIC_ADMIN_GOSAKI_YOUTUBE_URL_WEB_SAVE_NON_DRY_RUN_ARMED"),
);
assert(
  "production bake still forces supabase path",
  bake.includes('PUBLIC_ADMIN_GOSAKI_YOUTUBE_SUPABASE_PATH_ENABLED: "true"') &&
    bake.includes('PUBLIC_ADMIN_GOSAKI_ABOUT_SUPABASE_PATH_ENABLED: "true"') &&
    !bake.includes("PUBLIC_GOSAKI_LEGACY_CONTENTS_EDGE_ENABLED"),
);

const doc = fs.readFileSync(
  path.join(TOOL_ROOT, "docs/gosaki-legacy-contents-edge-retirement-prep.md"),
  "utf8",
);
const oldNames = resolvers.map((item) => item[2]);
assert(
  "recovery doc names the four functions and forbids this phase",
  oldNames.every((name) => doc.includes(name)) &&
    doc.includes("kmjqppxjdnwwrtaeqjta") &&
    doc.includes("vsbvndwuajjhnzpohghh") &&
    doc.includes("Do not download, delete, or deploy") &&
    doc.includes("Deployed source is the four functions currently running") &&
    doc.includes("It is not the restore source") &&
    doc.includes("Do not deploy the repository copy in place of the downloaded functions"),
);
for (const rel of [
  "supabase/functions/gosaki-youtube-url-dry-run/index.ts",
  "supabase/functions/gosaki-youtube-url-save/index.ts",
  "supabase/functions/gosaki-about-content-dry-run/index.ts",
  "supabase/functions/gosaki-about-content-save/index.ts",
]) {
  assert(`repo source remains ${rel}`, fs.existsSync(path.join(REPO_ROOT, rel)));
}

console.log(failed === 0 ? "OK gosaki-legacy-contents-edge-default-off" : `${failed} failed`);
if (failed) process.exit(1);
