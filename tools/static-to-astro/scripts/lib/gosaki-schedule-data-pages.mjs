/**
 * G-9d — Gosaki data-driven schedule hub + month pages (Supabase or static JSON).
 */

import fs from "node:fs";
import path from "node:path";
import { applyBaseUrlToSeo } from "./base-url.mjs";
import { seoToLayoutProps } from "./seo-extract.mjs";
import { layoutImportFromPagePath } from "./static-site-analyzer.mjs";
import { escapeAstroPropString } from "./path-transform.mjs";
import { SCHEDULE_INDEX_ROUTE } from "./schedule-pages.mjs";

const LAYOUT_PROP_KEYS = [
  "title",
  "description",
  "canonical",
  "ogTitle",
  "ogDescription",
  "ogImage",
  "ogType",
  "ogUrl",
  "twitterCard",
  "favicon",
  "appleTouchIcon",
  "lang",
  "robots",
];

function escapeHtmlText(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatBaseLayoutOpen(props) {
  const lines = LAYOUT_PROP_KEYS.filter((key) => props[key] !== undefined && props[key] !== "")
    .map((key) => `  ${key}="${escapeAstroPropString(props[key])}"`);
  if (!lines.length) return "<BaseLayout>";
  return `<BaseLayout\n${lines.join("\n")}\n>`;
}

/** Accept only absolute http(s) URLs with a host. */
export function isSafeGosakiScheduleHttpUrl(value) {
  const raw = String(value || "").trim();
  if (!/^https?:\/\//i.test(raw)) return false;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    if (!parsed.hostname) return false;
    return true;
  } catch {
    return false;
  }
}

function countScheduleUrlChar(text, ch) {
  let count = 0;
  for (const current of text) {
    if (current === ch) count += 1;
  }
  return count;
}

/** Drop trailing punctuation that is not part of the URL itself. */
export function trimGosakiScheduleUrlCandidate(value) {
  let url = String(value || "");
  const trailing = ".,;:!?。、，．！？:;";
  while (url.length) {
    const last = url[url.length - 1];
    if (trailing.includes(last) || last === '"' || last === "'" || last === "”" || last === "’") {
      url = url.slice(0, -1);
      continue;
    }
    if (last === ")" && countScheduleUrlChar(url, "(") < countScheduleUrlChar(url, ")")) {
      url = url.slice(0, -1);
      continue;
    }
    if (last === "]" && countScheduleUrlChar(url, "[") < countScheduleUrlChar(url, "]")) {
      url = url.slice(0, -1);
      continue;
    }
    if (last === "}" && countScheduleUrlChar(url, "{") < countScheduleUrlChar(url, "}")) {
      url = url.slice(0, -1);
      continue;
    }
    if (last === "）" && countScheduleUrlChar(url, "（") < countScheduleUrlChar(url, "）")) {
      url = url.slice(0, -1);
      continue;
    }
    if (last === "」" || last === "』" || last === "】" || last === "〕" || last === "〉" || last === "》") {
      url = url.slice(0, -1);
      continue;
    }
    break;
  }
  return url;
}

/**
 * Split a description line into plain text and safe http(s) link parts.
 * URL candidates may include Unicode letters used in IRIs. Matching stops at
 * whitespace, quotes, angle brackets, Japanese sentence punctuation, and
 * wrapping Japanese brackets. Trailing ASCII/Japanese punctuation is trimmed
 * afterwards, then the candidate must parse as http(s) with a hostname.
 * Limitation: Japanese text glued to a URL with no delimiter is treated as
 * part of the URL, because it cannot be distinguished from a Japanese path.
 */
export function splitGosakiScheduleDescriptionLinks(line) {
  const text = String(line ?? "");
  const pattern = /https?:\/\/[^\s<>"'。、，．！？「」『』【】〔〕〈〉《》（）]+/giu;
  const parts = [];
  let cursor = 0;
  let match = pattern.exec(text);
  while (match) {
    const raw = match[0];
    const start = match.index;
    if (start > cursor) parts.push({ kind: "text", text: text.slice(cursor, start) });
    const trimmed = trimGosakiScheduleUrlCandidate(raw);
    if (trimmed && isSafeGosakiScheduleHttpUrl(trimmed)) {
      parts.push({ kind: "link", href: trimmed, text: trimmed });
      cursor = start + trimmed.length;
      pattern.lastIndex = cursor;
    } else {
      parts.push({ kind: "text", text: raw });
      cursor = start + raw.length;
    }
    match = pattern.exec(text);
  }
  if (cursor < text.length) parts.push({ kind: "text", text: text.slice(cursor) });
  if (!parts.length) parts.push({ kind: "text", text });
  return parts;
}

function embedAstroHelper(fn) {
  return fn.toString().replace(/^export /, "");
}

export const GOSAKI_SCHEDULE_LIST_ASTRO = `---
const { events = [] } = Astro.props;

${embedAstroHelper(isSafeGosakiScheduleHttpUrl)}

${embedAstroHelper(countScheduleUrlChar)}

${embedAstroHelper(trimGosakiScheduleUrlCandidate)}

${embedAstroHelper(splitGosakiScheduleDescriptionLinks)}

/** Whole-line Leader Live marker, with optional decorative wrappers. */
function isGosakiLeaderLiveMarker(value) {
  const raw = String(value || "").trim();
  if (!raw) return false;
  const stripped = raw
    .replace(/^[\\s✳︎＊*★☆✦✧●○・]+/, "")
    .replace(/[\\s✳︎＊*★☆✦✧●○・]+$/, "");
  return /^leader\\s*live$/i.test(stripped);
}

/** Same rule as gosakiScheduleEventAnchorId. Date is never the id. */
function gosakiScheduleEventAnchorId(row) {
  const legacy = String(row?.legacy_id || row?.legacyId || "").trim();
  if (/^[A-Za-z][A-Za-z0-9_-]*$/.test(legacy)) return legacy;
  const id = String(row?.id || "").trim();
  if (/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id)) return \`event-\${id}\`;
  return null;
}

/** Month-card flyer: empty or non-http(s) → no image. */
function safeScheduleImageUrl(url) {
  const raw = String(url || "").trim();
  if (!raw) return null;
  if (!/^https?:\\/\\//i.test(raw)) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  } catch {
    return null;
  }
  return raw;
}
---

<div class="gosaki-schedule-month-repeater">
  {
    events.map((ev) => {
      const descLines = (ev.description || "")
        .split("\\n")
        .map((line) => line.trim())
        .filter(Boolean);
      const timeLine =
        ev.open_time && ev.start_time
          ? \`開場 \${ev.open_time} / 開演 \${ev.start_time}\`
          : ev.open_time
            ? \`開場 \${ev.open_time}\`
            : ev.start_time
              ? \`開演 \${ev.start_time}\`
              : null;
      const skipDesc = new Set();
      if (timeLine) skipDesc.add(\`時間：\${timeLine}\`);
      const imageUrl = safeScheduleImageUrl(ev.image_url);
      const anchor = gosakiScheduleEventAnchorId(ev);
      const titleIsLeaderLive = isGosakiLeaderLiveMarker(ev.title);
      const leaderLiveLine = descLines.find((line) => isGosakiLeaderLiveMarker(line)) || "";
      return (
        <article class="gosaki-schedule-event-card" id={anchor || undefined}>
          <div class="gosaki-schedule-event-copy">
          <h1 class="gosaki-schedule-event-date font_0">
            {ev.date_display || ev.date}
          </h1>
          <div class="gosaki-schedule-event-body wixui-rich-text">
            {ev.title && (
              <p class={titleIsLeaderLive ? "gosaki-schedule-leader-live" : undefined}>{ev.title}</p>
            )}
            {!titleIsLeaderLive && leaderLiveLine && (
              <p class="gosaki-schedule-leader-live">{leaderLiveLine}</p>
            )}
            {ev.venue && <p>会場：{ev.venue}</p>}
            {timeLine && <p>時間：{timeLine}</p>}
            {ev.price && <p>料金：{ev.price}</p>}
            {descLines.map((line) => {
              if (skipDesc.has(line)) return null;
              if (isGosakiLeaderLiveMarker(line)) return null;
              const parts = splitGosakiScheduleDescriptionLinks(line);
              return (
                <p>
                  {parts.map((part) =>
                    part.kind === "link" ? (
                      <a href={part.href} target="_blank" rel="noopener noreferrer">{part.text}</a>
                    ) : (
                      part.text
                    )
                  )}
                </p>
              );
            })}
          </div>
          </div>
          {imageUrl ? (
            <p class="gosaki-schedule-event-image">
              <img src={imageUrl} alt="" loading="lazy" decoding="async" />
            </p>
          ) : null}
        </article>
      );
    })
  }
</div>
`;

/**
 * @param {Array<{ label: string, route: string, count?: number }>} months
 * @param {string | null} baseUrl
 * @param {string} deployBase
 * @param {'supabase' | 'static-fallback'} scheduleDataSource
 */
export function generateGosakiScheduleIndexFromData(
  months,
  baseUrl,
  deployBase,
  scheduleDataSource,
) {
  const layoutImport = layoutImportFromPagePath("schedule/index.astro");
  const route = SCHEDULE_INDEX_ROUTE;
  const seo = applyBaseUrlToSeo(
    {
      title: "Schedule | saki-goto",
      description: "",
      canonical: "",
      ogTitle: "Schedule | saki-goto",
      ogDescription: "",
      ogImage: "",
      ogType: "website",
      ogUrl: "",
      twitterCard: "summary_large_image",
      favicon: "",
      appleTouchIcon: "",
      lang: "ja",
    },
    route,
    baseUrl,
    deployBase,
  );
  const layoutOpen = formatBaseLayoutOpen(seoToLayoutProps(seo));

  const listItems = months
    .map((m) => {
      const monthKey = String(m.month || "").trim() || String(m.label || "").replace(".", "-");
      return `      <a href={withBase('${escapeHtmlText(m.route)}')} class="gosaki-schedule-month-link" data-month="${escapeHtmlText(monthKey)}">${escapeHtmlText(m.label)}</a>`;
    })
    .join("\n");

  const content = `  <section class="gosaki-schedule-hub">
    <h1 class="gosaki-schedule-hub__title">Schedule</h1>
    <div class="gosaki-schedule-months" data-gosaki-schedule-current>
      <!-- CMS_TARGET: SCHEDULE_INDEX scheduleDataSource=${scheduleDataSource} -->
${listItems}
    </div>
    <details class="gosaki-schedule-past" data-gosaki-schedule-past-details hidden>
      <summary class="gosaki-schedule-past__summary">過去のスケジュール</summary>
      <div class="gosaki-schedule-months gosaki-schedule-months--past" data-gosaki-schedule-past></div>
    </details>
  </section>
  <script is:inline>
    (function () {
      function jstYearMonth(date) {
        var parts = new Intl.DateTimeFormat("en-CA", {
          timeZone: "Asia/Tokyo",
          year: "numeric",
          month: "2-digit",
        }).formatToParts(date || new Date());
        var year = "";
        var month = "";
        for (var i = 0; i < parts.length; i++) {
          if (parts[i].type === "year") year = parts[i].value;
          if (parts[i].type === "month") month = parts[i].value;
        }
        return year && month ? year + "-" + month : "";
      }
      function classifyGosakiScheduleMonths() {
        var current = jstYearMonth(new Date());
        var currentWrap = document.querySelector("[data-gosaki-schedule-current]");
        var pastWrap = document.querySelector("[data-gosaki-schedule-past]");
        var details = document.querySelector("[data-gosaki-schedule-past-details]");
        if (!current || !currentWrap || !pastWrap || !details) return;
        var links = Array.prototype.slice.call(
          document.querySelectorAll("a.gosaki-schedule-month-link[data-month]")
        );
        for (var i = 0; i < links.length; i++) {
          var link = links[i];
          var month = link.getAttribute("data-month") || "";
          if (month && month < current) pastWrap.appendChild(link);
          else currentWrap.appendChild(link);
        }
        var hasPast = pastWrap.children.length > 0;
        details.hidden = !hasPast;
        if (!hasPast) details.removeAttribute("open");
      }
      classifyGosakiScheduleMonths();
      window.addEventListener("pageshow", classifyGosakiScheduleMonths);
    })();
  </script>`;

  return `---
import BaseLayout from "${layoutImport}";
import { withBase } from "../../lib/with-base.ts";
---

${layoutOpen}
${content}
</BaseLayout>
`;
}

/**
 * @param {{ month: string, label: string, route: string, heading?: string }} monthMeta
 * @param {'supabase' | 'static-fallback'} scheduleDataSource
 * @param {string | null} baseUrl
 * @param {string} deployBase
 */
export function generateGosakiScheduleMonthPageFromData(
  monthMeta,
  scheduleDataSource,
  baseUrl,
  deployBase,
) {
  const pagePath = `schedule/${monthMeta.month}/index.astro`;
  const layoutImport = layoutImportFromPagePath(pagePath);
  const dirDepth = pagePath.split("/").length - 1;
  const relUp = `${"../".repeat(dirDepth + 1)}`;
  const dataImport = `${relUp}data/gosaki-schedules.json`;
  const componentImport = `${relUp}components/GosakiScheduleList.astro`;

  const seo = applyBaseUrlToSeo(
    {
      title: `Schedule ${monthMeta.label} | saki-goto`,
      description: "",
      canonical: "",
      ogTitle: `Schedule ${monthMeta.label} | saki-goto`,
      ogDescription: "",
      ogImage: "",
      ogType: "website",
      ogUrl: "",
      twitterCard: "summary_large_image",
      favicon: "",
      appleTouchIcon: "",
      lang: "ja",
    },
    monthMeta.route,
    baseUrl,
    deployBase,
  );
  const layoutOpen = formatBaseLayoutOpen(seoToLayoutProps(seo));
  const heading = monthMeta.heading ?? `Schedule ${monthMeta.label}`;

  return `---
import BaseLayout from "${layoutImport}";
import GosakiScheduleList from "${componentImport}";
import schedules from "${dataImport}";

const MONTH = "${monthMeta.month}";
const events = schedules
  .filter((s) => {
    if (s?.monthMembership?.kind === "hub-only") return false;
    if (s?.monthMembership?.kind === "month-page") return s.monthMembership.month === MONTH;
    return s.month === MONTH;
  })
  .sort((a, b) => {
    const rank = (s) => (s?.dateStatus === "tbd" || s?.date_status === "tbd" ? 1 : 0);
    const rd = rank(a) - rank(b);
    if (rd !== 0) return rd;
    if (rank(a) === 0) {
      const da = a.date || "";
      const db = b.date || "";
      if (da !== db) return da.localeCompare(db);
    }
    const so = (a.sort_order ?? 0) - (b.sort_order ?? 0);
    if (so !== 0) return so;
    return String(a.legacy_id ?? "").localeCompare(String(b.legacy_id ?? ""));
  });
---

${layoutOpen}
  <section class="gosaki-schedule-month">
    <h2 class="font_2">${escapeHtmlText(heading)}</h2>
    <!-- CMS_TARGET: SCHEDULE_MONTH_LIST scheduleDataSource=${scheduleDataSource} -->
    <GosakiScheduleList events={events} />
  </section>
</BaseLayout>
`;
}

/**
 * @param {string} astroProjectDir
 * @param {{ scheduleDataSource: string, schedules: unknown[], months: Array<{ month: string, label: string, route: string, heading?: string, count?: number }> }} bundle
 * @param {{ baseUrl: string | null, deployBase: string }} opts
 */
export function applyGosakiScheduleDataPages(astroProjectDir, bundle, opts) {
  const astroAbs = path.resolve(astroProjectDir);
  const dataDir = path.join(astroAbs, "src", "data");
  const componentsDir = path.join(astroAbs, "src", "components");
  const pagesDir = path.join(astroAbs, "src", "pages");

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(componentsDir, { recursive: true });
  fs.mkdirSync(path.join(pagesDir, "schedule"), { recursive: true });

  fs.writeFileSync(
    path.join(dataDir, "gosaki-schedules.json"),
    `${JSON.stringify(bundle.schedules, null, 2)}\n`,
    "utf8",
  );
  fs.writeFileSync(
    path.join(dataDir, "gosaki-schedule-months.json"),
    `${JSON.stringify(bundle.months, null, 2)}\n`,
    "utf8",
  );
  fs.writeFileSync(
    path.join(componentsDir, "GosakiScheduleList.astro"),
    GOSAKI_SCHEDULE_LIST_ASTRO,
    "utf8",
  );

  const source =
    bundle.scheduleDataSource === "supabase" ? "supabase" : "static-fallback";

  const hubPath = path.join(pagesDir, "schedule", "index.astro");
  fs.writeFileSync(
    hubPath,
    generateGosakiScheduleIndexFromData(bundle.months, opts.baseUrl, opts.deployBase, source),
    "utf8",
  );

  const monthPaths = [];
  for (const monthMeta of bundle.months) {
    const monthDir = path.join(pagesDir, "schedule", monthMeta.month);
    fs.mkdirSync(monthDir, { recursive: true });
    const monthFile = path.join(monthDir, "index.astro");
    fs.writeFileSync(
      monthFile,
      generateGosakiScheduleMonthPageFromData(
        monthMeta,
        source,
        opts.baseUrl,
        opts.deployBase,
      ),
      "utf8",
    );
    monthPaths.push(monthFile);
  }

  return {
    hubPath,
    monthPaths,
    scheduleDataSource: source,
    eventCount: bundle.schedules.length,
  };
}
