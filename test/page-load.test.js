import { test } from "node:test"
import assert from "node:assert/strict"

import strings from "../modules/strings-en.js"

// Loads script.js the way a browser does, against a small stub of the page, and
// asserts that the start of the page throws nothing. A call made at the top of
// the script that reaches a binding declared further down fails here with a
// temporal-dead-zone error, as it would in a browser, without one.

const problemset = {
    status: "OK",
    result: {
        problems: [
            { contestId: 4, index: "A", name: "Watermelon", rating: 800, tags: ["math"] },
            { contestId: 10, index: "B", name: "Mid", rating: 1500, tags: ["dp"] },
            { contestId: 1520, index: "F2", name: "Guess", rating: 2200, tags: ["binary search"] },
            { contestId: 921, index: "14", name: "Labyrinth", rating: 1700, tags: ["implementation"] },
        ],
        problemStatistics: [],
    },
}

const contestList = {
    status: "OK",
    result: [4, 10, 1520, 921].map((id) => ({ id, name: `Codeforces Round ${id}`, startTimeSeconds: 1600000000 })),
}

const elements = new Map()

// Set while a test has the problemset call fail to reach Codeforces.
let listUnreachable = false

// Any element: properties are kept as set, and anything else answers with a
// harmless default, so the script's DOM use does not need a real page.
const makeElement = (id) => {
    const own = {
        id, value: "", checked: false, hidden: false, disabled: false, textContent: "", title: "", type: "",
        placeholder: "", min: "", max: "", style: {}, dataset: {}, options: [],
        elements: { mode: { value: "all" } },
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    }
    return new Proxy(own, {
        get(target, key) {
            if (key in target || typeof key === "symbol" || key === "then") return target[key]
            if (key === "querySelector") return () => null
            if (key === "replaceChildren") return (...nodes) => { target.children = nodes }
            if (key === "append") return (...nodes) => { target.children = [...(target.children ?? []), ...nodes] }
            if (key === "querySelectorAll") return () => []
            return () => undefined
        },
        set(target, key, value) {
            target[key] = value
            return true
        },
    })
}

const byId = (id) => {
    if (!elements.has(id)) elements.set(id, makeElement(id))
    return elements.get(id)
}

const installStubs = (search, remembered = {}) => {
    const location = { search, href: `http://localhost/${search}`, origin: "http://localhost", pathname: "/" }
    const store = new Map(Object.entries(remembered))
    const set = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
    set("window", globalThis)
    set("location", location)
    set("navigator", { languages: ["en-US"] })
    set("localStorage", {
        getItem: (key) => (store.has(key) ? store.get(key) : null),
        setItem: (key, value) => store.set(key, String(value)),
        removeItem: (key) => store.delete(key),
    })
    set("history", { state: null, replaceState() {} })
    set("matchMedia", () => ({ matches: false }))
    set("document", {
        getElementById: byId,
        createElement: () => makeElement(""),
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {},
        documentElement: makeElement("html"),
        body: makeElement("body"),
        activeElement: makeElement("body"),
    })
    set("fetch", async (url) => {
        if (listUnreachable && String(url).includes("problemset.problems")) throw new TypeError("Failed to fetch")
        const answer = String(url).includes("problemset.problems") ? problemset
            : String(url).includes("contest.list") ? contestList : { status: "FAILED", comment: "stub" }
        return new Response(JSON.stringify(answer), { status: answer.status === "OK" ? 200 : 400 })
    })
}

// Loads the page at `search` and lets its first loads settle. Returns what the
// load raised: unhandled rejections, and console errors. Each load gets a URL
// of its own, since a module is evaluated once per URL.
let loads = 0
const loadPage = async (search, remembered = {}) => {
    elements.clear()
    installStubs(search, remembered)
    const page = `${search}${search ? "&" : "?"}run=${loads++}`
    const raised = []
    const logged = []
    const onRejection = (error) => raised.push(error)
    const logError = console.error
    process.on("unhandledRejection", onRejection)
    console.error = (...args) => logged.push(args.map(String).join(" "))
    try {
        await import(`../script.js?page=${encodeURIComponent(page)}`)
        await new Promise((resolve) => setImmediate(resolve))
    } finally {
        process.off("unhandledRejection", onRejection)
        console.error = logError
    }
    return { raised, logged }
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
    const [link] = byId("name").children ?? []
    assert.match(String(link?.textContent), /Mid/, "the card shows the last draw")
})

test("a numbered problem is named with a dash on the card, as in the practice set's list", async () => {
    const recent = JSON.stringify([{ contestId: 921, index: "14", name: "Labyrinth", rating: 1700, at: 1 }])
    await loadPage("", { "random-cf-problem:recent": recent })
    const [link] = byId("name").children ?? []
    assert.equal(link?.textContent, "921-14. Labyrinth")
})

test("a link with daily=1 shows the problem of the day, marked with its date", async () => {
    await loadPage("?daily=1")
    await until(() => byId("dailyMark").hidden === false)
    assert.equal(byId("dailyMark").hidden, false)
    assert.match(byId("dailyMark").textContent, /^Today's problem, \d{4}-\d{2}-\d{2} · Streak: 1 day in a row\.$/)
})

const until = async (done, attempts = 400) => {
    for (let i = 0; i < attempts && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 10))
}

test("a set opened from an address says why it is not shown when the list cannot load", async () => {
    listUnreachable = true
    try {
        const { raised, logged } = await loadPage("?set=1520F2,4A")
        // The list is asked for again after the page's two-second gap, so the failure comes late.
        await until(() => byId("setStatus").textContent === strings.networkError)
        assert.deepEqual(raised.map(String), [], "no unhandled rejection")
        assert.deepEqual(logged.filter(isScriptError), [], "no error from the script")
        assert.equal(byId("setStatus").textContent, strings.networkError)
    } finally {
        listUnreachable = false
    }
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
    assert.deepEqual(byId("form").elements.mode.value, "all")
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
