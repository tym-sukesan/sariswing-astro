/**
 * Gosaki Piano link document.
 * Pure validation, HTML render, and GitHub Contents save planning.
 * No network and no deploy workflow.
 */

export const GOSAKI_LINK_SITE_SLUG = "gosaki-piano";
export const GOSAKI_LINK_GITHUB_FILE_PATH =
  "tools/static-to-astro/config/sites/gosaki-piano-link.json";
export const GOSAKI_LINK_GITHUB_BRANCH = "main";
export const GOSAKI_LINK_GITHUB_REPO = "tym-sukesan/sariswing-astro";
export const GOSAKI_LINK_GOSAKI_PROJECT_REF = "kmjqppxjdnwwrtaeqjta";
export const GOSAKI_LINK_SARISWING_PROJECT_REF = "vsbvndwuajjhnzpohghh";
export const GOSAKI_LINK_RICH_TEXT_ID = "comp-jsgv72ui";

const ITEM_KEYS = ["id", "name", "url", "description", "target", "sortOrder", "published"];
const DOCUMENT_KEYS = ["siteSlug", "items"];
const READ_BODY_KEYS = ["siteSlug", "action"];
const SAVE_BODY_KEYS = ["siteSlug", "action", "expectedSha", "document"];
const ID_PATTERN = /^link-[a-z0-9]{2,40}$/;
const MAX_ITEMS = 50;

/**
 * @param {string | undefined} url
 * @returns {string | null}
 */
export function assertGosakiLinkSupabaseHost(url) {
  const value = String(url ?? "");
  if (!value) return "SUPABASE_URL is not configured";
  if (value.includes(GOSAKI_LINK_SARISWING_PROJECT_REF)) {
    return "Sariswing Supabase project blocked";
  }
  if (!value.includes(GOSAKI_LINK_GOSAKI_PROJECT_REF)) {
    return `Gosaki Supabase project ${GOSAKI_LINK_GOSAKI_PROJECT_REF} required`;
  }
  return null;
}

/**
 * @param {unknown} value
 * @param {readonly string[]} allowed
 * @returns {string | null}
 */
function exactKeys(value, allowed) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return "object required";
  }
  const keys = Object.keys(value).sort();
  const expected = [...allowed].sort();
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) {
    return `allowed keys: ${expected.join(", ")}`;
  }
  return null;
}

/**
 * @param {string} value
 */
function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * @param {unknown} raw
 * @returns {string | null}
 */
export function validateHttpsUrl(raw) {
  if (typeof raw !== "string") return "URLの形式が正しくありません";
  if (raw.length === 0 || raw.length > 2000) return "URLの長さが正しくありません";
  if (raw !== raw.trim()) return "URLの前後に空白があります";
  if (/[\u0000-\u001f\s<>"']/.test(raw)) return "URLに使えない文字があります";
  if (!raw.startsWith("https://")) return "URLは https:// から入力してください";
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return "URLを読み取れません";
  }
  if (parsed.protocol !== "https:") return "URLは https:// から入力してください";
  if (parsed.username || parsed.password) return "URLにパスワードを含められません";
  if (!parsed.hostname) return "URLのホストがありません";
  return null;
}

/**
 * @param {unknown} raw
 * @returns {{ ok: true, document: { siteSlug: string, items: Array<Record<string, unknown>> } } | { ok: false, error: string }}
 */
export function validateLinkDocument(raw) {
  const keyError = exactKeys(raw, DOCUMENT_KEYS);
  if (keyError) return { ok: false, error: `document ${keyError}` };
  const doc = /** @type {Record<string, unknown>} */ (raw);
  if (doc.siteSlug !== GOSAKI_LINK_SITE_SLUG) {
    return { ok: false, error: "siteSlug must be gosaki-piano" };
  }
  if (!Array.isArray(doc.items)) return { ok: false, error: "items must be an array" };
  if (doc.items.length > MAX_ITEMS) return { ok: false, error: "too many items" };
  /** @type {Set<string>} */
  const ids = new Set();
  /** @type {Array<Record<string, unknown>>} */
  const items = [];
  for (const item of doc.items) {
    const itemKeyError = exactKeys(item, ITEM_KEYS);
    if (itemKeyError) return { ok: false, error: `item ${itemKeyError}` };
    const row = /** @type {Record<string, unknown>} */ (item);
    if (typeof row.id !== "string" || !ID_PATTERN.test(row.id)) {
      return { ok: false, error: "invalid id" };
    }
    if (ids.has(row.id)) return { ok: false, error: `IDが重複しています` };
    ids.add(row.id);
    if (typeof row.name !== "string" || row.name.length > 200) {
      return { ok: false, error: "リンク名が正しくありません" };
    }
    if (!row.name.replace(/[\s\u200b\u200c\u200d\ufeff]/g, "")) {
      return { ok: false, error: "リンク名を入力してください" };
    }
    if (typeof row.description !== "string" || row.description.length > 2000) {
      return { ok: false, error: "invalid description" };
    }
    const urlError = validateHttpsUrl(row.url);
    if (urlError) return { ok: false, error: urlError };
    if (row.target !== "_blank" && row.target !== "_self") {
      return { ok: false, error: "invalid target" };
    }
    if (typeof row.sortOrder !== "number" || !Number.isInteger(row.sortOrder)) {
      return { ok: false, error: "invalid sortOrder" };
    }
    if (row.sortOrder < 0 || row.sortOrder > 100000) {
      return { ok: false, error: "invalid sortOrder" };
    }
    if (typeof row.published !== "boolean") {
      return { ok: false, error: "invalid published" };
    }
    items.push({
      id: row.id,
      name: row.name,
      url: row.url,
      description: row.description,
      target: row.target,
      sortOrder: row.sortOrder,
      published: row.published,
    });
  }
  return { siteSlug: GOSAKI_LINK_SITE_SLUG, items, ok: true, document: { siteSlug: GOSAKI_LINK_SITE_SLUG, items } };
}

/**
 * Document the editor may render.
 * Rejects invalid item IDs before they can be inserted into the page.
 * @param {unknown} raw
 */
export function acceptLinkEditorDocument(raw) {
  const checked = validateLinkDocument(raw);
  if (!checked.ok) return { ok: false, error: "invalid link document" };
  return { ok: true, document: checked.document };
}

/**
 * @param {string} text
 */
export function parseLinkDocumentText(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: "JSON parse failed" };
  }
  return validateLinkDocument(raw);
}

/**
 * @param {{ siteSlug: string, items: Array<Record<string, unknown>> }} document
 */
export function serializeLinkDocument(document) {
  const items = [...document.items].sort((a, b) => {
    const order = Number(a.sortOrder) - Number(b.sortOrder);
    if (order !== 0) return order;
    return String(a.id).localeCompare(String(b.id));
  });
  const payload = {
    siteSlug: GOSAKI_LINK_SITE_SLUG,
    items: items.map((item) => ({
      id: item.id,
      name: item.name,
      url: item.url,
      description: item.description,
      target: item.target,
      sortOrder: item.sortOrder,
      published: item.published,
    })),
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

/**
 * @param {{ siteSlug: string, items: Array<Record<string, unknown>> }} document
 */
export function renderPublishedLinkInnerHtml(document) {
  const published = [...document.items]
    .filter((item) => item.published === true)
    .sort((a, b) => Number(a.sortOrder) - Number(b.sortOrder) || String(a.id).localeCompare(String(b.id)));
  const blocks = published.map((item) => {
    const href = escapeHtml(String(item.url));
    const name = escapeHtml(String(item.name));
    const description = escapeHtml(String(item.description));
    const target = item.target === "_self" ? "_self" : "_blank";
    return [
      `<p class="font_8 wixui-rich-text__text" style="font-size:14px; line-height:1.5em;"><a href="${href}" target="${target}" rel="noreferrer noopener" class="wixui-rich-text__text">${name}</a></p>`,
      `<p class="font_8 wixui-rich-text__text" style="font-size:14px; line-height:1.5em;"><span class="wixui-rich-text__text">${description}</span></p>`,
      `<p class="font_8 wixui-rich-text__text" style="font-size:14px; line-height:1.5em;"><span class="wixui-rich-text__text">&#8203;</span></p>`,
    ].join("");
  });
  return `<!-- gosaki-link-cms -->${blocks.join("")}`;
}

/**
 * @param {string} html
 * @param {string} elementId
 * @param {string} innerHtml
 */
export function replaceElementInnerHtml(html, elementId, innerHtml) {
  const marker = `<div id="${elementId}"`;
  const start = html.indexOf(marker);
  if (start < 0) return { ok: false, reason: "marker-missing" };
  const openEnd = html.indexOf(">", start);
  if (openEnd < 0) return { ok: false, reason: "open-tag" };
  let depth = 1;
  let index = openEnd + 1;
  while (index < html.length && depth > 0) {
    const nextOpen = html.indexOf("<div", index);
    const nextClose = html.indexOf("</div>", index);
    if (nextClose < 0) return { ok: false, reason: "unclosed" };
    if (nextOpen !== -1 && nextOpen < nextClose) {
      depth += 1;
      index = nextOpen + 4;
      continue;
    }
    depth -= 1;
    if (depth === 0) {
      return {
        ok: true,
        html: `${html.slice(0, openEnd + 1)}${innerHtml}${html.slice(nextClose)}`,
      };
    }
    index = nextClose + 6;
  }
  return { ok: false, reason: "scan-failed" };
}

/**
 * @param {{ siteSlug: string, items: Array<{ id: string }> }} currentDoc
 * @param {{ siteSlug: string, items: Array<{ id: string }> }} nextDoc
 */
function removedIdError(currentDoc, nextDoc) {
  const nextIds = new Set(nextDoc.items.map((item) => item.id));
  for (const item of currentDoc.items) {
    if (!nextIds.has(item.id)) return `existing item removed: ${item.id}`;
  }
  return null;
}

/**
 * @param {unknown} body
 */
function validateSaveBody(body) {
  const keyError = exactKeys(body, SAVE_BODY_KEYS);
  if (keyError) return `body ${keyError}`;
  const record = /** @type {Record<string, unknown>} */ (body);
  if (record.siteSlug !== GOSAKI_LINK_SITE_SLUG) return "siteSlug must be gosaki-piano";
  if (record.action !== "save") return "action must be save";
  if (typeof record.expectedSha !== "string" || !record.expectedSha.trim()) {
    return "expectedSha required";
  }
  return null;
}

/**
 * @param {string} endpoint
 * @returns {string | null}
 */
export function assertGosakiLinkEndpoint(endpoint) {
  const value = String(endpoint ?? "").trim();
  if (!value) return "保存機能は未設定です";
  if (value.includes(GOSAKI_LINK_SARISWING_PROJECT_REF)) return "保存先が正しくありません";
  if (!value.includes(GOSAKI_LINK_GOSAKI_PROJECT_REF)) return "保存先が正しくありません";
  if (!value.includes("/functions/v1/gosaki-link-save")) return "保存先が正しくありません";
  return null;
}

/**
 * Read the GitHub file once. Does not write.
 * @param {{
 *   user: { id?: string } | null,
 *   body: unknown,
 *   github: { get: (input: { path: string, ref: string }) => Promise<any> },
 *   repo?: string,
 * }} input
 */
export async function readLinkDocument(input) {
  const user = input.user;
  if (!user || typeof user !== "object" || typeof user.id !== "string" || !user.id.trim()) {
    return { ok: false, httpStatus: 401, error: "Unauthorized", wrote: false, retry: false };
  }
  if (input.repo && input.repo !== GOSAKI_LINK_GITHUB_REPO) {
    return { ok: false, httpStatus: 403, error: "repo mismatch", wrote: false, retry: false };
  }
  const keyError = exactKeys(input.body, READ_BODY_KEYS);
  if (keyError) return { ok: false, httpStatus: 422, error: `body ${keyError}`, wrote: false, retry: false };
  const body = /** @type {{ siteSlug?: string, action?: string }} */ (input.body);
  if (body.siteSlug !== GOSAKI_LINK_SITE_SLUG) {
    return { ok: false, httpStatus: 422, error: "siteSlug must be gosaki-piano", wrote: false, retry: false };
  }
  if (body.action !== "read") {
    return { ok: false, httpStatus: 422, error: "action must be read", wrote: false, retry: false };
  }
  let current;
  try {
    current = await input.github.get({
      path: GOSAKI_LINK_GITHUB_FILE_PATH,
      ref: GOSAKI_LINK_GITHUB_BRANCH,
    });
  } catch {
    return {
      ok: false,
      httpStatus: 502,
      error: "GitHub read outcome unknown",
      indeterminate: true,
      wrote: false,
      retry: false,
    };
  }
  if (!current || current.ok !== true || !current.file?.sha) {
    return {
      ok: false,
      httpStatus: current?.indeterminate ? 502 : current?.httpStatus || 502,
      error: current?.error || "GitHub read failed",
      indeterminate: current?.indeterminate === true,
      wrote: false,
      retry: false,
    };
  }
  const parsed = parseLinkDocumentText(String(current.file.contentText ?? ""));
  if (!parsed.ok) {
    return { ok: false, httpStatus: 422, error: `current file invalid: ${parsed.error}`, wrote: false, retry: false };
  }
  return {
    ok: true,
    httpStatus: 200,
    sha: current.file.sha,
    document: parsed.document,
    wrote: false,
    retry: false,
  };
}

/**
 * @param {{
 *   user: { id?: string } | null,
 *   body: unknown,
 *   github: {
 *     get: (input: { path: string, ref: string }) => Promise<any>,
 *     update: (input: { path: string, branch: string, sha: string, contentText: string, message: string }) => Promise<any>,
 *   },
 *   repo?: string,
 * }} input
 */
export async function handleGosakiLinkRequest(input) {
  const action = input.body && typeof input.body === "object"
    ? /** @type {{ action?: unknown }} */ (input.body).action
    : undefined;
  if (action === "read") return readLinkDocument(input);
  if (action === "save") return executeLinkSave(input);
  return { ok: false, httpStatus: 422, error: "action must be read or save", wrote: false, retry: false };
}

/**
 * One POST to the Link Edge Function. Does not retry.
 * @param {{
 *   endpoint: string,
 *   token: string | null,
 *   anonKey?: string,
 *   body: unknown,
 *   fetchImpl: (url: string, init: RequestInit) => Promise<{ ok: boolean, status: number, json: () => Promise<any> }>,
 * }} input
 */
export async function postGosakiLinkEdge(input) {
  const endpointError = assertGosakiLinkEndpoint(input.endpoint);
  if (endpointError) {
    return { ok: false, httpStatus: 403, error: endpointError, wrote: false, retry: false };
  }
  if (!input.token) {
    return { ok: false, httpStatus: 401, error: "Unauthorized", wrote: false, retry: false };
  }
  let response;
  try {
    response = await input.fetchImpl(input.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${input.token}`,
        apikey: String(input.anonKey ?? ""),
      },
      body: JSON.stringify(input.body),
    });
  } catch {
    return {
      ok: false,
      httpStatus: 502,
      error: "通信に失敗しました",
      indeterminate: true,
      wrote: false,
      retry: false,
    };
  }
  let json;
  try {
    json = await response.json();
  } catch {
    return {
      ok: false,
      httpStatus: 502,
      error: "結果を確認できません",
      indeterminate: true,
      wrote: false,
      retry: false,
    };
  }
  return {
    ...json,
    httpStatus: response.status,
    retry: false,
  };
}

/**
 * Save planner. github.get / github.update are injected.
 * Update runs at most once, and only after validation and SHA match.
 * @param {{
 *   user: { id?: string } | null,
 *   body: unknown,
 *   github: {
 *     get: (input: { path: string, ref: string }) => Promise<any>,
 *     update: (input: { path: string, branch: string, sha: string, contentText: string, message: string }) => Promise<any>,
 *   },
 *   repo?: string,
 * }} input
 */
export async function executeLinkSave(input) {
  const user = input.user;
  if (!user || typeof user !== "object" || typeof user.id !== "string" || !user.id.trim()) {
    return { ok: false, httpStatus: 401, error: "Unauthorized", wrote: false, retry: false };
  }
  if (input.repo && input.repo !== GOSAKI_LINK_GITHUB_REPO) {
    return { ok: false, httpStatus: 403, error: "repo mismatch", wrote: false, retry: false };
  }
  const bodyError = validateSaveBody(input.body);
  if (bodyError) {
    return { ok: false, httpStatus: 422, error: bodyError, wrote: false, retry: false };
  }
  const body = /** @type {{ expectedSha: string, document: unknown }} */ (input.body);
  const next = validateLinkDocument(body.document);
  if (!next.ok) {
    return { ok: false, httpStatus: 422, error: next.error, wrote: false, retry: false };
  }

  let current;
  try {
    current = await input.github.get({
      path: GOSAKI_LINK_GITHUB_FILE_PATH,
      ref: GOSAKI_LINK_GITHUB_BRANCH,
    });
  } catch {
    return {
      ok: false,
      httpStatus: 502,
      error: "GitHub read outcome unknown",
      indeterminate: true,
      wrote: false,
      retry: false,
    };
  }
  if (!current || current.ok !== true || !current.file) {
    return {
      ok: false,
      httpStatus: current?.indeterminate ? 502 : current?.httpStatus || 502,
      error: current?.error || "GitHub read failed",
      indeterminate: current?.indeterminate === true,
      wrote: false,
      retry: false,
    };
  }
  if (current.file.sha !== body.expectedSha) {
    return {
      ok: false,
      httpStatus: 409,
      error: "SHA conflict",
      currentSha: current.file.sha,
      wrote: false,
      retry: false,
    };
  }
  const currentDoc = parseLinkDocumentText(String(current.file.contentText ?? ""));
  if (!currentDoc.ok) {
    return {
      ok: false,
      httpStatus: 422,
      error: `current file invalid: ${currentDoc.error}`,
      wrote: false,
      retry: false,
    };
  }
  const removed = removedIdError(currentDoc.document, next.document);
  if (removed) {
    return { ok: false, httpStatus: 422, error: removed, wrote: false, retry: false };
  }

  const nextText = serializeLinkDocument(next.document);
  const currentText = String(current.file.contentText ?? "").replace(/\r\n/g, "\n");
  if (nextText === currentText) {
    return {
      ok: true,
      httpStatus: 200,
      saveReadiness: "no_change",
      sha: current.file.sha,
      wrote: false,
      retry: false,
    };
  }

  let updated;
  try {
    updated = await input.github.update({
      path: GOSAKI_LINK_GITHUB_FILE_PATH,
      branch: GOSAKI_LINK_GITHUB_BRANCH,
      sha: current.file.sha,
      contentText: nextText,
      message: "Update Gosaki Piano link page",
    });
  } catch {
    return {
      ok: false,
      httpStatus: 502,
      error: "GitHub write outcome unknown",
      indeterminate: true,
      wrote: "unknown",
      retry: false,
    };
  }
  if (!updated || updated.ok !== true) {
    return {
      ok: false,
      httpStatus: updated?.conflict ? 409 : updated?.httpStatus || 502,
      error: updated?.error || "GitHub write failed",
      indeterminate: updated?.indeterminate === true,
      wrote: updated?.indeterminate ? "unknown" : false,
      retry: false,
    };
  }
  return {
    ok: true,
    httpStatus: 200,
    saveReadiness: "saved",
    sha: updated.result?.contentSha ?? "",
    commitSha: updated.result?.commitSha ?? "",
    contentText: nextText,
    wrote: true,
    retry: false,
  };
}

/**
 * Message for a read that belongs to the current login.
 * @param {{ httpStatus?: number, error?: string, indeterminate?: boolean } | null | undefined} result
 */
export function describeLinkLoadFailure(result) {
  const status = result?.httpStatus;
  if (status === 401) {
    return "ログインが必要です。最新データを取得できないため保存できません。";
  }
  if (status === 403) {
    return "最新データを取得する権限がありません。保存できません。";
  }
  if (result?.indeterminate === true || status === 502) {
    return "通信に失敗しました。最新データを取得できないため保存できません。";
  }
  const detail = typeof result?.error === "string" ? result.error.trim() : "";
  return detail
    ? `最新データを取得できません。保存できません。${detail}`
    : "最新データを取得できません。保存できません。";
}

/**
 * JSON for a script element. Escapes "<" so the HTML parser cannot close the script.
 * @param {unknown} value
 */
export function embedJsonForHtmlScript(value) {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

/**
 * Coalesces remote reads across login and logout.
 * A signed-out epoch cannot apply an older read or keep an older SHA.
 */
export function createLinkRemoteLoadGate() {
  let epoch = 0;
  let inFlightEpoch = /** @type {number | null} */ (null);
  let readyEpoch = -1;

  return {
    onSignedOut() {
      epoch += 1;
      inFlightEpoch = null;
      readyEpoch = -1;
      return { allowSave: false, clearSha: true };
    },
    requestLoad() {
      if (inFlightEpoch === epoch || readyEpoch === epoch) {
        return { start: false, epoch };
      }
      inFlightEpoch = epoch;
      return { start: true, epoch };
    },
    settleLoad(capturedEpoch, ok) {
      if (inFlightEpoch === capturedEpoch) inFlightEpoch = null;
      if (capturedEpoch !== epoch) {
        return { apply: false, current: false, allowSave: false };
      }
      if (ok !== true) {
        readyEpoch = -1;
        return { apply: false, current: true, allowSave: false };
      }
      readyEpoch = capturedEpoch;
      return { apply: true, current: true, allowSave: true };
    },
    allowSave() {
      return readyEpoch === epoch && inFlightEpoch === null;
    },
    pending() {
      return inFlightEpoch === epoch;
    },
  };
}
