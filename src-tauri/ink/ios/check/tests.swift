import PencilKit
import Tauri
import UIKit

func run() {
  tool("pen")
  var s = open()
  until(8) { s.views.values.contains { $0.number == 1 && $0.pictureLevel >= 0 } }
  for n in 1...3 { fill(n, nil) }

  // a stroke: the sheet's at the lift, on the glass at every moment from then on, and once only
  _ = pencil(s, line(at(s, 1, 0.2, 0.3), at(s, 1, 0.8, 0.3)))
  say(strokes(1) == 1, "the stroke is the sheet's the moment the Pencil lifts (\(strokes(1)))")
  say(waiting(s) == 1 && isRed(s, at(s, 1, 0.5, 0.3)), "and on the glass, its tiles still to come (\(waiting(s)) waiting)")
  var gaps = 0, looks = 0
  until(3) { looks += 1; if !isRed(s, at(s, 1, 0.5, 0.3)) { gaps += 1 }; return waiting(s) == 0 }
  say(waiting(s) == 0 && gaps == 0 && isRed(s, at(s, 1, 0.5, 0.3)), "the tiles take it over with no gap (\(looks) looks, \(gaps) without it)")

  // a scroll right after the lift, before the tiles have it
  _ = pencil(s, line(at(s, 1, 0.2, 0.5), at(s, 1, 0.8, 0.5)))
  s.scroll.contentOffset.y += 137
  say(waiting(s) == 1 && isRed(s, at(s, 1, 0.5, 0.5)), "scrolled before its tiles come, it is where it was written on the page")
  until(3) { waiting(s) == 0 }
  say(isRed(s, at(s, 1, 0.5, 0.5)) && strokes(1) == 2, "and stays there")

  // the undo of my stroke after another device's came
  let mine = asStore(take(1)!)
  let other = PKStroke(ink: PKInk(.pen, color: .blue), path: PKStrokePath(controlPoints: [CGPoint(x: 90, y: 600), CGPoint(x: 200, y: 610)].enumerated().map { PKStrokePoint(location: $1, timeOffset: Double($0) * 0.1, size: CGSize(width: 3, height: 3), opacity: 1, force: 1, azimuth: 0, altitude: 1.5) }, creationDate: Date(timeIntervalSinceNow: -500)), transform: .identity, mask: nil)
  fill(1, asStore(PKDrawing(strokes: [other] + mine.strokes)))
  let can = plugin.history.canUndo
  _ = call(plugin.undo, [:])
  say(can && strokes(1) == 2, "a Pencil's stroke is undone after another device's came, which stays (undo \(can), \(strokes(1)) of 3)")
  // and as the app's check writes one (`dev_ink_stroke`)
  fill(2, nil)
  _ = call(plugin.stroke, ["sheet": sheet(2), "points": (0...12).map { [100.0 + Double($0) * 16.7, 200.0] }, "rest": false])
  let made = plugin.leaf(sheet(2))!.1.model
  let back = asStore(take(2)!)
  say(back.strokes.map { StrokeMark($0) } == made.map { StrokeMark($0) }, "a stroke comes back from the store as the same")
  if back.strokes.map({ StrokeMark($0) }) != made.map({ StrokeMark($0) }) { print("  was \(StrokeMark(made[0]))\n  now \(StrokeMark(back.strokes[0]))") }
  fill(2, asStore(PKDrawing(strokes: back.strokes + [other])))
  let can2 = plugin.history.canUndo
  _ = call(plugin.undo, [:])
  say(can2 && strokes(2) == 1, "so its undo is there too (undo \(can2), \(strokes(2)) of 2)")

  // written before the store's ink came; what the store says while the Pencil is down
  _ = pencil(s, line(at(s, 1, 0.3, 0.6), at(s, 1, 0.7, 0.6)))
  let before = strokes(1)
  fill(1, asStore(PKDrawing(strokes: [other] + mine.strokes)))
  say(strokes(1) >= before && plugin.leaf(sheet(1))!.1.dirty, "the store's word keeps what is not kept yet (\(strokes(1)), was \(before))")
  let n0 = strokes(1)
  fill(1, asStore(take(1)!))
  say(strokes(1) == n0, "no stroke twice once it is (\(strokes(1)) of \(n0))")
  let t = pencil(s, line(at(s, 1, 0.3, 0.65), at(s, 1, 0.7, 0.65)), lift: false)
  fill(1, asStore(PKDrawing(strokes: [other])))
  up(s, t)
  say(strokes(1) >= 2, "what came under the Pencil waits for the lift, and the stroke is kept (\(strokes(1)))")

  // left before it was kept, and opened again
  for n in 2...3 { _ = take(n) }
  let left = strokes(1)
  shut()
  say(plugin.left[sheet(1)]?.strokes.count == left && plugin.heard.contains { $0["kind"] as? String == "quiet" && $0["sheet"] as? String == sheet(1) }, "what was not kept is held when the book is left, and the page told")
  spin(0.1)
  s = open()
  say(strokes(1) == left && plugin.left.isEmpty, "opened again it is on its page (\(strokes(1)) of \(left))")
  shut()
  say(take(1)?.strokes.count == left && plugin.left.isEmpty, "and the page can take it with the book shut")

  // zoomed in, scrolled, written: where the Pencil was
  s = open()
  for n in 1...3 { fill(n, nil) }
  s.zoom(to: 3, animated: false)
  s.go((1, 0.4, 0.5), animated: false)
  until(6) { s.views[1]?.tiles[2]?.isEmpty == false }
  let a = CGPoint(x: 300, y: 400), b = CGPoint(x: 700, y: 420)
  _ = pencil(s, line(a, b))
  let box = plugin.leaf(sheet(1))!.1.model.last?.renderBounds ?? .null
  let f = s.frames[0], k = s.sizes[0].width / f.width
  let ca = s.view.convert(a, to: s.content), cb = s.view.convert(b, to: s.content)
  let want = CGRect(x: (ca.x - f.minX) * k, y: (ca.y - f.minY) * k, width: (cb.x - ca.x) * k, height: (cb.y - ca.y) * k)
  say(abs(box.midX - want.midX) < 1 && abs(box.midY - want.midY) < 1, "written at 300% it is where the Pencil was (off \(abs(box.midX - want.midX)), \(abs(box.midY - want.midY)) pt)")
  say(isRed(s, CGPoint(x: 500, y: 410)), "seen there at once")
  until(3) { waiting(s) == 0 }
  s.zoom(to: 1, animated: false)
  spin(0.8)
  s.go((1, 0.2, nil), animated: false); spin(0.3)
  say(isRed(s, at(s, 1, want.midX / s.sizes[0].width, want.midY / s.sizes[0].height)), "and at fit after")

  // erased up close, and then more changes at once than are remembered (64): a coarser picture under the glass, drawn
  // again after them all, is not to be let go of with the erased stroke still on it
  s.zoom(to: 3, animated: false)
  s.go((1, 0.4, 0.5), animated: false)
  until(6) { s.views[1]?.tiles[2]?.isEmpty == false && s.views[1]?.tiles[1]?.isEmpty == false && s.inkJobs.isEmpty }
  let leaf1 = plugin.leaf(sheet(1))!.1
  s.ink!.wipe(leaf1)
  for i in 0..<80 {
    let q = PKStrokePath(controlPoints: (0..<2).map { PKStrokePoint(location: CGPoint(x: 60 + CGFloat(i), y: 60 + CGFloat($0) * 4), timeOffset: Double($0) * 0.1, size: CGSize(width: 1, height: 1), opacity: 1, force: 1, azimuth: 0, altitude: 1.5) }, creationDate: Date())
    s.ink!.write(leaf1, PKStroke(ink: PKInk(.pen, color: .blue), path: q), rest: false)
  }
  spin(0.3)
  until(6) { s.inkJobs.isEmpty }
  s.zoom(to: 1, animated: false)
  s.go((1, 0.2, nil), animated: false); spin(1)
  say(strokes(1) == 80 && !isRed(s, at(s, 1, want.midX / s.sizes[0].width, want.midY / s.sizes[0].height)), "erased at 300%, and eighty changes after, it is gone at fit too (\(strokes(1)) strokes)")
  fill(1, nil)
  _ = take(1)

  // a palm beside the Pencil, a second finger beside a writing one
  let c0 = strokes(1)
  let w = PenWatch(target: nil, action: nil); w.ears = s.ink
  let ev = UIEvent()
  func touch(_ ty: UITouch.TouchType, _ p: CGPoint) -> T { let t = T(); t.on = s.view; t.ty = ty; t.at = p; clock = max(clock + 0.05, ProcessInfo.processInfo.systemUptime); t.when = clock; return t }
  s.view.addGestureRecognizer(w)
  func go(_ t: T, _ p: CGPoint) { for q in line(t.at, p, 12) { t.at = q; clock += 0.008; t.when = clock; w.touchesMoved([t], with: ev) } }
  _ = call(plugin.finger, ["on": true])
  let pen = touch(.pencil, at(s, 1, 0.2, 0.7))
  w.touchesBegan([pen], with: ev); go(pen, at(s, 1, 0.4, 0.7))
  w.touchesBegan([touch(.direct, at(s, 1, 0.8, 0.9))], with: ev)
  go(pen, at(s, 1, 0.6, 0.7)); w.touchesEnded([pen], with: ev)
  say(strokes(1) == c0 + 1, "a palm laid down while the Pencil writes takes nothing from it (\(strokes(1) - c0))")
  let palm = touch(.direct, at(s, 1, 0.8, 0.9))
  w.touchesBegan([palm], with: ev)
  let pen2 = touch(.pencil, at(s, 1, 0.2, 0.75))
  w.touchesBegan([pen2], with: ev); go(pen2, at(s, 1, 0.6, 0.75)); w.touchesEnded([pen2], with: ev); w.touchesEnded([palm], with: ev)
  say(strokes(1) == c0 + 2, "the Pencil coming down beside a palm writes, and the palm does not (\(strokes(1) - c0 - 1))")
  let one = touch(.direct, at(s, 1, 0.2, 0.8)), two = touch(.direct, at(s, 1, 0.6, 0.8))
  w.touchesBegan([one], with: ev); w.touchesBegan([two], with: ev); w.touchesEnded([one, two], with: ev)
  say(strokes(1) == c0 + 2 && !s.ink!.isDown, "two fingers write nothing")
  let cut = touch(.pencil, at(s, 1, 0.2, 0.8))
  w.touchesBegan([cut], with: ev); go(cut, at(s, 1, 0.6, 0.8)); w.reset()
  say(!s.ink!.isDown && s.scroll.panGestureRecognizer.isEnabled && (s.scroll.pinchGestureRecognizer?.isEnabled ?? true) && strokes(1) == c0 + 3, "a touch let go of without a word leaves nothing down, its stroke kept (\(strokes(1) - c0 - 2))")
  _ = call(plugin.finger, ["on": false])

  // the chapter turns: the pages that stay keep their steps, those that go take theirs and no dud is left
  do {
    for n in 1...4 { _ = take(n); fill(n, nil) }
    plugin.history.removeAllActions(); spin(0.05)
    _ = call(plugin.stroke, ["sheet": sheet(2), "points": [[100.0, 200.0], [300.0, 200.0]], "rest": false]); spin(0.05)
    _ = call(plugin.stroke, ["sheet": sheet(1), "points": [[100.0, 200.0], [300.0, 200.0]], "rest": false]); spin(0.05)
    _ = open(range: 2...6); spin(0.1)
    let can = plugin.history.canUndo
    _ = call(plugin.undo, [:]); spin(0.05)
    say(can && strokes(2) == 0 && !plugin.history.canUndo, "with page 1 gone, undo is of page 2, and then there is none (\(can), \(strokes(2)) left, more \(plugin.history.canUndo))")
    _ = open(); spin(0.1); fill(1, nil)
    s.go((1, 0.2, nil), animated: false); spin(0.3)
  }

  // the lasso: held, moved, its line as thin at any zoom; the eraser, and undo of it
  _ = take(1); fill(1, nil); spin(0.2)
  say(strokes(1) == 0, "emptied elsewhere, it is empty (\(strokes(1)))")
  _ = pencil(s, line(at(s, 1, 0.2, 0.7), at(s, 1, 0.6, 0.7))); _ = pencil(s, line(at(s, 1, 0.2, 0.6), at(s, 1, 0.6, 0.6)))
  until(3) { waiting(s) == 0 }
  let n1 = strokes(1)
  tool("select")
  let ring = [(0.1, 0.67), (0.9, 0.67), (0.9, 0.72), (0.1, 0.72), (0.1, 0.67)].map { at(s, 1, $0.0, $0.1) }
  _ = pencil(s, zip(ring, ring.dropFirst()).flatMap { line($0, $1, 8) })
  say(s.ink!.selected == 1, "the lasso holds what it went round (\(s.ink!.selected))")
  let told = plugin.count("picked")
  s.scroll.contentOffset.y += 60; s.go(s.here(), animated: false)
  let last = plugin.heard.last { $0["kind"] as? String == "picked" }
  let held = (last?["y"] as? CGFloat).map { Double($0) } ?? last?["y"] as? Double ?? -1
  say(plugin.count("picked") > told && abs(held - Double(at(s, 1, 0.5, 0.7).y)) < 12, "after a scroll the page is told where what is held is now (\(Int(held)) for \(Int(at(s, 1, 0.5, 0.7).y)))")
  _ = pencil(s, line(at(s, 1, 0.4, 0.7), at(s, 1, 0.4, 0.85)))
  say(strokes(1) == n1, "carried, it is still one stroke (\(strokes(1)) of \(n1))")
  until(3) { waiting(s) == 0 }; spin(0.4)
  say(isRed(s, at(s, 1, 0.5, 0.85)) && !isRed(s, at(s, 1, 0.5, 0.7)), "where it was put, and not where it was")
  tool("eraser", "#000000", 20, ["mode": "stroke"])
  _ = pencil(s, line(at(s, 1, 0.5, 0.83), at(s, 1, 0.5, 0.87)))
  spin(0.6)
  say(strokes(1) == n1 - 1 && !isRed(s, at(s, 1, 0.5, 0.85)), "rubbed out, it is gone from the glass (\(strokes(1)) of \(n1 - 1))")
  _ = call(plugin.undo, [:]); spin(0.6)
  say(strokes(1) == n1 && isRed(s, at(s, 1, 0.5, 0.85)), "and undone, back")
  tool("pen")

  // many strokes one after another: each on the glass, none twice, none left over
  let n2 = strokes(1)
  for i in 0..<25 { let y = 0.3 + 0.01 * Double(i); _ = pencil(s, line(at(s, 1, 0.1, y), at(s, 1, 0.15, y), 6)); spin(0.004) }
  say(strokes(1) == n2 + 25, "twenty-five quick strokes are twenty-five (\(strokes(1) - n2))")
  say(until(4) { waiting(s) == 0 }, "and none stays behind on the glass (\(waiting(s)))")
  let gone = s.content.layer.sublayers?.filter { $0.zPosition == 20 && !($0.delegate is UIView) }.count ?? 0
  say(gone == 0, "no layer of one is left (\(gone))")

  // the dark theme
  _ = open(dark: true); spin(1.5)
  let g = glass(s), p = at(s, 1, 0.5, 0.85)
  let c = (-3...3).map { g(Int(p.x), Int(p.y) + $0) }.max { $0[0] - $0[1] < $1[0] - $1[1] }!
  say(c[0] > 240 && abs(c[1] - 143) < 12 && abs(c[2] - 143) < 12, "red is red in the dark (\(c))")
  tool("pen")
  _ = pencil(s, line(at(s, 1, 0.55, 0.4), at(s, 1, 0.9, 0.4)))
  func reddest() -> [Int] { let g = glass(s), p = at(s, 1, 0.7, 0.4); return (-3...3).map { g(Int(p.x), Int(p.y) + $0) }.max { $0[0] - $0[1] < $1[0] - $1[1] }! }
  let live = reddest(); until(3) { waiting(s) == 0 }; let kept = reddest()
  say(zip(live, kept).allSatisfy { abs($0 - $1) < 14 }, "and does not change at the lift (\(live), then \(kept))")
  shut()
  notebook()
}

func notebook() {
  let w = NoteSurface(id: "surface:1", plugin: plugin); plugin.adopt(w); host.addSubview(w.view)
  let look: [String: Any] = ["paper": "#ffffff", "rule": "#ccddee", "dot": "#cccccc", "margin": "#eecccc", "desk": "#dddddd", "dark": false, "accent": "#b58a2a", "fg": "#333333", "line": "#cccccc", "tag": "#ffffff"]
  for run in [false, true] {
    let key = run ? "long" : "nb"
    let a: [String: Any] = ["id": "surface:1", "at": ["x": 0, "y": 0, "w": 900, "h": 1100], "key": key, "sheets": [1, 2, 3], "paper": ["kind": "ruled", "w": 612, "h": 792, "rule": 24, "left": 0, "right": 0, "top": 72, "bottom": 0, "lines": [], "run": run] as [String: Any], "look": look, "pad": ["top": 18, "side": 30, "bottom": 80], "zoom": 1, "marks": [], "holes": [], "foot": 0, "add": true, "tagRoom": 0]
    let web = host.subviews.first { $0.tag == 7 } ?? { let v = UIView(frame: host.bounds); v.tag = 7; host.addSubview(v); return v }()
    w.take(try! dec.decode(SurfaceArgs.self, from: JSONSerialization.data(withJSONObject: a)), on: host, above: web, at: host.bounds)
    spin(0.5)
    for n in 1...3 { _ = call(plugin.fill, ["sheet": "p.\(key).\(n)", "drawing": NSNull(), "names": []]) }
    let l = plugin.leaf("p.\(key).1")!.1
    func pen(_ y: CGFloat) -> CGPoint {
      let t = T(); t.on = w.view; let q = l.convert(CGPoint(x: 120, y: y), to: w.view); t.at = q
      clock = max(clock + 0.05, ProcessInfo.processInfo.systemUptime); t.when = clock
      w.penDown(t); w.penSample(t, nil, ended: false)
      for p in line(q, CGPoint(x: q.x + 300, y: q.y)) { t.at = p; clock += 0.008; t.when = clock; w.penSample(t, nil, ended: false) }
      w.penSample(t, nil, ended: true); w.penUp(rested: 0); return CGPoint(x: q.x + 150, y: q.y)
    }
    let p = pen(200)
    let what = run ? "a pageless notebook" : "a notebook"
    say(l.model.count == 1, "\(what): a stroke is its sheet's at the lift (\(l.model.count))")
    func red() -> Bool {
      var px = [UInt8](repeating: 255, count: 900 * 1100 * 4)
      let c = CGContext(data: &px, width: 900, height: 1100, bitsPerComponent: 8, bytesPerRow: 3600, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
      c.translateBy(x: 0, y: 1100); c.scaleBy(x: 1, y: -1); w.view.layer.render(in: c)
      return (-3...3).contains { let i = ((Int(p.y) + $0) * 900 + Int(p.x)) * 4; return px[i] > 200 && px[i + 1] < 170 && px[i + 2] < 170 }
    }
    var gaps = 0
    let done = until(4) { if !red() { gaps += 1 }; return Int(w.state().canvas[2]) == 0 }
    say(done && gaps == 0 && red(), "\(what): on the glass from the lift on, its tiles then (\(gaps) gaps, \(Int(w.state().canvas[2])) waiting)")
    _ = call(plugin.undo, [:]); spin(0.5)
    say(l.model.isEmpty && !red(), "\(what): undone, gone")
  }
}
