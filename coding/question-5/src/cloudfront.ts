import {
  CloudFrontClient,
  ListDistributionsCommand,
} from "@aws-sdk/client-cloudfront";

/**
 * Extract S3 bucket name from REST-style or static-website origin hostnames.
 * Custom origins and non-S3 hosts return null.
 */
export function originDomainToBucket(domain: string): string | null {
  const d = domain.trim();
  const lower = d.toLowerCase();
  const rest = lower.indexOf(".s3.");
  if (rest !== -1) return d.slice(0, rest);

  const website = /^(.+)\.s3-website-([^.]+)\.amazonaws\.com$/i.exec(d);
  if (website) return website[1];

  return null;
}

/** Collect bucket names referenced as S3 origins across all distributions. */
export async function loadCloudFrontBucketNames(
  client: CloudFrontClient = new CloudFrontClient({})
): Promise<Set<string>> {
  const buckets = new Set<string>();
  let marker: string | undefined;

  do {
    const out = await client.send(
      new ListDistributionsCommand({ Marker: marker, MaxItems: 100 })
    );
    const list = out.DistributionList;
    const items = list?.Items ?? [];
    for (const d of items) {
      for (const o of d.Origins?.Items ?? []) {
        const domain = o.DomainName;
        if (!domain) continue;
        const b = originDomainToBucket(domain);
        if (b) buckets.add(b);
      }
    }
    if (!list?.IsTruncated) break;
    marker = list.NextMarker;
    if (!marker) break;
  } while (true);

  return buckets;
}
