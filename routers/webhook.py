import hashlib
import hmac
import json
import threading

from fastapi import APIRouter, BackgroundTasks, Request
from fastapi.responses import JSONResponse

from config import MEETSTREAM_WEBHOOK_SECRET
from services.meetstream import get_transcript
from services.digest import generate_digest
from services.notifier import send_slack

router = APIRouter()

_SEEN: set[str] = set()
_SEEN_LOCK = threading.Lock()


def _verify_signature(raw_body: bytes, header: str | None) -> bool:
    if not MEETSTREAM_WEBHOOK_SECRET or MEETSTREAM_WEBHOOK_SECRET == "your_webhook_secret_here":
        return True  # signature check skipped when secret is not configured
    if not header or not header.startswith("sha256="):
        return False
    received = header.split("=", 1)[1]
    expected = hmac.new(MEETSTREAM_WEBHOOK_SECRET.encode(), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(received, expected)


def _process_transcript(bot_id: str) -> None:
    try:
        print(f"[digest] Fetching transcript for bot {bot_id}...")
        segments = get_transcript(bot_id)
        print(f"[digest] Generating digest ({len(segments)} segments)...")
        digest = generate_digest(segments)
        send_slack(digest, bot_id)
    except Exception as e:
        print(f"[digest] Error processing bot {bot_id}: {e}")


@router.post("/webhook/transcript")
async def webhook_transcript(request: Request, background_tasks: BackgroundTasks):
    raw_body = await request.body()

    if not _verify_signature(raw_body, request.headers.get("X-MeetStream-Signature")):
        return JSONResponse({"error": "invalid signature"}, status_code=401)

    try:
        event = json.loads(raw_body)
    except Exception:
        return JSONResponse({"status": "ok"}, status_code=200)

    bot_id = event.get("bot_id")
    event_type = event.get("event")
    timestamp = event.get("timestamp")

    # Lifecycle events lack timestamp — fall back to message for dedup key
    dedupe_key = f"{bot_id}:{event_type}:{timestamp or event.get('message', '')}"
    with _SEEN_LOCK:
        if dedupe_key in _SEEN:
            return JSONResponse({"status": "duplicate"}, status_code=200)
        _SEEN.add(dedupe_key)

    print(f"[webhook] event={event_type} bot={bot_id} status={event.get('bot_status', '-')}")

    if event_type == "transcription.processed":
        background_tasks.add_task(_process_transcript, bot_id)

    elif event_type == "transcription.failed":
        print(f"[webhook] Transcript FAILED for bot {bot_id}: {event.get('message')}")

    elif event_type == "bot.done" and event.get("status_code") == 500:
        print(f"[webhook] Bot {bot_id} done with processing error: {event.get('message')}")

    elif event_type == "bot.stopped" and event.get("bot_status") not in ("Stopped", None):
        print(f"[webhook] Bot {bot_id} stopped abnormally: {event.get('bot_status')} — {event.get('message')}")

    # Always return 200 — MeetStream does not retry on non-2xx
    return JSONResponse({"status": "ok"}, status_code=200)
