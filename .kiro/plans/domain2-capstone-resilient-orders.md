# Domain 2, Capstone (optional): A resilient order platform across three zones and two Regions

**Status:** Draft, awaiting user approval. No code, folders, or AWS resources exist yet.

## The goal in plain English

**What you are building:** Imagine a small online shop that takes customer orders. The website runs across three data centres (zones) in Sydney. Behind it, orders pass through waiting lines (queues) and a step-by-step workflow for payment and stock. A warm standby in Melbourne keeps a copy of the orders and documents and can take over. It combines your three earlier projects into one product.

**Why it is worth building:** Real outages come in different sizes. One server dies, a whole zone goes dark, a whole Region fails, or bad data gets copied everywhere. Parts that each survive on their own can still fail when joined, for example orders that were accepted in Sydney but not yet processed when it went down.

**What you will have at the end:**
- A server removed on purpose, with a replacement appearing and no order lost.
- A zone cut off, with the shop still taking orders.
- Sydney switched off, with Melbourne taking over and finishing the unfinished orders.
- A corrupted-data drill, restored from a locked backup.

**What you will learn for the exam:** Questions that describe a failure of any size and ask for the cheapest design that still meets the stated recovery time and data-loss limits.

| Item | Value |
|---|---|
| Source of truth | `docs/domain/saa-c03-domain2-study-guide.html`, closing chapter `project-map`, section "Optional capstone: a resilient order platform" |
| Exam domain | Domain 2: Design Resilient Architectures |
| Exam tasks | Tasks 2.1 and 2.2 together |
| Exam skills | All Domain 2 skills in one system: 2.1.1 to 2.1.7 (event-driven order processing, scaling, containers, serverless, purpose-built services) and 2.2.1 to 2.2.6 (automation, zones and Regions, indicators, single points of failure, backups, DR strategy) |
| Project folder | `resilient-orders-capstone/` (new, independent: own `pyproject.toml`, `uv.lock`, `.python-version`, `.venv`, `src/`, `infra/`, `tools/`, `runbook/`, `docs/`, `README.md`) |
| Regions | **Primary `ap-southeast-2` (Sydney). Warm standby `ap-southeast-4` (Melbourne, opt-in, enable with Lab 2.0 first). `us-east-1`** for the Route 53 health check alarm, and for the CloudFront certificate when you use a custom domain. Every command states its Region. |
| Tag and name prefix | Every resource: tag `Project=saa-d2-cap`, name prefix `saa-d2-cap-` |
| Prerequisites | Strongly recommended: finish Projects 1, 2, and 3 first (or at least read their plans and run their game days once). The guide estimates 10 to 20 hours for the capstone and that estimate is not measured. |
| Modules to COPY (never import) | From **Project 1**: ingest logic, notifier, analytics writer, inventory worker and Dockerfile, charge-payment mock, workflow starter, state machine, backlog metric, load script. From **Project 2**: VPC and per-zone NAT module, app skeleton, AMI bake script, launch template, ALB, ASG and scaling policy, cache and CloudFront, alarms and canary, steady-load and drill scripts. From **Project 3**: global table, backup vault and lock, Route 53 health check and failover records, probe, writer, watcher, report scripts, quota comparison script, runbook templates. |
| Optional gap labs | M.1 (Comprehend and Polly) is independent of this build. M.2 (drift detection) runs on the deployed CDK or CloudFormation stacks before teardown, see Milestone 8. |

Session setup (WSL2, run from `resilient-orders-capstone/`):

```bash
source .venv/bin/activate
export SYD=ap-southeast-2 MEL=ap-southeast-4
export AWS_REGION=$SYD AWS_DEFAULT_REGION=$SYD
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)   # never write this value into a file
export P=saa-d2-cap
export DOMAIN=shop.example.com            # REPLACE with a (sub)domain you control (decision D4)
touch infra/state.env && source infra/state.env
```

**How to read the checklists.** Steps marked **REUSE** point to the exact step in an earlier plan that already has the full Console path and CLI/Boto3 path. Only the values that change for the capstone are repeated here. Steps marked **NEW** show both paths in full, because no earlier plan covers them.

---

## 1. Goal and scope

### Technical inventory (reference, skip on first read)
The list below is the reference inventory. The milestones explain each piece.

The Project 2 web and API tier accepts customers' requests. The Project 1 pipeline processes orders behind queues and a workflow. The Project 3 warm standby in Melbourne keeps the order table and documents replicated and can take over.

| Failure level | Mechanism | Game day |
|---|---|---|
| Lose an instance | ASG health check type ELB replaces it | GD-1 |
| Lose a zone | ALB removes the zone, capacity rule keeps load, Aurora promotes the reader, zonal shift | GD-2 |
| Lose the Region | Route 53 failover to Melbourne, replicated data, reconciler restarts unfinished orders | GD-3 |
| Corrupt the data | PITR and a locked, copied backup, because replication copies mistakes | GD-4 |
| Not enough capacity in the standby | Quota comparison and raises, capacity at failover | GD-5 |

### What the guide leaves open, and how this plan closes each question
The guide says combining the pieces raises design questions no single workshop asks. Each one becomes a decision record in Milestone 0 and a verified behavior later.

| Question (from the guide) | Plan's answer | Verified in |
|---|---|---|
| Queues are Regional. Messages in flight in Sydney are not in Melbourne. | The `orders` global table is the system of record. A **reconciler** in Melbourne republishes orders stuck in `RECEIVED` or `PLACED`. Orders that were acknowledged but not yet processed are recovered from the table, so they do not count against the order RPO. Their processing delay does count against the RTO of fulfilment. | M5, GD-3 |
| Step Functions executions do not fail over. | Every step is idempotent and the order row records its state. The reconciler restarts unfinished orders from the recorded state in Melbourne. | M5, GD-3 |
| Container images live in ECR. | ECR cross-Region replication to Melbourne, and the worker task definition takes the image URI as a per-Region parameter. | M4 |
| Aurora data (customers and catalog) needs which RPO? An Aurora Global Database secondary costs far more than a global table replica. | Decision D2. Default is an Aurora Global Database secondary with Serverless v2 (matches the guide's diagram). Alternatives are costed. | M3, GD-3 |
| Which alarms must exist in both Regions? Route 53 health check metrics live in `us-east-1`. | Same alarm set in both Regions by the same IaC. The health check alarm is in `us-east-1`. | M6 |
| Double processing across Regions if Sydney is only partly down. | A fencing flag `active_region` in Parameter Store. Workers and the reconciler in a Region run only when it equals that Region. | M5, GD-3 |

### Out of scope
Active-active traffic, ARC routing controls or Region switch (stretch), Global Accelerator, WAF and Cognito (Domain 1), Savings Plans and Spot (Domains 3 and 4), AWS App Runner (closed to new customers), real payment or email providers, a CI/CD pipeline.

### Assumptions
- You have a domain or delegated subdomain (decision D4), or accept the CloudFront-only variant described in Project 3 and its limits.
- Melbourne is enabled, quotas are compared early (Project 3 Milestone 3 steps), and an AWS Budgets alert exists.
- Run builds in sessions and tear Melbourne's compute down between sessions if you do not need the drills (decision D9), because this project is more expensive per hour than Project 2.

---

## 2. Open decisions for the user

| # | Decision | Options (one-line trade-off) | Default |
|---|---|---|---|
| D1 | Web and API tier compute | **EC2 ASG with a golden AMI** (Project 2 modules, exercises instance refresh). **ECS on Fargate behind the ALB** (no AMI, built-in rollback, one fewer thing to copy to Melbourne, costs more per vCPU-hour). **Lambda behind the ALB** (needs RDS Proxy for Aurora). **ECS on EC2, EKS**: only with a reason. **App Runner**: not an option (closed to new customers). | **EC2 ASG + golden AMI** |
| D2 | Customers and catalog data in Melbourne | **Aurora Global Database secondary, Serverless v2** (RPO seconds, RTO about a minute or a few with promotion, secondary must always run at least one instance, so it costs the most). **AWS Backup cross-Region copy of the cluster, restore at failover** (cheapest, RPO is the backup interval, RTO is the restore time, so the catalog is unavailable for longer than the 15 minute target unless cached or read-only fallback is built). **Move catalog to a DynamoDB global table** (cheap and multi-active, changes the Project 2 data model). Aurora Global Database requires memory-optimized classes or Serverless v2, so Project 2's `db.t4g.medium` does not carry over. | **Aurora Global Database, Serverless v2** |
| D3 | IaC (in `infra/`) | **CDK Python** (same stack classes instantiated per Region). **CloudFormation StackSets**, **Terraform**, **SAM** (weak for VPC and databases), **Console and CLI scripts** (least repeatable). | **CDK Python**. Checklists show Console and CLI paths for each new resource. |
| D4 | Traffic switching and domain | **Route 53 failover records on a delegated subdomain** with CloudFront as the primary target. **CloudFront origin group only** (no domain, GET, HEAD, OPTIONS only, so `POST /orders` does not fail over). | **Route 53 on a delegated subdomain** |
| D5 | Melbourne egress for the web tier | **One NAT gateway in Melbourne** (cheaper standby, a single point of failure in a standby that should be statically stable). **Three NAT gateways** (same shape as Sydney, about $0.177 per hour at Sydney prices before data). **Interface endpoints for the AWS APIs the app needs** (about $0.013 per endpoint per AZ per hour in Sydney). | **One NAT** in the standby, written up as an accepted single point of failure |
| D6 | Melbourne standby capacity | **ASG at minimum 1 and workers at 1** (the guide's diagram), scales out at failover and depends on EC2 and Fargate quotas and capacity at the worst moment. **ASG at one per zone** (statically stable, higher idle cost). **Capacity reservations** (guarantee capacity, pay while idle). | **ASG min 1, workers 1**, quota raised in advance |
| D7 | Route 53 health check target and depth | **Shallow `/health` on the Sydney ALB** (does not flap during a 30 second Aurora failover, only trips on a Regional loss). **`/health/deep`** (also catches a dead database, but a DB blip can cause a false failover). **Calculated check**: shallow AND a CloudWatch alarm for the database. | **Shallow**, failure threshold 3, interval 10 s |
| D8 | Cost cap for the standby | The capstone does not state one. Project 3's cap is 25% of the primary. Pick a cap or ask for the number to be reported without a cap. | **Report without a cap, compare with 25%** |
| D9 | Standby kept running or deployed only for drills | **Warm all the time** (what the guide's diagram shows, costs hourly). **Deployed from IaC only for game days** (that is a pilot light, and the measured RTO then includes deploy time). | **Warm during the build and drills, then destroy** |
| D10 | Unit tests | Do you want pytest tests for the reconciler, fencing logic, and the order state machine? I will not add tests unless you say yes. | **Ask: not assumed** |

---

## 3. Architecture

```mermaid
flowchart LR
  subgraph SYD["Sydney (primary)"]
    CF["CloudFront"] --> ALB["ALB, 3 zones"]
    ALB --> WEB["ASG: web and API tier"]
    WEB --> Q["SNS and SQS fan-out"]
    Q --> WK["Fargate and Lambda workers"]
    Q --> SF["Step Functions fulfilment"]
    WEB --> AU["Aurora: customers and catalog"]
    WK --> OT["DynamoDB: orders (global table)"]
    SF --> OT
    WEB --> EC["ElastiCache"]
  end
  subgraph MEL["Melbourne (warm standby)"]
    ALB2["ALB and ASG at minimum"] --> Q2["SNS and SQS (empty)"]
    Q2 --> WK2["Workers (scaled to 1)"]
    OT2["DynamoDB: orders replica"]
    AU2["Aurora global secondary"]
    BV["Locked backup vault"]
    RC["Reconciler (fenced, off until failover)"]
  end
  R53["Route 53 failover plus health check"] --> CF
  R53 -.-> ALB2
  OT -. "global table replication" .- OT2
  AU -. "Aurora Global Database" .-> AU2
  OT -. "AWS Backup copy" .-> BV
  RC -.-> OT2
  RC -.-> Q2
```

### Data path in plain English
1. A customer reaches `shop.<DOMAIN>`. Route 53 answers with CloudFront (primary). CloudFront caches `GET /products/*` for 30 seconds and forwards everything else to the Sydney ALB.
2. The web and API tier (ASG over three zones) reads customers and the catalog from Aurora and ElastiCache. For `POST /orders` it does the Project 1 ingest: a conditional put into the `orders` global table keyed by `Idempotency-Key`, a publish to the SNS topic, and `202`.
3. SNS fans out to four queues. The inventory worker (Fargate), notifier and analytics (Lambda), and the workflow starter process them exactly as in Project 1. Step Functions charges the card, retries, and marks the order `FULFILLED` or `FAILED`, writing the state back to `orders`.
4. `orders` replicates to Melbourne, usually within about a second. Aurora replicates by storage, and a locked AWS Backup copy lands in a Melbourne vault.
5. If Sydney is lost, the Route 53 health check on the Sydney ALB fails, the answer changes to the Melbourne ALB, and traffic lands on a warm stack with its own queues (empty) and workers scaled to one. The fencing flag turns the Melbourne workers and the reconciler on. The reconciler finds orders that were acknowledged but not finished and restarts them from the recorded state.
6. Failback is human-gated: confirm data is caught up in both directions, flip the flag back, restore Sydney, and let Route 53 return traffic.

### Decisions the exam asks you to defend
| Decision | Chosen | Alternative that wins when |
|---|---|---|
| Orders in DynamoDB global table, catalog in Aurora | Different RPO per data class, cheap multi-active for the hot write path | Everything in Aurora Global Database when the data is relational and RPO of seconds is required for all of it |
| Reconciler instead of replicating queues | Queues do not replicate, the table is the source of truth | Active-active ingestion in both Regions when no order may wait on a restart |
| Fencing flag | Prevents double processing if Sydney is partly alive | ARC routing controls or Region switch for a guarded, human-controlled switch |
| Route 53 failover to the Melbourne ALB | Cheap, standard | Global Accelerator for ALB endpoints with fixed IPs and no DNS caching |
| Warm standby | Minutes of RTO | Pilot light when cost matters more than minutes, active-active when it does not |

---

## 4. Milestones

Derived from the guide's text, which gives no numbered build path for the capstone. The guide's suggested approach is to stand up Sydney from Projects 1 and 2, add the Melbourne parts one at a time, and run a game day after each addition so every step has a measured result. See Risks R1.

### Milestone 0: Decision records and objectives

#### Why this matters
When three projects are combined, each earlier decision interacts with the others, and an unwritten assumption becomes an outage. A company once failed over a database and discovered that its order queue and its catalog had different recovery objectives, but only the database had a plan. Write the numbers per data class before you build.

#### How it works
Create `docs/decisions/` with one decision record per question in section 1 (requirement with its RTO, RPO, or availability number, options considered, the choice, the rejected options and why, and later the measured evidence). Set per data class:

| Data class | Store | RPO | RTO (service back) | Notes |
|---|---|---|---|---|
| Orders and payments | DynamoDB `orders` global table | 1 minute | 15 minutes | Source of truth, drives the reconciler |
| Customers and catalog | Aurora | Decision D2 (seconds with Global Database) | 15 minutes | Cached at the edge for reads |
| In-flight messages | SQS (Regional) | Not replicated | Recovered from `orders` by the reconciler | Delay is counted against fulfilment time |
| Documents (invoices, PDFs) | S3 with CRR | 15 minutes | 15 minutes | Same as Project 3 |

#### What changes
| File | What changes |
|---|---|
| `docs/decisions/*.md` | One record per section 1 question and per Open decision |
| `runbook/objectives.md` | Numbers per data class and the dependency inventory (copy Project 3's table and add the rows below) |
| `README.md`, `.gitignore`, `pyproject.toml` | `uv init`, git init |

Extra dependency rows beyond Project 3's inventory: ECR images (replicated), AMI (copied to Melbourne), Aurora engine version supported in both Regions, Fargate and EC2 vCPU quotas in Melbourne, ALB certificate in Melbourne, CloudFront certificate in `us-east-1`, SSM parameters per Region, the fencing flag, SNS topics and queues per Region, Step Functions state machine per Region, the Route 53 health check and its `us-east-1` alarm.

#### Implementation checklist
1. Write the decision records and the objectives file. No AWS resource is created, so there is no Console or CLI path.
2. **Verify:** `grep -ci "to be decided" runbook/objectives.md` prints `0` once every row has a plan (finish this before Milestone 7).

**Cost trap:** none. **Teardown:** none.

---

### Milestone 1: Sydney foundation, the three-zone web tier (Project 2 modules)

#### Why this matters
The platform stands on the zone-level design. If a lone NAT gateway or a deep ALB health check is copied in, the Region-level work later hides a zone-level weakness. Rebuild the foundation, then re-run the zone drills, so every later number rests on a tested base.

#### How it works
Follow Project 2's design: per-zone subnets and NAT gateways, ALB with a shallow `/health`, ASG with health check type ELB across three app subnets, golden AMI with config from Parameter Store, Aurora with a reader, ElastiCache Serverless, CloudFront with a 30 second product cache. The capstone differences: the Aurora cluster is **Serverless v2** (Global Database does not support burstable classes, decision D2), the application also serves `POST /orders` (Milestone 2), and everything carries `Project=saa-d2-cap`.

#### What changes
| File | What changes |
|---|---|
| `infra/network.py`, `web_tier.py`, `data.py`, `edge.py`, `observability.py` | Copied from `resilient-web/infra/` and renamed. Aurora becomes `db.serverless` with `MinCapacity=0.5` and `MaxCapacity=4` |
| `src/app/` | Copied FastAPI app (health, products, orders stub) |
| `tools/` | Copied `bake_ami.py`, `steady_load.py`, `reconcile_orders.py` |

#### Implementation checklist
1. **REUSE** Project 2 Milestone 1 steps 1 to 7 (quota request, VPC, per-zone NAT, route tables). Skip the "built wrong first" part if you already learned it, but keep the per-zone design.
2. **REUSE** Project 2 Milestone 3 for Aurora, with these changes: cluster `saa-d2-cap-aurora`, engine version chosen so it is supported by Aurora Global Database in both Regions (check in Milestone 3), and Serverless v2 capacity.
   - **Console path:** **RDS → Create database → Aurora (PostgreSQL Compatible) → Instance configuration → Serverless v2 →** **Minimum capacity** 0.5 ACU, **Maximum capacity** 4 ACU → writer in zone a plus **Create an Aurora Replica in a different AZ**.
   - **CLI/Boto3 path:** add `--serverless-v2-scaling-configuration MinCapacity=0.5,MaxCapacity=4` to `create-db-cluster` and use `--db-instance-class db.serverless` on both `create-db-instance` calls from Project 2 Milestone 3 step 2.
3. **REUSE** Project 2 Milestones 4 to 7 (golden AMI, launch template, ALB, ASG, cache, CloudFront, alarms, canary). Change: the DB secret is a normal secret created with `aws secretsmanager create-secret` (not RDS-managed) so it can be replicated to Melbourne in Milestone 3 (RDS-managed master secrets may not replicate, see Risks R4).
4. **Verify (Project 2's quick checks):** three healthy targets, `curl http://$ALB_DNS/health` returns 200, product reads work with the cache on and off, canary passes.
5. **GD-1 and GD-2 re-run (short).** With `tools/steady_load.py` at 20 rps: terminate one instance (Project 2 Milestone 8 drill a), isolate zone a with a NACL (drill b), and run `aws rds failover-db-cluster` (drill c). Record failed requests and recovery time in `docs/game-days.md` as the baseline for later comparison.

**Cost trap:** three NAT gateways, ALB, six instances, Aurora, and ElastiCache all bill hourly, see section 6. **Teardown:** section 6.

---

### Milestone 2: The order pipeline behind the web tier (Project 1 modules)

#### Why this matters
The web tier must not wait for payment or email. This is Project 1's lesson in the new setting: the web instances write the order durably, publish one event, and answer. The risk specific to the capstone is that the ingest logic now runs on EC2 instead of Lambda, and its role needs exactly the permissions it uses, no more.

#### How it works
```
POST /orders (ASG instance)
   conditional PutItem(orders, order_id = Idempotency-Key, status=RECEIVED)   (same as Project 1)
   publish OrderPlaced to SNS saa-d2-cap-order-placed -> status=PLACED -> 202
SNS -> inventory-q (Fargate worker) | notify-q (Lambda) | analytics-q (Lambda) | fulfil-q (starter -> Step Functions)
Step Functions updates orders.status: PAID -> FULFILLED or FAILED
orders table gets a GSI "status-created" (status, created_at) used by the reconciler later
```
Order states recorded on the row: `RECEIVED`, `PLACED`, `PAID`, `FULFILLED`, `FAILED`. Because every consumer is idempotent (conditional writes) and Step Functions execution names equal the order ID, repeating any step is safe.

#### What changes
| File | What changes |
|---|---|
| `src/app/orders.py` | Project 1's ingest logic as a FastAPI route (Pydantic validation, conditional put, publish) |
| `src/notifier/`, `analytics/`, `inventory_worker/`, `charge_payment/`, `workflow_starter/`, `backlog_metric/` | Copied from `order-pipeline/src/` |
| `infra/pipeline.py` | SNS, queues and DLQs, Lambda consumers, ECR repo, Fargate service, Application Auto Scaling, state machine, alarms |
| IAM | Web instance role gains `dynamodb:PutItem`, `GetItem`, `UpdateItem` on `orders` and `sns:Publish` on the topic |

#### Implementation checklist
1. **REUSE** Project 1 Milestones 1, 3, 4, 5, 6, 7 (tables, fan-out, consumers, worker, scaling, workflow) with the prefix `saa-d2-cap-`. Skip Milestone 2 (API Gateway), the web tier replaces it.
2. **NEW: give the web instances the order permissions** (least privilege) and create the GSI.
   - **Console path:** **IAM → Roles → saa-d2-cap-web-role → Add permissions → Create inline policy →** `dynamodb:PutItem`, `GetItem`, `UpdateItem` on the `orders` table ARN and `sns:Publish` on the topic ARN → name `orders-publish`. **DynamoDB → Tables → saa-d2-cap-orders → Indexes → Create index → Partition key** `status` (String), **Sort key** `created_at` (String), **Index name** `status-created`, **Projection** All → **Create index**.
   - **CLI/Boto3 path:**
     ```bash
     aws iam put-role-policy --role-name $P-web-role --policy-name orders-publish --policy-document \
       "{\"Version\":\"2012-10-17\",\"Statement\":[
         {\"Effect\":\"Allow\",\"Action\":[\"dynamodb:PutItem\",\"dynamodb:GetItem\",\"dynamodb:UpdateItem\"],\"Resource\":\"arn:aws:dynamodb:$SYD:$ACCOUNT_ID:table/$P-orders\"},
         {\"Effect\":\"Allow\",\"Action\":\"sns:Publish\",\"Resource\":\"arn:aws:sns:$SYD:$ACCOUNT_ID:$P-order-placed\"}]}"
     aws dynamodb update-table --region $SYD --table-name $P-orders \
       --attribute-definitions AttributeName=status,AttributeType=S AttributeName=created_at,AttributeType=S \
       --global-secondary-index-updates '[{"Create":{"IndexName":"status-created","KeySchema":[{"AttributeName":"status","KeyType":"HASH"},{"AttributeName":"created_at","KeyType":"RANGE"}],"Projection":{"ProjectionType":"ALL"}}}]'
     ```
   Create the index before adding the Melbourne replica so it replicates with the table.
3. **Verify (Project 1 checks, through the web tier):** ten parallel posts with one `Idempotency-Key` leave one row and one execution, a 500 rps run for three minutes (use Project 1's `tools/load.py` against `https://$CF_DOMAIN/orders`) keeps p99 acceptable and every queue drains within two minutes, and a poison message reaches its DLQ after five receives and redrives.
4. **GD-1b:** stop all inventory tasks for two minutes (Project 1 Milestone 8 test A) and confirm `POST /orders` keeps returning `202`.

**Cost trap:** Fargate service, Lambda consumers, and Step Functions transitions (use the sampling approach from Project 1 decision D7 for load tests). **Teardown:** section 6.

---

### Milestone 3: Replicate the data (orders global table, documents, secrets, Aurora, locked backups)

#### Why this matters
Replication is what lets Melbourne serve the same customers and orders after the loss. It is also where the costs concentrate: replicated writes in two Regions, a database secondary that must always run, and a vault you cannot delete from. Do it one component at a time and measure each.

#### How it works
```
orders (DynamoDB)        global table replica in Melbourne            lag measured with Project 3's replication_lag.py
documents (S3)           CRR Sydney -> Melbourne                        lag measured with s3_lag.py
db secret (Secrets Mgr)  replicate-secret-to-regions                    
catalog (Aurora)         Global Database: Sydney primary + Melbourne secondary (read-only), storage-level replication
backups                  AWS Backup plan: table daily + Aurora daily, copy to a Melbourne vault with Vault Lock (governance)
```
Aurora Global Database needs a primary cluster on a supported engine version and instance class. The guide's table says RPO is typically seconds and RTO is in the order of a minute or a few with promotion. Confirm the engine version is supported for Global Database in both Regions before you create the primary (Risks R3).

#### What changes
| File | What changes |
|---|---|
| `infra/data_global.py` | `dynamodb.TableV2(replicas=[ReplicaTableProps(region="ap-southeast-4")])`, S3 CRR rule, replicated secret, `rds.CfnGlobalCluster`, secondary cluster stack in Melbourne, backup vaults and plans |
| `tools/` | Copied `replication_lag.py`, `s3_lag.py` |
| `docs/data-replication.md` | Measured lag per data class, Aurora promotion plan |

#### Implementation checklist
1. **REUSE** Project 3 Milestone 4 steps 1 to 6 for the `orders` table (global table with replica, PITR), the document bucket (CRR), the secret replica, and the lag alarms, with names `saa-d2-cap-orders`, `saa-d2-cap-docs-syd-<ACCOUNT_ID>`, `saa-d2-cap-docs-mel-<ACCOUNT_ID>`, and the DB secret `saa-d2-cap/db`. Add the `status-created` index first (Milestone 2).
2. **REUSE** Project 3 Milestone 5 for PITR on both replicas and the Melbourne vault with a governance-mode lock, and add Aurora to the backup plan selection (resource ARN of the Aurora cluster). Names `saa-d2-cap-syd-vault`, `saa-d2-cap-mel-vault`.
3. **NEW: create the Aurora Global Database and the Melbourne secondary cluster.**
   - **Console path:** **RDS (Sydney) → Databases → saa-d2-cap-aurora → Actions → Add AWS Region → Global database identifier** `saa-d2-cap-global` → **Secondary Region** Asia Pacific (Melbourne) → **DB instance class** Serverless v2 with minimum 0.5 and maximum 4 ACU → **Connectivity →** the Melbourne VPC (created in Milestone 4, so do Milestone 4 steps 1 and 2 first), data subnet group, security group → **Encryption** the Melbourne `aws/rds` key → **Add Region**.
   - **CLI/Boto3 path:**
     ```bash
     aws rds create-global-cluster --region $SYD --global-cluster-identifier $P-global --source-db-cluster-identifier arn:aws:rds:$SYD:$ACCOUNT_ID:cluster:$P-aurora
     ENGV=$(aws rds describe-db-clusters --region $SYD --db-cluster-identifier $P-aurora --query 'DBClusters[0].EngineVersion' --output text)
     aws rds create-db-cluster --region $MEL --db-cluster-identifier $P-aurora-mel --global-cluster-identifier $P-global \
       --engine aurora-postgresql --engine-version $ENGV --db-subnet-group-name $P-data --vpc-security-group-ids $MEL_DB_SG \
       --serverless-v2-scaling-configuration MinCapacity=0.5,MaxCapacity=4 --storage-encrypted --kms-key-id alias/aws/rds --tags Key=Project,Value=$P
     aws rds create-db-instance --region $MEL --db-instance-identifier $P-aurora-mel-1 --db-cluster-identifier $P-aurora-mel \
       --engine aurora-postgresql --db-instance-class db.serverless --tags Key=Project,Value=$P
     aws rds describe-global-clusters --region $SYD --global-cluster-identifier $P-global --query 'GlobalClusters[0].GlobalClusterMembers[].[DBClusterArn,IsWriter]' --output text
     ```
   Expected: two members, Sydney `True`, Melbourne `False`. Measure replica lag with the `AuroraGlobalDBReplicationLag` metric (confirm the metric name in CloudWatch) and alarm on it. Write the promotion command for the runbook after reading the current docs: the unplanned path detaches and promotes the secondary (`aws rds failover-global-cluster` for a managed failover that can lose data, or `remove-from-global-cluster` to detach a secondary), and the planned path is `switchover-global-cluster`. Confirm which applies in your engine version (Risks R3).
4. **Verify:** `replication_lag.py` shows median and p99 for `orders` against the one-minute RPO, `s3_lag.py` shows documents against 15 minutes, Aurora Global lag is in seconds, a restore from the Melbourne vault copy works (Project 3 Milestone 5 step 5), and the lock blocks `delete-recovery-point`.
5. **GD-4 (corruption):** run Project 3 Milestone 8 against the `orders` table with 100 synthetic orders, recover by PITR and by the vault copy, and record both in `docs/game-days.md`.

**Cost trap:** replicated write units, an Aurora secondary that cannot be paused, vault storage, two secrets. **Teardown:** remove the global cluster membership before deleting clusters, remove the vault lock before deleting recovery points (section 6).

---

### Milestone 4: The Melbourne warm standby (network, compute, messaging, images, quotas)

#### Why this matters
A standby that was never built from the same code is a second system with its own bugs. A standby with default quotas cannot scale. An AMI that was never copied, an image URI that points at Sydney, or a missing certificate turn a 15 minute plan into a night of manual work. This milestone builds the Melbourne stack from the same IaC and closes those gaps.

#### How it works
```
IaC stack classes take a Region parameter -> deploy to ap-southeast-4:
  VPC + subnets (+ NAT per decision D5), ALB (HTTPS, ACM cert for shop.<DOMAIN> in Melbourne), launch template using the COPIED AMI,
  ASG at min 1, SNS topic + 4 queues + 4 DLQs, Lambda consumers, Fargate service at 1 task using the REPLICATED ECR image,
  Step Functions state machine (same definition), SSM parameters per Region, alarms (same set)
  ECR replication: repository replicates to Melbourne on push
  AMI: copy-image to Melbourne, launch template references the Melbourne AMI ID
  quotas: compare, raise (EC2 vCPU, Fargate vCPU, Lambda concurrency, API/ALB limits)
```
ECR replication only copies images pushed after the rule exists, so push after configuring it, or re-push. The worker task definition uses an image URI built from the Region's registry (`<account>.dkr.ecr.<region>.amazonaws.com/...`), passed as a parameter.

#### What changes
| File | What changes |
|---|---|
| `infra/` | Stack classes get `region`, `ami_id`, `image_uri`, `min_capacity` parameters, deploy command per Region |
| `tools/copy_ami.py` | Copies the current AMI to Melbourne and prints the new ID |
| `tools/quota_compare.py` | Copied from Project 3, extended with `fargate` and EC2 codes |
| `runbook/quotas.md` | Quotas compared, raised, and final values |

#### Implementation checklist
1. **Prerequisites:** Melbourne enabled and `cdk bootstrap aws://$ACCOUNT_ID/$MEL` done (Project 3 Milestone 3 steps 1 and 2).
2. **REUSE** Project 2 Milestone 1 (network) in Melbourne, with the NAT choice from decision D5, and Project 2 Milestone 3 security groups (names suffixed `-mel`).
3. **NEW: copy the AMI to Melbourne and create the launch template there.**
   - **Console path:** **EC2 (Sydney) → AMIs → saa-d2-cap-web-v1 → Actions → Copy AMI → Destination Region** Asia Pacific (Melbourne) → **Name** `saa-d2-cap-web-v1` → **Copy tags** on → **Copy AMI**. Switch to Melbourne, wait for **Available**, then **Launch templates → Create launch template** with that AMI as in Project 2 Milestone 4 step 4.
   - **CLI/Boto3 path:**
     ```bash
     AMI_MEL=$(aws ec2 copy-image --region $MEL --source-region $SYD --source-image-id $AMI_V1 --name $P-web-v1 --copy-image-tags --query ImageId --output text)
     aws ec2 wait image-available --region $MEL --image-ids $AMI_MEL
     echo "export AMI_MEL=$AMI_MEL" >> infra/state.env
     # then create the launch template in Melbourne with ImageId=$AMI_MEL (same JSON as Project 2 Milestone 4 step 4, run with --region $MEL)
     ```
4. **NEW: replicate the ECR repository to Melbourne, then push the worker image.**
   - **Console path:** **ECR (Sydney) → Private registry → Settings → Replication → Edit → Add replication rule → Destination Region** Asia Pacific (Melbourne), **Destination registry** this account → **Repository filter** `saa-d2-cap-` prefix → **Save**. Push (or re-push) the image tag and watch it appear in Melbourne.
   - **CLI/Boto3 path:**
     ```bash
     aws ecr put-replication-configuration --region $SYD --replication-configuration \
       "{\"rules\":[{\"destinations\":[{\"region\":\"$MEL\",\"registryId\":\"$ACCOUNT_ID\"}],\"repositoryFilters\":[{\"filter\":\"$P-\",\"filterType\":\"PREFIX_MATCH\"}]}]}"
     docker push $ACCOUNT_ID.dkr.ecr.$SYD.amazonaws.com/$P-inventory-worker:0.1.0
     aws ecr describe-images --region $MEL --repository-name $P-inventory-worker --query 'imageDetails[].imageTags'
     ```
5. **REUSE** Project 1 Milestones 3 to 7 in Melbourne with the prefix `saa-d2-cap-` and `min 1`: SNS topic, four queues with DLQs, Lambda consumers, ECS service at one task using `$ACCOUNT_ID.dkr.ecr.$MEL.amazonaws.com/...`, scaling policy, state machine. The consumers are enabled but the queues are empty.
6. **NEW: request a certificate for `shop.<DOMAIN>` in Melbourne, create the HTTPS listener on the Melbourne ALB, and create the ALB and ASG.** Reuse Project 3 Milestone 6 step 2 for the certificate (Region `$MEL`) and Project 2 Milestone 5 for the ALB and ASG, with the HTTPS listener below.
   - **Console path:** **EC2 (Melbourne) → Load balancers → saa-d2-cap-alb-mel → Listeners and rules → Add listener → Protocol** HTTPS, port 443 → **Default action** forward to the target group → **Secure listener settings → Default SSL/TLS server certificate** the ACM certificate → **Add**.
   - **CLI/Boto3 path:**
     ```bash
     aws elbv2 create-listener --region $MEL --load-balancer-arn $ALB_MEL --protocol HTTPS --port 443 \
       --certificates CertificateArn=$CERT_MEL --ssl-policy ELBSecurityPolicy-TLS13-1-2-2021-06 \
       --default-actions Type=forward,TargetGroupArn=$TG_MEL
     ```
7. **NEW: create the per-Region fencing parameter** (used in Milestone 5).
   - **Console path:** **Systems Manager → Parameter Store → Create parameter → Name** `/saa-d2-cap/active_region` → **Type** String → **Value** `ap-southeast-2` → **Tags** `Project=saa-d2-cap` → **Create**. Create the same parameter in Melbourne with the same value, because the flag names the Region that should be processing, not the Region the parameter lives in.
   - **CLI/Boto3 path:**
     ```bash
     for R in $SYD $MEL; do aws ssm put-parameter --region $R --name /$P/active_region --type String --value $SYD --tags Key=Project,Value=$P; done
     ```
8. **Compare and raise quotas** (Project 3 Milestone 3 step 4), adding EC2 standard vCPUs (`L-1216C47A`) and Fargate On-Demand vCPUs (find the code in Service Quotas), computed from the failover load (Little's law for Lambda, instance count for the web tier).
9. **Standby smoke test** (no DNS change needed):
   ```bash
   MEL_ALB_DNS=$(aws elbv2 describe-load-balancers --region $MEL --load-balancer-arns $ALB_MEL --query 'LoadBalancers[0].DNSName' --output text)
   curl -sk --resolve shop.$DOMAIN:443:$(dig +short $MEL_ALB_DNS | head -1) https://shop.$DOMAIN/health
   curl -sk --resolve shop.$DOMAIN:443:$(dig +short $MEL_ALB_DNS | head -1) https://shop.$DOMAIN/products/42
   ```
   Expected: `/health` is 200 and a product read works from the Melbourne Aurora secondary (read-only, so writes are not tested here).

**Cost trap:** a second ALB, NAT gateway(s), an Aurora Serverless v2 secondary, an ASG instance, a Fargate task, and a second ElastiCache cache all bill hourly. **Teardown:** section 6.

---

### Milestone 5: The reconciler and the fencing flag

#### Why this matters
At the moment of failover, orders that were acknowledged in Sydney sit in queues that Melbourne cannot see, and some Step Functions executions were mid-way. Without a recovery mechanism those customers have an order confirmation and no fulfilment, which is the same "charged but never emailed" failure the first project set out to remove. With no fencing, a half-dead Sydney and a newly active Melbourne could both process the same order and charge twice.

#### How it works
```
fencing: SSM /saa-d2-cap/active_region = ap-southeast-2 (normal) or ap-southeast-4 (failed over)
   each Region's workers, starter, and reconciler run only if active_region == this Region (checked every 30 s, cached)

reconciler (Lambda in Melbourne, EventBridge Scheduler every minute, does nothing unless active):
   Query GSI status-created for status in (RECEIVED, PLACED) with created_at older than 120 s
   RECEIVED -> republish OrderPlaced to the local SNS topic (all four consumers are idempotent)
   PLACED   -> start execution (name = order_id) from the recorded state
   PAID     -> mark FULFILLED
   counts recovered orders in a CloudWatch metric
```
The 120 second age threshold must exceed the maximum normal processing time plus replication lag, so the reconciler does not pick up orders that Sydney is still processing. Step Functions execution names are unique per state machine, and the Melbourne state machine is a different one, so Melbourne can start an execution that Sydney also started. Cross-Region safety therefore depends on the fence plus an idempotent charge step (a conditional update on the order's payment state). Global tables are eventually consistent, so the fence, not the condition, is the real protection while Sydney is partly alive. See Risks R5.

#### What changes
| File | What changes |
|---|---|
| `src/reconciler/handler.py` | Query, republish or start execution, metric, fence check |
| `src/common/fence.py` | `is_active(region)` reading the SSM parameter with a 30 second cache, used by worker, starter, and reconciler |
| `infra/reconciler.py` | Lambda, role, scheduler in both Regions (enabled in Melbourne, a no-op in Sydney when the flag matches) |
| `src/charge_payment/` | Conditional update `payment_state: NONE -> PAID` before returning success |

#### Implementation checklist
1. **NEW: create the reconciler function, role, and the one-minute schedule in Melbourne.**
   - **Console path:** **IAM (Melbourne) → Roles → Create role → Lambda →** `saa-d2-cap-reconciler-role` with `AWSLambdaBasicExecutionRole` and an inline policy (`dynamodb:Query` on `orders/index/status-created`, `dynamodb:UpdateItem` on `orders`, `sns:Publish` on the Melbourne topic, `states:StartExecution` on the Melbourne state machine, `ssm:GetParameter` on `/saa-d2-cap/active_region`, `cloudwatch:PutMetricData`). **Lambda (Melbourne) → Create function** `saa-d2-cap-reconciler` (Python 3.13, timeout 60 s) → upload → set environment `TABLE_NAME`, `TOPIC_ARN`, `STATE_MACHINE_ARN`. **EventBridge → Scheduler → Create schedule →** `saa-d2-cap-reconcile-every-minute`, **Rate** 1 minute, target the function.
   - **CLI/Boto3 path:**
     ```bash
     cat > /tmp/trust-lambda.json <<'EOF'
     {"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}
     EOF
     aws iam create-role --role-name $P-reconciler-role --assume-role-policy-document file:///tmp/trust-lambda.json --tags Key=Project,Value=$P
     aws iam attach-role-policy --role-name $P-reconciler-role --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
     aws iam put-role-policy --role-name $P-reconciler-role --policy-name reconcile --policy-document \
       "{\"Version\":\"2012-10-17\",\"Statement\":[
        {\"Effect\":\"Allow\",\"Action\":\"dynamodb:Query\",\"Resource\":\"arn:aws:dynamodb:$MEL:$ACCOUNT_ID:table/$P-orders/index/status-created\"},
        {\"Effect\":\"Allow\",\"Action\":\"dynamodb:UpdateItem\",\"Resource\":\"arn:aws:dynamodb:$MEL:$ACCOUNT_ID:table/$P-orders\"},
        {\"Effect\":\"Allow\",\"Action\":\"sns:Publish\",\"Resource\":\"arn:aws:sns:$MEL:$ACCOUNT_ID:$P-order-placed\"},
        {\"Effect\":\"Allow\",\"Action\":\"states:StartExecution\",\"Resource\":\"arn:aws:states:$MEL:$ACCOUNT_ID:stateMachine:$P-fulfilment\"},
        {\"Effect\":\"Allow\",\"Action\":\"ssm:GetParameter\",\"Resource\":\"arn:aws:ssm:$MEL:$ACCOUNT_ID:parameter/$P/active_region\"},
        {\"Effect\":\"Allow\",\"Action\":\"cloudwatch:PutMetricData\",\"Resource\":\"*\",\"Condition\":{\"StringEquals\":{\"cloudwatch:namespace\":\"SAA-D2-CAP\"}}}]}"
     (cd src && zip -qr ../build/reconciler.zip reconciler common); sleep 10
     aws lambda create-function --region $MEL --function-name $P-reconciler --runtime python3.13 --handler reconciler.handler.handler \
       --zip-file fileb://build/reconciler.zip --role arn:aws:iam::$ACCOUNT_ID:role/$P-reconciler-role --timeout 60 \
       --environment "Variables={TABLE_NAME=$P-orders,TOPIC_ARN=arn:aws:sns:$MEL:$ACCOUNT_ID:$P-order-placed,STATE_MACHINE_ARN=arn:aws:states:$MEL:$ACCOUNT_ID:stateMachine:$P-fulfilment,FENCE_PARAM=/$P/active_region,REGION_NAME=$MEL}" --tags Project=$P
     aws iam create-role --role-name $P-scheduler-role --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"scheduler.amazonaws.com"},"Action":"sts:AssumeRole"}]}' --tags Key=Project,Value=$P
     aws iam put-role-policy --role-name $P-scheduler-role --policy-name invoke --policy-document \
       "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":\"lambda:InvokeFunction\",\"Resource\":\"arn:aws:lambda:$MEL:$ACCOUNT_ID:function:$P-reconciler\"}]}"
     aws scheduler create-schedule --region $MEL --name $P-reconcile-every-minute --schedule-expression 'rate(1 minute)' --flexible-time-window Mode=OFF \
       --target "{\"Arn\":\"arn:aws:lambda:$MEL:$ACCOUNT_ID:function:$P-reconciler\",\"RoleArn\":\"arn:aws:iam::$ACCOUNT_ID:role/$P-scheduler-role\"}"
     ```
2. **Make the workers and starter consult the fence** (code change, `src/common/fence.py`), and make the charge step a conditional state change.
3. **Verify the reconciler on a staged failure without a Region loss.** In Sydney, stop the fulfil starter and the workers, post 50 orders, wait until they replicate (check Melbourne), then set the flag:
   ```bash
   aws ssm put-parameter --region $MEL --name /$P/active_region --type String --value $MEL --overwrite
   aws ssm put-parameter --region $SYD --name /$P/active_region --type String --value $MEL --overwrite
   # wait 3 minutes
   aws dynamodb query --region $MEL --table-name $P-orders --index-name status-created --key-condition-expression '#s = :s' \
     --expression-attribute-names '{"#s":"status"}' --expression-attribute-values '{":s":{"S":"FULFILLED"}}' --select COUNT --query Count
   ```
   Expected: all 50 orders reach `FULFILLED`, each exactly once (count `payment_state=PAID` items equals 50, no order has two charge IDs). Then reset the flag to `ap-southeast-2` in both Regions.

**Cost trap:** negligible. **Teardown:** delete the schedule so it stops invoking.

---

### Milestone 6: DNS, health check, and alarms in both Regions

#### Why this matters
Failover is only as good as the signal that triggers it. A health check on the wrong thing never fires or fires on every Aurora blip. A Route 53 alarm in the wrong Region is silent. And alarms that exist only in Sydney go dark when Sydney does.

#### How it works
```
shop.<DOMAIN>  alias PRIMARY   -> CloudFront (alt domain name shop.<DOMAIN>, certificate in us-east-1)   HealthCheckId = Sydney ALB check
               alias SECONDARY -> Melbourne ALB (HTTPS, ACM certificate in Melbourne)
health check: HTTPS to the Sydney ALB DNS name, path /health, interval 10 s, failure threshold 3 (does not validate the certificate)
```
The primary record points at CloudFront, which stays up when Sydney is down, so alias health evaluation on CloudFront would never fail. Attach an explicit health check that probes the Sydney ALB directly. Alias records use the target's TTL, so the 30 second TTL from Project 3 does not apply here (Risks R6), and CloudFront aliases use the fixed CloudFront hosted zone ID.

#### What changes
| File | What changes |
|---|---|
| `infra/dns.py` | Hosted zone lookup, health check, two alias failover records, `us-east-1` alarm |
| `infra/observability.py` | Instantiated in both Regions with the same alarm set (error ratio, p99, unhealthy hosts, DLQ, replication lag, Aurora global lag, reconciler backlog) |
| `runbook/dns.md` | Record names and IDs |

#### Implementation checklist
1. **REUSE** Project 3 Milestone 6 steps 1 and 2 for the hosted zone and ACM certificate in Melbourne, and request a second certificate in `us-east-1` for CloudFront (**Console path:** **Certificate Manager (N. Virginia) → Request**; **CLI:** `aws acm request-certificate --region us-east-1 --domain-name shop.$DOMAIN --validation-method DNS`). Add `shop.<DOMAIN>` as an alternate domain name on the CloudFront distribution from Milestone 1 with that certificate.
2. **NEW: health check on the Sydney ALB.**
   - **Console path:** **Route 53 → Health checks → Create health check → Name** `saa-d2-cap-sydney-alb` → **Endpoint** Domain name → **Protocol** HTTPS → **Domain name** the Sydney ALB DNS name → **Port** 443 → **Path** `/health` → **Advanced configuration → Request interval** Fast (10 seconds), **Failure threshold** 3 → **Create**.
   - **CLI/Boto3 path:**
     ```bash
     HC=$(aws route53 create-health-check --caller-reference $P-hc-$(date +%s) --health-check-config \
       "{\"Type\":\"HTTPS\",\"FullyQualifiedDomainName\":\"$ALB_DNS\",\"Port\":443,\"ResourcePath\":\"/health\",\"RequestInterval\":10,\"FailureThreshold\":3,\"EnableSNI\":true}" --query HealthCheck.Id --output text)
     aws route53 change-tags-for-resource --resource-type healthcheck --resource-id $HC --add-tags Key=Project,Value=$P
     ```
3. **NEW: failover alias records.**
   - **Console path:** **Route 53 → Hosted zones → <DOMAIN> → Create record → Record name** `shop` → **Record type** A → **Alias** on → **Route traffic to: Alias to CloudFront distribution** → the distribution → **Routing policy** Failover → **Failover record type** Primary → **Evaluate target health** off → **Health check** `saa-d2-cap-sydney-alb` → **Record ID** `primary`. **Add another record:** same name, **Alias to Application and Classic Load Balancer** → Asia Pacific (Melbourne) → the ALB → **Failover** Secondary → **Record ID** `secondary`.
   - **CLI/Boto3 path:**
     ```bash
     CF_DOMAIN=$(aws cloudfront get-distribution --id $CF_ID --query Distribution.DomainName --output text)
     MEL_ALB_ZONE=$(aws elbv2 describe-load-balancers --region $MEL --load-balancer-arns $ALB_MEL --query 'LoadBalancers[0].CanonicalHostedZoneId' --output text)
     aws route53 change-resource-record-sets --hosted-zone-id $ZONE --change-batch "{\"Changes\":[
      {\"Action\":\"UPSERT\",\"ResourceRecordSet\":{\"Name\":\"shop.$DOMAIN\",\"Type\":\"A\",\"SetIdentifier\":\"primary\",\"Failover\":\"PRIMARY\",\"HealthCheckId\":\"$HC\",
        \"AliasTarget\":{\"HostedZoneId\":\"Z2FDTNDATAQYW2\",\"DNSName\":\"$CF_DOMAIN\",\"EvaluateTargetHealth\":false}}},
      {\"Action\":\"UPSERT\",\"ResourceRecordSet\":{\"Name\":\"shop.$DOMAIN\",\"Type\":\"A\",\"SetIdentifier\":\"secondary\",\"Failover\":\"SECONDARY\",
        \"AliasTarget\":{\"HostedZoneId\":\"$MEL_ALB_ZONE\",\"DNSName\":\"$MEL_ALB_DNS\",\"EvaluateTargetHealth\":false}}}]}"
     ```
   (`Z2FDTNDATAQYW2` is the fixed hosted zone ID for CloudFront alias targets. Confirm it in the Route 53 documentation when you implement.)
4. **REUSE** Project 3 Milestone 6 step 6 for the `us-east-1` health check alarm, and deploy the same alarm set in Melbourne with the same IaC.
5. **Verify:**
   ```bash
   aws route53 test-dns-answer --hosted-zone-id $ZONE --record-name shop.$DOMAIN --record-type A --query RecordData
   curl -si https://shop.$DOMAIN/health | head -5
   aws route53 get-health-check-status --health-check-id $HC --query 'HealthCheckObservations[].StatusReport.Status' --output text | sort | uniq -c
   ```
   Expected: the CloudFront addresses, `200`, and `Success` observations. For each alarm in both Regions, confirm it exists with `aws cloudwatch describe-alarms --region <R> --alarm-name-prefix saa-d2-cap`.

**Cost trap:** hosted zone and health check bill monthly, second ALB hourly. **Teardown:** section 6.

---

### Milestone 7: Game days (lose the Region, fail back, capacity)

#### Why this matters
The platform has a lot of independent moving parts and the combination is untested until you fail the whole Region with orders flowing. The interesting numbers are new ones: not just RTO, but how many acknowledged orders were lost, how many were recovered by the reconciler, and whether any customer was charged twice.

#### How it works
```
steady: probe (1 rps, GET /health), order writer (10 orders/s, unique Idempotency-Key, client seq), watcher (Melbourne orders by writer)
GD-3 inject (Sydney "Region loss"): revoke ALB ingress, set ASG and ECS desired to 0, disable SQS event source mappings and the scheduler,
   keep Sydney's data plane running (global table replication continues, so the RPO measurement under-reports, see Risks R7)
T0 = first failed probe, T1 = first probe success served by Melbourne (X-Served-By header), RTO = T1 - T0
then:  set active_region = ap-southeast-4 (runbook step, a person)  ->  reconciler runs  ->  count recovered orders
metrics: acked_missing_in_mel (RPO), orders_recovered_by_reconciler, time_to_all_fulfilled, double_charges (must be 0)
failback: confirm data caught up both ways, set active_region = ap-southeast-2, restore Sydney, Route 53 returns, verify
GD-5: load Melbourne at the expected failover rate (the order rate plus read traffic), find throttles, raise quotas, repeat
```
Fulfilment delay is not the same as RTO. RTO is when the service accepts requests again. The time to finish the stuck orders is a separate number, reported separately.

#### What changes
| File | What changes |
|---|---|
| `tools/break_sydney.sh` | The injection steps below, with a matching `restore_sydney.sh` |
| `tools/probe.py`, `order_writer.py`, `watch_mel.py`, `gd3_report.py` | Copied and adapted from Project 3 |
| `docs/game-days.md` | One section per game day with numbers |

#### Implementation checklist
1. **NEW: write and rehearse the injection** (and the restore).
   - **Console path:** **EC2 (Sydney) → Security groups → saa-d2-cap-alb-sg → Edit inbound rules →** delete all rules (note them first) → **Auto Scaling groups → saa-d2-cap-asg → Edit →** desired 0, min 0 → **ECS → Clusters → Services → saa-d2-cap-inventory-worker → Update →** desired 0 → **Lambda → Triggers →** disable the SQS triggers → **EventBridge Scheduler →** disable `saa-d2-cap-backlog-every-minute`.
   - **CLI/Boto3 path:**
     ```bash
     # break_sydney.sh (saves what it changes in runbook/restore-state.json)
     aws ec2 describe-security-groups --region $SYD --group-ids $ALB_SG --query 'SecurityGroups[0].IpPermissions' > runbook/alb-sg-ingress.json
     aws ec2 revoke-security-group-ingress --region $SYD --group-id $ALB_SG --ip-permissions file://runbook/alb-sg-ingress.json
     aws autoscaling update-auto-scaling-group --region $SYD --auto-scaling-group-name $P-asg --min-size 0 --desired-capacity 0
     aws ecs update-service --region $SYD --cluster $P-cluster --service $P-inventory-worker --desired-count 0
     for u in $(aws lambda list-event-source-mappings --region $SYD --query 'EventSourceMappings[].UUID' --output text); do
       aws lambda update-event-source-mapping --region $SYD --uuid $u --no-enabled; done
     aws scheduler update-schedule --region $SYD --name $P-backlog-every-minute --state DISABLED --schedule-expression 'rate(1 minute)' --flexible-time-window Mode=OFF --target file://infra/scheduler-target.json
     ```
   (`update-schedule` replaces the whole schedule, so the target JSON is kept in `infra/scheduler-target.json` and re-sent.)
2. **GD-3, Region loss.** Start the probe, the order writer, and the watcher. Run `break_sydney.sh`. Record T0 and T1. Then, as the runbook says, a person confirms Sydney is not coming back soon and sets the fence:
   ```bash
   aws ssm put-parameter --region $MEL --name /$P/active_region --type String --value $MEL --overwrite
   aws ssm put-parameter --region $SYD --name /$P/active_region --type String --value $MEL --overwrite
   aws autoscaling update-auto-scaling-group --region $MEL --auto-scaling-group-name $P-asg-mel --min-size 3 --desired-capacity 3
   ```
   Wait for the reconciler, then compute the four metrics with `gd3_report.py`.
3. **Failback.** Confirm replication caught up in both directions (alarms quiet, counts match), set `active_region` back to `ap-southeast-2` in both Regions, run `restore_sydney.sh`, wait for the health check to turn healthy and the answer to return, and verify orders written in Melbourne during the outage exist in Sydney. Record failback time.
4. **GD-5, capacity.** Point `tools/load.py` at the Melbourne ALB directly at the combined failover rate, find the first throttled response (ALB 5xx from too few targets, Lambda throttles, Fargate task launch failures, EC2 `InsufficientInstanceCapacity` or vCPU quota), raise the relevant quota or capacity, repeat until clean. Record final values in `runbook/quotas.md`.
5. **Verify:** `docs/game-days.md` lists RTO, `acked_missing_in_mel`, `orders_recovered_by_reconciler`, `time_to_all_fulfilled`, and `double_charges: 0`.

**Cost trap:** the drills run the full two-Region stack. Do them in one sitting. **Teardown:** `restore_sydney.sh`, then section 6.

---

### Milestone 8: Runbook, report, cost, and teardown

#### Why this matters
Three projects ended with three separate runbooks and reports. A single platform needs one that a person who did not build it can follow, and one honest statement of what it costs and what it still cannot survive.

#### How it works
`runbook/failover.md` merges the three projects' procedures into detect, decide, act, verify, and fail back, with the fence flag, the reconciler, the Aurora promotion command, and the manual steps clearly separated from the automatic ones. `runbook/report.md` lists measured values per game day against the objectives per data class and states the remaining single points of failure: the Region pair, the control plane for Route 53 changes and EC2 scaling at failover, the human decision time, and a partially failed Sydney.

#### What changes
| File | What changes |
|---|---|
| `runbook/failover.md`, `runbook/report.md` | The merged runbook and the report |
| `docs/decisions/` | Each record updated with measured evidence |
| `README.md` | Setup, deploy per Region, game days, teardown |

#### Implementation checklist
1. Write the runbook and the report. Include the cost of the standby as a percentage of the primary with arithmetic (Cost Explorer filtered by tag, grouped by Region, as in Project 3 Milestone 10 step 2) and compare it with the cap from decision D8.
2. **Optional Lab M.2** before teardown: detect drift on the Sydney and Melbourne CloudFormation stacks (Project 2 Milestone 10 step 3 commands).
3. **Destroy everything and confirm** (section 6).

**Cost trap:** the largest of the four plans per hour. **Teardown:** section 6.

---

## 5. Definition of done (checkable)

The guide does not define a definition of done for the capstone. These checks combine the three projects' definitions with the new combined behaviors (see Risks R1).

| # | Statement | Check |
|---|---|---|
| 1 | Zone-level behavior matches Project 2: instance loss and zone isolation cause only a handful of failed requests, Aurora failover loses no committed order | `docs/game-days.md` GD-1 and GD-2 tables, `tools/reconcile_orders.py` prints `missing: 0` |
| 2 | Pipeline behavior matches Project 1 through the web tier: one row per idempotency key, queues drain within 2 minutes of a burst, poison message reaches DLQ after exactly five receives | Project 1 checks run against `https://shop.<DOMAIN>/orders` |
| 3 | Replication numbers are recorded: orders p99 lag under 60 s, documents under 15 min, Aurora global lag in seconds | `docs/data-replication.md` |
| 4 | Region loss: RTO at or under 15 minutes, acknowledged orders missing in Melbourne at or under one minute of writes, with the replication-lag p99 reported as the real bound | `docs/game-days.md` GD-3 |
| 5 | Every acknowledged order reaches `FULFILLED` or `FAILED` exactly once after failover, and no order is charged twice | `orders_recovered_by_reconciler` plus `double_charges: 0` in GD-3, and a query counting `payment_state=PAID` per order |
| 6 | Failback restores the Sydney path, with orders written in Melbourne present in Sydney | GD-3 failback section, `curl -si https://shop.$DOMAIN/health` returns Sydney path again |
| 7 | Corruption of orders is recovered by PITR and by the locked Melbourne copy, and the lock blocks deletion | GD-4 section and saved `delete-recovery-point` error |
| 8 | Capacity run in Melbourne at the failover rate is clean and quotas are listed | GD-5 and `runbook/quotas.md` |
| 9 | Every dependency in the inventory has a plan, none says "to be decided" | `grep -ci "to be decided" runbook/objectives.md` prints `0` |
| 10 | Destroying both Regions leaves no resource with the project tag in `ap-southeast-2`, `ap-southeast-4`, or `us-east-1` | Tagging API query in all three Regions prints `[]` |

---

## 6. Cost and teardown

### Expected spend
Not stated in the guide for the capstone. It combines Project 2 (the most expensive project per hour) with a second Region that has a warm ALB, NAT, Aurora Serverless v2 secondary, ASG instance, Fargate task, and cache. Treat it as several times Project 2's hourly cost and plan to run it in short sessions. Price the Sydney and Melbourne lines in the Pricing Calculator before you start.

### Cost traps
| Trap | Guard |
|---|---|
| Three NAT gateways in Sydney plus NAT in Melbourne | Destroy at session end, they cannot be paused |
| Aurora Global Database secondary must run at least one instance | Decision D2, confirm minimum ACU, delete the secondary first |
| Second ALB, ElastiCache, ASG, Fargate task in Melbourne | Decision D9, destroy between sessions |
| Replicated writes, CRR, secrets in two Regions, backup copies | Short drills, delete at teardown |
| Vault Lock | Governance mode only, remove the lock before deleting recovery points |
| Step Functions transitions in load tests | Sample as in Project 1 decision D7 |
| Hosted zone and health check | Delete at teardown |

### Full teardown (order matters)
**Console path:**
1. Restore any failure injection (`restore_sydney.sh`), set `active_region` back, delete the two schedules (backlog, reconciler).
2. **Route 53 →** delete both `shop` records, the health check, the hosted zone. **CloudWatch (N. Virginia) →** delete the health check alarm. Delete the ACM validation CNAMEs and the ACM certificates in Melbourne and in N. Virginia.
3. **CloudFront →** disable then delete the distribution.
4. **Melbourne:** delete the ASG, ALB, target group, launch template, copied AMI and its snapshots, ECS service and cluster, Lambda functions, state machine, queues and topic, ElastiCache cache, **RDS → Global databases → Remove from global database** for the secondary cluster, then delete the secondary instance and cluster, NAT gateways and Elastic IPs, then the VPC.
5. **Sydney:** same list in reverse: ASG, ALB, worker service, Lambda, state machine, queues, cache, Aurora instances and primary cluster, then the global cluster object, NAT gateways and EIPs, VPC.
6. **AWS Backup:** delete the vault lock (governance), recovery points, vaults, plan. **DynamoDB:** delete the replica from the global table, then the table. **S3:** empty versioned buckets, remove CRR, delete. **Secrets Manager:** remove replication, delete secrets. **ECR:** delete repositories in both Regions. **SSM:** delete parameters in both Regions. **IAM:** delete `saa-d2-cap-*` roles.
7. Optional: delete the `CDKToolkit` stack in Melbourne.

**CLI path:**
```bash
bash tools/restore_sydney.sh
aws scheduler delete-schedule --region $MEL --name $P-reconcile-every-minute
aws scheduler delete-schedule --region $SYD --name $P-backlog-every-minute
aws route53 delete-health-check --health-check-id $HC     # after deleting both alias records
aws rds remove-from-global-cluster --region $MEL --global-cluster-identifier $P-global --db-cluster-identifier arn:aws:rds:$MEL:$ACCOUNT_ID:cluster:$P-aurora-mel
aws rds delete-db-instance --region $MEL --db-instance-identifier $P-aurora-mel-1 --skip-final-snapshot
aws rds delete-db-cluster --region $MEL --db-cluster-identifier $P-aurora-mel --skip-final-snapshot
aws rds delete-global-cluster --region $SYD --global-cluster-identifier $P-global     # after the primary is the only member and has been detached
aws backup delete-backup-vault-lock-configuration --region $MEL --backup-vault-name $P-mel-vault
aws ec2 deregister-image --region $MEL --image-id $AMI_MEL     # then delete its snapshots
aws ecr delete-repository --region $MEL --repository-name $P-inventory-worker --force
aws ecr delete-repository --region $SYD --repository-name $P-inventory-worker --force
# Then follow Project 1, 2, and 3 teardown sections for each service, in both Regions: `cdk destroy` per stack where CDK created it.
```
**Verify:**
```bash
for R in ap-southeast-2 ap-southeast-4 us-east-1; do
  aws resourcegroupstaggingapi get-resources --region $R --tag-filters Key=Project,Values=saa-d2-cap --query 'ResourceTagMappingList[].ResourceARN'
  aws ec2 describe-nat-gateways --region $R --filter Name=state,Values=available,pending --query 'NatGateways[].NatGatewayId'
done
python tools/tag_finder.py --tag Project=saa-d2-cap
```
Expected: all empty.

### After every session checklist
- [ ] Sydney failure injection restored, `active_region` is `ap-southeast-2` in both Regions.
- [ ] Melbourne compute destroyed if you will not drill again soon (decision D9).
- [ ] NAT gateways, ALBs, ElastiCache, Aurora, Fargate services: deleted or accepted.
- [ ] No test data in tables you care about.
- [ ] Tag finder clean in the three Regions, Cost Explorer shows no surprise.

---

## 7. Exam tie-in

### When to choose each service over its nearest alternative
| Service or pattern | Choose it when | Nearest alternative and the deciding difference |
|---|---|---|
| DynamoDB global tables for orders | Multi-active writes, RPO about a second, no promotion | Aurora Global Database for relational data, RPO seconds, RTO minutes with promotion |
| Aurora Global Database | Relational data needs RPO in seconds across Regions | Cross-Region read replica (cheaper, manual promotion), AWS Backup copy (hours) |
| SQS in a DR design | Buffering inside one Region | Queues are Regional and do not replicate, so keep the source of truth in a replicated store and rebuild the queue |
| ECR cross-Region replication | The standby must pull the same image locally | Pushing to both registries from CI |
| AMI copy | Standby ASG needs the same image | Image Builder pipeline distributing to both Regions |
| Route 53 failover alias with explicit health check | Active-passive Regions | Latency or weighted routing for active-active, Global Accelerator for fixed IPs and no DNS cache |
| Warm standby | RTO in minutes | Pilot light for lower cost and tens of minutes, active-active for near zero |
| Fencing flag or ARC routing control | Prevent two Regions processing the same work | Relying on idempotency alone, which does not cover eventually consistent cross-Region state |
| Locked backup vault | Ransomware and corruption protection | Replication alone, which copies the damage |

### Exam-style scenarios this project makes concrete
1. "The application must survive the loss of an AZ, and also the loss of the Region, with an RPO of one minute for orders." Three-zone tier plus a global table and a warm standby (GD-2, GD-3).
2. "Messages in flight when the Region failed were lost." Queues are Regional. Use a durable source of truth and a reconciler (Milestone 5).
3. "After failover the DR Region could not launch instances or run enough tasks." Quotas and capacity in the standby Region (Milestones 4 and 7).
4. "A deletion in the primary replicated to the secondary." PITR and a locked, cross-Region backup copy (GD-4).
5. "Customers were charged twice after the failover." Fencing and idempotent steps (Milestone 5, `double_charges: 0`).

---

## 8. Risks and unverified items

| # | Item | Status and handling |
|---|---|---|
| R1 | **The guide describes the capstone in prose only.** It gives no numbered milestones, no technology table, no definition of done, and no cost note. This plan's milestones, decisions, and checks are derived from the guide's text and from the three workshops. | Review and correct the milestone list before approving |
| R2 | The guide's diagram shows Route 53 pointing at CloudFront and at the Melbourne ALB. The plan explains that a health check on the Sydney ALB is required because CloudFront stays up when Sydney is down. This is the plan's design, not guide text. | Confirm |
| R3 | **Aurora Global Database specifics are unverified for the chosen engine version and for Melbourne:** supported engine versions per Region, whether the Serverless v2 secondary can scale to its minimum, which promotion command applies (`failover-global-cluster`, `switchover-global-cluster`, or detaching with `remove-from-global-cluster`), and the exact lag metric name. The docs confirm only that Global Database needs memory-optimized classes or Serverless v2 (burstable classes are not supported). | Check the Aurora Global Database documentation and `describe-orderable-db-instance-options` in both Regions before Milestone 3 |
| R4 | RDS-managed master user secrets may not be replicable across Regions. Not verified. | The plan uses a normal secret for the application's database credentials |
| R5 | **Cross-Region double processing and global table consistency:** global tables are eventually consistent, so a conditional update in Melbourne cannot see an update made in Sydney a moment earlier. The fence and the age threshold are the real protections. | Milestone 5 tests it. Report any double charge as a finding |
| R6 | Alias records use the target's TTL, so the Project 3 TTL of 30 seconds does not apply. The ALB alias TTL is 60 seconds (Route 53 documentation). CloudFront's alias TTL was not verified. | Record the real failover time in GD-3 |
| R7 | GD-3's injection leaves Sydney's data plane running, so replication continues and the measured RPO is near zero. A real Region loss could lose writes up to the replication lag. | Report measured count and the p99 lag |
| R8 | The hosted zone ID `Z2FDTNDATAQYW2` for CloudFront aliases is from memory. | Confirm in the Route 53 documentation before use |
| R9 | EC2 and Fargate vCPU quota codes in Melbourne must be looked up. Only the EC2 standard vCPU code `L-1216C47A` comes from the guide's script. | Find the Fargate code in Service Quotas |
| R10 | The guide's effort estimate for this capstone is 10 to 20 hours, labeled as a guess and not measured. | Treat as a rough guide |
| R11 | Scheduler `update-schedule` replaces the whole schedule, so the break and restore scripts must re-send the target. | Keep the target JSON in a file |
| R12 | ECR replication copies only images pushed after the rule exists. | Push after configuring, as the plan does |
| R13 | Prices for the second Region are not quoted anywhere in this plan. | Use the Pricing Calculator for Sydney and Melbourne in Milestone 0 |

---

## 9. Files this plan will create when approved

`resilient-orders-capstone/` with `pyproject.toml`, `.python-version`, `uv.lock`, `.gitignore` (includes `infra/state.env`), `README.md`, `src/` (app, orders, notifier, analytics, inventory_worker, charge_payment, workflow_starter, backlog_metric, reconciler, common), `infra/` (CDK app, per-Region stacks, `state.env` untracked), `tools/` (bake_ami, copy_ami, steady_load, load, probe, order_writer, watch_mel, gd3_report, replication_lag, s3_lag, quota_compare, break_sydney.sh, restore_sydney.sh, tag_finder copy), `docs/` (decisions, game-days, data-replication), `runbook/` (objectives, quotas, dns, failover, report), `tests/` only if you answer yes to D10.
