// rahul.page/explain/: paper explainers built by .github/workflows/explain.yml.
// Routes: #            list of explained papers
//         #p/<slug>/<mode>  one paper; mode = big | focus | quiz | history
//         #new         start a new explainer (password)
//         #setup       make explain/key.json: a GitHub token locked with the password
(() => {
  const esc = RD.esc, $ = s => document.querySelector(s);          // RD: /reading/reading.js
  const REPO = "rahul13ramesh/rahul13ramesh.github.io", WORKFLOW = "explain.yml";
  const MODES = [["big", "Big picture"], ["focus", "Focus"], ["quiz", "Quiz me"], ["history", "History"]];
  const main = $("#ex"), cache = {};
  const get = async (u, fresh) => (await fetch(u, { cache: fresh ? "no-store" : "no-cache" })).json();

  // ---- text size, remembered on this device
  const size = () => document.body.classList.toggle("ex-large", localStorage.getItem("ex.large") === "1");
  size();

  async function route() {
    speechSynthesis && speechSynthesis.cancel();
    const h = decodeURIComponent(location.hash.slice(1)).split("/");
    try {
      if (h[0] === "p" && h[1]) return paper(h[1], h[2] || "big");
      if (h[0] === "new") return newPaper();
      if (h[0] === "setup") return setup();
      return list();
    } catch (e) { main.innerHTML = `<p class="rd-err">Could not load this page (${esc(e.message)}).</p>`; }
  }
  window.addEventListener("hashchange", route);

  // ---------------------------------------------------------------- list
  async function list() {
    let idx = [];
    try { idx = await get("/explain/index.json", true); } catch (e) {}
    main.innerHTML = `<p class="ex-intro">Research papers, explained in short, simple steps. Pick one, then choose how you
      like to read: the big picture, one card at a time, or as a quiz.</p>
      <div class="rd-links" style="margin:.25rem 0 1rem"><a class="rd-btn" href="#new"><i class="fa fa-lock"></i> Explain a paper</a></div>
      ${idx.length ? idx.map(e => `<a class="ex-item" href="#p/${esc(e.slug)}"><div class="t">${esc(e.title)}</div>
        <div class="rd-meta">${esc(e.authors)}${e.year ? " · " + esc(e.year) : ""}</div>
        <div class="ex-line">${esc(e.line || "")}</div></a>`).join("") : '<p class="rd-hint">No papers yet.</p>'}`;
  }

  // ---------------------------------------------------------------- one paper
  async function paper(slug, mode) {
    const d = cache[slug] = cache[slug] || await get(`/explain/papers/${encodeURIComponent(slug)}.json`);
    const modes = MODES.filter(([k]) => k !== "history" || (d.threads || []).length);
    if (!modes.some(([k]) => k === mode)) mode = "big";
    document.title = d.title + " | Explained";
    main.innerHTML = `<a class="ex-back" href="#"><i class="fa fa-angle-left"></i> All papers</a>
      <h2 class="ex-title">${esc(d.title)}</h2>
      <div class="rd-meta">${esc(d.authors)}${d.year ? " · " + esc(d.year) : ""}${d.citations ? ` · ${d.citations.toLocaleString()} citations` : ""}</div>
      <div class="rd-links"><a class="rd-btn" href="${esc(d.pdf)}" target="_blank" rel="noopener"><i class="fa fa-file-pdf-o"></i>PDF</a>
        <button class="rd-btn" id="ex-size" title="Text size"><i class="fa fa-text-height"></i> ${document.body.classList.contains("ex-large") ? "Smaller" : "Larger"} text</button></div>
      <div class="rd-tabs ex-modes">${modes.map(([k, n]) => `<a href="#p/${esc(slug)}/${k}" class="${k === mode ? "on" : ""}">${n}</a>`).join("")}</div>
      <div id="ex-body"></div>`;
    $("#ex-size").onclick = () => { localStorage.setItem("ex.large", document.body.classList.contains("ex-large") ? "0" : "1"); size(); paper(slug, mode); };
    const body = $("#ex-body");
    if (mode === "focus") focus(body, d);
    else if (mode === "quiz") quiz(body, d);
    else if (mode === "history") { body.innerHTML = `<p class="ex-hint">How we got here: earlier papers this one builds on, oldest first. Tap a dot to read about it.</p><div id="ex-th"></div>`; RD.threads($("#ex-th"), d.threads); }
    else big(body, d);
  }

  const cards = d => d.sections.flatMap(s => s.cards.map(c => Object.assign({ section: s.name }, c)));
  const points = c => `<ul class="ex-points">${c.points.map(p => `<li>${esc(p)}</li>`).join("")}</ul>`;
  const extras = c => (c.analogy ? `<div class="ex-analogy"><b>Think of it like this:</b> ${esc(c.analogy)}</div>` : "")
    + (c.terms.length ? `<div class="ex-terms">${c.terms.map(t => `<span><b>${esc(t.term)}</b>: ${esc(t.meaning)}</span>`).join("")}</div>` : "");

  // Big picture: advance organizer first (one line, problem / idea / result, the flow), then
  // each section as headlines you open one at a time.
  function big(el, d) {
    el.innerHTML = `<div class="ex-tldr">${esc(d.tldr)}</div>
      <div class="ex-pir">
        <div><i class="fa fa-question-circle"></i><b>Problem</b><p>${esc(d.problem)}</p></div>
        <div><i class="fa fa-lightbulb-o"></i><b>Idea</b><p>${esc(d.idea)}</p></div>
        <div><i class="fa fa-flag-checkered"></i><b>Result</b><p>${esc(d.result)}</p></div></div>
      <h3 class="ex-h">How it works</h3>
      <ol class="ex-flow">${d.flow.map(s => `<li><b>${esc(s.label)}</b><span>${esc(s.text)}</span></li>`).join("")}</ol>
      <h3 class="ex-h">Why it matters</h3><p class="ex-p">${esc(d.why_it_matters)}</p>
      <h3 class="ex-h">Section by section</h3><p class="ex-hint">Open one at a time.</p>
      ${d.sections.map(s => `<div class="ex-sec"><div class="ex-sec-n">${esc(s.name)}</div>
        ${s.cards.map(c => `<details class="ex-d"><summary><b>${esc(c.title)}</b> <span>${esc(c.gist)}</span></summary>
          ${points(c)}${extras(c)}</details>`).join("")}</div>`).join("")}
      ${takeaways(d)}`;
  }
  const takeaways = d => `<div class="ex-take"><div class="ex-h" style="margin-top:0">Remember these ${d.takeaways.length}</div>
    <ol>${d.takeaways.map(t => `<li>${esc(t)}</li>`).join("")}</ol></div>`;

  // Focus: one card on screen, progress bar, Next / Back (or arrow keys), read aloud.
  function focus(el, d) {
    const deck = cards(d);
    let i = 0;
    const say = c => { speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance([c.title, ...c.points].join(". "))); };
    const draw = () => {
      if (i >= deck.length) {
        el.innerHTML = `<div class="ex-done"><i class="fa fa-check-circle"></i> You went through all ${deck.length} cards.</div>${takeaways(d)}
          <div class="rd-links"><button class="rd-btn" id="ex-again">Start again</button><a class="rd-btn" href="#p/${esc(d.slug)}/quiz">Quiz me</a></div>`;
        $("#ex-again").onclick = () => { i = 0; draw(); };
        return;
      }
      const c = deck[i];
      el.innerHTML = `<div class="ex-prog"><i style="width:${(100 * i / deck.length).toFixed(1)}%"></i></div>
        <div class="ex-count">Card ${i + 1} of ${deck.length} · ${esc(c.section)}</div>
        <div class="ex-card"><div class="ex-card-t">${esc(c.title)}</div>${points(c)}${extras(c)}</div>
        <div class="ex-nav"><button class="rd-btn" id="ex-prev" ${i ? "" : "disabled"}><i class="fa fa-angle-left"></i> Back</button>
          ${"speechSynthesis" in window ? `<button class="rd-btn" id="ex-say"><i class="fa fa-volume-up"></i> Read aloud</button>` : ""}
          <button class="rd-btn ex-next" id="ex-next">Next <i class="fa fa-angle-right"></i></button></div>`;
      $("#ex-prev").onclick = () => { i--; draw(); };
      $("#ex-next").onclick = () => { i++; draw(); };
      if ($("#ex-say")) $("#ex-say").onclick = () => say(c);
    };
    document.onkeydown = e => { if (!$("#ex-next") && e.key !== "ArrowLeft") return;
      if (e.key === "ArrowRight" && $("#ex-next")) $("#ex-next").click();
      if (e.key === "ArrowLeft" && $("#ex-prev") && !$("#ex-prev").disabled) $("#ex-prev").click(); };
    draw();
  }

  // Quiz me: the card's question first; try to answer, then reveal. "Not yet" cards come back
  // at the end of the deck (retrieval practice with spacing).
  function quiz(el, d) {
    let queue = cards(d), done = 0;
    const total = queue.length;
    const draw = (open) => {
      if (!queue.length) {
        el.innerHTML = `<div class="ex-done"><i class="fa fa-trophy"></i> All ${total} answered.</div>${takeaways(d)}
          <div class="rd-links"><button class="rd-btn" id="ex-again">Again</button></div>`;
        $("#ex-again").onclick = () => { queue = cards(d); done = 0; draw(); };
        return;
      }
      const c = queue[0];
      el.innerHTML = `<div class="ex-prog"><i style="width:${(100 * done / total).toFixed(1)}%"></i></div>
        <div class="ex-count">${done} of ${total} remembered · ${esc(c.section)}</div>
        <div class="ex-card"><div class="ex-q">${esc(c.question)}</div>
          ${open ? `<div class="ex-card-t" style="margin-top:.8rem">${esc(c.title)}</div>${points(c)}${extras(c)}`
                 : '<p class="ex-hint">Try to answer in your head first.</p>'}</div>
        <div class="ex-nav">${open
          ? `<button class="rd-btn" id="ex-no">Not yet</button><button class="rd-btn ex-next" id="ex-yes"><i class="fa fa-check"></i> Got it</button>`
          : `<button class="rd-btn ex-next" id="ex-show">Show answer</button>`}</div>`;
      if (!open) $("#ex-show").onclick = () => draw(true);
      else {
        $("#ex-yes").onclick = () => { queue.shift(); done++; draw(); };
        $("#ex-no").onclick = () => { queue.push(queue.shift()); draw(); };
      }
    };
    draw();
  }

  // ---------------------------------------------------------------- password-locked token
  const enc = new TextEncoder(), b64 = a => btoa(String.fromCharCode(...new Uint8Array(a))),
        unb64 = s => Uint8Array.from(atob(s), ch => ch.charCodeAt(0));
  async function keyFrom(pw, salt, iter) {
    const base = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: iter, hash: "SHA-256" }, base,
      { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  async function lock(token, pw) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12)), iter = 600000;
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyFrom(pw, salt, iter), enc.encode(token));
    return { v: 1, iter, salt: b64(salt), iv: b64(iv), data: b64(data) };
  }
  async function unlock(pw) {
    const k = await get("/explain/key.json", true);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(k.iv) },
      await keyFrom(pw, unb64(k.salt), k.iter), unb64(k.data));
    return new TextDecoder().decode(plain);
  }
  const gh = (path, opts = {}) => fetch("https://api.github.com/repos/" + REPO + path, Object.assign({}, opts, {
    headers: { Authorization: "Bearer " + sessionStorage.getItem("ex.token"), Accept: "application/vnd.github+json" } }));

  function newPaper() {
    if (!sessionStorage.getItem("ex.token")) {
      main.innerHTML = `<a class="ex-back" href="#"><i class="fa fa-angle-left"></i> All papers</a><h2 class="ex-title">Explain a paper</h2>
        <form class="ex-form" id="f"><label>Password<input type="password" id="pw" autocomplete="current-password" required></label>
        <button class="rd-btn" type="submit"><i class="fa fa-unlock"></i> Unlock</button></form><p class="ex-hint" id="msg"></p>`;
      $("#f").onsubmit = async e => {
        e.preventDefault(); $("#msg").textContent = "Checking…";
        try { sessionStorage.setItem("ex.token", await unlock($("#pw").value)); newPaper(); }
        catch (err) { $("#msg").textContent = /JSON|404|Unexpected/.test(String(err)) ? "Not set up yet: see #setup." : "Wrong password."; }
      };
      return;
    }
    main.innerHTML = `<a class="ex-back" href="#"><i class="fa fa-angle-left"></i> All papers</a><h2 class="ex-title">Explain a paper</h2>
      <form class="ex-form" id="f"><label>PDF or arXiv link<input type="url" id="url" placeholder="https://arxiv.org/abs/…" required></label>
      <button class="rd-btn" type="submit"><i class="fa fa-magic"></i> Explain</button></form>
      <p class="ex-hint">Claude reads the paper and its references. It takes about 5 to 10 minutes; you can close this page.</p><div id="msg"></div>`;
    $("#f").onsubmit = async e => {
      e.preventDefault();
      const url = $("#url").value.trim(), t0 = Date.now(), msg = $("#msg");
      const before = JSON.stringify((await get("/explain/index.json", true).catch(() => []))[0] || null);
      const r = await gh(`/actions/workflows/${WORKFLOW}/dispatches`, { method: "POST", body: JSON.stringify({ ref: "main", inputs: { url } }) });
      if (r.status !== 204) {
        if (r.status === 401) sessionStorage.removeItem("ex.token");
        msg.innerHTML = `<p class="rd-err">GitHub said ${r.status}: ${esc((await r.json().catch(() => ({}))).message || "")}</p>`; return;
      }
      $("#f").querySelector("button").disabled = true;
      const poll = async () => {
        const runs = await (await gh(`/actions/workflows/${WORKFLOW}/runs?per_page=5&event=workflow_dispatch`)).json().catch(() => ({}));
        const run = (runs.workflow_runs || []).find(x => Date.parse(x.created_at) >= t0 - 60000);
        const mins = Math.round((Date.now() - t0) / 60000);
        if (!run || run.status !== "completed") {
          msg.innerHTML = `<p class="ex-status"><i class="fa fa-circle-o-notch fa-spin"></i> ${run ? (run.status === "queued" ? "Waiting for a runner" : "Reading the paper") : "Starting"}… ${mins} min</p>`
            + (run ? `<p class="ex-hint"><a href="${esc(run.html_url)}" target="_blank" rel="noopener">Follow it on GitHub</a></p>` : "");
          return setTimeout(poll, 15000);
        }
        if (run.conclusion !== "success") {
          const jobs = await (await gh(`/actions/runs/${run.id}/jobs`)).json().catch(() => ({}));
          if ((jobs.jobs || []).some(j => (j.steps || []).some(s => s.name === "Check the daily limit" && s.conclusion === "failure"))) {
            msg.innerHTML = `<p class="rd-err">Daily limit reached (5 papers a day). Try again tomorrow; the count resets at midnight UTC.</p>`; return;
          }
          msg.innerHTML = `<p class="rd-err">It did not work (${esc(run.conclusion)}). <a href="${esc(run.html_url)}" target="_blank" rel="noopener">See what happened</a>.</p>`; return;
        }
        msg.innerHTML = `<p class="ex-status"><i class="fa fa-circle-o-notch fa-spin"></i> Done. Publishing to the site…</p>`;
        const wait = async () => {
          const top = (await get("/explain/index.json", true).catch(() => []))[0];
          if (top && JSON.stringify(top) !== before) { location.hash = "p/" + top.slug; return; }
          setTimeout(wait, 10000);
        };
        wait();
      };
      poll();
    };
  }

  function setup() {
    main.innerHTML = `<a class="ex-back" href="#"><i class="fa fa-angle-left"></i> All papers</a><h2 class="ex-title">Set up the password</h2>
      <p class="ex-p">This locks a GitHub token with your password, in this browser. The page keeps only the locked
      version (<code>explain/key.json</code>), so to start an explainer you need just the password.</p>
      <ol class="ex-p"><li>Make a <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">fine-grained token</a>:
        only the repository <b>${REPO}</b>, permission <b>Actions: Read and write</b>, nothing else.</li>
        <li>Paste it below with a long password (a passphrase of 4+ random words is best).</li>
        <li>Save the result to the site with the button that appears.</li></ol>
      <form class="ex-form" id="f"><label>Token<input type="password" id="tok" required></label>
        <label>Password<input type="password" id="pw" autocomplete="new-password" minlength="12" required></label>
        <label>Password again<input type="password" id="pw2" autocomplete="new-password" required></label>
        <button class="rd-btn" type="submit"><i class="fa fa-lock"></i> Lock</button></form><div id="msg"></div>`;
    $("#f").onsubmit = async e => {
      e.preventDefault();
      if ($("#pw").value !== $("#pw2").value) { $("#msg").innerHTML = '<p class="rd-err">The passwords differ.</p>'; return; }
      const json = JSON.stringify(await lock($("#tok").value.trim(), $("#pw").value));
      const base = `https://github.com/${REPO}`;
      $("#msg").innerHTML = `<p class="ex-p">Locked. Save it to the site (on GitHub, press <b>Commit changes</b>):</p>
        <div class="rd-links"><a class="rd-btn" target="_blank" rel="noopener" href="${base}/new/main?filename=explain/key.json&value=${encodeURIComponent(json)}">Save as a new file</a>
        <a class="rd-btn" target="_blank" rel="noopener" href="${base}/edit/main/explain/key.json">Replace the old one</a></div>
        <p class="ex-hint">To replace, paste this over the file's contents:</p><textarea class="ex-key" readonly>${esc(json)}</textarea>`;
      $("#tok").value = "";
    };
  }

  route();
})();
