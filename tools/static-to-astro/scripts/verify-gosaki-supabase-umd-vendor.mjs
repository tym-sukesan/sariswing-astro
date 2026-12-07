#!/usr/bin/env node
/**
 * Gosaki self-hosted @supabase/supabase-js 2.50.0 UMD.
 * Checks provenance, SRI, BASE_URL paths, public-dist copy, and that the
 * existing key scanners still reject a real JWT. No network and no Supabase.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyGosakiStagingReadOnlyAdmin } from "./lib/gosaki-staging-read-only-admin.mjs";
import { resolveSitePackageBuildProfile } from "./lib/site-registry.mjs";
import {
  copyStaticPublicArtifact,
  scanPublicDirForSecrets,
  scanSupabaseKeyExposure,
} from "./lib/static-public-artifact-verifier.mjs";
import {
  GOSAKI_SUPABASE_JS_VERSION,
  GOSAKI_SUPABASE_UMD_INTEGRITY,
  GOSAKI_SUPABASE_UMD_PUBLIC_PATH,
  gosakiSupabaseUmdSrc,
} from "../templates/site-extensions/gosaki-piano/gosaki-supabase-umd-vendor.mjs";

const toolRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(toolRoot, "../..");
const vendorDir = path.join(
  toolRoot,
  "templates/site-extensions/gosaki-piano/vendor/supabase-js/2.50.0",
);
const umdPath = path.join(vendorDir, "umd/supabase.js");
const publicRel = GOSAKI_SUPABASE_UMD_PUBLIC_PATH;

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

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function sha384Integrity(buf) {
  return `sha384-${crypto.createHash("sha384").update(buf).digest("base64")}`;
}

/** JWT whose payload role is service_role. The word alone is not a key. */
function serviceRoleJwtValues(text) {
  const hits = [];
  const re = /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]+)?/g;
  for (const match of text.matchAll(re)) {
    const payload = match[0].split(".")[1];
    try {
      const json = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
      if (json && json.role === "service_role") hits.push(match[0]);
    } catch {
      // Not a decodable payload. The existing JWT scanner still reports the shape.
    }
  }
  return hits;
}

const umd = fs.readFileSync(umdPath);
const provenance = JSON.parse(fs.readFileSync(path.join(vendorDir, "PROVENANCE.json"), "utf8"));
const license = fs.readFileSync(path.join(vendorDir, "LICENSE"), "utf8");
const adminPage = fs.readFileSync(
  path.join(toolRoot, "templates/site-extensions/gosaki-piano/GosakiStagingReadOnlyAdminPage.astro"),
  "utf8",
);
const resetPage = fs.readFileSync(
  path.join(toolRoot, "templates/site-extensions/gosaki-piano/GosakiAdminPasswordResetPage.astro"),
  "utf8",
);
const stagingProfile = resolveSitePackageBuildProfile("gosaki-piano", "staging", { toolRoot });
const productionProfile = resolveSitePackageBuildProfile("gosaki-piano", "production", { toolRoot });
const ciaoProfile = resolveSitePackageBuildProfile("gosaki-piano", "ciao-preview", { toolRoot });
const rootPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
const toolPkg = JSON.parse(fs.readFileSync(path.join(toolRoot, "package.json"), "utf8"));

assert("version pin 2.50.0", provenance.version === "2.50.0" && GOSAKI_SUPABASE_JS_VERSION === "2.50.0");
assert(
  "npm registry tarball",
  provenance.tarball === "https://registry.npmjs.org/@supabase/supabase-js/-/supabase-js-2.50.0.tgz",
);
assert(
  "npm integrity recorded",
  provenance.npmIntegrity ===
    "sha512-M1Gd5tPaaghYZ9OjeO1iORRqbTWFEz/cF3pPubRnMPzA+A8SiUsXXWDP+DWsASZcjEcVEcVQIAF38i5wrijYOg==",
);
assert("tarball sha256 recorded", provenance.tarballSha256 === "b2df40a80e09540c1440695419000efd736d1cae9540481265678f2e7e9ec16c");
assert("umd sha256 matches provenance", sha256(umd) === provenance.umdSha256);
assert("umd size matches provenance", umd.length === provenance.umdBytes);
assert("SRI matches file bytes", sha384Integrity(umd) === provenance.umdSha384 && provenance.umdSha384 === GOSAKI_SUPABASE_UMD_INTEGRITY);
assert("supabase-js license is MIT", license.startsWith("MIT License\n") && license.includes("Copyright (c) 2020 Supabase"));
assert("license sha256 matches provenance", sha256(Buffer.from(license)) === provenance.licenseSha256);
const authBundle = provenance.bundledInUmd.find((item) => item.package === "@supabase/auth-js");
assert(
  "bundled auth-js is 2.70.0",
  authBundle?.version === "2.70.0" && umd.includes('const r="2.70.0"') && !umd.includes("2.68.0"),
);
assert("old 2.49.1 vendor is gone", !fs.existsSync(path.join(path.dirname(vendorDir), "2.49.1")));
for (const item of provenance.bundledInUmd) {
  const licensePath = path.join(vendorDir, item.licenseFile);
  const text = fs.readFileSync(licensePath);
  const notice = text.toString("utf8");
  assert(
    `${item.package} license file matches provenance`,
    sha256(text) === item.licenseSha256 && (notice.includes("Copyright") || notice.includes("Apache License")),
  );
}
const storageLicense = fs.readFileSync(path.join(vendorDir, "licenses/storage-js-2.7.1.LICENSE"), "utf8");
assert("storage-js keeps the published Apache license text", storageLicense.includes("Apache License") && storageLicense.includes("Version 2.0"));
assert("umd has no service_role identifier", !umd.includes("service_role"));
assert("umd has no JWT-like token", !/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/.test(umd.toString("utf8")));
assert("umd has no sb_secret", !umd.includes("sb_secret"));
assert("service role JWT decoder finds none in umd", serviceRoleJwtValues(umd.toString("utf8")).length === 0);

const vendorScan = scanSupabaseKeyExposure(vendorDir);
assert("existing key scanner accepts this vendor file", vendorScan.findings.length === 0);

const planted = fs.mkdtempSync(path.join(os.tmpdir(), "gosaki-umd-scan-"));
fs.mkdirSync(path.join(planted, "identifier-only"));
fs.writeFileSync(path.join(planted, "identifier-only/note.js"), "const label = 'service_role';\n");
fs.writeFileSync(
  path.join(planted, "leaked.js"),
  "const leaked = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.fixture_sig_service_role';\n",
);
const wordOnly = scanSupabaseKeyExposure(path.join(planted, "identifier-only"));
const leakedScan = scanSupabaseKeyExposure(planted);
assert("service_role word is not a key finding", wordOnly.findings.length === 0);
assert(
  "existing scanner still flags a JWT",
  leakedScan.findings.some((finding) => finding.kind === "jwt_like_token" && finding.file === "leaked.js"),
);
assert(
  "decoded service_role JWT is distinct from the word",
  serviceRoleJwtValues(fs.readFileSync(path.join(planted, "leaked.js"), "utf8")).length === 1,
);
const secretScan = scanPublicDirForSecrets(planted, ["sb_secret_fixture_value_123456"]);
fs.writeFileSync(path.join(planted, "secret.js"), "const value = 'sb_secret_fixture_value_123456';\n");
const secretHit = scanPublicDirForSecrets(planted, ["sb_secret_fixture_value_123456"]);
assert("existing secret-value scan finds an embedded value", secretHit.hitCount === 1);
assert("secret scan was empty before the value was written", secretScan.hitCount === 0);
fs.rmSync(planted, { recursive: true, force: true });

assert("admin page has no jsDelivr supabase", !adminPage.includes("cdn.jsdelivr.net"));
assert("reset page has no jsDelivr supabase", !resetPage.includes("cdn.jsdelivr.net"));
assert("admin page uses BASE_URL helper", adminPage.includes("gosakiSupabaseUmdSrc(import.meta.env.BASE_URL)"));
assert("reset page uses BASE_URL helper", resetPage.includes("gosakiSupabaseUmdSrc(import.meta.env.BASE_URL)"));
assert("admin page sets SRI", adminPage.includes("integrity={GOSAKI_SUPABASE_UMD_INTEGRITY}"));
assert("reset page sets SRI", resetPage.includes("integrity={GOSAKI_SUPABASE_UMD_INTEGRITY}"));
assert(
  "login still sends email and password",
  adminPage.includes("signInWithPassword(credentials)") &&
    adminPage.includes("email: email") &&
    adminPage.includes("password: password"),
);
assert(
  "reset email still sends redirectTo",
  resetPage.includes("resetPasswordForEmail(email, emailOptions)") &&
    resetPage.includes("const emailOptions: { redirectTo: string; captchaToken?: string } = { redirectTo };"),
);
assert("password update call unchanged", resetPage.includes("updateUser({ password })"));

assert(
  "production src",
  gosakiSupabaseUmdSrc(productionProfile.deployBase) === `/${publicRel}`,
);
assert(
  "staging src",
  gosakiSupabaseUmdSrc(stagingProfile.deployBase) === `/cms-kit-staging/gosaki-piano/${publicRel}`,
);
assert(
  "ciao-preview src",
  gosakiSupabaseUmdSrc(ciaoProfile.deployBase) === `/gosaki-piano/${publicRel}`,
);
assert("production admin included", productionProfile.includeReadOnlyAdmin === true);
assert("staging admin included", stagingProfile.includeReadOnlyAdmin === true);
assert("ciao-preview admin excluded from its package", ciaoProfile.includeReadOnlyAdmin === false);
assert("helper rejects protocol-relative base", (() => {
  try {
    gosakiSupabaseUmdSrc("//cdn.example/supabase.js");
    return false;
  } catch {
    return true;
  }
})());

assert("root npm dependency unchanged", rootPkg.dependencies["@supabase/supabase-js"] === "^2.106.2");
assert("tooling npm dependency unchanged", toolPkg.dependencies["@supabase/supabase-js"] === "^2.107.0");

const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "gosaki-umd-apply-"));
try {
  const applied = applyGosakiStagingReadOnlyAdmin(outDir, toolRoot);
  assert("gosaki admin apply succeeds", applied.applied === true);
  const copiedUmd = path.join(outDir, "public", publicRel);
  const copiedLicense = path.join(outDir, "public/vendor/supabase-js/2.50.0/LICENSE");
  assert("apply copies umd into public", fs.existsSync(copiedUmd) && sha256(fs.readFileSync(copiedUmd)) === sha256(umd));
  assert("apply copies LICENSE into public", fs.existsSync(copiedLicense) && fs.readFileSync(copiedLicense, "utf8") === license);
  for (const item of provenance.bundledInUmd) {
    const copied = path.join(outDir, "public/vendor/supabase-js/2.50.0", item.licenseFile);
    assert(
      `apply copies ${item.licenseFile}`,
      fs.existsSync(copied) && sha256(fs.readFileSync(copied)) === item.licenseSha256,
    );
  }

  const dist = path.join(outDir, "fake-dist");
  fs.mkdirSync(path.join(dist, "admin"), { recursive: true });
  fs.cpSync(path.join(outDir, "public/vendor"), path.join(dist, "vendor"), { recursive: true });
  fs.writeFileSync(path.join(dist, "admin/index.html"), "<html>admin</html>\n");
  fs.writeFileSync(path.join(dist, "index.html"), "<html>home</html>\n");

  const withAdmin = path.join(outDir, "public-dist-admin");
  const adminCopy = copyStaticPublicArtifact(dist, withAdmin, { includeReadOnlyAdmin: true });
  assert(
    "public-dist keeps vendor when admin is included",
    adminCopy.copiedFiles.includes(publicRel) &&
      sha256(fs.readFileSync(path.join(withAdmin, publicRel))) === sha256(umd),
  );
  assert("public-dist keeps LICENSE", adminCopy.copiedFiles.includes("vendor/supabase-js/2.50.0/LICENSE"));
  for (const item of provenance.bundledInUmd) {
    assert(
      `public-dist keeps ${item.licenseFile}`,
      adminCopy.copiedFiles.includes(`vendor/supabase-js/2.50.0/${item.licenseFile}`),
    );
  }
  assert("public-dist keeps admin html", adminCopy.copiedFiles.includes("admin/index.html"));

  const withoutAdmin = path.join(outDir, "public-dist-public");
  const publicCopy = copyStaticPublicArtifact(dist, withoutAdmin, { includeReadOnlyAdmin: false });
  assert(
    "public-dist still keeps vendor when admin html is excluded",
    publicCopy.copiedFiles.includes(publicRel) && !publicCopy.copiedFiles.includes("admin/index.html"),
  );
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}

console.log(`\n=== gosaki supabase umd vendor: ${passed} passed, ${failed} failed ===`);
if (failed > 0) process.exit(1);
