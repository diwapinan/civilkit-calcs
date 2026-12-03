//! Pipe tables whose numbers the engine writes: a table with a value in braces (`{C1 -> m^3 :n2}`), or any table
//! under a number format (`>> #format #,#.00`), is written as an HTML table in Calcpad text lines instead of
//! Markdown (`#round` alone leaves a table as typed). A cell that is a number, or a value in braces, becomes an
//! expression in `#val` mode with the format after it (`'3088.93:#,#.00'`), so the engine formats it as it formats a result (DEVIATIONS.md D21). Other
//! cells are text, with `**bold**`, `*italic*`, `` `code` `` and `$formulas$`.
//! The grammar is in docs/sheet-syntax.md ("Values and number formats in tables"). Our addition.

use crate::expr::{self, Ctx};

/// How a column is aligned, from the separator row (`:---`, `:---:`, `---:`).
#[derive(Clone, Copy, PartialEq, Debug)]
enum Align {
    None,
    Left,
    Center,
    Right,
}

/// The cells of a table row: `| a | b |` -> ["a", "b"]. A `\|` is a bar inside a cell; a bar inside braces
/// (a unit conversion of Calcpad's own) does not split either.
pub(crate) fn cells(line: &str) -> Vec<String> {
    let t = line.trim();
    let t = t.strip_prefix('|').unwrap_or(t);
    let t = if t.ends_with('|') && !t.ends_with("\\|") { &t[..t.len() - 1] } else { t };
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut depth = 0i32;
    let mut esc = false;
    for c in t.chars() {
        if esc {
            if c != '|' {
                cur.push('\\');
            }
            cur.push(c);
            esc = false;
            continue;
        }
        match c {
            '\\' => esc = true,
            '{' => {
                depth += 1;
                cur.push(c);
            }
            '}' => {
                depth -= 1;
                cur.push(c);
            }
            '|' if depth <= 0 => out.push(std::mem::take(&mut cur).trim().to_string()),
            _ => cur.push(c),
        }
    }
    if esc {
        cur.push('\\');
    }
    out.push(cur.trim().to_string());
    out
}

fn separator(line: &str) -> Option<Vec<Align>> {
    let cs = cells(line);
    if cs.is_empty() {
        return None;
    }
    cs.iter()
        .map(|c| {
            let c = c.trim();
            let (l, r) = (c.starts_with(':'), c.ends_with(':'));
            let dashes = c.trim_matches(':');
            if dashes.is_empty() || !dashes.chars().all(|ch| ch == '-') {
                return None;
            }
            Some(match (l, r) {
                (true, true) => Align::Center,
                (true, false) => Align::Left,
                (false, true) => Align::Right,
                _ => Align::None,
            })
        })
        .collect()
}

/// True if the lines are one pipe table: a header row, a separator row, then rows, each starting with `|`.
pub(crate) fn is_table(lines: &[&str]) -> bool {
    lines.len() >= 2 && lines.iter().all(|l| l.trim_start().starts_with('|')) && separator(lines[1]).is_some()
}

/// True if a table has a value in braces in one of its cells.
pub(crate) fn has_values(lines: &[&str]) -> bool {
    lines.iter().any(|l| cells(l).iter().any(|c| c.contains('{') && c.contains('}')))
}

/// A number as a table cell may hold one: `3088.93`, `-5`, `1.2e3`, `+0.5`.
fn is_number(s: &str) -> bool {
    let s = s.strip_prefix(['-', '+', '−']).unwrap_or(s);
    !s.is_empty() && s.chars().next().is_some_and(|c| c.is_ascii_digit() || c == '.') && s.parse::<f64>().is_ok()
}

/// A format as Calcpad reads it after `:` (n2, f3, 0.00, #,#.00, e3, g4, D5).
fn ok_format(f: &str) -> bool {
    !f.is_empty() && f.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '#' | ',' | '.' | '+' | '-' | '%'))
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// `**bold**`, `*italic*` and `` `code` `` in an escaped cell.
fn emphasis(s: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    while !rest.is_empty() {
        let (mark, open, close) = if rest.starts_with("**") {
            ("**", "<strong>", "</strong>")
        } else if rest.starts_with('*') {
            ("*", "<em>", "</em>")
        } else if rest.starts_with('`') {
            ("`", "<code>", "</code>")
        } else {
            let c = rest.chars().next().unwrap();
            out.push(c);
            rest = &rest[c.len_utf8()..];
            continue;
        };
        match rest[mark.len()..].find(mark) {
            Some(end) if end > 0 => {
                out.push_str(open);
                out.push_str(&rest[mark.len()..mark.len() + end]);
                out.push_str(close);
                rest = &rest[mark.len() * 2 + end..];
            }
            _ => {
                out.push_str(mark);
                rest = &rest[mark.len()..];
            }
        }
    }
    out
}

/// A text cell as HTML for a Calcpad text line.
fn text_cell(s: &str, plain_tex: bool, latex: &mut bool) -> String {
    let h = crate::tex::inline(&esc(s), plain_tex, false, false, latex);
    crate::tex::apostrophes(&emphasis(&h))
}

/// `expr [-> unit] [:format]` in braces: the Calcpad expression (with the format) and the unit text to write after it.
fn value(inner: &str, format: Option<&str>, ctx: &Ctx) -> Result<(String, String), String> {
    let mut inner = inner.trim();
    let mut fmt = format.map(str::to_string);
    // The format is after the last ':' outside the expression's own text: `C1 -> m^3 :n2`, `x:f1`.
    if let Some(p) = inner.rfind(':') {
        let f = inner[p + 1..].trim();
        if ok_format(f) && !f.contains(' ') {
            fmt = Some(f.to_string());
            inner = inner[..p].trim();
        }
    }
    let (e, unit) = match inner.rfind("->") {
        Some(p) => (inner[..p].trim(), Some(inner[p + 2..].trim())),
        None => (inner, None),
    };
    if e.is_empty() {
        return Err("an empty value '{}'".into());
    }
    let mut cp = expr::translate(e, ctx).map_err(|m| format!("'{e}' is not an expression: {m}"))?;
    let mut tail = String::new();
    if let Some(u) = unit {
        let cu = expr::translate_unit(u).map_err(|m| format!("'{u}' is not a unit: {m}"))?;
        cp = format!("{cp}|{cu}");
        tail = format!("\u{2009}{}", esc(u));
    }
    if let Some(f) = fmt {
        cp = format!("{cp}:{f}");
    }
    Ok((cp, tail))
}

/// The Calcpad lines of a table, each with the sheet line it comes from; errors with their lines.
/// `format` is the number format in force (`#,#.00`), if any; numbers in cells take it.
pub(crate) fn compile(
    rows: &[(String, usize)],
    format: Option<&str>,
    ctx: &Ctx,
    plain_tex: bool,
    latex: &mut bool,
) -> (Vec<(String, usize)>, Vec<(usize, String)>) {
    let mut out = Vec::new();
    let mut errors = Vec::new();
    let aligns = separator(&rows[1].0).unwrap_or_default();
    let first = rows[0].1;
    out.push(("#val".to_string(), first));
    out.push(("'<table class=\"sheet-table\">".to_string(), first));
    for (n, (line, idx)) in rows.iter().enumerate() {
        if n == 1 {
            continue;
        }
        let tag = if n == 0 { "th" } else { "td" };
        if n == 0 {
            out.push(("'<thead>".to_string(), *idx));
        } else if n == 2 {
            out.push(("'<tbody>".to_string(), *idx));
        }
        let mut row = String::from("'<tr>");
        for (i, c) in cells(line).iter().enumerate() {
            let numeric = n > 0 && (is_number(c) || c.trim_start().starts_with('{'));
            let align = match aligns.get(i).copied().unwrap_or(Align::None) {
                // A number with no alignment asked for is right-aligned, as a calculation sheet sets it.
                Align::None if numeric => " style=\"text-align:right\"".into(),
                Align::None => String::new(),
                Align::Left => " style=\"text-align:left\"".into(),
                Align::Center => " style=\"text-align:center\"".into(),
                Align::Right => " style=\"text-align:right\"".into(),
            };
            let body = if n > 0 && is_number(c) {
                let num = c.replace('−', "-");
                match format {
                    Some(f) => format!("'{num}:{f}'"),
                    None => format!("'{num}'"),
                }
            } else if c.trim_start().starts_with('{') && c.trim_end().ends_with('}') && c.matches('{').count() == 1 {
                let inner = &c.trim()[1..c.trim().len() - 1];
                match value(inner, format, ctx) {
                    Ok((cp, tail)) => format!("'{cp}'{tail}"),
                    Err(m) => {
                        errors.push((*idx, m));
                        String::from("?")
                    }
                }
            } else {
                text_cell(c, plain_tex, latex)
            };
            row.push_str(&format!("<{tag}{align}>{body}</{tag}>"));
        }
        row.push_str("</tr>");
        out.push((row, *idx));
        if n == 0 {
            out.push(("'</thead>".to_string(), *idx));
        }
    }
    let last = rows[rows.len() - 1].1;
    if rows.len() > 2 {
        out.push(("'</tbody>".to_string(), last));
    }
    out.push(("'</table>".to_string(), last));
    out.push(("#end val".to_string(), last));
    (out, errors)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cells_split_on_bars_outside_braces() {
        assert_eq!(cells("| a | {x -> m} | b\\|c |"), vec!["a", "{x -> m}", "b|c"]);
        assert_eq!(cells("|Slab|3088.93|3899.67|"), vec!["Slab", "3088.93", "3899.67"]);
    }

    #[test]
    fn a_table_is_a_header_a_separator_and_rows() {
        assert!(is_table(&["| a | b |", "|---|:---:|", "| 1 | 2 |"]));
        assert!(!is_table(&["| a | b |", "| 1 | 2 |"]));
        assert_eq!(separator("|:--|:-:|--:|---|").unwrap(), vec![Align::Left, Align::Center, Align::Right, Align::None]);
    }

    #[test]
    fn numbers_and_formats() {
        assert!(is_number("3088.93") && is_number("-5") && is_number("1.2e3") && !is_number("4D-OS") && !is_number(""));
        assert!(ok_format("#,#.00") && ok_format("n2") && !ok_format("n 2") && !ok_format(""));
        assert_eq!(emphasis("**a** and *b* `c`"), "<strong>a</strong> and <em>b</em> <code>c</code>");
    }
}
