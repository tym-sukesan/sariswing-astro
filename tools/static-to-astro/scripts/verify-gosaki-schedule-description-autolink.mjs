#!/usr/bin/env node
/**
 * Gosaki Schedule description URL autolink — offline checks.
 * No DB write, no network fetch, no FTP.
 *
 * Run: node scripts/verify-gosaki-schedule-description-autolink.mjs
 */

import {
  GOSAKI_SCHEDULE_LIST_ASTRO,
  splitGosakiScheduleDescriptionLinks,
} from "./lib/gosaki-schedule-data-pages.mjs";

let passed = 0;
let failed = 0;

function assert(name, cond) {
  if (cond) {
    passed += 1;
    console.log(`PASS ${name}`);
  } else {
    failed += 1;
    console.error(`FAIL ${name}`);
  }
}

function linksOf(line) {
  return splitGosakiScheduleDescriptionLinks(line).filter((part) => part.kind === "link");
}

function joined(line) {
  return splitGosakiScheduleDescriptionLinks(line)
    .map((part) => part.text)
    .join("");
}

assert("template drops website-label matcher", !GOSAKI_SCHEDULE_LIST_ASTRO.includes("会場|イベント|出演者"));
assert("template uses split helper", GOSAKI_SCHEDULE_LIST_ASTRO.includes("splitGosakiScheduleDescriptionLinks(line)"));
assert("template allows unicode url characters", GOSAKI_SCHEDULE_LIST_ASTRO.includes("[^\\s<>\"'。、，．！？「」『』【】〔〕〈〉《》（）]+"));
assert("template no longer uses ascii-only url matcher", !GOSAKI_SCHEDULE_LIST_ASTRO.includes("A-Za-z0-9._~:/?#[\\]@!$&'()*+,;=%-"));
assert("template keeps blank-target rel", GOSAKI_SCHEDULE_LIST_ASTRO.includes('target="_blank" rel="noopener noreferrer"'));
assert("template does not use set:html", !GOSAKI_SCHEDULE_LIST_ASTRO.includes("set:html"));
assert("template keeps Leader Live marker", GOSAKI_SCHEDULE_LIST_ASTRO.includes("isGosakiLeaderLiveMarker"));

const standalone = "https://example.com/solo";
assert("standalone url text preserved", joined(standalone) === standalone);
assert("standalone url linked", linksOf(standalone).length === 1 && linksOf(standalone)[0].href === standalone);

const labeled = "会場website: https://subsaku.com/ginza/";
assert("labeled url text preserved", joined(labeled) === labeled);
assert("labeled url links only the url", linksOf(labeled)[0]?.href === "https://subsaku.com/ginza/");
assert("labeled prefix stays text", splitGosakiScheduleDescriptionLinks(labeled)[0]?.text === "会場website: ");

const arbitrary = "公式サイト https://example.com/info";
assert("arbitrary label links url", linksOf(arbitrary)[0]?.href === "https://example.com/info");
assert("arbitrary label text preserved", joined(arbitrary) === arbitrary);

const sentence = "詳細は https://example.com/live をご覧ください。";
assert("sentence links only url", linksOf(sentence)[0]?.href === "https://example.com/live");
assert("sentence text preserved", joined(sentence) === sentence);

const multi = "https://a.example/one と https://b.example/two";
assert("multiple urls linked", linksOf(multi).map((part) => part.href).join("|") === "https://a.example/one|https://b.example/two");
assert("multiple urls text preserved", joined(multi) === multi);

const query = "予約: https://example.com/book?date=2026-12-21&seat=2";
assert("query url linked", linksOf(query)[0]?.href === "https://example.com/book?date=2026-12-21&seat=2");

const period = "詳細は https://example.com/foo.";
assert("trailing period excluded", linksOf(period)[0]?.href === "https://example.com/foo");
assert("trailing period preserved", joined(period) === period);

const paren = "(https://example.com/foo)";
assert("wrapping paren excluded", linksOf(paren)[0]?.href === "https://example.com/foo");
assert("wrapping paren preserved", joined(paren) === paren);

const wiki = "https://en.wikipedia.org/wiki/Foo_(bar)";
assert("balanced paren kept in url", linksOf(wiki)[0]?.href === wiki);

const jp = "詳細（https://example.com/jp）。";
assert("japanese punctuation excluded", linksOf(jp)[0]?.href === "https://example.com/jp");
assert("japanese punctuation preserved", joined(jp) === jp);

const jpFollow = "詳細（https://example.com/live）をご覧ください。";
assert("japanese closer and following text excluded", linksOf(jpFollow)[0]?.href === "https://example.com/live");
assert("japanese closer and following text preserved", joined(jpFollow) === jpFollow);
assert("japanese closer leaves one link", linksOf(jpFollow).length === 1);

const jpComma = "https://example.com/live、https://example.org/book";
assert(
  "ideographic comma splits adjacent urls",
  linksOf(jpComma).map((part) => part.href).join("|") === "https://example.com/live|https://example.org/book",
);
assert("ideographic comma text preserved", joined(jpComma) === jpComma);

const jpPeriod = "https://example.com/live。ご予約はこちら";
assert("ideographic period excludes following text", linksOf(jpPeriod)[0]?.href === "https://example.com/live");
assert("ideographic period text preserved", joined(jpPeriod) === jpPeriod);

const jpPath = "https://example.com/公演情報";
assert("japanese path url linked", linksOf(jpPath)[0]?.href === jpPath);
assert("japanese path url text preserved", joined(jpPath) === jpPath);

const idn = "https://www.例え.jp/予約";
assert("idn host and japanese path linked", linksOf(idn)[0]?.href === idn);
assert("idn host and japanese path text preserved", joined(idn) === idn);

const jpPathSentence = "詳細は https://example.com/公演情報 をご覧ください。";
assert("japanese path in sentence links only url", linksOf(jpPathSentence)[0]?.href === "https://example.com/公演情報");
assert("japanese path in sentence text preserved", joined(jpPathSentence) === jpPathSentence);

const jpPathWrap = "詳細（https://example.com/公演情報）をご覧ください。";
assert("japanese path inside brackets links only url", linksOf(jpPathWrap)[0]?.href === "https://example.com/公演情報");
assert("japanese path inside brackets text preserved", joined(jpPathWrap) === jpPathWrap);

const jpPathPeriod = "https://www.例え.jp/予約。ご予約はこちら";
assert("idn url stops at ideographic period", linksOf(jpPathPeriod)[0]?.href === "https://www.例え.jp/予約");
assert("idn url period text preserved", joined(jpPathPeriod) === jpPathPeriod);

const jpQuery = "予約: https://example.com/予約?date=2026-12-22&seat=2";
assert("japanese path keeps query string", linksOf(jpQuery)[0]?.href === "https://example.com/予約?date=2026-12-22&seat=2");

const encodedJp = "https://example.com/%E5%85%AC%E6%BC%94%E6%83%85%E5%A0%B1";
assert("percent-encoded japanese path linked", linksOf(encodedJp)[0]?.href === encodedJp);

const ambiguous = "https://example.com/liveをご覧ください";
assert(
  "undelimited japanese continuation stays in url",
  linksOf(ambiguous)[0]?.href === ambiguous,
);
assert("undelimited japanese continuation text preserved", joined(ambiguous) === ambiguous);

assert("javascript url not linked", linksOf("javascript:alert(1)").length === 0);
assert("data url not linked", linksOf("data:text/html,hello").length === 0);
assert("bare scheme not linked", linksOf("https://").length === 0);
assert("html stays plain text", linksOf("<script>alert(1)</script> https://example.com/ok")[0]?.href === "https://example.com/ok");
assert("html text preserved", joined('<b>https://example.com/ok</b>') === "<b>https://example.com/ok</b>");
assert("html tag not inside href", linksOf("<b>https://example.com/ok</b>")[0]?.href === "https://example.com/ok");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
