#!/usr/bin/env python3
"""End-to-end test for the Wix blog export converter page (real Chromium, local HTTP server, stubbed external hosts).
Run: ~/.local/venv-pw/bin/python tests/e2e.py [--shots DIR]
Covers: upload feed + sitemap, feed check tiles and wording, WXR / Markdown ZIP / CSV downloads validated in Python,
preview + copy, mark-excerpts toggle, paste path, formula guard, URL success/failure, sample buttons, real public
Wix feed, light/dark, mobile 390 px, GoatCounter click events, privacy request log, JSON-LD, no console errors."""
import argparse, csv, datetime, functools, http.server, io, os, pathlib, re, socket, sys, tempfile, threading, zipfile
import xml.etree.ElementTree as ET

os.environ.setdefault("LD_LIBRARY_PATH", os.path.expanduser("~/.local/chromelibs/usr/lib/aarch64-linux-gnu"))
from playwright.sync_api import sync_playwright, expect  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures"
LISTING = "https://www.wix.com/app-market/prometheus-blog-backup-export"
PASSED = []
FAILED = []


def check(name, cond, detail=""):
    if cond:
        PASSED.append(name)
        print("PASS", name)
    else:
        FAILED.append(name)
        print("FAIL", name, detail)


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


GC_STUB = r"""
(function () {
  window.__gc = [];
  function send(opts) {
    window.__gc.push(opts);
    var img = new Image();
    img.src = 'https://prometheus-maker.goatcounter.com/count?p=' + encodeURIComponent(opts.path) + '&e=' + (opts.event ? '1' : '0');
  }
  window.goatcounter = window.goatcounter || {};
  window.goatcounter.count = send;
  window.goatcounter.no_onload = true;
  document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-goatcounter-click]') : null;
    if (el) send({ path: el.getAttribute('data-goatcounter-click'), event: true });
  }, true);
  send({ path: location.pathname, event: false });
})();
"""


class Harness:
    """Routes: local server passes through; GoatCounter, Wix and test feed hosts are stubbed; other external = violation."""

    def __init__(self, ctx, base):
        self.ctx = ctx
        self.base = base
        self.gc_beacons = []
        self.external = []
        self.violations = []
        pat = re.compile(r"^https?://(?!127\.0\.0\.1[:/])")
        ctx.route(pat, self._route)

    def _route(self, route):
        url = route.request.url
        self.external.append(url)
        u = re.match(r"https?://([^/:]+)", url)
        host = u.group(1) if u else ""
        if host == "gc.zgo.at" and url.endswith("/count.js"):
            route.fulfill(status=200, content_type="application/javascript", body=GC_STUB)
        elif host == "prometheus-maker.goatcounter.com":
            self.gc_beacons.append(url)
            route.fulfill(status=204, body="")
        elif host == "www.wix.com":
            route.fulfill(status=200, content_type="text/html", body="<title>Wix listing stub</title>ok")
        elif host == "feed.example.test":
            route.fulfill(status=200, content_type="application/rss+xml",
                          headers={"Access-Control-Allow-Origin": "*"},
                          body=(FIX / "blog-feed.xml").read_text())
        elif host == "blocked.example.test":
            route.abort("failed")
        elif host == "missing.example.test":
            route.fulfill(status=404, content_type="text/plain", body="not found")
        else:
            self.violations.append(url)
            route.abort()


def new_page(browser, base, harness_box, *, width=1280, height=800, scheme="dark", clipboard=False):
    ctx = browser.new_context(viewport={"width": width, "height": height}, color_scheme=scheme,
                              timezone_id="UTC", locale="en-GB", accept_downloads=True)
    if clipboard:
        ctx.grant_permissions(["clipboard-read", "clipboard-write"])
    h = Harness(ctx, base)
    harness_box.append(h)
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(base + "/index.html")
    page.wait_for_load_state("load")
    return ctx, page, h, errors


def parse_wxr(raw_bytes):
    text = raw_bytes.decode("utf-8")
    root = ET.fromstring(text)
    ns = {
        "wp": "http://wordpress.org/export/1.2/",
        "content": "http://purl.org/rss/1.0/modules/content/",
        "dc": "http://purl.org/dc/elements/1.1/",
        "excerpt": "http://wordpress.org/export/1.2/excerpt/",
    }
    ch = root.find("channel")
    return text, root, ns, ch


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--shots", default="")
    args = ap.parse_args()
    if args.shots:
        pathlib.Path(args.shots).mkdir(parents=True, exist_ok=True)

    port = free_port()
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT))

    class Quiet(http.server.ThreadingHTTPServer):
        daemon_threads = True
        def log_message(self, *a):
            pass

    srv = Quiet(("127.0.0.1", port), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{port}"
    tmpdir = tempfile.mkdtemp(prefix="wbe-e2e-")

    with sync_playwright() as p:
        browser = p.chromium.launch()
        boxes = []
        try:
            # ---------------- main desktop flow ----------------
            ctx, page, h, errors = new_page(browser, base, boxes, clipboard=True)
            title = page.title()
            check("page title names Wix to WordPress, WXR, Markdown and CSV",
                  "Wix to WordPress" in title and "WXR" in title and "Markdown" in title and "CSV" in title, title)
            check("h1 is the converter name", page.locator("h1").inner_text().strip() == "Wix blog export converter",
                  page.locator("h1").inner_text())
            fonts_ok = page.evaluate("async () => { await document.fonts.ready; return [document.fonts.check('16px \"Figtree\"'), document.fonts.check('16px \"Bricolage Grotesque\"'), document.fonts.size]; }")
            check("self-hosted fonts loaded (Figtree + Bricolage Grotesque)", fonts_ok[0] and fonts_ok[1] and fonts_ok[2] >= 2, str(fonts_ok))
            check("empty state: download buttons disabled",
                  page.locator("#dlWxr").is_disabled() and page.locator("#dlMd").is_disabled() and page.locator("#dlCsv").is_disabled())
            check("empty state: preview disabled", page.locator("#pvSelect").is_disabled() and page.locator("#pvCopy").is_disabled())
            check("empty state: feed check shows dashes", page.locator("#tPosts").inner_text() == "–" and page.locator("#feedTitle").inner_text() == "Feed check")
            check("empty state: check grid and CTA hidden", page.locator("#checkGrid").is_hidden() and page.locator("#checkCta").is_hidden())
            footer = page.locator("footer.ft").inner_text()
            check("footer carries 'Not affiliated with Wix.com.'", "Not affiliated with Wix.com." in footer, footer)
            check("footer carries RiverHub d.o.o.", "Prometheus apps are published by RiverHub d.o.o." in footer)
            check("three download buttons carry GoatCounter events",
                  page.eval_on_selector_all("#dlWxr, #dlMd, #dlCsv", "els => els.map(e => e.getAttribute('data-goatcounter-click'))") ==
                  ["lmi-blogbackup-wxr", "lmi-blogbackup-md", "lmi-blogbackup-csv"])
            check("all six GoatCounter click names present",
                  sorted(page.eval_on_selector_all("[data-goatcounter-click]", "els => els.map(e => e.getAttribute('data-goatcounter-click'))")) ==
                  ["lmi-blogbackup-csv", "lmi-blogbackup-cta-bottom", "lmi-blogbackup-cta-check",
                   "lmi-blogbackup-cta-top", "lmi-blogbackup-md", "lmi-blogbackup-wxr"])
            check("every Wix listing link points at the Blog Backup listing",
                  page.eval_on_selector_all("a[href*='wix.com/app-market']", "els => els.length === 3 && els.every(e => e.href.split('?')[0] === %r)" % LISTING),
                  str(page.eval_on_selector_all("a[href*='wix.com/app-market']", "els => els.map(e => e.href)")))

            # ---- upload the sample feed fixture ----
            ext_before = len(h.external)
            page.set_input_files("#file", [str(FIX / "blog-feed.xml")])
            expect(page.locator("#tPosts")).to_have_text("20")
            check("tile: 20 posts in feed", page.locator("#tPosts").inner_text() == "20")
            check("tile: 14 cut off at ~500 chars", page.locator("#tCut").inner_text() == "14", page.locator("#tCut").inner_text())
            check("tile: 2 authors", page.locator("#tAuthors").inner_text() == "2")
            check("tile: 20 cover images", page.locator("#tCover").inner_text() == "20")
            check("cut-off tile sub text names 500 characters",
                  page.locator("#tCutSub").inner_text() == "14 of 20 excerpts cut off at ~500 characters", page.locator("#tCutSub").inner_text())
            check("feed title and date line",
                  page.locator("#feedTitle").inner_text() == "Harbour Lane Pottery" and
                  "20 posts in this feed" in page.locator("#feedSub").inner_text() and
                  "newest 26 Dec 2026" in page.locator("#feedSub").inner_text() and
                  "oldest 30 Oct 2026" in page.locator("#feedSub").inner_text(), page.locator("#feedSub").inner_text())
            check("pill says Excerpts only (warn)", page.locator("#fullPill").inner_text() == "Excerpts only" and
                  "warn" in (page.locator("#fullPill").get_attribute("class") or ""))
            chip = page.locator("#files .file").inner_text()
            check("feed chip shows name and 20 posts", "blog-feed.xml" in chip and "20 posts" in chip, chip)
            inlist = page.locator("#inList").inner_text()
            outlist = page.locator("#outList").inner_text()
            check("in-this-feed list", all(x in inlist for x in [
                "20 posts with title, link and date and author",
                "20 plain-text excerpts (14 cut off at ~500 characters)",
                "20 cover image links (enclosure)",
                "12 posts with categories or tags"]), inlist)
            check("not-in-feed list", all(x in outlist for x in [
                "Full post text (Wix stops the RSS excerpt at about 500 characters)",
                "Body and inline images (only the cover image is in the feed)",
                "Drafts and unpublished edits",
                "Attached files such as PDFs and other downloads",
                "Comments",
                "Site pages, products and design"]), outlist)
            check("coverage line before sitemap", "20 posts in this export" in page.locator("#covLine").inner_text(), page.locator("#covLine").inner_text())
            check("check CTA visible with current prices",
                  page.locator("#checkCta").is_visible() and
                  "Free: your 3 newest posts. Full export: $29 once. Automatic daily backups: $9 a month or $54 a year." in page.locator("#checkCta").inner_text())
            check("downloads enabled after feed load",
                  not page.locator("#dlWxr").is_disabled() and not page.locator("#dlMd").is_disabled() and not page.locator("#dlCsv").is_disabled())
            check("output count line names 20 posts", "20 posts ready" in page.locator("#outCount").inner_text(), page.locator("#outCount").inner_text())
            check("no external request made while parsing the uploaded feed", len(h.external) == ext_before, str(h.external[ext_before:]))

            # ---- drop the sample sitemap fixture ----
            page.set_input_files("#sitemapFile", [str(FIX / "blog-posts-sitemap.xml")])
            expect(page.locator("#covLine")).to_contain_text("46 posts")
            check("sitemap sentence: 46 listed, 20 in feed, 26 not in this export",
                  page.locator("#covLine").inner_text() == "Your sitemap lists 46 posts; the RSS feed carries 20; 26 posts are not in this export.",
                  page.locator("#covLine").inner_text())
            check("two file chips after sitemap drop", page.locator("#files .file").count() == 2 and
                  "46 posts" in page.locator("#files").inner_text(), page.locator("#files").inner_text())
            widths = page.eval_on_selector_all("#cbar i", "els => els.map(e => e.style.width)")
            check("coverage bar widths show 43% in / 57% not in feed", widths == ["43%", "57%"], str(widths))
            check("sitemap info line", "46 URLs, 46 post links" in page.locator("#sitemapInfo").inner_text(), page.locator("#sitemapInfo").inner_text())

            if args.shots:
                page.screenshot(path=str(pathlib.Path(args.shots) / "desktop-dark.png"))

            # ---- preview ----
            check("preview select has 20 options", page.locator("#pvSelect option").count() == 20)
            check("preview opens on post 1", page.locator("#pvSelect option").first.inner_text().startswith("1. Throwing a bowl"))
            md0 = page.locator("#pvBody").inner_text()
            check("Markdown preview shows front matter",
                  md0.startswith('---\ntitle: "Throwing a bowl that does not crack in the kiln"') and "source: wix" in md0 and "content: rss-excerpt" in md0, md0[:200])
            page.click("#pvHtml")
            html0 = page.locator("#pvBody").inner_text()
            check("HTML preview shows the excerpt note and paragraph markup",
                  html0.startswith("<p><em>Converted from Wix RSS excerpt.</em></p>") and "<p>" in html0 and "aria-selected" and
                  page.locator("#pvHtml").get_attribute("aria-selected") == "true", html0[:160])
            page.uncheck("#markExcerpts")
            check("unticking mark excerpts removes the note from HTML preview",
                  "Converted from Wix RSS excerpt" not in page.locator("#pvBody").inner_text())
            page.check("#markExcerpts")
            check("ticking mark excerpts brings the note back",
                  "Converted from Wix RSS excerpt" in page.locator("#pvBody").inner_text())
            page.click("#pvMd")
            page.select_option("#pvSelect", "1")
            md1 = page.locator("#pvBody").inner_text()
            check("post 2 Markdown escapes quotes and keeps angle brackets",
                  'title: "Glazes & firing: what \\"cone 6\\" means <for beginners>"' in md1, md1[:200])
            # copy button
            page.click("#pvCopy")
            page.wait_for_timeout(150)
            try:
                clip = page.evaluate("navigator.clipboard.readText()")
            except Exception as e:  # pragma: no cover
                clip = "ERR " + str(e)
            check("Copy button copies the preview text to the clipboard", clip == md1, str(clip)[:120])
            check("Copy button says Copied", page.locator("#pvCopy").inner_text() == "Copied", page.locator("#pvCopy").inner_text())
            page.select_option("#pvSelect", "0")

            # ---- WXR download ----
            with page.expect_download() as dl:
                page.click("#dlWxr")
            d = dl.value
            check("WXR filename is wix-blog-wordpress.xml", d.suggested_filename == "wix-blog-wordpress.xml", d.suggested_filename)
            wxr_raw = pathlib.Path(d.path()).read_bytes()
            text, root, ns, ch = parse_wxr(wxr_raw)
            items = ch.findall("item")
            check("WXR root is rss 2.0 with WordPress namespaces",
                  root.tag == "rss" and root.get("version") == "2.0" and ns["wp"] in text.replace("{", "") or "wordpress.org/export/1.2/" in text)
            check("WXR channel title and language", ch.find("title").text == "Harbour Lane Pottery" and ch.find("language").text == "en")
            check("WXR has 20 items with post_id 1..20",
                  len(items) == 20 and [it.find("wp:post_id", ns).text for it in items] == [str(i) for i in range(1, 21)])
            check("WXR first item fields",
                  items[0].find("title").text == "Throwing a bowl that does not crack in the kiln" and
                  items[0].find("wp:post_name", ns).text == "throwing-a-bowl-that-does-not-crack-in-the-kiln" and
                  items[0].find("wp:post_date_gmt", ns).text == "2026-12-26 10:00:00" and
                  items[0].find("pubDate").text == "Sat, 26 Dec 2026 10:00:00 +0000" and
                  items[0].find("dc:creator", ns).text == "Maya Lindqvist" and
                  items[0].find("wp:status", ns).text == "publish" and
                  items[0].find("wp:post_type", ns).text == "post")
            c0 = items[0].find("content:encoded", ns).text
            check("WXR excerpt item is marked with the note and paragraph",
                  c0.startswith("<p><em>Converted from Wix RSS excerpt.</em></p>\n<p>") and "A cracked bowl" in c0, c0[:120])
            check("WXR escapes special characters in title",
                  items[1].find("title").text == 'Glazes & firing: what "cone 6" means <for beginners>', items[1].find("title").text)
            check("WXR keeps unique post_name slugs", len({it.find("wp:post_name", ns).text for it in items}) == 20)
            cats1 = items[1].findall("category")
            cats2 = items[3].findall("category")
            check("WXR categories are post_tag entries",
                  len(cats1) == 1 and cats1[0].get("domain") == "post_tag" and cats1[0].get("nicename") == "glazing" and cats1[0].text == "Glazing" and
                  len(cats2) == 1 and cats2[0].text == "Running a studio" and cats2[0].get("nicename") == "running-a-studio")
            check("WXR raw has no invalid XML control characters", re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", text) is None)
            check("WXR excerpt:encoded holds plain text without HTML", items[0].find("excerpt:encoded", ns).text.startswith("A cracked bowl usually starts"))

            # ---- Markdown ZIP download ----
            with page.expect_download() as dl2:
                page.click("#dlMd")
            d2 = dl2.value
            check("Markdown ZIP filename is wix-blog-markdown.zip", d2.suggested_filename == "wix-blog-markdown.zip", d2.suggested_filename)
            zbytes = pathlib.Path(d2.path()).read_bytes()
            zf = zipfile.ZipFile(io.BytesIO(zbytes))
            names = zf.namelist()
            mds = [n for n in names if n.endswith(".md")]
            check("Markdown ZIP opens in Python zipfile with no bad CRC", zf.testzip() is None)
            check("ZIP has 20 .md files plus posts.csv and README.txt", len(mds) == 20 and "posts.csv" in names and "README.txt" in names and len(names) == 22, str(names[:5]))
            check("Markdown filenames follow YYYY-MM-DD-slug.md", all(re.match(r"^\d{4}-\d{2}-\d{2}-[a-z0-9-]+\.md$", n) for n in mds), str(mds[:3]))
            m0 = zf.read(mds[0]).decode("utf-8")
            check("Markdown file has front matter with source and content labels",
                  m0.startswith("---\n") and "source: wix" in m0 and "content: rss-excerpt" in m0 and
                  'slug: "throwing-a-bowl-that-does-not-crack-in-the-kiln"' in m0 and mds[0] == "2026-12-26-throwing-a-bowl-that-does-not-crack-in-the-kiln.md", mds[0])
            m1name = [n for n in mds if "glazes-firing" in n][0]
            m1 = zf.read(m1name).decode("utf-8")
            check("Markdown title with quotes is YAML-escaped", 'title: "Glazes & firing: what \\"cone 6\\" means <for beginners>"' in m1, m1[:160])
            zcsv = zf.read("posts.csv")
            check("posts.csv inside ZIP has UTF-8 BOM and 21 CRLF lines",
                  zcsv[:3] == b"\xef\xbb\xbf" and zcsv.decode("utf-8-sig").count("\r\n") == 21)
            zreadme = zf.read("README.txt").decode("utf-8")
            check("README.txt explains the RSS limits and the app",
                  "at most 20 items" in zreadme and "500 characters" in zreadme and "Not affiliated with Wix.com." in zreadme and "prometheus-blog-backup-export" in zreadme)

            # ---- CSV download ----
            with page.expect_download() as dl3:
                page.click("#dlCsv")
            d3 = dl3.value
            check("CSV filename is wix-blog-posts.csv", d3.suggested_filename == "wix-blog-posts.csv", d3.suggested_filename)
            craw = pathlib.Path(d3.path()).read_bytes()
            check("CSV starts with UTF-8 BOM and ends with CRLF", craw.startswith(b"\xef\xbb\xbf") and craw.endswith(b"\r\n"))
            ctext = craw.decode("utf-8-sig")
            rows = list(csv.reader(io.StringIO(ctext)))
            check("CSV header and 20 rows", rows[0] == ["title", "date", "author", "slug", "link", "cover_image", "word_count", "content"] and len(rows) == 21, str(rows[0]))
            check("CSV row 1 fields", rows[1][0] == "Throwing a bowl that does not crack in the kiln" and rows[1][1] == "2026-12-26T10:00:00Z" and
                  rows[1][2] == "Maya Lindqvist" and rows[1][3] == "throwing-a-bowl-that-does-not-crack-in-the-kiln" and
                  rows[1][4].startswith("https://www.harbourlane-pottery.example/post/") and rows[1][5].startswith("https://static.wixstatic.com/") and
                  rows[1][6].isdigit() and int(rows[1][6]) > 10 and rows[1][7].startswith("A cracked bowl"), str(rows[1][:7]))
            check("CSV row 2 keeps quotes from the title", rows[2][0] == 'Glazes & firing: what "cone 6" means <for beginners>', rows[2][0])
            page.check("#semi")
            with page.expect_download() as dl4:
                page.click("#dlCsv")
            semi = pathlib.Path(dl4.value.path()).read_bytes().decode("utf-8-sig")
            check("semicolon CSV option changes the header", semi.split("\r\n")[0] == "title;date;author;slug;link;cover_image;word_count;content", semi[:80])
            page.uncheck("#semi")

            # ---- GoatCounter download events ----
            gc_paths = page.evaluate("window.__gc.map(e => (e.event ? 'ev:' : 'pv:') + e.path)")
            check("download clicks sent GoatCounter events (wxr, md, csv)",
                  all(("ev:lmi-blogbackup-" + k) in gc_paths for k in ("wxr", "md", "csv")), str(gc_paths))
            check("download event beacons reached GoatCounter endpoint",
                  all(any(("p=lmi-blogbackup-" + k) in u and "e=1" in u for u in h.gc_beacons) for k in ("wxr", "md", "csv")))

            # ---- CTA clicks ----
            ext_n = len(h.external)
            with page.expect_popup() as pop1:
                page.click("[data-goatcounter-click='lmi-blogbackup-cta-top']")
            pop = pop1.value; pop.wait_for_load_state("load")
            check("top CTA opens the Wix listing", pop.url.startswith(LISTING), pop.url)
            pop.close()
            check("check CTA sits in the feed check result card", page.locator("#checkCta [data-goatcounter-click='lmi-blogbackup-cta-check']").count() == 1)
            with page.expect_popup() as pop2:
                page.click("[data-goatcounter-click='lmi-blogbackup-cta-check']")
            pop_b = pop2.value; pop_b.wait_for_load_state("load")
            check("feed check CTA opens the Wix listing", pop_b.url.startswith(LISTING), pop_b.url)
            pop_b.close()
            with page.expect_popup() as pop3:
                page.click("[data-goatcounter-click='lmi-blogbackup-cta-bottom']")
            pop_c = pop3.value; pop_c.wait_for_load_state("load")
            check("bottom CTA opens the Wix listing", pop_c.url.startswith(LISTING), pop_c.url)
            pop_c.close()
            gc_events = page.evaluate("window.__gc.filter(e => e.event).map(e => e.path)")
            check("top, check and bottom CTA click events sent",
                  all(x in gc_events for x in ("lmi-blogbackup-cta-top", "lmi-blogbackup-cta-check", "lmi-blogbackup-cta-bottom")), str(gc_events))
            wix_reqs = [u for u in h.external[ext_n:] if u.startswith("https://www.wix.com/")]
            check("CTA clicks requested the listing URL", len(wix_reqs) >= 3 and all(u.split("?")[0] == LISTING for u in wix_reqs), str(wix_reqs))

            # ---- error paths keep the loaded feed ----
            bad = pathlib.Path(tmpdir) / "notes.txt"
            bad.write_text("just some notes, not XML")
            page.set_input_files("#file", [str(bad)])
            expect(page.locator("#msgs .err")).to_contain_text("XML")
            check("plain text file shows an XML error", "XML" in page.locator("#msgs .err").inner_text(), page.locator("#msgs .err").inner_text())
            check("a rejected file does not erase the loaded feed", page.locator("#tPosts").inner_text() == "20")
            notfeed = pathlib.Path(tmpdir) / "page.xml"
            notfeed.write_text('<?xml version="1.0"?><html><body><p>hi</p></body></html>')
            page.set_input_files("#file", [str(notfeed)])
            expect(page.locator("#msgs .err")).to_contain_text("not an RSS or Atom feed")
            check("non-feed XML error names the root element", "<html>" in page.locator("#msgs .err").inner_text())
            empty = pathlib.Path(tmpdir) / "empty.xml"
            empty.write_text('<?xml version="1.0"?><rss version="2.0"><channel><title>Empty</title></channel></rss>')
            page.set_input_files("#file", [str(empty)])
            expect(page.locator("#msgs .err")).to_contain_text("no items")
            check("empty feed says it has no items", "feed has no items" in page.locator("#msgs .err").inner_text())
            idx = pathlib.Path(tmpdir) / "sitemap-index.xml"
            idx.write_text('<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
                           '<sitemap><loc>https://x.example/sitemap-pages.xml</loc></sitemap>'
                           '<sitemap><loc>https://x.example/blog-posts-sitemap.xml</loc></sitemap></sitemapindex>')
            page.set_input_files("#sitemapFile", [str(idx)])
            expect(page.locator("#sitemapInfo")).to_contain_text("sitemap index")
            check("sitemap index explains what to drop", "sitemap index with 2 child sitemaps" in page.locator("#sitemapInfo").inner_text())
            # remove chips
            page.click("button[data-remove='sitemap']")
            check("removing the sitemap restores the export-only coverage line", "20 posts in this export" in page.locator("#covLine").inner_text())
            page.click("button[data-remove='feed']")
            check("removing the feed disables downloads and resets the board",
                  page.locator("#dlWxr").is_disabled() and page.locator("#feedTitle").inner_text() == "Feed check" and page.locator("#tPosts").inner_text() == "–")
            check("main flow page has no console errors", errors == [], str(errors))
            ctx.close()

            # ---------------- paste path + CSV formula guard ----------------
            ctx, page, h, errors = new_page(browser, base, boxes)
            page.click("#pasteBox summary")
            page.click("#pasteAdd")
            expect(page.locator("#msgs .err")).to_contain_text("Paste the feed XML first")
            check("empty paste shows an error", "Paste the feed XML first" in page.locator("#msgs .err").inner_text())
            paste_xml = ('<?xml version="1.0"?><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel>'
                         '<title>Pasted</title><link>https://pasted.example/</link><description>d</description>'
                         '<item><title><![CDATA[=HYPERLINK("http://bad.example","click")]]></title>'
                         '<link>https://pasted.example/post/formula</link><pubDate>Mon, 21 Dec 2026 20:46:15 GMT</pubDate>'
                         '<description><![CDATA[Formula test body]]></description></item>'
                         '<item><title>+Plus and @at</title><link>https://pasted.example/post/plus</link>'
                         '<pubDate>Tue, 22 Dec 2026 08:00:00 GMT</pubDate><description><![CDATA[-minus start]]></description></item>'
                         '</channel></rss>')
            page.fill("#pasteName", "pasted-test.xml")
            page.fill("#pasteText", paste_xml)
            page.click("#pasteAdd")
            expect(page.locator("#tPosts")).to_have_text("2")
            check("pasted XML loads 2 posts and names the chip", "pasted-test.xml" in page.locator("#files").inner_text())
            with page.expect_download() as dl:
                page.click("#dlCsv")
            raw = pathlib.Path(dl.value.path()).read_bytes()
            rows = list(csv.reader(io.StringIO(raw.decode("utf-8-sig"))))
            check("CSV formula guard prefixes = title with apostrophe", rows[1][0].startswith("'=HYPERLINK("), rows[1][0])
            check("CSV formula guard prefixes + title with apostrophe", rows[2][0].startswith("'+Plus"), rows[2][0])
            check("CSV formula guard prefixes - content with apostrophe", rows[2][7].startswith("'-minus"), rows[2][7])
            check("paste path has no console errors", errors == [], str(errors))
            ctx.close()

            # ---------------- try a feed URL: success and failures ----------------
            ctx, page, h, errors = new_page(browser, base, boxes)
            page.click("#urlBox summary")
            page.fill("#urlUrl", "not a url")
            page.click("#urlTry")
            expect(page.locator("#msgs .err")).to_contain_text("not a full link")
            check("bad URL shows a clear error", "starts with https://" in page.locator("#msgs .err").inner_text())
            page.fill("#urlUrl", "https://feed.example.test/blog-feed.xml")
            page.click("#urlTry")
            expect(page.locator("#tPosts")).to_have_text("20")
            check("try URL loads a CORS-friendly feed", "feed.example.test/blog-feed" in page.locator("#files").inner_text(), page.locator("#files").inner_text())
            check("URL-loaded feed fills the tiles", page.locator("#tCut").inner_text() == "14" and page.locator("#feedTitle").inner_text() == "Harbour Lane Pottery")
            page.fill("#urlUrl", "https://blocked.example.test/blog-feed.xml")
            page.click("#urlTry")
            expect(page.locator("#msgs .err")).to_contain_text("did not allow a browser fetch")
            err = page.locator("#msgs .err").inner_text()
            check("CORS failure message names the URL and Ctrl+S",
                  "Your site did not allow a browser fetch (no CORS header). Open https://blocked.example.test/blog-feed.xml in a new tab, press Ctrl+S (or right-click › Save as), then drop the saved file here." in err, err)
            check("CORS failure keeps the loaded feed", page.locator("#tPosts").inner_text() == "20")
            page.fill("#urlUrl", "https://missing.example.test/blog-feed.xml")
            page.click("#urlTry")
            expect(page.locator("#msgs .err")).to_contain_text("HTTP 404")
            check("404 explains the server answer", "HTTP 404" in page.locator("#msgs .err").inner_text())
            check("no unexpected hosts contacted in URL test", h.violations == [], str(h.violations))
            unexpected = [e for e in errors if "ERR_FAILED" not in e and "404" not in e and "Failed to load resource" not in e]
            check("URL test console errors are only the deliberate failures", unexpected == [], str(errors))
            ctx.close()

            # ---------------- sample buttons on a fresh page ----------------
            ctx, page, h, errors = new_page(browser, base, boxes)
            page.click("#sample")
            expect(page.locator("#tPosts")).to_have_text("20")
            check("Load sample feed: 20 posts, 14 cut off, 2 authors, 20 covers",
                  page.locator("#tCut").inner_text() == "14" and page.locator("#tAuthors").inner_text() == "2" and page.locator("#tCover").inner_text() == "20")
            today = datetime.datetime.now(datetime.timezone.utc).date()
            newest = today - datetime.timedelta(days=1)
            newest_txt = f"{newest.day} {['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][newest.month - 1]} {newest.year}"
            check("sample feed dates are relative to today", ("newest " + newest_txt) in page.locator("#tPostsSub").inner_text(), page.locator("#tPostsSub").inner_text())
            page.click("#sitemapSample")
            expect(page.locator("#covLine")).to_contain_text("46 posts")
            check("Load sample sitemap: 46 listed, 26 not in feed",
                  page.locator("#covLine").inner_text() == "Your sitemap lists 46 posts; the RSS feed carries 20; 26 posts are not in this export.", page.locator("#covLine").inner_text())
            check("sample page downloads enabled", not page.locator("#dlWxr").is_disabled())
            check("sample page has no console errors", errors == [], str(errors))
            ctx.close()

            # ---------------- real public Wix feed (likecharliesays.com) ----------------
            ctx, page, h, errors = new_page(browser, base, boxes)
            page.set_input_files("#file", [str(FIX / "real" / "likecharliesays-blog-feed.xml")])
            expect(page.locator("#tPosts")).to_have_text("20")
            check("real Wix feed: 20 posts, 20 cut off at ~500 chars, 1 author",
                  page.locator("#tCut").inner_text() == "20" and page.locator("#tAuthors").inner_text() == "1" and page.locator("#feedTitle").inner_text() == "Like Charlie Says",
                  page.locator("#feedSub").inner_text())
            check("real Wix feed: newline-free cut-off sub wording", page.locator("#tCutSub").inner_text() == "20 of 20 excerpts cut off at ~500 characters")
            page.set_input_files("#sitemapFile", [str(FIX / "real" / "likecharliesays-blog-posts-sitemap.xml")])
            expect(page.locator("#covLine")).to_contain_text("246 posts")
            check("real sitemap: 246 listed, 20 in feed, 226 not in this export",
                  page.locator("#covLine").inner_text() == "Your sitemap lists 246 posts; the RSS feed carries 20; 226 posts are not in this export.", page.locator("#covLine").inner_text())
            with page.expect_download() as dl:
                page.click("#dlCsv")
            rows = list(csv.reader(io.StringIO(pathlib.Path(dl.value.path()).read_bytes().decode("utf-8-sig"))))
            check("real feed CSV: 20 rows, first title 'Fear not. . .'", len(rows) == 21 and rows[1][0] == "Fear not. . ." and rows[1][2] == "Charlie Brown", str(rows[1][:3]))
            with page.expect_download() as dl2:
                page.click("#dlWxr")
            t2, r2, ns2, ch2 = parse_wxr(pathlib.Path(dl2.value.path()).read_bytes())
            check("real feed WXR parses with 20 items", len(ch2.findall("item")) == 20 and ch2.findall("item")[0].find("wp:post_name", ns2).text == "fear-not")
            check("real feed page has no console errors", errors == [], str(errors))
            ctx.close()

            # ---------------- light desktop screenshot ----------------
            if args.shots:
                ctx, page, h, errors = new_page(browser, base, boxes, scheme="light")
                page.set_input_files("#file", [str(FIX / "blog-feed.xml")])
                expect(page.locator("#tPosts")).to_have_text("20")
                page.set_input_files("#sitemapFile", [str(FIX / "blog-posts-sitemap.xml")])
                expect(page.locator("#covLine")).to_contain_text("46 posts")
                page.screenshot(path=str(pathlib.Path(args.shots) / "desktop-light.png"))
                check("light theme renders without console errors", errors == [], str(errors))
                ctx.close()

            # ---------------- mobile 390x844 ----------------
            ctx, page, h, errors = new_page(browser, base, boxes, width=390, height=844, scheme="dark")
            page.click("#sample")
            expect(page.locator("#tPosts")).to_have_text("20")
            page.click("#sitemapSample")
            expect(page.locator("#covLine")).to_contain_text("46 posts")
            overflow = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
            check("mobile 390px: no horizontal page overflow", overflow <= 1, f"overflow={overflow}px")
            tap_small = page.eval_on_selector_all("button, a.btn, a.quiet, label.chk, details summary, select",
                "els => els.filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 44; }).map(e => (e.id || e.className || e.tagName) + ':' + Math.round(e.getBoundingClientRect().height))")
            check("mobile: visible controls are at least 44px tall", tap_small == [], str(tap_small))
            check("mobile: feed check tiles rendered", page.locator("#tPosts").inner_text() == "20" and page.locator("#checkCta").is_visible())
            if args.shots:
                page.evaluate("window.scrollTo(0, 0)")
                page.wait_for_timeout(100)
                page.screenshot(path=str(pathlib.Path(args.shots) / "mobile-dark.png"))
                page.screenshot(path=str(pathlib.Path(args.shots) / "mobile-full.png"), full_page=True)
            check("mobile page has no console errors", errors == [], str(errors))
            ctx.close()

            # ---------------- privacy + JSON-LD on main page ----------------
            ctx, page, h, errors = new_page(browser, base, boxes)
            page.set_input_files("#file", [str(FIX / "blog-feed.xml")])
            expect(page.locator("#tPosts")).to_have_text("20")
            with page.expect_download() as dl:
                page.click("#dlWxr")
            check("privacy: no external host except GoatCounter was contacted",
                  h.violations == [] and all(u.startswith(("https://gc.zgo.at/", "https://prometheus-maker.goatcounter.com/")) for u in h.external), str(h.external))
            ld = page.eval_on_selector_all("script[type='application/ld+json']", "els => els.map(e => JSON.parse(e.textContent))")
            faq_ld = [x for x in ld if x.get("@type") == "FAQPage"]
            app_ld = [x for x in ld if x.get("@type") == "SoftwareApplication"]
            vis_q = page.eval_on_selector_all(".faq summary", "els => els.map(e => e.textContent.trim())")
            check("SoftwareApplication JSON-LD present and free", len(app_ld) == 1 and app_ld[0]["offers"]["price"] == "0")
            check("FAQPage JSON-LD has 7 questions matching the visible FAQ",
                  len(faq_ld) == 1 and len(faq_ld[0]["mainEntity"]) == 7 and [q["name"] for q in faq_ld[0]["mainEntity"]] == vis_q, str(vis_q))
            check("FAQPage answers match the visible FAQ text",
                  all(q["acceptedAnswer"]["text"] in page.locator(".faq-list").text_content() for q in faq_ld[0]["mainEntity"]))
            check("page has no badge or banner elements", page.locator("[class*='badge'], [class*='banner']").count() == 0)
            check("JSON-LD page has no console errors", errors == [], str(errors))
            ctx.close()

        finally:
            browser.close()
            srv.shutdown()

    print(f"\n{len(PASSED)} passed, {len(FAILED)} failed")
    if FAILED:
        print("FAILED:", FAILED)
        sys.exit(1)


if __name__ == "__main__":
    main()
