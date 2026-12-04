from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles


from .db import Base, engine
from .resumes import router as resumes_router

app = FastAPI(title="TalentIQ")

app.include_router(resumes_router)


@app.on_event("startup")
def create_tables():
    try:
        Base.metadata.create_all(bind=engine)
    except Exception as err:
        print(f"Could not create tables: {err}")

# The resume routes must be added BEFORE the static files mount at the bottom.
# A mount on "/" catches everything, so anything added after it is never reached.



@app.on_event("startup")
def create_tables():
    # Creates the "resumes" table in Azure SQL the first time the app starts.
    try:
        Base.metadata.create_all(bind=engine)
    except Exception as err:
        # Keep the site running even if the database is unreachable,
        # so /health still works and you can read the error in the logs.
        print(f"Could not create tables: {err}")


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/api/dashboard")
def dashboard():
    # Still an empty response, like before. Only resumes use the database for now.
    return {
        "candidates": [],
        "jobs": [],
        "resumes": [],
        "shortlist": [],
    }


# Serve the frontend folder (index.html, css, js, upload.html).
# backend/app/main.py -> project root is two folders up.
FRONTEND_DIR = Path(__file__).resolve().parents[2] / "frontend"
app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
