window.QB = window.QB || [];
window.QB.push(
  /* ── Task 4.1 continued ─────────────────────────────────────── */
  {
    id: "d4-4.1-04", domain: 4, task: "4.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company moves large amounts of data from EC2 instances to Amazon S3 within the same Region. The team notices data transfer costs. What is true about S3 data transfer costs within the same Region?",
    choices: [
      { id: "A", text: "Data transfer from EC2 to S3 in the same Region is charged at $0.09/GB." },
      { id: "B", text: "Data transfer from EC2 to S3 in the same Region is free." },
      { id: "C", text: "Data transfer from EC2 to S3 is free only if using Transfer Acceleration." },
      { id: "D", text: "Data transfer from EC2 to S3 costs $0.01/GB." }
    ],
    answer: ["B"],
    explanation: "Data transferred between EC2 and S3 within the same AWS Region is free. Cross-Region transfer or traffic egressing to the internet is charged.",
    whyWrong: {
      A: "$0.09/GB is the internet egress rate, not intra-Region transfer.",
      C: "Transfer Acceleration is for uploads from outside AWS; intra-Region is already free.",
      D: "There is no $0.01/GB charge for same-Region EC2 to S3 traffic."
    },
    services: ["Amazon S3", "Amazon EC2"], tags: ["data-transfer", "cost"]
  },
  {
    id: "d4-4.1-05", domain: 4, task: "4.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A startup keeps all S3 objects in Standard class. An audit shows that 70% of objects have not been accessed in over 90 days. The team wants to cut storage costs automatically without engineering effort. Which is the SIMPLEST approach?",
    choices: [
      { id: "A", text: "Move all objects to S3 Glacier Instant Retrieval manually." },
      { id: "B", text: "Enable S3 Intelligent-Tiering on the bucket prefix so objects move automatically between tiers based on access patterns." },
      { id: "C", text: "Delete the old objects." },
      { id: "D", text: "Compress all objects and re-upload to Standard." }
    ],
    answer: ["B"],
    explanation: "Intelligent-Tiering monitors access and moves objects to lower-cost tiers automatically. For objects older than 90 days, it archives them to lower tiers with no retrieval charge on the standard tier.",
    whyWrong: {
      A: "Manually moving and tracking objects is engineering effort.",
      C: "Deleting objects loses data.",
      D: "Compression reduces size but objects remain in Standard tier at the same per-GB rate."
    },
    services: ["Amazon S3"], tags: ["intelligent-tiering", "cost"]
  },
  {
    id: "d4-4.1-06", domain: 4, task: "4.1", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A company stores 2 TB of data on EBS gp2 volumes but I/O utilization averages only 5%. The company wants to cut costs while maintaining the same durability and access patterns. What should a solutions architect do?",
    choices: [
      { id: "A", text: "Move the data to EBS gp3 volumes and reduce the provisioned IOPS to match actual usage, reducing the per-GB cost." },
      { id: "B", text: "Move the data to Amazon S3 Standard." },
      { id: "C", text: "Move the data to EBS io2." },
      { id: "D", text: "Delete the EBS volumes and use instance store." }
    ],
    answer: ["A"],
    explanation: "gp3 is priced lower per GB than gp2 (typically 20% cheaper) and separates the IOPS provisioning from storage size, so you can right-size IOPS independently.",
    whyWrong: {
      B: "S3 is object storage; migrating a database or file system there requires application changes.",
      C: "io2 is more expensive than gp2/gp3.",
      D: "Instance store is ephemeral; deleting EBS data is irreversible."
    },
    services: ["Amazon EBS"], tags: ["gp3", "right-sizing", "ebs-cost"]
  },
  {
    id: "d4-4.1-07", domain: 4, task: "4.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company stores log files in Amazon S3. After 30 days logs are accessed occasionally, after 1 year they are never accessed, and after 7 years they can be deleted. What Lifecycle configuration meets these requirements at the LOWEST cost?",
    choices: [
      { id: "A", text: "Transition to S3 Standard-IA at 30 days, to S3 Glacier Flexible Retrieval at 365 days, then expire at 7 years." },
      { id: "B", text: "Keep in S3 Standard forever." },
      { id: "C", text: "Transition to S3 Glacier after 1 day and expire after 30 days." },
      { id: "D", text: "Use S3 Intelligent-Tiering with a 7-year expiry." }
    ],
    answer: ["A"],
    explanation: "Tiering from Standard to Standard-IA at 30 days reduces cost for occasional access. After a year of no access, Glacier provides the cheapest durable storage. The expiry at 7 years removes objects automatically.",
    whyWrong: {
      B: "Standard is the most expensive class for rarely accessed data.",
      C: "Transitioning after 1 day and expiring at 30 days would delete logs that need 7-year retention.",
      D: "Intelligent-Tiering's monitoring fee per object is wasteful for logs that are always cold after a year; Lifecycle is cheaper and more predictable."
    },
    services: ["Amazon S3"], tags: ["lifecycle", "glacier", "log-retention"]
  },
  /* ── Task 4.2 continued ─────────────────────────────────────── */
  {
    id: "d4-4.2-04", domain: 4, task: "4.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company runs many small Lambda functions that run for 200 ms on average. The team is looking at the billing and notices ARM-based compute is cheaper. Which Lambda option reduces cost with no code changes?",
    choices: [
      { id: "A", text: "Switch the Lambda architecture to arm64 (Graviton2) in the function configuration." },
      { id: "B", text: "Move to Lambda with Provisioned Concurrency." },
      { id: "C", text: "Increase the function's memory to 10 GB." },
      { id: "D", text: "Change to a synchronous invocation model." }
    ],
    answer: ["A"],
    explanation: "Lambda arm64 (Graviton2) provides up to 34% better price/performance than x86_64. Switching the architecture in the console or IaC requires no code changes for most runtimes.",
    whyWrong: {
      B: "Provisioned Concurrency incurs an additional hourly charge to keep environments warm.",
      C: "Increasing memory increases cost proportionally.",
      D: "Invocation model does not affect compute cost."
    },
    services: ["AWS Lambda"], tags: ["graviton", "arm64", "lambda-cost"]
  },
  {
    id: "d4-4.2-05", domain: 4, task: "4.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company runs a development Auto Scaling group with 10 On-Demand instances from 9 AM to 5 PM on weekdays. Outside those hours the group is idle. What action cuts cost the most?",
    choices: [
      { id: "A", text: "Use scheduled scaling to set MinCapacity=0 outside business hours." },
      { id: "B", text: "Purchase Reserved Instances for the development group." },
      { id: "C", text: "Move the group to a different AZ." },
      { id: "D", text: "Increase instance size to do work faster." }
    ],
    answer: ["A"],
    explanation: "Setting MinCapacity to 0 outside hours lets the group scale in to zero instances, eliminating instance charges during idle time.",
    whyWrong: {
      B: "Reserved Instances commit to 24/7 capacity; paying for idle hours is wasteful.",
      C: "AZ does not affect pricing.",
      D: "Faster instances may finish work quicker but cost more per hour."
    },
    services: ["Amazon EC2 Auto Scaling"], tags: ["scheduled-scaling", "dev-test", "cost"]
  },
  {
    id: "d4-4.2-06", domain: 4, task: "4.2", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A company uses EC2 On-Demand instances for a steady-state production workload running 24/7 for the past year. AWS Cost Explorer recommends coverage. Which purchasing option reduces cost the MOST without operational risk?",
    choices: [
      { id: "A", text: "EC2 Spot Instances" },
      { id: "B", text: "1-year Compute Savings Plan covering the steady-state baseline" },
      { id: "C", text: "Dedicated Hosts" },
      { id: "D", text: "On-Demand Capacity Reservations" }
    ],
    answer: ["B"],
    explanation: "A 1-year Compute Savings Plan offers up to ~54% discount for the committed spend and applies automatically across instance families, sizes, OS, and regions. No operational risk as there is no interruption.",
    whyWrong: {
      A: "Spot can be interrupted; not suitable for steady-state production.",
      C: "Dedicated Hosts cost more and are for compliance or BYOL.",
      D: "On-Demand Capacity Reservations guarantee capacity but do not discount the price."
    },
    services: ["Savings Plans", "Amazon EC2"], tags: ["savings-plans", "steady-state", "cost"]
  },
  {
    id: "d4-4.2-07", domain: 4, task: "4.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company uses AWS Lambda and is seeing high costs from many brief invocations. They notice the functions repeatedly download a large reference file (500 MB) on every cold start. What is the BEST way to reduce this cost?",
    choices: [
      { id: "A", text: "Package the reference file inside the deployment ZIP." },
      { id: "B", text: "Use Lambda Layers or the Lambda /tmp space (for cached downloads between warm invocations) or mount an EFS volume." },
      { id: "C", text: "Increase the Lambda timeout." },
      { id: "D", text: "Increase reserved concurrency." }
    ],
    answer: ["B"],
    explanation: "Warm Lambda execution environments reuse /tmp across invocations. Downloading the file once per warm environment avoids downloading it every time. For very large files, EFS mount removes the size limit.",
    whyWrong: {
      A: "Lambda deployment ZIPs are limited to 50 MB compressed, 250 MB unzipped.",
      C: "A longer timeout does not affect how often the file is downloaded.",
      D: "Reserved concurrency affects scale, not download frequency."
    },
    services: ["AWS Lambda", "Amazon EFS"], tags: ["lambda", "init-optimization", "tmp"]
  },
  {
    id: "d4-4.2-08", domain: 4, task: "4.2", skills: [], type: "multi", difficulty: "hard", source: "generated",
    stem: "A company uses a large Redshift cluster 24 hours a day for analytics. The cluster is idle from 10 PM to 6 AM. Which TWO actions reduce cost without impacting analyst hours? (Select TWO.)",
    choices: [
      { id: "A", text: "Pause the Redshift cluster during idle hours using Amazon Redshift scheduled pause and resume." },
      { id: "B", text: "Purchase Reserved Node pricing for the number of nodes needed during analyst hours." },
      { id: "C", text: "Migrate all data to Amazon DynamoDB." },
      { id: "D", text: "Delete the cluster every night and recreate it in the morning." },
      { id: "E", text: "Enable Redshift automatic WLM." }
    ],
    answer: ["A", "B"],
    explanation: "Pausing stops node charges during idle periods. Reserved Nodes give up to 75% discount for the committed capacity during operating hours.",
    whyWrong: {
      C: "DynamoDB is not an OLAP warehouse and would require a full re-architecture.",
      D: "Re-creating deletes data unless it is backed up externally, adding operational risk.",
      E: "Automatic WLM optimizes concurrency and queue management; it does not reduce node costs."
    },
    services: ["Amazon Redshift"], tags: ["redshift", "reserved-nodes", "pause-resume"]
  },
  /* ── Task 4.3 continued ─────────────────────────────────────── */
  {
    id: "d4-4.3-04", domain: 4, task: "4.3", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company has a DynamoDB table where only 5% of items are accessed after 90 days. The table has a TTL attribute and those old items are deleted automatically. The team wants additional storage cost reduction on items that are accessed rarely but must be retained. What should they do?",
    choices: [
      { id: "A", text: "Change the table class from DynamoDB Standard to DynamoDB Standard-IA (Infrequent Access)." },
      { id: "B", text: "Export the table to S3 and delete the DynamoDB table." },
      { id: "C", text: "Enable DynamoDB Streams." },
      { id: "D", text: "Increase the provisioned WCU." }
    ],
    answer: ["A"],
    explanation: "DynamoDB Standard-IA has a lower storage cost per GB (about half of Standard) but higher read and write request costs. It suits tables where storage dominates over request cost.",
    whyWrong: {
      B: "Deleting the table removes read/write access, which the question says items must be retained with access.",
      C: "DynamoDB Streams is a change data capture feature, not a cost optimization.",
      D: "More WCU increases cost."
    },
    services: ["Amazon DynamoDB"], tags: ["dynamodb-ia", "storage-class", "cost"]
  },
  {
    id: "d4-4.3-05", domain: 4, task: "4.3", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company runs Amazon ElastiCache for Redis to cache database queries. The cache nodes are overprovisioned with less than 20% memory used. What is the BEST way to reduce cost without changing the caching strategy?",
    choices: [
      { id: "A", text: "Right-size the nodes to a smaller node type that fits the working set." },
      { id: "B", text: "Increase the number of nodes." },
      { id: "C", text: "Migrate to Amazon ElastiCache for Memcached." },
      { id: "D", text: "Enable Reserved Node pricing only." }
    ],
    answer: ["A"],
    explanation: "Moving to a smaller node type that covers the working set directly reduces the hourly node cost. After right-sizing, Reserved Nodes can further reduce cost.",
    whyWrong: {
      B: "Adding nodes increases cost.",
      C: "Memcached lacks features like persistence and pub/sub; migration may not be appropriate.",
      D: "Reserved pricing is cheaper but applied to the current overprovisioned size; right-sizing first is the bigger saving."
    },
    services: ["Amazon ElastiCache"], tags: ["elasticache", "right-sizing", "cost"]
  },
  /* ── Task 4.4 continued ─────────────────────────────────────── */
  {
    id: "d4-4.4-04", domain: 4, task: "4.4", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company has 10 VPCs each with a NAT gateway. All VPCs serve different application teams and each NAT gateway is used only about 2 hours per day. What architecture change reduces the hourly NAT Gateway charges?",
    choices: [
      { id: "A", text: "Delete all NAT gateways and let all instances use public IPs." },
      { id: "B", text: "Centralize outbound internet access through a single shared VPC with one NAT gateway connected via Transit Gateway." },
      { id: "C", text: "Move all applications to public subnets." },
      { id: "D", text: "Increase NAT gateway bandwidth." }
    ],
    answer: ["B"],
    explanation: "NAT gateways charge hourly per gateway. Consolidating to one NAT gateway in a shared egress VPC accessed via Transit Gateway reduces 10 hourly charges to 1 (plus Transit Gateway attachment costs, which are typically less).",
    whyWrong: {
      A: "Public IPs reduce security and expose instances directly to the internet.",
      C: "Public subnets require Elastic IPs and reduce network isolation.",
      D: "NAT gateway bandwidth scales automatically; there is no bandwidth setting."
    },
    services: ["NAT Gateway", "AWS Transit Gateway"], tags: ["nat-gateway", "centralized-egress", "cost"]
  },
  {
    id: "d4-4.4-05", domain: 4, task: "4.4", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A company has two VPCs in the same Region that frequently exchange large amounts of data. They currently route data through a Transit Gateway. The data transfer bill is high. What is a cheaper alternative?",
    choices: [
      { id: "A", text: "VPC peering, which has no data processing charge and lower data transfer costs for same-Region traffic." },
      { id: "B", text: "AWS Direct Connect between the two VPCs." },
      { id: "C", text: "An internet-facing Application Load Balancer." },
      { id: "D", text: "AWS Site-to-Site VPN between the VPCs." }
    ],
    answer: ["A"],
    explanation: "VPC peering in the same Region has no data processing charge and no hourly gateway charge, unlike Transit Gateway which charges per GB processed and per attachment hour.",
    whyWrong: {
      B: "Direct Connect is for on-premises connectivity, not VPC-to-VPC in the same Region.",
      C: "Internet-facing ALB routes external traffic; it is not for VPC-to-VPC communication.",
      D: "Site-to-Site VPN is for on-premises to AWS; applying it between two VPCs is not standard."
    },
    services: ["Amazon VPC"], tags: ["vpc-peering", "transit-gateway", "cost"]
  },
  {
    id: "d4-4.4-06", domain: 4, task: "4.4", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company serves a large SaaS application and pays thousands of dollars per month in EC2 internet data transfer charges. Most traffic is responses to users in the same country. Which AWS service and feature can materially reduce these charges?",
    choices: [
      { id: "A", text: "Amazon CloudFront, which transfers data from origin to edge PoP at no charge, then charges lower CloudFront egress rates to end users." },
      { id: "B", text: "AWS PrivateLink" },
      { id: "C", text: "An additional Elastic IP" },
      { id: "D", text: "AWS Direct Connect to end users" }
    ],
    answer: ["A"],
    explanation: "Data transfer from EC2 (or ALB) to CloudFront origin is free. CloudFront's egress pricing is lower than EC2 internet egress, and cached responses reduce origin traffic entirely.",
    whyWrong: {
      B: "PrivateLink is for private service connectivity within AWS.",
      C: "More Elastic IPs do not reduce data transfer charges.",
      D: "Direct Connect connects your data center to AWS; end users do not use it."
    },
    services: ["Amazon CloudFront"], tags: ["cloudfront", "data-transfer", "egress-cost"]
  },
  {
    id: "d4-4.4-07", domain: 4, task: "4.4", skills: [], type: "multi", difficulty: "hard", source: "generated",
    stem: "A company wants to understand and reduce its AWS bill. They have no cost visibility and no budget alerts. Which TWO actions should they take first? (Select TWO.)",
    choices: [
      { id: "A", text: "Enable AWS Cost Explorer to analyze historical spend and forecast future costs by service, tag, and region." },
      { id: "B", text: "Create an AWS Budget with cost and usage thresholds to alert via SNS when spending exceeds the threshold." },
      { id: "C", text: "Delete all existing resources." },
      { id: "D", text: "Move all accounts to a new Organization." },
      { id: "E", text: "Disable CloudWatch metrics to reduce monitoring cost." }
    ],
    answer: ["A", "B"],
    explanation: "Cost Explorer provides visibility into where money is being spent. Budgets send proactive alerts before overspending occurs. Both are foundational cost management steps.",
    whyWrong: {
      C: "Deleting resources disrupts the business.",
      D: "Moving accounts does not automatically reduce spending.",
      E: "CloudWatch basic metrics are free; disabling them removes observability."
    },
    services: ["AWS Cost Explorer", "AWS Budgets"], tags: ["cost-explorer", "budgets", "visibility"]
  },
  {
    id: "d4-4.4-08", domain: 4, task: "4.4", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company in Australia streams 50 TB per month of video content from Amazon S3 to end users in Australia and Asia. What is the CHEAPEST way to reduce data transfer out charges?",
    choices: [
      { id: "A", text: "Use Amazon CloudFront with a price class that includes Australia and Asia edge locations." },
      { id: "B", text: "Move the S3 bucket to us-east-1 where S3 is cheaper." },
      { id: "C", text: "Use S3 Transfer Acceleration." },
      { id: "D", text: "Encrypt the objects to make them smaller." }
    ],
    answer: ["A"],
    explanation: "S3 to CloudFront origin transfer is free. CloudFront's per-GB rate to users in Australia and Asia is lower than S3 direct internet egress, and cached objects reduce total bytes served.",
    whyWrong: {
      B: "Transfer pricing to end users is based on egress Region and destination; moving to us-east-1 would increase latency and may not reduce cost.",
      C: "Transfer Acceleration is for uploads, not downloads to end users.",
      D: "Encryption does not compress objects."
    },
    services: ["Amazon CloudFront", "Amazon S3"], tags: ["cloudfront", "egress-cost", "video"]
  }
);
