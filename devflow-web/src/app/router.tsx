import {
  createBrowserRouter,
  Link,
  Navigate,
  useRouteError,
} from "react-router-dom";
import { LoginPage } from "../features/authentication";
import { AppShell } from "./layouts/AppShell";
import { ProtectedRoute } from "./guards/ProtectedRoute";
import {
  LiveWorkspaceShell,
  loadCorePage,
  loadKnowledgePage,
  loadTemplatePage,
  loadAdministrationPage,
} from "../features/workspace";
function RouteError() {
  const error = useRouteError();
  return (
    <main className="login">
      <h1>Unable to load this view</h1>
      <p>
        {error instanceof Error
          ? error.message
          : "An unexpected error occurred."}
      </p>
      <a href="/">Return to DevFlow</a>
    </main>
  );
}
export const router = createBrowserRouter([
  {
    errorElement: <RouteError />,
    hydrateFallbackElement: (
      <main className="login" role="status">
        Loading DevFlow AI…
      </main>
    ),
    children: [
      { path: "/login", element: <LoginPage /> },
      {
        element: <ProtectedRoute />,
        children: [
          {
            element: <LiveWorkspaceShell />,
            children: [
              { index: true, lazy: () => loadCorePage("Dashboard") },
              { path: "/tickets", lazy: () => loadCorePage("Tickets") },
              {
                path: "/copilot/:id?",
                lazy: () =>
                  import("../features/employee-copilot").then((m) => ({
                    Component: m.EmployeeCopilotPage,
                  })),
              },
              {
                path: "/tickets/:id",
                lazy: () => loadCorePage("TicketDetail"),
              },
              { path: "/approvals", lazy: () => loadCorePage("Approvals") },
              { path: "/approvals/:id", lazy: () => loadCorePage("Approvals") },
              {
                path: "/workflows/templates",
                lazy: () => loadTemplatePage("Templates"),
              },
              {
                path: "/workflows/designer/:id?",
                lazy: () => loadTemplatePage("Designer"),
              },
              {
                path: "/workflows/runtime/:id?",
                lazy: () => loadCorePage("Runtime"),
              },
              {
                path: "/knowledge",
                lazy: () => loadKnowledgePage("Knowledge"),
              },
              {
                path: "/knowledge/sources",
                lazy: () => loadKnowledgePage("Sources"),
              },
              {
                path: "/integrations/jira",
                lazy: () => loadAdministrationPage("Jira"),
              },
              { path: "/audit", lazy: () => loadAdministrationPage("Audit") },
              {
                path: "/settings",
                lazy: () => loadAdministrationPage("Settings"),
              },
              {
                path: "/operations",
                element: <Navigate to="/audit" replace />,
              },
              {
                path: "*",
                element: (
                  <>
                    <h1>Page not found</h1>
                    <Link to="/">Return to dashboard</Link>
                  </>
                ),
              },
            ],
          },
        ],
      },
      {
        element: <ProtectedRoute />,
        children: [
          {
            element: <AppShell />,
            children: [
              {
                path: "/live",
                element: <Navigate to="/live/tickets" replace />,
              },
              {
                path: "/live/tickets",
                lazy: () =>
                  import("../features/service-desk").then((module) => ({
                    Component: module.TicketsPage,
                  })),
              },
              {
                path: "/live/tickets/:id",
                lazy: () =>
                  import("../features/service-desk").then((module) => ({
                    Component: module.TicketPage,
                  })),
              },
            ],
          },
        ],
      },
    ],
  },
]);
