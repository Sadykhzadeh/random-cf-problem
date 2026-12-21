import { test } from "node:test"
import assert from "node:assert/strict"

import { read } from "./support/walk.js"

const script = read("script.js")

// A module the page reads on first use is kept as one promise. If that promise
// is a rejected import, a download that dropped once leaves the feature failing
// until the page is reloaded, so the import clears itself when it rejects and
// the next call downloads it again (the skip module already did).
test("the contest code whose download failed is downloaded again by the next call, not kept as a rejected import", () => {
    for (const name of ["contestsModule", "skipModule"]) {
        const start = script.indexOf(`${name} ??= import(`)
        assert.ok(start >= 0, `${name} is read on first use`)
        assert.match(script.slice(start, start + 400), new RegExp(`=> \\{[^}]*${name} = null[^}]*throw error`), `${name} is cleared when its import rejects`)
    }
})
