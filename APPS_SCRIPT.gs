// PLACEHOLDER — replace with your own Google Sheet ID before deploying.
// See the README section "Configuration Placeholders" for instructions.
const SPREADSHEET_ID = "YOUR_LOGGING_SPREADSHEET_ID";
const SHEET_NAME = "Minerva Inquiry Copilot Log";

const HEADERS = [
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

function doPost(e) {
  const payload = JSON.parse(e.postData.contents || "{}");
  const sheet = getLogSheet();
  ensureHeaders(sheet);
  sheet.appendRow(HEADERS.map((header) => payload[header] || ""));

  return ContentService
    .createTextOutput(JSON.stringify({ ok: true }))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  const params = e && e.parameter ? e.parameter : {};
  const limit = Math.min(Number(params.limit || 250), 500);
  const sheet = getLogSheet();
  ensureHeaders(sheet);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return jsonResponse({ ok: true, logs: [] });
  }

  const rowCount = Math.min(limit, lastRow - 1);
  const startRow = Math.max(2, lastRow - rowCount + 1);
  const values = sheet.getRange(startRow, 1, rowCount, HEADERS.length).getValues();
  const logs = values.map((row) => {
    const record = {};
    HEADERS.forEach((header, index) => {
      const value = row[index];
      record[header] = value instanceof Date ? value.toISOString() : value;
    });
    return record;
  }).reverse();

  return jsonResponse({ ok: true, logs });
}

function getLogSheet() {
  const spreadsheet = SpreadsheetApp.openById(SPREADSHEET_ID);
  return spreadsheet.getSheetByName(SHEET_NAME) || spreadsheet.insertSheet(SHEET_NAME);
}

function ensureHeaders(sheet) {
  const firstRow = sheet.getRange(1, 1, 1, HEADERS.length).getValues()[0];
  const hasHeaders = HEADERS.every((header, index) => firstRow[index] === header);
  if (!hasHeaders) {
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
    sheet.setFrozenRows(1);
  }
}

function jsonResponse(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}
