<p align="center"><img src="design/icon.png" width="112" alt=""></p>

# ilmi

Incremental reading, spaced-repetition cards, and incremental writing over
notes in Markdown. A collection is a database on your device; a folder of
plain Markdown files is what goes in and what comes out.

<p align="center"><img src="docs/screenshots/book.png" width="920" alt="A textbook's pages on the left, your notes on them on the right, a boxed passage lit as a section of the notes"></p>

You keep notes in Markdown, as you would for Obsidian or a plain text
editor. ilmi imports a folder of them as a *collection* and adds three loops
over the documents, each written back as one readable line in the document
it belongs to:

- **Reading.** A PDF, a book in EPUB, a clipped web page, or a pasted text is
  a *source*. You read it in passes; a passage you box on a PDF's pages
  comes back on its own schedule, until you dismiss it, and one you select
  in a book in EPUB does the same, and in a clipping or a pasted text it becomes a
  *section* of your notes. A source with reading left returns every day, every other day,
  or every third day by its priority, so a textbook gets finished.
  Books stand on a *shelf*, on spines drawn from their own covers: what you put
  on its `reading` plank is in the day's queue.
- **Cards.** Any line can be a card: `front :: back`, a cloze
  `{{c1::answer}}`, a question with a derivation under it, a blank inside a
  formula. Cards are reviewed with FSRS, the grade written as one comment
  line under the card.
- **Writing.** A *draft* comes back when it is due, grows its interval each
  pass, and is dismissed when it is done. Notes you ask to revisit do the
  same.

One queue holds the day: cards, reading, sections, drafts, sorted by a draw
around each item's priority so the top holds and the middle mixes. You give it
some minutes a day, and what doesn't fit waits.

Every document is Markdown, and `export collection` writes the whole
collection out as a folder (or a zip) of plain files you can read and edit
elsewhere: `FORMAT.md` is the contract, and the app's own annotations are
the only lines it ever adds. The live collection is the app's own database,
so another editor's changes come back by importing the folder again.

## Install

macOS, Apple Silicon and Intel. Download the DMG from the latest release,
open it, and drag ilmi into Applications. The build is not notarized, so the
first launch is refused: open System Settings > Privacy & Security and choose
*Open Anyway* once.

To build it yourself you need node and a Rust toolchain:

```
npm install
npm run tauri build     # src-tauri/target/release/bundle/dmg/ilmi_<version>_aarch64.dmg
npm run tauri dev       # or run it from source
```

Releases are built by `.github/workflows/release.yml` when a `v*` tag is
pushed; `docs/development.md` has the details and the signing secrets.

## The first day

1. **New collection** (⌘⇧N) makes a collection with `start here.md`, one
   short source with a card in it. `Import folder` (⌘O, *New Collection
   from Folder…* in the File menu) brings in any folder of Markdown you
   already have, as a collection named after it; the folder is left as it
   is.
2. **Drop something on the window**: a PDF lands beside a Markdown file for
   your notes on it and opens as a book; an EPUB lands whole and opens at its
   first page, turned or scrolled; a `.txt` or `.md` of prose lands as a source; an Anki
   package as decks; a web address pasted (⌘V) is clipped as Markdown with
   its images.
3. **Read.** `r` starts reading a source. Drag on a page or select in the
   text, then `e` keeps the passage to come back (on a PDF it is kept with
   the PDF; your note on it stays yours), `m` makes a card from it. ⏎ is *done for today*; the source comes back on its
   cadence.
4. **Write.** A note is a Markdown editor that draws Markdown as Markdown:
   `- dof :: 3N − k` in your class notes is a card beside its bullet, a
   formula is a chip that opens on a click, `/` inserts a heading, a list,
   a table, a cloze.
5. **Work the queue.** `today` in the sidebar lists what is due; ⏎ enters a
   session that walks it. On a card, space reveals and 1–4 grades. On a
   section or a source, ⏎ is next, `p` later, `d` dismiss.
6. **Set priorities** in the inspector (⌘⇧I): 0 first, 100 last, on a
   document or a card. The queue's order follows.

`samples/double-major` is a worked collection, a semester of physics and
Arabic with two typeset books, to open and try.

## Screenshots

| | |
|---|---|
| ![The day's queue](docs/screenshots/queue.png) | ![A physics note with cards and formulas](docs/screenshots/note.png) |
| The day's queue: cards, reading, sections, drafts, one order | A note: formulas as chips, a list item as a card, its schedule a line under it |
| ![A course as a notebook with tabs](docs/screenshots/notebook.png) | ![An Arabic grammar note](docs/screenshots/arabic.png) |
| A course document with its notes as tabs | Arabic and English on one page, each block reading its own way |
| ![A card in a session](docs/screenshots/session.png) | ![A vocabulary deck](docs/screenshots/deck.png) |
| A session: the card, its document and headings above it | A deck: one card per row, when each is next |
| ![A draft with its schedule](docs/screenshots/draft.png) | ![The book in the dark theme](docs/screenshots/dark.png) |
| A draft that comes back until it is done | The dark theme; there is an e-ink one too |

On an iPad, a book's pages with the notes on them below, a written page with the pen's settings open, and the day's queue in the dark theme:

![An iPad three times: a chapter's pages above the notes on them, a written page with the pen's settings, the day's queue in the dark theme](docs/screenshots/ipad.png)

On an iPhone the day is the face: the queue, a card in a session, the tree behind one button, a note.

![An iPhone: the day's queue, a card's answer, the tree, and a note in the dark theme](docs/screenshots/iphone.png)

## How the day is scheduled

- **Cards** follow FSRS-6 (`ts-fsrs`; FSRS-7, fitted to your own reviews, and schedulers from plugins can be chosen over it in the settings): one `sr` line under the card holds due,
  stability, difficulty, reps, and lapses. An exam date on a course brings
  its cards forward so they are seen before it.
- **A source with reading left** comes back on a cadence by priority: every
  day under 34, every other day to 66, every third day above. The interval
  never grows, so a long book is finished rather than forgotten.
- **Sections, notes revisited, extracts, and drafts** grow: each pass
  multiplies the interval by the item's growth factor (1.6 reading, 1.5
  writing), measured from the time actually elapsed since the pass before,
  so sixty days late on three lands past ninety, not at five.
- **The order** is a draw around each item's priority, the same all day and
  another the next. Postpone (`p`) grows an interval by 1.2; the backlog
  rule only holds a book over to tomorrow.
- **Time a day** (20 minutes unless changed): the queue draws a line where your
  time likely runs out, and a session stops when it does; `postpone the rest`
  pushes what was due before today and leaves today's alone.

`design/sim/` holds the simulation this was tuned on: at forty-five minutes
a day, three textbooks a semester finish.

## The phone as a remote

Studying on the Mac, the phone can hold the buttons. Run `phone as a remote`
from the palette: a QR code comes up. Point the phone's camera at it (it opens
in the phone's browser, nothing to install) or use `scan a code` in ilmi on the
phone. It is made to be used without looking: tap anywhere to reveal, tap
again for good, swipe left for again, down for hard, right for easy, up to go
back. The phone buzzes the moment a swipe counts, gives each grade its own
feel, and tells you by feel when the Mac shows a new card, something to read,
or the end. Outside a session a tap enters the queue. The phone has to be on the same Wi-Fi as the
Mac. `stop` ends it, and a phone that scanned the code before can't connect
after that.

## Clipping from a phone

On an iPhone the app is the day's cards and a quick card (`docs/guide.md`,
*On a phone*). Safari's share sheet needs native code the app does not have
yet, so a page is clipped through a Shortcut. In the Shortcuts app make a new
shortcut, turn on *Show in Share Sheet* and have it receive URLs and Safari
web pages, and give it four actions:

1. **URL Encode** the *Shortcut Input*.
2. **Open App**, ilmi.
3. **Wait**, 1 second.
4. **Open URLs**, with `ilmi://new?url=` followed by the *URL Encoded Text*.

The second and third are there because a link that itself starts the app is
lost: the windowing library under the app does not pass one on. A link to an
app that is running lands.

Then Share, your shortcut, in Safari: ilmi opens, fetches the page, lands it
as a frozen source and opens it, in the folder `save clippings to` in the settings.
Add `&folder=` to the link for another folder. The bookmarklet in
`docs/guide.md` does the same from Safari's bookmarks, with the selection as
the text.

## Documentation

- `docs/guide.md`: using the app, from the collection to the queue.
- `docs/keys.md`: every key, by where you are.
- `FORMAT.md`: the on-disk format, the contract any other tool can rely on.
- `PLUGINS.md`: writing, installing, and publishing a plugin; the repo ships
  a sample and a dictionary.
- `docs/development.md`: running from source, the smoke modes, the installer
  and release workflow, the layout of the code.
- `PLAN.md` and `BUILD-LOG.md`: how it was built, milestone by milestone.

## Keys

```
⌘K      palette            ⌘⇧N / ⌘O   new collection / import a folder
⌘W      close tab          ⌘\          split pane
⌃⌘S     sidebar            ⌘⇧I        inspector
⌘,      settings             ⌘F          find in a page
r       start reading      e / m       section / card from a selection
space   reveal a card      1 2 3 4     grade it
⏎ p d   next, later, dismiss, in a session
```

The full list, including the editor's and the book's, is `docs/keys.md`.

## Layout

```
src/app/        renderer: React, Zustand store, tokens.css
src/format/     parser and serializer, the only code that reads or writes a document's text
src/vault/      open, walk, read, write, watch, and reshape a vault; store.ts is a collection's database as its file system, transfer.ts a folder in and out
src/schedule/   FSRS grading, the reading and writing loops, the queue
src/import/     text, pages, card lists, Anki, SuperMemo, on their way to files
src/pdf/        the book lens's pure side
src/plugins/    the plugin runtime
src/sync/       the engine that merges two devices' changes by CRDT; git sync's merge of a file, by the format's rules
src-tauri/      the shell (Tauri v2, Rust); store.rs is a collection's SQLite, storage.rs a bucket or a WebDAV folder to sync through, anki.rs and epub.rs read packages, sync.rs is git; gen/apple is the iOS project
docs/           guide, keys, screenshots, development notes
```

## Status

Version 0.1, built for one person's semester and in daily use. macOS, and
the same app on an iPad and an iPhone from source (`docs/development.md`,
*The iPad*; run in the simulator so far, not on a device); no other platform
has been built or tried. A collection is an SQLite database under the app's data
directory, exported as files on request, and syncs between devices as a git
repository over such an export (`docs/guide.md`, *Sync*). Around twelve hundred tests
cover the format, the vault, and the schedule; the window is checked by the
smoke modes in `src/app/smoke.ts`.
