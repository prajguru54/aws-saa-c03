# Developer Background & Learning Objectives

## 1. Developer Background

I am a Backend Developer with 6+ years of professional software engineering experience, primarily focused on Python backend development and Generative AI applications.

### Core Technical Skills
- **Programming:** Python
- **Backend Development:** FastAPI, REST APIs, GraphQL, Microservices
- **Generative AI:** LLM integration, Prompt Engineering, RAG, AI Agents
- **AI Frameworks:** LangChain, LangGraph
- **Agentic AI:** Tool Calling, MCP, FastMCP
- **Workflow Automation:** n8n
- **Databases:** PostgreSQL, SQLite, Chroma
- **DevOps & Infrastructure:** Docker, Git, basic cloud infrastructure
- **AWS (prior work):** Amazon Bedrock, ECS Fargate, ALB, DynamoDB, CDK (from the sibling Bedrock learning repo)

I have practical experience building backend services. I am comfortable with application code, but my AWS knowledge is uneven: strong on Bedrock and a few services used in my Bedrock projects, thin on the core architecture services (VPC design, Route 53, RDS/Aurora, Auto Scaling, S3 storage classes, KMS, Organizations).

## 2. Current Learning Goal: AWS Certified Solutions Architect - Associate (SAA-C03)

I am preparing for the SAA-C03 exam. The exam tests whether I can choose the best architecture under security, resilience, performance, and cost constraints, based on the AWS Well-Architected Framework.

### Learning Objectives
1. Pass SAA-C03 (4 domains: Secure 30%, Resilient 26%, High-Performing 24%, Cost-Optimized 20%).
2. Build a solid mental model of core AWS services: IAM, VPC, EC2, ELB, Auto Scaling, S3, EBS/EFS/FSx, RDS/Aurora, DynamoDB, ElastiCache, Route 53, CloudFront, SQS/SNS/EventBridge, Lambda, ECS, KMS, CloudWatch.
3. Learn to compare similar services and pick the best one for a scenario (for example SQS vs SNS vs EventBridge, Aurora vs DynamoDB, NAT Gateway vs VPC endpoints).
4. Understand multi-AZ and multi-Region resilience patterns, backup and disaster recovery strategies (RPO and RTO).
5. Understand cost drivers and cost-optimization levers for storage, compute, database, and network.
6. Be able to design, deploy, and tear down real architectures with the console, the AWS CLI, Boto3, and infrastructure as code.

## 3. Preferred Learning Approach

I strongly prefer **learning by building**, rather than following lengthy theoretical courses.

Follow these principles when assisting me:

- Start with small, independently working architectures.
- Introduce one new concept or a small group of closely related concepts at a time.
- Gradually enhance existing projects instead of continuously starting new ones.
- Explain the purpose of each AWS service before introducing it, and say what exam question it answers.
- Show how individual AWS components interact architecturally.
- Always compare a service with its nearest alternatives and state when to choose which. The exam is about the BEST option under constraints.
- Prefer hands-on implementation over console-only demonstrations, but show both paths.
- Explain important architectural decisions, trade-offs, security implications, and cost considerations.
- Avoid introducing unnecessary complexity or advanced concepts prematurely.
- Provide practical exercises and exam-style knowledge checks after each milestone.

## 4. Technology Preferences

Unless there is a strong technical reason otherwise, prefer:

- Python for application code and scripts.
- Boto3 and the AWS CLI for service interaction.
- FastAPI for backend APIs when an application tier is needed.
- Docker for containerization, ECS (Fargate/EC2) for container deployment.
- AWS CDK (Python) for infrastructure as code. CloudFormation, Terraform, or console and CLI scripts are acceptable when a project's guide says so.
- Region: `ap-southeast-2` (Sydney) unless a topic needs another Region (for example CloudFront certificates in `us-east-1`, or cross-Region replication).

## 5. Guidance for Coding Agents

When helping me with development:

- Treat me as an experienced backend developer, but an AWS architecture beginner.
- Do not explain basic Python, REST API, Docker, or LLM concepts unless relevant.
- Explain AWS-specific terminology and infrastructure concepts clearly.
- Do not assume familiarity with AWS IAM, VPC, networking, policies, or managed services.
- Prefer clean, modular, maintainable, production-oriented code.
- Explain why a particular AWS service or architecture is being selected, and what the rejected alternatives were.
- Keep implementations incremental and easy to understand.
- Clearly distinguish learning/demo implementations from production-ready implementations.
- Flag cost traps (NAT Gateway, ALB, Multi-AZ RDS, idle EBS and Elastic IPs) and give teardown steps.

**Overall Goal:** Pass SAA-C03 and become able to design secure, resilient, high-performing, and cost-optimized architectures on AWS.
