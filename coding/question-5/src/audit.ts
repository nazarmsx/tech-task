import {
  GetBucketLocationCommand,
  GetBucketTaggingCommand,
  ListBucketsCommand,
  ListObjectsV2Command,
  PutBucketTaggingCommand,
  S3Client,
  type Tag,
} from "@aws-sdk/client-s3";
import type { BucketAuditRow } from "./types.js";
import { normalizeRegion } from "./region.js";
import { buildSuggestedTags, mergeTagMaps } from "./suggested-tags.js";

const clientCache = new Map<string, S3Client>();

function s3ForRegion(region: string): S3Client {
  let c = clientCache.get(region);
  if (!c) {
    c = new S3Client({ region, maxAttempts: 10 });
    clientCache.set(region, c);
  }
  return c;
}

export async function listAllBucketNames(
  controlClient: S3Client
): Promise<string[]> {
  const out = await controlClient.send(new ListBucketsCommand({}));
  return (out.Buckets ?? [])
    .map((b) => b.Name)
    .filter((n): n is string => !!n);
}

async function getNewestObjectLastModified(
  client: S3Client,
  bucket: string,
  maxPages: number | undefined
): Promise<{ maxIso: string | null; truncated: boolean; pages: number }> {
  let max: Date | null = null;
  let token: string | undefined;
  let pages = 0;
  let truncated = false;

  do {
    pages += 1;
    const out = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        ContinuationToken: token,
        MaxKeys: 1000,
      })
    );

    for (const obj of out.Contents ?? []) {
      if (obj.LastModified && (!max || obj.LastModified > max)) {
        max = obj.LastModified;
      }
    }

    truncated = !!out.IsTruncated;
    token = out.NextContinuationToken;

    if (maxPages != null && pages >= maxPages) {
      if (token) truncated = true;
      break;
    }
  } while (token);

  return {
    maxIso: max ? max.toISOString() : null,
    truncated,
    pages,
  };
}

function tagsToRecord(tags: Tag[] | undefined): Record<string, string> {
  const r: Record<string, string> = {};
  for (const t of tags ?? []) {
    if (t.Key != null && t.Value != null) r[t.Key] = t.Value;
  }
  return r;
}

export type AuditOneBucketOptions = {
  controlClient: S3Client;
  bucket: string;
  cfBuckets: Set<string>;
  staleDays: number;
  maxPagesPerBucket: number | undefined;
  applyTags: boolean;
  now: Date;
};

export async function auditOneBucket(
  opts: AuditOneBucketOptions
): Promise<BucketAuditRow> {
  const notes: string[] = [];
  let region = "unknown";
  let existingTags: Record<string, string> = {};
  let lastObjectModified = "empty";
  let isCloudFrontOrigin = opts.cfBuckets.has(opts.bucket);

  try {
    const loc = await opts.controlClient.send(
      new GetBucketLocationCommand({ Bucket: opts.bucket })
    );
    region = normalizeRegion(loc.LocationConstraint);
  } catch (e) {
    notes.push(`get_location:${String(e)}`);
  }

  const regional = s3ForRegion(region === "unknown" ? "us-east-1" : region);

  let maxIso: string | null = null;
  let listTruncated = false;
  try {
    const r = await getNewestObjectLastModified(
      regional,
      opts.bucket,
      opts.maxPagesPerBucket
    );
    maxIso = r.maxIso;
    listTruncated = r.truncated;
    lastObjectModified = maxIso ?? "empty";
    if (listTruncated) {
      notes.push("list_objects_truncated_before_full_scan");
    }
  } catch (e) {
    notes.push(`list_objects:${String(e)}`);
    lastObjectModified = "unknown";
  }

  try {
    const tagOut = await regional.send(
      new GetBucketTaggingCommand({ Bucket: opts.bucket })
    );
    existingTags = tagsToRecord(tagOut.TagSet);
  } catch (e: unknown) {
    const name = (e as { name?: string }).name;
    if (name === "NoSuchTagSet") {
      existingTags = {};
    } else {
      notes.push(`get_tagging:${String(e)}`);
    }
  }

  const isEmpty = lastObjectModified === "empty";
  const suggestedTags = buildSuggestedTags({
    lastObjectModifiedIso:
      lastObjectModified === "empty" || lastObjectModified === "unknown"
        ? null
        : lastObjectModified,
    isEmpty,
    isCloudFrontOrigin,
    staleDays: opts.staleDays,
    applyAuditTimestamp: opts.applyTags,
    now: opts.now,
  });

  if (opts.applyTags) {
    try {
      const merged = mergeTagMaps(existingTags, suggestedTags);
      const tagSet = Object.entries(merged).map(([Key, Value]) => ({
        Key,
        Value,
      }));
      await regional.send(
        new PutBucketTaggingCommand({
          Bucket: opts.bucket,
          Tagging: { TagSet: tagSet },
        })
      );
    } catch (e) {
      notes.push(`put_tagging:${String(e)}`);
    }
  }

  return {
    bucketName: opts.bucket,
    region,
    lastObjectModified,
    isCloudFrontOrigin,
    existingTags,
    suggestedTags,
    notes,
  };
}
