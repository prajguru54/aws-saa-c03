# Task: Create a domain study guide

Use this prompt to build a book-style study guide for one domain of the AWS Certified Solutions Architect - Associate (SAA-C03) exam. Domain 1 is the format reference for Domains 2 to 4. When you build Domain 1 itself there is no earlier SAA-C03 guide, so use the AIP-C01 Domain 1 guide from the sibling Bedrock repo, `../bedrock/docs/domain/aip-c01-domain1-study-guide.html`, as the structure reference (see section 2), follow the authoring contract in section 4 and the template shell, and treat the result as the reference for later domains.

**How to run it.** Start a Claude Code session at the repository root and say:

> Follow `prompts/create_domain_study_plan.md` for **Domain N**.

Replace `N` with the domain number (1 to 4). No other input is needed. Work from the defaults below and do not ask clarifying questions unless the exam guide itself is missing or ambiguous.

---

## 0. What you are producing

One standalone HTML file, `docs/domain/saa-c03-domain{N}-study-guide.html`, that the reader can open locally and read like a book. It must contain:

1. A cover with a chapter table and a legend for the callouts.
2. One **chapter per exam task** in the domain (for example Domain 1 had Tasks 1.1 to 1.3). Add an **Orientation** chapter only if the domain needs prerequisite knowledge that the Domain 1 guide did not already cover. If it does not, link to the Domain 1 guide in the cover paragraph and skip it.
3. **Project workshops** placed between chapters at natural break points, and a closing **project map** (see section 6).
4. A sidebar table of contents with per-chapter expand and collapse, expand-all and collapse-all buttons, and a button that hides the whole sidebar. All of this is already built into the template shell. Do not rewrite it.

The reader is described in `my_background.md`: a senior Python backend and GenAI developer (FastAPI, LangChain, RAG, agents, MCP, Docker) who is new to AWS. The guide explains the AWS-specific layer in depth, gives only brief refreshers on concepts they already know, and defines every AWS term on first use. The official exam guide is only a syllabus, and this document exists because the syllabus does not teach the concepts.

## 1. Fixed defaults (already agreed with the reader)

- One chapter per exam task.
- Brief refreshers on known concepts. Depth on the AWS-specific layer.
- Boto3 snippets sized to what the point needs. There is no line limit: a snippet must be complete enough to run or to be understood, and splitting it to hit a number hurts usability. Python is the language for application code. Use other formats where they fit the content (AWS CLI commands, shell, JSON or ASL for state machines, IAM policies, OpenAPI, infrastructure as code). Boto3 and native AWS APIs before any framework.
- Exam-tip callouts, and "Backend analogy" callouts that map AWS ideas to things the reader knows. Use an analogy callout only where a good one exists. A chapter may have none.
- Hands-on **labs** that show every action both ways wherever both exist: a **Console path** (clicks) and a **CLI and Boto3 path** (copy-pasteable commands and scripts). This follows the "Implementation Guidance Standards" in `AGENTS.md`. Give only one path when the other does not exist (for example a console-only setting, or an action with no console equivalent), and say so.
- Project workshops with a problem statement, architecture, services and tech, a build path, and a definition of done. Per-project effort estimates are not required (the project map carries the overall effort guidance).
- All tasks in a single document.

## 2. Read these first

1. `AGENTS.md` and `my_background.md` at the repository root (repo rules, reader profile, teaching style).
2. `aws-ssa-c03-exam-guide.md` (the file name spells `ssa`; keep it as is). Locate Domain N, list every task and every numbered skill, and note the domain's percentage weight.
3. `docs/domain/saa-c03-domain1-study-guide.html` as the **style reference**. When building Domain 1 itself, use `../bedrock/docs/domain/aip-c01-domain1-study-guide.html` (the AIP-C01 Domain 1 guide in the sibling Bedrock repo) instead. Skim the cover, one full chapter, one project workshop, and the project map so that tone, structure, and component use match. Do not copy its content: it covers a different exam, and its labs are console-only where this repo requires both paths.
4. Any `CLAUDE.md` in the working directory that describes AWS account restrictions (for example a single assigned Region, services unavailable on the plan). Labs and projects must respect these. This repo's `AGENTS.md` fixes the Region to `ap-southeast-2`. If nothing else applies, assume a normal account and still flag cost traps.
5. The `.claude/skills` AWS skills that match the domain (for example `aws-iam`, `aws-networking`, `aws-compute`, `aws-storage`, `aws-database`, `aws-containers`, `aws-serverless`, `aws-security`, `aws-observability`, `aws-billing-and-cost-management`, `aws-well-architected-review`, `aws-sdk-python-usage`). Load the relevant ones **before** writing, and use them as the source of truth for current service behavior. The `ToolSearch` tool can load `WebSearch` and `WebFetch` for the AWS documentation when a skill is silent.

## 3. Set up the scratch directory

```bash
N=2                                   # the domain number
PARTS=/tmp/saa-d$N
mkdir -p $PARTS
T=prompts/study-guide-template
cp $T/shell-head.html $PARTS/00-head.html
cp $T/shell-foot.html $PARTS/zz-foot.html
```

Fill every `{{PLACEHOLDER}}` in `00-head.html` and `zz-foot.html`:

| Placeholder | Value |
|---|---|
| `{{DOC_TITLE}}` | Short document title, two to four words, for example `SAA-C03 Domain 2 Guide` |
| `{{EYEBROW}}` | `AWS Certified Solutions Architect – Associate (SAA-C03)` |
| `{{H1}}` | The domain's full official title |
| `{{LEDE}}` | A short lede: the domain's weight and what the guide does (see the Domain 1 cover). Length is flexible |
| `{{COVER_ROWS}}` | One `<tr>` per chapter and per project workshop, in reading order, three cells each: chapter link, exam task, "What you will be able to do". Link targets are the chapter `id` values you will use (`task-N-M`, `project-1`, `project-map`) |
| `{{STORAGE_PREFIX}}` | A short unique key such as `saa-c03-d2`, used for the saved sidebar state |

Do not edit the CSS or the script in the shell. If you need a new visual component, add a few lines of CSS to `00-head.html` before the `/* Cover */` comment and use only the existing color tokens so that light and dark themes keep working.

## 4. The authoring contract for chapter fragments

Write this section to `$PARTS/CONTRACT.md` (copy it verbatim) and give the path to every writing agent.

````markdown
# Authoring contract for chapter fragments

Each chapter is one or more HTML FRAGMENT files in the parts directory (no doctype, html, head, or body, no <style>, no <script>).
Do NOT edit 00-head.html or zz-foot.html.

## File naming
Write each chapter as several fragments so no single Write is huge: `chN-a.html`, `chN-b.html`, `chN-c.html` ...
(N = the task number within the domain, or 0 for Orientation). The FIRST fragment opens `<section class="chapter" id="...">`
and the LAST closes `</section>`. Split fragments only between h3 blocks, where the HTML is balanced.
Project workshops are single files: `p1-project.html`, `p2-project.html`, ..., and `pZ-map.html` for the closing map.

## Chapter skeleton (first fragment)
<section class="chapter" id="task-D-M">   (orientation uses id="orientation")
  <header class="chapter-head">
    <p class="eyebrow">Chapter M · Task D.M</p>
    <h2>Chapter title</h2>
    <p class="lede">2-3 sentences: why this matters and what the chapter builds.</p>
    <div class="skills"><p>Exam skills covered</p><ul><li><strong>D.M.1</strong> short paraphrase</li>...</ul></div>
  </header>
Every h3 needs a unique id with a task prefix, for example id="t21-model-calls". Ids must be unique across the whole document.
Use h3 for sections, h4 for subsections, h5 for small labels. No h1. The chapter title is the only h2.

## Components
- Callouts (use the kinds that fit, with judgment, not on every paragraph. Skip "Backend analogy" when there is no good analogy):
  <aside class="callout exam"><p class="callout-title">Exam tip</p><p>...</p></aside>
  <aside class="callout analogy"><p class="callout-title">Backend analogy</p><p>...</p></aside>
  <aside class="callout warn"><p class="callout-title">Watch out</p><p>...</p></aside>
  <aside class="callout note"><p class="callout-title">Note</p><p>...</p></aside>
- Lab. Show every action both ways wherever both exist (repo rule in AGENTS.md). Console path first, then the CLI and Boto3 path:
  <section class="lab"><p class="callout-title">Hands-on lab</p><h4>Lab title</h4>
    <p class="lab-meta">About 20 minutes · Cost: ... · Needs: ...</p>
    <h5>Console path</h5>
    <ol class="steps"><li>Open <strong>Amazon S3</strong> console → <strong>Section</strong> ...</li></ol>
    <h5>CLI and Boto3 path</h5>
    <ol class="steps"><li>Run <code>aws ...</code> or a short Boto3 script ...</li></ol>
    <p class="cleanup"><strong>Cleanup.</strong> ...</p></section>
  Use real flag names and example values so commands are copy-pasteable. If an action exists on only one path, give that path and say why. State cost honestly. Remind the reader to use their selected Region. Always include cleanup (cleanup also gets a console and a CLI form where both exist).
- Tables: <div class="table-wrap"><table><thead><tr><th>..</th></tr></thead><tbody>...</tbody></table></div>
- Code: <pre><code>...</code></pre>. Escape &lt; &gt; &amp;. Python and Boto3 for application code. Other formats are welcome where they fit the content: AWS CLI and shell, JSON or ASL, IAM policies, OpenAPI, infrastructure as code. No line limit. Prefer one complete, runnable snippet over several fragments.
- Diagrams: <pre class="mermaid">flowchart LR ...</pre>. The page loads Mermaid itself. Keep diagrams simple and valid.
  QUOTE EVERY node label that contains spaces or punctuation: A["label (with parens)"]. Quote edge labels: -->|"yes"|.
  Aim for 2-4 diagrams per chapter where a picture beats prose.
- Chapter end (last fragment, before </section>):
  <div class="recap"><h3>Chapter recap</h3><ul><li>...</li></ul></div>
  <div class="checkpoint"><h3>Knowledge check</h3><ol><li><p>Scenario question.</p>
    <details><summary>Answer</summary><p>Answer, and why each distractor is wrong.</p></details></li>...</ol></div>
  Give 5 to 6 exam-style scenario questions per chapter that pick the BEST service or pattern under constraints.

## Voice and level
- Write like a book chapter: connected prose, explain WHY, trade-offs, and how components fit. Bullets only for true lists.
- Do not explain basic Python, REST, Docker, or what an LLM, RAG, or prompt is at length. Give a short refresher, then spend the words on the AWS layer.
- Define every AWS term, service, and acronym on first use, in plain words. Do not assume IAM, VPC, or S3 knowledge.
- Frame "when to choose X over Y" explicitly. The exam asks for the BEST option under cost, latency, operations, and compliance constraints.
- Prefer concrete numbers, named features, and API or parameter names. If you are not sure a detail is current, say so briefly or describe it generally. Never invent a quota, price, or console label.
- Style: plain, direct sentences. No emoji. No em dashes. Avoid "not X but Y" framing and filler such as "it's worth noting".
- Length: no fixed word count. Make each chapter as long as the exam skills, the AWS-specific depth, and the labs need, and no longer. For reference, Domain 1 chapters ran roughly 5,000 to 7,000 words of prose.

## Accuracy
Load the matching AWS skills before writing and use them as the source of truth. Use the AWS documentation when a skill is silent.
Boto3 clients: use the exact client name for each service (for example ec2, s3, iam, rds, dynamodb, elbv2, autoscaling, route53, cloudfront, sqs, sns, events, lambda, ecs, kms, cloudwatch, cloudformation, organizations). Check each name against the aws-sdk-python-usage skill or the Boto3 documentation.
````

## 5. Write the chapters

1. Plan the chapter list from the exam guide: one chapter per task, with its skills in the `skills` box. Decide the reading order and where each project workshop goes (section 6).
2. Launch **one writing agent per chapter, in parallel in a single message** (the `Agent` tool; use a fork if available so the agent inherits this context). Give each agent: the parts directory, `CONTRACT.md`, the task's skills copied from the exam guide, the chapter id and file prefix, the Domain 1 guide path for style, the list of earlier-domain chapters it should link to by name and not re-teach, and which skills to load. Tell each agent to write several fragment files and not one huge file.
3. Chapters in a domain build on each other. Tell each agent which neighbouring chapters exist so it can cross-link with `<a href="#t..">` to real ids only.

## 6. Project workshops

Choose the **number of workshops from the domain's needs**. Two or three is the usual range, but use more when the domain's skills split into more connected groups than that, and fewer when one project can exercise them well. Do not pad with a project that repeats another, and do not cram unrelated skills into one project to keep the count down. Group related tasks so each project exercises a connected set of skills, and place each workshop between chapters at the point where its skills have been taught. State the reason for the count in one sentence in the project map's lede. After the last chapter add one closing **project map** chapter. Each workshop is a single fragment, written as `<section class="chapter project" id="project-K">` with this structure:

- Header: eyebrow `Project workshop K · Build after Chapters ...`, title `Project K: ...`, a two-to-three sentence lede, and a `skills` box listing the exam skills practiced.
- `h3` **Problem statement**: a `<div class="brief">` with a concrete scenario, specific requirements, and a short paragraph connecting it to how the exam phrases the same situation.
- `h3` **Solution architecture**: one or two Mermaid diagrams plus prose that walks the data path and names the key decisions and trade-offs.
- `h3` **Technology and services**: a table with columns Piece, What you use, Why this choice, Read first (links to chapter sections).
- `h3` **Build path**: a suggested folder name and an `<ol class="milestones">` of 7 to 10 milestones. Each milestone has a bold name, then one or two sentences. Order them so that something works after every step. Include at least one milestone that measures quality, cost, or latency, and one that tests failure.
- `h3` **Definition of done**: testable statements, as many as the project needs. Each one must be checkable by running something.
- `h3` **Cost, Region, and account notes**: a `warn` callout with the real cost traps, account limits from section 2, and fallbacks, then a short paragraph on expected spend.
- A closing `note` callout of **stretch ideas** that point toward later domains.

Rules for projects:

- Each project is independent with its own folder, as in `AGENTS.md`. When a project builds on an earlier project, say to **copy** the needed modules into the new folder and not import across folders.
- Use Python and Boto3 for application code, and Boto3 before frameworks. Do not fix the deployment target or the infrastructure-as-code tool in advance. In the project's **Technology and services** section, list the realistic options with one line of trade-off each, and mark which one the build path assumes by default, so the reader chooses during implementation. Cover at least:
  - **Compute and hosting:** AWS Lambda (with or without a container image or Lambda Web Adapter), Amazon ECS on AWS Fargate, ECS on EC2, Amazon EKS, AWS App Runner, Amazon EC2, and Step Functions or other managed orchestration where the project is a workflow. Include Docker image packaging where a container is involved. Drop an option only if the project cannot use it, and say why.
  - **Infrastructure as code (in the project's `infra/` folder):** Terraform, AWS CDK, AWS SAM, CloudFormation, or console and CLI scripts for a throwaway run.
  - **Interface to the service:** FastAPI app, API Gateway with Lambda, or a plain script, as the project requires.
  Never imply that the default is the only valid choice.
- Do not depend on services that are closed to new customers or deprecated. Verify availability in the skills.
- Per-project effort estimates are not required. If you give one, label it as an estimate. The project map carries the overall effort guidance.

The **project map** chapter (`id="project-map"`) contains: a table mapping every exam skill in the domain to the project and milestone that practices it, a section on the skills the projects leave out and how to cover them instead (reading, a comparison table, a short lab), a suggested order with effort estimates, an optional capstone that combines the projects (with a Mermaid diagram), and one exam-tip callout about recording design decisions.

### Project plans

After the workshops are written, also write one **plan file per project** and one for the capstone (if you add one) to `.claude/plans/domain{N}-project{K}-<slug>.md`, following the "Plan Writing Standards" in `AGENTS.md` (conceptual explanation, how it works with an example, a "What changes" table, and an implementation checklist per milestone). Plans are derived from the workshops and must not contradict them.

## 7. Verify the facts

After all chapters and projects exist, run a verification pass. Launch parallel agents, each owning a few chapters, and tell each one to:

- Re-check every service name, API and Boto3 call, parameter, quota, price, Region statement, and console label against the loaded `.claude/skills` and, where needed, the AWS documentation.
- Edit the fragments in place to correct wrong details. Replace anything unverifiable with a general description and a "check the console or documentation" note.
- Check that each lab fits the account restrictions from section 2, and add a short note where a service may be unavailable.
- Return a list of what it changed and a list of what it could not verify.

Keep the second list. It goes to the reader in the final message.

## 8. Assemble and validate

Create `$PARTS/order.txt`: the fragment file names, one per line, in reading order. Build the list explicitly. Do not rely on a single `ls` with several patterns, because `ls` sorts all its arguments together and scrambles the order of chapters and projects.

```bash
cd $PARTS
{ ls ch0-*.html 2>/dev/null; ls ch1-*.html; echo p1-project.html; ls ch2-*.html; ... echo pZ-map.html; } > order.txt
cd - >/dev/null
python3 prompts/study-guide-template/build_guide.py --parts $PARTS --out docs/domain/saa-c03-domain$N-study-guide.html
```

The script concatenates head, fragments, and foot, wraps the result in a standalone page with the Mermaid loader, and checks tag balance, duplicate ids, broken in-page links, unfilled placeholders, `/tmp` references, em dashes, unquoted Mermaid labels, and the sidebar script syntax. Fix every reported problem in the fragments and rebuild until it exits cleanly.

The output needs an internet connection to load the fonts and Mermaid from their CDNs. It does not depend on the scratch directory.

## 9. Delivering the result

- If the `Artifact` tool is available, you may try to publish the file once. If it is refused (for example because the session authenticates with `ANTHROPIC_AUTH_TOKEN` and not a claude.ai login), do not retry. Deliver the local file.
- Do not claim the page was tested in a browser unless you actually opened it. Say that structure and syntax were validated and the diagrams were not visually checked.
- Finish with a short message: the output path, what the document contains (chapters and projects), what the verification pass corrected, the list of items that remain unverified, and any account restrictions that may affect specific labs. Offer follow-ups (publishing, aligning labs to the account) and do not start them unprompted.
- Keep the scratch directory. Mention that it is the source for regeneration and that `/tmp` is cleared on reboot.

## 10. Quality bar

- A reader with the Domain 1 guide in hand should find this one familiar: same components, same tone, same depth.
- Every exam skill listed in the exam guide for the domain is taught somewhere, and every skill appears in the project map.
- Every lab has cost, time, prerequisites, and cleanup. Every cost trap is called out.
- No invented specifics. When in doubt, hedge or leave it out.
- The sidebar's hide and show button must keep the reader's place. Hiding the sidebar changes the text width and the text reflows, so the page can jump to another section. The template's `readingAnchor` and `restoreAnchor` functions in `shell-foot.html` prevent this: they record the block at the top of the window, then scroll it back into place after the toggle, and they focus the buttons with `preventScroll`. Do not remove or simplify them when editing the shell. If you build the script by another route, include the same behavior and check it in a browser (hide and show the sidebar in the middle of a chapter, near a diagram or table and near the top of the page, and confirm the reading point does not move). If you cannot open a browser, say so in the final message. The hide button must also stay visible while the sidebar contents scroll: it is `position: sticky` inside the scrolling `.toc` and must not be `position: absolute`, which scrolls away with the contents. Check this by scrolling the sidebar to the bottom and confirming the button is still at the top.
