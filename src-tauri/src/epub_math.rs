//! A formula of a chapter (MathML), kept to be drawn (FORMAT.md §1, a place
//! in an EPUB). WebKit draws MathML itself, so what goes to the page is the
//! book's own markup with everything left out that is not how it looks: a
//! short list of elements and attributes, nothing that runs or loads. The
//! *letters* of a formula are what its tokens hold, white space at their ends
//! dropped, and the page has exactly those in its text nodes, so a place in a
//! formula is counted as any other. The operators that are not seen (a
//! function applied, a product not written) are no letters.

use crate::epub::{attr, push_text};
use quick_xml::events::{BytesStart, Event};

/// What holds others.
const ROWS: &[&str] = &[
    "mrow", "mstyle", "mpadded", "mphantom", "merror", "mfrac", "msqrt", "mroot", "msub", "msup", "msubsup", "munder", "mover", "munderover", "mmultiscripts", "mprescripts", "mtable", "mtr",
    "mtd", "mspace", "none",
];
/// What holds letters.
const TOKENS: &[&str] = &["mi", "mn", "mo", "mtext", "ms"];
/// What is said beside a formula and not in it.
const ASIDE: &[&str] = &["annotation", "annotation-xml", "script", "style"];
const ATTRS: &[&str] = &[
    "mathvariant", "stretchy", "fence", "separator", "form", "largeop", "movablelimits", "symmetric", "lspace", "rspace", "minsize", "maxsize", "accent", "accentunder", "linethickness", "displaystyle",
    "scriptlevel", "columnalign", "rowalign", "columnspan", "rowspan", "width", "height", "depth", "voffset", "dir",
];

pub struct Formula {
    /// The markup to draw, and its letters.
    pub markup: String,
    pub text: String,
    /// Its TeX, when the book has that beside it.
    pub tex: Option<String>,
    /// What is open: the book's name for it, what is written at its end, and the separators of an `mfenced`.
    open: Vec<(String, String, Option<Fence>)>,
    token: Option<String>,
    /// Letters outside any token, which a book should not have and some do.
    loose: String,
    aside: usize,
    said: Option<String>,
    alt: Option<String>,
}

struct Fence { separators: Vec<char>, held: usize }

fn escape(s: &str) -> String { s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;") }
/// A token's letters: its white space as one space, none at its ends, what is not seen left out.
fn letters(s: &str) -> String {
    let seen: String = s.chars().filter(|c| !matches!(c, '\u{2061}'..='\u{2064}' | '\u{ad}' | '\u{200b}' | '\u{feff}')).collect();
    seen.split([' ', '\t', '\n', '\r']).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ")
}

impl Formula {
    pub fn new(e: &BytesStart) -> Formula {
        let block = attr(e, "display").as_deref() == Some("block") || attr(e, "mode").as_deref() == Some("display");
        let markup = format!("<math{}>", if block { r#" display="block""# } else { "" });
        Formula { markup, text: String::new(), tex: None, open: Vec::new(), token: None, loose: String::new(), aside: 0, said: None, alt: attr(e, "alttext") }
    }

    /// One thing inside `<math>` read; true at its end.
    pub fn take(&mut self, ev: &Event) -> bool {
        match ev {
            Event::Start(e) => self.start(e, false),
            Event::Empty(e) => self.start(e, true),
            Event::End(e) => {
                let name = e.local_name().as_ref().to_ascii_lowercase();
                if name == "math" { self.close(); return true; }
                self.end(&name);
            }
            ev => {
                let into = if self.aside > 0 { self.said.as_mut() } else { self.token.as_mut().or(Some(&mut self.loose)) };
                if let Some(into) = into { push_text(into, ev); }
            }
        }
        false
    }

    fn start(&mut self, e: &BytesStart, empty: bool) {
        let name = e.local_name().as_ref().to_ascii_lowercase();
        if self.aside > 0 || ASIDE.contains(&name.as_str()) {
            if empty { return; }
            self.aside += 1;
            if name == "annotation" && self.tex.is_none() && attr(e, "encoding").is_some_and(|x| x.to_ascii_lowercase().contains("tex")) { self.said = Some(String::new()); }
            return;
        }
        // (a span or a break in a token's text is nothing of its own)
        if self.token.is_some() { return; }
        self.stray();
        let token = TOKENS.contains(&name.as_str());
        let fenced = name == "mfenced";
        if !token && !fenced && !ROWS.contains(&name.as_str()) && name != "menclose" && name != "mlabeledtr" { return; }
        self.between();
        let tag = match name.as_str() { "mfenced" | "menclose" => "mrow", "mlabeledtr" => "mtr", n => n };
        self.markup.push('<');
        self.markup.push_str(tag);
        for k in ATTRS {
            if let Some(v) = attr(e, k) { self.markup.push_str(&format!(r#" {k}="{}""#, escape(&v))); }
        }
        self.markup.push('>');
        let mut end = format!("</{tag}>");
        let mut fence = None;
        if fenced {
            let of = |k: &str, or: &str| attr(e, k).unwrap_or(or.to_string());
            self.sign(&of("open", "("));
            end = format!("\u{0}{}\u{0}{end}", of("close", ")"));
            fence = Some(Fence { separators: of("separators", ",").chars().filter(|c| !c.is_whitespace()).collect(), held: 0 });
        }
        if token { self.token = Some(String::new()); }
        self.open.push((name.clone(), end, fence));
        if empty { self.end(&name); }
    }

    fn end(&mut self, name: &str) {
        if self.aside > 0 {
            self.aside -= 1;
            if let (0, Some(tex)) = (self.aside, self.said.take()) {
                let tex = tex.split_whitespace().collect::<Vec<_>>().join(" ");
                if !tex.is_empty() { self.tex = Some(tex); }
            }
            return;
        }
        let Some(i) = self.open.iter().rposition(|o| o.0 == name) else { return };
        while self.open.len() > i { self.shut(); }
    }

    fn shut(&mut self) {
        self.stray();
        if let Some(t) = self.token.take() { self.put(&letters(&t)); }
        let Some((_, end, _)) = self.open.pop() else { return };
        // the closing sign of an `mfenced` is a letter before its end
        match end.strip_prefix('\u{0}').and_then(|r| r.split_once('\u{0}')) {
            Some((sign, tag)) => { self.sign(sign); self.markup.push_str(tag); }
            None => self.markup.push_str(&end),
        }
    }

    /// What an `mfenced` has between two of its children.
    fn between(&mut self) {
        let Some((_, _, Some(f))) = self.open.last_mut() else { return };
        let sep = (f.held > 0).then(|| f.separators.get(f.held - 1).or(f.separators.last()).copied()).flatten();
        f.held += 1;
        if let Some(c) = sep { self.sign(&c.to_string()); }
    }

    fn sign(&mut self, s: &str) {
        let s = letters(s);
        if s.is_empty() { return; }
        self.markup.push_str("<mo>");
        self.put(&s);
        self.markup.push_str("</mo>");
    }

    fn put(&mut self, s: &str) {
        self.markup.push_str(&escape(s));
        self.text.push_str(s);
    }

    fn stray(&mut self) {
        let s = letters(&std::mem::take(&mut self.loose));
        if s.is_empty() { return; }
        self.between();
        self.markup.push_str("<mtext>");
        self.put(&s);
        self.markup.push_str("</mtext>");
    }

    /// The formula over, whatever is still open in it closed; one with no letters is what the book says it is.
    pub fn close(&mut self) {
        while !self.open.is_empty() { self.shut(); }
        if let (true, Some(alt)) = (self.text.is_empty(), self.alt.take()) { self.loose = alt; }
        self.stray();
        self.markup.push_str("</math>");
    }
}
