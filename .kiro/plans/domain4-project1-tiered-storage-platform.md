# Domain 4, Project 1: Stop PhotoShelf's storage bill from growing (a tiered storage platform with cost visibility)

**Status:** Draft, awaiting user approval. Nothing in this plan has been built, and no AWS resource or project folder exists yet.

## The goal in plain English

**What you are building:** PhotoShelf is a small Sydney company where people share photo albums. Its cloud bill has grown 40 percent in three months and nobody can say why. You build a miniature copy of its storage, with made-up data: a bucket of photos (S3, AWS's file storage), a pile of log files and some disks. Then you add tools that label, sort, shrink and watch it.

**Why it is worth building:** The founders see one number going up. Photos nobody has opened for a year cost the same as today's, 60 million tiny log files are never deleted, and no one can tell which team caused the jump.

**What you will have at the end:**
- A bill split by team, plus an alert that fires before spending gets out of hand.
- Photos that move to cheaper storage on their own when nobody looks at them, and still open quickly when someone does.
- Log files bundled into fewer, larger files, with old ones expiring automatically.
- A report that sets predicted savings beside what you measured,.

**What you will learn for the exam:** how to pick the cheapest storage that still meets the need, for questions like "reduce storage cost for varying access patterns while keeping millisecond access" or "attribute costs to teams".

| Item | Value |
|---|---|
| Source of truth | `docs/domain/saa-c03-domain4-study-guide.html`, section `project-1` (prices dated 30 Nov 2026) |
| Exam domain | Domain 4, Design Cost-Optimized Architectures (20 percent) |
| Task and skills | Task 4.1. Skills 4.1.1 batching, 4.1.2 sizing (gp2 to gp3), 4.1.3 transfer method (decision), 4.1.4 storage auto scaling (decision), 4.1.5 S3 lifecycle, 4.1.6 backup and archival, 4.1.7 migration service (decision), 4.1.8 tier, 4.1.9 lifecycle per data class, 4.1.10 most cost-effective storage service. Knowledge items: cost allocation tags, Budgets, Cost Explorer, anomaly detection |
| Project folder (created at implementation) | `tiered-storage-platform/` with `pyproject.toml` (uv), `src/storage_platform/`, `tests/`, `infra/`, `README.md` |
| Resource tag on everything | `Project=saa-d4-p1` (plus `Team` and `Environment`, see Milestone 1) |
| Region | `ap-southeast-2` (Sydney) for every resource. **Flagged exception:** the Budgets, Cost Explorer (`ce`) and Price List (`pricing`) APIs are called in `us-east-1`. That is the only cross-Region call in the project |
| Prerequisites: read first (guide chapters) | Chapter 1: `#t41-cost-tools`, `#t41-s3-classes`, `#t41-s3-lifecycle`, `#t41-s3-requests`, `#t41-block`, `#t41-backup`, `#t41-transfer`, `#t41-sizing`, and Labs 1.1 to 1.4 (`#t41-labs`). Milestones 1, 3 and 5 reuse Labs 1.1, 1.2 and 1.4, so do those labs first |
| Prerequisites: earlier projects whose code is COPIED | None. This is the first Domain 4 project. Later projects copy `pricing.py` from here (never import across folders) |
| Account state to check before starting | `aws freetier get-account-plan-state` (the Domain 1 guide says some services are unavailable on the Free plan). Expect Paid plan. If you are on the Free plan, stop and ask before continuing |

---

## 1. Goal and scope

### Technical inventory (reference, skip on first read)

The list below is the reference inventory. The milestones explain each piece.

PhotoShelf is a Sydney photo-sharing start-up whose storage bill rose 40 percent in three months. The inventory in the guide is: 6 TB of 3 MB photos in S3 Standard, 1.2 TB a month of 20 KB log objects (60 million objects, never deleted), twelve gp2 EBS volumes (three unattached) and about 200 snapshots without retention, a 500 GB weekly database dump kept forever in S3 Standard, and no tags, budget or per-team view.

The project builds the mechanisms at megabyte scale with synthetic data, measures them, and uses a cost model to scale the result up to the real terabytes. The founders' four asks map to the four outputs:

| Founder ask | Output in this project |
|---|---|
| Bill by team | Cost allocation tags (`Project`, `Team`, `Environment`) activated and read through Cost Explorer (M1, M8) |
| Alert before the next surprise | Monthly budget with actual and forecast alerts, plus Cost Anomaly Detection (M1) |
| Cut storage cost at least 40 percent without slower photos | Intelligent-Tiering for photos (M3), batching and lifecycle for logs (M2, M4), gp3 and snapshot retention (M5), Backup cold tier (M6), scaled by the model (M10) |
| Proof the plan works | `storage-report`: predicted against measured cost, plus a before and after table (M8, M10) |

### Out of scope

- Real terabytes of data. You create megabytes and scale with the model.
- A real on-premises transfer or migration (4.1.3 and 4.1.7 are computed decisions only). The guide's gap section covers them by reading and a table.
- S3 Inventory plus Athena, Storage Lens, replication, CloudFront and EFS tiering. These are the guide's stretch ideas.
- AWS App Runner (closed to new customers since 30 April 2026). Snow Family (closed to new customers).
- Purchasing any commitment.

### Assumptions (change any of them at approval)

1. The account is on the Paid plan, has Cost Explorer enabled, and you hold billing access (root-only IAM billing-access step from the Domain 1 cost safety section).
2. The Domain 1 or Lab 1.1 budget `saa-d4-monthly` may already exist. If it does, reuse it and do not create a duplicate.
3. The guide says "Report JSON in S3" without naming a bucket. This plan adds a third bucket, `saa-d4-p1-reports-<ACCOUNT_ID>`, so the report is not subject to the logs lifecycle rules.
4. To get a per-bucket measured cost from Cost Explorer, the three buckets carry different `Team` tag values: uploads `Team=photos`, logs `Team=platform`, reports `Team=finops`. This also answers the founders' "bill by team" ask.
5. The scenario gives no EBS volume sizes or snapshot sizes. The model uses defaults in `config.py` (proposed: 12 volumes of 200 GiB, 200 snapshots averaging 10 GiB of billed data). They are assumptions, labelled as such in the README, and you can change them at approval.
6. The scenario does not say how long the weekly 500 GB database dumps must be kept. The model proposes: Standard for 30 days, then Glacier Flexible Retrieval, expire at 365 days. This is an assumption, not a guide fact. Glacier Deep Archive is not used in the model because the guide did not get a Sydney rate for it.

---

## 2. Open decisions for you

Answer these before implementation. The default is what the build path assumes. Any other option is valid.

| # | Decision | Options (one-line trade-off) | Default |
|---|---|---|---|
| D1 | Reporter compute | **Lambda zip + EventBridge Scheduler** (seconds of runtime, zero idle cost). Lambda container image (only worth it if you add pandas). ECS Fargate scheduled task (no 15-minute limit, but pays task runtime and a network path). ECS on EC2, EKS or an EC2 cron (out of proportion for a daily job, EKS adds a control-plane fee). Step Functions around Lambda (pays off only for a multi-account fan-out). **App Runner is excluded:** closed to new customers and a web host, not a scheduled job | Lambda zip + Scheduler |
| D2 | Infrastructure as code | **AWS CDK Python in `infra/`** (matches repo default, one-command teardown). Terraform, CloudFormation or SAM (same teardown benefit). Console and CLI scripts (shows every API call, no teardown safety net) | CDK Python |
| D3 | Interface | **Plain Python CLI `storage-report` plus JSON in S3** (nothing to host). FastAPI dashboard or API Gateway with Lambda (nicer browsing, needs hosting and authentication) | CLI plus JSON |
| D4 | Log batching tool in M2 | **A Python buffer in `seed.py`** (no extra service). Amazon Data Firehose in front of the logs bucket (adds a service bill, gives Parquet and compression) | Python buffer |
| D5 | Tag enforcement | **A `tags.py` helper function** (works in any account). An AWS Organizations tag policy (only if this account is the management account and tag policies are enabled) | Helper function |
| D6 | Does the logs lifecycle also expire objects under 128 KB? The guide's single rule uses a size filter, and the filter applies to every action in the rule, so small objects never expire. A second rule would fix that | Keep the guide's rule only (matches the workshop exactly). Add an optional second rule `expire-small-logs` (ObjectSizeLessThan 131072, expire at 365 days) | Guide rule only, mention the gap in the README |
| D7 | **Unit tests.** The workshop's definition of done names `uv run pytest` for the tier chooser (M3), and the simulator and classifier benefit from tests. Do you want unit tests written? | Yes: write tests for `tiers.py`, `lifecycle.py`, `transfer.py` and `model.py` only. No: skip all pytest steps and replace DoD item 3 with a script that prints the three tier results | Not assumed. Needs your answer |
| D8 | Fail-test 3 (Requester Pays) makes one 10-byte object public for a few minutes in a throwaway bucket, because an anonymous 403 is meaningless on an already private bucket | Allow the temporary public object. Or skip the anonymous check and record only the bucket setting | Allow, on a throwaway bucket |

---

## 3. Architecture

```mermaid
flowchart LR
  GEN["Synthetic generator: seed.py"] -->|"photos: storage class INTELLIGENT_TIERING"| UP["S3 uploads bucket"]
  GEN -->|"20,000 logs: one by one, then 20 gzip batches"| LG["S3 logs bucket"]
  LG -->|"lifecycle: day 7 Standard-IA, day 90 Glacier Flexible, expire 365"| COLD["Cold log tiers"]
  EBSV["EBS volumes: gp3 plus tags"] -->|"DLM policy: keep 7, archive one"| SNAP["Snapshots"]
  EBSV -->|"AWS Backup plan: daily and monthly rule"| VAULT["Backup vault with cold storage"]
  TAGS["Cost allocation tags"] --> CE["Cost Explorer, Budgets, Anomaly Detection"]
  SCHED["EventBridge Scheduler"] -->|"daily"| REP["Reporter Lambda: storage-report"]
  REP -->|"BucketSizeBytes by storage class"| CW["CloudWatch"]
  REP -->|"cost by Team and Project tag"| CE
  REP -->|"predicted against measured JSON"| OUT["S3 reports bucket"]
  REP -->|"gap over 25 percent"| SNS["SNS email alert"]
  UP --> CW
  LG --> CW
```

### Data path in plain English

`seed.py` writes two kinds of data. Photos go to the uploads bucket with the Intelligent-Tiering storage class, because access is unknown and objects are well above 128 KB. Logs go to the logs bucket twice: 20,000 times as one tiny object per record (to measure request cost), then as 20 gzip-compressed batches (to measure the saving). A lifecycle rule on the logs bucket moves objects over 128 KB to Standard-IA at day 7 and Glacier Flexible Retrieval at day 90, then expires them at day 365. A second rule aborts incomplete multipart uploads.

EBS volumes are converted from gp2 to gp3 and tagged. Data Lifecycle Manager keeps seven snapshots of volumes tagged `Backup=daily`, and one snapshot is archived to the cheap tier. An AWS Backup plan adds a daily rule and a monthly rule with cold storage.

The reporter reads stored bytes per storage class from CloudWatch (free, updated daily) and cost per tag from Cost Explorer (lags about a day, has prices). It compares both with the cost model, writes JSON to S3, and publishes an SNS message when predicted and measured cost differ by more than 25 percent.

Key trade-offs (from the guide): Intelligent-Tiering costs a US$0.0025 per 1,000 objects monthly monitoring fee but avoids retrieval surprises on a viral photo. A lifecycle rule costs one transition request per object, which batching cuts by a factor of 1,000. gp3 is a flat 20 percent cheaper than gp2 at the same size.

---

## 4. Conventions used in every milestone

```bash
# Run once per terminal session, from the project folder, after `uv sync`
source .venv/bin/activate
export AWS_REGION=ap-southeast-2 AWS_DEFAULT_REGION=ap-southeast-2
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
export UPLOADS=saa-d4-p1-uploads-${ACCOUNT_ID}
export LOGS=saa-d4-p1-logs-${ACCOUNT_ID}
export REPORTS=saa-d4-p1-reports-${ACCOUNT_ID}
export ALERT_EMAIL="<your-email-address>"
```

- **IaC note.** The repo rule is to show console and CLI for every resource. If you choose CDK (D2), the resource is declared in `infra/`, and the CLI block becomes the "what CDK calls for you" learning view plus the verification command. The "What changes" table names the CDK construct.
- **CDK teardown trap.** CDK retains S3 buckets by default. Declare the three buckets with `removal_policy=RemovalPolicy.DESTROY` and `auto_delete_objects=True`, or `cdk destroy` will leave them behind.
- **Prices.** All prices are the guide's Sydney prices dated 30 Nov 2026. `pricing.py` re-reads live prices and prints the date it used.

---

## 5. Milestones

### Milestone 1: Set the visibility baseline

**Skills:** cost tools (Cost Explorer, Budgets, anomaly detection, cost allocation tags).

#### Why this matters

PhotoShelf's payer account shows only service totals. When the bill jumps 40 percent, nobody can say which team or bucket caused it, so the first meeting is an argument instead of a fix. Tags are structured-log fields: if `Team=` was never attached, you cannot group by it later, and a newly activated tag is not retroactive without a backfill request.

#### How it works

```
tag key set on a resource            (Project, Team, Environment)
        |  up to 24 h  -> key appears on the Cost allocation tags page
        v
you Activate the key                  (up to another 24 h to take effect)
        |
        v
Cost Explorer and the CUR gain a column; group-by Team now works
Budgets (actual + forecast) and Anomaly Detection watch the totals
```

- Trigger: you create a tagged resource, then activate the key.
- System: AWS lists user-defined keys only after it has seen them. Budgets refresh up to three times a day and cannot cap spend.
- You see: `aws ce list-cost-allocation-tags` returns the key as `Active`.
- **Sequencing note.** The workshop puts activation in M1, but a key only becomes listable after a tagged resource exists. This plan creates the three tagged buckets first (step 1.2), then activates on day 2 (checkpoint). If Lab 1.1 already activated `Project`, that key is a no-op.

#### What changes

| File | What changes |
|---|---|
| `pyproject.toml`, `.python-version`, `uv.lock` | New project via `uv init`, add `boto3` |
| `src/storage_platform/config.py` | Tag keys and values, bucket names, price date, model assumptions |
| `src/storage_platform/tags.py` | `standard_tags(team)` returns the three tags, and `tag_spec()` for each API shape |
| `infra/` | CDK stack `StorageStack`: three `s3.Bucket` constructs with tags and DESTROY removal |
| `README.md` | Setup, run and teardown sections |

#### Implementation checklist

- [ ] **1.1 Create the project and the tag helper.** No AWS resource. `uv init tiered-storage-platform && cd tiered-storage-platform && uv add boto3`. Write `tags.py`.
- [ ] **1.2 Create the three tagged buckets** (uploads `Team=photos`, logs `Team=platform`, reports `Team=finops`).
  - **Console path:** **Services → S3 → Create bucket → Bucket name** `saa-d4-p1-uploads-<ACCOUNT_ID>` → **AWS Region** Asia Pacific (Sydney) ap-southeast-2 → **Block all public access** (leave on) → **Tags → Add tag** `Project=saa-d4-p1`, `Team=photos`, `Environment=lab` → **Create bucket**. Repeat for the logs bucket (`Team=platform`) and reports bucket (`Team=finops`).
  - **CLI/Boto3 path:**
    ```bash
    for spec in "$UPLOADS:photos" "$LOGS:platform" "$REPORTS:finops"; do
      B=${spec%%:*}; T=${spec##*:}
      aws s3api create-bucket --bucket "$B" --region ap-southeast-2 \
        --create-bucket-configuration LocationConstraint=ap-southeast-2
      aws s3api put-public-access-block --bucket "$B" --public-access-block-configuration \
        BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
      aws s3api put-bucket-tagging --bucket "$B" --tagging \
        "TagSet=[{Key=Project,Value=saa-d4-p1},{Key=Team,Value=$T},{Key=Environment,Value=lab}]"
    done
    ```
- [ ] **1.3 (Optional, D5) Organization tag policy.** Only if this account is the management account.
  - **Console path:** **Services → AWS Organizations → Policies → Tag policies → Create policy → Policy name** `saa-d4-tags` → add keys `Project`, `Team`, `Environment` with allowed values → **Create policy**, then **Attach** to the account.
  - **CLI/Boto3 path:**
    ```bash
    aws organizations enable-policy-type --root-id <ROOT_ID> --policy-type TAG_POLICY
    aws organizations create-policy --name saa-d4-tags --type TAG_POLICY \
      --description "Project, Team, Environment" --content file://tag-policy.json
    aws organizations attach-policy --policy-id <POLICY_ID> --target-id <ACCOUNT_ID>
    ```
    `tag-policy.json` uses `{"tags":{"Project":{"tag_key":{"@@assign":"Project"},"tag_value":{"@@assign":["saa-d4-p1","saa-d4-p2","saa-d4-p3","saa-d4-cap"]}}}}` (extend for the other two keys). A tag policy enforces spelling and values, not presence.
- [ ] **1.4 Activate the cost allocation tags** (do this on day 2, once the keys are listed).
  - **Console path:** **Services → Billing and Cost Management → Cost allocation tags → User-defined cost allocation tags** → tick `Project`, `Team`, `Environment` → **Activate**.
  - **CLI/Boto3 path:**
    ```bash
    aws ce list-cost-allocation-tags --region us-east-1 --status Inactive --tag-keys Project Team Environment
    aws ce update-cost-allocation-tags-status --region us-east-1 --cost-allocation-tags-status \
      TagKey=Project,Status=Active TagKey=Team,Status=Active TagKey=Environment,Status=Active
    ```
- [ ] **1.5 Create the monthly budget with actual and forecast alerts** (skip if `saa-d4-monthly` already exists).
  - **Console path:** **Services → Billing and Cost Management → Budgets → Create budget → Use a template (simplified) → Monthly cost budget → Budget name** `saa-d4-monthly` → **Enter your budgeted amount** `20` → **Email recipients** (your address) → **Create budget**.
  - **CLI/Boto3 path:**
    ```bash
    aws budgets describe-budgets --region us-east-1 --account-id "$ACCOUNT_ID" --query 'Budgets[].BudgetName'
    aws budgets create-budget --region us-east-1 --account-id "$ACCOUNT_ID" \
      --budget '{"BudgetName":"saa-d4-monthly","BudgetLimit":{"Amount":"20","Unit":"USD"},"TimeUnit":"MONTHLY","BudgetType":"COST"}' \
      --notifications-with-subscribers "[
        {\"Notification\":{\"NotificationType\":\"ACTUAL\",\"ComparisonOperator\":\"GREATER_THAN\",\"Threshold\":80,\"ThresholdType\":\"PERCENTAGE\"},
         \"Subscribers\":[{\"SubscriptionType\":\"EMAIL\",\"Address\":\"$ALERT_EMAIL\"}]},
        {\"Notification\":{\"NotificationType\":\"FORECASTED\",\"ComparisonOperator\":\"GREATER_THAN\",\"Threshold\":100,\"ThresholdType\":\"PERCENTAGE\"},
         \"Subscribers\":[{\"SubscriptionType\":\"EMAIL\",\"Address\":\"$ALERT_EMAIL\"}]}]"
    ```
- [ ] **1.6 Add a Cost Anomaly Detection monitor and subscription** (new Cost Explorer users may already have one: check first).
  - **Console path:** **Services → Billing and Cost Management → Cost Anomaly Detection → Create monitor → Monitor type** AWS services → **Monitor name** `saa-d4-services` → **Create alert subscription → Alert frequency** Daily summaries → **Recipients** your email.
  - **CLI/Boto3 path:**
    ```bash
    aws ce get-anomaly-monitors --region us-east-1 --query 'AnomalyMonitors[].MonitorName'
    MON=$(aws ce create-anomaly-monitor --region us-east-1 --anomaly-monitor \
      '{"MonitorName":"saa-d4-services","MonitorType":"DIMENSIONAL","MonitorDimension":"SERVICE"}' \
      --query MonitorArn --output text)
    aws ce create-anomaly-subscription --region us-east-1 --anomaly-subscription \
      "{\"SubscriptionName\":\"saa-d4-daily\",\"MonitorArnList\":[\"$MON\"],\"Frequency\":\"DAILY\",
        \"Subscribers\":[{\"Type\":\"EMAIL\",\"Address\":\"$ALERT_EMAIL\"}],
        \"ThresholdExpression\":{\"Dimensions\":{\"Key\":\"ANOMALY_TOTAL_IMPACT_ABSOLUTE\",\"MatchOptions\":[\"GREATER_THAN_OR_EQUAL\"],\"Values\":[\"5\"]}}}"
    ```

#### Verify

```bash
aws budgets describe-budgets --region us-east-1 --account-id "$ACCOUNT_ID" --query 'Budgets[].BudgetName'
# expect: includes "saa-d4-monthly"
aws budgets describe-notifications-for-budget --region us-east-1 --account-id "$ACCOUNT_ID" --budget-name saa-d4-monthly \
  --query 'Notifications[].NotificationType'
# expect: ["ACTUAL", "FORECASTED"]
aws ce list-cost-allocation-tags --region us-east-1 --status Active --tag-keys Project
# expect (from day 2): CostAllocationTags[0].TagKey == "Project", Status == "Active"
aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=saa-d4-p1 \
  --query 'ResourceTagMappingList[].ResourceARN'
# expect: three bucket ARNs
```

#### Cost trap and teardown

Budgets that only notify, anomaly monitors and tag activation are free. **Keep** the budget, the anomaly monitor and the tag activations after this project, because Projects 2 and 3 and the capstone reuse them (see Risk R2 about the guide's wording). The buckets are empty and cost nothing yet.

---

### Milestone 2: Seed the workload and measure the batching effect

**Skill:** 4.1.1 (batch against individual uploads).

#### Why this matters

PhotoShelf writes 60 million 20 KB log objects a month, one per request batch. S3 charges US$0.0055 per 1,000 PUTs in Sydney, so request charges alone dwarf the cost of storing 1.2 TB. Engineers say "batching helps", but nobody has a number, so nothing changes. This milestone produces the number from your own data.

#### How it works

```
20,000 log records (about 2 KB each)

Path A, one object per record:          Path B, 20 gzip batches of 1,000 records:
  20,000 PUT requests                     20 PUT requests
  20,000 / 1,000 * US$0.0055 = US$0.11    20 / 1,000 * US$0.0055 = US$0.00011
  (20,000 objects, each under 128 KB)     (20 objects, each should stay above 128 KB)

Scale to 60,000,000 records a month (derived from the guide's price):
  A: 60,000,000 / 1,000 * 0.0055 = US$330.00
  B: 60,000 objects / 1,000 * 0.0055 = US$0.33        ratio 1,000, three orders of magnitude
```

- Trigger: `seed.py` run once.
- System: counts its own PUT requests as it sends them, then asks the Price List API for the Sydney PUT rate and multiplies.
- You see: a table in the README with request counts, PUT cost, and the 60-million scaling.
- **Size note.** Milestone 4 and Milestone 9 need each batched object above 128 KB after gzip. Fill the log records with random hex so gzip cannot shrink them more than about 2 to 3 times, and check sizes after upload. If a batch is under 128 KB, use 10 batches instead of 20 and say so in the README.

#### What changes

| File | What changes |
|---|---|
| `src/storage_platform/pricing.py` | New. Price List helper: `s3_put_price_per_1000()`, `s3_storage_price(class)`, returns price and date. Prints the `usagetype` it matched (verify the string on first run, expected `APS2-Requests-Tier1`) |
| `src/storage_platform/seed.py` | New. Generates 300 photo objects (100 KB to 3 MB random bytes) and 20,000 log records; uploads photos with `StorageClass=INTELLIGENT_TIERING`; uploads logs one by one under `raw-individual/` then as gzip batches under `batched/`; counts requests |
| `README.md` | Batching table |

#### Implementation checklist

- [ ] **2.1 Run the seeder.** No new AWS resource (it writes to the buckets from M1).
  - **Console path:** not applicable for 20,000 objects. Spot-check with **Services → S3 → <logs bucket> → Objects → raw-individual/**.
  - **CLI/Boto3 path:**
    ```bash
    uv run python -m storage_platform.seed --photos 300 --logs 20000 --batches 20 \
      --uploads-bucket "$UPLOADS" --logs-bucket "$LOGS"
    ```
- [ ] **2.2 Count and price.**
  - **Console path:** **Services → S3 → <logs bucket> → Metrics** shows object count after a day. Pricing: **calculator.aws → Create estimate → Amazon S3 → Asia Pacific (Sydney)** and enter 20,000 and 20 PUT requests.
  - **CLI/Boto3 path:**
    ```bash
    aws s3 ls "s3://$LOGS/raw-individual/" --recursive --summarize | tail -2
    aws s3 ls "s3://$LOGS/batched/" --recursive --summarize | tail -2
    uv run python -m storage_platform.pricing --service s3-put
    ```
- [ ] **2.3 Write the README batching table** with request counts, PUT cost for both paths, and the scaled 60-million figure.

#### Verify

```bash
aws s3api list-objects-v2 --bucket "$LOGS" --prefix raw-individual/ --query 'length(Contents)'
# expect: 20000
aws s3api list-objects-v2 --bucket "$LOGS" --prefix batched/ --query 'Contents[].Size'
# expect: 20 values, each greater than 131072
aws s3api head-object --bucket "$UPLOADS" --key photos/photo-0001.bin --query StorageClass
# expect: "INTELLIGENT_TIERING"
```

#### Cost trap and teardown

The 20,000 individual PUTs cost about US$0.11 (guide). Do the individual upload once. Do not rerun it. Storage for a few hundred MB for a few days costs cents. Objects are deleted with the buckets at M10.

---

### Milestone 3: Decide the tier for the uploads

**Skills:** 4.1.8 (storage tier), 4.1.10 (most cost-effective service).

#### Why this matters

A photo viewed daily and a photo never opened again should not sit in the same class. Moving everything to Standard-IA looks cheaper per GB, but a viral photo then pays US$0.01 per GB read and a 30-day minimum. The founders need a function that picks the class from an access profile, so the decision is reproducible when traffic changes.

#### How it works

The chooser prices four candidates for the 6 TB set (6,144 GB, about 2.1 million objects of 3 MB) using live prices, retrieval fees, minimum durations and the Intelligent-Tiering monitoring fee. Worked example per GB-month, derived from the guide's prices and ignoring request charges:

| Profile (reads per object per month) | Standard | Intelligent-Tiering | Standard-IA | Glacier Instant Retrieval | Expected winner |
|---|---|---|---|---|---|
| Always hot (30) | 0.0250 | 0.0259 (0.025 plus 0.00085 monitoring) | 0.3138 (0.0138 plus 30 x 0.01) | 0.9050 (0.005 plus 30 x 0.03) | Standard |
| Never read (0) | 0.0250 | 0.0089 over 12 months (30 days at 0.025, 60 at 0.0138, rest at 0.005, plus monitoring) | 0.0138 | 0.0050 | Glacier Instant Retrieval |
| Once a quarter (0.33) | 0.0250 | 0.0184 | 0.0171 (0.0138 plus 0.0033) | 0.0150 (0.005 plus 0.01) | Glacier Instant Retrieval |

The monitoring fee per GB is 341 objects per GB (3 MB each) times US$0.0025 per 1,000 objects. Intelligent-Tiering stays the right answer for the real photo set, where each photo has its own unknown pattern, because it needs no per-object decision and has no retrieval fee. The function proves the break-even points; Intelligent-Tiering is the configured class.

- Trigger: `choose_tier(profile)` call or the unit test.
- System: computes cost per class, returns the cheapest.
- You see: a class name and a cost table.
- **Lifecycle detail.** S3 has no bucket-level default storage class. Photos reach Intelligent-Tiering either because the writer sets `StorageClass` (the seeder does) or because a lifecycle rule transitions new objects at day 0. This plan sets both: the writer, plus a day-0 rule as a safety net. Objects under 128 KB are never monitored or tiered and bill at the Frequent Access rate, so the 100 KB seed photos show this effect.

#### What changes

| File | What changes |
|---|---|
| `src/storage_platform/tiers.py` | New. `AccessProfile`, `choose_tier()`, per-class cost functions |
| `tests/test_tiers.py` | New (only if D7 is yes). Three profiles: always hot returns Standard or Intelligent-Tiering, never read returns a cold class, once a quarter returns Glacier Instant Retrieval |
| `infra/` | Lifecycle rule `uploads-to-it` on the uploads bucket (CDK `lifecycle_rules`) |

#### Implementation checklist

- [ ] **3.1 Write `tiers.py`** and, if D7 is yes, `tests/test_tiers.py`. Run `uv run pytest tests/test_tiers.py`.
- [ ] **3.2 Add the day-0 Intelligent-Tiering safety-net rule on the uploads bucket.**
  - **Console path:** **Services → S3 → <uploads bucket> → Management → Lifecycle rules → Create lifecycle rule → Lifecycle rule name** `uploads-to-it` → **Choose a rule scope** Apply to all objects → tick **Move current versions of objects between storage classes** → **Storage class transitions** Intelligent-Tiering, **Days after object creation** `0` → acknowledge → **Create rule**.
  - **CLI/Boto3 path:**
    ```bash
    cat > uploads-lifecycle.json <<'EOF'
    {"Rules":[
      {"ID":"uploads-to-it","Status":"Enabled","Filter":{},
       "Transitions":[{"Days":0,"StorageClass":"INTELLIGENT_TIERING"}]},
      {"ID":"abort-stale-uploads","Status":"Enabled","Filter":{},
       "AbortIncompleteMultipartUpload":{"DaysAfterInitiation":7}}]}
    EOF
    aws s3api put-bucket-lifecycle-configuration --bucket "$UPLOADS" \
      --lifecycle-configuration file://uploads-lifecycle.json
    ```
- [ ] **3.3 Confirm the class on a seeded photo.**
  - **Console path:** **Services → S3 → <uploads bucket> → photos/photo-0001.bin → Properties → Storage class**.
  - **CLI/Boto3 path:** see Verify.

#### Verify

```bash
uv run pytest tests/test_tiers.py -q          # only if D7 is yes. expect: 3 passed
aws s3api head-object --bucket "$UPLOADS" --key photos/photo-0001.bin --query StorageClass
# expect: "INTELLIGENT_TIERING"
aws s3api get-bucket-lifecycle-configuration --bucket "$UPLOADS" --query 'Rules[].ID'
# expect: ["uploads-to-it", "abort-stale-uploads"]
```

#### Cost trap and teardown

Intelligent-Tiering monitoring is US$0.0025 per 1,000 objects a month: 300 objects cost nothing visible. At 2.1 million objects the model prices it at about US$5.24 a month (derived). No billable resource beyond the buckets.

---

### Milestone 4: Write the log lifecycle and simulate it

**Skills:** 4.1.5 (lifecycle), 4.1.9 (lifecycle per data class).

#### Why this matters

Real lifecycle transitions run about once a day and only start acting after the first rule age (day 7 here). If you wait to find out whether the rule is right, a mistake (for example a missing size filter that turns 20 KB objects into 128 KB billed objects in Standard-IA) is already billing on 60 million objects. A simulator lets you test the rules today.

#### How it works

```
Rule set on the logs bucket (the guide's rule):
  logs-tiering:  filter ObjectSizeGreaterThan 131072
                 day 7   -> STANDARD_IA
                 day 90  -> GLACIER   (Glacier Flexible Retrieval)
                 expire at day 365
  abort-stale-uploads: whole bucket, AbortIncompleteMultipartUpload after 7 days

Simulator input: an inventory listing (key, size, created date), the rule JSON read back from the bucket
Predicted class per object at day 0, 30, 100, 400:
  object over 128 KB:   STANDARD | STANDARD_IA | GLACIER | expired
  object under 128 KB:  STANDARD | STANDARD | STANDARD | STANDARD   (filter skips it, and so does expiry)
```

- Trigger: you apply the rules, then run the simulator.
- System: reads `get-bucket-lifecycle-configuration`, replays each rule against each object age, prices the result (Standard 0.025, Standard-IA 0.0138, Glacier Flexible 0.0045 per GB-month, plus the Glacier 40 KB per-object overhead, and US$0.01 per 1,000 for the Standard-IA transition request).
- You see: a table per age, and a check that every object under 128 KB is predicted to stay in Standard.
- **Gap in the guide's rule (Decision D6).** The size filter applies to expiry too, so objects under 128 KB are never deleted. Mention this in the README.
- **Not stated in the guide:** the Glacier transition request price. Read it from the Price List API at run time and print it. Do not hard-code a guess.
- The July 2026 S3 change (verified in the AWS announcement of that month) means a transition to Standard-IA is no longer blocked before day 30. The 30-day minimum storage charge still applies once the object is there.

#### What changes

| File | What changes |
|---|---|
| `src/storage_platform/lifecycle.py` | New. `LOG_RULES` JSON, `simulate(rules, inventory, ages)`, `early_delete_charge()` (reused in M9) |
| `tests/test_lifecycle.py` | New (only if D7 is yes). Under-128 KB stays Standard at all ages, over-128 KB follows the four-age table |
| `infra/` | Lifecycle rules on the logs bucket |

#### Implementation checklist

- [ ] **4.1 Apply the rule set to the logs bucket.**
  - **Console path:** **Services → S3 → <logs bucket> → Management → Lifecycle rules → Create lifecycle rule → Lifecycle rule name** `logs-tiering` → **Choose a rule scope** Limit the scope using filters → **Object size → Specify minimum object size** `128` KB → tick **Move current versions of objects between storage classes** and **Expire current versions of objects** → add transition Standard-IA at `7` days and Glacier Flexible Retrieval at `90` days → **Days after object creation** `365` for expiration → **Create rule**. Then **Create lifecycle rule → Lifecycle rule name** `abort-stale-uploads` → Apply to all objects → tick **Delete expired object delete markers or incomplete multipart uploads** → `7` days → **Create rule**.
  - **CLI/Boto3 path:**
    ```bash
    cat > logs-lifecycle.json <<'EOF'
    {"Rules":[
      {"ID":"logs-tiering","Status":"Enabled","Filter":{"ObjectSizeGreaterThan":131072},
       "Transitions":[{"Days":7,"StorageClass":"STANDARD_IA"},{"Days":90,"StorageClass":"GLACIER"}],
       "Expiration":{"Days":365}},
      {"ID":"abort-stale-uploads","Status":"Enabled","Filter":{},
       "AbortIncompleteMultipartUpload":{"DaysAfterInitiation":7}}]}
    EOF
    aws s3api put-bucket-lifecycle-configuration --bucket "$LOGS" \
      --transition-default-minimum-object-size all_storage_classes_128K \
      --lifecycle-configuration file://logs-lifecycle.json
    ```
    The abort action sits in its own whole-bucket rule, as in Lab 1.3.
- [ ] **4.2 Dump an inventory listing and run the simulator.**
  - **Console path:** **Services → S3 → <logs bucket> → Objects → Download as CSV** is not offered for the full list. Use the CLI listing below.
  - **CLI/Boto3 path:**
    ```bash
    aws s3api list-objects-v2 --bucket "$LOGS" \
      --query 'Contents[].{Key:Key,Size:Size,LastModified:LastModified}' --output json > inventory.json
    uv run python -m storage_platform.lifecycle simulate --bucket "$LOGS" --inventory inventory.json --ages 0 30 100 400
    ```
- [ ] **4.3 Check the real effect once, after day 8** (optional checkpoint).
  - **Console path:** **Services → S3 → <logs bucket> → batched/<object> → Properties → Storage class**.
  - **CLI/Boto3 path:** `aws s3api head-object --bucket "$LOGS" --key batched/batch-001.json.gz --query StorageClass` (expect `"STANDARD_IA"` after the first daily run past day 7).

#### Verify

```bash
aws s3api get-bucket-lifecycle-configuration --bucket "$LOGS" \
  --query 'Rules[].{ID:ID,Size:Filter.ObjectSizeGreaterThan,Trans:Transitions[].StorageClass,Expire:Expiration.Days,Abort:AbortIncompleteMultipartUpload.DaysAfterInitiation}'
# expect: logs-tiering with Size 131072, Trans [STANDARD_IA, GLACIER], Expire 365; abort-stale-uploads with Abort 7
uv run python -m storage_platform.lifecycle simulate --bucket "$LOGS" --inventory inventory.json --ages 0 30 100 400
# expect: batched/* -> STANDARD, STANDARD_IA, GLACIER, expired.  raw-individual/* -> STANDARD at all four ages
```

#### Cost trap and teardown

Each transition is a request (US$0.01 per 1,000 into Standard-IA). Only the 20 batched objects transition, so the cost is negligible. The 20,000 small objects are skipped by the filter, which is the point. No separate billable resource.

---

### Milestone 5: Move EBS to gp3 and automate snapshot retention

**Skills:** 4.1.2 (sizing), 4.1.6 (backup and archival).

#### Why this matters

PhotoShelf has twelve gp2 volumes, three of them unattached since a migration, and 200 snapshots nobody expires. gp2 costs US$0.12 per GB-month against US$0.096 for gp3, with equal or better performance. A detached volume keeps billing at the same rate. Snapshots without a retention rule pile up changed blocks forever.

#### How it works

```
create 3 gp2 volumes (Backup=daily) + 1 stray volume (Role=stray)
        |
        v  scanner: lists every volume in state "available", gp2 volumes (20 percent saving), old orphan snapshots
        v
modify-volume --volume-type gp3   (in place, no downtime, wait 6 h before the next change to the same volume)
        v
DLM policy: target tag Backup=daily, every 24 h at 03:00 UTC, keep 7 snapshots
        v
modify-snapshot-tier --storage-tier archive   (full copy, US$0.01375 per GB-month, 90-day minimum, restore up to 72 h)
```

- Trigger: you create volumes, run the scanner, convert, create the policy.
- System: Data Lifecycle Manager creates the first snapshot within one hour of the start time, then expires the oldest when the eighth is created.
- You see: no gp2 left, a policy with `RetainRule.Count = 7`, and one snapshot in the archive tier.
- **Reading of the workshop.** "Three gp2 volumes and one stray unattached volume" has no instance attached to any of them, so the scanner will list all four as `available`. This plan identifies the stray one by its `Role=stray` tag and does not add an EC2 instance (extra cost and scope). The DoD line "scanner reports the stray volume" holds because it is in the list.
- **Use 1 GiB volumes.** The minimum, so the archive early-delete charge stays at cents.
- **Retention trap.** If you remove the `Backup=daily` tag from a volume, DLM stops managing its existing snapshots. Delete them by hand at teardown.

#### What changes

| File | What changes |
|---|---|
| `src/storage_platform/ebs_scan.py` | New. Copy of the Lab 1.4 scanner (unattached volumes with monthly cost, gp2 candidates, orphan snapshots older than 90 days). Prices: gp2 0.12, gp3 0.096, snapshot 0.055 |
| `infra/` | `ec2.CfnVolume` ×4 (or CLI), `dlm.CfnLifecyclePolicy`, the DLM role |
| `README.md` | Scanner output and the archive minimum duration |

#### Implementation checklist

- [ ] **5.1 Create three gp2 volumes and one stray volume.**
  - **Console path:** **Services → EC2 → Elastic Block Store → Volumes → Create volume → Volume type** General Purpose SSD (gp2) → **Size (GiB)** `1` → **Availability Zone** ap-southeast-2a → **Add tag** `Project=saa-d4-p1`, `Team=platform`, `Environment=lab`, `Backup=daily` → **Create volume**. Repeat twice. For the stray one, add `Role=stray` and omit `Backup`.
  - **CLI/Boto3 path:**
    ```bash
    for i in 1 2 3; do
      aws ec2 create-volume --availability-zone ap-southeast-2a --size 1 --volume-type gp2 \
        --tag-specifications 'ResourceType=volume,Tags=[{Key=Project,Value=saa-d4-p1},{Key=Team,Value=platform},{Key=Environment,Value=lab},{Key=Backup,Value=daily}]'
    done
    aws ec2 create-volume --availability-zone ap-southeast-2a --size 1 --volume-type gp2 \
      --tag-specifications 'ResourceType=volume,Tags=[{Key=Project,Value=saa-d4-p1},{Key=Team,Value=platform},{Key=Environment,Value=lab},{Key=Role,Value=stray}]'
    ```
- [ ] **5.2 Run the scanner** (`uv run python -m storage_platform.ebs_scan`).
- [ ] **5.3 Convert all four volumes to gp3** (the stray stays unattached and tagged `Role=stray`; it is converted so the DoD "no gp2" check passes).
  - **Console path:** **Services → EC2 → Volumes →** select the volume **→ Actions → Modify volume → Volume type** General Purpose SSD (gp3) → **Modify**.
  - **CLI/Boto3 path:**
    ```bash
    for V in $(aws ec2 describe-volumes --filters Name=tag:Project,Values=saa-d4-p1 Name=volume-type,Values=gp2 \
        --query 'Volumes[].VolumeId' --output text); do
      aws ec2 modify-volume --volume-id "$V" --volume-type gp3
    done
    ```
- [ ] **5.4 Create the DLM default role and the snapshot policy.**
  - **Console path:** **Services → EC2 → Elastic Block Store → Lifecycle Manager → Create lifecycle policy → Policy type** EBS snapshot policy → **Target resource type** Volume → **Target resource tags** `Backup=daily` → **IAM role** Default role → **Schedule name** `daily-keep-7` → **Frequency** Daily, every 24 hours, **Starting at** the next full hour in UTC → **Retention type** Count, `7` → **Copy tags from source** on → **Create policy**.
  - **CLI/Boto3 path:**
    ```bash
    aws dlm create-default-role --resource-type snapshot
    cat > dlm-policy.json <<'EOF'
    {"ResourceTypes":["VOLUME"],
     "TargetTags":[{"Key":"Backup","Value":"daily"}],
     "Schedules":[{"Name":"daily-keep-7","CopyTags":true,
       "CreateRule":{"Interval":24,"IntervalUnit":"HOURS","Times":["03:00"]},
       "RetainRule":{"Count":7}}]}
    EOF
    aws dlm create-lifecycle-policy --description "saa-d4-p1 daily keep 7" --state ENABLED \
      --execution-role-arn arn:aws:iam::${ACCOUNT_ID}:role/AWSDataLifecycleManagerDefaultRole \
      --policy-details file://dlm-policy.json \
      --tags Project=saa-d4-p1
    ```
- [ ] **5.5 Take one manual snapshot and archive it.** The first DLM snapshot can take up to an hour, so take one now.
  - **Console path:** **Services → EC2 → Snapshots → Create snapshot → Resource type** Volume → pick a `Backup=daily` volume → **Description** `p1-archive-demo` → add the Project tag → **Create snapshot**. When it shows Completed: select it **→ Actions → Manage storage tier → Archive**.
  - **CLI/Boto3 path:**
    ```bash
    VOL=$(aws ec2 describe-volumes --filters Name=tag:Backup,Values=daily Name=tag:Project,Values=saa-d4-p1 \
      --query 'Volumes[0].VolumeId' --output text)
    SNAP=$(aws ec2 create-snapshot --volume-id "$VOL" --description p1-archive-demo \
      --tag-specifications 'ResourceType=snapshot,Tags=[{Key=Project,Value=saa-d4-p1}]' \
      --query SnapshotId --output text)
    aws ec2 wait snapshot-completed --snapshot-ids "$SNAP"
    aws ec2 modify-snapshot-tier --snapshot-id "$SNAP" --storage-tier archive
    aws ec2 describe-snapshot-tier-status --filters Name=snapshot-id,Values="$SNAP"
    ```
    Record the minimum archive period (90 days) in the README.

#### Verify

```bash
aws ec2 describe-volumes --filters Name=tag:Project,Values=saa-d4-p1 --query 'Volumes[].[VolumeId,VolumeType,State]' --output table
# expect: four gp3 rows (plus the gp3 backup target after M6), no gp2 row, all State "available"
aws dlm get-lifecycle-policies --query 'Policies[].PolicyId' --output text
aws dlm get-lifecycle-policy --policy-id <POLICY_ID> --query 'Policy.PolicyDetails.Schedules[0].RetainRule.Count'
# expect: 7
aws ec2 describe-snapshot-tier-status --filters Name=snapshot-id,Values="$SNAP" --query 'SnapshotTierStatuses[0].StorageTier'
# expect: "archive" (may read "standard" with a status of "archival-in-progress" for a short time)
```

#### Cost trap and teardown

Volumes bill while they exist whether attached or not (gp3 US$0.096 per GB-month, 1 GiB is cents). Deleting an archived snapshot before 90 days charges the remaining days: about US$0.04 for a 1 GiB snapshot (1 GiB x US$0.01375 x about 89/30 months, derived). DLM never deletes snapshots when you delete the policy. Teardown order: delete the DLM policy, then every snapshot tagged `Project=saa-d4-p1` (including the archived one), then the volumes.

---

### Milestone 6: Add the backup plan

**Skill:** 4.1.6 (AWS Backup with cold storage).

#### Why this matters

Per-service snapshot schedules do not scale to many resource types, and long-term copies in the warm tier cost several times more than a cold tier. An audit requirement of "monthly copies for a year" needs one policy engine with a lifecycle. Cold storage has a 90-day minimum, and a plan that sets delete-after below transition plus 90 is rejected.

#### How it works

```
Backup plan "saa-d4-p1-plan"
  rule daily   : cron(0 3 * * ? *)  delete after 35 days
  rule monthly : cron(0 3 1 * ? *)  move to cold after 30 days, delete after 120 days (30 + 90)
Selection by tag: BackupPlan=saa-d4-p1  (on one separate 1 GiB gp3 volume)
On-demand job: start-backup-job on that volume -> a completed recovery point in the vault
```

- Trigger: the schedule fires, or you start an on-demand job.
- System: AWS Backup snapshots the volume into a vault. For EBS, cold storage means the snapshot archive tier, which needs an explicit opt-in (`OptInToArchiveForSupportedResources`) and applies only to rules that run monthly or less often, with total retention above 90 days. The monthly rule meets both conditions. The archive step converts the incremental snapshot to a full one.
- You see: a recovery point with status `COMPLETED`. The 30-day cold transition itself is configured but cannot be observed in this project.

#### What changes

| File | What changes |
|---|---|
| `infra/` | `backup.CfnBackupVault`, `backup.CfnBackupPlan` (two rules), `backup.CfnBackupSelection`, service role |
| `src/storage_platform/config.py` | Plan name, vault name, the selection tag |
| `README.md` | Cold-storage 90-day rule and the EBS opt-in |

#### Implementation checklist

- [ ] **6.1 Create a small tagged target volume.**
  - **Console path:** **Services → EC2 → Volumes → Create volume** gp3, `1` GiB, tags `Project=saa-d4-p1`, `BackupPlan=saa-d4-p1`.
  - **CLI/Boto3 path:**
    ```bash
    BVOL=$(aws ec2 create-volume --availability-zone ap-southeast-2a --size 1 --volume-type gp3 \
      --tag-specifications 'ResourceType=volume,Tags=[{Key=Project,Value=saa-d4-p1},{Key=Team,Value=platform},{Key=Environment,Value=lab},{Key=BackupPlan,Value=saa-d4-p1}]' \
      --query VolumeId --output text)
    ```
- [ ] **6.2 Create the backup role.**
  - **Console path:** **Services → AWS Backup → Backup plans → Create backup plan** creates `AWSBackupDefaultServiceRole` for you the first time you assign resources. Or **IAM → Roles → Create role → AWS service → Backup**.
  - **CLI/Boto3 path:**
    ```bash
    aws iam create-role --role-name saa-d4-p1-backup-role --tags Key=Project,Value=saa-d4-p1 \
      --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"backup.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
    aws iam attach-role-policy --role-name saa-d4-p1-backup-role \
      --policy-arn arn:aws:iam::aws:policy/service-role/AWSBackupServiceRolePolicyForBackup
    ```
- [ ] **6.3 Create the vault and the plan.**
  - **Console path:** **Services → AWS Backup → Backup vaults → Create backup vault → Backup vault name** `saa-d4-p1-vault` → **Create**. Then **Backup plans → Create backup plan → Build a new plan → Backup plan name** `saa-d4-p1-plan`. Rule 1: **Rule name** `daily`, **Backup frequency** Daily, **Backup vault** `saa-d4-p1-vault`, **Total retention period** 35 days. Rule 2: **Rule name** `monthly`, **Backup frequency** Monthly, tick **Transition to cold storage** after 30 days, **Total retention period** 120 days. Add the Project tag. **Create plan**.
  - **CLI/Boto3 path:**
    ```bash
    aws backup create-backup-vault --backup-vault-name saa-d4-p1-vault --backup-vault-tags Project=saa-d4-p1
    cat > backup-plan.json <<'EOF'
    {"BackupPlanName":"saa-d4-p1-plan","Rules":[
      {"RuleName":"daily","TargetBackupVaultName":"saa-d4-p1-vault","ScheduleExpression":"cron(0 3 * * ? *)",
       "Lifecycle":{"DeleteAfterDays":35}},
      {"RuleName":"monthly","TargetBackupVaultName":"saa-d4-p1-vault","ScheduleExpression":"cron(0 3 1 * ? *)",
       "Lifecycle":{"MoveToColdStorageAfterDays":30,"DeleteAfterDays":120,"OptInToArchiveForSupportedResources":true}}]}
    EOF
    PLAN_ID=$(aws backup create-backup-plan --backup-plan file://backup-plan.json \
      --backup-plan-tags Project=saa-d4-p1 --query BackupPlanId --output text)
    ```
    If the CLI rejects `OptInToArchiveForSupportedResources`, update AWS CLI v2. If it rejects `DeleteAfterDays` 120, use 121 and note it (AWS documents the requirement as at least 90 days after the transition).
- [ ] **6.4 Assign by tag.**
  - **Console path:** **Backup plans → saa-d4-p1-plan → Assign resources → Resource assignment name** `by-tag` → **IAM role** `saa-d4-p1-backup-role` → **Resource selection** Include specific resource types → **EBS** → **Refine selection using tags** `BackupPlan` equals `saa-d4-p1` → **Assign resources**.
  - **CLI/Boto3 path:**
    ```bash
    aws backup create-backup-selection --backup-plan-id "$PLAN_ID" --backup-selection \
      "{\"SelectionName\":\"by-tag\",\"IamRoleArn\":\"arn:aws:iam::${ACCOUNT_ID}:role/saa-d4-p1-backup-role\",
        \"Resources\":[\"arn:aws:ec2:*:*:volume/*\"],
        \"Conditions\":{\"StringEquals\":[{\"ConditionKey\":\"aws:ResourceTag/BackupPlan\",\"ConditionValue\":\"saa-d4-p1\"}]}}"
    ```
- [ ] **6.5 Run one on-demand backup.**
  - **Console path:** **Services → AWS Backup → Protected resources → Create on-demand backup → Resource type** EBS → pick the volume → **Backup vault** `saa-d4-p1-vault` → **Retention** 35 days → **IAM role** `saa-d4-p1-backup-role` → **Create on-demand backup**.
  - **CLI/Boto3 path:**
    ```bash
    JOB=$(aws backup start-backup-job --backup-vault-name saa-d4-p1-vault \
      --resource-arn arn:aws:ec2:ap-southeast-2:${ACCOUNT_ID}:volume/${BVOL} \
      --iam-role-arn arn:aws:iam::${ACCOUNT_ID}:role/saa-d4-p1-backup-role \
      --lifecycle DeleteAfterDays=35 --query BackupJobId --output text)
    aws backup describe-backup-job --backup-job-id "$JOB" --query State
    ```

#### Verify

```bash
aws backup get-backup-plan --backup-plan-id "$PLAN_ID" \
  --query 'BackupPlan.Rules[].{Rule:RuleName,Cold:Lifecycle.MoveToColdStorageAfterDays,Delete:Lifecycle.DeleteAfterDays}'
# expect: daily Delete 35. monthly Cold 30, Delete 120 or more
aws backup list-recovery-points-by-backup-vault --backup-vault-name saa-d4-p1-vault \
  --query 'RecoveryPoints[].Status'
# expect: ["COMPLETED"] (the job takes a few minutes)
```

#### Cost trap and teardown

A recovery point you forget bills until it expires. At teardown run `aws backup delete-recovery-point` for each point, then delete the selection, the plan and the vault (a vault with recovery points cannot be deleted).

---

### Milestone 7: Write the decisions for transfer, migration and growth

**Skills:** 4.1.3 (transfer method), 4.1.4 (auto scaling), 4.1.7 (migration service).

#### Why this matters

These three skills need an on-premises source, an agent or an appliance, so nothing is deployed. A founder asking "how long does moving the 20 TB archive take, and what does DataSync cost?" needs a number, not an adjective. Computing it forces you to state the link speed and the unit.

#### How it works

```
transfer_days(tb, mbps, efficiency=1.0) = tb * 1e12 * 8 / (mbps * 1e6 * efficiency) / 86400
  20 TB at 1 Gbps ideal   = 160,000 s = 1.85 days      (guide check: 100 TB at 1 Gbps = 9.3 days)
  20 TB at 100 Mbps ideal = 1,600,000 s = 18.5 days
DataSync = GB * US$0.0125  ->  20,000 GB = US$250.00   (decimal GB; 20 TiB = 20,480 GB = US$256.00)
```

| Question | Answer to defend in the README |
|---|---|
| Nightly NFS share | DataSync on a schedule (verification, bandwidth limit). Storage Gateway only if apps must keep a live NFS mount |
| SFTP partner | Transfer Family (US$0.30 per hour per protocol endpoint, about US$219 a month, plus US$0.04 per GB downloaded) if the partner cannot change. Presigned S3 URLs if the partner can |
| Tape-library backup application | Storage Gateway in Tape Gateway mode (presents a virtual tape library). Snow Family is closed to new customers |
| Which stores grow without action | S3, EFS, DynamoDB storage, Aurora storage |
| Which need a plan | EBS (modify then extend the file system), RDS non-Aurora storage (autoscaling with a `MaxAllocatedStorage` ceiling) |

#### What changes

| File | What changes |
|---|---|
| `src/storage_platform/transfer.py` | New. `transfer_days()`, `datasync_cost()`, `transfer_family_monthly()` |
| `tests/test_transfer.py` | New (only if D7 is yes) |
| `README.md` | The three computed answers with the price date |

#### Implementation checklist

No AWS resource is created in this milestone, so there are no console or CLI resource steps.

- [ ] **7.1 Ask for your real link speed** (or use 1 Gbps and 100 Mbps as the two cases) and write `transfer.py`.
- [ ] **7.2 Write the three answers in the README** with numbers and the price date (30 Nov 2026).
- [ ] **7.3 Add a "stores that scale themselves" table** for PhotoShelf: uploads (S3), logs (S3), dumps (S3), EBS (plan), any RDS (autoscaling with a maximum).

#### Verify

```bash
uv run python -m storage_platform.transfer --tb 20 --mbps 1000 100 --gb-price 0.0125
# expect: 1.85 days at 1000 Mbps, 18.52 days at 100 Mbps, DataSync US$250.00 for 20,000 GB
```

#### Cost trap and teardown

None. Free.

---

### Milestone 8: Build the reporter and measure predicted against actual

**Quality and cost milestone.** Skills: cost tools, 4.1.5, 4.1.10 (evidence loop).

#### Why this matters

A model that is never compared with the bill drifts. Two months later a lifecycle rule was disabled, or a bucket has a version leak, and nobody notices because the model still "predicts" the right number. The reporter closes the loop daily and emails you only when the gap exceeds 25 percent.

#### How it works

```
EventBridge Scheduler (daily 07:00 Australia/Sydney)
   -> Lambda storage-report (arm64, zip)
        1. CloudWatch  AWS/S3 BucketSizeBytes by BucketName x StorageType   (daily metric, free)
        2. Price List  Sydney storage prices                                   (us-east-1 client)
        3. model.py    predicted monthly cost per bucket from bytes by class + request counts
        4. Cost Explorer get_cost_and_usage, filter Project=saa-d4-p1, group by TAG Team   (US$0.01 per call)
        5. measured = (cost over the last full days / days) * 30.4
        6. write report-YYYY-MM-DD.json to S3 reports bucket
        7. if abs(predicted - measured) / measured > 0.25 -> SNS publish
```

- You see: one line per bucket, for example `uploads  predicted 0.0031  measured 0.0029  gap 6.9 percent`.
- **Lag.** CloudWatch storage metrics update daily and billing data lags about a day, so the first useful report is the day after you create data. Cost allocation tag data needs the activation from M1.
- **Small-scale caveat.** At megabyte scale, cost is dominated by request charges and cent rounding, so the 25 percent alert will probably fire. Treat it as proof that the alert path works, and say so in the README. Keep the threshold a parameter.
- On day 2 the logs bucket should still be in Standard (day 7 has not passed). The uploads bucket should show Intelligent-Tiering Frequent Access bytes.

#### What changes

| File | What changes |
|---|---|
| `src/storage_platform/model.py` | New. Cost model for the four data classes (uploads, logs, EBS and snapshots, DB dumps), used by M10 too |
| `src/storage_platform/report.py` | New. `main()` for the `storage-report` script entry point, and `handler(event, context)` for Lambda |
| `pyproject.toml` | `[project.scripts] storage-report = "storage_platform.report:main"` |
| `infra/` | Lambda, IAM role, SNS topic, Scheduler schedule and role |

#### Implementation checklist

- [ ] **8.1 Create the SNS topic and confirm the email.**
  - **Console path:** **Services → Amazon SNS → Topics → Create topic → Type** Standard → **Name** `saa-d4-p1-alerts` → **Tags** `Project=saa-d4-p1` → **Create topic → Create subscription → Protocol** Email → **Endpoint** your email → **Create subscription**, then click the link in the confirmation email.
  - **CLI/Boto3 path:**
    ```bash
    TOPIC_ARN=$(aws sns create-topic --name saa-d4-p1-alerts --tags Key=Project,Value=saa-d4-p1 --query TopicArn --output text)
    aws sns subscribe --topic-arn "$TOPIC_ARN" --protocol email --notification-endpoint "$ALERT_EMAIL"
    ```
    The subscription stays `PendingConfirmation` until you click the link.
- [ ] **8.2 Create the Lambda execution role (least privilege).**
  - **Console path:** **Services → IAM → Roles → Create role → AWS service → Lambda →** attach `AWSLambdaBasicExecutionRole` → **Role name** `saa-d4-p1-report-role` → **Create role**, then **Add permissions → Create inline policy** with the JSON below.
  - **CLI/Boto3 path:**
    ```bash
    aws iam create-role --role-name saa-d4-p1-report-role --tags Key=Project,Value=saa-d4-p1 \
      --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
    aws iam attach-role-policy --role-name saa-d4-p1-report-role \
      --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
    aws iam put-role-policy --role-name saa-d4-p1-report-role --policy-name report-access --policy-document "{
      \"Version\":\"2012-10-17\",\"Statement\":[
       {\"Effect\":\"Allow\",\"Action\":[\"cloudwatch:GetMetricStatistics\",\"ce:GetCostAndUsage\",\"pricing:GetProducts\"],\"Resource\":\"*\"},
       {\"Effect\":\"Allow\",\"Action\":\"s3:PutObject\",\"Resource\":\"arn:aws:s3:::${REPORTS}/*\"},
       {\"Effect\":\"Allow\",\"Action\":\"sns:Publish\",\"Resource\":\"${TOPIC_ARN}\"}]}"
    ```
- [ ] **8.3 Package and create the Lambda function.**
  - **Console path:** **Services → Lambda → Functions → Create function → Author from scratch → Function name** `saa-d4-p1-storage-report` → **Runtime** Python 3.13 → **Architecture** arm64 → **Execution role** Use an existing role `saa-d4-p1-report-role` → **Create function** → **Code → Upload from → .zip file** → **Configuration → Environment variables** (below) → **General configuration → Timeout** 2 min.
  - **CLI/Boto3 path:**
    ```bash
    (cd src && zip -qr ../reporter.zip storage_platform)
    ROLE_ARN=arn:aws:iam::${ACCOUNT_ID}:role/saa-d4-p1-report-role
    aws lambda create-function --function-name saa-d4-p1-storage-report --runtime python3.13 --architectures arm64 \
      --handler storage_platform.report.handler --zip-file fileb://reporter.zip --role "$ROLE_ARN" \
      --timeout 120 --memory-size 256 \
      --environment "Variables={REPORTS_BUCKET=$REPORTS,TOPIC_ARN=$TOPIC_ARN,PROJECT_TAG=saa-d4-p1,THRESHOLD=0.25}" \
      --tags Project=saa-d4-p1,Team=finops,Environment=lab
    ```
    boto3 ships in the Lambda runtime, so the zip holds only your code. If Python 3.13 is not offered, pick the newest listed runtime.
- [ ] **8.4 Create the Scheduler role and the schedule.**
  - **Console path:** **Services → Amazon EventBridge → Scheduler → Schedules → Create schedule → Schedule name** `saa-d4-p1-daily-report` → **Recurring schedule → Cron-based** `0 7 * * ? *` → **Time zone** Australia/Sydney → **Flexible time window** Off → **Target** AWS Lambda → pick the function → **Execution role** Create new role → **Create schedule**.
  - **CLI/Boto3 path:**
    ```bash
    aws iam create-role --role-name saa-d4-p1-scheduler-role --tags Key=Project,Value=saa-d4-p1 \
      --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"scheduler.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
    FN_ARN=$(aws lambda get-function --function-name saa-d4-p1-storage-report --query Configuration.FunctionArn --output text)
    aws iam put-role-policy --role-name saa-d4-p1-scheduler-role --policy-name invoke --policy-document \
      "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":\"lambda:InvokeFunction\",\"Resource\":\"$FN_ARN\"}]}"
    aws scheduler create-schedule --name saa-d4-p1-daily-report \
      --schedule-expression "cron(0 7 * * ? *)" --schedule-expression-timezone "Australia/Sydney" \
      --flexible-time-window Mode=OFF \
      --target "{\"Arn\":\"$FN_ARN\",\"RoleArn\":\"arn:aws:iam::${ACCOUNT_ID}:role/saa-d4-p1-scheduler-role\"}"
    ```
- [ ] **8.5 Run it locally, then in Lambda, the day after seeding.**
  - **Console path:** **Lambda → saa-d4-p1-storage-report → Test → Invoke**.
  - **CLI/Boto3 path:** `uv run storage-report` and `aws lambda invoke --function-name saa-d4-p1-storage-report --payload '{}' out.json && cat out.json`.

#### Verify

```bash
uv run storage-report
# expect: one line per bucket "predicted ... measured ... gap ..." and "wrote s3://<reports bucket>/report-<date>.json"
aws s3 ls "s3://$REPORTS/"
# expect: at least one report-*.json
aws sns list-subscriptions-by-topic --topic-arn "$TOPIC_ARN" --query 'Subscriptions[].SubscriptionArn'
# expect: an ARN, not "PendingConfirmation"
```

Run again the next day. Expect the uploads bytes under `IntelligentTieringFAStorage` and the logs bytes still under `StandardStorage`.

#### Cost trap and teardown

Each Cost Explorer call is US$0.01 and the reporter makes a few per run. Lambda and Scheduler are free at this volume. Delete the schedule, the function, the topic and the roles at teardown (`aws scheduler delete-schedule --name saa-d4-p1-daily-report`).

---

### Milestone 9: Test the failure modes

**Failure-test milestone.** Skills: 4.1.5, 4.1.9, 4.1.6.

#### Why this matters

Every cold storage class has a rule that bites when you ignore it: a size filter that skips small files, a minimum duration that bills days you did not use, a restore that is not instant, and an access mode that rejects anonymous callers. A Monday-morning "why is this object unreadable?" ticket is the Glacier one. Prove each rule once, with your own commands, and record the output.

#### How it works

| Test | Trigger | What the system does | What you see |
|---|---|---|---|
| 1. Size filter | Upload a 50 KB and a 300 KB object under `failtest/` with a throwaway rule (Days 0, Standard-IA, 128 KB filter) | The daily lifecycle run skips the 50 KB object | Next day: 300 KB object `STANDARD_IA`, 50 KB object has no `StorageClass` field (Standard) |
| 2. Early delete | `early_delete_charge()` in the simulator for a 1 GB Standard-IA object deleted after 10 days | Model bills the remaining 20 of the 30 minimum days | 1 GB x US$0.0138 x 20/30 = US$0.0092 (derived from guide price) |
| 3. Requester Pays | Anonymous `curl` against a throwaway public-read object with Requester Pays on | S3 cannot bill an anonymous caller | HTTP 403 (a 200 before the setting) |
| 4. Glacier restore | `get-object` on a `GLACIER` object, then `restore-object` with Expedited | Read fails until the restore completes | `InvalidObjectState`, then after 1 to 5 minutes `ongoing-request="false"` and a successful read |

#### What changes

| File | What changes |
|---|---|
| `src/storage_platform/lifecycle.py` | `early_delete_charge(size_gb, storage_class, days_in_class)` |
| `tests/test_lifecycle.py` | One more case (only if D7 is yes) |
| `README.md` or `docs/failure-tests.md` | For each test: the command, the observed output, the date |

#### Implementation checklist

- [ ] **9.1 Test 1: size filter on real S3.**
  - **Console path:** **Services → S3 → <logs bucket> → Management → Lifecycle rules → Create lifecycle rule** `failtest-ia` → scope: prefix `failtest/`, minimum object size 128 KB → transition Standard-IA at `0` days (or `1` if the console refuses 0) → **Create rule**. Upload both files under `failtest/` with **Upload → Add files**. Check **Properties → Storage class** the next day.
  - **CLI/Boto3 path:**
    ```bash
    head -c 51200 /dev/urandom > 50kb.log; head -c 307200 /dev/urandom > 300kb.log
    aws s3 cp 50kb.log "s3://$LOGS/failtest/50kb.log"; aws s3 cp 300kb.log "s3://$LOGS/failtest/300kb.log"
    # merge a third rule into logs-lifecycle.json, then re-run put-bucket-lifecycle-configuration:
    #  {"ID":"failtest-ia","Status":"Enabled","Filter":{"And":{"Prefix":"failtest/","ObjectSizeGreaterThan":131072}},
    #   "Transitions":[{"Days":0,"StorageClass":"STANDARD_IA"}]}
    # next day:
    aws s3api head-object --bucket "$LOGS" --key failtest/300kb.log --query StorageClass   # expect "STANDARD_IA"
    aws s3api head-object --bucket "$LOGS" --key failtest/50kb.log  --query StorageClass   # expect null (Standard)
    ```
    If `Days: 0` is rejected, your CLI has not picked up the July 2026 change: use `1` and say so.
- [ ] **9.2 Test 2: early-delete charge.** Run `uv run python -m storage_platform.lifecycle early-delete --gb 1 --class STANDARD_IA --days 10`. No AWS resource.
- [ ] **9.3 Test 3: Requester Pays (needs D8 = allow).** Use a throwaway bucket.
  - **Console path:** **Services → S3 → Create bucket** `saa-d4-p1-rp-<ACCOUNT_ID>` with **Block all public access** off for this bucket only, tag `Project=saa-d4-p1` → **Permissions → Bucket policy** allowing `s3:GetObject` on `hello.txt` to `*` → upload `hello.txt` → fetch its Object URL in a private browser window (200) → **Properties → Requester pays → Edit → Enable** → reload (403).
  - **CLI/Boto3 path:**
    ```bash
    RP=saa-d4-p1-rp-${ACCOUNT_ID}
    aws s3api create-bucket --bucket "$RP" --region ap-southeast-2 --create-bucket-configuration LocationConstraint=ap-southeast-2
    aws s3api put-bucket-tagging --bucket "$RP" --tagging 'TagSet=[{Key=Project,Value=saa-d4-p1}]'
    aws s3api put-public-access-block --bucket "$RP" --public-access-block-configuration \
      BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=false,RestrictPublicBuckets=false
    aws s3api put-bucket-policy --bucket "$RP" --policy "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Principal\":\"*\",\"Action\":\"s3:GetObject\",\"Resource\":\"arn:aws:s3:::$RP/hello.txt\"}]}"
    echo hello > hello.txt && aws s3 cp hello.txt "s3://$RP/hello.txt"
    curl -s -o /dev/null -w '%{http_code}\n' "https://$RP.s3.ap-southeast-2.amazonaws.com/hello.txt"   # expect 200
    aws s3api put-bucket-request-payment --bucket "$RP" --request-payment-configuration Payer=Requester
    curl -s -o /dev/null -w '%{http_code}\n' "https://$RP.s3.ap-southeast-2.amazonaws.com/hello.txt"   # expect 403
    ```
    Delete the bucket straight after (see teardown). Your own account never needs the payer header, so only the anonymous check is meaningful here. If account-level Block Public Access is on, the 200 baseline will fail: skip this test and record why (D8).
- [ ] **9.4 Test 4: Glacier Flexible Retrieval restore.**
  - **Console path:** **Services → S3 → <logs bucket> → Upload → Properties → Storage class** Glacier Flexible Retrieval → upload `restore-me.txt` under `failtest/`. Open it: the console says it must be restored. **Object actions → Initiate restore → Number of days** `1` → **Retrieval tier** Expedited → **Initiate restore**.
  - **CLI/Boto3 path:**
    ```bash
    echo "cold data" > restore-me.txt
    aws s3api put-object --bucket "$LOGS" --key failtest/restore-me.txt --body restore-me.txt --storage-class GLACIER
    aws s3api get-object --bucket "$LOGS" --key failtest/restore-me.txt /tmp/out.txt     # expect error InvalidObjectState
    aws s3api restore-object --bucket "$LOGS" --key failtest/restore-me.txt \
      --restore-request '{"Days":1,"GlacierJobParameters":{"Tier":"Expedited"}}'
    aws s3api head-object --bucket "$LOGS" --key failtest/restore-me.txt --query Restore
    # repeat every minute; expect: ongoing-request="false" within about 1 to 5 minutes, then get-object succeeds
    ```
    If Expedited is refused for capacity, repeat with `Standard` and record the longer wait. A few bytes costs nothing noticeable.

#### Verify

The four recorded command and output pairs exist in `docs/failure-tests.md`. DoD item 9 checks for them.

#### Cost trap and teardown

The Glacier test object has a 90-day minimum and a 40 KB metadata overhead: fractions of a cent. Delete the throwaway Requester Pays bucket the same day: `aws s3 rb "s3://$RP" --force`.

---

### Milestone 10: Tear down and publish the savings

#### Why this matters

An abandoned `Project=saa-d4-p1` bucket or snapshot is exactly what this project teaches you to find. Finish the way a real review does: prove nothing is left, then publish the before and after table the founders asked for.

#### How it works

```
destroy (reverse order of creation) -> tag filter returns nothing -> README table:
  data class | before US$/month | after US$/month | saving | measured small-scale evidence
  uploads    | 6 TB Standard 153.60 | Intelligent-Tiering (model) | ... | head-object, CloudWatch bytes
  logs       | 60 M small objects in Standard | batched + lifecycle | ... | batching table, simulator
  EBS        | 12 gp2 + 200 snapshots | gp3 + DLM keep 7 + archive | ... | scanner, DLM policy
  DB dumps   | 500 GB weekly in Standard, forever | lifecycle to Glacier Flexible, expire 365 (assumption) | ... | rule JSON
  TOTAL      | ... | ... | percent saved (founders asked for at least 40) | price date 30 Nov 2026
```

Standard-class baseline for 6 TB is US$153.60 a month (6,144 GB x 0.025, derived from the guide price).

#### What changes

| File | What changes |
|---|---|
| `README.md` | Before and after table, evidence links, decisions, price date, the open gaps (D6, assumptions 5 and 6) |
| `scripts/teardown.sh` (or `cdk destroy`) | Ordered teardown |

#### Implementation checklist

- [ ] **10.1 Destroy everything tagged `Project=saa-d4-p1`.** Console and CLI for each group:
  - **Reporter:** **Console:** EventBridge Scheduler → delete schedule; Lambda → delete function; SNS → delete topic; IAM → delete the three roles. **CLI:**
    ```bash
    aws scheduler delete-schedule --name saa-d4-p1-daily-report
    aws lambda delete-function --function-name saa-d4-p1-storage-report
    aws sns delete-topic --topic-arn "$TOPIC_ARN"
    for R in saa-d4-p1-report-role saa-d4-p1-scheduler-role saa-d4-p1-backup-role; do
      for P in $(aws iam list-role-policies --role-name $R --query 'PolicyNames[]' --output text); do aws iam delete-role-policy --role-name $R --policy-name $P; done
      for A in $(aws iam list-attached-role-policies --role-name $R --query 'AttachedPolicies[].PolicyArn' --output text); do aws iam detach-role-policy --role-name $R --policy-arn $A; done
      aws iam delete-role --role-name $R
    done
    ```
  - **AWS Backup:** **Console:** AWS Backup → Backup vaults → saa-d4-p1-vault → select recovery points → Delete; then Backup plans → delete the plan (it deletes the selection); then delete the vault. **CLI:**
    ```bash
    for RP_ARN in $(aws backup list-recovery-points-by-backup-vault --backup-vault-name saa-d4-p1-vault --query 'RecoveryPoints[].RecoveryPointArn' --output text); do
      aws backup delete-recovery-point --backup-vault-name saa-d4-p1-vault --recovery-point-arn "$RP_ARN"; done
    SEL=$(aws backup list-backup-selections --backup-plan-id "$PLAN_ID" --query 'BackupSelectionsList[0].SelectionId' --output text)
    aws backup delete-backup-selection --backup-plan-id "$PLAN_ID" --selection-id "$SEL"
    aws backup delete-backup-plan --backup-plan-id "$PLAN_ID"
    aws backup delete-backup-vault --backup-vault-name saa-d4-p1-vault
    ```
  - **DLM, snapshots, volumes:** **Console:** EC2 → Lifecycle Manager → delete policy; EC2 → Snapshots → select owned snapshots tagged `Project=saa-d4-p1` (including the archived one) → Delete; EC2 → Volumes → Delete. **CLI:**
    ```bash
    aws dlm delete-lifecycle-policy --policy-id <POLICY_ID>
    for S in $(aws ec2 describe-snapshots --owner-ids self --filters Name=tag:Project,Values=saa-d4-p1 --query 'Snapshots[].SnapshotId' --output text); do aws ec2 delete-snapshot --snapshot-id $S; done
    for V in $(aws ec2 describe-volumes --filters Name=tag:Project,Values=saa-d4-p1 --query 'Volumes[].VolumeId' --output text); do aws ec2 delete-volume --volume-id $V; done
    ```
    Backup-created snapshots (description starts `AWS Backup`) disappear with their recovery points. Re-run the snapshot listing to confirm.
  - **Buckets:** **Console:** S3 → select bucket → **Empty** → **Delete**. **CLI:** `for B in $UPLOADS $LOGS $REPORTS; do aws s3 rb "s3://$B" --force; done`. (No versioning was enabled, so no version-aware step is needed. If you enabled it, empty with a version-aware command.)
  - **CDK stack:** `cd infra && cdk destroy --all`.
- [ ] **10.2 Confirm nothing is left.**
- [ ] **10.3 Write the README before and after table** from the model (`uv run python -m storage_platform.model --scenario photoshelf`) with the measured small-scale evidence beside each row.

#### Verify

```bash
aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=saa-d4-p1 --region ap-southeast-2
# expect: {"ResourceTagMappingList": []}
aws ec2 describe-snapshots --owner-ids self --filters Name=tag:Project,Values=saa-d4-p1 --query 'Snapshots[].SnapshotId'
# expect: []
aws budgets describe-budgets --region us-east-1 --account-id "$ACCOUNT_ID" --query 'Budgets[].BudgetName'
# expect: still lists saa-d4-monthly (kept on purpose)
```

#### Cost trap and teardown

The archived snapshot early-delete charge is real money (cents). Do the deletion anyway: leaving it costs more over 90 days.

---

## 6. Definition of done (checkable commands, from the workshop)

| # | Check | Command and expected result |
|---|---|---|
| 1 | Tags active and budget set | `aws ce list-cost-allocation-tags --region us-east-1 --status Active --tag-keys Project` returns the key. `aws budgets describe-budgets --region us-east-1 --account-id "$ACCOUNT_ID"` lists the monthly budget, and `describe-notifications-for-budget` shows ACTUAL and FORECASTED |
| 2 | Batching evidence | README table shows 20,000 against 20 requests and a Sydney PUT cost differing by about three orders of magnitude at 60 million objects (US$330.00 against US$0.33) |
| 3 | Tier chooser | `uv run pytest` passes: always hot returns Standard or Intelligent-Tiering, never read returns a cold class, once a quarter returns Glacier Instant Retrieval (only if D7 is yes; otherwise `uv run python -m storage_platform.tiers --demo` prints the same three results) |
| 4 | Lifecycle | `aws s3api get-bucket-lifecycle-configuration --bucket "$LOGS"` shows the size filter, both transitions, the expiry and the abort rule, and the simulator agrees at ages 0, 30, 100, 400 |
| 5 | EBS and DLM | `aws ec2 describe-volumes --filters Name=tag:Project,Values=saa-d4-p1` shows no gp2, the scanner reports the stray volume, and `aws dlm get-lifecycle-policies` shows the policy with retention count 7 |
| 6 | Backup | `aws backup get-backup-plan` shows monthly `MoveToColdStorageAfterDays` 30 and `DeleteAfterDays` at least 120, and `aws backup list-recovery-points-by-backup-vault` shows a completed recovery point |
| 7 | Decisions | README answers transfer time, DataSync cost, migration service and storage growth with computed numbers and the price date |
| 8 | Reporter | `uv run storage-report` prints a per-bucket predicted and measured line, writes JSON to S3 and publishes an SNS message when the gap exceeds 25 percent. A second run the next day shows bytes in the intended classes |
| 9 | Failure tests | The four failure tests each have a recorded command and observed result |
| 10 | Teardown | `aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=saa-d4-p1` returns nothing |

---

## 7. Cost and teardown

### Expected spend (guide): under US$1 for the whole project

| Item | Amount |
|---|---|
| 20,000 individual log PUTs | about US$0.11 |
| S3 storage, a few hundred MB for a few days | cents |
| Lambda, Scheduler, SNS | free at this volume |
| EBS, a handful of 1 GiB volumes for days | cents |
| One small AWS Backup recovery point | cents |
| Archive early-delete on a 1 GiB snapshot | about US$0.04 (derived) |
| Cost Explorer API calls | US$0.01 each, the reporter makes a few per run |
| Budgets and anomaly detection | free |

### Cost traps

| Trap | Why it bills | Guard |
|---|---|---|
| Rerunning the 20,000 individual uploads | US$0.11 each time | Run once |
| Lifecycle transitions are slow | Rules run about daily, so real effect shows next day | Use the simulator |
| Minimum durations still bill | Standard-IA 30 days, archive snapshot 90 days, Glacier 90 days | Delete only at teardown, accept cents |
| Versioning left on | Version leak, and `rb --force` handles only current objects if versioning is on | Do not enable it |
| Backup recovery point forgotten | Bills until it expires | Delete at teardown |
| DLM policy deleted but snapshots not | Policy deletion does not delete snapshots | Delete by tag |
| CDK retains buckets | Default removal policy is RETAIN | `RemovalPolicy.DESTROY` and `auto_delete_objects` |
| Cost data lag | One to two days | Rely on teardown, not alerts |

### Full teardown

See Milestone 10 step 10.1 (console and CLI). Final check: the `get-resources` command in Section 6 item 10.

### After every session

- [ ] `aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=saa-d4-p1` lists only what you meant to keep for tomorrow.
- [ ] `aws ec2 describe-volumes --filters Name=tag:Project,Values=saa-d4-p1 --query 'Volumes[].VolumeId'` is empty, or you know why.
- [ ] No unexpected recovery points: `aws backup list-recovery-points-by-backup-vault --backup-vault-name saa-d4-p1-vault`.
- [ ] Budget email test not needed, but confirm `saa-d4-monthly` still exists.

---

## 8. Exam tie-in

### When to choose each service over its nearest alternative

| Service used | Choose it over | When |
|---|---|---|
| S3 Intelligent-Tiering | Lifecycle to Standard-IA | Per-object access is unknown, no retrieval fees wanted, objects well above 128 KB |
| S3 Lifecycle rules | A Lambda that copies objects, or Intelligent-Tiering | The age pattern is known, so one transition request per object is the cheapest mechanism |
| S3 Standard-IA | One Zone-IA | Data must survive an AZ loss and cannot be recreated |
| Glacier Instant Retrieval | Glacier Flexible Retrieval | Read about once a quarter and still needs millisecond access |
| Glacier Flexible Retrieval | Deep Archive | Hours of wait are fine and reads happen about yearly. Deep Archive when 12 to 48 hours is fine and reads are rarer |
| Batching (Firehose or a buffer) | Individual PUTs | Many small records. Fewer requests, fewer transitions, no 128 KB penalty |
| EBS gp3 | gp2, io2, st1, sc1 | gp3 for almost every general volume (20 percent cheaper, 3,000 IOPS baseline). st1 and sc1 for large sequential data. io2 only above gp3's limits |
| Data Lifecycle Manager | AWS Backup | One service (EBS) and least overhead |
| AWS Backup | DLM or per-service schedules | Many resource types, central policy, cold tier, cross-account or cross-Region copies |
| EBS Snapshot Archive | Keeping snapshots in Standard | Rarely restored, kept 90 days or longer (75 percent cheaper, restore up to 72 hours) |
| DataSync | `aws s3 sync` | Scheduled, verified, bandwidth-limited bulk copies |
| Transfer Family | Presigned URLs | A partner must keep an SFTP, FTPS or FTP client |
| Storage Gateway | DataSync | An on-premises app needs a live NFS, SMB, iSCSI or tape interface |
| Budgets | Cost Explorer | You want an alert or action at a threshold |
| Cost Explorer | CUR | A quick chart or forecast. CUR when you need line-item SQL |
| Anomaly Detection | A fixed budget | "Something strange started costing money" |
| Requester Pays | CloudFront | Consumers, not you, should pay download and request cost, and they have AWS identities |

### Exam-style scenarios this project makes concrete

1. A media company holds 400 TB of photos with unpredictable viewing and wants lower cost with no retrieval fees and the least operations. **Intelligent-Tiering.** You priced it in M3 and saw why Standard-IA fails for a viral photo.
2. An app writes 20 million 8 KB records a day as separate objects and a lifecycle rule to Standard-IA made the bill rise. **Batch into larger compressed objects**. M2 gave the 1,000-times request ratio, and M4 showed the 128 KB rule.
3. A company keeps daily snapshots of 200 volumes for seven years, never restored. **Archive tier or AWS Backup cold storage, and fewer retained copies.** M5 and M6 showed the 90-day minimum and the "delete at least 90 days after transition" rule.
4. A research institute wants downloaders to pay transfer. **Requester Pays**, with authenticated callers only. M9 test 3 returned 403 for anonymous.
5. "Reduce EBS cost with no performance change." **gp2 to gp3 in place.** M5 did it online.

---

## 9. Risks and unverified items

| # | Item | Status |
|---|---|---|
| R1 | **S3 Standard-IA after the July 2026 change.** AWS announced in July 2026 that objects can transition to Standard-IA and One Zone-IA immediately, with no 30-day wait. The storage-class documentation still says deleting or transitioning before 30 days incurs a pro-rated charge, so the 30-day minimum storage duration still bills. An older Knowledge Center page still says you cannot transition before 30 days, so treat it as stale | Announcement and storage-class page verified. Console wording for `Days: 0` and CLI acceptance **not verified**: fall back to `Days: 1` |
| R2 | **Guide wording conflict.** M10 says "destroy everything", the cost note says to keep the Budget and tag activations because Projects 2 and 3 reuse them | Resolved here: destroy every `Project=saa-d4-p1` resource, keep the budget, the anomaly monitor and the tag activations (none carry the project tag) |
| R3 | Glacier Deep Archive Sydney per-GB rate is omitted in the guide | Not used in the model. Do not invent it |
| R4 | Glacier Flexible transition request price and Expedited retrieval price are not in the guide | Read from the Price List API at run time, or call them negligible for kilobytes (the guide does) |
| R5 | S3 PUT `usagetype` string `APS2-Requests-Tier1` | From memory of the Price List schema. Print the matched product on first run to verify |
| R6 | Tag keys appear for activation only after tagged resources exist, which the workshop's M1 does not sequence | Handled by creating buckets first and activating on day 2 |
| R7 | AWS Backup EBS cold storage needs `OptInToArchiveForSupportedResources`, monthly or less frequent rules, and total retention above 90 days | Verified from the AWS Backup announcement. The exact CLI field name should be checked with `aws backup create-backup-plan help` |
| R8 | Scenario sizes for volumes, snapshots and the dump retention are not in the guide | Assumptions 5 and 6, listed in the README |
| R9 | Small-scale predicted against measured gap will probably exceed 25 percent | Documented as expected, not a bug |
| R10 | Account plan (Free or Paid) may limit services | Check `aws freetier get-account-plan-state` first |
| R11 | Lambda Python runtime version available in your Region | Use the newest listed runtime if 3.13 is not offered |
