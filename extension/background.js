importScripts("config.js");

// Statuses that mean "bot is present/joining/in the meeting" — excludes
// terminal states like Stopped/Done/Error/NotAllowed/Denied/BotRejected.
// Includes the waiting-room variants too: /bots and /detail have been
// observed to disagree on naming (e.g. "InWaitingRoom" vs "WaitingRoom")
// while a bot is genuinely still active, so match broadly here rather than
// missing a real bot over a naming mismatch.
const ACTIVE_STATUSES = new Set([
  "joining",
  "waitingroom",
  "inwaitingroom",
  "inmeeting",
  "recording",
  "leaving",
  "active",
]);

function extractMeetingUrl(bot) {
  return bot.meeting_url || bot.MeetingLink || bot.meeting_link || "";
}

function extractStatus(bot) {
  return String(bot.status || bot.Status || "").toLowerCase();
}

function extractBotId(bot) {
  return bot.bot_id || bot.BotID || bot.id || null;
}

function extractBotName(bot) {
  return bot.bot_username || bot.BotUsername || bot.bot_name || null;
}

async function findActiveBotForMeeting(meetingCode) {
  if (!MEETSTREAM_API_KEY || MEETSTREAM_API_KEY === "PASTE_YOUR_MEETSTREAM_API_KEY_HERE") {
    throw new Error("MEETSTREAM_API_KEY is not configured in extension/config.js");
  }

  const headers = { Authorization: `Token ${MEETSTREAM_API_KEY}` };
  let cursor = null;

  do {
    const url = new URL(`${MEETSTREAM_BASE_URL}/bots`);
    if (cursor) url.searchParams.set("cursor", cursor);

    const resp = await fetch(url.toString(), { headers });
    if (!resp.ok) {
      throw new Error(`MeetStream API error: ${resp.status}`);
    }
    const data = await resp.json();
    const bots = data.bots || [];

    for (const bot of bots) {
      const meetingUrl = extractMeetingUrl(bot);
      const status = extractStatus(bot);
      if (meetingUrl.includes(meetingCode) && ACTIVE_STATUSES.has(status)) {
        return { botId: extractBotId(bot), botName: extractBotName(bot) };
      }
    }

    cursor = data.hasNextPage ? data.nextCursor : null;
  } while (cursor);

  return null;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "mc_find_bot") return false;

  findActiveBotForMeeting(message.meetingCode)
    .then((found) => sendResponse({ ok: true, botId: found?.botId ?? null, botName: found?.botName ?? null }))
    .catch((err) => sendResponse({ ok: false, error: err.message }));

  return true; // keep the message channel open for the async response
});
