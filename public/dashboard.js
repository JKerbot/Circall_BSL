(() => {
  const $ = (id) => document.getElementById(id);
  const roomPattern = /^(?:[a-f0-9]{24}|lobby)$/;
  const requestedRoom = new URLSearchParams(location.search).get("room");
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let userKey = null;
  let filter = ["overview", "upcoming", "scheduled", "history"].includes(
    location.hash.slice(1),
  )
    ? location.hash.slice(1)
    : "overview";
  let state = { meetings: [], history: [], now: Date.now() / 1000 };
  let roomReady = false;
  let authGeneration = 0;
  let csrfToken = "";
  let csrfLoading = null;
  let serverOffset = 0;
  const dialog = $("schedule-dialog");
  let editingMeeting = null;
  let currentMeeting = null;
  let initialStartText = "";

  const roomUrl = (room) =>
    `${location.origin}/?room=${encodeURIComponent(room)}`;
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function dateText(seconds, options) {
    return new Intl.DateTimeFormat(undefined, options).format(
      new Date(seconds * 1000),
    );
  }
  const longDate = (seconds) =>
    dateText(seconds, {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  function localStart(seconds) {
    const date = new Date(seconds * 1000);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
  }
  function renderCall(meeting) {
    currentMeeting = meeting;
    $("call-title").textContent = meeting.title;
    $("call-details").textContent =
      `${meeting.starts_at ? `${longDate(meeting.starts_at)} (${zone}) · ${meeting.duration} min` : `Instant call · ${meeting.duration} min`} · Organized by ${meeting.organizer}`;
    $("call-description").textContent = meeting.description || "";
    $("call-description").hidden = !meeting.description;
    $("edit-call").hidden = !meeting.is_owner || !!meeting.cancelled;
    $("save-call").hidden = !!meeting.is_owner || !!meeting.cancelled;
  }
  async function refreshMeeting() {
    const generation = authGeneration;
    const meeting = await api(
      `/api/meeting?room=${encodeURIComponent(requestedRoom)}`,
    );
    if (generation !== authGeneration) return;
    renderCall(meeting);
    roomReady = !meeting.cancelled;
    if (!roomReady) $("join").disabled = true;
    else if (!window.CircallCall?.snapshot().busy) $("join").disabled = false;
    return meeting;
  }
  function notice(message, error = false) {
    const target = $(error ? "dashboard-error" : "dashboard-feedback");
    target.textContent = message;
    target.hidden = false;
  }
  async function api(path, body) {
    const options = { cache: "no-store", credentials: "same-origin" };
    if (body) {
      options.method = "POST";
      options.body = new URLSearchParams(body);
      options.headers = { "X-CSRF-Token": await csrf() };
    }
    const response = await fetch(path, options);
    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error(
        "The server returned an unreadable response. Please retry.",
      );
    }
    if (!response.ok)
      throw new Error(
        response.status === 401
          ? "Your session expired. Log out and sign in again."
          : data.error || "Could not complete that request.",
      );
    return data;
  }
  async function csrf() {
    if (csrfToken) return csrfToken;
    if (csrfLoading) return csrfLoading;
    const generation = authGeneration;
    const pending = (async () => {
      const response = await fetch("/api/csrf", {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (!response.ok)
        throw new Error(
          response.status === 401
            ? "Your session expired. Refresh and sign in again."
            : "Could not verify your session. Refresh and try again.",
        );
      const data = await response.json();
      if (
        generation !== authGeneration ||
        typeof data.token !== "string" ||
        !/^[a-f0-9]{64}$/.test(data.token)
      )
        throw new Error("Your session changed. Refresh and sign in again.");
      csrfToken = data.token;
      return csrfToken;
    })();
    csrfLoading = pending;
    try {
      return await pending;
    } finally {
      if (csrfLoading === pending) csrfLoading = null;
    }
  }
  async function copyLink(room) {
    try {
      await navigator.clipboard.writeText(roomUrl(room));
      notice("Call link copied. Share it with your circle.");
    } catch {
      notice(`Copy this call link: ${roomUrl(room)}`);
    }
  }
  function linkButton(room, label = "Open call") {
    const link = el("a", "dash-button primary", label);
    link.href = roomUrl(room);
    return link;
  }
  function meetingState(meeting) {
    if (meeting.cancelled) return "Cancelled";
    if (!meeting.starts_at) return "Instant call";
    const now = Date.now() / 1000 + serverOffset;
    if (meeting.starts_at > now) return "Scheduled";
    if (meeting.starts_at + meeting.duration * 60 > now) return "Happening now";
    return "Past schedule";
  }
  function upcoming() {
    const now = Date.now() / 1000 + serverOffset;
    return state.meetings
      .filter(
        (m) =>
          !m.cancelled &&
          m.starts_at > 0 &&
          m.starts_at + m.duration * 60 > now,
      )
      .sort((a, b) => a.starts_at - b.starts_at);
  }
  function empty(title, description) {
    const box = el("div", "dashboard-empty");
    box.append(el("strong", "", title), el("span", "", description));
    return box;
  }
  function row(item, history = false) {
    const article = el("article", "meeting-row");
    const stamp = history ? item.joined_at : item.starts_at || item.created_at;
    const date = el("div", "meeting-date");
    date.append(
      el("strong", "", dateText(stamp, { day: "numeric" })),
      el("span", "", dateText(stamp, { month: "short" })),
    );
    const info = el("div", "meeting-info");
    const title = el("h3", "", item.title);
    let badge = meetingState(item);
    if (history)
      badge =
        item.left_at === null
          ? "In progress"
          : item.reason === "interrupted"
            ? "Interrupted"
            : "Completed";
    title.append(
      el("span", `meeting-badge${item.cancelled ? " cancelled" : ""}`, badge),
    );
    let detail;
    if (history) {
      const end =
        item.left_at === null ? Date.now() / 1000 + serverOffset : item.left_at;
      const seconds = Math.max(0, Math.floor(end - item.joined_at));
      detail = `${longDate(item.joined_at)} · ${seconds < 60 ? "Less than a minute" : `${Math.floor(seconds / 60)} min`}`;
    } else
      detail = `${item.starts_at ? longDate(item.starts_at) : "Any time"} · ${item.duration} min · ${item.is_owner ? "Organized by you" : item.organizer}`;
    info.append(title, el("p", "", detail));
    if (!history && item.description)
      info.append(el("p", "meeting-description", item.description));
    const actions = el("div", "meeting-actions");
    if (!item.cancelled) {
      const copy = el("button", "dash-button secondary", "Copy link");
      copy.onclick = () => copyLink(item.room);
      actions.append(
        copy,
        linkButton(item.room, history ? "Rejoin" : "Open call"),
      );
    }
    if (!history && item.is_owner && !item.cancelled) {
      const edit = el("button", "dash-button secondary", "Edit details");
      edit.onclick = () => openSchedule(item);
      actions.append(edit);
      const cancel = el("button", "dash-button subtle", "Cancel");
      cancel.onclick = async () => {
        if (
          !confirm(
            `Cancel “${item.title}”? Its call link will stop accepting participants.`,
          )
        )
          return;
        cancel.disabled = true;
        try {
          await api("/api/meetings/cancel", { room: item.room });
          notice("Call cancelled.");
          await loadDashboard();
        } catch (error) {
          notice(error.message, true);
          cancel.disabled = false;
        }
      };
      actions.append(cancel);
    }
    article.append(date, info, actions);
    return article;
  }
  function render() {
    document.querySelectorAll("[data-filter]").forEach((button) => {
      if (button.dataset.filter === filter)
        button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    document.querySelectorAll("[data-nav-view]").forEach((link) => {
      if (!requestedRoom && link.dataset.navView === filter)
        link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    const next = upcoming();
    $("stat-upcoming").textContent = String(next.length);
    $("stat-scheduled").textContent = String(
      state.meetings.filter((m) => m.starts_at && m.is_owner && !m.cancelled)
        .length,
    );
    $("stat-history").textContent = String(state.history.length);
    const preview = $("next-call");
    if (next.length) {
      const meeting = next[0];
      preview.replaceChildren(
        el("span", "meeting-badge", meetingState(meeting)),
        el("h3", "", meeting.title),
        el(
          "p",
          "muted",
          `${longDate(meeting.starts_at)} · ${meeting.duration} min`,
        ),
        linkButton(meeting.room),
      );
    } else
      preview.replaceChildren(
        el("p", "empty-title", "A little breathing room."),
        el("p", "muted", "Your next scheduled call will appear here."),
      );
    $("dashboard-overview").hidden = filter !== "overview";
    const titles = {
      overview: ["Coming up", "The next conversations to look forward to."],
      upcoming: [
        "Upcoming calls",
        `Your scheduled and saved calls. Times shown in ${zone}.`,
      ],
      scheduled: [
        "Scheduled calls",
        "Calls you organized, including past and cancelled schedules.",
      ],
      history: [
        "Call history",
        "Your latest 100 visits. Recorded when you actually join a call.",
      ],
    };
    $("dashboard-list-title").textContent = titles[filter][0];
    $("dashboard-list-subtitle").textContent = titles[filter][1];
    let items =
      filter === "history"
        ? state.history
        : filter === "scheduled"
          ? state.meetings
              .filter((m) => m.starts_at && m.is_owner)
              .sort((a, b) => b.starts_at - a.starts_at)
          : next;
    if (filter === "overview") items = items.slice(0, 4);
    const list = $("dashboard-list");
    list.replaceChildren(
      ...items.map((item) => row(item, filter === "history")),
    );
    if (!items.length)
      list.append(
        empty(
          filter === "history"
            ? "The first hello is still ahead."
            : "Nothing on the calendar. Yet.",
          filter === "history"
            ? "Join a call and your visit will appear here."
            : "Schedule a call, or open an invitation and save it to your dashboard.",
        ),
      );
  }
  async function loadDashboard() {
    const generation = authGeneration;
    $("dashboard-error").hidden = true;
    $("dashboard-refresh").disabled = true;
    try {
      const data = await api("/api/dashboard");
      if (generation !== authGeneration) return;
      state = data;
      serverOffset = data.now - Date.now() / 1000;
      render();
    } catch (error) {
      if (generation === authGeneration) {
        notice(error.message, true);
        $("dashboard-list").replaceChildren(
          empty("Could not load your calls.", "Use Refresh to try again."),
        );
      }
    } finally {
      $("dashboard-refresh").disabled = false;
    }
  }
  function openSchedule(meeting = null) {
    editingMeeting = meeting;
    $("schedule-form").reset();
    $("schedule-form").hidden = false;
    $("schedule-result").hidden = true;
    $("schedule-error").hidden = true;
    $("schedule-submit").disabled = false;
    $("schedule-title").textContent = meeting
      ? "Edit call details"
      : "Schedule a call";
    $("schedule-submit").textContent = meeting
      ? "Save changes"
      : "Create call & link";
    $("schedule-name").value = meeting?.title || "";
    $("schedule-form").elements.description.value = meeting?.description || "";
    const duration = $("schedule-form").elements.duration;
    duration
      .querySelectorAll("[data-custom-duration]")
      .forEach((option) => option.remove());
    if (
      meeting &&
      ![...duration.options].some(
        (option) => option.value === String(meeting.duration),
      )
    ) {
      const option = new Option(
        `${meeting.duration} minutes`,
        String(meeting.duration),
      );
      option.dataset.customDuration = "true";
      duration.add(option);
    }
    duration.value = String(meeting?.duration || 60);
    $("schedule-instant").checked = !!meeting && !meeting.starts_at;
    $("schedule-start").min = meeting
      ? ""
      : localStart(Date.now() / 1000 + serverOffset);
    initialStartText = localStart(
      meeting?.starts_at || Date.now() / 1000 + serverOffset + 3600,
    );
    $("schedule-start").value = initialStartText;
    $("schedule-timezone").textContent =
      `Times shown in ${zone}. ${meeting ? "Your existing invitation link stays the same." : "Your call is stored in UTC."}`;
    scheduleMode();
    dialog.showModal();
    $("schedule-name").focus();
  }
  function scheduleMode() {
    $("schedule-start").disabled = $("schedule-instant").checked;
    $("schedule-start").required = !$("schedule-instant").checked;
  }
  $("schedule-instant").onchange = scheduleMode;
  $("schedule-open").onclick = () => openSchedule();
  $("edit-call").onclick = () => {
    if (currentMeeting?.is_owner) openSchedule(currentMeeting);
  };
  $("schedule-close").onclick = () => dialog.close();
  $("schedule-cancel").onclick = () => dialog.close();
  $("schedule-form").onsubmit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const title = String(form.get("title")).trim();
    const description = String(form.get("description")).trim();
    const editing = editingMeeting;
    const instant = $("schedule-instant").checked;
    let startsAt = instant
      ? 0
      : Math.floor(new Date(String(form.get("start"))).getTime() / 1000);
    if (
      !instant &&
      editing?.starts_at &&
      $("schedule-start").value === initialStartText
    )
      startsAt = editing.starts_at;
    const errorBox = $("schedule-error");
    errorBox.hidden = true;
    if (
      !title ||
      new TextEncoder().encode(title).length > 120 ||
      new TextEncoder().encode(description).length > 1000 ||
      !Number.isFinite(startsAt) ||
      (!instant &&
        startsAt !== editing?.starts_at &&
        startsAt <= Date.now() / 1000 + serverOffset)
    ) {
      errorBox.textContent =
        "Enter a title (up to 120 UTF-8 bytes), a short description, and a future time, or keep the existing schedule.";
      errorBox.hidden = false;
      return;
    }
    $("schedule-submit").disabled = true;
    const generation = authGeneration;
    try {
      const created = await api(
        editing ? "/api/meetings/update" : "/api/meetings",
        {
          ...(editing ? { room: editing.room } : {}),
          title,
          description,
          starts_at: startsAt,
          duration: form.get("duration"),
          timezone: zone,
          instant: instant ? "1" : "0",
        },
      );
      if (generation !== authGeneration) return;
      if (editing) {
        dialog.close();
        if (requestedRoom) {
          await refreshMeeting();
          $("status").textContent =
            "Call details updated. Your invitation link stays the same.";
        } else {
          await loadDashboard();
          notice("Call details updated. Your invitation link stays the same.");
        }
        return;
      }
      $("schedule-form").hidden = true;
      $("schedule-result").hidden = false;
      $("created-call-link").value = roomUrl(created.room);
      $("created-call-open").href = roomUrl(created.room);
      $("created-call-feedback").textContent = "";
      $("created-call-copy").onclick = async () => {
        try {
          await navigator.clipboard.writeText(roomUrl(created.room));
          $("created-call-feedback").textContent =
            "Copied. Your circle is one link away.";
        } catch {
          $("created-call-link").select();
          $("created-call-feedback").textContent =
            "Select and copy the link above.";
        }
      };
      await loadDashboard();
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    } finally {
      $("schedule-submit").disabled = false;
    }
  };
  $("start-call").onclick = async () => {
    $("start-call").disabled = true;
    try {
      const created = await api("/api/meetings", {
        title: "A call with your circle",
        description: "",
        instant: "1",
        duration: "60",
        timezone: zone,
      });
      location.assign(roomUrl(created.room));
    } catch (error) {
      notice(error.message, true);
      $("start-call").disabled = false;
    }
  };
  $("join-link-form").onsubmit = (event) => {
    event.preventDefault();
    const value = $("join-link-input").value.trim();
    let room = value;
    if (!roomPattern.test(room)) {
      try {
        const url = new URL(value, location.origin);
        if (url.origin !== location.origin || url.pathname !== "/")
          throw new Error();
        room = url.searchParams.get("room");
      } catch {
        room = null;
      }
    }
    if (!room || !roomPattern.test(room)) {
      notice(
        "Paste a Circall link from this server or a valid room code.",
        true,
      );
      return;
    }
    location.assign(roomUrl(room));
  };
  $("dashboard-refresh").onclick = loadDashboard;
  document.querySelectorAll("[data-filter]").forEach((button) => {
    button.onclick = () => {
      filter = button.dataset.filter;
      history.replaceState(null, "", `/#${filter}`);
      document
        .querySelectorAll("[data-filter]")
        .forEach((item) => item.removeAttribute("aria-current"));
      button.setAttribute("aria-current", "page");
      render();
    };
  });
  window.addEventListener("hashchange", () => {
    if (requestedRoom) return;
    const next = location.hash.slice(1);
    if (["overview", "upcoming", "scheduled", "history"].includes(next)) {
      filter = next;
      document.querySelectorAll("[data-filter]").forEach((button) => {
        if (button.dataset.filter === filter)
          button.setAttribute("aria-current", "page");
        else button.removeAttribute("aria-current");
      });
      render();
    }
  });
  $("save-call").onclick = async () => {
    $("save-call").disabled = true;
    try {
      await api("/api/meetings/save", { room: requestedRoom });
      $("save-call").textContent = "Saved";
    } catch (error) {
      $("error").textContent = error.message;
      $("error").hidden = false;
      $("save-call").disabled = false;
    }
  };
  document.querySelectorAll('a[href^="/login/"]').forEach((link) => {
    link.addEventListener("click", () => {
      try {
        if (requestedRoom && roomPattern.test(requestedRoom))
          sessionStorage.setItem("circall.pendingRoom", requestedRoom);
        else sessionStorage.removeItem("circall.pendingRoom");
      } catch {
        /* Disabled session storage does not prevent ordinary login. */
      }
    });
  });
  $("dashboard-date").textContent = new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(new Date());
  $("timezone-note").textContent = `Times shown in ${zone}.`;
  $("schedule-timezone").textContent =
    `Enter the time in ${zone}. Your call is stored in UTC.`;
  window.Circall = {
    csrf,
    room: () => requestedRoom || "lobby",
    roomUrl: () => roomUrl(requestedRoom || "lobby"),
    canJoin: () => roomReady,
    signedOut() {
      userKey = null;
      roomReady = false;
      authGeneration++;
      csrfToken = "";
      csrfLoading = null;
      currentMeeting = null;
      editingMeeting = null;
      $("edit-call").hidden = true;
      document.body.classList.remove("call-mode", "in-call");
      document
        .querySelectorAll("dialog[open]")
        .forEach((modal) => modal.close());
      state = { meetings: [], history: [], now: Date.now() / 1000 };
      $("created-call-link").value = "";
      $("dashboard-feedback").hidden = true;
      $("dashboard-error").hidden = true;
      render();
      dialog.close();
    },
    async setUser(user) {
      const key = user.sub
        ? `google:${user.sub}`
        : `github:${user.id || user.login}`;
      if (key === userKey) return;
      window.dispatchEvent(new Event("circall:chat-reset"));
      userKey = key;
      csrfToken = "";
      csrfLoading = null;
      const generation = ++authGeneration;
      if (!requestedRoom) {
        try {
          const pending = sessionStorage.getItem("circall.pendingRoom");
          sessionStorage.removeItem("circall.pendingRoom");
          if (pending && roomPattern.test(pending)) {
            location.replace(roomUrl(pending));
            return;
          }
        } catch {
          /* Continue to dashboard when storage is unavailable. */
        }
      }
      $("dashboard-view").hidden = !!requestedRoom;
      $("call-view").hidden = !requestedRoom;
      document.body.classList.toggle("call-mode", !!requestedRoom);
      if (!requestedRoom) {
        await loadDashboard();
        return;
      }
      $("join").disabled = true;
      roomReady = false;
      try {
        if (!roomPattern.test(requestedRoom))
          throw new Error("This call link is invalid.");
        const meeting = await api(
          `/api/meeting?room=${encodeURIComponent(requestedRoom)}`,
        );
        if (generation !== authGeneration) return;
        renderCall(meeting);
        window.dispatchEvent(new Event("circall:room-ready"));
        if (meeting.cancelled)
          throw new Error("This call was cancelled by the organizer.");
        roomReady = true;
        $("join").disabled = false;
        $("save-call").hidden = !!meeting.is_owner;
      } catch (error) {
        $("call-title").textContent = "Call unavailable";
        $("call-details").textContent = error.message;
        $("status").textContent =
          "Return to your dashboard to start or schedule another call.";
      }
    },
  };
  window.addEventListener("circall:meeting-updated", () => {
    if (userKey && requestedRoom)
      refreshMeeting().catch((error) => showError(error.message));
  });
  setInterval(() => {
    if (userKey && !$("dashboard-view").hidden) loadDashboard();
    else if (userKey && requestedRoom && !document.hidden)
      refreshMeeting().catch(() => {});
  }, 60000);
})();
