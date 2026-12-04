const STORAGE_KEY = "talentiq.frontend.v2";
const LEGACY_STORAGE_KEY = "talentiq.frontend.v1";

function createInitialState() {
  return {
    jobs: [],
    candidates: [],
    resumes: [],
    shortlistedIds: [],
    settings: {
      workspaceName: "My workspace",
      companyName: "",
      website: "",
      timeZone: "Asia/Kolkata",
      dateFormat: "DD MMM YYYY",
      recruiterName: "Workspace admin",
      email: "",
      jobTitle: "Recruiter",
      density: "Comfortable",
      notifyEmail: false,
      notifyApplications: false,
      notifyUpdates: false,
    },
  };
}

function isStateShape(value) {
  return value && Array.isArray(value.jobs) && Array.isArray(value.candidates)
    && Array.isArray(value.resumes) && Array.isArray(value.shortlistedIds) && value.settings;
}

export function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (isStateShape(saved)) {
      saved.resumes = [];
      localStorage.removeItem(LEGACY_STORAGE_KEY);
      saveState(saved);
      return saved;
    }
  } catch (error) {
    console.warn("TalentIQ workspace data could not be read; starting with an empty workspace.", error);
  }
  const initial = createInitialState();
  saveState(initial);
  localStorage.removeItem(LEGACY_STORAGE_KEY);
  return initial;
}

export function saveState(state) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

export function newId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
