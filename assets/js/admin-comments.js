import {
  collection, query, orderBy, limit, getDocs, doc, updateDoc, deleteDoc
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { escapeHtml, fmtTs } from "./admin-util.js";

const STATUSES = ["all", "pending", "visible", "hidden"];

export async function renderComments(db, onChange) {
  const el = document.getElementById("panel-comments");
  el.innerHTML = '<p class="note">Loading…</p>';
  const snap = await getDocs(query(collection(db, "comments"), orderBy("timestamp", "desc"), limit(500)));
  let rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  let filter = "pending";
  let term = "";
  const selected = new Set();

  const count = (s) => (s === "all" ? rows.length : rows.filter((r) => r.status === s).length);

  function visibleRows() {
    const t = term.toLowerCase();
    return rows.filter((r) =>
      (filter === "all" || r.status === filter) &&
      (!t || [r.commenter_name, r.comment_text, r.prompt_path].some((v) => String(v || "").toLowerCase().includes(t))));
  }

  async function setStatus(ids, status) {
    await Promise.all(ids.map((id) => updateDoc(doc(db, "comments", id), { status })));
    rows = rows.map((r) => (ids.includes(r.id) ? { ...r, status } : r));
    ids.forEach((id) => selected.delete(id));
    draw();
    onChange && onChange();
  }

  async function remove(id) {
    if (!window.confirm("Delete this comment permanently?")) return;
    await deleteDoc(doc(db, "comments", id));
    rows = rows.filter((r) => r.id !== id);
    selected.delete(id);
    draw();
    onChange && onChange();
  }

  function draw() {
    const list = visibleRows();
    el.innerHTML = `
      <div class="admin-filters">
        ${STATUSES.map((s) => `<button type="button" class="admin-pill" data-filter="${s}" aria-pressed="${s === filter}">${s[0].toUpperCase() + s.slice(1)} (${count(s)})</button>`).join("")}
      </div>
      <input type="search" id="comments-search" class="admin-search" placeholder="Search name, text, prompt…" value="${escapeHtml(term)}">
      <div class="admin-bulk" ${selected.size ? "" : "hidden"}>
        <strong>${selected.size} selected</strong>
        <button type="button" data-bulk="visible">Approve selected</button>
        <button type="button" data-bulk="hidden">Hide selected</button>
        <button type="button" data-bulk="clear">Clear</button>
      </div>
      <div id="comments-list"></div>`;
    const host = el.querySelector("#comments-list");
    if (!list.length) host.innerHTML = '<p class="note">No comments match.</p>';
    list.forEach((c) => {
      const row = document.createElement("div");
      row.className = "admin-row";
      row.innerHTML = `
        <label class="admin-check"><input type="checkbox" data-sel="${c.id}" ${selected.has(c.id) ? "checked" : ""}> select</label>
        <div class="meta">${fmtTs(c.timestamp)} · ${escapeHtml(c.prompt_path)} · status: <strong>${escapeHtml(c.status)}</strong></div>
        <strong>${escapeHtml(c.commenter_name)}</strong>
        <div class="body">${escapeHtml(c.comment_text)}</div>
        <div class="actions">
          <button type="button" data-act="visible">Approve</button>
          <button type="button" data-act="hidden">Hide</button>
          <button type="button" data-act="delete">Delete</button>
        </div>`;
      row.querySelector("[data-sel]").addEventListener("change", (e) => {
        if (e.target.checked) selected.add(c.id); else selected.delete(c.id);
        draw();
      });
      row.querySelectorAll("[data-act]").forEach((btn) => btn.addEventListener("click", () => {
        if (btn.dataset.act === "delete") remove(c.id); else setStatus([c.id], btn.dataset.act);
      }));
      host.appendChild(row);
    });

    el.querySelectorAll("[data-filter]").forEach((b) => b.addEventListener("click", () => { filter = b.dataset.filter; draw(); }));
    el.querySelectorAll("[data-bulk]").forEach((b) => b.addEventListener("click", () => {
      if (b.dataset.bulk === "clear") { selected.clear(); draw(); } else setStatus([...selected], b.dataset.bulk);
    }));
    const search = el.querySelector("#comments-search");
    search.addEventListener("input", () => {
      term = search.value;
      const pos = search.selectionStart;
      draw();
      const again = el.querySelector("#comments-search");
      again.focus();
      again.setSelectionRange(pos, pos);
    });
  }
  draw();
}
