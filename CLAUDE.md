# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

MusicL Playlist Updater is an automated RSS feed monitoring and musicL (podcast) playlist generation system. It watches RSS feeds for new episodes and generates musicL-compliant XML playlists with Podcasting 2.0 features (remote items, Lightning Network value tags). Playlists are synced to a separate GitHub repo (`chadf-musicl-playlists`) via the GitHub API.

## Commands

```bash
# Development
npm run dev              # Watch mode with auto-reload
npm start                # Show CLI help
npm test                 # Run tests (Node test runner for src/**/*.test.js)
bash checks.sh           # The review gate's checks (offline, about 2 s); CI runs it on every PR. See "Review gate"

# CLI operations
npm start start          # Start the automatic monitor/scheduler
npm start status         # Check system status
npm start discover       # Discover playlists in target repo's docs folder
npm start list-feeds     # List configured feeds
npm start check-feed <id>  # Manual check single feed
npm start add-feed <name> <url>  # Add new RSS feed

# Playlist generation (standalone scripts)
npm run update           # Update playlists (music-playlist-updater.js)
npm run update-all       # Update all playlists
npm run build            # Build playlists (build-music-playlist.js)
npm run rebuild          # Rebuild all playlists

# Community podcastL playlist aggregator (optional; runs automatically in daily CI)
npm run create-localbitcoins-playlists            # Regenerate + publish now (only if the playlist XML changed)
node scripts/create-localbitcoins-community-playlists.js --dry-run   # Preview XML to stdout

# Small Group Shows podcastL playlist (optional; runs automatically in daily CI)
npm run create-smallgroup-playlist                # Regenerate + publish now (only if the playlist XML changed)
node scripts/create-smallgroup-playlist.js --dry-run   # Preview XML to stdout

# PodPing through the msp-podping-service pusher (needs PODPING_ENDPOINT_URL + PODPING_BEARER_TOKEN)
npm run test-podping -- <feed-url> --medium musicL   # Queue only (no_broadcast); add --broadcast to send to Hive

# Daily update (used by GitHub Actions CI)
node scripts/daily-update.js
```

## Architecture

### Entry Point & CLI

`src/index.js` - Contains `MusicLPlaylistUpdater` class and CLI dispatch (`process.argv` switch). All CLI commands route through this file. The `check-feed` command uses `RSSPlaylistGenerator` (same as daily CI) to ensure consistent remoteItem-only output.

### Three Operating Modes

Set in `src/config/feeds.json` under `settings.monitorMode`:

- **`rss`** - Monitor RSS feeds directly, detect new episodes by GUID comparison
- **`playlist`** - Monitor existing GitHub playlists for changes using ETags
- **`rss-to-playlist`** (current production mode) - Parse RSS feeds, extract `podcast:valueTimeSplit` / `podcast:remoteItem` tags from raw XML, generate remoteItem-only musicL playlists

All modes generate the same **remoteItem-only** playlist format (no full-items code path exists).

### Core Services (`src/services/`)

- **`Scheduler.js`** - Cron-based job orchestration via `node-cron`. Creates per-feed jobs based on `checkIntervalMinutes`. Delegates to the appropriate service based on `monitorMode`.
- **`RSSMonitor.js`** - Parses RSS with Podcasting 2.0 custom fields (`podcast:remoteItem`, `podcast:value`). Detects new episodes by comparing GUIDs against `lastEpisodeGuid`. Reads/writes `feeds.json` directly.
- **`RSSPlaylistGenerator.js`** - The main playlist generator. Used by both `rss-to-playlist` mode and `check-feed` CLI command. Fetches raw RSS XML and uses regex to extract `feedGuid`/`itemGuid` pairs from `podcast:valueTimeSplit` tags in document order. Merges with existing playlist content from GitHub. Always generates remoteItem-only format with `podcast:txt purpose="episode"` markers. Each playlist names ChadF's publisher feed (`PUBLISHER_FEED`: `docs/chadf-musicl-publisher.xml` in the playlists repo) in a `<podcast:publisher>` block right before `<podcast:medium>`, with `rel="curator"` (the role; the publisher feed's entry says the same, podcast-namespace PR #793). The publisher feed lists the playlist, and the spec trusts the link only when it goes both ways, so a hand edit to a published playlist does not survive a rebuild; the template must carry it. The back-link has no `itemGuid`, so the existing-item scan does not take it as a track. Title, description and author are decoded and then escaped (a bare `&` in MMM's title made the playlist invalid XML; a title read back from a published file is already escaped). The URLs (`<link>`, source-feed, `<url>`) are raw values, so they are escaped once; until 2026-11-28 they were written as they were, and one `&` in a show's link made the playlist invalid XML. Track guids that a regex read out of the raw RSS or the published file are XML text already: `remoteItemLine` writes them through `escapeXmlKeepingEntities` (`src/utils/xml.js`), which escapes only a bare `&`, `<` and `"`, so a valid value is written byte for byte and still matches its copy in the feed. **Preserved tracks** (issue #17): a published track that is not in the RSS pairs stays only when its episode has left the feed. It stays under the episode marker it was published under, and those episodes come after the feed's own, in the published order; a track under no marker goes under `Preserved Tracks`. For an episode the feed still lists, the feed decides: a track the show took out of it is removed (Chad, 2026-11-17). The marker title is matched as written, not trimmed (flowgnar has `" Toothy Knife Fight"`). Before the fix, preserved tracks were counted as kept but never written, and on 2026-10-24 a build that found no RSS pairs pushed `flowgnar-music-playlist` with 0 of its 256 tracks. So the build publishes nothing and returns `success: false` when the raw RSS cannot be fetched, or when it lists no `valueTimeSplit` track while the published playlist has tracks (`daily-update.js` then counts the feed as failed). **`feedUrl` on each track** (Chad, 2026-12-14: an app need not look the album up): `addFeedUrls` runs after the merge and writes `feedGuid`, `feedUrl`, `itemGuid` in that order. The URL comes from the source show's own remoteItem for that feedGuid (`feedUrlsByGuid`, `feedUrl` or `feedURL`), else from `FeedUrlResolver`, else from the published playlist, so a lookup outage keeps the URLs a line had. A track with no URL keeps its old line, feedGuid only, byte for byte; a missing URL never drops a song or fails a build. URLs are kept raw and written with `escapeXml`, never `escapeXmlKeepingEntities`: a raw `>` would hide the line from the next rebuild's `<podcast:remoteItem[^>]*\/>` scan. The lookup runs only when the config sets `lookupFeedUrls` (daily-update and the CLI do), so tests never reach the network. The legacy fallback in `generateMusicLXML` (no tracks passed) still writes `feedURL`; production never takes it, and `checks.sh` pins it.
- **`src/config/movedSongs.js`** - The checked table of songs that old shows name by a feed GUID their album no longer has, so an app cannot find them (44 rows for 40 songs, 24 old GUIDs, 2026-12-20). `currentFeedGuid(feedGuid, itemGuid)` gives the album's current GUID; `RSSPlaylistGenerator` calls it on each pair of the raw RSS and of the published playlist, and `CommunityPlaylistAggregator` on each boost and published entry, so no build writes the old GUID again. Chad, 2026-12-21: the playlists are archival, so update them where we can prove it. **It decides which artist an app pays**: a row is per song, never for a whole old GUID, and the file's header names the three proofs a new row needs, and a PR that adds a row gives them in its body (the tests check only the form). The candidates came from https://musicindex.org/?browse=guid-pairs; nothing reads that page at run time. The same song in two episodes is two plays, not a double: a show playlist lists every play (358cd67), and Greatest Hits counts them. Only Greatest Hits and the community playlist hold one entry per song, and there the old and the new GUID become one.
- **`FeedUrlResolver.js`** - feedGuid → feed URL through boostmebitch's keyless `POST https://www.boostmebitch.com/api/by-guid/batch` (`{guids}` → `{podcasts: {guid: record|null}}`, Podcast Index behind BMB's index; 100 guids a request, 30 requests a minute per address). One resolver serves every playlist of a run and asks each feed once: null (PI has no such feed) is cached, a guid left out of the answer is not. Requests go one at a time, 2.1 s apart; a 429 is waited out once (Retry-After, at most 65 s); any other failure stops the lookups for the run. It follows no redirect (a 307 would send the body on) and reads at most 10 MB. Never throws. `cleanFeedUrl` percent-encodes what is not legal in a URL and keeps an existing `%XX`, as `encode_url` in chadf-musicl-playlists does: PI lists MSP feeds with spaces in the path. The first version refused such a URL, and 71 of the first 100 HGH albums with no URL had one (2026-12-14). On 2026-12-14 a local HGH build put a URL on 1,922 of 1,995 songs (7 requests, about 14 s); the file went from 262,518 to 429,959 bytes. The other 73 songs are from 45 albums with no URL in the answer.
- **`PlaylistUpdater.js`** - Legacy service, no longer used by any active code path. Kept for reference only.
- **`GitHubSync.js`** - GitHub Contents API integration. Handles file read/write/list operations on the target repo. Also parses `FEEDS.md` from the target repo to discover which playlists to manage, and parses playlist XML to extract `podcast:txt purpose="source-feed"` URLs. `parsePlaylistXML` decodes the source-feed and image URLs it reads, because the generator escapes them and the source-feed URL is the next build's fetch target.
- **`PlaylistDiscovery.js`** - Discovers playlists by listing XML files in the target repo's `/docs` folder via GitHub API.
- **`PlaylistMonitor.js`** - Monitors playlist changes from GitHub using ETags (used in `playlist` mode).
- **`PodPing.js`** - Sends PodPings through the msp-podping-service pusher (ChadFarrow/msp-podping-service: Caddy bearer auth in front of podping-hivepinger, which writes PodPing 1.1, batches, dedups and broadcasts to Hive): `GET $PODPING_ENDPOINT_URL?url=…&reason=…&medium=…` with `Authorization: Bearer $PODPING_BEARER_TOKEN`, the same request MSP sends. musicL playlists ping as `medium=musicL` under the `refs/heads/<branch>` URL that Podcast Index and the publisher feed list (`podpingFeedUrl`). Before 2026-10-23 it signed Hive ops itself with custom_json id `podping` and `reasons`/`urls`, which no PodPing schema accepts, so no reader ever acted on one. Never throws; never logs the token.
- **`PodcastIndexNotify.js`** - After each push, calls PI's keyless `/hub/pubnotify?id=<piFeedId>` so PI re-crawls the playlist. By feed ID, never by URL: PI holds these feeds as `.../refs/heads/main/docs/...`, and a URL PI lacks may be added as a new feed. Never throws.

### Data Flow (rss-to-playlist mode)

```
RSS Feed → RSSPlaylistGenerator.checkFeedForUpdates()
         → RSSPlaylistGenerator.generatePlaylistFromRSS()
           → Fetch raw RSS XML + parse with rss-parser
           → Extract feedGuid/itemGuid pairs from valueTimeSplit tags
           → Merge with existing playlist from GitHub (GitHubSync.getFileContent)
           → addFeedUrls: feedUrl from the show's remoteItem, else FeedUrlResolver (BMB by-guid batch), else the published line
           → Generate musicL XML with podcast:remoteItem entries
           → Save locally to ./playlists/{playlistId}.xml
           → GitHubSync.updateFile() to target repo docs/{playlistId}.xml
           → notifyPodcastIndex(piFeedId) — PI /hub/pubnotify, when the feed has a piFeedId
           → PodPing.sendNotification(refs/heads URL, musicL) → msp-podping-service pusher → Hive
```

### Daily Update Script

`scripts/daily-update.js` - Used by GitHub Actions CI. Loads feeds from `FEEDS.md` in the target repo (with fallback to `feeds.json`), checks each for updates, generates playlists, and saves updated config. This is the primary production entry point.

**Transient error tolerance**: Each feed's check/generation runs inside `withRetry` (`src/utils/retry.js`) — up to 2 retries, 10s apart. 403/404 access errors are not retried (treated as non-fatal skips). The run exits 0 as long as at least one feed processed cleanly; feeds that still fail after retries emit `::warning::` annotations on the Actions run instead of failing it. Exit 1 only when every feed errors or a fatal error occurs (unreadable config, etc.). Design doc: `docs/superpowers/specs/2026-07-03-transient-feed-error-tolerance-design.md`.

**Community playlist aggregator**: After the RSS feed loop, `daily-update.js` also runs `CommunityPlaylistAggregator` (`src/services/CommunityPlaylistAggregator.js`) as one extra step under the same non-fatal policy — so the community playlist refreshes automatically with the daily CI run; no manual invocation is needed. Unlike the RSS feeds, it is a *directory aggregator*: it pulls many shows' episodes from the `localbitcoiners.com/api/community-boosts` JSON API into a single **`podcastL`** playlist (`docs/localbitcoins-community-playlists.xml`), grow-only via merge with the existing file, with a stable hardcoded `<podcast:guid>`. Like the Small Group step, it pushes only when the built XML differs from the published file apart from `<pubDate>`/`<lastBuildDate>` (`sameApartFromBuildDates`, `src/utils/xml.js`); before 2026-10-23 it committed on every run. `FEEDS.md` lists it under podcastL for reference, but the RSS loop never takes it (see the ID filter below). It writes no `source-feed` tag: the API is not a feed, and boostmebitch downloads that URL — 4.3 MB of JSON — as the playlist's source show. Run standalone (optional, for an off-schedule refresh) via `npm run create-localbitcoins-playlists`; `--dry-run` prints XML to stdout (winston logs go to stderr, so `--dry-run > file.xml` captures clean XML). For local publishes the CLI wrapper auto-borrows a token from an authenticated `gh` CLI when `GITHUB_TOKEN` is unset (CI always sets it from `secrets.TOKEN`). Guide: `LOCALBITCOINERS-COMMUNITY-PLAYLIST.md`.

**Small Group Shows aggregator**: After the community playlist, `daily-update.js` runs `SmallGroupPlaylistAggregator` (`src/services/SmallGroupPlaylistAggregator.js`), which builds one flat **`podcastL`** playlist (`docs/smallgroup-shows-playlist.xml`) of the latest 10 episodes from every show listed on https://smallgroupscoop.com/shows/, newest first across all shows. It's rolling, not grow-only: each show's oldest episode drops out as new ones come in. The show list is read from that page every run, and shows that join or leave are picked up automatically. The site publishes no feed URLs, so feeds come from the verified `KNOWN_FEEDS` map in the service (add a show there if discovery picks the wrong feed), from the run state, or from best-effort discovery through the show's own site. Run state (episode dates and each show's feed) lives in the target repo at `state/smallgroup-shows-playlist.json`, outside `docs/`. The state is what lets a show whose feed is down keep its previous episodes, and what lets a broken shows page fall back to the last known list. The step only pushes when the built XML differs from the published file apart from its two build dates, so a channel change (artwork) ships without a new episode. It sends no PodPing (`SEND_PODPING = false`) while the playlist is kept out of Podcast Index, since a PodPing reader may add a feed it does not know. It has no outer retry, because each feed is already retried. Stale, skipped, and newly discovered shows surface as `::warning::`/`::notice::` annotations. `FEEDS.md` lists it under podcastL, but the RSS loop never takes it (ID filter below). It writes no `source-feed` tag — never add one: it would name a web page, which boostmebitch downloads as the playlist's source show. HTML is parsed with regexes: **don't add cheerio** while CI runs Node 18, because the locked cheerio needs Node ≥20.18.1 and `daily-update.js` imports every aggregator when it loads. Feed URL: `https://raw.githubusercontent.com/ChadFarrow/chadf-musicl-playlists/main/docs/smallgroup-shows-playlist.xml`. Guide: `SMALLGROUP-SHOWS-PLAYLIST.md`. Design: `docs/superpowers/specs/2026-10-23-smallgroup-shows-playlist-design.md`.

## Configuration

**Feed Config**: `src/config/feeds.json`
- `rssFeeds[]` - Array of feed objects with `id`, `rssUrl`, `playlistId`, `playlistGuid`, `checkIntervalMinutes`, `lastEpisodeGuid`, `lastChecked`, and playlist metadata. `playlistGuid` is the playlist's `<podcast:guid>`, its identity in Podcast Index, favorites and boostagrams — never change one. Each existing entry holds the guid Podcast Index has for that feed; until 2026-10-23 the generator minted a new guid on every build. `stablePlaylistGuid` (`RSSPlaylistGenerator.js`) picks it: configured, else the published file's, else a new one, and the generator writes the result back to the feed config so `feeds.json` keeps it. `piFeedId` is the playlist's Podcast Index feed ID, used to notify PI after a push; leave it out for a feed PI does not hold
- `playlists[]` - Used in `playlist` monitor mode
- `settings.monitorMode` - Determines which service handles updates (`rss`, `playlist`, or `rss-to-playlist`)
- `settings.productionMode` - Production flag

**Config Loading Order**: Environment variables → `./config.json` → hardcoded defaults → `src/config/feeds.json` for feed/monitor settings

**Environment Variables** (see `env.example`). In CI, `daily-feed-update.yml` maps the repo secrets `TOKEN` → `GITHUB_TOKEN`, `PODPING_ENDPOINT_URL` and `PODPING_BEARER_TOKEN`; the `HIVE_USERNAME`/`HIVE_POSTING_KEY` secrets are no longer read (since 2026-10-23):
- `GITHUB_TOKEN` - GitHub API access for the target playlist repo
- `GITHUB_REPO_OWNER`, `GITHUB_REPO_NAME` - Target repo (`ChadFarrow/chadf-musicl-playlists`)
- `PODPING_ENDPOINT_URL`, `PODPING_BEARER_TOKEN` - the msp-podping-service pusher URL (trailing slash) and its bearer token (`PODPING_SHARED_SECRET` on Railway). Test with `npm run test-podping -- <feed-url> --medium musicL`, which only queues (`no_broadcast`) unless given `--broadcast`
- `CHECK_INTERVAL_MINUTES` - Default check frequency (30)
- `LOG_LEVEL` - Winston log level (`error`, `warn`, `info`, `debug`)
- `FORCE_UPDATE` - Skip GUID comparison, regenerate all playlists

## Key Details

- ES Module project (`"type": "module"`) requiring Node >= 18.0.0
- **One User-Agent for every request**: `USER_AGENT` in `src/utils/userAgent.js`, `musicL-playlist-updater/<package.json version> (+https://github.com/ChadFarrow/musicL-playlist-updater)`. Every axios call, every `rss-parser` (`headers` option; its default is `rss-parser`) and every `fetch` uses it: the feeds, the GitHub API, PI pubnotify, the PodPing pusher, the LocalBitcoiners API, the Small Group pages and the BMB feed URL lookup. No email, no browser imitation. Until 2026-11-27 the app sent `musicl-playlist-updater`, a `Mozilla/5.0 (compatible; …)` string (both aggregators; no recorded reason), and the `rss-parser`/`axios` defaults; every host took the new name in a probe that day. A new request site imports the constant; `src/utils/userAgent.test.js` pins its form
- Tests use the Node built-in test runner (`npm test` runs `src/**/*.test.js`), one file beside each module it pins: `src/utils/retry.test.js`, `src/utils/userAgent.test.js` (form, version, link), `src/utils/xml.test.js` (incl. `sameApartFromBuildDates` and `escapeXmlKeepingEntities`), `src/services/xmlEscaping.test.js` (all five special characters in every value of the three generators, read back with sax; the discovery reads the URLs back; a rebuild escapes once), `src/services/RSSPlaylistGenerator.test.js` (stable `playlistGuid`, the publisher back-link through repeated rebuilds, `&` escaped once, preserved tracks under their episode, tracks a show removed, and no push without usable raw RSS; `feedUrl`: the exact line with and without one, the show's URL before the lookup, three rebuilds the same, a lookup outage keeps every track and the published URLs, preserved tracks get one), `src/services/FeedUrlResolver.test.js` (batches of 100, the per-run cache, 429, outage, spacing, `cleanFeedUrl`, the real POST to a local port), `src/config/movedSongs.test.js` (the form of the table, and an unproven song under an old GUID stays as it is), `src/services/PodcastIndexNotify.test.js` (pubnotify by `piFeedId`), `src/services/PodPing.test.js` (the pusher request, `musicL` + refs/heads URL), `src/services/CommunityPlaylistAggregator.test.js` (no push when only dates change, no `source-feed`), `src/services/SmallGroupPlaylistAggregator.test.js`, and `src/services/GitHubSync.test.js` (`parseFeedsMarkdown` on the real FEEDS.md). Network calls are injected or stubbed; a test never reaches GitHub, PI or the pusher. A test that builds a playlist serves the raw RSS from a local port, because a build that cannot read it publishes nothing
- `node_modules/` is gitignored and not tracked. It was committed from the first commit (2025-09-05) until 2026-11-16, so a checkout that deleted or reinstalled it showed thousands of changes. Run `npm ci` before a local run; the daily workflow runs `npm ci` itself
- `@hiveio/dhive` is no longer imported anywhere (PodPing goes through the pusher since 2026-10-23). It is still in `package.json`; removing it (with `package-lock.json`) is its own change
- Playlists output locally to `./playlists/{playlistId}.xml` (gitignored), then synced to target repo `docs/` via GitHub Contents API
- The `playlists/` directory is a local temp workspace only — playlist XML files are NOT tracked in this repo, they live exclusively in the target repo (`chadf-musicl-playlists/docs/`)
- Only `feeds.json` changes are git-committed in CI; playlist XML files are pushed to the separate target repo via API
- Logs written to `./logs/combined.log` and `./logs/error.log` (Winston); `logs/` is gitignored (both files are untracked). The Winston console transport routes **all** levels to **stderr**, leaving stdout for actual program output (e.g. `--dry-run` XML) and GitHub Actions workflow commands (`::warning::` via direct `console.log`)
- GitHub Actions workflow (`.github/workflows/daily-feed-update.yml`) is scheduled daily at 7 AM UTC (2 AM EST), but GitHub starts it hours late: 11:23–14:21 UTC for the 8 runs of 2026-10-16 to 2026-10-23. `workflow_dispatch` runs it now; `force_update=true` rebuilds and pushes every musicL playlist (one commit, one PI notify and one PodPing each)
- RSSMonitor normalizes both `feeds` and `rssFeeds` keys in config
- Generated playlists use `<podcast:medium>musicL</podcast:medium>` and group tracks by episode using `<podcast:txt purpose="episode">` markers
- The `FEEDS.md` file in the target repo serves as the source of truth for which **musicL** playlists to manage (the podcastL entries it lists are dropped by `parseFeedsMarkdown`'s ID filter and run as their own steps); `feeds.json` is the fallback

## Adding a New Feed

When adding a new feed, three things must be done for the daily CI to pick it up:

1. **Add feed entry to `src/config/feeds.json`** — with `rssUrl`, `playlistId`, playlist metadata, and `lastEpisodeGuid: null`. Leave `playlistGuid` out: the first build keeps the seed playlist's `<podcast:guid>` (or mints one) and saves it. Or set it to the seed's guid, so the publisher feed entry and the first build cannot disagree (done for `OBSH-music-playlist`, 2026-11-23). Add `piFeedId` once the feed is in Podcast Index; until then the build sends no pubnotify, and the `piFeedId` test accepts a feed without one
2. **Add entry to `FEEDS.md` in the target repo** (`chadf-musicl-playlists`) — the daily script reads this as the source of truth. **`parseFeedsMarkdown` (`GitHubSync.js`) keeps only IDs that contain `-music-playlist`, `-muic-playlist` or `-musicl-`**; any other ID (the podcastL playlists) is dropped without a log line
3. **Seed an initial playlist XML in the target repo** (`docs/{playlistId}.xml`) — the daily script's `discoverPlaylists()` only matches feeds that already have an XML file in `docs/`, and it requires a `<podcast:txt purpose="source-feed">` tag in the XML to extract the RSS URL. Without this, the feed silently gets skipped even if it's in `FEEDS.md`

**Important**: Use `npm start check-feed <id>` (with GitHub sync enabled) or the daily CI with `FORCE_UPDATE=true` to generate the seed playlist. Both use `RSSPlaylistGenerator` which always produces the correct remoteItem-only format. Never manually create seed playlists with `<item>` tags — there is no full-items code path and the system only extracts `<podcast:remoteItem>` entries from existing playlists.

## Review gate

**`checks.sh` gates every agent merge** (vibe-kit skill `review-gate`; the gate runs the copy on
`main`). Its steps: `deps` (Node 24, `node_modules` against `package-lock.json`), `syntax`
(`node --check` on every tracked `.js`, `bash -n` on every `.sh`; no script is run), `test` (`npm test`;
it fails on a tracked `*.test.js` that the sh-expanded `src/**/*.test.js` misses, on 0 tests, and on
any fail, skip, todo or cancel: no test here needs the network or a key), `xml` (every tracked `.xml`
is well-formed with sax, the parser xml2js uses, and in the form of its medium; then a playlist that
`generateMusicLXML` and both podcastL aggregators build in process from text with `& < > " '`:
well-formed, remoteItem-only, the text back as written, the publisher back-link right before
`<podcast:medium>`, and no source-feed in a podcastL playlist; then a playlist that `generateMusicLXML`
builds from the fixed feed config below, with `&` and `'` in `rssUrl`, `playlistImageUrl` and the show
link: well-formed, and `<link>`, the source-feed text, `<image><url>` and the track's `feedURL` back as
written), `config` (every tracked JSON parses; in `src/config/feeds.json` the ids, playlistIds and UUID
`playlistGuid`s are unique, `piFeedId` is a positive integer, and `rssUrl` and `playlistImageUrl` are
http(s) URLs with no space and no `< > "`; `&` and `'` pass since 2026-11-29; the same check runs on two
fixed configs in `checks.sh`: the one with `&` and `'` in its URLs must pass, and each case of the other
must give exactly the one problem it names, with a case of its own for a space, `<`, `>` and `"` in
each URL), `secrets` (a secret name in
`config*.json`, `src/config/*.json` and `env.example` (and any tracked `.env*` file) holds `""` or a
`your_*_here` placeholder only; no GitHub token, nsec, PEM key, Hive WIF key or literal PI key in any
tracked text file; it prints names, never values), `workflows` (YAML parses with ruby's Psych; jobs
and steps; each `uses:` names a version, not a branch; no `pull_request_target`; no secret in a
`pull_request` workflow) and `clean` (no step writes into the worktree; `logs/` is left out, because
`src/utils/logger.js` makes it on import). About 2 s, warm or on a first run. On macOS it blocks
outbound traffic **and DNS** with `sandbox-exec`, and it unsets the GitHub, pusher, Hive and PI names,
`FORCE_UPDATE` and every `GIT_*` variable. It never runs a script that fetches a feed or writes to
GitHub: `scripts/daily-update.js`, `npm run update`/`build`, the `update-*-rss.js` scripts, the two
aggregator wrappers, `test-podping`, `check-feed` and the old sandbox scripts (they write
`test-playlists/` and `data/`). `test-playlists/HGH-music-playlist-TEST.xml` is a 2025-09 fixture in
the legacy `<item>` form; the `xml` step names it and checks only its form, so any other musicL file
with an `<item>` fails. `.github/workflows/checks.yml` runs the same file on every PR to `main` and
to `ui-batch`. A new worktree needs `npm ci` before the gate, and the machine needs Node 24 and
`ruby` on `PATH` (macOS has `/usr/bin/ruby`, and the GitHub runner has ruby). The Ubuntu sandbox
had Node 22 and no ruby on 2026-11-28; on 2026-12-10 it had Node 24.22.3 and `/usr/bin/ruby`, and the
gate passed there.

**The scheduled job does not wait for the gate.** It never runs `checks.sh`, and `checks.yml` runs on
`pull_request` only, so the bot's daily push of `src/config/feeds.json` to `main` starts no check.
`main` has no branch protection: do not make the check a required one, or the bot's push fails.
`checks.sh` reads `feeds.json` only for its form, never its dates or last-episode guids. A bot commit
that adds a feed from `FEEDS.md` with an `&` or a `'` in its `rssUrl` passes the `config` step. Until
2026-11-29 it failed there (Chad: "relax the & rule", then "musicl ': allow"): the rule dated from
before #25 (2026-11-28), when `generateMusicLXML` wrote `rssUrl`, `playlistImageUrl` and the show's own
`<link>` without escaping. Both are legal in a URL, and `escapeXml` writes them as `&amp;` and
`&apos;`. A space, `<`, `>` or `"` in either URL still fails the step: none of them is legal in a URL.

**A merge to `main` is a production change.** The next scheduled run (07:00 UTC, which GitHub starts
hours late) or a `workflow_dispatch` runs the merged code with the `TOKEN` secret: it rewrites the
musicL playlists in `ChadFarrow/chadf-musicl-playlists`, notifies Podcast Index and sends PodPings to
Hive, and nobody reviews that run. So these are on the approver's escalate list, even when the route
sets no flag:

- `.github/workflows/`: the schedule, the secrets the job gets and its push to `main` (the route sets
  the `deploy` flag).
- A hand edit of `src/config/feeds.json`: a new `rssUrl` is a new fetch target, and a `playlistGuid`
  is a playlist's identity in Podcast Index (never change one, #7).
- `PUBLISHER_FEED`, the `<podcast:guid>` constants of the two aggregators, and `piFeedId` values.
- `package.json` and `package-lock.json`: the job runs `npm ci` with install scripts.
- `checks.sh`, `checks.yml` and the `review-routes` block below.

**The code that the daily job runs merges on APPROVE** (Chad, 2026-11-29: "let the gate merge it").
`scripts/daily-update.js` and the code it calls (the generator, the two aggregators, `GitHubSync.js`,
`PodPing.js`, `PodcastIndexNotify.js`) left the list above on that day: PR #25 was escalated with no
defect, only because of that item. The constants and values in the list stay on it, although they live
in that code. The approver's own list (`vibe-kit/agents/approver.md`) still escalates workflows,
dependencies, schemas and `checks.sh`. That code decides what gets published and when a build refuses,
so the reviewers demand two things of a change to it, and report each missing one as a finding that
the builder fixes:

- A test that pins the generated XML: the same bytes for today's values, or a test of the intended
  change. `generateMusicLXML writes a value with no special character as it is` in
  `src/services/xmlEscaping.test.js` pins the URL lines this way.
- The guard that a build with 0 tracks never publishes, with its tests passing: `a raw RSS that lists
  no tracks at all publishes nothing` and `a failed raw-RSS fetch publishes nothing` in
  `src/services/RSSPlaylistGenerator.test.js`. On 2026-10-24 a build that found no RSS pairs pushed
  `flowgnar-music-playlist` with 0 of its 256 tracks (#19).

Hot spots in `git log` (the bot's `Auto-update` commits left out): `RSSPlaylistGenerator.js` (the
stable guid #7, the publisher back-link #16, preserved tracks #19, `&` escaped once),
`SmallGroupPlaylistAggregator.js` (#4, #5, #14), `CommunityPlaylistAggregator.js` (no source-feed
#11, push only on a change #10), `scripts/daily-update.js`, and `PodcastIndexNotify.js` and
`PodPing.js` (#8, #9).

`route.mjs` reads this block from `main` only, on top of vibe-kit's path-word defaults. The defaults
already send `.github/workflows/`, `package.json`, `.env`, `env.example`, `src/config/feeds*.json`,
`src/utils/xml.js`, every `.xml`, and names with `rss`, `feed` or `podping` (`update-*-rss.js`,
`pull-github-feeds.js`, `scripts/test-podping.js`) to reviewer-security. They miss the rest of this
repo, because a camelCase name splits into other words (`RSSPlaylistGenerator.js` gives `rssplaylist`,
`PodPing.js` gives `pod` and `ping`): `music-playlist-updater.js`, `scripts/daily-update.js`,
`config-production.json`, `GitHubSync.js` and most services. The block adds every file that fetches a
feed or a page, writes playlist XML, holds the GitHub token, sends a PodPing or a PI notify, the
config, env and `.gitignore` files (`.gitignore` keeps `config.json`, `.env` and `.env.local` out of git), the
playlist XML (V4V value blocks, the publisher feed) and the gate's own input. It has no ui or ux key:
the repo has no page or template.

```review-routes
{
  "security": [
    ".github/workflows/**", "checks.sh",
    "src/index.js", "src/config/**", "config*.json", ".env*", "env.example", ".gitignore",
    "src/services/RSSPlaylistGenerator.js", "src/services/RSSMonitor.js",
    "src/services/SmallGroupPlaylistAggregator.js", "src/services/CommunityPlaylistAggregator.js",
    "src/services/PlaylistUpdater.js", "src/services/PodcastIndexNotify.js", "src/services/PodPing.js",
    "src/services/GitHubSync.js", "src/services/PlaylistDiscovery.js", "src/services/PlaylistMonitor.js",
    "src/utils/xml.js", "scripts/**",
    "add-*.js", "build-*.js", "create-*.js", "download-*.js", "move-*.js", "music-*.js",
    "pull-*.js", "restore-*.js", "setup-*.js", "test-*.js", "update-*.js",
    "*.xml"
  ]
}
```
