importScripts("snippets.js");

const DEFAULT_SETTINGS = {
  recipientAddresses: ["admissions@minerva.edu", "info@minerva.edu"],
  autoAnalyze: true,
  ai: {
    provider: "local",
    openaiApiKey: "",
    model: "gpt-4.1-mini"
  },
  logging: {
    webhookUrl: "",
    // PLACEHOLDER — replace with your logging sheet URL. See README "Configuration Placeholders".
    spreadsheetUrl: "https://www.google.com",
    storeLocal: true,
    logFullEmailContent: false
  },
  snippets: {
    // PLACEHOLDER — replace with your snippet sheet URL. See README "Configuration Placeholders".
    spreadsheetUrl: "https://www.google.com"
  }
};

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get(["settings"]);
  if (!existing.settings) {
    await chrome.storage.local.set({ settings: DEFAULT_SETTINGS });
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then((response) => sendResponse({ ok: true, ...response }))
    .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));
  return true;
});

async function handleMessage(message) {
  switch (message.type) {
    case "GET_SETTINGS":
      return { settings: await getSettings() };
    case "SAVE_SETTINGS":
      await chrome.storage.local.set({ settings: mergeSettings(DEFAULT_SETTINGS, message.settings || {}) });
      return { settings: await getSettings() };
    case "GET_THREAD_ID":
      return { threadId: await getOrCreateThreadId(message.key) };
    case "GENERATE_DRAFT":
      return { suggestion: await generateDraft(message.inquiry, message.localSuggestion) };
    case "LOG_INTERACTION":
      return await logInteraction(message.record || {});
    case "GET_LOGS":
      return { logs: await getLogs() };
    case "CLEAR_LOGS":
      await chrome.storage.local.set({ logs: [] });
      return { logs: [] };
    default:
      throw new Error(`Unknown message type: ${message.type}`);
  }
}

async function getSettings() {
  const stored = await chrome.storage.local.get(["settings"]);
  return mergeSettings(DEFAULT_SETTINGS, stored.settings || {});
}

function mergeSettings(defaults, incoming) {
  return {
    ...defaults,
    ...incoming,
    ai: {
      ...defaults.ai,
      ...(incoming.ai || {})
    },
    logging: {
      ...defaults.logging,
      ...(incoming.logging || {})
    },
    snippets: {
      ...defaults.snippets,
      ...(incoming.snippets || {})
    },
    recipientAddresses: Array.isArray(incoming.recipientAddresses)
      ? incoming.recipientAddresses
      : defaults.recipientAddresses
  };
}

async function getOrCreateThreadId(key) {
  const cleanKey = String(key || "").slice(0, 160);
  const stored = await chrome.storage.local.get(["threadIds"]);
  const threadIds = stored.threadIds || {};
  if (!threadIds[cleanKey]) {
    let id = randomThreadId();
    const used = new Set(Object.values(threadIds));
    while (used.has(id)) id = randomThreadId();
    threadIds[cleanKey] = id;
    await chrome.storage.local.set({ threadIds });
  }
  return threadIds[cleanKey];
}

function randomThreadId() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let output = "";
  for (let index = 0; index < 6; index += 1) {
    output += chars[Math.floor(Math.random() * chars.length)];
  }
  return output;
}

async function generateDraft(inquiry, localSuggestion) {
  const settings = await getSettings();
  const relevance = await createRelevanceVerdict(inquiry, settings);
  if (!relevance.shouldSearchSnippets) {
    return createNoDraftSuggestion(inquiry, relevance, {
      source: "relevance_gate",
      snippetSearchSummary: "Skipped saved-reply search because this does not appear to be an admissions or Minerva information inquiry."
    });
  }

  return await createSheetSuggestion(inquiry, settings, relevance);
}

async function generateWithOpenAI(inquiry, fallback, settings) {
  const prompt = [
    "You are an admissions inbox assistant. Your job is to suggest actions and draft replies for a human reviewer.",
    "Never send, resolve, or claim that an action was completed.",
    "Use only the visible email/thread context and the provided snippet candidates.",
    "Do not invent policy details, deadlines, scholarship rules, or admissions decisions.",
    "If a spreadsheet snippet is provided, preserve its content as close to exactly as possible. Small greeting/name changes are allowed. Do not rewrite the body policy or facts.",
    "If the request is unclear, policy-sensitive, or should not receive a direct reply, recommend human review.",
    "Return only JSON with these keys: action, demandedAction, contextSummary, draft, confidence, snippetsUsed, statusRecommendation, snippetSearchSummary.",
    "confidence must be high, medium, or low.",
    "",
    "Inquiry and local analysis:",
    JSON.stringify(
      {
        inquiry,
        localSuggestion: fallback
      },
      null,
      2
    )
  ].join("\n");

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${settings.ai.openaiApiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: settings.ai.model || DEFAULT_SETTINGS.ai.model,
      input: prompt
    })
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`OpenAI request failed (${response.status}): ${body.slice(0, 300)}`);
  }

  const data = await response.json();
  const outputText = extractOutputText(data);
  const parsed = parseJsonObject(outputText);

  return {
    ...fallback,
    ...parsed,
    source: "openai",
    snippetsUsed: normalizeSnippetsUsed(parsed.snippetsUsed, fallback.snippetsUsed),
    snippetSearchSummary: parsed.snippetSearchSummary || fallback.snippetSearchSummary,
    draft: parsed.draft || fallback.draft
  };
}

async function createSheetSuggestion(inquiry, settings, relevance) {
  const snippets = await fetchSnippetRows(settings.snippets.spreadsheetUrl);
  const usable = snippets.filter((snippet) => isUsableSnippet(snippet));
  if (usable.length === 0) {
    return createNoDraftSuggestion(inquiry, relevance, {
      source: "sheet_empty",
      snippetSearchSummary: "No usable saved replies were available in the snippet Sheet."
    });
  }

  const ranked = rankSheetSnippets(inquiry, usable);
  const chosen = ranked.filter((snippet) => isSubstantialSnippetMatch(snippet, relevance)).slice(0, 2);
  if (chosen.length === 0) {
    const best = ranked[0];
    return createNoDraftSuggestion(inquiry, relevance, {
      source: "sheet_no_substantial_match",
      snippetSearchSummary: `Searched ${usable.length} usable saved replies; no saved reply was substantially similar enough to use.${best ? ` Closest candidate was ${formatSnippetCitation(best)}.` : ""}`
    });
  }

  const best = chosen[0];
  const draft = createDraftFromSnippet(inquiry, best);

  return {
    source: "spreadsheet",
    action: "Reply using saved-reply wording",
    demandedAction: best.title || "Matched spreadsheet snippet",
    contextSummary: createFactSummary(inquiry, best),
    draft,
    confidence: best.score >= 14 ? "high" : best.score >= 7 ? "medium" : "low",
    snippetsUsed: chosen.map((snippet) => ({
      number: snippet.number,
      section: snippet.section,
      title: snippet.title,
      source: "spreadsheet"
    })),
    snippetSearchSummary: `Searched ${usable.length} usable spreadsheet snippets and selected ${chosen.length}.`,
    fromSnippets: [
      {
        citation: formatShortSnippetCitation(best),
        point: "The saved-reply body after the greeting is copied from this snippet."
      }
    ],
    addedByCopilot: getAddedTextNotes(inquiry, best),
    relevanceVerdict: relevance.verdict,
    noDraftReason: "",
    statusRecommendation: "sent"
  };
}

async function createRelevanceVerdict(inquiry, settings) {
  const localVerdict = classifyRelevanceLocally(inquiry);
  if (settings.ai.provider !== "openai" || !settings.ai.openaiApiKey) {
    return localVerdict;
  }

  try {
    return await classifyRelevanceWithOpenAI(inquiry, localVerdict, settings);
  } catch (error) {
    return {
      ...localVerdict,
      aiError: `AI relevance check failed, so I used the local relevance check. ${error.message || String(error)}`
    };
  }
}

function classifyRelevanceLocally(inquiry) {
  const currentText = cleanCell([inquiry.subject, inquiry.currentEmail].join(" "));
  const lower = currentText.toLowerCase();
  const topics = detectEmailTopics(currentText);
  const advertisingReason = detectAdvertisingReason(lower);
  const admissionsSignals = countPatternMatches(lower, [
    /\b(apply|application|applicant|admission|admissions|admitted|enroll|enrol|student|transfer)\b/,
    /\b(financial aid|scholarship|tuition|fee waiver|cost|family contribution)\b/,
    /\b(transcript|recommendation|deadline|portal|interview|visa|i-20|requirements?)\b/,
    /\b(major|course|curriculum|program|programme|campus|undergraduate|graduate)\b/,
    /\bminerva\b/
  ]);
  const questionSignals = countPatternMatches(lower, [
    /\?/,
    /\b(i am writing to ask|i would like to know|can i|could i|do i|how do|how can|what is|what are|when is|where can|is there|are there)\b/
  ]);

  if (advertisingReason && admissionsSignals < 2) {
    return {
      verdict: "advertising_or_spam",
      shouldSearchSnippets: false,
      action: "Resolve or review manually",
      demandedAction: "Advertising or unrelated outreach",
      confidence: "high",
      statusRecommendation: "resolved",
      noDraftReason: "No response was generated because this appears to be advertising or unrelated outreach, not an admissions or Minerva information question.",
      contextSummary: advertisingReason
    };
  }

  if (topics.length || admissionsSignals >= 2 || (admissionsSignals >= 1 && questionSignals >= 1)) {
    return {
      verdict: "admissions_or_minerva_info",
      shouldSearchSnippets: true,
      action: "Search saved replies",
      demandedAction: topics.length ? formatPlainList(topics) : "Admissions or Minerva information question",
      confidence: admissionsSignals >= 2 || topics.length ? "medium" : "low",
      statusRecommendation: "manual review",
      noDraftReason: "",
      contextSummary: createNaturalContextSummary(inquiry, topics, "")
    };
  }

  return {
    verdict: "unrelated_or_unclear",
    shouldSearchSnippets: false,
    action: "Review manually",
    demandedAction: "Unclear or unrelated message",
    confidence: "medium",
    statusRecommendation: "manual review",
    noDraftReason: "No response was generated because the message does not clearly ask an admissions or general Minerva information question.",
    contextSummary: createNaturalContextSummary(inquiry, topics, "The message does not clearly ask an admissions or general Minerva information question.")
  };
}

async function classifyRelevanceWithOpenAI(inquiry, localVerdict, settings) {
  const prompt = [
    "You are checking whether an inbox message should receive an admissions saved-reply draft.",
    "Return only JSON. Do not draft a response.",
    "Classify the latest visible email, not the saved replies.",
    "Allowed verdicts: admissions_or_minerva_info, advertising_or_spam, unrelated_or_unclear, manual_review.",
    "shouldSearchSnippets should be true only for admissions questions or general information questions about Minerva.",
    "shouldSearchSnippets should be false for advertising, sales pitches, vendor outreach, newsletters, promotions, music/event pitches, and unrelated messages, even if they mention college, students, admissions, or Minerva.",
    "contextSummary must be 1-2 short factual lines about the email we received, in natural words.",
    "Return keys: verdict, shouldSearchSnippets, action, demandedAction, confidence, statusRecommendation, noDraftReason, contextSummary.",
    "",
    JSON.stringify({ inquiry, localVerdict }, null, 2)
  ].join("\n");

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${settings.ai.openaiApiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: settings.ai.model || DEFAULT_SETTINGS.ai.model,
      input: prompt
    })
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`OpenAI relevance check failed (${response.status}): ${body.slice(0, 300)}`);
  }

  const data = await response.json();
  const parsed = parseJsonObject(extractOutputText(data));
  return normalizeRelevanceVerdict(parsed, localVerdict, inquiry);
}

function normalizeRelevanceVerdict(parsed, fallback, inquiry) {
  const allowed = new Set(["admissions_or_minerva_info", "advertising_or_spam", "unrelated_or_unclear", "manual_review"]);
  const verdict = allowed.has(parsed.verdict) ? parsed.verdict : fallback.verdict;
  const shouldSearchSnippets = verdict === "admissions_or_minerva_info";
  const noDraftReason = parsed.noDraftReason || (shouldSearchSnippets ? "" : fallback.noDraftReason);

  return {
    verdict,
    shouldSearchSnippets,
    action: parsed.action || (shouldSearchSnippets ? "Search saved replies" : fallback.action),
    demandedAction: parsed.demandedAction || fallback.demandedAction,
    confidence: ["high", "medium", "low"].includes(parsed.confidence) ? parsed.confidence : fallback.confidence,
    statusRecommendation: parsed.statusRecommendation || fallback.statusRecommendation,
    noDraftReason,
    contextSummary: limitContextSummary(parsed.contextSummary || fallback.contextSummary || createNaturalContextSummary(inquiry, detectEmailTopics([inquiry.subject, inquiry.currentEmail].join(" ")), ""))
  };
}

function createNoDraftSuggestion(inquiry, relevance, details = {}) {
  return {
    source: details.source || "no_draft",
    action: relevance.action || "Review manually",
    demandedAction: relevance.demandedAction || "No saved reply selected",
    contextSummary: limitContextSummary(relevance.contextSummary || createNaturalContextSummary(inquiry, detectEmailTopics([inquiry.subject, inquiry.currentEmail].join(" ")), "")),
    draft: "",
    confidence: relevance.confidence || "medium",
    snippetsUsed: [],
    snippetSearchSummary: details.snippetSearchSummary || "",
    fromSnippets: [],
    addedByCopilot: [],
    relevanceVerdict: relevance.verdict || "",
    noDraftReason: relevance.noDraftReason || "No response was generated because no saved reply was substantially similar enough to use.",
    statusRecommendation: relevance.statusRecommendation || "manual review",
    aiError: relevance.aiError || ""
  };
}

async function fetchSnippetRows(spreadsheetUrl) {
  const csvUrl = toGoogleSheetCsvUrl(spreadsheetUrl);
  if (!csvUrl) return [];

  const response = await fetch(`${csvUrl}${csvUrl.includes("?") ? "&" : "?"}cacheBust=${Date.now()}`, {
    method: "GET",
    cache: "no-store"
  });
  if (!response.ok) return [];

  const csv = await response.text();
  return parseCsv(csv).map(normalizeSnippetRow).filter((row) => row.title || row.content);
}

function toGoogleSheetCsvUrl(url) {
  const value = String(url || "").trim();
  if (!value) return "";
  if (/\/gviz\/tq\?/.test(value) || /output=csv|tqx=out:csv/.test(value)) return value;
  const match = value.match(/\/spreadsheets\/d\/([^/]+)/);
  if (!match) return value;
  return `https://docs.google.com/spreadsheets/d/${match[1]}/gviz/tq?tqx=out:csv`;
}

function parseCsv(csv) {
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;

  for (let index = 0; index < csv.length; index += 1) {
    const char = csv[index];
    const next = csv[index + 1];
    if (char === '"' && inQuotes && next === '"') {
      cell += '"';
      index += 1;
    } else if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === "," && !inQuotes) {
      row.push(cell);
      cell = "";
    } else if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && next === "\n") index += 1;
      row.push(cell);
      if (row.some((value) => value.trim() !== "")) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }

  row.push(cell);
  if (row.some((value) => value.trim() !== "")) rows.push(row);
  if (rows.length === 0) return [];

  const headers = rows[0].map((header) => normalizeHeader(header));
  return rows.slice(1).map((values) => {
    const output = {};
    headers.forEach((header, index) => {
      output[header] = values[index] || "";
    });
    return output;
  });
}

function normalizeHeader(header) {
  return String(header || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function normalizeSnippetRow(row) {
  return {
    number: cleanCell(row.number || row.no || row.num || row.id || row.snippet_number),
    section: cleanCell(row.section || row.category || row.group),
    title: cleanCell(row.title || row.name || row.snippet_title),
    content: cleanCell(row.content || row.body || row.text || row.snippet || row.response),
    usableForAgents: cleanCell(row.usable_for_agents || row.agent_usable || row.usable || row.use_for_agents)
  };
}

function cleanCell(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function isUsableSnippet(snippet) {
  const usable = snippet.usableForAgents.toLowerCase();
  const label = `${snippet.section} ${snippet.title}`.toLowerCase();
  if (/^\s*tech\b/.test(snippet.section.toLowerCase()) || /^\s*tech\b/.test(label)) return false;
  return !usable || usable === "yes" || usable === "y" || usable === "true";
}

function rankSheetSnippets(inquiry, snippets) {
  const inquiryText = MinervaCopilotKnowledge.normalize([
    inquiry.subject,
    inquiry.currentEmail,
    inquiry.threadText
  ].join(" "));
  const currentText = MinervaCopilotKnowledge.normalize([
    inquiry.subject,
    inquiry.currentEmail
  ].join(" "));
  const inquiryTokens = new Set(tokenizeForSearch(inquiryText));
  const currentTokens = new Set(tokenizeForSearch(currentText));
  const inquiryTopics = detectEmailTopics(inquiryText);

  return snippets
    .map((snippet) => {
      const title = MinervaCopilotKnowledge.normalize(`${snippet.section} ${snippet.title}`);
      const content = MinervaCopilotKnowledge.normalize(snippet.content);
      const snippetTokens = tokenizeForSearch(`${title} ${content}`);
      const titleTokens = tokenizeForSearch(title);
      const snippetTopics = detectEmailTopics(`${title} ${content}`);
      const overlapTokens = unique(snippetTokens.filter((token) => inquiryTokens.has(token)));
      const currentOverlapTokens = unique(snippetTokens.filter((token) => currentTokens.has(token)));
      const titleOverlapTokens = unique(titleTokens.filter((token) => currentTokens.has(token) || inquiryTokens.has(token)));
      const phraseMatches = sharedImportantPhrases(inquiryText, `${title} ${content}`);
      const topicMatches = snippetTopics.filter((topic) => inquiryTopics.includes(topic));
      let score = 0;

      score += overlapTokens.length;
      score += currentOverlapTokens.length * 2;
      score += titleOverlapTokens.length * 3;
      score += phraseMatches.length * 8;
      score += topicMatches.length * 7;

      if (title && inquiryText.includes(title)) score += 8;
      if (snippet.section && inquiryText.includes(MinervaCopilotKnowledge.normalize(snippet.section))) score += 2;

      return {
        ...snippet,
        score,
        overlapTokens,
        currentOverlapTokens,
        titleOverlapTokens,
        phraseMatches,
        topicMatches
      };
    })
    .sort((a, b) => b.score - a.score);
}

function isSubstantialSnippetMatch(snippet, relevance) {
  if (!relevance.shouldSearchSnippets) return false;
  const score = Number(snippet.score || 0);
  const overlapCount = (snippet.currentOverlapTokens || []).length;
  const totalOverlapCount = (snippet.overlapTokens || []).length;
  const titleOverlapCount = (snippet.titleOverlapTokens || []).length;
  const phraseCount = (snippet.phraseMatches || []).length;
  const topicCount = (snippet.topicMatches || []).length;

  if (phraseCount >= 1 && overlapCount >= 1 && score >= 10) return true;
  if (topicCount >= 1 && overlapCount >= 2 && score >= 14) return true;
  if (titleOverlapCount >= 2 && overlapCount >= 3 && score >= 16) return true;
  if (topicCount >= 2 && totalOverlapCount >= 5 && score >= 18) return true;

  return false;
}

function tokenizeForSearch(text) {
  const stopWords = new Set([
    "the", "and", "for", "you", "your", "with", "that", "this", "from", "have", "has",
    "are", "was", "will", "can", "could", "would", "about", "please", "thank", "thanks",
    "hello", "dear", "minerva", "admissions", "info", "email", "university", "college",
    "school", "group", "good", "afternoon", "morning", "right", "now", "name", "sent",
    "received", "message", "subject"
  ]);
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 2 && !stopWords.has(token));
}

function importantPhrases(text) {
  const phrases = [
    "financial aid",
    "application status",
    "deadline",
    "fee waiver",
    "application fee",
    "registration fee",
    "tuition fee",
    "enrollment deposit",
    "transcript",
    "recommendation",
    "transfer student",
    "unsubscribe",
    "opt",
    "visa",
    "interview",
    "scholarship",
    "eligibility",
    "major",
    "course",
    "technical"
  ];
  return phrases.filter((phrase) => text.includes(phrase));
}

function sharedImportantPhrases(inquiryText, snippetText) {
  const inquiryPhrases = importantPhrases(inquiryText);
  const normalizedSnippet = MinervaCopilotKnowledge.normalize(snippetText);
  return inquiryPhrases.filter((phrase) => normalizedSnippet.includes(phrase));
}

function detectEmailTopics(text) {
  const lower = String(text || "").toLowerCase().replace(/\s+/g, " ");
  const topics = [];

  function add(label, pattern) {
    if (pattern.test(lower) && !topics.includes(label)) topics.push(label);
  }

  add("application status", /\b(application status|portal|decision|checklist|submitted|review)\b/);
  add("deadlines", /\b(deadline|due date|application round|late|extension)\b/);
  add("documents or transcripts", /\b(transcript|document|certificate|recommendation|school report|official)\b/);
  add("financial aid or scholarships", /\b(financial aid|scholarship|tuition|cost|fee waiver|family contribution|css profile|unable to pay)\b/);
  add("fees or deposits", /\b(application fee|registration fee|tuition fee|enrollment deposit|deposit|payment deadline)\b/);
  add("visa or international requirements", /\b(visa|i-20|international student|immigration)\b/);
  add("admission requirements", /\b(admission requirements|application requirements|eligibility|requirements to apply|entrance exam)\b/);
  add("transfer admission", /\btransfer\b/);
  add("courses, majors, or programs", /\b(course|major|program|programme|curriculum|field of study|undergraduate|graduate)\b/);
  add("interview", /\binterview\b/);

  return topics.slice(0, 5);
}

function detectAdvertisingReason(lowerText) {
  const isMusicPitch =
    /\b(song|artist|music|play it|platforms?|college events?|kid friendly|adult fun|album|single)\b/.test(lowerText) &&
    /\b(promote|hottest|play|events?|platforms?|artist)\b/.test(lowerText);
  if (isMusicPitch) {
    return "The sender is promoting a music artist or song and asks Minerva to play it at college events.";
  }

  const isSalesPitch =
    /\b(cleaning quote|vendor|clients list|lead list|seo|marketing|advertising|partnership|sponsor|recruitment service|book a demo|schedule a call|our product|our service)\b/.test(lowerText) &&
    !/\b(apply|application|applicant|scholarship|financial aid|transcript|portal)\b/.test(lowerText);
  if (isSalesPitch) {
    return "The sender appears to be offering or promoting a product or service rather than asking an admissions question.";
  }

  const isBulkOrUnsubscribe =
    /\bunsubscribe from this group\b/.test(lowerText) &&
    !/\b(apply|application|admission requirements|financial aid|scholarship|transcript|portal)\b/.test(lowerText);
  if (isBulkOrUnsubscribe) {
    return "The message appears to be bulk outreach and does not ask an admissions or Minerva information question.";
  }

  return "";
}

function createNaturalContextSummary(inquiry, topics, fallback) {
  const text = cleanCell(inquiry.currentEmail || "");
  const lower = text.toLowerCase();
  const advertisingReason = detectAdvertisingReason(`${String(inquiry.subject || "").toLowerCase()} ${lower}`);
  if (advertisingReason) return limitContextSummary(advertisingReason);

  if (topics.length) {
    return limitContextSummary(`The sender asks about ${formatPlainList(topics)}.`);
  }

  const question = extractFirstQuestion(text);
  if (question) {
    return limitContextSummary(`The sender asks: ${question}`);
  }

  const firstSentence = extractFirstSentence(text);
  if (firstSentence) {
    return limitContextSummary(firstSentence);
  }

  return limitContextSummary(fallback || "The email content was visible, but the request was unclear.");
}

function extractFirstQuestion(text) {
  const match = String(text || "").replace(/\s+/g, " ").match(/([^.!?]{8,220}\?)/);
  return match ? match[1].trim() : "";
}

function extractFirstSentence(text) {
  const cleaned = String(text || "")
    .replace(/\s+/g, " ")
    .replace(/to unsubscribe from this group[\s\S]*$/i, "")
    .trim();
  if (!cleaned) return "";
  const match = cleaned.match(/^(.{20,220}?[.!?])\s/);
  return (match ? match[1] : cleaned.slice(0, 180)).trim();
}

function limitContextSummary(value) {
  const cleaned = cleanCell(value || "");
  if (cleaned.length <= 260) return cleaned;
  return `${cleaned.slice(0, 257).trim()}...`;
}

function countPatternMatches(text, patterns) {
  return patterns.reduce((count, pattern) => count + (pattern.test(text) ? 1 : 0), 0);
}

function formatPlainList(items) {
  const values = unique(items || []).map((item) => String(item || "").trim()).filter(Boolean);
  if (values.length === 0) return "";
  if (values.length === 1) return values[0];
  if (values.length === 2) return `${values[0]} and ${values[1]}`;
  return `${values.slice(0, -1).join(", ")}, and ${values[values.length - 1]}`;
}

function unique(values) {
  return Array.from(new Set((values || []).filter(Boolean)));
}

function createDraftFromSnippet(inquiry, snippet) {
  const senderName = MinervaCopilotKnowledge.findSenderName(inquiry.from);
  const content = String(snippet.content || "").trim();
  if (/^(hi|hello|dear)\b/i.test(content)) {
    return content;
  }
  return `Hi ${senderName},\n\n${content}`;
}

function getAddedTextNotes(inquiry, snippet) {
  const senderName = MinervaCopilotKnowledge.findSenderName(inquiry.from);
  const content = String(snippet.content || "").trim();
  if (/^(hi|hello|dear)\b/i.test(content)) {
    return [];
  }

  return [
    {
      label: "Greeting",
      point: `The line "Hi ${senderName}," was added before the saved-reply text.`
    }
  ];
}

function createFactSummary(inquiry, snippet) {
  const topics = detectEmailTopics([inquiry.subject, inquiry.currentEmail].join(" "));
  return createNaturalContextSummary(inquiry, topics, "");
}

function formatSnippetCitation(snippet) {
  const parts = [];
  if (snippet.number) parts.push(`#${snippet.number}`);
  if (snippet.section) parts.push(snippet.section);
  if (snippet.title) parts.push(snippet.title);
  return parts.join(" - ");
}

function formatShortSnippetCitation(snippet) {
  const firstWords = String(snippet.content || "")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 3)
    .join(" ");
  const prefix = [
    snippet.number ? `#${snippet.number}` : "",
    snippet.section || ""
  ].filter(Boolean).join(" - ");
  return `${prefix}${prefix ? " - " : ""}${firstWords || snippet.title || "saved reply"} (...)`;
}

function extractOutputText(data) {
  if (typeof data.output_text === "string") return data.output_text;
  const chunks = [];
  for (const item of data.output || []) {
    for (const content of item.content || []) {
      if (content.text) chunks.push(content.text);
    }
  }
  return chunks.join("\n").trim();
}

function parseJsonObject(text) {
  const raw = String(text || "").trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch (error) {
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return { draft: raw };
    try {
      return JSON.parse(match[0]);
    } catch (innerError) {
      return { draft: raw };
    }
  }
}

function normalizeSnippetsUsed(value, fallback) {
  if (!value) return fallback || [];
  if (Array.isArray(value)) return value;
  return String(value)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

async function logInteraction(record) {
  const settings = await getSettings();
  const cleanRecord = normalizeRecord(record, settings);

  if (settings.logging.storeLocal) {
    const stored = await chrome.storage.local.get(["logs"]);
    const logs = Array.isArray(stored.logs) ? stored.logs : [];
    logs.unshift(cleanRecord);
    await chrome.storage.local.set({ logs: logs.slice(0, 500) });
  }

  if (settings.logging.webhookUrl) {
    await fetch(settings.logging.webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(cleanRecord)
    });
  }

  return { record: cleanRecord };
}

async function getLogs() {
  const settings = await getSettings();
  const stored = await chrome.storage.local.get(["logs"]);
  const localLogs = Array.isArray(stored.logs) ? stored.logs : [];
  const sheetLogs = await fetchSheetLogs(settings.logging.webhookUrl);
  return mergeLogs(sheetLogs, localLogs);
}

async function fetchSheetLogs(webhookUrl) {
  const url = String(webhookUrl || "").trim();
  if (!url) return [];

  try {
    const response = await fetch(`${url}${url.includes("?") ? "&" : "?"}limit=250&cacheBust=${Date.now()}`, {
      method: "GET",
      cache: "no-store"
    });
    if (!response.ok) return [];

    const payload = await response.json();
    return Array.isArray(payload.logs) ? payload.logs : [];
  } catch (error) {
    return [];
  }
}

function mergeLogs(primary, secondary) {
  const rows = [];
  const seen = new Set();

  for (const row of [...(primary || []), ...(secondary || [])]) {
    const key = [
      row.timestamp || "",
      row.email_from || "",
      row.thread_id || "",
      row.initial_response_crafted_by_agent || ""
    ].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(row);
  }

  return rows.sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));
}

function normalizeRecord(record, settings) {
  const content = settings.logging.logFullEmailContent
    ? record.email_content || ""
    : redactEmailContent(record.email_content || "");

  return {
    timestamp: record.timestamp || new Date().toISOString(),
    email_from: record.email_from || "",
    email_to: record.email_to || "",
    subject: record.subject || "",
    contact_first_name: record.contact_first_name || record.applicant_first_name || "",
    contact_last_name: record.contact_last_name || record.applicant_last_name || "",
    contact_full_name: record.contact_full_name || record.applicant_full_name || "",
    contact_name_warning: record.contact_name_warning || record.applicant_name_warning || "",
    email_content: content,
    part_of_thread_y_n: record.part_of_thread_y_n || "N",
    thread_id: record.thread_id || "",
    past_interaction_summary: record.past_interaction_summary || "",
    visible_thread_summary: record.visible_thread_summary || "",
    demanded_action: record.demanded_action || "",
    context_summary: record.context_summary || "",
    relevance_verdict: record.relevance_verdict || "",
    no_draft_reason: record.no_draft_reason || "",
    snippets_used: stringifyValue(record.snippets_used),
    initial_response_crafted_by_agent: record.initial_response_crafted_by_agent || "",
    copied_by_human_y_n: record.copied_by_human_y_n || "N",
    human_feedback: record.human_feedback || "",
    human_generated_response_sent: record.human_generated_response_sent || "",
    final_status: record.final_status || "",
    confidence: record.confidence || "",
    source: record.source || ""
  };
}

function redactEmailContent(content) {
  return String(content || "")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/\+?\d[\d\s().-]{7,}\d/g, "[phone]")
    .slice(0, 4000);
}

function stringifyValue(value) {
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === "string" ? item : item.id || item.title || JSON.stringify(item)))
      .join(", ");
  }
  if (value && typeof value === "object") return JSON.stringify(value);
  return value || "";
}
