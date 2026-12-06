import type { Workspace, WorkflowRun, Ticket, WorkflowStep } from "./model";

export function stepDocs(
  db: Workspace,
  r: WorkflowRun,
  t: Ticket,
  s: WorkflowStep,
) {
  const tpl = db.templates.find((t) => t.id === r.templateId)!,
    ana = t.analysis || {},
    item = t.evidence || [],
    allowed = db.knowledge
      .filter((k) => k.project === t.project && k.type !== "Unapproved")
      .map((k) => {
        const keywords = [
          ...(t.tags || []),
          ...(t.service || "").split(/[\/\s-]+/),
        ]
          .filter((x) => x.length > 2)
          .map((x) => x.toLowerCase());
        const content = [k.title, k.summary, ...(k.tags || [])]
          .join(" ")
          .toLowerCase();
        return {
          k,
          score: keywords.reduce(
            (n, w) => n + (content.includes(w) ? 1 : 0),
            0,
          ),
        };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)
      .map((x) => x.k);
  const scope = `**Project:** ${t.project}  \n**Ticket:** ${t.id} — ${t.title}  \n**Workflow:** ${tpl.name} v${r.version}  \n**Step:** ${s.name} · Attempt ${s.attempt}`;
  const isExternal = /JIRA|GRANT|DEPLOY|ALLOCAT/i.test(s.name),
    isPolicy = /APPROVAL|REVIEW|VERIFY|POLICY/i.test(s.name),
    stepIntent = isExternal
      ? "Produce a safe, reviewable action draft. No external mutation is authorised by this artifact."
      : isPolicy
        ? "Check evidence, conditions, requester scope, and approval eligibility before progressing."
        : "Analyse the input and produce evidence-linked findings and a concrete next action.";
  const checklines = (t.acceptance || []).map((x) => `- [ ] ${x}`).join("\n");
  const formatEv = item
    .map(
      (x, i) =>
        `${i + 1}. **${x.id} — ${x.title}** (${x.kind}, ${x.time})\n   - Observed excerpt: \`${String(x.excerpt).replaceAll("\n", " | ").replaceAll("`", "").slice(0, 240)}\`\n   - Evidence is synthetic; confirm against authorised source before acting.`,
    )
    .join("\n\n");
  const input = `# Input.md — ${s.name}\n\n> ${stepIntent}\n\n${scope}\n\n## 1. Business request\n\n${t.description}\n\n## 2. Operational context\n\n| Field | Confirmed value |\n|---|---|\n| Service | ${t.service} |\n| Environment | ${t.environment} |\n| Impact | ${t.impact} |\n| Urgency | ${t.urgency} |\n| Current status | ${t.status} |\n| Priority | ${t.priority} |\n| Responsible team | ${t.assignee} |\n\n## 3. Expected behaviour\n\n${t.expected}\n\n## 4. Actual observed behaviour\n\n${t.actual}\n\n## 5. Evidence available to the worker\n\n${formatEv || "- No verified evidence available; identify missing sources."}\n\n## 6. Approved knowledge references\n\n${allowed.map((k) => `- **${k.id}** — ${k.title} (${k.source})`).join("\n")}\n\n## 7. Step-specific output requirements\n\n${(tpl.expectedOutputs || []).map((x) => `- ${x}`).join("\n")}\n\n## 8. Quality criteria\n\n${checklines}\n\n## 9. Scope and safety\n\n- This is a synthetic example, not live engineering evidence.\n- Do not assume a plausible root cause is confirmed.\n- No Jira, environment, inventory or access writes before verified approval.\n`;
  const note =
    s.attempt > 1
      ? `\n## Rework history\n\nReviewer requested improvement: **${s.feedback || "Clarify the evidence and next steps."}**\n\nThis is a revised prototype document, not a real model execution.\n`
      : "";
  const output = `# Output.md — ${s.name}\n\n> **Status:** ${s.status} · **Attempt:** ${s.attempt} · **Evidence type:** synthetic, illustrative\n\n${scope}\n\n## 1. Plain-English summary\n\n${t.impact} The worker has assessed the ${t.service} request and prepared a cautious recommendation for **${t.assignee}**.\n\n## 2. What was observed\n\n| Expected | Actual |\n|---|---|\n| ${String(t.expected).replaceAll("|", "/")} | ${String(t.actual).replaceAll("|", "/")} |\n\n## 3. Findings and hypotheses\n\n${(ana.hypotheses || []).map((x, i) => `${i + 1}. **Hypothesis ${i + 1}:** ${x} — **Not confirmed until validated.**`).join("\n\n") || "More evidence is required."}\n\n## 4. Evidence references\n\n${formatEv || "- Evidence gathering is still required."}\n\n## 5. Recommended next steps\n\n${(ana.nextActions || []).map((x, i) => `${i + 1}. ${x}`).join("\n")}\n\n## 6. Open questions and limitations\n\n${(ana.missing || []).length ? (ana.missing || []).map((x) => `- **Missing:** ${x}`).join("\n") : "- No critical missing fields have been identified in this sample."}\n${(ana.risks || []).map((x) => `- **Risk:** ${x}`).join("\n")}\n\n## 7. Acceptance criteria for human review\n\n${checklines}\n\n## 8. Approval boundaries\n\n- The AI worker does not make the final approval or decide business priority.\n- The reviewer should verify evidence, impact and the exact proposed action.\n- External Jira and operational changes require a separate authorised action gate.\n${note}`;
  const pkg = `# Review-Package.md — ${t.id}\n\n${scope}\n\n## Reviewer decision overview\n\n**Current status:** ${s.status}  \n**Attempt:** ${s.attempt}  \n**Reviewer comments:** ${s.feedback || "No comments yet"}\n\n## Request and expected result\n\n${t.description}\n\n**Expected:** ${t.expected}\n\n**Actual:** ${t.actual}\n\n## Summary of proposed findings\n\n${(ana.hypotheses || []).map((x) => `- ${x} (needs verification)`).join("\n")}\n\n## Verify before approval\n\n${checklines}\n\n## Action choices\n\n- **Approve:** All evidence and acceptance checks are satisfied; advance the workflow.\n- **Request Rework:** Explain which findings or evidence need correction; retain old attempt history.\n- **Reject:** Stop the workflow or escalate according to policy.\n\n## Supporting sources\n\n${formatEv || "No documents attached."}\n`;
  return { input, output, package: pkg };
}
