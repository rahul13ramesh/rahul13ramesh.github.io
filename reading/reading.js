// Shared by the public Reading page and the editor page.
// A paper: {id?, title, authors, year, pdf, code, hf, thread, order}.
const RD = (() => {
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // Short name for the chain: the part before a colon ("RAFT: Recurrent ..." -> "RAFT"), else the title.
  const short = t => { const h = String(t || "").split(":")[0].trim(); return h && h.length <= 32 && h !== t ? h : t; };
  // "Hubel & Wiesel, 1968", "Lowe, 2004", "Wang et al., 2025".
  const cite = p => {
    const all = (p.authors || "").split(/,\s*|\s+and\s+|\s*&\s*/).map(s => s.trim()).filter(Boolean);
    const ps = all.filter(s => !/^et al\.?$/i.test(s)), more = ps.length < all.length;
    const last = s => /team|group|consortium|lab/i.test(s) ? s : s.split(/\s+/).pop();
    const who = !ps.length ? "" : ps.length === 1 && !more ? last(ps[0]) : ps.length === 2 && !more ? last(ps[0]) + " & " + last(ps[1]) : last(ps[0]) + " et al.";
    return [who, p.year].filter(Boolean).join(", ") || p.title;
  };
  // Chain label: the short name set on the card ("SIFT"), else the one before a colon ("RAFT", "Neocognitron"), a short title as is
  // ("Segment Anything"), else authors and year ("Hubel & Wiesel, 1968").
  const label = p => {
    const t = (p.title || "").trim(), c = t.indexOf(":"), name = c > 0 && c <= 32 ? t.slice(0, c) : t.length <= 30 ? t : "";
    return esc((p.short !== "-" && p.short) || name || cite(p));
  };
  const meta = p => [p.authors, p.year].filter(Boolean).map(esc).join(" · ");
  const links = p => `<div class="rd-links">
    ${p.pdf ? `<a class="rd-btn" href="${esc(p.pdf)}" target="_blank" rel="noopener"><i class="fa fa-file-pdf-o"></i>PDF</a>` : ""}
    ${p.code ? `<a class="rd-btn" href="${esc(p.code)}" target="_blank" rel="noopener"><i class="fa fa-github-alt"></i>Code</a>` : ""}
    ${p.hf ? `<a class="rd-btn" href="${esc(p.hf)}" target="_blank" rel="noopener"><i class="fa fa-cube"></i>Model</a>` : ""}</div>`;

  // Card text -> paper fields. Same rules as reading/export.py.
  function parse(title, body) {
    body = body || "";
    const ls = [...body.matchAll(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g)].map(m => ({ name: m[1], url: m[2] }));
    const urls = ls.map(l => l.url).concat([...body.matchAll(/https?:\/\/[^\s)<>\]]+/g)].map(m => m[0]));
    const ax = urls.map(u => (u.match(/arxiv\.org\/(?:abs|pdf)\/([\w.\-\/]+?)(?:v\d+)?(?:\.pdf)?$/) || [])[1]).find(Boolean);
    const t = (title || "").replace(/^[^\p{L}\p{N}"'(\[]+/u, "").trim();
    const bold = (body.match(/\*\*\[[^\]]+\]\((https?:\/\/[^)\s]+)\)\*\*/) || [])[1];
    const named = n => (ls.find(l => l.name.toLowerCase() === n) || {}).url;
    const pdf = named("pdf") || (ax ? `https://arxiv.org/pdf/${ax}` : "") || (bold && !/doi\.org\//.test(bold) ? bold : "") ||
      "https://www.google.com/search?q=" + encodeURIComponent(`"${t}" filetype:pdf`);
    const code = named("code") || urls.find(u => /^https:\/\/github\.com\/[^/]+\/[^/]+/.test(u)) || "";
    const hf = urls.find(u => /huggingface\.co\/(?!papers)/.test(u)) || "";
    let authors = "", year = "";
    const sub = body.match(/<sub>([^<]*)<\/sub>/);
    const lib = body.match(/\*\*\[[^\n]*\n\n([^\n]+)/);
    if (lib) {
      const parts = lib[1].split(" · ");
      if (!/^\d/.test(parts[0])) authors = parts[0];
      year = parts.find(x => /^(1[5-9]|20)\d\d$/.test(x.trim())) || "";
    } else if (sub) authors = sub[1].split(" · ")[0];
    if (!year && ax && /^\d{4}\./.test(ax)) year = "20" + ax.slice(0, 2);
    return { title: t, authors: authors.trim(), year: String(year).trim(), pdf, code, hf };
  }

  // Dots placed by year, nudged apart so none overlap (order kept).
  function spread(years, lo, hi) {
    const x = years.map(y => Math.max(0, Math.min(100, (y - lo) / (hi - lo) * 100))), gap = 6.5;
    for (let it = 0; it < 60; it++) {
      for (let i = 1; i < x.length; i++) { const d = x[i] - x[i - 1]; if (d < gap) { const m = (gap - d) / 2; x[i - 1] -= m; x[i] += m; } }
      for (let i = 0; i < x.length; i++) x[i] = Math.max(0, Math.min(100, x[i]));
    }
    return x;
  }

  function reading(list, extra) {
    if (!list.length) return `<p class="rd-hint">Nothing right now.</p>`;
    return list.map(p => `<div class="rd-card"><div class="t">${esc(p.title)}</div><div class="rd-meta">${meta(p)}</div>
      ${links(p)}${extra ? extra(p) : ""}</div>`).join("");
  }

  function read(el, list, extra) {
    el.innerHTML = `<div class="rd-search"><i class="fa fa-search"></i><input placeholder="Search titles and authors" aria-label="Search"></div><div class="rd-list"></div>`;
    const draw = q => {
      q = q.toLowerCase();
      const rows = list.filter(p => !q || (p.title + " " + p.authors).toLowerCase().includes(q));
      el.querySelector(".rd-list").innerHTML = rows.length ? rows.map(p => `<div class="rd-row-wrap"><div class="rd-row">
        <div class="rd-row-main"><div class="rd-row-t" title="${esc(p.title)}">${esc(p.title)}</div>
        <div class="rd-row-m" title="${meta(p)}">${p.now ? `<span class="rd-now">Reading now</span> · ` : ""}${meta(p)}</div></div>
        <a class="rd-btn sm" href="${esc(p.pdf)}" target="_blank" rel="noopener"><i class="fa fa-file-pdf-o"></i>PDF</a></div>${extra ? extra(p) : ""}</div>`).join("") : `<p class="rd-hint">No matches.</p>`;
    };
    el.querySelector("input").oninput = e => draw(e.target.value);
    draw("");
  }

  // threads: [{name, papers:[paper...]}] with papers in thread order.
  function threads(el, list, opts = {}) {
    if (!list.length) { el.innerHTML = `<p class="rd-hint">No threads yet.</p>`; return; }
    const ys = list.flatMap(t => t.papers.map(p => +p.year).filter(Boolean));
    const lo = Math.min(1955, Math.floor(Math.min(...ys) / 5) * 5), hi = Math.max(2025, new Date().getFullYear());
    const mid = Math.round((lo + hi) / 2);
    let sel = Math.min(opts.sel || 0, list.length - 1), at = list[sel].papers.length - 1;
    const draw = () => {
      const t = list[sel], p = t.papers[at] || {};
      el.innerHTML = `<div class="th-top"><div class="th-chain"><div class="th-name">${esc(t.name)}</div><div class="th-line">
        ${t.papers.map((q, i) => `<button class="th-stop ${i === at ? "on" : ""}" data-i="${i}"><span class="dot"></span><span class="lbl" title="${esc(q.title)}">${label(q)}</span>
          ${opts.onRemove ? `<span class="x" data-x="${i}" title="Remove from thread">×</span>` : ""}</button>`).join("")}
        </div></div><div class="th-detail">${p.current ? '<span class="th-cur">This paper</span>' : ""}<div class="t">${esc(p.title)}</div>
        <div class="rd-meta">${meta(p)}${p.citations ? ` · ${(+p.citations).toLocaleString()} citations` : ""}</div>
        ${p.note ? `<p class="th-note">${esc(p.note)}</p>` : ""}${links(p)}</div></div>
        <div class="th-axis"><span>${lo}</span><span>${mid}</span><span>${hi}</span></div>
        ${list.map((q, i) => { const xs = spread(q.papers.map(r => +r.year || hi), lo, hi);
          return `<button class="th-row ${i === sel ? "on" : ""}" data-t="${i}"><span class="nm">${esc(q.name)}</span>
            <span class="strip">${xs.map(x => `<i style="left:${x.toFixed(1)}%"></i>`).join("")}</span></button>`; }).join("")}`;
      el.querySelectorAll(".th-stop").forEach(b => b.onclick = e => {
        const x = e.target.closest("[data-x]");
        if (x && opts.onRemove) { e.stopPropagation(); opts.onRemove(list[sel], +x.dataset.x); return; }
        at = +b.dataset.i; draw(); });
      el.querySelectorAll(".th-row").forEach(b => b.onclick = () => { sel = +b.dataset.t; at = list[sel].papers.length - 1; draw(); });
    };
    draw();
  }

  // Group papers that carry a thread into threads, ordered by their thread order.
  function group(papers) {
    const by = {};
    papers.filter(p => p.thread).forEach(p => (by[p.thread] = by[p.thread] || []).push(p));
    return Object.entries(by).map(([name, ps]) => ({ name, papers: ps.sort((a, b) => (a.order ?? 0) - (b.order ?? 0)) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  function tabs(el, names, cur, onPick, counts = {}, right = "") {
    el.innerHTML = names.map(n => `<button class="${n === cur ? "on" : ""}" data-n="${esc(n)}">${esc(n)}${counts[n] != null ? `<span class="n">${esc(counts[n])}</span>` : ""}</button>`).join("") + right;
    el.querySelectorAll("button").forEach(b => b.onclick = () => onPick(b.dataset.n));
  }

  return { esc, short, cite, label, meta, links, parse, spread, reading, read, threads, group, tabs };
})();
if (typeof module !== "undefined") module.exports = RD;
