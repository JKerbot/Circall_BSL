// Exercise the real call UI with synthetic tiles; no camera frames are saved.
const assert = require("node:assert/strict");

module.exports = async function checkGallery(page) {
  async function settle() {
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
        }),
    );
  }
  async function tiles(count) {
    await page.evaluate((count) => {
      const gallery = document.querySelector("#videos");
      gallery
        .querySelectorAll("[data-gallery-fixture]")
        .forEach((tile) => tile.remove());
      for (let i = 1; i < count; i++) {
        const tile = document.querySelector("#local-tile").cloneNode(true);
        tile.removeAttribute("id");
        tile
          .querySelectorAll("[id]")
          .forEach((node) => node.removeAttribute("id"));
        tile.querySelectorAll("video").forEach((video) => {
          video.srcObject = null;
          video.removeAttribute("src");
        });
        tile.classList.add("camera-off");
        tile.dataset.galleryFixture = "true";
        tile.querySelector(".person").textContent = `Participant ${i + 1}`;
        gallery.append(tile);
      }
      gallery.dataset.count = String(count);
    }, count);
    await settle();
  }
  async function panel(next) {
    // Let responsive media-query listeners finish after a viewport change.
    await settle();
    const current = await page.locator("#call-view").getAttribute("data-panel");
    if (current !== next) {
      const id = next === "none" ? `${current}-toggle` : `${next}-toggle`;
      // Escape also works if the mobile breakpoint has just closed the panel.
      if (current !== "none") await page.keyboard.press("Escape");
      if (next !== "none") await page.locator(`#${id}`).click();
    }
    await settle();
  }
  async function geometry(label, count) {
    const data = await page.evaluate(() => {
      const rect = (node) => {
        const { x, y, width, height, right, bottom } =
          node.getBoundingClientRect();
        return { x, y, width, height, right, bottom };
      };
      const gallery = document.querySelector("#videos");
      return {
        gallery: rect(gallery),
        tiles: [...gallery.querySelectorAll("figure")].map(rect),
        footer: rect(document.querySelector("#call-view .stage-footer")),
        controls: [...document.querySelectorAll("#call-view .control")]
          .filter((node) => node.getClientRects().length)
          .map(rect),
        width: innerWidth,
        height: innerHeight,
        pageWidth: document.documentElement.scrollWidth,
        pageHeight: document.documentElement.scrollHeight,
        scrollWidth: gallery.scrollWidth,
        scrollHeight: gallery.scrollHeight,
        clientWidth: gallery.clientWidth,
        clientHeight: gallery.clientHeight,
      };
    });
    assert.equal(data.tiles.length, count, `${label}: participant count`);
    const epsilon = 1;
    const inside = (child, parent) =>
      child.x >= parent.x - epsilon &&
      child.y >= parent.y - epsilon &&
      child.right <= parent.right + epsilon &&
      child.bottom <= parent.bottom + epsilon;
    const viewport = { x: 0, y: 0, right: data.width, bottom: data.height };
    assert(data.gallery.height > 0, `${label}: gallery has space`);
    assert(inside(data.footer, viewport), `${label}: footer stays visible`);
    assert(
      data.gallery.bottom <= data.footer.y + epsilon,
      `${label}: gallery clears controls`,
    );
    for (const [i, tile] of data.tiles.entries()) {
      assert(
        tile.width > 0 && tile.height > 0,
        `${label}: tile ${i + 1} is visible`,
      );
      assert(
        Math.abs(tile.width - (tile.height * 16) / 9) <= epsilon,
        `${label}: 16:9 tile`,
      );
      assert(
        Math.abs(tile.width - data.tiles[0].width) <= epsilon &&
          Math.abs(tile.height - data.tiles[0].height) <= epsilon,
        `${label}: equal tile sizes`,
      );
      assert(
        inside(tile, data.gallery),
        `${label}: tile ${i + 1} fits gallery: ${JSON.stringify({ tile, gallery: data.gallery })}`,
      );
      for (let j = i + 1; j < data.tiles.length; j++) {
        const other = data.tiles[j];
        const overlap =
          Math.min(tile.right, other.right) - Math.max(tile.x, other.x) >
            epsilon &&
          Math.min(tile.bottom, other.bottom) - Math.max(tile.y, other.y) >
            epsilon;
        assert(!overlap, `${label}: tiles ${i + 1} and ${j + 1} overlap`);
      }
    }
    for (const control of data.controls)
      assert(inside(control, viewport), `${label}: toolbar control visible`);
    assert(
      data.pageWidth <= data.width + epsilon &&
        data.pageHeight <= data.height + epsilon,
      `${label}: no page overflow`,
    );
    assert(
      data.scrollWidth <= data.clientWidth + epsilon &&
        data.scrollHeight <= data.clientHeight + epsilon,
      `${label}: no gallery scrolling`,
    );
    // Each row, including an incomplete final row, should be centered.
    const rows = [];
    for (const tile of data.tiles) {
      let row = rows.find((row) => Math.abs(row[0].y - tile.y) <= epsilon);
      if (!row) rows.push((row = []));
      row.push(tile);
    }
    for (const row of rows) {
      const center =
        (Math.min(...row.map((t) => t.x)) +
          Math.max(...row.map((t) => t.right))) /
        2;
      assert(
        Math.abs(center - (data.gallery.x + data.gallery.width / 2)) <= 2,
        `${label}: row centered`,
      );
    }
  }

  // Start with the reported three-person desktop/chat case to catch the regression.
  await page.setViewportSize({ width: 1920, height: 912 });
  await panel("chat");
  await tiles(3);
  await geometry("reported 3-person/chat layout", 3);
  let checks = 1;
  for (const [width, height] of [
    [1920, 912],
    [1440, 950],
    [1366, 768],
    [1024, 600],
    [844, 390],
    [768, 1024],
    [390, 844],
    [320, 568],
  ]) {
    await page.setViewportSize({ width, height });
    for (const next of ["none", "chat", "people"]) {
      await panel(next);
      for (const count of [1, 2, 3, 4, 5, 6, 7, 8, 3, 1]) {
        await tiles(count);
        await geometry(`${width}x${height}/${next}/${count} people`, count);
        checks++;
      }
    }
  }
  await page.setViewportSize({ width: 1920, height: 912 });
  await panel("chat");
  await tiles(3);
  await page.screenshot({ path: ".tools/gallery-three.png" });
  await tiles(8);
  await page.evaluate(() =>
    document.querySelector("#local-tile").classList.add("presenting"),
  );
  assert.equal(
    await page
      .locator("#local-tile video")
      .evaluate((video) => getComputedStyle(video).objectFit),
    "contain",
  );
  await geometry("presentation/8 people", 8);
  await page.evaluate(() =>
    document.querySelector("#local-tile").classList.remove("presenting"),
  );
  await page.screenshot({ path: ".tools/gallery-eight.png" });
  await page.locator("#fullscreen-toggle").click();
  await page.waitForFunction(() => !!document.fullscreenElement);
  await settle();
  await geometry("fullscreen/8 people", 8);
  await page.locator("#fullscreen-toggle").click();
  await page.waitForFunction(() => !document.fullscreenElement);
  await settle();
  await geometry("exit fullscreen/8 people", 8);
  await tiles(1);
  await panel("none");
  await page.setViewportSize({ width: 390, height: 844 });
  await tiles(8);
  await page.screenshot({ path: ".tools/gallery-mobile-eight.png" });
  await tiles(1);
  await page.locator("#leave").click();
  await page.waitForFunction(() => !CircallCall.snapshot().inCall);
  for (const [width, height] of [
    [320, 568],
    [844, 390],
    [1440, 950],
  ]) {
    await page.setViewportSize({ width, height });
    await settle();
    await geometry(`${width}x${height}/waiting space`, 1);
    checks++;
  }
  await page.setViewportSize({ width: 1440, height: 950 });
  await settle();
  console.log(
    `PASS: adaptive gallery geometry (${checks + 3} cases), 1–8 tiles, join/leave counts, chat/people/closed panels, desktop/tablet/mobile, portrait/landscape, fullscreen, presentation and waiting space; no overlap, clipping or scrolling.`,
  );
};
