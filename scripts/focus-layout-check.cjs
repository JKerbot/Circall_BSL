const assert = require("node:assert/strict");
module.exports = async function checkFocusLayout(page, { settle, panel }) {
  async function fixtures(cameras, screens) {
    await page.evaluate(
      ({ cameras, screens }) => {
        const gallery = document.querySelector("#videos");
        gallery
          .querySelectorAll("[data-gallery-fixture]")
          .forEach((tile) => tile.remove());
        const local = document.querySelector("#local-tile");
        for (let i = 1; i < cameras + screens; i++) {
          const tile = local.cloneNode(true);
          tile.removeAttribute("id");
          tile
            .querySelectorAll("[id]")
            .forEach((node) => node.removeAttribute("id"));
          tile.querySelectorAll("video").forEach((video) => {
            video.srcObject = null;
            video.muted = true;
          });
          const screen = i >= cameras;
          tile.classList.toggle("presenting", screen);
          tile.classList.toggle("camera-off", !screen);
          tile.dataset.galleryFixture = "true";
          tile.dataset.tileKey = `fixture-${screen ? "screen" : "camera"}-${i}`;
          tile.dataset.tileLabel = screen
            ? `Presentation ${i}`
            : `Participant ${i + 1}`;
          tile.querySelector(".person").textContent = tile.dataset.tileLabel;
          gallery.append(tile);
        }
      },
      { cameras, screens },
    );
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
      const main = document.querySelector("#video-focus figure");
      return {
        main: main && rect(main),
        rail: rect(document.querySelector("#video-sidebar")),
        gallery: rect(gallery),
        thumbs: [...document.querySelectorAll("#video-sidebar figure")].map(
          rect,
        ),
        pin: main && rect(main.querySelector(".tile-pin")),
        footer: rect(document.querySelector(".stage-footer")),
        orientation: gallery.dataset.rail,
        width: innerWidth,
        height: innerHeight,
        pageWidth: document.documentElement.scrollWidth,
        pageHeight: document.documentElement.scrollHeight,
        galleryWidth: gallery.scrollWidth,
        galleryHeight: gallery.scrollHeight,
        galleryClientWidth: gallery.clientWidth,
        galleryClientHeight: gallery.clientHeight,
      };
    });
    const inside = (a, b) =>
      a.x >= b.x - 1 &&
      a.y >= b.y - 1 &&
      a.right <= b.right + 1 &&
      a.bottom <= b.bottom + 1;
    const viewport = { x: 0, y: 0, right: data.width, bottom: data.height };
    assert(
      data.main && data.main.width > 0 && data.main.height > 0,
      `${label}: main video visible`,
    );
    assert(
      inside(data.main, data.gallery) && inside(data.rail, data.gallery),
      `${label}: main/filmstrip inside gallery`,
    );
    assert(inside(data.pin, data.main), `${label}: main pin button fits`);
    assert(
      inside(data.footer, viewport) && data.gallery.bottom <= data.footer.y + 1,
      `${label}: controls remain visible`,
    );
    assert(
      data.pageWidth <= data.width + 1 && data.pageHeight <= data.height + 1,
      `${label}: no page overflow`,
    );
    assert(
      data.galleryWidth <= data.galleryClientWidth + 1 &&
        data.galleryHeight <= data.galleryClientHeight + 1,
      `${label}: scrolling stays inside the filmstrip`,
    );
    assert.equal(
      data.thumbs.length,
      count - 1,
      `${label}: every other tile in strip`,
    );
    for (const [i, thumb] of data.thumbs.entries()) {
      assert(
        thumb.width > 0 && thumb.height > 0,
        `${label}: thumbnail has size`,
      );
      assert(
        data.main.width * data.main.height > thumb.width * thumb.height * 1.5,
        `${label}: focused tile is largest`,
      );
      assert(
        Math.abs(thumb.width - (thumb.height * 16) / 9) <= 1,
        `${label}: thumbnail aspect ratio`,
      );
      if (data.orientation === "bottom") {
        assert(
          data.main.bottom <= thumb.y + 1,
          `${label}: thumbnails below main`,
        );
        assert(
          thumb.y >= data.rail.y - 1 && thumb.bottom <= data.rail.bottom + 1,
          `${label}: thumbnail height fits strip`,
        );
        if (i)
          assert(
            data.thumbs[i - 1].right <= thumb.x + 1,
            `${label}: strip tiles do not overlap`,
          );
      } else {
        assert(
          data.main.right <= thumb.x + 1,
          `${label}: thumbnails beside main`,
        );
        assert(
          thumb.x >= data.rail.x - 1 && thumb.right <= data.rail.right + 1,
          `${label}: thumbnail width fits strip`,
        );
        if (i)
          assert(
            data.thumbs[i - 1].bottom <= thumb.y + 1,
            `${label}: strip tiles do not overlap`,
          );
      }
    }
  }
  let checks = 0;
  for (const [width, height] of [
    [1920, 912],
    [1440, 950],
    [1024, 600],
    [844, 390],
    [768, 1024],
    [390, 844],
    [320, 568],
  ]) {
    await page.setViewportSize({ width, height });
    await panel("none");
    for (const [cameras, screens] of [
      [2, 1],
      [4, 1],
      [8, 1],
      [8, 8],
    ]) {
      await fixtures(cameras, screens);
      await page.locator("#follow-presentation").click();
      await settle();
      for (const next of ["none", "chat", "people"]) {
        await panel(next);
        await geometry(
          `${width}x${height}/${next}/${cameras} people/${screens} shares`,
          cameras + screens,
        );
        checks++;
      }
      await panel("none");
      await page
        .locator("#video-sidebar figure")
        .last()
        .scrollIntoViewIfNeeded();
      await geometry(`${width}x${height}/scrolled strip`, cameras + screens);
      checks++;
      await page.locator("#local-tile .tile-pin").click();
      await settle();
      assert.equal(
        await page.locator("#video-focus > figure").getAttribute("id"),
        "local-tile",
      );
      await geometry(`${width}x${height}/pinned camera`, cameras + screens);
      checks++;
      await page.locator("#follow-presentation").click();
      await settle();
    }
  }
  await page.setViewportSize({ width: 1440, height: 950 });
  await fixtures(8, 1);
  await page.locator("#follow-presentation").click();
  await settle();
  await page.locator("#fullscreen-toggle").click();
  await page.waitForFunction(() => !!document.fullscreenElement);
  await settle();
  await geometry("presentation fullscreen", 9);
  await page.screenshot({ path: ".tools/presentation-eight.png" });
  await page.locator("#fullscreen-toggle").click();
  await page.waitForFunction(() => !document.fullscreenElement);
  await page.setViewportSize({ width: 390, height: 844 });
  await settle();
  await geometry("presentation mobile", 9);
  await page.screenshot({ path: ".tools/presentation-mobile.png" });
  await page.locator("#gallery-view").click();
  await page.evaluate(() =>
    document
      .querySelectorAll("[data-gallery-fixture]")
      .forEach((tile) => tile.remove()),
  );
  await settle();
  console.log(
    `PASS: presentation/pinned layouts (${checks + 2} cases), 2–8 people, up to 8 simultaneous shares, desktop/mobile, chat/people panels, filmstrip scrolling and fullscreen.`,
  );
};
