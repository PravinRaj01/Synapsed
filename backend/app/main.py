import logging
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from ai_pipeline.own_model import OwnModelError
from ai_pipeline.providers import OwnModelFailed
from app.api.canvas_files import router as canvas_files_router
from app.api.canvas_versions import router as canvas_versions_router
from app.api.canvases import router as canvases_router
from app.api.chat import router as chat_router
from app.api.campaign_export import router as export_router
from app.api.demo import router as demo_router
from app.api.ingestion import router as ingestion_router
from app.api.integrations import router as integrations_router
from app.api.members import router as members_router
from app.api.insights import router as insights_router
from app.api.digest import router as digest_router
from app.api.executive import router as executive_router
from app.api.my_layout import router as my_layout_router
from app.api.notion_integration import router as notion_router
from app.api.notifications import router as notifications_router
from app.api.personas import router as personas_router
from app.api.pipeline import router as pipeline_router
from app.api.prds import router as prds_router
from app.api.report import router as report_router
from app.api.runs import router as runs_router
from app.api.shares import router as shares_router
from app.api.scenario import router as scenario_router
from app.api.sources import router as sources_router
from app.api.workspace_models import router as workspace_models_router
from app.api.workspaces import router as workspaces_router
from app.core import database, name_models
from app.core.config import get_settings
from app.core.cpu_timing import CpuTiming

logger = logging.getLogger("synapsed")


@asynccontextmanager
async def lifespan(app: FastAPI):
    if get_settings().pii_warmup:  # load the name models in the background
        threading.Thread(target=name_models.warm_up, daemon=True).start()
    if get_settings().database_url:
        database.init_pool()
    else:
        logger.warning("DATABASE_URL is not set; database features are disabled")
    yield
    database.close_pool()


app = FastAPI(title="Synapsed", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    max_age=86_400,  # browsers may reuse a preflight answer for a day (Chrome caps it at 2 h); each one costs CPU
)
app.add_middleware(CpuTiming)  # outermost, so CORS preflights are measured too


app.include_router(canvases_router)
app.include_router(canvas_versions_router)
app.include_router(canvas_files_router)
app.include_router(chat_router)
app.include_router(demo_router)
app.include_router(ingestion_router)
app.include_router(integrations_router)
app.include_router(members_router)
app.include_router(insights_router)
app.include_router(digest_router)
app.include_router(executive_router)
app.include_router(shares_router)
app.include_router(my_layout_router)
app.include_router(notion_router)
app.include_router(export_router)
app.include_router(notifications_router)
app.include_router(personas_router)
app.include_router(pipeline_router)
app.include_router(prds_router)
app.include_router(report_router)
app.include_router(runs_router)
app.include_router(scenario_router)
app.include_router(sources_router)
app.include_router(workspace_models_router)
app.include_router(workspaces_router)


@app.exception_handler(OwnModelError)
async def own_model_error(request: Request, exc: OwnModelError) -> JSONResponse:
    """The workspace's own model cannot serve this request (it is re-embedding, its key cannot be read, ...)."""
    return JSONResponse(status_code=exc.status, content={"detail": exc.message})


@app.exception_handler(OwnModelFailed)
async def own_model_failed(request: Request, exc: OwnModelFailed) -> JSONResponse:
    """The workspace's own model did not answer, and a handler did not say so itself."""
    return JSONResponse(status_code=502, content={"detail": exc.user_message})


@app.exception_handler(Exception)
async def unhandled_error(request: Request, exc: Exception) -> JSONResponse:
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(status_code=500, content={"detail": "Internal server error"})


@app.get("/health")
def health() -> JSONResponse:
    """Liveness check. Pinging the database also wakes a suspended Neon compute."""
    try:
        database_ok = database.ping()
    except Exception:
        database_ok = False
    body = {
        "status": "healthy" if database_ok else "degraded",
        "app": "Synapsed",
        "database": database_ok,
    }
    return JSONResponse(status_code=200 if database_ok else 503, content=body)
