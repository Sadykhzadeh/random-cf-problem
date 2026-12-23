import {
    test } from "node:test"
import assert from "node:assert/strict"

import {
    HISTORY_COUNT,
    addDraw,
    drawFromRound,
    historyMarkdown,
    markDone,
    matchingProblems,
    removeDraw,
    packProblemset,
    parseHandles,
    emptiedBySkips,
    fetchApi,
    fetchJson,
    isStale,
    isTimeout,
    pickOne,
    problemKey,
    problemLabel,
    problemUrl,
    rankClass,
    unpackHistory,
    unpackProblemset,
    unpackRound,
    unpackSaved,
    yearStart,
} from "../modules/problems.js"

import {
    packContestStarts,
    contestDivisions,
    unpackContestDivisions,
    unpackContestStarts,
} from "../modules/contests.js"

import {
    NEWEST_COUNT,
    SETTLE_SECONDS,
    advance,
    emptyDigest,
    emptyState,
    foldSubmissions,
    isUsableDigest,
    makeSkip,
    reachesDigest,
    staleSummaries,
    summarizeState,
    summarizeSubmissions,
} from "../modules/skip.js"

const result = {
    problems: [
        { contestId: 1520, index: "F2", name: "Guess the K-th Zero (Hard version)", rating: 2200, tags: ["binary search", "interactive"] },
        { contestId: 4, index: "A", name: "Watermelon", rating: 800, tags: ["brute force", "math"] },
        { contestId: 2000, index: "H", name: "Fresh", tags: ["dp"] },
        { contestId: 1, index: "B", name: "Spreadsheets", rating: 1600, tags: ["implementation", "math"] },
    ],
    problemStatistics: [
        { contestId: 1520, index: "F2", solvedCount: 5000 },
        { contestId: 4, index: "A", solvedCount: 300000 },
        { contestId: 1, index: "B", solvedCount: 20000 },
    ],
}

test("a packed problemset unpacks to the same problems with their solve counts", () => {
    const problems = unpackProblemset(JSON.parse(JSON.stringify(packProblemset(result))))
    assert.equal(problems.length, 4)
    assert.deepEqual(problems[1], {
        contestId: 4, index: "A", name: "Watermelon", rating: 800, tags: ["brute force", "math"], solvedCount: 300000,
    })
    assert.equal(problems[2].rating, undefined)
    assert.equal(problems[2].solvedCount, undefined)
})

test("a problem whose tags are not a list reads back with none", () => {
    const [problem] = unpackProblemset([[4, "A", "Watermelon", 800, "math", 3]])
    assert.deepEqual(problem.tags, [])
    assert.deepEqual(unpackProblemset([[4, "A", "Watermelon", 800, null, 3]])[0].tags, [])
})

test("a problem without a contest, a letter or a name is left out, and the others are still read", () => {
    const [whole] = result.problems
    const { contestId, ...homeless } = whole
    const packed = packProblemset({ problems: [homeless, { ...whole, index: undefined }, { ...whole, name: null }, null, whole] })
    assert.deepEqual(unpackProblemset(packed).map((p) => p.name), [whole.name])
})

test("anything that is not a packed problemset is refused", () => {
    assert.equal(unpackProblemset(null), null)
    assert.equal(unpackProblemset({ problems: [] }), null)
    assert.equal(unpackProblemset([[1, "A", "x"]]), null)
    assert.equal(unpackProblemset([["1", "A", "x", 800, [], 1]]), null)
    assert.deepEqual(unpackProblemset([]), [])
})

test("a saved copy is read back only when it is whole: a corrupt or empty one is no copy", () => {
    const packed = packProblemset(result)
    const whole = JSON.parse(JSON.stringify({ savedAt: 1700000000000, problems: packed }))
    assert.equal(unpackSaved(whole).problems.length, 4)
    assert.equal(unpackSaved(whole).savedAt, 1700000000000)
    assert.equal(unpackSaved(null), null, "JSON null")
    assert.equal(unpackSaved("text"), null)
    assert.equal(unpackSaved({ savedAt: 1, problems: "list" }), null)
    assert.equal(unpackSaved({ problems: packed }), null, "no time it was saved")
    assert.equal(unpackSaved({ savedAt: "1700000000000", problems: packed }), null, "a time as text")
    assert.equal(unpackSaved({ savedAt: 1, problems: [] }), null, "an empty list")
    assert.equal(unpackSaved({ savedAt: 1, problems: [[1, "A", "x", 800, []]] }), null, "an item cut short")
    assert.equal(unpackSaved({ savedAt: 1, problems: [[1, "A", "x", 800, [], null, 9]] }), null, "an item with an extra field")
})

test("a problem with a null rating is unrated and never matches", () => {
    const problems = [{ contestId: 4, index: "A", name: "Watermelon", rating: null, tags: [] }]
    assert.deepEqual(matchingProblems(problems, {}), [])
    assert.deepEqual(matchingProblems(problems, { min: 0 }), [])
})

test("only rated problems inside the range, with the tag, match", () => {
    const problems = unpackProblemset(packProblemset(result))
    const names = (filter) => matchingProblems(problems, filter).map((p) => p.name)
    assert.deepEqual(names({}), ["Guess the K-th Zero (Hard version)", "Watermelon", "Spreadsheets"])
    assert.deepEqual(names({ min: 800, max: 1600 }), ["Watermelon", "Spreadsheets"])
    assert.deepEqual(names({ tags: ["math"] }), ["Watermelon", "Spreadsheets"])
    assert.deepEqual(names({ tags: ["dp"] }), [], "the only dp problem is unrated")
    assert.deepEqual(names({ min: 2300 }), [])
})

test("problems solved by too few people are left out, and so are those with no count", () => {
    const problems = unpackProblemset(packProblemset(result))
    const names = (filter) => matchingProblems(problems, filter).map((p) => p.name)
    assert.deepEqual(names({ minSolved: 10000 }), ["Watermelon", "Spreadsheets"])
    assert.deepEqual(names({ minSolved: 20000 }), ["Watermelon", "Spreadsheets"], "as many as asked counts")
    assert.deepEqual(names({ minSolved: 20001 }), ["Watermelon"])
    assert.deepEqual(names({ minSolved: 0 }), names({}))
    const unknown = [{ contestId: 9, index: "A", name: "Counted late", rating: 1000, tags: [] }]
    assert.deepEqual(matchingProblems(unknown, { minSolved: 1 }), [])
    assert.equal(matchingProblems(unknown, {}).length, 1)
})

test("special problems are dropped when asked, whatever their other tags", () => {
    const problems = [
        { contestId: 4, index: "A", name: "Watermelon", rating: 800, tags: ["brute force", "math"] },
        { contestId: 1002, index: "A1", name: "Generate superposition of all basis states", rating: 800, tags: ["*special"] },
        { contestId: 1505, index: "C", name: "Fibonacci Words", rating: 1400, tags: ["*special", "implementation"] },
    ]
    const names = (filter) => matchingProblems(problems, filter).map((p) => p.name)
    assert.deepEqual(names({}), ["Watermelon", "Generate superposition of all basis states", "Fibonacci Words"])
    assert.deepEqual(names({ special: false }), ["Watermelon"])
    assert.deepEqual(names({ tags: ["implementation"], special: false }), [])
})

test("several tags match all of them, any of them, or none of them", () => {
    const problems = unpackProblemset(packProblemset(result))
    const names = (filter) => matchingProblems(problems, filter).map((p) => p.name)
    assert.deepEqual(names({ tags: ["math", "brute force"] }), ["Watermelon"])
    assert.deepEqual(names({ tags: ["math", "brute force"], mode: "all" }), ["Watermelon"])
    assert.deepEqual(names({ tags: ["interactive", "brute force"], mode: "any" }),
        ["Guess the K-th Zero (Hard version)", "Watermelon"])
    assert.deepEqual(names({ tags: ["interactive", "brute force"] }), [])
    assert.deepEqual(names({ tags: ["interactive", "brute force"], mode: "none" }), ["Spreadsheets"])
    for (const mode of ["any", "none"]) assert.equal(names({ tags: [], mode }).length, 3, "no tags is no filter")
})

test("problems from contests that started before a year are left out", () => {
    const problems = [
        { contestId: 4, index: "A", name: "Watermelon", rating: 800, tags: [] },
        { contestId: 1520, index: "A", name: "Do Not Be Distracted!", rating: 800, tags: [] },
        { contestId: 2276, index: "A", name: "Not in contest.list yet", rating: 800, tags: [] },
    ]
    // 4 started in March 2010, 1520 in May 2021.
    const starts = new Map([[4, 1268395200], [1520, 1620225300]])
    const names = (filter) => matchingProblems(problems, filter).map((p) => p.name)
    assert.equal(yearStart(2021), 1609459200)
    assert.deepEqual(names({ since: yearStart(2021), starts }), ["Do Not Be Distracted!", "Not in contest.list yet"])
    assert.deepEqual(names({ since: yearStart(2010), starts }).length, 3)
    assert.deepEqual(names({ since: yearStart(2022), starts }), ["Not in contest.list yet"])
    assert.deepEqual(names({ starts }).length, 3, "no year, no filter")
})

test("a contest that starts in the first second of a year is kept by since", () => {
    const problems = [{ contestId: 4, index: "A", name: "Starts on the hour", rating: 800, tags: [] }]
    const starts = new Map([[4, yearStart(2021)]])
    assert.equal(matchingProblems(problems, { since: yearStart(2021), starts }).length, 1)
    assert.equal(matchingProblems(problems, { since: yearStart(2021) + 1, starts }).length, 0)
})

test("problems from contests that started in or after a year are left out with a last year", () => {
    const problems = [
        { contestId: 4, index: "A", name: "Watermelon", rating: 800, tags: [] },
        { contestId: 1520, index: "A", name: "Do Not Be Distracted!", rating: 800, tags: [] },
        { contestId: 2276, index: "A", name: "Not in contest.list yet", rating: 800, tags: [] },
    ]
    // 4 started in March 2010, 1520 in May 2021.
    const starts = new Map([[4, 1268395200], [1520, 1620225300]])
    const names = (filter) => matchingProblems(problems, filter).map((p) => p.name)
    assert.deepEqual(names({ until: yearStart(2021), starts }), ["Watermelon"])
    assert.deepEqual(names({ until: yearStart(2022), starts }), ["Watermelon", "Do Not Be Distracted!"])
    assert.deepEqual(names({ until: yearStart(2030), starts }), ["Watermelon", "Do Not Be Distracted!"], "a contest missing from the list is not known to be in range")
    assert.deepEqual(names({ since: yearStart(2010), until: yearStart(2021), starts }), ["Watermelon"])
    assert.deepEqual(names({ since: yearStart(2021), until: yearStart(2021), starts }), [], "a single year can be empty")
})

test("a contest that starts in the first second of a year is left out by until", () => {
    const problems = [{ contestId: 4, index: "A", name: "Starts on the hour", rating: 800, tags: [] }]
    const starts = new Map([[4, yearStart(2021)]])
    assert.equal(matchingProblems(problems, { until: yearStart(2021), starts }).length, 0)
    assert.equal(matchingProblems(problems, { until: yearStart(2021) + 1, starts }).length, 1)
})

test("problems are kept by the letter they are indexed with, A1 and A2 as A", () => {
    const problems = [
        { contestId: 1, index: "A", name: "first", rating: 800, tags: [] },
        { contestId: 2, index: "B1", name: "second", rating: 800, tags: [] },
        { contestId: 3, index: "C", name: "third", rating: 800, tags: [] },
        { contestId: 4, index: "A2", name: "fourth", rating: 800, tags: [] },
    ]
    const names = (filter) => matchingProblems(problems, filter).map((p) => p.name)
    assert.deepEqual(names({ letters: ["A"] }), ["first", "fourth"])
    assert.deepEqual(names({ letters: ["B", "C"] }), ["second", "third"])
    assert.deepEqual(names({ letters: [] }).length, 4, "no letters, no filter")
})

test("handles are split on commas and spaces, once each, five at most", () => {
    assert.deepEqual(parseHandles(" tourist,  Jiangly;tourist  ksun48 "), {
        handles: ["tourist", "Jiangly", "ksun48"],
        dropped: 0,
    })
    assert.deepEqual(parseHandles("TOURIST tourist"), { handles: ["TOURIST"], dropped: 0 })
    assert.deepEqual(parseHandles("a1 b2 c3 d4 e5 f6 g7"), { handles: ["a1", "b2", "c3", "d4", "e5"], dropped: 2 })
    assert.deepEqual(parseHandles(""), { handles: [], dropped: 0 })
})

test("a profile link with no handle in it stands for no handle", () => {
    assert.deepEqual(parseHandles("codeforces.com/profile/ https://codeforces.com/profile?x=1 jiangly"),
        { handles: ["jiangly"], dropped: 0 })
})

test("a profile link stands for its handle", () => {
    assert.deepEqual(parseHandles("https://codeforces.com/profile/tourist, codeforces.com/profile/Um_nik/").handles,
        ["tourist", "Um_nik"])
    assert.deepEqual(parseHandles("https://m1.codeforces.com/profile/jiangly?locale=ru jiangly").handles, ["jiangly"])
    assert.deepEqual(parseHandles("http://codeforces.ml/profile/ksun48#").handles, ["ksun48"])
    assert.deepEqual(parseHandles("https://codeforces.net/profile/tourist codeforces.es/profile/Petr").handles, ["tourist", "Petr"],
        "any Codeforces host")
    assert.deepEqual(parseHandles("https://codeforc.es/profile/tourist https://www.codeforc.es/submissions/jiangly").handles,
        ["tourist", "jiangly"], "the short address")
    assert.deepEqual(parseHandles("https://codeforces.com/submissions/jiangly/page/2").handles, ["jiangly"],
        "a link to someone's submissions")
    assert.deepEqual(parseHandles("https://example.com/profile/tourist").handles, ["https://example.com/profile/tourist"])
    assert.deepEqual(parseHandles("https://codeforces.com/contest/4").handles, ["https://codeforces.com/contest/4"],
        "anything else is left for Codeforces to judge")
})

test("solved problems are skipped, tried ones only when asked", () => {
    const sub = (contestId, index, name, verdict) => ({ verdict, problem: { contestId, index, name } })
    const summary = summarizeSubmissions([
        sub(4, "A", "Watermelon", "WRONG_ANSWER"),
        sub(4, "A", "Watermelon", "OK"),
        sub(1, "B", "Spreadsheets", "TIME_LIMIT_EXCEEDED"),
        sub(1501, "E", "Shared Problem", "OK"),
        sub(1, "C", "Never judged", undefined),
        { verdict: "OK", problem: { index: "A", name: "acmsguru, no contest" } },
    ])
    assert.deepEqual(summary.solved, ["4|A", "1501|E"])
    assert.deepEqual(summary.tried, ["1|B", "1|C"], "a solved problem is not also tried")

    const problems = unpackProblemset(packProblemset(result))
    const names = (skip) => matchingProblems(problems, { skip }).map((p) => p.name)
    assert.deepEqual(names(makeSkip([summary])), ["Guess the K-th Zero (Hard version)", "Spreadsheets"])
    assert.deepEqual(names(makeSkip([summary], { includeTried: true })), ["Guess the K-th Zero (Hard version)"])
})

test("a skip keeps contests and letters apart, so 1000A does not skip 1000B, 100A or 1000A1", () => {
    const solved = summarizeSubmissions([{ verdict: "OK", problem: { contestId: 1000, index: "A", name: "Only A" } }])
    const skip = makeSkip([solved])
    assert.equal(skip({ contestId: 1000, index: "A", name: "Only A", rating: 900 }), true)
    assert.equal(skip({ contestId: 1000, index: "B", name: "Other", rating: 900 }), false)
    assert.equal(skip({ contestId: 100, index: "A", name: "Other", rating: 900 }), false)
    assert.equal(skip({ contestId: 1000, index: "A1", name: "Other", rating: 900 }), false)
})

test("a problem solved in the parallel round counts, a namesake elsewhere does not", () => {
    const solvedIn = (contestId, name, rating = 1500, start = null) =>
        ({ solved: [`${contestId}|X`], tried: [], names: [[name, [[contestId, rating, start]]]] })
    const skip = makeSkip([
        solvedIn(1501, "Shared"),
        solvedIn(900, "Common Name"),
        solvedIn(77, "Easy Version"),
        solvedIn(515, "Same Title", 1300),
        solvedIn(1972, "Far Apart", 1400, 1714487700),
    ], { starts: new Map([[1950, 1714487700], [1900, 1700000000]]) })
    assert.equal(skip({ contestId: 1500, index: "C", name: "Shared", rating: 1500 }), true)
    assert.equal(skip({ contestId: 1503, index: "C", name: "Shared", rating: 1500 }), true)
    assert.equal(skip({ contestId: 1510, index: "C", name: "Shared", rating: 1500 }), false)
    // The finals of a cup and its online mirror are days apart, a few contests apart:
    // VK Cup 2015 Finals is 562 and the mirror 566, ABBYY Cup 3.0 finals 324 and 331.
    const mirror = makeSkip([solvedIn(566, "Matching Names", 2300), solvedIn(331, "Second Mirror", 2400)])
    assert.equal(mirror({ contestId: 562, index: "F", name: "Matching Names", rating: 2300 }), true)
    assert.equal(mirror({ contestId: 324, index: "D", name: "Second Mirror", rating: 2400 }), true)
    assert.equal(mirror({ contestId: 557, index: "F", name: "Matching Names", rating: 2300 }), false, "nine apart")
    assert.equal(skip({ contestId: 1200, index: "A", name: "Common Name", rating: 1500 }), false)
    assert.equal(skip({ contestId: 77, index: "B", name: "Easy Version", rating: 1500 }), false, "same contest, other letter")
    assert.equal(skip({ contestId: 516, index: "E", name: "Same Title", rating: 3100 }), false, "same name, other rating")
    assert.equal(skip({ contestId: 1950, index: "A", name: "Far Apart", rating: 1400 }), true, "started together")
    assert.equal(skip({ contestId: 1900, index: "A", name: "Far Apart", rating: 1400 }), false, "started at another time")
    assert.equal(makeSkip([solvedIn(1972, "Far Apart", 1400, 1714487700)])(
        { contestId: 1950, index: "A", name: "Far Apart", rating: 1400 }), false, "no start times, no match")
})

// Ratings come days after a round, while a saved history is read again every
// three days, so for a while it holds no rating for a problem the list has one for.
test("a problem solved in the parallel round before it was rated counts once the list rates it", () => {
    const solved = [{ solved: ["1972|C"], tried: [], names: [["Shared", [[1972, null, 1714487700]]]] }]
    const skip = makeSkip(solved, { starts: new Map([[1967, 1714487700], [1970, 1714400000]]) })
    assert.equal(skip({ contestId: 1967, index: "A", name: "Shared", rating: 1500 }), true)
    assert.equal(skip({ contestId: 1967, index: "B", name: "Other", rating: 1500 }), false)
    assert.equal(skip({ contestId: 1970, index: "A", name: "Shared", rating: 1500 }), false, "a neighbour that started at another time is told apart by the rating")
})

test("a namesake seven contests away counts as the parallel round, one eight away does not", () => {
    const mirror = makeSkip([{ solved: ["566|X"], tried: [], names: [["Matching Names", [[566, 2300, null]]]] }])
    assert.equal(mirror({ contestId: 559, index: "F", name: "Matching Names", rating: 2300 }), true)
    assert.equal(mirror({ contestId: 558, index: "F", name: "Matching Names", rating: 2300 }), false)
})

test("a solved problem keeps its contest's start time, unless it came from a virtual run or the gym", () => {
    const sub = (contestId, index, name, verdict, participantType, startTimeSeconds) =>
        ({ verdict, problem: { contestId, index, name, rating: 1400 }, author: { participantType, startTimeSeconds } })
    const { names } = summarizeSubmissions([
        sub(1972, "C", "Permutation Counting", "OK", "PRACTICE", 1714487700),
        sub(1975, "A", "Virtual Only", "OK", "VIRTUAL", 1720000000),
        sub(1976, "A", "Tried In Contest", "WRONG_ANSWER", "CONTESTANT", 1715000000),
        sub(1976, "B", "Solved Virtually", "OK", "VIRTUAL", 1730000000),
        sub(100093, "E", "E", "OK", "PRACTICE", 1350000000),
    ])
    assert.deepEqual(names, [
        ["Permutation Counting", [[1972, 1400, 1714487700]]],
        ["Virtual Only", [[1975, 1400, null]]],
        ["Solved Virtually", [[1976, 1400, 1715000000]]],
    ])
})

test("a problem numbered 100000 keeps its name, and a gym problem from 100001 does not", () => {
    const named = summarizeSubmissions([
        aged(1, 0, 100000, "A", "OK", { name: "Last Contest" }),
        aged(2, 0, 100001, "A", "OK", { name: "First Gym" }),
    ])
    assert.deepEqual(named.names.map(([name]) => name), ["Last Contest"])
})

test("a problem tried in the parallel round counts as tried", () => {
    const sub = (verdict) => ({
        verdict,
        problem: { contestId: 1972, index: "C", name: "Permutation Counting", rating: 1400 },
        author: { participantType: "CONTESTANT", startTimeSeconds: 1714487700 },
    })
    const summary = summarizeSubmissions([sub("WRONG_ANSWER"), sub("TIME_LIMIT_EXCEEDED")])
    assert.deepEqual(summary.names, [])
    assert.deepEqual(summary.triedNames, [["Permutation Counting", [[1972, 1400, 1714487700]]]])
    const starts = new Map([[1967, 1714487700], [1972, 1714487700]])
    const shared = { contestId: 1967, index: "A", name: "Permutation Counting", rating: 1400 }
    assert.equal(makeSkip([summary], { starts })(shared), false, "tried is not solved")
    assert.equal(makeSkip([summary], { starts, includeTried: true })(shared), true)
})

test("contest start times survive a round trip, and anything else is refused", () => {
    const contests = [
        { id: 1967, startTimeSeconds: 1714487700 },
        { id: 1972, startTimeSeconds: 1714487700 },
        { id: 2300 },
    ]
    const starts = unpackContestStarts(JSON.parse(JSON.stringify(packContestStarts(contests))))
    assert.deepEqual([...starts], [[1967, 1714487700], [1972, 1714487700]])
    assert.equal(unpackContestStarts(null), null)
    assert.equal(unpackContestStarts([[1967, "1714487700"]]), null)
})

// A fixed generator, so the draws are the same on every run.
const seeded = (seed) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

test("a draw from the filtered pool is uniform over it, chi-square over 100000 draws", () => {
    const tagsOf = ["dp", "graphs", "math", "greedy"]
    const list = Array.from({ length: 400 }, (_, i) => ({
        contestId: 1000 + Math.floor(i / 4), index: "ABCD"[i % 4], name: `P${i}`,
        rating: 800 + 100 * (i % 30), tags: [tagsOf[i % 4], tagsOf[(i * 7) % 4]],
    }))
    const filter = { min: 1200, max: 2400, tags: ["dp"], mode: "any", skip: (p) => p.contestId === 1000 }
    const pool = matchingProblems(list, filter)
    const random = seeded(20260417)
    const counts = new Map(pool.map((problem) => [problemKey(problem), 0]))
    const draws = 100000
    for (let i = 0; i < draws; i++) {
        const problem = pickOne(pool, random)
        counts.set(problemKey(problem), counts.get(problemKey(problem)) + 1)
    }
    const expected = draws / pool.length
    const statistic = [...counts.values()].reduce((sum, observed) => sum + (observed - expected) ** 2 / expected, 0)
    // The 0.1% point of chi-square, by the Wilson-Hilferty approximation.
    const df = pool.length - 1
    const z = 3.090
    const critical = df * (1 - 2 / (9 * df) + z * Math.sqrt(2 / (9 * df))) ** 3
    assert.ok(statistic < critical, `chi-square ${statistic.toFixed(2)}, limit ${critical.toFixed(2)} over ${df} degrees of freedom`)
})

test("the filter agrees with a plain reading of each setting over 2000 seeded cases", () => {
    const random = seeded(20260422)
    const below = (n) => Math.floor(random() * n)
    const pick = (list) => list[below(list.length)]
    const TAGS = ["dp", "graphs", "math", "*special", "greedy"]
    // Each clause read on its own, the way the settings describe it.
    const plain = (problems, f) => problems.filter((problem) => {
        if (typeof problem.rating !== "number") return false
        if (problem.rating < (f.min ?? 0) || problem.rating > (f.max ?? Infinity)) return false
        if (f.minSolved && !(problem.solvedCount >= f.minSolved)) return false
        const hits = (f.tags ?? []).filter((tag) => problem.tags.includes(tag)).length
        if (f.tags?.length && (f.mode === "any" ? hits === 0 : f.mode === "none" ? hits > 0 : hits < new Set(f.tags).size)) return false
        if (f.special === false && problem.tags.includes("*special")) return false
        const start = f.starts?.get(problem.contestId)
        if (f.since !== undefined && start !== undefined && start < f.since) return false
        if (f.until !== undefined && (start === undefined || start >= f.until)) return false
        if (f.divisions?.length && !f.divisions.some((division) => f.contestDivisions?.get(problem.contestId)?.includes(division))) return false
        if (f.letters?.length && !f.letters.includes(problem.index[0])) return false
        return !(f.skip && f.skip(problem))
    })
    let kept = 0
    for (let c = 0; c < 2000; c++) {
        const problems = Array.from({ length: below(40) }, (_, i) => ({
            contestId: pick([1, 2, 100, 921, 1520, 1967]), index: pick(["A", "B", "C1", "E2"]), name: `P${i}`,
            rating: random() < 0.1 ? undefined : pick([800, 1200, 1600, 2400, 3500]),
            tags: TAGS.filter(() => random() < 0.4), solvedCount: random() < 0.2 ? undefined : below(100000),
        }))
        const starts = new Map([1, 2, 100, 921, 1520, 1967].filter(() => random() < 0.8)
            .map((contest) => [contest, pick([1500000000, 1550000000, 1600000000])]))
        const contestDivisions = new Map([...starts.keys()].map((contest) => [contest, pick([[], ["1"], ["2"], ["1", "2"], ["edu"], ["global"]])]))
        const skipped = new Set(problems.filter(() => random() < 0.2).map(problemKey))
        const filter = {
            min: pick([undefined, 0, 1000, 2000]), max: pick([undefined, 1500, 3500]),
            minSolved: pick([0, 0, 50000]), tags: TAGS.filter(() => random() < 0.3), mode: pick(["all", "any", "none"]),
            special: random() < 0.5, since: pick([undefined, 1550000000]), until: pick([undefined, 1600000000]),
            starts, divisions: random() < 0.5 ? [] : [pick(["1", "2", "edu", "global"])], contestDivisions,
            letters: random() < 0.5 ? [] : [pick(["A", "E"])], skip: random() < 0.5 ? undefined : (problem) => skipped.has(problemKey(problem)),
        }
        const got = matchingProblems(problems, filter).map(problemKey)
        const want = plain(problems, filter).map(problemKey)
        kept += want.length
        assert.deepEqual(got, want, `case ${c}`)
    }
    assert.ok(kept > 1000, "the cases leave problems to compare")
})

test("a draw only ever sees problems the filter lets through, skipped ones never", () => {
    const list = [
        { contestId: 1, index: "A", name: "in", rating: 1500, tags: ["dp"] },
        { contestId: 1, index: "B", name: "solved", rating: 1500, tags: ["dp"] },
        { contestId: 2, index: "A", name: "too hard", rating: 3000, tags: ["dp"] },
        { contestId: 2, index: "B", name: "wrong tag", rating: 1500, tags: ["math"] },
        { contestId: 3, index: "A", name: "unrated", tags: ["dp"] },
    ]
    const pool = matchingProblems(list, { min: 1000, max: 2000, tags: ["dp"], skip: (p) => p.name === "solved" })
    assert.deepEqual(pool.map((p) => p.name), ["in"])
    const random = seeded(1)
    for (let i = 0; i < 1000; i++) assert.equal(pickOne(pool, random).name, "in")
})

test("a contest whose start time is not a number is left out when packed", () => {
    const packed = packContestStarts([
        { id: 1, name: "Codeforces Round 1 (Div. 2)", startTimeSeconds: "1700000000" },
        { id: 2, name: "Codeforces Round 2 (Div. 2)", startTimeSeconds: 1700000000 },
        { id: 3, name: "Codeforces Round 3 (Div. 2)" },
    ])
    assert.deepEqual(packed, [[2, 1700000000, "2"]])
})

test("a contest listed without its number is left out, and the others are still read", () => {
    const packed = packContestStarts([
        { name: "Codeforces Round 1 (Div. 2)", startTimeSeconds: 1700000000 },
        null,
        { id: 2, name: "Codeforces Round 2 (Div. 2)", startTimeSeconds: 1700000000 },
    ])
    assert.deepEqual([...unpackContestStarts(packed)], [[2, 1700000000]])
    assert.deepEqual([...unpackContestDivisions(packed)], [[2, ["2"]]])
})

test("a contest name says which divisions it is for", () => {
    assert.deepEqual(contestDivisions("Codeforces Round 942 (Div. 1)"), ["1"])
    assert.deepEqual(contestDivisions("Codeforces Round 1131 (Div. 3)"), ["3"])
    assert.deepEqual(contestDivisions("Codeforces Round (Div. 1, Based on Mexican Olympiad)"), ["1"])
    assert.deepEqual(contestDivisions("WorldQuant Round 1 (Codeforces Round 1128, Div. 1 + Div. 2)"), ["1", "2"])
    // Rated for Div. 2 is what Educational rounds say, and they are a kind of their own.
    assert.deepEqual(contestDivisions("Educational Codeforces Round 196 (Rated for Div. 2)"), ["edu"])
    assert.deepEqual(contestDivisions("Codeforces Global Round 27"), ["global"])
    assert.deepEqual(contestDivisions("Codeforces Global Round 31 (Div. 1 + Div. 2)"), ["1", "2", "global"], "the later Global rounds name their divisions too")
    assert.deepEqual(contestDivisions("Codeforces Round 1 (Div. 2, based on Global Round 2)"), ["2"], "a round based on a Global one is not one")
    assert.deepEqual(contestDivisions("Codeforces Round 5 (Based on Some Cup)"), [], "a cup names none")
    assert.deepEqual(contestDivisions(undefined), [])
})

test("a Div. 4 round is for Div. 4", () => {
    assert.deepEqual(contestDivisions("Codeforces Round 1816 (Div. 4)"), ["4"])
})

// The problems a contest lists, by their letters, as the problemset has them.
const listed = (contestId, letters) => [...letters].map((index) =>
    ({ contestId, index, name: `P${contestId}${index}`, rating: 800, tags: [] }))

test("of two parallel rounds, the one that lists the shared problems counts for both divisions", () => {
    const contests = [
        { id: 1967, name: "Codeforces Round 942 (Div. 1)", startTimeSeconds: 1714487700 },
        { id: 1972, name: "Codeforces Round 942 (Div. 2)", startTimeSeconds: 1714487700 },
        { id: 1973, name: "Codeforces Round 943 (Div. 3)", startTimeSeconds: 1714500000 },
        { id: 1974, name: "Educational Codeforces Round 1 (Rated for Div. 2)", startTimeSeconds: 1714487700 },
        { id: 1975, name: "Codeforces Global Round 1", startTimeSeconds: 1714487700 },
        { id: 1976, name: "Codeforces Global Round 31 (Div. 1 + Div. 2)", startTimeSeconds: 1714487700 },
        { id: 2300, name: "Codeforces Round 9 (Div. 4)" },
    ]
    // 1972 keeps the two problems only Div. 2 had; the rest of its round is under 1967.
    const problems = [
        ...listed(1967, "ABCDEF"), ...listed(1972, "AB"), ...listed(1973, "A"),
        ...listed(1974, "A"), ...listed(1975, "A"), ...listed(2300, "A"),
    ]
    const packed = JSON.parse(JSON.stringify(packContestStarts(contests)))
    const divisions = unpackContestDivisions(packed, problems)
    assert.deepEqual([...divisions], [
        [1967, ["1", "2"]], [1972, ["2"]], [1973, ["3"]], [1974, ["edu"]], [1975, ["global"]], [1976, ["1", "2", "global"]],
    ])
    assert.equal(unpackContestDivisions(null, problems), null)
    assert.equal(unpackContestDivisions([[1967, 1714487700]], problems), null, "a copy kept before divisions were")

    const names = (filter) => matchingProblems(problems, { divisions: [], ...filter, contestDivisions: divisions }).map((p) => p.name)
    assert.equal(names({}).length, 12, "no division chosen is no filter")
    assert.deepEqual(names({ divisions: ["1"] }), ["P1967A", "P1967B", "P1967C", "P1967D", "P1967E", "P1967F"])
    assert.equal(names({ divisions: ["2"] }).length, 8)
    assert.deepEqual(names({ divisions: ["3", "edu"] }), ["P1973A", "P1974A"])
    assert.deepEqual(names({ divisions: ["global"] }), ["P1975A"], "a Global round is a division of its own, and leaves the parallel pair alone")
    assert.deepEqual(names({ divisions: ["4"] }), [], "a contest missing from the list cannot be told")
})

test("older rounds list the shared problems under Div. 2, which then counts for both", () => {
    const packed = packContestStarts([
        { id: 536, name: "Codeforces Round 299 (Div. 1)", startTimeSeconds: 1429029300 },
        { id: 535, name: "Codeforces Round 299 (Div. 2)", startTimeSeconds: 1429029300 },
    ])
    const divisions = unpackContestDivisions(packed, [...listed(536, "DE"), ...listed(535, "ABCDE")])
    assert.deepEqual([...divisions], [[536, ["1"]], [535, ["1", "2"]]])
})

test("parallel rounds keep the divisions of their names when neither is known to list the shared problems", () => {
    const packed = packContestStarts([
        { id: 1314, name: "Codeforces Round 623 (Div. 1, based on VK Cup)", startTimeSeconds: 1582448700 },
        { id: 1315, name: "Codeforces Round 623 (Div. 2, based on VK Cup)", startTimeSeconds: 1582448700 },
        { id: 663, name: "Codeforces Round 347 (Div. 1)", startTimeSeconds: 1460824500 },
        { id: 664, name: "Codeforces Round 347 (Div. 2)", startTimeSeconds: 1460824500 },
    ])
    const apart = [[1314, ["1"]], [1315, ["2"]], [663, ["1"]], [664, ["2"]]]
    // The cup round holds what 1314 and 1315 share, so 1314 lists nothing; 663 and 664 list one each.
    const problems = [...listed(1315, "ABC"), ...listed(663, "A"), ...listed(664, "A")]
    assert.deepEqual([...unpackContestDivisions(packed, problems)], apart)
    assert.deepEqual([...unpackContestDivisions(packed)], apart, "without the problem list")
})

test("ratings get the colour of the Codeforces rank they fall in", () => {
    assert.equal(rankClass(800), "rank-newbie")
    assert.equal(rankClass(1199), "rank-newbie")
    assert.equal(rankClass(1200), "rank-pupil")
    assert.equal(rankClass(1500), "rank-specialist")
    assert.equal(rankClass(1600), "rank-expert")
    assert.equal(rankClass(2000), "rank-cm")
    assert.equal(rankClass(2300), "rank-master")
    assert.equal(rankClass(2400), "rank-gm")
    assert.equal(rankClass(3500), "rank-gm")
    assert.equal(rankClass(undefined), "")
})

test("a round draws every problem once before any comes up again", () => {
    const list = Array.from({ length: 7 }, (_, i) => ({ contestId: 100 + i, index: "A", name: `P${i}` }))
    let seed = 3
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    let drawn = new Set()
    const first = []
    for (let i = 0; i < 7; i++) {
        const draw = drawFromRound(list, drawn, random)
        first.push(problemKey(draw.problem))
        drawn = draw.drawn
    }
    assert.equal(new Set(first).size, 7, "seven draws, seven different problems")
    const next = drawFromRound(list, drawn, () => 0)
    assert.deepEqual([...next.drawn], [problemKey(next.problem)], "the round starts again with this one")
})

test("a small list used up starts only its own problems again, not those drawn from a larger one", () => {
    const small = [{ contestId: 1, index: "A" }, { contestId: 1, index: "B" }]
    const large = [...small, { contestId: 2, index: "A" }, { contestId: 2, index: "B" }]
    const again = drawFromRound(small, new Set(["2|A", "1|A", "1|B"]), () => 0)
    assert.deepEqual([...again.drawn], ["2|A", "1|A"])
    const seen = [1, 2].reduce((drawn) => drawFromRound(large, drawn, () => 0).drawn, again.drawn)
    assert.equal(seen.size, 4, "the larger list goes on with the two it has left")
})

test("a round ignores keys drawn outside the list, and an empty list draws nothing", () => {
    const list = [{ contestId: 1, index: "A" }, { contestId: 1, index: "B" }]
    const drawn = new Set(["9|Z", "1|A"])
    assert.deepEqual(drawFromRound(list, drawn, () => 0).problem, { contestId: 1, index: "B" })
    const none = drawFromRound([], drawn, () => 0)
    assert.equal(none.problem, undefined)
    assert.equal(none.drawn, drawn)
})

test("the history keeps the newest twenty draws, once each, newest first", () => {
    let history = []
    for (let i = 0; i < 25; i++) history = addDraw(history, { contestId: i, index: "A", name: `P${i}`, rating: 800 }, i)
    assert.equal(history.length, HISTORY_COUNT)
    assert.equal(history[0].contestId, 24)
    assert.equal(history[19].contestId, 5)
    history = addDraw(history, { contestId: 10, index: "A", name: "P10", rating: 800 }, 99)
    assert.equal(history.length, HISTORY_COUNT)
    assert.equal(history[0].at, 99)
    assert.equal(history.filter((entry) => entry.contestId === 10).length, 1)
})

test("the solved tick is set by the visitor and survives drawing the problem again", () => {
    const watermelon = { contestId: 4, index: "A", name: "Watermelon", rating: 800 }
    let history = addDraw([], watermelon, 1)
    history = addDraw(history, { contestId: 10, index: "B", name: "Mid", rating: 1500 }, 2)
    history = markDone(history, watermelon, true)
    assert.deepEqual(history.map((entry) => entry.done), [false, true])
    history = addDraw(history, watermelon, 3)
    assert.deepEqual(history.map((entry) => [entry.contestId, entry.done, entry.at]), [[4, true, 3], [10, false, 2]])
    history = markDone(history, watermelon, false)
    assert.equal(history[0].done, false)
    assert.equal(markDone(history, { contestId: 99, index: "A" }, true).some((entry) => entry.done), false, "a problem not in the history changes nothing")
})

test("a draw can be taken out of the history, and the others stay", () => {
    const watermelon = { contestId: 4, index: "A", name: "Watermelon", rating: 800 }
    const history = addDraw(addDraw([], watermelon, 1), { contestId: 10, index: "B", name: "Mid", rating: 1500 }, 2)
    assert.deepEqual(removeDraw(history, watermelon).map((entry) => [entry.contestId, entry.at]), [[10, 2]])
    assert.equal(removeDraw(history, { contestId: 99, index: "A" }).length, 2, "a problem not in the history changes nothing")
})

test("the history copies as a Markdown task list, ticked where solved", () => {
    const history = [
        { contestId: 1520, index: "F2", name: "Guess *the* [K]", rating: 2200, at: 2, done: true },
        { contestId: 4, index: "A", name: "Watermelon", rating: undefined, at: 1, done: false },
    ]
    assert.equal(historyMarkdown(history), [
        "- [x] [1520F2. Guess \\*the\\* \\[K\\]](https://codeforces.com/problemset/problem/1520/F2) (2200)",
        "- [ ] [4A. Watermelon](https://codeforces.com/problemset/problem/4/A) (unrated)",
    ].join("\n"))
    assert.equal(historyMarkdown([]), "")
})

test("a history name's angle brackets and ampersands are escaped, so markup and entities stay text", () => {
    assert.equal(historyMarkdown([{ contestId: 1, index: "A", name: "A <i>b</i> & &lt;", rating: 800, at: 1, done: false }]),
        "- [ ] [1A. A \\<i>b\\</i> \\& \\&lt;](https://codeforces.com/problemset/problem/1/A) (800)")
})

test("a numbered index is written with a dash, as in the practice set's address", () => {
    assert.equal(problemLabel({ contestId: 1520, index: "F2" }), "1520F2")
    assert.equal(problemLabel({ contestId: 921, index: "14" }), "921-14", "92114 would read as contest 92114")
    assert.equal(historyMarkdown([{ contestId: 921, index: "14", name: "Labyrinth", rating: 1700, at: 1, done: false }]),
        "- [ ] [921-14. Labyrinth](https://codeforces.com/problemset/problem/921/14) (1700)")
})

test("a history read back from storage keeps the draws and forgets what is not one", () => {
    const stored = [
        { contestId: 4, index: "A", name: "Watermelon", rating: 800, at: 1700000000000, done: true },
        { contestId: "4", index: "A", name: "bad id" },
        { contestId: 5, index: 7, name: "bad index" },
        null,
        { contestId: 6, index: "B", name: "No time", rating: "high", at: "not a time" },
        { contestId: 7, index: "C", name: "Null time", at: null },
        { contestId: 8, index: "D", name: "Flag time", at: true },
        { contestId: 9, index: "E", name: "Too late", at: 1e20 },
        { contestId: 10, index: "F", name: "Just past", at: 8.64e15 + 1 },
    ]
    assert.deepEqual(unpackHistory(stored), [
        { contestId: 4, index: "A", name: "Watermelon", rating: 800, at: 1700000000000, done: true },
        { contestId: 6, index: "B", name: "No time", rating: undefined, at: undefined, done: false },
        { contestId: 7, index: "C", name: "Null time", rating: undefined, at: undefined, done: false },
        { contestId: 8, index: "D", name: "Flag time", rating: undefined, at: undefined, done: false },
        { contestId: 9, index: "E", name: "Too late", rating: undefined, at: undefined, done: false },
        { contestId: 10, index: "F", name: "Just past", rating: undefined, at: undefined, done: false },
    ])
    assert.deepEqual(unpackHistory({ not: "a list" }), [])
    assert.equal(unpackHistory(Array.from({ length: 30 }, (_, i) => ({ contestId: i, index: "A", name: "x" }))).length, HISTORY_COUNT)
})

test("a round read back from storage holds only keys", () => {
    assert.deepEqual([...unpackRound(["1|A", 7, "2|B"])], ["1|A", "2|B"])
    assert.deepEqual([...unpackRound("1|A")], [])
    assert.deepEqual([...unpackRound(null)], [])
})

test("a pick is uniform over the list and never out of range", () => {
    const list = ["a", "b", "c", "d"]
    assert.equal(pickOne(list, () => 0), "a")
    assert.equal(pickOne(list, () => 0.999999), "d")
    assert.equal(pickOne([], () => 0.5), undefined)
    const counts = new Map()
    let seed = 7
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    for (let i = 0; i < 40000; i++) {
        const value = pickOne(list, random)
        counts.set(value, (counts.get(value) ?? 0) + 1)
    }
    for (const value of list) assert.ok(Math.abs(counts.get(value) - 10000) < 500, `${value}: ${counts.get(value)}`)
})

test("a call that never answers is cut off and recognised as a timeout", async () => {
    // A stand-in for fetch that honours the signal and otherwise hangs.
    const hang = (url, { signal }) => new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason))
    })
    // Node does not keep the process alive for AbortSignal.timeout() alone.
    const keepAlive = setTimeout(() => {}, 1000)
    await assert.rejects(hang("x", { signal: AbortSignal.timeout(20) }), isTimeout)
    clearTimeout(keepAlive)
    assert.equal(isTimeout(new TypeError("Failed to fetch")), false)
    assert.equal(isTimeout(undefined), false)
})

test("summaries not used for a month, and all but the newest twenty, are pruned", () => {
    const day = 24 * 60 * 60 * 1000
    const now = Date.UTC(2026, 9, 19)
    const entries = [
        { key: "fresh", savedAt: now - day },
        { key: "old", savedAt: now - 31 * day },
        { key: "edge", savedAt: now - 30 * day },
        { key: "unstamped", savedAt: 0 },
    ]
    assert.deepEqual(staleSummaries(entries, now, { maxAge: 30 * day, maxCount: 20 }).map((e) => e.key),
        ["old", "unstamped"], "a month exactly is still kept")

    const many = Array.from({ length: 23 }, (_, i) => ({ key: `h${i}`, savedAt: now - i * 1000 }))
    const dropped = staleSummaries(many, now, { maxAge: 30 * day, maxCount: 20 }).map((e) => e.key)
    assert.deepEqual(dropped, ["h20", "h21", "h22"], "the three least recently saved go")
    assert.deepEqual(staleSummaries([], now, { maxAge: day, maxCount: 20 }), [])
})

test("a summary older than a month is pruned once, however many of them there are", () => {
    const day = 24 * 60 * 60 * 1000
    const now = Date.UTC(2026, 9, 19)
    const old = Array.from({ length: 25 }, (_, i) => ({ key: `old${i}`, savedAt: now - 31 * day - i }))
    const pruned = staleSummaries(old, now, { maxAge: 30 * day, maxCount: 20 }).map((e) => e.key)
    assert.equal(pruned.length, 25)
    assert.equal(new Set(pruned).size, 25)
})

test("a copy is stale past its age, and also when it is dated well ahead of the clock", () => {
    const minute = 60 * 1000
    const now = Date.UTC(2026, 9, 19)
    assert.equal(isStale(now - 10 * minute, now, 10 * minute), false, "exactly its age is still fresh")
    assert.equal(isStale(now - 10 * minute - 1, now, 10 * minute), true)
    assert.equal(isStale(now + 30 * 1000, now, 10 * minute), false, "a clock set back a little is not a reason to fetch")
    assert.equal(isStale(now + 2 * minute, now, 10 * minute), true, "stamped by a clock that was ahead")
})

test("a summary stamped in the future is pruned like an old one", () => {
    const day = 24 * 60 * 60 * 1000
    const now = Date.UTC(2026, 9, 19)
    const entries = [{ key: "fresh", savedAt: now - day }, { key: "ahead", savedAt: now + 400 * day }]
    assert.deepEqual(staleSummaries(entries, now, { maxAge: 30 * day, maxCount: 20 }).map((e) => e.key), ["ahead"])
})

// A stand-in for fetch whose body arrives in `parts`, `gap` milliseconds apart,
// and fails as a real body does when the signal aborts.
const trickle = (parts, gap) => (url, { signal }) => {
    let timer = 0
    const body = new ReadableStream({
        start(controller) {
            let next = 0
            const send = () => {
                if (next === parts.length) return controller.close()
                timer = setTimeout(() => {
                    controller.enqueue(new TextEncoder().encode(parts[next++]))
                    send()
                }, gap)
            }
            signal.addEventListener("abort", () => {
                clearTimeout(timer)
                controller.error(signal.reason)
            })
            send()
        },
    })
    return Promise.resolve(new Response(body, { status: 200 }))
}

test("a slow download is kept, a stalled one is cut off", { timeout: 5000 }, async (t) => {
    // The timers run on a clock the test moves by hand, so how late a timer fires on a busy machine
    // does not decide whether the download is cut off.
    t.mock.timers.enable({ apis: ["setTimeout"] })
    const flush = () => new Promise((resolve) => setImmediate(resolve))
    const parts = Array.from({ length: 12 }, (_, i) => {
        if (i === 0) return '{"status":"OK","result":['
        if (i === 10) return "1"
        return i === 11 ? "]}" : "1,"
    })
    // Twelve chunks 30 ms apart take 360 ms in all, longer than the 200 ms limit, yet nothing goes quiet for that long.
    const download = fetchJson("x", { idleMs: 200, fetchFn: trickle(parts, 30) })
    for (let i = 0; i < parts.length; i++) {
        t.mock.timers.tick(30)
        await flush()
    }
    const { response, json } = await download
    assert.equal(response.status, 200)
    assert.equal(json.result.length, 10)

    const stalled = assert.rejects(
        fetchJson("x", { idleMs: 40, fetchFn: trickle(['{"status":"OK"', "}"], 400) }),
        isTimeout,
    )
    t.mock.timers.tick(40)
    await stalled
})

test("a call silent for thirty seconds is cut off when no limit is given", { timeout: 5000 }, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] })
    let signal
    const fetchFn = (url, options) => {
        signal = options.signal
        return new Promise((resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason)))
    }
    const cut = assert.rejects(fetchJson("x", { fetchFn }), isTimeout)
    t.mock.timers.tick(29999)
    assert.equal(signal.aborted, false)
    t.mock.timers.tick(1)
    await cut
})

test("a call that has finished is not cut off when its limit would have passed", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] })
    let signal
    const fetchFn = async (url, options) => {
        signal = options.signal
        return new Response('{"status":"OK","result":[]}', { status: 200 })
    }
    await fetchJson("x", { idleMs: 40, fetchFn })
    t.mock.timers.tick(40)
    assert.equal(signal.aborted, false)
})

test("an error answer keeps its status and comment, and an HTML page parses as nothing", async () => {
    const limited = async () => new Response('{"status":"FAILED","comment":"Call limit exceeded"}', { status: 503 })
    const { response, json } = await fetchJson("x", { fetchFn: limited })
    assert.equal(response.status, 503)
    assert.equal(json.comment, "Call limit exceeded")
    const html = async () => new Response("<html>down</html>", { status: 502 })
    assert.equal((await fetchJson("x", { fetchFn: html })).json, null)
})

test("a call answered with the rate limit or a busy server is made once more, when the caller wants it to be", async () => {
    const answers = (...list) => {
        const calls = []
        const fetchFn = async () => {
            calls.push(1)
            return list.shift()
        }
        return { fetchFn, calls }
    }
    const limited = () => new Response('{"status":"FAILED","comment":"Call limit exceeded"}', { status: 503 })
    const ok = () => new Response('{"status":"OK","result":[]}', { status: 200 })
    let paused = 0
    const again = async () => {
        paused += 1
        return true
    }

    const first = answers(limited(), ok())
    const result = await fetchApi("x", { fetchFn: first.fetchFn, again })
    assert.equal(result.json.status, "OK")
    assert.equal(first.calls.length, 2)
    assert.equal(paused, 1)

    // A gateway error under load passes too.
    const busy = answers(new Response("<html>busy</html>", { status: 504 }), ok())
    assert.equal((await fetchApi("x", { fetchFn: busy.fetchFn, again })).response.status, 200)

    // Only once: a second refusal is the answer.
    const stuck = answers(limited(), limited(), ok())
    assert.equal((await fetchApi("x", { fetchFn: stuck.fetchFn, again })).response.status, 503)
    assert.equal(stuck.calls.length, 2)

    // An answer that will not change is not asked for again.
    const missing = answers(new Response('{"status":"FAILED","comment":"handle: User with handle x not found"}', { status: 400 }))
    assert.equal((await fetchApi("x", { fetchFn: missing.fetchFn, again })).response.status, 400)
    assert.equal(missing.calls.length, 1)

    // Without a way to wait, the first answer stands.
    const alone = answers(limited(), ok())
    assert.equal((await fetchApi("x", { fetchFn: alone.fetchFn })).response.status, 503)
    assert.equal(alone.calls.length, 1)
})

test("a 429 is made once more even when its answer carries no comment", async () => {
    let calls = 0
    const fetchFn = async () => {
        calls += 1
        return calls === 1 ? new Response("", { status: 429 }) : new Response('{"status":"OK","result":[]}', { status: 200 })
    }
    const again = async () => true
    assert.equal((await fetchApi("x", { fetchFn, again })).response.status, 200)
    assert.equal(calls, 2)
})

const DAY = 24 * 60 * 60
const NOW = 1_700_000_000
// A submission made `ageDays` before NOW, newest first as user.status lists them.
const aged = (id, ageDays, contestId, index, verdict, extra = {}) => ({
    id,
    verdict,
    creationTimeSeconds: NOW - Math.round(ageDays * DAY),
    problem: { contestId, index, name: extra.name ?? `${contestId}${index}`, rating: 1500 },
    author: extra.author,
})

test("newer submissions fold into a saved state the same as a whole history reads", () => {
    const history = [
        aged(9, 0, 1972, "D1", "WRONG_ANSWER", { name: "Shared", author: { participantType: "VIRTUAL", startTimeSeconds: 1720000000 } }),
        aged(8, 0, 1950, "B1", "OK", { name: "Shared", author: { participantType: "PRACTICE", startTimeSeconds: 1714487700 } }),
        aged(7, 0, 5, "A", "OK"),
        aged(6, 0, 5, "A", "WRONG_ANSWER"),
        aged(5, 0, 6, "B", "TIME_LIMIT_EXCEEDED"),
        aged(4, 0, 100093, "E", "OK"),
        aged(3, 0, 6, "B", "OK"),
        aged(2, 0, 7, "C", "WRONG_ANSWER", { author: { participantType: "CONTESTANT", startTimeSeconds: 1000 } }),
        aged(1, 0, 7, "C", "WRONG_ANSWER", { author: { participantType: "PRACTICE", startTimeSeconds: 1000 } }),
    ]
    // The order the keys are listed in does not matter, what is in them does.
    const ordered = ({ solved, tried, names, triedNames }) => JSON.stringify({
        solved: [...solved].sort(), tried: [...tried].sort(), names: names.map(String).sort(), triedNames: triedNames.map(String).sort(),
    })
    const whole = summarizeSubmissions(history)
    for (let cut = 0; cut <= history.length; cut += 1) {
        // The saved state goes through JSON, as it does in storage.
        const saved = JSON.parse(JSON.stringify(foldSubmissions(emptyState(), history.slice(cut))))
        assert.equal(ordered(summarizeState(foldSubmissions(saved, history.slice(0, cut)))), ordered(whole), `split after ${cut}`)
    }
})

test("a refresh from the newest submissions gives the summary a full read gives", () => {
    const first = advance(emptyDigest(NOW), [aged(3, 40, 10, "A", "WRONG_ANSWER"), aged(2, 41, 20, "B", "OK"), aged(1, 42, 30, "C", "OK")], NOW)
    assert.deepEqual(first.summary.solved, ["20|B", "30|C"])
    assert.deepEqual(first.summary.tried, ["10|A"])
    const later = NOW + 2 * DAY
    const newest = [
        { ...aged(5, 0, 10, "A", "OK"), creationTimeSeconds: later - 100 },
        { ...aged(4, 0, 40, "D", "WRONG_ANSWER"), creationTimeSeconds: later - 9000 },
    ]
    const second = advance(first.digest, newest, later)
    assert.deepEqual(second.summary.solved.sort(), ["10|A", "20|B", "30|C"])
    assert.deepEqual(second.summary.tried, ["40|D"], "a problem solved since is no longer tried")
    assert.equal(second.digest.count, 3)
    assert.equal(second.digest.cutoff, later - SETTLE_SECONDS)
})

test("a submission still inside the settling window is read again on the next refresh", () => {
    const hour = 3600
    const accepted = { ...aged(2, 0, 10, "A", "OK"), creationTimeSeconds: NOW - hour }
    const first = advance(emptyDigest(NOW), [accepted], NOW)
    assert.deepEqual(first.summary.solved, ["10|A"])
    // The system tests failed it afterwards.
    const second = advance(first.digest, [{ ...accepted, verdict: "WRONG_ANSWER" }], NOW + hour)
    assert.deepEqual(second.summary.solved, [])
    assert.deepEqual(second.summary.tried, ["10|A"])
    assert.equal(second.digest.count, 0)
})

test("a submission at the digest's cutoff is already in it and is not counted twice", () => {
    const digest = { ...emptyDigest(NOW), cutoff: NOW - 10 * DAY, count: 1 }
    const atCutoff = aged(3, 10, 12, "B", "OK")
    assert.equal(advance(digest, [atCutoff], NOW).digest.count, 1)
})

test("adding submissions keeps the day a digest was read from scratch, so it is still rebuilt in three days", () => {
    const built = emptyDigest(NOW - 2 * DAY)
    const { digest } = advance(built, [aged(1, 3, 12, "B", "OK")], NOW)
    assert.equal(digest.builtAt, NOW - 2 * DAY)
    assert.equal(isUsableDigest(digest, NOW + DAY), true)
    assert.equal(isUsableDigest(digest, NOW + DAY + 3600), false)
})

test("the newest submissions reach a saved history when they go back past its cutoff or are all there is", () => {
    const digest = { ...emptyDigest(NOW), cutoff: NOW - 10 * DAY }
    const at = (ageDays) => ({ creationTimeSeconds: NOW - ageDays * DAY })
    assert.equal(reachesDigest(digest, [at(1), at(11)], 2), true)
    assert.equal(reachesDigest(digest, [at(1), at(2)], 2), false)
    assert.equal(reachesDigest(digest, [at(1), at(2)], NEWEST_COUNT), true)
    assert.equal(isUsableDigest(digest, NOW + 2 * DAY), true)
    assert.equal(isUsableDigest(digest, NOW + 4 * DAY), false)
    assert.equal(isUsableDigest(null, NOW), false)
})

test("a submission made exactly at the cutoff reaches the saved history", () => {
    const digest = { ...emptyDigest(NOW), cutoff: NOW - 10 * DAY }
    assert.equal(reachesDigest(digest, [{ creationTimeSeconds: NOW - 1 }, { creationTimeSeconds: NOW - 10 * DAY }], 2), true)
    assert.equal(reachesDigest(digest, [{ creationTimeSeconds: NOW - 1 }, { creationTimeSeconds: NOW - 10 * DAY + 1 }], 2), false)
})

test("a draw emptied only by the handles' skips is told apart from one the settings leave empty", () => {
    const problems = [
        { contestId: 1, index: "A", name: "A", rating: 800, tags: [] },
        { contestId: 2, index: "A", name: "B", rating: 900, tags: [] },
    ]
    const skip = () => true
    assert.equal(emptiedBySkips(problems, { min: 800, max: 900, skip }), true)
    assert.equal(emptiedBySkips(problems, { min: 1000, max: 1200, skip }), false, "the settings match nothing")
    assert.equal(emptiedBySkips(problems, { min: 800, max: 900 }), false, "nothing is skipped")
    assert.equal(emptiedBySkips(problems, { min: 800, max: 900, skip: () => false }), false)
})

test("a problem's link is its page in the problemset", () => {
    assert.equal(problemUrl({ contestId: 1520, index: "F2" }), "https://codeforces.com/problemset/problem/1520/F2")
    assert.equal(problemUrl({ contestId: 4, index: "A" }), "https://codeforces.com/problemset/problem/4/A")
})

test("a digest stamped well ahead of the clock is read from scratch, one stamped a little ahead is kept", () => {
    assert.equal(isUsableDigest(emptyDigest(NOW + 400 * DAY), NOW), false)
    assert.equal(isUsableDigest(emptyDigest(NOW + 30), NOW), true)
})
