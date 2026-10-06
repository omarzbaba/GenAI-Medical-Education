import { collection, query, orderBy, limit, getDocs } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { escapeHtml, promptLabel, topN } from "./admin-util.js";

const DAY = 24 * 60 * 60 * 1000;
const WINDOWS = [["Last 24 hours", DAY], ["Last 7 days", 7 * DAY], ["Last 30 days", 30 * DAY], ["All loaded", Infinity]];
const MAX_EVENTS = 5000;

function emptyBucket() {
  return { views: 0, copies: 0, searches: 0, saves: 0, votes: 0, comments: 0, sessions: new Set(), users: new Set() };
}

function listCard(title, items, labelFn) {
  const body = items.length
    ? items.map(([k, n]) => `<div class="admin-list-row"><span>${escapeHtml(labelFn ? labelFn(k) : k)}</span><strong>${n}</strong></div>`).join("")
    : '<p class="note">Nothing yet.</p>';
  return `<div class="admin-card"><h4>${escapeHtml(title)}</h4>${body}</div>`;
}

export async function renderAnalytics(db) {
  const el = document.getElementById("panel-analytics");
  el.innerHTML = '<p class="note">Loading…</p>';
  const snap = await getDocs(query(collection(db, "page_events"), orderBy("timestamp", "desc"), limit(MAX_EVENTS)));
  if (snap.empty) {
    el.innerHTML = '<p class="note">No events yet. Page views, copies, searches, saves, votes and comments appear here as visitors use the site.</p>';
    return;
  }

  const now = Date.now();
  const buckets = WINDOWS.map(([label, ms]) => ({ label, ms, ...emptyBucket() }));
  const viewsByPrompt = {}, copiesByPrompt = {}, savesByPrompt = {}, queries = {}, pages = {};
  const sessionEvents = {};
  let signedIn = 0, anon = 0;

  snap.forEach((d) => {
    const e = d.data();
    const t = e.timestamp && e.timestamp.toMillis ? e.timestamp.toMillis() : 0;
    const age = now - t;
    buckets.forEach((b) => {
      if (age > b.ms) return;
      if (e.type === "view") b.views++;
      else if (e.type === "copy") b.copies++;
      else if (e.type === "search") b.searches++;
      else if (e.type === "favorite") b.saves++;
      else if (e.type === "vote") b.votes++;
      else if (e.type === "comment") b.comments++;
      if (e.session_id) b.sessions.add(e.session_id);
      if (e.uid) b.users.add(e.uid);
    });
    if (e.uid) signedIn++; else anon++;
    if (e.session_id) sessionEvents[e.session_id] = (sessionEvents[e.session_id] || 0) + 1;
    if (e.type === "view") {
      if (e.prompt_path) viewsByPrompt[e.prompt_path] = (viewsByPrompt[e.prompt_path] || 0) + 1;
      const page = String(e.path || "").replace(/^\/GenAI-Medical-Education/, "") || "/";
      pages[page] = (pages[page] || 0) + 1;
    }
    if (e.type === "copy" && e.prompt_path) copiesByPrompt[e.prompt_path] = (copiesByPrompt[e.prompt_path] || 0) + 1;
    if (e.type === "favorite" && e.prompt_path) savesByPrompt[e.prompt_path] = (savesByPrompt[e.prompt_path] || 0) + 1;
    if (e.type === "search" && e.query) queries[e.query] = (queries[e.query] || 0) + 1;
  });

  const sessions = Object.values(sessionEvents);
  const returning = sessions.filter((n) => n > 1).length;

  const cards = buckets.map((b) => `
    <div class="admin-card">
      <h4>${escapeHtml(b.label)}</h4>
      <div class="admin-big">${b.views}<span> views</span></div>
      <div class="admin-sub">${b.sessions.size} sessions · ${b.users.size} signed-in users</div>
      <div class="admin-sub">${b.copies} copies · ${b.searches} searches · ${b.saves} saves · ${b.votes} votes · ${b.comments} comments</div>
    </div>`).join("");

  el.innerHTML = `
    <div class="admin-cards">${cards}</div>
    <div class="admin-cards">
      ${listCard("Most-viewed prompts", topN(viewsByPrompt, 15), promptLabel)}
      ${listCard("Most-copied prompts", topN(copiesByPrompt, 15), promptLabel)}
      ${listCard("Most-saved prompts", topN(savesByPrompt, 15), promptLabel)}
      ${listCard("Top search queries", topN(queries, 15))}
      ${listCard("Top pages", topN(pages, 15))}
      <div class="admin-card"><h4>Audience</h4>
        <div class="admin-list-row"><span>Sessions in window</span><strong>${sessions.length}</strong></div>
        <div class="admin-list-row"><span>Returning (&gt;1 event)</span><strong>${returning}</strong></div>
        <div class="admin-list-row"><span>Signed-in events</span><strong>${signedIn}</strong></div>
        <div class="admin-list-row"><span>Anonymous events</span><strong>${anon}</strong></div>
      </div>
    </div>
    <p class="note">Based on the most recent ${snap.size} events (up to ${MAX_EVENTS}). Prompt-level attribution starts from the day tracking was fixed.</p>`;
}
