# Plan: Domain 1, Project 2: A locked-down customer support-ticket site (hardened three-tier web application)

**Status:** Draft, awaiting user approval. Nothing in this plan has been built. No AWS resource, project folder, or commit exists yet.

## The goal in plain English

**What you are building:** Imagine a software company whose business customers log in to a support site to open tickets and follow replies. Today it runs on one server. The database can be reached from the internet, and its password once sat in a file committed to Git. A hired security test found all of that. You will rebuild the site on AWS the careful way, in layers, using AWS WAF (a filter for harmful web requests) and Amazon Cognito (a ready-made sign-in service).

**Why it is worth building:** The site holds private customer data, so one slip becomes a breach. A search box once leaked rows when given a trick input. A surprise network bill is another risk.

**What you will have at the end:**
- Try to reach the app servers and the database straight from the internet, and fail.
- Send that trick input and watch it blocked before it reaches the app.
- Open a shell in a running container with no SSH and no open ports.
- Compare what each defence costs per month, including a NAT gateway (a paid door to the internet).

**What you will learn for the exam:** You will know which setting to reach for when a question says "protect X from Y", such as keeping a database off the internet or blocking SQL injection.

| Item | Value |
|---|---|
| Source of truth | `docs/domain/saa-c03-domain1-study-guide.html#project-2` (workshop), `#project-map` |
| Exam domain and tasks | Domain 1 (Design Secure Architectures), Task 1.2 (secure workloads and applications), with 1.1 and 1.3 touch points |
| Skills covered | 1.2.1 VPC, route tables, security groups, NACL, endpoints instead of NAT. 1.2.2 public, private, isolated tiers over two AZs. 1.2.3 WAF, Shield Standard, Secrets Manager, Cognito, GuardDuty integrated with the app. 1.1.2 separate task and task execution roles. 1.1.5 VPC endpoint policies as resource policies. 1.3.2 RDS encrypted with KMS from creation. 1.3.3 TLS from app to database with certificate verification, optional ACM on the ALB |
| Project folder (created only after approval) | `hardened-three-tier-app/` |
| Region | `ap-southeast-2` for everything. No second Region is needed. Exceptions that must be flagged if you take them: CloudFront stretch needs ACM in `us-east-1`. The Price List API (`aws pricing`) is served from `us-east-1`, so milestone 9 makes one call to that Region (allowed by the Project 1 Region deny SCP) |
| Prerequisite reading | Guide chapter 2: [VPC basics](docs/domain/saa-c03-domain1-study-guide.html#t12-vpc-basics), [segmentation](docs/domain/saa-c03-domain1-study-guide.html#t12-segmentation), [security groups and NACLs](docs/domain/saa-c03-domain1-study-guide.html#t12-sg-nacl), [VPC endpoints](docs/domain/saa-c03-domain1-study-guide.html#t12-endpoints), [NAT and egress](docs/domain/saa-c03-domain1-study-guide.html#t12-nat-egress), [edge threats](docs/domain/saa-c03-domain1-study-guide.html#t12-edge-threats), [secrets](docs/domain/saa-c03-domain1-study-guide.html#t12-secrets), [secure application access](docs/domain/saa-c03-domain1-study-guide.html#t12-app-auth), [secure admin access](docs/domain/saa-c03-domain1-study-guide.html#t12-admin-access), [traffic visibility](docs/domain/saa-c03-domain1-study-guide.html#t12-traffic-visibility), [security services](docs/domain/saa-c03-domain1-study-guide.html#t12-security-services). Chapter 3: [encryption at rest](docs/domain/saa-c03-domain1-study-guide.html#t13-at-rest) and [in transit](docs/domain/saa-c03-domain1-study-guide.html#t13-in-transit). Chapter 1: [STS and roles](docs/domain/saa-c03-domain1-study-guide.html#t11-sts-roles), [least privilege](docs/domain/saa-c03-domain1-study-guide.html#t11-least-privilege) |
| Earlier projects whose modules get COPIED | None are required. If you built Project 1, **deploy into its Dev account** (use the **Admin** permission set, because Developer is PowerUserAccess and cannot create IAM roles). Nothing is imported from the Project 1 folder |
| Tooling | AWS CLI v2, Docker with buildx (arm64), Python 3.13, `uv`, Session Manager plugin for ECS Exec, Node.js for CDK. WSL2: `source .venv/bin/activate` in the project folder |

---

## 1. Goal and scope

### Technical inventory (reference, skip on first read)
The numbered list below is the reference inventory. The milestones explain each piece.

1. VPC `saa-d1-p2-vpc` (10.0.0.0/16), two AZs, three tiers (public, app, isolated data), one route table per tier, no NAT gateway.
2. Security groups chained `sg-alb -> sg-app -> sg-db` plus a stateless NACL on the data subnets.
3. S3 gateway endpoint and five interface endpoints (`ecr.api`, `ecr.dkr`, `logs`, `secretsmanager`, `ssmmessages`) with endpoint policies on S3 and Secrets Manager.
4. ECS on Fargate (ARM64), two tasks, no public IP, ECS Exec instead of SSH, behind an internet-facing ALB.
5. RDS for PostgreSQL, encrypted, TLS verified (`verify-full`), RDS-managed master secret read at runtime so rotation does not break the API.
6. Cognito user pool with TOTP MFA, offline JWT verification in FastAPI.
7. AWS WAF (rate limit, Core rule set, SQL database rule group), Shield Standard (automatic), GuardDuty, VPC Flow Logs, WAF logs.
8. CDK rebuild so the stack can be destroyed after every session, then latency and cost measurement, then attacks and failure tests.

### Out of scope
| Not in scope | Why |
|---|---|
| Multi-AZ RDS, auto scaling, failover | Domain 2 (stretch idea) |
| Shield Advanced | Monthly subscription with a one-year commitment. Standard versus Advanced is a notes row |
| NAT gateway | Deliberately absent. It is created only for a short milestone 9 comparison and deleted the same hour if you choose to |
| GuardDuty Runtime Monitoring for ECS | Separately billed protection plan, keep off |
| VPN and Direct Connect | Skill 1.2.4 is not practiced by any workshop (see capstone and project map) |
| Dedicated least-privilege DB user with alternating-users rotation | Stretch idea. The app uses the RDS master secret (flagged as lab-only) |

### Assumptions
- You can deploy to Project 1's Dev account, or to a standalone account with an administrator role.
- Everything is tagged `Project=saa-d1` and `Workshop=p2`.
- The AWS Budget from Project 1 milestone 1 (or one you create the same way) exists **before milestone 4**, because the endpoints, ALB, RDS, and Fargate tasks bill by the hour.
- Today is 30 Nov 2026. Prices are read from the AWS pages on the day.

---

## 2. Open decisions for you

| # | Decision | Options (one-line trade-off) | Default |
|---|---|---|---|
| D1 | Compute and hosting | **ECS on Fargate** (no hosts to patch or SSH into, SG per task, ALB targets task IPs) / EC2 in an Auto Scaling group (textbook exam answer, you patch the AMI, IMDSv2 required, needs `ssm` and `ssmmessages` endpoints, plus `ec2messages` for SSM Agent before 3.3.40.0) / ECS on EC2 (cheaper at steady high load, you patch hosts, extra ECS endpoints) / EKS (right if you already run Kubernetes, per-cluster hourly fee and more endpoints) / Lambda via Lambda Web Adapter as an ALB target (scales to zero, must join the VPC and usually needs RDS Proxy) / ECS Express Mode (fast, hides the networking this project teaches, use it afterwards for comparison) | Fargate, ARM64 |
| D1b | Dropped | App Runner: closed to new customers since 30 Apr 2026, AWS points to ECS Express Mode | n/a |
| D2 | IaC | **AWS CDK Python** in `infra/` with four stacks (network, data, auth, service) / Terraform (state file holds endpoint and ARNs, you protect it) / CloudFormation (what CDK emits, long by hand) / SAM (only if you pick the Lambda option) / console and CLI scripts (used for milestones 1 to 7, then rebuilt in code in milestone 8) | CDK Python |
| D3 | Interface | **FastAPI behind the ALB** / API Gateway REST API with a Cognito authorizer and Lambda in the VPC (throttling and usage plans in the gateway, WAF attaches to REST, not HTTP APIs) | FastAPI + ALB |
| D4 | Sign-in method | **App-side JWT verification** (works without a domain, suits programs) / ALB `authenticate-cognito` (browser login without app changes, needs HTTPS and therefore a certificate and a domain you own) | App-side JWT |
| D5 | TLS on the ALB | **HTTP only for the lab** / ACM public certificate (DNS-validated) with HTTPS listener and 80 to 443 redirect, only if you own a domain | HTTP only |
| D6 | Interface endpoint AZ count | **Both AZs** (matches the architecture) / one AZ (halves the hourly cost, adds an AZ dependency and cross-AZ data charge, a lab cost lever) | Both AZs |
| D7 | Deploy account | **Project 1 Dev account with the Admin permission set** / a standalone account with an admin role | Dev account |
| D8 | Unit tests | Do you want unit tests? The workshop's definition of done includes `uv run pytest`. If you say no, that line is dropped | **Not assumed. Please answer yes or no** |

---

## 3. Architecture

### 3.1 Network and request path

```mermaid
flowchart TB
  USER["Customer client"] --> IGW["Internet gateway"]
  WAF["AWS WAF web ACL saa-d1-p2-acl (rate limit, Core rule set, SQL database)"]
  subgraph VPC["saa-d1-p2-vpc 10.0.0.0/16, ap-southeast-2a and 2b"]
    subgraph PUB["Public tier 10.0.0.0/24, 10.0.1.0/24 (0.0.0.0/0 to IGW)"]
      ALB["Internet-facing ALB, sg-alb"]
    end
    subgraph APP["App tier 10.0.10.0/24, 10.0.11.0/24 (local plus S3 prefix list)"]
      T1["Fargate task in 2a, sg-app, no public IP"]
      T2["Fargate task in 2b, sg-app, no public IP"]
      EP["Interface endpoints: ecr.api, ecr.dkr, logs, secretsmanager, ssmmessages (sg-endpoints)"]
    end
    subgraph DATA["Data tier 10.0.20.0/24, 10.0.21.0/24 (local only, NACL)"]
      DB["RDS for PostgreSQL, sg-db, encrypted, TLS only"]
    end
    S3GW["S3 gateway endpoint (ECR image layers)"]
  end
  IGW --> ALB
  WAF -.->|"inspects every request first"| ALB
  ALB -->|"HTTP 8000"| T1
  ALB -->|"HTTP 8000"| T2
  T1 -->|"TLS 5432"| DB
  T2 -->|"TLS 5432"| DB
  T1 -->|"HTTPS 443"| EP
  T1 -->|"HTTPS 443"| S3GW
  FL["VPC Flow Logs to CloudWatch Logs"]
  T2 -.->|"flow records from every ENI"| FL
```

### 3.2 Identity and credential path

```mermaid
sequenceDiagram
  participant C as Customer client
  participant CG as Cognito user pool
  participant W as WAF and ALB
  participant A as FastAPI task
  participant SM as Secrets Manager endpoint
  participant DB as RDS PostgreSQL
  C->>CG: Sign in (user name, password, TOTP MFA)
  CG-->>C: ID, access, and refresh tokens
  C->>W: GET /tickets with Bearer access token
  W->>A: Forward if no rule blocks it
  A->>A: Verify signature, issuer, client_id, token_use, expiry (offline, JWKS in env)
  A->>SM: GetSecretValue (cached 5 minutes)
  SM-->>A: Current master user name and password
  A->>DB: TLS connect, sslmode verify-full
  DB-->>A: Rows
  A-->>C: 200 JSON
```

### 3.3 Data path in plain English
A client calls `GET /tickets` on the ALB's DNS name. The WAF web ACL attached to the ALB runs first: rate limit per IP, then the Core rule set, then the SQL database rule group. Allowed requests reach the ALB in the public subnets (`sg-alb` open on port 80). The ALB forwards to Fargate task IPs on port 8000. `sg-app` accepts 8000 only **from `sg-alb`** (a security group reference, so it survives ALB address changes). FastAPI verifies the Cognito access token offline from a JWKS passed in an environment variable, so it never calls out for tokens. To query the database it reads the RDS-managed secret from Secrets Manager. The call goes to `secretsmanager.ap-southeast-2.amazonaws.com`, and private DNS on the interface endpoint resolves that name to private IPs in the app subnets, so it never leaves the VPC. The app opens a TLS connection on 5432. `sg-db` allows 5432 only from `sg-app`, and the data subnets' NACL allows 5432 only from the two app CIDRs, with return traffic to ephemeral ports. Two independent controls protect the database, and one is stateless.

Task startup uses endpoints too: ECR auth and manifest through `ecr.api`, image layers from S3 through the free gateway endpoint (ECR stores layers in S3), logs through `logs`, ECS Exec through `ssmmessages`. The task gets IAM credentials from the ECS credential endpoint inside the task, so no STS endpoint is needed.

### 3.4 Key decisions and the alternative you should be able to argue

| Decision | Chosen | Alternative and when it wins |
|---|---|---|
| Private path to AWS services | Gateway and interface endpoints | NAT gateway: wins when workloads need arbitrary internet egress, or low endpoint count and high traffic. Security argument for endpoints: no general internet route |
| Compute | Fargate | EC2 ASG: wins at steady high load or when you need host agents |
| Database subnet | Isolated (no route out) | "Private with NAT" subnet: only when the DB must call out |
| Secret delivery | Read at runtime with a short cache and refresh on login failure | ECS `secrets` injection: simpler, but fixed for the life of the task, so rotation breaks new connections until redeploy (milestone 10 proves it) |
| Sign-in | App-side JWT | ALB `authenticate-cognito`: the exam favourite for "add sign-in without changing the application", needs HTTPS |

---

## 4. Conventions used by every checklist

```bash
cd ~/Learning/aws/aws-saa-c03/hardened-three-tier-app          # exists only after approval
source .venv/bin/activate                                      # WSL2, after uv sync
export AWS_REGION=ap-southeast-2 AWS_DEFAULT_REGION=ap-southeast-2
export AWS_PROFILE=saa-d1-dev-admin                            # Project 1 Dev account, Admin permission set (D7)
export P=saa-d1-p2
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)   # read, never typed
export TAGS_TS='[{Key=Project,Value=saa-d1},{Key=Workshop,Value=p2}]'
```
`$P` is the resource name prefix. Security group **names** cannot start with `sg-`, so the group named `saa-d1-p2-alb` carries the Name tag `sg-alb`. IDs are captured into shell variables with `--query ... --output text` and reused.

---

## 5. Milestones

### Milestone 1: Plan the network and build the VPC skeleton

**Skills:** 1.2.1, 1.2.2. **Cost:** none until flow logs ingest data (cents).

#### Why this matters
In the default VPC every subnet routes to an internet gateway and instances get public IPs, so "private" is a hope, not a fact. The pen test found port 22 and the database reachable from the internet precisely because nothing in the network made them unreachable. What decides "public" in AWS is one thing: whether the subnet's route table has a route to an internet gateway.

#### How it works
```
Tier     Subnets (AZ a, AZ b)             Route table  Routes
public   10.0.0.0/24, 10.0.1.0/24         rt-public    10.0.0.0/16 local ; 0.0.0.0/0 -> igw
app      10.0.10.0/24, 10.0.11.0/24       rt-app       10.0.0.0/16 local ; S3 prefix list -> S3 gateway endpoint (milestone 4)
data     10.0.20.0/24, 10.0.21.0/24       rt-data      10.0.0.0/16 local only
```
Data-tier NACL (custom, so it starts as deny-all; stateless, so return traffic needs its own rules):

| Direction | Rule | Protocol and ports | Source or destination | Action |
|---|---|---|---|---|
| Inbound | 100 | TCP 5432 | 10.0.10.0/24 | Allow |
| Inbound | 110 | TCP 5432 | 10.0.11.0/24 | Allow |
| Outbound | 100 | TCP 1024-65535 | 10.0.10.0/24 | Allow |
| Outbound | 110 | TCP 1024-65535 | 10.0.11.0/24 | Allow |
| Both | * | All | 0.0.0.0/0 | Deny |

Leave public and app subnets on the default NACL. Adding NACLs to every tier is a common way to break ALB health checks and endpoint traffic for no extra protection. One app route table serves both AZs because nothing in it is AZ-specific.

#### What changes
| File | What changes |
|---|---|
| `hardened-three-tier-app/` | New folder from the repo template: `pyproject.toml`, `uv.lock`, `.python-version`, `src/tickets_api/`, `tests/`, `scripts/`, `infra/`, `Dockerfile`, `README.md`, `.gitignore` |
| `scripts/m1_network.sh` | New: the CLI below, for the record |
| `README.md` | CIDR plan and route table table |

#### Implementation checklist
1. [ ] **Create the project folder.** `uv init hardened-three-tier-app && cd hardened-three-tier-app && uv add fastapi uvicorn "sqlalchemy>=2" "psycopg[binary]" boto3 "pyjwt[crypto]" httpx && uv add --dev pytest` then `mkdir -p src/tickets_api tests scripts infra policies`. Local only, nothing is staged.
2. [ ] **Create the VPC, subnets, internet gateway, and three route tables.**
   - **Console path:** **Services → VPC → Create VPC → VPC and more**. Name tag auto-generation `saa-d1-p2`, IPv4 CIDR `10.0.0.0/16`, **Number of Availability Zones: 2**, **Public subnets: 2**, **Private subnets: 4**, **NAT gateways: None**, **VPC endpoints: S3 Gateway**, DNS options both on, then **Create VPC**. Rename the subnets to the plan names, associate the second pair of private subnets (data) with a **new route table** `saa-d1-p2-rt-data` that has no S3 route (**Route tables → Create route table**, then **Subnet associations → Edit**).
   - **CLI path:**
     ```bash
     VPC_ID=$(aws ec2 create-vpc --cidr-block 10.0.0.0/16 --tag-specifications "ResourceType=vpc,Tags=[{Key=Name,Value=$P-vpc},{Key=Project,Value=saa-d1},{Key=Workshop,Value=p2}]" --query Vpc.VpcId --output text)
     aws ec2 modify-vpc-attribute --vpc-id $VPC_ID --enable-dns-support '{"Value":true}'
     aws ec2 modify-vpc-attribute --vpc-id $VPC_ID --enable-dns-hostnames '{"Value":true}'   # private DNS for interface endpoints needs both
     mk_subnet() { aws ec2 create-subnet --vpc-id $VPC_ID --cidr-block $1 --availability-zone $2 \
       --tag-specifications "ResourceType=subnet,Tags=[{Key=Name,Value=$P-$3},{Key=Project,Value=saa-d1},{Key=Workshop,Value=p2}]" --query Subnet.SubnetId --output text; }
     PUB_A=$(mk_subnet 10.0.0.0/24  ap-southeast-2a public-a); PUB_B=$(mk_subnet 10.0.1.0/24  ap-southeast-2b public-b)
     APP_A=$(mk_subnet 10.0.10.0/24 ap-southeast-2a app-a);    APP_B=$(mk_subnet 10.0.11.0/24 ap-southeast-2b app-b)
     DATA_A=$(mk_subnet 10.0.20.0/24 ap-southeast-2a data-a);  DATA_B=$(mk_subnet 10.0.21.0/24 ap-southeast-2b data-b)
     IGW_ID=$(aws ec2 create-internet-gateway --tag-specifications "ResourceType=internet-gateway,Tags=[{Key=Name,Value=$P-igw},{Key=Project,Value=saa-d1},{Key=Workshop,Value=p2}]" --query InternetGateway.InternetGatewayId --output text)
     aws ec2 attach-internet-gateway --internet-gateway-id $IGW_ID --vpc-id $VPC_ID
     mk_rt() { aws ec2 create-route-table --vpc-id $VPC_ID --tag-specifications "ResourceType=route-table,Tags=[{Key=Name,Value=$P-$1},{Key=Project,Value=saa-d1},{Key=Workshop,Value=p2}]" --query RouteTable.RouteTableId --output text; }
     RT_PUB=$(mk_rt rt-public); RT_APP=$(mk_rt rt-app); RT_DATA=$(mk_rt rt-data)
     aws ec2 create-route --route-table-id $RT_PUB --destination-cidr-block 0.0.0.0/0 --gateway-id $IGW_ID
     for S in $PUB_A $PUB_B; do aws ec2 associate-route-table --route-table-id $RT_PUB  --subnet-id $S; done
     for S in $APP_A $APP_B; do aws ec2 associate-route-table --route-table-id $RT_APP  --subnet-id $S; done
     for S in $DATA_A $DATA_B; do aws ec2 associate-route-table --route-table-id $RT_DATA --subnet-id $S; done
     ```
   Check the AZ names exist in your account first: `aws ec2 describe-availability-zones --query 'AvailabilityZones[].ZoneName'`.
3. [ ] **Add the data-tier network ACL.**
   - **Console path:** **VPC → Network ACLs → Create network ACL** name `saa-d1-p2-nacl-data`, VPC `saa-d1-p2-vpc`. Select it, **Inbound rules → Edit inbound rules** add 100 and 110 (Custom TCP, port 5432, sources above, Allow). **Outbound rules → Edit** add 100 and 110 (Custom TCP, 1024-65535, destinations above, Allow). **Subnet associations → Edit** tick both data subnets.
   - **CLI path:**
     ```bash
     NACL_ID=$(aws ec2 create-network-acl --vpc-id $VPC_ID --tag-specifications "ResourceType=network-acl,Tags=[{Key=Name,Value=$P-nacl-data},{Key=Project,Value=saa-d1},{Key=Workshop,Value=p2}]" --query NetworkAcl.NetworkAclId --output text)
     for I in "100 10.0.10.0/24" "110 10.0.11.0/24"; do set -- $I
       aws ec2 create-network-acl-entry --network-acl-id $NACL_ID --ingress --rule-number $1 --protocol 6 --port-range From=5432,To=5432 --cidr-block $2 --rule-action allow
       aws ec2 create-network-acl-entry --network-acl-id $NACL_ID --egress  --rule-number $1 --protocol 6 --port-range From=1024,To=65535 --cidr-block $2 --rule-action allow
     done
     for S in $DATA_A $DATA_B; do
       ASSOC=$(aws ec2 describe-network-acls --filters Name=association.subnet-id,Values=$S --query 'NetworkAcls[0].Associations[?SubnetId==`'$S'`].NetworkAclAssociationId' --output text)
       aws ec2 replace-network-acl-association --association-id $ASSOC --network-acl-id $NACL_ID
     done
     ```
4. [ ] **Turn on VPC Flow Logs for the whole VPC** to a CloudWatch Logs group with 3-day retention.
   - **Console path:** **VPC → Your VPCs →** select the VPC **→ Flow logs → Create flow log**: Name `saa-d1-p2-flow`, Filter **All**, Maximum aggregation interval 10 minutes (cheapest) or 1 minute, Destination **Send to CloudWatch Logs**, Destination log group **Create new** `/vpc/saa-d1-p2/flow`, IAM role **Create new role**. Then **CloudWatch → Log groups →** the group **→ Actions → Edit retention setting → 3 days**.
   - **CLI path:**
     ```bash
     aws logs create-log-group --log-group-name /vpc/$P/flow --tags Project=saa-d1,Workshop=p2
     aws logs put-retention-policy --log-group-name /vpc/$P/flow --retention-in-days 3
     aws iam create-role --role-name $P-flowlogs --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"vpc-flow-logs.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
     aws iam put-role-policy --role-name $P-flowlogs --policy-name write-logs --policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":[\"logs:CreateLogStream\",\"logs:PutLogEvents\",\"logs:DescribeLogGroups\",\"logs:DescribeLogStreams\"],\"Resource\":\"arn:aws:logs:ap-southeast-2:$ACCOUNT_ID:log-group:/vpc/$P/flow:*\"}]}"
     aws ec2 create-flow-logs --resource-type VPC --resource-ids $VPC_ID --traffic-type ALL --log-destination-type cloud-watch-logs \
       --log-group-name /vpc/$P/flow --deliver-logs-permission-arn arn:aws:iam::$ACCOUNT_ID:role/$P-flowlogs --tag-specifications "ResourceType=vpc-flow-log,Tags=[{Key=Project,Value=saa-d1},{Key=Workshop,Value=p2}]"
     ```
5. [ ] **Verify.**
   ```bash
   aws ec2 describe-route-tables --filters Name=vpc-id,Values=$VPC_ID --query 'RouteTables[].{Name:Tags[?Key==`Name`]|[0].Value,Routes:Routes[].[DestinationCidrBlock,GatewayId]}' --output json
   ```
   Expected: `0.0.0.0/0` to an `igw-` only in `saa-d1-p2-rt-public`, only `local` in app and data tables.

**Cost trap / teardown:** VPC, subnets, route tables, and NACLs are free. Flow logs bill per GB ingested and stored. Delete order is in section 7.

---

### Milestone 2: Containerize the API and push it to ECR

**Skills:** supports 1.2.3 (no secrets in the image), 1.3.3. **Cost:** cents (ECR storage).

#### Why this matters
The leaked `.env` in Git is how this company got here. An image that bakes in a password is the same bug in a new place, and anyone who can pull the image can read it. This milestone makes the image secret-free and gives the database layer something real to defend: a search endpoint that uses bound parameters.

#### How it works
```
laptop: docker buildx build --platform linux/arm64 -> tag v1 -> push to private ECR repo saa-d1-p2/tickets-api
  repo settings: immutable tags (a rebuilt "latest" cannot silently replace what you tested), scan on push
image contains: code, python deps, RDS CA bundle (global-bundle.pem), non-root user. It contains NO credentials.
```
Endpoints: `GET /healthz` (no auth, no DB, for the target group), `GET /tickets`, `POST /tickets`, `GET /tickets/search?q=` (bound parameters).

#### What changes
| File | What changes |
|---|---|
| `src/tickets_api/main.py` | New: FastAPI app, routes above, `current_user` dependency on ticket routes |
| `src/tickets_api/db.py` | Copy the workshop module "Reading the secret so rotation does not break the app" verbatim. Plan addition: read `DB_SECRET_TTL_SECONDS` and `DB_POOL_RECYCLE_SECONDS` from env (defaults 300 and 900) so milestone 10 can shorten them |
| `src/tickets_api/auth.py` | Copy the workshop module "Verifying Cognito access tokens offline" verbatim (added to the routes in milestone 6) |
| `src/tickets_api/migrate.py`, `dbcheck.py` | New: create the `tickets` table, and print `SELECT version()` |
| `Dockerfile`, `docker-compose.yml`, `.dockerignore` | Multi-stage, non-root, arm64, local Postgres for tests |
| `tests/` | Only if D8 is yes: search endpoint uses bound parameters, `current_user` rejects bad tokens, `RotatingCredentials` refreshes on failure |

#### Implementation checklist
1. [ ] **Write the app and the Dockerfile.** Key Dockerfile lines (multi-stage, non-root, CA bundle copied in at build time):
   ```dockerfile
   FROM python:3.13-slim AS build
   COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv
   WORKDIR /app
   COPY pyproject.toml uv.lock ./
   RUN uv sync --frozen --no-dev --no-install-project
   COPY src ./src
   ADD https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /app/certs/global-bundle.pem
   FROM python:3.13-slim
   RUN useradd --create-home --uid 10001 app
   WORKDIR /app
   COPY --from=build /app /app
   ENV PATH="/app/.venv/bin:$PATH" PYTHONPATH=/app/src
   USER app
   EXPOSE 8000
   CMD ["uvicorn", "tickets_api.main:app", "--host", "0.0.0.0", "--port", "8000"]
   ```
2. [ ] **Run locally against Postgres in Docker Compose** and (if D8 yes) `uv run pytest -q`. Local runs set `DB_HOST=localhost`; the `verify-full` path is only exercised in AWS.
3. [ ] **Create the private ECR repository** with immutable tags and scan on push.
   - **Console path:** **Services → Elastic Container Registry → Private registry → Repositories → Create repository**: Visibility **Private**, Repository name `saa-d1-p2/tickets-api`, **Tag immutability: Enabled**, **Image scan settings → Scan on push: Enabled**, **Create**.
   - **CLI path:**
     ```bash
     aws ecr create-repository --repository-name saa-d1-p2/tickets-api --image-tag-mutability IMMUTABLE \
       --image-scanning-configuration scanOnPush=true --tags Key=Project,Value=saa-d1 Key=Workshop,Value=p2
     export ECR=$ACCOUNT_ID.dkr.ecr.ap-southeast-2.amazonaws.com/saa-d1-p2/tickets-api
     ```
4. [ ] **Build for arm64, log in, and push `v1`.**
   ```bash
   aws ecr get-login-password | docker login --username AWS --password-stdin $ACCOUNT_ID.dkr.ecr.ap-southeast-2.amazonaws.com
   docker buildx build --platform linux/arm64 -t $ECR:v1 --push .
   aws ecr describe-images --repository-name saa-d1-p2/tickets-api --query 'imageDetails[].imageTags'
   ```
   Expected: `[["v1"]]`. Every later change needs a new tag (`v2`, `v3`), because tags are immutable.

**Cost trap / teardown:** a few MB of ECR storage. Delete images and the repository at teardown (`aws ecr delete-repository --repository-name saa-d1-p2/tickets-api --force`).

---

### Milestone 3: Add the database tier

**Skills:** 1.2.2, 1.2.3, 1.3.2. **Cost:** RDS db.t4g.micro plus 20 GiB gp3 bills by the hour from now on.

#### Why this matters
The old RDS instance was publicly accessible with a password in Git. Encryption at rest can only be chosen when the database is created, and "publicly accessible" is a creation-time decision with real consequences. Choosing isolated subnets, no public access, encryption, and an RDS-managed secret at creation time means there is nothing to retrofit later.

#### How it works
```
create-db-instance --manage-master-user-password   -> RDS creates a secret in Secrets Manager and OWNS its rotation
                  --storage-encrypted (aws/rds key) -> data, backups, snapshots, replicas are encrypted
                  --no-publicly-accessible          -> no public IP even if a route existed
                  DB subnet group = the two data subnets (no route out)
Rotation: aws rds modify-db-instance --rotate-master-user-password -> RDS rotates it itself,
  so no rotation Lambda and no Secrets Manager path from the data subnets are needed.
```
PostgreSQL 15 and later default `rds.force_ssl` to on. Without `--engine-version`, RDS uses the current default (check it, it is later than 15).

#### What changes
| File | What changes |
|---|---|
| `scripts/m3_database.sh` | New: the commands below |
| `README.md` | DB endpoint and secret ARN are recorded as shell variable names, never as values |

#### Implementation checklist
1. [ ] **Create `sg-db` with no inbound rules and remove its default outbound rule.**
   - **Console path:** **VPC → Security groups → Create security group**: Name `saa-d1-p2-db`, Description `RDS tier`, VPC `saa-d1-p2-vpc`, add tag `Name=sg-db`, remove the outbound rule `All traffic 0.0.0.0/0`, **Create**.
   - **CLI path:**
     ```bash
     mk_sg() { aws ec2 create-security-group --group-name $P-$1 --description "$2" --vpc-id $VPC_ID \
       --tag-specifications "ResourceType=security-group,Tags=[{Key=Name,Value=sg-$1},{Key=Project,Value=saa-d1},{Key=Workshop,Value=p2}]" --query GroupId --output text; }
     SG_DB=$(mk_sg db "RDS tier")
     aws ec2 revoke-security-group-egress --group-id $SG_DB --ip-permissions 'IpProtocol=-1,IpRanges=[{CidrIp=0.0.0.0/0}]'
     ```
2. [ ] **Create the DB subnet group.**
   - **Console path:** **RDS → Subnet groups → Create DB subnet group**: Name `saa-d1-p2-data`, Description `Isolated data subnets`, VPC `saa-d1-p2-vpc`, AZs `ap-southeast-2a` and `2b`, Subnets the two `10.0.20.0/24` and `10.0.21.0/24`, **Create**.
   - **CLI path:**
     ```bash
     aws rds create-db-subnet-group --db-subnet-group-name saa-d1-p2-data --db-subnet-group-description "Isolated data subnets" \
       --subnet-ids $DATA_A $DATA_B --tags Key=Project,Value=saa-d1 Key=Workshop,Value=p2
     ```
3. [ ] **Create the encrypted, private, Single-AZ instance with a managed secret.**
   - **Console path:** **RDS → Databases → Create database → Standard create → PostgreSQL**. Templates **Dev/Test** (or Free tier if offered). DB instance identifier `saa-d1-p2-db`. Master username `ticketsadmin`. **Credentials management → Managed in AWS Secrets Manager**. Instance class **db.t4g.micro**. Storage **gp3**, 20 GiB. **Availability: Do not create a standby instance**. Connectivity: **Don't connect to an EC2 compute resource**, VPC `saa-d1-p2-vpc`, DB subnet group `saa-d1-p2-data`, **Public access: No**, existing security group `saa-d1-p2-db` (remove the default). **Additional configuration → Backup retention 1 day; Encryption enabled** (aws/rds). **Create database**.
   - **CLI path:**
     ```bash
     aws rds create-db-instance --db-instance-identifier saa-d1-p2-db --engine postgres --db-instance-class db.t4g.micro \
       --allocated-storage 20 --storage-type gp3 --master-username ticketsadmin --manage-master-user-password \
       --storage-encrypted --db-subnet-group-name saa-d1-p2-data --vpc-security-group-ids $SG_DB \
       --no-publicly-accessible --no-multi-az --backup-retention-period 1 \
       --tags Key=Project,Value=saa-d1 Key=Workshop,Value=p2
     aws rds wait db-instance-available --db-instance-identifier saa-d1-p2-db     # about 5 to 10 minutes
     DB_HOST=$(aws rds describe-db-instances --db-instance-identifier saa-d1-p2-db --query 'DBInstances[0].Endpoint.Address' --output text)
     DB_SECRET_ARN=$(aws rds describe-db-instances --db-instance-identifier saa-d1-p2-db --query 'DBInstances[0].MasterUserSecret.SecretArn' --output text)
     ```
4. [ ] **Verify.**
   ```bash
   aws rds describe-db-instances --db-instance-identifier saa-d1-p2-db --query "DBInstances[0].[StorageEncrypted,PubliclyAccessible,MasterUserSecret.SecretArn]"
   ```
   Expected: `true`, `false`, and a `secret:rds!db-...` ARN. Default engine version: `aws rds describe-db-engine-versions --engine postgres --default-only --query 'DBEngineVersions[0].EngineVersion'`.

**Cost trap / teardown:** the instance bills while it exists. You may stop it between sessions, but RDS restarts it automatically after seven days, and stopping does not stop endpoint, ALB, or Fargate charges. Delete with `aws rds delete-db-instance --db-instance-identifier saa-d1-p2-db --skip-final-snapshot --delete-automated-backups` (the managed secret is deleted with it).

---

### Milestone 4: Open private paths to AWS services and prove them with a one-off task

**Skills:** 1.1.2, 1.1.5, 1.2.1. **Cost:** five interface endpoints in two AZs are ten endpoint-hours every hour, usually the largest single line.

#### Why this matters
Without a NAT gateway, a new Fargate task in an app subnet cannot reach ECR, CloudWatch Logs, or Secrets Manager, and fails with `CannotPullContainerError` or `ResourceInitializationError`. That is the failure you will hit in real work. Adding a NAT gateway "to get it working" hides a missing endpoint and gives malware a path to call home. Endpoints give private subnets a path to named services only.

#### How it works
```
Task starts in app subnet (no route to the internet)
  ecr.api  (interface, private DNS) -> auth token + manifest
  ecr.dkr  (interface, private DNS) -> docker registry API
  S3 gateway endpoint (route in rt-app, free) -> image layers in prod-ap-southeast-2-starport-layer-bucket
  logs     (interface) -> awslogs driver
  secretsmanager (interface) -> app reads the RDS secret   [endpoint policy: GetSecretValue on ONE secret ARN]
  ssmmessages (interface) -> ECS Exec channel
Endpoint policy = a resource policy on the endpoint that caps what can flow through it.
```
A successful one-off task that prints `SELECT version()` proves in one shot: image pull, log path, secret read, security groups, NACL, and TLS to RDS.

#### What changes
| File | What changes |
|---|---|
| `policies/ep-s3.json`, `policies/ep-secrets.json` | New endpoint policies |
| `policies/task-trust.json`, `policies/task-role.json` | New IAM documents |
| `infra/taskdef-base.json` | New: Fargate task definition (replaced by CDK in milestone 8) |
| `src/tickets_api/dbcheck.py` | Used as the command override |

#### Implementation checklist
1. [ ] **Create `sg-endpoints` and `sg-app`, and wire the rules** (table below). Remove the default allow-all egress from `sg-app` and `sg-endpoints`.

   | Group | Inbound | Outbound |
   |---|---|---|
   | sg-alb | TCP 80 (and 443 with a certificate) from 0.0.0.0/0 | TCP 8000 to sg-app |
   | sg-app | TCP 8000 from sg-alb | TCP 443 to sg-endpoints; TCP 443 to the S3 prefix list; TCP 5432 to sg-db |
   | sg-endpoints | TCP 443 from sg-app | none needed |
   | sg-db | TCP 5432 from sg-app | none (default rule removed) |

   - **Console path:** **VPC → Security groups → Create security group** for `saa-d1-p2-endpoints` and `saa-d1-p2-app`. For each rule: select the group **→ Inbound rules (or Outbound rules) → Edit → Add rule**, type **HTTPS** or **Custom TCP**, and in **Source/Destination** pick the other security group (type `sg-` and choose by name tag) or the managed prefix list `com.amazonaws.ap-southeast-2.s3`.
   - **CLI path:**
     ```bash
     SG_EP=$(mk_sg endpoints "Interface endpoints"); SG_APP=$(mk_sg app "Fargate tasks")
     for G in $SG_EP $SG_APP; do aws ec2 revoke-security-group-egress --group-id $G --ip-permissions 'IpProtocol=-1,IpRanges=[{CidrIp=0.0.0.0/0}]'; done
     S3_PL=$(aws ec2 describe-prefix-lists --filters Name=prefix-list-name,Values=com.amazonaws.ap-southeast-2.s3 --query 'PrefixLists[0].PrefixListId' --output text)
     aws ec2 authorize-security-group-ingress --group-id $SG_EP --ip-permissions "IpProtocol=tcp,FromPort=443,ToPort=443,UserIdGroupPairs=[{GroupId=$SG_APP}]"
     aws ec2 authorize-security-group-egress  --group-id $SG_APP --ip-permissions "IpProtocol=tcp,FromPort=443,ToPort=443,UserIdGroupPairs=[{GroupId=$SG_EP}]" "IpProtocol=tcp,FromPort=443,ToPort=443,PrefixListIds=[{PrefixListId=$S3_PL}]" "IpProtocol=tcp,FromPort=5432,ToPort=5432,UserIdGroupPairs=[{GroupId=$SG_DB}]"
     aws ec2 authorize-security-group-ingress --group-id $SG_DB --ip-permissions "IpProtocol=tcp,FromPort=5432,ToPort=5432,UserIdGroupPairs=[{GroupId=$SG_APP}]"
     ```
2. [ ] **Write the two endpoint policies.**
   ```bash
   cat > policies/ep-s3.json <<'EOF'
   {"Statement":[{"Sid":"EcrLayersOnly","Effect":"Allow","Principal":"*","Action":["s3:GetObject"],"Resource":["arn:aws:s3:::prod-ap-southeast-2-starport-layer-bucket/*"]}]}
   EOF
   cat > policies/ep-secrets.json <<EOF
   {"Statement":[{"Sid":"OneSecretOnly","Effect":"Allow","Principal":"*","Action":["secretsmanager:GetSecretValue"],"Resource":["$DB_SECRET_ARN"]}]}
   EOF
   ```
3. [ ] **Create the S3 gateway endpoint and the five interface endpoints with private DNS.**
   - **Console path:** **VPC → Endpoints → Create endpoint**. For S3: Name `saa-d1-p2-s3`, **Type AWS services**, service `com.amazonaws.ap-southeast-2.s3` (type **Gateway**), VPC, **Route tables → rt-app only**, **Policy → Custom**, paste `ep-s3.json`. For each interface service (`ecr.api`, `ecr.dkr`, `logs`, `secretsmanager`, `ssmmessages`): type **Interface**, VPC, **Subnets → the two app subnets**, **Enable DNS name** checked, **Security groups → saa-d1-p2-endpoints**, policy Full access (Secrets Manager: Custom, paste `ep-secrets.json`).
   - **CLI path:**
     ```bash
     aws ec2 create-vpc-endpoint --vpc-id $VPC_ID --vpc-endpoint-type Gateway --service-name com.amazonaws.ap-southeast-2.s3 \
       --route-table-ids $RT_APP --policy-document file://policies/ep-s3.json --tag-specifications "ResourceType=vpc-endpoint,Tags=[{Key=Name,Value=$P-s3},{Key=Project,Value=saa-d1},{Key=Workshop,Value=p2}]"
     for SVC in ecr.api ecr.dkr logs secretsmanager ssmmessages; do
       POL=""; [ $SVC = secretsmanager ] && POL="--policy-document file://policies/ep-secrets.json"
       aws ec2 create-vpc-endpoint --vpc-id $VPC_ID --vpc-endpoint-type Interface --service-name com.amazonaws.ap-southeast-2.$SVC \
         --subnet-ids $APP_A $APP_B --security-group-ids $SG_EP --private-dns-enabled $POL \
         --tag-specifications "ResourceType=vpc-endpoint,Tags=[{Key=Name,Value=$P-$SVC},{Key=Project,Value=saa-d1},{Key=Workshop,Value=p2}]"
     done
     aws ec2 describe-vpc-endpoints --filters Name=vpc-id,Values=$VPC_ID --query 'VpcEndpoints[].[ServiceName,State,PrivateDnsEnabled]' --output table
     ```
     Expected: six endpoints, all `available` (interface ones take a few minutes), `PrivateDnsEnabled` true for the five interface endpoints.
4. [ ] **Create the two IAM roles (execution role and task role).** The execution role is the ECS agent's permission (pull image, write logs). The task role is the app's permission (read one secret, ECS Exec channels). Keeping them apart is least privilege.
   - **Console path:** **IAM → Roles → Create role → AWS service → Elastic Container Service → Elastic Container Service Task**. Execution role: attach `AmazonECSTaskExecutionRolePolicy`, name `saa-d1-p2-task-exec`. Task role: create it with no managed policy, name `saa-d1-p2-task`, then **Add permissions → Create inline policy → JSON**, paste `task-role.json`.
   - **CLI path:**
     ```bash
     cat > policies/task-trust.json <<'EOF'
     {"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ecs-tasks.amazonaws.com"},"Action":"sts:AssumeRole"}]}
     EOF
     cat > policies/task-role.json <<EOF
     {"Version":"2012-10-17","Statement":[
       {"Effect":"Allow","Action":"secretsmanager:GetSecretValue","Resource":"$DB_SECRET_ARN"},
       {"Effect":"Allow","Action":["ssmmessages:CreateControlChannel","ssmmessages:CreateDataChannel","ssmmessages:OpenControlChannel","ssmmessages:OpenDataChannel"],"Resource":"*"}]}
     EOF
     aws iam create-role --role-name $P-task-exec --assume-role-policy-document file://policies/task-trust.json
     aws iam attach-role-policy --role-name $P-task-exec --policy-arn arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy
     aws iam create-role --role-name $P-task --assume-role-policy-document file://policies/task-trust.json
     aws iam put-role-policy --role-name $P-task --policy-name app --policy-document file://policies/task-role.json
     ```
5. [ ] **Create the cluster, the log group, and the task definition.**
   - **Console path:** **ECS → Clusters → Create cluster** name `saa-d1-p2`, infrastructure **AWS Fargate (serverless)**. **CloudWatch → Log groups → Create log group** `/ecs/saa-d1-p2/tickets-api`, retention 3 days. **ECS → Task definitions → Create new task definition → Create new task definition with JSON**, paste `taskdef-base.json`.
   - **CLI path:**
     ```bash
     aws ecs create-cluster --cluster-name saa-d1-p2 --tags key=Project,value=saa-d1 key=Workshop,value=p2
     aws logs create-log-group --log-group-name /ecs/$P/tickets-api && aws logs put-retention-policy --log-group-name /ecs/$P/tickets-api --retention-in-days 3
     cat > infra/taskdef-base.json <<EOF
     {"family":"$P-tickets-api","networkMode":"awsvpc","requiresCompatibilities":["FARGATE"],"cpu":"256","memory":"512",
      "runtimePlatform":{"cpuArchitecture":"ARM64","operatingSystemFamily":"LINUX"},
      "executionRoleArn":"arn:aws:iam::$ACCOUNT_ID:role/$P-task-exec","taskRoleArn":"arn:aws:iam::$ACCOUNT_ID:role/$P-task",
      "containerDefinitions":[{"name":"api","image":"$ECR:v1","essential":true,"portMappings":[{"containerPort":8000}],
        "environment":[{"name":"AWS_REGION","value":"ap-southeast-2"},{"name":"DB_HOST","value":"$DB_HOST"},{"name":"DB_SECRET_ARN","value":"$DB_SECRET_ARN"}],
        "logConfiguration":{"logDriver":"awslogs","options":{"awslogs-group":"/ecs/$P/tickets-api","awslogs-region":"ap-southeast-2","awslogs-stream-prefix":"api"}}}],
      "tags":[{"key":"Project","value":"saa-d1"},{"key":"Workshop","value":"p2"}]}
     EOF
     aws ecs register-task-definition --cli-input-json file://infra/taskdef-base.json --query taskDefinition.taskDefinitionArn
     ```
     `DB_SECRET_ARN` is an ARN, not a password, so it is safe in the task definition. `AWS_REGION` is set explicitly because the auth module fails at import without it.
6. [ ] **Run one task and read the log.**
   ```bash
   aws ecs run-task --cluster saa-d1-p2 --launch-type FARGATE --task-definition $P-tickets-api \
     --network-configuration "awsvpcConfiguration={subnets=[$APP_A],securityGroups=[$SG_APP],assignPublicIp=DISABLED}" \
     --overrides '{"containerOverrides":[{"name":"api","command":["python","-m","tickets_api.dbcheck"]}]}' --query 'tasks[0].taskArn' --output text
   aws logs tail /ecs/$P/tickets-api --since 10m --follow
   ```
   Expected: a log line like `PostgreSQL 1x.x on aarch64...`. If the task stops with `ResourceInitializationError`, an endpoint, route, or security group rule is missing. Read `aws ecs describe-tasks ... --query 'tasks[0].stoppedReason'`.

**Cost trap / teardown:** endpoints are the biggest hourly line. Cost levers: D6 (one AZ), delete endpoints between sessions (a few minutes to recreate). Do **not** add a NAT gateway to get past an error.

---
### Milestone 5: Run the service behind the ALB with ECS Exec

**Skills:** 1.2.1, 1.2.2, 1.2.3. **Cost:** ALB hourly, two Fargate tasks, two public IPv4 addresses on the ALB.

#### Why this matters
The old instance had port 22 open to the world. A bastion host or SSH key is one more long-lived credential and one more open port. The load balancer must be the only thing the internet can touch, and engineers who need a shell should get one through an audited AWS channel that opens no inbound port.

#### How it works
```
Internet -> ALB (public subnets, sg-alb: 80 from 0.0.0.0/0, egress 8000 to sg-app)
         -> target group (type ip, port 8000, health check GET /healthz)
         -> Fargate task ENIs in app subnets (sg-app: 8000 from sg-alb ONLY, no public IP)
ECS Exec: aws ecs execute-command -> Session Manager channel via ssmmessages endpoint -> shell in the container
  needs: enableExecuteCommand on the service, ssmmessages:* on the TASK role, the ssmmessages endpoint, plugin on your machine
  audit: every ExecuteCommand call is recorded in CloudTrail; session logging to CloudWatch or S3 is optional cluster config
Schema migration: a one-off task with a command override (your laptop has no route to the database)
```

#### What changes
| File | What changes |
|---|---|
| `src/tickets_api/migrate.py` | Used by the one-off migration task |
| `scripts/m5_service.sh` | New: the commands below |

#### Implementation checklist
1. [ ] **Create `sg-alb` and open sg-app to it.**
   - **Console path:** **VPC → Security groups → Create security group** `saa-d1-p2-alb`; inbound **HTTP 80 from Anywhere-IPv4**; outbound **Custom TCP 8000 to** `saa-d1-p2-app` (remove the default all-traffic rule). On `saa-d1-p2-app` add inbound **Custom TCP 8000** source `saa-d1-p2-alb`.
   - **CLI path:**
     ```bash
     SG_ALB=$(mk_sg alb "Internet-facing ALB")
     aws ec2 revoke-security-group-egress --group-id $SG_ALB --ip-permissions 'IpProtocol=-1,IpRanges=[{CidrIp=0.0.0.0/0}]'
     aws ec2 authorize-security-group-ingress --group-id $SG_ALB --ip-permissions 'IpProtocol=tcp,FromPort=80,ToPort=80,IpRanges=[{CidrIp=0.0.0.0/0,Description=http}]'
     aws ec2 authorize-security-group-egress  --group-id $SG_ALB --ip-permissions "IpProtocol=tcp,FromPort=8000,ToPort=8000,UserIdGroupPairs=[{GroupId=$SG_APP}]"
     aws ec2 authorize-security-group-ingress --group-id $SG_APP --ip-permissions "IpProtocol=tcp,FromPort=8000,ToPort=8000,UserIdGroupPairs=[{GroupId=$SG_ALB}]"
     ```
2. [ ] **Create the ALB, target group, and HTTP listener.**
   - **Console path:** **EC2 → Load Balancers → Create load balancer → Application Load Balancer**: Name `saa-d1-p2-alb`, **Internet-facing**, IPv4, VPC `saa-d1-p2-vpc`, **Mappings** the two public subnets, **Security groups** `saa-d1-p2-alb` only. **Listeners and routing → HTTP:80 → Create target group**: type **IP addresses**, name `saa-d1-p2-tg`, HTTP 8000, **Health check path `/healthz`**, skip registering targets, then select it as the default action, **Create load balancer**.
   - **CLI path:**
     ```bash
     ALB_ARN=$(aws elbv2 create-load-balancer --name $P-alb --type application --scheme internet-facing --subnets $PUB_A $PUB_B --security-groups $SG_ALB --tags Key=Project,Value=saa-d1 Key=Workshop,Value=p2 --query 'LoadBalancers[0].LoadBalancerArn' --output text)
     TG_ARN=$(aws elbv2 create-target-group --name $P-tg --protocol HTTP --port 8000 --vpc-id $VPC_ID --target-type ip --health-check-path /healthz --tags Key=Project,Value=saa-d1 Key=Workshop,Value=p2 --query 'TargetGroups[0].TargetGroupArn' --output text)
     aws elbv2 create-listener --load-balancer-arn $ALB_ARN --protocol HTTP --port 80 --default-actions Type=forward,TargetGroupArn=$TG_ARN
     ALB_DNS=$(aws elbv2 describe-load-balancers --load-balancer-arns $ALB_ARN --query 'LoadBalancers[0].DNSName' --output text)
     ```
3. [ ] **Run the schema migration as a one-off task** (same `run-task` as milestone 4 with `"command":["python","-m","tickets_api.migrate"]`) and check the log.
4. [ ] **Create the ECS service** with two tasks, no public IP, ECS Exec on, and the deployment circuit breaker on.
   - **Console path:** **ECS → Clusters → saa-d1-p2 → Services → Create**: Compute options **Launch type Fargate**, Task definition `saa-d1-p2-tickets-api`, Service name `tickets-api`, Desired tasks 2. **Networking**: VPC, subnets the two app subnets, security group `saa-d1-p2-app`, **Public IP: Turned off**. **Load balancing**: existing ALB, container `api:8000`, existing target group. **Deployment options → Deployment failure detection → Use the Amazon ECS deployment circuit breaker** with rollback. **Troubleshooting configuration → Turn on ECS Exec**.
   - **CLI path:**
     ```bash
     aws ecs create-service --cluster saa-d1-p2 --service-name tickets-api --task-definition $P-tickets-api --desired-count 2 --launch-type FARGATE \
       --network-configuration "awsvpcConfiguration={subnets=[$APP_A,$APP_B],securityGroups=[$SG_APP],assignPublicIp=DISABLED}" \
       --load-balancers "targetGroupArn=$TG_ARN,containerName=api,containerPort=8000" --health-check-grace-period-seconds 30 \
       --deployment-circuit-breaker enable=true,rollback=true --enable-execute-command --tags key=Project,value=saa-d1 key=Workshop,value=p2
     aws ecs wait services-stable --cluster saa-d1-p2 --services tickets-api
     aws elbv2 describe-target-health --target-group-arn $TG_ARN --query 'TargetHealthDescriptions[].TargetHealth.State'
     curl -s -o /dev/null -w "%{http_code}\n" http://$ALB_DNS/healthz
     ```
     Expected: `["healthy","healthy"]` and `200`.
5. [ ] **Install the Session Manager plugin (WSL2, Ubuntu) and open a shell.** Download the plugin from the AWS documentation page "Install the Session Manager plugin for the AWS CLI" (Ubuntu 64-bit `.deb`), `sudo dpkg -i session-manager-plugin.deb`, then:
   ```bash
   TASK_ID=$(aws ecs list-tasks --cluster saa-d1-p2 --service-name tickets-api --query 'taskArns[0]' --output text | awk -F/ '{print $NF}')
   aws ecs execute-command --cluster saa-d1-p2 --task $TASK_ID --container api --interactive --command "/bin/sh"
   ```
   Expected: a shell prompt. No port 22 is open anywhere. If it fails with `TargetNotConnectedException`, check `ssmmessages` endpoint, the task role's `ssmmessages:*`, and that the service was created with `--enable-execute-command`.

**Cost trap / teardown:** ALB, public IPv4 per AZ, Fargate. Delete service (`aws ecs update-service ... --desired-count 0` then `delete-service --force`), ALB, target group.

---

### Milestone 6: Require sign-in with Cognito

**Skills:** 1.2.3, and 1.3.3 for the HTTPS option. **Cost:** cents (a few monthly active users).

#### Why this matters
The ticket endpoints currently answer anyone who finds the ALB DNS name. Writing your own password storage is how the company ends up in the next pen test report. Cognito stores the credentials, enforces MFA, and issues signed tokens. The service only verifies them.

#### How it works
```
client -> Cognito (USER_PASSWORD_AUTH + TOTP) -> access token (JWT, RS256)
client -> ALB -> FastAPI current_user dependency:
   header kid -> pick key from JWKS in COGNITO_JWKS (public keys, loaded at deploy time, no outbound call)
   verify signature, iss == https://cognito-idp.ap-southeast-2.amazonaws.com/<pool-id>, exp
   require token_use == "access" and client_id == app client   (access tokens carry client_id, not aud)
   no token or bad token -> 401 with WWW-Authenticate: Bearer
```
If the pool's signing keys rotate or you recreate the pool, redeploy with a fresh JWKS. The design does not use a Cognito interface endpoint (the docs do not say it serves the JWKS document).

#### What changes
| File | What changes |
|---|---|
| `src/tickets_api/main.py` | `Depends(current_user)` on `/tickets*` routes. `/healthz` stays open |
| `infra/taskdef-base.json` | Env adds `COGNITO_USER_POOL_ID`, `COGNITO_APP_CLIENT_ID`, `COGNITO_JWKS` (new image tag `v2`) |
| `scripts/get_token.py` | New: boto3 sign-in with TOTP, prints the access token |

#### Implementation checklist
1. [ ] **Create the user pool with required TOTP MFA and an app client.** On the CLI, create the pool without `--mfa-configuration` (it fails at creation unless SMS is configured) and then set MFA.
   - **Console path:** **Amazon Cognito → User pools → Create user pool**. Sign-in identifiers **Email**. **MFA enforcement: Require MFA**, MFA methods **Authenticator apps** only. Self-registration **off**. Email provider **Send email with Cognito**. User pool name `saa-d1-p2-users`. Initial app client: type **Single-page application** (no client secret), name `saa-d1-p2-app`, then open the client and enable **ALLOW_USER_PASSWORD_AUTH** and **ALLOW_REFRESH_TOKEN_AUTH**. (Wizard labels change, match by intent.)
   - **CLI path:**
     ```bash
     POOL_ID=$(aws cognito-idp create-user-pool --pool-name $P-users --username-attributes email --auto-verified-attributes email \
       --admin-create-user-config AllowAdminCreateUserOnly=true --user-pool-tags Project=saa-d1,Workshop=p2 --query UserPool.Id --output text)
     aws cognito-idp set-user-pool-mfa-config --user-pool-id $POOL_ID --software-token-mfa-configuration Enabled=true --mfa-configuration ON
     CLIENT_ID=$(aws cognito-idp create-user-pool-client --user-pool-id $POOL_ID --client-name $P-app --no-generate-secret \
       --explicit-auth-flows ALLOW_USER_PASSWORD_AUTH ALLOW_REFRESH_TOKEN_AUTH --query UserPoolClient.ClientId --output text)
     ```
2. [ ] **Fetch the JWKS and pass it, with the pool and client IDs, to the task.**
   ```bash
   curl -s https://cognito-idp.ap-southeast-2.amazonaws.com/$POOL_ID/.well-known/jwks.json > infra/jwks.json
   ```
   Add the three env vars to `infra/taskdef-base.json` (the JWKS as a compact JSON string), build and push `v2` (`docker buildx build --platform linux/arm64 -t $ECR:v2 --push .`), register a new task definition revision, and roll the service:
   ```bash
   aws ecs register-task-definition --cli-input-json file://infra/taskdef-base.json
   aws ecs update-service --cluster saa-d1-p2 --service tickets-api --task-definition $P-tickets-api --force-new-deployment
   ```
   The keys are public, so an environment variable is fine and the task never needs a route to Cognito.
3. [ ] **Create a test user and register a TOTP authenticator.**
   - **Console path:** **Cognito → User pools → saa-d1-p2-users → Users → Create user**, email `you+tester@yourdomain`, set a permanent password (uncheck sending an invite if you prefer). Sign-in and MFA enrolment happen through the CLI flow below, because the app has no login page.
   - **CLI path:**
     ```bash
     aws cognito-idp admin-create-user --user-pool-id $POOL_ID --username tester@example.com --message-action SUPPRESS
     aws cognito-idp admin-set-user-password --user-pool-id $POOL_ID --username tester@example.com --password "$TEST_PASSWORD" --permanent
     aws cognito-idp initiate-auth --client-id $CLIENT_ID --auth-flow USER_PASSWORD_AUTH --auth-parameters USERNAME=tester@example.com,PASSWORD="$TEST_PASSWORD"
     ```
     The first response is the `MFA_SETUP` challenge with a `Session`. Then `aws cognito-idp associate-software-token --session <SESSION>` returns a `SecretCode` and a new `Session`. Generate a code (`uv run python -c "import pyotp,sys; print(pyotp.TOTP(sys.argv[1]).now())" <SECRET>`, after `uv add --dev pyotp`), `aws cognito-idp verify-software-token --session <SESSION> --user-code <CODE>`, then `aws cognito-idp respond-to-auth-challenge --client-id $CLIENT_ID --challenge-name MFA_SETUP --session <SESSION> --challenge-responses USERNAME=tester@example.com`. Later sign-ins answer a `SOFTWARE_TOKEN_MFA` challenge with `SOFTWARE_TOKEN_MFA_CODE`. Put the whole flow in `scripts/get_token.py` and keep the TOTP secret and password in environment variables, never in the repo.
4. [ ] **Verify 401 without a token and 200 with one.**
   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" http://$ALB_DNS/tickets                                        # 401
   export ACCESS_TOKEN=$(uv run python scripts/get_token.py)
   curl -s -o /dev/null -w "%{http_code}\n" -H "Authorization: Bearer $ACCESS_TOKEN" http://$ALB_DNS/tickets   # 200
   ```
5. [ ] **(Optional, only if you own a domain) HTTPS with ACM and `authenticate-cognito`.**
   - **Console path:** **Certificate Manager → Request → Request a public certificate** `tickets.<yourdomain>`, **DNS validation**, create the CNAME in your DNS, wait for **Issued**. **EC2 → Load Balancers → saa-d1-p2-alb → Listeners → Add listener**: HTTPS 443, certificate from ACM, security policy `ELBSecurityPolicy-TLS13-1-2-2021-06`, action **Authenticate → Amazon Cognito** then forward. Edit the HTTP:80 listener to **Redirect to HTTPS 443**. Add inbound 443 to `sg-alb`. In Cognito add a **domain** and the callback `https://<your-domain>/oauth2/idpresponse` to the app client.
   - **CLI path:**
     ```bash
     CERT_ARN=$(aws acm request-certificate --domain-name tickets.<yourdomain> --validation-method DNS --query CertificateArn --output text)
     aws acm describe-certificate --certificate-arn $CERT_ARN --query 'Certificate.DomainValidationOptions[0].ResourceRecord'
     aws cognito-idp create-user-pool-domain --domain $P-$ME --user-pool-id $POOL_ID
     aws ec2 authorize-security-group-ingress --group-id $SG_ALB --ip-permissions 'IpProtocol=tcp,FromPort=443,ToPort=443,IpRanges=[{CidrIp=0.0.0.0/0}]'
     ```
     Then `aws elbv2 create-listener --protocol HTTPS --port 443 --certificates CertificateArn=$CERT_ARN --ssl-policy ELBSecurityPolicy-TLS13-1-2-2021-06 --default-actions file://listener-actions.json` where the file holds an `authenticate-cognito` action (order 1) and a `forward` action (order 2), and `aws elbv2 modify-listener` on port 80 to a redirect action. ACM renews DNS-validated certificates in use automatically.

**Cost trap / teardown:** `aws cognito-idp delete-user-pool-domain` (if created) then `delete-user-pool`. ACM public certificates are free, the domain and DNS zone are not.

---

### Milestone 7: Put AWS WAF in front and turn on detection

**Skills:** 1.2.3. **Cost:** WAF charges (see section 7), GuardDuty after a 30-day trial, log ingestion.

#### Why this matters
The developers fixed the injectable query, but the customer's questionnaire asks for controls that do not depend on every developer being perfect. A SQL injection reaching the application means one missed bound parameter is a breach. A WAF in front of the ALB blocks common attack patterns and floods before the app runs.

#### How it works
```
request -> WAF web ACL saa-d1-p2-acl (default Allow), rules in priority order:
  0  rate-limit-per-ip        100 requests / 60 s per IP -> Block (rate rules re-evaluate about every 10 s, so the cut-off is not exact)
  10 AWSManagedRulesCommonRuleSet  (OverrideAction None: its own rule actions apply)
  20 AWSManagedRulesSQLiRuleSet    (named aws-sql-database)
-> ALB only if allowed.  Blocked: 403.   OverrideAction Count = trial a group on real traffic before blocking.
Shield Standard protects the ALB at layers 3 and 4 automatically, no charge.
GuardDuty: account, network, and DNS signals -> findings.  WAF logs -> log group aws-waf-logs-saa-d1-p2.
```
The Core rule set has a body size rule: a large POST body can be blocked. The WAF log names the rule, then override just that rule to Count.

#### What changes
| File | What changes |
|---|---|
| `policies/waf-rules.json` | New: the three rules (below) |
| `README.md` | Design note: Shield Standard is already on, and one sentence on when Shield Advanced pays for itself (DDoS cost protection, 24/7 response team, large or frequent attacks) |

#### Implementation checklist
1. [ ] **Write the rules file** (workshop section "The web ACL rules", verbatim).
   ```bash
   cat > policies/waf-rules.json <<'EOF'
   [
     {"Name":"rate-limit-per-ip","Priority":0,"Statement":{"RateBasedStatement":{"Limit":100,"EvaluationWindowSec":60,"AggregateKeyType":"IP"}},"Action":{"Block":{}},
      "VisibilityConfig":{"SampledRequestsEnabled":true,"CloudWatchMetricsEnabled":true,"MetricName":"rate-limit-per-ip"}},
     {"Name":"aws-common-rule-set","Priority":10,"Statement":{"ManagedRuleGroupStatement":{"VendorName":"AWS","Name":"AWSManagedRulesCommonRuleSet"}},"OverrideAction":{"None":{}},
      "VisibilityConfig":{"SampledRequestsEnabled":true,"CloudWatchMetricsEnabled":true,"MetricName":"aws-common-rule-set"}},
     {"Name":"aws-sql-database","Priority":20,"Statement":{"ManagedRuleGroupStatement":{"VendorName":"AWS","Name":"AWSManagedRulesSQLiRuleSet"}},"OverrideAction":{"None":{}},
      "VisibilityConfig":{"SampledRequestsEnabled":true,"CloudWatchMetricsEnabled":true,"MetricName":"aws-sql-database"}}
   ]
   EOF
   ```
2. [ ] **Create the web ACL and associate it with the ALB.**
   - **Console path:** **WAF & Shield → Web ACLs** (the new console calls them protection packs) **→ Create web ACL**: Name `saa-d1-p2-acl`, Resource type **Regional resources**, Region **Asia Pacific (Sydney)**, **Associated AWS resources → Add → Application Load Balancer → saa-d1-p2-alb**. **Add rules → Add managed rule groups → AWS managed rule groups**: add **Core rule set** and **SQL database**. **Add rules → Add my own rules → Rate-based rule** limit 100, window 1 minute, aggregate by IP, action Block. Order: rate rule first. Default action **Allow**. Enable request sampling and CloudWatch metrics.
   - **CLI path:**
     ```bash
     ACL_ARN=$(aws wafv2 create-web-acl --name $P-acl --scope REGIONAL --default-action Allow={} \
       --visibility-config SampledRequestsEnabled=true,CloudWatchMetricsEnabled=true,MetricName=$P-acl --rules file://policies/waf-rules.json \
       --tags Key=Project,Value=saa-d1 Key=Workshop,Value=p2 --query Summary.ARN --output text)
     aws wafv2 associate-web-acl --web-acl-arn $ACL_ARN --resource-arn $ALB_ARN
     aws wafv2 get-web-acl-for-resource --resource-arn $ALB_ARN --query WebACL.Name
     ```
3. [ ] **Send WAF logs to CloudWatch Logs.** The log group name must start with `aws-waf-logs-`.
   - **Console path:** **WAF & Shield → Web ACLs → saa-d1-p2-acl → Logging and metrics → Enable logging → Amazon CloudWatch Logs log group → aws-waf-logs-saa-d1-p2**. Then **CloudWatch → Log groups → Actions → Edit retention setting → 3 days**.
   - **CLI path:**
     ```bash
     aws logs create-log-group --log-group-name aws-waf-logs-$P && aws logs put-retention-policy --log-group-name aws-waf-logs-$P --retention-in-days 3
     aws wafv2 put-logging-configuration --logging-configuration ResourceArn=$ACL_ARN,LogDestinationConfigs=arn:aws:logs:ap-southeast-2:$ACCOUNT_ID:log-group:aws-waf-logs-$P
     ```
4. [ ] **Enable GuardDuty and read one sample finding.**
   - **Console path:** **GuardDuty → Get started → Enable GuardDuty**. **Settings → Generate sample findings**, then open one finding under **Findings**.
   - **CLI path:**
     ```bash
     DETECTOR_ID=$(aws guardduty create-detector --enable --tags Project=saa-d1 --query DetectorId --output text)
     aws guardduty create-sample-findings --detector-id $DETECTOR_ID
     aws guardduty list-findings --detector-id $DETECTOR_ID --max-items 3
     ```
   If a detector already exists (Project 1 or earlier), use `aws guardduty list-detectors` and keep it. Leave optional Runtime Monitoring for ECS off.

**Cost trap / teardown:** until 31 Jan 2027, WAF bills per web ACL per month and per rule or rule group per month plus per million requests. From 1 Feb 2027 it bills per protected resource-hour (US$0.01 per hour for the ALB at the time of writing) plus US$0.60 per million requests, with no charge for web ACLs or rules (AWS WAF pricing page, read 30 Nov 2026, re-check on the day). Teardown: disassociate, then `aws wafv2 delete-web-acl --name $P-acl --scope REGIONAL --id <ID> --lock-token <TOKEN>`. GuardDuty: the Project 1 guardrail denies `DeleteDetector`, so suspend with `aws guardduty update-detector --detector-id $DETECTOR_ID --no-enable`.

---

### Milestone 8: Codify and rebuild from code

**Skills:** all of the above, repeatably. **Cost:** none by itself. It is the cheapest way to run the project.

#### Why this matters
The stack bills by the hour whether or not anyone uses it. If recreating it takes an evening of console clicking, you will leave it running. One command to destroy and one to rebuild is the cost control. The same code makes `cdk diff` show widened security group rules before they ship.

#### How it works
```
cdk deploy --all (about 4 stacks)
  network  : VPC (3 subnet groups, 0 NAT), route tables, data NACL, endpoints + policies, flow logs
  data     : RDS (L1 CfnDBInstance with ManageMasterUserPassword), sg-db
  auth     : Cognito pool + client
  service  : ECR repo reference, roles, ECS cluster/service/task def, ALB, WAF + association + logging
cdk destroy --all at the end of every session
```
JWKS is passed to the service stack through CDK context, fetched by a small script after the auth stack deploys.

#### What changes
| File | What changes |
|---|---|
| `infra/app.py`, `infra/cdk.json` | New. `cdk.json` app: `uv run python app.py` |
| `infra/stacks/network.py` | `ec2.Vpc` with `subnet_configuration` public, app, data (isolated types), `nat_gateways=0`, `ec2.NetworkAcl`, `InterfaceVpcEndpoint` with `private_dns_enabled=True`, gateway endpoint to the app subnets, flow log |
| `infra/stacks/data.py` | `rds.CfnDBInstance(..., manage_master_user_password=True, storage_encrypted=True, publicly_accessible=False)` (L2 support for the RDS-managed secret is unverified, so use L1) |
| `infra/stacks/auth.py` | `cognito.UserPool` with MFA required, `UserPoolClient` |
| `infra/stacks/service.py` | Explicit `elbv2.ApplicationLoadBalancer` and `ecs.FargateService` (not `ecs_patterns`, so the SG chain stays visible), `wafv2.CfnWebACL`, `CfnWebACLAssociation` |
| `scripts/fetch_jwks.py` | New: fetch JWKS after the auth stack deploys |

#### Implementation checklist
1. [ ] **Bootstrap CDK in the account** (once). **Console path:** none (it deploys the `CDKToolkit` stack, visible in **CloudFormation → Stacks**). **CLI path:** `uv add --dev aws-cdk-lib constructs && npx cdk bootstrap aws://$ACCOUNT_ID/ap-southeast-2`.
2. [ ] **Write the four stacks** per the table. Pass nothing secret through context, only public values (JWKS, pool and client IDs).
3. [ ] **Delete the console-built resources** in this order: disassociate and delete the web ACL; delete the ECS service and cluster; the ALB and target group; the RDS instance (`--skip-final-snapshot --delete-automated-backups`); interface endpoints and the S3 endpoint; flow log and log groups; the user pool; and finally the VPC (subnets, route tables, NACL, security groups, IGW first). Keep the ECR repository.
   - **Console path:** each service's console, **Actions → Delete**.
   - **CLI path:** `aws wafv2 delete-web-acl`, `aws ecs delete-service --force`, `aws ecs delete-cluster`, `aws elbv2 delete-load-balancer`, `aws elbv2 delete-target-group`, `aws rds delete-db-instance ...`, `aws ec2 delete-vpc-endpoints --vpc-endpoint-ids ...`, `aws ec2 delete-flow-logs`, `aws logs delete-log-group`, `aws cognito-idp delete-user-pool`, then `delete-nat-gateway` (none), `delete-subnet`, `delete-route-table`, `delete-network-acl`, `delete-security-group`, `detach-internet-gateway`, `delete-internet-gateway`, `delete-vpc`.
4. [ ] **Deploy from code and rerun the checks from milestones 4 to 7.**
   ```bash
   cd infra && npx cdk diff --all        # read the security group section first, widened ingress shows in its own table
   npx cdk deploy --all --require-approval broadening
   ```

**Cost trap / teardown:** `npx cdk destroy --all` at the end of every session. The RDS removal policy must be `DESTROY` with no final snapshot for a lab.

---

### Milestone 9: Measure what the protection costs in latency and money

**Skills:** 1.2.1, 1.2.3. **Cost:** a few cents of requests. A NAT gateway comparison, if you build one, bills hourly: delete it the same hour.

#### Why this matters
"Does the WAF slow us down?" and "is the NAT gateway cheaper than all these endpoints?" are the two questions the CTO will ask. Opinions are free and wrong half the time. The method matters more than the number: same client, alternating runs, percentiles instead of averages.

#### How it works
```
latency: scripts/load.py (workshop script, verbatim) x 500 requests, alternating WAF associated / disassociated, record p50 and p95.
  compare with the ALB TargetResponseTime metric (excludes WAF and the internet path) to see how much is your app.
cost model (names from the workshop):
  E = 5 interface endpoints, Z = 2 AZs, N = 1 or 2 NAT gateways
  endpoints per month = E x Z x h_ep x 730 + GB x d_ep
  NAT per month       = N x h_nat x 730     + GB x d_nat
  endpoints cost more at idle when E x Z x h_ep > N x h_nat
  they win back the gap once GB > 730 x (E x Z x h_ep - N x h_nat) / (d_nat - d_ep)
  (S3 traffic excluded: the gateway endpoint is free in both designs)
```
Worked example, computed in this plan from the Sydney rates the guide recorded in Nov 2026 (US$0.013 per endpoint-AZ-hour, US$0.01 per GB; US$0.059 per NAT-hour, US$0.059 per GB). Redo with live prices: endpoints at idle are 5 x 2 x 0.013 x 730 = US$94.90 per month, one NAT is US$43.07, two NATs are US$86.14. Break-even against one NAT is about 1,058 GB per month, against two NATs about 179 GB per month. The guide's own US East example (US$0.01 and US$0.045) reaches a different split, so the conclusion depends on the Region. A NAT design also gives every private container a route to the internet, which no price comparison captures.

#### What changes
| File | What changes |
|---|---|
| `scripts/load.py` | Copy the workshop "latency and load script" verbatim |
| `scripts/cost_model.py` | New: reads rates from the Price List API or env vars, prints three monthly costs and the break-even |
| `README.md` | WAF p50 and p95 with and without, three monthly estimates, break-even volume |

#### Implementation checklist
1. [ ] **Alternate runs with and without the web ACL.**
   ```bash
   for i in 1 2 3; do
     aws wafv2 associate-web-acl --web-acl-arn $ACL_ARN --resource-arn $ALB_ARN; sleep 60
     uv run python scripts/load.py http://$ALB_DNS/tickets --token "$ACCESS_TOKEN" --count 500 --delay 0.7   # delay keeps you under the rate rule
     aws wafv2 disassociate-web-acl --resource-arn $ALB_ARN; sleep 60
     uv run python scripts/load.py http://$ALB_DNS/tickets --token "$ACCESS_TOKEN" --count 500 --delay 0.7
   done
   aws wafv2 associate-web-acl --web-acl-arn $ACL_ARN --resource-arn $ALB_ARN
   ```
   The 0.7 second delay keeps the rate under 100 per 60 seconds, so the rate rule does not block your own measurement. If you need speed, raise the rate rule limit for the test and restore it.
   - **Console path:** **WAF & Shield → Web ACLs → saa-d1-p2-acl → Associated AWS resources → Disassociate / Add**.
2. [ ] **Read `TargetResponseTime`.**
   - **Console path:** **CloudWatch → Metrics → ApplicationELB → Per AppELB, per TG Metrics → TargetResponseTime**.
   - **CLI path:** `aws cloudwatch get-metric-statistics --namespace AWS/ApplicationELB --metric-name TargetResponseTime --dimensions Name=LoadBalancer,Value=<app/saa-d1-p2-alb/ID> --start-time <ISO> --end-time <ISO> --period 300 --statistics Average`
3. [ ] **Fetch the current rates** (Price List API, served from `us-east-1`; or copy them from the pricing pages) and run the model at your measured data volume and at 100 times it.
   ```bash
   aws pricing get-products --service-code AmazonVPC --region us-east-1 \
     --filters Type=TERM_MATCH,Field=regionCode,Value=ap-southeast-2 --max-results 100 > /tmp/vpc-prices.json
   uv run python scripts/cost_model.py --rates /tmp/vpc-prices.json --gb 50 --gb 5000
   ```
4. [ ] **(Optional) build a NAT gateway for the comparison** (**VPC → NAT gateways → Create**, or `aws ec2 create-nat-gateway --subnet-id $PUB_A --allocation-id <EIP_ALLOC>`), read its bill line, and delete it within the hour (`aws ec2 delete-nat-gateway`, then `aws ec2 release-address`).
5. [ ] **Write the numbers in the README.**

**Cost trap / teardown:** a NAT gateway and its Elastic IP keep billing until deleted.

---

### Milestone 10: Break it on purpose

**Skills:** 1.2.1, 1.2.2, 1.2.3. **Cost:** each Reachability Analyzer analysis is charged individually, so run the four paths once each.

#### Why this matters
A control you have not seen fail is a claim. The SQL injection fix in code, the WAF in front of it, the SG chain, the missing route, and the rotation story are all things the customer's questionnaire asks you to prove, and each one has a way of silently not working.

#### How it works
```
SQL injection : WAF blocks first (403, terminatingRuleId aws-sql-database). Remove the WAF: app still safe (bound parameters). Defense in depth.
Rate limit    : load script --count 400 -> 403s once the IP passes 100 requests in the window
No path       : Reachability Analyzer proves "IGW -> task:8000" and "public ENI -> RDS:5432" are NOT found; "task -> RDS:5432" IS found
Rotation      : --rotate-master-user-password during load. Runtime read + refresh on failure -> only 200s.
                task-definition injection -> new connections fail until redeploy
Missing endpoint : delete ecr.dkr + force new deployment -> ResourceInitializationError / CannotPullContainerError, running tasks keep serving
```

#### What changes
| File | What changes |
|---|---|
| `src/tickets_api/db.py` | Reads `DB_SECRET_TTL_SECONDS` and `DB_POOL_RECYCLE_SECONDS` (milestone 2 addition), and a `DB_PASSWORD` path used only by the injection experiment |
| `infra/taskdef-inject.json` | New: variant with `"secrets":[{"name":"DB_PASSWORD","valueFrom":"<secret-arn>:password::"}]`. The execution role needs `secretsmanager:GetSecretValue` on that secret for this experiment only |
| `scripts/attack_tests.sh` | New: the commands below with expected results |
| `README.md` | Evidence for each test |

#### Implementation checklist
1. [ ] **SQL injection blocked.**
   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" -H "Authorization: Bearer $ACCESS_TOKEN" "http://$ALB_DNS/tickets/search?q=1%27%20OR%20%271%27%3D%271"   # 403
   aws logs filter-log-events --log-group-name aws-waf-logs-$P --filter-pattern '"aws-sql-database"' --limit 3
   ```
   Expected: `403`, and the WAF log entry has `"action":"BLOCK"` and `terminatingRuleId":"aws-sql-database"`.
   - **Console path:** **WAF & Shield → Web ACLs → saa-d1-p2-acl → Sampled requests** (or CLI `aws wafv2 get-sampled-requests --web-acl-arn $ACL_ARN --rule-metric-name aws-sql-database --scope REGIONAL --time-window StartTime=<EPOCH>,EndTime=<EPOCH> --max-items 100`).
   Then disassociate the web ACL for one minute and send the same request: the app returns `200` with no leaked rows, because the query is parameterized. Re-associate.
2. [ ] **Rate limiting.** `uv run python scripts/load.py http://$ALB_DNS/tickets --token "$ACCESS_TOKEN" --count 400` and read the 403 count in the status histogram. The metric `rate-limit-per-ip` in CloudWatch shows the blocked count and the block lifts by itself.
3. [ ] **No path from the internet to a task.**
   ```bash
   ENI=$(aws ecs describe-tasks --cluster saa-d1-p2 --tasks $TASK_ID --query "tasks[0].attachments[0].details[?name=='networkInterfaceId'].value" --output text)
   NIP=$(aws ec2 create-network-insights-path --source $IGW_ID --destination $ENI --protocol tcp --destination-port 8000 --query NetworkInsightsPath.NetworkInsightsPathId --output text)
   NIA=$(aws ec2 start-network-insights-analysis --network-insights-path-id $NIP --query NetworkInsightsAnalysis.NetworkInsightsAnalysisId --output text)
   sleep 30; aws ec2 describe-network-insights-analyses --network-insights-analysis-ids $NIA --query 'NetworkInsightsAnalyses[0].[NetworkPathFound,Explanations[0].ExplanationCode]'
   ```
   Expected: `false` and an explanation about the missing public IP or route.
   - **Console path:** **VPC → Reachability Analyzer → Create and analyze path**: Source type **Internet Gateway**, destination **Network interface**, protocol TCP, port 8000.
4. [ ] **No path from the public tier to the database, plus the positive control.** Create a throwaway ENI in a public subnet with `sg-alb` attached (`aws ec2 create-network-interface --subnet-id $PUB_A --groups $SG_ALB`), analyze `ENI -> RDS ENI:5432` (expect `false`, naming the security group or NACL), then a task ENI to the RDS ENI on 5432 (expect `true`). The RDS ENI id: `aws ec2 describe-network-interfaces --filters Name=description,Values="RDSNetworkInterface" Name=vpc-id,Values=$VPC_ID --query 'NetworkInterfaces[0].NetworkInterfaceId' --output text`. Delete the test ENI and paths afterwards (`aws ec2 delete-network-interface`, `delete-network-insights-path`).
   - **Console path:** **EC2 → Network & Security → Network interfaces → Create network interface**: subnet `saa-d1-p2-public-a`, security group `saa-d1-p2-alb`, description `reach-test`. Then **VPC → Reachability Analyzer → Create and analyze path** with that interface as source, the RDS network interface as destination, TCP 5432. Clean up with **Actions → Delete** on the interface and the path.
5. [ ] **Rotation under load.** Set the task definition env `DB_SECRET_TTL_SECONDS=30` and `DB_POOL_RECYCLE_SECONDS=60` (so new logins actually happen during the test), redeploy, then:
   ```bash
   aws wafv2 disassociate-web-acl --resource-arn $ALB_ARN      # 10 requests per second would trip the rate rule (100 per minute)
   uv run python scripts/load.py http://$ALB_DNS/tickets --token "$ACCESS_TOKEN" --count 1200 --delay 0.1 & LOAD_PID=$!
   aws rds modify-db-instance --db-instance-identifier saa-d1-p2-db --rotate-master-user-password --apply-immediately
   wait $LOAD_PID
   aws secretsmanager describe-secret --secret-id $DB_SECRET_ARN --query LastRotatedDate
   aws wafv2 associate-web-acl --web-acl-arn $ACL_ARN --resource-arn $ALB_ARN
   ```
   - **Console path:** **WAF & Shield → Web ACLs → saa-d1-p2-acl → Associated AWS resources → Disassociate** (re-add with **Add**). Rotation: **RDS → Databases → saa-d1-p2-db → Modify → Settings → Credentials management → Rotate secret immediately → Continue → Apply immediately → Modify DB instance** (or **Secrets Manager → Secrets →** the `rds!db-...` secret **→ Rotation → Rotate secret immediately**). Confirm the label in the current console.
   Expected: the histogram shows only `200` (about two minutes) and `LastRotatedDate` has moved. The web ACL is detached only for this test so the rate rule does not block your own load.
   Then register `taskdef-inject.json`, rotate again, and watch new connections fail (`/tickets` returns 500) until `aws ecs update-service --cluster saa-d1-p2 --service tickets-api --force-new-deployment` restarts the tasks.
6. [ ] **A missing endpoint.** Delete the `ecr.dkr` endpoint (**VPC → Endpoints → select → Actions → Delete VPC endpoints**, or `aws ec2 delete-vpc-endpoints --vpc-endpoint-ids <ID>`), force a new deployment, and read `aws ecs describe-tasks --cluster saa-d1-p2 --tasks <NEW_TASK> --query 'tasks[0].stoppedReason'`. Expected: `ResourceInitializationError` or `CannotPullContainerError`, running tasks keep serving, and the circuit breaker rolls back. Recreate the endpoint (milestone 4 step 3).
7. [ ] **Flow logs and GuardDuty evidence.** Connect to the ALB on a port it does not listen on (`nc -zv -w3 $ALB_DNS 8081`), then `aws logs filter-log-events --log-group-name /vpc/$P/flow --filter-pattern REJECT --limit 5`.

**Cost trap / teardown:** delete test ENIs, paths, and analyses. Restore the rate limit and the original task definition.

---

## 6. Definition of done (from the workshop, each checkable)

- [ ] `aws ec2 describe-route-tables --filters Name=vpc-id,Values=$VPC_ID` shows a `0.0.0.0/0` route to `igw-` only in the public table, the S3 prefix list route only in the app table, and only local in the data table. `aws ec2 describe-nat-gateways --filter Name=vpc-id,Values=$VPC_ID --query 'NatGateways[?State!=`deleted`]'` returns `[]`.
- [ ] `aws ec2 describe-vpc-endpoints --filters Name=vpc-id,Values=$VPC_ID` lists the S3 gateway endpoint and five interface endpoints with `PrivateDnsEnabled` true. The `PolicyDocument` of the S3 and Secrets Manager endpoints names only the ECR layer bucket and your one secret.
- [ ] `aws ec2 describe-security-groups --filters Name=vpc-id,Values=$VPC_ID` for the four groups shows no rule with port 22 or 5432 open to a CIDR, and the only `0.0.0.0/0` inbound rule is on `sg-alb`.
- [ ] `aws rds describe-db-instances --db-instance-identifier saa-d1-p2-db --query "DBInstances[0].[StorageEncrypted,PubliclyAccessible,MasterUserSecret.SecretStatus]"` returns `true`, `false`, `"active"`.
- [ ] `aws ecs describe-tasks` shows no public IP on any task, both targets are `healthy` in `aws elbv2 describe-target-health`, and `aws ecs execute-command` opens a shell.
- [ ] `curl -s -o /dev/null -w "%{http_code}" http://$ALB_DNS/tickets` returns `401`, and with a valid access token returns `200`.
- [ ] The SQL injection request returns `403` and its WAF log entry names `aws-sql-database` as the terminating rule. The load script with `--count 400` receives 403s from `rate-limit-per-ip`.
- [ ] Reachability Analyzer reports `NetworkPathFound: false` from the internet gateway to a task on 8000 and from a public-subnet ENI to the database on 5432, and `true` from a task to the database on 5432.
- [ ] A master password rotation during a two-minute load run produces no non-2xx responses, and the same test with task-definition injection shows the failure until a redeploy.
- [ ] `aws guardduty list-detectors` returns a detector ID, the flow log group contains `REJECT` records, and the WAF log group has entries.
- [ ] `uv run pytest` passes (if D8 is yes), `cdk deploy --all` builds the whole stack from nothing, and the README records WAF latency p50 and p95 with and without the web ACL, the three monthly cost estimates, and your break-even data volume.
- [ ] After teardown, `aws resourcegroupstaggingapi get-resources --tag-filters Key=Workshop,Values=p2 --region ap-southeast-2` returns nothing that still bills.

---

## 7. Cost and teardown

### Expected spend (estimate, to be checked in milestone 9)
While the full stack runs in Sydney, the interface endpoints are roughly half of the hourly total. ALB, RDS, Fargate, public IPv4, and WAF make up the rest. A few focused sessions of two to three hours each, with the stack destroyed in between, should keep the project to a small number of US dollars plus WAF charges prorated for the days the web ACL exists. Leaving it all running for a month costs far more, mostly in endpoint hours. Set the AWS Budget before milestone 4 and act on its first alert.

### Cost traps
| Trap | Detail |
|---|---|
| Interface endpoints | Ten endpoint-hours every hour (5 endpoints x 2 AZs). Lever: one AZ (D6), or delete between sessions |
| ALB | Hourly, plus load balancer capacity units, plus a public IPv4 address per AZ (charged per address-hour) |
| RDS | Instance plus storage. Stopped instances restart automatically after seven days. Multi-AZ doubles the cost, deliberately off |
| Fargate | Two small tasks. Lever: run one task |
| WAF | Per web ACL and rule until 31 Jan 2027. From 1 Feb 2027, per protected resource-hour plus per million requests |
| Logs | Flow logs and WAF logs bill per GB ingested and stored. Keep retention at 3 days |
| GuardDuty | 30-day trial then billed per volume. Runtime Monitoring for ECS stays off |
| Reachability Analyzer | Each analysis is charged. Run four paths once |
| NAT gateway | The trap this project measures. If you add one for milestone 9, delete it the same hour |
| Secrets Manager, Cognito | Per secret per month and per API call (the 5-minute cache keeps it small), per monthly active user above the free allowance |
| Shield Advanced | Deliberately off: monthly subscription with a one-year commitment |

### Teardown order (console and CLI), if not using `cdk destroy --all`
1. **WAF.** Console **WAF & Shield → Web ACLs → saa-d1-p2-acl → Associated AWS resources → Disassociate**, then **Delete**. CLI `aws wafv2 disassociate-web-acl --resource-arn $ALB_ARN`; `aws wafv2 delete-web-acl --name $P-acl --scope REGIONAL --id <ID> --lock-token <TOKEN>`.
2. **ECS.** `aws ecs update-service --cluster saa-d1-p2 --service tickets-api --desired-count 0`; `aws ecs delete-service --cluster saa-d1-p2 --service tickets-api --force`; `aws ecs delete-cluster --cluster saa-d1-p2`.
3. **ALB and target group.** `aws elbv2 delete-load-balancer --load-balancer-arn $ALB_ARN`; wait; `aws elbv2 delete-target-group --target-group-arn $TG_ARN`.
4. **RDS.** `aws rds delete-db-instance --db-instance-identifier saa-d1-p2-db --skip-final-snapshot --delete-automated-backups`.
5. **Endpoints.** `aws ec2 delete-vpc-endpoints --vpc-endpoint-ids $(aws ec2 describe-vpc-endpoints --filters Name=vpc-id,Values=$VPC_ID --query 'VpcEndpoints[].VpcEndpointId' --output text)`.
6. **Flow log and log groups.** `aws ec2 delete-flow-logs --flow-log-ids <ID>`; `aws logs delete-log-group` for `/vpc/$P/flow`, `/ecs/$P/tickets-api`, `aws-waf-logs-$P`.
7. **ECR.** `aws ecr delete-repository --repository-name saa-d1-p2/tickets-api --force`.
8. **Cognito.** `aws cognito-idp delete-user-pool-domain` (if any), `aws cognito-idp delete-user-pool --user-pool-id $POOL_ID`.
9. **GuardDuty** (only if you enabled it for this project). `aws guardduty update-detector --detector-id $DETECTOR_ID --no-enable` (the Project 1 SCP denies `DeleteDetector`).
10. **VPC.** Delete subnets, route tables (non-main), the custom NACL, security groups, detach and delete the internet gateway, then `aws ec2 delete-vpc --vpc-id $VPC_ID`.
11. **IAM roles** `saa-d1-p2-task-exec`, `saa-d1-p2-task`, `saa-d1-p2-flowlogs` (detach policies, then `aws iam delete-role`).
12. **Verify.** `aws resourcegroupstaggingapi get-resources --tag-filters Key=Workshop,Values=p2 --region ap-southeast-2`.

### After every session
- [ ] `npx cdk destroy --all` (or the manual teardown above).
- [ ] `aws ec2 describe-nat-gateways`, `describe-vpc-endpoints`, `aws elbv2 describe-load-balancers`, `aws rds describe-db-instances` show nothing left running.
- [ ] No Elastic IP left allocated (`aws ec2 describe-addresses`).
- [ ] Budget alert email checked.
- [ ] Nothing was staged or committed. Review `git status` yourself.

---

## 8. Exam tie-in

### When to choose X over its nearest alternative

| Service | Choose it over | When |
|---|---|---|
| Security group | Network ACL | Instance or ENI level, stateful, allow rules only, can reference other groups. NACL when you need stateless subnet rules or an explicit deny |
| S3 gateway endpoint | NAT gateway, S3 interface endpoint | Private access to S3 from the same Region at no cost. Interface endpoint when you need on-premises or cross-Region access over PrivateLink |
| Interface endpoint | NAT gateway | Private access to a named AWS service with no internet path. NAT when workloads need general internet egress or traffic is high and endpoint count large |
| Gateway endpoint | Interface endpoint | Only S3 and DynamoDB, route-table based, free |
| AWS WAF | Shield Standard / Advanced, Network Firewall | WAF for layer 7 (SQL injection, XSS, rate limit). Shield Standard is automatic L3/L4. Advanced for DDoS response team and cost protection. Network Firewall for VPC-level traffic filtering |
| ALB | NLB | HTTP/HTTPS routing, WAF attachment, Cognito auth. NLB for static IPs, TCP/UDP, extreme performance |
| Fargate | EC2 Auto Scaling group, ECS on EC2 | No hosts to manage. EC2 for host agents, GPUs, steady high load with Savings Plans |
| Secrets Manager | SSM Parameter Store | Automatic rotation (RDS-managed here) and cross-Region replication. Parameter Store for plain config and cheap secrets without rotation |
| RDS-managed secret | Rotation Lambda | The database is RDS, you want no Lambda in the data subnets |
| ECS Exec / Session Manager | Bastion host with SSH | No inbound port, IAM-authorized, audited in CloudTrail |
| Cognito user pool | IAM Identity Center | Your customers (app sign-in) rather than your workforce |
| ALB `authenticate-cognito` | App-side JWT | Add sign-in without changing the app (needs HTTPS). JWT in the app for API clients and no-domain labs |
| GuardDuty | Inspector, Macie | Threat detection from logs and network signals. Inspector is vulnerabilities, Macie is sensitive data in S3 |
| KMS `aws/rds` | Customer managed key | Default encryption at creation. CMK when you must share snapshots across accounts or control the key policy |

### Exam-style scenarios this project makes concrete
1. "Instances in private subnets must download updates from S3 without traversing the internet." Answer: S3 gateway endpoint. Milestone 4.
2. "The company wants to protect its ALB from SQL injection attacks." Answer: AWS WAF with managed rule groups on the ALB. Milestones 7 and 10.
3. "Administrators must connect without opening inbound ports." Answer: Session Manager (ECS Exec here). Milestone 5.
4. "Database credentials must be rotated automatically with no application downtime." Answer: Secrets Manager (RDS-managed rotation) with the app reading at runtime. Milestone 10.
5. "The most cost-effective way to give private resources access to AWS services." Answer: depends on the numbers: gateway endpoint for S3 and DynamoDB, interface endpoints versus NAT depends on endpoint count, AZs, and traffic. Milestone 9 puts a figure on it.

---

## 9. Risks and unverified items

| Item | Note |
|---|---|
| Console wording | Written from documentation and memory. Cognito and WAF consoles rename things often (WAF web ACLs are shown as protection packs in the new console). Match by intent |
| Cognito MFA setup order | The workshop says "after answering the first MFA_SETUP challenge". This plan follows the session-based flow (`associate-software-token` and `verify-software-token` with the `Session`, then `respond-to-auth-challenge` with `MFA_SETUP`). Confirm against the Cognito documentation when you run it |
| Cognito endpoint serving the JWKS | The guide says the docs do not say it does. This design does not depend on it |
| RDS-managed secret in CDK L2 | Not verified. The plan uses the L1 `CfnDBInstance` property `ManageMasterUserPassword` |
| WAF pricing change on 1 Feb 2027 | Verified on the AWS WAF pricing page on 30 Nov 2026 ($0.01 per resource-hour, $0.60 per million requests). During the lab the old per web ACL and per rule model applies until 31 Jan 2027. Re-check |
| Sydney price figures | The US$0.013, US$0.01, US$0.059 rates come from the guide (checked Nov 2026). The worked example is computed here. Re-check on the day |
| Rate-based rule granularity | WAF re-evaluates rates about every 10 seconds, so 403s start a little after request 100 |
| Load test versus rate rule | The workshop's milestone 10 rotation test (`--delay 0.1`) would trip the 100 per minute rate rule. This plan disassociates the ACL for that test. Guide gap |
| `db.py` env overrides | Workshop code has fixed TTL 300 and `pool_recycle` 900, but milestone 10 tells you to set them to 30 and 60. This plan adds env variables for them |
| Project 1 guardrail interaction | The SCP denies `guardduty:DeleteDetector`, so GuardDuty is suspended with `update-detector --no-enable`, not deleted |
| Developer permission set | PowerUserAccess cannot create IAM roles. Use Admin for milestones 4 and 8, as the workshop states |
| Reachability Analyzer with an internet gateway source | Expected from the workshop. Confirm the console accepts an IGW as the source when you run it |
| Session Manager plugin download URL | Use the AWS documentation page rather than a remembered link |
| ECS Exec session logging | Optional cluster configuration, not enabled in this plan. CloudTrail records `ExecuteCommand` regardless |
| Quotas | New accounts can have low Fargate vCPU or Elastic IP quotas. This project needs two small tasks and no Elastic IPs |
