#!/usr/bin/env bash
# The review gate's checks for musicL-playlist-updater (vibe-kit skills/review-gate/SKILL.md).
#
#   bash checks.sh            # from the repo root (or a worktree's root)
#
# The gate runs the copy of this file on origin/main, from the job folder, with
# the worktree as the current directory, so nothing here may find a file
# relative to $0. Every path is relative to the current directory. CI runs it
# too (.github/workflows/checks.yml), after `npm ci --ignore-scripts`. macOS
# runs it with /bin/bash 3.2, so it uses no bash 4 feature.
#
# Set up a new worktree once (it downloads, so this file never runs it):
#   npm ci
# It also needs Node 24 and ruby on PATH (the workflows step parses YAML with
# ruby's Psych). macOS has /usr/bin/ruby, and the GitHub runner has ruby. The
# Ubuntu sandbox had Node 22 and no ruby on 2026-11-28, so the gate fails there
# at deps: run it on the Mac mini, or install both (sudo apt install ruby).
#
# The scheduled job (.github/workflows/daily-feed-update.yml) never runs this
# file, and this file never runs the job's code against a real feed. The job
# rewrites only src/config/feeds.json in this repo; the config step reads it to
# check its form (http(s) URLs, unique ids and guids), never its dates or
# last-episode guids. The published playlists live
# in ChadFarrow/chadf-musicl-playlists, and no step reads them.
#
# What it runs, in order, and why each is here:
#   1. deps       Node 24 (package.json engines ^24.22.1; the daily job and CI
#                 use 24) and node_modules matches package-lock.json. A stale
#                 install tests against old code. Refuses with the command that
#                 fixes it; never installs.
#   2. syntax     node --check on every tracked .js/.mjs/.cjs (the root scripts
#                 and scripts/ are parsed, never run), bash -n on every tracked
#                 .sh. A file that no test imports is still parsed.
#   3. test       npm test, the repo's own script (node --test src/**/*.test.js).
#                 sh expands that glob one folder deep, so this FAILS when a
#                 tracked *.test.js is not in the expansion (it would never run),
#                 when node:test ran no test, and on any fail, skip, todo or
#                 cancel. No test here needs the network or a key (they serve RSS
#                 from 127.0.0.1 and stub GitHub, PI and the pusher), so no skip
#                 is allowed.
#   4. xml        every tracked *.xml is well-formed XML (sax, the parser that
#                 xml2js uses, strict, one root) and has the form of its medium:
#                 rss 2.0, one channel, one <podcast:medium>, one UUID
#                 <podcast:guid>. musicL and podcastL: every remoteItem has a
#                 feedGuid and an itemGuid, and no <item> (the generator writes
#                 remoteItem-only playlists), except the one legacy fixture named
#                 below. publisher: every remoteItem has a feedGuid and an https
#                 feedUrl. Then it builds a playlist in process with each of the
#                 three generators (RSSPlaylistGenerator.generateMusicLXML and the
#                 two podcastL aggregators), from fixed data with & < > " ' in the
#                 text, and checks the result the same way, plus: the text comes
#                 back as written, the publisher back-link (medium publisher, rel
#                 curator, PUBLISHER_FEED's guid) comes right before
#                 <podcast:medium>, episode markers, and no source-feed tag in a
#                 podcastL playlist. Then generateMusicLXML builds from the
#                 fixed feed config that the config step passes (FIXED below:
#                 & and ' in rssUrl and playlistImageUrl) and a show link with
#                 & and ', once with the link and once without: the result is
#                 well-formed, and <link>, the source-feed text, <image><url>
#                 and the track's feedURL come back as written. No network: the
#                 builders get their data as arguments.
#   5. config     every tracked *.json parses. src/config/feeds.json: rssFeeds is
#                 a list; each feed has an id, a playlistId, and an http(s)
#                 rssUrl; ids, playlistIds and playlistGuids are unique; a
#                 playlistGuid is a UUID, a piFeedId a positive integer;
#                 settings.monitorMode is a known mode. rssUrl and
#                 playlistImageUrl hold no space and no < > " (not legal in a
#                 URL, RFC 3986). & and ' pass (since 2026-11-29): both are
#                 legal in a URL, and generateMusicLXML escapes every value it
#                 writes since #25 (2026-11-28); the xml step proves it on the
#                 FIXED config. A feed that the bot adds from FEEDS.md may have
#                 no playlistGuid, no piFeedId and a null lastChecked; that
#                 passes. The same check runs on the two FIXED configs: the
#                 "pass" one (& and ' in both URLs) must give no error, and each
#                 feed of the "fail" one (a space, <, > and " in each URL, one
#                 case each) must give exactly the one error it names, so a
#                 check that stops working FAILS here.
#      secrets    no secret in a tracked file. In config*.json, src/config/*.json,
#                 env.example and any tracked .env* file, a key or name that holds a
#                 secret (token, secret, password, bearer, api key, private or
#                 posting key, nsec, webhook) must be empty or a your_*_here
#                 placeholder. In every tracked text file but package-lock.json:
#                 no GitHub token, nsec, PEM private key, Hive WIF key, and no
#                 literal value for a Podcast Index key or secret. It prints the
#                 file, the line and the kind, never the value: the repo is public.
#   6. workflows  every .github/workflows/*.yml parses as YAML (ruby's Psych, on
#                 macOS and on the GitHub runner; a missing ruby FAILS). Each has
#                 a trigger and jobs; each job has runs-on and steps; every
#                 `uses:` names a ref that is not a branch (main, master, HEAD,
#                 latest); no pull_request_target; a workflow that runs on
#                 pull_request reads no secret. Psych reads the `on:` key as
#                 true, so the check reads both.
#   7. clean      the worktree's git status (ignored files too) is the same after
#                 the steps as before, except node_modules/ and logs/:
#                 src/utils/logger.js makes ./logs on import and the tests write
#                 their log there (git ignores it). No check may write elsewhere.
# Steps 2-7 all run even when one fails, so one gate round shows every failure.
#
# What it leaves out (each is named again in the PR that added this file):
#   - lint and typecheck: the repo has neither (plain ES modules).
#   - every script that fetches a real feed, the GitHub API, PI, the pusher or
#     Hive: scripts/daily-update.js (the scheduled job), npm run update,
#     update-all, build, rebuild, status, the update-*-rss.js scripts, the two
#     aggregator wrappers and their --dry-run (they read the live pages and API;
#     the localbitcoins wrapper borrows a gh token when GITHUB_TOKEN is unset),
#     npm run test-podping, and npm start check-feed.
#   - the old sandbox scripts (test-sandbox.js, npm run sandbox:*,
#     test-without-github.js, test-system.js, setup-*.js, scripts/test-*.js):
#     they write test-playlists/, data/ and test-data/ into the worktree, and
#     some fetch feeds.
#   - test-playlists/HGH-music-playlist-TEST.xml in the legacy <item> form: a
#     2025-09 sandbox fixture. It is checked for well-formed XML, medium and
#     guid only. Any other musicL file with an <item> FAILS.
#   - npm audit: it asks the registry. deps-check.mjs runs it every week.
#
# No network: on macOS every step runs under `sandbox-exec` with outbound
# traffic denied except to localhost, and DNS denied too (the mDNSResponder
# socket: getaddrinfo goes through it, not through an IP rule). So a check that
# starts to reach the internet FAILS here instead of passing on a good day.
# Elsewhere (the Linux sandbox, CI), or when sandbox-exec refuses to start (a
# shell that is already sandboxed), the steps run as they are, and the summary
# says so.
#
# No secrets: the gate passes the agent's environment through. This file unsets
# every name the code reads for GitHub, the pusher, Hive, PI and the run mode
# (FORCE_UPDATE), and every GIT_* variable. No code here loads .env (dotenv is
# in package.json, and nothing imports it).
#
# Exit 0: every step passed. Exit 1: a step failed, or the folder is not ready.

set -u

export TZ=UTC LC_ALL=C
export NO_UPDATE_NOTIFIER=1 npm_config_update_notifier=false npm_config_fund=false npm_config_audit=false

unset NODE_ENV NODE_OPTIONS GITHUB_TOKEN GH_TOKEN GITHUB_REPO_OWNER GITHUB_REPO_NAME GITHUB_REPO_BRANCH \
  PODPING_ENDPOINT_URL PODPING_BEARER_TOKEN PODPING_SHARED_SECRET HIVE_USERNAME HIVE_POSTING_KEY \
  FORCE_UPDATE CHECK_INTERVAL_MINUTES LOG_LEVEL WEBHOOK_URL EMAIL_NOTIFICATIONS DATA_DIR PLAYLISTS_DIR \
  MAX_RETRIES RETRY_DELAY_MS
for v in $(compgen -v | grep -E '^(GIT_|GH_|GITHUB_|PODPING_|HIVE_|PODCASTINDEX_|PODCAST_INDEX_|PI_)'); do
  unset "$v"
done

if [ ! -f package.json ] || ! grep -q '"name": "musicl-playlist-updater"' package.json || [ ! -f src/services/RSSPlaylistGenerator.js ]; then
  echo "checks.sh: run me from the musicL-playlist-updater repo root (cwd is $(pwd))."
  exit 1
fi

tmp=$(mktemp -d "${TMPDIR:-/tmp}/mlpu-checks.XXXXXX")
trap 'rm -rf "${tmp:?}"' EXIT

# The mDNSResponder rule must come first: with it last, the localhost allow
# stops matching and every test server on 127.0.0.1 gets EPERM (measured
# 2026-11-28 on macOS 27, stablekraft-app checks.sh).
NO_NET='(version 1)(allow default)(deny network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))(deny network-outbound (remote ip "*:*"))(allow network-outbound (remote ip "localhost:*"))'
if [ "$(uname -s)" = Darwin ] && [ -x /usr/bin/sandbox-exec ] && /usr/bin/sandbox-exec -p "$NO_NET" /usr/bin/true 2>/dev/null; then
  net="blocked (sandbox-exec: localhost only, no DNS)"
  run() { /usr/bin/sandbox-exec -p "$NO_NET" "$@"; }
elif [ "$(uname -s)" = Darwin ]; then
  # A process already inside a sandbox cannot start another one.
  net="NOT blocked: sandbox-exec is missing or refused (already sandboxed?)"
  run() { "$@"; }
else
  net="NOT blocked on $(uname -s): no sandbox-exec"
  run() { "$@"; }
fi

names=() results=() secs=() logs=()
step() { # step <name> <command...>
  local name=$1; shift
  local log="$tmp/$name.log" t0=$SECONDS rc
  echo "=== $name"
  run "$@" >"$log" 2>&1 < /dev/null
  rc=$?
  cat "$log"
  names+=("$name") secs+=($((SECONDS - t0))) logs+=("$log")
  if [ $rc -eq 0 ]; then results+=(PASS); else results+=("FAIL (exit $rc)"); fi
  echo
}

summary() {
  local i failed=0
  for i in "${!names[@]}"; do
    case ${results[$i]} in
      PASS) ;;
      *) failed=1
         echo "--- last lines of ${names[$i]} ---"
         tail -n 25 "${logs[$i]}"
         echo ;;
    esac
  done
  echo "=== checks.sh summary (network: $net)"
  echo "not run: scripts/daily-update.js and every script that fetches a feed, GitHub, PI, the pusher or Hive;"
  echo "  the old sandbox scripts (they write into the worktree); npm audit"
  for i in "${!names[@]}"; do
    printf '%-10s %-14s %4ss\n' "${names[$i]}" "${results[$i]}" "${secs[$i]}"
  done
  echo "total ${SECONDS}s"
  if [ $failed -eq 0 ]; then echo "CHECKS: PASS"; else echo "CHECKS: FAIL"; fi
  return $failed
}

# ---- helper scripts, written to the temp folder ------------------------------

# Node 24; every package the lockfile installs is in node_modules at the locked
# version, and nothing installed is missing from the lockfile.
cat >"$tmp/deps.mjs" <<'JS'
import { readFileSync } from "node:fs";
const bad = [];
const major = Number(process.versions.node.split(".")[0]);
if (major !== 24) bad.push(`Node ${process.version}: package.json wants ^24.22.1, and the daily job runs 24. Use Node 24.`);
const read = (p) => { try { return JSON.parse(readFileSync(p, "utf8")).packages; } catch { return null; } };
const lock = read("package-lock.json");
const have = read("node_modules/.package-lock.json");
if (!lock) bad.push("package-lock.json is missing or unreadable.");
if (!have) bad.push("node_modules is missing (no node_modules/.package-lock.json): run npm ci.");
if (lock && have) {
  const diff = [];
  for (const [k, v] of Object.entries(lock)) {
    if (!k || v.optional || v.link) continue;
    if (!have[k]) diff.push(`missing  ${k}@${v.version}`);
    else if (have[k].version !== v.version) diff.push(`version  ${k}: installed ${have[k].version}, locked ${v.version}`);
  }
  for (const [k, v] of Object.entries(have)) {
    if (!lock[k]) diff.push(`extra    ${k}@${v.version}`);
    else if (lock[k].version !== v.version && lock[k].optional) diff.push(`version  ${k}: installed ${v.version}, locked ${lock[k].version}`);
  }
  if (diff.length) bad.push(`node_modules does not match package-lock.json (${diff.length}): run npm ci.\n  ${diff.slice(0, 20).join("\n  ")}`);
  else console.log(`node_modules matches package-lock.json (${Object.keys(have).length} packages).`);
}
console.log(`Node ${process.version}.`);
if (bad.length) { for (const b of bad) console.error(b); process.exit(1); }
JS

cat >"$tmp/syntax.sh" <<'SH'
rc=0 n=0 m=0
for f in $(git ls-files -- '*.js' '*.mjs' '*.cjs'); do
  n=$((n + 1))
  node --check "$f" || { echo "node --check failed: $f"; rc=1; }
done
for f in $(git ls-files -- '*.sh'); do
  m=$((m + 1))
  bash -n "$f" || { echo "bash -n failed: $f"; rc=1; }
done
echo "node --check: $n file(s). bash -n: $m file(s)."
exit $rc
SH

# Every tracked *.test.js must be in the list that sh gives node --test, and
# the script must still be the one this file judges.
cat >"$tmp/layout.mjs" <<'JS'
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const script = JSON.parse(readFileSync("package.json", "utf8")).scripts?.test ?? "";
const m = script.match(/^node --test (\S+)$/);
if (!m) { console.error(`The test script is ${JSON.stringify(script)}, not \`node --test <glob>\`: change checks.sh on main first.`); process.exit(1); }
// npm runs the script with sh, which expands the glob before node sees it.
const ran = new Set(execFileSync("sh", ["-c", `printf '%s\\n' ${m[1]}`], { encoding: "utf8" }).split("\n").filter(Boolean));
const tracked = execFileSync("git", ["ls-files", "--", "*.test.js", "*.test.mjs"], { encoding: "utf8" }).split("\n").filter(Boolean);
const missed = tracked.filter((f) => !ran.has(f));
if (missed.length) {
  console.error(`npm test (${m[1]}, as sh expands it) does not run these tracked test files:\n  ${missed.join("\n  ")}`);
  process.exit(1);
}
console.log(`npm test runs all ${tracked.length} tracked test file(s).`);
JS

# npm test's node:test summary: tests, and no fail, skip, todo or cancel. Both
# reporter forms are read: `ℹ tests 96` (spec) and `# tests 96` (TAP).
cat >"$tmp/report.mjs" <<'JS'
import { readFileSync } from "node:fs";
const text = readFileSync(process.argv[2], "utf8");
const count = (k) => { const m = text.match(new RegExp(`^(?:ℹ|#) ${k} (\\d+)$`, "m")); return m ? Number(m[1]) : null; };
const n = { tests: count("tests"), fail: count("fail"), skipped: count("skipped"), todo: count("todo"), cancelled: count("cancelled") };
const errors = [];
if (n.tests === null) errors.push("No node:test summary in the output (no `tests N` line).");
else if (n.tests === 0) errors.push("node:test ran no test.");
if (n.fail) errors.push(`${n.fail} test(s) failed.`);
if (n.cancelled) errors.push(`${n.cancelled} test(s) cancelled (a timeout, or a test that never ended).`);
if (n.skipped) errors.push(`${n.skipped} test(s) skipped: no test here needs the network or a key, so no skip is allowed. Un-skip it, or name it in checks.sh on main.`);
if (n.todo) errors.push(`${n.todo} todo test(s): finish them or remove the todo.`);
console.log(`node:test: ${n.tests ?? "?"} test(s), ${n.fail ?? "?"} failed, ${n.skipped ?? "?"} skipped, ${n.todo ?? "?"} todo, ${n.cancelled ?? "?"} cancelled.`);
if (errors.length) { for (const e of errors) console.error(e); process.exit(1); }
JS

cat >"$tmp/test.sh" <<'SH'
layout=$1 report=$2 out=$3
node "$layout" || exit 1
npm test >"$out" 2>&1
rc=$?
# The tests log every info line to stderr; show only the node:test lines.
grep -E '^(✔|✖|﹣|ℹ|#|not ok|ok |  )' "$out" | grep -v '^  *at ' | tail -n 200
node "$report" "$out" || exit 1
if [ $rc -ne 0 ]; then echo "npm test exited $rc."; exit $rc; fi
SH

# FIXED: fixed feed configs for the config and xml steps. "pass" is a
# feeds.json with & and ' in rssUrl and playlistImageUrl: the config step must
# accept it, and the xml step builds a playlist from its first feed and
# showLink. "fail" lists cases, each with the one problem the config step must
# report for it ("expect", a feed field); config.mjs gives each case an
# id, a playlistId and an rssUrl (with & and ') unless the case sets its own.
# A space, <, > and " each have a case of their own in each URL, so each one
# stays refused by itself. Its mode is wrong too, so settings.monitorMode must
# be reported once.
cat >"$tmp/fixed-feeds.json" <<'JSON'
{
  "pass": {
    "settings": { "monitorMode": "rss-to-playlist" },
    "rssFeeds": [
      {
        "id": "amp-show", "name": "Amp Show",
        "rssUrl": "https://example.com/o'brien/feed.php?id=7&format=rss",
        "playlistId": "amp-show-music-playlist",
        "playlistGuid": "5c1d1a5e-8f0e-4f3b-9a51-2f2b6f9d7c11", "piFeedId": 1234567,
        "playlistTitle": "Amp Show Music Playlist", "playlistDescription": "Every track from Amp Show",
        "playlistAuthor": "ChadF",
        "playlistImageUrl": "https://example.com/o'brien/art.png?w=3000&h=3000",
        "enabled": true, "lastChecked": "2026-11-28T07:00:00.000Z", "lastEpisodeGuid": null,
        "checkIntervalMinutes": 1440
      },
      { "id": "bot-added", "rssUrl": "https://example.org/rss?a=1&b=it's", "playlistId": "bot-added-music-playlist", "lastChecked": null }
    ]
  },
  "showLink": "https://example.com/o'brien/show?season=2&episode=5",
  "fail": {
    "settings": { "monitorMode": "bogus" },
    "cases": [
      { "expect": null, "id": "base", "playlistId": "base-music-playlist", "playlistGuid": "0f6d3f8e-6a55-4c1e-8a7c-3b2d1e0f9a88", "piFeedId": 1 },
      { "expect": "rssUrl", "rssUrl": "https://example.com/my feed.xml" },
      { "expect": "rssUrl", "rssUrl": "ftp://example.com/feed.xml" },
      { "expect": "rssUrl", "rssUrl": "https://example.com/feed<1.xml" },
      { "expect": "rssUrl", "rssUrl": "https://example.com/feed>1.xml" },
      { "expect": "rssUrl", "rssUrl": "https://example.com/feed\"1.xml" },
      { "expect": "playlistImageUrl", "playlistImageUrl": "https://example.com/my art.png" },
      { "expect": "playlistImageUrl", "playlistImageUrl": "https://example.com/art<1.png" },
      { "expect": "playlistImageUrl", "playlistImageUrl": "https://example.com/art>1.png" },
      { "expect": "playlistImageUrl", "playlistImageUrl": "https://example.com/art\".png" },
      { "expect": "playlistGuid", "playlistGuid": "not-a-uuid" },
      { "expect": "playlistGuid", "playlistGuid": "0f6d3f8e-6a55-4c1e-8a7c-3b2d1e0f9a88" },
      { "expect": "id", "id": "base" },
      { "expect": "playlistId", "playlistId": "base-music-playlist" },
      { "expect": "playlistId", "playlistId": "../escape" },
      { "expect": "piFeedId", "piFeedId": -3 },
      { "expect": "lastChecked", "lastChecked": "yesterday" },
      { "expect": "enabled", "enabled": "yes" }
    ]
  }
}
JSON

# The XML files and the generators' output. sax comes from xml2js (a
# dependency), so the Mac gate and CI use the same parser.
cat >"$tmp/xml.mjs" <<'JS'
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const repoRequire = createRequire(resolve("package.json"));
const sax = createRequire(repoRequire.resolve("xml2js"))("sax");
const load = (p) => import(pathToFileURL(resolve(p)).href);

// The legacy <item> fixture (see "What it leaves out" in checks.sh).
const LEGACY_ITEMS = new Set(["test-playlists/HGH-music-playlist-TEST.xml"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const errors = [];

// Strict parse into { name, attrs, kids, text }. Throws on any XML error or on
// a second root element (sax alone accepts one).
function parse(xml) {
  const p = sax.parser(true);
  const root = { name: "#doc", attrs: {}, kids: [], text: "" };
  const stack = [root];
  let roots = 0, error = null;
  p.onerror = (e) => { error ??= e.message.split("\n")[0]; p.error = null; p.resume(); };
  p.onopentag = (t) => {
    if (stack.length === 1 && ++roots > 1) error ??= "a second root element";
    const node = { name: t.name, attrs: t.attributes, kids: [], text: "" };
    stack[stack.length - 1].kids.push(node);
    stack.push(node);
  };
  p.onclosetag = () => { stack.pop(); };
  p.ontext = (t) => { stack[stack.length - 1].text += t; };
  p.oncdata = (t) => { stack[stack.length - 1].text += t; };
  p.write(xml).close();
  if (error) throw new Error(error);
  if (!roots) throw new Error("no root element");
  return root.kids[0];
}
const kids = (n, name) => n.kids.filter((k) => k.name === name);

// The form of one playlist document. `where` names it in the errors. Returns
// the parsed channel, or null when the document is not usable.
function checkPlaylist(where, xml, { legacyItems = false } = {}) {
  const bad = (msg) => { errors.push(`${where}: ${msg}`); };
  let rss;
  try { rss = parse(xml); } catch (e) { bad(`not well-formed XML (${e.message})`); return null; }
  if (rss.name !== "rss" || rss.attrs.version !== "2.0") { bad(`the root is <${rss.name}${rss.attrs.version ? ` version="${rss.attrs.version}"` : ""}>, not <rss version="2.0">`); return null; }
  const channels = kids(rss, "channel");
  if (channels.length !== 1) { bad(`${channels.length} <channel> elements, not 1`); return null; }
  const ch = channels[0];
  const media = kids(ch, "podcast:medium");
  const guids = kids(ch, "podcast:guid");
  if (media.length !== 1) bad(`${media.length} <podcast:medium>, not 1`);
  if (guids.length !== 1) bad(`${guids.length} <podcast:guid>, not 1`);
  else if (!UUID.test(guids[0].text.trim())) bad(`<podcast:guid> is not a UUID`);
  const medium = media[0]?.text.trim();
  const remote = kids(ch, "podcast:remoteItem");
  const items = kids(ch, "item");
  if (medium === "musicL" || medium === "podcastL") {
    if (legacyItems) return ch;
    if (items.length) bad(`${items.length} <item> element(s): a ${medium} playlist here is remoteItem-only (CLAUDE.md)`);
    if (!remote.length) bad(`no <podcast:remoteItem>`);
    remote.forEach((r, i) => {
      if (!r.attrs.feedGuid) bad(`remoteItem ${i + 1} has no feedGuid`);
      if (!r.attrs.itemGuid) bad(`remoteItem ${i + 1} has no itemGuid`);
    });
  } else if (medium === "publisher") {
    if (!remote.length) bad(`a publisher feed with no <podcast:remoteItem>`);
    remote.forEach((r, i) => {
      if (!r.attrs.feedGuid) bad(`remoteItem ${i + 1} has no feedGuid`);
      if (!/^https:\/\//.test(r.attrs.feedUrl ?? "")) bad(`remoteItem ${i + 1} has no https feedUrl`);
    });
  } else if (medium !== undefined) {
    bad(`unknown <podcast:medium> ${JSON.stringify(medium)} (known: musicL, podcastL, publisher)`);
  }
  return ch;
}

// 1. The tracked XML files.
const tracked = execFileSync("git", ["ls-files", "--", "*.xml"], { encoding: "utf8" }).split("\n").filter(Boolean);
for (const f of tracked) checkPlaylist(f, readFileSync(f, "utf8"), { legacyItems: LEGACY_ITEMS.has(f) });
for (const f of LEGACY_ITEMS) if (!tracked.includes(f)) errors.push(`${f} is on the legacy list in checks.sh, and git does not track it: remove it from the list on main.`);
console.log(`tracked XML: ${tracked.length} file(s) (${[...LEGACY_ITEMS].filter((f) => tracked.includes(f)).length} legacy <item> fixture, checked for form only).`);

// 2. What each generator writes, from fixed data. Text with every XML special
// character must come back as written.
const HOSTILE = `Tom & Jerry's <Hits> "live"`;
const SHOW = "41aace28-8679-5ef1-9958-75cf76c2b5f0";
const TRACK1 = "d04e4724-c653-4b62-937b-6af21f85e554";
const TRACK2 = "0b115499-c1c4-4b30-8386-02690a6d2956";
const GUID = "88b0640a-489f-4920-be4f-00f85af5b2d4";

const { RSSPlaylistGenerator, PUBLISHER_FEED } = await load("src/services/RSSPlaylistGenerator.js");
{
  const where = "RSSPlaylistGenerator.generateMusicLXML";
  const gen = new RSSPlaylistGenerator({});
  const feed = {
    link: "https://example.com/show",
    items: [
      { title: `Episode 2: ${HOSTILE}`, remoteItem: { feedGuid: SHOW, itemGuid: TRACK1 } },
      { title: "Episode 1", remoteItem: { feedGuid: SHOW, itemGuid: TRACK2 } },
    ],
  };
  const feedConfig = {
    playlistGuid: GUID, playlistTitle: HOSTILE, playlistDescription: `About ${HOSTILE}`, playlistAuthor: "ChadF",
    rssUrl: "https://example.com/feed.xml", playlistImageUrl: "https://example.com/art.png",
  };
  const ch = checkPlaylist(where, gen.generateMusicLXML(feed, feedConfig));
  if (ch) {
    const bad = (msg) => errors.push(`${where}: ${msg}`);
    const one = (name) => kids(ch, name)[0]?.text ?? null;
    if (one("podcast:medium") !== "musicL") bad("medium is not musicL");
    if (one("podcast:guid") !== GUID) bad("<podcast:guid> is not the configured playlistGuid");
    if (one("title") !== HOSTILE) bad(`<title> came back as ${JSON.stringify(one("title"))}, not as written`);
    if (one("description") !== `About ${HOSTILE}`) bad("<description> did not come back as written");
    const txt = kids(ch, "podcast:txt");
    if (txt.filter((t) => t.attrs.purpose === "source-feed").map((t) => t.text).join() !== feedConfig.rssUrl) bad("no single source-feed <podcast:txt> with the rssUrl");
    const markers = txt.filter((t) => t.attrs.purpose === "episode").map((t) => t.text);
    if (markers.join("|") !== feed.items.map((i) => i.title).join("|")) bad(`episode markers ${JSON.stringify(markers)}, not the feed's titles in order`);
    const pairs = kids(ch, "podcast:remoteItem").map((r) => `${r.attrs.feedGuid}/${r.attrs.itemGuid}`).join(" ");
    if (pairs !== `${SHOW}/${TRACK1} ${SHOW}/${TRACK2}`) bad(`tracks ${pairs}, not the feed's pairs in order`);
    const names = ch.kids.map((k) => k.name);
    const at = names.indexOf("podcast:publisher");
    if (at < 0 || names[at + 1] !== "podcast:medium") bad("<podcast:publisher> is not right before <podcast:medium>");
    const link = at < 0 ? [] : kids(ch.kids[at], "podcast:remoteItem");
    if (link.length !== 1) bad(`<podcast:publisher> holds ${link.length} remoteItem(s), not 1`);
    else {
      const a = link[0].attrs;
      if (a.medium !== "publisher" || a.rel !== "curator" || a.feedGuid !== PUBLISHER_FEED.guid || a.feedUrl !== PUBLISHER_FEED.url || a.itemGuid) {
        bad(`the publisher back-link is ${JSON.stringify(a)}, not medium publisher, rel curator, PUBLISHER_FEED's guid and url, and no itemGuid`);
      }
    }
  }
}

// The FIXED feed config that the config step passes (& and ' in rssUrl and
// playlistImageUrl) and a show link with & and '. generateMusicLXML escapes
// each value once (#25), so the result is well-formed and a reader gets each
// back as written. With no show link, <link> is the rssUrl; a track with no
// feedURL of its own gets the rssUrl.
{
  const fixed = JSON.parse(readFileSync(process.argv[2], "utf8"));
  const feedConfig = fixed.pass.rssFeeds[0];
  for (const c of ["&", "'"]) {
    if (![feedConfig.rssUrl, feedConfig.playlistImageUrl, fixed.showLink].every((v) => typeof v === "string" && v.includes(c))) {
      errors.push(`FIXED: rssUrl, playlistImageUrl or showLink has no ${c}, so the ${c} case is not tested.`);
    }
  }
  for (const link of [fixed.showLink, undefined]) {
    const where = `generateMusicLXML from the FIXED feed config, ${link ? "with" : "without"} a show link`;
    const feed = { link, items: [{ title: "Episode 1", remoteItem: { feedGuid: SHOW, itemGuid: TRACK1 } }] };
    const ch = checkPlaylist(where, new RSSPlaylistGenerator({}).generateMusicLXML(feed, feedConfig));
    if (!ch) continue;
    const image = kids(ch, "image")[0];
    const got = {
      "<link>": kids(ch, "link")[0]?.text ?? null,
      "the source-feed text": kids(ch, "podcast:txt").filter((t) => t.attrs.purpose === "source-feed").map((t) => t.text).join(" | "),
      "<image><url>": image ? kids(image, "url")[0]?.text ?? null : null,
      "the track's feedURL": kids(ch, "podcast:remoteItem")[0]?.attrs.feedURL ?? null,
    };
    const want = {
      "<link>": link ?? feedConfig.rssUrl,
      "the source-feed text": feedConfig.rssUrl,
      "<image><url>": feedConfig.playlistImageUrl,
      "the track's feedURL": feedConfig.rssUrl,
    };
    for (const k of Object.keys(want)) {
      if (got[k] !== want[k]) errors.push(`${where}: ${k} came back as ${JSON.stringify(got[k])}, not as written (${JSON.stringify(want[k])})`);
    }
  }
}

const { CommunityPlaylistAggregator } = await load("src/services/CommunityPlaylistAggregator.js");
const small = await load("src/services/SmallGroupPlaylistAggregator.js");
const podcastL = [
  ["CommunityPlaylistAggregator.buildPlaylistXml",
    new CommunityPlaylistAggregator({}).buildPlaylistXml([{ feedGuid: SHOW, itemGuid: "https://example.com/?post_type=podcast&p=4712" }]),
    "https://example.com/?post_type=podcast&p=4712"],
  ["SmallGroupPlaylistAggregator buildPlaylistXml",
    small.buildPlaylistXml([{ feedGuid: SHOW, feedUrl: "https://example.com/feed?a=1&b=2", itemGuid: TRACK1, medium: "video" }],
      { imageUrl: "https://example.com/art.png?w=1&h=2", pubDate: "Sat, 28 Nov 2026 00:00:00 GMT" }),
    TRACK1],
];
for (const [where, xml, itemGuid] of podcastL) {
  const ch = checkPlaylist(where, xml);
  if (!ch) continue;
  const bad = (msg) => errors.push(`${where}: ${msg}`);
  if (kids(ch, "podcast:medium")[0]?.text !== "podcastL") bad("medium is not podcastL");
  if (kids(ch, "podcast:txt").some((t) => t.attrs.purpose === "source-feed")) bad("a source-feed tag: boostmebitch downloads its URL as the source show (CLAUDE.md)");
  const r = kids(ch, "podcast:remoteItem")[0];
  if (r?.attrs.itemGuid !== itemGuid) bad(`itemGuid came back as ${JSON.stringify(r?.attrs.itemGuid)}, not as written`);
}
console.log(`generated: musicL from generateMusicLXML (fixed text, and the FIXED feed config with & and ' in its URLs), podcastL from both aggregators, each parsed and checked.`);

if (errors.length) { for (const e of errors) console.error(e); process.exit(1); }
console.log("XML: all well-formed and in the form of their medium.");
JS

# Every tracked JSON file parses; the form of src/config/feeds.json.
cat >"$tmp/config.mjs" <<'JS'
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const errors = [];
const files = execFileSync("git", ["ls-files", "--", "*.json"], { encoding: "utf8" }).split("\n").filter(Boolean);
for (const f of files) {
  try { JSON.parse(readFileSync(f, "utf8")); } catch (e) { errors.push(`${f} is not valid JSON (${e.message}).`); }
}
console.log(`JSON: ${files.length} tracked file(s) parse${errors.length ? ", except the ones below" : ""}.`);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// An http(s) URL with no space and no < > ": they are not legal in a URL
// (RFC 3986). & and ' are legal (sub-delims), and since #25 (2026-11-28)
// generateMusicLXML escapes rssUrl and playlistImageUrl, so a URL with & or '
// passes (since 2026-11-29; the xml step proves it on the FIXED config).
const URL_OK = /^https?:\/\/[^\s<>"]+$/;
const MODES = ["rss", "playlist", "rss-to-playlist"];

// The form of one feeds.json object. Each problem starts with
// `settings.monitorMode `, `rssFeeds ` or `rssFeeds[<i>] (<id>): <field> `:
// the FIXED fail cases below match on that start.
function feedProblems(cfg) {
  const problems = [];
  const bad = (msg) => problems.push(msg);
  const feeds = cfg?.rssFeeds;
  if (!Array.isArray(feeds) || !feeds.length) bad("rssFeeds is not a list with at least one feed.");
  if (!MODES.includes(cfg?.settings?.monitorMode)) bad(`settings.monitorMode is ${JSON.stringify(cfg?.settings?.monitorMode)}, not one of ${MODES.join(", ")}.`);
  const seen = { id: new Map(), playlistId: new Map(), playlistGuid: new Map() };
  (Array.isArray(feeds) ? feeds : []).forEach((f, i) => {
    const at = `rssFeeds[${i}]${typeof f?.id === "string" ? ` (${f.id})` : ""}`;
    if (!f || typeof f !== "object") { bad(`${at} is not an object.`); return; }
    if (typeof f.id !== "string" || !f.id) bad(`${at}: no id.`);
    if (typeof f.playlistId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(f.playlistId)) bad(`${at}: playlistId ${JSON.stringify(f.playlistId)} is not a file-name-safe id.`);
    if (typeof f.rssUrl !== "string" || !URL_OK.test(f.rssUrl)) bad(`${at}: rssUrl is not an http(s) URL without spaces or < > ".`);
    if (f.playlistImageUrl != null && f.playlistImageUrl !== "" && !URL_OK.test(f.playlistImageUrl)) bad(`${at}: playlistImageUrl is not an http(s) URL without spaces or < > ".`);
    if (f.playlistGuid != null && !(typeof f.playlistGuid === "string" && UUID.test(f.playlistGuid))) bad(`${at}: playlistGuid is not a UUID.`);
    if (f.piFeedId != null && !(Number.isInteger(Number(f.piFeedId)) && Number(f.piFeedId) > 0 && /^\d+$/.test(String(f.piFeedId)))) bad(`${at}: piFeedId is not a positive integer.`);
    if (f.lastChecked != null && Number.isNaN(Date.parse(f.lastChecked))) bad(`${at}: lastChecked is not a date.`);
    if (f.enabled != null && typeof f.enabled !== "boolean") bad(`${at}: enabled is not true or false.`);
    for (const k of Object.keys(seen)) {
      const v = f[k];
      if (v == null) continue;
      if (seen[k].has(v)) bad(`${at}: ${k} ${JSON.stringify(v)} is also on rssFeeds[${seen[k].get(v)}].`);
      else seen[k].set(v, i);
    }
  });
  return { problems, feeds: Array.isArray(feeds) ? feeds.length : 0, guids: seen.playlistGuid.size };
}

const path = "src/config/feeds.json";
let cfg = null;
try { cfg = JSON.parse(readFileSync(path, "utf8")); } catch { errors.push(`${path} is missing or not JSON.`); }
if (cfg) {
  const r = feedProblems(cfg);
  for (const p of r.problems) errors.push(`${path}: ${p}`);
  if (Array.isArray(cfg.rssFeeds)) console.log(`${path}: ${r.feeds} feed(s), ${r.guids} with a playlistGuid, mode ${cfg.settings?.monitorMode}.`);
}

// The FIXED configs (checks.sh). The pass config, with & and ' in its URLs,
// must give no problem. Each fail case must give exactly the one problem it
// names, and nothing else may come up: a check that stops working FAILS here.
const fixed = JSON.parse(readFileSync(process.argv[2], "utf8"));
{
  const r = feedProblems(fixed.pass);
  for (const p of r.problems) errors.push(`FIXED pass config (& and ' in its URLs) is refused: ${p}`);
  const urls = fixed.pass.rssFeeds.flatMap((f) => [f.rssUrl, f.playlistImageUrl]).filter((v) => typeof v === "string");
  for (const c of ["&", "'"]) {
    if (urls.filter((v) => v.includes(c)).length < 2) errors.push(`FIXED pass config: fewer than 2 URLs with ${c}, so the ${c} case is not tested.`);
  }
}
{
  const cases = fixed.fail.cases;
  const feeds = cases.map(({ expect, ...f }, i) => ({ id: `case-${i}`, playlistId: `case-${i}-music-playlist`, rssUrl: `https://example.com/case-${i}?a=1&b='2'`, ...f }));
  const { problems } = feedProblems({ settings: fixed.fail.settings, rssFeeds: feeds });
  const want = ["settings.monitorMode "];
  feeds.forEach((f, i) => { if (cases[i].expect) want.push(`rssFeeds[${i}] (${f.id}): ${cases[i].expect} `); });
  for (const w of want) {
    const n = problems.filter((p) => p.startsWith(w)).length;
    if (n !== 1) errors.push(`FIXED fail config: ${n} problem(s) start with "${w.trim()}", not 1. The config check no longer refuses it.`);
  }
  for (const p of problems) if (!want.some((w) => p.startsWith(w))) errors.push(`FIXED fail config: an unexpected problem: ${p}`);
  console.log(`FIXED configs: the pass config (${fixed.pass.rssFeeds.length} feeds, & and ' in their URLs) and ${want.length} expected problem(s) of the fail config, checked.`);
}
if (errors.length) { for (const e of errors) console.error(e); process.exit(1); }
JS

# No secret in a tracked file. Prints the file, the line and the kind only.
cat >"$tmp/secrets.mjs" <<'JS'
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const errors = [];
const ls = (...globs) => execFileSync("git", ["ls-files", "--", ...globs], { encoding: "utf8" }).split("\n").filter(Boolean);
const SECRET_NAME = /token|secret|password|passphrase|bearer|api_?key|private_?key|posting_?key|nsec|webhook/i;
const PLACEHOLDER = /^(your_[a-z_]+_here)?$/;

// Config files: every string under a secret name is empty or a placeholder.
const configs = ls("config*.json", "src/config/*.json");
for (const f of configs) {
  let j;
  try { j = JSON.parse(readFileSync(f, "utf8")); } catch { continue; } // the config step reports it
  const walk = (o, p) => {
    for (const [k, v] of Object.entries(o ?? {})) {
      if (v && typeof v === "object") walk(v, `${p}${k}.`);
      else if (SECRET_NAME.test(k) && typeof v === "string" && !PLACEHOLDER.test(v)) errors.push(`${f}: ${p}${k} holds a value that is not empty or a your_*_here placeholder.`);
    }
  };
  walk(j, "");
}

// Env files that git tracks (env.example is the template; .env is git-ignored).
const envs = ls(".env", ".env.*", "env.example", "*.env");
for (const f of envs) {
  readFileSync(f, "utf8").split("\n").forEach((line, i) => {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || !SECRET_NAME.test(m[1])) return;
    const v = m[2].replace(/^(["'])(.*)\1$/, "$2");
    if (!PLACEHOLDER.test(v)) errors.push(`${f}:${i + 1}: ${m[1]} holds a value that is not empty or a your_*_here placeholder.`);
  });
}

// Every tracked text file: the forms of a real key.
const KINDS = [
  ["a GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/],
  ["a Nostr nsec", /\bnsec1[02-9ac-hj-np-z]{58}\b/],
  ["a PEM private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["a Hive WIF key", /\b5[HJK][1-9A-HJ-NP-Za-km-z]{49}\b/],
  ["a literal Podcast Index key or secret", /(?:X-Auth-Key|PODCAST_?INDEX_(?:API_)?(?:KEY|SECRET)|PODCASTINDEX_API_(?:KEY|SECRET))["']?\s*[:=]\s*["'][A-Za-z0-9$^#]{16,}["']/i],
];
const all = ls().filter((f) => f !== "package-lock.json");
let scanned = 0;
for (const f of all) {
  let text;
  try { text = readFileSync(f, "utf8"); } catch { continue; }
  if (text.includes("\u0000")) continue; // binary
  scanned++;
  text.split("\n").forEach((line, i) => {
    for (const [kind, re] of KINDS) if (re.test(line)) errors.push(`${f}:${i + 1}: ${kind} (value not shown).`);
  });
}
console.log(`secrets: ${configs.length} config file(s), ${envs.length} env file(s) (${envs.join(", ") || "none"}), ${scanned} text file(s) scanned.`);
if (errors.length) { for (const e of errors) console.error(e); process.exit(1); }
console.log("No secret found.");
JS

# The workflow files: ruby's Psych parses each to JSON, then node checks the
# shape. Psych reads `on:` as the key true.
cat >"$tmp/yaml2json.rb" <<'RB'
require "yaml"
require "json"
out = {}
ARGV.each do |f|
  begin
    out[f] = { "doc" => YAML.safe_load(File.read(f)) }
  rescue StandardError, Psych::Exception => e
    out[f] = { "error" => e.message.lines.first.to_s.strip }
  end
end
puts JSON.generate(out)
RB

cat >"$tmp/workflows.mjs" <<'JS'
import { execFileSync } from "node:child_process";
const files = execFileSync("git", ["ls-files", "--", ".github/workflows/*.yml", ".github/workflows/*.yaml"], { encoding: "utf8" }).split("\n").filter(Boolean);
if (!files.length) { console.log("No workflow files."); process.exit(0); }
let parsed;
try {
  parsed = JSON.parse(execFileSync("ruby", [process.argv[2], ...files], { encoding: "utf8" }));
} catch (e) {
  console.error(`ruby could not run (${e.code ?? e.message}): install it (macOS has /usr/bin/ruby; Debian/Ubuntu: sudo apt install ruby). The YAML check is not skipped.`);
  process.exit(1);
}
const errors = [];
const BRANCH_REFS = new Set(["main", "master", "HEAD", "latest"]);
for (const f of files) {
  const bad = (msg) => errors.push(`${f}: ${msg}`);
  const r = parsed[f];
  if (r.error) { bad(`not valid YAML (${r.error})`); continue; }
  const w = r.doc;
  if (!w || typeof w !== "object" || Array.isArray(w)) { bad("not a YAML mapping"); continue; }
  const on = w.on ?? w.true;
  if (on == null) { bad("no trigger (on:)"); continue; }
  const triggers = typeof on === "string" ? [on] : Array.isArray(on) ? on : Object.keys(on);
  if (triggers.includes("pull_request_target")) bad("pull_request_target runs PR code with the repo's secrets: use pull_request");
  if (triggers.includes("pull_request") && /\$\{\{\s*secrets\./.test(JSON.stringify(w))) bad("runs on pull_request and reads a secret");
  const jobs = w.jobs;
  if (!jobs || typeof jobs !== "object" || !Object.keys(jobs).length) { bad("no jobs"); continue; }
  for (const [name, job] of Object.entries(jobs)) {
    if (job?.uses) continue; // a reusable workflow
    if (!job?.["runs-on"]) bad(`job ${name} has no runs-on`);
    if (!Array.isArray(job?.steps) || !job.steps.length) { bad(`job ${name} has no steps`); continue; }
    job.steps.forEach((s, i) => {
      if (typeof s?.uses !== "string" || s.uses.startsWith("./") || s.uses.startsWith("docker://")) return;
      const ref = s.uses.split("@")[1];
      if (!ref) bad(`job ${name} step ${i + 1}: ${s.uses} names no version`);
      else if (BRANCH_REFS.has(ref)) bad(`job ${name} step ${i + 1}: ${s.uses} follows a branch, not a version`);
    });
  }
  console.log(`${f}: triggers ${triggers.join(", ")}; jobs ${Object.keys(jobs).join(", ")}.`);
}
if (errors.length) { for (const e of errors) console.error(e); process.exit(1); }
JS

# Folders are listed as one line. node_modules/ and logs/ are left out (see 7).
state() { git status --porcelain --ignored --untracked-files=normal | grep -vE '^!! (node_modules|logs)/$' ; }

# ---- the steps ----------------------------------------------------------------

state >"$tmp/state-before"

step deps node "$tmp/deps.mjs"
if [ "${results[0]}" != PASS ]; then
  summary
  exit 1
fi

step syntax bash "$tmp/syntax.sh"
step test bash "$tmp/test.sh" "$tmp/layout.mjs" "$tmp/report.mjs" "$tmp/npm-test.out"
step xml node "$tmp/xml.mjs" "$tmp/fixed-feeds.json"
step config node "$tmp/config.mjs" "$tmp/fixed-feeds.json"
step secrets node "$tmp/secrets.mjs"
step workflows node "$tmp/workflows.mjs" "$tmp/yaml2json.rb"

state >"$tmp/state-after"
step clean bash -c 'if diff "$1" "$2"; then echo "No step wrote into the worktree (node_modules/ and logs/ left out)."; else echo "A step changed the worktree (< before, > after)."; exit 1; fi' _ \
  "$tmp/state-before" "$tmp/state-after"

summary
exit $?
