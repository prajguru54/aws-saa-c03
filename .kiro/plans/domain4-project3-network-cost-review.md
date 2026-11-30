# Domain 4, Project 3: Find and cut SwiftDrop's network costs (a network cost review and edge layer)

**Status:** Draft, awaiting user approval. Nothing in this plan has been built, and no AWS resource or project folder exists yet.

## The goal in plain English

**What you are building:** SwiftDrop's order-tracking service now runs in a private network for safety. Three months later the finance lead sees that "network" is the second-biggest cost after the servers. You act as cost investigator: measure each route, reroute the avoidable traffic, put a cache in front of pages that rarely change (CloudFront, AWS's content delivery network), and limit an abusive client.

**Why it is worth building:** Nobody knows where the money goes. The private servers reach the internet through a NAT gateway (a paid doorway), phone apps fetch the same map images from the servers each time, and a partner's script sends thousands of requests a minute. Head office also wants a 4 TB nightly export and asks whether to buy a dedicated cable.

**What you will have at the end:**
- A before and after cost table built from your own measurements.
- A visible drop in the doorway's charges after you add direct private routes to AWS storage.
- A burst of abusive requests being slowed down while normal users are unaffected.
- A written recommendation for head office (dedicated cable, VPN or plain internet).

**What you will learn for the exam:** how to answer "NAT gateway charges are high, traffic is mostly to S3 and ECR, what cuts cost without hurting availability?".

| Item | Value |
|---|---|
| Source of truth | `docs/domain/saa-c03-domain4-study-guide.html`, section `project-3` (prices dated 30 Nov 2026) |
| Exam domain | Domain 4, Design Cost-Optimized Architectures (20 percent) |
| Task and skills | Task 4.4: 4.4.1 NAT gateway design, 4.4.2 internet, VPN or Direct Connect (computed), 4.4.3 routes that minimize transfer (gateway and interface endpoints, same-AZ routing, cross-zone audit), 4.4.4 CDN and edge caching, 4.4.5 reviewing a workload, 4.4.6 throttling (WAF, application, DynamoDB), 4.4.7 bandwidth allocation (computed). Knowledge items: ALB cross-zone behavior, DNS, peering or Transit Gateway |
| Project folder (created at implementation) | `network-cost-review/` with `pyproject.toml` (uv), `src/orders/` (copied app), `src/netcost/`, root scripts `review.py`, `check_nat_routes.py`, `link_model.py`, `tests/`, `loadtest/`, `infra/`, `README.md` |
| Resource tag on everything | `Project=saa-d4-p3` (plus `Team=orders`, `Environment=prod`) |
| Region | `ap-southeast-2` (Sydney) for every regional resource, including the AWS WAF web ACL (it attaches to the ALB, which is Regional). **Flagged global or cross-Region items:** the CloudFront distribution is global. The Budgets, Cost Explorer, Savings Plans and Price List APIs are called in `us-east-1`. CloudFront metrics are read from `us-east-1`. A web ACL for CloudFront would have to be created in `us-east-1`, which this project avoids |
| Prerequisites: read first (guide chapters) | Chapter 4: `#t44-cost-map`, `#t44-nat`, `#t44-routes`, `#t44-connectivity`, `#t44-cdn`, `#t44-throttling`, `#t44-review`, Labs 4.1 to 4.3 (`#t44-labs`). Chapter 2: `#t42-services`, `#t42-lb` (cross-zone traffic). Chapter 1: `#t41-cost-tools` |
| Prerequisites: earlier projects whose code is COPIED | From `order-tracking-service/` (Project 2): `src/orders/` (FastAPI app, repository, cache wrapper, `pricing.py`), `Dockerfile`, `loadtest/run.py`, and the CDK constructs for VPC, ALB, ECS and DynamoDB that you need. **Copy them into this folder. Never import across folders.** |
| Account state to check first | `aws freetier get-account-plan-state` (some services may be unavailable on the Free plan). Also confirm the Project 1 budget `saa-d4-monthly` exists. This is the project with the most hourly charges, so the budget is your tripwire |

---

## 1. Goal and scope

### Technical inventory (reference, skip on first read)

The list below is the reference inventory. The milestones explain each piece.

Project 2 left SwiftDrop's order-tracking service in public subnets. This project does what a real review does next: moves the tasks into private subnets, measures what a NAT gateway really costs, replaces that traffic with endpoints where the arithmetic says so, puts CloudFront in front of the cacheable routes, throttles an abusive client at three layers, audits cross-zone traffic, and writes the decision for a head-office link. The finish is a before and after cost table built from your own measurements.

The scenario: network lines (NAT processing, data transfer, public IPv4) are the second-largest cost after compute. The mobile apps pull a status page and map assets straight from the ALB. A partner script has sent bursts of thousands of requests a minute to `GET /orders/{id}`. The Brisbane head office wants a nightly export of about 4 TB a month and asks whether to buy Direct Connect, a VPN, or keep using the internet. Nobody knows how much traffic crosses Availability Zones.

### Out of scope

- Ordering Direct Connect or building a VPN. The head-office link is a computed model only (a Direct Connect port starts billing when ordered).
- Aurora and `GET /reports/daily`. The copied app returns `501 Not Implemented` for that route, because the Aurora cluster, its Data API endpoint and the nightly loader are not part of this project (assumption A1).
- HTTPS, ACM certificates, Route 53 and a custom domain (stretch ideas).
- A Transit Gateway or VPC peering build (stretch), Regional NAT gateway (stretch), Global Accelerator (stretch, Domain 3 topic).
- AWS App Runner (closed to new customers).

### Assumptions (change any at approval)

| # | Assumption |
|---|---|
| A1 | The Aurora piece of Project 2 is not copied. `GET /reports/daily` returns 501. |
| A2 | VPC `10.41.0.0/16`: public subnets `10.41.1.0/24` (AZ a) and `10.41.2.0/24` (AZ b) for the ALB and NAT gateways, private subnets `10.41.11.0/24` (AZ a) and `10.41.12.0/24` (AZ b) for tasks and the cache. |
| A3 | Task size is the size you recorded as right-sized in Project 2 (default 0.25 vCPU, 0.5 GB, Arm64), 2 tasks, no autoscaling, On-Demand. |
| A4 | The guide's M7 audits the "AZ of the cache node" but P3's architecture and cost note do not list a cache. This plan adds the Valkey node from Project 2 (`cache.t4g.micro`, US$0.0192 per hour). The guide's US$2 to US$5 spend estimate does not include it, so the estimate here is adjusted (Section 7). |
| A5 | The ALB listens on HTTP 80 and CloudFront talks to it over HTTP. The ALB security group stays open to the internet so the WAF burst test can hit it directly. Production would lock the ALB to the CloudFront managed prefix list and use HTTPS. |
| A6 | Head-office requirements are not given beyond 4 TB a month and a 700 Mbps peak. This plan assumes: lead time of several weeks is acceptable, encryption in transit is not mandatory, a single path is acceptable. Change these at approval. They decide the recommendation. |
| A7 | Load comes from your laptop in WSL2, as in Project 2 (responses cost US$0.114 per GB internet egress beyond the free allowance, so keep payloads small). |

### Session plan (the guide says to tear down after milestones 1 to 4)

| Session | Milestones | What exists | Ends with |
|---|---|---|---|
| A | 1, 2, 3, 4 | VPC, two NAT gateways, later endpoints, ALB, tasks, cache, DynamoDB | Destroy the stack. NAT metrics stay in CloudWatch for 15 months, so the numbers survive |
| B | 5, 6, 7 (and 8 offline) | The **final design** (no NAT, gateway endpoints, interface endpoints), CloudFront, WAF | Keep the stack for M9 if you continue the same day, otherwise destroy |
| C (under one hour) | 9 | A temporary NAT gateway pair for the failure tests, then everything destroyed | Teardown and README |

With CDK, session B is `cdk deploy -c nat=false -c gateway_endpoints=true -c interface_endpoints=true`. Without IaC, you rebuild the final design by repeating the M3 and M4 commands.

---

## 2. Open decisions for you

| # | Decision | Options (one-line trade-off) | Default |
|---|---|---|---|
| D1 | Application compute | **ECS on Fargate Arm64** (the Project 2 container, no rebuild, network is what changes). Lambda in a VPC with function URL or API Gateway (needs the same endpoint or NAT decisions). ECS on EC2 with a Spot capacity provider, EKS, or EC2 in an Auto Scaling group (add per-AZ NAT routing you must audit). **App Runner excluded:** closed to new customers | Fargate Arm64 |
| D2 | Infrastructure as code | **AWS CDK Python** (the NAT and endpoint toggles are one line each, and teardown is one command). Terraform, CloudFormation or SAM (same benefit). Console and CLI scripts (shows every call, painful for three session rebuilds) | CDK Python |
| D3 | Interface and per-client limit | **FastAPI behind the ALB** with an in-app token bucket per API key. API Gateway usage plans in front (native per-client limits, adds a per-request charge and a hop) | FastAPI plus in-app bucket |
| D4 | Measurement orchestration | **A plain script** (`measure.sh`). Step Functions for "change, load, measure" cycles (pays off only if you repeat the cycle many times) | Plain script |
| D5 | Cache fix for cross-zone traffic (M7) | **Add a read replica in AZ b and read from the same-AZ node** (about US$0.0192 per hour extra, one writer endpoint for invalidation). Two independent single-node caches, one per AZ (simpler client, but an invalidation reaches only one). AZ-aware routing to a single node is not possible with one node | Replica in AZ b |
| D6 | VPC Flow Logs for the review (M2) | **15-minute window on the two private subnets to S3, analysed locally** (a few cents). Skip flow logs and rely on CloudWatch NAT metrics only | 15-minute window |
| D7 | Head-office requirements (A6) | Confirm or change lead time, encryption and path redundancy. They change the answer | As in A6 |
| D8 | **Unit tests.** The workshop says to test the classifier with a Cost Explorer fixture in `tests/`. Do you want unit tests written? | Yes: tests for `review.py` classification, `check_nat_routes.py` (with a faked EC2 client) and `link_model.py`. No: skip pytest and verify with the printed output | Not assumed. Needs your answer |
| D9 | The temporary NAT gateways in M9 | Re-create two for the failure tests, under one hour (about US$0.12 per hour plus processing). Or one NAT gateway (cheaper, but the "other AZ's NAT" test then needs both subnets routed to it, which is the mismatch test itself) | Two NAT gateways, under an hour |

---

## 3. Architecture

```mermaid
flowchart LR
  V["Viewers and the partner script"] --> CF["CloudFront: /status, /assets/*"]
  V -->|"direct burst test"| WAF["AWS WAF rate-based rule on the ALB"]
  CF -->|"origin fetch over HTTP"| ALB["ALB, 2 AZs"]
  WAF --> ALB
  ALB --> T1["Fargate tasks, private subnet AZ a"]
  ALB --> T2["Fargate tasks, private subnet AZ b"]
  T1 -->|"S3 and DynamoDB: gateway endpoints"| GW["S3 and DynamoDB"]
  T2 --> GW
  T1 -->|"ECR and CloudWatch Logs: interface endpoints"| IE["Interface endpoints, both AZs"]
  T2 --> IE
  T1 -->|"cache reads"| VK["Valkey primary AZ a, replica AZ b"]
  T2 --> VK
  T1 -.->|"baseline only: via NAT"| NAT["NAT gateway per AZ"]
  NAT -.-> INT["Internet"]
  HQ["Head office, Brisbane"] -.->|"computed decision: VPN, Direct Connect or internet"| ALB
```

### Data path in plain English

Three layers. At the edge, CloudFront serves cacheable `GET /status` and `GET /assets/*` from its cache and forwards misses to the ALB. A regional AWS WAF web ACL on the ALB applies a rate-based rule per client IP. Inside the VPC, tasks sit in private subnets in two zones. In the **baseline** design every outbound AWS call (image pulls, logs, DynamoDB) leaves through a NAT gateway in each zone. In the **final** design S3 and DynamoDB use free gateway endpoints, ECR and CloudWatch Logs use interface endpoints, and the NAT gateways are removed, because nothing else in the app needs the internet. The head-office decision is a model, not a build.

Key trade-offs (guide): removing NAT saves hours and processing, but each interface endpoint is US$0.013 per AZ-hour plus US$0.01 per GB. CloudFront costs nothing at this volume (inside the always-free allowance) and must use Price Class All for an Australian audience, because Price Class 100 and 200 contain no Australian edge. The WAF rule stops per-IP bursts but cannot tell customers apart, so the app also limits per API key.

---

## 4. Conventions used in every milestone

```bash
cd ~/Learning/aws/aws-saa-c03/network-cost-review     # created at implementation
source .venv/bin/activate                             # after uv sync
export AWS_REGION=ap-southeast-2 AWS_DEFAULT_REGION=ap-southeast-2
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
export ECR=${ACCOUNT_ID}.dkr.ecr.ap-southeast-2.amazonaws.com
export TAGS_CLI='Key=Project,Value=saa-d4-p3'
```

- **Prices (guide, Sydney, 30 Nov 2026):** NAT gateway US$0.059 per hour and US$0.059 per GB processed (about US$0.118 per hour for two). Interface endpoint US$0.013 per AZ-hour and US$0.01 per GB (three endpoints in two zones, US$0.078 per hour). Gateway endpoints free. Cross-AZ US$0.02 per GB for traffic crossing once. Internet egress US$0.114 per GB for the first 10 TB. Public IPv4 US$0.005 per hour per address (ALB nodes and NAT gateways).
- **Which NAT bytes are billed.** The workshop tells you to record `BytesOutToDestination` and `BytesInFromSource`. NAT gateways emit **four** byte metrics, and those two cover only the client-to-destination direction. Image pulls and S3 downloads come back as `BytesInFromDestination` and `BytesOutToSource`. Per the CloudWatch NAT documentation, total throughput is `(BytesOutToDestination + BytesOutToSource)` or `(BytesInFromDestination + BytesInFromSource)`. This plan records all four per gateway, defines **processed GB = (BytesInFromSource + BytesInFromDestination) / 1e9**, cross-checks it against `BytesOutToDestination + BytesOutToSource`, and reconciles the day-after Cost Explorer `NatGateway-Bytes` quantity. Call this out in the README.
- **IaC note.** With CDK each resource is declared in `infra/`, and the CLI blocks are the learning view and the verification. The "What changes" tables name the constructs.
- **Tags are not retroactive.** Cost Explorer needs the Project 1 tag activations already in place. They are.

---

## 5. Milestones

### Milestone 1: Baseline, private subnets with a NAT gateway per AZ

**Skill:** 4.4.1 (NAT gateway design).

#### Why this matters

A NAT gateway looks free because it is one line in the VPC wizard. It costs US$0.059 per hour each (two, one per AZ, is about US$0.118 per hour or US$86 a month) plus US$0.059 per GB in either direction, and a container service that pulls a 500 MB image fifty times a day and writes logs through it adds tens of dollars of processing alone. You cannot cut a number you have not measured, so the first step is to run the design as it is and record it.

#### How it works

```
task (private subnet AZ a)  -> route 0.0.0.0/0 -> NAT-a (public subnet AZ a) -> internet gateway
task (private subnet AZ b)  -> route 0.0.0.0/0 -> NAT-b (public subnet AZ b) -> internet gateway
Everything the task calls outside the VPC goes through NAT: ECR image layers (from S3), ECR API,
CloudWatch Logs, DynamoDB.  The cache is inside the VPC and does not use NAT.

Baseline cost for the hour (derived):
  hours       = 2 gateways x US$0.059                  = US$0.118
  processing  = processed GB in the hour x US$0.059
  public IPv4 = 2 EIPs x US$0.005                       (shown separately, it applies to every design with a NAT)
```

- Trigger: deploy, then 20 minutes of 300 rps load, then a forced redeployment so both tasks pull the image again through NAT.
- You see: four NAT byte metrics per gateway, and a cost for the hour.

#### What changes

| File | What changes |
|---|---|
| `src/orders/`, `Dockerfile`, `loadtest/run.py`, `pricing.py` | **Copied** from `order-tracking-service/` |
| `src/orders/main.py` | Add `/status` and `/assets/{name}` later (M5). Response headers `X-Task-AZ` and `X-Cache-AZ` (M7). `GET /reports/daily` returns 501 |
| `infra/` | VPC, four subnets, IGW, two EIPs, two NAT gateways, three route tables, security groups, ECR, roles, log group, ALB, target group, cluster, task definition, service in private subnets, DynamoDB table, Valkey replication group. Context flags `nat`, `gateway_endpoints`, `interface_endpoints` |
| `src/netcost/nat_bytes.py` | New. Reads the four NAT metrics for a time range, prints processed GB and cost |
| `README.md` | Baseline row of the final table |

#### Implementation checklist

- [ ] **1.1 Copy the code** from `order-tracking-service/` and `uv sync`. No AWS resource.
- [ ] **1.2 Create the network: VPC, four subnets, IGW, two NAT gateways, per-AZ route tables.**
  - **Console path:** **Services → VPC → Your VPCs → Create VPC → VPC and more → Name tag auto-generation** `saa-d4-p3` → **IPv4 CIDR** `10.41.0.0/16` → **Number of Availability Zones** 2 → **Public subnets** 2, **Private subnets** 2 → customize the CIDRs to `10.41.1.0/24`, `10.41.2.0/24`, `10.41.11.0/24`, `10.41.12.0/24` → **NAT gateways** 1 per AZ → **VPC endpoints** None → **Create VPC**. Add the Project tag in **Tags** on the VPC and subnets.
  - **CLI/Boto3 path:**
    ```bash
    VPC=$(aws ec2 create-vpc --cidr-block 10.41.0.0/16 --query Vpc.VpcId --output text \
      --tag-specifications 'ResourceType=vpc,Tags=[{Key=Name,Value=saa-d4-p3},{Key=Project,Value=saa-d4-p3}]')
    aws ec2 modify-vpc-attribute --vpc-id $VPC --enable-dns-hostnames
    aws ec2 modify-vpc-attribute --vpc-id $VPC --enable-dns-support
    IGW=$(aws ec2 create-internet-gateway --query InternetGateway.InternetGatewayId --output text \
      --tag-specifications 'ResourceType=internet-gateway,Tags=[{Key=Project,Value=saa-d4-p3}]')
    aws ec2 attach-internet-gateway --internet-gateway-id $IGW --vpc-id $VPC
    mk_subnet() { aws ec2 create-subnet --vpc-id $VPC --cidr-block $1 --availability-zone $2 \
      --tag-specifications "ResourceType=subnet,Tags=[{Key=Project,Value=saa-d4-p3},{Key=Name,Value=$3}]" \
      --query Subnet.SubnetId --output text; }
    PUBA=$(mk_subnet 10.41.1.0/24  ap-southeast-2a pub-a);  PUBB=$(mk_subnet 10.41.2.0/24  ap-southeast-2b pub-b)
    PRIVA=$(mk_subnet 10.41.11.0/24 ap-southeast-2a priv-a); PRIVB=$(mk_subnet 10.41.12.0/24 ap-southeast-2b priv-b)
    PUBRT=$(aws ec2 create-route-table --vpc-id $VPC --query RouteTable.RouteTableId --output text \
      --tag-specifications 'ResourceType=route-table,Tags=[{Key=Project,Value=saa-d4-p3},{Key=Name,Value=public}]')
    aws ec2 create-route --route-table-id $PUBRT --destination-cidr-block 0.0.0.0/0 --gateway-id $IGW
    for S in $PUBA $PUBB; do aws ec2 associate-route-table --route-table-id $PUBRT --subnet-id $S; done
    EIPA=$(aws ec2 allocate-address --domain vpc --query AllocationId --output text \
      --tag-specifications 'ResourceType=elastic-ip,Tags=[{Key=Project,Value=saa-d4-p3}]')
    EIPB=$(aws ec2 allocate-address --domain vpc --query AllocationId --output text \
      --tag-specifications 'ResourceType=elastic-ip,Tags=[{Key=Project,Value=saa-d4-p3}]')
    NATA=$(aws ec2 create-nat-gateway --subnet-id $PUBA --allocation-id $EIPA --connectivity-type public \
      --tag-specifications 'ResourceType=natgateway,Tags=[{Key=Project,Value=saa-d4-p3},{Key=Name,Value=nat-a}]' --query NatGateway.NatGatewayId --output text)
    NATB=$(aws ec2 create-nat-gateway --subnet-id $PUBB --allocation-id $EIPB --connectivity-type public \
      --tag-specifications 'ResourceType=natgateway,Tags=[{Key=Project,Value=saa-d4-p3},{Key=Name,Value=nat-b}]' --query NatGateway.NatGatewayId --output text)
    aws ec2 wait nat-gateway-available --nat-gateway-ids $NATA $NATB
    RTA=$(aws ec2 create-route-table --vpc-id $VPC --query RouteTable.RouteTableId --output text \
      --tag-specifications 'ResourceType=route-table,Tags=[{Key=Project,Value=saa-d4-p3},{Key=Name,Value=priv-a}]')
    RTB=$(aws ec2 create-route-table --vpc-id $VPC --query RouteTable.RouteTableId --output text \
      --tag-specifications 'ResourceType=route-table,Tags=[{Key=Project,Value=saa-d4-p3},{Key=Name,Value=priv-b}]')
    aws ec2 create-route --route-table-id $RTA --destination-cidr-block 0.0.0.0/0 --nat-gateway-id $NATA
    aws ec2 create-route --route-table-id $RTB --destination-cidr-block 0.0.0.0/0 --nat-gateway-id $NATB
    aws ec2 associate-route-table --route-table-id $RTA --subnet-id $PRIVA
    aws ec2 associate-route-table --route-table-id $RTB --subnet-id $PRIVB
    ```
- [ ] **1.3 Create security groups.**
  - **Console path:** **VPC → Security groups → Create security group** for `saa-d4-p3-alb` (inbound HTTP 80 from `0.0.0.0/0`), `saa-d4-p3-task` (inbound TCP 8000 from the ALB group), `saa-d4-p3-data` (inbound TCP 6379 from the task group), `saa-d4-p3-vpce` (inbound TCP 443 from the task group, used in M4).
  - **CLI/Boto3 path:**
    ```bash
    mk_sg() { aws ec2 create-security-group --group-name $1 --description $1 --vpc-id $VPC \
      --tag-specifications "ResourceType=security-group,Tags=[{Key=Project,Value=saa-d4-p3}]" --query GroupId --output text; }
    ALB_SG=$(mk_sg saa-d4-p3-alb); TASK_SG=$(mk_sg saa-d4-p3-task); DATA_SG=$(mk_sg saa-d4-p3-data); VPCE_SG=$(mk_sg saa-d4-p3-vpce)
    aws ec2 authorize-security-group-ingress --group-id $ALB_SG  --protocol tcp --port 80   --cidr 0.0.0.0/0
    aws ec2 authorize-security-group-ingress --group-id $TASK_SG --protocol tcp --port 8000 --source-group $ALB_SG
    aws ec2 authorize-security-group-ingress --group-id $DATA_SG --protocol tcp --port 6379 --source-group $TASK_SG
    aws ec2 authorize-security-group-ingress --group-id $VPCE_SG --protocol tcp --port 443  --source-group $TASK_SG
    ```
- [ ] **1.4 Repeat the Project 2 steps 3.2 to 3.5** (ECR repo, push the image, IAM roles, log group, DynamoDB table, ALB and target group, cluster, task definition, service) with these differences. Use the Project 2 console paths (ECS, ECR, IAM, DynamoDB, EC2 Load Balancers) with the changed values below.

  | Item | Value in this project |
  |---|---|
  | Names | Prefix `saa-d4-p3` everywhere. ECR repo `saa-d4-p3/orders`. Table `saa-d4-p3-orders`. Cluster `saa-d4-p3`. Service `orders` |
  | ALB subnets | `$PUBA $PUBB` (public), security group `$ALB_SG` |
  | Service network | `awsvpc={subnets=[$PRIVA,$PRIVB],securityGroups=[$TASK_SG],assignPublicIp=DISABLED}` |
  | Task size | The right-sized value from Project 2 (default cpu 256, memory 512, ARM64) |
  | Capacity | Plain `FARGATE`, desired count 2, no autoscaling |
  | Task environment | `TABLE_NAME=saa-d4-p3-orders`, `CACHE_ENDPOINT`, `CACHE_PRIMARY_AZ=ap-southeast-2a`, `ROUTE_PREFIX=` |

  - **CLI/Boto3 path (the commands that differ):**
    ```bash
    aws ecs create-service --cluster saa-d4-p3 --service-name orders --task-definition saa-d4-p3-orders --desired-count 2 --launch-type FARGATE \
      --network-configuration "awsvpc={subnets=[$PRIVA,$PRIVB],securityGroups=[$TASK_SG],assignPublicIp=DISABLED}" \
      --load-balancers targetGroupArn=$TG_ARN,containerName=orders,containerPort=8000 \
      --health-check-grace-period-seconds 30 --tags key=Project,value=saa-d4-p3
    ```
    The other commands are the Project 2 commands from steps 3.2 to 3.5 with `saa-d4-p2` replaced by `saa-d4-p3`.
- [ ] **1.5 Create the Valkey node in the private subnets (primary in AZ a).**
  - **Console path:** **Services → ElastiCache → Subnet groups → Create subnet group** `saa-d4-p3` with `$PRIVA` and `$PRIVB`. **Valkey caches → Create cache → Design your own cache → Cluster cache → Cluster mode** Disabled → **Name** `saa-d4-p3-cache` → **Node type** `cache.t4g.micro` → **Replicas** 0 → **Subnet group** `saa-d4-p3` → **Preferred AZ** ap-southeast-2a → **Security groups** `saa-d4-p3-data` → **Encryption in transit** Enabled → **Create**.
  - **CLI/Boto3 path:**
    ```bash
    aws elasticache create-cache-subnet-group --cache-subnet-group-name saa-d4-p3 --cache-subnet-group-description saa-d4-p3 --subnet-ids $PRIVA $PRIVB
    aws elasticache create-replication-group --replication-group-id saa-d4-p3-cache --replication-group-description "orders cache" \
      --engine valkey --cache-node-type cache.t4g.micro --num-cache-clusters 1 --preferred-cache-cluster-a-zs ap-southeast-2a \
      --cache-subnet-group-name saa-d4-p3 --security-group-ids $DATA_SG --transit-encryption-enabled --tags $TAGS_CLI
    aws elasticache wait replication-group-available --replication-group-id saa-d4-p3-cache
    ```
- [ ] **1.6 Run the baseline: 20 minutes at 300 rps, then force a redeployment.**
  - **Console path:** **ECS → Clusters → saa-d4-p3 → Services → orders → Update service → Force new deployment → Update**. **CloudWatch → Metrics → NATGateway → NatGatewayId** to read the bytes.
  - **CLI/Boto3 path:**
    ```bash
    START=$(date -u +%Y-%m-%dT%H:%M:%SZ)
    uv run python loadtest/run.py --base-url http://$ALB_DNS --rate 300 --duration 1200 --mix get=90,post=10 --hot-keys 3000 --out loadtest/baseline.json &
    sleep 120; aws ecs update-service --cluster saa-d4-p3 --service orders --force-new-deployment; wait
    END=$(date -u +%Y-%m-%dT%H:%M:%SZ)
    uv run python -m netcost.nat_bytes --nat $NATA $NATB --start $START --end $END --save loadtest/baseline-nat.json
    for M in BytesOutToDestination BytesInFromSource BytesInFromDestination BytesOutToSource; do
      aws cloudwatch get-metric-statistics --namespace AWS/NATGateway --metric-name $M \
        --dimensions Name=NatGatewayId,Value=$NATA --start-time $START --end-time $END --period 1800 --statistics Sum \
        --query 'Datapoints[].[Timestamp,Sum]' --output text
    done
    ```

#### Verify

```bash
aws ec2 describe-nat-gateways --filter Name=tag:Project,Values=saa-d4-p3 Name=state,Values=available --query 'NatGateways[].NatGatewayId'
# expect: two IDs
aws ecs describe-services --cluster saa-d4-p3 --services orders --query 'services[0].[desiredCount,runningCount]'   # expect [2, 2]
uv run python -m netcost.nat_bytes --nat $NATA $NATB --start $START --end $END
# expect: four byte totals per gateway, processed GB, and a baseline cost for the window = hours + processed GB x 0.059
```

#### Cost trap and teardown

Two NAT gateways cost about US$0.118 per hour before any traffic, plus the ALB and tasks (about US$0.07 per hour, guide) and the cache node (US$0.0192 per hour). The NAT also needs two Elastic IPs: release them after deleting the gateways. Keep this comparison to an hour or two. Teardown order for NAT: delete the gateways, wait for `deleted`, then `aws ec2 release-address --allocation-id $EIPA`, same for B.

---

### Milestone 2: Build the review tool

**Skill:** 4.4.5 (reviewing an existing workload).

#### Why this matters

The Cost Explorer line "EC2 - Other" hides NAT hours, NAT bytes, cross-AZ transfer, internet egress and public IPv4 charges in one number. Finance asks "what is it?", and the fix is different for each: an endpoint for NAT bytes to S3, a per-AZ cache for cross-AZ bytes, CloudFront for egress. A ranked list that says "do this first" turns a bill into a to-do list.

#### How it works

```
Cost Explorer (us-east-1)  group by SERVICE + USAGE_TYPE, last full month
        -> rules classify each row:  NAT hours | NAT bytes | cross-AZ | internet egress | cross-Region | VPC endpoints | Transit Gateway | load balancers | public IPv4 | CloudFront
CloudWatch NAT metrics (M1) -> processed GB per gateway for the window
        -> ranked list, one fix per line:   1. NAT gateway data processed  US$x  -> "add gateway endpoints for S3 and DynamoDB"
Optional 15-minute VPC Flow Logs on the private subnets -> top destinations, labelled S3 / DynamoDB / other from the public AWS ip-ranges.json
```

- A brand-new account has no "last month" bill for this project. The classifier is tested on a **fixture** of Cost Explorer rows in `tests/`, and the live run is expected to be nearly empty for a new account.

#### What changes

| File | What changes |
|---|---|
| `review.py` | New (root script). Based on Lab 4.1: rules, hints, ranked output, `--nat` option to add the M1 bytes |
| `tests/fixtures/ce_rows.json`, `tests/test_review.py` | New (only if D8 is yes). A fixture with NAT hours, NAT bytes, cross-AZ, egress and CloudFront rows |
| `src/netcost/flowlog_top.py` | New (only if D6 is yes). Aggregates flow log bytes by destination and labels them from `ip-ranges.json` |
| `README.md` | The ranked list from your own run |

#### Implementation checklist

- [ ] **2.1 Write `review.py`** from Lab 4.1 and add the NAT bytes input.
- [ ] **2.2 (Optional, D6) Capture 15 minutes of VPC Flow Logs for the private subnets** while the load runs.
  - **Console path:** **Services → VPC → Subnets →** select both private subnets **→ Actions → Create flow log → Name** `saa-d4-p3-flow` → **Filter** All → **Maximum aggregation interval** 1 minute → **Destination** Send to an Amazon S3 bucket → **S3 bucket ARN** `arn:aws:s3:::saa-d4-p3-flowlogs-<ACCOUNT_ID>/flow/` → **Tags** Project → **Create flow log**. Create the bucket first (**S3 → Create bucket**, block public access on, tag Project).
  - **CLI/Boto3 path:**
    ```bash
    FLOWB=saa-d4-p3-flowlogs-${ACCOUNT_ID}
    aws s3api create-bucket --bucket $FLOWB --region ap-southeast-2 --create-bucket-configuration LocationConstraint=ap-southeast-2
    aws s3api put-bucket-tagging --bucket $FLOWB --tagging 'TagSet=[{Key=Project,Value=saa-d4-p3}]'
    FL=$(aws ec2 create-flow-logs --resource-type Subnet --resource-ids $PRIVA $PRIVB --traffic-type ALL \
      --log-destination-type s3 --log-destination arn:aws:s3:::$FLOWB/flow/ --max-aggregation-interval 60 \
      --tag-specifications 'ResourceType=vpc-flow-log,Tags=[{Key=Project,Value=saa-d4-p3}]' --query 'FlowLogIds[0]' --output text)
    # run 15 minutes of load, then:
    aws ec2 delete-flow-logs --flow-log-ids $FL
    aws s3 sync s3://$FLOWB/flow/ ./flowlogs/ && uv run python -m netcost.flowlog_top --dir ./flowlogs --top 10
    ```
    Flow logs bill for delivery and storage, so turn them off right after the window.
- [ ] **2.3 Run the review and write the ranked list to the README.**
  - **Console path:** **Billing and Cost Management → Cost Explorer →** Group by **Usage type**, filter **Service** EC2 - Other, to check the script's totals by eye.
  - **CLI/Boto3 path:** `uv run python review.py --nat-start $START --nat-end $END --nat-ids $NATA $NATB`
- [ ] **2.4 (If D8 is yes)** `uv run pytest tests/test_review.py -q`.

#### Verify

```bash
uv run python review.py --fixture tests/fixtures/ce_rows.json
# expect: a ranked list with NAT gateway lines first for the fixture, one fix per line
```

#### Cost trap and teardown

Cost Explorer API calls are US$0.01 each. Flow logs bill for delivery to S3 and storage. Delete the flow log, then the flow-log bucket at teardown: `aws s3 rb s3://$FLOWB --force`.

---

### Milestone 3: Add gateway endpoints and measure the drop

**Skill:** 4.4.3 (routes that minimize transfer cost).

#### Why this matters

Traffic to S3 and DynamoDB through a NAT gateway pays US$0.059 per GB for nothing, because the destination is inside AWS. A gateway endpoint adds a route that carries the same traffic over the AWS network for no hourly charge and no per-GB charge. It is the highest-return change in the project and it takes one command.

#### How it works

```
before: task -> NAT (US$0.059 per GB) -> internet gateway -> S3 / DynamoDB public IPs
after:  task -> route table prefix list (pl-xxxx) -> gateway endpoint -> S3 / DynamoDB          (free)
ECR serves image layers from S3, so an ECR image pull also stops using NAT for the layers.
What stays on NAT: ECR API and auth calls, CloudWatch Logs.
```

- Trigger: `create-vpc-endpoint` with the two private route table IDs.
- System: AWS adds a route to each route table for the service's prefix list.
- You see: a repeat of the M1 load and redeployment shows lower NAT bytes by the S3, DynamoDB and layer traffic, and a processing saving at US$0.059 per GB.

#### What changes

| File | What changes |
|---|---|
| `infra/` | Two `ec2.GatewayVpcEndpoint` constructs (S3, DynamoDB) on the private subnets (context flag `gateway_endpoints`) |
| `src/netcost/nat_bytes.py` | `--compare` against the saved baseline JSON |
| `README.md` | Row two of the table |

#### Implementation checklist

- [ ] **3.1 Create the S3 and DynamoDB gateway endpoints on both private route tables.**
  - **Console path:** **Services → VPC → Endpoints → Create endpoint → Name tag** `saa-d4-p3-s3` → **Service category** AWS services → search `s3` → select `com.amazonaws.ap-southeast-2.s3` with **Type Gateway** → **VPC** `saa-d4-p3` → **Route tables** tick `priv-a` and `priv-b` → **Policy** Full access → **Tags** Project → **Create endpoint**. Repeat with `com.amazonaws.ap-southeast-2.dynamodb`.
  - **CLI/Boto3 path:**
    ```bash
    for SVC in s3 dynamodb; do
      aws ec2 create-vpc-endpoint --vpc-id $VPC --vpc-endpoint-type Gateway --service-name com.amazonaws.ap-southeast-2.$SVC \
        --route-table-ids $RTA $RTB \
        --tag-specifications "ResourceType=vpc-endpoint,Tags=[{Key=Name,Value=saa-d4-p3-$SVC},{Key=Project,Value=saa-d4-p3}]"
    done
    aws ec2 describe-route-tables --route-table-ids $RTA --query 'RouteTables[0].Routes[].[DestinationCidrBlock,DestinationPrefixListId,GatewayId,NatGatewayId]' --output table
    ```
- [ ] **3.2 Repeat the M1 load and forced redeployment** (same duration, same rate), then compare.
  - **Console path:** same as M1 step 1.6.
  - **CLI/Boto3 path:** the M1 step 1.6 commands with a new `START`/`END`, then `uv run python -m netcost.nat_bytes --nat $NATA $NATB --start $START --end $END --compare loadtest/baseline-nat.json --save loadtest/gw-nat.json`.
- [ ] **3.3 Write the saving:** (baseline processed GB minus new processed GB) x US$0.059.

#### Verify

```bash
aws ec2 describe-vpc-endpoints --filters Name=tag:Project,Values=saa-d4-p3 Name=vpc-endpoint-type,Values=Gateway \
  --query 'VpcEndpoints[].ServiceName'
# expect: ["com.amazonaws.ap-southeast-2.s3","com.amazonaws.ap-southeast-2.dynamodb"]
uv run python -m netcost.nat_bytes --nat $NATA $NATB --start $START --end $END --compare loadtest/baseline-nat.json
# expect: processed GB lower than the baseline, with the difference priced at 0.059 per GB
```

#### Cost trap and teardown

Gateway endpoints are free. NAT hours keep billing until M4. Delete the endpoints at teardown (`aws ec2 delete-vpc-endpoints --vpc-endpoint-ids <ids>`), because a VPC will not delete while they exist.

---

### Milestone 4: Price the interface endpoints and decide

**Skills:** 4.4.1, 4.4.3.

#### Why this matters

After M3 the NAT gateways still cost US$0.118 per hour (US$86 a month) to carry a trickle: ECR calls and log writes. Interface endpoints for ECR and CloudWatch Logs would let you delete both gateways. But each endpoint costs US$0.013 per AZ-hour, so a design with endpoints for every service can cost more than the NAT it replaced. The deciding number is the traffic per endpoint.

#### How it works

```
Per endpoint, two AZs:   hours 2 x 0.013 x 730 = US$18.98 a month,  saving per GB = 0.059 - 0.01 = US$0.049
Break-even per endpoint  = 18.98 / 0.049 = about 387 GB a month   (the guide says about 390)

Compare whole designs at your measured GB per month:
  B  NAT x2 + gateway endpoints          = 2 x 0.059 x 730 + GB x 0.059   = US$86.14 + 0.059 GB
  C  no NAT + 3 interface endpoints x 2 AZ = 6 x 0.013 x 730 + GB x 0.01   = US$56.94 + 0.01 GB
  C wins at every volume here, because the hours saved (US$29.20 a month) exceed anything the traffic adds,
  and ecr.api, ecr.dkr and logs are all required if the NAT is removed (tasks could not pull images or log).
```

- "Keep only those that pay" applies if the NAT stays. With the NAT removed, all three endpoints are mandatory. State this reasoning in the README.
- Trigger: create the endpoints, delete the NAT gateways, force a deployment.
- You see: tasks start with no NAT, logs still arrive, and a new hourly cost.

#### What changes

| File | What changes |
|---|---|
| `infra/` | Three `ec2.InterfaceVpcEndpoint` constructs with private DNS (context flag `interface_endpoints`), `nat=false` removes the gateways and the private default routes |
| `src/netcost/endpoint_breakeven.py` | New. Break-even per endpoint from measured monthly GB, whole-design comparison |
| `README.md` | Break-even per endpoint, row three of the table |

#### Implementation checklist

- [ ] **4.1 Create the three interface endpoints in both private subnets.**
  - **Console path:** **Services → VPC → Endpoints → Create endpoint → Name tag** `saa-d4-p3-ecr-api` → **Service category** AWS services → `com.amazonaws.ap-southeast-2.ecr.api` (Type Interface) → **VPC** `saa-d4-p3` → **Subnets** `priv-a` and `priv-b` → **Security groups** `saa-d4-p3-vpce` → **Enable DNS name** on → **Create endpoint**. Repeat for `ecr.dkr` and `logs`.
  - **CLI/Boto3 path:**
    ```bash
    for SVC in ecr.api ecr.dkr logs; do
      aws ec2 create-vpc-endpoint --vpc-id $VPC --vpc-endpoint-type Interface --service-name com.amazonaws.ap-southeast-2.$SVC \
        --subnet-ids $PRIVA $PRIVB --security-group-ids $VPCE_SG --private-dns-enabled \
        --tag-specifications "ResourceType=vpc-endpoint,Tags=[{Key=Name,Value=saa-d4-p3-$SVC},{Key=Project,Value=saa-d4-p3}]"
    done
    aws ec2 describe-vpc-endpoints --filters Name=tag:Project,Values=saa-d4-p3 Name=vpc-endpoint-type,Values=Interface --query 'VpcEndpoints[].[ServiceName,State]' --output table
    ```
    Wait until all three read `available`.
- [ ] **4.2 Remove the NAT gateways and their routes.**
  - **Console path:** **VPC → Route tables →** `priv-a` **→ Routes → Edit routes →** remove `0.0.0.0/0` → **Save** (repeat for `priv-b`). **VPC → NAT gateways →** select each **→ Actions → Delete NAT gateway**. After state `Deleted`, **VPC → Elastic IPs →** select each **→ Actions → Release Elastic IP addresses**.
  - **CLI/Boto3 path:**
    ```bash
    aws ec2 delete-route --route-table-id $RTA --destination-cidr-block 0.0.0.0/0
    aws ec2 delete-route --route-table-id $RTB --destination-cidr-block 0.0.0.0/0
    aws ec2 delete-nat-gateway --nat-gateway-id $NATA; aws ec2 delete-nat-gateway --nat-gateway-id $NATB
    aws ec2 wait nat-gateway-deleted --nat-gateway-ids $NATA $NATB
    aws ec2 release-address --allocation-id $EIPA; aws ec2 release-address --allocation-id $EIPB
    ```
- [ ] **4.3 Force a redeployment and confirm the tasks start, pull images and log with no NAT.**
  - **Console path:** **ECS → Clusters → saa-d4-p3 → Services → orders → Update service → Force new deployment**. Then **CloudWatch → Log groups → /ecs/saa-d4-p3/orders** shows new events.
  - **CLI/Boto3 path:**
    ```bash
    aws ecs update-service --cluster saa-d4-p3 --service orders --force-new-deployment
    aws ecs wait services-stable --cluster saa-d4-p3 --services orders
    aws logs tail /ecs/saa-d4-p3/orders --since 5m | head
    ```
- [ ] **4.4 Run the load, record the new cost,** and compute per-endpoint break-even from your measured monthly GB per service (`endpoint_breakeven.py`). With no NAT left, the "after" bytes come from the interface endpoint metrics (`AWS/PrivateLinkEndpoints` `BytesProcessed`, per endpoint) and the cost is `endpoint hours + processed GB x 0.01`. Save the final figures to `loadtest/final-nat.json` (for M9, the processed-GB field is the endpoints' bytes, and the NAT fields are zero).

#### Verify

```bash
aws ecs describe-services --cluster saa-d4-p3 --services orders --query 'services[0].[desiredCount,runningCount]'   # expect [2, 2]
aws ec2 describe-nat-gateways --filter Name=tag:Project,Values=saa-d4-p3 Name=state,Values=available --query 'NatGateways[]'  # expect []
aws logs tail /ecs/saa-d4-p3/orders --since 5m | wc -l        # expect: more than 0
uv run python -m netcost.endpoint_breakeven --gb ecr.api=<n> ecr.dkr=<n> logs=<n> --azs 2
# expect: per-endpoint break-even about 387 GB a month, and design C cheaper than design B
```

#### Cost trap and teardown

Interface endpoints bill US$0.013 per AZ-hour each from creation (US$0.078 an hour for three in two zones) whether or not traffic flows. Twenty endpoints in three zones is about US$570 a month, so add only what carries traffic. Delete them at the end of every session. This is the end of session A: destroy the stack (see Section 7), because later milestones rebuild the final design.

---

### Milestone 5: Put CloudFront in front of the cacheable routes

**Skill:** 4.4.4 (CDN and edge caching, price class).

#### Why this matters

The mobile apps download a status page and map assets that rarely change, straight from the ALB, so every viewer costs an ALB request, LCU charges, and internet egress at US$0.114 per GB. CloudFront serves repeat requests from the edge, origin fetches from the ALB are free of transfer charge, and the first 1 TB and 10 million requests a month are always free.

#### How it works

```
viewer -> CloudFront edge
   path /status or /assets/*  -> cache policy CachingOptimized (ignores query strings, cookies; honors Cache-Control: max-age=60)
        hit  : answered at the edge, X-Cache: Hit from cloudfront
        miss : fetched from the ALB over HTTP, stored 60 s
   path /orders/*             -> CachingDisabled, all methods allowed, never cached: X-Cache: Miss or Bypass
   default                    -> CachingDisabled
Price class: PriceClass_All (Price Class 100 and 200 contain no Australian edge, so Australian viewers would be served from farther away)
```

- Trigger: `curl` twice to `/status` through the distribution.
- You see: `X-Cache: Miss from cloudfront` then `Hit from cloudfront`, and a measured number of origin requests per 1,000 viewer requests.
- The distribution takes 5 to 15 minutes to deploy. A distribution must be disabled and fully deployed before it can be deleted.

#### What changes

| File | What changes |
|---|---|
| `src/orders/main.py` | `GET /status` and `GET /assets/{name}` returning `Cache-Control: max-age=60` |
| `loadtest/cdn_mix.py` | New. 80 percent cacheable paths, 20 percent `/orders/{id}`, counts `X-Cache` values |
| `infra/` | `cloudfront.Distribution` with the ALB origin, three behaviors, `PriceClass.PRICE_CLASS_ALL` |
| `README.md` | Hit ratio, origin requests per 1,000 viewer requests, ALB request drop |

#### Implementation checklist

- [ ] **5.1 Add the two cacheable routes, rebuild and redeploy the image** (push `:v2`, new task definition revision, update service). Console and CLI as in Project 2 step 3.7.
- [ ] **5.2 Create the distribution.**
  - **Console path:** **Services → CloudFront → Distributions → Create distribution → Choose a plan** Pay as you go → **Origin domain** type the ALB DNS name → **Protocol** HTTP only → **Name** `alb-origin` → **Default cache behavior → Viewer protocol policy** Redirect HTTP to HTTPS → **Allowed HTTP methods** GET, HEAD, OPTIONS, PUT, POST, PATCH, DELETE → **Cache policy** CachingDisabled → **Origin request policy** AllViewerExceptHostHeader → **Price class** Use all edge locations (best performance) → **Do not enable security protections (AWS WAF)** → **Create distribution**. Then **Behaviors → Create behavior →** **Path pattern** `/status` → origin `alb-origin` → **Cache policy** CachingOptimized → **Allowed methods** GET, HEAD → **Create behavior**. Repeat for `/assets/*`. Add one more for `/orders/*` with CachingDisabled and all methods. Add the Project tag.
  - **CLI/Boto3 path:**
    ```bash
    CACHING_OPTIMIZED=658327ea-f89d-4fab-a63d-7e88639e58f6
    CACHING_DISABLED=4135ea2d-6df8-44a3-9df3-4b5a84be39ad
    ALL_VIEWER_NO_HOST=b689b0a8-53d0-40ab-baf2-68738e2966ac     # confirm: aws cloudfront list-origin-request-policies --type managed
    cat > dist.json <<EOF
    {"CallerReference":"saa-d4-p3-1","Comment":"saa-d4-p3","Enabled":true,"PriceClass":"PriceClass_All",
     "Origins":{"Quantity":1,"Items":[{"Id":"alb-origin","DomainName":"${ALB_DNS}",
        "CustomOriginConfig":{"HTTPPort":80,"HTTPSPort":443,"OriginProtocolPolicy":"http-only"}}]},
     "DefaultCacheBehavior":{"TargetOriginId":"alb-origin","ViewerProtocolPolicy":"redirect-to-https",
        "CachePolicyId":"${CACHING_DISABLED}","OriginRequestPolicyId":"${ALL_VIEWER_NO_HOST}","Compress":true,
        "AllowedMethods":{"Quantity":7,"Items":["GET","HEAD","OPTIONS","PUT","POST","PATCH","DELETE"],
                          "CachedMethods":{"Quantity":2,"Items":["GET","HEAD"]}}},
     "CacheBehaviors":{"Quantity":3,"Items":[
       {"PathPattern":"/status","TargetOriginId":"alb-origin","ViewerProtocolPolicy":"redirect-to-https",
        "CachePolicyId":"${CACHING_OPTIMIZED}","Compress":true,
        "AllowedMethods":{"Quantity":2,"Items":["GET","HEAD"],"CachedMethods":{"Quantity":2,"Items":["GET","HEAD"]}}},
       {"PathPattern":"/assets/*","TargetOriginId":"alb-origin","ViewerProtocolPolicy":"redirect-to-https",
        "CachePolicyId":"${CACHING_OPTIMIZED}","Compress":true,
        "AllowedMethods":{"Quantity":2,"Items":["GET","HEAD"],"CachedMethods":{"Quantity":2,"Items":["GET","HEAD"]}}},
       {"PathPattern":"/orders/*","TargetOriginId":"alb-origin","ViewerProtocolPolicy":"redirect-to-https",
        "CachePolicyId":"${CACHING_DISABLED}","OriginRequestPolicyId":"${ALL_VIEWER_NO_HOST}",
        "AllowedMethods":{"Quantity":7,"Items":["GET","HEAD","OPTIONS","PUT","POST","PATCH","DELETE"],
                          "CachedMethods":{"Quantity":2,"Items":["GET","HEAD"]}}}]}}
    EOF
    read DIST_ID DIST_DOMAIN < <(aws cloudfront create-distribution-with-tags \
      --distribution-config-with-tags "{\"DistributionConfig\":$(cat dist.json),\"Tags\":{\"Items\":[{\"Key\":\"Project\",\"Value\":\"saa-d4-p3\"}]}}" \
      --query 'Distribution.[Id,DomainName]' --output text)
    aws cloudfront wait distribution-deployed --id $DIST_ID
    ```
- [ ] **5.3 Check the headers and the hit ratio.**
  - **Console path:** **CloudFront → Distributions → <id> → Monitoring** (requests, cache statistics). Browser developer tools show `X-Cache`.
  - **CLI/Boto3 path:**
    ```bash
    for i in 1 2; do curl -sI https://$DIST_DOMAIN/status | grep -iE '^(HTTP|x-cache|age)'; done
    curl -sI https://$DIST_DOMAIN/orders/123 | grep -iE '^(HTTP|x-cache)'
    uv run python loadtest/cdn_mix.py --base-url https://$DIST_DOMAIN --rate 100 --duration 300 --out loadtest/cdn.json
    aws cloudwatch get-metric-statistics --region us-east-1 --namespace AWS/CloudFront --metric-name Requests \
      --dimensions Name=DistributionId,Value=$DIST_ID Name=Region,Value=Global \
      --start-time "$(date -u -d '30 minutes ago' +%Y-%m-%dT%H:%M:%SZ)" --end-time "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --period 1800 --statistics Sum
    aws cloudwatch get-metric-statistics --namespace AWS/ApplicationELB --metric-name RequestCount \
      --dimensions Name=LoadBalancer,Value="${ALB_ARN#*loadbalancer/}" \
      --start-time "$(date -u -d '30 minutes ago' +%Y-%m-%dT%H:%M:%SZ)" --end-time "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --period 1800 --statistics Sum
    ```
    Origin requests per 1,000 viewer requests = ALB `RequestCount` for the window divided by CloudFront `Requests` for the window x 1,000 (the ALB also receives your direct calls, so run this window with no direct traffic).

#### Verify

```bash
curl -sI https://$DIST_DOMAIN/status | grep -i x-cache     # first: Miss from cloudfront, second: Hit from cloudfront
curl -sI https://$DIST_DOMAIN/orders/123 | grep -i x-cache # expect: Miss from cloudfront (never Hit)
aws cloudfront get-distribution --id $DIST_ID --query 'Distribution.DistributionConfig.PriceClass'   # expect: "PriceClass_All"
```

#### Cost trap and teardown

CloudFront stays in the always-free allowance (1 TB out and 10 million requests a month, guide). A distribution bills nothing idle but must be deleted in order: disable, wait for `Deployed`, delete (commands as in Lab 4.3, with the `ETag` dance). With CDK, `cdk destroy` handles it but takes several minutes.

---

### Milestone 6: Throttle at three layers

**Skill:** 4.4.6 (throttling strategy).

#### Why this matters

A partner script sends thousands of requests a minute. Without a limit, you scale compute (and pay) to serve a flood, or take an outage. Three different layers each stop a different failure: the edge stops an abusive IP before it consumes backend capacity, the application stops one API key from monopolizing the service, and the data layer stops any bug from generating unbounded request charges.

#### How it works

```
Layer 1  AWS WAF rate-based rule on the ALB      : 300 requests per 300 s per source IP  -> HTTP 403
Layer 2  App token bucket per X-Api-Key          : 5 requests per second, burst 10       -> HTTP 429 with Retry-After
Layer 3  DynamoDB on-demand maximum throughput   : 1 read request unit per second        -> ThrottledRequests, SDK backs off

Pick thresholds so each layer trips on its own. WAF counts every request from your IP, so run the
429 and DynamoDB bursts (under 100 requests each) first, then the WAF burst (over 300) last, and wait 5 minutes between runs.
WAF checks counts about every 10 seconds, so a few requests past the limit still get through.
```

- WAF pricing changes on 1 February 2027 (verified on the AWS WAF pricing page):

| Model | Applies to usage | Components | Formula for one web ACL with one rule |
|---|---|---|---|
| Per web ACL | Through 31 January 2027 | web ACL US$5.00 per month, rule US$1.00 per month, requests US$0.60 per million | (US$6.00 / 730) per hour + US$0.60 x millions of requests |
| Per protected resource | From 1 February 2027 | US$0.01 per hour per protected resource, requests US$0.60 per million, no charge for web ACLs or rules | US$0.01 per hour + US$0.60 x millions of requests |

  For example 3 hours and 10,000 requests: through January it is about US$0.025 plus US$0.006, and from February it is US$0.03 plus US$0.006. For 100 million requests a month: about US$66.00 against about US$67.30 (derived). Check which model applies on the day you build.
- **Console naming.** The WAF console may label web ACLs as "Protection packs". The API objects are still web ACLs (`wafv2`).

#### What changes

| File | What changes |
|---|---|
| `src/orders/ratelimit.py` | New. Token bucket per API key, returns 429 with `Retry-After`. Config: `RATE_LIMIT_RPS`, `RATE_LIMIT_BURST` |
| `src/orders/main.py` | Middleware calling the bucket on `/orders/*` |
| `src/netcost/waf_cost.py` | New. Cost under both pricing models |
| `loadtest/burst.py` | New. Burst helpers printing a status-code histogram |
| `infra/` | `wafv2.CfnWebACL` (REGIONAL), `CfnWebACLAssociation` to the ALB, DynamoDB `on_demand_throughput` |

#### Implementation checklist

- [ ] **6.1 Create the regional web ACL with a rate-based rule and attach it to the ALB.**
  - **Console path:** **Services → AWS WAF → Web ACLs** (may read **Protection packs**) **→ Create web ACL → Resource type** Regional resources → **Region** Asia Pacific (Sydney) → **Name** `saa-d4-p3-acl` → **Add AWS resources** the ALB → **Add rules → Add my own rules → Rule type** Rate-based rule → **Name** `per-ip-rate` → **Rate limit** `300` → **Evaluation window** 5 minutes → **Request aggregation** Source IP address → **Action** Block → **Default action** Allow → **Tags** Project → **Create**.
  - **CLI/Boto3 path:**
    ```bash
    cat > waf-rules.json <<'EOF'
    [{"Name":"per-ip-rate","Priority":0,
      "Statement":{"RateBasedStatement":{"Limit":300,"EvaluationWindowSec":300,"AggregateKeyType":"IP"}},
      "Action":{"Block":{}},
      "VisibilityConfig":{"SampledRequestsEnabled":true,"CloudWatchMetricsEnabled":true,"MetricName":"per-ip-rate"}}]
    EOF
    ACL_ARN=$(aws wafv2 create-web-acl --scope REGIONAL --region ap-southeast-2 --name saa-d4-p3-acl \
      --default-action Allow={} --rules file://waf-rules.json \
      --visibility-config SampledRequestsEnabled=true,CloudWatchMetricsEnabled=true,MetricName=saa-d4-p3-acl \
      --tags Key=Project,Value=saa-d4-p3 --query 'Summary.ARN' --output text)
    aws wafv2 associate-web-acl --region ap-southeast-2 --web-acl-arn "$ACL_ARN" --resource-arn "$ALB_ARN"
    ```
- [ ] **6.2 Set the DynamoDB maximum throughput for the throttling test.**
  - **Console path:** **DynamoDB → Tables → saa-d4-p3-orders → Additional settings → Read/write capacity → Edit → Maximum table throughput** read `1` → **Save changes**.
  - **CLI/Boto3 path:** `aws dynamodb update-table --table-name saa-d4-p3-orders --on-demand-throughput MaxReadRequestUnits=1,MaxWriteRequestUnits=100`. Restore to `200` and `200` after the test.
- [ ] **6.3 Run the three bursts in order.**
  - **Console path:** **AWS WAF → Web ACLs → saa-d4-p3-acl → Sampled requests** shows blocked requests. **DynamoDB → Tables → Monitor → Throttled requests**.
  - **CLI/Boto3 path:**
    ```bash
    # Layer 2: 50 requests in 5 s from one API key (RATE_LIMIT_RPS=5, burst 10), under the WAF limit
    for i in $(seq 1 50); do curl -s -o /dev/null -w '%{http_code}\n' -H 'X-Api-Key: key-a' http://$ALB_DNS/orders/o-1; sleep 0.1; done | sort | uniq -c
    curl -s -D - -o /dev/null -H 'X-Api-Key: key-a' http://$ALB_DNS/orders/o-1 | grep -i retry-after
    # Layer 3: 100 reads of unknown order IDs over about 10 s with the app limit set high
    uv run python loadtest/burst.py --url http://$ALB_DNS/orders/ --unique-keys 100 --seconds 10
    aws cloudwatch get-metric-statistics --namespace AWS/DynamoDB --metric-name ReadThrottleEvents \
      --dimensions Name=TableName,Value=saa-d4-p3-orders --start-time "$(date -u -d '10 minutes ago' +%Y-%m-%dT%H:%M:%SZ)" \
      --end-time "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --period 60 --statistics Sum
    # Layer 1: wait 5 minutes, then 600 requests in about 30 s from one IP
    for i in $(seq 1 600); do curl -s -o /dev/null -w '%{http_code}\n' http://$ALB_DNS/orders/o-1; done | sort | uniq -c
    ```
- [ ] **6.4 Compute the WAF cost under both pricing models** for your build hours and for 100 million requests a month (`waf_cost.py`).

#### Verify

```bash
aws wafv2 get-web-acl --scope REGIONAL --region ap-southeast-2 --name saa-d4-p3-acl --id <ACL_ID> \
  --query 'WebACL.Rules[].[Name,Statement.RateBasedStatement.Limit]'
# expect: [["per-ip-rate", 300]]
aws wafv2 get-web-acl-for-resource --region ap-southeast-2 --resource-arn "$ALB_ARN" --query 'WebACL.Name'
# expect: "saa-d4-p3-acl"
# Layer 1 histogram: 200 for roughly the first 300 requests, then 403 (a few extra pass before WAF updates)
# Layer 2 histogram: 200 for about the burst size, then 429 with a Retry-After header
```

#### Cost trap and teardown

A web ACL bills prorated hourly and per request (pricing in the table above). Delete the association and the ACL at teardown (`aws wafv2 disassociate-web-acl --resource-arn $ALB_ARN`, then `aws wafv2 delete-web-acl --id <ID> --lock-token <TOKEN> --scope REGIONAL --name saa-d4-p3-acl`). Restore the DynamoDB maximum throughput.

---

### Milestone 7: Audit cross-zone traffic

**Skill:** 4.4.3 (same-AZ routing and cross-zone audit).

#### Why this matters

A task in AZ b reading a cache node in AZ a pays US$0.02 per GB for every response, and a private subnet whose default route points at the other zone's NAT gateway pays the same on every internet byte, while also losing its zone's availability. Neither shows up as a line item with a name. You find them by asking the service which zone it is in and by auditing the route tables.

#### How it works

```
Each response carries X-Task-AZ (from the ECS task metadata endpoint v4 "AvailabilityZone") and X-Cache-AZ (the AZ of the node that served the read, from task env vars).
Sample 10,000 requests:   cross-zone share = count(X-Task-AZ != X-Cache-AZ) / 10,000
Monthly cost = share x requests per month x payload bytes / 1e9 x US$0.02
   (requests per month taken from the guide's traffic: about 300 rps for 4.5 hours a day on 22 weekdays = 106.9 million, an assumption you can change)

check_nat_routes.py:  for every private subnet: default route target -> NAT gateway -> its subnet -> its AZ; flag when it differs from the subnet's own AZ.
```

- With one cache node in AZ a, roughly half of the cache reads (the tasks in AZ b) cross zones. After the fix (a replica in AZ b and same-AZ reads, D5) the share should fall to the writes and misses that still go to the primary.
- Why an ALB is fine: cross-zone traffic between an ALB and its targets is not charged (guide).

#### What changes

| File | What changes |
|---|---|
| `check_nat_routes.py` | New (root script). Flags mismatched default routes. Exit code 1 on a mismatch |
| `src/orders/cache.py` | AZ-aware read endpoint selection (reads from the same-AZ node, writes to the primary) |
| `src/orders/main.py` | `X-Task-AZ` and `X-Cache-AZ` response headers |
| `loadtest/az_sample.py` | New. 10,000 requests, counts the pairs, prints share and monthly cost |
| `tests/test_nat_routes.py` | New (only if D8 is yes), with a faked EC2 client |
| `infra/` | `CACHE_PRIMARY_AZ`, `CACHE_REPLICA_AZ`, replica endpoint environment variables on the task definition |

#### Implementation checklist

- [ ] **7.1 Sample before the fix.**
  - **Console path:** none (this reads response headers). **CloudWatch Logs Insights** on `/ecs/saa-d4-p3/orders` can count the AZ pairs if the app logs them.
  - **CLI/Boto3 path:** `uv run python loadtest/az_sample.py --base-url http://$ALB_DNS --n 10000 --payload-bytes <measured> --out loadtest/az-before.json`
- [ ] **7.2 Apply the fix (D5): add a read replica in AZ b.**
  - **Console path:** **Services → ElastiCache → Valkey caches → saa-d4-p3-cache → Actions → Add replicas → Number of replicas** 1 → **Availability zone** ap-southeast-2b → **Add**.
  - **CLI/Boto3 path:**
    ```bash
    aws elasticache increase-replica-count --replication-group-id saa-d4-p3-cache --new-replica-count 1 --apply-immediately
    aws elasticache wait replication-group-available --replication-group-id saa-d4-p3-cache
    aws elasticache describe-replication-groups --replication-group-id saa-d4-p3-cache \
      --query 'ReplicationGroups[0].NodeGroups[0].NodeGroupMembers[].[CacheClusterId,PreferredAvailabilityZone,CurrentRole,ReadEndpoint.Address]' --output table
    ```
    If AWS placed the replica in AZ a, remove it and re-add with `--replica-configuration NewReplicaCount=1,PreferredAvailabilityZones=ap-southeast-2b`. Put the replica endpoint and AZs into the task definition and redeploy (Project 2 step 3.7).
- [ ] **7.3 Sample again** and compare share and cost: `... --out loadtest/az-after.json`.
- [ ] **7.4 Run the route audit.**
  - **Console path:** **VPC → Route tables →** open each private table and read the `0.0.0.0/0` target and its subnet's AZ.
  - **CLI/Boto3 path:** `uv run python check_nat_routes.py --vpc-id $VPC` (expect "no mismatched routes"; in the final NAT-free design it also reports "no NAT default routes found").

#### Verify

```bash
python -c "import json;a=json.load(open('loadtest/az-before.json'));b=json.load(open('loadtest/az-after.json'));print(a['cross_zone_share'],b['cross_zone_share'],a['monthly_cost_usd'],b['monthly_cost_usd'])"
# expect: the share and the modeled cost fall after the fix
uv run python check_nat_routes.py --vpc-id $VPC ; echo "exit=$?"     # expect: exit=0 in the final design
```

#### Cost trap and teardown

The replica node is US$0.0192 per hour (guide price for `cache.t4g.micro`). Delete the replication group at teardown.

---

### Milestone 8: Decide the head-office link

**Skills:** 4.4.2 (internet, VPN or Direct Connect), 4.4.7 (bandwidth allocation).

#### Why this matters

Direct Connect needs a physical circuit, takes weeks to provision, and its port bills hourly from the day it is ordered, so the wrong answer is a four-figure annual mistake and a month of delay. A model that prints every option's cost at your real volume, and the volume where the answer flips, is the cheap way to be right.

#### How it works

```
inputs : --gb-per-month 4096  --peak-gbps 0.7  (and optional --lead-time-weeks, --need-encryption)
prices : Sydney, from the guide
  internet egress           US$0.114 per GB (first 10 TB)
  Site-to-Site VPN          US$0.05 per hour per connection (US$36.50 a month), two tunnels, each up to 1.25 Gbps, data at the internet rate
  2 VPN connections + ECMP on a Transit Gateway   US$0.05 per hour each, plus attachment US$0.07 per hour and US$0.02 per GB; needs BGP; for more than 1.25 Gbps
  large bandwidth VPN       US$0.60 per hour per connection, up to 5 Gbps per tunnel, not in every Region
  Direct Connect dedicated 1 Gbps   US$0.30 per hour (about US$219 a month) plus US$0.042 per GB out to an Australian location; weeks of lead time
  Direct Connect hosted     from US$0.03 per hour at 50 Mbps; the 1 Gbps hosted price is NOT in the guide: read it from the Price List API
Expected lines at 4,096 GB (derived from the guide prices, partner and cross-connect fees excluded):
  internet                    4,096 x 0.114            = US$466.94
  one VPN                     36.50 + 466.94           = US$503.44
  Direct Connect 1 Gbps       219.00 + 4,096 x 0.042   = US$391.03
  break-even volume (DX 1 Gbps against internet)       = 219 / (0.114 - 0.042) = about 3,042 GB a month
A 700 Mbps peak fits in one VPN tunnel (1.25 Gbps), so ECMP and large tunnels are not needed. The model must say so.
```

- Direct Connect is not encrypted by default, and a single connection is a single point of failure (guide). If requirement A6 changes, the answer changes.
- The recommendation is the **cheapest option that meets the stated requirements**. State the requirements before the answer.

#### What changes

| File | What changes |
|---|---|
| `link_model.py` | New (root script). Takes the three inputs, prints a cost line for every option and the break-even volume, flags options that miss the peak or the lead time |
| `tests/test_link_model.py` | New (only if D8 is yes). The three expected lines above, and the break-even |
| `README.md` | The requirements, the table, the recommendation |

#### Implementation checklist

No AWS resource is created in this milestone, so there are no console or CLI resource steps. The model only reads prices (the Price List API, `us-east-1`).

- [ ] **8.1 Write `link_model.py`** with the options above and a `--price-source guide|live` flag.
- [ ] **8.2 Read the hosted Direct Connect price** for the 1 Gbps size from the Price List API (service code for Direct Connect) and add it. If you cannot find it, mark that line "price not available" instead of guessing.
- [ ] **8.3 Run it for 4 TB a month and 700 Mbps and write the recommendation** with the stated requirements (A6) and the break-even volume.

#### Verify

```bash
uv run python link_model.py --gb-per-month 4096 --peak-gbps 0.7
# expect: a cost line for each option, internet about 466.94, one VPN about 503.44, Direct Connect 1 Gbps about 391.03, and a break-even near 3,042 GB
```

#### Cost trap and teardown

Do not provision a Direct Connect port or a VPN. The model is free (Price List calls are free).

---

### Milestone 9: Test failure and publish the before and after

**Failure-test milestone.** Skills: 4.4.1, 4.4.3, 4.4.5.

#### Why this matters

Gateway endpoints are routes, and routes can be deleted or never attached to a new subnet. The day it happens nothing breaks, the traffic just quietly goes back through NAT at US$0.059 per GB. Likewise a route table copied from the wrong template can send a subnet through the other zone's NAT. You want the audit script to catch both, and you want to have seen the cost jump once.

#### How it works

```
Test 1: restore two temporary NAT gateways (under one hour). Remove the S3 gateway endpoint from the private route tables.
        Force a redeployment so the tasks pull image layers (ECR serves layers from S3).
        NAT BytesInFromDestination jumps back by the layer traffic.   Restore the endpoint, bytes fall again.
Test 2: re-point the AZ b private route table's default route at the AZ a NAT gateway.
        check_nat_routes.py reports: subnet priv-b (ap-southeast-2b) default route -> nat-a (ap-southeast-2a)   exit code 1
Publish: destroy everything, write the table:
   design | NAT GB per hour (measured) | cost per hour | modeled cost per month (730 h) | price date
   baseline (2 NAT)            | ... | ...
   gateway endpoints + 2 NAT   | ... | ...
   final (no NAT, 3 interface endpoints + 2 gateway endpoints) | ... | ...
```

- DynamoDB traffic under load would also jump if you removed the DynamoDB endpoint instead, without needing a redeployment. The guide says S3, so test S3 with a forced redeployment, and mention the alternative.

#### What changes

| File | What changes |
|---|---|
| `README.md` | Before and after table with measured inputs, the failure-test evidence, the decisions, the price date |
| `scripts/final_table.py` | New. Builds the table from the saved JSON files |

#### Implementation checklist

- [ ] **9.1 Restore two temporary NAT gateways and routes** (same commands as M1 step 1.2: allocate two Elastic IPs, `create-nat-gateway`, `create-route` on `$RTA` and `$RTB`; keep the new IDs as `$NATA2` and `$NATB2`). Console path: **VPC → NAT gateways → Create NAT gateway** (Subnet public, Connectivity type Public, **Allocate Elastic IP**), then **Route tables → Routes → Edit routes → Add route** `0.0.0.0/0` → NAT gateway.
- [ ] **9.2 Remove the S3 endpoint route and redeploy under load.**
  - **Console path:** **VPC → Endpoints →** `saa-d4-p3-s3` **→ Route tables → Manage route tables →** untick both → **Modify route tables**. Then **ECS → Services → orders → Update service → Force new deployment**.
  - **CLI/Boto3 path:**
    ```bash
    S3E=$(aws ec2 describe-vpc-endpoints --filters Name=tag:Name,Values=saa-d4-p3-s3 --query 'VpcEndpoints[0].VpcEndpointId' --output text)
    aws ec2 modify-vpc-endpoint --vpc-endpoint-id $S3E --remove-route-table-ids $RTA $RTB
    START=$(date -u +%Y-%m-%dT%H:%M:%SZ)
    uv run python loadtest/run.py --base-url http://$ALB_DNS --rate 300 --duration 600 --mix get=90,post=10 --out loadtest/s3-removed.json &
    sleep 60; aws ecs update-service --cluster saa-d4-p3 --service orders --force-new-deployment; wait
    uv run python -m netcost.nat_bytes --nat $NATA2 $NATB2 --start $START --end "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --compare loadtest/final-nat.json
    aws ec2 modify-vpc-endpoint --vpc-endpoint-id $S3E --add-route-table-ids $RTA $RTB
    ```
- [ ] **9.3 Break a route and run the audit.**
  - **Console path:** **VPC → Route tables →** `priv-b` **→ Routes → Edit routes →** change the `0.0.0.0/0` target to the AZ a NAT gateway → **Save**.
  - **CLI/Boto3 path:**
    ```bash
    aws ec2 replace-route --route-table-id $RTB --destination-cidr-block 0.0.0.0/0 --nat-gateway-id $NATA2
    uv run python check_nat_routes.py --vpc-id $VPC ; echo "exit=$?"      # expect a mismatch line and exit=1
    aws ec2 replace-route --route-table-id $RTB --destination-cidr-block 0.0.0.0/0 --nat-gateway-id $NATB2
    ```
- [ ] **9.4 Remove the temporary NAT gateways** (M4 step 4.2 commands).
- [ ] **9.5 Destroy everything** (Section 7 teardown) and write the README table.

#### Verify

```bash
aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=saa-d4-p3 --region ap-southeast-2
# expect: {"ResourceTagMappingList": []}
aws ec2 describe-nat-gateways --filter Name=state,Values=available --query 'NatGateways[?Tags[?Value==`saa-d4-p3`]].NatGatewayId'
# expect: []
```

#### Cost trap and teardown

Temporary NAT gateways are US$0.118 an hour plus processing. Keep them under one hour. Do not leave the AZ-mismatched route in place.

---

## 6. Definition of done (checkable commands, from the workshop)

| # | Check | Command and expected result |
|---|---|---|
| 1 | NAT baseline | CloudWatch shows `BytesOutToDestination` (and the other three) for each NAT gateway in the baseline run. The README's baseline cost equals hours plus processing computed from those bytes at US$0.059 per hour and per GB |
| 2 | Gateway endpoints | `aws ec2 describe-vpc-endpoints --filters Name=tag:Project,Values=saa-d4-p3` lists gateway endpoints for S3 and DynamoDB and the interface endpoints you kept. A repeat of the load after M3 shows lower NAT bytes than M1 |
| 3 | NAT-free design | With the NAT gateways removed, `aws ecs describe-services` shows tasks at the desired count and CloudWatch Logs still receives events. The README states the break-even gigabytes for each interface endpoint |
| 4 | CloudFront | `curl -sI https://<distribution>/status` shows `X-Cache: Hit from cloudfront` on the second request. `/orders/123` shows Miss or Bypass every time. The README gives origin requests per 1,000 viewer requests |
| 5 | Throttling | A burst from one address returns 403 from WAF once the limit is crossed. A key over its quota gets 429 with `Retry-After`. `aws wafv2 get-web-acl` shows the rate-based rule attached to the ALB |
| 6 | Route audit | `uv run python check_nat_routes.py` reports no mismatched routes in the final design and reports the mismatch you created in M9. The cross-zone share before and after the fix is in the README with a monthly cost |
| 7 | Link model | `uv run python link_model.py --gb-per-month 4096 --peak-gbps 0.7` prints a cost line for every option and a break-even volume. The README's recommendation matches the cheapest option that meets the stated requirements |
| 8 | Final table | Lists baseline, gateway-endpoint and final cost per hour and per month with measured inputs, and states the price date |
| 9 | Teardown | `aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=saa-d4-p3` returns nothing, and `aws ec2 describe-nat-gateways` shows no `available` gateway |

---

## 7. Cost and teardown

### Expected spend (guide): US$2 to US$5 across two sessions

| Item (guide figures) | Amount |
|---|---|
| Two NAT gateways | about US$0.118 an hour plus US$0.059 per GB |
| Three interface endpoints in two zones | about US$0.078 an hour |
| ALB and tasks from Project 2 | about US$0.07 an hour |
| WAF web ACL (prorated) | about US$0.008 an hour through January 2027, US$0.01 an hour from February (derived, plus US$0.60 per million requests) |
| Public IPv4 (NAT gateways, ALB) | US$0.005 per hour each |
| CloudFront and DynamoDB | inside free allowances |
| VPC Flow Logs, CloudWatch | cents |
| **Not in the guide's estimate (A4):** Valkey nodes | US$0.0192 per hour each, two while the replica exists (derived: about US$0.04 an hour) |

### Cost traps

| Trap | Why it bills | Guard |
|---|---|---|
| NAT gateways left running | Hourly even with no traffic | Delete, then release the Elastic IPs |
| Interface endpoints left behind | US$0.013 per AZ-hour each | Delete at the end of every session |
| ALB left running | Hourly plus two IPv4 addresses | Destroy the stack |
| Wrong delete order | A distribution must be disabled and deployed before deletion. A VPC will not delete while endpoints, ENIs or NAT gateways remain | Tear down with the tool that created the stack |
| WAF pricing model | Per web ACL through 31 Jan 2027, per resource from 1 Feb 2027 | Check on the build day |
| VPC Flow Logs | Delivery and storage | One short window, then delete |
| Responses from CloudFront or ALB to your laptop | Internet egress US$0.114 per GB beyond the free allowance | Small payloads |
| Direct Connect | Port hours from order time | Model only |

### Full teardown (console and CLI)

- **Console:** **CloudFront** disable, wait, delete the distribution. **AWS WAF** delete the association and the web ACL. **ECS** delete services and cluster. **EC2 → Load Balancers** delete the ALB and target group. **ElastiCache** delete the replication group and subnet group. **DynamoDB** delete the table. **VPC → Endpoints** delete all endpoints. **VPC → NAT gateways** delete, then **Elastic IPs** release. **VPC → Your VPCs** delete the VPC (it removes subnets, route tables, IGW and security groups). **ECR** delete the repository. **CloudWatch Logs** delete the log group. **IAM** delete the roles.
- **CLI:**
  ```bash
  aws wafv2 disassociate-web-acl --region ap-southeast-2 --resource-arn $ALB_ARN
  TOKEN=$(aws wafv2 get-web-acl --scope REGIONAL --region ap-southeast-2 --name saa-d4-p3-acl --id <ACL_ID> --query LockToken --output text)
  aws wafv2 delete-web-acl --scope REGIONAL --region ap-southeast-2 --name saa-d4-p3-acl --id <ACL_ID> --lock-token $TOKEN
  CFG=$(aws cloudfront get-distribution-config --id $DIST_ID); ETAG=$(echo "$CFG" | python3 -c 'import sys,json;print(json.load(sys.stdin)["ETag"])')
  echo "$CFG" | python3 -c 'import sys,json;c=json.load(sys.stdin)["DistributionConfig"];c["Enabled"]=False;print(json.dumps(c))' > cfg.json
  aws cloudfront update-distribution --id $DIST_ID --if-match "$ETAG" --distribution-config file://cfg.json
  aws cloudfront wait distribution-deployed --id $DIST_ID
  ETAG=$(aws cloudfront get-distribution --id $DIST_ID --query ETag --output text); aws cloudfront delete-distribution --id $DIST_ID --if-match "$ETAG"
  aws ecs update-service --cluster saa-d4-p3 --service orders --desired-count 0; aws ecs delete-service --cluster saa-d4-p3 --service orders --force
  aws ecs delete-cluster --cluster saa-d4-p3
  aws elbv2 delete-load-balancer --load-balancer-arn $ALB_ARN; aws elbv2 delete-target-group --target-group-arn $TG_ARN
  aws elasticache delete-replication-group --replication-group-id saa-d4-p3-cache
  aws dynamodb delete-table --table-name saa-d4-p3-orders
  aws ec2 delete-vpc-endpoints --vpc-endpoint-ids $(aws ec2 describe-vpc-endpoints --filters Name=tag:Project,Values=saa-d4-p3 --query 'VpcEndpoints[].VpcEndpointId' --output text)
  aws ec2 delete-nat-gateway --nat-gateway-id $NATA2 ; aws ec2 delete-nat-gateway --nat-gateway-id $NATB2   # only if the M9 gateways exist
  aws ec2 release-address --allocation-id <EIP_ID>     # after the gateways read "deleted"
  aws elasticache delete-cache-subnet-group --cache-subnet-group-name saa-d4-p3
  # then security groups, route tables, subnets, IGW (detach first), VPC, ECR repo (--force), log group, IAM roles, flow-log bucket
  ```
  With CDK: `cd infra && cdk destroy --all`.

### After every session

- [ ] `aws ec2 describe-nat-gateways --filter Name=state,Values=available,pending` shows none of yours.
- [ ] `aws ec2 describe-vpc-endpoints --filters Name=tag:Project,Values=saa-d4-p3` returns nothing (or only what you meant to keep for the next hour).
- [ ] `aws elbv2 describe-load-balancers` shows no `saa-d4-p3` ALB.
- [ ] `aws ec2 describe-addresses --filters Name=tag:Project,Values=saa-d4-p3` returns no unattached Elastic IPs.
- [ ] `aws cloudfront list-distributions --query 'DistributionList.Items[?Comment==`saa-d4-p3`]'` returns nothing.
- [ ] `aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=saa-d4-p3` returns nothing.

---

## 8. Exam tie-in

### When to choose each service over its nearest alternative

| Service used | Choose it over | When |
|---|---|---|
| One NAT gateway per AZ | One shared NAT gateway, NAT instance, Regional NAT gateway | "Highly available outbound access": one per AZ, each route table pointing at its own. Shared or instance for non-production |
| Gateway endpoint (S3, DynamoDB) | NAT gateway, interface endpoint | Traffic mostly to S3 or DynamoDB: free, no hourly or per-GB charge |
| Interface endpoint (PrivateLink) | NAT gateway | Per-service traffic above about 390 GB a month in two AZs, or you want to remove NAT entirely, or private access is a security requirement |
| CloudFront (Price Class All) | Direct S3 or ALB egress, Global Accelerator | Cacheable content for a user base: free origin fetch and an allowance. Price Class 100 or 200 would exclude Australian edges. Global Accelerator for non-cacheable or non-HTTP traffic |
| AWS WAF rate-based rule | API Gateway throttling, app limits | One abusive IP address. WAF cannot tell customers apart |
| API Gateway usage plans or an in-app bucket | WAF | Per API key or customer tier |
| DynamoDB on-demand maximum throughput | Provisioned mode | Cap spend on an on-demand table without giving up pay-per-use |
| Site-to-Site VPN | Direct Connect | Fast start, encryption, backup link, modest volume |
| Direct Connect | VPN, internet | Steady multi-terabyte monthly transfer out (break-even about 3 TB for a 1 Gbps port) or consistent latency, and weeks of lead time are fine |
| Hosted Direct Connect | Dedicated port | Under 1 Gbps needed, through a partner |
| ECMP VPN on Transit Gateway | Large bandwidth VPN tunnel | More than one tunnel's 1.25 Gbps. Large tunnel (up to 5 Gbps) when ECMP is not wanted and the Region offers it |
| VPC peering | Transit Gateway | Two or three VPCs with heavy traffic: no hourly charge. TGW for many VPCs or hybrid hubs (US$0.07 per attachment-hour and US$0.02 per GB) |

### Exam-style scenarios this project makes concrete

1. **"NAT gateway charges are high; traffic is mainly to S3 and ECR; what reduces cost without reducing availability?"** Gateway endpoint for S3 (and DynamoDB), interface endpoints for ECR. Keep the NAT per AZ unless nothing else needs it. M3 and M4 gave the bytes.
2. **A dev VPC with a three-zone NAT design that needs no availability.** One NAT gateway (or a NAT instance), and its cross-AZ cost. M4's hours arithmetic and the guide's shared-gateway example.
3. **Static assets served from the ALB or S3 with high egress, audience in Australia.** CloudFront with Price Class All. M5 measured the origin offload.
4. **One client floods a pay-per-request API.** WAF rate-based rule per IP, usage plans per key, DynamoDB maximum throughput. M6 produced 403, 429 and throttled reads.
5. **A branch office needs about 4 TB a month out of AWS and 700 Mbps.** Compare internet, VPN and Direct Connect on cost and lead time. M8's break-even near 3 TB.

---

## 9. Risks and unverified items

| # | Item | Status |
|---|---|---|
| R1 | **The workshop names two NAT metrics, but NAT emits four, and billing counts bytes in either direction.** `BytesOutToDestination` plus `BytesInFromSource` miss the download direction (image pulls, S3 reads) | Plan records all four, prices `BytesInFromSource + BytesInFromDestination`, cross-checks with the other pair, and reconciles against Cost Explorer `NatGateway-Bytes`. The interpretation of which pair equals the billed GB is mine: confirm against the day-after bill |
| R2 | **The workshop's P3 does not mention the cache node but M7 audits "the AZ of the cache node".** Its US$2 to US$5 estimate omits it | A4. Valkey nodes added and priced |
| R3 | **The workshop says "run milestones 1 to 4 in one session and tear down at the end of it", but M5 to M7 need a running service and M9 needs NAT again** | Session plan A, B, C above. NAT metrics persist in CloudWatch for 15 months, so session A's numbers survive teardown |
| R4 | **Removing NAT makes all three interface endpoints mandatory**, so "keep only those that pay" cannot apply once NAT is gone | Section M4 explains: compare whole designs B and C |
| R5 | WAF pricing: through 31 January 2027 per web ACL, rule and request. From 1 February 2027, US$0.01 per hour per protected resource and US$0.60 per million requests | Verified on the AWS WAF pricing page. The US$5 web ACL and US$1 rule monthly prices come from an AWS solution cost page (not the pricing page tab), so confirm them on the "pricing through January 31, 2027" tab on build day |
| R6 | WAF rate evaluation is approximate: the minimum limit is 10, valid windows are 60, 120, 300 and 600 seconds, and a few extra requests pass before blocking starts | Verified in the WAF developer guide. Set test thresholds with margin |
| R7 | WAF console naming ("Web ACLs" against "Protection packs") | Console labels not verified. The CLI path is the reliable one |
| R8 | CloudFront managed policy IDs `658327ea-f89d-4fab-a63d-7e88639e58f6` (CachingOptimized) and `4135ea2d-6df8-44a3-9df3-4b5a84be39ad` (CachingDisabled) | CachingOptimized ID is from Lab 4.3. The other two IDs (CachingDisabled and AllViewerExceptHostHeader) are from memory: confirm with `list-cache-policies --type managed` and `list-origin-request-policies --type managed` before use |
| R9 | CloudFront to ALB over plain HTTP, and an ALB open to the internet | A5, learning shortcut |
| R10 | Hosted Direct Connect 1 Gbps price, and partner and cross-connect fees, are not in the guide | Read from the Price List API, or marked "not available" |
| R11 | The always-free CloudFront allowance (1 TB out, 10 million requests) | From the guide. Not re-verified |
| R12 | `increase-replica-count` AZ placement | May put the replica in AZ a. The plan checks and corrects |
| R13 | Account plan (Free or Paid) may restrict services | Check `aws freetier get-account-plan-state` first |
| R14 | Interface endpoint billed bytes | `BytesProcessed` in the `AWS/PrivateLinkEndpoints` namespace is documented as the bytes billed to the endpoint owner, both directions (verified). Used for the "after" figures in M4 |
