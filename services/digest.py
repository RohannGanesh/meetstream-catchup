from google import genai
from google.genai import types

import config

_client = genai.Client(api_key=config.GEMINI_API_KEY)
_MODEL = "gemini-2.5-flash"


def _chat(prompt: str, max_tokens: int) -> str:
    response = _client.models.generate_content(
        model=_MODEL,
        contents=prompt,
        config=types.GenerateContentConfig(max_output_tokens=max_tokens),
    )
    return response.text


def summarize_so_far(lines: list[str]) -> str:
    """Rolling catch-up summary for late joiners. Input: list of 'Speaker: text' strings."""
    transcript_text = "\n".join(lines)

    return _chat(f"""You are summarizing an ongoing meeting for someone who just joined late.

Transcript so far:
{transcript_text}

Write the summary in exactly this structure, using these plain-text section headers
(no markdown symbols like ## or **), each on its own line followed by a blank line:

So Far
<2-3 sentences of plain prose catching the reader up on what's been discussed>

Major Key Points
- <bullet 1>
- <bullet 2>
- <as many bullets as are actually relevant>

Conclusion
<1 short, simple, straightforward sentence on where things currently stand>

Only include content that's actually in the transcript. Keep every section brief.""", max_tokens=600)


def generate_digest(segments: list[dict]) -> str:
    lines = [
        f"{seg.get('speaker', 'Unknown')}: {seg.get('transcript', '')}"
        for seg in segments
        if seg.get("transcript", "").strip()
    ]
    transcript_text = "\n".join(lines)

    return _chat(f"""Analyze this meeting transcript and produce a structured digest.

Transcript:
{transcript_text}

Format your response exactly as:

## Speaker Breakdown
<one bullet per speaker — who they are and what they contributed>

## Key Points
<main topics and insights — bullet list>

## Decisions Made
<decisions agreed upon — bullet list, or "None">

## Questions Asked
<notable questions raised — bullet list, or "None">

## Action Items
<specific tasks with owner if mentioned — bullet list, or "None">

Be concise and factual. Only include content from the transcript.""", max_tokens=2048)
