# Aster

A minimal, Claude-powered web browser for macOS, Windows and Linux.

## Features

- **Claude sidebar**: ask about the page you're on, summarize it, or research the web.
- **Agent mode**: Claude clicks, types and navigates for you, and asks before anything important.
- **Make it yours**: ask Claude to change settings, add features or create animated wallpapers.
- **Several tasks at once**: Claude keeps working in its own tabs while you browse.
- **The essentials**: private tabs, downloads, floating video, and bookmark and history import.
- **Claude Code**: connect it to Aster to read and use your open tabs.

## Get started

Requires Node.js 20 or later.

```
npm install
npm start
```

Then connect Claude in **Settings → Claude account**.

## Build

```
npm run dist:win
npm run dist:mac
npm run dist:linux
```

macOS apps can only be built on a Mac, or with the included GitHub Actions workflow.
