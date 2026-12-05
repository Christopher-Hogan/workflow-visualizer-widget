import { ReactElement, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ValueStatus } from "mendix";
import classNames from "classnames";

import { WorkflowVisualizerContainerProps } from "../typings/WorkflowVisualizerProps";
import { Definition, RecordInfo, STATE_WORD, formatTime } from "./definition";
import { buildModelerLayout } from "./modeler";
import { ModelerDiagram, StepTip, StepTipTarget } from "./ModelerDiagram";

import "./ui/WorkflowVisualizer.css";

const ZOOM_MIN = 0.2;
const ZOOM_MAX = 2;
const ZOOM_STEP = 1.2;
const FOCUS_ZOOM = 1.25;
const SCROLLBAR = 18;

const clampZoom = (z: number): number => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 100) / 100));

/** Nearest ancestor that scrolls vertically (Mendix pages scroll a container, not the window); null = the window. */
function scrollContainer(el: HTMLElement, mustOverflow: boolean): HTMLElement | null {
    let sc = el.parentElement;
    while (sc && !(/(auto|scroll)/.test(getComputedStyle(sc).overflowY) && (!mustOverflow || sc.scrollHeight > sc.clientHeight))) sc = sc.parentElement;
    return sc;
}

/** Toolbar icons (Lucide outlines, ISC licence). */
function ToolIcon({ name }: { name: "lanes" | "focus" | "fit" }): ReactElement {
    const common = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
    switch (name) {
        case "lanes": // stacked rows
            return (
                <svg {...common}>
                    <rect width="18" height="18" x="3" y="3" rx="2" />
                    <path d="M21 9H3" />
                    <path d="M21 15H3" />
                </svg>
            );
        case "focus": // crosshair / locate
            return (
                <svg {...common}>
                    <line x1="2" x2="5" y1="12" y2="12" />
                    <line x1="19" x2="22" y1="12" y2="12" />
                    <line x1="12" x2="12" y1="2" y2="5" />
                    <line x1="12" x2="12" y1="19" y2="22" />
                    <circle cx="12" cy="12" r="7" />
                    <circle cx="12" cy="12" r="3" />
                </svg>
            );
        default: // fit: expand corners
            return (
                <svg {...common}>
                    <path d="M8 3H5a2 2 0 0 0-2 2v3" />
                    <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
                    <path d="M3 16v3a2 2 0 0 0 2 2h3" />
                    <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
                </svg>
            );
    }
}

interface StateRecord {
    modelGuid: string;
    state: string;
    outcome?: string;
    start?: number;
    end?: number;
    due?: number;
    actor?: string;
}

interface InstanceSummary {
    id: string;
    state: string;
    name: string;
    definition: string;
    definitionTitle: string;
    start?: number;
    end?: number;
    currentSteps: string[];
}

interface StateResponse {
    definition: Definition;
    workflow: { id: string; state: string } | null;
    instances?: InstanceSummary[];
    records: StateRecord[];
}

const INSTANCE_STATE: Record<string, string> = {
    InProgress: "In progress",
    Paused: "Paused",
    Failed: "Failed",
    Incompatible: "Incompatible",
    Completed: "Completed",
    Aborted: "Aborted"
};

const isRunning = (state: string): boolean => state === "InProgress" || state === "Paused" || state === "Failed" || state === "Incompatible";

/** "In progress · started 14 Oct, 09:12 · at Manager review (+1)" */
function instanceLabel(i: InstanceSummary, withName: boolean): string {
    const parts: string[] = [];
    if (withName) parts.push(i.name || i.definitionTitle || i.definition.substring(i.definition.lastIndexOf(".") + 1));
    parts.push(INSTANCE_STATE[i.state] || i.state);
    if (i.start) parts.push(`started ${formatTime(new Date(i.start))}`);
    if (isRunning(i.state) && i.currentSteps.length) parts.push(`at ${i.currentSteps[0]}${i.currentSteps.length > 1 ? ` (+${i.currentSteps.length - 1})` : ""}`);
    else if (i.end) parts.push(`ended ${formatTime(new Date(i.end))}`);
    return parts.join(" · ");
}

/** Shown only when the object has more than one instance; grouped by workflow when there are several. */
function InstancePicker({ instances, value, onChange }: { instances: InstanceSummary[]; value: string; onChange: (id: string) => void }): ReactElement {
    const groups = new Map<string, InstanceSummary[]>();
    for (const i of instances) groups.set(i.definition, [...(groups.get(i.definition) ?? []), i]);
    const grouped = groups.size > 1;
    const option = (i: InstanceSummary): ReactElement => (
        <option key={i.id} value={i.id}>
            {instanceLabel(i, !grouped && instances.some(o => o.name !== instances[0].name))}
        </option>
    );
    return (
        <label className="wfv-instance">
            <span className="wfv-sr-only">Workflow instance</span>
            <select className="wfv-instance-select" value={value} onChange={e => onChange(e.target.value)} title="Workflow instance">
                {grouped
                    ? Array.from(groups.values()).map(list => (
                          <optgroup key={list[0].definition} label={list[0].definitionTitle || list[0].definition}>
                              {list.map(option)}
                          </optgroup>
                      ))
                    : instances.map(option)}
            </select>
        </label>
    );
}

declare const mx: { remoteUrl?: string; session?: { sessionData?: { csrftoken?: string }; getConfig?: (k: string) => string } } | undefined;

function stateUrl(contextGuid: string, workflowName?: string, instanceId?: string | null): string {
    const base = typeof mx !== "undefined" && mx && mx.remoteUrl ? mx.remoteUrl : "/";
    const wf = workflowName && workflowName.trim() ? `&workflow=${encodeURIComponent(workflowName.trim())}` : "";
    const inst = instanceId ? `&instance=${encodeURIComponent(instanceId)}` : "";
    return `${base.endsWith("/") ? base : base + "/"}workflowvisualizer/state?context=${encodeURIComponent(contextGuid)}${wf}${inst}`;
}

function csrfToken(): string | undefined {
    try {
        if (typeof mx === "undefined" || !mx || !mx.session) return undefined;
        return mx.session.sessionData?.csrftoken ?? mx.session.getConfig?.("csrftoken");
    } catch (e) {
        return undefined;
    }
}

const toDate = (ms?: number): Date | undefined => (typeof ms === "number" ? new Date(ms) : undefined);

export function WorkflowVisualizer(props: WorkflowVisualizerContainerProps): ReactElement {
    const { context } = props;
    const [lanes, setLanes] = useState<boolean>(props.swimlanes);
    const [editor, setEditor] = useState<boolean>(props.modelerStyle === "editor");
    const [horizontal, setHorizontal] = useState<boolean>(props.modelerDirection === "horizontal");
    const [showStatus, setShowStatus] = useState<boolean>(props.modelerStatus);
    const [focus, setFocus] = useState<boolean>(props.focusCurrent === "onLoad");
    const [now, setNow] = useState<Date>(new Date());
    // last good answer and last failure, each tagged with the request it belongs to (context object + workflow)
    const [loaded, setLoaded] = useState<{ key: string; data: StateResponse } | null>(null);
    const [failed, setFailed] = useState<{ key: string; message: string } | null>(null);
    const [tick, setTick] = useState(0);
    // instance chosen in the selector; null = the server's default (running first, then newest)
    const [instanceId, setInstanceId] = useState<string | null>(null);
    const [zoom, setZoom] = useState(1);
    const [fitMode, setFitMode] = useState<boolean>(props.initialZoom === "fit");
    const [vpWidth, setVpWidth] = useState(0);
    const [vpMaxH, setVpMaxH] = useState(0); // room below the pinned toolbar; 0 = not measured yet
    const [tip, setTip] = useState<StepTipTarget | null>(null); // step under the mouse
    const [panning, setPanning] = useState(false);
    const vpRef = useRef<HTMLDivElement>(null);
    const rootRef = useRef<HTMLDivElement>(null);
    const zoomRef = useRef(1);
    const anchor = useRef<{ x: number; y: number } | null>(null); // diagram point kept at the viewport centre while zooming
    const zoomBeforeFocus = useRef<number | null>(null);
    zoomRef.current = zoom;

    // object data source: normally the enclosing data view's object
    const contextGuid = context.status === ValueStatus.Available && context.value ? String(context.value.id) : undefined;
    const workflowName = props.workflowName;
    const requestKey = contextGuid ? `${contextGuid}|${workflowName ?? ""}` : "";

    // Generic server-side read: the request handler resolves the object's workflow + definition (no app microflows).
    // A failed refresh keeps the last good diagram; the next poll tries again.
    useEffect(() => {
        if (!contextGuid) return undefined;
        let cancelled = false;
        const headers: Record<string, string> = { Accept: "application/json" };
        const token = csrfToken();
        if (token) headers["X-Csrf-Token"] = token;
        fetch(stateUrl(contextGuid, workflowName, instanceId), { credentials: "include", headers })
            .then(async res => {
                const body = await res.json().catch(() => ({}));
                if (cancelled) return;
                if (!res.ok) setFailed({ key: requestKey, message: body.error || `HTTP ${res.status}` });
                else {
                    const data = body as StateResponse;
                    // the chosen instance is gone (deleted, or no longer this object's): follow the default again
                    if (instanceId && (!data.workflow || data.workflow.id !== instanceId)) setInstanceId(null);
                    setLoaded({ key: requestKey, data });
                    setFailed(null);
                }
            })
            .catch(e => !cancelled && setFailed({ key: requestKey, message: String(e) }));
        return () => {
            cancelled = true;
        };
    }, [requestKey, instanceId, tick]);

    // a different context object starts from the default instance again
    useEffect(() => setInstanceId(null), [requestKey]);

    // never show another object's diagram while this one loads
    const data = loaded && loaded.key === requestKey ? loaded.data : null;
    const error = failed && failed.key === requestKey ? failed.message : null;

    const recordMap = useMemo(() => {
        const m = new Map<string, RecordInfo>();
        if (!data) return m;
        for (const r of data.records) {
            const guid = (r.modelGuid || "").toLowerCase();
            if (!guid) continue;
            const info: RecordInfo = { state: r.state, outcome: r.outcome, start: toDate(r.start), end: toDate(r.end), due: toDate(r.due), actor: r.actor, visits: 1, outcomes: r.state === "Completed" && r.outcome != null ? [r.outcome] : [] };
            const prev = m.get(guid);
            if (!prev) m.set(guid, info);
            else {
                // keep the latest run, count how often the activity ran, and keep every completed run's outcome
                const infoLater = !!(info.start && prev.start && info.start.getTime() > prev.start.getTime());
                const latest = infoLater ? info : prev;
                const outcomes = infoLater ? [...prev.outcomes, ...info.outcomes] : [...info.outcomes, ...prev.outcomes];
                m.set(guid, { ...latest, visits: prev.visits + 1, outcomes });
            }
        }
        return m;
    }, [data]);

    const wfState = data && data.workflow ? data.workflow.state : "";
    const workflowEnded = wfState === "Completed" || wfState === "Aborted";
    const def = data ? data.definition : null;
    const geo = useMemo(
        () => (def ? buildModelerLayout(def, recordMap, { horizontal, lanes, editor, now, workflowEnded }) : null),
        [def, recordMap, lanes, now, workflowEnded, horizontal, editor]
    );

    const instances = data ? data.instances ?? [] : [];
    const shownInstanceId = data && data.workflow ? data.workflow.id : "";
    const otherRunning = instances.some(i => i.id !== shownInstanceId && isRunning(i.state));

    // Poll while the workflow can still change: it has not completed or been aborted (a failed or paused workflow
    // can still be retried or resumed), another instance in the selector is still running, or the last request
    // failed and should be retried.
    const keepPolling = !data || !workflowEnded || otherRunning;
    useEffect(() => {
        if (!props.refreshInterval || props.refreshInterval <= 0 || !contextGuid || !keepPolling) return undefined;
        const t = window.setInterval(() => {
            setTick(x => x + 1);
            setNow(new Date());
        }, props.refreshInterval * 1000);
        return () => window.clearInterval(t);
    }, [props.refreshInterval, !!contextGuid, keepPolling]);

    const diagramW = geo ? Math.max(geo.width, 320) : 0;
    const diagramH = geo ? geo.height : 0;
    const current = geo ? geo.nodes.find(n => n.state === "current" || n.state === "overdue" || n.state === "paused") : undefined;

    // Manual zoom keeps the diagram point at the centre of the viewport in place.
    const applyZoom = useCallback((z: number) => {
        const vp = vpRef.current;
        if (vp) anchor.current = { x: (vp.scrollLeft + vp.clientWidth / 2) / zoomRef.current, y: (vp.scrollTop + vp.clientHeight / 2) / zoomRef.current };
        setFitMode(false);
        setZoom(clampZoom(z));
    }, []);

    // Fit = the diagram's width inside the viewport (never above 100%); a tall diagram scrolls inside the viewport,
    // like the Studio Pro editor. Rounded down so the scaled diagram never ends up a pixel wider than the viewport.
    const fitZoom = useCallback((): number => {
        const vp = vpRef.current;
        if (!vp || !diagramW) return 1;
        return clampZoom(Math.floor(Math.min(1, (vp.clientWidth - 4) / diagramW) * 100) / 100);
    }, [diagramW]);

    useLayoutEffect(() => {
        const vp = vpRef.current;
        if (!vp) return;
        if (anchor.current !== null) {
            vp.scrollLeft = anchor.current.x * zoom - vp.clientWidth / 2;
            vp.scrollTop = anchor.current.y * zoom - vp.clientHeight / 2;
            anchor.current = null;
        }
    }, [zoom]);

    // Track the viewport width; fit mode follows resizes and diagram size changes (new style, direction, lanes).
    useEffect(() => {
        const vp = vpRef.current;
        if (!vp) return undefined;
        const measure = (): void => {
            setVpWidth(vp.clientWidth);
            if (fitMode) setZoom(fitZoom());
        };
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(vp);
        return () => ro.disconnect();
    }, [fitMode, fitZoom, !!geo]);

    // The viewport is never taller than the room below the pinned toolbar, so both of its scrollbars stay on
    // screen (a tall diagram scrolls inside the widget, like the Studio Pro editor canvas). Re-measured when the
    // window or the toolbar (wrapping, legend shown or hidden) changes size.
    useEffect(() => {
        const root = rootRef.current;
        if (!root) return undefined;
        const toolbar = root.querySelector(".wfv-toolbar") as HTMLElement | null;
        const measure = (): void => {
            const sc = scrollContainer(root, false);
            const tcs = toolbar ? getComputedStyle(toolbar) : null;
            const above = toolbar && tcs ? (parseFloat(tcs.top) || 0) + toolbar.offsetHeight + (parseFloat(tcs.marginBottom) || 0) : 0;
            const viewH = sc ? sc.clientHeight : window.innerHeight;
            const pinned = viewH - above - 16;
            // where the viewport sits before the page scrolls: when the whole widget fits there, keep it that way
            const vp = vpRef.current;
            const scTop = sc ? sc.getBoundingClientRect().top - sc.scrollTop : -window.scrollY;
            const atRest = vp ? viewH - (vp.getBoundingClientRect().top - scTop) - 12 : pinned;
            setVpMaxH(Math.floor(Math.max(320, atRest >= 320 ? Math.min(pinned, atRest) : pinned)));
        };
        measure();
        const ro = new ResizeObserver(measure);
        if (toolbar) ro.observe(toolbar);
        window.addEventListener("resize", measure);
        return () => {
            ro.disconnect();
            window.removeEventListener("resize", measure);
        };
    }, [!!geo]);

    // the hover card is placed on screen: any scroll, zoom or layout change moves the step away from it
    useEffect(() => {
        if (!tip) return undefined;
        const hide = (): void => setTip(null);
        document.addEventListener("scroll", hide, true);
        return () => document.removeEventListener("scroll", hide, true);
    }, [tip]);
    useEffect(() => setTip(null), [zoom, editor, horizontal, lanes]);

    // Grab-to-pan: drag the canvas with the mouse. Moves the viewport; vertical drags scroll the page once the
    // viewport has no vertical room left. Buttons and the instance selector keep their clicks.
    useEffect(() => {
        const vp = vpRef.current;
        if (!vp) return undefined;
        let drag: { id: number; x: number; y: number; sc: HTMLElement | null } | null = null;
        const onDown = (e: PointerEvent): void => {
            if (e.pointerType !== "mouse" || e.button !== 0) return;
            if ((e.target as HTMLElement).closest("button, a, input, select")) return;
            drag = { id: e.pointerId, x: e.clientX, y: e.clientY, sc: scrollContainer(vp, true) };
            vp.setPointerCapture(e.pointerId);
            setPanning(true);
            e.preventDefault(); // no text selection while dragging
        };
        const onMove = (e: PointerEvent): void => {
            if (!drag || e.pointerId !== drag.id) return;
            const dx = e.clientX - drag.x;
            const dy = e.clientY - drag.y;
            drag.x = e.clientX;
            drag.y = e.clientY;
            vp.scrollLeft -= dx;
            const before = vp.scrollTop;
            vp.scrollTop -= dy;
            const rest = -dy - (vp.scrollTop - before); // what the viewport could not take
            if (!rest) return;
            if (drag.sc) drag.sc.scrollTop += rest;
            else window.scrollBy(0, rest);
        };
        const onUp = (e: PointerEvent): void => {
            if (!drag || e.pointerId !== drag.id) return;
            drag = null;
            if (vp.hasPointerCapture(e.pointerId)) vp.releasePointerCapture(e.pointerId);
            setPanning(false);
        };
        vp.addEventListener("pointerdown", onDown);
        vp.addEventListener("pointermove", onMove);
        vp.addEventListener("pointerup", onUp);
        vp.addEventListener("pointercancel", onUp);
        return () => {
            vp.removeEventListener("pointerdown", onDown);
            vp.removeEventListener("pointermove", onMove);
            vp.removeEventListener("pointerup", onUp);
            vp.removeEventListener("pointercancel", onUp);
        };
    }, [!!geo]);

    // Sticky toolbar offset: stack below any sticky element above the widget in the same scroll area (e.g. a
    // pinned page title). An explicit --wfv-sticky-top on the widget style still wins (see CSS).
    useEffect(() => {
        const root = rootRef.current;
        if (!root) return undefined;
        let scrollTarget: HTMLElement | Window | null = null; // where the cover listens for scrolling
        let gap = 0;
        // The cover only grows as content actually scrolls into the gap, so whatever sits above the widget
        // (a back button, a title) stays visible until it scrolls away on its own.
        const updateCover = (): void => {
            const scrolled = scrollTarget instanceof HTMLElement ? scrollTarget.scrollTop : window.scrollY;
            root.style.setProperty("--wfv-sticky-cover", `${Math.round(Math.min(Math.max(scrolled, 0), gap))}px`);
        };
        const measure = (): void => {
            let offset = 0;
            let sc: HTMLElement | null = null;
            let el: HTMLElement | null = root;
            while (el && el.parentElement) {
                const parent: HTMLElement = el.parentElement;
                for (let sib = el.previousElementSibling as HTMLElement | null; sib; sib = sib.previousElementSibling as HTMLElement | null) {
                    const cs = getComputedStyle(sib);
                    if (cs.position === "sticky") offset = Math.max(offset, (parseFloat(cs.top) || 0) + sib.offsetHeight);
                }
                if (/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) {
                    sc = parent; // reached the scroll container
                    break;
                }
                el = parent;
            }
            // Resting position of the widget inside the scroll area. When it sits near the top (only padding or a
            // pinned title above it), pin the toolbar right there so it never slides; a strip in the page colour
            // covers the gap above it. Further down the page it scrolls up first and pins below the stack.
            const scTop = sc ? sc.getBoundingClientRect().top + (parseFloat(getComputedStyle(sc).borderTopWidth) || 0) : 0;
            const natural = root.getBoundingClientRect().top - scTop + (sc ? sc.scrollTop : window.scrollY);
            const top = natural >= offset && natural <= offset + 160 ? natural : offset;
            root.style.setProperty("--wfv-auto-sticky-top", `${Math.round(top)}px`);
            const next = sc ?? window;
            if (next !== scrollTarget) {
                if (scrollTarget) scrollTarget.removeEventListener("scroll", updateCover);
                scrollTarget = next;
                scrollTarget.addEventListener("scroll", updateCover, { passive: true });
            }
            gap = Math.max(0, top - offset);
            updateCover();
        };
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(root);
        window.addEventListener("resize", measure);
        return () => {
            ro.disconnect();
            window.removeEventListener("resize", measure);
            if (scrollTarget) scrollTarget.removeEventListener("scroll", updateCover);
        };
    }, [!!geo]);

    // Ctrl/Cmd + mouse wheel zooms the diagram instead of the browser page.
    useEffect(() => {
        const vp = vpRef.current;
        if (!vp) return undefined;
        const onWheel = (e: WheelEvent): void => {
            if (!e.ctrlKey && !e.metaKey) return;
            e.preventDefault();
            applyZoom(zoomRef.current * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
        };
        vp.addEventListener("wheel", onWheel, { passive: false });
        return () => vp.removeEventListener("wheel", onWheel);
    }, [applyZoom, !!geo]);

    // Focus: zoom in and scroll the current step to the centre of the viewport and of the page's scroll area.
    // Re-runs when the step moves (new direction, lanes or style).
    useEffect(() => {
        const vp = vpRef.current;
        if (!focus || !current || !vp) return undefined;
        // wait for the zoom transition, otherwise the box is measured at the old scale; a second pass corrects
        // for layout that settles later (scrollbars appearing, the page growing after a big zoom step)
        const centre = (): void => {
            // positions from the layout x zoom (not from the animated step), relative to the unscaled viewport box
            vp.scrollLeft = current.x * zoom - vp.clientWidth / 2;
            vp.scrollTop = current.y * zoom - vp.clientHeight / 2;
            const sc = scrollContainer(vp, true);
            const box = sc ? sc.getBoundingClientRect() : { top: 0, height: window.innerHeight };
            const stepY = vp.getBoundingClientRect().top + current.y * zoom - vp.scrollTop;
            const dy = stepY - (box.top + box.height / 2);
            if (sc) sc.scrollBy({ top: dy });
            else window.scrollBy({ top: dy });
        };
        const t1 = window.setTimeout(centre, 350);
        const t2 = window.setTimeout(centre, 800);
        return () => {
            window.clearTimeout(t1);
            window.clearTimeout(t2);
        };
    }, [focus, current && current.id, current && current.x, current && current.y, zoom]);

    const toggleFocus = (): void => {
        if (!focus) {
            zoomBeforeFocus.current = zoom;
            setFitMode(false);
            setZoom(Math.max(zoom, FOCUS_ZOOM));
        } else if (zoomBeforeFocus.current !== null) {
            setZoom(zoomBeforeFocus.current);
            zoomBeforeFocus.current = null;
        }
        setFocus(!focus);
    };
    useEffect(() => {
        if (focus && current) {
            setFitMode(false);
            setZoom(z => Math.max(z, FOCUS_ZOOM));
        }
    }, [!!current]);

    const schemeClass = `wfv-scheme-${props.colorScheme}`;
    const accent = props.accentColor && props.accentColor.trim() ? props.accentColor.trim() : undefined;
    const themeStyle = (accent ? { ...props.style, ["--wfv-accent" as string]: accent } : props.style) as typeof props.style;

    if (context.status === ValueStatus.Loading || (contextGuid && !data && !error)) {
        return <div className={classNames("wfv", schemeClass, props.class)} style={themeStyle} />;
    }
    if (!geo) {
        const why = !contextGuid ? "no workflow context object" : error ?? "";
        return (
            <div className={classNames("wfv", "wfv-empty", schemeClass, props.class)} style={themeStyle} title={why}>
                Process diagram unavailable for this workflow.
            </div>
        );
    }

    const scaledW = Math.ceil(diagramW * zoom);
    const scaledH = Math.ceil(diagramH * zoom);
    const wide = vpWidth > 0 && scaledW > vpWidth;
    return (
        <div ref={rootRef} className={classNames("wfv", schemeClass, props.class)} style={themeStyle}>
            <div className="wfv-toolbar">
                {instances.length > 1 && <InstancePicker instances={instances} value={instanceId ?? shownInstanceId} onChange={setInstanceId} />}
                {/* the legend explains the run status, so it goes when the status does */}
                {showStatus && (
                    <div className="wfv-legend" aria-hidden="true">
                        <span className="wfv-swatch wfv-swatch-done">Completed</span>
                        <span className="wfv-swatch wfv-swatch-current">In progress</span>
                        <span className="wfv-legend-sep" />
                        <span className="wfv-legend-line">Path taken</span>
                        <span className="wfv-legend-line wfv-legend-future">Upcoming</span>
                        <span className="wfv-legend-line wfv-legend-nt">Not taken</span>
                    </div>
                )}
                <div className="wfv-actions">
                    {props.showViewToggle && (
                        <div className="wfv-seg" role="group" aria-label="Style">
                            <button type="button" className={classNames("wfv-btn", { "wfv-btn-on": !editor })} aria-pressed={!editor} title="Wide cards with a coloured icon per type" onClick={() => setEditor(false)}>
                                Cards
                            </button>
                            <button type="button" className={classNames("wfv-btn", { "wfv-btn-on": editor })} aria-pressed={editor} title="Square tiles like the Studio Pro editor" onClick={() => setEditor(true)}>
                                Editor
                            </button>
                        </div>
                    )}
                    {props.showViewToggle && (
                        <div className="wfv-seg" role="group" aria-label="Direction">
                            <button type="button" className={classNames("wfv-btn", { "wfv-btn-on": !horizontal })} aria-pressed={!horizontal} title="Top to bottom" onClick={() => setHorizontal(false)}>
                                ↓ Vertical
                            </button>
                            <button type="button" className={classNames("wfv-btn", { "wfv-btn-on": horizontal })} aria-pressed={horizontal} title="Left to right" onClick={() => setHorizontal(true)}>
                                → Horizontal
                            </button>
                        </div>
                    )}
                    {props.showViewToggle && (
                        <button type="button" className={classNames("wfv-btn", { "wfv-btn-on": showStatus })} aria-pressed={showStatus} title="Show run status on the model" onClick={() => setShowStatus(!showStatus)}>
                            Status
                        </button>
                    )}
                    {props.showLaneToggle && (
                        <button
                            type="button"
                            className={classNames("wfv-btn", "wfv-icon-btn", { "wfv-btn-on": lanes })}
                            aria-pressed={lanes}
                            aria-label="Swimlanes"
                            title={lanes ? "Swimlanes: on (click to hide)" : "Swimlanes"}
                            onClick={() => setLanes(!lanes)}
                        >
                            <ToolIcon name="lanes" />
                        </button>
                    )}
                    {current && (
                        <button
                            type="button"
                            className={classNames("wfv-btn", "wfv-icon-btn", { "wfv-btn-on": focus })}
                            aria-pressed={focus}
                            aria-label="Focus current step"
                            title={focus ? "Focus current step: on (click to restore the previous view)" : "Focus current step"}
                            onClick={toggleFocus}
                        >
                            <ToolIcon name="focus" />
                        </button>
                    )}
                    <div className="wfv-zoom" role="group" aria-label="Zoom">
                        <button type="button" className="wfv-btn wfv-zoom-btn" title="Zoom out (Ctrl + wheel)" aria-label="Zoom out" disabled={zoom <= ZOOM_MIN} onClick={() => applyZoom(zoom / ZOOM_STEP)}>
                            −
                        </button>
                        <span className="wfv-zoom-level" aria-live="polite">
                            {Math.round(zoom * 100)}%
                        </span>
                        <button type="button" className="wfv-btn wfv-zoom-btn" title="Zoom in (Ctrl + wheel)" aria-label="Zoom in" disabled={zoom >= ZOOM_MAX} onClick={() => applyZoom(zoom * ZOOM_STEP)}>
                            +
                        </button>
                        <button
                            type="button"
                            className={classNames("wfv-btn", "wfv-icon-btn", { "wfv-btn-on": fitMode })}
                            aria-pressed={fitMode}
                            aria-label="Fit to width"
                            title="Fit the process to the width of the widget"
                            onClick={() => {
                                setFocus(false);
                                setFitMode(true);
                                setZoom(fitZoom());
                            }}
                        >
                            <ToolIcon name="fit" />
                        </button>
                        <button
                            type="button"
                            className="wfv-btn"
                            title="Actual size"
                            disabled={zoom === 1 && !fitMode}
                            onClick={() => {
                                setFocus(false);
                                applyZoom(1);
                            }}
                        >
                            100%
                        </button>
                    </div>
                    {props.closeAction && (
                        <button
                            type="button"
                            className="wfv-btn wfv-icon-btn wfv-close-btn"
                            aria-label="Close"
                            title="Close"
                            disabled={!props.closeAction.canExecute || props.closeAction.isExecuting}
                            onClick={() => props.closeAction && props.closeAction.execute()}
                        >
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden="true">
                                <path d="M18 6 6 18" />
                                <path d="m6 6 12 12" />
                            </svg>
                        </button>
                    )}
                </div>
            </div>

            <ol className="wfv-sr-only">
                {geo.nodes.map(n => (
                    <li key={n.id}>{`${n.label}: ${STATE_WORD[n.state]}`}</li>
                ))}
            </ol>

            <div ref={vpRef} className={classNames("wfv-viewport", { "wfv-panning": panning })} style={{ height: Math.min(scaledH + (wide ? SCROLLBAR : 2), vpMaxH || Infinity) }} aria-hidden="true">
                <div className="wfv-sizer" style={{ width: scaledW, height: scaledH }}>
                    <div className="wfv-canvas" style={{ width: diagramW, height: diagramH, transform: `scale(${zoom})` }}>
                        <ModelerDiagram layout={geo} editor={editor} horizontal={horizontal} status={showStatus} lanes={lanes} onTip={panning ? undefined : setTip} />
                    </div>
                    {/* lane names: position: sticky keeps each one in view inside its lane, in step with the browser's own
                        scrolling (moving them from a scroll handler always lags a frame and stutters) */}
                    {geo.lanes.length > 0 && (
                        <div key={`${horizontal}-${lanes}-${editor}`} className="wfv-lane-heads" style={{ ["--wfv-z" as string]: zoom, width: scaledW, height: scaledH }}>
                            {geo.lanes.map(l => (
                                <div key={l.name} className="wfv-lane-track" style={{ left: l.x * zoom, top: l.y * zoom, width: l.w * zoom, height: l.h * zoom }}>
                                    <span className="wfv-lane-head">{l.name}</span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>
            {tip && !panning && <StepTip node={tip.node} rect={tip.rect} bounds={rootRef.current ? rootRef.current.getBoundingClientRect() : undefined} />}
        </div>
    );
}
