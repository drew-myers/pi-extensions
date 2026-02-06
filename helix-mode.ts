/**
 * Helix Mode - Helix-inspired modal editing for pi
 *
 * Usage: pi --extension ./helix-mode.ts
 *
 * Features:
 * - Normal/Insert modes (Escape to toggle)
 * - Helix-style motion keys: h/j/k/l, w/b/e, 0/$
 * - g submenu for goto operations (gg, ge, gh, gl)
 * - Line selection: x (select line), ; (clear selection), d (delete selection)
 * - Basic editing: i, a, o, O, d, c, u
 *
 * Note: j/k work for history navigation in single-line mode
 * Tip: Use Ctrl+O to open full Helix editor for complex edits
 */

import { CustomEditor, type ExtensionAPI } from "@mariozechner/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth, type TUI, type Theme, type KeybindingsManager } from "@mariozechner/pi-tui";

type Mode = "normal" | "insert" | "goto";

// Track line selection (for x then d)
interface LineSelection {
	line: number;   // Starting line
	count: number;  // Number of lines selected
}

// Motion keys in normal mode - map to escape sequences
const MOTION_KEYS: Record<string, string> = {
	// Character motions
	h: "\x1b[D", // left
	l: "\x1b[C", // right
	j: "\x1b[B", // down - for history navigation
	k: "\x1b[A", // up - for history navigation

	// Word motions
	w: "\x1bf", // forward word (Alt+f)
	b: "\x1bb", // back word (Alt+b)
	e: "\x1bf", // end of word (same as forward for readline)

	// Line motions
	"0": "\x01", // line start (Ctrl+A)
	$: "\x05", // line end (Ctrl+E)
};

// Goto submenu keys
const GOTO_KEYS: Record<string, string> = {
	g: "\x1b[1;5H", // top of buffer (Ctrl+Home) - might not work in single line
	e: "\x1b[1;5F", // end of buffer (Ctrl+End) - might not work in single line
	h: "\x01", // line start (Ctrl+A)
	l: "\x05", // line end (Ctrl+E)
};

// Editing keys
const EDIT_KEYS: Record<string, string | null> = {
	i: null, // insert mode
	a: null, // append (insert + right)
	d: "\x1b[3~", // delete char at cursor (Delete key)
	u: "\x1f", // undo (Ctrl+_)
};

// Selection keys that map directly to escape sequences
const SELECTION_KEYS: Record<string, string> = {
	"%": "\x01\x0b", // select all: Ctrl+A (start) + Ctrl+K (kill to end) - simplified
};

class HelixEditor extends CustomEditor {
	private mode: Mode = "insert";
	private lineSelection: LineSelection | null = null;

	constructor(tui: TUI, theme: Theme, keybindings: KeybindingsManager) {
		super(tui, theme, keybindings);
	}

	handleInput(data: string): void {
		// Escape: toggle between insert and normal mode
		if (matchesKey(data, "escape")) {
			if (this.mode === "insert") {
				this.mode = "normal";
			} else if (this.mode === "goto") {
				// Cancel goto mode
				this.mode = "normal";
			} else {
				// In normal mode, pass through for app handling (abort agent)
				super.handleInput(data);
			}
			return;
		}

		// Insert mode: pass everything through
		if (this.mode === "insert") {
			super.handleInput(data);
			return;
		}

		// Goto mode: waiting for second key
		if (this.mode === "goto") {
			if (data in GOTO_KEYS) {
				const seq = GOTO_KEYS[data];
				if (seq) {
					super.handleInput(seq);
				}
			}
			this.mode = "normal";
			return;
		}

		// Normal mode: process Helix keybindings
		
		// Enter goto mode
		if (data === "g") {
			this.mode = "goto";
			return;
		}

		// Motion keys - clear line selection on any motion
		if (data in MOTION_KEYS) {
			const seq = MOTION_KEYS[data];
			if (seq) {
				super.handleInput(seq);
			}
			this.lineSelection = null;
			return;
		}

		// x - select current line, or extend selection to next line
		if (data === "x") {
			const lines = this.getLines();
			const cursor = this.getCursor();
			
			if (this.lineSelection) {
				// Already have a selection - extend to next line
				const nextLine = this.lineSelection.line + this.lineSelection.count;
				if (nextLine < lines.length) {
					this.lineSelection.count++;
					// Move cursor down
					super.handleInput("\x1b[B"); // down arrow
				}
			} else {
				// Start new selection on current line
				this.lineSelection = {
					line: cursor.line,
					count: 1,
				};
			}
			this.invalidate(); // Force re-render
			return;
		}

		// ; - clear selection
		if (data === ";") {
			this.lineSelection = null;
			this.invalidate(); // Force re-render
			return;
		}

		// Edit keys
		if (data in EDIT_KEYS) {
			if (data === "i") {
				this.mode = "insert";
				this.lineSelection = null;
			} else if (data === "a") {
				this.mode = "insert";
				this.lineSelection = null;
				super.handleInput("\x1b[C"); // move right first (append)
			} else if (data === "d") {
				if (this.lineSelection) {
					// Delete all selected lines
					const { line: startLine, count } = this.lineSelection;
					const textLines = this.getLines();
					const endLine = Math.min(startLine + count - 1, textLines.length - 1);
					
					// Move cursor to start of first selected line
					let cursor = this.getCursor();
					while (cursor.line > startLine) {
						super.handleInput("\x1b[A"); // up arrow
						cursor = this.getCursor();
					}
					while (cursor.line < startLine) {
						super.handleInput("\x1b[B"); // down arrow
						cursor = this.getCursor();
					}
					super.handleInput("\x01"); // Ctrl+A (start of line)
					
					// Kill each line one at a time
					// After killing, the next line moves up to our position
					for (let i = 0; i < count && this.getLines().length > 0; i++) {
						const lines = this.getLines();
						const curLine = this.getCursor().line;
						
						super.handleInput("\x0b"); // Ctrl+K (kill to end of line)
						
						// If there are more lines below, or this left an empty line, remove the newline
						if (curLine < lines.length - 1) {
							super.handleInput("\x1b[3~"); // Delete to remove newline
						} else if (curLine > 0) {
							// Last line - use backspace to join with previous
							super.handleInput("\x7f"); // Backspace
						}
					}
					this.lineSelection = null;
				} else {
					// Delete single char: if current line is empty, use backspace
					// Otherwise delete char at cursor
					const lines = this.getLines();
					const cursor = this.getCursor();
					const currentLine = lines[cursor.line] ?? "";
					if (currentLine.trim() === "") {
						super.handleInput("\x7f"); // backspace
					} else {
						// Check if we're at the last character of the line
						const atEndOfLine = cursor.col >= currentLine.length - 1;
						super.handleInput("\x1b[3~"); // Delete key
						// If we were at end of line, move cursor back to stay on last char
						if (atEndOfLine && currentLine.length > 1) {
							super.handleInput("\x1b[D"); // left
						}
					}
				}
			} else {
				const seq = EDIT_KEYS[data];
				if (seq) {
					super.handleInput(seq);
				}
			}
			return;
		}

		// Selection keys
		if (data in SELECTION_KEYS) {
			const seq = SELECTION_KEYS[data];
			if (seq) {
				super.handleInput(seq);
			}
			return;
		}

		// Alt+; (flip selection) - \x1b is Alt prefix
		if (data === "\x1b;") {
			// No-op for now (would need selection state tracking)
			return;
		}

		// Alt+d (delete word forward)
		if (data === "\x1bd") {
			super.handleInput("\x1bd"); // Alt+d for forward delete word
			return;
		}

		// Change command (delete char + insert mode)
		if (data === "c") {
			// Delete character at cursor, then enter insert mode
			super.handleInput("\x1b[3~"); // Delete key
			this.mode = "insert";
			return;
		}

		// Additional Helix commands
		// o - insert new line below (for multi-line prompts)
		if (data === "o") {
			super.handleInput("\x05"); // End of line (Ctrl+E)
			super.handleInput("\n"); // New line
			this.mode = "insert";
			return;
		}

		// O - insert new line above
		if (data === "O") {
			super.handleInput("\x01"); // Start of line (Ctrl+A)
			super.handleInput("\n"); // New line
			super.handleInput("\x1b[A"); // Up arrow
			this.mode = "insert";
			return;
		}

		// Pass control sequences (Ctrl+C, Ctrl+D, etc.) to super
		// Ignore other printable characters in normal mode
		if (data.length === 1 && data.charCodeAt(0) >= 32) {
			return;
		}
		super.handleInput(data);
	}

	render(width: number): string[] {
		const lines = super.render(width);
		if (lines.length === 0) return lines;

		// If we have a line selection, highlight the selected lines with inverse video
		if (this.lineSelection && lines.length >= 3) {
			const textLines = this.getLines();
			// lines array is: [top border, ...content lines..., bottom border]
			// Content lines start at index 1
			
			for (let i = 0; i < this.lineSelection.count; i++) {
				const logicalLine = this.lineSelection.line + i;
				const contentLineIdx = 1 + logicalLine;
				
				if (contentLineIdx > 0 && contentLineIdx < lines.length - 1 && logicalLine < textLines.length) {
					const line = textLines[logicalLine] ?? "";
					const rendered = lines[contentLineIdx]!;
					
					// Find padding (leading spaces before text)
					let padStart = 0;
					while (padStart < rendered.length && rendered[padStart] === " ") {
						padStart++;
					}
					
					// Highlight the entire line content
					const beforePad = rendered.slice(0, padStart);
					let content = "";
					for (const char of line) {
						content += `\x1b[7m${char}\x1b[0m`;
					}
					// Add highlighted space at end to show selection extends to EOL
					content += `\x1b[7m \x1b[0m`;
					
					const afterPadLen = width - padStart - line.length - 1;
					const afterPad = " ".repeat(Math.max(0, afterPadLen));
					lines[contentLineIdx] = beforePad + content + afterPad;
				}
			}
		}

		// Add mode indicator to bottom border
		let label: string;
		if (this.lineSelection) {
			label = " SEL ";
		} else if (this.mode === "normal") {
			label = " NOR ";
		} else if (this.mode === "goto") {
			label = " GOTO ";
		} else {
			label = " INS ";
		}

		const last = lines.length - 1;
		if (visibleWidth(lines[last]!) >= label.length) {
			lines[last] = truncateToWidth(lines[last]!, width - label.length, "") + label;
		}
		return lines;
	}
}

export default function (pi: ExtensionAPI) {
	pi.on("session_start", (_event, ctx) => {
		if (ctx.hasUI) {
			ctx.ui.setEditorComponent((tui, theme, kb) => new HelixEditor(tui, theme, kb));
			ctx.ui.notify("Helix mode enabled", "info");
		}
	});
}
