window.QB = window.QB || [];
window.QB.push(
  {
    id: "d1-1.1-01", domain: 1, task: "1.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company has 40 AWS accounts in AWS Organizations. The security team must guarantee that no account, including accounts whose administrators have full IAM permissions, can disable AWS CloudTrail or leave the approved Regions. Which solution meets this requirement with the LEAST operational overhead?",
    choices: [
      { id: "A", text: "Attach an IAM policy that denies cloudtrail:StopLogging to every IAM user and role in every account." },
      { id: "B", text: "Attach service control policies (SCPs) to the organizational unit (OU) that deny cloudtrail:StopLogging and deny actions when aws:RequestedRegion is not in the approved list." },
      { id: "C", text: "Create an AWS Config rule in each account that detects CloudTrail being stopped and emails the security team." },
      { id: "D", text: "Use IAM permissions boundaries on the administrator roles in each account." }
    ],
    answer: ["B"],
    explanation: "SCPs set the maximum permissions for every principal in the member accounts (except the management account), including administrators and the account root user. A Deny SCP on the OU is applied once and cannot be overridden from inside the account.",
    whyWrong: {
      A: "Account administrators can detach or edit their own IAM policies, and it must be repeated for each of 40 accounts.",
      C: "Config rules detect after the fact; they do not prevent the action.",
      D: "Permissions boundaries apply per role or user and must be attached to every identity; an admin who can create roles can create ones without a boundary."
    },
    services: ["AWS Organizations", "SCP", "AWS CloudTrail"], tags: ["scp", "multi-account", "guardrails"]
  },
  {
    id: "d1-1.1-02", domain: 1, task: "1.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "An application running on an Amazon EC2 instance in account A must read objects from an Amazon S3 bucket in account B. The company wants to avoid long-lived credentials. Which solution is the MOST secure?",
    choices: [
      { id: "A", text: "Create an IAM user in account B, generate access keys, and store them in a file on the EC2 instance." },
      { id: "B", text: "Make the S3 bucket public and restrict access with a bucket ACL to the instance's public IP address." },
      { id: "C", text: "Create an IAM role in account B that trusts account A's EC2 role with read permissions on the bucket. The EC2 instance role in account A is allowed to call sts:AssumeRole on it." },
      { id: "D", text: "Copy the bucket to account A nightly using S3 replication with an access key." }
    ],
    answer: ["C"],
    explanation: "Cross-account role assumption through AWS STS returns temporary credentials that expire automatically. The role's trust policy in account B names the principal in account A, and the EC2 instance profile permits sts:AssumeRole.",
    whyWrong: {
      A: "Long-lived access keys on an instance can leak and must be rotated manually.",
      B: "A public bucket exposes data to everyone, and IP-based control on a public endpoint is weak.",
      D: "Replication needs no static keys but duplicates data and cost, and it does not give real-time access to the source."
    },
    services: ["AWS IAM", "AWS STS", "Amazon S3", "Amazon EC2"], tags: ["cross-account", "sts", "iam-role"]
  },
  {
    id: "d1-1.1-03", domain: 1, task: "1.1", skills: [], type: "single", difficulty: "easy", source: "generated",
    stem: "A company with 2,000 employees uses Microsoft Entra ID (formerly Azure AD) as its identity provider. Employees need single sign-on to the AWS Management Console across 12 AWS accounts, with permissions assigned by job function. Which solution requires the LEAST administration?",
    choices: [
      { id: "A", text: "Create an IAM user for each employee in each of the 12 accounts." },
      { id: "B", text: "Enable AWS IAM Identity Center, connect it to the external identity provider, and assign permission sets to groups for each account." },
      { id: "C", text: "Create an Amazon Cognito user pool and have employees sign in to the console through it." },
      { id: "D", text: "Share one IAM role's credentials with all employees through a password manager." }
    ],
    answer: ["B"],
    explanation: "IAM Identity Center is the workforce SSO service for multiple accounts. It federates with external IdPs (SAML 2.0/SCIM), and permission sets map groups to roles across accounts from one place.",
    whyWrong: {
      A: "24,000 IAM users is an operational and security burden.",
      C: "Cognito is for customer-facing application users, not workforce console access.",
      D: "Shared credentials break accountability and least privilege."
    },
    services: ["AWS IAM Identity Center"], tags: ["sso", "federation", "workforce"]
  },
  {
    id: "d1-1.1-04", domain: 1, task: "1.1", skills: [], type: "multi", difficulty: "medium", source: "generated",
    stem: "A company has just created a new AWS account. Which TWO actions follow AWS best practices to protect the account root user? (Select TWO.)",
    choices: [
      { id: "A", text: "Enable multi-factor authentication (MFA) on the root user." },
      { id: "B", text: "Create access keys for the root user and store them in AWS Secrets Manager for automation." },
      { id: "C", text: "Use the root user for daily administration so that actions are always permitted." },
      { id: "D", text: "Create an administrative identity (for example in IAM Identity Center) for daily work and use the root user only for tasks that require it." },
      { id: "E", text: "Share the root password with the entire operations team for emergency access." }
    ],
    answer: ["A", "D"],
    explanation: "The root user has unrestricted access that cannot be limited by IAM policies. Protect it with MFA and avoid using it for everyday tasks; use it only for the few tasks that require root.",
    whyWrong: {
      B: "Root access keys should not exist at all; storing them in Secrets Manager does not remove the risk.",
      C: "Daily use of root violates least privilege.",
      E: "Sharing the password destroys accountability."
    },
    services: ["AWS IAM"], tags: ["root-user", "mfa", "best-practice"]
  },
  {
    id: "d1-1.1-05", domain: 1, task: "1.1", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A developer in account A has an IAM policy that allows s3:GetObject on a bucket in the same account. The bucket policy has an explicit Deny for s3:GetObject unless the request comes through a specific VPC endpoint. The developer calls the API from the internet. What is the result?",
    choices: [
      { id: "A", text: "Access is allowed, because identity-based Allow overrides a bucket policy Deny in the same account." },
      { id: "B", text: "Access is denied, because an explicit Deny always overrides any Allow." },
      { id: "C", text: "Access is allowed only if the developer also has an S3 ACL." },
      { id: "D", text: "Access is allowed, because bucket policies are evaluated only for cross-account requests." }
    ],
    answer: ["B"],
    explanation: "In IAM policy evaluation, an explicit Deny in any applicable policy wins. Without an explicit Deny, a same-account request is allowed if either the identity policy or the resource policy allows it.",
    whyWrong: {
      A: "Allow never overrides an explicit Deny.",
      C: "ACLs are irrelevant to an explicit policy Deny.",
      D: "Bucket policies are always evaluated, not only cross-account."
    },
    services: ["AWS IAM", "Amazon S3"], tags: ["policy-evaluation", "explicit-deny", "vpc-endpoint-policy"]
  },
  {
    id: "d1-1.2-01", domain: 1, task: "1.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A three-tier web application runs on Amazon EC2 in a VPC. Web servers are in public subnets behind an Application Load Balancer, application servers are in private subnets, and the database is Amazon RDS in private subnets. The security team wants the database reachable only from the application servers, and the application servers reachable only from the load balancer. What is the BEST approach?",
    choices: [
      { id: "A", text: "Use network ACLs with allow rules for the entire VPC CIDR on every subnet." },
      { id: "B", text: "Create security groups per tier, where each tier's security group allows inbound traffic only from the security group of the tier above it." },
      { id: "C", text: "Place all tiers in the same security group that allows all traffic from itself." },
      { id: "D", text: "Assign public IP addresses to the database and restrict by IP address ranges." }
    ],
    answer: ["B"],
    explanation: "Security groups are stateful and can reference other security groups as the source. This chains tiers so only the intended upstream tier can connect, even as IP addresses change with Auto Scaling.",
    whyWrong: {
      A: "Allowing the whole VPC CIDR lets any instance in the VPC reach the database.",
      C: "A single shared group allows tiers to talk to each other freely.",
      D: "A public database is exposed to the internet and IP lists are brittle."
    },
    services: ["Amazon VPC", "Security Groups", "Elastic Load Balancing"], tags: ["security-groups", "three-tier", "network-segmentation"]
  },
  {
    id: "d1-1.2-02", domain: 1, task: "1.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A public web application behind Amazon CloudFront and an Application Load Balancer is experiencing SQL injection attempts and a flood of requests from a few IP addresses. The company wants to block both with managed protection and minimal code changes. Which solution meets these requirements?",
    choices: [
      { id: "A", text: "Attach AWS WAF with AWS managed rule groups (SQL database) and a rate-based rule to the CloudFront distribution." },
      { id: "B", text: "Enable VPC Flow Logs and review them weekly." },
      { id: "C", text: "Add a network ACL deny rule for each attacking IP address." },
      { id: "D", text: "Enable Amazon GuardDuty and wait for findings." }
    ],
    answer: ["A"],
    explanation: "AWS WAF inspects Layer 7 HTTP requests. Managed rule groups block common attacks such as SQL injection, and rate-based rules throttle abusive IPs. It integrates with CloudFront, ALB, API Gateway and AppSync.",
    whyWrong: {
      B: "Flow logs are for visibility, not blocking, and do not see request content.",
      C: "NACLs work on IPs and ports, cannot inspect SQL payloads, and have a limited number of rules.",
      D: "GuardDuty detects threats but does not block web requests."
    },
    services: ["AWS WAF", "Amazon CloudFront"], tags: ["waf", "sql-injection", "rate-limiting"]
  },
  {
    id: "d1-1.2-03", domain: 1, task: "1.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "Instances in a private subnet must download software packages from Amazon S3 only. The company wants traffic to stay on the AWS network, avoid NAT Gateway data processing charges, and restrict access to the company's own bucket. What should a solutions architect do?",
    choices: [
      { id: "A", text: "Create an S3 gateway VPC endpoint, add it to the private route table, and attach an endpoint policy that allows only the company's bucket." },
      { id: "B", text: "Create a NAT gateway in a public subnet and route all traffic through it." },
      { id: "C", text: "Create an internet gateway and assign Elastic IP addresses to the instances." },
      { id: "D", text: "Create an AWS Site-to-Site VPN to the S3 service." }
    ],
    answer: ["A"],
    explanation: "A gateway endpoint for S3 adds a route-table entry to the S3 prefix list, keeps traffic on the AWS network, and has no hourly or data processing charge. An endpoint policy limits which buckets can be reached.",
    whyWrong: {
      B: "NAT gateways charge hourly and per GB, and traffic exits to the public S3 endpoint.",
      C: "Public IPs expose the instances to the internet.",
      D: "VPN is for connecting networks, not to reach S3."
    },
    services: ["VPC Gateway Endpoint", "Amazon S3", "NAT Gateway"], tags: ["vpc-endpoint", "private-subnet", "cost"]
  },
  {
    id: "d1-1.2-04", domain: 1, task: "1.2", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "An application's AWS Lambda function must call a third-party API using an API key. The key must be encrypted, rotated automatically every 30 days, and never stored in code or environment variables in plaintext. Which solution meets these requirements?",
    choices: [
      { id: "A", text: "Store the key in AWS Secrets Manager with automatic rotation and grant the function's execution role secretsmanager:GetSecretValue." },
      { id: "B", text: "Store the key in an S3 object and download it on every invocation." },
      { id: "C", text: "Hard-code the key in the deployment package and redeploy each month." },
      { id: "D", text: "Store the key in a Lambda environment variable as plain text." }
    ],
    answer: ["A"],
    explanation: "Secrets Manager stores secrets encrypted with AWS KMS and supports built-in scheduled rotation (using a rotation Lambda). Access is controlled by IAM permissions on the execution role.",
    whyWrong: {
      B: "No rotation support and requires extra access controls.",
      C: "Secrets in code leak through source control and are not rotated.",
      D: "Plaintext environment variables are visible to anyone with read access to the function configuration."
    },
    services: ["AWS Secrets Manager", "AWS Lambda", "AWS KMS"], tags: ["secrets-manager", "rotation"]
  },
  {
    id: "d1-1.2-05", domain: 1, task: "1.2", skills: [], type: "multi", difficulty: "hard", source: "generated",
    stem: "A company runs a web application that serves users worldwide and wants to protect it against volumetric DDoS attacks and gain access to the AWS DDoS response team and cost protection. Which TWO actions should the company take? (Select TWO.)",
    choices: [
      { id: "A", text: "Subscribe to AWS Shield Advanced and protect the CloudFront distribution and Application Load Balancer." },
      { id: "B", text: "Serve the application through Amazon CloudFront and Amazon Route 53 to absorb attacks at the edge." },
      { id: "C", text: "Disable AWS Shield Standard to avoid duplicate charges." },
      { id: "D", text: "Move the application to a single large EC2 instance with a large network bandwidth." },
      { id: "E", text: "Use Amazon Macie to block malicious traffic." }
    ],
    answer: ["A", "B"],
    explanation: "Shield Standard is automatic and free. Shield Advanced adds extra detection, 24/7 DRT access, and DDoS cost protection. Edge services like CloudFront and Route 53 spread and absorb attack traffic.",
    whyWrong: {
      C: "Shield Standard is free and always on.",
      D: "A single instance is a single point of failure and cannot absorb large attacks.",
      E: "Macie discovers sensitive data in S3; it does not filter traffic."
    },
    services: ["AWS Shield Advanced", "Amazon CloudFront", "Amazon Route 53"], tags: ["ddos", "shield"]
  },
  {
    id: "d1-1.3-01", domain: 1, task: "1.3", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A healthcare company stores patient records in Amazon S3. Regulations require encryption at rest with keys the company controls, key usage audit logs, and the ability to disable the key immediately. Which solution meets these requirements with the LEAST operational overhead?",
    choices: [
      { id: "A", text: "Use SSE-S3 with Amazon S3 managed keys." },
      { id: "B", text: "Use SSE-KMS with a customer managed key in AWS KMS. Key usage is logged in AWS CloudTrail." },
      { id: "C", text: "Encrypt data on the client with a self-written library and store the keys on an EC2 instance." },
      { id: "D", text: "Leave the data unencrypted and restrict access with bucket policies." }
    ],
    answer: ["B"],
    explanation: "Customer managed KMS keys let you control the key policy, rotation, and disabling, and every use of the key is recorded in CloudTrail. SSE-KMS requires no application changes beyond bucket configuration.",
    whyWrong: {
      A: "SSE-S3 keys are fully managed by S3; you cannot disable them or audit individual key use.",
      C: "Custom crypto and self-managed keys carry a high operational and security burden.",
      D: "Policy controls do not meet the encryption-at-rest requirement."
    },
    services: ["AWS KMS", "Amazon S3", "AWS CloudTrail"], tags: ["kms", "sse-kms", "encryption-at-rest"]
  },
  {
    id: "d1-1.3-02", domain: 1, task: "1.3", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company needs to ensure that data in transit between users and an Application Load Balancer is encrypted, with certificates renewed automatically at no extra cost. Which solution meets these requirements?",
    choices: [
      { id: "A", text: "Request a public certificate in AWS Certificate Manager (ACM), attach it to an HTTPS listener on the ALB, and redirect HTTP to HTTPS." },
      { id: "B", text: "Buy a certificate from a third-party CA and upload it to IAM, then renew it manually each year." },
      { id: "C", text: "Terminate TLS on each EC2 instance using self-signed certificates." },
      { id: "D", text: "Use an HTTP listener and rely on VPC encryption." }
    ],
    answer: ["A"],
    explanation: "ACM public certificates are free for use with integrated services such as ALB, CloudFront and API Gateway, and ACM renews them automatically when DNS or email validation remains valid.",
    whyWrong: {
      B: "Imported certificates are not auto-renewed by ACM and require manual work.",
      C: "Self-signed certificates are not trusted by browsers and are hard to manage.",
      D: "HTTP is not encrypted between user and ALB."
    },
    services: ["AWS Certificate Manager", "Elastic Load Balancing"], tags: ["acm", "tls", "alb"]
  },
  {
    id: "d1-1.3-03", domain: 1, task: "1.3", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company must keep financial records in Amazon S3 for seven years. Records must not be deleted or overwritten by anyone, including the account root user, during that period. Which solution meets this requirement?",
    choices: [
      { id: "A", text: "Enable S3 Versioning and add a bucket policy denying s3:DeleteObject." },
      { id: "B", text: "Enable S3 Object Lock in compliance mode with a seven-year retention period." },
      { id: "C", text: "Enable S3 Object Lock in governance mode and grant only the security team the bypass permission." },
      { id: "D", text: "Enable MFA delete on the bucket only." }
    ],
    answer: ["B"],
    explanation: "Compliance mode (WORM) prevents any user, including root, from deleting or altering a locked object version until the retention period expires. Governance mode can be bypassed by users with the right permission.",
    whyWrong: {
      A: "A bucket policy can be edited by an administrator.",
      C: "Governance mode allows privileged bypass, which violates the requirement.",
      D: "MFA delete can be turned off by the root user and does not enforce retention."
    },
    services: ["Amazon S3", "S3 Object Lock"], tags: ["object-lock", "worm", "compliance"]
  },
  {
    id: "d1-1.3-04", domain: 1, task: "1.3", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A company wants to discover whether Amazon S3 buckets contain personally identifiable information (PII) such as names and credit card numbers, and receive alerts when it is found. Which service should the company use?",
    choices: [
      { id: "A", text: "Amazon Macie" },
      { id: "B", text: "Amazon GuardDuty" },
      { id: "C", text: "Amazon Inspector" },
      { id: "D", text: "AWS Config" }
    ],
    answer: ["A"],
    explanation: "Macie uses machine learning and pattern matching to discover and classify sensitive data in S3 and produces findings that can be sent to EventBridge and Security Hub.",
    whyWrong: {
      B: "GuardDuty detects threats such as compromised credentials, not data content.",
      C: "Inspector scans compute and container workloads for vulnerabilities.",
      D: "Config tracks configuration compliance, not data content."
    },
    services: ["Amazon Macie"], tags: ["macie", "pii", "data-classification"]
  },
  {
    id: "d1-1.3-05", domain: 1, task: "1.3", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "An Amazon RDS for PostgreSQL database in Region ap-southeast-2 is unencrypted. The company now requires encryption at rest. What is the correct way to achieve this?",
    choices: [
      { id: "A", text: "Modify the DB instance and enable encryption in place." },
      { id: "B", text: "Take a snapshot, copy the snapshot with encryption enabled, and restore a new DB instance from the encrypted copy." },
      { id: "C", text: "Enable encryption on the underlying EBS volumes from the EC2 console." },
      { id: "D", text: "Enable SSL on the DB parameter group." }
    ],
    answer: ["B"],
    explanation: "Encryption at rest for RDS can only be chosen at creation. To encrypt an existing database, copy a snapshot with encryption enabled and restore from it, then switch the application to the new endpoint.",
    whyWrong: {
      A: "In-place encryption is not supported for an existing RDS instance.",
      C: "RDS storage is managed by AWS and not visible as EBS volumes in your account.",
      D: "SSL protects data in transit, not at rest."
    },
    services: ["Amazon RDS", "AWS KMS"], tags: ["rds", "encryption", "snapshot"]
  }
);
