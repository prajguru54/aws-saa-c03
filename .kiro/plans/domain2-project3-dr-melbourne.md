# Domain 2, Project 3: A Sydney to Melbourne disaster recovery plan with measured RPO and RTO

**Status:** Draft, awaiting user approval. No code, folders, or AWS resources exist yet. Nothing has been enabled in Melbourne.

## The goal in plain English

**What you are building:** Imagine a freight forwarder whose invoicing service is called all day by customers and customs brokers. The invoices and their PDFs must stay in Australia. You will run the same service in Sydney and keep a ready standby copy in Melbourne, with the data copied across continuously and a locked backup that nobody can quietly delete.

**Why it is worth building:** A regulator and the biggest customer both want proof of a tested plan for losing Sydney, with service back within 15 minutes and at most one minute of invoice data lost. Without it, a regional outage or a ransomware attack that wipes the data stops invoicing, and a recovery plan nobody has tried is only a guess. The finance team also caps the standby at 25% of the main site's running cost.

**What you will have at the end:**
- A simulated Sydney failure, with the service answering from Melbourne and a stopwatch reading to prove it.
- Deleted data brought back from the locked backup.
- A runbook with measured recovery time, measured data loss and the standby's cost.

**What you will learn for the exam:** Questions like "RPO of one minute and RTO of 15 minutes at the lowest cost", and "ransomware deleted the data in the primary Region".

| Item | Value |
|---|---|
| Source of truth | `docs/domain/saa-c03-domain2-study-guide.html`, section `project-3` |
| Exam domain | Domain 2: Design Resilient Architectures |
| Exam task | Task 2.2: Design highly available and/or fault-tolerant architectures (with 2.1 skills as secondary) |
| Exam skills | 2.2.6 warm standby chosen from RTO, RPO, budget with alternatives costed and rejected. 2.2.2 global tables, S3 CRR, replicated secrets, Route 53 failover. 2.2.5 PITR, AWS Backup cross-Region copy and locked vault, tested restore. 2.2.4 dependency inventory. 2.2.3 replication lag and failover time as measured indicators. 2.2.1 same IaC in both Regions. 2.1.5 serverless standby. 2.1.3 and 2.1.6 API, compute, storage, database choices. |
| Project folder | `dr-melbourne/` (new, independent: own `pyproject.toml`, `uv.lock`, `.python-version`, `.venv`, `src/`, `infra/`, `tools/`, `runbook/`, `README.md`) |
| Regions | **Primary `ap-southeast-2` (Sydney). Standby `ap-southeast-4` (Melbourne), an opt-in Region that must be enabled first (Lab 2.0).** One more Region is touched: **`us-east-1`**, only for the CloudWatch alarm on the Route 53 health check status (Route 53 health check metrics live there), and for an ACM certificate only if you pick the CloudFront variant with a custom domain. Every command in this plan states its Region. |
| Tag and name prefix | Every resource: tag `Project=saa-d2-p3`, name prefix `saa-d2-p3-` |
| Read first (guide Chapter 2) | `t22-concepts` (RTO, RPO), `t22-spof`, `t22-data-ha` (global tables, CRR, backups), `t22-proxy-throttling` (quotas), `t22-dns-failover`, `t22-dr`, `t22-visibility`. Labs 2.0 (enable Melbourne), 2.2 (Route 53 failover), 2.3 (CRR and quota comparison). Domain 1: KMS and backups sections (vault lock). |
| Earlier projects whose modules get COPIED (never imported) | Optional: Project 1's ingest module (`order-pipeline/src/ingest/`) as a starting point for the invoice handler. Copy the file into `dr-melbourne/src/`. Domain 1 tag-finder script. |
| Optional gap lab | Lab M.2 (drift detection) on the Sydney CloudFormation stack in Milestone 10, before teardown. |

Session setup (WSL2, run from `dr-melbourne/`):

```bash
source .venv/bin/activate
export SYD=ap-southeast-2 MEL=ap-southeast-4
export AWS_REGION=$SYD AWS_DEFAULT_REGION=$SYD        # every command below says --region explicitly when it is not Sydney
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)   # never write this value into a file
export P=saa-d2-p3
export DOMAIN=dr.example.com                           # REPLACE with a (sub)domain you control, see decision D3
export B_SYD=$P-pdf-syd-$ACCOUNT_ID B_MEL=$P-pdf-mel-$ACCOUNT_ID
touch infra/state.env && source infra/state.env       # IDs created below are appended here (git-ignored)
```

---

## 1. Goal and scope

### Technical inventory (reference, skip on first read)
The list below is the reference inventory. The milestones explain each piece.

An invoicing API for a freight forwarder, deployed from the same code to Sydney and Melbourne, with a measured recovery capability.

| Requirement | Design answer |
|---|---|
| RTO 15 minutes, RPO 1 minute (records), 15 minutes (PDFs) | Warm standby: serverless stack fully deployed in Melbourne, DynamoDB global table, S3 CRR |
| Standby cost at most 25% of primary | Serverless compute is free while idle, so the standby is data plus a few fixed items. Measured and reported. |
| Both Regions in Australia | Sydney primary, Melbourne standby |
| Automatic API failover, person confirms failback | Route 53 failover records with a health check on `/health/deep`. Failback is gated by a human runbook step, see Risks R8 |
| Same IaC in both Regions, nothing created by hand during a disaster | One stack parameterized by Region, one deploy command per Region |
| Delete or corruption in Sydney cannot destroy the only copy | PITR plus AWS Backup copy into a locked Melbourne vault |
| Every dependency inventoried with a Melbourne plan | `runbook/objectives.md` inventory table (draft in Milestone 1) |
| Targets proven by measurement | Three game days, results in `runbook/` |

### Out of scope
Aurora Global Database (relational variant, stretch), ARC routing controls or Region switch (stretch), Global Accelerator (cannot front an API Gateway endpoint directly), a KMS multi-Region key (stretch), organization trail and SCP (Domain 1 stretch), active-active traffic, AWS App Runner (closed to new customers), Step Functions runbook automation (stretch).

### Assumptions
- You own a domain, or can delegate a subdomain, so Route 53 failover records and ACM certificates work. If not, use the CloudFront origin group variant (decision D3) and note which drills change.
- Melbourne is not yet enabled. Lab 2.0 enables it first. If an SCP denies unlisted Regions, add `ap-southeast-4` to its allow list.
- Only services available in Melbourne are used: Lambda, API Gateway, DynamoDB, S3, Secrets Manager, AWS Backup, KMS (the guide lists these). Polly, Comprehend, Transcribe, Translate, and Lex are not in Melbourne at the time of the guide.
- Invoice data in the tests is synthetic. Do not run the corruption drill against data you care about.

---

## 2. Open decisions for the user

| # | Decision | Options (one-line trade-off) | Default |
|---|---|---|---|
| D1 | Compute for the API | **Lambda behind an API Gateway HTTP API** (no idle cost, so warm standby is nearly free). **ECS on Fargate behind an ALB** (needs running tasks and an hourly ALB in Melbourne, so the standby is no longer nearly free). **ECS on EC2 or an EC2 ASG** (real pilot light possible with ASG at zero, lower cost, longer RTO, needs capacity reservations to guarantee launch). **EKS** (only if the primary already runs Kubernetes, control plane fee). **App Runner**: not an option (closed to new customers). **Step Functions**: not needed, stretch for scripting the runbook. A FastAPI app can run on Lambda through the Lambda Web Adapter if you prefer your usual framework. | **Lambda + HTTP API** |
| D2 | IaC (in `infra/`) | **CDK Python** (one stack class instantiated twice with different `env` Regions, `cdk bootstrap` once per Region). **SAM** (concise for Lambda and API, deploy with `--region` twice). **CloudFormation StackSets** (one operation to several Regions, fits "same code in both Regions"). **Terraform** (provider alias per Region). **Console and CLI scripts** (least repeatable, poor fit for a DR plan). | **CDK Python**. The checklists show the Console and CLI path for each resource so you learn the API. |
| D3 | Traffic switching | **Route 53 failover records on a delegated subdomain** (standard answer, needs a domain). **CloudFront origin group** (no domain needed, fails over per request for GET, HEAD, OPTIONS only, so `POST /invoices` does not fail over and the writer script must call the Regional APIs directly). **Global Accelerator**: not usable here (cannot front API Gateway directly). | **Route 53 on a delegated subdomain**. Tell me the subdomain, or choose the CloudFront variant. |
| D4 | S3 Replication Time Control (RTC) | **Off** (no per-GB fee, no SLA, typical replication is much faster than 15 minutes, measured in Milestone 4). **On** (99.99% of objects within 15 minutes with an SLA, per-GB fee, Melbourne support to be confirmed). | **Off**, with RTC costed in the report |
| D5 | AWS Backup Vault Lock mode | **Governance mode** (removable by a privileged user, the workshop's recommendation while learning). **Compliance mode** (cannot be removed after the cooling-off period, minimum 3 days, Domain 1 warns against it in labs). | **Governance** |
| D6 | Traffic profile for the cost ratio | The 25% cap needs a primary baseline. Proposed: 20 requests per second average, 300 requests per second peak (peak taken from Game day 3), 10,000 invoices of about 50 KB in S3. | **This profile** (confirm) |
| D7 | Failback gating | **Runbook gate**: a person confirms replication has caught up before restoring Sydney, and Route 53 then flips back automatically. **ARC routing control**: a real human-controlled switch (stretch, billed per cluster-hour). | **Runbook gate** |
| D8 | Secrets and keys | **AWS-managed keys** (no multi-Region key needed). **KMS multi-Region key** for the table and buckets (stretch, billed per key per Region). | **AWS-managed keys** |
| D9 | Unit tests | Do you want pytest tests for the Lambda handler (idempotency, health endpoints, header)? I will not add tests unless you say yes. | **Ask: not assumed** |

---

## 3. Architecture

```mermaid
flowchart TB
  C["Clients"] --> R53["Route 53: failover record invoices.DOMAIN (TTL 30 s)"]
  R53 -- "primary, health checked" --> AGS["API Gateway (Sydney)"]
  R53 -. "secondary" .-> AGM["API Gateway (Melbourne)"]
  subgraph SYD["Sydney, ap-southeast-2 (primary)"]
    AGS --> LS["Lambda: invoices API"]
    LS --> DS["DynamoDB: invoices (global table replica)"]
    LS --> S3S["S3: invoice PDFs"]
    LS --> SMS["Secrets Manager: signing key"]
  end
  subgraph MEL["Melbourne, ap-southeast-4 (standby)"]
    AGM --> LM["Lambda: invoices API (same code)"]
    LM --> DM["DynamoDB: invoices (global table replica)"]
    LM --> S3M["S3: invoice PDFs (replica)"]
    LM --> SMM["Secrets Manager: replica secret"]
    BV["AWS Backup vault (locked)"]
  end
  DS <-->|"asynchronous replication, typically about a second"| DM
  S3S -- "S3 Cross-Region Replication" --> S3M
  SMS -- "secret replication" --> SMM
  DS -- "AWS Backup copy" --> BV
  HC["Route 53 health checks (global checkers)"] -.-> AGS
  AL["CloudWatch alarm on health check (us-east-1)"] -.-> HC
```

```mermaid
sequenceDiagram
  participant P as "Probe client (1 request per second)"
  participant W as "Writer script (10 writes per second)"
  participant S as "Sydney"
  participant M as "Melbourne"
  participant R as "Route 53"
  W->>S: "write seq 1..N (replicated to Melbourne)"
  Note over S: "T0: failure injected (reserved concurrency 0)"
  P->>S: "error responses"
  R->>R: "Health check fails, answer changes to Melbourne"
  P->>M: "first success at T1 (RTO = T1 minus T0)"
  M-->>P: "X-Served-By ap-southeast-4"
  W->>M: "reads highest seq present (RPO = writes lost)"
```

### Data path in plain English
1. In steady state, clients resolve `invoices.<DOMAIN>` and get the Sydney API Gateway regional domain name (a CNAME with a 30 second TTL). Route 53 health checkers call `/health/deep` on the Sydney API every 10 seconds. That endpoint reads one item from the local DynamoDB replica, so a broken data layer fails the check as well as a broken function.
2. A write lands in the Sydney replica. DynamoDB global tables (multi-Region eventual consistency) copy it to Melbourne, usually within about a second. A PDF goes to the Sydney bucket and S3 replicates it. The signing secret is replicated by Secrets Manager.
3. When Sydney fails, the health check fails after two consecutive failures (about 20 seconds). Route 53 then answers the name with the Melbourne API. A client that re-resolves after the 30 second TTL reaches Melbourne, whose function reads and writes its local replica. There is no promotion step because global tables accept writes in both Regions.
4. Best case detection plus caching is `10 s x 2 + 30 s = 50 s`. The guide expects "about two minutes" in practice (resolver caching, checker agreement). Both are far inside 15 minutes. Game day 1 measures the real number.
5. Corruption is different. A delete in Sydney replicates to Melbourne in about a second, so replication is not a backup. PITR and a locked AWS Backup copy in a separate vault are the recovery path (Game day 2).

### Decisions the exam asks you to defend
| Decision | Chosen | Alternative that wins when |
|---|---|---|
| Warm standby on serverless | Compute has no idle cost, so a deployed standby recovers faster at no extra cost | Pilot light on servers or containers, where running capacity costs money |
| DynamoDB global tables | Multi-active, no promotion, no re-seeding on failback. Eventual consistency, last writer wins | Aurora Global Database for relational data (RPO seconds, RTO minutes with promotion, secondary Region must run at least one instance). Cross-Region RDS read replica for a cheap pilot light with manual promotion |
| Multi-Region strong consistency | Not available in Sydney or Melbourne at the time of the guide | Would give zero RPO where available |
| Route 53 failover | Cheap, works for any endpoint type, DNS caching delay | Global Accelerator for ALB or NLB endpoints with fixed IPs and no DNS delay. CloudFront origin group for per-request failover of reads |
| Locked backup vault | Replication copies mistakes, a locked copy cannot be deleted | Replication alone only if the data cannot be corrupted |

---

## 4. Milestones

### Milestone 1: Write the objectives, pick the strategy on paper, and inventory every dependency

#### Why this matters
A company bought a "DR region" in 2021, never ran a drill, and in 2024 found the standby had a default Lambda concurrency limit, an expired certificate, an AMI that was never copied, and a DNS TTL of one day. The team that wrote the plan had left. Writing the numbers and every dependency down before building anything is what makes the later drills mean something.

#### How it works
No AWS resource is created. You produce one document, `runbook/objectives.md`, with:

1. The numbers: RTO 15 minutes, RPO 1 minute for invoice records, RPO 15 minutes for PDFs, standby cost cap 25% of the primary.
2. A strategy comparison for this workload (costs as formulas first, numbers from your bill later):

| Strategy | What runs in Melbourne | RTO band (guide) | RPO band (guide) | Meets 15 min / 1 min? | Cost lines for this workload |
|---|---|---|---|---|---|
| Backup and restore | Nothing (backups only) | Hours | Hours (backup interval) | No | Backup storage and copy |
| Pilot light | Data replicated, compute defined but off | Tens of minutes | Seconds to minutes | RTO at risk, and on Lambda there is nothing to turn off | Replicated data only, plus a deploy step at failover time |
| **Warm standby** | Everything deployed and ready (idle Lambda costs nothing) | Minutes | Seconds to minutes | **Yes** | Replicated data, replicated writes, health check, hosted zone, secret replica |
| Multi-site active-active | Full capacity serving live traffic | Near zero | Near zero | Yes, but more than needed | Same data costs plus full-capacity quotas and conflict handling |

3. One paragraph on why warm standby wins: it meets both numbers, the compute costs nothing idle so there is nothing to save by turning it off, and a deployed standby recovers faster than one deployed during the disaster.
4. The dependency inventory (draft below, each row must end with a plan and no "to be decided"):

| Dependency | Where it lives | Melbourne plan | Proven in |
|---|---|---|---|
| Invoice records | DynamoDB `saa-d2-p3-invoices` | Global table replica in `ap-southeast-4` | M4, GD1 |
| Invoice PDFs | S3 `saa-d2-p3-pdf-syd-<ACCOUNT_ID>` | CRR to the Melbourne bucket (versioning on both) | M4 |
| Signing key | Secrets Manager `saa-d2-p3/signing-key` | Replica secret in Melbourne (AWS-managed key per Region) | M4 |
| Encryption keys | AWS-managed or AWS-owned keys | No customer managed key, so no multi-Region key. Revisit if one is added | M1 |
| TLS certificate | ACM, per Region | Public certificate for `invoices.<DOMAIN>` requested in `ap-southeast-4` | M6 |
| API custom domain | API Gateway regional custom domain | Same domain name created in Melbourne | M6 |
| Lambda code and config | Zip, environment variables | Same IaC, same artifact, Region parameter | M3 |
| IaC bootstrap | CDK bootstrap stack | `cdk bootstrap` in `ap-southeast-4` once | M3 |
| IAM roles | Global service, per-stack roles | Created by the stack with Region-specific names | M3 |
| Service quotas | Lambda concurrency, API Gateway throttle | Compare, raise in Melbourne | M3, GD3 |
| DNS | Route 53 (global) | Failover records, TTL 30 s, health check on Sydney | M6 |
| Health check alarm | CloudWatch in `us-east-1` | Alarm on `HealthCheckStatus` in `us-east-1` | M6 |
| Backups | PITR and AWS Backup | Locked vault in Melbourne | M5 |
| Alarms and dashboards | CloudWatch, per Region | Same alarms deployed in both Regions | M4 |
| Container images | None (zip Lambda) | Not applicable. With a container Lambda, replicate ECR | M1 |
| Region enablement | Account setting, SCP | `aws account enable-region`, SCP allow list | Lab 2.0 |
| People and decisions | Humans | Named decision owner, on-call, failback approver | M10 |

#### What changes
| File | What changes |
|---|---|
| `runbook/objectives.md` | New: numbers, strategy table, paragraph, inventory |
| `README.md`, `.gitignore`, `pyproject.toml` | `uv init`, `uv add boto3 httpx`, git init |

#### Implementation checklist
1. Create `dr-melbourne/` with `uv init`, then write `runbook/objectives.md` as above. No Console or CLI path applies because no AWS resource is created.
2. Fill the cost formulas with unit prices from the pricing pages for **both Regions** (Melbourne prices can differ) in a table of line items: DynamoDB storage and write request units in each Region, replicated write units, S3 storage and replication requests, inter-Region transfer, Route 53 health check and hosted zone, Secrets Manager secret (two copies), AWS Backup storage including the copy, CloudWatch alarms.
3. **Verify:** `grep -ci "to be decided" runbook/objectives.md` prints `0`.

**Cost trap:** none. **Teardown:** none.

---

### Milestone 2: A one-Region baseline in Sydney

#### Why this matters
You cannot measure a recovery if you do not know what "working" looks like. A baseline with a response header that names the serving Region gives the probe a ground truth, and a deep health check that touches the data layer gives Route 53 something meaningful to watch.

#### How it works
```
POST /invoices {customer, amount, seq, writer}
   -> invoice_id = uuid4 -> PutItem(invoices, ...) -> PutObject(s3 invoices/<id>.pdf, placeholder bytes)
   -> sign id with HMAC (key from Secrets Manager, cached per container)
   -> 201 {invoice_id, signature}  header X-Served-By: $AWS_REGION
GET  /invoices/{id}  -> GetItem                                          200 or 404
GET  /health         -> 200, no dependencies                              (shallow)
GET  /health/deep    -> GetItem of the sentinel item "__health__"         (reads the local table replica)
```
`invoices` has partition key `invoice_id` and a global secondary index `by-writer` (partition `writer`, sort `seq`) so a script can find the highest sequence number written by one writer without a table scan.

#### What changes
| File | What changes |
|---|---|
| `src/invoices/handler.py` | Single Lambda handler, routes from the HTTP API v2 `rawPath`, adds `X-Served-By` |
| `src/invoices/config.py` | Reads `TABLE_NAME`, `BUCKET`, `SECRET_ID` from env vars |
| `infra/` (CDK) | `DrStack(Stack)` taking `region`, `table_name`, `bucket_name` parameters. Table, bucket, secret, role, function, HTTP API |
| `infra/scripts/deploy_region.sh` | CLI equivalent shown below |
| `tools/seed_sentinel.py` | Puts the `__health__` item |

#### Implementation checklist
1. **Create the data layer in Sydney** (table with the GSI, versioned private bucket, signing secret).
   - **Console path:** **Services → DynamoDB → Tables → Create table → Table name** `saa-d2-p3-invoices` → **Partition key** `invoice_id` (String) → **Customize settings → Capacity mode: On-demand** → **Secondary indexes → Create global index → Partition key** `writer` (String), **Sort key** `seq` (Number), **Index name** `by-writer`, **Attribute projections** Only keys → **Tags** `Project=saa-d2-p3` → **Create table**. **Services → S3 → Create bucket → Bucket name** `saa-d2-p3-pdf-syd-<ACCOUNT_ID>` → **Region** Asia Pacific (Sydney) → **Block all public access** on → **Bucket Versioning → Enable** → **Tags** → **Create**. **Services → Secrets Manager → Store a new secret → Other type of secret → Plaintext** a random 64-hex string → **Secret name** `saa-d2-p3/signing-key` → **Tags** → **Store**.
   - **CLI/Boto3 path:**
     ```bash
     aws dynamodb create-table --region $SYD --table-name $P-invoices \
       --attribute-definitions AttributeName=invoice_id,AttributeType=S AttributeName=writer,AttributeType=S AttributeName=seq,AttributeType=N \
       --key-schema AttributeName=invoice_id,KeyType=HASH --billing-mode PAY_PER_REQUEST \
       --global-secondary-indexes 'IndexName=by-writer,KeySchema=[{AttributeName=writer,KeyType=HASH},{AttributeName=seq,KeyType=RANGE}],Projection={ProjectionType=KEYS_ONLY}' \
       --tags Key=Project,Value=$P
     aws dynamodb wait table-exists --region $SYD --table-name $P-invoices
     aws s3api create-bucket --region $SYD --bucket $B_SYD --create-bucket-configuration LocationConstraint=$SYD
     aws s3api put-bucket-versioning --region $SYD --bucket $B_SYD --versioning-configuration Status=Enabled
     aws s3api put-public-access-block --bucket $B_SYD --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
     aws s3api put-bucket-tagging --bucket $B_SYD --tagging "TagSet=[{Key=Project,Value=$P}]"
     aws secretsmanager create-secret --region $SYD --name $P/signing-key --secret-string "$(openssl rand -hex 32)" --tags Key=Project,Value=$P >/dev/null
     python tools/seed_sentinel.py --region $SYD --table $P-invoices
     ```
2. **Deploy the role, the function, and the HTTP API.** Save this as `infra/scripts/deploy_region.sh` and source it. It is reused for Melbourne in Milestone 3.
   - **Console path:** **IAM → Roles → Create role → AWS service → Lambda →** `AWSLambdaBasicExecutionRole` → name `saa-d2-p3-invoices-role-ap-southeast-2` → add an inline policy (DynamoDB `GetItem`, `PutItem`, `Query` on the table and `index/*`, S3 `PutObject` and `GetObject` on the bucket, `secretsmanager:GetSecretValue` on the secret). **Lambda → Create function → Author from scratch →** `saa-d2-p3-invoices`, Python 3.13, role above → upload zip → **Configuration → Environment variables** `TABLE_NAME`, `BUCKET`, `SECRET_ID` → **Timeout** 10 s, **Memory** 256 MB. **API Gateway → Create API → HTTP API → Build → Add integration → Lambda →** the function → **API name** `saa-d2-p3-api` → **Configure routes:** `POST /invoices`, `GET /invoices/{id}`, `GET /health`, `GET /health/deep` → **Stage** `$default` auto-deploy → **Create**.
   - **CLI/Boto3 path:**
     ```bash
     cat > /tmp/trust-lambda.json <<'EOF'
     {"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}
     EOF
     deploy_region() {   # usage: deploy_region <region> <table> <bucket>
       local R=$1 T=$2 B=$3
       aws iam create-role --role-name $P-invoices-role-$R --assume-role-policy-document file:///tmp/trust-lambda.json --tags Key=Project,Value=$P >/dev/null
       aws iam attach-role-policy --role-name $P-invoices-role-$R --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
       aws iam put-role-policy --role-name $P-invoices-role-$R --policy-name data-access --policy-document "{
         \"Version\":\"2012-10-17\",\"Statement\":[
          {\"Effect\":\"Allow\",\"Action\":[\"dynamodb:GetItem\",\"dynamodb:PutItem\",\"dynamodb:Query\"],\"Resource\":[\"arn:aws:dynamodb:$R:$ACCOUNT_ID:table/$P-invoices*\",\"arn:aws:dynamodb:$R:$ACCOUNT_ID:table/$P-invoices*/index/*\"]},
          {\"Effect\":\"Allow\",\"Action\":[\"s3:PutObject\",\"s3:GetObject\"],\"Resource\":\"arn:aws:s3:::$B/*\"},
          {\"Effect\":\"Allow\",\"Action\":\"secretsmanager:GetSecretValue\",\"Resource\":\"arn:aws:secretsmanager:$R:$ACCOUNT_ID:secret:$P/signing-key-*\"}]}"
       (cd src && zip -qr ../build/invoices.zip invoices); sleep 10
       aws lambda create-function --region $R --function-name $P-invoices --runtime python3.13 --handler invoices.handler.handler \
         --zip-file fileb://build/invoices.zip --role arn:aws:iam::$ACCOUNT_ID:role/$P-invoices-role-$R --timeout 10 --memory-size 256 \
         --environment "Variables={TABLE_NAME=$T,BUCKET=$B,SECRET_ID=$P/signing-key}" --tags Project=$P >/dev/null
       aws lambda wait function-active-v2 --region $R --function-name $P-invoices
       local FN=arn:aws:lambda:$R:$ACCOUNT_ID:function:$P-invoices
       local API=$(aws apigatewayv2 create-api --region $R --name $P-api --protocol-type HTTP --tags Project=$P --query ApiId --output text)
       local INT=$(aws apigatewayv2 create-integration --region $R --api-id $API --integration-type AWS_PROXY --integration-uri $FN --payload-format-version 2.0 --query IntegrationId --output text)
       for rk in 'POST /invoices' 'GET /invoices/{id}' 'GET /health' 'GET /health/deep'; do
         aws apigatewayv2 create-route --region $R --api-id $API --route-key "$rk" --target integrations/$INT >/dev/null; done
       aws apigatewayv2 create-stage --region $R --api-id $API --stage-name '$default' --auto-deploy --tags Project=$P >/dev/null
       aws lambda add-permission --region $R --function-name $P-invoices --statement-id apigw --action lambda:InvokeFunction \
         --principal apigateway.amazonaws.com --source-arn "arn:aws:execute-api:$R:$ACCOUNT_ID:$API/*/*/*" >/dev/null
       echo "export API_$(echo $R | tr -d '-')=$API" >> infra/state.env
       echo "$R https://$API.execute-api.$R.amazonaws.com"
     }
     deploy_region $SYD $P-invoices $B_SYD
     source infra/state.env
     ```
3. **Verify the baseline.**
   ```bash
   SYD_URL=https://$API_apsoutheast2.execute-api.$SYD.amazonaws.com
   curl -si $SYD_URL/health | grep -iE 'HTTP/|x-served-by'
   curl -s $SYD_URL/health/deep
   ID=$(curl -s -X POST $SYD_URL/invoices -H 'content-type: application/json' -d '{"customer":"acme","amount":120.5,"seq":1,"writer":"manual"}' | python -c 'import sys,json;print(json.load(sys.stdin)["invoice_id"])')
   curl -s $SYD_URL/invoices/$ID
   aws s3 ls s3://$B_SYD/invoices/ --region $SYD
   ```
   Expected: `HTTP/2 200`, `x-served-by: ap-southeast-2`, deep health `{"ok":true}`, the invoice reads back, and a PDF placeholder key exists.

**Cost trap:** none material. **Teardown:** with the stack (section 6).

---

### Milestone 3: The same stack in Melbourne, plus the quota comparison

#### Why this matters
The most common DR failure is a standby that cannot scale: a new Region starts at default quotas. In Melbourne the API Gateway account throttle defaults to 2,500 requests per second (Sydney's default is 10,000, confirmed in the API Gateway quotas page), and a new account may also have a small Lambda concurrency limit in a Region it has never used. You find this out now, with a script, not during a Region outage.

#### How it works
```
IaC (one stack class, Region parameter)         quota compare script
  deploy to ap-southeast-2  --> Sydney            for each quota: Sydney value vs Melbourne value
  deploy to ap-southeast-4  --> Melbourne            flag "<-- raise in DR" when Melbourne is lower
Melbourne gets its own temporary table "saa-d2-p3-invoices-standalone".
```
Melbourne gets a standalone table with a different name for now. Milestone 4 creates a replica named `saa-d2-p3-invoices` through the global table and cannot do that if a table with that name already exists in Melbourne. Milestone 4 then points the Melbourne function at the replica and deletes the standalone table.

#### What changes
| File | What changes |
|---|---|
| `infra/` (CDK) | `DrStack(app, "DrMel", env=Environment(region="ap-southeast-4"), table_name=...)`, bootstrap Melbourne |
| `tools/quota_compare.py` | Copied from the Chapter 2 quotas section, with the codes below |
| `runbook/quotas.md` | Every quota lower in Melbourne, requested value, request ID |

#### Implementation checklist
1. **Confirm Melbourne is enabled** (Lab 2.0). If not, do it now (needs the root user or an admin with `account:EnableRegion`).
   - **Console path:** **Account menu → Account → AWS Regions →** find Asia Pacific (Melbourne) → **Enable** → wait for **Enabled**.
   - **CLI/Boto3 path:**
     ```bash
     aws account enable-region --region-name $MEL
     until [ "$(aws account get-region-opt-status --region-name $MEL --query RegionOptStatus --output text)" = ENABLED ]; do sleep 15; done; echo "Melbourne enabled"
     ```
2. **Bootstrap CDK in Melbourne** (once per Region, only if you chose CDK).
   ```bash
   cdk bootstrap aws://$ACCOUNT_ID/$MEL
   ```
3. **Create the standalone table, the bucket, and deploy the stack in Melbourne.** The signing secret is replicated in Milestone 4, so POST in Melbourne works after that step. Use `/health` and `/health/deep` for this milestone's checks.
   - **Console path:** Switch the Region selector to **Asia Pacific (Melbourne)** and repeat Milestone 2 step 1 and step 2 with: table name `saa-d2-p3-invoices-standalone` (same key schema and index), bucket `saa-d2-p3-pdf-mel-<ACCOUNT_ID>` (Melbourne, versioning on), role `saa-d2-p3-invoices-role-ap-southeast-4`, same function and API names. Skip the secret. Add the tag `Project=saa-d2-p3` to everything.
   - **CLI/Boto3 path:**
     ```bash
     aws dynamodb create-table --region $MEL --table-name $P-invoices-standalone \
       --attribute-definitions AttributeName=invoice_id,AttributeType=S AttributeName=writer,AttributeType=S AttributeName=seq,AttributeType=N \
       --key-schema AttributeName=invoice_id,KeyType=HASH --billing-mode PAY_PER_REQUEST \
       --global-secondary-indexes 'IndexName=by-writer,KeySchema=[{AttributeName=writer,KeyType=HASH},{AttributeName=seq,KeyType=RANGE}],Projection={ProjectionType=KEYS_ONLY}' \
       --tags Key=Project,Value=$P
     aws dynamodb wait table-exists --region $MEL --table-name $P-invoices-standalone
     aws s3api create-bucket --region $MEL --bucket $B_MEL --create-bucket-configuration LocationConstraint=$MEL
     aws s3api put-bucket-versioning --region $MEL --bucket $B_MEL --versioning-configuration Status=Enabled
     aws s3api put-public-access-block --bucket $B_MEL --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
     aws s3api put-bucket-tagging --bucket $B_MEL --tagging "TagSet=[{Key=Project,Value=$P}]"
     python tools/seed_sentinel.py --region $MEL --table $P-invoices-standalone
     deploy_region $MEL $P-invoices-standalone $B_MEL
     source infra/state.env
     curl -si https://$API_apsoutheast4.execute-api.$MEL.amazonaws.com/health | grep -iE 'HTTP/|x-served-by'
     ```
   Expected: `HTTP/2 200` and `x-served-by: ap-southeast-4`. The IaC deploy for both Regions is two commands (`cdk deploy DrSyd`, `cdk deploy DrMel`), which is the "one command each" definition of done.
4. **Run the quota comparison and request increases.** Use the script from the Chapter 2 quotas section (copy it to `tools/quota_compare.py`). Quota codes in the guide's script, which it tells you to confirm in Service Quotas if a lookup fails: EC2 standard vCPUs `L-1216C47A`, Lambda concurrent executions `L-B99A9384`, VPCs per Region `L-F678F1CE`, Elastic IPs `L-0263D0A3`, ALBs per Region `L-53DA6B97`, API Gateway throttle rate `L-8A5B8E43`. Add DynamoDB and AWS Backup quotas you find relevant by browsing Service Quotas in each Region.
   - **Console path:** **Service Quotas → AWS services → AWS Lambda → Concurrent executions** in each Region, compare **Applied quota value**. **Request increase at account level** in Melbourne.
   - **CLI/Boto3 path:**
     ```bash
     python tools/quota_compare.py
     aws service-quotas request-service-quota-increase --region $MEL --service-code lambda --quota-code L-B99A9384 --desired-value 1000
     aws service-quotas list-requested-service-quota-change-history --region $MEL --query 'RequestedQuotas[].[ServiceCode,QuotaCode,DesiredValue,Status]' --output table
     ```
   Write every lower quota in `runbook/quotas.md`, including the API Gateway throttle (2,500 in Melbourne) and Lambda concurrency. To estimate the Lambda concurrency you need, use Little's law: `concurrency = requests per second x average duration in seconds`.

**Cost trap:** an enabled Region with no resources costs nothing. A table, bucket, and API that sit idle cost almost nothing. **Teardown:** with the stack. Remove the Melbourne CDK bootstrap stack at the end if you want nothing left.

---

### Milestone 4: Replicate the data, measure the lag, alarm on it

#### Why this matters
"About one second" is a brochure number. The RPO of one minute is a contract number. Until you have timed 200 real writes and looked at the 99th percentile, you do not know whether you meet it. And a standby whose replication silently stalls is the worst kind: everything is green until the day you need it.

#### How it works
```
write invoice in Sydney (client stamps t0)
   -> DynamoDB global table replicates to Melbourne
   -> poll Melbourne GetItem every 20 ms until the item appears (t1)  ->  lag = t1 - t0
   x 200 -> report median and p99, plus the ReplicationLatency CloudWatch metric
S3: PutObject in Sydney -> CRR -> Melbourne object ReplicationStatus REPLICA, time recorded
Secrets: replicate-secret-to-regions -> same secret name and value in Melbourne
```
Global tables resolve concurrent writes to the same item by last writer wins. This workload creates new items only, so conflicts do not arise. The metric `ReplicationLatency` is emitted for every source and destination Region pair and is the only CloudWatch metric the current global tables version provides. Alarm at half of the RPO (30 seconds) so you are warned before the objective is at risk.

#### What changes
| File | What changes |
|---|---|
| `infra/` (CDK) | `dynamodb.TableV2(replicas=[ReplicaTableProps(region="ap-southeast-4")])`, `CfnBucket` replication rule, `secretsmanager.Secret(replica_regions=[...])`, alarms in both stacks |
| `tools/replication_lag.py` | 200 timed writes with a Melbourne poller, prints median and p99 |
| `tools/s3_lag.py` | Uploads N PDFs, records seconds until `ReplicationStatus` is `REPLICA` in Melbourne |
| `runbook/replication-baseline.md` | Lag distribution for records and PDFs |

#### Implementation checklist
1. **Replicate the signing secret to Melbourne** (do this first, so POST works in Melbourne).
   - **Console path:** **Secrets Manager (Sydney) → Secrets → saa-d2-p3/signing-key → Replicate secret → Replicate secret to other Regions → Region** Asia Pacific (Melbourne) → **Encryption key** `aws/secretsmanager` → **Replicate**.
   - **CLI/Boto3 path:**
     ```bash
     aws secretsmanager replicate-secret-to-regions --region $SYD --secret-id $P/signing-key --add-replica-regions Region=$MEL
     aws secretsmanager describe-secret --region $SYD --secret-id $P/signing-key --query 'ReplicationStatus[].[Region,Status]' --output text
     ```
   Expected: `ap-southeast-4  InSync`.
2. **Turn the table into a global table.** Order matters: add the Melbourne replica (it takes the name `saa-d2-p3-invoices` in Melbourne, which is free because Milestone 3 used the `-standalone` name), wait for `ACTIVE`, point the Melbourne function at the replica, then delete the standalone table.
   - **Console path:** **DynamoDB (Sydney) → Tables → saa-d2-p3-invoices → Global tables → Create replica → Available replication Regions →** Asia Pacific (Melbourne) → **Create replica**. Wait until **Replica status** is **Active**. Then **Lambda (Melbourne) → saa-d2-p3-invoices → Configuration → Environment variables → Edit →** `TABLE_NAME=saa-d2-p3-invoices` → **Save**. **DynamoDB (Melbourne) →** delete `saa-d2-p3-invoices-standalone`.
   - **CLI/Boto3 path:**
     ```bash
     aws dynamodb update-table --region $SYD --table-name $P-invoices --replica-updates "Create={RegionName=$MEL}"
     until [ "$(aws dynamodb describe-table --region $SYD --table-name $P-invoices --query "Table.Replicas[?RegionName=='$MEL'].ReplicaStatus" --output text)" = ACTIVE ]; do sleep 15; done
     aws lambda update-function-configuration --region $MEL --function-name $P-invoices \
       --environment "Variables={TABLE_NAME=$P-invoices,BUCKET=$B_MEL,SECRET_ID=$P/signing-key}"
     aws dynamodb delete-table --region $MEL --table-name $P-invoices-standalone
     ```
   The IAM policy from Milestone 2 uses `table/$P-invoices*`, so no policy change is needed.
3. **Turn on S3 Cross-Region Replication Sydney to Melbourne** (decision D4 default: RTC off, replication metrics on, delete marker replication on).
   - **Console path:** **S3 (Sydney) → Buckets → saa-d2-p3-pdf-syd-<ACCOUNT_ID> → Management → Replication rules → Create replication rule → Rule name** `to-melbourne` → **Status** Enabled → **Rule scope: Apply to all objects** → **Destination: Choose a bucket in this account →** the Melbourne bucket → **IAM role: Create new role** → **Additional replication options:** tick **Replication metrics**, **Delete marker replication** → **Save** → **No, do not replicate existing objects**.
   - **CLI/Boto3 path** (same as Lab 2.3):
     ```bash
     aws iam create-role --role-name $P-crr-role --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"s3.amazonaws.com"},"Action":"sts:AssumeRole"}]}' --tags Key=Project,Value=$P
     aws iam put-role-policy --role-name $P-crr-role --policy-name replicate --policy-document "{
       \"Version\":\"2012-10-17\",\"Statement\":[
        {\"Effect\":\"Allow\",\"Action\":[\"s3:GetReplicationConfiguration\",\"s3:ListBucket\"],\"Resource\":\"arn:aws:s3:::$B_SYD\"},
        {\"Effect\":\"Allow\",\"Action\":[\"s3:GetObjectVersionForReplication\",\"s3:GetObjectVersionAcl\",\"s3:GetObjectVersionTagging\"],\"Resource\":\"arn:aws:s3:::$B_SYD/*\"},
        {\"Effect\":\"Allow\",\"Action\":[\"s3:ReplicateObject\",\"s3:ReplicateDelete\",\"s3:ReplicateTags\"],\"Resource\":\"arn:aws:s3:::$B_MEL/*\"}]}"
     sleep 12
     aws s3api put-bucket-replication --bucket $B_SYD --replication-configuration "{
       \"Role\":\"arn:aws:iam::$ACCOUNT_ID:role/$P-crr-role\",\"Rules\":[{\"ID\":\"to-melbourne\",\"Status\":\"Enabled\",\"Priority\":1,\"Filter\":{},
        \"DeleteMarkerReplication\":{\"Status\":\"Enabled\"},
        \"Destination\":{\"Bucket\":\"arn:aws:s3:::$B_MEL\",\"Metrics\":{\"Status\":\"Enabled\",\"EventThreshold\":{\"Minutes\":15}}}}]}"
     ```
   For RTC (decision D4) add `"ReplicationTime":{"Status":"Enabled","Time":{"Minutes":15}}` to `Destination`, after confirming RTC is offered for Melbourne.
4. **Measure the record replication lag, 200 writes.**
   ```bash
   python tools/replication_lag.py --writes 200 --src $SYD --dst $MEL --table $P-invoices --out runbook/replication-baseline.json
   ```
   Expected: a printed median and p99, with the median around a second or below (the guide says "usually within about a second", which is not a guarantee). Record both. The result must support an RPO of one minute.
5. **Measure the PDF lag.**
   ```bash
   python tools/s3_lag.py --count 20 --src-bucket $B_SYD --dst-bucket $B_MEL --src $SYD --dst $MEL
   KEY=$(aws s3api list-objects-v2 --region $SYD --bucket $B_SYD --prefix invoices/ --query 'Contents[0].Key' --output text)
   aws s3api head-object --region $MEL --bucket $B_MEL --key $KEY --query ReplicationStatus --output text
   ```
   Expected: `REPLICA`, and the delay is well under the 15 minute target.
6. **Alarm on replication lag in both directions** (Sydney to Melbourne is emitted in Sydney, Melbourne to Sydney in Melbourne). Dimension names below are what the metric uses for the destination (`ReceivingRegion`), confirm with `list-metrics` once data exists (Risks R5).
   - **Console path:** **CloudWatch (Sydney) → Alarms → Create alarm → Select metric → DynamoDB → ReplicationLatency →** `TableName=saa-d2-p3-invoices`, `ReceivingRegion=ap-southeast-4` → **Statistic** Maximum, **Period** 1 minute → **Threshold** greater than 30000 → **Datapoints to alarm** 3 of 3 → **Name** `saa-d2-p3-replication-lag-syd-to-mel`. Repeat in Melbourne with `ReceivingRegion=ap-southeast-2`.
   - **CLI/Boto3 path:**
     ```bash
     aws cloudwatch list-metrics --region $SYD --namespace AWS/DynamoDB --metric-name ReplicationLatency --query 'Metrics[].Dimensions'
     aws cloudwatch put-metric-alarm --region $SYD --alarm-name $P-replication-lag-syd-to-mel --namespace AWS/DynamoDB --metric-name ReplicationLatency \
       --dimensions Name=TableName,Value=$P-invoices Name=ReceivingRegion,Value=$MEL --statistic Maximum --period 60 \
       --evaluation-periods 3 --datapoints-to-alarm 3 --threshold 30000 --comparison-operator GreaterThanThreshold --treat-missing-data notBreaching
     aws cloudwatch put-metric-alarm --region $MEL --alarm-name $P-replication-lag-mel-to-syd --namespace AWS/DynamoDB --metric-name ReplicationLatency \
       --dimensions Name=TableName,Value=$P-invoices Name=ReceivingRegion,Value=$SYD --statistic Maximum --period 60 \
       --evaluation-periods 3 --datapoints-to-alarm 3 --threshold 30000 --comparison-operator GreaterThanThreshold --treat-missing-data notBreaching
     ```
7. **Verify end to end.** Post an invoice to Sydney and read it from Melbourne's own API, and confirm a POST to Melbourne works and appears in Sydney.
   ```bash
   ID=$(curl -s -X POST $SYD_URL/invoices -H 'content-type: application/json' -d '{"customer":"acme","amount":10,"seq":2,"writer":"manual"}' | python -c 'import sys,json;print(json.load(sys.stdin)["invoice_id"])')
   sleep 3; curl -s https://$API_apsoutheast4.execute-api.$MEL.amazonaws.com/invoices/$ID
   ```

**Cost trap:** global tables bill replicated write request units in each replica Region plus storage in both. S3 CRR bills requests and inter-Region transfer, RTC adds a per-GB fee. A replicated secret bills as a secret per Region. **Teardown:** remove the replica before deleting the table, remove secret replication, empty versioned buckets (section 6).

---

### Milestone 5: Protect against corruption (PITR, locked Melbourne vault, a tested restore)

#### Why this matters
At 2 a.m. an automation bug deletes every invoice dated before last June. DynamoDB deletes them in Sydney, and one second later the global table deletes them in Melbourne. Both copies are gone, and every "highly available" box on the diagram is green. Only a point-in-time restore or a backup that replication cannot touch brings them back. A vault you cannot delete from also defeats ransomware that has stolen the production credentials.

#### How it works
```
PITR (per replica table): continuous backups, restore to any second in the last N days (N up to 35) into a NEW table
AWS Backup plan (Sydney): daily rule -> backup in vault saa-d2-p3-syd-vault -> copy to saa-d2-p3-mel-vault (Melbourne)
Vault Lock (governance) on the Melbourne vault: min retention 1 day, max retention 35 days
   -> a recovery point younger than the minimum cannot be deleted, a copy job longer than the maximum fails
restore test: restore the Melbourne copy into a new table in Melbourne, compare item counts
```
DynamoDB backups through AWS Backup that can be copied across Regions need the "advanced features" setting for DynamoDB, which is opt-in per account and Region. Governance mode is used here (omit `ChangeableForDays`). Passing `ChangeableForDays` creates compliance mode, and after its cooling-off period (minimum 3 days) nobody, including root, can remove it.

#### What changes
| File | What changes |
|---|---|
| `infra/` (CDK) | `backup.BackupVault` x 2, `BackupPlan` with copy action, `CfnBackupVault` lock configuration, `PointInTimeRecovery` on the table and the replica |
| `runbook/restore-test.md` | Backup ID, copy time, restore time, item counts |

#### Implementation checklist
1. **Turn on point-in-time recovery** (per Region replica, 7 days is enough here).
   - **Console path:** **DynamoDB → Tables → saa-d2-p3-invoices → Backups → Point-in-time recovery (PITR) → Edit → Turn on PITR** with a 7 day recovery period → **Save**. Switch to Melbourne and repeat.
   - **CLI/Boto3 path:**
     ```bash
     for R in $SYD $MEL; do
       aws dynamodb update-continuous-backups --region $R --table-name $P-invoices \
         --point-in-time-recovery-specification PointInTimeRecoveryEnabled=true,RecoveryPeriodInDays=7
     done
     aws dynamodb describe-continuous-backups --region $SYD --table-name $P-invoices --query 'ContinuousBackupsDescription.PointInTimeRecoveryDescription.PointInTimeRecoveryStatus'
     ```
2. **Enable AWS Backup advanced DynamoDB features in both Regions.**
   - **Console path:** **AWS Backup → Settings → Advanced features for Amazon DynamoDB backups → Enable** (also turn on **Service opt-in** for DynamoDB). Switch Region and repeat.
   - **CLI/Boto3 path:**
     ```bash
     for R in $SYD $MEL; do
       aws backup update-region-settings --region $R --resource-type-management-preference DynamoDB=true --resource-type-opt-in-preference DynamoDB=true
       aws backup describe-region-settings --region $R --query '[ResourceTypeOptInPreference.DynamoDB,ResourceTypeManagementPreference.DynamoDB]'
     done
     ```
3. **Create the two vaults and the plan with a daily rule and a copy to Melbourne.**
   - **Console path:** **AWS Backup (Melbourne) → Backup vaults → Create backup vault → Name** `saa-d2-p3-mel-vault` → **Encryption key** `aws/backup` → **Create**. **AWS Backup (Sydney) → Backup vaults → Create** `saa-d2-p3-syd-vault`. **Backup plans → Create backup plan → Build a new plan → Name** `saa-d2-p3-invoices` → **Backup rule → Rule name** `daily` → **Backup vault** `saa-d2-p3-syd-vault` → **Frequency** Daily → **Retention** 7 days → **Copy to destination → Destination Region** Asia Pacific (Melbourne), **Destination backup vault** `saa-d2-p3-mel-vault`, **Retention** 7 days → **Create plan** → **Assign resources → Resource assignment name** `invoices-table` → **IAM role** Default role → **Resource selection** DynamoDB table `saa-d2-p3-invoices` → **Assign resources**.
   - **CLI/Boto3 path:**
     ```bash
     aws backup create-backup-vault --region $MEL --backup-vault-name $P-mel-vault --backup-vault-tags Project=$P
     aws backup create-backup-vault --region $SYD --backup-vault-name $P-syd-vault --backup-vault-tags Project=$P
     aws iam create-role --role-name $P-backup-role --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"backup.amazonaws.com"},"Action":"sts:AssumeRole"}]}' --tags Key=Project,Value=$P
     aws iam attach-role-policy --role-name $P-backup-role --policy-arn arn:aws:iam::aws:policy/service-role/AWSBackupServiceRolePolicyForBackup
     aws iam attach-role-policy --role-name $P-backup-role --policy-arn arn:aws:iam::aws:policy/service-role/AWSBackupServiceRolePolicyForRestores
     PLAN=$(aws backup create-backup-plan --region $SYD --backup-plan "{\"BackupPlanName\":\"$P-invoices\",\"Rules\":[{\"RuleName\":\"daily\",
       \"TargetBackupVaultName\":\"$P-syd-vault\",\"ScheduleExpression\":\"cron(0 15 * * ? *)\",\"Lifecycle\":{\"DeleteAfterDays\":7},
       \"CopyActions\":[{\"DestinationBackupVaultArn\":\"arn:aws:backup:$MEL:$ACCOUNT_ID:backup-vault:$P-mel-vault\",\"Lifecycle\":{\"DeleteAfterDays\":7}}]}]}" \
       --backup-plan-tags Project=$P --query BackupPlanId --output text)
     aws backup create-backup-selection --region $SYD --backup-plan-id $PLAN --backup-selection "{\"SelectionName\":\"invoices-table\",
       \"IamRoleArn\":\"arn:aws:iam::$ACCOUNT_ID:role/$P-backup-role\",\"Resources\":[\"arn:aws:dynamodb:$SYD:$ACCOUNT_ID:table/$P-invoices\"]}"
     echo "export PLAN=$PLAN" >> infra/state.env
     ```
4. **Lock the Melbourne vault in governance mode** (no `ChangeableForDays`).
   - **Console path:** **AWS Backup (Melbourne) → Backup vaults → saa-d2-p3-mel-vault → Create vault lock → Governance mode → Minimum retention** 1 day → **Maximum retention** 35 days → **Create vault lock** → type `confirm` → **Create**.
   - **CLI/Boto3 path:**
     ```bash
     aws backup put-backup-vault-lock-configuration --region $MEL --backup-vault-name $P-mel-vault --min-retention-days 1 --max-retention-days 35
     aws backup describe-backup-vault --region $MEL --backup-vault-name $P-mel-vault --query '[Locked,MinRetentionDays,MaxRetentionDays,LockDate]'
     ```
   Expected: `Locked: true`, and `LockDate` is empty or null because governance mode has no compliance lock date.
5. **Take a backup now, copy it to Melbourne, restore it into a new Melbourne table, and compare counts.** An on-demand backup job does not run the plan's copy rule, so start the copy yourself.
   - **Console path:** **AWS Backup (Sydney) → Protected resources → saa-d2-p3-invoices → Create on-demand backup → Backup vault** `saa-d2-p3-syd-vault` → **Retention** 7 days → **Create**. When complete: **Backup vaults → saa-d2-p3-syd-vault → select the recovery point → Actions → Copy →** destination Melbourne vault → **Copy**. Then **AWS Backup (Melbourne) → Backup vaults → saa-d2-p3-mel-vault → recovery point → Restore → New table name** `saa-d2-p3-invoices-restore-test` → **Restore role** Default → **Restore backup**.
   - **CLI/Boto3 path:**
     ```bash
     ROLE=arn:aws:iam::$ACCOUNT_ID:role/$P-backup-role
     JOB=$(aws backup start-backup-job --region $SYD --backup-vault-name $P-syd-vault --resource-arn arn:aws:dynamodb:$SYD:$ACCOUNT_ID:table/$P-invoices --iam-role-arn $ROLE --lifecycle DeleteAfterDays=7 --query BackupJobId --output text)
     until [ "$(aws backup describe-backup-job --region $SYD --backup-job-id $JOB --query State --output text)" = COMPLETED ]; do sleep 20; done
     RP=$(aws backup describe-backup-job --region $SYD --backup-job-id $JOB --query RecoveryPointArn --output text)
     CJ=$(aws backup start-copy-job --region $SYD --recovery-point-arn $RP --source-backup-vault-name $P-syd-vault \
       --destination-backup-vault-arn arn:aws:backup:$MEL:$ACCOUNT_ID:backup-vault:$P-mel-vault --iam-role-arn $ROLE --lifecycle DeleteAfterDays=7 --query CopyJobId --output text)
     until [ "$(aws backup describe-copy-job --region $SYD --copy-job-id $CJ --query CopyJob.State --output text)" = COMPLETED ]; do sleep 20; done
     MEL_RP=$(aws backup describe-copy-job --region $SYD --copy-job-id $CJ --query CopyJob.DestinationRecoveryPointArn --output text)
     RJ=$(aws backup start-restore-job --region $MEL --recovery-point-arn $MEL_RP --iam-role-arn $ROLE --metadata "TargetTableName=$P-invoices-restore-test" --query RestoreJobId --output text)
     until [ "$(aws backup describe-restore-job --region $MEL --restore-job-id $RJ --query Status --output text)" = COMPLETED ]; do sleep 20; done
     for t in "$SYD $P-invoices" "$MEL $P-invoices-restore-test"; do set -- $t
       echo "$1 $2: $(aws dynamodb scan --region $1 --table-name $2 --select COUNT --query Count --output text)"; done
     ```
   Expected: both counts are equal. Record the backup, copy, and restore durations in `runbook/restore-test.md`. Then delete the restore-test table (`aws dynamodb delete-table --region $MEL --table-name $P-invoices-restore-test`).
6. **Prove the lock works.** Try to delete the Melbourne recovery point: it must fail.
   ```bash
   aws backup delete-recovery-point --region $MEL --backup-vault-name $P-mel-vault --recovery-point-arn $MEL_RP
   ```
   Expected: an error stating the recovery point cannot be deleted because of the vault lock or retention rule. Save the output.

**Cost trap:** AWS Backup bills for stored recovery points, including the copy. A governance-mode lock makes deletion impossible until you remove the lock. **Teardown:** `aws backup delete-backup-vault-lock-configuration --region $MEL --backup-vault-name $P-mel-vault` first, then delete recovery points, then the vaults (section 6). Compliance mode would make this impossible, which is why the plan uses governance mode.

---

### Milestone 6: Fail traffic over automatically with Route 53

#### Why this matters
Data in Melbourne is useless if clients keep sending requests to dead Sydney. DNS failover is automatic and cheap, and it is also the part people rehearse least, because it needs a domain, a certificate in each Region, and a health check that tests the right thing.

#### How it works
```
steady state:  invoices.<DOMAIN> CNAME -> Sydney API Gateway regional name   (TTL 30 s, PRIMARY, health checked)
               Melbourne record exists as SECONDARY (no health check)

health check: HTTPS, host = Sydney execute-api name, port 443, path /health/deep, interval 10 s, failure threshold 2
              (default endpoint, not the custom domain: Route 53 checkers call the Regional default endpoint)
Sydney fails  -> 2 failed checks (about 20 s) -> primary marked unhealthy -> answer becomes the Melbourne name
client        -> re-resolves after the 30 s TTL -> Melbourne API (custom domain with its own ACM certificate)
```
An API Gateway custom domain needs an ACM certificate in the same Region as the API, so Melbourne needs its own certificate. A CNAME record lets you set the 30 second TTL. An alias record would be the usual choice for an AWS target, but its TTL is not configurable (Route 53 uses the target's TTL, 60 seconds for load balancers), see Risks R6. Detection plus caching is `10 s x 2 + 30 s = 50 s` best case.

#### What changes
| File | What changes |
|---|---|
| `infra/` (CDK) | `apigwv2.DomainName` per Region with `acm.Certificate` (DNS validated), `ApiMapping`, a separate `DnsStack` with `route53.CfnHealthCheck` and failover `CfnRecordSet` pair |
| `runbook/dns.md` | Hosted zone ID, delegation notes, record names, health check ID |
| `tools/probe.py` | Used in Milestone 7, written here so you can verify normal operation |

#### Implementation checklist
1. **Create the hosted zone for your delegated subdomain** and delegate it at your registrar (copy the four NS values).
   - **Console path:** **Route 53 → Hosted zones → Create hosted zone → Domain name** `dr.<your domain>` → **Type** Public hosted zone → **Tags** `Project=saa-d2-p3` → **Create**. Add the NS record set it shows to your parent zone.
   - **CLI/Boto3 path:**
     ```bash
     ZONE=$(aws route53 create-hosted-zone --name $DOMAIN --caller-reference $P-$(date +%s) --query HostedZone.Id --output text | sed 's#/hostedzone/##')
     aws route53 change-tags-for-resource --resource-type hostedzone --resource-id $ZONE --add-tags Key=Project,Value=$P
     aws route53 get-hosted-zone --id $ZONE --query DelegationSet.NameServers --output text
     echo "export ZONE=$ZONE" >> infra/state.env
     ```
2. **Request a public certificate for `invoices.<DOMAIN>` in each Region and validate it with DNS.**
   - **Console path:** **Certificate Manager (Sydney) → Request → Request a public certificate → Domain name** `invoices.<DOMAIN>` → **Validation method** DNS → **Request** → on the certificate page choose **Create records in Route 53**. Switch to Melbourne and repeat.
   - **CLI/Boto3 path:**
     ```bash
     for R in $SYD $MEL; do
       CERT=$(aws acm request-certificate --region $R --domain-name invoices.$DOMAIN --validation-method DNS --tags Key=Project,Value=$P --query CertificateArn --output text)
       sleep 10
       REC=$(aws acm describe-certificate --region $R --certificate-arn $CERT --query 'Certificate.DomainValidationOptions[0].ResourceRecord.[Name,Value]' --output text)
       aws route53 change-resource-record-sets --hosted-zone-id $ZONE --change-batch "{\"Changes\":[{\"Action\":\"UPSERT\",\"ResourceRecordSet\":{\"Name\":\"$(echo $REC | cut -d' ' -f1)\",\"Type\":\"CNAME\",\"TTL\":300,\"ResourceRecords\":[{\"Value\":\"$(echo $REC | cut -d' ' -f2)\"}]}}]}"
       aws acm wait certificate-validated --region $R --certificate-arn $CERT
       echo "export CERT_$(echo $R | tr -d '-')=$CERT" >> infra/state.env
     done
     source infra/state.env
     ```
3. **Create the regional custom domain and API mapping in each Region.**
   - **Console path:** **API Gateway → Custom domain names → Create → Domain name** `invoices.<DOMAIN>` → **API endpoint type** Regional → **ACM certificate** the Region's certificate → **Create**. **API mappings → Configure API mappings → Add new mapping → API** `saa-d2-p3-api`, **Stage** `$default` → **Save**. Note the **API Gateway domain name** (`d-....execute-api.<region>.amazonaws.com`). Repeat in Melbourne.
   - **CLI/Boto3 path:**
     ```bash
     for R in $SYD $MEL; do
       K=$(echo $R | tr -d '-'); eval CERT=\$CERT_$K API=\$API_$K
       aws apigatewayv2 create-domain-name --region $R --domain-name invoices.$DOMAIN \
         --domain-name-configurations CertificateArn=$CERT,EndpointType=REGIONAL,SecurityPolicy=TLS_1_2 --tags Project=$P >/dev/null
       aws apigatewayv2 create-api-mapping --region $R --domain-name invoices.$DOMAIN --api-id $API --stage '$default' >/dev/null
       HOST=$(aws apigatewayv2 get-domain-name --region $R --domain-name invoices.$DOMAIN --query 'DomainNameConfigurations[0].ApiGatewayDomainName' --output text)
       echo "export APIHOST_$K=$HOST" >> infra/state.env
     done
     source infra/state.env
     ```
4. **Create the Route 53 health check on the Sydney default endpoint** (HTTPS, 10 second interval, failure threshold 2, SNI on).
   - **Console path:** **Route 53 → Health checks → Create health check → Name** `saa-d2-p3-sydney-api` → **What to monitor** Endpoint → **Specify endpoint by** Domain name → **Protocol** HTTPS → **Domain name** `<api-id>.execute-api.ap-southeast-2.amazonaws.com` → **Port** 443 → **Path** `/health/deep` → **Advanced configuration → Request interval** Fast (10 seconds), **Failure threshold** 2, **Enable SNI** on → **Next → Create health check**. Add the tag `Project=saa-d2-p3`.
   - **CLI/Boto3 path:**
     ```bash
     HC=$(aws route53 create-health-check --caller-reference $P-hc-$(date +%s) --health-check-config \
       "{\"Type\":\"HTTPS\",\"FullyQualifiedDomainName\":\"$API_apsoutheast2.execute-api.$SYD.amazonaws.com\",\"Port\":443,\"ResourcePath\":\"/health/deep\",\"RequestInterval\":10,\"FailureThreshold\":2,\"EnableSNI\":true}" \
       --query HealthCheck.Id --output text)
     aws route53 change-tags-for-resource --resource-type healthcheck --resource-id $HC --add-tags Key=Project,Value=$P Key=Name,Value=$P-sydney-api
     echo "export HC=$HC" >> infra/state.env
     ```
5. **Create the failover record pair** (TTL 30 s, Sydney primary with the health check, Melbourne secondary).
   - **Console path:** **Route 53 → Hosted zones → dr.<domain> → Create record → Record name** `invoices` → **Record type** CNAME → **Value** the Sydney `d-...execute-api...` name → **TTL** 30 → **Routing policy** Failover → **Failover record type** Primary → **Health check** `saa-d2-p3-sydney-api` → **Record ID** `primary` → **Add another record** same name, value the Melbourne name, TTL 30, Failover, **Secondary**, **Record ID** `secondary` → **Create records**.
   - **CLI/Boto3 path:**
     ```bash
     aws route53 change-resource-record-sets --hosted-zone-id $ZONE --change-batch "{\"Changes\":[
       {\"Action\":\"UPSERT\",\"ResourceRecordSet\":{\"Name\":\"invoices.$DOMAIN\",\"Type\":\"CNAME\",\"SetIdentifier\":\"primary\",\"Failover\":\"PRIMARY\",\"TTL\":30,\"ResourceRecords\":[{\"Value\":\"$APIHOST_apsoutheast2\"}],\"HealthCheckId\":\"$HC\"}},
       {\"Action\":\"UPSERT\",\"ResourceRecordSet\":{\"Name\":\"invoices.$DOMAIN\",\"Type\":\"CNAME\",\"SetIdentifier\":\"secondary\",\"Failover\":\"SECONDARY\",\"TTL\":30,\"ResourceRecords\":[{\"Value\":\"$APIHOST_apsoutheast4\"}]}}]}"
     ```
6. **Alarm on the health check from `us-east-1`** (Route 53 health check metrics are only there).
   - **Console path:** Switch to **N. Virginia → CloudWatch → Alarms → Create alarm → Select metric → Route53 → Health Check Metrics → HealthCheckStatus** for `saa-d2-p3-sydney-api` → **Statistic** Minimum → **Threshold** lower than 1 → **Notification** an SNS topic in `us-east-1` → **Name** `saa-d2-p3-sydney-unhealthy`.
   - **CLI/Boto3 path:**
     ```bash
     T=$(aws sns create-topic --region us-east-1 --name $P-alarms --tags Key=Project,Value=$P --query TopicArn --output text)
     aws cloudwatch put-metric-alarm --region us-east-1 --alarm-name $P-sydney-unhealthy --namespace AWS/Route53 --metric-name HealthCheckStatus \
       --dimensions Name=HealthCheckId,Value=$HC --statistic Minimum --period 60 --evaluation-periods 1 --threshold 1 \
       --comparison-operator LessThanThreshold --alarm-actions $T --tags Key=Project,Value=$P
     ```
7. **Verify normal operation.**
   ```bash
   aws route53 test-dns-answer --hosted-zone-id $ZONE --record-name invoices.$DOMAIN --record-type CNAME --query '[ResponseCode,RecordData]'
   curl -si https://invoices.$DOMAIN/health | grep -iE 'HTTP/|x-served-by'
   aws route53 get-health-check-status --health-check-id $HC --query 'HealthCheckObservations[].StatusReport.Status' --output text | sort | uniq -c
   ```
   Expected: the answer is the Sydney name, `x-served-by: ap-southeast-2`, and the observations read `Success`.

**CloudFront variant (decision D3, no domain).** Create a distribution with two origins (the Sydney and Melbourne `execute-api` default endpoints), an origin group with failover criteria status codes 500, 502, 503, 504 and members Sydney first, then Melbourne, and a default behavior that targets the origin group with `GET`, `HEAD`, `OPTIONS` only and the managed `CachingDisabled` policy. **Console path:** **CloudFront → Create distribution → Origin** Sydney API → **Origins → Create origin** Melbourne API → **Origin groups → Create origin group** → set **Failover criteria** → **Behaviors → Edit** target the group. Then the probe (GET) fails over per request, but the writer (POST) cannot, so in the variant the writer script calls both Regional APIs itself and switches after consecutive errors. Record which numbers the variant changes (RTO becomes per-request failover time, not DNS time). Also check that API Gateway's throttle error (429) is added to the failover status codes if Lambda throttling surfaces as 429 (Risks R4).

**Cost trap:** a hosted zone with records and a fast-interval health check keeps billing monthly until deleted. These are the largest fixed items of the standby. **Teardown:** delete both records, the health check, and the zone (section 6).

---

### Milestone 7: Game day 1, lose Sydney (the failure-test milestone)

#### Why this matters
The chapter's failover formula is arithmetic. Your real RTO includes resolver caching, certificate behavior, the health checkers' agreement, and whatever your client does. And "RPO of one minute" needs a count of acknowledged writes missing in Melbourne, not a belief.

#### How it works
```
terminal 1: probe     GET https://invoices.<DOMAIN>/health once per second, logs ts, status, X-Served-By
terminal 2: writer    POST /invoices 10 per second with seq 1..N and writer id "gd1", logs ack (seq, ts, status, served_by)
terminal 3: watcher   once per second, Query Melbourne GSI by-writer (writer=gd1, newest first, limit 1): highest seq present

T0  = first failed probe response after you inject the failure
T1  = first probe success with X-Served-By: ap-southeast-4
RTO = T1 - T0                                     (target 15 minutes, expected about 1 to 2 minutes)
RPO = acknowledged writes (status 201 from Sydney) whose seq is not in Melbourne when the watcher first sees Melbourne serving
failback: restore Sydney, health check turns healthy, answer returns to Sydney, Melbourne-written items present in Sydney
```
The failure injected here is reserved concurrency 0 on the Sydney function. It takes the compute down and leaves Sydney's DynamoDB running, so replication keeps going. The writes in flight at T0 are copied afterwards, which means the measured missing count will be close to zero. That under-reports the loss you would see if the whole Region and its table stopped. Report both the measured missing count and the replication-lag p99 from Milestone 4 as the real RPO bound, see Risks R7.

#### What changes
| File | What changes |
|---|---|
| `tools/probe.py` | One request per second, new connection each time, logs JSON lines |
| `tools/writer.py` | 10 writes per second with sequence numbers and an ack log |
| `tools/watch_mel.py` | Records the highest sequence present in Melbourne each second |
| `tools/gd1_report.py` | Computes T0, T1, RTO, acknowledged versus present, writes `runbook/gd1.json` |
| `runbook/` | `gd1-probe.log`, `gd1-writer.log`, `gd1-watch.log`, `gd1.json` |

#### Implementation checklist
1. **Start all three scripts and confirm steady state** (probe shows `ap-southeast-2`, writer acks 201, watcher shows Melbourne tracking within a second).
   ```bash
   python tools/probe.py --url https://invoices.$DOMAIN/health --log runbook/gd1-probe.log &
   python tools/writer.py --url https://invoices.$DOMAIN --rate 10 --writer gd1 --log runbook/gd1-writer.log &
   python tools/watch_mel.py --region $MEL --table $P-invoices --writer gd1 --log runbook/gd1-watch.log &
   ```
2. **Break Sydney** by setting reserved concurrency to zero, and note the wall-clock time.
   - **Console path:** **Lambda (Sydney) → saa-d2-p3-invoices → Configuration → Concurrency and recursion detection → Edit → Reserve concurrency** 0 → **Save**.
   - **CLI/Boto3 path:**
     ```bash
     date -u +%FT%T.%3NZ && aws lambda put-function-concurrency --region $SYD --function-name $P-invoices --reserved-concurrent-executions 0
     ```
3. **Watch the probe flip** (about one to two minutes). Then keep the writer running against Melbourne for two minutes.
4. **Compute the numbers.** Stop the writer, then:
   ```bash
   python tools/gd1_report.py --probe runbook/gd1-probe.log --writer runbook/gd1-writer.log --watch runbook/gd1-watch.log --out runbook/gd1.json
   aws dynamodb query --region $MEL --table-name $P-invoices --index-name by-writer \
     --key-condition-expression 'writer = :w' --expression-attribute-values '{":w":{"S":"gd1"}}' --select COUNT --query Count
   ```
   Expected: T0 and T1 printed, RTO at or under 15 minutes, acknowledged writes missing in Melbourne at or under the equivalent of one minute of writes (10 per second means at most 600), and the final Melbourne count equals the acknowledged count.
5. **Human gate, then fail back.** Before restoring Sydney, a person checks that replication is healthy in both directions (alarms quiet, `ReplicationLatency` low, counts match). Then restore the function and time the return.
   - **Console path:** **Lambda (Sydney) → Concurrency → Edit → Use unreserved account concurrency → Save**.
   - **CLI/Boto3 path:**
     ```bash
     date -u +%FT%T.%3NZ && aws lambda delete-function-concurrency --region $SYD --function-name $P-invoices
     until [ "$(aws route53 test-dns-answer --hosted-zone-id $ZONE --record-name invoices.$DOMAIN --record-type CNAME --query 'RecordData[0]' --output text)" = "$APIHOST_apsoutheast2" ]; do sleep 5; done; date -u +%FT%T.%3NZ
     aws dynamodb query --region $SYD --table-name $P-invoices --index-name by-writer \
       --key-condition-expression 'writer = :w' --expression-attribute-values '{":w":{"S":"gd1"}}' --select COUNT --query Count
     ```
   Expected: the answer returns to the Sydney name, `X-Served-By` is `ap-southeast-2` again, and the Sydney count includes the items written in Melbourne during the outage. Record the failback time.

**Cost trap:** negligible. Run once. **Teardown:** confirm concurrency is restored (`aws lambda get-function-concurrency --region $SYD --function-name $P-invoices` prints nothing).

---

### Milestone 8: Game day 2, corruption (replication is not a backup)

#### Why this matters
This is the drill that changes minds. Replication protects you from losing a Region. It does not protect you from a mistake, a bug, or an attacker, because it replicates those just as faithfully. You will delete 100 invoices in Sydney, watch them vanish in Melbourne, then recover them two ways and compare.

#### How it works
```
before: on-demand backup + copy to the locked Melbourne vault (so the 100 items are in it), note T_before (UTC epoch)
delete: script deletes 100 named items in Sydney  -> they disappear in Melbourne within seconds
recover A: PITR  restore-table-to-point-in-time(T_before) into table "saa-d2-p3-invoices-pitr" (Sydney)
recover B: Backup restore of the Melbourne vault copy into "saa-d2-p3-invoices-bk" (Melbourne)
then copy the 100 items back into the live table (they replicate again)
compare: time to restore, effort (steps), data loss (anything written between T_before and the delete is lost in B, kept in A)
```
PITR restores to any second inside the window into a new table, so it has the smallest data loss. The backup copy has a larger recovery point gap (the age of the backup) but lives in a separate, locked vault in another Region, so it survives an attacker who controls the primary account's data plane.

#### What changes
| File | What changes |
|---|---|
| `tools/delete_invoices.py` | Writes 100 invoices with `writer=gd2`, records their IDs, then deletes them |
| `tools/reinsert.py` | Copies items from a restored table back into the live table |
| `runbook/gd2.md` | Timings, effort, loss, and the "which one and when" paragraph |

#### Implementation checklist
1. **Write 100 invoices, take a fresh backup and copy it, note the time.**
   ```bash
   python tools/delete_invoices.py --phase seed --count 100 --out runbook/gd2-ids.json     # writes 100 items via the Sydney API
   T_BEFORE=$(date -u +%s); echo "T_BEFORE=$T_BEFORE" | tee runbook/gd2-time.txt
   # repeat Milestone 5 step 5 up to MEL_RP, with the new backup
   ```
2. **Delete the 100 items in Sydney and watch Melbourne follow.**
   ```bash
   python tools/delete_invoices.py --phase delete --ids runbook/gd2-ids.json
   sleep 5
   python tools/delete_invoices.py --phase check --ids runbook/gd2-ids.json --region $MEL    # expect: 0 of 100 present
   ```
   Expected: 0 of 100 present in both Regions. This is the proof that replication is not a backup.
3. **Recover A: point in time.**
   - **Console path:** **DynamoDB (Sydney) → Tables → saa-d2-p3-invoices → Backups → Point-in-time recovery → Restore to point-in-time → Restore to the specified date and time →** a time just before the delete → **Destination table name** `saa-d2-p3-invoices-pitr` → **Restore**.
   - **CLI/Boto3 path:**
     ```bash
     S=$(date +%s)
     aws dynamodb restore-table-to-point-in-time --region $SYD --source-table-name $P-invoices --target-table-name $P-invoices-pitr --restore-date-time $T_BEFORE
     until [ "$(aws dynamodb describe-table --region $SYD --table-name $P-invoices-pitr --query Table.TableStatus --output text 2>/dev/null)" = ACTIVE ]; do sleep 15; done
     echo "PITR restore took $(( $(date +%s) - S )) s"
     python tools/reinsert.py --src-region $SYD --src-table $P-invoices-pitr --dst-region $SYD --dst-table $P-invoices --ids runbook/gd2-ids.json
     ```
   Check that a restored table carries the by-writer index you rely on (verify, Risks R10).
4. **Recover B: the Melbourne vault copy.** Delete the 100 items again (re-run the delete phase after reinserting, or use a second batch), then:
   ```bash
   S=$(date +%s)
   RJ=$(aws backup start-restore-job --region $MEL --recovery-point-arn $MEL_RP --iam-role-arn $ROLE --metadata "TargetTableName=$P-invoices-bk" --query RestoreJobId --output text)
   until [ "$(aws backup describe-restore-job --region $MEL --restore-job-id $RJ --query Status --output text)" = COMPLETED ]; do sleep 20; done
   echo "Backup restore took $(( $(date +%s) - S )) s"
   python tools/reinsert.py --src-region $MEL --src-table $P-invoices-bk --dst-region $SYD --dst-table $P-invoices --ids runbook/gd2-ids.json
   ```
   - **Console path:** **AWS Backup (Melbourne) → Backup vaults → saa-d2-p3-mel-vault → recovery point → Restore → New table name** `saa-d2-p3-invoices-bk` → **Restore backup**.
5. **Show the lock holds.** Repeat the delete attempt on the Melbourne recovery point from Milestone 5 step 6 and save the error.
6. **Compare in `runbook/gd2.md`:** restore time, number of manual steps, data loss window (PITR to the second, backup to the age of the backup), and write one paragraph on which you would use when (PITR for fast, fine-grained recovery inside the window, the locked copy when the primary account or its data plane is untrusted or the PITR window has passed).
7. **Verify:** `python tools/delete_invoices.py --phase check --ids runbook/gd2-ids.json --region $SYD` and `--region $MEL` both report `100 of 100 present`. Delete the temporary tables (`$P-invoices-pitr`, `$P-invoices-bk`).

**Cost trap:** restore tables are billed until deleted. Do not run this against data you care about. **Teardown:** delete both restore tables.

---

### Milestone 9: Game day 3, capacity in Melbourne

#### Why this matters
After a failover, the entire user base lands on a Region that has never seen your traffic. Quotas, concurrency, and throttles that were harmless at idle show up in the first minute. The guide's point: a standby that cannot absorb the load is a standby in name only.

#### How it works
```
load script -> Melbourne API default endpoint directly (bypassing DNS) at the expected failover rate
   300 requests per second for 5 minutes, mix of GET and POST
find the first throttled response (status 429 from API Gateway, or a 5xx caused by Lambda throttling)
read: Lambda Throttles metric, API Gateway 4xx and 5xx, Lambda ConcurrentExecutions
raise the quota (Little's law: concurrency = rps x average duration), repeat until clean
```
API Gateway's default Melbourne throttle (2,500 requests per second) is above 300, so the first limit you hit is more likely Lambda concurrency in a Region where the account has never run. If you set the failover rate higher than 2,500 per second, the API Gateway throttle becomes the limit and needs a support request.

#### What changes
| File | What changes |
|---|---|
| `tools/load.py` | Reused with `--rps`, `--seconds`, `--mix`, per-second status histogram |
| `runbook/quotas.md` | Final quota values and request IDs |

#### Implementation checklist
1. **Run the load against Melbourne directly.**
   ```bash
   python tools/load.py --url https://$API_apsoutheast4.execute-api.$MEL.amazonaws.com --rps 300 --seconds 300 --mix 80:20 --out runbook/gd3-run1.csv
   aws cloudwatch get-metric-statistics --region $MEL --namespace AWS/Lambda --metric-name Throttles --dimensions Name=FunctionName,Value=$P-invoices \
     --start-time $(date -u -d '-10 min' +%FT%TZ) --end-time $(date -u +%FT%TZ) --period 60 --statistics Sum --query 'Datapoints[].[Timestamp,Sum]' --output text | sort
   ```
2. **Raise the limiting quota** (for a Lambda limit, estimate the value with Little's law and add headroom).
   - **Console path:** **Service Quotas (Melbourne) → AWS services → AWS Lambda → Concurrent executions → Request increase at account level → Increase quota value →** the computed number → **Request**. For API Gateway: **Amazon API Gateway → Throttle rate → Request**.
   - **CLI/Boto3 path:**
     ```bash
     aws service-quotas request-service-quota-increase --region $MEL --service-code lambda --quota-code L-B99A9384 --desired-value 1000
     aws service-quotas get-service-quota --region $MEL --service-code lambda --quota-code L-B99A9384 --query Quota.Value
     ```
3. **Repeat until the run is clean** (no 429 and no throttle-caused 5xx), then record the final values in `runbook/quotas.md`.
4. **Verify:** the last CSV has only 2xx for the whole 5 minutes, and `Throttles` Sum is `0` for the window.

**Cost trap:** 300 rps for 5 minutes is about 90,000 requests, a few cents of Lambda and API Gateway plus DynamoDB writes in Melbourne that also replicate back to Sydney. **Teardown:** none specific.

---

### Milestone 10: The runbook, the report, and teardown

#### Why this matters
A plan nobody can follow at 3 a.m. is not a plan. The runbook is the artifact a stranger could execute, and the report is the evidence that the targets were met, with the remaining risks stated plainly.

#### How it works
`runbook/failover.md` has five parts: **detect** (which alarm, which dashboard), **decide** (who, what evidence, how long), **act** (what is automatic, what is manual, commands), **verify** (probe, counts, quotas), **fail back** (the human gate, commands, expected timings). Each step names an owner and a command. The report compares measured RTO and RPO with the targets, states the standby cost as a percentage of the primary with arithmetic, and lists what is still risky.

#### What changes
| File | What changes |
|---|---|
| `runbook/failover.md` | The five-part runbook |
| `runbook/report.md` | Measured RTO, RPO (records and PDFs), steady-state lag, cost ratio, remaining risks, what to change for tighter targets |
| `README.md` | Setup, deploy to each Region, run the game days, teardown |

#### Implementation checklist
1. **Write the report** with these sections: targets versus measurements (RTO, RPO for records, RPO for PDFs, failback time), the replication lag distribution, the dependency inventory with every row resolved, the quotas raised, the standby cost as a percentage of the primary using the decision D6 profile and real unit prices (arithmetic shown, and whether it meets the 25% cap), remaining risks (Route 53 change dependency on a control plane, human decision time, partial failure where Sydney is partly up, deep-health-check false failover), and what to change for tighter numbers (Aurora Global Database for a relational store, ARC routing controls or Region switch, Global Accelerator for ALB endpoints, active-active).
2. **Cost ratio.** Use Cost Explorer filtered by tag `Project=saa-d2-p3`, grouped by Region, over the day of the build, then project to a month with the D6 profile and the per-unit prices. Include fixed lines: two health-check fees, hosted zone, two secrets, Backup storage, CloudWatch alarms.
   - **Console path:** **Billing and Cost Management → Cost Explorer → Filters: Tag Project = saa-d2-p3 → Group by: Region → Granularity: Daily**.
   - **CLI/Boto3 path:**
     ```bash
     aws ce get-cost-and-usage --time-period Start=$(date -u -d '-3 days' +%F),End=$(date -u +%F) --granularity DAILY --metrics UnblendedCost \
       --filter '{"Tags":{"Key":"Project","Values":["saa-d2-p3"]}}' --group-by Type=DIMENSION,Key=REGION --query 'ResultsByTime[].Groups[].[Keys[0],Metrics.UnblendedCost.Amount]' --output text
     ```
   Cost Explorer lags by up to a day and needs the `Project` tag activated as a cost allocation tag.
3. **Optional Lab M.2 on the Sydney stack before teardown** (drift detection, only if you deployed with CloudFormation or CDK). **Console path:** **CloudFormation → Stacks →** `DrSyd` → **Stack actions → Detect drift**, edit a tag on the Lambda function by hand, detect again, **View drift results**. **CLI/Boto3 path:** `ID=$(aws cloudformation detect-stack-drift --region $SYD --stack-name DrSyd --query StackDriftDetectionId --output text)` then `aws cloudformation describe-stack-resource-drifts --region $SYD --stack-name DrSyd --stack-resource-drift-status-filters MODIFIED DELETED`.
4. **Destroy both stacks and confirm** (section 6).

**Cost trap:** the hosted zone and health check. **Teardown:** section 6.

---

## 5. Definition of done (checkable)

| # | Statement | Check |
|---|---|---|
| 1 | Game day 1: measured RTO at or under 15 minutes, T0, T1 and the probe log saved | `python -c "import json;d=json.load(open('runbook/gd1.json'));print(d['rto_seconds'])"` prints at most 900. `runbook/gd1-probe.log` exists |
| 2 | Measured RPO for records at or under one minute, shown as acknowledged writes missing in Melbourne, plus the lag distribution | `runbook/gd1.json` field `acked_missing_in_mel`, `runbook/replication-baseline.json` has `median_ms` and `p99_ms`, p99 under 60,000 |
| 3 | A PDF uploaded in Sydney appears in Melbourne with status REPLICA, delay recorded against 15 minutes | `aws s3api head-object --region ap-southeast-4 --bucket $B_MEL --key <key> --query ReplicationStatus --output text` prints `REPLICA`, delay in `runbook/replication-baseline.json` |
| 4 | After failback, items written in Melbourne during the outage exist in Sydney and the name returns Sydney | Sydney `by-writer` query count equals the acknowledged count, `curl -si https://invoices.$DOMAIN/health` shows `x-served-by: ap-southeast-2` |
| 5 | Game day 2: deleted items gone from both Regions, restored by PITR, restorable from the Melbourne vault copy, lock blocks deleting a recovery point | `runbook/gd2.md` has both timings, the `delete-recovery-point` error is saved, `--phase check` prints `100 of 100 present` in both Regions |
| 6 | Game day 3 ends with a clean run at the expected failover rate, every quota raised is listed | `runbook/gd3-run1.csv` last run has only 2xx, `runbook/quotas.md` lists quotas and values |
| 7 | The dependency inventory has an entry for every item with a Melbourne plan and none says "to be decided" | `grep -ci "to be decided" runbook/objectives.md` prints `0` |
| 8 | The report states standby cost as a percentage of the primary with arithmetic and whether it meets 25% | `runbook/report.md` contains the ratio and the arithmetic |
| 9 | The IaC deploys the whole stack to both Regions with one command each, and destroying both leaves no resource with the project tag in either Region | `cdk deploy DrSyd` and `cdk deploy DrMel` succeed. After destroy: `for R in ap-southeast-2 ap-southeast-4 us-east-1; do aws resourcegroupstaggingapi get-resources --region $R --tag-filters Key=Project,Values=saa-d2-p3 --query 'ResourceTagMappingList[].ResourceARN'; done` prints `[]` three times |

---

## 6. Cost and teardown

### Expected spend
The guide expects "well under a few US dollars for the build and the drills if you tear down the same week". Left running, the standby costs mainly storage and replication, and the Route 53 health check and hosted zone are the largest fixed items. The 25% cap is a requirement, so compute the real ratio (Milestone 10).

### Cost traps
| Trap | Why | Guard |
|---|---|---|
| Hosted zone and fast-interval health check | Bill monthly until deleted, fast interval costs more | Delete at teardown |
| Global table replicated writes | Each write bills in both Regions | Keep drills short |
| S3 CRR requests and inter-Region transfer, RTC per-GB fee | Per request and GB | RTC off by default |
| Secret replica | Billed as a secret in each Region | Delete at teardown |
| AWS Backup recovery points, including the copy | Per GB-month, locked vault blocks deletion | Governance mode, remove lock first |
| API Gateway throttle in Melbourne is 2,500 rps, Lambda concurrency may be small | Load tests throttle early | Milestones 3 and 9 |
| Opt-in Region | Enabling costs nothing, SCPs may block it | Allow list `ap-southeast-4` |
| Corruption drill | Real deletes | Synthetic data only |

### Full teardown (order matters)
**Console path:**
1. **Lambda (Sydney) →** confirm reserved concurrency is not 0.
2. **Route 53 → Hosted zones → dr.<domain> →** delete both `invoices` records, then the hosted zone. **Health checks →** delete `saa-d2-p3-sydney-api`. **CloudWatch (N. Virginia) →** delete `saa-d2-p3-sydney-unhealthy` and the SNS topic.
3. **API Gateway (both Regions) → Custom domain names →** delete `invoices.<DOMAIN>`. **APIs →** delete `saa-d2-p3-api`. **Certificate Manager (both Regions) →** delete the certificates. Remove the ACM validation CNAME from the zone before deleting it.
4. **AWS Backup (Melbourne) → Backup vaults → saa-d2-p3-mel-vault → Delete vault lock** (governance mode, you need `backup:DeleteBackupVaultLockConfiguration`), delete every recovery point, delete the vault. **AWS Backup (Sydney) →** delete the plan's selection and plan, recovery points, `saa-d2-p3-syd-vault`.
5. **S3 (Sydney) → saa-d2-p3-pdf-syd-<ACCOUNT_ID> → Management → Replication rules →** delete `to-melbourne`. For each bucket **Empty** (all versions and delete markers) then **Delete**.
6. **DynamoDB (Sydney) → saa-d2-p3-invoices → Global tables →** delete the Melbourne replica, wait, then delete the table. Delete any leftover restore tables.
7. **Secrets Manager (Sydney) → saa-d2-p3/signing-key → Replicate secret →** remove the Melbourne replica, then **Delete secret** (choose the shortest recovery window of 7 days, or use the CLI with force delete).
8. **Lambda (both Regions) →** delete `saa-d2-p3-invoices`. **CloudWatch (both Regions) →** delete the replication lag alarms and log groups. **IAM →** delete `saa-d2-p3-*` roles.
9. Optional: **CloudFormation (Melbourne) →** delete the `CDKToolkit` stack (empty its asset bucket first). Optionally disable the Melbourne Region.

**CLI path:**
```bash
aws lambda delete-function-concurrency --region $SYD --function-name $P-invoices 2>/dev/null
aws route53 change-resource-record-sets --hosted-zone-id $ZONE --change-batch "{\"Changes\":[
 {\"Action\":\"DELETE\",\"ResourceRecordSet\":{\"Name\":\"invoices.$DOMAIN\",\"Type\":\"CNAME\",\"SetIdentifier\":\"primary\",\"Failover\":\"PRIMARY\",\"TTL\":30,\"ResourceRecords\":[{\"Value\":\"$APIHOST_apsoutheast2\"}],\"HealthCheckId\":\"$HC\"}},
 {\"Action\":\"DELETE\",\"ResourceRecordSet\":{\"Name\":\"invoices.$DOMAIN\",\"Type\":\"CNAME\",\"SetIdentifier\":\"secondary\",\"Failover\":\"SECONDARY\",\"TTL\":30,\"ResourceRecords\":[{\"Value\":\"$APIHOST_apsoutheast4\"}]}}]}"
aws route53 delete-health-check --health-check-id $HC
# delete the ACM validation CNAMEs from the zone, then: aws route53 delete-hosted-zone --id $ZONE
aws cloudwatch delete-alarms --region us-east-1 --alarm-names $P-sydney-unhealthy
for R in $SYD $MEL; do
  aws apigatewayv2 delete-domain-name --region $R --domain-name invoices.$DOMAIN
  K=$(echo $R | tr -d '-'); eval API=\$API_$K CERT=\$CERT_$K
  aws apigatewayv2 delete-api --region $R --api-id $API; aws acm delete-certificate --region $R --certificate-arn $CERT
  aws lambda delete-function --region $R --function-name $P-invoices
done
aws backup delete-backup-vault-lock-configuration --region $MEL --backup-vault-name $P-mel-vault
for V in "$MEL $P-mel-vault" "$SYD $P-syd-vault"; do set -- $V
  for rp in $(aws backup list-recovery-points-by-backup-vault --region $1 --backup-vault-name $2 --query 'RecoveryPoints[].RecoveryPointArn' --output text); do
    aws backup delete-recovery-point --region $1 --backup-vault-name $2 --recovery-point-arn $rp; done
  aws backup delete-backup-vault --region $1 --backup-vault-name $2
done
SEL=$(aws backup list-backup-selections --region $SYD --backup-plan-id $PLAN --query 'BackupSelectionsList[0].SelectionId' --output text)
aws backup delete-backup-selection --region $SYD --backup-plan-id $PLAN --selection-id $SEL; aws backup delete-backup-plan --region $SYD --backup-plan-id $PLAN
aws s3api delete-bucket-replication --bucket $B_SYD
for B in "$SYD $B_SYD" "$MEL $B_MEL"; do set -- $B; python - "$1" "$2" <<'EOF'
import sys, boto3
r, b = sys.argv[1:]
boto3.resource("s3", region_name=r).Bucket(b).object_versions.delete()
boto3.client("s3", region_name=r).delete_bucket(Bucket=b)
EOF
done
aws dynamodb update-table --region $SYD --table-name $P-invoices --replica-updates "Delete={RegionName=$MEL}"
until [ -z "$(aws dynamodb describe-table --region $SYD --table-name $P-invoices --query 'Table.Replicas[].RegionName' --output text)" ]; do sleep 15; done
aws dynamodb delete-table --region $SYD --table-name $P-invoices
aws secretsmanager remove-regions-from-replication --region $SYD --secret-id $P/signing-key --remove-replica-regions $MEL
aws secretsmanager delete-secret --region $SYD --secret-id $P/signing-key --force-delete-without-recovery
# then IAM roles saa-d2-p3-*, log groups, CloudWatch alarms, and `cdk destroy DrSyd DrMel` if CDK created any of the above
```
Dedicated warning: removing the vault lock needs a principal allowed to call `DeleteBackupVaultLockConfiguration`. If the lock were compliance mode and its cooling-off period had passed, the vault could not be deleted by anyone until its recovery points expire.

**Verify:**
```bash
for R in ap-southeast-2 ap-southeast-4 us-east-1; do
  aws resourcegroupstaggingapi get-resources --region $R --tag-filters Key=Project,Values=saa-d2-p3 --query 'ResourceTagMappingList[].ResourceARN'
done
python tools/tag_finder.py --tag Project=saa-d2-p3          # Domain 1 Lab 0.3, scans all enabled Regions
aws route53 list-hosted-zones --query "HostedZones[?contains(Name,'${DOMAIN%%.*}')].Name"
```
Expected: `[]` three times, an empty report, and no hosted zone left.

### After every session checklist
- [ ] Reserved concurrency on the Sydney function is restored.
- [ ] No restore-test tables or temporary tables remain in either Region.
- [ ] Health check and hosted zone kept only if you need them tomorrow.
- [ ] No load script is still running against either API.
- [ ] Tag finder clean in `ap-southeast-2`, `ap-southeast-4`, and `us-east-1`.

---

## 7. Exam tie-in

### When to choose each service over its nearest alternative
| Service | Choose it when | Nearest alternative and the deciding difference |
|---|---|---|
| DynamoDB global tables (MREC) | Multi-active, seconds of lag, no promotion step | Aurora Global Database for relational data (RPO seconds, RTO minutes, secondary must run an instance). Cross-Region RDS read replica for cheap pilot light with manual promotion |
| S3 Cross-Region Replication | Replicate objects to another Region for DR or latency | Same-Region Replication for compliance in one Region. Multi-Region Access Points for one global endpoint with failover controls |
| S3 Replication Time Control | You need a 15 minute SLA on replication | Plain CRR (typically fast, no SLA) |
| Secrets Manager replica | The standby must read the same secret with no manual copy | Parameter Store per Region (cheaper, no rotation, you copy it) |
| Route 53 failover with health check | Cheap automatic failover of an endpoint | Global Accelerator (no DNS caching, fixed IPs, ALB or NLB endpoints), ARC routing controls (human-controlled, safety rules, per-hour fee) |
| CloudFront origin group | Per-request failover for GET, HEAD, OPTIONS | Route 53 failover for any method |
| Warm standby | RTO in minutes at moderate cost | Pilot light (cheaper, tens of minutes), backup and restore (cheapest, hours), active-active (near zero, most expensive) |
| PITR | Undo corruption to the second inside the window | AWS Backup copy for a separate, locked, cross-Region or cross-account copy |
| Backup Vault Lock governance mode | Protect backups, privileged users may adjust | Compliance mode: nobody can shorten or delete, even root, after the cooling-off period |
| Service Quotas and capacity reservations | Raise limits before the DR Region needs them | On-Demand Capacity Reservation guarantees EC2 capacity, a quota increase does not |

### Exam-style scenarios this project makes concrete
1. "The company needs a DR solution with an RPO of one minute and an RTO of 15 minutes at the lowest cost." Warm standby on serverless with global tables (Milestones 1, 4, 7).
2. "A ransomware attack deleted data from the primary Region and replicated to the secondary." Locked vault copy and PITR, not replication (Milestone 8).
3. "The application must remain available if an entire AWS Region fails." Route 53 failover with a health check, data already in the standby Region (Milestone 6, 7).
4. "The DR environment failed to scale during failover with throttling errors." Quotas never raised in the standby Region (Milestones 3, 9).
5. "Failover must happen in seconds and clients use fixed IP addresses." Global Accelerator, not DNS, and why it cannot front API Gateway directly (design discussion in Milestone 6).

---

## 8. Risks and unverified items

| # | Item | Status and handling |
|---|---|---|
| R1 | **`InvokedViaFunctionUrl` permission in Lab 2.2** is flagged by the guide as something newer accounts need. The AWS docs say new function URLs from October 2025 require both `lambda:InvokeFunctionUrl` and `lambda:InvokeFunction`, and the current CLI and Boto3 `add-permission` accept `--invoked-via-function-url`. Whether your specific account needs the second statement was not tested. | This plan does not use function URLs (default is API Gateway). If you add a Function URL smoke test, add both permissions and test. |
| R2 | **Quoted failover timings are from the guide, not measured.** "About two minutes" (guide narration) versus `10 s x 2 + 30 s = 50 s` best case (guide formula and this plan's arithmetic). Global table replication "usually within about a second" and Aurora "RPO in seconds" are guide figures. | The game days measure the real numbers. Report measured values only. |
| R3 | Quota codes in the quota script come from the guide, which says to confirm each in Service Quotas if a lookup fails. | Confirm before relying on them |
| R4 | Whether a Lambda throttle (reserved concurrency 0) reaches the client as 429 or 500 through an HTTP API was not verified. It affects the CloudFront variant's failover status codes and how GD3 shows throttling. | Observe in Game days 1 and 3 and adjust |
| R5 | The `ReplicationLatency` dimension names (`TableName`, `ReceivingRegion`) and which Region emits the metric are from memory of the metric's behavior, the docs I read confirm only that it is emitted per source and destination pair. | Run `aws cloudwatch list-metrics --namespace AWS/DynamoDB --metric-name ReplicationLatency` once data exists and correct the alarm |
| R6 | A Route 53 alias record's TTL is not configurable (Route 53 uses the target's TTL). The plan uses CNAME records so the stated 30 second TTL holds. The guide's Lab 2.2 uses TTL 20, this project says 30. | CNAME, 30 seconds. Confirm the CNAME-to-API-Gateway-custom-domain pattern works as expected in Milestone 6 |
| R7 | **Game day 1's failure leaves Sydney's data layer running,** so replication continues and the measured RPO is near zero. A real Region loss could lose writes up to the replication lag. | Report both the measured count and the p99 replication lag |
| R8 | **The workshop says failover is automatic and a person confirms failback.** Route 53 failover records flip back automatically when the health check recovers, so a person only controls when Sydney is repaired. | Plan uses a runbook gate (decision D7). ARC routing control is the real human-controlled switch (stretch) |
| R9 | A deep health check (`/health/deep` reading the table) risks a false failover if the data layer blips. The chapter warns about this for load balancer checks. | Accepted for the Region-level check as the guide specifies. Failure threshold 2 and the Region switch are discussed in the report |
| R10 | Whether a DynamoDB point-in-time restore carries the global secondary index and how a restored table interacts with global tables was not verified. | Check the restored table's indexes and replicas in Game day 2 |
| R11 | S3 Replication Time Control availability in Melbourne was not confirmed in the docs I could reach. | Verify in the S3 console before enabling, or leave off |
| R12 | Prices (Route 53 health check, S3 RTC per GB, DynamoDB replicated writes, Backup, secrets) are not quoted. | Look up Sydney and Melbourne prices in Milestone 1 |
| R13 | The local resolver in WSL may cache DNS beyond the TTL, which inflates the measured RTO. | Query Route 53 directly with `test-dns-answer` as a second clock and note both |
| R14 | The guide leaves Melbourne's DynamoDB global table support, AWS Backup features, and Vault Lock availability as assumptions from its "services available in Melbourne" list. | Confirm in each console on first use |

---

## 9. Files this plan will create when approved

`dr-melbourne/` with `pyproject.toml`, `.python-version`, `uv.lock`, `.gitignore` (includes `infra/state.env`), `README.md`, `src/invoices/` (handler, config), `infra/` (CDK app with `DrStack`, `DnsStack`, `scripts/deploy_region.sh`, `state.env` untracked), `tools/` (probe, writer, watch_mel, gd1_report, replication_lag, s3_lag, delete_invoices, reinsert, load, quota_compare, seed_sentinel, tag_finder copy), `runbook/` (objectives, quotas, replication-baseline, restore-test, gd1 to gd3, failover, report), `tests/` only if you answer yes to D9.
