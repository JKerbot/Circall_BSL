# Circall

A team call for your circle, with a maroon and golden yellow theme inspired by the supplied MSU-IIT reference. A browser-based gathering space with Google/GitHub OAuth, a personal dashboard, call scheduling, persistent attendance history, group video calling, and live chat. Built for the OAuth 2.0 & WebRTC laboratory using **BSL v1.3.4** and the [course starter](https://github.com/msuiit-ph/BSL_OAuth_and_WebRTC). The starter's MIT license is retained in `LICENSE`.

**Status — updated 2026-12-27:** implemented and checked with BSL v1.3.4. The group reports its shared Codespaces app is working and has supplied real screenshots of the login page, signed-in dashboard, and five-person call with chat. Today's gallery, persistent-chat, host-editing, presentation, and pinning updates passed the automated browser/integration checks. Provider-specific Google/GitHub sign-in evidence, group-environment terminal logs, the screen recording, and final submission remain to be completed.

## Current features and latest updates — 2026-12-27

- Added the Circall identity, maroon/golden-yellow theme, redesigned login/call screens, and collapsible navigation drawer.
- Added the dashboard, upcoming/scheduled calls, account-specific attendance history, saved invitations, and shareable room links.
- Fixed device preview/selection and Codespaces request verification/logout; secrets remain in ignored local configuration.
- Fixed overlapping tiles with an adaptive 1–8-person gallery that fits the available space and centers incomplete rows.
- Saved room chat to SQLite, with original authors/timestamps, older-message loading, and reading after leaving, reloading, signing in again, or restarting the server.
- Added host-only editing of call titles, descriptions, schedules, and durations while preserving invitation links and conversations.
- Added a separate presentation tile with a large main view and side/bottom participant strip; camera and screen remain independent. Camera/presentation pinning, Gallery, and Follow presentation affect only the viewer's layout.
- Recorded five group members and primary-developer credit, and replaced generated interface previews with the group's real screenshots below. Browser checks cover actual synthetic media tracks and 388 gallery/presentation layout cases; the real group-call image is separate evidence of the group's own call.

## Group members

**John Kerby Cerda is the project lead and primary developer**, responsible for the application's implementation and integration. All five members appear in the supplied group-call screenshot. The additional supporting roles below are proposed assignments, pending completion and confirmation by each member. Add their actual results and supporting commits, PRs, test notes, or recording contributions before submission.

| Member | GitHub username | Contributions / proposed supporting role |
| --- | --- | --- |
| **John Kerby Cerda** | [JKerBot](https://github.com/JKerBot) | **Project lead and primary developer:** application implementation; maroon/gold UI; OAuth and WebRTC integration; dashboard, scheduling and host editing; persistent chat; presentation and pinning; integration testing and deployment setup. |
| Niel Rey Licanda | [nrey23](https://github.com/nrey23) | **Proposed — call/chat QA:** verify group calls, camera/microphone controls, reconnection, and saved conversations; document results. Pending completion. |
| Renzo Pableo | [DQuasont](https://github.com/DQuasont) | **Proposed — OAuth/deployment verification:** check both sign-in providers, logout, shared Codespaces access, and setup instructions; document results. Pending completion. |
| Jared Sombreno | [tiramisv](https://github.com/tiramisv) | **Proposed — feature/responsive QA:** check scheduling, host-only editing, gallery layouts, presentations, and pinning on desktop/mobile; document results. Pending completion. |
| Morell Jed Cuizon | [morelljedcuizon](https://github.com/morelljedcuizon) | **Proposed — documentation/demo coordination:** collect screenshots and group evidence, coordinate the screen recording, and complete the README/submission checklist. Pending completion. |

## Interface

The split-screen login uses a custom Circall wordmark, an overlapping-circle logo, CSS illustrations, maroon surfaces, golden yellow accents, serif headings, and Google/GitHub sign-in buttons. The call screen provides a responsive grid for up to eight participants, profile/initial fallbacks, audio activity borders, remote media indicators, a call-control dock, and a mobile chat drawer. Chat uses escaped text, timestamps, sender avatars, and separate incoming/outgoing bubbles.

Real login screenshot supplied by the group in `Screenshot.pdf` (page 1):

![Circall real login page with Google and GitHub sign-in options](docs/evidence/login.jpg)

Real five-person call supplied by the group in `Screenshot.pdf` (page 2), showing participant video tiles, call controls, and chat:

![Circall real five-person group call with video tiles and chat](docs/evidence/group-call.jpg)

These images were extracted without visual edits from the supplied PDF. The login screenshot shows both provider options; the signed-in dashboard below shows an authenticated session. Separate evidence identifying a successful Google login and a successful GitHub login is still needed. See [screenshot sources and scope](docs/evidence/README.md).

## Files and architecture

```text
app.bzg                     BSL HTTP(S), OAuth, sessions, WebSocket relay
meetings.bzg                SQLite schedules, chat history, saved invitations, attendance APIs
circall.db                  Private schedules/chat/history (created on startup; ignored)
config.example.bzg          Safe configuration template
config.bzg                  Your local secrets (ignored)
package.json                BSL package manifest; not a Node server
public/index.html           Accessible login and call markup
public/styles.css           Responsive visual design
public/app.js               Session checks, WebRTC peers, chat, controls
public/call-ui.js           Device settings, navigation drawer, call panels
public/call.css             Video gallery, control dock, drawers and settings
public/dashboard.js         Dashboard, scheduling, links, invitation return flow
public/dashboard.css        Dashboard and scheduling dialog styling
.devcontainer/              Codespaces container and port forwarding
scripts/setup-codespaces.sh Runtime/package installation and initial config
scripts/check-secrets.ps1   Sensitive path check for index and Git history
scripts/browser-check.cjs   Local browser integration checks
scripts/gallery-check.cjs   Participant tile geometry checks used by browser checks
scripts/presentation-check.cjs Camera/screen media and pinning browser checks
scripts/focus-layout-check.cjs Presentation/filmstrip geometry checks
scripts/dashboard-check.cjs Isolated BSL/SQLite and dashboard integration checks
scripts/call-records-check.cjs Saved chat and host editing checks used by dashboard checks
scripts/security-check.cjs  Codespaces proxy/CSRF/logout regression checks
docs/DEMO-CHECKLIST.md       Recording and submission checklist
```

OAuth uses the starter's server-side authorization-code flow: state validation, code exchange, profile lookup, and an HttpOnly, Secure, SameSite=Lax session cookie. `/api/me` checks the session. Authenticated `/api/csrf` issues a separate session-bound token; browser mutations send it in `X-CSRF-Token`, and `/signal` verifies it during admission alongside the session cookie and origin. BSL relays offers, answers, ICE candidates, media state, and chat. Each browser creates a direct WebRTC connection to every other participant. Video/audio are not routed through BSL; TURN can relay media when required by the network. Chat messages are saved to SQLite before being broadcast to the room.

Calls use separate rooms, with at most eight signaling clients per room and 64 across the server. The legacy shared room remains at `/?room=lobby`; it has no user organizer and cannot be edited. Chat history is persistent; call recording is not provided. Joining without camera/microphone is supported by turning both off before joining. Camera and microphone are requested separately: if only one device works, Circall joins with that device, switches the unavailable control off, and explains the failure. If neither works, it shows device-specific instructions; you can explicitly switch both off to join without devices. Camera off stops/releases the camera track, while microphone mute disables its audio track. Leave stops all device tracks and releases the devices.

## Camera preview and call controls

The call window uses a dark video gallery, maroon/gold accents, and a bottom control dock. The adaptive gallery fits 1–8 equal-size, 16:9 tiles into the available width and height, centers incomplete rows, and keeps the controls visible. It rearranges when people join/leave, panels open/close, the window resizes, or fullscreen changes. **Camera ready** / **Mic ready** before joining describes your selection for the call; it does not mean those devices are already open. Use **Preview camera** to open a real local preview, or **Settings > Test camera**. Previewing does not join a room or send your video to other people. Joining reuses the preview track. **Stop preview** releases the devices when you are outside a call.

**Settings** lists named camera and microphone inputs, a microphone test/level meter, video quality, mirror preview, video framing, and noise suppression. Choose your physical **HD Webcam** instead of an unavailable virtual/NDI camera. The device controller prefers labeled physical devices and tries another physical input after missing/busy/unsupported-device failures; it does not bypass denied permissions. Live camera/microphone selection replaces the outgoing track for existing peers. Quality and noise preferences apply the next time the corresponding device starts; framing/mirroring update immediately. Choices stay in the local browser, not on the server. [Browser media-device reference](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/enumerateDevices).

The dock provides microphone/camera, **Present**, raise/lower hand, **Settings**, **People**, **Chat**, fullscreen, Join, and Leave. Screen sharing uses the browser's chooser after you join. The selected screen/tab/window appears as a separate presentation tile, without system audio. Camera and screen use separate video tracks, so the presenter's camera stays visible and can be switched, muted, or stopped independently. Stopping sharing releases the screen track and removes its tile. It does not record the call. People and chat panels can be opened/closed on desktop or mobile. `Ctrl+Shift+M` toggles the microphone and `Ctrl+Shift+V` toggles the camera while in the call view. Escape closes dialogs/panels.

An active presentation automatically occupies the largest area, with all other camera/presentation tiles in a scrollable strip on the right, or below the main view on a narrow portrait screen. The participant limit remains eight people; their separate presentation tiles do not count as additional participants. Sharing uses an additional video track and therefore additional upload bandwidth.

Each tile has a **pin icon** with a keyboard-accessible Pin/Unpin label. Pin a camera or presentation to keep it in the main area; only one tile is pinned at a time, and the choice affects your own browser. New presentations do not replace a manual pin. **Unpin** or **Gallery** returns to equal-size tiles while the presentation keeps running. **Follow presentation** restores automatic focus on the most recently started active share. When a pinned person leaves or a pinned share stops, its pin clears and the view falls back to another active presentation (when following) or the gallery. Leaving the call clears pins and restores following for the next join. Refresh all participants' tabs after installing this update so everyone uses the separate camera/screen media layout.

The header's logo or three-bar menu opens a collapsible side navigation drawer on every authenticated page. Dashboard, upcoming calls, schedules, and history are in that drawer; there is no separate Dashboard button in the call header. Native dialogs provide keyboard focus management and Escape dismissal.

On 2026-12-27, the local **HD Webcam** was checked through Circall's actual preview button: live 1280×720 video appeared, the call remained unjoined, and stopping preview released the track. No webcam images were saved. This verifies the device/application path in the test browser; each user's normal browser still requires its own media permission.

## Dashboard, scheduling, and call links

**Saved chat:** messages stay with their room after participants leave, refresh, sign out, or the server restarts. Reopen the same call link from your dashboard/history to read the conversation without opening your camera or joining. Sending still requires joining the live call. The latest 100 messages load first; **Load earlier messages** pages backward through the archive, and **Refresh chat** checks for newer messages while outside the call. Stored server timestamps, author names, avatars, and account-based outgoing bubbles survive sign-in changes. Message IDs prevent duplicates when history and live chat arrive together.

Anyone signed in with a room's link can read its saved chat, including a cancelled room's archive. Treat the invitation as access to that conversation. Signing out clears messages from the page without deleting the room's archive. Messages sent before this feature was deployed were never stored and cannot be recovered. New messages remain in the private database until that database is removed; there is no automatic expiry or message deletion UI.

After signing in, `/` opens your dashboard. **Start a call** creates an instant room. **Schedule a call** asks for a title, optional agenda, local date/time, and duration; it saves the call and generates a link such as `https://YOUR-SERVER/?room=24-character-room-id`. Copy the link from the scheduling confirmation, dashboard row, or call screen. Keep using the same shared HTTPS server for everyone in the group; localhost links only work on your own computer.

- **Overview** shows the next call, upcoming count, your scheduled count, and recent attendance count.
- **Upcoming calls** includes your scheduled calls and invitations you saved, until their planned end time.
- **Scheduled calls** lists calls you organized, including past and cancelled schedules. Only the organizer can cancel. Cancellation is rejected while anyone is connected.
- **Edit details** on your dashboard row or call screen lets the organizer change the title, description, date/time, and duration while keeping the same invitation link and chat archive. Connected participants receive updated details immediately; waiting pages refresh details periodically or on reload. Guests cannot edit, and the server checks ownership independently of the UI. Cancelled calls cannot be edited.
- **Call history** records each actual join/leave visit, including rejoining the same room. Opening a link alone is not attendance.
- A guest opens a link, signs in, returns to that room, and can choose **Save call** to keep it on their dashboard. Joining also saves the room automatically.

Real signed-in dashboard supplied by the group in `Screenshot.pdf` (page 1), showing the signed-in identity, scheduled calls, and attendance counters:

![Circall real signed-in dashboard with scheduled calls and history counters](docs/evidence/dashboard.jpg)

Anyone signed in who possesses an active room link can join it. Links are not restricted to an email invite list; no invitation emails or calendar reminders are sent. Scheduling times are advisory: participants may enter early or rejoin after the planned end. Cancelling disables future admission. Each room's signaling and chat are checked on the server and cannot target another room.

The form uses the browser's displayed IANA time zone (for example, Asia/Manila); times are sent as UTC Unix seconds and displayed in each viewer's local zone. Newly selected dates must be in the future, within three years; an organizer editing other details can keep an existing start time even after it has passed. **No scheduled time** switches a room to an instant call, and clearing it lets you choose a schedule. Duration must be 5–480 minutes; it describes the planned schedule and does not terminate an active call.

`circall.db` stores schedules, saved room references, and account-specific visits using the BSL `sqlite` dependency. Records survive server restarts, but OAuth sessions still expire after an hour and disappear on restart. Accounts are identified by Google `sub` or GitHub ID; signing in through different providers creates separate histories. History is private to the account; a dashboard returns up to 200 owned/saved calls and the latest 100 attendance visits. It does not expose a full attendee list to organizers. A 20-second heartbeat bounds the last known attendance time if the server is interrupted; recovered visits are marked **Interrupted**.

The database must remain writable and private. Keep it out of Git, back it up when needed, and preserve the Codespaces disk or attach persistent storage in deployment. Deleting the Codespace/database removes saved schedules, conversations, and attendance history. Updating the app creates the chat table automatically in the existing database. There is no background reminder service or third-party calendar integration.

If joining fails, read the error banner: blocked access requires allowing camera/microphone in the browser's site controls and in Windows Settings > Privacy & security; a device that cannot start may be in use by another app or may be a virtual input selected in the browser. Check the selected webcam and microphone (for example, a physical microphone rather than an unavailable virtual input), close competing apps, and retry. A session/configuration error is reported separately from device access. Browser permission changes require your action; Circall does not override them. [Media capture error reference](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia#exceptions).

## Codespaces setup (group demo)

1. Create your group's GitHub repository and upload these source files. Do not upload `config.bzg`, `cert/`, `circall.db`, `.tools/`, or `lib/`. The group repository is [JKerbot/Circall_BSL](https://github.com/JKerbot/Circall_BSL). Its initial source tree was prepared without copying the starter's Git history. `bzg install` installs both `http` and `sqlite`.
2. Create a Codespace from that repository. The devcontainer runs `bash scripts/setup-codespaces.sh`. It installs BSL if absent, checks for v1.3.4, creates ignored `config.bzg` only if it does not already exist, sets its Codespaces base URL, and runs `bzg install`.
3. Verify `bonezegei --version`. The lab requires **v1.3.4**. The upstream `Latest` installer can change; the setup script stops if it installs another version. In that case obtain the matching v1.3.4 release from the [official runtime repository](https://github.com/bonezegei/Bonezegei_Scripting_Language).
4. In the **Ports** tab, forward **8000** and set its visibility to **Public**. Leave the port's internal protocol as HTTP. Your external URL must start with HTTPS. GitHub terminates TLS before forwarding traffic to BSL. See [GitHub's forwarding guide](https://docs.github.com/en/codespaces/developing-in-a-codespace/forwarding-ports-in-your-codespace).
5. Set up both OAuth providers as described below. Open the ignored `config.bzg` and fill credentials locally. Do not paste secrets into README, screenshots, chat, or recordings.
6. Confirm the configuration matches your exact forwarded URL, without a trailing slash:

```javascript
var baseUrl = "https://YOUR-CODESPACE-8000.app.github.dev";
var googleRedirectUri = baseUrl + "/google-callback";
var githubRedirectUri = baseUrl + "/github-callback";
var serverPort = 8000;
var enableTls = false;
```

7. Start the application:

```bash
bonezegei --version
bzg install
bzg run
```

8. Sign in, start or schedule a call, and share its **room link** with every group member. Each member signs in at that link and presses Join call. Keep the Codespace running during the demo. A new Codespace name/port changes the URL: update the configuration and both provider registrations, then restart the server. Stored room IDs remain valid on the same database; copy their links again from the new server URL.

Do not expose the internal plain HTTP listener directly on the internet. `enableTls = false` is intended for the HTTPS terminating proxy. Secure cookies and browser media permissions use the external HTTPS origin.

Codespaces may rewrite a browser's `Origin` to `http://localhost:8000` on the internal hop. Circall recognizes that exact internal alias only with TLS disabled and an HTTPS `.app.github.dev` base URL, and still requires the session-bound CSRF token. Other origins, missing tokens, and tokens from another session are rejected. Keep `baseUrl` set to your public HTTPS address; do not change it to localhost to work around an origin error. This forwarding behavior is reported in [GitHub's community discussion](https://github.com/orgs/community/discussions/147513). To install today's updates, stop the app with Ctrl+C, run the commands below, and have every participant refresh with Ctrl+Shift+R and sign in again. The camera/screen update requires refreshed clients. Keep the ignored `circall.db`: schedules, saved chat, and attendance remain there across restarts, and the chat table is created automatically.

```bash
git pull --ff-only
bzg run
```

## OAuth configuration

### Google

In [Google Cloud Console](https://console.cloud.google.com/), create/select a project. Configure the OAuth consent screen (Google Auth Platform Branding/Audience in newer console layouts), select the appropriate audience, and add all group members as test users if the application is in testing. Create a **Web application** OAuth client.

- Authorized redirect URI: `https://YOUR-CODESPACE-8000.app.github.dev/google-callback`
- If requested, authorized JavaScript origin: your base HTTPS URL without a path.
- Put the client ID and client secret in `googleClientId` and `googleClientSecret` in ignored `config.bzg`.

The server requests `openid email profile`. See [Google's web-server OAuth documentation](https://developers.google.com/identity/protocols/oauth2/web-server).

### GitHub

Go to GitHub Settings > Developer settings > OAuth Apps > New OAuth App.

- Homepage URL: your base HTTPS URL.
- Authorization callback URL: `https://YOUR-CODESPACE-8000.app.github.dev/github-callback`.
- Register the app, generate its client secret, and put the values in `githubClientId` and `githubClientSecret` in ignored `config.bzg`.

The server requests `read:user`. See [GitHub's OAuth application setup](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app).

To verify both providers, sign in with Google, capture evidence, log out, then sign in with GitHub. Do not capture credentials or provider access tokens. Restart `bzg run` after changing configuration.

## Local Windows HTTPS setup

BSL v1.3.4 was found locally in `C:\Program Files\Bonezegei`. If the commands are missing from your terminal's PATH, open a new terminal or add it for the current PowerShell session:

```powershell
$env:Path = 'C:\Program Files\Bonezegei;' + $env:Path
bonezegei --version
bzg install
Copy-Item config.example.bzg config.bzg # Only if config.bzg does not already exist
```

Set `baseUrl` to `https://localhost:8443`, `serverPort` to `8443`, and `enableTls` to `true` in the ignored config. Both redirect URIs are derived from `baseUrl`. Use that same port in each provider's callback registration. Generate a local certificate with OpenSSL (Git for Windows includes an OpenSSL executable):

```powershell
New-Item -ItemType Directory -Force cert
& 'C:\Program Files\Git\usr\bin\openssl.exe' req -x509 -newkey rsa:4096 -keyout cert/key.pem -out cert/cert.pem -sha256 -days 365 -nodes -subj '/CN=localhost' -addext 'subjectAltName=DNS:localhost'
bzg run
```

Open `https://localhost:8443` and accept the self-signed certificate for your local test server. A certificate/config with placeholder OAuth credentials was already generated locally for development; both are ignored. Localhost on another member's machine points to their own machine. Use Codespaces for the shared group call.

## WebRTC network setup

The default ICE configuration uses Google's STUN server. Some mobile, campus, and corporate networks require TURN. Add your own TURN service's short-lived credentials to `rtcIceServers` in `config.bzg`, then restart:

```javascript
var rtcIceServers = [
  { urls: "stun:stun.l.google.com:19302" },
  {
    urls: "turn:YOUR-TURN-HOST:3478",
    username: "TEMPORARY_USERNAME",
    credential: "TEMPORARY_CREDENTIAL",
  },
];
```

`/api/ice` exposes this connection configuration only to authenticated users because browsers need the TURN credentials. Use a dedicated limited-lifetime TURN account. Do not put provider management secrets here. A successful connection on one network does not prove connectivity on every member's network.

## Implementation notes and snippets

The frontend is separated into HTML, CSS, and JavaScript. All lab DOM IDs are preserved, including `login`, `app`, `videos`, `local`, `identity`, `status`, media controls, session/error states, and chat elements.

`call-ui.js` observes the gallery's available space and participant tiles. It evaluates the possible row/column arrangements and chooses the largest equal-size 16:9 tiles that fit both dimensions, including gaps. Explicit tile sizes prevent overlap; flex wrapping centers the final row. A mobile breakpoint moves chat into a drawer. The participant count remains available for the call status:

```javascript
videos.dataset.count = String(participants.size + 1);
document.getElementById("participant-count").textContent = inCall
  ? `${participants.size + 1} / 8 in call`
  : "Not in call";
```

Media state uses the existing authenticated signal relay, so remote camera/mic badges follow the actual toggles. Audio activity borders use a local Web Audio analyser. Chat messages are inserted with `textContent`, never interpreted as HTML:

```javascript
body.textContent = message.text;
entry.className = "chat-entry" + (own ? " own" : "");
```

Backend changes disable HTTP keep-alive because the native OAuth redirects omit response lengths (WebSockets stay persistent), and include configurable port/TLS mode, explicit routes for the stylesheet and client script, and authenticated `/api/ice`. No arbitrary static file path is served. Provider code exchange and cookie/session handling remain in BSL:

```javascript
var server = http(serverPort, 0, 64, 0, 16);
if (enableTls && server.enableTLS(certificatePath, privateKeyPath) == -1) {
  print("TLS setup failed; the video call server was not started.");
} else {
  print("Open " + baseUrl);
  server.run();
}
```

## Verification and actual terminal evidence

Observed locally on 2026-12-26:

```text
> bonezegei --version
Bonezegei Script Interpreter v1.3.4
Author: Jofel A. Batutay (Bonezegei)
Build Version: v1.3.4a (New Repo)
Platform: Windows

> bzg install
Reading dependencies from package.json...
 Installed  'http' for arch=x86
```

The app was launched through `bzg run` with local TLS on port 8443; HTTPS page/API responses and browser peer connections were checked. The group also reports successful shared Codespaces use and has supplied the real five-person call, login-page, and signed-in dashboard images above. **Still needed for the final report:** group-environment version/install/startup logs with the deployed URL, separate successful Google and GitHub login evidence, and the all-member screen recording. The supplied screenshots do not show terminal output or identify which OAuth provider produced the signed-in session.

Optional developer browser check (Node is only used by the test harness):

```powershell
npm install --prefix .tools --no-package-lock playwright ws
node --check public/app.js
node scripts/browser-check.cjs
powershell -ExecutionPolicy Bypass -File scripts/check-secrets.ps1
```

The browser harness expects the local HTTPS server above on port 8443 and Chrome for Windows. It uses synthetic media and simulated authenticated profiles/signaling to check real browser WebRTC peers, message escaping, media indicators, leave/rejoin, and desktop/mobile overflow. It also checks real BSL unauthenticated API responses and rejected cross-origin logout. It does not verify real OAuth token exchange, Codespaces forwarding, or a full-group internet call. Linux users may set `CIRCALL_CHROME_PATH` to their installed Chrome/Chromium binary. Generated test previews go only to ignored `.tools/`, so rerunning checks cannot replace the real evidence in `docs/evidence/`.

Run the new dashboard integration check with `node scripts/dashboard-check.cjs`. It starts its own **loopback-only** BSL fixture on port 8444 with a separate ignored database/config and synthetic OAuth sessions, then stops it. It verifies real BSL/SQLite scheduling, copyable links, time-zone conversion, per-account access, SQL/HTML input handling, sign-in returning to an invitation, saved invitations, real browser media and room-separated chat/signaling, cancellation rules, eight-client capacity, history, restart persistence, and mobile layouts. It uses local `cert/` files, Chrome, BSL, and installed `http`/`sqlite` packages. It never adds a test sign-in route to the production server. Set `CIRCALL_BSL_PATH` if your runtime is elsewhere.

Set `CIRCALL_CHECK_UI=1` when running the dashboard check to also run the browser checks against its isolated server. The included `gallery-check.cjs` exercises 1–8 synthetic tiles across desktop, tablet, phone, portrait/landscape, chat/people panels, fullscreen, presentation, and the waiting space. It checks actual tile rectangles for overlap, clipping, consistent aspect ratio, centered rows, visible controls, and unwanted scrolling. This checks layout separately from real group media connectivity.

`presentation-check.cjs` verifies actual received canvas frames across three browser peers, independent camera/screen tracks, local camera/presentation pinning, keyboard focus, concurrent shares, late joining, pinned departures, camera controls during sharing, browser Stop sharing, chooser cancellation, and capture cleanup when leaving. `focus-layout-check.cjs` checks 142 presentation/pinned layouts with up to eight people and eight simultaneous shares, including right/bottom strips, scrolling, mobile panels, and fullscreen. The regular equal-size gallery has another 246 layout cases.

`call-records-check.cjs` runs within the dashboard fixture. It verifies organizer editing from the dashboard and an active call, guest rejection, unchanged links, live metadata updates, time-zone conversion, keeping past schedules, switching to instant calls, CSRF/validation, and saved chat across leave/reload/sign-out/server restart. It also checks older-message pagination, missed messages during an absence, original authors/timestamps, UTF-8 limits, room isolation, HTML/SQL escaping, and mobile archive reading. All accounts/messages are synthetic; the production database and OAuth credentials are not used.

`node scripts/security-check.cjs` starts a separate loopback HTTP fixture on port 8445 with synthetic sessions and a disposable database. It simulates the rewritten Codespaces Origin and verifies session-bound CSRF for mutations and WebSockets, rejects missing/wrong-session tokens and unrelated origins, and checks that logout clears the cookie/session and disconnects active call sockets. No real credentials are loaded into either fixture. CSRF tokens are separate from the HttpOnly login cookie, are cleared on logout/restart, and expire with the session window; they are not OAuth client secrets.

## Secrets and Git history

`.gitignore` was written before credentials/certificates. Never commit `config.bzg`, `cert/`, `*.pem`, `*.key`, `.env`, `circall.db` or its journal files, or token-bearing screenshots/logs. The committed configuration example contains placeholders only.

```bash
git check-ignore config.bzg cert/key.pem
git status --short
git diff --cached
```

The PowerShell checker verifies sensitive filenames in the index and reachable history. Also use a content scanner such as [Gitleaks](https://github.com/gitleaks/gitleaks) before publishing: inspect tracked files and all history. Filename exclusions alone do not catch a secret pasted into another source file. If a secret ever entered a commit, rotate/revoke it and remove it from history; adding `.gitignore` later does not erase it. The lab penalties are 50% for exposed secrets and 25% for secrets in earlier commits.

## Required final evidence and submission

| Evidence | Status / location |
| --- | --- |
| Group member names and usernames | All five listed in Group members above |
| Contributions | Primary developer credited and five-person call participation documented; proposed supporting tasks still need completion/evidence |
| Version, installation, and clean startup logs from group environment | Local version/install excerpt above; group startup/deployment logs pending |
| Redesigned login screenshot | Supplied: [real login page](docs/evidence/login.jpg) |
| Signed-in dashboard screenshot | Supplied: [real dashboard](docs/evidence/dashboard.jpg) |
| Successful Google authentication screenshot | Provider-specific evidence pending; the login-page buttons alone do not establish success |
| Successful GitHub authentication screenshot | Provider-specific evidence pending; the signed-in dashboard does not identify the provider |
| All five members simultaneously in a call with chat | Supplied: [real group call](docs/evidence/group-call.jpg) |
| Persistent chat, host editing, presentation/pinning | Implemented and covered by automated checks; demonstrate these flows in the group recording |
| Screen recording link (anyone with link can view) | Pending |
| Group GitHub repository URL | [JKerbot/Circall_BSL](https://github.com/JKerbot/Circall_BSL) |
| Private repository access for `jofelbatutay` | Add the instructor if the repository is private |
| MOLE submission | Repository and recording links still need submission by the group |

The three supplied real screenshots are embedded above; add the remaining provider and terminal evidence once captured. Follow [the demo checklist](docs/DEMO-CHECKLIST.md), upload the recording, verify its link while signed out, and submit **both repository and recording links on MOLE**. Instructor access (if private), the recording upload, contribution evidence, and MOLE submission remain group tasks.
