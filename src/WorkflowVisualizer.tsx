import { ReactElement, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ValueStatus } from "mendix";
import classNames from "classnames";

import { WorkflowVisualizerContainerProps } from "../typings/WorkflowVisualizerProps";
import { DefActivity, Definition, RecordInfo, STATE_WORD, formatTime, hasOutcomeCaptions, setBranchLabels } from "./definition";
import { buildModelerLayout } from "./modeler";
import { ModelerDiagram, StepTip, StepTipTarget, heatFill } from "./ModelerDiagram";
import { FlowCount, FlowResponse, buildFlowView } from "./flow";
import { CaseCompare, CompareBand, StepCompare, compareCase, compareStep } from "./compare";
import { CompareList, CompareSummary } from "./CompareView";
import { ColourOverrides, ColourPanel, loadOverrides, saveOverrides } from "./ColourPanel";
import { DurationUnit, HeatStat, formatDuration, toHours } from "./heat";

import "./ui/WorkflowVisualizer.css";

const ZOOM_MIN = 0.2;
const ZOOM_MAX = 2;
const ZOOM_STEP = 1.2;
const FOCUS_ZOOM = 1; // readable, with the neighbouring steps still in view (B4: 125% showed one card and no context)
const SCROLLBAR = 18;
const FIT_MIN = 0.5; // Fit never goes below this: smaller text is unreadable, so a big diagram scrolls instead

const clampZoom = (z: number): number => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 100) / 100));

/** Nearest ancestor that scrolls vertically (Mendix pages scroll a container, not the window); null = the window. */
function scrollContainer(el: HTMLElement, mustOverflow: boolean): HTMLElement | null {
    let sc = el.parentElement;
    while (sc && !(/(auto|scroll)/.test(getComputedStyle(sc).overflowY) && (!mustOverflow || sc.scrollHeight > sc.clientHeight))) sc = sc.parentElement;
    return sc;
}

/*! Toolbar icons: Lucide (https://lucide.dev), ISC License, Copyright (c) Lucide Icons and Contributors. */
/** A labelled on/off switch in the Options panel. */
function PanelSwitch({ label, title, on, onChange }: { label: string; title?: string; on: boolean; onChange: (on: boolean) => void }): ReactElement {
    return (
        <div className="wfv-panel-row" title={title}>
            <span>{label}</span>
            <button type="button" role="switch" aria-checked={on} aria-label={label} className={classNames("wfv-switch", { "wfv-switch-on": on })} onClick={() => onChange(!on)} />
        </div>
    );
}

/*!
 * Toolbar icons: Lucide (https://lucide.dev), some derived from Feather.
 *
 * ISC License
 *
 * Copyright (c) 2026 Lucide Icons and Contributors
 *
 * Permission to use, copy, modify, and/or distribute this software for any
 * purpose with or without fee is hereby granted, provided that the above
 * copyright notice and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
 * WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
 * MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
 * ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
 * WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
 * ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
 * OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
 *
 * The MIT License (MIT) (Feather-derived Lucide icons; full list in THIRD_PARTY_NOTICES.txt)
 *
 * Copyright (c) 2013-present Cole Bemis
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
function ToolIcon({ name }: { name: "lanes" | "focus" | "fit" | "palette" | "options" }): ReactElement {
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
        case "palette":
            return (
                <svg {...common}>
                    <circle cx="13.5" cy="6.5" r=".5" fill="currentColor" />
                    <circle cx="17.5" cy="10.5" r=".5" fill="currentColor" />
                    <circle cx="8.5" cy="7.5" r=".5" fill="currentColor" />
                    <circle cx="6.5" cy="12.5" r=".5" fill="currentColor" />
                    <path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z" />
                </svg>
            );
        case "options": // sliders
            return (
                <svg {...common}>
                    <line x1="21" x2="14" y1="4" y2="4" />
                    <line x1="10" x2="3" y1="4" y2="4" />
                    <line x1="21" x2="12" y1="12" y2="12" />
                    <line x1="8" x2="3" y1="12" y2="12" />
                    <line x1="21" x2="16" y1="20" y2="20" />
                    <line x1="12" x2="3" y1="20" y2="20" />
                    <line x1="14" x2="14" y1="2" y2="6" />
                    <line x1="8" x2="8" y1="10" y2="14" />
                    <line x1="16" x2="16" y1="18" y2="22" />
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
    /** The run's ActivityKey and the key of the run before it (module 1.1.0 and later): the exact run order. */
    key?: string;
    prev?: string;
    /** Each person's outcome on this run of a user task (module 1.1.0 and later). */
    votes?: Array<{ user: string; outcome?: string; time?: number }>;
}

/**
 * Records in run order: along the ActivityKey -> PreviousActivityKey chain when the server sends it (steps that run
 * in the same millisecond keep their real order), else by start time.
 */
function inRunOrder(records: StateRecord[]): StateRecord[] {
    const byKey = new Map<string, StateRecord>();
    records.forEach(r => r.key && byKey.set(r.key, r));
    const depth = new Map<StateRecord, number>();
    const depthOf = (r: StateRecord, guard = 0): number => {
        const known = depth.get(r);
        if (known !== undefined) return known;
        const before = r.prev ? byKey.get(r.prev) : undefined;
        const d = before && guard < 10000 ? depthOf(before, guard + 1) + 1 : 0;
        depth.set(r, d);
        return d;
    };
    const chained = byKey.size > 0;
    return records
        .map((r, i) => ({ r, i, d: chained ? depthOf(r) : 0 }))
        .sort((a, b) => a.d - b.d || (a.r.start ?? 0) - (b.r.start ?? 0) || a.i - b.i)
        .map(x => x.r);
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
    /** Called workflows (module 1.1.0 and later), keyed by the Call workflow activity id: the sub-workflow run it
     *  started (from the activity record), or only its definition when the step has not run. */
    subWorkflows?: Record<string, StateResponse>;
}

/** One level below the workflow: an event sub-process of the level above, or the workflow a Call workflow step started. */
type Level = { kind: "sub"; index: number; title: string; scroll?: { x: number; y: number } } | { kind: "call"; id: string; title: string; scroll?: { x: number; y: number } };

interface Shown {
    def: Definition;
    state: StateResponse | null;
    flow: FlowResponse | null;
    /** Event sub-process: only the records of its own activities count. */
    only: Set<string> | null;
}

function activityIds(acts: DefActivity[], out = new Set<string>()): Set<string> {
    for (const a of acts) {
        out.add(a.id.toLowerCase());
        (a.outcomes ?? []).forEach(o => activityIds(o.activities ?? [], out));
        (a.boundaryEvents ?? []).forEach(b => {
            out.add(b.id.toLowerCase());
            activityIds(b.activities ?? [], out);
        });
    }
    return out;
}

function subDefinition(parent: Definition, index: number): Definition | null {
    const sp = (parent.eventSubProcesses ?? [])[index];
    return sp ? { qualifiedName: parent.qualifiedName, title: sp.caption || sp.name || "Event sub-process", activities: sp.activities ?? [] } : null;
}

/** Walks the drill-down path from the workflow to the level on screen; null when the path no longer fits the data. */
function resolveLevel(path: Level[], top: Shown): Shown | null {
    let cur = top;
    for (const lv of path) {
        if (lv.kind === "sub") {
            const d = subDefinition(cur.def, lv.index);
            if (!d) return null;
            cur = { def: d, state: cur.state, flow: cur.flow ? { ...cur.flow, definition: d } : null, only: activityIds(d.activities) };
        } else {
            const s = cur.state && cur.state.subWorkflows ? cur.state.subWorkflows[lv.id] : undefined;
            const f = cur.flow && cur.flow.subFlows ? cur.flow.subFlows[lv.id] : undefined;
            const d = s ? s.definition : f ? f.definition : null;
            if (!d) return null;
            cur = { def: d, state: s ?? null, flow: f ?? null, only: null };
        }
    }
    return cur;
}

/** "Notification, interrupting" and so on, from the type of the sub-process's start event. */
function subTrigger(acts: DefActivity[]): string {
    const start = acts.find(a => a.type.endsWith("EventSubProcessStart"));
    const t = start ? start.type : "";
    const what = t.indexOf("Notification") >= 0 ? "Notification" : t.indexOf("Timer") >= 0 ? "Timer" : "Event";
    return `${what}${t.startsWith("NonInterrupting") ? ", non-interrupting" : t.startsWith("Interrupting") ? ", interrupting" : ""}`;
}

/** Cases (of a flow analysis) in which any of these activities ran. */
function casesWith(flow: FlowResponse, ids: Set<string>): number {
    return flow.patterns.reduce((sum, p) => sum + (p.steps.some(s => ids.has(s[0].toLowerCase())) ? p.n : 0), 0);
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

const MAX_CASES = 2000; // the server's cap per request

function flowUrl(): string {
    const base = typeof mx !== "undefined" && mx && mx.remoteUrl ? mx.remoteUrl : "/";
    return `${base.endsWith("/") ? base : base + "/"}workflowvisualizer/flow`;
}

type View = "case" | "flow" | "compare";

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
    const vpRef = useRef<HTMLDivElement | null>(null);
    const rootRef = useRef<HTMLDivElement | null>(null);
    // The elements as state too: the effects that attach listeners and observers re-run whenever React mounts a new
    // root or viewport (after a loading or empty screen), not only when the diagram first appears.
    const [vpEl, setVpEl] = useState<HTMLDivElement | null>(null);
    const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
    const vpCallback = useCallback((el: HTMLDivElement | null) => {
        vpRef.current = el;
        setVpEl(el);
    }, []);
    const rootCallback = useCallback((el: HTMLDivElement | null) => {
        rootRef.current = el;
        setRootEl(el);
    }, []);
    const zoomRef = useRef(1);
    const anchor = useRef<{ x: number; y: number } | null>(null); // diagram point kept at the viewport centre while zooming
    const zoomBeforeFocus = useRef<number | null>(null);
    zoomRef.current = zoom;

    // object data source: normally the enclosing data view's object
    const contextGuid = context && context.status === ValueStatus.Available && context.value ? String(context.value.id) : undefined;

    // ---- flow analysis: a list of context objects, summed per path and per step ----
    const { cases } = props;
    useEffect(() => {
        if (cases && cases.limit !== MAX_CASES) cases.setLimit(MAX_CASES);
    }, [cases]);
    const caseIds = cases && cases.status === ValueStatus.Available && cases.items ? cases.items.map(i => String(i.id)) : undefined;
    const casesLoading = !!cases && cases.status === ValueStatus.Loading;
    // the list holds more than the cap: only the first MAX_CASES are analysed, so say so
    const casesCut = !!cases && cases.status === ValueStatus.Available && cases.hasMoreItems === true;
    const flowKey = caseIds ? `${caseIds.join(",")}|${props.workflowName ?? ""}` : "";
    const canFlow = !!cases && props.mode !== "single";
    const canSingle = !!context && props.mode !== "flow";
    // the view: this case, flow analysis over the cases, or this case compared to the cases (needs both)
    const canCompare = canFlow && canSingle;
    const [viewChosen, setViewChosen] = useState<View | null>(null); // toolbar choice; null = by the Mode property
    const defaultView: View =
        props.mode === "compare" && canCompare ? "compare" : canFlow && (props.mode === "flow" || props.mode === "auto" || props.mode === "compare" || !canSingle) ? "flow" : "case";
    const view: View = viewChosen ?? defaultView;
    const flowMode = canFlow && view === "flow";
    const compareMode = canCompare && view === "compare";
    const [stat, setStat] = useState<HeatStat>(props.heatStat === "mean" ? "mean" : "median");
    const [flowCount, setFlowCount] = useState<FlowCount>(props.flowCount === "cases" ? "cases" : "passes");
    const [flowLoaded, setFlowLoaded] = useState<{ key: string; data: FlowResponse } | null>(null);
    const [flowFailed, setFlowFailed] = useState<{ key: string; message: string } | null>(null);
    useEffect(() => {
        if (!flowMode || !caseIds || !caseIds.length) return undefined;
        let cancelled = false;
        const headers: Record<string, string> = { Accept: "application/json", "Content-Type": "application/json" };
        const token = csrfToken();
        if (token) headers["X-Csrf-Token"] = token;
        const body = JSON.stringify({ ids: caseIds, workflow: (props.workflowName ?? "").trim() });
        fetch(flowUrl(), { method: "POST", credentials: "include", headers, body })
            .then(async res => {
                const json = await res.json().catch(() => ({}));
                if (cancelled) return;
                if (!res.ok) setFlowFailed({ key: flowKey, message: json.error || `HTTP ${res.status}` });
                else {
                    setFlowLoaded({ key: flowKey, data: json as FlowResponse });
                    setFlowFailed(null);
                }
            })
            .catch(e => !cancelled && setFlowFailed({ key: flowKey, message: String(e) }));
        return () => {
            cancelled = true;
        };
    }, [flowKey, flowMode]);
    const flowData = flowLoaded && flowLoaded.key === flowKey ? flowLoaded.data : null;
    const flowError = flowFailed && flowFailed.key === flowKey ? flowFailed.message : null;
    const thresholdHours = toHours(props.heatThresholdValue, props.heatThresholdUnit as DurationUnit);

    // the user's own colours, per widget on the page (and workflow)
    const colourKey = `wfv-colours:${props.name}:${props.workflowName ?? ""}`;
    const [userColours, setUserColoursState] = useState<ColourOverrides>(() => loadOverrides(colourKey));
    const [optOpen, setOptOpen] = useState(false);
    const [optPage, setOptPage] = useState<"main" | "colours">("main"); // the Options panel shows the colour pickers in place
    const setUserColours = useCallback(
        (o: ColourOverrides) => {
            setUserColoursState(o);
            saveOverrides(colourKey, o);
        },
        [colourKey]
    );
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

    // ---- compare mode: the shown case against the cases in the list (the case itself is left out by the server) ----
    const [cmpBand, setCmpBand] = useState<CompareBand>(props.compareBand === "wide" ? "wide" : "mid");
    const [sameRoute, setSameRoute] = useState(false);
    const [cmpTab, setCmpTab] = useState<"diagram" | "list">("diagram");
    const cmpInstance = data && data.workflow ? data.workflow.id : "";
    const cmpKey = compareMode && caseIds && caseIds.length && contextGuid && cmpInstance ? `${flowKey}|${contextGuid}|${cmpInstance}|${sameRoute}` : "";
    const [cmpLoaded, setCmpLoaded] = useState<{ key: string; data: FlowResponse } | null>(null);
    const [cmpFailed, setCmpFailed] = useState<{ key: string; message: string } | null>(null);
    useEffect(() => {
        if (!cmpKey || !caseIds) return undefined;
        let cancelled = false;
        const headers: Record<string, string> = { Accept: "application/json", "Content-Type": "application/json" };
        const token = csrfToken();
        if (token) headers["X-Csrf-Token"] = token;
        const body = JSON.stringify({ ids: caseIds, workflow: (props.workflowName ?? "").trim(), compare: contextGuid, instance: cmpInstance, sameRoute });
        fetch(flowUrl(), { method: "POST", credentials: "include", headers, body })
            .then(async res => {
                const json = await res.json().catch(() => ({}));
                if (cancelled) return;
                if (!res.ok) setCmpFailed({ key: cmpKey, message: json.error || `HTTP ${res.status}` });
                else {
                    setCmpLoaded({ key: cmpKey, data: json as FlowResponse });
                    setCmpFailed(null);
                }
            })
            .catch(e => !cancelled && setCmpFailed({ key: cmpKey, message: String(e) }));
        return () => {
            cancelled = true;
        };
    }, [cmpKey]);
    const cmpData = cmpLoaded && cmpLoaded.key === cmpKey ? cmpLoaded.data : null;
    const cmpError = cmpFailed && cmpFailed.key === cmpKey ? cmpFailed.message : null;

    // drill-down: event sub-processes and called workflows open in place of the workflow, with a way back up
    const [path, setPath] = useState<Level[]>([]);
    const pendingScroll = useRef<{ x: number; y: number } | null>(null);
    useEffect(() => setPath([]), [requestKey, instanceId, flowMode]);
    const topDef = flowMode ? (flowData ? flowData.definition : null) : data ? data.definition : null;
    const shown = useMemo(
        () => (topDef ? resolveLevel(path, { def: topDef, state: flowMode ? null : data, flow: flowMode ? flowData : null, only: null }) : null),
        [path, topDef, data, flowData, flowMode]
    );
    useEffect(() => {
        if (path.length > 0 && topDef && !shown) setPath([]);
    }, [path, topDef, shown]);
    const openLevel = (lv: Level): void => {
        const vp = vpRef.current;
        setPath(p => [...p, { ...lv, scroll: vp ? { x: vp.scrollLeft, y: vp.scrollTop } : undefined }]);
        setTip(null);
    };
    const backTo = (depth: number): void => {
        if (depth >= path.length) return;
        pendingScroll.current = path[depth].scroll ?? null;
        setPath(p => p.slice(0, depth));
        setTip(null);
    };
    useEffect(() => {
        if (!path.length) return undefined;
        const onKey = (e: KeyboardEvent): void => {
            if (e.key === "Escape") backTo(path.length - 1);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    });

    const levelState = shown ? shown.state : null;
    const recordMap = useMemo(() => {
        const m = new Map<string, RecordInfo>();
        if (!levelState) return m;
        for (const r of inRunOrder(levelState.records ?? [])) {
            const guid = (r.modelGuid || "").toLowerCase();
            if (!guid || (shown && shown.only && !shown.only.has(guid))) continue;
            const info: RecordInfo = { state: r.state, outcome: r.outcome, start: toDate(r.start), end: toDate(r.end), due: toDate(r.due), actor: r.actor, visits: 1, outcomes: r.state === "Completed" && r.outcome != null ? [r.outcome] : [], votes: undefined };
            const prev = m.get(guid);
            const run = prev ? prev.visits + 1 : 1;
            const votes = [...(prev && prev.votes ? prev.votes : []), ...(r.votes ?? []).map(v => ({ user: v.user, outcome: v.outcome, time: toDate(v.time), run }))];
            if (votes.length) info.votes = votes;
            info.runs = [...(prev && prev.runs ? prev.runs : []), { state: r.state, outcome: r.outcome ?? undefined, start: info.start, end: info.end }];
            // runs come in order: keep the latest, count how often the activity ran, keep every run's outcome and votes in order
            m.set(guid, prev ? { ...info, visits: run, outcomes: [...prev.outcomes, ...info.outcomes] } : info);
        }
        return m;
    }, [levelState, shown && shown.only]);

    const wfState = levelState && levelState.workflow ? levelState.workflow.state : "";
    const workflowEnded = wfState === "Completed" || wfState === "Aborted";
    const def = !flowMode && shown ? shown.def : null;
    const levelFlow = flowMode && shown ? shown.flow : null;
    // the Captions switch only shows when some enumeration branch has a caption to switch to
    const shownDef = shown ? shown.def : null;
    const hasCaptions = useMemo(() => (shownDef ? hasOutcomeCaptions(shownDef.activities ?? []) : false), [shownDef]);
    const [branchLabels, setBranchLabelsState] = useState<"caption" | "key">(props.branchLabels === "key" ? "key" : "caption");
    setBranchLabels(branchLabels); // labels are read while laying out and while drawing the hover cards
    const singleGeo = useMemo(
        () => (def && !flowMode ? buildModelerLayout(def, recordMap, { horizontal, lanes, editor, now, workflowEnded }) : null),
        [def, recordMap, lanes, now, workflowEnded, horizontal, editor, flowMode, branchLabels]
    );
    const flowView = useMemo(
        () => (flowMode && levelFlow && levelFlow.cases > 0 ? buildFlowView(levelFlow, { horizontal, lanes, editor, now }, stat, thresholdHours, flowCount) : null),
        [flowMode, levelFlow, horizontal, lanes, editor, stat, thresholdHours, flowCount, branchLabels]
    );
    // compare mode: the case's own diagram, each step marked against the set (top level only; drilled-in levels show the case)
    const cmpOn = compareMode && path.length === 0 && !!cmpData && cmpData.cases > 0 && cmpData.compare?.found !== false;
    const cmpGeo = useMemo(() => {
        if (!singleGeo || !cmpOn || !cmpData) return singleGeo;
        return {
            ...singleGeo,
            nodes: singleGeo.nodes.map(n => {
                if (n.kind !== "card" && n.kind !== "dec") return n;
                const cmp = compareStep(n.record, cmpData.stats[n.id.toLowerCase()], cmpData.cases, cmpBand, n.icon === "user" || n.icon === "multi", workflowEnded);
                return cmp ? { ...n, cmp } : n;
            })
        };
    }, [singleGeo, cmpOn, cmpData, cmpBand, workflowEnded]);
    const geo = flowMode ? (flowView ? flowView.layout : null) : cmpGeo;
    const cmpCase: CaseCompare | null = useMemo(() => {
        if (!cmpOn || !cmpData || !data) return null;
        const inst = (data.instances ?? []).find(i => data.workflow && i.id === data.workflow.id);
        return compareCase(cmpData, recordMap, toDate(inst && inst.start), toDate(inst && inst.end));
    }, [cmpOn, cmpData, data, recordMap]);
    const cmpSteps: Array<{ id: string; label: string; lane?: string; cmp: StepCompare }> = cmpGeo && cmpOn ? cmpGeo.nodes.filter(n => n.cmp && n.kind === "card").map(n => ({ id: n.id, label: n.label, cmp: n.cmp as StepCompare })) : [];

    // Call workflow steps whose sub-workflow the server sent can be opened
    const subOf = (id: string): StateResponse | FlowResponse | undefined =>
        flowMode ? (levelFlow && levelFlow.subFlows ? levelFlow.subFlows[id] : undefined) : levelState && levelState.subWorkflows ? levelState.subWorkflows[id] : undefined;
    const openable = new Set(geo ? geo.nodes.filter(n => n.workflow && subOf(n.id)).map(n => n.id) : []);
    const openCall = (n: { id: string; workflow?: string; label: string }): void => {
        const child = subOf(n.id);
        if (child) openLevel({ kind: "call", id: n.id, title: child.definition.title || n.workflow || n.label });
    };
    // what the level on screen is: how it starts and whether (or how often) it ran
    let levelNote = "";
    if (path.length > 0 && topDef) {
        const lv = path[path.length - 1];
        const parent = resolveLevel(path.slice(0, -1), { def: topDef, state: flowMode ? null : data, flow: flowMode ? flowData : null, only: null });
        if (lv.kind === "sub") {
            const d = parent ? subDefinition(parent.def, lv.index) : null;
            const trig = d ? subTrigger(d.activities) : "";
            const ids = d ? activityIds(d.activities) : new Set<string>();
            const ran = parent && parent.flow ? `ran in ${casesWith(parent.flow, ids)} of ${parent.flow.cases} cases` : levelState && recordMap.size > 0 ? "ran in this case" : "did not run in this case";
            levelNote = `${trig} · ${ran}`;
        } else if (parent && parent.flow) {
            levelNote = `called in ${casesWith(parent.flow, new Set([lv.id.toLowerCase()]))} of ${parent.flow.cases} cases`;
        } else {
            levelNote = levelState && levelState.workflow ? INSTANCE_STATE[levelState.workflow.state] ?? levelState.workflow.state : "not started in this case";
        }
    }
    // back up a level: put the parent where it was
    useLayoutEffect(() => {
        const vp = vpRef.current;
        if (vp && pendingScroll.current) {
            vp.scrollLeft = pendingScroll.current.x;
            vp.scrollTop = pendingScroll.current.y;
            pendingScroll.current = null;
        }
    }, [geo]);

    const instances = data ? data.instances ?? [] : [];
    const shownInstanceId = data && data.workflow ? data.workflow.id : "";
    const otherRunning = instances.some(i => i.id !== shownInstanceId && isRunning(i.state));

    // Poll while the workflow can still change: it has not completed or been aborted (a failed or paused workflow
    // can still be retried or resumed), another instance in the selector is still running, or the last request
    // failed and should be retried.
    const keepPolling = !data || !workflowEnded || otherRunning;
    useEffect(() => {
        if (!props.refreshInterval || props.refreshInterval <= 0 || !contextGuid || !keepPolling || flowMode) return undefined;
        const t = window.setInterval(() => {
            setTick(x => x + 1);
            setNow(new Date());
        }, props.refreshInterval * 1000);
        return () => window.clearInterval(t);
    }, [props.refreshInterval, !!contextGuid, keepPolling, flowMode]);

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

    // Fit = the whole diagram inside the viewport, width and height (never above 100%). A diagram too big for that
    // stops at a readable zoom (FIT_MIN) and scrolls, like the Studio Pro editor. Rounded down so the scaled diagram
    // never ends up a pixel bigger than the viewport.
    const fitZoom = useCallback((): number => {
        const vp = vpRef.current;
        if (!vp || !diagramW) return 1;
        const byW = (vp.clientWidth - 4) / diagramW;
        const byH = vpMaxH && diagramH ? (vpMaxH - SCROLLBAR - 4) / diagramH : Infinity;
        const z = Math.max(Math.min(1, byW, byH), FIT_MIN);
        return clampZoom(Math.floor(z * 100) / 100);
    }, [diagramW, diagramH, vpMaxH]);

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
    }, [fitMode, fitZoom, vpEl, rootEl]);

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
            const padB = parseFloat(getComputedStyle(root).paddingBottom) || 0; // the widget's own padding below the viewport
            const pinned = viewH - above - 16 - padB;
            // where the viewport sits before the page scrolls: when the whole widget fits there, keep it that way
            const vp = vpRef.current;
            const scTop = sc ? sc.getBoundingClientRect().top - sc.scrollTop : -window.scrollY;
            const atRest = vp ? viewH - (vp.getBoundingClientRect().top - scTop) - 12 - padB : pinned;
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
    }, [vpEl, rootEl]);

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
            if ((e.target as Element).closest("button, a, input, select, .wfv-m-drill")) return; // a step that opens keeps its click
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
    }, [vpEl, rootEl]);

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
    }, [vpEl, rootEl]);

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
    }, [applyZoom, vpEl, rootEl]);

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
    // Colours: the app's (expression properties, e.g. a settings object an admin edits), then the user's own
    // choice from the toolbar (kept in this browser) on top. Empty keeps the theme's colours.
    const colourVars: Record<string, string> = {};
    const setVar = (name: string, value?: string): void => {
        if (value && value.trim()) colourVars[name] = value.trim();
    };
    setVar("--wfv-accent", props.accentColor?.value);
    setVar("--wfv-path", props.pathColor?.value);
    setVar("--wfv-heat-low", props.heatLowColor?.value);
    setVar("--wfv-heat-high", props.heatHighColor?.value);
    if (props.userColours) for (const [k, v] of Object.entries(userColours)) setVar(k, v);
    const themeStyle = (Object.keys(colourVars).length ? { ...props.style, ...colourVars } : props.style) as typeof props.style;

    // Case / Compare / Flow analysis: also shown on the loading and empty screens, so the user can always switch back
    const viewSeg = canFlow && canSingle ? (
        <div className="wfv-seg" role="group" aria-label="View">
                <button type="button" className={classNames("wfv-btn", { "wfv-btn-on": view === "case" })} aria-pressed={view === "case"} title="This case and its run status" onClick={() => setViewChosen("case")}>
                    Case
                </button>
                <button type="button" className={classNames("wfv-btn", { "wfv-btn-on": compareMode })} aria-pressed={compareMode} title="This case against the cases in the list, step by step" onClick={() => setViewChosen("compare")}>
                    Compare
                </button>
                <button type="button" className={classNames("wfv-btn", { "wfv-btn-on": flowMode })} aria-pressed={flowMode} title="Paths and time in step over all cases in the list" onClick={() => setViewChosen("flow")}>
                    Flow analysis
                </button>
        </div>
    ) : null;
    const loading = flowMode
        ? casesLoading || (!!caseIds && caseIds.length > 0 && !flowData && !flowError)
        : (!!context && context.status === ValueStatus.Loading) || (!!contextGuid && !data && !error) || (compareMode && !!cmpKey && !cmpData && !cmpError);
    if (loading) {
        // the analysis can take a few seconds over many cases: show that something is being built
        const n = caseIds ? caseIds.filter(id => !(compareMode && id === contextGuid)).length : 0;
        const what = compareMode ? `Comparing this case with ${n} cases…` : flowMode ? `Analysing ${n} cases…` : "Loading the workflow…";
        return (
            <div className={classNames("wfv", schemeClass, props.class)} style={themeStyle}>
                {viewSeg && <div className="wfv-toolbar">{viewSeg}</div>}
                <div className="wfv-loading" role="status" aria-live="polite">
                    <svg className="wfv-loading-art" viewBox="0 0 120 150" width="120" height="150" aria-hidden="true">
                        <path className="wfv-loading-line" d="M60 18 V42 M60 66 V84 M60 84 H30 V96 M60 84 H90 V96 M30 120 V132 H60 M90 120 V132 H60 V146" />
                        <circle className="wfv-loading-node wfv-ld-1" cx="60" cy="10" r="8" />
                        <rect className="wfv-loading-node wfv-ld-2" x="30" y="42" width="60" height="24" rx="4" />
                        <rect className="wfv-loading-node wfv-ld-3" x="6" y="96" width="48" height="24" rx="4" />
                        <rect className="wfv-loading-node wfv-ld-4" x="66" y="96" width="48" height="24" rx="4" />
                    </svg>
                    <span className="wfv-loading-text">{what}</span>
                </div>
            </div>
        );
    }
    if (!geo) {
        const why = flowMode ? flowError ?? (flowData ? "no workflow instances in these cases" : "no cases") : !contextGuid ? "no workflow context object" : error ?? "";
        return (
            <div className={classNames("wfv", schemeClass, props.class)} style={themeStyle}>
                {viewSeg && <div className="wfv-toolbar">{viewSeg}</div>}
                <div className="wfv-empty" title={why}>
                    {flowMode ? (flowError ? "Could not analyse the cases." : "No workflow cases to analyse.") : "Process diagram unavailable for this workflow."}
                    {why && <div className="wfv-empty-why">{why}</div>}
                </div>
            </div>
        );
    }

    // the level's event sub-processes, as cards above the diagram (opened in place of it)
    const subCards = shown
        ? (shown.def.eventSubProcesses ?? []).map((sp, index) => {
              const ids = activityIds(sp.activities ?? []);
              const title = sp.caption || sp.name || "Event sub-process";
              const trigger = subTrigger(sp.activities ?? []);
              if (levelFlow) {
                  const c = casesWith(levelFlow, ids);
                  return { index, title, trigger, ran: c > 0, status: `ran in ${c} of ${levelFlow.cases} cases` };
              }
              const ran = !!levelState && (levelState.records ?? []).some(r => ids.has((r.modelGuid || "").toLowerCase()));
              return { index, title, trigger, ran, status: ran ? "ran" : "did not run" };
          })
        : [];
    // the Options panel: this view's choices and the display settings, out of the toolbar
    const listShown = cmpOn && cmpTab === "list"; // the step list has nothing to zoom
    const hasDisplay = props.showViewToggle || props.showLaneToggle || props.userColours;
    const hasOptions = hasDisplay || compareMode || (flowMode && props.showViewToggle);
    // the active choices of this view, beside the Options button, so they are seen without opening the panel
    const optSummary = compareMode
        ? [sameRoute ? "Same route" : "All cases", cmpBand === "mid" ? "middle 50%" : "middle 80%", cmpOn && cmpTab === "list" ? "list" : ""].filter(Boolean).join(" · ")
        : flowMode && props.showViewToggle
        ? `${flowCount === "passes" ? "Every pass" : "Each case once"} · ${stat === "median" ? "Median" : "Mean"}`
        : "";
    const scaledW = Math.ceil(diagramW * zoom);
    const scaledH = Math.ceil(diagramH * zoom);
    const wide = vpWidth > 0 && scaledW > vpWidth;
    return (
        <div ref={rootCallback} className={classNames("wfv", schemeClass, props.class)} style={themeStyle}>
            <div className="wfv-toolbar">
                {viewSeg}
                {!flowMode && instances.length > 1 && <InstancePicker instances={instances} value={instanceId ?? shownInstanceId} onChange={setInstanceId} />}
                <div className="wfv-actions">
                    {optSummary && (
                        <button type="button" className="wfv-opt-summary" title="Options for this view" onClick={() => setOptOpen(true)}>
                            {optSummary}
                        </button>
                    )}
                    {hasOptions && (
                        <button type="button" className={classNames("wfv-btn", "wfv-opt-btn", { "wfv-btn-on": optOpen })} aria-pressed={optOpen} aria-expanded={optOpen} title="Options" onClick={() => {
                                setOptPage("main");
                                setOptOpen(!optOpen);
                            }}>
                            <ToolIcon name="options" /> Options
                        </button>
                    )}
                    {current && !listShown && (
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
                    {!listShown && (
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
                    )}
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
                {optOpen && hasOptions && (
                    <div className="wfv-panel-anchor">
                        <aside className="wfv-panel" aria-label="Options" style={{ maxHeight: vpMaxH ? `min(${vpMaxH}px, calc(100vh - 120px))` : "calc(100vh - 120px)" }}>
                            <div className="wfv-panel-head">
                                {optPage === "colours" ? (
                                    <button type="button" className="wfv-back-link" title="Back to Options" onClick={() => setOptPage("main")}>
                                        ‹ Colours
                                    </button>
                                ) : (
                                    <span>Options</span>
                                )}
                                <button type="button" className="wfv-btn wfv-icon-btn" aria-label="Close options" title="Close" onClick={() => { setOptOpen(false); setOptPage("main"); }}>
                                    ×
                                </button>
                            </div>
                            {optPage === "colours" && props.userColours ? (
                                <ColourPanel rootRef={rootRef} overrides={userColours} onChange={setUserColours} flow={flowMode} onClose={() => setOptOpen(false)} onBack={() => setOptPage("main")} />
                            ) : (
                                <>
                            {compareMode && (
                                <section>
                                    <h4>Compare</h4>
                                    <div className="wfv-panel-row">
                                        <span>Compare with</span>
                                        <div className="wfv-seg" role="group" aria-label="Compare with">
                                            <button type="button" className={classNames("wfv-btn", { "wfv-btn-on": !sameRoute })} aria-pressed={!sameRoute} title="Every case in the list" onClick={() => setSameRoute(false)}>
                                                All cases
                                            </button>
                                            <button type="button" className={classNames("wfv-btn", { "wfv-btn-on": sameRoute })} aria-pressed={sameRoute} title="Only cases that ran the same steps as this one (loops not counted)" onClick={() => setSameRoute(true)}>
                                                Same route
                                            </button>
                                        </div>
                                    </div>
                                    <p className="wfv-panel-hint">{sameRoute ? "Only cases that ran the same set of steps as this one. Repeats don't count, so a case that looped still matches." : "Every case in the list the page gives the widget."}</p>
                                    {props.showViewToggle && (
                                        <div className="wfv-panel-row">
                                            <span title="A step is flagged when this case is outside this share of the cases">Normal range</span>
                                            <div className="wfv-seg" role="group" aria-label="Normal range">
                                                <button type="button" className={classNames("wfv-btn", { "wfv-btn-on": cmpBand === "mid" })} aria-pressed={cmpBand === "mid"} title="Flag a step when this case is outside the middle 50% of cases" onClick={() => setCmpBand("mid")}>
                                                    Mid 50%
                                                </button>
                                                <button type="button" className={classNames("wfv-btn", { "wfv-btn-on": cmpBand === "wide" })} aria-pressed={cmpBand === "wide"} title="Flag a step when this case is outside the middle 80% of cases" onClick={() => setCmpBand("wide")}>
                                                    Mid 80%
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                    {cmpOn && (
                                        <div className="wfv-panel-row">
                                            <span>Show as</span>
                                            <div className="wfv-seg" role="group" aria-label="Show as">
                                                <button type="button" className={classNames("wfv-btn", { "wfv-btn-on": cmpTab === "diagram" })} aria-pressed={cmpTab === "diagram"} onClick={() => setCmpTab("diagram")}>
                                                    Diagram
                                                </button>
                                                <button type="button" className={classNames("wfv-btn", { "wfv-btn-on": cmpTab === "list" })} aria-pressed={cmpTab === "list"} onClick={() => setCmpTab("list")}>
                                                    List
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </section>
                            )}
                            {flowMode && props.showViewToggle && (
                                <section>
                                    <h4>Flow analysis</h4>
                                    <div className="wfv-panel-row">
                                        <span>Line width</span>
                                        <div className="wfv-seg" role="group" aria-label="Count paths by">
                                            <button type="button" className={classNames("wfv-btn", { "wfv-btn-on": flowCount === "passes" })} aria-pressed={flowCount === "passes"} title="Every time a path is followed; a decision's branches add up to 100%" onClick={() => setFlowCount("passes")}>
                                                Every pass
                                            </button>
                                            <button type="button" className={classNames("wfv-btn", { "wfv-btn-on": flowCount === "cases" })} aria-pressed={flowCount === "cases"} title="How many cases ever took each path" onClick={() => setFlowCount("cases")}>
                                                Each case once
                                            </button>
                                        </div>
                                    </div>
                                    <p className="wfv-panel-hint">{flowCount === "passes" ? "Counts every time a path is taken, so loops make lines wider. A decision's branches add up to 100%." : "Counts each case once per path, so loops don't make lines wider."}</p>
                                    <div className="wfv-panel-row">
                                        <span>Time in step</span>
                                        <div className="wfv-seg" role="group" aria-label="Time in step">
                                            <button type="button" className={classNames("wfv-btn", { "wfv-btn-on": stat === "median" })} aria-pressed={stat === "median"} title="Typical case: one stuck task barely moves it" onClick={() => setStat("median")}>
                                                Median
                                            </button>
                                            <button type="button" className={classNames("wfv-btn", { "wfv-btn-on": stat === "mean" })} aria-pressed={stat === "mean"} title="Average" onClick={() => setStat("mean")}>
                                                Mean
                                            </button>
                                        </div>
                                    </div>
                                </section>
                            )}
                            {hasDisplay && !listShown && (
                                <section>
                                    <h4>Display</h4>
                                    {props.showViewToggle && (
                                        <div className="wfv-panel-row">
                                            <span>Style</span>
                                            <div className="wfv-seg" role="group" aria-label="Style">
                                                <button type="button" className={classNames("wfv-btn", { "wfv-btn-on": !editor })} aria-pressed={!editor} title="Wide cards with a coloured icon per type" onClick={() => setEditor(false)}>
                                                    Cards
                                                </button>
                                                <button type="button" className={classNames("wfv-btn", { "wfv-btn-on": editor })} aria-pressed={editor} title="Square tiles like the Studio Pro editor" onClick={() => setEditor(true)}>
                                                    Editor
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                    {props.showViewToggle && (
                                        <div className="wfv-panel-row">
                                            <span>Direction</span>
                                            <div className="wfv-seg" role="group" aria-label="Direction">
                                                <button type="button" className={classNames("wfv-btn", { "wfv-btn-on": !horizontal })} aria-pressed={!horizontal} title="Top to bottom" onClick={() => setHorizontal(false)}>
                                                    ↓ Vertical
                                                </button>
                                                <button type="button" className={classNames("wfv-btn", { "wfv-btn-on": horizontal })} aria-pressed={horizontal} title="Left to right" onClick={() => setHorizontal(true)}>
                                                    → Horizontal
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                    {props.showViewToggle && hasCaptions && (
                                        <PanelSwitch label="Branch labels as captions" title="Off shows enumeration keys, as in Studio Pro" on={branchLabels === "caption"} onChange={on => setBranchLabelsState(on ? "caption" : "key")} />
                                    )}
                                    {props.showViewToggle && !flowMode && <PanelSwitch label="Run status" title="Show run status on the model" on={showStatus} onChange={setShowStatus} />}
                                    {props.showLaneToggle && <PanelSwitch label="Swimlanes" on={lanes} onChange={setLanes} />}
                                    {props.userColours && (
                                        <div className="wfv-panel-row">
                                            <span>Colours</span>
                                            <button
                                                type="button"
                                                className={classNames("wfv-btn", "wfv-colour-btn")}
                                                onClick={() => setOptPage("colours")}
                                            >
                                                <ToolIcon name="palette" /> Change…
                                            </button>
                                        </div>
                                    )}
                                </section>
                            )}
                                </>
                            )}
                        </aside>
                    </div>
                )}
            </div>

            {path.length > 0 && topDef && (
                <div className="wfv-crumbs">
                    <button type="button" className="wfv-btn wfv-crumb-back" title="Back up one level (Esc)" aria-label="Back" onClick={() => backTo(path.length - 1)}>
                        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                            <path d="M10 3 5 8l5 5" />
                        </svg>
                    </button>
                    <nav className="wfv-crumb-trail" aria-label="Workflow levels">
                        <button type="button" className="wfv-crumb" onClick={() => backTo(0)}>
                            {topDef.title || topDef.qualifiedName}
                        </button>
                        {path.map((lv, i) => (
                            <span key={i} className="wfv-crumb-step">
                                <span className="wfv-crumb-sep">›</span>
                                {i === path.length - 1 ? (
                                    <span className="wfv-crumb wfv-crumb-here">
                                        {lv.title}
                                        <span className="wfv-crumb-kind">{lv.kind === "sub" ? "event sub-process" : "called workflow"}</span>
                                    </span>
                                ) : (
                                    <button type="button" className="wfv-crumb" onClick={() => backTo(i + 1)}>
                                        {lv.title}
                                    </button>
                                )}
                            </span>
                        ))}
                    </nav>
                    <span className="wfv-crumb-note">{levelNote}</span>
                </div>
            )}
            {subCards.length > 0 && !listShown && (
                <div className="wfv-subs" role="group" aria-label="Event sub-processes">
                    <span className="wfv-subs-label">Event sub-processes</span>
                    {subCards.map(c => (
                        <button
                            key={c.index}
                            type="button"
                            className={classNames("wfv-sub-card", { "wfv-sub-ran": c.ran, "wfv-sub-idle": !c.ran })}
                            title={`Open "${c.title}"`}
                            onClick={() => openLevel({ kind: "sub", index: c.index, title: c.title })}
                        >
                            <svg viewBox="0 0 16 16" width="16" height="16" className="wfv-sub-icon" aria-hidden="true">
                                {c.trigger.startsWith("Timer") ? <path d="M8 4.5V8l2.5 1.5M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0Z" /> : <path d="M4 6.5a4 4 0 0 1 8 0c0 3 1.5 4 1.5 4h-11S4 9.5 4 6.5ZM6.5 13a1.6 1.6 0 0 0 3 0" />}
                            </svg>
                            <span className="wfv-sub-text">
                                <span className="wfv-sub-title">{c.title}</span>
                                <span className="wfv-sub-meta">
                                    {c.trigger} · {c.status}
                                </span>
                            </span>
                            <svg viewBox="0 0 16 16" width="14" height="14" className="wfv-sub-open" aria-hidden="true">
                                <path d="M5 11 11 5M6.5 5H11v4.5" />
                            </svg>
                        </button>
                    ))}
                </div>
            )}

            {(flowMode || compareMode) && (casesCut || (flowMode && flowData?.truncated)) && (
                <div className="wfv-cmp-note">Only the first {MAX_CASES.toLocaleString()} cases in the list are used. Filter the list to analyse the others.</div>
            )}
            {compareMode && cmpData && cmpData.compare && !cmpData.compare.found && (
                <div className="wfv-cmp-note">This case's workflow could not be found for the comparison, so there is nothing to compare.</div>
            )}
            {compareMode && cmpError && <div className="wfv-cmp-note">Could not compare: {cmpError}</div>}
            {compareMode && cmpData && cmpData.cases === 0 && cmpData.compare?.found !== false && <div className="wfv-cmp-note">{sameRoute ? "No other case in the list took the same route." : "No other cases in the list to compare with."}</div>}
            {cmpCase && cmpData && <CompareSummary c={cmpCase} cases={cmpData.cases} steps={cmpSteps} />}
            {cmpOn && cmpTab === "list" && <CompareList steps={cmpSteps} band={cmpBand} />}

            <ol className="wfv-sr-only">
                {geo.nodes.map(n => (
                    <li key={n.id}>{`${n.label}: ${STATE_WORD[n.state]}`}</li>
                ))}
            </ol>

            <div ref={vpCallback} className={classNames("wfv-viewport", { "wfv-panning": panning, "wfv-hidden": cmpOn && cmpTab === "list" })} style={{ height: Math.min(scaledH + (wide ? SCROLLBAR : 2), vpMaxH || Infinity) }} aria-hidden="true">
                <div className="wfv-sizer" style={{ width: scaledW, height: scaledH }}>
                    <div className="wfv-canvas" style={{ width: diagramW, height: diagramH, transform: `scale(${zoom})` }}>
                        <ModelerDiagram layout={geo} editor={editor} horizontal={horizontal} status={flowMode || showStatus} lanes={lanes} onTip={panning ? undefined : setTip} onOpen={openCall} openable={openable} heat={flowView ? flowView.edgeShare : undefined} heatTitles={flowView ? flowView.edgeTitles : undefined} />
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
            {/* the legend under the diagram: it explains the colours, so it stays visible */}
            {flowMode && flowView && flowData && (
                <div className="wfv-legend wfv-legend-flow">
                    <span className="wfv-legend-line wfv-legend-width" title={flowData.truncated ? `Only the first ${flowData.maxObjects} objects were analysed` : undefined}>
                        {flowCount === "passes" ? `Line width = every pass (busiest: ${flowView.maxPasses}) · ${flowData.cases} cases` : `Line width = share of ${flowData.cases} cases`}
                        {flowData.truncated ? " (cut)" : ""}
                    </span>
                    <span className="wfv-legend-sep" />
                    <span>Step colour = {stat} time in step:</span>
                    {flowView.scale.threshold !== undefined ? (
                        <span className="wfv-legend-heat">
                            <i style={{ background: heatFill(0) }} /> ≤ {formatDuration(flowView.scale.threshold)} <i style={{ background: heatFill(1) }} /> &gt; {formatDuration(flowView.scale.threshold)}
                        </span>
                    ) : (
                        <span className="wfv-legend-heat">
                            {formatDuration(flowView.scale.fast)}
                            {[0, 0.25, 0.5, 0.75, 1].map(t => (
                                <i key={t} style={{ background: heatFill(t) }} />
                            ))}
                            {formatDuration(flowView.scale.slow)}
                        </span>
                    )}
                </div>
            )}
            {cmpOn && cmpTab === "diagram" && (
                <div className="wfv-legend wfv-legend-cmp" title={`Normal range = the ${cmpBand === "mid" ? "middle 50%" : "middle 80%"} of the cases' time per run in that step`}>
                    <span className="wfv-cmp-key wfv-cmp-key-slow">Slower than normal</span>
                    <span className="wfv-cmp-key wfv-cmp-key-fast">Faster than normal</span>
                    <span className="wfv-cmp-key wfv-cmp-key-loop">Ran more often / rare step</span>
                    <span className="wfv-cmp-key wfv-cmp-key-skip">Skipped (most cases run it)</span>
                    <span className="wfv-cmp-key">Normal</span>
                    <span className="wfv-legend-sep" />
                    <span className="wfv-legend-line">Path this case took</span>
                </div>
            )}
            {!flowMode && !cmpOn && showStatus && (
                <div className="wfv-legend" aria-hidden="true">
                    <span className="wfv-swatch wfv-swatch-done">Completed</span>
                    <span className="wfv-swatch wfv-swatch-current">In progress</span>
                    <span className="wfv-legend-sep" />
                    <span className="wfv-legend-line">Path taken</span>
                    <span className="wfv-legend-line wfv-legend-future">Upcoming</span>
                    <span className="wfv-legend-line wfv-legend-nt">Not taken</span>
                </div>
            )}
            {tip && !panning && <StepTip node={tip.node} rect={tip.rect} bounds={rootRef.current ? rootRef.current.getBoundingClientRect() : undefined} band={cmpBand} />}
        </div>
    );
}
