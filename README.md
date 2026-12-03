# Aster

A minimal, Claude-powered web browser for macOS, Windows and Linux, in the spirit of Comet.

- **Claude sidebar** (⌘/Ctrl+J): ask about the page you're on, summarize, research with web search and cited sources.
- **Agent mode**: Claude reads the page and clicks, types, scrolls, navigates and opens tabs for you. It shows every step, can be stopped at any time, asks before anything consequential, and refuses to type into password or payment fields.
- **Claude-first address bar**: Enter asks Claude, Alt/⌥+Enter searches the web (swappable in Settings).
- **Import** bookmarks and history from Comet, Chrome, Edge, Brave, Arc, Vivaldi, Opera, Firefox, Zen, or any bookmarks HTML file (Safari: File → Export Bookmarks).
- **Claude runs the browser too**: it can change Aster's settings when you ask ("dark mode with a violet accent", "hide the clock"), bring you to the right place in Settings for anything only you can change (sign-in, model, download folder…), bookmark pages, and **make animated wallpapers** for the new tab page.
- **Several Claude tasks at once**: start a new chat while another is working and both keep going. Each chat works in its own tab (the one you were on when you asked), so you can switch tabs freely. A badge on the Claude button counts running tasks, tabs Claude is working in show a ✦, and you get a "Claude finished" notice with a Show button.
- **Work in the background** (Settings → Assistant): Claude opens pages in background tabs and never switches your tab or opens Settings over what you're doing, so you can keep working.
- **Chat history**: the clock button in the sidebar lists running chats and saved ones (Today, Yesterday, …). Reopen any chat and continue it, search, delete, or clear history. Saved chats drop page text and screenshots.
- **Private tabs** (⌘/Ctrl+Shift+N, or right-click +): in-memory cookies and storage that are cleared when the last private tab closes, no history, not saved with your tabs, no features. Claude chats that touch a private tab are private too: never saved, and their Claude Code transcripts are purged.
- **Claude adds features to Aster**: ask for things like "a button that translates the page", "hide Shorts on YouTube" or "make my tabs rounder". A feature can restyle or script websites you choose (scripts run isolated from the page and from Aster), restyle Aster itself, or add a toolbar button with a saved prompt. Features that run code on websites start switched off: review them in Settings → Features and turn them on yourself.
- **Marketplace** for features and wallpapers people share (link on the new tab page, or Settings → Features). Share your own from Settings: listed for everyone, only with a link, or as a file. Anything made by someone else starts switched off, and before it turns on Aster shows everything it does, with its code. Shared styles can't load anything from the internet, shared buttons only write the message for you to send, and wallpapers run sandboxed without network access.
- **Popups that stay out of the way**: when a site wants to send notifications, use the camera, know your location or open another app, a small card appears under the address bar. It waits for you to visit the tab that asked, and goes away when you leave the page. Aster draws these above everything, so websites and features can't cover or imitate them.
- **Attach files and links**: paste (⌘/Ctrl+V), drop on the sidebar, or use the paperclip. Images and PDFs go to Claude as images and documents, text and code files as text, and a pasted link as the page it points to (Aster reads it in the background; a link to a PDF or image is attached as that file). Works with the Claude plan too.
- **Auto effort** (the default; picker next to Send): each message gets low effort for quick questions and settings changes, medium for summaries and everyday writing, high for planning, code and multi-step browser tasks, and extra high when you ask Claude to think hard. Each reply shows the effort it used and why. Extra high thinking shows a live token count, so long thinking never looks frozen.
- **Downloads like other browsers**: a toolbar button with a progress ring opens a panel with each download's progress, speed and time left, and Pause/Resume, Cancel, Try again, Show in folder and Remove. The panel pops open when a download starts and closes itself. History → Downloads (⌘/Ctrl+Shift+Y) and the Downloads tab of the library list everything. Opening a downloaded program asks first; private-tab downloads aren't kept in the list.
- **Default browser** (Windows): Aster registers itself as a browser; Settings → Browsing → "Make Aster the default…" opens Windows' Default apps page for it. Links and .html files from other apps open in Aster.
- **Know when Claude is working or stuck**: each running reply shows what Claude is doing right now and for how long (thinking, writing, a tool step, or "Writing the wallpaper code · 4.2 KB so far"). After 20 seconds without news it says so, and after a minute it offers Stop and Stop & retry. Running chats in the chat list show the same.
- **Floating video player**: switch away from a tab playing a video and it pops out into a picture-in-picture window you can drag, resize and keep watching on top of everything; it goes back when you return. Alt+P or right-click a video does it by hand (Settings → Browsing to turn it off).
- **Claude sees and edits your home screen**: it can take a picture of the new tab page with any wallpaper, read a wallpaper's code, and save edits ("make the stars bigger and golden").
- **Keyboard shortcuts** you can change in Settings (click a shortcut, press the new keys), or ask Claude to change them. **Save tabs on close** reopens your tabs next time.
- **Animated wallpapers**: six built-in ones (Aurora, Starfield, Waves, Gradient flow, Fireflies, Lava lamp), your own HTML, image, GIF or MP4/WebM files, or ones Claude writes. Wallpapers can react to the mouse and to clicks (try clicking Fireflies or Starfield), and **Share** saves any wallpaper as a file someone else can add. Wallpapers run in a sandboxed frame with no network access and can't reach Aster or the page around them.
- **Bookmarks bar** with your bookmarks and imported bookmarks-bar folders (folders open as menus, overflow goes into »). Show it always, only on the new tab page, or never.
- **Settings** with search and sections: theme and accent color, home button, new tab clock and shortcuts, wallpaper dimming, continue where you left off, Do Not Track / Global Privacy Control, clear history on exit, clear cookies and site data, download folder and "ask where to save".
- Tabs, find in page, bookmarks (⌘/Ctrl+D), history and bookmarks library, downloads, permission prompts, light/dark themes.

## Works with Claude Code

Settings → **Claude Code** → **Connect to Claude Code**. Aster starts a local MCP server (`127.0.0.1:47811`, private bearer token, browser origins rejected) and registers it with `claude mcp add --scope user aster …`. Then, in any Claude Code session:

- “Summarize the docs page I have open in Aster”: `get_active_page` returns the page you're looking at, including your selection.
- “Open localhost:3000 in Aster and test the signup form”: `read_page`, `click`, `type_text`, `navigate`, `open_tab`, `screenshot`, and the other tools Aster's own agent uses (same guardrails: no typing into password or payment fields).

The other direction: the terminal button in the Claude sidebar, **Send Page to Claude Code…** in the page menu, or ⌘/Ctrl+Shift+K opens Claude Code in a terminal in your project folder, with the current page, your selection, and whatever you typed in the sidebar as the first prompt.

If the `claude` CLI isn't on your PATH, use **Copy setup command** and run it yourself.

## Connect Claude

There are two ways Claude shows up in the sidebar (switch with **Assistant | claude.ai** at the top of it):

**Assistant** is Aster's built-in agent that reads and acts on your tabs. Pick how it reaches Claude in Settings → Claude account:

- **Claude plan**: the Assistant runs through your own Claude Code (`claude -p`), signed in with your Claude Pro or Max plan, so usage counts toward your plan's limits. Claude Code keeps its own login; Aster never reads, stores or forwards it. Aster's tab tools reach Claude Code through a private MCP server on `127.0.0.1` (random port and bearer token each time Aster starts, browser origins rejected), and in Ask mode only the read-only tools are offered. Claude Code runs with no built-in tools except WebSearch (when web search is on), in an empty folder under Aster's data folder. Settings has buttons to install Claude Code with Anthropic's official installer and to sign in (`claude auth login`) in a terminal window.
- **API key**: paste a key from the [Claude Console](https://console.anthropic.com/settings/keys). It is encrypted with the OS keychain (Electron `safeStorage`); if the system has no keychain (some Linux setups), Settings says the key is stored unencrypted.
- **Claude Platform sign-in**: Aster runs the official Anthropic CLI's `ant auth login`, which signs you in to a Claude Platform (Console) organization and saves an OAuth profile that the Anthropic SDK uses and refreshes automatically. Install the CLI first: `brew install anthropics/tap/ant`, or download it from [the releases page](https://github.com/anthropics/anthropic-cli/releases). This is billed as API usage to that organization.

**claude.ai** is the real claude.ai website in the sidebar. You sign in there with your Claude account, so it uses your Pro/Max plan's usage. Aster doesn't read or automate it; use the copy button (⌘/Ctrl+Shift+C) to put the current page or selection on the clipboard and paste it in.

### About the Claude plan option

Aster doesn't sign in to claude.ai itself or touch plan credentials: Anthropic's terms say third-party developers may not offer Claude.ai login in their own apps or route requests through Free, Pro, Max or Ultra plan credentials, and may not collect or intermediate Claude.ai credentials or session tokens ([Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance), "Authentication and credential use"). The Claude plan option drives the Claude Code that you installed and signed in to yourself, on your own computer. If you give Aster to other people, check those terms first and keep the API key and Claude Platform options for them.

Default model: Claude Opus 5.5 at medium effort, with adaptive thinking, prompt caching, and server-side refusal fallbacks. Sonnet 5.5, Haiku 5.5 and Fable 5.2 are selectable.

## Passkeys

- **Windows**: websites can use Windows Hello passkeys, security keys and phone passkeys (QR code) through Windows' own dialog.
- **macOS, Touch ID** (signed builds): passkeys are saved for Aster on that Mac and unlocked with Touch ID. They don't sync through iCloud Keychain: Electron can only use Apple's synced passkeys for an app's own websites, so a general browser can't offer them. When a site lets you choose between saved passkeys, Aster asks which one.

### Setting up a signed Mac build with Touch ID passkeys

You need a paid Apple Developer account and a Mac (or the macOS job on GitHub Actions).

1. **Team ID**: nothing to do, it is read from the provisioning profile in step 4.
2. **App ID**: Certificates, IDs & Profiles → Identifiers → + → App IDs → App, explicit Bundle ID `dev.aster.browser`.
3. **Certificate**: on the Mac, Xcode → Settings → Accounts → your team → Manage Certificates → + → **Developer ID Application** (or create it on the website with a CSR from Keychain Access).
4. **Provisioning profile**: Profiles → + → Distribution → **Developer ID** → App ID `dev.aster.browser` → your Developer ID certificate. Download it and save it as `build/aster.provisionprofile`.
5. **Notarization**: make an app-specific password at account.apple.com (Sign-In and Security → App-Specific Passwords).
6. **Build** on the Mac:
   ```bash
   npm ci
   APPLE_ID=you@example.com APPLE_APP_SPECIFIC_PASSWORD=abcd-efgh-ijkl-mnop npm run dist:mac
   ```
   `node scripts/build-mac.js --print` shows what will be used (team, profile, entitlements) without building, on any OS.

   **On GitHub instead**: add the repository secrets `APPLE_TEAM_ID`, `MAC_CERTIFICATE_P12_BASE64` (the certificate and its key exported from Keychain Access as .p12, then `base64 -i cert.p12`), `MAC_CERTIFICATE_PASSWORD`, `MAC_PROVISION_PROFILE_BASE64` (`base64 -i aster.provisionprofile`), `APPLE_ID` and `APPLE_APP_SPECIFIC_PASSWORD`, then run Actions → Build.
7. **Try it**: open webauthn.io in the signed Aster, register a passkey, and Touch ID should ask to confirm.

The build signs with the hardened runtime and adds the `keychain-access-groups` entitlement `TEAMID.dev.aster.browser.webauthn`, which Electron's `app.configureWebAuthn({ touchID })` needs; Aster turns Touch ID on only in builds made this way. Without a provisioning profile you get the same unsigned build as before.

## Develop

```bash
npm install
npm start
```

## Build installers

```bash
npm run dist:mac     # .dmg + .zip (arm64 + x64)
npm run dist:win     # NSIS installer .exe + .zip
npm run dist:linux   # AppImage, .deb, .tar.gz
```

Builds are unsigned. On macOS, right-click → Open the first time (or sign/notarize with your Developer ID). On Windows, SmartScreen may warn until the installer is signed. Building for every platform at once is most reliable in CI: push a `v*` tag and `.github/workflows/build.yml` builds on macOS, Windows and Linux runners.

### Which platform can build what

| Building on | Windows | Linux | macOS |
|---|---|---|---|
| Windows | yes (`npm run dist:win`) | only inside WSL or Docker | no |
| macOS | yes | yes | yes |
| Linux | needs Wine | yes | no |

macOS apps (.dmg/.app) can only be built on a Mac. From a Windows PC, use the included GitHub Actions workflow: push this folder to a GitHub repository, then run **Actions → Build → Run workflow** (or push a tag such as `v0.1.0`). It builds on real macOS, Windows and Linux machines and attaches the installers to the run as downloadable artifacts.

### Getting started on Windows

```bash
npm install
npm start
npm run dist:win
```

Requires Node.js 20 or later. `npm install` downloads the Windows build of Electron; don't copy `node_modules` from another OS.

## Layout

```
src/main/main.js           window, tabs (WebContentsView), menus, IPC, aster:// pages
src/main/assistant.js      Claude streaming tool-use loop (Anthropic TypeScript SDK)
src/main/browser-tools.js  page tools: read_page, click, type_text, navigate, screenshot…
src/main/auth.js           API key storage + OAuth via the `ant` CLI profile
src/main/claude-plan.js    Claude plan sign-in: runs the assistant through the user's Claude Code
src/main/app-tools.js      Claude's tools for Aster itself: settings, Settings window, wallpapers, bookmarks
src/main/settings-schema.js what each setting accepts, and which ones Claude may change
src/main/wallpapers.js     built-in and custom wallpapers, served sandboxed at aster://wallpaper/
src/main/chats.js          Claude chats: several at once, per-chat tabs, transcripts, chat history
src/main/features.js       features Claude adds: site CSS/JS, Aster CSS, toolbar prompt buttons
src/main/market.js         the marketplace: browse, install, share (market-rules.js: what shared things may contain)
src/main/prompts.js        permission requests and questions, in a view above everything else
src/main/keybinds.js       keyboard shortcuts and their validation
src/main/attachments.js    files and links attached to Claude messages (images, PDFs, text, pages)
src/main/claude-code.js    Claude Code bridge: local MCP server + terminal hand-off
src/main/importer.js       Chromium / Firefox / HTML bookmark + history import (sql.js)
src/main/store.js          JSON persistence for settings, bookmarks, history
src/renderer/              browser chrome UI and Claude sidebar
src/pages/                 new tab, library, marketplace, error pages, popups
```

The marketplace page talks to the server in `marketUrl` (`package.json`). Without one, Aster works the same, and sharing as files still works.

Passwords and cookies are not imported: browsers encrypt them (Chrome and Edge on Windows bind them to the browser itself). Export passwords to your password manager instead.
