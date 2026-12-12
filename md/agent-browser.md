# agent-browser on Windows

`agent-browser` is a command-line browser automation tool. It can launch a visible Chrome window (`--headed`) and let an AI agent inspect and interact with pages through commands such as `snapshot`, `get url`, and `click`.

## Working setup on this computer

This computer has a broken Vite Plus Node/npm shim earlier on `PATH`, but a working Node.js installation managed by Scoop. In a PowerShell window, prepend Scoop's Node folders before installing or running the CLI:

```powershell
$scoopNode = "C:\Users\$env:USERNAME\scoop\apps\nodejs\current"
$env:PATH = "$scoopNode;$scoopNode\bin;$env:PATH"
node --version
npm --version
```

The working Scoop Node was `v26.13.0` and npm was `12.2.0` when this guide was written. Then install the CLI globally:

```powershell
npm install -g agent-browser
agent-browser --version
```

`agent-browser` was installed as version `0.45.0` during setup. If PowerShell says the command cannot be found, close and reopen PowerShell after checking the PATH setup above, or continue using the same window where the PATH was prepended.

To make Scoop Node take priority in future PowerShell sessions, add these two entries near the beginning of your **user** `PATH`:

```text
C:\Users\<your-user>\scoop\apps\nodejs\current
C:\Users\<your-user>\scoop\apps\nodejs\current\bin
```

Then open a new PowerShell window. Keep the working Scoop Node installation ahead of `C:\Users\<your-user>\AppData\Local\vite-plus\bin`, whose Node/npm shim was pointing to missing npm files.

## Launch a visible browser

```powershell
agent-browser open https://example.com --headed
```

The first launch may ask you to install its bundled Chrome. Run this once if needed:

```powershell
agent-browser install
```

## Inspect the current agent-browser page

```powershell
agent-browser tab list
agent-browser get url
agent-browser get title
agent-browser snapshot
```

`snapshot` prints an accessibility view of page content and controls. Use `snapshot -i` to show only interactive elements. Read page text with:

```powershell
agent-browser get text body
```

For an AI agent, a useful prompt is:

> Use `agent-browser` to inspect the current tab. Tell me its URL and title, then summarize the page from an accessibility snapshot. Don't click or submit anything unless I ask.

## Common commands

```powershell
# Open or navigate to a page
agent-browser open https://example.com --headed

# Take a new snapshot after navigation or interaction
agent-browser snapshot

# Find available tabs
agent-browser tab list

# Take a screenshot
agent-browser screenshot

# Close the browser session when finished
agent-browser close
```

For element interaction, first take a snapshot and use a ref or selector shown there:

```powershell
agent-browser click @e2
agent-browser fill @e3 "search text"
agent-browser press Enter
```

Use `agent-browser skills get core` to read the CLI's built-in workflow and command reference. For a particular AI agent, ask it to use `agent-browser` and provide the commands above; the AI agent still needs access to the same computer/session and installed CLI.

## Browser session notes

The browser opened by `agent-browser` is controlled through its own session. A new terminal or AI-agent session may not automatically attach to the same browser session. Ask the agent to check `agent-browser tab list`, `get url`, and `snapshot` first. If the current page doesn't appear, the agent may be looking at a different or newly started session. `--auto-connect` can discover a running Chrome when Chrome remote debugging is available:

```powershell
agent-browser --auto-connect tab list
```

A headed launch opens a visible browser window. The CLI reported that its bundled Chrome was behind the latest stable release on the initial launch; `agent-browser install` updates/downloads its browser build.
