<p align="center"><img src="web/icon-192.png" width="96" alt=""></p>

<h1 align="center">Whatsgate</h1>

<p align="center"><b>Your WhatsApp, safely in your AI's hands.</b><br>
Let Claude, ChatGPT, Codex, Hermes, OpenClaw, Grok and any MCP app read and send WhatsApp messages, only as far as you allow.</p>

<p align="center">
<a href="https://github.com/MusaBukhari237/whatsgate/releases/latest">Download</a> ·
<a href="#run-it-on-a-server-docker-coolify">Run on a server</a> ·
<a href="#connect-your-ai">Connect your AI</a> ·
<a href="#security">Security</a>
</p>

<p align="center"><a href="https://m8ven.ai/mcp/musabukhari237-whatsgate-7s8sm3?s=readme"><img src="https://m8ven.ai/badge/mcp/musabukhari237-whatsgate-7s8sm3?variant=verified&v=4dd2d80bffd49b9d448a41cb9144051e" alt="M8ven Verified"></a></p>

<p align="center"><img src="docs/home-light.webp" alt="Whatsgate home screen" width="900"></p>

## What it does

- **Your numbers, linked by QR.** Personal, business, an agent number: add as many as you like, each linked like WhatsApp Web.
- **Every AI gets its own access.** Per AI and per number: no access, read only, read and send, or **ask me first** for reads, sends or both. Each number's own setting is a ceiling no AI can pass.
- **You approve, in the app.** "Ask me" requests wait in Approvals and pop up as notifications with Approve and Reject buttons. Nothing happens until you decide. Only a person in the app can change who may do what.
- **Blocklist.** Hide people or groups from every AI, or stop AI from messaging them.
- **Works with any AI.** Remote MCP over HTTPS with OAuth (ChatGPT, Claude.ai), keys for agents (Claude Code, Codex, Hermes, OpenClaw, Grok), a stdio relay, and a REST API.
- **Reach it from anywhere.** On a PC: a free temporary link in one click, or a permanent one with ngrok or Cloudflare. On a server it is online already.
- **Safety rails.** Rate limits per number, duplicate-send protection, an activity log of everything AI sent or changed, and recovery when a session drops.
- **Light and dark**, on desktop and phone. Install it as an app from the browser, too.

<table>
<tr>
<td><img src="docs/welcome-light.webp" alt="First-run setup"></td>
<td><img src="docs/approvals-dark.webp" alt="Approvals in dark mode"></td>
</tr>
<tr>
<td><img src="docs/ai-light.webp" alt="Per-AI access"></td>
<td align="center"><img src="docs/phone-dark.webp" alt="On a phone" width="260"></td>
</tr>
</table>

## Ways to run it

| | For | What you get |
|---|---|---|
| **Whatsgate Desktop** | Windows | The full app: tray icon with a count badge, approval notifications with buttons, a quick-approvals popup (<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>W</kbd>), several servers in one window. Runs Whatsgate on this PC, or connects to your server and installs nothing else. |
| **Whatsgate Lite** | Windows | Just the service and an app window in Edge or Chrome. No Electron, about 2 MB plus Node.js. |
| **Server** | Any Linux server with Docker, including Coolify | Always on, reachable from anywhere over HTTPS. Use it from a browser, your phone, or Whatsgate Desktop. |

### Whatsgate Desktop (Windows)

1. Download `Whatsgate-Setup-x.y.z.exe` from the [latest release](https://github.com/MusaBukhari237/whatsgate/releases/latest) and run it. No admin rights needed.
2. Choose **Run Whatsgate on this PC**, or **Connect to a Whatsgate server** and type its address.

When it runs on your PC, the service installs for your Windows user, starts at sign-in without a window, and installs Node.js with winget if it is missing. WhatsApp sessions stay on your PC.

### Whatsgate Lite (Windows)

1. Download `Whatsgate-Lite-x.y.z.zip` from the [latest release](https://github.com/MusaBukhari237/whatsgate/releases/latest) and extract it.
2. Double-click **`install.cmd`**.

It installs to `%LOCALAPPDATA%\Whatsgate` and adds a **Whatsgate** shortcut to the Start menu and desktop. To update, run the new version's `install.cmd`; your settings and sessions stay.

### Run it on a server (Docker, Coolify)

```sh
docker run -d --name whatsgate --restart unless-stopped \
  -p 48731:48731 --shm-size 512m -v whatsgate-data:/data \
  -e WHATSGATE_PUBLIC_URL=https://whatsgate.example.com \
  ghcr.io/musabukhari237/whatsgate:latest
docker logs whatsgate   # shows the setup code
```

Or use [`docker-compose.yml`](docker-compose.yml). The image runs on amd64 and arm64.

- Put it behind HTTPS (Caddy, Traefik, Coolify, Cloudflare Tunnel) and set `WHATSGATE_PUBLIC_URL` to that address.
- Open the address, enter the **setup code** from the log, and create your owner password.
- **Coolify:** new resource → Docker image `ghcr.io/musabukhari237/whatsgate:latest` (or this repository with the Dockerfile build pack), port `48731`, a persistent volume at `/data`, shared memory 512 MB in the advanced settings, and your domain. The setup code is in the app's Logs.

| Variable | Default | |
|---|---|---|
| `WHATSGATE_PUBLIC_URL` | | The HTTPS address people and AI apps use. Needed for OAuth. |
| `WHATSGATE_PORT` | `48731` | |
| `WHATSGATE_DATA` | `/data` | Settings, sessions and the database. Keep it on a volume. |
| `WHATSGATE_SETUP_CODE` | random, in the log | Set your own first-run code. |
| `WHATSGATE_ALLOWED_HOSTS` | | Extra host names allowed besides the public URL, comma separated. |
| `WHATSGATE_APPROVAL_WAIT` | `45` | Seconds an AI waits for your answer before it is told to check back. |

## Set up

The app walks you through it the first time:

1. **Link a number.** Name it, choose the most any AI may do on it and how careful AI must be, then scan the QR code on that phone (WhatsApp → Settings → Linked devices → Link a device).
2. **Connect an AI.** Pick the app; Whatsgate shows exactly what to paste where and asks what it may do on each number.
3. **Approvals.** Turn on notifications so "Ask me" requests reach you.
4. Optional: **Remote access** for AI apps on other networks, and **Settings** for your name and rules every AI follows ("never message clients after 9 pm").

## Connect your AI

The AI connections page has step-by-step instructions for each app with your address and key filled in. In short:

| App | How |
|---|---|
| **ChatGPT** | Settings → Apps & Connectors → Developer mode → Create. URL `https://your-address/mcp`, OAuth. You approve it in Whatsgate. |
| **Claude.ai / Claude Desktop** | Settings → Connectors → Add custom connector, URL `https://your-address/mcp`. You approve it in Whatsgate. |
| **Claude Code** | `claude mcp add --transport http -s user whatsgate https://your-address/mcp --header "Authorization: Bearer wg_…"`, or one click in the app when it runs on the same PC. |
| **Codex** | `[mcp_servers.whatsgate]` with `url` and `http_headers` in `~/.codex/config.toml`, or one click on the same PC. |
| **Hermes** | `mcp_servers.whatsgate` with `url` and an `Authorization` header in `config.yaml`. |
| **OpenClaw, Grok and others** | Remote MCP with the URL and key, the [stdio relay](https://github.com/MusaBukhari237/whatsgate-mcp) (`npx -y github:MusaBukhari237/whatsgate-mcp --url … --key …`), or the REST API at `/api/v1/tools/<tool>`. |

AI apps on other computers need an internet address. **Temporary links** (Cloudflare quick tunnel) are instant and free but change every time Whatsgate restarts, so don't connect AI apps to them. Use a **permanent link**: a free ngrok account with a static domain, a Cloudflare Tunnel on your own domain, or a server.

### Tools the AI gets

`accounts`, `list_chats`, `read_messages`, `search_messages`, `download_attachment`, `group_info`, `group_invite_info`, `action_history`, `check_request`, and where sending is allowed: `send_message`, `send_file`, `edit_message`, `delete_message`, `react_message`, `mark_chat_read`, `join_group`, `leave_group`, `create_group`, `update_group_members`.

When a request needs your approval, the AI waits up to 45 seconds. If you haven't answered by then, it gets a request ID and checks back with `check_request`.

## Security

- **Owner sign-in.** On a server, a one-time setup code from the log, then your password (five wrong tries lock sign-in for 10 minutes). On a PC, the desktop app signs in with a key only your Windows user can read; set a password before opening it from other devices.
- **AI apps sign in separately.** Each connection has its own key, stored only as a hash, or an OAuth 2.1 sign-in (PKCE, rotating refresh tokens) that you approve on a Whatsgate page. Pause or disconnect any AI instantly.
- **Only you change access.** AI apps can't see or change permissions, the blocklist or settings. Approvals happen in the app or from your notifications.
- **Web hardening.** Strict Content Security Policy, CSRF checks on every owner action, host allowlist, no third-party scripts or fonts.

What is enforced and what is not: Whatsgate enforces access levels, approvals, the blocklist, rate limits and duplicate protection on every request. **Care levels and "confirm with the user" are instructions the AI follows, not locks.** A confused model, or one tricked by text inside a WhatsApp message, could send something you didn't intend wherever you allowed sending without approval. Use "ask me before sending" where that matters. Messages an AI reads go to that AI's provider.

## Risks

Whatsgate uses [whatsapp-web.js](https://github.com/wwebjs/whatsapp-web.js), an unofficial WhatsApp Web client. It can break when WhatsApp changes, and WhatsApp may restrict numbers that automate messaging, especially bulk or unsolicited messages. Whatsgate is not affiliated with or endorsed by WhatsApp or Meta. For a supported business integration, see the [WhatsApp Business Platform](https://developers.facebook.com/docs/whatsapp).

## Move, back up, uninstall

- **Back up or move:** Settings → Export settings saves numbers, permissions, notes, the blocklist and your rules to a file you can import elsewhere. WhatsApp sessions and AI keys are not included; scan the QR codes again.
- **Uninstall on Windows:** uninstall Whatsgate Desktop from Windows Settings, and remove the service from Desktop settings → This PC, or run `uninstall.ps1` in `%LOCALAPPDATA%\Whatsgate` (add `-KeepData` to keep settings and sessions). Also remove the linked device on each phone.

## Development

```sh
npm install
npm test                  # end-to-end tests against a simulated WhatsApp
node test/dev.mjs         # the app on http://127.0.0.1:48752 with a simulated WhatsApp (add "server" for server mode)
cd desktop && npm install && npx electron .   # Whatsgate Desktop
```

| Folder | |
|---|---|
| `src/` | The service: accounts, permissions and approvals, MCP (HTTP and stdio), OAuth, REST, tunnels. No build step. |
| `web/` | The owner app: plain JavaScript and CSS, no framework. |
| `desktop/` | Whatsgate Desktop (Electron): tray, notifications, quick approvals, server profiles. |
| `design/` | Scripts that made the art and icons. |

Brand icons are from [Simple Icons](https://simpleicons.org) (CC0). The font is [Outfit](https://fonts.google.com/specimen/Outfit) (SIL Open Font License).

## Sponsors

Whatsgate is sponsored by **[LeadCeleris](https://leadceleris.com)**.

## License

[MIT](LICENSE)
