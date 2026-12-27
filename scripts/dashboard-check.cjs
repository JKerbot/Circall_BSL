// Isolated integration server: synthetic OAuth sessions, loopback only, separate
// database/config. No real credentials or production authentication are changed.
const { chromium } = require("../.tools/node_modules/playwright");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const net = require("node:net");
const root = path.resolve(__dirname, "..");
const base = "https://localhost:8444";
const suffix = Date.now();
const stem = `.tools/dashboard-check-${suffix}`;
const runtime =
  process.env.CIRCALL_BSL_PATH ||
  (process.platform === "win32"
    ? "C:/Program Files/Bonezegei/bonezegei.exe"
    : "bonezegei");
let processHandle, browser;
let fixtureOutput = "";
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function eventually(action) {
  let last;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      return await action();
    } catch (error) {
      last = error;
      await pause(100);
    }
  }
  throw last;
}
function fixture() {
  fs.mkdirSync(path.join(root, ".tools"), { recursive: true });
  let config = fs
    .readFileSync(path.join(root, "config.example.bzg"), "utf8")
    .replace("https://YOUR-CODESPACE-8000.app.github.dev", base)
    .replace("var serverPort = 8000;", "var serverPort = 8444;")
    .replace("var enableTls = false;", "var enableTls = true;");
  fs.writeFileSync(path.join(root, `${stem}-config.bzg`), config);
  fs.writeFileSync(
    path.join(root, `${stem}-meetings.bzg`),
    fs
      .readFileSync(path.join(root, "meetings.bzg"), "utf8")
      .replace('sqlite("circall.db")', `sqlite("${stem}.db")`),
  );
  let app = fs
    .readFileSync(path.join(root, "app.bzg"), "utf8")
    .replace('include("config.bzg");', `include("${stem}-config.bzg");`)
    .replace(
      'include("meetings.bzg");',
      `include("${stem}-meetings.bzg");\nserver.allowLocalOnly();`,
    );
  const marker = '    if (path == "/") {';
  assert(app.includes(marker), "Could not locate fixture injection point");
  app = app.replace(
    marker,
    `    if (path == "/__test/signin") {
        var testName = server.getQuery("as");
        if (testName == null) { testName = "alice"; }
        var testProfile = stringifyJSON({sub: "fixture-" + testName, name: testName});
        var testSession = server.oauthSessionCreate(testProfile);
        server.addHeader("Set-Cookie: bsl_session=" + testSession + "; Path=/; HttpOnly; Secure; SameSite=Lax");
        server.sendResponse("Fixture login", "text/plain", 200);
    } else if (path == "/") {`,
  );
  fs.writeFileSync(path.join(root, `${stem}-app.bzg`), app);
}
async function start(request) {
  processHandle = spawn(runtime, [`${stem}-app.bzg`], {
    cwd: root,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  processHandle.stdout.on(
    "data",
    (chunk) => (fixtureOutput += chunk.toString()),
  );
  processHandle.stderr.on(
    "data",
    (chunk) => (fixtureOutput += chunk.toString()),
  );
  processHandle.stdout.on("data", (chunk) => (output += chunk.toString()));
  processHandle.stderr.on("data", (chunk) => (output += chunk.toString()));
  processHandle.on("error", (error) => (output += error.message));
  await eventually(async () => {
    if (processHandle.exitCode !== null)
      throw new Error(`BSL fixture exited: ${output}`);
    assert.equal((await request.get(base, { timeout: 1000 })).status(), 200);
  });
}
async function stop() {
  if (!processHandle || processHandle.exitCode !== null) return;
  const closed = new Promise((resolve) => processHandle.once("exit", resolve));
  processHandle.kill();
  await closed;
}
async function post(context, route, form) {
  const csrfResponse = await context.request.get(base + "/api/csrf");
  const csrfData = await csrfResponse.json();
  return context.request.post(base + route, {
    form,
    headers: { Origin: base, "X-CSRF-Token": csrfData.token || "" },
  });
}
async function account(name) {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    timezoneId: "Asia/Manila",
    viewport: { width: 1440, height: 1050 },
    permissions: ["camera", "microphone", "clipboard-write", "clipboard-read"],
  });
  context.setDefaultTimeout(15000);
  const response = await context.request.get(
    `${base}/__test/signin?as=${name}`,
  );
  assert.equal(response.status(), 200);
  const page = await context.newPage();
  page.on("pageerror", (error) => {
    errors.push(error.message);
    console.error("Page error:", error.message);
  });
  return { context, page };
}
const errors = [];
(async () => {
  const listener = net.createServer();
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(8444, "127.0.0.1", resolve);
  });
  await new Promise((resolve) => listener.close(resolve));
  fixture();
  browser = await chromium.launch({
    executablePath:
      process.env.CIRCALL_CHROME_PATH ||
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true,
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
    ],
  });
  const anonymous = await browser.newContext({ ignoreHTTPSErrors: true });
  await start(anonymous.request);
  assert.equal(
    (await anonymous.request.get(base + "/api/dashboard")).status(),
    401,
  );
  assert.equal(
    (await anonymous.request.get(base + "/api/meeting?room=lobby")).status(),
    401,
  );
  assert.equal(
    (
      await anonymous.request.post(base + "/api/meetings", { form: {} })
    ).status(),
    401,
  );
  const alice = await account("Alice"),
    bob = await account("Bob"),
    carol = await account("Carol");
  await alice.page.goto(base);
  await alice.page.locator("#dashboard-view").waitFor({ state: "visible" });
  await alice.page.locator("#dashboard-list .dashboard-empty").waitFor();
  assert(!(await alice.page.locator("#call-view").isVisible()));
  await alice.page.locator("#schedule-open").click();
  await alice.page
    .locator("#schedule-name")
    .fill("Project circle's weekly catch-up");
  await alice.page
    .locator('textarea[name="description"]')
    .fill("Share progress, check in on tasks, and plan what's next.");
  const scheduleResponse = alice.page.waitForResponse(
    (response) =>
      response.url() === base + "/api/meetings" &&
      response.request().method() === "POST",
  );
  await alice.page.locator("#schedule-submit").click();
  const scheduled = await scheduleResponse;
  assert.equal(scheduled.status(), 201, await scheduled.text());
  await alice.page.locator("#schedule-result").waitFor({ state: "visible" });
  const roomLink = await alice.page.locator("#created-call-link").inputValue();
  const room = new URL(roomLink).searchParams.get("room");
  assert.match(room, /^[a-f0-9]{24}$/);
  await alice.page.locator("#created-call-copy").click();
  assert.equal(
    await alice.page.evaluate(() => navigator.clipboard.readText()),
    roomLink,
  );
  await alice.page.locator("#schedule-close").click();
  await alice.page.waitForFunction(
    () => document.querySelector("#stat-upcoming").textContent === "1",
  );
  await alice.page.screenshot({
    path: path.join(root, "docs/dashboard-design-preview.png"),
    fullPage: true,
  });
  let aliceData = await (
    await alice.context.request.get(base + "/api/dashboard")
  ).json();
  assert.equal(aliceData.meetings[0].title, "Project circle's weekly catch-up");
  assert.equal(aliceData.history.length, 0);
  assert(
    Math.abs(aliceData.meetings[0].starts_at - Date.now() / 1000 - 3600) < 90,
  );
  assert.equal(aliceData.meetings[0].timezone, "Asia/Manila");
  assert.equal(
    (await (await bob.context.request.get(base + "/api/dashboard")).json())
      .meetings.length,
    0,
  );
  const future = String(Math.floor(Date.now() / 1000) + 7200);
  const form = {
    title: "Validation",
    starts_at: future,
    duration: "60",
    timezone: "Asia/Manila",
  };
  const csrfResponse = await alice.context.request.get(base + "/api/csrf");
  const { token: aliceCsrf } = await csrfResponse.json();
  assert.equal(
    (
      await alice.context.request.post(base + "/api/meetings", {
        form,
        headers: { Origin: "http://localhost:8444", "X-CSRF-Token": aliceCsrf },
      })
    ).status(),
    403,
  );
  assert.equal(
    (
      await post(alice.context, "/api/meetings", { ...form, starts_at: "1" })
    ).status(),
    400,
  );
  assert.equal(
    (
      await post(alice.context, "/api/meetings", {
        ...form,
        starts_at: "1);DROP TABLE meetings;--",
      })
    ).status(),
    400,
  );
  assert.equal(
    (
      await post(alice.context, "/api/meetings", { ...form, title: "" })
    ).status(),
    400,
  );
  assert.equal(
    (await post(bob.context, "/api/meetings/cancel", { room })).status(),
    403,
  );
  assert.equal(
    (
      await alice.context.request.post(base + "/api/meetings", {
        form,
        headers: { Origin: "https://untrusted.example" },
      })
    ).status(),
    403,
  );
  assert.equal(
    (
      await alice.context.request.get(base + "/api/meeting?room='OR1=1")
    ).status(),
    404,
  );
  assert.equal(
    (await anonymous.request.get(base + "/circall.db")).status(),
    404,
  );
  const unsafeTitle = "<img src=x onerror=alert(1)>'); DROP TABLE meetings;--";
  const escaped = await (
    await post(alice.context, "/api/meetings", { ...form, title: unsafeTitle })
  ).json();
  const escapedPage = await alice.context.newPage();
  await escapedPage.goto(escaped.url);
  await escapedPage.locator("#join:not([disabled])").waitFor();
  assert.equal(
    await escapedPage.locator("#call-title").textContent(),
    unsafeTitle,
  );
  assert.equal(await escapedPage.locator("#call-title img").count(), 0);
  await escapedPage.close();
  await post(alice.context, "/api/meetings/cancel", { room: escaped.room });
  // A signed-out visitor returns to the invitation after signing in.
  const invited = await browser.newContext({ ignoreHTTPSErrors: true });
  const invitedPage = await invited.newPage();
  invitedPage.setDefaultTimeout(15000);
  await invitedPage.route("**/login/google", (route) =>
    route.fulfill({ body: "Synthetic provider page" }),
  );
  await invitedPage.goto(roomLink);
  await invitedPage.locator("#login").waitFor({ state: "visible" });
  await invitedPage.locator('a[href="/login/google"]').click();
  await invited.request.get(base + "/__test/signin?as=Guest");
  await invitedPage.goto(base);
  await invitedPage.waitForURL(roomLink);
  await invitedPage.locator("#join:not([disabled])").waitFor();
  assert.equal(
    await invitedPage.locator("#call-title").textContent(),
    "Project circle's weekly catch-up",
  );
  await invited.close();
  await bob.page.goto(roomLink);
  await bob.page.locator("#join:not([disabled])").waitFor();
  assert.equal(
    await bob.page.locator("#call-title").textContent(),
    "Project circle's weekly catch-up",
  );
  assert.equal(await bob.page.locator("#call-title script").count(), 0);
  await bob.page.locator("#save-call").click();
  await eventually(async () =>
    assert.equal(
      (await (await bob.context.request.get(base + "/api/dashboard")).json())
        .meetings.length,
      1,
    ),
  );
  await alice.page.goto(roomLink);
  await alice.page.locator("#join:not([disabled])").waitFor();
  await alice.page.locator("#join").click();
  await alice.page.waitForFunction(
    () =>
      document.querySelector("#participant-count").textContent ===
      "1 / 8 in call",
  );
  await bob.page.locator("#join").click();
  await alice.page.waitForFunction(
    () =>
      document.querySelector("#participant-count").textContent ===
      "2 / 8 in call",
  );
  await alice.page.waitForFunction(() =>
    [...document.querySelectorAll("#videos video")].every(
      (video) => video.readyState >= 2,
    ),
  );
  assert.equal(
    (await post(alice.context, "/api/meetings/cancel", { room })).status(),
    409,
  );
  const instant = await (
    await post(carol.context, "/api/meetings", {
      ...form,
      instant: "1",
      title: "Another circle",
    })
  ).json();
  await carol.page.goto(instant.url);
  await carol.page.locator("#join:not([disabled])").waitFor();
  await carol.page.locator("#join").click();
  await carol.page.waitForFunction(
    () =>
      document.querySelector("#participant-count").textContent ===
      "1 / 8 in call",
  );
  await alice.page.locator("#chat-input").fill("Only our circle can see this.");
  await alice.page.locator("#chat-send").click();
  await bob.page.locator(".chat-entry").waitFor();
  assert.equal(await carol.page.locator(".chat-entry").count(), 0);
  await carol.page.evaluate(() => {
    window.crossRoomMessages = [];
    socket.addEventListener("message", (event) =>
      window.crossRoomMessages.push(JSON.parse(event.data)),
    );
  });
  const carolId = await carol.page.evaluate(() => selfId);
  await alice.page.evaluate(
    (target) =>
      send({ kind: "signal", target, data: { type: "cross-room-probe" } }),
    carolId,
  );
  await pause(250);
  assert.equal(
    await carol.page.evaluate(
      () => window.crossRoomMessages.filter((m) => m.kind === "signal").length,
    ),
    0,
  );
  await alice.page.locator("#leave").click();
  await bob.page.locator("#leave").click();
  await carol.page.locator("#leave").click();
  await eventually(async () => {
    const data = await (
      await alice.context.request.get(base + "/api/dashboard")
    ).json();
    assert.equal(data.history.length, 1);
    assert(data.history[0].left_at !== null);
  });
  assert.equal(
    (await (await bob.context.request.get(base + "/api/dashboard")).json())
      .history.length,
    1,
  );
  assert.equal(
    (await (await carol.context.request.get(base + "/api/dashboard")).json())
      .history[0].room,
    instant.room,
  );
  await alice.page.goto(base);
  await alice.page.locator("#nav-toggle").click();
  await alice.page.locator('[data-nav-view="history"]').click();
  await alice.page.waitForURL(base + "/#history");
  await alice.page.locator("#dashboard-list .meeting-row").waitFor();
  assert(
    (await alice.page.locator("#dashboard-list").textContent()).includes(
      "Completed",
    ),
  );
  await alice.page.locator('[data-filter="overview"]').click();
  await alice.page.setViewportSize({ width: 390, height: 844 });
  assert(
    await alice.page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await alice.page.screenshot({
    path: path.join(root, ".tools/dashboard-mobile.png"),
    fullPage: true,
  });
  await alice.page.locator("#schedule-open").click();
  assert(await alice.page.locator("#schedule-dialog").isVisible());
  assert(
    await alice.page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await alice.page.keyboard.press("Escape");
  assert.equal(
    (await post(alice.context, "/api/meetings/cancel", { room })).status(),
    200,
  );
  await bob.page.goto(roomLink);
  await bob.page
    .locator("#call-title")
    .filter({ hasText: "Call unavailable" })
    .waitFor();
  assert(await bob.page.locator("#join").isDisabled());
  // Exercise server capacity even when clients bypass the call controls.
  const capacity = await account("Capacity");
  const capacityRoom = await (
    await post(capacity.context, "/api/meetings", {
      ...form,
      instant: "1",
      title: "Capacity check",
    })
  ).json();
  await capacity.page.goto(capacityRoom.url);
  const admitted = await capacity.page.evaluate(async () => {
    window.capacitySockets = [];
    const room = new URLSearchParams(location.search).get("room");
    const csrf = await Circall.csrf();
    window.capacityCsrf = csrf;
    for (let i = 0; i < 8; i++) {
      await new Promise((resolve, reject) => {
        const ws = new WebSocket(
          `wss://${location.host}/signal?room=${room}&csrf=${window.capacityCsrf}`,
        );
        const timer = setTimeout(
          () => reject(new Error("Admission timeout")),
          5000,
        );
        ws.onmessage = (event) => {
          const m = JSON.parse(event.data);
          if (m.kind === "self") {
            clearTimeout(timer);
            resolve();
          }
          if (m.kind === "error") {
            clearTimeout(timer);
            reject(new Error(m.message));
          }
        };
        window.capacitySockets.push(ws);
      });
    }
    return window.capacitySockets.length;
  });
  assert.equal(admitted, 8);
  const rejected = await capacity.page.evaluate(
    async () =>
      new Promise((resolve, reject) => {
        const room = new URLSearchParams(location.search).get("room");
        const ws = new WebSocket(
          `wss://${location.host}/signal?room=${room}&csrf=${window.capacityCsrf}`,
        );
        const timer = setTimeout(
          () => reject(new Error("Capacity rejection timeout")),
          5000,
        );
        ws.onmessage = (event) => {
          const m = JSON.parse(event.data);
          if (m.kind === "error") {
            clearTimeout(timer);
            ws.close();
            resolve(m.message);
          }
        };
      }),
  );
  assert(rejected.includes("full"));
  await capacity.page.evaluate(() => {
    for (const ws of window.capacitySockets.slice(1)) ws.close();
  });
  const logoutAccount = await account("Logout");
  await logoutAccount.page.goto(base);
  await logoutAccount.page
    .locator("#dashboard-view")
    .waitFor({ state: "visible" });
  await logoutAccount.page.locator("#logout").click();
  await logoutAccount.page.locator("#login").waitFor({ state: "visible" });
  assert.equal(
    (await logoutAccount.context.request.get(base + "/api/me")).status(),
    401,
  );
  assert.equal(
    (await logoutAccount.context.request.get(base + "/api/csrf")).status(),
    401,
  );
  assert(
    !(await logoutAccount.context.cookies()).some(
      (cookie) => cookie.name === "bsl_session",
    ),
  );
  const verifyCallRecords = await require("./call-records-check.cjs")({
    base,
    account,
    post,
    eventually,
    pause,
  });
  // Saved schedules/history survive a process restart; sessions intentionally do not.
  await stop();
  await start(anonymous.request);
  assert.equal(
    (await alice.context.request.get(base + "/api/dashboard")).status(),
    401,
  );
  await alice.context.request.get(base + "/__test/signin?as=Alice");
  const persisted = await (
    await alice.context.request.get(base + "/api/dashboard")
  ).json();
  assert.equal(persisted.meetings.find((m) => m.room === room).cancelled, 1);
  assert.equal(persisted.history.length, 1);
  await capacity.context.request.get(base + "/__test/signin?as=Capacity");
  const recovered = await (
    await capacity.context.request.get(base + "/api/dashboard")
  ).json();
  assert.equal(recovered.history.length, 8);
  assert(
    recovered.history.some(
      (visit) =>
        visit.reason === "interrupted" && visit.left_at === visit.last_seen,
    ),
  );
  assert.equal(errors.length, 0, errors.join("\n"));
  await verifyCallRecords();
  if (process.env.CIRCALL_CHECK_UI === "1") {
    await new Promise((resolve, reject) => {
      const runner = spawn(process.execPath, ["scripts/browser-check.cjs"], {
        cwd: root,
        windowsHide: true,
        stdio: "inherit",
        env: { ...process.env, CIRCALL_TEST_BASE_URL: base },
      });
      runner.once("error", reject);
      runner.once("exit", (code) =>
        code === 0
          ? resolve()
          : reject(new Error(`Browser regression check exited with ${code}`)),
      );
    });
  }
  console.log(
    "PASS: real BSL/SQLite scheduling, copied links, UTC/timezone round trip, account privacy, validation/CSRF, saved invitations, real room-scoped video/chat/signaling, attendance history, cancellation permissions, mobile dashboard/dialog and restart persistence. Authentication and media are synthetic in an isolated loopback fixture.",
  );
})()
  .catch((error) => {
    console.error(error);
    console.error(fixtureOutput);
    process.exitCode = 1;
  })
  .finally(async () => {
    await browser?.close();
    await stop();
  });
