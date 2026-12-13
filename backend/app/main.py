from fastapi import Depends, FastAPI
from sqlalchemy import text

from .db import connection

app = FastAPI(title="Пульс МИРЭА", version="0.1")


@app.get("/health")
def health(db=Depends(connection)):
    return {"ok": db.scalar(text("select 1")) == 1}
