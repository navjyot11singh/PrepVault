/* PrepVault — vanilla JS frontend. No build step, no CDN, works offline. */
"use strict";

/* ---------------- tiny helpers ---------------- */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

function fmtDate(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function fmtShortDate(iso) {
  if (!iso) return "—";
  return new Date(iso + (iso.includes("T") ? "" : "T00:00:00")).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function fmtDuration(totalSeconds) {
  if (totalSeconds == null) return "—";
  const s = Math.max(0, Math.round(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

async function api(path, { method, body } = {}) {
  method = method || (body !== undefined ? "POST" : "GET");
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const data = await res.json();
      detail = data.detail || detail;
      if (Array.isArray(detail)) detail = detail.map((d) => d.msg || JSON.stringify(d)).join("; ");
    } catch { /* keep status text */ }
    throw new Error(detail);
  }
  if (res.status === 204) return null;
  return res.json();
}

/* ---------------- state ---------------- */

const state = {
  company: localStorage.getItem("pv.company") || "all",
  meta: { companies: [], tags: [], difficulties: ["Easy", "Medium", "Hard"], confidences: ["Nailed it", "Shaky", "Blanked"] },
  library: { search: "", difficulty: "all", tag: "all", status: "all", confidence: "all", sort: "recent", rows: [] },
  forceCardId: null,
};

/* ---------------- toast & modal ---------------- */

function toast(msg, kind = "ok") {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $("#toast-root").appendChild(el);
  requestAnimationFrame(() => el.classList.add("show"));
  setTimeout(() => {
    el.classList.remove("show");
    setTimeout(() => el.remove(), 300);
  }, 3400);
}

function escCloseHandler(e) {
  if (e.key === "Escape") closeModal();
}

function openModal(html, { wide = false } = {}) {
  const root = $("#modal-root");
  root.innerHTML = `
    <div class="modal-backdrop">
      <div class="modal ${wide ? "wide" : ""}">${html}</div>
    </div>`;
  root.querySelector(".modal-backdrop").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeModal();
  });
  document.addEventListener("keydown", escCloseHandler);
}

function closeModal() {
  qf = null; // clear wizard state (declared in the wizard section; safe — closeModal only runs after script eval)
  $("#modal-root").innerHTML = "";
  document.removeEventListener("keydown", escCloseHandler);
}

/* ---------------- top bar ---------------- */

async function loadMeta() {
  state.meta = await api("/api/meta");
  const sel = $("#company-filter");
  sel.innerHTML = `<option value="all">All</option>` +
    state.meta.companies.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
  if (![...sel.options].some((o) => o.value === state.company)) state.company = "all";
  sel.value = state.company;
}

function bindTopbar() {
  $("#company-filter").addEventListener("change", (e) => {
    state.company = e.target.value;
    localStorage.setItem("pv.company", state.company);
    route();
  });
  $("#btn-export").addEventListener("click", exportJson);
  $("#btn-import").addEventListener("click", () => $("#import-file").click());
  $("#import-file").addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (file) importJsonFile(file);
  });
}

async function exportJson() {
  try {
    const data = await api("/api/export");
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `prepvault-backup-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast("Backup downloaded");
  } catch (err) {
    toast("Export failed: " + err.message, "err");
  }
}

async function importJsonFile(file) {
  try {
    const payload = JSON.parse(await file.text());
    const merge = confirm(
      "How should this backup be imported?\n\n" +
      "OK = merge (add new questions, skip duplicates)\n" +
      "Cancel = restore exactly (REPLACE everything currently in this app)"
    );
    const result = await api(`/api/import?mode=${merge ? "merge" : "replace"}`, { method: "POST", body: payload });
    toast(`Imported ${result.questions_imported} questions, ${result.questions_skipped} skipped as duplicates, ${result.reviews_imported} reviews`);
    await loadMeta();
    route();
  } catch (err) {
    toast("Import failed: " + err.message, "err");
  }
}

function scopeChip() {
  if (state.company === "all") return "";
  return `
    <div class="scope-chip">
      Company-Specific Prep Mode · scoped to <strong>${esc(state.company)}</strong>
      <button id="scope-clear" title="Clear company filter">×</button>
    </div>`;
}

function bindScopeChip() {
  const b = $("#scope-clear");
  if (!b) return;
  b.addEventListener("click", () => {
    state.company = "all";
    localStorage.setItem("pv.company", "all");
    $("#company-filter").value = "all";
    route();
  });
}

/* ---------------- router ---------------- */

const VIEWS = { library: renderLibrary, review: renderReview, dashboard: renderDashboard };

function currentViewName() {
  const name = (location.hash || "#/library").replace(/^#\/?/, "");
  return Object.keys(VIEWS).includes(name) ? name : "library";
}

function route() {
  const name = currentViewName();
  $$(".tabs .tab").forEach((a) => a.classList.toggle("active", a.dataset.tab === name));
  closeModal();
  stopCardTimer();
  VIEWS[name]();
}

window.addEventListener("hashchange", route);

/* ---------------- library ---------------- */

async function renderLibrary() {
  const main = $("#main");
  const L = state.library;
  const sel = (cur) => (v) => (v === cur ? "selected" : "");

  main.innerHTML = `
    <div class="view">
      ${scopeChip()}
      <div class="view-head">
        <h1>Library</h1>
        <div class="head-actions">
          <button class="btn ghost" id="lib-csv" title="Export the library as a CSV spreadsheet">CSV</button>
          <button class="btn" id="lib-add">+ Add Question</button>
        </div>
      </div>
      <div class="toolbar">
        <input class="input grow" id="lib-search" type="search" placeholder="Search title, question, notes, tags…" value="${esc(L.search)}">
        <select class="input" id="lib-diff" aria-label="Difficulty filter">
          <option value="all">Any difficulty</option>
          ${state.meta.difficulties.map((d) => `<option value="${d}" ${sel(L.difficulty)(d)}>${d}</option>`).join("")}
        </select>
        <select class="input" id="lib-tag" aria-label="Topic filter">
          <option value="all">Any topic</option>
          ${state.meta.tags.map((t) => `<option value="${esc(t)}" ${sel(L.tag)(t)}>${esc(t)}</option>`).join("")}
        </select>
        <select class="input" id="lib-status" aria-label="Status filter">
          <option value="all">Any status</option>
          <option value="due" ${sel(L.status)("due")}>Due for review</option>
          <option value="never" ${sel(L.status)("never")}>Never reviewed</option>
          <option value="reviewed" ${sel(L.status)("reviewed")}>Reviewed</option>
          <option value="mastered" ${sel(L.status)("mastered")}>Mastered (box 5)</option>
        </select>
        <select class="input" id="lib-conf" aria-label="Last rating filter">
          <option value="all">Any last rating</option>
          ${state.meta.confidences.map((c) => `<option value="${esc(c)}" ${sel(L.confidence)(c)}>${esc(c)}</option>`).join("")}
        </select>
        <select class="input" id="lib-sort" aria-label="Sort order">
          <option value="recent" ${sel(L.sort)("recent")}>Newest first</option>
          <option value="stale" ${sel(L.sort)("stale")}>Least recently reviewed</option>
          <option value="weakest" ${sel(L.sort)("weakest")}>Weakest first (box)</option>
          <option value="due" ${sel(L.sort)("due")}>Due soonest</option>
          <option value="title" ${sel(L.sort)("title")}>Title A–Z</option>
        </select>
      </div>
      <div id="lib-body" class="table-wrap"><div class="empty">Loading…</div></div>
    </div>`;

  bindScopeChip();
  $("#lib-add").addEventListener("click", () => openQuestionForm());
  $("#lib-csv").addEventListener("click", () => { location.href = "/api/export/csv"; });

  let debounce;
  $("#lib-search").addEventListener("input", (e) => {
    clearTimeout(debounce);
    debounce = setTimeout(() => { L.search = e.target.value; refreshLibrary(); }, 200);
  });
  const bind = (id, key) => $(id).addEventListener("change", (e) => { L[key] = e.target.value; refreshLibrary(); });
  bind("#lib-diff", "difficulty");
  bind("#lib-tag", "tag");
  bind("#lib-status", "status");
  bind("#lib-conf", "confidence");
  bind("#lib-sort", "sort");

  await refreshLibrary();
}

async function refreshLibrary() {
  const body = $("#lib-body");
  if (!body) return;
  const L = state.library;
  const params = new URLSearchParams();
  if (state.company !== "all") params.set("company", state.company);
  for (const [k, v] of Object.entries({
    difficulty: L.difficulty, tag: L.tag, status: L.status, confidence: L.confidence, sort: L.sort, search: L.search,
  })) {
    if (v && v !== "all") params.set(k, v);
  }
  try {
    L.rows = await api(`/api/questions?${params}`);
  } catch (err) {
    body.innerHTML = `<div class="empty">Failed to load: ${esc(err.message)}</div>`;
    return;
  }

  if (!L.rows.length) {
    const nothingAtAll = state.company === "all" && !L.search && L.status === "all" && L.difficulty === "all" && L.tag === "all" && L.confidence === "all";
    body.innerHTML = `
      <div class="empty">
        ${nothingAtAll
          ? "No questions yet. Add your first one — for company-asked questions, paste the full text so you can drill it verbatim later."
          : "No questions match the current filters."}
        <div class="empty-actions"><button class="btn" id="empty-add">+ Add Question</button></div>
      </div>`;
    const b = $("#empty-add");
    if (b) b.addEventListener("click", () => openQuestionForm());
    return;
  }

  body.innerHTML = `
    <table class="q-table">
      <thead>
        <tr><th>Title</th><th>Company</th><th>Difficulty</th><th>Topics</th><th>Box</th><th>Last rating</th><th>Last reviewed</th></tr>
      </thead>
      <tbody>${L.rows.map(questionRow).join("")}</tbody>
    </table>`;
  $$("#lib-body tbody tr").forEach((tr) => {
    tr.addEventListener("click", () => openQuestionDetail(Number(tr.dataset.id)));
    tr.addEventListener("keydown", (e) => { if (e.key === "Enter") openQuestionDetail(Number(tr.dataset.id)); });
  });
}

function confClass(conf) {
  if (conf === "Nailed it") return "good";
  if (conf === "Shaky") return "warn";
  if (conf === "Blanked") return "bad";
  return "dim";
}

function boxDots(level) {
  let dots = "";
  for (let i = 1; i <= 5; i++) {
    const filled = i <= level;
    dots += `<span class="dot ${filled ? "on" : ""} ${level === 5 && filled ? "mastered" : ""}"></span>`;
  }
  return `<span class="dots" title="Leitner box ${level}/5">${dots}</span>`;
}

function questionRow(q) {
  const tags = q.topic_tags.slice(0, 4).map((t) => `<span class="tag">${esc(t)}</span>`).join(" ") +
    (q.topic_tags.length > 4 ? `<span class="tag dim">+${q.topic_tags.length - 4}</span>` : "");
  const status = q.review_count === 0
    ? `<span class="pill new">new</span>`
    : `<span class="pill ${confClass(q.confidence)}">${esc(q.confidence || "—")}</span>`;
  return `
    <tr data-id="${q.id}" tabindex="0">
      <td class="td-title">${esc(q.title)}${q.is_due ? `<span class="pill due">due</span>` : ""}</td>
      <td class="td-dim">${esc(q.company)}</td>
      <td><span class="badge d-${q.difficulty.toLowerCase()}">${esc(q.difficulty)}</span></td>
      <td class="td-tags">${tags || '<span class="dim">—</span>'}</td>
      <td>${boxDots(q.box_level)}</td>
      <td>${status}</td>
      <td class="td-dim">${q.last_reviewed_at ? fmtDate(q.last_reviewed_at) : "never"}</td>
    </tr>`;
}

/* ---------------- question form (add / edit) — 3-step wizard ---------------- */

const QF_STEPS = ["The Question", "Your Solutions", "Notes & Confirm"];
let qf = null; // { id, step, maxStep, editing, data } — data.tagsRaw is a comma-separated string

function openQuestionForm(existing = null) {
  qf = {
    id: existing ? existing.id : null,
    step: 0,
    maxStep: 0,
    editing: Boolean(existing),
    data: existing ? {
      title: existing.title || "",
      source_url: existing.source_url || "",
      company: existing.company || "",
      difficulty: existing.difficulty || "Medium",
      tagsRaw: (existing.topic_tags || []).join(", "),
      question_text: existing.question_text || "",
      my_approach: existing.my_approach || "",
      optimal_approach: existing.optimal_approach || "",
      time_complexity: existing.time_complexity || "",
      space_complexity: existing.space_complexity || "",
      my_code: existing.my_code || "",
      notes: existing.notes || "",
    } : {
      title: "", source_url: "",
      company: state.company !== "all" ? state.company : "",
      difficulty: "Medium", tagsRaw: "", question_text: "", my_approach: "",
      optimal_approach: "", time_complexity: "", space_complexity: "", my_code: "", notes: "",
    },
  };
  openModal("", { wide: true }); // content filled by renderWizardStep
  renderWizardStep();
}

function closeQuestionForm() {
  qf = null;
  closeModal();
  loadMeta().catch(() => {}).then(() => {
    if (currentViewName() === "library") refreshLibrary();
  });
}

function renderWizardStep() {
  if (!qf) return;
  const modal = $("#modal-root .modal");
  if (!modal) return;
  modal.innerHTML = wizardHtml(qf.step, qf.data);
  bindWizardStep();
}

function stepperHtml(step) {
  return `
    <div class="stepper">
      ${QF_STEPS.map((label, i) => {
        const cls = i === step ? "current" : i <= qf.maxStep ? "done" : "";
        const num = i <= qf.maxStep && i !== step ? "✓" : i + 1;
        return `<button type="button" class="step-pill ${cls}" data-step="${i}"><span class="num">${num}</span><span class="label">${label}</span></button>`;
      }).join("")}
    </div>`;
}

function wizardBody(step, d) {
  if (step === 0) {
    return `
      <label class="fgroup">Title <span class="req">*</span>
        <input class="input qf-big" name="title" value="${esc(d.title)}" placeholder="e.g. Two Sum" autocomplete="off">
      </label>
      <div class="frow">
        <label class="fgroup g60">Company
          <input class="input" name="company" list="qf-companies" value="${esc(d.company)}" placeholder="e.g. Google, Meta, Custom/Unknown">
          <datalist id="qf-companies">${state.meta.companies.map((c) => `<option value="${esc(c)}">`).join("")}</datalist>
        </label>
        <label class="fgroup g40">Difficulty
          <select class="input" name="difficulty">
            ${state.meta.difficulties.map((x) => `<option ${d.difficulty === x ? "selected" : ""}>${x}</option>`).join("")}
          </select>
        </label>
      </div>
      <div class="frow">
        <label class="fgroup g60">Topic tags <span class="fhint">comma separated</span>
          <input class="input" name="tagsRaw" value="${esc(d.tagsRaw)}" placeholder="Array, Two Pointers">
        </label>
        <label class="fgroup g40">Source URL <span class="fhint">optional</span>
          <input class="input" name="source_url" value="${esc(d.source_url)}" placeholder="https://leetcode.com/problems/two-sum/">
        </label>
      </div>
      <label class="fgroup">Question <span class="fhint">${d.source_url.trim() ? "optional — you added a URL" : "required if no URL — paste the full statement"}</span>
        <textarea class="input" name="question_text" rows="6" placeholder="Full problem statement…">${esc(d.question_text)}</textarea>
      </label>`;
  }
  if (step === 1) {
    return `
      <label class="fgroup">My approach <span class="fhint">in your own words, as you'd say it cold</span>
        <textarea class="input" name="my_approach" rows="4" placeholder="What you actually thought of.">${esc(d.my_approach)}</textarea>
      </label>
      <label class="fgroup">Optimal approach
        <textarea class="input" name="optimal_approach" rows="4" placeholder="The actual best solution.">${esc(d.optimal_approach)}</textarea>
      </label>
      <div class="frow">
        <label class="fgroup g50">Time complexity
          <input class="input mono" name="time_complexity" value="${esc(d.time_complexity)}" placeholder="O(n)">
        </label>
        <label class="fgroup g50">Space complexity
          <input class="input mono" name="space_complexity" value="${esc(d.space_complexity)}" placeholder="O(1)">
        </label>
      </div>
      <div class="code-field">
        <div class="code-field-head">My code <span class="code-chip">CODE</span><span class="fhint">monospace — paste your solution</span></div>
        <textarea class="code-editor" name="my_code" rows="8" spellcheck="false" placeholder="Paste your solution…">${esc(d.my_code)}</textarea>
      </div>`;
  }
  const tags = d.tagsRaw.split(",").map((t) => t.trim()).filter(Boolean);
  return `
    <label class="fgroup">Notes <span class="fhint">gotchas, edge cases, "I missed X"</span>
      <textarea class="input" name="notes" rows="4">${esc(d.notes)}</textarea>
    </label>
    <div class="preview-box">
      <div class="preview-head">
        <span class="qf-preview-title">${d.title.trim() ? esc(d.title) : '<span class="dim">(untitled)</span>'}</span>
        <span class="fc-meta">
          <span class="chip">${esc(d.company.trim() || "Custom/Unknown")}</span>
          <span class="badge d-${(d.difficulty || "Medium").toLowerCase()}">${esc(d.difficulty || "Medium")}</span>
          ${tags.map((t) => `<span class="tag">${esc(t)}</span>`).join(" ")}
        </span>
      </div>
      ${previewRows(d)}
    </div>`;
}

function previewRows(d) {
  const snip = (text) => {
    const t = (text || "").trim();
    return t.length > 160 ? t.slice(0, 160).trimEnd() + "…" : t;
  };
  const cell = (text, cls = "") => text
    ? `<span class="preview-text ${cls}">${esc(text)}</span>`
    : '<span class="preview-text dim">—</span>';
  const question = d.source_url.trim() ? snip(d.source_url.trim()) : snip(d.question_text);
  const complexity = [d.time_complexity.trim() && `time ${snip(d.time_complexity)}`, d.space_complexity.trim() && `space ${snip(d.space_complexity)}`].filter(Boolean).join(" / ");
  const rows = [
    ["Question", question, d.source_url.trim() ? "mono" : ""],
    ["My approach", snip(d.my_approach)],
    ["Optimal", snip(d.optimal_approach)],
    ["Complexity", complexity, "mono"],
    ["Code", snip(d.my_code), "mono"],
    ["Notes", snip(d.notes)],
  ];
  if (!rows.some(([, text]) => text)) return `<p class="preview-empty">Nothing filled in yet.</p>`;
  return rows.map(([label, text, cls]) => `
    <div class="preview-row"><span class="preview-label">${label}</span>${cell(text, cls || "")}</div>`).join("");
}

function wizardHtml(step, d) {
  const heading = qf.editing ? "Edit Question" : "Add Question";
  return `
    <div class="qf">
      ${stepperHtml(step)}
      <h2 class="qf-title">${heading} <span class="qf-step">step ${step + 1} of ${QF_STEPS.length}</span></h2>
      ${wizardBody(step, d)}
      <div class="form-error" id="qf-error" hidden></div>
      <div class="form-actions">
        ${step > 0
          ? '<button type="button" class="btn ghost" id="qf-back">← Back</button>'
          : '<button type="button" class="btn ghost" id="qf-cancel">Cancel</button>'}
        <span class="spacer"></span>
        ${step < QF_STEPS.length - 1
          ? '<button type="button" class="btn ghost" id="qf-finish">Save &amp; Close</button>' +
            '<button type="button" class="btn" id="qf-next">Next →</button>'
          : `<button type="button" class="btn" id="qf-save">${qf.editing ? "Save Changes" : "Save &amp; Close"}</button>`}
      </div>
    </div>`;
}

function syncFromDom() {
  if (!qf) return;
  const modal = $("#modal-root .modal");
  if (!modal) return;
  $$("input, select, textarea", modal).forEach((el) => {
    if (el.name) qf.data[el.name] = el.value;
  });
}

function validateStep(step) {
  syncFromDom();
  const modal = $("#modal-root .modal");
  const errEl = $("#qf-error", modal);
  $$(".invalid", modal).forEach((el) => el.classList.remove("invalid"));
  if (errEl) { errEl.textContent = ""; errEl.hidden = true; }
  const mark = (name) => {
    const el = $(`[name="${name}"]`, modal);
    if (el) el.classList.add("invalid");
  };
  if (step === 0) {
    if (!qf.data.title.trim()) {
      mark("title");
      if (errEl) { errEl.textContent = "A title is required."; errEl.hidden = false; }
      return false;
    }
    if (!qf.data.source_url.trim() && !qf.data.question_text.trim()) {
      mark("question_text");
      mark("source_url");
      if (errEl) { errEl.textContent = "A question is required — paste the full statement, or add a source URL."; errEl.hidden = false; }
      return false;
    }
  }
  return true;
}

async function saveAll({ silent = false } = {}) {
  syncFromDom();
  const d = qf.data;
  const body = {
    title: d.title.trim(),
    source_url: d.source_url.trim() || null,
    company: d.company.trim() || "Custom/Unknown",
    difficulty: d.difficulty || "Medium",
    topic_tags: d.tagsRaw.split(",").map((s) => s.trim()).filter(Boolean),
    question_text: d.question_text,
    my_approach: d.my_approach.trim(),
    optimal_approach: d.optimal_approach.trim(),
    time_complexity: d.time_complexity.trim(),
    space_complexity: d.space_complexity.trim(),
    my_code: d.my_code.trim() || null,
    notes: d.notes.trim() || null,
  };
  const errEl = $("#qf-error");
  if (errEl) { errEl.textContent = ""; errEl.hidden = true; }
  try {
    if (qf.id === null) {
      const created = await api("/api/questions", { body });
      qf.id = created && created.id;
    } else {
      await api(`/api/questions/${qf.id}`, { method: "PUT", body });
    }
  } catch (err) {
    const el = $("#qf-error");
    if (el) { el.textContent = "Couldn't save: " + err.message; el.hidden = false; }
    return false;
  }
  if (!silent) toast(qf.editing ? "Question updated" : "Question added");
  return true;
}

function bindWizardStep() {
  if (!qf) return;
  const modal = $("#modal-root .modal");
  if (!modal) return;

  // keep qf.data in sync with the fields as the user types
  $$("input, select, textarea", modal).forEach((el) => {
    if (!el.name) return;
    el.addEventListener("input", () => { qf.data[el.name] = el.value; });
    el.addEventListener("change", () => { qf.data[el.name] = el.value; });
  });

  // code editor: Tab indents with two spaces instead of leaving the field
  const code = $(".code-editor", modal);
  if (code) code.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    e.preventDefault();
    const s = code.selectionStart, en = code.selectionEnd;
    code.value = code.value.slice(0, s) + "  " + code.value.slice(en);
    code.setSelectionRange(s + 2, s + 2);
    code.dispatchEvent(new Event("input"));
  });

  // stepper pills: jump back to any step already reached
  $$(".step-pill", modal).forEach((p) => {
    p.addEventListener("click", () => {
      const i = Number(p.dataset.step);
      if (Number.isNaN(i) || i === qf.step || i > qf.maxStep) return;
      qf.step = i;
      renderWizardStep();
    });
  });

  const back = $("#qf-back", modal);
  if (back) back.addEventListener("click", () => { qf.step -= 1; renderWizardStep(); });

  const cancel = $("#qf-cancel", modal);
  if (cancel) cancel.addEventListener("click", closeQuestionForm);

  const next = async () => {
    if (!validateStep(qf.step)) return;
    if (!(await saveAll({ silent: true }))) return;
    qf.step += 1;
    qf.maxStep = Math.max(qf.maxStep, qf.step);
    renderWizardStep();
    const first = $("input, textarea, select", modal);
    if (first && qf.step === 0) first.focus();
  };
  const nextBtn = $("#qf-next", modal);
  if (nextBtn) nextBtn.addEventListener("click", next);

  const finish = async () => {
    if (!validateStep(0)) {
      qf.step = 0;
      renderWizardStep();
      validateStep(0); // re-apply markers on the freshly rendered step
      return;
    }
    if (await saveAll({ silent: false })) closeQuestionForm();
  };
  const finishBtn = $("#qf-finish", modal);
  if (finishBtn) finishBtn.addEventListener("click", finish);
  const saveBtn = $("#qf-save", modal);
  if (saveBtn) saveBtn.addEventListener("click", finish);
}

/* ---------------- question detail ---------------- */

async function openQuestionDetail(id) {
  let q;
  try {
    q = await api(`/api/questions/${id}?include_log=1`);
  } catch (err) {
    toast(err.message, "err");
    return;
  }
  openModal(`
    <div class="detail-head">
      <h2>${esc(q.title)}</h2>
      <div class="fc-meta">
        <span class="chip">${esc(q.company)}</span>
        <span class="badge d-${q.difficulty.toLowerCase()}">${esc(q.difficulty)}</span>
        ${q.topic_tags.map((t) => `<span class="tag">${esc(t)}</span>`).join(" ")}
      </div>
    </div>
    <div class="detail-stats">
      <span>Box ${q.box_level}/5 ${boxDots(q.box_level)}</span>
      <span>${q.review_count} review${q.review_count === 1 ? "" : "s"}</span>
      <span>next: ${q.is_due
        ? `<span class="t-warn strong">due${q.next_review_due ? " since " + fmtDate(q.next_review_due) : ""}</span>`
        : fmtDate(q.next_review_due)}</span>
      <span>added ${fmtDate(q.date_added)}</span>
      ${q.source_url ? `<a class="link" href="${esc(q.source_url)}" target="_blank" rel="noopener">source ↗</a>` : ""}
    </div>
    ${section("Question", q.question_text)}
    ${section("My approach", q.my_approach)}
    ${section("Optimal approach", q.optimal_approach)}
    ${(q.time_complexity || q.space_complexity) ? `<div class="detail-stats" style="border-bottom:0"><span class="mono">time ${esc(q.time_complexity || "—")}</span><span class="mono">space ${esc(q.space_complexity || "—")}</span></div>` : ""}
    ${q.my_code ? `<h3 class="detail-h">My code</h3><pre class="code">${esc(q.my_code)}</pre>` : ""}
    ${section("Notes", q.notes)}
    ${q.review_history && q.review_history.length ? `
      <h3 class="detail-h">Recent reviews</h3>
      <ul class="history">
        ${q.review_history.map((l) => `
          <li>${fmtDate(l.reviewed_at)} · <span class="strong t-${confClass(l.confidence)}">${esc(l.confidence)}</span>
          · ${fmtDuration(l.time_taken_seconds)}${l.solved_in_time ? " · in time" : " · over time"}</li>`).join("")}
      </ul>` : ""}
    <div class="form-actions">
      <button class="btn ghost" id="detail-delete">Delete</button>
      <span class="spacer"></span>
      <button class="btn ghost" id="detail-edit">Edit</button>
      <button class="btn" id="detail-review">Review this card</button>
    </div>`, { wide: true });

  $("#detail-edit").addEventListener("click", () => openQuestionForm(q));
  $("#detail-delete").addEventListener("click", async () => {
    if (!confirm(`Delete "${q.title}" and its review history?`)) return;
    try {
      await api(`/api/questions/${q.id}`, { method: "DELETE" });
      toast("Question deleted");
      closeModal();
      await loadMeta();
      if (currentViewName() === "library") refreshLibrary();
    } catch (err) {
      toast(err.message, "err");
    }
  });
  $("#detail-review").addEventListener("click", () => {
    state.forceCardId = q.id;
    closeModal();
    if (location.hash === "#/review") route();
    else location.hash = "#/review";
  });
}

function section(label, text) {
  if (!text) return "";
  return `<h3 class="detail-h">${label}</h3><p class="detail-p">${esc(text)}</p>`;
}

/* ---------------- review session ---------------- */

const session = {
  active: false,
  minutes: Math.min(60, Math.max(1, Number(localStorage.getItem("pv.minutes") || 7))),
  cards: [],
  current: null,
  unlocked: false,
  locked: false,
  choice: null,
  seconds: 0,
  limit: 0,
  timerId: null,
  seq: 0,
};

let fullQ = null; // full question for the current card, fetched only on reveal

function nextCardUrl() {
  return "/api/review/next" + (state.company !== "all" ? `?company=${encodeURIComponent(state.company)}` : "");
}

function stopCardTimer() {
  if (session.timerId) {
    clearInterval(session.timerId);
    session.timerId = null;
  }
}

function startCardTimer() {
  stopCardTimer();
  const tick = () => {
    session.seconds += 1;
    const t = $("#fc-timer");
    if (!t) return stopCardTimer();
    const remaining = session.limit - session.seconds;
    if (remaining > 0) {
      t.textContent = fmtDuration(remaining);
      t.classList.remove("expired");
      t.classList.toggle("warning", remaining <= 60);
    } else {
      t.textContent = "0:00";
      t.classList.remove("warning");
      t.classList.add("expired");
      const solved = $("#solved-in-time");
      if (solved) solved.checked = false;
    }
  };
  session.timerId = setInterval(tick, 1000);
}

function renderReview() {
  if (state.forceCardId) {
    startSession().catch((err) => {
      state.forceCardId = null;
      toast(err.message, "err");
      renderReviewLanding();
    });
    return;
  }
  renderReviewLanding();
}

async function renderReviewLanding() {
  const main = $("#main");
  main.innerHTML = `
    <div class="view review-view">
      ${scopeChip()}
      <div class="view-head"><h1>Review</h1></div>
      <div class="card fc-card center">
        <h2 class="landing-h">Ready to drill?</h2>
        <p class="fc-hint" id="landing-stats">Loading…</p>
        <div class="minutes-label fgroup">Time limit (minutes)
          <input class="input" type="number" id="minutes" min="1" max="60" value="${session.minutes}">
        </div>
        <div><button class="btn big" id="btn-start">Start Review Session</button></div>
        <p class="landing-note">
          Cards are drawn from what's <strong>due</strong> first — Leitner boxes of
          1d → 3d → 7d → 14d → 30d — and fall back to random when nothing is due.
          Rate honestly: the question is whether you'd get an approach <em>cold, in the window</em>.
        </p>
      </div>
    </div>`;
  bindScopeChip();

  $("#minutes").addEventListener("change", (e) => {
    session.minutes = Math.min(60, Math.max(1, Number(e.target.value) || 7));
    localStorage.setItem("pv.minutes", String(session.minutes));
  });
  $("#btn-start").addEventListener("click", () => startSession());

  try {
    const s = await api("/api/stats" + (state.company !== "all" ? `?company=${encodeURIComponent(state.company)}` : ""));
    const el = $("#landing-stats");
    if (el) {
      el.innerHTML = s.total_questions === 0
        ? "No questions in scope yet — add some in the Library first."
        : `<strong>${s.due_now}</strong> of ${s.total_questions} question${s.total_questions === 1 ? "" : "s"}${state.company !== "all" ? ` for ${esc(state.company)}` : ""} due right now.`;
    }
    const start = $("#btn-start");
    if (start && s.total_questions === 0) start.disabled = true;
  } catch { /* non-fatal: landing still usable */ }
}

async function startSession() {
  session.active = true;
  session.cards = [];
  await nextCard();
}

async function nextCard() {
  stopCardTimer();
  const mySeq = ++session.seq;
  let card;
  try {
    if (state.forceCardId) {
      card = await api(`/api/questions/${state.forceCardId}`);
      card.forced = true;
      state.forceCardId = null;
    } else {
      card = await api(nextCardUrl());
    }
  } catch (err) {
    if (mySeq === session.seq) renderReviewLanding();
    throw err;
  }
  if (mySeq !== session.seq) return; // view changed mid-flight
  session.current = card;
  session.unlocked = false;
  session.locked = false;
  session.choice = null;
  session.seconds = 0;
  session.limit = session.minutes * 60;
  fullQ = null;
  renderCardView();
  startCardTimer();
}

function renderCardView() {
  const c = session.current;
  const n = session.cards.length + 1;
  const scopeNote = state.company !== "all" ? ` · ${esc(state.company)}` : "";
  const randomNote = c.from_due === false ? " · random (nothing due)" : "";

  $("#main").innerHTML = `
    <div class="view review-view">
      ${scopeChip()}
      <div class="view-head">
        <h1>Review <span class="h1-sub">· card ${n}${scopeNote}${randomNote}</span></h1>
        <div class="head-actions"><button class="btn ghost" id="session-end">End session</button></div>
      </div>
      <div class="card fc-card">
        <div class="fc-top">
          <div class="fc-id">
            <h2 class="fc-title">${esc(c.title)}</h2>
            <div class="fc-meta">
              <span class="chip">${esc(c.company)}</span>
              <span class="badge d-${c.difficulty.toLowerCase()}">${esc(c.difficulty)}</span>
              ${c.topic_tags.map((t) => `<span class="tag">${esc(t)}</span>`).join(" ")}
              <span class="chip dim">box ${c.box_level}/5</span>
              ${c.is_due ? `<span class="pill due">due</span>` : `<span class="pill dim">not due</span>`}
              ${c.forced ? `<span class="pill dim">picked by you</span>` : ""}
            </div>
          </div>
          <div class="fc-timer" id="fc-timer" title="Time budget — aim to have an approach before it hits zero">${fmtDuration(session.limit)}</div>
        </div>
        <div class="fc-body" id="fc-body">
          <div class="fc-hint">
            Think out loud or on paper. Don't peek at your own notes until you've committed.<br><br>
            <button class="btn" id="btn-show-q">Show Question</button>
          </div>
        </div>
        <div class="fc-bottom locked" id="fc-bottom">
          <div class="fc-rate" id="fc-rate">
            <button class="rate-btn" data-conf="Nailed it">Nailed it</button>
            <button class="rate-btn" data-conf="Shaky">Shaky</button>
            <button class="rate-btn" data-conf="Blanked">Blanked</button>
          </div>
          <div class="fc-submit">
            <label class="check"><input type="checkbox" id="solved-in-time" checked> Got an approach within the time window</label>
            <button class="btn" id="btn-lock" disabled>Lock In</button>
          </div>
          <div class="fc-unlock-hint" id="lock-hint">
            Reveal the question to unlock rating · <a href="#" id="btn-blank-escape">I blanked — let me rate</a>
          </div>
        </div>
      </div>
    </div>`;

  bindScopeChip();
  $("#session-end").addEventListener("click", confirmEndSession);
  $("#btn-show-q").addEventListener("click", showQuestion);

  $$(".rate-btn").forEach((b) => b.addEventListener("click", () => {
    if (!session.unlocked || session.locked) return;
    $$(".rate-btn").forEach((x) => x.classList.toggle("sel", x === b));
    session.choice = b.dataset.conf;
    $("#btn-lock").disabled = false;
  }));
  $("#btn-lock").addEventListener("click", () => {
    if (session.choice) lockIn(session.choice);
  });
  $("#btn-blank-escape").addEventListener("click", (e) => {
    e.preventDefault();
    setRateUnlocked();
  });
}

function questionBlock(full) {
  if (full.question_text) return `<p class="fc-text">${esc(full.question_text)}</p>`;
  if (full.source_url) return `<p class="fc-text dim">No text logged — <a class="link" href="${esc(full.source_url)}" target="_blank" rel="noopener">open source</a></p>`;
  return `<p class="fc-text dim">No question text logged.</p>`;
}

function setRateUnlocked() {
  session.unlocked = true;
  $("#fc-bottom").classList.remove("locked");
  const hint = $("#lock-hint");
  if (hint) hint.innerHTML = "Rate honestly — would you have gotten there <strong>cold, in the window</strong>?";
}

async function showQuestion() {
  if (session.locked) return;
  const mySeq = session.seq;
  const bodyEl = $("#fc-body");
  if (!fullQ) {
    bodyEl.innerHTML = `<div class="fc-hint dim">Loading…</div>`;
    try {
      fullQ = await api(`/api/questions/${session.current.id}`);
    } catch (err) {
      if (mySeq === session.seq) {
        bodyEl.innerHTML = `<div class="fc-hint">Could not load question: ${esc(err.message)}</div>`;
      }
      return;
    }
    if (mySeq !== session.seq) return;
  }
  session.unlocked = true;
  bodyEl.innerHTML = `
    <h3 class="fc-h">Question</h3>
    ${questionBlock(fullQ)}
    <div style="margin-top:14px"><button class="btn" id="btn-reveal-a">Reveal My Answer</button></div>`;
  $("#btn-reveal-a").addEventListener("click", showAnswer);
  setRateUnlocked();
}

async function showAnswer() {
  if (!fullQ) {
    try {
      fullQ = await api(`/api/questions/${session.current.id}`);
    } catch (err) {
      toast(err.message, "err");
      return;
    }
  }
  const bodyEl = $("#fc-body");
  bodyEl.innerHTML = `
    <h3 class="fc-h">Question</h3>
    ${questionBlock(fullQ)}
    <h3 class="fc-h">My approach (what I logged)</h3>
    <p class="fc-text">${fullQ.my_approach ? esc(fullQ.my_approach) : '<span class="dim">— nothing logged —</span>'}</p>
    <h3 class="fc-h">Optimal approach</h3>
    <p class="fc-text">${fullQ.optimal_approach ? esc(fullQ.optimal_approach) : '<span class="dim">— nothing logged —</span>'}</p>
    ${fullQ.my_code ? `<h3 class="fc-h">Code</h3><pre class="code">${esc(fullQ.my_code)}</pre>` : ""}
    ${fullQ.notes ? `<h3 class="fc-h">Notes</h3><p class="fc-text">${esc(fullQ.notes)}</p>` : ""}`;
  setRateUnlocked();
}

async function lockIn(confidence) {
  if (session.locked) return;
  session.locked = true;
  stopCardTimer();
  const timeTaken = session.seconds;
  const solved = $("#solved-in-time") ? $("#solved-in-time").checked : session.seconds <= session.limit;
  let result;
  try {
    result = await api("/api/reviews", {
      method: "POST",
      body: {
        question_id: session.current.id,
        confidence,
        time_taken_seconds: timeTaken,
        solved_in_time: solved,
      },
    });
  } catch (err) {
    toast("Could not save review: " + err.message, "err");
    session.locked = false;
    startCardTimer();
    return;
  }
  session.cards.push({
    title: session.current.title,
    company: session.current.company,
    confidence,
    time: timeTaken,
    solved,
    prevBox: session.current.box_level,
    box: result.box_level,
    nextDue: result.next_review_due,
  });
  renderCardResult();
}

function renderCardResult() {
  const bottom = $("#fc-bottom");
  if (!bottom) return;
  const last = session.cards[session.cards.length - 1];
  bottom.className = "fc-bottom";
  bottom.innerHTML = `
    <div class="fc-result">
      <div class="fc-result-line">
        Rated <span class="strong t-${confClass(last.confidence)}">${esc(last.confidence)}</span>
        · took ${fmtDuration(last.time)}
        ${last.prevBox !== last.box ? `· box ${last.prevBox} → ${last.box}` : `· still box ${last.box}`}
        · next due <strong>${last.nextDue ? fmtDate(last.nextDue) : "—"}</strong>
      </div>
      <div class="fc-result-actions">
        <button class="btn ghost" id="btn-end">End Session</button>
        <button class="btn" id="btn-next">Next Card →</button>
      </div>
    </div>`;
  $("#btn-end").addEventListener("click", () => renderSessionSummary());
  const next = $("#btn-next");
  next.addEventListener("click", () => nextCard());
  next.focus();
}

function confirmEndSession() {
  if (session.cards.length === 0 || session.locked) {
    renderSessionSummary();
    return;
  }
  if (session.unlocked && !confirm("End the session? Your current card won't be saved.")) return;
  renderSessionSummary();
}

function renderSessionSummary() {
  stopCardTimer();
  session.active = false;
  const cards = session.cards;
  const main = $("#main");

  if (!cards.length) {
    main.innerHTML = `
      <div class="view review-view">
        <div class="view-head"><h1>Session Complete</h1></div>
        <div class="card fc-card center">
          <p class="fc-hint">No cards reviewed. Next time, hold off on peeking — even a shaky direction counts as a rep.</p>
          <div class="fc-result-actions"><button class="btn" id="btn-start2">Start a Session</button></div>
        </div>
      </div>`;
    $("#btn-start2").addEventListener("click", () => startSession());
    return;
  }

  const count = (c) => cards.filter((x) => x.confidence === c).length;
  const times = cards.map((c) => c.time).filter((t) => t != null);
  const avg = times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null;

  main.innerHTML = `
    <div class="view review-view">
      <div class="view-head">
        <h1>Session Complete</h1>
        <div class="head-actions"><button class="btn ghost" id="btn-dash">Dashboard</button></div>
      </div>
      <div class="card fc-card">
        <div class="summary-line">
          <span class="summary-stat"><strong>${cards.length}</strong> card${cards.length === 1 ? "" : "s"}</span>
          <span class="pill good">nailed ${count("Nailed it")}</span>
          <span class="pill warn">shaky ${count("Shaky")}</span>
          <span class="pill bad">blanked ${count("Blanked")}</span>
          <span class="summary-stat">avg <strong>${fmtDuration(avg)}</strong></span>
          <span class="summary-stat dim">limit ${session.minutes}:00</span>
        </div>
        <table class="q-table summary-table">
          <thead><tr><th>Question</th><th>Company</th><th>Rating</th><th>Time</th><th>In time</th></tr></thead>
          <tbody>
            ${cards.map((c) => `
              <tr>
                <td class="td-title">${esc(c.title)}</td>
                <td class="td-dim">${esc(c.company)}</td>
                <td><span class="pill ${confClass(c.confidence)}">${esc(c.confidence)}</span></td>
                <td>${fmtDuration(c.time)}</td>
                <td>${c.solved ? '<span class="t-good">✓</span>' : '<span class="t-bad">✗</span>'}</td>
              </tr>`).join("")}
          </tbody>
        </table>
        <div class="form-actions">
          <button class="btn" id="btn-start2">Start Another Session</button>
        </div>
      </div>
    </div>`;
  $("#btn-start2").addEventListener("click", () => startSession());
  $("#btn-dash").addEventListener("click", () => { location.hash = "#/dashboard"; });
}

/* ---------------- dashboard ---------------- */

async function renderDashboard() {
  const main = $("#main");
  main.innerHTML = `
    <div class="view">
      ${scopeChip()}
      <div class="view-head"><h1>Dashboard</h1></div>
      <div id="dash-body"><div class="empty">Loading…</div></div>
    </div>`;
  bindScopeChip();

  let s;
  try {
    s = await api("/api/stats" + (state.company !== "all" ? `?company=${encodeURIComponent(state.company)}` : ""));
  } catch (err) {
    $("#dash-body").innerHTML = `<div class="empty">Failed to load stats: ${esc(err.message)}</div>`;
    return;
  }

  const total = s.total_questions;
  const week = s.reviews_by_day.slice(-7).reduce((a, d) => a + d.count, 0);

  $("#dash-body").innerHTML = total === 0 ? `
    <div class="empty">No data yet. Add your first question in the Library, then come back to see your prep at a glance.</div>`
  : `
    <div class="hero-row">
      ${heroCard("Total questions", total, "")}
      ${heroCard("Due for review", s.due_now, s.due_now > 0 ? "accent" : "")}
      ${heroCard("Mastered (box 5)", s.mastered, "")}
      ${heroCard("Reviews · last 7 days", week, "")}
    </div>
    <div class="dash-grid">
      <section class="panel full">
        <h3>Review activity <span class="panel-sub">per day, last 30 days (UTC)</span></h3>
        ${barChart(s.reviews_by_day)}
      </section>
      <section class="panel">
        <h3>Difficulty mix</h3>
        ${diffBars(s.by_difficulty)}
      </section>
      <section class="panel">
        <h3>Leitner boxes <span class="panel-sub">★ = mastered</span></h3>
        ${boxBars(s.box_distribution)}
      </section>
      <section class="panel">
        <h3>Confidence breakdown <span class="panel-sub">${s.reviews_total} reviews total</span></h3>
        ${confStack(s.confidence_breakdown, s.reviews_total)}
      </section>
      <section class="panel">
        <h3>Weakest topics <span class="panel-sub">% blanked — this is your study plan</span></h3>
        ${s.weakest_topics.length ? `
          <ul class="topic-list">
            ${s.weakest_topics.map((t) => `
              <li>
                <span class="topic-name" title="${esc(t.tag)}">${esc(t.tag)}</span>
                <span class="topic-bar"><span class="topic-fill bad" style="width:${(t.blanked_rate * 100).toFixed(0)}%"></span></span>
                <span class="topic-stat">${Math.round(t.blanked_rate * 100)}% blanked · ${t.reviews} reviews</span>
              </li>`).join("")}
          </ul>`
        : `<p class="panel-empty">No reviews logged yet — the blanked % will appear once you drill.</p>`}
      </section>
      <section class="panel">
        <h3>Company coverage <span class="panel-sub">fewest first — where are the gaps?</span></h3>
        <ul class="company-list">
          ${s.company_coverage.map((c) => `
            <li>
              <span class="company-name" title="${esc(c.company)}">${esc(c.company)}</span>
              <span class="topic-bar"><span class="topic-fill accent" style="width:${(c.count / Math.max(1, s.by_company[0].count) * 100).toFixed(0)}%"></span></span>
              <span class="topic-stat">${c.count} question${c.count === 1 ? "" : "s"}</span>
            </li>`).join("")}
        </ul>
      </section>
    </div>`;
}

function heroCard(label, value, tone) {
  return `<div class="hero ${tone}"><span class="hero-value">${value}</span><span class="hero-label">${label}</span></div>`;
}

function diffBars(by) {
  const max = Math.max(1, ...Object.values(by));
  return Object.entries(by).map(([d, n]) => `
    <div class="hbar-row">
      <span class="hbar-name d-${d.toLowerCase()}">${d}</span>
      <span class="hbar"><span class="hbar-fill d-${d.toLowerCase()}" style="width:${(n / max * 100).toFixed(0)}%"></span></span>
      <span class="hbar-num">${n}</span>
    </div>`).join("");
}

function boxBars(dist) {
  const max = Math.max(1, ...dist);
  return dist.map((n, i) => `
    <div class="hbar-row">
      <span class="hbar-name ${i === 4 ? "t-good" : ""}">Box ${i + 1}${i === 4 ? " ★" : ""}</span>
      <span class="hbar"><span class="hbar-fill ${i === 4 ? "good" : ""}" style="width:${(n / max * 100).toFixed(0)}%"></span></span>
      <span class="hbar-num">${n}</span>
    </div>`).join("");
}

function confStack(cb, total) {
  if (!total) return `<p class="panel-empty">No reviews yet.</p>`;
  const pct = (k) => ((cb[k] || 0) / total * 100).toFixed(1);
  return `
    <div style="display:flex;height:8px;border-radius:4px;overflow:hidden;background:var(--bg-soft)">
      <span style="width:${pct("Nailed it")}%;background:var(--good)"></span>
      <span style="width:${pct("Shaky")}%;background:var(--warn)"></span>
      <span style="width:${pct("Blanked")}%;background:var(--bad)"></span>
    </div>
    <div class="legend" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
      <span class="pill good">nailed ${cb["Nailed it"] || 0}</span>
      <span class="pill warn">shaky ${cb["Shaky"] || 0}</span>
      <span class="pill bad">blanked ${cb["Blanked"] || 0}</span>
    </div>`;
}

function barChart(series) {
  const max = Math.max(1, ...series.map((d) => d.count));
  const w = 600, h = 118, labelH = 16, plotH = h - labelH - 4;
  const bw = w / series.length, pad = 2;
  const bars = series.map((d, i) => {
    const bh = d.count ? Math.max(3, (d.count / max) * plotH) : 1.5;
    const x = (i * bw + pad / 2).toFixed(1);
    const y = (plotH - bh).toFixed(1);
    return `<rect x="${x}" y="${y}" width="${(bw - pad).toFixed(1)}" height="${bh.toFixed(1)}" rx="1.5" class="chart-bar${d.count ? "" : " zero"}"><title>${d.date} — ${d.count} review${d.count === 1 ? "" : "s"}</title></rect>`;
  }).join("");
  const dates = [series[0], series[series.length >> 1], series[series.length - 1]]
    .map((d) => fmtShortDate(d.date));
  return `
    <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" class="chart" role="img" aria-label="reviews per day, last 30 days">${bars}</svg>
    <div class="chart-cap"><span>${dates[0]}</span><span>per day</span><span>${dates[2]}</span></div>`;
}

/* ---------------- init ---------------- */

async function init() {
  try {
    await loadMeta();
  } catch (err) {
    document.body.innerHTML = `
      <div class="fatal">
        Could not reach the PrepVault API.<br>
        Is the server running? Start it with<br>
        <code>.venv/bin/uvicorn main:app --reload</code> from the <code>prepvault/</code> folder.
      </div>`;
    return;
  }
  bindTopbar();
  if (!location.hash) history.replaceState(null, "", "#/library");
  route();
}

document.addEventListener("DOMContentLoaded", init);
