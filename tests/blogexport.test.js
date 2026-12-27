'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const B = require('../blogexport.js');

const FIX = path.join(__dirname, 'fixtures');
const read = (f) => fs.readFileSync(path.join(FIX, f), 'utf8');

function wxrParse(xml) {
  const p = B.parseXml(xml);
  assert.equal(p.ok, true, p.error);
  const channel = p.root.children.find((c) => c.local === 'channel');
  const items = channel.children.filter((c) => c.local === 'item');
  return { root: p.root, channel, items };
}
function field(node, local) {
  const c = node.children.find((x) => x.local === local);
  return c ? c.text : undefined;
}
function miniRss(itemsXml, channelExtra) {
  return '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/" ' +
    'xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title><![CDATA[Test &amp; Blog]]></title>' +
    '<link>https://blog.example/</link><description><![CDATA[A test blog]]></description><language>en-GB</language>' +
    (channelExtra || '') + itemsXml + '</channel></rss>';
}
function itemXml(o) {
  return '<item><title>' + (o.title != null ? o.title : '<![CDATA[Post]]>') + '</title>' +
    (o.link !== undefined ? '<link>' + o.link + '</link>' : '') +
    (o.guid ? '<guid isPermaLink="false">' + o.guid + '</guid>' : '') +
    (o.date ? '<pubDate>' + o.date + '</pubDate>' : '') +
    (o.author ? '<dc:creator>' + o.author + '</dc:creator>' : '') +
    (o.descXml !== undefined ? o.descXml : (o.desc !== undefined ? '<description><![CDATA[' + o.desc + ']]></description>' : '')) +
    (o.content !== undefined ? '<content:encoded><![CDATA[' + o.content + ']]></content:encoded>' : '') +
    (o.cats ? o.cats.map((c) => '<category><![CDATA[' + c + ']]></category>').join('') : '') +
    (o.enclosure ? o.enclosure : '') +
    '</item>';
}
function csvRows(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') {
        if (s[i + 1] === '"') { cell += '"'; i++; } else q = false;
      } else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\r' && s[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// ---------------- parser: sample fixture ----------------
test('sample fixture parses as RSS with 20 Wix-style items', () => {
  const f = B.parseFeed(read('blog-feed.xml'));
  assert.equal(f.ok, true);
  assert.equal(f.format, 'rss');
  assert.equal(f.empty, false);
  assert.equal(f.items.length, 20);
  assert.equal(f.channel.title, 'Harbour Lane Pottery');
  assert.equal(f.channel.link, 'https://www.harbourlane-pottery.example/blog');
  assert.equal(f.channel.language, 'en');
  assert.equal(f.channel.lastBuildDate, 'Sun, 27 Dec 2026 10:00:00 +0000');
  const it = f.items[0];
  assert.equal(it.title, 'Throwing a bowl that does not crack in the kiln');
  assert.equal(it.slug, 'throwing-a-bowl-that-does-not-crack-in-the-kiln');
  assert.equal(it.author, 'Maya Lindqvist');
  assert.equal(it.dateIso, '2026-12-26T10:00:00Z');
  assert.equal(it.dateRfc, 'Sat, 26 Dec 2026 10:00:00 +0000');
  assert.equal(it.dateGmt, '2026-12-26 10:00:00');
  assert.equal(it.day, '2026-12-26');
  assert.equal(it.bodyKind, 'excerpt');
  assert.equal(it.cutOff, true);
  assert.match(it.coverImage, /^https:\/\/static\.wixstatic\.com\/media\/sample-harbourlane-01/);
  assert.deepEqual(it.categories, ['Glazing']);
  assert.ok(it.excerptPlain.length >= 480 && it.excerptPlain.length <= 500, String(it.excerptPlain.length));
  assert.ok(it.excerptPlain.endsWith('...'));
  assert.match(it.excerptHtml, /^<p>[\s\S]*<\/p>$/);
  assert.equal(f.items[1].title, 'Glazes & firing: what "cone 6" means <for beginners>');
  assert.equal(f.items[1].author, 'Tom Okafor');
  assert.equal(f.items[19].author, 'Tom Okafor');
});

test('cut-off flag: ends with ... or 480+ chars, full text is never cut off', () => {
  const xml = miniRss(
    itemXml({ title: 'a', link: 'https://blog.example/post/a', desc: 'x'.repeat(480) }) +
    itemXml({ title: 'b', link: 'https://blog.example/post/b', desc: 'x'.repeat(479) }) +
    itemXml({ title: 'c', link: 'https://blog.example/post/c', desc: 'Short excerpt...' }) +
    itemXml({ title: 'd', link: 'https://blog.example/post/d', desc: 'x'.repeat(500) + '...', content: '<p>Whole body here</p>' }) +
    itemXml({ title: 'e', link: 'https://blog.example/post/e', desc: 'Unicode end\u2026' })
  );
  const f = B.parseFeed(xml);
  assert.equal(f.ok, true);
  const flags = f.items.map((i) => i.cutOff);
  assert.deepEqual(flags, [true, false, true, false, true]);
  assert.equal(f.items[3].bodyKind, 'full');
  assert.equal(B.feedCheck(f).cutOff, 3);
});

test('CDATA is kept raw, XML entities and HTML entities decode in text fields', () => {
  const xml = miniRss(
    itemXml({ title: 'Fish &amp; chips &lt;today&gt; &quot;now&quot;', link: 'https://blog.example/post/one', desc: 'CDATA title stays' }) +
    '<item><title><![CDATA[Fish & chips <today> "now" ' + '\u2019' + ']]></title>' +
    '<description><![CDATA[It&#8217;s a &rsquo;test&rsquo; with &amp; &lt;b&gt;tags&lt;/b&gt;]]></description>' +
    '<link>https://blog.example/post/two</link></item>'
  );
  const f = B.parseFeed(xml);
  assert.equal(f.ok, true);
  assert.equal(f.items[0].title, 'Fish & chips <today> "now"');
  assert.equal(f.items[1].title, 'Fish & chips <today> "now" \u2019');
  assert.equal(f.items[1].excerptPlain, 'It\u2019s a \u2019test\u2019 with & <b>tags</b>');
  assert.equal(f.items[1].excerptIsHtml, false);
  assert.equal(f.items[1].excerptHtml, '<p>It\u2019s a \u2019test\u2019 with &amp; &lt;b&gt;tags&lt;/b&gt;</p>');
});

test('cover image comes from an image enclosure, with media:content and media:thumbnail fallbacks', () => {
  const xml = '<?xml version="1.0"?><rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>T</title><link>https://b.example/</link><description>d</description>' +
    itemXml({ title: 'one', link: 'https://b.example/post/one', enclosure: '<enclosure url="https://static.wixstatic.com/media/a.png" length="0" type="image/png"/>' }) +
    itemXml({ title: 'two', link: 'https://b.example/post/two', enclosure: '<enclosure url="https://b.example/file.pdf" length="10" type="application/pdf"/><media:content url="https://b.example/two.jpg" medium="image"/>' }) +
    itemXml({ title: 'three', link: 'https://b.example/post/three', enclosure: '<media:thumbnail url="https://b.example/three.jpg"/>' }) +
    itemXml({ title: 'four', link: 'https://b.example/post/four' }) +
    '</channel></rss>';
  const f = B.parseFeed(xml);
  assert.equal(f.ok, true);
  assert.deepEqual(f.items.map((i) => i.coverImage), [
    'https://static.wixstatic.com/media/a.png', 'https://b.example/two.jpg', 'https://b.example/three.jpg', ''
  ]);
});

test('Atom feed: entries, links, author, categories, content, enclosure and summary-only', () => {
  const xml = '<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom" xml:lang="de">' +
    '<title>Atom Blog</title><link href="https://atom.example/" rel="alternate"/><link href="https://atom.example/feed.xml" rel="self"/>' +
    '<subtitle>Notes</subtitle><updated>2026-12-20T08:00:00Z</updated>' +
    '<entry><title>First atom</title><link rel="alternate" href="https://atom.example/post/first-atom"/>' +
    '<id>tag:atom.example,2026:1</id><published>2026-12-19T08:00:00Z</published><updated>2026-12-20T08:00:00Z</updated>' +
    '<author><name>Ada Lovelace</name></author><category term="Notes"/><category term="Math"/>' +
    '<summary>Short summary</summary><content type="html">&lt;p&gt;Hello &lt;strong&gt;world&lt;/strong&gt;&lt;/p&gt;</content>' +
    '<link rel="enclosure" href="https://atom.example/img.jpg" type="image/jpeg"/></entry>' +
    '<entry><title>Second atom</title><link href="https://atom.example/post/second-atom"/><id>tag:atom.example,2026:2</id>' +
    '<updated>2026-12-18T09:30:00Z</updated><author><name>Grace</name></author><summary>Only a summary here</summary></entry>' +
    '</feed>';
  const f = B.parseFeed(xml);
  assert.equal(f.ok, true);
  assert.equal(f.format, 'atom');
  assert.equal(f.channel.title, 'Atom Blog');
  assert.equal(f.channel.link, 'https://atom.example/');
  assert.equal(f.channel.description, 'Notes');
  assert.equal(f.channel.language, 'de');
  assert.equal(f.items.length, 2);
  const a = f.items[0];
  assert.equal(a.title, 'First atom');
  assert.equal(a.link, 'https://atom.example/post/first-atom');
  assert.equal(a.guid, 'tag:atom.example,2026:1');
  assert.equal(a.dateIso, '2026-12-19T08:00:00Z');
  assert.equal(a.author, 'Ada Lovelace');
  assert.deepEqual(a.categories, ['Notes', 'Math']);
  assert.equal(a.bodyKind, 'full');
  assert.equal(a.contentIsHtml, true);
  assert.equal(a.bodyText, 'Hello world');
  assert.equal(a.excerptPlain, 'Short summary');
  assert.equal(a.coverImage, 'https://atom.example/img.jpg');
  assert.equal(a.slug, 'first-atom');
  assert.equal(a.cutOff, false);
  const b = f.items[1];
  assert.equal(b.bodyKind, 'excerpt');
  assert.equal(b.dateIso, '2026-12-18T09:30:00Z');
  assert.equal(b.author, 'Grace');
  assert.equal(b.slug, 'second-atom');
  assert.equal(b.excerptPlain, 'Only a summary here');
});

test('content:encoded is used as full text (Blog RSS Feed app shape)', () => {
  const xml = '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" ' +
    'xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/" xmlns:dc="http://purl.org/dc/elements/1.1/">' +
    '<channel><title>App Feed</title><link>https://appfeed.example</link><description>full posts</description>' +
    '<atom:link href="https://appfeed.example/blog-feed.xml" rel="self" type="application/rss+xml"/>' +
    '<item><title>Full &amp; complete</title><link>https://appfeed.example/post/full-post</link>' +
    '<guid isPermaLink="false">https://appfeed.example/post/full-post</guid>' +
    '<pubDate>Mon, 21 Dec 2026 20:46:15 GMT</pubDate><dc:creator>Maya</dc:creator><category>Tips</category>' +
    '<description>Short summary here</description>' +
    '<content:encoded><![CDATA[<h2>Heading</h2><p>Body with <strong>bold</strong> and <a href="https://x.example/">a link</a>.</p>' +
    '<img src="https://static.wixstatic.com/media/a.jpg" alt="Pot">]]></content:encoded>' +
    '<enclosure url="https://static.wixstatic.com/media/cover.jpg" length="0" type="image/jpeg"/></item>' +
    '</channel></rss>';
  const f = B.parseFeed(xml);
  assert.equal(f.ok, true);
  const it = f.items[0];
  assert.equal(it.bodyKind, 'full');
  assert.equal(it.contentIsHtml, true);
  assert.match(it.bodyHtml, /^<h2>Heading<\/h2>/);
  assert.equal(it.excerptPlain, 'Short summary here');
  assert.equal(it.cutOff, false);
  assert.equal(it.wordCount, 7);
  const chk = B.feedCheck(f);
  assert.equal(chk.fullCount, 1);
  assert.equal(chk.excerptCount, 0);
  assert.equal(chk.allFull, true);
  assert.equal(chk.hasFullText, true);
  assert.ok(!chk.missing.includes('full-text'));
  const md = B.postToMarkdown(it, {});
  assert.ok(md.includes('content: full'));
  assert.ok(md.includes('## Heading\n\nBody with **bold** and [a link](https://x.example/).\n\n![Pot](https://static.wixstatic.com/media/a.jpg)'), md);
  const wxr = wxrParse(B.buildWxr(f, { now: new Date('2026-12-27T12:00:00Z') }));
  const content = field(wxr.items[0], 'encoded');
  assert.ok(content.startsWith('<h2>Heading</h2>'));
  assert.ok(!content.includes('Converted from Wix RSS excerpt'));
});

test('invalid XML, non-feed XML, missing channel and empty feeds are handled', () => {
  let r = B.parseFeed('not xml at all');
  assert.equal(r.ok, false);
  assert.match(r.error, /not valid XML|not look like XML|XML/i);
  r = B.parseFeed('<html><body><p>hello</p></body></html>');
  assert.equal(r.ok, false);
  assert.match(r.error, /not an RSS or Atom feed/);
  assert.match(r.error, /<html>/);
  r = B.parseFeed('<rss version="2.0"><channel><item><title>broken</title></channel></rss>');
  assert.equal(r.ok, false);
  assert.match(r.error, /Mismatched|Unclosed/);
  r = B.parseFeed('<rss version="2.0"><title>no channel</title></rss>');
  assert.equal(r.ok, false);
  assert.match(r.error, /<channel>/);
  r = B.parseFeed('');
  assert.equal(r.ok, false);
  r = B.parseFeed('<?xml version="1.0"?><rss version="2.0"><channel><title>x</title><link>https://x.example/</link><description>d</description></channel></rss>');
  assert.equal(r.ok, true);
  assert.equal(r.empty, true);
  assert.equal(r.items.length, 0);
  r = B.parseFeed('<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>x</title></feed>');
  assert.equal(r.ok, true);
  assert.equal(r.items.length, 0);
});

// ---------------- real public feeds ----------------
test('real Wix feed 1: likecharliesays.com (20 items, all cut off at ~500 chars)', () => {
  const raw = read('real/likecharliesays-blog-feed.xml');
  const f = B.parseFeed(raw);
  assert.equal(f.ok, true);
  assert.equal(f.format, 'rss');
  assert.equal(f.channel.title, 'Like Charlie Says');
  assert.equal(f.items.length, 20);
  const chk = B.feedCheck(f);
  assert.equal(chk.items, 20);
  assert.equal(chk.cutOff, 20);
  assert.equal(chk.excerptCount, 20);
  assert.equal(chk.fullCount, 0);
  assert.equal(chk.withCover, 20);
  assert.deepEqual(chk.authors, ['Charlie Brown']);
  for (const it of f.items) {
    assert.ok(it.excerptPlain.length >= 480 && it.excerptPlain.length <= 500, it.excerptPlain.length + ' ' + it.slug);
    assert.ok(it.excerptPlain.endsWith('...'));
    assert.equal(it.cutOff, true);
    assert.equal(it.bodyKind, 'excerpt');
    assert.match(it.coverImage, /^https:\/\/static\.wixstatic\.com\/media\//);
    assert.match(it.link, /^https:\/\/www\.likecharliesays\.com\/post\//);
  }
  assert.equal(f.items[0].title, 'Fear not. . .');
  assert.equal(f.items[0].slug, 'fear-not');
  assert.equal(f.items[0].dateIso, '2026-12-21T20:46:15Z');
  assert.equal(f.items[0].author, 'Charlie Brown');
  assert.equal(new Set(f.items.map((i) => i.slug)).size, 20);
  const sm = B.countSitemapPosts(read('real/likecharliesays-blog-posts-sitemap.xml'));
  assert.equal(sm.ok, true);
  assert.equal(sm.kind, 'urlset');
  assert.equal(sm.posts, 246);
  assert.equal(sm.urls, 246);
  const chk2 = B.feedCheck(f, sm);
  assert.deepEqual(chk2.sitemap, { posts: 246, urls: 246, notInFeed: 226 });
});

test('real Wix feed 2: gtsdesignstream.com (categories, 4 authors, mixed excerpt lengths)', () => {
  const f = B.parseFeed(read('real/gtsdesignstream-blog-feed.xml'));
  assert.equal(f.ok, true);
  assert.equal(f.channel.title, 'MAS');
  assert.equal(f.items.length, 20);
  const chk = B.feedCheck(f);
  assert.equal(chk.items, 20);
  assert.equal(chk.cutOff, 0);
  assert.equal(chk.excerptCount, 20);
  assert.equal(chk.withCover, 20);
  assert.equal(chk.withCategories, 20);
  assert.ok(chk.authors.includes('Grant Gunderson'));
  assert.equal(chk.authors.length, 4);
  const first = f.items[0];
  assert.equal(first.title, '26,000 CFM SA/ 10,000 CFM OA Indoor Reconomizer');
  assert.equal(first.slug, '26-000-cfm-sa--10-000-cfm-oa-indoor-reconomizer');
  assert.equal(first.author, 'Grant Gunderson');
  assert.equal(first.categories[0], 'Indoor ERV');
  assert.ok(first.categories.includes('Energy Recovery Wheel'));
  assert.equal(first.dateIso, '2026-04-20T12:48:48Z');
  assert.equal(new Set(f.items.map((i) => i.slug)).size, 20);
  for (const it of f.items) {
    assert.equal(it.bodyKind, 'excerpt');
    assert.equal(it.cutOff, false);
    assert.ok(it.excerptPlain.length < 480);
    assert.match(it.coverImage, /^https:\/\/static\.wixstatic\.com\//);
  }
  // converters run cleanly on the real feed
  const wxr = wxrParse(B.buildWxr(f, { now: new Date('2026-12-27T12:00:00Z') }));
  assert.equal(wxr.items.length, 20);
  assert.equal(field(wxr.items[0], 'post_name'), '26-000-cfm-sa--10-000-cfm-oa-indoor-reconomizer');
  assert.ok(field(wxr.items[0], 'encoded').includes('Converted from Wix RSS excerpt.'));
  const rows = csvRows(B.postsCsv(f));
  assert.equal(rows.length, 21);
  assert.equal(rows[1][0], '26,000 CFM SA/ 10,000 CFM OA Indoor Reconomizer');
  const files = B.buildMarkdownFiles(f);
  assert.equal(files.length, 22);
  assert.equal(files[0].name, '2026-04-20-26-000-cfm-sa--10-000-cfm-oa-indoor-reconomizer.md');
});

// ---------------- slugs ----------------
test('slugify and slugFromLink', () => {
  assert.equal(B.slugify('Hello, W\u00f6rld! \u00dcn\u00efcode & stuff'), 'hello-world-unicode-stuff');
  assert.equal(B.slugify('  --Already--Slugged--  '), 'already-slugged');
  assert.equal(B.slugify('A/B testing: 101 ideas'), 'a-b-testing-101-ideas');
  assert.equal(B.slugify(''), '');
  assert.equal(B.slugFromLink('https://site.example/post/Fear-Not'), 'fear-not');
  assert.equal(B.slugFromLink('https://site.example/en/post/niobium-target-scrap/'), 'niobium-target-scrap');
  assert.equal(B.slugFromLink('https://site.example/post/sa--10-000'), 'sa--10-000');
  assert.equal(B.slugFromLink('https://site.example/blog/some-post?x=1#y'), 'some-post');
  assert.equal(B.slugFromLink(''), '');
  assert.equal(B.sanitizeName('../evil/name?.md'), 'evil-name-.md');
});

// ---------------- WXR ----------------
test('WXR: namespaces, escaping, CDATA split, control chars, dates, duplicate slugs, excerpt mark', () => {
  const xml = miniRss(
    itemXml({ title: '<![CDATA[A & B < C > D "quoted" ]]]]><![CDATA[> and end]]>', link: 'https://blog.example/post/same-slug', date: 'Mon, 21 Dec 2026 20:46:15 GMT', author: 'Maya & Co', descXml: '<description>First body with ]]&gt; inside and &amp;#x1; control</description>' }) +
    itemXml({ title: 'Second', link: 'https://blog.example/post/same-slug', date: 'Tue, 22 Dec 2026 08:00:00 GMT', author: 'Tom', desc: 'Second body', cats: ['Glazing', 'Café Tips'] }) +
    itemXml({ title: 'No date item', link: 'https://blog.example/post/third', desc: 'Third body', content: '<p>Full third</p>' })
  );
  const f = B.parseFeed(xml);
  assert.equal(f.ok, true);
  const out = B.buildWxr(f, { now: new Date('2026-12-27T12:00:00Z') });
  assert.ok(out.startsWith('<?xml version="1.0" encoding="UTF-8" ?>'));
  assert.ok(out.includes('xmlns:wp="http://wordpress.org/export/1.2/"'));
  assert.ok(out.includes('xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/"'));
  assert.ok(out.includes('xmlns:content="http://purl.org/rss/1.0/modules/content/"'));
  assert.ok(out.includes('<wp:wxr_version>1.2</wp:wxr_version>'));
  assert.equal(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(out), false, 'no invalid XML 1.0 control chars');
  const p = wxrParse(out);
  assert.equal(p.channel.children.find((c) => c.local === 'title').text, 'Test & Blog');
  assert.equal(field(p.channel, 'language'), 'en-GB');
  assert.equal(field(p.channel, 'wxr_version'), '1.2');
  assert.equal(field(p.channel, 'base_site_url'), 'https://blog.example');
  assert.equal(p.items.length, 3);
  assert.equal(field(p.items[0], 'title'), 'A & B < C > D "quoted" ]]> and end');
  assert.equal(field(p.items[0], 'creator'), 'Maya & Co');
  assert.equal(field(p.items[0], 'pubDate'), 'Mon, 21 Dec 2026 20:46:15 +0000');
  assert.equal(field(p.items[0], 'post_date'), '2026-12-21 20:46:15');
  assert.equal(field(p.items[0], 'post_date_gmt'), '2026-12-21 20:46:15');
  assert.equal(field(p.items[1], 'post_date'), '2026-12-22 08:00:00');
  assert.equal(field(p.items[2], 'post_date'), '1970-01-01 00:00:00');
  assert.equal(field(p.items[2], 'pubDate'), 'Tue, 22 Dec 2026 08:00:00 +0000');
  assert.equal(field(p.items[0], 'post_name'), 'same-slug');
  assert.equal(field(p.items[1], 'post_name'), 'same-slug-2');
  assert.equal(field(p.items[2], 'post_name'), 'third');
  assert.deepEqual(p.items.map((i) => field(i, 'post_id')), ['1', '2', '3']);
  assert.ok(p.items.every((i) => field(i, 'status') === 'publish' && field(i, 'post_type') === 'post'));
  // excerpt items get the visible note by default; full text does not
  const c0 = field(p.items[0], 'encoded');
  assert.ok(c0.startsWith('<p><em>Converted from Wix RSS excerpt.</em></p>\n'));
  assert.ok(c0.includes('First body with ]]&gt; inside and  control'), c0);
  const c2 = field(p.items[2], 'encoded');
  assert.equal(c2, '<p>Full third</p>');
  // mark excerpts off
  const out2 = B.buildWxr(f, { now: new Date('2026-12-27T12:00:00Z'), markExcerpts: false });
  const p2 = wxrParse(out2);
  assert.ok(!field(p2.items[0], 'encoded').includes('Converted from Wix RSS excerpt'));
  assert.ok(field(p2.items[0], 'encoded').includes('First body'));
  // categories become WordPress tags with slugged nicenames
  const cats = p.items[1].children.filter((c) => c.local === 'category');
  assert.equal(cats.length, 2);
  assert.equal(cats[0].attrs.domain, 'post_tag');
  assert.equal(cats[0].attrs.nicename, 'glazing');
  assert.equal(cats[0].text, 'Glazing');
  assert.equal(cats[1].attrs.nicename, 'cafe-tips');
  assert.equal(cats[1].text, 'Caf\u00e9 Tips');
  // excerpt:encoded holds the plain excerpt
  assert.equal(field(p.items[0], 'encoded_excerpt') === undefined, true);
  const ex0 = p.items[0].children.find((c) => c.local === 'encoded' && c.name === 'excerpt:encoded');
  assert.ok(ex0 && ex0.text.startsWith('First body with ]]> inside and'));
});

// ---------------- Markdown ----------------
test('HTML to Markdown: headings, lists, links, bold, italic, images, code, quotes, entities', () => {
  const html = '<h1>Title</h1><p>Hello <strong>bold</strong> and <em>italic</em> with ' +
    '<a href="https://example.com/x" title="T">a link</a>.</p>' +
    '<ul><li>One</li><li>Two</li></ul><ol><li>First</li><li>Second</li></ol>' +
    '<blockquote><p>Quoted line</p></blockquote>' +
    '<pre><code>const a = 1 &lt; 2;</code></pre>' +
    '<p>Use <code>x = 1</code> now &amp; then &copy;.</p>' +
    '<p>Line<br>break</p><img src="https://example.com/p.jpg" alt="Pot">';
  const md = B.htmlToMarkdown(html);
  assert.ok(md.includes('# Title'), md);
  assert.ok(md.includes('Hello **bold** and *italic* with [a link](https://example.com/x "T").'), md);
  assert.ok(md.includes('- One\n- Two'), md);
  assert.ok(md.includes('1. First\n2. Second'), md);
  assert.ok(md.includes('> Quoted line'), md);
  assert.ok(md.includes('```\nconst a = 1 < 2;\n```'), md);
  assert.ok(md.includes('Use `x = 1` now & then \u00a9.'), md);
  assert.ok(md.includes('Line\nbreak'), md);
  assert.ok(md.includes('![Pot](https://example.com/p.jpg)'), md);
  assert.equal(B.htmlToMarkdown('<script>alert(1)</script><p>Safe</p>'), 'Safe');
});

test('Markdown front matter: quoted YAML, dates, source/content labels, plain-text paragraphs', () => {
  const f = B.parseFeed(miniRss(
    itemXml({ title: '<![CDATA[He said "hi" & left \\ bye]]>', link: 'https://blog.example/post/yaml-test', date: 'Mon, 21 Dec 2026 20:46:15 GMT', author: 'A "B"', desc: 'First paragraph.\n\nSecond paragraph with "quotes".' }) +
    itemXml({ title: 'Full one', link: 'https://blog.example/post/full-one', date: 'Sun, 20 Dec 2026 09:00:00 GMT', desc: 'Summary', content: '<p>HTML <b>body</b></p>' })
  ));
  const md0 = B.postToMarkdown(f.items[0], {});
  const lines = md0.split('\n');
  assert.equal(lines[0], '---');
  assert.equal(lines[1], 'title: "He said \\"hi\\" & left \\\\ bye"');
  assert.equal(lines[2], 'date: 2026-12-21T20:46:15Z');
  assert.equal(lines[3], 'slug: "yaml-test"');
  assert.equal(lines[4], 'author: "A \\"B\\""');
  assert.equal(lines[5], 'link: "https://blog.example/post/yaml-test"');
  assert.equal(lines[6], 'image: ""');
  assert.equal(lines[7], 'source: wix');
  assert.equal(lines[8], 'content: rss-excerpt');
  assert.equal(lines[9], '---');
  assert.ok(md0.endsWith('First paragraph.\n\nSecond paragraph with "quotes".\n'));
  const md1 = B.postToMarkdown(f.items[1], {});
  assert.ok(md1.includes('image: ""'));
  assert.ok(md1.includes('content: full'));
  assert.ok(md1.endsWith('HTML **body**\n'));
  assert.ok(!md1.includes('\r'));
});

test('Markdown ZIP file list: sanitised names, duplicates suffixed -2, posts.csv and README.txt', () => {
  const f = B.parseFeed(miniRss(
    itemXml({ title: 'Dup', link: 'https://blog.example/post/dup', date: 'Mon, 21 Dec 2026 20:46:15 GMT', desc: 'one' }) +
    itemXml({ title: 'Dup two', link: 'https://blog.example/post/dup', date: 'Mon, 21 Dec 2026 20:46:15 GMT', desc: 'two' }) +
    itemXml({ title: 'No date', link: 'https://blog.example/post/../../evil name', desc: 'three' })
  ));
  const files = B.buildMarkdownFiles(f, {});
  const names = files.map((x) => x.name);
  assert.equal(names[0], '2026-12-21-dup.md');
  assert.equal(names[1], '2026-12-21-dup-2.md');
  assert.match(names[2], /^undated-[a-z0-9-]+\.md$/);
  assert.ok(!names[2].includes('..'));
  assert.equal(names[3], 'posts.csv');
  assert.equal(names[4], 'README.txt');
  assert.ok(files[3].data.startsWith('\uFEFFtitle,date,author,slug,link,cover_image,word_count,content\r\n'));
  assert.ok(files[4].data.includes('Posts in this ZIP: 3'));
  assert.ok(files[4].data.includes('Not affiliated with Wix.com.'));
  assert.ok(files[4].data.includes('at most 20 items'));
});

// ---------------- CSV ----------------
test('CSV: UTF-8 BOM, header, RFC 4180 quoting, semicolon option, formula guard, CRLF', () => {
  const f = B.parseFeed(miniRss(
    itemXml({ title: '<![CDATA[=SUM(A1:A2)]]>', link: 'https://blog.example/post/one', date: 'Mon, 21 Dec 2026 20:46:15 GMT', author: '+plus', desc: 'Hello, "world"\nnext line' }) +
    itemXml({ title: '<![CDATA[-minus]]>', link: 'https://blog.example/post/two', date: 'Tue, 22 Dec 2026 08:00:00 GMT', author: '@at', desc: 'tab\there' }) +
    itemXml({ title: '<![CDATA[Plain title]]>', link: 'https://blog.example/post/three', desc: 'one two three four' })
  ));
  const csv = B.postsCsv(f, { sep: ',' });
  assert.equal(csv.charCodeAt(0), 0xFEFF);
  const body = csv.slice(1);
  assert.ok(body.endsWith('\r\n'));
  assert.ok(body.startsWith('title,date,author,slug,link,cover_image,word_count,content\r\n'));
  const rows = csvRows(csv);
  assert.equal(rows.length, 4);
  assert.equal(rows[0].length, 8);
  assert.equal(rows[1][0], "'=SUM(A1:A2)");
  assert.equal(rows[1][2], "'+plus");
  assert.equal(rows[1][6], '4');
  assert.equal(rows[1][7], 'Hello, "world" next line');
  assert.equal(rows[2][0], "'-minus");
  assert.equal(rows[2][2], "'@at");
  assert.equal(rows[2][7], 'tab here');
  assert.equal(rows[3][0], 'Plain title');
  assert.equal(rows[3][1], '');
  assert.equal(rows[3][6], '4');
  // raw quoting checks
  assert.ok(body.includes('"Hello, ""world"" next line"'));
  // semicolon mode
  const semi = B.postsCsv(f, { sep: ';' });
  const srows = (() => {
    const out = []; let row = [], cell = '', q = false;
    const s = semi.slice(1);
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true;
      else if (c === ';') { row.push(cell); cell = ''; }
      else if (c === '\r' && s[i + 1] === '\n') { row.push(cell); out.push(row); row = []; cell = ''; i++; }
      else cell += c;
    }
    return out;
  })();
  assert.equal(semi.slice(1).split('\r\n')[0], 'title;date;author;slug;link;cover_image;word_count;content');
  assert.equal(srows[1].length, 8);
  assert.equal(srows[1][0], "'=SUM(A1:A2)");
  assert.equal(srows[1][7], 'Hello, "world" next line');
  // BOM optional
  const noBom = B.postsCsv(f, { bom: false });
  assert.equal(noBom.charCodeAt(0) !== 0xFEFF, true);
  // tab-prefixed cell guarded
  assert.equal(B.csvCell('\t=cmd', ','), "'\t=cmd");
  assert.equal(B.csvCell('a;b', ';'), '"a;b"');
  assert.equal(B.csvCell('it\'s fine', ','), "it's fine");
  assert.equal(B.csvCell('a\nb', ','), '"a\nb"');
  assert.equal(B.csvCell('a"b', ','), '"a""b"');
});

// ---------------- ZIP ----------------
test('ZIP writer: store-only structure, CRC32, and Python zipfile opens it', () => {
  assert.equal(B.crc32(Buffer.from('hello')), 0x3610a686);
  const zip = B.makeZip([
    { name: 'a.txt', data: 'hello' },
    { name: '\u5b50/b.bin', data: new Uint8Array([1, 2, 3]) }
  ], { date: new Date('2026-12-27T10:00:00Z') });
  assert.equal(zip[0], 0x50); assert.equal(zip[1], 0x4b); assert.equal(zip[2], 3); assert.equal(zip[3], 4);
  const len = zip.length;
  assert.deepEqual(Array.from(zip.slice(len - 22, len - 18)), [0x50, 0x4b, 5, 6]);
  const dv = new DataView(zip.buffer);
  assert.equal(dv.getUint16(len - 22 + 10, true), 2, 'EOCD entry count');
  assert.equal(dv.getUint16(6, true), 0x0800, 'UTF-8 flag');
  assert.equal(dv.getUint16(8, true), 0, 'stored (no compression)');
  const tmp = path.join(os.tmpdir(), 'wbe-zip-test-' + process.pid + '.zip');
  try {
    fs.writeFileSync(tmp, Buffer.from(zip));
    const py = 'import sys, zipfile\n' +
      'z = zipfile.ZipFile(sys.argv[1])\n' +
      'assert z.testzip() is None\n' +
      'print(",".join(z.namelist()))\n' +
      'print(z.read("a.txt").decode("utf-8"))\n' +
      'print(z.infolist()[0].compress_type)\n';
    const out = execFileSync('python3', ['-I', '-c', py, tmp], { encoding: 'utf8' }).trim().split('\n');
    assert.equal(out[0], 'a.txt,\u5b50/b.bin');
    assert.equal(out[1], 'hello');
    assert.equal(out[2], '0');
  } finally {
    try { fs.unlinkSync(tmp); } catch (e) { /* ignore */ }
  }
});

test('Markdown ZIP from the sample feed opens in Python zipfile with 20 posts, posts.csv and README.txt', () => {
  const f = B.parseFeed(read('blog-feed.xml'));
  const zip = B.buildMarkdownZip(f, { date: new Date('2026-12-27T10:00:00Z') });
  const tmp = path.join(os.tmpdir(), 'wbe-mdzip-test-' + process.pid + '.zip');
  try {
    fs.writeFileSync(tmp, Buffer.from(zip));
    const py = 'import sys, zipfile, json\n' +
      'z = zipfile.ZipFile(sys.argv[1])\n' +
      'assert z.testzip() is None\n' +
      'names = z.namelist()\n' +
      'mds = [n for n in names if n.endswith(".md")]\n' +
      'print(json.dumps({"names": names, "mds": len(mds), "first": mds[0], "md": z.read(mds[0]).decode("utf-8"),\n' +
      '  "csvHead": z.read("posts.csv")[:3].hex(), "csvLines": z.read("posts.csv").decode("utf-8-sig").count("\\r\\n"),\n' +
      '  "readme": z.read("README.txt").decode("utf-8")[:400]}))\n';
    const res = JSON.parse(execFileSync('python3', ['-I', '-c', py, tmp], { encoding: 'utf8' }));
    assert.equal(res.mds, 20);
    assert.equal(res.names.length, 22);
    assert.ok(res.names.includes('posts.csv') && res.names.includes('README.txt'));
    assert.match(res.first, /^\d{4}-\d{2}-\d{2}-[a-z0-9-]+\.md$/);
    assert.ok(res.md.startsWith('---\n'));
    assert.ok(res.md.includes('source: wix'));
    assert.ok(res.md.includes('content: rss-excerpt'));
    assert.equal(res.csvHead, 'efbbbf');
    assert.equal(res.csvLines, 21);
    assert.ok(res.readme.includes('Harbour Lane Pottery'));
  } finally {
    try { fs.unlinkSync(tmp); } catch (e) { /* ignore */ }
  }
});

// ---------------- sitemap ----------------
test('sitemap counting: urlset, sitemap index, mixed URLs, bad XML', () => {
  const sm = B.countSitemapPosts(read('blog-posts-sitemap.xml'));
  assert.deepEqual({ ok: sm.ok, kind: sm.kind, urls: sm.urls, posts: sm.posts }, { ok: true, kind: 'urlset', urls: 46, posts: 46 });
  const idx = B.countSitemapPosts('<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    '<sitemap><loc>https://x.example/sitemap-pages.xml</loc></sitemap>' +
    '<sitemap><loc>https://x.example/blog-posts-sitemap.xml</loc></sitemap>' +
    '<sitemap><loc>https://x.example/products-sitemap.xml</loc></sitemap></sitemapindex>');
  assert.equal(idx.ok, true);
  assert.equal(idx.kind, 'index');
  assert.equal(idx.sitemaps, 3);
  assert.equal(idx.posts, 0);
  const mixed = B.countSitemapPosts('<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    '<url><loc>https://x.example/post/a</loc></url>' +
    '<url><loc>https://x.example/en/post/b?ref=nav</loc></url>' +
    '<url><loc>https://x.example/about</loc></url>' +
    '<url><loc>https://x.example/product/widget</loc></url></urlset>');
  assert.equal(mixed.kind, 'urlset');
  assert.equal(mixed.urls, 4);
  assert.equal(mixed.posts, 2);
  assert.equal(B.countSitemapPosts('not xml').ok, false);
  const wrong = B.countSitemapPosts('<rss version="2.0"><channel/></rss>');
  assert.equal(wrong.ok, false);
  assert.match(wrong.error, /not a sitemap/);
});

// ---------------- feed check ----------------
test('feed check numbers for the sample feed and sitemap', () => {
  const f = B.parseFeed(read('blog-feed.xml'));
  const chk = B.feedCheck(f);
  assert.equal(chk.items, 20);
  assert.equal(chk.cutOff, 14);
  assert.equal(chk.excerptCount, 20);
  assert.equal(chk.fullCount, 0);
  assert.equal(chk.allFull, false);
  assert.equal(chk.hasFullText, false);
  assert.deepEqual(chk.authors, ['Maya Lindqvist', 'Tom Okafor']);
  assert.equal(chk.withCover, 20);
  assert.equal(chk.withCategories, 12);
  assert.equal(B.fmtIso(chk.newestMs), '2026-12-26T10:00:00Z');
  assert.equal(B.fmtIso(chk.oldestMs), '2026-10-30T10:00:00Z');
  assert.deepEqual(chk.missing, ['full-text', 'body-images', 'drafts', 'attachments', 'comments', 'site-pages']);
  assert.equal(chk.sitemap, null);
  const sm = B.countSitemapPosts(read('blog-posts-sitemap.xml'));
  const chk2 = B.feedCheck(f, sm);
  assert.deepEqual(chk2.sitemap, { posts: 46, urls: 46, notInFeed: 26 });
  // sitemap with fewer posts than the feed never reports a negative
  const fewer = B.countSitemapPosts(B.sampleSitemap(12));
  assert.equal(B.feedCheck(f, fewer).sitemap.notInFeed, 0);
  // sitemap index is reported as an index, not a post count
  const idx = B.countSitemapPosts('<?xml version="1.0"?><sitemapindex><sitemap><loc>https://x.example/a.xml</loc></sitemap></sitemapindex>');
  const chk3 = B.feedCheck(f, idx);
  assert.equal(chk3.sitemap.index, true);
  assert.equal(chk3.sitemap.sitemaps, 1);
});

test('sample feed and sitemap generators are dated relative to today', () => {
  const xml = B.sampleFeed('2027-03-10');
  const f = B.parseFeed(xml);
  assert.equal(f.ok, true);
  assert.equal(f.items.length, 20);
  assert.equal(B.fmtIso(f.items[0].dateMs), '2027-03-09T10:00:00Z');
  assert.equal(B.fmtIso(f.items[19].dateMs), '2027-01-11T10:00:00Z');
  const chk = B.feedCheck(f);
  assert.equal(chk.cutOff, 14);
  assert.equal(chk.authors.length, 2);
  assert.equal(chk.withCover, 20);
  const sm = B.countSitemapPosts(B.sampleSitemap(46));
  assert.equal(sm.posts, 46);
  assert.equal(B.feedCheck(f, sm).sitemap.notInFeed, 26);
});

test('real output of our Blog RSS Feed: Full-Text app is read as full text', () => {
  const f = B.parseFeed(read('real/blog-rss-feed-app-devsite.xml'));
  assert.equal(f.ok, true);
  assert.equal(f.items.length, 20);
  const chk = B.feedCheck(f);
  assert.equal(chk.fullCount, 20);
  assert.equal(chk.excerptCount, 0);
  assert.equal(chk.allFull, true);
  assert.equal(chk.cutOff, 0);
  assert.equal(chk.withCover, 20);
  assert.ok(!chk.missing.includes('full-text'));
  const first = f.items[0];
  assert.equal(first.title, 'Lettuce all year');
  assert.equal(first.slug, 'lettuce-all-year');
  assert.equal(first.bodyKind, 'full');
  assert.equal(first.contentIsHtml, true);
  assert.equal(first.dateIso, '2026-11-07T18:06:31Z');
  assert.match(first.coverImage, /^https:\/\/static\.wixstatic\.com\/media\//);
  assert.equal(first.excerptPlain, 'Short notes on lettuce all year.');
  const md = B.postToMarkdown(first, {});
  assert.ok(md.includes('content: full'));
  assert.ok(md.includes('## What worked'));
  assert.ok(md.includes('We tried it **three times** and kept notes.'));
  assert.ok(md.includes('![Lettuce all year](https://static.wixstatic.com/media/'));
  const wxr = B.buildWxr(f, { now: new Date('2026-12-27T12:00:00Z') });
  const p = wxrParse(wxr);
  assert.equal(p.items.length, 20);
  assert.ok(field(p.items[0], 'encoded').includes('<h2>What worked</h2>'));
  assert.ok(!field(p.items[0], 'encoded').includes('Converted from Wix RSS excerpt'));
});
