# Domain 2, Project 1: A decoupled order pipeline that survives a flash sale

**Status:** Draft, awaiting user approval. No code, folders, or AWS resources exist yet.

## The goal in plain English

**What you are building:** Imagine a small company that sells limited-edition merchandise in online "drops". Its old website did everything while the customer waited: charge the card, update stock, send the confirmation email. You will rebuild the order path so the site saves each order safely and answers at once. The slow jobs then run in the background, fed from waiting lines (queues) of work.

**Why it is worth building:** The last drop sold out in four minutes. About a fifth of orders timed out, a slow email service froze the whole site, and support spent a week finding customers who were charged but never got an email. The next drop is ten times bigger.

**What you will have at the end:**
- A load test of 500 orders per second for five minutes, with every accepted order saved and fast replies.
- A background job you broke on purpose, while the others and the website carried on and the bad message waited to be replayed.
- The same order sent twice, and only one order and one charge.
- Background workers that grow with the backlog and shrink when it clears.

**What you will learn for the exam:** Questions like "handle sudden spikes without losing orders" or "a failure in one component must not affect the others", where the answer is a queue, a fan-out, a retry rule or a scaling rule.

| Item | Value |
|---|---|
| Source of truth | `docs/domain/saa-c03-domain2-study-guide.html`, section `project-1` |
| Exam domain | Domain 2: Design Resilient Architectures |
| Exam task | Task 2.1: Design scalable and loosely coupled architectures |
| Exam skills | 2.1.1 event-driven design, 2.1.2 scaling per component, 2.1.3 loose coupling, 2.1.4 containers (Fargate and ECR), 2.1.5 serverless, 2.1.6 service choice per part, 2.1.7 purpose-built services |
| Project folder | `order-pipeline/` (new, independent: own `pyproject.toml`, `uv.lock`, `.python-version`, `.venv`, `src/`, `infra/`, `README.md`) |
| Region | `ap-southeast-2` (Sydney) only. No milestone leaves Sydney. |
| Tag and name prefix | Every resource: tag `Project=saa-d2-p1`, name prefix `saa-d2-p1-` |
| Read first (guide Chapter 1) | `t21-principles`, `t21-queues`, `t21-workflows`, `t21-apis`, `t21-serverless`, `t21-containers`, `t21-scaling`, `t21-data-tier`, Labs 1.1 and 1.2 |
| Domain 1 habits to reuse | AWS Budgets alert (Domain 1 cost safety), tag-finder script (Domain 1 Lab 0.3), `Project=` tagging |
| Modules copied from earlier projects | None. This is the first Domain 2 project. (Domain 1 Lab 0.3 tag finder is copied into `order-pipeline/tools/`, never imported.) |
| Optional gap lab | Lab M.1 (Comprehend and Polly, 10 minutes) pairs with skill 2.1.7. It is not part of this plan. Do it after Milestone 9 if you want the "input type picks the service" habit. |

Session setup used by every command in this plan (WSL2, run from `order-pipeline/`):

```bash
source .venv/bin/activate
export AWS_REGION=ap-southeast-2 AWS_DEFAULT_REGION=ap-southeast-2
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)   # never write this value into a file
export P=saa-d2-p1                                                                # name prefix and Project tag value
```

---

## 1. Goal and scope

### Technical inventory (reference, skip on first read)
The list below is the reference inventory. The milestones explain each piece. `POST /orders` makes an order durable and returns `202`. Everything slow happens behind queues.

| Requirement from the workshop | Design answer |
|---|---|
| 500 requests per second for 5 minutes, p99 accept latency under 300 ms, no acknowledged order lost | HTTP API, ingest Lambda, DynamoDB conditional put, one SNS publish, then `202` |
| Accept and process are separate, catch up within 2 minutes after the burst | SQS queues as buffers, consumers scale on backlog |
| Three independent consumers plus a workflow, failures isolated | SNS topic, 4 SQS queues (inventory, notify, analytics, fulfil), one DLQ each |
| Payment as a multi-step workflow with retries, stock released on decline | Step Functions Standard, Retry on `TransientError`, Catch on `PaymentDeclined` |
| No double order or double charge | Idempotency-Key as `order_id`, conditional put, idempotent consumers, execution named after `order_id` |
| Poison messages set aside, alarmed, replayable | `maxReceiveCount 5`, DLQ alarm, `start-message-move-task` |
| Workers follow the backlog, small floor when idle | `BacklogPerTask` custom metric, Application Auto Scaling target tracking, min 1 and max 10 |

### Out of scope
- Real payment, email, or analytics providers (all mocked).
- CloudFront, WAF, Cognito (stretch ideas in the guide).
- Transactional outbox with DynamoDB Streams and EventBridge Pipes (stretch).
- SQS FIFO (stretch comparison only).
- Any second Region. Keep the IaC parameterized by Region so Project 3 and the capstone can reuse it.
- AWS App Runner (closed to new customers on 30 April 2026) and ECS Express Mode (HTTP services only, no fit for a queue worker).

### Assumptions
- The account has a default VPC in `ap-southeast-2` (the Fargate service uses its public subnets, see Open decisions).
- Docker works inside WSL2 (Docker Desktop with WSL integration or Docker Engine in WSL).
- AWS credentials are available through the Domain 1 sign-in flow (`aws login` or equivalent). No long-lived keys are written anywhere.
- An AWS Budgets alert exists before Milestone 1 (Domain 1 cost safety).
- Python 3.13 for Lambda (`python3.13` runtime, as in Lab 1.2) and the container image.

---

## 2. Open decisions for the user

Reply with the options you want. Anything not answered uses the default.

| # | Decision | Options (one-line trade-off) | Default |
|---|---|---|---|
| D1 | Compute for the inventory worker | **ECS on Fargate** (no hosts, scales on a custom metric, costs more per vCPU-hour, tens of seconds to start a task). **Lambda** (simplest, scales to zero, 15-minute limit, one invocation per batch). **ECS on EC2** (cheaper for steady load, you run instances). **EKS** (only if you already run Kubernetes, $0.10 per cluster-hour control plane fee). **EC2 Auto Scaling group** (full control, you own AMI and supervisor). **App Runner**: not an option (closed to new customers). Milestone 9 records the Fargate-vs-Lambda decision with numbers. | **ECS on Fargate** |
| D2 | Infrastructure as code (in `infra/`) | **AWS CDK Python** (loops make four similar queues easy, synthesizes to CloudFormation). **SAM** (shortest for Lambda, API, queues, weak for ECS). **CloudFormation** (no tooling, verbose). **Terraform** (one tool across clouds, state to manage). **Console and CLI scripts** (fastest to start, hardest to tear down, so the tag is mandatory). | **CDK Python**. The checklists below show the Console and CLI/Boto3 path for every resource so you learn the API. The "What changes" tables name the CDK construct. |
| D3 | Interface | **API Gateway HTTP API plus Lambda** (no server, per-request fee). **FastAPI on Fargate behind an ALB** (closer to your usual code, no per-request fee, you scale and patch it). A plain Python script is the load-test client in every case. | **HTTP API plus Lambda** |
| D4 | Fargate networking | **Default VPC public subnets with public IP and a security group with no inbound rules** (free, acceptable for a learning run, note the trade-off in the README). **Private subnets plus NAT gateway** ($0.059 per hour plus $0.059 per GB in Sydney). **Private subnets plus interface endpoints** ($0.013 per endpoint per AZ per hour, ECR needs several). | **Public subnets** |
| D5 | Load generator | **asyncio plus httpx script** (no install beyond pip, fully scriptable). **Locust** (web UI, built-in percentiles). | **asyncio plus httpx** |
| D6 | Where to run the load generator | **WSL2 laptop** (free, p99 includes your internet round trip to Sydney, so 300 ms may not be reachable from far away). **Small EC2 instance in Sydney** (clean latency, small hourly cost, one more resource to delete). | **WSL2 laptop**, compare with API Gateway `Latency` metric (server side) |
| D7 | Load test and the workflow (see Risks R3) | **Sample**: 9 of 10 load-test orders skip the workflow, 1 of 10 goes through it (keeps Step Functions cost near $1). **Full**: all ~90,000 orders start an execution (about 360,000 state transitions, roughly $9 at the US East price of $0.000025 per transition, check the Sydney price). | **Sample** |
| D8 | Throttle for the 500 rps run (see Risks R1) | The workshop starts the route at 200 rps and burst 400 so you can see 429s, but the requirement is to accept 500 rps. **Two passes**: pass 1 at 200/400 proves 429 and no 5xx, pass 2 at 600/1200 proves p99 under 300 ms with nothing rejected. **One pass** at 200/400 only (cannot prove the 300 ms requirement at 500 rps). | **Two passes** |
| D9 | Unit tests | Do you want unit tests (pytest, moto or stubs) for the Lambda handlers and the worker? I will not add tests unless you say yes. | **Ask: not assumed** |
| D10 | Alarm email | Email address for the SNS alarm subscription (Milestone 9). | You provide it at Milestone 9 |

---

## 3. Architecture

```mermaid
flowchart LR
  C["Client or load generator"] --> AG["API Gateway HTTP API (route throttle)"]
  AG --> IN["Lambda: ingest"]
  IN --> DB["DynamoDB: orders (conditional put on order_id)"]
  IN --> T["SNS topic: order-placed"]
  T --> QI["SQS: inventory-q + DLQ"]
  T --> QN["SQS: notify-q + DLQ"]
  T --> QA["SQS: analytics-q + DLQ"]
  T --> QF["SQS: fulfil-q + DLQ"]
  QI --> WI["ECS service on Fargate: inventory worker"]
  QN --> LN["Lambda: notifier"]
  QA --> LA["Lambda: analytics writer"]
  LA --> S3["S3: analytics objects"]
  QF --> LS["Lambda: workflow starter"]
  LS --> SF["Step Functions Standard: fulfilment"]
  SF --> PAY["Lambda: charge payment (mock)"]
  SF --> DB
  WI --> INV["DynamoDB: inventory"]
  BM["Scheduler + Lambda: BacklogPerTask metric"] -.-> AS["Application Auto Scaling: target tracking"]
  AS -.-> WI
  AL["CloudWatch alarms"] -.-> SNSA["SNS topic: alarms (email)"]
```

```mermaid
sequenceDiagram
  participant Q as "fulfil-q"
  participant S as "Workflow starter"
  participant W as "Step Functions"
  participant P as "Charge payment Lambda"
  participant D as "DynamoDB orders and inventory"
  Q->>S: "OrderPlaced"
  S->>W: "StartExecution (name = order_id)"
  W->>P: "Invoke"
  P-->>W: "TransientError"
  W->>P: "Retry after backoff with jitter"
  P-->>W: "PaymentDeclined"
  W->>D: "Release stock, set status FAILED"
  W-->>W: "Fail state with error and cause"
```

### Data path in plain English
1. The client posts to `POST /orders` with an `Idempotency-Key` header. API Gateway applies the route throttle and invokes the ingest function.
2. Ingest validates the body and writes one row to `orders` with the condition "`order_id` does not exist". The first write wins. A repeat gets `ConditionalCheckFailedException`, reads the stored row, and returns the same answer.
3. Ingest publishes `OrderPlaced` to the SNS topic, then returns `202` with the order ID. The client waits for one database write and one publish, not for payment, stock, or email.
4. SNS copies the event into four queues. Each queue has its own DLQ and its own consumer, so a slow or broken consumer only grows its own backlog.
5. The inventory worker (Fargate) long-polls `inventory-q` and does a conditional decrement. The notifier and analytics writer are Lambda functions on SQS event source mappings. The starter Lambda begins one Step Functions execution per order, named after the order ID.
6. The workflow charges the card (retrying temporary errors), then marks the order `FULFILLED`. On `PaymentDeclined` it releases stock and marks the order `FAILED`.
7. A scheduled Lambda publishes `BacklogPerTask` once a minute. Application Auto Scaling keeps the inventory service near the target backlog per task.

### Decisions the exam asks you to defend
| Decision | Chosen | Nearest alternative | When the alternative wins |
|---|---|---|---|
| Idempotency | Conditional put, not a transaction | DynamoDB transaction | A single process owns several items that must change together |
| Fan-out | SNS to one SQS queue per consumer | EventBridge bus | Content-based routing, or AWS service events join the same flow |
| Front door | HTTP API to a function | HTTP API straight to SQS | You do not need a conditional write (cheaper, fewer parts) |
| Worker | Fargate for inventory, Lambda for the rest | All Lambda | Each message takes seconds and you want scale to zero |
| Queue type | Standard | FIFO | Strict order per group matters and throughput limits are acceptable |

---

## 4. Milestones

Something works after every milestone. Run the **verify** block before moving on. Commit nothing unless you ask for it.

### Milestone 1: Idempotent ingest function and the orders table

#### Why this matters
A phone user taps "Buy", the response is lost on a weak connection, and the app retries. Without an idempotency check the retry creates a second order and a second charge. In the last drop the support team spent a week finding customers who were charged but never emailed, so duplicates and gaps are the exact failure this pipeline must remove.

#### How it works
```
POST /orders  Idempotency-Key: k-123   (first call)
  ingest -> PutItem(orders, order_id=k-123, status=RECEIVED,
                    ConditionExpression=attribute_not_exists(order_id))   -> OK
  (later milestone: publish, then status=PLACED)  -> 202 {"order_id":"k-123"}

POST /orders  Idempotency-Key: k-123   (retry, same body)
  ingest -> PutItem(... same condition ...) -> ConditionalCheckFailedException
         -> GetItem(order_id=k-123) -> status PLACED -> 202 {"order_id":"k-123"}   same answer

POST /orders  Idempotency-Key: k-123   (different body)
  stored body_hash != new body_hash -> 422 idempotency_key_reused
```
Store a SHA-256 of the body on the row so a reused key with a different body is rejected instead of silently returning the old order. Validate the key against `^[A-Za-z0-9_-]{1,80}$`, because Step Functions execution names (Milestone 7) allow only safe characters and 80 characters.

#### What changes
| File | What changes |
|---|---|
| `order-pipeline/pyproject.toml`, `.python-version`, `uv.lock`, `.gitignore`, `README.md` | New project via `uv init`, add `boto3`, `httpx`, `pydantic` (dev: `ruff`). Git repo initialised. README skeleton. |
| `src/ingest/handler.py` | Parse HTTP API v2 event, validate with Pydantic, conditional put, return 202 or the stored order |
| `src/common/` | Shared helpers (logging, config from env vars). Copy into each Lambda zip, no cross-folder imports. |
| `infra/` (CDK) | `dynamodb.Table(billing_mode=PAY_PER_REQUEST)`, `lambda_.Function`, IAM grants. App-wide `Tags.of(app).add("Project","saa-d2-p1")`. |
| `tests/events/post_order.json` | Sample API Gateway v2 event used by `aws lambda invoke` |

#### Implementation checklist
1. **Create the orders table** (on-demand, partition key `order_id`).
   - **Console path:** **Services → DynamoDB → Tables → Create table → Table name** `saa-d2-p1-orders` → **Partition key** `order_id` (String) → **Table settings → Customize settings → Capacity mode → On-demand** → **Tags → Add new tag** `Project` = `saa-d2-p1` → **Create table**.
   - **CLI/Boto3 path:**
     ```bash
     aws dynamodb create-table --table-name $P-orders \
       --attribute-definitions AttributeName=order_id,AttributeType=S \
       --key-schema AttributeName=order_id,KeyType=HASH \
       --billing-mode PAY_PER_REQUEST --tags Key=Project,Value=$P
     aws dynamodb wait table-exists --table-name $P-orders
     ```
2. **Create the Lambda execution role** (least privilege: logs plus `PutItem`, `GetItem`, `UpdateItem` on this table only).
   - **Console path:** **Services → IAM → Roles → Create role → Trusted entity type: AWS service → Use case: Lambda → Next → Add permissions:** `AWSLambdaBasicExecutionRole` → **Role name** `saa-d2-p1-ingest-role` → **Tags** `Project=saa-d2-p1` → **Create role**. Then open the role → **Add permissions → Create inline policy → JSON** and paste the policy below, name it `orders-rw`.
   - **CLI/Boto3 path:**
     ```bash
     cat > /tmp/trust-lambda.json <<'EOF'
     {"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}
     EOF
     aws iam create-role --role-name $P-ingest-role --assume-role-policy-document file:///tmp/trust-lambda.json --tags Key=Project,Value=$P
     aws iam attach-role-policy --role-name $P-ingest-role --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
     aws iam put-role-policy --role-name $P-ingest-role --policy-name orders-rw --policy-document "{
       \"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",
       \"Action\":[\"dynamodb:PutItem\",\"dynamodb:GetItem\",\"dynamodb:UpdateItem\"],
       \"Resource\":\"arn:aws:dynamodb:$AWS_REGION:$ACCOUNT_ID:table/$P-orders\"}]}"
     ```
3. **Create the ingest function** (Python 3.13, 256 MB, 10 s timeout).
   - **Console path:** **Services → Lambda → Functions → Create function → Author from scratch → Function name** `saa-d2-p1-ingest` → **Runtime** Python 3.13 → **Architecture** x86_64 → **Change default execution role → Use an existing role** `saa-d2-p1-ingest-role` → **Create function**. **Code** tab → upload the zip. **Configuration → General configuration → Edit** (Memory 256 MB, Timeout 10 s). **Configuration → Environment variables → Edit** add `ORDERS_TABLE=saa-d2-p1-orders`. **Configuration → Tags** add `Project=saa-d2-p1`.
   - **CLI/Boto3 path:**
     ```bash
     mkdir -p build && (cd src && zip -qr ../build/ingest.zip ingest common)
     aws lambda create-function --function-name $P-ingest --runtime python3.13 \
       --handler ingest.handler.handler --zip-file fileb://build/ingest.zip \
       --role arn:aws:iam::$ACCOUNT_ID:role/$P-ingest-role --timeout 10 --memory-size 256 \
       --environment "Variables={ORDERS_TABLE=$P-orders}" --tags Project=$P
     aws lambda wait function-active-v2 --function-name $P-ingest
     ```
4. **Verify (twice, one row).**
   ```bash
   for i in 1 2; do
     aws lambda invoke --function-name $P-ingest --cli-binary-format raw-in-base64-out \
       --payload file://tests/events/post_order.json /tmp/out.json >/dev/null && cat /tmp/out.json; echo
   done
   aws dynamodb scan --table-name $P-orders --select COUNT --query Count
   ```
   Expected: both invocations print the same `order_id` with `"statusCode": 202`, and the scan prints `1`.

**Cost trap:** none (on-demand table and idle function cost cents). **Teardown:** deferred to the final teardown (section 6).

---

### Milestone 2: The API front door with a route throttle

#### Why this matters
A runaway client, or your own load test, can send 10,000 requests per second and exhaust the account's shared Lambda concurrency (default 1,000), taking every other function in the account down with it. A route-level throttle returns `429` early and cheaply, so the system degrades by rejecting some callers instead of failing everyone.

#### How it works
```
client -> HTTP API  (token bucket per route: rate 200/s, burst 400)
            |-- tokens left  -> invoke ingest -> 202
            |-- bucket empty -> 429 {"message":"Too Many Requests"}   (Lambda never invoked)
```
The bucket refills at the rate limit and holds up to the burst. The caller sees `429` and should retry with back-off and the same `Idempotency-Key`. The account-level API Gateway throttle (default 10,000 requests per second per Region) is shared by all APIs in Sydney, so a runaway load generator can throttle your other APIs.

#### What changes
| File | What changes |
|---|---|
| `infra/` (CDK) | `apigwv2.HttpApi`, `HttpLambdaIntegration`, route `POST /orders`, stage route settings (throttle) |
| `tools/post_order.sh` | `curl` helper that sends the header and a JSON body |
| `README.md` | Records the throttle values and why they changed between passes |

#### Implementation checklist
1. **Create the HTTP API with a Lambda proxy integration and the route.**
   - **Console path:** **Services → API Gateway → APIs → Create API → HTTP API → Build → Integrations → Add integration → Lambda →** function `saa-d2-p1-ingest` → **API name** `saa-d2-p1-orders-api` → **Next → Configure routes →** Method `POST`, Resource path `/orders` → **Next → Stages:** `$default`, **Auto-deploy** on → **Next → Create**. Add the tag `Project=saa-d2-p1` under **API → Tags**.
   - **CLI/Boto3 path:**
     ```bash
     API_ID=$(aws apigatewayv2 create-api --name $P-orders-api --protocol-type HTTP --tags Project=$P --query ApiId --output text)
     FN_ARN=$(aws lambda get-function --function-name $P-ingest --query Configuration.FunctionArn --output text)
     INT_ID=$(aws apigatewayv2 create-integration --api-id $API_ID --integration-type AWS_PROXY \
       --integration-uri $FN_ARN --payload-format-version 2.0 --query IntegrationId --output text)
     aws apigatewayv2 create-route --api-id $API_ID --route-key 'POST /orders' --target integrations/$INT_ID
     aws lambda add-permission --function-name $P-ingest --statement-id apigw-invoke \
       --action lambda:InvokeFunction --principal apigateway.amazonaws.com \
       --source-arn "arn:aws:execute-api:$AWS_REGION:$ACCOUNT_ID:$API_ID/*/*/orders"
     ```
2. **Create the `$default` stage with the route throttle** (start at 200 rps and burst 400).
   - **Console path:** **API Gateway → APIs → saa-d2-p1-orders-api → Stages → $default → Edit (Route throttling) →** select route `POST /orders` → **Rate** 200, **Burst** 400 → **Save**. Leave access logging and detailed metrics off.
   - **CLI/Boto3 path:**
     ```bash
     aws apigatewayv2 create-stage --api-id $API_ID --stage-name '$default' --auto-deploy \
       --route-settings '{"POST /orders":{"ThrottlingRateLimit":200,"ThrottlingBurstLimit":400}}' --tags Project=$P
     API_URL=$(aws apigatewayv2 get-api --api-id $API_ID --query ApiEndpoint --output text)
     ```
3. **Verify.**
   ```bash
   for i in 1 2; do
     curl -s -o - -w '  http=%{http_code}\n' -X POST "$API_URL/orders" -H 'Idempotency-Key: k-api-1' \
       -H 'content-type: application/json' -d '{"sku":"SKU-DROP-1","qty":1,"email":"a@shop.example"}'
   done
   aws dynamodb scan --table-name $P-orders --select COUNT --query Count
   ```
   Expected: two lines with the same `order_id` and `http=202`. The count has risen by exactly one.

**Cost trap:** HTTP API is billed per request (check the Sydney price). Access logging to CloudWatch Logs during the load test can cost more than the compute, so leave it off. **Teardown:** with the stack (section 6).

---

### Milestone 3: Fan-out with SNS, four SQS queues, and dead-letter queues

#### Why this matters
If three consumers read one queue they steal each other's messages. If the API calls them directly, the email provider's slow response holds every web thread again. A topic with one queue per consumer gives each its own backlog, retry policy, and DLQ, so the notifier can fall an hour behind while inventory and the API carry on.

#### How it works
```
ingest --publish--> SNS order-placed --+--> inventory-q  (DLQ after 5 receives)
                                       +--> notify-q     (DLQ after 5 receives)
                                       +--> analytics-q  (DLQ after 5 receives)
                                       +--> fulfil-q     (DLQ after 5 receives)

receive #1 fails -> message invisible for VisibilityTimeout -> reappears
receive #5 fails -> next time SQS moves it to <queue>-dlq  (ApproximateReceiveCount > maxReceiveCount)
```
Ingest writes first, then publishes. If the publish fails, ingest returns an error and leaves the row at `RECEIVED`. The client retries with the same key, ingest finds `RECEIVED`, and republishes. When publish succeeds ingest sets `PLACED`. This leaves a small window (crash after the put and before the publish) that the retry closes. The permanent fix is the outbox pattern in the guide's stretch ideas.

#### What changes
| File | What changes |
|---|---|
| `infra/scripts/create_fanout.py` | Boto3 script (also the CDK reference): topic, 4 queues, 4 DLQs, policies, subscriptions |
| `src/ingest/handler.py` | Publish after the put, `UpdateItem` to `PLACED`, error on publish failure, republish on `RECEIVED` |
| `infra/` (CDK) | `sns.Topic`, `sqs.Queue` x8 in a loop with `dead_letter_queue`, `SqsSubscription(raw_message_delivery=True)` |
| IAM | Ingest role gains `sns:Publish` on the topic ARN |

#### Implementation checklist
1. **Create the topic, four queues, and four DLQs, with queue policies that allow only this topic.** Settings: DLQ retention 14 days, source queue long polling 20 s, `maxReceiveCount` 5. Visibility timeouts follow the "at least 6 times the function timeout" guidance: `inventory-q` 60 s (worker), `notify-q` 30 s (function timeout 5 s), `analytics-q` 60 s (function timeout 10 s), `fulfil-q` 30 s (function timeout 5 s).
   - **Console path:** **Services → SNS → Topics → Create topic → Type: Standard → Name** `saa-d2-p1-order-placed` → **Tags** `Project=saa-d2-p1` → **Create topic**. Then **Services → SQS → Queues → Create queue → Type: Standard → Name** `saa-d2-p1-inventory-dlq` → **Message retention period** 14 days → **Create queue**. Create the source queue `saa-d2-p1-inventory-q` → **Visibility timeout** 60 s → **Receive message wait time** 20 s → **Dead-letter queue → Enabled →** choose the DLQ → **Maximum receives** 5 → **Access policy → Advanced →** paste the policy from the script (`aws:SourceArn` equals the topic ARN) → **Create queue**. Repeat for `notify`, `analytics`, `fulfil`. For each queue open **SNS subscriptions → Subscribe to Amazon SNS topic →** choose the topic, then in **SNS → Topics → Subscriptions →** open the subscription → **Edit → Enable raw message delivery**.
   - **CLI/Boto3 path:** save as `infra/scripts/create_fanout.py` and run `python infra/scripts/create_fanout.py`:
     ```python
     """Create the order-placed topic, four queues with DLQs, topic-only queue policies, and raw subscriptions."""
     import json
     import boto3

     REGION, P = "ap-southeast-2", "saa-d2-p1"
     QUEUES = {"inventory": 60, "notify": 30, "analytics": 60, "fulfil": 30}   # name -> visibility timeout (s)
     sns, sqs = boto3.client("sns", region_name=REGION), boto3.client("sqs", region_name=REGION)

     topic_arn = sns.create_topic(Name=f"{P}-order-placed", Tags=[{"Key": "Project", "Value": P}])["TopicArn"]

     def make(name: str, attrs: dict) -> tuple[str, str]:
         """Create a queue and return its URL and ARN."""
         url = sqs.create_queue(QueueName=name, Attributes=attrs, tags={"Project": P})["QueueUrl"]
         arn = sqs.get_queue_attributes(QueueUrl=url, AttributeNames=["QueueArn"])["Attributes"]["QueueArn"]
         return url, arn

     for q, vis in QUEUES.items():
         _, dlq_arn = make(f"{P}-{q}-dlq", {"MessageRetentionPeriod": "1209600"})
         url, arn = make(f"{P}-{q}-q", {
             "VisibilityTimeout": str(vis), "ReceiveMessageWaitTimeSeconds": "20",
             "RedrivePolicy": json.dumps({"deadLetterTargetArn": dlq_arn, "maxReceiveCount": "5"})})
         policy = {"Version": "2012-10-17", "Statement": [{
             "Effect": "Allow", "Principal": {"Service": "sns.amazonaws.com"}, "Action": "sqs:SendMessage",
             "Resource": arn, "Condition": {"ArnEquals": {"aws:SourceArn": topic_arn}}}]}
         sqs.set_queue_attributes(QueueUrl=url, Attributes={"Policy": json.dumps(policy)})
         sns.subscribe(TopicArn=topic_arn, Protocol="sqs", Endpoint=arn, Attributes={"RawMessageDelivery": "true"})
         print(q, url)
     print("topic", topic_arn)
     ```
2. **Allow ingest to publish and pass the topic ARN.**
   - **Console path:** **IAM → Roles → saa-d2-p1-ingest-role → Add permissions → Create inline policy →** action `sns:Publish`, resource the topic ARN → name `publish-order-placed`. **Lambda → saa-d2-p1-ingest → Configuration → Environment variables → Edit** add `TOPIC_ARN`.
   - **CLI/Boto3 path:**
     ```bash
     TOPIC_ARN=arn:aws:sns:$AWS_REGION:$ACCOUNT_ID:$P-order-placed
     aws iam put-role-policy --role-name $P-ingest-role --policy-name publish-order-placed --policy-document \
       "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":\"sns:Publish\",\"Resource\":\"$TOPIC_ARN\"}]}"
     aws lambda update-function-configuration --function-name $P-ingest \
       --environment "Variables={ORDERS_TABLE=$P-orders,TOPIC_ARN=$TOPIC_ARN}"
     ```
3. **Redeploy the function code, post one order, read one copy from each queue.**
   ```bash
   (cd src && zip -qr ../build/ingest.zip ingest common) && aws lambda update-function-code --function-name $P-ingest --zip-file fileb://build/ingest.zip >/dev/null
   curl -s -X POST "$API_URL/orders" -H 'Idempotency-Key: k-fan-1' -H 'content-type: application/json' \
     -d '{"sku":"SKU-DROP-1","qty":1,"email":"a@shop.example"}'; echo
   for q in inventory notify analytics fulfil; do
     URL=$(aws sqs get-queue-url --queue-name $P-$q-q --query QueueUrl --output text)
     echo "$q: $(aws sqs receive-message --queue-url $URL --wait-time-seconds 5 --query 'Messages[0].Body' --output text)"
   done
   ```
   Expected: four lines, each containing `k-fan-1`. Clear the leftovers: `aws sqs purge-queue --queue-url $URL` (allowed once per 60 seconds per queue).

**Cost trap:** none material. **Teardown:** with the stack.

---

### Milestone 4: Lambda consumers (notifier and analytics writer)

#### Why this matters
SQS delivers at least once, so the notifier will sometimes see the same order twice. Without a guard the customer gets two emails. And when one message in a batch of ten is bad, a naive handler fails the whole batch, so nine good messages are retried and one bad message drags the rest toward the DLQ.

#### How it works
```
notify-q --batch of 10--> Lambda notifier (max concurrency 10)
   for each record:
     conditional PutItem(notifications, order_id)  -> new?  "send" email (log)
                                                   -> exists? no-op (duplicate)
     exception on one record -> add its messageId to batchItemFailures
   return {"batchItemFailures":[{"itemIdentifier":"<bad id>"}]}
   SQS deletes the 9 good messages, returns only the bad one after the visibility timeout
```
`ReportBatchItemFailures` must be set on the event source mapping and the function must return the failure list, otherwise any exception retries the whole batch. Maximum concurrency 10 (the minimum allowed is 2) stops a deep backlog from consuming the account's shared 1,000 Lambda concurrency. Set the visibility timeout to at least six times the function timeout.

#### What changes
| File | What changes |
|---|---|
| `src/notifier/handler.py` | Batch loop, conditional put into `saa-d2-p1-notifications`, partial batch response, `FAIL_ORDER_IDS` env var for failure injection |
| `src/analytics/handler.py` | Writes one new S3 object per batch with one JSON line per order (S3 has no append, see Risks R6) |
| `infra/` (CDK) | `dynamodb.Table` notifications, `s3.Bucket` (block public access, 7-day lifecycle expiry, `auto_delete_objects`), two functions, `SqsEventSource(batch_size=10, report_batch_item_failures=True, max_concurrency=10)` |
| IAM | Notifier: `dynamodb:PutItem` on notifications, SQS consume on `notify-q`. Analytics: `s3:PutObject` on `analytics/*`, SQS consume on `analytics-q`. |

#### Implementation checklist
1. **Create the notifications table and the analytics bucket.**
   - **Console path:** **DynamoDB → Create table → Table name** `saa-d2-p1-notifications`, **Partition key** `order_id` (String), On-demand, tag `Project`. **Services → S3 → Create bucket → Bucket name** `saa-d2-p1-analytics-<ACCOUNT_ID>` → **Region** Asia Pacific (Sydney) → **Block all public access** on → **Tags** `Project=saa-d2-p1` → **Create bucket**. Open it → **Management → Lifecycle rules → Create lifecycle rule →** name `expire-7d`, apply to all objects, **Expire current versions of objects** after 7 days.
   - **CLI/Boto3 path:**
     ```bash
     aws dynamodb create-table --table-name $P-notifications \
       --attribute-definitions AttributeName=order_id,AttributeType=S --key-schema AttributeName=order_id,KeyType=HASH \
       --billing-mode PAY_PER_REQUEST --tags Key=Project,Value=$P
     B=$P-analytics-$ACCOUNT_ID
     aws s3api create-bucket --bucket $B --region $AWS_REGION --create-bucket-configuration LocationConstraint=$AWS_REGION
     aws s3api put-public-access-block --bucket $B --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
     aws s3api put-bucket-tagging --bucket $B --tagging "TagSet=[{Key=Project,Value=$P}]"
     aws s3api put-bucket-lifecycle-configuration --bucket $B --lifecycle-configuration \
       '{"Rules":[{"ID":"expire-7d","Status":"Enabled","Filter":{},"Expiration":{"Days":7}}]}'
     ```
2. **Create the two roles and functions** (Python 3.13, notifier timeout 5 s, analytics timeout 10 s, 256 MB each). Roles follow the trust policy from Milestone 1, with `AWSLambdaBasicExecutionRole` plus inline policies from the "What changes" table (use `sqs:ReceiveMessage`, `sqs:DeleteMessage`, `sqs:GetQueueAttributes` on the single queue ARN).
   - **Console path:** **IAM → Roles → Create role** twice (`saa-d2-p1-notifier-role`, `saa-d2-p1-analytics-role`) with inline policies. **Lambda → Create function → Author from scratch →** `saa-d2-p1-notifier` / `saa-d2-p1-analytics`, existing role, upload zip, set **Timeout** and **Environment variables** (`NOTIF_TABLE`, `ANALYTICS_BUCKET`).
   - **CLI/Boto3 path:**
     ```bash
     for f in notifier analytics; do
       aws iam create-role --role-name $P-$f-role --assume-role-policy-document file:///tmp/trust-lambda.json --tags Key=Project,Value=$P
       aws iam attach-role-policy --role-name $P-$f-role --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
     done
     NQ=$(aws sqs get-queue-attributes --queue-url $(aws sqs get-queue-url --queue-name $P-notify-q --query QueueUrl --output text) --attribute-names QueueArn --query Attributes.QueueArn --output text)
     AQ=$(aws sqs get-queue-attributes --queue-url $(aws sqs get-queue-url --queue-name $P-analytics-q --query QueueUrl --output text) --attribute-names QueueArn --query Attributes.QueueArn --output text)
     aws iam put-role-policy --role-name $P-notifier-role --policy-name consume-and-record --policy-document \
       "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":[\"sqs:ReceiveMessage\",\"sqs:DeleteMessage\",\"sqs:GetQueueAttributes\"],\"Resource\":\"$NQ\"},{\"Effect\":\"Allow\",\"Action\":\"dynamodb:PutItem\",\"Resource\":\"arn:aws:dynamodb:$AWS_REGION:$ACCOUNT_ID:table/$P-notifications\"}]}"
     aws iam put-role-policy --role-name $P-analytics-role --policy-name consume-and-write --policy-document \
       "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":[\"sqs:ReceiveMessage\",\"sqs:DeleteMessage\",\"sqs:GetQueueAttributes\"],\"Resource\":\"$AQ\"},{\"Effect\":\"Allow\",\"Action\":\"s3:PutObject\",\"Resource\":\"arn:aws:s3:::$P-analytics-$ACCOUNT_ID/analytics/*\"}]}"
     (cd src && zip -qr ../build/notifier.zip notifier common && zip -qr ../build/analytics.zip analytics common)
     sleep 10   # IAM propagation
     aws lambda create-function --function-name $P-notifier --runtime python3.13 --handler notifier.handler.handler \
       --zip-file fileb://build/notifier.zip --role arn:aws:iam::$ACCOUNT_ID:role/$P-notifier-role --timeout 5 --memory-size 256 \
       --environment "Variables={NOTIF_TABLE=$P-notifications,FAIL_ORDER_IDS=}" --tags Project=$P
     aws lambda create-function --function-name $P-analytics --runtime python3.13 --handler analytics.handler.handler \
       --zip-file fileb://build/analytics.zip --role arn:aws:iam::$ACCOUNT_ID:role/$P-analytics-role --timeout 10 --memory-size 256 \
       --environment "Variables={ANALYTICS_BUCKET=$P-analytics-$ACCOUNT_ID}" --tags Project=$P
     ```
3. **Attach each function to its queue** (batch size 10, partial batch responses, maximum concurrency 10).
   - **Console path:** **Lambda → saa-d2-p1-notifier → Configuration → Triggers → Add trigger → SQS →** queue `saa-d2-p1-notify-q` → **Batch size** 10 → **Report batch item failures** on → **Maximum concurrency** 10 → **Add**. Repeat for the analytics function and `saa-d2-p1-analytics-q`.
   - **CLI/Boto3 path:**
     ```bash
     aws lambda create-event-source-mapping --function-name $P-notifier --event-source-arn $NQ \
       --batch-size 10 --function-response-types ReportBatchItemFailures --scaling-config MaximumConcurrency=10
     aws lambda create-event-source-mapping --function-name $P-analytics --event-source-arn $AQ \
       --batch-size 10 --function-response-types ReportBatchItemFailures --scaling-config MaximumConcurrency=10
     ```
4. **Verify, including one injected failure.**
   ```bash
   aws lambda update-function-configuration --function-name $P-notifier \
     --environment "Variables={NOTIF_TABLE=$P-notifications,FAIL_ORDER_IDS=k-bad-1}"
   for k in k-ok-1 k-bad-1 k-ok-2; do
     curl -s -o /dev/null -X POST "$API_URL/orders" -H "Idempotency-Key: $k" -H 'content-type: application/json' \
       -d '{"sku":"SKU-DROP-1","qty":1,"email":"a@shop.example"}'; done
   sleep 20
   aws dynamodb scan --table-name $P-notifications --select COUNT --query Count     # expect 2 (k-bad-1 is absent)
   aws sqs get-queue-attributes --queue-url $(aws sqs get-queue-url --queue-name $P-notify-q --query QueueUrl --output text) \
     --attribute-names ApproximateNumberOfMessagesNotVisible --query Attributes   # expect the bad one in flight
   aws s3 ls s3://$P-analytics-$ACCOUNT_ID/analytics/ --recursive | head
   ```
   Expected: only `k-bad-1` keeps returning to `notify-q`, and after five receives it lands in `saa-d2-p1-notify-dlq` (roughly five visibility timeouts, about 2.5 minutes). Analytics objects exist for all three orders. Then clear `FAIL_ORDER_IDS` and purge the DLQ.

**Cost trap:** an unbounded Lambda consumer on a deep backlog can burn shared concurrency. Max concurrency 10 is the guard. **Teardown:** with the stack.

---

### Milestone 5: The inventory worker as a container on Fargate

#### Why this matters
Inventory is the one consumer where a long-lived process pays: it keeps a warm connection pool and a product cache, and it may need jobs longer than Lambda's 15-minute limit. During the last drop an in-place deploy killed a half-finished stock update, and the stock count went wrong. A worker that deletes the message only after success, and finishes its current message on `SIGTERM`, makes deploys and scale-in safe.

#### How it works
```
ECS task start
  loop: ReceiveMessage(inventory-q, WaitTimeSeconds=20, Max=10)
          for each msg: UpdateItem(inventory, sku) SET stock = stock - :q  IF stock >= :q
                         success   -> DeleteMessage
                         insufficient stock -> mark order OUT_OF_STOCK, DeleteMessage
                         other error -> leave the message (it returns after visibility timeout)
SIGTERM (scale-in or deploy)
  set stop flag -> finish the message in hand -> exit 0   (ECS waits stopTimeout, default 30 s)
```
Conditional decrement means a repeat delivery cannot oversell. Record the order ID in a `processed` marker (conditional put) in the same transaction if you want exactly-once decrements, since a repeat of an already-applied decrement would otherwise subtract twice.

#### What changes
| File | What changes |
|---|---|
| `src/inventory_worker/worker.py`, `Dockerfile`, `requirements` via `uv export` | Long-poll loop, conditional decrement with processed marker, SIGTERM handler, WARNING-level logging |
| `infra/` (CDK) | `ecr.Repository(image_tag_mutability=IMMUTABLE)`, `ecs.Cluster`, `FargateTaskDefinition`, `FargateService(assign_public_ip=True)`, `inventory` table, log group with 3-day retention |
| `tools/seed_inventory.py` | Puts `SKU-DROP-1` with `stock=1000000` so load tests do not run out |

#### Implementation checklist
1. **Create the inventory table and seed it.**
   - **Console path:** **DynamoDB → Create table → Table name** `saa-d2-p1-inventory`, **Partition key** `sku` (String), On-demand, tag `Project`. **Explore items → Create item →** `sku=SKU-DROP-1`, `stock` (Number) `1000000`.
   - **CLI/Boto3 path:**
     ```bash
     aws dynamodb create-table --table-name $P-inventory --attribute-definitions AttributeName=sku,AttributeType=S \
       --key-schema AttributeName=sku,KeyType=HASH --billing-mode PAY_PER_REQUEST --tags Key=Project,Value=$P
     aws dynamodb wait table-exists --table-name $P-inventory
     aws dynamodb put-item --table-name $P-inventory --item '{"sku":{"S":"SKU-DROP-1"},"stock":{"N":"1000000"}}'
     ```
2. **Create the private ECR repository, build, and push the image.**
   - **Console path:** **Services → ECR → Private registry → Repositories → Create repository → Repository name** `saa-d2-p1-inventory-worker` → **Image tag mutability** Immutable → **Image scan settings → Scan on push** on → **Tags** `Project=saa-d2-p1` → **Create**. Open the repository → **View push commands** and run them.
   - **CLI/Boto3 path:**
     ```bash
     aws ecr create-repository --repository-name $P-inventory-worker --image-tag-mutability IMMUTABLE \
       --image-scanning-configuration scanOnPush=true --tags Key=Project,Value=$P
     ECR=$ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com
     aws ecr get-login-password | docker login --username AWS --password-stdin $ECR
     docker build -t $ECR/$P-inventory-worker:0.1.0 src/inventory_worker
     docker push $ECR/$P-inventory-worker:0.1.0
     ```
3. **Create the cluster, log group, two IAM roles, and the security group.** The execution role pulls the image and writes logs (managed policy `AmazonECSTaskExecutionRolePolicy`). The task role holds only the queue and table permissions.
   - **Console path:** **ECS → Clusters → Create cluster → Cluster name** `saa-d2-p1-cluster` → **Infrastructure: AWS Fargate** → **Tags** → **Create**. **CloudWatch → Log groups → Create log group** `/ecs/saa-d2-p1-inventory-worker`, **Retention** 3 days. **IAM → Roles → Create role → Trusted entity: AWS service → Elastic Container Service Task →** attach `AmazonECSTaskExecutionRolePolicy` (name `saa-d2-p1-exec-role`). Create `saa-d2-p1-worker-task-role` the same way with an inline policy (`sqs:ReceiveMessage`, `sqs:DeleteMessage`, `sqs:GetQueueAttributes` on `inventory-q`; `dynamodb:UpdateItem`, `dynamodb:PutItem` on `inventory` and `orders`). **EC2 → Security groups → Create** `saa-d2-p1-worker-sg` in the default VPC with **no inbound rules** (outbound all).
   - **CLI/Boto3 path:**
     ```bash
     aws ecs create-cluster --cluster-name $P-cluster --tags key=Project,value=$P
     aws logs create-log-group --log-group-name /ecs/$P-inventory-worker --tags Project=$P
     aws logs put-retention-policy --log-group-name /ecs/$P-inventory-worker --retention-in-days 3
     cat > /tmp/trust-ecs.json <<'EOF'
     {"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ecs-tasks.amazonaws.com"},"Action":"sts:AssumeRole"}]}
     EOF
     aws iam create-role --role-name $P-exec-role --assume-role-policy-document file:///tmp/trust-ecs.json --tags Key=Project,Value=$P
     aws iam attach-role-policy --role-name $P-exec-role --policy-arn arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy
     aws iam create-role --role-name $P-worker-task-role --assume-role-policy-document file:///tmp/trust-ecs.json --tags Key=Project,Value=$P
     IQ=$(aws sqs get-queue-attributes --queue-url $(aws sqs get-queue-url --queue-name $P-inventory-q --query QueueUrl --output text) --attribute-names QueueArn --query Attributes.QueueArn --output text)
     aws iam put-role-policy --role-name $P-worker-task-role --policy-name worker-access --policy-document \
       "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":[\"sqs:ReceiveMessage\",\"sqs:DeleteMessage\",\"sqs:GetQueueAttributes\"],\"Resource\":\"$IQ\"},{\"Effect\":\"Allow\",\"Action\":[\"dynamodb:UpdateItem\",\"dynamodb:PutItem\"],\"Resource\":[\"arn:aws:dynamodb:$AWS_REGION:$ACCOUNT_ID:table/$P-inventory\",\"arn:aws:dynamodb:$AWS_REGION:$ACCOUNT_ID:table/$P-orders\"]}]}"
     VPC=$(aws ec2 describe-vpcs --filters Name=is-default,Values=true --query 'Vpcs[0].VpcId' --output text)
     SG=$(aws ec2 create-security-group --group-name $P-worker-sg --description "saa-d2-p1 worker, no inbound" --vpc-id $VPC \
       --tag-specifications "ResourceType=security-group,Tags=[{Key=Project,Value=$P}]" --query GroupId --output text)
     SUBNETS=$(aws ec2 describe-subnets --filters Name=default-for-az,Values=true --query 'Subnets[].SubnetId' --output text | tr '\t' ',')
     ```
4. **Register the task definition and create the service** (0.25 vCPU, 512 MB, two tasks).
   - **Console path:** **ECS → Task definitions → Create new task definition → Task definition family** `saa-d2-p1-inventory-worker` → **Launch type** AWS Fargate, **OS/Architecture** Linux/X86_64, **CPU** .25 vCPU, **Memory** 0.5 GB → **Task role** `saa-d2-p1-worker-task-role`, **Task execution role** `saa-d2-p1-exec-role` → **Container** name `worker`, **Image URI** the ECR image, **Stop timeout** 30, environment `INVENTORY_QUEUE_URL`, `INVENTORY_TABLE`, `LOG_LEVEL=WARNING`, log driver `awslogs` → **Create**. **ECS → Clusters → saa-d2-p1-cluster → Services → Create → Compute options: Launch type FARGATE →** family above, **Service name** `saa-d2-p1-inventory-worker`, **Desired tasks** 2, **Networking →** default VPC, all subnets, security group `saa-d2-p1-worker-sg`, **Public IP** Turned on → **Create**.
   - **CLI/Boto3 path:**
     ```bash
     QURL=$(aws sqs get-queue-url --queue-name $P-inventory-q --query QueueUrl --output text)
     cat > infra/ecs/taskdef.json <<EOF
     {"family":"$P-inventory-worker","networkMode":"awsvpc","requiresCompatibilities":["FARGATE"],"cpu":"256","memory":"512",
      "runtimePlatform":{"cpuArchitecture":"X86_64","operatingSystemFamily":"LINUX"},
      "executionRoleArn":"arn:aws:iam::$ACCOUNT_ID:role/$P-exec-role","taskRoleArn":"arn:aws:iam::$ACCOUNT_ID:role/$P-worker-task-role",
      "containerDefinitions":[{"name":"worker","image":"$ECR/$P-inventory-worker:0.1.0","essential":true,"stopTimeout":30,
        "environment":[{"name":"INVENTORY_QUEUE_URL","value":"$QURL"},{"name":"INVENTORY_TABLE","value":"$P-inventory"},{"name":"LOG_LEVEL","value":"WARNING"}],
        "logConfiguration":{"logDriver":"awslogs","options":{"awslogs-group":"/ecs/$P-inventory-worker","awslogs-region":"$AWS_REGION","awslogs-stream-prefix":"worker"}}}],
      "tags":[{"key":"Project","value":"$P"}]}
     EOF
     aws ecs register-task-definition --cli-input-json file://infra/ecs/taskdef.json
     aws ecs create-service --cluster $P-cluster --service-name $P-inventory-worker --task-definition $P-inventory-worker \
       --desired-count 2 --launch-type FARGATE --propagate-tags SERVICE --tags key=Project,value=$P \
       --network-configuration "awsvpcConfiguration={subnets=[$SUBNETS],securityGroups=[$SG],assignPublicIp=ENABLED}"
     aws ecs wait services-stable --cluster $P-cluster --services $P-inventory-worker
     ```
5. **Verify that messages drain and stock decrements.**
   ```bash
   python tools/send_inventory_messages.py --count 1000        # sends 1,000 messages straight to inventory-q
   sleep 60
   aws sqs get-queue-attributes --queue-url $QURL --attribute-names ApproximateNumberOfMessages ApproximateNumberOfMessagesNotVisible
   aws dynamodb get-item --table-name $P-inventory --key '{"sku":{"S":"SKU-DROP-1"}}' --query Item.stock.N --output text
   aws ecs describe-services --cluster $P-cluster --services $P-inventory-worker --query 'services[0].[runningCount,desiredCount]'
   ```
   Expected: both queue counts reach `0`, `stock` equals `1000000 - 1000 - (earlier orders)`, and `[2, 2]` tasks. Record messages per second per task from the time to drain 1,000 messages. Milestone 6 needs that number.

**Cost trap:** a Fargate service left at its minimum bills every hour. Scale to 0 or delete the service when you stop. Public IPv4 addresses on tasks bill hourly. An image pull in private subnets with no endpoints needs a NAT gateway (decision D4). **Teardown:** `aws ecs update-service --cluster $P-cluster --service $P-inventory-worker --desired-count 0`, then delete with the stack.

---

### Milestone 6: Backlog-based scaling

#### Why this matters
CPU does not reflect a backlog. A worker waiting on DynamoDB sits at 15% CPU while 80,000 messages queue up, so a CPU policy never scales out. On the other side, a fixed fleet of 10 tasks idles all night and bills all night.

#### How it works
Backlog per task is "visible messages divided by running tasks". The scaling target is derived from throughput:

```
target_backlog_per_task = measured_msgs_per_second_per_task x acceptable_latency_seconds
example (illustrative, replace with your Milestone 5 number):  40 msg/s x 30 s = 1,200

every minute:  Scheduler -> metric Lambda
   visible = SQS ApproximateNumberOfMessagesVisible(inventory-q)
   running = ECS runningCount            (use max(running, 1) to avoid division by zero)
   put_metric_data(SAA-D2-P1/BacklogPerTask = visible / max(running, 1), Dimension QueueName)

Application Auto Scaling target tracking (target = 1,200, min 1, max 10)
   backlog/task 4,000 -> desired = ceil(running x 4,000 / 1,200) -> scale out
   queue empty        -> metric -> 0 -> scale in (slowly) to the floor of 1
```
Target tracking is deliberately fast out and slow in. The alarms it creates need a few consecutive one-minute data points to scale out and many more (about fifteen) to scale in, so "back in" takes around 15 minutes after the queue empties. Open the two alarms Application Auto Scaling creates (names start `TargetTracking-service/saa-d2-p1-cluster/...`) and read their evaluation periods before you rely on timings. A new Fargate task also needs tens of seconds to start.

#### What changes
| File | What changes |
|---|---|
| `src/backlog_metric/handler.py` | Reads queue depth and ECS `runningCount`, publishes `BacklogPerTask` |
| `infra/` (CDK) | `scheduler.CfnSchedule` (rate 1 minute), function and role, `appscaling.ScalableTarget` (min 1, max 10), `TargetTrackingScalingPolicy` with a custom metric |
| `tools/send_inventory_messages.py` | Bulk sender for 5,000 test messages (`send_message_batch`, 10 per call) |
| `README.md` | Measured msgs per second per task and the chosen target value with the arithmetic |

#### Implementation checklist
1. **Create the metric function and its role** (permissions: `sqs:GetQueueAttributes` on `inventory-q`, `ecs:DescribeServices` on the service, `cloudwatch:PutMetricData` with condition `cloudwatch:namespace = SAA-D2-P1`).
   - **Console path:** **IAM → Roles → Create role → Lambda →** `saa-d2-p1-backlog-role` with `AWSLambdaBasicExecutionRole` and an inline policy. **Lambda → Create function** `saa-d2-p1-backlog-metric` (Python 3.13, timeout 15 s) → upload the zip → **Environment variables** `QUEUE_URL`, `CLUSTER`, `SERVICE`.
   - **CLI/Boto3 path:**
     ```bash
     aws iam create-role --role-name $P-backlog-role --assume-role-policy-document file:///tmp/trust-lambda.json --tags Key=Project,Value=$P
     aws iam attach-role-policy --role-name $P-backlog-role --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
     aws iam put-role-policy --role-name $P-backlog-role --policy-name backlog-read-publish --policy-document \
       "{\"Version\":\"2012-10-17\",\"Statement\":[
         {\"Effect\":\"Allow\",\"Action\":\"sqs:GetQueueAttributes\",\"Resource\":\"$IQ\"},
         {\"Effect\":\"Allow\",\"Action\":\"ecs:DescribeServices\",\"Resource\":\"arn:aws:ecs:$AWS_REGION:$ACCOUNT_ID:service/$P-cluster/$P-inventory-worker\"},
         {\"Effect\":\"Allow\",\"Action\":\"cloudwatch:PutMetricData\",\"Resource\":\"*\",\"Condition\":{\"StringEquals\":{\"cloudwatch:namespace\":\"SAA-D2-P1\"}}}]}"
     (cd src && zip -qr ../build/backlog.zip backlog_metric common); sleep 10
     aws lambda create-function --function-name $P-backlog-metric --runtime python3.13 --handler backlog_metric.handler.handler \
       --zip-file fileb://build/backlog.zip --role arn:aws:iam::$ACCOUNT_ID:role/$P-backlog-role --timeout 15 \
       --environment "Variables={QUEUE_URL=$QURL,CLUSTER=$P-cluster,SERVICE=$P-inventory-worker}" --tags Project=$P
     ```
2. **Schedule it every minute with EventBridge Scheduler.**
   - **Console path:** **Services → Amazon EventBridge → Scheduler → Schedules → Create schedule → Schedule name** `saa-d2-p1-backlog-every-minute` → **Schedule pattern: Recurring schedule → Rate-based**, `1 minute` → **Flexible time window** Off → **Next → Target: AWS Lambda Invoke →** function `saa-d2-p1-backlog-metric` → **Permissions: Create new role for this schedule** → **Create schedule**.
   - **CLI/Boto3 path:**
     ```bash
     cat > /tmp/trust-scheduler.json <<'EOF'
     {"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"scheduler.amazonaws.com"},"Action":"sts:AssumeRole"}]}
     EOF
     aws iam create-role --role-name $P-scheduler-role --assume-role-policy-document file:///tmp/trust-scheduler.json --tags Key=Project,Value=$P
     aws iam put-role-policy --role-name $P-scheduler-role --policy-name invoke-backlog --policy-document \
       "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":\"lambda:InvokeFunction\",\"Resource\":\"arn:aws:lambda:$AWS_REGION:$ACCOUNT_ID:function:$P-backlog-metric\"}]}"
     aws scheduler create-schedule --name $P-backlog-every-minute --schedule-expression 'rate(1 minute)' \
       --flexible-time-window Mode=OFF \
       --target "{\"Arn\":\"arn:aws:lambda:$AWS_REGION:$ACCOUNT_ID:function:$P-backlog-metric\",\"RoleArn\":\"arn:aws:iam::$ACCOUNT_ID:role/$P-scheduler-role\"}"
     ```
3. **Register the service as a scalable target and add the target tracking policy** (min 1, max 10, target from your measurement; the example uses 1,200).
   - **Console path:** **ECS → Clusters → saa-d2-p1-cluster → Services → saa-d2-p1-inventory-worker → Update → Service auto scaling → Use Service Auto Scaling →** **Minimum** 1, **Maximum** 10 → **Scaling policy type: Target tracking →** name `saa-d2-p1-backlog-tt`. The console offers only predefined ECS metrics, so create the custom-metric policy with the CLI path (or CDK) and then confirm it under the service's **Configuration and networking → Service auto scaling**.
   - **CLI/Boto3 path:**
     ```bash
     RID=service/$P-cluster/$P-inventory-worker
     aws application-autoscaling register-scalable-target --service-namespace ecs \
       --scalable-dimension ecs:service:DesiredCount --resource-id $RID --min-capacity 1 --max-capacity 10
     cat > /tmp/tt.json <<EOF
     {"TargetValue":1200.0,"ScaleOutCooldown":60,"ScaleInCooldown":120,
      "CustomizedMetricSpecification":{"MetricName":"BacklogPerTask","Namespace":"SAA-D2-P1",
        "Dimensions":[{"Name":"QueueName","Value":"$P-inventory-q"}],"Statistic":"Average","Unit":"Count"}}
     EOF
     aws application-autoscaling put-scaling-policy --service-namespace ecs --scalable-dimension ecs:service:DesiredCount \
       --resource-id $RID --policy-name $P-backlog-tt --policy-type TargetTrackingScaling \
       --target-tracking-scaling-policy-configuration file:///tmp/tt.json
     ```
4. **Verify: send 5,000 messages, watch it scale out and back in.**
   ```bash
   python tools/send_inventory_messages.py --count 5000
   watch -n 15 "aws ecs describe-services --cluster $P-cluster --services $P-inventory-worker --query 'services[0].[desiredCount,runningCount]' --output text; \
                aws sqs get-queue-attributes --queue-url $QURL --attribute-names ApproximateNumberOfMessages --query Attributes.ApproximateNumberOfMessages --output text"
   aws application-autoscaling describe-scaling-activities --service-namespace ecs --resource-id $RID --query 'ScalingActivities[].[StartTime,Description]' --output text
   ```
   Expected: `desiredCount` rises above 2 within a few minutes, the queue drains to `0`, and activities later show a scale-in down to `1`. Record the time of each step.

**Cost trap:** scale-in is slow by design, so extra tasks keep billing for about 15 minutes after the queue empties. **Teardown:** `aws application-autoscaling deregister-scalable-target ...` is handled by stack deletion, and delete the schedule so it stops invoking.

---

### Milestone 7: The fulfilment workflow

#### Why this matters
Charging a card is an ordered process with failure modes: a temporary gateway error should retry, a decline should never retry, and a decline must release the stock that was reserved. Written as one Lambda calling another, a crash mid-way loses its place and the function pays for waiting. A state machine keeps the state, the retries, and the compensation in one visible definition.

#### How it works
```
fulfil-q -> starter Lambda: StartExecution(name=order_id, input=order)
              ExecutionAlreadyExists -> treat as success (idempotent)
Step Functions Standard:
  ChargePayment --TransientError--> wait 1s,2s,4s,8s (full jitter), up to 4 retries
                --PaymentDeclined--> ReleaseStock -> MarkFailed -> Fail
                --ok--> MarkFulfilled (DynamoDB updateItem, direct integration)
```
An execution name must be unique for 90 days among Standard executions. Starting the same name with the same input while it runs returns the running execution, and starting a name that already completed fails with `ExecutionAlreadyExists`, which the starter treats as success. That is the second safety net behind the idempotency key. If retries run out, the execution fails, the `ExecutionsFailed` alarm fires, and a person redrives it with `aws stepfunctions redrive-execution`.

#### What changes
| File | What changes |
|---|---|
| `src/charge_payment/handler.py` | Raises `TransientError` for 30% of calls (env `FAILURE_RATE`, default 0.3) and `PaymentDeclined` when the email ends in `@declined.example` |
| `src/workflow_starter/handler.py` | SQS handler with partial batch response, `start_execution(name=order_id)`, skips orders from `@loadtest.example` when `SKIP_LOADTEST=true` (decision D7) |
| `infra/state_machine.asl.json` | The state machine definition below |
| `infra/` (CDK) | `sfn.StateMachine(state_machine_type=STANDARD)` with `LambdaInvoke` and `DynamoUpdateItem` tasks, starter function and event source mapping |

#### Implementation checklist
1. **Create the charge-payment function** (Python 3.13, 10 s timeout, no extra permissions).
   - **Console path:** **IAM → Roles → Create role → Lambda →** `saa-d2-p1-charge-role` with `AWSLambdaBasicExecutionRole`. **Lambda → Create function →** `saa-d2-p1-charge-payment` → existing role → upload zip → **Environment variables** `FAILURE_RATE=0.3`.
   - **CLI/Boto3 path:**
     ```bash
     aws iam create-role --role-name $P-charge-role --assume-role-policy-document file:///tmp/trust-lambda.json --tags Key=Project,Value=$P
     aws iam attach-role-policy --role-name $P-charge-role --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
     (cd src && zip -qr ../build/charge.zip charge_payment common); sleep 10
     aws lambda create-function --function-name $P-charge-payment --runtime python3.13 --handler charge_payment.handler.handler \
       --zip-file fileb://build/charge.zip --role arn:aws:iam::$ACCOUNT_ID:role/$P-charge-role --timeout 10 \
       --environment "Variables={FAILURE_RATE=0.3}" --tags Project=$P
     CHARGE_ARN=arn:aws:lambda:$AWS_REGION:$ACCOUNT_ID:function:$P-charge-payment
     ```
2. **Create the state machine role and the state machine** (Standard). The role may invoke only the charge function and update only the two tables.
   - **Console path:** **Services → Step Functions → State machines → Create state machine → Blank →** switch to **Code**, paste the definition below (replace `${CHARGE_FN_ARN}`) → **Config:** name `saa-d2-p1-fulfilment`, **Type** Standard, **Permissions → Create new role** (then edit it to the least-privilege policy below) → **Tags** `Project=saa-d2-p1` → **Create**.
   - **CLI/Boto3 path:**
     ```bash
     cat > infra/state_machine.asl.json <<EOF
     {"Comment":"Charge with retry, then mark FULFILLED. On decline release stock and mark FAILED.",
      "StartAt":"ChargePayment",
      "States":{
       "ChargePayment":{"Type":"Task","Resource":"arn:aws:states:::lambda:invoke",
         "Parameters":{"FunctionName":"$CHARGE_ARN","Payload.\$":"\$"},
         "ResultSelector":{"charge.\$":"\$.Payload"},"ResultPath":"\$.payment",
         "Retry":[{"ErrorEquals":["TransientError","Lambda.ServiceException","Lambda.TooManyRequestsException"],
                   "IntervalSeconds":1,"MaxAttempts":4,"BackoffRate":2.0,"JitterStrategy":"FULL"}],
         "Catch":[{"ErrorEquals":["PaymentDeclined"],"ResultPath":"\$.error","Next":"ReleaseStock"}],
         "Next":"MarkFulfilled"},
       "MarkFulfilled":{"Type":"Task","Resource":"arn:aws:states:::dynamodb:updateItem",
         "Parameters":{"TableName":"$P-orders","Key":{"order_id":{"S.\$":"\$.order_id"}},
           "UpdateExpression":"SET #s = :v","ExpressionAttributeNames":{"#s":"status"},
           "ExpressionAttributeValues":{":v":{"S":"FULFILLED"}}},"End":true},
       "ReleaseStock":{"Type":"Task","Resource":"arn:aws:states:::dynamodb:updateItem",
         "Parameters":{"TableName":"$P-inventory","Key":{"sku":{"S.\$":"\$.sku"}},
           "UpdateExpression":"ADD stock :q","ExpressionAttributeValues":{":q":{"N.\$":"States.Format('{}', \$.qty)"}}},
         "ResultPath":null,"Next":"MarkFailed"},
       "MarkFailed":{"Type":"Task","Resource":"arn:aws:states:::dynamodb:updateItem",
         "Parameters":{"TableName":"$P-orders","Key":{"order_id":{"S.\$":"\$.order_id"}},
           "UpdateExpression":"SET #s = :v","ExpressionAttributeNames":{"#s":"status"},
           "ExpressionAttributeValues":{":v":{"S":"FAILED"}}},"ResultPath":null,"Next":"OrderFailed"},
       "OrderFailed":{"Type":"Fail","Error":"PaymentDeclined","Cause":"Card declined, stock released"}}}
     EOF
     cat > /tmp/trust-sfn.json <<'EOF'
     {"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"states.amazonaws.com"},"Action":"sts:AssumeRole"}]}
     EOF
     aws iam create-role --role-name $P-sfn-role --assume-role-policy-document file:///tmp/trust-sfn.json --tags Key=Project,Value=$P
     aws iam put-role-policy --role-name $P-sfn-role --policy-name fulfilment --policy-document \
       "{\"Version\":\"2012-10-17\",\"Statement\":[
         {\"Effect\":\"Allow\",\"Action\":\"lambda:InvokeFunction\",\"Resource\":[\"$CHARGE_ARN\",\"$CHARGE_ARN:*\"]},
         {\"Effect\":\"Allow\",\"Action\":\"dynamodb:UpdateItem\",\"Resource\":[\"arn:aws:dynamodb:$AWS_REGION:$ACCOUNT_ID:table/$P-orders\",\"arn:aws:dynamodb:$AWS_REGION:$ACCOUNT_ID:table/$P-inventory\"]}]}"
     sleep 10
     SM_ARN=$(aws stepfunctions create-state-machine --name $P-fulfilment --type STANDARD \
       --definition file://infra/state_machine.asl.json --role-arn arn:aws:iam::$ACCOUNT_ID:role/$P-sfn-role \
       --tags key=Project,value=$P --query stateMachineArn --output text)
     ```
3. **Create the starter function and attach it to `fulfil-q`** (partial batch responses, maximum concurrency 10).
   - **Console path:** **Lambda → Create function** `saa-d2-p1-workflow-starter` (role with logs, `states:StartExecution` on the state machine, SQS consume on `fulfil-q`; env `STATE_MACHINE_ARN`, `SKIP_LOADTEST=true`) → **Add trigger → SQS →** `saa-d2-p1-fulfil-q`, batch size 10, **Report batch item failures**, **Maximum concurrency** 10.
   - **CLI/Boto3 path:**
     ```bash
     aws iam create-role --role-name $P-starter-role --assume-role-policy-document file:///tmp/trust-lambda.json --tags Key=Project,Value=$P
     aws iam attach-role-policy --role-name $P-starter-role --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
     FQ=$(aws sqs get-queue-attributes --queue-url $(aws sqs get-queue-url --queue-name $P-fulfil-q --query QueueUrl --output text) --attribute-names QueueArn --query Attributes.QueueArn --output text)
     aws iam put-role-policy --role-name $P-starter-role --policy-name start-and-consume --policy-document \
       "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":\"states:StartExecution\",\"Resource\":\"$SM_ARN\"},
         {\"Effect\":\"Allow\",\"Action\":[\"sqs:ReceiveMessage\",\"sqs:DeleteMessage\",\"sqs:GetQueueAttributes\"],\"Resource\":\"$FQ\"},
         {\"Effect\":\"Allow\",\"Action\":\"dynamodb:UpdateItem\",\"Resource\":\"arn:aws:dynamodb:$AWS_REGION:$ACCOUNT_ID:table/$P-orders\"}]}"
     (cd src && zip -qr ../build/starter.zip workflow_starter common); sleep 10
     aws lambda create-function --function-name $P-workflow-starter --runtime python3.13 --handler workflow_starter.handler.handler \
       --zip-file fileb://build/starter.zip --role arn:aws:iam::$ACCOUNT_ID:role/$P-starter-role --timeout 5 \
       --environment "Variables={STATE_MACHINE_ARN=$SM_ARN,ORDERS_TABLE=$P-orders,SKIP_LOADTEST=true}" --tags Project=$P
     aws lambda create-event-source-mapping --function-name $P-workflow-starter --event-source-arn $FQ \
       --batch-size 10 --function-response-types ReportBatchItemFailures --scaling-config MaximumConcurrency=10
     ```
4. **Verify: success, transient retry, and decline.**
   ```bash
   for spec in "k-wf-ok:a@shop.example" "k-wf-decl:b@declined.example"; do
     curl -s -o /dev/null -X POST "$API_URL/orders" -H "Idempotency-Key: ${spec%%:*}" -H 'content-type: application/json' \
       -d "{\"sku\":\"SKU-DROP-1\",\"qty\":1,\"email\":\"${spec##*:}\"}"; done
   sleep 20
   aws stepfunctions list-executions --state-machine-arn $SM_ARN --query 'executions[].[name,status]' --output text
   aws stepfunctions get-execution-history --execution-arn "${SM_ARN/stateMachine/execution}:k-wf-decl" \
     --query 'length(events[?type==`TaskFailed`])'
   aws dynamodb get-item --table-name $P-orders --key '{"order_id":{"S":"k-wf-decl"}}' --query Item.status.S --output text
   ```
   Expected: `k-wf-ok SUCCEEDED`, `k-wf-decl FAILED`, one `TaskFailed` event for the decline (no retries), order status `FAILED`, inventory restored by 1. Run a few more orders: with a 30% failure rate you will see executions whose history shows several `TaskFailed` events followed by success.

**Cost trap:** Standard workflows bill per state transition (US East price $0.000025 per transition, free tier 4,000 per month, retries count). See Risks R3 before Milestone 8. **Teardown:** with the stack. Failed executions can be left.

---

### Milestone 8: Measure and break it (the load, quality, and failure-test milestone)

#### Why this matters
A design that has never been loaded or broken is a hypothesis. The previous system failed in a four-minute sale with a fifth of requests timing out. You need numbers: accept latency, 429 rate, queue age, drain time, and proof of what each failure does.

#### How it works
```
load script (asyncio + httpx)         collector (CloudWatch get_metric_data)
 500 rps x 180 s, unique keys           per queue: ApproximateNumberOfMessagesVisible, ...AgeOfOldestMessage
 records per request: status, latency   plus ECS desired/running, Lambda concurrency
 prints p50, p99, 429 count, 5xx count  drain time = (first minute all queues == 0) - (burst end)
```
Pass 1 uses the route throttle from Milestone 2 (200/400): expect many 429s and no 5xx. Pass 2 raises the throttle (decision D8) so you can see p99 at 500 rps with nothing rejected. Four failure tests then show what each coupling removal buys you.

#### What changes
| File | What changes |
|---|---|
| `tools/load.py` | Sends N requests per second for M seconds with unique `Idempotency-Key`s (flags `--url --rps --seconds --out --key-prefix --email-domain`), emails `@loadtest.example` for 9 of 10 orders and `@shop.example` for 1 of 10 unless `--email-domain` is set, writes a CSV of `(ts, status, latency_ms)` |
| `tools/collect_metrics.py` | Pulls queue, ECS, and Lambda metrics for the run window to JSON |
| `tools/failure_tests.sh` | The four failure tests as copy-paste blocks below |
| `README.md` | Measured numbers table: p50, p99, 429 rate, peak depth and age per queue, drain time, scale-out and scale-in times |

#### Implementation checklist
1. **Before you load:** set `LOG_LEVEL=WARNING` on every function and the worker, confirm no access logging on the API, confirm the Budgets alert, and set reserved concurrency so the load test cannot starve other functions.
   - **Console path:** **Lambda → saa-d2-p1-ingest → Configuration → Concurrency and recursion detection → Edit → Reserve concurrency** 100 → **Save**.
   - **CLI/Boto3 path:**
     ```bash
     aws lambda put-function-concurrency --function-name $P-ingest --reserved-concurrent-executions 100
     aws lambda update-function-configuration --function-name $P-charge-payment --environment "Variables={FAILURE_RATE=0.05}"
     ```
2. **Pass 1, throttle 200/400.** Expect 429s and no 5xx.
   ```bash
   python tools/load.py --url "$API_URL/orders" --rps 500 --seconds 180 --out runs/pass1.csv
   python tools/collect_metrics.py --minutes 15 --out runs/pass1-metrics.json
   ```
3. **Pass 2, raise the throttle above the target rate, then run again.**
   - **Console path:** **API Gateway → saa-d2-p1-orders-api → Stages → $default → Edit (Route throttling) →** `POST /orders` **Rate** 600, **Burst** 1200 → **Save**.
   - **CLI/Boto3 path:**
     ```bash
     aws apigatewayv2 update-stage --api-id $API_ID --stage-name '$default' \
       --route-settings '{"POST /orders":{"ThrottlingRateLimit":600,"ThrottlingBurstLimit":1200}}'
     python tools/load.py --url "$API_URL/orders" --rps 500 --seconds 180 --out runs/pass2.csv
     python tools/collect_metrics.py --minutes 15 --out runs/pass2-metrics.json
     ```
   Expected: p99 under 300 ms in `runs/pass2.csv` (client side) and in the API `Latency` metric (server side), zero 5xx, and every queue at `0` visible within 2 minutes of the end. If the inventory queue drains slower than 2 minutes, lower the target backlog per task in Milestone 6 or raise the maximum, then rerun.
4. **Failure test A: stop all inventory tasks for two minutes.**
   ```bash
   aws application-autoscaling register-scalable-target --service-namespace ecs --scalable-dimension ecs:service:DesiredCount \
     --resource-id $RID --min-capacity 1 --max-capacity 10 --suspended-state DynamicScalingInSuspended=true,DynamicScalingOutSuspended=true
   aws ecs update-service --cluster $P-cluster --service $P-inventory-worker --desired-count 0
   python tools/load.py --url "$API_URL/orders" --rps 20 --seconds 120 --out runs/failA.csv
   aws ecs update-service --cluster $P-cluster --service $P-inventory-worker --desired-count 2
   aws application-autoscaling register-scalable-target --service-namespace ecs --scalable-dimension ecs:service:DesiredCount \
     --resource-id $RID --min-capacity 1 --max-capacity 10 --suspended-state DynamicScalingInSuspended=false,DynamicScalingOutSuspended=false
   ```
   Expected: the API keeps returning `202`, `notify` and `analytics` keep draining, the inventory queue grows and then drains. Reconcile counts: `orders` rows, summed inventory decrements, and analytics object lines must match.
5. **Failure test B: a poison message, then a redrive.**
   ```bash
   NURL=$(aws sqs get-queue-url --queue-name $P-notify-q --query QueueUrl --output text)
   aws lambda update-function-configuration --function-name $P-notifier --environment "Variables={NOTIF_TABLE=$P-notifications,FAIL_ORDER_IDS=poison-1}"
   aws sqs send-message --queue-url $NURL --message-body '{"order_id":"poison-1","sku":"SKU-DROP-1","qty":1,"email":"p@shop.example"}'
   # wait about five visibility timeouts (30 s each), then:
   DLQ=$(aws sqs get-queue-url --queue-name $P-notify-dlq --query QueueUrl --output text)
   aws sqs get-queue-attributes --queue-url $DLQ --attribute-names ApproximateNumberOfMessages --query Attributes
   aws cloudwatch describe-alarms --alarm-name-prefix $P-dlq --query 'MetricAlarms[].[AlarmName,StateValue]' --output text
   # fix the bug (clear the injected failure), then redrive the DLQ back to the source queue
   aws lambda update-function-configuration --function-name $P-notifier --environment "Variables={NOTIF_TABLE=$P-notifications,FAIL_ORDER_IDS=}"
   DLQ_ARN=$(aws sqs get-queue-attributes --queue-url $DLQ --attribute-names QueueArn --query Attributes.QueueArn --output text)
   aws sqs start-message-move-task --source-arn $DLQ_ARN
   aws sqs list-message-move-tasks --source-arn $DLQ_ARN --query 'Results[0].[Status,ApproximateNumberOfMessagesMoved]' --output text
   ```
   Expected: the message sits in the DLQ after exactly five receives (confirm with `ApproximateReceiveCount` logged by the notifier), the DLQ alarm turns `ALARM` (Milestone 9 creates it, so build the alarms first if you want this to fire), and after the redrive the notification is recorded once.
6. **Failure test C: replay 100 requests with the same keys.**
   ```bash
   python tools/load.py --url "$API_URL/orders" --rps 20 --seconds 5 --key-prefix replay- --out runs/replay1.csv
   python tools/load.py --url "$API_URL/orders" --rps 20 --seconds 5 --key-prefix replay- --out runs/replay2.csv   # same 100 keys
   aws dynamodb scan --table-name $P-orders --filter-expression 'begins_with(order_id,:p)' \
     --expression-attribute-values '{":p":{"S":"replay-"}}' --select COUNT --query Count
   ```
   Expected: `100`, not `200`, and the second run returns the first run's order IDs.
7. **Failure test D: payment fails every call for one minute.**
   ```bash
   aws lambda update-function-configuration --function-name $P-charge-payment --environment "Variables={FAILURE_RATE=1.0}"
   python tools/load.py --url "$API_URL/orders" --rps 5 --seconds 60 --email-domain shop.example --out runs/failD.csv
   aws lambda update-function-configuration --function-name $P-charge-payment --environment "Variables={FAILURE_RATE=0.05}"
   aws stepfunctions list-executions --state-machine-arn $SM_ARN --status-filter FAILED --query 'executions[].executionArn' --output text
   ```
   Expected: executions retry with growing delays and then fail (watch the `ExecutionsFailed` alarm). Recover with `aws stepfunctions redrive-execution --execution-arn <arn>` for each failed execution and confirm they reach `SUCCEEDED`.

**Cost trap:** CloudWatch Logs ingestion during a 500 rps test can exceed the compute cost, so keep WARNING level. One 3-minute run sends about 90,000 requests. **Teardown:** remove the reserved concurrency only at final teardown.

---

### Milestone 9: Alarms, cost per 1,000 orders, the Fargate-versus-Lambda decision, and teardown

#### Why this matters
Without alarms, the poison message from Milestone 8 sits in a DLQ for a month. Without a cost number you cannot say whether the container worker was worth it. Without a verified teardown the Fargate service keeps billing on Monday.

#### How it works
```
alarm sources                            action
 4 x DLQ  ApproximateNumberOfMessagesVisible >= 1   -> SNS alarms topic -> email
 inventory-q ApproximateAgeOfOldestMessage > 120 s  -> SNS alarms topic -> email
 Step Functions ExecutionsFailed >= 1               -> SNS alarms topic -> email
 HTTP API 5xx >= 1                                  -> SNS alarms topic -> email
cost per 1,000 orders = (sum of service charges for the run) / (orders / 1,000)
```
Cost Explorer lags by up to a day, so take the bill number the next day. Cross-check with the pricing pages (API Gateway, Lambda GB-seconds, SQS requests, SNS publishes, DynamoDB request units, Fargate vCPU and GB hours, Step Functions transitions).

#### What changes
| File | What changes |
|---|---|
| `infra/` (CDK) | `cloudwatch.Alarm` x 7 in a loop, `sns.Topic` for alarms with `EmailSubscription` |
| `tools/cost_per_1000.py` | Reads Cost Explorer for the tag `Project=saa-d2-p1` (activate the tag as a cost allocation tag first), divides by order count |
| `README.md` | Decision table (API Gateway vs ALB, SNS vs EventBridge, Fargate vs Lambda) with measured evidence, plus cost per 1,000 orders |

#### Implementation checklist
1. **Create the alarm topic and subscribe your email.**
   - **Console path:** **SNS → Topics → Create topic → Standard →** `saa-d2-p1-alarms` → **Create → Create subscription → Protocol** Email → **Endpoint** your address → **Create subscription**, then confirm from the email.
   - **CLI/Boto3 path:**
     ```bash
     ALARM_TOPIC=$(aws sns create-topic --name $P-alarms --tags Key=Project,Value=$P --query TopicArn --output text)
     aws sns subscribe --topic-arn $ALARM_TOPIC --protocol email --notification-endpoint you@example.com   # your address, decision D10
     ```
2. **Create the seven alarms** (one per DLQ, inventory queue age, Step Functions failures, API 5xx).
   - **Console path:** **CloudWatch → Alarms → All alarms → Create alarm → Select metric → SQS → Queue Metrics →** `saa-d2-p1-notify-dlq` / `ApproximateNumberOfMessagesVisible` → **Statistic** Maximum, **Period** 1 minute → **Threshold: Static, Greater/Equal, 1** → **Notification →** choose `saa-d2-p1-alarms` → **Alarm name** `saa-d2-p1-dlq-notify` → **Create alarm**. Repeat for `inventory`, `analytics`, `fulfil` DLQs. For the age alarm use `ApproximateAgeOfOldestMessage` on `saa-d2-p1-inventory-q`, **Threshold** greater than 120. For Step Functions use **States → Execution Metrics → ExecutionsFailed** (threshold greater/equal 1, Sum). For the API use **ApiGateway → Per-Api Metrics → 5xx** (`ApiId`).
   - **CLI/Boto3 path:**
     ```bash
     for q in inventory notify analytics fulfil; do
       aws cloudwatch put-metric-alarm --alarm-name $P-dlq-$q --namespace AWS/SQS --metric-name ApproximateNumberOfMessagesVisible \
         --dimensions Name=QueueName,Value=$P-$q-dlq --statistic Maximum --period 60 --evaluation-periods 1 \
         --threshold 1 --comparison-operator GreaterThanOrEqualToThreshold --treat-missing-data notBreaching \
         --alarm-actions $ALARM_TOPIC --tags Key=Project,Value=$P
     done
     aws cloudwatch put-metric-alarm --alarm-name $P-inventory-age --namespace AWS/SQS --metric-name ApproximateAgeOfOldestMessage \
       --dimensions Name=QueueName,Value=$P-inventory-q --statistic Maximum --period 60 --evaluation-periods 1 \
       --threshold 120 --comparison-operator GreaterThanThreshold --treat-missing-data notBreaching --alarm-actions $ALARM_TOPIC --tags Key=Project,Value=$P
     aws cloudwatch put-metric-alarm --alarm-name $P-sfn-failed --namespace AWS/States --metric-name ExecutionsFailed \
       --dimensions Name=StateMachineArn,Value=$SM_ARN --statistic Sum --period 60 --evaluation-periods 1 \
       --threshold 1 --comparison-operator GreaterThanOrEqualToThreshold --treat-missing-data notBreaching --alarm-actions $ALARM_TOPIC --tags Key=Project,Value=$P
     aws cloudwatch put-metric-alarm --alarm-name $P-api-5xx --namespace AWS/ApiGateway --metric-name 5xx \
       --dimensions Name=ApiId,Value=$API_ID --statistic Sum --period 60 --evaluation-periods 1 \
       --threshold 1 --comparison-operator GreaterThanOrEqualToThreshold --treat-missing-data notBreaching --alarm-actions $ALARM_TOPIC --tags Key=Project,Value=$P
     ```
   Verify by repeating the poison test from Milestone 8 and watching an email arrive.
3. **Compute cost per 1,000 orders.** The next day, in **Billing and Cost Management → Cost Explorer → Group by Service, Filter Tag Project = saa-d2-p1, Daily**, note each line. Then run `python tools/cost_per_1000.py --days 2`. Compare with a Lambda-worker estimate: `cost_lambda = (messages / 1000) x invocations per message x (GB-seconds x price + request price)`, using your measured per-message time from Milestone 5. Write the decision (keep Fargate or move to Lambda) in the README.
4. **Teardown and verify** (see section 6 for the full list). Scale the service to 0 first if the stack destroy will take a while.

**Cost trap:** CloudWatch alarms and the SNS email topic are cents. The expensive leftovers are Fargate tasks, the CloudWatch log group, and S3 objects. **Teardown:** section 6.

---

## 5. Definition of done (checkable)

Copy these into the README with the command output.

| # | Statement | Check |
|---|---|---|
| 1 | Same `Idempotency-Key` ten times (sequential and parallel) leaves one `orders` row and one execution, same order ID each time | `seq 10 \| xargs -P10 -I{} curl -s -X POST "$API_URL/orders" -H 'Idempotency-Key: k-done-1' -H 'content-type: application/json' -d '{"sku":"SKU-DROP-1","qty":1,"email":"d@shop.example"}'`, then `aws dynamodb get-item ... --key '{"order_id":{"S":"k-done-1"}}'` and `aws stepfunctions list-executions --state-machine-arn $SM_ARN --query "length(executions[?name=='k-done-1'])"` returns `1` |
| 2 | 500 rps for 3 minutes: p99 under 300 ms, rejected requests are all 429, none 5xx, numbers in README | `python tools/load.py ... --rps 500 --seconds 180` prints p99 and a status histogram with only 202 and 429. API `5xx` metric Sum is `0` |
| 3 | After the burst every queue reaches 0 visible within 2 minutes, and the inventory service scales out and back in | `tools/collect_metrics.py` shows all `ApproximateNumberOfMessagesVisible` at 0 within 120 s. `describe-scaling-activities` shows a scale-out then a scale-in |
| 4 | With all inventory tasks stopped for 2 minutes the API keeps returning 202, other consumers keep working, and after recovery counts reconcile | Failure test A: all status codes in `runs/failA.csv` are 202, then `orders` count equals sum of inventory decrements equals analytics lines |
| 5 | A poison message hits its DLQ after exactly five receives, the DLQ alarm fires, a redrive processes the fixed message once | Failure test B: `ApproximateReceiveCount` of 5 in logs, alarm state `ALARM`, `list-message-move-tasks` shows `COMPLETED`, one `notifications` item |
| 6 | A declined order ends `FAILED` with stock released and no retries. A temporary error is retried with back-off and then succeeds | `get-execution-history` shows one `TaskFailed` for the decline, several with growing gaps for a transient case, `orders.status` is `FAILED` and inventory restored |
| 7 | README has the decision table (API Gateway vs ALB, SNS vs EventBridge, Fargate vs Lambda) with measured evidence and the cost per 1,000 orders | `grep -c "per 1,000" README.md` is at least 1, decision table present |
| 8 | `cdk destroy` (or equivalent) leaves no resource with the project tag | `aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=saa-d2-p1 --region ap-southeast-2 --query 'ResourceTagMappingList[].ResourceARN'` prints `[]`, plus the Domain 1 tag-finder script |

---

## 6. Cost and teardown

### Expected spend
The workshop estimates "a few US dollars if you tear down the same day". The load test sends about 90,000 requests, which is a fraction of a dollar across API Gateway, Lambda, SQS, and DynamoDB. The largest items are Fargate hours, CloudWatch Logs ingestion, and a forgotten service. Step Functions is not in the workshop's estimate, see Risks R3. Use the AWS Pricing Calculator for the Sydney prices before the load test.

### Cost traps
| Trap | Why | Guard |
|---|---|---|
| Fargate service at minimum count | Bills every hour | Scale to 0 or delete when you stop |
| NAT gateway for image pulls | $0.059 per hour plus $0.059 per GB in Sydney | Decision D4 default (public subnets) avoids it |
| Logs at INFO during the load test | Ingestion can exceed compute cost | `LOG_LEVEL=WARNING`, no API access logs |
| Account-wide API Gateway throttle (default 10,000 rps) | A runaway generator throttles other APIs | Route throttle plus a rate cap in `tools/load.py` |
| Lambda account concurrency (default 1,000, shared) | A deep backlog can starve other functions | SQS max concurrency 10, reserved concurrency on ingest |
| Step Functions transitions | About $0.000025 each in US East, retries count | Decision D7 sampling |
| Public IPv4 on tasks | Bills hourly | Remove with the service |

### Full teardown
**Console path** (reverse order of creation, all in Asia Pacific (Sydney)):
1. **ECS → Clusters → saa-d2-p1-cluster → Services → saa-d2-p1-inventory-worker → Delete service** (tick **Force delete**), then **Delete cluster**. **ECS → Task definitions →** deregister all revisions.
2. **EventBridge → Scheduler → Schedules →** delete `saa-d2-p1-backlog-every-minute`.
3. **Step Functions → State machines → saa-d2-p1-fulfilment → Delete.**
4. **Lambda →** delete the six functions (ingest, notifier, analytics, backlog-metric, charge-payment, workflow-starter) and their event source mappings.
5. **API Gateway → APIs → saa-d2-p1-orders-api → Actions → Delete.**
6. **SNS → Topics →** delete `saa-d2-p1-order-placed` and `saa-d2-p1-alarms`. **SQS → Queues →** delete the 8 queues.
7. **DynamoDB →** delete `orders`, `inventory`, `notifications`. **S3 → saa-d2-p1-analytics-<ACCOUNT_ID> → Empty → Delete.**
8. **ECR → saa-d2-p1-inventory-worker → Delete** (images included). **CloudWatch → Alarms →** delete the 7 alarms, **Log groups →** delete `/aws/lambda/saa-d2-p1-*` and `/ecs/saa-d2-p1-inventory-worker`.
9. **EC2 → Security groups →** delete `saa-d2-p1-worker-sg`. **IAM → Roles →** delete every `saa-d2-p1-*` role.

**CLI path:**
```bash
aws ecs update-service --cluster $P-cluster --service $P-inventory-worker --desired-count 0
aws ecs delete-service --cluster $P-cluster --service $P-inventory-worker --force
aws ecs delete-cluster --cluster $P-cluster
aws application-autoscaling deregister-scalable-target --service-namespace ecs --scalable-dimension ecs:service:DesiredCount --resource-id $RID
aws scheduler delete-schedule --name $P-backlog-every-minute
aws stepfunctions delete-state-machine --state-machine-arn $SM_ARN
for f in ingest notifier analytics backlog-metric charge-payment workflow-starter; do aws lambda delete-function --function-name $P-$f; done
aws apigatewayv2 delete-api --api-id $API_ID
aws sns delete-topic --topic-arn $TOPIC_ARN; aws sns delete-topic --topic-arn $ALARM_TOPIC
for q in inventory notify analytics fulfil; do
  for s in q dlq; do aws sqs delete-queue --queue-url $(aws sqs get-queue-url --queue-name $P-$q-$s --query QueueUrl --output text); done
done
for t in orders inventory notifications; do aws dynamodb delete-table --table-name $P-$t; done
aws s3 rm s3://$P-analytics-$ACCOUNT_ID --recursive && aws s3api delete-bucket --bucket $P-analytics-$ACCOUNT_ID
aws ecr delete-repository --repository-name $P-inventory-worker --force
aws cloudwatch delete-alarms --alarm-names $(aws cloudwatch describe-alarms --alarm-name-prefix $P- --query 'MetricAlarms[].AlarmName' --output text)
for g in $(aws logs describe-log-groups --query "logGroups[?contains(logGroupName,'$P')].logGroupName" --output text); do aws logs delete-log-group --log-group-name $g; done
aws ec2 delete-security-group --group-id $SG
# IAM roles: detach managed policies, delete inline policies, then delete each saa-d2-p1-* role
```
With CDK, `cdk destroy` replaces most of the above. Check what it keeps: log groups, a non-empty S3 bucket (unless `auto_delete_objects=True`), and anything with a retain removal policy.

**Verify:**
```bash
aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=saa-d2-p1 --region ap-southeast-2 --query 'ResourceTagMappingList[].ResourceARN'
python tools/tag_finder.py --tag Project=saa-d2-p1      # copied from Domain 1 Lab 0.3, scans all enabled Regions
```
Expected: `[]` and an empty report. Untagged resources are invisible to both, so also glance at the ECS, SQS, and Log groups consoles.

### After every session checklist
- [ ] `aws ecs describe-services --cluster $P-cluster --services $P-inventory-worker --query 'services[0].runningCount'` is `0` (or the service is deleted).
- [ ] Reserved concurrency and API throttle are back to intended values if you stop mid-test.
- [ ] No messages left in DLQs you care about, queues purged if you want a clean start.
- [ ] Tag finder shows only what you mean to keep.
- [ ] Cost Explorer (daily, group by Service) shows no unexpected line.

---

## 7. Exam tie-in

### When to choose each service over its nearest alternative
| Service used | Choose it when | Nearest alternative and the deciding difference |
|---|---|---|
| SQS standard queue | Independent work items, buffering a burst, at-least-once is fine | SQS FIFO when order or exactly-once processing within a group matters, at lower throughput |
| SNS to SQS fan-out | Every consumer needs every event and must fail independently | EventBridge for content-based routing, SaaS or AWS service events, schema registry, archive and replay |
| SQS vs Kinesis Data Streams | Simple work queue, no replay needed | Kinesis for ordered, replayable, multi-consumer streams |
| Step Functions Standard | Ordered steps with retries, catch, compensation, audit trail, up to a year | Express for high-volume, short (under 5 minutes) idempotent work billed by duration. A chain of queues for independent items with no order |
| API Gateway HTTP API | Cheap proxy to Lambda with throttling and JWT auth | REST API for API keys, usage plans, request validation, WAF integration, caching |
| Lambda | Short, bursty, stateless steps, scale to zero | Fargate for long-lived processes, warm pools, over 15 minutes, existing containers |
| ECS on Fargate | Containers without managing hosts | ECS on EC2 for steady load and Savings Plans or GPUs. EKS only if you already run Kubernetes |
| DynamoDB on-demand | Unpredictable spikes, no capacity planning | Provisioned with auto scaling when traffic is steady and predictable (lower unit price) |
| Application Auto Scaling target tracking on a custom metric | Scale on a business signal such as backlog per worker | Step scaling for finer control, scheduled scaling for known peaks |

### Exam-style scenarios this project makes concrete
1. "A flash sale doubles traffic in seconds and orders must not be lost while downstream systems are slow." Queue in front of the slow work, API acknowledges after a durable write (Milestones 1 to 3, test A).
2. "Multiple downstream systems must each process every event, and a failure in one must not affect the others." SNS topic with one SQS queue per consumer, DLQ each (Milestone 3, test A).
3. "Failed messages must be isolated for analysis and replayed later." DLQ with `maxReceiveCount`, alarm, and redrive (Milestone 8 test B).
4. "Coordinate multiple steps with retries and compensation without managing servers." Step Functions Standard with Retry and Catch (Milestone 7).
5. "Container workers should scale with the number of messages waiting." Custom backlog-per-task metric with target tracking, not CPU (Milestone 6).

---

## 8. Risks and unverified items

| # | Item | Status and handling |
|---|---|---|
| R1 | **The workshop is internally inconsistent about the throttle.** The requirement is to accept 500 rps and the definition of done wants p99 under 300 ms at 500 rps, but Milestone 2 starts the route throttle at 200 rps and burst 400. | Resolved with two passes (decision D8). Confirm. |
| R2 | The workshop says "append a JSON line to an S3 object per batch". S3 objects cannot be appended. | Plan writes one new object per batch with one JSON line per order. |
| R3 | **Step Functions cost is absent from the workshop's "a few US dollars" estimate.** Standard workflows bill per state transition ($0.000025 in US East, check Sydney), retries count. 90,000 executions of this 4-node machine is roughly 360,000 transitions, about $9. | Decision D7 samples one order in ten. Check the Sydney price on the Step Functions pricing page. |
| R4 | The workshop's text says Milestone 8 measures Fargate versus Lambda, while the project map says the decision is in Milestone 9. | Plan measures in 5, 6 and 8 and records the decision in 9. |
| R5 | Execution-name uniqueness for 90 days and the "same name and input returns the running execution" behavior come from the guide. | Re-read the Step Functions `StartExecution` documentation when you write the starter, and test it in Milestone 7. |
| R6 | Target tracking scale-in timing (about 15 minutes) and scale-out data points are from general knowledge of the alarms it creates. | Read the two alarms in the console after Milestone 6 and record the real periods. |
| R7 | `ReturnValuesOnConditionCheckFailure` could save the extra `GetItem` on a repeat. Not required. | Optional, verify in the DynamoDB docs before using. |
| R8 | The 300 ms p99 may not be reachable from a home connection far from Sydney. | Compare client p99 with the API `Latency` metric, or run the generator on EC2 in Sydney (decision D6). |
| R9 | Stock release is not tied to a reservation record. A decline racing the worker's decrement nets to zero because both are arithmetic, but an out-of-stock edge case is possible. | Accepted for a learning build. Note it in the README. |
| R10 | Prices quoted are from the guide (NAT, endpoints) and from the Step Functions pricing page (US East). Sydney prices may differ. | Confirm with the Pricing Calculator before the load test. |

---

## 9. Files this plan will create when approved

`order-pipeline/` with `pyproject.toml`, `.python-version`, `uv.lock`, `.gitignore`, `README.md`, `src/` (ingest, notifier, analytics, inventory_worker, backlog_metric, charge_payment, workflow_starter, common), `infra/` (CDK app, `scripts/create_fanout.py`, `state_machine.asl.json`, `ecs/taskdef.json`), `tools/` (load, collect_metrics, cost_per_1000, send_inventory_messages, tag_finder copy), `tests/events/`, `runs/` (measurement output). Tests are added only if you answer yes to D9.
