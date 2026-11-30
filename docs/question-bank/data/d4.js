window.QB = window.QB || [];
window.QB.push(
  {
    id: "d4-4.1-01", domain: 4, task: "4.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "An S3 bucket holds logs whose access pattern is unknown and changes over time. The company wants to minimize storage cost without retrieval fees or operational work. Which storage class is the BEST fit?",
    choices: [
      { id: "A", text: "S3 Standard" },
      { id: "B", text: "S3 Intelligent-Tiering" },
      { id: "C", text: "S3 Glacier Deep Archive" },
      { id: "D", text: "S3 One Zone-IA" }
    ],
    answer: ["B"],
    explanation: "Intelligent-Tiering moves objects between access tiers automatically based on usage, with no retrieval charges, for a small monitoring fee per object.",
    whyWrong: {
      A: "Standard has the highest storage price for infrequently accessed data.",
      C: "Deep Archive has long retrieval times and fees, unsuitable for unknown access.",
      D: "One-Zone IA has retrieval fees and lower resilience."
    },
    services: ["Amazon S3"], tags: ["storage-classes", "intelligent-tiering"]
  },
  {
    id: "d4-4.1-02", domain: 4, task: "4.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "Compliance data must be retained for 10 years, is accessed once a year, and can be retrieved within 12 hours. The goal is the LOWEST storage cost. Which approach is BEST?",
    choices: [
      { id: "A", text: "Store in S3 Standard permanently." },
      { id: "B", text: "Use an S3 Lifecycle rule to transition objects to S3 Glacier Deep Archive." },
      { id: "C", text: "Keep the data on EBS gp3 volumes." },
      { id: "D", text: "Store in S3 Glacier Instant Retrieval." }
    ],
    answer: ["B"],
    explanation: "Deep Archive is the cheapest S3 class and has standard retrieval within 12 hours, matching rare access and a 12-hour tolerance.",
    whyWrong: {
      A: "Far more expensive for cold data.",
      C: "EBS costs more and is block storage attached to an instance.",
      D: "Instant Retrieval costs more than Deep Archive and its speed is not needed."
    },
    services: ["Amazon S3", "S3 Glacier"], tags: ["lifecycle", "glacier-deep-archive"]
  },
  {
    id: "d4-4.1-03", domain: 4, task: "4.1", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A company has hundreds of unattached Amazon EBS volumes and old snapshots after decommissioning projects. Which action reduces cost with the LEAST risk?",
    choices: [
      { id: "A", text: "Identify unattached volumes and unneeded snapshots, snapshot the volumes if needed, then delete them; automate snapshot retention with Amazon Data Lifecycle Manager." },
      { id: "B", text: "Convert all volumes to io2." },
      { id: "C", text: "Copy all snapshots to another Region." },
      { id: "D", text: "Do nothing; unattached volumes are free." }
    ],
    answer: ["A"],
    explanation: "Unattached volumes and snapshots keep incurring charges. Data Lifecycle Manager policies create and expire snapshots on a schedule.",
    whyWrong: {
      B: "io2 costs more.",
      C: "This increases cost.",
      D: "EBS volumes are billed whether attached or not."
    },
    services: ["Amazon EBS", "Amazon Data Lifecycle Manager"], tags: ["ebs", "dlm", "cost-hygiene"]
  },
  {
    id: "d4-4.2-01", domain: 4, task: "4.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company runs a steady-state production workload on EC2 that will run continuously for the next three years on a fixed instance family in one Region. Which purchasing option is the MOST cost-effective?",
    choices: [
      { id: "A", text: "On-Demand Instances" },
      { id: "B", text: "Spot Instances" },
      { id: "C", text: "A 3-year EC2 Instance Savings Plan or Standard Reserved Instances" },
      { id: "D", text: "Dedicated Hosts on demand" }
    ],
    answer: ["C"],
    explanation: "Committing to one or three years in exchange for a significant discount (up to about 72%) suits predictable steady-state workloads.",
    whyWrong: {
      A: "On-Demand is the most expensive for steady use.",
      B: "Spot can be interrupted, which is risky for production stateful workloads.",
      D: "Dedicated Hosts are for licensing or compliance and cost more."
    },
    services: ["Amazon EC2", "Savings Plans"], tags: ["savings-plans", "reserved-instances"]
  },
  {
    id: "d4-4.2-02", domain: 4, task: "4.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company runs fault-tolerant, stateless image-rendering jobs that can be interrupted and restarted. The goal is the LOWEST compute cost. Which option is BEST?",
    choices: [
      { id: "A", text: "EC2 Spot Instances in an Auto Scaling group with multiple instance types" },
      { id: "B", text: "EC2 On-Demand Instances" },
      { id: "C", text: "EC2 Dedicated Hosts" },
      { id: "D", text: "A 3-year Standard Reserved Instance" }
    ],
    answer: ["A"],
    explanation: "Spot offers up to 90% discount over On-Demand for interruption-tolerant workloads. Diversifying instance types and AZs reduces the chance of interruption.",
    whyWrong: {
      B: "Higher price than needed.",
      C: "Highest cost.",
      D: "A long commitment is wasteful for intermittent jobs."
    },
    services: ["Amazon EC2 Spot"], tags: ["spot", "batch"]
  },
  {
    id: "d4-4.2-03", domain: 4, task: "4.2", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A company's compute spend is split between EC2, AWS Fargate and AWS Lambda, and the instance families change as the team modernizes. The company wants a commitment-based discount that applies across these services. Which option is BEST?",
    choices: [
      { id: "A", text: "Compute Savings Plans" },
      { id: "B", text: "Standard Reserved Instances" },
      { id: "C", text: "EC2 Instance Savings Plans" },
      { id: "D", text: "Spot Fleet" }
    ],
    answer: ["A"],
    explanation: "Compute Savings Plans apply automatically across EC2 regardless of family, size, Region, OS, and also to Fargate and Lambda usage.",
    whyWrong: {
      B: "Standard RIs are tied to a specific instance family and attributes and only cover EC2.",
      C: "Instance Savings Plans are locked to one family in a Region and do not cover Fargate/Lambda.",
      D: "Spot is a purchasing model, not a commitment discount."
    },
    services: ["Savings Plans"], tags: ["compute-savings-plans"]
  },
  {
    id: "d4-4.3-01", domain: 4, task: "4.3", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A development database is used only during business hours. The company wants to reduce Amazon RDS cost without re-architecting. Which action is MOST effective?",
    choices: [
      { id: "A", text: "Stop the DB instance outside business hours with an automated schedule." },
      { id: "B", text: "Enable Multi-AZ on the development database." },
      { id: "C", text: "Increase the instance class." },
      { id: "D", text: "Enable Provisioned IOPS." }
    ],
    answer: ["A"],
    explanation: "A stopped RDS instance does not incur instance-hour charges (storage is still billed). It can be stopped for up to seven days at a time, so schedule it with EventBridge Scheduler or Lambda.",
    whyWrong: {
      B: "Multi-AZ doubles instance cost.",
      C: "Larger instances cost more.",
      D: "Provisioned IOPS adds cost."
    },
    services: ["Amazon RDS"], tags: ["rds", "scheduling", "dev-test"]
  },
  {
    id: "d4-4.3-02", domain: 4, task: "4.3", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A table's traffic is predictable and steady, with consistent reads and writes throughout the day. The company wants the lowest DynamoDB cost. Which capacity mode is BEST?",
    choices: [
      { id: "A", text: "Provisioned capacity with auto scaling (and reserved capacity if long-term)" },
      { id: "B", text: "On-demand capacity" },
      { id: "C", text: "DynamoDB Standard-IA class with on-demand only" },
      { id: "D", text: "DAX for all requests" }
    ],
    answer: ["A"],
    explanation: "For steady predictable traffic, provisioned capacity is cheaper per request than on-demand, and reserved capacity lowers it further.",
    whyWrong: {
      B: "On-demand costs more per request and suits unpredictable traffic.",
      C: "Table class addresses storage cost, not request cost for steady traffic.",
      D: "DAX is a cache that adds cost and does not set the capacity mode."
    },
    services: ["Amazon DynamoDB"], tags: ["dynamodb", "provisioned", "cost"]
  },
  {
    id: "d4-4.3-03", domain: 4, task: "4.3", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A company with a MySQL-compatible application has highly variable, unpredictable workloads with long idle periods (development and test environments). The company wants the database to scale capacity automatically and pay for capacity only when it is in use. Which solution is BEST?",
    choices: [
      { id: "A", text: "Amazon Aurora Serverless v2" },
      { id: "B", text: "Amazon RDS Multi-AZ with a large instance class" },
      { id: "C", text: "Amazon Redshift RA3" },
      { id: "D", text: "A self-managed MySQL on EC2 Reserved Instances" }
    ],
    answer: ["A"],
    explanation: "Aurora Serverless v2 scales in fine-grained increments of Aurora Capacity Units and can scale down to a low minimum (and to 0 ACUs with auto-pause), so you pay for what the workload uses.",
    whyWrong: {
      B: "A large fixed instance is paid for continuously.",
      C: "Redshift is a data warehouse.",
      D: "Reserved capacity runs 24/7 and adds operational overhead."
    },
    services: ["Amazon Aurora Serverless"], tags: ["aurora-serverless", "variable-workload"]
  },
  {
    id: "d4-4.4-01", domain: 4, task: "4.4", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "Private-subnet EC2 instances in three Availability Zones transfer large volumes to Amazon S3 and DynamoDB through NAT gateways, resulting in high data processing charges. How can the company reduce this cost?",
    choices: [
      { id: "A", text: "Create gateway VPC endpoints for S3 and DynamoDB and update the route tables." },
      { id: "B", text: "Add more NAT gateways." },
      { id: "C", text: "Move the instances to public subnets with public IPs." },
      { id: "D", text: "Use a larger NAT instance type." }
    ],
    answer: ["A"],
    explanation: "Gateway endpoints for S3 and DynamoDB are free and keep the traffic off the NAT gateway so there are no data processing charges.",
    whyWrong: {
      B: "More NAT gateways add hourly cost.",
      C: "Reduces security and incurs public IPv4 charges.",
      D: "NAT gateways are managed and size is not selectable."
    },
    services: ["VPC Gateway Endpoint", "NAT Gateway"], tags: ["nat-gateway", "vpc-endpoint", "cost"]
  },
  {
    id: "d4-4.4-02", domain: 4, task: "4.4", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company serves a popular download site from S3 in ap-southeast-2 to users worldwide, with large data transfer out charges. Which change reduces cost and improves performance?",
    choices: [
      { id: "A", text: "Serve the content through Amazon CloudFront, which has lower data transfer rates than direct S3 internet egress and caches objects." },
      { id: "B", text: "Enable S3 Versioning." },
      { id: "C", text: "Move the files to S3 Glacier." },
      { id: "D", text: "Use more NAT gateways." }
    ],
    answer: ["A"],
    explanation: "Data transfer from S3 to CloudFront is free, CloudFront egress is generally cheaper than S3 egress, and caching reduces origin requests.",
    whyWrong: {
      B: "Versioning increases storage.",
      C: "Glacier does not support direct user downloads.",
      D: "NAT gateways are not involved."
    },
    services: ["Amazon CloudFront", "Amazon S3"], tags: ["data-transfer", "cdn", "cost"]
  },
  {
    id: "d4-4.4-03", domain: 4, task: "4.4", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A company moves 5 TB of data per day between its data center and AWS and needs consistent network performance. A Site-to-Site VPN over the internet has incurred high data transfer charges and variable latency. Which solution is BEST for the long term?",
    choices: [
      { id: "A", text: "AWS Direct Connect, which offers lower per-GB data transfer rates and consistent latency" },
      { id: "B", text: "A second Site-to-Site VPN" },
      { id: "C", text: "Send the data by email" },
      { id: "D", text: "A NAT gateway" }
    ],
    answer: ["A"],
    explanation: "Direct Connect provides a dedicated private connection, consistent latency, and lower data-transfer-out rates than internet egress. Consider a VPN as backup for resilience.",
    whyWrong: {
      B: "Still uses the internet with variable performance.",
      C: "Not a viable transport.",
      D: "NAT gateways are for outbound access from private subnets and do not link data centers."
    },
    services: ["AWS Direct Connect"], tags: ["direct-connect", "hybrid", "cost"]
  }
);
