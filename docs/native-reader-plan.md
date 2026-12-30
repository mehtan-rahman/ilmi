# A PDF's pages as a native view on iOS: the plan (phase 1)

Status: approved (B). Phases 1 and 2 are built behind the settings' `book pages: native` (`PdfSurface.swift`, `PdfText.swift`); 3 and 4 to come. The prototype (`src-tauri/ink/ios/Sources/Reader.swift`, `ink_reader`, dev builds only;
`pdfink` `"part": "reader"`) is measuring code. It is not the reader, and nothing a user has uses it.

## Why

The device's zoom log (iPad Air 5, M1) shows the app's tiles drawing in 6 ms each and every zoom sharp 34 to 95 ms
after its layout. Yet the user finds it "not really what i'd like ... goodnotes is just completely seamless". The
time left is the web view's zoom model:

1. a CSS transform during the gesture;
2. a relayout at its end;
3. new pixels swapped in.

A `UIScrollView` zooming tiled layers at the display's rate cannot be matched from inside a web view. On iOS the
pages, their zoom and scroll, and the ink go native. The web view keeps the chrome: tabs, the bar, panes, menus and
sheets. The Mac keeps pdf.js.

There is a precedent in the repo: a notebook's pages on an iPad are already a native `UIScrollView` laid over the
web view (`Surface.swift`, `NoteSurface`, milestone 87). It speaks with the page through `ink_surface` (a spec sent
when it changes) and `ink_surface_do` (go, zoom, settle, picture). It reports its place and zoom, and has holes
where the page lays something over it. The PDF reader follows the same contract.

## What was measured

Setup:
- Air 11 simulator, iOS 27.2, on this Mac's M5.
- 60 Hz frames from a `CADisplayLink` on the native side.
- `vector.pdf` (600 pages of outlines, 52 MB) and `scan.pdf` (300 scanned pages, 417 MB).
- Zoom by the bar's way (animated to 200%, 50%, fit), two fingers (rig: spread 160 to 400 pt, closed 420 to 130 pt
  over 0.9 s), a scroll of three pages, a fling, and a scroll at 250%.

The two candidates:
- **A**: PDFKit's `PDFView`, continuous, with a `PKCanvasView` over each page by `PDFPageOverlayViewProvider`.
- **B**: a `UIScrollView` zooming a column of page views, each a `CATiledLayer` (7 levels, bias 4, no fade, 512 px
  tiles) drawing CGPDF on the layer's threads, a picture of the page at the fitted size made ahead under it, and a
  canvas over it.

How each was measured:
- **Frames late**: interval over 1.5 frames. Measured on the passes with no screenshots.
- **Coarse (B only, exact)**: the share of the view whose finest tile drawn is under the level the zoom settles at.
- **Edge sharpness (both)**: every 4th frame, a 160 pt square at the middle of the view is captured with
  `drawHierarchy`. Each capture's share of steep pixel steps is compared with how it ends: a look counts as
  "blurry" if it is 15% under the end. These passes have more late frames because capturing costs time.

| | A: PDFView | B: tiled scroll view |
|---|---|---|
| open (vector / scan) | 706 / 1526 ms | 319 / 120 ms |
| bar to 200% / 50% / fit: late frames | 1 / 1 / 1 (longest 151 ms) | 1 / 1 / 0 (longest 84 ms) |
| pinch spread, vector: late frames; blurry looks | 5, **one stall of 1258 ms** at its start; 0 of 55 | 2 (longest 51 ms); 0 of 51 (coarse in 14 frames, last at 1.7 s, i.e. as the fingers end) |
| pinch closed, vector: blurry looks | 9 of 50, last at 927 ms | 9 of 57, last at 821 ms |
| pinch spread, scan: blurry looks | 15 of 50, last at 1442 ms | 13 of 50, last at 1189 ms |
| scroll 3 pages / fling: late frames | 2 / 3 (longest 133 ms) | 3 / 4 (longest 57 ms) |
| scroll at 250%, vector: blurry looks | 7 of 31, last at 628 ms | 1 of 31 by the look; **coarse in 78 frames for 1.28 s** by the tiles |
| scroll at 250%, scan: blurry looks | 1 of 30 | 13 of 31, last at 971 ms; coarse in 72 frames |
| ink: written, moved by the lasso, erased | yes, yes, yes | yes, yes (no on the first run), yes |
| tile draw | (PDFKit's own) | 5–6 ms (vector), 13–18 ms (scan) |

What it says:
- **Both are native-smooth.** Neither drops frames in a pinch, a scroll or a fling the way the web reader's handover
  did. The relayout, the swap and the jump at the end of a pinch do not exist in either.
- **A had one long stall.** PDFKit held the main thread 1.26 s at the start of its first pinch, and sharpened a
  scanned page up to 1.4 s after a pinch.
- **B never stalled** (nothing over 84 ms without screenshots). Its weak spot is CATiledLayer's laziness: it draws only
  tiles already in view. Scrolling at 250% shows the fitted picture under undrawn tiles for about a second (0.4 of
  the pixels at 250%). That is fixable in B: our own tile manager with a margin and prefetch, the same as the web
  reader's bands, or a second picture at twice the fitted size under the tiles when zoomed past 150%.
- **The simulator's limits.** It runs at 60 Hz on a Mac's processor. The iPad's 120 Hz and its own CPU and GPU
  were not seen. CATiledLayer and PDFKit both draw on background threads, so the main-thread stall above is the
  number that should transfer.

## Recommendation: B, with PDFKit's document model for text and links

B, the tiled scroll view, for these reasons:
- **Control of every pixel.** We decide what shows under a tile and when, the dark theme's turn, the tags beside a
  page, the boxes, the read point. PDFView decides those for itself.
- **No main-thread stall**, against A's 1.26 s.
- **One page view for notebooks and books.** The notebook surface is already a `UIScrollView` of pages with our own
  ink engine (live strokes, eraser, lasso, shapes, undo, the sheet model and storage). A PDF page becomes a sheet whose
  paper is the PDF's page.
- **The text and the links still come free.** They come from `PDFDocument` and `PDFPage`, used as a model without
  `PDFView`: `selection(from:to:)`, `selectionForWord(at:)`, `selectionsByLine()`, `bounds(for:)`, `characterIndex`,
  `string`, `annotations` (links), `findString`. A is only ahead in that its selection loupe and handles come
  ready-made.

Two changes to B before porting:
1. **Our own tiles in place of CATiledLayer.** Bands drawn on a pool of threads (the web reader's `pages.rs` way,
   natively), with a margin of half a view, kept per level until the next level covers the view. The aim is to
   remove the 1.28 s of coarse frames when scrolling zoomed in. A second picture at twice the fitted size goes under
   the tiles past 150%.
2. **The ink at the zoom's scale.** The canvases redraw at the zoom's scale when it ends (the prototype sets
   `contentScaleFactor`). The live stroke stays on the one canvas that stands still over the view, as the notebook
   surface does.

## Each feature, and how it moves

A spec from the page (`ink_surface` with `kind: "pdf"`) carries:
- where the view lies and its holes;
- the file's path in the store, the page sizes, the zoom, the place to open at;
- the marks (highlights, boxes, the ruler, the read point, portals, search hits), all in fractions of a page;
- the theme's colours and `tagRoom`.

The surface answers with events on the `onSurface` channel. Commands go by `ink_surface_do`.

| Feature | Native | How |
|---|---|---|
| Text selection and copy | yes | A held finger or a double tap selects through `PDFPage.selectionForWord(at:)` and drags by `selection(from:to:)`. It is drawn as layers from `selectionsByLine()` quads, with handles and loupe. Copy is through `UIEditMenuInteraction`. The page hears `selection { text, page, quads, rect }`, quads in the web reader's `Quad` form. |
| Search and its hits | the drawing | The search stays in JS (pdf.js's text, the same results on the Mac). The hits go to the surface as marks (`hit`, `cur`). `go` brings the current hit into view; the surface may also use `findString` if JS's text is not loaded. |
| Links | yes | From `PDFPage.annotations` (`PDFAnnotationSubtype.link`: a URL or a destination), read as a page comes near. A tap inside a page goes there natively and tells the page (`link { from, to }`) so the trail (back and forward) is kept. A URL is told to the page, which opens it. |
| Cross-book portals | the drawing | They are JS data. Their marks are drawn by the surface; a tap says `mark { key }` and JS opens the book beside, as today. |
| Highlights and boxes | the drawing | Marks drawn as vector layers in the page's coordinates, so they are sharp at any zoom. A box is drawn by a held finger as the notebook surface already does (`box` event). Tags beside the first box are drawn in the gutter (`tagRoom`). |
| Extracts from a selection or a box | the actions stay in JS | The surface says what was selected or boxed. The `passage` and `card` bar (`.pend`) stays web, put at the rect the surface gives, and is a hole in the surface. `makeSection` and `cardOrClip` are unchanged. |
| The read point and section overlays (ruler, done-for-today point, following) | the drawing | Marks of their own kinds. The surface says the page and fraction at the view's foot (`place`), which is what the read point reads today. |
| Page jump and the page counter | yes | `place { page, y, x, zoom }` is said when a scroll or zoom settles, and throttled to a few a second while it moves (for the counter only). `go { page, y, x }` is a jump; the jump's waiting for the page's picture (`whenSeen`) is native. |
| The dark theme's turn | yes | Drawn turned in the tile (after `drawPDFPage`, a white fill with the difference blend, then the 0.92 by a grey under it), so it costs nothing per frame. The fitted pictures likewise. |
| The book-head rows (title, notes, bar) | stay web | The surface lies under them with `pad.top` room. It says its offset while it moves, and the rows follow by a transform only. Pulling them in and out (`pullsStay`) reads that offset. |
| Panes beside and stacked | yes | One surface a pane, by id, as notebooks already do. A pane resized sends a new rect, and the surface lays out again at the same place. |
| Kept zoom and position | the store stays in JS | `bookZooms`, `places` and the trail are JS's, from the surface's `place` events. On opening, the spec's `open` and `zoom`. |
| The PDF's opening and big files | yes | The surface opens the file from the store's path (`page_file`); the 417 MB scan opened in 120 ms in B. pdf.js is no longer needed on iOS for drawing. It may stay in a worker for the text JS's search and the lens's reading use. |
| Ink: written, erased, lasso, shapes, undo | yes | The notebook surface's engine, with a sheet a PDF page (`p.<hash>.<page>`, as today). It has one standing canvas for the live stroke and strokes drawn by us. Storage and sync are unchanged. |
| Overlays from the page (menus, sheets, notices) | holes | `holesOver`, as the notebook surface does. A full-cover sheet veils the surface with its picture (`surfacePicture`). |

**Sync, in short.**
- The page owns the data: marks, highlights, portals, places, the trail, the zoom stored, and every action (extract,
  card, bookmark).
- The surface owns the pixels and the gestures: scroll, zoom, selection, box, ink.
- The page tells the surface what changed, never per frame.
- The surface tells the page the place when a gesture settles, selections and boxes when they end, taps on marks and
  links, and ink as today.
- Commands from the page: `go`, `zoom` (animated), `select` (clear or set), `flash` a mark, `picture`.

## Phase 3 as built (marks)

- The spec carries `marks`: `hl` (a quad of a highlight, its ink), `box` (a passage's box, its tag on the first, `cur`,
  `dis`, `flash`), `pend` (a box drawn and not yet made, its number), `rule`, `read`, `bm`, `portal`, all fractions of a
  page; and `accent`, `fg`, `paper` from the page's theme. `PdfMarks.swift` draws each page's marks as shape and text
  layers in the page's points (`markLayer`, over the tiles, under a selection), redrawn only when a page's marks change.
- A tap says `pdftap` with the page, the fraction and the point on the glass (`gx`, `gy`); a tap off the pages says page
  0. The page answers: a link, else a portal (opened beside), else a passage's box (its menu), else a highlight (its
  menu: passage, card, clear, the four inks). Any tap lets go of the boxes drawn and not made.
- A finger held where there is no word draws a box (dashed, live) and says `pdfbox` with its fractions and its rect on
  the glass; the page adds it to the boxes drawn and puts its `.pend` bar (`passage`, `card`) under it, a hole in the
  surface. The keys on a book (`h`, `b`, `v`, `e`, `m`) work as on the web reader; `v` takes its line from the place
  the surface says.

## The ink in the page's tiles (2026-11-22: the design that replaces the layers)

The layers over a page (a whole-page ink picture, a sharp one for the part in view, patches over both, masks between
them, each nudged onto the screen's pixels) were four copies of the ink kept in step, and between them strokes
shook while others were written and an erased one stayed, blurred, until the lift. The user: "this just feels like
wrong architecture, very un-simple." It is replaced by one copy:

- **One copy, in the tiles.** Every picture of a page the surface draws (its small and fitted pictures and each
  level's bands) is the page and its ink in one pass, at that picture's own pixels: the PDF page, then the ink
  (highlighters multiplied, pens over), then the dark theme's turn over both. No ink pictures, no masks, no
  patches, no nudging: a tile is on the screen's pixels as the page is.
- **A change redraws what it touched.** A stroke kept, an erase's hit, the lasso's move, undo and redo, the store's
  strokes arriving: the page's ink is newer, and the touched rect is told to the surface. Its tiles and pictures on
  the glass under that rect are drawn again off the main thread with the ink as it is now (one batch a page at a
  time: what changes while one is drawn goes into the next, so an eraser's hits come at most once a frame), and
  each new tile takes its old one's place in one transaction. Nothing else on the page changes a pixel.
- **The live stroke goes with its tile.** The stroke being written stays on the glass (the canvas, unseen ink and
  ilmi's live layer, as now) until the tiles under it have been drawn with it, and goes in the same transaction
  they appear in.
- **Zoom is the page's.** Ink is in the pyramid's levels like the print, so a zoom shows the coarser level of both
  until the sharp one comes, and they always match.
- **The engine is the notebook's.** The ink's model, the Pencil, the tools, undo and the store are `NoteSurface`'s
  as before (a guest of the book's surface, its sheets clear views used for places and the lasso's held picture);
  it no longer draws. It tells the surface what changed and gives it the page's strokes to draw.
- **Notebooks, the same.** A notebook's sheet is drawn in tiles too: bands of the screen's pixels as it is laid out,
  each its paper and its ink in one picture (`Paint.make`), over its whole picture (what shows where a tile is not
  yet). A change draws again the tiles under it, those in view first, in a lane of their own, in one transaction,
  and the stroke being written leaves the glass with them; the whole picture comes after. A zoom's end lays the
  sheets out anew and their tiles of the size before stay, stretched, until the new ones cover what is in view. The
  picture of the part in view and the patches over it are gone.
- **What the page lays over the pages** is cut out of the surface: holes that overlap are cut as one (the even-odd
  rule showed again what lay inside two: the contents palette's list hidden under a book's pages). Something laid
  over most of the pages that is not known to be over them (a palette's or a dialog's shade) cannot be cut to: the
  surface stands aside and the page shows a picture of it in its place, under the shade, as a notebook's did.

## Phase 4 as built (ink)

- The notebook surface's engine is the book's, not a copy: a `NoteSurface` made `over` a `PdfSurface` (a guest)
  shares the book's view, scroll view and content. It has no layout, paper or scroll of its own. Its sheets are
  clear views over the book's pages (`lay`, told by the book after each layout and on a dark turn), each in its
  page's own points and named `p.<hash>.<page>`: the sheets the web reader's canvases kept, so storage, sync and the
  store's door (`want`, `ink_fill`, `quiet`, `ink_take`) are unchanged. The plugin holds it among its surfaces
  (`adopt`), so undo, redo, the lasso's menu, the tools and keeping reach it as they reach a notebook's.
- What differs is only where: a sheet's points to its view's are its own (`sOf`, a book's pages being of any size);
  the book's zoom is its scroll view's own and stays, so the screen's points to a sheet's are `ks` (that times the
  zoom), the Pencil writes whenever no zoom is going on (`steady`), the canvas is told the zoom at the end of each
  (`zoomEnded`), and what PencilKit hands over is taken into a sheet through the views (`canvasTo`).
- Pictures (`guestRefresh`): a page with nothing written on it has none. One with ink has its whole picture at the
  fitted size and, zoomed in, the part in view drawn at the zoom (a pixel to a pixel), where there is ink in view;
  while a zoom goes on they are stretched. They are bare and laid on the page as ink is (multiplied; screened on a
  dark page).
- PencilKit's canvas zooms no more than 10 (told 15.2, it stays at 10). The canvas over a book or a notebook is
  told a zoom of the screen's points to the sheet's times its own oversampling (up to 2); past 10 every stroke kept
  was read at the zoom it was told and so moved down and right of where it was written, the farther from the
  view's corner the more. Now the oversampling is lowered to keep the zoom within 10 (at least one pixel to the
  screen's), and what PencilKit hands over is read at the zoom the canvas has (`placeCanvas`, `pkMost`).
- A book's page lies wherever its scroll view leaves it, a fraction of a pixel off as often as not: its pictures
  are drawn on the screen's own pixels as the page lies at rest (`phase`: the fraction is read at rest and the
  pictures' edges put where the screen's are), so a thin line is not drawn again between pixels, wider and paler
  than the stroke written. (Moving the pictures the fraction instead moved each stroke up to half a pixel off
  where it was written, which a thin line's darkest pixel shows.)
- A pen's stroke kept is drawn 0.08 px wider than its outline (`Paint.edgeGrow`): the stroke being written is a
  shape the screen draws, whose edge reaches a little past the outline.
- A page's pictures are clear where nothing is written, so one does not hide another under it: the whole picture
  (coarse at a zoom) is cut away under the part drawn at the zoom and under the patches, and that part under the
  patches (`veil`). Without it the coarse picture showed round the sharp one, a blur round the ink at every zoom
  (on the iPad at 7.5 screen points to the page's), and an erased stroke showed through its patch for a moment.
- Since 2026-11-22 the native page view is the default on an iPad; `pages: web` in the tweaks (stored `0`) brings
  the web reader back. A smoke opens books in the web reader unless `ILMI_PAGES=native` (each native part says so).
- The book's own gestures are a finger's: its tap and held finger (`PdfText`) take no Pencil, and none where a
  finger writes. The Pencil no longer scrolls the book; fingers do.
- The specs the page tells the surface are numbered; one older than the last taken is not taken (two `ink_pdf`
  calls at once may arrive the other way round: a highlight cleared was drawn again by the older spec).

## Phases after this one

1. **The surface for PDFs, B with our own tiles:** drawing, zoom, scroll, the fitted pictures, the dark turn, place
   events, `go`, `zoom`, holes, panes. Behind a setting, the web reader kept.
2. **Ink on it:** the notebook surface's engine shared, not copied. The ink agent's files are touched with them.
3. **Marks:** highlights, boxes and their tags, the ruler, the read point, portals, search hits.
4. **Text:** selection, copy, the edit menu's actions, links and the trail.
5. **The checks:** `zoomfeel`'s measures moved native (`CADisplayLink`: frames late, frames coarser than they settle,
   time to sharp), the device's zoom log likewise, then the setting removed on iOS.

## The ink after 2026-12-30: no PencilKit canvas

What the sections above say of a canvas over the pages (`placeCanvas`, `canvasTo`, `pkMost`, `zoomEnded`, unseen ink)
is history. A PencilKit canvas took the Pencil unseen and handed over a stroke of its own some time after the lift, for
which ilmi's was then put in. What happened in between went wrong: a scroll moved the stroke, one never handed over
stayed on the glass and put the ones after it out of step.

- **One recogniser, one stroke.** `PenWatch` hears the Pencil; `LiveInk` draws the stroke in its sheet's own points, in
  a layer among the pages, so it scrolls and zooms with them; at the lift that same stroke is the sheet's, in the same
  turn, with a step to undo. It is still a `PKStroke`, so what is stored and synced is unchanged. (A typed note's areas
  and the web reader's canvases keep PencilKit's.)
- **A stroke leaves the glass by version.** Every change to a sheet has a number no other has. The layer waits for the
  tiles of the number that has it (`inkShown`), and goes in the transaction they come in.
- **The Pencil stops the pages.** Coming down it ends a palm's scroll or pinch, a coast, or a zoom on its way.
- **The store's word is merged, never refused** (`fill`, `merge`): what was written here and not yet kept stays. The
  page counts as given only what the surface holds (`bases` in `ink.ts`): a stroke of the store's it lacks is one it is
  given next, not one it erased.
- **What was not kept outlives its sheet.** A book left within the 2.5 s before a keep leaves its strokes with the
  plugin (`left`); the page is told (`quiet`) and takes them, or the sheet made again takes them up.
- **Undo is by difference.** A step takes away what it brought and puts back what it took: strokes that came from
  another device meanwhile stay, and the history is not wiped by them.
- **Dark pages are turned as the web reader turns them** (`invert(0.92) hue-rotate(180deg)`, in one vImage pass), so
  red ink is red on both, and does not change colour at the lift.
- **What rides on the pages** (the lasso's menu, a box's bar) goes while they move and is put where they are after.
