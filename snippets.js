(function () {
  "use strict";

  const SNIPPETS = [
    {
      id: "application-status",
      title: "Application status or portal update",
      intent: "application_status",
      action: "Reply",
      keywords: [
        "application status",
        "portal",
        "submitted",
        "decision",
        "review",
        "update",
        "admission decision",
        "when will i hear"
      ],
      template:
        "Hi {{senderName}},\n\nThank you for reaching out. Please check your applicant portal for the most current status and any outstanding checklist items. If the portal shows that something is missing or if you believe there is an error, please reply with the specific item you are seeing and any relevant screenshot so our team can review it.\n\nBest,\nAdmissions Team"
    },
    {
      id: "deadline-late-application",
      title: "Deadline or late application question",
      intent: "deadline",
      action: "Reply",
      keywords: [
        "deadline",
        "due date",
        "late",
        "extension",
        "still apply",
        "missed deadline",
        "application round"
      ],
      template:
        "Hi {{senderName}},\n\nThank you for your message. Please refer to the deadline shown in your applicant portal, as that is the most reliable source for your application timeline. If you are asking about an exception or a late submission, please include the specific item you need help with so the admissions team can review the request.\n\nBest,\nAdmissions Team"
    },
    {
      id: "technical-issue",
      title: "Technical issue in application or portal",
      intent: "technical_issue",
      action: "Reply",
      keywords: [
        "technical issue",
        "error",
        "bug",
        "cannot submit",
        "can't submit",
        "login",
        "password",
        "upload",
        "not working",
        "portal issue"
      ],
      template:
        "Hi {{senderName}},\n\nThank you for letting us know. Could you please reply with a screenshot of the issue, the browser and device you are using, and the step where the problem occurs? Once we have those details, our team can look into it and advise on the next step.\n\nBest,\nAdmissions Team"
    },
    {
      id: "documents-transcripts",
      title: "Documents, transcript, or checklist item",
      intent: "documents",
      action: "Reply",
      keywords: [
        "transcript",
        "document",
        "certificate",
        "upload",
        "checklist",
        "recommendation",
        "school report",
        "official"
      ],
      template:
        "Hi {{senderName}},\n\nThank you for reaching out. Please upload application materials through your applicant portal whenever possible. If you are asking about a checklist item that still appears incomplete after submission, please reply with the name of the item and when it was submitted so our team can review it.\n\nBest,\nAdmissions Team"
    },
    {
      id: "recommendation-letter",
      title: "Recommendation letter question",
      intent: "recommendation",
      action: "Reply",
      keywords: [
        "recommendation",
        "recommender",
        "teacher",
        "counselor",
        "reference",
        "letter",
        "invite"
      ],
      template:
        "Hi {{senderName}},\n\nThank you for your message. Recommendation requests and updates should be managed through the applicant portal. If your recommender is having trouble receiving or submitting the request, please reply with the recommender's email address and a brief description of the issue.\n\nBest,\nAdmissions Team"
    },
    {
      id: "financial-aid-scholarship",
      title: "Financial aid or scholarship question",
      intent: "financial_aid",
      action: "Reply",
      keywords: [
        "financial aid",
        "scholarship",
        "tuition",
        "cost",
        "fee waiver",
        "css",
        "aid application",
        "afford"
      ],
      template:
        "Hi {{senderName}},\n\nThank you for reaching out. Financial aid and cost questions depend on each applicant's situation and the materials submitted through the appropriate process. Please review the financial aid instructions available through your application resources, and reply with the specific question or issue you are seeing if you need further help.\n\nBest,\nAdmissions Team"
    },
    {
      id: "program-general-info",
      title: "General program or admissions information",
      intent: "general_info",
      action: "Reply",
      keywords: [
        "program",
        "major",
        "curriculum",
        "campus",
        "minerva",
        "requirements",
        "admissions process",
        "eligibility"
      ],
      template:
        "Hi {{senderName}},\n\nThank you for your interest in Minerva. For general information about the admissions process, program structure, and application requirements, please review the official admissions resources. If you have a specific question after reviewing those materials, please reply and our team will be happy to help.\n\nBest,\nAdmissions Team"
    },
    {
      id: "withdraw-duplicate",
      title: "Withdraw, duplicate, or no response needed",
      intent: "resolve_only",
      action: "Resolve only or review manually",
      keywords: [
        "withdraw",
        "no longer interested",
        "duplicate",
        "same question",
        "resolved",
        "nevermind",
        "never mind"
      ],
      template:
        "No reply draft was generated because this may be a resolve-only or manual-review inquiry. Confirm the applicant's request, then resolve or route as appropriate."
    },
    {
      id: "sensitive-policy-review",
      title: "Policy-sensitive or unclear request",
      intent: "manual_review",
      action: "Needs human review",
      keywords: [
        "exception",
        "appeal",
        "visa",
        "legal",
        "complaint",
        "urgent",
        "medical",
        "accommodation",
        "special circumstance"
      ],
      template:
        "No automatic reply draft was generated because this request may need policy-specific human review. Please review the thread and route or respond manually."
    }
  ];

  const INTENTS = {
    application_status: {
      label: "Application status or portal update",
      variants: ["status", "portal", "decision", "review", "checklist"]
    },
    deadline: {
      label: "Deadline or late application question",
      variants: ["deadline", "due date", "late", "extension", "round"]
    },
    technical_issue: {
      label: "Technical issue",
      variants: ["error", "bug", "not working", "login", "upload", "submit"]
    },
    documents: {
      label: "Document or checklist item",
      variants: ["document", "transcript", "certificate", "checklist", "upload"]
    },
    recommendation: {
      label: "Recommendation letter",
      variants: ["recommendation", "recommender", "teacher", "letter", "invite"]
    },
    financial_aid: {
      label: "Financial aid or scholarship",
      variants: ["financial aid", "scholarship", "cost", "tuition", "fee waiver"]
    },
    general_info: {
      label: "General admissions information",
      variants: ["program", "major", "requirements", "curriculum", "eligibility"]
    },
    resolve_only: {
      label: "Resolve-only or no response needed",
      variants: ["withdraw", "duplicate", "resolved", "no longer interested"]
    },
    manual_review: {
      label: "Needs human review",
      variants: ["exception", "appeal", "visa", "legal", "urgent", "accommodation"]
    }
  };

  const STOP_WORDS = new Set([
    "the",
    "and",
    "for",
    "you",
    "your",
    "with",
    "that",
    "this",
    "from",
    "have",
    "has",
    "are",
    "was",
    "will",
    "can",
    "could",
    "would",
    "about",
    "please",
    "thank",
    "thanks",
    "hello",
    "hi",
    "dear",
    "minerva",
    "admissions",
    "info"
  ]);

  function normalize(text) {
    return String(text || "")
      .toLowerCase()
      .replace(/[^a-z0-9@._+\-\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function tokens(text) {
    return normalize(text)
      .split(" ")
      .filter((token) => token.length > 2 && !STOP_WORDS.has(token));
  }

  function findSenderName(fromValue) {
    const from = String(fromValue || "").trim();
    if (!from) return "there";
    const beforeEmail = from.split("<")[0].trim();
    const emailOnly = from.match(/^[^@\s]+@/);
    const candidate = beforeEmail || (emailOnly ? emailOnly[0].replace("@", "") : from);
    const first = candidate
      .replace(/["']/g, "")
      .split(/[.\s_+-]+/)
      .filter(Boolean)[0];
    if (!first || /info|admissions|noreply|no-reply/i.test(first)) return "there";
    return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
  }

  function classifyInquiry(inquiry) {
    const text = normalize([
      inquiry.subject,
      inquiry.currentEmail,
      inquiry.threadText
    ].join(" "));
    const scores = {};

    for (const [intent, config] of Object.entries(INTENTS)) {
      scores[intent] = 0;
      for (const variant of config.variants) {
        if (text.includes(normalize(variant))) scores[intent] += variant.split(" ").length + 1;
      }
    }

    for (const snippet of SNIPPETS) {
      for (const keyword of snippet.keywords) {
        if (text.includes(normalize(keyword))) {
          scores[snippet.intent] = (scores[snippet.intent] || 0) + keyword.split(" ").length + 2;
        }
      }
    }

    const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
    const top = ranked[0] || ["general_info", 0];
    const intent = top[1] > 0 ? top[0] : "general_info";
    return {
      intent,
      label: INTENTS[intent].label,
      score: top[1],
      alternates: ranked.slice(1, 4).map(([name, score]) => ({
        intent: name,
        label: INTENTS[name].label,
        score
      }))
    };
  }

  function scoreSnippet(snippet, inquiry, classification) {
    const haystack = normalize([
      inquiry.subject,
      inquiry.currentEmail,
      inquiry.threadText
    ].join(" "));
    const queryTokens = new Set(tokens(haystack));
    let score = snippet.intent === classification.intent ? 8 : 0;
    const matches = [];

    for (const keyword of snippet.keywords) {
      const normalizedKeyword = normalize(keyword);
      if (haystack.includes(normalizedKeyword)) {
        score += keyword.split(" ").length + 3;
        matches.push(keyword);
      } else {
        const keywordTokens = tokens(keyword);
        for (const token of keywordTokens) {
          if (queryTokens.has(token)) {
            score += 1;
            matches.push(token);
          }
        }
      }
    }

    if (snippet.intent === "manual_review" && score > 8) score += 4;
    if (snippet.intent === "resolve_only" && score > 8) score += 3;

    return {
      ...snippet,
      score,
      matches: Array.from(new Set(matches)).slice(0, 8)
    };
  }

  function rankSnippets(inquiry, classification) {
    return SNIPPETS
      .map((snippet) => scoreSnippet(snippet, inquiry, classification))
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);
  }

  function renderTemplate(template, inquiry) {
    return String(template || "").replace(/\{\{senderName\}\}/g, findSenderName(inquiry.from));
  }

  function summarizeSituation(inquiry, classification) {
    const from = String(inquiry.from || "Unknown sender").replace(/\s+/g, " ").trim();
    const subject = String(inquiry.subject || "No subject").replace(/\s+/g, " ").trim();
    return `From: ${from}. Subject: ${subject}.\nLocal category: ${classification.label}.`;
  }

  function confidenceFromScores(classification, snippets) {
    const topSnippetScore = snippets[0] ? snippets[0].score : 0;
    if (classification.intent === "manual_review") return "low";
    if (topSnippetScore >= 13 && classification.score >= 5) return "high";
    if (topSnippetScore >= 8 || classification.score >= 3) return "medium";
    return "low";
  }

  function createLocalSuggestion(inquiry) {
    const classification = classifyInquiry(inquiry);
    const rankedSnippets = rankSnippets(inquiry, classification);
    const best = rankedSnippets[0] || SNIPPETS[0];
    const isManual = best.intent === "manual_review" || best.intent === "resolve_only";
    const draft = renderTemplate(best.template, inquiry);

    return {
      source: "local",
      action: best.action || (isManual ? "Needs human review" : "Reply"),
      demandedAction: classification.label,
      contextSummary: summarizeSituation(inquiry, classification),
      draft,
      confidence: confidenceFromScores(classification, rankedSnippets),
      snippetsUsed: rankedSnippets.slice(0, 3).map((snippet) => ({
        id: snippet.id,
        title: snippet.title,
        score: snippet.score,
        matches: snippet.matches
      })),
      classification,
      statusRecommendation: isManual ? "resolved" : "sent"
    };
  }

  globalThis.MinervaCopilotKnowledge = {
    SNIPPETS,
    INTENTS,
    classifyInquiry,
    rankSnippets,
    createLocalSuggestion,
    findSenderName,
    normalize
  };
})();
