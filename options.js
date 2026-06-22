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

document.addEventListener("DOMContentLoaded", async () => {
  const settings = await getSettings();
  fillForm(settings);
  document.getElementById("save").addEventListener("click", saveSettings);
  document.getElementById("downloadLogs").addEventListener("click", downloadLogs);
  document.getElementById("clearLogs").addEventListener("click", clearLogs);
});

async function getSettings() {
  const response = await sendMessage({ type: "GET_SETTINGS" });
  return mergeSettings(DEFAULT_SETTINGS, response.settings || {});
}

function fillForm(settings) {
  document.getElementById("recipientAddresses").value = settings.recipientAddresses.join("\n");
  document.getElementById("autoAnalyze").checked = Boolean(settings.autoAnalyze);
  document.getElementById("provider").value = settings.ai.provider;
  document.getElementById("model").value = settings.ai.model;
  document.getElementById("openaiApiKey").value = settings.ai.openaiApiKey;
  document.getElementById("spreadsheetUrl").value = settings.logging.spreadsheetUrl;
  document.getElementById("webhookUrl").value = settings.logging.webhookUrl;
  document.getElementById("storeLocal").checked = Boolean(settings.logging.storeLocal);
  document.getElementById("logFullEmailContent").checked = Boolean(settings.logging.logFullEmailContent);
  document.getElementById("snippetSpreadsheetUrl").value = settings.snippets.spreadsheetUrl;
}

async function saveSettings() {
  const settings = {
    recipientAddresses: document
      .getElementById("recipientAddresses")
      .value.split(/\n+/)
      .map((item) => item.trim())
      .filter(Boolean),
    autoAnalyze: document.getElementById("autoAnalyze").checked,
    ai: {
      provider: document.getElementById("provider").value,
      model: document.getElementById("model").value.trim() || DEFAULT_SETTINGS.ai.model,
      openaiApiKey: document.getElementById("openaiApiKey").value.trim()
    },
    logging: {
      webhookUrl: document.getElementById("webhookUrl").value.trim(),
      spreadsheetUrl: document.getElementById("spreadsheetUrl").value.trim() || DEFAULT_SETTINGS.logging.spreadsheetUrl,
      storeLocal: document.getElementById("storeLocal").checked,
      logFullEmailContent: document.getElementById("logFullEmailContent").checked
    },
    snippets: {
      spreadsheetUrl: document.getElementById("snippetSpreadsheetUrl").value.trim() || DEFAULT_SETTINGS.snippets.spreadsheetUrl
    }
  };

  const response = await sendMessage({ type: "SAVE_SETTINGS", settings });
  setStatus(response.ok ? "Saved." : `Save failed: ${response.error}`);
}

async function downloadLogs() {
  const response = await sendMessage({ type: "GET_LOGS" });
  if (!response.ok) {
    setStatus(`Could not read logs: ${response.error}`);
    return;
  }
  const csv = toCsv(response.logs || []);
  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `minerva-inquiry-copilot-log-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
  setStatus("Downloaded local CSV.");
}

async function clearLogs() {
  const response = await sendMessage({ type: "CLEAR_LOGS" });
  setStatus(response.ok ? "Local log cleared." : `Clear failed: ${response.error}`);
}

function toCsv(rows) {
  const headers = [
    "timestamp",
    "email_from",
    "email_to",
    "subject",
    "contact_first_name",
    "contact_last_name",
    "contact_full_name",
    "contact_name_warning",
    "email_content",
    "part_of_thread_y_n",
    "thread_id",
    "past_interaction_summary",
    "visible_thread_summary",
    "demanded_action",
    "context_summary",
    "relevance_verdict",
    "no_draft_reason",
    "snippets_used",
    "initial_response_crafted_by_agent",
    "copied_by_human_y_n",
    "human_feedback",
    "human_generated_response_sent",
    "final_status",
    "confidence",
    "source"
  ];
  const lines = [headers.join(",")];
  for (const row of rows) {
    lines.push(headers.map((header) => csvEscape(row[header] || "")).join(","));
  }
  return lines.join("\n");
}

function csvEscape(value) {
  const text = String(value);
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function setStatus(message) {
  const status = document.getElementById("status");
  status.textContent = message;
  setTimeout(() => {
    if (status.textContent === message) status.textContent = "";
  }, 2500);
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
