# Plan: Domain 1, Project 3: A locked document vault for a law practice (encrypted, compliant document vault)

**Status:** Draft, awaiting user approval. Nothing in this plan has been built. No AWS resource, project folder, or commit exists yet.

## The goal in plain English

**What you are building:** Imagine a 25-person family law and health-records practice in Sydney. Its scanned contracts and medical reports sit in a shared drive and a personal cloud folder. You will move them into a private vault on AWS. Staff upload and download through a small web service. Each document is stored in Amazon S3 (AWS file storage) and encrypted with a key the practice controls.

**Why it is worth building:** An insurer's audit found that anyone with a folder link could download files, a former employee had deleted a client folder on the way out, and nobody could say who had opened a particular medical report last year.

**What you will have at the end:**
- Try to delete or overwrite a stored document before its retention date and see it refused.
- Switch the key off and watch every document become unreadable, then switch it back on.
- Read a document from a copy in a second Australian Region (Melbourne).
- Answer "who opened this report, and when?" from a log the app team cannot edit.

**What you will learn for the exam:** You will be ready for questions like "the company must control its encryption keys" or "objects must not be deleted for seven years".

| Item | Value |
|---|---|
| Source of truth | `docs/domain/saa-c03-domain1-study-guide.html#project-3` (workshop), `#project-map` |
| Exam domain and task | Domain 1 (Design Secure Architectures), Task 1.3 (appropriate data security controls), plus the Macie use case from Task 1.2 |
| Skills covered | 1.3.1 compliance mapping (Artifact, Config, CloudTrail data events, Macie). 1.3.2 encryption at rest (SSE-KMS with a customer managed key and Bucket Keys, encrypted DynamoDB, field encryption with an encryption context). 1.3.3 encryption in transit (TLS-only bucket policy, HTTPS-only API, optional ACM). 1.3.4 key policies (`kms:ViaService`, encryption context, Macie service-linked role, replication role across Regions). 1.3.5 backups and replication (CRR with a multi-Region key, PITR, AWS Backup cross-Region copy). 1.3.6 data access, lifecycle, protection (presigned URLs, Lifecycle to Glacier, Object Lock, Backup Vault Lock). 1.3.7 rotation and renewal (KMS automatic and on-demand rotation, ACM). 1.1.5 resource policies (bucket policy, key policy) |
| Project folder (created only after approval) | `encrypted-document-vault/` |
| Region | **Primary `ap-southeast-2` (Sydney). Second Region `ap-southeast-4` (Melbourne)** for the replica bucket, the KMS replica key, and the Melbourne backup vault. Every step that targets Melbourne is marked **REGION: ap-southeast-4**. If your account cannot use Melbourne, pick another Region that offers S3 replication, KMS multi-Region keys, DynamoDB, and AWS Backup cross-Region copy, and satisfies your residency rule, then change the code everywhere |
| Prerequisite reading | Guide chapter 3: [KMS](docs/domain/saa-c03-domain1-study-guide.html#t13-kms), [envelope encryption](docs/domain/saa-c03-domain1-study-guide.html#t13-encryption-basics), [key policies and grants](docs/domain/saa-c03-domain1-study-guide.html#t13-key-policies), [encryption at rest](docs/domain/saa-c03-domain1-study-guide.html#t13-at-rest), [encryption in transit](docs/domain/saa-c03-domain1-study-guide.html#t13-in-transit), [lifecycle and retention](docs/domain/saa-c03-domain1-study-guide.html#t13-lifecycle), [backups and replication](docs/domain/saa-c03-domain1-study-guide.html#t13-backup-replication), [data governance](docs/domain/saa-c03-domain1-study-guide.html#t13-governance), [compliance](docs/domain/saa-c03-domain1-study-guide.html#t13-compliance), [rotation and renewal](docs/domain/saa-c03-domain1-study-guide.html#t13-rotation), [hands-on labs](docs/domain/saa-c03-domain1-study-guide.html#t13-labs). Also [resource policies](docs/domain/saa-c03-domain1-study-guide.html#t11-resource-policies), [security services](docs/domain/saa-c03-domain1-study-guide.html#t12-security-services), [secure application access](docs/domain/saa-c03-domain1-study-guide.html#t12-app-auth) |
| Earlier projects whose modules get COPIED | None are required. Deploy into **Project 1's Dev account** if you have one (Admin permission set, because the project creates IAM roles). Staff sign in with Identity Center roles from Project 1, so API calls reuse them. If you built the Chapter 3 labs, their key `alias/saa-d1-data` is single-Region and cannot become multi-Region, so this project creates a new key and new bucket names |
| Tooling | AWS CLI v2, Python 3.13, `uv`, Node.js for CDK. WSL2: `source .venv/bin/activate` in the project folder |

---

## 1. Goal and scope

### Technical inventory (reference, skip on first read)
The numbered list below is the reference inventory. The milestones explain each piece.

1. A **multi-Region KMS customer managed key** `alias/saa-d1-vault` (primary Sydney, replica Melbourne), automatic rotation, a reviewed key policy.
2. An S3 vault bucket `saa-d1-<yourname>-docvault`: SSE-KMS default encryption with Bucket Keys, Block Public Access, versioning, Object Lock (governance, 1 day in the lab), a TLS-and-encryption-enforcing bucket policy, Lifecycle to Glacier Instant Retrieval and Deep Archive.
3. A small API (API Gateway HTTP API with IAM auth, two Lambda functions) that issues presigned URLs, field-encrypts a note with an encryption context, and writes audit items to a DynamoDB table `saa-d1-docvault-meta` (KMS, PITR).
4. Cross-Region Replication to `saa-d1-<yourname>-docvault-mel` in Melbourne under the replica key.
5. AWS Backup: daily plan, cross-Region copy, Vault Lock (governance) on both vaults.
6. CloudTrail S3 data events for the vault, and a Macie one-time discovery job over a scratch bucket.
7. Evidence: Artifact reports, Config managed rules, a Boto3 evidence script, KMS rotation (automatic and on-demand), optional ACM certificate.
8. Measurements (KMS requests with and without Bucket Keys, replication lag) and five deliberate failure tests with restore RPO and RTO.

### Out of scope
| Not in scope | Why |
|---|---|
| Object Lock compliance mode and Vault Lock compliance mode | Irreversible. Lab uses governance mode. Production values are written down, not applied |
| Per-client authorization in the API | Any caller allowed to invoke the route reaches any client. Production would use ABAC with principal tags |
| Separate keys for data and backups | The lab shares one key to keep two keys in total. Production separates them |
| Cross-account backup copy, logically air-gapped vault | Stretch idea |
| AWS Audit Manager | Closed to new customers on 30 Apr 2026. A Boto3 evidence script replaces it |
| CloudTrail Lake | Closed to new customers. Audit queries read the trail's log files from S3 |
| S3 Multi-Region Access Point, CloudFront | Stretch ideas (Domains 2 and 3) |

### Assumptions
- Account is the Project 1 Dev account or a single account where you have an administrator role and can create IAM roles. Everything is tagged `Project=saa-d1`.
- Test data is synthetic only (fake names, emails, and test card numbers from Faker). Never real data.
- Today is 30 Nov 2026. Prices and quotas are read from AWS pages on the day.

---

## 2. Open decisions for you

| # | Decision | Options (one-line trade-off) | Default |
|---|---|---|---|
| D1 | Compute and hosting | **Lambda zip, two functions (API and recorder)** (per-request billing, no VPC) / Lambda container image (images up to 10 GB, slower builds) / FastAPI on Lambda Web Adapter (local Uvicorn, cold-start cost) / ECS on Fargate behind an ALB (no cold starts, hourly ALB and task, needs VPC endpoints or NAT, reuse the Project 2 layout) / ECS on EC2 (cheapest at steady high load, too much here) / EKS (hourly cluster fee) / EC2 with Uvicorn (idle instance to patch) | Lambda zip |
| D1b | Dropped | App Runner is closed to new customers since 30 Apr 2026 | n/a |
| D2 | IaC | **AWS CDK Python, one stack per Region** (L1 `kms.CfnKey(multi_region=True)` and `CfnReplicaKey`, S3 L2 supports Object Lock, Bucket Keys, `enforce_ssl`, lifecycle, `aws_backup` has `LockConfiguration`) / CloudFormation (native types for all, two Regions means two stacks) / Terraform (two Regions via provider aliases, you protect the state) / SAM (shortest for the two functions and the API, rest is plain CloudFormation) / console and CLI scripts (milestones 1 to 8 use them first, hard to reproduce for the DR Region) | CDK Python |
| D3 | Interface | **API Gateway HTTP API with IAM (SigV4) auth** (cheap, HTTPS only, reuses staff roles) / REST API (resource policies, private APIs, usage plans, direct WAF) / FastAPI app on Lambda Web Adapter, Fargate, or EC2 / plain CLI script with the caller's own credentials (no central audit item, every user needs key permissions) | HTTP API + IAM |
| D4 | Second Region | **ap-southeast-4 Melbourne** / another Region that satisfies the same service list and residency | ap-southeast-4 |
| D5 | CloudTrail data-event destination | **Add to the Project 1 organization trail from the management account** (needed if the Project 1 guardrail SCP is attached, see milestone 7) / a new trail `saa-d1-docvault-trail` (works only in an account without that guardrail) | Org trail |
| D6 | Certificate on a custom domain | **Skip** / ACM public certificate for `vault.<yourdomain>` with HTTP API custom domain (only if you own a domain) | Skip |
| D7 | Unit tests | Do you want unit tests? The workshop's definition of done includes `uv run pytest` (input validation, encryption context, recorder key parsing, with `botocore.stub.Stubber` or `moto`). If you say no, that line is dropped | **Not assumed. Please answer yes or no** |

---

## 3. Architecture

### 3.1 Resources and Regions

```mermaid
flowchart LR
  STAFF["Staff laptop (IAM Identity Center role)"] -->|"HTTPS, SigV4"| API["API Gateway HTTP API (IAM auth)"]
  API --> FN["Vault API Lambda (role SaaD1VaultApi)"]
  FN -->|"metadata, audit items"| DDB["DynamoDB saa-d1-docvault-meta (KMS, PITR)"]
  FN -->|"field encryption with context"| KEY["KMS multi-Region key alias/saa-d1-vault (primary)"]
  FN -->|"presigned PUT and GET URLs"| STAFF
  STAFF -->|"HTTPS PUT and GET with presigned URL"| BKT["S3 saa-d1-yourname-docvault (SSE-KMS, Bucket Key, Object Lock, Lifecycle)"]
  BKT -->|"GenerateDataKey and Decrypt via S3"| KEY
  BKT -->|"ObjectCreated event"| EVT["Upload recorder Lambda"]
  EVT --> DDB
  BKT -->|"Cross-Region Replication"| REP["S3 saa-d1-yourname-docvault-mel (Object Lock)"]
  REP --> RKEY["KMS replica key (same mrk- key ID)"]
  DDB -->|"daily backup"| VLT["Backup vault saa-d1-docvault (Vault Lock governance)"]
  VLT -->|"cross-Region copy"| VLT2["Backup vault saa-d1-docvault-mel"]
  BKT -.->|"data events"| CT["CloudTrail trail to log bucket"]
  SCR["S3 saa-d1-yourname-scratch"] -.->|"sensitive data discovery job"| MAC["Amazon Macie"]
  BKT -.-> MAC
  subgraph MEL["ap-southeast-4 (Melbourne)"]
    REP
    RKEY
    VLT2
  end
```

### 3.2 One upload and one download, with every KMS call

```mermaid
sequenceDiagram
  participant L as Staff laptop
  participant A as HTTP API and Lambda
  participant D as DynamoDB
  participant K as KMS
  participant S as S3 vault bucket
  L->>A: POST /documents (client_id, filename, Content-MD5, note)
  A->>K: Encrypt note with encryption context
  A->>D: PutItem status PENDING, encrypted note, audit item
  A-->>L: presigned PUT URL, valid 300 seconds
  L->>S: PUT object over HTTPS with Content-MD5
  S->>S: bucket policy checks TLS and encryption headers
  S->>K: GenerateDataKey (or reuse the bucket-level key)
  S-->>L: 200 with VersionId, retention set by default rule
  S->>A: ObjectCreated event to upload recorder
  A->>D: UpdateItem status UPLOADED, version_id
  L->>A: GET /documents/doc_id
  A->>D: GetItem and write audit item
  A-->>L: presigned GET URL for that version
  L->>S: GET over HTTPS
  S->>K: Decrypt data key as SaaD1VaultApi via S3
  S-->>L: plaintext document over TLS
```

### 3.3 Data path in plain English
Documents never pass through the Lambda. The API returns a presigned URL, a normal S3 request URL carrying a signature made with the Lambda role's temporary credentials, and the laptop sends the file straight to S3. That avoids the 6 MB synchronous Lambda payload and 10 MB API Gateway limits and keeps the API cheap. The cost of that design is that S3 and KMS authorize the request as `SaaD1VaultApi`, and the CloudTrail data event names that role, so the API writes its own audit item (real caller ARN, document, action, request ID) to DynamoDB each time it signs a URL. Milestone 7 shows a stronger option using `SourceIdentity`.

On upload, the Lambda validates input, generates a document ID, and calls KMS `Encrypt` directly on the free-text note with an **encryption context** of `purpose`, `client_id`, `doc_id`. KMS binds those non-secret pairs to the ciphertext: decryption fails unless the caller presents the same pairs, so a ciphertext pasted into another client's record cannot be decrypted, and every KMS event in CloudTrail shows the pairs. The table is also encrypted at rest with the same key, so the note is protected twice. The Lambda signs a PUT URL that includes `Content-MD5` (S3 requires a checksum on uploads that receive an Object Lock retention period, and signing it in rejects a file altered in transit). The bucket policy denies plain HTTP and a different encryption type or key. Default encryption applies SSE-KMS and, with Bucket Keys on, S3 uses a short-lived bucket-level key for many objects instead of calling KMS per object. The default Object Lock rule stamps each new version with a retain-until date. An S3 event invokes the recorder, which saves the version ID so downloads reference an exact locked version. Within minutes replication copies the version to Melbourne, re-encrypted under the replica key, with the same retention date.

On download, S3 asks KMS to decrypt the data key on behalf of `SaaD1VaultApi`, and the key policy allows that only through S3 in Sydney for this bucket. A principal with `s3:GetObject` on the bucket but no key permission gets `AccessDenied`: whoever controls the key policy has the last word on reads.

### 3.4 Four decisions in one sentence each
| Decision | Why |
|---|---|
| One multi-Region key | The field-encrypted notes are ciphertext only the original key material can decrypt, so a Melbourne restore needs the replica to share key material. Cost: one key policy mistake affects both Regions (chapter 3 recommends single-Region keys unless you need this) |
| Governance mode in the lab | Production uses compliance mode, 7 years. The lab uses governance, 1 day, so failure tests and cleanup are possible |
| One key for data and backups | Keeps the lab at two keys. Production gives vaults their own key, because scheduling deletion of a shared key threatens data and backups at once |
| IAM authorization on the API | Staff already have Identity Center roles. A Cognito JWT authorizer (as in Project 2) is the alternative for outside clients |

---

## 4. Conventions used by every checklist

```bash
cd ~/Learning/aws/aws-saa-c03/encrypted-document-vault           # exists only after approval
source .venv/bin/activate                                        # WSL2, after uv sync
export R1=ap-southeast-2 R2=ap-southeast-4
export AWS_REGION=$R1 AWS_DEFAULT_REGION=$R1
export AWS_PROFILE=saa-d1-dev-admin                              # Project 1 Dev account, Admin permission set
export ME=<yourname>                                             # lowercase, used in globally unique S3 names
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)   # read, never typed
export VAULT=saa-d1-$ME-docvault VAULT_MEL=saa-d1-$ME-docvault-mel SCRATCH=saa-d1-$ME-scratch
export TABLE=saa-d1-docvault-meta
```
Key IDs and ARNs are captured with `--query` and reused (`$MRK_ID`, `$MRK_ARN`, `$MRK_ARN_R2`). The KMS rotation APIs accept only a key ID or ARN, not an alias.

### Prerequisite checklist (before milestone 1)
1. [ ] **Enable the Melbourne Region** if needed (it is an opt-in Region).
   - **Console path:** management account, **Account (top right menu) → AWS Regions →** find **Asia Pacific (Melbourne)** **→ Enable**. In the Dev member account, enable it from the management account (**Account → AWS Regions → select account** requires trusted access for AWS Account Management).
   - **CLI path:**
     ```bash
     aws account get-region-opt-status --region-name ap-southeast-4                      # expect ENABLED or ENABLED_BY_DEFAULT
     # if DISABLED, from the management account (member accounts need trusted access first):
     aws organizations enable-aws-service-access --service-principal account.amazonaws.com
     aws account enable-region --account-id $DEV_ID --region-name ap-southeast-4         # takes minutes to hours
     ```
2. [ ] **Check the Project 1 Region deny SCP allows ap-southeast-4** (Project 1 milestone 4 includes it). If you edited the list, add it back. Verify with `aws kms list-keys --region ap-southeast-4`.
3. [ ] **Create the project folder.** `uv init encrypted-document-vault && cd encrypted-document-vault && uv add boto3 && uv add --dev pytest faker` then `mkdir -p src/docvault scripts tests infra policies`. Local only, nothing staged.
4. [ ] **Budget exists** (Project 1 milestone 1, `saa-d1-monthly`). Two KMS keys, Macie, and Config are the main costs.

---

## 5. Milestones

### Milestone 1: Create the multi-Region key, its replica, and a reviewed key policy

**Skills:** 1.3.2, 1.3.4, 1.3.7. **Cost:** each customer managed key is a monthly fee prorated hourly, and each replica counts as a separate key.

#### Why this matters
The practice's insurer asked who can use the encryption key and whether it can be switched off in an emergency. With an AWS managed key (`aws/s3`) nobody can change the policy or disable it. With a customer managed key you write the policy, see every use in CloudTrail, and can disable it. A badly written key policy can also lock everyone out, which is why the first statement keeps the account's IAM in control and the key policy is reviewed before anything is encrypted under it.

#### How it works
```
create-key --multi-region          -> primary mrk-<id> in ap-southeast-2
replicate-key --replica-region ap-southeast-4 -> replica with the SAME key ID and key material, its own policy and alias
key policy = the primary access control. Statements:
  1 EnableIamPolicies  account root, kms:*   (lets IAM policies grant access: prevents lockout, also lets IAM admins decrypt)
  2 KeyAdministrators  SaaD1VaultAdmin: manage, no Encrypt/Decrypt
  3 VaultApiUsesKeyThroughS3ForVaultBucket  SaaD1VaultApi: GenerateDataKey/Decrypt only via S3 in this Region, only for this bucket
  4 VaultApiFieldEncryption  SaaD1VaultApi: Encrypt/Decrypt only with encryption context purpose=docvault-meta
  5 Macie statement added in milestone 7 (a key policy cannot name a role that does not exist yet)
rotation: automatic 365 days, managed on the PRIMARY, applies to the replica; old material is kept so old data still decrypts
```
S3 puts the **bucket ARN** in the encryption context when a Bucket Key is on, and the **object ARN** when it is off. Statement 3 lists both patterns because milestone 9 uses both.

#### What changes
| File | What changes |
|---|---|
| `policies/key-policy-primary.json`, `policies/key-policy-replica.json` | New, generated from the heredocs below |
| `policies/role-trust-*.json` | New: trust documents for the roles |
| `README.md` | Key IDs as variable names only |

#### Implementation checklist
1. [ ] **Create the IAM roles the key policy names** (a key policy rejects principals that do not exist). Roles: `SaaD1VaultAdmin` (key and bucket administration, assumed from your SSO Admin role), `SaaD1VaultApi` (API Lambda), `SaaD1VaultRecorder` (recorder Lambda). Permissions for the two Lambda roles are attached in milestone 3.
   - **Console path:** **IAM → Roles → Create role**. For the two Lambda roles choose **AWS service → Lambda**, attach `AWSLambdaBasicExecutionRole`, names `SaaD1VaultApi` and `SaaD1VaultRecorder`. For `SaaD1VaultAdmin` choose **Custom trust policy**, paste the trust below, attach `AdministratorAccess` (lab only, production would be scoped).
   - **CLI path:**
     ```bash
     LAMBDA_TRUST='{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
     for R in SaaD1VaultApi SaaD1VaultRecorder; do
       aws iam create-role --role-name $R --assume-role-policy-document "$LAMBDA_TRUST" --tags Key=Project,Value=saa-d1
       aws iam attach-role-policy --role-name $R --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
     done
     cat > policies/role-trust-admin.json <<EOF
     {"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"AWS":"arn:aws:iam::$ACCOUNT_ID:root"},"Action":"sts:AssumeRole",
       "Condition":{"ArnLike":{"aws:PrincipalArn":"arn:aws:iam::$ACCOUNT_ID:role/aws-reserved/sso.amazonaws.com/*AWSReservedSSO_Admin_*"}}}]}
     EOF
     aws iam create-role --role-name SaaD1VaultAdmin --assume-role-policy-document file://policies/role-trust-admin.json --tags Key=Project,Value=saa-d1
     aws iam attach-role-policy --role-name SaaD1VaultAdmin --policy-arn arn:aws:iam::aws:policy/AdministratorAccess
     ```
   Add an AWS CLI profile for the admin role in `~/.aws/config`: `[profile saa-d1-vaultadmin]` with `role_arn=arn:aws:iam::<ACCOUNT_ID>:role/SaaD1VaultAdmin`, `source_profile=saa-d1-dev-admin`, `region=ap-southeast-2`.
2. [ ] **Create the multi-Region primary key and its alias.**
   - **Console path:** **Key Management Service → Customer managed keys → Create key → Symmetric → Encrypt and decrypt → Advanced options → Key material origin KMS → Regionality: Multi-Region key → Next**. Alias `saa-d1-vault`, description `saa-d1 document vault`, tag `Project=saa-d1` **→ Next**. Key administrators: `SaaD1VaultAdmin`. Key users: `SaaD1VaultApi` **→ Next → Finish**.
   - **CLI path:**
     ```bash
     MRK_ARN=$(aws kms create-key --multi-region --description "saa-d1 document vault" --tags TagKey=Project,TagValue=saa-d1 --query KeyMetadata.Arn --output text)
     MRK_ID=$(aws kms describe-key --key-id $MRK_ARN --query KeyMetadata.KeyId --output text)     # mrk-...
     aws kms create-alias --alias-name alias/saa-d1-vault --target-key-id $MRK_ID
     ```
3. [ ] **Replicate the key to Melbourne. REGION: ap-southeast-4.**
   - **Console path:** open the key **→ Regionality / Related AWS KMS multi-Region keys → Create new replica keys →** choose **Asia Pacific (Melbourne)**, alias `saa-d1-vault`, key administrators and users as above **→ Create**.
   - **CLI path:**
     ```bash
     aws kms replicate-key --key-id $MRK_ARN --replica-region $R2 --region $R1
     aws kms create-alias --alias-name alias/saa-d1-vault --target-key-id $MRK_ID --region $R2
     export MRK_ARN_R2=arn:aws:kms:$R2:$ACCOUNT_ID:key/$MRK_ID
     ```
4. [ ] **Write and apply the key policies** (workshop section "The key policy", minus the Macie statement). The replica policy differs only in the Region of `kms:ViaService` and the bucket name.
   - **Console path:** key **→ Key policy → Edit**, paste, **Save changes** (once per Region).
   - **CLI path:**
     ```bash
     mk_policy() {  # $1 = region, $2 = bucket
     cat <<EOF
     {"Version":"2012-10-17","Statement":[
      {"Sid":"EnableIamPolicies","Effect":"Allow","Principal":{"AWS":"arn:aws:iam::$ACCOUNT_ID:root"},"Action":"kms:*","Resource":"*"},
      {"Sid":"KeyAdministrators","Effect":"Allow","Principal":{"AWS":"arn:aws:iam::$ACCOUNT_ID:role/SaaD1VaultAdmin"},
       "Action":["kms:Create*","kms:Describe*","kms:Enable*","kms:List*","kms:Put*","kms:Update*","kms:Revoke*","kms:Disable*","kms:Get*","kms:Delete*","kms:TagResource","kms:UntagResource","kms:ReplicateKey","kms:ScheduleKeyDeletion","kms:CancelKeyDeletion","kms:RotateKeyOnDemand"],"Resource":"*"},
      {"Sid":"VaultApiUsesKeyThroughS3ForVaultBucket","Effect":"Allow","Principal":{"AWS":"arn:aws:iam::$ACCOUNT_ID:role/SaaD1VaultApi"},
       "Action":["kms:GenerateDataKey","kms:Decrypt","kms:DescribeKey"],"Resource":"*",
       "Condition":{"StringEquals":{"kms:ViaService":"s3.$1.amazonaws.com"},"StringLike":{"kms:EncryptionContext:aws:s3:arn":["arn:aws:s3:::$2","arn:aws:s3:::$2/*"]}}},
      {"Sid":"VaultApiFieldEncryption","Effect":"Allow","Principal":{"AWS":"arn:aws:iam::$ACCOUNT_ID:role/SaaD1VaultApi"},"Action":["kms:Encrypt","kms:Decrypt"],"Resource":"*",
       "Condition":{"StringEquals":{"kms:EncryptionContext:purpose":"docvault-meta"}}}]}
     EOF
     }
     mk_policy $R1 $VAULT     > policies/key-policy-primary.json
     mk_policy $R2 $VAULT_MEL > policies/key-policy-replica.json
     aws kms put-key-policy --key-id $MRK_ID --policy-name default --policy file://policies/key-policy-primary.json --region $R1
     aws kms put-key-policy --key-id $MRK_ID --policy-name default --policy file://policies/key-policy-replica.json --region $R2
     ```
   Statement 1 keeps the account able to manage the key through IAM, which prevents the lockout chapter 3 warns about. It also means an IAM administrator with `kms:*` can still decrypt, so a real separation of duties also restricts those IAM policies.
5. [ ] **Turn on automatic rotation (365 days) on the primary.**
   - **Console path:** key **→ Key rotation → Edit → Enable automatic key rotation → Rotation period 365 days → Save**.
   - **CLI path:**
     ```bash
     aws kms enable-key-rotation --key-id $MRK_ID --rotation-period-in-days 365
     aws kms get-key-rotation-status --key-id $MRK_ID
     ```
     Expected: `"KeyRotationEnabled": true`, `"RotationPeriodInDays": 365`.
6. [ ] **Verify both keys.**
   ```bash
   aws kms describe-key --key-id alias/saa-d1-vault --query 'KeyMetadata.[KeyManager,MultiRegion,MultiRegionConfiguration.MultiRegionKeyType]' --region $R1
   aws kms describe-key --key-id alias/saa-d1-vault --query 'KeyMetadata.MultiRegionConfiguration.MultiRegionKeyType' --region $R2
   ```
   Expected: `["CUSTOMER", true, "PRIMARY"]` and `"REPLICA"`.

**Cost trap / teardown:** keys cost money and take 7 to 30 days to delete. KMS will not start deletion of a multi-Region primary until its replicas are deleted, so schedule the **replica first**. Keys pending deletion are not charged. Deleting a key makes everything encrypted under it unreadable forever, so teardown the data first.

---

### Milestone 2: Create the vault bucket with encryption, Object Lock, and an enforcing bucket policy

**Skills:** 1.3.2, 1.3.3, 1.3.6, 1.1.5. **Cost:** cents.

#### Why this matters
An insurer's audit found that anyone with a folder link could download files and a departing employee deleted a client folder. A bucket that is public by accident, accepts plain HTTP, or allows an uploader to pick a weaker encryption defeats the key from milestone 1. Object Lock makes each version write-once, so a deletion by a departing administrator does not destroy the record.

#### How it works
```
Upload request -> bucket policy (explicit Deny wins):
   aws:SecureTransport = false                          -> DENY  (HTTP)
   s3:x-amz-server-side-encryption  != aws:kms (IfExists)  -> DENY  (a client that sends AES256)
   s3:x-amz-server-side-encryption-aws-kms-key-id != vault key ARN (IfExists) -> DENY (alias/aws/s3, another key)
   s3:BypassGovernanceRetention by anyone except SaaD1VaultAdmin -> DENY
 no headers at all -> allowed, default encryption applies SSE-KMS with the vault key, Bucket Key on
 default retention rule stamps ObjectLockMode GOVERNANCE + retain-until (1 day) on each new version
```
The `IfExists` form lets a client that sends no headers through (default encryption applies) and keeps multipart uploads working, because `UploadPart` requests carry no encryption headers. Object Lock can be enabled on an existing bucket but never disabled, and versioning can no longer be suspended.

#### What changes
| File | What changes |
|---|---|
| `policies/bucket-policy.json` | New (workshop section "The bucket policy") |
| `policies/encryption.json` | New: SSE-KMS default, Bucket Key, SSE-C blocked |
| `README.md` | Notes on the SSE-C block and Object Lock |

#### Implementation checklist
1. [ ] **Create the bucket with Object Lock** (this also turns on versioning).
   - **Console path:** **S3 → Create bucket → General purpose**, name `saa-d1-<yourname>-docvault`, Region **Asia Pacific (Sydney)**, **ACLs disabled (Bucket owner enforced)**, **Block all public access** on, **Bucket Versioning → Enable**, tag `Project=saa-d1`, **Advanced settings → Object Lock → Enable** and tick the acknowledgement, **Create bucket**.
   - **CLI path:**
     ```bash
     aws s3api create-bucket --bucket $VAULT --region $R1 --create-bucket-configuration LocationConstraint=$R1 --object-lock-enabled-for-bucket
     aws s3api put-bucket-tagging --bucket $VAULT --tagging 'TagSet=[{Key=Project,Value=saa-d1}]'
     aws s3api put-public-access-block --bucket $VAULT --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
     ```
2. [ ] **Set default encryption (SSE-KMS, Bucket Key) and keep SSE-C blocked.** AWS began rolling out an SSE-C block on new buckets in April 2026. Put it in the same configuration so the result does not depend on the rollout.
   - **Console path:** bucket **→ Properties → Default encryption → Edit → Server-side encryption with AWS Key Management Service keys (SSE-KMS) → Choose from your AWS KMS keys → saa-d1-vault → Bucket Key: Enable → Save changes**.
   - **CLI path:**
     ```bash
     cat > policies/encryption.json <<EOF
     {"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"aws:kms","KMSMasterKeyID":"$MRK_ARN"},"BucketKeyEnabled":true,"BlockedEncryptionTypes":{"EncryptionType":["SSE-C"]}}]}
     EOF
     aws s3api put-bucket-encryption --bucket $VAULT --server-side-encryption-configuration file://policies/encryption.json
     aws s3api get-bucket-encryption --bucket $VAULT
     ```
     Expected: `aws:kms`, the key ARN, `"BucketKeyEnabled": true`, `BlockedEncryptionTypes` containing `SSE-C`.
3. [ ] **Set the default retention** (governance, 1 day).
   - **Console path:** bucket **→ Properties → Object Lock → Edit → Default retention: Enable → Governance → 1 Days → Save**.
   - **CLI path:**
     ```bash
     aws s3api put-object-lock-configuration --bucket $VAULT --object-lock-configuration '{"ObjectLockEnabled":"Enabled","Rule":{"DefaultRetention":{"Mode":"GOVERNANCE","Days":1}}}'
     aws s3api get-object-lock-configuration --bucket $VAULT
     ```
4. [ ] **Apply the bucket policy.**
   - **Console path:** bucket **→ Permissions → Bucket policy → Edit**, paste, **Save changes**.
   - **CLI path:**
     ```bash
     cat > policies/bucket-policy.json <<EOF
     {"Version":"2012-10-17","Statement":[
      {"Sid":"DenyInsecureTransport","Effect":"Deny","Principal":"*","Action":"s3:*","Resource":["arn:aws:s3:::$VAULT","arn:aws:s3:::$VAULT/*"],"Condition":{"Bool":{"aws:SecureTransport":"false"}}},
      {"Sid":"DenyNonKmsEncryptionHeader","Effect":"Deny","Principal":"*","Action":"s3:PutObject","Resource":"arn:aws:s3:::$VAULT/*","Condition":{"StringNotEqualsIfExists":{"s3:x-amz-server-side-encryption":"aws:kms"}}},
      {"Sid":"DenyWrongKmsKey","Effect":"Deny","Principal":"*","Action":"s3:PutObject","Resource":"arn:aws:s3:::$VAULT/*","Condition":{"StringNotEqualsIfExists":{"s3:x-amz-server-side-encryption-aws-kms-key-id":"$MRK_ARN"}}},
      {"Sid":"OnlyVaultAdminMayBypassGovernance","Effect":"Deny","Principal":"*","Action":"s3:BypassGovernanceRetention","Resource":"arn:aws:s3:::$VAULT/*","Condition":{"ArnNotEquals":{"aws:PrincipalArn":"arn:aws:iam::$ACCOUNT_ID:role/SaaD1VaultAdmin"}}}]}
     EOF
     aws s3api put-bucket-policy --bucket $VAULT --policy file://policies/bucket-policy.json
     ```
5. [ ] **Upload one file and read its metadata.**
   ```bash
   echo "vault smoke test" > /tmp/smoke.txt
   aws s3 cp /tmp/smoke.txt s3://$VAULT/lab/smoke.txt
   aws s3api head-object --bucket $VAULT --key lab/smoke.txt --query '[ServerSideEncryption,SSEKMSKeyId,BucketKeyEnabled,ObjectLockMode,ObjectLockRetainUntilDate]'
   ```
   Expected: `"aws:kms"`, the key ARN, `true`, `"GOVERNANCE"`, a date about one day ahead. (If the console upload is denied, it sent an explicit key header in a form the policy does not match. The CLI is the reliable check.)

**Cost trap / teardown:** the locked versions cannot be deleted for 1 day except with `--bypass-governance-retention` as `SaaD1VaultAdmin`. Teardown empties versions with that bypass.

---

### Milestone 3: Add the metadata table and the vault API

**Skills:** 1.3.2, 1.3.3, 1.3.4, 1.3.6. **Cost:** cents.

#### Why this matters
"Nobody could say who opened a particular medical report last year." The data events in CloudTrail show only the signer role, because the Lambda signs the URL. Without the API's own audit item, the real person is lost. Also, a free-text note like "client disputes custody terms" sitting in plaintext in a table is readable by anyone with table read access.

#### How it works
```
POST /documents  (IAM auth: caller's role must allow execute-api:Invoke)
  Lambda: validate (regex on client_id, filename, Content-MD5; note <= 4096 bytes)
          doc_id = uuid; note_ct = KMS Encrypt(note, EncryptionContext={purpose, client_id, doc_id})
          DynamoDB: pk=CLIENT#<id>, sk=DOC#<doc_id>, status PENDING, note_ct, created_by
          audit item: pk=CLIENT#<id>, sk=AUDIT#<time>#<rand>, caller, request_id
          return presigned PUT (300 s, Content-MD5 signed in)
S3 ObjectCreated (prefix clients/) -> recorder: status UPLOADED, version_id, size
GET /documents/{doc_id}?client_id=...  -> audit item, presigned GET for that VersionId, note decrypted with the same context
Note decrypted with a different doc_id -> InvalidCiphertextException
```
The presigned URL is signed with the Lambda role's temporary credentials, so it stops working when that session expires even if `ExpiresIn` has not passed: keep the TTL short. DynamoDB with a customer managed key calls KMS on behalf of each caller to decrypt the table key, so both Lambda roles need `kms:Decrypt` and `kms:DescribeKey` on the vault key with `kms:ViaService = dynamodb.ap-southeast-2.amazonaws.com`.

#### What changes
| File | What changes |
|---|---|
| `src/docvault/vault.py` | Copy the workshop module "The vault module" verbatim (API and recorder handlers). **Plan addition:** in `recorder_handler`, add `ConditionExpression="attribute_exists(pk)"` and ignore `ConditionalCheckFailedException`, so objects uploaded outside the API (for example `clients/lagtest/...` in milestone 9) do not create ghost items or errors. Also tolerate keys that do not split into four parts |
| `src/docvault/__init__.py` | Empty |
| `scripts/client.py` | New: SigV4-signed client (`botocore.auth.SigV4Auth` plus `httpx`) with `upload`, `download`, and `audit` commands (the last prints a client's DynamoDB audit items through `list_audit`), computes `base64(md5(data))` |
| `policies/api-role-policy.json`, `policies/recorder-role-policy.json` | New |
| `tests/test_vault.py` | Only if D7 is yes |

#### Implementation checklist
1. [ ] **Create the table with the vault key and PITR.**
   - **Console path:** **DynamoDB → Tables → Create table**: name `saa-d1-docvault-meta`, partition key `pk` (String), sort key `sk` (String). **Customize settings → Capacity mode On-demand → Encryption at rest: Stored in your account, owned and managed by you → saa-d1-vault**. Tag `Project=saa-d1`. After creation, **Backups → Point-in-time recovery → Edit → Turn on, retention 35 days**.
   - **CLI path:**
     ```bash
     aws dynamodb create-table --table-name $TABLE --billing-mode PAY_PER_REQUEST \
       --attribute-definitions AttributeName=pk,AttributeType=S AttributeName=sk,AttributeType=S \
       --key-schema AttributeName=pk,KeyType=HASH AttributeName=sk,KeyType=RANGE \
       --sse-specification Enabled=true,SSEType=KMS,KMSMasterKeyId=alias/saa-d1-vault --tags Key=Project,Value=saa-d1
     aws dynamodb wait table-exists --table-name $TABLE
     aws dynamodb update-continuous-backups --table-name $TABLE --point-in-time-recovery-specification PointInTimeRecoveryEnabled=true,RecoveryPeriodInDays=35
     TABLE_ARN=$(aws dynamodb describe-table --table-name $TABLE --query Table.TableArn --output text)
     ```
2. [ ] **Attach permissions to the two Lambda roles.**
   - **Console path:** **IAM → Roles → SaaD1VaultApi → Add permissions → Create inline policy → JSON**, paste, name `vault-api`. Repeat for `SaaD1VaultRecorder` with `vault-recorder`.
   - **CLI path:**
     ```bash
     cat > policies/api-role-policy.json <<EOF
     {"Version":"2012-10-17","Statement":[
      {"Effect":"Allow","Action":["s3:PutObject","s3:GetObject"],"Resource":"arn:aws:s3:::$VAULT/clients/*"},
      {"Effect":"Allow","Action":["dynamodb:PutItem","dynamodb:GetItem","dynamodb:Query"],"Resource":"$TABLE_ARN"},
      {"Effect":"Allow","Action":["kms:Decrypt","kms:DescribeKey"],"Resource":"$MRK_ARN","Condition":{"StringEquals":{"kms:ViaService":"dynamodb.$R1.amazonaws.com"}}}]}
     EOF
     cat > policies/recorder-role-policy.json <<EOF
     {"Version":"2012-10-17","Statement":[
      {"Effect":"Allow","Action":["dynamodb:UpdateItem"],"Resource":"$TABLE_ARN"},
      {"Effect":"Allow","Action":["kms:Decrypt","kms:DescribeKey","kms:Encrypt","kms:GenerateDataKey*"],"Resource":"$MRK_ARN","Condition":{"StringEquals":{"kms:ViaService":"dynamodb.$R1.amazonaws.com"}}}]}
     EOF
     aws iam put-role-policy --role-name SaaD1VaultApi --policy-name vault-api --policy-document file://policies/api-role-policy.json
     aws iam put-role-policy --role-name SaaD1VaultRecorder --policy-name vault-recorder --policy-document file://policies/recorder-role-policy.json
     ```
   The API role's KMS access for S3 and for note encryption comes from the **key policy**, not from IAM. The DynamoDB principal that creates or changes the table (your deploy role) also needs `kms:CreateGrant`, which its administrator rights and the key policy's first statement provide.
3. [ ] **Package and create the two functions.**
   - **Console path:** **Lambda → Create function → Author from scratch**: `saa-d1-vault-api`, **Python 3.13**, **Use an existing role → SaaD1VaultApi**; upload `build/vault.zip` (**Code → Upload from → .zip file**); **Runtime settings → Handler** `docvault.vault.api_handler`; **Configuration → Environment variables** `VAULT_BUCKET`, `VAULT_TABLE`, `VAULT_KEY_ARN`, `URL_TTL_SECONDS=300`. Repeat for `saa-d1-vault-recorder` with handler `docvault.vault.recorder_handler` and role `SaaD1VaultRecorder`.
   - **CLI path:**
     ```bash
     mkdir -p build && (cd src && zip -qr ../build/vault.zip docvault)
     for F in api recorder; do
       ROLE=SaaD1VaultApi; [ $F = recorder ] && ROLE=SaaD1VaultRecorder
       aws lambda create-function --function-name saa-d1-vault-$F --runtime python3.13 --handler docvault.vault.${F}_handler \
         --zip-file fileb://build/vault.zip --role arn:aws:iam::$ACCOUNT_ID:role/$ROLE --timeout 15 --memory-size 256 \
         --environment "Variables={VAULT_BUCKET=$VAULT,VAULT_TABLE=$TABLE,VAULT_KEY_ARN=$MRK_ARN,URL_TTL_SECONDS=300}" --tags Project=saa-d1
     done
     ```
4. [ ] **Create the HTTP API with IAM authorization.**
   - **Console path:** **API Gateway → Create API → HTTP API → Build**: Integrations **Add integration → Lambda → saa-d1-vault-api**, API name `saa-d1-vault-api`. Routes `POST /documents` and `GET /documents/{doc_id}`. Stage `$default` with auto-deploy. Then **Authorization →** select each route **→ Attach authorization → AWS_IAM**.
   - **CLI path:**
     ```bash
     API_ID=$(aws apigatewayv2 create-api --name saa-d1-vault-api --protocol-type HTTP --tags Project=saa-d1 --query ApiId --output text)
     FN_ARN=arn:aws:lambda:$R1:$ACCOUNT_ID:function:saa-d1-vault-api
     INT_ID=$(aws apigatewayv2 create-integration --api-id $API_ID --integration-type AWS_PROXY --integration-uri $FN_ARN --payload-format-version 2.0 --query IntegrationId --output text)
     aws apigatewayv2 create-route --api-id $API_ID --route-key "POST /documents" --target integrations/$INT_ID --authorization-type AWS_IAM
     aws apigatewayv2 create-route --api-id $API_ID --route-key "GET /documents/{doc_id}" --target integrations/$INT_ID --authorization-type AWS_IAM
     aws apigatewayv2 create-stage --api-id $API_ID --stage-name '$default' --auto-deploy
     aws lambda add-permission --function-name saa-d1-vault-api --statement-id apigw --action lambda:InvokeFunction --principal apigateway.amazonaws.com --source-arn "arn:aws:execute-api:$R1:$ACCOUNT_ID:$API_ID/*/*"
     API_URL=$(aws apigatewayv2 get-api --api-id $API_ID --query ApiEndpoint --output text)
     ```
5. [ ] **Connect the S3 event to the recorder.**
   - **Console path:** bucket **→ Properties → Event notifications → Create event notification**: name `recorder`, prefix `clients/`, event **All object create events**, destination **Lambda function → saa-d1-vault-recorder**.
   - **CLI path:**
     ```bash
     aws lambda add-permission --function-name saa-d1-vault-recorder --statement-id s3 --action lambda:InvokeFunction --principal s3.amazonaws.com --source-arn arn:aws:s3:::$VAULT --source-account $ACCOUNT_ID
     aws s3api put-bucket-notification-configuration --bucket $VAULT --notification-configuration "{\"LambdaFunctionConfigurations\":[{\"Id\":\"recorder\",\"LambdaFunctionArn\":\"arn:aws:lambda:$R1:$ACCOUNT_ID:function:saa-d1-vault-recorder\",\"Events\":[\"s3:ObjectCreated:*\"],\"Filter\":{\"Key\":{\"FilterRules\":[{\"Name\":\"prefix\",\"Value\":\"clients/\"}]}}}]}"
     ```
6. [ ] **Upload and download a test PDF through the API, then find the KMS event.**
   ```bash
   uv run python scripts/client.py upload ./test.pdf --client acme-pty --note "client disputes custody terms"
   uv run python scripts/client.py download <DOC_ID> --client acme-pty
   aws dynamodb get-item --table-name $TABLE --key '{"pk":{"S":"CLIENT#acme-pty"},"sk":{"S":"DOC#<DOC_ID>"}}' --query 'Item.[status.S,version_id.S]'
   aws cloudtrail lookup-events --lookup-attributes AttributeKey=EventName,AttributeValue=Encrypt --max-results 3 --query 'Events[].CloudTrailEvent' --output text | head -c 1500
   ```
   Expected: status `UPLOADED` with a `version_id`, and the KMS `Encrypt` event shows `encryptionContext` with `purpose`, `client_id`, `doc_id`. (CloudTrail event history lags a few minutes.)
7. [ ] **Verify table encryption and PITR.** `aws dynamodb describe-table --table-name $TABLE --query 'Table.SSEDescription'` and `aws dynamodb describe-continuous-backups --table-name $TABLE --query 'ContinuousBackupsDescription.PointInTimeRecoveryDescription.PointInTimeRecoveryStatus'`. Expected `"SSEType": "KMS"` with the vault key and `"ENABLED"`.

**Cost trap / teardown:** HTTP API, Lambda, and on-demand DynamoDB are pay per request, cents. Delete API, functions, table at teardown (after the restore tests).

---

### Milestone 4: Add lifecycle rules and practice retention controls

**Skills:** 1.3.6, 1.3.1. **Cost:** cents (Glacier minimum duration charges on the lab transition).

#### Why this matters
Old documents should cost less, but an auditor's request must still be answerable within a day. Glacier Instant Retrieval returns objects in milliseconds, Deep Archive within about 12 hours on a standard retrieval. A lifecycle rule that expires a locked version early would also be a compliance incident, so you need to see that Lifecycle cannot remove a locked version.

#### How it works
```
Lifecycle (runs about once a day, not instantly):
  clients/  : day 30 -> GLACIER_IR, day 365 -> DEEP_ARCHIVE, noncurrent 30 -> GLACIER_IR
  lab/      : day 0  -> GLACIER_IR    (so you can watch a transition tomorrow; objects must be larger than 128 KB)
  all       : abort incomplete multipart uploads after 7 days
Lifecycle cannot delete a locked version. An expiration on a current version only adds a delete marker.
Legal hold = protection with NO end date (litigation). Retention period = a fixed end date from the records schedule.
Minimum storage charges: GLACIER_IR 90 days, DEEP_ARCHIVE 180 days.
```

#### What changes
| File | What changes |
|---|---|
| `policies/lifecycle.json` | New (workshop section "Lifecycle, replication, backup plan, and data event selector", lifecycle block) |
| `README.md` | Design note: legal hold versus retention, and the production setting (compliance mode, 2,557 days for seven years including leap days, with a lifecycle expiration that never fires before the retention date) |

#### Implementation checklist
1. [ ] **Apply the lifecycle configuration.**
   - **Console path:** bucket **→ Management → Lifecycle rules → Create lifecycle rule**. Rule `archive-client-documents`, prefix `clients/`, actions **Move current versions between storage classes** (Glacier Instant Retrieval at 30 days, Glacier Deep Archive at 365 days) and **Move noncurrent versions** (Glacier Instant Retrieval, 30 days). Rule `lab-fast-transition`, prefix `lab/`, Glacier Instant Retrieval at 0 days. Rule `abort-incomplete-uploads`, whole bucket, 7 days.
   - **CLI path:**
     ```bash
     cat > policies/lifecycle.json <<'EOF'
     {"Rules":[
      {"ID":"archive-client-documents","Status":"Enabled","Filter":{"Prefix":"clients/"},
       "Transitions":[{"Days":30,"StorageClass":"GLACIER_IR"},{"Days":365,"StorageClass":"DEEP_ARCHIVE"}],
       "NoncurrentVersionTransitions":[{"NoncurrentDays":30,"StorageClass":"GLACIER_IR"}]},
      {"ID":"lab-fast-transition","Status":"Enabled","Filter":{"Prefix":"lab/"},"Transitions":[{"Days":0,"StorageClass":"GLACIER_IR"}]},
      {"ID":"abort-incomplete-uploads","Status":"Enabled","Filter":{"Prefix":""},"AbortIncompleteMultipartUpload":{"DaysAfterInitiation":7}}]}
     EOF
     aws s3api put-bucket-lifecycle-configuration --bucket $VAULT --lifecycle-configuration file://policies/lifecycle.json
     aws s3api get-bucket-lifecycle-configuration --bucket $VAULT --query 'Rules[].ID'
     ```
2. [ ] **Upload a file larger than 128 KB under `lab/`** (smaller objects are not transitioned by default): `head -c 200000 /dev/urandom > /tmp/big.bin && aws s3 cp /tmp/big.bin s3://$VAULT/lab/big.bin`. Check the next day: `aws s3api head-object --bucket $VAULT --key lab/big.bin --query StorageClass` should return `GLACIER_IR`.
3. [ ] **Put a legal hold on one document and try to delete it.**
   - **Console path:** bucket **→ Objects →** the object **→ Properties → Object Lock legal hold → Edit → Enable**.
   - **CLI path:**
     ```bash
     aws s3api put-object-legal-hold --bucket $VAULT --key lab/big.bin --legal-hold Status=ON
     VID=$(aws s3api list-object-versions --bucket $VAULT --prefix lab/big.bin --query 'Versions[0].VersionId' --output text)
     aws s3api delete-object --bucket $VAULT --key lab/big.bin --version-id $VID      # AccessDenied
     aws s3api put-object-legal-hold --bucket $VAULT --key lab/big.bin --legal-hold Status=OFF   # release before teardown
     ```
4. [ ] **Write the design note** (in the README) on hold versus retention and the production setting.

**Cost trap / teardown:** the lab transition leaves a few cents of minimum-duration charges. Release legal holds before teardown.

---

### Milestone 5: Replicate documents to Melbourne

**Skills:** 1.3.5, 1.3.4. **REGION: ap-southeast-4 for the destination bucket and the replica key.** **Cost:** inter-Region transfer per GB, replication requests, a second bucket.

#### Why this matters
If the Sydney bucket becomes unavailable, the practice must still read every document from a second Australian Region. The catch is that replicated objects must be re-encrypted under a key valid in the destination Region, and the replication role needs permission on both keys. Missing the destination key permission is the classic reason replication sits at `FAILED`.

#### How it works
```
PutObject in Sydney (clients/) -> S3 Replication (async) using role SaaD1VaultReplication
   role reads the version, its tags, retention and legal hold; decrypts with the primary key
   writes into saa-d1-<me>-docvault-mel, encrypts with the REPLICA key (bucket key on at destination)
source head-object: ReplicationStatus COMPLETED ; destination head-object: REPLICA (same retain-until date)
Existing objects are NOT replicated by a new rule: use S3 Batch Replication once (or re-upload test files).
Delete marker replication stays OFF, so a delete marker in Sydney does not hide the document in Melbourne.
Replication Time Control (RTC) is optional: 15-minute SLA, per-GB charge.
```
The S3 documentation also describes a multi-Region key resolution setting added in November 2026 (`UseSourceMultiRegionKey` with `Status: Enabled` in `EncryptionConfiguration`) that picks the related replica key automatically. Naming the replica key explicitly, as here, works with older CLI and SDK versions too.

#### What changes
| File | What changes |
|---|---|
| `policies/replication-role-policy.json`, `policies/replication.json` | New (workshop section "Lifecycle, replication, backup plan, and data event selector") |
| `README.md` | Replication status evidence |

#### Implementation checklist
1. [ ] **Create the destination bucket. REGION: ap-southeast-4.** Object Lock must be on at the destination because the source has it.
   - **Console path:** switch the console Region to **Asia Pacific (Melbourne)**. **S3 → Create bucket**: name `saa-d1-<yourname>-docvault-mel`, Block all public access on, **Versioning Enable**, **Default encryption SSE-KMS → Enter KMS key ARN** (the replica key ARN `arn:aws:kms:ap-southeast-4:<ACCOUNT_ID>:key/<MRK_ID>`), **Bucket Key Enable**, **Object Lock Enable**, tag `Project=saa-d1`.
   - **CLI path:**
     ```bash
     aws s3api create-bucket --bucket $VAULT_MEL --region $R2 --create-bucket-configuration LocationConstraint=$R2 --object-lock-enabled-for-bucket
     aws s3api put-public-access-block --bucket $VAULT_MEL --region $R2 --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
     aws s3api put-bucket-encryption --bucket $VAULT_MEL --region $R2 --server-side-encryption-configuration "{\"Rules\":[{\"ApplyServerSideEncryptionByDefault\":{\"SSEAlgorithm\":\"aws:kms\",\"KMSMasterKeyID\":\"$MRK_ARN_R2\"},\"BucketKeyEnabled\":true,\"BlockedEncryptionTypes\":{\"EncryptionType\":[\"SSE-C\"]}}]}"
     aws s3api put-bucket-tagging --bucket $VAULT_MEL --region $R2 --tagging 'TagSet=[{Key=Project,Value=saa-d1}]'
     ```
2. [ ] **Create the replication role** `SaaD1VaultReplication` (trusted by `s3.amazonaws.com`).
   - **Console path:** **IAM → Roles → Create role → Custom trust policy** with `s3.amazonaws.com`, no managed policies, name `SaaD1VaultReplication`, then **Add permissions → Create inline policy → JSON** with the policy below.
   - **CLI path:**
     ```bash
     aws iam create-role --role-name SaaD1VaultReplication --tags Key=Project,Value=saa-d1 --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"s3.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
     cat > policies/replication-role-policy.json <<EOF
     {"Version":"2012-10-17","Statement":[
      {"Effect":"Allow","Action":["s3:GetReplicationConfiguration","s3:ListBucket"],"Resource":"arn:aws:s3:::$VAULT"},
      {"Effect":"Allow","Action":["s3:GetObjectVersionForReplication","s3:GetObjectVersionAcl","s3:GetObjectVersionTagging","s3:GetObjectRetention","s3:GetObjectLegalHold"],"Resource":"arn:aws:s3:::$VAULT/*"},
      {"Effect":"Allow","Action":["s3:ReplicateObject","s3:ReplicateDelete","s3:ReplicateTags"],"Resource":"arn:aws:s3:::$VAULT_MEL/*"},
      {"Effect":"Allow","Action":"kms:Decrypt","Resource":"$MRK_ARN"},
      {"Effect":"Allow","Action":["kms:Encrypt","kms:GenerateDataKey","kms:Decrypt"],"Resource":"$MRK_ARN_R2"}]}
     EOF
     aws iam put-role-policy --role-name SaaD1VaultReplication --policy-name replicate --policy-document file://policies/replication-role-policy.json
     ```
   The role's KMS access comes from IAM because key policy statement 1 delegates to IAM. `kms:Encrypt`, `GenerateDataKey`, and `Decrypt` on the replica key are needed because the destination uses a Bucket Key.
3. [ ] **Apply the replication configuration** (source bucket, Sydney).
   - **Console path:** **S3 → saa-d1-<yourname>-docvault → Management → Replication rules → Create replication rule**: name `dr-to-melbourne`, status Enabled, **Limit the scope: Filter prefix `clients/`**, destination **Choose a bucket in this account →** the Melbourne bucket, IAM role `SaaD1VaultReplication`, tick **Replicate objects encrypted with AWS KMS** and choose the replica key, **Delete marker replication** off. When asked, answer **Yes, replicate existing objects** to start a Batch Replication job for the M3 test document.
   - **CLI path:**
     ```bash
     cat > policies/replication.json <<EOF
     {"Role":"arn:aws:iam::$ACCOUNT_ID:role/SaaD1VaultReplication","Rules":[{"ID":"dr-to-melbourne","Priority":1,"Status":"Enabled","Filter":{"Prefix":"clients/"},
       "DeleteMarkerReplication":{"Status":"Disabled"},"SourceSelectionCriteria":{"SseKmsEncryptedObjects":{"Status":"Enabled"}},
       "Destination":{"Bucket":"arn:aws:s3:::$VAULT_MEL","StorageClass":"STANDARD","EncryptionConfiguration":{"ReplicaKmsKeyID":"$MRK_ARN_R2"}}}]}
     EOF
     aws s3api put-bucket-replication --bucket $VAULT --replication-configuration file://policies/replication.json
     ```
4. [ ] **Replicate the pre-existing test document.** The console wizard in step 3 offers Batch Replication. On the CLI, the simplest equivalent is to upload a new version through the API (`scripts/client.py upload ...`), which replicates automatically. (S3 Batch Replication through `aws s3control create-job` needs a manifest generator and a job role, and is not spelled out here.)
5. [ ] **Verify.**
   ```bash
   aws s3api head-object --bucket $VAULT --key <OBJECT_KEY> --query '[ReplicationStatus,ObjectLockRetainUntilDate]'
   aws s3api head-object --bucket $VAULT_MEL --key <OBJECT_KEY> --region $R2 --query '[ReplicationStatus,SSEKMSKeyId,ObjectLockRetainUntilDate]'
   ```
   Expected: `COMPLETED` in Sydney. `REPLICA`, the replica key ARN, and the same retain-until date in Melbourne. If it stays `PENDING` or goes `FAILED`, read `aws s3api head-object` `ReplicationStatus` and the replication metrics, and check the role's key permissions first.

**Cost trap / teardown:** remove the replication rule before emptying buckets (`aws s3api delete-bucket-replication --bucket $VAULT`). The destination bucket's locked replicas need a governance bypass to delete.

---

### Milestone 6: Back up the metadata with a locked vault and a cross-Region copy

**Skills:** 1.3.5, 1.3.6. **REGION: ap-southeast-4 for the Melbourne vault.** **Cost:** backup storage and cross-Region copy transfer, cents for a tiny table.

#### Why this matters
PITR covers a bad script in the last 35 days (RPO 5 minutes), but it lives with the table. If the account is compromised or the table is deleted, you want a backup that sits elsewhere and cannot be deleted by the same administrator. A locked vault enforces minimum and maximum retention. Governance mode can be removed, compliance mode cannot, so the lab uses governance.

#### How it works
```
AWS Backup plan (daily 15:00 UTC = 01:00 Sydney standard time, 7-day retention, copy rule to Melbourne, 7 days)
  -> recovery point in vault saa-d1-docvault (Sydney), encrypted with the vault key
  -> copy job -> recovery point in saa-d1-docvault-mel (Melbourne), encrypted with the replica key
Vault Lock (governance): --min-retention-days 1 --max-retention-days 35, NO --changeable-for-days
   (passing --changeable-for-days switches to COMPLIANCE mode, which becomes permanent after the grace time)
Advanced features for DynamoDB must be on: they enable cross-Region and cross-account copies of DynamoDB backups.
```
Both retention values (7 days) sit inside the 1 to 35 day vault lock range, otherwise the job fails. An **on-demand** backup does not run the plan's copy rule, so you start the copy job yourself in this milestone to see the Melbourne recovery point right away.

#### What changes
| File | What changes |
|---|---|
| `policies/backup-plan.json` | New (workshop section, backup plan block) |
| `policies/backup-role-*.json` | New: service role for AWS Backup |
| `README.md` | RPO and RTO targets table (5 minutes PITR, 24 hours backups, 1 hour RTO) |

#### Implementation checklist
1. [ ] **Turn on advanced features for DynamoDB backups in both Regions.**
   - **Console path:** **AWS Backup → Settings → Advanced features for Amazon DynamoDB backups → Enable** (switch the Region selector to Melbourne and repeat).
   - **CLI path:**
     ```bash
     aws backup update-region-settings --resource-type-management-preference DynamoDB=true --region $R1
     aws backup update-region-settings --resource-type-management-preference DynamoDB=true --region $R2
     aws backup describe-region-settings --region $R1 --query ResourceTypeManagementPreference
     ```
2. [ ] **Create the AWS Backup service role** if `AWSBackupDefaultServiceRole` does not exist (the console creates it when you first use the default role).
   - **Console path:** **AWS Backup → Backup plans → Create backup plan** creates the default role the first time you assign resources. Or **IAM → Roles → Create role → AWS service → Backup**.
   - **CLI path:**
     ```bash
     aws iam create-role --role-name AWSBackupDefaultServiceRole --path /service-role/ --tags Key=Project,Value=saa-d1 \
       --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"backup.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
     for P in AWSBackupServiceRolePolicyForBackup AWSBackupServiceRolePolicyForRestores; do
       aws iam attach-role-policy --role-name AWSBackupDefaultServiceRole --policy-arn arn:aws:iam::aws:policy/service-role/$P; done
     aws iam put-role-policy --role-name AWSBackupDefaultServiceRole --policy-name vault-key --policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":[\"kms:Decrypt\",\"kms:Encrypt\",\"kms:GenerateDataKey*\",\"kms:DescribeKey\",\"kms:CreateGrant\"],\"Resource\":[\"$MRK_ARN\",\"$MRK_ARN_R2\"]}]}"
     BACKUP_ROLE=arn:aws:iam::$ACCOUNT_ID:role/service-role/AWSBackupDefaultServiceRole
     ```
3. [ ] **Create the two vaults and lock both in governance mode.**
   - **Console path:** **AWS Backup → Backup vaults → Create backup vault**: name `saa-d1-docvault`, **Encryption key → saa-d1-vault**, tag `Project=saa-d1`. Switch to Melbourne and repeat for `saa-d1-docvault-mel` with the replica key. Open each vault **→ Vault lock → Create vault lock → Governance mode** (do not choose compliance), minimum retention 1 day, maximum 35 days.
   - **CLI path:**
     ```bash
     aws backup create-backup-vault --backup-vault-name saa-d1-docvault --encryption-key-arn $MRK_ARN --backup-vault-tags Project=saa-d1 --region $R1
     aws backup create-backup-vault --backup-vault-name saa-d1-docvault-mel --encryption-key-arn $MRK_ARN_R2 --backup-vault-tags Project=saa-d1 --region $R2
     aws backup put-backup-vault-lock-configuration --backup-vault-name saa-d1-docvault     --min-retention-days 1 --max-retention-days 35 --region $R1
     aws backup put-backup-vault-lock-configuration --backup-vault-name saa-d1-docvault-mel --min-retention-days 1 --max-retention-days 35 --region $R2
     aws backup describe-backup-vault --backup-vault-name saa-d1-docvault --query '[Locked,MinRetentionDays,LockDate]' --region $R1
     ```
     Expected: `[true, 1, null]`. A null `LockDate` is the sign of governance mode.
4. [ ] **Create the plan and assign the table.**
   - **Console path:** **AWS Backup → Backup plans → Create backup plan → Build a new plan**: name `saa-d1-docvault-daily`, rule `daily-with-melbourne-copy`, vault `saa-d1-docvault`, frequency Daily, start time 15:00 UTC (custom cron `0 15 * * ? *`), start within 1 hour, complete within 3 hours, **Retention 7 days**, **Copy to destination → Asia Pacific (Melbourne) → saa-d1-docvault-mel**, retention 7 days. **Assign resources**: name `docvault-meta`, role default, **Include specific resource types → DynamoDB → saa-d1-docvault-meta**.
   - **CLI path:**
     ```bash
     cat > policies/backup-plan.json <<EOF
     {"BackupPlanName":"saa-d1-docvault-daily","Rules":[{"RuleName":"daily-with-melbourne-copy","TargetBackupVaultName":"saa-d1-docvault",
       "ScheduleExpression":"cron(0 15 * * ? *)","StartWindowMinutes":60,"CompletionWindowMinutes":180,"Lifecycle":{"DeleteAfterDays":7},
       "CopyActions":[{"DestinationBackupVaultArn":"arn:aws:backup:$R2:$ACCOUNT_ID:backup-vault:saa-d1-docvault-mel","Lifecycle":{"DeleteAfterDays":7}}]}]}
     EOF
     PLAN_ID=$(aws backup create-backup-plan --backup-plan file://policies/backup-plan.json --region $R1 --query BackupPlanId --output text)
     aws backup create-backup-selection --backup-plan-id $PLAN_ID --region $R1 --backup-selection "{\"SelectionName\":\"docvault-meta\",\"IamRoleArn\":\"$BACKUP_ROLE\",\"Resources\":[\"$TABLE_ARN\"]}"
     ```
5. [ ] **Start one on-demand backup and one copy job** (so you do not wait for the schedule).
   ```bash
   JOB=$(aws backup start-backup-job --backup-vault-name saa-d1-docvault --resource-arn $TABLE_ARN --iam-role-arn $BACKUP_ROLE --lifecycle DeleteAfterDays=7 --region $R1 --query BackupJobId --output text)
   aws backup describe-backup-job --backup-job-id $JOB --region $R1 --query '[State,RecoveryPointArn]'      # wait for COMPLETED
   RP=$(aws backup describe-backup-job --backup-job-id $JOB --region $R1 --query RecoveryPointArn --output text)
   aws backup start-copy-job --recovery-point-arn $RP --source-backup-vault-name saa-d1-docvault --destination-backup-vault-arn arn:aws:backup:$R2:$ACCOUNT_ID:backup-vault:saa-d1-docvault-mel --iam-role-arn $BACKUP_ROLE --lifecycle DeleteAfterDays=7 --region $R1
   aws backup list-recovery-points-by-backup-vault --backup-vault-name saa-d1-docvault-mel --region $R2 --query 'RecoveryPoints[].[RecoveryPointArn,Status]'
   ```
   Expected: a recovery point in the Melbourne vault.
   - **Console path:** **AWS Backup → Backup vaults → saa-d1-docvault →** the recovery point **→ Actions → Copy**, destination Melbourne vault. **Jobs → Copy jobs** shows progress.

**Cost trap / teardown:** do not pass `--changeable-for-days` unless you intend a permanent compliance lock (minimum 3 days of grace, then immutable). Teardown: `aws backup delete-backup-vault-lock-configuration` on both vaults, delete recovery points, then vaults and plan.

---

### Milestone 7: Record every access and find stray personal data

**Skills:** 1.3.1, 1.3.4, 1.1.5, and the Macie use case from Task 1.2. **Cost:** CloudTrail data events per 100,000 events, Macie per GB inspected (targeted jobs are not part of the free trial).

#### Why this matters
"Nobody could say who had opened a particular medical report last year" and "staff sometimes export client data to a scratch bucket" are two different detection problems. Data events record who read which object. Macie finds personal data where it should not be. Neither is on by default, and data events are billed per event, so the selector names only this bucket.

#### How it works
```
Data events: CloudTrail advanced event selector  eventCategory=Data, resources.type=AWS::S3::Object, resources.ARN StartsWith arn:aws:s3:::<vault>/
  GetObject by a presigned URL shows the signer role (SaaD1VaultApi). The API's DynamoDB audit item names the real caller.
  Match the request time to the audit item to name the person. Stronger option: sign URLs with credentials from
  sts:AssumeRole(..., SourceIdentity=<caller>) on a signer role (its trust policy must also allow sts:SetSourceIdentity),
  and CloudTrail records the person in sourceIdentity directly.
Macie: one-time classification job over the scratch bucket and the vault's clients/ prefix, managed data identifiers.
  Macie reads SSE-KMS objects only if the key policy lets its service-linked role decrypt.
```
**Interaction with Project 1.** If the Project 1 guardrail SCP is attached at the root, a member account cannot call `cloudtrail:PutEventSelectors` or `cloudtrail:UpdateTrail`, so a new trail in the Dev account cannot receive data-event selectors. The default path is therefore to add the selector to the **organization trail from the management account**, which SCPs do not affect.

#### What changes
| File | What changes |
|---|---|
| `policies/event-selectors.json` | New (workshop section, advanced event selector block) |
| `policies/key-policy-primary.json` | Add the Macie statement, re-applied with `put-key-policy` |
| `scripts/make_scratch_data.py` | New: Faker CSV of synthetic personal data |
| `scripts/query_data_events.py` | New: reads the trail's log files from S3 and filters `GetObject` by object key |

#### Implementation checklist
1. [ ] **Add S3 data events for the vault bucket.** The call **replaces** a trail's selectors, so include its current selectors in the same file (the management-events block below does that).
   - **Console path (default, org trail):** management account, **CloudTrail → Trails → saa-d1-org-trail → Data events → Edit → Add data event type → S3 → Advanced event selectors**, field `resources.ARN` **starts with** `arn:aws:s3:::saa-d1-<yourname>-docvault/`, log **Read** and **Write**, **Save changes**.
   - **CLI path (default, management account profile `saa-d1-mgmt`):**
     ```bash
     cat > policies/event-selectors.json <<EOF
     [{"Name":"Management events","FieldSelectors":[{"Field":"eventCategory","Equals":["Management"]}]},
      {"Name":"Vault object reads and writes","FieldSelectors":[{"Field":"eventCategory","Equals":["Data"]},{"Field":"resources.type","Equals":["AWS::S3::Object"]},{"Field":"resources.ARN","StartsWith":["arn:aws:s3:::$VAULT/"]}]}]
     EOF
     aws cloudtrail put-event-selectors --trail-name saa-d1-org-trail --advanced-event-selectors file://policies/event-selectors.json --profile saa-d1-mgmt
     aws cloudtrail get-event-selectors --trail-name saa-d1-org-trail --profile saa-d1-mgmt
     ```
   - **Alternative (single account, no guardrail): a new trail.** Create a log bucket with the standard CloudTrail bucket policy, then `aws cloudtrail create-trail --name saa-d1-docvault-trail --s3-bucket-name <LOG_BUCKET>`, `aws cloudtrail start-logging --name saa-d1-docvault-trail`, then the same `put-event-selectors`.
2. [ ] **Enable Macie in Sydney and check automated discovery.**
   - **Console path:** **Amazon Macie → Get started → Enable Macie**. **Settings → Automated sensitive data discovery**: turn it **off** if you want to pay only for the one job.
   - **CLI path:**
     ```bash
     aws macie2 enable-macie --region $R1
     aws macie2 get-automated-discovery-configuration --region $R1 --query status
     aws macie2 update-automated-discovery-configuration --status DISABLED --region $R1
     ```
3. [ ] **Add the Macie statement to the key policy and re-apply.** Macie's service-linked role now exists.
   ```bash
   python3 - <<'PY'
   import json, os
   p = json.load(open("policies/key-policy-primary.json"))
   p["Statement"].append({"Sid": "MacieReadsEncryptedObjects", "Effect": "Allow",
     "Principal": {"AWS": f"arn:aws:iam::{os.environ['ACCOUNT_ID']}:role/aws-service-role/macie.amazonaws.com/AWSServiceRoleForAmazonMacie"},
     "Action": "kms:Decrypt", "Resource": "*"})
   json.dump(p, open("policies/key-policy-primary.json", "w"), indent=2)
   PY
   aws kms put-key-policy --key-id $MRK_ID --policy-name default --policy file://policies/key-policy-primary.json --region $R1
   ```
   - **Console path:** key **→ Key policy → Edit**, add the statement, **Save changes**.
4. [ ] **Create the scratch bucket and upload synthetic personal data.**
   - **Console path:** **S3 → Create bucket** `saa-d1-<yourname>-scratch`, Block Public Access on, tag `Project=saa-d1`; **Upload** the CSV.
   - **CLI path:**
     ```bash
     aws s3api create-bucket --bucket $SCRATCH --region $R1 --create-bucket-configuration LocationConstraint=$R1
     aws s3api put-public-access-block --bucket $SCRATCH --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
     uv run python scripts/make_scratch_data.py > /tmp/people.csv     # Faker: names, emails, phones, test card numbers such as 4111 1111 1111 1111
     aws s3 cp /tmp/people.csv s3://$SCRATCH/exports/people.csv
     ```
5. [ ] **Run a one-time Macie job** over the scratch bucket and the vault's `clients/` prefix.
   - **Console path:** **Macie → Jobs → Create job →** select buckets `saa-d1-<yourname>-scratch` and the vault, **Refine the scope → Include → Object key starts with `clients/`** (for the vault), **One-time job**, **Managed data identifiers: Recommended**, name `saa-d1-scan-1`, **Submit**.
   - **CLI path:**
     ```bash
     JOB_ID=$(aws macie2 create-classification-job --region $R1 --job-type ONE_TIME --name saa-d1-scan-$(date +%s) --s3-job-definition "{\"bucketDefinitions\":[{\"accountId\":\"$ACCOUNT_ID\",\"buckets\":[\"$SCRATCH\",\"$VAULT\"]}],\"scoping\":{\"includes\":{\"and\":[{\"simpleScopeTerm\":{\"comparator\":\"STARTS_WITH\",\"key\":\"OBJECT_KEY\",\"values\":[\"clients/\",\"exports/\"]}}]}}}" --query jobId --output text)
     aws macie2 describe-classification-job --job-id $JOB_ID --region $R1 --query '[jobStatus,statistics]'
     aws macie2 list-findings --region $R1 --query 'findingIds'
     ```
   Expected: `jobStatus` becomes `COMPLETE`, and at least one finding names the scratch bucket. Fetch details with `aws macie2 get-findings --finding-ids <ID> --region $R1`.
6. [ ] **Answer "who opened this report".** After a download through the API, wait about 15 minutes, then read the trail's log files (CloudTrail `lookup-events` does not return data events, and CloudTrail Lake is closed to new customers):
   ```bash
   uv run python scripts/query_data_events.py --bucket <LOG_BUCKET> --org-id $ORG_ID --account-id $ACCOUNT_ID --key "clients/acme-pty/<DOC_ID>/test.pdf"
   uv run python scripts/client.py audit --client acme-pty      # prints the DynamoDB audit items
   ```
   Match the `GetObject` event time to the audit item to name the person.
7. [ ] **(Optional) the stronger option** with `SourceIdentity`: create a signer role `SaaD1VaultSigner` (trust `SaaD1VaultApi`, with `sts:AssumeRole` and `sts:SetSourceIdentity`), have the API call `sts.assume_role(RoleArn=..., RoleSessionName=..., SourceIdentity=<caller name>)`, sign URLs with those credentials, and confirm CloudTrail shows `sourceIdentity`. The signer role needs the same S3 permissions and the key policy must allow it.

**Cost trap / teardown:** keep the scratch bucket to a few MB and scope jobs to named buckets and prefixes. After the free trial, Macie also bills per bucket for inventory. At teardown: `aws macie2 disable-macie --region $R1`, remove the data-event selector (restore the original selectors on the org trail).

---

### Milestone 8: Collect compliance evidence, rotate the key, and add a certificate

**Skills:** 1.3.1, 1.3.3, 1.3.7. **Cost:** AWS Config per configuration item and rule evaluation.

#### Why this matters
The compliance adviser asks "show me" for each control. Artifact supplies AWS's own audit reports, Config records whether your resources stay compliant over time, and the controls Config does not cover (Object Lock default retention, Vault Lock state, last rotation date) need a script. AWS Audit Manager would automate this but is closed to new customers, so a new account writes the script. Key rotation must be demonstrably safe: old data must still decrypt after it.

#### How it works
```
Artifact:  reports (SOC 2, IRAP for Australian government health work) and agreements (HIPAA BAA)  -> shared responsibility split
Config:    recorder limited to AWS::S3::Bucket, AWS::KMS::Key, AWS::DynamoDB::Table, managed rules:
           s3-bucket-ssl-requests-only, s3-default-encryption-kms, s3-bucket-versioning-enabled,
           s3-bucket-replication-enabled, dynamodb-pitr-enabled, cmk-backing-key-rotation-enabled
Evidence:  scripts/evidence.py -> dated JSON: Config compliance + Object Lock mode/days + Vault Lock state + list_key_rotations
Rotation:  rotate-key-on-demand on the PRIMARY (key ID or ARN, not the alias): KMS keeps every earlier key material version,
           so objects and note ciphertexts written before still decrypt. Each of the first two rotations adds a monthly fee.
ACM:       DNS-validated public certificate renews automatically while in use; an EventBridge rule can alert on approaching expiration
```

#### What changes
| File | What changes |
|---|---|
| `scripts/evidence.py` | New: reads `configservice describe-compliance-by-config-rule`, `s3api get-object-lock-configuration`, `backup describe-backup-vault`, `kms list-key-rotations` and writes `evidence/<date>.json` |
| `README.md` | Which controls are AWS's and which are yours (shared responsibility), from the Artifact report |

#### Implementation checklist
1. [ ] **Read Artifact.**
   - **Console path (no CLI path is used here):** **AWS Artifact → Reports →** search `SOC 2` (or `IRAP`), **Download report** (accept the terms). **Agreements →** read what a HIPAA Business Associate Addendum covers. Record which controls are AWS's and which are yours.
2. [ ] **Turn on AWS Config for only the resource types this project uses, and add the rules.**
   - **Console path:** **AWS Config → Settings → Edit → Recording strategy: Specific resource types** (S3 bucket, KMS key, DynamoDB table), **IAM role: Use service-linked role**, **Delivery: Create a bucket**. **Rules → Add rule → AWS managed rule →** search and add each of the six rule names above.
   - **CLI path:**
     ```bash
     aws iam create-service-linked-role --aws-service-name config.amazonaws.com 2>/dev/null || true
     export CONFIG_BUCKET=saa-d1-$ME-config
     aws s3api create-bucket --bucket $CONFIG_BUCKET --create-bucket-configuration LocationConstraint=$R1
     aws s3api put-bucket-policy --bucket $CONFIG_BUCKET --policy "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Sid\":\"ConfigAclCheck\",\"Effect\":\"Allow\",\"Principal\":{\"Service\":\"config.amazonaws.com\"},\"Action\":\"s3:GetBucketAcl\",\"Resource\":\"arn:aws:s3:::$CONFIG_BUCKET\"},{\"Sid\":\"ConfigWrite\",\"Effect\":\"Allow\",\"Principal\":{\"Service\":\"config.amazonaws.com\"},\"Action\":\"s3:PutObject\",\"Resource\":\"arn:aws:s3:::$CONFIG_BUCKET/AWSLogs/$ACCOUNT_ID/Config/*\",\"Condition\":{\"StringEquals\":{\"s3:x-amz-acl\":\"bucket-owner-full-control\"}}}]}"
     aws configservice put-configuration-recorder --configuration-recorder name=default,roleARN=arn:aws:iam::$ACCOUNT_ID:role/aws-service-role/config.amazonaws.com/AWSServiceRoleForConfig --recording-group '{"allSupported":false,"includeGlobalResourceTypes":false,"resourceTypes":["AWS::S3::Bucket","AWS::KMS::Key","AWS::DynamoDB::Table"]}'
     aws configservice put-delivery-channel --delivery-channel name=default,s3BucketName=$CONFIG_BUCKET
     aws configservice start-configuration-recorder --configuration-recorder-name default
     for R in "s3-bucket-ssl-requests-only S3_BUCKET_SSL_REQUESTS_ONLY" "s3-default-encryption-kms S3_DEFAULT_ENCRYPTION_KMS" "s3-bucket-versioning-enabled S3_BUCKET_VERSIONING_ENABLED" "s3-bucket-replication-enabled S3_BUCKET_REPLICATION_ENABLED" "dynamodb-pitr-enabled DYNAMODB_PITR_ENABLED" "cmk-backing-key-rotation-enabled CMK_BACKING_KEY_ROTATION_ENABLED"; do set -- $R
       aws configservice put-config-rule --config-rule "{\"ConfigRuleName\":\"$1\",\"Source\":{\"Owner\":\"AWS\",\"SourceIdentifier\":\"$2\"}}"; done
     ```
     Verify each rule name and identifier against the AWS Config managed rules list before you run it (the guide asks for this). Config also evaluates the buckets of Project 1 if they live in the same account, which is expected.
3. [ ] **Write `scripts/evidence.py`** per the table above and run it: `uv run python scripts/evidence.py`.
4. [ ] **Rotate the key on demand and prove old data still decrypts.**
   - **Console path:** key **→ Key rotation → Rotate now** (shows the remaining on-demand rotations).
   - **CLI path:**
     ```bash
     aws kms rotate-key-on-demand --key-id $MRK_ID
     aws kms get-key-rotation-status --key-id $MRK_ID        # OnDemandRotationStartDate disappears when done
     aws kms list-key-rotations --key-id $MRK_ID
     uv run python scripts/client.py download <OLD_DOC_ID> --client acme-pty      # object and note written before the rotation
     ```
     Expected: `list-key-rotations` lists the on-demand rotation, and the old document and its note still decrypt.
5. [ ] **(Optional, only if you own a domain) request an ACM certificate and a custom domain, and alert on expiry.** Regional API Gateway endpoints use a certificate from the same Region (`ap-southeast-2`). Only CloudFront and edge-optimized endpoints need `us-east-1`, flag it if you take that path.
   - **Console path:** **Certificate Manager → Request → Request a public certificate** `vault.<yourdomain>`, **DNS validation**, create the CNAME at your DNS host, wait for **Issued**. **API Gateway → Custom domain names → Create → Regional**, choose the certificate, then **API mappings**. **EventBridge → Rules → Create rule** with event pattern source `aws.acm`, detail-type `ACM Certificate Approaching Expiration`, target an SNS topic.
   - **CLI path:**
     ```bash
     CERT_ARN=$(aws acm request-certificate --domain-name vault.<yourdomain> --validation-method DNS --query CertificateArn --output text)
     aws acm describe-certificate --certificate-arn $CERT_ARN --query 'Certificate.DomainValidationOptions[0].ResourceRecord'
     aws apigatewayv2 create-domain-name --domain-name vault.<yourdomain> --domain-name-configurations CertificateArn=$CERT_ARN,EndpointType=REGIONAL
     aws events put-rule --name saa-d1-acm-expiry --event-pattern '{"source":["aws.acm"],"detail-type":["ACM Certificate Approaching Expiration"]}'
     ```

**Cost trap / teardown:** a Route 53 hosted zone and a domain registration cost money, the ACM certificate does not. Stop Config at teardown (section 7). The first two rotations each add another monthly key fee (capped after the second).

---

### Milestone 9: Measure KMS cost with and without Bucket Keys, and replication lag

**Skills:** 1.3.2, 1.3.5. **Cost:** KMS requests (free tier of 20,000 per month across Regions), a few cents.

#### Why this matters
At 200 documents a month nobody notices KMS request charges. At a million documents a month, SSE-KMS without Bucket Keys makes one `GenerateDataKey` per write and one `Decrypt` per read, and the KMS line can exceed the S3 line. Bucket Keys cut KMS request volume by up to 99 percent (AWS's figure), and you should see it in your own CloudTrail, not take it on trust. Replication lag is the other number the practice needs: it decides whether RTC's 15-minute guarantee is worth its per-GB charge.

#### How it works
```
scripts/measure_kms.py (workshop script, verbatim): per-request BucketKeyEnabled False then True, 200 objects of 200 KB each,
  under lab/no-bucket-key/ and lab/bucket-key/  (lab/ is outside the replication filter, so replication's KMS calls do not pollute the count)
  waits 15 minutes for CloudTrail, counts GenerateDataKey and Decrypt by encryption context:
    object ARN  -> Bucket Key OFF (about 200 + 200 events)
    bucket ARN  -> Bucket Key ON  (a small handful)
Replication lag: upload 20 files under clients/lagtest/, poll head_object on the Melbourne bucket once per second, record median and worst case.
```
Run it when the bucket is otherwise quiet: the bucket-ARN count also includes Macie reads and your own uploads.

#### What changes
| File | What changes |
|---|---|
| `scripts/measure_kms.py` | Copy the workshop "Bucket Key measurement" script verbatim |
| `scripts/measure_lag.py` | New: uploads `clients/lagtest/<n>/lag-<n>.bin`, polls Melbourne `head_object` every second, prints median and worst case |
| `README.md` | Four numbers: KMS request counts with and without Bucket Keys, monthly estimate at the practice's volume, median and worst replication lag |

#### Implementation checklist
1. [ ] **Run the KMS measurement.**
   ```bash
   export VAULT_BUCKET=$VAULT VAULT_KEY_ARN=$MRK_ARN
   uv run python scripts/measure_kms.py        # prints counts after a 15 minute wait
   ```
   Expected: about 200 `GenerateDataKey` and 200 `Decrypt` with `no-bucket-key`, a few with `bucket-key`. CloudTrail `lookup_events` allows only a couple of requests per second, so the script uses the standard retry mode.
2. [ ] **Turn the counts into a monthly estimate** at the practice's real volume, using the current KMS request price for ap-southeast-2 (read it on the KMS pricing page that day), after the free tier of 20,000 requests per month.
3. [ ] **Measure replication lag.** Note that uploads under `clients/` invoke the recorder, which now ignores objects with no matching DynamoDB item (the milestone 3 addition).
   ```bash
   uv run python scripts/measure_lag.py --count 20
   ```
4. [ ] **Decide on RTC** and write the four numbers in the README.
   - **Console path (to see RTC):** the replication rule **→ Edit → Replication Time Control (RTC) → Enable**, then read the price on the S3 pricing page.

**Cost trap / teardown:** the 400 `lab/` objects are locked for one day (governance). Teardown deletes them with `--bypass-governance-retention` as `SaaD1VaultAdmin`. Do not leave RTC enabled by accident (it adds a per-GB fee).

---

### Milestone 10: Break every control, then restore and measure RPO and RTO

**Skills:** 1.3.2, 1.3.3, 1.3.4, 1.3.5, 1.3.6. **Cost:** cents.

#### Why this matters
A control you have never seen fail is a hope. The practice's compliance adviser wants five proofs: the key policy actually blocks a reader without KMS permission, locked versions survive an admin, weak uploads are refused, disabling the key stops reads everywhere, and a restore finishes inside the stated RPO and RTO. A restored table does not inherit PITR, tags, alarms, or IAM policies, which is exactly what a first-time restore forgets.

#### How it works
```
(1) SaaD1VaultReader (s3:GetObject only) reads a document        -> AccessDenied naming kms:Decrypt
(2) delete a locked version by VersionId                          -> AccessDenied
    delete without a VersionId                                    -> succeeds: only adds a delete marker, locked version survives
    as SaaD1VaultAdmin with --bypass-governance-retention         -> succeeds (governance yields to a permitted user, hence compliance mode in production)
(3) upload over http:// ; upload with SSEKMSKeyId=alias/aws/s3    -> both denied
(4) aws kms disable-key                                           -> download, note decrypt, DynamoDB read all fail; re-enable within minutes
    (S3 may use a cached bucket-level key for a short time: retry for a few minutes. Never leave it disabled:
     DynamoDB archives a table whose key stays inaccessible for more than seven days)
(5) heartbeat item every 10 s -> on-demand backup -> 10 more minutes -> delete 50 items
    restore A: restore-table-to-point-in-time to the second before deletion
    restore B: AWS Backup recovery point -> new table
    RPO = time between newest heartbeat in the restored table and the deletion
    RTO = restore start to ACTIVE, plus re-enabling PITR and pointing the API at the new table
```

#### What changes
| File | What changes |
|---|---|
| `scripts/failure_tests.py` | New: the five cases with the exact error each returns, and a final check that the key is enabled again |
| `scripts/heartbeat.py` | New: writes `pk=HEARTBEAT, sk=<ISO time>` every 10 seconds |
| `scripts/restore_timing.py` | New: computes RPO and RTO for each restore |
| `README.md` | Measured RPO and RTO next to the targets (5 minutes and 24 hours RPO, 1 hour RTO) |

#### Implementation checklist
1. [ ] **Case 1: reader without key permission.**
   - **Console path:** **IAM → Roles → Create role** `SaaD1VaultReader` (trust your account), inline policy `s3:GetObject` on `arn:aws:s3:::saa-d1-<yourname>-docvault/*` only. **Switch role** and try to open a document in the S3 console.
   - **CLI path:**
     ```bash
     aws iam create-role --role-name SaaD1VaultReader --tags Key=Project,Value=saa-d1 --assume-role-policy-document file://policies/role-trust-admin.json
     aws iam put-role-policy --role-name SaaD1VaultReader --policy-name read --policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":\"s3:GetObject\",\"Resource\":\"arn:aws:s3:::$VAULT/*\"}]}"
     CREDS=$(aws sts assume-role --role-arn arn:aws:iam::$ACCOUNT_ID:role/SaaD1VaultReader --role-session-name t --query Credentials --output json)
     env -u AWS_PROFILE AWS_ACCESS_KEY_ID=$(echo $CREDS | jq -r .AccessKeyId) AWS_SECRET_ACCESS_KEY=$(echo $CREDS | jq -r .SecretAccessKey) AWS_SESSION_TOKEN=$(echo $CREDS | jq -r .SessionToken) \
       aws s3api get-object --bucket $VAULT --key <OBJECT_KEY> /tmp/out
     ```
     Expected: `AccessDenied` mentioning `kms:Decrypt`.
2. [ ] **Case 2: locked version.**
   ```bash
   aws s3api delete-object --bucket $VAULT --key lab/smoke.txt --version-id <VERSION_ID>      # AccessDenied
   aws s3api delete-object --bucket $VAULT --key lab/smoke.txt                                # succeeds, adds a delete marker
   aws s3api delete-object --bucket $VAULT --key lab/smoke.txt --version-id <VERSION_ID> --bypass-governance-retention --profile saa-d1-vaultadmin   # succeeds
   ```
   Run the bypass only on a test object. Any other principal sending `--bypass-governance-retention` is denied by the bucket policy.
3. [ ] **Case 3: weak uploads.**
   ```bash
   aws s3api head-object --bucket $VAULT --key lab/big.bin --endpoint-url http://s3.ap-southeast-2.amazonaws.com
   aws s3api put-object --bucket $VAULT --key lab/weak.txt --body /tmp/smoke.txt --server-side-encryption aws:kms --ssekms-key-id alias/aws/s3
   ```
   Expected: both `AccessDenied` (the first may instead return an error saying HTTPS is required).
4. [ ] **Case 4: disable the key.**
   - **Console path:** **KMS → Customer managed keys → saa-d1-vault → Key actions → Disable**, later **Enable**.
   - **CLI path:**
     ```bash
     aws kms disable-key --key-id $MRK_ID
     uv run python scripts/client.py download <DOC_ID> --client acme-pty      # expect KMS disabled-key errors (retry for a few minutes for S3)
     aws dynamodb get-item --table-name $TABLE --key '{"pk":{"S":"CLIENT#acme-pty"},"sk":{"S":"DOC#<DOC_ID>"}}'
     aws kms enable-key --key-id $MRK_ID
     aws kms describe-key --key-id $MRK_ID --query KeyMetadata.KeyState      # Enabled
     ```
5. [ ] **Case 5: heartbeat, backup, accidental deletion, two restores.**
   ```bash
   uv run python scripts/heartbeat.py &  HB=$!
   aws backup start-backup-job --backup-vault-name saa-d1-docvault --resource-arn $TABLE_ARN --iam-role-arn $BACKUP_ROLE --lifecycle DeleteAfterDays=7 --region $R1
   sleep 600
   date -u +%FT%TZ > /tmp/delete_time.txt
   # delete 50 heartbeat items (scripts/failure_tests.py does this with batch_write_item)
   kill $HB
   # Restore A: PITR to the second before the deletion
   T0=$(date -u +%s)
   aws dynamodb restore-table-to-point-in-time --source-table-name $TABLE --target-table-name $TABLE-pitr --restore-date-time <ISO_TIME_BEFORE_DELETION>
   aws dynamodb wait table-exists --table-name $TABLE-pitr
   aws dynamodb update-continuous-backups --table-name $TABLE-pitr --point-in-time-recovery-specification PointInTimeRecoveryEnabled=true,RecoveryPeriodInDays=35
   # Restore B: AWS Backup recovery point into a new table
   aws backup get-recovery-point-restore-metadata --backup-vault-name saa-d1-docvault --recovery-point-arn <RP_ARN> --region $R1
   aws backup start-restore-job --recovery-point-arn <RP_ARN> --iam-role-arn $BACKUP_ROLE --resource-type DynamoDB \
     --metadata '{"targetTableName":"saa-d1-docvault-meta-bk","encryptionType":"KMS","kmsMasterKeyId":"<MRK_ARN>"}' --region $R1
   aws backup describe-restore-job --restore-job-id <JOB_ID> --region $R1 --query '[Status,CreatedResourceArn]'
   ```
   Build the `--metadata` JSON from the output of `get-recovery-point-restore-metadata` and change only `targetTableName`. Then for each restored table: query for a heartbeat item, compute **RPO** (newest heartbeat in the restored table to the deletion time) and **RTO** (restore start to `ACTIVE`, plus re-enabling PITR and repointing `VAULT_TABLE` on the API, because a restored table does not inherit PITR, tags, alarms, or IAM policies).
   - **Console path:** **DynamoDB → Tables → saa-d1-docvault-meta → Backups → Restore to point in time**; **AWS Backup → Backup vaults → saa-d1-docvault → recovery point → Restore**, set the new table name and encryption key.
6. [ ] **(Optional) restore the Melbourne copy and decrypt a note there.** **REGION: ap-southeast-4.** `aws backup start-restore-job --region $R2 ...` from the copied recovery point (encryption key = the replica key), then decrypt a note ciphertext with `kms.decrypt(..., EncryptionContext={purpose, client_id, doc_id})` against the replica key. This proves the multi-Region key decision.
7. [ ] **Confirm the key is enabled and record the exact error text of each case** in the README.

**Cost trap / teardown:** the restored tables bill (on-demand, tiny). Delete them. Never leave the key disabled.

---

## 6. Definition of done (from the workshop, each checkable)

- [ ] `aws kms describe-key --key-id alias/saa-d1-vault` shows `"KeyManager": "CUSTOMER"`, `"MultiRegion": true`, primary in `ap-southeast-2`. The same call with `--region ap-southeast-4` shows `"MultiRegionKeyType": "REPLICA"`. `aws kms get-key-rotation-status --key-id $MRK_ID` shows `"KeyRotationEnabled": true`, `"RotationPeriodInDays": 365`, and `aws kms list-key-rotations --key-id $MRK_ID` lists your on-demand rotation.
- [ ] `aws s3api get-bucket-encryption --bucket $VAULT` shows `aws:kms` with the key ARN and `"BucketKeyEnabled": true`, and `aws s3api get-object-lock-configuration --bucket $VAULT` shows `GOVERNANCE` with `"Days": 1`.
- [ ] A file uploaded through the API has a DynamoDB item with `status` `UPLOADED` and a `version_id`. `aws dynamodb describe-table --table-name $TABLE` shows `"SSEType": "KMS"` with the vault key. `aws dynamodb describe-continuous-backups --table-name $TABLE` shows `"PointInTimeRecoveryStatus": "ENABLED"`.
- [ ] `aws s3api head-object` on a new document returns `"ReplicationStatus": "COMPLETED"` in Sydney. The same key in `$VAULT_MEL` returns `"REPLICA"`, the replica key ARN in `SSEKMSKeyId`, and the same `ObjectLockRetainUntilDate`.
- [ ] `aws backup describe-backup-vault --backup-vault-name saa-d1-docvault` shows `"Locked": true`, `MinRetentionDays` 1, and no `LockDate`. `aws backup list-recovery-points-by-backup-vault --backup-vault-name saa-d1-docvault-mel --region ap-southeast-4` lists a copied recovery point.
- [ ] `uv run python scripts/failure_tests.py` prints the expected denial for each case (reader `AccessDenied` naming `kms:Decrypt`, locked-version delete `AccessDenied`, plain HTTP upload `AccessDenied` or the HTTPS-required error, `alias/aws/s3` upload `AccessDenied`, a KMS disabled-key error while disabled) and then confirms the key is enabled again.
- [ ] Decrypting a note with a different `doc_id` in the encryption context raises `InvalidCiphertextException`.
- [ ] The README records, for both the PITR restore and the AWS Backup restore, the measured RPO and RTO next to the targets (5 minutes and 24 hours for RPO, 1 hour for RTO), and both restored tables answer a query for a heartbeat item.
- [ ] `aws macie2 list-findings --region ap-southeast-2` returns at least one finding for the scratch bucket, and `aws macie2 describe-classification-job --job-id $JOB_ID` shows `"jobStatus": "COMPLETE"` with no errors about KMS access for the vault objects.
- [ ] A `GetObject` data event for a known document key appears in the trail's log files within about 15 minutes, and its time matches an audit item returned by `list_audit`.
- [ ] `aws configservice describe-compliance-by-config-rule` shows every project rule `COMPLIANT`, and `uv run python scripts/evidence.py` writes a dated evidence file with the Object Lock mode, the Vault Lock state, and the last rotation date.
- [ ] The README records the KMS request counts with and without Bucket Keys, the monthly estimate at the practice's volume, and the median and worst replication lag.
- [ ] `uv run pytest` passes (if D7 is yes), with tests for input validation, the encryption context, and the recorder's key parsing.

---

## 7. Cost and teardown

### Expected spend
With small test files and a few days running, a few US dollars, mostly the two KMS keys and their rotation charges for the days they exist, plus Config evaluations and the Macie job. S3, DynamoDB, Lambda, API Gateway, and CloudTrail data events for a few hundred objects are cents. Check the AWS Budget after milestone 9.

### Cost traps
| Trap | Detail |
|---|---|
| Irreversible locks | Object Lock compliance mode cannot be shortened or removed by anyone, including root, and you cannot delete the bucket. Vault Lock compliance mode (any lock created with `--changeable-for-days`, minimum 3) becomes permanent after the grace time. This plan uses governance only. Object Lock, once enabled, can never be turned off, and versioning cannot be suspended |
| Keys | Each customer managed key and each multi-Region replica is a monthly fee prorated hourly. The first two rotations each add the same fee, capped after the second. Deletion needs a 7 to 30 day wait, and the multi-Region primary cannot start it until its replicas are deleted |
| Macie | Targeted discovery jobs bill per GB inspected, not covered by the free trial. After the trial, per bucket and automated discovery billing. Keep the scratch bucket tiny, disable Macie at teardown |
| CloudTrail data events | Per 100,000 events delivered. The selector names only the vault bucket |
| Replication | Inter-Region transfer per GB, requests, RTC per-GB fee if enabled |
| Backup | Storage by size, cross-Region copy transfer, PITR by table size |
| Glacier classes | 90-day (Instant Retrieval) and 180-day (Deep Archive) minimum duration charges |
| Config | Per configuration item recorded and per rule evaluation |
| Disabled key | DynamoDB archives a table whose key is inaccessible for more than seven days |
| Route 53 and domain | Only if you take the optional ACM custom domain |

### Teardown order (protections resist deletion, so the order matters)
1. **Remove the replication rule and the event notification.** Console **S3 → bucket → Management → Replication rules → Delete**, **Properties → Event notifications → Delete**. CLI `aws s3api delete-bucket-replication --bucket $VAULT`; `aws s3api put-bucket-notification-configuration --bucket $VAULT --notification-configuration '{}'`.
2. **Empty both buckets** after the 1-day retention has passed, or as `SaaD1VaultAdmin` delete every version and delete marker with `--bypass-governance-retention` (release legal holds first). Script it: list `list-object-versions`, then `delete-objects`-style deletes per `VersionId` with the bypass flag. Do this for `$VAULT`, `$VAULT_MEL` (**REGION: ap-southeast-4**), and `$SCRATCH` (plain empty), then `aws s3api delete-bucket` for each.
3. **Backup.** `aws backup delete-backup-vault-lock-configuration` on both vaults, delete the recovery points (`aws backup delete-recovery-point`), then `aws backup delete-backup-selection`, `delete-backup-plan`, `delete-backup-vault` in both Regions.
4. **Tables.** `aws dynamodb delete-table` for `saa-d1-docvault-meta`, `-pitr`, and `-bk`.
5. **Remove the data event selector** (restore the org trail's original selectors).
6. **Config.** `aws configservice stop-configuration-recorder --configuration-recorder-name default`, delete the six rules (`delete-config-rule`), `delete-delivery-channel`, `delete-configuration-recorder`, empty and delete the Config bucket.
7. **Macie.** `aws macie2 disable-macie --region ap-southeast-2`.
8. **API and Lambda.** `aws apigatewayv2 delete-api`, `aws lambda delete-function` x2 (or `npx cdk destroy` for the stacks).
9. **ACM** (if created): delete the certificate, custom domain, EventBridge rule.
10. **IAM roles** `SaaD1VaultApi`, `SaaD1VaultRecorder`, `SaaD1VaultAdmin`, `SaaD1VaultReplication`, `SaaD1VaultReader`, `AWSBackupDefaultServiceRole` if you created it (detach and delete inline policies first).
11. **Keys, last.** Schedule deletion of the **replica first**, then the primary: `aws kms schedule-key-deletion --key-id $MRK_ID --pending-window-in-days 7 --region $R2`, then the same with `--region $R1`. Delete the aliases first (`aws kms delete-alias --alias-name alias/saa-d1-vault`). You can cancel within the window with `aws kms cancel-key-deletion`.
12. **Verify in both Regions.** `aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=saa-d1 --region ap-southeast-2` and `--region ap-southeast-4`.

### After every session
- [ ] The key is **Enabled** (`aws kms describe-key --key-id $MRK_ID --query KeyMetadata.KeyState`).
- [ ] No test script is still running (`pgrep -f heartbeat.py`).
- [ ] No restored tables or extra recovery points left.
- [ ] RTC is off unless you decided to keep it.
- [ ] Macie job complete and scratch data removed.
- [ ] Nothing was staged or committed. Review `git status` yourself.

---

## 8. Exam tie-in

### When to choose X over its nearest alternative

| Service | Choose it over | When |
|---|---|---|
| SSE-KMS with a customer managed key | SSE-S3, AWS managed `aws/s3` key | You must control the key policy, audit key use, disable or rotate on your terms, or share across accounts. SSE-S3 when nothing needs those |
| SSE-KMS | DSSE-KMS, SSE-C, client-side encryption | DSSE-KMS for rules that demand two layers (no Bucket Keys). SSE-C only when you must hold the key yourself. Client-side when AWS must never see plaintext |
| S3 Bucket Keys | Per-object KMS calls | High request volume on SSE-KMS buckets, to cut KMS cost |
| Multi-Region KMS key | Separate key per Region | Ciphertext created in one Region must decrypt in another without re-encryption (field-encrypted data, DynamoDB global tables, cross-Region restore). Single-Region keys otherwise |
| Key policy | IAM policy alone | KMS keys need a key policy to allow anything. Use the root statement to delegate to IAM |
| S3 Object Lock compliance | Object Lock governance, versioning alone | Compliance: nobody, including root, can delete before the date (SEC 17a-4 style). Governance: protect from accidents but let permitted admins bypass |
| Object Lock | Backup Vault Lock | Object Lock protects S3 object versions, Vault Lock protects AWS Backup recovery points |
| Legal hold | Retention period | Hold has no end date (litigation). Retention has a date |
| S3 CRR | SRR, AWS Backup cross-Region copy | CRR for S3 objects to another Region (DR, latency, compliance). SRR same-Region (log aggregation). Backup copy for policy-driven scheduled copies of many resource types |
| DynamoDB PITR | On-demand backup, AWS Backup | PITR for any second in the last 35 days (RPO about 5 minutes). Backups for long retention, cross-Region and cross-account copy, and immutability with Vault Lock |
| AWS Backup | Per-service scripts | One policy-driven service for schedules, retention, copies, and immutability across services |
| Glacier Instant Retrieval | Flexible Retrieval, Deep Archive | Rarely accessed but needed in milliseconds. Deep Archive for cheapest, hours to retrieve |
| CloudTrail data events | Management events, S3 server access logs | Per-object API activity with caller identity. Management events do not include `GetObject`. Server access logs are best-effort and not tamper-evident |
| Amazon Macie | GuardDuty, Inspector | Find sensitive data (PII) in S3. GuardDuty is threats, Inspector is software vulnerabilities |
| AWS Artifact | AWS Config, AWS Audit Manager | Artifact: AWS's own compliance reports and agreements. Config: your resources' compliance over time. Audit Manager (closed to new customers) automated evidence |
| S3 presigned URL | CloudFront signed URL, bucket made public | Temporary direct access to one object without making the bucket public. CloudFront signed URLs when serving through a CDN |
| ACM public certificate | Imported certificate | ACM renews DNS-validated certificates in use automatically. Imported certificates are never renewed by ACM |
| API Gateway HTTP API | REST API | Cheaper and simpler. REST for resource policies, private APIs, usage plans, direct WAF |

### Exam-style scenarios this project makes concrete
1. "Objects must not be deleted or overwritten for seven years, even by the root user." Answer: S3 Object Lock in compliance mode. Milestones 2, 4, 10 show governance versus compliance behaviour.
2. "The company must control the encryption keys and audit their use." Answer: SSE-KMS with a customer managed key, CloudTrail. Milestones 1, 2, 7.
3. "Retain backups in another Region with the least operational overhead." Answer: AWS Backup with a cross-Region copy rule (plus Vault Lock if immutable). Milestone 6.
4. "A security team must discover PII stored in S3." Answer: Amazon Macie. Milestone 7.
5. "Data must be encrypted in transit and at rest, and uploads with weaker encryption must be refused." Answer: bucket policy denying `aws:SecureTransport` false and non-KMS or wrong-key uploads, default SSE-KMS. Milestones 2 and 10.

---

## 9. Risks and unverified items

| Item | Note |
|---|---|
| Melbourne service availability | The guide says S3 replication, KMS multi-Region keys, DynamoDB, ACM, AWS Backup cross-Region copy, and Backup Vault Lock were checked available in `ap-southeast-4` in Nov 2026, and Macie is not listed there (irrelevant, Macie scans Sydney only). Not re-verified here. Confirm in the Regional services list before building |
| Opt-in Region | `ap-southeast-4` must be enabled in the account, and the Project 1 Region deny SCP must allow it |
| **Guide gap: recorder crash on lag test files** | The workshop recorder does `_, client_id, doc_id, _ = object_key.split("/", 3)` and `update_item` without a condition. Milestone 9 uploads `clients/lagtest/<file>` (three segments), which would raise `ValueError`, and any four-segment key would create a ghost item. This plan hardens the recorder (condition expression and tolerant parsing), so it is a deliberate deviation from the workshop code |
| **Guide gap: on-demand backup and the copy rule** | The workshop says to start an on-demand backup and "watch the copy job appear in Melbourne". An on-demand job does not run the plan's copy rule, so this plan also starts a copy job. AWS documents on-demand copies in the Backup user guide. Confirm behaviour when you run it |
| **Guide gap: guardrail SCP versus data events** | Project 1's guardrail denies `cloudtrail:PutEventSelectors` and `UpdateTrail` in member accounts, so a new trail in the Dev account cannot get data-event selectors. Default path here: edit the organization trail from the management account |
| Batch Replication CLI | `aws s3control create-job` for Batch Replication was not verified. The console wizard and "upload a new version" are the paths given |
| AWS Backup service role KMS permissions | The inline KMS policy on `AWSBackupDefaultServiceRole` is this plan's precaution. Remove it if the managed policies already suffice |
| Backup restore metadata keys | `targetTableName`, `encryptionType`, `kmsMasterKeyId` are expected. Derive them from `get-recovery-point-restore-metadata` rather than typing them |
| Replication role permissions for retention | The workshop lists `GetObjectRetention` and `GetObjectLegalHold` on the source. If replication of retention settings fails, consult the S3 replication and Object Lock documentation for additional destination permissions |
| `UseSourceMultiRegionKey` | Announced Nov 2026. Not used here. The replica key is named explicitly |
| Config rule identifiers | The six managed rule names come from the guide. `cmk-backing-key-rotation-enabled` (`CMK_BACKING_KEY_ROTATION_ENABLED`) was confirmed in the Config documentation. The other identifiers follow the same upper-case pattern and must be verified against the managed rules list |
| `aws artifact` CLI | Not used. Artifact is read in the console |
| On-demand key rotation on a multi-Region key | The KMS API reference says to invoke it on the primary key. Imported key material is not used here |
| Presigned URL lifetime | URLs signed by a role stop working when that role session expires, whatever `ExpiresIn` says |
| SSE-C block default | AWS announced a default block for new buckets from April 2026. The plan sets it explicitly in the encryption configuration |
| Console wording | Written from documentation and memory, not clicked through. Match by intent |
