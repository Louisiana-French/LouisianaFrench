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
  lazy var lessons: [Lesson] = ["cajun", "kreole"].flatMap { try! JSONDecoder().decode([Lesson].self, from: Data(contentsOf: URL(fileURLWithPath: "\(env["DATA"]!)/\($0)Lessons.json"))) }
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

  func start(_ language: String) {
    app.launch()
    tap(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", language)), language)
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
  func restart() { app.terminate(); sleep(2); app.launch(); need(id("home-scroll"), "Home after a restart", 60) }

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

  func stats() -> String { id("home-stats").label }
  func byId(_ i: String) -> XCUIElementQuery { app.descendants(matching: .any).matching(identifier: i) }
  func shown(_ text: String) -> Bool { app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch.exists }

  // An answer that lists several forms: any one is right.
  func forms(_ language: String, _ id: String, _ wanted: [Int: (String, String)]) {
    start(language)
    let l = lesson(id)
    openLesson(l)
    var instead: [Int: (Activity) -> Void] = [:]
    for (i, w) in wanted {
      instead[i] = { a in
        self.type(w.0); self.check()
        let v = self.verdict()
        self.shot("\(w.0)-verdict"); self.note("\(w.0) for \(a.english!): \(v), also shows \(w.1): \(self.shown(w.1))")
        XCTAssertEqual(v, "Correct!")
        XCTAssertTrue(self.shown("Also: "), "no Also line")
      }
    }
    play(l, instead: instead)
    shot("lesson-complete"); note("lesson finished: \(l.activities.count) of \(l.activities.count)")
  }
  func testFormsFrench() { forms("Louisiana French", "cajun_u03_l04", [4: ("content", "contente"), 13: ("nerveuse", "nerveux")]) }
  func testFormsKouriVini() { forms("Kouri-Vini", "kreole_u02_l03", [12: ("zot", "Vou")]) }

  // A finished Lesson is saved before Mistake Review opens.
  func testLeaveMistakes() {
    start("Louisiana French")
    let l = lesson("cajun_u01_l01")
    tap(byId("home-plan-cta"), "Start your new lesson")
    let total = l.activities.count
    for (i, a) in l.activities.enumerated() {
      need(labelled("\(i + 1) / \(total)").firstMatch, "question \(i + 1)")
      if a.type == "intro_card" { tap(labelled("Continue"), "Continue"); continue }
      if i == 1 { tap(labelled("Skip"), "Skip"); tap(labelled("Continue"), "Continue"); continue }
      answer(a); next()
    }
    need(id("mistake-review-screen"), "Mistake Review")
    shot("1-mistake-review-after-the-lesson")
    tap(byId("mistake-review-home-button"), "Home")
    restart(); sleep(2)
    shot("2-home-after-leaving-and-reopening"); note("Home: \(stats())")
    XCTAssertTrue(shown("1 / 7 lessons"), "the Lesson is not done")
    need(labelled("Mistakes, 1 pending").firstMatch, "one pending mistake")
    tap(labelled("Mistakes, 1 pending"), "Mistakes")
    answer(l.activities[1]); next()
    need(labelled("Mistakes, none pending").firstMatch, "no pending mistake")
    restart(); sleep(2)
    shot("3-home-after-fixing-the-mistake"); note("Home: \(stats())")
    XCTAssertTrue(shown("1 / 7 lessons"), "the Lesson is not done")
  }

  // The phone's own keyboard in the Dictionary: no autocorrect, and no accents needed.
  func testDictionary() {
    start("Louisiana French")
    func look(_ word: String, _ n: Int) {
      focus()
      let old = value()
      if !old.isEmpty && !old.hasPrefix("Search") { field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: old.count + 1)) }
      for c in word { let k = app.keys[c == " " ? "space" : String(c)]; need(k, "key \(c)", 10); k.tap(); usleep(250_000) }
      sleep(1)
      field.typeText("\n"); sleep(1)
      shot("\(n)-search-\(word.replacingOccurrences(of: " ", with: "-"))")
      let none = shown("No matches found.")
      note("typed \(word): field \"\(value())\", found something: \(!none)")
      XCTAssertEqual(value(), word); XCTAssertFalse(none)
    }
    tap(byId("home-dictionary-control"), "Dictionary")
    need(id("dictionary-screen"), "Dictionary")
    look("ca va", 1); look("jaime", 2)
    tap(byId("dictionary-home-button"), "Home")
    tap(byId("home-language-flag"), "the flag"); sleep(2)
    tap(byId("home-dictionary-control"), "Dictionary")
    need(id("dictionary-screen"), "Dictionary")
    look("lekol", 3); look("maer", 4)
  }

  // Leaving Speech Practice during a recording, then a Lesson. The simulator cannot tell how loud it is.
  func testLeaveRecording() {
    start("Louisiana French")
    tap(byId("home-hub-control"), "Hub")
    tap(byId("speech-practice-record"), "Record")
    need(id("speech-practice-stop"), "Stop recording"); sleep(2)
    shot("1-recording")
    tap(byId("advanced-home-button"), "Home"); sleep(3)
    shot("2-home")
    tap(byId("home-plan-cta"), "Start your new lesson")
    play(lesson("cajun_u01_l01"), upTo: 2)
    note("left while recording, then a Lesson question worked")
    app.terminate(); app.launch(); need(id("home-scroll"), "Home", 60)
    tap(byId("home-hub-control"), "Hub")
    tap(byId("speech-practice-record"), "Record")
    need(id("speech-practice-stop"), "a second recording"); sleep(2)
    tap(byId("speech-practice-stop"), "Stop recording")
    tap(labelled("Play my recording"), "Play my recording"); sleep(2)
    tap(byId("speech-practice-sounds-good"), "Sounds good"); sleep(1)
    XCTAssertTrue(shown("Phrase 2/"))
    shot("3-next-phrase"); note("a second recording was kept, played and accepted")
  }

  func testBasics() {
    let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    start("Kouri-Vini"); sleep(3)
    shot("1-first-open"); note("a system question on first open: \(system.alerts.firstMatch.exists)")
    restart(); sleep(3)
    shot("2-second-open"); note("a system question on second open: \(system.alerts.firstMatch.exists)")
    let boy = id("home-tboy")
    for _ in 0..<12 where !(boy.exists && boy.isHittable) { scroll(-250) }
    for _ in 0..<12 { boy.tap() }
    sleep(1)
    shot("3-after-12-taps-on-t-boy")
    XCTAssertFalse(id("debug-catalog-modal").exists); note("12 taps on T-Boy open nothing")
    restart()
    tap(byId("home-pelican"), "the About menu")
    need(id("about-menu-section"), "About Us")
    XCTAssertFalse(id("about-menu-account").exists)
    shot("4-about-menu"); note("no Account row in the About menu")
    restart()
    app.open(URL(string: "com.westleysturhan.louisianafrench://auth/callback?code=smoke")!)
    sleep(4)
    shot("5-after-an-account-link")
    XCTAssertTrue(id("home-scroll").exists); XCTAssertFalse(shown("Sign in")); note("an account link opens no account window")
    let l = lesson("kreole_u01_l01")
    tap(byId("home-plan-cta"), "the Lesson")
    play(l)
    shot("6-lesson-complete")
    tap(byId("lesson-complete-home"), "Home")
    restart(); sleep(2)
    shot("7-home-after-restart"); note("a whole Lesson is saved: \(shown("1 / 3 lessons"))")
    XCTAssertTrue(shown("1 / 3 lessons"), "the Lesson is not done")
  }
}
