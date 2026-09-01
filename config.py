from dotenv import load_dotenv
import os

load_dotenv("api.env")

MEETSTREAM_API_KEY = os.getenv("MEETSTREAM_API_KEY", "")
MEETSTREAM_WEBHOOK_SECRET = os.getenv("MEETSTREAM_WEBHOOK_SECRET", "")
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
GROQ_API_KEY = os.getenv("GROQ_API_KEY", "")
SLACK_WEBHOOK_URL = os.getenv("SLACK_WEBHOOK_URL", "")
NGROK_URL = os.getenv("NGROK_URL", "http://localhost:8000")
