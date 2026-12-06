export const qualityChecks = [
  "The output answers the original request",
  "Evidence and source references are appropriate",
  "Uncertainty, risks and limitations are clear",
  "The recommended action is safe and realistic",
] as const;
export const documentKinds = ["input", "output", "review"] as const;
export const documentNames = {
  input: "Input.md",
  output: "Output.md",
  review: "Review-Package.md",
} as const;
export const navigation = {
  tickets: "Tickets & Requests",
  templates: "Workflow Templates",
  runtime: "Workflow Runtime",
  reviews: "Approvals",
  knowledge: "Knowledge Assistant",
  sources: "Knowledge Sources",
  audit: "Audit & History",
  settings: "Project & Users",
  jira: "Jira Integration",
} as const;
