import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MarkdownDocumentReader } from "../src/features/workflow-runtime/components/MarkdownDocumentReader";
afterEach(cleanup);
it("renders readable structured documents", () => {
  render(
    <MarkdownDocumentReader
      content={"# Step Output\n\n## Evidence\nSynthetic fixture."}
    />,
  );
  expect(screen.getByRole("heading", { name: "Step Output" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Evidence" })).toBeVisible();
});
it("removes raw HTML and dangerous links", () => {
  const { container } = render(
    <MarkdownDocumentReader
      content={
        "<script>alert(1)</script>\n\n[attack](javascript:alert%281%29)\n\n<img src=x onerror=alert(1) />"
      }
    />,
  );
  expect(container.querySelector("script")).toBeNull();
  expect(container.querySelector("img")).toBeNull();
  expect(container.querySelector("a")?.getAttribute("href") ?? "").not.toMatch(
    /^javascript:/,
  );
});
it("renders review tables and keeps document checklists read-only", () => {
  render(
    <MarkdownDocumentReader
      content={
        "| Expected | Actual |\n|---|---|\n| Ready | Timeout |\n\n- [ ] Verify evidence"
      }
    />,
  );
  expect(screen.getByRole("columnheader", { name: "Expected" })).toBeVisible();
  expect(screen.getByRole("cell", { name: "Timeout" })).toBeVisible();
  expect(
    screen.getByRole("checkbox", { name: "Document acceptance criterion" }),
  ).toBeDisabled();
});
it("gives repeated headings unique destinations across compared documents and ignores code headings", () => {
  const content =
    "# Output\n\n## Evidence\n\n## Evidence\n\n```md\n# Fake heading\n```";
  const { container } = render(
    <>
      <MarkdownDocumentReader content={content} />
      <MarkdownDocumentReader content={content} />
    </>,
  );
  const headings = Array.from(container.querySelectorAll("h2,h3"));
  const ids = headings.map((h) => h.id);
  expect(new Set(ids).size).toBe(6);
  for (const link of container.querySelectorAll(".document-outline a")) {
    expect(ids).toContain(link.getAttribute("href")?.slice(1));
  }
  expect(
    screen.queryByRole("link", { name: "Fake heading" }),
  ).not.toBeInTheDocument();
});
