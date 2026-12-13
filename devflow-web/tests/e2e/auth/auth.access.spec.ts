import { test, caseTest, expect } from "../../fixtures/test";
import { rows, text } from "../../fixtures/environment";

test(
  ...caseTest("AUTH-01", { smoke: true }, async ({ system: s }) => {
    const app = await s.app();
    await app.navigate("tickets");
    const api = await s.api(),
      me = await api.get("me");
    expect(rows(me.projects).map((p) => p.id)).toEqual([
      s.env.fixture.payProject,
    ]);
    expect(rows(me.projects).every((p) => p.role === "USER")).toBe(true);
    const tickets = await api.list("tickets", {
      params: { projectId: s.env.fixture.payProject },
    });
    expect(tickets.every((t) => t.projectId === s.env.fixture.payProject)).toBe(
      true,
    );
    await expect(app.page.getByLabel("Project workspace")).toHaveValue(
      s.env.fixture.payProject,
    );
  }),
);
test(
  ...caseTest("AUTH-02", {}, async ({ system: s }) => {
    const api = await s.api("support"),
      app = await s.app("support");
    await app.navigate("tickets");
    const queue = await api.list("tickets", {
      params: { projectId: s.env.fixture.payProject },
      query: { limit: 100 },
    });
    expect(queue.length).toBeGreaterThan(0);
    for (const ticket of queue) {
      expect(ticket.projectId).toBe(s.env.fixture.payProject);
    }
    await expect(
      app.page.getByRole("heading", {
        name: "Tickets & Service Requests",
        exact: true,
      }),
    ).toBeVisible();
  }),
);
// The pinned v1 case IDs are retained; the unified User policy replaces role separation.
test(
  ...caseTest("AUTH-03", {}, async ({ system: s }) => {
    const run = await s.ready(await s.create()),
      api = await s.api(),
      app = await s.app();
    const review = await api.get("review", {
      params: { reviewId: text(run.review.id) },
    });
    expect(review.projectId).toBe(s.env.fixture.payProject);
    expect((review.capabilities as Record<string, unknown>).canReview).toBe(
      true,
    );
    await app.openReview(text(run.review.id));
    await expect(
      app.page.getByRole("heading", {
        name: "Human Approval & Rework Inbox",
        exact: true,
      }),
    ).toBeVisible();
  }),
);
test(
  ...caseTest("AUTH-04", {}, async ({ system: s }) => {
    const app = await s.app();
    await app.navigate("settings");
    await expect(
      app.page.getByLabel("Project name", { exact: true }),
    ).toBeVisible();
    await app.page
      .getByRole("navigation", {
        name: "Project settings sections",
        exact: true,
      })
      .getByRole("button", { name: "Members", exact: true })
      .click();
    await expect(
      app.page.getByRole("button", { name: "Add member", exact: true }),
    ).toBeVisible();
    const memberships = await (
      await s.api()
    ).list("memberships", { params: { projectId: s.env.fixture.payProject } });
    expect(memberships.every((member) => member.role === "USER")).toBe(true);
  }),
);
test(
  ...caseTest(
    "AUTH-05",
    { requires: ["session-expiry", "scenario-control"] },
    async ({ system: s }) => {
      const ticket = await s.create(),
        app = await s.app();
      await app.openTicket(text(ticket.id));
      await s.control.provision("session-expiry");
      await s.control.act("expire-session", {
        userId: (await s.api()).actor.userId,
      });
      await (
        await s.api()
      ).send("ticketDetail", {
        params: {
          projectId: s.env.fixture.payProject,
          ticketId: text(ticket.id),
        },
        expected: [401, 403],
      });
      await app.page.reload();
      await expect(app.page).toHaveURL(/\/login$/);
      await expect(
        app.page.getByText(text(ticket.title), { exact: true }),
      ).toHaveCount(0);
    },
  ),
);
test(
  ...caseTest("AUTH-06", {}, async ({ system: s }) => {
    const ticket = await s.create(),
      app = await s.app("admin");
    await app.openTicket(text(ticket.id));
    await app.page
      .getByLabel("Project workspace")
      .selectOption(s.env.fixture.cityProject);
    await app.navigate("tickets");
    const api = await s.api("admin"),
      tickets = await api.list("tickets", {
        params: { projectId: s.env.fixture.cityProject },
      });
    expect(
      tickets.every((t) => t.projectId === s.env.fixture.cityProject),
    ).toBe(true);
    await expect(
      app.page.getByText(text(ticket.title), { exact: true }),
    ).toHaveCount(0);
    await api.send("ticketDetail", {
      params: {
        projectId: s.env.fixture.cityProject,
        ticketId: text(ticket.id),
      },
      expected: [403, 404],
    });
  }),
);
test(
  ...caseTest("AUTH-07", {}, async ({ system: s }) => {
    const app = await s.app("cityRequester"),
      api = await s.api("cityRequester");
    expect(api.actor.projectIds).toEqual([s.env.fixture.cityProject]);
    const response = await api.send("ticketDetail", {
      params: {
        projectId: s.env.fixture.payProject,
        ticketId: s.env.fixture.seedTicket,
      },
      expected: [403, 404],
    });
    expect(await response.text()).not.toContain(s.env.fixture.seedTicketTitle);
    await app.route("/tickets/" + encodeURIComponent(s.env.fixture.seedTicket));
    await expect(app.page.getByRole("alert")).toBeVisible();
    await expect(
      app.page.getByText(s.env.fixture.seedTicketTitle, { exact: true }),
    ).toHaveCount(0);
  }),
);
test(
  ...caseTest(
    "AUTH-08",
    { requires: ["session-revocation"] },
    async ({ system: s }) => {
      const app = await s.app(),
        ticket = await s.create();
      await app.openTicket(text(ticket.id));
      await app.page
        .getByRole("button", { name: "Sign out", exact: true })
        .click();
      await expect(app.page).toHaveURL(/\/login$/);
      await app.page.goto("/tickets/" + encodeURIComponent(text(ticket.id)));
      await expect(app.page).toHaveURL(/\/login$/);
      await expect(
        app.page.getByText(text(ticket.title), { exact: true }),
      ).toHaveCount(0);
      await (await s.api()).send("me", { expected: [401, 403] });
    },
  ),
);
