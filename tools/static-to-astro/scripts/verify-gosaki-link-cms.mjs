/**
 * Gosaki Link CMS local checks.
 * Uses an in-memory GitHub mock. No network and no Supabase writes.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertGosakiLinkEndpoint,
  assertGosakiLinkSupabaseHost,
  executeLinkSave,
  handleGosakiLinkRequest,
  parseLinkDocumentText,
  postGosakiLinkEdge,
  embedJsonForHtmlScript,
  createLinkRemoteLoadGate,
  describeLinkLoadFailure,
  renderPublishedLinkInnerHtml,
  replaceElementInnerHtml,
  serializeLinkDocument,
  GOSAKI_LINK_GITHUB_FILE_PATH,
} from "./lib/gosaki-link-document.mjs";
import { applyGosakiLinkPage } from "./lib/gosaki-link-page.mjs";

const toolRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(toolRoot, "../..");
const fixturePath = path.join(toolRoot, "fixtures/gosaki-piano-ci/link.html");
const configPath = path.join(toolRoot, "config/sites/gosaki-piano-link.json");
let failed = 0;

function assert(name, condition) {
  if (!condition) {
    failed += 1;
    console.error(`FAIL ${name}`);
    return;
  }
  console.log(`ok ${name}`);
}

function decode(value) {
  return value
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");
}

function textOf(html) {
  return decode(html.replace(/<[^>]+>/g, ""));
}

function extractFixtureLinks(html) {
  const start = html.indexOf('<div id="comp-jsgv72ui"');
  const end = html.indexOf("<!--/$-->", start);
  const block = html.slice(start, end);
  const paragraphs = [...block.matchAll(/<p\b[^>]*>[\s\S]*?<\/p>/g)].map((match) => match[0]);
  const links = [];
  for (let index = 0; index < paragraphs.length; index += 1) {
    const paragraph = paragraphs[index];
    const anchor = paragraph.match(/<a\b[^>]*href="([^"]+)"[^>]*target="([^"]+)"[^>]*>[\s\S]*?<\/a>/);
    if (!anchor) continue;
    const description = paragraphs[index + 1] ? textOf(paragraphs[index + 1]) : "";
    links.push({
      name: textOf(anchor[0]),
      url: decode(anchor[1]),
      target: anchor[2],
      description,
    });
  }
  return links;
}

function mockGithub(initial) {
  const state = { ...initial, updateCalls: 0, getCalls: 0 };
  return {
    state,
    async get() {
      state.getCalls += 1;
      if (state.throwOnGet) throw new Error("network down");
      return {
        ok: true,
        file: {
          path: GOSAKI_LINK_GITHUB_FILE_PATH,
          sha: state.sha,
          contentText: state.text,
        },
      };
    },
    async update(input) {
      state.updateCalls += 1;
      state.lastUpdate = input;
      if (state.throwOnUpdate) throw new Error("network dropped");
      if (input.path !== GOSAKI_LINK_GITHUB_FILE_PATH) {
        return { ok: false, httpStatus: 403, error: "path mismatch" };
      }
      if (input.sha !== state.sha) {
        return { ok: false, httpStatus: 409, conflict: true, error: "SHA conflict" };
      }
      state.text = input.contentText;
      state.sha = `saved-${state.updateCalls}`;
      return { ok: true, result: { contentSha: state.sha, commitSha: `commit-${state.updateCalls}` } };
    },
  };
}

const fixtureHtml = fs.readFileSync(fixturePath, "utf8");
const fixtureLinks = extractFixtureLinks(fixtureHtml);
assert("fixture has 5 links", fixtureLinks.length === 5);

const parsed = parseLinkDocumentText(fs.readFileSync(configPath, "utf8"));
assert("seed json parses", parsed.ok === true);
const seedItems = parsed.document.items;
assert("seed count", seedItems.length === 5);
seedItems.forEach((item, index) => {
  assert(`seed ${index + 1} name`, item.name === fixtureLinks[index].name);
  assert(`seed ${index + 1} url`, item.url === fixtureLinks[index].url);
  assert(`seed ${index + 1} description`, item.description === fixtureLinks[index].description);
  assert(`seed ${index + 1} target`, item.target === fixtureLinks[index].target);
});
assert("first name keeps zero-width", seedItems[0].name.includes("\u200b"));
assert("third description keeps zero-width", seedItems[2].description.startsWith("\u200b"));
assert("blog opens in same tab", seedItems[3].target === "_self");

const rendered = replaceElementInnerHtml(
  fixtureHtml,
  "comp-jsgv72ui",
  renderPublishedLinkInnerHtml(parsed.document),
);
assert("render replaces rich text", rendered.ok === true);
const renderedLinks = extractFixtureLinks(rendered.html);
assert("rendered count", renderedLinks.length === 5);
renderedLinks.forEach((link, index) => {
  assert(`rendered ${index + 1} matches fixture`, JSON.stringify(link) === JSON.stringify(fixtureLinks[index]));
});
assert("rendered escapes angle brackets", rendered.html.includes("&lt;suzuri&gt;"));
assert("rendered has external rel", rendered.html.includes('rel="noreferrer noopener"'));
assert("heading remains", rendered.html.includes(">Link</span>"));

const hidden = {
  ...parsed.document,
  items: parsed.document.items.map((item, index) =>
    index === 1 ? { ...item, published: false } : item,
  ),
};
const hiddenLinks = extractFixtureLinks(
  replaceElementInnerHtml(fixtureHtml, "comp-jsgv72ui", renderPublishedLinkInnerHtml(hidden)).html,
);
assert("unpublished item is omitted", hiddenLinks.length === 4);
assert("unpublished item is not deleted from data", hidden.items.length === 5);

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "gosaki-link-"));
const missingPage = path.join(temp, "missing");
fs.mkdirSync(path.join(missingPage, "src/pages/link"), { recursive: true });
fs.writeFileSync(path.join(missingPage, "src/pages/link/index.astro"), fixtureHtml);
const missingRoot = path.join(temp, "no-json");
fs.mkdirSync(missingRoot, { recursive: true });
const missingResult = applyGosakiLinkPage(missingPage, missingRoot);
assert("missing json keeps fixture", missingResult.keptFixture === true);
assert(
  "missing json does not rewrite html",
  fs.readFileSync(path.join(missingPage, "src/pages/link/index.astro"), "utf8") === fixtureHtml,
);

const badRoot = path.join(temp, "bad-json");
fs.mkdirSync(path.join(badRoot, "config/sites"), { recursive: true });
fs.writeFileSync(path.join(badRoot, "config/sites/gosaki-piano-link.json"), "{");
let threw = false;
try {
  applyGosakiLinkPage(missingPage, badRoot);
} catch (error) {
  threw = String(error.message).includes("invalid");
}
assert("corrupt json fails the build", threw === true);

const currentText = serializeLinkDocument(parsed.document);
const github = mockGithub({ sha: "sha-1", text: currentText });
const user = { id: "admin-1" };
const bodyFor = (document, expectedSha = "sha-1") => ({
  siteSlug: "gosaki-piano",
  action: "save",
  expectedSha,
  document,
});

const unauthenticated = await executeLinkSave({
  user: null,
  body: bodyFor(parsed.document),
  repo: "tym-sukesan/sariswing-astro",
  github,
});
assert("unauthenticated is 401", unauthenticated.httpStatus === 401 && github.state.updateCalls === 0);

const duplicate = structuredClone(parsed.document);
duplicate.items[1].id = duplicate.items[0].id;
const duplicateResult = await executeLinkSave({
  user,
  body: bodyFor(duplicate),
  repo: "tym-sukesan/sariswing-astro",
  github,
});
assert("duplicate id is rejected", duplicateResult.httpStatus === 422 && github.state.updateCalls === 0);

const badUrl = structuredClone(parsed.document);
badUrl.items[0].url = "javascript:alert(1)";
const badUrlResult = await executeLinkSave({
  user,
  body: bodyFor(badUrl),
  repo: "tym-sukesan/sariswing-astro",
  github,
});
assert("dangerous url is rejected", badUrlResult.httpStatus === 422 && github.state.updateCalls === 0);

const removed = structuredClone(parsed.document);
removed.items = removed.items.filter((item) => item.published);
removed.items[0].published = false;
const removedResult = await executeLinkSave({
  user,
  body: bodyFor({ ...removed, items: removed.items.slice(1) }),
  repo: "tym-sukesan/sariswing-astro",
  github,
});
assert("removing an item is rejected", removedResult.httpStatus === 422 && github.state.updateCalls === 0);

const conflict = await executeLinkSave({
  user,
  body: bodyFor(parsed.document, "stale-sha"),
  repo: "tym-sukesan/sariswing-astro",
  github,
});
assert("sha conflict is 409", conflict.httpStatus === 409 && conflict.retry === false);
assert("conflict does not write", github.state.updateCalls === 0);

const edited = structuredClone(parsed.document);
edited.items[0].description = `${edited.items[0].description}追記`;
edited.items[4].published = false;
const saved = await executeLinkSave({
  user,
  body: bodyFor(edited),
  repo: "tym-sukesan/sariswing-astro",
  github,
});
assert("save writes once", saved.ok === true && github.state.updateCalls === 1);
const savedDoc = parseLinkDocumentText(github.state.text);
assert("unpublished item remains", savedDoc.document.items.some((item) => item.id === "link-05" && item.published === false));
assert("edit is stored", savedDoc.document.items[0].description.endsWith("追記"));
assert("save path is the link json", github.state.lastUpdate.path === GOSAKI_LINK_GITHUB_FILE_PATH);
assert("save message does not deploy", !String(github.state.lastUpdate.message).includes("workflow"));

github.state.throwOnUpdate = true;
edited.items[0].description = `${edited.items[0].description}もう一回`;
const unknown = await executeLinkSave({
  user,
  body: bodyFor(edited, github.state.sha),
  repo: "tym-sukesan/sariswing-astro",
  github,
});
assert("unknown write is not retried", unknown.indeterminate === true && unknown.retry === false);
assert("unknown write called update once more", github.state.updateCalls === 2);

assert("sariswing project is blocked", assertGosakiLinkSupabaseHost("https://vsbvndwuajjhnzpohghh.supabase.co") !== null);
assert("gosaki project is allowed", assertGosakiLinkSupabaseHost("https://kmjqppxjdnwwrtaeqjta.supabase.co") === null);

const edge = fs.readFileSync(path.join(repoRoot, "supabase/functions/gosaki-link-save/index.ts"), "utf8");
const sharedSource = fs.readFileSync(path.join(repoRoot, "supabase/functions/_shared/gosaki-link-document.mjs"), "utf8");
const editorSource = fs.readFileSync(
  path.join(toolRoot, "templates/site-extensions/gosaki-piano/gosaki-staging-link-operational-edit.ts"),
  "utf8",
);
const panelSource = fs.readFileSync(
  path.join(toolRoot, "templates/admin-cms/gosaki/components/AdminGosakiStagingLinkContentPanel.astro"),
  "utf8",
);
assert("edge loads the shared module", edge.includes("../_shared/gosaki-link-document.mjs"));
assert("edge does not import the tool script", !edge.includes("tools/static-to-astro"));
assert("edge does not dispatch workflow", !edge.includes("workflow_dispatch"));
assert("save module does not dispatch workflow", !sharedSource.includes("workflow_dispatch"));
assert("panel is not hard-wired to mock", !panelSource.includes('data-gosaki-link-save-mode="mock"'));
assert("editor calls the edge helper", editorSource.includes("postGosakiLinkEdge"));
assert(
  "link hook is gosaki adapter only",
  fs.readFileSync(path.join(toolRoot, "scripts/lib/gosaki-site-generator-hooks-adapter.mjs"), "utf8").includes("applyGosakiLinkPage") &&
    !fs.readFileSync(path.join(toolRoot, "scripts/lib/site-generator-hooks.mjs"), "utf8").includes("applyGosakiLinkPage"),
);

const live = mockGithub({ sha: "sha-live", text: currentText });
live.state.user = user;
const endpoint = "https://kmjqppxjdnwwrtaeqjta.supabase.co/functions/v1/gosaki-link-save";
const seen = [];
async function edgeFetch(_url, init) {
  const headers = init.headers;
  seen.push({
    authorization: headers.Authorization,
    apikey: headers.apikey,
    body: JSON.parse(init.body),
  });
  if (live.state.throwOnGet) throw new Error("network down");
  const result = await handleGosakiLinkRequest({
    user: live.state.user,
    body: JSON.parse(init.body),
    repo: "tym-sukesan/sariswing-astro",
    github: live,
  });
  const status = result.httpStatus;
  const { httpStatus: _status, contentText: _text, ...payload } = result;
  return { ok: status >= 200 && status < 300, status, json: async () => payload };
}

const read = await postGosakiLinkEdge({
  endpoint,
  token: "admin-access-token",
  anonKey: "anon",
  body: { siteSlug: "gosaki-piano", action: "read" },
  fetchImpl: edgeFetch,
});
assert("admin read returns the latest json", read.ok === true && read.document.items.length === 5 && read.sha === "sha-live");
assert("read sends the admin bearer token", seen[0].authorization === "Bearer admin-access-token" && seen[0].apikey === "anon");
assert("read does not write", live.state.updateCalls === 0);

const anonymous = await postGosakiLinkEdge({
  endpoint,
  token: "",
  anonKey: "anon",
  body: { siteSlug: "gosaki-piano", action: "read" },
  fetchImpl: edgeFetch,
});
assert("missing token is 401", anonymous.httpStatus === 401 && anonymous.ok !== true);

live.state.user = null;
const rejected = await postGosakiLinkEdge({
  endpoint,
  token: "admin-access-token",
  anonKey: "anon",
  body: { siteSlug: "gosaki-piano", action: "read" },
  fetchImpl: edgeFetch,
});
assert("unauthenticated edge user is 401", rejected.httpStatus === 401 && live.state.updateCalls === 0);
live.state.user = user;

const next = structuredClone(read.document);
next.items[0].name = `${next.items[0].name}更新`;
const firstSave = await postGosakiLinkEdge({
  endpoint,
  token: "admin-access-token",
  anonKey: "anon",
  body: { siteSlug: "gosaki-piano", action: "save", expectedSha: read.sha, document: next },
  fetchImpl: edgeFetch,
});
assert("cms save request succeeds", firstSave.ok === true && firstSave.saveReadiness === "saved");
const afterFirst = await postGosakiLinkEdge({
  endpoint,
  token: "admin-access-token",
  anonKey: "anon",
  body: { siteSlug: "gosaki-piano", action: "read" },
  fetchImpl: edgeFetch,
});
assert("sha refreshes after save", afterFirst.ok === true && afterFirst.sha !== "sha-live" && afterFirst.document.items[0].name.endsWith("更新"));

const second = structuredClone(afterFirst.document);
second.items[1].description = `${second.items[1].description}二回目`;
const secondSave = await postGosakiLinkEdge({
  endpoint,
  token: "admin-access-token",
  anonKey: "anon",
  body: { siteSlug: "gosaki-piano", action: "save", expectedSha: afterFirst.sha, document: second },
  fetchImpl: edgeFetch,
});
const afterSecond = await postGosakiLinkEdge({
  endpoint,
  token: "admin-access-token",
  anonKey: "anon",
  body: { siteSlug: "gosaki-piano", action: "read" },
  fetchImpl: edgeFetch,
});
assert("second edit saves", secondSave.ok === true && afterSecond.document.items[1].description.endsWith("二回目"));
assert("reload reads the saved json", afterSecond.sha === secondSave.sha && afterSecond.document.items[0].name.endsWith("更新"));

const beforeConflict = live.state.text;
const conflictCalls = live.state.updateCalls;
const conflictSave = await postGosakiLinkEdge({
  endpoint,
  token: "admin-access-token",
  anonKey: "anon",
  body: { siteSlug: "gosaki-piano", action: "save", expectedSha: "sha-live", document: afterSecond.document },
  fetchImpl: edgeFetch,
});
assert("conflict does not overwrite", conflictSave.httpStatus === 409 && live.state.updateCalls === conflictCalls && live.state.text === beforeConflict);

live.state.throwOnGet = true;
const failedRead = await postGosakiLinkEdge({
  endpoint,
  token: "admin-access-token",
  anonKey: "anon",
  body: { siteSlug: "gosaki-piano", action: "read" },
  fetchImpl: edgeFetch,
});
assert("network failure is not success", failedRead.ok !== true && failedRead.indeterminate === true && failedRead.retry === false);
live.state.throwOnGet = false;

const blocked = await postGosakiLinkEdge({
  endpoint: "https://vsbvndwuajjhnzpohghh.supabase.co/functions/v1/gosaki-link-save",
  token: "admin-access-token",
  body: { siteSlug: "gosaki-piano", action: "read" },
  fetchImpl: edgeFetch,
});
assert("wrong project is not a successful save", blocked.ok !== true && blocked.httpStatus === 403);

const missing = await postGosakiLinkEdge({
  endpoint: "",
  token: "admin-access-token",
  body: { siteSlug: "gosaki-piano", action: "save" },
  fetchImpl: edgeFetch,
});
assert("unconfigured save is not success", missing.ok !== true && missing.error.includes("未設定"));

assert("panel escapes script-breaking json", panelSource.includes('.replaceAll("<", "\\\\u003c")'));
assert("editor listens for auth changes", editorSource.includes('addEventListener("gosaki-admin-auth-changed"'));
assert("editor uses the load gate", editorSource.includes("createLinkRemoteLoadGate"));
assert("auth page is unchanged by this listener", !editorSource.includes("setAuthUiSignedIn"));

const samples = [
  { name: "通常の日本語", description: "紹介文です。" },
  { name: "ごさきりかこTrio グッズ購入サイト<suzuri>", description: "Saki Goto Online Shop<BASE>" },
  { name: "</script><script>alert(1)</script>", description: "</SCRIPT>と</script >" },
  { name: "<img src=x onerror=alert(1)>", description: "<a href=\"javascript:alert(1)\">link</a>" },
  { name: "引用\"と'と\\と\u200bゼロ幅", description: "行\n\u2028\u2029終わり & <BASE>" },
];
for (const sample of samples) {
  const embedded = embedJsonForHtmlScript({
    siteSlug: "gosaki-piano",
    items: [{ ...sample, id: "link-01", url: "https://example.com", target: "_blank", sortOrder: 10, published: true }],
  });
  const html = `<script type="application/json">${embedded}</script><p>after</p>`;
  const closers = html.match(/<\/script/gi) || [];
  assert(`${sample.name} does not break the script`, closers.length === 1 && html.includes("<p>after</p>"));
  const data = html.slice(html.indexOf(">") + 1, html.toLowerCase().indexOf("</script"));
  const parsedSample = JSON.parse(data);
  assert(`${sample.name} round-trips`, parsedSample.items[0].name === sample.name && parsedSample.items[0].description === sample.description);
}
assert("angle brackets remain visible", JSON.parse(embedJsonForHtmlScript({ name: "<BASE>" })).name === "<BASE>");
assert("suzuri brackets remain visible", JSON.parse(embedJsonForHtmlScript({ name: "<suzuri>" })).name === "<suzuri>");

const gate = createLinkRemoteLoadGate();
const firstLoad = gate.requestLoad();
const duplicateLoad = gate.requestLoad();
assert("signed-in read starts once", firstLoad.start === true && duplicateLoad.start === false);
assert("successful read allows save", gate.settleLoad(firstLoad.epoch, true).apply === true && gate.allowSave() === true);
assert("duplicate auth does not read again", gate.requestLoad().start === false);
gate.onSignedOut();
assert("logout disables save", gate.allowSave() === false);
const staleApply = gate.settleLoad(firstLoad.epoch, true);
assert("stale read is not applied", staleApply.current === false && staleApply.apply === false && gate.allowSave() === false);
const relogin = gate.requestLoad();
assert("relogin reads again", relogin.start === true && relogin.epoch !== firstLoad.epoch);
const duringRelogin = gate.requestLoad();
assert("relogin read is not duplicated", duringRelogin.start === false);
assert("relogin read allows save", gate.settleLoad(relogin.epoch, true).allowSave === true && gate.allowSave() === true);

const failedGate = createLinkRemoteLoadGate();
const failedTicket = failedGate.requestLoad();
const failedSettle = failedGate.settleLoad(failedTicket.epoch, false);
assert(
  "current read failure is reported",
  failedSettle.current === true && failedSettle.apply === false && failedSettle.allowSave === false && failedGate.allowSave() === false,
);
const retryTicket = failedGate.requestLoad();
assert("current read failure can be retried", retryTicket.start === true);
failedGate.onSignedOut();
const lateFailure = failedGate.settleLoad(retryTicket.epoch, false);
assert(
  "logout ignores a late failed read",
  lateFailure.current === false && lateFailure.apply === false && failedGate.allowSave() === false,
);
const reloginAfterFailure = failedGate.requestLoad();
assert("relogin after a failed read starts again", reloginAfterFailure.start === true && reloginAfterFailure.epoch !== retryTicket.epoch);

assert("401 load failure", describeLinkLoadFailure({ httpStatus: 401 }) === "ログインが必要です。最新データを取得できないため保存できません。");
assert("403 load failure", describeLinkLoadFailure({ httpStatus: 403 }) === "最新データを取得する権限がありません。保存できません。");
assert("network load failure", describeLinkLoadFailure({ httpStatus: 502, indeterminate: true }) === "通信に失敗しました。最新データを取得できないため保存できません。");
assert("other load failure", describeLinkLoadFailure({ httpStatus: 422, error: "current file invalid" }).includes("current file invalid"));
assert("editor shows the current read failure", editorSource.includes("if (!settled.current) return false;") && editorSource.includes("describeLinkLoadFailure(result)"));
assert("editor does not hide the current read failure", !editorSource.includes("if (!settled.apply) return false"));

if (failed > 0) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log("gosaki link cms checks passed");
