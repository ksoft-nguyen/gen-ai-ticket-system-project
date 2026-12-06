import { test, caseTest, expect } from "../../fixtures/test";
import { object, rows, text } from "../../fixtures/environment";
import { cloneTemplate, publishDraft } from "../../utils/templates";

test(
  ...caseTest("WT-01", {}, async ({ system: s }) => {
    const app = await s.app("admin");
    await app.navigate("templates");
    const versions = (
      await (await s.api("admin")).list("templates", { query: { limit: 100 } })
    ).filter(
      (v) =>
        v.projectId === s.env.fixture.payProject && v.status === "PUBLISHED",
    );
    expect(new Set(versions.map((v) => v.templateId)).size).toBe(
      s.env.fixture.publishedTemplateCount,
    );
    for (const versionId of Object.values(s.env.fixture.templates))
      expect(versions.map((v) => v.id)).toContain(versionId);
    await expect(
      app.page
        .getByRole("columnheader", { name: "Version", exact: true })
        .first(),
    ).toBeVisible();
    const template = await (
      await s.api("admin")
    ).get("templateVersion", {
      params: { versionId: s.env.fixture.templates.SOFTWARE_SUPPORT! },
    });
    expect(template.definition).toBeTruthy();
    expect(template.reviewPolicy).toBeTruthy();
  }),
);
test(
  ...caseTest("WT-02", { smoke: true }, async ({ system: s }) => {
    const ticket = await s.create(),
      instance = await s.start(ticket, true);
    expect(instance.templateVersionId).toBe(
      s.env.fixture.templates.SOFTWARE_SUPPORT,
    );
    const expected = await (
      await s.api()
    ).get("templateVersion", {
      params: { versionId: text(instance.templateVersionId) },
    });
    expect(expected.status).toBe("PUBLISHED");
    expect(rows(instance.steps).map((step) => object(step.node).name)).toEqual(
      rows(object(expected.definition).nodes)
        .filter((n) => !["start", "end"].includes(String(n.kind)))
        .map((n) => n.name),
    );
  }),
);
test(
  ...caseTest("WT-03", {}, async ({ system: s }) => {
    const api = await s.api("admin"),
      versionId = s.env.fixture.templates.SOFTWARE_SUPPORT!,
      before = await api.get("templateVersion", { params: { versionId } }),
      app = await s.app("admin");
    await app.openTemplate(versionId);
    await expect(
      app.page.getByRole("button", {
        name: "Save draft definition",
        exact: true,
      }),
    ).toHaveCount(0);
    await api.send("saveDefinition", {
      params: { versionId },
      version: before.revision,
      body: object(before.definition),
      expected: [409],
    });
    expect(
      (await api.get("templateVersion", { params: { versionId } }))
        .definitionHash,
    ).toBe(before.definitionHash);
  }),
);
test(
  ...caseTest("WT-04", {}, async ({ system: s }) => {
    const app = await s.app("admin"),
      versionId = s.env.fixture.templates.SOFTWARE_SUPPORT!,
      api = await s.api("admin"),
      original = await api.get("templateVersion", { params: { versionId } });
    await app.openTemplate(versionId);
    await app.page
      .getByLabel("New version", { exact: true })
      .fill("e2e-" + s.namespace.slice(-8));
    await app.page
      .getByRole("button", { name: "Clone as draft", exact: true })
      .click();
    await expect(app.page).not.toHaveURL(
      new RegExp(encodeURIComponent(versionId) + "$"),
    );
    const newId = decodeURIComponent(
      new URL(app.page.url()).pathname.split("/").at(-1)!,
    );
    s.track("template-version", newId);
    const draft = await api.get("templateVersion", {
      params: { versionId: newId },
    });
    expect(draft.status).toBe("DRAFT");
    expect(draft.definition).toEqual(original.definition);
    expect(
      (await api.get("templateVersion", { params: { versionId } }))
        .definitionHash,
    ).toBe(original.definitionHash);
    await expect(
      app.page.getByRole("button", {
        name: "Save draft definition",
        exact: true,
      }),
    ).toBeVisible();
  }),
);
test(
  ...caseTest("WT-05", {}, async ({ system: s }) => {
    const { api, draft } = await cloneTemplate(s),
      app = await s.app("admin"),
      definition = structuredClone(object(draft.definition)),
      nodes = rows(definition.nodes),
      edges = rows(definition.edges);
    const beforeEnd = edges.find(
      (e) => e.to === nodes.find((n) => n.kind === "end")?.id,
    )!;
    definition.nodes = [
      ...nodes,
      {
        id: "e2e-task",
        name: "Verify approved diagnostics",
        kind: "task",
        config: { operation: "action-draft" },
      },
    ];
    definition.edges = [
      ...edges.filter((e) => e !== beforeEnd),
      { from: beforeEnd.from, to: "e2e-task" },
      { from: "e2e-task", to: beforeEnd.to },
    ];
    await app.openTemplate(text(draft.id));
    await app.page
      .getByLabel("Nodes, connections and review policy")
      .fill(JSON.stringify(definition));
    await app.page
      .getByRole("button", { name: "Save draft definition", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (
            await api.get("templateVersion", {
              params: { versionId: text(draft.id) },
            })
          ).revision,
      )
      .toBe(Number(draft.revision) + 1);
    const saved = await api.get("templateVersion", {
      params: { versionId: text(draft.id) },
    });
    expect(rows(object(saved.definition).nodes).map((n) => n.name)).toContain(
      "Verify approved diagnostics",
    );
    expect(
      (
        await api.get("validateTemplate", {
          params: { versionId: text(draft.id) },
        })
      ).valid,
    ).toBe(true);
  }),
);
test(
  ...caseTest("WT-06", {}, async ({ system: s }) => {
    const { api, draft } = await cloneTemplate(s),
      definition = object(draft.definition);
    definition.nodes = rows(definition.nodes).map((n) =>
      n.kind === "end"
        ? { ...n, kind: "task", config: { operation: "action-draft" } }
        : n,
    );
    const saved = await api.get("saveDefinition", {
      params: { versionId: text(draft.id) },
      version: draft.revision,
      body: definition,
    });
    const result = await api.get("validateTemplate", {
      params: { versionId: text(draft.id) },
    });
    expect(result.valid).toBe(false);
    expect(JSON.stringify(result)).toMatch(/end/i);
    await api.send("reviewTemplate", {
      params: { versionId: text(draft.id) },
      expected: [422],
    });
    expect(
      (
        await api.get("templateVersion", {
          params: { versionId: text(saved.id) },
        })
      ).status,
    ).toBe("DRAFT");
    const app = await s.app("admin");
    await app.openTemplate(text(draft.id));
    await app.page
      .getByRole("button", { name: "Validate graph", exact: true })
      .click();
    await expect(app.page.getByRole("dialog")).toContainText(/end/i);
    await app.page
      .getByRole("button", { name: "Close dialog", exact: true })
      .click();
    await expect(
      app.page.getByRole("button", {
        name: "Request publication review",
        exact: true,
      }),
    ).toBeDisabled();
  }),
);
test(
  ...caseTest("WT-07", {}, async ({ system: s }) => {
    const { draft } = await cloneTemplate(s),
      published = await publishDraft(s, draft),
      app = await s.app("reviewer");
    await app.openTemplate(text(published.id));
    await expect(
      app.page.getByText("PUBLISHED", { exact: true }).first(),
    ).toBeVisible();
    const audit = await s.audit(text(draft.id));
    expect(audit.length).toBeGreaterThan(0);
    await expect(
      app.page.getByRole("button", {
        name: "Save draft definition",
        exact: true,
      }),
    ).toHaveCount(0);
  }),
);
test(
  ...caseTest("WT-08", {}, async ({ system: s }) => {
    const { api, original, draft } = await cloneTemplate(s),
      exported = await api.get("exportTemplate", {
        params: { versionId: text(original.id) },
      });
    const definition = object(
      exported.definition ?? object(exported.template).definition,
    );
    await api.get("saveDefinition", {
      params: { versionId: text(draft.id) },
      version: draft.revision,
      body: definition,
    });
    const current = await api.get("templateVersion", {
      params: { versionId: text(draft.id) },
    });
    expect(object(current.definition)).toEqual(definition);
    const invalid = {
      ...definition,
      nodes: rows(definition.nodes).map((n, i) =>
        i === 1 ? { ...n, kind: "execute-arbitrary-code" } : n,
      ),
    };
    await api.send("saveDefinition", {
      params: { versionId: text(draft.id) },
      version: current.revision,
      body: invalid,
      expected: [400, 422],
    });
    expect(
      (
        await api.get("templateVersion", {
          params: { versionId: text(draft.id) },
        })
      ).definitionHash,
    ).toBe(current.definitionHash);
    const app = await s.app("admin");
    await app.openTemplate(text(original.id));
    await app.page
      .getByRole("button", { name: "Prepare JSON export", exact: true })
      .click();
    await expect(
      app.page.getByRole("button", { name: "Download", exact: true }),
    ).toBeVisible();
  }),
);
