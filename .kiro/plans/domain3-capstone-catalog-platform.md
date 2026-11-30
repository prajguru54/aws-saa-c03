# Domain 3, Capstone: A product catalog and analytics platform (one online store that combines the three projects into a single product)

**Status:** Draft, awaiting user approval. Nothing in this plan has been built or created in AWS.

## The goal in plain English

**What you are building:** Imagine the outdoor-gear store from the three projects as one product. Sellers upload product photos and small copies are made automatically. Buyers worldwide open fast product pages showing them. Every click is recorded and each night's orders are added, so the team can see which pages drive sales.

**Why it is worth building:** Joining the three projects raises problems none has alone. Thumbnails must be public while originals stay private. Recording clicks must not slow the page. Customer emails must stay hidden from analysts.

**What you will have at the end:**
- Upload a photo and watch its thumbnail appear on a product page, while the original stays unreachable.
- Load pages quickly from far away, and open a dashboard of which pages lead to orders, emails hidden.
- Four short written decisions on those joins, each backed by a measurement.
- A table of which warning signal sits on which dashboard.

**What you will learn for the exam:** Long scenario questions mix storage, scaling, databases, networks and analytics. You will practise choosing the best trade-off.

**Important note on provenance.** The guide describes the capstone only as an idea (a paragraph, a diagram, and four open design questions). It defines **no milestones and no definition of done**. The milestones, checks, and commands below are **derived by this plan** from the three workshops and the guide's four questions. Where I invented structure, the text says "derived". Please review those parts first.

| Item | Value |
|---|---|
| Exam domain | Domain 3, High-Performing Architectures, integration of tasks 3.1 to 3.5 |
| Skills practiced | The combined set from Projects 1 to 3: 3.1.1 to 3.1.2 (S3 design, scale), 3.2.1 to 3.2.4 (decoupling, scaling metrics, compute choice and size), 3.3.1 to 3.3.5 (reader, proxy, cache, engine and type decisions), 3.4.1 to 3.4.4 (topology, placement, load balancing), 3.5.1 to 3.5.7 (lake, streaming, transfer, visualization, formats). New in the capstone: designing the seams between them (the four guide questions) |
| Project folder | `catalog-platform/` (new top-level folder, independent: own `pyproject.toml`, `uv.lock`, `.python-version`, `.venv`, `infra/`) |
| Resource tag | `Project=saa-d3-cap` on every resource that supports tags |
| Region | `ap-southeast-2` (Sydney) for everything. CloudFront is global. **If you add a custom domain**, the ACM certificate and any WAF web ACL with `CLOUDFRONT` scope must be created in **`us-east-1`**. This plan does not add a custom domain. Amazon Quick sign-up asks for a Region (choose Sydney if offered). The second-location latency probe (CloudShell in `eu-west-1`) creates no persistent resource. |
| Source of truth | `docs/domain/saa-c03-domain3-study-guide.html`, `project-map` chapter, section "Optional capstone: a product catalog and analytics platform" (idea, Mermaid diagram, four questions, independence rule) |
| Prerequisites | Plans `domain3-project1-image-pipeline.md`, `domain3-project2-catalog-api.md`, `domain3-project3-analytics-lake.md`. Build and measure each project first, because this plan **copies** their modules and re-uses their measured numbers (seconds per image, per-task request capacity, buffer choice). Read the same guide chapters those plans list. |
| Code copied, never imported | Project 1: `resize.py`, `worker.py`, `Dockerfile`, scaling policy JSON. Project 2: `config.py`, `db.py`, `cache.py`, `main.py`, `seed.py`, network and CloudFront scripts. Project 3: producer batching and retry logic, Firehose and Glue table definitions, `orders_job.py`, Lake Formation setup, Athena helpers. The guide's rule: copy the few modules you need into the new folder and keep them as local code. **Do not import across project folders.** If you copy the same module a third time, that is the moment to consider a shared package, and not before. |

---

## 1. Goal and scope

### Goal

The plain-English version is in the section at the top. The paragraph below states the measurable targets the milestones check.

One product with three flows. Sellers upload photos (P1 pipeline). Buyers load product pages through CloudFront (P2 stack), which also serves the thumbnails. Every page view and API request emits an event that lands in the lake (P3 stream and Parquet), and nightly orders from Aurora are exported and curated, so a dashboard shows which pages drive orders, with customer email hidden from analysts. The work is mostly in the seams: public thumbnails beside private originals, events on the hot path, PII tagging, and scaling and alarms across three signals.

### Technical inventory (reference, skip on first read)

The list below is the reference inventory. The milestones explain each piece.

- All flows in the guide's diagram: seller upload, S3 event, SQS with DLQ, Fargate workers scaling on backlog, S3 thumbnails, CloudFront, ALB, FastAPI tasks scaling on requests per target, ElastiCache, RDS Proxy, Aurora writer and reader, Kinesis stream, Firehose to Parquet, S3 lake, Aurora nightly export, Glue ETL, Lake Formation and Athena, Quick dashboard (or chart-script fallback).
- Written **decision records** for the four guide questions (section 2, decisions D-A to D-D).
- A consolidated **scaling-signals and alarms** table, three CloudWatch dashboards, and email alarms.
- Integrated failure tests and a **latency budget** measurement for events on the hot path.
- One budget, short build sessions, full teardown.

### Out of scope

| Not built | Why |
|---|---|
| Second Region, tested failover | Leads into Domain 2. |
| Fargate Spot, Savings Plans, storage-class lifecycle tuning | Leads into Domain 4. |
| Custom domain, WAF, private tasks with CloudFront VPC origin | Domain 1 stretch. |
| Real-time Lambda consumer and DynamoDB counts | Optional carry-over from P3, not needed for the dashboard. |
| EMR, Redshift, OpenSearch, Transfer Family, NAT gateway, Global Accelerator | Hourly or per-capacity billing, not part of the guide's build path. |
| AWS App Runner, AWS Data Pipeline, services closed to new customers | Not used. |
| A `POST /orders` checkout flow | Not in the guide. Orders are generated into Aurora by a script (decision D-E). |

### Assumptions

- Projects 1 to 3 are built once, measured, and torn down. Their READMEs hold your measured numbers.
- The learning account is the same as before. Everything is rebuilt in a **new** set of resources named `saa-d3-cap-*`.
- The capstone runs **every hourly resource from P1 to P3 at once**, so sessions are short and the whole stack is destroyed at the end of each session or at least `data` and `service` stacks are.

---

## 2. Open decisions for the user

The first four are the guide's own design questions. D-A to D-D are decision records you write in the README (with my defaults and measurements to back them).

| # | Decision | Options (one-line trade-off) | Default |
|---|---|---|---|
| D-A | **Thumbnails public, originals private** (guide Q1) | **Two buckets**, CloudFront reads thumbnails through **OAC**, originals bucket has an explicit **deny for the `cloudfront.amazonaws.com` principal** (blast radius is clear, lifecycle can differ). **One bucket with prefix policies**: fewer resources, a policy mistake exposes originals. **Public thumbnails bucket (no OAC)**: simplest, wrong security posture. | **Two buckets + OAC + explicit deny on originals** |
| D-B | **Events on the hot path** (guide Q2) | **A. Synchronous `PutRecord` per request**: simplest, adds Kinesis latency to every request and couples API availability to Kinesis. **B. In-process buffer with a background `PutRecords` batcher, flushed on SIGTERM**: lowest request latency, can lose buffered events when a task dies. **C. Log to stdout, ship with a log forwarder** (CloudWatch Logs subscription to Firehose): decoupled, extra delay and an envelope to unwrap. | **B** for the build. A and B are both measured (p95 with and without). C is described and measured only if time permits |
| D-C | **PII in events and Lake Formation** (guide Q3) | Which identifiers go in the event, and which columns are tagged `pii`. See the data classification table in milestone C6. | Events carry an opaque `user_id` and **no IP address and no email**. `customer_email` (orders, customers) is the only `pii` column |
| D-D | **Scaling signals, dashboards, alarms** (guide Q4) | Which of queue backlog, request count per target, and stream metrics belongs where, and which alarms page a person. See the table in milestone C7. | Table in C7, **email via SNS** (no pager service) |
| D-E | **Where orders come from** (derived, the guide's diagram shows "Aurora nightly export" but P2's schema has only `products`) | **A script inserts synthetic orders into Aurora** (default). **A `POST /orders` API**: more code, not asked for. **Keep the P3 CSV generator and skip Aurora export**: loses the export seam. | **Script inserts orders into an `orders` table** |
| D-F | **Aurora nightly export mechanism** (derived) | **`aws_s3.query_export_to_s3`** run on the writer through the proxy, CSV into the lake `raw/orders/` (the isolated data subnets already have the S3 gateway endpoint). **Glue JDBC job** reading Aurora: needs a Glue connection into the VPC and extra egress. **Aurora snapshot export to S3**: whole snapshot, asynchronous. **DMS**: for continuous CDC, more moving parts. | **`aws_s3.query_export_to_s3`** |
| D-G | **Nightly orchestration** (derived) | **A Boto3 script `nightly.py`** that runs the export, the Glue job, and the crawler in order. **Step Functions**: right for multi-step batch with retries. **EventBridge Scheduler** to run it nightly. | **Script**, run by hand. Step Functions and Scheduler are listed as the production upgrade |
| D-H | **Where clicks come from** (derived) | CloudFront serves cached product pages without touching the API, so API-emitted events undercount page views. **A. A tiny uncached `POST /events` beacon** the page calls on view (default). **B. CloudFront real-time logs to a Kinesis stream** (sampling rate and fields configurable, delivered in seconds). **C. Standard logs to S3**: delayed, minutes. | **A**, plus API request events. B is noted as the production-grade option |
| D-I | Deployment target for compute | **Fargate for both services** (P1 workers, P2 API). Lambda variants and EC2 ASG as in P1/P2 plans. | **Fargate** |
| D-J | Infrastructure as code | **CDK Python**, stacks `network`, `storage`, `data`, `service`, `edge`, `lake` (LF in its own). Terraform / CloudFormation / SAM / console+CLI are the alternatives. | **CDK Python.** Milestones C1 to C8 first by console/CLI for new seams only, copied scripts for the rest, then C9 codifies |
| D-K | Interface | **FastAPI on the ALB**, plain Python scripts for upload and load. | **As P2 and P1** |
| D-L | Visualization | **Quick** (per-user billing) or **chart script** (free). | **Same choice as P3** |
| D-M | Unit tests | Add `pytest` tests (event batcher flush and failure behavior, thumbnail URL builder, cache key logic). | **Not assumed. Do you want unit tests?** |
| D-N | Budget | One AWS Budget `saa-d3-cap-budget` before any billable milestone. | **Create it** |

---

## 3. Architecture

```mermaid
flowchart LR
  SELLER["Seller"] -->|"Multipart upload"| UP["S3 originals bucket (private)"]
  UP --> Q["SQS + DLQ"]
  Q --> WK["Fargate workers: scale on backlog"]
  WK --> TH["S3 thumbnails bucket (OAC only)"]
  BUYER["Buyer"] --> CF["CloudFront"]
  TH --> CF
  CF --> ALB["ALB"]
  ALB --> API["FastAPI tasks: scale on requests per target"]
  API --> EC["ElastiCache"]
  API --> PX["RDS Proxy"]
  PX --> AU[("Aurora: writer and reader")]
  API -->|"Click and request events"| KDS["Kinesis stream"]
  KDS --> FH["Firehose: Parquet"]
  FH --> LAKE[("S3 lake: curated")]
  AU -->|"Nightly export"| GLUE["Glue ETL"]
  GLUE --> LAKE
  LAKE --> LFA["Lake Formation + Athena"]
  LFA --> DASH["Quick dashboard"]
```

**Narration (data paths).**
1. *Upload path.* A seller uploads an original (`uploads/<product_id>/<file>`) to the **private** originals bucket. S3 sends an event to the SQS queue. Workers scale on backlog per task, write `thumbs/<product_id>/<width>.jpg` to the **thumbnails** bucket, and delete the message. Failed messages go to the DLQ.
2. *Read path.* A buyer's browser asks CloudFront for `/products/42` (cached 60 s, origin the ALB) and `/thumbs/42/800.jpg` (cached longer, origin the thumbnails bucket through OAC). A product response contains `thumbnail_url` pointing at the same CloudFront domain, so one distribution serves both.
3. *Event path.* The API emits a request event per call, and the page sends a beacon (`POST /events`, not cached) for each view. Events enter the Kinesis stream. Firehose converts them to partitioned Parquet in the lake `curated/events/` (the capstone's name for the P3 `clicks` table).
4. *Batch path.* At night `nightly.py` exports `orders` from Aurora (through `aws_s3.query_export_to_s3`) into `raw/orders/`, runs the Glue job (clean, cast, partition, bookmarks), and refreshes the catalog.
5. *Analysis path.* Athena queries `events` and `orders` through Lake Formation. Marketing sees everything except `customer_email`. A dashboard shows which pages lead to orders.

**Narration (control paths).** Three independent scaling loops: queue backlog per task (workers), requests per target (API), and the stream's capacity mode (on-demand, so no scaling policy, only alarms). Lake Formation and IAM decide who can read. CloudWatch alarms notify by email.

### Capstone resource names (derived)

| Thing | Name |
|---|---|
| Buckets | `saa-d3-cap-originals-<ACCOUNT_ID>`, `saa-d3-cap-thumbs-<ACCOUNT_ID>`, `saa-d3-cap-lake-<ACCOUNT_ID>` |
| VPC | `saa-d3-cap-vpc` `10.40.0.0/16` (a new range, so it can coexist with P2's `10.20.0.0/16` if you forget to tear that down) |
| Queue / DLQ | `saa-d3-cap-image-jobs`, `saa-d3-cap-image-jobs-dlq` |
| ECR repos | `saa-d3-cap/image-worker`, `saa-d3-cap/catalog-api` |
| ECS cluster / services | `saa-d3-cap-cluster`, `image-worker`, `catalog-api` |
| Aurora / proxy / cache | `saa-d3-cap-aurora`, `saa-d3-cap-proxy`, `saa-d3-cap-cache` |
| Stream / Firehose | `saa-d3-cap-events`, `saa-d3-cap-events-to-parquet` |
| Glue DB | `saa_d3_cap` (tables `events`, `orders`, `customers`) |
| Athena workgroup | `saa-d3-cap-wg` |
| CloudFront OAC | `saa-d3-cap-thumbs-oac` |
| SNS topic | `saa-d3-cap-alerts` |

To reuse a copied script from a project plan, run `sed 's/saa-d3-p2/saa-d3-cap/g; s/10\.20\./10.40./g'` (and the equivalent for P1 and P3 names) over the copy, then read it before running.

---

## Milestone C0: Create the folder, copy modules, set guards (no billable resources)

#### Why this matters, a concrete scenario
You `import` a Project 2 helper from the new folder with a relative path. A week later you edit the helper for the capstone and Project 2's tests break, and you cannot tell which version produced your measurements. Copying keeps each project reproducible.

#### How it works
```
catalog-platform/
  pyproject.toml uv.lock .python-version .venv/
  src/catalog_platform/
     images/    resize.py worker.py                  (copied from image-pipeline)
     api/       config.py db.py cache.py main.py     (copied from catalog-api)
     events/    batcher.py                           (new: D-B strategies A and B)
     lake/      orders_job.py queries.py             (copied from analytics-lake)
  scripts/      upload.py loadgen.py nightly.py gen_orders_db.py emit_bench.py report.py cost_report.py
  infra/        app.py stacks/*.py
  README.md     decision records D-A..D-D, measurements, cost table
```
Each copy gets a header comment: source project, source file, date copied.

#### What changes
| File | What changes |
|---|---|
| `catalog-platform/` | Created at approval (`uv init`, `uv add boto3 fastapi uvicorn "psycopg[binary,pool]" redis pillow pyarrow httpx`, dev dependency `pytest` only if D-M = yes). |
| `README.md`, `.gitignore` | Created. README starts with the four decision-record headings. |
| `scripts/env.sh` | Variables (ARNs and IDs only, no secrets). |

#### Implementation checklist
1. Environment (`cd ~/Learning/aws/aws-saa-c03/catalog-platform && source .venv/bin/activate`):
   ```bash
   export AWS_REGION=ap-southeast-2 AWS_DEFAULT_REGION=ap-southeast-2
   export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
   export P=saa-d3-cap
   export ORIG=${P}-originals-${ACCOUNT_ID} THUMBS=${P}-thumbs-${ACCOUNT_ID} LAKE=${P}-lake-${ACCOUNT_ID}
   ```
2. **Budget** (D-N). **Console path:** **Services → Billing and Cost Management → Budgets → Create budget → Monthly cost budget** `saa-d3-cap-budget`. **CLI path:**
   ```bash
   cat > /tmp/budget.json <<'EOF'
   {"BudgetName":"saa-d3-cap-budget","BudgetType":"COST","TimeUnit":"MONTHLY","BudgetLimit":{"Amount":"50","Unit":"USD"}}
   EOF
   cat > /tmp/notif.json <<'EOF'
   [{"Notification":{"NotificationType":"ACTUAL","ComparisonOperator":"GREATER_THAN","Threshold":60,"ThresholdType":"PERCENTAGE"},
     "Subscribers":[{"SubscriptionType":"EMAIL","Address":"YOUR_EMAIL"}]}]
   EOF
   aws budgets create-budget --account-id $ACCOUNT_ID --budget file:///tmp/budget.json --notifications-with-subscribers file:///tmp/notif.json
   ```
   (Amount, threshold, and email are yours to set. A lower threshold is deliberate: this stack runs the most expensive resources of all three projects together.)
3. **Cost allocation tag.** **Console path:** **Billing and Cost Management → Cost allocation tags → select `Project` → Activate.** **CLI path:** `aws ce update-cost-allocation-tags-status --cost-allocation-tags-status TagKey=Project,Status=Active` (the tag key must already exist in the account from earlier projects, which it does if P1 to P3 ran). Tag values for the capstone are `saa-d3-cap`.
4. **Quotas.** **Console path:** **Service Quotas → Amazon ECS (Fargate On-Demand vCPU), Amazon RDS (DB proxies), AWS Glue (concurrent job runs)**. **CLI path:** the three `list-service-quotas` commands from the P1, P2, and P3 plans. Need: at least 5 vCPU for workers (10 tasks at 0.5) plus 4 vCPU for 8 API tasks, so about 9 vCPU if both fleets peak together. Plan test sessions so they do not peak simultaneously, or request a quota increase.
5. Copy the modules (table above). Verify the folder runs: `uv run python -c "import catalog_platform"` or, if D-M = yes, `uv run pytest`.

---

## Milestone C1: Foundation, the network and the buckets

#### Why this matters, a concrete scenario
If thumbnails and originals share a bucket and a "temporary" bucket policy allows `s3:GetObject` to `*` so the web page can show a thumbnail, every original is public too. Deciding the layout before the first object is uploaded avoids a policy that grows by exceptions.

#### How it works
```
VPC 10.40.0.0/16 : public /24 x2 (ALB, API tasks, worker tasks, loadbox), isolated data /24 x2 (Aurora, proxy, cache), S3 gateway endpoint, no NAT   (same as P2 milestone 1)
Buckets:
  originals  : Block Public Access on, SSE-S3, lifecycle abort-MPU 1 day, event notification to SQS on uploads/ ; bucket policy: explicit DENY for the cloudfront.amazonaws.com service principal
  thumbs     : Block Public Access on, SSE-S3, bucket policy: Allow cloudfront.amazonaws.com s3:GetObject on thumbs/* only if AWS:SourceArn equals THIS distribution (OAC)
  lake       : SSE-KMS with a customer managed key + Bucket Key, deny non-TLS, zones raw/ curated/ consumption/ errors/ athena-results/ glue-scripts/ glue-temp/   (same as P3 milestone 1)
```
OAC and Block Public Access work together. The bucket stays non-public, and CloudFront signs requests with SigV4. The distribution ID is needed for the policy, so the thumbs bucket policy is written in C3 after the distribution exists.

#### What changes
| File | What changes |
|---|---|
| `scripts/01_network.sh` | Copy of P2 `scripts/01_network.sh` with names and CIDRs rewritten. |
| `scripts/02_buckets.sh` | The three bucket creations. |
| `README.md` | Decision record D-A (layout) started. |

#### Implementation checklist
1. **Network.** Same as P2 Milestone 1 with names `saa-d3-cap-*` and CIDR `10.40.0.0/16`. **Console path:** identical clicks to P2 M1 (**Services → VPC → Create VPC / Create subnet / Internet gateways / Route tables / Endpoints → Gateway `com.amazonaws.ap-southeast-2.s3`**). **CLI path:** `sed 's/saa-d3-p2/saa-d3-cap/g; s/10\.20\./10.40./g' ../catalog-api/scripts/01_network.sh > scripts/01_network.sh && bash scripts/01_network.sh`. Security groups to create: `alb-sg`, `task-sg` (API), `worker-sg` (no inbound), `proxy-sg`, `aurora-sg`, `cache-sg`, `box-sg`.
2. **Create the two image buckets and the lake bucket.** **Console path:** **Services → S3 → Create bucket** three times with the names in section 3, Region `ap-southeast-2`, **Block all public access** on, default encryption SSE-S3 for originals and thumbs, **SSE-KMS (customer managed key `alias/saa-d3-cap-lake`) with Bucket Key** for the lake, tags `Project=saa-d3-cap`. **CLI path:**
   ```bash
   for B in $ORIG $THUMBS; do
     aws s3api create-bucket --bucket $B --region ap-southeast-2 --create-bucket-configuration LocationConstraint=ap-southeast-2
     aws s3api put-public-access-block --bucket $B --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
     aws s3api put-bucket-encryption --bucket $B --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
     aws s3api put-bucket-tagging --bucket $B --tagging 'TagSet=[{Key=Project,Value=saa-d3-cap}]'
   done
   aws s3api put-bucket-lifecycle-configuration --bucket $ORIG --lifecycle-configuration \
     '{"Rules":[{"ID":"abort-mpu-1d","Status":"Enabled","Filter":{"Prefix":""},"AbortIncompleteMultipartUpload":{"DaysAfterInitiation":1}}]}'
   export KEY_ARN=$(aws kms create-key --description "saa-d3-cap lake" --tags TagKey=Project,TagValue=saa-d3-cap --query KeyMetadata.Arn --output text)
   aws kms create-alias --alias-name alias/saa-d3-cap-lake --target-key-id $KEY_ARN
   aws s3api create-bucket --bucket $LAKE --region ap-southeast-2 --create-bucket-configuration LocationConstraint=ap-southeast-2
   aws s3api put-public-access-block --bucket $LAKE --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
   aws s3api put-bucket-encryption --bucket $LAKE --server-side-encryption-configuration \
     "{\"Rules\":[{\"ApplyServerSideEncryptionByDefault\":{\"SSEAlgorithm\":\"aws:kms\",\"KMSMasterKeyID\":\"${KEY_ARN}\"},\"BucketKeyEnabled\":true}]}"
   aws s3api put-bucket-tagging --bucket $LAKE --tagging 'TagSet=[{Key=Project,Value=saa-d3-cap}]'
   for p in raw curated consumption errors athena-results glue-scripts glue-temp; do aws s3api put-object --bucket $LAKE --key $p/ >/dev/null; done
   ```
   Add the deny-non-TLS bucket policy to the lake (as in P3 milestone 1, with the new bucket name).
3. **Originals bucket policy: explicit deny for CloudFront.**
   ```bash
   cat > /tmp/orig-policy.json <<EOF
   {"Version":"2012-10-17","Statement":[
    {"Sid":"DenyCloudFrontService","Effect":"Deny","Principal":{"Service":"cloudfront.amazonaws.com"},"Action":"s3:*",
     "Resource":["arn:aws:s3:::${ORIG}","arn:aws:s3:::${ORIG}/*"]},
    {"Sid":"DenyInsecureTransport","Effect":"Deny","Principal":"*","Action":"s3:*",
     "Resource":["arn:aws:s3:::${ORIG}","arn:aws:s3:::${ORIG}/*"],"Condition":{"Bool":{"aws:SecureTransport":"false"}}}]}
   EOF
   aws s3api put-bucket-policy --bucket $ORIG --policy file:///tmp/orig-policy.json
   ```
   **Console path:** **S3 → (originals bucket) → Permissions → Bucket policy → Edit** and paste the same document.
4. **Verify:**
   ```bash
   aws ec2 describe-route-tables --filters Name=vpc-id,Values=$VPC_ID --query "RouteTables[].Routes[].[DestinationCidrBlock,GatewayId]"   # data tables: local and S3 prefix-list route only
   for B in $ORIG $THUMBS $LAKE; do aws s3api get-public-access-block --bucket $B --query PublicAccessBlockConfiguration --output text; done   # True x4 for each
   ```

**Cost trap (billable):** the KMS key (monthly). Everything else here is free until used.

---

## Milestone C2: The image path (P1 condensed)

#### Why this matters, a concrete scenario
This is the pipeline you already measured, now with two small changes that the capstone forces. Thumbnails must be addressable by product id so the API can build a URL without listing a bucket, and they must land in a different bucket than the originals so the CDN can reach one and never the other.

#### How it works
```
upload key        : uploads/<product_id>/<filename>        (originals bucket)
thumbnail key     : thumbs/<product_id>/<width>.jpg        (thumbs bucket, deterministic, last upload for a product wins)
worker env        : SOURCE_BUCKET, TARGET_BUCKET (two buckets; the P1 worker used one)
scaling target    : backlog per task, TargetValue = your P1 measured value (acceptable wait / seconds per image)
S3 event on ORIG with prefix uploads/ -> SQS, queue policy for s3.amazonaws.com with aws:SourceArn and aws:SourceAccount
```
Everything else is P1 milestones 2 to 5. The queue's visibility timeout is at least 5x your measured processing time (P1 DoD).

#### What changes
| File | What changes |
|---|---|
| `src/catalog_platform/images/worker.py` | Two bucket env vars, key mapping `uploads/<id>/<file>` to `thumbs/<id>/<w>.jpg`. |
| `scripts/ecs/taskdef-worker.json` | Updated env and role references. |
| IAM task role | `s3:GetObject` on `ORIG/uploads/*`, `s3:PutObject` on `THUMBS/thumbs/*`, SQS receive/delete on this queue only. |

#### Implementation checklist
1. **Queue, DLQ, notification, ECR, cluster, roles, task definition, service, scaling target and policy:** repeat P1 Milestones 2, 4, and 5 with the capstone names. **Console path:** the same clicks as in those milestones (**SQS → Create queue**, **S3 → Properties → Event notifications**, **ECR → Create repository**, **ECS → Create cluster with Container Insights**, **IAM → Create role**, **ECS → Task definitions → Create**, **ECS → Services → Create**, **Service auto scaling**). **CLI path:** copy the P1 command blocks, replacing names with the table in section 3 (`saa-d3-p1` becomes `saa-d3-cap`, queue `image-jobs` becomes `saa-d3-cap-image-jobs`), `$BUCKET` becomes `$ORIG` for the notification and the S3 read statement, and add a second statement writing to `$THUMBS`. The scaling policy JSON keeps the metric-math expression `m1 / m2`, with the queue name and cluster and service names updated.
2. **Verify:**
   ```bash
   aws s3 cp ./samples/tent.jpg s3://$ORIG/uploads/42/tent.jpg
   sleep 20; aws s3 ls s3://$THUMBS/thumbs/42/
   # expected: 200.jpg 800.jpg 1600.jpg
   aws application-autoscaling describe-scaling-policies --service-namespace ecs --query "ScalingPolicies[].TargetTrackingScalingPolicyConfiguration.CustomizedMetricSpecification.Metrics[].Expression"
   # expected: [null, null, "m1 / m2"]
   ```

**Cost trap (billable):** Fargate worker tasks (floor 1), Container Insights, public IPv4 per task.

---

## Milestone C3: Serve thumbnails safely through CloudFront (decision D-A)

#### Why this matters, a concrete scenario
A product page needs the 800-pixel thumbnail. If you make the thumbnails bucket public, anyone can enumerate it, and the next engineer reuses the same pattern for the originals. With OAC, the bucket stays private and only requests that CloudFront signed for this distribution are accepted. A request for an original through the CDN has no origin to go to and the originals bucket also denies the CloudFront principal.

#### How it works
```
Browser --> CloudFront (one distribution, two origins)
   /thumbs/*  -> S3 origin = thumbs bucket, OAC (SigV4), cache policy: managed CachingOptimized (long TTL, thumbnails are immutable per width)
   /products* -> ALB origin (added in C4)
OAC request:  CloudFront signs GET thumbs/42/800.jpg  -> S3 checks bucket policy: Principal cloudfront.amazonaws.com + AWS:SourceArn = this distribution -> allowed
Direct S3 URL (https://THUMBS.s3...amazonaws.com/thumbs/42/800.jpg) -> 403, bucket is private
Originals: not an origin, bucket policy has an explicit Deny for the CloudFront service principal
```
Cache invalidation: if a seller replaces a photo, the deterministic key `thumbs/<id>/<w>.jpg` is overwritten but CloudFront keeps its cached copy until the TTL ends. Options: an invalidation call from the worker for that path (a small cost per path after the free allowance), versioned keys (`thumbs/<id>/<version>/<w>.jpg`, the API returns the current version), or a short TTL. The default here is to let the worker call `create-invalidation` for the one product path, and the README notes the versioned-key alternative.

#### What changes
| File | What changes |
|---|---|
| `scripts/03_cloudfront.py` | Boto3: create OAC, create the distribution with the S3 origin, write the thumbs bucket policy, later add the ALB origin (C4). |
| thumbs bucket policy | Allow `cloudfront.amazonaws.com` `s3:GetObject` on `thumbs/*` with `AWS:SourceArn` condition. |
| worker | Optional invalidation call after the three PUTs. IAM `cloudfront:CreateInvalidation` on the distribution. |

#### Implementation checklist
1. **Create the OAC.** **Console path:** **Services → CloudFront → Security → Origin access → Create control setting → Name** `saa-d3-cap-thumbs-oac` **→ Signing behavior Sign requests (recommended) → Origin type S3 → Create.** **CLI path:**
   ```bash
   export OAC_ID=$(aws cloudfront create-origin-access-control --origin-access-control-config \
     Name=saa-d3-cap-thumbs-oac,SigningProtocol=sigv4,SigningBehavior=always,OriginAccessControlOriginType=s3 --query OriginAccessControl.Id --output text)
   ```
2. **Create the distribution with the thumbnails origin.** **Console path:** **CloudFront → Distributions → Create distribution → Origin domain** `<THUMBS bucket>.s3.ap-southeast-2.amazonaws.com` **→ Origin access Origin access control settings → Origin access control** `saa-d3-cap-thumbs-oac` **→ Default cache behavior → Path pattern** Default (`*`) **→ Viewer protocol policy Redirect HTTP to HTTPS → Allowed HTTP methods GET, HEAD → Cache policy CachingOptimized → Create distribution.** (The default behavior will later become the ALB path, so change this origin to a `/thumbs/*` behavior in C4. For now it serves everything from thumbs.) **CLI path:**
   ```bash
   cat > /tmp/cf-thumbs.json <<EOF
   {"DistributionConfig":{"CallerReference":"saa-d3-cap-$(date +%s)","Comment":"saa-d3-cap","Enabled":true,
     "Origins":{"Quantity":1,"Items":[{"Id":"thumbs","DomainName":"${THUMBS}.s3.ap-southeast-2.amazonaws.com",
       "S3OriginConfig":{"OriginAccessIdentity":""},"OriginAccessControlId":"${OAC_ID}"}]},
     "DefaultCacheBehavior":{"TargetOriginId":"thumbs","ViewerProtocolPolicy":"redirect-to-https",
       "CachePolicyId":"658327ea-f89d-4fab-a63d-7e88639e58f6",
       "AllowedMethods":{"Quantity":2,"Items":["GET","HEAD"],"CachedMethods":{"Quantity":2,"Items":["GET","HEAD"]}}}},
    "Tags":{"Items":[{"Key":"Project","Value":"saa-d3-cap"}]}}
   EOF
   read DIST_ID DOMAIN < <(aws cloudfront create-distribution-with-tags --distribution-config-with-tags file:///tmp/cf-thumbs.json --query "Distribution.[Id,DomainName]" --output text)
   export DIST_ID DOMAIN
   ```
3. **Write the thumbnails bucket policy** (needs the distribution ID). **Console path:** **S3 → (thumbs bucket) → Permissions → Bucket policy → Edit** (CloudFront's console offers a "Copy policy" button on the origin settings). **CLI path:**
   ```bash
   cat > /tmp/thumbs-policy.json <<EOF
   {"Version":"2012-10-17","Statement":[{"Sid":"AllowCloudFrontServicePrincipalReadOnly","Effect":"Allow",
     "Principal":{"Service":"cloudfront.amazonaws.com"},"Action":"s3:GetObject","Resource":"arn:aws:s3:::${THUMBS}/thumbs/*",
     "Condition":{"StringEquals":{"AWS:SourceArn":"arn:aws:cloudfront::${ACCOUNT_ID}:distribution/${DIST_ID}"}}}]}
   EOF
   aws s3api put-bucket-policy --bucket $THUMBS --policy file:///tmp/thumbs-policy.json
   ```
4. **Verify:**
   ```bash
   aws cloudfront wait distribution-deployed --id $DIST_ID
   curl -sI https://$DOMAIN/thumbs/42/800.jpg | head -5                                    # expected: 200, X-Cache: Miss from cloudfront, then Hit on the second call
   curl -s -o /dev/null -w "%{http_code}\n" https://${THUMBS}.s3.ap-southeast-2.amazonaws.com/thumbs/42/800.jpg   # expected: 403
   curl -s -o /dev/null -w "%{http_code}\n" https://$DOMAIN/uploads/42/tent.jpg                                   # expected: 403 or 404, never the original
   aws s3api get-bucket-policy --bucket $ORIG --query Policy --output text | grep -c DenyCloudFrontService         # expected: 1
   ```
5. Write the D-A decision record: layout chosen, why, what you rejected (public thumbs bucket, one-bucket prefix policies).

**Cost trap:** CloudFront has a monthly free allowance. Invalidation paths beyond the free allowance are billed per path.

---

## Milestone C4: The catalog path (P2 condensed)

#### Why this matters, a concrete scenario
This is the largest and most expensive part. A product page must respond in under 100 ms from the same Region and survive a database failover. The capstone adds one new constraint: the product response now includes `thumbnail_url`, and the same CloudFront distribution must serve both the API and the images.

#### How it works
```
CloudFront (one distribution)
   /thumbs/*           -> origin thumbs  (OAC, CachingOptimized)
   /products, /products/* -> origin ALB  (custom origin, X-Origin-Verify header, cache policy 60 s, query string "category")
   default (*)         -> origin ALB, CachingDisabled   (healthz, POST /events, admin)
ALB SG: inbound only from the CloudFront managed prefix list (counts as 55 of the 60 default rules, own SG)
API: cache-aside in ElastiCache Serverless (TTL 45 s + jitter 0..15 s, delete on write), reads via the proxy RO endpoint, writes via the proxy RW endpoint
Product JSON: {..., "thumbnail_url": "https://<DOMAIN>/thumbs/<id>/800.jpg"}   DOMAIN from env, not hardcoded
Scaling: ALBRequestCountPerTarget target tracking, min 2 max 8, target = 70% of YOUR measured per-task capacity
```
Carry over the P2 findings: use `prepare_threshold=None` on psycopg connections to the proxy, least outstanding requests cannot be combined with slow start (choose one), the path pattern `/products` must be listed beside `/products/*`, and delete-on-write is required so staleness stays near the CloudFront TTL. CloudFront signs nothing to the ALB, so keep the secret header check.

#### What changes
| File | What changes |
|---|---|
| `src/catalog_platform/api/main.py` | Adds `thumbnail_url`, `POST /events` (D-H), request-event emission hook (C5). |
| `scripts/04_data.sh`, `05_service.sh` | Copies of the P2 data and service scripts with renamed resources. |
| `scripts/03_cloudfront.py` | Adds the ALB origin and the `/products` and `/products/*` behaviors, makes `*` default to the ALB origin. |
| ALB SG | CloudFront prefix list rule instead of `0.0.0.0/0`. |

#### Implementation checklist
1. **Aurora (writer + reader), seed 120,000 products, RDS Proxy (RW + RO endpoints), ElastiCache Serverless, ECR, cluster, ALB, target group, task definition, service, scaling policy:** repeat P2 Milestones 2 to 6 with capstone names and the `10.40.0.0/16` subnets. **Console path:** the same clicks as P2 M2 to M6 (**Aurora and RDS → Create database**, **Proxies → Create proxy**, **ElastiCache → Create cache**, **EC2 → Load Balancers → Create**, **ECS → Task definitions → Create**, **ECS → Services → Create**, **Service auto scaling**). **CLI path:** `sed 's/saa-d3-p2/saa-d3-cap/g'` over the P2 command blocks you saved in `catalog-api/scripts/`, then run. Keep Aurora minimum at 0.5 ACU. The `products` table gets the same seed script, and add `orders` (decision D-E) in C6.
2. **Add the ALB origin and behaviors to the distribution.** **Console path:** **CloudFront → Distributions → (your distribution) → Origins → Create origin → Origin domain** the ALB DNS name **→ Protocol HTTP only → Add custom header** `X-Origin-Verify` **→ Create**, then **Behaviors → Create behavior** for `/products` and `/products/*` (cache policy `saa-d3-cap-products-60s` as created in P2 M7) and **Behaviors → Create behavior** `/thumbs/*` (origin thumbs, CachingOptimized), then **Edit** the default behavior to origin ALB with CachingDisabled and all 7 methods allowed. **CLI path:** update the existing configuration (Boto3 handles the ETag):
   ```python
   """Add the ALB origin and the product/thumbnail behaviors to the capstone distribution."""
   import boto3, os
   cf = boto3.client("cloudfront")
   dist, alb_dns, secret = os.environ["DIST_ID"], os.environ["ALB_DNS"], os.environ["ORIGIN_VERIFY"]   # secret from SSM at run time
   cache_policy_60s, thumbs_policy, no_cache = os.environ["CP_60S"], "658327ea-f89d-4fab-a63d-7e88639e58f6", "4135ea2d-6df8-44a3-9df3-4b5a84be39ad"
   r = cf.get_distribution_config(Id=dist); cfg, etag = r["DistributionConfig"], r["ETag"]
   cfg["Origins"] = {"Quantity": 2, "Items": [cfg["Origins"]["Items"][0], {
       "Id": "alb", "DomainName": alb_dns,
       "CustomHeaders": {"Quantity": 1, "Items": [{"HeaderName": "X-Origin-Verify", "HeaderValue": secret}]},
       "CustomOriginConfig": {"HTTPPort": 80, "HTTPSPort": 443, "OriginProtocolPolicy": "http-only"}}]}
   methods7 = {"Quantity": 7, "Items": ["GET","HEAD","OPTIONS","PUT","POST","PATCH","DELETE"], "CachedMethods": {"Quantity": 2, "Items": ["GET","HEAD"]}}
   def beh(path, origin, policy, methods):
       b = {"PathPattern": path, "TargetOriginId": origin, "ViewerProtocolPolicy": "redirect-to-https", "CachePolicyId": policy, "AllowedMethods": methods}
       return b
   cfg["CacheBehaviors"] = {"Quantity": 3, "Items": [
       beh("/thumbs/*", "thumbs", thumbs_policy, {"Quantity": 2, "Items": ["GET","HEAD"], "CachedMethods": {"Quantity": 2, "Items": ["GET","HEAD"]}}),
       beh("/products", "alb", cache_policy_60s, methods7), beh("/products/*", "alb", cache_policy_60s, methods7)]}
   cfg["DefaultCacheBehavior"] = {"TargetOriginId": "alb", "ViewerProtocolPolicy": "redirect-to-https", "CachePolicyId": no_cache, "AllowedMethods": methods7}
   cf.update_distribution(Id=dist, DistributionConfig=cfg, IfMatch=etag)
   ```
   Then lock the ALB SG to the prefix list exactly as in P2 M7 step 3 (`describe-managed-prefix-lists` for `com.amazonaws.global.cloudfront.origin-facing`, revoke `0.0.0.0/0`, authorize the prefix list on port 80).
3. **Verify** (same checks as P2 DoD, with capstone values):
   ```bash
   curl -sI https://$DOMAIN/products/42 | grep -i x-cache ; curl -sI https://$DOMAIN/products/42 | grep -i x-cache      # Miss then Hit from cloudfront
   curl -s https://$DOMAIN/products/42 | python3 -c "import sys,json; print(json.load(sys.stdin)['thumbnail_url'])"       # a URL on the same CloudFront domain
   curl -m 10 -sI http://$ALB_DNS/products/42 ; echo "exit=$?"                                                            # times out (28)
   aws application-autoscaling describe-scaling-policies --service-namespace ecs --query "ScalingPolicies[].TargetTrackingScalingPolicyConfiguration.PredefinedMetricSpecification.PredefinedMetricType"   # includes ALBRequestCountPerTarget
   ```

**Cost trap (billable, expensive):** two Aurora Serverless v2 instances, RDS Proxy, ElastiCache Serverless, ALB, Fargate tasks, public IPv4s, and the load box. Destroy `data` and `service` at the end of each session.

---

## Milestone C5: Events on the hot path (decision D-B) and the latency budget

#### Why this matters, a concrete scenario
The analytics team asks for an event on every API call. The first version calls `kinesis.put_record` inside the request handler. A brief Kinesis throttle or a network blip now adds 300 ms to every product page, and when the SDK retries and finally fails, the page fails, even though the buyer did nothing wrong. Measuring each option on the p95 turns this into a design decision with numbers.

#### How it works
```
A. synchronous : handler -> kinesis.put_record (await) -> respond                      adds one Kinesis round trip to every request
B. buffered    : handler -> queue.put_nowait(event) -> respond                          background task drains the queue every 200 ms or 500 events with PutRecords, retries failed entries, drops and counts events when the queue is full, flushes on SIGTERM (ECS stopTimeout 30 s)
C. log forward : handler -> print(json) to stdout -> CloudWatch Logs -> subscription filter -> Firehose   decoupled, extra delay and a CloudWatch Logs envelope to unwrap (not built by default)
Event: {"event_id","event_type":"page_view|api_request","user_id","session_id","page","country","event_time_ms","event_time"}   (no IP, no email: decision D-C)
Rule: event emission failure must never fail a request.
```
Click events (page views) come from the `POST /events` beacon because CloudFront serves cached pages without reaching the API (decision D-H). API request events come from a middleware. Report both separately in the lake (`event_type`).

Latency budget: **the budget is the p95 of `GET /products/{id}` with warm caches at your measured load, with events off.** Option B must keep p95 within a margin you set in advance (for example no more than 10 percent above the baseline), and option A shows what happens when it is not.

#### What changes
| File | What changes |
|---|---|
| `src/catalog_platform/events/batcher.py` | Strategy classes `SyncEmitter`, `BufferedEmitter`, selected by `EVENT_MODE`. |
| `src/catalog_platform/api/main.py` | Middleware (`api_request` events) and `POST /events` beacon. |
| `scripts/emit_bench.py` | Fixed request rate from the load box against the ALB (temporary SG rule), p50/p95/error rate per mode. |
| IAM task role | `kinesis:PutRecord`, `kinesis:PutRecords` on the stream ARN only. |
| `README.md` | D-B decision record with the table. |

#### Implementation checklist
1. **Create the stream, the Firehose, the Glue table, and the Firehose role:** repeat P3 Milestones 2 and 3 with capstone names (`saa-d3-cap-events`, `saa-d3-cap-events-to-parquet`, table `events` with the extra column `event_type`, prefix `curated/events/dt=!{timestamp:yyyy-MM-dd}/`, buffer 64 MiB and the interval you chose in P3 M4). **Console path:** **Kinesis → Create data stream (On-demand)**, **Glue → Add table**, **Firehose → Create Firehose stream (Source Kinesis, record format conversion to Parquet)**, **IAM → Create role (Firehose trust)**. **CLI path:** the P3 command blocks with `sed 's/saa-d3-p3/saa-d3-cap/g; s/clicks/events/g'` and `BUCKET=$LAKE`, adding the `event_type string` column to the table JSON.
2. **Grant the API task role the stream permission:**
   ```bash
   cat > /tmp/emit-policy.json <<EOF
   {"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["kinesis:PutRecord","kinesis:PutRecords"],"Resource":"${KDS_ARN}"}]}
   EOF
   aws iam put-role-policy --role-name saa-d3-cap-task-role --policy-name emit-events --policy-document file:///tmp/emit-policy.json
   ```
   **Console path:** **IAM → Roles → saa-d3-cap-task-role → Add permissions → Create inline policy → JSON**, policy name `emit-events`.
3. **Benchmark the three modes** (A and B required, C optional):
   ```bash
   for MODE in off sync buffered; do
     aws ecs update-service --cluster saa-d3-cap-cluster --service catalog-api --task-definition catalog-api --force-new-deployment  # after setting EVENT_MODE=$MODE in the task definition env
     uv run python scripts/emit_bench.py --rate 100 --duration 180 --mode $MODE
   done
   ```
   Record p50, p95, error rate, and the number of events that reached the lake (count in Athena for the window, compare with requests sent).
4. **Verify:** events appear in Athena within the freshness target you chose in P3 (under 2 minutes), and the README shows p95 for off, sync, and buffered with the chosen mode within your stated margin.
   ```bash
   aws athena start-query-execution --work-group saa-d3-cap-wg --query-execution-context Database=saa_d3_cap \
     --query-string "SELECT event_type, count(*) FROM events WHERE dt = date_format(current_date, '%Y-%m-%d') GROUP BY 1"
   ```
5. Write the D-B decision record.

**Cost trap (billable):** the Kinesis stream (stream-hour plus data) and Firehose (per GB, plus conversion). Delete them at the end of each session.

---

## Milestone C6: The lake, nightly export, and PII governance (decision D-C)

#### Why this matters, a concrete scenario
The marketing team wants "pages that lead to orders". That needs clicks and orders in the same lake, joined on user. Orders contain emails. If the export lands as an uncontrolled CSV and the analyst role has S3 access to the raw zone, the email column is one `aws s3 cp` away, no matter what you do in Lake Formation. The capstone makes you tag columns at the moment the table appears and keep analysts away from `raw/`.

#### How it works
```
Nightly (scripts/nightly.py):
  1. run an ECS task (Fargate, public subnet, proxy RW endpoint) that executes
        SELECT * FROM aws_s3.query_export_to_s3('SELECT ... FROM orders WHERE order_date = current_date - 1',
             aws_commons.create_s3_uri('<LAKE>', 'raw/orders/day=YYYY-MM-DD/orders', 'ap-southeast-2'), options := 'format csv, header true');
     (Aurora exports to S3 using an IAM role attached to the cluster with the s3Export feature; the data subnets reach S3 through the gateway endpoint.)
  2. start the Glue ETL job (P3 orders_job.py, bookmarks on) -> curated/orders/ partitioned by order_date, bad rows to errors/orders/
  3. start the curated crawler (picks up new partitions and columns)
Data classification (decision D-C):
   events.user_id, session_id, page, country, event_type, event_time*  : sensitivity=public   (user_id is an opaque id, not an email)
   orders.customer_id                                                   : sensitivity=public
   orders.customer_email, customers.customer_email                      : sensitivity=pii
   Not collected at all: IP address, full user agent, any email in events.
Lake Formation: hybrid access mode on curated/, LF-tag sensitivity={public,pii}, database tagged public, email columns pii,
   analyst role granted SELECT on sensitivity=public and opted in; engineer role not opted in (IAM and S3 access).
   Analysts have no S3 permission on raw/ or curated/.
```
Note the hybrid-mode rules from P3: grant first, then opt in, and a registered location needs data-location permission for principals that create tables or partitions (the Glue role, the engineer role).

#### What changes
| File | What changes |
|---|---|
| `scripts/gen_orders_db.py` | Inserts synthetic orders (using product ids 1 to 120000 and user ids `u00001..u05000`) into `orders(order_id, customer_id, customer_email, order_date, country, product_id, quantity, total, payment_method)`. |
| `scripts/nightly.py` | Boto3: run the export task, wait, start the Glue job, wait, start the crawler. |
| `src/catalog_platform/lake/orders_job.py` | Copy of P3 job reading `raw/orders/day=*`. |
| `scripts/lf_setup.py` | Copy of P3 `lf_setup.py` with capstone names. |
| `README.md` | D-C decision record, data classification table. |

#### Implementation checklist
1. **Attach the S3 export role to the Aurora cluster.** **Console path:** **Aurora and RDS → Databases → saa-d3-cap-aurora → Connectivity & security → Manage IAM roles → Add IAM roles to this cluster → Role** `saa-d3-cap-aurora-s3export` **→ Feature s3Export → Add role.** **CLI path:**
   ```bash
   aws iam create-role --role-name saa-d3-cap-aurora-s3export --tags Key=Project,Value=saa-d3-cap --assume-role-policy-document \
     '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"rds.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
   cat > /tmp/s3export.json <<EOF
   {"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["s3:PutObject","s3:AbortMultipartUpload"],"Resource":"arn:aws:s3:::${LAKE}/raw/orders/*"},
     {"Effect":"Allow","Action":["s3:ListBucket","s3:GetBucketLocation"],"Resource":"arn:aws:s3:::${LAKE}"},
     {"Effect":"Allow","Action":["kms:GenerateDataKey","kms:Decrypt"],"Resource":"${KEY_ARN}"}]}
   EOF
   aws iam put-role-policy --role-name saa-d3-cap-aurora-s3export --policy-name export-to-lake --policy-document file:///tmp/s3export.json
   aws rds add-role-to-db-cluster --db-cluster-identifier saa-d3-cap-aurora --feature-name s3Export \
     --role-arn arn:aws:iam::${ACCOUNT_ID}:role/saa-d3-cap-aurora-s3export
   ```
   Then connect (from the load box, through the writer) and run `CREATE EXTENSION IF NOT EXISTS aws_s3 CASCADE;`. With a customer managed key on the lake bucket the export role needs the key permissions shown. If the export fails on KMS, add the role to the key policy.
2. **Create the `orders` table and load synthetic orders** (`scripts/gen_orders_db.py`, a few hundred thousand rows is enough, include a few rows with a NULL `order_date` and a second run with a new `coupon_code` column in a later day, as in P3, to exercise the same bad-row and schema paths).
3. **Lake pieces:** repeat P3 Milestones 1 (workgroup `saa-d3-cap-wg`, 10 GB limit), 6 (Glue role, crawlers, job with bookmarks), and 8 (LF registration in hybrid mode, tag, grants, opt-in, test roles) with capstone names. **Console path:** the same as in those milestones (**Athena → Workgroups → Create workgroup**, **Glue → Crawlers/ETL jobs**, **Lake Formation → Data lake locations / LF-Tags / Data permissions / Hybrid access mode**). **CLI path:** the P3 blocks with `sed 's/saa-d3-p3/saa-d3-cap/g; s/saa_d3_p3/saa_d3_cap/g'` and `BUCKET=$LAKE`.
4. **Run the nightly script** and prove the seam:
   ```bash
   uv run python scripts/nightly.py --day $(date -u -d yesterday +%F)
   aws s3 ls s3://$LAKE/raw/orders/ --recursive | head
   aws s3 ls s3://$LAKE/curated/orders/ | head
   ```
5. **Prove the governance** as in P3 DoD: as the analyst role, `SELECT * FROM orders LIMIT 5` has no `customer_email`, an explicit query fails, and a direct `aws s3 cp s3://$LAKE/raw/orders/...` with the analyst credentials is denied. As the engineer role, the column is present.
6. **The business query** (which pages lead to orders), run as the analyst:
   ```sql
   SELECT e.page, count(DISTINCT o.order_id) AS orders
   FROM events e JOIN orders o ON o.customer_id = e.user_id AND CAST(o.order_date AS varchar) = e.dt
   WHERE e.event_type = 'page_view' AND e.dt = '<DAY>' GROUP BY e.page ORDER BY orders DESC LIMIT 10;
   ```
   (The join on day and user is a deliberately simple attribution model, not a real funnel. State that in the README.)

**Cost trap (billable):** Glue DPU-hours, Athena scans, the KMS key, and the export task's Fargate time.

---

## Milestone C7: Dashboards, alarms, and the scaling-signals table (decision D-D), plus cost

#### Why this matters, a concrete scenario
At 02:00 the DLQ fills because one seller uploaded a corrupt batch, nobody knows until the morning, and the thumbnails are missing on 300 products. Separately, the Kinesis iterator age grows for an hour because a consumer is stuck, and the freshness promise is silently broken. Dashboards show state. Alarms decide which events need a person.

#### How it works (derived table, the guide only asks you to decide)

| Signal | Where it lives | Drives scaling? | On which dashboard | Alarm (action) |
|---|---|---|---|---|
| Queue backlog per task (`ApproximateNumberOfMessagesVisible` / `RunningTaskCount`) | SQS + Container Insights | **Yes**, worker fleet (target tracking, `m1 / m2`) | **Pipeline** | none on the ratio itself. Alarm on `ApproximateAgeOfOldestMessage` > 5 minutes (**notify**) |
| DLQ depth (`ApproximateNumberOfMessagesVisible` on the DLQ) | SQS | No | **Pipeline** | > 0 for 5 minutes (**notify, review next morning**, a person needs to inspect) |
| `ALBRequestCountPerTarget` | ALB | **Yes**, API fleet | **API** | none on the metric (it is the scaling signal). Alarm on `HTTPCode_Target_5XX_Count` > 5 in 5 minutes (**page**), and on `TargetResponseTime` p95 above your budget (**notify**) |
| Aurora `CPUUtilization`, `ServerlessDatabaseCapacity` near max ACU, `AuroraReplicaLag`, `DatabaseConnections` | RDS | No (Serverless v2 scales itself) | **API** | ACU at the maximum for 10 minutes (**notify, raise max or investigate**), replica lag above your freshness requirement (**notify**) |
| Cache hit ratio (your app counters) and CloudFront cache hit rate | App logs, CloudFront | No | **API** | none (trend, informational) |
| Kinesis `GetRecords.IteratorAgeMilliseconds` (consumer lag), `WriteProvisionedThroughputExceeded`, `PutRecords.FailedRecords` | Kinesis | **No** (on-demand stream: capacity changes by itself, so there is no scaling policy) | **Events** | `WriteProvisionedThroughputExceeded` > 0 for 5 minutes (**notify**), producer drop counter > 0 (**notify**) |
| Firehose `DeliveryToS3.DataFreshness`, `DeliveryToS3.Success` | Firehose | No | **Events** | freshness above your target (**notify**), success below 1 for 10 minutes (**page**, data is not landing) |
| Glue job failures, crawler failures | Glue | No | **Events** | failed nightly job (**notify**) |

Which alarm **pages a person** is a business call. In this plan only two do: sustained 5xx on the API and Firehose not delivering. Everything else emails. There is no paging service in the build, so "page" means an SNS email with `PAGE` in the subject, and the README says what you would connect (for example an incident tool) in production.

#### What changes
| File | What changes |
|---|---|
| `scripts/07_alarms.sh` | SNS topic, subscription, alarms. |
| `scripts/dashboards/{pipeline,api,events}.json` | CloudWatch dashboard bodies. |
| `scripts/cost_report.py` | Copy from P3, tag `saa-d3-cap`, groups by service. |
| `README.md` | D-D decision record: the table above filled with your thresholds, the per-layer monthly cost table. |

#### Implementation checklist
1. **SNS topic and email subscription.** **Console path:** **Services → SNS → Topics → Create topic → Standard → Name** `saa-d3-cap-alerts` **→ Create**, then **Create subscription → Protocol Email → Endpoint** (your email) **→ Create**, and confirm the email. **CLI path:**
   ```bash
   TOPIC=$(aws sns create-topic --name saa-d3-cap-alerts --tags Key=Project,Value=saa-d3-cap --query TopicArn --output text)
   aws sns subscribe --topic-arn $TOPIC --protocol email --notification-endpoint YOUR_EMAIL
   ```
2. **Alarms** (examples, repeat for each row of the table). **Console path:** **Services → CloudWatch → Alarms → Create alarm → Select metric →** pick the metric and dimensions **→ Statistic, period, threshold → Notification → Select an existing SNS topic** `saa-d3-cap-alerts` **→ Alarm name → Create.** **CLI path:**
   ```bash
   aws cloudwatch put-metric-alarm --alarm-name saa-d3-cap-dlq-not-empty --namespace AWS/SQS --metric-name ApproximateNumberOfMessagesVisible \
     --dimensions Name=QueueName,Value=saa-d3-cap-image-jobs-dlq --statistic Maximum --period 300 --evaluation-periods 1 --threshold 0 \
     --comparison-operator GreaterThanThreshold --treat-missing-data notBreaching --alarm-actions $TOPIC --tags Key=Project,Value=saa-d3-cap
   aws cloudwatch put-metric-alarm --alarm-name "saa-d3-cap-PAGE-api-5xx" --namespace AWS/ApplicationELB --metric-name HTTPCode_Target_5XX_Count \
     --dimensions Name=LoadBalancer,Value=${ALB_ARN#*loadbalancer/} --statistic Sum --period 300 --evaluation-periods 1 --threshold 5 \
     --comparison-operator GreaterThanThreshold --treat-missing-data notBreaching --alarm-actions $TOPIC --tags Key=Project,Value=saa-d3-cap
   aws cloudwatch put-metric-alarm --alarm-name "saa-d3-cap-PAGE-firehose-delivery" --namespace AWS/Firehose --metric-name DeliveryToS3.Success \
     --dimensions Name=DeliveryStreamName,Value=saa-d3-cap-events-to-parquet --statistic Average --period 300 --evaluation-periods 2 --threshold 1 \
     --comparison-operator LessThanThreshold --treat-missing-data notBreaching --alarm-actions $TOPIC --tags Key=Project,Value=saa-d3-cap
   aws cloudwatch put-metric-alarm --alarm-name saa-d3-cap-kinesis-throttle --namespace AWS/Kinesis --metric-name WriteProvisionedThroughputExceeded \
     --dimensions Name=StreamName,Value=saa-d3-cap-events --statistic Sum --period 300 --evaluation-periods 1 --threshold 0 \
     --comparison-operator GreaterThanThreshold --treat-missing-data notBreaching --alarm-actions $TOPIC --tags Key=Project,Value=saa-d3-cap
   ```
   CloudWatch alarms bill per alarm per month and the standard dashboards bill per dashboard beyond a free allowance (check the pricing page), so keep the count small.
3. **Dashboards.** **Console path:** **CloudWatch → Dashboards → Create dashboard → Name** `saa-d3-cap-pipeline` (and `-api`, `-events`) **→ Add widget → Line → Metrics** the metrics in the table. **CLI path:**
   ```bash
   aws cloudwatch put-dashboard --dashboard-name saa-d3-cap-pipeline --dashboard-body file://scripts/dashboards/pipeline.json
   ```
   with `pipeline.json` containing `{"widgets":[{"type":"metric","x":0,"y":0,"width":12,"height":6,"properties":{"region":"ap-southeast-2","stat":"Maximum","period":60,"title":"Queue depth","metrics":[["AWS/SQS","ApproximateNumberOfMessagesVisible","QueueName","saa-d3-cap-image-jobs"]]}}]}` as the first widget, then one widget per row of the table.
4. **Dashboard in Quick (or the chart script)** for "pages that lead to orders": the same steps as P3 Milestone 9 with the capstone workgroup. Count queries per direct-query load versus a SPICE refresh once more, now over the joined query.
5. **Cost report and per-layer cost table:**
   ```bash
   uv run python scripts/cost_report.py --date $(date -u +%F)
   ```
   Fill the README table with the pricing-page values you recorded in P1 to P3 (Fargate, Aurora ACU-hour, proxy, cache, ALB, Kinesis, Firehose, Glue, Athena, Quick), scaled to a month, and mark which layer dominates.
6. **Verify:** `aws cloudwatch describe-alarms --alarm-name-prefix saa-d3-cap --query "MetricAlarms[].[AlarmName,StateValue]"` lists the alarms, and force one (for example upload a corrupt file) to see the email.

**Cost trap:** alarms, dashboards, and Quick.

---

## Milestone C8: Integrated tests and failure tests (derived)

#### Why this matters, a concrete scenario
Each project passed its own tests. In production the failures appear at the seams: the Kinesis stream hiccups and the product page slows, the database fails over while the export runs, a corrupt photo arrives the same minute the sale starts. This milestone breaks things on purpose and records what the buyer sees.

#### How it works
```
End-to-end happy path (scripts/e2e.py):
  1. upload tent.jpg for product 4242 -> originals bucket
  2. wait until thumbs/4242/800.jpg exists                       (P1 target: within 60 s at p95 under load)
  3. GET https://DOMAIN/products/4242 -> thumbnail_url present, then GET that URL -> 200 image/jpeg
  4. POST /events beacon, GET /products/4242 a few times
  5. within the freshness target the events are queryable in Athena
  6. nightly.py -> orders exported, curated, analyst view has no customer_email

Failure tests (each with an expected buyer-visible result):
  F1 Kinesis unavailable      : remove kinesis:PutRecords from the task role (or set a wrong STREAM name) for 5 minutes under load
                                expected with buffered mode: API p95 and error rate unchanged, drop counter rises, events missing for that window
                                expected with sync mode (for contrast): latency rises or errors appear
  F2 DB failover under load   : aws rds failover-db-cluster during steady API load through the proxy
                                expected: seconds of errors, recorded count (compare with P2 result)
  F3 Worker fleet killed      : stop all worker tasks during an upload burst
                                expected: messages wait, nothing lost, backlog drains after tasks return
  F4 Corrupt uploads          : five corrupt files -> DLQ alarm email
  F5 Cache flush              : flush ElastiCache keys during load -> DB CPU spike limited by jitter and per-key lock
  F6 Export collision         : run nightly.py while a failover is in progress -> the task fails, rerun is idempotent (same day prefix is overwritten or skipped, you decide and document)
Concurrent peaks: run the worker burst (P1 load) and the API ramp (P2 load) at the same time and watch Fargate quota and Aurora ACU.
```

#### What changes
| File | What changes |
|---|---|
| `scripts/e2e.py` | The happy-path checker with assertions and timings. |
| `scripts/failure/*.sh` | Small scripts for F1 to F6. |
| `README.md` | Table: test, injected fault, buyer-visible effect, recovery time. |

#### Implementation checklist
1. Run `scripts/e2e.py` and record each timing.
2. **F1** (an IAM change is a resource configuration, so both paths): **Console path:** **IAM → Roles → saa-d3-cap-task-role → Permissions → emit-events → Edit → change Effect to Deny (or remove the policy) → Save**, restore afterwards. **CLI path:**
   ```bash
   aws iam delete-role-policy --role-name saa-d3-cap-task-role --policy-name emit-events    # inject the fault
   # ... run load for 5 minutes, read p95 and the drop counter ...
   aws iam put-role-policy --role-name saa-d3-cap-task-role --policy-name emit-events --policy-document file:///tmp/emit-policy.json   # restore
   ```
3. **F2:** `aws rds failover-db-cluster --db-cluster-identifier saa-d3-cap-aurora --target-db-instance-identifier <the reader>`, as in P2 M9.
4. **F3:** **Console path:** **ECS → Clusters → saa-d3-cap-cluster → Services → image-worker → Update service → Desired tasks 0** (and restore). **CLI path:**
   ```bash
   aws application-autoscaling register-scalable-target --service-namespace ecs --scalable-dimension ecs:service:DesiredCount \
     --resource-id service/saa-d3-cap-cluster/image-worker --min-capacity 0 --max-capacity 10
   aws ecs update-service --cluster saa-d3-cap-cluster --service image-worker --desired-count 0
   # ... upload burst, observe backlog, then restore min 1 and desired 1 ...
   ```
5. **F4 to F6** as in the P1, P2, and P3 plans.
6. **Verify:** the README table is complete for F1 to F6, and every test has a recorded recovery time or loss count.

---

## Milestone C9: Codify, record decisions, tear down

#### Why this matters, a concrete scenario
A capstone you cannot rebuild is a memory. It is also the most expensive thing in this repo to leave running. CDK stacks let you destroy the expensive stacks nightly and rebuild them in minutes, and written decision records are the part that actually helps in the exam.

#### How it works
```
stacks (deploy order) : network -> storage (buckets, KMS, queue) -> data (Aurora, proxy, cache, stream, Firehose) -> lake (Glue, Athena, Lake Formation; its own stack) -> service (ECS, ALB, scaling) -> edge (CloudFront, OAC, alarms)
destroy order        : edge -> service -> lake -> data -> storage -> network     (empty buckets first, CloudFront disabled before deletion)
```
Hand-off to later domains (from the guide): its resilience design (a second Region, tested failover) leads into Domain 2, and its cost design (Spot, Savings Plans, storage classes) leads into Domain 4. List three concrete next steps for each in the README.

#### What changes
| File | What changes |
|---|---|
| `infra/app.py`, `infra/stacks/*.py` | Six stacks, tagged `Project=saa-d3-cap`. |
| `README.md` | Final: four decision records, measurements, cost table, exam three-line summaries (decision, number, rejected alternative, as the guide's exam tip suggests). |

#### Implementation checklist
1. Delete hand-made resources first (section 5), because CDK cannot adopt resources with the same names. `cd infra && uv run cdk bootstrap aws://${ACCOUNT_ID}/ap-southeast-2` if not done in an earlier project (**Console:** inspect **CloudFormation → Stacks → CDKToolkit**).
2. `uv run cdk deploy --all --require-approval never`, then `uv run python scripts/e2e.py`.
3. `uv run cdk destroy --all --force` (the stack order is handled by dependencies, but CloudFront disable-and-delete and bucket emptying need time and `auto_delete_objects`).
4. Write the exam summaries, for example: "chose buffered emission because p95 stayed within X percent of baseline and Y events were dropped during the Kinesis outage, rejected synchronous PutRecord".
5. **Verify** teardown:
   ```bash
   aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=saa-d3-cap --region ap-southeast-2 --query "ResourceTagMappingList[].ResourceARN"
   aws cloudfront list-distributions --query "DistributionList.Items[].[Id,Comment,Status]"
   ```
   Expected: nothing that bills, and no distribution commented `saa-d3-cap`.

---

## 4. Definition of done (derived, checkable)

| # | Check | Command | Expected |
|---|---|---|---|
| 1 | Seam A, originals private | `curl -s -o /dev/null -w "%{http_code}" https://$DOMAIN/uploads/42/tent.jpg`, direct S3 URL for a thumbnail | 403 or 404, and 403 for the direct bucket URL. Thumbnails through `https://$DOMAIN/thumbs/42/800.jpg` return 200 |
| 2 | Image path | `aws s3 ls s3://$THUMBS/thumbs/42/` after an upload, scaling policy listing | three widths present. Expression `m1 / m2` in the worker policy |
| 3 | Catalog path | P2 DoD checks: `X-Cache: Hit from cloudfront` on second request, ALB direct request times out, `ALBRequestCountPerTarget` policy, price update visible within 60 s | all pass with capstone resources |
| 4 | Events on hot path | `scripts/emit_bench.py` results and an Athena count | p95 with the chosen mode within the margin you set. Events queryable within your freshness target. Drop counter recorded |
| 5 | Nightly seam | `scripts/nightly.py`, `aws s3 ls s3://$LAKE/curated/orders/` | partitioned Parquet from the Aurora export, bad rows in `errors/orders/`, bookmarks process only new days |
| 6 | PII | `lf_test.py` for analyst and engineer roles, analyst `aws s3 cp` on `raw/orders/` | analyst: no `customer_email`, explicit query fails, S3 access denied. Engineer: column present |
| 7 | Business question | the "pages that lead to orders" query as the analyst | returns rows without `customer_email` |
| 8 | Alarms and dashboards | `aws cloudwatch describe-alarms --alarm-name-prefix saa-d3-cap`, `aws cloudwatch list-dashboards` | alarms and 3 dashboards exist, a forced DLQ message sends an email |
| 9 | Failure tests | README table | F1 to F6 recorded with buyer-visible effect and recovery time |
| 10 | Decision records and tests | README, `uv run pytest` (if D-M = yes) | D-A to D-D written with numbers. Tests pass |
| 11 | Teardown | `aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=saa-d3-cap --region ap-southeast-2` | nothing that bills, no tagged CloudFront distribution |

---

## 5. Cost and teardown

### Expected spend
The capstone runs every hourly resource from the three projects at the same time, so it is the most expensive thing in this repo per hour. The guide advises its own AWS Budget, short sessions, and destruction when you stop. I have not put dollar figures here because prices change. Use the figures you recorded in the P1 to P3 READMEs and `cost_report.py`.

### Cost traps

| Trap | Why | Guard |
|---|---|---|
| **Aurora Serverless v2 x2, RDS Proxy, ElastiCache Serverless** (expensive) | Per ACU-hour and per capacity while they exist | Destroy `data` after each session |
| **ALB, Fargate workers and API tasks, public IPv4** | Hourly and per second | Floor of 1 task each outside tests, delete `service` after each session |
| **Kinesis stream, Firehose** | Hourly plus per GB | Destroy with `data` |
| Glue, Athena | Per DPU-hour and per TB scanned | Workgroup limit, no schedules |
| **Amazon Quick** | Per-user billing | Same rule as P3 |
| KMS key | Monthly | Schedule deletion at the end |
| CloudWatch alarms, dashboards, Container Insights | Per alarm, per dashboard, per metric and log GB | Keep counts small, delete at the end |
| CloudFront | Free allowance then per request/GB. Invalidations beyond the free allowance billed per path | Few invalidations |
| NAT gateway, Global Accelerator, EMR, Redshift, OpenSearch, Transfer Family | **Not used** | Do not add |
| Quota collisions | Both fleets peaking at once can exceed the Fargate vCPU quota | Check quotas in C0 |

### Full teardown (order: edge, service, lake, data, storage, network)

**Console path:**
1. **CloudFront → Distributions → disable, wait Deployed, delete** the distribution, then delete the cache policy and **Security → Origin access →** the OAC `saa-d3-cap-thumbs-oac`.
2. **CloudWatch → Alarms** (delete `saa-d3-cap-*`), **Dashboards** (delete three), **SNS → Topics → delete `saa-d3-cap-alerts`.**
3. **ECS →** scale and delete both services, delete the cluster. **EC2 → Load Balancers → delete the ALB, Target Groups → delete.** **ECR →** delete both repositories.
4. **Quick →** delete assets, then **Unsubscribe** (only if you subscribed). **Lake Formation →** remove opt-ins, revoke grants, deregister `curated`, remove LF-tags and your admin entry **only if you added it**. **Glue →** crawlers, job, database. **Athena →** delete workgroup.
5. **Firehose → delete. Kinesis → delete.**
6. **Aurora and RDS →** delete proxy endpoint and proxy, delete reader, writer, cluster, subnet group. **ElastiCache →** delete cache. **EC2 →** terminate the load box.
7. **SQS →** delete queue and DLQ. **S3 →** empty and delete the three buckets. **KMS →** delete alias, schedule key deletion (minimum 7 days). **IAM →** delete the roles created here (`saa-d3-cap-*`).
8. **VPC →** delete endpoint, security groups, route tables, internet gateway, subnets, VPC (after proxy, cache, ALB, and tasks have released their network interfaces).

**CLI path:** the teardown command blocks from the P1, P2, and P3 plans with names rewritten by `sed 's/saa-d3-p[123]/saa-d3-cap/g'`, plus these new resources:
```bash
aws cloudwatch delete-alarms --alarm-names $(aws cloudwatch describe-alarms --alarm-name-prefix saa-d3-cap --query "MetricAlarms[].AlarmName" --output text)
aws cloudwatch delete-dashboards --dashboard-names saa-d3-cap-pipeline saa-d3-cap-api saa-d3-cap-events
aws sns delete-topic --topic-arn $TOPIC
aws rds remove-role-from-db-cluster --db-cluster-identifier saa-d3-cap-aurora --feature-name s3Export --role-arn arn:aws:iam::${ACCOUNT_ID}:role/saa-d3-cap-aurora-s3export
aws iam delete-role-policy --role-name saa-d3-cap-aurora-s3export --policy-name export-to-lake ; aws iam delete-role --role-name saa-d3-cap-aurora-s3export
# CloudFront: disable, wait, delete (Boto3 script in the P2 plan teardown), then:
aws cloudfront delete-origin-access-control --id $OAC_ID --if-match $(aws cloudfront get-origin-access-control --id $OAC_ID --query ETag --output text)
for B in $ORIG $THUMBS $LAKE; do aws s3 rm s3://$B --recursive; aws s3api delete-bucket --bucket $B; done
aws kms delete-alias --alias-name alias/saa-d3-cap-lake ; aws kms schedule-key-deletion --key-id $KEY_ARN --pending-window-in-days 7
```
Order matters: delete the distribution before the OAC, remove Lake Formation registration before dropping the bucket, remove the Aurora role association before deleting the role.

### After every session checklist
- [ ] `service` and `data` stacks destroyed (or: Aurora, proxy, cache, ALB, Fargate, Kinesis, Firehose all deleted).
- [ ] Load box terminated.
- [ ] Temporary security-group rules removed.
- [ ] Quick subscription decision recorded.
- [ ] Budget email checked. Tag query run for `saa-d3-cap`.

---

## 6. Exam tie-in

### When to choose it over its nearest alternative

The service-level comparisons are in the three project plans. These are the ones the capstone adds:

| Choice | Choose it when | Nearest alternative and why it loses here |
|---|---|---|
| CloudFront OAC to a private S3 bucket | Serve S3 content through a CDN without making the bucket public | OAI: legacy, no SSE-KMS or new-Region support. Public bucket: any user can bypass the CDN and enumerate |
| One CloudFront distribution with multiple origins and path behaviors | One domain for API and static content | Separate distributions: more certificates and CORS work |
| Synchronous vs buffered event emission | Latency-sensitive request path | Sync: simplest, but couples request latency and availability to the stream |
| Kinesis Data Streams (on-demand) for app events | Several consumers, replay, bursty rate | SQS: one consumer per message. Firehose direct puts: no replay or second consumer |
| `aws_s3.query_export_to_s3` for a nightly export | Aurora PostgreSQL data to S3 with no extra service | DMS: continuous CDC, more setup. Snapshot export: whole snapshot, not a query |
| Step Functions for the nightly chain | Multi-step batch with retries and visibility | A script: fine for learning, no retries or audit |
| Lake Formation LF-tags | Rules that follow the column to new tables | Per-table grants: do not scale. Separate copies: drift |
| CloudWatch alarm + SNS | Notify on a metric breach | EventBridge rules: event-driven, not metric thresholds |

### Exam-style scenarios this project makes concrete

1. *"Serve product images globally from S3 without making the bucket public."* CloudFront with origin access control and a bucket policy limited to that distribution.
2. *"The API must not slow down when the analytics stream is slow."* Decouple emission (buffer or queue), never in the request path, and never fail a request because of telemetry.
3. *"Analysts must see order data but never customer emails, and new tables must follow the same rule."* Lake Formation LF-tags with column-level tagging, no S3 access for analysts.
4. *"A database failover must not take the storefront down, and a flash sale must scale the image workers independently of the API."* Reader plus proxy, and separate scaling signals (backlog per task and request count per target).
5. *"Which metric should scale which tier?"* Queue backlog for workers, requests per target for web, and for an on-demand stream you alarm instead of scale.

---

## 7. Risks and unverified items

| # | Item | Status |
|---|---|---|
| R1 | **No capstone milestones or DoD in the guide** | This plan derived them. Treat C0 to C9 and section 4 as proposals. |
| R2 | **Orders in Aurora** | The guide's diagram shows an Aurora nightly export, but P2's schema has no orders. This plan adds an `orders` table (D-E). |
| R3 | **Export mechanism** | `aws_s3.query_export_to_s3` is documented for Aurora PostgreSQL, and needs the extension, an IAM role attached with the `s3Export` feature, and network access to S3. Not verified: running it on the writer through RDS Proxy (pinning behavior), and KMS-encrypted target bucket details. If the export fails on KMS, grant the role on the key. |
| R4 | **API events undercount page views** | Cached CloudFront responses never reach the API. This plan adds a beacon (D-H). The guide says "every API request and every click", which is only fully true with the beacon or CloudFront real-time logs. |
| R5 | **All P2 and P3 risks carry over** | Least outstanding requests vs slow start, delete-on-write staleness, RDS-managed secret with the proxy, Lake Formation hybrid-mode opt-in resource set, Firehose buffer ranges with Parquet, Glue crawler and new columns, Quick availability and pricing. Read those sections. |
| R6 | **CloudFront default behavior edited in two steps** | C3 creates the distribution with the thumbnails origin as the default, C4 rewrites the default to the ALB origin. A faster path is to create the final configuration in C4 and do C3 with a temporary distribution. Either way, the thumbs bucket policy must reference the final distribution ID. |
| R7 | **Invalidation vs versioned keys** | Default is an invalidation per product path. Not measured for cost. Versioned keys avoid invalidations but need an API field. |
| R8 | **Quota collisions** | Both Fargate fleets plus load generators can exceed the default Fargate vCPU quota. Check in C0. |
| R9 | **Cost** | The most expensive plan here. Do not leave it running. |
| R10 | **Console labels** | Best effort for Nov 2026, can differ. |

**Related guide inconsistency to report:** the guide says the capstone "runs every hourly resource from P1 to P3 at once", but P3's build path deliberately avoids hourly services except the stream. This plan follows the guide's statement for P1 and P2 and treats Kinesis as the hourly resource from P3.
