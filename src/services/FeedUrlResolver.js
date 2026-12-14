import axios from 'axios';
import { logger } from '../utils/logger.js';
import { USER_AGENT } from '../utils/userAgent.js';

/**
 * Finds the feed URL of a song's album by its feedGuid, so a playlist line can
 * carry the optional `feedUrl` of <podcast:remoteItem> and an app does not have
 * to look it up (Chad, 2026-12-14).
 *
 * The lookup is boostmebitch's batch route: Podcast Index's podcasts/byguid
 * behind BMB's own index, with no key, 100 guids a request
 * (boostmebitch app/api/by-guid/batch/route.ts, MAX_BATCH in lib/pi-batch.ts).
 * The answer is `{ podcasts: { [guid]: record | null } }`: null means Podcast
 * Index holds no such feed; a guid left out means nobody could ask. Only the
 * first is cached, so a feed left out is asked again by the next playlist of
 * the run, and on the next run.
 *
 * The route allows 30 requests a minute from one address (a 429 with
 * Retry-After: 60), so requests go one at a time, at least GAP_MS apart, and a
 * 429 is waited out once. Any other failure ends the lookups for this run: the
 * playlists are then written with the URLs they already have, and no song is
 * dropped. resolve() never throws.
 */
export const FEED_LOOKUP_ENDPOINT = 'https://www.boostmebitch.com/api/by-guid/batch';
export const FEED_LOOKUP_BATCH = 100;
const GAP_MS = 2100;
const RETRY_AFTER_CAP_MS = 65_000;
const TIMEOUT_MS = 30_000;
const MAX_ANSWER_BYTES = 10 * 1024 * 1024;

/**
 * The URL as a raw value with what is not legal in a URL percent-encoded, or
 * null when it is not an http(s) URL. Feeds made with MSP are listed in
 * Podcast Index with spaces in their paths ("https://headstarts.uk/msp/Nathan
 * Abbott/…": 71 of the 137 HGH albums with no URL on 2026-12-14). A space is
 * written as %20, as generate_onlyboosts_top_songs.py's encode_url does in
 * chadf-musicl-playlists, and an existing %XX is kept, so encoding twice
 * changes nothing. A raw `>` would also hide the line from the next rebuild's
 * `<podcast:remoteItem[^>]*\/>` scan; it is written as %3E.
 */
export function cleanFeedUrl(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!/^https?:\/\/./i.test(trimmed)) return null;
  try {
    // encodeURIComponent throws on a lone surrogate: not a URL either.
    const url = trimmed.replace(
      /%(?![0-9A-Fa-f]{2})|[^A-Za-z0-9\-._~%/:=&?#+!$,;'@()*[\]]/gu,
      (c) => encodeURIComponent(c)
    );
    return new URL(url).hostname ? url : null;
  } catch {
    return null;
  }
}

async function axiosPost(endpoint, body) {
  const res = await axios.post(endpoint, body, {
    headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/json' },
    timeout: TIMEOUT_MS,
    // The answer is JSON from one fixed host: no redirect (a 307 would send
    // the body on), and no answer larger than any 100-feed answer can be.
    maxRedirects: 0,
    maxContentLength: MAX_ANSWER_BYTES,
    validateStatus: () => true
  });
  return { status: res.status, data: res.data, retryAfter: res.headers?.['retry-after'] };
}

export class FeedUrlResolver {
  constructor({
    post = axiosPost,
    endpoint = FEED_LOOKUP_ENDPOINT,
    gapMs = GAP_MS,
    retryAfterCapMs = RETRY_AFTER_CAP_MS,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  } = {}) {
    this.post = post;
    this.endpoint = endpoint;
    this.gapMs = gapMs;
    this.retryAfterCapMs = retryAfterCapMs;
    this.sleep = sleep;
    this.cache = new Map(); // feedGuid -> URL, or null when the index has none
    this.down = false;
    this.lastRequestAt = 0;
    this.requests = 0;
  }

  /** feedGuid -> URL for each of the feedGuids that has one. Never throws. */
  async resolve(feedGuids) {
    const unique = [...new Set(feedGuids)].filter((g) => typeof g === 'string' && g.length > 0 && g.length <= 120);
    try {
      const wanted = unique.filter((g) => !this.cache.has(g));
      for (let i = 0; i < wanted.length && !this.down; i += FEED_LOOKUP_BATCH) {
        const batch = wanted.slice(i, i + FEED_LOOKUP_BATCH);
        const podcasts = await this.ask(batch);
        if (!podcasts) {
          this.down = true;
          logger.warn(`Feed URL lookup stopped for this run; ${wanted.length - i} feed(s) not looked up. Playlists keep the URLs they have.`);
          break;
        }
        for (const guid of batch) {
          if (!Object.hasOwn(podcasts, guid)) continue;
          const record = podcasts[guid];
          this.cache.set(guid, record && typeof record === 'object' ? cleanFeedUrl(record.url) : null);
        }
      }
    } catch (error) {
      this.down = true;
      logger.warn(`Feed URL lookup failed: ${error.message}`);
    }
    const found = new Map();
    for (const guid of unique) {
      const url = this.cache.get(guid);
      if (url) found.set(guid, url);
    }
    return found;
  }

  /** The `podcasts` object of one answer, or null when there is none. */
  async ask(guids) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const wait = this.lastRequestAt + this.gapMs - Date.now();
      if (this.lastRequestAt && wait > 0) await this.sleep(wait);
      this.lastRequestAt = Date.now();
      this.requests += 1;
      let res;
      try {
        res = await this.post(this.endpoint, { guids });
      } catch (error) {
        logger.warn(`Feed URL lookup request failed: ${error.message}`);
        return null;
      }
      if (res.status === 200 && res.data?.podcasts && typeof res.data.podcasts === 'object') {
        return res.data.podcasts;
      }
      if (res.status === 429 && attempt === 0) {
        const seconds = Number(res.retryAfter);
        const ms = Math.min(Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 60_000, this.retryAfterCapMs);
        logger.info(`Feed URL lookup: 429, waiting ${Math.round(ms / 1000)} s`);
        await this.sleep(ms);
        continue;
      }
      logger.warn(`Feed URL lookup answered ${res.status}`);
      return null;
    }
    return null;
  }
}
