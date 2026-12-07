#!/usr/bin/env node
/**
 * Gosaki production public-dist upload, split so HTML waits for the other files.
 * Explicit FTPS is required. A failed TLS negotiation stops; plaintext is not used.
 * mirror --delete is not used.
 * Importing this module does not connect.
 */

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assessGosakiProductionFtpRemoteDir } from "./gosaki-production-ftp-remote-dir-guard.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const GOSAKI_PRODUCTION_FTP_LOCAL_DIR =
  "output/manual-upload/gosaki-piano-production/public-dist/";

export const GOSAKI_PRODUCTION_FTP_EXCLUDED_BASENAMES = Object.freeze([
  ".ftpaccess",
  "welcome.html",
  ".htaccess",
  ".htpasswd",
]);

export const GOSAKI_PRODUCTION_FTP_SETTINGS = Object.freeze([
  "set cmd:fail-exit true",
  "set ftp:ssl-allow yes",
  "set ftp:ssl-force yes",
  "set ftp:ssl-protect-data yes",
  "set ssl:verify-certificate yes",
  "set ssl:check-hostname yes",
  "set ftp:passive-mode on",
  "set net:max-retries 5",
  "set net:timeout 30",
  "set net:reconnect-interval-base 5",
  "set net:reconnect-interval-max 30",
  "set xfer:clobber on",
]);

/**
 * @param {string} relPath
 * @returns {"asset" | "html" | "excluded"}
 */
export function classifyGosakiProductionFtpRelativePath(relPath) {
  const normalized = String(relPath ?? "").split(path.sep).join("/");
  const base = path.posix.basename(normalized);
  if (GOSAKI_PRODUCTION_FTP_EXCLUDED_BASENAMES.includes(base)) return "excluded";
  if (normalized.endsWith(".html")) return "html";
  return "asset";
}

/**
 * @param {"assets" | "html"} phase
 * @returns {string}
 */
export function gosakiProductionFtpMirrorLine(phase) {
  const excludes = GOSAKI_PRODUCTION_FTP_EXCLUDED_BASENAMES.map(
    (name) => `--exclude-glob ${name}`,
  ).join(" ");
  if (phase === "assets") {
    return `mirror -R --verbose --parallel=3 ${excludes} --exclude-glob *.html ./`;
  }
  if (phase === "html") {
    return `mirror -R --verbose --parallel=3 --include \\.html$ ${excludes} ./`;
  }
  throw new Error("Gosaki production FTP upload stopped: unknown phase");
}

/**
 * @param {{ phase: "assets" | "html", remoteDir: string, localDir?: string }} opts
 * @returns {string}
 */
export function buildGosakiProductionLftpScript(opts) {
  const assessed = assessGosakiProductionFtpRemoteDir(opts.remoteDir);
  if (!assessed.ok) {
    throw new Error("Gosaki production FTP upload stopped: remote dir was rejected");
  }
  if (/["\r\n]/.test(assessed.normalized)) {
    throw new Error("Gosaki production FTP upload stopped: remote dir was rejected");
  }
  const localDir = opts.localDir || GOSAKI_PRODUCTION_FTP_LOCAL_DIR;
  return [
    ...GOSAKI_PRODUCTION_FTP_SETTINGS,
    `cd "${assessed.normalized}"`,
    `lcd ${localDir}`,
    gosakiProductionFtpMirrorLine(opts.phase),
    "bye",
    "",
  ].join("\n");
}

/**
 * @param {string[]} argv
 * @returns {"assets" | "html"}
 */
function readPhase(argv) {
  const index = argv.indexOf("--phase");
  const phase = index >= 0 ? argv[index + 1] : "";
  if (phase !== "assets" && phase !== "html") {
    throw new Error("Gosaki production FTP upload stopped: unknown phase");
  }
  return phase;
}

function main() {
  const phase = readPhase(process.argv.slice(2));
  const remoteDir = String(process.env.GOSAKI_PRODUCTION_FTP_REMOTE_DIR ?? "");
  const script = buildGosakiProductionLftpScript({ phase, remoteDir });
  if (process.argv.includes("--print-script")) {
    process.stdout.write(script);
    return;
  }
  const host = String(process.env.GOSAKI_PRODUCTION_FTP_HOST ?? "");
  const user = String(process.env.GOSAKI_PRODUCTION_FTP_USER ?? "");
  const password = String(process.env.GOSAKI_PRODUCTION_FTP_PASSWORD ?? "");
  if (!host || !user || !password) {
    console.error("Gosaki production FTP upload stopped: FTP settings are incomplete");
    process.exit(1);
  }
  const child = spawn("lftp", ["-u", `${user},${password}`, host], {
    cwd: path.resolve(__dirname, ".."),
    stdio: ["pipe", "inherit", "inherit"],
  });
  child.on("error", () => {
    console.error("Gosaki production FTP upload stopped: lftp could not be started");
    process.exit(1);
  });
  child.stdin.on("error", () => {});
  child.stdin.write(script);
  child.stdin.end();
  child.on("exit", (code, signal) => {
    if (signal) process.exit(1);
    process.exit(code ?? 1);
  });
}

const isDirectRun =
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isDirectRun) main();
