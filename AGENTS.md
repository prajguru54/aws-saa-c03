# SAA-C03 Learning Repo — Agent Instructions

This repo contains multiple independent projects for learning core AWS architecture and
preparing for the AWS Certified Solutions Architect - Associate (SAA-C03) certification.

## Repo Structure

```
aws-saa-c03/
├── README.md
├── AGENTS.md                   ← this file
├── CLAUDE.md                   ← imports AGENTS.md and my_background.md
├── my_background.md
├── aws-ssa-c03-exam-guide.md   ← official exam guide (note: file name spells "ssa")
├── setup.md                    ← bootstrap prompt for the repo
├── .claude/                    ← shared agent artifacts (skills, commands, rules, agents, plans)
├── .kiro/                      ← same, for Kiro-based tooling
├── prompts/                    ← reusable prompts + study-guide-template/
├── docs/
│   ├── domain/                 ← one HTML study guide per exam domain
│   └── concepts/               ← deep-dive concept docs
├── <project-name>/             ← one folder per project (deployment unit)
│   ├── pyproject.toml, uv.lock, .python-version, .venv/
│   ├── src/, tests/
│   ├── infra/                  ← CDK (default), CloudFormation, or Terraform for this project
│   └── README.md
└── labs/                       ← throwaway learning scripts, not deployable
```

## Developer Background

See [`my_background.md`](my_background.md) for the developer profile, learning objectives,
preferred teaching style, and technology preferences. Read it before teaching a concept or writing code.

The developer is an experienced Python backend and GenAI developer who is new to core AWS
architecture. Pitch explanations accordingly: skip Python and REST basics, explain AWS services,
networking, IAM, and trade-offs in depth.

## Exam Alignment

This repo targets the **AWS Certified Solutions Architect - Associate (SAA-C03)** certification.
The official exam guide is at [`aws-ssa-c03-exam-guide.md`](aws-ssa-c03-exam-guide.md).
Domains: 1 Secure (30%), 2 Resilient (26%), 3 High-Performing (24%), 4 Cost-Optimized (20%).

When teaching concepts or scoping a project, consult the exam guide to:
- Confirm the service or concept is in scope (see its in-scope and out-of-scope service lists)
- Frame explanations and exercises around what the exam tests
- Flag topics the exam emphasises that the current project does not yet cover

The exam asks for the BEST option under constraints (cost, latency, operations, compliance).
Every service explanation must therefore include "when to choose it over its nearest alternative".

## Account and Region

- Use the same AWS account as the sibling Bedrock learning repo.
- Primary Region: `ap-southeast-2` (Sydney). Use another Region only when a service requires it
  (for example ACM certificates for CloudFront in `us-east-1`, or a second Region for
  cross-Region replication and DR labs), and say so explicitly.
- Always flag cost traps (NAT Gateway, ALB/NLB, Multi-AZ RDS, idle EBS volumes, Elastic IPs)
  and give console and CLI teardown steps. Run teardown after every lab or project session.
- Never commit account IDs tied to secrets, credentials, or `.env` files.

## Decisions

### Each project is fully independent
Every project has its own `pyproject.toml`, `uv.lock`, `.python-version`, and `.venv`.
There is no root-level uv workspace.

**Why:** Each project is independently deployable to AWS. Strict isolation matches the deployment model.

### No shared utilities folder
Do not create a `shared/` or `common/` package preemptively. Extract only when real duplication appears.

### labs/ for learning spikes only
Single-file scripts go in `labs/`. No project structure, no deployment, no lock file.
When a lab matures into a real project, it gets its own top-level folder.

### Infrastructure lives inside each project
Each project's `infra/` folder contains its own IaC. There is no shared infrastructure layer.
Default is AWS CDK (Python). CloudFormation, Terraform, or console and CLI scripts are fine when
the project plan chooses them. Exam topics (CloudFormation, StackSets, Organizations) may need
console-first labs.

### Agent artifacts live at the repo root, not inside projects
Skills, commands, rules, agents, and plans live in root `.claude/` and `.kiro/`.
They are dev-time tooling, excluded from deployment.

### Python tooling
- Package manager: `uv`
- Run `uv sync` inside the project folder before working on it
- Python version pinned per project in `.python-version`

## Adding a New Project

1. Create a top-level folder with a short, descriptive name (for example `three-tier-web-app`)
2. Inside it, run: `uv init && uv add boto3`
3. Add `src/`, `tests/`, `infra/`, `README.md` (and a `Dockerfile` if it is containerised)
4. Work only within that folder — do not reference other projects

## Concept Docs Style

When writing deep-dive docs under `docs/concepts/`: build from first principles with concrete
analogies; use real resource IDs and values from the project, not placeholders; pair a Mermaid
diagram with a plain-English flow narration; add side-by-side tables for similar services;
cover failure modes, gotchas, and "this does not exist" traps; leave nothing for later.

---

## Plan Writing Standards

When writing or updating a plan (`.claude/plans/*.md`), every milestone must include:

### 1. Conceptual explanation before the checklist
Do not list steps cold. First explain *why* the milestone exists and *what problem it solves*,
using a concrete scenario the developer can relate to (a real failure mode, a Monday-morning
incident, a cost spike — something tangible).

### 2. How it works, with an example
For every non-trivial mechanism (circuit breaker, TTL cache, AppConfig poll loop, etc.),
include a short walkthrough that shows what actually happens at runtime:
- What triggers the behaviour
- What the system does in response, step by step
- What the caller sees

Use ASCII diagrams, numbered flows, or `before/after` code snippets — whichever makes
the mechanism clearest. The goal is that a reader can re-explain the concept after reading
the plan, without needing to look anything else up.

### 3. "What changes" table
Every milestone ends with a table of files and what changes in each one, so the scope
is obvious before a single line of code is written.

### Example structure for a milestone section

```
### Milestone N — <name>

#### Why this matters — a concrete scenario
<2–4 sentences: what breaks without this, using a real example>

#### How it works
<mechanism walkthrough with diagram or example>

#### What changes
| File | What changes |
|---|---|
| ... | ... |

#### Implementation checklist
1. ...
2. ...
```

---

## Implementation Guidance Standards

When guiding the developer through implementation steps, always provide instructions
**both ways** for every AWS resource or configuration action:

### Console path (AWS Management Console)
Step-by-step clicks: service name → page → field names → values to enter.
Use bold for UI element names: **Services → DynamoDB → Create table → Table name**.

### CLI path (AWS CLI / boto3 script)
The exact command or script to run, copy-pasteable, with real flag names and example values.

**Rule:** Never give only one. If a step creates an AWS resource, configures a service,
or deploys something — show the console path and the CLI path, one after the other.

**Why:** The developer is new to AWS. Seeing both paths builds a mental model of the
AWS console layout and the CLI/SDK simultaneously, which is directly useful for the exam
(scenario questions often describe console workflows) and for day-to-day work.

---

## Commit Message Suggestions

After you change files in this repo, end your reply with a suggested commit message for
the changes. Do not stage or commit anything yourself unless the user asks for that
specific action. The message is only a suggestion for the user to use.

- Format: `type(scope): short summary`, with the summary in the imperative mood, about 72
  characters or fewer. Use the types `feat`, `fix`, `docs`, `refactor`, `test`, `chore`.
  The scope is optional and is usually the project folder or area, for example `prompts`
  or `rag-document-search`.
- Add a body only when it helps: a blank line, then short bullets for what changed and why.
  Describe the change and its reason, not a list of every file.
- If the changes cover unrelated things, suggest separate commits, one message each, and
  say which files belong to each.
- Leave out files that you did not change. If `git status` shows other modified or
  untracked files, name them as left out and do not include them in the message.
- Skip the suggestion when you only answered a question or changed no files.
