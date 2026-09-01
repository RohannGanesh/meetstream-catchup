# meetstream_catchup

## What it is

A Chrome extension that overlays on Google Meet and shows a live rolling transcript with speaker labels and an AI-generated summary, so anyone who joins a meeting late can catch up instantly. Built on top of the [MeetStream API](https://meetstream.ai).

## How it works

1. A **MeetStream bot** joins the meeting (named `catchup` by default) and streams live transcript chunks to a **webhook** on a local **FastAPI server**.
2. The server buffers chunks into per-speaker utterances and, every few utterances, asks **Gemini** to regenerate a rolling "catch-up" summary of the meeting so far.
3. Late joiners' browsers connect to a WebSocket endpoint on the server, which immediately pushes the current transcript + summary, then streams live updates as the meeting continues.
4. The **Chrome extension** injects a slide-in panel on `meet.google.com` that renders that transcript and summary in real time.
5. Separately, once the bot's post-call transcript is ready, the server can generate a structured digest (speaker breakdown, decisions, action items) and post it to Slack.

## Prerequisites

- Python 3.11+
- [ngrok](https://ngrok.com)
- A MeetStream API key
- A Gemini API key
- Chrome browser

## Setup

1. **Clone the repo**
   ```bash
   git clone <your-fork-url>
   cd meetstream_catchup
   ```

2. **Copy the env template and fill in your keys**
   ```bash
   cp api.env.example api.env
   ```
   Edit `api.env` and set `MEETSTREAM_API_KEY`, `MEETSTREAM_WEBHOOK_SECRET`, and `GEMINI_API_KEY`.

3. **Install dependencies**
   ```bash
   pip install -r requirements.txt
   ```

4. **Run the FastAPI server**
   ```bash
   uvicorn main:app --host 0.0.0.0 --port 8000
   ```

5. **Start ngrok**
   ```bash
   ngrok http 8000
   ```
   Copy the `https://` forwarding URL into `api.env` as `NGROK_URL`, and restart the server so it picks up the new value.

6. **Set your webhook secret in the MeetStream dashboard**
   MeetStream signs webhook payloads with a shared secret. Set/copy that secret in your MeetStream dashboard and make sure it matches `MEETSTREAM_WEBHOOK_SECRET` in `api.env` — the server uses it to verify incoming webhook signatures.

7. **Load the extension in Chrome**
   Open `chrome://extensions`, enable Developer mode, click "Load unpacked", and select the `extension/` folder. Then edit `extension/config.js` and set `MEETSTREAM_API_KEY` and `MC_WS_BASE` (your ngrok `wss://` URL + `/ws/summary/`).

8. **Create a bot and join the meeting**
   ```bash
   curl -X POST http://localhost:8000/meetings/start-live \
     -H "Content-Type: application/json" \
     -d '{"meeting_link": "https://meet.google.com/xxx-xxxx-xxx"}'
   ```
   The bot joins as `catchup` by default and starts streaming live transcript to your server.

## How to use it

Once the bot is in the meeting, open the same Google Meet link in Chrome. Click the orange tab on the right edge of the screen to open the Meet Copilot panel — it shows the live transcript and rolling AI summary.

## Tech stack

- Python
- FastAPI
- Gemini
- MeetStream API
- Chrome Extension (Manifest V3)
- Vanilla JavaScript

## Credits

Built on top of the [MeetStream API](https://meetstream.ai).
