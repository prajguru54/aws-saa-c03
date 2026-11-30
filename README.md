# AWS Solutions Architect Associate (SAA-C03) Learning Repository

A hands-on learning repository for the **AWS Certified Solutions Architect - Associate (SAA-C03)** exam,
built around small, independently deployable projects and domain study guides.

- Exam guide: [`aws-ssa-c03-exam-guide.md`](./aws-ssa-c03-exam-guide.md)
- Developer profile and learning approach: [`my_background.md`](./my_background.md)
- Agent rules and repo decisions: [`AGENTS.md`](./AGENTS.md)
- Bootstrap prompt for this repo: [`setup.md`](./setup.md)

## Domains

| Domain | Weight | Study guide | Projects |
|---|---|---|---|
| 1 Design Secure Architectures | 30% | _not yet created_ | _none yet_ |
| 2 Design Resilient Architectures | 26% | _not yet created_ | _none yet_ |
| 3 Design High-Performing Architectures | 24% | _not yet created_ | _none yet_ |
| 4 Design Cost-Optimized Architectures | 20% | _not yet created_ | _none yet_ |

## Layout

- `docs/domain/` study guides, `docs/concepts/` concept docs, `prompts/` reusable prompts
- `labs/` throwaway scripts; each project is its own top-level folder with its own `uv` environment and `infra/`

## Prerequisites

Python 3.12+, [uv](https://docs.astral.sh/uv/), AWS CLI v2, Node.js and AWS CDK (for CDK projects), Docker.
Primary Region is `ap-southeast-2`.

```bash
aws --version && uv --version && aws sts get-caller-identity
```

## AWS Security and Cost

- Use IAM roles and least privilege; prefer temporary credentials or IAM Identity Center.
- Never commit `.env` files, credentials, or secrets.
- NAT Gateways, load balancers, Multi-AZ databases, and idle volumes cost money. Tear down after every session.
