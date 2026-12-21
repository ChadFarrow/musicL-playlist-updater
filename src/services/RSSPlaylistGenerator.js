import Parser from 'rss-parser';
import axios from 'axios';
import { logger } from '../utils/logger.js';
import { writeFileSync, existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import { extractChannelGuid } from './SmallGroupPlaylistAggregator.js';
import { notifyPodcastIndex } from './PodcastIndexNotify.js';
import { USER_AGENT } from '../utils/userAgent.js';
import { escapeXml, escapeXmlKeepingEntities, decodeXmlEntities } from '../utils/xml.js';
import { FeedUrlResolver, cleanFeedUrl } from './FeedUrlResolver.js';
import { currentFeedGuid } from '../config/movedSongs.js';

/**
 * The <podcast:guid> a musicL playlist is published under. It is the feed's
 * identity — Podcast Index, favorites and boostagrams key on it — so it must be
 * the same on every run: the one configured in feeds.json (`playlistGuid`),
 * else the one already published, and a new one only for a playlist that has
 * neither. Minting one per build gave every playlist a new identity on each
 * update.
 */
export function stablePlaylistGuid(configuredGuid, publishedXml, mint) {
  return configuredGuid || (publishedXml ? extractChannelGuid(publishedXml) : null) || mint();
}

/**
 * The playlist URL a PodPing names. Readers match a PodPing to a feed by URL,
 * so this is the refs/heads/<branch> form that Podcast Index and
 * chadf-musicl-publisher.xml list every playlist under — not the .../main/
 * form this repo pushes to, which a reader may not know, or may add as a
 * second copy of the feed.
 */
export function podpingFeedUrl(config, playlistId) {
  return `https://raw.githubusercontent.com/${config.githubRepoOwner}/${config.githubRepoName}/refs/heads/${config.githubRepoBranch || 'main'}/docs/${playlistId}.xml`;
}

/**
 * ChadF's publisher feed (docs/chadf-musicl-publisher.xml in the playlists
 * repo). It lists every musicL playlist this tool writes, and each playlist
 * names it back in <podcast:publisher>. The publisher spec trusts that link only
 * when it goes both ways, so a rebuilt playlist must keep the back-link — a
 * hand edit to the published file does not survive the next rebuild.
 *
 * The back-link has no itemGuid, so every reader that collects tracks (the
 * existing-item scan in generatePlaylistFromRSS, generate_greatest_hits.py,
 * boostmebitch, stablekraft) skips it.
 *
 * `rel` is ChadF's role on the playlist, written the same on both sides of the link
 * (podcast-namespace PR #793). musicindex.org counts a role only when both sides agree,
 * and with no agreed role it calls a publisher an artist when the names match. ChadF
 * makes playlists, not music (Chad, 2026-11-16: "curator", proposed upstream).
 */
export const PUBLISHER_FEED = Object.freeze({
  guid: 'a778e463-ecc3-5219-8f05-f33b3983e173',
  rel: 'curator',
  url: 'https://raw.githubusercontent.com/ChadFarrow/chadf-musicl-playlists/refs/heads/main/docs/chadf-musicl-publisher.xml'
});

/**
 * One track line, from guids a regex read out of the raw RSS or the published
 * playlist. Those values are XML text already, so only what is not valid XML
 * yet is escaped, and a valid value is written as it was read. `feedUrl` is a
 * raw URL (cleanFeedUrl), so it is escaped once; it goes between the two guids,
 * as in the spec's examples and the other ChadF playlists.
 */
export function remoteItemLine(feedGuid, itemGuid, feedUrl = null) {
  const url = feedUrl ? ` feedUrl="${escapeXml(feedUrl)}"` : '';
  return `      <podcast:remoteItem feedGuid="${escapeXmlKeepingEntities(feedGuid)}"${url} itemGuid="${escapeXmlKeepingEntities(itemGuid)}"/>`;
}

/**
 * feedGuid -> raw feed URL, from every <podcast:remoteItem> in `xml` that
 * names both (`feedUrl`, or `feedURL` as some hosts write it). Both are
 * decoded, so the key matches a decoded guid and the URL is escaped once when
 * written. The first good URL for a guid wins.
 */
export function feedUrlsByGuid(xml) {
  const urls = new Map();
  if (!xml || typeof xml !== 'string') return urls;
  for (const [tag] of xml.matchAll(/<podcast:remoteItem\b[^>]*>/gi)) {
    // The closing quote is the opening one: a URL in "…" may hold a "'".
    const guid = tag.match(/\bfeedGuid=(["'])(.+?)\1/i)?.[2];
    const url = tag.match(/\bfeedUrl=(["'])(.+?)\1/i)?.[2];
    if (!guid || !url) continue;
    const key = decodeXmlEntities(guid);
    const clean = cleanFeedUrl(decodeXmlEntities(url));
    if (clean && !urls.has(key)) urls.set(key, clean);
  }
  return urls;
}

export class RSSPlaylistGenerator {
  constructor(config) {
    this.config = config;
    this.parser = new Parser({
      headers: { 'User-Agent': USER_AGENT },
      customFields: {
        item: [
          ['podcast:remoteItem', 'remoteItem'],
          ['podcast:value', 'value'],
          ['podcast:valueRecipient', 'valueRecipient'],
          ['podcast:valueType', 'valueType'],
          ['podcast:valueMethod', 'valueMethod']
        ]
      }
    });
    this.githubSync = null;
    this.podping = null;
    this.notifyIndex = notifyPodcastIndex;
    // Looks up the feedUrl of a song the source feed names by guid only. Off
    // unless the caller asks (daily-update, the CLI), so a test never reaches
    // the network; one resolver serves every playlist of a run.
    this.feedUrlResolver = config.lookupFeedUrls ? new FeedUrlResolver() : null;
  }

  async initializePodPing() {
    if (this.config.podping?.enabled && !this.podping) {
      const { PodPing } = await import('./PodPing.js');
      this.podping = new PodPing(this.config.podping);
    }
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

  async generatePlaylistFromRSS(feedConfig) {
    try {
      logger.info(`Generating playlist from RSS feed: ${feedConfig.name}`);
      
      // Parse the RSS feed
      const feed = await this.parser.parseURL(feedConfig.rssUrl);
      
      if (!feed.items || feed.items.length === 0) {
        logger.warn(`No items found in feed: ${feedConfig.name}`);
        return { success: false, error: 'No items found in feed' };
      }

      // Fetch raw RSS XML to extract feedGuid/itemGuid pairs from valueTimeSplit tags
      let rssXml = null;
      try {
        const response = await axios.get(feedConfig.rssUrl, { headers: { 'User-Agent': USER_AGENT } });
        rssXml = response.data;
      } catch (error) {
        logger.warn(`Could not fetch raw RSS XML: ${error.message}`);
      }

      // Without the raw RSS no published track can be matched to the feed, so
      // every one would look removed, and the push held only episode markers
      // (issue #17). Publish nothing; the caller reports the failure.
      if (!rssXml) {
        logger.warn(`Not publishing ${feedConfig.playlistId}: the raw RSS of ${feedConfig.name} could not be read`);
        return { success: false, error: 'Could not fetch the raw RSS XML' };
      }

      // Get existing playlist and merge with new episodes
      let existingContent = null;
      let existingRemoteItems = [];
      const existingItemsMap = new Map(); // itemGuid -> existing remoteItem
      
      if (this.config.enableGitHubSync) {
        try {
          await this.initializeGitHubSync();
          if (this.githubSync) {
            existingContent = await this.githubSync.getFileContent(`docs/${feedConfig.playlistId}.xml`);
            if (existingContent) {
              // Always extract existing remoteItems to preserve them
              {
                // Match remoteItem tags (may span multiple lines or be on single line),
                // and the episode marker each one sits under, so a track whose episode
                // has left the feed keeps that episode when it is preserved below.
                const remoteItemRegex = /<podcast:txt\s+purpose=["']episode["']\s*>([^<]*)<\/podcast:txt>|<podcast:remoteItem[^>]*\/>/g;
                let match;
                let markerTitle = null;
                while ((match = remoteItemRegex.exec(existingContent)) !== null) {
                  if (match[1] !== undefined) {
                    // Not trimmed: a marker is the feed's title as written, and
                    // flowgnar has one with a leading space
                    markerTitle = this.decodeXmlEntities(match[1]);
                    continue;
                  }
                  const xml = match[0];
                  const itemGuidMatch = xml.match(/itemGuid=["']([^"']+)["']/);
                  const feedGuidMatch = xml.match(/feedGuid=["']([^"']+)["']/);
                  if (itemGuidMatch && feedGuidMatch) {
                    const itemGuid = itemGuidMatch[1];
                    const feedGuid = currentFeedGuid(feedGuidMatch[1], itemGuid);
                    const remoteItem = {
                      itemGuid,
                      feedGuid,
                      // A moved song gets a new line: the old one may name the old album's feedUrl
                      xml: feedGuid === feedGuidMatch[1] ? xml.trim() : remoteItemLine(feedGuid, itemGuid).trim(),
                      episodeTitle: markerTitle
                    };
                    existingRemoteItems.push(remoteItem);
                    existingItemsMap.set(remoteItem.itemGuid, remoteItem);
                  }
                }
                logger.info(`Found ${existingRemoteItems.length} existing remoteItems in playlist`);
              }
            }

          }
        } catch (error) {
          logger.debug(`Could not check existing playlist: ${error.message}`);
        }
      }

      // Kept on feedConfig, which daily-update saves to feeds.json, so the next
      // run reuses it even if the published file can't be read.
      feedConfig.playlistGuid = stablePlaylistGuid(feedConfig.playlistGuid, existingContent, () => this.generateGUID());

      // Extract feedGuid/itemGuid pairs from RSS feed (like Auto-musicL-Maker does)
      // Auto-musicL-Maker extracts all pairs from valueTimeSplit tags in RSS feed order
      const feedGuid = feed.guid || feedConfig.feedGuid || this.generateGUID();
      const allRemoteItems = [];
      const addedItemGuids = new Set();
      const newEpisodes = [];
      const existingEpisodes = [];
      
      // Extract ALL feedGuid/itemGuid pairs from RSS feed in EXACT order as they appear
      // This ensures the playlist matches the exact order in the RSS feed (newest episode first, then by startTime)
      if (rssXml) {
        // Extract all valueTimeSplit pairs from entire RSS feed in document order
        const allPairs = [];
        // Updated regex to handle feedGuid/itemGuid in any order (some feeds have itemGuid before feedGuid)
        // Match valueTimeSplit tag, then capture the remoteItem tag (handles both self-closing and closing tags)
        const valueTimeSplitRegex = /<podcast:valueTimeSplit[^>]*startTime=["']([^"']+)["'][^>]*>[\s\S]*?<podcast:remoteItem[\s\S]*?(?:\/>|<\/podcast:remoteItem>)/gi;
        let match;
        while ((match = valueTimeSplitRegex.exec(rssXml)) !== null) {
          try {
            const startTime = parseFloat(match[1]) || 0;
            // Extract feedGuid and itemGuid from the remoteItem tag (in any order, may span multiple lines)
            const remoteItemTag = match[0].match(/<podcast:remoteItem[\s\S]*?(?:\/>|<\/podcast:remoteItem>)/i)?.[0] || '';
            const feedGuidMatch = remoteItemTag.match(/feedGuid=["']([^"']+)["']/i);
            const itemGuidMatch = remoteItemTag.match(/itemGuid=["']([^"']+)["']/i);
            const pairFeedGuid = feedGuidMatch ? feedGuidMatch[1] : null;
            const pairItemGuid = itemGuidMatch ? itemGuidMatch[1] : null;
            
            if (pairFeedGuid && pairItemGuid) {
              // Determine which episode this belongs to by finding the nearest <item> tag
              const matchIndex = match.index;
              // Find the episode title by looking backwards for the most recent <item><title> tag
              const beforeMatch = rssXml.substring(0, matchIndex);
              const itemMatch = beforeMatch.match(/<item[^>]*>[\s\S]*?<title[^>]*>([^<]+)<\/title>/gi);
              let episodeTitle = null;
              let episodeIndex = -1;

              if (itemMatch && itemMatch.length > 0) {
                const lastItem = itemMatch[itemMatch.length - 1];
                const titleMatch = lastItem.match(/<title[^>]*>([^<]+)<\/title>/i);
                if (titleMatch) {
                  episodeTitle = this.decodeXmlEntities(titleMatch[1].trim());
                  // Find episode index in feed.items by matching title
                  episodeIndex = feed.items.findIndex(ep => {
                    return ep.title === episodeTitle;
                  });

                  // Log if episode not found for debugging
                  if (episodeIndex === -1 && episodeTitle) {
                    logger.debug(`Could not find episode index for title: ${episodeTitle}. Feed has ${feed.items.length} episodes.`);
                  }
                }
              }

              allPairs.push({
                feedGuid: currentFeedGuid(pairFeedGuid, pairItemGuid),
                itemGuid: pairItemGuid,
                startTime: startTime,
                episodeIndex: episodeIndex,
                episodeTitle: episodeTitle,
                matchIndex: matchIndex // Preserve original position in RSS feed
              });
            }
          } catch (pairError) {
            logger.debug(`Error processing valueTimeSplit pair:`, pairError);
            continue;
          }
        }
        
        // Preserve document order - RSS feed already has items in correct chronological order
        // The regex match processes the RSS feed top-to-bottom, so allPairs is already in the
        // correct order (newest episode first, then by startTime within each episode).
        // No sorting needed - process items in the order they appear in the feed.
        
        logger.info(`Extracted ${allPairs.length} pairs from RSS feed. First 5 itemGuids: ${allPairs.slice(0, 5).map(p => p.itemGuid).join(', ')}`);
        logger.info(`Episode index distribution: ${Array.from(new Set(allPairs.map(p => p.episodeIndex))).sort((a,b) => a-b).slice(0, 10).join(', ')}`);
        
        // If no pairs found, log diagnostic info about the RSS feed format
        if (allPairs.length === 0) {
          logger.warn(`No valueTimeSplit pairs found in RSS feed for ${feedConfig.name}. Checking feed format...`);
          // Check if feed has any podcast:valueTimeSplit tags
          const hasValueTimeSplit = rssXml && rssXml.includes('<podcast:valueTimeSplit');
          // Check if feed has any podcast:remoteItem tags
          const hasRemoteItem = rssXml && rssXml.includes('<podcast:remoteItem');
          // Check if feed has podcast:value tags
          const hasValue = rssXml && rssXml.includes('<podcast:value');
          // Check if feed has any items
          const hasItems = feed.items && feed.items.length > 0;
          
          logger.warn(`RSS feed diagnostic for ${feedConfig.name}:`);
          logger.warn(`  - Has podcast:valueTimeSplit tags: ${hasValueTimeSplit}`);
          logger.warn(`  - Has podcast:remoteItem tags: ${hasRemoteItem}`);
          logger.warn(`  - Has podcast:value tags: ${hasValue}`);
          logger.warn(`  - Has feed items: ${hasItems} (${feed.items?.length || 0} items)`);
          
          // Log a sample of the RSS feed structure (first 500 chars containing podcast: tags)
          if (rssXml) {
            const valueTagMatch = rssXml.match(/<podcast:value[^>]*>[\s\S]{0,500}/i);
            if (valueTagMatch) {
              logger.debug(`Sample podcast:value structure from ${feedConfig.name}: ${valueTagMatch[0].substring(0, 300)}...`);
            }
          }
        }
        
        // Log first 13 pairs with their episode info for debugging
        if (allPairs.length >= 13) {
          const first13 = allPairs.slice(0, 13);
          logger.info(`First 13 pairs from RSS - Episode indices: ${first13.map(p => p.episodeIndex).join(', ')}`);
          logger.info(`First 13 pairs from RSS - Start times: ${first13.map(p => p.startTime).join(', ')}`);
          logger.info(`First 13 pairs from RSS - itemGuids: ${first13.map(p => p.itemGuid).join(', ')}`);
        }
        
        // Process all pairs (no de-duplication - show every track played)
        for (const pair of allPairs) {
          // Get episode title from feed
          const episodeTitle = (pair.episodeIndex >= 0 && pair.episodeIndex < feed.items.length)
            ? feed.items[pair.episodeIndex].title
            : null;

          // Add track from RSS feed
          allRemoteItems.push({
            xml: remoteItemLine(pair.feedGuid, pair.itemGuid),
            feedGuid: pair.feedGuid,
            itemGuid: pair.itemGuid,
            episodeTitle: episodeTitle,
            episodeIndex: pair.episodeIndex
          });
          newEpisodes.push(pair.itemGuid);
        }
        
        // Log first 13 itemGuids that will be in the final playlist
        if (allRemoteItems.length >= 13) {
          const first13Final = allRemoteItems.slice(0, 13);
          const first13ItemGuids = first13Final.map(item => {
            const match = item.xml.match(/itemGuid=["']([^"']+)["']/);
            return match ? match[1] : 'unknown';
          });
          logger.info(`First 13 itemGuids in final playlist: ${first13ItemGuids.join(', ')}`);
        }
        
        logger.info(`Extracted ${allPairs.length} feedGuid/itemGuid pairs from RSS feed (preserving document order)`);
      }
      
      // Also extract standalone remoteItem tags from RSS feed (if any)
      if (rssXml) {
        const remoteItemRegex = /<podcast:remoteItem[^>]*feedGuid=["']([^"']+)["'][^>]*itemGuid=["']([^"']+)["'][^>]*\/?>/gi;
        let match;
        while ((match = remoteItemRegex.exec(rssXml)) !== null) {
          try {
            const pairFeedGuid = match[1];
            const pairItemGuid = match[2];

            if (!pairFeedGuid || !pairItemGuid) {
              continue;
            }

            // Skip if already added from valueTimeSplit
            if (!addedItemGuids.has(pairItemGuid)) {
              const existingItem = existingItemsMap.get(pairItemGuid);
              if (existingItem) {
                let normalizedXml = existingItem.xml.trim();
                if (!normalizedXml.includes('feedGuid')) {
                  normalizedXml = remoteItemLine(existingItem.feedGuid, existingItem.itemGuid);
                } else {
                  normalizedXml = `      ${normalizedXml}`;
                }
                allRemoteItems.push({
                  xml: normalizedXml,
                  feedGuid: existingItem.feedGuid,
                  itemGuid: existingItem.itemGuid,
                  episodeTitle: null,  // Standalone items don't have episode context
                  episodeIndex: -1
                });
                addedItemGuids.add(pairItemGuid);
                existingEpisodes.push(pairItemGuid);
              } else {
                allRemoteItems.push({
                  xml: remoteItemLine(pairFeedGuid, pairItemGuid),
                  feedGuid: pairFeedGuid,
                  itemGuid: pairItemGuid,
                  episodeTitle: null,
                  episodeIndex: -1
                });
                addedItemGuids.add(pairItemGuid);
                newEpisodes.push(pairItemGuid);
              }
            }
          } catch (pairError) {
            logger.debug(`Error processing standalone remoteItem:`, pairError);
            continue;
          }
        }
      }
      
      // Build a map of all pairs extracted from RSS feed (for validation)
      const rssFeedPairs = new Set();
      if (rssXml) {
        const allRssPairs = rssXml.matchAll(/<podcast:valueTimeSplit[^>]*>[\s\S]*?<podcast:remoteItem[^>]*itemGuid=["']([^"']+)["'][^>]*\/?>/gi);
        for (const match of allRssPairs) {
          rssFeedPairs.add(match[1]);
        }
      }

      // A raw RSS with no track at all (a host error page, a changed format) cannot
      // tell a removed track from an unread one, and the removal below would empty
      // the playlist: flowgnar went from 256 tracks to 0 this way on 2026-10-24.
      if (rssFeedPairs.size === 0 && existingRemoteItems.length > 0) {
        logger.warn(`Not publishing ${feedConfig.playlistId}: the raw RSS of ${feedConfig.name} lists no valueTimeSplit tracks, and the published playlist has ${existingRemoteItems.length}`);
        return { success: false, error: 'The raw RSS lists no valueTimeSplit tracks' };
      }

      // Add any remaining existing tracks not found in RSS feed (at the end)
      // BUT only if they're actually missing from RSS feed (not just from older episodes)
      const feedEpisodeTitles = new Set(feed.items.map((item) => item.title).filter(Boolean));
      const preservedFromMissingEpisodes = [];
      const removedByShow = [];
      for (const existingItem of existingRemoteItems) {
        if (!addedItemGuids.has(existingItem.itemGuid)) {
          // Only preserve if it's truly not in the RSS feed
          // If it's in RSS feed but wasn't added, it means it's from an older episode and should be skipped
          // The RSS feed order already includes all episodes, so we don't need to preserve "older" tracks
          if (!rssFeedPairs.has(existingItem.itemGuid)) {
            // For an episode the feed still lists, the feed decides: a track the
            // show took out of it is removed here too (Chad, 2026-11-17).
            if (existingItem.episodeTitle && feedEpisodeTitles.has(existingItem.episodeTitle)) {
              removedByShow.push(existingItem.itemGuid);
              continue;
            }
            let normalizedXml = existingItem.xml.trim();
            if (!normalizedXml.includes('feedGuid')) {
              normalizedXml = remoteItemLine(existingItem.feedGuid, existingItem.itemGuid);
            } else {
              normalizedXml = `      ${normalizedXml}`;
            }
            allRemoteItems.push({
              xml: normalizedXml,
              feedGuid: existingItem.feedGuid,
              itemGuid: existingItem.itemGuid,
              // The episode it was published under; generateMusicLXML writes the
              // episodes no longer in the feed after the feed's own
              episodeTitle: existingItem.episodeTitle || 'Preserved Tracks',
              episodeIndex: 9999  // Put at end
            });
            preservedFromMissingEpisodes.push(existingItem.itemGuid);
          }
        }
      }
      
      const totalEpisodeCount = allRemoteItems.length;
      logger.info(`Reordered playlist from RSS feed: ${newEpisodes.length} new + ${existingEpisodes.length} existing from RSS feed + ${preservedFromMissingEpisodes.length} preserved from missing episodes = ${totalEpisodeCount} total tracks; ${removedByShow.length} removed from episodes the feed still lists`);

      // If no tracks found, return error
      if (totalEpisodeCount === 0) {
        logger.warn(`No tracks found for playlist ${feedConfig.playlistId}`);
        return { success: false, error: 'No tracks found in playlist or RSS feed' };
      }

      await this.addFeedUrls(allRemoteItems, rssXml, existingContent, feedConfig.playlistId);

      // Generate musicL playlist XML (always remoteItem-only format)
      const playlistXML = this.generateMusicLXML(feed, feedConfig, allRemoteItems);
      
      // Save locally
      const localPath = join(this.config.playlistsDir || './playlists', `${feedConfig.playlistId}.xml`);
      this.ensureDirectoryExists(this.config.playlistsDir || './playlists');
      writeFileSync(localPath, playlistXML, 'utf8');
      
      logger.info(`Generated playlist locally: ${localPath}`);

      // Sync to GitHub if enabled
      if (this.config.enableGitHubSync) {
        try {
          await this.initializeGitHubSync();
          if (this.githubSync) {
            const githubPath = `docs/${feedConfig.playlistId}.xml`;
            await this.githubSync.updateFile(githubPath, playlistXML, `Auto-update playlist from ${feedConfig.name} RSS feed - Added ${newEpisodes.length} new episode(s)`);
            logger.info(`Synced playlist to GitHub: ${githubPath}`);

            // Podcast Index does not act on the PodPing below, so tell it
            // directly, by feed ID (see PodcastIndexNotify.js). Never throws.
            if (feedConfig.piFeedId) {
              const notified = await this.notifyIndex(feedConfig.piFeedId);
              const line = `Podcast Index notify for ${feedConfig.name} (feed ${feedConfig.piFeedId}): ${notified.message}`;
              if (notified.success) logger.info(line);
              else logger.warn(line);
            }
            
            // Send PodPing notification after successful GitHub sync
            // PodPing should notify for the playlist feed URL (not the source RSS feed)
            if (this.config.podping?.enabled && this.config.githubRepoOwner && this.config.githubRepoName) {
              try {
                await this.initializePodPing();
                if (this.podping) {
                  const playlistFeedUrl = podpingFeedUrl(this.config, feedConfig.playlistId);
                  logger.info(`Sending PodPing notification for playlist feed: ${playlistFeedUrl}`);
                  const podpingResult = await this.podping.sendNotification(playlistFeedUrl, { medium: 'musicL' });
                  if (podpingResult.success) {
                    logger.info(`PodPing notification sent for ${feedConfig.name} playlist`);
                  } else {
                    logger.warn(`PodPing notification failed for ${feedConfig.name}: ${podpingResult.message}`);
                  }
                }
              } catch (podpingError) {
                // Non-fatal error - log warning but don't fail the update
                logger.warn(`Failed to send PodPing notification for ${feedConfig.name}: ${podpingError.message}`);
              }
            }
          }
        } catch (error) {
          logger.error(`Failed to sync playlist to GitHub:`, error);
          throw error;
        }
      }

      return {
        success: true,
        localPath,
        githubPath: `docs/${feedConfig.playlistId}.xml`,
        episodeCount: totalEpisodeCount,
        newEpisodeCount: newEpisodes.length,
        existingEpisodeCount: existingRemoteItems.length,
        lastEpisode: feed.items[0]?.title || 'Unknown'
      };

    } catch (error) {
      logger.error(`Error generating playlist from RSS feed ${feedConfig.name}:`, error);
      logger.error(`Error stack:`, error.stack);
      console.error(`Error generating playlist from RSS feed ${feedConfig.name}:`, error);
      console.error(`Error stack:`, error.stack);
      return {
        success: false,
        error: error.message || 'Unknown error',
        errorStack: error.stack
      };
    }
  }

  /**
   * Puts the album's feedUrl on each track line that will be written. The URL
   * comes from the source show's own remoteItem for that feedGuid, else from
   * the lookup, else from the published playlist (so an outage keeps the URLs
   * a line had). A track with no URL keeps its line as it was, feedGuid only:
   * no song is ever dropped for a missing URL. Never throws.
   */
  async addFeedUrls(items, rssXml, publishedXml, playlistId) {
    const written = items.filter((item) => item.episodeTitle && item.feedGuid && item.itemGuid);
    const fromSource = feedUrlsByGuid(rssXml);
    const fromPublished = feedUrlsByGuid(publishedXml);
    const guids = [...new Set(written.map((item) => decodeXmlEntities(item.feedGuid)))];
    let fromLookup = new Map();
    const toAsk = guids.filter((guid) => !fromSource.has(guid));
    if (this.feedUrlResolver && toAsk.length > 0) {
      try {
        fromLookup = await this.feedUrlResolver.resolve(toAsk);
      } catch (error) {
        logger.warn(`Feed URL lookup failed for ${playlistId}: ${error.message}`);
      }
    }
    const counts = { source: 0, lookup: 0, published: 0, none: 0 };
    for (const item of written) {
      const guid = decodeXmlEntities(item.feedGuid);
      const [from, url] = fromSource.has(guid) ? ['source', fromSource.get(guid)]
        : fromLookup.has(guid) ? ['lookup', fromLookup.get(guid)]
          : fromPublished.has(guid) ? ['published', fromPublished.get(guid)]
            : ['none', null];
      counts[from] += 1;
      if (url) item.xml = remoteItemLine(item.feedGuid, item.itemGuid, url);
    }
    logger.info(`feedUrl on ${written.length - counts.none} of ${written.length} tracks of ${playlistId} (source feed ${counts.source}, lookup ${counts.lookup}, published ${counts.published}); ${guids.length} feeds`);
    return counts;
  }

  generateMusicLXML(feed, feedConfig, remoteItemsArray = null) {
    const guid = feedConfig.playlistGuid || this.generateGUID();
    const pubDate = new Date().toUTCString();

    // Get feed GUID (prefer existing from feed, or use config, or generate new)
    const feedGuid = feed.guid || feedConfig.feedGuid || this.generateGUID();

    // Generate remote items only (remoteItem-only format like HGH/MMT/IAM playlists)
    // Use provided remoteItemsArray if available (merged from existing + new), otherwise generate from feed
    let remoteItemObjects = [];

    if (remoteItemsArray && remoteItemsArray.length > 0) {
      // Use the merged remoteItems array (new + existing) - now contains objects with episode info
      remoteItemObjects = remoteItemsArray;
    } else {
      // Fallback: generate from feed items only (for new playlists)
      for (let i = 0; i < feed.items.length; i++) {
        const episode = feed.items[i];
        // If episode already has a remoteItem, use it
        if (episode.remoteItem) {
          const feedURL = episode.remoteItem.feedURL || feedConfig.rssUrl;
          remoteItemObjects.push({
            xml: `      <podcast:remoteItem feedGuid="${this.escapeXml(episode.remoteItem.feedGuid)}"${feedURL ? ` feedURL="${this.escapeXml(feedURL)}"` : ''} itemGuid="${this.escapeXml(episode.remoteItem.itemGuid)}"/>`,
            episodeTitle: episode.title,
            episodeIndex: i
          });
        } else {
          // Otherwise, create a remote item from the episode guid
          const itemGuid = episode.guid || episode.link;
          remoteItemObjects.push({
            xml: `      <podcast:remoteItem feedGuid="${this.escapeXml(feedGuid)}" itemGuid="${this.escapeXml(itemGuid)}"/>`,
            episodeTitle: episode.title,
            episodeIndex: i
          });
        }
      }
    }

    // Build map of episode titles to their tracks
    const tracksByEpisode = new Map();
    for (const item of remoteItemObjects) {
      if (item.episodeTitle) {
        if (!tracksByEpisode.has(item.episodeTitle)) {
          tracksByEpisode.set(item.episodeTitle, []);
        }
        tracksByEpisode.get(item.episodeTitle).push(item.xml);
      }
    }

    // Get all episode titles from feed.items (newest first)
    // Include episodes even if they have no tracks
    const allEpisodeTitles = feed.items.map(item => item.title).filter(Boolean);

    // Group tracks by episode and build output with podcast:txt episode markers
    const groupedOutput = [];

    for (const episodeTitle of allEpisodeTitles) {
      // Add episode marker using podcast:txt with purpose="episode"
      groupedOutput.push(`    <podcast:txt purpose="episode">${this.escapeXml(episodeTitle)}</podcast:txt>`);

      const tracks = tracksByEpisode.get(episodeTitle);
      if (tracks && tracks.length > 0) {
        // Add all tracks for this episode
        groupedOutput.push(...tracks);
      } else {
        // Episode has no tracks - add comment
        groupedOutput.push(`    <!-- no tracks -->`);
      }
    }

    // Preserved tracks from episodes that are no longer in the feed, under the
    // episode they were published under, in the published order. Before
    // issue #17 they were counted as kept but never written.
    const feedEpisodeTitles = new Set(allEpisodeTitles);
    for (const [episodeTitle, tracks] of tracksByEpisode) {
      if (feedEpisodeTitles.has(episodeTitle)) continue;
      groupedOutput.push(`    <podcast:txt purpose="episode">${this.escapeXml(episodeTitle)}</podcast:txt>`);
      groupedOutput.push(...tracks);
    }

    // Decode, then escape: a bare "&" (MMM's title) made the whole playlist
    // invalid XML, and a title read back from a published file is already
    // escaped, so escaping it as-is would give "&amp;amp;".
    const text = (value) => this.escapeXml(this.decodeXmlEntities(value));
    // The URLs are raw values (feeds.json, rss-parser, and GitHubSync's
    // discovery, which decodes what it reads back), so they are escaped once.
    // Unescaped, one "&" in a show's link made the playlist invalid XML.
    const url = (value) => this.escapeXml(value || '');

    return `<rss version="2.0" xmlns:podcast="https://podcastindex.org/namespace/1.0">
  <channel>
    <author>${text(feedConfig.playlistAuthor || 'ChadF')}</author>
    <title>${text(feedConfig.playlistTitle || '')}</title>
    <description>${text(feedConfig.playlistDescription || '')}</description>
    <link>${url(feed.link || feedConfig.rssUrl)}</link>
    <podcast:txt purpose="source-feed">${url(feedConfig.rssUrl)}</podcast:txt>
    <language>en</language>
    <pubDate>${pubDate}</pubDate>
    <lastBuildDate>${pubDate}</lastBuildDate>
    <image>
      <url>${url(feedConfig.playlistImageUrl || feed.image?.url)}</url>
    </image>
    <podcast:publisher>
      <podcast:remoteItem medium="publisher" rel="${this.escapeXml(PUBLISHER_FEED.rel)}" feedGuid="${this.escapeXml(PUBLISHER_FEED.guid)}" feedUrl="${url(PUBLISHER_FEED.url)}"/>
    </podcast:publisher>
    <podcast:medium>musicL</podcast:medium>
    <podcast:guid>${this.escapeXml(guid)}</podcast:guid>
${groupedOutput.join('\n')}
  </channel>
</rss>`;
  }

  generateGUID() {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
      const r = Math.random() * 16 | 0;
      const v = c === 'x' ? r : (r & 0x3 | 0x8);
      return v.toString(16);
    });
  }

  escapeXml(text) {
    if (!text) return '';
    // String(): a value rss-parser gives as an object (a <link> with
    // attributes) is written as text, as before it was escaped, and does not
    // throw and stop the feed's build.
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  decodeXmlEntities(text) {
    if (!text) return '';
    return text
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&#39;/g, "'")
      .replace(/&#x27;/g, "'")
      .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(parseInt(code, 10)))
      .replace(/&#x([0-9a-fA-F]+);/g, (_, code) => String.fromCharCode(parseInt(code, 16)));
  }

  ensureDirectoryExists(dir) {
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
  }

  async checkFeedForUpdates(feedConfig) {
    try {
      logger.info(`Checking RSS feed for updates: ${feedConfig.name}`);
      
      const feed = await this.parser.parseURL(feedConfig.rssUrl);
      
      if (!feed.items || feed.items.length === 0) {
        logger.warn(`No items found in feed: ${feedConfig.name}`);
        return { hasUpdates: false, episodes: [] };
      }

      // Get the latest episode
      const latestEpisode = feed.items[0];
      const latestGuid = latestEpisode.guid || latestEpisode.link;

      // Check if this is a new episode
      const hasUpdates = feedConfig.lastEpisodeGuid !== latestGuid;
      
      if (hasUpdates) {
        logger.info(`New episode detected in ${feedConfig.name}: ${latestEpisode.title}`);
        
        // Update the last checked info
        feedConfig.lastChecked = new Date().toISOString();
        feedConfig.lastEpisodeGuid = latestGuid;
        
        return {
          hasUpdates: true,
          episodes: feed.items,
          feedInfo: feed,
          latestEpisode: latestEpisode
        };
      } else {
        logger.info(`No new episodes in ${feedConfig.name}`);
        feedConfig.lastChecked = new Date().toISOString();
        return { hasUpdates: false, episodes: [] };
      }

    } catch (error) {
      logger.error(`Error checking RSS feed ${feedConfig.name}:`, error);
      throw error;
    }
  }
}
