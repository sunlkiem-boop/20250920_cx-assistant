import fs from "node:fs/promises";
import { Workbook, SpreadsheetFile } from "@oai/artifact-tool";

// PLACEHOLDER — this was a hardcoded absolute path; using a relative path instead.
const outputDir = new URL("../output", import.meta.url).pathname;
const jsonPath = `${outputDir}/saved-replies-snippets.json`;
const xlsxPath = `${outputDir}/saved-replies-snippets.xlsx`;
const rows = JSON.parse(await fs.readFile(jsonPath, "utf8"));

const workbook = Workbook.create();
const sheet = workbook.worksheets.add("Saved Replies");
sheet.showGridLines = false;

const headers = ["number", "section", "title", "content", "usable_for_agents"];
const data = [headers, ...rows.map((row) => headers.map((header) => row[header] ?? ""))];

sheet.getRangeByIndexes(0, 0, data.length, headers.length).values = data;
sheet.getRange("A1:E1").format = {
  fill: "#1F3B73",
  font: { bold: true, color: "#FFFFFF" },
};
sheet.getRangeByIndexes(0, 0, data.length, headers.length).format.borders = {
  preset: "inside",
  style: "thin",
  color: "#D7DCE5",
};
sheet.getRangeByIndexes(1, 0, Math.max(rows.length, 1), headers.length).format = {
  font: { color: "#172033" },
};

sheet.getRange("A:A").format.columnWidthPx = 72;
sheet.getRange("B:B").format.columnWidthPx = 120;
sheet.getRange("C:C").format.columnWidthPx = 260;
sheet.getRange("D:D").format.columnWidthPx = 720;
sheet.getRange("E:E").format.columnWidthPx = 140;
sheet.getRange(`D2:D${rows.length + 1}`).format.wrapText = true;
sheet.getRange(`A2:E${rows.length + 1}`).format.verticalAlignment = "top";
sheet.freezePanes.freezeRows(1);

const table = sheet.tables.add(`A1:E${rows.length + 1}`, true, "SavedRepliesTable");
table.showFilterButton = true;
table.style = "TableStyleMedium2";

await fs.mkdir(outputDir, { recursive: true });
const preview = await workbook.render({
  sheetName: "Saved Replies",
  range: "A1:E24",
  scale: 1,
  format: "png",
});
await fs.writeFile(`${outputDir}/saved-replies-snippets-preview.png`, new Uint8Array(await preview.arrayBuffer()));

const exported = await SpreadsheetFile.exportXlsx(workbook);
await exported.save(xlsxPath);

const summary = await workbook.inspect({
  kind: "table",
  range: "Saved Replies!A1:E8",
  include: "values",
  tableMaxRows: 8,
  tableMaxCols: 5,
  maxChars: 4000,
});
console.log(summary.ndjson);
console.log(xlsxPath);
