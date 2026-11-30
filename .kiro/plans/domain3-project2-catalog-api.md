# Domain 3, Project 2: A cached, globally delivered catalog API for an outdoor-gear retailer (fast product pages worldwide that survive a database failure)

**Status:** Draft, awaiting user approval. Nothing in this plan has been built or created in AWS.

## The goal in plain English

**What you are building:** Imagine an outdoor-gear retailer with 120,000 products and customers in Australia, Europe and North America. You will build the service that shows a product, its price and its stock. Each request is answered by the nearest of three places: a copy close to the customer (through CloudFront, a worldwide network of local servers), a fast memory store, or the database.

**Why it is worth building:** Products are looked at about 400 times for every change, and a sale multiplies that by ten within minutes. Today pages in Europe take over two seconds, the database maxes out in sales, and a failover caused minutes of errors.

**What you will have at the end:**
- Load the same product from Sydney and from Europe and see how much the nearby copy saves.
- Change a price and see it appear within a minute.
- Force a database failover while traffic is running and see only a few seconds of disruption.
- Try to reach the server directly, skipping the nearby copies, and be refused.
- A table of what each layer saves in speed and costs per month.

**What you will learn for the exam:** Questions like "reads are slow for distant users" or "the database is overloaded" ask you to pick a cache, read copy, edge network or database type. You will have measured each.

| Item | Value |
|---|---|
| Exam domain | Domain 3, High-Performing Architectures |
| Task statements | 3.3 (databases), 3.4 (networks) |
| Skills practiced | 3.3.1 Aurora reader and RDS Proxy read-only endpoint, replica lag measured. 3.3.2 writer, reader, proxy, cache, failover tested under load. 3.3.3 PostgreSQL chosen, reason recorded. 3.3.4 Aurora vs DynamoDB measured for latency and cost units. 3.3.5 lazy loading with TTL jitter, hit ratio measured. 3.4.1 multi-tier VPC across two AZs. 3.4.2 fleet scaling on request count per target behind a load balancer. 3.4.3 CloudFront edge placement and measured distance saved. 3.4.4 ALB routing algorithm, deregistration delay, origin restricted to CloudFront |
| Project folder | `catalog-api/` (top level of this repo, independent: own `pyproject.toml`, `uv.lock`, `.python-version`, `.venv`) |
| Resource tag | `Project=saa-d3-p2` on every resource that supports tags |
| Region | `ap-southeast-2` (Sydney) for everything. **CloudFront is global.** If you later add a custom domain, the ACM certificate and any WAF web ACL with `CLOUDFRONT` scope must be created in **`us-east-1`**. This plan does not add a custom domain. The second-location latency test runs a short script in another Region (default `eu-west-1`, see D5) and creates no persistent resources there. |
| Source of truth | `docs/domain/saa-c03-domain3-study-guide.html`, section `project-2` and the `project-map` chapter (coverage map and Transit Gateway gap lab) |
| Read first (guide chapters) | Chapter 3 "Database types", "Choosing an engine", "RDS and Aurora", "Read replicas", "Connections and proxies", "DynamoDB", "Caching", Labs 3.1 to 3.3. Chapter 4 "Topology", "Placement", "Load balancing", "Edge networking", Labs 4.1 to 4.3. Chapter 2 "Elastic capacity", "Containers", "Graviton". Domain 1 guide "Cost safety". |
| Code copied, never imported | Lab 3.1 (Aurora and failover script), Lab 3.2 (DynamoDB consumed capacity), Lab 3.3 (Valkey lazy-loading benchmark), Project 1 Dockerfile pattern and ECS taskdef pattern. Copy into this folder. |
| Related plans | `domain3-project1-image-pipeline.md` (patterns only, no dependency) |

---

## 1. Goal and scope

### Goal

The plain-English version is in the section at the top. The paragraph below states the measurable targets the milestones check.

Build one catalog API for 120,000 products that is answered at three places (CloudFront, the application cache, the database), then measure what each layer buys: p95 under 100 ms from the same Region and under 300 ms from another continent once warm, price updates visible within 60 seconds, a database failover that causes a blip of seconds, and an origin that cannot be reached except through CloudFront. Finish with a hit ratio and latency figure for each layer, the monthly cost of each layer, and a written Aurora vs DynamoDB decision record.

### Technical inventory (reference, skip on first read)

The list below is the reference inventory. The milestones explain each piece.

- VPC `10.20.0.0/16`, two AZs, public /24 subnets and isolated data /24 subnets, internet gateway, S3 gateway endpoint, no NAT gateway.
- Aurora PostgreSQL Serverless v2 (0.5 to 8 ACUs), one writer and one reader in different AZs, RDS-managed secret.
- RDS Proxy with a read/write default endpoint and a read-only endpoint.
- ElastiCache Serverless for Valkey, lazy loading, TTL 45 s plus random jitter up to 15 s, delete-on-write.
- Internet-facing ALB, FastAPI on Fargate (Arm64, 0.5 vCPU, 1 GB, min 2, max 8) scaling on `ALBRequestCountPerTarget`.
- CloudFront with a custom ALB origin, a 60-second cache behavior, secret origin header, ALB security group locked to the CloudFront managed prefix list.
- DynamoDB on-demand comparison for the by-id read.
- Load generator, report script, failure tests, decision record.
- Companion gap lab (Appendix A): Transit Gateway between two VPCs with Reachability Analyzer. It is not part of this project's definition of done and runs on its own day.

### Out of scope

| Not built | Why |
|---|---|
| NAT gateway | Tasks sit in public subnets with public IPs. The guide quotes about US$1.40 per day for a NAT gateway in Sydney before data. |
| AWS WAF, VPC origins, secret rotation, private tasks | Domain 1 stretch ideas. |
| Aurora Global Database, Route 53 latency records, second-Region failover | Domain 2 stretch. |
| Fargate Spot, Aurora I/O-Optimized comparison, Savings Plans | Domain 4 stretch. |
| API Gateway HTTP API + Lambda in the VPC | Alternative interface, changes the origin type and removes the ALB tuning this project measures. |
| AWS App Runner | Closed to new customers on 30 April 2026. ECS Express Mode is the AWS-recommended replacement for a simple web service but would hide the ALB and scaling settings measured here. |
| Global Accelerator | Not used. It adds a fixed hourly fee. See Lab 4.4 if you want it. |
| Custom domain, Route 53 | Uses the default `cloudfront.net` name. |

### Assumptions

- The learning account can create VPCs, Aurora, RDS Proxy, ElastiCache Serverless, ALB, ECS, CloudFront, DynamoDB, IAM roles, SSM parameters, and EC2 instances in `ap-southeast-2`.
- Docker with `buildx` runs in WSL2. Arm64 builds use QEMU emulation.
- The tasks use the Aurora master credentials from the RDS-managed secret. This is a **learning shortcut**. A production design uses a least-privilege database user and IAM authentication.
- Test traffic runs from a temporary Session Manager instance in Sydney and from AWS CloudShell in another Region. Your laptop is used only for convenience checks.

---

## 2. Open decisions for the user

| # | Decision | Options (one-line trade-off) | Default |
|---|---|---|---|
| D1 | Compute for the API | **ECS on Fargate** (Arm64): no servers, scales on request count. **Lambda behind the ALB** (Lambda Web Adapter): scales to zero, needs VPC attachment, cold starts show in p95. **EC2 Auto Scaling group + Gunicorn**: cheapest at high steady load, you patch AMIs. **ECS on EC2 or EKS**: only if you already run them. | **Fargate** |
| D2 | Infrastructure as code | **CDK Python** with four stacks (`network`, `data`, `service`, `edge`) so the expensive data tier can be destroyed separately. **Terraform / CloudFormation / SAM (Lambda only)**. **Console + CLI scripts** for a first pass. | **CDK Python.** Milestones 1 to 9 are first run by console/CLI, then milestone 10 codifies. |
| D3 | Interface | **FastAPI on the ALB** called by a Python load generator. **API Gateway HTTP API + Lambda**: adds throttling and authorizers, removes ALB tuning. | **FastAPI on the ALB** |
| D4 | Database seeding and load box | **Temporary Session Manager EC2 instance** (`t4g.small`, public subnet, no inbound). **One-off Fargate task** with the seed script. **Aurora Data API** (slower for 120,000 rows, no COPY). | **Temporary EC2 instance** (also used as the same-Region load generator, deleted at teardown) |
| D5 | Second-location latency test | **AWS CloudShell** in another Region (no instance, free). **Small EC2 instance** in another Region (needs an instance and a teardown there). | **CloudShell in `eu-west-1`** (Europe is a named customer region in the scenario) |
| D6 | Unit tests | Add `pytest` tests for cache key and TTL jitter logic, price-update invalidation (with a fake cache), and config parsing. | **Not assumed. Do you want unit tests?** The DoD line "`uv run pytest` passes" assumes yes. If no, that line is dropped. |
| D7 | Slow start vs least outstanding requests | AWS documents that least outstanding requests cannot be used with slow start. See risk R1. **Option A:** LOR as the algorithm (default), try slow start once to see it rejected, then compare round robin + slow start 30 s during the scale-out ramp. **Option B:** only configure round robin + slow start. | **Option A** |
| D8 | Cache-key paths in CloudFront | The guide says one behavior for `/products/*` with the `category` query string in the key, but `GET /products?category=` does not match `/products/*`. **Option A:** two behaviors, `/products` and `/products/*`, same cache policy (default). **Option B:** one behavior `/products*`. | **Option A** |
| D9 | Per-session budget | AWS Budget before milestone 2 (the guide says so). | **Create the budget.** |

---

## 3. Architecture

### Request path

```mermaid
flowchart LR
  V["Viewer"] --> CF["CloudFront edge: cache for /products and /products/*"]
  CF -->|"Miss"| ALB["ALB: public subnets, only CloudFront can connect"]
  ALB --> T["Fargate tasks: FastAPI, 2 to 8"]
  T -->|"1. GET key"| EC["ElastiCache Serverless Valkey"]
  T -->|"2. Miss: read"| PR["RDS Proxy: read-only endpoint"]
  PR --> RD["Aurora reader"]
  T -->|"Writes"| PW["RDS Proxy: writer endpoint"]
  PW --> WR["Aurora writer"]
  WR --- ST[("Shared Aurora storage")]
  RD --- ST
  T -->|"3. Fill cache with TTL plus jitter"| EC
```

**Narration.** A viewer's request reaches the nearest CloudFront edge. A cached product page is returned there. On a miss CloudFront forwards to the ALB (adding a secret header), which sends it to a Fargate task. The task asks Valkey first. On a cache miss it reads from the Aurora reader through the RDS Proxy read-only endpoint, stores the row in Valkey with a jittered TTL, and returns it, setting a response header that says which layer answered. A price update goes through the proxy writer endpoint to the Aurora writer, then deletes the Valkey key. CloudFront's own TTL then expires the stale page.

### Network

```mermaid
flowchart TB
  CF["CloudFront"] -->|"Prefix list: com.amazonaws.global.cloudfront.origin-facing"| SGA
  subgraph VPC["VPC 10.20.0.0/16 in ap-southeast-2"]
    subgraph PUB["Public subnets, AZ a and AZ b"]
      SGA["ALB security group"] --> SGT["Task security group: from ALB only"]
    end
    subgraph DATA["Isolated data subnets, AZ a and AZ b"]
      SGP["Proxy security group: from tasks"] --> SGD["Aurora security group: from proxy"]
      SGC["Cache security group: from tasks"]
    end
    SGT --> SGP
    SGT --> SGC
  end
```

**Narration.** Public subnets (route to the internet gateway) hold the ALB and the tasks. Data subnets have only the local route (plus the S3 gateway endpoint route). Security groups chain: CloudFront prefix list to ALB, ALB to tasks, tasks to proxy and cache, proxy to Aurora. Nothing else may connect.

### Design decisions (from the guide)

1. **Cache-aside in the application** gives control of keys, TTLs, and invalidation. CloudFront caches whole responses, ElastiCache protects the database from the long tail.
2. **RDS Proxy** pools connections so 2 to 8 tasks do not multiply database connections, and it keeps client connections open through a failover.
3. **ALB reachable only from CloudFront** via the managed prefix list, plus a secret origin header the app checks.
4. **TTLs are a business decision.** Plan note: the layers stack. CloudFront TTL 60 s plus an app TTL up to 60 s could mean up to 120 s of staleness. The guide calls invalidation on write "a bonus". This plan treats **delete-on-write as required**, so the worst case stays near the CloudFront TTL (60 s). Risk R2 explains this and the replica-lag race.

---

## Milestone 0: Preparation (no AWS resources)

#### Why this matters, a concrete scenario
You start this project, run the Aurora create call in the wrong Region, and end up with a cluster in `us-east-1` that your Sydney VPC cannot reach. Or you leave the shell variables unset halfway and an SG rule is created against `None`. One variable file removes both.

#### How it works
```bash
cd ~/Learning/aws/aws-saa-c03/catalog-api   # after approval creates the folder
source .venv/bin/activate                   # WSL2, once uv has created it
export AWS_REGION=ap-southeast-2 AWS_DEFAULT_REGION=ap-southeast-2
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
export P=saa-d3-p2
export AZ_A=$(aws ec2 describe-availability-zones --query "AvailabilityZones[0].ZoneName" --output text)
export AZ_B=$(aws ec2 describe-availability-zones --query "AvailabilityZones[1].ZoneName" --output text)
```
Each later milestone appends the IDs it creates (VPC, subnets, SGs, ARNs) to `scripts/env.sh`, which contains IDs only, no secrets.

#### What changes
| File | What changes |
|---|---|
| `catalog-api/` | Created at approval time (`uv init`, `uv add fastapi uvicorn "psycopg[binary,pool]" redis boto3 httpx`, dev dep `pytest` only if D6 = yes). |
| `scripts/env.sh` | Exports above plus IDs appended per milestone. |
| `README.md`, `.gitignore` | Created. README gets a Measurements section and the Decision records. |

#### Implementation checklist
1. `aws sts get-caller-identity` and `aws configure get region` show the expected account and Region.
2. **Quotas.** **Console path:** **Services → Service Quotas → AWS services → Amazon Elastic Container Service (Amazon ECS) → Fargate On-Demand vCPU resource count**, and **Amazon RDS → DB proxies** (and **Aurora** limits). **CLI path:**
   ```bash
   aws service-quotas list-service-quotas --service-code fargate --query "Quotas[?contains(QuotaName,'On-Demand')].[QuotaName,Value]" --output table
   aws service-quotas list-service-quotas --service-code rds --query "Quotas[?contains(QuotaName,'prox')].[QuotaName,Value]" --output table
   ```
   Need at least 4 vCPU for 8 tasks at 0.5 vCPU, and at least 1 proxy.
3. **Budget (D9)** before milestone 2. **Console path:** **Services → Billing and Cost Management → Budgets → Create budget → Monthly cost budget**, name `saa-d3-p2-budget`. **CLI path:**
   ```bash
   cat > /tmp/budget.json <<EOF
   {"BudgetName":"saa-d3-p2-budget","BudgetType":"COST","TimeUnit":"MONTHLY","BudgetLimit":{"Amount":"40","Unit":"USD"}}
   EOF
   cat > /tmp/notif.json <<'EOF'
   [{"Notification":{"NotificationType":"ACTUAL","ComparisonOperator":"GREATER_THAN","Threshold":80,"ThresholdType":"PERCENTAGE"},
     "Subscribers":[{"SubscriptionType":"EMAIL","Address":"YOUR_EMAIL"}]}]
   EOF
   aws budgets create-budget --account-id $ACCOUNT_ID --budget file:///tmp/budget.json --notifications-with-subscribers file:///tmp/notif.json
   ```
   (Amount and email are yours to set.) Verify: `aws budgets describe-budgets --account-id $ACCOUNT_ID --query "Budgets[].BudgetName"`.

---

## Milestone 1: Build the network

#### Why this matters, a concrete scenario
The database sits in a subnet whose route table has a default route to the internet gateway "temporarily, to run a seed script". Someone adds a permissive security group rule while debugging and forgets it. A scanner finds port 5432 open the next week. If the data tier has only the local route, there is no path to or from the internet even when a security group is wrong.

#### How it works
```
Public RT  : 10.20.0.0/16 -> local        0.0.0.0/0 -> igw         (ALB, tasks, load box)
Data RT    : 10.20.0.0/16 -> local        (S3 prefix list -> vpce-s3 gateway endpoint)   (Aurora, proxy, cache)

SG chain (source -> target):
  CloudFront prefix list -> ALB :80
  ALB SG                 -> task SG :8000
  task SG                -> proxy SG :5432      task SG -> cache SG :6379 and :6380
  proxy SG               -> Aurora SG :5432
  seed/load SG           -> Aurora SG and proxy SG :5432 (temporary, removed in milestone 9)
```
A packet from the data tier to the internet finds no matching route and is dropped, regardless of security groups. The S3 gateway endpoint adds an AWS-managed prefix-list route to the route tables you associate, so the DoD allows "local and the S3 prefix list route" in data tables.

#### What changes
| File | What changes |
|---|---|
| `scripts/01_network.sh` | CLI commands below with IDs saved to `scripts/env.sh`. |
| `infra/stacks/network_stack.py` | Added in milestone 10. |

#### Implementation checklist
1. **Create the VPC, subnets, IGW, route tables, S3 endpoint.**
   **Console path:** **Services → VPC → Create VPC → VPC only → Name** `saa-d3-p2-vpc` **→ IPv4 CIDR** `10.20.0.0/16` **→ Tags** `Project=saa-d3-p2` **→ Create**. **Subnets → Create subnet →** the VPC, then four subnets: `p2-public-a` (`10.20.0.0/24`, AZ a), `p2-public-b` (`10.20.1.0/24`, AZ b), `p2-data-a` (`10.20.10.0/24`, AZ a), `p2-data-b` (`10.20.11.0/24`, AZ b). **Internet gateways → Create internet gateway** `saa-d3-p2-igw` **→ Actions → Attach to VPC.** **Route tables → Create route table** `saa-d3-p2-public-rt` **→ Routes → Edit routes → Add route** `0.0.0.0/0` **Target Internet Gateway → Subnet associations →** both public subnets. Create `saa-d3-p2-data-rt`, associate both data subnets, add no routes. On the public subnets set **Actions → Edit subnet settings → Enable auto-assign public IPv4 address.** **Endpoints → Create endpoint → Name** `saa-d3-p2-s3` **→ Type AWS services → Service** `com.amazonaws.ap-southeast-2.s3` **(Gateway) → VPC → Route tables** select both route tables **→ Create.**
   **CLI path:**
   ```bash
   TAGS="ResourceType=%s,Tags=[{Key=Project,Value=saa-d3-p2}]"
   VPC_ID=$(aws ec2 create-vpc --cidr-block 10.20.0.0/16 --tag-specifications "$(printf $TAGS vpc)" --query Vpc.VpcId --output text)
   aws ec2 modify-vpc-attribute --vpc-id $VPC_ID --enable-dns-hostnames
   mk() { aws ec2 create-subnet --vpc-id $VPC_ID --cidr-block $1 --availability-zone $2 --tag-specifications "$(printf $TAGS subnet)" --query Subnet.SubnetId --output text; }
   PUB_A=$(mk 10.20.0.0/24 $AZ_A); PUB_B=$(mk 10.20.1.0/24 $AZ_B); DATA_A=$(mk 10.20.10.0/24 $AZ_A); DATA_B=$(mk 10.20.11.0/24 $AZ_B)
   aws ec2 modify-subnet-attribute --subnet-id $PUB_A --map-public-ip-on-launch
   aws ec2 modify-subnet-attribute --subnet-id $PUB_B --map-public-ip-on-launch
   IGW=$(aws ec2 create-internet-gateway --tag-specifications "$(printf $TAGS internet-gateway)" --query InternetGateway.InternetGatewayId --output text)
   aws ec2 attach-internet-gateway --internet-gateway-id $IGW --vpc-id $VPC_ID
   PUB_RT=$(aws ec2 create-route-table --vpc-id $VPC_ID --tag-specifications "$(printf $TAGS route-table)" --query RouteTable.RouteTableId --output text)
   DATA_RT=$(aws ec2 create-route-table --vpc-id $VPC_ID --tag-specifications "$(printf $TAGS route-table)" --query RouteTable.RouteTableId --output text)
   aws ec2 create-route --route-table-id $PUB_RT --destination-cidr-block 0.0.0.0/0 --gateway-id $IGW
   for s in $PUB_A $PUB_B; do aws ec2 associate-route-table --route-table-id $PUB_RT --subnet-id $s; done
   for s in $DATA_A $DATA_B; do aws ec2 associate-route-table --route-table-id $DATA_RT --subnet-id $s; done
   aws ec2 create-vpc-endpoint --vpc-id $VPC_ID --service-name com.amazonaws.ap-southeast-2.s3 --vpc-endpoint-type Gateway \
     --route-table-ids $PUB_RT $DATA_RT --tag-specifications "$(printf $TAGS vpc-endpoint)"
   ```
2. **Create the security groups.** **Console path:** **Services → VPC → Security groups → Create security group**, VPC `saa-d3-p2-vpc`, create `saa-d3-p2-alb-sg`, `saa-d3-p2-task-sg`, `saa-d3-p2-proxy-sg`, `saa-d3-p2-aurora-sg`, `saa-d3-p2-cache-sg`, `saa-d3-p2-box-sg`, then **Inbound rules → Edit** per the table. **CLI path:**
   ```bash
   sg() { aws ec2 create-security-group --group-name $1 --description "$1" --vpc-id $VPC_ID --tag-specifications "$(printf $TAGS security-group)" --query GroupId --output text; }
   ALB_SG=$(sg saa-d3-p2-alb-sg); TASK_SG=$(sg saa-d3-p2-task-sg); PROXY_SG=$(sg saa-d3-p2-proxy-sg)
   AURORA_SG=$(sg saa-d3-p2-aurora-sg); CACHE_SG=$(sg saa-d3-p2-cache-sg); BOX_SG=$(sg saa-d3-p2-box-sg)
   ing() { aws ec2 authorize-security-group-ingress --group-id $1 --protocol tcp --port $2 --source-group $3; }
   ing $TASK_SG 8000 $ALB_SG
   ing $PROXY_SG 5432 $TASK_SG ; ing $PROXY_SG 5432 $BOX_SG
   ing $AURORA_SG 5432 $PROXY_SG ; ing $AURORA_SG 5432 $BOX_SG        # box rule is temporary, removed in milestone 9
   ing $CACHE_SG 6379 $TASK_SG ; ing $CACHE_SG 6380 $TASK_SG          # serverless caches use both ports
   # ALB: open to the world for now so you can test; milestone 7 replaces this with the CloudFront prefix list
   aws ec2 authorize-security-group-ingress --group-id $ALB_SG --protocol tcp --port 80 --cidr 0.0.0.0/0
   ```
   | SG | Inbound rule | Source |
   |---|---|---|
   | `alb-sg` | TCP 80 | `0.0.0.0/0` now, CloudFront prefix list from milestone 7 |
   | `task-sg` | TCP 8000 | `alb-sg` |
   | `proxy-sg` | TCP 5432 | `task-sg`, `box-sg` (temporary) |
   | `aurora-sg` | TCP 5432 | `proxy-sg`, `box-sg` (temporary) |
   | `cache-sg` | TCP 6379 and 6380 | `task-sg` |
   | `box-sg` | none | outbound only |
3. **Verify** (DoD first line):
   ```bash
   aws ec2 describe-route-tables --filters Name=vpc-id,Values=$VPC_ID \
     --query "RouteTables[].{id:RouteTableId,routes:Routes[].[DestinationCidrBlock,DestinationPrefixListId,GatewayId]}"
   # expected: PUB_RT has 0.0.0.0/0 -> igw-...; DATA_RT has only 10.20.0.0/16 -> local and a pl-... -> vpce-... route
   ```

**Cost trap:** none yet. VPC, subnets, route tables, IGW, gateway endpoint, and security groups are free. Public IPv4 addresses are not (see milestone 4).

---

## Milestone 2: Create Aurora and seed the catalog

#### Why this matters, a concrete scenario
During a sale the single PostgreSQL instance saturates its CPU because every product page is a database read, and one slow category scan blocks the rest. A reader instance gives you a second place to send reads and a failover target in another AZ. Without an uncached baseline you cannot say later what caching bought you.

#### How it works
```
Aurora cluster (one shared, replicated storage volume across AZs)
   writer  (db.serverless, AZ a)  -- SQL writes and reads
   reader  (db.serverless, AZ b)  -- reads, and the failover target
Serverless v2: 0.5 to 8 ACUs per instance, billed per ACU-hour at the current capacity
Cluster endpoint -> writer.   Reader endpoint -> load-balances across readers.
Replica lag is typically milliseconds, because replicas read the same storage (metric: AuroraReplicaLag).
```
Seeding (`seed.py`) uses `COPY` for 120,000 rows. Then you record `EXPLAIN ANALYZE` times for a point lookup and a category query. These are your uncached baseline numbers.

Written decision (skill 3.3.3): PostgreSQL, because the catalog is relational (category filters, price and stock updates in one transaction), your own skills are PostgreSQL, and Aurora PostgreSQL is Serverless v2 capable. The README also compares Aurora MySQL (reason not chosen: no feature the catalog needs, and the team knows PostgreSQL).

#### What changes
| File | What changes |
|---|---|
| `scripts/seed.py` | Creates `products(id bigint primary key, name text, category text, price numeric(10,2), stock int, description text)` and `CREATE INDEX products_category_idx ON products(category)`, loads 120,000 rows with `cursor.copy`. Prints timing. |
| `scripts/baseline.sql` | `EXPLAIN (ANALYZE, BUFFERS)` for `WHERE id = 42` and `WHERE category = 'tents' ORDER BY price LIMIT 50`. |
| `README.md` | "Engine decision" and "Uncached baseline" sections. |

#### Implementation checklist
1. **Create the subnet group and the cluster (writer + reader).** First pick an engine version that supports Serverless v2:
   ```bash
   aws rds describe-db-engine-versions --engine aurora-postgresql --default-only --query "DBEngineVersions[].[EngineVersion,ServerlessV2FeaturesSupport]"
   # expected: a version with a ServerlessV2FeaturesSupport block (MinCapacity/MaxCapacity). If the field is null, choose another version from the full list.
   ```
   **Console path:** **Services → Aurora and RDS → Subnet groups → Create DB subnet group → Name** `saa-d3-p2-data` **→ VPC** `saa-d3-p2-vpc` **→ Add subnets** both data subnets. Then **Databases → Create database → Standard create → Engine type Aurora (PostgreSQL Compatible) → Templates Dev/Test → DB cluster identifier** `saa-d3-p2-aurora` **→ Credentials management → Managed in AWS Secrets Manager → Instance configuration → Serverless v2 → Capacity range Minimum 0.5, Maximum 8 → Availability and durability → Create an Aurora Replica or Reader node in a different AZ → Connectivity → VPC** `saa-d3-p2-vpc` **→ DB subnet group** `saa-d3-p2-data` **→ Public access No → VPC security group** `saa-d3-p2-aurora-sg` **→ Additional configuration → Initial database name** `catalog` **→ Encryption** (on by default) **→ Deletion protection** untick for the lab **→ Tags** `Project=saa-d3-p2` **→ Create database.** (The console turns deletion protection on by default, which blocks teardown.)
   **CLI path:**
   ```bash
   aws rds create-db-subnet-group --db-subnet-group-name saa-d3-p2-data --db-subnet-group-description "p2 data" \
     --subnet-ids $DATA_A $DATA_B --tags Key=Project,Value=saa-d3-p2
   aws rds create-db-cluster --db-cluster-identifier saa-d3-p2-aurora --engine aurora-postgresql \
     --serverless-v2-scaling-configuration MinCapacity=0.5,MaxCapacity=8 \
     --master-username postgres --manage-master-user-password --database-name catalog \
     --db-subnet-group-name saa-d3-p2-data --vpc-security-group-ids $AURORA_SG --storage-encrypted \
     --backup-retention-period 1 --no-deletion-protection --tags Key=Project,Value=saa-d3-p2
   aws rds create-db-instance --db-instance-identifier saa-d3-p2-writer --db-cluster-identifier saa-d3-p2-aurora \
     --engine aurora-postgresql --db-instance-class db.serverless --availability-zone $AZ_A --tags Key=Project,Value=saa-d3-p2
   aws rds create-db-instance --db-instance-identifier saa-d3-p2-reader --db-cluster-identifier saa-d3-p2-aurora \
     --engine aurora-postgresql --db-instance-class db.serverless --availability-zone $AZ_B --tags Key=Project,Value=saa-d3-p2
   aws rds wait db-instance-available --db-instance-identifier saa-d3-p2-writer
   aws rds wait db-instance-available --db-instance-identifier saa-d3-p2-reader
   ```
   `--engine-version` is omitted so RDS uses the default. If the default lacks Serverless v2 support in the output above, pass a supported `--engine-version`.
2. **Verify** the DoD facts:
   ```bash
   aws rds describe-db-clusters --db-cluster-identifier saa-d3-p2-aurora \
     --query "DBClusters[0].{enc:StorageEncrypted,members:DBClusterMembers[].[DBInstanceIdentifier,IsClusterWriter],secret:MasterUserSecret.SecretArn}"
   aws rds describe-db-instances --query "DBInstances[?DBClusterIdentifier=='saa-d3-p2-aurora'].[DBInstanceIdentifier,AvailabilityZone]"
   # expected: StorageEncrypted true, one writer and one reader, two different AZs
   ```
   Save `SECRET_ARN` into `scripts/env.sh`.
3. **Create the load box** (temporary instance for seeding and later load). **Console path:** **Services → IAM → Roles → Create role → AWS service → EC2 →** policy `AmazonSSMManagedInstanceCore` **→ Role name** `saa-d3-p2-box-role` (the console creates a matching instance profile). **Services → EC2 → Instances → Launch instances → Name** `saa-d3-p2-box` **→ AMI Amazon Linux 2023 (arm64) → Instance type** `t4g.small` **→ Key pair** Proceed without a key pair **→ Network settings → VPC** `saa-d3-p2-vpc` **→ Subnet** `p2-public-a` **→ Auto-assign public IP Enable → Security group** `saa-d3-p2-box-sg` **→ Advanced details → IAM instance profile** `saa-d3-p2-box-role` **→ Launch.** **CLI path:**
   ```bash
   aws iam create-role --role-name saa-d3-p2-box-role --assume-role-policy-document \
     '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
   aws iam attach-role-policy --role-name saa-d3-p2-box-role --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore
   aws iam create-instance-profile --instance-profile-name saa-d3-p2-box-role
   aws iam add-role-to-instance-profile --instance-profile-name saa-d3-p2-box-role --role-name saa-d3-p2-box-role
   AMI=$(aws ssm get-parameter --name /aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64 --query Parameter.Value --output text)
   sleep 15   # let the instance profile propagate
   BOX_ID=$(aws ec2 run-instances --image-id $AMI --instance-type t4g.small --subnet-id $PUB_A --security-group-ids $BOX_SG \
     --associate-public-ip-address --iam-instance-profile Name=saa-d3-p2-box-role \
     --tag-specifications "$(printf $TAGS instance)" --query "Instances[0].InstanceId" --output text)
   aws ssm start-session --target $BOX_ID     # needs the Session Manager plugin
   ```
   Inside the session: `sudo dnf install -y postgresql17 python3-pip git` (if the package name differs, `dnf search postgresql`), then copy `scripts/seed.py` over (paste it, or `aws s3 cp` from a temporary prefix is not available here, so paste) and `pip install "psycopg[binary]" boto3`.
4. **Seed and record the baseline.**
   ```bash
   # on the box
   aws secretsmanager get-secret-value --secret-id $SECRET_ARN --query SecretString --output text   # JSON with username and password
   export PGHOST=<cluster writer endpoint> PGUSER=postgres PGDATABASE=catalog PGSSLMODE=require
   python3 seed.py --rows 120000
   psql -f baseline.sql
   ```
   Get the endpoint with `aws rds describe-db-clusters --db-cluster-identifier saa-d3-p2-aurora --query "DBClusters[0].[Endpoint,ReaderEndpoint]"`. Do not paste the password into the README. Record timings only.
5. **Verify:** `SELECT count(*) FROM products;` returns 120000, and the README holds both baseline timings.

**Cost trap (billable, expensive):** two Aurora Serverless v2 instances bill per ACU-hour at your minimum capacity even when idle. The load box bills hourly. Teardown order and commands are in section 8. Stop or delete the box at the end of each session.

---

## Milestone 3: Add RDS Proxy

#### Why this matters, a concrete scenario
A sale scales the API from 2 to 8 tasks, each opening a pool of 20 connections. That is 160 connections hitting a 0.5 ACU instance whose connection limit is far lower, and new tasks fail with "too many connections" exactly when you need them. Lambda or Fargate bursts make this worse. A proxy multiplexes many client connections onto a small, warm pool of database connections.

#### How it works
```
without proxy:  task1(20)  task2(20) ... task8(20)  ->  160 DB connections  -> limit hit
with proxy:     task1..task8 (160 client conns) -> RDS Proxy -> ~N pooled DB connections (cap = % of max_connections)
failover:       client <-> proxy connection stays open; proxy reconnects to the new writer (seconds), instead of the client re-resolving DNS
read-only endpoint: spreads connections over Aurora readers
Pinning: some session state (SET, prepared statements, temp tables, advisory locks) pins a client to one DB connection and removes the multiplexing benefit
```
Gotcha for this app: PostgreSQL `SET` commands cause pinning, and so does using `PREPARE`-style statements. psycopg 3 auto-prepares queries after five uses, so set `prepare_threshold=None` on connections to the proxy and watch `DatabaseConnectionsCurrentlySessionPinned`. The caller (your connection-count script) sees: 300 client connections, far fewer database connections.

Replica lag (skill 3.3.1): during the seed and the PUT tests, read `AuroraReplicaLag` for the reader and record the typical and max values.

#### What changes
| File | What changes |
|---|---|
| `scripts/conn_test.py` | Opens 300 connections from many threads, each running `SELECT pg_sleep(...)`, first against the cluster endpoint, then against the proxy endpoint. Prints how many succeeded. |
| `scripts/env.sh` | Adds proxy ARN and endpoints. |
| `README.md` | "Connections" table: direct vs proxy `DatabaseConnections` peak, pinned count, replica lag. |

#### Implementation checklist
1. **Create the IAM role for the proxy.** **Console path:** **Services → IAM → Roles → Create role → Custom trust policy** (principal `rds.amazonaws.com`) **→ add inline policy** `secretsmanager:GetSecretValue` on the secret ARN **→ Role name** `saa-d3-p2-proxy-role`. **CLI path:**
   ```bash
   aws iam create-role --role-name saa-d3-p2-proxy-role --assume-role-policy-document \
     '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"rds.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
   cat > /tmp/proxy-policy.json <<EOF
   {"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["secretsmanager:GetSecretValue","secretsmanager:DescribeSecret"],"Resource":"${SECRET_ARN}"}]}
   EOF
   aws iam put-role-policy --role-name saa-d3-p2-proxy-role --policy-name read-db-secret --policy-document file:///tmp/proxy-policy.json
   ```
   If the secret is encrypted with a customer managed KMS key, the role also needs `kms:Decrypt` on that key. The default `aws/secretsmanager` key needs no extra statement in the role in most cases, check the proxy status if it stays unavailable.
2. **Create the proxy, register the cluster, add the read-only endpoint.**
   **Console path:** **Services → Aurora and RDS → Proxies → Create proxy → Engine family PostgreSQL → Proxy identifier** `saa-d3-p2-proxy` **→ Idle client connection timeout** default **→ Database** `saa-d3-p2-aurora` **→ Connection pool maximum connections** default **→ Authentication → Secrets Manager secret** the cluster secret **→ IAM authentication Disabled** (optional per guide) **→ IAM role** `saa-d3-p2-proxy-role` **→ Require Transport Layer Security** tick **→ Connectivity → VPC security group** `saa-d3-p2-proxy-sg` (subnets: the two data subnets) **→ Create proxy.** Then **Proxies → saa-d3-p2-proxy → Proxy endpoints → Create proxy endpoint → Name** `saa-d3-p2-proxy-ro` **→ Target role Read-only → Subnets** the data subnets **→ Security group** `saa-d3-p2-proxy-sg`.
   **CLI path:**
   ```bash
   aws rds create-db-proxy --db-proxy-name saa-d3-p2-proxy --engine-family POSTGRESQL \
     --auth AuthScheme=SECRETS,SecretArn=$SECRET_ARN,IAMAuth=DISABLED \
     --role-arn arn:aws:iam::${ACCOUNT_ID}:role/saa-d3-p2-proxy-role --vpc-subnet-ids $DATA_A $DATA_B \
     --vpc-security-group-ids $PROXY_SG --require-tls --tags Key=Project,Value=saa-d3-p2
   aws rds register-db-proxy-targets --db-proxy-name saa-d3-p2-proxy --db-cluster-identifiers saa-d3-p2-aurora
   aws rds create-db-proxy-endpoint --db-proxy-name saa-d3-p2-proxy --db-proxy-endpoint-name saa-d3-p2-proxy-ro \
     --vpc-subnet-ids $DATA_A $DATA_B --vpc-security-group-ids $PROXY_SG --target-role READ_ONLY --tags Key=Project,Value=saa-d3-p2
   aws rds describe-db-proxies --db-proxy-name saa-d3-p2-proxy --query "DBProxies[0].[Status,Endpoint]"
   aws rds describe-db-proxy-targets --db-proxy-name saa-d3-p2-proxy --query "Targets[].[Role,TargetHealth.State]"
   ```
   Wait until the proxy status is `available` and targets `AVAILABLE`, then save the endpoints for the app:
   ```bash
   export PROXY_RW_ENDPOINT=$(aws rds describe-db-proxies --db-proxy-name saa-d3-p2-proxy --query "DBProxies[0].Endpoint" --output text)
   export PROXY_RO_ENDPOINT=$(aws rds describe-db-proxy-endpoints --db-proxy-name saa-d3-p2-proxy \
     --query "DBProxyEndpoints[?TargetRole=='READ_ONLY'].Endpoint" --output text)
   ``` If the proxy rejects the RDS-managed master secret, create your own secret `{"username":"postgres","password":"..."}` with `aws secretsmanager create-secret` (see risk R5).
3. **Run the connection test** from the box, direct then proxy:
   ```bash
   python3 conn_test.py --host <cluster endpoint> --connections 300
   python3 conn_test.py --host <proxy endpoint>   --connections 300
   ```
   Read `max_connections` first (`SHOW max_connections;`), because a 0.5 ACU instance may refuse part of the 300 direct connections. That refusal is itself the evidence.
4. **Verify** (DoD lines):
   ```bash
   aws rds describe-db-proxy-endpoints --db-proxy-name saa-d3-p2-proxy --query "DBProxyEndpoints[].[DBProxyEndpointName,TargetRole,Status]"
   # expected: a READ_ONLY endpoint, and the default READ_WRITE endpoint
   aws cloudwatch get-metric-statistics --namespace AWS/RDS --metric-name DatabaseConnections --dimensions Name=DBClusterIdentifier,Value=saa-d3-p2-aurora \
     --start-time $(date -u -d '30 minutes ago' +%FT%TZ) --end-time $(date -u +%FT%TZ) --period 60 --statistics Maximum --query "sort_by(Datapoints,&Timestamp)[].Maximum"
   # expected: the peak during the proxy run is far lower than the peak during the direct run
   aws cloudwatch get-metric-statistics --namespace AWS/RDS --metric-name AuroraReplicaLag --dimensions Name=DBInstanceIdentifier,Value=saa-d3-p2-reader \
     --start-time $(date -u -d '30 minutes ago' +%FT%TZ) --end-time $(date -u +%FT%TZ) --period 60 --statistics Maximum
   ```

**Cost trap (billable):** the proxy bills by the capacity of the database behind it (per ACU-hour for Serverless v2, 10-minute minimum after a billable change). Delete endpoints and the proxy at the end of each session.

---

## Milestone 4: Write and deploy the API

#### Why this matters, a concrete scenario
The first version of the API runs `SELECT` for every request and sends writes to the reader by mistake, so a price update fails with "cannot execute UPDATE in a read-only transaction". And nobody can tell, from a response, whether the answer came from the database or from a cache, so the first performance review is guesswork. A response header naming the layer makes every later measurement possible.

#### How it works
```
GET /products/{id}            -> cache -> else reader via proxy RO endpoint -> fill cache
GET /products?category=x      -> same, key = "cat:x", result limited to 50 rows
PUT /products/{id}/price      -> writer via proxy default endpoint -> delete cache key
GET /healthz                  -> 200 without touching the database (ALB health check)
Response header X-Served-By: cache | db     (CloudFront adds X-Cache: Hit/Miss from cloudfront)
Origin check: reject any request lacking X-Origin-Verify equal to the secret (healthz excepted, since the ALB health check cannot send it)
```
ALB settings (skill 3.4.4): target type `ip`, health check `/healthz`, **routing algorithm `least_outstanding_requests`**, deregistration delay 30 s. **Slow start 30 s is requested by the guide but AWS documents that it cannot be combined with least outstanding requests.** In this milestone you try to set both, record the API's answer, then keep LOR as the default (Decision D7). The slow-start comparison runs in milestone 6.

Fargate task: Arm64, 0.5 vCPU, 1 GB, `assignPublicIp=ENABLED` in public subnets. Env: `READ_HOST` (proxy RO endpoint), `WRITE_HOST` (proxy default endpoint), `CACHE_HOST`, `ORIGIN_VERIFY` (from SSM Parameter Store via the task definition `secrets`), DB credentials from the Secrets Manager secret via `secrets` (`<secret-arn>:password::` and `:username::`).

#### What changes
| File | What changes |
|---|---|
| `src/catalog_api/config.py` | Env-driven settings (pydantic-settings or plain `os.environ`), no hardcoded hosts. |
| `src/catalog_api/db.py` | Two `psycopg_pool.ConnectionPool`s (read, write), `prepare_threshold=None`, `sslmode=require`. |
| `src/catalog_api/main.py` | The four endpoints, header middleware, origin check. |
| `Dockerfile` | Multi-stage, non-root, `linux/arm64`, `CMD uvicorn catalog_api.main:app --host 0.0.0.0 --port 8000`. |
| `scripts/ecs/taskdef.json` | Task definition. |

#### Implementation checklist
1. **ECR, cluster, log group, and the origin secret.** **Console path:** **Services → ECR → Repositories → Create repository** `saa-d3-p2/catalog-api`. **Services → ECS → Clusters → Create cluster** `saa-d3-p2-cluster`, **Infrastructure AWS Fargate**, **Monitoring → Use Container Insights** (optional here, on is fine). **Services → Systems Manager → Parameter Store → Create parameter → Name** `/saa-d3-p2/origin-verify` **→ Type SecureString → Value** (a random string you generate, never written in a file). **CLI path:**
   ```bash
   aws ecr create-repository --repository-name saa-d3-p2/catalog-api --tags Key=Project,Value=saa-d3-p2
   aws ecs create-cluster --cluster-name saa-d3-p2-cluster --settings name=containerInsights,value=enabled --tags key=Project,value=saa-d3-p2
   aws logs create-log-group --log-group-name /ecs/saa-d3-p2/catalog-api && aws logs put-retention-policy --log-group-name /ecs/saa-d3-p2/catalog-api --retention-in-days 7
   aws ssm put-parameter --name /saa-d3-p2/origin-verify --type SecureString --value "$(openssl rand -hex 24)" --tags Key=Project,Value=saa-d3-p2
   ```
2. **Build and push the Arm64 image.**
   ```bash
   export ECR=${ACCOUNT_ID}.dkr.ecr.ap-southeast-2.amazonaws.com
   aws ecr get-login-password | docker login --username AWS --password-stdin $ECR
   docker buildx build --platform linux/arm64 -t $ECR/saa-d3-p2/catalog-api:v1 --push .
   ```
3. **IAM roles** (same pattern as Project 1). Execution role `saa-d3-p2-exec-role` with `AmazonECSTaskExecutionRolePolicy` plus an inline policy allowing `secretsmanager:GetSecretValue` on `$SECRET_ARN` and `ssm:GetParameters` on `/saa-d3-p2/origin-verify`. Task role `saa-d3-p2-task-role` with `dynamodb:GetItem`, `dynamodb:BatchWriteItem`, `dynamodb:Query` on the table from milestone 8 (add it then). **Console path:** **IAM → Roles → Create role → AWS service → Elastic Container Service Task**. **CLI path:**
   ```bash
   aws iam create-role --role-name saa-d3-p2-exec-role --assume-role-policy-document \
     '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ecs-tasks.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
   aws iam attach-role-policy --role-name saa-d3-p2-exec-role --policy-arn arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy
   cat > /tmp/exec-extra.json <<EOF
   {"Version":"2012-10-17","Statement":[
     {"Effect":"Allow","Action":"secretsmanager:GetSecretValue","Resource":"${SECRET_ARN}"},
     {"Effect":"Allow","Action":"ssm:GetParameters","Resource":"arn:aws:ssm:ap-southeast-2:${ACCOUNT_ID}:parameter/saa-d3-p2/origin-verify"}]}
   EOF
   aws iam put-role-policy --role-name saa-d3-p2-exec-role --policy-name read-secrets --policy-document file:///tmp/exec-extra.json
   aws iam create-role --role-name saa-d3-p2-task-role --assume-role-policy-document \
     '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ecs-tasks.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
   ```
4. **Create the ALB, target group, and listener.** **Console path:** **Services → EC2 → Load Balancers → Create load balancer → Application Load Balancer → Name** `saa-d3-p2-alb` **→ Scheme Internet-facing → VPC** `saa-d3-p2-vpc` **→ Mappings** both public subnets **→ Security group** `saa-d3-p2-alb-sg` **→ Listeners → HTTP:80 → Create target group → Target type IP → Name** `saa-d3-p2-tg` **→ Protocol HTTP, Port 8000 → Health checks → Path** `/healthz` **→ Create.** Then **Target groups → saa-d3-p2-tg → Attributes → Edit →** **Load balancing algorithm** Least outstanding requests, **Deregistration delay** 30 seconds. **CLI path:**
   ```bash
   ALB_ARN=$(aws elbv2 create-load-balancer --name saa-d3-p2-alb --type application --scheme internet-facing \
     --subnets $PUB_A $PUB_B --security-groups $ALB_SG --tags Key=Project,Value=saa-d3-p2 --query "LoadBalancers[0].LoadBalancerArn" --output text)
   TG_ARN=$(aws elbv2 create-target-group --name saa-d3-p2-tg --protocol HTTP --port 8000 --vpc-id $VPC_ID --target-type ip \
     --health-check-path /healthz --health-check-interval-seconds 15 --healthy-threshold-count 2 --tags Key=Project,Value=saa-d3-p2 \
     --query "TargetGroups[0].TargetGroupArn" --output text)
   aws elbv2 modify-target-group-attributes --target-group-arn $TG_ARN --attributes \
     Key=load_balancing.algorithm.type,Value=least_outstanding_requests Key=deregistration_delay.timeout_seconds,Value=30
   aws elbv2 create-listener --load-balancer-arn $ALB_ARN --protocol HTTP --port 80 --default-actions Type=forward,TargetGroupArn=$TG_ARN
   # try slow start with LOR, expect an error, record the message in the README (Decision D7)
   aws elbv2 modify-target-group-attributes --target-group-arn $TG_ARN --attributes Key=slow_start.duration_seconds,Value=30
   ```
   If the last call unexpectedly succeeds, record that the combination was accepted and re-read the AWS docs (the documented behavior is that it is not supported).
5. **Register the task definition and create the service (2 tasks).** **Console path:** **Services → ECS → Task definitions → Create new task definition** (family `catalog-api`, **Linux/ARM64**, 0.5 vCPU, 1 GB, exec and task roles above, container port 8000, environment variables, **Secrets** from Secrets Manager and Parameter Store, awslogs), then **Clusters → saa-d3-p2-cluster → Services → Create → Desired tasks** 2 **→ Networking** public subnets, `saa-d3-p2-task-sg`, **Public IP** on **→ Load balancing → Application Load Balancer → Use an existing load balancer** `saa-d3-p2-alb`, listener 80, target group `saa-d3-p2-tg` **→ Health check grace period** 60 **→ Create.** **CLI path:**
   ```bash
   cat > /tmp/taskdef.json <<EOF
   {"family":"catalog-api","requiresCompatibilities":["FARGATE"],"networkMode":"awsvpc","cpu":"512","memory":"1024",
    "runtimePlatform":{"cpuArchitecture":"ARM64","operatingSystemFamily":"LINUX"},
    "executionRoleArn":"arn:aws:iam::${ACCOUNT_ID}:role/saa-d3-p2-exec-role","taskRoleArn":"arn:aws:iam::${ACCOUNT_ID}:role/saa-d3-p2-task-role",
    "containerDefinitions":[{"name":"api","image":"${ECR}/saa-d3-p2/catalog-api:v1","essential":true,"stopTimeout":30,
      "portMappings":[{"containerPort":8000,"protocol":"tcp"}],
      "environment":[{"name":"READ_HOST","value":"${PROXY_RO_ENDPOINT}"},{"name":"WRITE_HOST","value":"${PROXY_RW_ENDPOINT}"},
                     {"name":"CACHE_HOST","value":"${CACHE_ENDPOINT:-unset}"},{"name":"CACHE_ENABLED","value":"false"},{"name":"DB_NAME","value":"catalog"}],
      "secrets":[{"name":"DB_USER","valueFrom":"${SECRET_ARN}:username::"},{"name":"DB_PASSWORD","valueFrom":"${SECRET_ARN}:password::"},
                 {"name":"ORIGIN_VERIFY","valueFrom":"arn:aws:ssm:ap-southeast-2:${ACCOUNT_ID}:parameter/saa-d3-p2/origin-verify"}],
      "logConfiguration":{"logDriver":"awslogs","options":{"awslogs-group":"/ecs/saa-d3-p2/catalog-api","awslogs-region":"ap-southeast-2","awslogs-stream-prefix":"api"}}}],
    "tags":[{"key":"Project","value":"saa-d3-p2"}]}
   EOF
   aws ecs register-task-definition --cli-input-json file:///tmp/taskdef.json
   aws ecs create-service --cluster saa-d3-p2-cluster --service-name catalog-api --task-definition catalog-api --desired-count 2 --launch-type FARGATE \
     --network-configuration "awsvpcConfiguration={subnets=[$PUB_A,$PUB_B],securityGroups=[$TASK_SG],assignPublicIp=ENABLED}" \
     --load-balancers targetGroupArn=$TG_ARN,containerName=api,containerPort=8000 --health-check-grace-period-seconds 60 --tags key=Project,value=saa-d3-p2
   ```
6. **Verify.** Until milestone 7 the ALB is open on port 80, so you can test directly:
   ```bash
   ALB_DNS=$(aws elbv2 describe-load-balancers --load-balancer-arns $ALB_ARN --query "LoadBalancers[0].DNSName" --output text)
   aws elbv2 describe-target-health --target-group-arn $TG_ARN --query "TargetHealthDescriptions[].TargetHealth.State"   # expected: ["healthy","healthy"]
   curl -si -H "X-Origin-Verify: $(aws ssm get-parameter --name /saa-d3-p2/origin-verify --with-decryption --query Parameter.Value --output text)" http://$ALB_DNS/products/42 | head -20
   # expected: HTTP/1.1 200, X-Served-By: db, a JSON product. Without the header: 403.
   ```

**Cost trap (billable):** ALB (hourly plus capacity units), Fargate tasks, public IPv4 per task and for the ALB nodes. Keep 1 task when not scale-testing (`desired-count 1`, after the scaling target exists change min instead).

---

## Milestone 5: Add the cache with lazy loading

#### Why this matters, a concrete scenario
A popular tent's page is read 4,000 times a minute. Each read costs a database query of a few milliseconds, which adds up to constant CPU load on the reader. At the sale peak the reader's CPU saturates, and every page slows, including the pages nobody reads often. Serving the hot rows from memory removes most of those queries.

#### How it works
```
read(product 42):
  1. GET p:42 from Valkey
  2. hit  -> return, X-Served-By: cache
  3. miss -> read Aurora reader via proxy, SET p:42 value EX (45 + random 0..15), return, X-Served-By: db
write(product 42): UPDATE via writer, then DEL p:42
stampede guard (milestone 9): on miss, SET lock:p:42 NX EX 5; only the winner queries the DB, others sleep 50 ms and re-read the cache
```
TTL jitter spreads expirations so thousands of keys loaded in the same second do not all expire together. Hit ratio = hits / (hits + misses) counted in the API (export as counters in logs). The load generator uses a skewed popularity distribution (for example a Zipf-like mix where a few thousand products receive most reads).

Cache client: `redis.cluster.RedisCluster(host=..., port=6379, ssl=True)`. ElastiCache Serverless always uses TLS in transit, and advertises ports 6379 (primary) and 6380 (read). Both ports must be open in `cache-sg` (done in milestone 1).

#### What changes
| File | What changes |
|---|---|
| `src/catalog_api/cache.py` | `get_json`, `set_json(ttl=45+jitter)`, `delete`, lock helper, hit/miss counters. |
| `src/catalog_api/main.py` | Wire cache-aside, `CACHE_ENABLED` flag, delete-on-write. |
| `scripts/loadgen.py` | Async client (httpx), Zipf-like id selection, configurable concurrency, writes per-request latency and `X-Served-By` to a CSV. |
| `scripts/report.py` | p50, p95 by layer, hit ratio. |

#### Implementation checklist
1. **Create the cache.** **Console path:** **Services → ElastiCache → Valkey caches → Create cache → Deployment option Serverless → Name** `saa-d3-p2-cache` **→ Engine Valkey → Default settings off → Connectivity → VPC** `saa-d3-p2-vpc` **→ Subnets** both data subnets **→ Security groups** `saa-d3-p2-cache-sg` **→ Tags** `Project=saa-d3-p2` **→ Create.** (Console labels vary by console version.) **CLI path:**
   ```bash
   aws elasticache create-serverless-cache --serverless-cache-name saa-d3-p2-cache --engine valkey \
     --subnet-ids $DATA_A $DATA_B --security-group-ids $CACHE_SG --tags Key=Project,Value=saa-d3-p2
   until [ "$(aws elasticache describe-serverless-caches --serverless-cache-name saa-d3-p2-cache --query 'ServerlessCaches[0].Status' --output text)" = available ]; do sleep 15; done
   export CACHE_ENDPOINT=$(aws elasticache describe-serverless-caches --serverless-cache-name saa-d3-p2-cache --query "ServerlessCaches[0].Endpoint.Address" --output text)
   ```
2. **Deploy v2 of the image with `CACHE_HOST` and `CACHE_ENABLED=true`** (new task definition revision, then `aws ecs update-service --cluster saa-d3-p2-cluster --service catalog-api --task-definition catalog-api:<REV>`).
3. **Run the skewed load** from the box (same Region) at a modest rate, first with `CACHE_ENABLED=false`, then true. Record the application-layer hit ratio, and p50 and p95 for hits and for misses.
4. **Verify:**
   ```bash
   for i in 1 2; do curl -si -H "X-Origin-Verify: $SECRET" http://$ALB_DNS/products/42 | grep -i x-served-by; done
   # expected: first request X-Served-By: db, second X-Served-By: cache
   aws elasticache describe-serverless-caches --serverless-cache-name saa-d3-p2-cache --query "ServerlessCaches[0].[Status,Endpoint.Port,ReaderEndpoint.Port]"
   ```

**Cost trap (billable):** ElastiCache Serverless bills for stored data and request work (a minimum storage charge may apply, check the pricing page). Delete it at the end of each session.

---

## Milestone 6: Scale on request count and find the limit

#### Why this matters, a concrete scenario
A sale multiplies traffic ten-fold within minutes. Two fixed tasks hit 100 percent CPU, latency climbs from 40 ms to seconds, and the ALB returns 5xx. A CPU-based policy reacts only after the damage starts. Request count per target tracks load directly, per task, and is not distorted by other CPU consumers.

#### How it works
```
ALBRequestCountPerTarget = requests per target per minute (averaged over targets)
target value = 0.7 x (max sustained requests/minute one task serves with p95 inside budget)
   measured first: ramp a single task until p95 bends, say 1,500 req/min -> target ~ 1,050
ramp 20 -> 400 clients over 10 minutes
   count/target rises above 1,050 -> AAS adds tasks (cooldowns apply) -> per-target count falls -> p95 recovers
   load stops -> after sustained low, scale in to min 2
```
**Slow start comparison (Decision D7):** during one ramp use round robin + slow start 30 s, during another use LOR. Slow start gives new tasks a gradually increasing share of requests, which helps cold tasks whose connection pools and caches are empty. LOR spreads load by outstanding requests. Record p95 and 5xx for each. The two features are mutually exclusive on one target group.

#### What changes
| File | What changes |
|---|---|
| `scripts/ramp.py` | Ramps concurrency from 20 to 400 over 10 minutes, logs time series (clients, p95, errors). |
| `scripts/report.py` | Adds time series of task count (Container Insights `RunningTaskCount`), `HTTPCode_Target_5XX_Count`, `TargetResponseTime`. |
| `README.md` | Table: ramp results and the point where latency bends. |

#### Implementation checklist
1. **Register the scalable target and policy.** **Console path:** **Services → ECS → Clusters → saa-d3-p2-cluster → Services → catalog-api → Update service → Service auto scaling → Use Service Auto Scaling → Minimum 2, Maximum 8 → Scaling policy type Target tracking → Policy name** `alb-requests-per-target` **→ ECS service metric ALBRequestCountPerTarget → Target value** (computed) **→ Update.** **CLI path:**
   ```bash
   aws application-autoscaling register-scalable-target --service-namespace ecs --scalable-dimension ecs:service:DesiredCount \
     --resource-id service/saa-d3-p2-cluster/catalog-api --min-capacity 2 --max-capacity 8
   LABEL="${ALB_ARN#*loadbalancer/}/${TG_ARN##*:}"   # app/<alb>/<id>/targetgroup/<tg>/<id>
   cat > /tmp/reqpolicy.json <<EOF
   {"TargetValue": 1050, "ScaleOutCooldown": 60, "ScaleInCooldown": 300,
    "PredefinedMetricSpecification": {"PredefinedMetricType":"ALBRequestCountPerTarget","ResourceLabel":"${LABEL}"}}
   EOF
   aws application-autoscaling put-scaling-policy --policy-name alb-requests-per-target --service-namespace ecs \
     --scalable-dimension ecs:service:DesiredCount --resource-id service/saa-d3-p2-cluster/catalog-api \
     --policy-type TargetTrackingScaling --target-tracking-scaling-policy-configuration file:///tmp/reqpolicy.json
   ```
   The `1050` is an example. Compute yours from the single-task measurement (70 percent of the sustained per-task rate).
2. **Measure per-task capacity** first (desired 1, no policy or temporarily min 1), then run the ramp.
3. **Verify** (DoD):
   ```bash
   aws application-autoscaling describe-scaling-policies --service-namespace ecs \
     --query "ScalingPolicies[].TargetTrackingScalingPolicyConfiguration.PredefinedMetricSpecification.PredefinedMetricType"
   # expected: ["ALBRequestCountPerTarget"]
   aws ecs describe-services --cluster saa-d3-p2-cluster --services catalog-api --query "services[0].[runningCount,desiredCount]"
   # expected during the ramp: running goes from 2 to more than 4, then back to 2 after the load stops
   ```
4. If p95 exceeds 100 ms, lower the target value and rerun. Note the load generator must run from the box (Sydney) so network distance does not pollute the p95.

**Cost trap (billable):** up to 8 tasks. Set the service back to a floor of 1 outside tests, or delete the service at session end.

---

## Milestone 7: Put CloudFront in front

#### Why this matters, a concrete scenario
A customer in Frankfurt loads a product page. Each request crosses the world to Sydney (round trip of the order of a few hundred milliseconds before any processing), so a page with several calls takes seconds. A competitor scrapes the ALB's DNS name directly, bypassing the cache and any WAF you add later, and takes down the API. CloudFront answers popular pages near the viewer, and an origin that accepts only CloudFront cannot be bypassed.

#### How it works
```
viewer -> nearest edge -> [cache hit, 60 s TTL]  -> response (X-Cache: Hit from cloudfront)
                       -> [miss] -> ALB (HTTP :80, header X-Origin-Verify: <secret>) -> task -> response, cached for 60 s
Behaviors:  /products and /products/* : custom cache policy (min=default=max TTL 60 s, query string "category" in the key, no cookies, no headers)
            default (*)               : managed CachingDisabled policy
Origin lock: ALB security group allows port 80 only from prefix list com.amazonaws.global.cloudfront.origin-facing (counts as 55 of the default 60 rules, so give the ALB its own SG)
direct curl to the ALB DNS name -> no matching SG rule -> times out
```
Note the guide's `/products/*` pattern does not match `GET /products?category=...` (path `/products`). Decision D8 adds both patterns. Methods: allow all seven methods on the behaviors so `PUT /products/{id}/price` can pass through CloudFront. Only GET and HEAD are cached.

HTTP between CloudFront and the ALB inside AWS is accepted for the lab. A production origin uses HTTPS with a certificate (ACM in the ALB's Region) and a custom domain. Risk R6.

#### What changes
| File | What changes |
|---|---|
| `scripts/cloudfront/cache-policy.json`, `distribution.json` | Config documents for the CLI path. |
| `scripts/latency_probe.py` | Short script: 50 requests to CloudFront and prints p50, p95, and `X-Cache` counts. Runs on your machine, on the box, and in CloudShell in `eu-west-1`. |
| `README.md` | "Edge" table: latency from three locations, CloudFront hit ratio. |

#### Implementation checklist
1. **Create the cache policy.** **Console path:** **Services → CloudFront → Policies → Cache → Create cache policy → Name** `saa-d3-p2-products-60s` **→ TTL settings: Minimum 60, Maximum 60, Default 60 seconds → Cache key settings → Headers None → Query strings Include the following → category → Cookies None → Create.** **CLI path:**
   ```bash
   cat > /tmp/cache-policy.json <<'EOF'
   {"Name":"saa-d3-p2-products-60s","MinTTL":60,"DefaultTTL":60,"MaxTTL":60,
    "ParametersInCacheKeyAndForwardedToOrigin":{"EnableAcceptEncodingGzip":true,"EnableAcceptEncodingBrotli":true,
      "HeadersConfig":{"HeaderBehavior":"none"},"CookiesConfig":{"CookieBehavior":"none"},
      "QueryStringsConfig":{"QueryStringBehavior":"whitelist","QueryStrings":{"Quantity":1,"Items":["category"]}}}}
   EOF
   CP_ID=$(aws cloudfront create-cache-policy --cache-policy-config file:///tmp/cache-policy.json --query CachePolicy.Id --output text)
   ```
2. **Create the distribution** with the ALB as a custom HTTP origin, the custom header, two cache behaviors using `$CP_ID`, and the default behavior using the managed CachingDisabled policy (id `4135ea2d-6df8-44a3-9df3-4b5a84be39ad`). **Console path:** **Services → CloudFront → Distributions → Create distribution → Origin domain** the ALB DNS name **→ Protocol HTTP only, HTTP port 80 → Add custom header** `X-Origin-Verify` = the secret **→ Default cache behavior → Viewer protocol policy Redirect HTTP to HTTPS → Allowed HTTP methods GET, HEAD, OPTIONS, PUT, POST, PATCH, DELETE → Cache policy CachingDisabled → Create distribution**, then **Behaviors → Create behavior** twice (`/products` and `/products/*`) with cache policy `saa-d3-p2-products-60s`, same methods. **CLI path:**
   ```bash
   SECRET=$(aws ssm get-parameter --name /saa-d3-p2/origin-verify --with-decryption --query Parameter.Value --output text)
   METHODS='"AllowedMethods":{"Quantity":7,"Items":["GET","HEAD","OPTIONS","PUT","POST","PATCH","DELETE"],"CachedMethods":{"Quantity":2,"Items":["GET","HEAD"]}}'
   cat > scripts/cloudfront/distribution-with-tags.json <<EOF
   {"DistributionConfig":{"CallerReference":"saa-d3-p2-$(date +%s)","Comment":"saa-d3-p2","Enabled":true,
     "Origins":{"Quantity":1,"Items":[{"Id":"alb","DomainName":"${ALB_DNS}",
       "CustomHeaders":{"Quantity":1,"Items":[{"HeaderName":"X-Origin-Verify","HeaderValue":"${SECRET}"}]},
       "CustomOriginConfig":{"HTTPPort":80,"HTTPSPort":443,"OriginProtocolPolicy":"http-only"}}]},
     "DefaultCacheBehavior":{"TargetOriginId":"alb","ViewerProtocolPolicy":"redirect-to-https",
       "CachePolicyId":"4135ea2d-6df8-44a3-9df3-4b5a84be39ad",${METHODS}},
     "CacheBehaviors":{"Quantity":2,"Items":[
       {"PathPattern":"/products","TargetOriginId":"alb","ViewerProtocolPolicy":"redirect-to-https","CachePolicyId":"${CP_ID}",${METHODS}},
       {"PathPattern":"/products/*","TargetOriginId":"alb","ViewerProtocolPolicy":"redirect-to-https","CachePolicyId":"${CP_ID}",${METHODS}}]}},
    "Tags":{"Items":[{"Key":"Project","Value":"saa-d3-p2"}]}}
   EOF
   aws cloudfront create-distribution-with-tags --distribution-config-with-tags file://scripts/cloudfront/distribution-with-tags.json \
     --query "Distribution.[Id,DomainName]" --output text
   aws cloudfront wait distribution-deployed --id <DIST_ID>
   ```
   The secret header value is read from SSM at run time and lands in the generated JSON, so add `scripts/cloudfront/distribution-with-tags.json` to `.gitignore` and delete it after the call.
3. **Lock the origin.** **Console path:** **Services → VPC → Managed prefix lists** to confirm `com.amazonaws.global.cloudfront.origin-facing` exists in the Region, then **EC2 → Security groups → saa-d3-p2-alb-sg → Edit inbound rules → delete** the `0.0.0.0/0` rule **→ Add rule → Type HTTP → Source** the prefix list. **CLI path:**
   ```bash
   PL=$(aws ec2 describe-managed-prefix-lists --filters Name=prefix-list-name,Values=com.amazonaws.global.cloudfront.origin-facing --query "PrefixLists[0].PrefixListId" --output text)
   aws ec2 revoke-security-group-ingress --group-id $ALB_SG --protocol tcp --port 80 --cidr 0.0.0.0/0
   aws ec2 authorize-security-group-ingress --group-id $ALB_SG --ip-permissions "IpProtocol=tcp,FromPort=80,ToPort=80,PrefixListIds=[{PrefixListId=$PL}]"
   ```
4. **Verify** (DoD):
   ```bash
   DOMAIN=$(aws cloudfront get-distribution --id <DIST_ID> --query Distribution.DomainName --output text)
   curl -sI https://$DOMAIN/products/42 | grep -i x-cache ; curl -sI https://$DOMAIN/products/42 | grep -i x-cache
   # expected: Miss from cloudfront (or RefreshHit), then Hit from cloudfront
   curl -m 10 -sI http://$ALB_DNS/products/42 ; echo "exit=$?"
   # expected: timeout (exit 28), the direct request cannot reach the ALB
   ```
5. **Measure distance.** Run `latency_probe.py` three ways: from the box, from your machine, and from **AWS CloudShell** (console: click the **CloudShell** icon after switching the Region selector to `eu-west-1`). CLI alternative: a small instance in `eu-west-1` (adds a resource and a teardown there). Record p50 and p95 for the CloudFront URL, and for comparison the origin round trip (from the box only, through a temporary SG rule, see milestone 9).
6. **Price-update visibility:** `scripts/poll_price.py` calls `PUT /products/42/price` through CloudFront, then polls `GET /products/42` every second until the new price appears, and prints seconds. Expected at most 60 s (DoD).

**Cost trap:** CloudFront has a monthly free allowance, so this is low. An abandoned distribution is free to leave but must be disabled before deletion, and wait for deployment.

---

## Milestone 8: Compare Aurora and DynamoDB for the same lookup

#### Why this matters, a concrete scenario
A teammate says "DynamoDB is faster and cheaper, just use it". Another says "Aurora is fine". Without numbers the decision is an argument. For a lookup by key, both answer in single-digit milliseconds, so the real differences are in access patterns (the category query), how cost scales (capacity units vs ACU-hours), and operations.

#### How it works
```
DynamoDB table: on-demand, partition key product_id (N), item ~1 KB
   eventually consistent read of an item up to 4 KB = 0.5 RCU, strongly consistent = 1 RCU
   category query needs a GSI (category as key) or a scan
API switch: BYID_BACKEND=aurora | dynamodb   (with CACHE_ENABLED false, then true)
measure: p50, p95, RCUs consumed (ReturnConsumedCapacity=TOTAL, or CloudWatch ConsumedReadCapacityUnits), Aurora ACU-hours over the same window (ServerlessDatabaseCapacity x time)
```
Decision record (half a page): store for by-id, store for category, why, and what would change the answer (for example the need for transactions across tables, or unpredictable key access).

#### What changes
| File | What changes |
|---|---|
| `scripts/load_dynamodb.py` | `BatchWriteItem` of the 120,000 products (25 per batch). |
| `src/catalog_api/ddb.py` | `get_product(id)` with `ReturnConsumedCapacity`. |
| `src/catalog_api/main.py` | `BYID_BACKEND` switch. |
| `README.md` | "Decision record: Aurora vs DynamoDB" with the measured table. |
| IAM | Task role gains DynamoDB access scoped to the table ARN. |

#### Implementation checklist
1. **Create the table.** **Console path:** **Services → DynamoDB → Tables → Create table → Table name** `saa-d3-p2-products` **→ Partition key** `product_id` (Number) **→ Table settings Customize → Capacity mode On-demand → Tags** `Project=saa-d3-p2` **→ Create table.** **CLI path:**
   ```bash
   aws dynamodb create-table --table-name saa-d3-p2-products --attribute-definitions AttributeName=product_id,AttributeType=N \
     --key-schema AttributeName=product_id,KeyType=HASH --billing-mode PAY_PER_REQUEST --tags Key=Project,Value=saa-d3-p2
   aws dynamodb wait table-exists --table-name saa-d3-p2-products
   ```
2. **Grant the task role access** (least privilege):
   ```bash
   cat > /tmp/ddb-policy.json <<EOF
   {"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["dynamodb:GetItem","dynamodb:Query","dynamodb:BatchGetItem"],
     "Resource":["arn:aws:dynamodb:ap-southeast-2:${ACCOUNT_ID}:table/saa-d3-p2-products","arn:aws:dynamodb:ap-southeast-2:${ACCOUNT_ID}:table/saa-d3-p2-products/index/*"]}]}
   EOF
   aws iam put-role-policy --role-name saa-d3-p2-task-role --policy-name ddb-read --policy-document file:///tmp/ddb-policy.json
   ```
   The load script runs from your CLI credentials, so it needs no task-role write access.
3. **Load the data** with `scripts/load_dynamodb.py` (run from your machine or the box). Optionally add a GSI on `category` for the category comparison.
4. **Run the generator against both back ends** (cache off, then on). Collect RCUs and ACU-hours:
   ```bash
   aws cloudwatch get-metric-statistics --namespace AWS/DynamoDB --metric-name ConsumedReadCapacityUnits --dimensions Name=TableName,Value=saa-d3-p2-products \
     --start-time <START> --end-time <END> --period 60 --statistics Sum
   aws cloudwatch get-metric-statistics --namespace AWS/RDS --metric-name ServerlessDatabaseCapacity --dimensions Name=DBInstanceIdentifier,Value=saa-d3-p2-reader \
     --start-time <START> --end-time <END> --period 60 --statistics Average
   ```
   ACU-hours = sum of (average ACUs x period in hours) over the window.
5. Write the decision record in the README.
6. **Verify:** `aws dynamodb describe-table --table-name saa-d3-p2-products --query "Table.[ItemCount,BillingModeSummary.BillingMode]"` (item count updates about every 6 hours, so also use `--select COUNT` on a scan if you need it immediately; a scan consumes RCUs, so do it once).

**Cost trap:** on-demand DynamoDB charges per request. A loop that scans the table repeatedly costs. Delete the table at teardown.

---

## Milestone 9: Test failure and protect the database

#### Why this matters, a concrete scenario
The cache restarts during a sale. Ten thousand requests in the same second miss together and all go to the database. Connections and CPU spike, the database slows, every miss takes longer, more requests pile up, and the system tips over (a cache stampede). Separately, a failover that used to cause several minutes of errors should now cause seconds, and you need numbers to prove it.

#### How it works
```
Cold cache test:  flush keys during steady load -> watch DB CPU and connections spike (before)
Fix 1: TTL jitter                 -> keys expire gradually
Fix 2: per-key lock (SET NX EX 5) -> one request refills a key, others wait 50 ms and re-read
Failover test:    aws rds failover-db-cluster during load
   with proxy   : clients keep their connection to the proxy, proxy reconnects to the promoted instance, errors are brief
   without proxy: pool connections break, DNS has to flip to the new writer, errors last longer
Task failure:     stop one task, ALB stops sending to it (health check / deregistration), ECS starts a replacement
```
To make the database visible, the failover test runs with `CACHE_ENABLED=false` for reads and sends writes (`PUT price`) in the mix. It runs from the box straight to the ALB (bypassing CloudFront and its cache), so a temporary SG rule lets `box-sg` reach `alb-sg` on port 80, and requests carry the secret header. Remove the rule afterwards.

"Without RDS Proxy" is a task configuration switch (`DB_MODE=direct`) pointing `READ_HOST` and `WRITE_HOST` at the cluster reader and cluster endpoints, with a temporary rule from `task-sg` to `aurora-sg`. Remove that rule afterwards.

#### What changes
| File | What changes |
|---|---|
| `src/catalog_api/cache.py` | Per-key lock helper and wait-and-retry. |
| `src/catalog_api/main.py` | `ENABLE_ADMIN` flag and `POST /admin/flush` protected by a separate token (disabled by default). |
| `scripts/failover_test.py` | Sends mixed load at a fixed rate, logs each failure with time, calls `rds.failover_db_cluster`, prints error count and seconds of failure. |
| `README.md` | Table: stampede before/after, failover errors with proxy vs direct. |

#### Implementation checklist
1. **Stampede test.** Steady load, call the admin flush, record Aurora `CPUUtilization` and `DatabaseConnections` peaks. Then add the lock, rerun. (No new resource.)
2. **Temporary rules** (remove at the end of the milestone). **Console path:** **EC2 → Security Groups → saa-d3-p2-alb-sg → Edit inbound rules → Add rule → HTTP → Source** `saa-d3-p2-box-sg`; same on `aurora-sg` with source `task-sg` port 5432. **CLI path:**
   ```bash
   aws ec2 authorize-security-group-ingress --group-id $ALB_SG --protocol tcp --port 80 --source-group $BOX_SG
   aws ec2 authorize-security-group-ingress --group-id $AURORA_SG --protocol tcp --port 5432 --source-group $TASK_SG   # direct mode only
   ```
3. **Failover under load**, once with the proxy, once direct:
   ```bash
   aws rds failover-db-cluster --db-cluster-identifier saa-d3-p2-aurora --target-db-instance-identifier saa-d3-p2-reader
   aws rds describe-db-clusters --db-cluster-identifier saa-d3-p2-aurora --query "DBClusters[0].DBClusterMembers[].[DBInstanceIdentifier,IsClusterWriter]"
   # expected afterwards: saa-d3-p2-reader is now the writer
   ```
   Fail back (or leave the roles swapped and note it) before the next run. Wait for both instances to be `available`.
4. **Stop a task:** **Console path:** **ECS → Clusters → saa-d3-p2-cluster → Tasks → select → Stop.** **CLI path:**
   ```bash
   T=$(aws ecs list-tasks --cluster saa-d3-p2-cluster --service-name catalog-api --query "taskArns[0]" --output text)
   aws ecs stop-task --cluster saa-d3-p2-cluster --task $T --reason "saa-d3-p2 failure test"
   aws elbv2 describe-target-health --target-group-arn $TG_ARN --query "TargetHealthDescriptions[].TargetHealth.State"
   ```
   Expected: the stopped target drains (30 s deregistration delay) and ECS registers a replacement until the count returns to the desired value.
5. **Remove the temporary rules** (`revoke-security-group-ingress` with the same arguments) and the box rules on `aurora-sg` and `proxy-sg`. Verify with `aws ec2 describe-security-groups --group-ids $AURORA_SG --query "SecurityGroups[0].IpPermissions[].UserIdGroupPairs[].GroupId"` that only `proxy-sg` remains.
6. **Verify (DoD):** the README records failed-request counts with and without the proxy, and a failover completed during load.

---

## Milestone 10: Codify and tear down

#### Why this matters, a concrete scenario
Rebuilding this by hand takes an evening, and you will forget the endpoint association on the route table or the prefix list rule. The data tier is also the expensive part: with separate stacks you can destroy `data` after each session while keeping `network` and the ECR image, and rebuild in minutes.

#### How it works
```
cdk deploy network   -> VPC, subnets, route tables, endpoint, SGs
cdk deploy data      -> Aurora (writer+reader), proxy + RO endpoint, ElastiCache Serverless, DynamoDB
cdk deploy service   -> ECR ref, cluster, task def, ALB, TG, service, scaling target + policy
cdk deploy edge      -> cache policy, CloudFront distribution, ALB SG prefix list rule
Destroy in reverse order: edge, service, data, network
```
CDK notes: L2 constructs exist for each piece (`ec2.Vpc` with `nat_gateways=0` and subnet types PUBLIC and PRIVATE_ISOLATED, `rds.DatabaseCluster` with `serverless_v2_*` and `writer`/`readers`, `rds.DatabaseProxy` with `add_proxy_endpoint`-style CFN for the RO endpoint (an L1 `CfnDBProxyEndpoint` may be needed), `elasticache.CfnServerlessCache`, `cloudfront.Distribution` with `HttpOrigin(custom_headers=...)`). Pass the secret header value through SSM, not as a literal in the stack.

#### What changes
| File | What changes |
|---|---|
| `infra/app.py`, `infra/stacks/{network,data,service,edge}_stack.py` | The four stacks, all tagged `Project=saa-d3-p2`. |
| `README.md` | Build, destroy, and the final measurements and decision record. |

#### Implementation checklist
1. First delete the hand-made resources (section 5), because CDK cannot adopt resources with the same names.
2. **Bootstrap once:** `cd infra && uv run cdk bootstrap aws://${ACCOUNT_ID}/ap-southeast-2` (no console wizard, inspect **Services → CloudFormation → Stacks → CDKToolkit**). If you bootstrapped in Project 1, skip it.
3. **Deploy** `uv run cdk deploy --all --require-approval never`, then run a short load (Milestone 5 style) to prove the rebuilt stack works.
4. **Destroy in order:** `uv run cdk destroy edge service data network --force`. CloudFront must be disabled and fully deployed before deletion, which CDK handles, but allow several minutes.
5. **Verify:**
   ```bash
   aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=saa-d3-p2 --region ap-southeast-2 --query "ResourceTagMappingList[].ResourceARN"
   aws cloudfront list-distributions --query "DistributionList.Items[].[Id,Comment,Status]"   # CloudFront tags are global, check by comment or tag
   aws rds describe-db-clusters --query "DBClusters[].DBClusterIdentifier"; aws rds describe-db-proxies --query "DBProxies[].DBProxyName"
   aws elasticache describe-serverless-caches --query "ServerlessCaches[].ServerlessCacheName"; aws elbv2 describe-load-balancers --query "LoadBalancers[].LoadBalancerName"
   ```
   Expected: nothing belonging to this project (the tag query is regional, so also check CloudFront separately).

---

## 4. Definition of done (checkable)

| # | Check | Command | Expected |
|---|---|---|---|
| 1 | Network | `aws ec2 describe-route-tables --filters Name=vpc-id,Values=$VPC_ID` | `0.0.0.0/0 -> igw` only in public tables, data tables have only local and the S3 prefix-list route |
| 2 | Data tier | `aws rds describe-db-clusters --db-cluster-identifier saa-d3-p2-aurora`, `aws rds describe-db-proxy-endpoints --db-proxy-name saa-d3-p2-proxy` | writer and reader in different AZs, `StorageEncrypted` true, a `READ_ONLY` proxy endpoint. 300 client connections show far fewer DB connections via the proxy |
| 3 | CloudFront hit | `curl -sI https://DISTRIBUTION/products/42` twice | second response has `X-Cache: Hit from cloudfront`. README holds CloudFront, app cache, and DB hit/miss counts for one run |
| 4 | Latency | `uv run python scripts/report.py` | p95 under 100 ms from the same Region with warm caches, and a recorded figure from a second location |
| 5 | Freshness | `scripts/poll_price.py` | price update visible within 60 s |
| 6 | Scaling | `aws application-autoscaling describe-scaling-policies --service-namespace ecs` and the ramp log | policy on `ALBRequestCountPerTarget`, tasks rise from 2 to more than 4 and return to 2 |
| 7 | Origin lock | `curl -m 10 http://$ALB_DNS/products/42` vs `curl https://$DOMAIN/products/42` | direct request times out or is rejected, CloudFront request succeeds |
| 8 | Failover | `scripts/failover_test.py` output | a recorded count of failed requests, README compares with and without RDS Proxy |
| 9 | Decision record and tests | README, `uv run pytest` (if D6 = yes) | Aurora vs DynamoDB compared with measured p95 and consumed capacity. Tests pass |
| 10 | Teardown | `aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=saa-d3-p2 --region ap-southeast-2` | nothing that bills, and no tagged CloudFront distribution remains |

---

## 5. Cost and teardown

### Expected spend
A few focused sessions of 2 to 3 hours with the stack destroyed in between should cost a modest number of US dollars, dominated by the Aurora instances, the proxy, and the cache. A week left running costs far more. I have not put dollar figures here because prices change. During the build, record the pricing-page values (Aurora ACU-hour, RDS Proxy ACU-hour, ElastiCache Serverless storage and ECPU, ALB hour and LCU, Fargate vCPU and GB, public IPv4 hour) and the date in the README, and compute the monthly cost per layer from them.

### Cost traps

| Trap | Why | Guard |
|---|---|---|
| **Aurora Serverless v2 x2** (expensive) | Billed per ACU-hour at minimum capacity even when idle | Keep min 0.5 ACU, delete or destroy `data` each session |
| **RDS Proxy** (expensive) | Billed per ACU-hour of the DB behind it, 10-minute minimum after a billable change | Delete after each session |
| **ElastiCache Serverless** (expensive) | Stored data and request work, possible minimum | Delete after each session |
| ALB | Hourly + capacity units, public IPv4 | Delete after each session |
| Fargate tasks + public IPv4 | Per second each | Floor of 1 task outside tests, delete service at session end |
| Load box (EC2) | Hourly | Stop or terminate at session end |
| NAT gateway (NOT used) | About US$0.059 per hour and per GB in Sydney per the guide, about US$1.40 per day before data | Do not add. If you want private tasks, compare against interface endpoints (about US$0.013 per endpoint per AZ-hour when the guide was checked) in the README |
| Global Accelerator (NOT used) | Fixed hourly fee | Not part of this project |
| Security group rules | The CloudFront prefix list counts as 55 of the default 60 rules per group | Dedicated ALB SG. The temporary box rule in milestone 9 adds one more, 56 of 60, which still fits |
| CloudFront | Monthly free allowance, small cost beyond | Disable and delete at the end |

### Full teardown (order: edge, service, data, network, then the rest)

**Console path:**
1. **CloudFront → Distributions → saa-d3-p2 → Disable**, wait for **Deployed**, then **Delete**. **Policies → Cache → saa-d3-p2-products-60s → Delete.**
2. **ECS → Clusters → saa-d3-p2-cluster → Services → catalog-api → Delete service** (Force delete), then **Delete cluster.** **EC2 → Load Balancers → saa-d3-p2-alb → Delete**, then **Target Groups → saa-d3-p2-tg → Delete.**
3. **ElastiCache → Valkey caches → saa-d3-p2-cache → Delete.**
4. **Aurora and RDS → Proxies → saa-d3-p2-proxy → Proxy endpoints → delete saa-d3-p2-proxy-ro**, then **Delete proxy.**
5. **Aurora and RDS → Databases → delete `saa-d3-p2-reader`, then `saa-d3-p2-writer`, then the cluster** (untick final snapshot for the lab). **Subnet groups → delete `saa-d3-p2-data`.**
6. **DynamoDB → Tables → saa-d3-p2-products → Delete.**
7. **EC2 → Instances → saa-d3-p2-box → Terminate.**
8. **VPC → Endpoints → delete the S3 endpoint**, **Security groups → delete the six SGs** (delete rules that reference each other first), **Route tables → delete the two**, **Internet gateways → Detach, Delete**, **Subnets → delete four**, **Your VPCs → delete.**
9. **ECR → delete `saa-d3-p2/catalog-api`**, **CloudWatch → Log groups → delete `/ecs/saa-d3-p2/catalog-api`**, **Systems Manager → Parameter Store → delete `/saa-d3-p2/origin-verify`**, **IAM → delete roles `saa-d3-p2-exec-role`, `saa-d3-p2-task-role`, `saa-d3-p2-proxy-role`, `saa-d3-p2-box-role` (and the instance profile).**

**CLI path:**
```bash
# edge: disable, wait, delete (Boto3 handles the ETag)
python3 - <<'EOF'
import boto3, time
cf = boto3.client("cloudfront"); DIST = "<DIST_ID>"
r = cf.get_distribution_config(Id=DIST); cfg, etag = r["DistributionConfig"], r["ETag"]
cfg["Enabled"] = False
etag = cf.update_distribution(Id=DIST, DistributionConfig=cfg, IfMatch=etag)["ETag"]
cf.get_waiter("distribution_deployed").wait(Id=DIST)
etag = cf.get_distribution(Id=DIST)["ETag"]
cf.delete_distribution(Id=DIST, IfMatch=etag)
EOF
aws cloudfront delete-cache-policy --id $CP_ID --if-match $(aws cloudfront get-cache-policy --id $CP_ID --query ETag --output text)
# service
aws application-autoscaling delete-scaling-policy --service-namespace ecs --scalable-dimension ecs:service:DesiredCount --resource-id service/saa-d3-p2-cluster/catalog-api --policy-name alb-requests-per-target
aws application-autoscaling deregister-scalable-target --service-namespace ecs --scalable-dimension ecs:service:DesiredCount --resource-id service/saa-d3-p2-cluster/catalog-api
aws ecs update-service --cluster saa-d3-p2-cluster --service catalog-api --desired-count 0
aws ecs delete-service --cluster saa-d3-p2-cluster --service catalog-api --force ; aws ecs delete-cluster --cluster saa-d3-p2-cluster
aws elbv2 delete-load-balancer --load-balancer-arn $ALB_ARN ; sleep 60 ; aws elbv2 delete-target-group --target-group-arn $TG_ARN
# data
aws elasticache delete-serverless-cache --serverless-cache-name saa-d3-p2-cache
aws rds delete-db-proxy-endpoint --db-proxy-endpoint-name saa-d3-p2-proxy-ro ; aws rds delete-db-proxy --db-proxy-name saa-d3-p2-proxy
aws rds delete-db-instance --db-instance-identifier saa-d3-p2-reader ; aws rds delete-db-instance --db-instance-identifier saa-d3-p2-writer
aws rds wait db-instance-deleted --db-instance-identifier saa-d3-p2-reader ; aws rds wait db-instance-deleted --db-instance-identifier saa-d3-p2-writer
aws rds delete-db-cluster --db-cluster-identifier saa-d3-p2-aurora --skip-final-snapshot
aws rds delete-db-subnet-group --db-subnet-group-name saa-d3-p2-data      # after the cluster is gone
aws dynamodb delete-table --table-name saa-d3-p2-products
# box, ECR, logs, params, roles
aws ec2 terminate-instances --instance-ids $BOX_ID ; aws ec2 wait instance-terminated --instance-ids $BOX_ID
aws ecr delete-repository --repository-name saa-d3-p2/catalog-api --force
aws logs delete-log-group --log-group-name /ecs/saa-d3-p2/catalog-api ; aws ssm delete-parameter --name /saa-d3-p2/origin-verify
# network (after the proxy, cache, ALB, tasks and instances are gone, ENIs must be released)
aws ec2 delete-vpc-endpoints --vpc-endpoint-ids $(aws ec2 describe-vpc-endpoints --filters Name=vpc-id,Values=$VPC_ID --query "VpcEndpoints[].VpcEndpointId" --output text)
for sg in $ALB_SG $TASK_SG $PROXY_SG $AURORA_SG $CACHE_SG $BOX_SG; do
  aws ec2 revoke-security-group-ingress --group-id $sg --security-group-rule-ids $(aws ec2 describe-security-group-rules --filters Name=group-id,Values=$sg --query "SecurityGroupRules[?!IsEgress].SecurityGroupRuleId" --output text) 2>/dev/null
done
for sg in $ALB_SG $TASK_SG $PROXY_SG $AURORA_SG $CACHE_SG $BOX_SG; do aws ec2 delete-security-group --group-id $sg; done
aws ec2 detach-internet-gateway --internet-gateway-id $IGW --vpc-id $VPC_ID ; aws ec2 delete-internet-gateway --internet-gateway-id $IGW
for s in $PUB_A $PUB_B $DATA_A $DATA_B; do aws ec2 delete-subnet --subnet-id $s; done
for rt in $PUB_RT $DATA_RT; do aws ec2 delete-route-table --route-table-id $rt; done
aws ec2 delete-vpc --vpc-id $VPC_ID
# IAM roles: detach managed policies, delete inline policies, remove the instance profile, then delete each role
```
The master-user secret created by `--manage-master-user-password` is removed with the cluster. If a delete fails with "dependency", the usual causes are an ENI still attached (wait a few minutes after deleting the proxy, cache, and ALB) or a security group still referenced by another.

### After every session checklist
- [ ] Aurora instances deleted (or the `data` stack destroyed). If you keep them overnight, accept the ACU-hours.
- [ ] RDS Proxy and its endpoint deleted.
- [ ] ElastiCache Serverless cache deleted.
- [ ] ALB deleted, Fargate service at 0 or deleted.
- [ ] Load box terminated.
- [ ] Temporary SG rules (box to ALB, task to Aurora, box to Aurora/proxy) removed.
- [ ] DynamoDB table deleted unless comparing again tomorrow.
- [ ] Budget alert inbox checked. Tag query run.

---

## 6. Exam tie-in

### When to choose it over its nearest alternative

| Service | Choose it when | Nearest alternative and why it loses here |
|---|---|---|
| Aurora PostgreSQL | Relational catalog, fast failover, up to 15 readers, shared storage | RDS PostgreSQL Multi-AZ: standby is not readable (classic Multi-AZ instance) and failover is slower. Aurora readers are failover targets and serve reads |
| Aurora Serverless v2 | Spiky or unpredictable load, no instance sizing | Provisioned Aurora: cheaper at steady high load, needs sizing |
| Read replica / Aurora reader | Scale reads, place data near readers | Multi-AZ standby alone: availability, not read scaling |
| RDS Proxy | Many short-lived connections (Lambda, scaling containers), faster failover | App-side pool only: multiplies connections with task count. Increasing instance size just buys more connection slots |
| ElastiCache for Valkey/Redis | Rich data types, TTLs, persistence options, replication | Memcached: simple multi-threaded cache, no replication or persistence. DAX: only for DynamoDB and read-through caching of DynamoDB |
| Lazy loading + TTL | Read-heavy data, tolerates bounded staleness | Write-through: always fresh but writes everything, including unread data |
| DynamoDB | Key-value at huge scale, single-digit ms, no capacity planning | Aurora: better for joins, ad hoc queries, transactions across tables |
| ALB | HTTP routing, WebSockets, Lambda targets, WAF | NLB: TCP/UDP, static IPs, extreme performance. ALB has no static IP |
| CloudFront | Cache HTTP content near users, protect origin, TLS at edge | Global Accelerator: TCP/UDP acceleration over AWS backbone, no caching, fixed hourly fee, static anycast IPs |
| S3 gateway endpoint | Private, free S3 access from a VPC | NAT gateway: hourly + per GB, interface endpoints bill per AZ per hour |
| Fargate | No servers, per-task sizing | EC2 ASG: cheaper at steady high load, patching. Lambda: scale to zero but connection/cold-start considerations here |
| Application Auto Scaling target tracking on `ALBRequestCountPerTarget` | Web tier behind an ALB | CPU: not proportional if requests are I/O-bound |

### Exam-style scenarios this project makes concrete

1. *"Reads are slow and database CPU is high on a read-heavy catalog."* Read replicas plus a cache (ElastiCache lazy loading), and CloudFront for cacheable pages.
2. *"The application must survive a database failover with minimal disruption."* Aurora with a reader in another AZ plus RDS Proxy, which holds client connections through the failover.
3. *"Lambda or autoscaling instances exhaust database connections."* RDS Proxy.
4. *"Restrict access to the origin so users cannot bypass the CDN."* Security group with the CloudFront managed prefix list, plus a secret custom header, and optionally WAF on CloudFront.
5. *"Choose between Aurora and DynamoDB for a product catalog."* By-id lookups fit DynamoDB, category queries and transactions fit Aurora (or a GSI). You measured p95 and consumed capacity.

---

## 7. Risks and unverified items

| # | Item | Status |
|---|---|---|
| R1 | **Slow start vs least outstanding requests** | AWS docs state LOR cannot be used with slow start mode (and weighted random also cannot). The guide lists both in the ALB row. The plan tries both, records the API response, and compares round robin + slow start with LOR in milestone 6. |
| R2 | **Staleness across layers** | The guide says each layer uses 30 to 60 s and delete-on-write is a bonus. Layers stack, so without invalidation worst-case staleness could approach 120 s. The plan makes delete-on-write required. A residual race remains: a read through the reader just after a write could re-cache the old price if replica lag is nonzero. Measured via `AuroraReplicaLag`. |
| R3 | **Behavior path patterns** | `/products/*` does not match `/products?category=`. The plan adds `/products` (D8). |
| R4 | **psycopg prepared statements and proxy pinning** | AWS docs list `SET` and prepared-statement commands as PostgreSQL pinning triggers. `prepare_threshold=None` is my mitigation and is measured with `DatabaseConnectionsCurrentlySessionPinned`. |
| R5 | **RDS-managed master secret with RDS Proxy** | The guide says "the cluster's secret". AWS docs describe one Secrets Manager secret per DB user. I did not confirm the RDS-managed secret format is accepted by the proxy. Fallback in milestone 3. |
| R6 | **HTTP from CloudFront to the ALB** | Fine for the lab. Production uses HTTPS to the origin (certificate required). |
| R7 | **Proxy reaching Secrets Manager from isolated subnets** | Not verified that no endpoint is needed. If the proxy stays unavailable, check the proxy event log. |
| R8 | **Seed instance package names** | `postgresql17` on Amazon Linux 2023 assumed. Use `dnf search postgresql` if different. |
| R9 | **Aurora default engine version** | Check `ServerlessV2FeaturesSupport` in step 1 of milestone 2. |
| R10 | **0.5 ACU connection limit** | The 300-connection direct test may be refused. That is expected evidence, not a bug. |
| R11 | **CloudShell availability and limits** | CloudShell is available in many Regions but not all, and may not sustain high concurrency. It is only used for a short latency probe. |
| R12 | **Guide coverage map** | Says "P2 milestone 3 (written PostgreSQL decision)" for 3.3.3 but the build path puts the engine choice in milestone 2. This plan writes it in milestone 2. |
| R13 | **Console labels** | Labels shown are best effort for Nov 2026 and can differ. Verify against the current console. |

---

## Appendix A: Companion gap lab, Transit Gateway with Reachability Analyzer

This is the `project-map` gap lab. The guide says to run it on its own day, and it is not part of the Project 2 definition of done. It covers skills 3.4.1 (hybrid and many-VPC topologies) and 3.4.2 (networks that scale). It is a billable lab (Transit Gateway bills an hourly fee per VPC attachment plus data processing, and each Reachability Analyzer run is billed individually). Keep it under one hour. Tag: `Project=saa-d3`. Region: `ap-southeast-2`.

#### Why this matters, a concrete scenario
You have 30 VPCs and a mesh of peering connections. Adding the 31st VPC means 30 new peerings and 30 route changes in 30 route tables. A Transit Gateway turns that into one attachment per VPC.

#### How it works
```
VPC A 10.30.0.0/24 --attach--> TGW (default route table: associate + propagate) <--attach-- VPC B 10.31.0.0/24
VPC A route table: 10.31.0.0/24 -> tgw      VPC B route table: 10.30.0.0/24 -> tgw
Reachability Analyzer: path ENI(A) -> ENI(B) tcp/443 : Reachable
Delete the A->B route: Not reachable, and the analysis names the blocking component
```

#### What changes
| File | What changes |
|---|---|
| `labs/d3/gap_tgw.py` | Copy of the guide's script (project-map, "CLI and Boto3 path"). No new project folder. |

#### Implementation checklist
1. **Create two VPCs, one subnet each, one network interface each.** **Console path:** **VPC → Your VPCs → Create VPC → VPC only → Name** `saa-d3-tgw-a` **→ CIDR** `10.30.0.0/24`, repeat `saa-d3-tgw-b` `10.31.0.0/24`. **Subnets → Create subnet** covering the whole range, same AZ. **EC2 → Network Interfaces → Create network interface** in each subnet. Add an inbound rule on each VPC's default SG allowing all traffic from `10.30.0.0/15`. **CLI/Boto3 path:** the guide's `make_vpc()` function does the same. Run the guide's script as a whole: `uv run python labs/d3/gap_tgw.py` (the script creates everything, runs both analyses, and prints the IDs for cleanup).
2. **Create the Transit Gateway and two attachments.** **Console path:** **VPC → Transit gateways → Create transit gateway → Name** `saa-d3-tgw` (leave **Default route table association** and **propagation** on) **→ Create**, then **Transit gateway attachments → Create → Type VPC** twice. **CLI path:**
   ```bash
   TGW=$(aws ec2 create-transit-gateway --description "saa-d3 lab" --tag-specifications 'ResourceType=transit-gateway,Tags=[{Key=Project,Value=saa-d3}]' --query TransitGateway.TransitGatewayId --output text)
   aws ec2 create-transit-gateway-vpc-attachment --transit-gateway-id $TGW --vpc-id <VPC_A> --subnet-ids <SUBNET_A>
   aws ec2 create-transit-gateway-vpc-attachment --transit-gateway-id $TGW --vpc-id <VPC_B> --subnet-ids <SUBNET_B>
   ```
3. **Add routes** in each VPC's main route table: **VPC → Route tables → (VPC's main) → Routes → Edit routes → Add route** (destination the other VPC's CIDR, target the Transit Gateway). **CLI:** `aws ec2 create-route --route-table-id <RTB_A> --destination-cidr-block 10.31.0.0/24 --transit-gateway-id $TGW` and the reverse.
4. **Analyze.** **Console path:** **VPC → Reachability Analyzer → Create and analyze path** (source ENI A, destination ENI B, TCP 443). **CLI path:**
   ```bash
   PATH_ID=$(aws ec2 create-network-insights-path --source <ENI_A> --destination <ENI_B> --protocol tcp --destination-port 443 --query NetworkInsightsPath.NetworkInsightsPathId --output text)
   RUN=$(aws ec2 start-network-insights-analysis --network-insights-path-id $PATH_ID --query NetworkInsightsAnalysis.NetworkInsightsAnalysisId --output text)
   aws ec2 describe-network-insights-analyses --network-insights-analysis-ids $RUN --query "NetworkInsightsAnalyses[0].[Status,NetworkPathFound]"
   # expected: ["succeeded", true]
   ```
5. **Break and re-check.** `aws ec2 delete-route --route-table-id <RTB_A> --destination-cidr-block 10.31.0.0/24`, rerun the analysis. Expected `NetworkPathFound` false.
6. **Teardown (in this order):** delete the insights paths, then the two attachments (wait for `deleted`), then the Transit Gateway, then the network interfaces, subnets, and VPCs. **Console path:** **VPC → Reachability Analyzer → delete paths; Transit gateway attachments → delete both; Transit gateways → delete; EC2 → Network Interfaces → delete; VPC → Subnets and Your VPCs → delete.** **CLI path:**
   ```bash
   aws ec2 delete-network-insights-path --network-insights-path-id $PATH_ID
   aws ec2 delete-transit-gateway-vpc-attachment --transit-gateway-attachment-id <ATT_A>   # and <ATT_B>
   aws ec2 delete-transit-gateway --transit-gateway-id $TGW                                # after both attachments show deleted
   aws ec2 delete-network-interface --network-interface-id <ENI_A> ; aws ec2 delete-network-interface --network-interface-id <ENI_B>
   aws ec2 delete-subnet --subnet-id <SUBNET_A> ; aws ec2 delete-subnet --subnet-id <SUBNET_B>
   aws ec2 delete-vpc --vpc-id <VPC_A> ; aws ec2 delete-vpc --vpc-id <VPC_B>
   ```
   Note: the guide's script does not delete its own resources and does not tag the analysis paths for cleanup beyond `Project=saa-d3`. Keep its final "ids for cleanup" printout.

**Cost trap (billable):** Transit Gateway attachment hours (one per VPC) and data processing, plus per-analysis Reachability Analyzer charges. Delete within the hour.

**Exam tie-in.** Choose Transit Gateway over VPC peering when you have many VPCs or need transitive routing and a central place for routing policy. Peering is simpler and cheaper for two VPCs, and is non-transitive. PrivateLink exposes one service to many consumers without routing VPCs together. Scenario: *"Connect 20 VPCs and an on-premises network with minimum operational overhead"* is Transit Gateway.

### Appendix B: Hybrid options table (study, no build)

The guide asks you to fill, from the chapter and current AWS pricing pages and not from memory, a table with rows Site-to-Site VPN, Direct Connect (dedicated and hosted), VPN over Direct Connect or MACsec, Transit Gateway as the hub, PrivateLink endpoint service, VPC peering and columns bandwidth, latency, set-up time, what you pay for, choose it when. This is a reading task. Put the filled table in `catalog-api/README.md` under "Hybrid and private connectivity". No AWS resources are involved.
