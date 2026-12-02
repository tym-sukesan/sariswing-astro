/**
 * Replace the Gosaki Link page rich text from gosaki-piano-link.json.
 * Missing JSON keeps the fixture HTML. Invalid JSON fails the build.
 */

import fs from "node:fs";
import path from "node:path";
import {
  GOSAKI_LINK_RICH_TEXT_ID,
  parseLinkDocumentText,
  renderPublishedLinkInnerHtml,
  replaceElementInnerHtml,
  serializeLinkDocument,
} from "./gosaki-link-document.mjs";

export const GOSAKI_LINK_CONFIG_REL = "config/sites/gosaki-piano-link.json";
export const GOSAKI_LINK_PAGE_CANDIDATES = ["src/pages/link/index.astro", "src/pages/link.astro"];
export const GOSAKI_LINK_DATA_REL = "src/data/gosaki-link.json";

/**
 * @param {string} outDir
 * @param {string} toolRoot
 */
export function applyGosakiLinkPage(outDir, toolRoot) {
  const pageRel = GOSAKI_LINK_PAGE_CANDIDATES.find((rel) =>
    fs.existsSync(path.join(outDir, rel)),
  );
  if (!pageRel) {
    throw new Error("Gosaki link page was not generated");
  }
  const pagePath = path.join(outDir, pageRel);
  const configPath = path.join(toolRoot, GOSAKI_LINK_CONFIG_REL);
  if (!fs.existsSync(configPath)) {
    return {
      applied: false,
      reason: "json-missing",
      keptFixture: true,
      pagePath: pageRel,
    };
  }

  const parsed = parseLinkDocumentText(fs.readFileSync(configPath, "utf8"));
  if (!parsed.ok) {
    throw new Error(`Gosaki link JSON is invalid: ${parsed.error}`);
  }

  const html = fs.readFileSync(pagePath, "utf8");
  const replaced = replaceElementInnerHtml(
    html,
    GOSAKI_LINK_RICH_TEXT_ID,
    renderPublishedLinkInnerHtml(parsed.document),
  );
  if (!replaced.ok) {
    throw new Error(`Gosaki link HTML marker missing: ${replaced.reason}`);
  }
  fs.writeFileSync(pagePath, replaced.html);

  const dataDest = path.join(outDir, GOSAKI_LINK_DATA_REL);
  fs.mkdirSync(path.dirname(dataDest), { recursive: true });
  fs.writeFileSync(dataDest, serializeLinkDocument(parsed.document), "utf8");

  const publishedCount = parsed.document.items.filter((item) => item.published === true).length;
  return {
    applied: true,
    reason: null,
    keptFixture: false,
    pagePath: pageRel,
    dataPath: GOSAKI_LINK_DATA_REL,
    publishedCount,
    itemCount: parsed.document.items.length,
  };
}
