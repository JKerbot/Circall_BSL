// Real browser WebRTC, with canvas-generated screen tracks and synthetic cameras.
const assert = require("node:assert/strict");
module.exports = async function checkPresentation({
  alice,
  bob,
  pageFor,
  relay,
  base,
}) {
  async function installScreen(page, label) {
    await page.evaluate((label) => {
      window.testScreenTracks = [];
      window.makeTestScreen = () => {
        const canvas = document.createElement("canvas");
        canvas.width = 1280;
        canvas.height = 720;
        const ctx = canvas.getContext("2d");
        const media = canvas.captureStream(15);
        const track = media.getVideoTracks()[0];
        window.testScreenTracks.push(track);
        let timer;
        function draw() {
          if (track.readyState !== "live") {
            clearInterval(timer);
            return;
          }
          ctx.fillStyle = "#800000";
          ctx.fillRect(0, 0, 1280, 720);
          ctx.fillStyle = "#f6c343";
          ctx.fillRect(55, 55, 1170, 8);
          ctx.font = "bold 52px sans-serif";
          ctx.fillText(label, 60, 160);
          ctx.font = "28px sans-serif";
          ctx.fillStyle = "#fffaf2";
          ctx.fillText("A shared screen for your circle", 60, 230);
        }
        draw();
        timer = setInterval(draw, 100);
        return media;
      };
      navigator.mediaDevices.getDisplayMedia = async () =>
        window.makeTestScreen();
    }, label);
  }
  async function focus(page, key) {
    await page.waitForFunction(
      (key) =>
        document.querySelector("#video-focus > figure")?.dataset.tileKey ===
        key,
      key,
    );
  }
  async function gallery(page) {
    await page.waitForFunction(
      () => document.querySelector("#videos").dataset.layout === "gallery",
    );
  }
  async function screenPlaying(page, key) {
    try {
      await page.waitForFunction((key) => {
        const video = document.querySelector(
          `figure[data-tile-key="${key}"] video`,
        );
        return (
          video?.readyState >= 2 &&
          video.videoWidth > 0 &&
          Math.abs(video.videoWidth / video.videoHeight - 16 / 9) < 0.1 &&
          !video.paused
        );
      }, key);
    } catch (error) {
      const diagnostics = await page.evaluate((key) => {
        const video = document.querySelector(
          `figure[data-tile-key="${key}"] video`,
        );
        return {
          video: video && {
            width: video.videoWidth,
            height: video.videoHeight,
            ready: video.readyState,
            paused: video.paused,
            tracks: video.srcObject?.getTracks().map((t) => ({
              kind: t.kind,
              muted: t.muted,
              state: t.readyState,
            })),
          },
          peers: [...participants.values()].map((p) => ({
            name: p.user.name,
            state: p.peer?.connectionState,
            slots: p.peer?.getTransceivers().map((t) => ({
              mid: t.mid,
              direction: t.currentDirection,
              kind: t.receiver.track.kind,
              muted: t.receiver.track.muted,
              sending: !!t.sender.track,
            })),
          })),
        };
      }, key);
      throw new Error(
        `Screen playback failed: ${JSON.stringify(diagnostics)}`,
        { cause: error },
      );
    }
    const pixel = await page
      .locator(`figure[data-tile-key="${key}"] video`)
      .evaluate((video) => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        canvas.getContext("2d").drawImage(video, 0, 0, 1, 1);
        return [...canvas.getContext("2d").getImageData(0, 0, 1, 1).data];
      });
    assert(
      pixel[0] > 90 && pixel[1] < 50 && pixel[2] < 50,
      "Remote screen receives actual maroon canvas frames",
    );
  }
  await installScreen(alice, "Project circle · presentation");
  await installScreen(bob, "Sam's shared notes");
  const aliceId = await alice.evaluate(() => selfId);
  const bobId = await bob.evaluate(() => selfId);
  const aliceScreen = `screen-${aliceId}`;
  const bobScreen = `screen-${bobId}`;
  const aliceCamera = `camera-${aliceId}`;
  await gallery(alice);
  await gallery(bob);
  await alice.locator("#screen-share").click();
  await focus(alice, "local-screen");
  await focus(bob, aliceScreen);
  await screenPlaying(bob, aliceScreen);
  await alice
    .locator(`figure[data-tile-key="camera-${bobId}"] .tile-pin`)
    .click();
  await focus(alice, `camera-${bobId}`);
  await focus(bob, aliceScreen); // Pinning never changes the other person's view.
  await alice.locator("#video-focus .tile-pin").click();
  await gallery(alice);
  await alice.locator("#follow-presentation").click();
  await focus(alice, "local-screen");
  assert.equal(await alice.locator("#videos figure").count(), 3);
  assert.equal(await bob.locator("#video-sidebar figure").count(), 2);
  assert(
    await alice.evaluate(
      () =>
        document.querySelector("#local").srcObject === stream &&
        stream.getVideoTracks()[0].readyState === "live",
    ),
  );
  const separate = await bob.evaluate(
    ({ camera, screen }) => {
      const a = document.querySelector(
        `figure[data-tile-key="${camera}"] video`,
      ).srcObject;
      const b = document.querySelector(
        `figure[data-tile-key="${screen}"] video`,
      ).srcObject;
      return (
        a !== b &&
        a.getVideoTracks()[0] !== b.getVideoTracks()[0] &&
        b.getAudioTracks().length === 0
      );
    },
    { camera: aliceCamera, screen: aliceScreen },
  );
  assert(separate, "Camera and screen remain separate media tracks");
  const main = await bob.locator("#video-focus figure").boundingBox();
  const thumbnail = await bob
    .locator("#video-sidebar figure")
    .first()
    .boundingBox();
  assert(
    main.width * main.height > thumbnail.width * thumbnail.height * 2,
    "Presentation is the largest tile",
  );
  await bob.screenshot({ path: ".tools/presentation-desktop.png" });

  const pin = bob.locator("#local-tile .tile-pin");
  await pin.focus();
  await bob.keyboard.press("Enter");
  await focus(bob, "local-camera");
  assert.equal(await pin.getAttribute("aria-pressed"), "true");
  assert(await pin.evaluate((button) => button === document.activeElement));
  await bob.locator(`figure[data-tile-key="${aliceCamera}"] .tile-pin`).click();
  await focus(bob, aliceCamera);
  await bob.locator(`figure[data-tile-key="${aliceScreen}"] .tile-pin`).click();
  await focus(bob, aliceScreen);
  await bob.locator("#video-focus .tile-pin").click();
  await gallery(bob);
  assert(
    await alice.evaluate(
      () => presentation.getVideoTracks()[0].readyState === "live",
    ),
  );
  await bob.locator("#follow-presentation").click();
  await focus(bob, aliceScreen);
  await bob.locator("#gallery-view").click();
  await gallery(bob);
  await bob.locator("#follow-presentation").click();
  await focus(bob, aliceScreen);
  await screenPlaying(bob, aliceScreen);

  // A late arrival must receive the screen on the pre-negotiated screen slot.
  const late = await pageFor("Taylor Reyes");
  await relay(late, "Taylor Reyes");
  await late.goto(base + "?room=lobby");
  await late.locator("#join:not([disabled])").waitFor();
  await late.locator("#join").click();
  await late.waitForFunction(
    () =>
      document.querySelector("#participant-count").textContent ===
      "3 / 8 in call",
  );
  await focus(late, aliceScreen);
  await screenPlaying(late, aliceScreen);
  await bob.locator("#screen-share").click();
  await focus(alice, bobScreen);
  await focus(bob, "local-screen");
  await screenPlaying(alice, bobScreen);
  await bob.locator(`figure[data-tile-key="${aliceScreen}"] .tile-pin`).click();
  await focus(bob, aliceScreen);
  await bob.locator("#screen-share").click();
  await bob.waitForFunction(
    () => document.querySelector("#local-presentation") === null,
  );
  await focus(bob, aliceScreen);
  const lateId = await late.evaluate(() => selfId);
  await bob
    .locator(`figure[data-tile-key="camera-${lateId}"] .tile-pin`)
    .click();
  await focus(bob, `camera-${lateId}`);
  await late.locator("#leave").click();
  await focus(bob, aliceScreen);
  await late.close();

  // Camera controls affect the camera only; browser Stop sharing releases the screen.
  await alice.locator("#video-toggle").click();
  await alice.waitForFunction(() => stream.getVideoTracks().length === 0);
  await bob.waitForFunction(
    (key) =>
      document
        .querySelector(`figure[data-tile-key="${key}"]`)
        .classList.contains("camera-off"),
    aliceCamera,
  );
  await screenPlaying(bob, aliceScreen);
  await alice.evaluate(() =>
    presentation.getVideoTracks()[0].dispatchEvent(new Event("ended")),
  );
  await bob.waitForFunction(
    () => document.querySelector("#videos figure.presenting") === null,
  );
  await gallery(bob);
  assert(
    await alice.evaluate(() =>
      window.testScreenTracks.every((track) => track.readyState === "ended"),
    ),
  );
  await alice.locator("#video-toggle").click();
  await bob.waitForFunction(
    (key) =>
      !document
        .querySelector(`figure[data-tile-key="${key}"]`)
        .classList.contains("camera-off"),
    aliceCamera,
  );
  await alice.locator("#screen-share").click();
  await focus(bob, aliceScreen);
  await bob.locator("#video-focus .tile-pin").click();
  await alice.locator("#screen-share").click();
  await gallery(bob);
  assert.equal(await bob.locator('.tile-pin[aria-pressed="true"]').count(), 0);

  // Closing the chooser is nonfatal. Leaving during an open chooser releases its result.
  await alice.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      throw new DOMException("Chooser cancelled", "NotAllowedError");
    };
  });
  await alice.locator("#screen-share").click();
  await alice.waitForFunction(
    () => !document.querySelector("#screen-share").disabled,
  );
  assert(
    await alice.evaluate(() => CircallCall.snapshot().inCall && !presentation),
  );
  await alice.evaluate(() => {
    errorBox.hidden = true;
    navigator.mediaDevices.getDisplayMedia = () =>
      new Promise((resolve) => {
        window.resolveScreen = resolve;
      });
  });
  await alice.locator("#screen-share").click();
  await alice.waitForFunction(() => typeof window.resolveScreen === "function");
  await alice.locator("#leave").click();
  await alice.evaluate(() => window.resolveScreen(window.makeTestScreen()));
  await alice.waitForFunction(() =>
    window.testScreenTracks.every((track) => track.readyState === "ended"),
  );
  assert.equal(await alice.locator("#local-presentation").count(), 0);
  await alice.locator("#join").click();
  await alice.waitForFunction(
    () =>
      document.querySelector("#participant-count").textContent ===
      "2 / 8 in call",
  );
  console.log(
    "PASS: independent live camera/screen tracks, largest presentation, local camera/screen pin and unpin, keyboard focus, gallery/follow controls, concurrent shares, late arrival, pinned departure, camera toggle while sharing, browser stop, chooser cancellation and leave cleanup.",
  );
};
