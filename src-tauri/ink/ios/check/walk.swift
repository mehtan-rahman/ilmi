import PencilKit
import Tauri
import UIKit

struct Rng: RandomNumberGenerator { var s: UInt64; mutating func next() -> UInt64 { s &+= 0x9E3779B97F4A7C15; var z = s; z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9; z = (z ^ (z >> 27)) &* 0x94D049BB133111EB; return z ^ (z >> 31) } }

/// Random goings-on on two pages against a plain model of what each must hold.
func walk(_ seed: UInt64, _ steps: Int) {
  var r = Rng(s: seed)
  func u(_ a: CGFloat = 0, _ b: CGFloat = 1) -> CGFloat { CGFloat.random(in: a...b, using: &r) }
  shut(); plugin.left = [:]; plugin.history.removeAllActions(); tool("pen")
  var s = open()
  var store: [Int: [PKStroke]] = [1: [], 2: []]      // what is kept
  var base: [Int: Set<StrokeMark>] = [1: [], 2: []]  // what the canvas holds of it, as `ink.ts` has it
  var want: [Int: Set<StrokeMark>] = [1: [], 2: []]  // what the sheet must hold
  func marks(_ k: [PKStroke]) -> Set<StrokeMark> { Set(k.map { StrokeMark($0) }) }
  func model(_ n: Int) -> [PKStroke] { plugin.leaf(sheet(n))?.1.model ?? [] }
  func give(_ n: Int) {
    // the store's word: theirs, with what was done here and is not kept
    let mine = want[n]!, was = base[n]!, now = marks(store[n]!)
    want[n] = now.subtracting(was.subtracting(mine)).union(mine.subtracting(was))
    base[n] = now
    fill(n, asStore(PKDrawing(strokes: store[n]!)))
  }
  func keep(_ n: Int) {
    guard let d = take(n) else { return }
    let got = asStore(d).strokes, m = marks(got)
    let gone = base[n]!.subtracting(m)
    let have = marks(store[n]!)
    store[n]!.removeAll { gone.contains(StrokeMark($0)) }
    store[n]! += got.filter { !have.contains(StrokeMark($0)) && !base[n]!.contains(StrokeMark($0)) }
    base[n] = m
  }
  give(1); give(2)
  var log: [String] = [], shown = 0
  func check(_ what: String) -> Bool {
    log.append(what)
    guard !PdfSurface.all.isEmpty else { return true }
    for n in 1...2 {
      let k = model(n), m = marks(k)
      if m != want[n]! || m.count != k.count {
        say(false, "walk \(seed), step \(log.count): page \(n) holds \(k.count) (\(m.count) different) for \(want[n]!.count), \(m.subtracting(want[n]!).count) too many, \(want[n]!.subtracting(m).count) missing; the last: \(log.suffix(7).joined(separator: ", "))")
        return false
      }
    }
    return true
  }
  for _ in 0..<steps {
    let n = Int.random(in: 1...2, using: &r)
    var what = ""
    let before = [1: marks(model(1)), 2: marks(model(2))]
    // what the user's own doing changed is what is wanted, whatever it was: only the page touched may have
    func mine() { for p in 1...2 { want[p] = marks(model(p)) } }
    switch Int.random(in: 0..<100, using: &r) {
    case 0..<34:
      s.go((n, u(0, 0.7), nil), animated: false)
      let y = u(100, 900), a = CGPoint(x: u(250, 400), y: y), b = CGPoint(x: u(450, 650), y: y + u(-20, 20))
      let had = model(1).count + model(2).count
      if Int.random(in: 0..<4, using: &r) == 0 {
        // the store speaks while the Pencil is down
        let t = pencil(s, line(a, b, 12), lift: false); store[n]!.append(foreign(&r)); let w0 = want; up0(s, t)
        want = w0; for p in 1...2 { want[p]!.formUnion(marks(model(p))) }; give(n); what = "write, and the store's word"
      } else { _ = pencil(s, line(a, b, 12)); mine(); what = "write" }
      let on = model(1).count + model(2).count
      if on < had { say(false, "walk \(seed): a stroke took others with it (\(had) to \(on))"); return }
      if before[1]!.subtracting(marks(model(1))).count + before[2]!.subtracting(marks(model(2))).count > 0 { say(false, "walk \(seed): writing took a stroke away"); return }
    case 34..<44:
      tool("eraser", "#000000", 20, ["mode": "stroke"])
      let x = u(300, 600), y = u(100, 700); _ = pencil(s, line(CGPoint(x: x, y: y), CGPoint(x: x, y: y + 250), 14)); tool("pen"); mine(); what = "erase"
    case 44..<56:
      let can = plugin.history.canUndo, w0 = want; _ = call(plugin.undo, [:]); mine()
      let d = (1...2).map { want[$0]!.symmetricDifference(w0[$0]!).count }.reduce(0, +)
      what = "undo (\(can ? "\(d)" : "none"))"
    case 56..<62: _ = call(plugin.redo, [:]); mine(); what = "redo"
    case 62..<70: store[n]!.append(foreign(&r)); give(n); what = "another device writes on \(n)"
    case 70..<74: if !store[n]!.isEmpty { store[n]!.remove(at: Int.random(in: 0..<store[n]!.count, using: &r)) }; give(n); what = "another device erases on \(n)"
    case 74..<84: keep(n); what = "keep \(n)"
    case 84..<89: s.scroll.contentOffset.y = u(0, max(1, s.scroll.contentSize.height - 1100) / 3); what = "scroll"
    case 89..<94: s.zoom(to: [1, 1.5, 3].randomElement(using: &r)!, animated: false); what = "zoom"
    case 94..<97: spin(0.25); what = "wait"
    default:
      shut(); if Bool.random(using: &r) { keep(1); keep(2) }
      spin(0.02); s = open(); give(1); give(2); what = "leave and return"
    }
    spin(0.002)
    if !check(what) { return }
  }
  // settled: nothing on the glass, and the pages show what they hold
  s.zoom(to: 1, animated: false); s.go((1, 0, nil), animated: false)
  if !until(6, { waiting(s) == 0 }) { say(false, "walk \(seed): \(waiting(s)) strokes left on the glass"); return }
  spin(0.9)
  let g = glass(s); var unseen = 0
  for k in model(1) where k.ink.color.cgColor.components?[0] ?? 0 > 0.9 {
    let p = k.path[k.path.count / 2].location.applying(k.transform), q = at(s, 1, p.x / s.sizes[0].width, p.y / s.sizes[0].height)
    guard q.y > 6, q.y < 1090 else { continue }
    shown += 1
    if !(-3...3).contains(where: { dy in let c = g(Int(q.x), Int(q.y) + dy); return c[0] > 190 && c[1] < 190 && c[2] < 190 }) { unseen += 1 }
  }
  keep(1); keep(2)
  let same = marks(store[1]!) == want[1]! && marks(store[2]!) == want[2]!
  say(unseen == 0 && same, "walk \(seed): \(steps) steps, pages and store agree with the model\(same ? "" : " NOT"), \(shown) strokes seen on the page, \(unseen) not")
}
func up0(_ s: PdfSurface, _ t: T) { up(s, t) }
func foreign(_ r: inout Rng) -> PKStroke {
  let y = CGFloat.random(in: 60...700, using: &r), x = CGFloat.random(in: 60...300, using: &r)
  let p = [CGPoint(x: x, y: y), CGPoint(x: x + 120, y: y + 6)].enumerated().map { PKStrokePoint(location: $1, timeOffset: Double($0) * 0.1, size: CGSize(width: 3, height: 3), opacity: 1, force: 1, azimuth: 0, altitude: 1.5) }
  return asStore(PKDrawing(strokes: [PKStroke(ink: PKInk(.pen, color: .blue), path: PKStrokePath(controlPoints: p, creationDate: Date(timeIntervalSince1970: 1.7e9 + Double(Int.random(in: 0..<100000000, using: &r)))), transform: .identity, mask: nil)])).strokes[0]
}
