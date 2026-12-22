import { test } from "node:test"
import assert from "node:assert/strict"

import strings from "../modules/strings-en.js"
import { offline, openPage, pause, until } from "./support/page.js"

// Loads script.js the way a browser does, against the page's own markup, and
// asserts that the start of the page throws nothing. A call made at the top of
// the script that reaches a binding declared further down fails here with a
// temporal-dead-zone error, as it would in a browser, without one.

const byId = (id) => document.getElementById(id)

// Opens the page at `search` and lets its first loads settle. Returns what the
// load raised: unhandled rejections, and console errors.
const loadPage = async (search, remembered = {}, answers = {}) => {
    const raised = []
    const onRejection = (error) => raised.push(error)
    process.on("unhandledRejection", onRejection)
    try {
        const { logged } = await openPage(search, { store: remembered, answers })
        await pause(20)
        return { raised, logged }
    } finally {
        process.off("unhandledRejection", onRejection)
    }
}

const isScriptError = (text) => /before initialization|is not defined|is not a function|Cannot read/.test(text)

for (const search of ["", "?daily=1", "?lang=en&daily=1", "?daily=1&min=1200&max=1400", "?lang=ru&daily=1", "?set=1520F2,4A", "?shape=flat&set=1520F2,4A", "?skip=tourist"]) {
    test(`the page starts without an error at "${search || "/"}"`, async () => {
        const { raised, logged } = await loadPage(search)
        assert.deepEqual(raised.map(String), [], "no unhandled rejection")
        assert.deepEqual(logged.filter(isScriptError), [], "no error from the script")
    })
}

test("a visit with saved draws shows the last one again, once the list is in", async () => {
    const recent = JSON.stringify([{ contestId: 10, index: "B", name: "Mid", rating: 1500, at: 1 }])
    const { raised, logged } = await loadPage("", { "random-cf-problem:recent": recent })
    assert.deepEqual(raised.map(String), [])
    assert.deepEqual(logged.filter(isScriptError), [])
    assert.match(byId("name").textContent, /Mid/, "the card shows the last draw")
})

test("a numbered problem is named with a dash on the card, as in the practice set's list", async () => {
    const recent = JSON.stringify([{ contestId: 921, index: "14", name: "Labyrinth", rating: 1700, at: 1 }])
    await loadPage("", { "random-cf-problem:recent": recent })
    assert.equal(byId("name").textContent, "921-14. Labyrinth (opens in a new tab)")
})

test("a link with daily=1 shows the problem of the day, marked with its date", async () => {
    await loadPage("?daily=1")
    await until(() => byId("dailyMark").hidden === false)
    assert.equal(byId("dailyMark").hidden, false)
    assert.match(byId("dailyMark").textContent, /^Today's problem, \d{4}-\d{2}-\d{2} · Streak: 1 day in a row\.$/)
})

test("a set opened from an address says why it is not shown when the list cannot load", async () => {
    const { raised, logged } = await loadPage("?set=1520F2,4A", {}, { "problemset.problems": offline })
    // The list is asked for again after the page's two-second gap, so the failure comes late.
    await until(() => byId("setStatus").textContent === strings.networkError)
    assert.deepEqual(raised.map(String), [], "no unhandled rejection")
    assert.deepEqual(logged.filter(isScriptError), [], "no error from the script")
})

test("a visit with a timed session that has already run out opens its set and says so once", async () => {
    const session = JSON.stringify({ key: "1520F2,4A", deadline: 1, said: [] })
    const { raised, logged } = await loadPage("?set=1520F2,4A", { "random-cf-problem:session": session })
    assert.deepEqual(raised.map(String), [])
    assert.deepEqual(logged.filter(isScriptError), [])
    assert.equal(byId("sessionStatus").textContent, "Time is up.")
})

test("a visit with saved ticks for its set shows the set with them ticked", async () => {
    const ticks = JSON.stringify([{ key: "1520F2,4A", done: ["1520F2"], at: 1 }])
    const { raised, logged } = await loadPage("?set=1520F2,4A", { "random-cf-problem:ticks": ticks })
    assert.deepEqual(raised.map(String), [])
    assert.deepEqual(logged.filter(isScriptError), [])
    const [first, second] = byId("setList").children
    assert.equal(first.children[0].checked, true, "1520F2 is ticked")
    assert.equal(second.children[0].checked, false, "4A is not")
})

// A link the page writes names every setting that is not at its default, so one
// that says daily=1 and nothing else is the day's problem from the default pool.
// Opened in a browser that remembers other settings it drew from those, and its
// owner and the person sent the link saw two different "problems of the day".
test("a link with daily=1 and no settings uses the default pool, not the remembered settings", async () => {
    const remembered = { "random-cf-problem:settings": JSON.stringify({ min: "2000", max: "2400", tags: ["dp"] }) }
    await loadPage("?daily=1", remembered)
    assert.equal(byId("min_num").value, "")
    assert.equal(byId("max_num").value, "")
    assert.equal(byId("form").elements.mode.value, "all")
    assert.deepEqual(byId("choose").querySelectorAll("input:checked"), [])
})

test("a link that says nothing of the settings still takes the remembered ones", async () => {
    const remembered = { "random-cf-problem:settings": JSON.stringify({ min: "2000", max: "2400" }) }
    await loadPage("?lang=en", remembered)
    assert.equal(byId("min_num").value, "2000")
    assert.equal(byId("max_num").value, "2400")
})

test("a link with daily=1 and settings of its own takes those", async () => {
    const remembered = { "random-cf-problem:settings": JSON.stringify({ min: "2000", max: "2400" }) }
    await loadPage("?daily=1&min=1200&max=1400", remembered)
    assert.equal(byId("min_num").value, "1200")
    assert.equal(byId("max_num").value, "1400")
})
