import XCTest

struct Pair: Decodable { let left: String; let right: String }
struct Activity: Decodable {
  let type: String; let cardId: String; let prompt: String; let answer: String
  let rowId: String?; let english: String?
  let answerTokens: [String]?; let options: [String]?; let pairs: [Pair]?
}
struct Lesson: Decodable { let id: String; let unit: String; let lessonTitle: String?; let activities: [Activity] }

final class Walk: XCTestCase {
  let env = ProcessInfo.processInfo.environment
  let app = XCUIApplication(bundleIdentifier: "com.westleysturhan.louisianafrench")
  var out: URL { URL(fileURLWithPath: env["OUT"]!) }
  lazy var lessons: [Lesson] = try! JSONDecoder().decode([Lesson].self, from: Data(contentsOf: URL(fileURLWithPath: env["CATALOG"]!)))
  func lesson(_ id: String) -> Lesson { lessons.first { $0.id == id }! }

  override func setUp() { continueAfterFailure = false }
  override func tearDown() { if (testRun?.failureCount ?? 0) > 0 { shot("stopped-here"); try? app.debugDescription.write(to: out.appendingPathComponent("stopped-here.txt"), atomically: true, encoding: .utf8) } }

  func note(_ s: String) {
    print("WALK \(s)")
    let f = out.appendingPathComponent("result.txt")
    let old = (try? String(contentsOf: f, encoding: .utf8)) ?? ""
    try? (old + s + "\n").write(to: f, atomically: true, encoding: .utf8)
  }
  func shot(_ name: String) { try? XCUIScreen.main.screenshot().pngRepresentation.write(to: out.appendingPathComponent("\(name).png")) }

  func id(_ i: String) -> XCUIElement { app.descendants(matching: .any).matching(identifier: i).firstMatch }
  func labelled(_ l: String) -> XCUIElementQuery { app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", l)) }
  func need(_ e: XCUIElement, _ what: String, _ t: TimeInterval = 20) { XCTAssertTrue(e.waitForExistence(timeout: t), "not on screen: \(what)") }

  // Taps a control, scrolling for it as a learner would.
  func tap(_ q: XCUIElementQuery, _ what: String, pick: (([XCUIElement]) -> XCUIElement)? = nil) {
    need(q.firstMatch, what)
    for i in 0..<10 {
      // With the keyboard open a question shows only down to its own scroll area's edge.
      let area = id("activity-scroll")
      let floor = app.keyboards.firstMatch.exists && area.exists ? area.frame.maxY - 8 : app.frame.maxY - 30
      let hits = q.allElementsBoundByIndex.filter { $0.exists && $0.isHittable && $0.frame.midY < floor }
      if !hits.isEmpty { (pick?(hits) ?? hits.last!).tap(); return }
      let done = app.keyboards.buttons["Done"].firstMatch
      if i == 3 && done.exists { note("swiping did not bring up \(what), using the keyboard's Done key"); done.tap(); sleep(1); continue }
      if i < 7 { scroll(-250) } else { scroll(400) }
    }
    XCTFail("could not tap \(what)")
  }
  func scroll(_ dy: CGFloat) {
    // With the keyboard open the page ends above it, so a swipe has to start there.
    let keyboard = app.keyboards.firstMatch
    let bottom = keyboard.exists ? keyboard.frame.minY - 80 : app.frame.height * 0.75
    let y = dy < 0 ? bottom : app.frame.height * 0.35
    // A question scrolls inside its own area, narrower than the screen; stay in its margin, off the card.
    let area = id("activity-scroll")
    let x = area.exists ? area.frame.maxX - 9 : app.frame.width * 0.96
    let from = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x, dy: y))
    from.press(forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: dy)), withVelocity: .default, thenHoldForDuration: 0.1)
  }

  func open(fresh: Bool) {
    app.launch()
    if fresh {
      let kv = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Kouri-Vini'"))
      tap(kv, "Kouri-Vini")
    }
    need(id("home-scroll"), "Home", 60)
  }
  func openLesson(_ l: Lesson) {
    let toggle = app.descendants(matching: .any).matching(identifier: "unit-toggle-\(l.unit)")
    let top = id("home-scroll").frame.minY
    let title = l.lessonTitle!
    for _ in 0..<30 where !(toggle.firstMatch.exists && toggle.firstMatch.isHittable && toggle.firstMatch.frame.maxY < app.frame.maxY - 60) { scroll(-300) }
    let row = labelled(title)
    if !row.allElementsBoundByIndex.contains(where: { $0.frame.minY > top }) { toggle.firstMatch.tap(); sleep(1) }
    for _ in 0..<20 {
      if let hit = row.allElementsBoundByIndex.last(where: { $0.frame.minY > top && $0.isHittable && $0.frame.maxY < app.frame.maxY - 40 }) { hit.tap(); break }
      scroll(-200)
    }
    need(labelled("1 / \(l.activities.count)").firstMatch, "the Lesson")
  }

  func plain(_ s: String) -> String {
    var t = s
    for (a, b) in [("œ", "oe"), ("Œ", "OE"), ("æ", "ae"), ("Æ", "AE"), ("’", "'"), ("‘", "'"), ("…", "...")] { t = t.replacingOccurrences(of: a, with: b) }
    return t.folding(options: .diacriticInsensitive, locale: nil)
  }
  var field: XCUIElement { app.textFields.firstMatch }
  func value() -> String { field.value as? String ?? "" }
  // A slow simulator drops keys when the keyboard has only just opened, so wait for it and look again.
  func focus() { field.tap(); need(app.keyboards.firstMatch, "the keyboard", 20); sleep(1) }
  func clear() {
    let shown = value()
    if !shown.isEmpty && shown != "Type your answer" { field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: shown.count + 1)) }
  }
  func settles(_ text: String) -> Bool {
    for _ in 0..<12 { if value() == text { return true }; usleep(250_000) }
    return false
  }
  func type(_ text: String) {
    for _ in 0..<4 {
      focus()
      for c in text { field.typeText(String(c)) }
      if settles(text) { return }
      note("the field shows \"\(value())\" after typing \"\(text)\", typing it again")
      clear()
    }
    XCTFail("could not type \(text)")
  }
  func check() { tap(labelled("Check answer"), "Check") }
  func verdict() -> String {
    let q = app.descendants(matching: .any).matching(NSPredicate(format: "label IN {'Correct!', 'Not quite', 'Let’s move on'}"))
    need(q.firstMatch, "a verdict", 10)
    return q.firstMatch.label
  }
  func next() { tap(labelled("Next Question"), "Next Question") }

  func answer(_ a: Activity) {
    switch a.type {
    case "multiple_choice", "listening_target_choice":
      tap(labelled(a.answer), a.answer); check()
    case "typing":
      type(plain(a.answer)); check()
    case "sentence_build":
      for w in a.answerTokens! { tap(labelled(w), w) { $0.max { $0.frame.minY < $1.frame.minY }! } }
      check()
    case "match_pairs":
      var used: [String: Int] = [:]
      let mid = app.frame.midX
      for p in a.pairs! {
        for (v, right) in [(p.left, false), (p.right, true)] {
          let n = used["\(right)\(v)", default: 0]; used["\(right)\(v)"] = n + 1
          tap(labelled(v), v) { hits in
            let side = hits.filter { ($0.frame.midX > mid) == right }.sorted { $0.frame.minY < $1.frame.minY }
            return side.isEmpty ? hits.last! : side[min(n, side.count - 1)]
          }
        }
      }
    default: XCTFail("no recipe for \(a.type)")
    }
    XCTAssertEqual(verdict(), "Correct!", "answer to \(a.cardId)")
  }
  func play(_ l: Lesson, upTo: Int? = nil, instead: [Int: (Activity) -> Void] = [:]) {
    let total = l.activities.count
    for (i, a) in l.activities.enumerated() {
      if i == upTo { return }
      need(labelled("\(i + 1) / \(total)").firstMatch, "question \(i + 1)")
      if a.type == "intro_card" { tap(labelled("Continue"), "Continue"); continue }
      if let f = instead[i] { f(a) } else { answer(a) }
      next()
    }
    need(id("lesson-complete-scroll"), "Lesson complete")
  }
  func restart() { app.terminate(); app.launch(); need(id("home-scroll"), "Home after a restart", 60) }

  // Presses the keys of the phone's own keyboard, so autocorrect gets its chance.
  func press(_ word: String) {
    for _ in 0..<4 {
      focus()
      for c in word { let k = app.keys[String(c)]; need(k, "key \(c)", 10); k.tap(); usleep(300_000) }
      if settles(word) { return }
      note("the field shows \"\(value())\" after pressing \"\(word)\"")
      if value().count >= word.count { return }
      clear()
    }
    XCTFail("could not press \(word)")
  }

  func testMaer() {
    open(fresh: true)
    let l = lesson("kreole_u10_l04")
    openLesson(l)
    play(l, instead: [5: { _ in
      self.press("mar")
      self.note("typed m a r, field shows \"\(self.value())\"")
      self.check()
      let first = self.verdict()
      self.shot("1-mar-verdict"); self.note("mar: \(first)")
      XCTAssertEqual(first, "Not quite")
      self.tap(self.labelled("Try again"), "Try again")
      self.focus(); self.clear()
      self.press("maer")
      self.note("typed m a e r, field shows \"\(self.value())\"")
      self.shot("2-maer-typed-keyboard-open")
      self.check()
      let second = self.verdict()
      self.shot("3-maer-verdict"); self.note("maer, then Check: \(second), field shows \"\(self.value())\"")
      XCTAssertEqual(second, "Correct!")
    }])
    shot("4-lesson-complete"); note("lesson finished: 15 of 15")
    restart(); shot("5-home-after-restart"); note("app opened after a restart")
  }

  // What the iPhone's own autocorrect does to right answers when the keyboard closes.
  func testAutocorrect() {
    open(fresh: true)
    let l = lesson("kreole_u10_l04")
    openLesson(l)
    play(l, upTo: 5)
    need(labelled("6 / 15").firstMatch, "question 6")
    var changed = 0
    let words = ["maer", "mar", "maer", "soer", "garson", "sha", "twa", "vayan", "kapab", "konne", "gran", "fenm", "lir", "kouri", "maer"]
    for (n, w) in words.enumerated() {
      focus(); clear()
      for c in w { let k = app.keys[String(c)]; need(k, "key \(c)", 10); k.tap(); usleep(150_000) }
      sleep(1)
      let typed = value()
      let bar = app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Typing Predictions'")).firstMatch
      let about = bar.exists ? (bar.descendants(matching: .any).allElementsBoundByIndex.first { $0.isSelected && !$0.label.isEmpty }?.label ?? "nothing") : "no bar"
      shot(String(format: "%02d-%@-a-typed", n + 1, w))
      app.keyboards.buttons["Done"].firstMatch.tap(); sleep(1)
      let left = value()
      note("typed \(w): field \"\(typed)\", keyboard wants \(about), after closing it \"\(left)\"")
      if left != w { changed += 1; shot(String(format: "%02d-%@-b-changed", n + 1, w)) }
    }
    note("changed \(changed) of \(words.count)")
    check()
    let v = verdict(); shot("last-verdict"); note("the last one, field \"\(value())\": \(v)")
  }

  // The other way to finish typing: the keyboard's Done key first, then Check.
  func testMaerDoneKey() {
    open(fresh: true)
    let l = lesson("kreole_u10_l04")
    openLesson(l)
    play(l, upTo: 5)
    need(labelled("6 / 15").firstMatch, "question 6")
    press("maer")
    let before = value()
    shot("1-maer-typed")
    let done = app.keyboards.buttons.matching(NSPredicate(format: "label ==[c] 'done'")).firstMatch
    need(done, "the Done key", 10); done.tap(); sleep(1)
    note("before Done \"\(before)\", after Done \"\(value())\"")
    shot("2-after-done-key")
    check()
    let v = verdict()
    shot("3-verdict"); note("maer, Done, then Check: \(v)")
    XCTAssertEqual(v, "Correct!")
  }

  func testReview10() {
    open(fresh: true)
    let l = lesson("kreole_u10_review")
    openLesson(l)
    play(l, instead: [15: { a in self.answer(a); self.shot("1-review-ends-on-dog"); self.note("question 16 of 16: \(a.english!) -> \(a.answer), right") }])
    shot("2-review-complete"); note("Unit 10 Review finished: \(l.activities.count) of 16")
    restart(); shot("3-home-after-restart"); note("app opened after a restart")
  }

  func dailyReview() -> Int {
    let queue = try! JSONDecoder().decode([Activity].self, from: Data(contentsOf: out.appendingPathComponent("queue.json")))
    tap(app.descendants(matching: .any).matching(identifier: "home-review-control"), "Review")
    for (i, a) in queue.enumerated() {
      need(labelled("\(i + 1) / \(queue.count)").firstMatch, "card \(i + 1)")
      let prompt = ["multiple_choice": "Choose the match for '\(a.english ?? "")'", "typing": "Type: '\(a.english ?? "")'", "sentence_build": "Build: '\(a.english ?? "")'"][a.type] ?? a.prompt
      XCTAssertEqual(id("daily-review-prompt").label, prompt, "card \(i + 1) is not \(a.cardId)")
      for o in a.options ?? [] { XCTAssertTrue(labelled(o).firstMatch.exists, "card \(i + 1) is not \(a.cardId): no \(o)") }
      shot(String(format: "daily-review-card-%02d", i + 1))
      answer(a); next()
    }
    need(id("lesson-complete-scroll"), "the end of Daily Review")
    return queue.count
  }
  func testStuck96() {
    open(fresh: false)
    let before = id("home-stats").label
    shot("home-before"); note("Home before: \(before)")
    XCTAssertTrue(before.contains("96% mastered"))
    note("\(dailyReview()) Daily Review cards came in the expected order, all right")
    tap(app.descendants(matching: .any).matching(identifier: "lesson-complete-home"), "Home")
    restart()
    let after = id("home-stats").label
    shot("home-after-restart"); note("Home after a restart: \(after)")
    XCTAssertTrue(after.contains("99% mastered"))
  }
  func testStreak() {
    open(fresh: false)
    _ = dailyReview()
    shot("1-daily-review-after-17th-right-answer"); note("Daily Review: the 17th right answer in a row moved on")
    tap(app.descendants(matching: .any).matching(identifier: "lesson-complete-home"), "Home")
    let l = lesson("kreole_u01_l01")
    tap(app.descendants(matching: .any).matching(identifier: "home-plan-cta"), "the Lesson")
    play(l)
    shot("2-lesson-after-21st-right-answers"); note("Lesson: 15 of 15 with every card at its 21st right answer")
    restart(); shot("3-home-after-restart"); note("app opened after a restart")
  }
}
