/** Normalize S3 GetBucketLocation LocationConstraint to a regional name. */
export function normalizeRegion(constraint: string | undefined | null): string {
  if (constraint == null || constraint === "") return "us-east-1";
  if (constraint === "EU") return "eu-west-1";
  return constraint;
}
