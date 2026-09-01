import requests
from config import SLACK_WEBHOOK_URL


def send_slack(digest: str, bot_id: str) -> None:
    if not SLACK_WEBHOOK_URL or SLACK_WEBHOOK_URL.startswith("https://hooks.slack.com/services/YOUR"):
        print(f"[notifier] SLACK_WEBHOOK_URL not configured. Digest for bot {bot_id}:\n\n{digest}")
        return

    payload = {
        "blocks": [
            {
                "type": "header",
                "text": {"type": "plain_text", "text": "Meeting Digest"}
            },
            {
                "type": "section",
                "text": {"type": "mrkdwn", "text": digest}
            },
            {
                "type": "context",
                "elements": [{"type": "mrkdwn", "text": f"Bot ID: `{bot_id}`"}]
            }
        ]
    }
    resp = requests.post(SLACK_WEBHOOK_URL, json=payload, timeout=10)
    if resp.status_code != 200:
        print(f"[notifier] Slack delivery failed ({resp.status_code}): {resp.text}")
    else:
        print(f"[notifier] Digest sent to Slack for bot {bot_id}")
