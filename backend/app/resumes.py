from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, Body, Depends, File, HTTPException, UploadFile
from fastapi.responses import Response
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .db import get_db
from .extract import find_details, read_pages, read_text
from .models import Resume
from .storage import delete_blob, download_blob, upload_blob

router = APIRouter(prefix="/api/resumes", tags=["resumes"])

ALLOWED_TYPES = {
    ".pdf": ("application/pdf", b"%PDF-"),
    ".png": ("image/png", b"\x89PNG\r\n\x1a\n"),
    ".jpg": ("image/jpeg", b"\xff\xd8\xff"),
    ".jpeg": ("image/jpeg", b"\xff\xd8\xff"),
}
MAX_BYTES = 10 * 1024 * 1024


def to_dict(r: Resume) -> dict:
    return {
        "id": r.id,
        "file_name": r.file_name,
        "full_name": r.full_name,
        "email": r.email,
        "phone": r.phone,
        "skills": r.skills,
        "content_type": r.content_type,
        "page_number": r.page_number,
        "uploaded_at": r.uploaded_at.isoformat(),
    }


@router.post("")
def upload_resume(file: UploadFile = File(...), db: Session = Depends(get_db)):
    suffix = Path(file.filename or "").suffix.lower()
    expected = ALLOWED_TYPES.get(suffix)
    if expected is None:
        raise HTTPException(415, "Upload a PDF, PNG, or JPG resume.")
    expected_type, signature = expected
    if file.content_type not in {expected_type, "application/octet-stream"}:
        raise HTTPException(415, "The file type does not match its extension.")

    data = file.file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "The resume exceeds the 10 MB limit.")
    if not data.startswith(signature):
        raise HTTPException(415, "The file contents do not match a supported PDF or image.")

    try:
        if expected_type == "application/pdf":
            pages = read_pages(data, expected_type)
        else:
            pages = [read_text(data, expected_type)]
    except Exception as err:
        raise HTTPException(502, "Document Intelligence could not read this file. Check its resource settings and try again.") from err

    if not pages:
        raise HTTPException(422, "No readable text was found in this file.")

    # Multi-resume PDFs often include a cover at the beginning or end. Only skip
    # unmatched edge pages; preserve interior pages even when extraction is sparse.
    page_records = [(index, page, find_details(page)) for index, page in enumerate(pages, 1)]
    if len(page_records) > 1:
        first_has_details = any(page_records[0][2].values())
        last_has_details = any(page_records[-1][2].values())
        if not first_has_details and any(any(details.values()) for _, _, details in page_records[1:]):
            page_records = page_records[1:]
        if len(page_records) > 1 and not last_has_details and any(any(details.values()) for _, _, details in page_records[:-1]):
            page_records = page_records[:-1]

    blob_name = f"{uuid4().hex}{suffix}"
    try:
        upload_blob(blob_name, data, expected_type)
    except Exception as err:
        raise HTTPException(502, "The resume could not be saved to private Blob Storage. Check its connection settings.") from err

    try:
        rows = [Resume(
            file_name=(file.filename or "resume") if len(page_records) == 1 else f"{file.filename or 'resume'} — page {page_number}",
            content_type=expected_type,
            raw_text=page_text,
            blob_name=blob_name,
            page_number=page_number,
            image=b"",
            **details,
        ) for page_number, page_text, details in page_records]
        db.add_all(rows)
        db.commit()
        for row in rows:
            db.refresh(row)
    except Exception as err:
        db.rollback()
        try:
            delete_blob(blob_name)
        except Exception:
            pass
        raise HTTPException(503, "The resume was read and stored, but its database record could not be saved.") from err
    return {"records": [to_dict(row) for row in rows], "count": len(rows)}


@router.get("")
def list_resumes(db: Session = Depends(get_db)):
    rows = db.scalars(select(Resume).order_by(Resume.uploaded_at.desc())).all()
    return [to_dict(r) for r in rows]


@router.get("/{resume_id}/image")
def get_image(resume_id: int, db: Session = Depends(get_db)):
    row = db.get(Resume, resume_id)
    if not row:
        raise HTTPException(404, "Not found")
    try:
        contents = download_blob(row.blob_name) if row.blob_name else row.image
    except Exception as err:
        raise HTTPException(502, "The stored resume file could not be retrieved from Blob Storage.") from err
    return Response(content=contents, media_type=row.content_type)


@router.post("/bulk-delete")
def bulk_delete_resumes(resume_ids: list[int] = Body(..., embed=True), db: Session = Depends(get_db)):
    ids = list(dict.fromkeys(resume_ids))
    if not ids:
        raise HTTPException(400, "Select at least one resume to delete.")
    if len(ids) > 1500:
        raise HTTPException(413, "Delete up to 1,500 resume records at a time.")

    rows = db.scalars(select(Resume).where(Resume.id.in_(ids))).all()
    found_ids = {row.id for row in rows}
    missing_ids = sorted(set(ids) - found_ids)
    if missing_ids:
        raise HTTPException(404, f"{len(missing_ids)} selected resume record(s) could not be found. Refresh the inbox and try again.")

    blob_names = {row.blob_name for row in rows if row.blob_name}
    try:
        if blob_names:
            referenced_elsewhere = set(db.scalars(
                select(Resume.blob_name).where(
                    Resume.blob_name.in_(blob_names),
                    Resume.id.not_in(ids),
                )
            ).all())
        else:
            referenced_elsewhere = set()
        db.execute(delete(Resume).where(Resume.id.in_(ids)))
        db.commit()
    except Exception as err:
        db.rollback()
        raise HTTPException(503, "The selected resume records could not be deleted. No selected records were removed.") from err

    orphaned_blobs = blob_names - referenced_elsewhere
    failed_blob_deletes = 0
    for blob_name in orphaned_blobs:
        try:
            delete_blob(blob_name)
        except Exception:
            failed_blob_deletes += 1

    return {
        "deleted_ids": ids,
        "deleted_count": len(ids),
        "blob_cleanup_failures": failed_blob_deletes,
    }


@router.delete("/{resume_id}")
def delete_resume(resume_id: int, db: Session = Depends(get_db)):
    row = db.get(Resume, resume_id)
    if not row:
        raise HTTPException(404, "Not found")
    try:
        db.delete(row)
        db.commit()
    except Exception as err:
        db.rollback()
        raise HTTPException(503, "The resume record could not be deleted.") from err
    other_rows = db.scalars(select(Resume).where(Resume.blob_name == row.blob_name)).first() if row.blob_name else None
    blob_cleanup_failed = False
    if row.blob_name and not other_rows:
        try:
            delete_blob(row.blob_name)
        except Exception:
            blob_cleanup_failed = True
    return {"deleted": resume_id, "blob_cleanup_failed": blob_cleanup_failed}
