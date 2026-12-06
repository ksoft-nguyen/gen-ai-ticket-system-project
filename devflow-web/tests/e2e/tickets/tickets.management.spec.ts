import { test, caseTest, expect } from "../../fixtures/test";
import { object, text } from "../../fixtures/environment";
import { TicketsPage } from "../../pages/workspace";

test(
  ...caseTest("TKT-01", { smoke: true }, async ({ system: s }) => {
    const app = await s.app();
    const title = s.namespace + " Payment API investigation";
    const ticketId = await new TicketsPage(app).create({
      type: "SOFTWARE_SUPPORT",
      title,
      description:
        "Synthetic UAT PostgreSQL connection timeout requires investigation using approved evidence.",
    });
    s.track("ticket", ticketId);
    const api = await s.api(),
      ticket = await api.get("ticketDetail", {
        params: { projectId: s.env.fixture.payProject, ticketId },
      });
    expect(ticket).toMatchObject({
      title,
      type: "SOFTWARE_SUPPORT",
      projectId: s.env.fixture.payProject,
      requesterId: api.actor.userId,
    });
    await app.reload();
    await expect(
      app.page.getByRole("heading", { name: new RegExp(title) }),
    ).toBeVisible();
  }),
);
test(
  ...caseTest("TKT-02", {}, async ({ system: s }) => {
    const app = await s.app(),
      ticketId = await new TicketsPage(app).create({
        type: "APPLICATION_ACCESS",
        title: s.namespace + " GitHub read access",
        description:
          "Request read-only GitHub payments-service access for QA in UAT for seven days; repository scope and expiry require independent approval.",
      });
    s.track("ticket", ticketId);
    const api = await s.api(),
      ticket = await api.get("ticketDetail", {
        params: { projectId: s.env.fixture.payProject, ticketId },
      });
    expect(ticket.type).toBe("APPLICATION_ACCESS");
    const run = await s.ready(ticket);
    expect(run.instance.templateVersionId).toBe(
      s.env.fixture.templates.APPLICATION_ACCESS,
    );
    expect(run.attempt.state).toBe("WAITING_REVIEW");
    expect(run.review.requesterId).toBe(api.actor.userId);
  }),
);
test(
  ...caseTest("TKT-03", {}, async ({ system: s }) => {
    const app = await s.app(),
      ticketId = await new TicketsPage(app).create({
        type: "DEVICE_PROVISIONING",
        title: s.namespace + " Android QA loan",
        description:
          "Request an Android 14 QA handset for UAT mobile testing, for a two-week loan. Confirm stock and independent approval before allocation.",
      });
    s.track("ticket", ticketId);
    const ticket = await (
      await s.api()
    ).get("ticketDetail", {
      params: { projectId: s.env.fixture.payProject, ticketId },
    });
    expect(ticket.type).toBe("DEVICE_PROVISIONING");
    const run = await s.ready(ticket);
    expect(run.instance.templateVersionId).toBe(
      s.env.fixture.templates.DEVICE_PROVISIONING,
    );
    expect(run.attempt.state).toBe("WAITING_REVIEW");
  }),
);
test(
  ...caseTest("TKT-04", {}, async ({ system: s }) => {
    const app = await s.app();
    await app.navigate("tickets");
    await app.page
      .getByRole("button", { name: "Create ticket", exact: true })
      .click();
    const dialog = app.page.getByRole("dialog"),
      title = dialog.getByLabel("Title", { exact: true });
    let writes = 0;
    app.page.on("request", (r) => {
      if (
        r.method() === "POST" &&
        new URL(r.url()).pathname.endsWith("/tickets")
      )
        writes++;
    });
    await dialog
      .getByRole("button", { name: "Create ticket", exact: true })
      .click();
    expect(
      await title.evaluate(
        (e) => (e as HTMLInputElement).validity.valueMissing,
      ),
    ).toBe(true);
    await expect(title).toBeFocused();
    expect(writes).toBe(0);
  }),
);
test(
  ...caseTest("TKT-05", {}, async ({ system: s }) => {
    const api = await s.api(),
      title = s.namespace + " invalid category";
    await api.send("createTicket", {
      params: { projectId: s.env.fixture.payProject },
      body: {
        type: "ROOT_ADMIN_REQUEST",
        title,
        description: "Synthetic invalid category must not persist.",
      },
      expected: [400, 422],
    });
    expect(
      await api.list("tickets", {
        params: { projectId: s.env.fixture.payProject },
        query: { q: title },
      }),
    ).toEqual([]);
  }),
);
test(
  ...caseTest("TKT-06", {}, async ({ system: s }) => {
    const run = await s.ready(),
      app = await s.app();
    await app.navigate("tickets");
    await app.page
      .getByLabel("Search tickets", { exact: true })
      .fill(text(run.ticket.ticketKey));
    await app.page
      .getByLabel("Status", { exact: true })
      .selectOption("WAITING_REVIEW");
    await expect(
      app.page.getByRole("link", {
        name: text(run.ticket.ticketKey),
        exact: true,
      }),
    ).toBeVisible();
    const matches = await (
      await s.api()
    ).list("tickets", {
      params: { projectId: s.env.fixture.payProject },
      query: {
        q: text(run.ticket.ticketKey),
        status: "WAITING_REVIEW",
        limit: 1,
      },
    });
    expect(matches.map((t) => t.id)).toEqual([run.ticket.id]);
  }),
);
test(
  ...caseTest("TKT-07", {}, async ({ system: s }) => {
    const api = await s.api(),
      ticket = await api.get("ticketDetail", {
        params: {
          projectId: s.env.fixture.payProject,
          ticketId: s.env.fixture.seedTicket,
        },
      }),
      app = await s.app();
    await app.openTicket(text(ticket.id));
    for (const field of [
      "service",
      "environment",
      "impact",
      "expected",
      "actual",
    ])
      await expect(
        app.page.getByText(text(ticket[field]), { exact: true }),
      ).toBeVisible();
    expect((ticket.evidence as unknown[]).length).toBeGreaterThan(0);
    await expect(
      app.page.getByRole("heading", {
        name: "Diagnostic evidence",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      app.page.getByRole("heading", { name: /history|activity/i }).first(),
    ).toBeVisible();
  }),
);
test(
  ...caseTest(
    "TKT-08",
    { requires: ["ticket-clarification", "scenario-control"] },
    async ({ system: s }) => {
      const scenario = await s.control.provision("ticket-needs-information"),
        app = await s.app();
      const ticketId = text(scenario.resources.ticketId);
      await app.openTicket(ticketId);
      await app.page
        .getByRole("button", { name: "Clarify request", exact: true })
        .click();
      await app.page
        .getByLabel("Missing application and role")
        .fill("GitHub payments-service, read-only, seven days");
      await app.page
        .getByRole("button", { name: "Submit clarification", exact: true })
        .click();
      const detail = await (
        await s.api()
      ).get("ticketDetail", {
        params: { projectId: s.env.fixture.payProject, ticketId },
      });
      expect(JSON.stringify(detail)).toContain("payments-service");
      expect(detail.status).not.toBe("NEED_INFO");
      expect(await s.audit(ticketId)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ action: "Clarification submitted" }),
        ]),
      );
    },
  ),
);
test(
  ...caseTest("TKT-09", {}, async ({ system: s }) => {
    const api = await s.api(),
      key = s.namespace + "-duplicate",
      body = {
        type: "SOFTWARE_SUPPORT",
        title: s.namespace + " duplicate submit",
        description:
          "Synthetic idempotent intake submitted twice concurrently.",
      };
    const responses = await Promise.all([
      api.get("createTicket", {
        params: { projectId: s.env.fixture.payProject },
        body,
        key,
      }),
      api.get("createTicket", {
        params: { projectId: s.env.fixture.payProject },
        body,
        key,
      }),
    ]);
    expect(responses[0]!.id).toBe(responses[1]!.id);
    s.track("ticket", responses[0]!.id);
    expect(
      await api.list("tickets", {
        params: { projectId: s.env.fixture.payProject },
        query: { q: body.title },
      }),
    ).toHaveLength(1);
    expect(
      object(
        await api.get("ticketDetail", {
          params: {
            projectId: s.env.fixture.payProject,
            ticketId: text(responses[0]!.id),
          },
        }),
      ).workflow,
    ).toBeNull();
  }),
);
test(
  ...caseTest("TKT-10", {}, async ({ system: s }) => {
    const ticket = await s.create(),
      app = await s.app();
    await app.openTicket(text(ticket.id));
    await app.page
      .getByRole("button", { name: "Edit intake", exact: true })
      .click();
    const dialog = app.page.getByRole("dialog"),
      title = s.namespace + " clarified timeout";
    await dialog.getByLabel("Title", { exact: true }).fill(title);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await app.reload();
    await expect(
      app.page.getByRole("heading", { name: new RegExp(title) }),
    ).toBeVisible();
    const saved = await (
      await s.api()
    ).get("ticketDetail", {
      params: {
        projectId: s.env.fixture.payProject,
        ticketId: text(ticket.id),
      },
    });
    expect(saved.title).toBe(title);
    expect(Number(saved.version)).toBeGreaterThan(Number(ticket.version));
    const audit = await s.audit(text(ticket.id));
    expect(audit).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ actorId: (await s.api()).actor.userId }),
      ]),
    );
  }),
);
