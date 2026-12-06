// Toolbar colour button: each user can override the widget's colours with the browser's own colour picker.
// The choice is kept in the browser (localStorage), per widget on the page; Reset returns to the app's colours.
import { ReactElement, RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

export type ColourVar = "--wfv-accent" | "--wfv-path" | "--wfv-heat-low" | "--wfv-heat-high";
export type ColourOverrides = Partial<Record<ColourVar, string>>;

/** What each colour sets, and the CSS variable the diagram actually draws with (to show the current colour). */
const ROWS: Array<{ v: ColourVar; label: string; drawn: string; flowOnly?: boolean }> = [
    { v: "--wfv-accent", label: "Current step", drawn: "--wfv-accent" },
    { v: "--wfv-path", label: "Paths", drawn: "--wfv-m-path" },
    { v: "--wfv-heat-low", label: "Fast steps", drawn: "--wfv-m-heat-low", flowOnly: true },
    { v: "--wfv-heat-high", label: "Slow steps", drawn: "--wfv-m-heat-high", flowOnly: true }
];

const HEX = /^#[0-9a-f]{6}$/i;

export function loadOverrides(key: string): ColourOverrides {
    try {
        const raw = window.localStorage.getItem(key);
        const parsed = raw ? JSON.parse(raw) : {};
        const out: ColourOverrides = {};
        for (const r of ROWS) if (typeof parsed[r.v] === "string" && HEX.test(parsed[r.v])) out[r.v] = parsed[r.v];
        return out;
    } catch (e) {
        return {};
    }
}

export function saveOverrides(key: string, o: ColourOverrides): void {
    try {
        if (Object.keys(o).length) window.localStorage.setItem(key, JSON.stringify(o));
        else window.localStorage.removeItem(key);
    } catch (e) {
        // private mode or storage full: the choice lasts until the page is left
    }
}

/** The colour a CSS variable resolves to inside the widget, as #rrggbb for <input type="color">. */
function resolvedHex(root: HTMLElement, cssVar: string): string {
    const probe = document.createElement("span");
    probe.style.color = `var(${cssVar})`;
    probe.style.display = "none";
    root.appendChild(probe);
    const c = getComputedStyle(probe).color;
    root.removeChild(probe);
    const nums = (c.match(/[\d.]+/g) ?? []).map(Number);
    if (nums.length < 3) return "#000000";
    // rgb(r, g, b) is 0..255; color(srgb r g b) is 0..1
    const scale = c.startsWith("color(") ? 255 : 1;
    return `#${nums
        .slice(0, 3)
        .map(n => Math.max(0, Math.min(255, Math.round(n * scale))).toString(16).padStart(2, "0"))
        .join("")}`;
}

export function ColourPanel({
    rootRef,
    overrides,
    onChange,
    flow,
    onClose,
    onBack
}: {
    rootRef: RefObject<HTMLDivElement | null>;
    overrides: ColourOverrides;
    onChange: (o: ColourOverrides) => void;
    flow: boolean;
    onClose: () => void;
    /** Shown inside the Options panel: no popup placement, and a back link to the panel instead of outside-click close. */
    onBack?: () => void;
}): ReactElement {
    const ref = useRef<HTMLDivElement>(null);
    const [current, setCurrent] = useState<Record<string, string>>({});
    // read the colours actually in use (app colour, theme or override) to start each picker from
    useLayoutEffect(() => {
        const root = rootRef.current;
        if (!root) return;
        const now: Record<string, string> = {};
        for (const r of ROWS) now[r.v] = overrides[r.v] ?? resolvedHex(root, r.drawn);
        setCurrent(now);
    }, [overrides, rootRef]);
    // open below the whole toolbar, under the palette button, so it never covers the zoom or other buttons
    const [at, setAt] = useState<{ top: number; left: number } | null>(null);
    useLayoutEffect(() => {
        const root = rootRef.current;
        const panel = ref.current;
        if (!root || !panel || onBack) return;
        const box = root.getBoundingClientRect();
        const bar = root.querySelector(".wfv-toolbar");
        const btn = root.querySelector(".wfv-colour-btn");
        const top = bar ? bar.getBoundingClientRect().bottom - box.top + 6 : 52;
        const right = btn ? btn.getBoundingClientRect().right - box.left : box.width - 8;
        setAt({ top, left: Math.max(8, Math.min(right - panel.offsetWidth, box.width - panel.offsetWidth - 8)) });
    }, [rootRef, flow, onBack]);
    // close on Escape or a click outside the panel and its button
    useEffect(() => {
        const key = (e: KeyboardEvent): void => {
            if (e.key === "Escape") (onBack ?? onClose)();
        };
        const down = (e: MouseEvent): void => {
            const t = e.target as Node;
            if (!onBack && ref.current && !ref.current.contains(t) && !(t instanceof Element && t.closest(".wfv-colour-btn"))) onClose();
        };
        document.addEventListener("keydown", key);
        document.addEventListener("mousedown", down);
        return () => {
            document.removeEventListener("keydown", key);
            document.removeEventListener("mousedown", down);
        };
    }, [onClose, onBack]);
    return (
        <div ref={ref} className={onBack ? "wfv-colour-inline" : "wfv-colour-panel"} role={onBack ? undefined : "dialog"} aria-label="Colours" style={at && !onBack ? { top: at.top, left: at.left, right: "auto" } : undefined}>
            {/* inside the Options panel its header carries the title and the way back */}
            {onBack ? null : <div className="wfv-colour-title">Colours</div>}
            {ROWS.filter(r => flow || !r.flowOnly).map(r => (
                <div key={r.v} className="wfv-colour-row">
                    <label htmlFor={`wfv-c${r.v}`}>{r.label}</label>
                    <input
                        id={`wfv-c${r.v}`}
                        type="color"
                        aria-label={`${r.label} colour`}
                        value={current[r.v] ?? "#000000"}
                        onChange={e => onChange({ ...overrides, [r.v]: e.target.value })}
                    />
                    <button
                        type="button"
                        className="wfv-btn wfv-colour-reset"
                        disabled={!overrides[r.v]}
                        title="Back to the app's colour"
                        onClick={() => {
                            const next = { ...overrides };
                            delete next[r.v];
                            onChange(next);
                        }}
                    >
                        Reset
                    </button>
                </div>
            ))}
            <div className="wfv-colour-foot">
                <span>Saved in this browser only.</span>
                <button type="button" className="wfv-btn" disabled={!Object.keys(overrides).length} onClick={() => onChange({})}>
                    Reset all
                </button>
            </div>
        </div>
    );
}
