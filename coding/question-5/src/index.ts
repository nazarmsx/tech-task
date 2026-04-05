#!/usr/bin/env node
import { S3Client } from "@aws-sdk/client-s3";
import { CloudFrontClient } from "@aws-sdk/client-cloudfront";
import { Command } from "commander";
import pLimit from "p-limit";
import {
  auditOneBucket,
  listAllBucketNames,
} from "./audit.js";
import { loadCloudFrontBucketNames } from "./cloudfront.js";
import type { BucketAuditRow } from "./types.js";
import { writeReportCsv, writeReportJson } from "./output.js";

const controlClient = new S3Client({ region: "us-east-1", maxAttempts: 10 });

async function main(): Promise<void> {
  const program = new Command();
  program
    .name("s3-bucket-audit")
    .description("Audit S3 buckets: activity, CloudFront origins, tags")
    .version("1.0.0");

  program
    .command("audit")
    .description("List buckets, scan objects & tags, optionally apply tags")
    .option(
      "-o, --output <file>",
      "Output file path (default: s3-audit-report.<csv|json>)"
    )
    .option("-f, --format <fmt>", "csv or json", "csv")
    .option("--stale-days <n>", "Days without writes to mark stale", "90")
    .option("--apply-tags", "Merge suggested tags onto each bucket (write)", false)
    .option(
      "--max-bucket-concurrency <n>",
      "Parallel bucket audits (rate limiting)",
      "10"
    )
    .option(
      "--max-pages-per-bucket <n>",
      "Stop ListObjects after N pages (adds note; not full scan)"
    )
    .option(
      "--skip-cloudfront",
      "Do not call CloudFront (treat cdn as false)",
      false
    )
    .action(async (opts: {
      output?: string;
      format: string;
      staleDays: string;
      applyTags: boolean;
      maxBucketConcurrency: string;
      maxPagesPerBucket?: string;
      skipCloudfront: boolean;
    }) => {
      const staleDays = Number(opts.staleDays);
      if (!Number.isFinite(staleDays) || staleDays < 0) {
        throw new Error("--stale-days must be a non-negative number");
      }
      const concurrency = Number(opts.maxBucketConcurrency);
      if (!Number.isFinite(concurrency) || concurrency < 1) {
        throw new Error("--max-bucket-concurrency must be >= 1");
      }
      const fmt = opts.format === "json" ? "json" : "csv";
      if (opts.format !== "json" && opts.format !== "csv") {
        throw new Error("--format must be csv or json");
      }
      const outPath =
        opts.output ??
        (fmt === "json" ? "s3-audit-report.json" : "s3-audit-report.csv");

      const maxPagesPerBucket = opts.maxPagesPerBucket
        ? Number(opts.maxPagesPerBucket)
        : undefined;
      if (maxPagesPerBucket != null && (!Number.isFinite(maxPagesPerBucket) || maxPagesPerBucket < 1)) {
        throw new Error("--max-pages-per-bucket must be >= 1");
      }

      let cfBuckets = new Set<string>();
      if (!opts.skipCloudfront) {
        const t0 = Date.now();
        process.stderr.write("Loading CloudFront distributions…\n");
        cfBuckets = await loadCloudFrontBucketNames(
          new CloudFrontClient({ maxAttempts: 10 })
        );
        process.stderr.write(
          `CloudFront: ${cfBuckets.size} bucket name(s) from origins in ${Date.now() - t0}ms\n`
        );
      }

      process.stderr.write("Listing buckets…\n");
      const names = await listAllBucketNames(controlClient);
      process.stderr.write(`Found ${names.length} bucket(s)\n`);

      const limit = pLimit(concurrency);
      const now = new Date();
      const rows: BucketAuditRow[] = new Array(names.length);
      let done = 0;

      await Promise.all(
        names.map((bucket, i) =>
          limit(async () => {
            rows[i] = await auditOneBucket({
              controlClient,
              bucket,
              cfBuckets,
              staleDays,
              maxPagesPerBucket,
              applyTags: opts.applyTags,
              now,
            });
            done += 1;
            if (done % 50 === 0 || done === names.length) {
              process.stderr.write(`Processed ${done}/${names.length}\n`);
            }
          })
        )
      );

      if (fmt === "json") writeReportJson(outPath, rows);
      else writeReportCsv(outPath, rows);

      process.stderr.write(`Wrote ${outPath}\n`);
    });

  await program.parseAsync(process.argv);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
