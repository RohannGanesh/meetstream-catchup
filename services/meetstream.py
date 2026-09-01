import requests
from config import MEETSTREAM_API_KEY

BASE_URL = "https://api.meetstream.ai/api/v1"
HEADERS = {
    "Authorization": f"Token {MEETSTREAM_API_KEY}",
    "Content-Type": "application/json",
}


def create_bot(meeting_link: str, bot_name: str, callback_url: str) -> str:
    resp = requests.post(f"{BASE_URL}/bots/create_bot", headers=HEADERS, json={
        "meeting_link": meeting_link,
        "bot_name": bot_name,
        "video_required": False,
        "callback_url": callback_url,
        "recording_config": {
            "transcript": {
                # meetstream = in-house post-call engine, no external key needed.
                # Swap to {"deepgram": {"model": "nova-3", "language": "en"}} if you
                # have Deepgram configured in your MeetStream dashboard.
                "provider": {"meetstream": {"language": "en", "translate": False}}
            },
            "retention": {"type": "timed", "hours": 48}
        },
        "automatic_leave": {
            "waiting_room_timeout": 600,
            "everyone_left_timeout": 600,
            "voice_inactivity_timeout": 600,
            "in_call_recording_timeout": 14400,
            "recording_permission_denied_timeout": 300
        }
    })
    resp.raise_for_status()
    data = resp.json()
    print(f"[meetstream] bot created: {data['bot_id']}")
    return data["bot_id"]


def create_live_bot(meeting_link: str, bot_name: str, live_webhook_url: str) -> str:
    """Bot with live streaming transcript (Path B). No post-call transcript — we build our own."""
    resp = requests.post(f"{BASE_URL}/bots/create_bot", headers=HEADERS, json={
        "meeting_link": meeting_link,
        "bot_name": bot_name,
        "video_required": False,
        "live_transcription_required": {"webhook_url": live_webhook_url},
        "recording_config": {
            "transcript": {
                # meetstream_streaming: free, no external key, works on any account
                "provider": {"meetstream_streaming": {}}
            },
            "retention": {"type": "timed", "hours": 24}
        },
        "automatic_leave": {
            "waiting_room_timeout": 600,
            "everyone_left_timeout": 600,
            "voice_inactivity_timeout": 600,
            "in_call_recording_timeout": 14400,
            "recording_permission_denied_timeout": 300
        }
    })
    resp.raise_for_status()
    data = resp.json()
    print(f"[meetstream] live bot created: {data['bot_id']}")
    return data["bot_id"]


def get_transcript(bot_id: str) -> list[dict]:
    """Canonical stateless fetch. Call only after transcription.processed fires."""
    detail = requests.get(f"{BASE_URL}/bots/{bot_id}/detail", headers=HEADERS)
    detail.raise_for_status()
    bd = detail.json().get("bot_details") or {}

    # TranscriptStatus is authoritative — get_transcript returns 202 forever on failure
    if bd.get("TranscriptStatus") == "Failed":
        raise RuntimeError(f"Transcript failed for bot {bot_id}")

    transcript_id = bd.get("transcript_id")
    if not transcript_id:
        raise RuntimeError(f"No transcript_id on bot_details for {bot_id}")

    resp = requests.get(f"{BASE_URL}/transcript/{transcript_id}/get_transcript", headers=HEADERS)
    if resp.status_code == 202:
        raise RuntimeError(f"Transcript not ready yet for bot {bot_id}: {resp.json().get('message')}")
    resp.raise_for_status()
    return resp.json()  # top-level list of {speaker, transcript, start_time, end_time, words[]}
