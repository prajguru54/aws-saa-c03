# Plan: Domain 1, Project 1: A safe starting setup for a startup's AWS accounts (multi-account access foundation)

**Status:** Draft, awaiting user approval. Nothing in this plan has been built. No AWS resource, project folder, or commit exists yet.

## The goal in plain English

**What you are building:** Imagine a twelve-person startup that runs everything in one AWS account. Four engineers share one admin login, the owner login has no second sign-in step, and nobody can say who did what. You will set the company up properly. Production, development and experiments get separate accounts, using AWS Organizations (a way to group accounts and set rules over them). Everyone signs in as themselves, and every action is recorded where nobody can switch it off.

**Why it is worth building:** Last month a contractor's experiment started costly servers in an unused Region, and the bill arrived before anyone noticed. A compliance consultant now wants better habits before the first enterprise customer signs. Without them, one leaked shared key reaches everything.

**What you will have at the end:**
- Try to switch off the activity record from a development account, even as administrator, and be refused.
- Try to start a server in a banned Region and see it blocked.
- Give an outside security reviewer read-only access without creating a user or handing over keys.
- Get a morning report of missing second sign-in steps, old keys and unused roles.

**What you will learn for the exam:** You will recognise questions like "developers must not be able to turn off logging even as administrators" and know which setting answers them.

| Item | Value |
|---|---|
| Source of truth | `docs/domain/saa-c03-domain1-study-guide.html#project-1` (workshop), `#project-map` |
| Exam domain and task | Domain 1 (Design Secure Architectures), Task 1.1 (secure access to AWS resources) |
| Skills covered | 1.1.1 root user and MFA, 1.1.2 authorization model, 1.1.3 STS and cross-account roles, 1.1.4 multi-account strategy (SCPs, Control Tower comparison), 1.1.5 resource policies, 1.1.6 federation (decision only) |
| Project folder (created only after approval) | `multi-account-access-foundation/` |
| Region | `ap-southeast-2` for everything. Allowed by the Region deny SCP but not used in this project: `us-east-1`, `ap-southeast-4` (needed by Projects 2 and 3). Any other Region is a deliberate failure test (milestone 10) |
| Prerequisite reading | Guide chapter 1: [multi-account](docs/domain/saa-c03-domain1-study-guide.html#t11-multi-account), [policy types](docs/domain/saa-c03-domain1-study-guide.html#t11-policies), [evaluation logic](docs/domain/saa-c03-domain1-study-guide.html#t11-evaluation), [root user and MFA](docs/domain/saa-c03-domain1-study-guide.html#t11-root-mfa), [federation and Identity Center](docs/domain/saa-c03-domain1-study-guide.html#t11-federation), [STS and roles](docs/domain/saa-c03-domain1-study-guide.html#t11-sts-roles), [resource policies](docs/domain/saa-c03-domain1-study-guide.html#t11-resource-policies), [least privilege](docs/domain/saa-c03-domain1-study-guide.html#t11-least-privilege), and [CLI and Boto3 setup](docs/domain/saa-c03-domain1-study-guide.html#t0-cli-boto3) |
| Earlier projects whose modules get copied | None. This is the first project. Projects 2 and 3 deploy into the Dev account created here, but they do not import anything from this folder |
| Tooling | AWS CLI v2 (v1 entered maintenance on 5 Aug 2026, so do not use it), Python 3.13, `uv`, Node.js for the CDK CLI. WSL2 note: run `source .venv/bin/activate` after `uv sync` in this folder |

---

## 1. Goal and scope

### Technical inventory (reference, skip on first read)
The numbered list below is the reference inventory. The milestones explain each piece.

1. An AWS Organization (all features) with Security, Workloads (Dev, Prod), and Sandbox OUs and three new member accounts: Security, Dev, Sandbox.
2. Root user hardening and IAM centralized root access.
3. IAM Identity Center (organization instance, ap-southeast-2) with groups, permission sets, and assignments. No IAM users for people.
4. Two SCPs: a guardrail policy (root) and a Region deny policy (Workloads and Sandbox OUs).
5. An organization trail (multi-Region, log file validation) into a log archive bucket in the Security account.
6. A vendor cross-account role with an external ID, plus IAM Access Analyzer (organization and account analyzers).
7. A Boto3 access auditor, run on a laptop first, then on a daily EventBridge Scheduler schedule in the Security account, reporting to S3 and SNS.
8. CDK (Python) for the parts that keep changing, then measurement and failure tests.

### Out of scope

| Not in scope | Why |
|---|---|
| Deploying a Control Tower landing zone | Recurring Config, CloudTrail, and Service Catalog costs, hard to remove. Reading and a comparison table only (milestone 10) |
| Connecting a real directory (Entra ID, Active Directory) | AD Connector and AWS Managed Microsoft AD bill hourly, and changing the identity source can delete users and assignments. Decision note only (skill 1.1.6) |
| Putting the organization itself into CDK | A stack must never be able to delete the organization |
| Unused access analyzer | Paid per role and user, per analyzer. Optional, at most one |
| Prod OU contents | The OU exists and stays empty until Domain 2 |
| RCPs | Stretch idea only |

### Assumptions

- Your current AWS account is either standalone or already the management account of an organization you control. Milestone 1 finds out which, and the **single-account path** in each milestone covers the case where you cannot or will not create member accounts.
- You own a mail domain that accepts plus-addressed mail (`you+saa-d1-dev@yourdomain`) for the three member account root emails.
- Creating an organization makes this account the management account and the payer. SCPs never apply to it, so it stays empty of workloads. Free-plan accounts created on or after 15 July 2025 are upgraded to the Paid plan when they join Organizations (carried from the guide).
- Today is 30 Nov 2026. Prices and quotas are read from the AWS pages on the day, not from this plan.

---

## 2. Open decisions for you

| # | Decision | Options (one-line trade-off) | Default |
|---|---|---|---|
| D1 | Deployment target for the auditor | **Lambda zip + EventBridge Scheduler** (seconds per account, no VPC, cents) / Lambda container image (only for heavy dependencies) / ECS Fargate scheduled task (no 15-minute limit, needs VPC and endpoints or NAT) / Step Functions Distributed Map over a Lambda (parallel fan-out, more parts, right at hundreds of accounts) / EC2 with cron (idle instance to patch) | Lambda zip |
| D1b | Dropped options | ECS on EC2 and EKS (always-on cluster, EKS charges per cluster hour). App Runner is closed to new customers since 30 Apr 2026 | n/a |
| D2 | IaC tool (milestone 8) | **AWS CDK Python** (your tool, L1 constructs for Organizations and Identity Center) / CloudFormation + StackSets (native types for every piece, verbose) / Terraform (common for org code, you protect the state file) / SAM (auditor Lambda only) / console and CLI scripts (milestones 2 to 7 already use them) | CDK Python in `infra/` |
| D3 | Interface | **CLI script `uv run access-auditor` + S3 JSON report + SNS email** / API Gateway + Lambda (on-demand trigger, one more API to secure) / FastAPI dashboard (needs hosting and auth, stretch) | CLI + S3 + SNS |
| D4 | Account layout | **Three member accounts** (Security, Dev, Sandbox) / single-account path (permissions boundary and IAM roles stand in for SCPs and OUs) | Three accounts |
| D5 | Unit tests | Do you want unit tests? The workshop's definition of done includes `uv run pytest` with `botocore.stub.Stubber`. If you say no, that line is dropped and the plan stays otherwise unchanged | **Not assumed. Please answer yes or no** |
| D6 | Existing console-made SCPs and permission sets in milestone 8 | `cdk import` (keeps attachments) / delete and recreate from code (both are cheap to recreate). Admin permission set stays console-managed in every case, so a bad deploy cannot lock you out | `cdk import` for SCPs, recreate Developer and ReadOnly |
| D7 | Monthly budget amount | USD 25 with alerts at 80 percent actual and 100 percent forecast (my choice, the guide only says "a monthly budget") | USD 25 |

---

## 3. Architecture

### 3.1 Account structure

```mermaid
flowchart TB
  MGMT["Management account (your existing account)"] --> ROOT["Organization root"]
  ROOT --> SECOU["Security OU"]
  ROOT --> WLOU["Workloads OU"]
  ROOT --> SBOU["Sandbox OU"]
  SECOU --> SEC["Security account: log archive bucket, Access Analyzer admin, auditor"]
  WLOU --> DEVOU["Dev OU"]
  WLOU --> PRODOU["Prod OU (empty until Domain 2)"]
  DEVOU --> DEV["Dev account: workloads, SaaD1VendorAudit role"]
  SBOU --> SBX["Sandbox account: experiments, plays the vendor"]
  G1["SCP saa-d1-guardrails: deny leave org, deny trail and GuardDuty tampering, deny root"] -.->|"attached at root"| ROOT
  G2["SCP saa-d1-region-deny: ap-southeast-2 plus approved Regions"] -.->|"attached to OUs"| WLOU
  G2 -.->|"attached to OUs"| SBOU
```

The guardrail SCP sits at the root and reaches every member account, including future ones. The Region deny SCP sits on Workloads and Sandbox. The Security OU has no Region deny so the security tooling keeps working while you test. SCPs never apply to the management account.

### 3.2 Access and audit path

```mermaid
flowchart LR
  ENG["Engineer, signs in with MFA"] --> IDC["IAM Identity Center (ap-southeast-2)"]
  IDC -->|"Developer permission set"| DEVROLE["AWSReservedSSO_Developer role in Dev"]
  IDC -->|"ReadOnly permission set"| ROROLE["AWSReservedSSO_ReadOnly role in Security"]
  VEN["Vendor (Sandbox account)"] -->|"sts:AssumeRole with ExternalId"| VROLE["SaaD1VendorAudit role in Dev"]
  SCHED["EventBridge Scheduler, daily 02:00"] --> FN["Access auditor Lambda in Security"]
  FN -->|"sts:AssumeRole"| AUD["SaaD1AccessAuditor role in every account"]
  FN --> AA["Access Analyzer organization analyzer"]
  FN --> OUT["Report in S3 and an SNS email"]
  ALL["API calls in every account"] --> TRAIL["Organization trail saa-d1-org-trail"]
  TRAIL --> LOGS["Log archive bucket in Security account"]
```

### 3.3 Data path in plain English

An engineer opens the Identity Center access portal, signs in with password and MFA, and picks Dev with the Developer permission set. Identity Center has already created `AWSReservedSSO_Developer_<suffix>` in Dev and the portal returns short-lived credentials for it. Nobody has an IAM user, so there is no key to leak, and offboarding means removing the person from a group in one place. Every call lands in the organization trail, which the management account owns and which writes to a bucket in the Security account. A Dev administrator cannot stop it, because the trail does not belong to Dev and the guardrail SCP denies `cloudtrail:StopLogging` and `cloudtrail:DeleteTrail`.

The vendor never gets a user. Its account calls `sts:AssumeRole` on `SaaD1VendorAudit` in Dev with the external ID the vendor issued. The role's trust policy is a resource policy and is the only thing that lets an outsider in. At 02:00 each day the auditor Lambda in the Security account lists the organization's accounts, assumes `SaaD1AccessAuditor` in each ACTIVE account, runs five checks, merges active Access Analyzer findings, writes a JSON report to S3, and publishes to SNS if any check failed or any account was "not audited".

### 3.4 Control Tower comparison (reading, filled in at milestone 10)

| Piece in this project | What Control Tower does instead |
|---|---|
| OUs and member accounts via CLI | Security OU with Log Archive and Audit accounts, Account Factory (Service Catalog) |
| Hand-written guardrail and Region deny SCPs | Preventive controls (SCPs and RCPs, some declarative policies) and a managed Region deny control |
| Nothing equivalent | Detective controls (Config rules) and proactive controls (CloudFormation hooks) |
| Organization trail you create | Organization trail it creates and manages, into the Log Archive account |
| Identity Center you configure | Sets it up by default with preconfigured groups (you can opt out) |
| Your access auditor | Partly covered by detective controls and the dashboard, custom checks still needed |

---

## 4. Conventions used by every checklist

```bash
cd ~/Learning/aws/aws-saa-c03/multi-account-access-foundation   # exists only after approval
export AWS_REGION=ap-southeast-2 AWS_DEFAULT_REGION=ap-southeast-2
export ME=<yourname>                       # lowercase letters and digits, used in globally unique S3 names
export EMAIL_USER=<you> EMAIL_DOMAIN=<yourdomain.example>   # for you+saa-d1-<name>@domain
export ALERT_EMAIL="$EMAIL_USER@$EMAIL_DOMAIN"
# Account IDs are always read from AWS, never typed:
export MGMT_ID=$(aws sts get-caller-identity --query Account --output text)   # run once, in the management account
```

| Profile | Account | Permission set | Created in |
|---|---|---|---|
| (default, original credentials) | Management | whatever you use today | before milestone 3 |
| `saa-d1-mgmt` | Management | Admin | milestone 3 |
| `saa-d1-sec` | Security | Admin | milestone 3 |
| `saa-d1-sec-ro` | Security | ReadOnly (+ inline `sts:AssumeRole`, see milestone 7) | milestone 3 |
| `saa-d1-dev` | Dev | Developer | milestone 3 |
| `saa-d1-dev-admin` | Dev | Admin | milestone 3 |
| `saa-d1-sbx-admin` | Sandbox | Admin | milestone 3 |

Until milestone 3 exists, reach a member account with the role Organizations creates in it: console **Switch role** (account ID, role `OrganizationAccountAccessRole`), or `aws sts assume-role --role-arn arn:aws:iam::$DEV_ID:role/OrganizationAccountAccessRole --role-session-name bootstrap`. SCPs apply to that role too.

All resources are tagged `Project=saa-d1`. Policy JSON files live in `policies/` inside the project folder.

---

## 5. Milestones

### Milestone 1: Check where your account stands, secure the root user, set a budget

**Skill:** 1.1.1. **Cost:** none.

#### Why this matters
Four engineers share an IAM user `admin` with a two-year-old key that also sits in a CI system, and the root user has no MFA. If that key leaks, whoever holds it can create GPU instances in an unused Region before anyone notices. Separately, if you run `create-organization` in an account that is already a member of someone else's organization, the call fails and you lose a morning. Find out first.

#### How it works
```
aws organizations describe-organization
   |-- AWSOrganizationsNotInUseException ........ standalone: you may create an organization (milestone 2)
   |-- MasterAccountId == your account ID ....... you already manage one: list existing SCPs before adding any
   '-- MasterAccountId == some other account .... someone else controls you: use the single-account path
```
Root MFA is a console-only action (root sign-in, Security credentials). A passkey or security key is strongest. Deleting root access keys is also console-only. The budget is the safety net for every later milestone.

#### What changes
| File | What changes |
|---|---|
| `multi-account-access-foundation/` | New project folder created from the repo template: `pyproject.toml`, `.python-version`, `src/access_auditor/`, `tests/`, `infra/`, `policies/`, `README.md`, `.gitignore` |
| `README.md` | "Account state" note: standalone, management, or member |
| `policies/budget.json`, `policies/budget-notifications.json` | Budget definition |

#### Implementation checklist
1. [ ] **Create the project folder.** `uv init multi-account-access-foundation && cd multi-account-access-foundation && uv add boto3 && uv add --dev pytest` then `mkdir -p src/access_auditor tests infra policies`. Add a `.gitignore` with `.venv/`, `cdk.out/`, `*.pyc`, `.env`. (Local only. Nothing is staged or committed.)
2. [ ] **Identify the account state.**
   - **Console path:** **Services → AWS Organizations**. A "Create an organization" button means standalone. A dashboard with an account list means you manage one. A message that your account is a member means someone else's organization.
   - **CLI path:**
     ```bash
     aws sts get-caller-identity
     aws organizations describe-organization
     ```
     Expected for a standalone account: `An error occurred (AWSOrganizationsNotInUseException) when calling the DescribeOrganization operation: Your account is not a member of an organization.`
3. [ ] **Enable MFA on the root user and delete root access keys.**
   - **Console path:** sign in as root, then account name (top right) → **Security credentials → Multi-factor authentication (MFA) → Assign MFA device**, choose **Passkey or security key**. In the same page, **Access keys**: delete any listed key.
   - **CLI path:** no CLI action exists for root MFA or root keys. Verify with:
     ```bash
     aws iam get-account-summary --query 'SummaryMap.{RootMFA:AccountMFAEnabled,RootKeys:AccountAccessKeysPresent}'
     ```
     Expected: `{"RootMFA": 1, "RootKeys": 0}`.
4. [ ] **Look for an existing trail** (a second copy of management events is billed, milestone 5 removes it).
   - **Console path:** **Services → CloudTrail → Trails**.
   - **CLI path:** `aws cloudtrail describe-trails --query 'trailList[].[Name,IsMultiRegionTrail,IsOrganizationTrail]' --output table`
5. [ ] **Create a monthly budget with an email alert** (decision D7).
   - **Console path:** **Services → Billing and Cost Management → Budgets → Create budget → Customize (advanced) → Cost budget → Budget name `saa-d1-monthly` → Period Monthly → Budgeting method Fixed → Budgeted amount 25 → Next → Add an alert threshold → Threshold 80% of budgeted amount, Trigger Actual → Email recipients → Create budget**.
   - **CLI path:**
     ```bash
     cat > policies/budget.json <<'EOF'
     {"BudgetName":"saa-d1-monthly","BudgetLimit":{"Amount":"25","Unit":"USD"},"TimeUnit":"MONTHLY","BudgetType":"COST"}
     EOF
     cat > policies/budget-notifications.json <<EOF
     [{"Notification":{"NotificationType":"ACTUAL","ComparisonOperator":"GREATER_THAN","Threshold":80,"ThresholdType":"PERCENTAGE"},"Subscribers":[{"SubscriptionType":"EMAIL","Address":"$ALERT_EMAIL"}]},
      {"Notification":{"NotificationType":"FORECASTED","ComparisonOperator":"GREATER_THAN","Threshold":100,"ThresholdType":"PERCENTAGE"},"Subscribers":[{"SubscriptionType":"EMAIL","Address":"$ALERT_EMAIL"}]}]
     EOF
     aws budgets create-budget --account-id "$MGMT_ID" --budget file://policies/budget.json \
       --notifications-with-subscribers file://policies/budget-notifications.json
     aws budgets describe-budgets --account-id "$MGMT_ID" --query 'Budgets[].BudgetName'
     ```
     Expected: `["saa-d1-monthly"]`.

**Single-account path:** same steps. Skip the organization check result and continue at milestone 3's single-account variant.

**Cost trap / teardown:** a budget costs nothing for the first budgets on an account. Keep it, Projects 2 and 3 reuse it.

---

### Milestone 2: Create the organization, OUs, centralized root access, and member accounts

**Skills:** 1.1.1, 1.1.4. **Cost:** none (accounts and OUs are free).

#### Why this matters
A contractor's experiment launched GPU instances in the same account that holds production data. When everything shares one account, one mistake reaches everything and one bill hides the culprit. The account is the strongest isolation boundary in AWS, and OUs let you attach policy to groups of accounts once. Doing centralized root access before creating accounts means the new accounts never have a root password to protect.

#### How it works
```
create-organization (ALL features)
   -> enable trusted access for iam.amazonaws.com
   -> enable-organizations-root-credentials-management + enable-organizations-root-sessions
   -> create 5 OUs (Security, Workloads, Dev, Prod, Sandbox)
   -> create-account x3 (async: poll describe-create-account-status) -> move-account into OU
Later, a rare root task: sts:AssumeRoot from the management account gives a short root session,
scoped by a task policy (for example IAMAuditRootUserCredentials), instead of a stored root password.
```
Account creation takes a few minutes. A created account must be at least 4 days old before it can leave the organization. New organizations start with a quota of 10 accounts (check the Organizations quotas page).

#### What changes
| File | What changes |
|---|---|
| `README.md` | Table of account names, OUs, and the root email used (emails only, never IDs or passwords) |
| `scripts/create_org.sh` (new) | The CLI sequence below, rerunnable, for the record |

#### Implementation checklist
1. [ ] **Create the organization with all features.**
   - **Console path:** **Services → AWS Organizations → Create an organization**. The console creates it with all features by default.
   - **CLI path:**
     ```bash
     aws organizations create-organization --feature-set ALL
     export ROOT_ID=$(aws organizations list-roots --query 'Roots[0].Id' --output text)
     export ORG_ID=$(aws organizations describe-organization --query 'Organization.Id' --output text)
     aws organizations describe-organization --query 'Organization.FeatureSet'
     ```
     Expected: `"ALL"`. Check the verification email AWS sends to the management account's root address, or account creation is limited.
2. [ ] **Create the OUs.**
   - **Console path:** **AWS Organizations → AWS accounts → select Root → Actions → Organizational unit → Create new**, name `Security`; repeat for `Workloads` and `Sandbox`; then select Workloads → **Actions → Create new** for `Dev` and `Prod`.
   - **CLI path:**
     ```bash
     SEC_OU=$(aws organizations create-organizational-unit --parent-id $ROOT_ID --name Security --tags Key=Project,Value=saa-d1 --query OrganizationalUnit.Id --output text)
     WL_OU=$(aws organizations create-organizational-unit --parent-id $ROOT_ID --name Workloads --tags Key=Project,Value=saa-d1 --query OrganizationalUnit.Id --output text)
     SBX_OU=$(aws organizations create-organizational-unit --parent-id $ROOT_ID --name Sandbox --tags Key=Project,Value=saa-d1 --query OrganizationalUnit.Id --output text)
     DEV_OU=$(aws organizations create-organizational-unit --parent-id $WL_OU --name Dev --tags Key=Project,Value=saa-d1 --query OrganizationalUnit.Id --output text)
     PROD_OU=$(aws organizations create-organizational-unit --parent-id $WL_OU --name Prod --tags Key=Project,Value=saa-d1 --query OrganizationalUnit.Id --output text)
     aws organizations list-organizational-units-for-parent --parent-id $ROOT_ID --query 'OrganizationalUnits[].Name'
     ```
     Expected: `["Security","Workloads","Sandbox"]` (order may vary).
3. [ ] **Turn on trusted access for IAM and centralized root access.**
   - **Console path:** **AWS Organizations → Services → AWS Identity and Access Management → Enable trusted access**. Then **IAM → Root access management → Enable** and tick both **Root credentials management** and **Privileged root actions in member accounts**. (The IAM page shows disabled until trusted access is on.)
   - **CLI path:**
     ```bash
     aws organizations enable-aws-service-access --service-principal iam.amazonaws.com
     aws iam enable-organizations-root-credentials-management
     aws iam enable-organizations-root-sessions
     aws iam list-organizations-features
     ```
     Expected: `"EnabledFeatures": ["RootCredentialsManagement", "RootSessions"]`.
4. [ ] **Create the Security, Dev, and Sandbox accounts.**
   - **Console path:** **AWS Organizations → AWS accounts → Add an AWS account → Create an AWS account**. Fields: **AWS account name** `saa-d1-security`, **Email address of the account's owner** `you+saa-d1-security@yourdomain`, **IAM role name** `OrganizationAccountAccessRole`, **Tags** `Project=saa-d1`. Repeat for `saa-d1-dev` and `saa-d1-sandbox`.
   - **CLI path:**
     ```bash
     for NAME in security dev sandbox; do
       aws organizations create-account \
         --email "$EMAIL_USER+saa-d1-$NAME@$EMAIL_DOMAIN" --account-name "saa-d1-$NAME" \
         --role-name OrganizationAccountAccessRole --tags Key=Project,Value=saa-d1
     done
     aws organizations list-create-account-status --states IN_PROGRESS SUCCEEDED \
       --query 'CreateAccountStatuses[].[AccountName,State,AccountId]' --output table
     ```
     Repeat the last command until all three show `SUCCEEDED`, then:
     ```bash
     export SEC_ID=$(aws organizations list-accounts --query "Accounts[?Name=='saa-d1-security'].Id" --output text)
     export DEV_ID=$(aws organizations list-accounts --query "Accounts[?Name=='saa-d1-dev'].Id" --output text)
     export SBX_ID=$(aws organizations list-accounts --query "Accounts[?Name=='saa-d1-sandbox'].Id" --output text)
     ```
5. [ ] **Move each account into its OU.**
   - **Console path:** **AWS accounts →** tick the account **→ Actions → Move →** choose the OU.
   - **CLI path:**
     ```bash
     aws organizations move-account --account-id $SEC_ID --source-parent-id $ROOT_ID --destination-parent-id $SEC_OU
     aws organizations move-account --account-id $DEV_ID --source-parent-id $ROOT_ID --destination-parent-id $DEV_OU
     aws organizations move-account --account-id $SBX_ID --source-parent-id $ROOT_ID --destination-parent-id $SBX_OU
     aws organizations list-accounts-for-parent --parent-id $DEV_OU --query 'Accounts[].Name'
     ```
     Expected: `["saa-d1-dev"]`.
6. [ ] **(Optional demo of a root session)**: `aws sts assume-root --target-principal $DEV_ID --task-policy-arn arn=arn:aws:iam::aws:policy/root-task/IAMAuditRootUserCredentials --duration-seconds 900`. Shows what replaces a stored root password. Verify the task policy name with `aws iam list-policies --scope AWS --path-prefix /root-task/` first.

**Single-account path:** skip steps 1, 2, 4, 5. Model environments as tags `Env=dev` and `Env=sandbox` that later policies use as conditions.

**Cost trap / teardown:** none billable. Member accounts keep counting against the 10-account quota for 90 days after `close-account`, and closing is limited to 3 at a time.

---

### Milestone 3: Move people to IAM Identity Center

**Skills:** 1.1.2, 1.1.3, 1.1.6. **Cost:** none.

#### Why this matters
The shared `admin` IAM user cannot be attributed to a person, cannot be offboarded cleanly, and its key is the leak waiting to happen. Identity Center gives each person one MFA-protected sign-in and short-lived credentials per account, and a group membership change is the whole offboarding procedure.

#### How it works
```
User (in Identity Center directory) --member of--> Group (Admins | Developers | Auditors)
Group + Permission set + Account  = Assignment
Assignment -> Identity Center creates role AWSReservedSSO_<PermissionSet>_<suffix> in that account
Portal sign-in (password + MFA) -> short-lived credentials for that role (Developer: 4 hours)
```
The caller sees `aws sts get-caller-identity` return `arn:aws:sts::<ACCT>:assumed-role/AWSReservedSSO_Developer_<suffix>/<user>`. If the company used Entra ID or on-premises AD, only the **identity source** changes (SAML 2.0 and SCIM for an external IdP, AD Connector or AWS Managed Microsoft AD for Active Directory). The permission sets and assignments stay.

#### What changes
| File | What changes |
|---|---|
| `~/.aws/config` | Seven SSO profiles (see section 4) |
| `README.md` | Design note: two sentences on Entra ID or AD |
| `policies/readonly-assume-auditor.json` | Inline policy for the ReadOnly permission set, added in milestone 7 |

#### Implementation checklist
1. [ ] **Enable the organization instance and MFA.** (Console only: `sso-admin create-instance` is rejected in a management account.)
   - **Console path:** sign in to the management account, set the Region selector to **Asia Pacific (Sydney)**, **Services → IAM Identity Center → Enable**, choose **Enable with AWS Organizations**. When asked whether to enable management of AWS account access, choose **Yes** (permission sets need it; it can also be turned on later under Settings). Then **Settings → Authentication → Multi-factor authentication → Configure → Prompt users for MFA: Every time they sign in (always-on)**, allowed types Authenticator apps and Security keys, **Save changes**.
   - **CLI path (verification only):**
     ```bash
     aws sso-admin list-instances --query 'Instances[0].[InstanceArn,IdentityStoreId]' --output text
     export IDC_ARN=$(aws sso-admin list-instances --query 'Instances[0].InstanceArn' --output text)
     export IDS_ID=$(aws sso-admin list-instances --query 'Instances[0].IdentityStoreId' --output text)
     ```
2. [ ] **Create groups and one user (you).**
   - **Console path:** **IAM Identity Center → Groups → Create group** `Admins`, then `Developers`, then `Auditors`. **Users → Add user**, enter your name and email, add to `Admins`, `Developers`, `Auditors`.
   - **CLI path:**
     ```bash
     for G in Admins Developers Auditors; do
       aws identitystore create-group --identity-store-id $IDS_ID --display-name $G --description "saa-d1 $G"
     done
     export ADMINS_ID=$(aws identitystore list-groups --identity-store-id $IDS_ID --query "Groups[?DisplayName=='Admins'].GroupId" --output text)
     export DEVS_ID=$(aws identitystore list-groups --identity-store-id $IDS_ID --query "Groups[?DisplayName=='Developers'].GroupId" --output text)
     export AUDITORS_ID=$(aws identitystore list-groups --identity-store-id $IDS_ID --query "Groups[?DisplayName=='Auditors'].GroupId" --output text)
     export USER_ID=$(aws identitystore create-user --identity-store-id $IDS_ID --user-name "$ME" \
       --display-name "$ME" --name Formatted="$ME saa-d1",GivenName="$ME",FamilyName=saa-d1 \
       --emails Value="$ALERT_EMAIL",Type=work,Primary=true --query UserId --output text)
     for G in $ADMINS_ID $DEVS_ID $AUDITORS_ID; do
       aws identitystore create-group-membership --identity-store-id $IDS_ID --group-id $G --member-id UserId=$USER_ID
     done
     ```
     Then send yourself the password setup email: console **Users → your user → Reset password → Send an email**. There is no CLI for the email.
3. [ ] **Create the permission sets** Admin (AdministratorAccess), Developer (PowerUserAccess, 4-hour session), ReadOnly (ReadOnlyAccess).
   - **Console path:** **IAM Identity Center → Permission sets → Create permission set → Predefined permission set →** choose the policy **→ Next → Permission set name** `Admin` / `Developer` / `ReadOnly` **→ Session duration** (Developer: 4 hours) **→ Create**.
   - **CLI path:**
     ```bash
     mk_ps() { aws sso-admin create-permission-set --instance-arn $IDC_ARN --name "$1" --session-duration "$2" \
                 --query PermissionSet.PermissionSetArn --output text; }
     ADMIN_PS=$(mk_ps Admin PT1H);  aws sso-admin attach-managed-policy-to-permission-set --instance-arn $IDC_ARN --permission-set-arn $ADMIN_PS --managed-policy-arn arn:aws:iam::aws:policy/AdministratorAccess
     DEV_PS=$(mk_ps Developer PT4H); aws sso-admin attach-managed-policy-to-permission-set --instance-arn $IDC_ARN --permission-set-arn $DEV_PS --managed-policy-arn arn:aws:iam::aws:policy/PowerUserAccess
     RO_PS=$(mk_ps ReadOnly PT1H);  aws sso-admin attach-managed-policy-to-permission-set --instance-arn $IDC_ARN --permission-set-arn $RO_PS --managed-policy-arn arn:aws:iam::aws:policy/ReadOnlyAccess
     ```
4. [ ] **Assign groups to accounts:** Admins to every account, Developers to Dev and Sandbox, Auditors (ReadOnly) to every account.
   - **Console path:** **IAM Identity Center → AWS accounts →** tick the accounts **→ Assign users or groups →** select the group **→ Next →** select the permission set **→ Submit**.
   - **CLI path:**
     ```bash
     assign() { aws sso-admin create-account-assignment --instance-arn $IDC_ARN --target-id "$1" --target-type AWS_ACCOUNT \
                  --permission-set-arn "$2" --principal-type GROUP --principal-id "$3"; }
     for A in $MGMT_ID $SEC_ID $DEV_ID $SBX_ID; do assign $A $ADMIN_PS $ADMINS_ID; assign $A $RO_PS $AUDITORS_ID; done
     for A in $DEV_ID $SBX_ID; do assign $A $DEV_PS $DEVS_ID; done
     aws sso-admin list-account-assignments --instance-arn $IDC_ARN --account-id $DEV_ID --permission-set-arn $DEV_PS
     ```
     Assignments provision asynchronously. Check one with `aws sso-admin describe-account-assignment-creation-status --instance-arn $IDC_ARN --account-assignment-creation-request-id <ID_FROM_CREATE_OUTPUT>` until `Status` is `SUCCEEDED` (console: the account shows the assignment without a spinner).
5. [ ] **Sign in and create the profiles.**
   - **Console path:** open the **AWS access portal URL** shown on the Identity Center **Dashboard**, sign in, register an MFA device, and open **Dev → Developer → Management console**.
   - **CLI path:**
     ```bash
     aws configure sso --profile saa-d1-mgmt      # SSO start URL from the dashboard, region ap-southeast-2, pick management account + Admin
     aws configure sso --profile saa-d1-dev       # Dev + Developer
     aws configure sso --profile saa-d1-dev-admin # Dev + Admin
     aws configure sso --profile saa-d1-sec       # Security + Admin
     aws configure sso --profile saa-d1-sec-ro    # Security + ReadOnly
     aws configure sso --profile saa-d1-sbx-admin # Sandbox + Admin
     aws sso login --profile saa-d1-dev
     aws sts get-caller-identity --profile saa-d1-dev
     ```
     Expected: an ARN containing `AWSReservedSSO_Developer`.
6. [ ] **Retire the old IAM users, only after step 5 works.**
   - **Console path:** **IAM → Users →** each human user **→ Security credentials → Make inactive** for keys, then **Delete**.
   - **CLI path:** `aws iam list-access-keys --user-name admin`, then `aws iam update-access-key --user-name admin --access-key-id <KEY_ID> --status Inactive`, wait a day, then `aws iam delete-access-key` and `aws iam delete-user`. Also remove the key from the CI system.
7. [ ] **Write the federation design note** (two sentences) in the README: what changes with Entra ID (identity source switches to an external IdP over SAML 2.0 and SCIM, permission sets stay) or on-premises AD (AD Connector or AWS Managed Microsoft AD, billed hourly).

**Single-account path:** Identity Center account instances cannot grant AWS account access. Create IAM roles `SaaD1Admin`, `SaaD1Developer`, `SaaD1ReadOnly` whose trust policies require `aws:MultiFactorAuthPresent`, then switch into them from one IAM user with MFA.
- **Console path:** **IAM → Roles → Create role → Custom trust policy**, paste a trust policy with `"Condition":{"Bool":{"aws:MultiFactorAuthPresent":"true"}}` for your user ARN, attach AdministratorAccess, PowerUserAccess, or ReadOnlyAccess, name the role.
- **CLI path:** `aws iam create-role --role-name SaaD1Developer --assume-role-policy-document file://policies/single-trust-mfa.json` then `aws iam attach-role-policy --role-name SaaD1Developer --policy-arn arn:aws:iam::aws:policy/PowerUserAccess`.

**Cost trap / teardown:** Identity Center has no additional charge. Do not switch this instance's identity source later, it can remove users, groups, and assignments.

---
### Milestone 4: Attach SCP guardrails and test them in Sandbox first

**Skill:** 1.1.4. **Cost:** none.

#### Why this matters
A contractor launches GPU instances in a Region nobody watches. A developer with `AdministratorAccess` in Dev stops the CloudTrail trail "to save money". Neither can be prevented with IAM policies inside the account, because an administrator can edit those. An SCP is a ceiling set from outside the account that no principal inside it can raise. The same power cuts the other way: a wrong Region deny at the root can lock every account out of IAM and STS, which is why Sandbox goes first.

#### How it works
```
Request in a member account
  1. explicit Deny anywhere (SCP, identity policy, boundary, session, resource) -> DENY
  2. SCP chain root -> OU -> account must each ALLOW (FullAWSAccess stays attached) -> else DENY
  3. then identity/resource policies must grant -> else DENY
SCPs never grant. SCPs never apply to the management account. SCPs do not affect service-linked roles.
```
Caller sees: `An error occurred (UnauthorizedOperation) ... with an explicit deny in a service control policy`. Quotas: SCP document up to 10,240 characters (whitespace counts when saved by CLI or SDK, the console strips it), at most 10 SCPs attached directly per root, OU, or account.

#### What changes
| File | What changes |
|---|---|
| `policies/guardrail-scp.json` | New: deny leave org, deny trail and GuardDuty tampering, deny root without an AssumeRoot session |
| `policies/region-deny-scp.json` | New: Region deny with a `NotAction` exemption list for global services |
| `README.md` | Record which Regions are allowed and why (`us-east-1` for CloudFront ACM, `ap-southeast-4` for Project 3 replication) |

#### Implementation checklist
1. [ ] **Write the guardrail SCP** (workshop section "The guardrail SCP", verbatim).
   ```bash
   cat > policies/guardrail-scp.json <<'EOF'
   {"Version":"2012-10-17","Statement":[
     {"Sid":"DenyLeavingOrganization","Effect":"Deny","Action":"organizations:LeaveOrganization","Resource":"*"},
     {"Sid":"DenyAuditTampering","Effect":"Deny","Action":["cloudtrail:StopLogging","cloudtrail:DeleteTrail","cloudtrail:UpdateTrail","cloudtrail:PutEventSelectors","guardduty:DeleteDetector","guardduty:DisassociateFromAdministratorAccount"],"Resource":"*"},
     {"Sid":"DenyRootUser","Effect":"Deny","Action":"*","Resource":"*","Condition":{"ArnLike":{"aws:PrincipalArn":"arn:aws:iam::*:root"},"Null":{"aws:AssumedRoot":"true"}}}]}
   EOF
   ```
2. [ ] **Write the Region deny SCP.** Start from the current AWS example (the Organizations guide links to the `aws-samples/service-control-policy-examples` repository), because the list of global services changes. The list below is the guide's chapter 1 list with the three approved Regions.
   ```bash
   cat > policies/region-deny-scp.json <<'EOF'
   {"Version":"2012-10-17","Statement":[{"Sid":"DenyOutsideApprovedRegions","Effect":"Deny",
     "NotAction":["iam:*","organizations:*","sts:*","sso:*","account:*","support:*","budgets:*","ce:*","cur:*","health:*","cloudfront:*","route53:*","route53domains:*","acm:*","waf:*","wafv2:*","shield:*","globalaccelerator:*","s3:GetAccountPublic*","s3:ListAllMyBuckets"],
     "Resource":"*",
     "Condition":{"StringNotEquals":{"aws:RequestedRegion":["ap-southeast-2","us-east-1","ap-southeast-4"]},
                  "ArnNotLike":{"aws:PrincipalArn":["arn:aws:iam::*:role/SaaD1BreakGlass"]}}}]}
   EOF
   ```
   If you use Bedrock cross-Region inference from a member account, its Regions (and `unspecified` for global inference) must also be allowed, see the AWS Bedrock cross-Region SCP guidance.
3. [ ] **Validate both policies** with IAM Access Analyzer policy validation.
   - **Console path:** **AWS Organizations → Policies → Service control policies → Create policy**, paste the JSON, and read the validation findings shown under the editor (confirm in the current console, the CLI is authoritative).
   - **CLI path:**
     ```bash
     for F in guardrail-scp region-deny-scp; do
       aws accessanalyzer validate-policy --policy-type SERVICE_CONTROL_POLICY \
         --policy-document file://policies/$F.json --query 'findings[].[findingType,issueCode]' --output text
     done
     ```
     Expected: no `ERROR` or `SECURITY_WARNING` lines (suggestions are acceptable).
4. [ ] **Enable the SCP policy type and create the policies.**
   - **Console path:** **AWS Organizations → Policies → Service control policies → Enable service control policies**, then **Create policy**, name `saa-d1-guardrails` (and `saa-d1-region-deny`), paste the JSON, tag `Project=saa-d1`, **Create policy**.
   - **CLI path:**
     ```bash
     aws organizations enable-policy-type --root-id $ROOT_ID --policy-type SERVICE_CONTROL_POLICY
     export GUARD_POL=$(aws organizations create-policy --name saa-d1-guardrails --description "saa-d1 guardrails" \
       --type SERVICE_CONTROL_POLICY --content file://policies/guardrail-scp.json --tags Key=Project,Value=saa-d1 \
       --query Policy.PolicySummary.Id --output text)
     export REGION_POL=$(aws organizations create-policy --name saa-d1-region-deny --description "saa-d1 Region deny" \
       --type SERVICE_CONTROL_POLICY --content file://policies/region-deny-scp.json --tags Key=Project,Value=saa-d1 \
       --query Policy.PolicySummary.Id --output text)
     ```
5. [ ] **Attach both to the Sandbox OU first and prove they work.**
   - **Console path:** **Policies → Service control policies →** the policy **→ Targets → Attach →** select the Sandbox OU.
   - **CLI path:**
     ```bash
     aws organizations attach-policy --policy-id $GUARD_POL  --target-id $SBX_OU
     aws organizations attach-policy --policy-id $REGION_POL --target-id $SBX_OU
     aws organizations list-policies-for-target --target-id $SBX_OU --filter SERVICE_CONTROL_POLICY --query 'Policies[].Name'
     aws ec2 describe-instances --region us-west-2 --profile saa-d1-sbx-admin     # expect explicit deny in a service control policy
     aws ec2 describe-instances --region ap-southeast-2 --profile saa-d1-sbx-admin # expect success
     ```
   SCP changes can take a few minutes to take effect, retry before concluding.
6. [ ] **Promote:** attach the guardrail at the root and the Region deny at Workloads (it stays on Sandbox, as the architecture diagram shows). Leave the Security OU without the Region deny.
   - **Console path:** same **Targets → Attach** screen, pick **Root**, then **Workloads**.
   - **CLI path:**
     ```bash
     aws organizations attach-policy --policy-id $GUARD_POL  --target-id $ROOT_ID
     aws organizations attach-policy --policy-id $REGION_POL --target-id $WL_OU
     aws organizations detach-policy --policy-id $GUARD_POL --target-id $SBX_OU   # the root now covers it
     ```
     Keep `FullAWSAccess` attached everywhere, removing it turns the hierarchy into an allow list and breaks everything.

**Single-account path:** put the same deny statements into a permissions boundary on `SaaD1Developer` (**IAM → Roles → SaaD1Developer → Permissions boundary → Set boundary**, or `aws iam put-role-permissions-boundary --role-name SaaD1Developer --permissions-boundary arn:aws:iam::$MGMT_ID:policy/SaaD1Boundary`), and add `iam:DeleteRolePermissionsBoundary` to the denies so the role cannot remove it.

**Cost trap / teardown:** free. Teardown order if you ever delete the policies: detach from every target, then `aws organizations delete-policy`.

---

### Milestone 5: Turn on the organization trail and the log archive

**Skills:** 1.1.4, 1.1.5. **Cost:** first copy of management events is free, cents of S3 for 30 days of logs.

#### Why this matters
Without one central record, an incident review means logging into every account, and an attacker with admin in Dev deletes the local trail first. An organization trail is owned by the management account, covers every present and future account, and member accounts cannot modify it. The bucket policy is the resource policy that decides who may write.

#### How it works
```
API call in any account -> CloudTrail (org trail owned by management account)
   -> writes gzip JSON to s3://saa-d1-<me>-org-trail-logs/AWSLogs/<ORG_ID>/<ACCOUNT_ID>/CloudTrail/<region>/...
Bucket policy (in Security account) allows only service principal cloudtrail.amazonaws.com,
conditioned on aws:SourceArn = the org trail ARN (which carries the MANAGEMENT account ID).
Log file validation writes hourly signed digest files so tampering is detectable.
```

#### What changes
| File | What changes |
|---|---|
| `policies/trail-bucket-policy.json` | New: ACL check, management-account write, organization write |
| `policies/trail-lifecycle.json` | New: expire after 30 days, abort incomplete uploads |
| `README.md` | Trail name, bucket name, how to validate |

#### Implementation checklist
1. [ ] **Create the log archive bucket in the Security account** with Block Public Access, versioning, default encryption (SSE-S3, so no key policy is needed for CloudTrail), and a 30-day lifecycle.
   - **Console path:** switch to `saa-d1-sec` (access portal → Security → Admin). **S3 → Create bucket →** name `saa-d1-<yourname>-org-trail-logs`, Region Asia Pacific (Sydney), **Block all public access** on, **Bucket Versioning → Enable**, **Default encryption → SSE-S3**, tag `Project=saa-d1`. Then **Management → Create lifecycle rule →** apply to all objects, tick **Expire current versions of objects** (30 days) and **Permanently delete noncurrent versions** (30 days) and **Delete incomplete multipart uploads** (7 days).
   - **CLI path:**
     ```bash
     export LOGBUCKET=saa-d1-$ME-org-trail-logs
     P="--profile saa-d1-sec"
     aws s3api create-bucket --bucket $LOGBUCKET --create-bucket-configuration LocationConstraint=ap-southeast-2 $P
     aws s3api put-public-access-block --bucket $LOGBUCKET --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true $P
     aws s3api put-bucket-versioning --bucket $LOGBUCKET --versioning-configuration Status=Enabled $P
     aws s3api put-bucket-encryption --bucket $LOGBUCKET --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}' $P
     aws s3api put-bucket-tagging --bucket $LOGBUCKET --tagging 'TagSet=[{Key=Project,Value=saa-d1}]' $P
     cat > policies/trail-lifecycle.json <<'EOF'
     {"Rules":[{"ID":"expire-30d","Status":"Enabled","Filter":{"Prefix":""},"Expiration":{"Days":30},"NoncurrentVersionExpiration":{"NoncurrentDays":30},"AbortIncompleteMultipartUpload":{"DaysAfterInitiation":7}}]}
     EOF
     aws s3api put-bucket-lifecycle-configuration --bucket $LOGBUCKET --lifecycle-configuration file://policies/trail-lifecycle.json $P
     ```
2. [ ] **Attach the bucket policy** (three statements, following the CloudTrail documentation for organization trails).
   - **Console path:** **S3 → bucket → Permissions → Bucket policy → Edit**, paste, **Save changes**.
   - **CLI path:**
     ```bash
     export TRAIL_ARN=arn:aws:cloudtrail:ap-southeast-2:$MGMT_ID:trail/saa-d1-org-trail
     cat > policies/trail-bucket-policy.json <<EOF
     {"Version":"2012-10-17","Statement":[
       {"Sid":"AWSCloudTrailAclCheck","Effect":"Allow","Principal":{"Service":"cloudtrail.amazonaws.com"},"Action":"s3:GetBucketAcl","Resource":"arn:aws:s3:::$LOGBUCKET","Condition":{"StringEquals":{"aws:SourceArn":"$TRAIL_ARN"}}},
       {"Sid":"AWSCloudTrailWrite","Effect":"Allow","Principal":{"Service":"cloudtrail.amazonaws.com"},"Action":"s3:PutObject","Resource":"arn:aws:s3:::$LOGBUCKET/AWSLogs/$MGMT_ID/*","Condition":{"StringEquals":{"s3:x-amz-acl":"bucket-owner-full-control","aws:SourceArn":"$TRAIL_ARN"}}},
       {"Sid":"AWSCloudTrailOrganizationWrite","Effect":"Allow","Principal":{"Service":"cloudtrail.amazonaws.com"},"Action":"s3:PutObject","Resource":"arn:aws:s3:::$LOGBUCKET/AWSLogs/$ORG_ID/*","Condition":{"StringEquals":{"s3:x-amz-acl":"bucket-owner-full-control","aws:SourceArn":"$TRAIL_ARN"}}},
       {"Sid":"DenyInsecureTransport","Effect":"Deny","Principal":"*","Action":"s3:*","Resource":["arn:aws:s3:::$LOGBUCKET","arn:aws:s3:::$LOGBUCKET/*"],"Condition":{"Bool":{"aws:SecureTransport":"false"}}}]}
     EOF
     aws s3api put-bucket-policy --bucket $LOGBUCKET --policy file://policies/trail-bucket-policy.json --profile saa-d1-sec
     ```
3. [ ] **Create and start the organization trail in the management account.**
   - **Console path:** **CloudTrail → Trails → Create trail**, name `saa-d1-org-trail`, tick **Enable for all accounts in my organization** (the console enables trusted access for CloudTrail), **Storage location → Use existing S3 bucket** `saa-d1-<yourname>-org-trail-logs`, **Log file validation → Enabled**, **Customer managed AWS KMS key → off**, events: **Management events** (read and write), **Create trail**.
   - **CLI path:**
     ```bash
     aws organizations enable-aws-service-access --service-principal cloudtrail.amazonaws.com
     aws cloudtrail create-trail --name saa-d1-org-trail --s3-bucket-name $LOGBUCKET \
       --is-organization-trail --is-multi-region-trail --enable-log-file-validation
     aws cloudtrail start-logging --name saa-d1-org-trail
     aws cloudtrail get-trail-status --name saa-d1-org-trail --query '[IsLogging,LatestDeliveryError]'
     ```
     Expected: `[true, null]`.
4. [ ] **If milestone 1 found an older trail in the management account, delete it now** (a second copy of management events is billed): console **CloudTrail → Trails → select → Delete**, or `aws cloudtrail delete-trail --name <OLD_TRAIL_NAME>`.
5. [ ] **Verify delivery and integrity.** Wait 10 to 15 minutes after making a few calls in Dev.
   ```bash
   aws s3 ls s3://$LOGBUCKET/AWSLogs/$ORG_ID/$DEV_ID/CloudTrail/ --recursive --profile saa-d1-sec | head
   aws cloudtrail validate-logs --trail-arn $TRAIL_ARN --start-time <ISO_TIME_AFTER_TRAIL_STARTED> --profile saa-d1-sec
   ```
   Expected: object lines under `AWSLogs/<org-id>/<dev-id>/`, then `Results requested for ... valid digest files ... valid log files`. Run `validate-logs` from the Security account (the bucket owner can read both logs and digests). If it cannot resolve the trail from there, run it from the management account after adding a read statement for that account to the bucket policy.

**Single-account path:** one normal multi-Region trail in your account to a bucket in the same account (steps 1 and 3 without `--is-organization-trail`, bucket policy with the single-account `AWSLogs/$MGMT_ID/*` statement), protected by the permissions boundary.

**Cost trap / teardown:** storage only. At teardown: `aws cloudtrail delete-trail --name saa-d1-org-trail` (management account is exempt from the SCP), empty the versioned bucket including noncurrent versions, then delete it.

---

### Milestone 6: Grant the vendor access and run Access Analyzer

**Skills:** 1.1.3, 1.1.5. **Cost:** none (external access analyzers and policy validation are free).

#### Why this matters
A security vendor needs read-only access. Creating an IAM user for them means a long-term key you cannot see leaving. Worse, if you give a vendor a role ARN with no external ID, any other customer of that vendor can trick the vendor into reading your account (the confused deputy problem). A cross-account role with `sts:ExternalId` closes that gap.

#### How it works
```
Vendor (Sandbox acct, stands in) --sts:AssumeRole(RoleArn=Dev:SaaD1VendorAudit, ExternalId=<value>)-->
   IAM checks the TRUST POLICY (resource policy) of SaaD1VendorAudit:
     Principal = Sandbox account root AND Condition sts:ExternalId == <value>  -> temporary credentials (max 1 hour)
   wrong or missing ExternalId -> AccessDenied
Access Analyzer:
   organization analyzer  zone of trust = the organization  -> Sandbox is inside, so NO finding
   account analyzer (Dev) zone of trust = Dev account       -> Sandbox is outside, so ACTIVE ExternalAccess finding
```
The vendor generates the external ID and gives it to you. In this lab you generate it to play both parts.

#### What changes
| File | What changes |
|---|---|
| `policies/vendor-trust.json` | New (generated by the command below, contains the external ID, git-ignored) |
| `.gitignore` | Add `policies/vendor-trust.json` |
| `README.md` | Analyzer comparison result |

#### Implementation checklist
1. [ ] **Create `SaaD1VendorAudit` in Dev** with `SecurityAudit`, 1-hour maximum session, and the external-ID trust policy.
   - **Console path:** switch to `saa-d1-dev-admin`. **IAM → Roles → Create role → Custom trust policy**, paste the trust policy, **Next → Add permissions →** `SecurityAudit` **→ Next → Role name** `SaaD1VendorAudit` **→ Create role**. Open the role → **Edit → Maximum session duration → 1 hour**.
   - **CLI path:**
     ```bash
     export EXTERNAL_ID="vendor-$(python3 -c 'import secrets; print(secrets.token_hex(8))')"
     cat > policies/vendor-trust.json <<EOF
     {"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"AWS":"arn:aws:iam::$SBX_ID:root"},"Action":"sts:AssumeRole","Condition":{"StringEquals":{"sts:ExternalId":"$EXTERNAL_ID"}}}]}
     EOF
     aws iam create-role --role-name SaaD1VendorAudit --assume-role-policy-document file://policies/vendor-trust.json \
       --max-session-duration 3600 --tags Key=Project,Value=saa-d1 --profile saa-d1-dev-admin
     aws iam attach-role-policy --role-name SaaD1VendorAudit --policy-arn arn:aws:iam::aws:policy/SecurityAudit --profile saa-d1-dev-admin
     ```
2. [ ] **Test the trust policy from Sandbox.**
   - **Console path:** the console **Switch role** page has no External ID field, so only the failure case can be shown there. The success case needs the CLI or an SDK, and that is itself the exam point for third-party tools.
   - **CLI path:**
     ```bash
     aws sts assume-role --role-arn arn:aws:iam::$DEV_ID:role/SaaD1VendorAudit --role-session-name test --profile saa-d1-sbx-admin
     ```
     Expected: `AccessDenied`. Then:
     ```bash
     aws sts assume-role --role-arn arn:aws:iam::$DEV_ID:role/SaaD1VendorAudit --role-session-name test --external-id "$EXTERNAL_ID" --profile saa-d1-sbx-admin --query 'AssumedRoleUser.Arn'
     ```
     Expected: `arn:aws:sts::<DEV_ACCOUNT_ID>:assumed-role/SaaD1VendorAudit/test`.
3. [ ] **Register the Security account as Access Analyzer delegated administrator.**
   - **Console path:** management account, **IAM → Access analyzer → Analyzer settings → Delegated administrator → Add delegated administrator →** Security account ID **→ Delegate**.
   - **CLI path:**
     ```bash
     aws organizations enable-aws-service-access --service-principal access-analyzer.amazonaws.com
     aws organizations register-delegated-administrator --account-id $SEC_ID --service-principal access-analyzer.amazonaws.com
     aws organizations list-delegated-administrators --service-principal access-analyzer.amazonaws.com --query 'DelegatedAdministrators[].Id'
     ```
4. [ ] **Create the organization external access analyzer in Security and an account analyzer in Dev.**
   - **Console path:** `saa-d1-sec`, **IAM → Access analyzer → Analyzers → Create analyzer → External access analysis**, name `saa-d1-org-external`, **Zone of trust → Current organization**, tag, **Create**. Repeat in `saa-d1-dev-admin` with name `saa-d1-dev-external` and **Current account**.
   - **CLI path:**
     ```bash
     aws accessanalyzer create-analyzer --analyzer-name saa-d1-org-external --type ORGANIZATION --tags Project=saa-d1 --profile saa-d1-sec
     aws accessanalyzer create-analyzer --analyzer-name saa-d1-dev-external --type ACCOUNT --tags Project=saa-d1 --profile saa-d1-dev-admin
     export DEV_AA_ARN=$(aws accessanalyzer list-analyzers --query 'analyzers[0].arn' --output text --profile saa-d1-dev-admin)
     export ORG_AA_ARN=$(aws accessanalyzer list-analyzers --query "analyzers[?name=='saa-d1-org-external'].arn" --output text --profile saa-d1-sec)
     ```
5. [ ] **Compare the two analyzers.** The first scan takes a few minutes, force a rescan with `aws accessanalyzer start-resource-scan --analyzer-arn $DEV_AA_ARN --resource-arn arn:aws:iam::$DEV_ID:role/SaaD1VendorAudit --profile saa-d1-dev-admin`.
   ```bash
   aws accessanalyzer list-findings-v2 --analyzer-arn $DEV_AA_ARN --filter '{"status":{"eq":["ACTIVE"]}}' --query 'findings[].[resource,findingType]' --profile saa-d1-dev-admin
   aws accessanalyzer list-findings-v2 --analyzer-arn $ORG_AA_ARN --filter '{"status":{"eq":["ACTIVE"]}}' --query 'findings[].resource' --profile saa-d1-sec
   ```
   Expected: the Dev analyzer lists `SaaD1VendorAudit` as `ExternalAccess`. The organization analyzer does not list it. Write one sentence on why in the README.

**Single-account path:** trust a second standalone account if you have one, or trust your own account (to practice the external ID), and use an account analyzer.

**Cost trap / teardown:** external analyzers are free. Do not create the unused access analyzer unless you want that check: it bills per role and user, per analyzer, per month, and two of them bill twice.

---

### Milestone 7: Write the access auditor and run it from your laptop

**Skills:** 1.1.1, 1.1.2, 1.1.3. **Cost:** none.

#### Why this matters
The consultant wants a morning report of users without MFA, old keys, roles that trust other accounts, and roles nobody uses. A report that silently skips an account it could not reach is worse than none: a deleted auditor role would make that account look clean. The auditor must say "not audited" and exit non-zero.

#### How it works
```
CLI/Lambda (Security account)
  organizations.list_accounts -> keep State == "ACTIVE"   (read State, the older Status field retires 9 Sep 2026)
  for each account:
     sts.assume_role(SaaD1AccessAuditor)  -- fails? -> record "not audited" for that account, continue
     iam credential report -> user-without-mfa, old-access-key, root-access-key, root-without-mfa (management only)
     iam list_roles + get_role -> cross-account-trust (in org or OUTSIDE org, with/without external ID), unused-role
  accessanalyzer.list_findings_v2(ACTIVE) -> merged into the report
  write report.json; exit 1 if any finding is a failure or any account is "not audited"
```
Design points from the workshop: the auditor role's trust policy names the Security account root plus an `aws:PrincipalArn` condition (avoids the "invalid principal" error for a role that does not exist yet). Skip role paths `/aws-reserved/` and `/aws-service-role/`. `OrganizationAccountAccessRole` (path `/`) trusts the management account and needs an explicit exclusion by name.

#### What changes
| File | What changes |
|---|---|
| `src/access_auditor/checks.py` | Copy the workshop section "The auditor's core checks" verbatim |
| `src/access_auditor/orgs.py` | New: `list_active_accounts(org_client)` using `State`, pagination checked until `NextToken` is null |
| `src/access_auditor/analyzer.py` | New: `active_findings(analyzer_arn)` using `list_findings_v2` with a status filter |
| `src/access_auditor/report.py` | New: `Report` dataclass, per-account `elapsed_ms`, `not_audited` list, JSON writer (local file or S3) |
| `src/access_auditor/cli.py` | New: `access-auditor` entry point, flags `--profile`, `--max-key-age-days`, `--unused-role-days`, `--out`, exit code 1 on failure |
| `src/access_auditor/handler.py` | New: `lambda_handler(event, context)` reusing the same run function, env vars `REPORT_BUCKET`, `SNS_TOPIC_ARN`, `ANALYZER_ARN`, `AUDITOR_ROLE_NAME` |
| `pyproject.toml` | `[project.scripts] access-auditor = "access_auditor.cli:main"` |
| `tests/test_checks.py`, `tests/test_orgs.py` | Only if you answer yes to decision D5: `botocore.stub.Stubber` tests for each check and the "not audited" path |
| `policies/auditor-trust.json`, `policies/auditor-policy.json` | New |
| `policies/readonly-assume-auditor.json` | New: inline policy for the ReadOnly permission set |

#### Implementation checklist
1. [ ] **Create `SaaD1AccessAuditor` in every account** (manual now, codified in milestone 8). Trust: Security account root plus `aws:PrincipalArn` condition for the Lambda execution role (`SaaD1AuditorLambdaRole`) and the Identity Center ReadOnly role (so the laptop run works). Inline policy is read-only.
   - **Console path:** in each account, **IAM → Roles → Create role → Custom trust policy**, paste `auditor-trust.json`, **Next**, skip managed policies, name `SaaD1AccessAuditor`, **Create role**; open it **→ Permissions → Add permissions → Create inline policy → JSON**, paste `auditor-policy.json`, name `AuditorReadOnly`.
   - **CLI path:**
     ```bash
     cat > policies/auditor-trust.json <<EOF
     {"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"AWS":"arn:aws:iam::$SEC_ID:root"},"Action":"sts:AssumeRole",
       "Condition":{"ArnLike":{"aws:PrincipalArn":["arn:aws:iam::$SEC_ID:role/SaaD1AuditorLambdaRole","arn:aws:iam::$SEC_ID:role/aws-reserved/sso.amazonaws.com/*AWSReservedSSO_ReadOnly_*"]}}}]}
     EOF
     cat > policies/auditor-policy.json <<'EOF'
     {"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["iam:GenerateCredentialReport","iam:GetCredentialReport","iam:ListRoles","iam:GetRole","iam:ListAccountAliases"],"Resource":"*"}]}
     EOF
     for P in saa-d1-mgmt saa-d1-sec saa-d1-dev-admin saa-d1-sbx-admin; do
       aws iam create-role --role-name SaaD1AccessAuditor --assume-role-policy-document file://policies/auditor-trust.json \
         --max-session-duration 3600 --tags Key=Project,Value=saa-d1 --profile $P
       aws iam put-role-policy --role-name SaaD1AccessAuditor --policy-name AuditorReadOnly --policy-document file://policies/auditor-policy.json --profile $P
     done
     ```
2. [ ] **Let the ReadOnly permission set assume the auditor role** (`ReadOnlyAccess` does not grant `sts:AssumeRole`, verify by running step 6 once before adding this).
   - **Console path:** **IAM Identity Center → Permission sets → ReadOnly → Permissions → Inline policy → Create inline policy**, paste the policy below, **Save**, then re-provision (the console prompts).
   - **CLI path:**
     ```bash
     cat > policies/readonly-assume-auditor.json <<'EOF'
     {"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["sts:AssumeRole","organizations:ListAccounts","accessanalyzer:ListFindingsV2","accessanalyzer:ListAnalyzers"],"Resource":"*"}]}
     EOF
     aws sso-admin put-inline-policy-to-permission-set --instance-arn $IDC_ARN --permission-set-arn $RO_PS --inline-policy file://policies/readonly-assume-auditor.json
     aws sso-admin provision-permission-set --instance-arn $IDC_ARN --permission-set-arn $RO_PS --target-type ALL_PROVISIONED_ACCOUNTS
     ```
   Why `organizations:ListAccounts` here: it works from the Security account only because that account is now a delegated administrator, and the role must also hold the IAM permission.
3. [ ] **Write the package** per the "What changes" table. Exclusions: roles under `/aws-reserved/` and `/aws-service-role/`, plus the names `OrganizationAccountAccessRole` and `SaaD1AccessAuditor` (configurable list).
4. [ ] **(If D5 is yes) write and run the unit tests.** `uv run pytest -q`. Cover: a row with a password and no MFA, an old key, a root key, a trust policy with `*`, `Principal` as a string, a single-statement dict, and a failed `assume_role` producing a "not audited" entry.
5. [ ] **Run it from the laptop with the ReadOnly profile.**
   ```bash
   aws sso login --profile saa-d1-sec-ro
   uv run access-auditor --profile saa-d1-sec-ro --analyzer-arn $ORG_AA_ARN --max-key-age-days 90 --unused-role-days 90 --out report.json; echo "exit=$?"
   ```
   Expected: a `report.json` with one entry per ACTIVE account (four, including the management account), `not_audited: []`, and an `ExternalAccess` finding section. The exit code is 1 while any finding exists.

**Single-account path:** skip the account loop, audit the current account with `SaaD1ReadOnly`, treat every trusted account ID as outside.

**Cost trap / teardown:** none. The roles are removed in milestone 8's teardown or kept.

---

### Milestone 8: Codify and schedule

**Skills:** 1.1.2, 1.1.4 (repeatable). **Cost:** cents.

#### Why this matters
You rebuilt the SCPs three times while testing Regions, and a new account added next month will not have the auditor role unless someone remembers. Code makes the guardrails reviewable (`cdk diff` before every change) and StackSets make the auditor role appear in every future account by itself. The organization itself stays out of CDK so a stack can never delete it.

#### How it works
```
cdk deploy (management account, ap-southeast-2)
  ScpStack ............ CfnPolicy x2 (SERVICE_CONTROL_POLICY) + attachments (root, Workloads, Sandbox)
  IdentityStack ....... CfnPermissionSet x2 (Developer, ReadOnly) + CfnAssignment (groups to accounts); Admin stays console-managed
  AuditorRoleSet ...... CfnStackSet SERVICE_MANAGED, auto-deployment ON, target = organization root
                        (installs SaaD1AccessAuditor in every member account, including future ones)
  AuditorRoleMgmt ..... normal stack for the management account (StackSets skip it)
cdk deploy (Security account)
  AuditorStack ........ Lambda (python3.13) + EventBridge Scheduler cron + report bucket + SNS topic + Lambda role
```
Each night at 02:00 Australia/Sydney: Scheduler invokes the Lambda, the Lambda runs the same code as the CLI, writes `reports/<date>.json` to S3, and publishes to SNS on failure.

#### What changes
| File | What changes |
|---|---|
| `infra/app.py`, `infra/cdk.json`, `infra/requirements.txt` | New CDK app (Python), `aws-cdk-lib` pinned |
| `infra/stacks/scp_stack.py` | SCPs and attachments |
| `infra/stacks/identity_stack.py` | Developer and ReadOnly permission sets and assignments (Admin deliberately left out) |
| `infra/stacks/auditor_role_stackset.py`, `infra/stacks/auditor_role_mgmt.py` | StackSet and management-account stack |
| `infra/stacks/auditor_stack.py` | Lambda, Scheduler, bucket, topic, role `SaaD1AuditorLambdaRole` |
| `README.md` | Deploy order and `cdk diff` rule |

#### Implementation checklist
1. [ ] **Bootstrap CDK in the management and Security accounts.**
   - **Console path:** no console equivalent. Bootstrapping deploys the `CDKToolkit` CloudFormation stack, visible under **CloudFormation → Stacks**.
   - **CLI path:**
     ```bash
     uv add --dev aws-cdk-lib constructs && source .venv/bin/activate   # WSL2: activate the venv
     cd infra                                                          # cdk.json uses "app": "uv run python app.py"
     npx cdk bootstrap aws://$MGMT_ID/ap-southeast-2 --profile saa-d1-mgmt
     npx cdk bootstrap aws://$SEC_ID/ap-southeast-2 --profile saa-d1-sec
     ```
     Deploys through the bootstrap roles. Check which identity runs the deploy before you widen any permission set.
2. [ ] **Enable trusted access for StackSets.**
   - **Console path:** **CloudFormation → StackSets → Enable trusted access with AWS Organizations**.
   - **CLI path:** `aws cloudformation activate-organizations-access --profile saa-d1-mgmt`
3. [ ] **Write the stacks** (key constructs below). Pass IDs through CDK context from `cdk.json`, not hard-coded.
   ```python
   organizations.CfnPolicy(self, "Guardrails", name="saa-d1-guardrails", type="SERVICE_CONTROL_POLICY",
       content=json.loads(Path("../policies/guardrail-scp.json").read_text()), target_ids=[root_id])
   sso.CfnPermissionSet(self, "Developer", instance_arn=idc_arn, name="Developer", session_duration="PT4H",
       managed_policies=["arn:aws:iam::aws:policy/PowerUserAccess"])
   cfn.CfnStackSet(self, "AuditorRoleSet", stack_set_name="saa-d1-auditor-role", permission_model="SERVICE_MANAGED",
       auto_deployment=cfn.CfnStackSet.AutoDeploymentProperty(enabled=True, retain_stacks_on_account_removal=False),
       capabilities=["CAPABILITY_NAMED_IAM"], template_body=role_template_json,
       stack_instances_group=[cfn.CfnStackSet.StackInstancesProperty(
           deployment_targets=cfn.CfnStackSet.DeploymentTargetsProperty(organizational_unit_ids=[root_id]),
           regions=["ap-southeast-2"])])
   ```
4. [ ] **Bring the console-made SCPs and the Developer and ReadOnly permission sets under code** (decision D6). For SCPs: `npx cdk import ScpStack --profile saa-d1-mgmt` and give the existing policy IDs when prompted. For the two permission sets: remove their assignments, delete them, then `cdk deploy IdentityStack` recreates both with their assignments. **Leave the Admin permission set and its assignments console-managed on purpose**, so a bad deploy can never remove your own way back in.
   - **Console path:** **IAM Identity Center → AWS accounts →** account **→** remove the assignment; **Permission sets → select → Delete**.
   - **CLI path:**
     ```bash
     aws sso-admin delete-account-assignment --instance-arn $IDC_ARN --target-id $DEV_ID --target-type AWS_ACCOUNT \
       --permission-set-arn $DEV_PS --principal-type GROUP --principal-id $DEVS_ID     # repeat for each account and for $RO_PS
     aws sso-admin delete-permission-set --instance-arn $IDC_ARN --permission-set-arn $DEV_PS
     ```
5. [ ] **Deploy with a diff first, always.**
   ```bash
   npx cdk diff --all --profile saa-d1-mgmt
   npx cdk deploy ScpStack IdentityStack AuditorRoleSet AuditorRoleMgmt --profile saa-d1-mgmt
   npx cdk deploy AuditorStack --profile saa-d1-sec
   aws cloudformation list-stack-instances --stack-set-name saa-d1-auditor-role --query 'Summaries[].[Account,Status]' --output table --profile saa-d1-mgmt
   ```
   Expected: `CURRENT` for Dev, Security, Sandbox. Delete the hand-made `SaaD1AccessAuditor` roles first if the StackSet reports they already exist.
6. [ ] **Create the equivalent resources by hand once** (for the exam, to see the pieces). Lambda and Scheduler:
   - **Console path:** **Lambda → Create function → Author from scratch →** name `saa-d1-access-auditor`, runtime **Python 3.13**, execution role `SaaD1AuditorLambdaRole`; **EventBridge → Scheduler → Schedules → Create schedule →** name `saa-d1-daily-audit`, **Recurring schedule → Cron-based** `0 2 * * ? *`, time zone **Australia/Sydney**, flexible time window **Off**, target **Lambda Invoke**.
   - **CLI path:**
     ```bash
     aws lambda create-function --function-name saa-d1-access-auditor --runtime python3.13 --handler access_auditor.handler.lambda_handler \
       --zip-file fileb://build/auditor.zip --timeout 300 --role arn:aws:iam::$SEC_ID:role/SaaD1AuditorLambdaRole --profile saa-d1-sec
     aws scheduler create-schedule --name saa-d1-daily-audit --schedule-expression "cron(0 2 * * ? *)" \
       --schedule-expression-timezone Australia/Sydney --flexible-time-window Mode=OFF \
       --target "Arn=arn:aws:lambda:ap-southeast-2:$SEC_ID:function:saa-d1-access-auditor,RoleArn=arn:aws:iam::$SEC_ID:role/SaaD1SchedulerRole" --profile saa-d1-sec
     ```
   The report bucket, SNS topic (`saa-d1-audit-alerts`) and its email subscription are created the same way (**S3 → Create bucket**, **SNS → Topics → Create topic → Standard → Create subscription → Email**; CLI `aws s3api create-bucket`, `aws sns create-topic --name saa-d1-audit-alerts`, `aws sns subscribe --protocol email --notification-endpoint $ALERT_EMAIL`). Confirm the subscription email.
7. [ ] **Run once on demand and check the report.**
   ```bash
   aws lambda invoke --function-name saa-d1-access-auditor --profile saa-d1-sec /tmp/out.json && cat /tmp/out.json
   aws s3 ls s3://saa-d1-$ME-audit-reports/reports/ --profile saa-d1-sec
   ```

**Single-account path:** one stack with the roles, the permissions boundary, the trail, and the scheduled auditor.

**Cost trap / teardown:** Lambda and Scheduler are cents. Teardown: `cdk destroy AuditorStack` (empty the versioned report bucket first), `cdk destroy AuditorRoleSet AuditorRoleMgmt`. Leave `ScpStack` and `IdentityStack` if you keep the organization.

---

### Milestone 9: Measure the auditor's quality, cost, and run time

**Skills:** 1.1.1, 1.1.3. **Cost:** cents.

#### Why this matters
An auditor that finds 4 of 10 problems, or flags 40 healthy roles every morning, gets muted within a week. Recall and false positives are the numbers that decide whether anyone reads the email. Cost and duration tell you when the 15-minute Lambda limit becomes a problem.

#### How it works
```
Seed 4 known problems in Sandbox -> run with 0-day thresholds -> recall = found / seeded
Run again on Dev and Security (clean) with 90-day thresholds -> false positives = findings that are not real problems
Read the Lambda Duration metric and the per-account elapsed_ms -> estimate monthly cost from current price pages
```
Expect to tune exclusions for roles that are cross-account or idle by design (`OrganizationAccountAccessRole`).

#### What changes
| File | What changes |
|---|---|
| `scripts/seed_sandbox.sh`, `scripts/unseed_sandbox.sh` | New: create and delete the seeded problems |
| `README.md` | Recall, false positives, run duration, estimated monthly cost |
| `src/access_auditor/checks.py` | Exclusion list tuned from the results |

#### Implementation checklist
1. [ ] **Seed known problems in Sandbox** (a user with a console password and no MFA, a user with an access key, a role trusting Dev, a role nobody assumes).
   - **Console path:** `saa-d1-sbx-admin` → **IAM → Users → Create user** `seed-nomfa` with console access; `seed-key` then **Security credentials → Create access key**; **IAM → Roles → Create role →** trusted entity **AWS account** (Dev) named `seed-trust-dev`; **Create role →** AWS service EC2 named `seed-unused`.
   - **CLI path:**
     ```bash
     P="--profile saa-d1-sbx-admin"
     aws iam create-user --user-name seed-nomfa --tags Key=Project,Value=saa-d1 $P
     aws iam create-login-profile --user-name seed-nomfa --password "$(openssl rand -base64 24)" --no-password-reset-required $P
     aws iam create-user --user-name seed-key --tags Key=Project,Value=saa-d1 $P
     aws iam create-access-key --user-name seed-key $P --query 'AccessKey.AccessKeyId' --output text   # do not store the secret
     aws iam create-role --role-name seed-trust-dev $P --assume-role-policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Principal\":{\"AWS\":\"arn:aws:iam::$DEV_ID:root\"},\"Action\":\"sts:AssumeRole\"}]}"
     aws iam create-role --role-name seed-unused $P --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
     ```
2. [ ] **Measure recall** with thresholds at 0 days: `uv run access-auditor --profile saa-d1-sec-ro --max-key-age-days 0 --unused-role-days 0 --out recall.json`. Recall = seeded issues found (out of 4).
3. [ ] **Measure false positives** with realistic thresholds (90 days) on the clean accounts: `uv run access-auditor --profile saa-d1-sec-ro --max-key-age-days 90 --unused-role-days 90 --out clean.json`. Every finding in Dev or Security that is not a real problem is a false positive. Add name exclusions and rerun.
4. [ ] **Read the run time and price it.**
   - **Console path:** **CloudWatch → Metrics → All metrics → Lambda → By Function Name → saa-d1-access-auditor → Duration**.
   - **CLI path:**
     ```bash
     aws cloudwatch get-metric-statistics --namespace AWS/Lambda --metric-name Duration --dimensions Name=FunctionName,Value=saa-d1-access-auditor \
       --start-time $(date -u -d '-1 day' +%FT%TZ) --end-time $(date -u +%FT%TZ) --period 86400 --statistics Average Maximum --profile saa-d1-sec
     ```
   Monthly cost = (30 runs) x (duration in seconds) x (memory in GB) x (current ap-southeast-2 Lambda GB-second price) plus requests, Scheduler, S3, SNS, logs. Read each rate on the AWS price pages on the day. Access Analyzer external analysis is free.
5. [ ] **Write the three numbers in the README** (recall, false positives, run duration and monthly cost).
6. [ ] **Unseed:** `aws iam delete-user`, `delete-login-profile`, `delete-access-key`, `delete-role` for the four seeds (each with the Sandbox profile).

**Cost trap / teardown:** the seeds cost nothing but are findings in every later report, delete them.

---

### Milestone 10: Break it on purpose, then compare with Control Tower

**Skills:** 1.1.3, 1.1.4. **Cost:** none.

#### Why this matters
A control you never saw fail is a control you only hope works. An SCP that "should" stop CloudTrail tampering, an external ID that "should" block a stranger, and an auditor that "should" shout when blind are claims until you try to break each one.

#### How it works
```
Dev Admin (AdministratorAccess) -> ec2 describe-instances in us-west-2 -> explicit deny in a service control policy
Dev Admin -> organizations leave-organization                           -> explicit deny in a service control policy
Dev Admin -> cloudtrail stop-logging                                    -> explicit deny in a service control policy
Management account, same Region call                                    -> SUCCEEDS (SCPs do not apply to it)
Sandbox -> AssumeRole without ExternalId                                -> AccessDenied
Delete SaaD1AccessAuditor in Sandbox -> next run                        -> report says Sandbox "not audited", SNS alert, exit 1
```

#### What changes
| File | What changes |
|---|---|
| `scripts/break_it.sh` | New: the denied calls and expected substrings |
| `README.md` | Control Tower comparison table (section 3.4) filled in from documentation, results of each test |

#### Implementation checklist
1. [ ] **SCP denies from Dev with Admin** (`saa-d1-dev-admin`).
   ```bash
   aws ec2 describe-instances --region us-west-2 --profile saa-d1-dev-admin
   aws organizations leave-organization --profile saa-d1-dev-admin
   aws cloudtrail stop-logging --name saa-d1-no-such-trail --profile saa-d1-dev-admin
   ```
   Expected for each: `explicit deny in a service control policy`. For the third call, authorization normally runs before the trail lookup. If you get `TrailNotFoundException` instead, create a throwaway trail in Sandbox before the guardrail is attached there and retest (note: deleting it later needs the guardrail detached, because `DeleteTrail` is denied).
   - **Console path:** in Dev as Admin, **EC2 → Instances** with the Region selector on **US West (Oregon)** shows the "explicit deny in a service control policy" banner; **CloudTrail → Trails** shows no way to stop a trail you do not own.
2. [ ] **Management account is exempt.** `aws ec2 describe-instances --region us-west-2 --profile saa-d1-mgmt` succeeds (an empty list). This proves SCPs do not apply there, the reason it stays empty of workloads.
3. [ ] **Vendor role without the external ID** fails (`AccessDenied`), with it succeeds (milestone 6, step 2).
4. [ ] **Blind auditor.**
   - **Console path:** `saa-d1-sbx-admin` → **IAM → Roles → SaaD1AccessAuditor → Delete**.
   - **CLI path:** `aws iam delete-role-policy --role-name SaaD1AccessAuditor --policy-name AuditorReadOnly --profile saa-d1-sbx-admin && aws iam delete-role --role-name SaaD1AccessAuditor --profile saa-d1-sbx-admin`
   Then `aws lambda invoke --function-name saa-d1-access-auditor --profile saa-d1-sec /tmp/out.json`. Expected: report lists Sandbox as `not audited`, an SNS email arrives, and the local CLI run exits non-zero. Restore the role with the StackSet (`aws cloudformation update-stack-instances`) or the milestone 7 commands.
5. [ ] **Fill in the Control Tower comparison table** (section 3.4) from the Control Tower documentation. Do not deploy a landing zone unless you accept its ongoing cost.

**Single-account path:** run the same calls as `SaaD1Developer` and expect `explicit deny in a permissions boundary`. Seed the milestone 9 issues in your own account.

**Cost trap / teardown:** none.

---

## 6. Definition of done (from the workshop, each checkable)

- [ ] `aws organizations describe-organization --query Organization.FeatureSet` returns `"ALL"`; `aws organizations list-organizational-units-for-parent --parent-id $ROOT_ID` shows Security, Workloads, Sandbox; `aws organizations list-accounts-for-parent --parent-id <ou-id>` shows each account in the right OU.
- [ ] `aws iam list-organizations-features` lists `RootCredentialsManagement` and `RootSessions`, and the management account's credential report shows `mfa_active` true for the root user with no active root keys (`aws iam generate-credential-report; aws iam get-credential-report --query Content --output text | base64 -d | head -2`).
- [ ] After `aws sso login --profile saa-d1-dev`, `aws sts get-caller-identity` returns an ARN containing `AWSReservedSSO_Developer`, and `aws iam list-users` in each member account returns no human users.
- [ ] From Dev with Admin, `aws ec2 describe-instances --region us-west-2` and `aws organizations leave-organization` both fail with an explicit deny from a service control policy. The same Region call from the management account succeeds.
- [ ] `aws cloudtrail get-trail-status --name saa-d1-org-trail` shows `"IsLogging": true`; objects appear under `AWSLogs/<org-id>/<dev-account-id>/` in the log bucket; `aws cloudtrail validate-logs --trail-arn $TRAIL_ARN --start-time <time after the trail started>` reports valid digest and log files.
- [ ] `aws sts assume-role --role-arn arn:aws:iam::$DEV_ID:role/SaaD1VendorAudit --role-session-name test` from Sandbox fails with `AccessDenied`, and succeeds with `--external-id`.
- [ ] `aws accessanalyzer list-findings-v2 --analyzer-arn $DEV_AA_ARN` in Dev returns an active `ExternalAccess` finding for `SaaD1VendorAudit`.
- [ ] `uv run pytest` passes (if D5 is yes), `uv run access-auditor` finds every seeded issue in Sandbox, and the scheduled Lambda writes a dated report to the report bucket each day (`aws s3 ls s3://saa-d1-$ME-audit-reports/reports/`).
- [ ] Deleting the auditor role in Sandbox makes the next run report Sandbox as "not audited" and send the SNS alert.
- [ ] The README records recall, false positives, run duration, estimated monthly cost, and the answer to "when would we federate a directory, and with what".

---

## 7. Cost and teardown

### Expected spend
Close to zero. Organizations, SCPs, and IAM Identity Center have no additional charge. The organization trail's first copy of management events is free and 30 days of logs from a few quiet accounts is cents. External access analyzers and policy validation are free. The daily Lambda and Scheduler round to cents or nothing (confirm in milestone 9). Keep the organization, Identity Center, and the Dev account after this project because Projects 2 and 3 deploy into Dev.

### Cost traps
| Trap | Detail |
|---|---|
| Unused access analyzer | Billed per IAM role and user analyzed, per analyzer, per month from creation. Two analyzers bill twice. Create at most one, only if wanted |
| Second trail | A second trail recording management events in the same account is charged. Milestone 5 removes the old one |
| GuardDuty | 30-day free trial then billed. If you enable it to test the SCP, disable it at teardown. Note the guardrail denies `guardduty:DeleteDetector`, so suspend with `aws guardduty update-detector --detector-id <ID> --no-enable` |
| Control Tower | No charge itself, but a landing zone turns on Config, CloudTrail, Service Catalog that bill monthly and are hard to remove. Reading only |
| Member accounts | Count against the 10-account quota for 90 days after closing |
| Management account | Not protected by SCPs. Do not run workloads there |

### Teardown (console and CLI)
Keep (needed by Projects 2 and 3): the organization, Identity Center, Dev account, `ScpStack`, `IdentityStack`, org trail. Remove:
1. **Seeds and test roles.** Console **IAM → Users/Roles → Delete**. CLI: see milestone 9 step 6.
2. **Auditor stack and StackSet.** `npx cdk destroy AuditorStack AuditorRoleSet AuditorRoleMgmt` (empty the report bucket and its versions first: `aws s3 rm s3://saa-d1-$ME-audit-reports --recursive` plus delete versions).
3. **Optional unused access analyzer.** Console **IAM → Access analyzer → Analyzers → select → Delete**. CLI `aws accessanalyzer delete-analyzer --analyzer-name <NAME>`.
4. **Close Sandbox when no longer needed.** Console **AWS Organizations → AWS accounts → select → Close**. CLI `aws organizations close-account --account-id $SBX_ID` (3 at a time).
5. **Full teardown (abandon the foundation).** Delete the org trail and log bucket, detach and delete SCPs, delete Identity Center assignments, permission sets and instance (console **IAM Identity Center → Settings → Management → Delete**), deregister delegated administrators, close all member accounts, then `aws organizations delete-organization`.
6. **Check for leftovers in each account.** `aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=saa-d1` (run per account, Region ap-southeast-2 and us-east-1).

### After every session
- [ ] `aws sts get-caller-identity` shows the profile you intended before you ran anything destructive.
- [ ] `aws organizations list-policies-for-target` on each OU matches the README.
- [ ] No seeded users, keys, or roles left in Sandbox.
- [ ] The budget email address still works.
- [ ] Nothing was staged or committed. Review `git status` yourself.

---

## 8. Exam tie-in

### When to choose X over its nearest alternative

| Service | Choose it over | When |
|---|---|---|
| AWS Organizations + SCPs | IAM policies / permission boundaries | You must cap what even administrators in member accounts can do, across many accounts. Boundaries cap one role, SCPs cap an account or OU |
| SCP | Permission boundary | Whole account or OU scope, set outside the account. Boundary: one user or role, set by an account admin |
| AWS Control Tower | Organizations built by hand | "Fastest setup", "least operational effort", landing zone with guardrails and account factory. By hand when you must use an existing organization or avoid extra cost |
| IAM Identity Center | IAM users per account, IAM SAML provider per account | Workforce access to many accounts with one sign-in, MFA, short-lived credentials. IAM SAML provider is the single-account answer |
| IAM Identity Center + external IdP | AD Connector / AWS Managed Microsoft AD | People already live in an IdP (SAML 2.0 and SCIM). AD options when the directory is Active Directory |
| Cognito | Identity Center | Customers of your app, not your workforce |
| Cross-account role with external ID | IAM user for the vendor / sharing keys | Third-party access with temporary credentials and confused deputy protection |
| Organization trail | A trail per account | One central, tamper-resistant record of every account. Members cannot modify it |
| IAM Access Analyzer | Inspector, Macie, GuardDuty | "Which resources are shared outside my zone of trust" and policy validation. Inspector is vulnerabilities, Macie is sensitive data, GuardDuty is threats |
| Lambda + EventBridge Scheduler | Fargate scheduled task, EC2 cron | A short, infrequent job. Fargate if over 15 minutes, EC2 only if you already run it |
| Centralized root access | Root credentials per member account | Member accounts with no root password to protect, short task-scoped root sessions |

### Exam-style scenarios this project makes concrete
1. "Developers must not be able to disable CloudTrail even with administrator access." Answer: SCP deny on `cloudtrail:StopLogging` and related actions. Milestone 4 and 10 show the error text.
2. "A third party needs access to the company's account without sharing credentials." Answer: cross-account role with external ID. Milestone 6.
3. "Restrict deployments to specific Regions across all accounts." Answer: SCP with `aws:RequestedRegion` and a `NotAction` exemption list for global services. Milestone 4.
4. "The company uses Active Directory and wants employees to sign in with corporate credentials to many accounts." Answer: IAM Identity Center with AD (AD Connector or AWS Managed Microsoft AD) or an external IdP. Milestone 3 note.
5. "Why can the management account still launch instances in a denied Region?" Answer: SCPs do not apply to the management account. Milestone 10.

---

## 9. Risks and unverified items

| Item | Note |
|---|---|
| Console wording and paths | Written from documentation and memory of the console, not clicked through today. Confirm each label while doing the step |
| SCP editor validation in the console | Whether the Organizations SCP editor shows Access Analyzer findings was not verified. The CLI `validate-policy` is authoritative |
| Region deny `NotAction` list | The guide says to re-check the current AWS example because the exempt global services change. Do this at step 2 of milestone 4 |
| Organization quotas (10 accounts, 3 closures at a time, 90-day closed period) | Carried from the guide. Check the Organizations quotas page before creating more accounts |
| "Since August 2026" Identity Center prompt about account access management | Carried from the guide. If the prompt differs, enable it under Settings |
| `ListAccounts` from a delegated administrator | AWS API reference confirms delegated administrators may call it. The Lambda role still needs the IAM permission. Fallback if denied: an Organizations delegation resource policy |
| ReadOnly permission set lacks `sts:AssumeRole` | Assumed from the shape of `ReadOnlyAccess`. Step 2 of milestone 7 adds the inline policy. **Guide gap:** the workshop says to run the auditor with the ReadOnly profile but its trust design names only the Lambda role, so this plan adds the SSO ReadOnly role to the trust condition |
| `validate-logs` from the Security account for a management-owned trail | Not verified. Fallback in milestone 5 step 5 |
| `stop-logging` on a non-existent trail returning an SCP deny | Assumes authorization precedes the lookup. Fallback in milestone 10 step 1 |
| Console "Switch role" has no External ID field | Taken from IAM documentation behaviour as remembered. Confirm in the console |
| Free-plan accounts upgrade to Paid on joining Organizations | Carried from the guide (accounts created on or after 15 July 2025). Check your account's plan before milestone 2 |
| Scheduler time zone | The guide says "02:00 each day". `Australia/Sydney` is this plan's choice |
| Guardrail and later projects | `DeleteDetector`, `PutEventSelectors`, and `UpdateTrail` are denied in every member account. Projects 2 and 3 must suspend GuardDuty with `update-detector --no-enable` and add S3 data events to the org trail from the management account (see their plans) |
