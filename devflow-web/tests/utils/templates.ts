import { randomUUID } from "node:crypto";
import { expect, type TestSystem } from "../fixtures/test";
import { object, text, type Json } from "../fixtures/environment";
export async function cloneTemplate(s: TestSystem) {
  const api = await s.api("admin"),
    versionId = s.env.fixture.templates.SOFTWARE_SUPPORT!;
  const original = await api.get("templateVersion", { params: { versionId } });
  const draft = await api.get("cloneTemplate", {
    params: { versionId },
    body: {
      version: "e2e-" + randomUUID().slice(0, 8),
      name: s.namespace + " investigation",
    },
  });
  s.track("template-version", draft.id);
  return { api, original, draft };
}
export async function publishDraft(s: TestSystem, draft: Json) {
  const author = await s.api("admin"),
    versionId = text(draft.id);
  expect(
    (await author.get("validateTemplate", { params: { versionId } })).valid,
  ).toBe(true);
  const request = await author.get("reviewTemplate", { params: { versionId } });
  s.track("review", request.id);
  const reviewer = await s.api("reviewer"),
    review = await reviewer.get("review", {
      params: { reviewId: text(request.id) },
    });
  await author.send("decision", {
    params: { reviewId: text(review.id) },
    body: s.decision(review),
    expected: [403],
  });
  await reviewer.get("decision", {
    params: { reviewId: text(review.id) },
    body: s.decision(review),
  });
  const published = await reviewer.get("templateVersion", {
    params: { versionId },
  });
  expect(published.status).toBe("PUBLISHED");
  expect(object(published.definition)).toEqual(object(draft.definition));
  return published;
}
