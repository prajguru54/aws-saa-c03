# Domain 3, Project 3: A streaming and batch analytics lake for an online outdoor-gear store (one place to ask which pages lead to purchases)

**Status:** Draft, awaiting user approval. Nothing in this plan has been built or created in AWS.

## The goal in plain English

**What you are building:** Imagine an online outdoor-gear store with a website, a mobile app and an order system. You will build its first data platform: one place where every shopper click and each night's orders arrive, can be searched with SQL (database-style questions), and are shown on a dashboard. Everything is kept in cloud file storage (Amazon S3).

**Why it is worth building:** Today analysts export order files every night and open them in spreadsheets. Click logs pile up on web servers until the disk fills. Marketing cannot tell which pages lead to purchases, and customer emails sit in files anyone can open.

**What you will have at the end:**
- Click events searchable within about two minutes of happening.
- A live count of clicks per page for the last five minutes, updated within seconds, for an operations screen.
- The nightly order file (millions of rows) cleaned and converted, then queried by a marketing user who sees everything except the email column.
- A dashboard of which pages drive orders, and a report of how fresh and costly each choice was.

**What you will learn for the exam:** Questions about getting data in, reshaping it, querying it and hiding sensitive columns ask for the best service per step. You will have measured the alternatives.

| Item | Value |
|---|---|
| Exam domain | Domain 3, High-Performing Architectures |
| Task statements | 3.5 (data ingestion and transformation) |
| Skills practiced | 3.5.1 S3 lake with raw/curated/consumption zones, Glue Data Catalog, Lake Formation column permissions. 3.5.2 Kinesis Data Streams to Firehose plus a real-time consumer, measured end to end. 3.5.3 partner file transfer into the lake, transfer time calculated first. 3.5.4 dashboard, direct query vs cached. 3.5.5 Glue vs EMR vs Athena reasoned per transformation. 3.5.6 Firehose buffer, stream capacity mode, file size chosen from measurements. 3.5.7 CSV and JSON to partitioned Parquet three ways |
| Project folder | `analytics-lake/` (top level of this repo, independent: own `pyproject.toml`, `uv.lock`, `.python-version`, `.venv`) |
| Resource tag | `Project=saa-d3-p3` on every resource that supports tags |
| Region | `ap-southeast-2` (Sydney) for everything. **Amazon Quick** is set up per account and may ask you to choose a Region for its data and users, so confirm Sydney is offered when you subscribe (see risk R3). A custom domain on any CloudFront distribution added later would need an ACM certificate in `us-east-1`, but this project has no CloudFront. |
| Source of truth | `docs/domain/saa-c03-domain3-study-guide.html`, section `project-3` and the `project-map` chapter |
| Read first (guide chapters) | Chapter 5: "Ingestion patterns", "Streaming architectures", "Data transfer solutions", "Building and securing a data lake", "Transforming data between formats", "Choosing analytics and processing engines", "Securing ingestion access points", "Visualization strategies", Labs 5.1 to 5.4. Domain 1 guide: encryption at rest (KMS), bucket policies (deny non-TLS), "Cost safety". |
| Code copied, never imported | Labs 5.1 (producer with retries), 5.2 (Glue crawler, Athena CTAS), 5.3 (Lake Formation grants and test as a role), 5.4 (DataSync and transfer-time calculator). Copy into this folder. |
| Related plans | None are prerequisites. |

---

## 1. Goal and scope

### Goal

The plain-English version is in the section at the top. The paragraph below states the measurable targets the milestones check.

Build one small data platform with a streaming path (events into Kinesis, Firehose, Parquet in S3), a batch path (daily order CSV transformed by Glue), a governed catalog, and a dashboard. Measure what each choice costs and how fresh the data is: ingestion latency, bytes scanned, DPU-hours, and a column-level permission proven to work (marketing never sees `customer_email`).

### Technical inventory (reference, skip on first read)

The list below is the reference inventory. The milestones explain each piece.

- One KMS-encrypted S3 bucket with zone prefixes, a bucket policy denying non-TLS, an Athena workgroup with a 10 GB per-query scan limit.
- Kinesis Data Streams (on-demand), a Python producer with retries, Firehose with JSON to Parquet conversion, a Lambda consumer writing rolling counts to DynamoDB.
- Order CSV generator (3 days, 2 million rows per day, bad rows, a new column on day 3), transfer-time arithmetic, DataSync landing into `raw/orders/`, Glue crawlers and a Glue ETL job with bookmarks.
- Three conversion methods compared (Glue job, Athena CTAS, pyarrow script).
- Lake Formation hybrid access mode, LF-tags, column permissions, tested as two IAM roles.
- Athena cost and bytes-scanned comparison, a Quick dashboard (direct query then SPICE) or a free chart-script fallback, a cost report from the Cost Explorer API.
- Failure tests (throttled stream, small-files problem and its fix), then ordered teardown.

### Out of scope

| Not built | Why |
|---|---|
| Amazon Redshift, EMR clusters, OpenSearch Service domains, Transfer Family endpoints | Bill hourly while they exist. If you add a comparison, prefer Redshift Serverless, EMR Serverless, or OpenSearch Serverless, and delete the same day. EMR is covered as written reasoning only. |
| Managed Service for Apache Flink, MSK | Written comparison only. A per-page count needs no Flink. |
| API Gateway + Cognito ingestion front door | Alternative interface. Described in the exam tie-in only. |
| AWS App Runner, AWS Data Pipeline | App Runner is closed to new customers (30 April 2026) and serves HTTP. Data Pipeline is in maintenance mode and not open to new customers. Orchestrate with Glue workflows or Step Functions if needed. |
| Macie, separate KMS keys per zone, replication, lifecycle tiers, Redshift comparison | Domain 1, 2, 4 stretch ideas. |

### Assumptions

- You use a **learning account**. Lake Formation hybrid mode changes how access is checked for opted-in principals, and you are (or can become) a Lake Formation data lake administrator.
- Everything runs from your WSL2 shell with `uv`, Boto3, and the AWS CLI. The load scripts run on your machine (no servers).
- Click events carry a numeric `event_time_ms` (epoch milliseconds) plus an ISO string. The Firehose conversion schema uses the numeric field, to avoid depending on a JSON timestamp parsing format. Orders use `customer_id` values that match producer `user_id` values (for example `u00001` to `u05000`), so clicks and orders can be joined for the funnel query.

---

## 2. Open decisions for the user

| # | Decision | Options (one-line trade-off) | Default |
|---|---|---|---|
| D1 | Hosting for producer and consumer | **Producer on your machine, consumer on Lambda**: no servers. **ECS on Fargate** for a continuous producer or a KCL consumer: more setup. **EKS**: only if Kubernetes is your standard. **EC2 instance**: quick test, hourly cost. **Step Functions** to orchestrate batch steps: only for multi-step batch with retries. | **Local producer, Lambda consumer** |
| D2 | Infrastructure as code | **CDK Python** (repo default, stacks: storage, stream, firehose, glue, lakeformation, athena; keep Lake Formation in its own stack so it destroys cleanly). **Terraform / CloudFormation / SAM (Lambda consumer)**. **Console + CLI scripts** for a first pass. | **CDK Python.** Milestones 1 to 10 first by console/CLI, then codify the finished design. |
| D3 | Interface | **Python scripts** (producer, generator, reports). **API Gateway + Cognito authorizer writing to Kinesis**: right for browsers, adds a request-priced front door. | **Python scripts** |
| D4 | Stream capacity mode | **On-demand**: no shard management for a changing test rate. **Provisioned**: cheaper at steady volume. **MSK**: for a Kafka shop. | **On-demand** (provisioned only for the throttle test) |
| D5 | Partner file transfer | **DataSync** (S3 to S3 needs no agent, checksums, incremental). **Transfer Family SFTP**: only if external partners must use SFTP, bills hourly while it exists. **Plain `aws s3 cp`**: no verification or incrementality. | **DataSync** with a staging prefix as the source (see milestone 6) |
| D6 | Batch transformation | **Glue Spark job** (2 workers, bookmarks): scheduled, serverless. **EMR Serverless**: more control. **Athena CTAS**: SQL only, one-off. **Lambda + pyarrow**: small files only. | **Glue** for the nightly job, others compared in milestone 7 |
| D7 | Visualization | **Amazon Quick** on Athena (per-user billing, subscription needed). **OpenSearch Dashboards** (logs), **Managed Grafana** (metrics): wrong fit here. **Python chart script**: free fallback. | **Quick if you are willing to subscribe, otherwise the chart script.** Please say which. |
| D8 | Unit tests | Add `pytest` tests for the producer retry logic, the consumer's aggregation, and order generator output. | **Not assumed. Do you want unit tests?** The DoD line "`uv run pytest` passes" assumes yes. If no, that line is dropped. |
| D9 | Lake Formation registration role | **Custom role** (AWS recommends it over the service-linked role, which cannot be edited and needs key-policy changes for KMS). **Service-linked role** `AWSServiceRoleForLakeFormationDataAccess` (the guide's Lab 5.3 choice). | **Custom role** `saa-d3-p3-lf-register-role` |
| D10 | Per-session budget | AWS Budget before milestone 2 (the guide says so). | **Create the budget.** |

---

## 3. Architecture

### Both paths

```mermaid
flowchart LR
  P["Event producer: Python load script"] --> KDS["Kinesis Data Streams: on-demand"]
  KDS --> FH["Firehose: JSON to Parquet, 60 s buffer"]
  KDS -->|"Event source mapping"| LMB["Lambda: rolling counts"]
  LMB --> DDB[("DynamoDB: page counts")]
  FH --> CUR1[("S3 curated/clicks: partitioned Parquet")]
  FH -.->|"Bad records"| ERR[("S3 errors/")]
  ORD["Nightly orders CSV"] --> RAW[("S3 raw/orders")]
  RAW --> ETL["Glue ETL job: clean, cast, write Parquet"]
  ETL --> CUR2[("S3 curated/orders: partitioned Parquet")]
  CUR1 --> CAT["Glue Data Catalog"]
  CUR2 --> CAT
  CAT --> LF["Lake Formation: column permissions"]
  LF --> ATH["Athena workgroup with scan limit"]
  ATH --> QS["Amazon Quick dashboard"]
```

**Narration.** The producer sends click events to one Kinesis stream. Two independent readers consume it. Firehose converts JSON to Parquet using a Glue table definition and writes date-partitioned files to `curated/clicks/` (bad records go to `errors/`). A Lambda function aggregates counts per page per minute into DynamoDB for an operations screen. Separately, nightly order CSV files land in `raw/orders/` (through DataSync), a Glue ETL job cleans and converts them to partitioned Parquet in `curated/orders/`, and bad rows go to `errors/orders/`. The Glue Data Catalog describes every table. Lake Formation decides which columns each role may read. Athena queries both tables inside a workgroup with a scan limit, and Quick reads through Athena.

### Security view

```mermaid
sequenceDiagram
  participant A as "Marketing analyst role"
  participant AT as "Athena"
  participant GC as "Glue Data Catalog"
  participant LF as "Lake Formation"
  participant S3 as "S3 curated zone"
  A->>AT: "SELECT * FROM orders"
  AT->>GC: "Get table metadata"
  AT->>LF: "Which columns may this role read?"
  LF-->>AT: "All except customer_email, temporary credentials"
  AT->>S3: "Read only permitted columns"
  S3-->>AT: "Parquet column chunks"
  AT-->>A: "Rows without customer_email"
```

**Narration.** The marketing role has no S3 permission on the curated prefix. It asks Athena, Athena asks Lake Formation, and Lake Formation vends temporary credentials that cover only the permitted columns. The data engineering role is not opted in, so it keeps reading through IAM and S3 permissions, and sees every column.

### Design decisions (from the guide)

1. **One stream, two readers.** Firehose is a zero-code path into the lake. A Lambda consumer gives seconds-level counts. The stream is paid once and each reader works independently.
2. **Glue for the scheduled batch.** EMR gives more control at more operational cost. Athena CTAS suits a simple convert but not repeated incremental cleaning with bookmarks.
3. **Permissions in Lake Formation, not per-team S3 policies.** A new table with an email column inherits the rule through LF-tags.
4. **A scan limit is a guardrail.** An Athena workgroup byte limit stops one careless `SELECT *` from running up a large bill.

---

## Milestone 0: Preparation (no AWS resources)

#### Why this matters, a concrete scenario
You start the project, the shell has no `BUCKET` variable, and a command writes to `s3://None/`. Or you tag some resources `Project=saa-d3-p3` and others `Project=saa-d3-p3 ` with a stray space, and the cost report later omits half of the spend. Fixed variables and tag names prevent both.

#### How it works
```bash
cd ~/Learning/aws/aws-saa-c03/analytics-lake   # after approval creates the folder
source .venv/bin/activate                      # WSL2, once uv has created it
export AWS_REGION=ap-southeast-2 AWS_DEFAULT_REGION=ap-southeast-2
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
export BUCKET=saa-d3-p3-lake-${ACCOUNT_ID} DB=saa_d3_p3 WG=saa-d3-p3-wg
export TAGS_JSON='[{"Key":"Project","Value":"saa-d3-p3"}]'
```
Later milestones append ARNs to `scripts/env.sh` (ARNs only, no secrets).

#### What changes
| File | What changes |
|---|---|
| `analytics-lake/` | Created at approval time: `uv init`, `uv add boto3 pyarrow`, dev dependency `pytest` only if D8 = yes. |
| `src/lake/` | `producer.py`, `consumer.py`, `orders_job.py`, `queries.py`. |
| `scripts/` | `gen_orders.py`, `latency.py`, `cost_report.py`, `transfer_time.py`, `env.sh`. |
| `README.md`, `.gitignore` | Created. README gets the measurement tables. |

#### Implementation checklist
1. `aws sts get-caller-identity` shows the right account. `aws configure get region` is `ap-southeast-2`.
2. **Quotas.** **Console path:** **Services → Service Quotas → AWS Glue** (concurrent job runs) and **Amazon Kinesis Data Streams** (on-demand limits). **CLI path:**
   ```bash
   aws service-quotas list-service-quotas --service-code glue --query "Quotas[?contains(QuotaName,'concurrent')].[QuotaName,Value]" --output table
   aws service-quotas list-service-quotas --service-code kinesis --query "Quotas[].[QuotaName,Value]" --output table
   ```
3. **Budget (D10)** before milestone 2. **Console path:** **Services → Billing and Cost Management → Budgets → Create budget → Monthly cost budget**, name `saa-d3-p3-budget`. **CLI path:**
   ```bash
   cat > /tmp/budget.json <<'EOF'
   {"BudgetName":"saa-d3-p3-budget","BudgetType":"COST","TimeUnit":"MONTHLY","BudgetLimit":{"Amount":"25","Unit":"USD"}}
   EOF
   cat > /tmp/notif.json <<'EOF'
   [{"Notification":{"NotificationType":"ACTUAL","ComparisonOperator":"GREATER_THAN","Threshold":80,"ThresholdType":"PERCENTAGE"},
     "Subscribers":[{"SubscriptionType":"EMAIL","Address":"YOUR_EMAIL"}]}]
   EOF
   aws budgets create-budget --account-id $ACCOUNT_ID --budget file:///tmp/budget.json --notifications-with-subscribers file:///tmp/notif.json
   ```
   (Amount and email are yours to set.)
4. **Cost allocation tag.** `cost_report.py` in milestone 9 filters on `Project`. AWS documents that a user-defined tag can take up to 24 hours to appear for activation, and up to another 24 hours to become active. So tag resources from milestone 1 and activate the tag as soon as it is listed. **Console path:** **Services → Billing and Cost Management → Cost allocation tags → User-defined cost allocation tags → select `Project` → Activate.** **CLI path:**
   ```bash
   aws ce update-cost-allocation-tags-status --cost-allocation-tags-status TagKey=Project,Status=Active
   ```
   The call fails until the tag key exists in the account. Retry after the first tagged resource exists (milestone 1) and again the next day.

---

## Milestone 1: Lay out the lake and the guardrails

#### Why this matters, a concrete scenario
An analyst runs `SELECT * FROM clicks` on a table of uncompressed JSON that grew to 8 TB. Athena bills US$5 per TB scanned, so one query costs about US$40, and it runs again every time the dashboard refreshes. A per-query scan limit stops that query at the limit. Encryption and TLS rules are also cheapest to set when the bucket is empty.

#### How it works
```
s3://saa-d3-p3-lake-<ACCOUNT_ID>/
   raw/            landed files as received (orders CSV)
   curated/        cleaned, typed, partitioned Parquet (clicks/, orders/)         <- Lake Formation location
   consumption/    derived outputs and comparison tables
   errors/         bad records from Firehose and Glue
   athena-results/ query results
   staging/        DataSync source for the partner-file simulation
   glue-scripts/   glue-temp/   job script and Spark temp files

Encryption : SSE-KMS with a customer managed key + S3 Bucket Key (fewer KMS calls and lower KMS cost)
Transport  : bucket policy denies any request where aws:SecureTransport is false
Athena     : workgroup saa-d3-p3-wg, enforce workgroup settings, results encrypted, BytesScannedCutoffPerQuery = 10 GB
```
A query over the limit is cancelled ("Bytes scanned limit was exceeded") and you are still charged for what it scanned before cancelling. The minimum configurable limit is 10 MB, which is what makes the demonstration in milestone 10 possible.

Prefix and partition design (write the reasoning in the README): zones map to permissions (Lake Formation registers `curated/`), partition clicks by date (`dt=`) because the dashboard and freshness queries filter by day, partition orders by `order_date`.

#### What changes
| File | What changes |
|---|---|
| `scripts/01_lake.sh` | CLI commands below. |
| `README.md` | "Prefix and partition design" reasoning, "Guardrails" section. |

#### Implementation checklist
1. **Create the KMS key and alias.** **Console path:** **Services → Key Management Service → Customer managed keys → Create key → Symmetric, Encrypt and decrypt → Alias** `saa-d3-p3-lake` **→ Key administrators** you **→ Key users** you **→ Tags** `Project=saa-d3-p3` **→ Finish.** **CLI path:**
   ```bash
   export KEY_ARN=$(aws kms create-key --description "saa-d3-p3 lake" --tags TagKey=Project,TagValue=saa-d3-p3 --query KeyMetadata.Arn --output text)
   aws kms create-alias --alias-name alias/saa-d3-p3-lake --target-key-id $KEY_ARN
   ```
   Roles you create later (Firehose, Glue, Lambda, DataSync, Lake Formation, analyst, engineer) each need `kms:GenerateDataKey` and `kms:Decrypt` on this key through their IAM policy. With a default key policy that delegates to IAM, the IAM statement is enough within the same account.
2. **Create the bucket** with Block Public Access, SSE-KMS plus Bucket Key, tags, and the deny non-TLS policy. **Console path:** **Services → S3 → Create bucket → Bucket name** `saa-d3-p3-lake-<ACCOUNT_ID>` **→ Region** ap-southeast-2 **→ Block all public access** on **→ Default encryption → Server-side encryption with AWS Key Management Service keys (SSE-KMS) → AWS KMS key** `saa-d3-p3-lake` **→ Bucket Key Enable → Tags** `Project=saa-d3-p3` **→ Create bucket**, then **Permissions → Bucket policy → Edit** and paste the policy. **CLI path:**
   ```bash
   aws s3api create-bucket --bucket $BUCKET --region ap-southeast-2 --create-bucket-configuration LocationConstraint=ap-southeast-2
   aws s3api put-public-access-block --bucket $BUCKET --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
   aws s3api put-bucket-encryption --bucket $BUCKET --server-side-encryption-configuration \
     "{\"Rules\":[{\"ApplyServerSideEncryptionByDefault\":{\"SSEAlgorithm\":\"aws:kms\",\"KMSMasterKeyID\":\"${KEY_ARN}\"},\"BucketKeyEnabled\":true}]}"
   aws s3api put-bucket-tagging --bucket $BUCKET --tagging 'TagSet=[{Key=Project,Value=saa-d3-p3}]'
   cat > /tmp/bucket-policy.json <<EOF
   {"Version":"2012-10-17","Statement":[{"Sid":"DenyInsecureTransport","Effect":"Deny","Principal":"*","Action":"s3:*",
     "Resource":["arn:aws:s3:::${BUCKET}","arn:aws:s3:::${BUCKET}/*"],"Condition":{"Bool":{"aws:SecureTransport":"false"}}}]}
   EOF
   aws s3api put-bucket-policy --bucket $BUCKET --policy file:///tmp/bucket-policy.json
   for p in raw curated consumption errors athena-results staging glue-scripts glue-temp; do aws s3api put-object --bucket $BUCKET --key $p/ >/dev/null; done
   aws s3api put-bucket-lifecycle-configuration --bucket $BUCKET --lifecycle-configuration \
     '{"Rules":[{"ID":"abort-mpu-1d","Status":"Enabled","Filter":{"Prefix":""},"AbortIncompleteMultipartUpload":{"DaysAfterInitiation":1}}]}'
   ```
   The lifecycle rule matters here: AWS notes Athena partial results from cancelled queries and incomplete multipart uploads accumulate otherwise.
3. **Create the Athena workgroup** with a 10 GB per-query limit and encrypted results. **Console path:** **Services → Athena → Workgroups → Create workgroup → Name** `saa-d3-p3-wg` **→ Analytics engine Athena SQL → Query result configuration → Location** `s3://<bucket>/athena-results/` **→ Encrypt query results SSE_KMS** with `saa-d3-p3-lake` **→ Override client-side settings** on **→ Data usage controls → Per-query data usage control → Data scanned limit 10 GB → Create workgroup.** **CLI path:**
   ```bash
   aws athena create-work-group --name $WG --description "saa-d3-p3 guarded workgroup" --tags Key=Project,Value=saa-d3-p3 --configuration \
     "ResultConfiguration={OutputLocation=s3://${BUCKET}/athena-results/,EncryptionConfiguration={EncryptionOption=SSE_KMS,KmsKey=${KEY_ARN}}},EnforceWorkGroupConfiguration=true,BytesScannedCutoffPerQuery=10737418240,PublishCloudWatchMetricsEnabled=true"
   ```
4. **Create the Glue database.** **Console path:** **Services → AWS Glue → Data Catalog → Databases → Add database → Name** `saa_d3_p3`. **CLI path:**
   ```bash
   aws glue create-database --database-input Name=$DB,Description="saa-d3-p3 lake" --tags Project=saa-d3-p3
   ```
5. **Verify:**
   ```bash
   aws s3api get-bucket-encryption --bucket $BUCKET --query "ServerSideEncryptionConfiguration.Rules[0]"
   # expected: SSEAlgorithm aws:kms, KMSMasterKeyID = your key ARN, BucketKeyEnabled true
   aws athena get-work-group --work-group $WG --query "WorkGroup.Configuration.[BytesScannedCutoffPerQuery,EnforceWorkGroupConfiguration]"
   # expected: [10737418240, true]
   aws s3api get-public-access-block --bucket $BUCKET --query PublicAccessBlockConfiguration   # expected: all four true
   aws s3api get-bucket-policy --bucket $BUCKET --query Policy --output text | grep -c SecureTransport   # expected: 1
   ```
6. Retry the cost-allocation-tag activation from milestone 0 step 4.

**Cost trap (billable):** the KMS key bills monthly (a scheduled deletion waits 7 to 30 days). S3 storage is small. Everything else here is free until used.

---

## Milestone 2: Create the stream and the producer

#### Why this matters, a concrete scenario
A Black Friday campaign multiplies click traffic by 30. A provisioned stream sized for the usual rate returns `ProvisionedThroughputExceededException`, and a naive producer drops those records silently, so the funnel report is quietly wrong. On-demand capacity absorbs the change without shard planning, and a producer that retries only the failed records loses nothing.

#### How it works
```
PutRecords(batch of up to 500 records) -> response.FailedRecordCount > 0
   -> retry ONLY the entries with ErrorCode, with exponential backoff and jitter
partition key = user_id  -> records for one user go to one shard, in order; many users spread across shards
on-demand stream: shard count (OpenShardCount) grows with traffic; read it from describe-stream-summary
metric WriteProvisionedThroughputExceeded > 0 means throttling happened (on a provisioned stream, or on-demand while it scales up)
```
Event shape: `{"event_id","user_id","session_id","page","country","event_time_ms","event_time"}`. At 200 events per second and 2,000 per second the volume is small (a few hundred bytes each), so on-demand will probably show few or no throttles. The throttle is forced in milestone 10 with a one-shard provisioned copy.

#### What changes
| File | What changes |
|---|---|
| `src/lake/producer.py` | `PutRecords` with a retry loop on failed entries, `--rate`, `--duration`, user ids `u00001..u05000`, pages from a list. Prints sent, retried, failed counts. |
| `README.md` | Table: rate, shard count (OpenShardCount), `WriteProvisionedThroughputExceeded`. |

#### Implementation checklist
1. **Create the stream (on-demand).** **Console path:** **Services → Kinesis → Data streams → Create data stream → Data stream name** `saa-d3-p3-clicks` **→ Capacity mode On-demand → Tags** `Project=saa-d3-p3` **→ Create data stream.** **CLI path:**
   ```bash
   aws kinesis create-stream --stream-name saa-d3-p3-clicks --stream-mode-details StreamMode=ON_DEMAND
   aws kinesis wait stream-exists --stream-name saa-d3-p3-clicks
   aws kinesis add-tags-to-stream --stream-name saa-d3-p3-clicks --tags Project=saa-d3-p3
   export KDS_ARN=$(aws kinesis describe-stream-summary --stream-name saa-d3-p3-clicks --query StreamDescriptionSummary.StreamARN --output text)
   ```
   Optionally encrypt the stream with the lake key: `aws kinesis start-stream-encryption --stream-name saa-d3-p3-clicks --encryption-type KMS --key-id alias/saa-d3-p3-lake` (then the consumers need `kms:Decrypt`, and the Firehose and Lambda roles must include it).
2. **Run the producer** at 200 events per second and then 2,000:
   ```bash
   uv run python -m lake.producer --stream saa-d3-p3-clicks --rate 200 --duration 120
   uv run python -m lake.producer --stream saa-d3-p3-clicks --rate 2000 --duration 120
   ```
3. **Verify** (DoD line 1) and record the numbers:
   ```bash
   aws kinesis describe-stream-summary --stream-name saa-d3-p3-clicks --query "StreamDescriptionSummary.[StreamModeDetails.StreamMode,OpenShardCount]"
   # expected: ["ON_DEMAND", <number>]
   aws cloudwatch get-metric-statistics --namespace AWS/Kinesis --metric-name WriteProvisionedThroughputExceeded \
     --dimensions Name=StreamName,Value=saa-d3-p3-clicks --start-time $(date -u -d '15 minutes ago' +%FT%TZ) --end-time $(date -u +%FT%TZ) --period 60 --statistics Sum
   ```

**Cost trap (billable):** an on-demand stream bills a stream-hour charge plus data charges while it exists. Delete it at the end of each session.

---

## Milestone 3: Deliver to the lake as Parquet

#### Why this matters, a concrete scenario
Analysts query JSON clickstream files line by line. Every query reads every field of every event, a day of data scans at full size, and a malformed record from a buggy app version breaks the whole load job at 3 a.m. Firehose with format conversion writes typed, columnar, compressed files in a date-partitioned layout, and sends the records it cannot convert to a separate prefix instead of failing.

#### How it works
```
Kinesis record (JSON) -> Firehose reads as a consumer -> validates against the Glue table "clicks" -> Parquet (Snappy) -> buffers 60 s or 64 MiB -> writes
   s3://BUCKET/curated/clicks/dt=2026-11-30/<file>.parquet          (dt = UTC date of arrival, not event time)
bad record (not JSON, or a field that fails conversion) -> s3://BUCKET/errors/clicks/<error-output-type>/dt=.../
Athena: Glue table "clicks" with partition projection on dt -> no crawler or MSCK REPAIR needed for new days
```
Facts to keep in mind. With Parquet conversion, the S3 buffer size range is 64 MiB to 128 MiB (default 128) and the interval range is 0 to 900 seconds. The first limit reached triggers delivery. The `timestamp` in a custom prefix uses the approximate arrival time of the oldest record in the object, which is arrival time and not event time. With conversion enabled, S3 compression on the delivery config must be `UNCOMPRESSED` because Parquet compression is set on the serializer.

#### What changes
| File | What changes |
|---|---|
| `scripts/clicks_table.json` | Glue `TableInput` for `clicks` (columns, Parquet SerDe, partition projection on `dt`). |
| `scripts/firehose_clicks.json` | `create-delivery-stream` input. |
| `README.md` | Notes on the prefix, partition choice, and what a bad record looks like in `errors/`. |

#### Implementation checklist
1. **Create the Glue table `clicks`.** **Console path:** **Services → AWS Glue → Data Catalog → Tables → Add table → Add table manually → Name** `clicks` **→ Database** `saa_d3_p3` **→ Table location** `s3://<bucket>/curated/clicks/` **→ Data format Parquet → Schema** (`event_id string, user_id string, session_id string, page string, country string, event_time_ms bigint, event_time string`) **→ Partition keys** `dt string`, then **Actions → Edit table → Table properties** and add the projection properties below. **CLI path:**
   ```bash
   cat > /tmp/clicks_table.json <<EOF
   {"Name":"clicks","TableType":"EXTERNAL_TABLE",
    "Parameters":{"classification":"parquet","projection.enabled":"true","projection.dt.type":"date",
      "projection.dt.format":"yyyy-MM-dd","projection.dt.range":"2026-11-01,NOW","projection.dt.interval":"1","projection.dt.interval.unit":"DAYS",
      "storage.location.template":"s3://${BUCKET}/curated/clicks/dt=\${dt}/"},
    "PartitionKeys":[{"Name":"dt","Type":"string"}],
    "StorageDescriptor":{"Location":"s3://${BUCKET}/curated/clicks/",
      "Columns":[{"Name":"event_id","Type":"string"},{"Name":"user_id","Type":"string"},{"Name":"session_id","Type":"string"},
                 {"Name":"page","Type":"string"},{"Name":"country","Type":"string"},{"Name":"event_time_ms","Type":"bigint"},{"Name":"event_time","Type":"string"}],
      "InputFormat":"org.apache.hadoop.hive.ql.io.parquet.MapredParquetInputFormat",
      "OutputFormat":"org.apache.hadoop.hive.ql.io.parquet.MapredParquetOutputFormat",
      "SerdeInfo":{"SerializationLibrary":"org.apache.hadoop.hive.ql.io.parquet.serde.ParquetHiveSerDe"}}}
   EOF
   aws glue create-table --database-name $DB --table-input file:///tmp/clicks_table.json
   ```
   (Start the projection range at a date on or before your first event. `NOW` is a documented partition-projection keyword for date ranges.)
2. **Create the Firehose IAM role.** **Console path:** **IAM → Roles → Create role → Custom trust policy** (principal `firehose.amazonaws.com`) **→ inline policy → Name** `saa-d3-p3-firehose-role`. **CLI path:**
   ```bash
   aws iam create-role --role-name saa-d3-p3-firehose-role --tags Key=Project,Value=saa-d3-p3 --assume-role-policy-document \
     '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"firehose.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
   cat > /tmp/firehose-policy.json <<EOF
   {"Version":"2012-10-17","Statement":[
    {"Effect":"Allow","Action":["kinesis:DescribeStream","kinesis:GetShardIterator","kinesis:GetRecords","kinesis:ListShards"],"Resource":"${KDS_ARN}"},
    {"Effect":"Allow","Action":["s3:AbortMultipartUpload","s3:GetBucketLocation","s3:GetObject","s3:ListBucket","s3:ListBucketMultipartUploads","s3:PutObject"],
     "Resource":["arn:aws:s3:::${BUCKET}","arn:aws:s3:::${BUCKET}/*"]},
    {"Effect":"Allow","Action":["glue:GetTable","glue:GetTableVersion","glue:GetTableVersions"],
     "Resource":["arn:aws:glue:ap-southeast-2:${ACCOUNT_ID}:catalog","arn:aws:glue:ap-southeast-2:${ACCOUNT_ID}:database/${DB}","arn:aws:glue:ap-southeast-2:${ACCOUNT_ID}:table/${DB}/clicks"]},
    {"Effect":"Allow","Action":["kms:GenerateDataKey","kms:Decrypt"],"Resource":"${KEY_ARN}"}]}
   EOF
   aws iam put-role-policy --role-name saa-d3-p3-firehose-role --policy-name firehose-access --policy-document file:///tmp/firehose-policy.json
   ```
3. **Create the Firehose stream** (source: the Kinesis stream, destination S3 with conversion, 60 s and 64 MiB). **Console path:** **Services → Amazon Data Firehose → Create Firehose stream → Source Amazon Kinesis Data Streams → Destination Amazon S3 → Source settings → Kinesis data stream** `saa-d3-p3-clicks` **→ Firehose stream name** `saa-d3-p3-clicks-to-parquet` **→ Transform and convert records → Enable record format conversion → Output format Apache Parquet → Schema: AWS Glue region** ap-southeast-2 **database** `saa_d3_p3` **table** `clicks` **→ Destination settings → S3 bucket** your bucket **→ S3 bucket prefix** `curated/clicks/dt=!{timestamp:yyyy-MM-dd}/` **→ S3 bucket error output prefix** `errors/clicks/!{firehose:error-output-type}/dt=!{timestamp:yyyy-MM-dd}/` **→ Buffer hints → Buffer size** 64 MiB **Buffer interval** 60 seconds **→ Advanced settings → Service access → Choose existing IAM role** `saa-d3-p3-firehose-role` **→ Tags** `Project=saa-d3-p3` **→ Create Firehose stream.** **CLI path:**
   ```bash
   cat > /tmp/firehose.json <<EOF
   {"DeliveryStreamName":"saa-d3-p3-clicks-to-parquet","DeliveryStreamType":"KinesisStreamAsSource",
    "KinesisStreamSourceConfiguration":{"KinesisStreamARN":"${KDS_ARN}","RoleARN":"arn:aws:iam::${ACCOUNT_ID}:role/saa-d3-p3-firehose-role"},
    "ExtendedS3DestinationConfiguration":{"RoleARN":"arn:aws:iam::${ACCOUNT_ID}:role/saa-d3-p3-firehose-role","BucketARN":"arn:aws:s3:::${BUCKET}",
      "Prefix":"curated/clicks/dt=!{timestamp:yyyy-MM-dd}/",
      "ErrorOutputPrefix":"errors/clicks/!{firehose:error-output-type}/dt=!{timestamp:yyyy-MM-dd}/",
      "BufferingHints":{"SizeInMBs":64,"IntervalInSeconds":60},"CompressionFormat":"UNCOMPRESSED",
      "EncryptionConfiguration":{"KMSEncryptionConfig":{"AWSKMSKeyARN":"${KEY_ARN}"}},
      "DataFormatConversionConfiguration":{"Enabled":true,
        "SchemaConfiguration":{"RoleARN":"arn:aws:iam::${ACCOUNT_ID}:role/saa-d3-p3-firehose-role","DatabaseName":"${DB}","TableName":"clicks","Region":"ap-southeast-2","VersionId":"LATEST"},
        "InputFormatConfiguration":{"Deserializer":{"OpenXJsonSerDe":{}}},
        "OutputFormatConfiguration":{"Serializer":{"ParquetSerDe":{"Compression":"SNAPPY"}}}}},
    "Tags":[{"Key":"Project","Value":"saa-d3-p3"}]}
   EOF
   aws firehose create-delivery-stream --cli-input-json file:///tmp/firehose.json
   aws firehose describe-delivery-stream --delivery-stream-name saa-d3-p3-clicks-to-parquet --query "DeliveryStreamDescription.DeliveryStreamStatus"
   ```
   Wait until `ACTIVE`. The IAM role may need a few seconds to propagate. If creation fails with an assume-role error, wait 15 seconds and retry.
4. **Send a malformed record and query.**
   ```bash
   aws kinesis put-record --stream-name saa-d3-p3-clicks --partition-key bad1 --cli-binary-format raw-in-base64-out --data 'this is not json'
   uv run python -m lake.producer --stream saa-d3-p3-clicks --rate 50 --duration 90
   sleep 90
   aws s3 ls s3://$BUCKET/errors/clicks/ --recursive | head
   aws s3 ls s3://$BUCKET/curated/clicks/ --recursive | head
   ```
   **Athena console path:** **Services → Athena → Query editor → Workgroup** `saa-d3-p3-wg` **→ Database** `saa_d3_p3` and run `SELECT max(event_time_ms), count(*) FROM clicks WHERE dt = date_format(current_date, '%Y-%m-%d');`. **CLI path:**
   ```bash
   QID=$(aws athena start-query-execution --work-group $WG --query-execution-context Database=$DB \
     --query-string "SELECT count(*), max(from_unixtime(event_time_ms/1000)) FROM clicks WHERE dt = date_format(current_date, '%Y-%m-%d')" --query QueryExecutionId --output text)
   sleep 5; aws athena get-query-results --query-execution-id $QID --query "ResultSet.Rows[].Data[].VarCharValue"
   ```
5. **Verify** (DoD line 3): the malformed record appears under `errors/clicks/` and delivery metrics show no stuck delivery:
   ```bash
   aws cloudwatch get-metric-statistics --namespace AWS/Firehose --metric-name DeliveryToS3.Success \
     --dimensions Name=DeliveryStreamName,Value=saa-d3-p3-clicks-to-parquet --start-time $(date -u -d '30 minutes ago' +%FT%TZ) --end-time $(date -u +%FT%TZ) --period 300 --statistics Average
   # expected: 1 (every delivery succeeded)
   ```

**Cost trap (billable):** Firehose bills per GB ingested, with an extra charge for format conversion. The S3 request charge rises with many small files. Delete the delivery stream at the end of each session.

---

## Milestone 4: Measure ingestion freshness

#### Why this matters, a concrete scenario
The product owner says "near real time". The data team set the buffer to 300 seconds to get big files, and the dashboard is five minutes behind. Nobody measured. A latency script that sends a tagged event and polls until Athena returns it turns "near real time" into a number you can compare across buffer settings, and shows the price in file count.

#### How it works
```
t0  latency.py sends event_id=probe-<uuid>, event_time_ms = now
t1  Kinesis stores it
t2  Firehose buffers until interval (or size) is reached, converts, writes the file
t3  Athena query sees the file (partition projection finds today's dt)
delay = first time the polling query returns the event - t0      (includes Athena's own query latency, a few seconds)

Settings compared: IntervalInSeconds = 0, 60, 300 ; SizeInMBs = 64 vs 128 (the allowed range with Parquet)
Why size barely matters here: 2,000 events/s x ~300 B = ~0.6 MB/s, so 60 s is ~36 MB and the interval fires long before 64 MiB.
At the "designed for 30x" rate (~18 MB/s) 64 MiB is reached in seconds, so size becomes the trigger and interval no longer matters.
Small-file problem: more frequent delivery = more, smaller files per hour = slower Athena queries and more S3 requests.
```
The guide asks to test "a larger and smaller buffer size". With Parquet conversion AWS documents a 64 to 128 MiB range, so "smaller" means 64 and "larger" means 128. The 5-second buffer for the small-files test in milestone 10 is an interval choice, which is valid.

#### What changes
| File | What changes |
|---|---|
| `scripts/latency.py` | Sends one tagged event, polls Athena every 5 s with a unique `event_id` filter, prints delay. `--runs N`. |
| `scripts/file_stats.py` | Lists files under `curated/clicks/dt=<today>/`, prints count, total MiB, average KiB per file per hour. |
| `README.md` | Table: interval, size, delay (median of 3 runs), files per hour, average file size. |

#### Implementation checklist
1. **Change buffer settings** between runs. **Console path:** **Services → Amazon Data Firehose → Firehose streams → saa-d3-p3-clicks-to-parquet → Configuration → Destination settings → Edit → Buffer hints** (size, interval) **→ Save changes.** **CLI path:**
   ```bash
   VID=$(aws firehose describe-delivery-stream --delivery-stream-name saa-d3-p3-clicks-to-parquet --query "DeliveryStreamDescription.VersionId" --output text)
   DID=$(aws firehose describe-delivery-stream --delivery-stream-name saa-d3-p3-clicks-to-parquet --query "DeliveryStreamDescription.Destinations[0].DestinationId" --output text)
   aws firehose update-destination --delivery-stream-name saa-d3-p3-clicks-to-parquet --current-delivery-stream-version-id $VID --destination-id $DID \
     --extended-s3-destination-update '{"BufferingHints":{"SizeInMBs":64,"IntervalInSeconds":300}}'
   ```
   Repeat for `IntervalInSeconds` 0, 60, 300 and `SizeInMBs` 64 and 128. If `IntervalInSeconds=0` is rejected with Parquet conversion enabled, record the error message in the README (AWS documents zero buffering as available for several destinations, and I did not confirm it for S3 with format conversion, risk R5).
2. **Run the latency script** three times per setting while a light producer runs (50 events per second):
   ```bash
   uv run python scripts/latency.py --workgroup $WG --runs 3
   uv run python scripts/file_stats.py --bucket $BUCKET
   ```
3. **Verify** (DoD line 2): at the 60 s setting an Athena query returns an event you sent less than two minutes earlier, and the README table holds a row per setting.
4. Choose the setting that meets the two-minute goal with the fewest small files, and write the reason.

---

## Milestone 5: Add the real-time reader

#### Why this matters, a concrete scenario
The operations screen must show page counts for the last five minutes. If it queries Athena, each refresh costs money and the data is a minute or more behind. A consumer that updates a small DynamoDB table within seconds gives the screen what it needs cheaply. A poison record, though, can block a shard: Lambda retries the same bad batch forever, and every later event on that shard is delayed until the record expires.

#### How it works
```
Kinesis shard -> Lambda event source mapping (batch 100, parallelization factor 1, window 1 s)
   handler: parse each record, count by (page, minute) in memory, then DynamoDB UpdateItem ADD cnt :n SET expires_at = :ttl
   bad JSON: log and skip (default), or FAIL_ON_BAD=true to demonstrate the failure path
failure path: batch fails -> bisect splits it in half and retries until the bad record is isolated
   after MaximumRetryAttempts (3) or MaximumRecordAgeInSeconds (3600) the record's metadata goes to the on-failure destination (SQS queue)
   Without a retry limit, the default is effectively unbounded retries and the on-failure destination is never reached.
Rolling 5-minute count = sum of the last five minute-buckets for a page (Query on pk=page, sk >= now-5min). Items expire with DynamoDB TTL.
```
Why a second Firehose reader (or this Lambda) costs the producer nothing extra: both read the same stream, and the producer writes each record once. Shared throughput limits apply per shard for classic consumers (2 MiB per second reads shared). **Enhanced fan-out** gives each registered consumer its own dedicated read throughput per shard. You would register one with `aws kinesis register-stream-consumer --stream-arn <arn> --consumer-name <name>` if several consumers each needed independent throughput (it is not created in this project and bills for data retrieval).

#### What changes
| File | What changes |
|---|---|
| `src/lake/consumer.py` | Lambda handler: aggregation, DynamoDB update, partial-failure policy. |
| `scripts/rolling.py` | Prints the top 10 pages by count in the last 5 minutes. |
| `scripts/ddb_delay.py` | Sends a probe event with a unique page `/probe/<uuid>` and polls DynamoDB until it appears, printing the delay. |
| `README.md` | Comparison table: lake delay (milestone 4) vs DynamoDB delay. |

#### Implementation checklist
1. **Create the DynamoDB table (with TTL).** **Console path:** **Services → DynamoDB → Tables → Create table → Name** `saa-d3-p3-page-counts` **→ Partition key** `page` (String) **→ Sort key** `minute` (Number) **→ Customize settings → Capacity mode On-demand → Tags** `Project=saa-d3-p3` **→ Create**, then **Table → Additional settings → Time to Live (TTL) → Turn on → TTL attribute** `expires_at`. **CLI path:**
   ```bash
   aws dynamodb create-table --table-name saa-d3-p3-page-counts \
     --attribute-definitions AttributeName=page,AttributeType=S AttributeName=minute,AttributeType=N \
     --key-schema AttributeName=page,KeyType=HASH AttributeName=minute,KeyType=RANGE --billing-mode PAY_PER_REQUEST --tags Key=Project,Value=saa-d3-p3
   aws dynamodb wait table-exists --table-name saa-d3-p3-page-counts
   aws dynamodb update-time-to-live --table-name saa-d3-p3-page-counts --time-to-live-specification Enabled=true,AttributeName=expires_at
   ```
2. **Create the failure destination queue.** **Console path:** **Services → SQS → Create queue → Standard → Name** `saa-d3-p3-counter-dlq`. **CLI path:**
   ```bash
   DLQ_URL=$(aws sqs create-queue --queue-name saa-d3-p3-counter-dlq --tags Project=saa-d3-p3 --query QueueUrl --output text)
   export DLQ_ARN=$(aws sqs get-queue-attributes --queue-url $DLQ_URL --attribute-names QueueArn --query Attributes.QueueArn --output text)
   ```
3. **Create the Lambda role and function.** **Console path:** **IAM → Roles → Create role → AWS service → Lambda →** policy `AWSLambdaKinesisExecutionRole` **→ Role name** `saa-d3-p3-counter-role`, then add an inline policy for `dynamodb:UpdateItem` on the table, `sqs:SendMessage` on the DLQ, and `kms:Decrypt` if the stream is encrypted. **Services → Lambda → Create function → Author from scratch → Name** `saa-d3-p3-click-counter` **→ Runtime Python 3.13 → Architecture arm64 → Existing role** `saa-d3-p3-counter-role` **→ Create**, upload the zip, **Configuration → Environment variables** `TABLE=saa-d3-p3-page-counts`. **CLI path:**
   ```bash
   aws iam create-role --role-name saa-d3-p3-counter-role --tags Key=Project,Value=saa-d3-p3 --assume-role-policy-document \
     '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
   aws iam attach-role-policy --role-name saa-d3-p3-counter-role --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaKinesisExecutionRole
   cat > /tmp/counter-policy.json <<EOF
   {"Version":"2012-10-17","Statement":[
    {"Effect":"Allow","Action":"dynamodb:UpdateItem","Resource":"arn:aws:dynamodb:ap-southeast-2:${ACCOUNT_ID}:table/saa-d3-p3-page-counts"},
    {"Effect":"Allow","Action":"sqs:SendMessage","Resource":"${DLQ_ARN}"}]}
   EOF
   aws iam put-role-policy --role-name saa-d3-p3-counter-role --policy-name counter-access --policy-document file:///tmp/counter-policy.json
   (cd src && zip -qr ../counter.zip lake/consumer.py)
   sleep 15
   aws lambda create-function --function-name saa-d3-p3-click-counter --runtime python3.13 --architectures arm64 --handler lake.consumer.handler \
     --zip-file fileb://counter.zip --timeout 30 --memory-size 256 --environment "Variables={TABLE=saa-d3-p3-page-counts}" \
     --role arn:aws:iam::${ACCOUNT_ID}:role/saa-d3-p3-counter-role --tags Project=saa-d3-p3
   ```
4. **Create the event source mapping.** **Console path:** **Services → Lambda → saa-d3-p3-click-counter → Configuration → Triggers → Add trigger → Kinesis → Kinesis stream** `saa-d3-p3-clicks` **→ Starting position Latest → Batch size** 100 **→ Batch window** 1 **→ Concurrent batches per shard** 1 **→ On-failure destination → SQS queue** `saa-d3-p3-counter-dlq` **→ Retry attempts** 3 **→ Maximum age of record** 3600 **→ Split batch on error** tick **→ Report batch item failures** tick **→ Add.** **CLI path:**
   ```bash
   aws lambda create-event-source-mapping --function-name saa-d3-p3-click-counter --event-source-arn $KDS_ARN --starting-position LATEST \
     --batch-size 100 --parallelization-factor 1 --maximum-batching-window-in-seconds 1 \
     --bisect-batch-on-function-error --maximum-retry-attempts 3 --maximum-record-age-in-seconds 3600 \
     --function-response-types ReportBatchItemFailures \
     --destination-config "{\"OnFailure\":{\"Destination\":\"${DLQ_ARN}\"}}"
   ```
5. **Verify** (DoD line 4):
   ```bash
   aws lambda list-event-source-mappings --function-name saa-d3-p3-click-counter \
     --query "EventSourceMappings[0].[State,BisectBatchOnFunctionError,MaximumRetryAttempts,DestinationConfig.OnFailure.Destination]"
   # expected: ["Enabled", true, 3, "<DLQ ARN>"]
   uv run python scripts/ddb_delay.py     # expected: delay of a few seconds, recorded in the README
   uv run python scripts/rolling.py       # expected: top pages with counts for the last 5 minutes
   ```
6. **Failure demo (optional, cheap):** set `FAIL_ON_BAD=true`, send the malformed record, and watch the batch bisect and a message appear in the DLQ queue with `aws sqs receive-message --queue-url $DLQ_URL`. Reset to skip mode afterwards.

**Cost trap:** Lambda and DynamoDB on-demand are cheap at this volume. Delete the mapping and function in the teardown.

---

## Milestone 6: Build the batch path

#### Why this matters, a concrete scenario
Every night an analyst opens a 2-million-row CSV in a spreadsheet. A bad row with a missing date silently breaks a pivot table. When the source system adds a `coupon_code` column on Thursday, last week's saved queries and a hard-coded schema fail. A pipeline that quarantines bad rows, converts to partitioned Parquet, processes only new files, and tolerates a new column removes all three problems.

#### How it works
```
Step A  gen_orders.py writes 3 daily CSV files (~2M rows each, a few bad rows with missing order_date, coupon_code column on day 3)
Step B  transfer_time.py: bytes x 8 / link speed.  Example: 1 GB over 1 Gbps ~ 8 s at line rate, over 10 Gbps ~ 0.8 s. Real transfers run below line rate, so show a column for an assumed 70% efficiency (an assumption you state, not an AWS number)
Step C  upload to s3://BUCKET/staging/orders/day=YYYY-MM-DD/orders.csv, then DataSync copies staging -> raw/orders/ (verified, incremental)
Step D  crawler (raw) builds the table orders_raw (CSV)
Step E  Glue job (bookmarks ON): for each new day prefix
          read CSV -> bad rows (order_date null or empty) -> errors/orders/ -> cast types -> write Parquet partitioned by order_date -> curated/orders/
Step F  crawler (curated) registers partitions and picks up the new column
Run 1 processes days 1 to 3. Add day 4 and run 2 processes only day 4 (bookmark).
```
Bookmarks work per `transformation_ctx` on sources read through Glue DynamicFrame APIs, so read each day prefix with its own `transformation_ctx`, then union with `unionByName(allowMissingColumns=True)` so day 3's extra column does not break days 1 and 2. A crawler combining files with different headers may create more than one table depending on its grouping policy. Keep `curated/orders/` as the single table definition and let the curated crawler add `coupon_code` (risk R6).

Lake Formation interaction (read before milestone 8): once the curated location is registered in hybrid mode, creating tables or partitions requires a data location permission for the principal. Run the first crawl and the first Glue job before registration if you want fewer moving parts, and grant `DATA_LOCATION_ACCESS` afterwards for repeat runs (milestone 8, step 3).

#### What changes
| File | What changes |
|---|---|
| `scripts/gen_orders.py` | Generates three days of CSV with `order_id,customer_id,customer_email,order_date,country,product_id,quantity,total,payment_method` (+ `coupon_code` on day 3). |
| `scripts/transfer_time.py` | Prints transfer time at 1 Gbps and 10 Gbps (line rate and your assumed efficiency). |
| `src/lake/orders_job.py` | Glue PySpark script (`GlueContext`, `Job.init`, per-day reads with `transformation_ctx`, filter, cast, write, `job.commit`). |
| `README.md` | Transfer-time table, bookmark proof (second run processes only new files), schema evolution note. |

#### Implementation checklist
1. Generate and calculate (no AWS resources):
   ```bash
   uv run python scripts/gen_orders.py --days 3 --rows 2000000 --out ./data
   du -sh ./data/*
   uv run python scripts/transfer_time.py --path ./data --efficiency 0.7
   ```
2. **Upload to staging** and **create the DataSync copy to `raw/orders/`.** First the IAM role. **Console path (role):** **IAM → Roles → Create role → Custom trust policy** (principal `datasync.amazonaws.com`) **→ inline S3 and KMS policy → Name** `saa-d3-p3-datasync-role`. **CLI path:**
   ```bash
   aws s3 cp ./data s3://$BUCKET/staging/orders/ --recursive
   aws iam create-role --role-name saa-d3-p3-datasync-role --tags Key=Project,Value=saa-d3-p3 --assume-role-policy-document \
     '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"datasync.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
   cat > /tmp/datasync-policy.json <<EOF
   {"Version":"2012-10-17","Statement":[
    {"Effect":"Allow","Action":["s3:GetBucketLocation","s3:ListBucket","s3:ListBucketMultipartUploads"],"Resource":"arn:aws:s3:::${BUCKET}"},
    {"Effect":"Allow","Action":["s3:AbortMultipartUpload","s3:DeleteObject","s3:GetObject","s3:ListMultipartUploadParts","s3:PutObject","s3:GetObjectTagging","s3:PutObjectTagging"],"Resource":"arn:aws:s3:::${BUCKET}/*"},
    {"Effect":"Allow","Action":["kms:GenerateDataKey","kms:Decrypt"],"Resource":"${KEY_ARN}"}]}
   EOF
   aws iam put-role-policy --role-name saa-d3-p3-datasync-role --policy-name datasync-s3 --policy-document file:///tmp/datasync-policy.json
   ```
   Now the locations and task. **Console path:** **Services → AWS DataSync → Tasks → Create task → Source location → Create a new location → Amazon S3 → Bucket** your bucket **→ Folder** `staging/orders` **→ IAM role** `saa-d3-p3-datasync-role` **→ Destination → Create a new location → Amazon S3 → Folder** `raw/orders` **→ same role → Task name** `saa-d3-p3-orders-copy` **→ Task mode Basic → Transfer only data that has changed → Verify only the data transferred → Create task → Start → Start with defaults.** **CLI path:**
   ```bash
   SRC=$(aws datasync create-location-s3 --s3-bucket-arn arn:aws:s3:::$BUCKET --subdirectory /staging/orders \
     --s3-config BucketAccessRoleArn=arn:aws:iam::${ACCOUNT_ID}:role/saa-d3-p3-datasync-role --tags Key=Project,Value=saa-d3-p3 --query LocationArn --output text)
   DST=$(aws datasync create-location-s3 --s3-bucket-arn arn:aws:s3:::$BUCKET --subdirectory /raw/orders \
     --s3-config BucketAccessRoleArn=arn:aws:iam::${ACCOUNT_ID}:role/saa-d3-p3-datasync-role --tags Key=Project,Value=saa-d3-p3 --query LocationArn --output text)
   TASK=$(aws datasync create-task --source-location-arn $SRC --destination-location-arn $DST --name saa-d3-p3-orders-copy \
     --options TransferMode=CHANGED,VerifyMode=ONLY_FILES_TRANSFERRED --tags Key=Project,Value=saa-d3-p3 --query TaskArn --output text)
   EXEC=$(aws datasync start-task-execution --task-arn $TASK --query TaskExecutionArn --output text)
   aws datasync describe-task-execution --task-execution-arn $EXEC --query "[Status,FilesTransferred,BytesTransferred]"
   # expected after a few minutes: ["SUCCESS", 3, <bytes>]
   ```
   Run the task a second time: expected `FilesTransferred` 0 (incremental). Compare the measured time with `transfer_time.py`.
3. **Create the Glue IAM role, the raw crawler, and the job script bucket object.** **Console path:** **IAM → Roles → Create role → AWS service → Glue →** policy `AWSGlueServiceRole` plus an inline policy for the bucket and the KMS key **→ Name** `saa-d3-p3-glue-role`. **Services → AWS Glue → Crawlers → Create crawler → Name** `saa-d3-p3-raw-orders-crawler` **→ Data source S3** `s3://<bucket>/raw/orders/` **→ IAM role** `saa-d3-p3-glue-role` **→ Target database** `saa_d3_p3` **→ Table name prefix** `raw_` **→ Schedule On demand → Create**, then **Run crawler**. **CLI path:**
   ```bash
   aws iam create-role --role-name saa-d3-p3-glue-role --tags Key=Project,Value=saa-d3-p3 --assume-role-policy-document \
     '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"glue.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
   aws iam attach-role-policy --role-name saa-d3-p3-glue-role --policy-arn arn:aws:iam::aws:policy/service-role/AWSGlueServiceRole
   cat > /tmp/glue-policy.json <<EOF
   {"Version":"2012-10-17","Statement":[
    {"Effect":"Allow","Action":["s3:GetObject","s3:PutObject","s3:DeleteObject","s3:ListBucket"],"Resource":["arn:aws:s3:::${BUCKET}","arn:aws:s3:::${BUCKET}/*"]},
    {"Effect":"Allow","Action":["kms:GenerateDataKey","kms:Decrypt"],"Resource":"${KEY_ARN}"}]}
   EOF
   aws iam put-role-policy --role-name saa-d3-p3-glue-role --policy-name lake-access --policy-document file:///tmp/glue-policy.json
   aws glue create-crawler --name saa-d3-p3-raw-orders-crawler --role saa-d3-p3-glue-role --database-name $DB --table-prefix raw_ \
     --targets "{\"S3Targets\":[{\"Path\":\"s3://${BUCKET}/raw/orders/\"}]}" --tags Project=saa-d3-p3
   aws glue start-crawler --name saa-d3-p3-raw-orders-crawler
   aws glue get-crawler --name saa-d3-p3-raw-orders-crawler --query "Crawler.[State,LastCrawl.Status]"
   ```
4. **Create and run the Glue ETL job.** **Console path:** **Services → AWS Glue → ETL jobs → Script editor → Spark → Upload script** `orders_job.py` **→ Job details → Name** `saa-d3-p3-orders-etl` **→ IAM role** `saa-d3-p3-glue-role` **→ Glue version** (latest 5.x, see risk R7) **→ Worker type G.1X → Requested number of workers 2 → Job bookmark Enable → Tags** `Project=saa-d3-p3` **→ Save → Run.** **CLI path:**
   ```bash
   aws s3 cp src/lake/orders_job.py s3://$BUCKET/glue-scripts/orders_job.py
   aws glue create-job --name saa-d3-p3-orders-etl --role saa-d3-p3-glue-role --glue-version 5.1 --worker-type G.1X --number-of-workers 2 \
     --command Name=glueetl,ScriptLocation=s3://$BUCKET/glue-scripts/orders_job.py,PythonVersion=3 \
     --default-arguments "{\"--job-bookmark-option\":\"job-bookmark-enable\",\"--TempDir\":\"s3://${BUCKET}/glue-temp/\",\"--bucket\":\"${BUCKET}\",\"--enable-metrics\":\"true\"}" \
     --tags Project=saa-d3-p3
   RUN=$(aws glue start-job-run --job-name saa-d3-p3-orders-etl --query JobRunId --output text)
   aws glue get-job-run --job-name saa-d3-p3-orders-etl --run-id $RUN --query "JobRun.[JobRunState,ExecutionTime,DPUSeconds]"
   ```
   If `--glue-version 5.1` is not accepted in your CLI version, use `5.0`. Record `DPUSeconds` as the cost input.
5. **Create the curated crawler and add the new column.**
   ```bash
   aws glue create-crawler --name saa-d3-p3-curated-orders-crawler --role saa-d3-p3-glue-role --database-name $DB \
     --targets "{\"S3Targets\":[{\"Path\":\"s3://${BUCKET}/curated/orders/\"}]}" \
     --schema-change-policy UpdateBehavior=UPDATE_IN_DATABASE,DeleteBehavior=LOG --tags Project=saa-d3-p3
   aws glue start-crawler --name saa-d3-p3-curated-orders-crawler
   ```
   **Console path:** **AWS Glue → Crawlers → Create crawler** (same fields, target `s3://<bucket>/curated/orders/`, **Output and scheduling → Table name** `orders`, **Update in the database**). The table should be named `orders` (set `--table-prefix` empty, the crawler names it after the folder `orders`).
6. **Verify** (DoD line 5):
   ```bash
   aws s3 ls s3://$BUCKET/curated/orders/ | head ; aws s3 ls s3://$BUCKET/errors/orders/ --recursive | head
   # expected: order_date=... partitions; bad rows under errors/orders/
   # bookmark proof: upload day 4, rerun the job, then compare processed rows
   aws glue get-job-run --job-name saa-d3-p3-orders-etl --run-id <SECOND_RUN> --query "JobRun.[JobRunState,DPUSeconds]"
   # an Athena query written BEFORE the new column existed still succeeds after the crawler adds coupon_code
   ```

**Cost trap (billable):** Glue bills per DPU-hour with a one-minute minimum per run, crawlers also bill per DPU-hour. DataSync bills per GB copied. Do not leave scheduled triggers on.

---

## Milestone 7: Compare three conversion methods

#### Why this matters, a concrete scenario
The team debates Glue vs Athena vs "just a script". Each has a cost and a failure mode: Glue has startup overhead and a per-run minimum, Athena CTAS bills by bytes scanned, a script bills your own compute and runs out of memory at 100 GB. A table of elapsed time, cost, and file size, from the same input, ends the debate and gives you the exam reasoning.

#### How it works
```
Input: the same 2 days of order CSV in raw/orders/ (day 1 and 2, bad rows removed in every method)
(1) Glue job        : DPU-seconds x price       -> consumption/compare/glue/
(2) Athena CTAS     : bytes scanned x US$5/TB   -> consumption/compare/ctas/
(3) pyarrow script  : your machine's time and CPU, writes with pyarrow.dataset.write_dataset(partitioning=["order_date"])
Compare: elapsed time, cost, number of output files, average file size, compression.
```
CTAS example (the destination folder must be empty):
```sql
CREATE TABLE orders_ctas WITH (format='PARQUET', parquet_compression='SNAPPY',
  partitioned_by=ARRAY['order_date'], external_location='s3://BUCKET/consumption/compare/ctas/') AS
SELECT order_id, customer_id, customer_email, country, product_id, CAST(quantity AS integer) AS quantity,
       CAST(total AS double) AS total, payment_method, CAST(order_date AS date) AS order_date
FROM raw_orders WHERE order_date IS NOT NULL AND order_date <> '';
```
CTAS writes up to 100 partitions per query, which is plenty for three days. The decision to record: **nightly job**, Glue (bookmarks, schema evolution, scheduling, no servers). **One-off**, Athena CTAS (no code, no cluster). **Small or file-by-file jobs**, a script or Lambda. **EMR** is the answer when the question says Spark tuning, custom libraries, or large persistent clusters. EMR is not built here, so write its reasoning in the README and name when you would switch.

#### What changes
| File | What changes |
|---|---|
| `src/lake/queries.py` | Helper to run Athena SQL, wait, and return `DataScannedInBytes` and run time. |
| `scripts/convert_pyarrow.py` | Reads the CSV with `pyarrow.csv`, filters, casts, writes partitioned Parquet to a local folder, then uploads it to `consumption/compare/pyarrow/`. |
| `README.md` | Conversion comparison table and the two decisions. |

#### Implementation checklist
1. **Glue run:** use milestone 6's job with output redirected through the `--output_prefix` argument to `consumption/compare/glue/` (add the argument to `orders_job.py`), or reuse the run you already have and note that.
2. **Athena CTAS run:**
   ```bash
   QID=$(aws athena start-query-execution --work-group $WG --query-execution-context Database=$DB --query-string file://scripts/ctas_orders.sql --query QueryExecutionId --output text)
   aws athena get-query-execution --query-execution-id $QID --query "QueryExecution.[Status.State,Statistics.DataScannedInBytes,Statistics.TotalExecutionTimeInMillis]"
   ```
   **Console path:** **Athena → Query editor → workgroup `saa-d3-p3-wg`** and paste the statement. Results show data scanned under the query stats.
3. **pyarrow run:** `uv run python scripts/convert_pyarrow.py --input ./data --out ./out_pyarrow && aws s3 cp ./out_pyarrow s3://$BUCKET/consumption/compare/pyarrow/ --recursive`.
4. **Collect sizes:** `aws s3 ls s3://$BUCKET/consumption/compare/ --recursive --human-readable --summarize`.
5. **Verify** (DoD line 6, first table): the README has one row per method with time, cost, file count, and size.

**Cost trap:** Athena bills per TB scanned with a 10 MB minimum per query, and Glue per DPU-hour. The comparison data is small.

---

## Milestone 8: Secure the columns with Lake Formation

#### Why this matters, a concrete scenario
Marketing needs order data for campaigns, and policy says they must never see customer emails. Without Lake Formation you copy the table without the column for every team, the copies drift, and someone eventually points a tool at the original. Column permissions hide the column in the single shared table, and tags make the rule apply to new tables automatically.

#### How it works
```
Hybrid access mode: the S3 location is registered with Lake Formation, but only principals you OPT IN use Lake Formation permissions.
Everyone else keeps using IAM and S3 permissions, so nothing existing breaks.
Opted-in principals need BOTH IAM permissions (for the Glue/Athena API calls) and Lake Formation permissions (for the data).

LF-tag: sensitivity = {pii, public}
   database saa_d3_p3        : sensitivity=public     (tables and columns inherit)
   orders.customer_email     : sensitivity=pii        (overrides the inherited value for that one column)
grant to saa-d3-p3-analyst-role: SELECT on resources matching sensitivity=public   (LF-tag policy, TABLE)
opt in the analyst role (after granting).  Engineer role: not opted in, keeps IAM/S3 access, sees all columns.

Result: analyst SELECT * -> no customer_email column; SELECT customer_email -> COLUMN_NOT_FOUND / access error.
A new table with an email column: tag that column pii. No new grant is needed, the existing LF-tag policy already covers it.
```
Two traps. The registration role needs permission on the KMS key (a custom role with `kms:Decrypt` and `kms:GenerateDataKey` on the key is simplest, and AWS recommends a custom role over the service-linked role). And in hybrid mode, creating tables or partitions in the registered location needs a data-location permission, so crawlers, the Glue job, and your CTAS runner need `DATA_LOCATION_ACCESS` on `curated/`.

#### What changes
| File | What changes |
|---|---|
| `scripts/lf_setup.py` | Boto3 script: admin settings, tags, grants, opt-ins. Idempotent where possible. |
| `scripts/lf_test.py` | Assumes the analyst and engineer roles with STS, runs Athena queries, prints columns and results. |
| `README.md` | Test transcript showing both roles, and the second table result. |

#### Implementation checklist
1. **Create the two test roles and the registration role.** **Console path:** **IAM → Roles → Create role → Custom trust policy** (principal: your account root, so IAM users or roles with `sts:AssumeRole` permission can assume them) for `saa-d3-p3-analyst-role` (permissions: Athena on workgroup `saa-d3-p3-wg`, `glue:Get*` on the database and tables, `lakeformation:GetDataAccess`, `s3:GetObject/PutObject/GetBucketLocation/ListBucket` only on `athena-results/`, `kms` on the key for results, **no S3 permission on `curated/`**) and `saa-d3-p3-engineer-role` (same plus `s3:GetObject` and `s3:ListBucket` on `curated/` and `errors/`, `glue:*Table`/`*Partition` on the database). The registration role `saa-d3-p3-lf-register-role` trusts `lakeformation.amazonaws.com` and has S3 read/write on `curated/*`, `s3:ListBucket`, and the KMS permissions. **CLI path:**
   ```bash
   TRUST_ACCOUNT="{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Principal\":{\"AWS\":\"arn:aws:iam::${ACCOUNT_ID}:root\"},\"Action\":\"sts:AssumeRole\"}]}"
   aws iam create-role --role-name saa-d3-p3-analyst-role  --assume-role-policy-document "$TRUST_ACCOUNT" --tags Key=Project,Value=saa-d3-p3
   aws iam create-role --role-name saa-d3-p3-engineer-role --assume-role-policy-document "$TRUST_ACCOUNT" --tags Key=Project,Value=saa-d3-p3
   aws iam create-role --role-name saa-d3-p3-lf-register-role --tags Key=Project,Value=saa-d3-p3 --assume-role-policy-document \
     '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lakeformation.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
   # attach inline policies per the lists above (analyst: NO s3 on curated/)
   ```
   Write the three inline policies in `scripts/iam/*.json` following the permission lists in the console path.
2. **Make yourself a Lake Formation administrator** without removing existing admins. **Console path:** **Services → Lake Formation → Administration → Administrative roles and tasks → Data lake administrators → Add → select your IAM user or role → Confirm.** **CLI path:**
   ```bash
   aws lakeformation get-data-lake-settings --query DataLakeSettings > /tmp/dls.json
   python3 - <<'EOF'
   import json, subprocess
   s = json.load(open("/tmp/dls.json"))
   me = subprocess.check_output(["aws","sts","get-caller-identity","--query","Arn","--output","text"]).decode().strip()
   # note: if you run as an assumed role, use the role ARN, not the session ARN
   admins = s.get("DataLakeAdmins", [])
   if all(a["DataLakePrincipalIdentifier"] != me for a in admins):
       admins.append({"DataLakePrincipalIdentifier": me})
   s["DataLakeAdmins"] = admins
   json.dump(s, open("/tmp/dls-new.json", "w"))
   EOF
   aws lakeformation put-data-lake-settings --data-lake-settings file:///tmp/dls-new.json
   ```
   Record whether you were already an admin, because teardown must not remove admins that existed before.
3. **Register `curated/` in hybrid access mode and grant data-location access.** **Console path:** **Lake Formation → Administration → Data lake locations → Register location → Amazon S3 path** `s3://<bucket>/curated` **→ IAM role** `saa-d3-p3-lf-register-role` **→ Permission mode Hybrid access mode → Register location.** **CLI path:**
   ```bash
   aws lakeformation register-resource --resource-arn arn:aws:s3:::$BUCKET/curated --role-arn arn:aws:iam::${ACCOUNT_ID}:role/saa-d3-p3-lf-register-role --hybrid-access-enabled
   for R in saa-d3-p3-glue-role saa-d3-p3-engineer-role; do
     aws lakeformation grant-permissions --principal DataLakePrincipalIdentifier=arn:aws:iam::${ACCOUNT_ID}:role/$R \
       --resource "{\"DataLocation\":{\"ResourceArn\":\"arn:aws:s3:::${BUCKET}/curated\"}}" --permissions DATA_LOCATION_ACCESS
   done
   ```
   Also grant your own admin identity `DATA_LOCATION_ACCESS` if you run CTAS or crawlers as yourself.
4. **Create the LF-tag and attach it.** **Console path:** **Lake Formation → Permissions → LF-Tags and permissions → Add LF-tag → Key** `sensitivity` **→ Values** `public, pii`. Then **Data Catalog → Databases → saa_d3_p3 → Actions → Edit LF-Tags → Assign new LF-Tag → sensitivity = public**, and **Data Catalog → Tables → orders → Schema → customer_email → Edit LF-Tags → sensitivity = pii.** **CLI path:**
   ```bash
   aws lakeformation create-lf-tag --tag-key sensitivity --tag-values public pii
   aws lakeformation add-lf-tags-to-resource --resource "{\"Database\":{\"Name\":\"${DB}\"}}" --lf-tags TagKey=sensitivity,TagValues=public
   aws lakeformation add-lf-tags-to-resource --resource "{\"TableWithColumns\":{\"DatabaseName\":\"${DB}\",\"Name\":\"orders\",\"ColumnNames\":[\"customer_email\"]}}" \
     --lf-tags TagKey=sensitivity,TagValues=pii
   aws lakeformation get-resource-lf-tags --resource "{\"TableWithColumns\":{\"DatabaseName\":\"${DB}\",\"Name\":\"orders\",\"ColumnNames\":[\"customer_email\"]}}" --show-assigned-lf-tags
   # expected: customer_email carries sensitivity=pii, other columns inherit sensitivity=public
   ```
5. **Grant the analyst `SELECT` on the `public` tag, then opt in.** **Console path:** **Lake Formation → Permissions → Data permissions → Grant → IAM users and roles** `saa-d3-p3-analyst-role` **→ Resources matched by LF-Tags → Add LF-Tag → Key** `sensitivity` **Values** `public` **→ Database permissions** Describe **→ Table permissions** Select, Describe **→ Grant.** Then **Lake Formation → Permissions → Hybrid access mode → Add → select database `saa_d3_p3` and tables → principal `saa-d3-p3-analyst-role` → Add.** **CLI path:**
   ```bash
   cat > /tmp/grant-db.json <<'EOF'
   {"LFTagPolicy":{"ResourceType":"DATABASE","Expression":[{"TagKey":"sensitivity","TagValues":["public"]}]}}
   EOF
   cat > /tmp/grant-tbl.json <<'EOF'
   {"LFTagPolicy":{"ResourceType":"TABLE","Expression":[{"TagKey":"sensitivity","TagValues":["public"]}]}}
   EOF
   P=DataLakePrincipalIdentifier=arn:aws:iam::${ACCOUNT_ID}:role/saa-d3-p3-analyst-role
   aws lakeformation grant-permissions --principal $P --resource file:///tmp/grant-db.json --permissions DESCRIBE
   aws lakeformation grant-permissions --principal $P --resource file:///tmp/grant-tbl.json --permissions SELECT DESCRIBE
   aws lakeformation create-lake-formation-opt-in --principal $P --resource "{\"Database\":{\"Name\":\"${DB}\"}}"
   aws lakeformation create-lake-formation-opt-in --principal $P --resource "{\"Table\":{\"DatabaseName\":\"${DB}\",\"TableWildcard\":{}}}"
   aws lakeformation list-lake-formation-opt-ins --query "LakeFormationOptInsInfoList[].[Principal.DataLakePrincipalIdentifier,Resource]"
   ```
   AWS documents that, with LF-tags, you grant first and opt in as a subsequent step. Whether you need both the database and the table-wildcard opt-in is the part to confirm by testing (risk R1).
6. **Prove it** as each role:
   ```bash
   # lf_test.py assumes the role, then runs these in workgroup saa-d3-p3-wg
   #   SELECT * FROM orders LIMIT 5                       analyst: no customer_email column. engineer: has it
   #   SELECT customer_email FROM orders LIMIT 1          analyst: fails. engineer: succeeds
   uv run python scripts/lf_test.py --role saa-d3-p3-analyst-role
   uv run python scripts/lf_test.py --role saa-d3-p3-engineer-role
   ```
7. **Second table, no new grant.** Create `customers` (CTAS from `orders`, columns `customer_id, customer_email, country`) under `curated/customers/` as the engineer or admin, tag `customers.customer_email` as `sensitivity=pii`, then run `SELECT * FROM customers LIMIT 5` as the analyst. Expected: no `customer_email` column, with no new `grant-permissions` call.

**Cost:** Lake Formation itself has no separate charge. The risk is operational: hybrid mode changes access checks for opted-in principals.

---

## Milestone 9: Measure cost and build the dashboard

#### Why this matters, a concrete scenario
Finance asks "what does this platform cost per day, and what does one dashboard refresh cost?". Without numbers you guess. A dashboard on direct query fires Athena queries every time someone opens or filters it. With 50 viewers that is hundreds of scans a day. SPICE imports once and serves viewers from memory.

#### How it works
```
Same three queries on CSV and on Parquet:
  Q1 daily orders by country                 (orders)
  Q2 funnel: page_view -> order, by day      (clicks join orders on user_id = customer_id)
  Q3 top pages by hour                       (clicks)
For each: bytes scanned, run time, cost = bytes / 1 TB x US$5 (10 MB minimum per query). Expect at least a 5x reduction in bytes scanned for Parquet.
CSV baselines: orders_raw (raw CSV) and clicks_csv (an unpartitioned CSV copy made by CTAS with format='TEXTFILE'), so both baselines are uncompressed row formats.

Dashboard:  direct query -> every load of the dashboard runs one Athena query per visual
            SPICE        -> Athena runs at refresh time only, viewers read the imported data
Count queries: list Athena query executions in the workgroup (or the CloudWatch workgroup metrics) before and after one dashboard load, and before and after one refresh.
```
cost_report.py calls the Cost Explorer API grouped by service, filtered on the tag `Project=saa-d3-p3`. Cost Explorer API requests are charged per request (check the pricing page, it is small), and the tag filter returns data only after the tag is active (up to 24 hours plus up to 24 hours, see milestone 0). If the tag is not active yet, the script falls back to grouping by service for the day and prints a warning, and the README says so.

#### What changes
| File | What changes |
|---|---|
| `src/lake/queries.py` | The three queries for both formats, with `DataScannedInBytes` and run time collected. |
| `scripts/cost_report.py` | `ce.get_cost_and_usage` grouped by `SERVICE`, filter on the `Project` tag, prints Kinesis, Firehose, Glue, Athena, S3, Lambda for the day. |
| `scripts/chart.py` | Fallback: renders a chart from an Athena result (matplotlib, PNG). |
| `README.md` | Table: query, format, bytes scanned, seconds, cost. Dashboard query counts. |

#### Implementation checklist
1. **Make the CSV baseline for clicks** (CTAS to TEXTFILE) and run the three queries on both formats:
   ```sql
   CREATE TABLE clicks_csv WITH (format='TEXTFILE', field_delimiter=',', external_location='s3://BUCKET/consumption/clicks_csv/') AS
   SELECT event_id, user_id, session_id, page, country, event_time_ms, event_time, dt FROM clicks;
   ```
   (Run as the engineer or admin. The `consumption/` prefix is outside the registered `curated/` location.) Collect bytes scanned through `get-query-execution` as in milestone 7.
2. **Create the dashboard (Quick), or use the fallback.**
   **Console path (Quick):** **Services → Quick** (the console may still show QuickSight) **→ Sign up** (choose edition and Region, Sydney if offered, notification email) **→ Manage account → Security & permissions → Quick access to AWS services → Manage → tick Amazon Athena and Amazon S3 (your bucket) → Save**, then **Datasets → New dataset → Athena → Data source name** `saa-d3-p3-athena` **→ Athena workgroup** `saa-d3-p3-wg` **→ Create data source → pick database `saa_d3_p3` and table `orders` → Select → Directly query your data → Visualize**, build 2 or 3 visuals, **Publish dashboard**. For SPICE: **Datasets → (dataset) → Edit dataset → Query mode SPICE → Save & publish**, then **Refresh now**.
   **CLI path:** the Quick API can create the data source and dataset. The dashboard visuals have no practical short CLI form (a dashboard needs a full definition document), so the console is the realistic path for the visuals:
   ```bash
   aws quicksight create-data-source --aws-account-id $ACCOUNT_ID --data-source-id saa-d3-p3-athena --name saa-d3-p3-athena --type ATHENA \
     --data-source-parameters "AthenaParameters={WorkGroup=${WG}}" --tags Key=Project,Value=saa-d3-p3
   ```
   (Quick subscription creation also has an API, `aws quicksight create-account-subscription`, whose required fields and edition names depend on the current Quick console. Use the console. See risk R3.)
   **Fallback if D7 = chart script:** `uv run python scripts/chart.py --workgroup $WG --query orders_by_country` writes `chart.png`.
3. **Count the Athena queries** a dashboard load and a SPICE refresh cause:
   ```bash
   aws athena list-query-executions --work-group $WG --max-results 50 --query "QueryExecutionIds | length(@)"
   # run before and after the action and subtract
   ```
4. **Cost report:**
   ```bash
   uv run python scripts/cost_report.py --date $(date -u +%F)
   # equivalent CLI:
   aws ce get-cost-and-usage --time-period Start=$(date -u -d yesterday +%F),End=$(date -u +%F) --granularity DAILY --metrics UnblendedCost \
     --group-by Type=DIMENSION,Key=SERVICE --filter '{"Tags":{"Key":"Project","Values":["saa-d3-p3"]}}'
   ```
5. **Verify** (DoD line 6 second table and line 8): a README table with at least a 5x bytes-scanned reduction for Parquet over CSV on the same query, and `cost_report.py` prints the day's cost by service.

**Cost trap (billable):** Amazon Quick bills per user (and per session or capacity depending on edition), and a subscription keeps billing until you delete it. Athena bills per scan. Check the Quick pricing page and any trial before subscribing, and delete the subscription at teardown if you do not keep it.

---

## Milestone 10: Break it, then tear it down

#### Why this matters, a concrete scenario
Two incidents you will meet in production: a traffic spike that throttles a stream sized too small (records silently lost if the producer does not retry), and a "fast delivery" setting that makes thousands of 50 KB files so every query takes ten times longer. Reproduce each on purpose, measure it, fix it, and you will recognise both from the symptoms in the exam.

#### How it works
```
Throttle test:  create saa-d3-p3-clicks-throttle (PROVISIONED, 1 shard = 1 MiB/s or 1,000 records/s write limit)
                producer at 2,000 events/s -> WriteProvisionedThroughputExceeded > 0, producer retries or drops (compare with and without retry)
                fix: on-demand mode, or more shards
Small files:    set Firehose IntervalInSeconds=5 for ~20 minutes -> hundreds of tiny Parquet files
                measure Athena time on the same query vs the 60 s layout
                fix: compaction, an Athena CTAS (or INSERT INTO) rewriting the day into fewer, larger files, or a Glue job; then restore a sensible buffer
Scan limit:     second workgroup with a 10 MB cutoff; run a query on the raw CSV -> "Bytes scanned limit was exceeded"
```
The guide says to switch a copy of the stream to provisioned mode. A mode switch on one stream is limited in how often it can be done, so this plan creates a separate small stream in provisioned mode, which is cleaner and removes the risk of leaving the main stream in the wrong mode.

#### What changes
| File | What changes |
|---|---|
| `scripts/throttle_test.sh` / producer flags | Produces to the provisioned stream, with and without `--no-retry`. |
| `README.md` | Failure test log, small-file timing, scan limit error text, final teardown confirmation. |

#### Implementation checklist
1. **Throttle test.** **Console path:** **Kinesis → Data streams → Create data stream → Name** `saa-d3-p3-clicks-throttle` **→ Capacity mode Provisioned → Provisioned shards** 1. **CLI path:**
   ```bash
   aws kinesis create-stream --stream-name saa-d3-p3-clicks-throttle --shard-count 1 --stream-mode-details StreamMode=PROVISIONED
   aws kinesis wait stream-exists --stream-name saa-d3-p3-clicks-throttle
   uv run python -m lake.producer --stream saa-d3-p3-clicks-throttle --rate 2000 --duration 60 --no-retry
   aws cloudwatch get-metric-statistics --namespace AWS/Kinesis --metric-name WriteProvisionedThroughputExceeded --dimensions Name=StreamName,Value=saa-d3-p3-clicks-throttle \
     --start-time $(date -u -d '10 minutes ago' +%FT%TZ) --end-time $(date -u +%FT%TZ) --period 60 --statistics Sum
   # expected: Sum > 0. Then rerun with retries, and with --stream saa-d3-p3-clicks (on-demand) to see the fix
   aws kinesis delete-stream --stream-name saa-d3-p3-clicks-throttle
   ```
2. **Small-files problem.** Update Firehose to `IntervalInSeconds=5` (milestone 4 step 1 command), run the producer for about 20 minutes, then compare:
   ```bash
   uv run python scripts/file_stats.py --bucket $BUCKET
   # run the same Athena query on the 5 s layout and on the compacted layout, compare run time and bytes
   ```
   **Compaction.** **Console path:** **Athena → Query editor →** CTAS or `INSERT INTO` into a compacted table in `consumption/clicks_compacted/`. **CLI path:** run the CTAS through `aws athena start-query-execution` with `bucketed_by`/`bucket_count` or a single partition, then compare file counts. Restore the 60 s buffer.
3. **Scan limit demo.** **Console path:** **Athena → Workgroups → Create workgroup** `saa-d3-p3-wg-limit` with a data scanned limit of 10 MB. **CLI path:**
   ```bash
   aws athena create-work-group --name saa-d3-p3-wg-limit --tags Key=Project,Value=saa-d3-p3 --configuration \
     "ResultConfiguration={OutputLocation=s3://${BUCKET}/athena-results/,EncryptionConfiguration={EncryptionOption=SSE_KMS,KmsKey=${KEY_ARN}}},EnforceWorkGroupConfiguration=true,BytesScannedCutoffPerQuery=10485760"
   QID=$(aws athena start-query-execution --work-group saa-d3-p3-wg-limit --query-execution-context Database=$DB --query-string "SELECT * FROM raw_orders" --query QueryExecutionId --output text)
   sleep 20; aws athena get-query-execution --query-execution-id $QID --query "QueryExecution.Status.[State,StateChangeReason]"
   # expected: ["CANCELLED" or "FAILED", "...Bytes scanned limit was exceeded"]
   ```
   The 10 GB limit on the main workgroup is not reachable with a few hundred MB of test data, so this second workgroup (limit 10 MB, the documented minimum) shows the same mechanism. The workshop's DoD asks to "run one deliberately and show the error", which this satisfies. Note that Athena still charges for the data scanned before cancelling.
4. **Teardown** in the guide's order (full commands in section 5). End with `aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=saa-d3-p3 --region ap-southeast-2`.
5. **Codify (if D2 = CDK).** Write the stacks, `cdk deploy --all`, run a 2-minute smoke test (producer, one latency run, one Glue run on one day), then `cdk destroy --all`. Keep the Lake Formation stack separate.

---

## 4. Definition of done (checkable)

| # | Check | Command | Expected |
|---|---|---|---|
| 1 | Stream mode | `aws kinesis describe-stream-summary --stream-name saa-d3-p3-clicks` | `ON_DEMAND`. README records shard count at 200 and 2,000 events/s |
| 2 | Freshness | Athena query on `clicks`, `scripts/latency.py` | returns an event sent less than 2 minutes earlier. Delay printed per buffer setting tried |
| 3 | Bad record | `aws s3 ls s3://$BUCKET/errors/clicks/ --recursive` | malformed record present. Firehose delivery metrics show no stuck delivery |
| 4 | Real-time consumer | `aws lambda list-event-source-mappings --function-name saa-d3-p3-click-counter` and `scripts/ddb_delay.py` | DynamoDB updated within a few seconds (measured). Bisect on error true and a failure destination set |
| 5 | Batch path | `aws s3 ls s3://$BUCKET/curated/orders/`, `.../errors/orders/`, second Glue run, pre-existing query | partitioned Parquet, bad rows in `errors/orders/`, second run processes only new files, an old query still succeeds after the crawler adds `coupon_code` |
| 6 | Comparison tables | README | Glue vs CTAS vs pyarrow table, and CSV vs Parquet bytes scanned and cost with at least a 5x reduction |
| 7 | Column security | `scripts/lf_test.py` for both roles, plus the second table | analyst: `SELECT * FROM orders LIMIT 5` has no `customer_email`, explicit query fails. Engineer: column present. A second tagged table obeys the same rule |
| 8 | Guardrails and cost | scan-limit query, `scripts/cost_report.py` | over-limit query cancelled with the error, daily cost by service printed |
| 9 | Tests and teardown | `uv run pytest` (if D8 = yes), `aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=saa-d3-p3 --region ap-southeast-2` | tests pass, nothing that bills remains |

---

## 5. Cost and teardown

### Expected spend
A few focused sessions of 2 to 3 hours with the streaming resources deleted between them should cost a small number of US dollars, mostly from Glue runs, Kinesis and Firehose data volume, and Athena scans. The main risk is leaving the stream, a Quick subscription, or an unlimited Athena workgroup running. I have not put dollar figures here because prices change. Fill them from the pricing pages and from `cost_report.py`.

### Cost traps

| Trap | Why | Guard |
|---|---|---|
| Kinesis on-demand stream | Stream-hour charge plus data charges while it exists | Delete at session end |
| Firehose | Per GB ingested, extra for format conversion (and dynamic partitioning, not used) | Delete the delivery stream at session end |
| Glue | Per DPU-hour, one-minute minimum per run, crawlers also bill | No schedules. Check job runs list |
| **Athena** | US$5 per TB scanned (10 MB minimum per query) | Workgroup limit from milestone 1, partitioned Parquet, never `SELECT *` on raw |
| **Amazon Quick** (expensive if forgotten) | Per-user billing and a subscription that persists | Check pricing and trial first, delete the subscription at the end |
| KMS key | Monthly charge, deletion waits 7 to 30 days | Schedule deletion at the end (minimum waiting period) |
| S3 requests | Many small Firehose files raise request charges | Sensible buffer, compaction |
| DataSync | Per GB copied | Small test data |
| Lambda, DynamoDB, SQS | Small at this volume | Delete at teardown |
| **EMR clusters, Redshift (provisioned), OpenSearch domains, Transfer Family, NAT gateway, Global Accelerator** | Billed hourly or per capacity while they exist | **Not used in this plan.** If you add one for comparison, use the serverless variant and delete it the same day |
| Lake Formation | No separate charge | Hybrid mode changes access checks for opted-in principals, use a learning account |

### Full teardown (guide order: Lake Formation settings, dashboards, Glue and Athena, Firehose and Kinesis, Lambda and DynamoDB, then bucket and KMS key)

**Console path:**
1. **Lake Formation → Permissions → Hybrid access mode →** remove the opt-ins. **Data permissions →** revoke the grants. **Data lake locations → Deregister** `curated`. **LF-Tags and permissions →** remove the tags from the database and the column, then **Delete** the tag `sensitivity`. **Administrative roles → Data lake administrators →** remove yourself **only if you added yourself**.
2. **Quick →** delete datasets, data source, analyses, dashboards, then **Manage account → Account settings → Unsubscribe** (turn off termination protection first if present).
3. **Glue → Crawlers → delete both. ETL jobs → delete `saa-d3-p3-orders-etl`. Data Catalog → Tables → delete tables, Databases → delete `saa_d3_p3`.** **Athena → Workgroups → delete `saa-d3-p3-wg` and `saa-d3-p3-wg-limit`** (tick "Delete the workgroup even if it has saved queries").
4. **DataSync → Tasks → delete `saa-d3-p3-orders-copy`, then Locations → delete both.**
5. **Firehose → delete `saa-d3-p3-clicks-to-parquet`. Kinesis → Data streams → delete `saa-d3-p3-clicks`** (and the throttle stream if present).
6. **Lambda → delete trigger and `saa-d3-p3-click-counter`. DynamoDB → delete `saa-d3-p3-page-counts`. SQS → delete `saa-d3-p3-counter-dlq`.**
7. **IAM → delete roles:** `saa-d3-p3-firehose-role`, `saa-d3-p3-counter-role`, `saa-d3-p3-glue-role`, `saa-d3-p3-datasync-role`, `saa-d3-p3-lf-register-role`, `saa-d3-p3-analyst-role`, `saa-d3-p3-engineer-role`.
8. **S3 → empty then delete the bucket** (empty includes all versions, there is no versioning here). **CloudWatch → delete log groups** `/aws/lambda/saa-d3-p3-click-counter`, `/aws-glue/*` created by the jobs.
9. **KMS → Customer managed keys → saa-d3-p3-lake → Key actions → Schedule key deletion → 7 days (the minimum).** Delete the alias first.
10. **Billing → Budgets → delete `saa-d3-p3-budget`** (optional).

**CLI path:**
```bash
# 1 Lake Formation
P=DataLakePrincipalIdentifier=arn:aws:iam::${ACCOUNT_ID}:role/saa-d3-p3-analyst-role
aws lakeformation delete-lake-formation-opt-in --principal $P --resource "{\"Database\":{\"Name\":\"${DB}\"}}"
aws lakeformation delete-lake-formation-opt-in --principal $P --resource "{\"Table\":{\"DatabaseName\":\"${DB}\",\"TableWildcard\":{}}}"
aws lakeformation revoke-permissions --principal $P --resource file:///tmp/grant-tbl.json --permissions SELECT DESCRIBE
aws lakeformation revoke-permissions --principal $P --resource file:///tmp/grant-db.json --permissions DESCRIBE
for R in saa-d3-p3-glue-role saa-d3-p3-engineer-role; do aws lakeformation revoke-permissions --principal DataLakePrincipalIdentifier=arn:aws:iam::${ACCOUNT_ID}:role/$R \
  --resource "{\"DataLocation\":{\"ResourceArn\":\"arn:aws:s3:::${BUCKET}/curated\"}}" --permissions DATA_LOCATION_ACCESS; done
aws lakeformation deregister-resource --resource-arn arn:aws:s3:::$BUCKET/curated
aws lakeformation remove-lf-tags-from-resource --resource "{\"TableWithColumns\":{\"DatabaseName\":\"${DB}\",\"Name\":\"orders\",\"ColumnNames\":[\"customer_email\"]}}" --lf-tags TagKey=sensitivity,TagValues=pii
aws lakeformation remove-lf-tags-from-resource --resource "{\"Database\":{\"Name\":\"${DB}\"}}" --lf-tags TagKey=sensitivity,TagValues=public
aws lakeformation delete-lf-tag --tag-key sensitivity
# restore the admin list from /tmp/dls.json only if you added yourself (put-data-lake-settings with the saved original)
# 2 Quick (only if you subscribed)
aws quicksight update-account-settings --aws-account-id $ACCOUNT_ID --default-namespace default --termination-protection-enabled false 2>/dev/null
aws quicksight delete-data-source --aws-account-id $ACCOUNT_ID --data-source-id saa-d3-p3-athena
aws quicksight delete-account-subscription --aws-account-id $ACCOUNT_ID
# 3 Glue and Athena
aws glue delete-crawler --name saa-d3-p3-raw-orders-crawler ; aws glue delete-crawler --name saa-d3-p3-curated-orders-crawler
aws glue delete-job --job-name saa-d3-p3-orders-etl ; aws glue delete-database --name $DB
aws athena delete-work-group --work-group $WG --recursive-delete-option ; aws athena delete-work-group --work-group saa-d3-p3-wg-limit --recursive-delete-option
# 4 DataSync
aws datasync delete-task --task-arn $TASK ; aws datasync delete-location --location-arn $SRC ; aws datasync delete-location --location-arn $DST
# 5 Firehose and Kinesis
aws firehose delete-delivery-stream --delivery-stream-name saa-d3-p3-clicks-to-parquet
aws kinesis delete-stream --stream-name saa-d3-p3-clicks --enforce-consumer-deletion
# 6 Lambda, DynamoDB, SQS
UUID=$(aws lambda list-event-source-mappings --function-name saa-d3-p3-click-counter --query "EventSourceMappings[0].UUID" --output text)
aws lambda delete-event-source-mapping --uuid $UUID ; aws lambda delete-function --function-name saa-d3-p3-click-counter
aws dynamodb delete-table --table-name saa-d3-p3-page-counts ; aws sqs delete-queue --queue-url $DLQ_URL
# 7 roles (detach managed policies, delete inline policies, then delete) for each role named above
# 8 bucket, 9 key
aws s3 rm s3://$BUCKET --recursive ; aws s3api delete-bucket --bucket $BUCKET
aws kms delete-alias --alias-name alias/saa-d3-p3-lake ; aws kms schedule-key-deletion --key-id $KEY_ARN --pending-window-in-days 7
```
Dropping the Glue database also removes its tables. If any `delete-*` call reports a dependency, the usual cause is a Lake Formation grant or opt-in still referencing the resource.

### After every session checklist
- [ ] Kinesis streams deleted (or accept the hourly charge).
- [ ] Firehose delivery stream deleted.
- [ ] No Glue job run in progress, no schedule or trigger enabled.
- [ ] Quick subscription: deleted, or you knowingly keep it.
- [ ] Athena queries only go through the guarded workgroup.
- [ ] Lambda event source mapping disabled or deleted.
- [ ] Budget alerts checked, tag query run.

---

## 6. Exam tie-in

### When to choose it over its nearest alternative

| Service | Choose it when | Nearest alternative and why it loses here |
|---|---|---|
| Kinesis Data Streams | Multiple consumers, replay, ordering per key, custom processing | Firehose alone: delivery only, not a multi-consumer log. SQS gives each message to one consumer. MSK if the team runs Kafka |
| Firehose | Load streaming data into S3 (or other destinations) with no code, with Parquet conversion | Custom consumers on EC2: servers to run. Lambda per record: cannot batch into large columnar files efficiently |
| Enhanced fan-out | Several consumers need independent read throughput per shard | Shared classic consumers: share 2 MiB per second per shard |
| On-demand vs provisioned capacity | Unpredictable traffic, no shard management | Provisioned: cheaper at steady, known volume |
| Lambda consumer | Simple counts and lookups per record | Managed Service for Apache Flink: windows, joins, exactly-once state at higher cost |
| S3 data lake | Unbounded, cheap storage, many engines | Redshift storage: for warehouse workloads with many concurrent users |
| Glue ETL | Scheduled, serverless Spark with catalog and bookmarks | EMR: custom Spark tuning, libraries, Hadoop ecosystem, large persistent clusters. Athena CTAS: SQL-only, one-off |
| Athena | Ad hoc SQL on S3, pay per TB scanned | Redshift: high concurrency and steady BI |
| Parquet + partitioning | Cut bytes scanned, so cost and time | CSV or JSON: row-based, uncompressed, scans everything |
| Lake Formation | Column, row, and tag-based permissions across engines | Per-team S3 and IAM policies: cannot hide a column, drift |
| DataSync | Verified, incremental transfer of files (NFS, SMB, S3, EFS, FSx) | `aws s3 cp` or rsync: no verification or parallelism. Transfer Family: external partners must use SFTP/FTPS. Snow Family: no longer orderable by new customers |
| Quick (Quick Sight) | Serverless dashboards over Athena, per-user pricing | OpenSearch Dashboards for logs and search, Managed Grafana for metrics |
| AWS DMS | Ongoing replication from a database with CDC | Nightly full exports: load and latency (not used here, but the question appears) |

### Exam-style scenarios this project makes concrete

1. *"Ingest streaming data into S3 in Parquet with the least operational overhead."* Kinesis (or direct puts) into Firehose with record format conversion. You built it and read the output.
2. *"Reduce the cost of Athena queries on CSV."* Convert to partitioned Parquet (Glue job or CTAS), and set workgroup scan limits.
3. *"Restrict access to specific columns of a data lake table."* Lake Formation column-level permissions, scaled by LF-tags. A new table inherits the rule.
4. *"Process the same stream with several independent consumers."* Kinesis Data Streams with consumers (enhanced fan-out when throughput must not be shared).
5. *"Choose between Glue and EMR for the ETL."* Scheduled serverless transformation, bookmarks, catalog integration is Glue. Hadoop, custom Spark tuning, or large persistent clusters is EMR.

---

## 7. Risks and unverified items

| # | Item | Status |
|---|---|---|
| R1 | **Lake Formation hybrid mode with LF-tags** | The guide flags hybrid mode as the part to be careful with. AWS docs say: with LF-tags, grant first and then opt in; only a data lake administrator can opt principals in; hybrid mode enforces only `CREATE_TABLE`, `CREATE_PARTITION`, and `UPDATE_TABLE` by default and `CreateTable` needs a data-location permission; editing a location registered with the service-linked role is not possible. I did not verify which opt-in resource set (database, table wildcard, or LF-tag policy) is minimal for an LF-tag grant. Milestone 8 tests it, and the README records the set that worked. |
| R2 | **KMS with Lake Formation** | The role used to register an encrypted location needs key permissions (AWS documents this). A custom registration role is used for that reason. |
| R3 | **Amazon Quick in Sydney** | The Quick announcement lists Asia Pacific (Sydney) among the Regions with the new capabilities, and Quick lets you choose a Region at sign-up. Not re-verified in the console today, and the Quick API fields for subscription and edition names may differ from older QuickSight docs. Quick per-user pricing and trial terms must be checked before subscribing. |
| R4 | **Firehose buffer range with Parquet** | AWS FAQ: with Parquet conversion or dynamic partitioning the S3 buffer size is 64 to 128 MB. So a buffer size below 64 MiB cannot be tested, which differs from the guide's "a larger and smaller buffer size". At the test rate size never triggers delivery anyway (milestone 4). |
| R5 | **Zero buffering with format conversion** | AWS documents zero buffering for S3 and says it is not available with dynamic partitioning. I did not confirm it with record format conversion. Milestone 4 records the outcome. |
| R6 | **Glue crawler and a new CSV column** | A crawler may create separate tables for files whose schemas differ. The plan reads each day separately in the Glue job and lets the curated crawler (Parquet) add `coupon_code`. Outcome recorded in the README. |
| R7 | **Glue version** | Glue 5.0 and 5.1 both appear in AWS docs. Plan uses 5.1 and falls back to 5.0. Record the version you used and its Spark and Python versions. |
| R8 | **Event time as epoch milliseconds** | Chosen to avoid relying on the JSON timestamp parsing format in the Firehose conversion SerDe. The ISO string is kept as a string column. |
| R9 | **Partition projection start date** | `projection.dt.range` must start on or before your first event date. Update it if you build later. |
| R10 | **Cost Explorer tag filter** | Needs the `Project` tag activated (up to 24 hours to appear, then up to 24 hours to activate). The script falls back to per-service totals if not ready. |
| R11 | **Provisioned throttle stream** | The guide says "switch a copy". This plan uses a separate provisioned stream to avoid mode-switch limits on the main one. |
| R12 | **Clicks CSV baseline** | The guide defines clicks only as Parquet but asks for CSV vs Parquet bytes scanned on the same query. This plan makes a CSV copy with CTAS `TEXTFILE`. |
| R13 | **DataSync source** | Guide says "DataSync or an upload". This plan uses S3 to S3 (no agent) with a `staging/orders/` prefix as the source, an extra prefix the guide does not list. |
| R14 | **EMR is not hands-on** | Skill 3.5.5 is covered by written reasoning, as the guide's coverage map says. |
| R15 | **Quick dashboards under Lake Formation** | The Quick service role is not opted in, so it reads through IAM and S3 in hybrid mode. If you opt it in, grant it the tag policy too. Not tested. |
| R16 | **Console labels** | Best effort for Nov 2026 and can differ. |
| R17 | **Guide milestone numbering** | The coverage map lists "P3 milestone 5 (second reader on the stream)" for 3.2.1, consistent with the build path. DoD line 5 says "Lambda consumer updates DynamoDB" while the build-path text names bisect and failure destination. Both are covered in milestone 5. |
