
import * as crypto from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { stdin, stdout } from "node:process";
import { dirname, join } from "node:path";
import * as Gma from "./gma.js";
const T = {
    bg: 0xfff3f8,
    panel: 0xffe9f2,
    bar: 0xffcfe2,
    bar2: 0xffdbea,
    line: 0xf5bcd3,
    text: 0x5b3a55,
    dim: 0x9a7a90,
    faint: 0xbf9db3,
    accent: 0xf0509a,
    accent2: 0xa07bf0,
    ok: 0x2fb380,
    warn: 0xe89a1f,
    err: 0xe5486b,
    info: 0x5b9bf5,
    magenta: 0xc66bd6,
    orange: 0xf0885a,
    str: 0x2a9d8f,
    dark: 0xffffff,
    star: 0xffd34d,
};
const toneColor = (t) => t === "ok"
    ? T.ok
    : t === "warn"
        ? T.warn
        : t === "err"
            ? T.err
            : t === "info"
                ? T.info
                : t === "dim"
                    ? T.dim
                    : T.text;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function mix(a, b, t) {
    t = clamp(t, 0, 1);
    const r = Math.round(((a >> 16) & 255) * (1 - t) + ((b >> 16) & 255) * t);
    const g = Math.round(((a >> 8) & 255) * (1 - t) + ((b >> 8) & 255) * t);
    const bl = Math.round((a & 255) * (1 - t) + (b & 255) * t);
    return (r << 16) | (g << 8) | bl;
}
const truecolor = /truecolor|24bit/i.test(process.env.COLORTERM || "") ||
    /iterm|wezterm|vscode|ghostty|kitty/i.test(process.env.TERM_PROGRAM || "") ||
    /kitty|alacritty|wezterm|ghostty/i.test(process.env.TERM || "");
function to256(c) {
    const r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
    if (r === g && g === b) {
        if (r < 8)
            return 16;
        if (r > 248)
            return 231;
        return 232 + Math.round(((r - 8) / 247) * 24);
    }
    return (16 +
        36 * Math.round((r / 255) * 5) +
        6 * Math.round((g / 255) * 5) +
        Math.round((b / 255) * 5));
}
const SPIN = ["✿", "❀", "✾", "❁", "✾", "❀"];
const spin = () => SPIN[Math.floor(Date.now() / 120) % SPIN.length];
const BARS = "▁▂▃▄▅▆▇█";
const PETALS = ["✿", "❀", "♡", "✧", "❁", "♥", "·", "✦"];
const PETAL_COLORS = [T.accent, T.accent2, T.orange, T.info, T.magenta, T.ok];
const trunc = (s, n) => s.length <= n ? s : n <= 1 ? s.slice(0, n) : s.slice(0, n - 1) + "…";
function formatIdr(amount) {
    return "Rp " + new Intl.NumberFormat("id-ID").format(amount);
}
function formatMoney(money) {
    if (money.display_value)
        return money.display_value;
    const amount = money.value ?? money.amount ?? money.overall ?? 0;
    return money.currency ? `${money.currency} ${amount}` : formatIdr(amount);
}
function formatRawResponse(response) {
    return JSON.stringify(response, null, 2) || "Tidak ada isi respons.";
}
function uniqueBeneficiaryBanks(groups) {
    const seenBankCodes = new Set();
    return groups
        .flatMap((group) => group || [])
        .filter((bank) => {
        if (!bank.bank_code)
            return true;
        if (seenBankCodes.has(bank.bank_code))
            return false;
        seenBankCodes.add(bank.bank_code);
        return true;
    });
}
const inRect = (r, x, y) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
const attrBits = (s) => (s.b ? 1 : 0) |
    (s.d ? 2 : 0) |
    (s.i ? 4 : 0) |
    (s.u ? 8 : 0) |
    (s.inv ? 16 : 0);
class Screen {
    w = 0;
    h = 0;
    ch = [];
    fg = new Int32Array(0);
    bg = new Int32Array(0);
    at = new Uint8Array(0);
    pch = [];
    pfg = new Int32Array(0);
    pbg = new Int32Array(0);
    pat = new Uint8Array(0);
    clip = { x: 0, y: 0, w: 0, h: 0 };
    resize(w, h) {
        this.w = w;
        this.h = h;
        const n = w * h;
        this.ch = new Array(n).fill(" ");
        this.fg = new Int32Array(n).fill(T.text);
        this.bg = new Int32Array(n).fill(T.bg);
        this.at = new Uint8Array(n);
        this.pch = new Array(n).fill("\0");
        this.pfg = new Int32Array(n).fill(-1);
        this.pbg = new Int32Array(n).fill(-1);
        this.pat = new Uint8Array(n);
        this.clip = { x: 0, y: 0, w, h };
    }
    invalidate() {
        this.pch.fill("\0");
    }
    begin() {
        this.ch.fill(" ");
        this.fg.fill(T.text);
        this.bg.fill(T.bg);
        this.at.fill(0);
        this.clip = { x: 0, y: 0, w: this.w, h: this.h };
    }
    fill(r, bg, chr = " ", fg = T.text) {
        const c = this.clip;
        const x0 = Math.max(r.x, c.x), x1 = Math.min(r.x + r.w, c.x + c.w);
        const y0 = Math.max(r.y, c.y), y1 = Math.min(r.y + r.h, c.y + c.h);
        for (let y = y0; y < y1; y++) {
            for (let x = x0; x < x1; x++) {
                const i = y * this.w + x;
                this.ch[i] = chr;
                this.bg[i] = bg;
                this.fg[i] = fg;
                this.at[i] = 0;
            }
        }
    }
    text(x, y, str, st = {}) {
        const c = this.clip;
        if (y < c.y || y >= c.y + c.h)
            return x + [...str].length;
        const at = attrBits(st);
        const fg = st.fg ?? T.text;
        for (const chr of str) {
            if (x >= c.x && x < c.x + c.w) {
                const i = y * this.w + x;
                this.ch[i] = chr;
                this.fg[i] = fg;
                if (st.bg !== undefined)
                    this.bg[i] = st.bg;
                this.at[i] = at;
            }
            x++;
        }
        return x;
    }
    tint(x, y, color, t) {
        if (x < 0 || y < 0 || x >= this.w || y >= this.h)
            return;
        const i = y * this.w + x;
        this.bg[i] = mix(this.bg[i], color, t);
    }
    flush() {
        let out = "";
        let lastX = -2, lastY = -2;
        let cFg = -2, cBg = -2, cAt = -1;
        for (let y = 0; y < this.h; y++) {
            for (let x = 0; x < this.w; x++) {
                const i = y * this.w + x;
                const ch = this.ch[i], fg = this.fg[i], bg = this.bg[i], at = this.at[i];
                if (ch === this.pch[i] &&
                    fg === this.pfg[i] &&
                    bg === this.pbg[i] &&
                    at === this.pat[i])
                    continue;
                if (y !== lastY || x !== lastX + 1)
                    out += `\x1b[${y + 1};${x + 1}H`;
                if (fg !== cFg || bg !== cBg || at !== cAt) {
                    let s = "\x1b[0";
                    if (at & 1)
                        s += ";1";
                    if (at & 2)
                        s += ";2";
                    if (at & 4)
                        s += ";3";
                    if (at & 8)
                        s += ";4";
                    if (at & 16)
                        s += ";7";
                    s += truecolor
                        ? `;38;2;${(fg >> 16) & 255};${(fg >> 8) & 255};${fg & 255};48;2;${(bg >> 16) & 255};${(bg >> 8) & 255};${bg & 255}m`
                        : `;38;5;${to256(fg)};48;5;${to256(bg)}m`;
                    out += s;
                    cFg = fg;
                    cBg = bg;
                    cAt = at;
                }
                out += ch;
                lastX = x;
                lastY = y;
                this.pch[i] = ch;
                this.pfg[i] = fg;
                this.pbg[i] = bg;
                this.pat[i] = at;
            }
        }
        if (out)
            stdout.write("\x1b[?2026h" + out + "\x1b[0m\x1b[?2026l");
    }
}
const screen = new Screen();
function withClip(r, fn) {
    const p = screen.clip;
    const x0 = Math.max(p.x, r.x), y0 = Math.max(p.y, r.y);
    const x1 = Math.min(p.x + p.w, r.x + r.w), y1 = Math.min(p.y + p.h, r.y + r.h);
    screen.clip = {
        x: x0,
        y: y0,
        w: Math.max(0, x1 - x0),
        h: Math.max(0, y1 - y0),
    };
    try {
        fn();
    }
    finally {
        screen.clip = p;
    }
}
function drawLine(x, y, line, fade = 1, base = T.panel) {
    for (const sp of line) {
        const st = sp.s ? { ...sp.s } : {};
        if (fade < 1)
            st.fg = mix(base, st.fg ?? T.text, fade);
        x = screen.text(x, y, sp.t, st);
    }
    return x;
}
function wrapSpans(spans, width, cont = [{ t: "  " }]) {
    width = Math.max(8, width);
    const contLen = cont.reduce((a, s) => a + s.t.length, 0);
    const out = [];
    let cur = [];
    let len = 0;
    const newLine = () => {
        out.push(cur);
        cur = [...cont];
        len = contLen;
    };
    for (const sp of spans) {
        let t = sp.t;
        while (t.length > 0) {
            const room = width - len;
            if (room <= 0) {
                newLine();
                continue;
            }
            const part = t.slice(0, room);
            cur.push({ t: part, s: sp.s });
            len += part.length;
            t = t.slice(room);
            if (t.length > 0)
                newLine();
        }
    }
    out.push(cur);
    return out;
}
const mkKey = (key, mods = {}) => ({
    type: "key",
    key,
    ctrl: false,
    alt: false,
    shift: false,
    ...mods,
});
function parseInput(data, emit) {
    let i = 0;
    const csi = /\x1b\[([<0-9;:?]*)([@-~])/y;
    while (i < data.length) {
        const c = data[i];
        if (c === "\x1b") {
            if (data.startsWith("\x1b[200~", i)) {
                const end = data.indexOf("\x1b[201~", i + 6);
                emit({
                    type: "paste",
                    text: end < 0 ? data.slice(i + 6) : data.slice(i + 6, end),
                });
                i = end < 0 ? data.length : end + 6;
                continue;
            }
            if (data[i + 1] === "[") {
                csi.lastIndex = i;
                const m = csi.exec(data);
                if (m) {
                    const params = m[1], fin = m[2];
                    i = csi.lastIndex;
                    if (params.startsWith("<") && (fin === "M" || fin === "m")) {
                        const [b = 0, x = 1, y = 1] = params
                            .slice(1)
                            .split(";")
                            .map(Number);
                        if (b & 64) {
                            emit({
                                type: "mouse",
                                x: x - 1,
                                y: y - 1,
                                action: "wheel",
                                button: 0,
                                wheel: (b & 1) === 0 ? -1 : 1,
                            });
                        }
                        else {
                            const btn = b & 3;
                            const motion = (b & 32) !== 0;
                            emit({
                                type: "mouse",
                                x: x - 1,
                                y: y - 1,
                                button: btn,
                                wheel: 0,
                                action: fin === "m"
                                    ? "up"
                                    : motion
                                        ? btn === 3
                                            ? "move"
                                            : "drag"
                                        : "down",
                            });
                        }
                        continue;
                    }
                    const parts = params.split(";").map((p) => Number(p) || 0);
                    const mod = Math.max(0, (parts[1] || 1) - 1);
                    const mods = {
                        shift: !!(mod & 1),
                        alt: !!(mod & 2),
                        ctrl: !!(mod & 4),
                    };
                    let key = "";
                    if (fin === "A")
                        key = "up";
                    else if (fin === "B")
                        key = "down";
                    else if (fin === "C")
                        key = "right";
                    else if (fin === "D")
                        key = "left";
                    else if (fin === "H")
                        key = "home";
                    else if (fin === "F")
                        key = "end";
                    else if (fin === "Z") {
                        key = "tab";
                        mods.shift = true;
                    }
                    else if (fin === "~") {
                        key =
                            {
                                1: "home",
                                2: "insert",
                                3: "delete",
                                4: "end",
                                5: "pageup",
                                6: "pagedown",
                                7: "home",
                                8: "end",
                            }[parts[0] ?? 0] ?? "";
                    }
                    if (key)
                        emit(mkKey(key, mods));
                    continue;
                }
            }
            if (data[i + 1] === "O" && i + 2 < data.length) {
                const k = {
                    A: "up",
                    B: "down",
                    C: "right",
                    D: "left",
                    H: "home",
                    F: "end",
                    P: "f1",
                    Q: "f2",
                    R: "f3",
                    S: "f4",
                }[data[i + 2]] ?? "";
                if (k)
                    emit(mkKey(k));
                i += 3;
                continue;
            }
            if (i + 1 < data.length) {
                const ch = String.fromCodePoint(data.codePointAt(i + 1));
                emit(mkKey(ch.toLowerCase(), { alt: true }));
                i += 1 + ch.length;
                continue;
            }
            emit(mkKey("escape"));
            i++;
            continue;
        }
        if (c === "\r" || c === "\n") {
            emit(mkKey("enter"));
            i++;
            continue;
        }
        if (c === "\t") {
            emit(mkKey("tab"));
            i++;
            continue;
        }
        if (c === "\x7f" || c === "\b") {
            emit(mkKey("backspace"));
            i++;
            continue;
        }
        const code = c.charCodeAt(0);
        if (code >= 1 && code <= 26) {
            emit(mkKey(String.fromCharCode(code + 96), { ctrl: true }));
            i++;
            continue;
        }
        const ch = String.fromCodePoint(data.codePointAt(i));
        emit(mkKey(ch));
        i += ch.length;
    }
}
class CancelError extends Error {
    constructor() {
        super("Dibatalkan.");
        this.name = "CancelError";
    }
}
const scene = {
    title: "Beranda",
    subtitle: "",
    blocks: [],
    widget: null,
    blockScroll: 0,
};
const crumbs = [];
const layout = {
    ratio: 0.46,
    focus: "display",
    dragging: false,
    display: { x: 0, y: 0, w: 0, h: 0 },
    divider: { x: 0, y: 0, w: 0, h: 0 },
    inspector: { x: 0, y: 0, w: 0, h: 0 },
};
const mouse = { x: -1, y: -1 };
const clickables = [];
const ripples = [];
const toasts = [];
const help = { open: false };
const history = [];
const insp = {
    sel: -1,
    tab: "all",
    scroll: 0,
    tail: true,
    mask: false,
    pageH: 10,
};
let exSeq = 0;
let lastResult;
let activeHttp;
const shownErrors = new WeakSet();
const hov = (r) => inRect(r, mouse.x, mouse.y);
const onClick = (rect, fn) => {
    clickables.push({ rect, fn });
};
function toast(text, tone = "ok") {
    toasts.push({ text, tone, born: Date.now() });
    if (toasts.length > 4)
        toasts.shift();
}
function setTitle(title, subtitle = "") {
    scene.title = title;
    scene.subtitle = subtitle;
}
function note(text, tone = "plain") {
    scene.blocks.push({ kind: "note", text, tone, born: Date.now() });
    scene.blockScroll = 0;
}
function review(title, subtitle, rows, tone = "warn") {
    scene.blocks = [];
    setTitle(title, subtitle);
    scene.blocks.push({ kind: "review", title, rows, tone, born: Date.now() });
}
function runWidget(make) {
    return new Promise((resolve, reject) => {
        const w = make((v) => {
            if (scene.widget === w)
                scene.widget = null;
            resolve(v);
        }, (e) => {
            if (scene.widget === w)
                scene.widget = null;
            reject(e);
        });
        scene.widget = w;
        scene.blockScroll = 0;
        layout.focus = "display";
        requestRender();
    });
}
function mascot() {
    const t = Date.now();
    const pending = history.some((e) => !e.response && !e.failure);
    if (pending || activeHttp) {
        return Math.floor(t / 160) % 2 === 0 ? "(ﾉ◕‿◕)ﾉ*✧" : "(ﾉ◕‿◕)ﾉ ✦";
    }
    if (lastResult && t - lastResult.at < 2600) {
        return lastResult.tone === "ok" ? "(◕‿◕)♡" : "(╥_╥)";
    }
    return t % 3200 < 160 ? "(-‿-)" : "(◕‿◕)";
}
class InputWidget {
    value = "";
    cur = 0;
    error = "";
    lastKey = Date.now();
    o;
    done;
    cancel;
    constructor(o, done, cancel) {
        this.o = o;
        this.done = done;
        this.cancel = cancel;
    }
    height() {
        return 4;
    }
    hints() {
        return [
            { k: "⏎", label: "kirim" },
            { k: "Esc", label: "batal" },
            { k: "^U", label: "hapus" },
            { k: "-", label: "kosongkan" },
        ];
    }
    insert(s) {
        this.value = this.value.slice(0, this.cur) + s + this.value.slice(this.cur);
        this.cur += s.length;
        this.error = "";
    }
    paste(text) {
        this.insert(text.replace(/[\r\n]+/g, ""));
        this.lastKey = Date.now();
    }
    key(e) {
        this.lastKey = Date.now();
        const k = e.key;
        if (e.ctrl) {
            if (k === "a")
                this.cur = 0;
            else if (k === "e")
                this.cur = this.value.length;
            else if (k === "u") {
                this.value = this.value.slice(this.cur);
                this.cur = 0;
            }
            else if (k === "k")
                this.value = this.value.slice(0, this.cur);
            else if (k === "w") {
                const head = this.value.slice(0, this.cur).replace(/\S+\s*$/, "");
                this.value = head + this.value.slice(this.cur);
                this.cur = head.length;
            }
            return;
        }
        if (k === "enter") {
            const raw = this.value.trim();
            const def = this.o.def ?? "";
            const candidate = raw === "" ? def : raw;
            const err = this.o.validate?.(candidate);
            if (err) {
                this.error = err;
                return;
            }
            this.done(candidate === "-" ? "" : candidate);
        }
        else if (k === "escape")
            this.cancel();
        else if (k === "backspace") {
            if (this.cur > 0) {
                this.value =
                    this.value.slice(0, this.cur - 1) + this.value.slice(this.cur);
                this.cur--;
                this.error = "";
            }
        }
        else if (k === "delete") {
            this.value =
                this.value.slice(0, this.cur) + this.value.slice(this.cur + 1);
        }
        else if (k === "left")
            this.cur = Math.max(0, this.cur - 1);
        else if (k === "right")
            this.cur = Math.min(this.value.length, this.cur + 1);
        else if (k === "home")
            this.cur = 0;
        else if (k === "end")
            this.cur = this.value.length;
        else if ([...k].length === 1 && !e.alt)
            this.insert(k);
    }
    render(r) {
        screen.text(r.x, r.y, "♡ ", { fg: T.accent, b: true });
        screen.text(r.x + 2, r.y, this.o.label, { b: true });
        const bw = Math.min(r.w, 66);
        const box = { x: r.x, y: r.y + 1, w: bw, h: 1 };
        const focused = layout.focus === "display";
        screen.fill(box, mix(T.panel, this.error ? T.err : T.accent, focused ? 0.16 : 0.06));
        screen.text(box.x, box.y, "❥", { fg: this.error ? T.err : T.accent });
        const inner = bw - 3;
        const shown = this.o.secret ? "♥".repeat(this.value.length) : this.value;
        if (!this.value && this.o.def && !this.o.secret) {
            screen.text(box.x + 2, box.y, trunc(this.o.def, inner), {
                fg: T.faint,
                i: true,
            });
        }
        const start = Math.max(0, this.cur - inner + 1);
        screen.text(box.x + 2, box.y, shown.slice(start, start + inner), {
            fg: this.o.secret ? T.accent : T.text,
        });
        const solid = Date.now() - this.lastKey < 600;
        if (focused && (solid || Math.floor(Date.now() / 530) % 2 === 0)) {
            screen.text(box.x + 2 + (this.cur - start), box.y, shown[this.cur] ?? " ", { inv: true });
        }
        const candidate = this.value.trim() || this.o.def || "";
        if (this.error)
            screen.text(r.x, r.y + 2, "✗ " + this.error, { fg: T.err });
        else {
            const pv = candidate ? this.o.preview?.(candidate) : undefined;
            if (pv)
                screen.text(r.x, r.y + 2, "≈ " + pv, { fg: T.info });
            else if (this.o.hint)
                screen.text(r.x, r.y + 2, "✧ " + this.o.hint, { fg: T.dim });
        }
    }
}
class ListWidget {
    items;
    describe;
    label;
    done;
    cancel;
    sel = 0;
    top = 0;
    filter = "";
    listH = 5;
    rowRects = [];
    constructor(label, items, describe, done, cancel) {
        this.label = label;
        this.items = items;
        this.describe = describe;
        this.done = done;
        this.cancel = cancel;
    }
    view() {
        const f = this.filter.toLowerCase();
        return this.items.filter((it) => !f || this.describe(it).toLowerCase().includes(f));
    }
    hasFilterRow() {
        return this.items.length > 8 || this.filter.length > 0;
    }
    height(_w, maxH) {
        return Math.min(maxH, (this.hasFilterRow() ? 2 : 1) + this.items.length);
    }
    hints() {
        return [
            { k: "↑↓", label: "pilih" },
            { k: "⏎", label: "ok" },
            { k: "ketik", label: "cari" },
            { k: "Esc", label: "batal" },
        ];
    }
    key(e) {
        const v = this.view();
        const k = e.key;
        if (k === "up")
            this.sel = Math.max(0, this.sel - 1);
        else if (k === "down")
            this.sel = Math.min(v.length - 1, this.sel + 1);
        else if (k === "pageup")
            this.sel = Math.max(0, this.sel - this.listH);
        else if (k === "pagedown")
            this.sel = Math.min(v.length - 1, this.sel + this.listH);
        else if (k === "home")
            this.sel = 0;
        else if (k === "end")
            this.sel = Math.max(0, v.length - 1);
        else if (k === "enter") {
            const it = v[this.sel];
            if (it !== undefined)
                this.done(it);
        }
        else if (k === "escape") {
            if (this.filter) {
                this.filter = "";
                this.sel = 0;
            }
            else
                this.cancel();
        }
        else if (k === "backspace") {
            this.filter = this.filter.slice(0, -1);
            this.sel = 0;
        }
        else if (!e.ctrl && !e.alt && [...k].length === 1) {
            if (!this.filter && this.items.length <= 9 && /[1-9]/.test(k)) {
                const it = this.items[Number(k) - 1];
                if (it !== undefined)
                    this.done(it);
                return;
            }
            this.filter += k;
            this.sel = 0;
        }
    }
    paste(text) {
        this.filter += text.replace(/[\r\n]+/g, "");
        this.sel = 0;
    }
    wheel(dir) {
        this.sel = clamp(this.sel + dir * 2, 0, Math.max(0, this.view().length - 1));
        return true;
    }
    mouse(e) {
        if (e.action !== "move" && e.action !== "drag")
            return;
        for (const rr of this.rowRects)
            if (inRect(rr.rect, e.x, e.y))
                this.sel = rr.idx;
    }
    render(r) {
        const v = this.view();
        screen.text(r.x, r.y, "♡ ", { fg: T.accent, b: true });
        screen.text(r.x + 2, r.y, this.label, { b: true });
        const count = `${v.length ? this.sel + 1 : 0}/${v.length}`;
        screen.text(r.x + r.w - count.length - 1, r.y, count, { fg: T.dim });
        let y0 = r.y + 1;
        if (this.hasFilterRow()) {
            const cursor = Math.floor(Date.now() / 530) % 2 === 0 ? "▌" : " ";
            screen.text(r.x + 2, y0, "✧ Cari ", { fg: T.dim });
            screen.text(r.x + 9, y0, this.filter, { fg: T.accent2 });
            screen.text(r.x + 9 + this.filter.length, y0, cursor, { fg: T.accent2 });
            y0++;
        }
        this.listH = Math.max(1, r.y + r.h - y0);
        if (this.sel < this.top)
            this.top = this.sel;
        if (this.sel >= this.top + this.listH)
            this.top = this.sel - this.listH + 1;
        this.top = clamp(this.top, 0, Math.max(0, v.length - this.listH));
        this.rowRects = [];
        const pulse = (Math.sin(Date.now() / 300) + 1) / 2;
        if (v.length === 0)
            screen.text(r.x + 2, y0, "Yah, nggak ada yang cocok (╥_╥)", {
                fg: T.dim,
                i: true,
            });
        for (let n = 0; n < this.listH; n++) {
            const idx = this.top + n;
            const it = v[idx];
            if (it === undefined)
                break;
            const row = { x: r.x, y: y0 + n, w: r.w - 1, h: 1 };
            this.rowRects.push({ rect: row, idx });
            const selected = idx === this.sel;
            const h = hov(row);
            if (selected)
                screen.fill(row, mix(T.panel, T.accent, 0.22 + pulse * 0.06));
            else if (h)
                screen.fill(row, mix(T.panel, T.accent, 0.1));
            screen.text(row.x, row.y, selected ? "♥" : " ", { fg: T.accent });
            screen.text(row.x + 2, row.y, String(idx + 1).padStart(2, "0"), {
                fg: selected ? T.accent2 : T.faint,
                b: selected,
            });
            let x = row.x + 6;
            this.describe(it)
                .split(" · ")
                .forEach((seg, si) => {
                if (si > 0)
                    x = screen.text(x, row.y, " · ", { fg: T.faint });
                x = screen.text(x, row.y, seg, {
                    fg: si === 0
                        ? selected
                            ? T.text
                            : mix(T.text, T.dim, 0.3)
                        : seg === "disarankan"
                            ? T.accent2
                            : T.dim,
                    b: selected && si === 0,
                });
            });
            onClick(row, () => this.done(it));
        }
        if (v.length > this.listH)
            drawScrollbar(r.x + r.w - 1, y0, this.listH, v.length, this.top);
    }
}
class MenuWidget {
    items;
    backLabel;
    done;
    sel = 0;
    top = 0;
    rows = [];
    constructor(items, backLabel, done) {
        this.items = items;
        this.backLabel = backLabel;
        this.done = done;
    }
    height(_w, maxH) {
        return Math.min(maxH, (this.items.length + 1) * 3);
    }
    hints() {
        return [
            { k: "↑↓", label: "pilih" },
            { k: "⏎", label: "buka" },
            { k: "1-9", label: "pintasan" },
            { k: "Esc", label: this.backLabel.toLowerCase() },
        ];
    }
    choose(i) {
        this.done(i >= this.items.length ? -1 : i);
    }
    key(e) {
        const n = this.items.length + 1;
        const k = e.key;
        if (k === "up" || k === "k")
            this.sel = (this.sel - 1 + n) % n;
        else if (k === "down" || k === "j")
            this.sel = (this.sel + 1) % n;
        else if (k === "home")
            this.sel = 0;
        else if (k === "end")
            this.sel = n - 1;
        else if (k === "enter" || k === " " || k === "right" || k === "l")
            this.choose(this.sel);
        else if (k === "escape" ||
            k === "0" ||
            k === "q" ||
            k === "left" ||
            k === "backspace")
            this.done(-1);
        else if (/^[1-9]$/.test(k) && Number(k) <= this.items.length)
            this.choose(Number(k) - 1);
    }
    wheel(dir) {
        this.sel = clamp(this.sel + dir, 0, this.items.length);
        return true;
    }
    mouse(e) {
        if (e.action !== "move" && e.action !== "drag")
            return;
        for (const r of this.rows)
            if (inRect(r.rect, e.x, e.y))
                this.sel = r.idx;
    }
    render(r) {
        const n = this.items.length + 1;
        const mode = r.h >= n * 3 ? 3 : r.h >= n * 2 ? 2 : 1;
        const vis = Math.max(1, Math.floor(r.h / mode));
        if (this.sel < this.top)
            this.top = this.sel;
        if (this.sel >= this.top + vis)
            this.top = this.sel - vis + 1;
        this.rows = [];
        const pulse = (Math.sin(Date.now() / 300) + 1) / 2;
        for (let n2 = 0; n2 < vis; n2++) {
            const idx = this.top + n2;
            if (idx >= n)
                break;
            const isBack = idx === this.items.length;
            const item = isBack ? undefined : this.items[idx];
            const y = r.y + n2 * mode;
            const rect = { x: r.x, y, w: r.w - 1, h: mode === 3 ? 2 : mode };
            this.rows.push({ rect, idx });
            const selected = idx === this.sel;
            const hovered = hov(rect);
            if (selected)
                screen.fill(rect, mix(T.panel, T.accent, 0.2 + pulse * 0.07));
            else if (hovered)
                screen.fill(rect, mix(T.panel, T.accent, 0.1));
            for (let yy = 0; yy < rect.h; yy++)
                screen.text(r.x, y + yy, selected ? (yy === 0 ? "♥" : "┊") : " ", {
                    fg: T.accent,
                });
            const num = isBack ? "0" : String(idx + 1);
            screen.text(r.x + 2, y, ` ${num} `, {
                fg: selected ? T.dark : T.dim,
                bg: selected ? T.accent : T.bar,
                b: true,
            });
            const title = isBack ? this.backLabel : item.title;
            const desc = isBack ? "" : item.description;
            const tx = r.x + 7;
            screen.text(tx, y, title, { fg: isBack ? T.dim : T.text, b: !isBack });
            if (mode >= 2)
                screen.text(tx, y + 1, trunc(desc, r.w - 10), {
                    fg: selected ? mix(T.dim, T.text, 0.5) : T.dim,
                });
            else if (desc)
                screen.text(tx + title.length + 2, y, trunc(desc, Math.max(0, r.w - title.length - 12)), { fg: T.faint });
            onClick(rect, () => this.choose(idx));
        }
    }
}
class ButtonsWidget {
    label;
    labelTone;
    buttons;
    sel;
    done;
    cancel;
    escValue;
    constructor(label, labelTone, buttons, sel, done, cancel, escValue) {
        this.label = label;
        this.labelTone = labelTone;
        this.buttons = buttons;
        this.sel = sel;
        this.done = done;
        this.cancel = cancel;
        this.escValue = escValue;
    }
    height() {
        return 3;
    }
    hints() {
        return [
            { k: "←→", label: "pilih" },
            { k: "⏎", label: "ok" },
            { k: "Esc", label: this.escValue ? "kembali" : "batal" },
        ];
    }
    key(e) {
        const k = e.key;
        if (k === "left" || k === "h")
            this.sel = Math.max(0, this.sel - 1);
        else if (k === "right" || k === "l")
            this.sel = Math.min(this.buttons.length - 1, this.sel + 1);
        else if (k === "enter" || k === " ")
            this.done(this.buttons[this.sel].value);
        else if (k === "escape") {
            if (this.escValue)
                this.done(this.escValue.v);
            else
                this.cancel();
        }
        else {
            const b = this.buttons.find((x) => x.key === k);
            if (b)
                this.done(b.value);
        }
    }
    render(r) {
        screen.text(r.x, r.y, "♡ ", {
            fg: toneColor(this.labelTone === "plain" ? "info" : this.labelTone),
            b: true,
        });
        screen.text(r.x + 2, r.y, this.label, {
            b: this.labelTone !== "plain",
            fg: toneColor(this.labelTone),
        });
        let x = r.x;
        this.buttons.forEach((b, i) => {
            const text = ` ${b.label} `;
            const rect = { x, y: r.y + 2, w: text.length, h: 1 };
            const sel = i === this.sel, h = hov(rect);
            const c = toneColor(b.tone ?? "info");
            screen.text(x, rect.y, text, {
                fg: sel ? T.dark : c,
                bg: sel ? c : mix(T.panel, c, h ? 0.28 : 0.12),
                b: true,
            });
            onClick(rect, () => this.done(b.value));
            x += text.length + 2;
        });
    }
}
function askInput(o) {
    return runWidget((done, fail) => new InputWidget(o, done, () => fail(new CancelError())));
}
async function ask(label, defaultValue = "") {
    const v = await askInput({ label, def: defaultValue });
    note(`${label}: ${v || "—"}`, "dim");
    return v;
}
async function askSecret(label) {
    const v = await askInput({
        label,
        secret: true,
        hint: "Input disembunyikan jadi hati-hati kecil · tempel (paste) didukung",
    });
    note(`${label}: ♥♥♥♥♥♥`, "dim");
    return v.trim();
}
async function askNumber(label, defaultValue) {
    const parse = (s) => Number(s.replace(/[.\s_,]/g, ""));
    const v = await askInput({
        label,
        def: defaultValue === undefined ? "" : String(defaultValue),
        validate: (s) => {
            const n = parse(s);
            return Number.isSafeInteger(n) && n > 0
                ? undefined
                : "Masukkan angka bulat yang lebih besar dari 0 yaw.";
        },
        preview: (s) => {
            const n = parse(s);
            return Number.isSafeInteger(n) && n > 0 ? formatIdr(n) : undefined;
        },
    });
    const n = parse(v);
    note(`${label}: ${formatIdr(n)}`, "dim");
    return n;
}
async function askYesNo(label, defaultValue = false) {
    const v = await runWidget((done, fail) => new ButtonsWidget(label, "plain", [
        { label: "Ya (y) ♡", value: true, tone: "ok", key: "y" },
        { label: "Tidak (n)", value: false, tone: "err", key: "n" },
    ], defaultValue ? 0 : 1, done, () => fail(new CancelError())));
    note(`${label}: ${v ? "ya" : "tidak"}`, "dim");
    return v;
}
async function chooseFrom(label, options, describe) {
    if (options.length === 0)
        throw new Error("Belum ada pilihan yang bisa digunakan.");
    const v = await runWidget((done, fail) => new ListWidget(label, options, describe, done, () => fail(new CancelError())));
    note(`${label.replace(/:$/, "")} → ${describe(v)}`, "dim");
    return v;
}
async function confirmWord(word, label) {
    try {
        await askInput({
            label: label ?? `Ketik ${word} untuk melanjutkan`,
            validate: (v) => (v === word ? undefined : `Ketik persis: ${word}`),
            hint: "Esc untuk membatalkan",
        });
        return true;
    }
    catch (e) {
        if (e instanceof CancelError)
            return false;
        throw e;
    }
}
function pauseWidget(tone) {
    return runWidget((done) => new ButtonsWidget(tone === "err" ? "Aduh, ada kendala (╥_╥)" : "Yeay, selesai! (◕‿◕)♡", tone, [{ label: "Kembali ⏎", value: undefined, tone: "info" }], 0, done, () => done(), { v: undefined }));
}
const SENSITIVE = /token|secret|authorization|password|(^|[_-])pin($|[_-])|otp|cookie/i;
function maskJson(v) {
    if (Array.isArray(v))
        return v.map(maskJson);
    if (v && typeof v === "object") {
        const o = {};
        for (const [k, val] of Object.entries(v)) {
            o[k] =
                SENSITIVE.test(k) && typeof val === "string"
                    ? "♥♥♥♥♥♥♥♥"
                    : maskJson(val);
        }
        return o;
    }
    return v;
}
const JSON_TOKEN = /("(?:[^"\\]|\\.)*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b|([{}[\],])/g;
function highlightJson(line) {
    const spans = [];
    let last = 0;
    let m;
    JSON_TOKEN.lastIndex = 0;
    while ((m = JSON_TOKEN.exec(line))) {
        if (m.index > last)
            spans.push({ t: line.slice(last, m.index) });
        if (m[1]) {
            if (m[2]) {
                spans.push({ t: m[1], s: { fg: T.accent2 } });
                spans.push({ t: m[2], s: { fg: T.dim } });
            }
            else
                spans.push({ t: m[1], s: { fg: T.str } });
        }
        else if (m[3])
            spans.push({ t: m[3], s: { fg: T.orange } });
        else if (m[4])
            spans.push({ t: m[4], s: { fg: T.magenta } });
        else
            spans.push({ t: m[5], s: { fg: T.dim } });
        last = JSON_TOKEN.lastIndex;
    }
    if (last < line.length)
        spans.push({ t: line.slice(last) });
    return spans;
}
function bodyLines(body, mask, w) {
    if (!body)
        return [[{ t: "<empty body>", s: { fg: T.faint, i: true } }]];
    let text = body;
    let json = false;
    try {
        let v = JSON.parse(body);
        if (mask)
            v = maskJson(v);
        text = JSON.stringify(v, null, 2);
        json = true;
    }
    catch {
    }
    const out = [];
    for (const raw of text.split("\n")) {
        const spans = json ? highlightJson(raw) : [{ t: raw }];
        const indent = " ".repeat(Math.min(12, raw.length - raw.trimStart().length) + 2);
        out.push(...wrapSpans(spans, w, [{ t: indent }]));
    }
    return out;
}
function headerLines(headers, mask, w) {
    const out = [];
    for (const h of headers) {
        const at = h.indexOf(":");
        const name = at < 0 ? h : h.slice(0, at);
        let value = at < 0 ? "" : h.slice(at + 1).trim();
        if (mask && SENSITIVE.test(name))
            value = "♥♥♥♥♥♥♥♥";
        out.push(...wrapSpans([
            { t: name, s: { fg: T.accent2 } },
            { t: ": ", s: { fg: T.faint } },
            { t: value },
        ], w, [{ t: "    " }]));
    }
    return out;
}
const methodColor = (m) => m === "GET" ? T.info : m === "POST" ? T.ok : m === "DELETE" ? T.err : T.warn;
const statusColor = (ex) => ex.failure || !ex.response
    ? ex.failure
        ? T.err
        : T.info
    : ex.response.status < 300
        ? T.ok
        : ex.response.status < 400
            ? T.info
            : ex.response.status < 500
                ? T.warn
                : T.err;
const fmtBytes = (n) => n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`;
function sectionLine(label, extra, color, w) {
    const text = ` ✿ ${label}  ${extra}`.padEnd(w).slice(0, w);
    return [
        {
            t: text,
            s: { fg: mix(color, T.text, 0.45), bg: mix(T.bg, color, 0.22), b: true },
        },
    ];
}
const lineCache = new Map();
function cached(key, make) {
    let v = lineCache.get(key);
    if (!v) {
        if (lineCache.size > 300)
            lineCache.clear();
        v = make();
        lineCache.set(key, v);
    }
    return v;
}
function requestLines(ex, mask, w) {
    return cached(`q|${ex.id}|${mask}|${w}`, () => {
        const r = ex.request;
        const out = [sectionLine("REQUEST", `${ex.title}`, T.accent, w)];
        let host = r.url, path = "";
        try {
            const u = new URL(r.url);
            host = u.origin;
            path = u.pathname + u.search;
        }
        catch {
        }
        out.push(...wrapSpans([
            {
                t: ` ${r.method} `,
                s: { fg: T.dark, bg: methodColor(r.method), b: true },
            },
            { t: " " },
            { t: host, s: { fg: T.dim } },
            { t: path, s: { fg: T.accent2, b: true } },
        ], w, [{ t: "    " }]));
        out.push(...headerLines(r.headers, mask, w));
        out.push([]);
        out.push(...bodyLines(r.body, mask, w));
        out.push([]);
        return out;
    });
}
function responseLines(ex, mask, w) {
    return cached(`r|${ex.id}|${mask}|${w}`, () => {
        const res = ex.response;
        const col = statusColor(ex);
        const size = fmtBytes(Buffer.byteLength(res.body));
        const out = [
            sectionLine("RESPONSE", `${res.status} ${res.statusText}  ·  ${ex.ms ?? 0} ms  ·  ${size}`, col, w),
        ];
        out.push(...headerLines(res.headers, mask, w));
        out.push([]);
        out.push(...bodyLines(res.body, mask, w));
        return out;
    });
}
function inspectorLines(ex, w) {
    const t = Date.now();
    const out = [];
    if (insp.tab !== "res") {
        const req = requestLines(ex, insp.mask, w);
        const n = Math.ceil(req.length * clamp((t - ex.wall0) / 320, 0, 1));
        out.push(...req.slice(0, n));
        if (n < req.length)
            return out;
    }
    if (insp.tab !== "req") {
        if (ex.response) {
            const res = responseLines(ex, insp.mask, w);
            const p = clamp((t - (ex.wall1 ?? t)) / 600, 0, 1);
            out.push(...res.slice(0, Math.ceil(res.length * p)));
        }
        else if (ex.failure) {
            out.push(sectionLine("RESPONSE", "GAGAL (╥_╥)", T.err, w));
            out.push(...wrapSpans([{ t: ex.failure, s: { fg: T.err } }], w, [{ t: "  " }]));
        }
        else {
            out.push(sectionLine("RESPONSE", "menunggu…", T.info, w));
            out.push([
                { t: `${spin()} `, s: { fg: T.accent, b: true } },
                {
                    t: `Menunggu response… ${((t - ex.wall0) / 1000).toFixed(1)}s (ﾉ◕‿◕)ﾉ`,
                    s: { fg: T.dim },
                },
            ]);
        }
    }
    return out;
}
function exchangeText(ex, mask) {
    const lines = [
        `# ${ex.title}`,
        `${ex.request.method} ${ex.request.url}`,
    ];
    const hs = (h) => h.map((x) => mask && SENSITIVE.test(x.split(":")[0])
        ? x.split(":")[0] + ": ♥♥♥♥♥♥♥♥"
        : x);
    lines.push(...hs(ex.request.headers), "", ex.request.body || "<empty>", "");
    if (ex.response) {
        lines.push(`HTTP ${ex.response.status} ${ex.response.statusText}`, ...hs(ex.response.headers), "", ex.response.body || "<empty>");
    }
    else
        lines.push(ex.failure ?? "<no response>");
    return lines.join("\n");
}
function copyExchange() {
    const ex = history[insp.sel];
    if (!ex)
        return;
    stdout.write(`\x1b]52;c;${Buffer.from(exchangeText(ex, insp.mask)).toString("base64")}\x07`);
    toast("Exchange disalin ke clipboard (OSC52)");
}
const httpEventsPath = process.env.GOPAY_HTTP_EVENTS_PATH ||
    join(process.cwd(), "gopay-http-events.json");
const temporaryHttpEventsPath = httpEventsPath + ".tmp";
let httpEventsSaveQueue = Promise.resolve();
function saveHttpEvents() {
    if (history.length === 0) {
        toast("Belum ada HTTP event untuk disimpan.", "warn");
        return Promise.resolve();
    }
    const savedText = JSON.stringify(history, null, 2) + "\n";
    httpEventsSaveQueue = httpEventsSaveQueue
        .then(async () => {
        await mkdir(dirname(httpEventsPath), { recursive: true });
        await writeFile(temporaryHttpEventsPath, savedText, {
            encoding: "utf8",
            mode: 0o600,
        });
        await chmod(temporaryHttpEventsPath, 0o600);
        await rename(temporaryHttpEventsPath, httpEventsPath);
        toast(`HTTP event tersimpan: ${httpEventsPath}`);
    })
        .catch(() => {
        toast(`Tidak bisa menyimpan HTTP event: ${httpEventsPath}`, "err");
    });
    return httpEventsSaveQueue;
}
function selectExchange(i) {
    if (history.length === 0)
        return;
    insp.sel = clamp(i, 0, history.length - 1);
    insp.scroll = 0;
    insp.tail = false;
}
const kvSplit = /^([^:\n]{1,30}?)(:\s+)(.*)$/;
function bodySpans(raw) {
    const m = kvSplit.exec(raw);
    if (!m)
        return [{ t: raw }];
    return [
        { t: m[1], s: { fg: T.dim } },
        { t: m[2], s: { fg: T.faint } },
        { t: m[3], s: { fg: T.text, b: true } },
    ];
}
function flattenBlocks(w) {
    const out = [];
    for (const b of scene.blocks) {
        if (b.kind === "card") {
            const col = b.state === "ok"
                ? T.ok
                : b.state === "warn"
                    ? T.warn
                    : b.state === "err"
                        ? T.err
                        : T.accent;
            const icon = b.state === "pending"
                ? spin()
                : b.state === "ok"
                    ? "♥"
                    : b.state === "warn"
                        ? "!"
                        : "✗";
            const meta = b.state === "pending"
                ? `  ${((Date.now() - b.born) / 1000).toFixed(1)}s`
                : b.status
                    ? `  HTTP ${b.status} · ${b.ms} ms`
                    : `  ${b.ms} ms`;
            const click = b.exIds.length
                ? () => {
                    const idx = history.findIndex((e) => e.id === b.exIds[b.exIds.length - 1]);
                    if (idx >= 0) {
                        selectExchange(idx);
                        layout.focus = "inspector";
                    }
                }
                : undefined;
            const bar = { t: "┃ ", s: { fg: col } };
            out.push({
                born: b.born,
                click,
                line: [
                    bar,
                    { t: icon + " ", s: { fg: col, b: true } },
                    { t: b.title, s: { b: true } },
                    { t: meta, s: { fg: T.dim } },
                ],
            });
            const body = b.state === "pending" ? b.details : b.body;
            for (const raw of body.split("\n")) {
                for (const l of wrapSpans([bar, ...bodySpans(raw)], w, [
                    bar,
                    { t: "  " },
                ])) {
                    out.push({ line: l, born: b.born, click });
                }
            }
            out.push({ line: [], born: b.born });
        }
        else if (b.kind === "note") {
            const c = toneColor(b.tone);
            const prefix = b.tone === "dim"
                ? "· "
                : b.tone === "ok"
                    ? "♡ "
                    : b.tone === "err"
                        ? "✗ "
                        : b.tone === "warn"
                            ? "✧ "
                            : "";
            for (const raw of b.text.split("\n")) {
                for (const l of wrapSpans([{ t: prefix + raw, s: { fg: c } }], w, [
                    { t: "  " },
                ]))
                    out.push({ line: l, born: b.born });
            }
        }
        else {
            const c = toneColor(b.tone);
            const lw = Math.max(...b.rows.map((r) => r[0].length), 4);
            out.push({
                born: b.born,
                line: [
                    { t: "╭─ ♡ ", s: { fg: c } },
                    { t: b.title, s: { fg: c, b: true } },
                    { t: " ♡", s: { fg: c } },
                ],
            });
            for (const [k, v] of b.rows) {
                for (const l of wrapSpans([
                    { t: "│ ", s: { fg: c } },
                    { t: k.padEnd(lw) + "  ", s: { fg: T.dim } },
                    { t: v, s: { b: true } },
                ], w, [{ t: "│ ", s: { fg: c } }, { t: " ".repeat(lw + 2) }]))
                    out.push({ line: l, born: b.born });
            }
            out.push({ born: b.born, line: [{ t: "╰─✿", s: { fg: c } }] });
            out.push({ line: [], born: b.born });
        }
    }
    return out;
}
function drawScrollbar(x, y, h, total, top) {
    if (total <= h || h < 2)
        return;
    const thumb = Math.max(1, Math.round((h * h) / total));
    const pos = Math.round(((h - thumb) * top) / Math.max(1, total - h));
    for (let i = 0; i < h; i++) {
        const on = i >= pos && i < pos + thumb;
        screen.text(x, y + i, on ? "┃" : "┊", { fg: on ? T.accent : T.line });
    }
}
function drawTwinkles(y, xEnd, xMin) {
    const t = Date.now();
    const marks = ["✧", "·", "✦", "·", "✧"];
    for (let i = 0; i < marks.length; i++) {
        const x = xEnd - 2 - i * 4;
        if (x < xMin)
            break;
        const v = (Math.sin(t / 350 + i * 1.7) + 1) / 2;
        screen.text(x, y, v > 0.35 ? marks[i] : " ", {
            fg: mix(T.bar2, i % 2 ? T.accent2 : T.star, 0.4 + v * 0.6),
        });
    }
}
function drawDisplay(r) {
    screen.fill(r, T.panel);
    const focused = layout.focus === "display";
    screen.fill({ ...r, h: 1 }, T.bar2);
    let x = screen.text(r.x + 1, r.y, "♡ ", {
        fg: focused ? T.accent : T.faint,
        b: true,
    });
    x = screen.text(x, r.y, scene.title, { fg: T.text, b: true });
    if (scene.subtitle)
        screen.text(x + 2, r.y, "· " + trunc(scene.subtitle, Math.max(0, r.w - x - 6)), { fg: T.dim });
    drawTwinkles(r.y, r.x + r.w, x + 20);
    const body = { x: r.x + 1, y: r.y + 1, w: r.w - 2, h: r.h - 1 };
    const innerW = body.w - 2;
    const lines = flattenBlocks(innerW);
    const w = scene.widget;
    const desired = w ? w.height(innerW, body.h) : 0;
    const reserve = Math.min(lines.length, Math.floor(body.h / 3));
    const widgetH = w ? Math.min(desired, Math.max(1, body.h - reserve)) : 0;
    const blocksH = Math.min(lines.length, Math.max(0, body.h - widgetH));
    const maxScroll = Math.max(0, lines.length - blocksH);
    scene.blockScroll = clamp(scene.blockScroll, 0, maxScroll);
    const start = lines.length - blocksH - scene.blockScroll;
    withClip(body, () => {
        for (let i = 0; i < blocksH; i++) {
            const fl = lines[start + i];
            const row = { x: body.x, y: body.y + i, w: body.w, h: 1 };
            const fade = clamp((Date.now() - fl.born) / 280, 0, 1);
            if (fl.click) {
                if (hov(row))
                    screen.fill(row, mix(T.panel, T.accent, 0.08));
                onClick(row, fl.click);
            }
            drawLine(body.x + 1, row.y, fl.line, fade);
        }
        if (lines.length > blocksH)
            drawScrollbar(r.x + r.w - 1, body.y, blocksH, lines.length, start);
        if (w) {
            const gap = blocksH > 0 && body.h - blocksH - widgetH > 0 ? 1 : 0;
            const wr = {
                x: body.x + 1,
                y: body.y + blocksH + gap,
                w: innerW,
                h: widgetH,
            };
            withClip(wr, () => w.render(wr));
        }
        else if (lines.length === 0) {
            screen.text(body.x + 2, body.y + 1, "Belum ada apa-apa nih (•‿•) ♡", {
                fg: T.faint,
                i: true,
            });
        }
    });
    if (!focused)
        screen.fill({ x: r.x, y: r.y, w: 1, h: r.h }, T.line, "┊", T.line);
}
function drawDivider(r) {
    const t = Date.now();
    const W = r.w;
    const pending = history.some((e) => !e.response && !e.failure);
    const grab = layout.dragging || hov(r);
    const head = ((t / 16) % (W + 40)) - 10;
    for (let x = 0; x < W; x++) {
        let c = grab ? T.accent : T.line;
        let chr = "┈";
        if (pending) {
            const d = head - x;
            if (d >= 0 && d < 24)
                c = mix(c, T.accent2, Math.pow(1 - d / 24, 1.5));
            if (Math.abs(d) < 1.2) {
                c = T.accent;
                chr = "♥";
            }
            else if (d >= 1.2 && d < 5) {
                chr = "✧";
            }
        }
        if (lastResult && t - lastResult.at < 800) {
            c = mix(c, toneColor(lastResult.tone), (1 - (t - lastResult.at) / 800) * 0.85);
            chr = "━";
        }
        screen.text(r.x + x, r.y, chr, { fg: c, bg: T.bg });
    }
    const f = layout.focus === "inspector";
    let x = screen.text(r.x + 2, r.y, " ✿ INTIP HTTP ✿ ", {
        fg: f ? T.dark : T.text,
        bg: f ? T.accent : T.bar,
        b: true,
    });
    const ex = history[insp.sel];
    const info = pending
        ? ` ${spin()} HTTP berjalan… `
        : ex
            ? ` ${history.length} request `
            : " tidur zzZ ";
    x = screen.text(x + 1, r.y, info, {
        fg: pending ? T.accent : T.dim,
        bg: T.bg,
    });
    const ms = history
        .filter((e) => e.ms !== undefined)
        .slice(-18)
        .map((e) => e.ms);
    if (ms.length) {
        const mx = Math.max(...ms, 1);
        const spark = ms
            .map((v) => BARS[Math.min(7, Math.floor((v / mx) * 7.99))])
            .join("");
        const sx = r.x + W - spark.length - 12;
        if (sx > x + 2) {
            screen.text(sx, r.y, "latensi ", { fg: T.faint, bg: T.bg });
            screen.text(sx + 8, r.y, spark, { fg: T.accent, bg: T.bg });
        }
    }
}
function drawInspector(r) {
    screen.fill(r, T.bg);
    if (r.h < 3)
        return;
    const ex = history[insp.sel];
    const t = Date.now();
    if (!ex) {
        for (let i = 0; i < 14; i++) {
            const px = r.x + 1 + ((i * 37 + 11) % Math.max(1, r.w - 2));
            const speed = 380 + (i % 5) * 120;
            const py = r.y + (Math.floor(t / speed + i * 3) % Math.max(1, r.h));
            screen.text(px, py, PETALS[i % PETALS.length], {
                fg: mix(T.bg, PETAL_COLORS[i % PETAL_COLORS.length], 0.55),
            });
        }
        const cy = r.y + Math.floor(r.h / 2) - 1;
        const msg = "(◕‿◕)  Menunggu aktivitas HTTP — semua request & response akan muncul di sini ♡";
        screen.text(r.x + Math.max(1, Math.floor((r.w - msg.length) / 2)), cy, msg, { fg: T.dim });
        for (let i = 0; i < r.w - 4; i++) {
            const v = (Math.sin(i / 3 - t / 200) + 1) / 2;
            screen.text(r.x + 2 + i, cy + 2, BARS[Math.floor(v * 7.99)], {
                fg: mix(T.faint, T.accent, v * 0.8),
            });
        }
        return;
    }
    const row0 = r.y;
    const chips = history.map((e, i) => {
        const st = e.failure
            ? "ERR"
            : e.response
                ? String(e.response.status)
                : spin();
        let p = e.request.url;
        try {
            p = new URL(e.request.url).pathname;
        }
        catch {
        }
        return {
            i,
            text: ` #${e.id} ${e.request.method} ${trunc(p, 22)} ${st} `,
            e,
        };
    });
    const avail = r.w - 2;
    let used = chips[insp.sel].text.length;
    let first = insp.sel;
    while (first > 0 && used + chips[first - 1].text.length + 1 <= avail) {
        first--;
        used += chips[first].text.length + 1;
    }
    let cx = r.x + 1;
    for (let i = first; i < chips.length; i++) {
        const c = chips[i];
        if (cx + c.text.length > r.x + r.w - 1)
            break;
        const rect = { x: cx, y: row0, w: c.text.length, h: 1 };
        const col = statusColor(c.e);
        const sel = i === insp.sel;
        screen.text(cx, row0, c.text, {
            fg: sel ? T.dark : col,
            bg: sel ? col : mix(T.bg, col, hov(rect) ? 0.3 : 0.14),
            b: sel,
        });
        onClick(rect, () => selectExchange(i));
        cx += c.text.length + 1;
    }
    const row1 = r.y + 1;
    let x = r.x + 1;
    [
        ["all", "Semua"],
        ["req", "Request"],
        ["res", "Response"],
    ].forEach(([id, label], i) => {
        const text = ` ${i + 1} ${label} `;
        const rect = { x, y: row1, w: text.length, h: 1 };
        const sel = insp.tab === id;
        screen.text(x, row1, text, {
            fg: sel ? T.dark : hov(rect) ? T.text : T.dim,
            bg: sel ? T.accent : hov(rect) ? T.bar2 : T.bar,
            b: sel,
        });
        onClick(rect, () => {
            insp.tab = id;
            insp.scroll = 0;
            insp.tail = true;
        });
        x += text.length + 1;
    });
    x += 1;
    const col = statusColor(ex);
    const badge = ex.failure
        ? " GAGAL "
        : ex.response
            ? ` ${ex.response.status} ${ex.response.statusText} `.replace(/ {2}$/, " ")
            : ` ${spin()} PENDING `;
    x = screen.text(x, row1, badge, { fg: T.dark, bg: col, b: true });
    if (ex.ms !== undefined)
        x = screen.text(x + 1, row1, `${ex.ms} ms`, { fg: T.text });
    if (ex.response)
        x = screen.text(x + 2, row1, fmtBytes(Buffer.byteLength(ex.response.body)), { fg: T.dim });
    screen.text(x + 2, row1, trunc(ex.title, Math.max(0, r.w - x - 34)), {
        fg: T.faint,
    });
    const mkChip = (label, fn, on = false) => {
        const text = ` ${label} `;
        const rect = { x: 0, y: row1, w: text.length, h: 1 };
        chipX -= text.length + 1;
        rect.x = chipX;
        screen.text(chipX, row1, text, {
            fg: on ? T.dark : hov(rect) ? T.text : T.dim,
            bg: on ? T.accent2 : hov(rect) ? T.bar2 : T.bar,
        });
        onClick(rect, fn);
    };
    let chipX = r.x + r.w - 1;
    mkChip("y salin", copyExchange);
    mkChip(`m mask ${insp.mask ? "ON" : "off"}`, () => (insp.mask = !insp.mask), insp.mask);
    mkChip("s simpan", () => {
        void saveHttpEvents();
    });
    const bodyR = { x: r.x, y: r.y + 2, w: r.w - 1, h: r.h - 2 };
    const lines = inspectorLines(ex, bodyR.w - 2);
    insp.pageH = bodyR.h;
    const max = Math.max(0, lines.length - bodyR.h);
    if (insp.tail)
        insp.scroll = max;
    insp.scroll = clamp(insp.scroll, 0, max);
    if (insp.scroll >= max)
        insp.tail = true;
    withClip(bodyR, () => {
        for (let i = 0; i < bodyR.h; i++) {
            const l = lines[insp.scroll + i];
            if (l)
                drawLine(bodyR.x + 1, bodyR.y + i, l, 1, T.bg);
        }
        const pending = !ex.response && !ex.failure;
        if (!pending &&
            ex.response &&
            t - (ex.wall1 ?? 0) < 650 &&
            Math.floor(t / 90) % 2 === 0) {
            const iy = Math.min(bodyR.h - 1, lines.length - insp.scroll);
            screen.text(bodyR.x + 1, bodyR.y + Math.max(0, iy), "♥", {
                fg: T.accent,
            });
        }
    });
    drawScrollbar(r.x + r.w - 1, bodyR.y, bodyR.h, lines.length, insp.scroll);
}
function drawTopBar() {
    const W = screen.w;
    const t = Date.now();
    screen.fill({ x: 0, y: 0, w: W, h: 1 }, T.bar);
    const brand = " ♡ GOPAY ♡ ";
    const head = ((t / 70) % (brand.length + 16)) - 4;
    let x = 0;
    for (let i = 0; i < brand.length; i++) {
        const glow = Math.max(0, 1 - Math.abs(i - head) / 3);
        x = screen.text(x, 0, brand[i], {
            fg: T.dark,
            bg: mix(T.accent, 0xfff2a8, glow * 0.7),
            b: true,
        });
    }
    x = screen.text(x, 0, " Merchant Desk ✿ ", { fg: T.text, b: true });
    x += 1;
    crumbs.forEach((c, i) => {
        const last = i === crumbs.length - 1;
        x = screen.text(x, 0, c, { fg: last ? T.accent : T.dim, b: last });
        if (!last)
            x = screen.text(x, 0, " ❯ ", { fg: T.faint });
    });
    const clock = new Date()
        .toLocaleTimeString("id-ID", { hour12: false })
        .replace(/\./g, ":");
    const pulse = (Math.sin(t / 380) + 1) / 2;
    let rx = W - clock.length - 2;
    screen.text(rx, 0, clock, { fg: T.dim });
    const pills = [
        ["Merchant", hasMerchantSession()],
        ["Wallet", hasCustomerSession()],
        ["GoBiz", hasGobizSession()],
    ];
    for (let i = pills.length - 1; i >= 0; i--) {
        const [name, on] = pills[i];
        rx -= name.length + 4;
        if (rx > x + 2)
            screen.text(rx, 0, `${on ? "♥" : "♡"} ${name}`, {
                fg: on ? mix(T.ok, T.accent, pulse * 0.6) : T.faint,
                b: on,
            });
    }
    rx -= 18;
    if (rx > x + 2)
        screen.text(rx, 0, `Lokasi ${trunc(currentOutletId, 9)}`, { fg: T.dim });
    rx -= 12;
    if (rx > x + 2)
        screen.text(rx, 0, mascot(), { fg: T.accent, b: true });
}
function drawFooter() {
    const y = screen.h - 1;
    screen.fill({ x: 0, y, w: screen.w, h: 1 }, T.bar);
    const toggleFocus = () => {
        layout.focus = layout.focus === "display" ? "inspector" : "display";
    };
    let hints;
    if (layout.focus === "inspector") {
        hints = [
            { k: "↑↓", label: "scroll" },
            { k: "←→", label: "riwayat" },
            { k: "1-3", label: "tab" },
            { k: "m", label: "mask", fn: () => (insp.mask = !insp.mask) },
            { k: "y", label: "salin", fn: copyExchange },
            { k: "s", label: "simpan", fn: () => void saveHttpEvents() },
            { k: "Esc", label: "ke display", fn: () => (layout.focus = "display") },
        ];
    }
    else
        hints = scene.widget?.hints() ?? [];
    hints = [
        ...hints,
        {
            k: "Tab",
            label: layout.focus === "display" ? "intip" : "display",
            fn: toggleFocus,
        },
        { k: "F1", label: "bantuan", fn: () => (help.open = true) },
        { k: "^C", label: "keluar" },
    ];
    let x = 1;
    for (const h of hints) {
        const kw = h.k.length + 2;
        const total = kw + 1 + h.label.length;
        if (x + total > screen.w - 2)
            break;
        const rect = { x, y, w: total, h: 1 };
        const hv = !!h.fn && hov(rect);
        screen.text(x, y, ` ${h.k} `, {
            fg: hv ? T.dark : T.text,
            bg: hv ? T.accent : T.line,
            b: true,
        });
        screen.text(x + kw, y, " " + h.label, { fg: hv ? T.accent : T.dim });
        if (h.fn)
            onClick(rect, h.fn);
        x += total + 2;
    }
}
function drawToasts() {
    const now = Date.now();
    for (let i = toasts.length - 1; i >= 0; i--)
        if (now - toasts[i].born > 2600)
            toasts.splice(i, 1);
    toasts.forEach((tt, i) => {
        const text = ` ${tt.tone === "err" ? "✗" : tt.tone === "warn" ? "!" : "♥"} ${tt.text} `;
        const age = now - tt.born;
        const slide = Math.round(Math.max(0, 1 - age / 220) * (text.length + 2));
        const c = toneColor(tt.tone === "dim" ? "info" : tt.tone);
        const fade = age > 2200 ? 1 - (age - 2200) / 400 : 1;
        screen.text(screen.w - text.length - 2 + slide, layout.display.y + 1 + i, text, {
            fg: mix(T.panel, mix(c, T.text, 0.35), fade),
            bg: mix(T.panel, c, 0.25 * fade),
            b: true,
        });
    });
}
function drawRipples() {
    const now = Date.now();
    for (let i = ripples.length - 1; i >= 0; i--)
        if (now - ripples[i].t > 420)
            ripples.splice(i, 1);
    for (const rp of ripples) {
        const a = (now - rp.t) / 420;
        const rad = a * 7;
        for (let dy = -5; dy <= 5; dy++) {
            for (let dx = -12; dx <= 12; dx++) {
                const d = Math.sqrt((dx / 2) * (dx / 2) + dy * dy);
                if (Math.abs(d - rad) < 0.9)
                    screen.tint(rp.x + dx, rp.y + dy, T.accent2, 0.5 * (1 - a));
            }
        }
        if (a < 0.7) {
            const hx = rp.x, hy = rp.y - Math.floor(a * 3);
            if (hx >= 0 && hy >= 0 && hx < screen.w && hy < screen.h) {
                const i2 = hy * screen.w + hx;
                screen.ch[i2] = "♥";
                screen.fg[i2] = mix(T.accent, T.bg, a);
            }
        }
    }
}
function drawHelp() {
    const rows = [
        ["Navigasi", "↑↓ / j k pilih · ⏎ buka · Esc kembali · 1-9 pintasan menu"],
        ["Fokus", "Tab pindah Display ⇄ Intip · klik panel untuk fokus"],
        ["Input", "ketik langsung · ^U/^W/^A/^E edit · paste didukung · Esc batal"],
        ["Intip", "↑↓ PgUp PgDn Home End scroll · ←→ riwayat · 1 2 3 tab"],
        ["", "m mask rahasia · y salin (clipboard OSC52) · s simpan HTTP events"],
        ["Layout", "seret garis pemisah dengan mouse · Ctrl/Alt+↑↓ ubah ukuran"],
        [
            "Mouse",
            "klik · hover · roda scroll (di panel yang dikursori) · klik kartu = buka di panel intip",
        ],
        ["Terminal", "Shift+drag = seleksi teks bawaan terminal · ^L gambar ulang"],
    ];
    const w = Math.min(screen.w - 4, 92);
    const h = rows.length + 4;
    const x = Math.floor((screen.w - w) / 2), y = Math.max(1, Math.floor((screen.h - h) / 2));
    screen.fill({ x, y, w, h }, T.bar2);
    screen.text(x, y, "╭" + "─".repeat(w - 2) + "╮", { fg: T.accent });
    for (let i = 1; i < h - 1; i++) {
        screen.text(x, y + i, "│", { fg: T.accent });
        screen.text(x + w - 1, y + i, "│", { fg: T.accent });
    }
    screen.text(x, y + h - 1, "╰" + "─".repeat(w - 2) + "╯", { fg: T.accent });
    screen.text(x + 2, y + 1, "♡ BANTUAN · tekan tombol apa saja untuk menutup (◕‿◕)", {
        fg: T.accent,
        b: true,
    });
    rows.forEach(([k, v], i) => {
        screen.text(x + 2, y + 3 + i, k.padEnd(10), { fg: T.accent2, b: true });
        screen.text(x + 13, y + 3 + i, trunc(v, w - 15), { fg: T.text });
    });
}
function computeLayout() {
    const W = screen.w, H = screen.h;
    const avail = H - 2;
    const minD = 7, minI = 7;
    const dispH = clamp(Math.round(avail * layout.ratio), minD, Math.max(minD, avail - 1 - minI));
    layout.display = { x: 0, y: 1, w: W, h: dispH };
    layout.divider = { x: 0, y: 1 + dispH, w: W, h: 1 };
    layout.inspector = {
        x: 0,
        y: 2 + dispH,
        w: W,
        h: Math.max(0, avail - dispH - 1),
    };
}
let rendering = false;
function frame() {
    if (rendering)
        return;
    rendering = true;
    try {
        const W = stdout.columns || 80, H = stdout.rows || 24;
        if (W !== screen.w || H !== screen.h) {
            screen.resize(W, H);
            stdout.write("\x1b[2J");
        }
        screen.begin();
        clickables.length = 0;
        if (W < 64 || H < 18) {
            const msg = "Terminalnya kekecilan nih (min 64×18) (╥_╥)";
            screen.text(Math.max(0, Math.floor((W - msg.length) / 2)), Math.floor(H / 2), msg, { fg: T.accent, b: true });
        }
        else {
            computeLayout();
            drawTopBar();
            drawDisplay(layout.display);
            drawDivider(layout.divider);
            drawInspector(layout.inspector);
            drawFooter();
            drawToasts();
            if (help.open)
                drawHelp();
        }
        drawRipples();
        screen.flush();
    }
    catch (error) {
        leaveTui();
        console.error(error);
        process.exit(1);
    }
    finally {
        rendering = false;
    }
}
let scheduled = false;
function requestRender() {
    if (scheduled)
        return;
    scheduled = true;
    setImmediate(() => {
        scheduled = false;
        frame();
    });
}
function inspectorKey(e) {
    const k = e.key;
    const scrollBy = (d) => {
        insp.tail = false;
        insp.scroll = Math.max(0, insp.scroll + d);
    };
    if (k === "up" || k === "k")
        scrollBy(-1);
    else if (k === "down" || k === "j")
        scrollBy(1);
    else if (k === "pageup")
        scrollBy(-insp.pageH + 1);
    else if (k === "pagedown" || k === " ")
        scrollBy(insp.pageH - 1);
    else if (k === "home" || k === "g") {
        insp.tail = false;
        insp.scroll = 0;
    }
    else if (k === "end")
        insp.tail = true;
    else if (k === "left" || k === "h")
        selectExchange(insp.sel - 1);
    else if (k === "right" || k === "l")
        selectExchange(insp.sel + 1);
    else if (k === "1" || k === "2" || k === "3") {
        insp.tab = k === "1" ? "all" : k === "2" ? "req" : "res";
        insp.scroll = 0;
        insp.tail = true;
    }
    else if (k === "m")
        insp.mask = !insp.mask;
    else if (k === "y")
        copyExchange();
    else if (k === "s")
        void saveHttpEvents();
    else if (k === "escape" || k === "enter")
        layout.focus = "display";
}
function onKey(e) {
    if (help.open) {
        help.open = false;
        return;
    }
    if (e.ctrl && e.key === "c") {
        void quit(0);
        return;
    }
    if (e.key === "f1" || (e.alt && e.key === "h")) {
        help.open = true;
        return;
    }
    if (e.ctrl && e.key === "l") {
        screen.invalidate();
        stdout.write("\x1b[2J");
        return;
    }
    if ((e.ctrl || e.alt) && (e.key === "up" || e.key === "down")) {
        layout.ratio = clamp(layout.ratio + (e.key === "up" ? -0.04 : 0.04), 0.2, 0.8);
        return;
    }
    if (e.key === "tab") {
        layout.focus = layout.focus === "display" ? "inspector" : "display";
        return;
    }
    if (layout.focus === "inspector")
        inspectorKey(e);
    else
        scene.widget?.key(e);
}
function onMouse(e) {
    mouse.x = e.x;
    mouse.y = e.y;
    if (help.open) {
        if (e.action === "down")
            help.open = false;
        return;
    }
    if (e.action === "down" && e.button === 0) {
        ripples.push({ x: e.x, y: e.y, t: Date.now() });
        if (inRect(layout.divider, e.x, e.y)) {
            layout.dragging = true;
            return;
        }
        for (let i = clickables.length - 1; i >= 0; i--) {
            if (inRect(clickables[i].rect, e.x, e.y)) {
                clickables[i].fn();
                return;
            }
        }
        layout.focus = inRect(layout.inspector, e.x, e.y) ? "inspector" : "display";
    }
    else if (e.action === "up") {
        layout.dragging = false;
    }
    else if (e.action === "drag" || e.action === "move") {
        if (layout.dragging && e.action === "drag") {
            layout.ratio = clamp((e.y - 1) / Math.max(1, screen.h - 2), 0.2, 0.8);
        }
        else
            scene.widget?.mouse?.(e);
    }
    else if (e.action === "wheel") {
        if (inRect(layout.inspector, e.x, e.y) ||
            inRect(layout.divider, e.x, e.y)) {
            insp.tail = false;
            insp.scroll = Math.max(0, insp.scroll + e.wheel * 3);
        }
        else if (scene.widget?.wheel?.(e.wheel)) {
        }
        else
            scene.blockScroll = Math.max(0, scene.blockScroll - e.wheel * 3);
    }
}
function onInput(e) {
    if (e.type === "key")
        onKey(e);
    else if (e.type === "mouse")
        onMouse(e);
    else if (!help.open)
        scene.widget?.paste?.(e.text);
}
let tuiActive = false;
let ticker;
function enterTui() {
    if (tuiActive)
        return;
    tuiActive = true;
    stdout.write("\x1b[?1049h\x1b[?25l\x1b[?1000h\x1b[?1002h\x1b[?1003h\x1b[?1006h\x1b[?2004h\x1b]0;♡ GoPay Merchant Desk ♡\x07");
    stdin.setRawMode(true);
    stdin.setEncoding("utf8");
    stdin.resume();
    stdin.on("data", (d) => {
        parseInput(d, onInput);
        requestRender();
    });
    stdout.on("resize", () => {
        screen.invalidate();
        requestRender();
    });
    ticker = setInterval(frame, 50);
}
function leaveTui() {
    if (!tuiActive)
        return;
    tuiActive = false;
    if (ticker)
        clearInterval(ticker);
    stdout.write("\x1b[?2004l\x1b[?1006l\x1b[?1003l\x1b[?1002l\x1b[?1000l\x1b[?25h\x1b[0m\x1b[?1049l");
    try {
        stdin.setRawMode(false);
    }
    catch {
    }
    stdin.pause();
}
async function quit(code = 0) {
    try {
        await saveSession();
    }
    catch {
    }
    leaveTui();
    process.exit(code);
}
process.on("exit", leaveTui);
process.on("SIGINT", () => void quit(0));
process.on("SIGTERM", () => void quit(0));
process.on("uncaughtException", (error) => {
    leaveTui();
    console.error(error);
    process.exit(1);
});
process.on("unhandledRejection", (error) => {
    leaveTui();
    console.error(error);
    process.exit(1);
});
const sessionPath = process.env.GOPAY_SESSION_PATH || join(process.cwd(), ".gopay-session.json");
const temporarySessionPath = sessionPath + ".tmp";
const bases = {
    gma: process.env.GMA_BASE_URL || Gma.GMA_BASE_URL,
    auth: process.env.AUTH_BASE_URL || Gma.AUTH_BASE_URL,
    customerWeb: process.env.CUSTOMER_WEB_BASE_URL || Gma.CUSTOMER_WEB_BASE_URL,
    customerRefresh: process.env.CUSTOMER_REFRESH_TOKEN_BASE_URL ||
        process.env.AUTH_BASE_URL ||
        Gma.AUTH_BASE_URL,
    customerIdentity: process.env.CUSTOMER_IDENTITY_BASE_URL || Gma.CUSTOMER_IDENTITY_BASE_URL,
    gobiz: process.env.GOBIZ_BASE_URL || Gma.GOBIZ_BASE_URL,
};
const authClientId = "gopay:gopay-merchant:mobile";
const authClientSecret = "BnJ7nRdpAQsnfRU0PzlyXpGWKvpK16";
const nativeFetch = globalThis.fetch.bind(globalThis);
const inspectedFetch = async (input, init) => {
    const request = new Request(input, init);
    const requestBody = request.method === "GET" || request.method === "HEAD"
        ? ""
        : await request.clone().text();
    const ex = {
        id: ++exSeq,
        title: activeHttp?.title ?? "HTTP",
        request: {
            method: request.method,
            url: request.url,
            headers: Array.from(request.headers.entries()).map(([n, v]) => `${n}: ${v}`),
            body: requestBody,
        },
        wall0: Date.now(),
    };
    history.push(ex);
    insp.sel = history.length - 1;
    insp.scroll = 0;
    insp.tail = true;
    for (const b of scene.blocks)
        if (b.kind === "card" && b.state === "pending")
            b.exIds.push(ex.id);
    try {
        const response = await nativeFetch(request);
        ex.response = {
            status: response.status,
            statusText: response.statusText,
            headers: Array.from(response.headers.entries()).map(([n, v]) => `${n}: ${v}`),
            body: await response.clone().text(),
        };
        ex.wall1 = Date.now();
        ex.ms = ex.wall1 - ex.wall0;
        lastResult = { tone: response.ok ? "ok" : "err", at: ex.wall1 };
        return response;
    }
    catch (error) {
        ex.failure = String(error);
        ex.wall1 = Date.now();
        ex.ms = ex.wall1 - ex.wall0;
        lastResult = { tone: "err", at: ex.wall1 };
        throw error;
    }
};
globalThis.fetch = inspectedFetch;
function freshSession() {
    return {
        tokens: {
            gma: { accessToken: "", refreshToken: "" },
            gopayCustomer: { accessToken: "", refreshToken: "", identityToken: "" },
            gobizWeb: { accessToken: "", refreshToken: "" },
        },
        outletId: Gma.DEFAULT_OUTLET,
        sessionId: crypto.randomUUID(),
        uniqueId: crypto.randomBytes(8).toString("hex"),
        deviceToken: "",
        nativeDeviceToken: "",
        webDeviceToken: "",
    };
}
let session = freshSession();
let sessionLoaded = false;
try {
    session = JSON.parse(await readFile(sessionPath, "utf8"));
    sessionLoaded = true;
}
catch {
    session = freshSession();
}
const client = new Gma.GopayClient({
    tokens: session.tokens,
    outletId: session.outletId,
    sessionId: session.sessionId,
    uniqueId: session.uniqueId,
    deviceToken: session.deviceToken,
    nativeDeviceToken: session.nativeDeviceToken,
    webDeviceToken: session.webDeviceToken,
    gmaBaseUrl: bases.gma,
    authBaseUrl: bases.auth,
    customerWebBaseUrl: bases.customerWeb,
    customerRefreshTokenBaseUrl: bases.customerRefresh,
    customerIdentityBaseUrl: bases.customerIdentity,
    goBizBaseUrl: bases.gobiz,
});
const gma = client.GMA();
const customer = client.GopayCustomer();
const gobiz = client.GobizWeb();
let currentOutletId = session.outletId;
let saveQueue = Promise.resolve();
function saveSession() {
    session.tokens = client.tokens;
    session.outletId = currentOutletId;
    const savedText = JSON.stringify(session, null, 2) + "\n";
    saveQueue = saveQueue
        .then(async () => {
        await mkdir(dirname(sessionPath), { recursive: true });
        await writeFile(temporarySessionPath, savedText, {
            encoding: "utf8",
            mode: 0o600,
        });
        await chmod(temporarySessionPath, 0o600);
        await rename(temporarySessionPath, sessionPath);
        toast("Sesi tersimpan");
    })
        .catch(() => {
        toast(`Tidak bisa menyimpan sesi: ${sessionPath}`, "err");
    });
    return saveQueue;
}
client.ev.on("client:token:update", () => {
    void saveSession();
});
function markShown(error) {
    if (typeof error === "object" && error !== null)
        shownErrors.add(error);
}
async function httpEvent(event) {
    const card = {
        kind: "card",
        title: event.title,
        details: event.details,
        state: "pending",
        body: "",
        ms: 0,
        born: Date.now(),
        exIds: [],
    };
    scene.blocks.push(card);
    scene.blockScroll = 0;
    activeHttp = { title: event.title };
    const startedAt = Date.now();
    try {
        const response = await event.call();
        const exchange = history.find((candidate) => candidate.id === card.exIds[card.exIds.length - 1]);
        if (!exchange)
            throw new Error("Operasi selesai tanpa request HTTP.");
        card.state = "ok";
        card.body = `${event.present(response)}`;
        card.ms = Date.now() - startedAt;
        card.status = exchange.response?.status;
        activeHttp = undefined;
        await saveSession();
        return response;
    }
    catch (error) {
        card.ms = Date.now() - startedAt;
        const exchange = history.find((candidate) => candidate.id === card.exIds[card.exIds.length - 1]);
        card.status = exchange?.response?.status;
        const apiError = error;
        const expected = exchange ? event.explainFailure?.(apiError) : undefined;
        card.state = expected ? "warn" : "err";
        card.body = expected || String(error);
        activeHttp = undefined;
        markShown(error);
        throw error;
    }
}
async function runTask(item) {
    const isTask = item.pauseAfter !== false;
    scene.blocks = [];
    scene.blockScroll = 0;
    setTitle(item.title, item.description);
    if (isTask)
        crumbs.push(item.title);
    let tone = "ok";
    try {
        await item.run();
    }
    catch (error) {
        if (error instanceof CancelError) {
            if (isTask)
                crumbs.pop();
            return;
        }
        if (!(typeof error === "object" &&
            error !== null &&
            shownErrors.has(error)))
            note(String(error), "err");
        tone = "err";
    }
    if (isTask) {
        try {
            await pauseWidget(tone);
        }
        finally {
            crumbs.pop();
        }
    }
}
async function menu(title, subtitle, items, backLabel = "Kembali") {
    crumbs.push(title);
    try {
        while (true) {
            scene.blocks = [];
            setTitle(title, subtitle);
            const i = await runWidget((done) => new MenuWidget(items, backLabel, done));
            if (i < 0)
                return;
            await runTask(items[i]);
        }
    }
    finally {
        crumbs.pop();
    }
}
function hasMerchantSession() {
    return Boolean(client.tokens.gma.accessToken);
}
function hasCustomerSession() {
    return Boolean(client.tokens.gopayCustomer.accessToken);
}
function hasGobizSession() {
    return Boolean(client.tokens.gobizWeb.accessToken);
}
async function connectMerchantAccount() {
    const phoneInput = await ask("Nomor ponsel GoPay Merchant (boleh 08…, 8…, atau +62…)");
    let phone = phoneInput.replace(/\D/g, "");
    if (phone.startsWith("62"))
        phone = phone.slice(2);
    if (phone.startsWith("0"))
        phone = phone.slice(1);
    if (!/^\d{8,15}$/.test(phone)) {
        throw new Error("Masukkan nomor ponsel Indonesia yang valid.");
    }
    const eligibility = await httpEvent({
        title: "Memeriksa akun merchant",
        method: "POST",
        baseUrl: bases.gma,
        path: "/api/v2/login/eligibility",
        details: "Nomor ponsel: disembunyikan",
        call: () => gma.checkMerchantLogin({ phone }),
        present: (response) => `Akun dapat melanjutkan: ${response.success ? "ya" : "tidak"}`,
    });
    if (!eligibility.success) {
        throw new Error("Akun ini belum bisa melanjutkan proses masuk.");
    }
    const verificationMethodNames = {
        otp_wa: "WhatsApp (kode via WA)",
        otp_sms: "SMS",
        otp_email: "Email",
    };
    const transactionId = crypto.randomUUID();
    const methods = await httpEvent({
        title: "Menyiapkan kode masuk",
        method: "POST",
        baseUrl: bases.auth,
        path: "/goto-auth/login/methods",
        details: "Nomor ponsel: disembunyikan",
        call: () => gma.getMerchantLoginOptions({
            request: {
                phone_number: phone,
                country_code: "+62",
                email: "",
                device_verification_token_id: "",
                client_id: authClientId,
                client_secret: authClientSecret,
            },
            transactionId,
        }),
        present: (response) => {
            const availableMethodNames = response.data.methods
                .map((method) => verificationMethodNames[method] ?? method)
                .join(", ");
            const defaultMethod = response.data.default_method;
            const suggestedMethodName = defaultMethod
                ? (verificationMethodNames[defaultMethod] ?? defaultMethod)
                : "tidak ditentukan layanan";
            return `Metode dari layanan: ${availableMethodNames}\nDisarankan: ${suggestedMethodName}`;
        },
    });
    if (!methods.success) {
        throw new Error("Metode masuk tidak tersedia untuk akun ini.");
    }
    const defaultMethod = methods.data.default_method;
    const verificationMethods = defaultMethod && !methods.data.methods.includes(defaultMethod)
        ? [defaultMethod, ...methods.data.methods]
        : methods.data.methods;
    const verificationMethod = await chooseFrom("Pilih cara menerima kode masuk:", verificationMethods, (method) => {
        const label = verificationMethodNames[method] ?? method;
        if (method === defaultMethod)
            return `${label} · disarankan`;
        return label;
    });
    const initiation = await httpEvent({
        title: "Mengirim kode masuk",
        method: "POST",
        baseUrl: bases.auth,
        path: "/cvs/v1/initiate",
        details: `Nomor ponsel: disembunyikan\n` +
            `Cara menerima kode: ${verificationMethodNames[verificationMethod] ?? verificationMethod}`,
        call: () => gma.sendLoginCode({
            request: {
                verification_id: methods.data.verification_id,
                flow: "login_1fa",
                verification_method: verificationMethod,
                country_code: "+62",
                email_address: null,
                client_id: authClientId,
                phone_number: phone,
                client_secret: authClientSecret,
                is_multiple_method: methods.data.is_multiple_method ?? null,
                device_verification_token_id: null,
            },
            transactionId,
        }),
        present: (response) => `Kode masuk dikirim.\nPanjang kode: ${response.data.otp_length ?? "sesuai pesan yang diterima"}`,
    });
    if (!initiation.data.otp_token && !initiation.data.challenge_id) {
        throw new Error("Layanan tidak mengirim detail kode masuk yang diperlukan.");
    }
    const otp = await askSecret("Masukkan kode yang kamu terima");
    const verificationData = initiation.data.otp_token
        ? { otp, otp_token: initiation.data.otp_token }
        : { otp, challenge_id: initiation.data.challenge_id };
    const verified = await httpEvent({
        title: "Memeriksa kode masuk",
        method: "POST",
        baseUrl: bases.auth,
        path: "/cvs/v1/verify",
        details: "Nomor ponsel dan kode: disembunyikan",
        call: () => gma.verifyLoginCode({
            request: {
                client_id: authClientId,
                client_secret: authClientSecret,
                flow: "login_1fa",
                verification_method: verificationMethod,
                verification_id: methods.data.verification_id,
                data: verificationData,
            },
            transactionId,
        }),
        present: () => "Kode diterima. Melanjutkan proses masuk.",
    });
    const verificationToken = (verified.data.verification_token ?? verified.data["2fa_token"]).replace(/^Bearer\s+/i, "");
    const accountList = await httpEvent({
        title: "Memuat profil usaha",
        method: "POST",
        baseUrl: bases.auth,
        path: "/goto-auth/accountlist",
        details: "Mencari profil usaha yang terhubung dengan akun ini.",
        call: () => gma.listMerchantAccounts({
            request: { client_id: authClientId, client_secret: authClientSecret },
            verificationToken,
            transactionId,
        }),
        present: (response) => `Profil usaha tersedia: ${response.data.account_list.length}\nKode verifikasi: disembunyikan`,
    });
    const selectedAccount = await chooseFrom("Pilih profil usaha:", accountList.data.account_list, (account) => `Profil ${account.account_id}`);
    try {
        const exchanged = await httpEvent({
            title: "Menyelesaikan proses masuk",
            method: "POST",
            baseUrl: bases.auth,
            path: "/goto-auth/token",
            details: `Profil usaha: ${selectedAccount.account_id}\nAkses akun: disembunyikan`,
            call: () => gma.completeMerchantSignIn({
                request: {
                    grant_type: "cvs",
                    account_id: selectedAccount.account_id,
                    token: accountList.data["1fa_token"],
                    client_id: authClientId,
                    client_secret: authClientSecret,
                    ext_user_token: null,
                },
                options: { transactionId },
            }),
            present: () => "Akun merchant tersambung ♡\nNilai akses disimpan dengan aman.",
            explainFailure: (error) => error.service === "auth" &&
                error.status === 403 &&
                error.code === "auth:error:need_2fa"
                ? "Akun meminta satu langkah keamanan tambahan.\nLanjutkan dengan kode yang dikirim."
                : undefined,
        });
        if (exchanged.data.device_token) {
            session.deviceToken = exchanged.data.device_token;
            session.nativeDeviceToken = exchanged.data.device_token;
        }
    }
    catch (error) {
        const apiError = error;
        if (apiError.service !== "auth" ||
            apiError.status !== 403 ||
            apiError.code !== "auth:error:need_2fa") {
            throw error;
        }
        const challenge = apiError.body.data;
        const twoFactorMethods = challenge.methods ?? [];
        const defaultTwoFactorMethod = challenge.default_method || twoFactorMethods[0] || "";
        const twoFactorVerificationId = challenge.verification_id || "";
        const twoFactorToken = challenge["2fa_token"] || challenge.two_fa_token || "";
        if (!defaultTwoFactorMethod ||
            !twoFactorVerificationId ||
            !twoFactorToken) {
            throw error;
        }
        const twoFactorMethodOptions = twoFactorMethods.includes(defaultTwoFactorMethod)
            ? twoFactorMethods
            : [defaultTwoFactorMethod, ...twoFactorMethods];
        const twoFactorMethod = await chooseFrom("Pilih cara menerima kode keamanan tambahan:", twoFactorMethodOptions, (method) => `${verificationMethodNames[method] ?? method}` +
            `${method === defaultTwoFactorMethod ? " · disarankan" : ""}`);
        const isMultipleTwoFactorMethod = typeof challenge.is_multiple_method === "boolean"
            ? challenge.is_multiple_method
            : twoFactorMethods.length > 1
                ? true
                : null;
        await finishTwoFactorLogin({
            phone,
            transactionId,
            verificationId: twoFactorVerificationId,
            verificationMethod: twoFactorMethod,
            isMultipleMethod: isMultipleTwoFactorMethod,
            twoFactorToken,
        });
        return;
    }
    sessionLoaded = true;
    customer.useCredentials({
        accessToken: "",
        refreshToken: "",
        identityToken: "",
    });
    await saveSession();
}
async function finishTwoFactorLogin(options) {
    const initiation = await httpEvent({
        title: "Mengirim kode keamanan tambahan",
        method: "POST",
        baseUrl: bases.auth,
        path: "/cvs/v1/initiate",
        details: "Nomor ponsel: disembunyikan\nKode keamanan: dikirim",
        call: () => gma.sendLoginCode({
            request: {
                verification_id: options.verificationId,
                flow: "login_2fa",
                verification_method: options.verificationMethod,
                country_code: "+62",
                email_address: null,
                client_id: authClientId,
                phone_number: options.phone,
                client_secret: authClientSecret,
                is_multiple_method: options.isMultipleMethod,
                device_verification_token_id: null,
                "2fa_token": options.twoFactorToken,
            },
            transactionId: options.transactionId,
        }),
        present: (response) => `Kode tambahan dikirim.\nPanjang kode: ${response.data.otp_length ?? "sesuai pesan yang diterima"}`,
    });
    if (!initiation.data.otp_token && !initiation.data.challenge_id) {
        throw new Error("Layanan tidak mengirim detail kode keamanan tambahan.");
    }
    const otp = await askSecret("Masukkan kode keamanan tambahan");
    const verificationData = initiation.data.otp_token
        ? { otp, otp_token: initiation.data.otp_token }
        : { otp, challenge_id: initiation.data.challenge_id };
    const verified = await httpEvent({
        title: "Memeriksa kode keamanan tambahan",
        method: "POST",
        baseUrl: bases.auth,
        path: "/cvs/v1/verify",
        details: `Kode: disembunyikan`,
        call: () => gma.verifyLoginCode({
            request: {
                client_id: authClientId,
                client_secret: authClientSecret,
                flow: "login_2fa",
                verification_method: options.verificationMethod,
                verification_id: options.verificationId,
                data: verificationData,
            },
            transactionId: options.transactionId,
        }),
        present: () => "Kode keamanan diterima.",
    });
    const verificationToken = (verified.data.verification_token ?? verified.data["2fa_token"]).replace(/^Bearer\s+/i, "");
    const exchanged = await httpEvent({
        title: "Menyelesaikan proses masuk",
        method: "POST",
        baseUrl: bases.auth,
        path: "/goto-auth/token",
        details: "Menyelesaikan verifikasi keamanan akun.",
        call: () => gma.completeMerchantSignIn({
            request: {
                grant_type: "challenge",
                token: options.twoFactorToken,
                client_id: authClientId,
                client_secret: authClientSecret,
                ext_user_token: null,
            },
            options: {
                transactionId: options.transactionId,
                verificationToken,
            },
        }),
        present: () => "Akun merchant tersambung ♡\nNilai akses disimpan dengan aman.",
    });
    if (exchanged.data.device_token) {
        session.deviceToken = exchanged.data.device_token;
        session.nativeDeviceToken = exchanged.data.device_token;
    }
    sessionLoaded = true;
    customer.useCredentials({
        accessToken: "",
        refreshToken: "",
        identityToken: "",
    });
    await saveSession();
}
async function ensureMerchantAccount() {
    if (hasMerchantSession())
        return;
    note("Hubungkan akun GoPay Merchant dulu yaw untuk melanjutkan ♡", "warn");
    await connectMerchantAccount();
}
async function connectCustomerWallet() {
    await ensureMerchantAccount();
    if (!client.tokens.gma.refreshToken) {
        throw new Error("Hubungkan ulang GoPay Merchant untuk menyiapkan GoPay Wallet.");
    }
    const refreshed = await httpEvent({
        title: "Menghubungkan GoPay Wallet",
        method: "POST",
        baseUrl: bases.customerRefresh,
        path: "/goto-auth/token",
        details: "Menyiapkan Wallet dari akun merchant yang sudah terhubung. Nilai akses disembunyikan.",
        call: () => customer.refreshWalletSession({
            client_id: authClientId,
            client_secret: authClientSecret,
            ext_user_token: "",
            grant_type: "refresh_token",
            token: client.tokens.gma.refreshToken,
        }),
        present: () => "GoPay Wallet siap digunakan ♡\nNilai akses disimpan dengan aman.",
    });
    if (refreshed.data.device_token) {
        session.deviceToken = refreshed.data.device_token;
        session.webDeviceToken = refreshed.data.device_token;
    }
    sessionLoaded = true;
    await saveSession();
}
async function ensureCustomerWallet() {
    if (hasCustomerSession())
        return;
    note("Menyiapkan akses GoPay Wallet… sebentar yaw ✧", "warn");
    await connectCustomerWallet();
}
async function connectGobizAccount() {
    const email = await ask("Email akun GoBiz");
    const requested = await httpEvent({
        title: "Memulai proses masuk GoBiz",
        method: "POST",
        baseUrl: bases.gobiz,
        path: "/goid/login/request",
        details: "Email: disembunyikan",
        call: () => gobiz.startSignIn({ email }),
        present: (response) => `Permintaan diterima: ${response.success ? "ya" : "tidak"}\n` +
            `Catatan: ${response.errors.map((error) => error.message).join("; ") || "tidak ada"}`,
    });
    if (!requested.success) {
        throw new Error("GoBiz belum bisa melanjutkan proses masuk.");
    }
    const password = await askSecret("Kata sandi GoBiz");
    await httpEvent({
        title: "Menghubungkan akun GoBiz",
        method: "POST",
        baseUrl: bases.gobiz,
        path: "/goid/token",
        details: "Email dan kata sandi: disembunyikan",
        call: () => gobiz.signIn({ email, password }),
        present: () => "Akun GoBiz tersambung ♡\nNilai akses disimpan dengan aman.",
    });
    sessionLoaded = true;
    await saveSession();
}
async function ensureGobizAccount() {
    if (hasGobizSession())
        return;
    note("Hubungkan akun GoBiz dulu yaw untuk membuka laporan ✿", "warn");
    await connectGobizAccount();
}
function statusRows() {
    return [
        [
            "GoPay Merchant",
            hasMerchantSession() ? "♥ Terhubung" : "♡ Belum terhubung",
        ],
        [
            "GoPay Wallet",
            hasCustomerSession() ? "♥ Siap digunakan" : "♡ Disiapkan saat dibutuhkan",
        ],
        ["GoBiz", hasGobizSession() ? "♥ Terhubung" : "♡ Belum terhubung"],
        ["File sesi", sessionPath],
        ["Sesi dimuat", sessionLoaded ? "ya" : "belum"],
    ];
}
async function showMerchantAndOutlets() {
    await ensureMerchantAccount();
    const profile = await httpEvent({
        title: "Ringkasan usaha",
        method: "GET",
        baseUrl: bases.gma,
        path: "/api/profile",
        details: `Outlet aktif: ${currentOutletId}`,
        call: () => gma.getBusinessProfile({ outletId: currentOutletId }),
        present: (response) => [
            `Usaha: ${response.data.merchant.outlet_name}`,
            `Pemilik: ${response.data.user.full_name}`,
            `Email: ${response.data.user.email}`,
            `Lokasi: ${response.data.merchant.outlet_city}`,
            `Status verifikasi: ${response.data.merchant.kyc_status}`,
        ].join("\n"),
    });
    const outlets = await httpEvent({
        title: "Lokasi usaha",
        method: "GET",
        baseUrl: bases.gma,
        path: "/api/outlets",
        details: "Memuat lokasi usaha yang tersedia untuk akun ini.",
        call: () => gma.listBusinessLocations(),
        present: (response) => response.data.outlets
            .map((outlet) => `${outlet.outlet_name} · ${outlet.outlet_city} · ${outlet.id}`)
            .join("\n") || "Belum ada lokasi usaha.",
    });
    if (outlets.data.outlets.length > 1) {
        const selected = await chooseFrom("Pilih lokasi usaha yang aktif:", outlets.data.outlets, (outlet) => `${outlet.outlet_name} · ${outlet.outlet_city}`);
        currentOutletId = selected.id;
        gma.selectBusinessLocation({ outletId: selected.id });
        await saveSession();
        note(`Lokasi aktif: ${selected.outlet_name}`, "ok");
    }
    else if (outlets.data.outlets.length === 1) {
        const onlyOutlet = outlets.data.outlets[0];
        if (onlyOutlet) {
            currentOutletId = onlyOutlet.id;
            gma.selectBusinessLocation({ outletId: onlyOutlet.id });
            await saveSession();
        }
    }
    else {
        note(`Profil usaha: ${profile.data.merchant.outlet_name}`, "ok");
    }
}
async function createPaymentRequest() {
    await ensureMerchantAccount();
    const amount = await askNumber("Nominal pembayaran dalam rupiah");
    const label = await ask("Catatan untuk pembayaran (opsional)");
    const response = await httpEvent({
        title: "Membuat pembayaran QRIS",
        method: "POST",
        baseUrl: bases.gma,
        path: "/api/transactions/charge/qris-link",
        details: [
            `Nominal: ${formatIdr(amount)}`,
            `Catatan: ${label || "tanpa catatan"}`,
            `Lokasi usaha: ${currentOutletId}`,
        ].join("\n"),
        call: () => gma.createQRISPayment({
            grossAmount: amount,
            label,
            outletId: currentOutletId,
        }),
        present: (result) => [
            `Nominal: ${formatIdr(Number(result.data.gross_amount))}`,
            `Nomor pembayaran: ${result.data.order_id}`,
            `Status: ${result.data.transaction_status}`,
            `Berlaku sampai: ${result.data.expiry_time}`,
            `Link pembayaran: ${result.data.payment_link}`,
            `Kode QR: ${result.data.qr_string}`,
        ].join("\n"),
    });
    note(`Pembayaran ${response.data.order_id} siap dibagikan ♡`, "ok");
}
async function checkPayment() {
    await ensureMerchantAccount();
    const transactionId = await ask("Nomor transaksi");
    await httpEvent({
        title: "Status pembayaran",
        method: "GET",
        baseUrl: bases.gma,
        path: `/api/transactions/${encodeURIComponent(transactionId)}/status`,
        details: `Nomor transaksi: ${transactionId}\nLokasi usaha: ${currentOutletId}`,
        call: () => gma.checkPaymentStatus({
            transactionId,
            outletId: currentOutletId,
        }),
        present: (response) => [
            `Nomor pesanan: ${response.data.order_id}`,
            `Nominal: ${response.data.currency} ${response.data.gross_amount}`,
            `Status: ${response.data.transaction_status}`,
            `Waktu: ${response.data.transaction_time}`,
            `Berlaku sampai: ${response.data.expiry_time}`,
        ].join("\n"),
    });
    await httpEvent({
        title: "Rincian pembayaran",
        method: "GET",
        baseUrl: bases.gma,
        path: `/api/v1/unified-histories/transactions/${encodeURIComponent(transactionId)}`,
        details: `Nomor transaksi: ${transactionId}\nLokasi usaha: ${currentOutletId}`,
        call: () => gma.getPaymentDetails({ transactionId, outletId: currentOutletId }),
        present: (response) => [
            `Ringkasan: ${response.data.header.label}`,
            ...response.data.body.contents.flatMap((content) => content.type === "notif"
                ? [content.label]
                : [
                    content.label || "Rincian",
                    ...content.rows.map((row) => `${row.label || row.type}: ${row.value || ""}`),
                ]),
        ].join("\n"),
    });
}
async function refundPayment() {
    await ensureMerchantAccount();
    const transactionId = await ask("Nomor transaksi yang akan dikembalikan");
    const amount = await askNumber("Nominal pengembalian dalam rupiah");
    const reason = await ask("Alasan pengembalian");
    review("Periksa pengembalian", "Dana akan dikembalikan ke pelanggan", [
        ["Nomor transaksi", transactionId],
        ["Nominal", formatIdr(amount)],
        ["Alasan", reason || "—"],
    ], "err");
    if (!(await confirmWord("REFUND")))
        return;
    await httpEvent({
        title: "Mengembalikan pembayaran",
        method: "POST",
        baseUrl: bases.gma,
        path: "/api/transactions/refund",
        details: `Nomor transaksi: ${transactionId}\nNominal: ${formatIdr(amount)}\nAlasan: ${reason || "—"}`,
        call: () => gma.refundPayment({
            transactionId,
            amount,
            refundId: crypto.randomUUID(),
            reason,
            outletId: currentOutletId,
        }),
        present: (response) => [
            `Nomor pesanan: ${response.data.order_id}`,
            `Nominal dikembalikan: ${response.data.refund_amount}`,
            `Status pembayaran: ${response.data.transaction_status}`,
        ].join("\n"),
    });
}
async function cancelPayment() {
    await ensureMerchantAccount();
    const transactionId = await ask("Nomor pembayaran yang akan dibatalkan");
    review("Batalkan pembayaran", "Gunakan untuk pembayaran QRIS yang belum selesai", [["Nomor pembayaran", transactionId]], "warn");
    if (!(await confirmWord("BATAL")))
        return;
    await httpEvent({
        title: "Membatalkan pembayaran",
        method: "POST",
        baseUrl: bases.gma,
        path: `/api/transactions/${encodeURIComponent(transactionId)}/cancel`,
        details: `Nomor pembayaran: ${transactionId}\nLokasi usaha: ${currentOutletId}`,
        call: () => gma.cancelPayment({ transactionId, outletId: currentOutletId }),
        present: (response) => `Nomor pesanan: ${response.data.order_id}\nStatus: ${response.data.transaction_status}`,
    });
}
async function payoutInformation() {
    await ensureMerchantAccount();
    return httpEvent({
        title: "Saldo dan batas pencairan",
        method: "GET",
        baseUrl: bases.gma,
        path: "/api/v1/payout-confirm?wallet_type=qris",
        details: `Lokasi usaha: ${currentOutletId}\nJenis saldo: QRIS`,
        call: () => gma.reviewPayout({ outletId: currentOutletId, walletType: "qris" }),
        present: (response) => [
            `Saldo tersedia: ${formatIdr(response.data.effective_balance)}`,
            `Minimum pencairan: ${formatIdr(response.data.min_settlement_amount)}`,
            `Maksimum pencairan: ${formatIdr(response.data.max_settlement_amount)}`,
            `Rekening tujuan: ${response.data.payout_account.bank_name} · ` +
                response.data.payout_account.account_no,
            `Pemilik rekening: ${response.data.payout_account.owner_name}`,
            `Jadwal: ${response.data.payout_account.daily_schedule_time}`,
        ].join("\n"),
    });
}
async function requestPayout() {
    const confirmation = await payoutInformation();
    const amount = await askNumber("Nominal pencairan dalam rupiah", confirmation.data.max_settlement_amount);
    if (amount < confirmation.data.min_settlement_amount ||
        amount > confirmation.data.max_settlement_amount) {
        throw new Error("Nominal berada di luar batas pencairan yang ditampilkan.");
    }
    review("Periksa pencairan", "Dana akan dikirim ke rekening terdaftar", [
        ["Nominal", formatIdr(amount)],
        ["Rekening tujuan", confirmation.data.payout_account.bank_name],
        ["Nomor rekening", confirmation.data.payout_account.account_no],
        ["Pemilik rekening", confirmation.data.payout_account.owner_name],
    ]);
    if (!(await confirmWord(`CAIRKAN ${amount}`)))
        return;
    const submitted = await httpEvent({
        title: "Mengajukan pencairan",
        method: "POST",
        baseUrl: bases.gma,
        path: "/api/payouts/manual",
        details: `Nominal: ${formatIdr(amount)}\nLokasi usaha: ${currentOutletId}`,
        call: () => gma.requestPayout({ amount, outletId: currentOutletId }),
        present: (response) => `Permintaan pencairan dibuat.\nNomor pencairan: ${response.data.payout_id}`,
    });
    await httpEvent({
        title: "Rincian pencairan",
        method: "GET",
        baseUrl: bases.gma,
        path: `/api/v3/histories/payouts/${encodeURIComponent(submitted.data.payout_id)}`,
        details: `Nomor pencairan: ${submitted.data.payout_id}`,
        call: () => gma.getPayoutDetails({
            payoutId: submitted.data.payout_id,
            outletId: currentOutletId,
        }),
        present: (response) => [
            response.data.header.label,
            ...response.data.body.contents.flatMap((section) => section.rows.map((row) => `${row.label || row.type}: ${row.value || ""}`)),
        ].join("\n"),
    });
}
async function showPayoutStatus() {
    await ensureMerchantAccount();
    const payoutId = await ask("Nomor pencairan");
    await httpEvent({
        title: "Status pencairan",
        method: "GET",
        baseUrl: bases.gma,
        path: `/api/v3/histories/payouts/${encodeURIComponent(payoutId)}`,
        details: `Nomor pencairan: ${payoutId}`,
        call: () => gma.getPayoutDetails({ payoutId, outletId: currentOutletId }),
        present: (response) => [
            response.data.header.label,
            ...response.data.body.contents.flatMap((section) => section.rows.map((row) => `${row.label || row.type}: ${row.value || ""}`)),
        ].join("\n"),
    });
}
async function showBalances() {
    await ensureCustomerWallet();
    await httpEvent({
        title: "Saldo GoPay Wallet",
        method: "GET",
        baseUrl: bases.customerWeb,
        path: "/api/v2/finance/balance/home",
        details: "Saldo GoPay Wallet yang terhubung.",
        call: () => customer.getWalletBalance(),
        present: formatRawResponse,
    });
    const earnings = await httpEvent({
        title: "Pendapatan usaha",
        method: "GET",
        baseUrl: bases.customerWeb,
        path: "/api/v1/finance/earning/home",
        details: "Pendapatan GoPay untuk akun merchant.",
        call: () => customer.getBusinessEarnings(),
        present: (response) => `Pendapatan: ${formatMoney(response.data.earnings)}`,
    });
    note(`Pendapatan tercatat: ${formatMoney(earnings.data.earnings)}`, "ok");
}
async function showRecipientHistory() {
    await ensureCustomerWallet();
    await httpEvent({
        title: "Penerima terakhir",
        method: "GET",
        baseUrl: bases.customerWeb,
        path: "/v1/transfers/beneficiary-history",
        details: "Memuat penerima yang pernah digunakan.",
        call: () => customer.listRecentRecipients({ page: 1, pageSize: 10 }),
        present: (response) => response.data
            .map((recipient) => `${recipient.beneficiary_name || recipient.display?.title || "Penerima"} · ` +
            `${recipient.company_name || recipient.account_type || "Akun"} · ` +
            `${recipient.beneficiary_phone_no || recipient.destination_account_id || ""}`)
            .join("\n") || "Belum ada penerima sebelumnya.",
    });
}
async function executeTransfer(execution) {
    const settings = await httpEvent({
        title: "Memeriksa ketersediaan transfer",
        method: "GET",
        baseUrl: bases.customerWeb,
        path: "/v1/transfers/settings",
        details: [
            `Nominal: ${formatIdr(execution.amount)}`,
            `Penerima: ${execution.recipientLabel}`,
            `Tujuan: ${execution.destinationLabel}`,
        ].join("\n"),
        call: () => customer.getTransferOptions(execution.settingsOptions),
        present: (response) => `Pengaturan transfer tersedia: ${response.success ? "ya" : "tidak"}\n` +
            `${response.errors?.map((error) => error.message).join("; ") || ""}`,
    });
    if (!settings.success) {
        throw new Error("Transfer ini belum bisa dilanjutkan.");
    }
    const sourceAccounts = await httpEvent({
        title: "Memeriksa sumber dana",
        method: "GET",
        baseUrl: bases.customerWeb,
        path: "/v1/transfers/accounts",
        details: `Nominal: ${formatIdr(execution.amount)}\n` +
            `Tujuan: ${execution.destinationLabel}`,
        call: () => customer.listTransferFundingSources(execution.sourceAccountsOptions),
        present: (response) => [
            ...(response.data.accounts || []),
            ...(response.data.methods || []),
            ...(response.data.virtual_accounts || []),
        ]
            .flatMap((group) => group.data || [])
            .map((account) => `${account.display?.title || account.code || "Sumber dana"} · ` +
            `${account.is_available ? "tersedia" : "tidak tersedia"}`)
            .join("\n") || "Tidak ada sumber dana yang tersedia.",
    });
    const availableSources = [
        ...(sourceAccounts.data.accounts || []),
        ...(sourceAccounts.data.methods || []),
        ...(sourceAccounts.data.virtual_accounts || []),
    ]
        .flatMap((group) => group.data || [])
        .filter((account) => account.code === "GOPAY_WALLET" && account.is_available && account.id);
    const source = await chooseFrom("Pilih sumber dana:", availableSources, (item) => `${item.display?.title || "GoPay Wallet"} · saldo tersedia`);
    const sourceId = source.id;
    if (!sourceId) {
        throw new Error("Sumber dana ini tidak bisa digunakan untuk transfer.");
    }
    const fee = await httpEvent({
        title: "Menghitung biaya transfer",
        method: "GET",
        baseUrl: bases.customerWeb,
        path: "/v1/transfers/fee",
        details: [
            `Nominal: ${formatIdr(execution.amount)}`,
            `Penerima: ${execution.recipientLabel}`,
            `Sumber dana: GoPay Wallet`,
        ].join("\n"),
        call: () => customer.calculateTransferFee({
            paymentOptionToken: sourceId,
            amount: execution.amount,
            currency: "IDR",
            destinationId: execution.destinationId,
            destinationIdType: execution.destinationIdType,
            accountId: execution.accountId,
            companyCode: execution.companyCode,
        }),
        present: (response) => [
            `Nominal transfer: ${formatMoney(response.data.amount)}`,
            `Biaya layanan: ${formatMoney(response.data.service_fee)}`,
            `Total: ${formatMoney(response.data.total_amount)}`,
        ].join("\n"),
    });
    const transferRequest = {
        source: { payment_method: "GOPAY_WALLET", payment_option_token: sourceId },
        destination: execution.destination,
        amount: { value: execution.amount, currency: "IDR" },
        metadata: { receiver_name: execution.metadataReceiverName },
        description: await ask("Catatan transfer (opsional)"),
    };
    review("Periksa transfer", "Dana akan dikirim dari GoPay Wallet", [
        ["Penerima", execution.recipientLabel],
        ["Tujuan", execution.destinationLabel],
        ["Nominal", formatMoney(fee.data.amount)],
        ["Biaya layanan", formatMoney(fee.data.service_fee)],
        ["Total", formatMoney(fee.data.total_amount)],
    ]);
    if (!(await confirmWord("KIRIM")))
        return;
    let challenge;
    try {
        const result = await httpEvent({
            title: "Mengirim transfer",
            method: "POST",
            baseUrl: bases.customerWeb,
            path: "/v1/transfers",
            details: [
                `Penerima: ${execution.recipientLabel}`,
                `Nominal: ${formatMoney(fee.data.amount)}`,
                `Biaya: ${formatMoney(fee.data.service_fee)}`,
                `Total: ${formatMoney(fee.data.total_amount)}`,
            ].join("\n"),
            call: () => customer.sendTransfer(transferRequest),
            present: (response) => `Transfer diterima.\nNomor pembayaran: ${response.data.payment_id || "tersedia di riwayat"}`,
        });
        note(`Transfer berhasil diproses: ${result.data.payment_id || "diterima"} ♡`, "ok");
        return;
    }
    catch (error) {
        const apiError = error;
        if (apiError.service !== "customer-web")
            throw error;
        challenge = apiError.body.data.challenge;
        if (!challenge)
            throw error;
    }
    const pin = await askSecret("Masukkan PIN GoPay untuk menyetujui transfer");
    const transferChallenge = challenge;
    if (!transferChallenge) {
        throw new Error("Persetujuan transfer belum tersedia.");
    }
    const pinToken = await httpEvent({
        title: "Menyetujui transfer",
        method: "POST",
        baseUrl: bases.customerWeb,
        path: "/api/v1/users/pin/tokens",
        details: "PIN disembunyikan. Kode persetujuan tidak akan ditampilkan.",
        call: () => customer.verifyTransferPIN({
            challenge_id: transferChallenge.action.value.challenge_id,
            client_id: transferChallenge.action.value.client_id,
            pin,
        }),
        present: () => "Persetujuan diterima.\nPIN tidak disimpan.",
    });
    transferRequest.challenge = {
        metadata: {
            provider_type: transferChallenge.metadata.provider_type,
            challenge_id: transferChallenge.metadata.challenge_id,
            client_id: transferChallenge.metadata.client_id,
        },
        type: transferChallenge.action.type,
        value: {
            pin_token: pinToken.data.token,
        },
    };
    await httpEvent({
        title: "Menyelesaikan transfer",
        method: "POST",
        baseUrl: bases.customerWeb,
        path: "/v1/transfers",
        details: [
            `Penerima: ${execution.recipientLabel}`,
            `Nominal: ${formatMoney(fee.data.amount)}`,
            `Total: ${formatMoney(fee.data.total_amount)}`,
            `Persetujuan: diterima`,
        ].join("\n"),
        call: () => customer.sendTransfer(transferRequest),
        present: (response) => `Transfer berhasil ♡\nNomor pembayaran: ${response.data.payment_id || "tersedia di riwayat"}`,
    });
}
async function transferToSavedRecipient() {
    await ensureCustomerWallet();
    const beneficiaries = await httpEvent({
        title: "Penerima tersimpan",
        method: "GET",
        baseUrl: bases.customerWeb,
        path: "/v1/transfers/beneficiaries",
        details: "Pilih penerima yang sudah tersimpan, lalu pilih tujuan dari data provider.",
        call: () => customer.listSavedRecipients({ page: 1, pageSize: 20 }),
        present: (response) => response.data
            .map((recipient) => `${recipient.beneficiary_name || recipient.display?.title || "Penerima"} · ` +
            `${recipient.metadata?.accounts || recipient.company_name || recipient.account_type || "Akun"}`)
            .join("\n") || "Belum ada penerima tersimpan.",
    });
    const selectedRecipient = await chooseFrom("Kirim ke siapa?", beneficiaries.data, (recipient) => `${recipient.beneficiary_name || recipient.display?.title || "Penerima"} · ` +
        `${recipient.metadata?.accounts || recipient.company_name || recipient.account_type || "Akun"}`);
    const beneficiaryId = selectedRecipient.id || selectedRecipient.beneficiary_id || "";
    if (!beneficiaryId) {
        throw new Error("Penerima ini belum memiliki identitas yang bisa digunakan untuk transfer.");
    }
    const amount = await askNumber("Nominal transfer dalam rupiah");
    const beneficiaryType = selectedRecipient.beneficiary_type || "BENEFICIARY_ID";
    const profile = await httpEvent({
        title: "Memeriksa detail penerima",
        method: "GET",
        baseUrl: bases.customerWeb,
        path: "/v1/transfers/beneficiary-profile",
        details: `Penerima: ${selectedRecipient.beneficiary_name || "akun tersimpan"}`,
        call: () => customer.findTransferRecipient({
            beneficiaryIdentifier: beneficiaryId,
            beneficiaryType,
        }),
        present: (response) => [
            `Nama: ${response.data.name || selectedRecipient.beneficiary_name || "—"}`,
            `Tujuan tersedia: ${response.data.destinations?.length || 0}`,
            `Akun terverifikasi: ${response.data.is_verified ? "ya" : "belum"}`,
        ].join("\n"),
    });
    const destinations = [...(profile.data.destinations || [])];
    if (profile.data.preferred_destination) {
        destinations.unshift(profile.data.preferred_destination);
    }
    if (!destinations.length) {
        throw new Error("Penerima ini belum memiliki tujuan transfer yang tersimpan.");
    }
    const destination = await chooseFrom("Pilih tujuan transfer:", destinations, (item) => `${item.account_name || item.company_name || item.display?.title || "Tujuan"} · ` +
        `${item.company_name || item.account_type || item.company_code || "Akun"}`);
    const destinationId = destination.id;
    const destinationAccountId = destination.account_id;
    const destinationType = destination.id_type;
    if (!destinationId || !destinationType || !destinationAccountId) {
        throw new Error("Detail tujuan belum lengkap untuk melanjutkan transfer.");
    }
    const companyCode = destination.company_code;
    if (!companyCode) {
        throw new Error("Provider belum mengirim company_code untuk tujuan transfer ini.");
    }
    await executeTransfer({
        amount,
        recipientLabel: destination.account_name ||
            selectedRecipient.beneficiary_name ||
            "akun tersimpan",
        metadataReceiverName: destination.account_name || selectedRecipient.beneficiary_name || "",
        destinationLabel: destination.company_name ||
            destination.account_type ||
            destination.company_code ||
            "Tujuan provider",
        destination: {
            id: destinationId,
            id_type: destinationType,
            receiver_id: beneficiaryId,
            receiver_type: beneficiaryType,
        },
        destinationId,
        destinationIdType: destinationType,
        accountId: destinationAccountId,
        companyCode,
        settingsOptions: {
            destinationId,
            destinationType,
            amount,
            beneficiaryId,
            beneficiaryIdType: beneficiaryType,
        },
        sourceAccountsOptions: {
            intent: destination.intent,
            amount,
            currency: "IDR",
            beneficiaryIdentifier: beneficiaryId,
            beneficiaryType,
            receivingMethodId: destinationId,
        },
    });
}
async function transferToEwallet() {
    await ensureCustomerWallet();
    const methods = await httpEvent({
        title: "Pilihan e-wallet",
        method: "GET",
        baseUrl: bases.customerWeb,
        path: "/v1/transfers/receiving-methods",
        details: "Memuat provider e-wallet yang bisa dipilih.",
        call: () => customer.listEWalletProviders(),
        present: (response) => {
            const providers = new Set();
            for (const account of response.data.accounts) {
                if ((account.account_type === "E_WALLET" ||
                    account.account_type === "GOPAY_WALLET") &&
                    account.is_active &&
                    !account.is_blocked) {
                    providers.add(account.company_code);
                }
            }
            return `${providers.size} provider e-wallet tersedia.`;
        },
    });
    const providers = [];
    const providerCodes = new Set();
    for (const account of methods.data.accounts) {
        if ((account.account_type === "E_WALLET" ||
            account.account_type === "GOPAY_WALLET") &&
            account.is_active &&
            !account.is_blocked &&
            !providerCodes.has(account.company_code)) {
            providerCodes.add(account.company_code);
            providers.push({
                companyCode: account.company_code,
                companyName: account.company_name || account.company_code,
            });
        }
    }
    if (!providers.length) {
        throw new Error("Belum ada provider e-wallet yang tersedia.");
    }
    const provider = await chooseFrom("Pilih provider e-wallet:", providers, (item) => item.companyName);
    const destinationInput = await askInput({
        label: `Nomor ponsel penerima ${provider.companyName}`,
        hint: "Boleh 08…, 8…, 62…, atau +62…",
        validate: (value) => {
            const digits = value.replace(/\D/g, "");
            const localDigits = digits.startsWith("62")
                ? digits.slice(2)
                : digits.startsWith("0")
                    ? digits.slice(1)
                    : digits;
            return /^\d{8,15}$/.test(localDigits)
                ? undefined
                : "Masukkan nomor ponsel Indonesia yang valid.";
        },
    });
    const enteredDigits = destinationInput.replace(/\D/g, "");
    const localDigits = enteredDigits.startsWith("62")
        ? enteredDigits.slice(2)
        : enteredDigits.startsWith("0")
            ? enteredDigits.slice(1)
            : enteredDigits;
    const destinationNumber = `0${localDigits}`;
    note(`Nomor ponsel penerima ${provider.companyName}: ${destinationNumber}`, "dim");
    const profile = await httpEvent({
        title: "Memeriksa nomor penerima",
        method: "GET",
        baseUrl: bases.customerWeb,
        path: `/v1/transfers/beneficiary-profile?${new URLSearchParams({
            beneficiary_identifier: destinationNumber,
            beneficiary_type: "BENEFICIARY_PHONE_NO",
            beneficiary_name: provider.companyCode,
        }).toString()}`,
        details: `Provider: ${provider.companyName}\n` +
            `Nomor ponsel: ${destinationNumber}`,
        call: () => customer.findTransferRecipient({
            beneficiaryIdentifier: destinationNumber,
            beneficiaryType: "BENEFICIARY_PHONE_NO",
            beneficiaryName: provider.companyCode,
        }),
        present: (response) => `Pemeriksaan penerima selesai: ${response.success ? "diterima" : "perlu diperiksa"}\n` +
            `Tujuan provider: ${response.data.destinations?.length || 0}`,
    });
    const destination = profile.data.preferred_destination ||
        profile.data.destinations?.find((item) => item.id);
    if (!destination?.id || !destination.id_type) {
        throw new Error("Respons penerima belum menyediakan metode transfer.");
    }
    const profileId = profile.data.id || destinationNumber;
    const profileType = profile.data.type || "BENEFICIARY_PHONE_NO";
    const destinationType = destination.id_type;
    const directDestination = destinationType === "DESTINATION_ACCOUNT_ID";
    const phoneProfile = profileType === "BENEFICIARY_PHONE_NO";
    const destinationAccountId = phoneProfile
        ? destination.account_type === "BANK_ACCOUNT" && profileId !== ""
            ? destination.id
            : profileId.replace("+", "")
        : destination.account_id || "";
    const destinationCompanyCode = phoneProfile &&
        (destination.account_type !== "BANK_ACCOUNT" || profileId === "")
        ? "PHONE_NUMBER"
        : destination.company_code || "";
    if (!destinationAccountId || !destinationCompanyCode) {
        throw new Error("Respons penerima belum menyediakan identitas tujuan transfer.");
    }
    const amount = await askNumber("Nominal transfer dalam rupiah");
    const transferDestination = profileType !== "BENEFICIARY_PHONE_NO"
        ? {
            id: destination.id,
            id_type: destinationType,
            receiver_id: profileId,
            receiver_type: profileType,
        }
        : directDestination
            ? {
                account_id: destinationAccountId,
                account_name: destination.account_name || profile.data.name || "",
                company_code: destinationCompanyCode,
            }
            : {
                id: destination.id,
                id_type: destinationType,
                receiver_id: destinationAccountId,
                receiver_type: destinationCompanyCode,
            };
    await executeTransfer({
        amount,
        recipientLabel: destination.account_name || profile.data.name || destinationNumber,
        metadataReceiverName: destination.account_name || profile.data.name || "",
        destinationLabel: destination.company_name || provider.companyName,
        destination: transferDestination,
        destinationId: directDestination ? destinationAccountId : destination.id,
        destinationIdType: destinationType,
        accountId: destinationAccountId,
        companyCode: destinationCompanyCode,
        settingsOptions: directDestination
            ? {
                flow: "direct_transfer",
                destinationType: "DESTINATION_ACCOUNT_ID",
                destinationAccountId,
                destinationCompanyCode,
                amount,
                beneficiaryId: profileId,
                beneficiaryIdType: profileType,
            }
            : {
                destinationId: destination.id,
                destinationType,
                amount,
                beneficiaryId: profileId,
                beneficiaryIdType: profileType,
            },
        sourceAccountsOptions: directDestination
            ? {
                destinationType: "DESTINATION_ACCOUNT_ID",
                accountId: destinationAccountId,
                companyCode: destinationCompanyCode,
                intent: destination.intent,
                amount,
                currency: "IDR",
            }
            : {
                intent: destination.intent,
                amount,
                currency: "IDR",
                beneficiaryIdentifier: profileId,
                beneficiaryType: profileType,
                receivingMethodId: destination.id,
            },
    });
}
async function transferToNewBankRecipient() {
    const bankData = await showBankList();
    const availableBanks = uniqueBeneficiaryBanks([
        bankData.top_banks,
        bankData.partner_banks,
        bankData.our_banks,
        bankData.other_banks,
        bankData.banks,
    ]);
    const bank = await chooseFrom("Pilih bank tujuan:", availableBanks, (item) => `${item.bank_name || item.bank_short_name || "Bank"} · ${item.bank_code || "—"}`);
    if (!bank.bank_code) {
        throw new Error("Bank ini belum menyediakan kode yang diperlukan.");
    }
    const accountNumber = await ask("Nomor rekening tujuan");
    const validation = await httpEvent({
        title: "Memeriksa rekening tujuan",
        method: "GET",
        baseUrl: bases.customerWeb,
        path: `/v1/bank-accounts/validate?${new URLSearchParams({
            bank_code: bank.bank_code,
            account_number: accountNumber,
        }).toString()}`,
        details: `Bank: ${bank.bank_name || bank.bank_short_name || "Bank"}\n` +
            `Nomor rekening: ${accountNumber}`,
        call: () => customer.verifyBankRecipient({
            bankCode: bank.bank_code || "",
            accountNumber,
        }),
        present: (response) => `Pemeriksaan rekening selesai.\n` +
            `${response.success ? "Rekening dapat digunakan." : "Periksa kembali detail rekening."}\n` +
            `${response.data.account_name}\n` +
            `${response.errors?.map((error) => error.message).join("; ") || ""}`,
    });
    if (!validation.success) {
        throw new Error("Rekening belum lolos pemeriksaan. Periksa detailnya sebelum mencoba lagi.");
    }
    const amount = await askNumber("Nominal transfer dalam rupiah");
    const destination = {
        account_id: accountNumber,
        account_name: validation.data.account_name,
        company_code: bank.bank_code,
    };
    await executeTransfer({
        amount,
        recipientLabel: validation.data.display_account_name,
        metadataReceiverName: validation.data.account_name,
        destinationLabel: bank.bank_name || bank.bank_short_name || "Bank",
        destination,
        destinationId: destination.account_id,
        destinationIdType: "DESTINATION_ACCOUNT_ID",
        accountId: destination.account_id,
        companyCode: destination.company_code,
        settingsOptions: {
            destinationType: "DESTINATION_ACCOUNT_ID",
            destinationAccountId: destination.account_id,
            destinationCompanyCode: destination.company_code,
            amount,
        },
        sourceAccountsOptions: {
            destinationType: "DESTINATION_ACCOUNT_ID",
            accountId: destination.account_id,
            companyCode: destination.company_code,
            intent: "BANK_TRANSFER",
            amount,
            currency: "IDR",
        },
    });
}
async function savedRecipientTransferMenu() {
    await menu("Penerima tersimpan", "Gunakan tujuan yang sudah pernah disimpan ♡", [
        {
            title: "Penerima tersimpan",
            description: "Pilih penerima dan provider tujuan dari data yang tersedia.",
            run: transferToSavedRecipient,
        },
        {
            title: "Penerima terakhir",
            description: "Lihat tujuan yang pernah digunakan sebelumnya.",
            run: showRecipientHistory,
        },
    ]);
}
async function transferMenu() {
    await menu("Transfer", "Mulai transfer ke tujuan baru atau tersimpan ✿", [
        {
            title: "Top-up GoPay via Virtual Account",
            description: "Lihat channel VA lalu buat pesanan top-up untuk nomor GoPay.",
            run: topupViaVirtualAccount,
        },
        {
            title: "Riwayat order GoPay",
            description: "Pilih order untuk melihat status dan instruksi pembayarannya.",
            run: topupOrderHistory,
        },
        {
            title: "Transfer ke e-wallet",
            description: "Pilih provider e-wallet, lalu pilih tujuannya.",
            run: transferToEwallet,
        },
        {
            title: "Transfer ke rekening bank baru",
            description: "Pilih bank, masukkan rekening, lalu verifikasi tujuan.",
            run: transferToNewBankRecipient,
        },
        {
            title: "Gunakan penerima tersimpan",
            description: "Pilih dari daftar tujuan yang sudah pernah digunakan.",
            run: savedRecipientTransferMenu,
        },
    ]);
}
async function topupOrderHistory() {
    await ensureCustomerWallet();
    const historyResponse = await httpEvent({
        title: "Riwayat order GoPay",
        method: "GET",
        baseUrl: bases.customerIdentity,
        path: "/v2/users/order-history?country_code=ID&limit=20",
        details: "Memuat hingga 20 order terbaru.",
        call: () => customer.getTopupOrderHistory(),
        present: (response) => response.success
            ? "Riwayat order tersedia."
            : "Riwayat order tidak tersedia.",
    });
    review("Riwayat order GoPay", "Respons provider lengkap", providerResponseRows(historyResponse), "info");
    if (!historyResponse.success)
        throw new Error("Riwayat order GoPay tidak tersedia.");
    const choices = parseVATopupHistory(historyResponse);
    if (!choices.length) {
        note("Tidak ada order di dalam respons provider.", "plain");
        return;
    }
    const selected = await chooseFrom("Pilih order GoPay:", choices, (item) => item.label);
    review("Order dari riwayat GoPay", "Field respons provider ditampilkan apa adanya", selected.rows, "info");
    const selectedPaymentId = selected.paymentId;
    if (typeof selectedPaymentId !== "string" || !selectedPaymentId.trim()) {
        review("Riwayat order GoPay", "Provider tidak mengirim payment_id untuk membuka detail", selected.rows, "info");
        return;
    }
    const order = await httpEvent({
        title: "Detail order GoPay",
        method: "GET",
        baseUrl: bases.customerIdentity,
        path: `/v2/users/order-history/${encodeURIComponent(selectedPaymentId)}/details?country_code=ID`,
        details: `Memeriksa status order ${selectedPaymentId}.`,
        call: () => customer.getTopupOrderStatus(selectedPaymentId),
        present: (response) => response.success
            ? "Detail order diterima; status dan instruksi ditampilkan di ringkasan."
            : "Detail order tidak tersedia.",
    });
    presentVATopupOrder(order, selectedPaymentId);
}
function topupRecord(value) {
    if (typeof value !== "object" || value === null || Array.isArray(value))
        throw new Error("Provider mengirim nilai yang bukan object sesuai kontrak.");
    return value;
}
function topupText(value, field) {
    if (typeof value !== "string")
        throw new Error(`Provider mengirim ${field} yang bukan string.`);
    return value;
}
function providerResponseRows(value, path = "response", rows = []) {
    if (value !== null && typeof value === "object") {
        if (Array.isArray(value)) {
            if (value.length === 0)
                rows.push([path, "[]"]);
            else
                value.forEach((entry, index) => providerResponseRows(entry, `${path}[${index}]`, rows));
        }
        else {
            const entries = Object.entries(value);
            if (entries.length === 0)
                rows.push([path, "{}"]);
            else
                for (const [key, entry] of entries)
                    providerResponseRows(entry, `${path}.${key}`, rows);
        }
        return rows;
    }
    rows.push([path, value === null ? "null" : String(value)]);
    return rows;
}
function parseVATopupChannels(response) {
    const channels = [];
    const visit = (divs) => {
        if (divs === undefined)
            return;
        if (!Array.isArray(divs))
            throw new Error("Provider mengirim landing.divs yang bukan array.");
        for (const value of divs) {
            const div = topupRecord(value);
            const content = topupRecord(div.content);
            if (div.view_id === "virtual-accounts") {
                if (!Array.isArray(content.tiles))
                    throw new Error("Provider mengirim virtual-accounts tanpa tiles.");
                for (const value of content.tiles) {
                    const tile = topupRecord(value);
                    if (typeof tile.is_available !== "boolean")
                        throw new Error("Provider mengirim tile tanpa is_available boolean.");
                    if (!tile.is_available)
                        continue;
                    const action = topupRecord(tile.cta);
                    if (topupText(action.type, "cta.type") !== "DEEPLINK")
                        throw new Error("Provider mengirim aksi VA yang bukan DEEPLINK.");
                    const target = new URL(topupText(action.value, "cta.value"));
                    const query = target.searchParams;
                    const code = query.get("selected_id");
                    const methodCode = query.get("selected_method_code");
                    const label = topupText(topupRecord(tile.title).text, "title.text");
                    if (target.protocol !== "gopay:" || target.hostname !== "unified-transfers" || target.pathname !== "/enteramount" || methodCode !== "VIRTUAL_ACCOUNT" || code === null || !code.trim() || !label.trim())
                        throw new Error("Provider mengirim deeplink VA yang tidak sesuai kontrak.");
                    const help = tile.subtitle === undefined ? "" : topupText(topupRecord(tile.subtitle).text, "subtitle.text");
                    channels.push({ label, code, help });
                }
            }
            visit(content.divs);
        }
    };
    const landing = topupRecord(response.data);
    if (!Array.isArray(landing.divs))
        throw new Error("Provider mengirim landing tanpa divs.");
    visit(landing.divs);
    return channels;
}
function parseVATopupHistory(response) {
    const data = topupRecord(response.data);
    if (!Array.isArray(data.in_progress) || !Array.isArray(data.completed))
        throw new Error("Provider mengirim bentuk riwayat order yang tidak sesuai.");
    const items = [...data.in_progress];
    for (const groupValue of data.completed) {
        const group = topupRecord(groupValue);
        if (!Array.isArray(group.items))
            throw new Error("Provider mengirim grup riwayat tanpa items.");
        items.push(...group.items);
    }
    return items.flatMap((value) => {
        const item = topupRecord(value);
        const paymentId = item.payment_id;
        if (paymentId !== undefined && typeof paymentId !== "string")
            throw new Error("Provider mengirim payment_id riwayat yang bukan string.");
        const rows = providerResponseRows(item, "order");
        const label = rows.map(([key, value]) => `${key}: ${value}`).join(" · ");
        return [{ paymentId, label, rows }];
    });
}
function parseVATopupOrder(response) {
    return { rows: providerResponseRows(response) };
}
function presentVATopupOrder(response, expectedPaymentId) {
    const view = parseVATopupOrder(response);
    review("Detail order GoPay", "Semua field respons provider ditampilkan apa adanya", view.rows, "info");
    if (!response.success)
        throw new Error("Provider tidak mengembalikan detail order yang berhasil.");
    const data = topupRecord(response.data);
    const status = data.status;
    const paymentId = data.payment_id;
    if (typeof status !== "string")
        throw new Error("Respons provider tidak memuat status string.");
    if (paymentId !== undefined && typeof paymentId !== "string")
        throw new Error("Provider mengirim payment_id detail yang bukan string.");
    if (paymentId !== undefined && paymentId !== expectedPaymentId)
        throw new Error("Detail provider tidak cocok dengan payment_id yang diminta.");
    return { status, paymentId };
}
function askTopupPhone() {
    return askInput({
        label: "Nomor GoPay penerima top-up",
        hint: "Masukkan nomor lokal atau awalan +62",
        validate: (value) => {
            const digits = value.replace(/\D/g, "");
            return digits.length >= 8 && digits.length <= 15
                ? undefined
                : "Nomor harus berisi 8 sampai 15 digit.";
        },
        preview: (value) => value.trim() ? `Nomor tujuan · ${value.trim()}` : undefined,
    });
}
async function topupViaVirtualAccount() {
    await ensureCustomerWallet();
    const phoneNumber = await askTopupPhone();
    const recipientResponse = await httpEvent({
        title: "Cari penerima top-up",
        method: "GET",
        baseUrl: bases.customerWeb,
        path: "/v1/users/p2p-profile",
        details: `Memastikan nomor ${phoneNumber} terdaftar sebagai akun GoPay.`,
        call: () => customer.findTopupRecipient(phoneNumber),
        present: (response) => providerResponseRows(response).map(([key, value]) => `${key}: ${value}`).join("\n"),
    });
    review("Respons penerima top-up", "Field respons provider ditampilkan apa adanya", providerResponseRows(recipientResponse), "info");
    if (!recipientResponse.success)
        throw new Error("Nomor tersebut tidak dapat digunakan sebagai penerima top-up.");
    const recipientData = topupRecord(recipientResponse.data);
    const name = topupText(recipientData.name, "recipient.data.name");
    const kycName = topupText(recipientData.kyc_name, "recipient.data.kyc_name");
    const recipientName = name.trim() ? name : kycName;
    const recipientPhone = topupText(recipientData.phone_number, "recipient.data.phone_number");
    if (!recipientName.trim() || !recipientPhone.trim())
        throw new Error("Respons penerima tidak memuat nama atau nomor GoPay.");
    review("Penerima top-up", "Pastikan nomor dan nama tujuan sudah benar.", [
        ["Nama penerima", recipientName],
        ["Nomor GoPay", recipientPhone],
    ], "info");
    if (!(await askYesNo(`Lanjutkan top-up ke ${recipientName} (${recipientPhone})?`)))
        return;

    let channels = [];
    let landingResponse;
    await httpEvent({
        title: "Daftar channel VA top-up",
        method: "GET",
        baseUrl: bases.customerIdentity,
        path: "/v2/transfers/landing-page?type=topup",
        details: "Memuat channel virtual account yang tersedia.",
        call: () => customer.listTopupChannels(),
        present: (response) => {
            landingResponse = response;
            return providerResponseRows(response).map(([key, value]) => `${key}: ${value}`).join("\n");
        },
    });
    review("Landing top-up GoPay", "Field respons provider ditampilkan apa adanya", providerResponseRows(landingResponse), "info");
    if (!landingResponse?.success)
        throw new Error("Landing VA top-up tidak tersedia.");
    channels = parseVATopupChannels(landingResponse);
    if (!channels.length)
        throw new Error("Respons landing tidak berisi channel VA yang bisa dipilih.");
    const channel = await chooseFrom("Pilih channel VA:", channels, (item) => [item.label, item.help].filter(Boolean).join(" · "));
    const amount = await askNumber("Nominal top-up IDR");
    review("Periksa top-up VA", "Pesanan VA dibuat setelah konfirmasi", [
        ["Nomor GoPay", recipientPhone],
        ["Nama penerima", recipientName],
        ["Channel VA", channel.label],
        ["Nominal", formatIdr(amount)],
    ]);
    if (!(await confirmWord("BUAT VA")))
        return;
    const created = await httpEvent({
        title: "Membuat VA top-up",
        method: "POST",
        baseUrl: bases.customerIdentity,
        path: "/v1/transfers",
        details: `${formatIdr(amount)} melalui ${channel.label} untuk ${recipientPhone}. SDK memeriksa batas nominal dan biaya sebelum membuat order.`,
        call: () => customer.createTopup({ phoneNumber, amount, bankCode: channel.code }),
        present: (response) => {
            return providerResponseRows(response).map(([key, value]) => `${key}: ${value}`).join("\n");
        },
    });
    review("Respons pembuatan VA", "Field respons provider ditampilkan apa adanya", providerResponseRows(created), "info");
    if (!created.success)
        throw new Error("Provider menolak pembuatan VA top-up.");
    const createdData = topupRecord(created.data);
    const paymentId = createdData.payment_id;
    if (typeof paymentId !== "string" || !paymentId.trim()) {
        throw new Error("Respons pembuatan VA tidak berisi payment_id.");
    }
    let order;
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            order = await httpEvent({
                title: "Instruksi pembayaran VA",
                method: "GET",
                baseUrl: bases.customerIdentity,
                path: `/v2/users/order-history/${encodeURIComponent(paymentId)}/details?country_code=ID`,
                details: `Memuat detail untuk payment_id ${paymentId} (percobaan ${attempt + 1}/3).`,
                call: () => customer.getTopupOrderStatus(paymentId),
                present: (response) => response.success
                    ? "Detail order diterima; status dan instruksi ditampilkan di ringkasan."
                    : "Detail order belum tersedia.",
            });
            break;
        }
        catch (error) {
            if (attempt === 2 || error?.status !== 404)
                throw error;
            await new Promise((resolve) => setTimeout(resolve, 2000));
        }
    }
    presentVATopupOrder(order, paymentId);
}
async function showBankList() {
    await ensureCustomerWallet();
    const banks = await httpEvent({
        title: "Daftar bank",
        method: "GET",
        baseUrl: bases.customerWeb,
        path: "/v1/banks?type=transfer&show_withdrawal_block_status=true",
        details: "Memuat bank yang bisa digunakan untuk rekening tujuan.",
        call: () => customer.listTransferBanks(),
        present: (response) => `${uniqueBeneficiaryBanks([
            response.data.top_banks,
            response.data.partner_banks,
            response.data.our_banks,
            response.data.other_banks,
            response.data.banks,
        ]).length} bank tersedia (lihat panel intip untuk daftar lengkap).`,
    });
    return banks.data;
}
async function manageBankAccount() {
    await ensureMerchantAccount();
    const bankData = await showBankList();
    const availableBanks = uniqueBeneficiaryBanks([
        bankData.top_banks,
        bankData.partner_banks,
        bankData.our_banks,
        bankData.other_banks,
        bankData.banks,
    ]);
    const bank = await chooseFrom("Pilih bank (ketik untuk mencari):", availableBanks, (item) => `${item.bank_name || item.bank_short_name || "Bank"} · ${item.bank_code || "—"}`);
    if (!bank.bank_code) {
        throw new Error("Bank ini belum menyediakan kode yang diperlukan.");
    }
    const accountNo = await ask("Nomor rekening");
    const ownerName = await ask("Nama pemilik rekening");
    const validationRequest = {
        bankCode: bank.bank_code,
        accountNumber: accountNo,
        ownerName,
    };
    const request = {
        bankCode: bank.bank_code,
        accountNo,
        accountName: ownerName,
    };
    const validation = await httpEvent({
        title: "Memeriksa rekening",
        method: "GET",
        baseUrl: bases.customerWeb,
        path: `/v1/bank-accounts/validate?${new URLSearchParams({
            bank_code: validationRequest.bankCode,
            account_number: validationRequest.accountNumber,
            owner_name: validationRequest.ownerName || "",
        }).toString()}`,
        details: `Bank: ${bank.bank_name || bank.bank_short_name || "Bank"}\n` +
            `Nomor rekening: ${accountNo}\nPemilik: ${ownerName}`,
        call: () => customer.verifyBankRecipient(validationRequest),
        present: (response) => `Pemeriksaan rekening selesai.\n` +
            `${response.success ? "Rekening dapat digunakan." : "Periksa kembali detail rekening."}\n` +
            `${response.errors?.map((error) => error.message).join("; ") || ""}`,
    });
    if (!validation.success) {
        throw new Error("Rekening belum lolos pemeriksaan. Periksa detailnya sebelum mencoba lagi.");
    }
    if (!(await askYesNo("Tambahkan rekening ini ke akun GoPay?")))
        return;
    review("Tambahkan rekening", "Rekening akan ditautkan ke akun GoPay", [
        ["Bank", bank.bank_name || bank.bank_short_name || "Bank"],
        ["Nomor rekening", accountNo],
        ["Pemilik", ownerName],
    ]);
    if (!(await confirmWord("TAMBAHKAN")))
        return;
    await httpEvent({
        title: "Menambahkan rekening bank",
        method: "POST",
        baseUrl: bases.gma,
        path: "/api/v2/bank-accounts/register",
        details: `Bank: ${bank.bank_name || bank.bank_short_name || "Bank"}\n` +
            `Nomor rekening: ${accountNo}\nPemilik: ${ownerName}`,
        call: () => gma.addPayoutBankAccount(request),
        present: (response) => `Permintaan penambahan rekening dikirim.\n` +
            `Status: ${response.success ? "diterima" : "perlu diperiksa"}\n` +
            `Rincian rekening disembunyikan.`,
    });
    if (await askYesNo("Apakah kamu menerima kode verifikasi rekening?")) {
        const verificationToken = await askSecret("Masukkan kode verifikasi");
        await httpEvent({
            title: "Memverifikasi rekening bank",
            method: "POST",
            baseUrl: bases.gma,
            path: "/api/v2/bank-accounts/verify",
            details: `Bank: ${bank.bank_name || bank.bank_short_name || "Bank"}\nKode verifikasi: disembunyikan`,
            call: () => gma.confirmPayoutBankAccount({ verificationToken }),
            present: (response) => `Verifikasi selesai.\nStatus: ${response.success ? "diterima" : "perlu diperiksa"}`,
        });
    }
}
async function checkGoPayRecipient() {
    await ensureCustomerWallet();
    const accountNo = await ask("Nomor ponsel atau akun GoPay");
    await httpEvent({
        title: "Memeriksa akun GoPay",
        method: "GET",
        baseUrl: bases.customerWeb,
        path: `/v1/users/p2p-profile?${new URLSearchParams({ phone_number: accountNo }).toString()}`,
        details: `Akun GoPay: ${accountNo}`,
        call: () => customer.findGoPayRecipient({ phoneNumber: accountNo }),
        present: (response) => `Pemeriksaan GoPay selesai: ${response.success ? "akun dapat digunakan" : "perlu diperiksa"}\n` +
            `${response.errors?.map((error) => error.message).join("; ") || ""}`,
    });
}
async function checkGptuRecipient() {
    await ensureMerchantAccount();
    const accountNo = await ask("Nomor rekening GoPay Tabungan");
    await httpEvent({
        title: "Memeriksa GoPay Tabungan",
        method: "POST",
        baseUrl: bases.gma,
        path: "/api/bank-accounts/validate-gptu",
        details: `Nomor rekening: ${accountNo}`,
        call: () => gma.validateGoPaySavingsAccount({ accountNo }),
        present: (response) => `Pemeriksaan GoPay Tabungan selesai: ` +
            `${response.success ? "rekening dapat digunakan" : "perlu diperiksa"}\n` +
            `${response.errors?.map((error) => error.message).join("; ") || ""}`,
    });
}
async function refreshCustomerWallet() {
    if (!client.tokens.gopayCustomer.refreshToken) {
        await connectCustomerWallet();
        return;
    }
    await ensureMerchantAccount();
    const refreshed = await httpEvent({
        title: "Memperbarui GoPay Wallet",
        method: "POST",
        baseUrl: bases.customerRefresh,
        path: "/goto-auth/token",
        details: "Memperbarui koneksi GoPay Wallet yang tersimpan.",
        call: () => customer.refreshWalletSession({
            client_id: authClientId,
            client_secret: authClientSecret,
            ext_user_token: "",
            grant_type: "refresh_token",
            token: client.tokens.gopayCustomer.refreshToken,
        }),
        present: () => "GoPay Wallet berhasil diperbarui ♡\nNilai akses disimpan dengan aman.",
    });
    if (refreshed.data.device_token) {
        session.deviceToken = refreshed.data.device_token;
        session.webDeviceToken = refreshed.data.device_token;
    }
    await saveSession();
}
async function refreshMerchantAccount() {
    if (!client.tokens.gma.refreshToken) {
        await connectMerchantAccount();
        return;
    }
    const refreshed = await httpEvent({
        title: "Memperbarui akun merchant",
        method: "POST",
        baseUrl: bases.auth,
        path: "/goto-auth/token",
        details: "Memperbarui koneksi GoPay Merchant yang tersimpan.",
        call: () => gma.refreshMerchantSession(),
        present: () => "Akun merchant berhasil diperbarui ♡\nNilai akses disimpan dengan aman.",
    });
    if (refreshed.data.device_token) {
        session.deviceToken = refreshed.data.device_token;
        session.nativeDeviceToken = refreshed.data.device_token;
    }
    await saveSession();
}
async function refreshGobizAccount() {
    if (!client.tokens.gobizWeb.refreshToken) {
        await connectGobizAccount();
        return;
    }
    await httpEvent({
        title: "Memperbarui akun GoBiz",
        method: "POST",
        baseUrl: bases.gobiz,
        path: "/goid/token",
        details: "Memperbarui koneksi GoBiz yang tersimpan.",
        call: () => gobiz.refreshSession(),
        present: () => "Akun GoBiz berhasil diperbarui ♡\nNilai akses disimpan dengan aman.",
    });
}
async function refreshWalletIdentity() {
    await ensureMerchantAccount();
    await ensureCustomerWallet();
    await httpEvent({
        title: "Memperbarui identitas GoPay",
        method: "POST",
        baseUrl: bases.customerIdentity,
        path: "/v2/identity/token",
        details: "Memperbarui tautan identitas untuk GoPay Wallet yang tersambung.",
        call: () => customer.connectWalletIdentity({
            request: {
                metadata: { token: client.tokens.gma.accessToken },
                additionalData: null,
            },
        }),
        present: () => "Layanan identitas memberikan respons.\nNilai akses disembunyikan.",
    });
}
async function showJournals() {
    await ensureGobizAccount();
    const request = {
        from: 0,
        size: 20,
        sort: { time: { order: "desc" } },
        query: [{ op: "and", clauses: [] }],
    };
    await httpEvent({
        title: "Aktivitas GoBiz terbaru",
        method: "POST",
        baseUrl: bases.gobiz,
        path: "/journals/search",
        details: "Menampilkan hingga 20 aktivitas terbaru.",
        call: () => gobiz.searchBusinessActivity(request),
        present: (response) => [
            `Aktivitas ditemukan: ${response.total}`,
            ...response.hits.map((hit) => `${hit.type} · ${hit.status} · ${hit.time}\n` +
                `${formatIdr(hit.amount / 100)} · ${hit.reference_id}`),
        ].join("\n"),
    });
}
async function showGoBizLogin() {
    if (!hasGobizSession()) {
        await connectGobizAccount();
        return;
    }
    await menu("GoBiz", "Laporan dan koneksi akun ✿", [
        {
            title: "Aktivitas terbaru",
            description: "Masuk otomatis bila perlu, lalu lihat transaksi terbaru.",
            run: showJournals,
        },
        {
            title: "Hubungkan akun GoBiz",
            description: "Masuk dengan email dan kata sandi GoBiz.",
            run: connectGobizAccount,
        },
        {
            title: "Perbarui koneksi GoBiz",
            description: "Masuk kembali menggunakan sesi yang tersimpan.",
            run: refreshGobizAccount,
        },
    ]);
}
async function transactionMenu() {
    await menu("Transaksi", "Pembayaran QRIS dan pengembalian dana ♡", [
        {
            title: "Cari pembayaran",
            description: "Lihat status dan rincian pembayaran.",
            run: checkPayment,
        },
        {
            title: "Kembalikan dana",
            description: "Kirim pengembalian dana ke pelanggan.",
            run: refundPayment,
        },
        {
            title: "Batalkan pembayaran",
            description: "Batalkan pembayaran QRIS yang belum selesai.",
            run: cancelPayment,
        },
    ]);
}
async function payoutMenu() {
    await menu("Pencairan", "Kelola saldo hasil pembayaran ✿", [
        {
            title: "Ajukan pencairan",
            description: "Periksa saldo dan rekening, lalu kirim permintaan.",
            run: requestPayout,
        },
        {
            title: "Lihat status pencairan",
            description: "Cari rincian pencairan yang sudah dibuat.",
            run: showPayoutStatus,
        },
        {
            title: "Tambahkan rekening pencairan",
            description: "Periksa lalu daftarkan rekening untuk pencairan.",
            run: manageBankAccount,
        },
        {
            title: "Periksa GoPay Tabungan",
            description: "Pastikan rekening GoPay Tabungan dapat digunakan.",
            run: checkGptuRecipient,
        },
    ]);
}
async function walletMenu() {
    await menu("GoPay Wallet", "Saldo, transfer, dan verifikasi tujuan ♡", [
        {
            title: "Ringkasan saldo",
            description: "Lihat saldo GoPay Wallet dan pendapatan usaha.",
            run: showBalances,
        },
        {
            title: "Lihat daftar bank",
            description: "Lihat bank yang tersedia untuk tujuan transfer.",
            run: async () => {
                await showBankList();
            },
        },
        {
            title: "Periksa akun GoPay",
            description: "Pastikan nomor tujuan GoPay dapat digunakan.",
            run: checkGoPayRecipient,
        },
    ]);
}
async function accountMenu() {
    await menu("Akun & koneksi", "Sesi disimpan otomatis di perangkat ini ♡", [
        {
            title: hasMerchantSession()
                ? "Masuk ulang GoPay Merchant"
                : "Hubungkan GoPay Merchant",
            description: "Masuk dengan nomor ponsel dan kode yang dikirim.",
            run: connectMerchantAccount,
        },
        {
            title: "Perbarui GoPay Merchant",
            description: "Segarkan koneksi merchant yang sudah tersimpan.",
            run: refreshMerchantAccount,
        },
        {
            title: hasCustomerSession()
                ? "Hubungkan ulang GoPay Wallet"
                : "Hubungkan GoPay Wallet",
            description: "Wallet disiapkan dari akun merchant yang terhubung.",
            run: connectCustomerWallet,
        },
        {
            title: "Perbarui GoPay Wallet",
            description: "Coba perbarui koneksi wallet yang tersimpan.",
            run: refreshCustomerWallet,
        },
        {
            title: "Perbarui identitas GoPay",
            description: "Segarkan tautan identitas akun GoPay.",
            run: refreshWalletIdentity,
        },
        {
            title: hasGobizSession() ? "Masuk ulang GoBiz" : "Hubungkan GoBiz",
            description: "Masuk dengan email dan kata sandi GoBiz.",
            run: connectGobizAccount,
        },
        {
            title: "Status akun",
            description: "Lihat layanan yang sudah terhubung.",
            run: async () => {
                review("Status akun", "Kredensial tidak ditampilkan", statusRows(), "info");
            },
        },
    ]);
}
async function main() {
    const items = [
        {
            title: "✿ Ringkasan usaha & lokasi",
            description: "Lihat profil dan pilih lokasi usaha aktif.",
            run: showMerchantAndOutlets,
        },
        {
            title: "♡ Buat pembayaran QRIS",
            description: "Buat link pembayaran untuk pelanggan.",
            run: createPaymentRequest,
        },
        {
            title: "✧ Transaksi",
            description: "Cari pembayaran, batalkan, atau kembalikan dana.",
            pauseAfter: false,
            run: transactionMenu,
        },
        {
            title: "❀ Pencairan",
            description: "Periksa saldo, kelola rekening, dan ajukan pencairan.",
            pauseAfter: false,
            run: payoutMenu,
        },
        {
            title: "❥ Transfer",
            description: "Top-up VA atau transfer saldo GoPay Wallet ke tujuan.",
            pauseAfter: false,
            run: transferMenu,
        },
        {
            title: "✦ GoPay Wallet",
            description: "Lihat saldo dan kelola transfer GoPay Customer Web.",
            pauseAfter: false,
            run: walletMenu,
        },
        {
            title: "❁ Aktivitas GoBiz",
            description: "Masuk ke GoBiz dan lihat transaksi terbaru.",
            run: showGoBizLogin,
        },
        {
            title: "♪ Akun & koneksi",
            description: "Hubungkan akun atau lihat status sesi.",
            pauseAfter: false,
            run: accountMenu,
        },
    ];
    await menu("Beranda", "Halowww Chiwa>.< GoPay Customer & Gopay Merchant CLI · pilih menu dari pilihan berikut ♡", items, "Keluar");
    await saveSession();
}
if (!stdin.isTTY || !stdout.isTTY) {
    console.error("TUI ini butuh terminal interaktif (TTY) yaw (╥_╥)");
    process.exit(1);
}
enterTui();
try {
    await main();
}
finally {
    leaveTui();
}
process.exit(0);
