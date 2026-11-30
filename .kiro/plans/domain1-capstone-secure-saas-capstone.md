# Plan: Domain 1 capstone: A secure SaaS starter (one product that combines the three workshops)

**Status:** Draft, awaiting user approval. Nothing in this plan has been built. No AWS resource, project folder, or commit exists yet.

## The goal in plain English

**What you are building:** Imagine a small software company that sells an online service to business customers. Customers sign in, raise support tickets and store their documents. You will build it as one product that joins the three earlier projects. It runs in a locked-down production account with its own guardrails, uses the hardened ticket site, and keeps documents in the encrypted vault with a backup copy in Melbourne. Everything is recorded in a separate security account.

**Why it is worth building:** Each earlier project was safe on its own, but real products fail where controls meet. A rule that is fine alone can block copying files to the backup Region. Without a joined-up build, you find such clashes during an outage.

**What you will have at the end:**
- Sign in as one customer and fail to read another customer's document.
- Try to leave the organization or switch off logging from the production account, even as administrator, and be refused.
- See findings from every account in one security view.
- Disable the encryption key and watch uploads and downloads stop while the site stays up.

**What you will learn for the exam:** You will practise the "best option under constraints" questions that mix several controls, such as access, network, encryption and recovery.

| Item | Value |
|---|---|
| Source of truth | `docs/domain/saa-c03-domain1-study-guide.html#project-map`, section "Optional capstone: a secure SaaS starter" |
| Exam domain and tasks | Domain 1 (Design Secure Architectures), Tasks 1.1, 1.2, 1.3 combined. Not a new skill: it shows the three workshops compose |
| Skills covered | All the skills the three workshops practice (1.1.1 to 1.1.5 from Project 1, 1.2.1 to 1.2.3 from Project 2, 1.3.1 to 1.3.7 from Project 3), plus the cross-project design questions the map raises. 1.1.6 stays a decision, 1.2.4 stays a reading gap |
| Project folder (created only after approval) | `secure-saas-capstone/` |
| Region | `ap-southeast-2` for the workload and the security tooling. **`ap-southeast-4` (Melbourne) for the disaster-recovery copies only** (replica bucket, KMS replica key, locked backup vault), exactly as in Project 3. Every Melbourne step is marked **REGION: ap-southeast-4**. `us-east-1` appears only if you take the optional ACM or CloudFront route |
| Prerequisite reading | The three workshops and the chapters they list. Re-read: [multi-account](docs/domain/saa-c03-domain1-study-guide.html#t11-multi-account), [resource policies](docs/domain/saa-c03-domain1-study-guide.html#t11-resource-policies), [VPC endpoints](docs/domain/saa-c03-domain1-study-guide.html#t12-endpoints), [security services](docs/domain/saa-c03-domain1-study-guide.html#t12-security-services), [key policies](docs/domain/saa-c03-domain1-study-guide.html#t13-key-policies), [backups and replication](docs/domain/saa-c03-domain1-study-guide.html#t13-backup-replication) |
| Earlier projects whose modules get COPIED (never imported) | From Project 1: `src/access_auditor/` (the auditor, unchanged). From Project 2: `src/tickets_api/auth.py` (offline token verification), `src/tickets_api/db.py` (`RotatingCredentials`), the CDK network, data, auth, and service stacks. From Project 3: `src/docvault/vault.py` logic (presign, field encryption, recorder), the key, bucket, backup, and replication definitions. Each is copied into `secure-saas-capstone/` as local code. If you copy the same module a third time, that is the moment to consider a shared package, and not before |
| Preconditions | Projects 1, 2, and 3 built and understood (you can tear their stacks down first, but the organization, Identity Center, and the Security account from Project 1 must exist) |
| Tooling | AWS CLI v2, Docker with buildx (arm64), Python 3.13, `uv`, Node.js for CDK, Session Manager plugin. WSL2: `source .venv/bin/activate` in the project folder |

> **Guide gap, stated up front.** The project map defines the capstone as an idea, a diagram, three design questions, and a rule to copy modules. It does **not** define milestones, a definition of done, or a milestone list for quality and failure tests. The milestones, checks, and decisions in this plan are derived from that idea and from the three workshops, and are marked as derived. Nothing here contradicts the map.

---

## 1. Goal and scope

### Technical inventory (reference, skip on first read)
The numbered list below is the reference inventory. The milestones explain each piece.

1. **Management account** (from Project 1): Organizations, OUs, SCPs, IAM Identity Center. Runs no workload.
2. **Prod workload account** `saa-d1-prod` in the **Prod OU**: WAF, internet-facing ALB, FastAPI on Fargate in private subnets, RDS PostgreSQL in isolated subnets, Cognito, VPC endpoints, an S3 vault (SSE-KMS multi-Region key, Object Lock), DynamoDB metadata.
3. **Security account** (from Project 1): the log archive bucket, GuardDuty and Security Hub delegated administrator, the access auditor.
4. **Disaster-recovery copies in Melbourne**: S3 Cross-Region Replication replica, KMS replica key, locked AWS Backup vault.
5. **One audit trail and one findings view**: the organization trail records the Prod account's API calls and vault data events into the Security account, and GuardDuty and Security Hub findings from every account collect in the Security account.

### Out of scope
| Not in scope | Why |
|---|---|
| Multi-Region failover, pilot light, auto scaling, Multi-AZ RDS | Domain 2. The map says the capstone's multi-Region design leads into Domain 2, so Domain 1 only needs the security controls to work end to end |
| VPN and Direct Connect | Skill 1.2.4 is not practiced by any workshop |
| Hands-on directory federation | Skill 1.1.6 stays a decision note |
| Compliance mode for Object Lock and Vault Lock | Irreversible. Governance mode only |
| Security Hub third-party integrations, Inspector, Detective | Not needed for the security controls here |
| Control Tower landing zone | Reading only (Project 1) |

### Assumptions
- Project 1 is built: organization with Security, Workloads (Dev, Prod), and Sandbox OUs, Identity Center, the guardrail and Region deny SCPs (Region list `ap-southeast-2`, `us-east-1`, `ap-southeast-4`), the organization trail `saa-d1-org-trail`, and the auditor with its StackSet.
- The capstone runs every hourly resource of Projects 2 and 3 at once, so it has its **own AWS Budget** and is deployed in short sessions, with the workload stacks destroyed when you stop.
- Test data is synthetic. Tags: `Project=saa-d1`, `Workshop=cap`.
- Today is 30 Nov 2026. Prices are read from AWS pages on the day.

---

## 2. Open decisions for you

| # | Decision | Options (one-line trade-off) | Default |
|---|---|---|---|
| D1 | Compute and hosting | **ECS on Fargate** (as in the map diagram and Project 2) / EC2 Auto Scaling group (patching, host agents) / ECS on EC2 / EKS (hourly cluster fee) / Lambda with Web Adapter (needs VPC attachment, RDS Proxy) / ECS Express Mode (hides the networking, comparison only). App Runner is closed to new customers since 30 Apr 2026 | Fargate, ARM64 |
| D2 | IaC | **AWS CDK Python, one stack per account and Region** (network, data, auth, service, dr, security) / Terraform (state file you must protect) / CloudFormation + StackSets / SAM (only the Lambda pieces) / console and CLI scripts (first pass per milestone, then code) | CDK Python |
| D3 | Interface | **FastAPI behind the ALB, Cognito JWT** / API Gateway REST + Cognito authorizer + Lambda in the VPC | FastAPI + ALB |
| D4 | Download path (the map's first design question) | **A. Separate signer role.** The app task role is pinned to the S3 VPC endpoint (`aws:SourceVpce` deny for that role), and presigned URLs are signed by a second role the app assumes (needs an STS interface endpoint). Requests made through a presigned URL are authorized as the signer, so the deny does not hit customers. / **B. Proxy downloads through the app.** Customers never touch S3, the VPC condition can be blanket, but app bandwidth, latency, and cost go up and the "documents bypass the app" benefit is lost. / **C. Keep presigned URLs signed by the app role and drop the VPC condition.** Simplest, weakest. Also valid for a first pass | A |
| D5 | Tenant ID in the KMS encryption context (the map's second design question) | **Yes: field encryption context becomes `purpose`, `tenant_id`, `doc_id`** (CloudTrail shows which tenant each decrypt was for, a ciphertext cannot be replayed into another tenant) / No: keep Project 3's `purpose`, `client_id`, `doc_id` | Yes |
| D6 | Region deny list (the map's third design question) | **Keep the list at `ap-southeast-2`, `ap-southeast-4`, `us-east-1` and prove replication works under it, then remove `ap-southeast-4` on purpose to see what breaks** / widen the list (less safe) | Keep, test removal |
| D7 | Findings service | **AWS Security Hub (current, resource-based pricing, 30-day free trial per account and Region)** / Security Hub CSPM (older, per-check and per-finding pricing) | Security Hub |
| D8 | Where Prod lives | **New `saa-d1-prod` account in the Prod OU** / single-account fallback (deploy into the Dev account, losing management, workload, and security separation) | New Prod account |
| D9 | Include the Melbourne DR stack | **Yes** (matches the map diagram) / No (drop CRR and the Melbourne vault, saves one key and one bucket) | Yes |
| D10 | Unit tests | Do you want unit tests? Reuse the tests of the copied modules and add tests for the tenant context and the signer role path. If you say no, none are written | **Not assumed. Please answer yes or no** |

---

## 3. Architecture

```mermaid
flowchart LR
  subgraph MGMT["Management account"]
    ORG["Organizations: OUs + SCPs"]
    IDC["IAM Identity Center"]
  end
  subgraph WL["Prod workload account (Prod OU)"]
    WAF["AWS WAF"] --> ALB["Internet-facing ALB"]
    ALB --> APP["FastAPI on Fargate, private subnets"]
    APP --> DB["RDS PostgreSQL, isolated subnets"]
    APP -->|"VPC endpoints"| VAULT["S3 vault: SSE-KMS + Object Lock"]
    APP --> META["DynamoDB metadata"]
    COG["Cognito user pool"] --- APP
  end
  subgraph SEC["Security account"]
    LOGS["Log archive bucket"]
    HUB["Security Hub + GuardDuty admin"]
  end
  CUST["Customer browser"] --> WAF
  CUST -->|"presigned URL"| VAULT
  ORG -.->|"guardrails"| WL
  IDC -.->|"permission sets"| WL
  WL -->|"organization trail"| LOGS
  WL -->|"findings"| HUB
  VAULT -->|"CRR"| MEL["Melbourne replica bucket"]
  META -->|"AWS Backup copy"| BKP["Melbourne locked vault"]
```

### Data path in plain English
A customer signs in to Cognito (password and TOTP MFA) and calls the ALB with a bearer token. AWS WAF inspects the request first (rate limit, Core rule set, SQL database rule group). The ALB forwards to Fargate tasks in the app subnets (`sg-app` accepts 8000 only from `sg-alb`). FastAPI verifies the access token offline, takes the **tenant** from the token's claims, and for ticket data reads the RDS-managed secret from Secrets Manager (through an interface endpoint) and connects over TLS with `verify-full` to RDS in the isolated data subnets. For documents the app writes metadata to DynamoDB (through the DynamoDB gateway endpoint), encrypts the free-text note with KMS (through the `kms` interface endpoint) using an encryption context that carries the tenant, and returns a presigned S3 URL. The customer's browser then uploads or downloads **directly** to S3 over the internet with that URL: the document never passes through the app. S3 encrypts with the multi-Region key under a bucket policy that forces TLS and the right key, Object Lock stamps the retention date, and replication copies the version to Melbourne.

Everything is recorded centrally. The organization trail owned by the management account writes every API call in the Prod account, plus S3 data events on the vault bucket, into the log archive bucket in the Security account. GuardDuty runs in every account, and the Security account is the delegated administrator for GuardDuty and Security Hub, so one place shows findings from every account. The Project 1 SCPs apply to Prod because it sits under the Workloads OU, and the auditor role is installed in Prod automatically by the Project 1 StackSet.

### How the three workshops compose, and what changes when they meet
| Interaction | Effect | Where handled |
|---|---|---|
| Project 2's S3 gateway endpoint policy allows only the ECR layer bucket | The app also needs the vault bucket through that endpoint, so the policy must be widened to the vault ARN | C3 |
| Project 3's Lambda ran outside a VPC | The app now runs in private subnets, so KMS, STS, and DynamoDB each need an endpoint, and `sg-app` needs egress to them | C3 |
| Project 3's bucket policy can require `aws:SourceVpce` | Presigned URLs are authorized as the signer, so a blanket VPC condition breaks customers | C4 (decision D4) |
| Project 1's guardrail denies `PutEventSelectors`, `UpdateTrail`, `DeleteDetector` in member accounts | The vault data events must be added to the org trail from the management account, and GuardDuty is suspended with `update-detector --no-enable`, not deleted | C5, teardown |
| Project 1's Region deny allows Melbourne | Replication and the locked backup vault work. Removing it on purpose is a failure test | C9 |

---

## 4. Conventions used by every checklist

```bash
cd ~/Learning/aws/aws-saa-c03/secure-saas-capstone              # exists only after approval
source .venv/bin/activate                                       # WSL2, after uv sync
export R1=ap-southeast-2 R2=ap-southeast-4 AWS_REGION=ap-southeast-2 AWS_DEFAULT_REGION=ap-southeast-2
export ME=<yourname> P=saa-d1-cap
export MGMT_ID=<from Project 1> SEC_ID=<from Project 1>          # read with: aws organizations list-accounts (never typed from memory)
# Profiles (Identity Center, from Project 1): saa-d1-mgmt, saa-d1-sec (Admin in Security), saa-d1-prod-admin (Admin in Prod, created in C1)
```
All IDs are captured with `--query ... --output text` into shell variables. Account IDs appear only as `$MGMT_ID`, `$SEC_ID`, `$PROD_ID`.

---

## 5. Milestones (derived, in build order, something works after each)

Where a step is identical to a Project 2 or Project 3 step, this plan names that step and lists only what differs, then gives the **Console path** and **CLI path** in short form. All steps are first done by hand or with the copied CDK stacks (decision D2), and the stacks are what you `cdk destroy` each session.

### Milestone C1: Create the Prod account, its access, and a capstone budget

**Skills:** 1.1.2, 1.1.3, 1.1.4. **Cost:** none for the account. The budget protects the rest.

#### Why this matters
A multi-account design only pays off when the workload really lives in its own account. If the capstone runs in Dev next to experiments, an SCP, a trail, or a quota that was written for "production" protects nothing. The Prod account also proves that the Project 1 foundation scales to a new account without manual work: the guardrails, the Region deny, the organization trail, and the auditor role should all arrive by themselves.

#### How it works
```
create-account (management) -> move into Prod OU (under Workloads)
   inherits: guardrail SCP (root), Region deny SCP (Workloads), organization trail (all accounts)
   StackSet auto-deployment (target = organization root) installs SaaD1AccessAuditor in the new account
Identity Center: assign Admins -> Admin permission set on Prod (and Auditors -> ReadOnly)
```

#### What changes
| File | What changes |
|---|---|
| `secure-saas-capstone/` | New folder from the repo template (`pyproject.toml`, `src/`, `tests/`, `infra/`, `scripts/`, `policies/`, `README.md`, `.gitignore`). `uv init`, `uv add fastapi uvicorn "sqlalchemy>=2" "psycopg[binary]" boto3 "pyjwt[crypto]" httpx` |
| `README.md` | Decision log (three-line summaries per workshop and the answers to D4 to D6) |
| `policies/budget*.json` | Capstone budget |

#### Implementation checklist
1. [ ] **Create `saa-d1-prod` and move it to the Prod OU.**
   - **Console path:** management account, **AWS Organizations → AWS accounts → Add an AWS account → Create an AWS account**: name `saa-d1-prod`, email `you+saa-d1-prod@yourdomain`, role `OrganizationAccountAccessRole`, tag `Project=saa-d1`. Then tick it **→ Actions → Move →** the Prod OU.
   - **CLI path:**
     ```bash
     aws organizations create-account --email "$EMAIL_USER+saa-d1-prod@$EMAIL_DOMAIN" --account-name saa-d1-prod --role-name OrganizationAccountAccessRole --tags Key=Project,Value=saa-d1 --profile saa-d1-mgmt
     export PROD_ID=$(aws organizations list-accounts --query "Accounts[?Name=='saa-d1-prod'].Id" --output text --profile saa-d1-mgmt)
     export ROOT_ID=$(aws organizations list-roots --query 'Roots[0].Id' --output text --profile saa-d1-mgmt)
     WL_OU=$(aws organizations list-organizational-units-for-parent --parent-id $ROOT_ID --query "OrganizationalUnits[?Name=='Workloads'].Id" --output text --profile saa-d1-mgmt)
     PROD_OU=$(aws organizations list-organizational-units-for-parent --parent-id $WL_OU --query "OrganizationalUnits[?Name=='Prod'].Id" --output text --profile saa-d1-mgmt)
     aws organizations move-account --account-id $PROD_ID --source-parent-id $ROOT_ID --destination-parent-id $PROD_OU --profile saa-d1-mgmt
     ```
2. [ ] **Assign Identity Center access to Prod** (Admins with Admin, Auditors with ReadOnly), then add profile `saa-d1-prod-admin`.
   - **Console path:** **IAM Identity Center → AWS accounts →** tick `saa-d1-prod` **→ Assign users or groups →** group, permission set **→ Submit**.
   - **CLI path:**
     ```bash
     aws sso-admin create-account-assignment --instance-arn $IDC_ARN --target-id $PROD_ID --target-type AWS_ACCOUNT --permission-set-arn $ADMIN_PS --principal-type GROUP --principal-id $ADMINS_ID --profile saa-d1-mgmt
     aws sso-admin create-account-assignment --instance-arn $IDC_ARN --target-id $PROD_ID --target-type AWS_ACCOUNT --permission-set-arn $RO_PS --principal-type GROUP --principal-id $AUDITORS_ID --profile saa-d1-mgmt
     aws configure sso --profile saa-d1-prod-admin
     ```
3. [ ] **Bootstrap CDK in the Prod account (both Regions) and create a capstone budget.** **REGION: ap-southeast-4** for the second bootstrap.
   - **Console path:** none for bootstrap (it deploys the `CDKToolkit` stack). Budget: **Billing and Cost Management → Budgets → Create budget** (see Project 1 milestone 1 step 5), name `saa-d1-capstone`, amount your choice (suggested USD 30), alert at 80 percent actual.
   - **CLI path:**
     ```bash
     npx cdk bootstrap aws://$PROD_ID/$R1 --profile saa-d1-prod-admin
     npx cdk bootstrap aws://$PROD_ID/$R2 --profile saa-d1-prod-admin      # REGION: ap-southeast-4
     aws budgets create-budget --account-id $MGMT_ID --budget '{"BudgetName":"saa-d1-capstone","BudgetLimit":{"Amount":"30","Unit":"USD"},"TimeUnit":"MONTHLY","BudgetType":"COST","CostFilters":{"LinkedAccount":["'$PROD_ID'"]}}' --notifications-with-subscribers file://policies/budget-notifications.json --profile saa-d1-mgmt
     ```
4. [ ] **Verify inheritance.**
   ```bash
   aws organizations list-policies-for-target --target-id $PROD_OU --filter SERVICE_CONTROL_POLICY --query 'Policies[].Name' --profile saa-d1-mgmt     # Region deny attached at Workloads is inherited, not listed here
   aws ec2 describe-instances --region us-west-2 --profile saa-d1-prod-admin                                  # explicit deny in a service control policy
   aws cloudformation list-stack-instances --stack-set-name saa-d1-auditor-role --query "Summaries[?Account=='$PROD_ID'].Status" --profile saa-d1-mgmt   # CURRENT within minutes
   ```

**Cost trap / teardown:** the account is free. Closing it later counts against the 10-account quota for 90 days.

---

### Milestone C2: Make the Security account the findings administrator

**Skills:** 1.2.3 (GuardDuty), the Security Hub use case from Task 1.2. **Cost:** GuardDuty after a 30-day trial per account and Region, Security Hub after a 30-day free trial per account and Region, billed by resources monitored.

#### Why this matters
A finding that sits in the account that was compromised can be deleted by the attacker. A GuardDuty detector in Prod that nobody looks at is a smoke alarm in an empty building. Delegating administration to the Security account means findings from every account arrive in a place the workload accounts cannot edit.

#### How it works
```
Management account: designate the Security account as delegated administrator (GuardDuty, Security Hub)
Security account:   enable the service for itself, then auto-enable for all member accounts (new ones too)
Prod account:       gets a detector and a Security Hub membership automatically
Findings generated in Prod -> visible in the Security account's console, CLI, and API
```
Security Hub (current) has a delegated-administrator step done from the management account, a step that enables it in the delegated administrator account, and a step that creates a policy enabling it in member accounts. If you already set a delegated administrator for Security Hub CSPM, that account is used automatically.

#### What changes
| File | What changes |
|---|---|
| `infra/stacks/security.py` | Optional CDK for the Security account (`CfnDetector`, org configuration). Delegated-administrator registration stays a management-account step |
| `README.md` | Decision D7 |

#### Implementation checklist
1. [ ] **GuardDuty: delegate and auto-enable.**
   - **Console path:** management account **GuardDuty → Settings → Delegated administrator → enter the Security account ID → Delegate**. Then in the Security account **GuardDuty → Accounts → Auto-enable → Enable for all accounts**.
   - **CLI path:**
     ```bash
     aws organizations enable-aws-service-access --service-principal guardduty.amazonaws.com --profile saa-d1-mgmt
     aws guardduty enable-organization-admin-account --admin-account-id $SEC_ID --profile saa-d1-mgmt
     SEC_DET=$(aws guardduty create-detector --enable --query DetectorId --output text --profile saa-d1-sec)     # skip if one already exists: list-detectors
     aws guardduty update-organization-configuration --detector-id $SEC_DET --auto-enable-organization-members ALL --profile saa-d1-sec
     aws guardduty list-members --detector-id $SEC_DET --query 'Members[].[AccountId,RelationshipStatus]' --profile saa-d1-sec
     ```
     Expected: Prod listed with `Enabled` after a few minutes (it can take up to 24 hours to apply to all members). Leave Runtime Monitoring for ECS off.
2. [ ] **Security Hub: delegate, enable, configure the organization.**
   - **Console path:** management account **Security Hub → Get started → Delegated administrator →** choose the Security account **→ Trusted access checkbox → Delegated administrator policy: Update this for me → Configure**. Then in the Security account **Security Hub → Get started → Enable Security Hub**, and from the popup **Configure my organization** to create the policy that enables it in member accounts.
   - **CLI path:** the delegated-administrator and organization-policy steps are documented as console flows. For the Security account itself:
     ```bash
     aws securityhub enable-security-hub-v2 --profile saa-d1-sec
     aws securityhub enable-organization-admin-account --admin-account-id $SEC_ID --profile saa-d1-mgmt    # CSPM-style call, see the risks table before relying on it
     ```
3. [ ] **Verify from the Security account** that a Prod finding appears. In Prod: `aws guardduty create-sample-findings --detector-id <PROD_DETECTOR> --profile saa-d1-prod-admin`. In Security: `aws guardduty list-findings --detector-id $SEC_DET --profile saa-d1-sec --max-items 5` and the Security Hub console **Findings**.

**Cost trap / teardown:** the Project 1 guardrail denies `guardduty:DeleteDetector` and `DisassociateFromAdministratorAccount`. Suspend with `aws guardduty update-detector --detector-id <ID> --no-enable`. Security Hub: disable it from the delegated administrator console when finished.

---

### Milestone C3: Network and app tier in Prod (copy Project 2)

**Skills:** 1.2.1, 1.2.2, 1.2.3, 1.1.2, 1.1.5. **Cost:** the Project 2 hourly profile plus extra endpoints.

#### Why this matters
Copying Project 2 unchanged would work until the first document request. The Project 2 app tier has no path to KMS, STS, or DynamoDB, and its S3 endpoint policy allows only the ECR layer bucket. A working service with every call private is the point of the capstone, and the missing paths show up as the same `ResourceInitializationError` and timeout failures Project 2 taught you to recognize.

#### How it works
```
Project 2 network, unchanged: VPC 10.0.0.0/16, public / app / data tiers over 2 AZs, sg-alb -> sg-app -> sg-db, data NACL, no NAT
Project 2 interface endpoints: ecr.api, ecr.dkr, logs, secretsmanager, ssmmessages
ADDED for the vault:
   gateway endpoint  dynamodb   (free; route in rt-app; sg-app needs egress 443 to the DynamoDB prefix list)
   interface endpoint kms       (field encryption with the encryption context)
   interface endpoint sts       (only with decision D4 option A: the app assumes the signer role)
S3 gateway endpoint policy: ECR layer bucket (prod-ap-southeast-2-starport-layer-bucket/*) AND the vault bucket
```
Each added interface endpoint is two more endpoint-hours per hour (two AZs). It is the cost of keeping the tier private.

#### What changes
| File | What changes |
|---|---|
| `infra/stacks/network.py`, `data.py`, `auth.py`, `service.py` | Copy from Project 2, rename resources to `saa-d1-cap-*`, deploy to the Prod account |
| `infra/stacks/network.py` | Add DynamoDB gateway endpoint, `kms` and `sts` interface endpoints, widen the S3 endpoint policy, add `sg-app` egress rules |
| `src/tickets_api/` | Copy `main.py`, `db.py`, `auth.py`, `migrate.py` from Project 2 (rename the package to `capstone_api`) |
| `Dockerfile` | Copy from Project 2 |

#### Implementation checklist
1. [ ] **Deploy network, data, and auth stacks to Prod** (Project 2 milestones 1, 3, 6 as code).
   ```bash
   cd infra && npx cdk diff NetworkStack DataStack AuthStack --profile saa-d1-prod-admin   # read the security group section first
   npx cdk deploy NetworkStack DataStack AuthStack --profile saa-d1-prod-admin
   ```
   - **Console path (to inspect what the stacks create):** **VPC → Your VPCs**, **RDS → Databases** (managed secret, encrypted, not public), **Cognito → User pools** (TOTP MFA required). To build by hand, follow Project 2 milestones 1, 3, and 6, Console path steps.
   - **CLI path (to build by hand):** the commands of Project 2 milestones 1, 3, and 6, run with `--profile saa-d1-prod-admin`.
2. [ ] **Add the three extra endpoints and widen the S3 endpoint policy.**
   - **Console path:** **VPC → Endpoints → Create endpoint**: `com.amazonaws.ap-southeast-2.dynamodb` (**Gateway**, route table `rt-app`), `com.amazonaws.ap-southeast-2.kms` and `com.amazonaws.ap-southeast-2.sts` (**Interface**, the two app subnets, **Enable DNS name**, security group `saa-d1-cap-endpoints`). **Endpoints →** the S3 endpoint **→ Policy → Edit policy**, add the vault bucket.
   - **CLI path:**
     ```bash
     aws ec2 create-vpc-endpoint --vpc-id $VPC_ID --vpc-endpoint-type Gateway --service-name com.amazonaws.$R1.dynamodb --route-table-ids $RT_APP --profile saa-d1-prod-admin
     for SVC in kms sts; do
       aws ec2 create-vpc-endpoint --vpc-id $VPC_ID --vpc-endpoint-type Interface --service-name com.amazonaws.$R1.$SVC --subnet-ids $APP_A $APP_B \
         --security-group-ids $SG_EP --private-dns-enabled --profile saa-d1-prod-admin
     done
     DDB_PL=$(aws ec2 describe-prefix-lists --filters Name=prefix-list-name,Values=com.amazonaws.$R1.dynamodb --query 'PrefixLists[0].PrefixListId' --output text --profile saa-d1-prod-admin)
     aws ec2 authorize-security-group-egress --group-id $SG_APP --ip-permissions "IpProtocol=tcp,FromPort=443,ToPort=443,PrefixListIds=[{PrefixListId=$DDB_PL}]" --profile saa-d1-prod-admin
     aws ec2 modify-vpc-endpoint --vpc-endpoint-id $S3_EP_ID --policy-document file://policies/ep-s3.json --profile saa-d1-prod-admin
     ```
     where `policies/ep-s3.json` allows `s3:GetObject` on `arn:aws:s3:::prod-ap-southeast-2-starport-layer-bucket/*` and `s3:GetObject`, `s3:PutObject`, `s3:ListBucket` on the vault bucket and its objects.
3. [ ] **Build, push, and run the service** as in Project 2 milestones 2 and 5 (ECR repo `saa-d1-cap/api`, immutable tags, ARM64, `run-task` for the migration, service with `--enable-execute-command`, ALB with the target group health check on `/healthz`, WAF with the three rules). Verify: `curl .../healthz` is `200`, `/tickets` is `401` without a token and `200` with one.

**Cost trap / teardown:** interface endpoints are billed per endpoint per AZ-hour. `cdk destroy` this stack set after every session.

---

### Milestone C4: The vault in Prod (copy Project 3) and the download-path decision

**Skills:** 1.3.2, 1.3.3, 1.3.4, 1.3.5, 1.3.6, 1.1.5. **REGION: ap-southeast-4 for the DR resources.** **Cost:** two keys, buckets, backup storage, Melbourne copies.

#### Why this matters
Project 3's vault worked because documents bypassed the API through presigned URLs. Put the API inside private subnets and add a `aws:SourceVpce` condition for safety, and customers' browsers, which reach S3 from the internet, suddenly get `AccessDenied`. The map flags this explicitly. The right answer is a deliberate decision, with a test, not a guess.

#### How it works
```
Presigned URL requests are authorized as whoever SIGNED them, not as the customer.
Option A (default):  app task role  SaaD1CapApp   -> pinned to the S3 VPC endpoint: Deny s3:* when PrincipalArn == SaaD1CapApp AND aws:SourceVpce != <vpce>
                     signer role    SaaD1CapSigner -> assumed by the app (STS endpoint), signs presigned URLs, NOT pinned
                     customer browser -> S3 over the internet with a URL signed by SaaD1CapSigner  -> allowed
Option B: proxy through the app (blanket aws:SourceVpce deny works, customers never touch S3).
Option C: no VPC condition.
Key policy: SaaD1CapApp (field encryption via kms endpoint), SaaD1CapSigner (GenerateDataKey/Decrypt via S3 for this bucket), admin role.
Field encryption context (decision D5): purpose, tenant_id, doc_id.
```

#### What changes
| File | What changes |
|---|---|
| `infra/stacks/vault.py` (Prod, Sydney) | Copy Project 3's key (`kms.CfnKey(multi_region=True)`), bucket (Object Lock governance 1 day, SSE-KMS, Bucket Key, `enforce_ssl`), DynamoDB table (KMS, PITR), lifecycle, replication, backup plan and vault lock. Rename to `saa-d1-cap-*`, bucket `saa-d1-<yourname>-cap-vault` |
| `infra/stacks/dr.py` (Prod, **ap-southeast-4**) | Copy Project 3's replica key (`kms.CfnReplicaKey`), replica bucket with Object Lock, locked backup vault |
| `policies/bucket-policy.json` | Project 3's four statements plus `DenyAppRoleOutsideVpce` (option A) |
| `policies/key-policy-*.json` | Project 3's key policy with the principal roles renamed and the field-encryption statement conditioned on `purpose`. Optionally also require the `tenant_id` key with `kms:EncryptionContextKeys` (verify the condition key behaviour in the KMS documentation before relying on it) |
| `src/capstone_api/vault.py` | Port Project 3's `vault.py` into FastAPI routes: `POST /documents`, `GET /documents/{doc_id}`; `tenant_id` comes from the verified token claim, never from the request body |
| `src/capstone_api/recorder.py` | Port the recorder handler (with the milestone 3 hardening from the Project 3 plan: conditional update, tolerant key parsing). Runs as a small Lambda triggered by the S3 event, or as an SQS consumer if you prefer to keep everything on Fargate |

#### Implementation checklist
1. [ ] **Deploy the vault and DR stacks.** The key policy must name roles that exist, so create the roles first (`SaaD1CapApp` is the ECS task role from C3, `SaaD1CapSigner`, `SaaD1CapAdmin`).
   - **Console path:** to build by hand, follow Project 3 milestones 1 (key and replica), 2 (bucket), 3 (table), 5 (replication, **REGION: ap-southeast-4** for the destination), and 6 (backup, **REGION: ap-southeast-4** for the Melbourne vault), Console path steps, renaming resources.
   - **CLI path:**
     ```bash
     cd infra && npx cdk deploy VaultStack --profile saa-d1-prod-admin
     npx cdk deploy DrStack --profile saa-d1-prod-admin                      # REGION: ap-southeast-4 (environment set in app.py)
     ```
     or run the Project 3 commands with `--profile saa-d1-prod-admin`.
2. [ ] **Create the signer role and let the app assume it** (option A).
   - **Console path:** **IAM → Roles → Create role → Custom trust policy**, trust the app task role `SaaD1CapApp`; inline policy `s3:PutObject` and `s3:GetObject` on the vault's `clients/*`; name `SaaD1CapSigner`. On `SaaD1CapApp` add inline `sts:AssumeRole` on that role.
   - **CLI path:**
     ```bash
     aws iam create-role --role-name SaaD1CapSigner --assume-role-policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Principal\":{\"AWS\":\"arn:aws:iam::$PROD_ID:role/SaaD1CapApp\"},\"Action\":[\"sts:AssumeRole\",\"sts:SetSourceIdentity\"]}]}" --profile saa-d1-prod-admin
     aws iam put-role-policy --role-name SaaD1CapSigner --policy-name presign --policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":[\"s3:PutObject\",\"s3:GetObject\"],\"Resource\":\"arn:aws:s3:::$VAULT/clients/*\"}]}" --profile saa-d1-prod-admin
     aws iam put-role-policy --role-name SaaD1CapApp --policy-name assume-signer --policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":\"sts:AssumeRole\",\"Resource\":\"arn:aws:iam::$PROD_ID:role/SaaD1CapSigner\"}]}" --profile saa-d1-prod-admin
     ```
3. [ ] **Add the VPC-pinning statement to the bucket policy** (option A).
   - **Console path:** **S3 → bucket → Permissions → Bucket policy → Edit**, add the statement, **Save changes**.
   - **CLI path:** append to `policies/bucket-policy.json` then `aws s3api put-bucket-policy --bucket $VAULT --policy file://policies/bucket-policy.json --profile saa-d1-prod-admin`, where the new statement is:
     ```json
     {"Sid":"DenyAppRoleOutsideVpce","Effect":"Deny","Principal":"*","Action":"s3:*",
      "Resource":["arn:aws:s3:::<VAULT>","arn:aws:s3:::<VAULT>/*"],
      "Condition":{"StringNotEquals":{"aws:SourceVpce":"<S3_VPCE_ID>"},"ArnEquals":{"aws:PrincipalArn":"arn:aws:iam::<PROD_ACCOUNT_ID>:role/SaaD1CapApp"}}}
     ```
4. [ ] **Port the vault routes and test both sides of the decision.**
   ```bash
   # inside the app (ECS Exec): the app role reads through the endpoint: allowed
   # from your laptop: a presigned URL signed by SaaD1CapSigner: allowed
   # from your laptop with the app role's own credentials (if you can obtain them): AccessDenied (outside the VPC endpoint)
   curl -s -X POST http://$ALB_DNS/documents -H "Authorization: Bearer $TOKEN_A" -d '{"filename":"a.pdf","content_md5":"..."}'
   ```
   Record the result for options A, B, and C in the README decision log, and why you chose one.
5. [ ] **Verify encryption, lock, replication, and backup** with the Project 3 definition-of-done commands, using `--profile saa-d1-prod-admin` (`get-bucket-encryption`, `get-object-lock-configuration`, `head-object` for `COMPLETED` and `REPLICA`, `describe-backup-vault`, `list-recovery-points-by-backup-vault --region ap-southeast-4`).

**Cost trap / teardown:** the same traps as Project 3: governance mode only, the replica key is a separate monthly fee, schedule deletion of the **replica first** (7 to 30 days), empty locked buckets with `--bypass-governance-retention` as the admin role.

---

### Milestone C5: Central logging, detection, and the auditor in Prod

**Skills:** 1.1.4, 1.3.1, 1.2.3. **Cost:** CloudTrail data events per 100,000, GuardDuty and Security Hub as above.

#### Why this matters
The map says the organization trail, GuardDuty, and Security Hub send everything to the Security account. If the vault's `GetObject` events or the Prod account's findings are not there, the "who opened this report" question and the "was the account compromised" question still have no answer in a place the workload team cannot edit.

#### How it works
```
Org trail (management account) already records Prod management events -> log archive bucket (Security account)
Add the vault data-event selector to the ORG trail from the MANAGEMENT account
   (the guardrail SCP denies PutEventSelectors in member accounts)
GuardDuty + Security Hub: Prod findings -> Security account (C2)
Auditor (Project 1): runs daily from the Security account, assumes SaaD1AccessAuditor in Prod (StackSet), reports Prod
```

#### What changes
| File | What changes |
|---|---|
| `policies/event-selectors.json` | The Project 3 advanced selector with the capstone vault bucket |
| `src/access_auditor/` | Copy of Project 1, unchanged. Add Prod's account ID nowhere: it discovers accounts through Organizations |

#### Implementation checklist
1. [ ] **Add the vault data events to the organization trail.**
   - **Console path:** management account **CloudTrail → Trails → saa-d1-org-trail → Data events → Edit →** S3, `resources.ARN` starts with `arn:aws:s3:::saa-d1-<yourname>-cap-vault/`.
   - **CLI path:** the `put-event-selectors --advanced-event-selectors` command from Project 3 milestone 7 step 1, run with `--profile saa-d1-mgmt` and the capstone bucket name (include the existing "Management events" selector in the same file, the call replaces all selectors).
2. [ ] **Run the auditor and confirm Prod is audited.** `uv run access-auditor --profile saa-d1-sec-ro --analyzer-arn $ORG_AA_ARN --out report.json` then `jq '.not_audited' report.json` must be `[]` and the report must list Prod's account.
3. [ ] **Prove the data event and the finding path.** Download a document through the API, wait about 15 minutes, read the log files (`uv run python scripts/query_data_events.py ...` from Project 3), match the time to the DynamoDB audit item, then generate a GuardDuty sample finding in Prod and see it in the Security account.

**Cost trap / teardown:** restore the org trail's original selectors at teardown.

---

### Milestone C6: Measure latency, cost per hour, and detection coverage

**Skills:** 1.2.1, 1.2.3, 1.3.2. **Cost:** a few cents of requests, plus the stack's hourly rate while you measure.

#### Why this matters
Every control added a cost: WAF latency, endpoint hours, KMS requests, Security Hub resource fees. A secure design nobody can afford to run gets bypassed. The capstone is where you see the total, and where you decide which control is worth its cost for a product.

#### How it works
```
latency:   scripts/load.py (Project 2) against /tickets and POST /documents: p50 and p95, WAF on and off, alternating runs
cost:      sum of hourly items while everything runs for one hour, read from Cost Explorer next day (tag Workshop=cap) and from the pricing pages
           (endpoints x AZs, ALB + public IPv4, RDS, Fargate, WAF per resource-hour from 1 Feb 2027, GuardDuty, Security Hub, KMS keys, Config if on)
coverage:  seed 3 known issues (public-ACL attempt, root-style API call from the guardrail test, a sample GuardDuty finding) and record which tool saw each
```

#### What changes
| File | What changes |
|---|---|
| `scripts/load.py`, `scripts/cost_model.py` | Copy from Project 2 |
| `README.md` | p50 and p95 with and without WAF, estimated hourly and monthly cost, coverage table |

#### Implementation checklist
1. [ ] **Latency.** Run the alternating WAF on/off method from Project 2 milestone 9 against `GET /tickets` and the document-URL route, `--delay 0.7` to stay under the rate rule.
2. [ ] **Cost per hour.** Next day:
   - **Console path:** **Billing and Cost Management → Cost Explorer → Filters: Tag `Workshop` = `cap`, Group by Service**.
   - **CLI path:**
     ```bash
     aws ce get-cost-and-usage --time-period Start=<YYYY-MM-DD>,End=<YYYY-MM-DD> --granularity DAILY --metrics UnblendedCost \
       --filter '{"Tags":{"Key":"Workshop","Values":["cap"]}}' --group-by Type=DIMENSION,Key=SERVICE --profile saa-d1-mgmt
     ```
   Tag-based cost data needs the `Workshop` tag activated as a cost allocation tag (**Billing → Cost allocation tags**). Record the top three lines and the break-even you would use to remove an endpoint.
3. [ ] **Coverage.** For each seeded issue, note which tool reported it (auditor, GuardDuty, Security Hub, Access Analyzer) and which did not.

---

### Milestone C7: Break it on purpose (cross-project failure tests)

**Skills:** all. **Cost:** cents. Each Reachability Analyzer analysis is charged.

#### Why this matters
The three workshops each broke their own controls. The capstone's failures are different: two controls that were correct alone now interact. A Region deny that was fine for Project 3 can block replication. A VPC condition that was fine for the app can block customers. A disabled key now stops the web tier as well.

#### How it works
| # | Test | Expected |
|---|---|---|
| 1 | Tenant A's token requests tenant B's document | App returns 403 or 404, and decrypting B's note with A's `tenant_id` in the context raises `InvalidCiphertextException` |
| 2 | Customer downloads with a presigned URL while the app role is pinned to the VPC endpoint (option A) | 200. Then temporarily make the signer role subject to the same `aws:SourceVpce` deny (the blanket version): the same request becomes `AccessDenied`, which proves the design question. Remove the extra deny afterwards |
| 3 | Remove `ap-southeast-4` from the Region deny list, upload a document | Observe replication: record whether `ReplicationStatus` goes `FAILED` or stays `COMPLETED`, and whether the Melbourne backup copy job fails. Restore the list. (Outcome not known in advance, SCP evaluation for S3-service-initiated replication is unverified) |
| 4 | `aws kms disable-key` on the primary | Upload and download fail, the DynamoDB note read fails, `/healthz` still 200. Re-enable within minutes |
| 5 | Delete the `sts` interface endpoint | The app cannot assume the signer role, document URLs fail, running tickets endpoints keep working. Recreate |
| 6 | SQL injection and rate limit (Project 2 milestone 10) | 403 from `aws-sql-database`, 403s from `rate-limit-per-ip` |
| 7 | Reachability Analyzer: internet gateway to a task, public ENI to RDS, task to RDS | `false`, `false`, `true` |
| 8 | Delete `SaaD1AccessAuditor` in Prod, run the auditor | Prod reported "not audited", SNS alert, non-zero exit. Restore via the StackSet |
| 9 | From the Prod account with Admin, `aws organizations leave-organization`, `aws cloudtrail stop-logging`, `aws ec2 describe-instances --region us-west-2` | Explicit deny in a service control policy |
| 10 | Failover read from Melbourne | Use the replica key to read a replicated object and decrypt a note from the restored Melbourne table (Project 3 milestone 10, optional step) |

#### What changes
| File | What changes |
|---|---|
| `scripts/capstone_failure_tests.sh` | New: the commands for each row with expected strings |
| `README.md` | Evidence for each test and the final decision log |

#### Implementation checklist
1. [ ] **Run tests 1 to 10** and record the exact error text. Console and CLI equivalents are those of the Project 1, 2, and 3 failure milestones (SCP denies: Project 1 milestone 10; WAF and Reachability Analyzer: Project 2 milestone 10; key disable and restores: Project 3 milestone 10). Resources created for tests (test ENIs, analysis paths, restored tables) are deleted afterwards.
2. [ ] **Test 3 detail (new).** Edit the SCP: **Console path:** **AWS Organizations → Policies → Service control policies → saa-d1-region-deny → Edit**. **CLI path:** `aws organizations update-policy --policy-id $REGION_POL --content file://policies/region-deny-no-mel.json --profile saa-d1-mgmt`, upload a document, read `aws s3api head-object ... --query ReplicationStatus`, then restore with `--content file://policies/region-deny-scp.json`.
3. [ ] **Write the three-line decision summaries** (the map's exam tip) for D4, D5, D6 and for each workshop, in the README.

---

## 6. Definition of done (derived from the map and the three workshops)

- [ ] `aws organizations list-accounts-for-parent --parent-id $PROD_OU` shows `saa-d1-prod`. From Prod with Admin, `aws ec2 describe-instances --region us-west-2` and `aws organizations leave-organization` fail with an explicit deny from a service control policy.
- [ ] `jq '.not_audited' report.json` is `[]` and the report includes Prod.
- [ ] `aws guardduty list-members --detector-id $SEC_DET --profile saa-d1-sec` shows Prod `Enabled`, and a Prod sample finding is listable from the Security account. Security Hub shows Prod as a member.
- [ ] `curl -s -o /dev/null -w "%{http_code}" http://$ALB_DNS/tickets` is `401` without a token and `200` with a Cognito access token. A SQL injection request returns `403` naming `aws-sql-database`.
- [ ] `aws ec2 describe-nat-gateways` in Prod returns no active NAT gateway. Reachability Analyzer shows `NetworkPathFound: false` from the internet gateway to a task and from a public ENI to RDS, and `true` from a task to RDS.
- [ ] `aws rds describe-db-instances` shows `StorageEncrypted` true, `PubliclyAccessible` false. A password rotation under load produces no non-2xx responses.
- [ ] A document uploaded through the app has `status` `UPLOADED` with a `version_id`, `ObjectLockMode` `GOVERNANCE`, SSE-KMS with the multi-Region key and Bucket Key, `ReplicationStatus` `COMPLETED` in Sydney and `REPLICA` in Melbourne.
- [ ] `aws backup list-recovery-points-by-backup-vault --backup-vault-name <MEL_VAULT> --region ap-southeast-4` lists a copied recovery point, and `describe-backup-vault` shows `Locked: true` with no `LockDate` (governance).
- [ ] A `GetObject` data event for a known document key appears in the Security account's log archive within about 15 minutes, and its time matches the DynamoDB audit item that names the caller.
- [ ] Tenant isolation: tenant A cannot read tenant B's document or note (test 1).
- [ ] The README contains the decision log (D4 to D6 and three lines per workshop), p50 and p95 with and without WAF, the measured hourly cost, and the evidence for each failure test.
- [ ] After teardown, `aws resourcegroupstaggingapi get-resources --tag-filters Key=Workshop,Values=cap` in both Regions returns nothing that still bills.

---

## 7. Cost and teardown

### Expected spend (estimate, measured in C6)
The capstone runs every hourly resource of Project 2 (ALB, public IPv4, RDS, two Fargate tasks, interface endpoints, WAF) and Project 3 (two KMS keys, buckets, backups, Macie only if you add it), plus three more endpoint types (`kms`, `sts`, DynamoDB gateway free), GuardDuty and Security Hub in three accounts after their trials, and CloudTrail data events. Treat it as the sum of the two workshops' hourly rates plus about four more endpoint-hours per hour. Keep sessions short, destroy the workload stacks each time, and watch the `saa-d1-capstone` budget.

### Cost traps
| Trap | Detail |
|---|---|
| Interface endpoints | Seven interface endpoints in two AZs (five from Project 2, plus `kms` and `sts`) is fourteen endpoint-hours per hour. Lever: one AZ, or delete between sessions |
| Two KMS keys + rotation | The replica is a separate key. First two rotations each add a fee. Replica deletion first |
| Security Hub and GuardDuty | 30-day trials per account and Region, then billed by resources and data analyzed. Three accounts, so three trials. Disable at the end |
| Irreversible locks | Object Lock and Vault Lock compliance modes are permanent. Governance only |
| WAF | Per web ACL and rule until 31 Jan 2027, then per protected resource-hour plus per million requests |
| Data events | Per 100,000 events. Selector names one bucket |
| NAT gateway | Still not used |

### Teardown (console and CLI)
1. **Workload stacks, every session.** `npx cdk destroy ServiceStack AuthStack DataStack NetworkStack --profile saa-d1-prod-admin` (RDS removal policy `DESTROY`, no final snapshot for the lab). Console equivalent: delete each service as in Project 2 teardown.
2. **Vault and DR, when finished.** Release legal holds, remove the replication rule, empty the buckets with `--bypass-governance-retention` as `SaaD1CapAdmin` (**REGION: ap-southeast-4** for the replica), delete vault lock configurations, recovery points, vaults, tables, then `cdk destroy VaultStack DrStack`, then schedule key deletion: **replica first**, then the primary, `--pending-window-in-days 7`.
3. **Findings.** `aws guardduty update-detector --detector-id <ID> --no-enable` in each account (the guardrail denies `DeleteDetector`). Disable Security Hub from the delegated administrator console. Optionally remove the delegated administrators.
4. **Org trail selectors.** Restore the original selectors from the management account.
5. **Prod account.** Close with `aws organizations close-account --account-id $PROD_ID` only if you will not reuse it.
6. **Verify.** `aws resourcegroupstaggingapi get-resources --tag-filters Key=Workshop,Values=cap --region ap-southeast-2` and `--region ap-southeast-4` in the Prod account.

### After every session
- [ ] `cdk destroy` of the workload stacks completed.
- [ ] `aws ec2 describe-vpc-endpoints`, `aws elbv2 describe-load-balancers`, `aws rds describe-db-instances` in Prod show nothing running.
- [ ] The KMS key is **Enabled** if the vault still exists.
- [ ] Budget alert checked.
- [ ] Nothing staged or committed. Review `git status` yourself.

---

## 8. Exam tie-in

### When to choose X over its nearest alternative

| Service | Choose it over | When |
|---|---|---|
| Separate accounts (management, workload, security) | One account with many roles | Blast-radius isolation, separate billing, and findings the workload team cannot edit. SCPs and org trail work across accounts |
| Delegated administrator | Running tools from the management account | Keep the management account empty of workloads and tooling. Security services support delegation |
| Security Hub | GuardDuty, Config, Inspector alone | One place that aggregates findings and posture from several services and accounts. GuardDuty detects threats, Config tracks resource compliance, Inspector finds vulnerabilities |
| VPC endpoint policy / `aws:SourceVpce` | Bucket policy by IP | Restrict access to traffic from a specific VPC endpoint. Presigned URLs from the internet are authorized as the signer, so the condition must target the right principal |
| Presigned URL | Proxying through the app | Offload large transfers to S3. Proxy when you need the VPC condition on every request or per-request inspection |
| Interface endpoint (KMS, STS) | NAT gateway | Keep the tier private. NAT when many services and high traffic make endpoints costlier |
| Multi-Region key | Single-Region keys | Ciphertext (field-encrypted notes) must decrypt in the DR Region |
| Encryption context with tenant ID | Plain encryption | Cryptographic binding of data to a tenant, and per-tenant visibility in CloudTrail |
| Object Lock + CRR + Backup Vault Lock | Versioning alone | Immutability and a protected copy in another Region |
| Org trail + data events | Per-account trails | Central, tamper-resistant audit including who read which object |

### Exam-style scenarios this capstone makes concrete
1. "Findings from all accounts must be viewable in one place, and the workload accounts must not be able to alter them." Answer: delegated administrator (Security account) for GuardDuty and Security Hub. C2.
2. "The application in a private subnet must call KMS and DynamoDB without internet access." Answer: interface endpoint for KMS and a gateway endpoint for DynamoDB. C3.
3. "Customers download documents with presigned URLs, but a bucket policy requiring a VPC endpoint breaks them. How do you keep both?" Answer: the condition applies to the principal that signs the URL, so use a separate signer role or proxy through the app. C4.
4. "Documents must be immutable for seven years and available in another Region." Answer: Object Lock (compliance mode in production), CRR with a multi-Region key, Backup with Vault Lock and cross-Region copy. C4.
5. "Developers must not be able to stop the audit trail or use other Regions, even as administrators." Answer: SCP guardrails and Region deny, organization trail in a separate account. C1, C7.

---

## 9. Risks and unverified items

| Item | Note |
|---|---|
| **Milestones are derived** | The map gives no milestone list. The ten-test failure table and the definition of done here are this plan's design |
| Security Hub CLI | Documentation gives the delegated-administrator and organization-policy steps as console flows. `aws securityhub enable-security-hub-v2` exists for enabling in the administrator account. The `enable-organization-admin-account` CLI is documented for Security Hub CSPM and has a `Feature` field, so verify what it does for the current Security Hub before relying on it. If a CSPM delegated administrator already exists, that account is used automatically |
| Security Hub and GuardDuty pricing | Security Hub: 30-day free trial per account and Region, resource-based pricing (documentation, 30 Nov 2026). Re-check the pricing pages |
| Region deny and S3 replication (test 3) | Whether an SCP with `aws:RequestedRegion` affects S3-initiated replication to a denied Region is not documented in the guide, so the outcome is recorded rather than predicted |
| `kms:EncryptionContextKeys` condition for `tenant_id` | Suggested as an option. Confirm the exact condition key semantics in the KMS documentation before adding it |
| S3 SSE-KMS encryption context | S3 sets the bucket or object ARN as the context. Adding a tenant to the S3-level context is not planned. The tenant is carried by the field-encryption context only |
| Signer role plus `SourceIdentity` | Matches Project 3's "stronger option". The trust policy must allow `sts:SetSourceIdentity`, and an STS endpoint is required inside the VPC |
| Guardrail interaction | The Project 1 guardrail denies `PutEventSelectors`, `UpdateTrail`, `DeleteDetector`, `DisassociateFromAdministratorAccount` in member accounts. All three workshops' plans route around this the same way |
| Console wording | Written from documentation and memory. Match labels by intent |
| Cost tag activation | `Workshop=cap` must be activated as a cost allocation tag before Cost Explorer can filter on it, which can take up to a day |
| Quotas | New accounts can have low Fargate vCPU and Elastic IP quotas. The capstone needs two small tasks and no Elastic IPs |
