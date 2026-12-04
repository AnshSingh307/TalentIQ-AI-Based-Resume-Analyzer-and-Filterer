import os
from urllib.parse import quote_plus

from dotenv import load_dotenv
from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

load_dotenv()

user = os.getenv("SQL_USER", "")
password = quote_plus(os.getenv("SQL_PASSWORD", ""))
server = os.getenv("SQL_SERVER", "")
database = os.getenv("SQL_DATABASE", "")

DATABASE_URL = f"mssql+pymssql://{user}:{password}@{server}:1433/{database}"

# login_timeout gives a paused serverless database time to wake up
engine = create_engine(
    DATABASE_URL,
    pool_pre_ping=True,
    connect_args={"login_timeout": 60},
)
SessionLocal = sessionmaker(bind=engine, autoflush=False)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
