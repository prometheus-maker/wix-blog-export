# Wix blog export converter

Free, static, in-browser converter for Wix blog RSS feeds. Drop `blog-feed.xml` (or paste the XML, or try a
CORS-friendly URL) to get:

- a WordPress WXR 1.2 file (`wix-blog-wordpress.xml`) for Tools › Import › WordPress,
- a ZIP of Markdown files (`wix-blog-markdown.zip`) with YAML front matter, plus `posts.csv` and `README.txt`,
- a CSV (`wix-blog-posts.csv`) with title, date, author, slug, link, cover image, word count and text.

The feed check shows what a Wix blog RSS feed can and cannot back up: the 20 newest posts, plain-text excerpts cut
off at about 500 characters, cover image only, no body images, drafts, attached files, comments, or site pages.
Dropping `blog-posts-sitemap.xml` counts the posts the feed leaves out. The page states this before the download
buttons and links to Blog Backup: Blog Export for a full export from inside Wix (Free: 3 newest posts; full export
$29 once; automatic daily backups $9 a month or $54 a year).

- No upload, no sign-up: files are read in the browser with `File.text()`; the ZIP is built in the page's own JS
  (store-only writer with CRC32). The only network requests are the page's own fonts and scripts, GoatCounter
  pageview and click counts, and a feed URL the visitor types and chooses to try.
- One page: `index.html` (inline CSS and UI script), `blogexport.js` (parser, feed check, WXR, Markdown, CSV,
  ZIP, sitemap count), `fonts/` (self-hosted Bricolage Grotesque and Figtree, SIL OFL, see `fonts/SOURCE.txt`),
  `mark.svg`.
- CTAs: top bar (`lmi-blogbackup-cta-top`), feed-check card (`lmi-blogbackup-cta-check`), bottom card
  (`lmi-blogbackup-cta-bottom`), and the three download buttons (`lmi-blogbackup-wxr`, `lmi-blogbackup-md`,
  `lmi-blogbackup-csv`), all to `https://www.wix.com/app-market/prometheus-blog-backup-export`.
- Footer: "Prometheus apps are published by RiverHub d.o.o." and "Not affiliated with Wix.com."

## Parser and output rules

- RSS 2.0 and Atom. Fields: title, link, guid, pubDate/updated, dc:creator/author, description/summary,
  content:encoded/content, enclosure image URL (with media:content and media:thumbnail fallbacks), categories.
- CDATA kept raw; XML entities and common HTML entities decoded in text fields; invalid XML 1.0 control characters
  stripped from every output.
- `content:encoded` (for example from our Blog RSS Feed: Full-Text app) is used as full post text and labelled
  "full text"; otherwise `description` is the excerpt, flagged as cut off when it ends in `...`/`…` or reaches 480+
  characters. Markdown and plain-text descriptions keep blank-line paragraphs.
- Slugs come from the link path after `/post/` (preserving the original slug), falling back to a slugified title.
- WXR: WordPress 1.2 namespaces, channel title/link/description/pubDate/language, unique `wp:post_name`, RFC 2822
  `pubDate`, GMT `wp:post_date`, `post_id` 1..n, `wp:status publish`, `wp:post_type post`, feed categories as
  `post_tag`, excerpt-only items prefixed with `<p><em>Converted from Wix RSS excerpt.</em></p>` when "mark excerpts"
  is ticked (default on). `]]>` is split across CDATA sections.
- Markdown: YAML front matter (`title`, `date`, `slug`, `author`, `link`, `image`, `source: wix`,
  `content: rss-excerpt|full`); HTML converted to Markdown (headings, lists, links, bold, italic, images, code,
  quotes, entities); filenames `YYYY-MM-DD-slug.md`, sanitised, duplicates suffixed `-2`.
- CSV: UTF-8 BOM, CRLF, RFC 4180 quoting, comma or semicolon, formula guard prefixing cells that start with
  `= + - @` tab or CR with an apostrophe.
- Errors: non-XML, non-feed XML, missing `<channel>`, empty feeds ("feed has no items"), sitemap index and
  sitemap URLs with no `/post/` links each get a plain message.

## Tests

```sh
node --test tests/                                    # 21 unit tests
~/.local/venv-pw/bin/python tests/e2e.py --shots /tmp/wbe-shots   # 117 Playwright checks + screenshots
```

Unit tests cover the parser, cut-off flag, CDATA/entities, enclosures, Atom, `content:encoded` full text, invalid
and empty XML, WXR escaping and round-trip, HTML to Markdown, front matter, ZIP structure (also opened with Python
`zipfile`), CSV BOM/quoting/semicolon/formula guard, sitemap counting and feed-check numbers. Real fixtures
(`tests/fixtures/real/`, fetched read-only on 2026-12-27; sources in `SOURCE.txt`):

- `likecharliesays-blog-feed.xml` (https://www.likecharliesays.com/blog-feed.xml, 20 items, all excerpts cut off)
- `gtsdesignstream-blog-feed.xml` (https://www.gtsdesignstream.com/blog-feed.xml, 20 items, categories present)
- `likecharliesays-blog-posts-sitemap.xml` (246 post URLs in the sitemap vs 20 in the feed)
- `blog-rss-feed-app-devsite.xml` (our Blog RSS Feed: Full-Text app output: 20 items, all `content:encoded`)

`tests/e2e.py` serves the folder on localhost, stubs GoatCounter and the Wix listing, uploads/pastes/URL-loads the
fixtures, validates the downloaded WXR with Python ElementTree, the ZIP with `zipfile` and the CSV with `csv`,
checks the GoatCounter click events, the privacy request log, mobile 390 px layout, light/dark themes and JSON-LD.

## Status

Live at https://prometheus-maker.github.io/wix-blog-export/ (published 2026-12-27 from
https://github.com/prometheus-maker/wix-blog-export). See `SPEC.md`.
