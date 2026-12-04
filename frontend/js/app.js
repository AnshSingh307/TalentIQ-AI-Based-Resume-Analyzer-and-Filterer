import { loadState, saveState, newId } from "./state.js";

const state = loadState();
const pageRoot = document.querySelector("#page-content");
const modalRoot = document.querySelector("#modal-root");
const toastRoot = document.querySelector("#toast");
const chartInstances = [];
const ui = {
  route: "overview",
  settingsSection: "general",
  overviewRange: 30,
  selectedResumeIds: new Set(),
  compareIds: [],
  filters: {
    jobs: { search: "", status: "All statuses", department: "All departments", sort: "Newest" },
    candidates: { search: "", status: "All statuses", job: "All jobs", sort: "Newest applied" },
    shortlist: { search: "", job: "All jobs", sort: "Highest match" },
    inbox: { search: "", status: "All statuses" },
    analytics: { range: "Last 90 days", job: "All jobs", department: "All departments" },
  },
};

const ROUTES = {
  overview: "Overview", jobs: "Jobs", candidates: "Candidates", inbox: "Resume Inbox",
  shortlist: "Shortlist", analytics: "Analytics", settings: "Settings",
};
const CANDIDATE_STATUSES = ["New", "In review", "Shortlisted", "Interview", "Hired", "Rejected"];
const JOB_STATUSES = ["Draft", "Active", "Paused", "Closed"];
const CHART_COLORS = ["#641B2B", "#9B5964", "#B69A70", "#47765A", "#657F91", "#CBBBAA"];

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function formatDate(value, format = state.settings.dateFormat) {
  if (!value) return "—";
  const date = new Date(`${value}T12:00:00`);
  if (Number.isNaN(date.valueOf())) return "—";
  if (format === "MMM D, YYYY") return new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric", timeZone: state.settings.timeZone || "UTC" }).format(date);
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: state.settings.timeZone || "UTC" }).format(date);
}

function relativeDate(daysAgo) {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  return date.toISOString().slice(0, 10);
}

function persist() {
  saveState(state);
  updateSidebarProfile();
}

function updateSidebarProfile() {
  document.body.classList.toggle("compact-view", state.settings.density === "Compact");
  document.querySelector("#workspace-name").textContent = state.settings.workspaceName || "My workspace";
  document.querySelector("#recruiter-name").textContent = state.settings.recruiterName || "Recruiter";
  document.querySelector("#recruiter-title").textContent = state.settings.jobTitle || "Talent Partner";
  document.querySelector("#nav-job-count").textContent = state.jobs.filter((job) => job.status === "Active").length;
  document.querySelector("#nav-shortlist-count").textContent = state.shortlistedIds.length;
}

function currentRoute() {
  const requested = location.hash.replace(/^#/, "").split("/")[0];
  return ROUTES[requested] ? requested : "overview";
}

function toast(message, tone = "info") {
  toastRoot.textContent = message;
  toastRoot.dataset.tone = tone;
  toastRoot.classList.add("visible");
  window.clearTimeout(toast.timer);
  toast.timer = window.setTimeout(() => toastRoot.classList.remove("visible"), 3000);
}

function jobById(id) { return state.jobs.find((job) => job.id === id); }
function candidateById(id) { return state.candidates.find((candidate) => candidate.id === id); }
function jobTitle(id) { return jobById(id)?.title || "Unassigned"; }
function applicantsForJob(id) { return jobById(id)?.applicants ?? state.candidates.filter((candidate) => candidate.jobId === id).length; }
function activeCandidatesForJob(id) { return state.candidates.filter((candidate) => candidate.jobId === id && !["Hired", "Rejected"].includes(candidate.status)).length; }

function statusBadge(status) {
  const safe = escapeHtml(status || "New");
  const className = String(status || "new").toLowerCase().replace(/[^a-z]+/g, "-");
  return `<span class="status-badge status-${className}">${safe}</span>`;
}

function emptyState(title, description, action = "") {
  return `<div class="empty-state"><span class="empty-mark" aria-hidden="true">—</span><strong>${escapeHtml(title)}</strong><p>${escapeHtml(description)}</p>${action}</div>`;
}

function statTile(label, value, note, route, icon, clickable = true) {
  const content = `<span class="stat-top">${escapeHtml(label)}<span class="stat-icon" aria-hidden="true">${icon}</span></span><span class="stat-value">${escapeHtml(value)}</span><span class="stat-foot">${escapeHtml(note)}</span>`;
  return clickable
    ? `<button class="stat-card" type="button" data-route="${route}" aria-label="${escapeHtml(`${label}: ${value}. Open ${ROUTES[route]}`)}">${content}</button>`
    : `<article class="stat-card">${content}</article>`;
}

function destroyCharts() {
  while (chartInstances.length) chartInstances.pop()?.destroy();
}

function drawChart(canvasId, type, data, options = {}) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || !window.Chart) return false;
  const chart = new Chart(canvas, {
    type,
    data,
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 220 },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: "#4A101D", titleColor: "#FFFDF9", bodyColor: "#F0E9DE",
          borderColor: "#9B5964", borderWidth: 1, padding: 9,
          titleFont: { family: '"Times New Roman", Times, serif' },
          bodyFont: { family: '"Times New Roman", Times, serif' },
        },
      },
      ...options,
    },
  });
  chartInstances.push(chart);
  return true;
}

function commonScales() {
  return {
    x: { grid: { color: "#E8DFD5" }, ticks: { color: "#625956", font: { family: '"Times New Roman", Times, serif', size: 12 } }, border: { display: false } },
    y: { beginAtZero: true, grid: { color: "#E8DFD5" }, ticks: { color: "#8C817B", precision: 0, font: { family: '"Times New Roman", Times, serif', size: 12 } }, border: { display: false } },
  };
}

function overviewActivityData(days = 30) {
  const counts = new Map();
  state.candidates.forEach((candidate) => {
    const age = Math.floor((Date.now() - new Date(`${candidate.appliedAt}T12:00:00`).getTime()) / 86400000);
    if (age >= 0 && age < days) counts.set(candidate.appliedAt, (counts.get(candidate.appliedAt) || 0) + 1);
  });
  return Array.from({ length: Math.min(days, 14) }, (_, index) => {
    const day = Math.max(0, Math.round((Math.min(days, 14) - 1 - index) * (days - 1) / Math.max(1, Math.min(days, 14) - 1)));
    const date = relativeDate(day);
    return { label: new Intl.DateTimeFormat("en", { day: "numeric", month: "short" }).format(new Date(`${date}T12:00:00`)), count: counts.get(date) || 0 };
  });
}

function renderOverview() {
  const activeJobs = state.jobs.filter((job) => job.status === "Active");
  const shortlisted = state.candidates.filter((candidate) => state.shortlistedIds.includes(candidate.id));
  const activityDays = ui.overviewRange;
  const visibleActivity = overviewActivityData(activityDays);
  const candidateCounts = state.candidates.reduce((map, candidate) => map.set(candidate.jobId, (map.get(candidate.jobId) || 0) + 1), new Map());
  const scoreBands = [
    { label: "Strong match", min: 85, max: 101, color: CHART_COLORS[0] },
    { label: "Potential match", min: 70, max: 85, color: CHART_COLORS[1] },
    { label: "Developing match", min: 0, max: 70, color: "#CBBBAA" },
  ].map((band) => ({ ...band, count: state.candidates.filter((candidate) => candidate.score >= band.min && candidate.score < band.max).length }));

  pageRoot.innerHTML = `
    <section class="welcome-row">
      <div><div class="eyebrow"><span></span> TALENTIQ WORKSPACE</div><h1>Hiring, at a glance.</h1><p class="welcome-subtitle">A considered view of jobs, candidates, and your hiring pipeline.</p></div>
      <button class="primary-button" type="button" data-route="inbox"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 13V3m0 0L6.5 6.5M10 3l3.5 3.5M3 12.5v3A1.5 1.5 0 0 0 4.5 17h11a1.5 1.5 0 0 0 1.5-1.5v-3"/></svg>Upload resumes</button>
    </section>
    <div class="status-banner"><span class="status-dot"></span><strong>Azure resume services</strong><span>Resume uploads use the configured private storage and document processing services.</span></div>
    <section class="stats-grid" aria-label="Recruitment overview statistics">
      ${statTile("Total candidates", state.candidates.length, "Open the candidate directory", "candidates", "♙")}
      ${statTile("Resumes uploaded", state.resumes.length, "Review the resume inbox", "inbox", "▤")}
      ${statTile("Active jobs", activeJobs.length, "Manage open job listings", "jobs", "▣")}
      ${statTile("Shortlisted", shortlisted.length, "Compare promising candidates", "shortlist", "☆")}
    </section>
    <section class="charts-grid" aria-label="Hiring analytics">
      <article class="panel activity-panel"><div class="panel-heading"><div><h2>Hiring activity</h2><p>Applications over the selected period</p></div><label class="visually-hidden" for="overview-range">Activity date range</label><select class="range-select" id="overview-range"><option value="7" ${activityDays === 7 ? "selected" : ""}>Last 7 days</option><option value="30" ${activityDays === 30 ? "selected" : ""}>Last 30 days</option><option value="90" ${activityDays === 90 ? "selected" : ""}>Last 90 days</option></select></div><div class="chart-wrap">${state.candidates.length ? `<canvas id="overview-activity" aria-label="Application activity chart" role="img"></canvas>` : emptyState("No hiring activity yet", "Add candidate records to see application activity.")}</div></article>
      <article class="panel score-panel"><div class="panel-heading"><div><h2>Candidate match scores</h2><p>Distribution across candidate records</p></div></div><div class="score-chart-wrap">${state.candidates.length ? `<canvas id="overview-scores" aria-label="Candidate match score distribution" role="img"></canvas><div class="score-center"><strong>${state.candidates.length}</strong><span>candidates</span>` : `<div class="score-empty">No candidate scores yet</div>`}</div><div class="score-legend">${state.candidates.length ? scoreBands.map((band) => `<span><i style="background:${band.color}"></i>${escapeHtml(band.label)} <b>${band.count}</b></span>`).join("") : ""}</div></article>
    </section>
    <section class="lower-grid">
      <article class="panel jobs-panel"><div class="panel-heading"><div><h2>Active job openings</h2><p>Open roles in your workspace</p></div><button class="text-button" type="button" data-route="jobs">View jobs <span aria-hidden="true">→</span></button></div>
        ${activeJobs.length ? `<div class="table-wrap"><table><thead><tr><th>ROLE</th><th>APPLICANTS</th><th>STATUS</th><th></th></tr></thead><tbody>${activeJobs.slice(0, 5).map((job) => `<tr><td><strong class="table-title">${escapeHtml(job.title)}</strong><small class="table-subtitle">${escapeHtml(job.department)} · ${escapeHtml(job.location)}</small></td><td>${applicantsForJob(job.id)}</td><td>${statusBadge(job.status)}</td><td><button class="icon-action" type="button" aria-label="View ${escapeHtml(job.title)}" data-action="view-job" data-id="${escapeHtml(job.id)}">↗</button></td></tr>`).join("")}</tbody></table></div>` : emptyState("No active roles yet", "Create a job to start receiving candidates.", `<button class="subtle-button" type="button" data-action="create-job">Create a job</button>`)}</article>
      <article class="panel pipeline-panel"><div class="panel-heading"><div><h2>Recruitment pipeline</h2><p>Candidate progress by stage</p></div></div>${state.candidates.length ? `<div class="pipeline-list">${["New", "In review", "Shortlisted", "Interview", "Hired"].map((stage) => { const count = state.candidates.filter((candidate) => candidate.status === stage).length; const width = Math.round(count / Math.max(1, state.candidates.length) * 100); return `<div class="pipeline-row"><span class="pipeline-stage">${escapeHtml(stage)}</span><div class="pipeline-track"><i style="width:${width}%"></i></div><b>${count}</b></div>`; }).join("")}</div>` : emptyState("Pipeline is empty", "Candidate stages will appear as records are added.")}</article>
    </section>
    <footer class="page-footer"><span>© 2026 TalentIQ <span class="footer-status"><i></i> Frontend prototype</span></span><span><a href="/docs" target="_blank" rel="noreferrer">API documentation</a><span class="footer-separator">·</span><a href="/api/health" target="_blank" rel="noreferrer">System health</a></span></footer>`;

  if (state.candidates.length) {
    drawChart("overview-activity", "line", { labels: visibleActivity.map((item) => item.label), datasets: [{ label: "Applications", data: visibleActivity.map((item) => item.count), borderColor: CHART_COLORS[0], backgroundColor: "rgba(100,27,43,.11)", fill: true, tension: .3, pointRadius: 2, pointBackgroundColor: CHART_COLORS[0], borderWidth: 2 }] }, { scales: commonScales() });
    drawChart("overview-scores", "doughnut", { labels: scoreBands.map((item) => item.label), datasets: [{ data: scoreBands.map((item) => item.count), backgroundColor: scoreBands.map((item) => item.color), borderColor: "#FFFDF9", borderWidth: 3 }] }, { cutout: "76%", plugins: { legend: { display: false } } });
    if (!window.Chart) pageRoot.querySelectorAll(".chart-wrap, .score-chart-wrap").forEach((container) => { const fallback = document.createElement("p"); fallback.className = "chart-fallback"; fallback.textContent = "Chart library could not load."; container.append(fallback); });
  }
}

function jobFilters() {
  const f = ui.filters.jobs;
  const departments = [...new Set(state.jobs.map((job) => job.department).filter(Boolean))].sort();
  const filtered = state.jobs.filter((job) => {
    const haystack = `${job.title} ${job.department} ${job.location} ${job.skills.join(" ")}`.toLowerCase();
    return (!f.search || haystack.includes(f.search.toLowerCase()))
      && (f.status === "All statuses" || job.status === f.status)
      && (f.department === "All departments" || job.department === f.department);
  });
  filtered.sort((a, b) => f.sort === "Title A–Z" ? a.title.localeCompare(b.title) : f.sort === "Applicants" ? applicantsForJob(b.id) - applicantsForJob(a.id) : b.datePosted.localeCompare(a.datePosted));
  return { filtered, departments };
}

function renderJobs() {
  const { filtered, departments } = jobFilters();
  const f = ui.filters.jobs;
  pageRoot.innerHTML = `<section class="page-heading"><div><div class="eyebrow"><span></span> WORKSPACE</div><h1>Jobs</h1><p>Manage open roles, hiring activity, and job details.</p></div><button class="primary-button" type="button" data-action="create-job">＋ Create new job</button></section>
    <div class="status-banner"><span class="status-dot"></span><strong>Workspace records</strong><span>Changes are saved in this browser until Azure is connected.</span></div>
    <section class="stats-grid three-stats">${statTile("Total jobs", state.jobs.length, "All job records", "jobs", "▣", false)}${statTile("Active jobs", state.jobs.filter((job) => job.status === "Active").length, "Currently open", "jobs", "◷", false)}${statTile("Closed jobs", state.jobs.filter((job) => job.status === "Closed").length, `${state.jobs.filter((job) => job.status === "Draft").length} drafts`, "jobs", "✓", false)}</section>
    <section class="panel listing-panel"><div class="listing-heading"><div><h2>Job listings</h2><p>${filtered.length} of ${state.jobs.length} roles</p></div><div class="filter-toolbar"><label class="search-field"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search jobs" aria-label="Search jobs" data-search="jobs" value="${escapeHtml(f.search)}"></label><select aria-label="Filter by status" data-filter="jobs.status">${["All statuses", ...JOB_STATUSES].map((option) => `<option ${f.status === option ? "selected" : ""}>${option}</option>`).join("")}</select><select aria-label="Filter by department" data-filter="jobs.department"><option>All departments</option>${departments.map((option) => `<option ${f.department === option ? "selected" : ""}>${escapeHtml(option)}</option>`).join("")}</select><select aria-label="Sort jobs" data-filter="jobs.sort"><option ${f.sort === "Newest" ? "selected" : ""}>Newest</option><option ${f.sort === "Title A–Z" ? "selected" : ""}>Title A–Z</option><option ${f.sort === "Applicants" ? "selected" : ""}>Applicants</option></select></div></div>
    ${filtered.length ? `<div class="table-wrap wide-table"><table><thead><tr><th>JOB TITLE</th><th>DEPARTMENT</th><th>LOCATION</th><th>TYPE</th><th>APPLICANTS</th><th>STATUS</th><th>DATE POSTED</th><th>ACTIONS</th></tr></thead><tbody>${filtered.map((job) => `<tr><td><strong class="table-title">${escapeHtml(job.title)}</strong><small class="table-subtitle">${job.openings} opening${job.openings === 1 ? "" : "s"}</small></td><td>${escapeHtml(job.department)}</td><td>${escapeHtml(job.location)}</td><td>${escapeHtml(job.employmentType)}</td><td>${applicantsForJob(job.id)}</td><td>${statusBadge(job.status)}</td><td>${formatDate(job.datePosted)}</td><td><div class="row-actions"><button type="button" data-action="view-job" data-id="${escapeHtml(job.id)}">View</button><button type="button" data-action="edit-job" data-id="${escapeHtml(job.id)}">Edit</button><button type="button" data-action="job-menu" data-id="${escapeHtml(job.id)}" aria-label="More actions for ${escapeHtml(job.title)}">•••</button></div></td></tr>`).join("")}</tbody></table></div>` : emptyState("No jobs match those filters", "Change your search or filters, or create a job.", `<button class="subtle-button" type="button" data-action="create-job">Create new job</button>`)}</section>`;
}

function candidateFilters(shortlist = false) {
  const f = ui.filters[shortlist ? "shortlist" : "candidates"];
  const shortlistSet = new Set(state.shortlistedIds);
  let rows = state.candidates.filter((candidate) => !shortlist || shortlistSet.has(candidate.id));
  rows = rows.filter((candidate) => {
    const haystack = `${candidate.name} ${candidate.email} ${candidate.phone} ${candidate.skills.join(" ")} ${jobTitle(candidate.jobId)}`.toLowerCase();
    return (!f.search || haystack.includes(f.search.toLowerCase()))
      && (shortlist || f.status === "All statuses" || candidate.status === f.status)
      && (f.job === "All jobs" || candidate.jobId === state.jobs.find((job) => job.title === f.job)?.id);
  });
  rows.sort((a, b) => f.sort === "Name A–Z" ? a.name.localeCompare(b.name) : f.sort === "Lowest match" ? a.score - b.score : shortlist ? b.score - a.score : b.appliedAt.localeCompare(a.appliedAt));
  return rows;
}

function candidateRow(candidate, shortlist = false) {
  return `<tr><td><div class="person-cell"><span class="person-avatar">${escapeHtml(candidate.name.split(" ").map((part) => part[0]).slice(0, 2).join(""))}</span><span><strong class="table-title">${escapeHtml(candidate.name)}</strong><small class="table-subtitle">${escapeHtml(candidate.email)}</small></span></div></td><td>${escapeHtml(jobTitle(candidate.jobId))}</td><td>${escapeHtml(candidate.experience)}</td><td><span class="score-pill">${candidate.score}<small>/100</small></span></td><td><select class="status-select" aria-label="Change ${escapeHtml(candidate.name)} application status" data-candidate-status="${escapeHtml(candidate.id)}">${CANDIDATE_STATUSES.map((status) => `<option ${candidate.status === status ? "selected" : ""}>${status}</option>`).join("")}</select></td><td>${formatDate(candidate.appliedAt)}</td><td><div class="row-actions"><button type="button" data-action="view-candidate" data-id="${escapeHtml(candidate.id)}">Profile</button><button type="button" data-action="edit-candidate" data-id="${escapeHtml(candidate.id)}">Edit</button><button type="button" data-action="toggle-shortlist" data-id="${escapeHtml(candidate.id)}">${shortlist ? "Remove" : state.shortlistedIds.includes(candidate.id) ? "★ Saved" : "☆ Shortlist"}</button><button type="button" data-action="delete-candidate" data-id="${escapeHtml(candidate.id)}">Delete</button></div></td></tr>`;
}

function renderCandidates() {
  const f = ui.filters.candidates;
  const rows = candidateFilters(false);
  const shortlisted = state.shortlistedIds.length;
  pageRoot.innerHTML = `<section class="page-heading"><div><div class="eyebrow"><span></span> WORKSPACE</div><h1>Candidates</h1><p>Review candidate profiles and keep application progress organized.</p></div><button class="primary-button" type="button" data-action="create-candidate">＋ Add candidate</button></section>
    <div class="status-banner"><span class="status-dot"></span><strong>Candidate records</strong><span>Match scores are user-entered values and are not validated assessments.</span></div>
    <section class="stats-grid four-stats">${statTile("Total candidates", state.candidates.length, "In your workspace", "candidates", "♙", false)}${statTile("In interview", state.candidates.filter((c) => c.status === "Interview").length, "Interview stage", "candidates", "◷", false)}${statTile("Shortlisted", shortlisted, "Saved candidates", "shortlist", "☆", false)}${statTile("Hired", state.candidates.filter((c) => c.status === "Hired").length, "Hired candidates", "candidates", "✓", false)}</section>
    <section class="panel listing-panel"><div class="listing-heading"><div><h2>Candidate directory</h2><p>${rows.length} of ${state.candidates.length} profiles</p></div><div class="filter-toolbar"><label class="search-field"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search name, skill, or job" aria-label="Search candidates" data-search="candidates" value="${escapeHtml(f.search)}"></label><select aria-label="Filter candidates by status" data-filter="candidates.status"><option>All statuses</option>${CANDIDATE_STATUSES.map((status) => `<option ${f.status === status ? "selected" : ""}>${status}</option>`).join("")}</select><select aria-label="Filter candidates by job" data-filter="candidates.job"><option>All jobs</option>${state.jobs.map((job) => `<option ${f.job === job.title ? "selected" : ""}>${escapeHtml(job.title)}</option>`).join("")}</select><select aria-label="Sort candidates" data-filter="candidates.sort"><option ${f.sort === "Newest applied" ? "selected" : ""}>Newest applied</option><option ${f.sort === "Name A–Z" ? "selected" : ""}>Name A–Z</option><option ${f.sort === "Lowest match" ? "selected" : ""}>Lowest match</option></select></div></div>
    ${rows.length ? `<div class="table-wrap wide-table"><table><thead><tr><th>CANDIDATE</th><th>APPLIED JOB</th><th>EXPERIENCE</th><th>MATCH</th><th>STATUS</th><th>APPLIED</th><th>ACTIONS</th></tr></thead><tbody>${rows.map((candidate) => candidateRow(candidate)).join("")}</tbody></table></div>` : emptyState("No candidates match those filters", "Try a different search or add a candidate.", `<button class="subtle-button" type="button" data-action="create-candidate">Add candidate</button>`)}</section>`;
}

function renderInbox() {
  pageRoot.innerHTML = `<section class="page-heading"><div><div class="eyebrow"><span></span> WORKSPACE</div><h1>Resume inbox</h1><p>Upload PDF, PNG, or JPG resumes directly to private Azure storage.</p></div><button class="primary-button" type="button" data-action="choose-resumes">＋ Choose files</button><input id="resume-zip-input" type="file" accept=".pdf,application/pdf,.png,image/png,.jpg,.jpeg,image/jpeg" multiple hidden aria-label="Choose PDF or image resumes"></section>
    <section class="panel upload-panel"><div class="upload-zone" data-resume-dropzone tabindex="0" role="button" aria-label="Choose or drop PDF or image resumes">
      <span class="upload-symbol" aria-hidden="true"><svg viewBox="0 0 20 20"><path d="M10 13V3m0 0L6.5 6.5M10 3l3.5 3.5M3 12.5v3A1.5 1.5 0 0 0 4.5 17h11a1.5 1.5 0 0 0 1.5-1.5v-3"/></svg></span>
      <h2>Drop resumes here</h2><p>Drag and drop PDF, PNG, or JPG files.</p><small>PDFs with multiple resumes are split into page-level records. Up to 10 MB per file.</small>
    </div><p id="resume-upload-status" class="upload-status" role="status" aria-live="polite"></p></section>
    <section class="panel listing-panel inbox-list"><div class="listing-heading"><div><h2>Resume records</h2><p id="resume-record-count">Loading…</p></div><button class="secondary-button" type="button" data-action="delete-selected-resumes" disabled>Delete selected</button></div><div id="resume-record-list"></div></section>`;
  loadResumeRecords();
}

async function loadResumeRecords() {
  const list = document.querySelector("#resume-record-list");
  const count = document.querySelector("#resume-record-count");
  if (!list || !count) return;
  try {
    const response = await fetch("/api/resumes");
    const records = await response.json();
    if (!response.ok) throw new Error(records.detail || "Resume records could not be loaded.");
    renderResumeRecords(records);
  } catch (error) {
    count.textContent = "Unavailable";
    list.innerHTML = `<p class="empty-copy">${escapeHtml(error.message || "Resume records could not be loaded.")}</p>`;
  }
}

function renderResumeRecords(records) {
  const list = document.querySelector("#resume-record-list");
  const count = document.querySelector("#resume-record-count");
  if (!list || !count) return;
  state.resumes = records;
  const currentIds = new Set(records.map((record) => String(record.id)));
  ui.selectedResumeIds = new Set([...ui.selectedResumeIds].filter((id) => currentIds.has(id)));
  count.textContent = `${records.length} record${records.length === 1 ? "" : "s"}`;
  list.innerHTML = records.length ? `<div class="table-wrap"><table><thead><tr><th><input type="checkbox" aria-label="Select all resumes" data-resume-select-all ${records.length && ui.selectedResumeIds.size === records.length ? "checked" : ""}></th><th>FILE</th><th>NAME</th><th>EMAIL</th><th>PHONE</th><th>SKILLS</th><th></th></tr></thead><tbody>${records.map((record) => `<tr><td><input type="checkbox" aria-label="Select ${escapeHtml(record.file_name)}" data-resume-select="${record.id}" ${ui.selectedResumeIds.has(String(record.id)) ? "checked" : ""}></td><td><a href="/api/resumes/${record.id}/image${record.page_number ? `#page=${record.page_number}` : ""}" target="_blank" rel="noreferrer">${escapeHtml(record.file_name)}${record.page_number ? ` (page ${record.page_number})` : ""}</a></td><td>${escapeHtml(record.full_name || "—")}</td><td>${escapeHtml(record.email || "—")}</td><td>${escapeHtml(record.phone || "—")}</td><td>${escapeHtml(record.skills || "—")}</td><td><button class="text-button" type="button" data-action="delete-resume" data-id="${record.id}">Delete</button></td></tr>`).join("")}</tbody></table></div>` : emptyState("No resume records", "Uploaded resumes will appear here after processing.");
  updateResumeBulkControls();
}

function removeResumeCandidate(id) {
  const candidateId = `resume-${id}`;
  state.candidates = state.candidates.filter((candidate) => candidate.id !== candidateId);
  state.shortlistedIds = state.shortlistedIds.filter((candidate) => candidate !== candidateId);
  persist();
}

async function deleteResumeRecord(id) {
  const response = await fetch(`/api/resumes/${encodeURIComponent(id)}`, { method: "DELETE" });
  const result = await response.json();
  if (!response.ok) throw new Error(result.detail || "Resume could not be deleted.");
  removeResumeCandidate(id);
  ui.selectedResumeIds.delete(String(id));
  state.resumes = state.resumes.filter((record) => String(record.id) !== String(id));
  return result;
}

async function deleteSelectedResumes() {
  const ids = [...ui.selectedResumeIds];
  if (!ids.length || !window.confirm(`Delete ${ids.length} selected resume record${ids.length === 1 ? "" : "s"}? This cannot be undone.`)) return;
  const button = document.querySelector('[data-action="delete-selected-resumes"]');
  if (button) { button.disabled = true; button.textContent = `Deleting ${ids.length} records…`; }
  try {
    const response = await fetch("/api/resumes/bulk-delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ resume_ids: ids.map(Number) }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.detail || "Selected resumes could not be deleted.");
    const deletedCandidates = new Set(result.deleted_ids.map((id) => `resume-${id}`));
    state.candidates = state.candidates.filter((candidate) => !deletedCandidates.has(candidate.id));
    state.shortlistedIds = state.shortlistedIds.filter((id) => !deletedCandidates.has(id));
    persist();
    ui.selectedResumeIds.clear();
    renderResumeRecords(state.resumes.filter((record) => !result.deleted_ids.includes(Number(record.id))));
    if (result.blob_cleanup_failures) {
      toast(`${result.deleted_count} records deleted, but ${result.blob_cleanup_failures} stored file(s) could not be cleaned up.`, "error");
    } else {
      toast(`${result.deleted_count} resume record${result.deleted_count === 1 ? "" : "s"} deleted.`, "success");
    }
  } catch (error) {
    if (button) { button.disabled = false; updateResumeBulkControls(); }
    toast(error.message || "Selected resumes could not be deleted.", "error");
  }
}

function updateResumeBulkControls() {
  const button = document.querySelector('[data-action="delete-selected-resumes"]');
  const selectAll = document.querySelector("[data-resume-select-all]");
  const selectedCount = ui.selectedResumeIds.size;
  if (button) {
    button.disabled = selectedCount === 0;
    button.textContent = selectedCount ? `Delete selected (${selectedCount})` : "Delete selected";
  }
  if (selectAll) {
    selectAll.checked = state.resumes.length > 0 && selectedCount === state.resumes.length;
    selectAll.indeterminate = selectedCount > 0 && selectedCount < state.resumes.length;
  }
}

function renderShortlist() {
  const f = ui.filters.shortlist;
  const rows = candidateFilters(true);
  const compared = ui.compareIds.map(candidateById).filter(Boolean);
  pageRoot.innerHTML = `<section class="page-heading"><div><div class="eyebrow"><span></span> WORKSPACE</div><h1>Shortlist</h1><p>Keep promising candidates together and compare profiles side by side.</p></div><button class="primary-button" type="button" data-action="compare-candidates" ${compared.length < 2 ? "disabled" : ""}>Compare ${compared.length ? `(${compared.length})` : "candidates"}</button></section>
    <div class="status-banner"><span class="status-dot"></span><strong>Shortlist</strong><span>Saved candidates appear here for comparison.</span></div>
    <section class="stats-grid three-stats">${statTile("Shortlisted", state.shortlistedIds.length, "Saved candidates", "shortlist", "☆", false)}${statTile("Average match", rows.length ? `${Math.round(rows.reduce((sum, candidate) => sum + candidate.score, 0) / rows.length)}%` : "—", rows.length ? "Based on entered scores" : "No match scores yet", "shortlist", "◌", false)}${statTile("Jobs represented", new Set(rows.map((candidate) => candidate.jobId)).size, "Across open roles", "shortlist", "▣", false)}</section>
    <section class="panel listing-panel"><div class="listing-heading"><div><h2>Shortlisted candidates</h2><p>Select up to three profiles to compare.</p></div><div class="filter-toolbar"><label class="search-field"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search shortlist" aria-label="Search shortlist" data-search="shortlist" value="${escapeHtml(f.search)}"></label><select aria-label="Filter shortlist by job" data-filter="shortlist.job"><option>All jobs</option>${state.jobs.map((job) => `<option ${f.job === job.title ? "selected" : ""}>${escapeHtml(job.title)}</option>`).join("")}</select><select aria-label="Sort shortlist" data-filter="shortlist.sort"><option ${f.sort === "Highest match" ? "selected" : ""}>Highest match</option><option ${f.sort === "Lowest match" ? "selected" : ""}>Lowest match</option><option ${f.sort === "Name A–Z" ? "selected" : ""}>Name A–Z</option></select></div></div>
    ${rows.length ? `<div class="table-wrap wide-table"><table><thead><tr><th>COMPARE</th><th>CANDIDATE</th><th>APPLIED JOB</th><th>EXPERIENCE</th><th>MATCH</th><th>STATUS</th><th>ACTIONS</th></tr></thead><tbody>${rows.map((candidate) => `<tr><td><input class="compare-check" type="checkbox" aria-label="Select ${escapeHtml(candidate.name)} for comparison" data-compare-id="${escapeHtml(candidate.id)}" ${ui.compareIds.includes(candidate.id) ? "checked" : ""} ${!ui.compareIds.includes(candidate.id) && ui.compareIds.length >= 3 ? "disabled" : ""}></td><td><div class="person-cell"><span class="person-avatar">${escapeHtml(candidate.name.split(" ").map((part) => part[0]).slice(0, 2).join(""))}</span><span><strong class="table-title">${escapeHtml(candidate.name)}</strong><small class="table-subtitle">${escapeHtml(candidate.email)}</small></span></div></td><td>${escapeHtml(jobTitle(candidate.jobId))}</td><td>${escapeHtml(candidate.experience)}</td><td><span class="score-pill">${candidate.score}<small>/100</small></span></td><td>${statusBadge(candidate.status)}</td><td><div class="row-actions"><button type="button" data-action="view-candidate" data-id="${escapeHtml(candidate.id)}">View</button><button type="button" data-action="toggle-shortlist" data-id="${escapeHtml(candidate.id)}">Remove</button></div></td></tr>`).join("")}</tbody></table></div>` : emptyState("Your shortlist is empty", "Add candidates from the directory to compare their profiles.", `<button class="subtle-button" type="button" data-route="candidates">Browse candidates</button>`)}
    ${compared.length >= 2 ? compareTable(compared) : ""}</section>`;
}

function compareTable(candidates) {
  const rows = [
    ["Applied job", (candidate) => jobTitle(candidate.jobId)],
    ["Match score", (candidate) => `${candidate.score}%`],
    ["Experience", (candidate) => candidate.experience],
    ["Skills", (candidate) => candidate.skills.join(", ")],
    ["Education", (candidate) => candidate.education || "Not provided"],
    ["Applied job", (candidate) => jobTitle(candidate.jobId)],
    ["Application status", (candidate) => candidate.status],
  ];
  return `<section class="comparison-block"><div class="listing-heading"><div><h2>Candidate comparison</h2><p>Compare recorded candidate details.</p></div><button class="text-button" type="button" data-action="clear-comparison">Clear selection</button></div><div class="table-wrap"><table class="comparison-table"><thead><tr><th>ATTRIBUTE</th>${candidates.map((candidate) => `<th>${escapeHtml(candidate.name)}</th>`).join("")}</tr></thead><tbody>${rows.map(([label, read]) => `<tr><th>${label}</th>${candidates.map((candidate) => `<td>${escapeHtml(read(candidate))}</td>`).join("")}</tr>`).join("")}</tbody></table></div></section>`;
}

function filteredAnalyticsCandidates() {
  const f = ui.filters.analytics;
  return state.candidates.filter((candidate) => {
    const date = new Date(`${candidate.appliedAt}T12:00:00`);
    const ageInDays = Math.floor((Date.now() - date.getTime()) / 86400000);
    const inRange = f.range === "This year" ? date.getFullYear() === new Date().getFullYear() : ageInDays >= 0 && ageInDays < (f.range === "Last 30 days" ? 30 : 90);
    return (f.job === "All jobs" || jobTitle(candidate.jobId) === f.job)
      && (f.department === "All departments" || jobById(candidate.jobId)?.department === f.department)
      && inRange;
  });
}

function renderAnalytics() {
  const f = ui.filters.analytics;
  const candidates = filteredAnalyticsCandidates();
  const total = candidates.length;
  const hired = candidates.filter((candidate) => candidate.status === "Hired").length;
  const avgScore = total ? Math.round(candidates.reduce((sum, candidate) => sum + candidate.score, 0) / total) : null;
  const sources = [...new Set(candidates.map((candidate) => candidate.source || "Other"))];
  const funnelStages = ["New", "In review", "Shortlisted", "Interview", "Hired"];
  const departments = [...new Set(state.jobs.map((job) => job.department))].sort();
  const dateCounts = Array.from({ length: 6 }, (_, index) => {
    if (f.range === "This year") {
      const month = new Date().getMonth() - 5 + index;
      const year = new Date().getFullYear();
      const monthDate = new Date(year, month, 1);
      const count = candidates.filter((candidate) => { const applied = new Date(`${candidate.appliedAt}T12:00:00`); return applied.getFullYear() === monthDate.getFullYear() && applied.getMonth() === monthDate.getMonth(); }).length;
      return { label: new Intl.DateTimeFormat("en", { month: "short" }).format(monthDate), count };
    }
    const span = f.range === "Last 30 days" ? 30 : 90;
    const bucketSize = span / 6;
    const startAge = span - (index + 1) * bucketSize;
    const endAge = span - index * bucketSize;
    const count = candidates.filter((candidate) => { const age = Math.floor((Date.now() - new Date(`${candidate.appliedAt}T12:00:00`).getTime()) / 86400000); return age >= startAge && age < endAge; }).length;
    return { label: `${Math.round(endAge)}–${Math.round(startAge)}d`, count };
  });
  pageRoot.innerHTML = `<section class="page-heading"><div><div class="eyebrow"><span></span> TOOLS</div><h1>Analytics</h1><p>Review hiring activity and outcomes.</p></div><button class="secondary-button" type="button" data-action="export-report">↓ Export report</button></section>
    <div class="status-banner"><span class="status-dot"></span><strong>Analytics status</strong><span>Charts will populate when candidate and job records are available.</span></div>
    <section class="panel analytics-filters"><div class="filter-toolbar"><label>Date range<select data-filter="analytics.range" aria-label="Analytics date range"><option ${f.range === "Last 30 days" ? "selected" : ""}>Last 30 days</option><option ${f.range === "Last 90 days" ? "selected" : ""}>Last 90 days</option><option ${f.range === "This year" ? "selected" : ""}>This year</option></select></label><label>Job<select data-filter="analytics.job" aria-label="Filter analytics by job"><option>All jobs</option>${state.jobs.map((job) => `<option ${f.job === job.title ? "selected" : ""}>${escapeHtml(job.title)}</option>`).join("")}</select></label><label>Department<select data-filter="analytics.department" aria-label="Filter analytics by department"><option>All departments</option>${departments.map((department) => `<option ${f.department === department ? "selected" : ""}>${escapeHtml(department)}</option>`).join("")}</select></label></div></section>
    <section class="stats-grid four-stats">${statTile("Total applications", total, `Range: ${f.range.toLowerCase()}`, "candidates", "▤", false)}${statTile("Hiring conversion", total ? `${Math.round(hired / total * 100)}%` : "—", total ? "Based on recorded outcomes" : "Requires candidate records", "candidates", "↗", false)}${statTile("Average match score", avgScore === null ? "—" : `${avgScore}%`, total ? "Based on entered scores" : "Requires candidate records", "candidates", "◌", false)}${statTile("Time to hire", "—", "Requires hiring dates", "analytics", "◷", false)}</section>
    <section class="analytics-grid"><article class="panel analytics-panel"><div class="panel-heading"><div><h2>Applications over time</h2><p>Applications in the selected period</p></div></div><div class="analytics-chart">${total ? `<canvas id="analytics-trend" aria-label="Applications over time" role="img"></canvas>` : emptyState("No application records", "Add candidate records to view activity.")}</div></article><article class="panel analytics-panel"><div class="panel-heading"><div><h2>Candidate sources</h2><p>Source mix for recorded candidates</p></div></div><div class="analytics-chart doughnut-chart">${total ? `<canvas id="analytics-sources" aria-label="Candidate sources" role="img"></canvas>` : emptyState("No candidate records", "Candidate sources will appear here.")}</div><div class="chart-legend">${sources.length ? sources.map((source, index) => `<span><i style="background:${CHART_COLORS[index % CHART_COLORS.length]}"></i>${escapeHtml(source)}</span>`).join("") : ""}</div></article>
      <article class="panel analytics-panel"><div class="panel-heading"><div><h2>Hiring funnel</h2><p>Candidate count by current stage</p></div></div><div class="analytics-chart">${total ? `<canvas id="analytics-funnel" aria-label="Hiring funnel" role="img"></canvas>` : emptyState("No candidate records", "Hiring stages will appear here.")}</div></article><article class="panel analytics-panel"><div class="panel-heading"><div><h2>Match score distribution</h2><p>Distribution of entered match scores</p></div></div><div class="analytics-chart">${total ? `<canvas id="analytics-match" aria-label="Match score distribution" role="img"></canvas>` : emptyState("No match scores", "Scores will appear when candidate records are added.")}</div></article></section>
    <section class="panel listing-panel"><div class="listing-heading"><div><h2>Job performance</h2><p>Applicant volume by role</p></div></div><div class="table-wrap"><table><thead><tr><th>ROLE</th><th>DEPARTMENT</th><th>APPLICANTS</th><th>ACTIVE CANDIDATES</th><th>STATUS</th></tr></thead><tbody>${state.jobs.filter((job) => f.job === "All jobs" || job.title === f.job).filter((job) => f.department === "All departments" || job.department === f.department).map((job) => `<tr><td>${escapeHtml(job.title)}</td><td>${escapeHtml(job.department)}</td><td>${applicantsForJob(job.id)}</td><td>${activeCandidatesForJob(job.id)}</td><td>${statusBadge(job.status)}</td></tr>`).join("") || `<tr><td colspan="5">No job records match these filters.</td></tr>`}</tbody></table></div></section>`;
  if (!window.Chart) {
    pageRoot.querySelectorAll(".analytics-chart canvas").forEach((canvas) => { canvas.outerHTML = `<p class="chart-fallback">Chart library could not load.</p>`; });
    return;
  }
  if (!total) return;
  drawChart("analytics-trend", "line", { labels: dateCounts.map((item) => item.label), datasets: [{ label: "Applications", data: dateCounts.map((item) => item.count), borderColor: CHART_COLORS[0], backgroundColor: "rgba(100,27,43,.1)", fill: true, tension: .32, pointRadius: 3 }] }, { scales: commonScales() });
  drawChart("analytics-sources", "doughnut", { labels: sources, datasets: [{ data: sources.map((source) => candidates.filter((candidate) => (candidate.source || "Other") === source).length), backgroundColor: CHART_COLORS, borderColor: "#FFFDF9", borderWidth: 3 }] }, { cutout: "65%" });
  drawChart("analytics-funnel", "bar", { labels: funnelStages, datasets: [{ label: "Candidates", data: funnelStages.map((stage) => candidates.filter((candidate) => candidate.status === stage).length), backgroundColor: CHART_COLORS.slice(0, funnelStages.length), borderRadius: 4, maxBarThickness: 38 }] }, { scales: commonScales() });
  drawChart("analytics-match", "bar", { labels: ["Below 70", "70–84", "85–100"], datasets: [{ label: "Candidates", data: [candidates.filter((candidate) => candidate.score < 70).length, candidates.filter((candidate) => candidate.score >= 70 && candidate.score < 85).length, candidates.filter((candidate) => candidate.score >= 85).length], backgroundColor: ["#CBBBAA", CHART_COLORS[1], CHART_COLORS[0]], borderRadius: 4, maxBarThickness: 46 }] }, { scales: commonScales() });
}

const SETTINGS_TABS = [["general", "General"], ["profile", "Profile"], ["appearance", "Appearance"], ["notifications", "Notifications"], ["workspace", "Workspace"], ["about", "About"]];

function renderSettings() {
  const s = state.settings;
  const tabContent = {
    general: `<div class="form-grid"><label>Workspace name<input name="workspaceName" required maxlength="60" value="${escapeHtml(s.workspaceName)}"></label><label>Company name<input name="companyName" maxlength="80" value="${escapeHtml(s.companyName)}"></label><label>Company website<input type="url" name="website" value="${escapeHtml(s.website)}"></label><label>Time zone<select name="timeZone">${["Asia/Kolkata", "UTC", "America/New_York", "Europe/London", "Asia/Singapore"].map((zone) => `<option ${s.timeZone === zone ? "selected" : ""}>${zone}</option>`).join("")}</select></label><label>Date format<select name="dateFormat"><option ${s.dateFormat === "DD MMM YYYY" ? "selected" : ""}>DD MMM YYYY</option><option ${s.dateFormat === "MMM D, YYYY" ? "selected" : ""}>MMM D, YYYY</option></select></label></div>`,
    profile: `<div class="profile-placeholder"><span class="profile-avatar">${escapeHtml((s.recruiterName || "WA").split(" ").map((part) => part[0]).slice(0, 2).join(""))}</span><span>Profile image upload will be available when account services are connected.</span></div><div class="form-grid"><label>Recruiter name<input name="recruiterName" required value="${escapeHtml(s.recruiterName)}"></label><label>Email<input type="email" name="email" required value="${escapeHtml(s.email)}"></label><label>Job title<input name="jobTitle" value="${escapeHtml(s.jobTitle)}"></label></div>`,
    appearance: `<div class="settings-note"><strong>TalentIQ editorial light theme</strong><p>The warm beige and oxblood palette with Times New Roman is the current prototype theme.</p></div><label>Display density<select name="density"><option ${s.density === "Comfortable" ? "selected" : ""}>Comfortable</option><option ${s.density === "Compact" ? "selected" : ""}>Compact</option></select></label><p class="form-help">Your density choice is saved in this browser. Theme switching is not part of this prototype.</p>`,
    notifications: `<div class="preference-list"><label class="switch-row"><span><strong>Email notifications</strong><small>Preferences are saved here; emails are not sent.</small></span><input type="checkbox" name="notifyEmail" ${s.notifyEmail ? "checked" : ""}></label><label class="switch-row"><span><strong>Application alerts</strong><small>Choose whether to receive application alerts.</small></span><input type="checkbox" name="notifyApplications" ${s.notifyApplications ? "checked" : ""}></label><label class="switch-row"><span><strong>Recruitment updates</strong><small>Choose whether to receive recruitment updates.</small></span><input type="checkbox" name="notifyUpdates" ${s.notifyUpdates ? "checked" : ""}></label></div>`,
    workspace: `<div class="settings-note"><strong>Workspace details</strong><p>Workspace members and shared access will appear when account services are connected.</p></div><div class="team-row"><span class="person-avatar">WA</span><span><strong>${escapeHtml(s.recruiterName)}</strong><small>${escapeHtml(s.email || "Add an email address")} · Workspace owner</small></span><span class="status-badge status-active">You</span></div><button type="button" class="secondary-button" data-action="workspace-info">Workspace preferences</button>`,
    about: `<div class="about-card"><span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span><div><h3>TalentIQ</h3><p>Recruitment workspace</p></div></div><dl class="detail-list"><div><dt>Version</dt><dd>0.1.0</dd></div><div><dt>Data</dt><dd>Local workspace records</dd></div><div><dt>Cloud services</dt><dd>Not connected</dd></div></dl>`,
  };
  const isFormTab = ["general", "profile", "appearance", "notifications"].includes(ui.settingsSection);
  pageRoot.innerHTML = `<section class="page-heading"><div><div class="eyebrow"><span></span> TOOLS</div><h1>Settings</h1><p>Manage your workspace and display preferences.</p></div></section><div class="status-banner"><span class="status-dot"></span><strong>Local settings</strong><span>Settings are saved in this browser until connected to an account.</span></div><section class="settings-layout"><nav class="settings-tabs" aria-label="Settings sections">${SETTINGS_TABS.map(([id, label]) => `<button type="button" class="settings-tab ${ui.settingsSection === id ? "active" : ""}" data-settings-tab="${id}" aria-current="${ui.settingsSection === id ? "page" : "false"}">${label}</button>`).join("")}</nav><section class="panel settings-panel"><div class="panel-heading"><div><h2>${SETTINGS_TABS.find(([id]) => id === ui.settingsSection)?.[1] || "General"} settings</h2><p>Edits are saved locally in this browser.</p></div></div>${isFormTab ? `<form id="settings-form" class="settings-form">${tabContent[ui.settingsSection]}<div class="form-actions"><button class="primary-button" type="submit">Save changes</button></div></form>` : `<div class="settings-content">${tabContent[ui.settingsSection]}</div>`}</section></section>`;
}

function render() {
  destroyCharts();
  ui.route = currentRoute();
  document.querySelector("#page-title").textContent = ROUTES[ui.route];
  document.title = `${ROUTES[ui.route]} · TalentIQ`;
  document.querySelectorAll("[data-nav]").forEach((link) => {
    const active = link.dataset.nav === ui.route;
    link.classList.toggle("active", active);
    if (active) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
  });
  document.querySelector("#sidebar").classList.remove("open");
  document.querySelector("#menu-toggle").setAttribute("aria-expanded", "false");
  document.querySelector("#menu-toggle").setAttribute("aria-label", "Open navigation");
  updateSidebarProfile();
  if (ui.route === "overview") renderOverview();
  if (ui.route === "jobs") renderJobs();
  if (ui.route === "candidates") renderCandidates();
  if (ui.route === "inbox") renderInbox();
  if (ui.route === "shortlist") renderShortlist();
  if (ui.route === "analytics") renderAnalytics();
  if (ui.route === "settings") renderSettings();
}

function openModal(content, className = "") {
  modalRoot.innerHTML = `<div class="modal-backdrop" data-modal-backdrop><section class="modal-card ${className}" role="dialog" aria-modal="true" aria-labelledby="modal-title"><button type="button" class="modal-close" aria-label="Close dialog" data-action="close-modal">×</button>${content}</section></div>`;
  document.body.classList.add("modal-open");
  (modalRoot.querySelector("#modal-form input, #modal-form select, #modal-form textarea") || modalRoot.querySelector(".modal-close"))?.focus();
}

function closeModal() {
  modalRoot.replaceChildren();
  document.body.classList.remove("modal-open");
}

function field(label, name, value = "", type = "text", required = false, extra = "") {
  return `<label>${label}<input type="${type}" name="${name}" value="${escapeHtml(value)}" ${required ? "required" : ""} ${extra}></label>`;
}

function selectField(label, name, options, selected, required = false) {
  return `<label>${label}<select name="${name}" ${required ? "required" : ""}>${options.map((option) => `<option ${option === selected ? "selected" : ""}>${escapeHtml(option)}</option>`).join("")}</select></label>`;
}

function jobForm(job = null) {
  const editing = Boolean(job);
  const departments = [...new Set(["Engineering", "Product", "Design", "Marketing", "People", "Sales", "Customer Success", ...state.jobs.map((item) => item.department)])];
  const types = ["Full-time", "Part-time", "Contract", "Internship"];
  return `<h2 id="modal-title">${editing ? "Edit job" : "Create a job"}</h2><p class="modal-intro">${editing ? "Update this job listing." : "Add a role to your workspace."}</p><form id="modal-form" data-form="job" data-id="${escapeHtml(job?.id || "")}"><div class="form-grid">${field("Job title", "title", job?.title || "", "text", true)}<label>Department<select name="department" required>${departments.map((department) => `<option ${department === job?.department ? "selected" : ""}>${escapeHtml(department)}</option>`).join("")}</select></label>${field("Location", "location", job?.location || "", "text", true)}${selectField("Employment type", "employmentType", types, job?.employmentType || "Full-time", true)}${field("Experience required", "experience", job?.experience || "", "text", true)}${field("Salary range", "salary", job?.salary || "", "text")}${field("Number of openings", "openings", job?.openings ?? 1, "number", true, "min=1 max=999")}${selectField("Job status", "status", JOB_STATUSES, job?.status || "Draft", true)}<label class="span-two">Required skills <small class="field-hint">Separate skills with commas.</small><input name="skills" value="${escapeHtml((job?.skills || []).join(", "))}"></label><label class="span-two">Job description<textarea name="description" rows="4" required>${escapeHtml(job?.description || "")}</textarea></label></div><div class="form-actions"><button type="button" class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" type="submit">${editing ? "Save job" : "Create job"}</button></div></form>`;
}

function candidateForm(candidate = null) {
  const editing = Boolean(candidate);
  const jobs = state.jobs.map((job) => job.title);
  return `<h2 id="modal-title">${editing ? "Edit candidate" : "Add candidate"}</h2><p class="modal-intro">Enter the candidate's details.</p><form id="modal-form" data-form="candidate" data-id="${escapeHtml(candidate?.id || "")}"><div class="form-grid">${field("Full name", "name", candidate?.name || "", "text", true)}${field("Email", "email", candidate?.email || "", "email", true)}${field("Phone", "phone", candidate?.phone || "", "tel")}${selectField("Applied job", "jobTitle", ["Unassigned", ...jobs], jobTitle(candidate?.jobId), true)}${field("Experience", "experience", candidate?.experience || "", "text", true)}${field("Match score", "score", candidate?.score ?? "", "number", true, "min=0 max=100")}${selectField("Application status", "status", CANDIDATE_STATUSES, candidate?.status || "New", true)}${field("Date applied", "appliedAt", candidate?.appliedAt || new Date().toISOString().slice(0, 10), "date", true)}${field("Source", "source", candidate?.source || "")}${field("Skills", "skills", (candidate?.skills || []).join(", "))}<label class="span-two">Education<input name="education" value="${escapeHtml(candidate?.education || "")}"></label><label class="span-two">Professional summary<textarea name="summary" rows="3">${escapeHtml(candidate?.summary || "")}</textarea></label><label class="span-two">Work experience<textarea name="work" rows="3">${escapeHtml(candidate?.work || "")}</textarea></label></div><div class="form-actions"><button type="button" class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" type="submit">${editing ? "Save candidate" : "Add candidate"}</button></div></form>`;
}

function showJob(job) {
  if (!job) return;
  const candidates = state.candidates.filter((candidate) => candidate.jobId === job.id);
  openModal(`<div class="eyebrow"><span></span> JOB DETAILS</div><h2 id="modal-title">${escapeHtml(job.title)}</h2><p class="modal-intro">${escapeHtml(job.department)} · ${escapeHtml(job.location)} · ${escapeHtml(job.employmentType)}</p><div class="detail-pills">${statusBadge(job.status)}<span>${job.openings} opening${job.openings === 1 ? "" : "s"}</span><span>${candidates.length} candidates</span></div><p>${escapeHtml(job.description || "No description provided.")}</p><dl class="detail-list"><div><dt>Experience</dt><dd>${escapeHtml(job.experience)}</dd></div><div><dt>Salary range</dt><dd>${escapeHtml(job.salary || "Not specified")}</dd></div><div><dt>Required skills</dt><dd>${escapeHtml(job.skills.join(", ") || "Not specified")}</dd></div><div><dt>Date posted</dt><dd>${formatDate(job.datePosted)}</dd></div></dl><div class="form-actions"><button class="secondary-button" type="button" data-action="duplicate-job" data-id="${escapeHtml(job.id)}">Duplicate</button><button class="primary-button" type="button" data-action="edit-job" data-id="${escapeHtml(job.id)}">Edit job</button></div>`);
}

function showCandidate(candidate) {
  if (!candidate) return;
  const resume = state.resumes.find((file) => file.id === candidate.resumeId);
  openModal(`<div class="profile-modal-heading"><span class="person-avatar large-avatar">${escapeHtml(candidate.name.split(" ").map((part) => part[0]).slice(0, 2).join(""))}</span><div><div class="eyebrow"><span></span> CANDIDATE PROFILE</div><h2 id="modal-title">${escapeHtml(candidate.name)}</h2><p class="modal-intro">${escapeHtml(jobTitle(candidate.jobId))} · Applied ${formatDate(candidate.appliedAt)}</p></div></div><div class="detail-pills">${statusBadge(candidate.status)}<span class="score-pill">${candidate.score}<small>/100</small></span></div><div class="profile-sections"><section><h3>Personal information</h3><p>${escapeHtml(candidate.email)}<br>${escapeHtml(candidate.phone || "No phone provided")}</p></section><section><h3>Professional summary</h3><p>${escapeHtml(candidate.summary || "No summary provided.")}</p></section><section><h3>Education</h3><p>${escapeHtml(candidate.education || "No education details provided.")}</p></section><section><h3>Work experience</h3><p>${escapeHtml(candidate.work || candidate.experience || "No work history provided.")}</p></section><section><h3>Skills</h3><div class="skill-list">${candidate.skills.map((skill) => `<span>${escapeHtml(skill)}</span>`).join("") || "No skills listed"}</div></section><section><h3>Resume</h3><div class="resume-placeholder">${resume ? escapeHtml(resume.name) : "No resume is associated with this candidate."}</div></section><section><h3>Application history</h3><p>${formatDate(candidate.appliedAt)} · Applied to ${escapeHtml(jobTitle(candidate.jobId))}<br>Current status: ${escapeHtml(candidate.status)}</p></section></div><div class="form-actions"><button class="secondary-button" type="button" data-action="toggle-shortlist" data-id="${escapeHtml(candidate.id)}">${state.shortlistedIds.includes(candidate.id) ? "Remove from shortlist" : "Add to shortlist"}</button><button class="primary-button" type="button" data-action="edit-candidate" data-id="${escapeHtml(candidate.id)}">Edit candidate</button></div>` , "candidate-modal");
}

function setFilterFromElement(element) {
  const [group, key] = element.dataset.filter.split(".");
  if (ui.filters[group] && key in ui.filters[group]) ui.filters[group][key] = element.value;
  render();
}

function exportAnalytics() {
  const candidates = filteredAnalyticsCandidates();
  const lines = [["TalentIQ recruitment report"], ["Candidate", "Email", "Job", "Department", "Match score", "Status", "Applied", "Source"]];
  candidates.forEach((candidate) => lines.push([candidate.name, candidate.email, jobTitle(candidate.jobId), jobById(candidate.jobId)?.department || "", candidate.score, candidate.status, candidate.appliedAt, candidate.source || ""]));
  const csv = lines.map((line) => line.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(",")).join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  link.download = "talentiq-recruitment-report.csv";
  link.click();
  URL.revokeObjectURL(link.href);
  toast("Recruitment report exported as CSV.", "success");
}

function handleAction(action, id, target) {
  if (action === "close-modal") { closeModal(); return; }
  if (action === "choose-resumes") { document.querySelector("#resume-zip-input")?.click(); return; }
  if (action === "workspace-menu") {
    const menu = document.querySelector("#workspace-menu");
    menu.hidden = !menu.hidden;
    target.setAttribute("aria-expanded", String(!menu.hidden));
    return;
  }
  if (action === "open-profile-settings") { ui.settingsSection = "profile"; location.hash = "settings"; render(); return; }
  if (action === "workspace-info") { toast("Workspace management is a placeholder in this frontend prototype."); return; }
  if (action === "create-job") { openModal(jobForm()); return; }
  if (action === "delete-resume") {
    (async () => {
      try {
        const result = await deleteResumeRecord(id);
        renderResumeRecords(state.resumes);
        toast(result.blob_cleanup_failed ? "Resume deleted; its stored file could not be cleaned up." : "Resume deleted.", result.blob_cleanup_failed ? "error" : "success");
      } catch (error) {
        toast(error.message || "Resume could not be deleted.", "error");
      }
    })();
    return;
  }
  if (action === "delete-selected-resumes") { deleteSelectedResumes(); return; }
  if (action === "edit-job") { const job = jobById(id); closeModal(); openModal(jobForm(job)); return; }
  if (action === "view-job") { showJob(jobById(id)); return; }
  if (action === "job-menu") {
    const job = jobById(id);
    if (!job) return;
    openModal(`<h2 id="modal-title">${escapeHtml(job.title)}</h2><p class="modal-intro">More actions for this role.</p><div class="modal-action-list"><button class="secondary-button" type="button" data-action="view-job" data-id="${escapeHtml(job.id)}">View details</button><button class="secondary-button" type="button" data-action="duplicate-job" data-id="${escapeHtml(job.id)}">Duplicate as draft</button><button class="secondary-button" type="button" data-action="edit-job" data-id="${escapeHtml(job.id)}">Edit job</button><button class="danger-button" type="button" data-action="delete-job" data-id="${escapeHtml(job.id)}">Delete job</button></div>`);
    return;
  }
  if (action === "duplicate-job") {
    const original = jobById(id);
    if (!original) return;
    const copy = { ...original, id: newId("job"), title: `${original.title} (copy)`, status: "Draft", applicants: 0, datePosted: new Date().toISOString().slice(0, 10), skills: [...original.skills] };
    state.jobs.unshift(copy); persist(); closeModal(); render(); toast("Draft job duplicated.", "success"); return;
  }
  if (action === "delete-job") {
    const job = jobById(id);
    if (!job) return;
    if (!window.confirm(`Delete “${job.title}”? Candidates assigned to it will become unassigned.`)) return;
    state.jobs = state.jobs.filter((item) => item.id !== id);
    state.candidates.forEach((candidate) => { if (candidate.jobId === id) candidate.jobId = ""; });
    persist(); closeModal(); render(); toast("Job deleted.", "success"); return;
  }
  if (action === "create-candidate") { openModal(candidateForm()); return; }
  if (action === "edit-candidate") { const candidate = candidateById(id); closeModal(); openModal(candidateForm(candidate)); return; }
  if (action === "view-candidate") { showCandidate(candidateById(id)); return; }
  if (action === "delete-candidate") {
    const candidate = candidateById(id);
    if (!candidate) return;
    if (!window.confirm(`Delete ${candidate.name}?`)) return;
    if (candidate.jobId && jobById(candidate.jobId)) jobById(candidate.jobId).applicants = Math.max(0, applicantsForJob(candidate.jobId) - 1);
    state.candidates = state.candidates.filter((item) => item.id !== id);
    state.shortlistedIds = state.shortlistedIds.filter((item) => item !== id);
    ui.compareIds = ui.compareIds.filter((item) => item !== id);
    state.resumes.forEach((file) => { if (file.candidateId === id) file.candidateId = ""; });
    persist(); closeModal(); render(); toast("Candidate deleted.", "success"); return;
  }
  if (action === "toggle-shortlist") {
    const removing = state.shortlistedIds.includes(id);
    state.shortlistedIds = removing ? state.shortlistedIds.filter((item) => item !== id) : [...state.shortlistedIds, id];
    if (removing) ui.compareIds = ui.compareIds.filter((item) => item !== id);
    const candidate = candidateById(id);
    if (candidate) candidate.status = removing ? (candidate.status === "Shortlisted" ? "In review" : candidate.status) : "Shortlisted";
    persist(); closeModal(); render(); toast(state.shortlistedIds.includes(id) ? "Candidate added to shortlist." : "Candidate removed from shortlist.", "success"); return;
  }
  if (action === "compare-candidates") { render(); document.querySelector(".comparison-block")?.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
  if (action === "clear-comparison") { ui.compareIds = []; render(); return; }
  if (action === "export-report") { exportAnalytics(); return; }
}

document.addEventListener("click", (event) => {
  if (event.target.closest("[data-resume-dropzone]")) {
    document.querySelector("#resume-zip-input")?.click();
    return;
  }
  const routeButton = event.target.closest("[data-route]");
  if (routeButton) {
    location.hash = routeButton.dataset.route;
    document.querySelector("#workspace-menu").hidden = true;
    return;
  }
  const tab = event.target.closest("[data-settings-tab]");
  if (tab) { ui.settingsSection = tab.dataset.settingsTab; renderSettings(); return; }
  const actionTarget = event.target.closest("[data-action]");
  if (actionTarget) { handleAction(actionTarget.dataset.action, actionTarget.dataset.id, actionTarget); return; }
  if (event.target.matches("[data-modal-backdrop]")) closeModal();
  if (!event.target.closest(".workspace-switcher, .workspace-menu")) {
    const menu = document.querySelector("#workspace-menu");
    const button = document.querySelector("[data-action='workspace-menu']");
    if (!menu.hidden) { menu.hidden = true; button.setAttribute("aria-expanded", "false"); }
  }
});

document.addEventListener("input", (event) => {
  const input = event.target.closest("[data-search]");
  if (!input) return;
  const route = input.dataset.search;
  ui.filters[route].search = input.value;
  const cursor = input.selectionStart;
  render();
  const replacement = document.querySelector(`[data-search="${route}"]`);
  replacement?.focus();
  replacement?.setSelectionRange(cursor, cursor);
});

document.addEventListener("change", (event) => {
  if (event.target.matches("[data-resume-select-all]")) {
    ui.selectedResumeIds = event.target.checked ? new Set(state.resumes.map((record) => String(record.id))) : new Set();
    document.querySelectorAll("[data-resume-select]").forEach((checkbox) => { checkbox.checked = ui.selectedResumeIds.has(checkbox.dataset.resumeSelect); });
    updateResumeBulkControls();
    return;
  }
  const resumeCheckbox = event.target.closest("[data-resume-select]");
  if (resumeCheckbox) {
    if (resumeCheckbox.checked) ui.selectedResumeIds.add(resumeCheckbox.dataset.resumeSelect);
    else ui.selectedResumeIds.delete(resumeCheckbox.dataset.resumeSelect);
    updateResumeBulkControls();
    return;
  }
  if (event.target.id === "resume-zip-input") {
    handleResumeSelection(event.target.files);
    event.target.value = "";
    return;
  }
  if (event.target.id === "overview-range") { ui.overviewRange = Number(event.target.value); render(); return; }
  const filter = event.target.closest("[data-filter]");
  if (filter) { setFilterFromElement(filter); return; }
  const compare = event.target.closest("[data-compare-id]");
  if (compare) {
    if (compare.checked && ui.compareIds.length >= 3) { compare.checked = false; toast("Compare up to three candidates at a time.", "error"); return; }
    ui.compareIds = compare.checked ? [...ui.compareIds, compare.dataset.compareId] : ui.compareIds.filter((id) => id !== compare.dataset.compareId);
    renderShortlist(); return;
  }
  const statusSelect = event.target.closest("[data-candidate-status]");
  if (statusSelect) {
    const candidate = candidateById(statusSelect.dataset.candidateStatus);
    if (candidate) {
      candidate.status = statusSelect.value;
      if (candidate.status === "Shortlisted" && !state.shortlistedIds.includes(candidate.id)) state.shortlistedIds.push(candidate.id);
      if (candidate.status !== "Shortlisted") state.shortlistedIds = state.shortlistedIds.filter((id) => id !== candidate.id);
      persist(); render(); toast("Application status updated.", "success");
    }
    return;
  }
});

async function handleResumeSelection(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  const invalidFiles = files.filter((file) => !/\.(pdf|png|jpe?g)$/i.test(file.name));
  if (invalidFiles.length) {
    toast("Choose PDF, PNG, or JPG files.", "error");
    return;
  }
  if (files.length > 20) {
    toast("Upload no more than 20 files at a time.", "error");
    return;
  }
  const status = document.querySelector("#resume-upload-status");
  let importedCandidates = 0;
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    if (file.size > 10 * 1024 * 1024) {
      if (status) status.textContent = `${file.name} is over the 10 MB limit.`;
      toast(`${file.name} is over the 10 MB limit.`, "error");
      continue;
    }
    if (status) status.textContent = `Uploading ${index + 1} of ${files.length}: ${file.name}…`;
    const form = new FormData();
    form.append("file", file);
    try {
      const response = await fetch("/api/resumes", { method: "POST", body: form });
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail || "Upload failed.");
      const records = Array.isArray(result.records) ? result.records : [result];
      records.forEach((record) => {
        const candidateId = `resume-${record.id}`;
        if (state.candidates.some((candidate) => candidate.id === candidateId)) return;
        const emailName = record.email?.split("@")[0]?.replace(/[._-]+/g, " ").trim();
        const candidateName = record.full_name || emailName?.replace(/\b\w/g, (letter) => letter.toUpperCase()) || `Candidate (page ${record.page_number || 1})`;
        state.candidates.unshift({
          id: candidateId, resumeId: record.id, name: candidateName, email: record.email || "",
          phone: record.phone || "", jobId: "", experience: "Not specified", score: 0,
          status: "New", appliedAt: new Date().toISOString().slice(0, 10), source: "Resume upload",
          skills: (record.skills || "").split(",").map((skill) => skill.trim()).filter(Boolean),
          education: "", summary: "", work: "",
        });
        importedCandidates += 1;
      });
      persist();
      if (status) status.textContent = `Processed ${file.name}: ${records.length} resume record${records.length === 1 ? "" : "s"} added to Candidates.`;
    } catch (error) {
      if (status) status.textContent = `${file.name}: ${error.message || "Upload failed."}`;
      toast(`${file.name}: ${error.message || "Upload failed."}`, "error");
    }
  }
  if (importedCandidates) toast(`${importedCandidates} candidate${importedCandidates === 1 ? "" : "s"} added from uploaded resumes.`, "success");
  await loadResumeRecords();
}

document.addEventListener("dragover", (event) => {
  const zone = event.target.closest("[data-resume-dropzone]");
  if (!zone) return;
  event.preventDefault();
  zone.classList.add("dragging");
});

document.addEventListener("dragleave", (event) => {
  const zone = event.target.closest("[data-resume-dropzone]");
  if (zone && !zone.contains(event.relatedTarget)) zone.classList.remove("dragging");
});

document.addEventListener("drop", (event) => {
  const zone = event.target.closest("[data-resume-dropzone]");
  if (!zone) return;
  event.preventDefault();
  zone.classList.remove("dragging");
  handleResumeSelection(event.dataTransfer?.files);
});

document.addEventListener("keydown", (event) => {
  const zone = event.target.closest("[data-resume-dropzone]");
  if (zone && (event.key === "Enter" || event.key === " ")) {
    event.preventDefault();
    document.querySelector("#resume-zip-input")?.click();
  }
});

document.addEventListener("submit", (event) => {
  const form = event.target;
  if (form.id === "modal-form" && form.dataset.form === "job") {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form).entries());
    const job = form.dataset.id ? jobById(form.dataset.id) : null;
    const record = {
      ...(job || {}), id: job?.id || newId("job"), title: values.title.trim(), department: values.department,
      location: values.location.trim(), employmentType: values.employmentType, experience: values.experience.trim(),
      salary: values.salary.trim(), openings: Number(values.openings), status: values.status,
      skills: values.skills.split(",").map((skill) => skill.trim()).filter(Boolean), description: values.description.trim(),
      datePosted: job?.datePosted || new Date().toISOString().slice(0, 10),
    };
    if (job) Object.assign(job, record); else state.jobs.unshift(record);
    persist(); closeModal(); render(); toast(job ? "Job updated." : "Job created.", "success"); return;
  }
  if (form.id === "modal-form" && form.dataset.form === "candidate") {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form).entries());
    const candidate = form.dataset.id ? candidateById(form.dataset.id) : null;
    const wasShortlisted = candidate ? state.shortlistedIds.includes(candidate.id) : false;
    const record = {
      ...(candidate || {}), id: candidate?.id || newId("candidate"), name: values.name.trim(), email: values.email.trim(),
      phone: values.phone.trim(), jobId: state.jobs.find((job) => job.title === values.jobTitle)?.id || "",
      experience: values.experience.trim(), score: Math.max(0, Math.min(100, Number(values.score))), status: values.status,
      appliedAt: values.appliedAt, source: values.source.trim() || "Manual entry",
      skills: values.skills.split(",").map((skill) => skill.trim()).filter(Boolean), education: values.education.trim(),
      summary: values.summary.trim(), work: values.work.trim(),
    };
    const previousJobId = candidate?.jobId || "";
    if (candidate) Object.assign(candidate, record); else state.candidates.unshift(record);
    if (previousJobId !== record.jobId) {
      if (previousJobId && jobById(previousJobId)) jobById(previousJobId).applicants = Math.max(0, applicantsForJob(previousJobId) - 1);
      if (record.jobId && jobById(record.jobId)) jobById(record.jobId).applicants = applicantsForJob(record.jobId) + 1;
    }
    if (record.status === "Shortlisted" && !state.shortlistedIds.includes(record.id)) state.shortlistedIds.push(record.id);
    if (wasShortlisted && record.status !== "Shortlisted") state.shortlistedIds = state.shortlistedIds.filter((id) => id !== record.id);
    persist(); closeModal(); render(); toast(candidate ? "Candidate details updated." : "Candidate added.", "success"); return;
  }
  if (form.id === "settings-form") {
    event.preventDefault();
    const formData = new FormData(form);
    const values = Object.fromEntries(formData.entries());
    ["notifyEmail", "notifyApplications", "notifyUpdates"].forEach((name) => { values[name] = form.elements[name].checked; });
    Object.assign(state.settings, values);
    persist(); render(); toast("Settings saved in this browser.", "success");
  }
});

document.querySelector("#menu-toggle").addEventListener("click", (event) => {
  const sidebar = document.querySelector("#sidebar");
  const opened = sidebar.classList.toggle("open");
  event.currentTarget.setAttribute("aria-expanded", String(opened));
  event.currentTarget.setAttribute("aria-label", opened ? "Close navigation" : "Open navigation");
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeModal();
});
window.addEventListener("hashchange", render);

if (window.Chart) {
  Chart.defaults.font.family = '"Times New Roman", Times, serif';
  Chart.defaults.color = "#625956";
}
render();
