import UIKit
import WebKit

// The system's menu over a selection of the page's words (copy, look up, translate), with the page's own actions at
// its start: passage, card, highlight, look up, a plugin's. One menu, where the page's bar used to lie under it. The page says
// what they are when a finger comes down on words of its own (`selectionMenu.ts`), before there is a menu to build,
// and hears which was pressed (`window.__selact`).
final class SelectionMenu {
  static let shared = SelectionMenu()

  struct Act: Decodable, Equatable {
    let id: String
    let title: String
    /// A menu of its own under this name.
    let acts: [Act]?
  }
  /// `typed`: over words being typed in, where cut, copy and paste come first.
  struct Args: Decodable, Equatable { let acts: [Act]; let typed: Bool }

  private var now = Args(acts: [], typed: false)

  @available(iOS 16.0, *)
  func take(_ next: Args, on web: WKWebView?) {
    if next == now { return }
    now = next
    // (a menu already up is built again: a plugin's action is known only once the words are)
    for v in web?.scrollView.subviews ?? [] { for case let m as UIEditMenuInteraction in v.interactions { m.reloadVisibleMenu() } }
  }

  func put(in builder: UIMenuBuilder, of web: WKWebView) {
    guard #available(iOS 16.0, *), builder.system == .context, !now.acts.isEmpty else { return }
    // (the system's own bold and italic would be a second `format`)
    if now.acts.contains(where: { $0.acts != nil }) { builder.remove(menu: .textStyle) }
    // (looking the words up is the page's own, where it offers that: the system's beside it would be a second. What else
    // is there, translating and searching, comes after ours, not behind a phone's arrow. Its rows are taken into ours:
    // the menu itself, taken out and put back, left no menu at all)
    var rows = elements(now.acts, web)
    if let look = builder.menu(for: .lookup), !look.children.isEmpty {
      let ownLook = now.acts.contains { $0.id == "lookup" }
      let rest = look.children.filter { !(ownLook && SelectionMenu.looksUp($0)) }
      if now.typed { builder.replaceChildren(ofMenu: .lookup) { _ in rest } } else {
        builder.remove(menu: .lookup)
        rows += rest
      }
    }
    let ours = UIMenu(title: "", options: .displayInline, children: rows)
    if now.typed, builder.menu(for: .standardEdit) != nil { builder.insertSibling(ours, afterMenu: .standardEdit) } else { builder.insertChild(ours, atStartOfMenu: .root) }
  }

  /// The system's own `Look Up`: known by what it does, since its name is in the device's language.
  private static func looksUp(_ e: UIMenuElement) -> Bool {
    if let c = e as? UICommand { return NSStringFromSelector(c.action).lowercased().contains("define") }
    if let a = e as? UIAction { return a.identifier.rawValue.lowercased().contains("define") || a.identifier.rawValue.lowercased().contains("lookup") }
    return false
  }

  private func elements(_ acts: [Act], _ web: WKWebView) -> [UIMenuElement] {
    acts.map { a in
      if let kids = a.acts { return UIMenu(title: a.title, children: elements(kids, web)) }
      return UIAction(title: a.title) { [weak web] _ in
        guard let said = try? JSONEncoder().encode(a.id), let id = String(data: said, encoding: .utf8) else { return }
        web?.evaluateJavaScript("window.__selact&&window.__selact(\(id))", completionHandler: nil)
      }
    }
  }
}
