// A written notebook's pages as one surface of the system's own (milestone 87).
//
// Until now a notebook's pages were the page's (the web view's), with a PencilKit canvas a sheet kept over them and
// told where to lie: two things drawn by two processes, kept in step through a scroll and a pinch by ever more
// careful means (85, 86), and still not a scroll and a zoom that felt like the glass's own. Here the pages are one
// `UIScrollView`, laid over the web view where the page says its pages go. The scroll, its coasting, the pinch about
// the fingers, the give at either end are UIKit's and nothing of ours runs while they move. What scrolls is one view
// holding every sheet; a sheet is its paper and its ink in one picture (`Paint.swift`), so they cannot part.
//
// The zoom. The scroll view zooms that one view (a transform, the pictures stretched) while the fingers are down.
// When it ends, in the same turn of the main thread, the sheets are laid out at the zoom it ended at (every sheet on
// whole pixels of the screen, as 86 had them), the scroll view's own zoom is one again, and its offset is where the
// same place of the same sheet was: nothing moves, and the pictures are made again at the new size, sharp, a moment
// later. The room round and between the sheets grows with the zoom, so what is laid out is what was stretched.
//
// The ink. The Pencil is heard by one recogniser (`PenWatch`) and by nothing else: the stroke being written is drawn
// from its touches (`Live.swift`) in a layer among the sheets, in its sheet's own points, so it scrolls and zooms with
// them; when the Pencil lifts, that stroke, in the same turn, is the sheet's (still a `PKStroke`: what is stored and
// synced is unchanged) and a step to undo. Its layer stays until the tiles that show it are on the glass (`inkShown`,
// by the version of the sheet each batch was drawn from) and leaves in the transaction they come in: never a frame
// with neither, never one with both. (Until 2026-12-30 a PencilKit canvas took the Pencil too, unseen, and handed over
// a stroke of its own some time after the lift, for which ilmi's was then put in: a scroll begun in between moved the
// stroke, one it never handed over stayed on the glass for good and put every one after it out of step.) The
// eraser, the lasso, shapes, undo and redo work on the sheet's strokes.
//
// Memory. A sheet near the view has a picture of the whole of it, as many pixels as the screen shows it with up to a
// count by the device's memory; zoomed in past that, the picture stays as it is and the part in view is drawn again,
// a pixel for a pixel, over it. A sheet far from the view has none: it is a plain view the colour of its paper. A
// sheet's strokes are asked of the page as it comes near (`want`), and kept from then on.
//
// A pageless notebook (88) is one sheet. Its sheets are still what is kept and synced, each a sheet's height of the
// long one, but nothing here shows where one ends: they lie with nothing between, the ruling runs through, and the
// long sheet is drawn only as far as what is written on it and a little more (`PaperArgs.runLength`), the last sheet
// cut there. It grows a few lines at a time as it is written toward its foot (`reach`): only the content's height
// and the last sheet's frame change, so nothing on the glass moves. A stroke is kept on the sheet its top lies on and
// may run on over the next; the eraser and the lasso reach across where two sheets meet, and what the lasso holds
// goes, together, to the sheet its top lies on (`commit`).
//
// What the page lays over the pages (a menu, page setup, the overview, a notice) shows through holes cut in this
// view, which takes no touch there. The page says where the surface lies and what it holds (`surface`), and asks it
// to go to a page or a zoom (`surfaceDo`); the surface says the page in view and the zoom, a box drawn by a held
// finger, a passage's tag pressed, and everything the canvases over a PDF's pages say of the Pencil.
//
// A book's pages (the native page view, phase 4). The same engine writes on a PDF's pages: a `NoteSurface` made
// `over` a `PdfSurface` is its guest. It has no scroll view, layout or paper of its own; it lies in the book's: its
// sheets are clear views over the book's pages, laid where the book lays them (`lay`), each in its page's own points
// (`p.<hash>.<page>`, the sheets the web reader's canvases kept: storage and sync are unchanged), drawn bare and laid
// on the page as ink is (multiplied, or screened on a dark page). The Pencil, the live stroke and its smoothing, the
// eraser, the lasso, shapes, undo and what the page asks of a sheet are this file's, unchanged. A guest draws
// nothing: the book draws each page's ink into its own tiles with the page (`PdfSurface`, `inkOf`), and a guest
// tells it what changed (`onInk`); the stroke just written leaves the glass when the book says the tiles under it
// show it (`inkShown`). What differs is where: the book's zoom is its scroll view's own and stays, and a sheet's points to the screen's are its own (`sOf`), the book's pages being of any size.

import PencilKit
import UIKit

struct PadArgs: Decodable, Equatable {
  var top: Double
  var side: Double
  var bottom: Double
}

struct PlaceArgs: Decodable, Equatable {
  /// A page by its place in the notebook, from 1, how far down it (0 to 1), and how far across the pages the middle of the view is.
  var page: Int
  var y: Double
  var x: Double?
}

/// A passage's box on a page (by its place, from 1), in fractions of the page; `tag` is what stands beside it, none for no tag.
struct MarkArgs: Decodable, Equatable {
  var key: String
  var page: Int
  var x: Double
  var y: Double
  var w: Double
  var h: Double
  var tag: String?
  var cur: Bool?
  var dis: Bool?
  var flash: Bool?
  /// A box drawn and not yet made into anything: its number among them, when there are several.
  var pending: Bool?
  var no: Int?
}

struct HoleArgs: Decodable, Equatable {
  var x: Double
  var y: Double
  var w: Double
  var h: Double
  var r: Double?
  /// It lies on the pages (the lasso's menu, a box's bar): gone while they move.
  var rides: Bool?
}

struct SurfaceArgs: Decodable {
  var id: String
  /// Where it lies, on the page. None takes it away.
  var at: Box?
  /// The notebook's id: a sheet's strokes are kept under `p.<key>.<sheet>`.
  var key: String?
  var sheets: [Int]?
  var paper: PaperArgs?
  var look: LookArgs?
  var pad: PadArgs?
  /// The zoom it opens at, and where; read when it is made.
  var zoom: Double?
  var open: PlaceArgs?
  var marks: [MarkArgs]?
  var holes: [HoleArgs]?
  /// A pageless notebook's: how far down its long sheet the lowest thing written reaches, as the store has it.
  var foot: Double?
  /// Whether `add page` stands under the last sheet.
  var add: Bool?
  /// Room beside the pages for a passage's name: less, and its tag is a § in the gutter.
  var tagRoom: Double?
  /// Not shown, and taking no touch: the page shows a picture of it in its place, under something it has laid over all of it.
  var veiled: Bool?
}

/// Something asked of a surface: `go` to a place, `zoom` to a zoom (or a step `by`), `settle` (a dev run's: every picture made).
struct SurfaceDoArgs: Decodable {
  var id: String
  var op: String
  var place: PlaceArgs?
  var zoom: Double?
  var animated: Bool?
  /// (the checks) a point of a sheet, fractions of it, and a line down it to `y2`.
  var page: Int?
  var x: Double?
  var y: Double?
  var y2: Double?
  var lines: [[Double]]?
  var ms: Double?
}

struct LeafState: Encodable {
  let id: String
  let sheet: Int
  /// Where it lies on the glass, in the screen's pixels.
  let device: Box
  let strokes: Int
  let loaded: Bool
  let dirty: Bool
  /// The pixels its picture has across and down; none when it has no picture. `fine` the part in view drawn over it, in pixels.
  let rest: [Int]?
  let fine: [Int]?
  let patches: Int
  /// The pixels of its picture to a pixel of the screen where it lies: 1 is a pixel for a pixel.
  let drawn: Double?
  let current: Bool
  /// How many of its strokes are drawn by us, and by PencilKit.
  let ours: Int
  let theirs: Int
}

struct SurfaceState: Encodable {
  let id: String
  /// On the glass, in the web view's points and in the screen's pixels.
  let at: Box
  let device: Box
  /// The zoom the sheets are laid out at, the scroll view's own over it (1 at rest), and their product.
  let base: Double
  let stretch: Double
  let zoom: Double
  let offset: [Double]
  let content: [Double]
  let inset: [Double]
  let phase: String
  let page: Int
  let pages: Int
  let sheets: [LeafState]
  /// The zoom strokes are written at, 1, and the strokes on the glass whose tiles are still to come.
  let canvas: [Double]
  /// The bytes the pictures hold, about.
  let memory: Int
  let holes: Int
  /// The passages' boxes drawn on it, and the boxes drawn and not yet made into anything.
  let marks: Int
  let pendings: Int
  /// Each tag, on the page; `add page`, on the page; the last box drawn and not yet made into anything.
  let tags: [Box]
  let add: Box?
  let pending: Box?
  /// A pageless notebook's long sheet: how long it is drawn, in the sheet's points, and how many of its sheets that shows; none for pages.
  let length: Double?
  let shown: Int
  /// How many pictures are being made.
  let making: Int
  /// When the last zoom ended and when every picture was sharp again after it, in milliseconds between.
  let sharpAfter: Double?
  let blend: String?
  /// The paper it was told, and whether it is dark.
  let paper: PaperArgs
  let dark: Bool
  let colours: [String]
}

/// Over the web view, where the page's pages go: takes no touch where the page has laid something over it.
final class SurfaceView: UIView {
  weak var surface: NoteSurface?
  var holes: [(CGRect, CGFloat)] = []
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    if isHidden || alpha < 0.01 || !bounds.contains(point) { return nil }
    if holes.contains(where: { $0.0.contains(point) }) { return nil }
    if event == nil || event?.type == .touches { surface?.arm(point) }
    return super.hitTest(point, with: event)
  }
}

/// The scroll view: what stands still over the pages is put back where the view is at every layout.
final class Pane: UIScrollView {
  weak var surface: NoteSurface?
  override func layoutSubviews() {
    super.layoutSubviews()
    surface?.pin()
  }
}

/// A sheet: its strokes, and the pictures of it.
final class Leaf: UIView {
  let sheet: Int
  var id: String
  /// (a book's page's sheet) The view's points to a point of the page, and the page's size in its points.
  var sc: CGFloat = 1
  var pts = CGSize(width: 612, height: 792)
  var index = 0
  var model: [PKStroke] = []
  var geoms: [Geom] = []
  var cache: [StrokeMark: Geom] = [:]
  /// The strokes left out of its pictures: what the lasso has lifted.
  var lifted = Set<Int>()
  /// What the page last gave it or took from it.
  var given: [StrokeMark] = []
  var loaded = false
  var asked = false
  var dirty = false
  var stepped = false
  var quiet: DispatchWorkItem?
  /// Moves with every change to what it shows: no two changes of any sheet have the same (a sheet made anew never
  /// goes back to a number a picture was drawn from).
  var ver = 0
  private static var ticks = 0
  func change() { Leaf.ticks += 1; ver = Leaf.ticks }
  /// What the store said while the Pencil was down on it: taken when it lifts.
  var waiting: PKDrawing?
  /// How far down its lowest stroke reaches, in its points: past its own foot on a pageless notebook's.
  var low: CGFloat = 0
  /// Its whole picture (under its tiles: what shows where they are not yet), and its tiles: bands of the screen's
  /// pixels as it is laid out, each the paper and the ink in one picture, by place (`x,y`, pixels), in `tileBox`.
  let rest = CALayer()
  let hair = CALayer()
  var restKey: [Int]?
  var restAsked: [Int]?
  let tileBox = CALayer()
  var tiles: [String: CALayer] = [:]
  var tileAsked = Set<String>()
  /// The layout the tiles are of (the screen's points to a point of the sheet, ×10⁵), and those of the one before,
  /// stretched to this one until these cover what is in view.
  var tileLayout = 0
  var tileS: CGFloat = 0
  var staleBox: CALayer?
  /// What changed of it since a while ago (each the version it made and the rect, its points; none: all of it), what
  /// is not yet drawn again, and whether a batch is being drawn.
  var inkChanges: [(ver: Int, rect: CGRect?)] = []
  /// The newest change no longer in the list: of a picture older than it, nothing is known but that it may be old.
  var inkFloor = 0
  var inkPending: CGRect?? = nil
  var inkBusy = false

  /// `bare`: a book's page's, which draws nothing itself.
  init(sheet: Int, id: String, bare: Bool = false) {
    self.sheet = sheet
    self.id = id
    super.init(frame: .zero)
    isUserInteractionEnabled = false
    isOpaque = !bare
    clipsToBounds = !bare
    if bare { return }
    rest.actions = ["contents": NSNull(), "bounds": NSNull(), "position": NSNull(), "frame": NSNull(), "hidden": NSNull()]
    rest.contentsGravity = .resize
    rest.minificationFilter = .trilinear
    rest.isOpaque = true
    layer.addSublayer(rest)
    tileBox.actions = ["sublayers": NSNull(), "transform": NSNull(), "bounds": NSNull(), "position": NSNull()]
    tileBox.anchorPoint = .zero
    tileBox.zPosition = 1
    layer.addSublayer(tileBox)
  }

  required init?(coder: NSCoder) { fatalError("no coder") }

  /// A sheet has its edge, a hair's width, as a page of the reader's has.
  func edge(dark: Bool, run: Bool) {
    // (sheets that run on as one have no edge between them)
    hair.isHidden = run
    hair.borderWidth = 1 / UIScreen.main.scale
    hair.borderColor = (dark ? UIColor(white: 1, alpha: 0.16) : UIColor(white: 0, alpha: 0.16)).cgColor
    if hair.superlayer == nil { hair.zPosition = 4; hair.actions = ["bounds": NSNull(), "position": NSNull()]; layer.addSublayer(hair) }
    hair.frame = bounds
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    hair.frame = bounds
    CATransaction.commit()
  }

  func bytes() -> Int {
    var n = 0
    if let k = restKey, rest.contents != nil { n += k[1] * k[2] * 4 }
    for t in tiles.values { if let c = t.contents { let i = c as! CGImage; n += i.width * i.height * 4 } }
    return n
  }
}

private enum Doing {
  /// (`before`: each sheet it has reached, by its number, as it was)
  case erase(before: [Int: [PKStroke]], last: CGPoint)
  case loop(points: [CGPoint], shown: [CGPoint])
  case drag(before: [PKStroke], at: [Int], from: CGPoint, moved: Bool)
  case resize(before: [PKStroke], at: [Int], origin: CGPoint, from: CGPoint, moved: Bool)
}

final class NoteSurface: NSObject, UIScrollViewDelegate, UIGestureRecognizerDelegate, PenEars {
  let id: String
  unowned let plugin: InkPlugin
  let view: UIView
  let scroll: UIScrollView
  let content: UIView
  /// Written on a book's pages: the book's surface lays them out and scrolls them (`over`).
  let guest: Bool
  /// What is drawn over the sheets and scrolls with them: the passages' boxes and tags, the lasso's, the eraser's reach.
  let marks = UIView()
  /// The stroke being written, drawn by ilmi (`Live.swift`), in its sheet's points.
  private(set) lazy var live: LiveInk = {
    let v = LiveInk(place: { [weak self] in self?.penPlace() }, hang: { [weak self] in self?.hang($0) }, wrote: { [weak self] in self?.wrote = $0 })
    v.asPage = guest
    return v
  }()
  /// A stroke on the glass that its sheet's tiles do not show yet: its layer, and each sheet it lies on with the version that has it.
  private final class OnGlass {
    let box = CALayer()
    weak var leaf: Leaf?
    var needs: [Int: Int] = [:]
  }
  private var writing: OnGlass?
  private var glass: [OnGlass] = []
  /// The stroke whose keeping is going on: the sheets changed by it are what it waits for (`put`).
  private var keeping: OnGlass?
  private var wrote: PKStroke?
  /// (a book's) The page is dark: ink is turned as its print is.
  private var bookDark = false
  let addButton = UIButton(type: .custom)
  private var watch: PenWatch?

  private var key = ""
  private var order: [Int] = []
  private var leaves: [Int: Leaf] = [:]
  private var paper = PaperArgs(kind: "ruled", w: 612, h: 792, rule: 24, left: 0, right: 0, top: 72, bottom: 24, lines: [], run: false)
  private var look = LookArgs(paper: "#ffffff", rule: "#c3cfdd", dot: "#a9b7c8", margin: "#e7b9b9", desk: "#e8e8e8", dark: false, accent: "#b8860b", fg: "#222222", line: "#cccccc", tag: "#ffffff")
  private var pad = PadArgs(top: 22, side: 30, bottom: 80)
  private var markSpecs: [MarkArgs] = []
  private var holeSpecs: [HoleArgs] = []
  private var showAdd = false
  private var tagRoom: CGFloat = 210

  /// The zoom the sheets are laid out at: the scroll view's own zoom is over it, and 1 at rest.
  private(set) var base: CGFloat = 1
  private let zmin: CGFloat = 0.5
  private let zmax: CGFloat = 4
  private let fitMax: CGFloat = 1600
  private let gapAt: CGFloat = 18
  private var lastZoom: CGFloat?
  /// Laid out: each sheet's width and height, the points of the screen to a point of the sheet, where the sheets begin, the room between them.
  private var pageW: CGFloat = 0
  private var pageH: CGFloat = 0
  private var s: CGFloat = 1
  private var left: CGFloat = 0
  private var top: CGFloat = 0
  private var gap: CGFloat = 0
  private var laidFor = CGSize.zero
  private var rebasing = false
  private var settling = false
  private var made = false
  private var opening: PlaceArgs?

  private var down = false
  private weak var active: Leaf?
  private weak var lastActive: Leaf?
  private var doing: Doing?
  private var spent = false
  private var picked: (leaf: Leaf, at: [Int])?
  /// What the lasso's hold moved from sheet to sheet of a pageless notebook, so that what it holds is kept on one:
  /// each sheet as it was and as it is. Nothing a person did or sees, so no step of its own to undo: it is part of
  /// whatever is done next with what is held (one step with it), and is put back as it was when the lasso lets go
  /// with nothing done. Until then it is not the store's either (`taken`).
  private var regroup: [(leaf: Leaf, before: [PKStroke], after: [PKStroke])] = []
  private let held = CALayer()
  private var heldRegion = CGRect.zero
  private var resting: DispatchWorkItem?
  private var grown: Int?
  /// A pageless notebook's long sheet: how long it is drawn, in the sheet's points (0 for pages), and the lowest thing the store has on it.
  private var runLen: Double = 0
  private var runFoot: Double = 0
  /// A pageless notebook's one edge, a hair's width round the whole long sheet, as a page has round itself.
  private let runEdge = CALayer()
  private let loop = CAShapeLayer()
  private let outline = CAShapeLayer()
  private let grip = CAShapeLayer()
  private let reach = CAShapeLayer()
  private let ghost = CAShapeLayer()
  private var boxFrom: CGPoint?
  private var boxLeaf: Leaf?
  private var tagRects: [(key: String, rect: CGRect)] = []
  private var pendingRect: CGRect?
  private var markLayers: [CALayer] = []
  private var moving = false
  private var touchedAt: TimeInterval = 0
  private var saidAt: TimeInterval = 0
  private var sayLater: DispatchWorkItem?
  private var said = ""
  private let painters: OperationQueue = {
    let q = OperationQueue()
    q.maxConcurrentOperationCount = 2
    q.qualityOfService = .userInitiated
    return q
  }()
  private var making = 0
  private var zoomEndedAt: TimeInterval = 0
  private var sharpAfter: Double?
  private var hold: UILongPressGestureRecognizer!
  private var tap: UITapGestureRecognizer!
  private var twice: UITapGestureRecognizer!
  private var two: UITapGestureRecognizer!
  private var three: UITapGestureRecognizer!

  private var screen: CGFloat { view.window?.screen.scale ?? UIScreen.main.scale }
  private func onPixel(_ v: CGFloat) -> CGFloat { (v * screen).rounded() / screen }
  /// The most pixels a sheet's whole picture has: past it the picture is coarser than the screen, and the part in view is drawn over it.
  private static let cap: CGFloat = ProcessInfo.processInfo.physicalMemory >= 7_000_000_000 ? 6_000_000 : 4_000_000

  init(id: String, plugin: InkPlugin) {
    self.id = id
    self.plugin = plugin
    let v = SurfaceView(), p = Pane()
    view = v
    scroll = p
    content = UIView()
    guest = false
    super.init()
    v.surface = self
    view.clipsToBounds = true
    p.surface = self
    scroll.delegate = self
    scroll.frame = view.bounds
    scroll.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    scroll.contentInsetAdjustmentBehavior = .never
    scroll.minimumZoomScale = zmin
    scroll.maximumZoomScale = zmax
    scroll.bouncesZoom = true
    scroll.alwaysBounceVertical = true
    scroll.decelerationRate = .normal
    scroll.delaysContentTouches = false
    scroll.canCancelContentTouches = true
    scroll.scrollsToTop = false
    scroll.panGestureRecognizer.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
    scroll.pinchGestureRecognizer?.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
    view.addSubview(scroll)
    scroll.addSubview(content)
    setUp()
  }

  /// A book's pages written on: in the book's surface's own view, scroll view and content.
  init(id: String, plugin: InkPlugin, over book: UIView, scroll sv: UIScrollView, content c: UIView) {
    self.id = id
    self.plugin = plugin
    view = book
    scroll = sv
    content = c
    guest = true
    super.init()
    made = true
    // (the Pencil writes; fingers scroll and zoom)
    scroll.panGestureRecognizer.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
    scroll.pinchGestureRecognizer?.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
    setUp()
  }

  private func setUp() {
    marks.isUserInteractionEnabled = false
    content.addSubview(marks)
    marks.layer.zPosition = guest ? 30 : 5
    addButton.setTitle("add page", for: .normal)
    addButton.titleLabel?.font = .systemFont(ofSize: 14, weight: .medium)
    addButton.layer.cornerRadius = 6
    addButton.addTarget(self, action: #selector(addPressed), for: .touchUpInside)
    addButton.isHidden = true
    content.addSubview(addButton)
    for l in [loop, outline] {
      l.fillColor = nil
      l.strokeColor = UIColor(white: 0.5, alpha: 0.9).cgColor
      l.lineWidth = 1.5
      l.lineDashPattern = [6, 4]
    }
    grip.fillColor = UIColor.white.cgColor
    grip.strokeColor = UIColor(white: 0.42, alpha: 1).cgColor
    grip.lineWidth = 1.5
    reach.fillColor = UIColor(white: 0.5, alpha: 0.12).cgColor
    reach.strokeColor = UIColor(white: 0.45, alpha: 0.9).cgColor
    reach.lineWidth = 1
    ghost.lineWidth = 1.5
    ghost.lineDashPattern = [5, 4]
    held.actions = ["contents": NSNull(), "bounds": NSNull(), "position": NSNull(), "transform": NSNull()]
    held.zPosition = 3
    let w = PenWatch(target: nil, action: nil)
    w.ears = self
    scroll.addGestureRecognizer(w)
    watch = w
    let direct = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
    hold = UILongPressGestureRecognizer(target: self, action: #selector(held(_:)))
    hold.minimumPressDuration = 0.32
    hold.allowableMovement = 10
    tap = UITapGestureRecognizer(target: self, action: #selector(tapped(_:)))
    twice = UITapGestureRecognizer(target: self, action: #selector(tappedTwice(_:)))
    twice.numberOfTapsRequired = 2
    two = UITapGestureRecognizer(target: self, action: #selector(fingers(_:)))
    two.numberOfTouchesRequired = 2
    three = UITapGestureRecognizer(target: self, action: #selector(fingers(_:)))
    three.numberOfTouchesRequired = 3
    // (a book's own surface has its taps and its held finger: the text's, `PdfText`)
    for g in (guest ? [two, three] : [hold, tap, twice, two, three]) as [UIGestureRecognizer] {
      g.allowedTouchTypes = direct
      g.cancelsTouchesInView = false
      g.delaysTouchesBegan = false
      g.delaysTouchesEnded = false
      g.delegate = self
      scroll.addGestureRecognizer(g)
    }
    if let pinch = scroll.pinchGestureRecognizer {
      // fingers that pinched are not fingers that tapped
      two.require(toFail: pinch)
      three.require(toFail: pinch)
    }
    setTouchTypes()
  }

  func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }

  func gestureRecognizerShouldBegin(_ g: UIGestureRecognizer) -> Bool {
    if g === hold || g === twice {
      // where a finger writes, a finger resting or tapping on a sheet is writing
      if plugin.fingerWrites, leaf(at: g.location(in: content)) != nil { return false }
      if g === hold { return leaf(at: g.location(in: content)) != nil && !down }
    }
    return true
  }

  // ── what the page says ──

  func take(_ a: SurfaceArgs, on parent: UIView, above web: UIView, at frame: CGRect) {
    if view.superview !== parent { parent.insertSubview(view, aboveSubview: web) }
    var relay = false
    var repaint = false
    if let k = a.key, k != key {
      key = k
      runLen = 0
      runFoot = 0
      for l in leaves.values { l.id = "p.\(k).\(l.sheet)" }
    }
    if let p = a.pad, p != pad { pad = p; relay = true }
    if let p = a.paper, p != paper {
      if p.w != paper.w || p.h != paper.h || p.run != paper.run { relay = true }
      // (pageless anew: as long as what is written and a little more, whatever it was before)
      if p.run != paper.run { runLen = 0; grown = nil }
      paper = p
      repaint = true
      for leaf in leaves.values { leaf.edge(dark: look.dark, run: p.run) }
    }
    if let l = a.look, l != look {
      let turned = l.dark != look.dark
      look = l
      repaint = true
      scroll.backgroundColor = colour(l.desk) ?? .lightGray
      view.backgroundColor = scroll.backgroundColor
      for leaf in leaves.values {
        leaf.backgroundColor = colour(l.paper) ?? .white
        leaf.edge(dark: l.dark, run: paper.run)
        // ink is another colour on dark paper: every stroke is made ready again
        if turned { leaf.cache = [:]; regeom(leaf) }
      }
      addButton.setTitleColor(colour(l.fg) ?? .darkGray, for: .normal)
      addButton.layer.borderColor = (colour(l.line) ?? .gray).cgColor
      addButton.layer.borderWidth = 1
    }
    if let r = a.tagRoom { tagRoom = CGFloat(r) }
    if let add = a.add, add != showAdd { showAdd = add; relay = true }
    let keep = made ? place() : nil
    if let list = a.sheets, list != order {
      order = list
      var next: [Int: Leaf] = [:]
      for (i, n) in list.enumerated() {
        let l = leaves[n] ?? {
          let fresh = Leaf(sheet: n, id: "p.\(key).\(n)")
          takeUp(fresh)
          fresh.backgroundColor = colour(look.paper) ?? .white
          fresh.edge(dark: look.dark, run: paper.run)
          content.insertSubview(fresh, belowSubview: marks)
          return fresh
        }()
        l.index = i
        next[n] = l
      }
      for (n, l) in leaves where next[n] == nil { retire(l) }
      leaves = next
      relay = true
      // (a sheet's place among the others is where a pageless notebook's ruling has got to)
      if paper.run { repaint = true }
    }
    if paper.run {
      if let f = a.foot { runFoot = max(runFoot, f) }
      // as long as what is written on it and a little more; never shorter while it is open
      let want = paper.runLength(foot: max(runFoot, inkFoot()))
      if want > runLen { runLen = want; relay = true }
      // (what is written runs past the sheets there are, a stroke taller than a sheet: the next is asked for now, not
      // at the next stroke)
      if runLen > Double(order.count) * paper.h { askMore() }
    }
    let moved = view.frame != frame
    if moved {
      view.frame = frame
      scroll.frame = view.bounds
    }
    if !made {
      made = true
      base = min(zmax, max(zmin, CGFloat(a.zoom ?? 1)))
      opening = a.open
      layOut()
      if let o = opening { go(o, animated: false) }
      opening = nil
    } else if relay || moved || laidFor != scroll.bounds.size {
      layOut()
      if let k = keep { go(k, animated: false, exact: true) }
    }
    if repaint { for l in leaves.values { l.change(); l.restKey = nil; l.restAsked = nil; dropTiles(l) } }
    if let m = a.marks, m != markSpecs { markSpecs = m; drawMarks() } else if relay || moved { drawMarks() }
    if let h = a.holes { holeSpecs = h }
    if pageW > 0 { edgeRun() }
    let veiled = a.veiled ?? false
    if view.isHidden != veiled { view.isHidden = veiled }
    cut()
    tend()
    saySoon()
  }

  func remove() {
    painters.cancelAllOperations()
    if down { live.end(); penUp(rested: 0) }
    for l in Array(leaves.values) { retire(l) }
    leaves = [:]
    if guest {
      // (the book's view is the book's: what is ours in it goes)
      if let w = watch { scroll.removeGestureRecognizer(w) }
      for g in [two, three] as [UIGestureRecognizer] { scroll.removeGestureRecognizer(g) }
      marks.removeFromSuperview()
      return
    }
    view.removeFromSuperview()
  }

  /// The steps done on this sheet go from the history, and no others: its strokes are not what they were, or it goes.
  private func forget(_ l: Leaf) {
    plugin.history.removeAllActions(withTarget: l)
    l.stepped = false
    plugin.historySoon()
  }

  private func retire(_ l: Leaf) {
    if picked?.leaf === l || regroup.contains(where: { $0.leaf === l }) { unpick() }
    if l.stepped { forget(l) }
    l.quiet?.cancel()
    // (what was written on it and not yet kept outlives it: the page asks the plugin for it, `InkPlugin.left`)
    if let d = l.waiting { l.waiting = nil; merge(l, d) }
    if l.dirty { l.dirty = false; plugin.leave(l.id, Unkept(strokes: l.model, given: l.given)) }
    inkShown(l.sheet, Int.max)
    l.removeFromSuperview()
  }

  /// The holes the page asks for, cut out of what is shown: all of them at rest, those that do not ride on the pages while the pages move.
  private func cut() {
    guard let web = plugin.webView, let parent = view.superview else { return }
    var list: [(CGRect, CGFloat)] = []
    for h in holeSpecs where !(moving && h.rides == true) {
      let r = parent.convert(web.scrollView.convert(CGRect(x: h.x, y: h.y, width: h.w, height: h.h), to: parent), to: view).intersection(view.bounds)
      if !r.isNull, r.width > 0, r.height > 0 { list.append((r, CGFloat(h.r ?? 0))) }
    }
    // (holes that overlap are cut as one, square: the even-odd rule shows again what lies inside two)
    if Holes.overlap(list.map { $0.0 }) { list = Holes.union(list.map { $0.0 }).map { ($0, 0) } }
    (view as? SurfaceView)?.holes = list
    if list.isEmpty {
      view.layer.mask = nil
      return
    }
    let path = UIBezierPath(rect: view.bounds)
    for (r, radius) in list { path.append(radius > 0 ? UIBezierPath(roundedRect: r, cornerRadius: radius) : UIBezierPath(rect: r)) }
    let mask = (view.layer.mask as? CAShapeLayer) ?? CAShapeLayer()
    mask.fillRule = .evenOdd
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    mask.frame = view.bounds
    mask.path = path.cgPath
    view.layer.mask = mask
    CATransaction.commit()
  }

  // ── where the sheets lie ──

  private func measure(_ z: CGFloat) -> (pageW: CGFloat, pageH: CGFloat, s: CGFloat, left: CGFloat, top: CGFloat, gap: CGFloat, size: CGSize, addH: CGFloat) {
    let v = scroll.bounds.size
    let side = onPixel(CGFloat(pad.side) * z)
    let col = max(120, v.width - 2 * CGFloat(pad.side))
    let fit = min(fitMax, col)
    var w = onPixel(fit * z)
    // narrower than the view, the pages are centred in it: as many pixels either side
    if w + 2 * side < v.width { w = (v.width - 2 * side) - 2 * onPixel(((v.width - 2 * side) - fit * z) / 2) }
    w = max(w, 8)
    let scale = w / CGFloat(max(paper.w, 1))
    let h = max(onPixel(CGFloat(paper.h) * scale), 8)
    let g = paper.run ? 0 : max(1 / screen, onPixel(gapAt * z))
    let t = onPixel(CGFloat(pad.top) * z)
    let n = CGFloat(order.count)
    let addH = showAdd ? onPixel(60 * z) : 0
    let total = paper.run ? cutAt(h) : n * h + max(0, n - 1) * g
    return (w, h, scale, side, t, g, CGSize(width: w + 2 * side, height: t + total + addH + onPixel(CGFloat(pad.bottom) * z)), addH)
  }

  private func topOf(_ index: Int) -> CGFloat { top + CGFloat(index) * (pageH + gap) }

  /// A pageless notebook's long sheet ends this far down its first sheet's top, each sheet laid out `h` high: at its length, and never past the sheets there are.
  private func cutAt(_ h: CGFloat) -> CGFloat {
    let most = Double(order.count) * paper.h
    return onPixel(CGFloat(min(max(runLen, paper.h), most) / max(paper.h, 1)) * h)
  }

  /// Where a sheet lies among the others: the whole of it, or of a pageless notebook's last sheet shown what is above the long sheet's foot.
  private func frameOf(_ l: Leaf) -> CGRect {
    let whole = CGRect(x: left, y: topOf(l.index), width: pageW, height: pageH)
    if !paper.run { return whole }
    return CGRect(x: whole.minX, y: whole.minY, width: whole.width, height: min(pageH, max(0, cutAt(pageH) - CGFloat(l.index) * pageH)))
  }

  /// The sheets put where they lie: a pageless notebook's past the long sheet's foot are not shown (they keep a sheet's place, so their pictures are ready when the foot reaches them).
  private func seat(_ l: Leaf) {
    let f = frameOf(l)
    let off = paper.run && f.height <= 0
    l.frame = off ? CGRect(x: left, y: topOf(l.index), width: pageW, height: pageH) : f
    if l.isHidden != off { l.isHidden = off }
    l.rest.frame = CGRect(x: 0, y: 0, width: pageW, height: pageH)
  }

  /// The long sheet's edge put round it; gone for pages, whose sheets each have their own.
  private func edgeRun() {
    if !paper.run { if runEdge.superlayer != nil { runEdge.removeFromSuperlayer() }; return }
    if runEdge.superlayer == nil {
      runEdge.zPosition = 4
      runEdge.actions = ["bounds": NSNull(), "position": NSNull(), "frame": NSNull(), "borderColor": NSNull()]
      content.layer.addSublayer(runEdge)
    }
    runEdge.borderWidth = 1 / screen
    runEdge.borderColor = (look.dark ? UIColor(white: 1, alpha: 0.16) : UIColor(white: 0, alpha: 0.16)).cgColor
    runEdge.frame = CGRect(x: left, y: top, width: pageW, height: cutAt(pageH))
  }

  /// The lowest thing written on a pageless notebook's long sheet, of the sheets held here, in points from its top.
  private func inkFoot() -> Double {
    var foot = 0.0
    for l in leaves.values {
      var low: CGFloat = 0
      for g in l.geoms where g.box.maxY > low { low = g.box.maxY }
      if low > 0 { foot = max(foot, Double(l.index) * paper.h + Double(low)) }
    }
    return foot
  }

  /// A pageless notebook's long sheet reaches at least to a little under `foot` (points down it): grown by whole lines when it did not, with nothing that is on the glass moved. It asks for the next sheet before the foot comes to the end of the last there is.
  private func reach(_ foot: Double) {
    guard paper.run, made else { return }
    let want = paper.runLength(foot: foot)
    if want > runLen {
      runLen = want
      // (while a pinch stretches the sheets they are left as they are: laid out when it ends)
      if abs(scroll.zoomScale - 1) < 0.0005, !rebasing { resize() }
    }
    askMore()
  }

  /// The long sheet's next sheet is asked for before its foot comes to the end of the last there is: once for each
  /// count of sheets, so a stroke that runs on over several is given them one after another as each arrives.
  private func askMore() {
    let n = order.count
    if paper.run, runLen + PaperArgs.allow > Double(n) * paper.h, grown != n, let last = order.last {
      grown = n
      plugin.emit(["kind": "surface", "id": id, "what": "grow", "sheet": last])
    }
  }

  /// The long sheet has another length: the content is as high, the sheets it now reaches are shown, and nothing else is touched.
  private func resize() {
    let m = measure(base)
    if m.size == scroll.contentSize { return }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    rebasing = true
    content.frame = CGRect(origin: .zero, size: m.size)
    marks.frame = content.bounds
    scroll.contentSize = m.size
    for l in leaves.values {
      let was = l.isHidden ? 0 : l.frame.height
      seat(l)
      // (paper come into view has its tiles asked for at once, `tend`)
      _ = was
    }
    edgeRun()
    rebasing = false
    CATransaction.commit()
    tend()
    saySoon()
  }

  /// The sheets laid out at the zoom the surface has, the scroll view's own zoom one.
  private func layOut() {
    let m = measure(base)
    pageW = m.pageW; pageH = m.pageH; s = m.s; left = m.left; top = m.top; gap = m.gap
    laidFor = scroll.bounds.size
    rebasing = true
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    if scroll.zoomScale != 1 {
      scroll.minimumZoomScale = min(scroll.minimumZoomScale, 1)
      scroll.maximumZoomScale = max(scroll.maximumZoomScale, 1)
      scroll.zoomScale = 1
    }
    scroll.minimumZoomScale = zmin / base
    scroll.maximumZoomScale = zmax / base
    content.transform = .identity
    content.frame = CGRect(origin: .zero, size: m.size)
    marks.frame = content.bounds
    scroll.contentSize = m.size
    for l in leaves.values {
      seat(l)
      relayTiles(l)
    }
    edgeRun()
    addButton.isHidden = !showAdd
    if showAdd {
      let y = topOf(max(order.count - 1, 0)) + pageH + onPixel(16 * base)
      addButton.frame = CGRect(x: left, y: y, width: pageW, height: onPixel(40 * min(base, 1.5)))
    }
    centre()
    CATransaction.commit()
    rebasing = false
    seatGlass()
    ring()
  }

  /// A part of a sheet, in its points, as it lies in the sheet's view.
  private func onLeaf(_ r: CGRect, _ l: Leaf? = nil) -> CGRect {
    let k = l.map { sOf($0) } ?? s
    return CGRect(x: r.minX * k, y: r.minY * k, width: r.width * k, height: r.height * k)
  }
  /// A sheet's view's points to a point of it: the notebook's one for all, a book's page's its own.
  private func sOf(_ l: Leaf) -> CGFloat { guest ? l.sc : s }
  /// The screen's points to a point of a sheet as it is shown now (a book's zoom is its scroll view's own).
  private func ks(_ l: Leaf) -> CGFloat { sOf(l) * (guest ? scroll.zoomScale : 1) }
  /// A sheet's size in its points.
  private func sizeOf(_ l: Leaf) -> CGSize { guest ? l.pts : CGSize(width: CGFloat(paper.w), height: CGFloat(paper.h)) }
  /// Not in a zoom: the Pencil writes. (A notebook's zoom ends at one; a book's stays what it is.)
  private var steady: Bool { guest ? !(scroll.isZooming || scroll.isZoomBouncing) : abs(scroll.zoomScale - 1) < 0.0005 }
  /// Where the stroke being written is (`Live.swift`).
  private func penPlace() -> LivePlace? {
    guard let l = active else { return nil }
    return LivePlace(view: l, unit: sOf(l), glass: ks(l), px: ks(l) * screen, dark: guest ? bookDark : look.dark)
  }

  /// The layer a stroke is drawn in as it is written: among the sheets, in its sheet's points, laid on what is under
  /// it as the tiles will lay it (a highlighter multiplied, a pen as it is; on dark paper, lightening).
  private func hang(_ layer: CALayer) {
    guard let l = active else { return }
    let g = OnGlass()
    g.leaf = l
    let marker = plugin.ink.inkType == .marker
    let still: [String: CAAction] = ["position": NSNull(), "bounds": NSNull(), "transform": NSNull(), "sublayers": NSNull()]
    g.box.actions = still
    g.box.anchorPoint = .zero
    g.box.zPosition = 20
    g.box.compositingFilter = guest ? (marker ? (bookDark ? "screenBlendMode" : "multiplyBlendMode") : nil) : look.dark ? "screenBlendMode" : (marker ? "multiplyBlendMode" : nil)
    // (cut where its page ends, as it will be drawn; a pageless notebook's runs on)
    g.box.masksToBounds = !paper.run
    g.box.addSublayer(layer)
    CATransaction.begin(); CATransaction.setDisableActions(true)
    seat(g)
    content.layer.addSublayer(g.box)
    CATransaction.commit()
    writing = g
  }
  private func seat(_ g: OnGlass) {
    guard let l = g.leaf else { return }
    let k = sOf(l)
    g.box.bounds = CGRect(origin: .zero, size: sizeOf(l))
    g.box.setAffineTransform(CGAffineTransform(scaleX: k, y: k))
    g.box.position = l.frame.origin
  }
  /// The strokes on the glass laid where their sheets are now.
  private func seatGlass() {
    CATransaction.begin(); CATransaction.setDisableActions(true)
    for g in glass { seat(g) }
    if let g = writing { seat(g) }
    CATransaction.commit()
  }

  /// The tiles on the glass show sheet `sheet` as it was at version `ver`: the strokes that were waiting for that leave
  /// it now, in the caller's transaction.
  func inkShown(_ sheet: Int, _ ver: Int) {
    if glass.isEmpty { return }
    CATransaction.begin(); CATransaction.setDisableActions(true)
    glass.removeAll { g in
      if let v = g.needs[sheet], v <= ver { g.needs[sheet] = nil }
      if !g.needs.isEmpty { return false }
      g.box.removeFromSuperlayer()
      return true
    }
    CATransaction.commit()
  }

  /// Narrower than the view, the pages stand in its middle.
  private func centre() {
    let v = scroll.bounds.size
    let w = scroll.contentSize.width
    let inset = max(0, onPixel((v.width - w) / 2))
    if scroll.contentInset.left != inset { scroll.contentInset = UIEdgeInsets(top: 0, left: inset, bottom: 0, right: 0) }
  }

  /// The view may have another size.
  func pin() {
    let b = scroll.bounds
    if guest { return }
    if laidFor != b.size, made, !rebasing {
      // the view has another size (the iPad turned, the tree opened): laid out again, the same place at the top
      let keep = place()
      layOut()
      go(keep, animated: false, exact: true)
      drawMarks()
      tend()
    }
  }

  /// The place in view: the sheet under the top of the view and how far down it, and what of the pages' width is at the middle.
  private func place() -> PlaceArgs {
    let r = max(scroll.zoomScale, 0.01)
    let y = (scroll.contentOffset.y + 1) / r
    let step = pageH + gap
    let i = step > 0 ? min(max(Int(((y - top) / step).rounded(.down)), 0), max(order.count - 1, 0)) : 0
    let fy = pageH > 0 ? (y - topOf(i)) / pageH : 0
    let mid = (scroll.contentOffset.x + scroll.bounds.width / 2) / r
    let fx = pageW > 0 ? (mid - left) / pageW : 0.5
    return PlaceArgs(page: i + 1, y: Double(fy), x: Double(fx))
  }

  private func clamp(_ o: CGPoint) -> CGPoint {
    let v = scroll.bounds.size, c = scroll.contentSize, i = scroll.contentInset
    return CGPoint(x: min(max(o.x, -i.left), max(-i.left, c.width - v.width + i.right)), y: min(max(o.y, 0), max(0, c.height - v.height)))
  }

  /// The pages moved so a place is at the top of the view (a little room over it unless `exact`).
  func go(_ p: PlaceArgs, animated: Bool, exact: Bool = false) {
    guard !order.isEmpty else { return }
    let i = min(max(p.page - 1, 0), order.count - 1)
    var o = scroll.contentOffset
    // (the place said is a point under the view's top: come back to exactly, it is there again)
    o.y = exact ? onPixel(topOf(i) + CGFloat(p.y) * pageH) - 1 : onPixel(topOf(i) + CGFloat(p.y) * pageH - min(top, 12))
    if let x = p.x { o.x = onPixel(left + CGFloat(x) * pageW - scroll.bounds.width / 2) }
    scroll.setContentOffset(clamp(o), animated: animated)
    if !animated { tend(); saySoon() }
  }

  /// The pages at another zoom, about the middle of the view.
  func zoom(to z: CGFloat, animated: Bool, about: CGPoint? = nil) {
    let want = min(zmax, max(zmin, z))
    let r = want / base
    if abs(r - scroll.zoomScale) < 0.0005 { return }
    if abs(base - 1) > 0.005 { lastZoom = base }
    zoomEndedAt = 0
    if let p = about {
      let v = scroll.bounds.size
      let size = CGSize(width: v.width / r, height: v.height / r)
      // the place tapped stays under the finger as far as the pages allow
      let at = scroll.convert(p, from: content)
      let fx = (at.x - scroll.bounds.minX) / max(v.width, 1), fy = (at.y - scroll.bounds.minY) / max(v.height, 1)
      scroll.zoom(to: CGRect(x: p.x - size.width * fx, y: p.y - size.height * fy, width: size.width, height: size.height), animated: animated)
    } else {
      scroll.setZoomScale(r, animated: animated)
    }
    if !animated { rebase() }
  }

  /// A zoom has ended: the sheets are laid out at it, the scroll view's own zoom is one again, and nothing has moved.
  private func rebase() {
    let r = scroll.zoomScale
    if abs(r - 1) < 0.0005 {
      settling = false
      if r != 1 { layOut() }
      zoomed()
      return
    }
    var z = min(zmax, max(zmin, base * r))
    // all but fit is fit: eased there, then laid out
    if abs(z - 1) < 0.03, abs(base * r - 1) > 0.0005, !settling {
      settling = true
      scroll.setZoomScale(1 / base, animated: true)
      return
    }
    settling = false
    if abs(z - 1) < 0.03 { z = 1 }
    // the place at the middle of the view: the sheet it is on, and where on it
    let v = scroll.bounds.size
    let mid = CGPoint(x: (scroll.contentOffset.x + v.width / 2) / r, y: (scroll.contentOffset.y + v.height / 2) / r)
    let step = pageH + gap
    let i = step > 0 ? min(max(Int(((mid.y - top) / step).rounded(.down)), 0), max(order.count - 1, 0)) : 0
    let fy = pageH > 0 ? (mid.y - topOf(i)) / pageH : 0
    let fx = pageW > 0 ? (mid.x - left) / pageW : 0.5
    if abs(base - 1) > 0.005, abs(z - 1) < 0.005 { lastZoom = base }
    base = z
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    layOut()
    let o = CGPoint(x: onPixel(left + fx * pageW - v.width / 2), y: onPixel(topOf(i) + fy * pageH - v.height / 2))
    rebasing = true
    scroll.contentOffset = clamp(o)
    rebasing = false
    drawMarks()
    CATransaction.commit()
    zoomEndedAt = ProcessInfo.processInfo.systemUptime
    sharpAfter = nil
    zoomed()
  }

  private func zoomed() {
    tend()
    say(force: true)
    plugin.emit(["kind": "surface", "id": id, "what": "zoomed", "zoom": Double((base * 1000).rounded() / 1000)])
    if picked != nil { tellPicked() }
  }

  // ── the scroll view's ──

  func viewForZooming(in scrollView: UIScrollView) -> UIView? { scrollView === scroll ? content : nil }

  func scrollViewDidZoom(_ scrollView: UIScrollView) {
    guard scrollView === scroll, !rebasing else { return }
    centre()
    saySoon()
  }

  func scrollViewWillBeginZooming(_ scrollView: UIScrollView, with view: UIView?) {
    guard scrollView === scroll else { return }
    stir(true)
  }

  func scrollViewDidEndZooming(_ scrollView: UIScrollView, with view: UIView?, atScale scale: CGFloat) {
    guard scrollView === scroll, !rebasing else { return }
    rebase()
    if !settling { stir(false) }
  }

  func scrollViewDidScroll(_ scrollView: UIScrollView) {
    guard scrollView === scroll, !rebasing else { return }
    tend()
    saySoon()
  }

  func scrollViewWillBeginDragging(_ scrollView: UIScrollView) { if scrollView === scroll { stir(true) } }
  func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) { if scrollView === scroll, !decelerate { stir(false) } }
  func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { if scrollView === scroll { stir(false) } }
  func scrollViewDidEndScrollingAnimation(_ scrollView: UIScrollView) { if scrollView === scroll { stir(false) } }

  /// The pages begin to move, or have come to rest: what the page laid on them goes while they move, and is told where they are after.
  private func stir(_ on: Bool) {
    if on == moving {
      if !on { say(force: true) }
      return
    }
    moving = on
    cut()
    if on {
      plugin.emit(["kind": "surface", "id": id, "what": "moving"])
    } else {
      tend()
      say(force: true)
      if picked != nil { tellPicked() }
    }
  }

  private var phase: String {
    if scroll.isZooming || scroll.isZoomBouncing { return "zooming" }
    if scroll.isDragging { return "dragging" }
    if scroll.isDecelerating { return "coasting" }
    return moving ? "moving" : "rest"
  }

  /// The page in view: the last whose top is above a little under the top of the view.
  private func pageInView() -> Int {
    let r = max(scroll.zoomScale, 0.01)
    let y = (scroll.contentOffset.y + 48) / r
    let step = pageH + gap
    guard step > 0, !order.isEmpty else { return 1 }
    return min(max(Int(((y - top) / step).rounded(.down)), 0), order.count - 1) + 1
  }

  /// The page hears where the pages are: at most ten times a second while they move, and once when they rest.
  private func saySoon() {
    let now = ProcessInfo.processInfo.systemUptime
    if now - saidAt >= 0.1 { say(force: false); return }
    if sayLater != nil { return }
    let item = DispatchWorkItem { [weak self] in self?.sayLater = nil; self?.say(force: false) }
    sayLater = item
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.1, execute: item)
  }

  private func say(force: Bool) {
    saidAt = ProcessInfo.processInfo.systemUptime
    let p = place()
    let z = Double((base * scroll.zoomScale * 100).rounded() / 100)
    var m: [String: Any] = ["kind": "surface", "id": id, "what": "view", "page": pageInView(), "pages": order.count, "zoom": z, "top": p.page, "y": (p.y * 10000).rounded() / 10000, "x": ((p.x ?? 0.5) * 10000).rounded() / 10000, "moving": moving]
    // where the first sheet lies on the surface, and how far it is from one sheet's top to the next's: every sheet's place follows
    let r0 = content.convert(CGRect(x: left, y: top, width: pageW, height: pageH), to: view)
    let pitch = (pageH + gap) * scroll.zoomScale
    m["lay"] = [Double(r0.minX), Double(r0.minY), Double(r0.width), Double(r0.height), Double(pitch)].map { ($0 * 100).rounded() / 100 }
    if !moving, let r = pendingRect {
      let on = content.convert(r, to: view)
      m["pend"] = ["x": Double(on.minX), "y": Double(on.minY), "w": Double(on.width), "h": Double(on.height)]
    }
    let text = "\(m["page"]!) \(m["pages"]!) \(z) \(p.page) \(m["y"]!) \(m["x"]!) \(moving) \(String(describing: m["pend"])) \(String(describing: m["lay"]))"
    if !force, text == said { return }
    said = text
    plugin.emit(m)
  }

  // ── the pictures ──

  private func visible() -> CGRect {
    if guest { return scroll.convert(scroll.bounds, to: content) }
    let r = max(scroll.zoomScale, 0.01)
    return CGRect(x: scroll.contentOffset.x / r, y: scroll.contentOffset.y / r, width: scroll.bounds.width / r, height: scroll.bounds.height / r)
  }

  /// Every sheet near the view has its strokes and its pictures; one far from it gives its pictures back.
  func tend() {
    guard made, pageH > 0 || guest else { return }
    let vis = visible()
    let near = vis.insetBy(dx: 0, dy: -vis.height * 1.2)
    let far = vis.insetBy(dx: 0, dy: -vis.height * 3)
    var want: [String] = []
    for l in leaves.values {
      let f = l.frame
      if f.maxY >= near.minY, f.minY <= near.maxY {
        if guest, l.superview == nil { content.insertSubview(l, belowSubview: marks) }
        if !l.loaded, !l.asked { l.asked = true; want.append(l.id) }
        if !guest { refresh(l, vis: vis) }
      } else {
        // (a pageless notebook's stroke is kept on the sheet its top lies on and may run down into the view from a
        // sheet well above it: those sheets are given their strokes, no pictures, so what runs on from them is drawn)
        if paper.run, !l.loaded, !l.asked, f.maxY < near.minY, f.maxY >= near.minY - CGFloat(NoteSurface.runsOver) * pageH { l.asked = true; want.append(l.id) }
      }
      if f.maxY < far.minY || f.minY > far.maxY {
        if guest { if l.superview != nil, l !== active, picked?.leaf !== l { l.removeFromSuperview() }; continue }
        if l.rest.contents != nil || !l.tiles.isEmpty || l.staleBox != nil {
          CATransaction.begin()
          CATransaction.setDisableActions(true)
          l.rest.contents = nil
          l.restKey = nil; l.restAsked = nil
          dropTiles(l)
          CATransaction.commit()
        }
      }
    }
    if !want.isEmpty { plugin.emit(["kind": "surface", "id": id, "what": "want", "sheets": want]) }
  }

  private func job(_ l: Leaf, region: CGRect, pw: Int, ph: Int) -> PaintJob {
    var strokes = l.geoms
    if !l.lifted.isEmpty { strokes = strokes.enumerated().filter { !l.lifted.contains($0.offset) }.map { $0.element } }
    // what was written on the sheets before and runs on over this one: a stroke is kept on the sheet its top lies
    // on, however far down it goes
    var above: [(g: Geom, up: CGFloat)] = []
    if paper.run {
      var d = min(l.index, NoteSurface.runsOver)
      while d >= 1 {
        if let before = leaves[order[l.index - d]] {
          let up = CGFloat(d) * CGFloat(paper.h)
          for (i, g) in before.geoms.enumerated() where g.box.maxY > up && !before.lifted.contains(i) { above.append((g, up)) }
        }
        d -= 1
      }
    }
    if guest {
      // (a book's page: its ink alone, laid on the page as ink is)
      var pa = paper
      pa.kind = "blank"; pa.run = false; pa.w = Double(l.pts.width); pa.h = Double(l.pts.height)
      var j = PaintJob(paper: pa, look: look, index: l.index, strokes: strokes, above: [], region: region, pw: pw, ph: ph)
      j.bare = true
      return j
    }
    return PaintJob(paper: paper, look: look, index: l.index, strokes: strokes, above: above, region: region, pw: pw, ph: ph)
  }

  /// A book's pages, where the book lays them (in its content, at its fitted size) and their size in their points:
  /// each a sheet, `p.<key>.<page>`. `dark`: the ink lightens what is under it.
  func lay(key k: String, pages: [(n: Int, frame: CGRect, pts: CGSize)], dark: Bool) {
    guard guest else { return }
    if k != key {
      key = k
      for l in leaves.values { l.id = "p.\(k).\(l.sheet)" }
    }
    bookDark = dark
    let list = pages.map { $0.n }
    var next: [Int: Leaf] = [:]
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    for (i, p) in pages.enumerated() {
      let l = leaves[p.n] ?? {
        // (in the book's content only while it is near the view, `tend`: a long book has a thousand of them)
        let fresh = Leaf(sheet: p.n, id: "p.\(key).\(p.n)", bare: true)
        fresh.backgroundColor = .clear
        fresh.layer.zPosition = 20
        takeUp(fresh)
        return fresh
      }()
      l.index = i
      if l.frame != p.frame || l.pts != p.pts {
        l.frame = p.frame
        l.pts = p.pts
        l.sc = p.frame.width / max(1, p.pts.width)
      }
      next[p.n] = l
    }
    for (n, l) in leaves where next[n] == nil { retire(l) }
    leaves = next
    order = list
    marks.frame = content.bounds
    CATransaction.commit()
    seatGlass()
    ring()
    tend()
  }

  /// A book's pages are at another zoom: the lasso's box is as thin on the glass as it was; and when they rest, the
  /// page is told where what is held lies.
  func zoomed(rest: Bool) {
    guard guest, picked != nil else { return }
    ring()
    if rest { tellPicked() }
  }
  /// A book's pages came to rest: what is held is somewhere else on the glass.
  func rested() { if picked != nil, !down { tellPicked() } }

  /// (a book's) What changed of a page's ink, the version it made and its rect in the page's points (none: all of
  /// it): the book draws the tiles under it again, and says when they show it (`inkShown`).
  var onInk: ((Int, Int, CGRect?) -> Void)?


  /// (a book's) A page's strokes to draw with the page, as they are now: what the lasso holds is not among them (it
  /// is carried in a picture of its own), and nothing for a page whose strokes the store has not yet given.
  /// The version of a page's ink as it is now (`inkShown`).
  func version(of n: Int) -> Int { leaves[n]?.ver ?? Int.max }

  func inkOf(page n: Int) -> [Geom] {
    guard let l = leaves[n] else { return [] }
    if l.lifted.isEmpty { return l.geoms }
    return l.geoms.enumerated().filter { !l.lifted.contains($0.offset) }.map { $0.element }
  }

  /// Whether a page's strokes have been given by the store.
  func inkLoaded(page n: Int) -> Bool { leaves[n]?.loaded ?? false }

  /// A sheet's whole picture asked for where it is not of the sheet as it is now (one at a time: while one is made
  /// the sheet may change again and again, under the eraser), and its tiles over what is in view and about it.
  private func refresh(_ l: Leaf, vis: CGRect) {
    // (the pictures are of the sheets as they are laid out: while a zoom stretches them nothing is made but what has none)
    let zooming = abs(scroll.zoomScale - 1) > 0.0005
    let fw = (pageW * screen).rounded(), fh = (pageH * screen).rounded()
    let f = fw * fh > NoteSurface.cap ? (NoteSurface.cap / (fw * fh)).squareRoot() : 1
    let pw = max(1, Int((fw * f).rounded())), ph = max(1, Int((fh * f).rounded()))
    let key = [l.ver, pw, ph]
    let busy = l.restAsked.map { Array($0.dropFirst()) == Array(key.dropFirst()) } ?? false
    if l.restKey != key, !busy, !(zooming && l.rest.contents != nil) {
      l.restAsked = key
      paint(job(l, region: CGRect(x: 0, y: 0, width: CGFloat(paper.w), height: CGFloat(paper.h)), pw: pw, ph: ph)) { [weak self, weak l] img in
        guard let self = self, let l = l, let img = img, let want = l.restAsked, Array(want.dropFirst()) == Array(key.dropFirst()), key[0] > (l.restKey?[0] ?? -1) else { return }
        l.restAsked = nil
        l.restKey = key
        l.rest.contents = img
        if key[0] < l.ver { DispatchQueue.main.async { [weak self] in self?.tend() } }
      }
    }
    if zooming { return }
    tiles(l, vis: vis)
  }

  /// The pixels' bands of a sheet as it is laid out over `a` (its view's points), in its pixels.
  private func bands(_ l: Leaf, over a: CGRect) -> [CGRect] {
    let pxW = (l.bounds.width * screen).rounded(), pxH = (l.bounds.height * screen).rounded()
    let a = a.intersection(l.bounds)
    if a.isNull || a.isEmpty { return [] }
    let bw: CGFloat = 2048, bh: CGFloat = 384
    var out: [CGRect] = []
    var y = (a.minY * screen / bh).rounded(.down) * bh
    while y < a.maxY * screen && y < pxH {
      var x = (a.minX * screen / bw).rounded(.down) * bw
      while x < a.maxX * screen && x < pxW {
        out.append(CGRect(x: x, y: y, width: min(bw, pxW - x), height: min(bh, pxH - y)))
        x += bw
      }
      y += bh
    }
    return out
  }

  /// A band of a sheet's pixels as the part of the sheet it is, in its points.
  private func region(_ b: CGRect) -> CGRect { CGRect(x: b.minX / screen / s, y: b.minY / screen / s, width: b.width / screen / s, height: b.height / screen / s) }

  /// A sheet's tiles over what is in view and about it: those missing asked for, those far let go, and those of the
  /// layout before let go once these cover what is in view.
  private func tiles(_ l: Leaf, vis: CGRect) {
    relayTiles(l)
    // (what changed while a pinch stretched the sheets is drawn now that they are laid out)
    if l.inkPending != nil, !l.inkBusy { drawTiles(l) }
    let part = vis.intersection(l.frame).offsetBy(dx: -l.frame.minX, dy: -l.frame.minY)
    if part.isNull || part.width <= 0 || part.height <= 0 { return }
    let around = part.insetBy(dx: -vis.width * 0.25, dy: -vis.height * 0.5)
    for b in bands(l, over: around) {
      let at = "\(Int(b.minX)),\(Int(b.minY))"
      if l.tiles[at] != nil || l.tileAsked.contains(at) { continue }
      askTile(l, b, at)
    }
    let keep = part.insetBy(dx: -vis.width, dy: -vis.height * 2)
    var gone = false
    for (at, t) in l.tiles where !t.frame.intersects(keep) {
      if !gone { CATransaction.begin(); CATransaction.setDisableActions(true); gone = true }
      t.removeFromSuperlayer()
      l.tiles[at] = nil
    }
    if gone { CATransaction.commit() }
    if let st = l.staleBox, covers(l, part) {
      CATransaction.begin(); CATransaction.setDisableActions(true)
      st.removeFromSuperlayer()
      CATransaction.commit()
      l.staleBox = nil
    }
  }

  /// Whether a sheet's tiles cover a part of it (its view's points).
  private func covers(_ l: Leaf, _ part: CGRect) -> Bool {
    let frames = l.tiles.values.map { $0.frame }
    for i in 0..<4 { for j in 0..<4 {
      let p = CGPoint(x: part.minX + part.width * (CGFloat(i) + 0.5) / 4, y: part.minY + part.height * (CGFloat(j) + 0.5) / 4)
      if !frames.contains(where: { $0.contains(p) }) { return false }
    } }
    return true
  }

  /// A tile made, off the main thread, and laid in its place when it comes, unless the sheet was laid out again or
  /// changed there since it was asked for (the next `tend` asks again).
  private func askTile(_ l: Leaf, _ b: CGRect, _ at: String) {
    l.tileAsked.insert(at)
    let ver = l.ver, lay = l.tileLayout
    let r = region(b)
    paint(job(l, region: r, pw: Int(b.width), ph: Int(b.height))) { [weak self, weak l] img in
      guard let self = self, let l = l else { return }
      l.tileAsked.remove(at)
      guard let img = img, l.tileLayout == lay, l.tiles[at] == nil else { return }
      if self.changed(l, since: ver, in: r) { DispatchQueue.main.async { [weak self] in self?.tend() }; return }
      self.lay(tile: img, at: at, b, on: l)
    }
  }

  private func lay(tile img: CGImage, at: String, _ b: CGRect, on l: Leaf) {
    CATransaction.begin(); CATransaction.setDisableActions(true)
    if let t = l.tiles[at] { t.contents = img } else {
      let t = CALayer()
      t.actions = ["contents": NSNull(), "bounds": NSNull(), "position": NSNull()]
      t.isOpaque = true
      t.contentsGravity = .resize
      // (brought down while a pinch shrinks it, or stretched to a smaller layout after it, averaged over a mipmap)
      t.minificationFilter = .trilinear
      t.frame = CGRect(x: b.minX / screen, y: b.minY / screen, width: b.width / screen, height: b.height / screen)
      t.contents = img
      l.tileBox.addSublayer(t)
      l.tiles[at] = t
    }
    CATransaction.commit()
  }

  /// Whether a sheet changed after version `ver` where `r` (its points) lies.
  private func changed(_ l: Leaf, since ver: Int, in r: CGRect) -> Bool {
    if ver < l.inkFloor { return true }
    return l.inkChanges.contains { $0.ver > ver && ($0.rect == nil || $0.rect!.insetBy(dx: -2, dy: -2).intersects(r)) }
  }

  /// The sheet is laid out at another size: its tiles there are stretched to it, until those of this size cover
  /// what is in view.
  private func relayTiles(_ l: Leaf) {
    let lay = Int((s * 100000).rounded())
    if l.tileLayout == lay { return }
    CATransaction.begin(); CATransaction.setDisableActions(true)
    if l.tileLayout != 0, !l.tiles.isEmpty, l.tileS > 0 {
      l.staleBox?.removeFromSuperlayer()
      let st = CALayer()
      st.anchorPoint = .zero
      st.frame = CGRect(origin: .zero, size: l.bounds.size)
      for t in l.tiles.values { t.removeFromSuperlayer(); st.addSublayer(t) }
      let k = s / l.tileS
      st.sublayerTransform = CATransform3DMakeScale(k, k, 1)
      st.zPosition = 0.5
      l.layer.insertSublayer(st, below: l.tileBox)
      l.staleBox = st
    } else {
      for t in l.tiles.values { t.removeFromSuperlayer() }
    }
    CATransaction.commit()
    l.tiles = [:]
    l.tileAsked = []
    l.tileLayout = lay
    l.tileS = s
  }

  /// Every tile of a sheet let go (it is far, or its paper changed).
  private func dropTiles(_ l: Leaf) {
    for t in l.tiles.values { t.removeFromSuperlayer() }
    l.staleBox?.removeFromSuperlayer()
    l.staleBox = nil
    l.tiles = [:]
    l.tileAsked = []
    l.tileLayout = 0
    // (nothing of it is on the glass any more, and what comes next is drawn from it as it is)
    l.inkPending = nil
    inkShown(l.sheet, l.ver)
  }

  /// What changed of a sheet (`r` its points; none: all of it): its tiles under the change drawn again, those over
  /// what of it is in view first and all at once, in a lane of their own; then the stroke just written leaves the
  /// glass (`inkShown`). What changes while they are drawn goes into the next batch.
  private func inkDirty(_ l: Leaf, _ r: CGRect?) {
    l.inkChanges.append((l.ver, r))
    while l.inkChanges.count > 64 { l.inkFloor = l.inkChanges.removeFirst().ver }
    if let was = l.inkPending { l.inkPending = (was == nil || r == nil) ? .some(nil) : .some(was!.union(r!)) } else { l.inkPending = .some(r) }
    drawTiles(l)
  }

  private func drawTiles(_ l: Leaf) {
    // (while a pinch stretches the sheets the change waits, the stroke on the glass going with them: `tiles`)
    guard !l.inkBusy, made, l.tileLayout == Int((s * 100000).rounded()), abs(scroll.zoomScale - 1) < 0.0005, let pend = l.inkPending else { return }
    l.inkPending = nil
    let ver = l.ver
    let vis = visible().intersection(l.frame).offsetBy(dx: -l.frame.minX, dy: -l.frame.minY)
    let inView = pend.map { CGRect(x: $0.minX * s, y: $0.minY * s, width: $0.width * s, height: $0.height * s).insetBy(dx: -2, dy: -2) } ?? l.bounds
    var targets: [(at: String, b: CGRect)] = []
    for (at, t) in l.tiles where t.frame.intersects(inView) {
      targets.append((at, CGRect(x: t.frame.minX * screen, y: t.frame.minY * screen, width: t.frame.width * screen, height: t.frame.height * screen)))
    }
    // (and where what changed is in view and no tile is yet: made now, with the rest)
    if !vis.isNull {
      for b in bands(l, over: inView.intersection(vis)) {
        let at = "\(Int(b.minX)),\(Int(b.minY))"
        if l.tiles[at] == nil { targets.append((at, b)) }
      }
    }
    if targets.isEmpty { inkShown(l.sheet, ver); return }
    l.inkBusy = true
    let jobs = targets.map { (at: $0.at, b: $0.b, job: job(l, region: region($0.b), pw: Int($0.b.width), ph: Int($0.b.height))) }
    let lay = l.tileLayout
    let ready = Ready()
    var got: [String: CGImage] = [:]
    var left = jobs.count
    for j in jobs {
      front.addOperation { [weak self, weak l] in
        let img = Paint.make(j.job)
        ready.mark()
        DispatchQueue.main.async {
          guard let self = self, let l = l else { return }
          if let img = img { got[j.at] = img }
          left -= 1
          guard left == 0 else { return }
          CATransaction.begin(); CATransaction.setDisableActions(true)
          if l.tileLayout == lay {
            for j in jobs { if let img = got[j.at] { l.tileAsked.remove(j.at); self.lay(tile: img, at: j.at, j.b, on: l) } }
            self.inkShown(l.sheet, ver)
          } else if l.tileLayout != 0 {
            // (laid out at another size meanwhile: drawn again at it, and only then is it shown)
            if case .none = l.inkPending { l.inkPending = .some(pend) } else if let was = l.inkPending { l.inkPending = .some(was.flatMap { w in pend.map { w.union($0) } }) }
          }
          CATransaction.commit()
          self.shown.append(CACurrentMediaTime())
          self.readyAt.append(ready.at)
          if self.shown.count > 200 { self.shown.removeFirst(self.shown.count - 200); self.readyAt.removeFirst(self.readyAt.count - 200) }
          l.inkBusy = false
          if l.tileLayout != lay { self.tend() }
          self.drawTiles(l)
        }
      }
    }
  }

  /// (the checks) When batches of tiles drawn again came on the glass, and when the last of each was drawn.
  private var shown: [CFTimeInterval] = []
  private var readyAt: [CFTimeInterval] = []
  private final class Ready {
    private let lock = NSLock()
    private var t: CFTimeInterval = 0
    func mark() { lock.lock(); t = max(t, CACurrentMediaTime()); lock.unlock() }
    var at: CFTimeInterval { lock.lock(); defer { lock.unlock() }; return t }
  }
  /// The lane the tiles that show a change are drawn in: nothing else waits in front of them.
  private let front: OperationQueue = {
    let q = OperationQueue()
    q.maxConcurrentOperationCount = 2
    q.qualityOfService = .userInteractive
    return q
  }()

  /// How many sheets past its own a pageless notebook's stroke is looked for: drawn, rubbed out and picked up there.
  static let runsOver = 8

  /// The sheets after `l` its strokes run on over (a pageless notebook's), nearest first: those `low` reaches, in
  /// the sheet's points, and always the next.
  private func under(_ l: Leaf, low: CGFloat) -> [(leaf: Leaf, up: CGFloat)] {
    guard paper.run else { return [] }
    let h = CGFloat(paper.h)
    var out: [(Leaf, CGFloat)] = []
    var d = 1
    while d <= NoteSurface.runsOver, l.index + d < order.count, d == 1 || low > CGFloat(d) * h {
      if let next = leaves[order[l.index + d]] { out.append((next, CGFloat(d) * h)) }
      d += 1
    }
    return out
  }

  /// A picture made off the main thread, and handed back on it.
  private func paint(_ j: PaintJob, then: @escaping (CGImage?) -> Void) {
    making += 1
    painters.addOperation { [weak self] in
      let img = Paint.make(j)
      DispatchQueue.main.async {
        guard let self = self else { return }
        self.making -= 1
        then(img)
        if self.making == 0, self.zoomEndedAt > 0, self.sharpAfter == nil { self.sharpAfter = (ProcessInfo.processInfo.systemUptime - self.zoomEndedAt) * 1000 }
      }
    }
  }

  /// (the checks) When a part of a sheet was last drawn again at once (a stroke written, erased, moved).
  private(set) var lastPutAt: TimeInterval = 0
  private var downAt: TimeInterval = 0
  private var upAt: TimeInterval = 0
  private var puts: [TimeInterval] = []
  /// (the checks) When the Pencil last came down and lifted, and when parts were drawn again at once (the last 200).
  func times() -> [String: Any] { ["down": downAt, "up": upAt, "puts": puts, "shown": shown, "ready": readyAt] }

  /// Each of a sheet's strokes made ready to draw; one it had is the one it has.
  private func regeom(_ l: Leaf) {
    var next: [StrokeMark: Geom] = [:]
    var out: [Geom] = []
    out.reserveCapacity(l.model.count)
    var kept: [PKStroke] = []
    for k in l.model {
      let m = StrokeMark(k)
      guard let g = l.cache[m] ?? next[m] ?? Geom(k, dark: look.dark) else { continue }
      next[m] = g
      out.append(g)
      kept.append(k)
    }
    l.cache = next
    l.geoms = out
    l.model = kept
  }

  /// Strokes as the store will give them back: one new to the sheet is taken through PencilKit's own writing and
  /// reading of it once, now (a tenth of a millisecond), so what comes back is known for the same stroke
  /// (`StrokeMark`), and a step to undo finds it.
  private func asKept(_ strokes: [PKStroke], on l: Leaf) -> [PKStroke] {
    let here = Set(l.model.map { StrokeMark($0) })
    return strokes.map { k in
      if here.contains(StrokeMark(k)) { return k }
      return (try? PKDrawing(data: PKDrawing(strokes: [k]).dataRepresentation()))?.strokes.first ?? k
    }
  }

  /// A sheet holds these strokes from now on: drawn at once where they differ (`dirty`, in its points), and its pictures made again.
  private func put(_ l: Leaf, _ strokes: [PKStroke], dirty: CGRect?, told: Bool = true) {
    l.model = told ? asKept(strokes, on: l) : strokes
    regeom(l)
    l.change()
    keeping?.needs[l.sheet] = l.ver
    if dirty != nil {
      lastPutAt = ProcessInfo.processInfo.systemUptime
      puts.append(lastPutAt)
      if puts.count > 200 { puts.removeFirst(puts.count - 200) }
    }
    if guest { onInk?(l.sheet, l.ver, dirty) } else { inkDirty(l, dirty) }
    // (a pageless sheet's strokes run on over the next, and a tall one over those after: as far as they reach now,
    // or reached before this)
    let low = l.geoms.map({ $0.box.maxY }).max()
    let reached = max(low ?? 0, l.low, dirty?.maxY ?? 0)
    l.low = low ?? 0
    for n in under(l, low: reached) {
      n.leaf.change()
      if keeping != nil, dirty.map({ $0.maxY > n.up }) ?? true { keeping?.needs[n.leaf.sheet] = n.leaf.ver }
      if let d = dirty { if d.maxY > n.up { inkDirty(n.leaf, d.offsetBy(dx: 0, dy: -n.up)) } } else { inkDirty(n.leaf, nil) }
    }
    // (and the long sheet is a little longer than what is written on it)
    if paper.run, let low = low { reach(Double(l.index) * paper.h + Double(low)) }
    tend()
    if told {
      let now = l.model.map { StrokeMark($0) }
      l.dirty = now != l.given
      changed(l)
    }
  }

  private func changed(_ l: Leaf) {
    plugin.historySoon()
    if !(down && active === l), ProcessInfo.processInfo.systemUptime < plugin.hurry { plugin.keepSoon(); return }
    wait(l)
  }

  /// What was written on this sheet when it last went, and had not been kept yet, is on it again: the store's is laid
  /// with it when it comes (`merge`).
  private func takeUp(_ l: Leaf) {
    guard let was = plugin.left.removeValue(forKey: l.id) else { return }
    l.model = was.strokes
    l.given = was.given
    regeom(l)
    l.change()
    l.dirty = true
    wait(l)
  }

  private func wait(_ l: Leaf) {
    l.quiet?.cancel()
    let item = DispatchWorkItem { [weak self, weak l] in
      guard let self = self, let l = l else { return }
      if self.down && self.active === l { return }
      if l.dirty { self.plugin.emit(["kind": "quiet", "sheet": l.id]) }
    }
    l.quiet = item
    DispatchQueue.main.asyncAfter(deadline: .now() + plugin.quietAfter, execute: item)
  }

  private func box(of strokes: [PKStroke]) -> CGRect? {
    var b: CGRect?
    for k in strokes { b = b.map { $0.union(k.renderBounds) } ?? k.renderBounds }
    return b
  }

  /// A step of what was done on a sheet: undone, it holds `before` again.
  private func step(_ l: Leaf, from before: [PKStroke], to after: [PKStroke]) {
    // (what the lasso's hold moved between sheets is undone with this, under it: registered in one turn, one step)
    if !regroup.isEmpty {
      let moved = regroup
      regroup = []
      for g in moved {
        register(g.leaf, from: g.before, to: g.after)
        g.leaf.dirty = g.leaf.model.map { StrokeMark($0) } != g.leaf.given
        changed(g.leaf)
      }
    }
    register(l, from: before, to: after)
  }

  /// Undone, what the step took away is there again and what it brought is not: whatever else came to the sheet since
  /// (written on another device) stays.
  private func register(_ l: Leaf, from before: [PKStroke], to after: [PKStroke]) {
    l.stepped = true
    plugin.history.registerUndo(withTarget: l) { [weak self] l in
      guard let me = self, me.leaves[l.sheet] === l else { return }
      me.unpick()
      let now = l.model
      let had = before.map { StrokeMark($0) }, got = after.map { StrokeMark($0) }
      let hadSet = Set(had), gotSet = Set(got)
      var next: [PKStroke] = now.filter { let m = StrokeMark($0); return hadSet.contains(m) || !gotSet.contains(m) }
      let there = Set(next.map { StrokeMark($0) })
      // (each where it lay among the others, as near as they are still there)
      for (i, k) in before.enumerated() where !gotSet.contains(had[i]) && !there.contains(had[i]) { next.insert(k, at: min(i, next.count)) }
      let moved = zip(before, had).filter { !gotSet.contains($0.1) }.map { $0.0 } + zip(after, got).filter { !hadSet.contains($0.1) }.map { $0.0 }
      me.put(l, next, dirty: me.box(of: moved))
      me.step(l, from: now, to: l.model)
    }
    plugin.historySoon()
  }

  /// Where the sheets run on as one, a stroke is kept on the sheet its top lies on. `after` is what a sheet is to
  /// hold, `moved` those of it just written, dropped or put down: when the top of what they cover has left the
  /// sheet they go, together, to the sheet it lies on (in that sheet's points), in the same step to undo. Says the
  /// sheet they are on and which of its strokes they are.
  /// `quiet`: nothing to undo and nothing to keep (the lasso's hold, `regroup`).
  @discardableResult
  private func commit(_ l: Leaf, from before: [PKStroke], to after: [PKStroke], moved: [Int], dirty: CGRect?, quiet: Bool = false) -> (leaf: Leaf, at: [Int]) {
    let h = CGFloat(paper.h)
    if paper.run, h > 0, !moved.isEmpty, let b = box(of: moved.filter { $0 < after.count }.map { after[$0] }) {
      // (the long sheet reaches under them first: the sheet they go to is there to take them)
      reach(Double(l.index) * paper.h + Double(b.maxY))
      let t = min(max(l.index + Int((b.minY / h).rounded(.down)), 0), order.count - 1)
      // (only onto a sheet whose strokes are here: one not yet given them would lose them)
      if t != l.index, let dest = leaves[order[t]], dest.loaded, !dest.isHidden {
        let dy = CGFloat(l.index - t) * h
        let going = Set(moved)
        let gone = moved.filter { $0 < after.count }.map { i -> PKStroke in var m = after[i]; m.transform = m.transform.concatenating(CGAffineTransform(translationX: 0, y: dy)); return m }
        let stay = after.enumerated().filter { !going.contains($0.offset) }.map { $0.element }
        let was = dest.model
        put(l, stay, dirty: dirty, told: !quiet)
        put(dest, was + gone, dirty: dirty?.offsetBy(dx: 0, dy: dy), told: !quiet)
        if !quiet {
          step(l, from: before, to: l.model)
          step(dest, from: was, to: dest.model)
        }
        return (dest, Array(was.count..<dest.model.count))
      }
    }
    put(l, after, dirty: dirty, told: !quiet)
    if !quiet { step(l, from: before, to: l.model) }
    return (l, moved)
  }

  // ── what the plugin asks ──

  func leaf(named id: String) -> Leaf? { leaves.values.first { $0.id == id } }

  /// What the store holds of a sheet. What was written here and not yet kept stays with it; under the Pencil it is
  /// taken when it lifts.
  func fill(_ l: Leaf, _ d: PKDrawing) {
    // (the store's word on a sheet the lasso's hold had rearranged: the hold goes, and the sheets are as they were)
    if regroup.contains(where: { $0.leaf === l }) { unpick() }
    l.loaded = true
    if down && active === l { l.waiting = d; return }
    merge(l, d)
  }

  private func merge(_ l: Leaf, _ d: PKDrawing) {
    let marks = d.strokes.map { StrokeMark($0) }
    let mine = l.model.map { StrokeMark($0) }
    if marks == mine { l.given = marks; l.dirty = false; return }
    var next = d.strokes
    if l.dirty {
      // (what the store has that this sheet was not given comes in, under what is here; what was erased here since
      // the store last heard stays erased, what was written stays written; and what the store held and holds no more was
      // erased on another device, so it goes from here too)
      let known = Set(l.given), here = Set(mine), kept = Set(marks)
      next = zip(d.strokes, marks).filter { !known.contains($0.1) && !here.contains($0.1) }.map { $0.0 } + zip(l.model, mine).filter { !known.contains($0.1) || kept.contains($0.1) }.map { $0.0 }
    }
    let after = Set(next.map { StrokeMark($0) }), was = Set(mine)
    // (a step to undo is of strokes that are here: with one of them gone by the store's word there is none)
    if l.stepped, !was.isSubset(of: after) { forget(l) }
    if picked?.leaf === l { unpick() }
    let gone = l.model.filter { !after.contains(StrokeMark($0)) }, came = next.filter { !was.contains(StrokeMark($0)) }
    l.given = marks
    put(l, next, dirty: box(of: gone + came), told: false)
    l.dirty = l.model.map { StrokeMark($0) } != marks
    if l.dirty { wait(l) }
  }

  func taken(_ l: Leaf) -> (Int, String?) {
    var data: String?
    // (what the lasso's hold moved between sheets is not kept until something is done with it: kept on one sheet
    // and not the other, a stroke would be in the store twice or not at all)
    let model = regroup.first(where: { $0.leaf === l })?.before ?? l.model
    if l.dirty && !(down && active === l) {
      l.dirty = false
      l.given = model.map { StrokeMark($0) }
      data = PKDrawing(strokes: model).dataRepresentation().base64EncodedString()
    }
    return (model.count, data)
  }

  func dirtyLeaves() -> [Leaf] { leaves.values.filter { $0.dirty && !(down && active === $0) } }
  var isDown: Bool { down }
  var selected: Int { picked?.at.count ?? 0 }

  func toolChanged() {
    if down, let l = active, doing != nil { finish(l); spent = true }
    unpick()
    setTouchTypes()
  }

  func setTouchTypes() {
    watch?.allowedTouchTypes = plugin.penTypes
    // where a finger writes, two scroll
    scroll.panGestureRecognizer.minimumNumberOfTouches = plugin.fingerWrites ? 2 : 1
  }

  /// A dev run's: a stroke as if written.
  func write(_ l: Leaf, _ k: PKStroke, rest: Bool) {
    let before = l.model
    let on = commit(l, from: before, to: before + [k], moved: [before.count], dirty: k.renderBounds).leaf
    if rest, plugin.tool.snap == true {
      DispatchQueue.main.async { [weak self, weak on] in if let self = self, let l = on { self.shape(l) } }
    }
  }

  /// A dev run's: a stroke of a sheet (its points), pressure and all, kept as a written one is.
  func hand(_ l: Leaf, _ k: PKStroke) {
    lastActive = l
    keepWritten(l, plugin.sensed(k), nil)
  }

  func wipe(_ l: Leaf) { put(l, [], dirty: box(of: l.model)) }

  /// The surface as it is shown now, as a JPEG: what the page shows in its place while it stands aside.
  func picture() -> String? {
    let b = scroll.bounds.size
    guard b.width > 0, b.height > 0 else { return nil }
    let format = UIGraphicsImageRendererFormat()
    format.scale = screen
    format.opaque = true
    let img = UIGraphicsImageRenderer(size: b, format: format).image { _ in
      scroll.drawHierarchy(in: CGRect(origin: .zero, size: b), afterScreenUpdates: false)
    }
    return img.jpegData(compressionQuality: 0.9)?.base64EncodedString()
  }

  /// (the checks) A point of the sheet in place `page` (from 1; fractions of it) on the view, and on the web view's glass.
  func whereOn(page: Int, x: Double, y: Double) -> (view: CGPoint, glass: CGPoint)? {
    guard page >= 1, page <= order.count, let l = leaves[order[page - 1]] else { return nil }
    let sz = sizeOf(l), k = sOf(l)
    let v = l.convert(CGPoint(x: CGFloat(x) * sz.width * k, y: CGFloat(y) * sz.height * k), to: view)
    let g = plugin.webView.map { view.convert(v, to: $0.scrollView) } ?? v
    return (v, g)
  }

  /// A dev run's: every picture made, for a capture to be of the sheets as they are.
  func whenSharp(_ f: @escaping () -> Void, tries: Int = 80) {
    tend()
    if (making == 0 && leaves.values.allSatisfy { !$0.inkBusy && $0.inkPending == nil && $0.tileAsked.isEmpty }) || tries <= 0 { f(); return }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak self] in self?.whenSharp(f, tries: tries - 1) }
  }

  // ── a touch is coming ──

  private func leaf(at p: CGPoint) -> Leaf? {
    if guest { return leaves.values.first { !$0.isHidden && $0.frame.contains(p) } }
    let step = pageH + gap
    guard step > 0, !order.isEmpty, p.x >= left, p.x <= left + pageW else { return nil }
    let i = Int(((p.y - top) / step).rounded(.down))
    guard i >= 0, i < order.count, p.y <= topOf(i) + pageH, let l = leaves[order[i]] else { return nil }
    // (past a pageless notebook's foot there is no paper)
    if paper.run, l.isHidden || p.y > l.frame.maxY { return nil }
    return l
  }

  /// Every touch passes here first: the page hears that the pages were touched (once a touch: this is asked more than
  /// once for each), and what it has open that closes at a press anywhere else, a menu, a tool's settings, closes.
  func arm(_ point: CGPoint) {
    let now = ProcessInfo.processInfo.systemUptime
    if now - touchedAt > 0.12 { plugin.emit(["kind": "surface", "id": id, "what": "touch"]) }
    touchedAt = now
  }

  private func isPen(_ t: UITouch) -> Bool { t.type == .pencil || plugin.fingerWrites }

  private func point(_ t: UITouch, in l: Leaf) -> CGPoint {
    let p = t.location(in: l)
    return CGPoint(x: p.x / sOf(l), y: p.y / sOf(l))
  }

  func penDown(_ t: UITouch) {
    guard isPen(t), !down else { return }
    if t.type == .pencil {
      // the Pencil writes: the pages stand still under it. A palm's scroll or pinch ends (it is no scroll), and pages
      // still coasting stop where they are
      scroll.panGestureRecognizer.isEnabled = false
      scroll.pinchGestureRecognizer?.isEnabled = false
      if !guest, !steady { settling = true; rebase() }
    }
    halt()
    var began = false
    defer { if !began { letScroll() } }
    guard steady || (guest && t.type == .pencil) else { return }
    let q = t.location(in: content)
    guard var l = leaf(at: q) else { return }
    // what the lasso holds may lie over where two of a pageless notebook's sheets meet: pressed there, it is its own sheet's
    if paper.run, plugin.tool.kind == "select", let k = picked, k.leaf !== l, let b = heldBox() {
      let at = point(t, in: k.leaf)
      if b.insetBy(dx: -8 / s, dy: -8 / s).contains(at) || hypot(at.x - b.maxX, at.y - b.maxY) <= plugin.gripReach / s { l = k.leaf }
    }
    down = true
    began = true
    downAt = ProcessInfo.processInfo.systemUptime
    active = l
    lastActive = l
    spent = false
    doing = nil
    l.quiet?.cancel()
    let p = point(t, in: l)
    let tool = plugin.tool
    if tool.kind == "eraser" {
      unpick()
      doing = .erase(before: [:], last: p)
      erase(l, from: p, to: p)
      ringEraser(at: q)
    } else if tool.kind == "select" {
      if let k = picked, k.leaf === l, let b = heldBox(), hypot(p.x - b.maxX, p.y - b.maxY) <= plugin.gripReach / ks(l) {
        doing = .resize(before: l.model, at: k.at, origin: b.origin, from: p, moved: false)
        lift(l, k.at)
        plugin.emit(["kind": "unpicked", "moving": true])
      } else if let k = picked, k.leaf === l, let b = heldBox(), b.insetBy(dx: -8 / ks(l), dy: -8 / ks(l)).contains(p) {
        doing = .drag(before: l.model, at: k.at, from: p, moved: false)
        lift(l, k.at)
        plugin.emit(["kind": "unpicked", "moving": true])
      } else {
        unpick()
        doing = .loop(points: [p], shown: [q])
        show(loop, path: nil)
        let item = DispatchWorkItem { [weak self, weak l] in
          guard let self = self, let l = l, self.down, self.active === l, !self.spent, case .loop = self.doing else { return }
          self.spent = true
          self.hide(self.loop)
          let on = self.content.convert(q, to: self.view)
          self.plugin.emit(["kind": "rest", "sheet": l.id, "host": self.id, "x": on.x, "y": on.y, "clip": self.plugin.clip.count])
        }
        resting = item
        DispatchQueue.main.asyncAfter(deadline: .now() + plugin.pasteAfter, execute: item)
      }
    } else {
      unpick()
      wrote = nil
      live.begin(plugin.ink, width: CGFloat(tool.width), sense: tool.sense.map { CGFloat($0) })
    }
    let on = content.convert(q, to: view)
    plugin.emit(["kind": "begin", "sheet": l.id, "host": id, "fresh": false, "x": on.x, "y": on.y, "top": l.frame.minY])
    if paper.run {
      // a pageless notebook's one sheet never runs out under the Pencil: there is paper below wherever it is put down
      if tool.kind == "pen" || tool.kind == "highlighter" { reach(Double(l.index) * paper.h + Double(p.y)) }
    } else if !guest, l.index == order.count - 1, grown != l.sheet, p.y > CGFloat(paper.h) * 2 / 3, tool.kind == "pen" || tool.kind == "highlighter" {
      // a notebook never runs out of paper: a stroke begun low on its last sheet asks for the next, once for that sheet
      grown = l.sheet
      plugin.emit(["kind": "surface", "id": id, "what": "grow", "sheet": l.sheet])
    }
  }

  /// Pages that coast, or are being carried somewhere, stop where they are.
  private func halt() {
    guard scroll.isDecelerating || scroll.isDragging || scroll.isTracking || moving else { if guest { onHalt?(false) }; return }
    let i = scroll.contentInset, v = scroll.bounds.size, c = scroll.contentSize
    let o = scroll.contentOffset
    let to = CGPoint(x: min(max(o.x, -i.left), max(-i.left, c.width - v.width + i.right)), y: min(max(o.y, -i.top), max(-i.top, c.height - v.height + i.bottom)))
    scroll.setContentOffset(to, animated: false)
    if guest { onHalt?(true) } else { stir(false) }
  }
  /// (a book's) The Pencil comes down: its pages were moving and have been stopped (true), or were not.
  var onHalt: ((Bool) -> Void)?
  private func letScroll() {
    if !scroll.panGestureRecognizer.isEnabled { scroll.panGestureRecognizer.isEnabled = true }
    if let p = scroll.pinchGestureRecognizer, !p.isEnabled { p.isEnabled = true }
  }

  func penSample(_ t: UITouch, _ event: UIEvent?, ended: Bool) {
    guard live.writing else { return }
    live.add(t, event, ended: ended)
  }

  func penJoined() {
    guard down, !spent else { return }
    // a second finger beside the one that writes: the two scroll, and what the first began is no stroke
    spent = true
    hide(loop)
    live.cancel()
    writing?.box.removeFromSuperlayer()
    writing = nil
    wrote = nil
  }

  func penMoved(_ t: UITouch) {
    guard down, let l = active, !spent, let o = doing else { return }
    let q = t.location(in: content)
    let p = point(t, in: l)
    switch o {
    case let .erase(_, last):
      erase(l, from: last, to: p)
      if case let .erase(now, _) = doing { doing = .erase(before: now, last: p) }
      ringEraser(at: q)
    case let .loop(points, shown):
      if let first = shown.first, hypot(q.x - first.x, q.y - first.y) > 8 { resting?.cancel(); resting = nil }
      doing = .loop(points: points + [p], shown: shown + [q])
      let path = UIBezierPath()
      path.move(to: shown[0])
      for at in shown.dropFirst() { path.addLine(to: at) }
      path.addLine(to: q)
      show(loop, path: path.cgPath)
    case let .drag(before, at, from, _):
      let by = CGAffineTransform(translationX: p.x - from.x, y: p.y - from.y)
      carry(l, by)
      doing = .drag(before: before, at: at, from: from, moved: true)
    case let .resize(before, at, origin, from, _):
      let was = hypot(from.x - origin.x, from.y - origin.y)
      let f = min(max(hypot(max(p.x - origin.x, 1), max(p.y - origin.y, 1)) / max(was, 1), 0.1), 12)
      let by = CGAffineTransform(translationX: -origin.x, y: -origin.y).concatenating(CGAffineTransform(scaleX: f, y: f)).concatenating(CGAffineTransform(translationX: origin.x, y: origin.y))
      carry(l, by)
      doing = .resize(before: before, at: at, origin: origin, from: from, moved: true)
    }
  }

  func penUp(rested: TimeInterval) {
    guard down, let l = active else { return }
    // (let go of without a last touch, `PenWatch.reset`: the stroke ends as far as it has come)
    if live.writing { live.end() }
    down = false
    upAt = ProcessInfo.processInfo.systemUptime
    active = nil
    resting?.cancel()
    resting = nil
    letScroll()
    if let k = wrote, let g = writing {
      wrote = nil
      writing = nil
      glass.append(g)
      plugin.lastShape = nil
      let on = keepWritten(l, plugin.written(k, live), g)
      // (a shape in the main thread's next turn: a step of its own to undo, the stroke as it was written under it)
      if plugin.tool.snap == true, rested >= plugin.restFor {
        let count = on.model.count
        DispatchQueue.main.async { [weak self, weak on] in
          guard let self = self, let l = on, l.model.count == count, !self.down else { return }
          self.shape(l)
        }
      }
    }
    finish(l)
    if let d = l.waiting { l.waiting = nil; merge(l, d) }
    plugin.emit(["kind": "end", "sheet": l.id])
    wait(l)
  }

  private func finish(_ l: Leaf) {
    guard let o = doing else { return }
    doing = nil
    hide(loop)
    hide(reach)
    switch o {
    case let .erase(before, _):
      // (every sheet it reached, one step to undo: what is registered in one turn is undone together)
      for (sheet, was) in before {
        guard let on = leaves[sheet] else { continue }
        if on.model.count != was.count || on.model.map({ StrokeMark($0) }) != was.map({ StrokeMark($0) }) { step(on, from: was, to: on.model) }
      }
    case let .loop(points, _):
      if !spent { pick(l, within: points) }
    case let .drag(before, at, _, moved), let .resize(before, at, _, _, moved):
      drop(l, at, moved: moved, before: before)
    }
  }

  // ── a stroke written ──

  /// The stroke the Pencil wrote is its sheet's now; its layer on the glass (`g`) waits for the tiles that show it.
  @discardableResult
  private func keepWritten(_ l: Leaf, _ k: PKStroke, _ g: OnGlass?) -> Leaf {
    let before = l.model
    keeping = g
    let on = commit(l, from: before, to: before + [k], moved: [before.count], dirty: k.renderBounds).leaf
    keeping = nil
    if let g = g {
      // (no tile of it is to come: nothing waits)
      if g.needs.isEmpty { inkShown(l.sheet, l.ver) }
      // (never on the glass for good, whatever became of the tiles)
      DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self, weak g] in
        guard let self = self, let g = g, self.glass.contains(where: { $0 === g }) else { return }
        g.box.removeFromSuperlayer()
        self.glass.removeAll { $0 === g }
      }
    }
    return on
  }

  /// The stroke just written, drawn again as the shape it most nearly is: one more step to undo.
  private func shape(_ l: Leaf) {
    let before = l.model
    guard let k = before.last else { return }
    let marker = k.ink.inkType == .marker
    guard let found = Shapes.find(Shapes.points(of: k), closed: !marker) else { return }
    plugin.lastShape = found.name
    let made = Shapes.strokes(found, from: k)
    let kept = before.count - 1
    let on = commit(l, from: before, to: Array(before.dropLast()) + made, moved: Array(kept..<kept + made.count), dirty: box(of: [k] + made)).leaf
    plugin.emit(["kind": "shape", "sheet": on.id, "shape": found.name])
  }

  // ── the eraser ──

  private func erase(_ l: Leaf, from a: CGPoint, to b: CGPoint) {
    rub(l, from: a, to: b)
    // what was written on the sheets before and runs on over this one (a pageless notebook's) is under the eraser too
    if paper.run {
      var d = 1
      while d <= NoteSurface.runsOver, l.index - d >= 0 {
        if let above = leaves[order[l.index - d]], above.loaded, above.low > CGFloat(d) * CGFloat(paper.h) - 1 {
          let up = CGFloat(d) * CGFloat(paper.h)
          rub(above, from: CGPoint(x: a.x, y: a.y + up), to: CGPoint(x: b.x, y: b.y + up))
        }
        d += 1
      }
    }
  }

  /// The eraser passed over a sheet from `a` to `b`, in its points.
  private func rub(_ l: Leaf, from a: CGPoint, to b: CGPoint) {
    let t0 = ProcessInfo.processInfo.systemUptime
    defer { plugin.eraseNote(hit: (ProcessInfo.processInfo.systemUptime - t0) * 1000) }
    let r = CGFloat(max(plugin.tool.width, 1)) / ks(l)
    let reach = CGRect(x: min(a.x, b.x), y: min(a.y, b.y), width: abs(a.x - b.x), height: abs(a.y - b.y)).insetBy(dx: -r, dy: -r)
    var left: [PKStroke] = []
    var gone: CGRect?
    let part = plugin.tool.mode == "part"
    for k in l.model {
      if !k.renderBounds.intersects(reach) { left.append(k); continue }
      if part {
        if let rest = Shapes.cut(k, from: a, to: b, within: r) { gone = gone.map { $0.union(k.renderBounds) } ?? k.renderBounds; left.append(contentsOf: rest) } else { left.append(k) }
        continue
      }
      var hit = false
      plugin.along(k, by: max(1, r)) { p, half in
        if self.plugin.far(p, from: a, to: b) <= r + half { hit = true }
        return !hit
      }
      if hit { gone = gone.map { $0.union(k.renderBounds) } ?? k.renderBounds } else { left.append(k) }
    }
    guard let d = gone else { return }
    if case let .erase(before, last) = doing, before[l.sheet] == nil {
      var all = before
      all[l.sheet] = l.model
      doing = .erase(before: all, last: last)
    }
    let t1 = ProcessInfo.processInfo.systemUptime
    put(l, left, dirty: d)
    plugin.erasePut.append((ProcessInfo.processInfo.systemUptime - t1) * 1000)
  }

  /// The content's points to a point of the glass: what is drawn over a book's pages is as thin at any zoom.
  private var thin: CGFloat { guest ? 1 / max(scroll.zoomScale, 0.01) : 1 }

  private func ringEraser(at q: CGPoint) {
    let r = CGFloat(max(plugin.tool.width, 1)) * thin
    show(reach, path: UIBezierPath(ovalIn: CGRect(x: q.x - r, y: q.y - r, width: r * 2, height: r * 2)).cgPath)
  }

  // ── the lasso ──

  private func pick(_ l: Leaf, within points: [CGPoint]) {
    guard points.count >= 3 else { return }
    let path = UIBezierPath()
    path.move(to: points[0])
    for p in points.dropFirst() { path.addLine(to: p) }
    path.close()
    let b = path.bounds
    if b.width + b.height < 8 / ks(l) { return }
    /// The strokes of a sheet the loop holds, the sheet lying `dy` points below the loop's own.
    func held(_ on: Leaf, _ dy: CGFloat) -> [Int] {
      var at: [Int] = []
      for (i, k) in on.model.enumerated() where k.renderBounds.offsetBy(dx: 0, dy: dy).intersects(b) {
        var all = 0, inside = 0
        plugin.along(k, by: max(2, 4 / ks(on))) { p, _ in
          all += 1
          if path.contains(CGPoint(x: p.x, y: p.y + dy)) { inside += 1 }
          return true
        }
        if all > 0, inside * 2 > all { at.append(i) }
      }
      return at
    }
    var at = held(l, 0)
    var on = l
    if paper.run {
      // one sheet: the loop holds what is in it whichever of the sheets it is kept on, the one before (whose strokes
      // run on over this one) and the one after (which the loop may reach). All of it is then kept on one sheet,
      // the one its top lies on, so it is moved, coloured and cut as one thing
      let h = CGFloat(paper.h)
      var others: [(leaf: Leaf, at: [Int], dy: CGFloat)] = []
      // (the sheets before, as far up as a stroke of theirs runs on to here, and the one after)
      for d in (1...NoteSurface.runsOver).map({ -$0 }) + [1] {
        let i = l.index + d
        guard i >= 0, i < order.count, let n = leaves[order[i]], n.loaded, !n.isHidden else { continue }
        if d < -1, n.low <= CGFloat(-d) * h - 1 { continue }
        let got = held(n, CGFloat(d) * h)
        if !got.isEmpty { others.append((n, got, CGFloat(d) * h)) }
      }
      if !others.isEmpty {
        // (each moved into the loop's sheet's points first; `commit` then takes them where their top lies.
        // Nothing of it is a step to undo or a thing to keep by itself: `regroup`)
        let near = (max(0, l.index - NoteSurface.runsOver)...min(order.count - 1, l.index + 1)).compactMap { leaves[order[$0]] }
        let were = near.map { ($0, $0.model) }
        let before = l.model
        var after = before
        for o in others {
          let mine = Set(o.at)
          let was = o.leaf.model
          for i in o.at { var m = was[i]; m.transform = m.transform.concatenating(CGAffineTransform(translationX: 0, y: o.dy)); after.append(m) }
          put(o.leaf, was.enumerated().filter { !mine.contains($0.offset) }.map { $0.element }, dirty: nil, told: false)
        }
        let got = commit(l, from: before, to: after, moved: at + Array(before.count..<after.count), dirty: nil, quiet: true)
        on = got.leaf
        at = got.at
        regroup = were.filter { $0.0.model.map { StrokeMark($0) } != $0.1.map { StrokeMark($0) } }.map { ($0.0, $0.1, $0.0.model) }
      }
    }
    if at.isEmpty { return }
    picked = (on, at)
    ring()
    tellPicked()
  }

  private func heldBox() -> CGRect? {
    guard let k = picked else { return nil }
    return box(of: k.at.filter { $0 < k.leaf.model.count }.map { k.leaf.model[$0] })
  }

  func tellPicked() {
    guard let k = picked, let b = heldBox() else { return }
    let on = k.leaf.convert(onLeaf(b, k.leaf), to: view)
    plugin.emit(["kind": "picked", "sheet": k.leaf.id, "host": id, "count": k.at.count, "clip": plugin.clip.count, "x": on.minX, "y": on.minY, "w": on.width, "h": on.height])
  }

  private func ring() {
    guard let k = picked, let b = heldBox() else {
      hide(outline)
      hide(grip)
      return
    }
    let r = k.leaf.convert(onLeaf(b, k.leaf), to: content).insetBy(dx: -4 * thin, dy: -4 * thin)
    show(outline, path: UIBezierPath(rect: r).cgPath)
    show(grip, path: UIBezierPath(ovalIn: CGRect(x: r.maxX - 7 * thin, y: r.maxY - 7 * thin, width: 14 * thin, height: 14 * thin)).cgPath)
  }

  func unpick() {
    if !regroup.isEmpty {
      // nothing was done with what the lasso held: each sheet holds what it held before the hold
      let moved = regroup
      regroup = []
      for g in moved { put(g.leaf, g.before, dirty: nil, told: false) }
    }
    if picked == nil { return }
    picked = nil
    hide(outline)
    hide(grip)
    plugin.emit(["kind": "unpicked"])
  }

  /// What the lasso holds comes off the sheet into a picture of its own, which is moved under the Pencil.
  private func lift(_ l: Leaf, _ at: [Int]) {
    guard let b = heldBox() else { return }
    let d = b.insetBy(dx: -3, dy: -3)
    let s = ks(l)
    let pp = CGPoint.zero
    let x0 = (d.minX * s * screen + pp.x).rounded(.down) - pp.x, y0 = (d.minY * s * screen + pp.y).rounded(.down) - pp.y
    let x1 = (d.maxX * s * screen + pp.x).rounded(.up) - pp.x, y1 = (d.maxY * s * screen + pp.y).rounded(.up) - pp.y
    let region = CGRect(x: x0 / screen / s, y: y0 / screen / s, width: (x1 - x0) / screen / s, height: (y1 - y0) / screen / s)
    let most = (16_000_000 / max((x1 - x0) * (y1 - y0), 1)).squareRoot()
    let f = min(1, most)
    var j = job(l, region: region, pw: max(1, Int((x1 - x0) * f)), ph: max(1, Int((y1 - y0) * f)))
    j.strokes = at.filter { $0 < l.geoms.count }.map { l.geoms[$0] }
    j.above = []
    j.bare = true
    let img = Paint.make(j)
    l.lifted = Set(at)
    repaint(l, b)
    tend()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    held.transform = CATransform3DIdentity
    held.anchorPoint = .zero
    held.contents = img
    heldRegion = region
    if paper.run {
      // (one sheet: what is carried is not cut where the sheet it is kept on ends)
      held.frame = onLeaf(region).offsetBy(dx: l.frame.minX, dy: l.frame.minY)
      marks.layer.addSublayer(held)
    } else {
      held.frame = onLeaf(region, l)
      l.layer.addSublayer(held)
    }
    CATransaction.commit()
  }

  /// A part of a sheet (in its points) is to be drawn again, as it is now: at once over its pictures, and where a pageless notebook's strokes run on over the next sheet, there too.
  private func repaint(_ l: Leaf, _ d: CGRect) {
    l.change()
    if guest { onInk?(l.sheet, l.ver, d); return }
    inkDirty(l, d)
    for n in under(l, low: d.maxY) {
      n.leaf.change()
      if d.maxY > n.up { inkDirty(n.leaf, d.offsetBy(dx: 0, dy: -n.up)) }
    }
  }

  private var carried = CGAffineTransform.identity
  private func carry(_ l: Leaf, _ by: CGAffineTransform) {
    carried = by
    // the picture's own corner is where the transform begins: about the sheet's
    let o = onLeaf(heldRegion, l).origin
    let sl = sOf(l)
    let tx = by.a * o.x + by.c * o.y - o.x + by.tx * sl, ty = by.b * o.x + by.d * o.y - o.y + by.ty * sl
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    held.setAffineTransform(CGAffineTransform(a: by.a, b: by.b, c: by.c, d: by.d, tx: tx, ty: ty))
    // the dashed box goes with it
    if let k = picked, let b = box(of: k.at.filter { $0 < l.model.count }.map { l.model[$0] }) {
      let r = l.convert(onLeaf(b.applying(by), l), to: content).insetBy(dx: -4 * thin, dy: -4 * thin)
      outline.path = UIBezierPath(rect: r).cgPath
      grip.path = UIBezierPath(ovalIn: CGRect(x: r.maxX - 7 * thin, y: r.maxY - 7 * thin, width: 14 * thin, height: 14 * thin)).cgPath
    }
    CATransaction.commit()
  }

  /// The Pencil lifted from what the lasso holds: its strokes lie where they were carried to, one step to undo.
  private func drop(_ l: Leaf, _ at: [Int], moved: Bool, before: [PKStroke]) {
    var strokes = before
    let was = box(of: at.filter { $0 < before.count }.map { before[$0] })
    if moved { for i in at where i < strokes.count { strokes[i].transform = before[i].transform.concatenating(carried) } }
    carried = .identity
    l.lifted = []
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    if moved {
      let now = box(of: at.filter { $0 < strokes.count }.map { strokes[$0] })
      // (dropped past where its sheet ends, a pageless notebook's selection is kept on the sheet its top now lies on)
      let got = commit(l, from: before, to: strokes, moved: at, dirty: was.map { w in now.map { w.union($0) } ?? w } ?? now)
      if picked != nil { picked = (got.leaf, got.at) }
    } else {
      if let w = was { repaint(l, w) } else { l.change() }
      tend()
    }
    held.contents = nil
    held.removeFromSuperlayer()
    CATransaction.commit()
    ring()
    tellPicked()
  }

  /// Something done with what the lasso holds. False when it holds nothing.
  func selection(_ op: String, color c: UIColor?) -> Bool {
    guard !down, let k = picked else { return false }
    let l = k.leaf
    let before = l.model
    var strokes = before
    let at = k.at.filter { $0 < strokes.count }
    if at.isEmpty { return false }
    let mine = Set(at)
    let was = box(of: at.map { strokes[$0] })
    switch op {
    case "copy", "cut":
      plugin.clip = at.map { strokes[$0] }
      plugin.clipBox = was ?? .zero
      UIPasteboard.general.setData(PKDrawing(strokes: plugin.clip).dataRepresentation(), forPasteboardType: PKAppleDrawingTypeIdentifier as String)
      if op == "copy" { tellPicked(); return true }
      fallthrough
    case "delete":
      strokes = strokes.enumerated().filter { !mine.contains($0.offset) }.map { $0.element }
      unpick()
      put(l, strokes, dirty: was)
      step(l, from: before, to: l.model)
    case "duplicate":
      let by = CGAffineTransform(translationX: 16, y: 16)
      let n = strokes.count
      for i in at { strokes.append(plugin.renamed(strokes[i], transform: strokes[i].transform.concatenating(by))) }
      unpick()
      let got = commit(l, from: before, to: strokes, moved: Array(n..<strokes.count), dirty: was?.offsetBy(dx: 16, dy: 16))
      picked = (got.leaf, got.at)
      ring()
      tellPicked()
    case "color":
      guard let c = c else { return false }
      for i in at {
        var k2 = plugin.renamed(strokes[i], transform: strokes[i].transform)
        k2.ink = PKInk(strokes[i].ink.inkType, color: c.withAlphaComponent(strokes[i].ink.color.cgColor.alpha))
        strokes[i] = k2
      }
      unpick()
      put(l, strokes, dirty: was)
      step(l, from: before, to: l.model)
      picked = (l, at)
      ring()
      tellPicked()
    default:
      return false
    }
    return true
  }

  /// What was cut or copied put down on a sheet, its middle at a place on the surface.
  func paste(on l: Leaf, at q: CGPoint) -> Bool {
    guard !down, !plugin.clip.isEmpty else { return false }
    let on = view.convert(q, to: l)
    var p = CGPoint(x: on.x / sOf(l), y: on.y / sOf(l))
    let size = sizeOf(l)
    let cb = plugin.clipBox
    p.x = min(max(p.x, min(cb.width / 2, size.width / 2)), max(size.width - cb.width / 2, size.width / 2))
    if paper.run {
      // (one long sheet: held only to its top)
      p.y = max(p.y, cb.height / 2 - CGFloat(l.index) * size.height)
    } else {
      p.y = min(max(p.y, min(cb.height / 2, size.height / 2)), max(size.height - cb.height / 2, size.height / 2))
    }
    let by = CGAffineTransform(translationX: p.x - cb.midX, y: p.y - cb.midY)
    let before = l.model
    var strokes = before
    let n = strokes.count
    for k in plugin.clip { strokes.append(plugin.renamed(k, transform: k.transform.concatenating(by))) }
    unpick()
    let got = commit(l, from: before, to: strokes, moved: Array(n..<strokes.count), dirty: cb.applying(by))
    picked = (got.leaf, got.at)
    ring()
    tellPicked()
    return true
  }

  private func show(_ l: CAShapeLayer, path: CGPath?) {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    if l.superlayer !== marks.layer { marks.layer.addSublayer(l) }
    l.zPosition = 10
    if guest {
      l.lineWidth = (l === reach ? 1 : 1.5) * thin
      if l === loop || l === outline { l.lineDashPattern = [NSNumber(value: Double(6 * thin)), NSNumber(value: Double(4 * thin))] }
      l.contentsScale = screen * max(1, scroll.zoomScale)
    }
    l.path = path
    CATransaction.commit()
  }

  private func hide(_ l: CAShapeLayer) {
    if l.superlayer == nil { return }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    l.path = nil
    l.removeFromSuperlayer()
    CATransaction.commit()
  }

  // ── fingers: a box, a tag, taps ──

  @objc private func addPressed() {
    plugin.emit(["kind": "surface", "id": id, "what": "add"])
  }

  @objc private func held(_ g: UILongPressGestureRecognizer) {
    let q = g.location(in: content)
    switch g.state {
    case .began:
      guard let l = leaf(at: q) else { return }
      boxFrom = q
      boxLeaf = l
      // the hold is up: the finger's drag is the box's now, not the scroll's
      let pan = scroll.panGestureRecognizer
      pan.isEnabled = false
      pan.isEnabled = true
      ghost.strokeColor = (colour(look.accent) ?? .orange).cgColor
      ghost.fillColor = (colour(look.accent) ?? .orange).withAlphaComponent(0.08).cgColor
      show(ghost, path: UIBezierPath(rect: CGRect(x: q.x - 1, y: q.y - 1, width: 2, height: 2)).cgPath)
      plugin.emit(["kind": "surface", "id": id, "what": "boxing"])
    case .changed:
      guard let from = boxFrom else { return }
      show(ghost, path: UIBezierPath(rect: CGRect(x: min(from.x, q.x), y: min(from.y, q.y), width: abs(q.x - from.x), height: abs(q.y - from.y))).cgPath)
    case .ended:
      hide(ghost)
      guard let from = boxFrom, let l = boxLeaf else { return }
      boxFrom = nil
      boxLeaf = nil
      if abs(q.x - from.x) < 8 || abs(q.y - from.y) < 6 { return }
      func on(_ v: CGFloat) -> Double { Double(min(1, max(0, v))) }
      // (of the sheet whole, where a pageless notebook's last is shown in part)
      let f = CGRect(x: left, y: topOf(l.index), width: pageW, height: pageH)
      let x = on((min(from.x, q.x) - f.minX) / f.width), y = on((min(from.y, q.y) - f.minY) / f.height)
      let r = on((max(from.x, q.x) - f.minX) / f.width), b = on((max(from.y, q.y) - f.minY) / f.height)
      if r - x <= 0.005 || b - y <= 0.003 { return }
      plugin.emit(["kind": "surface", "id": id, "what": "boxed", "page": l.index + 1, "x": x, "y": y, "w": r - x, "h": b - y])
    default:
      hide(ghost)
      boxFrom = nil
      boxLeaf = nil
    }
  }

  @objc private func tapped(_ g: UITapGestureRecognizer) {
    guard g.state == .ended else { return }
    let q = g.location(in: content)
    if let t = tagRects.first(where: { $0.rect.insetBy(dx: -10, dy: -8).contains(q) }) {
      let on = content.convert(t.rect, to: view)
      plugin.emit(["kind": "surface", "id": id, "what": "tag", "key": t.key, "x": on.minX, "y": on.minY, "w": on.width, "h": on.height])
      return
    }
    // a tap lets go of the boxes drawn and of what the lasso holds
    if plugin.fingerWrites, leaf(at: q) != nil { return }
    if picked != nil { unpick() }
    plugin.emit(["kind": "surface", "id": id, "what": "tap"])
  }

  @objc private func tappedTwice(_ g: UITapGestureRecognizer) {
    guard g.state == .ended, !scroll.isZooming else { return }
    let fitted = abs(base - 1) < 0.005
    zoom(to: fitted ? (lastZoom ?? 2) : 1, animated: true, about: g.location(in: content))
  }

  @objc private func fingers(_ g: UITapGestureRecognizer) {
    // (two places of a palm that lay beside the Pencil and lifts with it are not two fingers' tap)
    guard g.state == .ended, !down, ProcessInfo.processInfo.systemUptime - max(upAt, downAt) > 0.3 else { return }
    plugin.turn(back: g.numberOfTouchesRequired < 3)
  }

  /// A dev run's: three fingers tapped, which no simulator's rig can make.
  func threeTapped() { plugin.turn(back: false) }

  // ── the passages' boxes and tags ──

  private func drawMarks() {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    for l in markLayers { l.removeFromSuperlayer() }
    markLayers = []
    tagRects = []
    pendingRect = nil
    let accent = colour(look.accent) ?? .orange
    let roomy = scroll.contentInset.left + left >= tagRoom
    for m in markSpecs {
      guard m.page >= 1, m.page <= order.count else { continue }
      let f = CGRect(x: left, y: topOf(m.page - 1), width: pageW, height: pageH)
      let r = CGRect(x: f.minX + CGFloat(m.x) * f.width, y: f.minY + CGFloat(m.y) * f.height, width: CGFloat(m.w) * f.width, height: CGFloat(m.h) * f.height)
      let box = CAShapeLayer()
      box.path = UIBezierPath(roundedRect: r, cornerRadius: 2).cgPath
      box.lineWidth = m.cur == true ? 2 : 1.5
      box.strokeColor = accent.withAlphaComponent(m.dis == true ? 0.5 : m.cur == true ? 1 : 0.8).cgColor
      box.fillColor = accent.withAlphaComponent(m.pending == true ? 0.1 : m.flash == true ? 0.18 : m.cur == true ? 0.07 : 0.03).cgColor
      if m.dis == true || m.pending == true { box.lineDashPattern = [5, 4] }
      marks.layer.addSublayer(box)
      markLayers.append(box)
      if m.pending == true {
        pendingRect = r
        if let no = m.no { label("\(no)", at: CGPoint(x: r.minX + 4, y: r.minY + 3), size: 11, colour: accent, plate: nil) }
        continue
      }
      guard let tag = m.tag else { continue }
      let text = roomy ? tag : (tag.hasPrefix("↳") ? "↳" : "§")
      let at = CGPoint(x: f.maxX + (roomy ? 12 : 4), y: r.minY)
      let rect = label(text, at: at, size: roomy ? 12 : 13, colour: m.cur == true ? (colour(look.fg) ?? .black) : accent.withAlphaComponent(m.dis == true ? 0.6 : 1), plate: colour(look.tag), width: roomy ? min(tagRoom - 24, 220) : nil)
      tagRects.append((m.key, rect))
    }
    CATransaction.commit()
  }

  @discardableResult
  private func label(_ text: String, at: CGPoint, size: CGFloat, colour c: UIColor, plate: UIColor?, width: CGFloat? = nil) -> CGRect {
    let font = UIFont.systemFont(ofSize: size, weight: .medium)
    var box = (text as NSString).size(withAttributes: [.font: font])
    if let w = width { box.width = min(box.width, w) }
    let pad: CGFloat = plate == nil ? 0 : 4
    let frame = CGRect(x: at.x, y: at.y, width: (box.width + 1).rounded(.up) + pad * 2, height: (box.height + 1).rounded(.up) + pad)
    let t = CATextLayer()
    t.string = text
    t.font = font
    t.fontSize = size
    t.foregroundColor = c.cgColor
    t.contentsScale = screen * max(1, min(base, 4))
    t.truncationMode = .end
    t.frame = frame.insetBy(dx: pad, dy: pad / 2)
    if let p = plate {
      let back = CALayer()
      back.frame = frame
      back.backgroundColor = p.cgColor
      back.cornerRadius = 4
      back.borderWidth = 1 / screen
      back.borderColor = (colour(look.line) ?? .gray).cgColor
      marks.layer.addSublayer(back)
      markLayers.append(back)
    }
    marks.layer.addSublayer(t)
    markLayers.append(t)
    return frame
  }

  // ── how it stands, for the checks ──

  func state() -> SurfaceState {
    let sc = screen
    let ks0 = guest ? scroll.zoomScale : s
    func device(_ v: UIView) -> Box {
      let r = v.convert(v.bounds, to: nil)
      return Box(CGRect(x: r.minX * sc, y: r.minY * sc, width: r.width * sc, height: r.height * sc))
    }
    let web = plugin.webView
    func onWeb(_ r: CGRect, from v: UIView) -> Box { Box(web.map { v.convert(r, to: $0.scrollView) } ?? r) }
    let current = pageInView()
    let list = order.compactMap { leaves[$0] }.map { l -> LeafState in
      let shownW = l.convert(l.bounds, to: nil).width * sc
      let has = l.rest.contents != nil
      var drawn: Double?
      if has, let k = l.restKey, shownW > 0 { drawn = (Double(CGFloat(k[1]) / shownW) * 1000).rounded() / 1000 }
      // (its tiles, where there are some of this layout: a pixel of theirs to a pixel of the screen, and how many
      // pixels they cover; `patches`, the tiles asked for and not yet come)
      let ts = l.tileLayout == Int((s * 100000).rounded()) ? Array(l.tiles.values) : []
      var fine: [Int]? = nil
      if let t = ts.first, let c = t.contents {
        let w = t.convert(t.bounds, to: nil).width * sc
        if w > 0 { drawn = (Double(CGFloat((c as! CGImage).width) / w) * 1000).rounded() / 1000 }
        let u = ts.reduce(CGRect.null) { $0.union($1.frame) }
        fine = [Int((u.width * sc).rounded()), Int((u.height * sc).rounded())]
      }
      return LeafState(id: l.id, sheet: l.sheet, device: device(l), strokes: l.model.count, loaded: l.loaded, dirty: l.dirty, rest: has ? l.restKey.map { [$0[1], $0[2]] } : nil, fine: fine, patches: l.tileAsked.count, drawn: drawn, current: l.index + 1 == current, ours: l.geoms.filter { $0.ours }.count, theirs: l.geoms.filter { !$0.ours }.count)
    }
    let memory = leaves.values.reduce(0) { $0 + $1.bytes() }
    return SurfaceState(id: id, at: onWeb(view.bounds, from: view), device: device(view), base: Double(base), stretch: Double(scroll.zoomScale), zoom: Double(base * scroll.zoomScale), offset: [Double(scroll.contentOffset.x), Double(scroll.contentOffset.y)], content: [Double(scroll.contentSize.width), Double(scroll.contentSize.height)], inset: [Double(scroll.contentInset.left), Double(scroll.contentInset.top)], phase: phase, page: current, pages: order.count, sheets: list, canvas: [Double(ks0), 1, Double(glass.count)], memory: memory, holes: (view as? SurfaceView)?.holes.count ?? 0, marks: markSpecs.filter { $0.pending != true }.count, pendings: markSpecs.filter { $0.pending == true }.count, tags: tagRects.map { onWeb($0.rect, from: content) }, add: showAdd ? onWeb(addButton.frame, from: content) : nil, pending: pendingRect.map { onWeb($0, from: content) }, length: paper.run ? runLen : nil, shown: leaves.values.filter { !$0.isHidden }.count, making: making, sharpAfter: sharpAfter, blend: (guest ? bookDark : look.dark) ? "screenBlendMode" : "multiplyBlendMode", paper: paper, dark: look.dark, colours: [look.paper, look.rule, look.dot, look.margin, look.desk])
  }

  /// Its sheets as the checks know a canvas's sheet (`SheetState`), and itself as a host: what was asked of the canvases over a notebook's pages is asked of these.
  func sheetStates() -> [SheetState] {
    let sc = screen
    guard let web = plugin.webView else { return [] }
    return order.compactMap { leaves[$0] }.filter { $0.loaded }.map { l in
      // (a book's page far from the view is out of its content: where it lies is its frame there)
      let inWindow = guest ? content.convert(l.frame, to: nil) : l.convert(l.bounds, to: nil)
      let device = CGRect(x: inWindow.minX * sc, y: inWindow.minY * sc, width: inWindow.width * sc, height: inWindow.height * sc)
      var drawn: [Double] = []
      if let k = l.restKey, l.rest.contents != nil, device.width > 0 { drawn.append((Double(CGFloat(k[1]) / device.width) * 100).rounded() / 100) }
      if let t = l.tiles.values.first, let c = t.contents { let w = t.convert(t.bounds, to: nil).width * sc; if w > 0 { drawn = [(Double(CGFloat((c as! CGImage).width) / w) * 100).rounded() / 100] } }
      return SheetState(id: l.id, strokes: l.model.count, shown: true, dirty: l.dirty, at: Box(guest ? content.convert(l.frame, to: web.scrollView) : l.convert(l.bounds, to: web.scrollView)), pixels: Double(sOf(l) * sc * scroll.zoomScale), blend: look.dark ? "screenBlendMode" : "multiplyBlendMode", device: Box(device), stretch: Double(scroll.zoomScale), drawn: drawn)
    }
  }

  func hostState() -> HostState {
    let on = plugin.webView.map { view.convert(view.bounds, to: $0.scrollView) } ?? view.frame
    return HostState(id: id, follows: true, offset: Double(scroll.contentOffset.y), port: Box(on), zoomer: true, layers: [], phase: phase == "rest" ? nil : phase)
  }

  /// A dev run's: where what the lasso holds lies, on the page.
  func heldAt() -> Box? {
    guard let k = picked, let b = heldBox(), let web = plugin.webView else { return nil }
    return Box(k.leaf.convert(onLeaf(b, k.leaf), to: web.scrollView))
  }

  /// A dev run's: a sheet as it is drawn here, a pixel of the picture to a pixel of the screen, and PencilKit's own picture of the same strokes at the screen's pixels and at twice them (made half the size again): to hold one against the other.
  func pictures(_ l: Leaf, name: String) -> [String: Int]? {
    // (the sheet's upper left, where a check's strokes are: the whole of a sheet far zoomed into is more than a picture holds)
    let part = CGRect(x: 0, y: 0, width: min(CGFloat(paper.w), 310), height: min(CGFloat(paper.h), 330))
    let pw = Int((part.width * s * screen).rounded(.down)), ph = Int((part.height * s * screen).rounded(.down))
    let region = CGRect(x: 0, y: 0, width: CGFloat(pw) / (s * screen), height: CGFloat(ph) / (s * screen))
    var j = job(l, region: region, pw: pw, ph: ph)
    j.paper.kind = "blank"
    j.look.paper = "#ffffff"
    j.look.dark = false
    guard let ours = Paint.make(j) else { return nil }
    let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    let safe = name.replacingOccurrences(of: "/", with: "-")
    func write(_ img: CGImage, _ suffix: String) {
      let format = UIGraphicsImageRendererFormat()
      format.scale = 1
      format.opaque = true
      let size = CGSize(width: pw, height: ph)
      let png = UIGraphicsImageRenderer(size: size, format: format).pngData { c in
        UIColor.white.setFill()
        c.fill(CGRect(origin: .zero, size: size))
        c.cgContext.interpolationQuality = .high
        UIImage(cgImage: img, scale: 1, orientation: .up).draw(in: CGRect(origin: .zero, size: size))
      }
      try? png.write(to: docs.appendingPathComponent("\(safe)\(suffix).png"))
    }
    write(ours, "-ours")
    let d = PKDrawing(strokes: l.model)
    UITraitCollection(userInterfaceStyle: .light).performAsCurrent {
      if let one = d.image(from: region, scale: s * self.screen).cgImage { write(one, "-pk") }
      if let two = d.image(from: region, scale: s * self.screen * 2).cgImage { write(two, "-pk2") }
    }
    return ["w": pw, "h": ph]
  }
}
