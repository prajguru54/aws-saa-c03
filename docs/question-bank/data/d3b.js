window.QB = window.QB || [];
window.QB.push(
  /* ── Task 3.1 continued ─────────────────────────────────────── */
  {
    id: "d3-3.1-04", domain: 3, task: "3.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A media company stores master video files (100 GB–1 TB each) in Amazon S3. Files are uploaded once and rarely accessed after 90 days. The company wants high throughput for read operations during the first 90 days, and low storage cost afterward. Which design is BEST?",
    choices: [
      { id: "A", text: "Store all files in S3 Standard permanently." },
      { id: "B", text: "Use an S3 Lifecycle rule to transition objects to S3 Standard-IA after 30 days and S3 Glacier Flexible Retrieval after 90 days." },
      { id: "C", text: "Store in S3 One Zone-IA from the start." },
      { id: "D", text: "Use S3 Intelligent-Tiering with a minimum object size below 128 KB." }
    ],
    answer: ["B"],
    explanation: "Standard gives full throughput for the active period. After 30 days IA reduces cost; after 90 days Glacier provides the cheapest storage for infrequently accessed archives.",
    whyWrong: {
      A: "Standard is expensive for objects that are almost never accessed after 90 days.",
      C: "One Zone-IA stores data in a single AZ (lower resilience) and still charges retrieval fees.",
      D: "Intelligent-Tiering has a minimum size of 128 KB; large videos qualify, but it won't always pick the cheapest tier at 90 days vs. a manual lifecycle."
    },
    services: ["Amazon S3"], tags: ["lifecycle", "storage-classes"]
  },
  {
    id: "d3-3.1-05", domain: 3, task: "3.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A database on EC2 needs consistent performance and stores its data on EBS. The I/O pattern is sequential large reads and writes (256 KB blocks). The volume will be 10 TB. Which EBS type offers the highest throughput at the lowest cost?",
    choices: [
      { id: "A", text: "gp3 SSD" },
      { id: "B", text: "io2 SSD" },
      { id: "C", text: "st1 Throughput Optimized HDD" },
      { id: "D", text: "sc1 Cold HDD" }
    ],
    answer: ["C"],
    explanation: "st1 (Throughput Optimized HDD) is designed for large sequential workloads like data warehouses and log processing. At its price point it delivers far more throughput per dollar than SSDs for sequential I/O.",
    whyWrong: {
      A: "gp3 is a general SSD; it costs more per GB and is optimized for random I/O.",
      B: "io2 is the most expensive option, designed for high random IOPS.",
      D: "sc1 (Cold HDD) is for infrequently accessed sequential data with even lower throughput."
    },
    services: ["Amazon EBS"], tags: ["ebs", "throughput-optimized", "sequential-io"]
  },
  {
    id: "d3-3.1-06", domain: 3, task: "3.1", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A research team wants to share a 50 TB file system among 500 EC2 Linux instances running across three AZs. They need POSIX semantics, file locking, and reads from memory when possible. Which service meets all requirements?",
    choices: [
      { id: "A", text: "Amazon EBS Multi-Attach io2" },
      { id: "B", text: "Amazon EFS using Elastic throughput with the default storage class" },
      { id: "C", text: "An NFS server on a single EC2 instance" },
      { id: "D", text: "Amazon S3 with the POSIX access pattern library" }
    ],
    answer: ["B"],
    explanation: "EFS is a fully managed NFS file system that supports POSIX semantics and file locking, scales elastically, stores data across multiple AZs, and can be mounted by thousands of instances.",
    whyWrong: {
      A: "Multi-Attach io2 is limited to 16 instances, same AZ, and requires a cluster-aware file system.",
      C: "A single NFS server is a single point of failure at 50 TB scale.",
      D: "S3 is object storage and does not natively support POSIX file locking."
    },
    services: ["Amazon EFS"], tags: ["efs", "shared-storage", "posix"]
  },
  {
    id: "d3-3.1-07", domain: 3, task: "3.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company migrates from on-premises to AWS. Its Windows applications use SMB file shares. After migration, those applications need the same SMB access to shared files. Which service is the BEST fit?",
    choices: [
      { id: "A", text: "Amazon EFS" },
      { id: "B", text: "Amazon FSx for Windows File Server" },
      { id: "C", text: "Amazon S3 with an SMB adapter" },
      { id: "D", text: "EBS Multi-Attach" }
    ],
    answer: ["B"],
    explanation: "FSx for Windows File Server is a fully managed Windows-native file system with native SMB and NTFS, Active Directory integration, and DFS namespaces.",
    whyWrong: {
      A: "EFS is NFS-based and not suitable for Windows SMB workloads.",
      C: "S3 is object storage; there is no native SMB adapter from AWS.",
      D: "EBS Multi-Attach is block storage with strict instance and AZ limits."
    },
    services: ["Amazon FSx for Windows"], tags: ["fsx", "smb", "windows"]
  },
  /* ── Task 3.2 continued ─────────────────────────────────────── */
  {
    id: "d3-3.2-04", domain: 3, task: "3.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "An application runs on 20 EC2 instances. Each instance needs to access a shared Amazon EFS volume. The company notices high network costs between EFS and the EC2 instances. What should be done to minimize latency and cost?",
    choices: [
      { id: "A", text: "Use S3 as the backend instead of EFS." },
      { id: "B", text: "Mount EFS using the EFS mount helper and enable the EFS client's read caching (Max I/O mode)." },
      { id: "C", text: "Mount the EFS volume in the same AZ as the EC2 instances using an EFS mount target in that AZ." },
      { id: "D", text: "Use NFS over the internet." }
    ],
    answer: ["C"],
    explanation: "Mounting EFS using the mount target in the same AZ as the EC2 instances eliminates cross-AZ data transfer charges. Data transfer within the same AZ is free.",
    whyWrong: {
      A: "Switching to S3 requires rewriting the application.",
      B: "Max I/O mode is for high-parallelism workloads and does not reduce costs.",
      D: "NFS over the internet is insecure and incurs internet data transfer charges."
    },
    services: ["Amazon EFS", "Amazon EC2"], tags: ["efs", "cross-az-cost", "mount-target"]
  },
  {
    id: "d3-3.2-05", domain: 3, task: "3.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company needs to run a containerized microservices application on AWS with no server management, automatic scaling, and the ability to run hundreds of containers. Which compute platform is the BEST fit?",
    choices: [
      { id: "A", text: "Amazon EC2 with manual Docker installation" },
      { id: "B", text: "Amazon ECS on AWS Fargate" },
      { id: "C", text: "AWS Lambda with 15-minute timeout" },
      { id: "D", text: "Amazon Lightsail" }
    ],
    answer: ["B"],
    explanation: "ECS on Fargate runs containers without managing EC2 instances. It scales at the task level and you pay only for the vCPU and memory used by tasks.",
    whyWrong: {
      A: "Manual EC2 requires patching, scaling, and OS management.",
      C: "Lambda has a 15-minute limit and cold starts; it's not ideal for persistent containerized services.",
      D: "Lightsail is a simplified VPS product, not a container orchestration platform."
    },
    services: ["Amazon ECS", "AWS Fargate"], tags: ["fargate", "serverless-containers"]
  },
  {
    id: "d3-3.2-06", domain: 3, task: "3.2", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A batch job reads 10 TB of data from S3 every night and must finish in under 2 hours. It is currently running on a single on-demand EC2 instance and taking 6 hours. The team wants to parallelize it without managing infrastructure. Which approach is MOST effective?",
    choices: [
      { id: "A", text: "Move to a larger single instance type." },
      { id: "B", text: "Use AWS Batch with an array job and managed compute environment using Spot Instances, parallelizing across many nodes." },
      { id: "C", text: "Move the job to Lambda with a 15-minute limit." },
      { id: "D", text: "Schedule multiple sequential runs of the existing job." }
    ],
    answer: ["B"],
    explanation: "AWS Batch manages provisioning and scaling. Array jobs run many parallel tasks. Spot Instances reduce cost. This parallelizes the work across hundreds of nodes automatically.",
    whyWrong: {
      A: "A larger instance is still a single node and helps only modestly.",
      C: "Lambda's 15-minute limit is insufficient for a job reading 10 TB.",
      D: "Sequential runs of the same job do not reduce wall-clock time."
    },
    services: ["AWS Batch", "Amazon EC2 Spot"], tags: ["batch", "parallel", "hpc"]
  },
  {
    id: "d3-3.2-07", domain: 3, task: "3.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company wants to run web application containers that need persistent file access shared between containers in the same task. The application runs on Amazon ECS with Fargate. Which volume type is correct?",
    choices: [
      { id: "A", text: "Amazon EBS volume" },
      { id: "B", text: "Amazon EFS volume mounted into the ECS task definition" },
      { id: "C", text: "EC2 instance store" },
      { id: "D", text: "ECS local ephemeral storage only" }
    ],
    answer: ["B"],
    explanation: "EFS can be mounted into ECS Fargate tasks and persists beyond the task lifecycle. All containers in the task can share the same mount path.",
    whyWrong: {
      A: "EBS volumes can now be used with Fargate but are single-container; sharing requires EFS.",
      C: "Instance store does not exist for Fargate; it is an EC2 concept.",
      D: "Ephemeral storage is lost when the task stops."
    },
    services: ["Amazon ECS", "Amazon EFS"], tags: ["ecs", "fargate", "persistent-storage"]
  },
  /* ── Task 3.3 continued ─────────────────────────────────────── */
  {
    id: "d3-3.3-04", domain: 3, task: "3.3", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company migrates a SQL Server workload to AWS. The application uses SQL Server-specific features (SQL Agent, Always On, linked servers). What is the BEST managed AWS database option?",
    choices: [
      { id: "A", text: "Amazon RDS for SQL Server" },
      { id: "B", text: "Amazon Aurora PostgreSQL" },
      { id: "C", text: "Amazon DynamoDB" },
      { id: "D", text: "Amazon Redshift" }
    ],
    answer: ["A"],
    explanation: "RDS for SQL Server is a managed engine that retains SQL Server-native features including SQL Server Agent, Always On Availability Groups, and linked servers.",
    whyWrong: {
      B: "Aurora PostgreSQL is not SQL Server-compatible.",
      C: "DynamoDB is a NoSQL key-value store.",
      D: "Redshift is an OLAP data warehouse."
    },
    services: ["Amazon RDS"], tags: ["rds", "sql-server", "migration"]
  },
  {
    id: "d3-3.3-05", domain: 3, task: "3.3", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company needs an OLAP database that can analyze petabytes of structured data with complex SQL queries involving many joins and aggregations. It is queried by 50 analysts. Which service is the BEST fit?",
    choices: [
      { id: "A", text: "Amazon DynamoDB" },
      { id: "B", text: "Amazon Redshift" },
      { id: "C", text: "Amazon RDS for MySQL" },
      { id: "D", text: "Amazon ElastiCache" }
    ],
    answer: ["B"],
    explanation: "Redshift is a columnar MPP data warehouse designed for complex analytical queries at petabyte scale. It integrates with S3 (Redshift Spectrum) for data lake queries.",
    whyWrong: {
      A: "DynamoDB is a key-value NoSQL database, not suited for multi-join analytics.",
      C: "RDS MySQL is a row-store OLTP database; it cannot efficiently join petabytes.",
      D: "ElastiCache is an in-memory cache."
    },
    services: ["Amazon Redshift"], tags: ["redshift", "olap", "data-warehouse"]
  },
  {
    id: "d3-3.3-06", domain: 3, task: "3.3", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A DynamoDB table is experiencing hot partition issues because almost all reads hit items with the same partition key. How should this be resolved?",
    choices: [
      { id: "A", text: "Switch to on-demand capacity." },
      { id: "B", text: "Use DynamoDB Accelerator (DAX) to cache hot items in front of DynamoDB." },
      { id: "C", text: "Increase the table's provisioned WCU." },
      { id: "D", text: "Delete and re-create the table with the same partition key." }
    ],
    answer: ["B"],
    explanation: "DAX is a fully managed in-memory cache for DynamoDB that serves repeated reads in microseconds, offloading the hot partition and reducing DynamoDB read cost.",
    whyWrong: {
      A: "On-demand scales overall, but a hot partition still hits physical limits within the partition.",
      C: "More WCU helps writes; the issue is a read hot partition.",
      D: "Re-creating with the same schema will reproduce the same hot-partition issue."
    },
    services: ["Amazon DynamoDB", "DAX"], tags: ["dax", "hot-partition", "caching"]
  },
  {
    id: "d3-3.3-07", domain: 3, task: "3.3", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A startup needs a relational database for a new OLTP application. Traffic is minimal now but could grow 10x in a year. The team wants automatic scaling of compute and storage without manual intervention. Which option is BEST?",
    choices: [
      { id: "A", text: "Amazon Aurora Serverless v2" },
      { id: "B", text: "Amazon RDS for MySQL with a large instance class" },
      { id: "C", text: "Amazon DynamoDB" },
      { id: "D", text: "SQLite on an EC2 t3.micro" }
    ],
    answer: ["A"],
    explanation: "Aurora Serverless v2 scales capacity (ACUs) up and down within seconds to match load. Storage grows automatically. It is relational and MySQL/PostgreSQL compatible.",
    whyWrong: {
      B: "A fixed large instance is wasteful at low traffic and needs manual resizing.",
      C: "DynamoDB is NoSQL; moving a relational workload needs redesign.",
      D: "SQLite on a single EC2 is not scalable or highly available."
    },
    services: ["Amazon Aurora Serverless"], tags: ["aurora-serverless", "relational", "auto-scaling"]
  },
  {
    id: "d3-3.3-08", domain: 3, task: "3.3", skills: [], type: "multi", difficulty: "hard", source: "generated",
    stem: "A company uses Amazon RDS Aurora MySQL. During a failure drill, they find that failover to the read replica takes more than 5 minutes. Which TWO changes reduce the failover time? (Select TWO.)",
    choices: [
      { id: "A", text: "Add at least one Aurora replica in a second AZ (the failover target is a replica, not a new instance)." },
      { id: "B", text: "Use the Aurora cluster endpoint and reader endpoint, so the application does not need to change DNS after failover." },
      { id: "C", text: "Increase the instance class of the primary to ml.g4dn." },
      { id: "D", text: "Take more frequent manual snapshots." },
      { id: "E", text: "Enable Enhanced Monitoring." }
    ],
    answer: ["A", "B"],
    explanation: "Aurora promotes an existing in-cluster replica to primary in typically under 30 seconds. Using the cluster endpoint means DNS switches automatically; applications do not need to reconnect to a new hostname.",
    whyWrong: {
      C: "ml.g4dn is an ML instance type, not an Aurora option.",
      D: "Snapshots improve RPO, not failover time.",
      E: "Enhanced Monitoring provides OS metrics; it does not affect failover."
    },
    services: ["Amazon Aurora"], tags: ["aurora", "failover", "replica"]
  },
  /* ── Task 3.4 continued ─────────────────────────────────────── */
  {
    id: "d3-3.4-04", domain: 3, task: "3.4", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company needs to route users to the nearest AWS Region using DNS, and failover to another Region if the primary fails a health check. Users must always go to the nearest healthy endpoint. Which Route 53 routing policy is BEST?",
    choices: [
      { id: "A", text: "Simple routing" },
      { id: "B", text: "Latency-based routing with health checks" },
      { id: "C", text: "Geolocation routing" },
      { id: "D", text: "Weighted routing" }
    ],
    answer: ["B"],
    explanation: "Latency routing returns the record with the lowest measured latency to the user (usually the nearest Region). Health checks remove failed endpoints from the answer set.",
    whyWrong: {
      A: "Simple routing returns all values or a random record, no latency or health consideration.",
      C: "Geolocation routes by user geography boundaries (country/continent), not measured latency.",
      D: "Weighted routing splits traffic by proportion, not by measured latency."
    },
    services: ["Amazon Route 53"], tags: ["latency-routing", "failover"]
  },
  {
    id: "d3-3.4-05", domain: 3, task: "3.4", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company has an Application Load Balancer in a VPC. The ALB's access logs show extremely high request counts from a few IP addresses. Which service blocks these IPs at the edge before the traffic reaches the ALB?",
    choices: [
      { id: "A", text: "Amazon GuardDuty" },
      { id: "B", text: "AWS WAF with a rate-based rule and an IP match rule attached to the ALB" },
      { id: "C", text: "Amazon Inspector" },
      { id: "D", text: "VPC Flow Logs" }
    ],
    answer: ["B"],
    explanation: "WAF inspects HTTP requests and can block by IP address (IPSet) or rate-based rules before the request reaches target groups.",
    whyWrong: {
      A: "GuardDuty detects threats; it does not block traffic.",
      C: "Inspector scans for software vulnerabilities.",
      D: "Flow Logs capture network traffic metadata for analysis; they do not block."
    },
    services: ["AWS WAF"], tags: ["waf", "rate-limiting", "ip-blocking"]
  },
  {
    id: "d3-3.4-06", domain: 3, task: "3.4", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "An IoT fleet uploads 1 KB telemetry packets from 500,000 devices per second to an endpoint. Each device has a static IP. The company needs an endpoint with consistent performance, no cold starts, and UDP support. Which service is BEST?",
    choices: [
      { id: "A", text: "Amazon API Gateway HTTP API" },
      { id: "B", text: "AWS Global Accelerator with Network Load Balancer targets" },
      { id: "C", text: "Amazon CloudFront" },
      { id: "D", text: "Application Load Balancer" }
    ],
    answer: ["B"],
    explanation: "Global Accelerator provides static anycast IPs and routes TCP/UDP traffic to the nearest healthy NLB endpoint over the AWS backbone. NLBs handle high packet rates efficiently.",
    whyWrong: {
      A: "API Gateway HTTP API supports HTTP only, not UDP.",
      C: "CloudFront supports HTTP(S); it does not natively support UDP.",
      D: "ALB supports HTTP only, not UDP."
    },
    services: ["AWS Global Accelerator", "Elastic Load Balancing"], tags: ["global-accelerator", "udp", "nlb"]
  },
  /* ── Task 3.5 continued ─────────────────────────────────────── */
  {
    id: "d3-3.5-04", domain: 3, task: "3.5", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company ingests data from 500 sources into a central data lake in Amazon S3. Each source has a different format and structure. The company wants to run ETL jobs to normalize data with minimal code and auto-generated schemas. Which service is BEST?",
    choices: [
      { id: "A", text: "Amazon EMR with hand-written Spark jobs" },
      { id: "B", text: "AWS Glue with the Glue Data Catalog and Glue Studio visual ETL" },
      { id: "C", text: "Amazon Kinesis Data Streams" },
      { id: "D", text: "AWS Lambda polling S3 every hour" }
    ],
    answer: ["B"],
    explanation: "AWS Glue crawlers infer schemas and populate the Data Catalog. Glue ETL jobs transform data server-lessly. Glue Studio provides a visual interface for building pipelines.",
    whyWrong: {
      A: "Hand-written Spark on EMR requires cluster management and coding effort.",
      C: "Kinesis ingests streaming data; it is not an ETL tool.",
      D: "Lambda is too limited (memory, time) for heavy ETL workloads."
    },
    services: ["AWS Glue"], tags: ["glue", "etl", "data-catalog"]
  },
  {
    id: "d3-3.5-05", domain: 3, task: "3.5", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company collects clickstream events (500 MB/s) and needs real-time analytics with SQL queries over a 5-minute sliding window. Which managed service handles this?",
    choices: [
      { id: "A", text: "Amazon Redshift" },
      { id: "B", text: "Amazon Kinesis Data Analytics (Managed Service for Apache Flink)" },
      { id: "C", text: "Amazon Athena" },
      { id: "D", text: "Amazon RDS" }
    ],
    answer: ["B"],
    explanation: "Managed Service for Apache Flink runs continuous SQL or Java/Python queries on streaming data with windowing, aggregation, and joins in real time.",
    whyWrong: {
      A: "Redshift is a batch data warehouse, not a real-time streaming engine.",
      C: "Athena queries data at rest in S3; it does not run windowed stream queries.",
      D: "RDS is a row-store OLTP database."
    },
    services: ["Amazon Kinesis"], tags: ["kinesis-analytics", "flink", "streaming-sql"]
  },
  {
    id: "d3-3.5-06", domain: 3, task: "3.5", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A company wants to migrate 500 TB of data from an on-premises NAS to Amazon S3 within 2 weeks over a 100 Mbps internet link. The link is fully utilized. Which migration method is MOST appropriate?",
    choices: [
      { id: "A", text: "Upload data directly with AWS CLI S3 sync over the existing link." },
      { id: "B", text: "Use AWS Snowball Edge devices to physically ship the data to AWS." },
      { id: "C", text: "Set up a Direct Connect link (provisioning takes 4–12 weeks)." },
      { id: "D", text: "Compress all data and upload over the link at night." }
    ],
    answer: ["B"],
    explanation: "100 Mbps sustained would take roughly 500 days to transfer 500 TB. Snowball Edge devices hold up to 80 TB each, so 7 devices can carry the data physically within days.",
    whyWrong: {
      A: "The math does not work: 100 Mbps ≈ 1 TB/day, so 500 days for 500 TB.",
      C: "Direct Connect takes too long to provision.",
      D: "Compression helps marginally but the bandwidth bottleneck remains."
    },
    services: ["AWS Snowball"], tags: ["snowball", "data-migration", "bandwidth"]
  },
  {
    id: "d3-3.5-07", domain: 3, task: "3.5", skills: [], type: "multi", difficulty: "hard", source: "generated",
    stem: "A company wants to analyze data stored in Amazon S3 using SQL without loading it into a database. They want to query across multiple data formats (JSON, CSV, Parquet) and join them. Which TWO services support this? (Select TWO.)",
    choices: [
      { id: "A", text: "Amazon Athena, which queries S3 data in place using ANSI SQL" },
      { id: "B", text: "Amazon Redshift Spectrum, which extends Redshift queries to S3 data via external tables" },
      { id: "C", text: "Amazon DynamoDB" },
      { id: "D", text: "Amazon RDS" },
      { id: "E", text: "AWS Snowball" }
    ],
    answer: ["A", "B"],
    explanation: "Athena queries S3 directly with no loading. Redshift Spectrum joins data warehouse tables with S3 external tables in a single query.",
    whyWrong: {
      C: "DynamoDB requires loading data and uses key-value access patterns.",
      D: "RDS requires importing data.",
      E: "Snowball is a data transfer appliance."
    },
    services: ["Amazon Athena", "Amazon Redshift"], tags: ["athena", "redshift-spectrum", "s3-query"]
  }
);
