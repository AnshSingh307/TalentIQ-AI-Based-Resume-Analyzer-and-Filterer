# TalentIQ

TalentIQ is a recruiting workspace prototype with a FastAPI backend and responsive HTML/CSS/vanilla JavaScript frontend. Jobs and candidate records remain browser-local. Resume uploads can be sent to Azure Document Intelligence, stored as private Blob Storage files, and indexed in Azure SQL when local service settings are complete.

## Phase 1 structure

```text
backend/app/main.py       FastAPI app, dashboard API, static frontend hosting
frontend/index.html       Shared application shell and navigation
frontend/css/styles.css   Responsive beige and oxblood design system
frontend/js/app.js        Vanilla JavaScript pages, interactions, and charts
frontend/js/state.js      Empty workspace state and browser-local persistence
requirements.txt          Python runtime dependencies
.env.example              Local environment settings
```

## Run locally

Requires Python 3.11 or newer.

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
   python -m uvicorn backend.app.main:app --reload --port 8001
```



The frontend includes Overview, Jobs, Candidates, Resume Inbox, Shortlist, Analytics, and Settings. New job and candidate records are saved in browser localStorage and are not sent to the backend. On first load after this update, the app removes the previous `talentiq.frontend.v1` browser state and starts with an empty workspace.

The Resume Inbox accepts PDF, PNG, and JPG files up to 10 MB each. Each file is sent to Document Intelligence for text extraction, stored in the private `resumes` Blob container, and recorded in Azure SQL. ZIP upload is not supported. This flow requires valid SQL and Document Intelligence settings plus `AZURE_STORAGE_CONNECTION_STRING` in the ignored local `.env` file. Never commit or share that file. Chart.js is loaded from its public CDN; page content remains available if the CDN is unreachable, though charts will not render.

The FastAPI health and dashboard endpoints remain available. Jobs and candidates are still stored in browser localStorage; authentication and production access controls are not implemented. Do not use real candidate resumes until access controls, retention, and security review are in place.

## Implementation plan

1. **Foundation (current):** app shell, health check, responsive dashboard, local run instructions.
2. **Identity and storage:** secure authentication, Cosmos DB for NoSQL candidate documents, private Blob Storage for resume files.
3. **Files and parsing:** Resume Inbox accepts PDF, PNG, and JPG files. Multi-resume PDFs are separated using Azure Document Intelligence page boundaries; each page containing resume details becomes its own inbox record and candidate profile. Original uploads remain in private Blob Storage.
4. **AI and matching:** configurable Azure OpenAI adapters, validated extraction, evidence-based weighted matching.
5. **Recruiter workflow:** jobs, candidate profiles/search, comparison, shortlist, notes, and analytics backed by persisted records.
6. **Production readiness:** queue worker, monitoring, security hardening, deployment workflow, and Azure guide.


