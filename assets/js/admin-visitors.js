import { collection, query, orderBy, getDocs } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { escapeHtml, fmtTs, csvCell, downloadFile } from "./admin-util.js";

export async function renderVisitors(db) {
  const el = document.getElementById("panel-visitors");
  el.innerHTML = '<p class="note">Loading…</p>';
  const [logSnap, usersSnap] = await Promise.all([
    getDocs(query(collection(db, "access_log"), orderBy("timestamp", "desc"))),
    getDocs(collection(db, "users"))
  ]);
  const accountEmails = new Set();
  usersSnap.forEach((d) => accountEmails.add(String(d.data().email || "").toLowerCase()));

  const byEmail = new Map();
  logSnap.forEach((d) => {
    const v = d.data();
    const key = String(v.email || "").toLowerCase();
    if (!key) return;
    const prev = byEmail.get(key);
    if (!prev) byEmail.set(key, { ...v, visits: 1, last: v.timestamp });
    else prev.visits += 1;
  });
  const rows = [...byEmail.values()].map((r) => ({
    ...r, hasAccount: accountEmails.has(String(r.email).toLowerCase())
  }));
  const linked = rows.filter((r) => r.hasAccount).length;
  let term = "";

  function exportCsv() {
    const head = ["name", "email", "institution", "role", "visits", "last_seen", "has_account"];
    const lines = [head.join(",")].concat(rows.map((r) => [
      r.name, r.email, r.institution, r.role, r.visits,
      r.last && r.last.toDate ? r.last.toDate().toISOString() : "", r.hasAccount ? "yes" : "no"
    ].map(csvCell).join(",")));
    downloadFile(lines.join("\n"), "visitors-" + new Date().toISOString().slice(0, 10) + ".csv", "text/csv");
  }

  function draw() {
    const t = term.toLowerCase();
    const list = rows.filter((r) => !t || [r.name, r.email, r.institution, r.role].some((v) => String(v || "").toLowerCase().includes(t)));
    el.innerHTML = `
      <div class="admin-stats">
        <div class="admin-stat"><span class="n">${rows.length}</span><span class="label">old-site registrants</span></div>
        <div class="admin-stat"><span class="n">${linked}</span><span class="label">have a new account</span></div>
        <div class="admin-stat"><span class="n">${rows.length - linked}</span><span class="label">not yet signed in</span></div>
      </div>
      <p class="note">Registrants from the original library's access form. Signing in here with the same email prefills their profile and links their old comments and submissions.</p>
      <div class="admin-toolbar">
        <input type="search" id="visitors-search" class="admin-search" placeholder="Search name, email, institution, role…" value="${escapeHtml(term)}">
        <button type="button" id="visitors-export" class="admin-btn">Export CSV</button>
      </div>
      <div id="visitors-list"></div>`;
    const host = el.querySelector("#visitors-list");
    list.forEach((r) => {
      const row = document.createElement("div");
      row.className = "admin-row";
      row.innerHTML = `
        <div class="meta">${fmtTs(r.last)} · ${escapeHtml(r.role)} · ${r.visits} visit${r.visits === 1 ? "" : "s"} · <strong>${r.hasAccount ? "account created" : "no account yet"}</strong></div>
        <strong>${escapeHtml(r.name)}</strong> &lt;${escapeHtml(r.email)}&gt;
        <div class="body">${escapeHtml(r.institution || "")}</div>`;
      host.appendChild(row);
    });
    el.querySelector("#visitors-export").addEventListener("click", exportCsv);
    const search = el.querySelector("#visitors-search");
    search.addEventListener("input", () => {
      term = search.value;
      const pos = search.selectionStart;
      draw();
      const again = el.querySelector("#visitors-search");
      again.focus();
      again.setSelectionRange(pos, pos);
    });
  }
  draw();
}
