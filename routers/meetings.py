from fastapi import APIRouter
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from config import NGROK_URL
from services.meetstream import create_bot, create_live_bot

router = APIRouter()


class StartMeetingRequest(BaseModel):
    meeting_link: str
    bot_name: str = "catchup"


@router.post("/meetings/start")
def start_meeting(body: StartMeetingRequest):
    webhook_url = f"{NGROK_URL}/webhook/transcript"
    try:
        bot_id = create_bot(body.meeting_link, body.bot_name, webhook_url)
        return {"bot_id": bot_id, "webhook_url": webhook_url}
    except Exception as e:
        return JSONResponse({"error": str(e)}, status_code=500)


@router.post("/meetings/start-live")
def start_live_meeting(body: StartMeetingRequest):
    """Feature 2: bot with live transcription for late-joiner rolling summary."""
    live_webhook_url = f"{NGROK_URL}/webhook/live"
    try:
        bot_id = create_live_bot(body.meeting_link, body.bot_name, live_webhook_url)
        ws_url = f"{NGROK_URL.replace('https://', 'wss://').replace('http://', 'ws://')}/ws/summary/{bot_id}"
        return {
            "bot_id": bot_id,
            "live_webhook_url": live_webhook_url,
            "late_joiner_ws": ws_url,
        }
    except Exception as e:
        return JSONResponse({"error": str(e)}, status_code=500)
