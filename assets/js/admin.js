/*
 * admin.js — single-admin moderation + analytics dashboard.
 *
 * Gate: signed in via the same passwordless auth as everyone else, but only
 * rendered for the one uid Firestore rules treat as admin (isAdmin() in
 * firebase/firestore.rules). Reads are rejected by rules regardless; this
 * gate is UX, not the security boundary.
 */
import {
  onAuth, sendSignInLink, completeSignInIfLinkPresent, signOutUser, db_
} from "./auth.js";
import {
  collection, query, where, orderBy, limit, getDocs, doc, updateDoc, deleteDoc
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { escapeHtml, fmtTs, downloadFile } from "./admin-util.js";
import { renderComments } from "./admin-comments.js";
import { renderAnalytics } from "./admin-analytics.js";
import { renderVisitors } from "./admin-visitors.js";

const ADMIN_UID = "gXIEl0ajRzfXHgUye54WvemBf642";
const IDLE_MS = 30 * 60 * 1000;
const TABS = ["submissions", "comments", "feedback", "analytics", "visitors"];

const gate = document.getElementById("admin-gate");
const dash = document.getElementById("admin-dash");

function renderGate(user) {
  dash.hidden = true;
  gate.hidden = false;
  if (!user) {
    gate.innerHTML = `
      <h2>Admin sign-in</h2>
      <p class="note">Sign in with the admin account's email to view the dashboard.</p>
      <form id="admin-signin-form" class="account-inline-form" style="display:flex;gap:.5rem;justify-content:center;margin-top:1rem">
        <input type="email" id="admin-signin-email" required placeholder="admin email" style="padding:.5rem;border:1px solid var(--rule);border-radius:6px">
        <button type="submit" class="btn -primary">Send link</button>
      </form>
      <p class="note" id="admin-signin-status" style="margin-top:.75rem"></p>`;
    document.getElementById("admin-signin-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = document.getElementById("admin-signin-email").value.trim();
      const status = document.getElementById("admin-signin-status");
      try { await sendSignInLink(email); status.textContent = "Check your email for the sign-in link."; }
      catch (err) { status.textContent = "Couldn't send link — try again."; console.error(err); }
    });
  } else {
    gate.innerHTML = `<h2>Not authorized</h2><p class="note">Signed in as ${escapeHtml(user.email)}, which isn't the admin account.</p>
      <button type="button" class="admin-btn" id="gate-signout">Sign out</button>`;
    document.getElementById("gate-signout").addEventListener("click", () => signOutUser());
  }
}

// ---------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------

async function renderStats(db) {
  const el = document.getElementById("admin-stats");
  try {
    const [users, subs, pendingSubs, comments, pendingComments, feedback, newFeedback, visitors] = await Promise.all([
      getDocs(collection(db, "users")),
      getDocs(collection(db, "prompt_submissions")),
      getDocs(query(collection(db, "prompt_submissions"), where("status", "==", "pending"))),
      getDocs(collection(db, "comments")),
      getDocs(query(collection(db, "comments"), where("status", "==", "pending"))),
      getDocs(collection(db, "feedback")),
      getDocs(query(collection(db, "feedback"), where("status", "==", "new"))),
      getDocs(collection(db, "access_log"))
    ]);
    const emails = new Set();
    visitors.forEach((d) => emails.add(String(d.data().email || "").toLowerCase()));
    const stats = [
      ["New accounts", users.size],
      ["Old-site registrants", emails.size],
      ["Submissions", subs.size, pendingSubs.size + " pending"],
      ["Comments", comments.size, pendingComments.size + " pending"],
      ["Feedback", feedback.size, newFeedback.size + " new"]
    ];
    el.innerHTML = stats.map(([label, n, sub]) => `
      <div class="admin-stat">
        <span class="n">${n}</span>
        <span class="label">${label}</span>
        ${sub ? `<div class="note" style="margin-top:.25rem">${sub}</div>` : ""}
      </div>`).join("");
  } catch (err) {
    el.innerHTML = '<p class="note">Failed to load stats.</p>';
    console.error(err);
  }
}

// ---------------------------------------------------------------------------
// Submissions
// ---------------------------------------------------------------------------

function submissionToMarkdown(s) {
  const field = (label, v) => (v ? `**${label}:** ${v}\n\n` : "");
  return `# ${s.prompt_title}\n\n` +
    field("Pillar", s.prompt_pillar) + field("Audience", s.prompt_audience) +
    field("Difficulty", s.prompt_difficulty) + field("Time", s.prompt_time) +
    field("Best model", s.prompt_best_model) +
    `## What it does\n\n${s.prompt_intent}\n\n` +
    (s.prompt_when ? `## When to use it\n\n${s.prompt_when}\n\n` : "") +
    "## The prompt\n\n```\n" + s.prompt_text + "\n```\n\n" +
    (s.prompt_expected_output ? `## Expected output\n\n${s.prompt_expected_output}\n\n` : "") +
    (s.prompt_failure_modes ? `## Failure modes\n\n${s.prompt_failure_modes}\n\n` : "") +
    (s.prompt_verification ? `## Human verification\n\n${s.prompt_verification}\n\n` : "") +
    `---\nSubmitted by ${s.submitter_name}${s.submitter_affiliation ? ", " + s.submitter_affiliation : ""}\n`;
}

async function renderSubmissions(db, onChange) {
  const el = document.getElementById("panel-submissions");
  el.innerHTML = '<p class="note">Loading…</p>';
  const snap = await getDocs(query(collection(db, "prompt_submissions"), orderBy("timestamp", "desc"), limit(200)));
  if (snap.empty) { el.innerHTML = '<p class="note">No submissions yet.</p>'; return; }
  el.innerHTML = "";
  snap.forEach((d) => {
    const s = d.data();
    const row = document.createElement("div");
    row.className = "admin-row";
    row.innerHTML = `
      <div class="meta">${fmtTs(s.timestamp)} · ${escapeHtml(s.prompt_pillar)} · status: <strong>${escapeHtml(s.status)}</strong></div>
      <strong>${escapeHtml(s.prompt_title)}</strong> — ${escapeHtml(s.submitter_name)} &lt;${escapeHtml(s.submitter_email)}&gt;
      <div class="body">${escapeHtml(s.prompt_intent)}</div>
      <details class="admin-details"><summary>Full prompt</summary><pre>${escapeHtml(s.prompt_text)}</pre></details>
      <div class="actions">
        <button type="button" data-act="approved">Approve</button>
        <button type="button" data-act="needs_revision">Needs revision</button>
        <button type="button" data-act="rejected">Reject</button>
        <button type="button" data-act="export">Export .md</button>
      </div>`;
    row.querySelectorAll("[data-act]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (btn.dataset.act === "export") {
          const slug = String(s.prompt_title || "prompt").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
          downloadFile(submissionToMarkdown(s), slug + ".md", "text/markdown");
          return;
        }
        await updateDoc(doc(db, "prompt_submissions", d.id), { status: btn.dataset.act });
        renderSubmissions(db, onChange);
        onChange();
      });
    });
    el.appendChild(row);
  });
}

// ---------------------------------------------------------------------------
// Feedback
// ---------------------------------------------------------------------------

async function renderFeedback(db, onChange) {
  const el = document.getElementById("panel-feedback");
  el.innerHTML = '<p class="note">Loading…</p>';
  const snap = await getDocs(query(collection(db, "feedback"), orderBy("timestamp", "desc"), limit(200)));
  if (snap.empty) { el.innerHTML = '<p class="note">No feedback yet.</p>'; return; }
  el.innerHTML = "";
  snap.forEach((d) => {
    const f = d.data();
    const row = document.createElement("div");
    row.className = "admin-row";
    row.innerHTML = `
      <div class="meta">${fmtTs(f.timestamp)} · status: <strong>${escapeHtml(f.status)}</strong> · ${escapeHtml(f.page_url || "")}</div>
      <strong>${escapeHtml(f.submitter_name || f.submitter_email || "Anonymous")}</strong>
      <div class="body">${escapeHtml(f.message)}</div>
      <div class="actions">
        <button type="button" data-act="read">Mark read</button>
        <button type="button" data-act="delete">Delete</button>
      </div>`;
    row.querySelectorAll("[data-act]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (btn.dataset.act === "delete") await deleteDoc(doc(db, "feedback", d.id));
        else await updateDoc(doc(db, "feedback", d.id), { status: btn.dataset.act });
        renderFeedback(db, onChange);
        onChange();
      });
    });
    el.appendChild(row);
  });
}

// ---------------------------------------------------------------------------
// Tabs, idle sign-out, boot
// ---------------------------------------------------------------------------

function showTab(which) {
  TABS.forEach((t) => {
    document.getElementById("panel-" + t).hidden = t !== which;
    document.getElementById("tab-" + t).setAttribute("aria-selected", String(t === which));
  });
}

let idleTimer = null;
function armIdleTimer() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => signOutUser(), IDLE_MS);
}

let booted = false;
async function boot() {
  gate.hidden = true;
  dash.hidden = false;
  if (booted) return;
  booted = true;
  const db = db_();
  const refreshStats = () => renderStats(db);

  TABS.forEach((t) => document.getElementById("tab-" + t).addEventListener("click", () => showTab(t)));
  document.getElementById("admin-signout").addEventListener("click", () => signOutUser());
  ["click", "keydown", "mousemove"].forEach((evt) => window.addEventListener(evt, armIdleTimer, { passive: true }));
  armIdleTimer();

  showTab("comments");
  await Promise.all([
    renderStats(db),
    renderSubmissions(db, refreshStats),
    renderComments(db, refreshStats),
    renderFeedback(db, refreshStats),
    renderAnalytics(db),
    renderVisitors(db)
  ]);
}

completeSignInIfLinkPresent().catch((err) => console.error(err));
onAuth((user) => {
  if (user && user.uid === ADMIN_UID) boot();
  else { clearTimeout(idleTimer); booted = false; renderGate(user); }
});
