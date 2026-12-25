import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** Bridge Pi's native tool preflight into Terminal TUI's approval card. */
export default function (pi: ExtensionAPI) {
	pi.on("tool_call", async (event, ctx) => {
		if (!ctx.hasUI) return { block: true, reason: "Terminal TUI approval UI is unavailable." };
		const input = JSON.stringify(event.input ?? {}, null, 2);
		const summary = input.length > 7000 ? `${input.slice(0, 7000)}\n...[truncated]` : input;
		const confirmed = await ctx.ui.confirm(
			`Allow Pi tool: ${event.toolName}`,
			summary || "Allow this tool call?",
		);
		if (!confirmed) return { block: true, reason: "Denied by the user in Terminal TUI." };
	});
}
