# Domain 2, Project 2: A self-healing, three-zone web application

**Status:** Draft, awaiting user approval. No code, folders, or AWS resources exist yet.

## The goal in plain English

**What you are building:** Imagine a furniture retailer whose product catalog and checkout run as a web service that other businesses also call. Today it sits on one server with its database on the same machine. You will rebuild it to run across three separate data centres (zones) in Sydney, behind a traffic splitter (a load balancer), with a standby database copy and a fast cache for product pages.

**Why it is worth building:** The retailer has had three outages in a year: a full disk, a patch reboot during a sale, and a bad release deployed by hand. It has now promised a wholesale customer 99.9% monthly availability, with a service credit if it misses.

**What you will have at the end:**
- A server you shut down, and the site keeps working while a replacement appears by itself.
- A whole zone you cut off, with the site still serving and the database switching to its copy in under a minute.
- A bad release that rolls itself back.
- A dashboard that shows availability against the 99.9% promise, and a written cost comparison showing why three zones cost less than a full second copy.

**What you will learn for the exam:** Questions like "the application must stay available if an Availability Zone fails" or "which design gives high availability at the lowest cost".

| Item | Value |
|---|---|
| Source of truth | `docs/domain/saa-c03-domain2-study-guide.html`, section `project-2` |
| Exam domain | Domain 2: Design Resilient Architectures |
| Exam tasks | Task 2.2 (primary), Task 2.1 (secondary) |
| Exam skills | 2.2.1 golden AMI, instance refresh with rollback, IaC, drift check. 2.2.2 ASG, ALB, Aurora, ElastiCache across three AZs. 2.2.3 SLIs, alarms, outside-in canary. 2.2.4 NAT gateway per zone and a single-point-of-failure review. 2.2.5 Aurora replicas, PITR, AWS Backup. 2.2.7 RDS Proxy (optional). 2.1.2 target tracking and zone-loss capacity. 2.1.1 and 2.1.6 multi-tier design with cache, read/write split, edge. |
| Project folder | `resilient-web/` (new, independent: own `pyproject.toml`, `uv.lock`, `.python-version`, `.venv`, `src/`, `infra/`, `tests/`, `README.md`) |
| Region | `ap-southeast-2` (Sydney), three AZs. No second Region. CloudFront is global. |
| Tag and name prefix | Every resource: tag `Project=saa-d2-p2`, name prefix `saa-d2-p2-` |
| Read first (guide Chapter 2) | `t22-concepts`, `t22-global-infra`, `t22-spof`, `t22-compute-ha`, `t22-immutable`, `t22-data-ha`, `t22-patterns`, `t22-proxy-throttling`, `t22-visibility`. Chapter 1: `t21-load-balancing`, `t21-scaling`, `t21-caching`, `t21-edge`. Lab 2.1 (RDS failover probe) is the model for the failover probe. |
| Domain 1 habits to reuse | Budgets alert, tag finder (Lab 0.3), VPC building blocks and segmentation |
| Modules copied from earlier work | If a Domain 1 Project 2 VPC module exists, **copy** it into `infra/` and extend it to three zones. Do not import across folders. (No such folder exists in this repo today, so the plan builds the network from scratch.) |
| Optional gap lab | Lab M.2 (drift detection, 10 minutes, free). Run it in Milestone 10 **before** destroying the stack, because it needs a deployed CloudFormation or CDK stack. |

Session setup (WSL2, zsh or bash, run from `resilient-web/`):

```bash
source .venv/bin/activate
export AWS_REGION=ap-southeast-2 AWS_DEFAULT_REGION=ap-southeast-2
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)   # never write this value into a file
export P=saa-d2-p2
touch infra/state.env && source infra/state.env     # resource IDs created below are appended here (git-ignored)
```

---

## 1. Goal and scope

### Technical inventory (reference, skip on first read)
The list below is the reference inventory. The milestones explain each piece.

A three-tier product catalog and checkout API for a furniture retailer that promises 99.9% monthly availability.

| Workshop requirement | Design answer |
|---|---|
| Survive loss of any instance or any AZ with no human action | ASG over three app subnets, ALB with health checks, health check type ELB |
| Surviving zones carry peak load, capacity plan written with cost | Capacity rule: any two zones carry peak (150% of peak running), written in the report |
| DB failover in under one minute, no committed order lost, 7-day recovery | Aurora PostgreSQL writer plus reader in another AZ, 7-day backups, PITR, AWS Backup plan |
| 95% reads served fast, cache failure must not break the API | ElastiCache Serverless for Valkey, cache-aside with 200 ms timeout, CloudFront 30 s TTL on `/products/*` |
| Releases replace servers and self-roll-back | Golden AMI, launch template versions, instance refresh with alarm-based auto rollback |
| Availability measurable, error budget alarm, outside-in probe | CloudWatch SLI alarms, burn-rate alarm, composite alarm, Synthetics canary through CloudFront |
| Cheaper than a full second copy | Three zones (150%) instead of two (200%), written cost comparison |

### Out of scope
WAF, Cognito, Aurora Global Database, Route 53, multi-Region failover (Project 3), Spot or Savings Plans (Domains 3 and 4), AWS App Runner (closed to new customers on 30 April 2026), Lambda behind the ALB (changes the failure modes), a CI/CD pipeline.

### Assumptions
- Sydney has three AZs and the account can run six 2-vCPU instances. A new account's EC2 vCPU quota can be as low as a handful of vCPUs, so request an increase in Milestone 1.
- Throwaway account if possible. Tell your team before you block a zone with a network ACL.
- The workshop's table says "2 instances per zone". The ASG spec says min 3, max 6. The plan reads these as: idle baseline 3 (one per zone), peak baseline 6 (two per zone) set before the drills. See Risks R2.
- The ALB listens on HTTP 80 and CloudFront uses `http-only` to the origin, because there is no domain or ACM certificate. This is a learning shortcut, written down in the README.

---

## 2. Open decisions for the user

| # | Decision | Options (one-line trade-off) | Default |
|---|---|---|---|
| D1 | Compute for the app tier | **EC2 ASG with a golden AMI** (teaches AMI pipeline, launch template versions, instance refresh, ELB health check type, you own patching by replacement). **ECS on Fargate** (no hosts, built-in rolling or blue/green with circuit breaker rollback, costs more per vCPU-hour). **ECS on EC2** (cheaper for steady load, you manage instances and tasks). **EKS** (only with Kubernetes, control plane fee). **Lambda behind the ALB** (no servers, needs RDS Proxy for Aurora, cold starts, 15-minute limit). **App Runner**: not an option (closed to new customers). **Step Functions**: not used (no multi-step workflow). | **EC2 ASG + golden AMI** |
| D2 | IaC (in `infra/`) | **CDK Python** (loops make three zones easy, L2 constructs set Multi-AZ and health checks). **CloudFormation** (one template, rollback built in). **Terraform** (one tool across accounts and Regions). **SAM**: poor fit for VPC and databases. **Console and CLI scripts** (workable for a throwaway, hard to repeat, and drift detection in Lab M.2 needs CloudFormation). Keep the Region and zone count as parameters either way. | **CDK Python**. The checklists show the Console and CLI path for every resource so you learn the API. |
| D3 | Interface | **FastAPI under uvicorn and systemd on the instance** (your usual stack). Flask or Django (same shape). API Gateway plus Lambda (changes the failure modes). | **FastAPI** |
| D4 | AMI baking | **Scripted `create-image` from a configured builder instance** (fewest moving parts, script is in the repo). **EC2 Image Builder** (managed pipeline, more setup, the exam service). **Packer** (declarative, extra tool). | **Scripted create-image** |
| D5 | Aurora instance type | **db.t4g.medium provisioned** (smallest burstable class for Aurora PostgreSQL in the docs, bills hourly). **Serverless v2** `db.serverless` with a low minimum (scales in small steps). | **db.t4g.medium** |
| D6 | Aurora reader in a third zone | **No** (cheaper, reader only in zone b). **Yes** (reader in zone c too, a third failover target). | **No** |
| D7 | Private access to instances during Milestone 1 | **EC2 Instance Connect Endpoint** (works when NAT is down, check its pricing before creating). **SSM Session Manager** (needs the NAT path or interface endpoints, so it cannot show the outage). | **EC2 Instance Connect Endpoint**, deleted after Milestone 1 |
| D8 | Latency SLO for the composite alarm | The workshop says "latency is bad" without a number. Proposed: p99 `TargetResponseTime` above 0.5 s. | **0.5 s** (confirm) |
| D9 | RDS Proxy (Milestone 10, optional) | **Skip** or **add and repeat drill c** (proxy cost is per vCPU-hour of the DB behind it). | **Skip unless you want it** |
| D10 | Unit tests | Do you want pytest tests for the FastAPI app (cache fallback, retry logic)? I will not add tests unless you say yes. | **Ask: not assumed** |

---

## 3. Architecture

```mermaid
flowchart TB
  U["Users"] --> CF["CloudFront (caches GET /products)"]
  CF --> ALB["Application Load Balancer, enabled in 3 zones"]
  subgraph VPC["VPC 10.20.0.0/16, ap-southeast-2"]
    subgraph A["Zone a"]
      PA["Public subnet: ALB node, NAT gateway"]
      EA["App subnet: 2 instances"]
      DA["Data subnet: Aurora writer"]
    end
    subgraph B["Zone b"]
      PB["Public subnet: ALB node, NAT gateway"]
      EB["App subnet: 2 instances"]
      DB["Data subnet: Aurora reader"]
    end
    subgraph C["Zone c"]
      PC["Public subnet: ALB node, NAT gateway"]
      EC["App subnet: 2 instances"]
      DC["Data subnet: Aurora reader (optional)"]
    end
  end
  ALB --> EA
  ALB --> EB
  ALB --> EC
  EA --> DA
  EB --> DA
  EC --> DA
  EA --> RC["ElastiCache Serverless (Valkey)"]
  EB --> RC
  EC --> RC
  DA -. "shared Aurora storage, 6 copies" .- DB
  DB -. "shared Aurora storage, 6 copies" .- DC
  SY["CloudWatch Synthetics canary"] --> CF
  AL["CloudWatch alarms and dashboard"] -.-> ALB
```

### Data path in plain English
1. A browser asks CloudFront for `GET /products/42`. CloudFront answers from its edge cache for 30 seconds. On a miss it forwards to the ALB (HTTP, origin protocol `http-only`).
2. The ALB has a node in each of three public subnets and cross-zone load balancing on. It sends the request to a healthy instance in any zone. Health check path `/health`, interval 10 s, unhealthy threshold 2, so a dead target leaves rotation in about 20 seconds.
3. The FastAPI process asks ElastiCache for `product:42` with a 200 ms timeout. A hit returns at once. A miss or any cache error reads Aurora through the **reader endpoint**, stores the row with a jittered TTL, and returns it.
4. `POST /orders` goes to the Aurora **cluster endpoint**, which always points at the writer. A failed connection is retried three times with jittered back-off.
5. Instances sit in private app subnets. Each zone has its own route table and NAT gateway, used for Secrets Manager, Parameter Store, and SSM. The data subnets have no internet route.
6. When a zone fails, the ALB drops that zone's targets, the ASG (health check type ELB) replaces them in the other zones, and Aurora promotes the reader in zone b. The cluster endpoint name does not change.

### Decisions the exam asks you to defend
| Decision | Chosen | Alternative that wins when |
|---|---|---|
| Three zones | Any two carry peak, 150% running | Two zones (200%) for a small workload where one extra instance is trivial, or a Region with two AZs |
| Aurora | Faster failover, reader endpoint, six-copy storage | RDS Multi-AZ instance: cheaper at small sizes, standby serves no reads. Multi-AZ DB cluster sits between them |
| Cache-aside with timeout | Cache is an optimization, never a dependency | Read-through or write-through when the cache must be authoritative |
| EC2 and golden AMI | Exercises ASG, immutability, instance refresh | Fargate: same resilience, no AMI or patching, built-in rollback |
| NAT per zone | No cross-zone dependency, no cross-zone data charge | One NAT gateway for a non-critical dev environment |
| Shallow health check for ALB | `/health` does not touch the DB | Deep check only for monitoring. A deep ALB check turns a DB blip into a total outage |

---

## 4. Milestones

### Milestone 1: A three-zone network, built wrong first

#### Why this matters
A single NAT gateway looks fine until its zone fails. Then every private subnet in every zone loses outbound access at once: no Secrets Manager, no Parameter Store, no package updates, no SSM. The retailer's last patch-night outage taught the same lesson about hidden shared dependencies. You will build the shortcut, break it, see the blast radius, then fix it.

#### How it works
```
WRONG                                     RIGHT
app-a app-b app-c                         app-a    app-b    app-c
   \    |    /                              |        |        |
   shared private route table            rt-a     rt-b     rt-c
   0.0.0.0/0 -> NAT in zone a              |        |        |
        |                                 NAT-a    NAT-b    NAT-c   (one per public subnet)
   zone a fails -> all three lose egress  zone a fails -> only zone a loses egress
```
Trigger: you delete the `0.0.0.0/0` route (simulating zone a's NAT dying). Caller sees: `curl` from the test instance in zone b times out. After the fix the same test from zone b still works while zone a's route is removed.

#### What changes
| File | What changes |
|---|---|
| `resilient-web/` | `uv init`, `uv add boto3 fastapi uvicorn psycopg[binary,pool] redis pydantic`, git repo, `.gitignore` (includes `infra/state.env`) |
| `infra/network.py` (CDK) | `ec2.Vpc` with `max_azs=3`, `nat_gateways=3` and three subnet tiers, parameterized by Region and `zone_count` |
| `docs/spof-review.md` | Table: hop, what fails, blast radius, fix |
| `tools/` | `connectivity_test.sh` (curl from the test instance) |

#### Implementation checklist
1. **Request the vCPU quota early** (six 2-vCPU instances, plus the builder and test instances, needs 16 or more).
   - **Console path:** **Services → Service Quotas → AWS services → Amazon Elastic Compute Cloud (Amazon EC2) → Running On-Demand Standard (A, C, D, H, I, M, R, T, Z) instances → Request increase at account level → Increase quota value** 32 → **Request**.
   - **CLI/Boto3 path:**
     ```bash
     aws service-quotas get-service-quota --service-code ec2 --quota-code L-1216C47A --query Quota.Value
     aws service-quotas request-service-quota-increase --service-code ec2 --quota-code L-1216C47A --desired-value 32
     ```
2. **Create the VPC, internet gateway, and nine subnets** (public `10.20.0-2.0/24`, app `10.20.10-12.0/24`, data `10.20.20-22.0/24`, one of each per zone).
   - **Console path:** **Services → VPC → Your VPCs → Create VPC → VPC only → Name** `saa-d2-p2-vpc` → **IPv4 CIDR** `10.20.0.0/16` → **Tags** `Project=saa-d2-p2` → **Create**. **Actions → Edit VPC settings → Enable DNS hostnames**. **Internet gateways → Create** `saa-d2-p2-igw` → **Actions → Attach to VPC**. **Subnets → Create subnet →** choose the VPC → add nine subnets (**Subnet name**, **Availability Zone**, **IPv4 subnet CIDR block**), for example `saa-d2-p2-public-a`, `ap-southeast-2a`, `10.20.0.0/24`.
   - **CLI/Boto3 path:**
     ```bash
     VPC=$(aws ec2 create-vpc --cidr-block 10.20.0.0/16 --tag-specifications "ResourceType=vpc,Tags=[{Key=Name,Value=$P-vpc},{Key=Project,Value=$P}]" --query Vpc.VpcId --output text)
     aws ec2 modify-vpc-attribute --vpc-id $VPC --enable-dns-hostnames
     IGW=$(aws ec2 create-internet-gateway --tag-specifications "ResourceType=internet-gateway,Tags=[{Key=Name,Value=$P-igw},{Key=Project,Value=$P}]" --query InternetGateway.InternetGatewayId --output text)
     aws ec2 attach-internet-gateway --internet-gateway-id $IGW --vpc-id $VPC
     echo "export VPC=$VPC IGW=$IGW" >> infra/state.env
     i=0
     for z in a b c; do
       U=$(echo $z | tr a-z A-Z)
       mk() { aws ec2 create-subnet --vpc-id $VPC --cidr-block $1 --availability-zone ${AWS_REGION}$z \
                --tag-specifications "ResourceType=subnet,Tags=[{Key=Name,Value=$P-$2-$z},{Key=Project,Value=$P}]" --query Subnet.SubnetId --output text; }
       echo "export PUB_$U=$(mk 10.20.$i.0/24 public) APP_$U=$(mk 10.20.1$i.0/24 app) DATA_$U=$(mk 10.20.2$i.0/24 data)" >> infra/state.env
       i=$((i+1))
     done
     source infra/state.env
     ```
3. **Public route table** (default route to the internet gateway, associated with the three public subnets).
   - **Console path:** **VPC → Route tables → Create route table → Name** `saa-d2-p2-public` → **Create** → **Routes → Edit routes → Add route** `0.0.0.0/0` → **Internet Gateway** → **Save**. **Subnet associations → Edit** tick the three public subnets.
   - **CLI/Boto3 path:**
     ```bash
     RT_PUB=$(aws ec2 create-route-table --vpc-id $VPC --tag-specifications "ResourceType=route-table,Tags=[{Key=Name,Value=$P-public},{Key=Project,Value=$P}]" --query RouteTable.RouteTableId --output text)
     aws ec2 create-route --route-table-id $RT_PUB --destination-cidr-block 0.0.0.0/0 --gateway-id $IGW
     for s in $PUB_A $PUB_B $PUB_C; do aws ec2 associate-route-table --route-table-id $RT_PUB --subnet-id $s >/dev/null; done
     echo "export RT_PUB=$RT_PUB" >> infra/state.env
     ```
4. **The shortcut: one NAT gateway in zone a and one shared private route table** (the wrong design, on purpose).
   - **Console path:** **VPC → Elastic IPs → Allocate Elastic IP address → Allocate** (tag `Project`). **VPC → NAT gateways → Create NAT gateway → Name** `saa-d2-p2-nat-a` → **Subnet** `saa-d2-p2-public-a` → **Connectivity type** Public → **Elastic IP allocation ID** the one above → **Create**. **Route tables → Create** `saa-d2-p2-private-shared` → **Edit routes → Add route** `0.0.0.0/0` → **NAT Gateway** `saa-d2-p2-nat-a` → **Subnet associations** tick all three app subnets.
   - **CLI/Boto3 path:**
     ```bash
     EIP_A=$(aws ec2 allocate-address --domain vpc --tag-specifications "ResourceType=elastic-ip,Tags=[{Key=Name,Value=$P-nat-a},{Key=Project,Value=$P}]" --query AllocationId --output text)
     NAT_A=$(aws ec2 create-nat-gateway --subnet-id $PUB_A --allocation-id $EIP_A --tag-specifications "ResourceType=natgateway,Tags=[{Key=Name,Value=$P-nat-a},{Key=Project,Value=$P}]" --query NatGateway.NatGatewayId --output text)
     aws ec2 wait nat-gateway-available --nat-gateway-ids $NAT_A
     RT_SHARED=$(aws ec2 create-route-table --vpc-id $VPC --tag-specifications "ResourceType=route-table,Tags=[{Key=Name,Value=$P-private-shared},{Key=Project,Value=$P}]" --query RouteTable.RouteTableId --output text)
     aws ec2 create-route --route-table-id $RT_SHARED --destination-cidr-block 0.0.0.0/0 --nat-gateway-id $NAT_A
     for s in $APP_A $APP_B $APP_C; do aws ec2 associate-route-table --route-table-id $RT_SHARED --subnet-id $s >/dev/null; done
     echo "export EIP_A=$EIP_A NAT_A=$NAT_A RT_SHARED=$RT_SHARED" >> infra/state.env
     ```
5. **Launch a test instance in zone b and reach it without the internet path** (EC2 Instance Connect Endpoint, decision D7). The instance has IMDSv2 required, no public IP, and only a security group that allows SSH from the endpoint's security group.
   - **Console path:** **VPC → Security groups → Create security group** `saa-d2-p2-eice-sg` (outbound TCP 22 to the test SG) and `saa-d2-p2-test-sg` (inbound TCP 22 from `saa-d2-p2-eice-sg`). **VPC → Endpoints → Create endpoint → Service category: EC2 Instance Connect Endpoint →** subnet `saa-d2-p2-app-b`, security group `saa-d2-p2-eice-sg`, **Preserve client IP** off → **Create**. **EC2 → Launch instance → Name** `saa-d2-p2-test-b` → **AMI** Amazon Linux 2023 → **Instance type** t3.micro → **Key pair** Proceed without → **Network settings → VPC** `saa-d2-p2-vpc`, **Subnet** `saa-d2-p2-app-b`, **Auto-assign public IP** Disable, **Security group** `saa-d2-p2-test-sg` → **Advanced details → Metadata version** V2 only → **Launch**.
   - **CLI/Boto3 path:**
     ```bash
     EICE_SG=$(aws ec2 create-security-group --group-name $P-eice-sg --description "EICE" --vpc-id $VPC --tag-specifications "ResourceType=security-group,Tags=[{Key=Project,Value=$P}]" --query GroupId --output text)
     TEST_SG=$(aws ec2 create-security-group --group-name $P-test-sg --description "M1 test instance" --vpc-id $VPC --tag-specifications "ResourceType=security-group,Tags=[{Key=Project,Value=$P}]" --query GroupId --output text)
     aws ec2 authorize-security-group-ingress --group-id $TEST_SG --protocol tcp --port 22 --source-group $EICE_SG
     aws ec2 authorize-security-group-egress --group-id $EICE_SG --protocol tcp --port 22 --source-group $TEST_SG
     aws ec2 revoke-security-group-egress --group-id $EICE_SG --protocol -1 --cidr 0.0.0.0/0
     aws ec2 create-instance-connect-endpoint --subnet-id $APP_B --security-group-ids $EICE_SG --no-preserve-client-ip \
       --tag-specifications "ResourceType=instance-connect-endpoint,Tags=[{Key=Project,Value=$P}]"
     TEST_I=$(aws ec2 run-instances --image-id resolve:ssm:/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64 \
       --instance-type t3.micro --subnet-id $APP_B --security-group-ids $TEST_SG --metadata-options HttpTokens=required,HttpEndpoint=enabled \
       --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=$P-test-b},{Key=Project,Value=$P}]" --query 'Instances[0].InstanceId' --output text)
     aws ec2 wait instance-running --instance-ids $TEST_I
     echo "export EICE_SG=$EICE_SG TEST_SG=$TEST_SG TEST_I=$TEST_I" >> infra/state.env
     aws ec2-instance-connect ssh --instance-id $TEST_I --connection-type eice --os-user ec2-user
     ```
   Inside the instance: `curl -m 5 -s https://checkip.amazonaws.com` prints the NAT zone-a Elastic IP.
6. **Break it, observe, then fix it.**
   ```bash
   aws ec2 delete-route --route-table-id $RT_SHARED --destination-cidr-block 0.0.0.0/0     # zone a's NAT "dies"
   # on the test instance in zone b:
   curl -m 5 -sS https://checkip.amazonaws.com || echo "NO EGRESS from zone b"
   ```
   Fix: one NAT gateway and one route table per zone. For each zone `b` and `c` allocate an Elastic IP and NAT gateway in `PUB_b` or `PUB_c`; create `RT_A`, `RT_B`, `RT_C` with `0.0.0.0/0` to the zone's own NAT; swap each app subnet's association.
   - **Console path:** repeat step 4's NAT and Elastic IP creation for zones b and c (**Name** `saa-d2-p2-nat-b`, `saa-d2-p2-nat-c`). **Route tables → Create route table** `saa-d2-p2-private-a`, `-b`, `-c`, each with `0.0.0.0/0` to its NAT. For each app subnet open **Route tables → saa-d2-p2-private-shared → Subnet associations → Edit** and move it: untick it there, then tick it on its own zone's table. Delete `saa-d2-p2-private-shared`.
   - **CLI/Boto3 path:**
     ```bash
     for z in a b c; do
       U=$(echo $z | tr a-z A-Z); eval PUB=\$PUB_$U APP=\$APP_$U
       if [ $z = a ]; then NAT=$NAT_A; else
         EIP=$(aws ec2 allocate-address --domain vpc --tag-specifications "ResourceType=elastic-ip,Tags=[{Key=Name,Value=$P-nat-$z},{Key=Project,Value=$P}]" --query AllocationId --output text)
         NAT=$(aws ec2 create-nat-gateway --subnet-id $PUB --allocation-id $EIP --tag-specifications "ResourceType=natgateway,Tags=[{Key=Name,Value=$P-nat-$z},{Key=Project,Value=$P}]" --query NatGateway.NatGatewayId --output text)
         aws ec2 wait nat-gateway-available --nat-gateway-ids $NAT
         echo "export EIP_$U=$EIP NAT_$U=$NAT" >> infra/state.env
       fi
       RT=$(aws ec2 create-route-table --vpc-id $VPC --tag-specifications "ResourceType=route-table,Tags=[{Key=Name,Value=$P-private-$z},{Key=Project,Value=$P}]" --query RouteTable.RouteTableId --output text)
       aws ec2 create-route --route-table-id $RT --destination-cidr-block 0.0.0.0/0 --nat-gateway-id $NAT
       ASSOC=$(aws ec2 describe-route-tables --route-table-ids $RT_SHARED --query "RouteTables[0].Associations[?SubnetId=='$APP'].RouteTableAssociationId" --output text)
       aws ec2 replace-route-table-association --association-id $ASSOC --route-table-id $RT >/dev/null
       echo "export RT_$U=$RT" >> infra/state.env
     done
     source infra/state.env && aws ec2 delete-route-table --route-table-id $RT_SHARED
     ```
7. **Verify the fix.** Remove zone a's route and confirm zone b still has egress, then restore it.
   ```bash
   aws ec2 delete-route --route-table-id $RT_A --destination-cidr-block 0.0.0.0/0
   # on the test instance (zone b): curl -m 5 -s https://checkip.amazonaws.com    -> prints the zone b NAT Elastic IP
   aws ec2 create-route --route-table-id $RT_A --destination-cidr-block 0.0.0.0/0 --nat-gateway-id $NAT_A
   ```
   Expected: output is the zone b NAT address. Write the single point of failure you removed into `docs/spof-review.md`. Then delete the test instance and the instance connect endpoint (`aws ec2 terminate-instances --instance-ids $TEST_I`, `aws ec2 delete-instance-connect-endpoint --instance-connect-endpoint-id <id>`).

**Cost trap:** each NAT gateway bills $0.059 per hour in Sydney plus $0.059 per GB processed. Three cost $0.177 per hour, about $4.25 per day, before any data. Each public IPv4 address also bills hourly. NAT gateways cannot be paused. **Teardown:** delete NAT gateways, then release the Elastic IPs (a released-too-late EIP keeps billing).

---

### Milestone 2: The application and its health endpoints

#### Why this matters
Health checks decide everything. A shallow check on the ALB keeps working through a database blip. A deep check on the ALB makes every instance fail at once and turns a one-second database pause into a total outage. And a cache dependency without a timeout turns one slow Valkey node into 100% slow requests.

#### How it works
```
GET /health        -> 200 if the process runs                         (ALB and ASG use this)
GET /health/deep   -> checks DB (SELECT 1) and cache (PING)            (alarms and canary use this, never the ALB)
GET /products/{id} -> cache GET product:{id}  (timeout 200 ms)
                        hit  -> return
                        miss or any cache error -> reader endpoint SELECT -> cache SET with TTL 300 s +- 20% jitter
POST /orders       -> cluster (writer) endpoint INSERT; on connection error retry 3x with jittered back-off
                      (0.2 s, 0.4 s, 0.8 s, each x random 0.5 to 1.5)
```
The app never reads its database host or secret from the image. It reads them from Parameter Store paths under `/saa-d2-p2/` (Milestone 4 supplies them) so the same AMI works in any environment.

#### What changes
| File | What changes |
|---|---|
| `src/app/main.py` | FastAPI app with the four endpoints, structured logs, startup config loader |
| `src/app/config.py` | Reads `/saa-d2-p2/db_writer_host`, `db_reader_host`, `db_secret_arn`, `cache_endpoint` from SSM, falls back to env vars locally |
| `src/app/db.py`, `cache.py` | psycopg connection pools, redis client with TLS, `socket_connect_timeout=0.2`, `socket_timeout=0.2` |
| `docker-compose.yml` (local only) | PostgreSQL 17 and Valkey for local runs |

#### Implementation checklist
1. **Run locally against local PostgreSQL and Valkey** (no AWS resource is created, so no Console path).
   ```bash
   docker run -d --name pg -e POSTGRES_PASSWORD=local -p 5432:5432 postgres:17
   docker run -d --name valkey -p 6379:6379 valkey/valkey:8
   DB_WRITER_HOST=localhost DB_READER_HOST=localhost CACHE_ENDPOINT=localhost uv run uvicorn app.main:app --port 8000 &
   curl -s localhost:8000/health && curl -s localhost:8000/health/deep && curl -s localhost:8000/products/42
   ```
   Expected: `{"status":"ok"}` for health, deep health shows `db: ok, cache: ok`, product returns JSON. Stop the valkey container and call `/products/42` again: it still answers, slower, and `/health/deep` reports `cache: down`.
2. ElastiCache Serverless always uses TLS, so the client sets `ssl=True`. Keep that behind a flag so the same code runs against the plain local container.

**Cost trap:** none. **Teardown:** `docker rm -f pg valkey`.

---

### Milestone 3: The Aurora database

#### Why this matters
A one-instance database on the same host as the app is how the retailer lost a sale when a disk filled. Aurora separates compute from a six-copy storage volume spread over three zones, so losing a zone loses at most two copies and writes still succeed. A reader in another zone is the failover target.

#### How it works
```
cluster endpoint  -> always the writer (zone a)      POST /orders
reader endpoint   -> load balances across readers    GET /products (cache misses)
failover: writer fails -> reader with the lowest promotion tier is promoted -> cluster endpoint DNS flips
          (guide: about 30 seconds or less with a replica; measure it in Milestone 8, drill c)
storage: 6 copies across 3 AZs, write needs 4 of 6, read needs 3 of 6
```
The master password is managed in Secrets Manager (`--manage-master-user-password`), so no password is in the repo or the image.

#### What changes
| File | What changes |
|---|---|
| `infra/data.py` (CDK) | `rds.DatabaseCluster` Aurora PostgreSQL, writer plus one reader, `backup=Duration.days(7)`, `deletion_protection=False`, `removal_policy=DESTROY`, subnet group over data subnets |
| `tools/seed_products.py` | Creates `products` and `orders` tables, loads 3,000 product rows |
| `docs/` | Record the endpoints (not in git, they go to Parameter Store in Milestone 4) |

#### Implementation checklist
1. **Create security groups** (`saa-d2-p2-app-sg`, `saa-d2-p2-db-sg` allowing 5432 only from the app SG, `saa-d2-p2-cache-sg` allowing 6379 only from the app SG).
   - **Console path:** **VPC → Security groups → Create security group →** name `saa-d2-p2-db-sg`, VPC `saa-d2-p2-vpc` → **Inbound rules → Add rule → Type** PostgreSQL, **Source** Custom `saa-d2-p2-app-sg` → **Create**. Repeat for `saa-d2-p2-cache-sg` with **Type** Custom TCP, port 6379. Create `saa-d2-p2-app-sg` first with no inbound rules for now (Milestone 5 adds the ALB rule).
   - **CLI/Boto3 path:**
     ```bash
     mksg() { aws ec2 create-security-group --group-name $P-$1 --description "$2" --vpc-id $VPC --tag-specifications "ResourceType=security-group,Tags=[{Key=Project,Value=$P}]" --query GroupId --output text; }
     APP_SG=$(mksg app-sg "app tier"); DB_SG=$(mksg db-sg "aurora"); CACHE_SG=$(mksg cache-sg "valkey")
     aws ec2 authorize-security-group-ingress --group-id $DB_SG --protocol tcp --port 5432 --source-group $APP_SG
     aws ec2 authorize-security-group-ingress --group-id $CACHE_SG --protocol tcp --port 6379 --source-group $APP_SG
     echo "export APP_SG=$APP_SG DB_SG=$DB_SG CACHE_SG=$CACHE_SG" >> infra/state.env
     ```
2. **Create the DB subnet group and the cluster** (7-day backups, encrypted, managed password, no deletion protection).
   - **Console path:** **Services → RDS → Subnet groups → Create DB subnet group → Name** `saa-d2-p2-data` → **VPC** `saa-d2-p2-vpc` → **Availability Zones** a, b, c → **Subnets** the three data subnets → **Create**. **RDS → Databases → Create database → Standard create → Engine: Aurora (PostgreSQL Compatible) →** keep the default version, **Templates** Dev/Test → **DB cluster identifier** `saa-d2-p2-aurora` → **Credentials management → Managed in AWS Secrets Manager** → **Instance configuration → Burstable classes → db.t4g.medium** → **Availability and durability → Create an Aurora Replica or Reader node in a different AZ** → **Connectivity → VPC** `saa-d2-p2-vpc`, **DB subnet group** `saa-d2-p2-data`, **Public access** No, **VPC security group** `saa-d2-p2-db-sg` → **Additional configuration → Backup retention period** 7 days, **Enable deletion protection** off → **Tags** `Project=saa-d2-p2` → **Create database**.
   - **CLI/Boto3 path:**
     ```bash
     aws rds create-db-subnet-group --db-subnet-group-name $P-data --db-subnet-group-description "saa-d2-p2 data tier" \
       --subnet-ids $DATA_A $DATA_B $DATA_C --tags Key=Project,Value=$P
     ENGV=$(aws rds describe-db-engine-versions --engine aurora-postgresql --default-only --query 'DBEngineVersions[0].EngineVersion' --output text)
     aws rds describe-orderable-db-instance-options --engine aurora-postgresql --engine-version $ENGV \
       --db-instance-class db.t4g.medium --query 'OrderableDBInstanceOptions[0].DBInstanceClass'     # confirm the class exists
     aws rds create-db-cluster --db-cluster-identifier $P-aurora --engine aurora-postgresql --engine-version $ENGV \
       --master-username dbadmin --manage-master-user-password --database-name shop \
       --db-subnet-group-name $P-data --vpc-security-group-ids $DB_SG --backup-retention-period 7 \
       --storage-encrypted --no-deletion-protection --copy-tags-to-snapshot --tags Key=Project,Value=$P
     aws rds create-db-instance --db-instance-identifier $P-aurora-1 --db-cluster-identifier $P-aurora \
       --engine aurora-postgresql --db-instance-class db.t4g.medium --availability-zone ${AWS_REGION}a --promotion-tier 1 --tags Key=Project,Value=$P
     aws rds create-db-instance --db-instance-identifier $P-aurora-2 --db-cluster-identifier $P-aurora \
       --engine aurora-postgresql --db-instance-class db.t4g.medium --availability-zone ${AWS_REGION}b --promotion-tier 0 --tags Key=Project,Value=$P
     aws rds wait db-instance-available --db-instance-identifier $P-aurora-1
     aws rds wait db-instance-available --db-instance-identifier $P-aurora-2
     ```
   For Serverless v2 (decision D5) add `--serverless-v2-scaling-configuration MinCapacity=0.5,MaxCapacity=2` on the cluster and use `--db-instance-class db.serverless` on both instances.
3. **Capture the endpoints and the secret ARN for Parameter Store** (Milestone 4 writes them).
   ```bash
   aws rds describe-db-clusters --db-cluster-identifier $P-aurora \
     --query 'DBClusters[0].[Endpoint,ReaderEndpoint,MasterUserSecret.SecretArn]' --output text
   ```
4. **Seed 3,000 products from an instance inside the VPC.** The database is private, so run `tools/seed_products.py` from the Milestone 4 builder instance over SSM (the builder has the NAT path). Do the seeding at the start of Milestone 4.
5. **Verify.** On the builder instance: writer endpoint accepts `INSERT`, reader endpoint rejects it with `cannot execute INSERT in a read-only transaction`, and `SELECT count(*) FROM products` returns `3000` from the reader endpoint.

**Cost trap:** Aurora instances, even idle, bill hourly. Two `db.t4g.medium` instances plus storage and I/O run all day. **Teardown:** delete both instances and the cluster with `--skip-final-snapshot`, then delete the subnet group. Restored or copied clusters from Milestone 9 must be deleted too.

---

### Milestone 4: The golden AMI

#### Why this matters
A developer once deployed a bad build by hand on the one server, and it took hours to remember what had changed. A golden AMI makes the server a build artifact: bake once, tag it, launch identical copies, and replace instead of patch. No SSH, no drift.

#### How it works
```
builder instance (AL2023, IMDSv2, SSM profile, app subnet with NAT)
   install uv + app code + systemd unit (resilient-web.service)   -> config is NOT baked in
   stop instance -> create-image  -> AMI "saa-d2-p2-web-v1" tagged Version=v1, Project=saa-d2-p2
launch template v1: AMI v1, t3.small, IMDSv2 required, instance profile (SSM read of /saa-d2-p2/*, one secret, SSM core)
boot: systemd starts uvicorn -> app reads /saa-d2-p2/* from Parameter Store -> connects
```
The instance profile grants least privilege: `ssm:GetParameter*` on the path, `secretsmanager:GetSecretValue` on the DB secret ARN only, and the managed `AmazonSSMManagedInstanceCore` policy for Session Manager.

#### What changes
| File | What changes |
|---|---|
| `tools/bake_ami.py` | Launches the builder, runs the install over SSM, stops it, creates the AMI, tags it, terminates the builder |
| `infra/web.service` and `infra/bootstrap.sh` | systemd unit and install script copied onto the builder |
| `infra/launch_template.py` (CDK) | `ec2.LaunchTemplate` with pinned AMI, IMDSv2, profile |
| SSM Parameter Store | `/saa-d2-p2/db_writer_host`, `db_reader_host`, `db_secret_arn`, `cache_endpoint`, `allow_cache_bypass` (false) |

#### Implementation checklist
1. **Store the configuration in Parameter Store.**
   - **Console path:** **Services → Systems Manager → Application Management → Parameter Store → Create parameter → Name** `/saa-d2-p2/db_writer_host` → **Type** String → **Value** the cluster endpoint → **Tags** `Project=saa-d2-p2` → **Create parameter**. Repeat for the reader endpoint, secret ARN, `allow_cache_bypass=false`. Add `cache_endpoint` in Milestone 6.
   - **CLI/Boto3 path:**
     ```bash
     W=$(aws rds describe-db-clusters --db-cluster-identifier $P-aurora --query 'DBClusters[0].Endpoint' --output text)
     R=$(aws rds describe-db-clusters --db-cluster-identifier $P-aurora --query 'DBClusters[0].ReaderEndpoint' --output text)
     S=$(aws rds describe-db-clusters --db-cluster-identifier $P-aurora --query 'DBClusters[0].MasterUserSecret.SecretArn' --output text)
     aws ssm put-parameter --name /$P/db_writer_host --type String --value $W --tags Key=Project,Value=$P
     aws ssm put-parameter --name /$P/db_reader_host --type String --value $R --tags Key=Project,Value=$P
     aws ssm put-parameter --name /$P/db_secret_arn --type String --value $S --tags Key=Project,Value=$P
     aws ssm put-parameter --name /$P/allow_cache_bypass --type String --value false --tags Key=Project,Value=$P
     ```
2. **Create the instance role and profile** (least privilege).
   - **Console path:** **IAM → Roles → Create role → AWS service → EC2 →** attach `AmazonSSMManagedInstanceCore` → name `saa-d2-p2-web-role` → **Create**. Open the role → **Add permissions → Create inline policy → JSON** (policy below) → name `app-config-and-secret`. **IAM → Instance profiles** are created with the role in the console (the instance profile has the same name).
   - **CLI/Boto3 path:**
     ```bash
     cat > /tmp/trust-ec2.json <<'EOF'
     {"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]}
     EOF
     aws iam create-role --role-name $P-web-role --assume-role-policy-document file:///tmp/trust-ec2.json --tags Key=Project,Value=$P
     aws iam attach-role-policy --role-name $P-web-role --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore
     aws iam put-role-policy --role-name $P-web-role --policy-name app-config-and-secret --policy-document \
       "{\"Version\":\"2012-10-17\",\"Statement\":[
         {\"Effect\":\"Allow\",\"Action\":[\"ssm:GetParameter\",\"ssm:GetParameters\",\"ssm:GetParametersByPath\"],\"Resource\":\"arn:aws:ssm:$AWS_REGION:$ACCOUNT_ID:parameter/$P/*\"},
         {\"Effect\":\"Allow\",\"Action\":\"secretsmanager:GetSecretValue\",\"Resource\":\"$S\"}]}"
     aws iam create-instance-profile --instance-profile-name $P-web-profile --tags Key=Project,Value=$P
     aws iam add-role-to-instance-profile --instance-profile-name $P-web-profile --role-name $P-web-role
     ```
3. **Launch the builder, seed the database, install the app, bake the AMI.** Run `python tools/bake_ami.py --version v1`. It does the following, and you can also do it by hand.
   - **Console path:** **EC2 → Launch instance → Name** `saa-d2-p2-builder` → **AMI** Amazon Linux 2023 → **Instance type** t3.small → **Network →** subnet `saa-d2-p2-app-a`, no public IP, security group `saa-d2-p2-app-sg` → **Advanced details → IAM instance profile** `saa-d2-p2-web-profile`, **Metadata version** V2 only → **Launch**. **Connect → Session Manager → Connect**, run the bootstrap script, run `python tools/seed_products.py`. Then **Instance state → Stop**, **Actions → Image and templates → Create image → Image name** `saa-d2-p2-web-v1` → **Tags** `Version=v1`, `Project=saa-d2-p2` → **Create image**. Terminate the builder.
   - **CLI/Boto3 path:**
     ```bash
     BUILDER=$(aws ec2 run-instances --image-id resolve:ssm:/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64 \
       --instance-type t3.small --subnet-id $APP_A --security-group-ids $APP_SG --iam-instance-profile Name=$P-web-profile \
       --metadata-options HttpTokens=required,HttpEndpoint=enabled \
       --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=$P-builder},{Key=Project,Value=$P}]" --query 'Instances[0].InstanceId' --output text)
     aws ec2 wait instance-status-ok --instance-ids $BUILDER
     aws ssm send-command --instance-ids $BUILDER --document-name AWS-RunShellScript --parameters 'commands=["bash /tmp/bootstrap.sh"]'   # after copying code (tools/bake_ami.py does this)
     aws ec2 stop-instances --instance-ids $BUILDER && aws ec2 wait instance-stopped --instance-ids $BUILDER
     AMI_V1=$(aws ec2 create-image --instance-id $BUILDER --name $P-web-v1 \
       --tag-specifications "ResourceType=image,Tags=[{Key=Version,Value=v1},{Key=Project,Value=$P}]" "ResourceType=snapshot,Tags=[{Key=Project,Value=$P}]" --query ImageId --output text)
     aws ec2 wait image-available --image-ids $AMI_V1
     aws ec2 terminate-instances --instance-ids $BUILDER
     echo "export AMI_V1=$AMI_V1" >> infra/state.env
     ```
   Because the app security group has no inbound rule yet, nothing can reach the builder except SSM, which is what you want.
4. **Create launch template version 1** (IMDSv2 required, profile attached, numeric version pinned later).
   - **Console path:** **EC2 → Launch templates → Create launch template → Name** `saa-d2-p2-web` → **Template version description** `v1 ami` → **AMI** My AMIs `saa-d2-p2-web-v1` → **Instance type** t3.small → **Security groups** `saa-d2-p2-app-sg` → **Advanced details → IAM instance profile** `saa-d2-p2-web-profile`, **Metadata version** V2 only → **Resource tags** `Project=saa-d2-p2` for instances and volumes → **Create launch template**.
   - **CLI/Boto3 path:**
     ```bash
     cat > /tmp/lt-v1.json <<EOF
     {"ImageId":"$AMI_V1","InstanceType":"t3.small","SecurityGroupIds":["$APP_SG"],
      "IamInstanceProfile":{"Name":"$P-web-profile"},
      "MetadataOptions":{"HttpTokens":"required","HttpEndpoint":"enabled","HttpPutResponseHopLimit":1},
      "TagSpecifications":[{"ResourceType":"instance","Tags":[{"Key":"Project","Value":"$P"},{"Key":"Name","Value":"$P-web"}]},{"ResourceType":"volume","Tags":[{"Key":"Project","Value":"$P"}]}]}
     EOF
     aws ec2 create-launch-template --launch-template-name $P-web --version-description "v1" --launch-template-data file:///tmp/lt-v1.json \
       --tag-specifications "ResourceType=launch-template,Tags=[{Key=Project,Value=$P}]"
     ```
5. **Verify.** `aws ec2 describe-images --image-ids $AMI_V1 --query 'Images[0].[Name,Tags]'` shows `saa-d2-p2-web-v1` and the version tag. `aws ec2 describe-launch-template-versions --launch-template-name $P-web --versions 1 --query 'LaunchTemplateVersions[0].LaunchTemplateData.MetadataOptions.HttpTokens'` prints `"required"`. `grep -r 'amazonaws.com' /opt` on a test boot shows no endpoint baked into the image.

**Cost trap:** AMI snapshots bill per GB-month and are not deleted when you deregister the AMI. **Teardown:** deregister every `saa-d2-p2-web-v*` AMI, delete its snapshots, delete the launch template.

---

### Milestone 5: The ALB and the Auto Scaling group, and the capacity rule

#### Why this matters
When zone a fails, the load balancer removes it in seconds, but the ASG needs minutes to launch replacements. During those minutes zones b and c must carry everything with the instances they already have. If the fleet was sized to peak across three zones, losing one zone drops you to two-thirds capacity at peak and users see errors. The capacity rule is the arithmetic that prevents it.

#### How it works
```
Let N = instances needed at peak (measured). Zone-loss rule: surviving zones must hold N.
  3 zones: each zone holds ceil(N / 2)    total = 3 x ceil(N / 2)  = 150% of N   (N = 4 -> 6 instances)
  2 zones: each zone holds N              total = 2 x N            = 200% of N   (N = 4 -> 8 instances)
ASG: min 3, max 6, desired 3 at idle (one per zone). Before drills set min = desired = 6 (two per zone).
target tracking on ALBRequestCountPerTarget: target = measured_rps_per_instance x 60 x 0.6 headroom
  (the metric counts requests per target per minute)
```
Health: ALB target group checks `/health` every 10 seconds, two failures mark a target unhealthy, deregistration delay 30 s. The ASG uses health check type ELB with a grace period (180 s) longer than boot time, so an unhealthy instance is replaced, not just removed from rotation.

#### What changes
| File | What changes |
|---|---|
| `infra/web_tier.py` (CDK) | `elbv2.ApplicationLoadBalancer(cross_zone_enabled=True)`, target group, `autoscaling.AutoScalingGroup(health_checks=elb, ...)`, scaling policy |
| `docs/capacity-rule.md` | Measured per-instance capacity, N, three-zone vs two-zone table, monthly cost of each |
| `tools/steady_load.py` | Steady request generator (rps, read/write mix, run ID) used by the drills too |

#### Implementation checklist
1. **Create the ALB security group and allow app traffic from it.** Allow inbound HTTP only from the CloudFront origin-facing managed prefix list (it counts as 55 rules of the 60-rule default quota, so there is room for one more rule: your own `/32` for the measurement runs).
   - **Console path:** **VPC → Security groups → Create** `saa-d2-p2-alb-sg` → **Inbound rules → Add rule → HTTP** → **Source** Prefix list `com.amazonaws.global.cloudfront.origin-facing` → **Add rule → HTTP → Source** My IP → **Create**. Open `saa-d2-p2-app-sg` → **Edit inbound rules → Add rule →** Custom TCP 8000, **Source** `saa-d2-p2-alb-sg`.
   - **CLI/Boto3 path:**
     ```bash
     ALB_SG=$(mksg alb-sg "alb")
     PL=$(aws ec2 describe-managed-prefix-lists --filters Name=prefix-list-name,Values=com.amazonaws.global.cloudfront.origin-facing --query 'PrefixLists[0].PrefixListId' --output text)
     aws ec2 authorize-security-group-ingress --group-id $ALB_SG --ip-permissions "IpProtocol=tcp,FromPort=80,ToPort=80,PrefixListIds=[{PrefixListId=$PL}]"
     aws ec2 authorize-security-group-ingress --group-id $ALB_SG --protocol tcp --port 80 --cidr $(curl -s https://checkip.amazonaws.com)/32
     aws ec2 authorize-security-group-ingress --group-id $APP_SG --protocol tcp --port 8000 --source-group $ALB_SG
     echo "export ALB_SG=$ALB_SG" >> infra/state.env
     ```
2. **Create the ALB, target group, and listener** (cross-zone on, zonal shift enabled for drill e).
   - **Console path:** **EC2 → Target groups → Create target group → Instances →** name `saa-d2-p2-tg`, HTTP, port 8000, VPC `saa-d2-p2-vpc`, **Health checks → Path** `/health` → **Advanced health check settings → Healthy threshold** 2, **Unhealthy threshold** 2, **Interval** 10 s, **Timeout** 5 s → **Next → Create**. Open it → **Attributes → Edit → Deregistration delay** 30 s. **EC2 → Load balancers → Create load balancer → Application Load Balancer →** name `saa-d2-p2-alb`, **Internet-facing**, VPC, **Mappings** the three public subnets, **Security group** `saa-d2-p2-alb-sg`, **Listener** HTTP 80 forward to `saa-d2-p2-tg` → **Create**. Open it → **Attributes → Edit →** confirm **Cross-zone load balancing** on, tick **Zonal shift** → **Save**.
   - **CLI/Boto3 path:**
     ```bash
     TG=$(aws elbv2 create-target-group --name $P-tg --protocol HTTP --port 8000 --vpc-id $VPC --target-type instance \
       --health-check-path /health --health-check-interval-seconds 10 --health-check-timeout-seconds 5 \
       --healthy-threshold-count 2 --unhealthy-threshold-count 2 --tags Key=Project,Value=$P --query 'TargetGroups[0].TargetGroupArn' --output text)
     aws elbv2 modify-target-group-attributes --target-group-arn $TG --attributes Key=deregistration_delay.timeout_seconds,Value=30
     ALB=$(aws elbv2 create-load-balancer --name $P-alb --type application --scheme internet-facing \
       --subnets $PUB_A $PUB_B $PUB_C --security-groups $ALB_SG --tags Key=Project,Value=$P --query 'LoadBalancers[0].LoadBalancerArn' --output text)
     aws elbv2 wait load-balancer-available --load-balancer-arns $ALB
     aws elbv2 create-listener --load-balancer-arn $ALB --protocol HTTP --port 80 --default-actions Type=forward,TargetGroupArn=$TG
     aws elbv2 modify-load-balancer-attributes --load-balancer-arn $ALB \
       --attributes Key=load_balancing.cross_zone.enabled,Value=true Key=zonal_shift.config.enabled,Value=true
     ALB_DNS=$(aws elbv2 describe-load-balancers --load-balancer-arns $ALB --query 'LoadBalancers[0].DNSName' --output text)
     echo "export TG=$TG ALB=$ALB ALB_DNS=$ALB_DNS" >> infra/state.env
     ```
3. **Create the Auto Scaling group** over the three app subnets, min 3, max 6, health check type ELB, grace period 180 s, **launch template version pinned to 1** (a numeric version is required for automatic rollback later).
   - **Console path:** **EC2 → Auto Scaling groups → Create Auto Scaling group → Name** `saa-d2-p2-asg` → **Launch template** `saa-d2-p2-web` → **Version** 1 → **Next → Network → VPC**, **Availability Zones and subnets** the three app subnets → **Next → Load balancing → Attach to an existing load balancer → Choose from your load balancer target groups →** `saa-d2-p2-tg` → **Health checks → Turn on Elastic Load Balancing health checks**, **Health check grace period** 180 → **Next → Group size:** Desired 3, Min 3, Max 6 → **Scaling policies → Target tracking scaling policy → Metric type** Application Load Balancer request count per target, **Target group** `saa-d2-p2-tg`, **Target value** from your measurement → **Instance warmup** 120 → **Tags** `Project=saa-d2-p2` (Tag new instances on) → **Create**.
   - **CLI/Boto3 path:**
     ```bash
     aws autoscaling create-auto-scaling-group --auto-scaling-group-name $P-asg \
       --launch-template LaunchTemplateName=$P-web,Version=1 --min-size 3 --max-size 6 --desired-capacity 3 \
       --vpc-zone-identifier "$APP_A,$APP_B,$APP_C" --target-group-arns $TG \
       --health-check-type ELB --health-check-grace-period 180 \
       --tags Key=Project,Value=$P,PropagateAtLaunch=true Key=Name,Value=$P-web,PropagateAtLaunch=true
     ALBL=$(echo $ALB | sed 's#.*:loadbalancer/##'); TGL=$(echo $TG | sed 's#.*:##')
     aws autoscaling put-scaling-policy --auto-scaling-group-name $P-asg --policy-name $P-reqcount --policy-type TargetTrackingScaling \
       --target-tracking-configuration "{\"PredefinedMetricSpecification\":{\"PredefinedMetricType\":\"ALBRequestCountPerTarget\",\"ResourceLabel\":\"$ALBL/$TGL\"},\"TargetValue\":1800,\"DisableScaleIn\":false}"
     # TargetValue 1800 above = 30 req/s per instance x 60 s, a starting guess. Step 4 replaces it with your measured value.
     ```
4. **Verify the shape and the capacity rule.**
   ```bash
   aws elbv2 describe-target-health --target-group-arn $TG --query 'TargetHealthDescriptions[].[Target.Id,TargetHealth.State]' --output text
   aws ec2 describe-instances --filters Name=tag:Project,Values=$P Name=instance-state-name,Values=running \
     --query 'Reservations[].Instances[].[InstanceId,Placement.AvailabilityZone]' --output text | sort -k2
   curl -s http://$ALB_DNS/health
   ```
   Expected: 3 `healthy` targets, one per zone, `{"status":"ok"}`. Run `tools/steady_load.py --rps 40 --seconds 120` against the ALB, find the rate at which p99 passes your SLO (call it c requests per second per instance), define peak as `4 x c`, then write `docs/capacity-rule.md`: N = 4, three-zone total 6, two-zone total 8, and the monthly cost of each from the Pricing Calculator. Set the target tracking value to `0.6 x c x 60` and update the policy. Before drills run `aws autoscaling update-auto-scaling-group --auto-scaling-group-name $P-asg --min-size 6 --desired-capacity 6`.

**Cost trap:** the ALB bills hourly plus load balancer capacity units, and each instance bills per second. Six instances at two vCPUs each can hit the vCPU quota. **Teardown:** set desired to 0, delete the ASG, listener, load balancer, and target group.

---

### Milestone 6: The cache and the edge, with measured effect

#### Why this matters
95% of traffic is product reads. Sent to Aurora, a sale makes the database the bottleneck, and the first cache outage then becomes a database outage. Measure what each layer buys, and write down how the system behaves when each layer is gone.

#### How it works
```
client -> CloudFront (hit: ~edge latency, 30 s TTL for /products/*)
                 miss v
          ALB -> app -> Valkey (hit, 200 ms timeout) -> return
                         miss or error -> Aurora reader -> SET with jittered TTL -> return
POST /orders: CloudFront "CachingDisabled", never cached
```
The app sends `Cache-Control: public, max-age=30` on product responses and CloudFront uses a custom cache policy with TTL 30 s and no cookies, headers, or query strings in the key. The `X-Bypass-Cache` header is honoured only when the SSM flag `allow_cache_bypass` is true, so you can measure the database path. Turn the flag off before Milestone 8.

#### What changes
| File | What changes |
|---|---|
| `infra/cache.py`, `infra/edge.py` (CDK) | `elasticache.CfnServerlessCache` (engine valkey), `cloudfront.Distribution` with two behaviors and a custom cache policy |
| `src/app/cache.py` | TLS client, `get_product` with fallback and TTL jitter |
| `tools/latency_bench.py` | 5,000 `GET /products/{id}` per layer, outputs hit ratio, p50, p99 |
| `docs/layer-measurements.md` | Table of the four runs |

#### Implementation checklist
1. **Create the Valkey serverless cache in the data subnets.**
   - **Console path:** **Services → ElastiCache → Valkey caches → Create Valkey cache → Deployment option: Serverless → Name** `saa-d2-p2-cache` → **Default settings → Customize** → **Subnet group** the three data subnets, **Security group** `saa-d2-p2-cache-sg` → **Tags** `Project=saa-d2-p2` → **Create**.
   - **CLI/Boto3 path:**
     ```bash
     aws elasticache create-serverless-cache --serverless-cache-name $P-cache --engine valkey \
       --subnet-ids $DATA_A $DATA_B $DATA_C --security-group-ids $CACHE_SG --tags Key=Project,Value=$P
     aws elasticache describe-serverless-caches --serverless-cache-name $P-cache --query 'ServerlessCaches[0].[Status,Endpoint.Address]' --output text
     CACHE_EP=$(aws elasticache describe-serverless-caches --serverless-cache-name $P-cache --query 'ServerlessCaches[0].Endpoint.Address' --output text)
     aws ssm put-parameter --name /$P/cache_endpoint --type String --value $CACHE_EP --tags Key=Project,Value=$P
     ```
2. **Bake AMI v1 again only if the app code changed.** Otherwise restart instances through an instance refresh (see Milestone 9) so they read the new parameter at start.
3. **Create the cache policy and the distribution** (two origins behaviors: default `CachingDisabled`, `/products/*` with the 30 s policy, origin protocol `http-only`).
   - **Console path:** **CloudFront → Policies → Cache → Create cache policy → Name** `saa-d2-p2-products-30s` → **TTL settings:** Minimum 0, Maximum 30, Default 30 → **Cache key settings:** Headers None, Query strings None, Cookies None → **Create**. **CloudFront → Distributions → Create distribution → Origin domain** the ALB DNS name → **Protocol** HTTP only → **Default cache behavior → Viewer protocol policy** Redirect HTTP to HTTPS → **Allowed HTTP methods** GET, HEAD, OPTIONS, PUT, POST, PATCH, DELETE → **Cache policy** CachingDisabled → **Origin request policy** AllViewerExceptHostHeader → **Create**. Open it → **Behaviors → Create behavior → Path pattern** `/products/*` → **Cache policy** `saa-d2-p2-products-30s` → **Create behavior**. Add the tag `Project=saa-d2-p2`.
   - **CLI/Boto3 path:**
     ```bash
     CP=$(aws cloudfront create-cache-policy --cache-policy-config '{"Name":"saa-d2-p2-products-30s","MinTTL":0,"DefaultTTL":30,"MaxTTL":30,
       "ParametersInCacheKeyAndForwardedToOrigin":{"EnableAcceptEncodingGzip":true,"EnableAcceptEncodingBrotli":true,
       "HeadersConfig":{"HeaderBehavior":"none"},"CookiesConfig":{"CookieBehavior":"none"},"QueryStringsConfig":{"QueryStringBehavior":"none"}}}' \
       --query CachePolicy.Id --output text)
     NOCACHE=4135ea2d-6df8-47a0-a8e8-9c5c4a2a3f5e; ALLVIEWER=b689b0a8-53d0-40ab-baf2-68738e2966ac   # managed CachingDisabled, AllViewerExceptHostHeader
     cat > /tmp/dist.json <<EOF
     {"CallerReference":"$P-$(date +%s)","Comment":"$P","Enabled":true,
      "Origins":{"Quantity":1,"Items":[{"Id":"alb","DomainName":"$ALB_DNS","CustomOriginConfig":{"HTTPPort":80,"HTTPSPort":443,"OriginProtocolPolicy":"http-only"}}]},
      "DefaultCacheBehavior":{"TargetOriginId":"alb","ViewerProtocolPolicy":"redirect-to-https","CachePolicyId":"$NOCACHE","OriginRequestPolicyId":"$ALLVIEWER",
        "AllowedMethods":{"Quantity":7,"Items":["GET","HEAD","OPTIONS","PUT","POST","PATCH","DELETE"],"CachedMethods":{"Quantity":2,"Items":["GET","HEAD"]}}},
      "CacheBehaviors":{"Quantity":1,"Items":[{"PathPattern":"/products/*","TargetOriginId":"alb","ViewerProtocolPolicy":"redirect-to-https","CachePolicyId":"$CP","OriginRequestPolicyId":"$ALLVIEWER",
        "AllowedMethods":{"Quantity":2,"Items":["GET","HEAD"],"CachedMethods":{"Quantity":2,"Items":["GET","HEAD"]}}}]}}
     EOF
     aws cloudfront create-distribution-with-tags --distribution-config-with-tags "{\"DistributionConfig\":$(cat /tmp/dist.json),\"Tags\":{\"Items\":[{\"Key\":\"Project\",\"Value\":\"$P\"}]}}"
     ```
   Note the distribution domain name (`d....cloudfront.net`) for the canary and the load script. Deployment takes 5 to 10 minutes.
4. **Measure 5,000 reads per layer.** Run `tools/latency_bench.py` four times: (1) ALB direct, cache bypassed (database path), (2) ALB direct, Valkey on, (3) CloudFront, (4) CloudFront with `/products/*` hot. Record the Valkey `CacheHitRate` metric and the CloudFront `x-cache: Hit from cloudfront` ratio, and p50 and p99 for each. Expected: each layer lowers p50 and p99, with CloudFront hits close to edge latency.

**Cost trap:** ElastiCache Serverless bills for stored data (minimum charge) and ECPUs, and cannot be paused. Destroy it. CloudFront costs are cents at this scale. **Teardown:** delete the distribution (disable, wait, delete) and the serverless cache.

---

### Milestone 7: Measurement, alarms, composite alarm, error budget, and the canary (the quality milestone)

#### Why this matters
The retailer promised 99.9% a month, which is 43.2 minutes of allowed downtime in a 30-day month. If you only notice problems when a customer calls, the budget is gone before you know. You need indicators that map to the promise, alarms that fire before the budget is spent, and a probe that tests the path a real user takes.

#### How it works
```
SLI (server side)   availability = 1 - HTTPCode_Target_5XX_Count / RequestCount        (per minute)
SLI (user side)     Synthetics canary SuccessPercent via CloudFront /products/42 every minute
SLO                 99.9% monthly  -> error budget 0.1%

alarms
  error_ratio  : 100 * 5XX / RequestCount  > 2 for 2 of 2 one-minute periods
  p99_latency  : p99 TargetResponseTime > 0.5 s (decision D8) for 2 of 2 periods
  composite    : ALARM(error_ratio) AND ALARM(p99_latency)       -> pages only when both are bad
  unhealthy    : UnHealthyHostCount >= 1
  aurora       : AuroraReplicaLag > 1000 ms, DatabaseConnections high
  cache        : ElastiCache hit rate low
  fast burn    : error ratio > 14.4 x 0.1% = 1.44% over a long window AND a short window
```
Burn rate means how many times faster than the sustainable pace the budget is being spent. At 14.4x, a 30-day budget is gone in about two days, and 2% of it is used in one hour. The production form uses a 1 hour long window and a 5 minute short window so a brief spike does not page. For drills, scale the windows to 5 minutes and 1 minute so the alarm can fire inside a drill (the parameters live in the IaC). The burn-rate pattern is a standard practice the workshop does not spell out. See Risks R5.

#### What changes
| File | What changes |
|---|---|
| `infra/observability.py` (CDK) | `cloudwatch.Alarm` with `MathExpression`, `CompositeAlarm`, `Dashboard`, `synthetics.Canary` |
| `canary/canary.py` | Python canary that calls `https://<distribution>/products/42` and fails on non-200 or latency above 3 s |
| `docs/slis.md` | SLI to business-requirement table |

#### Implementation checklist
1. **Create the alarm SNS topic and the error-ratio alarm** (metric math, treats no traffic as zero).
   - **Console path:** **SNS → Topics → Create topic → Standard** `saa-d2-p2-alarms` → add an email subscription. **CloudWatch → Alarms → Create alarm → Select metric → Add math → Start with an empty expression:** `m1` = ApplicationELB `HTTPCode_Target_5XX_Count` (Sum), `m2` = `RequestCount` (Sum) for `LoadBalancer=app/saa-d2-p2-alb/...`, expression `IF(m2>0, 100*FILL(m1,0)/m2, 0)` → **Period** 1 minute → **Threshold** greater than 2 → **Datapoints to alarm** 2 out of 2 → **Notification →** `saa-d2-p2-alarms` → **Name** `saa-d2-p2-error-ratio`.
   - **CLI/Boto3 path:**
     ```bash
     ALARM_TOPIC=$(aws sns create-topic --name $P-alarms --tags Key=Project,Value=$P --query TopicArn --output text)
     aws sns subscribe --topic-arn $ALARM_TOPIC --protocol email --notification-endpoint you@example.com
     LBDIM=$(echo $ALB | sed 's#.*:loadbalancer/##')
     cat > /tmp/er.json <<EOF
     [{"Id":"m1","MetricStat":{"Metric":{"Namespace":"AWS/ApplicationELB","MetricName":"HTTPCode_Target_5XX_Count","Dimensions":[{"Name":"LoadBalancer","Value":"$LBDIM"}]},"Period":60,"Stat":"Sum"},"ReturnData":false},
      {"Id":"m2","MetricStat":{"Metric":{"Namespace":"AWS/ApplicationELB","MetricName":"RequestCount","Dimensions":[{"Name":"LoadBalancer","Value":"$LBDIM"}]},"Period":60,"Stat":"Sum"},"ReturnData":false},
      {"Id":"e1","Expression":"IF(m2>0, 100*FILL(m1,0)/m2, 0)","Label":"error ratio percent","ReturnData":true}]
     EOF
     aws cloudwatch put-metric-alarm --alarm-name $P-error-ratio --metrics file:///tmp/er.json --threshold 2 \
       --comparison-operator GreaterThanThreshold --evaluation-periods 2 --datapoints-to-alarm 2 --treat-missing-data notBreaching \
       --alarm-actions $ALARM_TOPIC --tags Key=Project,Value=$P
     ```
2. **Create the latency, unhealthy-host, Aurora, and cache alarms.**
   - **Console path:** **CloudWatch → Alarms → Create alarm →** `TargetResponseTime` (ApplicationELB, Statistic p99, 1 minute, greater than 0.5, 2 of 2) named `saa-d2-p2-p99-latency`. `UnHealthyHostCount` (per target group, Maximum, greater or equal 1, 1 of 1) named `saa-d2-p2-unhealthy`. RDS `AuroraReplicaLag` (cluster, Maximum, greater than 1000, 3 of 3) named `saa-d2-p2-replica-lag`. RDS `DatabaseConnections` (Maximum, above 80% of your limit) named `saa-d2-p2-db-connections`. ElastiCache `CacheHitRate` for the serverless cache (Average, below 50 for 5 of 5, only meaningful under traffic) named `saa-d2-p2-cache-hit-low`.
   - **CLI/Boto3 path:**
     ```bash
     TGDIM=$(echo $TG | sed 's#.*:##')
     aws cloudwatch put-metric-alarm --alarm-name $P-p99-latency --namespace AWS/ApplicationELB --metric-name TargetResponseTime \
       --dimensions Name=LoadBalancer,Value=$LBDIM --extended-statistic p99 --period 60 --evaluation-periods 2 --datapoints-to-alarm 2 \
       --threshold 0.5 --comparison-operator GreaterThanThreshold --treat-missing-data notBreaching --alarm-actions $ALARM_TOPIC
     aws cloudwatch put-metric-alarm --alarm-name $P-unhealthy --namespace AWS/ApplicationELB --metric-name UnHealthyHostCount \
       --dimensions Name=LoadBalancer,Value=$LBDIM Name=TargetGroup,Value=$TGDIM --statistic Maximum --period 60 --evaluation-periods 1 \
       --threshold 1 --comparison-operator GreaterThanOrEqualToThreshold --treat-missing-data notBreaching --alarm-actions $ALARM_TOPIC
     aws cloudwatch put-metric-alarm --alarm-name $P-replica-lag --namespace AWS/RDS --metric-name AuroraReplicaLag \
       --dimensions Name=DBClusterIdentifier,Value=$P-aurora --statistic Maximum --period 60 --evaluation-periods 3 --datapoints-to-alarm 3 \
       --threshold 1000 --comparison-operator GreaterThanThreshold --treat-missing-data notBreaching --alarm-actions $ALARM_TOPIC
     ```
3. **Create the composite alarm and the burn-rate alarms.**
   - **Console path:** **CloudWatch → Alarms → Create alarm → Create composite alarm → Alarm rule** `ALARM("saa-d2-p2-error-ratio") AND ALARM("saa-d2-p2-p99-latency")` → **Name** `saa-d2-p2-user-impact` → **Notification** `saa-d2-p2-alarms`. Create two more metric-math alarms with the Step 1 expression and threshold 1.44: `saa-d2-p2-burn-long` (period 300 s, 12 of 12 for production, 1 of 1 at 300 s for drills) and `saa-d2-p2-burn-short` (period 60 s, 1 of 1), then a composite `saa-d2-p2-fast-burn` = `ALARM(saa-d2-p2-burn-long) AND ALARM(saa-d2-p2-burn-short)`.
   - **CLI/Boto3 path:**
     ```bash
     aws cloudwatch put-composite-alarm --alarm-name $P-user-impact \
       --alarm-rule "ALARM(\"$P-error-ratio\") AND ALARM(\"$P-p99-latency\")" --alarm-actions $ALARM_TOPIC
     sed 's/"Period":60/"Period":300/g' /tmp/er.json > /tmp/er5.json
     aws cloudwatch put-metric-alarm --alarm-name $P-burn-long --metrics file:///tmp/er5.json --threshold 1.44 \
       --comparison-operator GreaterThanThreshold --evaluation-periods 1 --datapoints-to-alarm 1 --treat-missing-data notBreaching
     aws cloudwatch put-metric-alarm --alarm-name $P-burn-short --metrics file:///tmp/er.json --threshold 1.44 \
       --comparison-operator GreaterThanThreshold --evaluation-periods 1 --datapoints-to-alarm 1 --treat-missing-data notBreaching
     aws cloudwatch put-composite-alarm --alarm-name $P-fast-burn \
       --alarm-rule "ALARM(\"$P-burn-long\") AND ALARM(\"$P-burn-short\")" --alarm-actions $ALARM_TOPIC
     ```
   (`burn-long` uses 300 s periods with 1 of 1 for the drills. For the production form set `--evaluation-periods 12 --datapoints-to-alarm 12`, which is a 1 hour window.)
4. **Create the dashboard** (error ratio, p99, healthy hosts per zone, Aurora CPU, replica lag, connections, cache hit rate, canary success).
   - **Console path:** **CloudWatch → Dashboards → Create dashboard →** `saa-d2-p2` → add widgets for each metric above.
   - **CLI/Boto3 path:** `aws cloudwatch put-dashboard --dashboard-name $P --dashboard-body file://infra/dashboard.json` (the JSON lists the widgets, written during implementation).
5. **Create the canary through CloudFront** (every minute, `/products/42`). Use the latest Python Selenium runtime listed in the Synthetics runtime page when you implement (the docs list `syn-python-selenium-14.0` today, re-check the list). If you prefer, a scheduled Lambda that publishes a custom metric is the fallback the workshop allows.
   - **Console path:** **CloudWatch → Application Signals → Synthetics Canaries → Create canary → Use a blueprint: API canary → Name** `saa-d2-p2-products` → **Runtime** latest Python → **Script editor** paste `canary.py` → **Schedule → Run continuously, every** 1 minute → **Data retention** 3 days → **Access permissions → Create a new role** → **Tags** `Project=saa-d2-p2` → **Create canary**.
   - **CLI/Boto3 path:**
     ```bash
     zip -j build/canary.zip canary/canary.py
     B=$P-canary-$ACCOUNT_ID; aws s3api create-bucket --bucket $B --region $AWS_REGION --create-bucket-configuration LocationConstraint=$AWS_REGION
     cat > /tmp/trust-lambda.json <<'EOF'
     {"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}
     EOF
     aws iam create-role --role-name $P-canary-role --assume-role-policy-document file:///tmp/trust-lambda.json --tags Key=Project,Value=$P
     aws iam attach-role-policy --role-name $P-canary-role --policy-arn arn:aws:iam::aws:policy/CloudWatchSyntheticsFullAccess
     aws synthetics create-canary --name $P-products --artifact-s3-location s3://$B/ --execution-role-arn arn:aws:iam::$ACCOUNT_ID:role/$P-canary-role \
       --schedule Expression="rate(1 minute)" --runtime-version syn-python-selenium-14.0 \
       --code Handler=canary.handler,ZipFile=fileb://build/canary.zip --tags Project=$P
     aws synthetics start-canary --name $P-products
     ```
   (`CloudWatchSyntheticsFullAccess` is broad. Replace with a role limited to the artifact bucket and `cloudwatch:PutMetricData` before keeping the canary long-term. The canary bucket must be emptied at teardown.)
6. **Verify.** `aws cloudwatch describe-alarms --alarm-name-prefix saa-d2-p2 --query 'MetricAlarms[].[AlarmName,StateValue]' --output text` lists every alarm. `aws synthetics get-canary-runs --name $P-products --query 'CanaryRuns[0].Status.State'` prints `PASSED`. Send load with `tools/steady_load.py` and see the dashboard fill.

**Cost trap:** a canary running every minute is 43,200 runs a month and bills per run (check the Synthetics pricing page). Delete it after the drills. Custom dashboards and alarms are cents. **Teardown:** stop and delete the canary, empty and delete its bucket, delete the dashboard and alarms.

---

### Milestone 8: Failure drills, one at a time (the failure-test milestone)

#### Why this matters
A design that has never failed is a hypothesis. The three outages in the story (full disk, patch reboot, bad deploy) were all single points of failure nobody had tested. You will cause each class of failure yourself, with steady load running, and record what users would have seen.

#### How it works
```
steady_load.py  : 20 rps, 95% GET /products/{id}, 5% POST /orders with a client sequence number, run ID printed
per drill record: failed requests, seconds until errors stop, the metric that showed it, canary effect
reconciliation  : committed orders in Aurora (by run ID) == orders the client got 201 for
```
Before the drills: set the ASG to six instances (`min 6 desired 6`), turn off the cache bypass flag, confirm the dashboard works, and start the canary.

#### What changes
| File | What changes |
|---|---|
| `tools/steady_load.py` | Adds `--run-id`, sequence numbers on writes, and a summary of failures per second |
| `tools/reconcile_orders.py` | Counts rows for a run ID through an SSM command on an app instance and compares with the client log |
| `docs/drills.md` | One table per drill: start time, failed requests, recovery time, evidence metric |

#### Implementation checklist
1. **Drill a: terminate one instance.**
   ```bash
   python tools/steady_load.py --url https://$CF_DOMAIN --rps 20 --seconds 600 --run-id drill-a &
   IID=$(aws autoscaling describe-auto-scaling-instances --query 'AutoScalingInstances[0].InstanceId' --output text)
   aws ec2 terminate-instances --instance-ids $IID      # or: aws autoscaling terminate-instance-in-auto-scaling-group ...
   aws autoscaling describe-scaling-activities --auto-scaling-group-name $P-asg --max-items 3 --query 'Activities[].[StartTime,Description]' --output text
   ```
   Expected: a handful of failed requests, `UnHealthyHostCount` rises for about 20 to 30 seconds, and the group returns to six healthy targets within the warm-up time with no human action.
2. **Drill b: isolate zone a with a network ACL.** A new custom NACL denies everything by default, so associating an empty one cuts the zone.
   - **Console path:** **VPC → Network ACLs → Create network ACL → Name** `saa-d2-p2-isolate-a` → VPC → **Create**. **Subnet associations → Edit subnet associations →** tick `saa-d2-p2-app-a`. To restore: **Network ACLs →** the VPC's default NACL → **Subnet associations → Edit →** tick `saa-d2-p2-app-a`.
   - **CLI/Boto3 path:**
     ```bash
     NACL=$(aws ec2 create-network-acl --vpc-id $VPC --tag-specifications "ResourceType=network-acl,Tags=[{Key=Name,Value=$P-isolate-a},{Key=Project,Value=$P}]" --query NetworkAcl.NetworkAclId --output text)
     ORIG_ASSOC=$(aws ec2 describe-network-acls --filters Name=association.subnet-id,Values=$APP_A --query "NetworkAcls[0].Associations[?SubnetId=='$APP_A'].NetworkAclAssociationId" --output text)
     ORIG_NACL=$(aws ec2 describe-network-acls --filters Name=association.subnet-id,Values=$APP_A --query 'NetworkAcls[0].NetworkAclId' --output text)
     NEW_ASSOC=$(aws ec2 replace-network-acl-association --association-id $ORIG_ASSOC --network-acl-id $NACL --query NewAssociationId --output text)   # zone a is now isolated
     # ... observe for 3 minutes, then restore
     aws ec2 replace-network-acl-association --association-id $NEW_ASSOC --network-acl-id $ORIG_NACL
     ```
   Expected: errors return to near zero within 60 seconds, success rate above 99% over the drill, surviving zones carry load without reaching the group maximum (check `GroupInServiceInstances`). **Remove the ACL after the drill.**
3. **Drill c: Aurora failover.**
   ```bash
   python tools/steady_load.py --url https://$CF_DOMAIN --rps 20 --seconds 300 --run-id drill-c &
   aws rds failover-db-cluster --db-cluster-identifier $P-aurora --target-db-instance-identifier $P-aurora-2
   aws rds describe-events --source-type db-cluster --source-identifier $P-aurora --duration 15 --query 'Events[].[Date,Message]' --output text
   python tools/reconcile_orders.py --run-id drill-c
   ```
   Expected: `POST /orders` fails or retries for a short window (the guide expects roughly 30 seconds or a little more with a replica), the cluster endpoint points at the new writer, reconcile shows zero missing committed orders. Record the measured write outage.
4. **Drill d: make the cache unreachable.** Remove the app-to-cache rule.
   - **Console path:** **VPC → Security groups → saa-d2-p2-cache-sg → Inbound rules → Edit inbound rules →** delete the 6379 rule → **Save**. Restore after the drill.
   - **CLI/Boto3 path:**
     ```bash
     aws ec2 revoke-security-group-ingress --group-id $CACHE_SG --protocol tcp --port 6379 --source-group $APP_SG
     # observe 3 minutes, then:
     aws ec2 authorize-security-group-ingress --group-id $CACHE_SG --protocol tcp --port 6379 --source-group $APP_SG
     ```
   Security groups track connections, so an established pooled connection can keep working after the rule is removed and the drill shows nothing. If the p50 does not move within 60 seconds, restart the app on one instance (SSM `systemctl restart resilient-web`) to drop its pool, or use a NACL deny on TCP 6379 for the data subnets instead. See Risks R7. Expected: the API stays up and correct, latency rises to a measured value, and Aurora CPU stays under its alarm.
5. **Drill e: stop all instances in zone a and start a zonal shift away from it.** Suspend ASG replacement first so the group does not mask the drill. Zonal shift takes the Availability Zone ID, not the name.
   ```bash
   AZID=$(aws ec2 describe-availability-zones --zone-names ${AWS_REGION}a --query 'AvailabilityZones[0].ZoneId' --output text)
   aws autoscaling suspend-processes --auto-scaling-group-name $P-asg --scaling-processes ReplaceUnhealthy AZRebalance HealthCheck
   STOPPED=$(aws ec2 describe-instances --filters Name=tag:Project,Values=$P Name=availability-zone,Values=${AWS_REGION}a Name=instance-state-name,Values=running Name=tag:Name,Values=$P-web --query 'Reservations[].Instances[].InstanceId' --output text)
   aws ec2 stop-instances --instance-ids $STOPPED
   ZS=$(aws arc-zonal-shift start-zonal-shift --resource-identifier $ALB --away-from $AZID --expires-in 30m --comment "saa-d2-p2 drill e" --query zonalShiftId --output text)
   # observe, then cancel and restore
   aws arc-zonal-shift cancel-zonal-shift --zonal-shift-id $ZS
   aws autoscaling resume-processes --auto-scaling-group-name $P-asg
   aws ec2 start-instances --instance-ids $STOPPED
   ```
   - **Console path:** **Services → Application Recovery Controller → Zonal shift → Start zonal shift → Resource** the ALB → **Availability Zone to move traffic away from** (zone a) → **Expiry** 30 minutes → **Comment** → **Start**. Cancel: **Zonal shift → select the shift → Cancel**.
   Expected: traffic leaves zone a, error rate stays near zero, and the canary shows no user-visible effect or a brief one. Compare all five drills against the chapter's expectations and write the numbers in `docs/drills.md`.
6. **Prove every alarm fired at least once** and the canary saw at least one drill: `aws cloudwatch describe-alarm-history --alarm-name <each> --history-item-type StateUpdate --max-items 5`. Trigger any alarm that did not fire (for example the cache hit alarm) with a targeted test and record it.

**Cost trap:** drills run on the full stack. Do them in one sitting. A forgotten NACL association or stopped instances can hide a real problem, so list associations and ASG processes at the end of each drill. **Teardown:** delete the isolation NACL; `aws autoscaling resume-processes` if you stopped mid-drill.

---

### Milestone 9: An immutable release with automatic rollback, then backups and a point-in-time restore

#### Why this matters
A bad build that raises the error rate must undo itself. Patching in place, or a hand deploy, is how the retailer got its third outage. Immutable replacement plus an alarm-driven rollback means a bad release costs a few instances for a few minutes, not the sale. And a backup you have never restored is a hope.

#### How it works
```
bake v2 (bug: 30% of /products/* return 500) -> launch template version 2
start-instance-refresh (desired config = LT version 2, pinned numeric)
   MinHealthyPercentage 90, InstanceWarmup 120, checkpoint after the first batch, CheckpointDelay 300
   AutoRollback true, AlarmSpecification = [saa-d2-p2-error-ratio]
 batch 1 replaces ~2 instances -> traffic reaches new ones -> 5xx rises -> alarm ALARM -> refresh stops
 -> ASG restores LT version 1 and replaces the new instances back -> status RollbackSuccessful
bake v3 (fixed) -> LT version 3 -> refresh completes
```
Rollback needs a desired configuration with a numeric launch template version, never `$Latest` or `$Default`. The 30% fault on two of six instances is about 10% of product reads at the ALB, which clears the 2% alarm threshold when the load script runs at 20 rps with the read-heavy mix.

#### What changes
| File | What changes |
|---|---|
| `src/app/main.py` | `FAULT_RATE` build-time constant used only when building v2 (`tools/bake_ami.py --version v2 --fault 0.3`) |
| `tools/bake_ami.py` | `--version` and `--fault` options |
| `infra/backup.py` (CDK) | `backup.BackupPlan` with 7-day retention and a selection on the Aurora cluster |
| `docs/restore-test.md` | Restore steps, times, and the data check |

#### Implementation checklist
1. **Bake v2 (faulty) and v3 (good), create launch template versions 2 and 3.**
   - **Console path:** **EC2 → Launch templates → saa-d2-p2-web → Actions → Modify template (Create new version) → Template version description** `v2 faulty` → **AMI** `saa-d2-p2-web-v2` → **Create template version**. Repeat for v3.
   - **CLI/Boto3 path:**
     ```bash
     python tools/bake_ami.py --version v2 --fault 0.3     # prints AMI_V2
     aws ec2 create-launch-template-version --launch-template-name $P-web --source-version 1 --version-description "v2 faulty" \
       --launch-template-data "{\"ImageId\":\"$AMI_V2\"}"
     python tools/bake_ami.py --version v3                  # prints AMI_V3
     aws ec2 create-launch-template-version --launch-template-name $P-web --source-version 1 --version-description "v3 good" \
       --launch-template-data "{\"ImageId\":\"$AMI_V3\"}"
     ```
2. **Run the faulty release with auto rollback.** Keep `steady_load.py` running at 20 rps.
   - **Console path:** **EC2 → Auto Scaling groups → saa-d2-p2-asg → Instance refresh → Start instance refresh → Minimum healthy percentage** 90 → **Instance warmup** 120 → **Enable checkpoints** (first checkpoint 20%, 100%, **Wait** 5 minutes) → **Enable auto rollback** → **CloudWatch alarms:** `saa-d2-p2-error-ratio` → **Launch template version** 2 → **Start**.
   - **CLI/Boto3 path:**
     ```bash
     aws autoscaling start-instance-refresh --auto-scaling-group-name $P-asg \
       --desired-configuration "LaunchTemplate={LaunchTemplateName=$P-web,Version=2}" \
       --preferences '{"MinHealthyPercentage":90,"InstanceWarmup":120,"CheckpointPercentages":[20,100],"CheckpointDelay":300,"AutoRollback":true,"AlarmSpecification":{"Alarms":["saa-d2-p2-error-ratio"]}}'
     watch -n 20 "aws autoscaling describe-instance-refreshes --auto-scaling-group-name $P-asg --max-records 1 --query 'InstanceRefreshes[0].[Status,PercentageComplete,StatusReason]' --output text"
     ```
   Expected: the refresh stops after the first batch, status passes through `RollbackInProgress` to a rolled-back state, and `aws autoscaling describe-auto-scaling-instances --query 'AutoScalingInstances[].LaunchTemplate.Version'` shows version `1` again. Name the alarm that triggered it in the report.
3. **Ship the good release.** Same command with `Version=3` (and without a rollback alarm firing). Expected: status `Successful`, all instances on version 3.
4. **Create the AWS Backup plan** (7-day retention) and **restore Aurora to a point in time** as a new cluster.
   - **Console path:** **Services → AWS Backup → Backup plans → Create backup plan → Build a new plan → Name** `saa-d2-p2-aurora` → **Backup rule → Rule name** `daily` → **Backup vault** Default → **Frequency** Daily → **Retention** 7 days → **Create plan** → **Assign resources → Resource assignment name** `aurora` → **IAM role** Default role → **Resource selection: Include specific resource types → Aurora →** `saa-d2-p2-aurora` → **Assign resources**. Restore: **RDS → Databases → saa-d2-p2-aurora → Actions → Restore to point in time → Latest restorable time or Custom → DB cluster identifier** `saa-d2-p2-aurora-restored` → **Restore**, then add a DB instance to the new cluster.
   - **CLI/Boto3 path:**
     ```bash
     PLAN_ID=$(aws backup create-backup-plan --backup-plan '{"BackupPlanName":"saa-d2-p2-aurora","Rules":[{"RuleName":"daily","TargetBackupVaultName":"Default","ScheduleExpression":"cron(0 15 * * ? *)","Lifecycle":{"DeleteAfterDays":7}}]}' --backup-plan-tags Project=$P --query BackupPlanId --output text)
     aws iam create-role --role-name $P-backup-role --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"backup.amazonaws.com"},"Action":"sts:AssumeRole"}]}' --tags Key=Project,Value=$P
     aws iam attach-role-policy --role-name $P-backup-role --policy-arn arn:aws:iam::aws:policy/service-role/AWSBackupServiceRolePolicyForBackup
     aws backup create-backup-selection --backup-plan-id $PLAN_ID --backup-selection "{\"SelectionName\":\"aurora\",\"IamRoleArn\":\"arn:aws:iam::$ACCOUNT_ID:role/$P-backup-role\",\"Resources\":[\"arn:aws:rds:$AWS_REGION:$ACCOUNT_ID:cluster:$P-aurora\"]}"
     T0=$(date +%s)
     aws rds restore-db-cluster-to-point-in-time --db-cluster-identifier $P-aurora-restored --source-db-cluster-identifier $P-aurora \
       --restore-type full-copy --use-latest-restorable-time --db-subnet-group-name $P-data --vpc-security-group-ids $DB_SG --tags Key=Project,Value=$P
     aws rds create-db-instance --db-instance-identifier $P-aurora-restored-1 --db-cluster-identifier $P-aurora-restored \
       --engine aurora-postgresql --db-instance-class db.t4g.medium
     aws rds wait db-instance-available --db-instance-identifier $P-aurora-restored-1; echo "restore took $(( $(date +%s) - T0 )) s"
     ```
   Check the data from an app instance (SSM): `SELECT count(*) FROM products` is `3000`, and the latest orders are present. Record the restore time in `docs/restore-test.md`, then delete the restored cluster and its instance.

**Cost trap:** a restored cluster is a second Aurora cluster that bills until deleted. AWS Backup recovery points survive `cdk destroy`, so delete them (`aws backup delete-recovery-point`) or they keep billing. **Teardown:** delete the restored cluster, the plan, selection, and recovery points.

---

### Milestone 10: Reliability report, cost comparison, optional RDS Proxy, and teardown

#### Why this matters
The customer contract is a number, so the deliverable is a number with arithmetic. And the three remaining single points of failure (the Region, the single database writer, the deployment pipeline) are where the next outage comes from. Writing them down is the exam skill: name what your design does not protect against.

#### How it works
```
availability by series and parallel (illustrative numbers from the guide, replace with the current SLA pages)
  series:   A = A1 x A2 x ...  e.g. CloudFront x ALB x app tier x Aurora x cache(optional, not a dependency)
  parallel: A = 1 - (1 - A1)(1 - A2)  for independent zones, valid only if either copy can carry the load
  the capacity rule is what makes the parallel formula honest
```

#### What changes
| File | What changes |
|---|---|
| `docs/reliability-report.md` | Drill table, availability arithmetic, capacity rule, cost table (three-zone, two-zone, Fargate variant), remaining single points of failure with chapter sections |
| `README.md` | Setup, run, drill, teardown |
| `infra/` | Optional RDS Proxy construct |

#### Implementation checklist
1. **Write the report** with these sections: measured recovery time per drill, availability claim and the arithmetic, the capacity rule (N, three-zone total, two-zone total), monthly cost of three-zone versus a two-zone variant (8 instances, two NATs) versus a Fargate variant (from the Pricing Calculator), and the remaining single points of failure: the Region (Chapter 2 `t22-dr`, Project 3), the single Aurora writer (`t22-data-ha`), and the deployment pipeline and AMI build (`t22-immutable`). Add the NAT-gateway-versus-VPC-endpoint comparison the workshop asks for (three NATs $0.177 per hour; three interface endpoints in three zones about $0.117 per hour, plus data charges).
2. **Optional: RDS Proxy and repeat drill c** (decision D9).
   - **Console path:** **RDS → Proxies → Create proxy → Engine compatibility** PostgreSQL → **Proxy identifier** `saa-d2-p2-proxy` → **Target group configuration → Database** `saa-d2-p2-aurora` → **Connection pool max connections** 100% → **Secrets Manager secret** the cluster's managed secret → **IAM role** create new → **Subnets** the data subnets → **Security group** `saa-d2-p2-db-sg` (plus allow 5432 from the app SG) → **Create proxy**. Point `/saa-d2-p2/db_writer_host` at the proxy endpoint, restart the app, and repeat `failover-db-cluster`.
   - **CLI/Boto3 path:**
     ```bash
     aws iam create-role --role-name $P-proxy-role --tags Key=Project,Value=$P --assume-role-policy-document \
       '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"rds.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
     aws iam put-role-policy --role-name $P-proxy-role --policy-name read-db-secret --policy-document \
       "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":\"secretsmanager:GetSecretValue\",\"Resource\":\"$S\"}]}"
     aws rds create-db-proxy --db-proxy-name $P-proxy --engine-family POSTGRESQL \
       --auth "AuthScheme=SECRETS,SecretArn=$S,IAMAuth=DISABLED" --role-arn arn:aws:iam::$ACCOUNT_ID:role/$P-proxy-role \
       --vpc-subnet-ids $DATA_A $DATA_B $DATA_C --vpc-security-group-ids $DB_SG --require-tls --tags Key=Project,Value=$P
     aws rds register-db-proxy-targets --db-proxy-name $P-proxy --db-cluster-identifiers $P-aurora
     ```
   Compare the measured write outage with and without the proxy. Proxy cost is per vCPU-hour of the database behind it.
3. **Optional Lab M.2 before teardown (free, 10 minutes, CloudFormation or CDK only).**
   - **Console path:** **CloudFormation → Stacks →** your stack → **Stack actions → Detect drift**, wait for **IN_SYNC**, add a tag to `saa-d2-p2-app-sg` by hand, detect again, **View drift results** shows `MODIFIED`.
   - **CLI/Boto3 path:**
     ```bash
     ID=$(aws cloudformation detect-stack-drift --stack-name <stack> --query StackDriftDetectionId --output text)
     aws cloudformation describe-stack-drift-detection-status --stack-drift-detection-id $ID
     aws cloudformation describe-stack-resource-drifts --stack-name <stack> --stack-resource-drift-status-filters MODIFIED DELETED \
       --query 'StackResourceDrifts[].[LogicalResourceId,StackResourceDriftStatus]' --output table
     aws ec2 delete-tags --resources $APP_SG --tags Key=drift-test
     ```
4. **Destroy everything and confirm** (section 6).

**Cost trap:** the most expensive project per hour in the domain, see section 6. **Teardown:** section 6.

---

## 5. Definition of done (checkable)

| # | Statement | Check |
|---|---|---|
| 1 | Terminating one instance under load causes at most a handful of failed requests, and the ASG returns to its desired size in the warm-up time with no action | `tools/steady_load.py` summary for drill a, plus `aws autoscaling describe-auto-scaling-groups --query 'AutoScalingGroups[0].Instances[?LifecycleState==`InService`] \| length(@)'` prints `6` |
| 2 | After isolating zone a (drill b), errors return near zero within 60 s, success rate over 99% for the drill, group max not reached | Load summary for drill b, `GroupInServiceInstances` never above 6, error-ratio alarm history |
| 3 | A forced Aurora failover completes, the cluster endpoint points at the new writer, the write outage is recorded, no committed order is missing | `aws rds describe-db-clusters --query 'DBClusters[0].DBClusterMembers[?IsClusterWriter].DBInstanceIdentifier'` prints the instance you targeted, `tools/reconcile_orders.py --run-id drill-c` prints `missing: 0` |
| 4 | With the cache unreachable the API stays up and correct, latency rises to a measured value, DB CPU stays under its alarm | Drill d table, `AWS/RDS CPUUtilization` below the alarm threshold |
| 5 | The faulty release rolls back automatically, the group ends on the previous AMI, the triggering alarm is named | `describe-instance-refreshes` shows a rolled-back status with reason naming `saa-d2-p2-error-ratio`, instances report launch template version 1 |
| 6 | A point-in-time restore produces a working cluster with the expected rows and the restore time is recorded | `SELECT count(*) FROM products` on the restored cluster is `3000`, time in `docs/restore-test.md` |
| 7 | Every alarm in the design fired at least once and the canary reported a user-visible effect of at least one drill | `describe-alarm-history` for each alarm, canary run history around the drill time |
| 8 | The report states expected availability with arithmetic and lists remaining single points of failure with chapter sections | `docs/reliability-report.md` contains the series and parallel calculation and the three SPOFs |
| 9 | Destroy leaves nothing with the project tag, including NAT gateways, Elastic IPs, and the ElastiCache cache | Tagging API query returns `[]`, `aws ec2 describe-nat-gateways --filter Name=state,Values=available,pending`, `aws ec2 describe-addresses`, and `aws elasticache describe-serverless-caches` are empty |

---

## 6. Cost and teardown

### Expected spend
The workshop plans for "a few US dollars for a focused four-hour session if you tear down at the end, and several times that per day if you leave the full stack running". It is the most expensive project in the domain per hour. Use the AWS Pricing Calculator for Sydney before you start, and set the Budgets alert first.

### Cost traps
| Trap | Cost | Guard |
|---|---|---|
| Three NAT gateways | $0.059 each per hour, about $4.25 per day for three, plus $0.059 per GB | Build, test, destroy in one session. Compare with interface endpoints at $0.013 per endpoint per AZ per hour |
| Public IPv4 addresses (EIPs, ALB, NAT) | Hourly each | Release EIPs at teardown |
| Aurora (two instances) | Hourly plus storage and I/O | Delete cluster with `--skip-final-snapshot` |
| ALB, six t3.small instances, ElastiCache Serverless | Hourly | Set ASG to 0, delete. ElastiCache and NAT cannot be paused |
| Canary every minute | Per run | Delete after drills |
| Recovery points and AMI snapshots | Per GB-month, survive stack deletion | Delete explicitly |
| EC2 vCPU quota | Not a cost, a blocker | Request the increase in Milestone 1 |

### Full teardown
**Console path** (reverse order, Asia Pacific (Sydney)):
1. **Synthetics Canaries →** stop and delete the canary, empty and delete its bucket. **CloudWatch →** delete dashboard and alarms (`saa-d2-p2-*`).
2. **CloudFront → Distributions →** Disable, wait for deployment, Delete. Delete the custom cache policy.
3. **EC2 → Auto Scaling groups → saa-d2-p2-asg → Edit** set min, desired, max to 0, then **Delete**. **Load balancers →** delete `saa-d2-p2-alb`. **Target groups →** delete `saa-d2-p2-tg`. **Launch templates →** delete. **AMIs →** deregister every `saa-d2-p2-web-v*`, then **Snapshots →** delete theirs.
4. **ElastiCache → Valkey caches →** delete `saa-d2-p2-cache`.
5. **RDS →** delete the restored cluster if present, then both `saa-d2-p2-aurora` instances and the cluster (uncheck final snapshot). **Subnet groups →** delete. **RDS Proxy →** delete if created. **AWS Backup →** delete recovery points, backup selection, plan.
6. **VPC → NAT gateways →** delete all three, wait until `Deleted`, then **Elastic IPs →** Release. **Route tables →** delete custom ones. **Network ACLs →** delete `saa-d2-p2-isolate-a`. **Internet gateways →** detach and delete. **Subnets →** delete nine. **Security groups →** delete. **VPC →** delete.
7. **Systems Manager → Parameter Store →** delete `/saa-d2-p2/*`. **Secrets Manager →** the managed secret is removed with the cluster. **IAM →** delete `saa-d2-p2-*` roles and instance profile.

**CLI path:**
```bash
aws autoscaling update-auto-scaling-group --auto-scaling-group-name $P-asg --min-size 0 --desired-capacity 0
aws autoscaling delete-auto-scaling-group --auto-scaling-group-name $P-asg --force-delete
aws elbv2 delete-load-balancer --load-balancer-arn $ALB; sleep 30; aws elbv2 delete-target-group --target-group-arn $TG
aws ec2 delete-launch-template --launch-template-name $P-web
for a in $AMI_V1 $AMI_V2 $AMI_V3; do
  SNAPS=$(aws ec2 describe-images --image-ids $a --query 'Images[0].BlockDeviceMappings[].Ebs.SnapshotId' --output text)
  aws ec2 deregister-image --image-id $a; for s in $SNAPS; do aws ec2 delete-snapshot --snapshot-id $s; done
done
aws elasticache delete-serverless-cache --serverless-cache-name $P-cache
aws synthetics stop-canary --name $P-products; aws synthetics delete-canary --name $P-products
for i in $P-aurora-1 $P-aurora-2; do aws rds delete-db-instance --db-instance-identifier $i --skip-final-snapshot; done
aws rds delete-db-cluster --db-cluster-identifier $P-aurora --skip-final-snapshot
aws rds wait db-cluster-deleted --db-cluster-identifier $P-aurora; aws rds delete-db-subnet-group --db-subnet-group-name $P-data
for n in $NAT_A $NAT_B $NAT_C; do aws ec2 delete-nat-gateway --nat-gateway-id $n; done
# wait until: aws ec2 describe-nat-gateways --nat-gateway-ids $NAT_A $NAT_B $NAT_C --query 'NatGateways[].State'  -> all "deleted"
for e in $EIP_A $EIP_B $EIP_C; do aws ec2 release-address --allocation-id $e; done
# then route tables, NACL, IGW (detach then delete), subnets, security groups, VPC, SSM parameters, IAM roles
aws ssm delete-parameters --names $(aws ssm get-parameters-by-path --path /$P --query 'Parameters[].Name' --output text)
```
`cdk destroy` handles most of this. It does not delete AWS Backup recovery points, AMI snapshots, the canary bucket contents, or log groups unless configured.

**Verify:**
```bash
aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=saa-d2-p2 --query 'ResourceTagMappingList[].ResourceARN'
python tools/tag_finder.py --tag Project=saa-d2-p2     # Domain 1 Lab 0.3 script, copied
aws ec2 describe-nat-gateways --filter Name=state,Values=available,pending --query 'NatGateways[].NatGatewayId'
aws ec2 describe-addresses --query 'Addresses[?Tags[?Value==`saa-d2-p2`]].AllocationId'
aws elasticache describe-serverless-caches --query 'ServerlessCaches[].ServerlessCacheName'
```
Expected: all empty.

### After every session checklist
- [ ] Zone-isolation NACL deleted and app-a back on its original NACL association.
- [ ] ASG processes resumed (`aws autoscaling describe-auto-scaling-groups --query 'AutoScalingGroups[0].SuspendedProcesses'` is `[]`).
- [ ] NAT gateways, Elastic IPs, ALB, ElastiCache, Aurora: deleted, or you accept the hourly bill until tomorrow.
- [ ] Canary stopped. Restored Aurora cluster deleted.
- [ ] Cost Explorer daily view shows no surprise.

---

## 7. Exam tie-in

### When to choose each service over its nearest alternative
| Service | Choose it when | Nearest alternative and the deciding difference |
|---|---|---|
| ALB | HTTP routing, layer 7 health checks, path rules | NLB for TCP or UDP, static IPs, extreme throughput. GWLB for appliances |
| EC2 ASG (health check type ELB) | Replace instances that fail application health, not just status checks | EC2 status checks only miss a crashed process |
| Aurora | Fast failover, read replicas sharing storage, six-copy durability | RDS Multi-AZ instance (cheaper, standby serves no reads, 60 to 120 s failover). Multi-AZ DB cluster (two readable standbys, under 35 s) |
| Aurora reader endpoint | Spread read-only connections | Cluster endpoint for writes. Custom endpoints for subsets |
| ElastiCache Valkey or Redis OSS | Replication, persistence, rich types, failover | Memcached for simple multi-threaded caching with no persistence or replication |
| ElastiCache Serverless | Spiky read traffic, no node sizing | Node-based cluster for predictable load and reserved nodes |
| CloudFront | Cache repeat reads at the edge, serve stale during origin trouble | Global Accelerator for non-HTTP or fixed IPs and fast regional failover |
| One NAT gateway per AZ | No single point of failure, no cross-AZ charge | One shared NAT (cheaper, fails with its zone). VPC endpoints for AWS APIs (no per-GB NAT fee for those) |
| AWS Backup | Central policy-driven backups with cross-Region copy | Native Aurora snapshots and PITR (continuous, per cluster) |
| Instance refresh with auto rollback | Replace a fleet in batches and undo on alarm | Blue/green with weighted target groups: fastest rollback, temporary duplicate cost |
| CloudWatch Synthetics | Outside-in check of the real user path | ALB metrics (inside-out, miss CDN and DNS failures) |
| RDS Proxy | Shorter failover for unchanged apps, connection storms | Aurora's own failover (no proxy cost), DynamoDB when the data model allows |

### Exam-style scenarios this project makes concrete
1. "The application must remain available if an Availability Zone fails, at the lowest cost." Three zones, 150% capacity, versus two zones at 200% (Milestone 5, drill b).
2. "The database must fail over automatically with no data loss." Aurora with a reader in another AZ, measured outage and zero missing orders (drill c).
3. "A deployment introduced errors and must be rolled back quickly with minimal impact." Instance refresh with checkpoints and alarm-based auto rollback (Milestone 9).
4. "Instances stay in service after the application crashes." ASG health check type EC2 versus ELB (Milestone 5).
5. "One AZ is degraded but not down." ARC zonal shift (drill e).

---

## 8. Risks and unverified items

| # | Item | Status and handling |
|---|---|---|
| R1 | **Quoted timings are from the guide, not measured by AWS docs I checked:** ALB marks targets unhealthy "within about 20 seconds", Aurora promotes "roughly 30 seconds or a little more", "a few failed requests". | The drills measure them. Record the real numbers and compare. Do not state them as guarantees. |
| R2 | **The workshop is inconsistent about fleet size.** The diagram and capacity story say 2 instances per zone (6 total, 4 carry peak). The build path says ASG min 3, max 6. Drill b also says the group must not hit the maximum. | Plan uses min 3, desired 3 at idle and sets min and desired to 6 before the drills. Confirm. |
| R3 | The guide says "stop the NAT gateway's route". The plan deletes the default route (or the gateway). Equivalent effect. | None |
| R4 | Aurora promotion tiers: the plan sets the reader to tier 0 so it is the preferred target. | Verify with `aws rds describe-db-clusters` after creation |
| R5 | The burn-rate alarm (14.4x, long and short windows) is a standard practice, not text from the guide. Thresholds and windows are plan choices. | Confirm. Scaled windows are used only for drills |
| R6 | Synthetics runtime version `syn-python-selenium-14.0` is the latest listed in the docs on the day this plan was written. | Re-check the runtime page when you create the canary. Pricing per run is not quoted here, check the page |
| R7 | Security group changes may not break already-tracked connections, so drill d can look like a no-op. | The plan lists the restart or NACL fallback. Record which one worked |
| R8 | CloudFront with `http-only` to the ALB sends traffic in clear text over the internet. | Acceptable for a learning run, written in the README. A real build uses ACM and HTTPS to the origin |
| R9 | The CloudFront managed prefix list counts as 55 security group rules of the default 60. | Plan adds only one other rule (your IP). Remove it after measuring |
| R10 | EC2 Instance Connect Endpoint pricing was not checked. | Check the EC2 pricing page before creating it. Delete it after Milestone 1 |
| R11 | `CloudWatchSyntheticsFullAccess` for the canary role is broader than least privilege. | Replace with a scoped policy before leaving the canary running |
| R12 | Instance refresh batch size with 90% minimum healthy on a six-instance group is not guaranteed to be one instance. | Read `describe-instance-refreshes` after the first batch and note the real number |
| R13 | Prices quoted are the guide's (NAT $0.059 per hour, endpoints $0.013) | Confirm against the Sydney pricing pages |

---

## 9. Files this plan will create when approved

`resilient-web/` with `pyproject.toml`, `.python-version`, `uv.lock`, `.gitignore` (includes `infra/state.env`), `README.md`, `src/app/` (main, config, db, cache), `canary/canary.py`, `infra/` (CDK app, `bootstrap.sh`, `web.service`, `dashboard.json`, `state.env` untracked), `tools/` (bake_ami, steady_load, latency_bench, reconcile_orders, seed_products, connectivity_test, tag_finder copy), `tests/` (only if you answer yes to D10), `docs/` (spof-review, capacity-rule, layer-measurements, slis, drills, restore-test, reliability-report).
