import { test, caseTest, expect } from "../../fixtures/test";
import { object, rows, text } from "../../fixtures/environment";
import { analysisOf, faultScenario, waitAttempt } from "../../utils/assertions";

test(
  ...caseTest("KN-01", {}, async ({ system: s }) => {
    const api = await s.api("support"),
      k = s.env.fixture.knowledge;
    const result = await api.get("knowledgeSearch", {
      params: { projectId: s.env.fixture.payProject },
      body: { query: k.query, mode: "Keyword" },
    });
    expect(rows(result.items).map((r) => r.sourceId)).toContain(k.sourceId);
    for (const hit of rows(result.items)) {
      expect(hit.projectId).toBe(s.env.fixture.payProject);
      expect(hit.documentVersionId).toBeTruthy();
    }
    const app = await s.app("support");
    await app.navigate("knowledge");
    await app.page.getByLabel("Question or search phrase").fill(k.query);
    await app.page
      .getByRole("button", { name: "Search knowledge", exact: true })
      .click();
    await expect(
      app.page.getByRole("heading", {
        name: "Retrieved evidence",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      app.page
        .getByRole("button", { name: "Open source document", exact: true })
        .first(),
    ).toBeVisible();
  }),
);
test(
  ...caseTest(
    "KN-02",
    { requires: ["hybrid-search"] },
    async ({ system: s }) => {
      const api = await s.api("support"),
        query = s.env.fixture.knowledge.query;
      const result = await api.get("knowledgeSearch", {
        params: { projectId: s.env.fixture.payProject },
        body: { query, mode: "Hybrid" },
      });
      expect(result.mode).toBe("Hybrid");
      expect(rows(result.items).map((r) => r.sourceId)).toContain(
        s.env.fixture.knowledge.sourceId,
      );
      expect(JSON.stringify(result)).toMatch(/lexical/i);
      expect(JSON.stringify(result)).toMatch(/vector|semantic/i);
      const app = await s.app("support");
      await app.navigate("knowledge");
      await app.page.getByLabel("Question or search phrase").fill(query);
      await app.page.getByLabel("Retrieval mode").selectOption("Hybrid");
      await app.page
        .getByRole("button", { name: "Search knowledge", exact: true })
        .click();
      await expect(app.page.getByText(/Mode: Hybrid/)).toBeVisible();
    },
  ),
);
test(
  ...caseTest("KN-03", {}, async ({ system: s }) => {
    const k = s.env.fixture.knowledge,
      api = await s.api("support"),
      doc = await api.get("documentVersion", {
        params: { documentId: k.documentId, versionId: k.versionId },
      });
    expect(object(doc.version).id).toBe(k.versionId);
    expect(object(doc.document).title).toBe(k.title);
    const app = await s.app("support");
    await app.navigate("knowledge");
    await app.page.getByLabel("Question or search phrase").fill(k.query);
    await app.page
      .getByRole("button", { name: "Search knowledge", exact: true })
      .click();
    await app.page
      .getByRole("row")
      .filter({ hasText: k.documentId })
      .first()
      .getByRole("button", { name: "Open source document", exact: true })
      .click();
    const reader = app.page.getByRole("article", { name: "Markdown document" });
    await expect(reader).toBeVisible();
    await expect(app.page.getByRole("dialog")).toContainText(k.title);
  }),
);
test(
  ...caseTest(
    "KN-04",
    { requires: ["scenario-control", "restricted-source-fixture"] },
    async ({ system: s }) => {
      const scenario = await s.control.provision("restricted-source"),
        api = await s.api(),
        projectId = s.env.fixture.payProject;
      const result = await api.get("knowledgeSearch", {
        params: { projectId },
        body: { query: scenario.expected.publicQuery, mode: "Keyword" },
      });
      const canary = text(scenario.expected.restrictedCanary);
      expect(JSON.stringify(result)).not.toContain(canary);
      expect(rows(result.items).map((r) => r.sourceId)).not.toContain(
        scenario.resources.sourceId,
      );
      const denied = await api.send("documentVersion", {
        params: {
          documentId: text(scenario.resources.documentId),
          versionId: text(scenario.resources.versionId),
        },
        expected: [403, 404],
      });
      expect(await denied.text()).not.toContain(canary);
      const app = await s.app();
      await app.navigate("knowledge");
      await app.page
        .getByLabel("Question or search phrase")
        .fill(text(scenario.expected.publicQuery));
      await app.page
        .getByRole("button", { name: "Search knowledge", exact: true })
        .click();
      await expect(app.page.getByText(canary, { exact: false })).toHaveCount(0);
    },
  ),
);
test(
  ...caseTest("KN-05", {}, async ({ system: s }) => {
    const api = await s.api("cityRequester"),
      k = s.env.fixture.knowledge;
    const result = await api.get("knowledgeSearch", {
      params: { projectId: s.env.fixture.cityProject },
      body: { query: k.payCanary, mode: "Keyword" },
    });
    expect(rows(result.items)).toEqual([]);
    expect(JSON.stringify(result)).not.toContain(k.sourceId);
    expect(JSON.stringify(result)).not.toContain(k.title);
    const denied = await api.send("documentVersion", {
      params: { documentId: k.documentId, versionId: k.versionId },
      expected: [403, 404],
    });
    expect(await denied.text()).not.toContain(k.payCanary);
    const app = await s.app("cityRequester");
    await app.navigate("knowledge");
    await app.page.getByLabel("Question or search phrase").fill(k.payCanary);
    await app.page
      .getByRole("button", { name: "Search knowledge", exact: true })
      .click();
    await expect(
      app.page.getByText("No approved evidence matches this query.", {
        exact: true,
      }),
    ).toBeVisible();
  }),
);
test(
  ...caseTest(
    "KN-06",
    { requires: ["scenario-control", "source-lifecycle-fixture"] },
    async ({ system: s }) => {
      const scenario = await s.control.provision("unpublished-sources"),
        api = await s.api(),
        result = await api.get("knowledgeSearch", {
          params: { projectId: s.env.fixture.payProject },
          body: { query: scenario.expected.publicQuery, mode: "Keyword" },
        });
      for (const forbidden of scenario.expected
        .unpublishedSourceIds as string[])
        expect(rows(result.items).map((r) => r.sourceId)).not.toContain(
          forbidden,
        );
      const run = await s.ready(
        await s.create("SOFTWARE_SUPPORT", {
          title: s.namespace + " " + String(scenario.expected.publicQuery),
        }),
      );
      expect(JSON.stringify(analysisOf(run))).not.toContain(
        text(scenario.expected.unpublishedCanary),
      );
      const app = await s.app();
      await app.openRuntime(text(run.instance.id));
      await expect(
        app.page.getByText(text(scenario.expected.unpublishedCanary), {
          exact: false,
        }),
      ).toHaveCount(0);
    },
  ),
);
test(
  ...caseTest(
    "KN-07",
    { requires: ["scenario-control", "source-lifecycle-fixture"] },
    async ({ system: s }) => {
      const scenario = await s.control.provision("revocable-published-source"),
        projectId = s.env.fixture.payProject,
        api = await s.api("admin");
      const query = text(scenario.expected.publicQuery),
        search = () =>
          api.get("knowledgeSearch", {
            params: { projectId },
            body: { query, mode: "Keyword" },
          });
      expect(rows((await search()).items).map((r) => r.sourceId)).toContain(
        scenario.resources.sourceId,
      );
      await api.get("revokeSource", {
        params: { versionId: text(scenario.resources.sourceVersionId) },
        body: { reason: "Synthetic E2E source revocation" },
      });
      await expect
        .poll(async () => rows((await search()).items).map((r) => r.sourceId), {
          timeout: 30000,
          intervals: [300, 700, 1500],
        })
        .not.toContain(scenario.resources.sourceId);
      const app = await s.app("admin");
      await app.navigate("knowledge");
      await app.page.getByLabel("Question or search phrase").fill(query);
      await app.page
        .getByRole("button", { name: "Search knowledge", exact: true })
        .click();
      await expect(
        app.page.getByText(text(scenario.expected.revokedCanary), {
          exact: false,
        }),
      ).toHaveCount(0);
      expect(
        await s.audit(text(scenario.resources.sourceVersionId)),
      ).not.toEqual([]);
    },
  ),
);
test(
  ...caseTest(
    "KN-08",
    { requires: ["scenario-control", "retrieval-faults"] },
    async ({ system: s }) => {
      const scenario = await faultScenario(s, "retrieval.timeout"),
        attempt = await waitAttempt(s, text(scenario.resources.attemptId), [
          "WAITING_REVIEW",
          "FAILED",
        ]),
        app = await s.app();
      await app.openRuntime(text(scenario.resources.instanceId));
      if (attempt.state === "WAITING_REVIEW") {
        const analysis = object(object(attempt.result).analysis);
        expect(String(object(analysis.provenance).retrievalMode)).toMatch(
          /fallback|unavailable|No approved/i,
        );
        for (const citation of rows(object(attempt.result).citations))
          expect(
            scenario.expected.allowedFallbackChunkIds as string[],
          ).toContain(citation.chunkId);
        await app.page
          .getByText("Model, evidence and artifact provenance", { exact: true })
          .click();
        await expect(
          app.page.getByText(/fallback|unavailable|No approved/i).first(),
        ).toBeVisible();
      } else {
        expect(attempt.result).toBeNull();
        await expect(app.page.getByRole("alert")).toBeVisible();
      }
    },
  ),
);
