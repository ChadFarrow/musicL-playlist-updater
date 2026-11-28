import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeXml, escapeXmlKeepingEntities, decodeXmlEntities, extractRemoteItems } from './xml.js';

test('escapeXml escapes all five XML special characters', () => {
  assert.equal(
    escapeXml(`Tom & Jerry's <"show">`),
    'Tom &amp; Jerry&apos;s &lt;&quot;show&quot;&gt;'
  );
});

test('escapeXml returns an empty string for empty input', () => {
  assert.equal(escapeXml(undefined), '');
  assert.equal(escapeXml(''), '');
});

test('escapeXmlKeepingEntities leaves valid XML text byte for byte', () => {
  for (const text of ['ac746d09-7c3b-5bcd-b28a-f12d6456ca8f', 'https://x.example/?a=1&amp;b=2', '&lt;&gt;&quot;&apos;&#38;&#x26;', "a > b, it's"]) {
    assert.equal(escapeXmlKeepingEntities(text), text);
  }
});

test('escapeXmlKeepingEntities escapes a bare "&", "<" and \'"\'', () => {
  assert.equal(escapeXmlKeepingEntities('a&b <c> "d" &nbsp; &amp;'), 'a&amp;b &lt;c> &quot;d&quot; &amp;nbsp; &amp;');
  assert.equal(escapeXmlKeepingEntities(undefined), '');
});

test('decodeXmlEntities decodes &amp; last so double-escaped text decodes once', () => {
  assert.equal(decodeXmlEntities('a &amp;lt; b &#39;c&#39;'), "a &lt; b 'c'");
});

test('extractRemoteItems returns decoded feedGuid/itemGuid pairs in document order', () => {
  const xml = `<rss><channel>
    <podcast:remoteItem feedGuid="f1" itemGuid="https://x.com/?a=1&amp;p=2"/>
    <podcast:remoteItem feedGuid='f2' itemGuid='i2'/>
    <podcast:remoteItem feedGuid="f3"/>
  </channel></rss>`;
  assert.deepEqual(extractRemoteItems(xml), [
    { feedGuid: 'f1', itemGuid: 'https://x.com/?a=1&p=2' },
    { feedGuid: 'f2', itemGuid: 'i2' }
  ]);
});
