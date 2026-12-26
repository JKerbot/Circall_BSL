const { chromium } = require("../.tools/node_modules/playwright");
const fs = require("fs");
const assert = require("assert/strict");
(async () => {
  const base = process.env.CIRCALL_TEST_BASE_URL || "https://localhost:8443";
  const browser = await chromium.launch({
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
  const errors = [];
  async function pageFor(name, width = 1440) {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width, height: 950 },
      permissions: ["camera", "microphone", "clipboard-write"],
    });
    context.setDefaultTimeout(15000);
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    if (name) {
      await page.route("**/api/csrf", (route) =>
        route.fulfill({ json: { token: "a".repeat(64) } }),
      );
      await page.route("**/logout", (route) =>
        route.fulfill({ status: 200, body: "Signed out." }),
      );
      await page.route("**/api/me", (route) =>
        route.fulfill({ json: { name, login: name.toLowerCase() } }),
      );
      await page.route("**/api/meeting?*", (route) =>
        route.fulfill({
          json: {
            room: "lobby",
            title: "Open circle",
            organizer: "Circall",
            starts_at: 0,
            duration: 60,
            is_owner: 0,
            cancelled: 0,
          },
        }),
      );
      await page.route("**/api/ice", (route) => route.fulfill({ json: [] }));
    }
    return page;
  }
  const login = await pageFor(null);
  await login.goto(base);
  await login.locator("#login").waitFor({ state: "visible" });
  assert.equal((await login.request.get(base + "/api/me")).status(), 401);
  assert.equal((await login.request.get(base + "/api/ice")).status(), 401);
  assert.equal(
    (
      await login.request.post(base + "/logout", {
        headers: { origin: "https://untrusted.example" },
      })
    ).status(),
    403,
  );
  assert.equal((await login.request.get(base + "/config.bzg")).status(), 404);
  const googleStart = await login.request.get(base + "/login/google", {
    maxRedirects: 0,
  });
  assert.equal(googleStart.status(), 302);
  assert(
    new URL(googleStart.headers().location).hostname === "accounts.google.com",
  );
  const githubStart = await login.request.get(base + "/login/github", {
    maxRedirects: 0,
  });
  assert.equal(githubStart.status(), 302);
  assert(new URL(githubStart.headers().location).hostname === "github.com");
  assert.equal(
    (
      await login.request.get(base + "/google-callback?state=invalid&code=test")
    ).status(),
    400,
  );
  assert.equal(
    (
      await login.request.get(base + "/github-callback?state=invalid&code=test")
    ).status(),
    400,
  );
  const rejectedSocket = await login.evaluate(
    () =>
      new Promise((resolve) => {
        const ws = new WebSocket(`wss://${location.host}/signal`);
        ws.onclose = () => resolve(true);
        setTimeout(() => {
          ws.close();
          resolve(false);
        }, 5000);
      }),
  );
  assert(rejectedSocket, "Unauthenticated WebSocket must close");
  await login.screenshot({ path: "docs/login-screen.png", fullPage: true });
  await login.setViewportSize({ width: 390, height: 844 });
  assert(
    await login.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await login.screenshot({ path: ".tools/login-mobile.png", fullPage: true });
  // Test real browser peer connections against a simulated authenticated signaling relay.
  const clients = new Map();
  let nextId = 0;
  async function relay(page, name) {
    await page.routeWebSocket("**/signal?*", (ws) => {
      const id = nextId++,
        user = { name };
      ws.send(JSON.stringify({ kind: "self", id, user }));
      for (const [otherId, other] of clients) {
        ws.send(
          JSON.stringify({ kind: "existing", id: otherId, user: other.user }),
        );
        other.ws.send(JSON.stringify({ kind: "joined", id, user }));
      }
      clients.set(id, { ws, user });
      ws.onMessage((raw) => {
        const m = JSON.parse(String(raw));
        if (m.kind === "signal")
          clients
            .get(m.target)
            ?.ws.send(
              JSON.stringify({ kind: "signal", from: id, data: m.data }),
            );
        if (m.kind === "chat")
          for (const c of clients.values())
            c.ws.send(JSON.stringify({ kind: "chat", from: id, text: m.text }));
      });
      ws.onClose(() => {
        clients.delete(id);
        for (const c of clients.values())
          c.ws.send(JSON.stringify({ kind: "left", id }));
      });
    });
  }
  // Device failures must explain the actual failure, without blaming permissions
  // for unrelated configuration errors. All capture here uses synthetic devices.
  const expired = await pageFor("Expired session");
  await expired.route("**/api/ice", (route) =>
    route.fulfill({ status: 401, body: "Sign in required." }),
  );
  await expired.addInitScript(() => {
    window.mediaRequests = 0;
    navigator.mediaDevices.getUserMedia = async () => {
      window.mediaRequests++;
      throw new Error("Unexpected capture");
    };
  });
  await expired.goto(base + "?room=lobby");
  await expired.locator("#join").click();
  await expired
    .locator("#error")
    .filter({ hasText: "session expired" })
    .waitFor();
  assert.equal(await expired.evaluate(() => window.mediaRequests), 0);
  await expired.close();

  for (const [name, message] of [
    ["NotAllowedError", "access is blocked"],
    ["NotReadableError", "could not start"],
    ["NotFoundError", "was not found"],
  ]) {
    const failed = await pageFor("Device error");
    await failed.addInitScript((errorName) => {
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException("Synthetic device failure", errorName);
      };
    }, name);
    await failed.goto(base + "?room=lobby");
    await failed.locator("#join").click();
    await failed.locator("#error").filter({ hasText: message }).waitFor();
    assert(await failed.locator("#join").isEnabled());
    assert(await failed.locator("#chat-input").isDisabled());
    // Explicitly turning both devices off must still allow joining.
    if (name === "NotAllowedError") {
      await relay(failed, "Device error");
      await failed.locator("#video-toggle").click();
      await failed.locator("#audio-toggle").click();
      await failed.locator("#join").click();
      await failed.waitForFunction(
        () =>
          document.querySelector("#participant-count").textContent ===
          "1 / 8 in call",
      );
      await failed.locator("#leave").click();
    }
    await failed.close();
  }
  for (const failedKind of ["video", "audio"]) {
    const partial = await pageFor("One working device");
    await partial.addInitScript((kind) => {
      const capture = navigator.mediaDevices.getUserMedia.bind(
        navigator.mediaDevices,
      );
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        if (constraints[kind])
          throw new DOMException("Synthetic missing device", "NotFoundError");
        return capture(constraints);
      };
    }, failedKind);
    await relay(partial, "One working device");
    await partial.goto(base + "?room=lobby");
    await partial.locator("#join").click();
    await partial.waitForFunction(
      () =>
        document.querySelector("#participant-count").textContent ===
        "1 / 8 in call",
    );
    const control = failedKind === "video" ? "#video-toggle" : "#audio-toggle";
    assert.equal(
      await partial.locator(control).getAttribute("aria-pressed"),
      "false",
    );
    assert(await partial.locator("#chat-input").isEnabled());
    assert(
      (await partial.locator("#error").textContent()).includes("was not found"),
    );
    await partial.locator("#leave").click();
    await partial.close();
  }
  // A broken virtual default must fall back to a named physical input. Media is
  // synthetic in this harness; this does not open the user's real webcam.
  const fallback = await pageFor("Camera fallback");
  await fallback.addInitScript(() => {
    localStorage.setItem(
      "circall.devices",
      JSON.stringify({ video: "virtual-broken" }),
    );
    const capture = navigator.mediaDevices.getUserMedia.bind(
      navigator.mediaDevices,
    );
    const enumerate = navigator.mediaDevices.enumerateDevices.bind(
      navigator.mediaDevices,
    );
    window.cameraAttempts = [];
    navigator.mediaDevices.enumerateDevices = async () => [
      {
        kind: "videoinput",
        deviceId: "virtual-broken",
        label: "NDI Virtual Camera",
      },
      { kind: "videoinput", deviceId: "physical-working", label: "HD Webcam" },
      ...(await enumerate()).filter((d) => d.kind !== "videoinput"),
    ];
    navigator.mediaDevices.getUserMedia = async (options) => {
      const id = options.video?.deviceId?.exact;
      window.cameraAttempts.push(id);
      if (id === "virtual-broken")
        throw new DOMException("Virtual input unavailable", "NotReadableError");
      return capture({ ...options, video: options.video ? true : false });
    };
  });
  await fallback.goto(base + "?room=lobby");
  await fallback.locator("#preview-camera").click();
  await fallback.waitForFunction(
    () => document.querySelector("#local").videoWidth > 0,
  );
  assert.deepEqual(
    await fallback.evaluate(() => window.cameraAttempts.slice(0, 2)),
    ["virtual-broken", "physical-working"],
  );
  assert.equal(
    await fallback.evaluate(() => CircallCall.snapshot().inCall),
    false,
  );
  await fallback.evaluate(
    () => (window.previewTrack = stream.getVideoTracks()[0]),
  );
  await fallback.locator("#settings-open").click();
  await fallback.locator("#stop-preview").click();
  assert.equal(
    await fallback.evaluate(() => window.previewTrack.readyState),
    "ended",
  );
  assert.equal(await fallback.evaluate(() => stream), null);
  await fallback.close();

  const alice = await pageFor("Alex Rivera"),
    bob = await pageFor("Sam Cruz");
  await relay(alice, "Alex Rivera");
  await relay(bob, "Sam Cruz");
  await alice.goto(base + "?room=lobby");
  await bob.goto(base + "?room=lobby");
  assert.equal(await alice.locator("#dashboard-link").count(), 0);
  await alice.locator("#brand-toggle").click();
  assert(await alice.locator("#site-navigation").isVisible());
  await alice.keyboard.press("Escape");
  await alice.waitForFunction(
    () =>
      document.querySelector("#nav-toggle").getAttribute("aria-expanded") ===
      "false",
  );
  await alice.locator("#preview-camera").click();
  await alice.waitForFunction(
    () => document.querySelector("#local").videoWidth > 0,
  );
  await alice.evaluate(
    () => (window.previewBeforeJoin = stream.getVideoTracks()[0]),
  );
  await alice.locator("#settings-open").click();
  await alice.locator("#test-microphone").click();
  await alice.waitForFunction(() => !!CircallCall.snapshot().microphone);
  await alice.locator("#mirror-video").uncheck();
  assert.equal(
    await alice.locator("#local").evaluate((video) => video.style.transform),
    "none",
  );
  await alice.locator("#video-quality").selectOption("360");
  await alice.screenshot({
    path: "docs/settings-design-preview.png",
    fullPage: true,
  });
  await alice.locator("#settings-close").click();
  await alice.locator("#join").click();
  await alice.waitForFunction(
    () =>
      document.querySelector("#participant-count").textContent ===
      "1 / 8 in call",
  );
  assert(await alice.locator("#chat-input").isEnabled());
  assert(
    await alice.evaluate(
      () => stream.getVideoTracks()[0] === window.previewBeforeJoin,
    ),
  );
  await bob.locator("#join").click();
  await alice.waitForFunction(
    () =>
      document.querySelector("#participant-count").textContent ===
      "2 / 8 in call",
  );
  await alice.locator("#settings-open").click();
  await alice.evaluate(
    () => (window.beforeSwitch = stream.getVideoTracks()[0]),
  );
  const selectedCamera = await alice.locator("#camera-select").inputValue();
  await alice.locator("#camera-select").selectOption(selectedCamera);
  await alice.waitForFunction(
    () => stream.getVideoTracks()[0] !== window.beforeSwitch,
  );
  assert.equal(
    await alice.evaluate(() => window.beforeSwitch.readyState),
    "ended",
  );
  await alice.locator("#settings-close").click();
  await alice.locator("#hand-toggle").click();
  await bob.waitForFunction(
    () => document.querySelector('#videos figure[data-hand="true"]') !== null,
  );
  await alice.locator("#people-toggle").click();
  assert.equal(await alice.locator("#people-list .person-row").count(), 2);
  await alice.locator("#people-close").click();
  await alice.locator("#chat-toggle").click();
  await alice.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 960;
      canvas.height = 540;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#800000";
      ctx.fillRect(0, 0, 960, 540);
      ctx.fillStyle = "#f6c343";
      ctx.fillRect(60, 60, 350, 180);
      return canvas.captureStream(15);
    };
  });
  await alice.locator("#screen-share").click();
  await bob.waitForFunction(
    () => document.querySelector("#videos figure.presenting") !== null,
  );
  assert.equal(
    await alice.locator("#screen-share").getAttribute("aria-pressed"),
    "true",
  );
  await alice.locator("#video-toggle").click();
  assert.equal(await alice.evaluate(() => stream.getVideoTracks().length), 0);
  assert.equal(
    await bob.locator("#videos figure.presenting.camera-off").count(),
    0,
  );
  await alice.evaluate(() =>
    presentation.getVideoTracks()[0].dispatchEvent(new Event("ended")),
  );
  await bob.waitForFunction(
    () => document.querySelector("#videos figure.presenting") === null,
  );
  assert.equal(
    await alice.locator("#screen-share").getAttribute("aria-pressed"),
    "false",
  );
  await alice.locator("#video-toggle").click();
  await bob.waitForFunction(
    () => document.querySelector("#videos figure.camera-off") === null,
  );
  await alice.locator("#hand-toggle").click();
  await alice.locator("#fullscreen-toggle").click();
  await alice.waitForFunction(() => document.fullscreenElement !== null);
  await alice.locator("#fullscreen-toggle").click();
  await alice.waitForFunction(() => document.fullscreenElement === null);
  await alice.waitForFunction(
    () =>
      [...document.querySelectorAll("#videos video")].every(
        (v) => v.readyState >= 2,
      ),
    { timeout: 15000 },
  );
  await alice.locator("#chat-input").fill("Hello <script>alert(1)</script>");
  await alice.locator("#chat-send").click();
  await bob.locator(".chat-entry").waitFor();
  assert(
    (await bob.locator(".chat-entry p").textContent()).includes("<script>"),
  );
  assert.equal(await bob.locator("#chat-log script").count(), 0);
  await bob.locator("#chat-input").fill("Hello Alex! The call is working.");
  await bob.locator("#chat-send").click();
  await alice.waitForFunction(
    () => document.querySelectorAll(".chat-entry").length === 2,
  );
  await alice.locator("#video-toggle").click();
  await bob.waitForFunction(
    () => document.querySelectorAll("#videos figure.camera-off").length === 1,
  );
  assert.equal(
    await alice.locator("#video-toggle").getAttribute("aria-pressed"),
    "false",
  );
  assert.equal(await alice.evaluate(() => stream.getVideoTracks().length), 0);
  await alice.locator("#audio-toggle").click();
  await bob.waitForFunction(() =>
    [...document.querySelectorAll(".tile-state")].some(
      (e) => e.textContent === "Mic off",
    ),
  );
  await alice.locator("#video-toggle").click();
  await alice.locator("#audio-toggle").click();
  await alice.locator("#chat-input").fill("Glad we could all make it.");
  await alice.locator("#chat-send").click();
  await alice.waitForFunction(
    () => document.querySelectorAll(".chat-entry").length === 3,
  );
  await alice.evaluate(() => document.querySelector(".chat-entry").remove());
  await alice.screenshot({
    path: "docs/call-design-preview.png",
    fullPage: true,
  });
  await alice.setViewportSize({ width: 390, height: 844 });
  assert(
    await alice.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await alice.locator("#chat-toggle").click();
  assert(await alice.locator("#chat-panel").isVisible());
  await alice.keyboard.press("Escape");
  assert(!(await alice.locator("#chat-panel").isVisible()));
  await alice.screenshot({ path: ".tools/call-mobile.png", fullPage: true });
  // Leaving during a pending sender replacement must release the new camera,
  // rather than resurrecting a stream when the asynchronous operation completes.
  await alice.setViewportSize({ width: 1440, height: 950 });
  await alice.locator("#settings-open").click();
  await alice.evaluate(() => {
    window.switchTracks = [];
    const capture = navigator.mediaDevices.getUserMedia.bind(
      navigator.mediaDevices,
    );
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const result = await capture(constraints);
      window.switchTracks.push(...result.getTracks());
      return result;
    };
    const peer = [...participants.values()][0].peer;
    const sender = peer
      .getTransceivers()
      .find((t) => t.receiver.track.kind === "video").sender;
    sender.replaceTrack = () =>
      new Promise((resolve) => {
        window.switchWaiting = true;
        window.finishSwitch = resolve;
      });
  });
  await alice
    .locator("#camera-select")
    .selectOption(await alice.locator("#camera-select").inputValue());
  await alice.waitForFunction(() => window.switchWaiting);
  await alice.locator("#settings-close").click();
  await alice.locator("#leave").click();
  await alice.evaluate(() => window.finishSwitch());
  await alice.waitForFunction(
    () =>
      window.switchTracks.length > 0 &&
      window.switchTracks.every((t) => t.readyState === "ended"),
  );
  assert.equal(await alice.evaluate(() => stream), null);
  // Rejoin to continue the ordinary leave/rejoin regression below.
  await alice.locator("#join").click();
  await alice.waitForFunction(
    () =>
      document.querySelector("#participant-count").textContent ===
      "2 / 8 in call",
  );
  await bob.locator("#leave").click();
  await alice.waitForFunction(
    () =>
      document.querySelector("#participant-count").textContent ===
      "1 / 8 in call",
  );
  await alice.locator("#leave").click();
  assert(await alice.locator("#join").isEnabled());
  assert(!(await alice.locator("#chat-input").isEnabled()));
  await alice.locator("#join").click();
  await alice.waitForFunction(
    () =>
      document.querySelector("#participant-count").textContent ===
      "1 / 8 in call",
  );
  await alice.evaluate(() => {
    const videos = document.querySelector("#videos");
    for (let i = 1; i < 8; i++) {
      const tile = document.querySelector("#local-tile").cloneNode(true);
      tile.removeAttribute("id");
      tile.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
      videos.append(tile);
    }
    videos.dataset.count = "8";
  });
  assert(
    await alice.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await alice.setViewportSize({ width: 1440, height: 950 });
  assert(
    await alice.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  assert.equal(errors.length, 0, errors.join("\n"));
  await alice.locator("#logout").click();
  await alice.locator("#login").waitFor({ state: "visible" });
  assert.equal(
    await alice.evaluate(() => document.body.classList.contains("call-mode")),
    false,
  );
  console.log(
    "PASS: device permission/missing/busy errors, virtual-camera fallback, live preview/reuse, device switching and release, settings/mirror, screen sharing and restoration, raised hands, participant/chat panels, fullscreen, navigation drawer, desktop/mobile layouts, two real browser media peers with simulated auth/signaling, chat and leave/rejoin.",
  );
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
