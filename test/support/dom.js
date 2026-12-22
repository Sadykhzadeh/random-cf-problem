// A small page for the tests: index.html read into a tree of elements that keep
// their fields, take events that bubble, and hold the focus the way a browser
// does. Only what script.js and the practice panel use is here.

import { read } from "./walk.js"

const VOID = new Set(["meta", "link", "input", "br", "hr", "img"])

// tag, #id, .class, [attr], [attr="value"] and :checked, alone or joined, with a
// descendant space between and commas for a list.
const matchesPart = (element, part) => {
    const tokens = part.match(/^[\w-]+|#[\w-]+|\.[\w-]+|\[[^\]]+\]|:checked/g) ?? []
    if (tokens.join("") !== part) throw new Error(`selector not supported by the test page: ${part}`)
    return tokens.every((token) => {
        if (token[0] === "#") return element.id === token.slice(1)
        if (token[0] === ".") return element.className.split(/\s+/).includes(token.slice(1))
        if (token === ":checked") return element.checked
        if (token[0] === "[") {
            const [, name, value] = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(token)
            return element.getAttribute(name) !== null && (value === undefined || element.getAttribute(name) === value)
        }
        return element.tagName === token.toUpperCase()
    })
}

const matches = (element, selector) => selector.split(",").some((one) => {
    const parts = one.trim().split(/\s+/)
    if (!matchesPart(element, parts.pop())) return false
    let above = element.parent
    while (parts.length && above) {
        if (matchesPart(above, parts[parts.length - 1])) parts.pop()
        above = above.parent
    }
    return !parts.length
})

class Element {
    constructor(page, tag) {
        // What links an element to the rest of the page is not enumerable: a failed
        // assertion prints both of its sides, and would print the whole page for each.
        const links = { page, nodes: [], parent: null, listeners: [] }
        for (const [name, value] of Object.entries(links)) Object.defineProperty(this, name, { value, writable: true })
        Object.assign(this, { tagName: tag.toUpperCase(), attributes: new Map(), style: {}, dataset: {} })
        Object.assign(this, { id: "", className: "", value: "", type: "", title: "", placeholder: "", href: "", files: [] })
        Object.assign(this, { hidden: false, disabled: false, checked: false, scrolledTo: 0 })
    }

    get children() { return this.nodes.filter((node) => node instanceof Element) }
    get isConnected() { return this === this.page.document.documentElement || Boolean(this.parent?.isConnected) }
    get textContent() { return this.nodes.map((node) => node instanceof Element ? node.textContent : node).join("") }
    set textContent(text) { this.replaceChildren(...(text === "" ? [] : [String(text)])) }

    // The value of a group of radio buttons, as form.elements.mode has it.
    get elements() {
        const named = (name) => this.querySelectorAll("input").filter((input) => input.getAttribute("name") === name)
        return new Proxy({}, {
            get: (_, name) => ({
                get value() { return named(name).find((input) => input.checked)?.value ?? "" },
                set value(value) { for (const input of named(name)) input.checked = input.value === value },
            }),
        })
    }

    append(...nodes) {
        for (const node of nodes) {
            if (node instanceof Element) {
                node.remove()
                node.parent = this
                this.nodes.push(node)
            } else this.nodes.push(String(node))
        }
    }

    replaceChildren(...nodes) {
        for (const child of this.children) child.parent = null
        this.nodes = []
        this.append(...nodes)
    }

    remove() {
        if (this.parent) this.parent.nodes = this.parent.nodes.filter((node) => node !== this)
        this.parent = null
    }

    setAttribute(name, value) {
        this.attributes.set(name, String(value))
        if (name === "class") this.className = value
        else if (name.startsWith("data-")) this.dataset[name.slice(5)] = value
        else if (["hidden", "disabled", "checked"].includes(name)) this[name] = true
        else if (["id", "value", "type", "title", "placeholder", "href"].includes(name)) this[name] = value
    }

    getAttribute(name) { return this.attributes.get(name) ?? null }

    querySelectorAll(selector) {
        const found = []
        const visit = (element) => {
            for (const child of element.children) {
                if (matches(child, selector)) found.push(child)
                visit(child)
            }
        }
        visit(this)
        return found
    }

    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null }

    addEventListener(type, listener, { once = false } = {}) { this.listeners.push({ type, listener, once }) }

    // Sends an event through this element and up to the document. Returns the event.
    fire(type, init = {}) {
        const event = { type, target: this, defaultPrevented: false, preventDefault() { event.defaultPrevented = true }, ...init }
        const path = [this]
        while (path.at(-1).parent) path.push(path.at(-1).parent)
        for (const element of [...path, this.page.document]) {
            for (const entry of element.listeners.filter((one) => one.type === type)) {
                if (entry.once) element.listeners.splice(element.listeners.indexOf(entry), 1)
                entry.listener(event)
            }
        }
        return event
    }

    // A click does what the element does: ticks a box, submits the form of a
    // submit button. A disabled control takes no clicks.
    click() {
        if (this.disabled) return
        if (this.type === "checkbox") this.checked = !this.checked
        if (this.fire("click").defaultPrevented) return
        if (this.type === "checkbox") {
            this.fire("input")
            this.fire("change")
        }
        if (this.tagName === "BUTTON" && this.type === "submit") {
            let form = this.parent
            while (form && form.tagName !== "FORM") form = form.parent
            form?.requestSubmit()
        }
    }

    requestSubmit() { this.fire("submit") }

    // Types a value into a field and leaves it.
    enter(value) {
        this.focus()
        this.value = value
        this.fire("input")
        this.fire("change")
    }

    get focusable() {
        for (let at = this; at; at = at.parent) if (at.hidden || at.disabled) return false
        return this.isConnected
    }

    focus() {
        if (!this.focusable) return
        this.page.focused = this
        this.fire("focusin")
    }

    select() { this.focus() }
    getBoundingClientRect() { return this.rect ?? { top: 0, bottom: 0 } }
    scrollIntoView() { this.scrolledTo += 1 }
}

// Reads the page's markup. It is written by hand and well formed, so a tag is
// closed by its own closing tag and nothing else.
const parseInto = (page, root, html) => {
    let at = root
    const markup = html.replace(/<!--[\s\S]*?-->|<!DOCTYPE[^>]*>/gi, "")
    for (const [, closing, tag, attributes, text] of markup.matchAll(/<(\/?)([a-z][\w-]*)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*>|([^<]+)/gi)) {
        if (text !== undefined) {
            if (text.trim()) at.append(text)
        } else if (closing) {
            at = at.parent ?? root
        } else {
            const element = tag === "html" ? root : new Element(page, tag)
            for (const [, name, value = ""] of attributes.matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) element.setAttribute(name, value)
            if (element !== root) at.append(element)
            if (!VOID.has(tag)) at = element
        }
    }
    for (const select of root.querySelectorAll("select")) select.value = select.querySelector("option").value
}

// The document of index.html. `document.activeElement` is the body when the
// element that had the focus is gone, hidden or disabled, as in a browser.
export const openDocument = () => {
    const page = { focused: null, document: null }
    const document = new Element(page, "#document")
    page.document = document
    Object.defineProperty(document, "documentElement", { value: new Element(page, "html") })
    parseInto(page, document.documentElement, read("index.html"))
    Object.defineProperty(document, "body", { value: document.documentElement.querySelector("body") })
    document.title = document.documentElement.querySelector("title").textContent
    document.getElementById = (id) => document.documentElement.querySelector(`#${id}`)
    document.querySelector = (selector) => document.documentElement.querySelector(selector)
    document.querySelectorAll = (selector) => document.documentElement.querySelectorAll(selector)
    document.createElement = (tag) => new Element(page, tag)
    document.execCommand = () => false
    Object.defineProperty(document, "activeElement", { get: () => page.focused?.focusable ? page.focused : document.body })
    return document
}
