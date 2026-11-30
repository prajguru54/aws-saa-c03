# Domain 4 Capstone: A cost-governed platform for SwiftDrop (every cost has an owner)

**Status:** Draft, awaiting user approval. Nothing in this plan has been built, no AWS resource, account or project folder exists yet, and the capstone is optional.

## The goal in plain English

**What you are building:** Three earlier projects each fixed one part of SwiftDrop, the Sydney courier start-up: storage, order tracking and network. Here you join them into one platform where every cost has an owner. Production and development run in separate AWS accounts (separate billing and permission boundaries). Rules keep costly mistakes out of development, and a weekly report ranks savings.

**Why it is worth building:** Someone starts an oversized server in a forgotten Region, a resource has no label so nobody owns its bill, and the development copy runs all night. At month end there is one total and no one to ask.

**What you will have at the end:**
- A production setup and a development setup, with a budget for each that emails its owner.
- A refused attempt to create an unlabelled resource or an oversized server, because the rules block it.
- A development environment that switches itself off at night.
- A weekly report that ranks savings across spending by team, network traffic and storage, plus written answers to four governance questions.

**What you will learn for the exam:** how tags, policies and billing across several accounts work together, for questions on enforcing cost controls across an organization.

| Item | Value |
|---|---|
| Source of truth | `docs/domain/saa-c03-domain4-study-guide.html`, chapter `project-map`, section "Optional capstone: a cost-governed platform for SwiftDrop" (prices dated 30 Nov 2026) |
| Exam domain | Domain 4, Design Cost-Optimized Architectures (20 percent), all four tasks together |
| Skills practiced | Task 4.1 (S3 tiers, batching, lifecycle, EBS and backup patterns), 4.2 (ALB, Fargate Arm64 with Spot base, scaling, availability by environment, commitments), 4.3 (DynamoDB, Aurora Serverless v2, cache), 4.4 (private subnets, gateway and interface endpoints, CloudFront, WAF rate rule, route audit). Knowledge items: cost allocation tags, tag policies, service control policies, consolidated billing, Budgets per environment, Savings Plans ownership |
| Project folder (created at implementation) | `cost-governed-platform/` with its own `pyproject.toml`, `uv.lock`, `.python-version`, `.venv`, `src/`, `tests/`, `infra/`, `README.md` |
| Resource tag on everything | `Project=saa-d4-cap`, `Environment=prod` or `dev`, `Team=<owner>` |
| Region | `ap-southeast-2` (Sydney) for every workload resource. **Flagged exceptions:** the Billing, Budgets, Cost Explorer, Savings Plans and Price List APIs, and the Organizations API, are called in `us-east-1`. CloudFront is global |
| Prerequisites: read first | Guide `project-map` capstone section (this plan's source). Chapter 2 `#t42-availability` (cost by environment and guardrails). Chapter 1 `#t41-cost-tools` (tags, consolidated billing). Domain 1 guide `#t11-multi-account` and its Project 1 (the organization this builds on) |
| Prerequisites: earlier projects whose code is COPIED | `tiered-storage-platform/` (Project 1): `pricing.py`, `lifecycle.py` (simulator), `model.py`, `tiers.py`. `order-tracking-service/` (Project 2): `src/orders/`, `Dockerfile`, `loadtest/run.py`, CDK constructs. `network-cost-review/` (Project 3): `review.py`, `check_nat_routes.py`, `src/netcost/`, CDK network constructs. **Copy them into this folder as local code. Never import across project folders.** Also reuses (as account state, not code): the Domain 1 Project 1 organization (`multi-account-access-foundation`), and Project 1's budget and tag activations |
| Not part of this plan | The two **gap labs** in the project map (Gap lab A: the same query on CSV and Parquet with Athena, Gap lab B: price a DMS migration). They are independent, short, run from `~/saa-d4/`, and have their own steps and cleanup in the guide. This plan does not repeat them |

> **The guide defines the capstone as an idea, not a build path.** It gives a goal, a diagram, four open questions, a copy-not-import rule, and the instruction to use short sessions with its own budget. It gives **no milestones, no definition of done, no cost figure and no effort split** (the map gives 10 to 15 hours overall). Everything under Milestones, Definition of done and Cost below is **derived by me** from that text and from the three project plans. Please review it as a proposal, not as guide content.

---

## 1. Goal and scope

### Technical inventory (reference, skip on first read)

The list below is the reference inventory. The milestones explain each piece.

One system where every cost has an owner. The Project 2 order service runs in a **production account** inside Project 3's private-subnet, endpoint-based network, with CloudFront and a WAF rate rule in front. Project 1's storage patterns hold uploads (Intelligent-Tiering) and logs (batched, with lifecycle). A **development account** runs the scheduled-off pattern, and a service control policy keeps oversized EC2 types and unused Regions out of it. A weekly **reporter** combines Cost Explorer by tag, NAT and endpoint bytes, and storage per class into one report with a ranked savings list. A **budget per environment** alerts the owners.

The README's real exercise is four questions (answered in M8 and M10):

| # | Question from the guide | Where it is answered |
|---|---|---|
| Q1 | Which tags must exist before a resource can be created, and does the SCP or the tag policy enforce them? | M2 |
| Q2 | Should the reporter run once centrally and assume a role into each account, or run in each? | M7 |
| Q3 | What does the report do about data-transfer charges that carry no tag? | M8 |
| Q4 | Which commitments belong in the management account, and who owns the risk if usage falls? | M8 and M10 |

### Out of scope

- Buying any Savings Plan, Reserved Instance or Direct Connect port.
- Multi-Region failover and disaster recovery (Domain 2 stretch). Control Tower landing zones. AWS Config and Security Hub.
- Replacing Project 3's WAF and CloudFront design with a flat-rate plan.
- AWS App Runner (closed to new customers), Snow Family, Timestream for LiveAnalytics, CloudTrail Lake.

### Assumptions (change any at approval)

| # | Assumption |
|---|---|
| A1 | The Domain 1 Project 1 organization exists, you can sign in to the management account, and a Dev account exists from that project. If not, the single-account fallback in decision D1 applies. |
| A2 | Per-environment budgets: `saa-d4-cap-prod` US$25 a month and `saa-d4-cap-dev` US$15 a month (proposed from the derived hourly figures in Section 7). |
| A3 | Mandatory tags at creation: `Project` and `Environment`. `Team` is enforced by the tag policy only (allowed values), not by the SCP. |
| A4 | The dev account runs the P2 shape (public subnets, no NAT, no interface endpoints, no CloudFront, no WAF), because paying for a full private network that nobody uses at night defeats the purpose (see R1). |
| A5 | The reporter's Lambda lives in the management account, because Cost Explorer for all linked accounts is available there. It is read-only. See D3. |
| A6 | Profile names for your accounts come from your Domain 1 sign-in setup (IAM Identity Center). This plan uses `$MGMT`, `$PROD`, `$DEV` as placeholders for AWS CLI profile names. |

---

## 2. Open decisions for you

| # | Decision | Options (one-line trade-off) | Default |
|---|---|---|---|
| D1 | **Account layout.** Creating a member account is not cleanly reversible (closing has a waiting period and counts against account limits) | **Production in a new member account, dev in the Domain 1 Dev account** (matches the guide). Use the Domain 1 Dev account as production and create a second account for dev. Single-account fallback: two stacks in one account separated by `Environment` tags, with SCPs and the tag policy written but not attached (no real enforcement, weaker lesson) | New prod account, reuse Dev. **Ask before creating the account** |
| D2 | Infrastructure as code | **AWS CDK Python in `infra/`** with `-c env=prod` or `-c env=dev`. Terraform or CloudFormation (same teardown benefit). Console and CLI scripts (fine for the governance pieces, painful for two workload stacks) | CDK Python |
| D3 | Where the reporter runs | **Management account Lambda** that assumes a read-only role in prod and dev (one place, one schedule, Cost Explorer sees every linked account). A Lambda per account (no cross-account role, but no org-wide cost view, and N copies to maintain). A tooling member account with delegated access (best practice for production, more setup than this capstone needs) | Management account |
| D4 | How dev goes "off". Scaling tasks to zero does **not** stop the ALB, the cache node or any interface endpoint (see R1) | **Scale tasks to zero on a schedule and use the slim dev shape** (A4). Also destroy and recreate the whole dev stack each session with CDK (cheapest, slowest to start). Keep the full P3 network in dev (a faithful copy of prod, with an idle floor of about US$0.16 an hour) | Slim shape plus task schedule |
| D5 | Cost allocation for tag-less data-transfer charges (Q3) | **Report them as "unattributed" with a rule-based split** (proportional to each account's tagged compute cost). A Cost Categories split-charge rule (central, but another thing to configure and verify). Leave unallocated and show it | Rule-based split in the report, mention Cost Categories |
| D6 | Who buys commitments (Q4) | **Nobody. The README states the owner and the rule** (the management account, because discounts and unused hours are shared across the organization). Actually buy a plan (not recommended: cannot be undone) | Document only |
| D7 | **Unit tests.** Do you want unit tests written for the reporter's classification and split logic, and the copied simulator and route-check modules? | Yes: tests for `reporter/`, `check_nat_routes.py`, `lifecycle.py` simulator. No: skip pytest and verify with printed output | Not assumed. Needs your answer |
| D8 | Region-deny scope in the dev SCP | **Allow only `ap-southeast-2`, with a `NotAction` list for global services** (the pattern in the AWS Organizations and Control Tower examples). Also allow `us-east-1` in full (simpler, but opens every service there) | `ap-southeast-2` plus exempt global services |

---

## 3. Architecture

```mermaid
flowchart LR
  subgraph ORG["AWS Organization, Domain 1 foundation"]
    SCP["SCPs: dev guardrails, require tags"]
    TAGP["Tag policy: Project, Team, Environment"]
    BUD["Budgets: prod and dev"]
  end
  subgraph PROD["Production account"]
    CF["CloudFront"] --> ALB["ALB plus WAF rate rule"]
    ALB --> ECS["ECS Fargate Arm64: base On-Demand plus Spot, private subnets"]
    ECS --> DDB["DynamoDB plus Valkey cache"]
    ECS --> AUR["Aurora Serverless v2, min 0 ACU"]
    ECS -->|"gateway and interface endpoints"| S3["S3 uploads: Intelligent-Tiering"]
    LOGS["S3 logs: batched plus lifecycle"]
  end
  subgraph DEV["Dev account"]
    DEVS["Slim stack: tasks scheduled to zero outside hours"]
  end
  REP["Weekly reporter in the management account"] -->|"assume read-only role"| PROD
  REP -->|"assume read-only role"| DEV
  REP -->|"Cost Explorer by tag and account, Price List"| CE["Billing data"]
  REP --> OUT["Ranked savings report in S3 and SNS alert"]
  SCP -.-> DEV
  SCP -.-> PROD
  TAGP -.-> PROD
  TAGP -.-> DEV
  BUD -->|"alerts to owners"| OWN["Environment owners"]
```

### Data path in plain English

A viewer calls CloudFront. The static `/status` and `/assets/*` paths are answered at the edge. Everything else goes to the ALB, where a WAF rate rule limits each source IP. The ALB sends traffic to Fargate tasks in private subnets across two zones (two On-Demand base tasks, the rest on Spot). Tasks read the Valkey cache first, then DynamoDB, and reach DynamoDB and S3 through gateway endpoints, ECR and CloudWatch Logs through interface endpoints, and Aurora through the RDS Data API. There is no NAT gateway. Uploads land in the Intelligent-Tiering bucket, logs in the batched bucket with a lifecycle.

Control runs the other way. The organization attaches an SCP to the dev account (no large instance types, no unused Regions), an SCP to both accounts that denies creating selected resources without `Project` and `Environment` tags, and a tag policy that fixes tag spelling and values. Billing data flows up to the management account. Once a week the reporter assumes a read-only role in each account, reads NAT and endpoint bytes and storage per class from CloudWatch, reads cost by tag and account from Cost Explorer, runs the Project 3 review rules and the Project 1 model, and writes a ranked savings list to S3 and an SNS email. Two budgets, one per environment, alert the owners.

---

## 4. Conventions used in every milestone

```bash
cd ~/Learning/aws/aws-saa-c03/cost-governed-platform      # created at implementation
source .venv/bin/activate                                 # after uv sync
export AWS_REGION=ap-southeast-2 AWS_DEFAULT_REGION=ap-southeast-2
export MGMT=<your-management-profile> PROD=<your-prod-profile> DEV=<your-dev-profile>   # A6
export MGMT_ID=$(aws sts get-caller-identity --profile $MGMT --query Account --output text)
export PROD_ID=$(aws sts get-caller-identity --profile $PROD --query Account --output text)   # after M1
export DEV_ID=$(aws sts get-caller-identity --profile $DEV --query Account --output text)
export TAGS_CLI='Key=Project,Value=saa-d4-cap'
```

- **Own budget.** The capstone has its own budgets (M3). Keep Project 1's `saa-d4-monthly` as the account-wide tripwire.
- **Short sessions.** Deploy the workload stacks only when working, destroy them when you stop (M10 has the order). The governance pieces (SCPs, tag policy, budgets, roles) are free and stay.
- **Profile rule.** Every command that touches a member account carries `--profile $PROD` or `--profile $DEV`. Every Organizations or billing command carries `--profile $MGMT --region us-east-1`.
- **SCPs never apply to the management account.** Do not deploy workloads there.
- **Copy, not import.** The "What changes" tables list copied modules. The sibling plans hold the full console and CLI steps for each workload resource (Project 2 steps 3.1 to 6.2, Project 3 steps 1.2 to 5.2, Project 1 steps 1.2 to 3.2). In this capstone the same steps run with the account profile and `saa-d4-cap` names. New resources that exist only in the capstone have their full console and CLI paths below.

---

## 5. Milestones (derived, see the note at the top)

### Milestone 1: Settle the account layout

**Skill:** multi-account billing (knowledge item).

#### Why this matters

Cost ownership starts with a boundary. If production and development share one account, a runaway dev test shows up in the same bill, the same quotas, and the same IAM blast radius as customer traffic, and a budget cannot separate them without tag discipline. Separate accounts give a billing, quota and permissions boundary for free.

#### How it works

```
management account (payer; billing, Organizations, reporter, budgets; no workloads)
   |-- prod account  (new)          Environment=prod
   `-- dev account   (Domain 1)     Environment=dev
Consolidated billing: one bill, volume tiers pooled, Savings Plans shared across accounts.
```

- Trigger: you confirm the organization and decide D1.
- You see: two member account IDs and the profile names for them.

#### What changes

| File | What changes |
|---|---|
| `pyproject.toml`, `.python-version`, `uv.lock` | New independent project (`uv init`, add `boto3`) |
| `README.md` | Account map and the D1 decision |

#### Implementation checklist

- [ ] **1.1 Confirm the organization and the accounts.**
  - **Console path:** **Services → AWS Organizations → AWS accounts** lists the management account and members.
  - **CLI/Boto3 path:**
    ```bash
    aws organizations describe-organization --profile $MGMT --region us-east-1 --query 'Organization.[Id,MasterAccountId,FeatureSet]'
    aws organizations list-accounts --profile $MGMT --region us-east-1 --query 'Accounts[].[Name,Id,Status]' --output table
    # expect FeatureSet "ALL" and at least the Domain 1 Dev account
    ```
- [ ] **1.2 (Only if D1 says create) Create the production member account. Ask before running this.**
  - **Console path:** **Services → AWS Organizations → AWS accounts → Add an AWS account → Create an AWS account → AWS account name** `swiftdrop-prod` → **Email address of the account's owner** a unique address you control → **IAM role name** `OrganizationAccountAccessRole` → **Tags** `Project=saa-d4-cap` → **Create AWS account**.
  - **CLI/Boto3 path:**
    ```bash
    REQ=$(aws organizations create-account --profile $MGMT --region us-east-1 --account-name swiftdrop-prod \
      --email <unique-email-address> --role-name OrganizationAccountAccessRole --tags $TAGS_CLI \
      --query CreateAccountStatus.Id --output text)
    aws organizations describe-create-account-status --profile $MGMT --region us-east-1 --create-account-request-id "$REQ" \
      --query 'CreateAccountStatus.[State,AccountId]'
    ```
    Then add the account to your Identity Center assignments from Domain 1 and create the `$PROD` profile. Check the current account-closure rules in the Organizations documentation before creating, because deletion is not immediate.
- [ ] **1.3 Record the account IDs and profile names in the README** (no secrets).

#### Verify

```bash
aws organizations list-accounts --profile $MGMT --region us-east-1 --query 'Accounts[?Status==`ACTIVE`].Name'
# expect: includes swiftdrop-prod and the Dev account
aws sts get-caller-identity --profile $PROD --query Account --output text   # expect: a 12-digit ID different from the management account
```

#### Cost trap and teardown

Accounts are free but a new account means a new root user to secure (MFA) per the Domain 1 guide. Do not close the account at teardown.

---

### Milestone 2: Guardrails as policy: tag policy, tag-required SCP, dev SCP

**Skills:** cost allocation tags, 4.2.4 (guardrails for non-production). **Answers Q1.**

#### Why this matters

If tags are optional, half the resources in a month are untagged and the budget per environment is wrong. Teams will agree to tag, then forget on a Friday. The question is which control actually stops an untagged resource: a tag policy does not (it checks spelling and values of tags that exist), and an SCP does (it can deny a create call that lacks a tag).

#### How it works

```
Tag policy (org or account level)   : keys Project, Team, Environment, allowed values   -> fixes "prod" against "Prod", does not require the tag
SCP require-tags (prod and dev)      : Deny ec2:RunInstances, ec2:CreateVolume, rds:CreateDBCluster, rds:CreateDBInstance
                                       when Null aws:RequestTag/Project = true (or Environment)     -> the create call fails with an explicit deny
SCP dev-guardrails (dev only)        : Deny ec2:RunInstances unless ec2:InstanceType is in a small allow list
                                       Deny everything outside ap-southeast-2 except global services (NotAction list)
Management account is never affected by SCPs.
```

- Q1 answer to write in the README: mandatory tags are `Project` and `Environment`. The **SCP enforces presence** for the actions it lists. The **tag policy enforces spelling and values** only. A service that does not support `aws:RequestTag` on its create call cannot be enforced by the SCP, so check each action in the Service Authorization Reference before adding it.
- The instance-type SCP applies to EC2 `RunInstances` only. Fargate and Lambda have no instance type, so this guardrail is largely symbolic for this stack. The Region deny is the guardrail that matters here.
- Test with `--dry-run`: a denied call returns `UnauthorizedOperation` mentioning an explicit deny in a service control policy. An allowed call returns `DryRunOperation`.

#### What changes

| File | What changes |
|---|---|
| `policies/tag-policy.json` | New. Keys and allowed values (`Project` `saa-d4-cap`, `Environment` `prod` and `dev`, `Team` list) |
| `policies/scp-require-tags.json` | New. Null-condition denies |
| `policies/scp-dev-guardrails.json` | New. Region deny with `NotAction`, instance-type deny |
| `infra/` | Optional: `organizations.CfnPolicy` constructs (these live in the management account stack) |
| `README.md` | Q1 answer, the policy texts, the test output |

#### Implementation checklist

- [ ] **2.1 Enable the policy types on the root.**
  - **Console path:** **Services → AWS Organizations → Policies → Service control policies → Enable service control policies**. Then **Policies → Tag policies → Enable tag policies**.
  - **CLI/Boto3 path:**
    ```bash
    ROOT=$(aws organizations list-roots --profile $MGMT --region us-east-1 --query 'Roots[0].Id' --output text)
    aws organizations enable-policy-type --profile $MGMT --region us-east-1 --root-id $ROOT --policy-type SERVICE_CONTROL_POLICY
    aws organizations enable-policy-type --profile $MGMT --region us-east-1 --root-id $ROOT --policy-type TAG_POLICY
    ```
- [ ] **2.2 Create and attach the tag policy to both accounts.**
  - **Console path:** **AWS Organizations → Policies → Tag policies → Create policy → Policy name** `saa-d4-cap-tags` → add keys `Project`, `Environment`, `Team` with allowed values → **Create policy → Attach** to `swiftdrop-prod` and the Dev account.
  - **CLI/Boto3 path:**
    ```bash
    cat > policies/tag-policy.json <<'EOF'
    {"tags":{
      "Project":{"tag_key":{"@@assign":"Project"},"tag_value":{"@@assign":["saa-d4-cap"]}},
      "Environment":{"tag_key":{"@@assign":"Environment"},"tag_value":{"@@assign":["prod","dev"]}},
      "Team":{"tag_key":{"@@assign":"Team"},"tag_value":{"@@assign":["orders","platform","photos","finops"]}}}}
    EOF
    TP=$(aws organizations create-policy --profile $MGMT --region us-east-1 --name saa-d4-cap-tags --type TAG_POLICY \
      --description "Project Environment Team" --content file://policies/tag-policy.json --query Policy.PolicySummary.Id --output text)
    for T in $PROD_ID $DEV_ID; do aws organizations attach-policy --profile $MGMT --region us-east-1 --policy-id $TP --target-id $T; done
    ```
- [ ] **2.3 Create the require-tags SCP and attach it to both accounts.**
  - **Console path:** **AWS Organizations → Policies → Service control policies → Create policy → Policy name** `saa-d4-cap-require-tags` → paste the JSON → **Create policy**. **AWS accounts →** select the account **→ Policies → Service control policies → Attach** (repeat for both).
  - **CLI/Boto3 path:**
    ```bash
    cat > policies/scp-require-tags.json <<'EOF'
    {"Version":"2012-10-17","Statement":[
     {"Sid":"DenyEc2WithoutProject","Effect":"Deny","Action":["ec2:RunInstances"],
      "Resource":["arn:aws:ec2:*:*:instance/*","arn:aws:ec2:*:*:volume/*"],
      "Condition":{"Null":{"aws:RequestTag/Project":"true"}}},
     {"Sid":"DenyEc2WithoutEnvironment","Effect":"Deny","Action":["ec2:RunInstances"],
      "Resource":["arn:aws:ec2:*:*:instance/*","arn:aws:ec2:*:*:volume/*"],
      "Condition":{"Null":{"aws:RequestTag/Environment":"true"}}},
     {"Sid":"DenyVolumeWithoutProject","Effect":"Deny","Action":["ec2:CreateVolume"],"Resource":"arn:aws:ec2:*:*:volume/*",
      "Condition":{"Null":{"aws:RequestTag/Project":"true"}}},
     {"Sid":"DenyRdsWithoutProject","Effect":"Deny","Action":["rds:CreateDBCluster","rds:CreateDBInstance"],"Resource":"*",
      "Condition":{"Null":{"aws:RequestTag/Project":"true"}}}]}
    EOF
    SP1=$(aws organizations create-policy --profile $MGMT --region us-east-1 --name saa-d4-cap-require-tags --type SERVICE_CONTROL_POLICY \
      --description "tag on create" --content file://policies/scp-require-tags.json --query Policy.PolicySummary.Id --output text)
    for T in $PROD_ID $DEV_ID; do aws organizations attach-policy --profile $MGMT --region us-east-1 --policy-id $SP1 --target-id $T; done
    ```
- [ ] **2.4 Create the dev guardrails SCP and attach it to the dev account only.**
  - **Console path:** same screens, **Policy name** `saa-d4-cap-dev-guardrails`, attach to the Dev account only.
  - **CLI/Boto3 path:**
    ```bash
    cat > policies/scp-dev-guardrails.json <<'EOF'
    {"Version":"2012-10-17","Statement":[
     {"Sid":"DenyOutsideSydney","Effect":"Deny",
      "NotAction":["iam:*","organizations:*","sts:*","support:*","budgets:*","ce:*","pricing:*","cloudfront:*","route53:*","tag:*","account:*"],
      "Resource":"*","Condition":{"StringNotEquals":{"aws:RequestedRegion":["ap-southeast-2"]}}},
     {"Sid":"DenyLargeInstances","Effect":"Deny","Action":"ec2:RunInstances","Resource":"arn:aws:ec2:*:*:instance/*",
      "Condition":{"StringNotLike":{"ec2:InstanceType":["t3.micro","t3.small","t3.medium","t4g.micro","t4g.small","t4g.medium"]}}}]}
    EOF
    SP2=$(aws organizations create-policy --profile $MGMT --region us-east-1 --name saa-d4-cap-dev-guardrails --type SERVICE_CONTROL_POLICY \
      --description "dev region and size guardrails" --content file://policies/scp-dev-guardrails.json --query Policy.PolicySummary.Id --output text)
    aws organizations attach-policy --profile $MGMT --region us-east-1 --policy-id $SP2 --target-id $DEV_ID
    ```
    The exempt-service list above is a starting point. Compare it with the AWS Control Tower Region-deny example before relying on it, because a missing global service breaks that service in dev.
- [ ] **2.5 Test the guardrails with dry runs.**
  - **Console path:** none (dry-run is an API option). Try creating an EC2 instance of a large type in the dev account from the console: the launch fails with an explicit-deny message.
  - **CLI/Boto3 path:**
    ```bash
    AMI=resolve:ssm:/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64
    aws ec2 run-instances --profile $DEV --region ap-southeast-2 --image-id $AMI --instance-type c5.24xlarge --dry-run \
      --tag-specifications 'ResourceType=instance,Tags=[{Key=Project,Value=saa-d4-cap},{Key=Environment,Value=dev}]'
    # expect: UnauthorizedOperation ... explicit deny in a service control policy
    aws ec2 run-instances --profile $DEV --region us-west-2 --image-id ami-00000000 --instance-type t3.micro --dry-run
    # expect: UnauthorizedOperation (Region deny)
    aws ec2 run-instances --profile $DEV --region ap-southeast-2 --image-id $AMI --instance-type t3.micro --dry-run
    # expect: UnauthorizedOperation (no Project and Environment tags: the tag SCP)
    aws ec2 run-instances --profile $DEV --region ap-southeast-2 --image-id $AMI --instance-type t3.micro --dry-run \
      --tag-specifications 'ResourceType=instance,Tags=[{Key=Project,Value=saa-d4-cap},{Key=Environment,Value=dev}]'
    # expect: DryRunOperation (allowed)
    ```

#### Verify

```bash
aws organizations list-policies-for-target --profile $MGMT --region us-east-1 --target-id $DEV_ID --filter SERVICE_CONTROL_POLICY \
  --query 'Policies[].Name'
# expect: includes saa-d4-cap-require-tags and saa-d4-cap-dev-guardrails (and FullAWSAccess)
aws organizations describe-effective-policy --profile $MGMT --region us-east-1 --policy-type TAG_POLICY --target-id $PROD_ID --query 'EffectivePolicy.PolicyContent' --output text | head -c 200
# expect: the three tag keys
```

#### Cost trap and teardown

Free. A wrong SCP can lock a member account out of a service: keep a break-glass path (the management account can detach any SCP: `aws organizations detach-policy`). Do not attach the dev guardrails SCP at the root.

---

### Milestone 3: Billing guardrails: tag activation, budget per environment, anomaly monitors

**Skills:** cost tools, Budgets, tag attribution.

#### Why this matters

A single account-wide budget tells you the total crossed a line, not whose line. When the month ends at 140 percent of plan, the first question is which environment, and without a per-environment budget the answer takes a day of Cost Explorer work. Each budget should send mail to the owner of that environment.

#### How it works

```
Management account (payer): cost allocation tags activated once, apply to all member accounts
Budget saa-d4-cap-prod : US$25 a month, filter LINKED_ACCOUNT = prod  AND tag Environment = prod,  alerts: 80 percent actual, 100 percent forecast
Budget saa-d4-cap-dev  : US$15 a month, filter LINKED_ACCOUNT = dev   AND tag Environment = dev
Anomaly monitor        : DIMENSIONAL on LINKED_ACCOUNT, daily summary
```

- A budget refreshes up to three times a day and does not cap spend.
- Tags that were never activated do not appear in Cost Explorer or in tag-filtered budgets. They were activated in Project 1 (`Project`, `Team`, `Environment`). Confirm they are still active.

#### What changes

| File | What changes |
|---|---|
| `infra/` or `scripts/budgets.py` | Two budgets, one monitor and subscription (management account) |
| `README.md` | Owners, thresholds, test output |

#### Implementation checklist

- [ ] **3.1 Confirm the tag activations from Project 1.**
  - **Console path:** **Billing and Cost Management → Cost allocation tags → User-defined cost allocation tags** (status Active for `Project`, `Team`, `Environment`).
  - **CLI/Boto3 path:** `aws ce list-cost-allocation-tags --profile $MGMT --region us-east-1 --status Active --tag-keys Project Team Environment`. If a key is missing, activate it with `aws ce update-cost-allocation-tags-status ...` as in Project 1 step 1.4. A new `Project` value (`saa-d4-cap`) needs no new activation: the key is what is activated.
- [ ] **3.2 Create the two budgets.**
  - **Console path:** **Billing and Cost Management → Budgets → Create budget → Customize (advanced) → Cost budget → Budget name** `saa-d4-cap-prod` → **Period** Monthly → **Budgeting method** Fixed → **Budgeted amount** `25` → **Budget scope → Filter specific AWS cost dimensions** add **Linked account** the prod account and **Tag** `Environment` = `prod` → **Configure alerts:** Actual 80 percent and Forecasted 100 percent, email the owner → **Create budget**. Repeat for dev with `15`.
  - **CLI/Boto3 path:**
    ```bash
    mk_budget() {   # name amount account env
      aws budgets create-budget --profile $MGMT --region us-east-1 --account-id $MGMT_ID \
        --budget "{\"BudgetName\":\"$1\",\"BudgetLimit\":{\"Amount\":\"$2\",\"Unit\":\"USD\"},\"TimeUnit\":\"MONTHLY\",\"BudgetType\":\"COST\",
          \"FilterExpression\":{\"And\":[{\"Dimensions\":{\"Key\":\"LINKED_ACCOUNT\",\"Values\":[\"$3\"]}},
                                         {\"Tags\":{\"Key\":\"user:Environment\",\"Values\":[\"$4\"]}}]}}" \
        --notifications-with-subscribers "[
          {\"Notification\":{\"NotificationType\":\"ACTUAL\",\"ComparisonOperator\":\"GREATER_THAN\",\"Threshold\":80,\"ThresholdType\":\"PERCENTAGE\"},
           \"Subscribers\":[{\"SubscriptionType\":\"EMAIL\",\"Address\":\"$ALERT_EMAIL\"}]},
          {\"Notification\":{\"NotificationType\":\"FORECASTED\",\"ComparisonOperator\":\"GREATER_THAN\",\"Threshold\":100,\"ThresholdType\":\"PERCENTAGE\"},
           \"Subscribers\":[{\"SubscriptionType\":\"EMAIL\",\"Address\":\"$ALERT_EMAIL\"}]}]"; }
    export ALERT_EMAIL="<owner-email>"
    mk_budget saa-d4-cap-prod 25 $PROD_ID prod
    mk_budget saa-d4-cap-dev  15 $DEV_ID  dev
    ```
    The tag filter key format (`user:Environment`) follows the CreateBudget API example. Confirm with `describe-budgets` after creation.
- [ ] **3.3 Create an anomaly monitor by linked account and a subscription.**
  - **Console path:** **Billing and Cost Management → Cost Anomaly Detection → Create monitor → Monitor type** Linked account → **Monitor name** `saa-d4-cap-accounts` → **Create alert subscription → Frequency** Daily summaries → **Recipients** the owner.
  - **CLI/Boto3 path:**
    ```bash
    MON=$(aws ce create-anomaly-monitor --profile $MGMT --region us-east-1 --anomaly-monitor \
      '{"MonitorName":"saa-d4-cap-accounts","MonitorType":"DIMENSIONAL","MonitorDimension":"LINKED_ACCOUNT"}' --query MonitorArn --output text)
    aws ce create-anomaly-subscription --profile $MGMT --region us-east-1 --anomaly-subscription \
      "{\"SubscriptionName\":\"saa-d4-cap-daily\",\"MonitorArnList\":[\"$MON\"],\"Frequency\":\"DAILY\",
        \"Subscribers\":[{\"Type\":\"EMAIL\",\"Address\":\"$ALERT_EMAIL\"}],
        \"ThresholdExpression\":{\"Dimensions\":{\"Key\":\"ANOMALY_TOTAL_IMPACT_ABSOLUTE\",\"MatchOptions\":[\"GREATER_THAN_OR_EQUAL\"],\"Values\":[\"5\"]}}}"
    ```

#### Verify

```bash
aws budgets describe-budgets --profile $MGMT --region us-east-1 --account-id $MGMT_ID --query 'Budgets[].[BudgetName,BudgetLimit.Amount]'
# expect: saa-d4-cap-prod 25.0 and saa-d4-cap-dev 15.0 (plus saa-d4-monthly from Project 1)
aws budgets describe-budget --profile $MGMT --region us-east-1 --account-id $MGMT_ID --budget-name saa-d4-cap-prod --query 'Budget.FilterExpression'
# expect: the LINKED_ACCOUNT and tag filter
```

#### Cost trap and teardown

Budgets, anomaly detection and tag activation are free. Keep them after the capstone only if you want them. Delete with `aws budgets delete-budget`.

---

### Milestone 4: Production foundation: network and data in the prod account

**Skills:** 4.4.1, 4.4.3 (private subnets, endpoints, no NAT), 4.3.3 (DynamoDB, Aurora, cache), 4.1.10.

#### Why this matters

Everything later assumes a network that does not leak money: private subnets, free gateway endpoints for S3 and DynamoDB, interface endpoints only for ECR and Logs, and no NAT gateway. If this is built wrong (a stray NAT, an endpoint missing from one route table), the cost comes back quietly. It is also the first time the stack is deployed into a different account, so the profile, bootstrap and tagging path must work before anything expensive exists.

#### How it works

```
cdk bootstrap aws://$PROD_ID/ap-southeast-2 --profile $PROD        (once per account and Region: creates a staging bucket, roles, a repo)
cdk deploy PlatformNetwork PlatformData -c env=prod --profile $PROD
  network : VPC 10.42.0.0/16, 2 public + 2 private subnets, IGW, no NAT, gateway endpoints (S3, DynamoDB), interface endpoints (ecr.api, ecr.dkr, logs)
  data    : DynamoDB orders (on-demand, max throughput), Valkey primary AZ a plus replica AZ b, Aurora Serverless v2 (min 0, max 2, Data API, 1-day backups)
  every resource tagged Project=saa-d4-cap, Environment=prod, Team=<owner>  (the SCP from M2 would deny an untagged create)
```

- Trigger: `cdk deploy`.
- You see: `check_nat_routes.py` reports no NAT routes, endpoints are listed, and the cache has two nodes in two zones.
- CDK bootstrap creates its own resources in the account. They are cheap and are removed only if you delete the `CDKToolkit` stack at the very end (optional).

#### What changes

| File | What changes |
|---|---|
| `infra/network_stack.py`, `infra/data_stack.py` | **Copied and adapted** from Project 3 and Project 2 constructs. VPC CIDR `10.42.0.0/16`. Context `env` selects names and sizes |
| `infra/app.py` | Passes `env=cdk.Environment(account=PROD_ID, region="ap-southeast-2")` |
| `check_nat_routes.py`, `src/netcost/` | **Copied** from Project 3 |
| `src/orders/`, `Dockerfile` | **Copied** from Project 2 |

#### Implementation checklist

- [ ] **4.1 Bootstrap the prod account.**
  - **Console path:** none (bootstrapping is a CDK CLI action that creates a CloudFormation stack). Check **Services → CloudFormation → Stacks → CDKToolkit** afterwards in the prod account.
  - **CLI/Boto3 path:**
    ```bash
    cd infra && cdk bootstrap aws://$PROD_ID/ap-southeast-2 --profile $PROD
    aws cloudformation describe-stacks --profile $PROD --stack-name CDKToolkit --query 'Stacks[0].StackStatus'   # expect CREATE_COMPLETE
    ```
- [ ] **4.2 Deploy network and data.**
  - **Console path:** the same resources are created by Project 3 steps 1.2 to 1.5 (VPC, endpoints, security groups, cache), Project 3 steps 3.1 and 4.1 (gateway and interface endpoints), and Project 2 steps 2.1 and 5.1 to 5.3 (DynamoDB, Aurora, Data API). Run those console steps after switching role into the prod account, and skip the NAT steps.
  - **CLI/Boto3 path:**
    ```bash
    cdk deploy PlatformNetwork PlatformData -c env=prod --profile $PROD --require-approval never
    aws resourcegroupstaggingapi get-resources --profile $PROD --region ap-southeast-2 --tag-filters Key=Project,Values=saa-d4-cap --query 'length(ResourceTagMappingList)'
    ```
- [ ] **4.3 Add the cache replica and confirm two zones.** Project 3 step 7.2 commands with `--profile $PROD` and the capstone names.
- [ ] **4.4 Run the route audit.** `uv run python check_nat_routes.py --vpc-id <PROD_VPC_ID> --profile $PROD`

#### Verify

```bash
aws ec2 describe-nat-gateways --profile $PROD --filter Name=state,Values=available --query 'NatGateways[].NatGatewayId'   # expect: []
aws ec2 describe-vpc-endpoints --profile $PROD --filters Name=tag:Project,Values=saa-d4-cap --query 'VpcEndpoints[].ServiceName' --output text
# expect: s3, dynamodb, ecr.api, ecr.dkr, logs
aws rds describe-db-clusters --profile $PROD --query 'DBClusters[].ServerlessV2ScalingConfiguration'
# expect: MinCapacity 0.0 and SecondsUntilAutoPause 300
```

#### Cost trap and teardown

From this milestone on the prod stack bills about US$0.15 to US$0.20 an hour (Section 7, derived), mostly interface endpoints, the ALB (next milestone), and two cache nodes. Destroy the workload stacks when you stop.

---

### Milestone 5: Production service, edge and storage

**Skills:** 4.2.1, 4.2.2, 4.2.5 (ALB, Fargate, Spot base), 4.4.4, 4.4.6 (CloudFront, WAF), 4.1.1, 4.1.5, 4.1.8 (S3 patterns).

#### Why this matters

This is the production workload with every Domain 4 lever pulled: Arm64 Fargate with a two-task On-Demand floor and Spot above it, target tracking, a CDN on the cacheable routes, a rate-based WAF rule, an Intelligent-Tiering bucket for uploads and a batched, lifecycle-managed bucket for logs. A single dropped setting (a missing lifecycle rule, a service on x86) is invisible until the bill.

#### How it works

```
PlatformService : ECS service orders (Arm64, capacity providers FARGATE base 2 weight 0 and FARGATE_SPOT weight 4, min 2 max 10, target tracking on ALBRequestCountPerTarget), ALB, target group, WAF rate rule (300 per 300 s per IP)
PlatformEdge    : CloudFront (PriceClass_All; /status and /assets/* cached, /orders/* not)
PlatformStorage : S3 uploads (Intelligent-Tiering, lifecycle safety net) and S3 logs (lifecycle: 7 days Standard-IA, 90 days Glacier Flexible, expire 365; size filter 128 KB; abort multipart 7 days)
```

- Trigger: `cdk deploy`, then a short load.
- You see: the Project 2 and 3 verification commands pass in the prod account.

#### What changes

| File | What changes |
|---|---|
| `infra/service_stack.py`, `infra/edge_stack.py`, `infra/storage_stack.py` | **Copied and adapted** from Projects 2, 3 and 1 |
| `src/storage_platform/` | **Copied** from Project 1: `lifecycle.py` simulator, `model.py`, `pricing.py` |
| `README.md` | Final prod configuration table and its measured cost per 1,000 requests (reuse the Project 2 method) |

#### Implementation checklist

- [ ] **5.1 Push the image to the prod account's ECR and deploy the service and edge.**
  - **Console path:** the resources are created by Project 2 steps 3.2 to 3.5 and 4.1 to 4.2 (ECR, roles, ALB, cluster, task definition, service, capacity providers, scaling), Project 3 step 5.2 (CloudFront) and step 6.1 (WAF), after switching role into the prod account.
  - **CLI/Boto3 path:**
    ```bash
    aws ecr get-login-password --profile $PROD | docker login --username AWS --password-stdin ${PROD_ID}.dkr.ecr.ap-southeast-2.amazonaws.com
    cdk deploy PlatformService PlatformEdge -c env=prod --profile $PROD --require-approval never
    ```
- [ ] **5.2 Deploy the storage stack and seed it.**
  - **Console path:** Project 1 steps 1.2 (buckets with tags), 3.2 (uploads lifecycle) and 4.1 (logs lifecycle), in the prod account.
  - **CLI/Boto3 path:**
    ```bash
    cdk deploy PlatformStorage -c env=prod --profile $PROD --require-approval never
    AWS_PROFILE=$PROD uv run python -m storage_platform.seed --photos 100 --logs 2000 --batches 5 \
      --uploads-bucket saa-d4-cap-uploads-${PROD_ID} --logs-bucket saa-d4-cap-logs-${PROD_ID}
    ```
- [ ] **5.3 Run the checks:** a 5-minute 300 rps run, the CloudFront `X-Cache` check, one WAF burst, and the lifecycle simulator against the logs bucket.

#### Verify

```bash
aws ecs describe-services --profile $PROD --cluster saa-d4-cap --services orders --query 'services[0].[runningCount,capacityProviderStrategy]'
curl -sI https://<distribution>/status | grep -i x-cache      # second call: Hit from cloudfront
aws s3api head-object --profile $PROD --bucket saa-d4-cap-uploads-${PROD_ID} --key photos/photo-0001.bin --query StorageClass   # "INTELLIGENT_TIERING"
aws s3api get-bucket-lifecycle-configuration --profile $PROD --bucket saa-d4-cap-logs-${PROD_ID} --query 'Rules[].ID'
aws wafv2 get-web-acl-for-resource --profile $PROD --region ap-southeast-2 --resource-arn <ALB_ARN> --query 'WebACL.Name'
```

#### Cost trap and teardown

The ALB, two public IPv4 addresses, the tasks, the cache nodes and the interface endpoints bill hourly. Destroy at the end of the session (M10 has the order).

---

### Milestone 6: Dev account: the scheduled-off pattern

**Skills:** 4.2.2 (scheduled scaling), 4.2.4 (availability by class of workload).

#### Why this matters

A development environment used 10 hours on five weekdays runs 50 of 168 hours in a week, about 30 percent. Scaling tasks to zero at night saves the compute, but an ALB, a cache node and interface endpoints keep billing 24 hours a day. The guide says "same stack, scheduled to zero outside hours", and a full copy of prod scheduled to zero still has an idle floor of about US$0.16 an hour (about US$118 a month, derived: ALB and two IPv4 0.0352, two cache nodes 0.0384, six endpoint AZ-hours 0.078, WAF 0.01). The decision is how much of the stack you accept paying for at night, which is why this plan uses the slim shape (A4, D4).

#### How it works

```
Dev slim stack (account $DEV): public subnets, no NAT, no interface endpoints, no CloudFront, no WAF,
   ECS service orders-dev (1 task, Fargate, Environment=dev) behind its own ALB, one Valkey node, DynamoDB on-demand, Aurora min 0
   Application Auto Scaling scheduled actions (Australia/Sydney):  19:00 Mon-Fri -> Min 0 Max 0     07:00 Mon-Fri -> Min 1 Max 1
Idle floor with tasks at zero (derived from guide prices): ALB 0.0252 + 2 IPv4 x 0.005 + one cache node 0.0192 = about US$0.0544 an hour = about US$39.70 a month
SCP guardrails from M2 stay attached: no large EC2 types, nothing outside ap-southeast-2.
```

- The idle floor is real and is the dev budget's main line. Say so in the README, and show the cost with tasks at zero.
- If you also want the floor at zero, destroy and redeploy the dev stack each session (D4).

#### What changes

| File | What changes |
|---|---|
| `infra/dev_stack.py` | New. The slim shape, tagged `Environment=dev`, scheduled actions |
| `README.md` | The idle floor arithmetic and the dev decision |

#### Implementation checklist

- [ ] **6.1 Bootstrap the dev account and deploy the slim stack.**
  - **Console path:** the resources are created by Project 2 steps 3.1 to 3.5 and 6.2 (VPC, ECR, roles, ALB, cluster, service, cache) in the dev account, with the `saa-d4-cap-dev` names and every resource tagged `Project=saa-d4-cap`, `Environment=dev`. The SCP from M2 will deny an untagged EC2-type create.
  - **CLI/Boto3 path:**
    ```bash
    cd infra && cdk bootstrap aws://$DEV_ID/ap-southeast-2 --profile $DEV
    cdk deploy DevStack -c env=dev --profile $DEV --require-approval never
    ```
- [ ] **6.2 Add the scheduled actions.**
  - **Console path:** **Services → Amazon ECS → Clusters → saa-d4-cap-dev → Services → orders-dev → Service auto scaling** tab → **Scheduled actions → Create scheduled action** (`dev-off-evening`: cron `0 19 ? * MON-FRI *`, Australia/Sydney, minimum 0, maximum 0. `dev-on-morning`: `0 7 ? * MON-FRI *`, minimum 1, maximum 1).
  - **CLI/Boto3 path:** the Project 2 step 4.4 commands, with `--profile $DEV`, resource id `service/saa-d4-cap-dev/orders-dev`.
- [ ] **6.3 Prove the schedule with a one-time action,** as in Project 2 step 4.5, and record the desired count falling to 0.

#### Verify

```bash
aws application-autoscaling describe-scheduled-actions --profile $DEV --service-namespace ecs --query 'ScheduledActions[].[ScheduledActionName,Schedule,Timezone]'
# expect: dev-off-evening and dev-on-morning, Australia/Sydney
aws ecs describe-services --profile $DEV --cluster saa-d4-cap-dev --services orders-dev --query 'services[0].desiredCount'   # expect 0 after the test action
```

#### Cost trap and teardown

The idle floor above bills while tasks are at zero. Destroy the dev stack at the end of a session if you do not need it overnight.

---

### Milestone 7: The weekly cost reporter (cross-account)

**Quality, cost and latency milestone.** Skills: cost tools, 4.4.5 (review), 4.1.10 (storage evidence). **Answers Q2.**

#### Why this matters

Each project built its own measurement. A platform with an owner for every part needs one weekly view: what each environment cost, what the NAT and endpoints carried, which storage class holds the bytes, and a ranked list of what to fix first. Without it the report is a person copying numbers on a Friday.

#### How it works

```
EventBridge Scheduler (weekly, Monday 07:00 Australia/Sydney) -> Lambda cost-report (management account, arm64)
  1. Cost Explorer (management account sees all linked accounts):  cost last 7 days grouped by LINKED_ACCOUNT and TAG Environment; usage types for network categories
  2. sts:AssumeRole with ExternalId into saa-d4-cap-reporter-read in prod and dev:
        CloudWatch  AWS/NATGateway four byte metrics (zero expected), AWS/PrivateLinkEndpoints BytesProcessed (billed bytes), AWS/S3 BucketSizeBytes by StorageType
        EC2         describe-nat-gateways, describe-route-tables (route audit)
  3. Rules from Project 3 review.py and the Project 1 model.py -> ranked savings list, one fix per line
  4. Write report-YYYY-MM-DD.json to S3 (management account), publish SNS summary
```

- Q2 answer to write in the README: one central reporter that assumes a read-only role per account. Reasons: Cost Explorer for the whole organization is available in the management account, there is one schedule and one code copy, and the read-only role is the only thing deployed per account. The trade-off is that the management account hosts a workload (a single read-only function), which the Domain 1 guide discourages. The alternative, a reporter per account, has no cross-account role but cannot see the org-wide cost view.
- Cross-account role trust uses an **ExternalId** so a confused deputy cannot make the role act for another caller.

#### What changes

| File | What changes |
|---|---|
| `src/reporter/handler.py`, `src/reporter/collect.py`, `src/reporter/rules.py` | New. Collectors per account, the ranking rules (copied from Project 3 `review.py` and Project 1 `model.py`), output writer |
| `infra/reporter_stack.py` (management account) and `infra/reader_role_stack.py` (each member) | New. Lambda, role, schedule, SNS topic, reports bucket. The read-only role in prod and dev |
| `tests/test_rules.py` | Only if D7 is yes |

#### Implementation checklist

- [ ] **7.1 Create the read-only role in each member account.**
  - **Console path:** **Services → IAM → Roles → Create role → AWS account → Another AWS account** (the management account ID) → tick **Require external ID** (`saa-d4-cap-report`) → attach a custom policy (below) → **Role name** `saa-d4-cap-reporter-read` → **Tags** Project → **Create role**. Repeat in the other account.
  - **CLI/Boto3 path:**
    ```bash
    for P in $PROD $DEV; do
      aws iam create-role --profile $P --role-name saa-d4-cap-reporter-read --tags $TAGS_CLI --assume-role-policy-document "{
        \"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Principal\":{\"AWS\":\"arn:aws:iam::${MGMT_ID}:role/saa-d4-cap-reporter-role\"},
        \"Action\":\"sts:AssumeRole\",\"Condition\":{\"StringEquals\":{\"sts:ExternalId\":\"saa-d4-cap-report\"}}}]}"
      aws iam put-role-policy --profile $P --role-name saa-d4-cap-reporter-read --policy-name read --policy-document '{
        "Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["cloudwatch:GetMetricStatistics","cloudwatch:GetMetricData","cloudwatch:ListMetrics",
        "ec2:DescribeNatGateways","ec2:DescribeRouteTables","ec2:DescribeSubnets","ec2:DescribeVpcEndpoints","tag:GetResources"],"Resource":"*"}]}'
    done
    ```
    Create the management role (7.2) first or the trust policy will point at a role that does not exist yet (IAM accepts a trust to a role ARN only if the role exists).
- [ ] **7.2 Create the reporter role, bucket, topic, function and schedule in the management account.**
  - **Console path:** **IAM → Roles → Create role → Lambda** `saa-d4-cap-reporter-role` with basic execution and an inline policy allowing `sts:AssumeRole` on the two member role ARNs, `ce:GetCostAndUsage`, `pricing:GetProducts`, `s3:PutObject` on the reports bucket, `sns:Publish`. **S3 → Create bucket** `saa-d4-cap-reports-<MGMT_ID>`. **SNS → Create topic** `saa-d4-cap-alerts` and an email subscription. **Lambda → Create function** `saa-d4-cap-report` (Python 3.13, arm64, timeout 3 minutes). **EventBridge → Scheduler → Create schedule** weekly `cron(0 7 ? * MON *)` in Australia/Sydney.
  - **CLI/Boto3 path:** the Project 1 step 8.1 to 8.4 commands with the capstone names and `--profile $MGMT`, plus the inline policy:
    ```bash
    aws iam put-role-policy --profile $MGMT --role-name saa-d4-cap-reporter-role --policy-name report --policy-document "{
      \"Version\":\"2012-10-17\",\"Statement\":[
       {\"Effect\":\"Allow\",\"Action\":\"sts:AssumeRole\",\"Resource\":[\"arn:aws:iam::${PROD_ID}:role/saa-d4-cap-reporter-read\",\"arn:aws:iam::${DEV_ID}:role/saa-d4-cap-reporter-read\"]},
       {\"Effect\":\"Allow\",\"Action\":[\"ce:GetCostAndUsage\",\"pricing:GetProducts\"],\"Resource\":\"*\"},
       {\"Effect\":\"Allow\",\"Action\":\"s3:PutObject\",\"Resource\":\"arn:aws:s3:::saa-d4-cap-reports-${MGMT_ID}/*\"},
       {\"Effect\":\"Allow\",\"Action\":\"sns:Publish\",\"Resource\":\"${TOPIC_ARN}\"}]}"
    aws scheduler create-schedule --profile $MGMT --name saa-d4-cap-weekly --schedule-expression "cron(0 7 ? * MON *)" \
      --schedule-expression-timezone "Australia/Sydney" --flexible-time-window Mode=OFF \
      --target "{\"Arn\":\"$FN_ARN\",\"RoleArn\":\"arn:aws:iam::${MGMT_ID}:role/saa-d4-cap-scheduler-role\"}"
    ```
- [ ] **7.3 Run the reporter by hand and read the JSON.**
  - **Console path:** **Lambda → saa-d4-cap-report → Test**. **S3 → reports bucket** to read the file.
  - **CLI/Boto3 path:** `aws lambda invoke --profile $MGMT --function-name saa-d4-cap-report --payload '{}' out.json && aws s3 ls s3://saa-d4-cap-reports-${MGMT_ID}/ --profile $MGMT`

#### Verify

```bash
aws s3 cp s3://saa-d4-cap-reports-${MGMT_ID}/report-<date>.json - --profile $MGMT | python3 -c 'import sys,json;d=json.load(sys.stdin);print(list(d), len(d["ranked_savings"]))'
# expect: keys include cost_by_tag, nat_endpoint_bytes, storage_by_class, unattributed, ranked_savings, and at least one ranked entry
```

#### Cost trap and teardown

Cost Explorer calls are US$0.01 each. Lambda and Scheduler are free at this volume. Delete the schedule, function, roles, topic and bucket at teardown.

---

### Milestone 8: Measure, allocate and decide

**Cost milestone.** Skills: cost tools, 4.2.3 (cost per request), purchasing options. **Answers Q3 and Q4.**

#### Why this matters

A cost report that leaves 15 percent of the bill under "no tag" cannot assign an owner for it, and data-transfer lines are the usual culprit. Likewise a commitment bought in the wrong account turns into an argument about who pays for unused hours. Both are decisions to write down before the bill forces them.

#### How it works

```
Q3  Untagged data transfer: some charges (cross-AZ, internet egress) are not attributable to a tag. The report groups Cost Explorer by USAGE_TYPE where the Environment tag is empty and
    allocates each line by a stated rule: proportional to each account's tagged compute spend (default), or a Cost Categories split-charge rule. It always shows the unattributed total.
Q4  Commitments: discounts pool across the organization through consolidated billing, so a Savings Plan belongs in the management account (the payer). Unused hours are lost money shared by the whole
    organization, so one owner (FinOps or the platform lead) carries the risk, and show-back to the teams that benefit. Size to the always-on floor only. Nothing is purchased here.
Cost per 1,000 requests for prod: the Project 2 method (task seconds, ALB LCUs, DynamoDB units, cache time, plus endpoint hours and bytes now).
```

- Facts for the Q4 answer (verified in the Savings Plans documentation): a Savings Plan with an hourly commitment of US$100 or less, bought in the last seven days and in the same calendar month (UTC), can be returned, up to 10 returns per calendar year per management account, and only the management account that bought it can return it.
- Read-only commands: `aws ce get-savings-plans-purchase-recommendation --savings-plans-type COMPUTE_SP --term-in-years ONE_YEAR --payment-option NO_UPFRONT --lookback-period-in-days THIRTY_DAYS` (empty for a new payer account) and the Database Savings Plan option (guide: up to 35 percent, 1 year, No Upfront) for the cache and Aurora.

#### What changes

| File | What changes |
|---|---|
| `src/reporter/allocate.py` | New. Untagged-line split rule and its tests (only if D7 is yes) |
| `README.md` | Q3 and Q4 answers, cost per 1,000 requests for prod, the two environment costs with tags and the unattributed row |

#### Implementation checklist

No new AWS resource is created, only reads (Cost Explorer, Savings Plans recommendations).

- [ ] **8.1 Measure prod cost per 1,000 requests** with the Project 2 `measure.py` pattern (three rates, ten minutes each is enough here).
- [ ] **8.2 Read the next-day Cost Explorer by tag and account** and compare with the reporter's totals. Console: **Cost Explorer →** Group by **Linked account**, then by **Tag: Environment**. CLI: `aws ce get-cost-and-usage --profile $MGMT --region us-east-1 --time-period Start=<d>,End=<d+1> --granularity DAILY --metrics UnblendedCost --group-by Type=DIMENSION,Key=LINKED_ACCOUNT Type=TAG,Key=Environment`.
- [ ] **8.3 Write Q3 and Q4 in the README,** with the numbers and the rule.

#### Verify

```bash
aws ce get-savings-plans-purchase-recommendation --profile $MGMT --region us-east-1 --savings-plans-type COMPUTE_SP \
  --term-in-years ONE_YEAR --payment-option NO_UPFRONT --lookback-period-in-days THIRTY_DAYS --query 'SavingsPlansPurchaseRecommendation.SavingsPlansPurchaseRecommendationSummary'
aws savingsplans describe-savings-plans --profile $MGMT --region us-east-1 --query 'savingsPlans[].savingsPlanId'   # expect: []
```

#### Cost trap and teardown

Never click Purchase. Cost Explorer calls are US$0.01 each.

---

### Milestone 9: Test the failures

**Failure-test milestone.** Skills: governance and cost controls under failure.

#### Why this matters

A guardrail you have not seen fire is a guess. The SCP might not cover the action you thought it did, the budget email might go to a dead address, and the dev schedule might silently not run. One test each.

#### How it works

| Test | Trigger | Expected result |
|---|---|---|
| 1. Tag SCP | `ec2 run-instances --dry-run` with no tags in prod | `UnauthorizedOperation` explicit deny |
| 2. Dev guardrails | Large instance type, and a call in `us-west-2`, in dev | Both denied |
| 3. Budget alert | A temporary budget `saa-d4-cap-test` of US$1 with an ACTUAL alert at 1 percent of the limit (US$0.01), filtered to the dev account | An email arrives after the next budget refresh (up to three refreshes a day, so allow hours) |
| 4. Dev schedule | One-time scheduled action (as Project 2 step 4.5) | Desired count falls to 0 |
| 5. Reporter with a missing role | Rename the trust policy of the dev read role, run the reporter | The report still completes, marks dev as `unavailable`, and does not publish false zeros |

#### What changes

| File | What changes |
|---|---|
| `src/reporter/collect.py` | Per-account try and except that records `unavailable` with the error code |
| `README.md` | Each test, the command and the observed output |

#### Implementation checklist

- [ ] **9.1 Tests 1 and 2:** the M2 step 2.5 commands against the prod account (`--profile $PROD`).
- [ ] **9.2 Test 3: the temporary budget.**
  - **Console path:** **Billing and Cost Management → Budgets → Create budget → Customize → Cost budget → Budgeted amount** `1` → scope Linked account = dev → **Alert threshold** `1` percent of budgeted amount, Actual → your email → **Create budget**.
  - **CLI/Boto3 path:**
    ```bash
    aws budgets create-budget --profile $MGMT --region us-east-1 --account-id $MGMT_ID \
      --budget "{\"BudgetName\":\"saa-d4-cap-test\",\"BudgetLimit\":{\"Amount\":\"1\",\"Unit\":\"USD\"},\"TimeUnit\":\"MONTHLY\",\"BudgetType\":\"COST\",
        \"FilterExpression\":{\"Dimensions\":{\"Key\":\"LINKED_ACCOUNT\",\"Values\":[\"$DEV_ID\"]}}}" \
      --notifications-with-subscribers "[{\"Notification\":{\"NotificationType\":\"ACTUAL\",\"ComparisonOperator\":\"GREATER_THAN\",\"Threshold\":1,\"ThresholdType\":\"PERCENTAGE\"},
        \"Subscribers\":[{\"SubscriptionType\":\"EMAIL\",\"Address\":\"$ALERT_EMAIL\"}]}]"
    ```
    Delete it afterwards: `aws budgets delete-budget --profile $MGMT --region us-east-1 --account-id $MGMT_ID --budget-name saa-d4-cap-test`.
- [ ] **9.3 Test 4:** Project 2 step 4.5 in the dev account.
- [ ] **9.4 Test 5: break the dev read role and run the reporter.**
  - **Console path:** **IAM → Roles → saa-d4-cap-reporter-read (dev account) → Trust relationships → Edit trust policy →** change the ExternalId value → **Update policy**. Run the Lambda test. Restore the value.
  - **CLI/Boto3 path:** `aws iam update-assume-role-policy --profile $DEV --role-name saa-d4-cap-reporter-read --policy-document file://trust-broken.json`, then invoke the Lambda and read the JSON, then restore with `trust-good.json`.

#### Verify

The five command and output pairs are recorded in `docs/failure-tests.md`. Test 5's report lists dev with `status: unavailable`.

#### Cost trap and teardown

Delete the test budget. Restore the trust policy.

---

### Milestone 10: Decision records and teardown

#### Why this matters

The exam tip in the guide is to keep a one-page decision record for every project choice: options considered, the price used and its date, the measurement that decided it, and what changes if traffic doubles. Exam cost questions are the same exercise on a smaller canvas, and writing the records builds the habit of checking the requirement that rules an option out before comparing prices. The teardown is the second half: prove the workload stacks are gone and keep only the free governance pieces.

#### How it works

```
README: Q1 to Q4 answers, one decision record per choice (compute, purchasing, capacity mode, database, cache, NAT/endpoint, CDN, throttling, link model, tier per data class, environments, reporter location)
Teardown order (each account): CloudFront -> WAF -> ECS services -> ALB -> data (Aurora, cache, DynamoDB) -> endpoints -> VPC -> S3 -> ECR -> roles
Keep: SCPs, tag policy, budgets, anomaly monitor, tag activations (free).  Optionally delete the reporter and the read-only roles.
```

#### What changes

| File | What changes |
|---|---|
| `docs/decisions/*.md` | One page per choice |
| `README.md` | Index of the decision records, final cost table, evidence links |

#### Implementation checklist

- [ ] **10.1 Write the decision records** (template: options, price and date, measurement, what changes at 2x traffic).
- [ ] **10.2 Destroy the workload stacks in both accounts.**
  - **Console path:** in each member account, use the Project 2 step 9.4 and Project 3 teardown console lists (CloudFront disable then delete, WAF, ECS, ALB, ElastiCache, RDS, DynamoDB, VPC endpoints, VPC, S3 empty then delete, ECR, IAM roles).
  - **CLI/Boto3 path:**
    ```bash
    for B in saa-d4-cap-uploads-${PROD_ID} saa-d4-cap-logs-${PROD_ID}; do aws s3 rb s3://$B --force --profile $PROD; done   # empty first if auto_delete_objects is not set
    cd infra && cdk destroy --all -c env=prod --profile $PROD --force
    cdk destroy --all -c env=dev --profile $DEV --force
    ```
    Delete the Aurora cluster and any leftover snapshots by hand if the stack retains them.
- [ ] **10.3 Optionally remove the reporter** (schedule, function, roles, topic, bucket) and the read-only roles in the member accounts.
- [ ] **10.4 Confirm nothing is left in either account.**

#### Verify

```bash
for P in $PROD $DEV; do aws resourcegroupstaggingapi get-resources --profile $P --region ap-southeast-2 --tag-filters Key=Project,Values=saa-d4-cap --query 'ResourceTagMappingList[].ResourceARN'; done
# expect: [] for both (the read-only IAM roles and CDKToolkit resources may remain if you chose to keep them)
for P in $PROD $DEV; do aws ec2 describe-nat-gateways --profile $P --filter Name=state,Values=available --query 'NatGateways[].NatGatewayId'; done   # expect: [] and []
aws organizations list-policies --profile $MGMT --region us-east-1 --filter SERVICE_CONTROL_POLICY --query 'Policies[].Name'   # still lists the three capstone policies
```

#### Cost trap and teardown

An Elastic IP, an interface endpoint or a cache node left behind in either account bills hourly. Check both accounts (Section 7).

---

## 6. Definition of done (derived, checkable commands)

| # | Check | Command and expected result |
|---|---|---|
| 1 | Accounts | `aws organizations list-accounts` shows `swiftdrop-prod` and the Dev account `ACTIVE` |
| 2 | SCPs and tag policy | `aws organizations list-policies-for-target --target-id $DEV_ID --filter SERVICE_CONTROL_POLICY` lists the require-tags and dev-guardrails policies. `describe-effective-policy --policy-type TAG_POLICY` on both accounts shows the three keys |
| 3 | Guardrail behavior | The four dry-run commands in M2 return `UnauthorizedOperation` for the three denied cases and `DryRunOperation` for the tagged, allowed one |
| 4 | Budgets | `aws budgets describe-budgets` lists `saa-d4-cap-prod` (US$25) and `saa-d4-cap-dev` (US$15), each with ACTUAL and FORECASTED notifications and the account and tag filter |
| 5 | Prod network | `aws ec2 describe-nat-gateways --profile $PROD` has no `available` gateway. `describe-vpc-endpoints` lists S3, DynamoDB, `ecr.api`, `ecr.dkr`, `logs`. `check_nat_routes.py` exits 0 |
| 6 | Prod service and edge | `aws ecs describe-services` shows FARGATE base 2 and FARGATE_SPOT, ARM64 task definition, a target tracking policy. `curl -sI https://<dist>/status` shows `Hit from cloudfront` on the second call. `aws wafv2 get-web-acl-for-resource` returns the ACL |
| 7 | Prod storage | `head-object` on an upload shows `INTELLIGENT_TIERING`. `get-bucket-lifecycle-configuration` on the logs bucket shows the size filter, both transitions, the expiry and the abort rule |
| 8 | Dev schedule | `aws application-autoscaling describe-scheduled-actions --profile $DEV` shows the two actions in `Australia/Sydney`, and the one-time test drove desired count to 0 |
| 9 | Reporter | The JSON in the reports bucket has `cost_by_tag`, `nat_endpoint_bytes`, `storage_by_class`, `unattributed` and at least one `ranked_savings` entry. An SNS email arrived. With a broken role the dev account shows `unavailable` |
| 10 | Questions answered | README answers Q1 to Q4 with numbers, and contains one decision record per project choice |
| 11 | No commitments | `aws savingsplans describe-savings-plans --region us-east-1` returns none |
| 12 | Teardown | `aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=saa-d4-cap` returns nothing in both member accounts |

---

## 7. Cost and teardown

### Expected spend (derived, the guide gives no capstone estimate)

All figures are sums of guide prices (Sydney, 30 Nov 2026). They are my arithmetic, not guide statements.

| Environment | What bills while it exists | Hourly (derived) |
|---|---|---|
| Prod, full design | ALB 0.0252 + 2 IPv4 x 0.005, two Arm64 tasks 0.0237 (0.25 vCPU, 0.5 GB), Valkey 2 nodes x 0.0192, interface endpoints 6 AZ-endpoints x 0.013, WAF about 0.01, tasks' ENIs have no public IP | about US$0.19 an hour, plus Aurora about US$0.10 an hour while active, plus S3, CloudFront (inside the allowance) and DynamoDB (cents) |
| Dev, slim, tasks at zero | ALB 0.0252 + 2 x 0.005, one cache node 0.0192 | about US$0.054 an hour (US$39.70 a month) |
| Dev, slim, 1 task running | add one Fargate Arm task and its IPv4 | about US$0.07 an hour |
| Reporter, budgets, SCPs, tag policy, anomaly monitor | | free (Cost Explorer calls US$0.01 each, a handful a week) |

A four-hour prod session with a short load is about US$1 (derived: 4 x 0.19 plus Aurora while active), and both accounts together about US$1.50 if dev is also up. The proposed budgets (US$25 prod, US$15 dev) leave room for several sessions and a forgotten idle dev floor for part of a month. Adjust them at approval.

### Cost traps

| Trap | Why it bills | Guard |
|---|---|---|
| Dev at "zero" still bills | ALB, cache, endpoints are not task-based | Slim shape (A4) or destroy each session |
| Interface endpoints in prod | US$0.013 per AZ-hour each | Destroy with the workload stack |
| Two cache nodes | US$0.0192 an hour each | Destroy with the workload stack |
| ALB and IPv4 | Hourly plus US$0.005 per address | Destroy |
| WAF pricing model changes on 1 Feb 2027 | Per web ACL through January, per protected resource from February | Check on the build day |
| Aurora after resume | Bills at least the minimum while active | Idle it, delete at the end |
| Forgotten Elastic IP | Hourly when unattached | Not used here (no NAT) |
| CDK bootstrap stacks | Small storage in each account | Delete `CDKToolkit` last, only if you are done with CDK there |
| Workload in the management account | SCPs never apply, and billing mixes | Only the read-only reporter lives there |

### Full teardown (per account, console and CLI)

- **Console (each member account):** CloudFront (disable, wait, delete), AWS WAF (disassociate, delete), ECS (services, cluster), EC2 Load Balancers (ALB, target groups), ElastiCache (replication group, subnet group), RDS (instance then cluster), DynamoDB (tables), VPC (endpoints, then the VPC), S3 (empty, delete), ECR (repository), IAM (roles you created).
- **CLI:** `cdk destroy --all -c env=prod --profile $PROD --force`, `cdk destroy --all -c env=dev --profile $DEV --force`, then the step 10.2 and 10.3 commands. Management account (optional): delete the schedule, function, roles, topic, bucket, budgets and anomaly monitor, and detach and delete the SCPs and tag policy with `aws organizations detach-policy` and `delete-policy` if you no longer want them.

### After every session

- [ ] `aws resourcegroupstaggingapi get-resources --profile $PROD --tag-filters Key=Project,Values=saa-d4-cap` is empty (or lists only what you keep for tomorrow).
- [ ] Same for `$DEV`.
- [ ] No `available` NAT gateway, no `saa-d4-cap` ALB, no interface endpoints, no ElastiCache groups in either account.
- [ ] `aws budgets describe-budgets` shows the budgets you expect and no `saa-d4-cap-test`.
- [ ] The Project 1 budget `saa-d4-monthly` still exists.

---

## 8. Exam tie-in

### When to choose each service over its nearest alternative

| Service used | Choose it over | When |
|---|---|---|
| AWS Organizations with consolidated billing | Separate standalone accounts | One bill, pooled volume tiers, shared Savings Plans and reservations, and a place to attach SCPs |
| Service control policy | IAM policy, tag policy | You need an organization-wide limit on what any principal in an account may do, even admins. IAM grants permissions. An SCP only limits them |
| Tag policy | SCP | You need consistent tag keys and values. It does not require a tag to be present, so pair it with an SCP condition for presence |
| Separate production and development accounts | One account with tags | A billing, quota and permissions boundary, and a place for stricter dev guardrails |
| AWS Budgets per environment | Cost Explorer, one total budget | Alert or act when an environment crosses a threshold |
| Cost Anomaly Detection | A fixed budget | Unexpected spikes with no threshold in mind |
| Cost Categories split charges | Manual allocation | Central, rule-based allocation of shared or untagged cost |
| Savings Plan in the management account | In a member account | The discount and the unused hours are shared across the organization, with one owner for the risk |
| Compute Savings Plan | EC2 Instance Savings Plan | Fargate, Lambda and flexible families. Commit the always-on floor only |
| Gateway and interface endpoints, no NAT | NAT gateway per AZ | Traffic is AWS services only. Interface endpoints pay once the NAT hours saved exceed their hours |
| CloudFront Price Class All | Class 100 or 200 | Australian audience |
| WAF rate-based rule | In-app throttle | Per-IP burst. The app limit handles per-key |
| Scheduled scaling to zero | Always-on dev | Clock-predictable non-production, but only tasks stop billing |

### Exam-style scenarios this project makes concrete

1. **A company wants to prevent developers in a dev account from launching large instances or using unused Regions.** SCP attached to the dev OU or account (M2).
2. **The company wants every resource to carry a cost-center tag and wants untagged creates blocked.** SCP with a `Null` condition on `aws:RequestTag`. A tag policy alone does not require the tag (M2).
3. **Finance wants spend alerts per environment.** One Budget per environment filtered by linked account or tag, with forecast alerts (M3).
4. **A startup's dev environment is scaled to zero at night but the bill barely drops.** The ALB, cache and endpoints still bill hourly (M6).
5. **Where should the Savings Plan be purchased in a multi-account organization?** In the management account, so every account benefits, with a single owner for the risk (M8).

---

## 9. Risks and unverified items

| # | Item | Status |
|---|---|---|
| R1 | **Guide ambiguity.** "A development account follows the scheduled-off pattern" with the "same stack, scheduled to zero outside hours" does not zero the cost: ALB, cache nodes and interface endpoints bill 24 hours a day. This also sits against Project 2's "must not cost anything outside business hours" | Resolved with A4 and D4: slim dev shape, honest idle-floor arithmetic, option to destroy each session |
| R2 | **The guide has no capstone milestones, definition of done, cost or effort split.** All of Sections 5 to 7 are my derivation | Stated at the top. Review as a proposal |
| R3 | The tag-required SCP can only enforce actions that support `aws:RequestTag` on create. EC2, EBS and RDS create calls are commonly supported, but each action should be checked in the Service Authorization Reference | Plan limits the SCP to EC2 and RDS. Verified: tag policies do not enforce presence, SCPs can (AWS Cloud Operations blog and Knowledge Center) |
| R4 | The Region-deny `NotAction` list is a starting point | Compare with the AWS Control Tower Region-deny example before using. A missing global service breaks in dev |
| R5 | Budget `FilterExpression` tag key format (`user:Environment`) combined with `LINKED_ACCOUNT` in an `And` | The CreateBudget API example shows `user:Key`. The combined filter is untested here: confirm with `describe-budget` |
| R6 | Account creation and closure rules (waiting period, quotas) | Not verified here. Check the Organizations documentation before step 1.2, and ask first (D1) |
| R7 | Savings Plans return window: hourly commitment US$100 or less, bought within 7 days in the same calendar month (UTC), 10 returns a year per management account, requested by the purchasing management account | Verified in the Savings Plans documentation. Still do not buy |
| R8 | WAF pricing model switches on 1 February 2027 | Verified on the AWS WAF pricing page. Per-web-ACL figures come from an AWS solution cost page: confirm on build day |
| R9 | Cost Categories split-charge availability and syntax | Mentioned as an option. Not verified. The default rule-based split lives in the reporter |
| R10 | Interface endpoint `BytesProcessed` is the billed bytes (both directions) | Verified in the PrivateLink CloudWatch documentation |
| R11 | Management-account Lambda (D3) is a workload in the management account | Accepted for a read-only function. A tooling account is the production-grade answer |
| R12 | Free or Paid account plan | Joining Organizations upgrades a Free plan to Paid automatically (Domain 1 guide). The Domain 1 project already did this |
| R13 | Total effort is the guide's 10 to 15 hours for the whole capstone. The milestone split is mine | Do not treat as an estimate |
