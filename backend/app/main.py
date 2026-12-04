from pathlib import Path
import os

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
PROJECT_ROOT = Path(__file__).resolve().parents[2]
FRONTEND_ROOT = PROJECT_ROOT / "frontend"
RESUME_DATABASE_CONFIGURED = all(
    os.getenv(key)
    for key in ("SQL_USER", "SQL_PASSWORD", "SQL_SERVER", "SQL_DATABASE")
)

app = FastAPI(
    title="TalentIQ API",
    description="Phase 1 foundation for the TalentIQ recruitment platform.",
    version="0.1.0",
)


@app.middleware("http")
async def prevent_stale_frontend_assets(request, call_next):
    response = await call_next(request)
    if request.url.path.startswith("/assets/"):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
        response.headers["Expires"] = "0"
    return response

if RESUME_DATABASE_CONFIGURED:
    # The website remains usable as a prototype without cloud database settings.
    from sqlalchemy import inspect, text

    from .db import Base, engine
    from .resumes import router as resumes_router

    app.include_router(resumes_router)

    @app.on_event("startup")
    def create_tables() -> None:
        """Create resume metadata tables when the configured database is reachable."""
        try:
            Base.metadata.create_all(bind=engine)
            with engine.begin() as connection:
                columns = {column["name"] for column in inspect(connection).get_columns("resumes")}
                if "blob_name" not in columns:
                    connection.execute(text("ALTER TABLE dbo.resumes ADD blob_name VARCHAR(512) NULL"))
                if "page_number" not in columns:
                    connection.execute(text("ALTER TABLE dbo.resumes ADD page_number INT NULL"))
        except Exception as err:
            print(f"Could not initialize configured resume database: {err}")


app.mount("/assets", StaticFiles(directory=FRONTEND_ROOT), name="assets")


@app.get("/api/health", tags=["system"])
def health_check() -> dict[str, str]:
    """Return a lightweight health status for local and hosted environments."""
    return {"status": "ok", "service": "talentiq-api"}


@app.get("/api/v1/dashboard/overview", tags=["dashboard"])
def dashboard_overview() -> dict[str, object]:
    """Provide a truthful empty-state overview until database work is added."""
    return {
        "stats": {
            "total_candidates": 0,
            "resumes_uploaded": 0,
            "active_jobs": 0,
            "shortlisted_candidates": 0,
        },
        "activity": [],
        "jobs": [],
        "score_distribution": [],
        "pipeline": [],
        "data_state": "empty",
    }


@app.get("/", include_in_schema=False)
def dashboard() -> FileResponse:
    return FileResponse(FRONTEND_ROOT / "index.html")
