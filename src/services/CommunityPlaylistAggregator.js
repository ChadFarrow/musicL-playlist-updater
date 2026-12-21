import axios from 'axios';
import { writeFileSync, existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import { logger } from '../utils/logger.js';
import { withRetry } from '../utils/retry.js';
import { escapeXml, extractRemoteItems, sameApartFromBuildDates } from '../utils/xml.js';
import { USER_AGENT } from '../utils/userAgent.js';
import { currentFeedGuid } from '../config/movedSongs.js';

/**
 * Aggregate the podcast episodes surfaced at localbitcoiners.com/feeds into ONE
 * Podcasting 2.0 `podcastL` playlist (the spoken-word / list-medium analog of
 * the `musicL` playlists this repo generates from RSS feeds).
 *
 * Unlike RSSPlaylistGenerator (one source RSS feed -> one playlist), this pulls
 * from the site's community-boosts JSON API. localbitcoiners.com/feeds is a JS
 * app: its static HTML carries no feed data, but its "Podcast Boosts" tab reads
 * a pre-computed snapshot from /api/community-boosts. Each entry in `boosts[]`
 * carries `podcast_guid` (-> feedGuid) and `item_guid` (-> itemGuid), which is
 * exactly what a remoteItem needs.
 *
 * The generated file is published to the target repo as
 * docs/localbitcoins-community-playlists.xml, alongside the musicL playlists.
 *
 * Output format mirrors RSSPlaylistGenerator.generateMusicLXML() (same channel
 * shape, same 6-space self-closing <podcast:remoteItem> lines), with two
 * differences: <podcast:medium> is `podcastL`, and there is no episode grouping
 * (the JSON has no per-episode titles), so it is a flat remoteItem-only list.
 */

const DEFAULT_API_URL = 'https://localbitcoiners.com/api/community-boosts';
const DEFAULT_PLAYLIST_ID = 'localbitcoins-community-playlists';
const PLAYLIST_TITLE = 'LocalBitcoiners Community Playlist';
const PLAYLIST_AUTHOR = 'ChadF';
const PLAYLIST_LINK = 'https://localbitcoiners.com/feeds';
const PLAYLIST_DESCRIPTION =
  'A podcastL playlist aggregating podcast episodes the Local Bitcoiners community has boosted, sourced from localbitcoiners.com/feeds.';
// Stable identity across runs. A remotely-published feed must keep the same
// <podcast:guid> every time it is regenerated, so this is hardcoded (never
// randomized per run).
const PLAYLIST_GUID = 'd3f1a5e0-9c4b-4e7a-8f2d-6b1c0a9e5d3f';

const FETCH_TIMEOUT_MS = 30000;
const FETCH_RETRIES = 2;
const FETCH_RETRY_DELAY_MS = 10000;

export class CommunityPlaylistAggregator {
  /**
   * @param {object} config - same shape daily-update.js/scripts build:
   *   { playlistsDir, githubToken, githubRepoOwner, githubRepoName,
   *     githubRepoBranch, enableGitHubSync }
   * @param {object} [opts]
   * @param {string} [opts.apiUrl]     - override the community-boosts API URL
   * @param {string} [opts.outputPath] - override the local output path
   * @param {boolean} [opts.dryRun]    - print XML instead of writing/pushing
   * @param {Function} [opts.get]      - axios.get, injectable for tests
   */
  constructor(config = {}, opts = {}) {
    this.config = config;
    this.apiUrl = opts.apiUrl || DEFAULT_API_URL;
    this.playlistId = DEFAULT_PLAYLIST_ID;
    this.githubPath = `docs/${this.playlistId}.xml`;
    this.outputPath =
      opts.outputPath ||
      join(config.playlistsDir || './playlists', `${this.playlistId}.xml`);
    this.dryRun = Boolean(opts.dryRun);
    this.githubSync = null;
    this.get = opts.get || axios.get;
  }

  async initializeGitHubSync() {
    if (this.config.githubToken && !this.githubSync) {
      const { GitHubSync } = await import('./GitHubSync.js');
      this.githubSync = new GitHubSync(
        this.config.githubToken,
        this.config.githubRepoOwner,
        this.config.githubRepoName,
        this.config.githubRepoBranch
      );
    }
  }

  async generate() {
    logger.info(`Generating "${PLAYLIST_TITLE}" podcastL playlist from ${this.apiUrl}`);

    // 1. Fetch the community-boosts snapshot (transient failures retried).
    const boosts = await withRetry(
      async () => {
        const response = await this.get(this.apiUrl, {
          headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
          timeout: FETCH_TIMEOUT_MS
        });
        const data = response.data;
        const list = Array.isArray(data?.boosts) ? data.boosts : null;
        if (!list) {
          throw new Error('Unexpected API response: no "boosts" array');
        }
        return list;
      },
      {
        retries: FETCH_RETRIES,
        delayMs: FETCH_RETRY_DELAY_MS,
        onRetry: (error, attempt) =>
          logger.warn(`Retry ${attempt}/${FETCH_RETRIES} fetching community-boosts: ${error.message}`)
      }
    );

    logger.info(`Loaded ${boosts.length} boost record(s) from API`);

    // 2. Extract feedGuid/itemGuid pairs, skipping records that can't form a
    //    valid remoteItem (missing podcast_guid or item_guid).
    const fresh = [];
    const seen = new Set();
    let skipped = 0;
    for (const b of boosts) {
      const itemGuid = (b.item_guid || '').trim();
      const feedGuid = currentFeedGuid((b.podcast_guid || '').trim(), itemGuid);
      if (!feedGuid || !itemGuid) {
        skipped++;
        continue;
      }
      const key = `${feedGuid}::${itemGuid}`;
      if (seen.has(key)) continue;
      seen.add(key);
      fresh.push({ feedGuid, itemGuid });
    }
    logger.info(`Extracted ${fresh.length} unique episode(s); skipped ${skipped} record(s) without a usable guid pair`);

    // 3. Merge with the existing published playlist so the rolling snapshot
    //    never shrinks the playlist (grow-only, like RSSPlaylistGenerator).
    let preserved = 0;
    let published = null;
    if (this.config.enableGitHubSync) {
      try {
        await this.initializeGitHubSync();
        if (this.githubSync) {
          published = await this.githubSync.getFileContent(this.githubPath);
          if (published) {
            for (const { feedGuid, itemGuid } of extractRemoteItems(published)) {
              const item = { feedGuid: currentFeedGuid(feedGuid, itemGuid), itemGuid };
              const key = `${item.feedGuid}::${item.itemGuid}`;
              if (seen.has(key)) continue;
              seen.add(key);
              fresh.push(item);
              preserved++;
            }
            logger.info(`Merged ${preserved} previously-published episode(s) not in the current snapshot`);
          }
        }
      } catch (error) {
        logger.debug(`Could not read existing playlist for merge: ${error.message}`);
      }
    }

    if (fresh.length === 0) {
      throw new Error('No usable episodes extracted — nothing to write.');
    }

    // 4. Build the podcastL XML.
    const xml = this.buildPlaylistXml(fresh);

    // 5. Dry-run: print and stop.
    if (this.dryRun) {
      logger.info(`--dry-run: printing XML instead of writing (${fresh.length} episodes)`);
      console.log(xml);
      return { success: true, episodeCount: fresh.length, newCount: fresh.length - preserved, path: null, dryRun: true };
    }

    // 6. Unchanged apart from the two build dates: push nothing. Pushing anyway
    //    made a commit on every run that only moved the dates. A published file
    //    that could not be read (null) is not "unchanged", so it still pushes.
    if (published && sameApartFromBuildDates(published, xml)) {
      logger.info(`No change in ${PLAYLIST_TITLE} (${fresh.length} episodes) — not pushed`);
      return {
        success: true,
        changed: false,
        episodeCount: fresh.length,
        newCount: fresh.length - preserved,
        path: null,
        githubPath: this.githubPath
      };
    }

    // 7. Write local copy.
    this.ensureDirectoryExists(this.config.playlistsDir || './playlists');
    writeFileSync(this.outputPath, xml, 'utf8');
    logger.info(`Wrote local playlist: ${this.outputPath} (${fresh.length} episodes)`);

    // 8. Sync to the target repo.
    if (this.config.enableGitHubSync) {
      await this.initializeGitHubSync();
      if (this.githubSync) {
        const newCount = fresh.length - preserved;
        await this.githubSync.updateFile(
          this.githubPath,
          xml,
          `Auto-update ${PLAYLIST_TITLE} — ${fresh.length} episode(s) (${newCount} from latest snapshot)`
        );
        logger.info(`Synced playlist to GitHub: ${this.githubPath}`);
      } else {
        logger.warn('GitHub sync enabled but no token available; wrote local file only');
      }
    }

    return {
      success: true,
      changed: true,
      episodeCount: fresh.length,
      newCount: fresh.length - preserved,
      path: this.outputPath,
      githubPath: this.githubPath
    };
  }

  // No <podcast:txt purpose="source-feed">: the community-boosts API is not a
  // feed. boostmebitch downloads that tag's URL as the show a playlist was
  // built from, which here meant 4.3 MB of JSON on every page it built.
  buildPlaylistXml(remoteItems) {
    const pubDate = new Date().toUTCString();
    // Escape guid attribute values: some come from the API as permalink URLs
    // containing '&' (e.g. ...?post_type=podcast&p=4712), which would otherwise
    // produce malformed XML.
    const lines = remoteItems.map(
      (it) =>
        `    <podcast:remoteItem feedGuid="${escapeXml(it.feedGuid)}" itemGuid="${escapeXml(it.itemGuid)}"/>`
    );

    return `<rss version="2.0" xmlns:podcast="https://podcastindex.org/namespace/1.0">
  <channel>
    <author>${escapeXml(PLAYLIST_AUTHOR)}</author>
    <title>${escapeXml(PLAYLIST_TITLE)}</title>
    <description>${escapeXml(PLAYLIST_DESCRIPTION)}</description>
    <link>${escapeXml(PLAYLIST_LINK)}</link>
    <language>en</language>
    <pubDate>${pubDate}</pubDate>
    <lastBuildDate>${pubDate}</lastBuildDate>
    <podcast:medium>podcastL</podcast:medium>
    <podcast:guid>${PLAYLIST_GUID}</podcast:guid>
${lines.join('\n')}
  </channel>
</rss>`;
  }

  ensureDirectoryExists(dir) {
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
  }
}
