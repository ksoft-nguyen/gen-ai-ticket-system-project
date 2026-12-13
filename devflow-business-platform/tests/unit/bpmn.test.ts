import { describe, expect, it } from "vitest";
import { BpmnModdle, type ModdleElement } from "bpmn-moddle";
import { compileBpmn, legacyBpmn } from "../../dist/workspace/bpmn.js";
import { devflowBpmnDescriptor } from "../../dist/contracts/bpmn.js";
import { workspaceRoutes } from "../../dist/contracts/workspace.js";
import {
  WorkspaceService,
  digest,
  validateLinearDefinition,
} from "../../dist/workspace/workspace.service.js";
import { CopilotMemoryStore } from "../support/copilot-store.js";

const definition = {
  nodes: [
    {
      id: "start",
      name: "Start",
      kind: "start",
      config: {},
      position: { x: 70, y: 180 },
    },
    {
      id: "triage",
      name: "Investigate <incident> & verify",
      kind: "ai",
      config: {
        operation: "investigate",
        aiCapabilities: [
          "summarize",
          "classify",
          "retrieve",
          "render_markdown",
          "rework",
        ],
        checklistVersionId: "quality-v2",
      },
      position: { x: 280, y: 180 },
    },
    {
      id: "end",
      name: "End",
      kind: "end",
      config: {},
      position: { x: 490, y: 180 },
    },
  ],
  edges: [
    { from: "start", to: "triage" },
    { from: "triage", to: "end" },
  ],
  reviewPolicy: { requireIndependentReviewer: true },
};
async function xml() {
  return legacyBpmn(definition, "Reviewed incident");
}
async function change(
  edit: (moddle: BpmnModdle, all: Record<string, ModdleElement>) => void,
) {
  const moddle = new BpmnModdle({ devflow: devflowBpmnDescriptor });
  const parsed = await moddle.fromXML(await xml());
  edit(moddle, parsed.elementsById);
  return (await moddle.toXML(parsed.rootElement, { format: true })).xml;
}
function fixture(status = "DRAFT") {
  const store = new CopilotMemoryStore();
  store.tables = {
    users: [
      { id: "author", tenant_id: "tenant", status: "ACTIVE" },
      { id: "reader", tenant_id: "tenant", status: "ACTIVE" },
    ],
    projects: [{ id: "project", tenant_id: "tenant", settings: {} }],
    memberships: [
      {
        project_id: "project",
        user_id: "author",
        role: "ADMIN",
        status: "ACTIVE",
      },
      {
        project_id: "project",
        user_id: "reader",
        role: "REQUESTER",
        status: "ACTIVE",
      },
    ],
    templates: [{ id: "template", project_id: "project", tenant_id: "tenant" }],
    template_versions: [
      {
        id: "version",
        template_id: "template",
        tenant_id: "tenant",
        project_id: "project",
        owner_id: "author",
        name: "Incident workflow",
        status,
        revision: 1,
        version: "1.0",
        definition: structuredClone(definition),
        definition_hash: digest(definition),
      },
    ],
  };
  const service = new WorkspaceService(store);
  const call = (
    operation: string,
    body = {},
    headers = {},
    userId = "author",
  ) =>
    service.handle(
      { userId, tenantId: "tenant" },
      operation,
      { versionId: "version" },
      body,
      {},
      { idempotencyKey: crypto.randomUUID(), ifMatch: "1", ...headers },
    );
  return { store, service, call };
}

describe("BPMN parser and reviewed execution profile", () => {
  it("round-trips legacy names, complete AI policy, geometry and review policy without mutating the source", async () => {
    const original = structuredClone(definition),
      content = await xml();
    const result = await compileBpmn(content);
    expect(result.issues).toEqual([]);
    expect(result.definition.bpmnXml).toBe(content);
    expect(result.definition.nodes).toEqual(
      definition.nodes.map((node) => ({
        ...node,
        bpmnType:
          node.kind === "start"
            ? "bpmn:StartEvent"
            : node.kind === "end"
              ? "bpmn:EndEvent"
              : "bpmn:ServiceTask",
      })),
    );
    expect(result.definition.reviewPolicy).toEqual(definition.reviewPolicy);
    expect(validateLinearDefinition(result.definition)).toEqual([]);
    expect(definition).toEqual(original);
  });
  it("adapts reserved/invalid legacy IDs without duplicate diagram identifiers", async () => {
    const source = {
      ...definition,
      nodes: definition.nodes.map((n) => ({
        ...n,
        id:
          n.id === "triage"
            ? "DevflowShape_0"
            : n.id === "start"
              ? "123 invalid"
              : n.id,
      })),
      edges: [
        { from: "123 invalid", to: "DevflowShape_0" },
        { from: "DevflowShape_0", to: "end" },
      ],
    };
    const result = await compileBpmn(await legacyBpmn(source, "Identifiers"));
    expect(result.issues).toEqual([]);
    expect(validateLinearDefinition(result.definition)).toEqual([]);
  });
  it.each([
    [
      "DTD",
      '<!DOCTYPE definitions [<!ENTITY secret SYSTEM "file:///etc/passwd">]>',
    ],
    ["entity", '<!ENTITY secret "content">'],
    [
      "stylesheet",
      '<?xml-stylesheet href="https://example.invalid/style.xsl"?>',
    ],
  ])("rejects %s declarations before parsing", async (_, prefix) => {
    await expect(compileBpmn(prefix + (await xml()))).rejects.toMatchObject({
      code: "INVALID_BPMN",
      status: 422,
    });
  });
  it("rejects oversized and malformed documents", async () => {
    await expect(compileBpmn("x".repeat(120001))).rejects.toMatchObject({
      code: "INVALID_BPMN",
    });
    await expect(compileBpmn("<bpmn:definitions>")).rejects.toMatchObject({
      code: "INVALID_BPMN",
    });
  });
  it("rejects duplicate IDs and unresolved sequence references", async () => {
    await expect(
      compileBpmn((await xml()).replace('id="end"', 'id="start"')),
    ).rejects.toMatchObject({ code: "INVALID_BPMN" });
    await expect(
      compileBpmn(
        (await xml()).replace('targetRef="triage"', 'targetRef="missing"'),
      ),
    ).rejects.toMatchObject({ code: "INVALID_BPMN" });
  });
  it("preserves gateway models as drafts and identifies the unsupported element", async () => {
    const gateway = {
      ...definition,
      nodes: definition.nodes.map((n) =>
        n.id === "triage" ? { ...n, kind: "gateway", config: {} } : n,
      ),
    };
    const content = await legacyBpmn(gateway, "Gateway draft"),
      result = await compileBpmn(content);
    expect(result.definition.bpmnXml).toBe(content);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        elementId: "triage",
        code: "UNSUPPORTED_ELEMENT",
      }),
    );
  });
  it.each(["timer", "multi-instance", "resource binding", "condition"])(
    "detects unsupported %s execution semantics",
    async (feature) => {
      const content = await change((moddle, all) => {
        if (feature === "timer")
          all.start!.eventDefinitions = [
            moddle.create("bpmn:TimerEventDefinition"),
          ];
        if (feature === "multi-instance")
          all.triage!.loopCharacteristics = moddle.create(
            "bpmn:MultiInstanceLoopCharacteristics",
          );
        if (feature === "resource binding")
          all.triage!.resources = [
            moddle.create("bpmn:Performer", { id: "Performer_1" }),
          ];
        if (feature === "condition")
          Object.values(all).find(
            (e) => e.$type === "bpmn:SequenceFlow",
          )!.conditionExpression = moddle.create("bpmn:FormalExpression", {
            body: "ticket.priority === 'P1'",
          });
      });
      expect((await compileBpmn(content)).issues.length).toBeGreaterThan(0);
    },
  );
  it.each(["two pools", "participant multiplicity"])(
    "blocks %s semantics while preserving their BPMN draft",
    async (feature) => {
      const content = await change((moddle, all) => {
        const participants = [
          moddle.create("bpmn:Participant", {
            id: "Pool_1",
            processRef: all.Process_DevFlow,
          }),
        ];
        if (feature === "two pools")
          participants.push(
            moddle.create("bpmn:Participant", {
              id: "Pool_2",
              processRef: all.Process_DevFlow,
            }),
          );
        else
          participants[0]!.participantMultiplicity = moddle.create(
            "bpmn:ParticipantMultiplicity",
            { minimum: 1, maximum: 2 },
          );
        const collaboration = moddle.create("bpmn:Collaboration", {
          id: "Collaboration_1",
          participants,
        });
        const root = all.Definitions_DevFlow!;
        root.rootElements = [
          ...(root.rootElements as ModdleElement[]),
          collaboration,
        ];
      });
      const result = await compileBpmn(content);
      expect(result.definition.bpmnXml).toBe(content);
      expect(result.issues.map((issue) => issue.code)).toContain(
        feature === "two pools"
          ? "COLLABORATION_EXECUTION"
          : "PARTICIPANT_EXECUTION",
      );
    },
  );
  it("requires explicit process execution eligibility and a compatible executor", async () => {
    const content = await change((_, all) => {
      all.Process_DevFlow!.isExecutable = false;
      all.triage!.set("devflow:operation", "shell-command");
    });
    expect((await compileBpmn(content)).issues.map((i) => i.code)).toEqual(
      expect.arrayContaining(["NOT_EXECUTABLE", "EXECUTOR_MAPPING"]),
    );
  });
  it("keeps diagram-only artifacts and documentation without turning them into runtime steps", async () => {
    const content = await change((moddle, all) => {
      const process = all.Process_DevFlow!;
      process.artifacts = [
        moddle.create("bpmn:TextAnnotation", {
          id: "Annotation_1",
          text: "Verify evidence before approval",
        }),
      ];
      all.triage!.documentation = [
        moddle.create("bpmn:Documentation", {
          text: "Always cite the original source.",
        }),
      ];
    });
    const result = await compileBpmn(content);
    expect(result.issues).toEqual([]);
    expect(result.definition.nodes).toHaveLength(3);
    expect(result.definition.bpmnXml).toContain(
      "Always cite the original source.",
    );
  });
});

describe("BPMN template commands", () => {
  it("adapts a published JSON template without changing its stored definition or revision", async () => {
    const { call, store } = fixture("PUBLISHED"),
      before = structuredClone(store.tables.template_versions);
    const result = (await call("templateBpmn")) as Record<string, unknown>;
    expect(result.xml).toContain("devflow:config");
    expect(store.tables.template_versions).toEqual(before);
  });
  it("derives the graph on save and uses idempotency and optimistic revisions", async () => {
    const { call, store } = fixture(),
      content = await xml();
    const headers = { idempotencyKey: "same-save" };
    const first = await call("saveBpmn", { xml: content, nodes: [] }, headers);
    expect((first as Record<string, unknown>).revision).toBe(2);
    expect(
      await call("saveBpmn", { xml: content, nodes: [] }, headers),
    ).toEqual(first);
    expect(store.tables.nodes).toHaveLength(3);
    expect(store.tables.edges).toHaveLength(2);
    await expect(call("saveBpmn", { xml: content })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
  });
  it("rejects a client-supplied runtime graph at the HTTP contract boundary", () => {
    const schema = workspaceRoutes.find(
      (r) => r.operation === "saveBpmn",
    )!.schema;
    expect(schema.safeParse({ xml: "<xml/>", nodes: [] }).success).toBe(false);
  });
  it.each(["PUBLISHED", "REVIEW_REQUESTED"])(
    "keeps %s templates immutable",
    async (status) => {
      const { call } = fixture(status);
      await expect(
        call("saveBpmn", { xml: await xml() }),
      ).rejects.toMatchObject({ code: "IMMUTABLE_DEFINITION" });
    },
  );
  it("allows any active project user to edit draft BPMN", async () => {
    const { call } = fixture();
    await expect(
      call("saveBpmn", { xml: await xml() }, {}, "reader"),
    ).resolves.toMatchObject({ revision: 2 });
  });
  it("denies modeling and publication after membership is disabled", async () => {
    const { store, call } = fixture();
    store.tables.memberships![1]!.status = "DISABLED";
    for (const operation of [
      "templateBpmn",
      "validateTemplate",
      "reviewTemplate",
      "cloneTemplate",
    ])
      await expect(
        call(
          operation,
          operation === "cloneTemplate" ? { version: "other-copy" } : {},
          {},
          "reader",
        ),
      ).rejects.toMatchObject({ status: 404 });
  });
  it("keeps unsupported BPMN editable as a draft and blocks publication", async () => {
    const { call } = fixture();
    const content = await legacyBpmn(
      {
        ...definition,
        nodes: definition.nodes.map((n) =>
          n.id === "triage" ? { ...n, kind: "gateway" } : n,
        ),
      },
      "Gateway",
    );
    await call("saveBpmn", { xml: content });
    expect(
      ((await call("validateTemplate")) as Record<string, unknown>).valid,
    ).toBe(false);
    await expect(call("reviewTemplate")).rejects.toMatchObject({
      code: "INVALID_DEFINITION",
      status: 422,
    });
  });
  it("does not mutate the draft when validating unsaved XML", async () => {
    const { call, store } = fixture(),
      before = structuredClone(store.tables.template_versions);
    expect(
      (
        (await call("validateBpmn", { xml: await xml() })) as Record<
          string,
          unknown
        >
      ).valid,
    ).toBe(true);
    expect(store.tables.template_versions).toEqual(before);
  });
  it("blocks JSON-only replacement after BPMN adoption and catches a mismatched stored projection", async () => {
    const { call, store } = fixture();
    await call("saveBpmn", { xml: await xml() });
    await expect(
      call("saveDefinition", definition, { ifMatch: "2" }),
    ).rejects.toMatchObject({ code: "BPMN_EDITOR_REQUIRED" });
    (
      store.tables.template_versions![0]!.definition as Record<string, unknown>
    ).edges = [];
    const report = (await call("validateTemplate")) as Record<string, unknown>;
    expect(report.valid).toBe(false);
    expect(report.errors).toContain(
      "Stored execution graph does not match its BPMN XML. Save the BPMN draft again.",
    );
  });
});
