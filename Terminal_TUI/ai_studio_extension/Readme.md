### 1. One-Time Setup

The unpacked extension includes toolbar and extension-page icons at 16, 32, 48, and 128 pixels under `icons/`. The manifest uses the same assets for the extension listing and its toolbar action.

1. **Restart Terminal TUI (`app.py`)** so the new `/api/browser/aistudio/projects` route, CORS headers, and ephemeral-port filter load.
2. Open **`chrome://extensions`** in your regular Chrome.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select:
   `C:\Users\nahid\delta\ms1\Terminal_TUI\ai_studio_extension`
5. Click **Details** on **Terminal TUI — AI Studio Bridge** and turn on **Allow in Incognito** (so it works with your `#codex-usage-comparison-modal` AI Studio button).
6. Turn on **Allow User Scripts** in the extension details. Chrome 138+ requires this permission for the Run tab's browser JavaScript because AI Studio enforces Trusted Types. If you reload the extension, refresh the AI Studio tab too.

---

### 2. Using It With AI Studio

1. Open Google AI Studio (from your `#codex-usage-comparison-modal` button or any Chrome tab) and sign in with **Bitwarden / passkey** like normal.
2. Click the floating **`TUI`** pill in the top-right corner of AI Studio *(drag its header to move it anywhere)*.
   - A **green dot** means it's connected to Terminal TUI (`127.0.0.1:5577`).
3. Pick your **workspace** from the dropdown (pinned workspaces appear first with `★`; temporary workspaces follow with a `⚡` badge). Configured and temporary workspaces are both listed. If the active workspace is not in the extension's cached list, it refreshes the list from Terminal TUI before resolving the selection.
   - In the compact pill, click the workspace label to open the same searchable picker. Use its search field with Arrow Up/Down and Enter to navigate/select, or Escape to close it.
   - The compact pill's **Sync** control follows the active workspace reported by Terminal TUI. A manual workspace choice disables following until Sync is enabled again.
4. Pick your safety mode:
   - **Ask** *(default)*: read/search runs automatically; edits & shell commands pause with **Allow / Allow all / Deny**.
   - **Full**: runs reads, edits, and shell commands automatically.
   - **Read**: read/search only; blocks writes and shell commands.
5. Click **Inject System** once at the start of a new AI Studio chat *(inserts your workspace path + `[[TUI_TOOL]]` instructions into System Instructions — falls back to the prompt box if System Instructions isn't available; or click **Copy** to paste manually)*.
6. Flip **`Auto: OFF` → `Auto: ON`** *(or leave it OFF and click **Run Pending** manually whenever you want)*.
7. Chat normally — you can keep **Grounding with Google Search** and **URL context** enabled. Whenever AI Studio emits a `[[TUI_TOOL]] ... [[/TUI_TOOL]]` block and finishes generating:
   - The extension runs the tool locally against your selected workspace,
   - Pastes `[Workspace Tool Results]` back into AI Studio and clicks **Run** automatically.

### AI Studio Usage Tracking

The extension's **Usage** tab and compact pill estimate daily requests and input/output tokens for the detected Google account and model. Tracking runs even when the floating widget is disabled or hidden. A page-start network hook passively reads AI Studio fetch/XHR request URLs and bodies to identify the actual model, including when the model sidebar is closed; it reports each generation request's start and completion status, including HTTP 429 responses. Model selectors and URL parameters remain detection fallbacks. Distinct generation requests are counted when they start; input tokens are estimated from AI Studio's token-count elements (choosing the largest matching count, with visible accessible-label fallbacks), and output tokens are estimated incrementally from newly added reply text at roughly four characters per token. This keeps output estimates current during long generations, catches late-rendered context counts, and avoids double-counting nested turn containers or very fast replies that complete between polling checks.

When switching chats, the tracker resets its turn baseline and ignores initial thread hydration. Usage extraction prefers outer model turns and removes thought/reasoning sections and UI chrome before measuring reply text, so nested containers and thought-only updates do not inflate output estimates. Network request IDs associate starts and completions with pending turns; delayed settlement checks require reply text to stay stable across consecutive checks, accounting for streaming headers, late rendering, and stop-button flicker without counting a turn twice. Output token estimates are synced while text grows and finalized after generation settles. Failed requests with no new reply reverse the request and token estimates; daily-limit errors also update the learned daily cap, which never decreases below a previously learned value. The latest network model identity takes precedence over stale request metadata, while a manually selected or custom model remains pinned against polling until a new network-observed generation establishes the active model. The network hook tracks generation and token-count requests without treating unrelated `MakerSuiteService` traffic as usage. Quota detection checks visible AI Studio alert/snackbar/error elements and avoids treating ordinary assistant reply text as an error. The Usage tab lets you choose a tracked model or add a custom model, and formats large token totals in millions. If the extension is reloaded while AI Studio is open, tracking stops safely and the panel asks you to refresh the page. Counts and caps remain estimates because AI Studio does not expose live remaining quota.

**Quick notes:**
- The AI File Picker places **+ MD** beside the provider and model controls. Its scrollable lists keep rows aligned by reserving scrollbar space and hiding horizontal overflow; the Soft Light theme uses muted cool-gray surfaces.
- In **Settings**, **Font rendering** switches between **ClearType** (default; browser-native rendering) and **Smooth** (antialiased text). The choice is saved with the extension preferences. The UI and monospace font selectors also control their respective extension text, with common Windows system fonts prioritized in the fallback list.
- **Schemas** copies the raw JSON tool declarations if you ever want to paste them into AI Studio's native **Function calling** dialog.
- The compact pill has **Copy merge prompt** to copy a prompt built from the selected Merger files, alongside **Grab** (apply the latest reply's `@@FILE` patch blocks) and **Apply**. Copying loads the workspace file inventory when needed and requires a selected workspace. It also works with no files selected: an empty workspace prompt explicitly tells AI Studio to create files with `replace_file`, while a workspace with files but no selection gets a “No files attached yet” note. Status reports whether files, an empty-project prompt, or a no-files prompt was copied or injected. The safe clipboard helper is used, and the button is disabled while a prompt is being built. The pill also has an icon-only Sync toggle and expand control. Dragging the pill does not accidentally open its workspace picker or trigger a control.
- The Run tab supports workspace commands and **browser js**, which dispatches code through `chrome.userScripts.execute` in the current AI Studio page's main world. This works under AI Studio's Trusted Types policy without opening DevTools. It supports `async/await`, captures `console.log`/`console.info` as stdout and `console.warn`/`console.error` as stderr, serializes returned values (including objects, errors, and DOM elements), and copies the formatted output automatically. Enable **Allow User Scripts** in `chrome://extensions` → the extension's **Details** page (required on Chrome 138+ because AI Studio enforces Trusted Types). The built-in **Page Diag** action runs `@diag` and copies a report of network-hook state, model/generation metadata, visible token-count text, chat-turn count, widget presence, and recent page warnings/errors. Browser JavaScript has a 15-second response timeout; empty input succeeds with no output.
- **Grab & Run** in the Run tab finds workspace command and browser JavaScript blocks in the latest AI Studio reply, runs them in order, and copies the combined formatted output. JavaScript blocks can use `js`, `javascript`, `browser`, or `browser_js`; they run in the page without requiring a selected workspace. A `js` example:
  ```
  [[TUI_RUN:]] js
  console.log("hi");
  return { title: document.title, url: location.href };
  [[TUI_RUN_END]]
  ```
  A workspace command block must also be its own fenced code block, for example:
  ```
  [[TUI_RUN:]] python
  print("check complete")
  [[TUI_RUN_END]]
  ```
  Supported shell labels are `powershell`, `pwsh`, `cmd`, `python`, `bash`, and `sh`. Multiple blocks run sequentially; keep them outside `@@FILE` patch blocks. The existing Run controls still allow entering a command manually and copying or inserting its output.
- If a Merger **Apply** operation fails while the panel is collapsed, the extension copies formatted per-file errors (or the top-level failure message) to the clipboard when possible and shows an **Errors copied** / **(copied)** status.
- For file patches, keep all `@@FILE` / mode / end blocks together inside one Markdown code block, then put a brief change summary and any relevant caveats or next steps after the block. Do not begin prose outside the block with `@@FILE`.
- **Multiple accounts:** You can keep different Google accounts open in separate incognito/profile windows at once; each window picks its own workspace and mode.
- **Troubleshooting:** If the dot is red, make sure Terminal TUI is running on port `5577`, then click `↻` in the panel.

*(App restart required for `browser_backend.py`; load the unpacked extension in `chrome://extensions`, and refresh the Terminal TUI tab if you want the cleaned-up local ports list in the embedded browser pane.)*
