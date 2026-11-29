// Every value the three generators write must reach a strict XML reader as
// written. Until 2026-11-28 generateMusicLXML wrote the show's <link>, the
// source-feed URL and the image URL as they were, so one "&" in any of them
// made the whole musicL playlist invalid XML. The two podcastL aggregators
// already escaped every value; their tests here keep it so.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RSSPlaylistGenerator } from './RSSPlaylistGenerator.js';
import { CommunityPlaylistAggregator } from './CommunityPlaylistAggregator.js';
import { buildPlaylistXml } from './SmallGroupPlaylistAggregator.js';
import { GitHubSync } from './GitHubSync.js';

// sax is the parser xml2js (and so rss-parser) uses; checks.sh reads it the same way.
const require = createRequire(import.meta.url);
const sax = createRequire(require.resolve('xml2js'))('sax');

// Strict parse into { name, attrs, kids, text }; throws on any XML error.
function parse(xml) {
  const parser = sax.parser(true);
  const root = { kids: [] };
  const stack = [root];
  parser.onopentag = (tag) => {
    const node = { name: tag.name, attrs: tag.attributes, kids: [], text: '' };
    stack[stack.length - 1].kids.push(node);
    stack.push(node);
  };
  parser.onclosetag = () => { stack.pop(); };
  parser.ontext = (text) => { stack[stack.length - 1].text += text; };
  parser.oncdata = (text) => { stack[stack.length - 1].text += text; };
  parser.write(xml).close();
  return root.kids[0];
}

function channelOf(xml) {
  const rss = parse(xml);
  assert.equal(rss.name, 'rss');
  return rss.kids.find((kid) => kid.name === 'channel');
}

const kids = (node, name) => node.kids.filter((kid) => kid.name === name);
const textOf = (node, name) => kids(node, name)[0]?.text;
const sourceFeedOf = (channel) =>
  kids(channel, 'podcast:txt').filter((txt) => txt.attrs.purpose === 'source-feed').map((txt) => txt.text);
const tracksOf = (channel) => kids(channel, 'podcast:remoteItem').map((item) => item.attrs);

// All five XML special characters, in URLs as a show could publish them.
const SPECIAL = `&<>"'`;
const LINK = `https://show.example/?a=1&b=<2>&c="3"&d='4'`;
const RSS_URL = `https://feeds.example/show.xml?key=1&format=rss&q="<x>"&n='y'`;
const IMAGE_URL = `https://art.example/cover.png?w=3000&h=3000&t=<"'>`;
const SHOW_GUID = 'ac746d09-7c3b-5bcd-b28a-f12d6456ca8f';
const TRACK_GUID = `https://tracks.example/?id=1&v=<2>&q="3"&r='4'`;
const TRACK_URL = `https://tracks.example/feed.xml?a=1&b='2'&c="<3>"`;
const PLAYLIST_GUID = '8aad8bd9-0eac-4bfe-b290-6c73f7148155';

function hostileFeedConfig(extra = {}) {
  return {
    name: 'Special Show',
    playlistId: 'SPECIAL-music-playlist',
    playlistGuid: PLAYLIST_GUID,
    playlistTitle: `Title ${SPECIAL}`,
    playlistDescription: `About ${SPECIAL}`,
    playlistAuthor: 'ChadF',
    rssUrl: RSS_URL,
    playlistImageUrl: IMAGE_URL,
    ...extra
  };
}

test('generateMusicLXML escapes the show link, the source feed and the image URL, and a reader gets them back', () => {
  const feed = {
    link: LINK,
    items: [
      { title: 'Episode 2', remoteItem: { feedGuid: SHOW_GUID, itemGuid: TRACK_GUID, feedURL: TRACK_URL } },
      { title: 'Episode 1', guid: `episode-1?a=1&b=${SPECIAL}` }
    ]
  };
  const xml = new RSSPlaylistGenerator({}).generateMusicLXML(feed, hostileFeedConfig());
  const channel = channelOf(xml);

  assert.equal(textOf(channel, 'link'), LINK);
  assert.deepEqual(sourceFeedOf(channel), [RSS_URL]);
  assert.equal(textOf(kids(channel, 'image')[0], 'url'), IMAGE_URL);
  assert.equal(textOf(channel, 'title'), `Title ${SPECIAL}`);
  // The fallback path (no merged track list) writes the feed's own values.
  const [first, second] = tracksOf(channel);
  assert.deepEqual(first, { feedGuid: SHOW_GUID, feedURL: TRACK_URL, itemGuid: TRACK_GUID });
  assert.equal(second.itemGuid, `episode-1?a=1&b=${SPECIAL}`);
});

test('generateMusicLXML escapes the feed\'s own image, and the source URL when the show has no link', () => {
  const feed = { image: { url: IMAGE_URL }, items: [{ title: 'Episode 1', remoteItem: { feedGuid: SHOW_GUID, itemGuid: 'track-1' } }] };
  const xml = new RSSPlaylistGenerator({}).generateMusicLXML(feed, hostileFeedConfig({ playlistImageUrl: undefined }));
  const channel = channelOf(xml);

  assert.equal(textOf(channel, 'link'), RSS_URL);
  assert.equal(textOf(kids(channel, 'image')[0], 'url'), IMAGE_URL);
});

test('generateMusicLXML writes a value with no special character as it is', () => {
  const feed = { link: 'https://homegrownhits.xyz', items: [{ title: 'Episode 1', remoteItem: { feedGuid: SHOW_GUID, itemGuid: 'track-1' } }] };
  const xml = new RSSPlaylistGenerator({}).generateMusicLXML(feed, hostileFeedConfig({
    rssUrl: 'https://feed.homegrownhits.xyz/feed.xml',
    playlistImageUrl: 'https://feed.homegrownhits.xyz/art.png'
  }));

  assert.match(xml, /\n {4}<link>https:\/\/homegrownhits\.xyz<\/link>\n/);
  assert.match(xml, /\n {4}<podcast:txt purpose="source-feed">https:\/\/feed\.homegrownhits\.xyz\/feed\.xml<\/podcast:txt>\n/);
  assert.match(xml, /\n {6}<url>https:\/\/feed\.homegrownhits\.xyz\/art\.png<\/url>\n/);
  assert.match(xml, new RegExp(`\\n {6}<podcast:remoteItem feedGuid="${SHOW_GUID}" feedURL="https://feed\\.homegrownhits\\.xyz/feed\\.xml" itemGuid="track-1"/>\\n`));
});

test('generateMusicLXML writes a link that rss-parser gives as an object, and does not throw', () => {
  const feed = { link: { _: LINK, $: { rel: 'alternate' } }, items: [{ title: 'Episode 1', remoteItem: { feedGuid: SHOW_GUID, itemGuid: 'track-1' } }] };
  const xml = new RSSPlaylistGenerator({}).generateMusicLXML(feed, hostileFeedConfig());

  assert.equal(textOf(channelOf(xml), 'link'), String(feed.link));
});

test('the daily discovery reads back the source feed and the image URL that generateMusicLXML wrote', () => {
  const feed = { link: LINK, items: [{ title: 'Episode 1', remoteItem: { feedGuid: SHOW_GUID, itemGuid: 'track-1' } }] };
  const xml = new RSSPlaylistGenerator({}).generateMusicLXML(feed, hostileFeedConfig());
  const found = new GitHubSync('no-token', 'ChadFarrow', 'chadf-musicl-playlists').parsePlaylistXML(xml, 'SPECIAL-music-playlist.xml');

  // rssUrl is the next build's fetch target, and a new feed's rssUrl in feeds.json.
  assert.equal(found.rssUrl, RSS_URL);
  assert.equal(found.playlistImageUrl, IMAGE_URL);
});

// A rebuild: the generator reads the tracks from the raw RSS and from the
// published file with regexes, so those values arrive already escaped.
const ESCAPED_TRACK = 'https://tracks.example/?id=1&amp;v=2';
const BARE_AMP_TRACK = 'https://tracks.example/?id=3&v=4';
const RAW_RSS = `<rss version="2.0" xmlns:podcast="https://podcastindex.org/namespace/1.0"><channel>
  <title>Special Show</title>
  <item><title>Episode 1</title><guid>episode-1</guid>
    <podcast:valueTimeSplit startTime="60" duration="200" remotePercentage="90">
      <podcast:remoteItem feedGuid="${SHOW_GUID}" itemGuid="${ESCAPED_TRACK}"/>
    </podcast:valueTimeSplit>
    <podcast:valueTimeSplit startTime="300" duration="200" remotePercentage="90">
      <podcast:remoteItem feedGuid="${SHOW_GUID}" itemGuid="${BARE_AMP_TRACK}"/>
    </podcast:valueTimeSplit>
  </item>
</channel></rss>`;

const server = createServer((req, res) => {
  res.statusCode = req.url === '/feed.xml' ? 200 : 404;
  res.end(req.url === '/feed.xml' ? RAW_RSS : '');
});
// The local copies each build writes; deleted when the tests end.
const playlistsDirs = [];
before(() => new Promise((resolve) => server.listen(0, '127.0.0.1', resolve)));
after(() => {
  for (const dir of playlistsDirs) rmSync(dir, { recursive: true, force: true });
  server.closeAllConnections();
  return new Promise((resolve) => server.close(resolve));
});

async function rebuild(published) {
  const pushed = [];
  const playlistsDir = mkdtempSync(join(tmpdir(), 'escaping-'));
  playlistsDirs.push(playlistsDir);
  const generator = new RSSPlaylistGenerator({
    enableGitHubSync: true,
    playlistsDir,
    podping: { enabled: false }
  });
  generator.parser = {
    parseURL: async () => ({ title: 'Special Show', link: LINK, items: [{ title: 'Episode 1', guid: 'episode-1' }] })
  };
  generator.githubSync = {
    getFileContent: async () => published,
    updateFile: async (path, xml) => pushed.push(xml)
  };
  const result = await generator.generatePlaylistFromRSS(hostileFeedConfig({
    rssUrl: `http://127.0.0.1:${server.address().port}/feed.xml`
  }));
  assert.equal(result.success, true, result.error);
  return pushed[0];
}

test('a rebuild writes tracks read from XML escaped once, also when it reads its own output back', async () => {
  const first = await rebuild(null);
  const second = await rebuild(first);

  for (const xml of [first, second]) {
    const tracks = tracksOf(channelOf(xml)).filter((attrs) => attrs.itemGuid);
    assert.deepEqual(tracks.map((attrs) => attrs.itemGuid), ['https://tracks.example/?id=1&v=2', BARE_AMP_TRACK]);
    assert.doesNotMatch(xml, /&amp;amp;/);
  }
  // A track that was valid XML in the feed is written byte for byte.
  assert.ok(second.includes(`itemGuid="${ESCAPED_TRACK}"`));
});

test('the community playlist escapes every remoteItem value', () => {
  const xml = new CommunityPlaylistAggregator({}).buildPlaylistXml([{ feedGuid: `guid-${SPECIAL}`, itemGuid: TRACK_GUID }]);
  assert.deepEqual(tracksOf(channelOf(xml)), [{ feedGuid: `guid-${SPECIAL}`, itemGuid: TRACK_GUID }]);
});

test('the Small Group playlist escapes every remoteItem value and the image URL', () => {
  const xml = buildPlaylistXml(
    [{ feedGuid: `guid-${SPECIAL}`, feedUrl: TRACK_URL, itemGuid: TRACK_GUID, medium: `video${SPECIAL}` }],
    { imageUrl: IMAGE_URL, pubDate: 'Sat, 28 Nov 2026 00:00:00 GMT' }
  );
  const channel = channelOf(xml);

  assert.deepEqual(tracksOf(channel), [{ feedGuid: `guid-${SPECIAL}`, feedUrl: TRACK_URL, itemGuid: TRACK_GUID, medium: `video${SPECIAL}` }]);
  assert.equal(textOf(kids(channel, 'image')[0], 'url'), IMAGE_URL);
});
