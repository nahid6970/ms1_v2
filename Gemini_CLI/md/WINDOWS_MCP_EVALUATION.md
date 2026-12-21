# Windows-MCP Evaluation Notes

This note records a possible future computer-use integration for Gemini CLI and Codex CLI. Windows-MCP was evaluated as an option, but it is not currently integrated or enabled.

## Why consider it

Windows-MCP is a separate Windows desktop MCP server. Its tool set includes input actions, screenshots and OCR, window management, and UI Automation operations such as reading state, finding controls, and interacting with elements. UI Automation could be more reliable than coordinates for applications that expose accessible controls. Screenshot and coordinate tools may still be needed for apps that do not.

The project documents `confirm: true` requirements for selected destructive operations, including file writes/deletes, process termination, registry changes, and power actions. Review its current safety rules before use.

## Build and registration

The project README gives this Windows publish command:

```powershell
dotnet publish src/WindowsMcp -c Release -o dist -r win-x64 --self-contained `
  -p:PublishSingleFile=true `
  -p:EnableCompressionInSingleFile=true
```

It currently targets `net9.0-windows10.0.19041.0` and documents the .NET 9 SDK as its build requirement. Its `global.json` may pin an exact SDK with roll-forward disabled. If using a newer SDK, inspect and deliberately update that file in the clone, then build and run the protocol checks. Do not assume that changing the SDK pin alone guarantees compatibility.

The expected published executable is `dist/WindowsMcp.exe`. A generic MCP host registers it as a stdio server with no arguments. For this CLI, Codex must receive a `mcp_servers.<name>` config entry for the executable on each `codex exec` invocation (or use a persistent Codex MCP registration). Merely cloning or building the executable does not make its tools available to Codex.

## Future integration checklist

1. Clone the upstream repository into a separate folder; keep it outside the Gemini CLI source tree unless intentionally vendoring it.
2. Review the current source, license, build requirements, and destructive-tool safeguards.
3. Publish the Windows executable and run its MCP `initialize` and `tools/list` handshake over stdio.
4. Add an opt-in or clearly configured MCP server entry to `CodexExecClient`; keep the existing `gemini_cli_tools` server available until comparison is complete.
5. Tell Codex which server owns the Windows UI tools, and avoid ambiguous instructions that can make it choose the old tool with the same purpose.
6. Confirm at runtime that Codex actually invokes a Windows-MCP-only tool (for example `get_state` or `find_element`) and returns its result. A file-exists check only proves the executable path was found.
7. Compare a read-only UIA task and a real interaction task against the existing screenshot/coordinate workflow before deciding whether to keep, replace, or disable either server.
8. Add status output showing the configured executable path and whether it exists; report MCP startup/list errors separately from path detection.

## References

- [Windows-MCP repository and README](https://github.com/danielsimonjr/Windows-MCP)
- [Windows-MCP global.json](https://github.com/danielsimonjr/Windows-MCP/blob/main/global.json)
