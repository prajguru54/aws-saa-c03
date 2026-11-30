window.QB = window.QB || [];
window.QB.push(
  /* ── Task 1.1 continued ─────────────────────────────────────── */
  {
    id: "d1-1.1-06", domain: 1, task: "1.1", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A solutions architect creates an IAM role for developers that allows ec2:* on all resources. The company policy requires that developers cannot exceed their own permissions even when creating new roles. What should the architect add to enforce this?",
    choices: [
      { id: "A", text: "Attach an SCP to the developer OU that denies iam:PassRole." },
      { id: "B", text: "Attach a permissions boundary to every IAM role that developers create, limiting it to the same set of permissions the developers themselves hold." },
      { id: "C", text: "Enable MFA for all developer accounts." },
      { id: "D", text: "Use service control policies that deny all IAM actions." }
    ],
    answer: ["B"],
    explanation: "A permissions boundary sets the maximum permissions for a role or user. If developers attach a boundary equal to their own permissions when they create new roles, those roles cannot escalate beyond the developers' own privilege.",
    whyWrong: {
      A: "Denying iam:PassRole prevents passing any role to a service, which is too broad.",
      C: "MFA authenticates; it does not prevent privilege escalation.",
      D: "Denying all IAM actions would prevent legitimate tasks."
    },
    services: ["AWS IAM"], tags: ["permissions-boundary", "privilege-escalation"]
  },
  {
    id: "d1-1.1-07", domain: 1, task: "1.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A Lambda function in account A must write to an S3 bucket in account B. The function's execution role in account A has s3:PutObject on the bucket ARN. What else must be configured for the cross-account write to succeed?",
    choices: [
      { id: "A", text: "Nothing; the execution role policy is sufficient." },
      { id: "B", text: "The S3 bucket policy in account B must also explicitly allow s3:PutObject from the execution role ARN." },
      { id: "C", text: "The function must assume a role in account B using STS." },
      { id: "D", text: "Account B must add the execution role to the administrators IAM group." }
    ],
    answer: ["B"],
    explanation: "For cross-account access to an S3 bucket, both the identity-based policy (account A) AND the resource-based policy (bucket policy in account B) must allow the action. Neither alone is sufficient.",
    whyWrong: {
      A: "Same-account access only needs the identity policy; cross-account requires both.",
      C: "Role assumption is an alternative pattern but not the only way; a bucket policy is simpler.",
      D: "IAM groups are per-account and do not span accounts."
    },
    services: ["AWS IAM", "Amazon S3", "AWS Lambda"], tags: ["cross-account", "policy-evaluation"]
  },
  {
    id: "d1-1.1-08", domain: 1, task: "1.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "An application uses sts:AssumeRole to access a third-party AWS account to deliver reports. The third party is concerned about the confused deputy problem. Which IAM trust policy condition should the third party add?",
    choices: [
      { id: "A", text: "aws:SourceIp matching the application's IP range." },
      { id: "B", text: "aws:PrincipalOrgID matching the company's Organization ID." },
      { id: "C", text: "sts:ExternalId matching a secret value agreed between the two parties." },
      { id: "D", text: "aws:RequestedRegion matching ap-southeast-2." }
    ],
    answer: ["C"],
    explanation: "ExternalId is a secret shared value that prevents any other AWS customer who also uses the same intermediary from accidentally accessing the third-party account.",
    whyWrong: {
      A: "IP ranges are not checked on STS assume-role calls by default and can change.",
      B: "PrincipalOrgID is for restricting to accounts within an Organization, not for a specific caller.",
      D: "Region conditions restrict where the resource or API call is; they do not prevent impersonation."
    },
    services: ["AWS IAM", "AWS STS"], tags: ["confused-deputy", "external-id"]
  },
  {
    id: "d1-1.1-09", domain: 1, task: "1.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company uses an external identity provider for workforce SSO. After authentication, users need temporary AWS credentials to call AWS APIs from their applications. Which service and flow is correct?",
    choices: [
      { id: "A", text: "Amazon Cognito user pool with sts:AssumeRoleWithSAML." },
      { id: "B", text: "Amazon Cognito identity pool, which exchanges the IdP token for temporary IAM credentials via STS." },
      { id: "C", text: "AWS IAM Identity Center for direct API credential vending." },
      { id: "D", text: "Direct access keys stored in Cognito user attributes." }
    ],
    answer: ["B"],
    explanation: "Cognito identity pools (federated identities) accept tokens from social or SAML/OIDC providers and call STS to return short-lived IAM credentials, allowing the application to call AWS APIs.",
    whyWrong: {
      A: "User pools authenticate users; they do not issue AWS IAM credentials by themselves.",
      C: "IAM Identity Center provides console and CLI SSO, not in-app developer credentials.",
      D: "Storing access keys in user attributes is an antipattern and long-lived."
    },
    services: ["Amazon Cognito", "AWS STS"], tags: ["cognito-identity-pool", "federation"]
  },
  {
    id: "d1-1.1-10", domain: 1, task: "1.1", skills: [], type: "multi", difficulty: "hard", source: "generated",
    stem: "A company wants to enforce that all S3 buckets in every member account have versioning enabled, and prevent anyone from creating a bucket without it. Which TWO actions should a solutions architect take? (Select TWO.)",
    choices: [
      { id: "A", text: "Create an AWS Config rule s3-bucket-versioning-enabled in every member account, with automatic remediation that enables versioning on non-compliant buckets." },
      { id: "B", text: "Attach an SCP that denies s3:CreateBucket unless the request includes the versioning configuration set to Enabled." },
      { id: "C", text: "Enable default encryption on all buckets." },
      { id: "D", text: "Create a Lambda function that polls all buckets every hour." },
      { id: "E", text: "Enable S3 Object Lock on every bucket." }
    ],
    answer: ["A", "B"],
    explanation: "The SCP preventively blocks creating buckets without versioning, while the Config rule with auto-remediation detectively finds and fixes existing buckets.",
    whyWrong: {
      C: "Encryption is unrelated to versioning.",
      D: "Polling is eventual, not preventive, and costly to maintain.",
      E: "Object Lock requires versioning but is for WORM compliance, not versioning enablement itself."
    },
    services: ["AWS Config", "AWS Organizations"], tags: ["config-rule", "scp", "preventive-detective"]
  },
  {
    id: "d1-1.1-11", domain: 1, task: "1.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A developer needs to allow an EC2 instance to upload files to S3. Which method follows AWS best practices?",
    choices: [
      { id: "A", text: "Hard-code IAM user access keys in the application configuration file." },
      { id: "B", text: "Create an IAM role with s3:PutObject and attach it as the instance profile." },
      { id: "C", text: "Store access keys in a text file on the instance's EBS volume." },
      { id: "D", text: "Use the root user's access keys." }
    ],
    answer: ["B"],
    explanation: "An instance profile delivers temporary, automatically rotating credentials to the EC2 instance metadata service. The application retrieves them without any secret storage.",
    whyWrong: {
      A: "Hard-coded credentials are static and can leak via source control.",
      C: "Credentials on EBS are static and readable by anyone who accesses the volume.",
      D: "Root credentials must never be used for application workloads."
    },
    services: ["AWS IAM", "Amazon EC2"], tags: ["instance-profile", "best-practice"]
  },
  /* ── Task 1.2 continued ─────────────────────────────────────── */
  {
    id: "d1-1.2-06", domain: 1, task: "1.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A security team wants to access EC2 instances in private subnets without opening inbound SSH from the internet, without maintaining a bastion host, and with session activity logged. Which solution is BEST?",
    choices: [
      { id: "A", text: "Open port 22 to 0.0.0.0/0 and use key-pair authentication." },
      { id: "B", text: "Use AWS Systems Manager Session Manager, which connects through the SSM agent over HTTPS with no open inbound ports." },
      { id: "C", text: "Deploy a bastion host in a public subnet with an Elastic IP." },
      { id: "D", text: "Assign a public IP to every private instance." }
    ],
    answer: ["B"],
    explanation: "Session Manager establishes interactive sessions over SSM Agent's outbound HTTPS to the SSM endpoint. No inbound ports are needed, and all activity is logged to CloudWatch and S3.",
    whyWrong: {
      A: "Opening port 22 to the internet is an attack surface.",
      C: "A bastion host requires managing another instance and open inbound SSH.",
      D: "Public IPs on private instances defeats private subnet isolation."
    },
    services: ["AWS Systems Manager"], tags: ["session-manager", "no-bastion"]
  },
  {
    id: "d1-1.2-07", domain: 1, task: "1.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company's private EC2 instances must call the EC2 API without traffic leaving the VPC. The company also wants to restrict calls to only their own account's resources. Which solution achieves this?",
    choices: [
      { id: "A", text: "Use a NAT gateway to reach the public EC2 API endpoint." },
      { id: "B", text: "Create a VPC interface endpoint (AWS PrivateLink) for the EC2 service, and attach an endpoint policy that restricts access to the company's account." },
      { id: "C", text: "Use an internet gateway and restrict by IP address in the security group." },
      { id: "D", text: "Use VPC peering to another VPC that has internet access." }
    ],
    answer: ["B"],
    explanation: "Interface endpoints keep traffic on the AWS private network. An endpoint policy can restrict which principals, accounts, or resources are accessible through it.",
    whyWrong: {
      A: "NAT sends traffic over the public internet.",
      C: "Internet gateways expose the VPC to the internet.",
      D: "Peering does not provide a private path to service endpoints."
    },
    services: ["AWS PrivateLink", "Amazon VPC"], tags: ["interface-endpoint", "privatelink"]
  },
  {
    id: "d1-1.2-08", domain: 1, task: "1.2", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A security rule is configured as a network ACL deny for port 22 inbound on a subnet, AND a security group allows port 22 inbound. An engineer tries to SSH from the internet. What happens?",
    choices: [
      { id: "A", text: "The connection succeeds because the security group allow overrides the NACL deny." },
      { id: "B", text: "The connection is denied because the NACL deny is processed first and NACLs are stateless." },
      { id: "C", text: "The connection is allowed because NACLs only apply to outbound traffic." },
      { id: "D", text: "The connection succeeds because security groups take priority over NACLs." }
    ],
    answer: ["B"],
    explanation: "NACLs are evaluated before traffic reaches the security group. Because NACLs are stateless, the return traffic also needs an explicit allow. An explicit deny in the NACL blocks the connection regardless of the security group.",
    whyWrong: {
      A: "Security groups and NACLs are independent layers; a NACL deny stops the packet from reaching the instance.",
      C: "NACLs apply to both inbound and outbound traffic.",
      D: "NACLs operate at the subnet level before security groups at the instance level."
    },
    services: ["Amazon VPC"], tags: ["nacl", "security-group", "stateless"]
  },
  {
    id: "d1-1.2-09", domain: 1, task: "1.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company wants to enforce that EC2 instance metadata is only accessible with IMDSv2 (session-oriented), to prevent SSRF attacks from accessing the metadata endpoint with a simple GET request. How should this be enforced?",
    choices: [
      { id: "A", text: "Terminate all running instances and restart them." },
      { id: "B", text: "Set the http-tokens option to required on new instances or modify existing instances via modify-instance-metadata-options." },
      { id: "C", text: "Disable the metadata service entirely." },
      { id: "D", text: "Change the security group to block port 80 to 169.254.169.254." }
    ],
    answer: ["B"],
    explanation: "IMDSv2 requires a session token obtained via PUT before metadata can be read with GET. Setting http-tokens=required forces applications to use IMDSv2 and blocks simple SSRF exploits.",
    whyWrong: {
      A: "Restarting does not change the IMDS configuration.",
      C: "Many services rely on instance metadata for credentials and configuration.",
      D: "The metadata address 169.254.169.254 is a link-local address; security groups do not block it at that level."
    },
    services: ["Amazon EC2"], tags: ["imdsv2", "ssrf", "metadata"]
  },
  {
    id: "d1-1.2-10", domain: 1, task: "1.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company uses Amazon GuardDuty and receives a finding that an EC2 instance is communicating with a known cryptocurrency mining IP. The security team wants to automatically isolate the instance. Which approach is MOST effective?",
    choices: [
      { id: "A", text: "Enable GuardDuty enhanced threat intelligence and wait." },
      { id: "B", text: "Create an EventBridge rule that triggers a Lambda function on the GuardDuty finding. The Lambda replaces the instance's security group with an isolation group that denies all traffic." },
      { id: "C", text: "Delete the VPC." },
      { id: "D", text: "Disable GuardDuty to stop the alert." }
    ],
    answer: ["B"],
    explanation: "EventBridge catches GuardDuty findings and Lambda automates the response. Swapping the security group with an isolation group stops lateral movement while keeping the instance for forensics.",
    whyWrong: {
      A: "Waiting for more intelligence does not contain the threat.",
      C: "Deleting the VPC removes all running workloads.",
      D: "Disabling GuardDuty removes detection, not the problem."
    },
    services: ["Amazon GuardDuty", "Amazon EventBridge", "AWS Lambda"], tags: ["guardduty", "automated-response"]
  },
  {
    id: "d1-1.2-11", domain: 1, task: "1.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company discovers that some S3 buckets are publicly accessible. They want a single control that prevents any existing or future public access across all buckets in their account, without reviewing each bucket individually. What should they do?",
    choices: [
      { id: "A", text: "Review and edit every bucket ACL." },
      { id: "B", text: "Enable S3 Block Public Access at the account level." },
      { id: "C", text: "Encrypt all objects with SSE-S3." },
      { id: "D", text: "Enable S3 Transfer Acceleration." }
    ],
    answer: ["B"],
    explanation: "Account-level S3 Block Public Access overrides individual bucket and object settings; it prevents any new or existing public ACLs or bucket policies from granting public access.",
    whyWrong: {
      A: "Reviewing every ACL is error-prone and slow at scale.",
      C: "Encryption does not control public access.",
      D: "Transfer Acceleration changes the upload endpoint, not access control."
    },
    services: ["Amazon S3"], tags: ["block-public-access", "account-level"]
  },
  {
    id: "d1-1.2-12", domain: 1, task: "1.2", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A financial company must prevent any VPC from having an internet gateway attached, across 50 member accounts, while still allowing existing approved VPCs. Which is the MOST scalable approach?",
    choices: [
      { id: "A", text: "Delete all internet gateways weekly." },
      { id: "B", text: "Attach an SCP that denies ec2:AttachInternetGateway and ec2:CreateInternetGateway, with an exception condition for approved VPC IDs." },
      { id: "C", text: "Configure VPC Flow Logs and alert on internet gateway creation." },
      { id: "D", text: "Use AWS Config rules to detect internet gateways and email the team." }
    ],
    answer: ["B"],
    explanation: "SCPs applied at the OU or root level preventively block the action across all accounts. Condition keys such as ec2:ResourceTag or aws:RequestedRegion can be used for exceptions.",
    whyWrong: {
      A: "Reactive deletion causes production disruption.",
      C: "Flow logs and alerts are detective, not preventive.",
      D: "Config rules are detective; remediation still takes time after the fact."
    },
    services: ["AWS Organizations", "Amazon VPC"], tags: ["scp", "preventive-control"]
  },
  /* ── Task 1.3 continued ─────────────────────────────────────── */
  {
    id: "d1-1.3-06", domain: 1, task: "1.3", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A developer wants to store configuration values such as database hostnames and an API key. Database hostnames do not need encryption but the API key must be encrypted. The company wants a managed service and the cheapest option. Which solution is BEST?",
    choices: [
      { id: "A", text: "Store everything in AWS Secrets Manager." },
      { id: "B", text: "Store hostnames in AWS Systems Manager Parameter Store Standard tier (plain), and store the API key as a SecureString parameter (KMS-encrypted)." },
      { id: "C", text: "Store all values in environment variables on the application server." },
      { id: "D", text: "Store all values in an S3 object encrypted with SSE-S3." }
    ],
    answer: ["B"],
    explanation: "Parameter Store Standard tier is free and suited for plain configuration. SecureString uses KMS to encrypt sensitive values. This is cheaper than Secrets Manager, which charges per secret per month.",
    whyWrong: {
      A: "Secrets Manager charges per secret; using it for plain configuration adds cost.",
      C: "Plain environment variables are not encrypted and may appear in logs.",
      D: "S3 adds complexity for structured key-value config access."
    },
    services: ["AWS Systems Manager"], tags: ["parameter-store", "securestring"]
  },
  {
    id: "d1-1.3-07", domain: 1, task: "1.3", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A company uses a customer managed KMS key to encrypt an S3 bucket. They want to allow a third-party company to read the objects without giving the third party direct access to the key. The objects are several hundred GB. What should the solutions architect do?",
    choices: [
      { id: "A", text: "Re-encrypt all objects with SSE-S3 before sharing." },
      { id: "B", text: "Create a pre-signed S3 URL that the company's Lambda generates using its own IAM credentials. The URL embeds the signed request so S3 decrypts transparently with the KMS key; the third party does not need KMS permissions." },
      { id: "C", text: "Export the KMS key material and email it to the third party." },
      { id: "D", text: "Add the third party's IAM role to the KMS key policy." }
    ],
    answer: ["B"],
    explanation: "Pre-signed URLs are signed by an IAM principal that has both S3 and KMS access. The third party calls S3 with the URL and S3 performs the KMS decryption on its behalf. No KMS access is needed by the third party.",
    whyWrong: {
      A: "Re-encrypting hundreds of GB to a weaker key class is a large operation and downgrades security.",
      C: "Exporting key material is a critical security risk.",
      D: "Giving direct KMS access to the third party violates the stated requirement."
    },
    services: ["Amazon S3", "AWS KMS"], tags: ["presigned-url", "kms"]
  },
  {
    id: "d1-1.3-08", domain: 1, task: "1.3", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company wants to know who deleted an EC2 instance three weeks ago. Where should a solutions architect look?",
    choices: [
      { id: "A", text: "Amazon CloudWatch metrics" },
      { id: "B", text: "AWS CloudTrail management event logs in S3" },
      { id: "C", text: "VPC Flow Logs" },
      { id: "D", text: "Amazon Inspector findings" }
    ],
    answer: ["B"],
    explanation: "CloudTrail records every API call including the principal, source IP, and time. DeleteInstance (TerminateInstances) would be recorded as a management event, retained for 90 days in Event History or longer in a trail.",
    whyWrong: {
      A: "CloudWatch metrics record performance counters, not API calls.",
      C: "Flow logs capture network traffic, not API activity.",
      D: "Inspector scans for vulnerabilities."
    },
    services: ["AWS CloudTrail"], tags: ["cloudtrail", "audit"]
  },
  {
    id: "d1-1.3-09", domain: 1, task: "1.3", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company must demonstrate to auditors that no one has changed the network ACL rules on their VPC in the past six months. Which service provides this proof?",
    choices: [
      { id: "A", text: "Amazon CloudWatch alarms" },
      { id: "B", text: "AWS Config configuration timeline showing every change to the network ACL resource" },
      { id: "C", text: "Amazon Inspector" },
      { id: "D", text: "Amazon Macie" }
    ],
    answer: ["B"],
    explanation: "AWS Config records the full configuration history of supported resources and shows what changed, when, and who made the change (by linking to CloudTrail events).",
    whyWrong: {
      A: "CloudWatch alarms trigger on metrics, not configuration state.",
      C: "Inspector is a vulnerability scanner.",
      D: "Macie discovers sensitive data in S3."
    },
    services: ["AWS Config"], tags: ["config", "configuration-history", "compliance"]
  },
  {
    id: "d1-1.3-10", domain: 1, task: "1.3", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company encrypts S3 objects using SSE-KMS. A new compliance rule requires that all future objects in the bucket use a customer managed key (CMK) rather than the AWS managed key (aws/s3). What should they do?",
    choices: [
      { id: "A", text: "Enable SSE-S3 on the bucket." },
      { id: "B", text: "Set the bucket's default encryption to SSE-KMS and specify the ARN of the customer managed key; add a bucket policy that denies s3:PutObject if the SSE header does not specify the CMK." },
      { id: "C", text: "Enable bucket versioning." },
      { id: "D", text: "Change the bucket ACL to private." }
    ],
    answer: ["B"],
    explanation: "Setting the default encryption key enforces the CMK for uploads that don't specify a key. The bucket policy deny ensures no object can be written with a different key.",
    whyWrong: {
      A: "SSE-S3 uses S3-managed keys, not a CMK.",
      C: "Versioning is unrelated to encryption key selection.",
      D: "ACLs govern access, not encryption."
    },
    services: ["Amazon S3", "AWS KMS"], tags: ["sse-kms", "cmk", "bucket-policy"]
  },
  {
    id: "d1-1.3-11", domain: 1, task: "1.3", skills: [], type: "multi", difficulty: "hard", source: "generated",
    stem: "A company needs to centralize security findings from GuardDuty, Security Hub, Inspector, and Macie across 20 accounts into a single account for review. Which TWO steps should the solutions architect take? (Select TWO.)",
    choices: [
      { id: "A", text: "Enable AWS Security Hub in a designated security account and use it as the delegated administrator; invite or auto-enroll all member accounts." },
      { id: "B", text: "Configure GuardDuty, Inspector, and Macie to integrate with Security Hub in each member account; findings flow to the aggregated administrator view." },
      { id: "C", text: "Export each service's findings to S3 separately and merge them with Athena." },
      { id: "D", text: "Create a cross-account IAM role in every account and poll APIs manually." },
      { id: "E", text: "Use Route 53 to route finding data between accounts." }
    ],
    answer: ["A", "B"],
    explanation: "Security Hub aggregates findings from its native integrations. Setting a delegated administrator in Organizations and enabling service integrations centralizes findings without custom code.",
    whyWrong: {
      C: "Manual S3 aggregation requires heavy pipeline work.",
      D: "Polling APIs is expensive and duplicates what Security Hub already provides.",
      E: "Route 53 is a DNS service, not a security event bus."
    },
    services: ["AWS Security Hub", "Amazon GuardDuty"], tags: ["security-hub", "centralized-security"]
  }
);
