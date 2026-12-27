(() => {
  const $ = (id) => document.getElementById(id);
  const call = window.CircallCall;
  const nav = $("site-navigation");
  const settings = $("device-settings");
  const workspace = $("call-view");
  const gallery = $("videos");
  const focusArea = $("video-focus");
  const sidebar = $("video-sidebar");
  let navOpener = $("nav-toggle");
  let panel = matchMedia("(max-width: 900px)").matches ? "none" : "chat";
  let rosterKey = "";
  let screenBusy = false;
  let pinnedTile = null;
  let followPresentation = true;
  let wasInCall = false;
  const tileOrder = new WeakMap();
  let nextTileOrder = 0;

  function tileLabel(tile) {
    return (
      tile.dataset.tileLabel ||
      tile.querySelector(".person")?.textContent ||
      "video"
    );
  }
  function prepareTile(tile) {
    if (!tileOrder.has(tile)) tileOrder.set(tile, nextTileOrder++);
    let button = tile.querySelector(".tile-pin");
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.className = "tile-pin";
      const icon = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "svg",
      );
      icon.setAttribute("aria-hidden", "true");
      const use = document.createElementNS(icon.namespaceURI, "use");
      use.setAttribute("href", "#i-pin");
      icon.append(use);
      button.append(icon);
      tile.append(button);
    }
    const pinned = tile === pinnedTile;
    const label = `${pinned ? "Unpin" : "Pin"} ${tileLabel(tile)}`;
    button.setAttribute("aria-label", label);
    button.title = label;
    button.setAttribute("aria-pressed", String(pinned));
  }
  gallery.addEventListener("click", (event) => {
    const button = event.target.closest(".tile-pin");
    if (!button) return;
    const tile = button.closest("figure");
    if (pinnedTile === tile) {
      pinnedTile = null;
      followPresentation = false;
    } else pinnedTile = tile;
    scheduleGalleryLayout();
    // Moving a focused tile can clear browser focus; retain keyboard access.
    requestAnimationFrame(() => button.focus({ preventScroll: true }));
  });
  $("gallery-view").onclick = () => {
    pinnedTile = null;
    followPresentation = false;
    scheduleGalleryLayout();
  };
  $("follow-presentation").onclick = () => {
    pinnedTile = null;
    followPresentation = true;
    scheduleGalleryLayout();
  };

  let galleryFrame = 0;
  function layoutGallery() {
    galleryFrame = 0;
    const tiles = [...gallery.querySelectorAll("figure")];
    tiles.forEach(prepareTile);
    tiles.sort((a, b) => tileOrder.get(a) - tileOrder.get(b));
    if (pinnedTile && !tiles.includes(pinnedTile)) pinnedTile = null;
    const presentations = tiles.filter((tile) =>
      tile.classList.contains("presenting"),
    );
    const featured =
      pinnedTile || (followPresentation ? presentations.at(-1) : null);
    const moveTile = (tile, parent) => {
      if (tile.parentElement === parent) return;
      parent.append(tile);
      tile
        .querySelector("video")
        ?.play()
        .catch(() => {});
    };
    $("view-controls").hidden = !featured && !presentations.length;
    $("view-status").textContent = pinnedTile
      ? `Pinned: ${tileLabel(pinnedTile)} · Only your view`
      : featured
        ? `Following ${tileLabel(featured)}`
        : "Gallery view";
    $("gallery-view").setAttribute("aria-pressed", String(!featured));
    $("follow-presentation").hidden = !presentations.length;
    $("follow-presentation").setAttribute(
      "aria-pressed",
      String(!!featured && !pinnedTile),
    );
    gallery.dataset.layout = featured ? "focus" : "gallery";
    focusArea.hidden = !featured;
    sidebar.hidden = !featured || tiles.length === 1;
    gallery.dataset.sidebar = String(!sidebar.hidden);
    if (featured) {
      moveTile(featured, focusArea);
      tiles
        .filter((tile) => tile !== featured)
        .forEach((tile) => moveTile(tile, sidebar));
    } else {
      // Preserve original participant order after any pin/presentation changes.
      for (const [index, tile] of tiles.entries()) {
        const current = [...gallery.children].filter(
          (node) => node.tagName === "FIGURE",
        )[index];
        if (current !== tile) {
          gallery.insertBefore(tile, current || null);
          tile
            .querySelector("video")
            ?.play()
            .catch(() => {});
        }
      }
    }
    const count = tiles.length;
    const style = getComputedStyle(gallery);
    const width =
      gallery.clientWidth -
      parseFloat(style.paddingLeft) -
      parseFloat(style.paddingRight);
    const height =
      gallery.clientHeight -
      parseFloat(style.paddingTop) -
      parseFloat(style.paddingBottom);
    if (!count || width <= 0 || height <= 0) return;
    const columnGap = parseFloat(style.columnGap) || 0;
    const rowGap = parseFloat(style.rowGap) || 0;
    if (featured) {
      const bottom = width < 640 && height > width * 0.65;
      gallery.dataset.rail = bottom ? "bottom" : "side";
      gallery.style.setProperty(
        "--rail-size",
        `${bottom ? Math.min(124, height * 0.26) : Math.min(240, Math.max(110, width * 0.2), width * 0.34)}px`,
      );
      gallery.dataset.compact = "false";
      return;
    }
    const ratio = 16 / 9;
    let bestWidth = 0;
    // Choose the arrangement that gives every person the largest equal-size tile.
    // Flex wrapping centers a partially filled final row without reordering people.
    for (let columns = 1; columns <= count; columns++) {
      const rows = Math.ceil(count / columns);
      const tileWidth = Math.min(
        (width - columnGap * (columns - 1)) / columns,
        ((height - rowGap * (rows - 1)) / rows) * ratio,
      );
      if (tileWidth > bestWidth) bestWidth = tileWidth;
    }
    // Round down so fractional CSS pixels never force an extra wrapped row.
    const tileWidth = Math.max(0, Math.floor(bestWidth * 100) / 100);
    const tileHeight = Math.floor((tileWidth / ratio) * 100) / 100;
    gallery.style.setProperty("--tile-width", `${tileWidth}px`);
    gallery.style.setProperty("--tile-height", `${tileHeight}px`);
    gallery.style.setProperty(
      "--tile-avatar-size",
      `${Math.min(84, tileHeight * 0.28)}px`,
    );
    gallery.dataset.compact = String(tileWidth < 250 || tileHeight < 150);
  }
  function scheduleGalleryLayout() {
    if (!galleryFrame) galleryFrame = requestAnimationFrame(layoutGallery);
  }
  // The gallery's allocated space changes with panels, fullscreen, notices and
  // toolbar wrapping. Observe that space rather than only the browser width.
  new ResizeObserver(scheduleGalleryLayout).observe(gallery);
  new MutationObserver(scheduleGalleryLayout).observe(gallery, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class"],
  });
  window.addEventListener("circall:call-state", scheduleGalleryLayout);

  function openNavigation(opener) {
    navOpener = opener;
    $("nav-toggle").setAttribute("aria-expanded", "true");
    nav.showModal();
  }
  $("nav-toggle").onclick = () => openNavigation($("nav-toggle"));
  $("brand-toggle").onclick = () => openNavigation($("brand-toggle"));
  $("nav-close").onclick = () => nav.close();
  nav.addEventListener("close", () => {
    $("nav-toggle").setAttribute("aria-expanded", "false");
    navOpener.focus();
  });
  document
    .querySelectorAll("[data-nav-view]")
    .forEach((link) => link.addEventListener("click", () => nav.close()));
  function backdropClose(dialog) {
    dialog.addEventListener("click", (event) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      )
        dialog.close();
    });
  }
  backdropClose(nav);
  backdropClose(settings);

  function showPanel(next, focus = false) {
    panel = next;
    workspace.dataset.panel = panel;
    $("chat-toggle").setAttribute("aria-expanded", String(panel === "chat"));
    $("people-toggle").setAttribute(
      "aria-expanded",
      String(panel === "people"),
    );
    if (focus) {
      if (panel === "chat") $("chat-close").focus();
      else if (panel === "people") $("people-close").focus();
    }
  }
  $("chat-toggle").onclick = () =>
    showPanel(panel === "chat" ? "none" : "chat", true);
  $("people-toggle").onclick = () =>
    showPanel(panel === "people" ? "none" : "people", true);
  $("chat-close").onclick = () => {
    showPanel("none");
    $("chat-toggle").focus();
  };
  $("people-close").onclick = () => {
    showPanel("none");
    $("people-toggle").focus();
  };
  document.addEventListener("keydown", (event) => {
    if (
      event.key === "Escape" &&
      !document.querySelector("dialog[open]") &&
      panel !== "none"
    ) {
      showPanel("none");
      $("chat-toggle").focus();
    }
    if (
      event.ctrlKey &&
      event.shiftKey &&
      !$("call-view").hidden &&
      !document.querySelector("dialog[open]")
    ) {
      if (event.code === "KeyM") {
        event.preventDefault();
        $("audio-toggle").click();
      }
      if (event.code === "KeyV") {
        event.preventDefault();
        $("video-toggle").click();
      }
    }
  });
  showPanel(panel);
  matchMedia("(max-width: 900px)").addEventListener("change", (event) => {
    if (event.matches) showPanel("none");
  });

  async function refreshDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) {
      $("device-status").textContent =
        "Device access is unavailable. Use a secure HTTPS browser tab.";
      return;
    }
    const devices = await navigator.mediaDevices.enumerateDevices();
    for (const [kind, id, name] of [
      ["videoinput", "camera-select", "camera"],
      ["audioinput", "microphone-select", "microphone"],
    ]) {
      const select = $(id);
      const preference =
        call.preferences[name === "camera" ? "video" : "audio"];
      const options = [new Option(`Automatic ${name}`, "")];
      const list = devices.filter((device) => device.kind === kind);
      list.forEach((device, index) =>
        options.push(
          new Option(
            device.label ||
              `${name === "camera" ? "Camera" : "Microphone"} ${index + 1} (test to reveal name)`,
            device.deviceId,
          ),
        ),
      );
      select.replaceChildren(...options);
      select.value = list.some((device) => device.deviceId === preference)
        ? preference
        : "";
    }
  }
  function settingsError(message = "") {
    $("settings-error").textContent = message;
    $("settings-error").hidden = !message;
  }
  async function preview(kind) {
    settingsError();
    const button = $(kind === "video" ? "test-camera" : "test-microphone");
    button.disabled = true;
    try {
      await call.preview(kind);
      await refreshDevices();
    } catch (error) {
      settingsError(mediaErrorMessage(error, kind));
    } finally {
      button.disabled = false;
      update();
    }
  }
  $("preview-camera").onclick = async () => {
    $("preview-camera").disabled = true;
    try {
      await call.preview("video");
    } catch {
      /* The media controller displays the exact device error. */
    } finally {
      $("preview-camera").disabled = false;
      update();
    }
  };
  $("test-camera").onclick = () => preview("video");
  $("test-microphone").onclick = () => preview("audio");
  $("stop-preview").onclick = () => {
    call.stopPreview();
    $("mic-level").value = 0;
    update();
  };
  $("settings-open").onclick = async () => {
    settingsError();
    settings.showModal();
    update();
    try {
      await refreshDevices();
    } catch {
      settingsError(
        "Could not list your devices. Test camera or microphone to allow access.",
      );
    }
  };
  $("settings-close").onclick = () => settings.close();
  settings.addEventListener("close", () => {
    $("settings-video").srcObject = null;
    $("settings-open").focus();
  });
  for (const [id, kind] of [
    ["camera-select", "video"],
    ["microphone-select", "audio"],
  ]) {
    $(id).onchange = async () => {
      settingsError();
      $(id).disabled = true;
      try {
        await call.changeDevice(kind, $(id).value);
      } catch (error) {
        settingsError(mediaErrorMessage(error, kind));
      } finally {
        $(id).disabled = false;
        await refreshDevices().catch(() => {});
        update();
      }
    };
  }
  $("video-quality").value = call.preferences.quality;
  $("video-quality").onchange = () =>
    call.setPreference("quality", $("video-quality").value);
  $("mirror-video").checked = call.preferences.mirror;
  $("mirror-video").onchange = () =>
    call.setPreference("mirror", $("mirror-video").checked);
  $("noise-suppression").checked = call.preferences.noise;
  $("noise-suppression").onchange = () =>
    call.setPreference("noise", $("noise-suppression").checked);
  $("video-framing").onchange = () =>
    workspace.style.setProperty("--video-fit", $("video-framing").value);
  navigator.mediaDevices?.addEventListener("devicechange", () => {
    if (settings.open) refreshDevices().catch(() => {});
  });
  $("screen-share").onclick = async () => {
    if (screenBusy) return;
    screenBusy = true;
    $("screen-share").disabled = true;
    try {
      await call.togglePresentation();
    } catch (error) {
      if (!["NotAllowedError", "AbortError"].includes(error.name))
        showError(error.message);
    } finally {
      screenBusy = false;
      update();
    }
  };
  $("hand-toggle").onclick = () => call.toggleHand();
  $("fullscreen-toggle").onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await workspace.requestFullscreen();
    } catch {
      showError("Fullscreen is unavailable in this browser window.");
    }
  };
  function update() {
    const state = call.snapshot();
    if (wasInCall && !state.inCall) {
      pinnedTile = null;
      followPresentation = true;
    }
    wasInCall = state.inCall;
    $("prejoin-notice").hidden = state.inCall;
    $("preview-camera").hidden = !!state.camera;
    $("stop-preview").disabled = state.inCall || state.busy || !state.preview;
    $("screen-share").disabled =
      screenBusy || !state.inCall || !navigator.mediaDevices?.getDisplayMedia;
    $("screen-share").setAttribute("aria-pressed", String(state.presenting));
    $("screen-share").querySelector(".label").textContent = state.presenting
      ? "Stop sharing"
      : "Present";
    $("screen-share").setAttribute(
      "aria-label",
      state.presenting ? "Stop presenting" : "Present screen",
    );
    $("hand-toggle").disabled = !state.inCall;
    $("hand-toggle").setAttribute("aria-pressed", String(state.raisedHand));
    $("hand-toggle").setAttribute(
      "aria-label",
      state.raisedHand ? "Lower hand" : "Raise hand",
    );
    $("hand-toggle").querySelector(".label").textContent = state.raisedHand
      ? "Lower hand"
      : "Raise hand";
    $("people-count").textContent = String(state.members.length);
    $("people-summary").textContent =
      `${state.members.length} ${state.inCall ? "in this call" : "in the waiting space"}`;
    const mirror = call.preferences.mirror ? "scaleX(-1)" : "none";
    $("local").style.transform = mirror;
    if (settings.open) {
      const previewStream = state.camera
        ? new MediaStream([liveTrack("video")])
        : null;
      const video = $("settings-video");
      if (
        video.srcObject?.getVideoTracks()[0] !==
        previewStream?.getVideoTracks()[0]
      ) {
        video.srcObject = previewStream;
        if (previewStream) video.play().catch(() => {});
      }
      video.style.transform = call.preferences.mirror ? "scaleX(-1)" : "none";
      $("settings-preview-empty").hidden = !!state.camera;
      $("device-status").textContent = state.camera
        ? `${state.camera.label} · ${state.camera.width || "?"} × ${state.camera.height || "?"}${state.inCall ? " · In call" : " · Preview only"}`
        : "Camera is off. Choose a camera and select Test camera.";
    }
    const key = JSON.stringify([state.inCall, state.members]);
    if (key !== rosterKey) {
      rosterKey = key;
      const entries = state.members.map((member) => {
        const entry = document.createElement("div");
        entry.className = "person-row";
        const details = document.createElement("div");
        const name = document.createElement("strong");
        name.textContent = member.user.name + (member.self ? " (you)" : "");
        const note = document.createElement("span");
        note.textContent = member.hand
          ? "Hand raised"
          : member.audio
            ? state.inCall
              ? "In the call"
              : "Not joined yet"
            : "Microphone off";
        details.append(name, note);
        entry.append(avatar(member.user), details);
        if (member.hand) {
          const hand = document.createElement("span");
          hand.textContent = "✋";
          hand.setAttribute("aria-label", "Hand raised");
          entry.append(hand);
        }
        return entry;
      });
      $("people-list").replaceChildren(...entries);
    }
  }
  window.addEventListener("circall:call-state", update);
  setInterval(() => {
    const state = call.snapshot();
    const seconds = state.inCall
      ? Math.floor((Date.now() - (window.callJoinedAt || Date.now())) / 1000)
      : 0;
    $("call-elapsed").textContent =
      `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  }, 1000);
  update();
})();
