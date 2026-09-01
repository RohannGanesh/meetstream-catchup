import asyncio
import json
from datetime import datetime, timezone

from fastapi import APIRouter, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse

from services.digest import summarize_so_far

router = APIRouter()

# All state is accessed only from the async event loop — no threading.Lock needed.
# LLM calls use asyncio.to_thread so they don't block the loop.
_transcripts: dict[str, list[dict]] = {}   # bot_id -> committed utterance entries {speaker, text, timestamp}
_summaries: dict[str, str] = {}            # bot_id -> latest rolling summary
_clients: dict[str, set[WebSocket]] = {}   # bot_id -> connected late-joiner sockets
_utterance_counts: dict[str, int] = {}     # bot_id -> total committed utterances
_turn_buffers: dict[str, dict] = {}        # bot_id -> {"speaker": str, "text": str} accumulating the in-progress turn

RESUMMARY_EVERY = 5  # re-summarize after every N committed utterances


async def _send_to_clients(bot_id: str, payload: dict) -> None:
    dead = []
    for ws in list(_clients.get(bot_id, set())):
        try:
            await ws.send_json(payload)
        except Exception:
            dead.append(ws)
    for ws in dead:
        _clients[bot_id].discard(ws)


async def _process_utterance(bot_id: str, speaker: str, text: str) -> None:
    entry = {
        "speaker": speaker,
        "text": text,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }
    _transcripts.setdefault(bot_id, []).append(entry)
    await _send_to_clients(bot_id, {"type": "transcript_update", "entry": entry})

    count = _utterance_counts.get(bot_id, 0) + 1
    _utterance_counts[bot_id] = count

    if count % RESUMMARY_EVERY == 0:
        snapshot = [f"{e['speaker']}: {e['text']}" for e in _transcripts[bot_id]]
        try:
            summary = await asyncio.to_thread(summarize_so_far, snapshot)
            _summaries[bot_id] = summary
            await _send_to_clients(bot_id, {"type": "summary_update", "summary": summary})
        except Exception as e:
            print(f"[live] Re-summarization failed for bot {bot_id}: {e}")


@router.post("/webhook/live")
async def webhook_live(request: Request):
    """
    Receives live transcript chunks from MeetStream (HTTPS POST, not WebSocket).

    Live-verified (via direct ngrok inspection of this account's real traffic,
    not just MeetStream's docs) that `meetstream_streaming` sends
    `transcription_mode: "raw"` chunks shaped differently than the docs'
    "word_level" example: there's no `word_is_final` per word and no
    `new_text` delta — `transcript` is the CUMULATIVE text for the
    in-progress turn (it grows chunk over chunk), and `is_final` is a
    top-level bool. Critically, `end_of_turn` was observed to never fire once
    across 50+ chunks of continuous speech, so committing only on
    `end_of_turn` (as MeetStream's own guidance suggests) would leave the
    live panel empty for minutes at a time. Instead we track the longest
    cumulative `transcript` seen per speaker and commit it once a later
    chunk's `transcript` no longer continues it — live-verified as the
    signal that the previous stretch just finished (its length dropped
    sharply right after an `is_final: true` chunk). `end_of_turn` and a
    speaker swap still force an immediate flush on the rarer occasions they
    do happen. Some provider configs (MeetStream's "word_level" mode) send
    per-word `word_is_final` instead of a cumulative `transcript` — handled
    as a fallback so this keeps working if the account's provider changes.
    """
    try:
        chunk = await request.json()
        bot_id = chunk.get("bot_id")
        speaker = chunk.get("speakerName") or chunk.get("speaker") or "Unknown"
        end_of_turn = chunk.get("end_of_turn", False)

        if not bot_id:
            return JSONResponse({"status": "ok"}, status_code=200)

        words = chunk.get("words") or []
        word_level = any("word_is_final" in w for w in words)

        buf = _turn_buffers.get(bot_id)

        if buf and buf["speaker"] != speaker and buf["text"]:
            asyncio.create_task(_process_utterance(bot_id, buf["speaker"], buf["text"]))
            buf = None

        if buf is None:
            buf = {"speaker": speaker, "text": ""}
            _turn_buffers[bot_id] = buf

        if word_level:
            finalized_words = [
                (w.get("punctuated_word") or w.get("word") or "").strip()
                for w in words
                if w.get("word_is_final")
            ]
            addition = " ".join(w for w in finalized_words if w)
            if addition:
                buf["text"] = f"{buf['text']} {addition}".strip()
        else:
            new_text = (chunk.get("transcript") or "").strip()
            if new_text:
                is_continuation = not buf["text"] or new_text.startswith(buf["text"][:20])
                if buf["text"] and not is_continuation:
                    asyncio.create_task(_process_utterance(bot_id, buf["speaker"], buf["text"]))
                buf["text"] = new_text

        if end_of_turn and buf["text"]:
            asyncio.create_task(_process_utterance(bot_id, buf["speaker"], buf["text"]))
            _turn_buffers.pop(bot_id, None)
    except Exception as e:
        print(f"[live] Webhook error: {e}")

    return JSONResponse({"status": "ok"}, status_code=200)


@router.websocket("/ws/summary/{bot_id}")
async def ws_summary(websocket: WebSocket, bot_id: str):
    """
    Late joiners connect here to get an instant catch-up summary + full transcript.
    They receive the current state immediately on connect, then get pushed
    transcript_update / summary_update messages as the meeting continues.
    """
    await websocket.accept()
    _clients.setdefault(bot_id, set()).add(websocket)

    current_summary = _summaries.get(bot_id)
    transcript_snapshot = list(_transcripts.get(bot_id, []))

    if not current_summary and transcript_snapshot:
        # Have transcript but no summary yet — generate on-demand for this late joiner
        try:
            lines = [f"{e['speaker']}: {e['text']}" for e in transcript_snapshot]
            current_summary = await asyncio.to_thread(summarize_so_far, lines)
            _summaries[bot_id] = current_summary
        except Exception as e:
            await websocket.send_json({"type": "error", "message": str(e)})

    await websocket.send_json({
        "type": "init",
        "summary": current_summary,
        "transcript": transcript_snapshot,
    })

    try:
        while True:
            # Keep connection alive; new state is pushed via _send_to_clients
            await asyncio.sleep(20)
            await websocket.send_json({"type": "ping"})
    except WebSocketDisconnect:
        _clients[bot_id].discard(websocket)
