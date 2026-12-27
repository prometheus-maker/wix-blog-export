# wix-blog-export

**What it is:** Free Wix blog export converter: drop a Wix blog RSS feed (`blog-feed.xml`) to get a WordPress WXR
file, a Markdown ZIP or a CSV in the browser, with a feed check that states the 20-post / ~500-character RSS limit
and offers Blog Backup: Blog Export for the full blog.
**Who it is for:** Wix blog owners exporting or moving their blog to WordPress, Hugo, Ghost, Astro or a spreadsheet;
lead magnet for blog-backup (`Blog Backup: Blog Export`, app id `63812a1b-10a4-458e-8060-4e1910b346ca`).
**Store:** GitHub Pages - https://prometheus-maker.github.io/wix-blog-export/ (live 2026-12-27)
**Status:** live 2026-12-27; published from https://github.com/prometheus-maker/wix-blog-export (Pages via Actions).
**Ids:** repo `prometheus-maker/wix-blog-export` (public, Pages via Actions)
**More:** [README.md](README.md)

## Source

Built from `~/prometheus/research/2026-12-27-bb-magnet.md` sections 4, 6, 7, 8 (chunk A of section 9). Real feed
facts verified read-only on 2026-12-27 (5 Wix blogs fetched with `curl -sL`; 2 committed as fixtures).

## What is in the page

- File drop / picker (accepts feed or sitemap XML), paste XML, best-effort "Try feed URL" (fetch on click only;
  exact CORS failure message with Ctrl+S instructions), "Load sample feed" (invented 20-post Wix-style feed with
  dates relative to today, 14 excerpts cut at ~500 chars, 2 authors, cover images, categories) and "Load sample
  sitemap" (46 posts).
- Feed check board: channel title, items, newest/oldest dates, tiles (posts in feed, cut off at ~500 chars, authors,
  cover images), excerpt/full-text pill, coverage bar (feed items vs sitemap posts), "In this feed" and "Not in the
  feed" lists, optional sitemap count sentence ("Your sitemap lists N posts; the RSS feed carries 20; N−20 posts are
  not in this export."), and the in-card CTA (`lmi-blogbackup-cta-check`).
- Outputs: WXR (`wix-blog-wordpress.xml`), Markdown ZIP (`wix-blog-markdown.zip` with `.md` files, `posts.csv`,
  `README.txt`) and CSV (`wix-blog-posts.csv`, comma or semicolon, UTF-8 BOM, formula guard); options: mark excerpts
  in WXR (default on), semicolon CSV.
- Per-post preview (Markdown or HTML source) with Copy button.
- How-to (RSS Button element path, direct `blog-feed.xml` address, Ctrl+S save and drop, Blog RSS Feed: Full-Text
  for full-text feeds), post-download notes for WordPress / Hugo / Ghost / Astro, visible FAQ mirrored by FAQPage
  JSON-LD, SoftwareApplication JSON-LD, canonical + OG.
- CTA: top bar (`lmi-blogbackup-cta-top`), feed-check card (`lmi-blogbackup-cta-check`), bottom card
  (`lmi-blogbackup-cta-bottom`), download buttons (`lmi-blogbackup-wxr`, `lmi-blogbackup-md`, `lmi-blogbackup-csv`),
  all to `https://www.wix.com/app-market/prometheus-blog-backup-export`. Prices checked 2026-12-27: Free = 3 newest
  posts; full export $29 once; automatic daily backups $9/mo or $54/year.
- Privacy: no upload; network only page assets, GoatCounter (`gc.zgo.at/count.js` +
  `prometheus-maker.goatcounter.com/count`) and the user-clicked URL try.
- Footer: "Prometheus apps are published by RiverHub d.o.o." and "Not affiliated with Wix.com."

## Tests

- `node --test tests/` — 21 unit tests: sample fixture, cut-off flag, CDATA/entities, enclosures and fallbacks,
  Atom, `content:encoded` full text, invalid/non-feed/empty XML, 2 real public Wix feeds (likecharliesays.com and
  gtsdesignstream.com), our Blog RSS Feed: Full-Text app output, slugs, WXR escaping/dates/duplicate slugs/excerpt
  mark, HTML to Markdown, front matter, ZIP file list, CSV BOM/quoting/semicolon/formula guard, ZIP writer (CRC32 +
  Python `zipfile`), sitemap counting (invented 46, mixed, index, real 246), feed-check numbers, sample generators.
- `~/.local/venv-pw/bin/python tests/e2e.py --shots DIR` — 117 Playwright checks (Chromium): upload feed + sitemap,
  tiles and wording, WXR parsed with Python ElementTree, ZIP opened with `zipfile`, CSV with `csv`, preview + Copy,
  mark-excerpts toggle, paste path with formula guard, URL success/CORS failure/404, sample buttons, real Wix feed
  and real sitemap (246 vs 20 → 226 not in feed), GoatCounter click events, privacy request log, light/dark, mobile
  390 px overflow + 44 px tap targets, JSON-LD mirrors visible FAQ, no console errors.
- `~/.local/venv-browser/bin/python -I ~/prometheus/tools/visual_check.py index.html <shots>` clean;
  `slop_check.py index.html` score 0.00; `design_check.py index.html` exit 0 (6 regex false positives on CSS
  `0 0 NNpx` spacing values). Screenshots desktop dark/light + mobile 390 reviewed by a separate image-reading
  agent; fixes applied for coverage bar, tile alignment and mobile CTA wrap.

## Publish steps left (next chunk; NOT done here)

1. Review the page, then `~/prometheus/tools/new_pages_repo.sh wix-blog-export "<description>" ~/projects/web/wix-blog-export`
   (creates the public Pages repo, workflow, LICENSE exists, commits index.html; add `blogexport.js`, `fonts/`,
   `mark.svg` and `tests/` to the repo too, and keep `blogexport.js?v=<hash>` in sync when blogexport.js changes).
2. Verify live URL 200, fonts loaded, GoatCounter pageview + click events, CTA lands on the Wix listing.
3. Chunk B: link from site tools list + sitemap + `/wix/blog-backup/` page + both notes; IndexNow; visits.py events.
