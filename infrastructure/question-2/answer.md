# Question 2: Service Deployment Strategy
A product team asks the platform team to support preview environments — they want every PR to spin up an
isolated, short-lived environment for testing.

## Overview

Each PR gets an isolated, short-lived AWS environment provisioned by a **CloudFormation stack**. The stack is created when the PR opens, updated on each push, and deleted when the PR closes - CloudFormation handles resource lifecycle atomically, so there are no orphaned DNS records or dangling security groups. Long-lived shared infrastructure (ALB, ECS cluster, VPC) lives in a separate base stack; per-PR stacks import from it via cross-stack references.

---

## What infrastructure components are needed?

**Per-PR stack** provisions:
- ECS Fargate task running the PR's container image, built and pushed to ECR by CI
- ALB listener rule with host-based routing to the task's target group - shared ALB, not one per PR
- Route 53 record giving each environment a predictable URL (`pr-1234.preview.internal.company.com`)

**Base stack** (permanent, deployed once):
- Application Load Balancer in private subnets with a wildcard DNS entry
- ECS cluster, VPC, NAT Gateways, and preview IAM roles

The CI pipeline deploys the stack on PR open and each subsequent push (idempotent, so new commits update the existing stack in place with a rolling task replacement), reads the preview URL from the stack's Outputs, posts it as a PR comment, and tears the stack down on PR close.

---

## How would you handle databases and stateful dependencies?

**Default (Option A):** Preview tasks point at the existing staging DB with read-only credentials from Secrets Manager. Zero extra infrastructure, works for ~80% of PRs (UI checks, API contract testing).

**Opt-in (Option B):** For PRs that need write access, a `preview-db: isolated` label triggers the stack to conditionally include an Aurora Serverless v2 cluster, seeded from a sanitised staging snapshot via a Lambda-backed custom resource. Slower (~5 min) and more expensive - kept opt-in deliberately.

**Other state:**
- Redis: shared ElastiCache cluster with key-prefix isolation per PR number enforced via an environment variable
- SQS: each stack creates its own queues as stack resources, deleted automatically when the stack is torn down
- Third-party APIs: staging credentials only - preview task role scoped to the preview secret path in Secrets Manager

---

## What guardrails would you put in place (cost, cleanup, access)?

**Cost:**
- Every stack is tagged with a TTL timestamp. An EventBridge-scheduled Lambda runs hourly, finds expired stacks, and deletes them. Default TTL is 48 hours, extendable via a PR comment, with a hard cap of 7 days.
- ECS task size is hardcoded in the template (0.25 vCPU / 512 MB) - not a parameter, so it can't be accidentally inflated.
- AWS Budgets alert scoped to the preview tag at $500/month; hard cutoff action at $1,000/month.
- Per-PR stacks never create NAT Gateways - they share the base stack's. This is the single biggest cost trap in ephemeral AWS environments.

**Cleanup:**
- PR close triggers stack deletion in CI. CloudFormation tears down all resources in dependency order.
- Hourly TTL Lambda catches stacks whose PR closed without triggering the CI webhook.
- ECR lifecycle policy expires preview-tagged images after 14 days.

**Access:**
- The shared ALB is in private subnets - preview URLs are VPN-only, not publicly routable.
- Preview task role has no access to production resources or secrets.
- CloudFormation stack events (including failures) are posted back to the PR comment - developers don't need AWS console access to debug.

---

## What would you push back on or say no to?

**"Every PR needs an environment"** - No. Only trigger stack creation if service or infrastructure code changed. PRs touching only docs, tests, or CI config don't need a deployment.

**"Full production parity"** - No. The preview template is deliberately stripped down (no multi-AZ, no auto scaling, no WAF). That boundary is enforced by the template itself, not by convention or trust.

**"Database migrations should run automatically in preview"** - No. Migrations against the shared staging DB mutate shared state and can break other open previews. Block them via an environment variable; teams that need to test a migration use the isolated DB option instead.
