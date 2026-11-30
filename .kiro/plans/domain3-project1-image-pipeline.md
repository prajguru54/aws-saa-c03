# Domain 3, Project 1: An elastic image-processing pipeline for a photo marketplace (turns uploaded photos into thumbnails and copes with a sale-day rush)

**Status:** Draft, awaiting user approval. Nothing in this plan has been built or created in AWS.

## The goal in plain English

**What you are building:** Imagine a photo marketplace where sellers upload product photos, some of them 50 MB. You will build the part that takes every uploaded photo and makes three smaller versions for the shop pages. Photos go straight into cloud storage (Amazon S3), and a crew of workers that grows and shrinks on its own does the resizing.

**Why it is worth building:** Today one server receives each photo, shrinks it and keeps the result on its own disk. During a weekend sale uploads jump from about 5 to 50 per second, the server runs out of power, and requests time out. Sellers retry, which makes it worse. A disk failure also lost thumbnails nobody could recreate.

**What you will have at the end:**
- Upload a big photo and watch three thumbnails appear within a minute.
- Send ten times the normal traffic, watch the workers multiply, then shrink back.
- Drop in a broken file and find it set aside for inspection, with nothing else held up.
- A report of speed and the cost of 1,000 images.

**What you will learn for the exam:** When a question describes spiky uploads and asks how to keep processing fast without losing files, you will know why a waiting line and workers that scale on waiting work are the best answer.

| Item | Value |
|---|---|
| Exam domain | Domain 3, High-Performing Architectures |
| Task statements | 3.1 (storage), 3.2 (compute and decoupling) |
| Skills practiced | 3.1.1 S3 key design, multipart upload, measured transfer speed. 3.1.2 storage that scales with no planning. 3.2.1 SQS and DLQ between upload and processing. 3.2.2 backlog-per-task scaling metric and target. 3.2.3 Fargate vs Lambda vs EC2 choice, Arm64. 3.2.4 right-sizing task CPU/memory and Lambda memory against cost per 1,000 images |
| Project folder | `image-pipeline/` (top level of this repo, fully independent, own `pyproject.toml`, `uv.lock`, `.python-version`, `.venv`) |
| Resource tag | `Project=saa-d3-p1` on every resource that supports tags |
| Region | `ap-southeast-2` (Sydney) for everything. No second Region is needed. Lab 1.3's Transfer Acceleration step used `us-east-1`, but this project does not repeat it. |
| Source of truth | `docs/domain/saa-c03-domain3-study-guide.html`, section `project-1` |
| Read first (guide chapters) | Chapter 1 "S3 performance", "Storage that scales". Chapter 2 "Elastic capacity", "Decoupling", "Lambda memory and CPU", "Containers", "Graviton", "Batch and EMR". Domain 1 guide "Cost safety" (AWS Budget). |
| Code copied, never imported | Lab 1.3 upload code into `scripts/upload.py`. Lab 2.1 memory-sweep method for the Lambda variant. Lab 2.3 DLQ and partial-batch pattern if useful. Copy the code, do not import across folders. |
| Related plans | None are prerequisites. Project 2 and Project 3 copy small pieces from here only if needed. |

---

## 1. Goal and scope

### Goal

The plain-English version is in the section at the top. The paragraph below states the measurable targets the milestones check.

Rebuild a photo marketplace's image path so that originals go straight to S3, every upload produces three thumbnails (200, 800, 1600 px wide) within 60 seconds at p95 during a 10x spike, bad files land in a dead-letter queue, and the worker fleet scales on backlog by itself. End with measured numbers: throughput, p50/p95/max time to thumbnail, peak task count, drain time, and compute cost per 1,000 images.

### Technical inventory (reference, skip on first read)

The list below is the reference inventory. The milestones explain each piece.

- One S3 bucket with `uploads/` and `thumbs/` prefixes, SSE-S3, Block Public Access, lifecycle rule that aborts incomplete multipart uploads after 1 day.
- Multipart upload script with a measured baseline (single stream vs 16 threads, 50 MB file).
- S3 event notification to a standard SQS queue `image-jobs`, long polling 20 s, DLQ `image-jobs-dlq` after 3 receives.
- Python 3.13 worker with Pillow, packaged as a multi-stage `linux/arm64` image in a private ECR repository, run on ECS Fargate (0.5 vCPU, 1 GB).
- Application Auto Scaling target tracking on a metric-math backlog per task (`m1 / m2`), min 1, max 10.
- Load generator and report script, failure tests, task-size and Lambda-memory comparison, cost per 1,000 images.
- Infrastructure as code that rebuilds and destroys the whole stack with one command each.

### Out of scope

| Not built | Why |
|---|---|
| NAT gateway, VPC interface endpoints | Lab uses public subnets with public IPs. Hardened private variant belongs to Domain 1. |
| FastAPI presigned-URL broker, CloudFront in front of `thumbs/` | Stretch goals in the guide. |
| DynamoDB metadata, Fargate Spot, S3 Intelligent-Tiering, cross-Region replication | Stretch goals for Chapter 3, Domain 4, Domain 2. |
| AWS App Runner | Closed to new customers on 30 April 2026 and serves HTTP, not queue consumers. |
| Step Functions | A single-step pipeline does not need it. |
| AWS Batch array job | Fits a one-off backfill of old images, not continuous processing. |

### Assumptions

- The learning account allows creating ECS, ECR, SQS, S3, Lambda, IAM roles, CloudWatch alarms, and Application Auto Scaling targets in `ap-southeast-2`.
- Docker with `buildx` runs in WSL2 (arm64 images are built with QEMU emulation on an x86 machine, which is slow but works).
- A default VPC exists in `ap-southeast-2`. If it was deleted, the CDK stack creates a small public-only VPC (no NAT) and the CLI path creates the same by hand.
- Test images are small to medium (generated JPEGs of 200 KB to 2 MB). Only the baseline upload test uses a 50 MB file.

---

## 2. Open decisions for the user

Please answer these before the build starts. The default is what the plan assumes if you say "go with defaults".

| # | Decision | Options (one-line trade-off) | Default |
|---|---|---|---|
| D1 | Deployment target for workers | **ECS on Fargate**: no servers, per-task sizing, scales with Application Auto Scaling. **Lambda + SQS mapping**: scales to zero, no scaling policy, but 50 MB originals may need more memory and `/tmp`. **EC2 Auto Scaling group**: cheapest at high steady load, you patch AMIs. **ECS on EC2 or EKS (Karpenter or Auto Mode)**: only if you need GPU or already run Kubernetes. **AWS Batch**: backfill only. | **Fargate** for the main build. **Lambda** is built in milestone 8 for the comparison. |
| D2 | Infrastructure as code | **CDK Python** (your tool, repo default). **Terraform**: equally capable, state to protect. **SAM**: only fits the Lambda variant. **CloudFormation**: what CDK generates. **Console and CLI scripts**: fine for a throwaway first pass. | **CDK Python** in `infra/`. Milestones 1 to 8 are run first with console/CLI so you learn the resources, then milestone 9 codifies them. |
| D3 | Interface | **Plain Python scripts** (`upload.py`, `loadgen.py`, `report.py`): simplest honest client. **FastAPI presigned multipart broker** on Lambda + API Gateway or Fargate: right production shape for browsers, extra scope. | **Plain scripts.** |
| D4 | Network for tasks | **Public subnets, public IP, no NAT** (cheap). **Private subnets + S3 gateway endpoint + SQS, ECR, CloudWatch Logs interface endpoints**: hardened, endpoints bill per AZ per hour. | **Public subnets, no NAT.** |
| D5 | Unit tests | Add `pytest` tests for `resize.py` and the worker's message parsing, or skip. | **Not assumed. Do you want unit tests?** The DoD line "`uv run pytest` passes" assumes yes. If you say no, that line is dropped. |
| D6 | Per-session cost guard | AWS Budget with email alert before milestone 4 (recommended). | **Create the budget.** |

---

## 3. Architecture

### Data path

```mermaid
flowchart LR
  C["Seller client: multipart upload"] --> U["S3 bucket: uploads/ prefix"]
  U -->|"ObjectCreated event"| Q["SQS queue: image-jobs"]
  Q --> W["ECS service on Fargate: N worker tasks"]
  W -->|"Read original"| U
  W -->|"Write 3 thumbnails"| T["S3 bucket: thumbs/ prefix"]
  Q -.->|"3 failed receives"| D["Dead-letter queue: image-jobs-dlq"]
  Q -->|"ApproximateNumberOfMessagesVisible"| M["CloudWatch metric math: backlog per task"]
  W -->|"RunningTaskCount"| M
  M --> A["Application Auto Scaling: target tracking"]
  A --> W
```

**Narration.** A client uploads an original to `uploads/` using multipart upload, so large files go up in parallel parts and a failed part retries alone. S3 emits an `ObjectCreated` event to the `image-jobs` queue (one message per object). Fargate worker tasks long-poll the queue, download the original, write `200.jpg`, `800.jpg`, and `1600.jpg` to `thumbs/<original key>/`, and only then delete the message. A message that fails three times moves to `image-jobs-dlq`. CloudWatch divides the queue depth by the running task count, and Application Auto Scaling raises or lowers the desired task count to hold that number at the target.

### Control loop

```mermaid
flowchart TD
  S["Spike: 50 uploads per second"] --> QD["Queue depth rises"]
  QD --> BPT["Backlog per task = depth / running tasks"]
  BPT --> CMP{"Above target?"}
  CMP -->|"Yes"| OUT["Increase desired count"]
  CMP -->|"No, well below"| IN["Decrease desired count slowly"]
  OUT --> RUN["More tasks running"]
  RUN --> BPT
  IN --> RUN
```

**Narration.** The metric falls as tasks are added (the denominator grows), so the policy converges on the target instead of oscillating. Scale-in is deliberately slow, which is why the DoD allows 20 minutes to return to 1 task.

### Design decisions

1. **S3 event straight to SQS** keeps the path durable and serverless. If every worker is down, messages wait up to the queue retention period. An S3 event to Lambda hides the backlog and offers no natural metric to scale on.
2. **Idempotent workers.** Thumbnail keys are deterministic, so a duplicate delivery (standard queues are at-least-once) overwrites the same objects.
3. **Visibility timeout** is several times the measured processing time, so a slow image is not handed to a second worker while the first is still resizing it.

---

## Milestone 0: Preparation (no AWS resources)

#### Why this matters, a concrete scenario
You start building on a Friday night, forget which Region your CLI profile points at, and create the queue in `us-east-1` while the bucket is in Sydney. S3 can only notify a queue in the same Region, so the notification call fails with a confusing validation error and an hour disappears.

#### How it works
Every command in this plan reads the same shell variables. Setting them once removes copy-paste drift.

```bash
# Run in the project folder. WSL2 note: activate the venv first if one exists.
cd ~/Learning/aws/aws-saa-c03/image-pipeline   # after the folder is created
source .venv/bin/activate                      # only once uv has created it

export AWS_REGION=ap-southeast-2 AWS_DEFAULT_REGION=ap-southeast-2
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
export BUCKET=saa-d3-p1-images-${ACCOUNT_ID}
export TAG_KEY=Project TAG_VAL=saa-d3-p1
```

#### What changes
| File | What changes |
|---|---|
| `image-pipeline/` | Created at approval time with `uv init`, then `uv add boto3 pillow` and `uv add --dev pytest` (dev dependency only if you answered yes to D5). |
| `image-pipeline/.gitignore`, `README.md` | Created. README gets a "Measurements" section filled in during the milestones. |
| `image-pipeline/scripts/env.sh` | Holds the exports above, no secrets. |

#### Implementation checklist
1. Confirm the identity and Region: `aws sts get-caller-identity` shows your account, `aws configure get region` prints `ap-southeast-2` (or you pass `--region`).
2. Check Fargate quota before setting max 10 tasks. **Console path:** **Services → Service Quotas → AWS services → Amazon Elastic Container Service (Amazon ECS) → Fargate On-Demand vCPU resource count**. **CLI path:**
   ```bash
   aws service-quotas list-service-quotas --service-code fargate \
     --query "Quotas[?contains(QuotaName,'On-Demand')].[QuotaName,Value]" --output table
   ```
   Expected: a value of at least 5 vCPU (10 tasks at 0.5 vCPU). If lower, request an increase or lower the max and record it in the README.
3. Create the AWS Budget (Decision D6). **Console path:** **Services → Billing and Cost Management → Budgets → Create budget → Use a template → Monthly cost budget**, name `saa-d3-p1-budget`, amount (your choice, for example 20 USD), email recipient. **CLI path:**
   ```bash
   cat > /tmp/budget.json <<EOF
   {"BudgetName":"saa-d3-p1-budget","BudgetType":"COST","TimeUnit":"MONTHLY",
    "BudgetLimit":{"Amount":"20","Unit":"USD"}}
   EOF
   cat > /tmp/notif.json <<EOF
   [{"Notification":{"NotificationType":"ACTUAL","ComparisonOperator":"GREATER_THAN",
      "Threshold":80,"ThresholdType":"PERCENTAGE"},
     "Subscribers":[{"SubscriptionType":"EMAIL","Address":"YOUR_EMAIL"}]}]
   EOF
   aws budgets create-budget --account-id $ACCOUNT_ID --budget file:///tmp/budget.json \
     --notifications-with-subscribers file:///tmp/notif.json
   ```
   Replace `YOUR_EMAIL` yourself. Budgets is a global service, so the call works from any Region.
4. Verify: `aws budgets describe-budgets --account-id $ACCOUNT_ID --query "Budgets[].BudgetName"` lists `saa-d3-p1-budget`.

---

## Milestone 1: Create the bucket and the upload baseline

#### Why this matters, a concrete scenario
A seller on hotel Wi-Fi uploads a 50 MB original through a single PUT. At 95 percent the connection drops and the whole file restarts from zero. Three retries later the seller gives up. Separately, someone aborted a test upload halfway and 40 GB of orphaned parts sit in the bucket for months, billed every day because nothing ever completes or cleans them.

#### How it works
Multipart upload splits one object into parts uploaded in parallel. Each part has its own retry, and S3 assembles the object on `CompleteMultipartUpload`.

```
single stream:  [=========== 50 MB, one TCP connection ===========]  -> one slow pipe
16 threads:     [part1][part2]...[part16] uploaded at the same time -> fills the link
failed part:    only that 16 MiB part is re-sent, not the file

Incomplete upload (never completed) -> parts stay and bill
Lifecycle rule AbortIncompleteMultipartUpload after 1 day -> parts deleted automatically
```

The caller (`scripts/upload.py`) sees elapsed seconds and MB/s for each configuration. The `TransferConfig` threshold decides when multipart starts.

#### What changes
| File | What changes |
|---|---|
| `scripts/upload.py` | Copied and trimmed from Lab 1.3. Two modes: `--mode single` (threshold above file size, 1 thread) and `--mode parallel` (16 MiB parts, `max_concurrency=16`). Prints seconds and MB/s. |
| `README.md` | Table "Upload baseline" with both speeds for one 50 MB file. |
| `infra/` | Not yet. Bucket is created by CLI first. |

#### Implementation checklist
1. **Create the bucket** (Block Public Access on, SSE-S3, tagged).
   **Console path:** **Services → S3 → Create bucket → Bucket name** `saa-d3-p1-images-<ACCOUNT_ID> → AWS Region** Asia Pacific (Sydney) ap-southeast-2 **→ Block all public access** (leave all four boxes ticked) **→ Default encryption → Server-side encryption with Amazon S3 managed keys (SSE-S3) → Tags → Add tag** `Project` = `saa-d3-p1` **→ Create bucket**.
   **CLI path:**
   ```bash
   aws s3api create-bucket --bucket $BUCKET --region ap-southeast-2 \
     --create-bucket-configuration LocationConstraint=ap-southeast-2
   aws s3api put-public-access-block --bucket $BUCKET --public-access-block-configuration \
     BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
   aws s3api put-bucket-encryption --bucket $BUCKET --server-side-encryption-configuration \
     '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
   aws s3api put-bucket-tagging --bucket $BUCKET \
     --tagging 'TagSet=[{Key=Project,Value=saa-d3-p1}]'
   aws s3api put-object --bucket $BUCKET --key uploads/ ; aws s3api put-object --bucket $BUCKET --key thumbs/
   ```
2. **Add the lifecycle rule** that aborts incomplete multipart uploads after 1 day.
   **Console path:** **Services → S3 → (bucket) → Management → Lifecycle rules → Create lifecycle rule → Lifecycle rule name** `abort-mpu-1d` **→ Apply to all objects in the bucket** (tick the acknowledgement) **→ Lifecycle rule actions → Delete expired object delete markers or incomplete multipart uploads → Delete incomplete multipart uploads → Number of days** `1` **→ Create rule**.
   **CLI path:**
   ```bash
   cat > /tmp/lifecycle.json <<'EOF'
   {"Rules":[{"ID":"abort-mpu-1d","Status":"Enabled","Filter":{"Prefix":""},
     "AbortIncompleteMultipartUpload":{"DaysAfterInitiation":1}}]}
   EOF
   aws s3api put-bucket-lifecycle-configuration --bucket $BUCKET --lifecycle-configuration file:///tmp/lifecycle.json
   ```
3. **Measure the baseline.** Create a 50 MB file and upload it both ways (this is a local script, not an AWS resource):
   ```bash
   dd if=/dev/urandom of=/tmp/orig-50mb.bin bs=1M count=50
   uv run python scripts/upload.py --bucket $BUCKET --key uploads/baseline/single.bin --file /tmp/orig-50mb.bin --mode single
   uv run python scripts/upload.py --bucket $BUCKET --key uploads/baseline/par.bin    --file /tmp/orig-50mb.bin --mode parallel
   ```
4. **Verify.**
   ```bash
   aws s3api get-bucket-lifecycle-configuration --bucket $BUCKET --query "Rules[].AbortIncompleteMultipartUpload"
   # expected: [ { "DaysAfterInitiation": 1 } ]
   aws s3api get-public-access-block --bucket $BUCKET --query "PublicAccessBlockConfiguration"
   # expected: all four values true
   ```
   Expected: the parallel upload prints at least 2x the MB/s of the single stream (DoD). Record both numbers in the README. The baseline objects will trigger SQS messages once milestone 2 exists, so delete them first (`aws s3 rm s3://$BUCKET/uploads/baseline/ --recursive`).

**Cost trap:** none yet beyond pennies. Teardown is in section 8.

---

## Milestone 2: Add the queue, the DLQ, and the S3 event

#### Why this matters, a concrete scenario
A bad deploy takes all workers offline for 20 minutes during a sale. If the upload path called the workers directly, 20 minutes of uploads would be lost or would time out. With a queue, the messages simply wait. Separately, one corrupt JPEG that crashes the worker would otherwise be retried forever and block the head of the queue for everyone.

#### How it works
```
1. Seller PUTs uploads/a.jpg
2. S3 sends {Records:[{s3:{object:{key:"uploads/a.jpg"}}}]} to image-jobs   (queue policy allows only S3, this bucket, this account)
3. A worker receives it (message hidden for VisibilityTimeout = 60 s)
4a. Success -> worker deletes the message
4b. Failure -> message reappears after 60 s, ReceiveCount = 2, then 3
5. ReceiveCount exceeds maxReceiveCount (3) -> SQS moves it to image-jobs-dlq
```
Gotchas: S3 sends one `s3:TestEvent` message when you configure the notification, so the worker must ignore it. The `uploads/` prefix filter also stops an infinite loop, because thumbnails written to `thumbs/` never trigger events.

#### What changes
| File | What changes |
|---|---|
| `scripts/create_queues.py` | Boto3 script (below) creating both queues, the redrive policy, and the queue policy. |
| `infra/` | Not yet. |
| `README.md` | Records the final queue attribute values. |

#### Implementation checklist
1. **Create the DLQ and the main queue** with long polling 20 s, visibility timeout 60 s (revisit in milestone 3), redrive after 3 receives.
   **Console path:** **Services → Simple Queue Service → Create queue → Type Standard → Name** `image-jobs-dlq` **→ Message retention period** 14 days **→ Tags** `Project=saa-d3-p1` **→ Create queue**. Repeat: **Name** `image-jobs` **→ Configuration → Visibility timeout** 1 minute **→ Receive message wait time** 20 seconds **→ Dead-letter queue → Enabled → Choose queue** `image-jobs-dlq` **→ Maximum receives** 3 **→ Create queue**.
   **CLI/Boto3 path** (Boto3 avoids JSON-in-JSON escaping; save as `scripts/create_queues.py`):
   ```python
   """Create image-jobs and image-jobs-dlq with redrive and an S3-only queue policy."""
   import json, os, boto3
   sqs = boto3.client("sqs", region_name="ap-southeast-2")
   account, bucket = os.environ["ACCOUNT_ID"], os.environ["BUCKET"]
   tags = {"Project": "saa-d3-p1"}

   dlq_url = sqs.create_queue(QueueName="image-jobs-dlq",
                              Attributes={"MessageRetentionPeriod": "1209600"}, tags=tags)["QueueUrl"]
   dlq_arn = sqs.get_queue_attributes(QueueUrl=dlq_url, AttributeNames=["QueueArn"])["Attributes"]["QueueArn"]

   q_arn = f"arn:aws:sqs:ap-southeast-2:{account}:image-jobs"
   policy = {"Version": "2012-10-17", "Statement": [{
       "Sid": "AllowS3Notifications", "Effect": "Allow",
       "Principal": {"Service": "s3.amazonaws.com"}, "Action": "sqs:SendMessage", "Resource": q_arn,
       "Condition": {"ArnLike": {"aws:SourceArn": f"arn:aws:s3:::{bucket}"},
                     "StringEquals": {"aws:SourceAccount": account}}}]}
   url = sqs.create_queue(QueueName="image-jobs", tags=tags, Attributes={
       "VisibilityTimeout": "60", "ReceiveMessageWaitTimeSeconds": "20",
       "RedrivePolicy": json.dumps({"deadLetterTargetArn": dlq_arn, "maxReceiveCount": "3"}),
       "Policy": json.dumps(policy)})["QueueUrl"]
   print(url)
   ```
   Run: `uv run python scripts/create_queues.py`. Save the printed URL: `export QUEUE_URL=<printed url>`.
2. **Configure the bucket notification.**
   **Console path:** **Services → S3 → (bucket) → Properties → Event notifications → Create event notification → Event name** `uploads-to-image-jobs` **→ Prefix** `uploads/` **→ Event types → All object create events** **→ Destination → SQS queue → Choose from your SQS queues** `image-jobs` **→ Save changes**.
   **CLI path:**
   ```bash
   cat > /tmp/notif-s3.json <<EOF
   {"QueueConfigurations":[{"Id":"uploads-to-image-jobs",
     "QueueArn":"arn:aws:sqs:ap-southeast-2:${ACCOUNT_ID}:image-jobs",
     "Events":["s3:ObjectCreated:*"],
     "Filter":{"Key":{"FilterRules":[{"Name":"prefix","Value":"uploads/"}]}}}]}
   EOF
   aws s3api put-bucket-notification-configuration --bucket $BUCKET --notification-configuration file:///tmp/notif-s3.json
   ```
3. **Verify** the two DoD queue/notification lines:
   ```bash
   aws sqs get-queue-attributes --queue-url $QUEUE_URL \
     --attribute-names RedrivePolicy VisibilityTimeout ReceiveMessageWaitTimeSeconds
   # expected: RedrivePolicy contains "maxReceiveCount":3, VisibilityTimeout "60", ReceiveMessageWaitTimeSeconds "20"
   aws s3api get-bucket-notification-configuration --bucket $BUCKET
   # expected: QueueConfigurations -> image-jobs, Events s3:ObjectCreated:*, prefix uploads/
   aws sqs get-queue-attributes --queue-url $QUEUE_URL --attribute-names Policy --query Attributes.Policy
   # expected: contains aws:SourceArn and aws:SourceAccount
   ```
4. **Smoke test.** Upload one file, then read the message without deleting it (the first message in the queue will be the `s3:TestEvent`):
   ```bash
   aws s3 cp /tmp/orig-50mb.bin s3://$BUCKET/uploads/smoke/one.bin
   aws sqs receive-message --queue-url $QUEUE_URL --max-number-of-messages 10 --wait-time-seconds 5 --query "Messages[].Body"
   # expected: one body with "Event":"s3:TestEvent" and one body with "eventName":"ObjectCreated:Put" or "CompleteMultipartUpload"
   ```
   The messages become visible again after 60 s. Purge afterwards: `aws sqs purge-queue --queue-url $QUEUE_URL` (allowed once per 60 s).

---

## Milestone 3: Write and test the worker locally

#### Why this matters, a concrete scenario
A worker deletes the message right after downloading the image and crashes while uploading thumbnail 2 of 3. The image now has one thumbnail, no message, and nobody knows. Delete-after-success plus deterministic keys makes that failure self-healing.

#### How it works
```
loop:
  msgs = receive(WaitTimeSeconds=20, MaxNumberOfMessages=1)
  for m in msgs:
     body = json.loads(m.Body)
     if body.get("Event") == "s3:TestEvent": delete(m); continue
     key = unquote_plus(body["Records"][0]["s3"]["object"]["key"])   # keys are URL-encoded
     download original -> /tmp
     for w in (200, 800, 1600): resize -> put thumbs/<key>/<w>.jpg   # same key on retry = overwrite
     delete(m)                                                        # only after all 3 PUTs succeeded
  corrupt image -> raise, do NOT delete -> ReceiveCount +1 after 60 s
```
SIGTERM handling: on a stop signal the worker finishes the current image, then exits, so a scale-in or `stop-task` rarely drops work. If it does, the message returns after the visibility timeout.

Before/after the visibility timeout decision: measure median seconds per image locally, then set `VisibilityTimeout >= 5 x` that (DoD). Example: 3 s per image gives a minimum of 15 s, and 60 s is comfortable.

#### What changes
| File | What changes |
|---|---|
| `src/image_worker/resize.py` | `make_thumbnails(src_path, widths) -> dict[int, bytes]` using Pillow `Image.thumbnail`, JPEG output, EXIF orientation applied. |
| `src/image_worker/worker.py` | Long-poll loop, S3 event parsing, TestEvent skip, delete after success, SIGTERM handler, structured log line with seconds per image. Env config: `QUEUE_URL`, `BUCKET`, `WIDTHS=200,800,1600`. |
| `tests/test_resize.py` | Only if D5 = yes: generate an in-memory image, assert three widths and aspect ratio kept. |
| `pyproject.toml` | `boto3`, `pillow` runtime deps. |

#### Implementation checklist
1. Implement `resize.py` and `worker.py` as above. No AWS resource is created in this step (so no Console path applies).
2. If D5 = yes: `uv run pytest` passes for `resize.py`.
3. Run the worker on your machine against the real queue (uses your CLI credentials):
   ```bash
   export QUEUE_URL=<url> BUCKET=$BUCKET
   uv run python -m image_worker.worker &
   uv run python scripts/upload.py --bucket $BUCKET --key uploads/smoke/photo1.jpg --file ./samples/photo1.jpg --mode parallel
   aws s3 ls s3://$BUCKET/thumbs/uploads/smoke/photo1.jpg/
   # expected: 200.jpg, 800.jpg, 1600.jpg
   ```
4. Record median seconds per image (from the worker log) in the README. Compute the target for milestone 5: `acceptable wait / seconds per image` (for example 30 / 3 = 10).
5. Update the visibility timeout if needed. **Console path:** **Services → SQS → image-jobs → Edit → Visibility timeout**. **CLI path:**
   ```bash
   aws sqs set-queue-attributes --queue-url $QUEUE_URL --attributes VisibilityTimeout=60
   ```

---

## Milestone 4: Containerize and run on Fargate

#### Why this matters, a concrete scenario
The worker runs fine on your laptop. On sale day nobody can find the laptop. Packaging it as an image and giving it an IAM task role means any task, anywhere, can run it with exactly the permissions it needs and no access keys on disk. A broad role (`s3:*` on `*`) would also let a bug in image parsing read every bucket in the account.

#### How it works
```
ECR (private repo)  <- docker buildx --platform linux/arm64 --push
ECS service (desired=1) -> starts a Fargate task (Arm64, 0.5 vCPU, 1 GB)
   task execution role: pull image from ECR, write logs
   task role: s3:GetObject uploads/*, s3:PutObject thumbs/*, sqs:ReceiveMessage/DeleteMessage/GetQueueAttributes on image-jobs only
Task has a public IP (public subnet) -> reaches S3, SQS, ECR over the internet gateway, no NAT
```
Fargate bills per second for vCPU and memory from image pull to stop, plus the public IPv4 hourly charge per task. Build the image once as `linux/arm64` because Fargate Arm64 is cheaper per vCPU-hour than x86 (verify current Sydney prices on the Fargate pricing page in milestone 8).

Container Insights must be enabled when the cluster is created. If you delete a cluster that had it off and recreate the same name with it on, AWS documents that it will not turn on for 7 days. Create it with Insights on from the start and keep the name.

#### What changes
| File | What changes |
|---|---|
| `Dockerfile` | Multi-stage: build wheels in a builder stage, copy into a slim Python 3.13 runtime, non-root user, `CMD ["python","-m","image_worker.worker"]`. |
| `scripts/ecs/taskdef.json` | Task definition (CLI path). |
| `scripts/ecs/iam/*.json` | Trust policy and task-role policy. |

#### Implementation checklist
1. **Create the ECR repository.**
   **Console path:** **Services → Elastic Container Registry → Private registry → Repositories → Create repository → Repository name** `saa-d3-p1/image-worker` **→ Tag immutability** Disabled **→ Create**.
   **CLI path:**
   ```bash
   aws ecr create-repository --repository-name saa-d3-p1/image-worker --tags Key=Project,Value=saa-d3-p1
   export ECR=${ACCOUNT_ID}.dkr.ecr.ap-southeast-2.amazonaws.com
   aws ecr get-login-password | docker login --username AWS --password-stdin $ECR
   ```
2. **Build and push the Arm64 image** (WSL2: if `docker buildx ls` does not list `linux/arm64`, run `docker run --privileged --rm tonistiivi/binfmt --install arm64` once).
   ```bash
   docker buildx build --platform linux/arm64 -t $ECR/saa-d3-p1/image-worker:v1 --push .
   aws ecr describe-images --repository-name saa-d3-p1/image-worker --query "imageDetails[].imageTags"
   # expected: [["v1"]]
   ```
3. **Create the two IAM roles.**
   **Console path:** **Services → IAM → Roles → Create role → Trusted entity type AWS service → Use case Elastic Container Service Task → Next → Permissions** attach `AmazonECSTaskExecutionRolePolicy` **→ Role name** `saa-d3-p1-exec-role` **→ Create role**. Repeat with no managed policy for `saa-d3-p1-task-role`, then **Add permissions → Create inline policy → JSON** and paste the policy below, **Policy name** `worker-access`.
   **CLI path:**
   ```bash
   cat > /tmp/trust.json <<'EOF'
   {"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ecs-tasks.amazonaws.com"},"Action":"sts:AssumeRole"}]}
   EOF
   aws iam create-role --role-name saa-d3-p1-exec-role --assume-role-policy-document file:///tmp/trust.json --tags Key=Project,Value=saa-d3-p1
   aws iam attach-role-policy --role-name saa-d3-p1-exec-role --policy-arn arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy
   aws iam create-role --role-name saa-d3-p1-task-role --assume-role-policy-document file:///tmp/trust.json --tags Key=Project,Value=saa-d3-p1
   cat > /tmp/task-policy.json <<EOF
   {"Version":"2012-10-17","Statement":[
    {"Effect":"Allow","Action":"s3:GetObject","Resource":"arn:aws:s3:::${BUCKET}/uploads/*"},
    {"Effect":"Allow","Action":"s3:PutObject","Resource":"arn:aws:s3:::${BUCKET}/thumbs/*"},
    {"Effect":"Allow","Action":["sqs:ReceiveMessage","sqs:DeleteMessage","sqs:GetQueueAttributes","sqs:ChangeMessageVisibility"],
     "Resource":"arn:aws:sqs:ap-southeast-2:${ACCOUNT_ID}:image-jobs"}]}
   EOF
   aws iam put-role-policy --role-name saa-d3-p1-task-role --policy-name worker-access --policy-document file:///tmp/task-policy.json
   ```
4. **Create the cluster with Container Insights on.**
   **Console path:** **Services → Elastic Container Service → Clusters → Create cluster → Cluster name** `saa-d3-p1-cluster` **→ Infrastructure** AWS Fargate (serverless) **→ Monitoring → Use Container Insights** (tick) **→ Tags** `Project=saa-d3-p1` **→ Create**.
   **CLI path:**
   ```bash
   aws ecs create-cluster --cluster-name saa-d3-p1-cluster \
     --settings name=containerInsights,value=enabled --tags key=Project,value=saa-d3-p1
   aws logs create-log-group --log-group-name /ecs/saa-d3-p1/image-worker
   aws logs put-retention-policy --log-group-name /ecs/saa-d3-p1/image-worker --retention-in-days 7
   ```
5. **Register the task definition (Arm64, 0.5 vCPU, 1 GB).**
   **Console path:** **Services → ECS → Task definitions → Create new task definition → Task definition family** `image-worker` **→ Launch type** AWS Fargate **→ OS/Architecture** Linux/ARM64 **→ CPU** 0.5 vCPU **→ Memory** 1 GB **→ Task role** `saa-d3-p1-task-role` **→ Task execution role** `saa-d3-p1-exec-role` **→ Container - 1 → Name** `worker` **→ Image URI** `<ACCOUNT_ID>.dkr.ecr.ap-southeast-2.amazonaws.com/saa-d3-p1/image-worker:v1` **→ Environment variables** `QUEUE_URL`, `BUCKET`, `WIDTHS` **→ Log collection** awslogs, group `/ecs/saa-d3-p1/image-worker`, region ap-southeast-2, stream prefix `worker` **→ Create**.
   **CLI path:**
   ```bash
   cat > /tmp/taskdef.json <<EOF
   {"family":"image-worker","requiresCompatibilities":["FARGATE"],"networkMode":"awsvpc",
    "cpu":"512","memory":"1024",
    "runtimePlatform":{"cpuArchitecture":"ARM64","operatingSystemFamily":"LINUX"},
    "executionRoleArn":"arn:aws:iam::${ACCOUNT_ID}:role/saa-d3-p1-exec-role",
    "taskRoleArn":"arn:aws:iam::${ACCOUNT_ID}:role/saa-d3-p1-task-role",
    "containerDefinitions":[{"name":"worker","image":"${ECR}/saa-d3-p1/image-worker:v1","essential":true,
      "stopTimeout":30,
      "environment":[{"name":"QUEUE_URL","value":"${QUEUE_URL}"},{"name":"BUCKET","value":"${BUCKET}"},{"name":"WIDTHS","value":"200,800,1600"}],
      "logConfiguration":{"logDriver":"awslogs","options":{"awslogs-group":"/ecs/saa-d3-p1/image-worker",
        "awslogs-region":"ap-southeast-2","awslogs-stream-prefix":"worker"}}}],
    "tags":[{"key":"Project","value":"saa-d3-p1"}]}
   EOF
   aws ecs register-task-definition --cli-input-json file:///tmp/taskdef.json
   ```
6. **Create the security group and the service (1 task, public IP).**
   **Console path:** **Services → EC2 → Security Groups → Create security group → Name** `saa-d3-p1-worker-sg` **→ VPC** default **→ Inbound rules** none **→ Outbound rules** All traffic (default) **→ Create**. Then **Services → ECS → Clusters → saa-d3-p1-cluster → Services → Create → Compute options → Launch type** FARGATE **→ Task definition family** `image-worker` **→ Service name** `image-worker` **→ Desired tasks** 1 **→ Networking → VPC** default, pick the subnets, **Security group** `saa-d3-p1-worker-sg` **→ Public IP** Turned on **→ Create**.
   **CLI path:**
   ```bash
   VPC_ID=$(aws ec2 describe-vpcs --filters Name=is-default,Values=true --query "Vpcs[0].VpcId" --output text)
   SUBNETS=$(aws ec2 describe-subnets --filters Name=vpc-id,Values=$VPC_ID --query "Subnets[].SubnetId" --output text | tr '\t' ',')
   SG=$(aws ec2 create-security-group --group-name saa-d3-p1-worker-sg --description "p1 workers, no inbound" \
        --vpc-id $VPC_ID --tag-specifications 'ResourceType=security-group,Tags=[{Key=Project,Value=saa-d3-p1}]' --query GroupId --output text)
   aws ecs create-service --cluster saa-d3-p1-cluster --service-name image-worker --task-definition image-worker \
     --desired-count 1 --launch-type FARGATE --tags key=Project,value=saa-d3-p1 \
     --network-configuration "awsvpcConfiguration={subnets=[${SUBNETS}],securityGroups=[${SG}],assignPublicIp=ENABLED}"
   ```
7. **Verify.** The task should process the milestone 2 message:
   ```bash
   aws ecs describe-services --cluster saa-d3-p1-cluster --services image-worker --query "services[0].[runningCount,desiredCount]"
   # expected: [1, 1]
   aws logs tail /ecs/saa-d3-p1/image-worker --since 10m
   # expected: a line per processed image with seconds_per_image, and a skipped s3:TestEvent line
   aws cloudwatch list-metrics --namespace ECS/ContainerInsights --metric-name RunningTaskCount \
     --dimensions Name=ClusterName,Value=saa-d3-p1-cluster --query "Metrics[].Dimensions"
   # expected (after a few minutes): a dimension set with ClusterName and ServiceName=image-worker
   ```

**Cost trap (billable):** the running task, its public IPv4 address, Container Insights metrics and logs. A forgotten service at 10 tasks is the main overspend risk. Scale the service to 0 at the end of every session (`aws ecs update-service --cluster saa-d3-p1-cluster --service image-worker --desired-count 0`, but see milestone 5: once the scaling target exists, set min capacity to 0 or deregister first, otherwise Application Auto Scaling raises it back to the minimum).

---

## Milestone 5: Scale on backlog per task

#### Why this matters, a concrete scenario
A flash sale queues 6,000 uploads in two minutes. A policy that scales on raw queue depth sees "6,000" and asks for far too many tasks, because queue depth does not fall in proportion as tasks are added. A policy on CPU sees no CPU signal at all while the queue is full but the single task is mid-download. Only a per-task backlog tracks "how much work waits for each worker".

#### How it works
```
metric e1 = m1 / m2
  m1 = SQS ApproximateNumberOfMessagesVisible (Sum, 1 min)      namespace AWS/SQS,  dim QueueName=image-jobs
  m2 = ECS RunningTaskCount (Average, 1 min)                    namespace ECS/ContainerInsights, dims ClusterName, ServiceName
target = acceptable wait / seconds per image = 30 s / 3 s = 10 messages per task

t0  depth 20, tasks 1  -> e1 = 20  > 10  -> alarm high -> desired up
t1  depth 90, tasks 4  -> e1 = 22  > 10  -> up again
t2  depth 60, tasks 10 -> e1 = 6   < 10  -> hold; once low for ~15 minutes, scale in one step at a time
```
The caller sees nothing: new thumbnails just keep appearing at roughly the same latency. Application Auto Scaling creates and owns the CloudWatch alarms (names start with `TargetTracking-`). Scale-in needs a sustained low metric (the guide's DoD allows 20 minutes after load stops).

Messages in flight when a task is stopped by scale-in return to the queue after the visibility timeout. ECS also offers task scale-in protection if work were long-running or non-idempotent. This worker is idempotent, so it is optional here.

#### What changes
| File | What changes |
|---|---|
| `scripts/scaling/policy.json` | Customized metric specification with the expression `m1 / m2`, `TargetValue` 10. |
| `README.md` | Shows the target derivation: acceptable wait, seconds per image, target. |

#### Implementation checklist
1. **Register the service as a scalable target (min 1, max 10).**
   **Console path:** **Services → ECS → Clusters → saa-d3-p1-cluster → Services → image-worker → Update service → Service auto scaling → Use Service Auto Scaling → Minimum number of tasks** 1 **→ Maximum number of tasks** 10 **→ Update**. (The console form offers built-in metrics. The AWS documentation for backlog-per-task shows the metric-math policy only through the CLI, and I could not confirm that the console exposes metric math. Use the console to set min and max, and the CLI for the policy.)
   **CLI path:**
   ```bash
   aws application-autoscaling register-scalable-target --service-namespace ecs \
     --scalable-dimension ecs:service:DesiredCount --resource-id service/saa-d3-p1-cluster/image-worker \
     --min-capacity 1 --max-capacity 10
   ```
2. **Create the target tracking policy with metric math.**
   ```bash
   cat > scripts/scaling/policy.json <<'EOF'
   {"TargetValue": 10,
    "ScaleOutCooldown": 60, "ScaleInCooldown": 300,
    "CustomizedMetricSpecification": {"Metrics": [
      {"Label":"Queue depth","Id":"m1","ReturnData":false,
       "MetricStat":{"Metric":{"Namespace":"AWS/SQS","MetricName":"ApproximateNumberOfMessagesVisible",
         "Dimensions":[{"Name":"QueueName","Value":"image-jobs"}]},"Stat":"Sum"}},
      {"Label":"Running tasks","Id":"m2","ReturnData":false,
       "MetricStat":{"Metric":{"Namespace":"ECS/ContainerInsights","MetricName":"RunningTaskCount",
         "Dimensions":[{"Name":"ClusterName","Value":"saa-d3-p1-cluster"},{"Name":"ServiceName","Value":"image-worker"}]},"Stat":"Average"}},
      {"Label":"Backlog per task","Id":"e1","Expression":"m1 / m2","ReturnData":true}]}}
   EOF
   aws application-autoscaling put-scaling-policy --policy-name sqs-backlog-per-task \
     --service-namespace ecs --scalable-dimension ecs:service:DesiredCount \
     --resource-id service/saa-d3-p1-cluster/image-worker \
     --policy-type TargetTrackingScaling --target-tracking-scaling-policy-configuration file://scripts/scaling/policy.json
   ```
   If the call errors, update the AWS CLI first (the metric-math schema needs a recent v2).
3. **Verify** (DoD line):
   ```bash
   aws application-autoscaling describe-scaling-policies --service-namespace ecs \
     --query "ScalingPolicies[].TargetTrackingScalingPolicyConfiguration.CustomizedMetricSpecification.Metrics[].Expression"
   # expected: [null, null, "m1 / m2"]
   aws cloudwatch describe-alarms --alarm-name-prefix TargetTracking-service/saa-d3-p1-cluster --query "MetricAlarms[].AlarmName"
   # expected: an AlarmHigh and an AlarmLow
   ```
4. Gotcha to record: if Container Insights is off, `m2` has no data and scaling never happens. Check `aws cloudwatch get-metric-statistics` for `RunningTaskCount` if the service does not scale.

---

## Milestone 6: Measure a spike

#### Why this matters, a concrete scenario
"It scales" is not a requirement. "95 percent of images have thumbnails within 60 seconds during a 10x spike" is. Without a load generator and a report you will find out whether it works during the sale.

#### How it works
```
loadgen.py:  phase 1  5 uploads/s for 120 s   (600 images)
             phase 2  50 uploads/s until the total reaches 3,000 (2,400 images, about 48 s)
             stop
report.py:   for each original key:  delay = thumb(200.jpg).LastModified - original.LastModified
             print p50, p95, max, peak RunningTaskCount (CloudWatch), time to drain (queue depth to 0)
             check: thumbnails == 3 x originals
```
The guide specifies "3,000 small and medium images at 5 per second for two minutes, then at 50 per second for two minutes". 5/s x 120 s plus 50/s x 120 s is 6,600, which is more than 3,000. This plan treats **3,000 as the total** and sizes the second phase to what remains (for example 600 at 5/s, then 2,400 at 50/s over 48 s), and records the exact numbers in the README. Ask the user to confirm (Risks section).

Note on `LastModified`: for a multipart upload, S3 `LastModified` is the time the upload was initiated, not completed. The load test uses small images (single PUT), so the clock is accurate. Do not use multipart for the load files.

#### What changes
| File | What changes |
|---|---|
| `scripts/loadgen.py` | Generates N small JPEGs once, uploads on a schedule with a thread pool, writes `run.json` (start, counts). |
| `scripts/report.py` | Lists `uploads/` and `thumbs/`, computes percentiles, pulls `RunningTaskCount` and queue depth from CloudWatch (`get-metric-data`), prints a summary table. |
| `README.md` | Results table: p50, p95, max, peak tasks, drain time, tuning iterations. |

#### Implementation checklist
1. Before the run, confirm the service is at its floor: `aws ecs describe-services ... --query "services[0].runningCount"` is 1. No resource is created in this milestone, so no Console path applies. To watch live: **Services → CloudWatch → Metrics → All metrics → ECS/ContainerInsights → ClusterName, ServiceName → RunningTaskCount** and **AWS/SQS → QueueName → ApproximateNumberOfMessagesVisible**.
2. Run:
   ```bash
   uv run python scripts/loadgen.py --bucket $BUCKET --total 3000 --phase1-rate 5 --phase1-seconds 120 --phase2-rate 50
   uv run python scripts/report.py --bucket $BUCKET --run run.json
   ```
3. **Verify** against the DoD: p95 <= 60 s, peak task count > 1, thumbnails = 3 x originals:
   ```bash
   aws s3 ls s3://$BUCKET/thumbs/ --recursive | wc -l      # expected: 9000 for 3,000 originals
   aws sqs get-queue-attributes --queue-url $QUEUE_URL --attribute-names ApproximateNumberOfMessages --query Attributes
   # expected: "0" once drained
   ```
4. If p95 > 60 s, tune one variable at a time and rerun: target value (lower it), task size, max tasks, scale-out cooldown. Record each iteration.
5. After the load, wait up to 20 minutes and confirm the task count returns to 1 (DoD).

**Cost trap (billable):** S3 requests (about 3,000 PUTs of originals plus 9,000 thumbnails) and Fargate tasks at up to 10. Do not leave the service at max. Clean test data afterwards: `aws s3 rm s3://$BUCKET/uploads/ --recursive` and the same for `thumbs/` once the numbers are recorded (this will not trigger events, deletes are not `ObjectCreated`).

---

## Milestone 7: Test failure

#### Why this matters, a concrete scenario
A seller uploads a truncated JPEG. The worker raises, the message is not deleted, and it reappears. Without a DLQ it reappears forever and burns CPU on every retry. Separately, an operator stops a task mid-run. Without at-least-once delivery you would silently lose that image. This milestone proves both cases are harmless.

#### How it works
```
Corrupt file:  receive (count 1) -> fail -> hidden 60 s -> receive (2) -> fail -> receive (3) -> fail -> moved to DLQ
Stopped task:  task A holds message M (hidden 60 s) -> task A killed -> M reappears at 60 s -> task B processes it -> thumbnails exist
Short visibility timeout (set 5 s while processing takes ~10 s):
   worker A is still resizing, M reappears, worker B starts the same image too
   both write thumbs/<key>/200.jpg, 800.jpg, 1600.jpg -> same keys, same bytes, last write wins -> harmless duplicate
```
The caller sees: good images keep flowing, five bad files sit in the DLQ for a human, no thumbnail is missing.

#### What changes
| File | What changes |
|---|---|
| `scripts/make_corrupt.py` | Writes 5 files that are not valid JPEGs (random bytes with a `.jpg` name). |
| `README.md` | Failure test log: DLQ count, stop-task result, duplicate-processing explanation. |

#### Implementation checklist
1. **Corrupt files to the DLQ** (no new resource). Upload five corrupt files during a light load, wait about 4 minutes (3 receives x 60 s), then:
   ```bash
   aws sqs get-queue-attributes --queue-url ${QUEUE_URL%image-jobs}image-jobs-dlq \
     --attribute-names ApproximateNumberOfMessages --query Attributes.ApproximateNumberOfMessages
   # expected: "5"
   ```
   Inspect one in the console: **Services → SQS → image-jobs-dlq → Send and receive messages → Poll for messages** (polling makes the message briefly invisible, no data is lost). To replay later, **Start DLQ redrive**, or CLI `aws sqs start-message-move-task --source-arn <dlq-arn>`.
2. **Stop a task mid-load.** **Console path:** **Services → ECS → Clusters → saa-d3-p1-cluster → Tasks → (select one) → Stop**. **CLI path:**
   ```bash
   TASK=$(aws ecs list-tasks --cluster saa-d3-p1-cluster --service-name image-worker --query "taskArns[0]" --output text)
   aws ecs stop-task --cluster saa-d3-p1-cluster --task $TASK --reason "saa-d3-p1 failure test"
   ```
   Then verify `thumbs/` count equals 3 x originals after the run (same check as milestone 6).
3. **Duplicate processing on purpose.** Set a visibility timeout below the processing time: `aws sqs set-queue-attributes --queue-url $QUEUE_URL --attributes VisibilityTimeout=2`, upload a larger image, and find two log lines for the same key in `aws logs tail /ecs/saa-d3-p1/image-worker`. Restore with `VisibilityTimeout=60`. Write down why idempotent keys made it harmless.
4. **Verify:** DLQ count 5, no good image lacks thumbnails, `VisibilityTimeout` is back to 60.

---

## Milestone 8: Right-size and compare compute

#### Why this matters, a concrete scenario
The team picked 2 vCPU "to be safe". The finance review shows the same 60-second target could be met at a fraction of the cost per 1,000 images with a smaller task, or with Lambda, which costs nothing when the queue is empty. Without a table you argue from opinions.

#### How it works
```
cost per 1,000 images = ( task_vCPU x task_hours x PRICE_VCPU_HOUR + task_GB x task_hours x PRICE_GB_HOUR ) / images x 1000
  task_hours = sum over the run of RunningTaskCount x (1 minute / 60) from CloudWatch, from load start until the queue drains
  PRICE_VCPU_HOUR, PRICE_GB_HOUR = Fargate Arm64 prices for ap-southeast-2 read from the Fargate pricing page on the day (not from memory)
Lambda: cost = billed GB-seconds x PRICE_GB_SECOND + request charge, from the REPORT lines (Billed Duration x memory)

sizes tested on Fargate:  0.25 vCPU/512 MB, 0.5/1 GB, 1/2 GB, 2/4 GB
Lambda memory sweep:      512, 1024, 1769, 3008, 5120 MB (1,769 MB is documented as one vCPU of CPU share)
```
Run one consumer at a time. Two consumers on the same queue would confound the measurements. While testing Lambda, scale the ECS service to 0 and deregister its scaling target (or set min 0), and while testing Fargate, disable the Lambda event source mapping.

The Lambda variant reads the SQS event, runs the same `resize.py`, uses partial batch responses (`batchItemFailures`), and the mapping sets maximum concurrency 20. The queue's visibility timeout should be at least 6x the function timeout (function timeout 10 s gives 60 s). AWS recommends a higher `maxReceiveCount` on the source queue when Lambda consumes it, because throttled receives count. Raise it to 5 for this test and record that you did.

#### What changes
| File | What changes |
|---|---|
| `scripts/ecs/taskdef-<size>.json` | Four task definition revisions (CPU/memory pairs). |
| `src/image_worker/lambda_handler.py` | `handler(event, context)` that returns `{"batchItemFailures":[...]}`. |
| `scripts/build_lambda.sh` | Builds an Arm64 zip with Pillow wheels (see step 3). |
| `scripts/report.py` | Adds `--cost` mode: reads prices from env `PRICE_VCPU_HOUR`, `PRICE_GB_HOUR`, `PRICE_LAMBDA_GB_SECOND`. |
| `README.md` | Table: configuration, p95, tasks or concurrency, cost per 1,000 images, chosen option and reason. |

#### Implementation checklist
1. **Look up prices** (no resource). Open the AWS Fargate pricing page and the Lambda pricing page, choose Asia Pacific (Sydney), Arm64, and put the numbers in `scripts/env.sh`. Record the date you checked.
2. **Fargate size sweep.** For each size register a new task definition revision, update the service, run the load, and run the report. **Console path:** **Services → ECS → Task definitions → image-worker → Create new revision → Task size → CPU / Memory → Create**, then **Clusters → saa-d3-p1-cluster → Services → image-worker → Update service → Task definition revision**. **CLI path:**
   ```bash
   for pair in "256 512" "512 1024" "1024 2048" "2048 4096"; do
     set -- $pair
     sed "s/\"cpu\":\"512\",\"memory\":\"1024\"/\"cpu\":\"$1\",\"memory\":\"$2\"/" /tmp/taskdef.json > /tmp/taskdef-$1.json
     aws ecs register-task-definition --cli-input-json file:///tmp/taskdef-$1.json --query "taskDefinition.revision"
   done
   aws ecs update-service --cluster saa-d3-p1-cluster --service image-worker --task-definition image-worker:<REV>
   ```
   (Replace `<REV>` with the revision printed for the size under test. Re-check that the `sed` pattern matches the file you wrote in milestone 4. Re-tune the scaling target per size if needed and record it.)
3. **Build and create the Lambda variant.**
   **Console path:** **Services → Lambda → Create function → Author from scratch → Function name** `saa-d3-p1-resize` **→ Runtime** Python 3.13 **→ Architecture** arm64 **→ Permissions → Use an existing role** (create `saa-d3-p1-lambda-role` first: **IAM → Roles → Create role → Lambda**, attach `AWSLambdaSQSQueueExecutionRole`, plus inline S3 get on `uploads/*` and put on `thumbs/*`) **→ Create function → Upload from → .zip file**. Then **Configuration → General configuration → Memory** (sweep) **and Timeout** 10 sec **→ Configuration → Triggers → Add trigger → SQS → image-jobs → Batch size** 5 **→ Report batch item failures** (tick) **→ Maximum concurrency** 20 **→ Add**.
   **CLI path:**
   ```bash
   pip install --platform manylinux2014_aarch64 --only-binary=:all: --python-version 3.13 --target build/ pillow
   cp src/image_worker/lambda_handler.py src/image_worker/resize.py build/ && (cd build && zip -qr ../lambda.zip .)
   aws iam create-role --role-name saa-d3-p1-lambda-role --assume-role-policy-document \
     '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
   aws iam attach-role-policy --role-name saa-d3-p1-lambda-role --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaSQSQueueExecutionRole
   aws iam put-role-policy --role-name saa-d3-p1-lambda-role --policy-name worker-access --policy-document file:///tmp/task-policy.json
   aws lambda create-function --function-name saa-d3-p1-resize --runtime python3.13 --architectures arm64 \
     --handler lambda_handler.handler --zip-file fileb://lambda.zip --timeout 10 --memory-size 1024 \
     --role arn:aws:iam::${ACCOUNT_ID}:role/saa-d3-p1-lambda-role --environment "Variables={BUCKET=${BUCKET},WIDTHS=200;800;1600}" \
     --tags Project=saa-d3-p1
   aws lambda create-event-source-mapping --function-name saa-d3-p1-resize \
     --event-source-arn arn:aws:sqs:ap-southeast-2:${ACCOUNT_ID}:image-jobs --batch-size 5 \
     --function-response-types ReportBatchItemFailures --scaling-config MaximumConcurrency=20
   aws lambda update-function-configuration --function-name saa-d3-p1-resize --memory-size 1769   # repeat per memory value
   ```
   Wait 10 to 20 seconds after IAM role creation before `create-function`. If the `WIDTHS` value with commas is rejected in `--environment` shorthand, use semicolons as above and split on `;` in the handler, or pass a JSON file. The policy file `/tmp/task-policy.json` also grants `sqs:ReceiveMessage` on the queue, which is harmless here.
4. **Verify and record.** For Lambda, p95 from `report.py` and billed GB-seconds from CloudWatch Logs Insights:
   ```
   fields @billedDuration, @memorySize | filter @type = "REPORT" | stats avg(@billedDuration), pct(@billedDuration,95), count()
   ```
   Console path for that query: **Services → CloudWatch → Logs → Logs Insights → select `/aws/lambda/saa-d3-p1-resize`**.
5. Fill the README table (at least three Fargate sizes and one Lambda memory setting for the DoD) and name the cheapest option that meets p95 <= 60 s, with the reason.
6. Clean up between variants: `aws lambda update-event-source-mapping --uuid <UUID> --no-enabled` when returning to Fargate.

**Cost trap (billable):** four Fargate runs, Lambda invocations, CloudWatch Logs. Delete the Lambda function and mapping in milestone 9 teardown.

---

## Milestone 9: Codify and tear down

#### Why this matters, a concrete scenario
Six weeks later you need to demonstrate the project again. If the only record is a pile of console clicks, you will spend an evening reconstructing it, and you will probably miss a lifecycle rule or the scaling policy. A stack from code builds in minutes and destroys cleanly.

#### How it works
```
cd infra && uv run cdk deploy --all     -> bucket, notification, queues, ECR, cluster, task def, service, scaling target + policy, roles
cd infra && uv run cdk destroy --all    -> removal, with RemovalPolicy.DESTROY + auto_delete_objects on the bucket, force-delete on ECR
```
`ecs_patterns.QueueProcessingFargateService` builds most of this, but write the metric math yourself with `appscaling.TargetTrackingScalingPolicy` and a `cloudwatch.MathExpression(expression="m1 / m2", using_metrics={...})`, so the mechanism is visible in code. CDK-created names must match the DoD checks (for example `image-jobs`).

#### What changes
| File | What changes |
|---|---|
| `infra/app.py`, `infra/stacks/image_pipeline_stack.py` | One stack with every resource in this plan, tagged `Project=saa-d3-p1`. |
| `infra/cdk.json`, `infra/requirements` or `pyproject` | CDK app config. |
| `README.md` | "Build and destroy" commands and the final measurements table. |

#### Implementation checklist
1. First delete the hand-made resources (section 8, "Full teardown"), because CDK cannot adopt resources with the same names.
2. **Bootstrap once** (creates the CDK toolkit stack `CDKToolkit` in the account/Region). **Console path:** none (CDK bootstrap has no console wizard), you can inspect it at **Services → CloudFormation → Stacks → CDKToolkit**. **CLI path:**
   ```bash
   cd infra && uv run cdk bootstrap aws://${ACCOUNT_ID}/ap-southeast-2
   ```
3. **Deploy with one command:** `uv run cdk deploy --all --require-approval never`. Re-run the milestone 6 test with a short load (for example 300 images) to prove the rebuilt stack works.
4. **Verify the DoD queries** again (milestone 2 and 5 commands), then `uv run cdk destroy --all --force`.
5. Check nothing that bills remains with the tag query, plus direct checks for resources the tag API under-reports:
   ```bash
   aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=saa-d3-p1 --region ap-southeast-2 \
     --query "ResourceTagMappingList[].ResourceARN"
   aws ecs list-clusters ; aws sqs list-queues --queue-name-prefix image-jobs ; aws ecr describe-repositories --query "repositories[].repositoryName"
   aws logs describe-log-groups --log-group-name-prefix /ecs/saa-d3-p1
   ```
   Expected: empty lists. If `CDKToolkit` is shared with later projects, keep it (it costs pennies for its bucket).

---

## 4. Definition of done (checkable)

| # | Check | Command | Expected |
|---|---|---|---|
| 1 | Queue configuration | `aws sqs get-queue-attributes --queue-url $QUEUE_URL --attribute-names RedrivePolicy VisibilityTimeout ReceiveMessageWaitTimeSeconds` | `maxReceiveCount` 3, visibility timeout at least 5x measured processing time, wait time 20 |
| 2 | Event and queue policy | `aws s3api get-bucket-notification-configuration --bucket $BUCKET` and `aws sqs get-queue-attributes --queue-url $QUEUE_URL --attribute-names Policy` | Queue is the target for `s3:ObjectCreated:*` on `uploads/`. Policy has `aws:SourceArn` and `aws:SourceAccount` |
| 3 | Upload speed | README table from `upload.py` | 16 threads at least 2x single stream for one 50 MB file, both numbers recorded |
| 4 | Latency and scaling | `uv run python scripts/report.py ...` | p95 <= 60 s, task count > 1 in the spike and back to 1 within 20 min after load, thumbnails = 3 x originals |
| 5 | Scaling policy | `aws application-autoscaling describe-scaling-policies --service-namespace ecs` | Target tracking policy with customized metric expression `m1 / m2` |
| 6 | Failure handling | DLQ attributes after the corrupt upload and after `stop-task` | `ApproximateNumberOfMessages` = 5 in the DLQ, no good image missing thumbnails |
| 7 | Cost table | README | Cost per 1,000 images for at least 3 Fargate sizes and 1 Lambda memory setting, chosen configuration named with reason |
| 8 | Tests, IaC, teardown | `uv run pytest` (if D5 = yes), `cdk deploy --all`, then tag query after teardown | Tests pass, stack builds from `infra/` in one command, tag query returns nothing that bills |

---

## 5. Cost and teardown

### Expected spend
A few focused sessions of 1 to 2 hours each should cost a small number of US dollars, dominated by Fargate task time and Container Insights. Leaving 10 tasks running for a day costs far more. I have not put dollar figures here because prices change. Fill them from the pricing pages during milestone 8.

### Cost traps

| Trap | Why | Guard |
|---|---|---|
| Fargate service at max (10 tasks) | Billed per second per task, plus public IPv4 per task | Scale to 0 or delete at end of each session. Budget alert from milestone 0 |
| Container Insights | Metrics and logs billed | Delete the cluster at teardown. Keep metrics short-lived |
| Public IPv4 on tasks | Hourly charge each | Same as above |
| NAT gateway (NOT used) | The guide quotes about US$0.059 per hour and per GB in Sydney, about US$1.40 per day before data | Do not add. Use endpoints if you want private subnets (interface endpoints bill per AZ per hour) |
| Orphaned multipart parts | Billed until aborted | Lifecycle rule (milestone 1) |
| ECR images | Storage billed | Keep the last few tags only |
| S3 requests | 3,000 PUTs + 9,000 thumbnail PUTs per run | Delete test objects after recording numbers |
| Lambda left subscribed | Competes for messages and bills | Disable or delete mapping when not testing |

### Full teardown (do in this order)

**Console path:**
1. **ECS → Clusters → saa-d3-p1-cluster → Services → image-worker → Delete service** (tick **Force delete**).
2. Deregister the scalable target: no console action. Deleting the service removes the policy association. CLI check in step 3.
3. **ECS → Clusters → saa-d3-p1-cluster → Delete cluster.**
4. **Lambda → Functions → saa-d3-p1-resize → Actions → Delete function.**
5. **ECR → Repositories → saa-d3-p1/image-worker → Delete** (type `delete`).
6. **SQS → image-jobs → Delete**, then **image-jobs-dlq → Delete.**
7. **S3 → (bucket) → Empty**, then **Delete.**
8. **CloudWatch → Log groups → delete `/ecs/saa-d3-p1/image-worker` and `/aws/lambda/saa-d3-p1-resize`.**
9. **EC2 → Security Groups → saa-d3-p1-worker-sg → Delete.**
10. **IAM → Roles → delete `saa-d3-p1-exec-role`, `saa-d3-p1-task-role`, `saa-d3-p1-lambda-role`.**
11. **Billing → Budgets → saa-d3-p1-budget → Delete** (optional).

**CLI path:**
```bash
aws ecs update-service --cluster saa-d3-p1-cluster --service image-worker --desired-count 0
aws application-autoscaling delete-scaling-policy --service-namespace ecs --scalable-dimension ecs:service:DesiredCount \
  --resource-id service/saa-d3-p1-cluster/image-worker --policy-name sqs-backlog-per-task
aws application-autoscaling deregister-scalable-target --service-namespace ecs --scalable-dimension ecs:service:DesiredCount \
  --resource-id service/saa-d3-p1-cluster/image-worker
aws ecs delete-service --cluster saa-d3-p1-cluster --service image-worker --force
aws ecs delete-cluster --cluster saa-d3-p1-cluster
UUID=$(aws lambda list-event-source-mappings --function-name saa-d3-p1-resize --query "EventSourceMappings[0].UUID" --output text)
aws lambda delete-event-source-mapping --uuid $UUID ; aws lambda delete-function --function-name saa-d3-p1-resize
aws ecr delete-repository --repository-name saa-d3-p1/image-worker --force
aws sqs delete-queue --queue-url $QUEUE_URL ; aws sqs delete-queue --queue-url ${QUEUE_URL%image-jobs}image-jobs-dlq
aws s3 rm s3://$BUCKET --recursive ; aws s3api delete-bucket --bucket $BUCKET
aws logs delete-log-group --log-group-name /ecs/saa-d3-p1/image-worker ; aws logs delete-log-group --log-group-name /aws/lambda/saa-d3-p1-resize
aws ec2 delete-security-group --group-id $SG
for r in saa-d3-p1-exec-role saa-d3-p1-task-role saa-d3-p1-lambda-role; do
  for p in $(aws iam list-attached-role-policies --role-name $r --query "AttachedPolicies[].PolicyArn" --output text); do aws iam detach-role-policy --role-name $r --policy-arn $p; done
  for p in $(aws iam list-role-policies --role-name $r --query "PolicyNames[]" --output text); do aws iam delete-role-policy --role-name $r --policy-name $p; done
  aws iam delete-role --role-name $r
done
```
If you deployed through CDK, `cdk destroy --all` replaces everything above except the CDKToolkit stack.

### After every session checklist
- [ ] `aws ecs describe-services --cluster saa-d3-p1-cluster --services image-worker --query "services[0].desiredCount"` is 0, or the service is deleted.
- [ ] No Lambda event source mapping enabled.
- [ ] `aws sqs get-queue-attributes ... ApproximateNumberOfMessages` is 0 (no hidden work).
- [ ] Test objects in `uploads/` and `thumbs/` deleted if finished measuring.
- [ ] Budget alert inbox checked.
- [ ] Tag query returns only what you intend to keep.

---

## 6. Exam tie-in

### When to choose it over its nearest alternative

| Service | Choose it when | Nearest alternative and why it loses here |
|---|---|---|
| S3 multipart upload | Large files, unreliable links, need resume and parallelism | Single PUT: restarts from zero and one TCP stream rarely fills the link. Add Transfer Acceleration when users are far from the Region |
| S3 for storage | Unbounded growth, no capacity planning | EBS needs resizing, EFS costs more per GB for an object workload |
| SQS standard queue | Decoupling, absorbing spikes, at-least-once is acceptable | SNS pushes, does not hold work. EventBridge routes events but is not a work buffer. FIFO only if order or exactly-once dedup matters, with lower throughput |
| S3 event to SQS | Backlog must be visible and scalable | S3 to Lambda directly: simpler but no backlog metric and less control over concurrency |
| DLQ | Poison messages must not block the queue | No DLQ: infinite retry loop |
| ECS on Fargate | Containerized worker, no servers, per-task sizing | EC2 ASG: cheaper at steady high load, you patch AMIs. EKS: Kubernetes overhead for one worker |
| Lambda + SQS mapping | Short, spiky work, scale to zero | Fargate: better for long or heavy images, and when you need a fixed warm floor |
| Application Auto Scaling target tracking on backlog per task | Queue workers | Queue depth alone: does not fall as tasks are added. CPU: not the bottleneck signal while the queue is full |
| Graviton (Arm64) | Code and wheels support Arm64, lower cost per vCPU-hour | x86: needed only for x86-only binaries |
| Step Functions | Several dependent steps with retries | Not needed for one step |

### Exam-style scenarios this project makes concrete

1. *"Uploads must not be lost when the processing tier is slow or down."* Answer: put an SQS queue between S3 and the workers. You built it and watched messages wait.
2. *"The processing tier must scale independently of the web tier and avoid over-provisioning for peak."* Answer: Auto Scaling driven by backlog per task, with a floor of 1.
3. *"Which scaling metric scales the worker fleet in proportion to the work waiting?"* Answer: queue depth divided by running capacity (`m1 / m2`), target = acceptable latency / time per message.
4. *"Large files must upload reliably over unreliable connections from distant users."* Answer: S3 multipart upload (parallel, retryable parts), plus Transfer Acceleration if distance is the problem.
5. *"A message that cannot be processed keeps reappearing and blocks others."* Answer: dead-letter queue with a `maxReceiveCount`. You observed five messages arrive in it.

---

## 7. Risks and unverified items

| Item | Status |
|---|---|
| Total image count vs phase rates | The guide says 3,000 images, 5 per second for two minutes, then 50 per second for two minutes. Those two phases alone send 6,600. This plan treats 3,000 as the total. Confirm with the user. |
| Fargate Arm64 Sydney prices | Not stated here. Read from the Fargate pricing page in milestone 8 and record the date. |
| Fargate quota in a new account | Check before setting max 10 (milestone 0). |
| ECS console and metric math | AWS documents metric-math backlog scaling through the CLI. I could not confirm the console form exposes it. |
| Container Insights `RunningTaskCount` | Verified in AWS docs as the metric used in the example. If Container Insights is off there is no divisor data and scaling does not happen. A deleted-and-recreated cluster of the same name may not enable Insights for 7 days. |
| Lambda `MaximumConcurrency` minimum | The Lambda docs mention provisioned pollers min 2. The minimum for `MaximumConcurrency` itself is not restated in what I read. Use 20 as the guide says. |
| QEMU arm64 build speed in WSL2 | Works but slow. If painful, build in CloudShell or CodeBuild (not planned). |
| Guide's coverage map numbering | The map says P1 milestones 2, 5, and 7 cover "S3 event to SQS, DLQ, worker loss". DLQ and worker loss are in milestone 7 and scaling is milestone 5 in the build path. This plan follows the build path order. |
| `uv run pytest` DoD | Applies only if you accept unit tests (D5). |
