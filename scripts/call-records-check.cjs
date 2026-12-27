// Runs only against dashboard-check's isolated loopback BSL/SQLite fixture.
const assert = require("node:assert/strict");

module.exports = async function checkCallRecords({
  base,
  account,
  post,
  eventually,
  pause,
}) {
  const host = await account("RecordHost");
  const guest = await account("RecordGuest");
  const outsider = await account("RecordOther");
  const form = {
    title: "Records circle",
    description: "Our original agenda",
    starts_at: String(Math.floor(Date.now() / 1000) + 3600),
    duration: "60",
    timezone: "Asia/Manila",
  };
  const created = await post(host.context, "/api/meetings", form);
  assert.equal(created.status(), 201, await created.text());
  const { room, url: link } = await created.json();
  const details = async (account = host) =>
    (
      await account.context.request.get(`${base}/api/meeting?room=${room}`)
    ).json();
  const chat = async (account = host, cursor = "") =>
    (
      await account.context.request.get(
        `${base}/api/chat?room=${room}${cursor}`,
      )
    ).json();
  const update = { ...form, room };
  assert.equal(
    (await post(guest.context, "/api/meetings/update", update)).status(),
    403,
  );
  assert.equal(
    (
      await host.context.request.post(base + "/api/meetings/update", {
        form: update,
        headers: { Origin: base },
      })
    ).status(),
    403,
  );
  for (const change of [
    { title: "" },
    { title: "é".repeat(61) },
    { description: "x".repeat(1001) },
    { duration: "481" },
    { duration: "4" },
    { duration: "abc" },
    { starts_at: "1" },
    { starts_at: String(Math.floor(Date.now() / 1000) + 94694400) },
    { starts_at: "0);DROP TABLE meetings;--" },
    { timezone: "" },
  ])
    assert.equal(
      (
        await post(host.context, "/api/meetings/update", {
          ...update,
          ...change,
        })
      ).status(),
      400,
      JSON.stringify(change),
    );
  assert.equal(
    (
      await host.context.request.get(
        `${base}/api/chat?room=${room}&before=1%20OR%201=1`,
      )
    ).status(),
    400,
  );
  assert.equal(
    (await host.context.request.get(`${base}/api/chat?room=missing`)).status(),
    404,
  );

  // Edit from the dashboard: prefilled fields, same invitation, persistent values.
  await host.page.goto(base);
  await host.page
    .getByRole("button", { name: "Edit details", exact: true })
    .click();
  assert.equal(
    await host.page.locator("#schedule-name").inputValue(),
    form.title,
  );
  assert.equal(
    await host.page.locator('textarea[name="description"]').inputValue(),
    form.description,
  );
  await host.page.screenshot({ path: ".tools/call-edit.png" });
  await host.page.locator('select[name="duration"]').selectOption("90");
  let response = host.page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/meetings/update") &&
      r.request().method() === "POST",
  );
  await host.page.locator("#schedule-submit").click();
  assert.equal((await response).status(), 200);
  await host.page.locator("#schedule-dialog").waitFor({ state: "hidden" });
  assert.equal((await details()).starts_at, Number(form.starts_at));
  assert.equal((await details()).duration, 90);
  assert.equal((await details()).room, room);

  await guest.page.goto(link);
  await host.page.goto(link);
  for (const person of [host, guest]) {
    await person.page.locator("#join:not([disabled])").waitFor();
    await person.page.locator("#video-toggle").click();
    await person.page.locator("#audio-toggle").click();
    await person.page.locator("#join").click();
  }
  await host.page.waitForFunction(
    () =>
      document.querySelector("#participant-count").textContent ===
      "2 / 8 in call",
  );
  assert(!(await guest.page.locator("#edit-call").isVisible()));

  // Editing while people are connected updates the other browser immediately.
  const title = "Circle's <img src=x onerror=alert(1)> catch-up";
  const description =
    "Review today's tasks. <script>alert(1)</script>'); DROP TABLE meetings;--";
  const startsAt = Math.floor(Date.now() / 60000) * 60 + 7200;
  await host.page.locator("#edit-call").click();
  await host.page.locator("#schedule-name").fill(title);
  await host.page.locator('textarea[name="description"]').fill(description);
  await host.page.locator('select[name="duration"]').selectOption("120");
  const wallTime = await host.page.evaluate((seconds) => {
    const date = new Date(seconds * 1000);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
  }, startsAt);
  await host.page.locator("#schedule-start").fill(wallTime);
  response = host.page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/meetings/update") &&
      r.request().method() === "POST",
  );
  await host.page.locator("#schedule-submit").click();
  const edited = await response;
  assert.equal(edited.status(), 200, await edited.text());
  assert.equal((await edited.json()).url, link);
  await guest.page.waitForFunction(
    (title) => document.querySelector("#call-title").textContent === title,
    title,
  );
  assert.equal(
    await guest.page.locator("#call-description").textContent(),
    description,
  );
  assert.equal(
    await guest.page
      .locator("#call-title img, #call-description script")
      .count(),
    0,
  );
  assert.equal((await details()).starts_at, startsAt);
  assert.equal((await details()).duration, 120);
  assert.equal((await details(guest)).is_owner, 0);
  assert.equal((await details()).is_owner, 1);
  assert.equal((await details()).timezone, "Asia/Manila");

  const other = await (
    await post(outsider.context, "/api/meetings", { ...form, instant: "1" })
  ).json();
  await outsider.page.goto(other.url);
  await outsider.page.locator("#join:not([disabled])").waitFor();
  await outsider.page.locator("#video-toggle").click();
  await outsider.page.locator("#audio-toggle").click();
  await outsider.page.locator("#join").click();
  await outsider.page.waitForFunction(() => CircallCall.snapshot().inCall);
  const firstText = "A message that stays after everyone leaves.";
  const escapedText =
    "<img src=x onerror=alert(1)>'); DROP TABLE chat_messages;--";
  await host.page.locator("#chat-input").fill(firstText);
  await host.page.locator("#chat-send").click();
  await guest.page.locator(".chat-entry").waitFor();
  await host.page.evaluate(
    ({ escapedText, wrongRoom }) => {
      send({
        kind: "chat",
        text: escapedText,
        room: wrongRoom,
        user: { name: "Forged author" },
        own: false,
      });
      send({ kind: "chat", text: "é".repeat(500) });
      send({ kind: "chat", text: "é".repeat(501) }); // Rejected: >1000 UTF-8 bytes.
      for (let i = 1; i <= 107; i++)
        send({ kind: "chat", text: `Saved message ${i}` });
    },
    { escapedText, wrongRoom: other.room },
  );
  await guest.page.waitForFunction(
    () => document.querySelectorAll(".chat-entry").length === 110,
  );
  assert.equal(await outsider.page.locator(".chat-entry").count(), 0);
  assert.equal(
    await guest.page.locator(".chat-entry img, .chat-entry script").count(),
    0,
  );
  assert.equal(await host.page.locator(".chat-entry.own").count(), 110);
  assert.equal(await guest.page.locator(".chat-entry.own").count(), 0);
  const latest = await chat();
  assert.equal(latest.messages.length, 100);
  assert(latest.has_more);
  assert(
    latest.messages.every(
      (m) =>
        m.own === 1 && m.name === "RecordHost" && Number.isInteger(m.sent_at),
    ),
  );
  const oldestLatest = Math.min(...latest.messages.map((m) => m.id));
  const earlier = await chat(host, `&before=${oldestLatest}`);
  assert.equal(earlier.messages.length, 10);
  assert(!earlier.has_more);
  const first = earlier.messages.find((m) => m.text === firstText);
  assert(first);
  assert.equal(
    earlier.messages.find((m) => m.text === escapedText).name,
    "RecordHost",
  );
  assert.equal(
    earlier.messages.filter((m) => m.text === "é".repeat(500)).length,
    1,
  );
  assert.equal(
    new Set([...latest.messages, ...earlier.messages].map((m) => m.id)).size,
    110,
  );

  // A separate waiting browser can read the archive without joining/capturing media.
  const review = await guest.context.newPage();
  review.setDefaultTimeout(15000);
  await review.goto(link);
  await review.waitForFunction(
    () => document.querySelectorAll(".chat-entry").length === 100,
  );
  assert.equal(
    await review.evaluate(() => CircallCall.snapshot().inCall),
    false,
  );
  assert(await review.locator("#chat-input").isDisabled());
  await review.locator("#chat-earlier").click();
  await review.waitForFunction(
    () => document.querySelectorAll(".chat-entry").length === 110,
  );
  assert(!(await review.locator("#chat-earlier").isVisible()));
  // More than a page arrives while this browser is outside the live call. Old
  // visible messages must not make pagination skip the gap in the middle.
  await host.page.evaluate(() => {
    for (let i = 1; i <= 105; i++)
      send({ kind: "chat", text: `While you were away ${i}` });
  });
  await guest.page.waitForFunction(
    () => document.querySelectorAll(".chat-entry").length === 215,
  );
  await review.locator("#chat-refresh").click();
  await review.locator("#chat-refresh").waitFor({ state: "visible" });
  await eventually(async () =>
    assert(!(await review.locator("#chat-refresh").isDisabled())),
  );
  assert.equal(await review.locator(".chat-entry").count(), 210);
  async function loadAll(page) {
    while (await page.locator("#chat-earlier").isVisible()) {
      await page.locator("#chat-earlier").click();
      await eventually(async () =>
        assert(!(await page.locator("#chat-earlier").isDisabled())),
      );
    }
    assert.equal(await page.locator(".chat-entry").count(), 215);
  }
  await loadAll(review);
  assert.equal(
    await review
      .locator(`.chat-entry[data-message-id="${first.id}"] time`)
      .getAttribute("datetime"),
    new Date(first.sent_at * 1000).toISOString(),
  );
  const ids = await review
    .locator(".chat-entry")
    .evaluateAll((nodes) =>
      nodes.map((node) => Number(node.dataset.messageId)),
    );
  assert.deepEqual(
    ids,
    [...ids].sort((a, b) => a - b),
  );
  await host.page.locator("#leave").click();
  assert.equal(await host.page.locator(".chat-entry").count(), 215);
  await guest.page.locator("#leave").click();
  await outsider.page.locator("#leave").click();
  await review.reload();
  await review.waitForFunction(
    () => document.querySelectorAll(".chat-entry").length === 100,
  );
  await review.setViewportSize({ width: 390, height: 844 });
  assert(await review.locator("#edit-call").isHidden());
  await review.locator("#chat-toggle").click();
  await loadAll(review);
  await review.screenshot({ path: ".tools/chat-saved-mobile.png" });
  await review.setViewportSize({ width: 844, height: 390 });
  const composer = await review.locator("#chat-input").boundingBox();
  assert(
    composer && composer.y + composer.height <= 390,
    "Chat composer stays visible in phone landscape",
  );
  const chatLog = await review.locator("#chat-log").boundingBox();
  assert(
    chatLog && chatLog.height > 0 && chatLog.y + chatLog.height <= composer.y,
    "Conversation scrolls above the composer",
  );
  assert(
    await review.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );

  // A new sign-in to the same account retains attribution, without localStorage.
  await host.page.locator("#logout").click();
  await host.page.locator("#login").waitFor({ state: "visible" });
  assert.equal(await host.page.locator(".chat-entry").count(), 0);
  assert.equal(
    (await host.context.request.get(`${base}/api/chat?room=${room}`)).status(),
    401,
  );
  assert.equal(
    (
      await host.context.request.post(base + "/api/meetings/update", {
        form: update,
      })
    ).status(),
    401,
  );
  await host.context.request.get(base + "/__test/signin?as=RecordHost");
  await host.page.goto(link);
  await host.page.waitForFunction(
    () => document.querySelectorAll(".chat-entry.own").length === 100,
  );

  // Existing schedules can be kept after their start, including original seconds.
  const pastStart = Math.floor(Date.now() / 1000) + 2;
  const past = await (
    await post(host.context, "/api/meetings", {
      ...form,
      starts_at: String(pastStart),
    })
  ).json();
  while (Date.now() / 1000 <= pastStart) await pause(100);
  const pastEdit = await host.context.newPage();
  await pastEdit.goto(past.url);
  await pastEdit.locator("#edit-call").click();
  await pastEdit.locator("#schedule-name").fill("Renamed after starting");
  response = pastEdit.waitForResponse(
    (r) =>
      r.url().endsWith("/api/meetings/update") &&
      r.request().method() === "POST",
  );
  await pastEdit.locator("#schedule-submit").click();
  assert.equal((await response).status(), 200);
  const pastDetails = await (
    await host.context.request.get(`${base}/api/meeting?room=${past.room}`)
  ).json();
  assert.equal(pastDetails.starts_at, pastStart);
  assert.equal(pastDetails.title, "Renamed after starting");
  await pastEdit.locator("#edit-call").click();
  await pastEdit.locator("#schedule-instant").check();
  response = pastEdit.waitForResponse(
    (r) =>
      r.url().endsWith("/api/meetings/update") &&
      r.request().method() === "POST",
  );
  await pastEdit.locator("#schedule-submit").click();
  assert.equal((await response).status(), 200);
  assert.equal(
    (
      await (
        await host.context.request.get(`${base}/api/meeting?room=${past.room}`)
      ).json()
    ).starts_at,
    0,
  );
  await pastEdit.close();
  assert.equal(
    (
      await post(host.context, "/api/meetings/cancel", { room: past.room })
    ).status(),
    200,
  );
  assert.equal(
    (
      await post(host.context, "/api/meetings/update", {
        ...update,
        room: past.room,
      })
    ).status(),
    410,
  );
  await review.close();
  console.log(
    "PASS: host-only dashboard/live editing, unchanged call links, guest live updates, UTC round trip, past/instant schedules, validation/CSRF; persistent room chat, pagination, original authors/times, room isolation, UTF-8 limits, escaping, leave/reload/sign-out/mobile reading.",
  );

  return async function verifyRestart() {
    await host.context.request.get(base + "/__test/signin?as=RecordHost");
    const persisted = await details();
    assert.equal(persisted.title, title);
    assert.equal(persisted.description, description);
    assert.equal(persisted.starts_at, startsAt);
    assert.equal(persisted.room, room);
    const messages = await chat(host, `&before=${oldestLatest}`);
    assert.equal(messages.messages.length, 10);
    assert.deepEqual(
      messages.messages.find((m) => m.id === first.id),
      first,
    );
    await host.page.goto(link);
    await host.page.waitForFunction(
      () => document.querySelectorAll(".chat-entry.own").length === 100,
    );
    console.log(
      "PASS: edited call details and saved chat persist through a real BSL server restart.",
    );
  };
};
