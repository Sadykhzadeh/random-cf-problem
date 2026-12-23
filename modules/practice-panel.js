// The practice set on the page: built, listed, ticked, copied. Loaded the first
// time the practice section is touched or the address names a set, so a visit
// that does not use it does not download it. `host` is the page's own functions
// and strings (see script.js), passed in so this file can stay off the page's
// critical path.

import {
    MAX_SET,
    acceptedOf,
    buildFlat,
    buildLadder,
    clockText,
    decodeSet,
    doneOf,
    encodeSet,
    followSession,
    idKey,
    mergeTicks,
    mergeProgress,
    newSession,
    KEPT_SETS,
    PROGRESS_MAX_BYTES,
    adoptPause,
    pauseTime,
    progressText,
    pickSession,
    resumeTime,
    storesSession,
    replacementOf,
    timeLeft,
    resolveSet,
    SESSION_MAX_MINUTES,
    sessionLength,
    setMarkdown,
    ticksOf,
    unpackProgress,
    unpackRecentSets,
    unpackTicks,
    unseenOf,
    moveTicks,
    withRecentSet,
    withTicks,
} from "./practice.js"
import { matchingProblems, parseHandles } from "./problems.js"
import { countText, fill } from "./i18n.js"
import { canShare, share, sharePayload } from "./ui.js"
import { practiceMessages } from "./practice-strings.js"

const byId = (id) => document.getElementById(id)

const TICKS_KEY = "random-cf-problem:ticks"
const SESSION_KEY = "random-cf-problem:session"
const RECENT_SETS_KEY = "random-cf-problem:sets"

// What the practice set remembers, in localStorage: the ticks of every set, the
// one timed session, kept with the time it has spent so it survives a reload,
// and the addresses of the sets built or opened lately. Where the browser keeps
// nothing, because storage is blocked or full, it is remembered for this visit
// instead, so a set still works until the page is closed. A write says whether
// it will outlast the visit.
const openStore = () => {
    const unsaved = new Map()
    const read = (key) => {
        if (unsaved.has(key)) return unsaved.get(key)
        try {
            return JSON.parse(localStorage.getItem(key))
        } catch {
            return null
        }
    }
    const write = (key, value) => {
        try {
            if (value === null) localStorage.removeItem(key)
            else localStorage.setItem(key, JSON.stringify(value))
            unsaved.delete(key)
            return true
        } catch {
            unsaved.set(key, value)
            return false
        }
    }
    return {
        readTicks: () => unpackTicks(read(TICKS_KEY)),
        writeTicks: (entries) => write(TICKS_KEY, entries),
        readSession: () => read(SESSION_KEY),
        writeSession: (session) => write(SESSION_KEY, session),
        readRecentSets: () => unpackRecentSets(read(RECENT_SETS_KEY)),
        writeRecentSets: (keys) => write(RECENT_SETS_KEY, keys),
    }
}

const ratingField = (id, fallback) => {
    const raw = byId(id).value
    const value = raw === "" ? fallback : Number(raw)
    return Number.isFinite(value) ? Math.min(3800, Math.max(0, value)) : fallback
}

// Puts new rows in a list. A row is made anew whenever something it shows
// arrives, so the link, box or button that has the focus gets it back on the
// new row of the same `data-key`.
const relist = (list, rows) => {
    const controls = () => [...list.children].flatMap((row) =>
        [...row.querySelectorAll("a, input, button")].map((control, place) => ({ control, id: `${row.dataset.key} ${place}` })))
    const held = controls().find(({ control }) => control === document.activeElement)
    list.replaceChildren(...rows)
    if (held) controls().find(({ id }) => id === held.id)?.control.focus()
}

export const mountPractice = (host) => {
    const { text } = host
    const messages = practiceMessages[host.lang] ?? practiceMessages.en
    const { readTicks, writeTicks, readSession, writeSession, readRecentSets, writeRecentSets } = openStore()
    const everyTick = () => readTicks().flatMap((entry) => entry.done)
    let setIds = decodeSet(host.initialSet)
    // A link whose set has no problem that can be read says so, until a set is
    // built or opened.
    const unreadable = host.initialSet && !setIds.length ? messages.setUnreadable : ""
    let setFound = []
    let done = []
    // The timer shows the session of the set on screen, and runs only while
    // there is one; `stopTimer` stops the one running.
    let stopTimer = null
    let timedKey = null
    let activeSession = null

    // The set's key in the ticks is its address form, so the same set has
    // the same ticks however it was opened.
    const remember = (next) => {
        done = next
        writeTicks(withTicks(readTicks(), encodeSet(setIds), done, Date.now()))
        showRecentSets()
    }

    // The sets built or opened lately, each with how many of its problems are
    // done. Open puts the set back on the page, with its ticks and timer.
    const recentBox = document.createElement("section")
    const recentHeading = document.createElement("h3")
    const recentItems = document.createElement("ol")
    recentHeading.textContent = messages.recentSets
    recentBox.append(recentHeading, recentItems)
    byId("practice").append(recentBox)

    // The set is kept at the front of the recent sets when it is built or
    // opened; `replaces` is the address the set has moved away from.
    const keepSet = (key, replaces) => writeRecentSets(withRecentSet(readRecentSets(), key, replaces))

    // The progress is kept in this browser only, so it can be saved to a file
    // and loaded in another browser.
    const progressLine = document.createElement("p")
    const saveProgress = document.createElement("button")
    saveProgress.type = "button"
    saveProgress.textContent = messages.saveProgress
    const loadProgress = document.createElement("button")
    loadProgress.type = "button"
    loadProgress.textContent = messages.loadProgress
    const progressFile = document.createElement("input")
    progressFile.type = "file"
    progressFile.accept = "application/json,.json"
    progressFile.hidden = true
    progressLine.append(saveProgress, " ", loadProgress, progressFile)
    byId("practice").append(progressLine)

    saveProgress.addEventListener("click", () => {
        const url = URL.createObjectURL(new Blob([progressText(readTicks(), readRecentSets())], { type: "application/json" }))
        const link = document.createElement("a")
        link.href = url
        link.download = "random-cf-problem-practice.json"
        link.click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
    })

    loadProgress.addEventListener("click", () => progressFile.click())

    progressFile.addEventListener("change", async () => {
        const file = progressFile.files[0]
        progressFile.value = ""
        if (!file) return
        const incoming = file.size > PROGRESS_MAX_BYTES ? null : unpackProgress(await file.text().catch(() => ""))
        if (!incoming) {
            byId("setStatus").textContent = messages.progressBad
            return
        }
        const merged = mergeProgress({ ticks: readTicks(), sets: readRecentSets() }, incoming)
        const saved = [writeTicks(merged.ticks), writeRecentSets(merged.sets)].every(Boolean)
        const note = !saved ? messages.progressNotSaved
            : merged.left
                ? fill(countText(messages, "progressLeft", merged.left, host.lang), { count: KEPT_SETS, left: merged.left })
                : messages.progressLoaded
        render(note)
    })

    function showRecentSets() {
        const keys = readRecentSets()
        recentBox.hidden = !keys.length
        relist(recentItems, keys.map((key) => {
            const ids = decodeSet(key)
            const ticked = doneOf(ids, ticksOf(readTicks(), key)).length
            const open = document.createElement("button")
            open.type = "button"
            open.textContent = messages.openSet
            open.setAttribute("aria-label", fill(messages.openSetBox, { ids: key }))
            open.addEventListener("click", () => openRecent(key))
            const item = document.createElement("li")
            item.dataset.key = key
            item.append(key, " ", fill(messages.progress, { done: ticked, total: ids.length }), " ", open)
            return item
        }))
    }

    function openRecent(key) {
        setIds = decodeSet(key)
        keepSet(key)
        host.setChanged(encodeSet(setIds))
        render()
        recentItems.querySelector("button")?.focus()
    }

    // The check is offered only with handles to check, and the timer only with
    // a limit to time by.
    function showControls() {
        byId("checkSubmissions").hidden = !setFound.length || !parseHandles(host.handles()).handles.length
        byId("startSession").hidden = byId("setLimit").value.trim() === ""
        byId("shareSet").hidden = !setFound.length || !canShare(navigator)
        byId("sessionLine").hidden = !setFound.length
    }

    const notice = { five: "fiveLeft", one: "oneLeft", end: "timeUp" }

    // The tab's title carries the time left while a session runs, so it can be
    // read from another tab. The page's own title comes back when none runs.
    const pageTitle = document.title
    const showTitle = (clock) => { document.title = clock ? `${clock} · ${pageTitle}` : pageTitle }

    const clockLine = (left, paused) => fill(messages[paused ? "pausedClock" : "timeLeft"], { clock: clockText(left) })

    // The button stops the clock of the session on screen and starts it again;
    // it is there only while a session is.
    const pauseButton = document.createElement("button")
    pauseButton.type = "button"
    pauseButton.hidden = true
    pauseButton.addEventListener("click", () => {
        const session = activeSession
        if (!session) return
        adoptPause(session, readSession(), Date.now())
        if (session.paused) resumeTime(session, Date.now())
        else pauseTime(session, Date.now())
        if (storesSession(readSession(), session)) writeSession(session)
        byId("sessionClock").textContent = clockLine(timeLeft(session), session.paused)
        byId("sessionStatus").textContent = messages[session.paused ? "timerPaused" : "timerResumed"]
        showPause()
    })
    byId("sessionLine").append(" ", pauseButton)

    function showPause() {
        const focused = document.activeElement === pauseButton
        pauseButton.hidden = !activeSession || timeLeft(activeSession) === 0
        // The time ran out under the focus: the next thing to press is beside it.
        if (focused && pauseButton.hidden) byId("startSession").focus()
        pauseButton.textContent = messages[activeSession?.paused ? "resumeTimer" : "pauseTimer"]
    }

    function follow(session) {
        stopTimer?.()
        timedKey = session.key
        activeSession = session
        stopTimer = followSession(session, {
            now: Date.now,
            schedule: (fn, ms) => setInterval(fn, ms),
            unschedule: clearInterval,
            // The clock is not a live region: it changes every second. Only the
            // moments that are reached are read out, once each.
            // Another tab may have paused or resumed the same session since the
            // last tick, so its pause is taken over before the clock is shown.
            show: () => {
                adoptPause(session, readSession(), Date.now())
                const left = timeLeft(session)
                byId("sessionClock").textContent = clockLine(left, session.paused)
                showTitle(left > 0 ? clockText(left) : "")
                // A pause taken over from another tab also swaps the button's
                // label, so it keeps saying what it does.
                showPause()
                if (storesSession(readSession(), session)) writeSession(session)
            },
            announce: (mark) => {
                byId("sessionStatus").textContent = messages[notice[mark]]
                if (storesSession(readSession(), session)) writeSession(session)
                showPause()
            },
        })
        writeSession(session)
        showPause()
    }

    // The session of the set on screen goes on where it was, if it has not
    // been dropped; a session for another set is forgotten. With no set on
    // screen, as when the page is opened without one, it is left for its own.
    function resumeSession() {
        const key = encodeSet(setIds)
        const stored = readSession()
        const session = pickSession(stored, key, Date.now())
        if (!session) {
            stopTimer?.()
            stopTimer = null
            timedKey = null
            activeSession = null
            byId("sessionClock").textContent = ""
            showTitle("")
            showPause()
            if (stored && setIds.length) writeSession(null)
            return
        }
        if (timedKey !== key) follow(session)
    }

    function showProgress() {
        const ticked = doneOf(setFound, done).length
        byId("setProgress").textContent = setFound.length
            ? fill(messages.progress, { done: ticked, total: setFound.length })
            : ""
        untickAll.hidden = !ticked
    }

    // Another tab's ticks are taken over as it makes them; otherwise the next
    // tick here would write this tab's older ones over them.
    window.addEventListener("storage", ({ key }) => {
        if (key !== TICKS_KEY && key !== RECENT_SETS_KEY) return
        done = ticksOf(readTicks(), encodeSet(setIds))
        setFound.forEach((problem, row) => {
            byId("setList").children[row].querySelector("input").checked = done.includes(idKey(problem))
        })
        showProgress()
        showRecentSets()
    })

    // The set on screen, with what it says about itself: its size, unless a
    // note replaces that, and how many of its problems the list no longer has.
    function render(note) {
        const list = host.problems()
        const { found, missing } = list ? resolveSet(list, setIds) : { found: [], missing: [] }
        setFound = found
        done = ticksOf(readTicks(), encodeSet(setIds))
        relist(byId("setList"), found.map((problem) => {
            const item = document.createElement("li")
            item.dataset.key = idKey(problem)
            const label = `${idKey(problem)}. ${problem.name}`
            const box = document.createElement("input")
            box.type = "checkbox"
            box.checked = done.includes(idKey(problem))
            box.setAttribute("aria-label", fill(messages.doneBox, { name: label }))
            box.addEventListener("change", () => {
                remember(box.checked
                    ? mergeTicks(done, [idKey(problem)])
                    : done.filter((key) => key !== idKey(problem)))
                showProgress()
            })
            const swap = document.createElement("button")
            swap.type = "button"
            swap.textContent = messages.replace
            swap.setAttribute("aria-label", fill(messages.replaceBox, { name: label }))
            swap.addEventListener("click", () => swapOut(problem, swap))
            item.append(box, " ", host.problemLink(problem), " ", host.ratingBadge(problem), " ", swap)
            return item
        }))
        byId("setActions").hidden = !found.length
        showRecentSets()
        showControls()
        resumeSession()
        const headline = note ?? (found.length ? fill(countText(messages, "setCountText", found.length, host.lang), { count: found.length }) : setIds.length ? "" : unreadable)
        const lost = missing.length ? fill(countText(messages, "setMissing", missing.length, host.lang), { count: missing.length }) : ""
        byId("setStatus").textContent = [headline, lost].filter(Boolean).join(" ")
        showProgress()
    }

    async function build() {
        const count = Math.min(MAX_SET, Math.max(1, Math.floor(Number(byId("setCount").value)) || 5))
        const from = ratingField("setFrom", 800)
        const to = ratingField("setTo", 2000)
        if (from > to) {
            byId("setStatus").textContent = text.minAboveMax
            return
        }
        // Disabling the button drops the focus to the page, so it is put back.
        const focused = document.activeElement
        const button = byId("buildSet")
        button.disabled = true
        try {
            const all = await host.prepare((message) => { byId("setStatus").textContent = message })
            // The other settings of the form apply: topics, divisions, special
            // rounds and the handles' skips. Only the ends of the ladder are its own.
            const filter = { ...host.filter(), min: from, max: to }
            const flat = byId("setShape").value === "flat"
            const matching = matchingProblems(all, filter)
            const skipping = byId("skipSeen").checked
            const pool = skipping ? unseenOf(matching, { drawn: host.recent(), done: everyTick() }) : matching
            const picked = flat ? buildFlat(pool, count) : buildLadder(pool, count, from, to)
            if (picked.length) {
                setIds = picked
                keepSet(encodeSet(setIds))
                const short = picked.length < count
                    ? fill(countText(messages, flat ? "setShortFlat" : "setShort", picked.length, host.lang), { count: picked.length, wanted: count })
                    : undefined
                render(short)
            } else {
                setIds = []
                render(skipping && matching.length ? messages.allSeen : host.noneText(filter))
            }
            host.setChanged(encodeSet(setIds))
        } catch (error) {
            console.error(error)
            byId("setStatus").textContent = host.errorText(error)
        } finally {
            button.disabled = false
            if (document.activeElement === document.body) focused?.focus()
        }
    }

    // Puts another problem in the place of `problem`: the nearest rating the set
    // does not have, from the same settings as the set. The ticks and the timer
    // move to the set's new address with it.
    async function swapOut(problem, button) {
        const focused = document.activeElement === button
        button.disabled = true
        try {
            const all = await host.prepare((message) => { byId("setStatus").textContent = message })
            // Another set may have been opened, or this problem replaced, while
            // the lists loaded; then there is nothing left to replace.
            if (!setIds.some((id) => idKey(id) === idKey(problem))) return render()
            const filter = { ...host.filter(), min: ratingField("setFrom", 800), max: ratingField("setTo", 2000) }
            const matching = matchingProblems(all, filter)
            const pool = byId("skipSeen").checked ? unseenOf(matching, { drawn: host.recent(), done: everyTick() }) : matching
            const next = replacementOf(pool, setFound, problem)
            if (!next) {
                byId("setStatus").textContent = messages.noReplacement
                return
            }
            const oldKey = encodeSet(setIds)
            setIds = setIds.map((id) => idKey(id) === idKey(problem) ? next : id)
            writeTicks(moveTicks(readTicks(), oldKey, encodeSet(setIds), idKey(problem), Date.now()))
            const session = pickSession(readSession(), oldKey, Date.now())
            if (session) writeSession({ ...session, key: encodeSet(setIds) })
            host.setChanged(encodeSet(setIds))
            keepSet(encodeSet(setIds), oldKey)
            render(fill(messages.replaced, { from: idKey(problem), to: idKey(next) }))
            const row = setFound.findIndex((found) => idKey(found) === idKey(next))
            byId("setList").children[row]?.querySelector("button")?.focus()
        } catch (error) {
            console.error(error)
            byId("setStatus").textContent = host.errorText(error)
        } finally {
            // Nothing was replaced, so the button is still there; disabling it
            // dropped the focus to the page.
            button.disabled = false
            if (focused && document.activeElement === document.body) button.focus()
        }
    }

    // Clears every tick of the set, for doing it again. The button is there
    // only while some problem is ticked.
    const untickAll = document.createElement("button")
    untickAll.type = "button"
    untickAll.textContent = messages.untickAll
    untickAll.addEventListener("click", () => {
        if (!window.confirm(messages.untickConfirm)) return
        remember([])
        render()
        byId("setList").querySelector("input")?.focus()
    })
    byId("setActions").append(" ", untickAll)

    // What the handles have solved by now is read from Codeforces, and the
    // set's problems among them are ticked.
    byId("checkSubmissions").addEventListener("click", async () => {
        const button = byId("checkSubmissions")
        const focused = document.activeElement === button
        button.disabled = true
        byId("setStatus").textContent = fill(text.loadingHandles, { handles: parseHandles(host.handles()).handles.join(", ") })
        try {
            // Another set may have been opened while the handles were read, so
            // the set to tick is the one on screen once they are.
            const isSolved = await host.solvedByHandles()
            const accepted = acceptedOf(setFound, isSolved)
            remember(mergeTicks(done, accepted))
            render(fill(countText(messages, "checkedAccepted", accepted.length, host.lang), { count: accepted.length }))
        } catch (error) {
            console.error(error)
            byId("setStatus").textContent = host.errorText(error)
        } finally {
            button.disabled = false
            if (focused && document.activeElement === document.body) button.focus()
        }
    })

    byId("shareSet").addEventListener("click", () => {
        share(navigator, sharePayload(text.practiceHeading, host.setLink(encodeSet(setIds))))
    })

    byId("copySetMarkdown").addEventListener("click", async () => {
        if (!setFound.length) return
        byId("setStatus").textContent = await host.copyText(setMarkdown(setFound, done)) ? text.copied : text.copyListFailed
    })

    byId("copySetLink").addEventListener("click", async () => {
        byId("setStatus").textContent = await host.copyText(host.setLink(encodeSet(setIds))) ? text.copied : text.copyFailed
    })

    byId("startSession").addEventListener("click", () => {
        const minutes = sessionLength(byId("setLimit").value)
        if (minutes === null) {
            byId("setStatus").textContent = fill(messages.badLimit, { max: SESSION_MAX_MINUTES })
            return
        }
        const session = newSession(encodeSet(setIds), Date.now(), minutes)
        writeSession(session)
        byId("sessionStatus").textContent = fill(countText(messages, "timerStarted", minutes, host.lang), { minutes })
        follow(session)
    })

    if (setIds.length) keepSet(encodeSet(setIds))
    render()
    // A set opened from an address waits for the list as a build does, so a
    // list that cannot load is said here rather than leaving the set blank. What
    // else a draw waits for, the handles and the contest dates, the set does not
    // need: once the list is in, the line belongs to the set.
    if (setIds.length && !host.problems()) {
        const say = (message) => {
            if (!host.problems()) byId("setStatus").textContent = message
        }
        host.prepare(say).catch((error) => {
            console.error(error)
            say(host.errorText(error))
        })
    }
    return { build, render, showControls }
}
