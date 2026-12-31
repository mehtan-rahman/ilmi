//! A chapter of an EPUB as its paragraphs (milestone 99): what a place in a
//! book is counted in, so what makes a paragraph here is FORMAT.md §3's word
//! and does not change: the same file reads the same on every device and in
//! every version.
//!
//! A *paragraph* is a piece of the chapter that stands on its own: a
//! paragraph, a heading, a list item, a cell of a table, a line kept as
//! typed, a picture, a rule. What wraps others (a section, a quotation, a
//! list) is not one, but words loose in it are. Its *letters* are its text
//! with runs of space as one, a line break as one, and the numbers of its
//! footnotes left out; they are counted as the renderer counts (UTF-16). A
//! formula's are those of its tokens (`epub_math.rs`).
//!
//! The book's own styles are left out but for what means something: italics,
//! bold, small capitals, raised and lowered letters, a centred or right-hand
//! line, and what is not shown, from tags and from the few rules of its style
//! sheets that say so of a tag or a class.

use crate::epub_math::Formula;
use crate::epub::{attr, dir_of, push_text, reader, resolve, target};
use quick_xml::events::{BytesStart, Event};
use serde::{Serialize, Serializer};
use std::collections::HashMap;

#[derive(Debug, PartialEq, Clone)]
pub struct Span {
    /// From and to, in the text's letters; the same for what stands between two (`n`, `g`).
    pub from: usize,
    pub to_letter: usize,
    /// `i` italic, `b` bold, `c` small capitals, `u` raised, `d` lowered, `m` as code, `a` a link, `n` a footnote's
    /// number, `g` a small picture in the line, `f` a formula.
    pub kind: &'static str,
    /// Where a link goes: a place (`3:12`), or an address outside the book; a footnote's paragraphs (`3:12-14`); a picture's name; a formula's markup (`epub_math.rs`).
    pub to: Option<String>,
    /// A footnote's number as printed; a picture's `<w>x<h>`; a formula's TeX, when the book has it.
    pub label: Option<String>,
}

/// `[from, to, kind, to?, label?]`: a book has tens of thousands of them.
impl Serialize for Span {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        match (&self.to, &self.label) {
            (Some(to), Some(label)) => (self.from, self.to_letter, self.kind, to, label).serialize(s),
            (Some(to), None) => (self.from, self.to_letter, self.kind, to).serialize(s),
            _ => (self.from, self.to_letter, self.kind).serialize(s),
        }
    }
}

fn no(b: &bool) -> bool { !*b }
fn zero(n: &usize) -> bool { *n == 0 }

#[derive(Serialize, Debug, PartialEq, Clone, Default)]
pub struct Block {
    /// `p`, `h`, `li`, `pre`, `td`, `cap`, `dt`, `dd`, `img`, `hr`.
    #[serde(rename = "k")]
    pub kind: &'static str,
    #[serde(rename = "t", skip_serializing_if = "String::is_empty")]
    pub text: String,
    #[serde(rename = "s", skip_serializing_if = "Vec::is_empty")]
    pub spans: Vec<Span>,
    /// A heading's level, a list item's depth.
    #[serde(rename = "n", skip_serializing_if = "zero")]
    pub level: usize,
    /// How many quotations it is in.
    #[serde(rename = "q", skip_serializing_if = "zero")]
    pub quote: usize,
    /// What a list item is marked with; none on a later paragraph of the item.
    #[serde(rename = "m", skip_serializing_if = "Option::is_none")]
    pub marker: Option<String>,
    /// `c` centred, `r` at the right.
    #[serde(rename = "a", skip_serializing_if = "Option::is_none")]
    pub align: Option<&'static str>,
    /// Room above it: the book left an empty line there.
    #[serde(rename = "g", skip_serializing_if = "no")]
    pub gap: bool,
    /// A footnote kept out of the text, shown where its number is.
    #[serde(rename = "x", skip_serializing_if = "no")]
    pub note: bool,
    /// A cell: the table (from 1), its row and its column; how many of each it takes; whether it heads them.
    #[serde(rename = "c", skip_serializing_if = "Option::is_none")]
    pub cell: Option<(usize, usize, usize, usize, usize, bool)>,
    /// A picture's name in the file, and its size.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub src: Option<String>,
    #[serde(skip_serializing_if = "zero")]
    pub w: usize,
    #[serde(skip_serializing_if = "zero")]
    pub h: usize,
}

impl Block {
    pub fn letters(&self) -> usize { self.text.encode_utf16().count() }
}

pub struct Chapter {
    pub blocks: Vec<Block>,
    /// The paragraphs each `id` is, the first and the one past the last, from 0.
    pub anchors: HashMap<String, (usize, usize)>,
}

/// Whether a link leaves the book.
pub fn outside(href: &str) -> bool {
    ["http://", "https://", "mailto:"].iter().any(|p| href.starts_with(p))
}

// ── styles ───────────────────────────────────────────────────────

/// What a rule says of what means something; `None` where it says nothing.
#[derive(Clone, Copy, Default, Debug, PartialEq)]
struct Rule {
    italic: Option<bool>,
    bold: Option<bool>,
    caps: Option<bool>,
    raise: Option<i8>,
    align: Option<Align>,
    hidden: bool,
}
#[derive(Clone, Copy, Debug, PartialEq)]
enum Align { Start, Center, Right }

impl Rule {
    fn over(self, under: Rule) -> Rule {
        Rule {
            italic: self.italic.or(under.italic),
            bold: self.bold.or(under.bold),
            caps: self.caps.or(under.caps),
            raise: self.raise.or(under.raise),
            align: self.align.or(under.align),
            hidden: self.hidden || under.hidden,
        }
    }

    /// The declarations of one block, `a: b; c: d`.
    fn of(css: &str) -> Rule {
        let mut r = Rule::default();
        for d in css.split(';') {
            let Some((k, v)) = d.split_once(':') else { continue };
            let v = v.trim().trim_end_matches("!important").trim().to_ascii_lowercase();
            match k.trim().to_ascii_lowercase().as_str() {
                "font-style" => r.italic = Some(v == "italic" || v == "oblique"),
                "font-weight" => r.bold = Some(v == "bold" || v == "bolder" || v.parse::<u32>().is_ok_and(|n| n >= 600)),
                "font-variant" | "font-variant-caps" => r.caps = Some(v.contains("small-caps")),
                "vertical-align" => r.raise = match v.as_str() { "super" | "text-top" => Some(1), "sub" => Some(-1), "baseline" => Some(0), _ => None },
                "text-align" => r.align = match v.as_str() { "center" => Some(Align::Center), "right" | "end" => Some(Align::Right), _ => Some(Align::Start) },
                "display" => r.hidden = v == "none",
                _ => {}
            }
        }
        r
    }
}

/// Style sheets read, each once: a rule for a tag, a class, or a tag of a class. Longer selectors are let go.
#[derive(Default)]
pub struct Styles {
    sheets: HashMap<String, Sheet>,
}
type Sheet = HashMap<(String, String), Rule>;

fn sheet(css: &str) -> Sheet {
    let mut out = Sheet::new();
    let mut text = String::with_capacity(css.len());
    let mut rest = css;
    while let Some(i) = rest.find("/*") {
        text.push_str(&rest[..i]);
        rest = rest[i + 2..].find("*/").map_or("", |j| &rest[i + 2 + j + 2..]);
    }
    text.push_str(rest);
    let mut rest = text.as_str();
    while let Some(open) = rest.find('{') {
        // a statement with no block (`@import …;`) ends before the next rule begins
        let head = rest[..open].rsplit(';').next().unwrap_or("").trim();
        let body = &rest[open + 1..];
        // the block, whatever is nested in it
        let mut depth = 1;
        let mut end = body.len();
        for (i, c) in body.char_indices() {
            match c { '{' => depth += 1, '}' => depth -= 1, _ => {} }
            if depth == 0 { end = i; break; }
        }
        if !head.starts_with('@') {
            let rule = Rule::of(&body[..end]);
            if rule != Rule::default() {
                for sel in head.split(',').map(str::trim) {
                    let (tag, class) = sel.split_once('.').unwrap_or((sel, ""));
                    let plain = |s: &str| s.chars().all(|c| c.is_alphanumeric() || c == '-' || c == '_');
                    if plain(tag) && plain(class) && !sel.is_empty() {
                        let key = (tag.to_ascii_lowercase(), class.to_string());
                        let was = out.get(&key).copied().unwrap_or_default();
                        out.insert(key, rule.over(was));
                    }
                }
            }
        }
        rest = body.get(end + 1..).unwrap_or("");
    }
    out
}

// ── a chapter ────────────────────────────────────────────────────

/// What a run of letters is.
#[derive(Clone, PartialEq, Default, Debug)]
struct Look {
    italic: bool,
    bold: bool,
    caps: bool,
    raise: i8,
    code: bool,
    link: Option<String>,
}

/// An element that is open, and what holds inside it.
struct Open {
    name: String,
    look: Look,
    align: Align,
    hidden: bool,
    note: bool,
    /// Its `id`s, and the paragraph it began at.
    ids: Vec<String>,
    from: usize,
    /// A list's kind and its next number; a list item's mark, until its first paragraph takes it.
    list: Option<(char, usize)>,
    marker: Option<String>,
    cell: Option<(usize, usize, usize, usize, usize, bool)>,
}

const BLOCKS: &[&str] = &[
    "p", "div", "section", "article", "main", "header", "footer", "nav", "aside", "blockquote", "figure", "figcaption", "ul", "ol", "li", "dl", "dt", "dd", "table", "thead", "tbody",
    "tfoot", "tr", "td", "th", "caption", "pre", "h1", "h2", "h3", "h4", "h5", "h6", "address", "center", "body", "html", "details", "summary", "form", "fieldset", "hgroup",
];
/// What is not the book's text.
const SKIP: &[&str] = &["head", "script", "style", "template", "rt", "rp", "audio", "video", "object", "iframe", "select", "button"];
const VOID: &[&str] = &["br", "hr", "img", "image", "wbr", "input", "meta", "link", "col", "source", "area", "base", "embed", "param", "track"];
/// An arrow back, a caret: what a footnote's way back to its number tends to be.
fn is_back(s: &str) -> bool {
    !s.trim().is_empty() && s.chars().all(|c| c.is_whitespace() || "↩↵⏎↑^⤴\u{fe0e}\u{fe0f}".contains(c))
}
/// A footnote's number as printed: a short number, a letter, a star, bracketed or not.
fn is_number(s: &str) -> bool {
    let s = s.trim().trim_matches(|c| "[](){}".contains(c)).trim();
    let n = s.chars().count();
    (1..=4).contains(&n) && s.chars().all(char::is_numeric) || n == 1 && s.chars().all(char::is_alphabetic) || (1..=4).contains(&n) && s.chars().all(|c| "*†‡§¶#".contains(c))
}

struct Reader<'a> {
    path: &'a str,
    open: Vec<Open>,
    blocks: Vec<Block>,
    anchors: HashMap<String, (usize, usize)>,
    // the paragraph being read: its text, its letters so far, its runs (where each begins and what it is), what stands between letters
    text: String,
    letters: usize,
    runs: Vec<(usize, Look)>,
    between: Vec<Span>,
    /// Ids inside it, which are its own once it is one.
    ids: Vec<String>,
    gap: bool,
    tables: usize,
    /// The open tables: which, the row, and the next column.
    table: Vec<(usize, usize, usize)>,
    /// A link into the book that may be a footnote's number: its target, where its text begins, whether it says it is one, whether its look or its target does.
    noteref: Option<(String, usize, bool, bool)>,
    /// The formula being read.
    formula: Option<Formula>,
}

/// A chapter's XHTML at the zip path `path`, read; `file` gives another of the book's files (a style sheet, a picture's first bytes).
pub fn read(html: &str, path: &str, styles: &mut Styles, file: &mut dyn FnMut(&str) -> Option<Vec<u8>>) -> Chapter {
    let dir = dir_of(path);
    let mut r = reader(html);
    let mut linked: Vec<String> = Vec::new();
    let mut own = Sheet::new();
    let mut style: Option<String> = None;
    let mut skip = 0usize;
    let mut b = Reader { path, open: Vec::new(), blocks: Vec::new(), anchors: HashMap::new(), text: String::new(), letters: 0, runs: Vec::new(), between: Vec::new(), ids: Vec::new(), gap: false, tables: 0, table: Vec::new(), noteref: None, formula: None };
    loop {
        let ev = r.read_event();
        // a formula is read whole, and is letters of the paragraph it stands in
        if let (Some(f), Ok(ev)) = (b.formula.as_mut(), &ev) {
            if *ev != Event::Eof {
                if f.take(ev) { b.formula_read(); }
                continue;
            }
        }
        let (e, empty) = match &ev {
            Ok(Event::Start(e)) => (e, false),
            Ok(Event::Empty(e)) => (e, true),
            Ok(Event::End(e)) => {
                let name = e.local_name().as_ref().to_ascii_lowercase();
                if name == "style" {
                    if let Some(css) = style.take() { own.extend(sheet(&css)); }
                }
                if skip > 0 { if SKIP.contains(&name.as_str()) { skip -= 1; } } else { b.end(&name); }
                continue;
            }
            Ok(Event::Eof) | Err(_) => break,
            Ok(ev) => {
                if let Some(css) = style.as_mut() { push_text(css, ev); }
                else if skip == 0 {
                    let mut s = String::new();
                    push_text(&mut s, ev);
                    b.say(&s);
                }
                continue;
            }
        };
        let name = e.local_name().as_ref().to_ascii_lowercase();
        if name == "link" && attr(e, "rel").is_some_and(|r| r.contains("stylesheet")) {
            if let Some(href) = attr(e, "href") {
                let at = resolve(&dir, &href);
                if !styles.sheets.contains_key(&at) {
                    let css = file(&at).map(|x| sheet(&String::from_utf8_lossy(&x))).unwrap_or_default();
                    styles.sheets.insert(at.clone(), css);
                }
                linked.push(at);
            }
        }
        if SKIP.contains(&name.as_str()) {
            if !empty {
                skip += 1;
                if name == "style" { style = Some(String::new()); }
            }
            continue;
        }
        if skip > 0 { continue; }
        // what the sheets and the element itself say: a tag, then a class, then both, then its own words
        let mut rule = Rule::of(&attr(e, "style").unwrap_or_default());
        let classes = attr(e, "class").unwrap_or_default();
        let all = || std::iter::once(&own).chain(linked.iter().rev().filter_map(|s| styles.sheets.get(s)));
        for (tag, class) in classes.split_whitespace().map(|c| (name.as_str(), c)).chain(classes.split_whitespace().map(|c| ("", c))).chain([(name.as_str(), "")]) {
            for s in all() {
                if let Some(x) = s.get(&(tag.to_string(), class.to_string())) { rule = rule.over(*x); }
            }
        }
        match name.as_str() {
            "math" => if !empty && !b.hidden() {
                b.ids.extend(attr(e, "id"));
                b.formula = Some(Formula::new(e));
            },
            "br" => b.line(),
            "hr" => b.rule(),
            "img" | "image" => b.picture(e, &dir, file),
            _ if VOID.contains(&name.as_str()) => {}
            _ => {
                b.start(e, &name, rule);
                if empty { b.end(&name); }
            }
        }
    }
    if let Some(f) = b.formula.as_mut() { f.close(); b.formula_read(); }
    while let Some(o) = b.open.last() {
        let name = o.name.clone();
        b.end(&name);
    }
    b.flush();
    Chapter { blocks: b.blocks, anchors: b.anchors }
}

impl Reader<'_> {
    fn look(&self) -> Look { self.open.last().map(|o| o.look.clone()).unwrap_or_default() }
    fn hidden(&self) -> bool { self.open.last().is_some_and(|o| o.hidden) }
    fn pre(&self) -> bool { self.open.iter().any(|o| o.name == "pre") }

    fn start(&mut self, e: &BytesStart, name: &str, rule: Rule) {
        let block = BLOCKS.contains(&name);
        if block {
            // a paragraph not closed ends where the next piece begins, as HTML has it
            if self.open.last().is_some_and(|o| o.name == "p") { self.end("p"); }
            self.flush();
        }
        let up = self.open.last();
        let mut look = self.look();
        let heading = name.len() == 2 && name.starts_with('h') && name != "hr";
        look.italic = rule.italic.unwrap_or(look.italic || matches!(name, "i" | "em" | "cite" | "dfn" | "var"));
        look.bold = rule.bold.unwrap_or(look.bold || matches!(name, "b" | "strong"));
        look.caps = rule.caps.unwrap_or(look.caps);
        look.raise = rule.raise.unwrap_or(match name { "sup" => 1, "sub" => -1, _ => look.raise });
        look.code |= matches!(name, "code" | "kbd" | "samp" | "tt");
        // a heading is a heading, and a block's letters stand on the line
        if heading { look.bold = false; }
        if block { look.raise = 0; }
        let types = [attr(e, "type").unwrap_or_default(), attr(e, "role").unwrap_or_default()].join(" ");
        let is = |t: &str| types.split_whitespace().any(|w| w == t || w.strip_prefix("doc-") == Some(t));
        if name == "a" {
            if let Some(href) = attr(e, "href") {
                let to = if outside(&href) { href } else if href.starts_with('#') { format!("{}{}", self.path, href) } else { target(&dir_of(self.path), &href) };
                let lower = to.rsplit('#').next().unwrap_or("").to_lowercase();
                let told = is("noteref") || is("backlink");
                let hinted = look.raise > 0 || lower.contains("note") || lower.starts_with("fn") || lower.contains("foot");
                if to.contains('#') && !outside(&to) { self.noteref = Some((to.clone(), self.letters, told, hinted)); }
                look.link = Some(to);
            }
        }
        let align = rule.align.or(match attr(e, "align").as_deref() { Some("center") => Some(Align::Center), Some("right") => Some(Align::Right), _ => None });
        let mut o = Open {
            name: name.to_string(),
            align: if name == "center" { Align::Center } else { align.or(up.map(|u| u.align)).unwrap_or(Align::Start) },
            hidden: rule.hidden || up.is_some_and(|u| u.hidden),
            note: up.is_some_and(|u| u.note) || (name == "aside" && ["footnote", "endnote", "rearnote", "note"].iter().any(|t| is(t))),
            look,
            ids: attr(e, "id").into_iter().chain((name == "a").then(|| attr(e, "name")).flatten()).collect(),
            from: self.blocks.len(),
            list: None,
            marker: None,
            cell: None,
        };
        let int = |k: &str| attr(e, k).and_then(|v| v.trim().parse::<usize>().ok());
        match name {
            "ol" => o.list = Some((attr(e, "type").and_then(|t| t.chars().next()).unwrap_or('1'), int("start").unwrap_or(1))),
            "ul" => o.list = Some(('•', 0)),
            "li" => {
                if let Some((kind, n)) = self.open.iter_mut().rev().find_map(|o| o.list.as_mut()) {
                    if let Some(v) = int("value") { *n = v; }
                    o.marker = Some(mark(*kind, *n));
                    *n += 1;
                }
            }
            "table" => {
                self.tables += 1;
                self.table.push((self.tables, 0, 0));
            }
            "tr" => if let Some(t) = self.table.last_mut() { t.1 += 1; t.2 = 0; },
            "td" | "th" => if let Some(t) = self.table.last_mut() {
                let (cols, rows) = (int("colspan").unwrap_or(1).clamp(1, 100), int("rowspan").unwrap_or(1).clamp(1, 1000));
                o.cell = Some((t.0, t.1.max(1), t.2 + 1, cols, rows, name == "th"));
                t.2 += cols;
            },
            _ => {}
        }
        // an id on a word is its paragraph's
        if !block { self.ids.append(&mut o.ids); }
        self.open.push(o);
    }

    fn end(&mut self, name: &str) {
        let Some(i) = self.open.iter().rposition(|o| o.name == name) else { return };
        // an inline end does not close the block it is in
        if !BLOCKS.contains(&name) && self.open[i + 1..].iter().any(|o| BLOCKS.contains(&o.name.as_str())) { return; }
        if name == "a" { self.close_link(); }
        while self.open.len() > i {
            if BLOCKS.contains(&self.open.last().unwrap().name.as_str()) {
                let empty = self.text.chars().all(|c| c.is_whitespace() || c == '\u{a0}') && self.text.contains('\u{a0}');
                if empty { self.gap = true; }
                self.flush();
            }
            let o = self.open.pop().unwrap();
            if o.name == "table" { self.table.pop(); }
            for id in o.ids { self.anchors.entry(id).or_insert((o.from, self.blocks.len().max(o.from + 1))); }
        }
    }

    /// The link just read: a footnote's number leaves the text for the place it stood; a way back from one leaves nothing.
    fn close_link(&mut self) {
        let Some((to, from, told, hinted)) = self.noteref.take() else { return };
        let Some(at) = byte_at(&self.text, from) else { return };
        let label = self.text[at..].trim().to_string();
        let back = is_back(&label);
        let number = told || is_number(&label) && (hinted || self.runs.iter().any(|r| r.0 >= from && r.1.raise > 0));
        // at a paragraph's head a number is the note's own, leading back
        let first = self.text[..at].trim().is_empty();
        if back || (!first && number && label.chars().count() <= 8) {
            self.text.truncate(at);
            self.letters = from;
            self.runs.retain(|r| r.0 < from);
            self.between.retain(|s| s.to_letter <= from);
            if !back { self.between.push(Span { from, to_letter: from, kind: "n", to: Some(to), label: Some(label.trim_matches(|c| "[](){}".contains(c)).to_string()) }); }
        } else if first && number {
            for r in self.runs.iter_mut().filter(|r| r.0 >= from) { r.1.link = None; r.1.raise = 0; }
        }
    }

    fn say(&mut self, s: &str) {
        if s.is_empty() || self.hidden() { return; }
        let (look, pre) = (self.look(), self.pre());
        if self.runs.last().is_none_or(|r| r.1 != look) { self.runs.push((self.letters, look)); }
        for c in s.chars() {
            let c = if c == '\u{ad}' { continue } else if !pre && matches!(c, ' ' | '\t' | '\n' | '\r' | '\u{c}') { ' ' } else if c == '\r' { continue } else { c };
            if c == ' ' && !pre && (self.text.is_empty() || self.text.ends_with([' ', '\n'])) { continue; }
            self.text.push(c);
            self.letters += c.len_utf16();
        }
    }

    /// The formula just read put among the letters.
    fn formula_read(&mut self) {
        let Some(f) = self.formula.take() else { return };
        if f.text.is_empty() { return; }
        let look = self.look();
        if self.runs.last().is_none_or(|r| r.1 != look) { self.runs.push((self.letters, look)); }
        let from = self.letters;
        self.text.push_str(&f.text);
        self.letters += f.text.encode_utf16().count();
        self.between.push(Span { from, to_letter: self.letters, kind: "f", to: Some(f.markup), label: f.tex });
    }

    fn line(&mut self) {
        if self.hidden() { return; }
        // a line left empty before any words is room above them
        if self.text.is_empty() { self.gap = true; return; }
        if !self.pre() && self.text.ends_with(' ') { self.text.pop(); self.letters -= 1; }
        self.text.push('\n');
        self.letters += 1;
    }

    /// The paragraph being read is one, if it has anything in it.
    fn flush(&mut self) {
        let end = self.text.trim_end_matches([' ', '\n', '\u{a0}']).len();
        self.text.truncate(end);
        let text = std::mem::take(&mut self.text);
        let runs = std::mem::take(&mut self.runs);
        let mut between = std::mem::take(&mut self.between);
        self.letters = 0;
        if text.trim_matches(|c: char| c.is_whitespace()).is_empty() && !between.iter().any(|s| s.kind == "g") { return; }
        let letters = text.encode_utf16().count();
        let mut spans = Vec::new();
        for (kind, of) in [("i", (|l: &Look| l.italic) as fn(&Look) -> bool), ("b", |l| l.bold), ("c", |l| l.caps), ("u", |l| l.raise > 0), ("d", |l| l.raise < 0), ("m", |l| l.code)] {
            for (i, (from, look)) in runs.iter().enumerate() {
                let to = runs.get(i + 1).map_or(letters, |r| r.0).min(letters);
                if !of(look) || *from >= to { continue; }
                match spans.last_mut() {
                    Some(Span { to_letter, kind: k, .. }) if *k == kind && *to_letter == *from => *to_letter = to,
                    _ => spans.push(Span { from: *from, to_letter: to, kind, to: None, label: None }),
                }
            }
        }
        for (i, (from, look)) in runs.iter().enumerate() {
            let to = runs.get(i + 1).map_or(letters, |r| r.0).min(letters);
            let Some(link) = &look.link else { continue };
            if *from >= to { continue; }
            match spans.last_mut() {
                Some(Span { to_letter, kind: "a", to: Some(t), .. }) if *to_letter == *from && t == link => *to_letter = to,
                _ => spans.push(Span { from: *from, to_letter: to, kind: "a", to: Some(link.clone()), label: None }),
            }
        }
        for s in &mut between { s.from = s.from.min(letters); s.to_letter = s.to_letter.min(letters); }
        spans.append(&mut between);
        spans.sort_by_key(|s| s.from);
        self.put(Block { kind: "p", text, spans, ..Block::default() });
    }

    /// A paragraph put down, as what it is in says of it.
    fn put(&mut self, mut b: Block) {
        let at = self.blocks.len();
        for id in self.ids.drain(..) { self.anchors.entry(id).or_insert((at, at + 1)); }
        b.gap = std::mem::take(&mut self.gap) && at > 0;
        let lists = self.open.iter().filter(|o| o.name == "ol" || o.name == "ul").count();
        b.quote = self.open.iter().filter(|o| o.name == "blockquote").count();
        if let Some(o) = self.open.last() {
            b.note = o.note;
            b.align = match o.align { Align::Center => Some("c"), Align::Right => Some("r"), Align::Start => None };
        }
        // the nearest thing around it that says what it is; a picture and a rule are what they are, wherever they stand
        for o in self.open.iter_mut().rev() {
            let own = b.kind == "p";
            match o.name.as_str() {
                "h1" | "h2" | "h3" | "h4" | "h5" | "h6" if own => { b.kind = "h"; b.level = o.name[1..].parse().unwrap_or(1); }
                "pre" if own => b.kind = "pre",
                "figcaption" | "caption" if own => b.kind = "cap",
                "dt" if own => b.kind = "dt",
                "dd" if own => b.kind = "dd",
                "li" if own => { b.kind = "li"; b.level = lists; b.marker = o.marker.take(); }
                "td" | "th" => { if own { b.kind = "td"; } b.cell = o.cell; break; }
                "table" => break,
                _ => {}
            }
        }
        self.blocks.push(b);
    }

    fn rule(&mut self) {
        if self.hidden() { return; }
        self.flush();
        self.put(Block { kind: "hr", ..Block::default() });
    }

    fn picture(&mut self, e: &BytesStart, dir: &str, file: &mut dyn FnMut(&str) -> Option<Vec<u8>>) {
        if self.hidden() { return; }
        // `<img src>`, and the `<image href>` of a drawing around one
        let Some(href) = attr(e, "src").or_else(|| attr(e, "href")) else { return };
        if href.starts_with("data:") { return; }
        let src = resolve(dir, &href);
        let Some(bytes) = file(&src) else { return };
        let (w, h) = size(&bytes).unwrap_or((0, 0));
        self.ids.extend(attr(e, "id"));
        // one no taller than a few lines, among words, is a sign in the line
        if h > 0 && h <= 60 && !self.text.is_empty() {
            self.between.push(Span { from: self.letters, to_letter: self.letters, kind: "g", to: Some(src), label: Some(format!("{w}x{h}")) });
            return;
        }
        self.flush();
        let alt = attr(e, "alt").unwrap_or_default().split_whitespace().collect::<Vec<_>>().join(" ");
        self.put(Block { kind: "img", src: Some(src), w, h, marker: (!alt.is_empty()).then_some(alt), ..Block::default() });
    }
}

/// The byte at which the letter `n` (UTF-16) begins.
fn byte_at(s: &str, n: usize) -> Option<usize> {
    let mut at = 0;
    for (i, c) in s.char_indices() {
        if at >= n { return Some(i); }
        at += c.len_utf16();
    }
    (at >= n).then_some(s.len())
}

/// A list item's mark: a bullet, a number, a letter or a roman numeral.
fn mark(kind: char, n: usize) -> String {
    let letters = |mut n: usize| {
        let mut s = Vec::new();
        while n > 0 { n -= 1; s.push((b'a' + (n % 26) as u8) as char); n /= 26; }
        s.iter().rev().collect::<String>()
    };
    let roman = |mut n: usize| {
        let mut s = String::new();
        for (v, r) in [(1000, "m"), (900, "cm"), (500, "d"), (400, "cd"), (100, "c"), (90, "xc"), (50, "l"), (40, "xl"), (10, "x"), (9, "ix"), (5, "v"), (4, "iv"), (1, "i")] {
            while n >= v { s.push_str(r); n -= v; }
        }
        s
    };
    match kind {
        '•' => "•".into(),
        'a' => format!("{}.", letters(n)),
        'A' => format!("{}.", letters(n).to_uppercase()),
        'i' => format!("{}.", roman(n)),
        'I' => format!("{}.", roman(n).to_uppercase()),
        _ => format!("{n}."),
    }
}

/// A picture's width and height from its first bytes, so its room is kept before it is drawn: PNG, GIF, JPEG, WebP, and an SVG's own word.
fn size(b: &[u8]) -> Option<(usize, usize)> {
    let be = |i: usize, n: usize| b.get(i..i + n).map(|x| x.iter().fold(0usize, |a, v| a << 8 | *v as usize));
    let le = |i: usize, n: usize| b.get(i..i + n).map(|x| x.iter().rev().fold(0usize, |a, v| a << 8 | *v as usize));
    if b.starts_with(b"\x89PNG") { return Some((be(16, 4)?, be(20, 4)?)); }
    if b.starts_with(b"GIF8") { return Some((le(6, 2)?, le(8, 2)?)); }
    if b.starts_with(b"\xff\xd8") {
        let mut i = 2;
        while let Some(0xff) = b.get(i) {
            let m = *b.get(i + 1)?;
            if m == 0xff { i += 1; continue; }
            if matches!(m, 0xc0..=0xc3 | 0xc5..=0xc7 | 0xc9..=0xcb | 0xcd..=0xcf) { return Some((be(i + 7, 2)?, be(i + 5, 2)?)); }
            i += 2 + be(i + 2, 2)?;
        }
        return None;
    }
    if b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP") {
        return match b.get(12..16)? {
            b"VP8X" => Some((le(24, 3)? + 1, le(27, 3)? + 1)),
            b"VP8L" => { let v = le(21, 4)?; Some(((v & 0x3fff) + 1, (v >> 14 & 0x3fff) + 1)) }
            _ => Some((le(26, 2)? & 0x3fff, le(28, 2)? & 0x3fff)),
        };
    }
    let text = std::str::from_utf8(b.get(..2048.min(b.len()))?).ok().or_else(|| std::str::from_utf8(b).ok())?;
    if !text.contains("<svg") { return None; }
    let mut r = reader(text);
    loop {
        match r.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) if e.local_name().as_ref() == "svg" => {
                let px = |k: &str| attr(&e, k).and_then(|v| v.trim().trim_end_matches("px").parse::<f64>().ok());
                if let (Some(w), Some(h)) = (px("width"), px("height")) { return Some((w.round() as usize, h.round() as usize)); }
                let v: Vec<f64> = attr(&e, "viewBox")?.split([' ', ',']).filter_map(|x| x.parse().ok()).collect();
                return (v.len() == 4).then(|| (v[2].round() as usize, v[3].round() as usize));
            }
            Ok(Event::Eof) | Err(_) => return None,
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chapter(body: &str, css: &str) -> Chapter {
        let css = css.to_string();
        read(&format!(r#"<html><head><title>no</title><link rel="stylesheet" href="s.css"/></head><body>{body}</body></html>"#), "t/a.xhtml", &mut Styles::default(), &mut |p| {
            (p == "t/s.css").then(|| css.clone().into_bytes())
        })
    }
    fn texts(c: &Chapter) -> Vec<&str> { c.blocks.iter().map(|b| b.text.as_str()).collect() }
    fn spans(b: &Block) -> Vec<(usize, usize, &str)> { b.spans.iter().map(|s| (s.from, s.to_letter, s.kind)).collect() }

    #[test]
    fn a_paragraph_is_what_stands_on_its_own() {
        let c = chapter("loose <div>one<p>two\n  three</p>four</div><p>five<p>six<table><tr><td>a</td><th colspan='2'>b</th></tr><tr><td>c</td></tr></table>", "");
        assert_eq!(texts(&c), ["loose", "one", "two three", "four", "five", "six", "a", "b", "c"]);
        assert_eq!(c.blocks[7].cell, Some((1, 1, 2, 2, 1, true)));
        assert_eq!(c.blocks[8].cell, Some((1, 2, 1, 1, 1, false)));
    }

    #[test]
    fn letters_are_counted_as_the_renderer_counts() {
        let c = chapter("<p>a 𝕏 <i>b</i>&nbsp;c&hellip; R&D</p>", "");
        assert_eq!(texts(&c), ["a 𝕏 b\u{a0}c… R&D"]);
        assert_eq!(spans(&c.blocks[0]), [(5, 6, "i")]);
    }

    #[test]
    fn verse_keeps_its_lines_and_an_empty_one_is_room() {
        let c = chapter("<p>one<br/>  two <br/></p><p>&#160;</p><p>three</p><p><br/></p><p>four</p>", "");
        assert_eq!(texts(&c), ["one\ntwo", "three", "four"]);
        assert_eq!(c.blocks.iter().map(|b| b.gap).collect::<Vec<_>>(), [false, true, true]);
    }

    #[test]
    fn a_style_sheet_says_what_means_something() {
        let css = "@import 'x'; /* i { } */ .it, span.x { font-style: italic } @media print { .it { font-style: normal } } p.c { text-align:center !important; color: red } .sc{font-variant:small-caps} .no { display: none } div p.deep { font-weight: bold }";
        let c = chapter("<p class='c'>a <span class='it'>b</span> <span class='sc'>c</span><span class='no'>d</span></p><p class='deep'>e <b style='font-weight: normal'>f</b></p>", css);
        assert_eq!(texts(&c), ["a b c", "e f"]);
        assert_eq!(c.blocks[0].align, Some("c"));
        assert_eq!(spans(&c.blocks[0]), [(2, 3, "i"), (4, 5, "c")]);
        assert!(c.blocks[1].spans.is_empty());
    }

    #[test]
    fn a_footnote_s_number_leaves_the_text_and_its_own_number_stays() {
        let c = chapter("<p>word<a href='#n1'><sup>1</sup></a>, more<sup><a href='b.xhtml#x'>[2]</a></sup>. See <a href='b.xhtml#p'>3</a>.</p><p id='n1'><a href='#r1'><sup>1</sup></a> the note <a href='#r1'>↩</a></p>", "");
        assert_eq!(texts(&c), ["word, more. See 3.", "1 the note"]);
        assert_eq!(spans(&c.blocks[0]), [(4, 4, "n"), (10, 10, "n"), (16, 17, "a")]);
        assert_eq!(c.blocks[0].spans[0].to.as_deref(), Some("t/a.xhtml#n1"));
        assert_eq!((c.blocks[0].spans[1].to.as_deref(), c.blocks[0].spans[1].label.as_deref()), (Some("t/b.xhtml#x"), Some("2")));
        assert!(c.blocks[1].spans.is_empty());
        assert_eq!(c.anchors["n1"], (1, 2));
    }

    #[test]
    fn a_list_s_marks_and_what_follows_in_an_item() {
        let c = chapter("<ol start='3'><li><p>a</p><p>b</p></li><li>c<ul><li>d</li></ul></li></ol><ol type='i'><li>e</li><li value='9'>f</li></ol>", "");
        assert_eq!(c.blocks.iter().map(|b| (b.text.as_str(), b.level, b.marker.as_deref())).collect::<Vec<_>>(), [("a", 1, Some("3.")), ("b", 1, None), ("c", 1, Some("4.")), ("d", 2, Some("•")), ("e", 1, Some("i.")), ("f", 1, Some("ix."))]);
    }

    #[test]
    fn a_formula_is_its_tokens_letters_and_its_markup() {
        let c = chapter("<p>so <m:math xmlns:m='x' onclick='no()'><m:semantics>\n <m:mrow><m:mi> x </m:mi><m:mo>&#x2062;</m:mo><m:msup class='a'><m:mi mathvariant='bold'>y</m:mi><m:mn>2</m:mn></m:msup></m:mrow><m:annotation encoding='application/x-tex'>x\n y^2</m:annotation><m:annotation-xml><m:ci>q</m:ci></m:annotation-xml></m:semantics></m:math> is <i>it</i>.</p>", "");
        assert_eq!(texts(&c), ["so xy2 is it."]);
        assert_eq!(spans(&c.blocks[0]), [(3, 6, "f"), (10, 12, "i")]);
        let f = &c.blocks[0].spans[0];
        assert_eq!(f.label.as_deref(), Some("x y^2"));
        assert_eq!(f.to.as_deref(), Some(r#"<math><mrow><mi>x</mi><mo></mo><msup><mi mathvariant="bold">y</mi><mn>2</mn></msup></mrow></math>"#));
    }

    #[test]
    fn a_formula_s_fences_and_what_should_not_be_in_one() {
        let of = |s: &str| { let c = chapter(&format!("<p>{s}</p>"), ""); (c.blocks[0].text.clone(), c.blocks[0].spans[0].to.clone().unwrap()) };
        let is = |s: &str, text: &str, markup: &str| assert_eq!(of(s), (text.to_string(), markup.to_string()));
        is("<math><mfenced open='['><mi>a</mi><mi>b</mi></mfenced></math>", "[a,b)", "<math><mrow><mo>[</mo><mi>a</mi><mo>,</mo><mi>b</mi><mo>)</mo></mrow></math>");
        // loose letters, an element of none of it, a script, one never closed
        is("<math display='block'>a &lt; <foo><mi>b<span>c</span></mi></foo><script>x()</script><mrow><mn>1</mn></math>", "a <bc1", r#"<math display="block"><mtext>a &lt;</mtext><mi>bc</mi><mrow><mn>1</mn></mrow></math>"#);
        is("<math alttext='a sum'><mspace width='1em'/></math>", "a sum", r#"<math><mspace width="1em"></mspace><mtext>a sum</mtext></math>"#);
        assert_eq!(texts(&chapter("<p>a <math><mi>b</mi></math></p><p>c</p>", "")), ["a b", "c"]);
        assert_eq!(texts(&chapter("<p>a<math/> b <math><mi>c", "")), ["a b c"]);
    }

    #[test]
    fn a_tag_closed_wrong_loses_no_words() {
        let c = chapter("<p>a <i>b</p><p>c</i> d</p></div><p>e & f</p><p>h</p>", "");
        assert_eq!(texts(&c).join("|").replace(' ', ""), "ab|cd|e&f|h");
    }
}
