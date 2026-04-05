# S3 Bucket Audit Tool (Question 5)

TypeScript/Node CLI that lists all S3 buckets in an account, finds the **newest object** last-modified time (or `empty`), detects **CloudFront** origins pointing at those buckets, reads **tags**, and writes **CSV or JSON**. Optionally **applies** suggested tags (`status`, `cdn`, `audit:last-checked`) after you review a read-only run.

## Prerequisites

- Node.js 18+
- AWS credentials with permission to call the APIs below (IAM user/role, SSO, or `AWS_PROFILE`)

## Install

```bash
cd coding/question-5
npm install
npm run build
```

## Usage

**Read-only report (default)** — no tag writes:

```bash
node dist/index.js audit -f csv -o report.csv
node dist/index.js audit -f json -o report.json
```

**Performance / rate limiting** (~3k buckets): tune parallel bucket work (each bucket still paginates `ListObjectsV2` sequentially):

```bash
node dist/index.js audit --max-bucket-concurrency 15 -o report.csv
```

**Skip CloudFront** (faster if you only care about S3):

```bash
node dist/index.js audit --skip-cloudfront -o report.csv
```

**Cap object listing** per bucket (not a full scan; row gets a note):

```bash
node dist/index.js audit --max-pages-per-bucket 100 -o sample.csv
```

**Stale threshold** (days since newest object; default 90):

```bash
node dist/index.js audit --stale-days 120 -o report.csv
```

**Apply tags** (writes `PutBucketTagging` — merges suggested keys into existing tags):

```bash
node dist/index.js audit --apply-tags -o report-after.csv
```

Suggested tag semantics:

| Tag | Logic |
|-----|--------|
| `status` | `empty` if no objects; `stale` if newest object ≥ `--stale-days` old; else `active`. If listing fails, `unknown`. |
| `cdn` | `true` if the bucket name appears as an S3-style origin on any CloudFront distribution; else `false`. |
| `audit:last-checked` | ISO timestamp **only when** `--apply-tags` is set. |

## IAM (minimum sketch)

Read-only audit:

- `s3:ListAllMyBuckets`
- `s3:GetBucketLocation`
- `s3:ListBucket`
- `s3:GetBucketTagging`
- `cloudfront:ListDistributions`

With `--apply-tags` add:

- `s3:PutBucketTagging`

Tighten to specific buckets via condition keys if your org allows.

## How it works

1. Optionally loads all CloudFront distributions and collects S3 origin bucket names (hostname parsing for `*.s3.*.amazonaws.com` and website endpoints).
2. `ListBuckets`, then for each bucket: `GetBucketLocation` → regional `ListObjectsV2` (paginated) to track **max** `LastModified`, `GetBucketTagging`.
3. Uses `p-limit` for **concurrent buckets**; AWS SDK **retries** (`maxAttempts: 10`) for throttling.

## Trade-offs

- **Newest object time** requires scanning **all** object pages for each bucket unless you use `--max-pages-per-bucket`. Very large buckets are slow and API-heavy; production-scale alternatives include **S3 Inventory**, **Storage Lens**, or sampled estimates.
- **CloudFront mapping** is by **origin domain → bucket name** parsing; OAI/OAC-only custom hostnames or non-S3 origins are not classified as S3 CDN buckets.
- **Tag apply** merges maps; AWS allows **50 tags per bucket** — extremely large tag sets could hit limits.
- Buckets in accounts/regions you cannot read will surface errors in `notes`.

## With more time

- Integrate **S3 Inventory** or **Athena** for last-modified or size without full `ListObjects`.
- Incremental runs (checkpoint file, only re-scan stale buckets).
- `--dry-run` for `--apply-tags` (print `PutBucketTagging` payloads only).
- Structured logging, Slack/webhook summary, multi-account assume-role.
