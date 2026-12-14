"""Build one paper explainer for rahul.page/explain/ (run by .github/workflows/explain.yml).

    python explain/build.py https://arxiv.org/abs/2503.11651

1. Download the PDF and pull out its text (pypdf).
2. Semantic Scholar: the paper, the papers it cites (citations, venue) and their authors
   (h-index, affiliation), to find the well-known work it builds on.
3. Two Claude calls on the owner's subscription (`claude -p`, CLAUDE_CODE_OAUTH_TOKEN):
   a. the big picture plus plain-language cards for each section;
   b. 1-3 threads of earlier papers that lead to this one, oldest first, with one paragraph on
      how each older paper relates to this one.
4. Write explain/papers/<slug>.json and add it to explain/index.json.

Writing rules for both calls (for readers with ADHD): active voice, short simple sentences, one
idea per card, plain words, every term explained the first time.
"""
from __future__ import annotations

import datetime as dt
import io
import json
import os
import re
import tempfile
import subprocess
import sys
import time
import urllib.parse
from pathlib import Path

import requests
from pypdf import PdfReader

HERE = Path(__file__).parent
S2 = "https://api.semanticscholar.org/graph/v1"
UA = {"User-Agent": "rahul.page explainer (personal, low volume)"}
MODEL = os.environ.get("EXPLAIN_MODEL", "opus")
MAX_CHARS = 150_000            # paper text sent to Claude (~40k tokens); the rest is appendix
ARXIV = re.compile(r"arxiv\.org/(?:abs|pdf)/(\d{4}\.\d{4,5}|[a-z\-]+(?:\.[A-Z]{2})?/\d{7})(?:v\d+)?", re.I)

STYLE = """Write for a smart reader with ADHD who is not an expert in this exact area.
- Active voice. "The model predicts depth", not "Depth is predicted by the model".
- Short, simple sentences: one idea each, at most about 15 words.
- Plain words. Explain any technical term in a few words the first time you use it.
- Concrete over abstract: say what goes in, what comes out, and what changes.
- No hype words (novel, groundbreaking, state-of-the-art) and no filler.
- Be faithful to the paper. Do not invent numbers, claims or details."""

SUMMARY_SYSTEM = f"""You turn a research paper into a short, friendly explainer.

{STYLE}

Give:
- title, authors (as printed, shortened with "et al." after 4) and year.
- tldr: the whole paper in one sentence of at most 20 words.
- big_picture: 3 to 5 sentences a reader can take in at a glance: the problem, the key idea, how
  it works, and what it achieves.
- problem, idea, result: one sentence each.
- why_it_matters: one or two sentences.
- flow: how the method works as 3 to 6 steps from input to output. Each step has a label of 1 to
  4 words and one short sentence.
- takeaways: the 3 things to remember, one short sentence each.
- sections: follow the paper's own main sections (skip references and acknowledgements; fold
  short ones together). For each, 1 to 4 cards. A card covers ONE idea: a short title (a few
  words), a gist (the card in at most 10 words), and 2 to 4 sentence points. Add terms only for
  jargon the card uses, each with a plain meaning of a few words. Put key numbers in the results
  cards. Give each card a question: what a reader should be able to answer after reading it (the
  points must answer it). Add an analogy (one everyday comparison) only where it truly helps;
  otherwise leave it empty."""

SUMMARY_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["title", "authors", "year", "tldr", "big_picture", "problem", "idea", "result", "why_it_matters",
                 "flow", "takeaways", "sections"],
    "properties": {
        "title": {"type": "string"}, "authors": {"type": "string"}, "year": {"type": "integer"},
        "tldr": {"type": "string"},
        "flow": {"type": "array", "items": {"type": "object", "additionalProperties": False, "required": ["label", "text"],
                                           "properties": {"label": {"type": "string"}, "text": {"type": "string"}}}},
        "takeaways": {"type": "array", "items": {"type": "string"}},
        "big_picture": {"type": "array", "items": {"type": "string"}},
        "problem": {"type": "string"}, "idea": {"type": "string"}, "result": {"type": "string"},
        "why_it_matters": {"type": "string"},
        "sections": {"type": "array", "items": {
            "type": "object", "additionalProperties": False, "required": ["name", "cards"],
            "properties": {"name": {"type": "string"}, "cards": {"type": "array", "items": {
                "type": "object", "additionalProperties": False,
                "required": ["title", "gist", "question", "points", "analogy", "terms"],
                "properties": {"title": {"type": "string"}, "gist": {"type": "string"},
                               "question": {"type": "string"}, "analogy": {"type": "string"},
                               "points": {"type": "array", "items": {"type": "string"}},
                               "terms": {"type": "array", "items": {
                                   "type": "object", "additionalProperties": False, "required": ["term", "meaning"],
                                   "properties": {"term": {"type": "string"}, "meaning": {"type": "string"}}}}}}}}}}}}

THREADS_SYSTEM = f"""You place a new paper in the history of its field.

You get the paper's summary and a numbered list of papers it cites, with their citation counts,
venues and their authors' h-index and affiliation. Build 1 to 3 threads: lines of ideas that
lead to the new paper. Each thread holds 3 to 6 cited papers, oldest first. Prefer famous,
highly cited papers and well-known authors and labs, and include the oldest foundational work
when it is on the list. A thread name is 1 to 4 words (e.g. "Optical flow", "Vision
transformers"). Use only papers from the list, by number, each in one thread at most.

For each cited paper write one paragraph (3 to 5 sentences): what that paper did, in plain
words, and how the new paper builds on it, changes it or replaces it. For each thread, also
write this_paper: 2 or 3 sentences on how the new paper continues that thread.

{STYLE}"""

THREADS_SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["threads"],
    "properties": {"threads": {"type": "array", "items": {
        "type": "object", "additionalProperties": False, "required": ["name", "papers", "this_paper"],
        "properties": {"name": {"type": "string"}, "this_paper": {"type": "string"},
                       "papers": {"type": "array", "items": {
                           "type": "object", "additionalProperties": False, "required": ["ref", "paragraph"],
                           "properties": {"ref": {"type": "integer"}, "paragraph": {"type": "string"}}}}}}}}}


# ---------------------------------------------------------------- input


def pdf_url(url: str) -> str:
    m = ARXIV.search(url)
    return f"https://arxiv.org/pdf/{m.group(1)}" if m else url


MAX_BYTES = 500_000_000   # kept in a temporary file on the runner, deleted after reading


def pdf_text(url: str) -> str:
    if not re.match(r"https?://", pdf_url(url)):
        raise SystemExit("Give an http(s) link.")
    with tempfile.TemporaryFile() as f:
        size = 0
        with requests.get(pdf_url(url), headers=UA, timeout=300, stream=True) as r:
            r.raise_for_status()
            for chunk in r.iter_content(1 << 20):
                size += len(chunk)
                if size > MAX_BYTES:
                    raise SystemExit("This PDF is over 500 MB.")
                f.write(chunk)
        f.seek(0)
        if f.read(4) != b"%PDF":
            raise SystemExit(f"{url} did not return a PDF (got {r.headers.get('content-type')})")
        f.seek(0)
        pages, n = [], 0
        for page in PdfReader(f).pages:   # stop once there is enough text for the model
            pages.append(page.extract_text() or "")
            n += len(pages[-1])
            if n > MAX_CHARS:
                break
    text = re.sub(r"[ \t]+", " ", "\n".join(pages))
    if len(text) < 2000:
        raise SystemExit("Could not read text from this PDF (scanned image?)")
    return text[:MAX_CHARS]


# ---------------------------------------------------------------- Semantic Scholar


def s2(method: str, path: str, **kw):
    headers = dict(UA)
    if os.environ.get("S2_API_KEY"):
        headers["x-api-key"] = os.environ["S2_API_KEY"]
    for attempt in range(6):
        try:
            r = requests.request(method, S2 + path, headers=headers, timeout=60, **kw)
        except requests.RequestException:
            time.sleep(5 * (attempt + 1))
            continue
        if r.status_code == 200:
            return r.json()
        if r.status_code == 404:
            return None
        time.sleep(5 * (attempt + 1))        # 429 / 5xx: wait and retry
    return None


def find_paper(url: str, title: str) -> dict | None:
    fields = "title,year,authors,venue,citationCount,externalIds"
    m = ARXIV.search(url)
    if m:
        p = s2("GET", f"/paper/arXiv:{m.group(1)}", params={"fields": fields})
        if p:
            return p
    d = s2("GET", "/paper/search/match", params={"query": title, "fields": fields})
    return ((d or {}).get("data") or [None])[0]


def cited(paper_id: str, keep: int = 45) -> list[dict]:
    """The cited papers worth considering: the most cited, plus those by highly cited authors."""
    d = s2("GET", f"/paper/{paper_id}/references", params={
        "fields": "title,year,citationCount,venue,externalIds,openAccessPdf,authors", "limit": 1000}) or {}
    refs = [r["citedPaper"] for r in d.get("data") or [] if (r.get("citedPaper") or {}).get("title")]
    refs.sort(key=lambda p: p.get("citationCount") or 0, reverse=True)
    pool = refs[:120]
    ids = list({a["authorId"] for p in pool for a in (p.get("authors") or [])[:3] if a.get("authorId")})[:500]
    info = {}
    for i in range(0, len(ids), 100):
        for a in s2("POST", "/author/batch", params={"fields": "name,hIndex,affiliations"},
                    json={"ids": ids[i:i + 100]}) or []:
            if a:
                info[a["authorId"]] = a
    for p in pool:
        p["_people"] = [info.get(a.get("authorId"), {"name": a.get("name"), "hIndex": None})
                        for a in (p.get("authors") or [])[:3]]
        p["_h"] = max([x.get("hIndex") or 0 for x in p["_people"]] or [0])
    top = pool[:keep - 10]
    famous = [p for p in sorted(pool[keep - 10:], key=lambda p: p["_h"], reverse=True) if p["_h"] >= 40][:10]
    return sorted(top + famous, key=lambda p: p.get("year") or 0)


def describe(i: int, p: dict) -> str:
    people = "; ".join(f"{x.get('name')} (h={x.get('hIndex') or '?'}"
                       + (f", {x['affiliations'][0]}" if x.get("affiliations") else "") + ")" for x in p["_people"])
    return (f"{i}. {p['title']} ({p.get('year') or '?'}) - {p.get('citationCount') or 0} citations"
            + (f", {p['venue']}" if p.get("venue") else "") + (f". Authors: {people}" if people else ""))


def link(p: dict) -> str:
    ext = p.get("externalIds") or {}
    if (p.get("openAccessPdf") or {}).get("url"):
        return p["openAccessPdf"]["url"]
    if ext.get("ArXiv"):
        return f"https://arxiv.org/pdf/{ext['ArXiv']}"
    return "https://www.google.com/search?q=" + urllib.parse.quote(f'"{p["title"]}" filetype:pdf')


def short_authors(people: list) -> str:
    names = [a.get("name", "") for a in people if a.get("name")]
    return ", ".join(names[:3]) + (", et al." if len(names) > 3 else "")


# ---------------------------------------------------------------- Claude


def claude(system: str, user: str, schema: dict) -> dict:
    cmd = ["claude", "-p", "--model", MODEL, "--output-format", "json", "--tools", "",
           "--strict-mcp-config", "--no-session-persistence", "--setting-sources", "",
           "--system-prompt", system, "--json-schema", json.dumps(schema)]
    for attempt in range(2):
        p = subprocess.run(cmd, input=user, capture_output=True, text=True, timeout=1200)
        try:
            out = json.loads(p.stdout)
        except json.JSONDecodeError:
            out = {"subtype": "crash", "result": (p.stderr or p.stdout)[-500:]}
        if out.get("subtype") == "success" and not out.get("is_error") and out.get("structured_output"):
            return out["structured_output"]
        print(f"claude -p failed ({out.get('subtype')}): {str(out.get('result'))[:300]}", file=sys.stderr)
        time.sleep(30)
    raise SystemExit("Claude did not return an answer")


# ---------------------------------------------------------------- build


def slug_for(url: str, title: str) -> str:
    m = ARXIV.search(url)
    if m:
        return m.group(1).replace("/", "-")
    return re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:60] or "paper"


def build(url: str) -> Path:
    text = pdf_text(url)
    print(f"PDF: {len(text):,} characters")
    summary = claude(SUMMARY_SYSTEM, f"Paper text:\n\n{text}", SUMMARY_SCHEMA)
    print(f"Summary: {summary['title']} - {sum(len(s['cards']) for s in summary['sections'])} cards")
    me = find_paper(url, summary["title"])
    threads = []
    if me and me.get("paperId"):
        refs = cited(me["paperId"])
        print(f"Semantic Scholar: {len(refs)} cited papers to consider")
        if len(refs) >= 3:
            brief = "\n".join([summary["title"], *summary["big_picture"], "Idea: " + summary["idea"]])
            listing = "\n".join(describe(i, p) for i, p in enumerate(refs))
            out = claude(THREADS_SYSTEM, f"New paper:\n{brief}\n\nPapers it cites:\n{listing}", THREADS_SCHEMA)
            used = set()
            for t in out["threads"]:
                ps = []
                for x in t["papers"]:
                    if 0 <= x["ref"] < len(refs) and x["ref"] not in used:
                        used.add(x["ref"])
                        r = refs[x["ref"]]
                        ps.append({"title": r["title"], "authors": short_authors(r["_people"]),
                                   "year": str(r.get("year") or ""), "pdf": link(r), "code": "", "hf": "",
                                   "citations": r.get("citationCount") or 0, "note": x["paragraph"]})
                ps.sort(key=lambda p: p["year"] or "9999")
                if ps:
                    ps.append({"title": summary["title"], "authors": summary["authors"], "year": str(summary["year"]),
                               "pdf": pdf_url(url), "code": "", "hf": "", "note": t["this_paper"], "current": True})
                    threads.append({"name": t["name"], "papers": ps})
    else:
        print("Semantic Scholar does not know this paper yet; no threads")
    slug = slug_for(url, summary["title"])
    doc = {"slug": slug, "url": url, "pdf": pdf_url(url), "built": dt.date.today().isoformat(),
           "citations": (me or {}).get("citationCount"), **summary, "threads": threads}
    out_dir = HERE / "papers"
    out_dir.mkdir(exist_ok=True)
    path = out_dir / f"{slug}.json"
    path.write_text(json.dumps(doc, indent=1, ensure_ascii=False))
    idx_path = HERE / "index.json"
    idx = [e for e in (json.loads(idx_path.read_text()) if idx_path.exists() else []) if e["slug"] != slug]
    idx.insert(0, {"slug": slug, "title": summary["title"], "authors": summary["authors"],
                   "year": summary["year"], "built": doc["built"], "line": summary["tldr"]})
    idx_path.write_text(json.dumps(idx, indent=1, ensure_ascii=False))
    print(f"Wrote {path} ({len(threads)} threads)")
    return path


if __name__ == "__main__":
    if len(sys.argv) != 2 or not sys.argv[1].startswith("http"):
        raise SystemExit("usage: python explain/build.py <pdf or arXiv link>")
    build(sys.argv[1].strip())
