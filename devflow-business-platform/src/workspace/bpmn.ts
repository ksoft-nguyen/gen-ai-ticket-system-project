import { BpmnModdle, type ModdleElement } from "bpmn-moddle";
import { createHash } from "node:crypto";
import { DomainError } from "../common.js";
import {
  devflowBpmnDescriptor,
  BPMN_MAX_BYTES,
  BPMN_EXECUTION_PROFILE,
} from "../contracts/bpmn.js";
import { object, rows, text, type Row } from "./types.js";

export type BpmnIssue = { elementId: string; code: string; message: string };
const modeler = () => new BpmnModdle({ devflow: devflowBpmnDescriptor });
const elements = (value: unknown): ModdleElement[] =>
  Array.isArray(value) ? (value as ModdleElement[]) : [];
const value = (element: ModdleElement, key: string): unknown =>
  element.get(key);
function invalid(message: string): never {
  throw new DomainError("INVALID_BPMN", message, 422);
}
function json(value: unknown, label: string): Row {
  if (value === undefined || value === "") return {};
  if (typeof value !== "string" || value.length > 12000)
    invalid(`${label}: configuration must be bounded JSON`);
  try {
    const result: unknown = JSON.parse(value);
    if (!result || typeof result !== "object" || Array.isArray(result))
      invalid(`${label}: expected a JSON object`);
    return result as Row;
  } catch {
    return invalid(`${label}: invalid JSON configuration`);
  }
}

/** Parse BPMN without executing scripts, resolving URLs, or trusting a client graph. */
export async function compileBpmn(
  xml: string,
): Promise<{ definition: Row; issues: BpmnIssue[] }> {
  if (!xml.trim() || Buffer.byteLength(xml, "utf8") > BPMN_MAX_BYTES)
    invalid("BPMN XML must be between 1 and 120000 bytes");
  if (/<!\s*(?:DOCTYPE|ENTITY)|<\?xml-stylesheet/i.test(xml))
    invalid("BPMN cannot contain DTDs, entities or external stylesheets");
  let parsed: Awaited<ReturnType<BpmnModdle["fromXML"]>>;
  try {
    parsed = await modeler().fromXML(xml);
  } catch {
    return invalid(
      "BPMN XML could not be parsed. Check element IDs, namespaces and XML syntax.",
    );
  }
  if (parsed.rootElement.$type !== "bpmn:Definitions")
    invalid("A BPMN Definitions document is required");
  // A warning can mean an unresolved reference or silently discarded extension.
  if (parsed.warnings.length)
    invalid(
      `BPMN import is not lossless: ${parsed.warnings
        .slice(0, 3)
        .map((w) => w.message)
        .join("; ")}`,
    );
  const all = Object.values(parsed.elementsById);
  if (all.length > 800) invalid("BPMN exceeds the 800-element modeling limit");
  if (
    all.some(
      (e) => !e.id || e.id.length > 120 || !/^[A-Za-z_][\w.-]*$/.test(e.id),
    )
  )
    invalid(
      "BPMN IDs must be unique XML identifiers of at most 120 characters",
    );
  if (!elements(parsed.rootElement.diagrams).length)
    invalid("BPMN must include diagram layout (BPMN DI)");
  const issues: BpmnIssue[] = [];
  const issue = (element: ModdleElement, code: string, message: string) =>
    issues.push({ elementId: element.id ?? "", code, message });
  const roots = elements(parsed.rootElement.rootElements),
    processes = roots.filter((e) => e.$type === "bpmn:Process");
  if (processes.length !== 1)
    issue(
      parsed.rootElement,
      "PROCESS_COUNT",
      "Execution requires exactly one process. Multiple pools/processes can be saved as a draft.",
    );
  const collaborations = roots.filter(
    (element) => element.$type === "bpmn:Collaboration",
  );
  const participants = collaborations.flatMap((element) =>
    elements(element.participants),
  );
  if (collaborations.length > 1 || participants.length > 1)
    issue(
      collaborations[0] ?? parsed.rootElement,
      "COLLABORATION_EXECUTION",
      "Only one participant/process can execute in the reviewed runtime; collaborations remain editable drafts.",
    );
  for (const participant of participants) {
    if (!participant.processRef || participant.participantMultiplicity)
      issue(
        participant,
        "PARTICIPANT_EXECUTION",
        "External or multiple participant instances are not executable in this profile.",
      );
  }
  for (const collaboration of collaborations) {
    if (
      elements(collaboration.conversations).length ||
      elements(collaboration.conversationLinks).length
    )
      issue(
        collaboration,
        "CONVERSATION_EXECUTION",
        "BPMN conversations can be modeled but are not executable in this profile.",
      );
  }
  for (const element of all) {
    if (
      Object.keys(object(element.$attrs)).some(
        (key) => !/^xmlns(?::|$)/.test(key),
      )
    )
      issue(
        element,
        "UNSUPPORTED_EXTENSION",
        "Vendor-specific execution attributes can be saved, but are not executable in this profile.",
      );
    if (element.$type === "bpmn:Process" && element.ioSpecification)
      issue(
        element,
        "UNSUPPORTED_DATA_BINDING",
        "Process data bindings are not executable in this profile.",
      );
    if (
      [
        "bpmn:MessageFlow",
        "bpmn:DataInputAssociation",
        "bpmn:DataOutputAssociation",
      ].includes(element.$type)
    )
      issue(
        element,
        "UNSUPPORTED_DATA_FLOW",
        `${element.$type.slice(5)} is not executable in the reviewed runtime.`,
      );
  }
  const process = processes[0];
  const flow = process ? elements(process.flowElements) : [];
  const allowed = [
    "bpmn:StartEvent",
    "bpmn:EndEvent",
    "bpmn:Task",
    "bpmn:UserTask",
    "bpmn:ServiceTask",
  ];
  const nodeElements = flow.filter((e) =>
    e.$instanceOf && typeof e.$instanceOf === "function"
      ? (e.$instanceOf as (type: string) => boolean)("bpmn:FlowNode")
      : e.$type !== "bpmn:SequenceFlow" && ("incoming" in e || "outgoing" in e),
  );
  // Moddle's FlowNode hierarchy is authoritative (including disconnected draft nodes).
  const nodes = nodeElements.map((element) => {
    const config = json(value(element, "devflow:config"), element.id ?? "Step");
    const kind =
      text(value(element, "devflow:kind")) ||
      ({
        "bpmn:StartEvent": "start",
        "bpmn:EndEvent": "end",
        "bpmn:UserTask": "human",
        "bpmn:ServiceTask": "ai",
        "bpmn:Task": "task",
      }[element.$type] ??
        "bpmn");
    const operation =
      text(value(element, "devflow:operation")) ||
      text(config.operation) ||
      (element.$type === "bpmn:UserTask" ? "human-review" : "");
    if (!allowed.includes(element.$type))
      issue(
        element,
        "UNSUPPORTED_ELEMENT",
        `${element.$type.slice(5)} is available for modeling but cannot be published for this runtime.`,
      );
    const expected = {
      "bpmn:StartEvent": ["start"],
      "bpmn:EndEvent": ["end"],
      "bpmn:UserTask": ["human"],
      "bpmn:ServiceTask": ["ai", "integration"],
      "bpmn:Task": ["task", "human", "ai", "integration"],
    }[element.$type];
    if (expected && !expected.includes(kind))
      issue(
        element,
        "STEP_KIND",
        "DevFlow step kind does not match the BPMN element type.",
      );
    const executors: Record<string, string[]> = {
      ai: ["investigate", "incident-triage"],
      human: ["human-review"],
      task: ["human-review", "action-draft"],
      integration: ["action-draft"],
    };
    if (executors[kind] && !executors[kind]!.includes(operation))
      issue(
        element,
        "EXECUTOR_MAPPING",
        "Choose a DevFlow executor that matches this step kind.",
      );
    if (
      element.ioSpecification ||
      elements(element.dataInputAssociations).length ||
      elements(element.dataOutputAssociations).length ||
      element.operationRef ||
      elements(element.resources).length
    )
      issue(
        element,
        "UNSUPPORTED_TASK_BINDING",
        "BPMN service, resource and data bindings are not implemented by the reviewed runtime.",
      );
    if (
      elements(element.eventDefinitions).length ||
      element.loopCharacteristics ||
      element.isForCompensation ||
      (element.startQuantity !== undefined && element.startQuantity !== 1) ||
      (element.completionQuantity !== undefined &&
        element.completionQuantity !== 1)
    )
      issue(
        element,
        "UNSUPPORTED_BEHAVIOR",
        "Event triggers, loops, multi-instance and compensation are not executable in this profile.",
      );
    return {
      id: element.id,
      name: element.name || element.id,
      kind,
      config: { ...config, ...(operation ? { operation } : {}) },
      bpmnType: element.$type,
    };
  });
  if (!nodes.some((n) => !["start", "end"].includes(n.kind)))
    issue(
      process ?? parsed.rootElement,
      "EMPTY_PROCESS",
      "At least one executable step is required before publication.",
    );
  if (nodes.length > 100)
    invalid("A process may contain at most 100 top-level workflow nodes");
  if (process?.isExecutable !== true)
    issue(
      process ?? parsed.rootElement,
      "NOT_EXECUTABLE",
      "Mark the process executable before requesting publication.",
    );
  const edges = flow
    .filter((e) => e.$type === "bpmn:SequenceFlow")
    .map((element) => {
      if (
        element.conditionExpression ||
        (element.sourceRef as ModdleElement | undefined)?.default === element
      )
        issue(
          element,
          "CONDITIONAL_FLOW",
          "Conditional/default flows require a gateway-capable engine; save as a draft only.",
        );
      return {
        from: (element.sourceRef as ModdleElement | undefined)?.id ?? "",
        to: (element.targetRef as ModdleElement | undefined)?.id ?? "",
      };
    });
  if (edges.length > 150)
    invalid("A process may contain at most 150 sequence flows");
  if (edges.some((e) => e.from === e.to))
    invalid("A sequence flow cannot connect an element to itself");
  const bounds = new Map<string, Row>();
  for (const element of all.filter((e) => e.$type === "bpmndi:BPMNShape")) {
    const target = element.bpmnElement as ModdleElement | undefined;
    if (target?.id && element.bounds) {
      const box = element.bounds as Row;
      if (
        ![box.x, box.y, box.width, box.height].every(
          (v) =>
            typeof v === "number" &&
            Number.isFinite(v) &&
            Math.abs(v) <= 100000,
        )
      )
        invalid("Diagram coordinates must be finite and within 100000 units");
      bounds.set(target.id, { x: box.x, y: box.y });
    }
  }
  return {
    definition: {
      nodes: nodes.map((n) => ({
        ...n,
        position: bounds.get(n.id ?? "") ?? {},
      })),
      edges,
      reviewPolicy: process
        ? json(value(process, "devflow:reviewPolicy"), "Process review policy")
        : {},
      bpmnXml: xml,
      bpmnFormat: "bpmn-2.0",
      bpmnProfile: BPMN_EXECUTION_PROFILE,
    },
    issues,
  };
}

/** Non-mutating adapter for the existing JSON templates, including published versions. */
export async function legacyBpmn(
  definition: Row,
  name: string,
): Promise<string> {
  const moddle = modeler();
  const create = (type: string, attributes: Row = {}) =>
    moddle.create(type, attributes);
  const process = create("bpmn:Process", {
    id: "Process_DevFlow",
    name,
    isExecutable: true,
    flowElements: [],
    "devflow:reviewPolicy": JSON.stringify(object(definition.reviewPolicy)),
  });
  const mapped = new Map<string, ModdleElement>();
  const nodes = rows(definition.nodes);
  const shapes: ModdleElement[] = [];
  const usedIds = new Set(nodes.map((n) => text(n.id)));
  const auxiliaryId = (prefix: string, index: number) => {
    let id = prefix + index;
    while (usedIds.has(id)) id += "_";
    usedIds.add(id);
    return id;
  };
  for (const [index, node] of nodes.entries()) {
    const original = text(node.id);
    const id =
      /^[A-Za-z_][\w.-]*$/.test(original) &&
      !original.startsWith("Bpmn_") &&
      ![
        "Process_DevFlow",
        "Definitions_DevFlow",
        "Diagram_DevFlow",
        "Plane_DevFlow",
      ].includes(original)
        ? original
        : "Bpmn_" +
          createHash("sha256").update(original).digest("hex").slice(0, 20);
    const type =
      {
        start: "bpmn:StartEvent",
        end: "bpmn:EndEvent",
        human: "bpmn:UserTask",
        ai: "bpmn:ServiceTask",
        integration: "bpmn:ServiceTask",
        gateway: "bpmn:ExclusiveGateway",
      }[text(node.kind)] ?? "bpmn:Task";
    const element = create(type, {
      id,
      name: text(node.name) || id,
      "devflow:kind": node.kind,
      "devflow:operation": object(node.config).operation,
      "devflow:config": JSON.stringify(object(node.config)),
    });
    element.$parent = process;
    (process.flowElements as ModdleElement[]).push(element);
    mapped.set(original, element);
    const event = ["start", "end"].includes(text(node.kind)),
      position = object(node.position);
    shapes.push(
      create("bpmndi:BPMNShape", {
        id: auxiliaryId("DevflowShape_", index),
        bpmnElement: element,
        bounds: create("dc:Bounds", {
          x: Number(position.x ?? 70 + index * 210),
          y: Number(position.y ?? 180),
          width: event ? 36 : 140,
          height: event ? 36 : 80,
        }),
      }),
    );
  }
  for (const [index, edge] of rows(definition.edges).entries()) {
    const source = mapped.get(text(edge.from)),
      target = mapped.get(text(edge.to));
    if (!source || !target)
      invalid(
        "Legacy template contains an unknown edge; repair the JSON definition first",
      );
    const flow = create("bpmn:SequenceFlow", {
      id: auxiliaryId("DevflowFlow_", index),
      sourceRef: source,
      targetRef: target,
    });
    flow.$parent = process;
    source.outgoing = [...elements(source.outgoing), flow];
    target.incoming = [...elements(target.incoming), flow];
    (process.flowElements as ModdleElement[]).push(flow);
    const a = shapes[nodes.findIndex((n) => text(n.id) === text(edge.from))]!
        .bounds as Row,
      b = shapes[nodes.findIndex((n) => text(n.id) === text(edge.to))]!
        .bounds as Row;
    shapes.push(
      create("bpmndi:BPMNEdge", {
        id: auxiliaryId("DevflowEdge_", index),
        bpmnElement: flow,
        waypoint: [
          create("dc:Point", {
            x: Number(a.x) + Number(a.width),
            y: Number(a.y) + Number(a.height) / 2,
          }),
          create("dc:Point", {
            x: Number(b.x),
            y: Number(b.y) + Number(b.height) / 2,
          }),
        ],
      }),
    );
  }
  const plane = create("bpmndi:BPMNPlane", {
    id: "Plane_DevFlow",
    bpmnElement: process,
    planeElement: shapes,
  });
  const document = create("bpmn:Definitions", {
    id: "Definitions_DevFlow",
    targetNamespace: "https://devflow.ai/workflows",
    rootElements: [process],
    diagrams: [create("bpmndi:BPMNDiagram", { id: "Diagram_DevFlow", plane })],
  });
  return (await moddle.toXML(document, { format: true })).xml;
}
