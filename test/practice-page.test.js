import { test } from "node:test"
import assert from "node:assert/strict"

import { practiceMessages } from "../modules/practice-strings.js"
import strings from "../modules/strings-en.js"
import { PROBLEMS, offline, openPage, pause, until } from "./support/page.js"

// The practice set as it is used: opened from a link or built, ticked, swapped,
// timed and saved, on the page's own markup (see support/page.js).

const messages = practiceMessages.en

const rows = (page) => page.byId("setList").children
const names = (page) => [...rows(page)].map((row) => row.querySelector("a").textContent.replace(" (opens in a new tab)", ""))
const boxes = (page) => rows(page).map((row) => row.querySelector("input"))
const button = (page, text) => page.byId("practice").querySelectorAll("button").find((one) => one.textContent === text)
const status = (page) => page.byId("setStatus").textContent

const openSet = async (search, options) => {
    const page = await openPage(search, options)
    await until(() => rows(page).length > 0, `the set at ${search} is shown`)
    return page
}

test("a set is built from the form, put in the address and listed among the recent ones", async () => {
    const page = await openPage()
    page.byId("setCount").enter("3")
    page.byId("setTo").enter("1700")
    page.byId("buildSet").click()
    await until(() => rows(page).length === 3)
    assert.deepEqual(names(page), ["4A. Watermelon", "10B. Mid", "921-14. Labyrinth"])
    assert.equal(status(page), "3 problems.")
    await until(() => /set=4A,10B,921-14/.test(page.location.search))
    assert.deepEqual(page.read("sets"), ["4A,10B,921-14"])
})

test("a tick is kept with its set, counted, and there again when the set is opened from its link", async () => {
    const first = await openSet("?set=1520F2,4A")
    boxes(first)[1].click()
    assert.equal(first.byId("setProgress").textContent, "1 of 2 done")
    const again = await openSet("?set=1520F2,4A", { store: first.store })
    assert.deepEqual(boxes(again).map((box) => box.checked), [false, true])
    button(again, messages.untickAll).click()
    assert.deepEqual(boxes(again).map((box) => box.checked), [false, false])
    assert.equal(again.byId("setProgress").textContent, "0 of 2 done")
})

test("a replaced problem leaves the ticks and the running timer with the set", async () => {
    const page = await openSet("?set=4A,10B&minutes=30&to=3000")
    boxes(page)[0].click()
    page.byId("startSession").click()
    assert.match(page.byId("sessionClock").textContent, /^Time left (30:00|29:59)$/)
    rows(page)[1].querySelector("button").click()
    await until(() => /replaced with/.test(status(page)))
    assert.deepEqual(names(page), ["4A. Watermelon", "921-14. Labyrinth"])
    assert.equal(page.document.activeElement, rows(page)[1].querySelector("button"))
    assert.deepEqual(page.read("ticks").map(({ key, done }) => [key, done]), [["4A,921-14", ["4A"]]])
    assert.equal(page.read("session").key, "4A,921-14")
    assert.match(page.byId("sessionClock").textContent, /^Time left/)
    button(page, messages.pauseTimer).click()
    assert.equal(page.read("session").paused, true)
})

test("Check my submissions ticks what the handles have solved", async () => {
    const result = [{ problem: PROBLEMS[0], verdict: "OK", creationTimeSeconds: 1 }]
    const page = await openSet("?set=1520F2,4A&skip=tourist", { answers: { "user.status": () => ({ status: "OK", result }) } })
    page.byId("checkSubmissions").click()
    await until(() => boxes(page)[1].checked)
    assert.equal(status(page), "Ticked 1 problem the handles have solved.")
    assert.equal(boxes(page)[0].checked, false)
})

test("Check my submissions finds what was solved since the submissions were last read, and says when it cannot", async () => {
    const result = []
    let answer = () => ({ status: "OK", result })
    const page = await openSet("?set=1520F2,4A&skip=tourist", { answers: { "user.status": () => answer() } })
    await until(() => page.byId("handlesStatus").textContent === "Skipping 0 problems solved by tourist.")
    result.unshift({ problem: PROBLEMS[0], verdict: "OK", creationTimeSeconds: Math.floor(Date.now() / 1000) })
    page.byId("checkSubmissions").click()
    assert.equal(status(page), "Loading the submissions of tourist...")
    await until(() => status(page) === "Ticked 1 problem the handles have solved.")
    assert.deepEqual(boxes(page).map((box) => box.checked), [false, true])
    assert.match(page.calls.at(-1), /user\.status.*count=300/, "only the newest are asked for")

    answer = offline
    page.byId("checkSubmissions").click()
    await until(() => status(page) === strings.networkError)
    assert.equal(page.byId("handlesStatus").textContent, `Skipping 1 problem solved by tourist. ${strings.networkError}`, "the draws go on skipping")
})

test("a progress file brings its ticks to the set on screen, and one that is not such a file is refused", async () => {
    const page = await openSet("?set=1520F2,4A")
    const load = (text) => {
        const input = page.byId("practice").querySelectorAll("input").find((one) => one.type === "file")
        input.files = [new Blob([text])]
        input.fire("change")
    }
    load("{}")
    await until(() => status(page) === messages.progressBad)
    load(JSON.stringify({ ticks: [{ key: "1520F2,4A", done: ["4A"], at: 5 }], sets: ["10B"] }))
    await until(() => status(page) === messages.progressLoaded)
    assert.deepEqual(boxes(page).map((box) => box.checked), [false, true])
    assert.deepEqual(page.read("sets"), ["1520F2,4A", "10B"])
})

// Holds an answer back until the test lets it go.
const held = (answer) => {
    let release
    const gate = new Promise((resolve) => { release = resolve })
    return { answer: () => gate.then(answer), release }
}

test("a set opened while the submissions are read is the one that gets ticked", async () => {
    const result = PROBLEMS.slice(0, 2).map((problem) => ({ problem, verdict: "OK", creationTimeSeconds: 1 }))
    const history = held(() => ({ status: "OK", result }))
    const page = await openSet("?set=1520F2,4A&skip=tourist", {
        store: { "random-cf-problem:sets": JSON.stringify(["10B,921-14"]) }, answers: { "user.status": history.answer },
    })
    page.byId("checkSubmissions").click()
    page.byId("practice").querySelectorAll("button").find((one) => one.getAttribute("aria-label") === "Open the set 10B,921-14").click()
    history.release()
    await until(() => boxes(page)[0].checked)
    assert.deepEqual(page.read("ticks").map(({ key, done }) => [key, done]), [["10B,921-14", ["10B"]]])
})

test("a set opened from a link with handles says its size once it is shown, whatever becomes of the handles", async () => {
    for (const answer of [undefined, offline]) {
        const page = await openSet("?set=1520F2,4A&skip=tourist&since=2019", { answers: answer ? { "user.status": answer, "contest.list": answer } : {} })
        await until(() => page.calls.some((url) => url.includes("contest.list")))
        await pause(60)
        assert.equal(status(page), "2 problems.")
    }
})

test("a tick in one tab keeps the ticks another tab has made on the same set", async () => {
    const page = await openSet("?set=1520F2,4A,10B")
    page.elsewhere("ticks", [{ key: "1520F2,4A,10B", done: ["4A"], at: 5 }])
    assert.deepEqual(boxes(page).map((box) => box.checked), [false, true, false])
    assert.equal(page.byId("setProgress").textContent, "1 of 3 done")
    boxes(page)[0].click()
    assert.deepEqual(page.read("ticks")[0].done, ["4A", "1520F2"])
})

for (const state of ["blocked", "full"]) {
    test(`with storage ${state}, a set keeps its ticks, its timer and its place in the list for the visit`, async () => {
        const result = [{ problem: PROBLEMS[0], verdict: "OK", creationTimeSeconds: 1 }]
        const store = state === "full" ? { "random-cf-problem:ticks": JSON.stringify([{ key: "1520F2,4A", done: ["1520F2"], at: 5 }]) } : {}
        const page = await openSet("?set=1520F2,4A&minutes=30&to=3000&skip=tourist", {
            store, storage: { [state]: true }, answers: { "user.status": () => ({ status: "OK", result }) },
        })
        page.byId("startSession").click()
        page.byId("checkSubmissions").click()
        await until(() => /Ticked 1/.test(status(page)))
        assert.equal(boxes(page)[1].checked, true, "what the page says is ticked is")
        rows(page)[0].querySelector("button").click()
        await until(() => /replaced with/.test(status(page)))
        assert.deepEqual(boxes(page).map((box) => box.checked), [false, true])
        assert.match(page.byId("sessionClock").textContent, /^Time left/, "the timer goes on")
        assert.match(page.byId("practice").textContent, /1 of 2 done Open/, "the set is among the recent ones")
        assert.deepEqual(page.logged, [])
    })
}

test("a progress file is used for the visit, and said not to be saved, when storage is full", async () => {
    const page = await openSet("?set=1520F2,4A", { storage: { full: true } })
    const input = page.byId("practice").querySelectorAll("input").find((one) => one.type === "file")
    input.files = [new Blob([JSON.stringify({ ticks: [{ key: "1520F2,4A", done: ["4A"], at: 5 }] })])]
    input.fire("change")
    await until(() => status(page) === messages.progressNotSaved)
    assert.equal(boxes(page)[1].checked, true)
})

test("the practice section used with no set on screen leaves a running timer to its set", async () => {
    const session = { key: "1520F2,4A", started: 1, limit: 1800000, spent: 60000, seen: Date.now(), said: [], paused: true }
    const store = { "random-cf-problem:session": JSON.stringify(session), "random-cf-problem:sets": JSON.stringify(["1520F2,4A"]) }
    const page = await openPage("", { store })
    await until(() => /match/.test(page.byId("matching").textContent))
    page.byId("setCount").focus()
    await until(() => button(page, messages.openSet))
    assert.equal(page.read("session")?.key, "1520F2,4A")
    button(page, messages.openSet).click()
    assert.equal(page.byId("sessionClock").textContent, "Paused, 29:00 left")
})

test("the focus stays where it was in the practice set when a button ends or the list is renewed", async () => {
    let answers = 0
    const page = await openSet("?set=1520F2,4A&from=2200&to=2200&skip=tourist", { answers: {
        "user.status": () => ({ status: "OK", result: [{ problem: PROBLEMS[1], verdict: "OK", creationTimeSeconds: ++answers }] }),
    } })
    const [replace] = rows(page)[0].querySelectorAll("button")
    replace.focus()
    replace.click()
    await until(() => status(page) === messages.noReplacement)
    await until(() => page.document.activeElement === replace)
    page.byId("checkSubmissions").focus()
    page.byId("checkSubmissions").click()
    await until(() => /Ticked 0/.test(status(page)))
    await until(() => page.document.activeElement === page.byId("checkSubmissions"))
    const link = rows(page)[1].querySelector("a")
    link.focus()
    page.byId("refreshData").fire("click")
    await until(() => rows(page)[1].querySelector("a") !== link)
    assert.equal(page.document.activeElement, rows(page)[1].querySelector("a"))
})

test("the focus moves to Start the timer when the time runs out on the Pause button", async (t) => {
    let ahead = 0
    const now = Date.now
    t.mock.method(Date, "now", () => now() + ahead)
    const page = await openSet("?set=1520F2,4A&minutes=30")
    page.byId("startSession").click()
    const pauseButton = button(page, messages.pauseTimer)
    pauseButton.focus()
    ahead = 31 * 60000
    await until(() => page.byId("sessionStatus").textContent === messages.timeUp)
    assert.equal(page.document.activeElement, page.byId("startSession"))
})

test("a replacement that was still loading when another set was opened replaces nothing", async () => {
    const dates = held(() => ({ status: "OK", result: [] }))
    const page = await openSet("?set=1520F2,4A", { store: { "random-cf-problem:sets": JSON.stringify(["10B,921-14"]) }, answers: { "contest.list": dates.answer } })
    page.byId("since").enter("2019")
    rows(page)[0].querySelector("button").click()
    await until(() => status(page) === strings.loadingContests)
    page.byId("practice").querySelectorAll("button").find((one) => one.getAttribute("aria-label") === "Open the set 10B,921-14").click()
    dates.release()
    await pause(60)
    assert.equal(status(page), "2 problems.")
    assert.deepEqual(names(page), ["10B. Mid", "921-14. Labyrinth"])
    assert.deepEqual(page.read("sets"), ["10B,921-14", "1520F2,4A"])
})

test("a link whose set cannot be read says so instead of showing nothing", async () => {
    const page = await openPage("?set=watermelon,,4")
    await until(() => status(page) === messages.setUnreadable)
    await until(() => page.byId("matching").textContent === "4 problems match.")
    assert.equal(status(page), messages.setUnreadable, "also once the list is in")
    page.byId("setCount").enter("1")
    page.byId("buildSet").click()
    await until(() => status(page) === "1 problem.")
})
