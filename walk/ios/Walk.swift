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
    if id(i).exists { id(i).typeText(s) } else { keys(s) }
    usleep(500_000)
  }

  func dump(_ name: String) { try? app.debugDescription.write(to: out.appendingPathComponent("\(name).txt"), atomically: true, encoding: .utf8) }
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
  func openAccount() { tap("home-pelican"); tap("about-menu-account"); need(id("account-modal"), "the Account window"); sleep(1) }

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
}
