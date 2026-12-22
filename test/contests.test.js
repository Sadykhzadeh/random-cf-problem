import { test } from "node:test"
import assert from "node:assert/strict"

import { readContests } from "../modules/contests.js"
import { cachesOver, until } from "./support/page.js"

const KEY = "http://localhost/starts.v4.json"
const HOUR = 60 * 60 * 1000
const ROUND = [{ id: 1967, name: "Codeforces Round 942 (Div. 1)", startTimeSeconds: 1714487700 }]
const PACKED = [[1967, 1714487700, "1"]]

const reading = async (kept, json = { status: "OK", result: ROUND }) => {
    const asked = []
    const renewed = []
    const packed = await readContests({
        request: async (url) => {
            asked.push(url)
            return { response: { ok: json.status === "OK", status: 400 }, json }
        },
        cache: kept && await cachesOver(kept).open(),
        key: KEY,
        failure: (response, answer) => new Error(answer.comment),
        renewed: (list) => renewed.push(list),
    })
    return { packed, asked, renewed }
}

const copy = (hours, starts = [[1, 1600000000, "2"]]) =>
    new Map([[KEY, new Response(JSON.stringify({ savedAt: Date.now() - hours * HOUR, starts }))]])

test("the contest list is asked for once and read from its copy for a day", async () => {
    const kept = new Map()
    assert.deepEqual((await reading(kept)).packed, PACKED)
    const again = await reading(kept)
    assert.deepEqual(again.packed, PACKED)
    assert.deepEqual(again.asked, [])
    assert.deepEqual((await reading(copy(23))).asked, [], "a copy of 23 hours is fresh")
    assert.deepEqual((await reading(null)).packed, PACKED, "without a cache the list is only asked for")
})

test("a copy older than a day is used at once and renewed behind the page", async () => {
    const kept = copy(25)
    const { packed, asked, renewed } = await reading(kept)
    assert.deepEqual(packed, [[1, 1600000000, "2"]])
    assert.equal(asked.length, 1)
    await until(() => renewed.length === 1)
    assert.deepEqual(renewed, [PACKED])
    await until(() => kept.get(KEY).headers.get("Content-Type") === "application/json")
    assert.deepEqual((await reading(kept)).packed, PACKED)
})

test("a copy that does not read as the contest list is asked for again", async () => {
    for (const starts of [null, [[1, "soon", "2"]], [[1, 1600000000]]]) {
        const { packed, asked } = await reading(copy(1, starts))
        assert.deepEqual(packed, PACKED)
        assert.equal(asked.length, 1)
    }
    assert.deepEqual((await reading(new Map([[KEY, new Response("<html>")]]))).packed, PACKED)
})

test("a refused contest list is an error and nothing is kept", async () => {
    const kept = new Map()
    await assert.rejects(reading(kept, { status: "FAILED", comment: "Internal error" }), /Internal error/)
    assert.equal(kept.size, 0)
})
