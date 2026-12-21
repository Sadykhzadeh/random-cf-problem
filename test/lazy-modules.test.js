import { test } from "node:test"
import assert from "node:assert/strict"

import { read } from "./support/walk.js"

const script = read("script.js")
const once = new Function(`${/^const once = [\s\S]*?\n\}$/m.exec(script)[0]}\nreturn once`)()

// A module the page reads on first use is kept as one promise. If that promise
// is a rejected import, a download that dropped once leaves the feature failing
// until the page is reloaded, so a download that failed is dropped and the next
// call downloads it again.
test("a module whose download failed is downloaded again by the next call, and one that came is kept", async () => {
    let calls = 0
    const load = once(async () => {
        calls += 1
        if (calls === 1) throw new TypeError("Failed to fetch")
        return { calls }
    })
    const first = load()
    assert.equal(first, load(), "calls made while it downloads share the download")
    await assert.rejects(first, TypeError)
    const second = await load()
    assert.equal(second.calls, 2, "the next call downloads it again")
    assert.equal(await load(), second, "a download that came is kept")
    assert.equal(calls, 2)
})

test("the skip, contest and practice set code are each read through once", () => {
    const imports = [...script.matchAll(/^(?!.*await import).*import\("\.\/modules\/([\w-]+)\.js"\).*$/gm)]
    assert.deepEqual(imports.map((match) => match[1]).sort(), ["contests", "practice-panel", "skip"])
    for (const [line, file] of imports) assert.match(line, /once\(\(\) => import\(/, `${file}.js is read through once`)
    assert.doesNotMatch(script, /\?\?= import\(/)
})
