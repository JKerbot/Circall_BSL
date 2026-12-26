// Plain HTTP fixture simulates Codespaces' internal hop. It binds loopback,
// uses synthetic sessions and a separate database, and loads no real secrets.
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const { spawn } = require("node:child_process");
const assert = require("node:assert/strict");
const WebSocket = require("../.tools/node_modules/ws");
const root = path.resolve(__dirname, "..");
const base = "http://127.0.0.1:8445";
const external = "https://circall-security-8445.app.github.dev";
const proxyOrigin = "http://localhost:8445";
const stem = `.tools/security-check-${Date.now()}`;
let child;
let output = "";
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function request(route, { cookie, origin, token, form } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (origin) headers.Origin = origin;
  if (token) headers["X-CSRF-Token"] = token;
  return fetch(base + route, {
    headers,
    method: form ? "POST" : "GET",
    body: form ? new URLSearchParams(form) : undefined,
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
  });
}
async function login(name) {
  const response = await request(`/__test/signin?as=${name}`);
  assert.equal(response.status, 200);
  return response.headers.get("set-cookie").split(";")[0];
}
async function tokenFor(cookie) {
  const response = await request("/api/csrf", { cookie });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  const { token } = await response.json();
  assert.match(token, /^[a-f0-9]{64}$/);
  return token;
}
function admission(cookie, origin, token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:8445/signal?room=lobby${token ? `&csrf=${token}` : ""}`,
      { origin, headers: { Cookie: cookie || "" } },
    );
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error("WebSocket admission timed out"));
    }, 5000);
    ws.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    ws.on("message", (raw) => {
      const message = JSON.parse(raw.toString());
      if (["self", "error"].includes(message.kind)) {
        clearTimeout(timer);
        resolve({ ws, message });
      }
    });
  });
}
(async () => {
  const listener = net.createServer();
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(8445, "127.0.0.1", resolve);
  });
  await new Promise((resolve) => listener.close(resolve));
  fs.mkdirSync(path.join(root, ".tools"), { recursive: true });
  const config = fs
    .readFileSync(path.join(root, "config.example.bzg"), "utf8")
    .replace("https://YOUR-CODESPACE-8000.app.github.dev", external)
    .replace("var serverPort = 8000;", "var serverPort = 8445;");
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
  app = app.replace(
    '    if (path == "/") {',
    `    if (path == "/__test/signin") {
      var name=server.getQuery("as");
      var json=stringifyJSON({sub:name,name:name});
      var id=server.oauthSessionCreate(json);
      server.addHeader("Set-Cookie: bsl_session=" + id + "; Path=/; HttpOnly; Secure; SameSite=Lax");
      server.sendResponse("Fixture login", "text/plain",200);
    } else if (path == "/") {`,
  );
  fs.writeFileSync(path.join(root, `${stem}-app.bzg`), app);
  child = spawn(
    process.env.CIRCALL_BSL_PATH ||
      (process.platform === "win32"
        ? "C:/Program Files/Bonezegei/bonezegei.exe"
        : "bonezegei"),
    [`${stem}-app.bzg`],
    { cwd: root, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  child.stdout.on("data", (data) => (output += data.toString()));
  child.stderr.on("data", (data) => (output += data.toString()));
  child.on("error", (error) => (output += error.message));
  let ready = false;
  for (let i = 0; i < 50; i++) {
    try {
      if ((await request("/")).status === 200) {
        ready = true;
        break;
      }
    } catch {}
    await pause(100);
  }
  assert(ready, output || "Fixture did not start");
  assert.equal((await request("/api/csrf")).status, 401);
  const alice = await login("Alice"),
    bob = await login("Bob");
  const aliceToken = await tokenFor(alice),
    bobToken = await tokenFor(bob);
  assert.equal(await tokenFor(alice), aliceToken);
  assert.notEqual(aliceToken, bobToken);
  for (const [origin, token] of [
    [external, undefined],
    [external, bobToken],
    [proxyOrigin, undefined],
    [proxyOrigin, bobToken],
    ["https://untrusted.example", aliceToken],
    ["http://localhost:8000", aliceToken],
  ]) {
    assert.equal(
      (await request("/logout", { cookie: alice, origin, token, form: {} }))
        .status,
      403,
    );
    assert.equal((await request("/api/me", { cookie: alice })).status, 200);
  }
  const form = {
    title: "Proxy-safe schedule",
    starts_at: String(Math.floor(Date.now() / 1000) + 3600),
    duration: "60",
    timezone: "Asia/Manila",
  };
  for (const origin of [external, proxyOrigin])
    assert.equal(
      (
        await request("/api/meetings", {
          cookie: bob,
          origin,
          token: bobToken,
          form,
        })
      ).status,
      201,
    );
  assert.equal(
    (await request("/api/meetings", { cookie: bob, origin: proxyOrigin, form }))
      .status,
    403,
  );
  assert.equal(
    (
      await request("/api/meetings", {
        cookie: bob,
        origin: "https://untrusted.example",
        token: bobToken,
        form,
      })
    ).status,
    403,
  );
  for (const [cookie, origin, token] of [
    [bob, proxyOrigin, undefined],
    [bob, proxyOrigin, aliceToken],
    [bob, "https://untrusted.example", bobToken],
    [undefined, proxyOrigin, bobToken],
  ]) {
    const result = await admission(cookie, origin, token);
    assert.equal(result.message.kind, "error");
    result.ws.terminate();
  }
  const admitted = await admission(bob, proxyOrigin, bobToken);
  assert.equal(admitted.message.kind, "self");
  const closed = new Promise((resolve) => admitted.ws.once("close", resolve));
  assert.equal(
    (
      await request("/logout", {
        cookie: bob,
        origin: proxyOrigin,
        token: bobToken,
        form: {},
      })
    ).status,
    200,
  );
  await closed;
  assert.equal((await request("/api/me", { cookie: bob })).status, 401);
  assert.equal((await request("/api/csrf", { cookie: bob })).status, 401);
  assert.equal(
    (
      await request("/logout", {
        cookie: alice,
        origin: external,
        token: aliceToken,
        form: {},
      })
    ).status,
    200,
  );
  assert.equal((await request("/api/me", { cookie: alice })).status, 401);
  console.log(
    "PASS: Codespaces internal Origin with session-bound CSRF, same-origin writes, cross-origin/missing/wrong-session rejection, authenticated WebSocket admission, logout cookie/session clearing and active-call disconnection.",
  );
})()
  .catch((error) => {
    console.error(error);
    console.error(output);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (child && child.exitCode === null) {
      const exit = new Promise((resolve) => child.once("exit", resolve));
      child.kill();
      await exit;
    }
  });
