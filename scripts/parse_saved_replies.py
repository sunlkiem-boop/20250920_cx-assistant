from __future__ import annotations

import csv
import json
import re
from pathlib import Path


# PLACEHOLDER — update these paths to match where you cloned this repo.
TEXT_PATH = Path(__file__).parent.parent / "output" / "saved-replies.txt"
OUT_DIR = Path(__file__).parent.parent / "output"
CSV_PATH = OUT_DIR / "saved-replies-snippets.csv"
JSON_PATH = OUT_DIR / "saved-replies-snippets.json"

HEADING_RE = re.compile(r"^\s*(\d+)\s*-\s*([^:\n]+?)\s*:\s*(.+?)\s*$")
PAGE_RE = re.compile(r"^=+\s*PAGE\s+\d+\s*=+$")


def clean_line(line: str) -> str:
    line = line.replace("\u00a0", " ").strip()
    line = re.sub(r"\s+", " ", line)
    return line


def reflow(lines: list[str]) -> str:
    paragraphs: list[str] = []
    current: list[str] = []

    for raw_line in lines:
        line = clean_line(raw_line)
        if not line or PAGE_RE.match(line):
            if current:
                paragraphs.append(" ".join(current).strip())
                current = []
            continue

        is_list_item = line.startswith(("●", "•", "- "))
        is_url = line.startswith(("http://", "https://"))

        if is_list_item or is_url:
            if current:
                paragraphs.append(" ".join(current).strip())
                current = []
            paragraphs.append(line)
            continue

        current.append(line)

    if current:
        paragraphs.append(" ".join(current).strip())

    return "\n".join(part for part in paragraphs if part)


def parse_rows(text: str) -> list[dict[str, str]]:
    lines = text.splitlines()
    rows: list[dict[str, str]] = []
    current: dict[str, str] | None = None
    content_lines: list[str] = []

    def flush() -> None:
        nonlocal current, content_lines
        if not current:
            return
        content = reflow(content_lines)
        section = current["section"].strip()
        title = current["title"].strip()
        usable = "no" if section.lower() == "tech" else "yes"
        rows.append(
            {
                "number": current["number"],
                "section": section,
                "title": title,
                "content": content,
                "usable_for_agents": usable,
            }
        )
        current = None
        content_lines = []

    for line in lines:
        cleaned = clean_line(line)
        if PAGE_RE.match(cleaned):
            continue

        match = HEADING_RE.match(cleaned)
        if match:
            flush()
            current = {
                "number": match.group(1).strip(),
                "section": match.group(2).strip(),
                "title": match.group(3).strip(),
            }
            content_lines = []
            continue

        if current:
            content_lines.append(line)

    flush()
    return rows


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    text = TEXT_PATH.read_text(encoding="utf-8")
    rows = parse_rows(text)

    with CSV_PATH.open("w", newline="", encoding="utf-8") as file:
        writer = csv.DictWriter(
            file,
            fieldnames=["number", "section", "title", "content", "usable_for_agents"],
        )
        writer.writeheader()
        writer.writerows(rows)

    JSON_PATH.write_text(json.dumps(rows, indent=2, ensure_ascii=False), encoding="utf-8")
    usable = sum(1 for row in rows if row["usable_for_agents"] == "yes")
    print(f"parsed_rows={len(rows)} usable={usable} not_usable={len(rows) - usable}")
    print(CSV_PATH)
    print(JSON_PATH)


if __name__ == "__main__":
    main()
