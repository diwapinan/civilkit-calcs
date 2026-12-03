// The editor side of picking on a dimension figure in the preview (wasm/dim-pick.ts): where a ```dim fence
// is, the text a drag adds (a new dimension line), and the text a click puts at the cursor (a point).
// Pure functions on the document's lines, 1-based line and column numbers as Monaco counts them.

/** A ```dim fence: its opening line and its closing line (one past the end when it is never closed). */
export interface DimFence {
    open: number;
    close: number;
}

const OPEN = /^\s*```\s*(dim|dimension)\s*$/i;

/** The fence that opens on `open`, or null when that line does not open a ```dim fence. */
export function dimFence(lines: string[], open: number): DimFence | null {
    if (!OPEN.test(lines[open - 1] ?? '')) return null;
    for (let n = open + 1; n <= lines.length; n++) {
        if (/^\s*```/.test(lines[n - 1])) return { open, close: n };
    }
    return { open, close: lines.length + 1 };
}

/** A point as the fence writes it: whole pixels, `x,y`. */
export function pointText(x: number, y: number): string {
    return `${Math.round(x)},${Math.round(y)}`;
}

/** Which dimension a drag from (x1,y1) to (x2,y2) is: horizontal or vertical within `snap` degrees, else aligned. */
export function dragKind(x1: number, y1: number, x2: number, y2: number, snap = 8): 'hdim' | 'vdim' | 'dim' {
    const a = Math.abs(Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI);
    if (a <= snap || a >= 180 - snap) return 'hdim';
    if (Math.abs(a - 90) <= snap) return 'vdim';
    return 'dim';
}

/** The line a drag adds, and where the cursor goes in it (after `| `, for the label). */
export function drawLine(kind: string, x1: number, y1: number, x2: number, y2: number): { text: string; caret: number } {
    // A snapped dimension is straight: the second point takes the first one's y (horizontal) or x (vertical).
    if (kind === 'hdim') y2 = y1;
    if (kind === 'vdim') x2 = x1;
    const text = `${kind} ${pointText(x1, y1)} ${pointText(x2, y2)} | `;
    return { text, caret: text.length + 1 };
}

/**
 * The edit a drag makes: a new line before the fence's closing line, with the indentation of the line above it.
 * `line` is where the new line goes and `caret` the cursor's column in it.
 */
export function drawEdit(lines: string[], f: DimFence, kind: string, x1: number, y1: number, x2: number, y2: number):
    { line: number; text: string; caret: number } {
    const above = lines[f.close - 2] ?? '';
    const indent = f.close - 1 > f.open ? (/^[ \t]*/.exec(above)?.[0] ?? '') : '';
    const d = drawLine(kind, x1, y1, x2, y2);
    return { line: f.close, text: indent + d.text, caret: indent.length + d.caret };
}

/**
 * The edit a click makes: the point at the cursor, with a space on either side where the text needs one.
 * Null when the cursor is not on a line inside the fence (the click then does what it did before).
 */
export function pickEdit(lines: string[], f: DimFence, line: number, column: number, x: number, y: number):
    { line: number; column: number; text: string } | null {
    if (line <= f.open || line >= f.close) return null;
    const s = lines[line - 1] ?? '';
    const before = s.slice(0, column - 1), after = s.slice(column - 1);
    let text = pointText(x, y);
    if (before !== '' && !/\s$/.test(before)) text = ' ' + text;
    if (after !== '' && !/^\s/.test(after)) text += ' ';
    else if (after === '') text += ' ';
    return { line, column, text };
}

/**
 * The ```dim fence for a line inserted from the ribbon: the one that holds line `at`, or else the nearest one above
 * it, or else the first one below it. Null when the document has none.
 */
export function fenceNear(lines: string[], at: number): DimFence | null {
    const all: DimFence[] = [];
    for (let n = 1; n <= lines.length; n++) {
        const f = dimFence(lines, n);
        if (f) { all.push(f); n = f.close; }
    }
    return all.find(f => at > f.open && at < f.close)
        ?? [...all].reverse().find(f => f.open <= at)
        ?? all[0] ?? null;
}

/**
 * Where a line from the ribbon's Dimension style menu goes in fence `f`, with the caret on line `at`: a `style` line
 * after the image line and the style lines below it (so it styles the whole figure); any other line after the caret's
 * line when that is inside the fence, else before the closing line. Returns the line to insert before.
 */
export function dimInsertLine(lines: string[], f: DimFence, at: number, text: string): number {
    if (/^\s*style\b/i.test(text)) {
        let n = f.open + 1;
        while (n < f.close && /^\s*(image|style|color|colour)\b|^\s*$/i.test(lines[n - 1] ?? '')) n++;
        return n;
    }
    return at > f.open && at < f.close ? at + 1 : f.close;
}

/**
 * The fence's image line with its display width set to `width` CSS pixels (a resize in the preview): `width N` replaced,
 * or added after the picture's size. Null when the fence has no image line. Returns the line number and its new text.
 */
export function resizeEdit(lines: string[], f: DimFence, width: number): { line: number; text: string } | null {
    for (let n = f.open + 1; n < f.close && n <= lines.length; n++) {
        const s = lines[n - 1];
        if (!/^\s*image\b/i.test(s)) continue;
        const indent = /^\s*/.exec(s)?.[0] ?? '';
        const words = s.trim().split(/\s+/);
        const alt = words.findIndex((w, i) => i > 1 && w.toLowerCase() === 'alt');
        const end = alt < 0 ? words.length : alt;
        const w = String(Math.max(1, Math.round(width)));
        const at = words.findIndex((x, i) => i > 1 && i < end && x.toLowerCase() === 'width');
        if (at >= 0 && at + 1 < words.length) words[at + 1] = w;
        else words.splice(Math.min(3, end), 0, 'width', w);
        return { line: n, text: indent + words.join(' ') };
    }
    return null;
}
