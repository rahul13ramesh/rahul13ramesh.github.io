"""Write reading/data.json from the "Papers" reading board (GitHub Projects).

Only cards in Reading and Read are exported: title, authors, year, links and one-line
summary, plus the thread each one is filed in. Nothing from the Inbox or Want to read, and no scores or notes.

Needs PROJECT_TOKEN: a classic GitHub token with the `project` scope (the same token
arxiv-scout uses). Run by .github/workflows/reading.yml; standard library only.
"""
from __future__ import annotations

import json
import os
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path

BOARD = "Papers"
OUT = Path(__file__).with_name("data.json")
def FV(n: str) -> str:
    alias = re.sub(r"\W", "", n)
    return (f'{alias}: fieldValueByName(name: "{n}") {{ ... on ProjectV2ItemFieldTextValue {{ text }} '
            '... on ProjectV2ItemFieldNumberValue { number } ... on ProjectV2ItemFieldSingleSelectValue { name } }')


FIND = "query { viewer { projectsV2(first: 100) { nodes { id title } } } }"
ITEMS = ("query($id: ID!, $after: String) { node(id: $id) { ... on ProjectV2 { items(first: 100, after: $after) { "
         "pageInfo { hasNextPage endCursor } nodes { id isArchived updatedAt "
         "content { ... on DraftIssue { title body } ... on Issue { title body url } } "
         + " ".join(FV(n) for n in ("Status", "Thread", "Thread order", "Short name", "Summary", "Year")) + " } } } } }")


def gql(query: str, **variables) -> dict:
    req = urllib.request.Request("https://api.github.com/graphql", method="POST",
                                 data=json.dumps({"query": query, "variables": variables}).encode(),
                                 headers={"Authorization": f"Bearer {os.environ['PROJECT_TOKEN']}",
                                          "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        out = json.load(r)
    if out.get("data") is None:
        raise RuntimeError(f"GitHub GraphQL error: {out.get('errors')}")
    return out["data"]


LINK = re.compile(r"\[([^\]]+)\]\((https?://[^)\s]+)\)")
URL = re.compile(r"https?://[^\s)<>\]]+")
ARXIV = re.compile(r"arxiv\.org/(?:abs|pdf)/([\w.\-/]+?)(?:v\d+)?(?:\.pdf)?$")


def parse(title: str, body: str) -> dict:
    """Card text -> paper fields. Same rules as RD.parse in reading/reading.js."""
    body = body or ""
    links = LINK.findall(body)
    urls = [u for _, u in links] + URL.findall(body)
    ax = next((m.group(1) for u in urls if (m := ARXIV.search(u))), None)
    t = re.sub(r"^[^\w\"'(\[]+", "", title or "").strip()
    bold = re.search(r"\*\*\[[^\]]+\]\((https?://[^)\s]+)\)\*\*", body)
    named = lambda n: next((u for name, u in links if name.lower() == n), None)
    pdf = (named("pdf") or (f"https://arxiv.org/pdf/{ax}" if ax else None) or (bold and "doi.org/" not in bold.group(1) and bold.group(1))
           or "https://www.google.com/search?q=" + urllib.parse.quote(f'"{t}" filetype:pdf'))
    code = named("code") or next((u for u in urls if re.match(r"https://github\.com/[^/]+/[^/]+", u)), "")
    hf = next((u for u in urls if re.search(r"huggingface\.co/(?!papers)", u)), "")
    authors, year = "", ""
    lib = re.search(r"\*\*\[[^\n]*\n\n([^\n]+)", body)
    sub = re.search(r"<sub>([^<]*)</sub>", body)
    if lib:
        parts = lib.group(1).split(" · ")
        authors = "" if re.match(r"\d", parts[0]) else parts[0]
        year = next((x.strip() for x in parts if re.fullmatch(r"(1[5-9]|20)\d\d", x.strip())), "")
    elif sub:
        authors = sub.group(1).split(" · ")[0]
    if not year and ax and re.match(r"\d{4}\.", ax):
        year = "20" + ax[:2]
    return {"title": t, "authors": authors.strip(), "year": year, "pdf": pdf, "code": code, "hf": hf}


def export(nodes: list[dict]) -> dict:
    reading, read = [], []
    for n in nodes:
        status = (n.get("Status") or {}).get("name")
        if n.get("isArchived") or status not in ("Reading", "Read"):
            continue
        c = n.get("content") or {}
        body = c.get("body") or (f"[link]({c['url']})" if c.get("url") else "")
        p = parse(c.get("title", ""), body)
        short = ((n.get("Shortname") or {}).get("text") or "").strip()
        if short and short != "-":                  # "-" = checked, no common short name
            p["short"] = short
        year = ((n.get("Year") or {}).get("text") or "").strip()
        if re.fullmatch(r"\d{4}", year):           # set by hand or looked up: wins over the card text
            p["year"] = year
        summary = ((n.get("Summary") or {}).get("text") or "").strip()
        if summary and summary != "-":
            p["summary"] = summary
        thread = (n.get("Thread") or {}).get("text") or ""
        if thread:
            p["thread"], p["order"] = thread, (n.get("Threadorder") or {}).get("number") or 0
        p["_updated"] = n.get("updatedAt") or ""
        (reading if status == "Reading" else read).append(p)
    read.sort(key=lambda p: p["_updated"], reverse=True)
    threads: dict[str, list] = {}
    for p in reading + read:
        if p.get("thread"):
            threads.setdefault(p["thread"], []).append(p)
    out_threads = [{"name": k, "papers": [_clean(p, keep_thread=False) for p in sorted(v, key=lambda p: p["order"])]}
                   for k, v in sorted(threads.items())]
    return {"reading": [_clean(p) for p in reading], "read": [_clean(p) for p in read], "threads": out_threads}


def _clean(p: dict, keep_thread: bool = True) -> dict:
    drop = {"_updated"} | (set() if keep_thread else {"thread", "order"})
    return {k: v for k, v in p.items() if k not in drop}


def main() -> int:
    if not os.environ.get("PROJECT_TOKEN"):
        print("PROJECT_TOKEN is not set; nothing exported.")
        return 0
    board = next((p for p in gql(FIND)["viewer"]["projectsV2"]["nodes"] if p["title"] == BOARD), None)
    if board is None:
        print(f'No board titled "{BOARD}" for this token.', file=sys.stderr)
        return 1
    nodes, after = [], None
    while True:
        page = gql(ITEMS, id=board["id"], after=after)["node"]["items"]
        nodes += page["nodes"]
        if not page["pageInfo"]["hasNextPage"]:
            break
        after = page["pageInfo"]["endCursor"]
    data = export(nodes)
    text = json.dumps(data, ensure_ascii=False, indent=1) + "\n"
    if not OUT.exists() or OUT.read_text() != text:
        OUT.write_text(text)
        print(f"Wrote {OUT}: {len(data['reading'])} reading, {len(data['read'])} read, {len(data['threads'])} threads")
    else:
        print("No change.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
