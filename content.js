(function () {
  "use strict";

  const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
  const ROOT_ID = "minerva-copilot-root";
  const FRAME_TEXT_SOURCE = "minerva-inquiry-copilot-frame-text";
  const FRAME_TEXT_REQUEST = "minerva-inquiry-copilot-request-frame-text";
  const state = {
    settings: null,
    lastSignature: "",
    currentInquiry: null,
    currentSuggestion: null,
    copied: false,
    minimized: false,
    analysisTimer: null,
    observer: null,
    frameTexts: new Map()
  };

  if (window.top !== window) {
    initFrameBridge();
    return;
  }

  init();

  async function init() {
    state.settings = await getSettings();
    injectRoot();
    renderIdle("Open an inquiry and I will analyze it automatically when I can read the visible email.");
    installFrameTextListener();
    installNavigationHooks();
    observePage();
    requestFrameTexts();
    scheduleAnalyze("initial");
  }

  function initFrameBridge() {
    const frameId = `${location.href || "frame"}-${Math.random().toString(36).slice(2)}`;
    let lastText = "";

    function sendFrameText() {
      const text = cleanText(document.body ? document.body.innerText || "" : "");
      if (!text || text === lastText) return;
      lastText = text;
      window.top.postMessage({
        source: FRAME_TEXT_SOURCE,
        frameId,
        href: location.href,
        text
      }, "*");
    }

    window.addEventListener("message", (event) => {
      if (event.data && event.data.source === FRAME_TEXT_REQUEST) sendFrameText();
    });

    const observer = new MutationObserver(sendFrameText);
    const target = document.body || document.documentElement;
    if (target) {
      observer.observe(target, {
        childList: true,
        subtree: true,
        characterData: true
      });
    }

    setTimeout(sendFrameText, 250);
    setInterval(sendFrameText, 2000);
  }

  function installFrameTextListener() {
    window.addEventListener("message", (event) => {
      const data = event.data || {};
      if (data.source !== FRAME_TEXT_SOURCE) return;
      const text = cleanText(data.text || "");
      if (text.length < 40) return;
      state.frameTexts.set(data.frameId || data.href || "unknown-frame", {
        href: data.href || "",
        text,
        updatedAt: Date.now()
      });
      scheduleAnalyze("frame-text");
    });
  }

  function requestFrameTexts() {
    for (const frame of document.querySelectorAll("iframe")) {
      try {
        frame.contentWindow.postMessage({ source: FRAME_TEXT_REQUEST }, "*");
      } catch (error) {
        // Some frames are intentionally inaccessible; child content scripts can still report back.
      }
    }
  }

  function injectRoot() {
    if (document.getElementById(ROOT_ID)) return;
    const root = document.createElement("div");
    root.id = ROOT_ID;
    document.documentElement.appendChild(root);
  }

  function renderShell(content) {
    const root = document.getElementById(ROOT_ID);
    root.className = state.minimized ? "mc-collapsed" : "";
    root.innerHTML = `
      <div class="mc-card">
        <div class="mc-header">
          <div class="mc-title">
            <span>Inquiry Copilot</span>
            <span>Suggestions only. You stay in control.</span>
          </div>
          <div class="mc-header-actions">
            <button type="button" class="mc-icon-button" data-mc-action="minimize" title="Minimize">${state.minimized ? "Open" : "Hide"}</button>
          </div>
        </div>
        <div class="mc-body">${content}</div>
      </div>
    `;
    root.querySelector('[data-mc-action="minimize"]').addEventListener("click", () => {
      state.minimized = !state.minimized;
      root.classList.toggle("mc-collapsed", state.minimized);
      const button = root.querySelector('[data-mc-action="minimize"]');
      if (button) button.textContent = state.minimized ? "Open" : "Hide";
    });
  }

  function renderIdle(message) {
    renderShell(`
      <div class="mc-section">
        <div>${escapeHtml(message)}</div>
        <div class="mc-button-row">
          <button type="button" class="mc-button mc-button-primary" data-mc-action="analyze">Analyze current inquiry</button>
        </div>
      </div>
      <div class="mc-section mc-small mc-muted">
        It will only draft when the incoming email's To field directly includes admissions@minerva.edu or info@minerva.edu.
      </div>
    `);
    bindAction("analyze", () => analyzeNow("manual"));
  }

  function renderLoading() {
    renderShell(`
      <div class="mc-section">
        Reading the visible inquiry and checking the recipient rule...
      </div>
    `);
  }

  function renderNoInquiry(reason, debugInfo) {
    renderShell(`
      <div class="mc-alert">
        ${escapeHtml(reason)}
      </div>
      <div class="mc-button-row">
        <button type="button" class="mc-button mc-button-primary" data-mc-action="analyze">Try again</button>
      </div>
      ${debugInfo ? `<div class="mc-section"><div class="mc-label">Debug readout</div><div class="mc-debug">${escapeHtml(debugInfo)}</div></div>` : ""}
    `);
    bindAction("analyze", () => analyzeNow("manual"));
  }

  function renderRecipientBlocked(inquiry, reason) {
    state.currentInquiry = inquiry;
    state.currentSuggestion = null;
    renderShell(`
      ${renderContactWarning(inquiry)}
      ${renderContactSection(inquiry)}
      ${renderPastInteractionSection(inquiry)}
      <div class="mc-alert mc-alert-danger">
        ${escapeHtml(reason)}
        <br><br>
        Recommendation: do not analyze this email. Resolve, route, or review manually.
      </div>
      ${renderExtractedFields(inquiry)}
      <div class="mc-button-row">
        <button type="button" class="mc-button" data-mc-action="log-resolve">Log resolve recommendation</button>
        <button type="button" class="mc-button mc-button-primary" data-mc-action="analyze">Re-check</button>
      </div>
    `);
    bindAction("log-resolve", () => logOutcome("resolved"));
    bindAction("analyze", () => analyzeNow("manual"));
  }

  function renderSuggestion(inquiry, suggestion) {
    state.currentInquiry = inquiry;
    state.currentSuggestion = suggestion;
    const confidenceClass = suggestion.confidence === "high" ? "mc-pill-high" : suggestion.confidence === "low" ? "mc-pill-low" : "";

    renderShell(`
      ${suggestion.aiError ? `<div class="mc-alert">${escapeHtml(suggestion.aiError)}</div>` : ""}
      ${renderContactWarning(inquiry)}
      ${renderContactSection(inquiry)}
      ${renderPastInteractionSection(inquiry)}
      ${renderExtractedFields(inquiry)}
      <div class="mc-section">
        <div class="mc-label">Recommended action</div>
        <strong>${escapeHtml(suggestion.action || "Reply")}</strong>
        <div class="mc-pill-row">
          <span class="mc-pill ${confidenceClass}">Confidence: ${escapeHtml(suggestion.confidence || "medium")}</span>
        </div>
      </div>
      <div class="mc-section">
        <div class="mc-label">Demanded action</div>
        <div>${escapeHtml(suggestion.demandedAction || "")}</div>
      </div>
      <div class="mc-section">
        <div class="mc-label">Context</div>
        <div>${escapeHtml(suggestion.contextSummary || "")}</div>
      </div>
      ${renderSnippetProofSections(suggestion)}
      ${renderDraftSection(suggestion)}
      <div class="mc-section">
        <div class="mc-label">After you act</div>
        <div class="mc-hint">After you copy, send, or resolve, save what happened so future suggestions can use it.</div>
        <textarea class="mc-input" rows="3" data-mc-field="feedback" placeholder="Feedback for future suggestions, if any"></textarea>
        <div style="height: 8px"></div>
        <textarea class="mc-input" rows="3" data-mc-field="human-response" placeholder="Final response you actually sent, if changed"></textarea>
        <div style="height: 8px"></div>
        <select class="mc-select" data-mc-field="final-status">
          <option value="">Choose final status...</option>
          <option value="sent and resolved">Sent and resolved</option>
          <option value="sent">Sent</option>
          <option value="resolved">Resolved</option>
          <option value="manual review">Manual review</option>
          <option value="not used">Not used</option>
        </select>
        <div class="mc-button-row">
          <button type="button" class="mc-button" data-mc-action="save-outcome">Save outcome</button>
        </div>
      </div>
    `);

    bindAction("copy", copyDraft);
    bindAction("regenerate", () => analyzeNow("regenerate"));
    bindAction("save-outcome", () => logOutcome());
  }

  function renderDraftSection(suggestion) {
    if (!suggestion.draft) {
      return `
        <div class="mc-section">
          <div class="mc-label">No suggested response</div>
          <div class="mc-alert mc-alert-danger">
            ${escapeHtml(suggestion.noDraftReason || "No response was generated because no saved reply was similar enough to use.")}
          </div>
          <div class="mc-button-row">
            <button type="button" class="mc-button" data-mc-action="regenerate">Re-check</button>
          </div>
        </div>
      `;
    }

    return `
      <div class="mc-section">
        <div class="mc-label">Suggested response</div>
        <textarea class="mc-draft" data-mc-field="draft">${escapeHtml(suggestion.draft || "")}</textarea>
        <div class="mc-button-row">
          <button type="button" class="mc-button mc-button-primary" data-mc-action="copy">Copy response</button>
          <button type="button" class="mc-button" data-mc-action="regenerate">Re-do</button>
        </div>
      </div>
    `;
  }

  function renderExtractedFields(inquiry) {
    return `
      <div class="mc-section">
        <div class="mc-label">Extracted fields</div>
        <div class="mc-field"><b>From</b><span>${escapeHtml(inquiry.from || "Not found")}</span></div>
        <div class="mc-field"><b>To</b><span>${escapeHtml(inquiry.to || "Not found")}</span></div>
        <div class="mc-field"><b>Cc</b><span>${escapeHtml(inquiry.cc || "Not found")}</span></div>
        <div class="mc-field"><b>Subject</b><span>${escapeHtml(inquiry.subject || "Not found")}</span></div>
        <div class="mc-field"><b>Thread</b><span>${inquiry.isThread ? "Visible thread detected" : "Single visible message"}</span></div>
        <div class="mc-field"><b>ID</b><span>${escapeHtml(inquiry.threadId || "Pending")}</span></div>
      </div>
    `;
  }

  function renderContactWarning(inquiry) {
    const warning = inquiry.applicant?.warning || "";
    if (!warning) return "";
    return `<div class="mc-alert mc-alert-danger">${escapeHtml(warning)}</div>`;
  }

  function renderContactSection(inquiry) {
    const contact = inquiry.applicant || {};
    return `
      <div class="mc-section">
        <div class="mc-label">Contact</div>
        <div class="mc-field"><b>First</b><span>${escapeHtml(contact.firstName || "Not found")}</span></div>
        <div class="mc-field"><b>Last</b><span>${escapeHtml(contact.lastName || "Not found")}</span></div>
        <div class="mc-field"><b>Email</b><span>${escapeHtml(contact.email || "Not found")}</span></div>
      </div>
    `;
  }

  function renderSnippetProofSections(suggestion) {
    if (!suggestion.draft && !(suggestion.fromSnippets || []).length && !(suggestion.addedByCopilot || []).length) {
      return "";
    }

    const fromItems = (suggestion.fromSnippets || []).map((item) => `
      <div class="mc-proof-item">
        <strong>${escapeHtml(item.citation || "Saved reply")}</strong>
        <div>${escapeHtml(item.point || "")}</div>
      </div>
    `).join("");
    const addedItems = (suggestion.addedByCopilot || []).map((item) => `
      <div class="mc-proof-item">
        <strong>${escapeHtml(item.label || "Added by copilot")}</strong>
        <div>${escapeHtml(item.point || "")}</div>
      </div>
    `).join("");

    return `
      <div class="mc-section">
        <div class="mc-proof-box mc-proof-good">
          <div class="mc-label">What's from the snippets</div>
          ${fromItems || '<div>No exact saved-reply text was copied.</div>'}
        </div>
        <div class="mc-proof-box mc-proof-added">
          <div class="mc-label">What's not in the snippets</div>
          ${addedItems || '<div>No extra wording was added.</div>'}
        </div>
      </div>
    `;
  }

  function renderPastInteractionSection(inquiry) {
    const visibleSummary = inquiry.visibleThreadSummary || "";
    const logSummary = inquiry.pastInteractionSummary || "No earlier saved activity found for this sender.";
    return `
      <div class="mc-section">
        <div class="mc-label">Past interactions</div>
        ${visibleSummary ? `<div class="mc-thread-summary">${escapeHtml(visibleSummary)}</div>` : ""}
        <div class="${visibleSummary ? "mc-small mc-muted mc-saved-activity" : ""}">${escapeHtml(visibleSummary ? `Earlier saved activity: ${logSummary}` : logSummary)}</div>
      </div>
    `;
  }

  async function analyzeNow(reason) {
    renderLoading();
    state.settings = await getSettings();
    const extraction = extractInquiry();
    if (!extraction.inquiry) {
      if (extraction.view === "inbox-list") {
        resetCurrentInquiry();
        renderIdle("Open an inquiry from the inbox list and I will analyze it when the conversation opens.");
        return;
      }
      renderNoInquiry(extraction.reason, extraction.debugInfo);
      return;
    }

    const inquiry = extraction.inquiry;
    inquiry.threadId = await getThreadId(inquiry);
    inquiry.applicant = analyzeApplicant(inquiry);
    inquiry.visibleThreadSummary = createVisibleThreadSummary(inquiry);
    inquiry.pastInteractionSummary = await getPastInteractionSummary(inquiry);
    const recipientCheck = checkDirectRecipient(inquiry, state.settings.recipientAddresses);
    if (!recipientCheck.ok) {
      renderRecipientBlocked(inquiry, recipientCheck.reason);
      return;
    }

    const localSuggestion = MinervaCopilotKnowledge.createLocalSuggestion(inquiry);
    const response = await sendMessage({
      type: "GENERATE_DRAFT",
      inquiry,
      localSuggestion,
      reason
    });

    const suggestion = response.ok ? response.suggestion : {
      ...localSuggestion,
      aiError: response.error || "Draft generation failed."
    };
    renderSuggestion(inquiry, suggestion);
  }

  function scheduleAnalyze(reason) {
    clearTimeout(state.analysisTimer);
    state.analysisTimer = setTimeout(async () => {
      if (!state.settings || !state.settings.autoAnalyze) return;
      const extraction = extractInquiry();
      if (!extraction.inquiry) {
        if (extraction.view === "inbox-list" && state.lastSignature !== "inbox-list") {
          state.lastSignature = "inbox-list";
          resetCurrentInquiry();
          renderIdle("Open an inquiry from the inbox list and I will analyze it when the conversation opens.");
        }
        return;
      }
      const signature = createSignature(extraction.inquiry);
      if (signature === state.lastSignature) return;
      state.lastSignature = signature;
      await analyzeNow(reason);
    }, 900);
  }

  function observePage() {
    if (state.observer) state.observer.disconnect();
    state.observer = new MutationObserver(() => {
      requestFrameTexts();
      scheduleAnalyze("page-change");
    });
    state.observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true
    });
  }

  function installNavigationHooks() {
    const originalPushState = history.pushState;
    const originalReplaceState = history.replaceState;
    history.pushState = function (...args) {
      originalPushState.apply(this, args);
      scheduleAnalyze("navigation");
    };
    history.replaceState = function (...args) {
      originalReplaceState.apply(this, args);
      scheduleAnalyze("navigation");
    };
    window.addEventListener("popstate", () => scheduleAnalyze("navigation"));
  }

  function extractInquiry() {
    const pageText = cleanText(document.body?.innerText || "");
    if (isInboxListView(pageText)) {
      state.frameTexts.clear();
      return {
        inquiry: null,
        view: "inbox-list",
        reason: "Open an inquiry from the inbox list and I will analyze it when the conversation opens.",
        debugInfo: ""
      };
    }

    const candidates = findCandidateRoots();
    const best = candidates[0];
    if (!best || best.score < 8) {
      return {
        inquiry: null,
        reason: "I cannot confidently find an opened inquiry yet.",
        debugInfo: candidates.slice(0, 3).map((candidate) => `score ${candidate.score}: ${candidate.preview}`).join("\n\n")
      };
    }

    const text = cleanText(best.text);
    const inboundHeader = findInboundHeaderBlock(text);
    const slateSentHeader = findSlateSentHeader(text);
    const conversationEmail = extractConversationEmail(text);
    if (!inboundHeader && isInboxListView(text)) {
      return {
        inquiry: null,
        view: "inbox-list",
        reason: "Open an inquiry from the inbox list and I will analyze it when the conversation opens.",
        debugInfo: ""
      };
    }

    const from = inboundHeader?.from || buildFromValue(slateSentHeader?.fromName, conversationEmail) || extractHeaderValue(text, ["from"]) || conversationEmail;
    const to = inboundHeader?.to || slateSentHeader?.to || extractHeaderValue(text, ["to"]);
    const cc = inboundHeader?.cc || extractHeaderValue(text, ["cc"]);
    const subject = inboundHeader?.subject || extractHeaderValue(text, ["subject"]);
    const currentEmail = extractCurrentEmail(inboundHeader?.messageText || text);
    const isThread = detectThread(text);

    return {
      inquiry: {
        url: location.href,
        from,
        to,
        cc,
        subject,
        currentEmail,
        threadText: text.slice(0, 12000),
        isThread
      },
      reason: "",
      debugInfo: `score ${best.score}\n${text.slice(0, 700)}`
    };
  }

  function findCandidateRoots() {
    const selectors = [
      "main",
      "article",
      "section",
      "[role='main']",
      "[class*='email']",
      "[class*='Email']",
      "[class*='message']",
      "[class*='Message']",
      "[class*='thread']",
      "[class*='Thread']",
      "[class*='conversation']",
      "[class*='Conversation']",
      "[class*='inquiry']",
      "[class*='Inquiry']",
      "[class*='inbox']",
      "[class*='Inbox']"
    ];
    const roots = new Set([document.body]);
    for (const selector of selectors) {
      for (const node of document.querySelectorAll(selector)) {
        if (isVisible(node)) roots.add(node);
      }
    }

    const rootCandidates = Array.from(roots)
      .map((element) => {
        const text = cleanText(element.innerText || "");
        return {
          element,
          text,
          score: scoreCandidate(text),
          preview: text.slice(0, 180).replace(/\n/g, " ")
        };
      })
      .filter((candidate) => candidate.text.length > 80);

    const pageText = cleanText(document.body?.innerText || "");
    if (isInboxListView(pageText)) {
      state.frameTexts.clear();
      return rootCandidates.sort((a, b) => b.score - a.score);
    }

    const frameCandidates = getFrameTextCandidates();
    return rootCandidates.concat(frameCandidates).sort((a, b) => b.score - a.score);
  }

  function scoreCandidate(text) {
    const lower = text.toLowerCase();
    let score = 0;
    const emailCount = (text.match(EMAIL_RE) || []).length;
    score += Math.min(emailCount, 10) * 2;
    if (/\bfrom\b/i.test(text)) score += 3;
    if (/\bto\b/i.test(text)) score += 3;
    if (/\bsubject\b/i.test(text)) score += 2;
    if (findInboundHeaderBlock(text)) score += 10;
    if (lower.includes("admissions@minerva.edu")) score += 6;
    if (lower.includes("info@minerva.edu")) score += 6;
    if (lower.includes("recipient via email to")) score -= 2;
    if (isInboxListView(text)) score -= 20;
    if (/\b(reply|resolve|assigned|inquiry|conversation|message)\b/i.test(text)) score += 2;
    if (text.length > 250) score += 2;
    if (text.length > 20000) score -= 8;
    return score;
  }

  function getFrameTextCandidates() {
    const seen = new Set();
    const candidates = [];

    function addFrameText(text, href) {
      const cleaned = cleanText(text);
      if (cleaned.length < 80 || seen.has(cleaned)) return;
      seen.add(cleaned);
      candidates.push({
        element: null,
        text: cleaned,
        score: scoreCandidate(cleaned) + 4,
        preview: `${href ? `[frame] ${href} ` : "[frame] "}${cleaned.slice(0, 160).replace(/\n/g, " ")}`
      });
    }

    for (const frame of document.querySelectorAll("iframe")) {
      try {
        const frameDoc = frame.contentDocument;
        addFrameText(frameDoc?.body?.innerText || "", frame.src || "");
      } catch (error) {
        // Cross-frame reads can fail; the frame bridge covers accessible child frames.
      }
    }

    for (const frame of state.frameTexts.values()) {
      addFrameText(frame.text, frame.href);
    }

    return candidates;
  }

  function findInboundHeaderBlock(text) {
    const lines = headerAwareLines(text);
    for (let index = 0; index < lines.length; index += 1) {
      if (!/^from\s*:/i.test(lines[index])) continue;

      const end = Math.min(lines.length, index + 18);
      const blockLines = lines.slice(index, end);
      const from = readHeaderFromLines(blockLines, "from");
      const to = readHeaderFromLines(blockLines, "to");
      if (!from || !to) continue;

      const nextFrom = findNextHeaderIndex(lines, index + 1, "from");
      return {
        from,
        to,
        cc: readHeaderFromLines(blockLines, "cc"),
        subject: readHeaderFromLines(blockLines, "subject"),
        messageText: lines.slice(index, nextFrom > -1 ? nextFrom : lines.length).join("\n")
      };
    }
    return null;
  }

  function readHeaderFromLines(lines, label) {
    const labelPattern = new RegExp(`^${escapeRegExp(label)}\\s*:\\s*(.*)$`, "i");
    const nextHeaderPattern = /^(from|sent|date|to|cc|bcc|subject)\s*:/i;
    for (let index = 0; index < lines.length; index += 1) {
      const match = lines[index].match(labelPattern);
      if (!match) continue;
      if (match[1]) return match[1].replace(/\s+/g, " ").trim();
      const next = lines[index + 1] || "";
      return next && !nextHeaderPattern.test(next) ? next.replace(/\s+/g, " ").trim() : "";
    }
    return "";
  }

  function findNextHeaderIndex(lines, start, label) {
    const pattern = new RegExp(`^${escapeRegExp(label)}\\s*:`, "i");
    for (let index = start; index < lines.length; index += 1) {
      if (pattern.test(lines[index])) return index;
    }
    return -1;
  }

  function findSlateSentHeader(text) {
    const lines = headerAwareLines(text);
    for (const line of lines) {
      const match = line.match(/\bsent from\s+(.+?)\s+to\s+(.+)$/i);
      if (!match) continue;
      return {
        fromName: match[1].trim(),
        to: match[2].trim()
      };
    }
    return null;
  }

  function buildFromValue(name, email) {
    const cleanName = String(name || "").trim();
    const cleanEmail = String(email || "").trim();
    if (cleanName && cleanEmail) return `${cleanName} <${cleanEmail}>`;
    return cleanName || cleanEmail || "";
  }

  function extractConversationEmail(text) {
    const match = cleanText(text).match(/\bconversation with\s+([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i);
    return match ? match[1].trim() : "";
  }

  function extractSlateReplyRecipient(text) {
    const lines = headerAwareLines(text);
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      const inline = line.match(/^recipient\s+via email to\s+(.+)$/i);
      if (inline) return inline[1].trim();
      if (/^recipient\s*$/i.test(line)) {
        const next = lines[index + 1] || "";
        const nextMatch = next.match(/^via email to\s+(.+)$/i);
        if (nextMatch) return nextMatch[1].trim();
      }
    }
    return "";
  }

  function extractHeaderValue(text, labels) {
    const lines = headerAwareLines(text);
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      for (const label of labels) {
        const inline = line.match(new RegExp(`^${escapeRegExp(label)}\\s*:?\\s+(.+)$`, "i"));
        if (inline && inline[1] && !looksLikeHeaderLabel(inline[1])) return inline[1].trim();
        if (line.toLowerCase() === label.toLowerCase() || line.toLowerCase() === `${label.toLowerCase()}:`) {
          const next = lines[index + 1] || "";
          if (next && !looksLikeHeaderLabel(next)) return next.trim();
        }
      }
    }
    return "";
  }

  function extractCurrentEmail(text) {
    const lines = headerAwareLines(text);
    let start = 0;
    const headerLimit = Math.min(lines.length, 45);
    for (let index = 0; index < headerLimit; index += 1) {
      if (/^(from|to|cc|bcc|subject|date|sent)\s*:?/i.test(lines[index].trim())) {
        start = index + 1;
      }
    }

    let end = lines.length;
    for (let index = Math.max(start + 3, 0); index < lines.length; index += 1) {
      const line = lines[index].trim();
      if (/^on .+ wrote:?$/i.test(line) || /^-{2,}\s*original message\s*-{2,}$/i.test(line)) {
        end = index;
        break;
      }
      if (index > start + 6 && /^from\s*:/i.test(line)) {
        end = index;
        break;
      }
    }

    const body = lines
      .slice(start, end)
      .filter((line) => !/^(from|to|cc|bcc|subject|date|sent)\s*:?/i.test(line.trim()))
      .join("\n")
      .trim();

    return body || cleanText(text).slice(0, 4000);
  }

  function headerAwareLines(text) {
    return cleanText(text)
      .replace(/[ \t]+(From|Sent|Date|To|Cc|Bcc|Subject):/g, "\n$1:")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  }

  function isInboxListView(text) {
    const lower = cleanText(text).toLowerCase();
    const hasInboxTable =
      /\breceived\b/.test(lower) &&
      /\bmessage\b/.test(lower) &&
      /\bsender\b/.test(lower) &&
      /\brole\b/.test(lower);
    const hasOpenConversation =
      /\bconversation with\b/.test(lower) ||
      /\bsend and resolve\b/.test(lower) ||
      /\bfrom\s*:/.test(lower) ||
      /\brecipient\s+via email to\b/.test(lower);

    return hasInboxTable && !hasOpenConversation;
  }

  function detectThread(text) {
    const fromCount = (text.match(/\bfrom\s*:/gi) || []).length;
    const wroteCount = (text.match(/\bon .+ wrote:?/gi) || []).length;
    const originalMessage = /original message/i.test(text);
    return fromCount > 1 || wroteCount > 0 || originalMessage;
  }

  function createVisibleThreadSummary(inquiry) {
    const threadText = cleanText(inquiry.threadText || "");
    if (!inquiry.isThread || threadText.length < 160) return "";

    const contactEmail = inquiry.applicant?.email || extractEmail(inquiry.from) || extractConversationEmail(threadText);
    const staffContacts = extractMinervaThreadContacts(threadText);
    const quotedText = removeFirstOccurrence(threadText, inquiry.currentEmail || "");
    const latestTopics = detectQuestionTopics(inquiry.currentEmail || "");
    const earlierTopics = detectQuestionTopics(quotedText);
    const priorActions = detectPriorMinervaActions(quotedText || threadText);
    const participants = formatParticipants(contactEmail, staffContacts);
    const sentences = [];

    let firstSentence = `Visible thread shows earlier messages between ${participants}.`;
    if (earlierTopics.length) {
      firstSentence = `Visible thread shows earlier messages between ${participants}, including earlier discussion of ${formatPlainList(earlierTopics)}.`;
    }
    sentences.push(firstSentence);

    if (latestTopics.length) {
      sentences.push(`The latest message asks about ${formatPlainList(latestTopics)}.`);
    } else {
      sentences.push("The latest message is a follow-up in the same thread.");
    }

    if (priorActions.length) {
      sentences.push(`A prior Minerva reply ${formatPlainList(priorActions)}.`);
    } else {
      sentences.push("A prior Minerva reply is visible in the quoted thread.");
    }

    const pendingTopics = latestTopics.length ? formatPlainList(latestTopics) : "the latest follow-up";
    sentences.push(`Pending: respond to ${pendingTopics}.`);

    return sentences.slice(0, 4).join(" ");
  }

  function extractMinervaThreadContacts(text) {
    const contacts = [];
    const seen = new Set();

    function addContact(value) {
      const cleaned = String(value || "").replace(/\s+/g, " ").trim();
      const key = cleaned.toLowerCase();
      if (!cleaned || seen.has(key)) return;
      seen.add(key);
      contacts.push(cleaned);
    }

    let match;
    const namedEmailPattern = /\{\{([^}]+)\}\}\s*<([A-Z0-9._%+-]+@minerva\.edu)>/gi;
    while ((match = namedEmailPattern.exec(text))) {
      addContact(`${cleanPersonName(match[1]) || match[1].trim()} <${match[2]}>`);
    }

    const quotedEmailPattern = /"?([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,3})"?\s*<([A-Z0-9._%+-]+@minerva\.edu)>/gi;
    while ((match = quotedEmailPattern.exec(text))) {
      const name = cleanPersonName(match[1]);
      addContact(name ? `${name} <${match[2]}>` : match[2]);
    }

    const staffNamePattern = /(?:^|\n)\s*([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3})\s*\n\s*Admissions (?:Coordinator|Counselor|Office|Team)\b/gi;
    while ((match = staffNamePattern.exec(text))) {
      addContact(cleanPersonName(match[1]));
    }

    for (const email of text.match(/[A-Z0-9._%+-]+@minerva\.edu/gi) || []) {
      if (/^(admissions|info)@minerva\.edu$/i.test(email)) addContact(email.toLowerCase());
    }

    return contacts.slice(0, 3);
  }

  function detectQuestionTopics(text) {
    const lower = String(text || "").toLowerCase().replace(/\s+/g, " ");
    const topics = [];

    function add(label, pattern) {
      if (pattern.test(lower) && !topics.includes(label)) topics.push(label);
    }

    add("enrollment or admission requirements", /\b(enroll|enrol|admission requirements|application requirements|international students?)\b/);
    add("visa needs", /\b(visa|i-20|student visa|immigration)\b/);
    add("entrance exams or required tests", /\b(entrance exam|exam|test|sat|act|toefl|ielts)\b/);
    add("scholarship or financial aid", /\b(scholarship|financial aid|full ride|fully funded|tuition|loan|family contribution|unable to pay)\b/);
    add("fees", /\b(registration fee|application fee|fee waiver|fees?)\b/);
    add("transfer admission", /\btransfer\b/);
    add("courses or majors", /\b(course|major|program|programme|field of study)\b/);

    return topics.slice(0, 5);
  }

  function detectPriorMinervaActions(text) {
    const lower = String(text || "").toLowerCase().replace(/\s+/g, " ");
    const actions = [];

    function add(label, pattern) {
      if (pattern.test(lower) && !actions.includes(label)) actions.push(label);
    }

    add("directed the contact to financialaid@minerva.edu for financial aid questions", /financialaid@minerva\.edu|financial aid team/);
    add("explained that Minerva classes are conducted in English", /classes at minerva are conducted in english|english fluency/);
    add("said TOEFL, IELTS, or other standardized English tests are not required", /toefl|ielts|standardized english/);
    add("shared an admissions-process link", /admission process|instagram\.com\/reel|learn more about our admission/);
    add("answered application fee or fee-waiver information", /fee waiver|application fee is|registration fee is/);

    return actions.slice(0, 3);
  }

  function formatParticipants(contactEmail, staffContacts) {
    const contact = contactEmail || "the contact";
    if (!staffContacts.length) return `${contact} and Minerva`;
    return `${contact} and ${formatPlainList(staffContacts)}`;
  }

  function formatPlainList(items) {
    const values = (items || []).map((item) => String(item || "").trim()).filter(Boolean);
    if (values.length === 0) return "";
    if (values.length === 1) return values[0];
    if (values.length === 2) return `${values[0]} and ${values[1]}`;
    return `${values.slice(0, -1).join(", ")}, and ${values[values.length - 1]}`;
  }

  function removeFirstOccurrence(text, value) {
    const source = String(text || "");
    const target = String(value || "").trim();
    if (!target) return source;
    const index = source.indexOf(target);
    if (index === -1) return source;
    return `${source.slice(0, index)}${source.slice(index + target.length)}`;
  }

  function checkDirectRecipient(inquiry, configuredRecipients) {
    const recipients = (configuredRecipients || [])
      .map((item) => item.toLowerCase().trim())
      .filter(Boolean);
    const toValue = String(inquiry.to || "").toLowerCase();
    const ccValue = String(inquiry.cc || "").toLowerCase();

    if (!toValue) {
      return {
        ok: false,
        reason: "I could not confirm the incoming email's To field, so I should not analyze this email."
      };
    }

    const directMatches = recipients.filter((recipient) => toValue.includes(recipient));
    if (directMatches.length > 0) {
      return { ok: true, reason: "" };
    }

    const ccMatches = recipients.filter((recipient) => ccValue.includes(recipient));
    if (ccMatches.length > 0) {
      return {
        ok: false,
        reason: "Admissions or Info appears to be copied, not directly addressed."
      };
    }

    return {
      ok: false,
      reason: "This incoming email is not visibly addressed directly to admissions@minerva.edu or info@minerva.edu."
    };
  }

  function resetCurrentInquiry() {
    state.currentInquiry = null;
    state.currentSuggestion = null;
    state.copied = false;
  }

  function analyzeApplicant(inquiry) {
    const email = extractEmail(inquiry.from) || extractConversationEmail(inquiry.threadText);
    const displayName = extractDisplayName(inquiry.from);
    const bodyName = extractApplicantNameFromText([
      inquiry.currentEmail,
      inquiry.threadText
    ].join("\n"));
    const displayNameUnknown = isUnknownName(displayName);
    const fullName = displayName && !displayNameUnknown ? displayName : bodyName;
    const nameParts = splitPersonName(fullName);
    const warning = displayNameUnknown
      ? `Slate is showing this sender's name as unknown. ${fullName ? `I found "${fullName}" in the message. ` : ""}This person may not be signed in or matched in Slate, so review before replying.`
      : "";

    return {
      email,
      displayName,
      fullName,
      firstName: nameParts.firstName,
      lastName: nameParts.lastName,
      warning
    };
  }

  function extractEmail(value) {
    const match = String(value || "").match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    return match ? match[0] : "";
  }

  function extractDisplayName(fromValue) {
    const value = String(fromValue || "").trim();
    const angleMatch = value.match(/^(.+?)\s*<[^>]+>/);
    const raw = angleMatch ? angleMatch[1] : value.includes("@") ? "" : value;
    return raw.replace(/^["']|["']$/g, "").replace(/\s+/g, " ").trim();
  }

  function isUnknownName(name) {
    const value = String(name || "").trim();
    if (!value) return false;
    const nonSpace = value.replace(/\s/g, "");
    return /\?{2,}|unknown|not found|undefined|�/i.test(value) || /^[?]+$/.test(nonSpace);
  }

  function extractApplicantNameFromText(text) {
    const cleaned = cleanText(text);
    const patterns = [
      /\bmy name is\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3})/i,
      /\bi am\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3})\b/i,
      /(?:sincerely|best regards|regards|warm regards),?\s*\n\s*([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3})/i
    ];

    for (const pattern of patterns) {
      const match = cleaned.match(pattern);
      if (!match) continue;
      const candidate = cleanPersonName(match[1]);
      if (candidate) return candidate;
    }

    return "";
  }

  function cleanPersonName(name) {
    const candidate = String(name || "")
      .replace(/[.,;:]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!candidate || candidate.includes("@")) return "";
    if (/admissions|team|university|office|hello|dear/i.test(candidate)) return "";
    return candidate;
  }

  function splitPersonName(fullName) {
    const parts = cleanPersonName(fullName).split(" ").filter(Boolean);
    return {
      firstName: parts[0] || "",
      lastName: parts.length > 1 ? parts[parts.length - 1] : ""
    };
  }

  async function getPastInteractionSummary(inquiry) {
    const email = inquiry.applicant?.email || extractEmail(inquiry.from);
    if (!email) return "No earlier copilot activity found for this sender.";

    const response = await sendMessage({ type: "GET_LOGS" });
    if (!response.ok) return "I could not check earlier copilot activity right now.";

    const rows = (response.logs || [])
      .filter((row) => String(row.email_from || "").toLowerCase().includes(email.toLowerCase()))
      .sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));

    if (rows.length === 0) return "No earlier copilot activity found for this sender.";

    const latest = rows[0];
    const date = formatShortDate(latest.timestamp);
    const status = latest.final_status ? ` Last saved status: ${latest.final_status}.` : "";
    const topic = latest.demanded_action ? ` Last topic: ${latest.demanded_action}.` : "";
    return `Earlier copilot activity found: ${rows.length} logged interaction${rows.length === 1 ? "" : "s"}; most recent on ${date}.${status}${topic}`;
  }

  function formatShortDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "an earlier date";
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric"
    }).format(date);
  }

  async function copyDraft() {
    const draftField = document.querySelector("[data-mc-field='draft']");
    const text = draftField ? draftField.value : state.currentSuggestion?.draft || "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch (error) {
      draftField.select();
      document.execCommand("copy");
    }
    state.copied = true;
    await logOutcome("", { copiedOnly: true, draftOverride: text });
    flashButton("copy", "Copied");
  }

  async function logOutcome(statusOverride, options = {}) {
    if (!state.currentInquiry) return;
    const draftField = document.querySelector("[data-mc-field='draft']");
    const feedbackField = document.querySelector("[data-mc-field='feedback']");
    const humanResponseField = document.querySelector("[data-mc-field='human-response']");
    const finalStatusField = document.querySelector("[data-mc-field='final-status']");
    const suggestion = state.currentSuggestion || {};
    const finalStatus = statusOverride || (finalStatusField ? finalStatusField.value : "");

    if (!options.copiedOnly && !finalStatus) {
      if (finalStatusField) {
        finalStatusField.classList.add("mc-field-error");
        setTimeout(() => finalStatusField.classList.remove("mc-field-error"), 1600);
      }
      flashButton("save-outcome", "Choose status");
      return;
    }

    const record = {
      timestamp: new Date().toISOString(),
      email_from: state.currentInquiry.from,
      email_to: state.currentInquiry.to,
      subject: state.currentInquiry.subject,
      contact_first_name: state.currentInquiry.applicant?.firstName || "",
      contact_last_name: state.currentInquiry.applicant?.lastName || "",
      contact_full_name: state.currentInquiry.applicant?.fullName || "",
      contact_name_warning: state.currentInquiry.applicant?.warning || "",
      email_content: state.currentInquiry.currentEmail,
      part_of_thread_y_n: state.currentInquiry.isThread ? "Y" : "N",
      thread_id: state.currentInquiry.threadId,
      past_interaction_summary: state.currentInquiry.pastInteractionSummary || "",
      visible_thread_summary: state.currentInquiry.visibleThreadSummary || "",
      demanded_action: suggestion.demandedAction || "Recipient not direct",
      context_summary: suggestion.contextSummary || "",
      relevance_verdict: suggestion.relevanceVerdict || "",
      no_draft_reason: suggestion.noDraftReason || "",
      snippets_used: suggestion.snippetsUsed || [],
      initial_response_crafted_by_agent: options.draftOverride || (draftField ? draftField.value : suggestion.draft || ""),
      copied_by_human_y_n: state.copied || options.copiedOnly ? "Y" : "N",
      human_feedback: feedbackField ? feedbackField.value : "",
      human_generated_response_sent: humanResponseField ? humanResponseField.value : "",
      final_status: finalStatus || (options.copiedOnly ? "" : suggestion.statusRecommendation || ""),
      confidence: suggestion.confidence || "",
      source: suggestion.source || ""
    };

    const response = await sendMessage({ type: "LOG_INTERACTION", record });
    if (!options.copiedOnly) {
      flashButton("save-outcome", response.ok ? "Saved" : "Save failed");
    }
  }

  async function getSettings() {
    const response = await sendMessage({ type: "GET_SETTINGS" });
    return response.settings || {
      recipientAddresses: ["admissions@minerva.edu", "info@minerva.edu"],
      autoAnalyze: true
    };
  }

  async function getThreadId(inquiry) {
    const key = simpleHash([
      inquiry.from,
      inquiry.to,
      inquiry.subject,
      inquiry.currentEmail.slice(0, 240)
    ].join("|"));
    const response = await sendMessage({ type: "GET_THREAD_ID", key });
    return response.threadId || "UNKNOWN";
  }

  function sendMessage(message) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(response || { ok: false, error: "No response from extension." });
      });
    });
  }

  function bindAction(action, handler) {
    const element = document.querySelector(`[data-mc-action="${action}"]`);
    if (element) element.addEventListener("click", handler);
  }

  function flashButton(action, text) {
    const element = document.querySelector(`[data-mc-action="${action}"]`);
    if (!element) return;
    const original = element.textContent;
    element.textContent = text;
    setTimeout(() => {
      element.textContent = original;
    }, 1400);
  }

  function createSignature(inquiry) {
    return simpleHash([
      location.href,
      inquiry.from,
      inquiry.to,
      inquiry.subject,
      inquiry.currentEmail.slice(0, 600)
    ].join("|"));
  }

  function simpleHash(value) {
    const text = String(value || "");
    let hash = 0;
    for (let index = 0; index < text.length; index += 1) {
      hash = (hash << 5) - hash + text.charCodeAt(index);
      hash |= 0;
    }
    return Math.abs(hash).toString(36).slice(0, 12);
  }

  function cleanText(text) {
    return String(text || "")
      .replace(/\r/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function looksLikeHeaderLabel(value) {
    return /^(from|to|cc|bcc|subject|date)\s*:?$/i.test(String(value || "").trim());
  }

  function isVisible(element) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return false;
    const style = window.getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
})();
