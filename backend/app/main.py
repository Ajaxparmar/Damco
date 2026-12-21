import asyncio
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError

from app import store
from app.api.routes import agents, whatsapp
from app.core.config import settings


@asynccontextmanager
async def lifespan(app: FastAPI):
    await store.prune()
    task = asyncio.create_task(agents.morning_schedule())
    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task
        await store.engine.dispose()


app = FastAPI(title=settings.app_name, lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(agents.router)
app.include_router(whatsapp.router)


@app.exception_handler(SQLAlchemyError)
async def database_error(request, exc):
    return JSONResponse(status_code=503, content={"detail": "Database unavailable."})


@app.get("/health", tags=["health"])
async def health() -> dict[str, str]:
    async with store.engine.connect() as conn:
        await conn.exec_driver_sql("SELECT 1")
    return {"status": "ok", "env": settings.app_env}
