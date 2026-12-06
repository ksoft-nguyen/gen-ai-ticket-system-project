// Producer-owned moddle extension. The frontend consumes its exported JSON artifact.
export const devflowBpmnDescriptor = {
  name: "Devflow",
  uri: "https://devflow.ai/schema/bpmn/1.0",
  prefix: "devflow",
  xml: { tagAlias: "lowerCase" },
  types: [
    {
      name: "Execution",
      extends: ["bpmn:FlowNode"],
      properties: [
        { name: "kind", type: "String", isAttr: true },
        { name: "operation", type: "String", isAttr: true },
        { name: "config", type: "String", isAttr: true },
      ],
    },
    {
      name: "ReviewPolicy",
      extends: ["bpmn:Process"],
      properties: [{ name: "reviewPolicy", type: "String", isAttr: true }],
    },
  ],
};
export const BPMN_MAX_BYTES = 120000;
export const BPMN_EXECUTION_PROFILE = "devflow-reviewed-v1";
