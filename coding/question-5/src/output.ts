import { writeFileSync } from "node:fs";
import type { BucketAuditRow } from "./types.js";

function escapeCsvField(s: string): string {
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

const CSV_HEADER = [
  "bucketName",
  "region",
  "lastObjectModified",
  "isCloudFrontOrigin",
  "existingTagsJson",
  "suggestedTagsJson",
  "notes",
] as const;

export function writeReportCsv(path: string, rows: BucketAuditRow[]): void {
  const lines: string[] = [CSV_HEADER.join(",")];
  for (const r of rows) {
    const line = [
      escapeCsvField(r.bucketName),
      escapeCsvField(r.region),
      escapeCsvField(r.lastObjectModified),
      escapeCsvField(String(r.isCloudFrontOrigin)),
      escapeCsvField(JSON.stringify(r.existingTags)),
      escapeCsvField(JSON.stringify(r.suggestedTags)),
      escapeCsvField(r.notes.join("; ")),
    ].join(",");
    lines.push(line);
  }
  writeFileSync(path, lines.join("\n"), "utf8");
}

export function writeReportJson(path: string, rows: BucketAuditRow[]): void {
  writeFileSync(path, JSON.stringify(rows, null, 2), "utf8");
}
