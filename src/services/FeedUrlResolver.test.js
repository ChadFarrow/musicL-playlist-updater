import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { FeedUrlResolver, cleanFeedUrl, FEED_LOOKUP_BATCH, FEED_LOOKUP_ENDPOINT } from './FeedUrlResolver.js';
import { USER_AGENT } from '../utils/userAgent.js';

const guid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const urlOf = (g) => `https://feeds.example.com/${g}.xml`;

// A post that answers every guid with a record, and records each body it got.
function answering(answer = (g) => ({ url: urlOf(g) })) {
  const bodies = [];
  const post = async (endpoint, body) => {
    bodies.push(body);
    return { status: 200, data: { podcasts: Object.fromEntries(body.guids.map((g) => [g, answer(g)])) } };
  };
  return { post, bodies };
}

const noWait = { gapMs: 0, sleep: async () => {} };

test('the lookup is boostmebitch\'s batch route, 100 guids a request', () => {
  assert.equal(FEED_LOOKUP_ENDPOINT, 'https://www.boostmebitch.com/api/by-guid/batch');
  assert.equal(FEED_LOOKUP_BATCH, 100);
});

test('cleanFeedUrl keeps an http(s) URL, percent-encodes what is not legal in one, and refuses the rest', () => {
  assert.equal(cleanFeedUrl(' https://a.example/f.xml?x=1&y=2 '), 'https://a.example/f.xml?x=1&y=2');
  assert.equal(cleanFeedUrl('http://a.example/f'), 'http://a.example/f');
  // A Podcast Index record of an MSP feed, 2026-12-14.
  assert.equal(
    cleanFeedUrl('https://headstarts.uk/msp/Nathan Abbott/sweet_sunshine/sweet_sunshine.xml'),
    'https://headstarts.uk/msp/Nathan%20Abbott/sweet_sunshine/sweet_sunshine.xml'
  );
  assert.equal(cleanFeedUrl('https://a.example/a"b<c>d'), 'https://a.example/a%22b%3Cc%3Ed');
  assert.equal(cleanFeedUrl('https://a.example/caf\u00e9 %zz'), 'https://a.example/caf%C3%A9%20%25zz');
  // An existing escape is kept, so a URL read back from a published playlist is not encoded twice.
  for (const url of ['https://music.behindthesch3m3s.com/b4ts%20feed/feed.xml', 'https://a.example/a b%20c']) {
    assert.equal(cleanFeedUrl(cleanFeedUrl(url)), cleanFeedUrl(url));
  }
  assert.equal(cleanFeedUrl('https://music.behindthesch3m3s.com/b4ts%20feed/feed.xml'), 'https://music.behindthesch3m3s.com/b4ts%20feed/feed.xml');
  for (const bad of [null, undefined, 42, '', 'ftp://a.example/f', 'javascript:alert(1)', 'https://', 'https:// ', 'a.example/f.xml', 'https://a.example/\ud800']) {
    assert.equal(cleanFeedUrl(bad), null, String(bad));
  }
});

test('250 feeds are asked in 3 requests of at most 100, and each is asked once a run', async () => {
  const { post, bodies } = answering();
  const resolver = new FeedUrlResolver({ post, ...noWait });
  const guids = Array.from({ length: 250 }, (_, i) => guid(i));
  const found = await resolver.resolve([...guids, guids[0]]);
  assert.deepEqual(bodies.map((b) => b.guids.length), [100, 100, 50]);
  assert.equal(found.size, 250);
  assert.equal(found.get(guid(7)), urlOf(guid(7)));
  // A second playlist with the same feeds asks nothing.
  const again = await resolver.resolve(guids.slice(0, 10));
  assert.equal(bodies.length, 3);
  assert.equal(again.size, 10);
});

test('a feed the index does not hold is not asked again; a feed left out of the answer is', async () => {
  const bodies = [];
  const post = async (endpoint, body) => {
    bodies.push(body.guids);
    // guid(1): null, the index has no such feed. guid(2): absent, nobody could ask.
    return { status: 200, data: { podcasts: { [guid(0)]: { url: urlOf(guid(0)) }, [guid(1)]: null } } };
  };
  const resolver = new FeedUrlResolver({ post, ...noWait });
  const first = await resolver.resolve([guid(0), guid(1), guid(2)]);
  assert.deepEqual([...first.keys()], [guid(0)]);
  await resolver.resolve([guid(0), guid(1), guid(2)]);
  assert.deepEqual(bodies, [[guid(0), guid(1), guid(2)], [guid(2)]]);
});

test('a URL from the lookup is encoded, and one that is not an http(s) URL is not used', async () => {
  const { post } = answering((g) => (g === guid(0) ? { url: 'https://a.example/x"><evil/>' }
    : g === guid(1) ? { url: 42 } : g === guid(2) ? { url: 'javascript:alert(1)' } : {}));
  const found = await new FeedUrlResolver({ post, ...noWait }).resolve([guid(0), guid(1), guid(2), guid(3)]);
  assert.deepEqual([...found], [[guid(0), 'https://a.example/x%22%3E%3Cevil/%3E']]);
});

test('a 429 is waited out once, for its Retry-After', async () => {
  const waits = [];
  let calls = 0;
  const post = async (endpoint, body) => {
    calls += 1;
    if (calls === 1) return { status: 429, retryAfter: '7' };
    return { status: 200, data: { podcasts: { [body.guids[0]]: { url: urlOf(body.guids[0]) } } } };
  };
  const resolver = new FeedUrlResolver({ post, gapMs: 0, sleep: async (ms) => waits.push(ms) });
  const found = await resolver.resolve([guid(0)]);
  assert.equal(found.get(guid(0)), urlOf(guid(0)));
  assert.deepEqual(waits, [7000]);
});

test('a failed request ends the lookups of the run, and resolve never throws', async () => {
  for (const post of [
    async () => { throw new Error('ECONNREFUSED'); },
    async () => ({ status: 500, data: 'oops' }),
    async () => ({ status: 200, data: '<html>' }),
    async () => ({ status: 429, retryAfter: '60' })
  ]) {
    let calls = 0;
    const counted = async (...args) => { calls += 1; return post(...args); };
    const resolver = new FeedUrlResolver({ post: counted, ...noWait });
    const guids = Array.from({ length: 150 }, (_, i) => guid(i));
    assert.equal((await resolver.resolve(guids)).size, 0);
    const before = calls;
    assert.equal((await resolver.resolve([guid(999)])).size, 0);
    assert.equal(calls, before, 'no request after the run gave up');
    assert.equal(resolver.down, true);
  }
});

test('requests are spaced at least gapMs apart, to stay under the route\'s 30 a minute', async () => {
  const waits = [];
  const { post } = answering();
  const resolver = new FeedUrlResolver({ post, gapMs: 2100, sleep: async (ms) => waits.push(ms) });
  await resolver.resolve(Array.from({ length: 201 }, (_, i) => guid(i)));
  assert.equal(waits.length, 2);
  for (const ms of waits) assert.ok(ms > 1000 && ms <= 2100, `waited ${ms} ms`);
});

// The real request, to a local server: method, body, User-Agent and a timeout.
const seen = [];
const server = createServer((req, res) => {
  if (req.url === '/redirect') {
    res.statusCode = 307;
    res.setHeader('Location', '/elsewhere');
    res.end();
    return;
  }
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    seen.push({ path: req.url, method: req.method, userAgent: req.headers['user-agent'], type: req.headers['content-type'], body: JSON.parse(body) });
    const { guids } = JSON.parse(body);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ podcasts: Object.fromEntries(guids.map((g) => [g, { url: urlOf(g), title: 'x' }])) }));
  });
});
before(() => new Promise((resolve) => server.listen(0, '127.0.0.1', resolve)));
after(() => {
  server.closeAllConnections();
  return new Promise((resolve) => server.close(resolve));
});

test('a redirect is not followed: the run keeps the URLs it has', async () => {
  const endpoint = `http://127.0.0.1:${server.address().port}/redirect`;
  const resolver = new FeedUrlResolver({ endpoint, gapMs: 0 });
  assert.equal((await resolver.resolve([guid(5)])).size, 0);
  assert.equal(resolver.down, true);
  assert.ok(!seen.some((r) => r.path === '/elsewhere'), 'the body was not sent on');
});

test('the request is a JSON POST of the guids with the shared User-Agent', async () => {
  const endpoint = `http://127.0.0.1:${server.address().port}/api/by-guid/batch`;
  const found = await new FeedUrlResolver({ endpoint, gapMs: 0 }).resolve([guid(1), guid(2)]);
  assert.equal(found.get(guid(2)), urlOf(guid(2)));
  assert.deepEqual(seen.filter((r) => r.path === '/api/by-guid/batch'), [{ path: '/api/by-guid/batch', method: 'POST', userAgent: USER_AGENT, type: 'application/json', body: { guids: [guid(1), guid(2)] } }]);
});
