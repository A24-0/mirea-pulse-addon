import os

from sqlalchemy import create_engine

engine = create_engine(os.environ["DATABASE_URL"], pool_pre_ping=True)


def connection():
    with engine.begin() as conn:
        yield conn
