window.QB = window.QB || [];
window.QB.push(
  {
    id: "d2-2.1-01", domain: 2, task: "2.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "An order-processing system receives bursts of orders from a web tier. The processing tier is slow and occasionally fails, and orders must not be lost. The company wants to decouple the tiers so each can scale independently. Which solution is the BEST fit?",
    choices: [
      { id: "A", text: "Have the web tier call the processing tier directly over HTTP with retries." },
      { id: "B", text: "Put an Amazon SQS queue between the tiers and scale the processing Auto Scaling group on queue depth." },
      { id: "C", text: "Write orders to a file on a shared instance store volume." },
      { id: "D", text: "Use Amazon SNS to push messages to the processing instances without any queue." }
    ],
    answer: ["B"],
    explanation: "SQS buffers messages durably, absorbs bursts, and allows consumers to retry. Scaling consumers on ApproximateNumberOfMessagesVisible (or backlog per instance) matches capacity to load.",
    whyWrong: {
      A: "Tight coupling: if processing is down or slow, the web tier fails or times out.",
      C: "Instance store is ephemeral and not shared.",
      D: "SNS pushes without persistence for slow consumers; messages can be lost if the endpoint is unavailable (unless paired with SQS)."
    },
    services: ["Amazon SQS", "Amazon EC2 Auto Scaling"], tags: ["decoupling", "sqs", "queue-depth"]
  },
  {
    id: "d2-2.1-02", domain: 2, task: "2.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "When a new image is uploaded to an Amazon S3 bucket, the company must (1) generate thumbnails, (2) update a search index, and (3) notify an auditing system. Each action is performed by a different team's service, and more subscribers will be added later. Which design is the MOST loosely coupled?",
    choices: [
      { id: "A", text: "Send S3 event notifications to an Amazon SNS topic and subscribe an SQS queue for each consumer." },
      { id: "B", text: "Have one Lambda function perform all three actions sequentially." },
      { id: "C", text: "Have an EC2 instance poll the bucket every minute and call each service." },
      { id: "D", text: "Configure three separate S3 event notifications to the same Lambda function name." }
    ],
    answer: ["A"],
    explanation: "The SNS fan-out to SQS pattern lets many independent consumers each receive every event with their own durable queue and retry behaviour. New subscribers are added without changing the producer.",
    whyWrong: {
      B: "A single function couples the three concerns and shares failures and scaling.",
      C: "Polling is inefficient and requires managing servers.",
      D: "This is not valid for overlapping events on the same prefix and does not scale to additional subscribers cleanly."
    },
    services: ["Amazon SNS", "Amazon SQS", "Amazon S3"], tags: ["fan-out", "event-driven"]
  },
  {
    id: "d2-2.1-03", domain: 2, task: "2.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A SaaS application must route events from several AWS services and third-party SaaS partners to different targets using content-based rules (for example, send only events where detail.status is FAILED to an on-call Lambda function). Which service is the BEST fit?",
    choices: [
      { id: "A", text: "Amazon SQS standard queue" },
      { id: "B", text: "Amazon EventBridge with an event bus and rules with event patterns" },
      { id: "C", text: "Amazon Kinesis Data Streams" },
      { id: "D", text: "AWS Step Functions Standard workflows" }
    ],
    answer: ["B"],
    explanation: "EventBridge is a serverless event bus with schema-based pattern matching, native integration with AWS services and SaaS partners, and multiple targets per rule.",
    whyWrong: {
      A: "SQS has no content-based routing or multiple target fan-out.",
      C: "Kinesis is for ordered high-throughput streaming; filtering must be done by consumers.",
      D: "Step Functions orchestrates workflows; it is not an event router."
    },
    services: ["Amazon EventBridge"], tags: ["eventbridge", "routing"]
  },
  {
    id: "d2-2.1-04", domain: 2, task: "2.1", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A web application's traffic is highly unpredictable and idle most of the day. The REST API performs short, stateless operations on Amazon DynamoDB. The company wants to pay nothing when idle and avoid managing servers. Which architecture is the BEST fit?",
    choices: [
      { id: "A", text: "Amazon API Gateway with AWS Lambda functions and DynamoDB on-demand capacity." },
      { id: "B", text: "An Auto Scaling group of m5.large instances behind an ALB with a minimum of two instances." },
      { id: "C", text: "An Amazon ECS cluster on EC2 with provisioned capacity for peak load." },
      { id: "D", text: "A single large EC2 instance with a cron job to stop it at night." }
    ],
    answer: ["A"],
    explanation: "API Gateway, Lambda and DynamoDB on-demand are pay-per-request, scale to zero cost when idle, and require no server management.",
    whyWrong: {
      B: "The minimum of two instances incurs costs when idle.",
      C: "Provisioned for peak is wasteful and requires cluster management.",
      D: "A single instance is not resilient and still needs management."
    },
    services: ["Amazon API Gateway", "AWS Lambda", "Amazon DynamoDB"], tags: ["serverless", "scale-to-zero"]
  },
  {
    id: "d2-2.1-05", domain: 2, task: "2.1", skills: [], type: "multi", difficulty: "hard", source: "generated",
    stem: "A company processes insurance claims using several steps: validate, run fraud check, wait for human approval (up to 3 days), then pay. The workflow must track each claim's state and retry failed steps. Which TWO services or features should a solutions architect use? (Select TWO.)",
    choices: [
      { id: "A", text: "AWS Step Functions Standard workflow" },
      { id: "B", text: "A callback task token pattern for the human approval step" },
      { id: "C", text: "Amazon SQS FIFO queue with a visibility timeout of 3 days" },
      { id: "D", text: "An EC2 instance running a cron job" },
      { id: "E", text: "Amazon Kinesis Data Firehose" }
    ],
    answer: ["A", "B"],
    explanation: "Step Functions Standard workflows can run up to one year, provide built-in retry/catch, and the .waitForTaskToken integration pauses until a human approves, without polling.",
    whyWrong: {
      C: "The SQS visibility timeout maximum is 12 hours.",
      D: "A cron job lacks state tracking and built-in retries.",
      E: "Firehose delivers streaming data to destinations; it is not an orchestrator."
    },
    services: ["AWS Step Functions"], tags: ["step-functions", "orchestration", "human-approval"]
  },
  {
    id: "d2-2.1-06", domain: 2, task: "2.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "Messages in an order queue must be processed exactly once and in the order they were sent for each customer. Which solution meets these requirements?",
    choices: [
      { id: "A", text: "Amazon SQS standard queue" },
      { id: "B", text: "Amazon SQS FIFO queue using the customer ID as the message group ID" },
      { id: "C", text: "Amazon SNS standard topic" },
      { id: "D", text: "Amazon SQS standard queue with a long polling wait time" }
    ],
    answer: ["B"],
    explanation: "FIFO queues provide ordering within a message group and exactly-once processing through deduplication. Using the customer ID as the group ID preserves per-customer order while allowing parallelism across customers.",
    whyWrong: {
      A: "Standard queues offer at-least-once delivery and best-effort ordering.",
      C: "SNS standard topics give no ordering guarantee.",
      D: "Long polling reduces empty receives; it does not change ordering."
    },
    services: ["Amazon SQS"], tags: ["fifo", "ordering", "deduplication"]
  },
  {
    id: "d2-2.2-01", domain: 2, task: "2.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company needs its Amazon RDS for MySQL database to survive the failure of an Availability Zone with automatic failover and no application changes. Which solution is the MOST appropriate?",
    choices: [
      { id: "A", text: "Create an RDS read replica in another AZ and promote it manually when needed." },
      { id: "B", text: "Enable the RDS Multi-AZ deployment option." },
      { id: "C", text: "Take daily snapshots and copy them to another Region." },
      { id: "D", text: "Run MySQL on a single EC2 instance with EBS snapshots." }
    ],
    answer: ["B"],
    explanation: "Multi-AZ keeps a synchronous standby in another AZ and fails over automatically by flipping the same DNS endpoint, typically within one to two minutes.",
    whyWrong: {
      A: "Read replicas replicate asynchronously and promotion is manual with a new endpoint.",
      C: "Snapshots provide backup, not automatic failover.",
      D: "A single instance is a single point of failure."
    },
    services: ["Amazon RDS"], tags: ["multi-az", "failover"]
  },
  {
    id: "d2-2.2-02", domain: 2, task: "2.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A web application runs on EC2 instances in an Auto Scaling group across three Availability Zones behind an ALB. Occasionally an instance's application hangs while the instance still passes EC2 status checks, and the ALB keeps sending it traffic. What should be done?",
    choices: [
      { id: "A", text: "Enable ELB health checks for the Auto Scaling group so unhealthy instances are replaced." },
      { id: "B", text: "Increase the instance size." },
      { id: "C", text: "Reduce the group to a single Availability Zone." },
      { id: "D", text: "Disable the health check grace period." }
    ],
    answer: ["A"],
    explanation: "By default, an Auto Scaling group uses only EC2 status checks. Turning on the ELB health check type makes it terminate and replace instances that fail the load balancer's application-level health check.",
    whyWrong: {
      B: "A larger instance does not fix a hung application.",
      C: "This reduces resilience.",
      D: "Removing the grace period would cause instances to be replaced before they finish starting."
    },
    services: ["Amazon EC2 Auto Scaling", "Elastic Load Balancing"], tags: ["health-checks", "auto-scaling"]
  },
  {
    id: "d2-2.2-03", domain: 2, task: "2.2", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A company has a business-critical application with an RTO of 15 minutes and an RPO of near zero, and needs to survive a full Regional outage. Cost is secondary. Which disaster recovery strategy is the BEST fit?",
    choices: [
      { id: "A", text: "Backup and restore to a second Region." },
      { id: "B", text: "Pilot light with only the database replicated." },
      { id: "C", text: "Warm standby or multi-site active-active with Aurora Global Database or DynamoDB global tables, and Route 53 failover routing." },
      { id: "D", text: "Daily AMI copies to a second Region." }
    ],
    answer: ["C"],
    explanation: "A near-zero RPO needs continuous cross-Region replication, and a 15-minute RTO needs infrastructure already running (warm standby) or active in both Regions, with DNS failover to redirect traffic.",
    whyWrong: {
      A: "Backup and restore has an RTO of hours and an RPO equal to the backup interval.",
      B: "Pilot light needs to scale up compute at failover, which is usually slower than 15 minutes.",
      D: "Daily copies give an RPO of up to 24 hours."
    },
    services: ["Amazon Aurora", "Amazon DynamoDB", "Amazon Route 53"], tags: ["disaster-recovery", "rto-rpo", "multi-region"]
  },
  {
    id: "d2-2.2-04", domain: 2, task: "2.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company hosts a website in two Regions. Users should be sent to the Region with the lowest network latency, and if a Region's endpoint fails its health check, traffic must automatically go to the other Region. Which Route 53 configuration meets this?",
    choices: [
      { id: "A", text: "Simple routing with two IP addresses." },
      { id: "B", text: "Latency-based routing records with Route 53 health checks associated with each record." },
      { id: "C", text: "Weighted routing with equal weights and no health checks." },
      { id: "D", text: "Geolocation routing with a default record only." }
    ],
    answer: ["B"],
    explanation: "Latency records return the Region with the lowest latency for the user. When a health check fails, Route 53 stops returning that record and answers with the healthy Region.",
    whyWrong: {
      A: "Simple routing with multiple values does not consider health or latency.",
      C: "Without health checks, failed endpoints keep receiving traffic.",
      D: "Geolocation routes by user location, not latency."
    },
    services: ["Amazon Route 53"], tags: ["route53", "latency-routing", "health-checks"]
  },
  {
    id: "d2-2.2-05", domain: 2, task: "2.2", skills: [], type: "multi", difficulty: "hard", source: "generated",
    stem: "A company needs a shared file system for Linux application servers that run in multiple Availability Zones and must remain available if one AZ fails. Which TWO options meet the requirement? (Select TWO.)",
    choices: [
      { id: "A", text: "Amazon EFS with Regional (multi-AZ) storage class" },
      { id: "B", text: "Amazon FSx for Lustre scratch file system" },
      { id: "C", text: "Amazon FSx for OpenZFS or NetApp ONTAP with a Multi-AZ deployment" },
      { id: "D", text: "An Amazon EBS volume attached to all servers" },
      { id: "E", text: "EC2 instance store volumes" }
    ],
    answer: ["A", "C"],
    explanation: "EFS Standard stores data redundantly across multiple AZs and is mountable by many Linux clients. FSx for NetApp ONTAP and OpenZFS offer Multi-AZ deployments with automatic failover.",
    whyWrong: {
      B: "Scratch Lustre is single-AZ, temporary storage for fast processing without replication.",
      D: "Standard EBS volumes live in one AZ and attach to instances in that AZ (Multi-Attach is limited to io1/io2 in one AZ).",
      E: "Instance store is ephemeral and per instance."
    },
    services: ["Amazon EFS", "Amazon FSx"], tags: ["shared-storage", "multi-az"]
  },
  {
    id: "d2-2.2-06", domain: 2, task: "2.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company must protect an Amazon S3 bucket's data against accidental deletion and also keep a copy in a second Region for compliance. Which combination meets these requirements?",
    choices: [
      { id: "A", text: "Enable versioning and configure S3 Cross-Region Replication to a bucket in another Region." },
      { id: "B", text: "Enable S3 Transfer Acceleration." },
      { id: "C", text: "Use S3 Intelligent-Tiering." },
      { id: "D", text: "Configure an S3 Lifecycle rule to transition objects to Glacier." }
    ],
    answer: ["A"],
    explanation: "Versioning keeps previous versions after overwrite or delete, and CRR (which requires versioning on both buckets) asynchronously copies objects to another Region.",
    whyWrong: {
      B: "Transfer Acceleration speeds up uploads; it does not protect data.",
      C: "Intelligent-Tiering optimizes cost, not durability against deletion.",
      D: "Lifecycle to Glacier is cost optimization and does not create another Regional copy."
    },
    services: ["Amazon S3"], tags: ["versioning", "crr", "data-protection"]
  }
);
