export type SuggestedTagInput = {
  lastObjectModifiedIso: string | null;
  isEmpty: boolean;
  isCloudFrontOrigin: boolean;
  staleDays: number;
  applyAuditTimestamp: boolean;
  now: Date;
};

export function buildSuggestedTags(input: SuggestedTagInput): Record<string, string> {
  const tags: Record<string, string> = {};

  if (input.isEmpty) {
    tags["status"] = "empty";
  } else if (input.lastObjectModifiedIso) {
    const last = new Date(input.lastObjectModifiedIso);
    const ageMs = input.now.getTime() - last.getTime();
    const staleMs = input.staleDays * 24 * 60 * 60 * 1000;
    tags["status"] = ageMs >= staleMs ? "stale" : "active";
  } else {
    tags["status"] = "unknown";
  }

  tags["cdn"] = input.isCloudFrontOrigin ? "true" : "false";

  if (input.applyAuditTimestamp) {
    tags["audit:last-checked"] = input.now.toISOString();
  }

  return tags;
}

export function mergeTagMaps(
  existing: Record<string, string>,
  suggested: Record<string, string>
): Record<string, string> {
  return { ...existing, ...suggested };
}
