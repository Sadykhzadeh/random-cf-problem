import { test } from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"

import strings from "../modules/strings-en.js"
import { PROBLEMS, offline, openPage, pause, until } from "./support/page.js"

// What the page does when it is used: script.js run on the page's own markup,
// with Codeforces answered from fixtures (see support/page.js).

const drawn = (page) => page.byId("name").querySelector("a")

const draw = async (page) => {
    page.byId("start").click()
    await until(() => !page.byId("start").disabled, "the draw ended")
}

test("a draw shows a problem the settings leave, keeps it in the history and puts the settings in the address", async () => {
    const page = await openPage("?min=1400&max=1600")
    page.byId("start").focus()
    await draw(page)
    assert.equal(drawn(page).href, "https://codeforces.com/problemset/problem/10/B")
    assert.equal(page.byId("tags").textContent, "Topics: dp")
    assert.equal(page.document.activeElement, page.byId("start"), "the button has the focus again")
    assert.deepEqual(page.read("recent").map((entry) => entry.name), ["Mid"])
    assert.equal(page.byId("recent").hidden, false)
    await until(() => page.location.search === "?lang=en&min=1400&max=1600")
    assert.equal(page.read("settings").min, "1400")
})

test("R draws from anywhere but a field, and says when no problem matches", async () => {
    const page = await openPage("?min=3000")
    await until(() => page.byId("matching").textContent === strings.noMatch)
    page.key("r", page.byId("min_num"))
    assert.equal(page.byId("start").disabled, false, "typing in a field does not draw")
    page.key("r")
    assert.equal(page.byId("start").disabled, true)
    await until(() => page.byId("name").textContent === strings.noMatch)
})

test("the page draws and says nothing is wrong when the browser refuses it storage", async () => {
    const page = await openPage("", { storage: { blocked: true } })
    await draw(page)
    assert.ok(drawn(page))
    assert.equal(page.byId("recentList").children.length, 1, "the history is kept for the visit")
    assert.deepEqual(page.logged, [])
})

test("a draw skips what the handle has solved and names the handle when that is everything", async () => {
    const solved = [{ problem: { contestId: 10, index: "B", name: "Mid", rating: 1500 }, verdict: "OK", creationTimeSeconds: 1 }]
    const page = await openPage("?min=1400&max=1600&skip=tourist", { answers: { "user.status": () => ({ status: "OK", result: solved }) } })
    await until(() => page.byId("handlesStatus").textContent === "Skipping 1 problem solved by tourist.")
    await draw(page)
    assert.equal(page.byId("name").textContent, "Every problem these settings match is solved by tourist.")
})

// Holds an answer back until the test lets it go.
const held = (answer) => {
    let release
    const gate = new Promise((resolve) => { release = resolve })
    return { answer: () => gate.then(answer), release }
}

const contests = () => ({ status: "OK", result: PROBLEMS.map(({ contestId: id }) => ({ id, name: `Codeforces Round ${id}`, startTimeSeconds: 1600000000 })) })

test("a draw made while the problem of the day waits for the contest dates keeps the card", async () => {
    const dates = held(contests)
    const page = await openPage("", { answers: { "contest.list": dates.answer } })
    page.byId("dailyButton").click()
    await until(() => page.calls.some((url) => url.includes("contest.list")))
    await draw(page)
    const problem = page.byId("name").textContent
    assert.ok(drawn(page))
    dates.release()
    await pause(30)
    assert.equal(page.byId("name").textContent, problem)
    assert.equal(page.byId("dailyMark").hidden, true)
    assert.equal(page.read("daily"), null, "the day's problem was not opened, so it is not in the streak")
})

test("the problem of the day asked for while a draw waits is the one shown and kept in the address", async () => {
    const list = held(() => ({ status: "OK", result: { problems: PROBLEMS } }))
    const page = await openPage("", { answers: { "problemset.problems": list.answer } })
    page.byId("start").click()
    page.byId("dailyButton").click()
    list.release()
    await until(() => !page.byId("dailyMark").hidden && !page.byId("start").disabled)
    await pause(30)
    assert.equal(page.byId("dailyMark").hidden, false)
    assert.equal(page.read("recent"), null, "the draw that was given up is not in the history")
    assert.match(page.location.search, /daily=1/)
})

test("the card is brought into view for the problem of the day and for a range that is upside down, as for a draw", async () => {
    const page = await openPage()
    const card = page.byId("result")
    card.rect = { top: -500, bottom: -300 }
    await draw(page)
    assert.equal(card.scrolledTo, 1)
    page.byId("dailyButton").click()
    await until(() => !page.byId("dailyMark").hidden)
    await until(() => card.scrolledTo === 2)
    page.byId("min_num").enter("2000")
    page.byId("max_num").enter("1000")
    await draw(page)
    assert.equal(page.byId("name").textContent, strings.minAboveMax)
    assert.equal(card.scrolledTo, 3)
    page.byId("dailyButton").click()
    await until(() => card.scrolledTo === 4)
    assert.equal(page.byId("name").textContent, strings.minAboveMax, "the day's problem says the same of the range")
})

test("opening a bare link to the problem of the day leaves the remembered settings alone until one is changed", async () => {
    const mine = { min: "2000", max: "2400", tags: ["dp"], mode: "any" }
    const page = await openPage("?daily=1", { store: { "random-cf-problem:settings": JSON.stringify(mine) } })
    await until(() => !page.byId("dailyMark").hidden)
    await until(() => page.location.search === "?lang=en&daily=1")
    assert.deepEqual(page.read("settings"), mine)
    page.byId("min_num").enter("1200")
    await until(() => page.read("settings").min === "1200")
    assert.equal(page.read("settings").max, "")
})

test("the problem of the day stays the same once the handle has solved it, and other settings have their own", async () => {
    const solved = []
    const answers = { "user.status": () => ({ status: "OK", result: solved }) }
    const first = await openPage("?skip=tourist&daily=1", { answers })
    await until(() => !first.byId("dailyMark").hidden)
    const link = drawn(first).href
    solved.push({ problem: PROBLEMS.find(({ contestId }) => link.includes(`/${contestId}/`)), verdict: "OK", creationTimeSeconds: 1 })

    const again = await openPage("?skip=tourist&daily=1&hide=1", { store: first.store, answers })
    await until(() => !again.byId("dailyMark").hidden)
    assert.equal(drawn(again).href, link)
    assert.match(again.byId("dailyMark").textContent, /Streak: 1 day/)
    const other = await openPage("?skip=tourist&daily=1&max=3000", { store: first.store, answers })
    await until(() => !other.byId("dailyMark").hidden)
    assert.notEqual(drawn(other).href, link)
})

test("contest dates that fail to load are reported only while the settings still need them", async () => {
    const dates = held(offline)
    const page = await openPage("", { answers: { "contest.list": dates.answer } })
    await until(() => page.byId("matching").textContent === "4 problems match.")
    page.byId("since").enter("2019")
    assert.equal(page.byId("matching").textContent, strings.loadingContests)
    page.byId("since").enter("")
    dates.release()
    await until(() => page.logged.length)
    assert.equal(page.byId("matching").textContent, "4 problems match.")
    page.byId("since").enter("2019")
    assert.equal(page.byId("matching").textContent, strings.networkError)
})

test("a practice set whose code does not download says so, and Build the set asks for it again", async () => {
    let lost = true
    const hooks = registerHooks({
        resolve(specifier, context, next) {
            if (lost && specifier.endsWith("/practice-panel.js")) throw new TypeError("Failed to fetch dynamically imported module")
            return next(specifier, context)
        },
    })
    try {
        const page = await openPage("?count=2")
        await until(() => page.byId("matching").textContent === "4 problems match.")
        page.byId("buildSet").focus()
        await until(() => page.byId("setStatus").textContent === strings.networkError)
        page.byId("handles").enter("")
        lost = false
        page.byId("buildSet").click()
        await until(() => page.byId("setList").children.length === 2)
        assert.equal(page.byId("setStatus").textContent, "2 problems.")
    } finally {
        hooks.deregister()
    }
})

test("a draw in one tab keeps the draws and ticks another tab has made", async () => {
    const page = await openPage("?max=1000")
    await until(() => page.byId("matching").textContent === "1 problem matches.")
    page.elsewhere("round", ["10|B"])
    page.elsewhere("recent", [{ contestId: 10, index: "B", name: "Mid", rating: 1500, at: 1, done: true }])
    assert.equal(page.byId("recentList").querySelector("input").checked, true)
    await draw(page)
    assert.deepEqual(page.read("recent").map(({ name, done }) => [name, done]), [["Watermelon", false], ["Mid", true]])
    assert.deepEqual(page.read("round"), ["10|B", "4|A"])
})

test("the focus stays on a draw in the list while what its handle solved comes in", async () => {
    const history = held(() => ({ status: "OK", result: [{ problem: PROBLEMS[1], verdict: "OK", creationTimeSeconds: 1 }] }))
    const recent = JSON.stringify([{ ...PROBLEMS[0], at: 2 }, { ...PROBLEMS[1], at: 1 }])
    const page = await openPage("?skip=tourist", { store: { "random-cf-problem:recent": recent }, answers: { "user.status": history.answer } })
    const second = () => page.byId("recentList").children[1]
    await until(() => page.byId("matching").textContent === "4 problems match.")
    second().querySelector("input").focus()
    history.release()
    await until(() => second().querySelector(".solved"))
    assert.equal(page.document.activeElement, second().querySelector("input"))
})

test("Refresh, Use my rating and Copy link leave the focus on the button that was pressed", async () => {
    const page = await openPage("?skip=tourist")
    const press = async (id, done) => {
        page.byId(id).focus()
        page.byId(id).click()
        await until(done, id)
        await until(() => page.document.activeElement === page.byId(id), `the focus is on ${id}`)
    }
    await draw(page)
    await press("refreshData", () => /updated just now/.test(page.byId("dataSummary").textContent))
    await press("useRating", () => page.byId("min_num").value === "1400")
    assert.equal(page.byId("max_num").value, "1800")
    page.document.execCommand = () => page.document.activeElement.value === drawn(page).href
    await press("copyLink", () => page.byId("copyStatus").textContent === strings.copied)
})

test("an answer with no problems in it is a failure, and the list in use stays", async () => {
    let problems = PROBLEMS
    const page = await openPage("", { answers: { "problemset.problems": () => ({ status: "OK", result: { problems } }) } })
    await until(() => page.byId("matching").textContent === "4 problems match.")
    problems = []
    page.byId("refreshData").click()
    await until(() => /error/.test(page.byId("dataSummary").textContent))
    assert.match(page.byId("dataSummary").textContent, /4 problems in the list/)
    assert.equal(page.byId("matching").textContent, "4 problems match.")
    const [kept] = [...page.cached].filter(([key]) => key.includes("problemset")).map(([, response]) => response)
    assert.equal((await kept.clone().json()).problems.length, 4)
})

test("a tab left open for a day learns of the new rounds, so a division's filter does not leave them out", async (t) => {
    let problems = PROBLEMS.slice(0, 1)
    const listed = () => problems.map(({ contestId: id }) => ({ id, name: `Codeforces Round ${id} (Div. 3)`, startTimeSeconds: 1600000000 + id }))
    const page = await openPage("?div=3", { answers: {
        "problemset.problems": () => ({ status: "OK", result: { problems } }),
        "contest.list": () => ({ status: "OK", result: listed() }),
    } })
    await until(() => page.byId("matching").textContent === "1 problem matches.")
    problems = PROBLEMS.slice(0, 2)
    const opened = Date.now()
    t.mock.method(Date, "now", () => opened + 25 * 60 * 60 * 1000)
    await draw(page)
    await until(() => page.byId("matching").textContent === "2 problems match.")
})

test("how a Refresh of the list ended is read out", async () => {
    let reachable = true
    const page = await openPage("", { answers: { "problemset.problems": () => reachable ? { status: "OK", result: { problems: PROBLEMS } } : offline() } })
    await until(() => page.byId("matchingAnnounce").textContent === "4 problems match.")
    page.byId("refreshData").click()
    await until(() => page.byId("matchingAnnounce").textContent === "4 problems in the list, updated just now.")
    reachable = false
    page.byId("refreshData").click()
    await until(() => page.byId("matchingAnnounce").textContent.startsWith(strings.networkError))
})
