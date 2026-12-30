import PencilKit
import Tauri
import UIKit
/// Every pen, colour and width: a stroke made, kept, given back with another device's, and undone.
func marksAll() {
  _ = open(); fill(1, nil)
  let other = { () -> PKStroke in var r = Rng(s: 7); return foreign(&r) }()
  for kind in ["pen", "highlighter"] { for ink in kind == "pen" ? ["pen", "monoline", "fountain", "pencil", "crayon", "watercolor", "marker"] : [""] {
    var wrong: [String] = [], tried = 0
    for c in ["#000000", "#ff0000", "#1f6feb", "#7a5c2e", "#c2410c"] { for w in [0.6, 2.2, 7.0] { for o in [1.0, 0.35] {
      var more: [String: Any] = ["opacity": o]; if !ink.isEmpty { more["ink"] = ink }
      tool(kind, c, w, more); plugin.history.removeAllActions(); plugin.leaf(sheet(1))!.0.wipe(plugin.leaf(sheet(1))!.1); _ = take(1); fill(1, nil)
      _ = call(plugin.stroke, ["sheet": sheet(1), "points": (0...12).map { [100.0 + Double($0) * 16.7, 200.0] }, "rest": false]); spin(0.003)
      tried += 1
      let made = plugin.leaf(sheet(1))!.1.model
      guard let d = take(1), made.count == 1 else { wrong.append("\(c) \(w) \(o): none"); continue }
      let back = asStore(d).strokes, a = StrokeMark(made[0]), b = StrokeMark(back[0])
      fill(1, asStore(PKDrawing(strokes: back + [other])))
      let can = plugin.history.canUndo; _ = call(plugin.undo, [:])
      if !can || strokes(1) != 1 || a != b { wrong.append("\(c) \(w) \(o): undo \(can), \(strokes(1)) left\n    \(a)\n    \(b)") }
    } } }
    say(wrong.isEmpty, "\(kind) \(ink): \(tried - wrong.count) of \(tried)\(wrong.first.map { "; first: " + $0 } ?? "")")
  } }
}
