from fastapi import FastAPI
from routers import webhook, meetings, live

app = FastAPI(title="Meeting Intelligence Layer")

app.include_router(webhook.router)
app.include_router(meetings.router)
app.include_router(live.router)


@app.get("/health")
def health():
    return {"status": "ok"}
