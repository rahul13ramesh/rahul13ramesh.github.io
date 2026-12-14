# Explained (rahul.page/explain/)

Paper explanations for readers who lose focus easily. Give it a PDF or arXiv link. A GitHub
Action runs Claude on the paper and commits `explain/papers/<id>.json`. The page then shows it
to everyone.

## Study modes
- **Big picture** (advance organizer): one-line summary, Problem / Idea / Result, a numbered
  "How it works" flow, then section cards that stay closed until opened.
- **Focus** (chunking): one card at a time with a progress bar and a read-aloud button.
- **Quiz me** (retrieval practice): a question first, then the answer. "Not yet" puts the card
  back in the queue.
- **History** (threads): earlier, highly cited papers this one builds on, oldest first, each
  with one paragraph on how it relates.
- A "Larger text" toggle on every page.

## How it runs
- `.github/workflows/explain.yml` (manual dispatch, input `url`) runs `explain/build.py`.
- `build.py` reads the PDF and asks Claude for the summary and cards. It looks the paper up on
  Semantic Scholar, keeps the most cited references and those by authors with h-index ≥ 40,
  and asks Claude to build 1–3 threads from them.
- Secrets in this repo: `CLAUDE_CODE_OAUTH_TOKEN` (required; same as arxiv-scout),
  `S2_API_KEY` and `NTFY_TOPIC` (optional).

## Daily limit
At most 5 explainers a day (UTC), set by `DAILY_LIMIT` in the workflow. The first step of the build job
(`explain/gate.py`) counts today's builds before Claude runs. It takes the higher of two counts:
runs in the Actions history, and papers built today in `index.json`. So deleting run history does
not reset it. Past the limit the build is skipped and the page says "Daily limit reached". The
first refusal of the day sends a phone notification to `NTFY_TOPIC`. GitHub also emails you
about the failed run.

## Who can start one
Only someone with a GitHub token for this repo. `rahul.page/explain/#new` asks for it once and
keeps it in that browser (localStorage), like the Reading editor. "Forget the token" removes it.
1. Make a fine-grained token: this repo only, permission **Actions: Read and write**.
2. Open `rahul.page/explain/#new` and paste it.

Anyone who gets the token can start explainers (still at most 5 a day) and manage workflow runs.
They cannot change the site's code or read secrets. If it leaks, delete it on GitHub.
