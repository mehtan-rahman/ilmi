//! A book in EPUB read on this side. An `.epub` is a zip: `META-INF/
//! container.xml` names the OPF package file, whose `<manifest>` lists the
//! files and whose `<spine>` gives the reading order; the contents come from
//! the navigation document (`<nav epub:type="toc">`) in EPUB 3 or `toc.ncx`
//! in EPUB 2, the title and creators from `<dc:title>` / `<dc:creator>`.
//!
//! The file is kept whole and never written (milestone 99). It is read once
//! into plain data and held while it is read: each document of the spine, a
//! *chapter*, as its *paragraphs* (`epub_text.rs`), so the contents, the
//! links, a search and a place in the book (`chapter:paragraph:letter`,
//! FORMAT.md §3) all speak of the same thing. The XML is read with
//! `quick-xml` leniently: a document that stops parsing yields what was read
//! before the error.

use crate::epub_text::{self, Block, Styles};
use base64::Engine as _;
use quick_xml::events::{BytesStart, Event};
use quick_xml::{Reader, XmlVersion};
use serde::Serialize;
use std::collections::HashMap;
use std::io::Read;
use std::path::Path;
use std::sync::{Arc, Mutex};

/// What is said of a book as it is added: read from the file it is dropped from.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct About {
    /// `<dc:title>`, or `""`.
    pub title: String,
    /// Every `<dc:creator>`, in order.
    pub creators: Vec<String>,
    pub words: usize,
    /// The cover picture's bytes in base64: the shelf's (milestone 98).
    pub cover: Option<String>,
}

/// A book as its reader opens it: everything but the text.
#[derive(Serialize, Debug, PartialEq, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Outline {
    pub title: String,
    pub creators: Vec<String>,
    /// `<dc:language>`, or `""`.
    pub language: String,
    /// Read from right to left: most of its letters are of such a script, whatever its metadata says.
    pub rtl: bool,
    /// What it is laid out in, in order.
    pub parts: Vec<Part>,
    /// The contents, or with none the chapters' first headings.
    pub toc: Vec<TocEntry>,
    pub words: usize,
    /// The name of the picture that is its cover, in the file.
    pub cover: Option<String>,
}

/// A run of a chapter's paragraphs that begins a page: a chapter (a document of the spine), cut where the contents say
/// another begins in it, and a very long one again so that none is slow to open.
#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct Part {
    /// The chapter, and its first paragraph, each from 1.
    pub chapter: usize,
    pub paragraph: usize,
    /// How many letters its paragraphs have, in UTF-16, as the renderer counts.
    pub letters: usize,
}

#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct TocEntry {
    pub title: String,
    /// How deep it is nested, from 0.
    pub depth: usize,
    /// Where it points: a chapter and a paragraph, each from 1.
    pub chapter: usize,
    pub paragraph: usize,
    /// How many of the book's letters stand before it.
    pub before: usize,
}

#[derive(Debug)]
/// A book read: its outline, and its text a chapter at a time.
pub struct Book {
    pub outline: Outline,
    pub chapters: Vec<Vec<Block>>,
}

impl Book {
    /// The paragraphs of a part, from 0.
    pub fn part(&self, n: usize) -> Option<&[Block]> {
        let p = self.outline.parts.get(n)?;
        let blocks = &self.chapters[p.chapter - 1];
        let end = self.outline.parts.get(n + 1).filter(|x| x.chapter == p.chapter).map_or(blocks.len(), |x| x.paragraph - 1);
        Some(&blocks[p.paragraph - 1..end])
    }
}

/// Where some words are: the paragraph's place, the letters from and to in UTF-16, and what stands about them.
#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct Found {
    pub chapter: usize,
    pub paragraph: usize,
    pub from: usize,
    pub to: usize,
    pub before: String,
    pub text: String,
    pub after: String,
}

/// The first of them, and how many there are.
#[derive(Serialize, Debug, PartialEq, Clone, Default)]
pub struct Hits { pub found: Vec<Found>, pub all: usize }

/// A text as it is looked through, and at each of its bytes where the letter it came from stands (in the text's own
/// bytes): small letters, one kind of quote and of space; in Arabic the marks over letters and the tatweel left out,
/// the forms of alef one letter, and a final yeh with or without its dots.
fn folded(text: &str) -> (String, Vec<usize>) {
    let mut out = String::with_capacity(text.len());
    let mut at = Vec::with_capacity(text.len() + 1);
    for (i, c) in text.char_indices() {
        let mut put = |c: char| { out.push(c); at.resize(out.len(), i); };
        match c {
            '\u{64B}'..='\u{655}' | '\u{670}' | '\u{640}' | '\u{AD}' => {}
            'أ' | 'إ' | 'آ' | 'ٱ' => put('ا'),
            'ى' => put('ي'),
            '’' | '‘' => put('\''),
            '“' | '”' => put('"'),
            c if c.is_whitespace() => put(' '),
            c => c.to_lowercase().for_each(put),
        }
    }
    at.push(text.len());
    (out, at)
}

/// How much is shown on either side of what was found, in letters.
const BEFORE: usize = 44;
const AFTER: usize = 70;

impl Book {
    /// Every place the words are, the first `most` told.
    pub fn find(&self, words: &str, most: usize) -> Hits {
        let q = folded(words.trim()).0;
        let mut hits = Hits::default();
        if q.is_empty() { return hits; }
        for (c, blocks) in self.chapters.iter().enumerate() {
            for (p, b) in blocks.iter().enumerate() {
                let (s, at) = folded(&b.text);
                let mut from = 0;
                while let Some(i) = s[from..].find(&q) {
                    let (i, end) = (from + i, from + i + q.len());
                    from = end;
                    hits.all += 1;
                    if hits.found.len() >= most { continue; }
                    let (a, z) = (at[i], at[end]);
                    hits.found.push(Found {
                        chapter: c + 1,
                        paragraph: p + 1,
                        from: utf16(&b.text[..a]),
                        to: utf16(&b.text[..z]),
                        before: tail(&b.text[..a]),
                        text: b.text[a..z].to_string(),
                        after: head(&b.text[z..]),
                    });
                }
            }
        }
        hits
    }
}

fn utf16(s: &str) -> usize { s.encode_utf16().count() }

/// The end of a text, from a word's start, `…` before it when it was cut.
fn tail(s: &str) -> String {
    let Some((i, _)) = s.char_indices().rev().nth(BEFORE) else { return s.into() };
    let cut = &s[i..];
    format!("…{}", cut.find(char::is_whitespace).map_or(cut, |w| cut[w..].trim_start()))
}

fn head(s: &str) -> String {
    let Some((i, _)) = s.char_indices().nth(AFTER) else { return s.into() };
    let cut = &s[..i];
    format!("{}…", cut.rfind(char::is_whitespace).map_or(cut, |w| cut[..w].trim_end()))
}

/// A `<manifest>` item.
struct Item {
    id: String,
    href: String,
    media: String,
    properties: String,
}

/// What the package file says.
#[derive(Default)]
struct Package {
    title: String,
    creators: Vec<String>,
    language: String,
    items: Vec<Item>,
    /// `idref`s, in order.
    spine: Vec<String>,
    /// The spine's `toc` attribute: the NCX item's id, in EPUB 2.
    toc: Option<String>,
    /// `<meta name="cover">`: the cover's item id, in EPUB 2.
    cover: Option<String>,
}

type Zip = zip::ZipArchive<std::fs::File>;

const NCX: &str = "application/x-dtbncx+xml";

/// The zip, its package file read, and the directory that file is in.
fn open(path: &Path) -> Result<(Zip, Package, String), String> {
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipArchive::new(file).map_err(|e| format!("not a zip: {}", e))?;
    let container = entry(&mut zip, "META-INF/container.xml").ok_or_else(|| "no container in the book".to_string())?;
    let opf_path = rootfile(&container).ok_or_else(|| "no package in the book".to_string())?;
    let opf = entry(&mut zip, &opf_path).ok_or_else(|| "no package in the book".to_string())?;
    Ok((zip, package(&opf), dir_of(&opf_path)))
}

/// What is said of the book at `path` as it is added.
pub fn about(path: &Path) -> Result<About, String> {
    let book = read_book(path)?;
    let o = book.outline;
    let cover = o.cover.and_then(|name| picture(path, &name).ok()).map(|b| base64::engine::general_purpose::STANDARD.encode(b));
    Ok(About { title: o.title, creators: o.creators, words: o.words, cover })
}

/// The book at `path`, read.
pub fn read_book(path: &Path) -> Result<Book, String> {
    let (mut zip, pkg, dir) = open(path)?;
    let by_id: HashMap<&str, &Item> = pkg.items.iter().map(|i| (i.id.as_str(), i)).collect();
    if entry(&mut zip, "META-INF/encryption.xml").is_some_and(|x| locked(&x)) {
        return Err("the book is locked by its seller".into());
    }

    let mut styles = Styles::default();
    let mut read = Vec::new();
    // where each document is among the chapters, by its zip path
    let mut at: HashMap<String, usize> = HashMap::new();
    for idref in &pkg.spine {
        let Some(item) = by_id.get(idref.as_str()) else { continue };
        if !is_xhtml(item) {
            continue;
        }
        let path = resolve(&dir, &item.href);
        let Some(html) = entry(&mut zip, &path) else { continue };
        let chapter = epub_text::read(&html, &path, &mut styles, &mut |p| bytes(&mut zip, p));
        at.entry(path).or_insert(read.len());
        read.push(chapter);
    }
    if read.iter().all(|c| c.blocks.is_empty()) {
        return Err("no text in the book".into());
    }

    // a link's target, `<zip path>#<id>`, as a place: the chapter from 1, and the paragraphs it is, from 1
    let place = |target: &str| -> Option<(usize, usize, usize)> {
        let (path, id) = target.split_once('#').unwrap_or((target, ""));
        let c = *at.get(path)?;
        let last = read[c].blocks.len().max(1);
        let (from, to) = read[c].anchors.get(id).copied().unwrap_or((0, 1));
        let from = from.min(last - 1);
        Some((c + 1, from + 1, to.clamp(from + 1, last)))
    };

    // the contents: the nav document first, the NCX when there is none or it names nothing
    let mut entries = pkg.items.iter().find(|i| has_property(i, "nav")).map(|nav| read_toc(&mut zip, &dir, nav, nav_toc)).unwrap_or_default();
    if entries.is_empty() {
        let ncx = pkg.toc.as_deref().and_then(|id| by_id.get(id).copied()).or_else(|| pkg.items.iter().find(|i| i.media == NCX));
        entries = ncx.map(|ncx| read_toc(&mut zip, &dir, ncx, ncx_toc)).unwrap_or_default();
    }
    let mut toc: Vec<TocEntry> = entries
        .into_iter()
        .filter_map(|(target, title, depth)| place(&target).map(|(chapter, paragraph, _)| TocEntry { title, depth, chapter, paragraph, before: 0 }))
        .collect();
    if toc.is_empty() {
        let heading = |c: usize| read[c].blocks.iter().find(|b| b.kind == "h").map(|b| b.text.replace('\n', " "));
        toc = (0..read.len()).filter_map(|c| heading(c).map(|title| TocEntry { title, depth: 0, chapter: c + 1, paragraph: 1, before: 0 })).collect();
    }
    let letters = |c: usize, to: usize| read[c].blocks.iter().take(to).map(Block::letters).sum::<usize>();
    for t in &mut toc { t.before = (0..t.chapter - 1).map(|c| letters(c, usize::MAX)).sum::<usize>() + letters(t.chapter - 1, t.paragraph - 1); }
    let parts = parts(&read, &toc);
    let mut chapters: Vec<Vec<Block>> = read.iter().map(|c| c.blocks.clone()).collect();
    for b in chapters.iter_mut().flatten() {
        // a link to nowhere in the book is only its words
        b.spans.retain_mut(|s| match (s.kind, &s.to) {
            ("a" | "n", Some(t)) if !epub_text::outside(t) => match place(t) {
                Some((c, p, to)) => {
                    s.to = Some(if s.kind == "n" && to > p { format!("{c}:{p}-{to}") } else { format!("{c}:{p}") });
                    true
                }
                None => false,
            },
            _ => true,
        });
    }
    let (mut rtl, mut ltr, mut words) = (0usize, 0usize, 0usize);
    for b in chapters.iter().flatten() {
        words += b.text.split_whitespace().count();
        for c in b.text.chars().filter(|c| c.is_alphabetic()) {
            if is_rtl(c) { rtl += 1 } else { ltr += 1 }
        }
    }
    let cover = cover_item(&pkg).map(|i| resolve(&dir, &i.href));
    Ok(Book { outline: Outline { title: pkg.title, creators: pkg.creators, language: pkg.language, rtl: rtl > ltr, parts, toc, words, cover }, chapters })
}

/// A part longer than this is cut again, at the first heading past half of it, or where it reaches it.
const LONG: usize = 90_000;

/// The parts a book is laid out in. An entry of the contents inside a chapter begins one when it is no deeper than the
/// ones that begin a chapter: a section of a chapter stays on its page.
fn parts(read: &[epub_text::Chapter], toc: &[TocEntry]) -> Vec<Part> {
    let depth = toc.iter().filter(|t| t.paragraph == 1).map(|t| t.depth).max().unwrap_or(0);
    let mut out: Vec<Part> = Vec::new();
    for (c, chapter) in read.iter().enumerate() {
        let mut now = Part { chapter: c + 1, paragraph: 1, letters: 0 };
        for (i, b) in chapter.blocks.iter().enumerate() {
            let begins = toc.iter().any(|t| t.chapter == c + 1 && t.paragraph == i + 1 && t.depth <= depth);
            if i > 0 && (begins || now.letters >= LONG || (now.letters >= LONG / 2 && b.kind == "h" && chapter.blocks[i - 1].kind != "h" && long_from(chapter, now.paragraph))) {
                out.push(std::mem::replace(&mut now, Part { chapter: c + 1, paragraph: i + 1, letters: 0 }));
            }
            now.letters += b.letters();
        }
        if !chapter.blocks.is_empty() { out.push(now); }
    }
    out
}

/// Whether a chapter is long from its paragraph `from` on.
fn long_from(c: &epub_text::Chapter, from: usize) -> bool {
    let mut n = 0;
    c.blocks[from - 1..].iter().any(|b| { n += b.letters(); n > LONG })
}

/// Hebrew, Arabic, Syriac, Thaana, N'Ko and their presentation forms.
fn is_rtl(c: char) -> bool {
    matches!(c as u32, 0x0590..=0x08FF | 0xFB1D..=0xFDFF | 0xFE70..=0xFEFF)
}

/// A picture of the book at `path`, by its zip path.
pub fn picture(path: &Path, name: &str) -> Result<Vec<u8>, String> {
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipArchive::new(file).map_err(|e| format!("not a zip: {}", e))?;
    bytes(&mut zip, name).ok_or_else(|| format!("{name}: not in the book"))
}

/// The books being read, the latest first: a few, each read from its file once.
#[derive(Default)]
pub struct Books(Mutex<Vec<(String, Arc<Book>)>>);
const HELD: usize = 3;

impl Books {
    /// The book whose file is named `hash`, read from `file` when it is not held.
    pub fn get(&self, hash: &str, file: impl FnOnce() -> Result<std::path::PathBuf, String>) -> Result<Arc<Book>, String> {
        let mut held = self.0.lock().unwrap();
        if let Some(i) = held.iter().position(|(h, _)| h == hash) {
            let hit = held.remove(i);
            held.insert(0, hit);
        } else {
            let book = Arc::new(read_book(&file()?)?);
            held.insert(0, (hash.to_string(), book));
            held.truncate(HELD);
        }
        Ok(held[0].1.clone())
    }
}

/// Whether a book's `encryption.xml` locks more than its fonts, whose scrambling is no lock.
fn locked(xml: &str) -> bool {
    let mut r = reader(xml);
    let mut method = String::new();
    loop {
        match r.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => match e.local_name().as_ref() {
                "EncryptedData" => method.clear(),
                "EncryptionMethod" => method = attr(&e, "Algorithm").unwrap_or_default(),
                "CipherReference" if !method.contains("idpf.org/2008/embedding") && !method.contains("ns.adobe.com/pdf/enc") => return true,
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => return false,
            _ => {}
        }
    }
}

/// The picture the book calls its cover: by its property (EPUB 3), by the package's `<meta>` (EPUB 2; some give the
/// href where the id belongs), else the first picture named for one.
fn cover_item(pkg: &Package) -> Option<&Item> {
    let pictures = || pkg.items.iter().filter(|i| i.media.starts_with("image/"));
    let named = pkg.cover.as_deref();
    pictures()
        .find(|i| has_property(i, "cover-image"))
        .or_else(|| pictures().find(|i| Some(i.id.as_str()) == named || Some(i.href.as_str()) == named))
        .or_else(|| pictures().find(|i| i.id.to_lowercase().contains("cover") || i.href.to_lowercase().contains("cover")))
}

/// A table of contents' entries: where each points (`<zip path>#<id>`), its title, how deep it is nested.
fn read_toc(zip: &mut Zip, dir: &str, item: &Item, parse: fn(&str) -> Vec<(String, String, usize)>) -> Vec<(String, String, usize)> {
    let path = resolve(dir, &item.href);
    let Some(xml) = entry(zip, &path) else { return Vec::new() };
    let base = dir_of(&path);
    parse(&xml).into_iter().filter(|(_, title, _)| !title.is_empty()).map(|(href, title, depth)| (target(&base, &href), title, depth)).collect()
}

/// `href` as `<zip path>#<id>`, resolved against `dir`.
pub(crate) fn target(dir: &str, href: &str) -> String {
    format!("{}#{}", resolve(dir, href), href.split_once('#').map(|(_, id)| percent_decode(id)).unwrap_or_default())
}

/// A zip entry as text, lossily decoded, a byte-order mark dropped; `None` when it is not there.
fn entry(zip: &mut Zip, name: &str) -> Option<String> {
    let bytes = bytes(zip, name)?;
    let text = String::from_utf8_lossy(&bytes);
    Some(text.strip_prefix('\u{feff}').unwrap_or(&text).to_string())
}

/// A zip entry's bytes; `None` when it is not there.
fn bytes(zip: &mut Zip, name: &str) -> Option<Vec<u8>> {
    let mut file = zip.by_name(name).ok()?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).ok()?;
    Some(bytes)
}

fn is_xhtml(item: &Item) -> bool {
    item.media.starts_with("application/xhtml") || item.media.starts_with("text/html")
}

fn has_property(item: &Item, name: &str) -> bool {
    item.properties.split_whitespace().any(|p| p == name)
}

// ── paths ────────────────────────────────────────────────────────

pub(crate) fn dir_of(path: &str) -> String {
    path.rfind('/').map(|i| path[..i].to_string()).unwrap_or_default()
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Some(b) = std::str::from_utf8(&bytes[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(b);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// `href` as a zip path, resolved against the directory `dir`: the fragment and query dropped, percent-escapes decoded, `.` and `..` folded.
pub(crate) fn resolve(dir: &str, href: &str) -> String {
    let bare = href.split(['#', '?']).next().unwrap_or("");
    let decoded = percent_decode(bare);
    let mut parts: Vec<&str> = if decoded.starts_with('/') { Vec::new() } else { dir.split('/').filter(|s| !s.is_empty()).collect() };
    for seg in decoded.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            s => parts.push(s),
        }
    }
    parts.join("/")
}

// ── xml ──────────────────────────────────────────────────────────

pub(crate) fn reader(xml: &str) -> Reader<&[u8]> {
    let mut r = Reader::from_str(xml);
    let c = r.config_mut();
    c.check_end_names = false;
    c.allow_unmatched_ends = true;
    c.allow_dangling_amp = true;
    r
}

/// The value of the attribute whose local name is `name`.
pub(crate) fn attr(e: &BytesStart, name: &str) -> Option<String> {
    e.attributes().flatten().find(|a| a.key.local_name().as_ref() == name).map(|a| match a.normalized_value(XmlVersion::Implicit1_0) {
        Ok(v) => v.into_owned(),
        Err(_) => a.value.to_string(),
    })
}

/// Whitespace collapsed to single spaces, the ends trimmed.
fn collapse(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Append the text an event carries to `buf`, references resolved.
pub(crate) fn push_text(buf: &mut String, ev: &Event) {
    match ev {
        Event::Text(t) => buf.push_str(&t.xml10_content()),
        Event::CData(c) => buf.push_str(&c.xml10_content()),
        Event::GeneralRef(r) => {
            let name = r.xml10_content();
            if let Some(num) = name.strip_prefix('#') {
                let code = match num.strip_prefix(['x', 'X']) {
                    Some(hex) => u32::from_str_radix(hex, 16).ok(),
                    None => num.parse().ok(),
                };
                if let Some(c) = code.and_then(char::from_u32) {
                    buf.push(c);
                }
            } else {
                buf.push_str(quick_xml::escape::resolve_html5_entity(&name).unwrap_or(""));
            }
        }
        _ => {}
    }
}

/// `META-INF/container.xml`: the package file's path, the OEBPS package preferred over any other rootfile.
fn rootfile(xml: &str) -> Option<String> {
    let mut r = reader(xml);
    let mut first: Option<String> = None;
    loop {
        match r.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) if e.local_name().as_ref() == "rootfile" => {
                if let Some(path) = attr(&e, "full-path") {
                    if attr(&e, "media-type").as_deref() == Some("application/oebps-package+xml") {
                        return Some(path);
                    }
                    first.get_or_insert(path);
                }
            }
            Ok(Event::Eof) | Err(_) => return first,
            _ => {}
        }
    }
}

/// The OPF package file: metadata, manifest, spine.
fn package(xml: &str) -> Package {
    let mut r = reader(xml);
    let mut pkg = Package::default();
    let mut in_metadata = false;
    let mut field: Option<String> = None;
    let mut buf = String::new();
    loop {
        match r.read_event() {
            Ok(Event::Start(e)) => {
                let name = e.local_name();
                let name = name.as_ref();
                match name {
                    "metadata" => in_metadata = true,
                    "spine" => pkg.toc = attr(&e, "toc"),
                    "title" | "creator" | "language" if in_metadata => {
                        field = Some(name.to_string());
                        buf.clear();
                    }
                    "item" => manifest_item(&mut pkg, &e),
                    "itemref" => pkg.spine.extend(attr(&e, "idref")),
                    "meta" => cover_meta(&mut pkg, &e),
                    _ => {}
                }
            }
            Ok(Event::Empty(e)) => match e.local_name().as_ref() {
                "spine" => pkg.toc = attr(&e, "toc"),
                "item" => manifest_item(&mut pkg, &e),
                "itemref" => pkg.spine.extend(attr(&e, "idref")),
                "meta" => cover_meta(&mut pkg, &e),
                _ => {}
            },
            Ok(Event::End(e)) => {
                let name = e.local_name();
                let name = name.as_ref();
                if name == "metadata" {
                    in_metadata = false;
                }
                if field.as_deref() == Some(name) {
                    let text = collapse(&buf);
                    match name {
                        "title" if pkg.title.is_empty() => pkg.title = text,
                        "creator" if !text.is_empty() => pkg.creators.push(text),
                        "language" if pkg.language.is_empty() => pkg.language = text,
                        _ => {}
                    }
                    field = None;
                }
            }
            Ok(Event::Eof) | Err(_) => return pkg,
            Ok(ev) => {
                if field.is_some() {
                    push_text(&mut buf, &ev);
                }
            }
        }
    }
}

fn cover_meta(pkg: &mut Package, e: &BytesStart) {
    if attr(e, "name").as_deref() == Some("cover") {
        pkg.cover = attr(e, "content");
    }
}

fn manifest_item(pkg: &mut Package, e: &BytesStart) {
    if let (Some(id), Some(href)) = (attr(e, "id"), attr(e, "href")) {
        pkg.items.push(Item { id, href, media: attr(e, "media-type").unwrap_or_default(), properties: attr(e, "properties").unwrap_or_default() });
    }
}

/// An EPUB 3 navigation document: every link inside `<nav epub:type="toc">`, as (href, title, depth), in document order.
fn nav_toc(xml: &str) -> Vec<(String, String, usize)> {
    let mut r = reader(xml);
    let mut out = Vec::new();
    // how deep inside the nav, and how many lists of it are open
    let (mut depth, mut lists) = (0usize, 0usize);
    let mut link: Option<(String, String)> = None;
    loop {
        match r.read_event() {
            Ok(Event::Start(e)) => {
                let name = e.local_name();
                let name = name.as_ref();
                if depth > 0 {
                    depth += 1;
                    match name {
                        "ol" => lists += 1,
                        "a" => link = attr(&e, "href").map(|href| (href, String::new())),
                        _ => {}
                    }
                } else if name == "nav" && attr(&e, "type").is_some_and(|t| t.split_whitespace().any(|w| w == "toc")) {
                    depth = 1;
                }
            }
            Ok(Event::End(e)) if depth > 0 => {
                match e.local_name().as_ref() {
                    "ol" => lists = lists.saturating_sub(1),
                    "a" => out.extend(link.take().map(|(href, text)| (href, collapse(&text), lists.saturating_sub(1)))),
                    _ => {}
                }
                depth -= 1;
            }
            Ok(Event::Eof) | Err(_) => return out,
            Ok(ev) => {
                if let Some((_, text)) = link.as_mut() {
                    push_text(text, &ev);
                }
            }
        }
    }
}

/// An EPUB 2 NCX: every `<navPoint>`'s content source, label and depth, in document order.
fn ncx_toc(xml: &str) -> Vec<(String, String, usize)> {
    let mut r = reader(xml);
    let mut out = Vec::new();
    let mut points = 0usize;
    let mut in_text = false;
    let mut buf = String::new();
    let mut label = String::new();
    loop {
        match r.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) if e.local_name().as_ref() == "content" => out.extend(attr(&e, "src").map(|src| (src, collapse(&label), points.saturating_sub(1)))),
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                "navPoint" => points += 1,
                "text" => {
                    in_text = true;
                    buf.clear();
                }
                _ => {}
            },
            Ok(Event::End(e)) => match e.local_name().as_ref() {
                "navPoint" => points = points.saturating_sub(1),
                "text" if in_text => {
                    in_text = false;
                    label = buf.clone();
                }
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => return out,
            Ok(ev) => {
                if in_text {
                    push_text(&mut buf, &ev);
                }
            }
        }
    }
}

#[cfg(test)]
pub mod tests {
    //! A three-chapter EPUB 3 built here and read back; a two-chapter EPUB 2
    //! with an NCX; refusals. With `ILMI_EPUB_FIXTURE=<dir>` set, the
    //! three-chapter book and the JSON it reads as are also written there
    //! (`npm run fixture:epub`), for `epub.test.ts` and the `epub` smoke.

    use super::*;
    use std::io::Write;
    use std::path::PathBuf;

    const CONTAINER: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
"#;

    const OPF3: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:3b8c6a1e-0000-4000-8000-000000000019</dc:identifier>
    <dc:title>The Small Book</dc:title>
    <dc:creator id="creator">A. Author</dc:creator>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch3" href="ch3.xhtml" media-type="application/xhtml+xml"/>
    <item id="map" href="images/map.png" media-type="image/png"/>
    <item id="orn" href="images/orn.png" media-type="image/png"/>
    <item id="css" href="style.css" media-type="text/css"/>
  </manifest>
  <spine>
    <itemref idref="cover"/>
    <itemref idref="nav" linear="no"/>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
    <itemref idref="ch3"/>
  </spine>
</package>
"#;

    const NAV: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>Contents</title></head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Contents</h1>
    <ol>
      <li><a href="ch1.xhtml">One: the premise</a></li>
      <li><a href="ch3.xhtml#start">Three: <span>the close</span></a></li>
    </ol>
  </nav>
  <nav epub:type="landmarks" hidden="">
    <ol><li><a epub:type="cover" href="cover.xhtml">Cover</a></li></ol>
  </nav>
</body>
</html>
"#;

    const COVER: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>Cover</title></head>
<body><p>The Small Book, a cover.</p></body>
</html>
"#;

    const CH1: &str = r##"<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>One</title><link rel="stylesheet" href="style.css"/></head>
<body>
  <section epub:type="chapter">
    <h1>One: the premise</h1>
    <p>Every review is a <em>small wager</em> against forgetting. The wager has a cost, the minutes spent, and a payoff that compounds: each recall pushes the next due date further out, so a few well-timed reviews buy years of retention for the price of an afternoon.<sup><a epub:type="noteref" href="#fn1" id="fnref1">1</a></sup></p>
    <p>The <strong>minimum information principle</strong> says the same thing from the other side; see <a href="ch3.xhtml">the close</a>.</p>
    <ul>
      <li>cost: the minutes</li>
      <li>payoff: the years</li>
    </ul>
    <blockquote><p>Familiarity is cheap. Retrieval is the thing that lasts.</p></blockquote>
    <aside epub:type="footnote" id="fn1"><p>A note on the wager, for the curious. <a epub:type="backlink" href="#fnref1">&#8617;</a></p></aside>
  </section>
</body>
</html>
"##;

    const CH2: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>Two</title></head>
<body>
  <h2>Two: the middle</h2>
  <p>A good system spends your attention the way a careful gardener spends water: not evenly, but where the curve is about to cross the floor. Most learners review everything, constantly, and confuse the warm feeling of familiarity with the harder fact of retrieval.</p>
  <figure>
    <img src="images/map.png" alt="A map of the valley"/>
    <figcaption>The valley, surveyed.</figcaption>
  </figure>
  <p>What follows is the middle of the argument, which is where most books lose their readers and most readers lose their place.</p>
</body>
</html>
"#;

    const CH3: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>Three</title></head>
<body>
  <h1 id="start">Three: the close</h1>
  <p>Atomicity sounds easy and is in fact the hardest discipline in the practice. A card that asks two things teaches neither; a card that asks one thing, in the fewest words that still make sense, is remembered for years.</p>
  <p><img src="images/orn.png"/></p>
  <p>So the book closes where it opened: with the wager, now priced.</p>
  <h3>A last word</h3>
  <p>Read on.</p>
</body>
</html>
"#;

    /// A book with the named entries, `mimetype` first and stored as the spec asks, each dated to one day so the bytes do not move between runs.
    fn write_book(path: &Path, entries: &[(&str, &[u8])]) {
        let file = std::fs::File::create(path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let date = zip::DateTime::from_date_and_time(2026, 1, 1, 0, 0, 0).unwrap();
        let stored = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored).last_modified_time(date);
        zip.start_file("mimetype", stored).unwrap();
        zip.write_all(b"application/epub+zip").unwrap();
        let deflated = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated).last_modified_time(date);
        for (name, bytes) in entries {
            zip.start_file(*name, deflated).unwrap();
            zip.write_all(bytes).unwrap();
        }
        zip.finish().unwrap();
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("ilmi-epub-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir.join(name)
    }

    fn small_book(path: &Path) {
        write_book(path, &[
            ("META-INF/container.xml", CONTAINER.as_bytes()),
            ("OEBPS/content.opf", OPF3.as_bytes()),
            ("OEBPS/nav.xhtml", NAV.as_bytes()),
            ("OEBPS/cover.xhtml", COVER.as_bytes()),
            ("OEBPS/ch1.xhtml", CH1.as_bytes()),
            ("OEBPS/ch2.xhtml", CH2.as_bytes()),
            ("OEBPS/ch3.xhtml", CH3.as_bytes()),
            ("OEBPS/images/map.png", b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\x01\x40\0\0\0\xc8"),
            ("OEBPS/images/orn.png", b"\x89PNG\r\n\x1a\norn"),
            ("OEBPS/style.css", b"p { margin: 0 }"),
        ]);
    }

    #[test]
    fn reads_the_three_chapter_book() {
        let epub = scratch("three-chapters.epub");
        small_book(&epub);
        let book = read_book(&epub).unwrap();
        let o = &book.outline;
        assert_eq!((o.title.as_str(), o.creators[0].as_str(), o.language.as_str(), o.rtl), ("The Small Book", "A. Author", "en", false));
        // the navigation document is a page of the book like any other
        assert_eq!(o.parts.iter().map(|p| (p.chapter, p.paragraph)).collect::<Vec<_>>(), [(1, 1), (2, 1), (3, 1), (4, 1), (5, 1)]);
        assert_eq!(o.toc.iter().map(|t| (t.title.as_str(), t.depth, t.chapter, t.paragraph)).collect::<Vec<_>>(), [("One: the premise", 0, 3, 1), ("Three: the close", 0, 5, 1)]);
        let one = &book.chapters[2];
        assert_eq!(one.iter().map(|b| b.kind).collect::<Vec<_>>(), ["h", "p", "p", "li", "li", "p", "p"]);
        assert!(one[1].text.ends_with("for the price of an afternoon."), "the footnote's number is out of the text");
        assert_eq!(one[1].spans.last().unwrap(), &epub_text::Span { from: one[1].letters(), to_letter: one[1].letters(), kind: "n", to: Some("3:7".into()), label: Some("1".into()) });
        assert_eq!((one[1].spans[0].kind, one[1].spans[0].from, one[1].spans[0].to_letter), ("i", 18, 29));
        let a = one[2].spans.iter().find(|s| s.kind == "a").unwrap();
        assert_eq!(a.to.as_deref(), Some("5:1"));
        assert_eq!((one[3].marker.as_deref(), one[3].level, one[5].quote), (Some("•"), 1, 1));
        assert!(one[6].note);
        assert_eq!(one[6].text, "A note on the wager, for the curious.");
        let map = &book.chapters[3][2];
        assert_eq!((map.kind, map.src.as_deref(), map.w, map.h, map.marker.as_deref()), ("img", Some("OEBPS/images/map.png"), 320, 200, Some("A map of the valley")));
        assert_eq!(book.chapters[3][3].kind, "cap");
        assert_eq!(o.parts[4].letters, book.chapters[4].iter().map(|b| b.letters()).sum::<usize>());
        assert_eq!(picture(&epub, "OEBPS/images/orn.png").unwrap(), b"\x89PNG\r\n\x1a\norn");
        let about = about(&epub).unwrap();
        assert_eq!((about.title.as_str(), about.words, about.cover), ("The Small Book", o.words, None));

        // for the renderer's tests: the file, and what it reads as
        if let Ok(dir) = std::env::var("ILMI_EPUB_FIXTURE") {
            let dir = Path::new(&dir);
            std::fs::create_dir_all(dir).unwrap();
            std::fs::copy(&epub, dir.join("three-chapters.epub")).unwrap();
            let json = serde_json::to_string_pretty(&serde_json::json!({ "outline": o, "parts": (0..o.parts.len()).map(|n| book.part(n).unwrap()).collect::<Vec<_>>() })).unwrap();
            std::fs::write(dir.join("three-chapters.json"), format!("{}\n", json)).unwrap();
        }
    }

    #[test]
    fn words_are_found_whatever_their_case_their_quotes_and_their_marks() {
        let b = |t: &str| Block { kind: "p", text: t.into(), ..Block::default() };
        let book = Book {
            outline: Outline::default(),
            chapters: vec![vec![b("Don’t. She said, “DON'T”, 𝒜 don’t.")], vec![], vec![b("إِنَّ العاقِلَ لا يَعدِلُ بالإخوانِ شَيئًا"), b(&format!("{}needle{}", "word ".repeat(30), " tail".repeat(30)))]],
        };
        let at = |q: &str| book.find(q, 9).found.iter().map(|f| (f.chapter, f.paragraph, f.from, f.to, f.text.clone())).collect::<Vec<_>>();
        assert_eq!(at("don't"), [(1, 1, 0, 5, "Don’t".into()), (1, 1, 18, 23, "DON'T".into()), (1, 1, 29, 34, "don’t".into())]);
        assert_eq!(at("ان العاقل"), [(3, 1, 0, 14, "إِنَّ العاقِلَ".into())]);
        let f = &book.find("needle", 9).found[0];
        assert!(f.before.starts_with("…word ") && f.before.ends_with("word "), "{}", f.before);
        assert!(f.after.starts_with(" tail") && f.after.ends_with(" tail…"), "{}", f.after);
        assert_eq!((book.find("don't", 1).found.len(), book.find("don't", 1).all), (1, 3));
        assert_eq!(book.find("  ", 9), Hits::default());
    }

    #[test]
    fn a_part_begins_where_the_contents_say_a_chapter_does_and_a_long_one_is_cut() {
        let ch = |blocks: &[(&'static str, usize)]| epub_text::Chapter {
            blocks: blocks.iter().map(|(kind, n)| Block { kind, text: "x".repeat(*n), ..Block::default() }).collect(),
            anchors: HashMap::new(),
        };
        let t = |depth, chapter, paragraph| TocEntry { title: "t".into(), depth, chapter, paragraph, before: 0 };
        let at = |read: &[epub_text::Chapter], toc: &[TocEntry]| parts(read, toc).iter().map(|p| (p.chapter, p.paragraph, p.letters)).collect::<Vec<_>>();
        // two chapters in one file, the second's section left on its page; a file with nothing in it is no part
        let read = [ch(&[("h", 1), ("p", 10), ("h", 1), ("p", 20), ("h", 1), ("p", 5)]), ch(&[]), ch(&[("p", 7)])];
        assert_eq!(at(&read, &[t(0, 1, 1), t(0, 1, 3), t(1, 1, 5)]), [(1, 1, 11), (1, 3, 27), (3, 1, 7)]);
        // a long one: at a heading past its middle, else where it has grown too long
        assert_eq!(at(&[ch(&[("p", 50_000), ("p", 10_000), ("h", 5), ("p", 60_000)])], &[]), [(1, 1, 60_000), (1, 3, 60_005)]);
        assert_eq!(at(&[ch(&[("p", 50_000), ("p", 50_000), ("p", 10)])], &[]), [(1, 1, 100_000), (1, 3, 10)]);
        assert_eq!(at(&[ch(&[("p", 50_000), ("h", 5), ("p", 1_000)])], &[]), [(1, 1, 51_005)]);
    }

    #[test]
    fn a_book_is_read_once_while_it_is_held() {
        let epub = scratch("held.epub");
        small_book(&epub);
        let books = Books::default();
        let first = books.get("a", || Ok(epub.clone())).unwrap();
        let again = books.get("a", || Err("read twice".into())).unwrap();
        assert!(Arc::ptr_eq(&first, &again));
        for h in ["b", "c", "d"] { books.get(h, || Ok(epub.clone())).unwrap(); }
        assert_eq!(books.get("a", || Err("let go".into())).err().unwrap(), "let go");
    }

    /// `ILMI_EPUB_READ=<files>` (`:` between) says how each reads and how long it takes.
    #[test]
    fn reads_the_books_named() {
        for f in std::env::var("ILMI_EPUB_READ").unwrap_or_default().split(':').filter(|f| !f.is_empty()) {
            let t = std::time::Instant::now();
            match read_book(Path::new(f)) {
                Err(e) => println!("{f}: {e}"),
                Ok(b) => {
                    let mut kinds: std::collections::BTreeMap<&str, usize> = Default::default();
                    for x in b.chapters.iter().flatten() {
                        *kinds.entry(x.kind).or_default() += 1;
                        for s in &x.spans { *kinds.entry(s.kind).or_default() += 1; }
                    }
                    println!("{f}: {:?}, {} by {:?}, rtl {}, {} words, {} chapters, {} in contents, {kinds:?}", t.elapsed(), b.outline.title, b.outline.creators, b.outline.rtl, b.outline.words, b.chapters.len(), b.outline.toc.len());
                    println!("   {:?}", b.outline.parts.iter().map(|p| (p.chapter, p.paragraph, p.letters)).collect::<Vec<_>>());
                }
            }
        }
    }

    #[test]
    fn a_locked_book_says_so_and_scrambled_fonts_are_no_lock() {
        let enc = |method: &str| format!(r#"<encryption xmlns="urn:x" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="{method}"/><enc:CipherData><enc:CipherReference URI="x"/></enc:CipherData></enc:EncryptedData></encryption>"#);
        assert!(locked(&enc("http://www.w3.org/2001/04/xmlenc#aes128-cbc")));
        assert!(!locked(&enc("http://www.idpf.org/2008/embedding")));
        assert!(!locked(&enc("http://ns.adobe.com/pdf/enc#RC")));
    }

    #[test]
    fn finds_the_cover_by_property_by_meta_or_by_name() {
        let opf = |meta: &str, items: &str| package(&format!("<package><metadata>{meta}</metadata><manifest>{items}</manifest><spine/></package>"));
        let a = r#"<item id="a" href="a.jpg" media-type="image/jpeg"/>"#;
        let href = |p: Package| cover_item(&p).map(|i| i.href.clone());
        assert_eq!(href(opf("", &format!(r#"{a}<item id="b" href="b.jpg" media-type="image/jpeg" properties="cover-image"/>"#))).as_deref(), Some("b.jpg"));
        assert_eq!(href(opf(r#"<meta name="cover" content="c"/>"#, &format!(r#"{a}<item id="c" href="c.jpg" media-type="image/jpeg"/>"#))).as_deref(), Some("c.jpg"));
        assert_eq!(href(opf(r#"<meta name="cover" content="d.jpg"></meta>"#, &format!(r#"{a}<item id="x" href="d.jpg" media-type="image/jpeg"/>"#))).as_deref(), Some("d.jpg"));
        // a page called the cover is no picture
        assert_eq!(href(opf("", &format!(r#"<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>{a}<item id="i" href="images/Cover.png" media-type="image/png"/>"#))).as_deref(), Some("images/Cover.png"));
        assert_eq!(href(opf("", a)), None);
    }

    #[test]
    fn reads_an_epub2_table_of_contents() {
        let container = CONTAINER.replace("OEBPS/content.opf", "OPS/book.opf");
        let opf = r#"<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="id">
  <metadata>
    <dc:title>Two Chapters &amp; a Preface</dc:title>
    <dc:creator opf:role="aut">First Author</dc:creator>
    <dc:creator opf:role="aut">Second Author</dc:creator>
    <dc:language>de</dc:language>
    <dc:identifier id="id">x</dc:identifier>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="a" href="a.xhtml" media-type="application/xhtml+xml"/>
    <item id="b" href="text/b%20two.xhtml" media-type="application/xhtml+xml"/>
    <item id="pic" href="pic.jpg" media-type="image/jpeg"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="a"/>
    <itemref idref="b"/>
    <itemref idref="missing"/>
  </spine>
</package>
"#;
        let ncx = r#"<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="x"/></head>
  <docTitle><text>Two Chapters</text></docTitle>
  <navMap>
    <navPoint id="n1" playOrder="1">
      <navLabel><text>Preface</text></navLabel>
      <content src="a.xhtml"/>
      <navPoint id="n2" playOrder="2">
        <navLabel><text>Preface, part two</text></navLabel>
        <content src="a.xhtml#two"/>
      </navPoint>
    </navPoint>
    <navPoint id="n3" playOrder="3">
      <navLabel><text>Chapter &amp; verse</text></navLabel>
      <content src="text/b%20two.xhtml#x"/>
    </navPoint>
  </navMap>
</ncx>
"#;
        let a = "<html><body><h1>Preface</h1><p id=\"two\">a</p></body></html>";
        let b = "<html><body><p id=\"x\">b</p></body></html>";
        let epub = scratch("two.epub");
        write_book(&epub, &[
            ("META-INF/container.xml", container.as_bytes()),
            ("OPS/book.opf", opf.as_bytes()),
            ("OPS/toc.ncx", ncx.as_bytes()),
            ("OPS/a.xhtml", a.as_bytes()),
            ("OPS/text/b two.xhtml", b.as_bytes()),
        ]);
        let book = read_book(&epub).unwrap().outline;
        assert_eq!(book.title, "Two Chapters & a Preface");
        assert_eq!(book.creators, ["First Author", "Second Author"]);
        assert_eq!(book.language, "de");
        assert_eq!(book.parts, [Part { chapter: 1, paragraph: 1, letters: 8 }, Part { chapter: 2, paragraph: 1, letters: 1 }]);
        assert_eq!(
            book.toc.iter().map(|t| (t.title.as_str(), t.depth, t.chapter, t.paragraph)).collect::<Vec<_>>(),
            [("Preface", 0, 1, 1), ("Preface, part two", 1, 1, 2), ("Chapter & verse", 0, 2, 1)]
        );
    }

    #[test]
    fn refuses_what_is_not_a_book() {
        let path = scratch("not.epub");
        std::fs::write(&path, b"hello").unwrap();
        assert!(read_book(&path).unwrap_err().starts_with("not a zip"));
        write_book(&path, &[("readme.txt", b"x")]);
        assert_eq!(read_book(&path).unwrap_err(), "no container in the book");
        write_book(&path, &[("META-INF/container.xml", CONTAINER.as_bytes())]);
        assert_eq!(read_book(&path).unwrap_err(), "no package in the book");
    }

    #[test]
    fn resolves_hrefs_against_the_package_directory() {
        assert_eq!(resolve("OEBPS", "ch1.xhtml#start"), "OEBPS/ch1.xhtml");
        assert_eq!(resolve("OEBPS/text", "../images/a%20b.png"), "OEBPS/images/a b.png");
        assert_eq!(resolve("", "./x/./y.xhtml?z=1"), "x/y.xhtml");
        assert_eq!(resolve("OEBPS", "/abs.xhtml"), "abs.xhtml");
        assert_eq!(dir_of("OEBPS/content.opf"), "OEBPS");
        assert_eq!(dir_of("content.opf"), "");
    }
}
