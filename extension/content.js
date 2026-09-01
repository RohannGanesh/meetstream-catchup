(() => {
  if (window.__meetCopilotInjected) return;
  window.__meetCopilotInjected = true;

  const STORAGE_PREFIX = "meetCopilotBotId:";
  const RECONNECT_MIN_MS = 1500;
  const RECONNECT_MAX_MS = 30000;

  let ws = null;
  let reconnectDelay = RECONNECT_MIN_MS;
  let reconnectTimer = null;
  let currentBotId = null;
  let lastUpdatedAt = null;

  // ---- DOM setup ----------------------------------------------------------

  const panel = document.createElement("div");
  panel.id = "mc-panel";
  panel.innerHTML = `
    <div class="mc-header">
      <div class="mc-title">
        <span id="mc-status-dot" class="mc-dot"></span>
        <div class="mc-title-text">
          <span id="mc-title-main">Meet Copilot</span>
          <span id="mc-title-sub" class="mc-title-sub" hidden></span>
        </div>
      </div>
      <div class="mc-header-actions">
        <div class="mc-menu-wrap">
          <button id="mc-menu-btn" class="mc-icon-btn" title="Options">&#8942;</button>
          <div id="mc-menu-dropdown" class="mc-menu-dropdown" hidden>
            <button id="mc-menu-retry" class="mc-menu-item">Retry detection</button>
            <button id="mc-menu-manual-toggle" class="mc-menu-item">Enter bot ID manually</button>
            <div id="mc-manual-form" class="mc-manual-form" hidden>
              <input id="mc-manual-input" class="mc-manual-input" type="text" placeholder="Bot ID" />
              <button id="mc-manual-connect" class="mc-btn mc-btn-sm">Connect</button>
            </div>
          </div>
        </div>
        <button id="mc-collapse-btn" class="mc-icon-btn" title="Close">&times;</button>
      </div>
    </div>
    <div class="mc-body">
      <div id="mc-setup" class="mc-setup" hidden>
        <p id="mc-setup-text" class="mc-setup-text">Looking for an active bot in this meeting&hellip;</p>
      </div>
      <div id="mc-main" class="mc-main" hidden>
        <section class="mc-section">
          <h3 class="mc-section-title">AI Summary</h3>
          <div id="mc-summary" class="mc-summary">Waiting for meeting activity&hellip;</div>
          <div id="mc-summary-updated" class="mc-updated"></div>
        </section>
        <section class="mc-section mc-transcript-section">
          <h3 class="mc-section-title">Full Transcript</h3>
          <div id="mc-transcript" class="mc-transcript">
            <div class="mc-empty">No one has spoken yet.</div>
          </div>
        </section>
      </div>
    </div>
  `;

  const toggleBtn = document.createElement("button");
  toggleBtn.id = "mc-toggle-btn";
  toggleBtn.title = "Show meeting summary";
  toggleBtn.textContent = "◀"; // ◀

  document.documentElement.appendChild(panel);
  document.documentElement.appendChild(toggleBtn);

  const el = {
    dot: panel.querySelector("#mc-status-dot"),
    titleMain: panel.querySelector("#mc-title-main"),
    titleSub: panel.querySelector("#mc-title-sub"),
    setup: panel.querySelector("#mc-setup"),
    setupText: panel.querySelector("#mc-setup-text"),
    main: panel.querySelector("#mc-main"),
    summary: panel.querySelector("#mc-summary"),
    summaryUpdated: panel.querySelector("#mc-summary-updated"),
    transcript: panel.querySelector("#mc-transcript"),
    collapseBtn: panel.querySelector("#mc-collapse-btn"),
    menuBtn: panel.querySelector("#mc-menu-btn"),
    menuDropdown: panel.querySelector("#mc-menu-dropdown"),
    menuRetry: panel.querySelector("#mc-menu-retry"),
    menuManualToggle: panel.querySelector("#mc-menu-manual-toggle"),
    manualForm: panel.querySelector("#mc-manual-form"),
    manualInput: panel.querySelector("#mc-manual-input"),
    manualConnect: panel.querySelector("#mc-manual-connect"),
  };

  // Panel starts closed and stays closed until the user clicks the toggle
  // tab or the X button — never auto-opens on its own.
  function setOpen(open) {
    panel.classList.toggle("mc-open", open);
    toggleBtn.classList.toggle("mc-open", open);
    toggleBtn.textContent = open ? "▶" : "◀"; // ▶ / ◀
    toggleBtn.title = open ? "Hide meeting summary" : "Show meeting summary";
  }

  toggleBtn.addEventListener("click", () => {
    setOpen(!panel.classList.contains("mc-open"));
  });
  el.collapseBtn.addEventListener("click", () => setOpen(false));

  // ---- Overflow menu (retry / manual bot ID) -----------------------------

  function closeMenu() {
    el.menuDropdown.hidden = true;
    el.manualForm.hidden = true;
  }

  el.menuBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    el.menuDropdown.hidden = !el.menuDropdown.hidden;
    if (el.menuDropdown.hidden) el.manualForm.hidden = true;
  });

  document.addEventListener("click", (e) => {
    if (!el.menuDropdown.hidden && !e.composedPath().includes(el.menuDropdown) && e.target !== el.menuBtn) {
      closeMenu();
    }
  });

  el.menuRetry.addEventListener("click", () => {
    closeMenu();
    const meetingCode = getMeetingCodeFromUrl();
    if (meetingCode) findActiveBotForMeeting(meetingCode);
  });

  el.menuManualToggle.addEventListener("click", () => {
    el.manualForm.hidden = !el.manualForm.hidden;
    if (!el.manualForm.hidden) el.manualInput.focus();
  });

  function connectManualBotId() {
    const value = el.manualInput.value.trim();
    if (!value) return;
    closeMenu();
    stopDetection();
    const meetingCode = getMeetingCodeFromUrl();
    if (meetingCode) {
      chrome.storage.local.set({ [STORAGE_PREFIX + meetingCode]: { botId: value, botName: null } });
    }
    connect(value);
  }

  el.manualConnect.addEventListener("click", connectManualBotId);
  el.manualInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") connectManualBotId();
  });

  function setStatus(status) {
    el.dot.classList.remove("mc-connecting", "mc-connected", "mc-disconnected");
    if (status === "connecting") el.dot.classList.add("mc-connecting");
    else if (status === "connected") el.dot.classList.add("mc-connected");
    else if (status === "disconnected") el.dot.classList.add("mc-disconnected");
  }

  // Once a bot is detected and connected, the header swaps from the generic
  // "Meet Copilot" label to the bot's own name + id — this fully replaces
  // the "looking for a bot" framing rather than just supplementing it.
  function showBotHeader(botName, botId) {
    el.titleMain.textContent = botName || "Connected Bot";
    el.titleSub.textContent = botId;
    el.titleSub.hidden = false;
  }

  function resetHeader() {
    el.titleMain.textContent = "Meet Copilot";
    el.titleSub.hidden = true;
    el.titleSub.textContent = "";
  }

  // ---- Rendering ------------------------------------------------------------

  const SUMMARY_HEADINGS = new Set(["So Far", "Major Key Points", "Conclusion"]);

  // Bolds the known section headers from the structured summary prompt.
  // Only ever inserts text via textContent/createTextNode (never innerHTML),
  // so this is safe regardless of what the LLM output contains.
  function renderSummary(text) {
    el.summary.innerHTML = "";
    const lines = (text || "Waiting for meeting activity…").split("\n");
    lines.forEach((line, i) => {
      const trimmed = line.trim();
      if (SUMMARY_HEADINGS.has(trimmed)) {
        const heading = document.createElement("strong");
        heading.className = "mc-summary-heading";
        heading.textContent = trimmed;
        el.summary.appendChild(heading);
      } else {
        el.summary.appendChild(document.createTextNode(line));
      }
      if (i < lines.length - 1) el.summary.appendChild(document.createTextNode("\n"));
    });
    lastUpdatedAt = Date.now();
    updateUpdatedLabel();
  }

  function updateUpdatedLabel() {
    if (!lastUpdatedAt) return;
    const secs = Math.max(0, Math.round((Date.now() - lastUpdatedAt) / 1000));
    let label;
    if (secs < 5) label = "Updated just now";
    else if (secs < 60) label = `Updated ${secs}s ago`;
    else label = `Updated ${Math.round(secs / 60)}m ago`;
    el.summaryUpdated.textContent = label;
  }
  setInterval(updateUpdatedLabel, 5000);

  function formatTimestamp(iso) {
    try {
      return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    } catch {
      return "";
    }
  }

  function isScrolledNearBottom() {
    const t = el.transcript;
    return t.scrollHeight - t.scrollTop - t.clientHeight < 60;
  }

  function appendTranscriptEntry(entry) {
    const emptyEl = el.transcript.querySelector(".mc-empty");
    if (emptyEl) emptyEl.remove();

    const wasNearBottom = isScrolledNearBottom();

    const row = document.createElement("div");
    row.className = "mc-entry";

    const head = document.createElement("div");
    head.className = "mc-entry-head";

    const speaker = document.createElement("span");
    speaker.className = "mc-speaker";
    speaker.textContent = entry.speaker || "Unknown";

    const timestamp = document.createElement("span");
    timestamp.className = "mc-timestamp";
    timestamp.textContent = formatTimestamp(entry.timestamp);

    head.appendChild(speaker);
    head.appendChild(timestamp);

    const text = document.createElement("div");
    text.className = "mc-entry-text";
    text.textContent = entry.text || "";

    row.appendChild(head);
    row.appendChild(text);
    el.transcript.appendChild(row);

    if (wasNearBottom) {
      el.transcript.scrollTop = el.transcript.scrollHeight;
    }
  }

  function renderTranscriptSnapshot(entries) {
    el.transcript.innerHTML = "";
    if (!entries || entries.length === 0) {
      el.transcript.innerHTML = '<div class="mc-empty">No one has spoken yet.</div>';
      return;
    }
    entries.forEach((entry) => appendTranscriptEntry(entry));
    el.transcript.scrollTop = el.transcript.scrollHeight;
  }

  // ---- WebSocket --------------------------------------------------------

  let wsConnectionId = 0; // bumped on every connect() so stale sockets' events are ignored

  function connect(botId, botName) {
    currentBotId = botId;
    el.setup.hidden = true;
    el.main.hidden = false;
    showBotHeader(botName, botId);

    clearTimeout(reconnectTimer);
    setStatus("connecting");

    // A prior socket (e.g. from "Retry detection" while already connected)
    // must be torn down before opening a new one — otherwise both stay
    // registered server-side and every transcript update gets broadcast to
    // (and rendered by) both, duplicating each line.
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
      try { ws.close(); } catch {}
      ws = null;
    }

    const myConnectionId = ++wsConnectionId;

    try {
      ws = new WebSocket(MC_WS_BASE + encodeURIComponent(botId));
    } catch (e) {
      setStatus("disconnected");
      scheduleReconnect();
      return;
    }

    ws.onopen = () => {
      if (myConnectionId !== wsConnectionId) return;
      setStatus("connected");
      reconnectDelay = RECONNECT_MIN_MS;
    };

    ws.onmessage = (event) => {
      if (myConnectionId !== wsConnectionId) return;
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      handleMessage(msg);
    };

    ws.onclose = () => {
      if (myConnectionId !== wsConnectionId) return;
      setStatus("disconnected");
      scheduleReconnect();
    };

    ws.onerror = () => {
      if (myConnectionId !== wsConnectionId) return;
      setStatus("disconnected");
    };
  }

  function scheduleReconnect() {
    if (!currentBotId) return;
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => connect(currentBotId), reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, RECONNECT_MAX_MS);
  }

  function handleMessage(msg) {
    switch (msg.type) {
      case "init":
        if (msg.summary) renderSummary(msg.summary);
        renderTranscriptSnapshot(msg.transcript);
        break;
      case "summary_update":
        renderSummary(msg.summary);
        break;
      case "transcript_update":
        if (msg.entry) appendTranscriptEntry(msg.entry);
        break;
      case "info":
        renderSummary(msg.message);
        break;
      case "error":
        el.summary.textContent = `Error: ${msg.message || "something went wrong"}`;
        break;
      case "ping":
        break;
      default:
        break;
    }
  }

  // ---- Bot resolution -------------------------------------------------

  function getBotIdFromUrl() {
    const params = new URLSearchParams(window.location.search);
    return params.get("bot_id") || params.get("botId");
  }

  // Google Meet codes are three hyphen-separated lowercase groups, e.g.
  // "abc-defg-hij", and are the entire path for a real meeting (not a
  // lookup/landing page).
  function getMeetingCodeFromUrl() {
    const path = window.location.pathname.replace(/^\/+|\/+$/g, "");
    const match = path.match(/^[a-z]{2,5}-[a-z]{2,5}-[a-z]{2,5}$/i);
    return match ? match[0] : null;
  }

  function showSetup(message) {
    resetHeader();
    el.setupText.textContent = message;
    el.setup.hidden = false;
    el.main.hidden = true;
  }

  const DETECT_RETRY_MS = 5000;
  const DETECT_MAX_ATTEMPTS = 24; // ~2 minutes of auto-retry before requiring a manual click
  const DETECT_MESSAGE_TIMEOUT_MS = 10000; // guards against a stuck/unresponsive background worker

  let detectTimer = null;
  let detectToken = 0; // bumped on every fresh detection run so stale timers/callbacks no-op

  function stopDetection() {
    detectToken++;
    clearTimeout(detectTimer);
    detectTimer = null;
  }

  // Polls for an active bot instead of a single one-shot check — a bot that
  // is still Joining when the panel first loads would otherwise leave the
  // UI stuck showing "no bot found" even after it actually goes InMeeting.
  function findActiveBotForMeeting(meetingCode, attempt = 1) {
    stopDetection();
    const token = detectToken;

    showSetup(
      attempt === 1
        ? "Looking for an active bot in this meeting…"
        : `Looking for an active bot in this meeting… (attempt ${attempt}/${DETECT_MAX_ATTEMPTS})`
    );

    let responded = false;
    const watchdog = setTimeout(() => {
      if (responded || token !== detectToken) return;
      responded = true;
      retryOrGiveUp(meetingCode, attempt, "The background service didn't respond in time.");
    }, DETECT_MESSAGE_TIMEOUT_MS);

    chrome.runtime.sendMessage({ type: "mc_find_bot", meetingCode }, (response) => {
      if (responded || token !== detectToken) return;
      responded = true;
      clearTimeout(watchdog);

      if (chrome.runtime.lastError) {
        retryOrGiveUp(meetingCode, attempt, "Couldn't reach the extension background service.");
        return;
      }
      if (!response || !response.ok) {
        retryOrGiveUp(meetingCode, attempt, `Error contacting MeetStream: ${response?.error || "unknown error"}`);
        return;
      }
      if (!response.botId) {
        retryOrGiveUp(meetingCode, attempt, "No active bot found for this meeting.");
        return;
      }

      chrome.storage.local.set({
        [STORAGE_PREFIX + meetingCode]: { botId: response.botId, botName: response.botName },
      });
      connect(response.botId, response.botName);
    });
  }

  function retryOrGiveUp(meetingCode, attempt, message) {
    if (attempt >= DETECT_MAX_ATTEMPTS) {
      showSetup(`${message} Use the ⋮ menu to retry or enter a bot ID manually.`);
      return;
    }
    showSetup(`${message} Retrying…`);
    detectTimer = setTimeout(() => findActiveBotForMeeting(meetingCode, attempt + 1), DETECT_RETRY_MS);
  }

  function init() {
    const urlBotId = getBotIdFromUrl();
    if (urlBotId) {
      connect(urlBotId);
      return;
    }

    const meetingCode = getMeetingCodeFromUrl();
    if (!meetingCode) {
      showSetup("Couldn't detect a meeting code in this URL.");
      return;
    }

    chrome.storage.local.get(STORAGE_PREFIX + meetingCode, (result) => {
      const stored = result[STORAGE_PREFIX + meetingCode];
      if (stored && stored.botId) {
        connect(stored.botId, stored.botName);
      } else {
        findActiveBotForMeeting(meetingCode);
      }
    });
  }

  init();
})();
