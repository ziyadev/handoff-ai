// ESC (U+001B), its visible form "␛" (U+241B), and the single-byte C1 forms
// CSI (U+009B) and OSC (U+009D) introduce a terminal escape sequence.
const ESC = "[\\u001b\\u241b]";

/** CSI: `ESC [ params intermediates final` (colours, cursor moves, erase). */
const CSI = `(?:${ESC}\\[|\\u009b)[0-?]*[ -/]*[@-~]`;
/** OSC: `ESC ] … BEL` or `… ESC \` (window titles, hyperlinks). */
const OSC = `(?:${ESC}\\]|\\u009d)[^\\u0007\\u001b\\u241b]*(?:\\u0007|${ESC}\\\\)?`;
/** Two-character escapes such as `ESC c` or `ESC =`. */
const SIMPLE = `${ESC}[@-Z\\\\-_]`;

const ANSI = new RegExp(`${CSI}|${OSC}|${SIMPLE}`, "gu");

/** Removes ANSI/VT100 escape sequences from terminal output before it is shown. */
export const stripAnsi = (text: string): string => text.replace(ANSI, "");
