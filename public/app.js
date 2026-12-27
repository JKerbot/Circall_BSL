const login = document.getElementById("login");
const app = document.getElementById("app");
const sessionStatus = document.getElementById("session-status");
const errorBox = document.getElementById("error");
const join = document.getElementById("join");
const leave = document.getElementById("leave");
const status = document.getElementById("status");
const localVideo = document.getElementById("local");
const videos = document.getElementById("videos");
const videoToggle = document.getElementById("video-toggle");
const audioToggle = document.getElementById("audio-toggle");
const chatInput = document.getElementById("chat-input");
const chatSend = document.getElementById("chat-send");
const chatLog = document.getElementById("chat-log");
const emptyChat = document.getElementById("chat-empty").cloneNode(true);
const enabled = { video: true, audio: true };
let iceServers = [{ urls: "stun:stun.l.google.com:19302" }];

let stream = null;
let socket = null;
const participants = new Map();
let selfId = null;
let selfUser = null;
let messages = Promise.resolve();
let generation = 0;
let chatReady = false;
let sessionVersion = 0;

function setStatus(message) {
  status.textContent = message;
  refreshTiles();
}
let profileUser = { name: "You" };
let messageCount = 0;
const savedMessages = new Map();
let chatVersion = 0;
let chatLoads = 0;
let earlierLoading = false;
let oldestFetched = Infinity;
let chatLatestRequest = 0;
function refreshTiles() {
  const inCall = selfId !== null;
  const hasVideo = !!liveTrack("video") && enabled.video;
  document.body.classList.toggle("in-call", inCall);
  syncLocalPresentation();
  document.getElementById("local-tile").dataset.hand = String(raisedHand);
  document.getElementById("participant-count").textContent = inCall
    ? `${participants.size + 1} / 8 in call`
    : "Not in call";
  videos.dataset.count = String(participants.size + 1);
  document
    .getElementById("local-tile")
    .classList.toggle("camera-off", !hasVideo);
  document.getElementById("local-state").textContent = inCall
    ? enabled.audio
      ? "You"
      : "Mic off"
    : "Not in call";
  document.getElementById("local-hint").textContent = stream
    ? "Your camera is off"
    : "Preview your camera or join without video";
  mediaButton("video");
  mediaButton("audio");
  window.dispatchEvent(new Event("circall:call-state"));
}
function broadcastMedia() {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  for (const participant of participants.values())
    sendSignal(participant.id, {
      type: "media",
      video: !!liveTrack("video") && enabled.video,
      audio: enabled.audio,
      sharing: !!presentation,
      hand: raisedHand,
    });
}
function mediaButton(kind) {
  const button = kind === "video" ? videoToggle : audioToggle;
  const label = `${kind === "video" ? "Camera" : "Mic"} ${enabled[kind] ? (liveTrack(kind) ? "on" : "ready") : "off"}`;
  button.setAttribute("aria-pressed", String(enabled[kind]));
  button.setAttribute("aria-label", label);
  button.querySelector(".label").textContent = label;
}
function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
}
function setChatReady(ready) {
  chatReady = ready;
  chatInput.disabled = !ready;
  chatSend.disabled = !ready;
}
function avatar(user) {
  const icon = document.createElement("span");
  icon.className = "avatar";
  icon.textContent = (user.name || "P").trim().charAt(0).toUpperCase() || "P";
  try {
    const url = new URL(user.picture);
    const host = url.hostname.toLowerCase();
    if (
      url.protocol === "https:" &&
      (host === "avatars.githubusercontent.com" ||
        host.endsWith(".googleusercontent.com"))
    ) {
      const image = document.createElement("img");
      image.alt = "";
      image.referrerPolicy = "no-referrer";
      image.addEventListener("error", () => image.remove());
      image.src = url.href;
      icon.prepend(image);
    }
  } catch {
    // A missing or invalid provider picture uses the initial instead.
  }
  return icon;
}
function addChat(message, scroll = true) {
  if (
    !Number.isSafeInteger(message.id) ||
    message.id < 1 ||
    savedMessages.has(message.id) ||
    typeof message.text !== "string" ||
    message.text.length > 1000 ||
    !Number.isFinite(message.sent_at)
  )
    return;
  const user = message.user || { name: message.name, picture: message.picture };
  if (typeof user.name !== "string") return;
  const own = message.own === true || message.own === 1;
  const nearBottom =
    chatLog.scrollHeight - chatLog.scrollTop - chatLog.clientHeight < 60;
  const entry = document.createElement("div");
  entry.className = "chat-entry" + (own ? " own" : "");
  entry.dataset.messageId = String(message.id);
  savedMessages.set(message.id, message);
  document.getElementById("chat-empty")?.remove();
  document.getElementById("message-count").textContent = String(++messageCount);
  const content = document.createElement("div");
  content.className = "chat-content";
  const name = document.createElement("strong");
  name.textContent = user.name;
  const body = document.createElement("p");
  body.textContent = message.text;
  const meta = document.createElement("div");
  meta.className = "chat-meta";
  const time = document.createElement("time");
  const sent = new Date(message.sent_at * 1000);
  time.dateTime = sent.toISOString();
  time.title = sent.toLocaleString();
  time.textContent = new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(sent);
  meta.append(name, time);
  content.append(meta, body);
  entry.append(avatar(user), content);
  const later = [...chatLog.children].find(
    (node) => Number(node.dataset.messageId) > message.id,
  );
  chatLog.insertBefore(entry, later || null);
  if (scroll && (nearBottom || own)) chatLog.scrollTop = chatLog.scrollHeight;
}
async function loadChatHistory(older = false) {
  if (
    app.hidden ||
    document.getElementById("call-view").hidden ||
    (older && earlierLoading)
  )
    return;
  const version = chatVersion;
  const room = window.Circall.room();
  const before = older && Number.isFinite(oldestFetched) ? oldestFetched : null;
  // A fresh latest page may follow a long absence. Page backward from that
  // contiguous page, even when older messages are already visible locally.
  if (!older) chatLatestRequest++;
  const latestRequest = chatLatestRequest;
  const previousHeight = chatLog.scrollHeight;
  const previousTop = chatLog.scrollTop;
  const nearBottom = previousHeight - previousTop - chatLog.clientHeight < 60;
  const earlierButton = document.getElementById("chat-earlier");
  const feedback = document.getElementById("chat-history-status");
  if (older) earlierLoading = true;
  chatLoads++;
  chatLog.setAttribute("aria-busy", "true");
  earlierButton.disabled = true;
  document.getElementById("chat-refresh").disabled = true;
  feedback.hidden = true;
  try {
    const response = await fetch(
      `/api/chat?room=${encodeURIComponent(room)}${before ? `&before=${before}` : ""}`,
      { cache: "no-store" },
    );
    const data = await response.json();
    if (version !== chatVersion || latestRequest !== chatLatestRequest) return;
    if (!response.ok || !Array.isArray(data.messages))
      throw new Error(data.error || "Could not load this conversation.");
    for (const message of data.messages) addChat(message, false);
    const oldest = Math.min(...data.messages.map((message) => message.id));
    oldestFetched = oldest;
    earlierButton.hidden = !data.has_more;
    if (older)
      chatLog.scrollTop = previousTop + chatLog.scrollHeight - previousHeight;
    else if (nearBottom) chatLog.scrollTop = chatLog.scrollHeight;
  } catch (error) {
    if (version === chatVersion) {
      feedback.textContent = `${error.message || "Could not load this conversation."} Use Refresh chat to try again.`;
      feedback.hidden = false;
    }
  } finally {
    if (version === chatVersion) {
      chatLoads--;
      if (older) earlierLoading = false;
      earlierButton.disabled = chatLoads > 0;
      document.getElementById("chat-refresh").disabled = chatLoads > 0;
      chatLog.setAttribute("aria-busy", String(chatLoads > 0));
    }
  }
}
document.getElementById("chat-earlier").onclick = () => loadChatHistory(true);
document.getElementById("chat-refresh").onclick = () => loadChatHistory();
window.addEventListener("circall:room-ready", () => {
  resetChat();
  loadChatHistory();
});
window.addEventListener("circall:chat-reset", resetChat);
function removeParticipant(id) {
  const participant = participants.get(id);
  if (!participant) return;
  participants.delete(id);
  const current = participant.peer;
  participant.peer = null;
  if (current) current.close();
  meters.get(participant.tile)?.();
  meters.delete(participant.tile);
  participant.tile.remove();
  participant.presentationTile?.remove();
  setChatReady(selfId !== null);
  setStatus(
    participants.size
      ? `${participants.size + 1} participant(s) in the call.`
      : "Waiting for participants...",
  );
}
function addParticipant(id, user) {
  if (participants.has(id)) return participants.get(id);
  const tile = document.createElement("figure");
  tile.dataset.tileKey = `camera-${id}`;
  tile.dataset.tileLabel = user.name;
  const fallback = document.createElement("div");
  fallback.className = "tile-fallback";
  const hint = document.createElement("small");
  hint.textContent = "Connecting...";
  fallback.append(avatar(user), hint);
  const tileState = document.createElement("span");
  tileState.className = "tile-state";
  tileState.textContent = "Connecting";
  const video = document.createElement("video");
  video.autoplay = true;
  video.playsInline = true;
  const caption = document.createElement("figcaption");
  const person = document.createElement("span");
  person.className = "person";
  const name = document.createElement("span");
  name.textContent = user.name;
  person.append(avatar(user), name);
  caption.append(person, tileState);
  tile.append(fallback, video, caption);
  videos.appendChild(tile);
  const participant = {
    id,
    user,
    tile,
    video,
    peer: null,
    candidates: [],
    tileState,
    hint,
    screenStream: new MediaStream(),
    presentationTile: null,
  };
  participants.set(id, participant);
  setChatReady(true);
  setStatus(`${participants.size + 1} participant(s) in the call.`);
  return participant;
}
function presentationTile(user, key, local = false) {
  const tile = document.createElement("figure");
  tile.className = "presenting";
  tile.dataset.tileKey = key;
  tile.dataset.tileLabel = `${user.name}'s presentation`;
  const fallback = document.createElement("div");
  fallback.className = "tile-fallback";
  const hint = document.createElement("small");
  hint.textContent = "Connecting to the presentation…";
  fallback.append(avatar(user), hint);
  const video = document.createElement("video");
  video.autoplay = true;
  video.playsInline = true;
  video.muted = true;
  const caption = document.createElement("figcaption");
  const name = document.createElement("span");
  name.className = "person";
  name.textContent = local
    ? "Your presentation"
    : `${user.name}'s presentation`;
  const state = document.createElement("span");
  state.className = "tile-state";
  state.textContent = "Presenting";
  caption.append(name, state);
  tile.append(fallback, video, caption);
  videos.append(tile);
  return tile;
}
function syncLocalPresentation() {
  let tile = document.getElementById("local-presentation");
  if (!presentation) {
    tile?.remove();
    return;
  }
  if (!tile) {
    tile = presentationTile(profileUser, "local-screen", true);
    tile.id = "local-presentation";
  }
  const video = tile.querySelector("video");
  if (video.srcObject !== presentation) {
    video.srcObject = presentation;
    video.play().catch(() => {});
  }
}
function syncRemotePresentation(participant) {
  if (!participant.media?.sharing) {
    participant.presentationTile?.remove();
    participant.presentationTile = null;
    return;
  }
  participant.presentationTile ||= presentationTile(
    participant.user,
    `screen-${participant.id}`,
  );
  const video = participant.presentationTile.querySelector("video");
  if (video.srcObject !== participant.screenStream) {
    video.srcObject = participant.screenStream;
    video.play().catch(() => {});
  }
}
function cleanup(message) {
  generation++;
  raisedHand = false;
  presentation?.getTracks().forEach((track) => track.stop());
  presentation = null;
  for (const stop of meters.values()) stop();
  meters.clear();
  if (socket) {
    socket.onclose = null;
    socket.close();
  }
  socket = null;
  for (const id of [...participants.keys()]) removeParticipant(id);
  selfId = null;
  selfUser = null;
  if (stream) stream.getTracks().forEach((track) => track.stop());
  stream = null;
  localVideo.srcObject = null;
  join.disabled = false;
  leave.disabled = true;
  videoToggle.disabled = false;
  audioToggle.disabled = false;
  setChatReady(false);
  setStatus(message);
}
function send(data) {
  if (!socket || socket.readyState !== WebSocket.OPEN)
    throw new Error("Signaling disconnected");
  socket.send(JSON.stringify(data));
}
function sendSignal(id, data) {
  send({ kind: "signal", target: id, data });
}
function createPeer(participant, answering = false) {
  const current = new RTCPeerConnection({ iceServers });
  const incoming = new MediaStream();
  participant.screenStream = new MediaStream();
  participant.peer = current;
  if (!answering) {
    for (const kind of ["audio", "video"]) {
      const track = outgoingTrack(kind);
      current.addTransceiver(track || kind, {
        direction: "sendrecv",
        streams: [stream],
      });
    }
    current.addTransceiver(presentationTrack() || "video", {
      direction: "sendrecv",
      streams: presentation ? [presentation] : [],
    });
  }
  current.onicecandidate = (event) => {
    if (
      participant.peer === current &&
      event.candidate &&
      socket &&
      socket.readyState === WebSocket.OPEN
    ) {
      sendSignal(participant.id, {
        type: "candidate",
        candidate: event.candidate,
      });
    }
  };
  current.ontrack = (event) => {
    if (participant.peer === current) {
      const videoSlots = current
        .getTransceivers()
        .filter((item) => item.receiver.track.kind === "video");
      if (event.track.kind === "video" && event.transceiver === videoSlots[1]) {
        participant.screenStream.addTrack(event.track);
        syncRemotePresentation(participant);
        return;
      }
      incoming.addTrack(event.track);
      participant.video.srcObject = incoming;
      participant.video.play().catch(() => {
        participant.hint.textContent = "Tap the video to play";
      });
      if (event.track.kind === "audio")
        watchSpeaker(incoming, participant.tile);
      participant.tileState.textContent = "In call";
      window.dispatchEvent(new Event("circall:call-state"));
    }
  };
  current.onconnectionstatechange = () => {
    if (participant.peer !== current) return;
    if (current.connectionState === "connected")
      setStatus(`${participants.size + 1} participant(s) in the call.`);
    if (current.connectionState === "failed")
      setStatus(
        `Connection to ${participant.user.name} failed. A TURN server may be required.`,
      );
    if (current.connectionState === "disconnected")
      setStatus("Connection interrupted.");
  };
  return current;
}
async function handleMessage(text, myGeneration) {
  if (myGeneration !== generation) return;
  const message = JSON.parse(text);
  if (message.kind === "error") {
    const messageText =
      typeof message.message === "string"
        ? message.message
        : "Could not join this call.";
    cleanup(messageText);
    showError(messageText);
    return;
  }
  if (message.kind === "self") {
    selfId = message.id;
    selfUser = message.user;
    setChatReady(true);
    loadChatHistory();
    window.callJoinedAt = Date.now();
    setStatus("Waiting for participants...");
    return;
  }
  if (message.kind === "left") {
    removeParticipant(message.id);
    return;
  }
  if (message.kind === "existing" || message.kind === "joined") {
    const participant = addParticipant(message.id, message.user);
    broadcastMedia();
    if (message.kind !== "existing") return;
    const current = createPeer(participant);
    const offer = await current.createOffer();
    if (
      myGeneration !== generation ||
      participant.peer !== current ||
      !participants.has(message.id)
    )
      return;
    await current.setLocalDescription(offer);
    if (
      myGeneration === generation &&
      participant.peer === current &&
      participants.has(message.id)
    ) {
      sendSignal(message.id, {
        type: "offer",
        description: current.localDescription,
      });
    }
    return;
  }
  if (message.kind === "chat") {
    addChat(message);
    return;
  }
  if (message.kind === "chat-error") {
    if (!chatInput.value && typeof message.text === "string")
      chatInput.value = message.text;
    showError(
      message.message || "Could not save your message. Please try again.",
    );
    return;
  }
  if (message.kind === "meeting-updated") {
    window.dispatchEvent(new Event("circall:meeting-updated"));
    return;
  }
  if (message.kind !== "signal") return;
  const participant = participants.get(message.from);
  if (!participant || !message.data) return;
  const data = message.data;
  if (data.type === "media") {
    participant.tile.classList.toggle("camera-off", data.video === false);
    participant.tile.dataset.hand = String(data.hand === true);
    participant.media = data;
    participant.tileState.textContent =
      data.audio === false ? "Mic off" : "In call";
    syncRemotePresentation(participant);
    participant.hint.textContent =
      data.video === false ? "Camera is off" : "Connecting...";
    window.dispatchEvent(new Event("circall:call-state"));
    return;
  }
  if (data.type === "offer") {
    const current = createPeer(participant, true);
    await current.setRemoteDescription(data.description);
    if (
      myGeneration !== generation ||
      participant.peer !== current ||
      !participants.has(message.from)
    )
      return;
    const videoSlots = current
      .getTransceivers()
      .filter((item) => item.receiver.track.kind === "video");
    for (const transceiver of current.getTransceivers()) {
      const kind = transceiver.receiver.track.kind;
      const screen = kind === "video" && transceiver === videoSlots[1];
      transceiver.direction = "sendrecv";
      transceiver.sender.setStreams(
        ...(screen ? (presentation ? [presentation] : []) : [stream]),
      );
      const track = screen ? presentationTrack() : outgoingTrack(kind);
      if (track) await transceiver.sender.replaceTrack(track);
    }
    for (const candidate of participant.candidates)
      await current.addIceCandidate(candidate);
    participant.candidates = [];
    const answer = await current.createAnswer();
    await current.setLocalDescription(answer);
    if (
      myGeneration === generation &&
      participant.peer === current &&
      participants.has(message.from)
    ) {
      sendSignal(message.from, {
        type: "answer",
        description: current.localDescription,
      });
    }
  } else if (data.type === "answer" && participant.peer) {
    const current = participant.peer;
    await current.setRemoteDescription(data.description);
    if (
      myGeneration !== generation ||
      participant.peer !== current ||
      !participants.has(message.from)
    )
      return;
    for (const candidate of participant.candidates)
      await current.addIceCandidate(candidate);
    participant.candidates = [];
  } else if (data.type === "candidate") {
    if (participant.peer && participant.peer.remoteDescription)
      await participant.peer.addIceCandidate(data.candidate);
    else participant.candidates.push(data.candidate);
  }
}
function mediaErrorMessage(error, kind = "Camera and microphone") {
  const device =
    kind === "video" ? "Camera" : kind === "audio" ? "Microphone" : kind;
  switch (error.name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
      return `${device} access is blocked. Allow it in this site's browser permissions and in Windows Settings > Privacy & security. Then try again.`;
    case "NotFoundError":
    case "DevicesNotFoundError":
      return `${device} was not found. Connect a device or turn its control off before joining.`;
    case "NotReadableError":
    case "TrackStartError":
    case "AbortError":
      return `${device} could not start. Close other apps using it, and check the device selected in your browser's camera/microphone settings.`;
    case "OverconstrainedError":
      return `${device} does not support the requested settings. Select another device in your browser's camera/microphone settings.`;
    case "SecurityError":
      return `${device} access is disabled by the browser or system policy.`;
    default:
      return `${device} could not start. Check the device and its browser permissions, or turn its control off before joining.`;
  }
}
const devicePreferences = {
  video: "",
  audio: "",
  quality: "720",
  mirror: true,
  noise: true,
};
try {
  const saved = JSON.parse(localStorage.getItem("circall.devices") || "{}");
  for (const key of Object.keys(devicePreferences)) {
    if (typeof saved[key] === typeof devicePreferences[key])
      devicePreferences[key] = saved[key];
  }
} catch {
  /* Device preferences are optional and stay in this browser. */
}
let presentation = null;
let raisedHand = false;
let mediaQueue = Promise.resolve();
function rememberDevices() {
  try {
    localStorage.setItem("circall.devices", JSON.stringify(devicePreferences));
  } catch {}
}
function queueMedia(action) {
  const work = mediaQueue.then(action);
  mediaQueue = work.catch(() => {});
  return work;
}
function liveTrack(kind) {
  return (
    stream
      ?.getTracks()
      .find((track) => track.kind === kind && track.readyState === "live") ||
    null
  );
}
function outgoingTrack(kind) {
  return liveTrack(kind);
}
function presentationTrack() {
  return (
    presentation
      ?.getVideoTracks()
      .find((track) => track.readyState === "live") || null
  );
}
function captureConstraints(kind, deviceId) {
  if (kind === "audio")
    return {
      audio: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        echoCancellation: true,
        noiseSuppression: devicePreferences.noise,
      },
      video: false,
    };
  const height = Number(devicePreferences.quality);
  return {
    video: {
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      width: { ideal: Math.round((height * 16) / 9) },
      height: { ideal: height },
      frameRate: { ideal: 30 },
    },
    audio: false,
  };
}
async function captureDevice(kind) {
  if (!navigator.mediaDevices?.getUserMedia)
    throw new DOMException(
      "Media capture requires a secure browser context",
      "SecurityError",
    );
  let devices = [];
  try {
    devices = await navigator.mediaDevices.enumerateDevices();
  } catch {}
  const candidates = devices.filter(
    (device) =>
      device.kind === (kind === "video" ? "videoinput" : "audioinput"),
  );
  const physical = candidates.filter(
    (device) =>
      device.label &&
      !/virtual|ndi|obs|snap camera|manycam|cable|voicemeeter/i.test(
        device.label,
      ),
  );
  const preferred =
    devicePreferences[kind] ||
    physical.find(
      (device) => !["default", "communications"].includes(device.deviceId),
    )?.deviceId ||
    "";
  const tried = new Set();
  let lastError;
  for (const id of [preferred, ...physical.map((device) => device.deviceId), ""]
    .filter((id, i, all) => all.indexOf(id) === i)
    .slice(0, 4)) {
    tried.add(id);
    try {
      const media = await navigator.mediaDevices.getUserMedia(
        captureConstraints(kind, id),
      );
      const track = media.getTracks().find((item) => item.kind === kind);
      if (!track) {
        media.getTracks().forEach((item) => item.stop());
        throw new DOMException(
          "No selected track was returned",
          "NotFoundError",
        );
      }
      // Labels become available after permission is granted; remember the real input.
      devicePreferences[kind] = track.getSettings().deviceId || id;
      return track;
    } catch (error) {
      lastError = error;
      if (
        ![
          "NotFoundError",
          "NotReadableError",
          "OverconstrainedError",
          "AbortError",
        ].includes(error.name)
      )
        throw error;
    }
  }
  // Permission may have revealed device names after the first failed attempt.
  try {
    devices = await navigator.mediaDevices.enumerateDevices();
  } catch {}
  const fallback = devices.filter(
    (device) =>
      device.kind === (kind === "video" ? "videoinput" : "audioinput") &&
      device.label &&
      !/virtual|ndi|obs|snap camera|manycam|cable|voicemeeter/i.test(
        device.label,
      ) &&
      !tried.has(device.deviceId),
  );
  for (const device of fallback.slice(0, 2)) {
    try {
      const media = await navigator.mediaDevices.getUserMedia(
        captureConstraints(kind, device.deviceId),
      );
      const track = media.getTracks().find((item) => item.kind === kind);
      if (track) {
        devicePreferences[kind] =
          track.getSettings().deviceId || device.deviceId;
        return track;
      }
      media.getTracks().forEach((item) => item.stop());
    } catch (error) {
      lastError = error;
      if (error.name === "NotAllowedError") throw error;
    }
  }
  throw lastError || new DOMException("No device was found", "NotFoundError");
}
const registeredTracks = new WeakSet();
function attachTrack(track) {
  if (registeredTracks.has(track)) return;
  registeredTracks.add(track);
  track.addEventListener("ended", () => {
    if (stream?.getTracks().includes(track)) {
      stream.removeTrack(track);
      enabled[track.kind] = false;
      mediaButton(track.kind);
      refreshTiles();
      broadcastMedia();
      showError(
        `${track.kind === "video" ? "Camera" : "Microphone"} disconnected. Open Settings to select a working device.`,
      );
    }
  });
  track.addEventListener("mute", refreshTiles);
  track.addEventListener("unmute", refreshTiles);
}
function playLocal() {
  localVideo.srcObject = stream;
  localVideo.play().catch(() => {});
  refreshTiles();
}
async function replaceOutgoing(kind, track) {
  const changed = [];
  try {
    for (const participant of participants.values()) {
      const slots = participant.peer
        ?.getTransceivers()
        .filter(
          (item) =>
            item.receiver.track.kind === (kind === "screen" ? "video" : kind) &&
            !item.stopped,
        );
      const transceiver = slots?.[kind === "screen" ? 1 : 0];
      if (!transceiver) continue;
      const previous = transceiver.sender.track;
      await transceiver.sender.replaceTrack(track);
      changed.push({ sender: transceiver.sender, previous });
    }
  } catch (error) {
    for (const item of changed) {
      try {
        await item.sender.replaceTrack(item.previous);
      } catch {}
    }
    throw error;
  }
}
async function putLocalTrack(kind, track, version = generation) {
  if (version !== generation) {
    track.stop();
    return;
  }
  const old = liveTrack(kind);
  await replaceOutgoing(kind, track);
  // An asynchronous switch must not reopen a device after leaving.
  if (version !== generation) {
    track.stop();
    return;
  }
  stream ||= new MediaStream();
  if (old && old !== track) {
    stream.removeTrack(old);
    old.stop();
  }
  stream.addTrack(track);
  attachTrack(track);
  enabled[kind] = true;
  track.enabled = true;
  mediaButton(kind);
  if (kind === "audio") {
    const tile = document.getElementById("local-tile");
    meters.get(tile)?.();
    meters.delete(tile);
    watchSpeaker(stream, tile);
  }
  playLocal();
  broadcastMedia();
}
async function previewDevice(kind = "video") {
  return queueMedia(async () => {
    if (!join.disabled || selfId !== null) {
      errorBox.hidden = true;
      const version = generation;
      let track = liveTrack(kind);
      try {
        if (!track) track = await captureDevice(kind);
        if (version !== generation) {
          track.stop();
          return;
        }
        await putLocalTrack(kind, track, version);
        if (version === generation && selfId === null)
          setStatus("Device preview only. You have not joined the call.");
      } catch (error) {
        if (track && !stream?.getTracks().includes(track)) track.stop();
        showError(mediaErrorMessage(error, kind));
        throw error;
      }
    }
  });
}
async function acquireCallMedia(myGeneration) {
  const acquired = new MediaStream();
  const failures = [];
  for (const kind of ["video", "audio"]) {
    if (!enabled[kind]) continue;
    try {
      const track = liveTrack(kind) || (await captureDevice(kind));
      track.enabled = true;
      acquired.addTrack(track);
    } catch (error) {
      failures.push({ kind, message: mediaErrorMessage(error, kind) });
    }
    if (myGeneration !== generation) {
      acquired.getTracks().forEach((track) => track.stop());
      return null;
    }
  }
  if (failures.length && !acquired.getTracks().length)
    throw new Error(failures.map((item) => item.message).join(" "));
  for (const failure of failures) {
    enabled[failure.kind] = false;
    mediaButton(failure.kind);
  }
  acquired.getTracks().forEach(attachTrack);
  return { stream: acquired, warnings: failures.map((item) => item.message) };
}
async function toggleMedia(kind, button) {
  errorBox.hidden = true;
  button.disabled = true;
  return queueMedia(async () => {
    const version = generation;
    const desired = !enabled[kind];
    let added = null;
    try {
      if (desired) {
        let track = liveTrack(kind);
        if (!track) {
          added = await captureDevice(kind);
          track = added;
        }
        if (version !== generation) {
          added?.stop();
          return;
        }
        await putLocalTrack(kind, track, version);
      } else {
        const track = liveTrack(kind);
        if (kind === "video" && track) {
          await replaceOutgoing(kind, null);
          stream.removeTrack(track);
          track.stop();
        } else if (track) track.enabled = false;
        enabled[kind] = false;
        mediaButton(kind);
        playLocal();
        broadcastMedia();
      }
    } catch (error) {
      if (added && !stream?.getTracks().includes(added)) added.stop();
      showError(mediaErrorMessage(error, kind));
    } finally {
      if (version === generation) button.disabled = false;
      refreshTiles();
    }
  });
}
async function changeDevice(kind, id) {
  return queueMedia(async () => {
    const version = generation;
    const previousId = devicePreferences[kind];
    devicePreferences[kind] = id;
    if (!liveTrack(kind) && !(selfId !== null && enabled[kind])) {
      rememberDevices();
      return;
    }
    let track;
    try {
      track = await captureDevice(kind);
      if (version !== generation) {
        track.stop();
        return;
      }
      await putLocalTrack(kind, track, version);
      rememberDevices();
    } catch (error) {
      devicePreferences[kind] = previousId;
      if (track && !stream?.getTracks().includes(track)) track.stop();
      throw error;
    }
  });
}
async function stopPresentation() {
  const display = presentation;
  if (!display) return;
  presentation = null;
  display.getTracks().forEach((track) => track.stop());
  const version = generation;
  refreshTiles();
  broadcastMedia();
  return queueMedia(async () => {
    if (version === generation) await replaceOutgoing("screen", null);
  });
}
async function togglePresentation() {
  if (presentation) return stopPresentation();
  if (selfId === null) throw new Error("Join the call before presenting.");
  if (!navigator.mediaDevices?.getDisplayMedia)
    throw new Error("Screen sharing is not supported by this browser.");
  const version = generation;
  // Call directly from the button gesture so the browser can show its chooser.
  const display = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: false,
  });
  if (version !== generation) {
    display.getTracks().forEach((track) => track.stop());
    return;
  }
  return queueMedia(async () => {
    if (
      version !== generation ||
      display.getVideoTracks()[0].readyState !== "live"
    ) {
      display.getTracks().forEach((track) => track.stop());
      return;
    }
    presentation = display;
    display.getVideoTracks()[0].addEventListener("ended", () => {
      if (presentation === display)
        stopPresentation().catch((error) => showError(error.message));
    });
    try {
      await replaceOutgoing("screen", display.getVideoTracks()[0]);
      if (version !== generation) {
        display.getTracks().forEach((track) => track.stop());
        return;
      }
    } catch (error) {
      if (presentation === display) presentation = null;
      display.getTracks().forEach((track) => track.stop());
      refreshTiles();
      broadcastMedia();
      throw error;
    }
    refreshTiles();
    broadcastMedia();
  });
}

join.addEventListener("click", async () => {
  if (!window.Circall.canJoin()) {
    showError(
      "This call is not ready or is unavailable. Open a valid call link from your dashboard.",
    );
    return;
  }
  errorBox.hidden = true;
  join.disabled = true;
  leave.disabled = false;
  videoToggle.disabled = true;
  audioToggle.disabled = true;
  const myGeneration = ++generation;
  let stage = "configuration";
  setStatus("Preparing your call...");
  try {
    await mediaQueue;
    if (myGeneration !== generation) return;
    const iceResponse = await fetch("/api/ice", { cache: "no-store" });
    if (iceResponse.status === 401)
      throw new Error(
        "Your session expired. Log out and sign in again before joining.",
      );
    if (!iceResponse.ok)
      throw new Error(
        "Could not load call configuration. Check that the BSL server is running, then try again.",
      );
    iceServers = await iceResponse.json();
    if (!Array.isArray(iceServers))
      throw new Error(
        "The call configuration is invalid. Check rtcIceServers in config.bzg.",
      );
    if (myGeneration !== generation) return;
    const callCsrf = await window.Circall.csrf();
    if (myGeneration !== generation) return;
    stage = "devices";
    const media = await acquireCallMedia(myGeneration);
    if (!media || myGeneration !== generation) {
      media?.stream.getTracks().forEach((track) => track.stop());
      return;
    }
    stream = media.stream;
    if (media.warnings.length) showError(media.warnings.join(" "));
    playLocal();
    watchSpeaker(stream, document.getElementById("local-tile"));
    refreshTiles();
    videoToggle.disabled = false;
    audioToggle.disabled = false;
    stage = "signaling";
    socket = new WebSocket(
      `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/signal?room=${encodeURIComponent(window.Circall.room())}&csrf=${encodeURIComponent(callCsrf)}`,
    );
    socket.onopen = () => setStatus("Connected to signaling server...");
    socket.onmessage = (event) => {
      messages = messages
        .then(() => handleMessage(event.data, myGeneration))
        .catch((error) => {
          console.error("WebRTC signaling error:", error);
          if (myGeneration === generation)
            cleanup("Signaling failed. Please join again.");
        });
    };
    socket.onerror = () =>
      setStatus("Could not connect to the signaling server.");
    socket.onclose = () => {
      if (myGeneration === generation)
        cleanup(
          "Signaling disconnected. The call may be full or your session may have expired.",
        );
    };
  } catch (error) {
    console.error("Could not start call:", error);
    if (myGeneration === generation) {
      const message =
        stage === "devices" || stage === "configuration"
          ? error instanceof SyntaxError
            ? "The server returned invalid call configuration. Check rtcIceServers in config.bzg."
            : error.message || "Could not prepare the call. Please try again."
          : "Could not open signaling. Check that the BSL server is running and try again.";
      cleanup("Could not start the call. See the message above for details.");
      showError(message);
    }
  }
});
videoToggle.addEventListener("click", () => toggleMedia("video", videoToggle));
audioToggle.addEventListener("click", () => toggleMedia("audio", audioToggle));
leave.addEventListener("click", () => cleanup("You left the call."));
document.getElementById("chat-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const text = chatInput.value.trim();
  if (!text || !chatReady) return;
  try {
    if (new TextEncoder().encode(text).length > 1000) {
      setStatus("Messages must be at most 1000 UTF-8 bytes.");
      return;
    }
    send({ kind: "chat", text });
    chatInput.value = "";
  } catch (error) {
    console.error("Could not send chat message:", error);
    setStatus("Could not send message. Please rejoin the call.");
  }
});
document.getElementById("logout").addEventListener("click", async () => {
  const button = document.getElementById("logout");
  if (button.disabled) return;
  button.disabled = true;
  sessionVersion++;
  try {
    const token = await window.Circall.csrf();
    const response = await fetch("/logout", {
      method: "POST",
      headers: { "X-CSRF-Token": token },
    });
    if (!response.ok)
      throw new Error(
        response.status === 403
          ? "Logout verification failed. Refresh the page and try again."
          : "Could not log out. Check your connection and try again.",
      );
    cleanup("You left the call.");
    app.hidden = true;
    login.hidden = false;
    errorBox.hidden = true;
    resetChat();
    window.Circall.signedOut();
  } catch (error) {
    console.error("Logout failed:", error);
    showError(error.message || "Could not log out. Please try again.");
  } finally {
    button.disabled = false;
  }
});
async function checkSession() {
  const version = sessionVersion;
  try {
    const response = await fetch("/api/me", { cache: "no-store" });
    if (version !== sessionVersion) return;
    sessionStatus.hidden = true;
    if (response.status === 401) {
      if (!app.hidden) cleanup("Session expired. Please sign in again.");
      app.hidden = true;
      login.hidden = false;
      resetChat();
      window.Circall.signedOut();
      return;
    }
    if (!response.ok) throw new Error("Session request failed");
    const user = await response.json();
    if (version !== sessionVersion) return;
    profileUser = {
      name: user.name || user.login || user.email || "Participant",
      picture: user.picture || user.avatar_url || "",
    };
    const identityName = document.createElement("span");
    identityName.className = "identity-name";
    identityName.textContent = profileUser.name;
    document
      .getElementById("identity")
      .replaceChildren(avatar(profileUser), identityName);
    document
      .getElementById("local-avatar")
      .replaceWith(Object.assign(avatar(profileUser), { id: "local-avatar" }));
    document.getElementById("local-name").textContent =
      `${profileUser.name} (you)`;
    login.hidden = true;
    app.hidden = false;
    await window.Circall.setUser(user);
    refreshTiles();
  } catch (error) {
    console.error("Session check failed:", error);
    showError("Could not check your session. Please refresh the page.");
  }
}
function resetChat() {
  chatVersion++;
  chatLoads = 0;
  earlierLoading = false;
  oldestFetched = Infinity;
  chatLatestRequest++;
  savedMessages.clear();
  document.getElementById("chat-earlier").hidden = true;
  document.getElementById("chat-earlier").disabled = false;
  document.getElementById("chat-refresh").disabled = false;
  document.getElementById("chat-history-status").hidden = true;
  chatLog.setAttribute("aria-busy", "false");
  chatLog.replaceChildren(emptyChat.cloneNode(true));
  messageCount = 0;
  document.getElementById("message-count").textContent = "0";
  chatInput.value = "";
}
document.getElementById("copy-link").onclick = async () => {
  const feedback = document.getElementById("copy-feedback");
  try {
    await navigator.clipboard.writeText(window.Circall.roomUrl());
    feedback.textContent = "Link copied";
  } catch {
    feedback.textContent = "Copy this room URL from your address bar";
  }
  setTimeout(() => (feedback.textContent = ""), 4000);
};
videos.addEventListener("click", (e) => {
  if (e.target.tagName === "VIDEO") e.target.play().catch(() => {});
});
// Energy detection runs only on actual audio tracks. Stop meters when leaving.
const meters = new Map();
let audioContext;
function watchSpeaker(media, tile) {
  if (!media.getAudioTracks().length || meters.has(tile)) return;
  try {
    audioContext ||= new AudioContext();
    audioContext.resume().catch(() => {});
    const source = audioContext.createMediaStreamSource(media);
    const analyser = audioContext.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    const data = new Uint8Array(analyser.fftSize);
    const timer = setInterval(() => {
      analyser.getByteTimeDomainData(data);
      const energy = Math.sqrt(
        data.reduce((sum, n) => sum + (n - 128) ** 2, 0) / data.length,
      );
      tile.classList.toggle("speaking", energy > 5);
      if (tile.id === "local-tile")
        document
          .getElementById("mic-level")
          ?.setAttribute("value", String(Math.min(100, energy * 4)));
    }, 150);
    meters.set(tile, () => {
      clearInterval(timer);
      source.disconnect();
      tile.classList.remove("speaking");
    });
  } catch {
    /* Audio meters are decorative; calls still work without them. */
  }
}
window.CircallCall = {
  preview: previewDevice,
  changeDevice,
  togglePresentation,
  stopPreview() {
    if (selfId === null && socket === null)
      cleanup("Preview stopped. Your devices are released.");
  },
  toggleHand() {
    raisedHand = !raisedHand;
    broadcastMedia();
    refreshTiles();
  },
  preferences: devicePreferences,
  setPreference(key, value) {
    devicePreferences[key] = value;
    rememberDevices();
    refreshTiles();
  },
  snapshot() {
    const camera = liveTrack("video");
    return {
      inCall: selfId !== null,
      busy: join.disabled && !leave.disabled && selfId === null,
      preview: !!stream,
      presenting: !!presentation,
      raisedHand,
      camera: camera ? { label: camera.label, ...camera.getSettings() } : null,
      microphone: liveTrack("audio")?.label || "",
      enabled: { ...enabled },
      members: [
        {
          id: "you",
          user: profileUser,
          self: true,
          hand: raisedHand,
          audio: enabled.audio,
        },
        ...[...participants.values()].map((p) => ({
          id: p.id,
          user: p.user,
          hand: p.media?.hand,
          audio: p.media?.audio !== false,
        })),
      ],
    };
  },
};
localVideo.addEventListener("loadedmetadata", () => {
  localVideo.play().catch(() => {});
});
checkSession();
setInterval(checkSession, 60000);
setInterval(() => {
  if (socket?.readyState === WebSocket.OPEN && selfId !== null)
    send({ kind: "heartbeat" });
}, 20000);
window.addEventListener("beforeunload", () => cleanup("Call ended."));
