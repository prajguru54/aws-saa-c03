# Domain 4, Project 2: Run SwiftDrop's order tracking for the least money (a cost-tuned order-tracking service)

**Status:** Draft, awaiting user approval. Nothing in this plan has been built, and no AWS resource or project folder exists yet.

## The goal in plain English

**What you are building:** SwiftDrop is a Sydney courier start-up. Its phone app asks one service where each delivery is. Traffic comes in two waves, at lunch and at dinner, when about 300 requests a second arrive, and overnight it is almost silent. Operations also open a daily report for about two hours. You build that tracking service on AWS, then measure what every choice costs.

**Why it is worth building:** A service sized for the lunch rush and left running all night wastes money. So do test copies running at 3 a.m. and a report database sitting idle 22 hours a day. Finance wants a cost per 1,000 requests and a yes or no on a long-term commitment, from measurements, not habit.

**What you will have at the end:**
- A tracking service that answers in under a quarter of a second at the lunch peak.
- Test copies that switch off outside business hours, and a report database that pauses when nobody uses it.
- A cheap, interruptible server stopped in the middle of a rush while the service keeps answering.
- A printed cost per 1,000 requests and a written recommendation on whether to commit, backed by your numbers.

**What you will learn for the exam:** how to choose the cheapest combination for spiky traffic and an occasionally used database, as in "which combination minimizes cost?".

| Item | Value |
|---|---|
| Source of truth | `docs/domain/saa-c03-domain4-study-guide.html`, section `project-2` (prices dated 30 Nov 2026) |
| Exam domain | Domain 4, Design Cost-Optimized Architectures (20 percent) |
| Tasks and skills | Task 4.2: 4.2.1 load balancing, 4.2.2 scaling and Spot interruption, 4.2.3 compute service choice, 4.2.4 availability by workload class, 4.2.5 instance family (Arm64 against x86), 4.2.6 right-sizing. Task 4.3: 4.3.1 backup retention, 4.3.2 engine choice, 4.3.3 cost-effective database service, 4.3.4 database type. Knowledge items: capacity units, caching strategies, connections and proxies, purchasing options (commitment decision) |
| Project folder (created at implementation) | `order-tracking-service/` with `pyproject.toml` (uv), `src/orders/`, `tests/`, `loadtest/`, `infra/`, `README.md` |
| Resource tag on everything | `Project=saa-d4-p2` (plus `Team=orders`, `Environment=prod` or `stage`) |
| Region | `ap-southeast-2` (Sydney) for every resource. **Flagged exception:** the Budgets, Cost Explorer (`ce`), Savings Plans (`savingsplans`) and Price List (`pricing`) APIs are called in `us-east-1` |
| Prerequisites: read first (guide chapters) | Chapter 2: `#t42-lb`, `#t42-purchasing`, `#t42-spot`, `#t42-families`, `#t42-services`, `#t42-scaling`, `#t42-availability`, Labs 2.1 to 2.3. Chapter 3: `#t43-capacity`, `#t43-commitments`, `#t43-dynamodb`, `#t43-caching`, `#t43-proxy`, `#t43-backup`, Labs 3.1 to 3.3. Chapter 1: `#t41-cost-tools` |
| Prerequisites: earlier projects whose code is COPIED | Project 1 `src/storage_platform/pricing.py` (Price List helper) is **copied** into `src/orders/pricing.py`. Never imported. Project 1's budget `saa-d4-monthly` and tag activations are reused (they live in the account, not in code) |
| Account state to check first | `aws freetier get-account-plan-state`. If you are on the Free plan, some services here (Aurora, NAT-free ALB stack) may be unavailable: stop and ask |

---

## 1. Goal and scope

### Technical inventory (reference, skip on first read)

The list below is the reference inventory. The milestones explain each piece.

SwiftDrop is a Sydney courier start-up. The order-tracking API has a double wave: weekday lunch (11:30 to 13:30) and dinner (17:30 to 20:00) peak near 300 requests per second, and overnight it is almost idle. Three operations: `POST /orders`, `GET /orders/{id}` (by far the most common, a few thousand hot orders read repeatedly) and `GET /reports/daily` (a relational aggregate opened about two hours a day).

Requirements: survive the loss of an Availability Zone in production, p99 under 250 ms at peak, nothing billed for staging and development outside business hours, near-zero cost for the reporting database when idle, and a cost per 1,000 requests plus a purchase recommendation backed by measurement.

The project builds a small FastAPI service on Arm64 Fargate behind an Application Load Balancer, with DynamoDB for order state, a Valkey cache, and an Aurora Serverless v2 database that pauses itself, then measures each decision.

### Out of scope

- NAT gateways. Tasks run in public subnets with public IPs (US$0.005 per hour each). Project 3 moves them to private subnets and prices the alternative.
- HTTPS, custom domain, ACM certificate. The ALB listens on HTTP port 80 (learning shortcut, flagged). Project 3 stretch ideas cover TLS.
- RDS Proxy, read replicas. Deliberately absent so Aurora can pause. The guide covers them in Chapter 3 and Lab 3.3.
- Purchasing any Savings Plan or Reserved Instance. The commitment is a recommendation only.
- AWS App Runner (closed to new customers since 30 April 2026). EKS and plain EC2 are listed as alternatives only.
- Multi-Region, DAX, and a Lambda variant of the service. All are stretch ideas. Lambda is priced from measured data in M7, not deployed.

### Assumptions (change any at approval)

1. **Load mix.** The guide does not give one. This plan uses 90 percent `GET /orders/{id}` and 10 percent `POST /orders`. `GET /reports/daily` is excluded from the load runs (it is tested separately in M5 and M9).
2. **VPC.** The guide does not define one. This plan builds a dedicated VPC `10.40.0.0/16` with two public subnets (one per AZ), an internet gateway, and no private subnets and no NAT.
3. **Fargate weights.** The guide says "FARGATE base 2 and FARGATE_SPOT weight 4" and "the rest on Fargate Spot". This plan reads that as `FARGATE base=2 weight=0` and `FARGATE_SPOT weight=4`, so every task above the two-task base is Spot.
4. **Nightly copy source.** The orders table is keyed by `order_id` only, so "copy the day's orders" needs a way to find them without a Scan. This plan adds a global secondary index `order_day-index` in M5 (see decision D6).
5. **Stage copy.** A "stage copy of the service" is a second ECS service `orders-stage` on the same ALB (path rule `/stage/*`), its own target group, and its own on-demand table `saa-d4-p2-orders-stage`.
6. **App routes** use an optional `ROUTE_PREFIX` environment variable (empty in prod, `/stage` in stage), because the ALB forwards the full path.

---

## 2. Open decisions for you

| # | Decision | Options (one-line trade-off) | Default |
|---|---|---|---|
| D1 | Application compute | **ECS on Fargate, Arm64 container** (no servers, task-sized steps, takes a Savings Plan). Lambda container with Lambda Web Adapter behind a function URL or API Gateway (zero at idle, about twice the cost per busy hour, priced in M7 not built). ECS on EC2 with an Auto Scaling group capacity provider and Spot (cheapest at dense steady packing, you patch and size instances). EKS (adds a control-plane fee). Plain EC2 in an Auto Scaling group (most control, most operations work). **App Runner excluded:** closed to new customers | Fargate Arm64 |
| D2 | Infrastructure as code | **AWS CDK Python in `infra/`**. Terraform, CloudFormation, SAM (suits the Lambda variant), or console and CLI scripts (shows every call, no teardown safety net) | CDK Python |
| D3 | Interface | **FastAPI behind the ALB**. API Gateway with Lambda (suits the Lambda variant, adds per-request charges) | FastAPI behind ALB |
| D4 | Nightly copy compute | **Lambda on an EventBridge Scheduler schedule** (runs a minute a day). Step Functions with Lambda steps (worth it only for a multi-step workflow with retries). Scheduled ECS task (for jobs above Lambda's 15-minute limit) | Lambda plus Scheduler |
| D5 | Load generator location | **Your laptop in WSL2** (the guide's assumption, inbound free, responses cost US$0.114 per GB internet egress, p99 includes your WAN round trip to Sydney). A one-off load task in the same VPC (no egress cost, clean p99, adds Fargate runtime and one more thing to tear down) | Laptop, with a note on the RTT. Switch to in-VPC if the laptop link makes p99 meaningless |
| D6 | How the nightly loader finds the day's orders | **GSI `order_day-index`** (no Scan, adds write cost, created in M5 so M2 numbers stay clean). Scan with a filter (cheap at lab scale, teaches the wrong lesson). DynamoDB Streams to a Lambda (more moving parts) | GSI |
| D7 | Cache engine | **ElastiCache for Valkey, one `cache.t4g.micro` node** (US$0.0192 per hour). DAX (stretch). ElastiCache Serverless for Valkey (no node-hours, different billing) | One Valkey node |
| D8 | Compute Optimizer for the Fargate service needs **24 hours** of metrics in the past 14 days. A four-hour session cannot satisfy that | Keep the service running idle at minimum size for 24 hours (about US$2, derived from the hourly figures below), or record "not available yet" and use measured utilization | Record "not available yet", revisit if you ever leave a stack up a day |
| D9 | **Unit tests.** The workshop says `uv run pytest` covers the routes. Do you want unit tests written? | Yes: tests for routes, the cache-aside logic and the cost model, using the in-memory fake. No: skip all pytest steps, and replace the route check with a `curl` smoke script | Not assumed. Needs your answer |

---

## 3. Architecture

```mermaid
flowchart LR
  U["Load script: mobile app traffic"] --> ALB["ALB, 2 AZs, path rules"]
  ALB -->|"/orders and /reports"| SVC["ECS service orders: FastAPI on Fargate Arm64"]
  ALB -->|"/stage/*"| STG["ECS service orders-stage, scheduled off at night"]
  SVC -->|"hot reads, cache-aside, 30 s TTL"| VK["ElastiCache Valkey, cache.t4g.micro"]
  SVC -->|"orders by ID"| DDB["DynamoDB orders, on-demand with maximum throughput"]
  SCH["EventBridge Scheduler, nightly"] --> ETL["Loader Lambda"]
  ETL -->|"query order_day-index"| DDB
  ETL -->|"RDS Data API, batched"| AUR["Aurora Serverless v2 PostgreSQL, min 0 ACU"]
  SVC -->|"GET /reports/daily via Data API, 3 attempts"| AUR
  AAS["Application Auto Scaling"] -->|"target tracking on ALBRequestCountPerTarget, schedules"| SVC
  CP["Capacity providers: FARGATE base 2, FARGATE_SPOT rest"] --> SVC
  CW["CloudWatch, Cost Explorer, Price List"] --> RPT["Cost per 1,000 requests report"]
```

### Data path in plain English

A client calls the ALB, which sends the request to a Fargate task in one of two Availability Zones. For `GET /orders/{id}` the service reads the Valkey cache first, falls back to DynamoDB on a miss (an eventually consistent read, half a read unit), and fills the cache with a 30-second TTL. `POST /orders` writes DynamoDB and deletes the cache key. A nightly Lambda queries the day's orders from the `order_day-index`, and writes them to Aurora in batched Data API statements. `GET /reports/daily` queries Aurora through the Data API, which resumes a paused cluster and holds no persistent connection that would block the pause.

Key decisions (from the guide): Arm64 Fargate costs 20 percent less per vCPU-hour and per GB-hour than x86 (US$0.03885 and US$0.00426 against US$0.04856 and US$0.00532). A two-task On-Demand base, one per zone, means a Spot interruption never takes the service below its floor. Target tracking follows the waves, schedules zero out non-production, and no proxy sits in front of Aurora because an RDS Proxy keeps connections open and would stop the pause.

---

## 4. Conventions used in every milestone

```bash
cd ~/Learning/aws/aws-saa-c03/order-tracking-service   # created at implementation
source .venv/bin/activate                              # after uv sync
export AWS_REGION=ap-southeast-2 AWS_DEFAULT_REGION=ap-southeast-2
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
export ECR=${ACCOUNT_ID}.dkr.ecr.ap-southeast-2.amazonaws.com
export TAGS_CLI='Key=Project,Value=saa-d4-p2'
```

- **IaC note.** If you choose CDK (D2), each resource is declared in `infra/` and the CLI block is the learning view and the verification. The "What changes" tables name the CDK construct.
- **Teardown first.** Destroy the stack at the end of every session. The ALB, Fargate tasks, cache node and Aurora bill by the hour from creation.
- **Prices (guide, Sydney, 30 Nov 2026):** ALB US$0.0252 per hour plus US$0.008 per LCU-hour plus US$0.005 per hour per public IPv4. Fargate Arm US$0.03885 per vCPU-hour and US$0.00426 per GB-hour. Valkey `cache.t4g.micro` US$0.0192 per hour. Aurora Serverless v2 US$0.20 per ACU-hour, storage US$0.11 per GB-month (10 GiB minimum). DynamoDB on-demand US$0.1425 per million read units and US$0.71 per million write units, provisioned US$0.000148 per RCU-hour and US$0.00074 per WCU-hour.

---

## 5. Milestones

### Milestone 1: Build the service and run it locally

**Skill:** 4.2.5 (architecture) starts here.

#### Why this matters

If the container only runs on your x86 laptop, the first Arm64 deploy fails at 11 p.m. with `exec format error` after you have already paid for the ALB. Building a multi-architecture image and running the Arm64 variant locally finds that before any AWS bill starts.

#### How it works

```
docker buildx build --platform linux/amd64,linux/arm64   -> one manifest list, two images
docker run --platform linux/arm64 ...                     -> QEMU emulation in WSL2, proves the image runs on Arm
GET /orders/{id}  -> repository.get(id)   (in-memory fake locally, DynamoDB later)
POST /orders      -> repository.put(order), cache.delete(id)   (cache is a no-op until M6)
GET /health       -> 200 {"status":"ok"}    (the ALB health check in M3)
```

- Python code, no AWS resource in this milestone.
- Order item: `order_id`, `order_day` (YYYY-MM-DD, needed for M5), `status`, `items`, `total_cents`, `created_at`, `updated_at`, under 1 KB so a write costs one unit.

#### What changes

| File | What changes |
|---|---|
| `pyproject.toml`, `.python-version`, `uv.lock` | `uv init`, add `fastapi`, `uvicorn`, `boto3`, `pydantic`, `httpx` (load script), and the valkey client later |
| `src/orders/main.py` | FastAPI app with three routes plus `/health`, optional `ROUTE_PREFIX` |
| `src/orders/repository.py` | `OrderRepository` protocol, `DynamoOrderRepository`, `InMemoryOrderRepository` |
| `src/orders/config.py` | Environment variables: `TABLE_NAME`, `CACHE_ENDPOINT`, `AURORA_CLUSTER_ARN`, `AURORA_SECRET_ARN`, `DB_NAME`, `ROUTE_PREFIX` |
| `Dockerfile` | Slim Python base image, non-root user, `CMD uvicorn`, stop on SIGTERM |
| `tests/test_routes.py` | Only if D9 is yes |
| `loadtest/run.py` | Open-loop async load script, written here, used from M2 |
| `src/orders/pricing.py` | **Copied** from Project 1 |

#### Implementation checklist

- [ ] **1.1 Create the project.** `uv init order-tracking-service && cd order-tracking-service && uv add fastapi uvicorn boto3 pydantic httpx`.
- [ ] **1.2 Write the app, the repository fake, `/health`, and the Dockerfile.**
- [ ] **1.3 Build multi-arch and run the Arm64 image.** Local only, no AWS resource.
  - **Console path:** Docker Desktop (or your Docker UI) → **Builds**, to see the multi-platform build. There is no AWS console step.
  - **CLI/Boto3 path:**
    ```bash
    docker run --privileged --rm tonistiigi/binfmt --install arm64     # enable Arm emulation in WSL2
    docker buildx create --name saa-d4 --use || docker buildx use saa-d4
    docker buildx build --platform linux/amd64,linux/arm64 -t orders:dev .
    docker buildx build --platform linux/arm64 -t orders:arm --load .
    docker run --rm -p 8000:8000 --platform linux/arm64 -e REPO=memory orders:arm &
    curl -s localhost:8000/health
    ```
- [ ] **1.4 (If D9 is yes) run tests:** `uv run pytest -q`.

#### Verify

```bash
curl -s localhost:8000/health                                   # expect: {"status":"ok"}
curl -s -X POST localhost:8000/orders -H 'content-type: application/json' \
  -d '{"order_id":"o-1","status":"created","items":["pizza"],"total_cents":2500}'
curl -s localhost:8000/orders/o-1                                # expect: the order JSON
docker buildx imagetools inspect orders:dev 2>/dev/null | grep -i platform || docker image inspect orders:arm --format '{{.Architecture}}'
# expect: arm64
```

#### Cost trap and teardown

Free. Stop the container with `docker stop $(docker ps -q)`.

---

### Milestone 2: Create DynamoDB and decide the capacity mode from data

**Skill:** 4.3.3 (cost-effective database service).

#### Why this matters

"On-demand is simpler" and "provisioned is cheaper" are both true, at different utilizations. Choosing by habit leaves either idle capacity billing all night or a surprise bill on the first busy day. The guide's break-even is about 29 percent steady utilization. You should arrive at your own number from measured units.

#### How it works

```
Prices (Sydney):
  on-demand  : US$0.1425 per million read units, US$0.71 per million write units
  provisioned: US$0.000148 per RCU-hour, US$0.00074 per WCU-hour
One provisioned WCU for a month = 730 h x 0.00074 = US$0.5402
One WCU fully used for a month  = 2,628,000 writes x US$0.71/million = US$1.866
Break-even utilization = 0.5402 / 1.866 = 28.95 percent       (derived; reads give 28.8 percent)

Measured at 50, 150 and 300 requests per second (90 percent GET at 0.5 read units, 10 percent POST at 1 write unit):
  consumed units per second -> on-demand cost per month if sustained
                            -> provisioned cost per month with auto scaling at a 70 percent target
```

- Trigger: the load script against the app running on your laptop, hitting the real table in Sydney.
- System: the table is on-demand with a **maximum throughput** of 200 read units and 200 write units per second, so a bug cannot generate unbounded charges. The cap is applied on a best-effort basis (the AWS announcement says it is a target, not a hard ceiling).
- You see: a three-row table of consumed units and cost, the utilization at which provisioned wins, and a chosen mode with a reason.
- Reads use `ConsistentRead=False` because the cache already accepts staleness and eventual reads cost half.

#### What changes

| File | What changes |
|---|---|
| `src/orders/repository.py` | DynamoDB implementation with `ReturnConsumedCapacity` logging |
| `src/orders/cost_model.py` | New. `dynamodb_monthly(on_demand_units, provisioned_target_util)`, break-even function |
| `loadtest/run.py` | Rates 50, 150, 300, records p50, p95, p99, status counts |
| `infra/` | `dynamodb.Table` (on-demand, `on_demand_throughput`) |
| `README.md` | The three-rate table and the mode decision |

#### Implementation checklist

- [ ] **2.1 Create the orders table (on-demand with a maximum).**
  - **Console path:** **Services → DynamoDB → Tables → Create table → Table name** `saa-d4-p2-orders` → **Partition key** `order_id` (String) → **Table settings → Customize settings → Read/write capacity settings → On-demand → Maximum table throughput** read `200`, write `200` → **Tags** `Project=saa-d4-p2`, `Team=orders`, `Environment=prod` → **Create table**.
  - **CLI/Boto3 path:**
    ```bash
    aws dynamodb create-table --table-name saa-d4-p2-orders \
      --attribute-definitions AttributeName=order_id,AttributeType=S \
      --key-schema AttributeName=order_id,KeyType=HASH \
      --billing-mode PAY_PER_REQUEST \
      --on-demand-throughput MaxReadRequestUnits=200,MaxWriteRequestUnits=200 \
      --tags Key=Project,Value=saa-d4-p2 Key=Team,Value=orders Key=Environment,Value=prod
    aws dynamodb wait table-exists --table-name saa-d4-p2-orders
    ```
- [ ] **2.2 Run the app locally against the table, then load at 50, 150 and 300 requests per second** (5 minutes each is enough for this milestone).
  - **Console path:** **DynamoDB → Tables → saa-d4-p2-orders → Monitor** shows consumed read and write capacity.
  - **CLI/Boto3 path:**
    ```bash
    TABLE_NAME=saa-d4-p2-orders REPO=dynamodb uv run uvicorn orders.main:app --port 8000 &
    for R in 50 150 300; do uv run python loadtest/run.py --base-url http://localhost:8000 --rate $R --duration 300 \
      --mix get=90,post=10 --hot-keys 3000 --out loadtest/results-ddb-$R.json; done
    aws cloudwatch get-metric-statistics --namespace AWS/DynamoDB --metric-name ConsumedReadCapacityUnits \
      --dimensions Name=TableName,Value=saa-d4-p2-orders \
      --start-time "$(date -u -d '40 minutes ago' +%Y-%m-%dT%H:%M:%SZ)" --end-time "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
      --period 60 --statistics Sum --query 'sort_by(Datapoints,&Timestamp)[].[Timestamp,Sum]' --output table
    ```
    Divide the per-minute Sum by 60 for units per second. Repeat for `ConsumedWriteCapacityUnits`.
- [ ] **2.3 Compute both costs and the break-even** with `cost_model.py`, then write the mode decision for production in the README with its reason. If the measured utilization of a provisioned table would sit under 29 percent over the day, on-demand wins. Report whichever outcome you measure.

#### Verify

```bash
aws dynamodb describe-table --table-name saa-d4-p2-orders \
  --query 'Table.{Mode:BillingModeSummary.BillingMode,MaxR:OnDemandThroughput.MaxReadRequestUnits,MaxW:OnDemandThroughput.MaxWriteRequestUnits}'
# expect: {"Mode":"PAY_PER_REQUEST","MaxR":200,"MaxW":200}
python -c "import json;print([json.load(open(f'loadtest/results-ddb-{r}.json'))['p99_ms'] for r in (50,150,300)])"
# expect: three p99 values, recorded in the README
```

#### Cost trap and teardown

On-demand costs only per request (cents here). The orders table is deleted at M9 teardown: `aws dynamodb delete-table --table-name saa-d4-p2-orders`. Decline a final backup, and remove any on-demand backups (they bill separately).

---

### Milestone 3: Deploy on Fargate behind an ALB and right-size the task

**Skills:** 4.2.1 (ALB), 4.2.5 (Arm64), 4.2.6 (right-sizing).

#### Why this matters

A 0.5 vCPU task on a service that peaks at 25 percent CPU pays for twice the compute it uses, all day, times every task. Right-sizing is a measurement, not a guess: shrink until p99 still meets the 250 ms target with about 60 percent peak CPU. The same milestone shows why one ALB beats one per service (the hourly floor is paid once).

#### How it works

```
client -> ALB (2 AZs, HTTP:80, listener default -> prod target group)
       -> Fargate task (awsvpc, Arm64, public subnet + public IP) port 8000 -> DynamoDB over the internet gateway

Right-size loop at 300 requests per second:
  size 0.5 vCPU / 1 GB  -> read CPUUtilization max, MemoryUtilization max, p99
  size 0.25 vCPU / 0.5 GB -> repeat
  keep the smallest size where p99 < 250 ms and peak CPU is about 60 percent
Cost check (guide): two tasks at 0.25 vCPU and 0.5 GB Arm =
  2 x (0.25 x 0.03885 + 0.5 x 0.00426) = US$0.0237 per hour
```

- Trigger: you push the image, create the stack, run the load.
- System: ECS registers task IPs in an IP-type target group. The ALB health check calls `/health` every 10 seconds. Deregistration delay is reduced to 30 seconds so a replaced task drains quickly (the default is 300).
- You see: `describe-services` at desired count 2, a 300 rps run with a p99 and a peak CPU number, and the Compute Optimizer finding (or "not available yet", see D8).

#### What changes

| File | What changes |
|---|---|
| `infra/` | VPC, 2 public subnets, IGW, route table, three security groups, ECR repo, log group, two IAM roles, ALB, target group, listener, ECS cluster, task definition, service |
| `Dockerfile` | No change. Pushed multi-arch |
| `README.md` | Chosen task size with the evidence |

#### Implementation checklist

- [ ] **3.1 Create the VPC, subnets, internet gateway and security groups.**
  - **Console path:** **Services → VPC → Your VPCs → Create VPC → VPC and more → Name tag** `saa-d4-p2` → **IPv4 CIDR** `10.40.0.0/16` → **Number of AZs** 2 → **Public subnets** 2 → **Private subnets** 0 → **NAT gateways** None → **VPC endpoints** None → **Create VPC**. Then **VPC → Security groups → Create security group** for `saa-d4-p2-alb` (inbound HTTP 80 from `0.0.0.0/0`), `saa-d4-p2-task` (inbound TCP 8000 from the ALB group) and `saa-d4-p2-data` (inbound TCP 6379 from the task group, added in M6).
  - **CLI/Boto3 path:**
    ```bash
    VPC=$(aws ec2 create-vpc --cidr-block 10.40.0.0/16 --query Vpc.VpcId --output text \
      --tag-specifications 'ResourceType=vpc,Tags=[{Key=Name,Value=saa-d4-p2},{Key=Project,Value=saa-d4-p2}]')
    aws ec2 modify-vpc-attribute --vpc-id $VPC --enable-dns-hostnames
    IGW=$(aws ec2 create-internet-gateway --query InternetGateway.InternetGatewayId --output text \
      --tag-specifications 'ResourceType=internet-gateway,Tags=[{Key=Project,Value=saa-d4-p2}]')
    aws ec2 attach-internet-gateway --internet-gateway-id $IGW --vpc-id $VPC
    SUBA=$(aws ec2 create-subnet --vpc-id $VPC --cidr-block 10.40.1.0/24 --availability-zone ap-southeast-2a \
      --tag-specifications 'ResourceType=subnet,Tags=[{Key=Project,Value=saa-d4-p2}]' --query Subnet.SubnetId --output text)
    SUBB=$(aws ec2 create-subnet --vpc-id $VPC --cidr-block 10.40.2.0/24 --availability-zone ap-southeast-2b \
      --tag-specifications 'ResourceType=subnet,Tags=[{Key=Project,Value=saa-d4-p2}]' --query Subnet.SubnetId --output text)
    for S in $SUBA $SUBB; do aws ec2 modify-subnet-attribute --subnet-id $S --map-public-ip-on-launch; done
    RT=$(aws ec2 create-route-table --vpc-id $VPC --query RouteTable.RouteTableId --output text \
      --tag-specifications 'ResourceType=route-table,Tags=[{Key=Project,Value=saa-d4-p2}]')
    aws ec2 create-route --route-table-id $RT --destination-cidr-block 0.0.0.0/0 --gateway-id $IGW
    for S in $SUBA $SUBB; do aws ec2 associate-route-table --route-table-id $RT --subnet-id $S; done
    ALB_SG=$(aws ec2 create-security-group --group-name saa-d4-p2-alb --description alb --vpc-id $VPC \
      --tag-specifications 'ResourceType=security-group,Tags=[{Key=Project,Value=saa-d4-p2}]' --query GroupId --output text)
    TASK_SG=$(aws ec2 create-security-group --group-name saa-d4-p2-task --description task --vpc-id $VPC \
      --tag-specifications 'ResourceType=security-group,Tags=[{Key=Project,Value=saa-d4-p2}]' --query GroupId --output text)
    DATA_SG=$(aws ec2 create-security-group --group-name saa-d4-p2-data --description data --vpc-id $VPC \
      --tag-specifications 'ResourceType=security-group,Tags=[{Key=Project,Value=saa-d4-p2}]' --query GroupId --output text)
    aws ec2 authorize-security-group-ingress --group-id $ALB_SG --protocol tcp --port 80 --cidr 0.0.0.0/0
    aws ec2 authorize-security-group-ingress --group-id $TASK_SG --protocol tcp --port 8000 --source-group $ALB_SG
    ```
- [ ] **3.2 Create the ECR repository and push the multi-arch image.**
  - **Console path:** **Services → Amazon ECR → Private registry → Repositories → Create repository → Repository name** `saa-d4-p2/orders` → **Image tag mutability** Mutable → **Scan on push** on → **Tags** Project → **Create**. Pushing needs the CLI.
  - **CLI/Boto3 path:**
    ```bash
    aws ecr create-repository --repository-name saa-d4-p2/orders --image-scanning-configuration scanOnPush=true --tags $TAGS_CLI
    aws ecr get-login-password | docker login --username AWS --password-stdin $ECR
    docker buildx build --platform linux/amd64,linux/arm64 -t $ECR/saa-d4-p2/orders:v1 --push .
    docker buildx imagetools inspect $ECR/saa-d4-p2/orders:v1 | grep -i 'platform'
    # expect: linux/amd64 and linux/arm64 lines
    ```
- [ ] **3.3 Create the two IAM roles and the log group.**
  - **Console path:** **Services → IAM → Roles → Create role → AWS service → Elastic Container Service → Elastic Container Service Task →** attach `AmazonECSTaskExecutionRolePolicy` → **Role name** `saa-d4-p2-exec` → **Create**. Repeat with no managed policy for `saa-d4-p2-task`, then **Add permissions → Create inline policy** (DynamoDB access JSON below). **Services → CloudWatch → Log groups → Create log group** `/ecs/saa-d4-p2/orders`, retention 1 week.
  - **CLI/Boto3 path:**
    ```bash
    TRUST='{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ecs-tasks.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
    aws iam create-role --role-name saa-d4-p2-exec --assume-role-policy-document "$TRUST" --tags $TAGS_CLI
    aws iam attach-role-policy --role-name saa-d4-p2-exec --policy-arn arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy
    aws iam create-role --role-name saa-d4-p2-task --assume-role-policy-document "$TRUST" --tags $TAGS_CLI
    aws iam put-role-policy --role-name saa-d4-p2-task --policy-name ddb --policy-document "{
      \"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",
      \"Action\":[\"dynamodb:GetItem\",\"dynamodb:PutItem\",\"dynamodb:UpdateItem\",\"dynamodb:Query\"],
      \"Resource\":[\"arn:aws:dynamodb:ap-southeast-2:${ACCOUNT_ID}:table/saa-d4-p2-orders\",
                    \"arn:aws:dynamodb:ap-southeast-2:${ACCOUNT_ID}:table/saa-d4-p2-orders/index/*\"]}]}"
    aws logs create-log-group --log-group-name /ecs/saa-d4-p2/orders --tags Project=saa-d4-p2
    aws logs put-retention-policy --log-group-name /ecs/saa-d4-p2/orders --retention-in-days 7
    ```
- [ ] **3.4 Create the ALB, target group and listener.**
  - **Console path:** **Services → EC2 → Load Balancing → Load Balancers → Create load balancer → Application Load Balancer → Create → Load balancer name** `saa-d4-p2-alb` → **Scheme** Internet-facing → **VPC** `saa-d4-p2` → **Mappings** both AZs → **Security groups** `saa-d4-p2-alb` → **Listeners and routing** HTTP:80 → **Create target group → Target type** IP addresses → **Name** `saa-d4-p2-prod` → **Protocol:Port** HTTP:8000 → **Health check path** `/health` → **Create target group** → back in the ALB form choose it → **Create load balancer**. Then **Target groups → saa-d4-p2-prod → Attributes → Edit → Deregistration delay** `30`.
  - **CLI/Boto3 path:**
    ```bash
    ALB_ARN=$(aws elbv2 create-load-balancer --name saa-d4-p2-alb --subnets $SUBA $SUBB --security-groups $ALB_SG \
      --scheme internet-facing --type application --tags $TAGS_CLI --query 'LoadBalancers[0].LoadBalancerArn' --output text)
    TG_ARN=$(aws elbv2 create-target-group --name saa-d4-p2-prod --protocol HTTP --port 8000 --vpc-id $VPC --target-type ip \
      --health-check-path /health --health-check-interval-seconds 10 --healthy-threshold-count 2 --unhealthy-threshold-count 2 \
      --tags $TAGS_CLI --query 'TargetGroups[0].TargetGroupArn' --output text)
    aws elbv2 modify-target-group-attributes --target-group-arn $TG_ARN --attributes Key=deregistration_delay.timeout_seconds,Value=30
    aws elbv2 create-listener --load-balancer-arn $ALB_ARN --protocol HTTP --port 80 \
      --default-actions Type=forward,TargetGroupArn=$TG_ARN --tags $TAGS_CLI
    ALB_DNS=$(aws elbv2 describe-load-balancers --load-balancer-arns $ALB_ARN --query 'LoadBalancers[0].DNSName' --output text)
    ```
- [ ] **3.5 Create the cluster, task definition (0.5 vCPU, 1 GB, Arm64) and service across two zones.**
  - **Console path:** **Services → Amazon ECS → Clusters → Create cluster → Cluster name** `saa-d4-p2` → **Infrastructure** AWS Fargate (serverless) → **Create**. **Task definitions → Create new task definition → Task definition family** `saa-d4-p2-orders` → **Launch type** AWS Fargate → **Operating system/Architecture** Linux/ARM64 → **CPU** 0.5 vCPU → **Memory** 1 GB → **Task role** `saa-d4-p2-task` → **Task execution role** `saa-d4-p2-exec` → **Container** name `orders`, image URI `<ECR>/saa-d4-p2/orders:v1`, port 8000, env `TABLE_NAME`, `REPO=dynamodb`, **Stop timeout** 120 → **Create**. **Clusters → saa-d4-p2 → Services → Create → Compute options → Launch type** Fargate → **Task definition** the family → **Service name** `orders` → **Desired tasks** 2 → **Networking** VPC `saa-d4-p2`, both subnets, security group `saa-d4-p2-task`, **Public IP** Turned on → **Load balancing → Application Load Balancer → Use an existing load balancer** → listener 80 → target group `saa-d4-p2-prod` → **Create**.
  - **CLI/Boto3 path:**
    ```bash
    aws ecs create-cluster --cluster-name saa-d4-p2 --capacity-providers FARGATE FARGATE_SPOT --tags key=Project,value=saa-d4-p2
    cat > taskdef.json <<EOF
    {"family":"saa-d4-p2-orders","networkMode":"awsvpc","requiresCompatibilities":["FARGATE"],"cpu":"512","memory":"1024",
     "runtimePlatform":{"cpuArchitecture":"ARM64","operatingSystemFamily":"LINUX"},
     "executionRoleArn":"arn:aws:iam::${ACCOUNT_ID}:role/saa-d4-p2-exec","taskRoleArn":"arn:aws:iam::${ACCOUNT_ID}:role/saa-d4-p2-task",
     "containerDefinitions":[{"name":"orders","image":"${ECR}/saa-d4-p2/orders:v1","essential":true,"stopTimeout":120,
       "portMappings":[{"containerPort":8000,"protocol":"tcp"}],
       "environment":[{"name":"TABLE_NAME","value":"saa-d4-p2-orders"},{"name":"REPO","value":"dynamodb"}],
       "logConfiguration":{"logDriver":"awslogs","options":{"awslogs-group":"/ecs/saa-d4-p2/orders","awslogs-region":"ap-southeast-2","awslogs-stream-prefix":"orders"}}}]}
    EOF
    aws ecs register-task-definition --cli-input-json file://taskdef.json --tags key=Project,value=saa-d4-p2
    aws ecs create-service --cluster saa-d4-p2 --service-name orders --task-definition saa-d4-p2-orders --desired-count 2 --launch-type FARGATE \
      --network-configuration "awsvpc={subnets=[$SUBA,$SUBB],securityGroups=[$TASK_SG],assignPublicIp=ENABLED}" \
      --load-balancers targetGroupArn=$TG_ARN,containerName=orders,containerPort=8000 \
      --health-check-grace-period-seconds 30 --tags key=Project,value=saa-d4-p2
    aws ecs wait services-stable --cluster saa-d4-p2 --services orders
    ```
- [ ] **3.6 Load at 300 rps for 10 minutes and read utilization.**
  - **Console path:** **ECS → Clusters → saa-d4-p2 → Services → orders → Health and metrics** shows CPU and memory.
  - **CLI/Boto3 path:**
    ```bash
    uv run python loadtest/run.py --base-url http://$ALB_DNS --rate 300 --duration 600 --mix get=90,post=10 --hot-keys 3000 --out loadtest/results-size-512.json
    for M in CPUUtilization MemoryUtilization; do aws cloudwatch get-metric-statistics --namespace AWS/ECS --metric-name $M \
      --dimensions Name=ClusterName,Value=saa-d4-p2 Name=ServiceName,Value=orders \
      --start-time "$(date -u -d '15 minutes ago' +%Y-%m-%dT%H:%M:%SZ)" --end-time "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
      --period 60 --statistics Maximum Average --query 'sort_by(Datapoints,&Timestamp)[].[Timestamp,Maximum,Average]' --output table; done
    ```
- [ ] **3.7 Shrink the task and repeat** (256 CPU units and 512 MB, then whichever step meets p99 under 250 ms at about 60 percent peak CPU). Edit `taskdef.json` cpu and memory, then:
  - **Console path:** **ECS → Task definitions → saa-d4-p2-orders → Create new revision →** change **CPU** and **Memory →** **Create**; **Services → orders → Update service →** choose the new revision → **Force new deployment → Update**.
  - **CLI/Boto3 path:** `aws ecs register-task-definition --cli-input-json file://taskdef.json` then `aws ecs update-service --cluster saa-d4-p2 --service orders --task-definition saa-d4-p2-orders --force-new-deployment`.
- [ ] **3.8 Opt in to Compute Optimizer** (free, Lab 2.2) and record the recommendation if it exists (needs 24 h, see D8).
  - **Console path:** **Services → AWS Compute Optimizer → Get started** (or Opt in) → **ECS services on Fargate**.
  - **CLI/Boto3 path:**
    ```bash
    aws compute-optimizer update-enrollment-status --status Active
    aws compute-optimizer get-ecs-service-recommendations --query 'ecsServiceRecommendations[].[serviceArn,finding]'
    ```
    An empty list is expected inside the first 24 hours of service life.

#### Verify

```bash
aws ecs describe-services --cluster saa-d4-p2 --services orders --query 'services[0].[desiredCount,runningCount]'
# expect: [2, 2]
aws ecs describe-task-definition --task-definition saa-d4-p2-orders --query 'taskDefinition.runtimePlatform.cpuArchitecture'
# expect: "ARM64"
curl -s http://$ALB_DNS/health        # expect: {"status":"ok"}
python -c "import json;d=json.load(open('loadtest/results-size-512.json'));print(d['p99_ms'],d['achieved_rps'])"
# expect: p99 under 250 at the chosen size, achieved rate near 300
```

#### Cost trap and teardown

Hourly charges start now: ALB US$0.0252 plus US$0.005 per public IP (two), each task, and a public IPv4 per task at US$0.005 per hour. Do not add a NAT gateway. Destroy the stack at the end of the session (M9 has the full order). The ECR repo holds image storage: delete it with `aws ecr delete-repository --repository-name saa-d4-p2/orders --force`.

---

### Milestone 4: Add Spot, scaling and schedules

**Skills:** 4.2.2 (scaling and Spot), 4.2.4 (availability by workload class).

#### Why this matters

Provisioning for the lunch peak all day triples the compute bill, and running staging overnight bills 118 hours a week for 50 hours of use. Spot cuts the elastic part by up to 70 percent but can be reclaimed with two minutes of notice. A two-task On-Demand base means a reclaim can never take the service below its floor.

#### How it works

```
Capacity provider strategy:   FARGATE base 2 (weight 0)      -> tasks 1 and 2 (one per zone), always On-Demand
                              FARGATE_SPOT weight 4          -> tasks 3 to 10, Spot
Target tracking (ALBRequestCountPerTarget):
   TargetValue = requests per target per minute at about 60 percent CPU, from the M3 load test
   min 2, max 10     -> adds tasks on the waves, removes them overnight
Stage service orders-stage: scheduled actions (Australia/Sydney)
   19:00 Mon-Fri -> Min 0, Max 0     07:00 Mon-Fri -> Min 1, Max 1     (weekends stay at 0)
```

- Trigger: traffic, or a schedule firing.
- System: ECS places the first two tasks on `FARGATE`, the rest on `FARGATE_SPOT`. If Spot capacity is unavailable the service stays at the base, which is the behavior you want. A Spot interruption sends SIGTERM and a two-minute notice, so `stopTimeout` is 120.
- You see: `describe-services` with the strategy, a scaling policy, and scheduled actions with a time zone.
- Check the per-minute unit of `ALBRequestCountPerTarget` in the CloudWatch metric before trusting the formula: target = (requests per second per task at 60 percent CPU) x 60.

#### What changes

| File | What changes |
|---|---|
| `infra/` | Capacity provider strategy, `appscaling.ScalableTarget`, target tracking policy, stage service, stage target group, listener rule, scheduled actions |
| `src/orders/main.py` | `ROUTE_PREFIX` support, SIGTERM-friendly shutdown |
| `README.md` | Derived target value, strategy, and schedules |

#### Implementation checklist

- [ ] **4.1 Move production to the capacity provider strategy.**
  - **Console path:** **ECS → Clusters → saa-d4-p2 → Services → orders → Update service → Compute configuration → Compute options → Capacity provider strategy → Add capacity provider** `FARGATE` Base `2` Weight `0`, `FARGATE_SPOT` Base `0` Weight `4` → tick **Force new deployment → Update**.
  - **CLI/Boto3 path:**
    ```bash
    aws ecs put-cluster-capacity-providers --cluster saa-d4-p2 --capacity-providers FARGATE FARGATE_SPOT \
      --default-capacity-provider-strategy capacityProvider=FARGATE,weight=1
    aws ecs update-service --cluster saa-d4-p2 --service orders --force-new-deployment \
      --capacity-provider-strategy capacityProvider=FARGATE,base=2,weight=0 capacityProvider=FARGATE_SPOT,weight=4
    ```
- [ ] **4.2 Register the scalable target and the target tracking policy.**
  - **Console path:** **ECS → Clusters → saa-d4-p2 → Services → orders → Update service → Service auto scaling → Use Service Auto Scaling → Minimum number of tasks** `2` → **Maximum** `10` → **Scaling policy type** Target tracking → **Policy name** `req-per-target` → **ECS service metric** ALBRequestCountPerTarget → **Target value** (your derived number) → **Update**.
  - **CLI/Boto3 path:**
    ```bash
    aws application-autoscaling register-scalable-target --service-namespace ecs --scalable-dimension ecs:service:DesiredCount \
      --resource-id service/saa-d4-p2/orders --min-capacity 2 --max-capacity 10
    LABEL="${ALB_ARN#*loadbalancer/}/${TG_ARN##*:}"     # app/saa-d4-p2-alb/<id>/targetgroup/saa-d4-p2-prod/<id>
    aws application-autoscaling put-scaling-policy --service-namespace ecs --scalable-dimension ecs:service:DesiredCount \
      --resource-id service/saa-d4-p2/orders --policy-name req-per-target --policy-type TargetTrackingScaling \
      --target-tracking-scaling-policy-configuration "{\"TargetValue\":${TARGET},\"ScaleOutCooldown\":60,\"ScaleInCooldown\":120,
        \"PredefinedMetricSpecification\":{\"PredefinedMetricType\":\"ALBRequestCountPerTarget\",\"ResourceLabel\":\"${LABEL}\"}}"
    ```
- [ ] **4.3 Create the stage copy** (own table, target group, path rule, service).
  - **Console path:** **DynamoDB → Create table** `saa-d4-p2-orders-stage` (on-demand, tags). **EC2 → Target Groups → Create target group** `saa-d4-p2-stage` (IP, HTTP:8000, health check `/stage/health`). **EC2 → Load Balancers → saa-d4-p2-alb → Listeners and rules → HTTP:80 → Add rule →** path `/stage/*` → forward to `saa-d4-p2-stage`, priority 10. **ECS → Task definitions** new revision with env `TABLE_NAME=saa-d4-p2-orders-stage`, `ROUTE_PREFIX=/stage` (family `saa-d4-p2-orders-stage`). **ECS → Services → Create** `orders-stage`, Fargate launch type, desired `1`, one subnet is enough, target group `saa-d4-p2-stage`.
  - **CLI/Boto3 path:**
    ```bash
    aws dynamodb create-table --table-name saa-d4-p2-orders-stage --attribute-definitions AttributeName=order_id,AttributeType=S \
      --key-schema AttributeName=order_id,KeyType=HASH --billing-mode PAY_PER_REQUEST \
      --tags Key=Project,Value=saa-d4-p2 Key=Team,Value=orders Key=Environment,Value=stage
    STG_TG=$(aws elbv2 create-target-group --name saa-d4-p2-stage --protocol HTTP --port 8000 --vpc-id $VPC --target-type ip \
      --health-check-path /stage/health --tags $TAGS_CLI --query 'TargetGroups[0].TargetGroupArn' --output text)
    LISTENER=$(aws elbv2 describe-listeners --load-balancer-arn $ALB_ARN --query 'Listeners[0].ListenerArn' --output text)
    aws elbv2 create-rule --listener-arn $LISTENER --priority 10 \
      --conditions Field=path-pattern,Values='/stage/*' --actions Type=forward,TargetGroupArn=$STG_TG
    # stage task definition: copy taskdef.json, family saa-d4-p2-orders-stage, TABLE_NAME=saa-d4-p2-orders-stage, ROUTE_PREFIX=/stage
    aws ecs register-task-definition --cli-input-json file://taskdef-stage.json --tags key=Project,value=saa-d4-p2
    aws iam put-role-policy --role-name saa-d4-p2-task --policy-name ddb-stage --policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":[\"dynamodb:GetItem\",\"dynamodb:PutItem\",\"dynamodb:UpdateItem\",\"dynamodb:Query\"],\"Resource\":\"arn:aws:dynamodb:ap-southeast-2:${ACCOUNT_ID}:table/saa-d4-p2-orders-stage\"}]}"
    aws ecs create-service --cluster saa-d4-p2 --service-name orders-stage --task-definition saa-d4-p2-orders-stage --desired-count 1 --launch-type FARGATE \
      --network-configuration "awsvpc={subnets=[$SUBA],securityGroups=[$TASK_SG],assignPublicIp=ENABLED}" \
      --load-balancers targetGroupArn=$STG_TG,containerName=orders,containerPort=8000 --tags key=Project,value=saa-d4-p2
    ```
- [ ] **4.4 Add the scheduled actions to the stage service.**
  - **Console path:** **Services → Amazon ECS → Clusters → saa-d4-p2 → Services → orders-stage → Service auto scaling** tab → **Scheduled actions → Create scheduled action →** name `stage-off-evening`, **Recurrence** Cron `0 19 ? * MON-FRI *`, **Time zone** Australia/Sydney, **Minimum** `0`, **Maximum** `0` → **Create**. Repeat for `stage-on-morning` (`0 7 ? * MON-FRI *`, minimum `1`, maximum `1`). The service must have Service Auto Scaling turned on first (minimum 0, maximum 1). Exact button labels are from the AWS Knowledge Center page and not verified in a live console.
  - **CLI/Boto3 path:**
    ```bash
    aws application-autoscaling register-scalable-target --service-namespace ecs --scalable-dimension ecs:service:DesiredCount \
      --resource-id service/saa-d4-p2/orders-stage --min-capacity 0 --max-capacity 1
    aws application-autoscaling put-scheduled-action --service-namespace ecs --scalable-dimension ecs:service:DesiredCount \
      --resource-id service/saa-d4-p2/orders-stage --scheduled-action-name stage-off-evening \
      --schedule "cron(0 19 ? * MON-FRI *)" --time-zone Australia/Sydney --scalable-target-action MinCapacity=0,MaxCapacity=0
    aws application-autoscaling put-scheduled-action --service-namespace ecs --scalable-dimension ecs:service:DesiredCount \
      --resource-id service/saa-d4-p2/orders-stage --scheduled-action-name stage-on-morning \
      --schedule "cron(0 7 ? * MON-FRI *)" --time-zone Australia/Sydney --scalable-target-action MinCapacity=1,MaxCapacity=1
    ```
- [ ] **4.5 Prove a schedule fires, without waiting for 19:00.** Add a one-time action three minutes ahead, watch the desired count fall to 0, then delete the test action.
  - **Console path:** same **Scheduled actions** tab, choose a one-time schedule (**Recurrence** Once) three minutes ahead, then delete it after the test.
  - **CLI/Boto3 path:**
    ```bash
    AT=$(date -u -d '+3 minutes' +%Y-%m-%dT%H:%M:%S)
    aws application-autoscaling put-scheduled-action --service-namespace ecs --scalable-dimension ecs:service:DesiredCount \
      --resource-id service/saa-d4-p2/orders-stage --scheduled-action-name test-once --schedule "at($AT)" \
      --scalable-target-action MinCapacity=0,MaxCapacity=0
    sleep 240; aws ecs describe-services --cluster saa-d4-p2 --services orders-stage --query 'services[0].desiredCount'   # expect 0
    aws application-autoscaling delete-scheduled-action --service-namespace ecs --scalable-dimension ecs:service:DesiredCount \
      --resource-id service/saa-d4-p2/orders-stage --scheduled-action-name test-once
    ```
    `at()` times are UTC unless you pass `--time-zone`. If you want the stage back up, `aws ecs update-service --cluster saa-d4-p2 --service orders-stage --desired-count 1` (the scalable target minimum is 0, so this is allowed).
- [ ] **4.6 Load the service and watch scale-out.** `uv run python loadtest/run.py ... --rate 300 --duration 600`, then `aws application-autoscaling describe-scaling-activities --service-namespace ecs --resource-id service/saa-d4-p2/orders`.

#### Verify

```bash
aws ecs describe-services --cluster saa-d4-p2 --services orders \
  --query 'services[0].capacityProviderStrategy'
# expect: FARGATE base 2 weight 0, FARGATE_SPOT weight 4
aws application-autoscaling describe-scaling-policies --service-namespace ecs --resource-id service/saa-d4-p2/orders \
  --query 'ScalingPolicies[].[PolicyName,PolicyType]'
# expect: [["req-per-target","TargetTrackingScaling"]]
aws application-autoscaling describe-scheduled-actions --service-namespace ecs \
  --query 'ScheduledActions[].[ScheduledActionName,Schedule,Timezone]'
# expect: stage-off-evening and stage-on-morning, Australia/Sydney
```

#### Cost trap and teardown

Each extra task is an hourly charge plus a public IPv4. Fargate Spot capacity may be missing in a zone, in which case the service stays at the base. Scale-in protects you overnight only while the policy exists. Delete the scheduled actions, the scaling policy, and `deregister-scalable-target` at teardown.

---

### Milestone 5: Add Aurora Serverless v2 for reporting

**Skills:** 4.3.1 (backup retention), 4.3.2 (engine), 4.3.3 (service), 4.3.4 (database type). Also 4.1.4 (Aurora storage grows by itself).

#### Why this matters

An operations team opens a report for two hours a day. A Multi-AZ `db.t4g.medium` at US$0.203 per hour bills 730 hours a month (about US$148.19) for 60 hours of use. Aurora Serverless v2 with a minimum of 0 ACUs bills no compute while paused, and the RDS Data API opens no persistent connection that would block the pause. The first call after a pause is slow, so the report route needs a retry.

#### How it works

```
00:00-09:00  no queries -> after SecondsUntilAutoPause (300 s) the instance pauses
            describe-db-clusters still says "available"; CloudWatch ACUUtilization reads 0
09:30        GET /reports/daily -> rds-data execute-statement -> Aurora resumes the writer -> query runs
              attempt 1 may time out while resuming -> attempt 2 or 3 succeeds (retry up to 3 times)
02:00 nightly: Lambda queries order_day-index -> batch_execute_statement (upsert) into orders_report
```

- Trigger: the schedule, or a report call.
- System: Aurora resumes on a Data API request. The guide warns that capacity after resume can be lower than before the pause, and that a paused instance receiving many connection attempts at once may fail some, so retry (the AWS documentation suggests three attempts).
- Cost comparison (derived from guide prices): Multi-AZ `db.t4g.medium` = 730 h x US$0.203 = US$148.19 a month. Serverless v2 for 2 active hours a day at an average of 0.5 ACU is 60 h x 0.5 x US$0.20 = US$6.00, plus storage 10 GiB x US$0.11 = US$1.10, so about US$7.10. Replace the active hours and ACU with your measured values.
- Engine decision numbers (Chapter 3): at 500 GB, RDS PostgreSQL Multi-AZ about US$532 a month against Aurora PostgreSQL writer plus reader about US$556, within five percent. PostgreSQL against MySQL is a fit question, not a price question.
- **RDS Proxy would keep connections open and stop the pause.** Do not attach one.

#### What changes

| File | What changes |
|---|---|
| `src/orders/reports.py` | New. Data API query with three attempts and backoff |
| `src/orders/loader.py` | New. Lambda handler: query the GSI, upsert in batches (keep each call at 100 parameter sets) |
| `src/orders/db_cost.py` | New. Serverless against provisioned monthly cost, backup retention what-if |
| `infra/` | DB subnet group, Aurora cluster and instance, loader Lambda, role, schedule, GSI on the table |
| `README.md` | Resume delay, cost comparison, retention note, engine decision |

#### Implementation checklist

- [ ] **5.1 Add the `order_day-index` GSI to the orders table** (on-demand, with a maximum throughput that matches the table).
  - **Console path:** **DynamoDB → Tables → saa-d4-p2-orders → Indexes → Create index → Partition key** `order_day` (String) → **Sort key** `created_at` (String) → **Index name** `order_day-index` → **Attribute projections** All → **Create index**.
  - **CLI/Boto3 path:**
    ```bash
    aws dynamodb update-table --table-name saa-d4-p2-orders \
      --attribute-definitions AttributeName=order_day,AttributeType=S AttributeName=created_at,AttributeType=S \
      --global-secondary-index-updates '[{"Create":{"IndexName":"order_day-index",
        "KeySchema":[{"AttributeName":"order_day","KeyType":"HASH"},{"AttributeName":"created_at","KeyType":"RANGE"}],
        "Projection":{"ProjectionType":"ALL"},
        "OnDemandThroughput":{"MaxReadRequestUnits":200,"MaxWriteRequestUnits":200}}}]'
    ```
    Every write now costs about double (table plus index). Record that in the M7 numbers.
- [ ] **5.2 Create the DB subnet group and the Aurora cluster (minimum 0, maximum 2 ACUs, Data API, 1-day backup).**
  - **Console path:** **Services → Amazon RDS → Subnet groups → Create DB subnet group → Name** `saa-d4-p2` → VPC `saa-d4-p2` → both subnets → **Create**. **Databases → Create database → Standard create → Aurora (PostgreSQL Compatible)** → a version that supports scaling to zero (the console lists them beside the capacity setting) → **Templates** Dev/Test → **DB cluster identifier** `saa-d4-p2-reports` → **Credentials management** Managed in AWS Secrets Manager → **Instance configuration** Serverless v2 → **Minimum capacity (ACUs)** `0` → **Maximum** `2` → **Pause after inactivity** `5 minutes` → **Availability and durability** Don't create an Aurora Replica → **Connectivity** VPC `saa-d4-p2`, subnet group `saa-d4-p2`, **Public access** No, security group `saa-d4-p2-data` → **Additional configuration → Backup retention period** 1 day → **Enable the RDS Data API** → **Tags** Project → **Create database**.
  - **CLI/Boto3 path:**
    ```bash
    aws rds create-db-subnet-group --db-subnet-group-name saa-d4-p2 --db-subnet-group-description saa-d4-p2 \
      --subnet-ids $SUBA $SUBB --tags $TAGS_CLI
    VER=$(aws rds describe-db-engine-versions --engine aurora-postgresql \
      --query 'DBEngineVersions[?ServerlessV2FeaturesSupport.MinCapacity==`0`].EngineVersion | [-1]' --output text)
    aws rds create-db-cluster --db-cluster-identifier saa-d4-p2-reports --engine aurora-postgresql --engine-version "$VER" \
      --serverless-v2-scaling-configuration MinCapacity=0,MaxCapacity=2,SecondsUntilAutoPause=300 \
      --master-username dbadmin --manage-master-user-password --storage-encrypted --enable-http-endpoint \
      --backup-retention-period 1 --db-subnet-group-name saa-d4-p2 --vpc-security-group-ids $DATA_SG \
      --database-name reports --tags $TAGS_CLI
    aws rds create-db-instance --db-instance-identifier saa-d4-p2-reports-1 --db-cluster-identifier saa-d4-p2-reports \
      --engine aurora-postgresql --db-instance-class db.serverless --no-publicly-accessible --tags $TAGS_CLI
    aws rds wait db-instance-available --db-instance-identifier saa-d4-p2-reports-1
    CLUSTER_ARN=$(aws rds describe-db-clusters --db-cluster-identifier saa-d4-p2-reports --query 'DBClusters[0].DBClusterArn' --output text)
    SECRET_ARN=$(aws rds describe-db-clusters --db-cluster-identifier saa-d4-p2-reports --query 'DBClusters[0].MasterUserSecret.SecretArn' --output text)
    ```
- [ ] **5.3 Create the reporting table through the Data API.**
  - **Console path:** **Services → Amazon RDS → Query Editor →** connect to the cluster with the secret → run the SQL.
  - **CLI/Boto3 path:**
    ```bash
    time aws rds-data execute-statement --resource-arn "$CLUSTER_ARN" --secret-arn "$SECRET_ARN" --database reports --sql \
      "CREATE TABLE IF NOT EXISTS orders_report (order_id text PRIMARY KEY, order_day date NOT NULL, status text, total_cents int)"
    ```
- [ ] **5.4 Create the loader role, function, and nightly schedule.**
  - **Console path:** **IAM → Roles → Create role → Lambda** `saa-d4-p2-loader-role` with `AWSLambdaBasicExecutionRole` plus the inline policy below → **Lambda → Create function** `saa-d4-p2-loader` (Python 3.13, arm64, env `TABLE_NAME`, `CLUSTER_ARN`, `SECRET_ARN`, `DB_NAME=reports`, timeout 2 min) → **EventBridge → Scheduler → Create schedule** `saa-d4-p2-nightly` cron `0 2 * * ? *`, time zone Australia/Sydney, target the function.
  - **CLI/Boto3 path:**
    ```bash
    aws iam create-role --role-name saa-d4-p2-loader-role --tags $TAGS_CLI --assume-role-policy-document \
      '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
    aws iam attach-role-policy --role-name saa-d4-p2-loader-role --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
    aws iam put-role-policy --role-name saa-d4-p2-loader-role --policy-name loader --policy-document "{
      \"Version\":\"2012-10-17\",\"Statement\":[
       {\"Effect\":\"Allow\",\"Action\":\"dynamodb:Query\",\"Resource\":\"arn:aws:dynamodb:ap-southeast-2:${ACCOUNT_ID}:table/saa-d4-p2-orders/index/order_day-index\"},
       {\"Effect\":\"Allow\",\"Action\":[\"rds-data:ExecuteStatement\",\"rds-data:BatchExecuteStatement\"],\"Resource\":\"${CLUSTER_ARN}\"},
       {\"Effect\":\"Allow\",\"Action\":\"secretsmanager:GetSecretValue\",\"Resource\":\"${SECRET_ARN}\"}]}"
    (cd src && zip -qr ../loader.zip orders)
    aws lambda create-function --function-name saa-d4-p2-loader --runtime python3.13 --architectures arm64 \
      --handler orders.loader.handler --zip-file fileb://loader.zip --timeout 120 --memory-size 256 \
      --role arn:aws:iam::${ACCOUNT_ID}:role/saa-d4-p2-loader-role \
      --environment "Variables={TABLE_NAME=saa-d4-p2-orders,CLUSTER_ARN=$CLUSTER_ARN,SECRET_ARN=$SECRET_ARN,DB_NAME=reports}" \
      --tags Project=saa-d4-p2
    # scheduler role and schedule exactly as in Project 1 step 8.4, with names saa-d4-p2-scheduler-role and saa-d4-p2-nightly
    ```
- [ ] **5.5 Give the service task role access to the Data API and the secret, and set the three Aurora variables on the task definition.** (`rds-data:ExecuteStatement` on the cluster ARN and `secretsmanager:GetSecretValue` on the secret ARN), then register a new revision and update the service.
  - **Console path:** **IAM → Roles → saa-d4-p2-task → Add permissions → Create inline policy**; **ECS → Task definitions →** new revision with env `AURORA_CLUSTER_ARN`, `AURORA_SECRET_ARN`, `DB_NAME` → **Update service**.
  - **CLI/Boto3 path:** `aws iam put-role-policy --role-name saa-d4-p2-task --policy-name data-api --policy-document file://data-api-policy.json`, then `register-task-definition` and `update-service --force-new-deployment` as in M3.
- [ ] **5.6 Run the loader once, then measure the pause and resume.**
  - **Console path:** **RDS → Databases → saa-d4-p2-reports-1 → Monitoring →** graph `ACUUtilization`.
  - **CLI/Boto3 path:**
    ```bash
    aws lambda invoke --function-name saa-d4-p2-loader --payload '{}' out.json && cat out.json
    sleep 600
    aws cloudwatch get-metric-statistics --namespace AWS/RDS --metric-name ACUUtilization \
      --dimensions Name=DBInstanceIdentifier,Value=saa-d4-p2-reports-1 \
      --start-time "$(date -u -d '20 minutes ago' +%Y-%m-%dT%H:%M:%SZ)" --end-time "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
      --period 60 --statistics Average --query 'sort_by(Datapoints,&Timestamp)[].[Timestamp,Average]' --output table
    time curl -s http://$ALB_DNS/reports/daily       # first call after the pause: record the delay
    ```
- [ ] **5.7 Write the README pieces:** the cost comparison, what a 35-day retention setting would add (backup storage price is **not in the guide**: read it from the Price List API, do not guess), and the engine decision.

#### Verify

```bash
aws rds describe-db-clusters --db-cluster-identifier saa-d4-p2-reports \
  --query 'DBClusters[0].[Status,ServerlessV2ScalingConfiguration,BackupRetentionPeriod,HttpEndpointEnabled]'
# expect: ["available", {"MinCapacity":0.0,"MaxCapacity":2.0,"SecondsUntilAutoPause":300}, 1, true]
# after idle time: ACUUtilization = 0 while the status stays "available"
curl -s -o /dev/null -w '%{http_code}\n' http://$ALB_DNS/reports/daily     # expect: 200 within the retry limit
```

#### Cost trap and teardown

Aurora bills at least the minimum capacity while active (about US$0.10 per hour at 0.5 ACU, guide). After a resume it runs for the idle timeout before pausing again. Storage (US$0.11 per GB-month, 10 GiB minimum) bills while paused. A failed or interrupted loader run can wake it. Delete the instance and then the cluster at the end of every session:
`aws rds delete-db-instance --db-instance-identifier saa-d4-p2-reports-1 --skip-final-snapshot` and then `aws rds delete-db-cluster --db-cluster-identifier saa-d4-p2-reports --skip-final-snapshot`.

---

### Milestone 6: Add the cache and measure it

**Knowledge item:** caching strategies. Also supports 4.3.3.

#### Why this matters

The same few thousand orders are read repeatedly while a delivery is live. Each read is a DynamoDB request unit. A cache node costs money for every hour it runs, so you should know the traffic at which it pays for itself, and whether it pays in dollars or only in latency.

#### How it works

```
GET /orders/{id}:   cache.get(id)  -> hit: return                   (no DynamoDB read)
                                    -> miss: ddb.get_item (eventual, 0.5 read units) -> cache.set(id, 30 s TTL)
POST /orders:       ddb.put_item -> cache.delete(id)                  (invalidate on update)
Hot-key load: Zipf-like over 3,000 orders -> target hit rate above 80 percent

Break-even (derived from guide prices):
  node = 730 h x US$0.0192 = US$14.02 per month
  one avoided eventually consistent read = 0.5 x US$0.1425 / 1,000,000 = US$0.0000000713
  break-even = 14.02 / 0.0000000713 = about 197 million avoided reads a month, about 75 requests per second averaged over the month
```

The break-even above is for DynamoDB read charges alone. At the guide's traffic (peaks near 300 rps for roughly four and a half hours a day on weekdays) the monthly read count may be below 197 million, in which case the node does **not** pay for itself in dollars. The guide calls the node "the cheap way to remove repeated reads". The plan requires you to report whichever outcome you measure: either a dollar saving, or a cost justified only by latency and headroom.

#### What changes

| File | What changes |
|---|---|
| `src/orders/cache.py` | New. Valkey client wrapper (TLS), `get`, `set(ttl=30)`, `delete`, hit and miss counters |
| `src/orders/main.py` | Cache-aside in the GET route, invalidation in POST, `/stats` for hit rate |
| `infra/` | Cache subnet group, replication group (1 node), `saa-d4-p2-data` ingress from the task group |
| `README.md` | Hit rate, read units before and after, monthly break-even |

#### Implementation checklist

- [ ] **6.1 Allow the tasks to reach the cache.**
  - **Console path:** **EC2 → Security groups → saa-d4-p2-data → Inbound rules → Edit → Add rule →** Custom TCP `6379`, Source `saa-d4-p2-task` → **Save rules**.
  - **CLI/Boto3 path:** `aws ec2 authorize-security-group-ingress --group-id $DATA_SG --protocol tcp --port 6379 --source-group $TASK_SG`
- [ ] **6.2 Create the cache subnet group and the single-node Valkey replication group.** The AWS CLI reference says `create-cache-cluster` supports Memcached and Redis OSS only, and that Valkey is created with `create-replication-group`.
  - **Console path:** **Services → Amazon ElastiCache → Subnet groups → Create subnet group** `saa-d4-p2` → both subnets. **Valkey caches → Create cache → Design your own cache → Cluster cache → Cluster mode** Disabled → **Name** `saa-d4-p2-cache` → **Node type** `cache.t4g.micro` → **Number of replicas** 0 → **Subnet group** `saa-d4-p2` → **Security groups** `saa-d4-p2-data` → **Encryption in transit** Enabled → **Tags** Project → **Create**.
  - **CLI/Boto3 path:**
    ```bash
    aws elasticache create-cache-subnet-group --cache-subnet-group-name saa-d4-p2 --cache-subnet-group-description saa-d4-p2 --subnet-ids $SUBA $SUBB
    aws elasticache describe-cache-engine-versions --engine valkey --query 'CacheEngineVersions[].EngineVersion'   # pick the newest
    aws elasticache create-replication-group --replication-group-id saa-d4-p2-cache --replication-group-description "orders hot keys" \
      --engine valkey --cache-node-type cache.t4g.micro --num-cache-clusters 1 \
      --cache-subnet-group-name saa-d4-p2 --security-group-ids $DATA_SG --transit-encryption-enabled --tags $TAGS_CLI
    aws elasticache wait replication-group-available --replication-group-id saa-d4-p2-cache
    CACHE_EP=$(aws elasticache describe-replication-groups --replication-group-id saa-d4-p2-cache \
      --query 'ReplicationGroups[0].NodeGroups[0].PrimaryEndpoint.Address' --output text)
    ```
- [ ] **6.3 Put the endpoint in the task definition** (`CACHE_ENDPOINT`, TLS on), register a new revision, and update the service. Console and CLI as in M3 step 3.7.
- [ ] **6.4 Run the hot-key load with and without the cache** (a `CACHE_ENABLED` environment variable), 5 minutes each at 150 rps, and read DynamoDB read units each time (same CloudWatch query as M2).
- [ ] **6.5 Compute the break-even** with `cost_model.py` and write the outcome (pays in dollars, or latency only).

#### Verify

```bash
curl -s http://$ALB_DNS/stats      # expect: hit_rate above 0.80 after the hot-key run
aws elasticache describe-replication-groups --replication-group-id saa-d4-p2-cache \
  --query 'ReplicationGroups[0].[Status,CacheNodeType]'
# expect: ["available", "cache.t4g.micro"]
```

#### Cost trap and teardown

US$0.0192 per hour from creation, even idle. Delete at the end of every session: `aws elasticache delete-replication-group --replication-group-id saa-d4-p2-cache` (and the subnet group afterwards).

---

### Milestone 7: Measure cost per 1,000 requests

**Quality, cost and latency milestone.** Skill: 4.2.3 (cost-effective compute service).

#### Why this matters

Finance does not want "Fargate is probably cheaper". They want a number per thousand requests and the request rate at which the answer flips. Lambda costs nothing at idle and about twice as much per busy hour as a comparable Fargate task, so a low-traffic service and a busy one need different answers.

#### How it works

```
For each rate R in {50, 150, 300} requests per second, 10 minutes each (N = R x 600 requests):
  Fargate   = task_seconds / 3600 x (vCPU x 0.03885 + GB x 0.00426)       (On-Demand rate; Spot shown as a bound)
  ALB       = hours x (0.0252 + 2 x 0.005) + LCU-hours x 0.008              (ConsumedLCUs, public IPv4 on two nodes)
  DynamoDB  = read units x 0.1425/1e6 + write units x 0.71/1e6              (table plus index after M5)
  Cache     = hours x 0.0192
  Task IPv4 = task_seconds / 3600 x 0.005
  cost per 1,000 requests = sum / N x 1000
Lambda estimate: per-request duration D (seconds) and memory M (GB), from the app's own timing logs
  = 0.20/1e6 + D x M x 0.0000166667 per request      (x86 rate, guide; Arm64 duration rate is lower but is not in the guide)
Crossover rate: the request rate at which Lambda cost per hour equals the always-on Fargate floor cost per hour
```

- Task seconds: from `describe-tasks` (`startedAt`, `stoppedAt`) clipped to each 10-minute window.
- ALB LCU-hours: sum the one-minute `ConsumedLCUs` values over the window and divide by 60.
- Spot rate: the guide gives only "up to 70 percent off". Compute with the On-Demand rate, show a bound at 30 percent of that, then reconcile with the Cost Explorer usage types a day later. Do not invent a Spot price.

#### What changes

| File | What changes |
|---|---|
| `src/orders/cost_model.py` | `cost_per_1000(window)`, `lambda_cost_per_request()`, `crossover_rps()` |
| `loadtest/measure.py` | New. Runs the three rates, collects task seconds, LCUs, units, cache time |
| `README.md` | The cost-per-1,000 table and the crossover rate |

#### Implementation checklist

No new AWS resource is created in this milestone, so there are no console or CLI resource steps beyond reading metrics.

- [ ] **7.1 Run `loadtest/measure.py` for 50, 150 and 300 rps, ten minutes each.**
  - **Console path:** **CloudWatch → Metrics → ApplicationELB → Per-LB Metrics → ConsumedLCUs** and **DynamoDB → Tables → Monitor**.
  - **CLI/Boto3 path:**
    ```bash
    uv run python loadtest/measure.py --base-url http://$ALB_DNS --rates 50 150 300 --duration 600 --out loadtest/cost-table.json
    aws cloudwatch get-metric-statistics --namespace AWS/ApplicationELB --metric-name ConsumedLCUs \
      --dimensions Name=LoadBalancer,Value="${ALB_ARN#*loadbalancer/}" \
      --start-time "$(date -u -d '40 minutes ago' +%Y-%m-%dT%H:%M:%SZ)" --end-time "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
      --period 60 --statistics Sum
    ```
- [ ] **7.2 Compute the Lambda estimate and the crossover.**
- [ ] **7.3 Reconcile the next day.** `aws ce get-cost-and-usage --region us-east-1 --time-period Start=<day>,End=<day+1> --granularity DAILY --metrics UnblendedCost --group-by Type=DIMENSION,Key=USAGE_TYPE --filter '{"Tags":{"Key":"Project","Values":["saa-d4-p2"]}}'` and compare Fargate, ALB and DynamoDB usage types with your table (each call US$0.01).

#### Verify

```bash
python -c "import json;t=json.load(open('loadtest/cost-table.json'));print([(r['rps'],round(r['cost_per_1000'],5)) for r in t['rows']], t['lambda_crossover_rps'])"
# expect: three rows (50, 150, 300) with a cost per 1,000 each, and a crossover request rate
```

#### Cost trap and teardown

The three 10-minute runs cost cents. Keep payloads small: responses count as internet egress at US$0.114 per GB beyond the free allowance.

---

### Milestone 8: Write the commitment recommendation

**Knowledge item:** purchasing options. No purchase.

#### Why this matters

Buying a one-year commitment before measuring the always-on floor locks in waste: if the floor is two small tasks, a cache node and an ALB, a commitment sized for the peak loses money every quiet hour. A Savings Plan is billed per hour whether or not you use it, and an unused hour is not rolled over.

#### How it works

```
Always-on floor (from M3, M4, M6, M7):  2 base Fargate tasks + cache node + ALB
  Compute Savings Plan  : covers Fargate (and EC2, Lambda). Does NOT cover the ALB, nor ElastiCache nodes
  Database Savings Plan : covers ElastiCache and Aurora Serverless, 1 year, No Upfront, up to 35 percent (guide)
Saving = floor hourly spend x discount x 8,760 h
Read the real Fargate rate: aws savingsplans describe-savings-plans-offering-rates (us-east-1)
Read the recommendation:    aws ce get-savings-plans-purchase-recommendation (empty on a new account)
```

- Hard commitments: a Savings Plan cannot be changed or cancelled. AWS allows a return only for a plan with an hourly commitment of US$100 or less, bought within the last seven days and in the same calendar month (UTC), with at most 10 returns a year (verified in the Savings Plans documentation). Mention this, but do not rely on it.
- The Fargate Compute Savings Plan discount percentage for Sydney is **not in the guide**. Read it with the offering-rates call. Do not guess it.

#### What changes

| File | What changes |
|---|---|
| `src/orders/commitment.py` | New. Floor hourly spend, saving at a given discount, recommendation text |
| `README.md` | The note: hourly commitment figure, implied saving, buy or not and why |

#### Implementation checklist

No AWS resource is created, only reads.

- [ ] **8.1 Read the recommendation (expected empty).**
  - **Console path:** **Billing and Cost Management → Savings Plans → Recommendations**.
  - **CLI/Boto3 path:**
    ```bash
    aws ce get-savings-plans-purchase-recommendation --region us-east-1 --savings-plans-type COMPUTE_SP \
      --term-in-years ONE_YEAR --payment-option NO_UPFRONT --lookback-period-in-days THIRTY_DAYS
    ```
- [ ] **8.2 Read the Fargate offering rate.**
  - **Console path:** **Billing and Cost Management → Savings Plans → Purchase Savings Plans** shows the discount on the form. Do not submit it.
  - **CLI/Boto3 path:**
    ```bash
    aws savingsplans describe-savings-plans-offering-rates --region us-east-1 --savings-plan-types Compute \
      --products Fargate --savings-plan-payment-options "No Upfront" --filters name=region,values=ap-southeast-2
    ```
    If a filter name is rejected, run `aws savingsplans describe-savings-plans-offering-rates --generate-cli-skeleton` and adjust.
- [ ] **8.3 Write the note,** including the Database Savings Plan option for the cache and Aurora (use the guide's "up to 35 percent" as an upper bound), and the verified return-window conditions.

#### Verify

```bash
aws savingsplans describe-savings-plans --region us-east-1 --query 'savingsPlans[].savingsPlanId'
# expect: [] (nothing purchased)
aws ce get-reservation-utilization --region us-east-1 --time-period Start=2026-12-01,End=2026-12-02 2>&1 | tail -1
# expect: no Reserved Instances (an empty or "no data" result)
```

#### Cost trap and teardown

Never press **Purchase**. The Cost Explorer calls are US$0.01 each.

---

### Milestone 9: Test failure and tear down

**Failure-test milestone.** Skills: 4.2.2, 4.3.3.

#### Why this matters

A cost design that survives only the happy path is a risk transfer: Spot saves money until the day a task disappears mid-request, an idle-paused database makes the 9 a.m. report time out, and a throttled table returns errors to customers. Each of the three savings in this project has a failure mode. Prove you handle each.

#### How it works

| Test | Trigger | What the system does | What you see |
|---|---|---|---|
| Spot stop | `aws ecs stop-task` on a Spot task at 300 rps | ALB deregisters (30 s delay), base tasks keep serving, ECS starts a replacement | 5xx rate under 1 percent, time to desired count recorded |
| Aurora pause | Idle 10 minutes, then `GET /reports/daily` | First Data API attempt may time out while resuming, a later attempt succeeds | 200 within three attempts, resume delay recorded |
| DynamoDB throttle | `update-table --on-demand-throughput` below the load, cache off | DynamoDB rejects reads over the cap | Throttle metrics rise, the SDK backs off and retries |

`stop-task` is not identical to a Spot reclaim (no Spot notice), but it sends SIGTERM and honours `stopTimeout`, which is the part of the behavior you are testing. If a real Spot task is not available in your zone the test is still valid on a base task, but then 5xx may rise: record which task type you stopped.

#### What changes

| File | What changes |
|---|---|
| `loadtest/run.py` | `--fail-at` option to print 5xx per second around the event |
| `src/orders/repository.py` | boto3 `Config(retries={"mode":"adaptive","max_attempts":5})` |
| `README.md` | Failure test results, cost per 1,000 requests, decisions, evidence |

#### Implementation checklist

- [ ] **9.1 Spot stop under load.**
  - **Console path:** **ECS → Clusters → saa-d4-p2 → Services → orders → Tasks →** select a task whose **Capacity provider** is `FARGATE_SPOT` → **Stop**.
  - **CLI/Boto3 path:**
    ```bash
    uv run python loadtest/run.py --base-url http://$ALB_DNS --rate 300 --duration 300 --mix get=90,post=10 --out loadtest/results-spot.json &
    sleep 90
    TASK=$(aws ecs list-tasks --cluster saa-d4-p2 --service-name orders --query 'taskArns[]' --output text | tr '\t' '\n' | \
      xargs -I{} aws ecs describe-tasks --cluster saa-d4-p2 --tasks {} --query 'tasks[?capacityProviderName==`FARGATE_SPOT`].taskArn' --output text | head -1)
    aws ecs stop-task --cluster saa-d4-p2 --task "$TASK" --reason spot-test
    wait
    aws ecs describe-services --cluster saa-d4-p2 --services orders --query 'services[0].events[:5].message'
    ```
- [ ] **9.2 Pause Aurora and call the report.** Wait at least 10 minutes with no queries, confirm `ACUUtilization` is 0 (M5 command), then `time curl -s -o /dev/null -w '%{http_code}\n' http://$ALB_DNS/reports/daily`.
- [ ] **9.3 DynamoDB throttle.**
  - **Console path:** **DynamoDB → Tables → saa-d4-p2-orders → Additional settings → Read/write capacity → Edit → Maximum table throughput →** read `20` → **Save changes**.
  - **CLI/Boto3 path:**
    ```bash
    aws dynamodb update-table --table-name saa-d4-p2-orders --on-demand-throughput MaxReadRequestUnits=20,MaxWriteRequestUnits=20
    # redeploy with CACHE_ENABLED=false, then load 150 rps for 3 minutes
    aws cloudwatch get-metric-statistics --namespace AWS/DynamoDB --metric-name ReadThrottleEvents \
      --dimensions Name=TableName,Value=saa-d4-p2-orders --start-time "$(date -u -d '10 minutes ago' +%Y-%m-%dT%H:%M:%SZ)" \
      --end-time "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --period 60 --statistics Sum
    aws dynamodb update-table --table-name saa-d4-p2-orders --on-demand-throughput MaxReadRequestUnits=200,MaxWriteRequestUnits=200
    ```
- [ ] **9.4 Tear down everything** in this order. Each line has a console equivalent (Services → the service → Delete) noted after it.
  ```bash
  # ECS: scale to zero, delete services, deregister scalable targets, delete cluster          (ECS → Clusters → Delete)
  for S in orders orders-stage; do aws application-autoscaling deregister-scalable-target --service-namespace ecs --scalable-dimension ecs:service:DesiredCount --resource-id service/saa-d4-p2/$S; done
  for S in orders orders-stage; do aws ecs update-service --cluster saa-d4-p2 --service $S --desired-count 0; aws ecs delete-service --cluster saa-d4-p2 --service $S --force; done
  aws ecs delete-cluster --cluster saa-d4-p2
  # ALB: rules, listener, load balancer, target groups                                        (EC2 → Load Balancers → Delete)
  aws elbv2 delete-load-balancer --load-balancer-arn $ALB_ARN
  aws elbv2 delete-target-group --target-group-arn $TG_ARN; aws elbv2 delete-target-group --target-group-arn $STG_TG
  # Data: Aurora, cache, tables, loader, schedule                                             (RDS, ElastiCache, DynamoDB, Lambda, Scheduler consoles → Delete)
  aws rds delete-db-instance --db-instance-identifier saa-d4-p2-reports-1 --skip-final-snapshot
  aws rds wait db-instance-deleted --db-instance-identifier saa-d4-p2-reports-1
  aws rds delete-db-cluster --db-cluster-identifier saa-d4-p2-reports --skip-final-snapshot
  aws elasticache delete-replication-group --replication-group-id saa-d4-p2-cache
  aws dynamodb delete-table --table-name saa-d4-p2-orders; aws dynamodb delete-table --table-name saa-d4-p2-orders-stage
  aws scheduler delete-schedule --name saa-d4-p2-nightly; aws lambda delete-function --function-name saa-d4-p2-loader
  # Network and the rest: wait for ALB and cache ENIs to disappear, then                      (VPC console → Delete VPC removes dependencies)
  aws rds delete-db-subnet-group --db-subnet-group-name saa-d4-p2
  aws elasticache delete-cache-subnet-group --cache-subnet-group-name saa-d4-p2
  for SG in $TASK_SG $DATA_SG $ALB_SG; do aws ec2 delete-security-group --group-id $SG; done
  aws ec2 detach-internet-gateway --internet-gateway-id $IGW --vpc-id $VPC; aws ec2 delete-internet-gateway --internet-gateway-id $IGW
  for S in $SUBA $SUBB; do aws ec2 delete-subnet --subnet-id $S; done
  aws ec2 delete-route-table --route-table-id $RT; aws ec2 delete-vpc --vpc-id $VPC
  aws ecr delete-repository --repository-name saa-d4-p2/orders --force
  aws logs delete-log-group --log-group-name /ecs/saa-d4-p2/orders
  # IAM roles saa-d4-p2-exec, -task, -loader-role, -scheduler-role: delete inline and attached policies, then the role (IAM → Roles → Delete)
  ```
  With CDK: `cd infra && cdk destroy --all`. A security group in use by an ENI that still exists will refuse deletion: wait a few minutes after the ALB and cache are gone and retry.
- [ ] **9.5 Confirm and finish the README** with the cost-per-1,000 table, the decisions and the evidence.

#### Verify

```bash
aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=saa-d4-p2 --region ap-southeast-2
# expect: {"ResourceTagMappingList": []}
aws elbv2 describe-load-balancers --query 'LoadBalancers[?contains(LoadBalancerName,`saa-d4-p2`)].LoadBalancerName'   # expect: []
aws rds describe-db-clusters --query 'DBClusters[?contains(DBClusterIdentifier,`saa-d4-p2`)].DBClusterIdentifier'      # expect: []
python -c "import json;d=json.load(open('loadtest/results-spot.json'));print(d['error_rate_5xx'])"                     # expect: under 0.01
```

#### Cost trap and teardown

Anything left running bills hourly. The Project 1 budget `saa-d4-monthly` is your tripwire: keep it.

---

## 6. Definition of done (checkable commands, from the workshop)

| # | Check | Command and expected result |
|---|---|---|
| 1 | Multi-arch image, Arm64 task | `docker buildx imagetools inspect $ECR/saa-d4-p2/orders:v1` lists `linux/arm64` and `linux/amd64`. `aws ecs describe-task-definition --task-definition saa-d4-p2-orders` shows `runtimePlatform.cpuArchitecture` `ARM64` |
| 2 | DynamoDB mode and evidence | `aws dynamodb describe-table --table-name saa-d4-p2-orders` shows the chosen billing mode. README has the three-rate table of consumed units and on-demand against provisioned cost, with the break-even utilization |
| 3 | Latency and size | At 300 rps for 10 minutes, the load script prints p99 under 250 ms and CloudWatch shows peak CPU near 60 percent. The chosen task size is in the README |
| 4 | Scaling | `aws ecs describe-services` shows FARGATE base 2 plus FARGATE_SPOT. `aws application-autoscaling describe-scaling-policies` shows a target tracking policy. `describe-scheduled-actions` shows the evening and morning actions in `Australia/Sydney` |
| 5 | Aurora pause | With no queries for the idle time, `ACUUtilization` reads 0 while `aws rds describe-db-clusters` still reports `available`. The report call after the pause succeeds within the retry limit |
| 6 | Cache | The hot-key test shows a hit rate above 80 percent. README has DynamoDB read units before and after, and the monthly break-even for the node |
| 7 | Cost per 1,000 | README table has one row per load level with each cost component, and states the request rate at which Lambda stops being cheaper than Fargate |
| 8 | Failure | While a Spot task is stopped under load, 5xx stays under 1 percent, and the time to return to the desired count is recorded |
| 9 | Commitment note | States an hourly commitment figure, the saving it implies, and why you did or did not recommend buying. `aws savingsplans describe-savings-plans` lists none |
| 10 | Teardown | `aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=saa-d4-p2` returns nothing |

---

## 7. Cost and teardown

### Expected spend (guide): about US$1 to US$2 per working session of four to five hours

| Item (hourly, guide) | Amount |
|---|---|
| ALB plus two public IPv4 addresses | about US$0.04 an hour |
| Two Arm64 Fargate tasks at 0.25 vCPU and 0.5 GB | about US$0.024 an hour together (task public IPv4 addresses add US$0.005 an hour each) |
| Valkey `cache.t4g.micro` | US$0.0192 an hour |
| Aurora Serverless v2 | about US$0.10 an hour while active at 0.5 ACU, plus storage US$0.11 per GB-month while paused |
| DynamoDB at these volumes | cents |
| Cost Explorer calls | US$0.01 each |

### Cost traps

| Trap | Why it bills | Guard |
|---|---|---|
| Hourly charges start at stack creation | ALB, tasks, cache, Aurora, IPv4 | Destroy every session |
| NAT gateway | Per hour plus per GB | Do not add one. Public subnets here, Project 3 prices it |
| Aurora after resume | Bills at least the minimum while active | Idle it, delete it at the end |
| RDS Proxy | Keeps connections open, blocks the pause | Do not attach |
| Load from your laptop | Responses count as internet egress, US$0.114 per GB | Keep payloads small |
| Fargate Spot unavailable | Service stays at base | Expected, record it |
| Public IPv4 on tasks | US$0.005 per hour each | Scale to zero stage overnight |
| Orphan ENIs after deleting ALB or cache | Block security group and VPC deletion | Wait, then retry |
| Compute Optimizer needs 24 h | An empty result is not an error | See D8 |

### Full teardown

Step 9.4 (console and CLI). Final check: the `get-resources` command above.

### After every session

- [ ] `aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=saa-d4-p2` is empty.
- [ ] `aws elbv2 describe-load-balancers` shows no `saa-d4-p2` ALB.
- [ ] `aws ecs list-clusters` shows no `saa-d4-p2` cluster.
- [ ] `aws rds describe-db-clusters` shows no `saa-d4-p2` cluster.
- [ ] `aws elasticache describe-replication-groups` shows no `saa-d4-p2-cache`.
- [ ] The Project 1 budget `saa-d4-monthly` still exists.

---

## 8. Exam tie-in

### When to choose each service over its nearest alternative

| Service used | Choose it over | When |
|---|---|---|
| ALB with path rules | NLB, GWLB, one ALB per service | HTTP routing to several services behind one hourly floor. NLB for TCP or UDP, static IPs, PrivateLink. GWLB for inline appliances |
| ECS on Fargate | Lambda, EC2 | Steady service busy more than about half of every hour, no servers to patch. Lambda for low or spiky traffic, EC2 for dense Spot or Savings Plan packing |
| Arm64 (Graviton) | x86 | Software runs on Arm. 20 percent cheaper per vCPU-hour and GB-hour on Fargate |
| Fargate Spot with an On-Demand base | All On-Demand, or all Spot | Stateless elastic tier that can tolerate a two-minute notice, with a floor that must never drop |
| Target tracking | Step or scheduled scaling | A metric follows demand. Scheduled for clock-predictable patterns such as non-production off hours |
| Scheduled actions | Always-on staging | Non-production used 50 of 168 hours |
| DynamoDB on-demand with maximum throughput | Provisioned with auto scaling | Spiky or idle tables, or below about 29 percent steady utilization. Provisioned above that |
| Aurora Serverless v2 at min 0 ACUs | RDS Multi-AZ, provisioned Aurora | Rarely used relational workload. Provisioned for steady 24/7 |
| RDS Data API | RDS Proxy | You want the database to pause. Proxy for connection pooling when it never needs to pause |
| ElastiCache for Valkey | DAX, read replicas | Repeated reads of hot keys from several sources. DAX when only DynamoDB and no cache code. Replicas cost a whole instance each |
| Compute Savings Plan | EC2 Instance Savings Plan, Reserved Instances | Fargate, Lambda or flexible instance families. Instance Savings Plan or Standard RI for one family in one Region at the deepest discount |
| Database Savings Plan | Reserved DB instances | Flexibility across engines, sizes and Regions, 1 year no upfront |

### Exam-style scenarios this project makes concrete

1. **Web app with spiky traffic and a database used occasionally, which combination minimizes cost?** Fargate (or Lambda if very low traffic) plus DynamoDB on-demand plus Aurora Serverless v2 at 0 ACUs. M3, M5 and M7 gave the numbers.
2. **A development environment is used from 09:00 to 18:00 on weekdays. How do you cut cost?** Scheduled scaling to zero (M4), single AZ, and a paused Serverless v2 database.
3. **Repeated identical reads overload the database. Add three read replicas, or something else?** A cache first (M6). The break-even arithmetic also shows when a cache does not pay in dollars.
4. **Steady traffic floor, spiky peaks, Spot-tolerant web tier.** Commit the floor, run the base On-Demand, put the elastic part on Spot, and never commit to the peak (M4, M8).
5. **A Fargate service has low utilization.** Right-size with measured utilization and Compute Optimizer before buying a commitment (M3, M8).

---

## 9. Risks and unverified items

| # | Item | Status |
|---|---|---|
| R1 | Compute Optimizer for ECS on Fargate needs at least 24 hours of metrics in the past 14 days, no CPU or memory target tracking policy, and `SteadyState` status | Verified in the Compute Optimizer documentation. Sessions are shorter, hence D8 |
| R2 | Savings Plans return window: hourly commitment of US$100 or less, bought within the last 7 days and in the same calendar month (UTC), up to 10 returns a year | Verified in the Savings Plans documentation. Still never buy in this project |
| R3 | Fargate Compute Savings Plan discount for Sydney, Fargate Spot price, and Aurora backup storage price are not in the guide | Read from the Savings Plans offering-rates API, Cost Explorer usage types and the Price List API. Never guess |
| R4 | `ALBRequestCountPerTarget` unit (per minute) | Check against the CloudWatch metric before using the target formula |
| R5 | Aurora resume time is not given in the guide | Measured in M5 and M9. The ALB idle timeout is 60 seconds by default, so keep per-attempt Data API timeouts short enough to retry inside it, or raise the ALB idle timeout for the lab |
| R6 | A cache at this traffic may not pay for itself in DynamoDB read charges (break-even about 197 million avoided reads a month) | The plan requires an honest result either way |
| R7 | Guide's expected-spend line uses 0.25 vCPU and 0.5 GB tasks, while M3 starts at 0.5 vCPU and 1 GB | Not a conflict: the smaller size is the likely right-sized result. Record the real one |
| R8 | The `order_day-index` GSI roughly doubles write cost and changes M7 numbers | Added in M5 after the M2 measurements, and recorded |
| R9 | `stop-task` is not the same as a Spot reclaim | Stated in M9. Real Spot reclaims cannot be triggered on demand |
| R10 | p99 measured from a laptop includes your WAN round trip to Sydney | D5. Use an in-VPC load task if p99 under 250 ms is not achievable for network reasons |
| R11 | Plain HTTP on the ALB | Learning shortcut. Production uses HTTPS with ACM |
| R12 | Free or Paid account plan may restrict services | Check `aws freetier get-account-plan-state` first |
| R13 | Valkey engine version available in the Region | Pick the newest from `describe-cache-engine-versions` |
