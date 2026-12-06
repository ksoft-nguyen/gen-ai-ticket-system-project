export { LiveWorkspaceShell, useLiveWorkspace } from "./live/context";
export { Modal, PageTitle, Badge } from "./components";
export const loadCorePage = (name: keyof typeof import("./live/CorePages")) =>
  import("./live/CorePages").then((m) => ({ Component: m[name] }));
export const loadKnowledgePage = (
  name: keyof typeof import("./live/KnowledgePages"),
) => import("./live/KnowledgePages").then((m) => ({ Component: m[name] }));
export const loadTemplatePage = (
  name: keyof typeof import("./live/TemplatePages"),
) => import("./live/TemplatePages").then((m) => ({ Component: m[name] }));
export const loadAdministrationPage = (
  name: keyof typeof import("./live/AdministrationPages"),
) => import("./live/AdministrationPages").then((m) => ({ Component: m[name] }));
