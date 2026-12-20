const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  net = require("node:net"),
  { spawn } = require("node:child_process");
const root = path.resolve(__dirname, "../../.."),
  web = root + "/devflow-web";
const contextPath = process.argv[2];
if (!contextPath)
  throw Error(
    "Usage: node tests/smoke/request_actions.cjs <private-database-context.json>",
  );
const { chromium } = require(web + "/node_modules/@playwright/test");
const meta = JSON.parse(fs.readFileSync(contextPath));
if (!String(meta.container).startsWith("devflow-task3-"))
  throw Error("Only an isolated task3 database is supported");
const secret = () => crypto.randomBytes(24).toString("hex");
const freeport = () =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
(async () => {
  const businessPort = await freeport(),
    webPort = await freeport(),
    api = "http://127.0.0.1:" + businessPort,
    base = "http://127.0.0.1:" + webPort;
  const tokens = {
      requester: secret(),
      reviewer: secret(),
      admin: secret(),
      support: secret(),
      qa: secret(),
      engineer: secret(),
    },
    work = fs.mkdtempSync("/private/tmp/devflow-browser-"),
    processes = [];
  let browser;
  const logs = [];
  try {
    const env = {
      ...process.env,
      NODE_ENV: "test",
      AUTH_MODE: "synthetic",
      HOST: "127.0.0.1",
      PORT: String(businessPort),
      DATABASE_URL: meta.urls.business_user,
      RABBITMQ_URL: "amqp://127.0.0.1:1/",
      INTERNAL_SERVICE_TOKEN: secret(),
      ...Object.fromEntries(
        Object.entries(tokens).map(([k, v]) => [
          "DEV_" + k.toUpperCase() + "_TOKEN",
          v,
        ]),
      ),
    };
    for (const [args, cwd, procEnv] of [
      [["dist/main.js"], root + "/devflow-business-platform", env],
      [
        [
          "--input-type=module",
          "-e",
          `const {createServer}=await import(${JSON.stringify(web + "/node_modules/vite/dist/node/index.js")});const server=await createServer({configFile:${JSON.stringify(web + "/vite.config.ts")},server:{host:'127.0.0.1',port:${webPort},strictPort:true,proxy:{'/api':{target:${JSON.stringify(api)}}}}});await server.listen();`,
        ],
        web,
        process.env,
      ],
    ]) {
      const log = fs.openSync(
        path.join(work, "process-" + processes.length + ".log"),
        "w",
      );
      processes.push(
        spawn(process.execPath, args, {
          cwd,
          env: procEnv,
          stdio: ["ignore", log, log],
        }),
      );
      logs.push(log);
    }
    for (const target of [api + "/api/v1/health/ready", base]) {
      let ready = false;
      for (let i = 0; i < 100; i++) {
        try {
          if ((await fetch(target)).ok) {
            ready = true;
            break;
          }
        } catch {}
        await new Promise((r) => setTimeout(r, 150));
      }
      if (!ready) throw Error("Test server not ready");
    }
    async function command(
      method,
      payloadPath,
      body,
      user = "requester",
      extra = {},
    ) {
      const r = await fetch(api + payloadPath, {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + tokens[user],
          "Idempotency-Key": secret(),
          ...extra,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (!r.ok) throw Error("API " + r.status + " " + payloadPath);
      return r.json();
    }
    const { Client } = require(
      root + "/devflow-business-platform/node_modules/pg",
    );
    const seed = new Client({ connectionString: meta.urls.devflow_seed });
    await seed.connect();
    const testApplication = "browser-app-" + crypto.randomUUID(),
      testAsset = "browser-device-" + crypto.randomUUID();
    await seed.query(
      "INSERT INTO business.demo_applications(id,tenant_id,project_id,name,allowed_roles,allowed_scopes,max_duration_days) VALUES ($1,'demo-tenant','project-pay','Browser acceptance application','[\"read\"]'::jsonb,'[\"repository/devflow\"]'::jsonb,30)",
      [testApplication],
    );
    await seed.query(
      "INSERT INTO business.demo_assets(id,tenant_id,project_id,model) VALUES ($1,'demo-tenant','project-pay','Browser acceptance laptop')",
      [testAsset],
    );
    await seed.end();
    const tickets = [];
    for (const type of ["APPLICATION_ACCESS", "DEVICE_PROVISIONING"]) {
      const ticket = await command(
        "POST",
        "/api/v1/projects/project-pay/tickets",
        {
          type,
          title: "Browser " + type + " " + crypto.randomUUID().slice(0, 8),
          description:
            "Synthetic browser verification of independent approval and one-time execution.",
        },
      );
      await command(
        "PATCH",
        "/api/v1/tickets/" + ticket.id,
        { assigneeTeamId: "project-pay:team:0" },
        "admin",
        { "If-Match": String(ticket.version) },
      );
      tickets.push(ticket);
    }
    browser = await chromium.launch({
      ...(fs.existsSync(
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      )
        ? {
            executablePath:
              "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
          }
        : {}),
      headless: true,
      args: ["--no-sandbox"],
    });
    async function login(username, ticketId) {
      const ctx = await browser.newContext(),
        p = await ctx.newPage();
      p.setDefaultTimeout(15000);
      await p.goto(base + "/tickets/" + ticketId);
      await p.getByLabel(/Username or email/i).fill(username);
      await p.getByLabel(/^Password$/).fill("DevFlowDemo!2026");
      await p.getByRole("button", { name: "Sign in to workspace" }).click();
      await p.getByText("Access and device actions", { exact: true }).waitFor();
      return p;
    }
    const out = root + "/devflow-infrastructure/.local/task3-verification";
    fs.mkdirSync(out, { recursive: true });
    for (const ticket of tickets) {
      const employee = await login("demo", ticket.id);
      const form = employee.getByRole("form", { name: "Prepare demo action" });
      if (ticket.type === "DEVICE_PROVISIONING")
        await form.getByLabel("Available device").selectOption(testAsset);
      else
        await form
          .getByLabel("Application", { exact: true })
          .selectOption(testApplication);
      await form
        .getByLabel("Business justification")
        .fill("Needed for the synthetic browser acceptance task");
      await form.getByRole("button", { name: "Save draft for review" }).click();
      const article = employee.getByRole("article", {
        name: "Demo request action",
      });
      await article
        .getByRole("button", { name: "Request independent approval" })
        .click();
      await article
        .getByText("Waiting for an independent authorized approver.")
        .waitFor();
      if (
        await employee
          .getByRole("button", { name: "Approve exact action" })
          .count()
      )
        throw Error("Requester saw approval control");
      await employee.screenshot({
        path: out + "/" + ticket.type + "-requester.png",
        fullPage: true,
      });
      const reviewer = await login("taylor", ticket.id),
        review = reviewer.getByRole("article", { name: "Demo request action" });
      await review.getByRole("checkbox").check();
      await review
        .getByRole("button", { name: "Approve exact action" })
        .click();
      await review.getByText("APPROVED", { exact: true }).waitFor();
      const support = await login("jamie", ticket.id),
        action = support.getByRole("article", { name: "Demo request action" });
      await action
        .getByRole("button", { name: "Execute approved demo action" })
        .click();
      await action.getByText("EXECUTED", { exact: true }).waitFor();
      await support.screenshot({
        path: out + "/" + ticket.type + "-executed.png",
        fullPage: true,
      });
      await employee.context().close();
      await reviewer.context().close();
      await support.context().close();
    }
    const db = new Client({ connectionString: meta.urls.devflow_introspector });
    await db.connect();
    const rows = (
      await db.query(
        "SELECT a.kind,a.state,count(e.id)::int AS executions,count(g.id)::int AS grants,count(d.id)::int AS allocations FROM business.request_actions a JOIN business.request_action_executions e ON e.action_id=a.id LEFT JOIN business.demo_access_grants g ON g.execution_id=e.id LEFT JOIN business.demo_device_allocations d ON d.execution_id=e.id WHERE a.ticket_id=ANY($1) GROUP BY a.kind,a.state ORDER BY a.kind",
        [tickets.map((t) => t.id)],
      )
    ).rows;
    await db.end();
    if (
      rows.length !== 2 ||
      rows.some(
        (r) =>
          r.state !== "EXECUTED" ||
          r.executions !== 1 ||
          r.grants !== (r.kind === "APPLICATION_ACCESS" ? 1 : 0) ||
          r.allocations !== (r.kind === "DEVICE_PROVISIONING" ? 1 : 0),
      )
    )
      throw Error("Incorrect business effect count");
    fs.writeFileSync(
      out + "/browser-actions.json",
      JSON.stringify(
        {
          passed: true,
          realBackend: true,
          requesterApprovalHidden: true,
          results: rows,
        },
        null,
        2,
      ) + "\n",
    );
    console.log(JSON.stringify({ passed: true, results: rows }));
  } finally {
    if (browser) await browser.close();
    for (const p of processes) p.kill("SIGTERM");
    for (const fd of logs) fs.closeSync(fd);
    fs.rmSync(work, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
