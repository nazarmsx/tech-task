export type BucketAuditRow = {
  bucketName: string;
  region: string;
  lastObjectModified: string;
  isCloudFrontOrigin: boolean;
  existingTags: Record<string, string>;
  suggestedTags: Record<string, string>;
  notes: string[];
};
