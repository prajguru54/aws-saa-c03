window.QB = window.QB || [];
window.QB.push(
  /* ── Task 2.1 continued ─────────────────────────────────────── */
  {
    id: "d2-2.1-07", domain: 2, task: "2.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A message processing service occasionally fails to process a message and retries three times. After the third failure the message must be preserved for manual investigation without blocking other messages. What is the BEST configuration?",
    choices: [
      { id: "A", text: "Delete failed messages immediately." },
      { id: "B", text: "Configure a dead-letter queue (DLQ) on the SQS queue with a maxReceiveCount of 3." },
      { id: "C", text: "Increase the message retention period to 14 days." },
      { id: "D", text: "Use a FIFO queue so messages never fail." }
    ],
    answer: ["B"],
    explanation: "A DLQ receives messages that have been received more than maxReceiveCount times. It isolates failed messages for investigation without affecting the main queue's throughput.",
    whyWrong: {
      A: "Deleting failed messages loses data.",
      C: "Longer retention does not handle the routing of failed messages away from active processing.",
      D: "FIFO queues can still fail to process messages; they do not make processing infallible."
    },
    services: ["Amazon SQS"], tags: ["dlq", "error-handling"]
  },
  {
    id: "d2-2.1-08", domain: 2, task: "2.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A consumer reads SQS messages and takes up to 10 minutes to process each one. During processing, other consumers are picking up the same message and creating duplicates. What is the BEST fix?",
    choices: [
      { id: "A", text: "Increase the message retention period." },
      { id: "B", text: "Set the queue's visibility timeout to at least 10 minutes (for example 15 minutes)." },
      { id: "C", text: "Enable long polling." },
      { id: "D", text: "Switch to an SNS topic." }
    ],
    answer: ["B"],
    explanation: "The visibility timeout hides a message from other consumers while one is processing it. Setting it to longer than the processing time prevents the message from becoming visible again before the consumer deletes it.",
    whyWrong: {
      A: "Retention affects how long an unread message stays in the queue, not visibility to concurrent consumers.",
      C: "Long polling reduces empty receives, not duplicate processing.",
      D: "SNS is a pub/sub service and does not provide visibility timeout."
    },
    services: ["Amazon SQS"], tags: ["visibility-timeout", "duplicate-processing"]
  },
  {
    id: "d2-2.1-09", domain: 2, task: "2.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "An SNS topic fans out order events to multiple SQS queues. The invoicing team only wants ORDER_PLACED events, and the shipping team only wants ORDER_SHIPPED events. How can this be achieved without each consumer filtering after receipt?",
    choices: [
      { id: "A", text: "Create separate SNS topics for each event type." },
      { id: "B", text: "Use SNS subscription filter policies on each SQS subscription to match the event type attribute." },
      { id: "C", text: "Have consumers check the message body and discard unneeded messages." },
      { id: "D", text: "Use SQS FIFO to separate event types by message group ID." }
    ],
    answer: ["B"],
    explanation: "SNS filter policies let each subscription receive only messages whose attributes match the policy, reducing cost and latency for downstream consumers.",
    whyWrong: {
      A: "Multiple topics requires the producer to know and publish to each topic separately.",
      C: "Consumer-side filtering wastes resources receiving and discarding unwanted messages.",
      D: "FIFO message groups are for ordering within a queue, not for routing between consumers."
    },
    services: ["Amazon SNS", "Amazon SQS"], tags: ["sns-filter", "fan-out"]
  },
  {
    id: "d2-2.1-10", domain: 2, task: "2.1", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A data pipeline Lambda function is invoked asynchronously by S3 event notifications. When the function throws an unhandled exception it is retried twice, but the company needs failed events to be preserved and retried later. What should be configured?",
    choices: [
      { id: "A", text: "Lambda destination for on-failure events pointing to an SQS queue." },
      { id: "B", text: "Increase Lambda timeout to 15 minutes." },
      { id: "C", text: "Increase the reserved concurrency to 1000." },
      { id: "D", text: "Delete the Lambda function and rewrite in Step Functions." }
    ],
    answer: ["A"],
    explanation: "Lambda async destinations send the event and error context to an SQS queue (or SNS, EventBridge, or another Lambda) on failure, so nothing is lost and the event can be reprocessed.",
    whyWrong: {
      B: "A longer timeout helps if the function times out, but not for unhandled exceptions.",
      C: "Reserved concurrency limits parallel invocations; it does not preserve failed events.",
      D: "Re-platforming is a large change not needed here."
    },
    services: ["AWS Lambda", "Amazon SQS"], tags: ["lambda-destinations", "async-failure"]
  },
  {
    id: "d2-2.1-11", domain: 2, task: "2.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company needs to run a task on the first Monday of every month at 09:00 UTC that calls a Lambda function to generate a report. Which service is the MOST appropriate?",
    choices: [
      { id: "A", text: "AWS Step Functions" },
      { id: "B", text: "Amazon EventBridge Scheduler with a cron schedule expression" },
      { id: "C", text: "An EC2 instance with a cron job" },
      { id: "D", text: "Amazon Kinesis Data Streams" }
    ],
    answer: ["B"],
    explanation: "EventBridge Scheduler supports cron and rate expressions and can invoke Lambda functions (and many other targets) directly at scale with no servers to manage.",
    whyWrong: {
      A: "Step Functions is for multi-step orchestration, not simple scheduling.",
      C: "An EC2 cron job requires a running instance and operational overhead.",
      D: "Kinesis is a streaming ingestion service."
    },
    services: ["Amazon EventBridge"], tags: ["eventbridge-scheduler", "cron"]
  },
  {
    id: "d2-2.1-12", domain: 2, task: "2.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A REST API is exposed through Amazon API Gateway, which invokes Lambda functions. During load tests, customers see 429 Too Many Requests errors because the Lambda concurrency limit is hit. The company does not want these calls to fail; they should wait up to 30 seconds for a free slot. Which design change helps?",
    choices: [
      { id: "A", text: "Add an SQS queue between API Gateway and Lambda. API Gateway writes the request; Lambda polls the queue." },
      { id: "B", text: "Increase the API Gateway timeout." },
      { id: "C", text: "Use API Gateway HTTP API instead of REST API." },
      { id: "D", text: "Enable caching on the API Gateway stage." }
    ],
    answer: ["A"],
    explanation: "Placing SQS between API Gateway and Lambda buffers requests when Lambda is throttled. The Lambda function polls the queue, so requests wait in the queue rather than failing with 429.",
    whyWrong: {
      B: "The API Gateway timeout is for responses, not Lambda concurrency.",
      C: "HTTP API has lower cost but does not resolve concurrency throttling.",
      D: "Caching helps for GET responses, not for buffering burst traffic against Lambda."
    },
    services: ["Amazon API Gateway", "Amazon SQS", "AWS Lambda"], tags: ["throttling", "decoupling"]
  },
  {
    id: "d2-2.1-13", domain: 2, task: "2.1", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A workflow processes claims with these steps: validate → enrich → score → manual review → payout. The manual review step can wait up to 5 days. Which AWS service and feature is BEST for this durable, long-running workflow?",
    choices: [
      { id: "A", text: "AWS Step Functions Standard workflow using the .waitForTaskToken integration pattern for the manual review step." },
      { id: "B", text: "AWS Step Functions Express workflow." },
      { id: "C", text: "An SQS FIFO queue with a 14-day retention." },
      { id: "D", text: "Amazon EventBridge Scheduler retrying a Lambda every hour." }
    ],
    answer: ["A"],
    explanation: "Standard workflows can run up to one year and guarantee exactly-once execution. The .waitForTaskToken pattern pauses the state machine until a human sends back the token, with no polling or infrastructure needed.",
    whyWrong: {
      B: "Express workflows run for at most 5 minutes.",
      C: "SQS cannot orchestrate sequential, conditional steps.",
      D: "Polling is inefficient and does not maintain state between steps."
    },
    services: ["AWS Step Functions"], tags: ["step-functions", "task-token", "long-running"]
  },
  {
    id: "d2-2.1-14", domain: 2, task: "2.1", skills: [], type: "multi", difficulty: "hard", source: "generated",
    stem: "A company uses Amazon API Gateway with AWS Lambda. Cold-start latency on the Lambda functions is causing unacceptable P99 response times for a customer-facing API. The team wants to minimize cold starts with the LEAST cost increase. Which TWO actions should they take? (Select TWO.)",
    choices: [
      { id: "A", text: "Enable Lambda SnapStart (for Java) or configure Lambda provisioned concurrency for the functions used by the critical endpoints." },
      { id: "B", text: "Use Lambda reserved concurrency on all functions." },
      { id: "C", text: "Move the functions to a larger memory configuration so initialization is faster." },
      { id: "D", text: "Implement a CloudWatch Events rule that pings the Lambda every few minutes to keep it warm." },
      { id: "E", text: "Switch the runtime to a compiled language (Java with SnapStart, or move smaller functions to Python/Node.js) to reduce init time." }
    ],
    answer: ["A", "E"],
    explanation: "Provisioned concurrency keeps a set of execution environments initialized. SnapStart (Java) pre-initializes the snapshot at deploy time. Choosing faster-initializing runtimes also reduces cold starts.",
    whyWrong: {
      B: "Reserved concurrency limits maximum concurrency; it does not reduce cold starts.",
      C: "More memory speeds up CPU-bound execution but does not eliminate the init phase for a cold start.",
      D: "Pinging to keep warm is an anti-pattern that wastes invocations and does not reliably prevent cold starts at scale."
    },
    services: ["AWS Lambda"], tags: ["cold-start", "provisioned-concurrency", "snapstart"]
  },
  {
    id: "d2-2.1-15", domain: 2, task: "2.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A mobile app needs real-time notifications when a user's order status changes. The order service writes to DynamoDB. What is the MOST serverless, event-driven way to push the status to connected app clients?",
    choices: [
      { id: "A", text: "Have the app poll the API every second." },
      { id: "B", text: "Enable DynamoDB Streams on the table, process the stream with a Lambda, and push to connected clients through AWS AppSync subscriptions or Amazon API Gateway WebSocket API." },
      { id: "C", text: "Have the order service call the mobile app's push notification endpoint synchronously." },
      { id: "D", text: "Use SQS standard queue with the mobile app polling it." }
    ],
    answer: ["B"],
    explanation: "DynamoDB Streams captures item-level changes. Lambda processes the stream and publishes to AppSync or the WebSocket API, which pushes to subscribed clients in real time without polling.",
    whyWrong: {
      A: "Polling every second overloads the API and drains device battery.",
      C: "Synchronous calls from a backend service to a mobile app are fragile and not scalable.",
      D: "Mobile apps cannot efficiently maintain a long-polling SQS consumer."
    },
    services: ["Amazon DynamoDB", "AWS Lambda", "Amazon AppSync"], tags: ["dynamodb-streams", "real-time", "websocket"]
  },
  {
    id: "d2-2.1-16", domain: 2, task: "2.1", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "An application uses REST and needs both a simple low-latency API (no transformation) and an API that returns cached responses for expensive queries. API Gateway is used. Which two API types should the solutions architect use?",
    choices: [
      { id: "A", text: "HTTP API for low-latency endpoints; REST API for endpoints requiring response caching." },
      { id: "B", text: "REST API for all endpoints." },
      { id: "C", text: "HTTP API for all endpoints." },
      { id: "D", text: "WebSocket API for all endpoints." }
    ],
    answer: ["A"],
    explanation: "HTTP API (v2) has lower latency and lower cost but does not support response caching. REST API (v1) supports caching at the stage or method level.",
    whyWrong: {
      B: "REST API for all endpoints adds unnecessary cost where caching is not needed.",
      C: "HTTP API does not support caching.",
      D: "WebSocket API is for persistent bidirectional connections, not standard REST."
    },
    services: ["Amazon API Gateway"], tags: ["http-api", "rest-api", "caching"]
  },
  /* ── Task 2.2 continued ─────────────────────────────────────── */
  {
    id: "d2-2.2-07", domain: 2, task: "2.2", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A company runs MySQL on Amazon RDS across two Regions (ap-southeast-2 and us-east-1) for disaster recovery with an RPO of less than 1 second. Cross-Region RDS read replicas have replication lag of several seconds. Which solution achieves the RPO?",
    choices: [
      { id: "A", text: "Amazon Aurora Global Database with sub-second cross-Region replication." },
      { id: "B", text: "Amazon RDS for MySQL with Multi-AZ in both Regions." },
      { id: "C", text: "Daily RDS snapshots copied cross-Region." },
      { id: "D", text: "RDS read replica cross-Region with lag-monitoring alarms." }
    ],
    answer: ["A"],
    explanation: "Aurora Global Database uses dedicated log-based replication and achieves a typical replication lag under 1 second across Regions, satisfying a sub-second RPO.",
    whyWrong: {
      B: "Multi-AZ is within-Region synchronous replication; cross-Region is not covered.",
      C: "Snapshots have an RPO of hours, not seconds.",
      D: "Cross-Region read replicas have seconds to minutes of lag, exceeding the RPO."
    },
    services: ["Amazon Aurora"], tags: ["aurora-global", "rpo", "cross-region"]
  },
  {
    id: "d2-2.2-08", domain: 2, task: "2.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company uses DynamoDB and needs an active-active multi-Region setup where any Region can accept writes and conflicts are resolved automatically. Which feature should be enabled?",
    choices: [
      { id: "A", text: "DynamoDB on-demand capacity" },
      { id: "B", text: "DynamoDB global tables" },
      { id: "C", text: "DynamoDB Streams only" },
      { id: "D", text: "DynamoDB Accelerator (DAX)" }
    ],
    answer: ["B"],
    explanation: "Global tables provide active-active, multi-Region DynamoDB. Writes in any Region are replicated to all other Regions, and last-writer-wins conflict resolution is built in.",
    whyWrong: {
      A: "On-demand is a capacity mode, not a replication feature.",
      C: "Streams is a data change log; global tables use it internally but Streams alone does not replicate.",
      D: "DAX is an in-memory cache for a single Region."
    },
    services: ["Amazon DynamoDB"], tags: ["global-tables", "active-active"]
  },
  {
    id: "d2-2.2-09", domain: 2, task: "2.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company takes daily RDS automated backups and stores them for 7 days. A developer accidentally dropped a table yesterday at 3:00 PM. The database must be restored as close to 2:59 PM as possible. What should they do?",
    choices: [
      { id: "A", text: "Restore the latest automated snapshot." },
      { id: "B", text: "Use point-in-time restore (PITR) to restore to 2:59 PM yesterday on a new instance, then export the missing table data." },
      { id: "C", text: "Promote a read replica." },
      { id: "D", text: "Re-create the table manually." }
    ],
    answer: ["B"],
    explanation: "RDS automated backups enable PITR to any second within the retention window. Restoring to 2:59 PM (one minute before the error) on a new instance lets the company recover the data with minimal loss.",
    whyWrong: {
      A: "The latest automated snapshot is likely from earlier that morning and would miss the day's work.",
      C: "A read replica was also affected by the DROP command.",
      D: "Manually recreating a dropped table loses all data."
    },
    services: ["Amazon RDS"], tags: ["pitr", "point-in-time-restore"]
  },
  {
    id: "d2-2.2-10", domain: 2, task: "2.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company is deploying a new application version and wants to shift 10% of production traffic to the new version, monitor errors, and gradually increase the traffic share automatically over time. Which Route 53 feature or service supports this?",
    choices: [
      { id: "A", text: "Route 53 geolocation routing" },
      { id: "B", text: "Route 53 weighted routing records with weights that are adjusted as confidence grows" },
      { id: "C", text: "Route 53 latency routing" },
      { id: "D", text: "Route 53 simple routing" }
    ],
    answer: ["B"],
    explanation: "Weighted routing assigns a relative weight to each record. Setting 10:90 sends 10% to the new version. Weights can be updated programmatically as confidence grows.",
    whyWrong: {
      A: "Geolocation routes by user geography, not by traffic share.",
      C: "Latency routing chooses the lowest-latency endpoint, not a split.",
      D: "Simple routing returns all values or a random one; it does not weight."
    },
    services: ["Amazon Route 53"], tags: ["weighted-routing", "blue-green", "canary"]
  },
  {
    id: "d2-2.2-11", domain: 2, task: "2.2", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "A company wants to achieve near-zero RTO and RPO for its web application with minimal manual intervention when a Region fails. The application uses an ALB and an RDS Aurora cluster. Which design is BEST?",
    choices: [
      { id: "A", text: "Warm standby with an Aurora read replica in the second Region promoted via runbook." },
      { id: "B", text: "Multi-site active-active using Aurora Global Database with a global Route 53 failover policy that automatically updates DNS." },
      { id: "C", text: "Backup and restore to the second Region after the failure is detected." },
      { id: "D", text: "Pilot light with just the database replicated and compute started manually." }
    ],
    answer: ["B"],
    explanation: "Active-active means the second Region already serves traffic. Aurora Global Database handles data, and Route 53 health-check failover redirects DNS automatically, achieving near-zero RTO and RPO.",
    whyWrong: {
      A: "Promotion is manual and takes minutes, increasing RTO.",
      C: "Backup and restore can take hours for large databases.",
      D: "Pilot light requires launching compute at failover, adding to RTO."
    },
    services: ["Amazon Aurora", "Amazon Route 53"], tags: ["active-active", "zero-rto"]
  },
  {
    id: "d2-2.2-12", domain: 2, task: "2.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company serves a static website from an S3 bucket. The bucket is in ap-southeast-2 and users in Europe and the US experience slow load times. What is the LEAST effort solution?",
    choices: [
      { id: "A", text: "Move the bucket to us-east-1." },
      { id: "B", text: "Put an Amazon CloudFront distribution in front of the S3 bucket with caching." },
      { id: "C", text: "Enable S3 Transfer Acceleration on the bucket." },
      { id: "D", text: "Replicate the bucket to two more Regions and use weighted routing." }
    ],
    answer: ["B"],
    explanation: "CloudFront caches and serves content from edge locations close to users worldwide. Existing S3 bucket URL is set as the origin with no code changes.",
    whyWrong: {
      A: "Moving to one Region helps users in one continent but not globally.",
      C: "Transfer Acceleration speeds uploads, not downloads of static content.",
      D: "Replication to multiple Regions plus weighted DNS requires more management."
    },
    services: ["Amazon CloudFront", "Amazon S3"], tags: ["cloudfront", "static-hosting", "cdn"]
  },
  {
    id: "d2-2.2-13", domain: 2, task: "2.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "A company has four EC2 instances in an Auto Scaling group behind an ALB. When one instance fails, the group launches a replacement but the ALB keeps sending requests to the failed instance for another 2–3 minutes. What setting removes the failed instance from rotation faster?",
    choices: [
      { id: "A", text: "Enable the ALB health check type on the Auto Scaling group and set a short health check interval." },
      { id: "B", text: "Increase the ALB idle timeout." },
      { id: "C", text: "Reduce the Auto Scaling group's minimum size." },
      { id: "D", text: "Disable instance termination protection." }
    ],
    answer: ["A"],
    explanation: "With the ELB health check type, the Auto Scaling group considers an instance unhealthy if the ALB health check fails, and terminates it. Shorter intervals and healthy/unhealthy thresholds on the ALB speed up detection.",
    whyWrong: {
      B: "Idle timeout affects how long connections stay open, not failure detection.",
      C: "Minimum size affects how many instances run, not health check speed.",
      D: "Termination protection prevents scale-in termination; it is unrelated to health checks."
    },
    services: ["Amazon EC2 Auto Scaling", "Elastic Load Balancing"], tags: ["health-checks", "elb-health"]
  },
  {
    id: "d2-2.2-14", domain: 2, task: "2.2", skills: [], type: "single", difficulty: "hard", source: "generated",
    stem: "An on-premises application generates files that must be backed up to AWS with a file-protocol interface (NFS). The company wants versioned backups in Amazon S3 with low local cost. Which service is BEST?",
    choices: [
      { id: "A", text: "AWS DataSync" },
      { id: "B", text: "AWS Storage Gateway File Gateway exposing NFS to on-premises clients, backing data to S3." },
      { id: "C", text: "AWS Direct Connect with an S3 endpoint." },
      { id: "D", text: "Amazon FSx for Lustre." }
    ],
    answer: ["B"],
    explanation: "File Gateway presents an NFS/SMB mount to on-premises applications while asynchronously storing files in S3 with S3 Versioning support. No application changes are needed.",
    whyWrong: {
      A: "DataSync copies files in bulk but does not provide a live NFS mount.",
      C: "Direct Connect provides network connectivity, not an NFS interface.",
      D: "FSx for Lustre is an AWS-based file system, not an on-premises NFS mount."
    },
    services: ["AWS Storage Gateway"], tags: ["file-gateway", "nfs", "hybrid"]
  },
  {
    id: "d2-2.2-15", domain: 2, task: "2.2", skills: [], type: "multi", difficulty: "hard", source: "generated",
    stem: "A company wants to protect its Amazon RDS Multi-AZ database against human error (accidental DELETE of rows) and also wants the ability to restore within minutes. Which TWO features should be used together? (Select TWO.)",
    choices: [
      { id: "A", text: "RDS Automated Backups with PITR enabled (default when automated backups are on)." },
      { id: "B", text: "Amazon RDS Backtrack for Aurora, which rewinds the cluster without a restore." },
      { id: "C", text: "Disabling automated backups to reduce storage cost." },
      { id: "D", text: "Increasing the Multi-AZ standby size." },
      { id: "E", text: "Storing the Aurora database in a cross-Region read replica only." }
    ],
    answer: ["A", "B"],
    explanation: "PITR allows restore to any second in the retention window on a new instance. Aurora Backtrack lets you rewind the database in-place to before the error within seconds, without a restore to a new cluster.",
    whyWrong: {
      C: "Disabling automated backups removes the ability to do PITR.",
      D: "Standby size affects failover capacity, not recovery from human error.",
      E: "A read replica also ran the same DELETE and cannot be rewound."
    },
    services: ["Amazon RDS", "Amazon Aurora"], tags: ["pitr", "backtrack", "human-error"]
  },
  {
    id: "d2-2.2-16", domain: 2, task: "2.2", skills: [], type: "single", difficulty: "medium", source: "generated",
    stem: "An EC2-based application stores session state in memory. When the Auto Scaling group scales in, users on the terminated instance lose their sessions. How should the architect redesign this for session resilience?",
    choices: [
      { id: "A", text: "Increase the scale-in cooldown period." },
      { id: "B", text: "Use connection draining (deregistration delay) on the ALB." },
      { id: "C", text: "Move session state to an Amazon ElastiCache cluster or DynamoDB so any instance can serve any user." },
      { id: "D", text: "Pin each user to the same instance using ALB sticky sessions permanently." }
    ],
    answer: ["C"],
    explanation: "Moving state out of the instance makes the application stateless; any instance can serve any request. This is a fundamental requirement for Auto Scaling resilience.",
    whyWrong: {
      A: "A longer cooldown delays scale-in but does not preserve sessions.",
      B: "Deregistration delay drains in-flight requests; it does not preserve session data.",
      D: "Sticky sessions tie a user to one instance; if that instance terminates the session is lost."
    },
    services: ["Amazon ElastiCache", "Amazon DynamoDB", "Amazon EC2 Auto Scaling"], tags: ["stateless", "session-state"]
  }
);
