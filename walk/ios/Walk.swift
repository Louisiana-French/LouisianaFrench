import XCTest

final class Walk: XCTestCase {
  let env = ProcessInfo.processInfo.environment
  let app = XCUIApplication(bundleIdentifier: "com.westleysturhan.louisianafrench")
  var out: URL { URL(fileURLWithPath: env["OUT"]!) }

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
  func text(_ t: String) -> XCUIElement { app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", t)).firstMatch }
  func need(_ e: XCUIElement, _ what: String, _ t: TimeInterval = 20) { XCTAssertTrue(e.waitForExistence(timeout: t), "not on screen: \(what)") }
  func tap(_ i: String) { let e = id(i); need(e, i); e.tap(); usleep(700_000) }
  func type(_ i: String, _ s: String) {
    dump("before-\(i)")
    note("\(i): fields on screen for assistive technology: \(app.textFields.count) text, \(app.secureTextFields.count) secure, by id \(id(i).exists)")
    let e = id(i).exists ? id(i) : id("\(i)-field")
    need(e, i); e.tap(); sleep(2)
    dump("focused-\(i)"); shot("focused-\(i)")
    note("\(i): keyboard \(app.keyboards.count), by id once focused \(id(i).exists)")
    if id(i).exists { slowly(id(i), s) } else { keys(s) }
    usleep(500_000)
  }

  func dump(_ name: String) { try? app.debugDescription.write(to: out.appendingPathComponent("\(name).txt"), atomically: true, encoding: .utf8) }
  // XCUITest types a word in one screen refresh. React Native then drops letters, which no finger can cause.
  func slowly(_ e: XCUIElement, _ s: String) { for c in s { e.typeText(String(c)); usleep(60_000) } }
  // One key at a time on the screen's own keyboard.
  func keys(_ s: String) {
    for c in s {
      let k = String(c)
      if !app.keys[k].exists { app.buttons["shift"].firstMatch.tap() }
      need(app.keys[k], "key \(k)", 3); app.keys[k].tap()
    }
  }

  func start(_ language: String) {
    app.launch()
    let l = text(language); need(l, language, 60); l.tap()
    need(id("home-scroll"), "Home", 60)
  }
  // iOS offers to save the password over the app. A tap on the app then only closes the offer.
  func noSaving() {
    for _ in 0..<4 { for owner in [app, XCUIApplication(bundleIdentifier: "com.apple.springboard")] {
      let no = owner.buttons["Not Now"].firstMatch
      if no.waitForExistence(timeout: 1) { note("iOS offered to save the password"); no.tap(); sleep(2); return }
    } }
  }
  func openAccount() { tap("home-pelican"); if !id("about-menu-account").waitForExistence(timeout: 5) { note("the menu needed a second tap"); shot("menu-second-tap"); tap("home-pelican") }; tap("about-menu-account"); need(id("account-modal"), "the Account window"); sleep(1) }

  // Apple: the real button, with the test build's answer in place of Apple's sheet.
  func apple(_ language: String) {
    start(language)
    sleep(2); shot("0-home")
    openAccount()
    need(id("account-apple"), "Apple's button")
    shot("1-sign-in")
    note("Apple's button: label \"\(id("account-apple").label)\", height \(id("account-apple").frame.height); Google's height \(id("account-google").frame.height)")
    XCTAssertLessThan(id("account-apple").frame.minY, id("account-google").frame.minY)
    tap("account-create"); shot("2-create-account")
    tap("account-create-back")
    tap("account-apple")
    need(text("Choose a username"), "the username step")
    shot("3-username-step"); note("Apple sign-in opened the username step")
    type("account-username", "AdaApple"); sleep(1)
    tap("account-username-save")
    need(text("Signed in with Apple"), "Signed in with Apple")
    shot("4-signed-in"); note("the hidden address shows: \(text("privaterelay").exists)")
    XCTAssertFalse(text("privaterelay").exists)
    tap("account-delete"); sleep(1)
    shot("5-delete"); XCTAssertFalse(text("privaterelay").exists)
    type("account-delete-input", "DELETE")
    tap("account-delete-confirm")
    need(text("Account deleted"), "Account deleted"); sleep(1)
    shot("6-account-deleted"); note("the way to finish by hand shows: \(id("account-apple-finish").exists)")
    XCTAssertTrue(id("account-apple-finish").exists)
    tap("account-deleted-back"); sleep(1); openAccount()
    XCTAssertTrue(id("account-apple").exists); note("after the delete the learner is a guest again")
  }
  func testAppleFrench() { apple("Louisiana French") }
  func testAppleKouriVini() { apple("Kouri-Vini") }

  // What stands between the learner and a control: the keyboard, or the end of the part that scrolls.
  func reach(_ i: String) {
    let e = id(i); need(e, i)
    let keyboard = app.keyboards.firstMatch
    let top = keyboard.exists ? keyboard.frame.minY : app.frame.maxY
    var swipes = 0
    while (!e.isHittable || e.frame.maxY > top + 1) && swipes < 6 { id("account-scroll").swipeUp(velocity: .slow); swipes += 1 }
    note("\(i): reachable \(e.isHittable) after \(swipes) swipes, ends at \(Int(e.frame.maxY)), keyboard from \(Int(top))")
    XCTAssertTrue(e.isHittable, "\(i) can be pressed"); XCTAssertLessThanOrEqual(e.frame.maxY, top + 1)
  }
  func visible(_ i: String) {
    let e = id(i); let keyboard = app.keyboards.firstMatch
    note("\(i): ends at \(Int(e.frame.maxY)), keyboard from \(keyboard.exists ? Int(keyboard.frame.minY) : -1)")
    if keyboard.exists { XCTAssertLessThanOrEqual(e.frame.maxY, keyboard.frame.minY + 1, "\(i) is under the keyboard") }
  }

  func testEmail() {
    start("Louisiana French"); openAccount()
    note("fields assistive technology finds on Sign in: \(app.textFields.count) text, \(app.secureTextFields.count) secure")
    XCTAssertEqual(app.textFields.count, 1); XCTAssertEqual(app.secureTextFields.count, 1)
    tap("account-submit"); shot("1-sign-in-empty")
    type("account-email", "learner@example.com"); visible("account-email"); shot("2-email-keyboard")
    type("account-password", "wrong-one"); visible("account-password"); shot("3-password-keyboard")
    reach("account-submit"); shot("4-submit-above-keyboard"); id("account-submit").tap(); sleep(2)
    XCTAssertTrue(text("That email or password is not right").exists); shot("5-wrong-password")
    // A tap beside the window puts the keyboard away and keeps what was typed.
    if app.keyboards.count > 0 { app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.08)).tap(); sleep(1) }
    note("after a tap beside the window: keyboard \(app.keyboards.count), window \(id("account-modal").exists), email kept \(String(describing: id("account-email").value))")
    XCTAssertEqual(app.keyboards.count, 0); XCTAssertTrue(id("account-modal").exists)
    let p = id("account-password"); p.tap(); p.press(forDuration: 1.2)
    if app.menuItems["Select All"].waitForExistence(timeout: 2) { app.menuItems["Select All"].tap() }
    slowly(p, "password1"); reach("account-submit"); id("account-submit").tap()
    need(text("Ada_E2E"), "Signed in as Ada_E2E"); noSaving(); shot("6-signed-in")
    tap("account-username-entry"); shot("7-change-username")
    tap("account-close"); openAccount()
    reach("account-sign-out"); id("account-sign-out").tap(); sleep(1)
    if !id("account-email").exists { openAccount() }
    need(id("account-email"), "Sign in again"); shot("8-signed-out")
    tap("account-forgot"); type("account-email", "learner@example.com"); visible("account-email"); shot("9-forgot")
    reach("account-send"); id("account-send").tap(); sleep(2); shot("10-inbox")
  }

  func testCreate() {
    start("Kouri-Vini"); openAccount(); tap("account-create")
    type("account-username", "Newcomer"); visible("account-username"); sleep(1); shot("1-username-keyboard")
    type("account-email", "new@example.com"); visible("account-email"); shot("2-email-keyboard")
    type("account-password", "password1"); visible("account-password"); shot("3-password-keyboard")
    reach("account-submit"); shot("4-submit-above-keyboard"); id("account-submit").tap(); sleep(1); noSaving(); shot("5-inbox")
    need(text("new@example.com"), "the address in the inbox screen")
  }

  func testRecovery() {
    start("Louisiana French")
    app.open(URL(string: "com.westleysturhan.louisianafrench://auth/callback?code=learner@example.com&type=recovery")!)
    need(id("account-new-password"), "Set new password", 60); shot("1-new-password")
    type("account-new-password", "password2"); visible("account-new-password"); shot("2-new-password-keyboard")
    reach("account-submit"); id("account-submit").tap(); sleep(1); noSaving(); shot("3-password-saved")
  }

  // Dynamic Type at its largest: the window must still scroll to its last button.
  func testLargeText() {
    app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
    start("Louisiana French"); openAccount(); shot("1-sign-in-large")
    reach("account-create"); shot("2-last-button-large"); id("account-create").tap(); sleep(1)
    reach("account-create-back"); shot("3-create-large")
  }

  func board(_ language: String) {
    start(language); sleep(2); shot("1-home")
    tap("home-leaderboard-control"); need(id("leaderboard-guest-card"), "the Guest card"); shot("2-guest")
    note("reset pill: \(id("leaderboard-reset-pill").exists), first row: \(id("leaderboard-row-1-0").label)")
    id("leaderboard-scroll").swipeUp(); sleep(1); shot("3-guest-end"); id("leaderboard-scroll").swipeDown(); sleep(1)
    tap("leaderboard-sign-in"); type("account-email", "learner@example.com"); type("account-password", "password1")
    reach("account-submit"); id("account-submit").tap(); need(text("Ada_E2E"), "Signed in as Ada_E2E"); noSaving(); shot("4-account-row")
    tap("account-close"); need(id("leaderboard-not-joined"), "the card for a learner who has not joined"); shot("5-not-joined")
    tap("leaderboard-join"); need(id("leaderboard-join-confirm"), "the Join sheet"); shot("6-join-sheet")
    note("behind the sheet, assistive technology finds the first row: \(id("leaderboard-row-1-0").exists)")
    tap("leaderboard-join-change-username"); need(id("account-username"), "the username above the sheet"); shot("7-change-above-sheet")
    tap("account-close"); need(id("leaderboard-join-confirm"), "the sheet again"); tap("leaderboard-join-confirm")
    need(id("leaderboard-your-week"), "Your week"); sleep(1); shot("8-your-week")
    id("leaderboard-scroll").swipeUp(); sleep(1); shot("9-around-you"); note("your row: \(id("leaderboard-you-row").label)")
    tap("leaderboard-home"); openAccount(); need(id("account-leaderboard-leave"), "Leave"); tap("account-leaderboard-leave"); sleep(1); shot("10-leave")
    reach("leaderboard-leave-confirm"); id("leaderboard-leave-confirm").tap(); need(text("Not on the board"), "Not on the board"); shot("11-left")
  }
  func testBoardFrench() { board("Louisiana French") }
  func testBoardKouriVini() { board("Kouri-Vini") }

  func testWeek() {
    start("Louisiana French")
    app.open(URL(string: "com.westleysturhan.louisianafrench://week-proof")!)
    need(id("week-proof"), "the week proof", 60); sleep(1); shot("week"); note(id("week-proof").label)
    XCTAssertTrue(id("week-proof").label.contains("ALL OK"))
  }
}
