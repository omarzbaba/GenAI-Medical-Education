import {
  collection, query, orderBy, limit, getDocs, getCountFromServer
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { escapeHtml, promptLabel, topN } from "./admin-util.js";

const DAY = 24 * 60 * 60 * 1000;
const WINDOWS = [["Last 24 hours", DAY], ["Last 7 days", 7 * DAY], ["Last 30 days", 30 * DAY], ["All time", Infinity]];
const MAX_EVENTS = 10000;
const SITE_BASE = "/GenAI-Medical-Education";

function emptyBucket() {
  return { views: 0, copies: 0, searches: 0, saves: 0, votes: 0, comments: 0, sessions: new Set(), users: new Set() };
}

// "/GenAI-Medical-Education/library.html#/library/pillar-1/prompts/x.md" -> "library/pillar-1/prompts/x"
function humanizePage(path) {
  let p = String(path || "").replace(new RegExp("^" + SITE_BASE), "");
  if (p === "" || p === "/" || p === "/index.html") return "home";
  const m = p.match(/^\/library\.html#\/?(.*)$/);
  if (m) return (m[1] || "library home").replace(/\.md$/, "");
  return p.replace(/^\//, "").replace(/\.html$/, "");
}

// Events logged by the old site have paths that no longer exist here; show them unlinked.
function pageHref(path) {
  const p = String(path || "");
  return p.startsWith(SITE_BASE) ? p : "";
}

function promptHref(promptPath) {
  return SITE_BASE + "/library.html#/" + promptPath;
}

function cardWrap(title, body) {
  return `<div class="admin-card"><h4>${escapeHtml(title)}</h4>${body}</div>`;
}

function listCard(title, items, labelFn, hrefFn) {
  if (!items.length) return cardWrap(title, '<p class="admin-sub">No data yet.</p>');
  const max = items[0][1];
  const rows = items.map(([key, n]) => {
    const label = escapeHtml(labelFn ? labelFn(key) : key);
    const href = hrefFn ? hrefFn(key) : "";
    const text = href ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener">${label}</a>` : label;
    return `<div class="admin-bar-row">
      <div class="admin-list-row"><span title="${escapeHtml(key)}">${text}</span><strong>${n}</strong></div>
      <div class="admin-bar"><div style="width:${Math.round((n / max) * 100)}%"></div></div>
    </div>`;
  }).join("");
  return cardWrap(title, rows);
}

function summaryCard(b, label) {
  return cardWrap(label, `
    <div class="admin-big">${b.views}<span> views</span></div>
    <div class="admin-sub">${b.sessions.size} sessions · ${b.users.size} signed-in users</div>
    <div class="admin-sub">${b.copies} copies · ${b.searches} searches · ${b.saves} saves · ${b.votes} votes · ${b.comments} comments</div>`);
}

export async function renderAnalytics(db) {
  const el = document.getElementById("panel-analytics");
  el.innerHTML = '<p class="note">Loading…</p>';
  const col = collection(db, "page_events");
  const [snap, total] = await Promise.all([
    getDocs(query(col, orderBy("timestamp", "desc"), limit(MAX_EVENTS))),
    getCountFromServer(col).then((r) => r.data().count).catch(() => null)
  ]);
  if (snap.empty) {
    el.innerHTML = '<p class="note">No events yet. Page views, copies, searches, saves, votes and comments appear here as visitors use the site.</p>';
    return;
  }

  const now = Date.now();
  const buckets = WINDOWS.map(([label, ms]) => ({ label, ms, ...emptyBucket() }));
  const viewsByPage = {}, viewsByPrompt = {}, copiesByPrompt = {}, savesByPrompt = {}, queries = {};
  const sessionEvents = {}, sessionFirstSeen = {};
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
    if (e.session_id) {
      sessionEvents[e.session_id] = (sessionEvents[e.session_id] || 0) + 1;
      if (!sessionFirstSeen[e.session_id] || t < sessionFirstSeen[e.session_id]) sessionFirstSeen[e.session_id] = t;
    }
    if (e.type === "view") {
      if (e.path) viewsByPage[e.path] = (viewsByPage[e.path] || 0) + 1;
      if (e.prompt_path) viewsByPrompt[e.prompt_path] = (viewsByPrompt[e.prompt_path] || 0) + 1;
    }
    if (e.type === "copy" && e.prompt_path) copiesByPrompt[e.prompt_path] = (copiesByPrompt[e.prompt_path] || 0) + 1;
    if (e.type === "favorite" && e.prompt_path) savesByPrompt[e.prompt_path] = (savesByPrompt[e.prompt_path] || 0) + 1;
    if (e.type === "search" && e.query) {
      const q = e.query.toLowerCase().trim();
      if (q) queries[q] = (queries[q] || 0) + 1;
    }
  });

  // Sessions first seen in the last 30 days are "new"; older sessions seen again are "returning".
  const cutoff = now - 30 * DAY;
  let newSessions = 0, returning = 0;
  Object.keys(sessionFirstSeen).forEach((sid) => {
    if (sessionFirstSeen[sid] >= cutoff) newSessions++;
    else if (sessionEvents[sid] > 1) returning++;
  });

  const truncated = total != null && total > snap.size;
  const sessionBody = `
    <div class="admin-split">
      <div><div class="admin-big">${newSessions}</div><div class="admin-sub">New sessions</div></div>
      <div><div class="admin-big">${returning}</div><div class="admin-sub">Returning</div></div>
    </div>
    <div class="admin-list-row"><span>Signed-in events</span><strong>${signedIn}</strong></div>
    <div class="admin-list-row"><span>Anonymous events</span><strong>${anon}</strong></div>
    <div class="admin-list-row"><span>Total events in database</span><strong>${(total != null ? total : snap.size).toLocaleString()}</strong></div>
    <p class="admin-sub">A session is a browser with a stable random ID. "Returning" means a session first seen over 30 days ago that was active again.</p>`;

  el.innerHTML = `
    <div class="admin-cards">${buckets.map((b) => summaryCard(b, b.label)).join("")}</div>
    <div class="admin-cards">
      ${listCard("Top pages by views", topN(viewsByPage, 15), humanizePage, pageHref)}
      ${listCard("Most-viewed prompts", topN(viewsByPrompt, 15), promptLabel, promptHref)}
      ${listCard("Most-copied prompts", topN(copiesByPrompt, 15), promptLabel, promptHref)}
      ${listCard("Most-saved prompts", topN(savesByPrompt, 15), promptLabel, promptHref)}
      ${listCard("Top search queries", topN(queries, 15))}
      ${cardWrap("Session activity", sessionBody)}
    </div>
    ${truncated ? `<p class="admin-sub">Showing the most recent ${snap.size.toLocaleString()} of ${total.toLocaleString()} events; all-time figures cover that set.</p>` : ""}`;
}
