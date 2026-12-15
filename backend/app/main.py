from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException
from sqlalchemy import text
from starlette.responses import FileResponse
from starlette.staticfiles import StaticFiles

from .cancellation import router as cancellation
from .certificates import router as certificates
from .community import router as community
from .db import connection
from .events import router as events
from .participation import router as participation
from .recommendations import router as recommendations
from .review import router as review
from .study import router as study

app = FastAPI(title="Пульс МИРЭА", version="0.1")


@app.get("/health")
def health(db=Depends(connection)):
    return {"ok": db.scalar(text("select 1")) == 1}


app.include_router(community, prefix="/api")
app.include_router(events, prefix="/api")
app.include_router(participation, prefix="/api")
app.include_router(recommendations, prefix="/api")
app.include_router(certificates, prefix="/api")
app.include_router(review, prefix="/api")
app.include_router(study, prefix="/api")

app.include_router(cancellation, prefix="/api")
ui = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if (ui / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=ui / "assets"))

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        if path.startswith("api/"):
            raise HTTPException(404, "Маршрут не найден")
        return FileResponse(
            ui / ("mirea-crest.png" if path == "mirea-crest.png" else "index.html"),
            headers={"Cache-Control": "no-cache"},
        )
