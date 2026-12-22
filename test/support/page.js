// Opens the page the way a browser does: index.html as a tree of elements (see
// dom.js), script.js run against it, and Codeforces answered from fixtures. No
// request leaves the machine.

import { openDocument } from "./dom.js"

export const PROBLEMS = [
    { contestId: 4, index: "A", name: "Watermelon", rating: 800, tags: ["math"] },
    { contestId: 10, index: "B", name: "Mid", rating: 1500, tags: ["dp"] },
    { contestId: 1520, index: "F2", name: "Guess", rating: 2200, tags: ["binary search"] },
    { contestId: 921, index: "14", name: "Labyrinth", rating: 1700, tags: ["implementation"] },
]

const contestsOf = (problems) => problems.map(({ contestId: id }) => ({ id, name: `Codeforces Round ${id} (Div. 2)`, startTimeSeconds: 1600000000 + id }))

// What Codeforces answers, by method; a test gives its own function for the
// calls it is about, which may throw as a lost connection does or wait.
const ANSWERS = {
    "problemset.problems": () => ({ status: "OK", result: { problems: PROBLEMS, problemStatistics: [] } }),
    "contest.list": () => ({ status: "OK", result: contestsOf(PROBLEMS) }),
    "user.status": () => ({ status: "OK", result: [] }),
    "user.info": () => ({ status: "OK", result: [{ rating: 1500 }] }),
}

export const offline = () => { throw new TypeError("Failed to fetch") }

// A cache that keeps its entries as long as `kept`, a Map, is passed on.
export const cachesOver = (kept) => ({
    open: async () => ({
        match: async (key) => kept.get(key.url ?? key)?.clone(),
        put: async (key, response) => { kept.set(key, response) },
        delete: async (key) => kept.delete(key.url ?? key),
        keys: async () => [...kept.keys()].map((url) => ({ url })),
    }),
})

// localStorage over a Map. `full` refuses to keep anything more and `blocked`
// refuses everything, as private modes and full disks do.
const storageOver = (store, state) => {
    const allowed = () => { if (state.blocked) throw new DOMException("The operation is insecure.", "SecurityError") }
    return {
        getItem: (key) => { allowed(); return store.get(key) ?? null },
        setItem: (key, value) => {
            allowed()
            if (state.full) throw new DOMException("The quota has been exceeded.", "QuotaExceededError")
            store.set(key, String(value))
        },
        removeItem: (key) => { allowed(); store.delete(key) },
    }
}

const realTimeout = globalThis.setTimeout
export const pause = (ms) => new Promise((resolve) => realTimeout(resolve, ms))

// Waits until `done` holds, and fails when it never does.
export const until = async (done, what = done) => {
    for (let i = 0; i < 400; i++) {
        if (done()) return
        await pause(5)
    }
    throw new Error(`never came to pass: ${what}`)
}

const realInterval = globalThis.setInterval
const timers = []
// A page's timers, such as a running practice timer, do not keep the tests from ending.
const started = (timer) => {
    timers.push(timer)
    return timer.unref()
}

let opened = 0

// Opens the page at `search`. `store` holds what localStorage remembers, `cached`
// what the Cache API does, `storage` how the storage misbehaves, and `answers`
// what Codeforces says. The two seconds between calls, and every other wait but
// the half minute a silent call is given, pass a hundred times faster. What the
// page opened before was still waiting for is dropped, as when a tab is closed.
export const openPage = async (search = "", { store = {}, cached = new Map(), storage = {}, answers = {}, navigator = {} } = {}) => {
    for (const timer of timers.splice(0)) clearTimeout(timer)
    const document = openDocument()
    const kept = store instanceof Map ? store : new Map(Object.entries(store))
    const calls = []
    const logged = []
    const windowListeners = []
    const set = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
    const location = { search, href: `http://localhost/${search}`, origin: "http://localhost", pathname: "/" }
    set("window", globalThis)
    set("location", location)
    set("document", document)
    set("navigator", { languages: ["en-US"], ...navigator })
    set("localStorage", storageOver(kept, storage))
    set("caches", cachesOver(cached))
    set("history", { state: null, replaceState: (_, __, url) => { location.search = url.slice(url.indexOf("?")) } })
    set("matchMedia", () => ({ matches: false }))
    set("innerHeight", 800)
    set("confirm", () => true)
    set("addEventListener", (type, listener) => windowListeners.push({ type, listener }))
    set("setTimeout", (fn, ms = 0) => started(realTimeout(fn, ms < 30000 ? ms / 100 : ms)))
    set("setInterval", (fn, ms) => started(realInterval(fn, ms / 100)))
    set("fetch", async (url) => {
        const method = /\/api\/([\w.]+)/.exec(url)[1]
        calls.push(url)
        const answer = await (answers[method] ?? ANSWERS[method])(url)
        return new Response(JSON.stringify(answer), { status: answer.status === "OK" ? 200 : 400 })
    })
    // The page logs what fails; a test reads it instead of printing it.
    set("console", { ...console, error: (...args) => logged.push(args.map(String).join(" ")) })
    await import(`../../script.js?opened=${opened++}`)
    return {
        document,
        byId: document.getElementById,
        store: kept,
        cached,
        calls,
        logged,
        location,
        read: (key) => JSON.parse(kept.get(`random-cf-problem:${key}`) ?? "null"),
        // Tells the page what another tab has written.
        elsewhere(key, value) {
            const newValue = JSON.stringify(value)
            kept.set(`random-cf-problem:${key}`, newValue)
            for (const { type, listener } of windowListeners) if (type === "storage") listener({ type, key: `random-cf-problem:${key}`, newValue })
        },
        key: (key, target = document.body) => target.fire("keydown", { key, code: `Key${key.toUpperCase()}` }),
    }
}
