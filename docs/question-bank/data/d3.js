window.QB = window.QB || [];
window.QB.push(
  {
    id: "d3-3.1-01", domain: 3, task: "3.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A genomics company runs an HPC workload on hundreds of EC2 instances that need a shared file system with sub-millisecond latency and hundreds of GB/s throughput, with input data stored in Amazon S3. Which solution is the BEST fit?",
    choices: [
      { id: "A", text: "Amazon EFS in General Purpose mode" },
      { id: "B", text: "Amazon FSx for Lustre linked to the S3 bucket" },
      { id: "C", text: "Amazon EBS gp3 volumes attached to each instance" },
      { id: "D", text: "Amazon S3 mounted with a FUSE client" }
    ],
    answer: ["B"],
    explanation: "FSx for Lustre is built for HPC and ML. It delivers very high throughput and IOPS with low latency, and can lazily load data from S3 and write results back.",
    whyWrong: {
      A: "EFS scales well but does not reach Lustre's HPC throughput and latency.",
      C: "EBS is not shared across hundreds of instances.",
      D: "FUSE-mounted S3 has high latency and weak POSIX semantics."
    },
    services: ["Amazon FSx for Lustre", "Amazon S3"], tags: ["hpc", "fsx", "shared-storage"]
  },
  {
    id: "d3-3.1-02", domain: 3, task: "3.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A database on Amazon EC2 needs consistent 64,000 IOPS with single-digit millisecond latency for a critical OLTP workload. Which EBS volume type is the BEST fit?",
    choices: [
      { id: "A", text: "gp3 with 3,000 baseline IOPS" },
      { id: "B", text: "st1 (Throughput Optimized HDD)" },
      { id: "C", text: "io2 Block Express (Provisioned IOPS SSD)" },
      { id: "D", text: "sc1 (Cold HDD)" }
    ],
    answer: ["C"],
    explanation: "Provisioned IOPS SSD volumes (io1/io2) are designed for latency-sensitive databases. io2 Block Express supports up to 256,000 IOPS with high durability.",
    whyWrong: {
      A: "gp3 can be provisioned up to 16,000 IOPS, below the requirement.",
      B: "st1 is for large sequential throughput, not random IOPS.",
      D: "sc1 is for infrequently accessed cold data."
    },
    services: ["Amazon EBS"], tags: ["ebs", "io2", "iops"]
  },
  {
    id: "d3-3.1-03", domain: 3, task: "3.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "Users around the world upload large video files (several GB each) to a single S3 bucket in ap-southeast-2. Uploads from distant locations are slow and fail often. Which solution improves upload performance with the LEAST change?",
    choices: [
      { id: "A", text: "Enable S3 Transfer Acceleration on the bucket and use multipart uploads through the accelerate endpoint." },
      { id: "B", text: "Create buckets in every Region and use a custom router." },
      { id: "C", text: "Switch the bucket to S3 Glacier Instant Retrieval." },
      { id: "D", text: "Increase the bucket's provisioned throughput." }
    ],
    answer: ["A"],
    explanation: "Transfer Acceleration routes uploads to the nearest CloudFront edge location and carries them over the AWS backbone. Multipart upload parallelizes and allows retrying only failed parts.",
    whyWrong: {
      B: "A custom multi-bucket router adds a lot of engineering.",
      C: "Storage class does not affect upload speed.",
      D: "S3 has no provisioned throughput setting."
    },
    services: ["Amazon S3", "S3 Transfer Acceleration"], tags: ["s3", "multipart", "transfer-acceleration"]
  },
  {
    id: "d3-3.2-01", domain: 3, task: "3.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A web application's load rises steadily every weekday at 9:00 and falls at 18:00, and also spikes unpredictably with marketing campaigns. The company wants to keep average CPU near 50% with the least manual effort. Which approach is BEST?",
    choices: [
      { id: "A", text: "Auto Scaling with a target tracking policy on average CPU utilization of 50%, optionally with scheduled actions for the daily pattern." },
      { id: "B", text: "Manually add instances before each campaign." },
      { id: "C", text: "Run enough instances for the peak all day." },
      { id: "D", text: "Use a step scaling policy with fixed instance counts only." }
    ],
    answer: ["A"],
    explanation: "Target tracking adjusts capacity automatically to hold a metric near a target, and scheduled actions pre-warm for predictable patterns.",
    whyWrong: {
      B: "Manual changes do not scale reliably and cost effort.",
      C: "Provisioning for peak all day wastes money.",
      D: "Step scaling needs hand-tuned thresholds; target tracking is simpler."
    },
    services: ["Amazon EC2 Auto Scaling"], tags: ["target-tracking", "scheduled-scaling"]
  },
  {
    id: "d3-3.2-02", domain: 3, task: "3.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A tightly coupled HPC application running on EC2 needs the lowest possible node-to-node network latency and highest packet-per-second performance. Which feature should be used?",
    choices: [
      { id: "A", text: "A spread placement group" },
      { id: "B", text: "A cluster placement group in a single Availability Zone" },
      { id: "C", text: "A partition placement group across three AZs" },
      { id: "D", text: "Instances in different Regions connected by VPC peering" }
    ],
    answer: ["B"],
    explanation: "Cluster placement groups pack instances close together within an AZ for low latency and high throughput, ideal for tightly coupled HPC.",
    whyWrong: {
      A: "Spread groups isolate instances on distinct hardware for availability, not latency.",
      C: "Partition groups suit large distributed stores such as Hadoop or Cassandra.",
      D: "Cross-Region links add significant latency."
    },
    services: ["Amazon EC2"], tags: ["placement-groups", "hpc"]
  },
  {
    id: "d3-3.2-03", domain: 3, task: "3.2", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A company runs short event-driven tasks that process uploaded files in under 2 minutes, with up to thousands of concurrent invocations and zero traffic overnight. The company wants no server management. Which compute choice is BEST?",
    choices: [
      { id: "A", text: "AWS Lambda triggered by S3 events" },
      { id: "B", text: "Amazon EC2 Reserved Instances" },
      { id: "C", text: "Amazon EKS with managed node groups" },
      { id: "D", text: "AWS Batch on On-Demand instances" }
    ],
    answer: ["A"],
    explanation: "Lambda scales per event, charges per millisecond, and has no cost when idle. A 2-minute run is well within the 15-minute limit.",
    whyWrong: {
      B: "Reserved Instances commit to constant capacity.",
      C: "Kubernetes needs cluster operations and idle node costs.",
      D: "Batch is for queued batch jobs and still runs instances."
    },
    services: ["AWS Lambda", "Amazon S3"], tags: ["lambda", "event-driven"]
  },
  {
    id: "d3-3.3-01", domain: 3, task: "3.3", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A reporting application issues heavy read queries against an Amazon RDS for MySQL primary instance, slowing down transactions. The reports can tolerate data that is a few seconds old. What is the BEST solution?",
    choices: [
      { id: "A", text: "Create one or more read replicas and direct reporting queries to them." },
      { id: "B", text: "Enable Multi-AZ and send reports to the standby." },
      { id: "C", text: "Switch the database to DynamoDB." },
      { id: "D", text: "Double the primary instance size." }
    ],
    answer: ["A"],
    explanation: "Read replicas use asynchronous replication and have their own endpoint, offloading reads from the primary.",
    whyWrong: {
      B: "In classic Multi-AZ the standby cannot serve reads.",
      C: "Re-platforming is a large change not justified by the problem.",
      D: "Vertical scaling is costly and does not separate workloads."
    },
    services: ["Amazon RDS"], tags: ["read-replica", "read-scaling"]
  },
  {
    id: "d3-3.3-02", domain: 3, task: "3.3", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A gaming leaderboard needs single-digit millisecond reads at millions of requests per second, with data refreshed from a primary relational database. Which solution is BEST?",
    choices: [
      { id: "A", text: "Amazon ElastiCache for Redis with sorted sets in front of the database" },
      { id: "B", text: "Amazon S3 with Select" },
      { id: "C", text: "Amazon Redshift" },
      { id: "D", text: "Amazon RDS with more provisioned IOPS" }
    ],
    answer: ["A"],
    explanation: "Redis keeps data in memory and offers sorted sets that natively rank scores, delivering sub-millisecond latency at very high throughput.",
    whyWrong: {
      B: "S3 is not designed for low-latency, high-frequency leaderboard reads.",
      C: "Redshift is an analytical warehouse.",
      D: "More IOPS cannot match in-memory latency."
    },
    services: ["Amazon ElastiCache"], tags: ["redis", "caching", "leaderboard"]
  },
  {
    id: "d3-3.3-03", domain: 3, task: "3.3", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "An application needs a key-value store with predictable single-digit millisecond latency at any scale, unpredictable traffic, and no capacity planning. Which solution is BEST?",
    choices: [
      { id: "A", text: "Amazon DynamoDB with on-demand capacity" },
      { id: "B", text: "Amazon RDS for PostgreSQL Multi-AZ" },
      { id: "C", text: "Amazon Redshift" },
      { id: "D", text: "Amazon Neptune" }
    ],
    answer: ["A"],
    explanation: "DynamoDB is a managed key-value/document database with consistent single-digit millisecond latency. On-demand mode scales automatically with no capacity planning.",
    whyWrong: {
      B: "RDS needs instance sizing and vertical scaling.",
      C: "Redshift is for analytics.",
      D: "Neptune is a graph database."
    },
    services: ["Amazon DynamoDB"], tags: ["dynamodb", "on-demand"]
  },
  {
    id: "d3-3.4-01", domain: 3, task: "3.4", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company serves static assets and dynamic API responses to a global audience from an ALB in ap-southeast-2. Users in Europe experience high latency. Which solution improves performance with the LEAST effort?",
    choices: [
      { id: "A", text: "Put an Amazon CloudFront distribution in front of the ALB and cache static content at edge locations." },
      { id: "B", text: "Add a second ALB in Europe without data replication." },
      { id: "C", text: "Increase the ALB idle timeout." },
      { id: "D", text: "Move to a larger instance type." }
    ],
    answer: ["A"],
    explanation: "CloudFront caches content close to users, and for dynamic content it uses the AWS backbone and persistent connections to the origin.",
    whyWrong: {
      B: "A second ALB without the application and data is not a solution.",
      C: "Timeout does not reduce latency.",
      D: "Instance size does not fix geographic distance."
    },
    services: ["Amazon CloudFront"], tags: ["cdn", "latency"]
  },
  {
    id: "d3-3.4-02", domain: 3, task: "3.4", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A company needs static anycast IP addresses to give to partners for allow-listing, and wants to route TCP/UDP traffic to the closest healthy regional endpoint over the AWS global network. Which service should be used?",
    choices: [
      { id: "A", text: "AWS Global Accelerator" },
      { id: "B", text: "Amazon CloudFront" },
      { id: "C", text: "Route 53 latency routing" },
      { id: "D", text: "AWS Direct Connect" }
    ],
    answer: ["A"],
    explanation: "Global Accelerator provides two static anycast IPs, supports TCP and UDP, and routes to the best healthy regional endpoint (ALB, NLB, EC2, Elastic IP) with fast failover.",
    whyWrong: {
      B: "CloudFront is a content cache for HTTP(S) and has changing IPs.",
      C: "DNS-based routing is subject to client caching and gives no static IPs.",
      D: "Direct Connect is a private link from on-premises."
    },
    services: ["AWS Global Accelerator"], tags: ["global-accelerator", "anycast"]
  },
  {
    id: "d3-3.4-03", domain: 3, task: "3.4", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company has 15 VPCs in one Region plus an on-premises data center connected by VPN. Any VPC must be able to communicate with any other and with on-premises, and the number of VPCs is expected to grow. What is the BEST way to design this?",
    choices: [
      { id: "A", text: "Create a full mesh of VPC peering connections." },
      { id: "B", text: "Use AWS Transit Gateway with VPC attachments and a VPN attachment." },
      { id: "C", text: "Use an internet gateway in every VPC." },
      { id: "D", text: "Use one large VPC and delete the others." }
    ],
    answer: ["B"],
    explanation: "Transit Gateway is a regional hub that connects VPCs and on-premises through one attachment each, avoiding the n(n-1)/2 peering connections, which are also non-transitive.",
    whyWrong: {
      A: "Peering is non-transitive and a mesh of 15 VPCs needs 105 connections.",
      C: "Routing over the internet is insecure and does not connect private address space.",
      D: "Consolidation is not a networking design and may violate isolation requirements."
    },
    services: ["AWS Transit Gateway", "Amazon VPC"], tags: ["transit-gateway", "hub-and-spoke"]
  },
  {
    id: "d3-3.5-01", domain: 3, task: "3.5", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "Thousands of IoT devices send telemetry that must be ingested in real time, retained for 7 days, and consumed by multiple independent applications that may replay the data. Which service is the BEST fit?",
    choices: [
      { id: "A", text: "Amazon Kinesis Data Streams" },
      { id: "B", text: "Amazon SQS standard queue" },
      { id: "C", text: "Amazon SNS" },
      { id: "D", text: "Amazon Kinesis Data Firehose with no other consumer" }
    ],
    answer: ["A"],
    explanation: "Kinesis Data Streams retains records for 24 hours to 365 days, allows many consumers to read the same records independently, and supports replay by position.",
    whyWrong: {
      B: "SQS messages are deleted once consumed and cannot be replayed by several consumers.",
      C: "SNS does not store data.",
      D: "Firehose delivers to a destination and does not support replay by multiple consumers."
    },
    services: ["Amazon Kinesis Data Streams"], tags: ["kinesis", "streaming", "replay"]
  },
  {
    id: "d3-3.5-02", domain: 3, task: "3.5", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company wants to load streaming clickstream data into Amazon S3 in Parquet format with minimal administration, buffering records every 60 seconds. Which solution meets this requirement?",
    choices: [
      { id: "A", text: "Amazon Kinesis Data Firehose with format conversion to Parquet and an S3 destination" },
      { id: "B", text: "A custom consumer application on EC2 that writes Parquet files" },
      { id: "C", text: "Amazon SQS with a Lambda function writing each message" },
      { id: "D", text: "AWS Snowball Edge" }
    ],
    answer: ["A"],
    explanation: "Firehose is a fully managed delivery service that buffers by size or time, can convert JSON to Parquet/ORC using a Glue schema, and delivers to S3.",
    whyWrong: {
      B: "Requires managing servers and code.",
      C: "One file per message is inefficient and not columnar.",
      D: "Snowball is for physical bulk transfer."
    },
    services: ["Amazon Kinesis Data Firehose", "Amazon S3"], tags: ["firehose", "parquet", "data-lake"]
  },
  {
    id: "d3-3.5-03", domain: 3, task: "3.5", skills: [], type: "multi", difficulty: "hard", source: "generated",
    stem: "A company stores CSV files in Amazon S3 and wants analysts to run ad hoc SQL queries without managing servers, at a cost that reflects only the data scanned. Which TWO actions reduce query cost and improve performance? (Select TWO.)",
    choices: [
      { id: "A", text: "Query with Amazon Athena." },
      { id: "B", text: "Convert the data to a columnar format such as Parquet and partition it by date." },
      { id: "C", text: "Load the data into a provisioned Amazon Redshift cluster for occasional queries." },
      { id: "D", text: "Store the data in many tiny uncompressed files." },
      { id: "E", text: "Use Amazon EMR with always-on core nodes." }
    ],
    answer: ["A", "B"],
    explanation: "Athena is serverless and charges per TB scanned. Columnar formats and partitioning reduce the amount of data scanned and so cost and runtime.",
    whyWrong: {
      C: "A provisioned cluster for occasional queries is costly.",
      D: "Many tiny uncompressed files slow queries and increase scan costs.",
      E: "Always-on nodes cost money when idle."
    },
    services: ["Amazon Athena", "AWS Glue"], tags: ["athena", "parquet", "partitioning"]
  }
);
