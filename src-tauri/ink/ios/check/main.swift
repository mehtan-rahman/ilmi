// The iPad's ink engine driven without an app: the plugin's own sources, touches made by hand.
import PencilKit
import Tauri
import UIKit

setvbuf(stdout, nil, _IONBF, 0)
for g in [SIGTRAP, SIGILL, SIGSEGV, SIGABRT] { signal(g) { _ in for l in Thread.callStackSymbols.prefix(16) { print(l) }; _exit(9) } }
var bad = 0
func say(_ ok: Bool, _ s: String) { print("\(ok ? "pass" : "FAIL"): \(s)"); if !ok { bad += 1 } }
func spin(_ s: Double) { RunLoop.main.run(until: Date().addingTimeInterval(s)) }
@discardableResult func until(_ s: Double, _ f: () -> Bool) -> Bool { let t = Date(); while Date().timeIntervalSince(t) < s { if f() { return true }; spin(0.005) }; return f() }

final class P: InkPlugin {
  var heard: [[String: Any]] = []
  override func emit(_ m: [String: Any]) { heard.append(m) }
  func count(_ kind: String, _ what: String? = nil) -> Int { heard.filter { $0["kind"] as? String == kind && (what == nil || $0["what"] as? String == what) }.count }
}
let plugin = P()
func call(_ f: (Invoke) throws -> Void, _ a: [String: Any]) -> [String: Any] {
  var out: [String: Any]?
  let json = String(data: try! JSONSerialization.data(withJSONObject: a), encoding: .utf8)!
  try! f(Invoke(command: "", callback: 1, error: 2, sendResponse: { id, s in
    if id == 2 { print("refused: \(s ?? "")") }
    out = s.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] } ?? [:]
  }, sendChannelData: { _, _ in }, data: json))
  until(5) { out != nil }
  return out ?? [:]
}
func tool(_ kind: String, _ color: String = "#ff0000", _ width: Double = 3, _ more: [String: Any] = [:]) {
  _ = call(plugin.tool, ["tool": ["kind": kind, "color": color, "width": width].merging(more) { $1 }])
}

final class T: UITouch {
  var at = CGPoint.zero          // in `on`
  weak var on: UIView?
  var ty: UITouch.TouchType = .pencil
  var when: TimeInterval = 0
  override var type: UITouch.TouchType { ty }
  override var timestamp: TimeInterval { when }
  override var force: CGFloat { 1 }
  override var maximumPossibleForce: CGFloat { 4 }
  override var altitudeAngle: CGFloat { 0.9 }
  override func azimuthAngle(in v: UIView?) -> CGFloat { 0.8 }
  override func location(in v: UIView?) -> CGPoint { on!.convert(at, to: v ?? on!) }
  override func preciseLocation(in v: UIView?) -> CGPoint { location(in: v) }
}

let host = UIView(frame: CGRect(x: 0, y: 0, width: 900, height: 1100))
let dec = JSONDecoder()
let HASH = "abc"
var seq = 0
func open(_ id: String = "pdf:1", dark: Bool = false, zoom: Double = 1, range: ClosedRange<Int> = 1...6) -> PdfSurface {
  let s = PdfSurface.all[id] ?? { let m = PdfSurface(id: id, path: CommandLine.arguments[1], plugin: plugin)!; PdfSurface.all[id] = m; host.addSubview(m.view); return m }()
  seq += 1
  let a: [String: Any] = ["id": id, "x": 0, "y": 0, "w": 900, "h": 1100, "path": CommandLine.arguments[1], "hash": HASH, "seq": seq, "zoom": zoom, "dark": dark, "first": range.lowerBound, "last": min(range.upperBound, s.count), "top": 12]
  s.take(try! dec.decode(PdfSurfaceArgs.self, from: JSONSerialization.data(withJSONObject: a)), at: CGRect(x: 0, y: 0, width: 900, height: 1100))
  return s
}
func shut(_ id: String = "pdf:1") { PdfSurface.all[id]?.remove(); PdfSurface.all[id] = nil }
func sheet(_ n: Int) -> String { "p.\(HASH).\(n)" }
func fill(_ n: Int, _ d: PKDrawing?) { _ = call(plugin.fill, ["sheet": sheet(n), "drawing": d.map { $0.dataRepresentation().base64EncodedString() } ?? NSNull(), "names": []]) }
func take(_ n: Int) -> PKDrawing? { (call(plugin.take, ["sheet": sheet(n)])["drawing"] as? String).flatMap { Data(base64Encoded: $0) }.flatMap { try? PKDrawing(data: $0) } }
func strokes(_ n: Int) -> Int { plugin.leaf(sheet(n))?.1.model.count ?? -1 }

/// The store's own way: taken apart a stroke at a time and put together again (`native/ink.m`).
@_silgen_name("ilmi_ink_split") func csplit(_ d: UnsafePointer<UInt8>, _ n: Int, _ o: UnsafeMutablePointer<UnsafeMutablePointer<UInt8>?>, _ m: UnsafeMutablePointer<Int>) -> Int32
@_silgen_name("ilmi_ink_join") func cjoin(_ d: UnsafePointer<UInt8>, _ n: Int, _ o: UnsafeMutablePointer<UnsafeMutablePointer<UInt8>?>, _ m: UnsafeMutablePointer<Int>) -> Int32
func names(_ recs: Data) -> [(name: String, at: Double, one: Data)] {
  var out: [(String, Double, Data)] = [], i = 0
  while i + 28 <= recs.count {
    let name = String(decoding: recs[i..<i + 16], as: UTF8.self)
    let at = recs[(i + 16)..<(i + 24)].withUnsafeBytes { $0.loadUnaligned(as: Double.self) }
    let n = Int(recs[(i + 24)..<(i + 28)].withUnsafeBytes { $0.loadUnaligned(as: UInt32.self) })
    out.append((name, at, Data(recs[(i + 28)..<(i + 28 + n)]))); i += 28 + n
  }
  return out
}
func split(_ d: PKDrawing) -> [(name: String, at: Double, one: Data)] {
  let b = [UInt8](d.dataRepresentation()); var o: UnsafeMutablePointer<UInt8>?; var n = 0
  precondition(csplit(b, b.count, &o, &n) == 0); return names(Data(bytes: o!, count: n))
}
func asStore(_ d: PKDrawing) -> PKDrawing {
  var recs = Data()
  for k in split(d) { var n = UInt32(k.one.count); recs.append(Data(bytes: &n, count: 4)); recs.append(k.one) }
  if recs.isEmpty { return PKDrawing() }
  var o: UnsafeMutablePointer<UInt8>?; var n = 0; let b = [UInt8](recs)
  precondition(cjoin(b, b.count, &o, &n) == 0); return try! PKDrawing(data: Data(bytes: o!, count: n))
}

// the glass, drawn as the layers are now
func glass(_ s: PdfSurface) -> (Int, Int) -> [Int] {
  let w = 900, h = 1100
  var px = [UInt8](repeating: 255, count: w * h * 4)
  let c = CGContext(data: &px, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
  c.translateBy(x: 0, y: CGFloat(h)); c.scaleBy(x: 1, y: -1)
  s.view.layer.render(in: c)
  return { x, y in x < 0 || y < 0 || x >= w || y >= h ? [0, 0, 0] : (0..<3).map { Int(px[(y * w + x) * 4 + $0]) } }
}
func isRed(_ s: PdfSurface, _ p: CGPoint) -> Bool {
  let g = glass(s)
  for dy in -3...3 { let c = g(Int(p.x), Int(p.y) + dy); if c[0] > 200 && c[1] < 170 && c[2] < 170 { return true } }
  return false
}
/// A place of a page (its fractions) in the surface's view.
func at(_ s: PdfSurface, _ n: Int, _ x: CGFloat, _ y: CGFloat) -> CGPoint { let f = s.frames[n - s.first]; return s.content.convert(CGPoint(x: f.minX + f.width * x, y: f.minY + f.height * y), to: s.view) }
var clock = ProcessInfo.processInfo.systemUptime
func pencil(_ s: PdfSurface, _ pts: [CGPoint], ty: UITouch.TouchType = .pencil, lift: Bool = true) -> T {
  let t = T(); t.on = s.view; t.ty = ty; t.at = pts[0]
  clock = max(clock + 0.05, ProcessInfo.processInfo.systemUptime); t.when = clock
  let w = s.ink!
  w.penDown(t); w.penSample(t, nil, ended: false)
  for a in pts.dropFirst() { t.at = a; clock += 0.008; t.when = clock; w.penSample(t, nil, ended: false); w.penMoved(t) }
  if lift { up(s, t) }
  return t
}
func up(_ s: PdfSurface, _ t: T) { clock += 0.004; t.when = clock; s.ink!.penSample(t, nil, ended: true); s.ink!.penUp(rested: 0) }
func line(_ a: CGPoint, _ b: CGPoint, _ n: Int = 30) -> [CGPoint] { (0...n).map { CGPoint(x: a.x + (b.x - a.x) * CGFloat($0) / CGFloat(n), y: a.y + (b.y - a.y) * CGFloat($0) / CGFloat(n)) } }
func waiting(_ s: PdfSurface) -> Int { Int(s.ink!.state().canvas[2]) }

Timer.scheduledTimer(withTimeInterval: 0.01, repeats: false) { _ in
  if CommandLine.arguments.count == 3 { marksAll() } else if CommandLine.arguments.count > 3 { let a = UInt64(CommandLine.arguments[2])!; let until = Date().addingTimeInterval(45); var i = a; while Date() < until, bad < 3 { walk(i, Int(CommandLine.arguments[3])!); i += 1 } } else { run() }
  print(bad == 0 ? "all held" : "\(bad) did not hold"); exit(bad == 0 ? 0 : 1)
}
RunLoop.main.run()
