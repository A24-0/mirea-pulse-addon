from fastapi import Depends, FastAPI
from sqlalchemy import text

from .certificates import router as certificates
from .db import connection
from .events import router as events
from .participation import router as participation
from .recommendations import router as recommendations
from .review import router as review

app = FastAPI(title="Пульс МИРЭА", version="0.1")


@app.get("/health")
def health(db=Depends(connection)):
    return {"ok": db.scalar(text("select 1")) == 1}


app.include_router(events, prefix="/api")
app.include_router(participation, prefix="/api")
app.include_router(recommendations, prefix="/api")
app.include_router(certificates, prefix="/api")
app.include_router(review, prefix="/api")
