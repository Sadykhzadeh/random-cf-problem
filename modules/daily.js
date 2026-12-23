import { matchingProblems, problemKey } from "./problems.js"

// The problem of the day: one pick from the filtered pool, the same for
// everyone on a UTC day given the same filters. The day seeds a small
// generator, so nothing is stored.

// The UTC date a time falls on, as YYYY-MM-DD.
export const dayKey = (now) => new Date(now).toISOString().slice(0, 10)

// FNV-1a over the text, for the generator's seed.
const seedOf = (text) => {
    let hash = 0x811c9dc5
    for (const char of text) {
        hash ^= char.codePointAt(0)
        hash = Math.imul(hash, 0x01000193)
    }
    return hash >>> 0
}

// mulberry32: a generator of numbers in [0, 1) from a 32-bit seed.
export const generator = (seed) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

// The day's problem from the pool, or undefined from an empty one. Each problem
// draws its own number for the day and the highest wins, so problems that one
// visitor's copy of the list has and another's lacks change the pick only when
// one of them is the winner. A position in the pool would move with every one:
// the list is kept for a day, and ratings and solve counts change during it.
export const dailyProblem = (pool, day) => {
    let highest = -1
    let picked
    for (const problem of pool) {
        const number = generator(seedOf(`${day}|${problemKey(problem)}`))()
        if (number > highest) {
            highest = number
            picked = problem
        }
    }
    return picked
}

// The streak after opening the day's problem on `day`: the number of UTC days
// in a row the visitor has opened it, ending on `day`. Opening it again on the
// same day changes nothing, and a day missed starts the count again at one.
// `stored` is what was kept last time, or anything else.
export const streakAfter = (stored, day) => {
    const last = typeof stored?.last === "string" ? stored.last : ""
    const count = Number.isInteger(stored?.count) && stored.count > 0 ? stored.count : 0
    if (last === day) return { last, count: count || 1 }
    // A stored day after this one means the clock has been set back. The
    // stored day stays as it is and the count holds until the clock reaches
    // that day again, however far back it was set; the next day in a row after
    // the stored one then adds to the count.
    if (last > day && /^\d{4}-\d{2}-\d{2}$/.test(last)) return { last, count: count || 1 }
    const yesterday = dayKey(Date.parse(`${day}T00:00:00Z`) - 86400000)
    return { last: day, count: last === yesterday && count ? count + 1 : 1 }
}

// The problem already shown as the problem of `day` for the same `settings`, or
// undefined. The settings' pool leaves out what the handles have solved, so
// solving the problem would otherwise put another in its place the same day.
export const keptPick = (stored, problems, day, settings) => {
    const pick = stored?.pick
    if (pick?.day !== day || pick.settings !== settings) return undefined
    return problems.find((problem) => problemKey(problem) === pick.key)
}

// The UTC day's first second, in seconds, as contest.list counts start times.
export const dayStartSeconds = (day) => Date.parse(`${day}T00:00:00Z`) / 1000

// The problems the day's pick is drawn from: those of contests that started
// before the day began, in contest and letter order. The order the list came
// in, and any contest that appears later in the day, change nothing; a problem
// whose contest is not in `starts` (contest start times by contest id) is left out.
export const dailyPool = (problems, starts, day) => {
    const from = dayStartSeconds(day)
    return problems
        .filter((problem) => starts.has(problem.contestId) && starts.get(problem.contestId) < from)
        .sort((a, b) => a.contestId - b.contestId || (a.index < b.index ? -1 : a.index > b.index ? 1 : 0))
}

// Shows the problem of the day through the page's own functions: `prepare`
// resolves the list, `kept` gives the problem already shown for a day, `starts`
// the contest start times, `filter` the settings, `none` says when nothing is
// left, and `show` puts the problem and its day on screen.
export const todaysProblem = async ({ prepare, kept = () => undefined, starts, filter, none, show }) => {
    const all = await prepare()
    const today = dayKey(Date.now())
    const again = kept(all, today)
    if (again) return show(again, today)
    const contests = await starts()
    const settings = filter()
    const day = dayKey(Date.now())
    const pool = dailyPool(matchingProblems(all, settings), contests, day)
    if (!pool.length) return none(settings)
    return show(dailyProblem(pool, day), day)
}
