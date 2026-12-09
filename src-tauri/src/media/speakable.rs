//! Lesson Markdown as the text narration reads aloud (spec: Platform & Stack » Media pipeline).
//!
//! A line scanner finds the blocks (and drops code), then an inline scanner strips the markup inside
//! each one. Hand-written because no Markdown crate is on the spec's dependency list. It follows the
//! front end's renderer (`src/lesson/Markdown.tsx`) closely enough for speech, not for display.

use std::collections::HashSet;

/// `markdown` as speakable text, one line per paragraph, heading, list item or table row.
pub fn speakable(markdown: &str) -> String {
    let mut scanner = Scanner::default();
    for line in markdown.lines() {
        scanner.line(&line.replace('\t', "    "));
    }
    scanner.finish()
}

// ---- Block level ----

enum Container {
    Quote,
    /// A list item, whose later lines are indented by `width` columns.
    Item {
        width: usize,
    },
}

enum Block {
    /// A paragraph or heading, still with its inline markup.
    Text { raw: String, punctuate: bool },
    /// A table row, split into cells.
    Row(Vec<String>),
}

#[derive(Default)]
struct Scanner {
    /// The quotes and list items around the current line, outermost first.
    containers: Vec<Container>,
    /// The marker and length of the open code fence.
    fence: Option<(char, usize)>,
    /// The lines of the open paragraph.
    paragraph: Vec<String>,
    in_table: bool,
    /// A list marker was seen and its text has not started yet.
    new_item: bool,
    blocks: Vec<Block>,
    /// The labels of `[label]: url` definitions.
    references: HashSet<String>,
}

impl Scanner {
    fn line(&mut self, line: &str) {
        let (matched, mut rest) = self.continue_containers(line);
        let all_matched = matched == self.containers.len();

        if let Some((marker, length)) = self.fence {
            if all_matched {
                if closes_fence(rest, marker, length) {
                    self.fence = None;
                }
                return;
            }
            self.fence = None; // the quote or list item around the fence ended
        }

        // Open the quotes and list items that start on this line.
        let mut opened = false;
        loop {
            let indent = indent_of(rest);
            let text = &rest[indent..];
            if indent >= 4 || is_thematic_break(text) {
                break;
            }
            // Only some list items may interrupt a paragraph they are not leaving.
            let interrupting = !opened && all_matched && !self.paragraph.is_empty();
            if let Some(inner) = text.strip_prefix('>') {
                self.open_container(matched, &mut opened, Container::Quote);
                rest = inner.strip_prefix(' ').unwrap_or(inner);
            } else if let Some((marker, padding)) = list_marker(text, interrupting) {
                let width = indent + marker + padding;
                self.open_container(matched, &mut opened, Container::Item { width });
                self.new_item = true;
                rest = text.get(marker + padding..).unwrap_or("");
            } else {
                break;
            }
        }

        let indent = indent_of(rest);
        let text = rest[indent..].trim_end();
        if text.is_empty() {
            self.end_block();
            if !opened {
                self.containers.truncate(matched);
            }
            return;
        }

        // A setext underline turns the paragraph above it into a heading.
        if all_matched && !opened && indent < 4 && !self.paragraph.is_empty() && is_setext_underline(text) {
            self.end_paragraph(true);
            return;
        }

        let fence = (indent < 4).then(|| opens_fence(text)).flatten();
        let heading = (indent < 4).then(|| atx_heading(text)).flatten();
        let thematic = indent < 4 && is_thematic_break(text);
        let starts_block = opened || fence.is_some() || heading.is_some() || thematic;

        if !starts_block && self.in_table && all_matched {
            self.blocks.push(Block::Row(cells(text)));
            return;
        }
        if !starts_block && indent < 4 && all_matched && self.start_table(text) {
            return;
        }
        // An unmarked or unindented line still continues a paragraph inside a quote or list item.
        if !starts_block && !self.paragraph.is_empty() {
            self.paragraph.push(text.to_owned());
            return;
        }

        self.end_block();
        if !opened {
            self.containers.truncate(matched);
        }
        if let Some(fence) = fence {
            self.fence = Some(fence);
            self.new_item = false;
        } else if let Some(title) = heading {
            self.blocks.push(Block::Text {
                raw: title.to_owned(),
                punctuate: true,
            });
            self.new_item = false;
        } else if indent >= 4 {
            self.new_item = false; // indented code
        } else if let Some(label) = reference_definition(text) {
            self.references.insert(label);
        } else if !thematic {
            self.paragraph.push(text.to_owned());
        }
    }

    /// How many open containers `line` continues, and what is left of it after their markers.
    fn continue_containers<'a>(&self, line: &'a str) -> (usize, &'a str) {
        let mut rest = line;
        for (matched, container) in self.containers.iter().enumerate() {
            let indent = indent_of(rest);
            match container {
                Container::Quote => match rest[indent..].strip_prefix('>') {
                    Some(inner) if indent < 4 => rest = inner.strip_prefix(' ').unwrap_or(inner),
                    _ => return (matched, rest),
                },
                Container::Item { width } if indent >= *width => rest = &rest[*width..],
                Container::Item { .. } if indent == rest.len() => rest = "",
                Container::Item { .. } => return (matched, rest),
            }
        }
        (self.containers.len(), rest)
    }

    fn open_container(&mut self, matched: usize, opened: &mut bool, container: Container) {
        if !*opened {
            self.end_block();
            self.containers.truncate(matched);
            *opened = true;
        }
        self.containers.push(container);
    }

    /// If `text` is a table's separator row, the paragraph line above it is the header.
    fn start_table(&mut self, text: &str) -> bool {
        let Some(header) = self.paragraph.last() else {
            return false;
        };
        let header = cells(header);
        if !is_table_separator(text) || cells(text).len() != header.len() {
            return false;
        }
        self.paragraph.pop();
        self.end_paragraph(false);
        self.blocks.push(Block::Row(header));
        self.in_table = true;
        true
    }

    fn end_paragraph(&mut self, heading: bool) {
        if self.paragraph.is_empty() {
            return;
        }
        let raw = self.paragraph.join("\n");
        self.paragraph.clear();
        let punctuate = heading || self.new_item;
        self.new_item = false;
        self.blocks.push(Block::Text { raw, punctuate });
    }

    fn end_block(&mut self) {
        self.end_paragraph(false);
        self.in_table = false;
    }

    fn finish(mut self) -> String {
        self.end_block();
        let spoken = |raw: &str| collapse_whitespace(&inline(raw, &self.references));
        let lines: Vec<String> = self
            .blocks
            .iter()
            .map(|block| match block {
                Block::Text { raw, punctuate } => {
                    let mut text = spoken(raw);
                    if *punctuate && needs_full_stop(&text) {
                        text.push('.');
                    }
                    text
                }
                Block::Row(row) => {
                    let row: Vec<String> = row.iter().map(|cell| spoken(cell)).filter(|c| !c.is_empty()).collect();
                    row.join(", ")
                }
            })
            .filter(|line| !line.is_empty())
            .collect();
        lines.join("\n")
    }
}

fn indent_of(line: &str) -> usize {
    line.len() - line.trim_start_matches(' ').len()
}

fn run_length(text: &str, marker: char) -> usize {
    text.chars().take_while(|&c| c == marker).count()
}

fn opens_fence(text: &str) -> Option<(char, usize)> {
    let marker = text.chars().next().filter(|c| matches!(c, '`' | '~'))?;
    let length = run_length(text, marker);
    // "```a``` b" is a code span, not a fence.
    let info_ok = marker == '~' || !text[length..].contains('`');
    (length >= 3 && info_ok).then_some((marker, length))
}

fn closes_fence(rest: &str, marker: char, length: usize) -> bool {
    let text = rest.trim();
    let run = run_length(text, marker);
    indent_of(rest) < 4 && run >= length && run == text.len()
}

/// The title of a `# heading`, without its markers.
fn atx_heading(text: &str) -> Option<&str> {
    let level = run_length(text, '#');
    let title = &text[level..];
    if !(1..=6).contains(&level) || !(title.is_empty() || title.starts_with(' ')) {
        return None;
    }
    let title = title.trim();
    let open = title.trim_end_matches('#');
    // A closing run of `#` counts only after a space: "C#" keeps its sharp.
    Some(if open.is_empty() || open.ends_with(' ') {
        open.trim_end()
    } else {
        title
    })
}

fn is_setext_underline(text: &str) -> bool {
    text.chars().all(|c| c == '=') || text.chars().all(|c| c == '-')
}

fn is_thematic_break(text: &str) -> bool {
    let mut marks = text.chars().filter(|&c| c != ' ');
    let Some(first) = marks.next().filter(|c| matches!(c, '-' | '*' | '_')) else {
        return false;
    };
    let mut count = 1;
    marks.all(|c| {
        count += 1;
        c == first
    }) && count >= 3
}

/// The widths of the list marker that starts `text` and of the spaces after it.
fn list_marker(text: &str, interrupting: bool) -> Option<(usize, usize)> {
    let digits = text.chars().take_while(char::is_ascii_digit).count();
    let marker = match text[digits..].chars().next()? {
        '-' | '+' | '*' if digits == 0 => 1,
        '.' | ')' if (1..=9).contains(&digits) => digits + 1,
        _ => return None,
    };
    let after = &text[marker..];
    let spaces = indent_of(after);
    let empty = spaces == after.len();
    if !empty && spaces == 0 {
        return None;
    }
    // "the year was\n1986. It rained." is one paragraph.
    if interrupting && (empty || (digits > 0 && &text[..digits] != "1")) {
        return None;
    }
    // Five or more spaces mean the item starts with indented code.
    Some((marker, if empty || spaces > 4 { 1 } else { spaces }))
}

fn is_table_separator(text: &str) -> bool {
    text.contains('|')
        && cells(text).iter().all(|cell| {
            let dashes = cell.strip_prefix(':').unwrap_or(cell);
            let dashes = dashes.strip_suffix(':').unwrap_or(dashes);
            !dashes.is_empty() && dashes.chars().all(|c| c == '-')
        })
}

/// A table row split at its unescaped pipes.
fn cells(row: &str) -> Vec<String> {
    let row = row.trim();
    let row = row.strip_prefix('|').unwrap_or(row);
    let mut cells = Vec::new();
    let mut cell = String::new();
    let mut chars = row.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '|' => cells.push(std::mem::take(&mut cell)),
            '\\' if chars.peek() == Some(&'|') => cell.extend(chars.next()),
            _ => cell.push(c),
        }
    }
    // The pipe that closes a row does not start another cell.
    if !cell.is_empty() || cells.is_empty() {
        cells.push(cell);
    }
    cells.iter().map(|cell| cell.trim().to_owned()).collect()
}

fn reference_definition(text: &str) -> Option<String> {
    let (label, destination) = text.strip_prefix('[')?.split_once("]:")?;
    let mut words = destination.split_whitespace();
    words.next()?;
    // Only a quoted title may follow the URL: "[Note]: read this." is a sentence.
    let title_ok = words.next().is_none_or(|title| title.starts_with(['"', '\'', '(']));
    let valid = title_ok && !label.trim().is_empty() && !label.contains(['[', ']']);
    valid.then(|| normalize_label(label))
}

fn normalize_label(label: &str) -> String {
    collapse_whitespace(label).to_lowercase()
}

// ---- Inline level ----

const ENTITIES: [(&str, char); 5] = [
    ("&amp;", '&'),
    ("&lt;", '<'),
    ("&gt;", '>'),
    ("&quot;", '"'),
    ("&#39;", '\''),
];

/// An emphasis marker that may still find its partner.
struct Opener {
    marker: char,
    /// Where its characters sit in the output.
    at: usize,
    length: usize,
}

/// `source` without its inline markup.
fn inline(source: &str, references: &HashSet<String>) -> String {
    let chars: Vec<char> = source.chars().collect();
    let mut out = String::new();
    let mut openers: Vec<Opener> = Vec::new();
    let mut at = 0;
    while let Some(&c) = chars.get(at) {
        let next = chars.get(at + 1).copied();
        match c {
            '\\' if next.is_some_and(|n| n.is_ascii_punctuation()) => {
                out.extend(next);
                at += 2;
            }
            '\\' if next == Some('\n') => at += 1, // a hard line break
            '`' => {
                let (code, after) = code_span(&chars, at);
                out.push_str(&code);
                at = after;
            }
            '$' => {
                if let Some((formula, after)) = math(&chars, at) {
                    out.push_str(&speak_math(&formula));
                    at = after;
                } else {
                    out.push('$');
                    at += 1;
                }
            }
            '!' if next == Some('[') => {
                if let Some((_, after)) = link(&chars, at + 1, references) {
                    at = after; // an image is not read, nor is its alt text
                } else {
                    out.push('!');
                    at += 1;
                }
            }
            '[' => {
                if let Some((text, after)) = link(&chars, at, references) {
                    out.push_str(&inline(&text, references));
                    at = after;
                } else {
                    out.push('[');
                    at += 1;
                }
            }
            '<' => {
                if let Some(after) = autolink(&chars, at) {
                    at = after;
                } else {
                    out.push('<');
                    at += 1;
                }
            }
            '&' => {
                let entity = ENTITIES.iter().find(|(name, _)| starts_with(&chars[at..], name));
                let (decoded, length) = entity.map_or(('&', 1), |&(name, decoded)| (decoded, name.len()));
                out.push(decoded);
                at += length;
            }
            '*' | '_' | '~' => {
                let length = chars[at..].iter().take_while(|&&n| n == c).count();
                emphasis(&mut out, &mut openers, &chars, at, length);
                at += length;
            }
            _ => {
                if let Some(after) = bare_url(&chars, at) {
                    at = after;
                } else {
                    out.push(c);
                    at += 1;
                }
            }
        }
    }
    out
}

fn starts_with(chars: &[char], prefix: &str) -> bool {
    let mut chars = chars.iter();
    prefix.chars().all(|p| chars.next() == Some(&p))
}

/// The code span opening at `at` and where it ends. Unmatched backticks are text.
fn code_span(chars: &[char], at: usize) -> (String, usize) {
    let run = |from: usize| chars[from..].iter().take_while(|&&c| c == '`').count();
    let length = run(at);
    let start = at + length;
    let mut close = start;
    while close < chars.len() {
        match run(close) {
            0 => close += 1,
            n if n == length => {
                let code: String = chars[start..close].iter().collect();
                return (code.replace('\n', " "), close + length);
            }
            n => close += n,
        }
    }
    (chars[at..start].iter().collect(), start)
}

/// The formula opening at `at` and where it ends, by the same rules as `src/lesson/math.ts`.
fn math(chars: &[char], at: usize) -> Option<(String, usize)> {
    let delimiter = if chars.get(at + 1) == Some(&'$') { "$$" } else { "$" };
    let start = at + delimiter.len();
    let mut close = start;
    loop {
        if close >= chars.len() {
            return None;
        }
        if chars[close] == '\\' {
            close += 2;
        } else if starts_with(&chars[close..], delimiter) {
            break;
        } else {
            close += 1;
        }
    }
    let content = &chars[start..close];
    let after = close + delimiter.len();
    if content.iter().all(|c| c.is_whitespace()) {
        return None;
    }
    // Currency: a single `$` hugs its formula and the closing one is never followed by a digit.
    if delimiter == "$"
        && (content.first().is_some_and(|c| c.is_whitespace())
            || content.last().is_some_and(|c| c.is_whitespace())
            || chars.get(after).is_some_and(char::is_ascii_digit))
    {
        return None;
    }
    Some((content.iter().collect(), after))
}

/// KaTeX source as words: `\frac{a}{b}` is "frac a b".
fn speak_math(formula: &str) -> String {
    let mut out = String::new();
    let mut chars = formula.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            // An escaped symbol is itself. A command keeps its name, set apart from what precedes
            // it; `\\`, `\,` and `\{` are only gaps.
            '\\' => match chars.next_if(|n| !n.is_ascii_alphabetic()) {
                Some(symbol) if "$%&#_".contains(symbol) => out.push(symbol),
                _ => out.push(' '),
            },
            '{' | '}' => out.push(' '),
            _ => out.push(c),
        }
    }
    collapse_whitespace(&out)
}

/// Where the bracket opened at `at` closes, allowing nested pairs, escapes and code spans.
fn closing(chars: &[char], at: usize, open: char, close: char) -> Option<usize> {
    let mut depth = 0;
    let mut i = at;
    while let Some(&c) = chars.get(i) {
        if c == '\\' {
            i += 2;
            continue;
        }
        if c == '`' {
            i = code_span(chars, i).1;
            continue;
        }
        if c == open {
            depth += 1;
        } else if c == close {
            depth -= 1;
            if depth == 0 {
                return Some(i);
            }
        }
        i += 1;
    }
    None
}

/// The text of the inline or reference link whose `[` is at `at`, and where the link ends.
fn link(chars: &[char], at: usize, references: &HashSet<String>) -> Option<(String, usize)> {
    let end = closing(chars, at, '[', ']')?;
    let text: String = chars[at + 1..end].iter().collect();
    match chars.get(end + 1) {
        Some('(') => {
            if let Some(close) = closing(chars, end + 1, '(', ')') {
                return Some((text, close + 1));
            }
        }
        Some('[') => {
            let close = closing(chars, end + 1, '[', ']')?;
            let label: String = chars[end + 2..close].iter().collect();
            let label = if label.is_empty() { &text } else { &label };
            if references.contains(&normalize_label(label)) {
                return Some((text, close + 1));
            }
        }
        _ => {}
    }
    references.contains(&normalize_label(&text)).then_some((text, end + 1))
}

/// Where the `<scheme:…>` or `<name@host>` autolink at `at` ends.
fn autolink(chars: &[char], at: usize) -> Option<usize> {
    let length = chars[at + 1..].iter().position(|&c| c == '>')?;
    let target: String = chars[at + 1..at + 1 + length].iter().collect();
    if target.contains(|c: char| c.is_whitespace() || c == '<') {
        return None;
    }
    let is_url = target.split_once(':').is_some_and(|(scheme, _)| {
        (2..=32).contains(&scheme.len())
            && scheme.starts_with(|c: char| c.is_ascii_alphabetic())
            && scheme.chars().all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c))
    });
    let is_email = target
        .split_once('@')
        .is_some_and(|(name, host)| !name.is_empty() && host.contains('.'));
    (is_url || is_email).then_some(at + length + 2)
}

/// Where the URL written out at `at` ends, leaving the sentence's own punctuation after it.
fn bare_url(chars: &[char], at: usize) -> Option<usize> {
    let rest = &chars[at..];
    let in_word = at > 0 && chars[at - 1].is_alphanumeric();
    if in_word || !["http://", "https://", "www."].iter().any(|p| starts_with(rest, p)) {
        return None;
    }
    let mut length = rest
        .iter()
        .position(|&c| c.is_whitespace() || c == '<')
        .unwrap_or(rest.len());
    while length > 0 {
        let url = &rest[..length];
        let count = |wanted: char| url.iter().filter(|&&c| c == wanted).count();
        match url[length - 1] {
            '.' | ',' | ';' | ':' | '!' | '?' | '"' | '\'' | '*' | '_' | '~' | ']' => length -= 1,
            // "…/Set_(mathematics)" keeps its bracket; "(see https://…)" does not.
            ')' if count(')') > count('(') => length -= 1,
            _ => break,
        }
    }
    Some(at + length)
}

/// Handles a run of `*`, `_` or `~`: markers that pair up are removed, the rest stay ("5 * 3").
fn emphasis(out: &mut String, openers: &mut Vec<Opener>, chars: &[char], at: usize, length: usize) {
    let marker = chars[at];
    let before = at.checked_sub(1).map_or(' ', |i| chars[i]);
    let after = chars.get(at + length).copied().unwrap_or(' ');
    let punctuation = |c: char| !c.is_alphanumeric() && !c.is_whitespace();
    let left = !after.is_whitespace() && (!punctuation(after) || before.is_whitespace() || punctuation(before));
    let right = !before.is_whitespace() && (!punctuation(before) || after.is_whitespace() || punctuation(after));
    // `_` inside a word ("snake_case_name") is text, and so is a single `~`.
    let usable = marker != '~' || length >= 2;
    let can_open = usable && left && (marker != '_' || !right || punctuation(before));
    let can_close = usable && right && (marker != '_' || !left || punctuation(after));

    let mut remaining = length;
    while can_close && remaining > 0 {
        let Some(index) = openers.iter().rposition(|o| o.marker == marker) else {
            break;
        };
        openers.truncate(index + 1);
        let opener = &mut openers[index];
        let used = remaining.min(opener.length);
        opener.length -= used;
        remaining -= used;
        let from = opener.at + opener.length;
        out.replace_range(from..from + used, "");
        if opener.length == 0 {
            openers.pop();
        }
    }
    if can_open && remaining > 0 {
        openers.push(Opener {
            marker,
            at: out.len(),
            length: remaining,
        });
    }
    out.extend(std::iter::repeat_n(marker, remaining));
}

fn collapse_whitespace(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Whether a heading or list item needs a `.` so that the voice pauses after it.
fn needs_full_stop(text: &str) -> bool {
    let end = text.trim_end_matches([')', ']', '"', '\'', '”', '’']);
    !text.is_empty() && !end.ends_with(['.', '!', '?', ':', ';', ',', '…'])
}

#[cfg(test)]
mod tests {
    use super::speakable;

    fn check(cases: &[(&str, &str)]) {
        for (markdown, expected) in cases {
            assert_eq!(speakable(markdown), *expected, "{markdown:?}");
        }
    }

    #[test]
    fn code_blocks_are_dropped() {
        check(&[
            ("Before.\n\n```rust\nlet x = 1;\n```\n\nAfter.", "Before.\nAfter."),
            ("Before.\n~~~\ncode\n~~~\nAfter.", "Before.\nAfter."),
            ("````\n```\nstill code\n````\nAfter.", "After."),
            ("~~~\n```\nstill code\n~~~\nAfter.", "After."),
            ("```\nnever closed", ""),
            (
                "Before.\n\n    let x = 1;\n\n    let y = 2;\n\nAfter.",
                "Before.\nAfter.",
            ),
            ("\tlet x = 1;", ""),
            ("# Title\n    code", "Title."),
            ("- item\n\n      code in the item", "item."),
            ("- ```\n  code\n  ```\n- next", "next."),
            ("> ```\n> code\n> ```\n> said", "said"),
            ("> ```\n> code\nAfter.", "After."),
            ("```\ncode\n```", ""),
            ("    code", ""),
        ]);
    }

    #[test]
    fn indented_continuations_are_not_code() {
        check(&[
            ("- item\n\n    more about it", "item.\nmore about it"),
            ("1. item\n\n    more about it", "item.\nmore about it"),
            ("- a\n    - b\n\n        about b", "a.\nb.\nabout b"),
            ("A paragraph\n    that wraps.", "A paragraph that wraps."),
            ("- item\n\nText.\n\n    code", "item.\nText."),
        ]);
    }

    #[test]
    fn inline_code_loses_its_backticks() {
        check(&[
            ("Call `foo()` now.", "Call foo() now."),
            ("Use `` a ` b `` here.", "Use a ` b here."),
            ("`a_b * c &amp; $x$`", "a_b * c &amp; $x$"),
            ("```inline``` span", "inline span"),
            ("A lone ` stays.", "A lone ` stays."),
        ]);
    }

    #[test]
    fn maths_is_read_as_its_source() {
        check(&[
            ("$E=mc^2$", "E=mc^2"),
            (r"$$\frac{a}{b}$$", "frac a b"),
            ("$$\n\\frac{a}{b}\n$$", "frac a b"),
            (r"Area is $\pi r^{2}$.", "Area is pi r^ 2."),
            (r"$x_1\,\alpha\beta$", "x_1 alpha beta"),
            (r"$50\%$", "50%"),
            ("$a * b * c$", "a * b * c"),
            ("```\n$x$\n```", ""),
            ("```\n$\n```\nThen $y$.", "Then y."),
            (r"It costs \$5.", "It costs $5."),
            (r"\$x\$", "$x$"),
            ("From $5 and $10.", "From $5 and $10."),
            ("A $ sign $ alone.", "A $ sign $ alone."),
        ]);
    }

    #[test]
    fn links_keep_their_text_and_images_and_urls_are_dropped() {
        check(&[
            (
                "Read [the **docs**](https://example.com/a_(b) \"T\").",
                "Read the docs.",
            ),
            ("See [the docs][1].\n\n[1]: https://example.com", "See the docs."),
            ("See [Docs].\n\n[docs]: https://example.com", "See Docs."),
            ("An array a[0] [sic].", "An array a[0] [sic]."),
            ("[Note]: read this.", "[Note]: read this."),
            ("See [a].\n\n[a]: /a \"A title\"", "See a."),
            ("Look ![a cat](cat.png) here.", "Look here."),
            ("![a cat](cat.png)", ""),
            ("[![badge](b.png)](https://example.com)", ""),
            ("Go to https://example.com/a_b?q=1 today.", "Go to today."),
            ("Visit www.example.com, then rest.", "Visit , then rest."),
            ("Mail <me@example.com> or <https://example.com> now.", "Mail or now."),
            ("If a <b and c> d.", "If a <b and c> d."),
        ]);
    }

    #[test]
    fn block_and_emphasis_markers_are_removed() {
        check(&[
            ("# Title", "Title."),
            ("## Why? ##", "Why?"),
            ("### Learning C#", "Learning C#."),
            ("Title\n=====\nText", "Title.\nText"),
            ("Sub\n---", "Sub."),
            ("Above\n\n---\n\n* * *\nBelow", "Above\nBelow"),
            ("*one* __two__ ***three*** ~~four~~", "one two three four"),
            ("**bold *and italic***", "bold and italic"),
            ("5 * 3, snake_case_name, ~5, a*", "5 * 3, snake_case_name, ~5, a*"),
            ("- one\n- two.\n+ three:\n* four!", "one.\ntwo.\nthree:\nfour!"),
            ("1. first\n2) second (done.)", "first.\nsecond (done.)"),
            ("- a long item\nthat wraps", "a long item that wraps."),
            ("The year was\n1986. It rained.", "The year was 1986. It rained."),
            ("Steps:\n- go", "Steps:\ngo."),
            ("> quoted\n> text\nlazily", "quoted text lazily"),
            ("> > - # Deep", "Deep."),
            ("one\\\ntwo", "one two"),
        ]);
    }

    #[test]
    fn tables_are_read_row_by_row() {
        check(&[
            (
                "| Name | Age |\n|:-----|----:|\n| Ada | 36 |\n| Alan | |",
                "Name, Age\nAda, 36\nAlan",
            ),
            ("a | b\n--|--\n`x` | y \\| z\n\nAfter.", "a, b\nx, y | z\nAfter."),
            ("Intro:\n| a |\n|---|\n| 1 |\n# End", "Intro:\na\n1\nEnd."),
            ("a | b is not a table", "a | b is not a table"),
        ]);
    }

    #[test]
    fn entities_are_decoded() {
        check(&[
            ("&amp; &lt; &gt; &quot; &#39;", "& < > \" '"),
            ("&amp;lt; &copy; R&D", "&lt; &copy; R&D"),
        ]);
    }

    #[test]
    fn paragraphs_are_separated_by_newlines() {
        check(&[
            ("One\nstill one.\n\n\nTwo.", "One still one.\nTwo."),
            ("One.\r\n\r\nTwo.\r\n", "One.\nTwo."),
            ("", ""),
        ]);
    }
}
