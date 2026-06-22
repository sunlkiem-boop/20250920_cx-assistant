# Minerva Inquiry Copilot

This is a Chrome/Edge extension MVP for the admissions inquiry workflow.

It does not send emails or resolve inquiries automatically. It only reads the visible inquiry, checks whether the email is directly addressed to `admissions@minerva.edu` or `info@minerva.edu`, drafts a suggested response, and asks the human reviewer to copy or log the outcome.

## Requirements

You need four pieces for the full workflow:

1. **Chrome or Edge extension** - runs the copilot inside Slate.
2. **Saved reply snippet Sheet** - stores approved saved replies the copilot searches before drafting.
3. **Logging Sheet bridge** - lets the copilot save outcomes to Google Sheets.
4. **Optional OpenAI API key** - only needed if you want AI rewriting or judgment beyond direct saved-reply matching.

You do not need to install developer tools for day-to-day use. Once the extension is loaded in Chrome, the remaining setup happens in Google Sheets and the extension settings page.

## What it does

- Activates on `https://apply.minerva.edu/manage/inbox/*`
- Watches for an opened inquiry or page/panel change
- Extracts visible `From`, `To`, `Cc`, `Subject`, current body, and visible thread text
- Summarizes visible quoted thread history when Slate shows earlier replies
- Refuses to analyze unless Admissions or Info is visibly in the direct `To` field
- Blocks drafting for advertising, spam, vendor outreach, and unrelated messages
- Drafts only when a usable saved reply is substantially similar to the email
- If an OpenAI key is configured, it can use AI for the relevance verdict before snippet matching; it still does not draft without a strong saved-reply match
- Suggests one of:
  - reply
  - resolve only
  - manual review
- Tests local snippets against the inquiry using keyword variants
- Optionally uses OpenAI to help decide whether the email is relevant before searching snippets
- Logs feedback and outcomes locally and/or to a Google Sheet webhook
- Reads recent logged outcomes back from the Sheet bridge when the webhook URL is set

## Setup Checklist

### 1. Chrome Extension

1. Open `chrome://extensions` or `edge://extensions`.
2. Turn on Developer Mode.
3. Choose "Load unpacked".
4. Select this folder:

   `<path-to-this-folder>`

If Chrome says the extension is already added:

1. Stay on `chrome://extensions`.
2. Find **Minerva Inquiry Copilot**.
3. Click the reload icon on that extension card.
4. Refresh the Slate inbox tab.

### 2. Extension Settings

Open the extension settings from the browser extension icon. The Slate panel itself only shows the current inquiry suggestion.

Recommended settings:

- Direct recipient addresses:
  - `admissions@minerva.edu`
  - `info@minerva.edu`
- Drafting mode: `Local snippets only` unless you intentionally add an OpenAI API key.
- Snippet Sheet: paste your snippet sheet URL here (see **Configuration Placeholders** below)
- Logging webhook: paste the Apps Script `/exec` URL after you deploy the logging bridge.

### 3. Saved Reply Snippet Sheet

The copilot reads saved replies from the snippet Sheet every time it analyzes an inquiry.

1. Open your snippet Sheet (see **Configuration Placeholders** below for the URL to use):

2. Use **File > Import**.
3. Upload one of these generated files:

   `<path-to-this-folder>/output/saved-replies-snippets.xlsx`

   or

   `<path-to-this-folder>/output/saved-replies-snippets.csv`

4. Choose the option to replace the current sheet contents.
5. Confirm the header row has:
   - `number`
   - `section`
   - `title`
   - `content`
   - `usable_for_agents`

Rows marked `yes` are used by the copilot. Rows marked `no` are ignored. The generated file marks Tech replies as `no`.

### 4. Logging Sheet Bridge

The Google Sheet link alone cannot receive log entries. The copilot needs a small Google Apps Script bridge.

1. Open your logging Sheet (see **Configuration Placeholders** below for the URL to use):

2. Go to **Extensions > Apps Script**.
3. Paste the code from:

   `<path-to-this-folder>/APPS_SCRIPT.gs`

4. Deploy it as a Web App.
5. Copy the deployed `/exec` URL.
6. Paste that URL into the extension settings under **Google Apps Script webhook URL**.

If you already deployed the bridge before changing `APPS_SCRIPT.gs`, update the Apps Script code and redeploy it so the copilot can read recent logged outcomes back from the Sheet.

### 5. Use In Slate

1. Open `https://apply.minerva.edu/manage/inbox/?assigned=0`.
2. Open a conversation.
3. The copilot panel should appear.
4. It will search the snippet Sheet, show the selected snippet number/section/title, and draft a response for you to copy.
5. After you copy, send, or resolve, choose the final status and save the outcome if needed.

## Google Sheet logging

The log helper uses the Sheet you supply. Set the URL in the extension settings after deploying the Apps Script bridge (see **Configuration Placeholders** below).

1. Open that restricted Google Sheet.
2. Open Extensions > Apps Script.
3. Use the code in `APPS_SCRIPT.gs`.
4. Deploy it as a Web App.
5. Set access to the narrowest option that works for your account.
6. Put the deployed `/exec` URL into the extension settings.

The extension logs these fields:

- `timestamp`
- `email_from`
- `email_to`
- `subject`
- `contact_first_name`
- `contact_last_name`
- `contact_full_name`
- `contact_name_warning`
- `email_content`
- `part_of_thread_y_n`
- `thread_id`
- `past_interaction_summary`
- `visible_thread_summary`
- `demanded_action`
- `context_summary`
- `relevance_verdict`
- `no_draft_reason`
- `snippets_used`
- `initial_response_crafted_by_agent`
- `copied_by_human_y_n`
- `human_feedback`
- `human_generated_response_sent`
- `final_status`
- `confidence`
- `source`

By default, email content is redacted before logging. Enable full content only if the Sheet is properly restricted.

## Tuning after first real use

Because the inbox page requires login, this first version uses flexible page extraction rather than exact page-specific selectors. After loading the extension and opening a real inquiry, check the "Extracted fields" section in the popup.

If `From`, `To`, `Cc`, or `Subject` are missing or wrong, the next step is to inspect the page structure while logged in and replace the generic extraction rules in `content.js` with exact selectors for the Minerva inbox UI.

## Saved Reply Snippets

The copilot reads reply snippets from the Sheet you supply. Set the URL in the extension settings (see **Configuration Placeholders** below).

The Sheet should have these columns:

- `number`
- `section`
- `title`
- `content`
- `usable_for_agents`

Rows marked `yes` are used by the copilot. Rows marked `no` are ignored. The imported saved replies file marks all non-Tech sections as `yes` and all Tech sections as `no`.

Generated import files:

- `<path-to-this-folder>/output/saved-replies-snippets.xlsx`
- `<path-to-this-folder>/output/saved-replies-snippets.csv`

To put them in the snippet Sheet, open the Sheet, use File > Import, upload the CSV or XLSX, and replace the current sheet contents. After that, reload the browser extension.

## Configuration Placeholders

The private Google Sheets URLs and spreadsheet IDs that were originally in this repository have been replaced with `https://www.google.com` or generic placeholder strings before publishing. This was done to avoid exposing access to internal sheets in a public repository.

To use this extension you must substitute your own values in three places:

**`background.js` and `options.js` — `DEFAULT_SETTINGS`**

| Key | What to put there |
|---|---|
| `logging.spreadsheetUrl` | URL of the Google Sheet used for logging outcomes |
| `snippets.spreadsheetUrl` | URL of the Google Sheet containing saved-reply snippets |

**`APPS_SCRIPT.gs`**

| Constant | What to put there |
|---|---|
| `SPREADSHEET_ID` | The ID portion of your logging sheet URL (the long string between `/d/` and `/edit`) |

After filling in real values, reload the extension in Chrome and redeploy the Apps Script web app so all three pieces point to the same sheets.

## Files

- `manifest.json` - extension registration
- `content.js` - inbox detection, extraction, recipient gate, UI
- `content.css` - popup styling
- `snippets.js` - local intent detection and snippet drafts
- `background.js` - OpenAI calls, thread IDs, logging
- `options.html` / `options.js` - settings and local CSV export
- `APPS_SCRIPT.gs` - Google Sheet logging endpoint
