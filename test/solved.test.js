import { test } from "node:test"
import assert from "node:assert/strict"

import { NEWEST_COUNT, SOLVED_FRESH_FOR, solvedLoader } from "../modules/skip.js"
import { cachesOver, until } from "./support/page.js"

const FOLDER = "http://localhost/solved.v3/"
const NOW = Date.now()
const DAY = 24 * 60 * 60

// An accepted submission made `days` ago.
const accepted = (contestId, days) => ({
    problem: { contestId, index: "A", name: `P${contestId}`, rating: 1500 }, verdict: "OK",
    creationTimeSeconds: Math.floor(NOW / 1000) - days * DAY,
})

// A loader over `kept`, a Map standing for the cache, that notes what it asks
// Codeforces for. `history` is what the handle has submitted, newest first.
const loaderOver = (kept, history, { answer } = {}) => {
    const asked = []
    const renewed = []
    const load = solvedLoader({
        lang: "en",
        request: async (url) => {
            asked.push(url)
            const count = Number(new URL(url).searchParams.get("count") ?? Infinity)
            return answer ?? { response: { ok: true, status: 200 }, json: { status: "OK", result: history.slice(0, count) } }
        },
        openCache: () => cachesOver(kept).open(),
        folder: FOLDER,
        failure: (response, json, handle) => new Error(`${handle}: ${json?.comment ?? response.status}`),
        renewed: (handle) => renewed.push(handle),
    })
    return { load, asked, renewed }
}

// What the cache holds after a visit that loaded the handle, made `minutes` ago.
const keptFrom = async (history, minutes) => {
    const kept = new Map()
    const { load } = loaderOver(kept, history)
    await load("Tourist")
    await until(() => kept.size === 1)
    const [[key, response]] = kept
    const entry = await response.json()
    entry.savedAt -= minutes * 60000
    kept.set(key, new Response(JSON.stringify(entry), { headers: { "X-Saved-At": String(entry.savedAt) } }))
    return kept
}

test("a handle's history is read whole once, then kept for the visit and the next ones, whatever its case", async () => {
    const kept = new Map()
    const { load, asked } = loaderOver(kept, [accepted(5, 9)])
    assert.deepEqual((await load("Tourist")).summary.solved, ["5|A"])
    await load("tourist")
    assert.deepEqual(asked, ["https://codeforces.com/api/user.status?handle=Tourist&lang=en"])
    await until(() => kept.has(`${FOLDER}tourist.json`))
    const next = loaderOver(kept, [])
    assert.deepEqual((await next.load("tourist")).summary.solved, ["5|A"])
    assert.deepEqual(next.asked, [], "a fresh copy asks for nothing")
})

test("a copy older than ten minutes is used at once and renewed behind from the newest submissions only", async () => {
    const kept = await keptFrom([accepted(5, 9)], SOLVED_FRESH_FOR / 60000 + 1)
    const { load, asked, renewed } = loaderOver(kept, [accepted(6, 0), accepted(5, 9)])
    assert.deepEqual((await load("tourist")).summary.solved, ["5|A"], "the old copy answers without a wait")
    await load("tourist")
    await until(() => renewed.length === 1)
    assert.deepEqual(asked, [`https://codeforces.com/api/user.status?handle=tourist&lang=en&from=1&count=${NEWEST_COUNT}`], "one call, for the newest")
    assert.deepEqual((await load("tourist")).summary.solved, ["5|A", "6|A"])
})

test("the whole history is read again when the newest submissions do not reach the kept part", async () => {
    const kept = await keptFrom([accepted(5, 9)], 20)
    const many = Array.from({ length: NEWEST_COUNT }, (_, i) => accepted(1000 + i, 0))
    const { load, asked, renewed } = loaderOver(kept, [...many, accepted(6, 1), accepted(5, 9)])
    await load("tourist")
    await until(() => renewed.length === 1)
    assert.equal(asked.length, 2)
    assert.doesNotMatch(asked[1], /count=/)
    assert.equal((await load("tourist")).summary.solved.length, NEWEST_COUNT + 2)
})

test("a copy that does not read as one is fetched again, and one without a sound digest is read whole when renewed", async () => {
    const broken = new Map([[`${FOLDER}tourist.json`, new Response("{\"savedAt\": 1}")]])
    const first = loaderOver(broken, [accepted(5, 9)])
    assert.deepEqual((await first.load("tourist")).summary.solved, ["5|A"])

    const kept = await keptFrom([accepted(5, 9)], 20)
    const entry = await kept.get(`${FOLDER}tourist.json`).json()
    kept.set(`${FOLDER}tourist.json`, new Response(JSON.stringify({ ...entry, digest: { cutoff: 1 } })))
    const { load, asked, renewed } = loaderOver(kept, [accepted(5, 9)])
    await load("tourist")
    await until(() => renewed.length === 1)
    assert.equal(asked.length, 1)
    assert.doesNotMatch(asked[0], /count=/)
})

test("a refused handle is an error that names it, and without a cache the history lasts for the visit", async () => {
    const refused = loaderOver(new Map(), [], { answer: { response: { ok: false, status: 400 }, json: { status: "FAILED", comment: "not found" } } })
    await assert.rejects(refused.load("nobody"), /nobody: not found/)

    const asked = []
    const load = solvedLoader({
        lang: "ru",
        request: async (url) => {
            asked.push(url)
            return { response: { ok: true }, json: { status: "OK", result: [accepted(5, 9)] } }
        },
        openCache: async () => null, folder: FOLDER, failure: () => new Error("refused"), renewed: () => {},
    })
    await load("tourist")
    await load("tourist")
    assert.deepEqual(asked, ["https://codeforces.com/api/user.status?handle=tourist&lang=ru"])
})

test("copies of an older shape and those not used for a month are dropped when the code loads", async () => {
    const at = (days) => new Response(JSON.stringify({ savedAt: NOW - days * DAY * 1000 }), { headers: { "X-Saved-At": String(NOW - days * DAY * 1000) } })
    const kept = new Map([
        ["http://localhost/solved.v2/old.json", at(1)],
        [`${FOLDER}month.json`, at(31)],
        [`${FOLDER}recent.json`, at(29)],
        ["http://localhost/problemset.v1.json", at(90)],
    ])
    loaderOver(kept, [])
    await until(() => kept.size === 2)
    assert.deepEqual([...kept.keys()], [`${FOLDER}recent.json`, "http://localhost/problemset.v1.json"])
})
