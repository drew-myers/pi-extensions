/**
 * Ghostty Waiting Title Extension
 *
 * Sets a "WAITING" flag in the Ghostty terminal title when pi is
 * waiting for user input. This makes it easy to see at a glance
 * which terminal tabs need attention.
 *
 * Title states:
 *   - Working: "π - [session] - [cwd]"
 *   - Waiting: "WAITING - π - [session] - [cwd]"
 *
 * Usage:
 *   pi -e ~/.pi/agent/extensions/ghostty-waiting-title.ts
 *   Or place in ~/.pi/agent/extensions/ for auto-loading
 */

import path from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@mariozechner/pi-coding-agent";

function getBaseTitle(pi: ExtensionAPI): string {
	const cwd = path.basename(process.cwd());
	const session = pi.getSessionName();
	return session ? `π - ${session} - ${cwd}` : `π - ${cwd}`;
}

export default function (pi: ExtensionAPI) {
	function setWaiting(ctx: ExtensionContext) {
		const cwd = path.basename(process.cwd());
		const session = pi.getSessionName();
		const title = session ? `π ⏳ - ${session} - ${cwd}` : `π ⏳ - ${cwd}`;
		ctx.ui.setTitle(title);
	}

	function setWorking(ctx: ExtensionContext) {
		ctx.ui.setTitle(getBaseTitle(pi));
	}

	// Set waiting on session start (user hasn't typed anything yet)
	pi.on("session_start", async (_event, ctx) => {
		setWaiting(ctx);
	});

	// Set working when agent starts processing
	pi.on("agent_start", async (_event, ctx) => {
		setWorking(ctx);
	});

	// Set waiting when agent finishes and awaits next input
	pi.on("agent_end", async (_event, ctx) => {
		setWaiting(ctx);
	});

	// Clear title on shutdown
	pi.on("session_shutdown", async (_event, ctx) => {
		ctx.ui.setTitle("");
	});
}
