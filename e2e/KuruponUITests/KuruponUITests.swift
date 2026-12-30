import XCTest

/// 主な流れ。1 つずつが端末のデータを消して始まるので、1 つが落ちても後ろは流れる。
/// 大きなボタンは、機械と品の画面と交換の確認が WebView の中、そのほかが iPhone の部品。
final class KuruponUITests: AppTestCase {
    /// サインインの案内で、Apple のボタンを押す。
    func signIn(then next: XCUIElement) {
        let apple = button(containing: "Apple")
        wait(apple)
        shot(testName + "-signin")
        tap(apple, then: next, "サインイン → 次の表示")
    }

    /// いろいろなカエルを無料で 1 回まわして開け、品の画面まで。shots を渡すと各段を撮る。
    func rollFree(shots: Bool) {
        let insert = button("無料コインを入れる")
        tap(button(containing: "いろいろなカエル"), then: insert, "機械を選ぶ → 品ぞろえの絵がそろう")
        if shots { shot("1-02-machine") }
        let turn = button("取っ手をまわす")
        tap(insert, then: turn, "コインを入れる → 取っ手が使える")
        if shots { shot("1-03-inserted") }
        let take = button("カプセルを取り出す")
        tap(turn, then: take, "取っ手をまわす → カプセルが出る")
        if shots { shot("1-04-dropped") }
        let twist = button("ひねってあける")
        tap(take, then: twist, "取り出す → ひねれる")
        if shots { shot("1-05-capsule") }
        tap(twist, then: button("さわる"), "ひねってあける → 品が出る")
    }

    func test1Roll() throws {
        try launchFresh()
        measurePictures("一覧が出た後、機械の絵がそろう（初めて）")
        shot("1-01-machines")
        rollFree(shots: true)
        shot("1-06-prize")
        tap(button("回して見る"))
        Thread.sleep(forTimeInterval: 0.5)
        shot("1-07-turning")
        tap(button("さわる"))
        Thread.sleep(forTimeInterval: 0.3)
        shot("1-08-touched")
        tap(button("たなへ"), then: text("うちのみんな"), "たなへ → たなが出る")
        measurePictures("たなが出た後、絵がそろう")
        shot("1-09-shelf")
        tap(button(containing: "手元に"), then: button("さわる"), "たなの品を押す → 品の画面")
        shot("1-10-item")
        app.terminate()
        launch("起動 → 機械の一覧（2回目）")
        measurePictures("一覧が出た後、機械の絵がそろう（2回目）")
        shot("1-11-relaunch")
    }

    func test2Create() throws {
        try launchFresh()
        let start = button("無料ではじめる")
        tap(tab("つくる"), then: start, "つくるのタブ → 色を選ぶ画面")
        tap(element("赤"))
        measurePictures("色を選んだ後、機械の絵が変わる")
        shot("2-01-color")
        tap(button(containing: "なおす"))
        let name = field("機械の名前は？")
        wait(name)
        // 中央そろえの欄は、右端を押すと文字の後ろにカーソルが来る
        name.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).tap()
        let old = name.value as? String ?? ""
        name.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: old.count) + "雨やどり商店")
        shot("2-02-name")
        tap(button("これにする"))
        tap(start)
        let draw = button("言葉をまわす")
        signIn(then: draw)
        tap(draw)
        shot("2-03-words")
        let agree = button("同意して、つくる")
        tap(button("つくる"), then: agree, "つくる → 同意の画面")
        shot("2-04-consent")
        let put = button("機械に入れる")
        tap(agree, then: button("さわる"), "同意して、つくる → 品ができる")
        wait(put)
        shot("2-05-born")
        tap(put, then: button("つぎの品をつくる"), "機械に入れる → ならび")
        measurePictures("ならびが出た後、絵がそろう")
        shot("2-06-lineup")
    }

    func test3Coins() throws {
        try launchFresh()
        tap(button("コイン 0枚"))
        let ten = button(containing: "1,000円")
        signIn(then: ten)
        shot("3-01-shop")
        let alert = app.alerts.firstMatch
        tap(ten, then: alert, "10枚を押す → 見本の確認")
        shot("3-02-confirm")
        tap(alert.buttons["やめる"], then: text("買うのをやめました"), "やめる → 知らせ")
        shot("3-03-cancelled")
        tap(ten, then: alert, "10枚を押す → 見本の確認（2回目）")
        tap(alert.buttons["受け取る"], then: text("コインが10枚、入りました"), "受け取る → コインが入る")
        shot("3-04-bought")
        tap(button("閉じる"))
        wait(button("コイン 10枚"))
    }

    func test4Trade() throws {
        try launchFresh()
        rollFree(shots: false)
        tap(button("たなへ"), then: text("うちのみんな"), "たなへ → たなが出る（2）")
        tap(tab("こうかん"), then: text("どれ、とりかえる"), "こうかんのタブ → 一覧")
        measurePictures("こうかんが出た後、絵がそろう")
        shot("4-01-trades")
        tap(tab("たな"))
        let offer = button("交換に出す")
        tap(button(containing: "手元に"), then: offer, "たなの品を押す → 品の画面（2）")
        tap(offer)
        let want = button(containing: "はじめまして")
        signIn(then: want)
        measurePictures("ほしい品を選ぶ画面の絵がそろう")
        shot("4-02-want")
        tap(want, then: text("これで、いい"), "ほしい品を押す → 確認")
        shot("4-03-ask")
        tap(offer, then: text("お相手を待っています"), "交換に出す → 一覧")
        measurePictures("出した後の一覧の絵がそろう")
        shot("4-04-offered")
    }

    func test5Documents() throws {
        try launchFresh()
        let terms = button("利用規約")
        tap(button("このアプリについて"), then: terms, "このアプリについて → 開く")
        shot("5-01-about")
        for (number, title, words) in [
            (2, "利用規約", "実物は届きません"),
            (3, "プライバシー", "Anthropic"),
            (4, "特定商取引法に基づく表示", "見本版（運営者は未定）"),
            (5, "問い合わせ先", "mihon@example.com"),
        ] {
            tap(button(title), then: text(words), "\(title) → 本文")
            shot("5-0\(number)-document")
            tap(button("もどる"))
            wait(button(title))
        }
    }
}
