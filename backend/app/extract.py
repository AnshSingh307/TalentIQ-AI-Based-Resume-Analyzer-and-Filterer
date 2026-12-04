import io
import os
import re

from azure.ai.documentintelligence import DocumentIntelligenceClient
from azure.core.credentials import AzureKeyCredential
from dotenv import load_dotenv

load_dotenv()

SKILL_LIST = [
    "python", "java", "javascript", "c++", "c#", "sql", "html", "css",
    "react", "node.js", "fastapi", "flask", "django", "azure", "aws",
    "docker", "git", "linux", "machine learning", "deep learning",
    "data analysis", "excel", "power bi", "tableau", "communication",
    "leadership", "teamwork", "problem solving",
]


def read_text(document_bytes: bytes, content_type: str) -> str:
    """Send a supported PDF or image to Azure Document Intelligence."""
    client = DocumentIntelligenceClient(
        endpoint=os.getenv("DI_ENDPOINT"),
        credential=AzureKeyCredential(os.getenv("DI_KEY")),
    )
    poller = client.begin_analyze_document(
        "prebuilt-read",
        body=io.BytesIO(document_bytes),
        content_type=content_type,
    )
    result = poller.result()
    return result.content or ""


def read_pages(document_bytes: bytes, content_type: str) -> list[str]:
    """Analyze once, then return text grouped by the pages reported by Azure."""
    client = DocumentIntelligenceClient(
        endpoint=os.getenv("DI_ENDPOINT"),
        credential=AzureKeyCredential(os.getenv("DI_KEY")),
    )
    poller = client.begin_analyze_document(
        "prebuilt-read",
        body=io.BytesIO(document_bytes),
        content_type=content_type,
    )
    result = poller.result()
    content = result.content or ""
    pages = []
    for page in result.pages or []:
        fragments = [content[span.offset:span.offset + span.length] for span in (page.spans or [])]
        page_text = "\n".join(fragments).strip()
        if page_text:
            pages.append(page_text)
    return pages or ([content] if content.strip() else [])


def find_details(text: str) -> dict:
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]

    email = re.search(r"[\w.+-]+@[\w-]+\.[\w.-]+", text)
    phone = re.search(r"\+?\d[\d\s\-()]{8,}\d", text)

    # Name guess: the first short line made only of letters
    name = None
    for ln in lines[:6]:
        words = ln.split()
        if 2 <= len(words) <= 4 and all(w.replace(".", "").isalpha() for w in words):
            name = ln.title()
            break

    lowered = text.lower()
    found = []
    for skill in SKILL_LIST:
        pattern = r"(?<![a-z0-9])" + re.escape(skill) + r"(?![a-z0-9])"
        if re.search(pattern, lowered):
            found.append(skill)

    return {
        "full_name": name,
        "email": email.group(0) if email else None,
        "phone": phone.group(0).strip() if phone else None,
        "skills": ", ".join(found) if found else None,
    }
