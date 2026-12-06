import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AiInvestigation } from "../src/features/workspace/live/AiInvestigation";

afterEach(cleanup);
it("shows unverified hypotheses, observed quotes, safe actions and actual rework changes", () => {
  render(
    <MemoryRouter>
      <AiInvestigation
        analysis={{
          contractVersion: "sdlc-analysis.v1",
          report: {
            summary: {
              one_line_summary: "UAT timeout",
              problem_statement: "Inspect connectivity",
              missing_information: ["DNS response"],
            },
            classification: {
              category: "SOFTWARE_SUPPORT",
              subtype: "connectivity",
              missing_fields: ["DNS response"],
            },
            observations: [
              {
                claim: "Connection timed out",
                quote: "timeout after 30s",
                evidence_id: "log-1",
              },
            ],
            hypotheses: [
              {
                statement: "DNS may be unavailable",
                evidence_strength: "LOW",
                verification_action: "Inspect DNS response",
                counterevidence: [],
              },
            ],
            steps: [
              {
                description: "Inspect pod events",
                risk_level: "READ_ONLY",
                expected_result: "Observed event log",
              },
            ],
            change_summary: [
              "Added DNS verification following reviewer feedback",
            ],
          },
          relatedTickets: [
            {
              ticket_id: "candidate/1",
              title: "Prior timeout",
              reason: "Shared symptoms",
            },
          ],
          provenance: {
            promptVersion: "sdlc-evidence-v1",
            retrievalMode: "lexical",
          },
          usage: {
            provider: "mock",
            model: "deterministic",
            input_tokens: null,
          },
        }}
      />
    </MemoryRouter>,
  );
  expect(screen.getByText(/Unverified proposal/)).toBeVisible();
  expect(screen.getByText("timeout after 30s")).not.toBeVisible();
  fireEvent.click(screen.getByText("Findings, hypotheses & proposed actions"));
  expect(screen.getAllByText("DNS response")).toHaveLength(1);
  expect(screen.getByText("timeout after 30s")).toBeVisible();
  expect(screen.getByText(/Verification required/)).toBeVisible();
  expect(screen.getByRole("cell", { name: "READ_ONLY" })).toBeVisible();
  expect(screen.getByText(/Added DNS verification/)).toBeVisible();
  expect(screen.getByRole("link", { name: "Prior timeout" })).toHaveAttribute(
    "href",
    "/tickets/candidate%2F1",
  );
  expect(
    screen.queryByRole("button", { name: /approve/i }),
  ).not.toBeInTheDocument();
});
