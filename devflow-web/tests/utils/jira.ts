import { expect, type TestSystem } from "../fixtures/test";
import { object, rows, text } from "../fixtures/environment";
export async function jiraDraft(s: TestSystem) {
  const scenario = await s.control.provision("jira-approved-artifacts"),
    api = await s.api("admin");
  const created = await api.get("createDraft", {
    params: { ticketId: text(scenario.resources.ticketId) },
    body: {
      connectorId: scenario.resources.connectorId,
      artifactIds: scenario.resources.artifactIds,
      issueType: "Bug",
      title: s.namespace + " verified defect",
      description:
        "Synthetic verified findings from the independently approved investigation.",
    },
  });
  s.track("jira-draft", created.id);
  const draft = await api.get("draft", {
      params: { draftId: text(created.id) },
    }),
    revision = rows(draft.revisions).find(
      (r) => r.id === draft.currentRevisionId,
    )!;
  expect(revision).toBeTruthy();
  expect(object(revision.exactPayload).projectKey).toBe(
    scenario.expected.sandboxProjectKey,
  );
  return { scenario, api, draft, revision };
}
