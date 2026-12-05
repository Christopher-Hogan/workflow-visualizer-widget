import { MouseEvent, ReactElement, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import classNames from "classnames";

import { CARD_H, CARD_W, MIcon, MNode, ModelerLayout, TILE } from "./modeler";
import { STATE_WORD, StepState, formatTime, outcomeLabel } from "./definition";

const TYPE_NAME: Record<MIcon, string> = {
    user: "User task",
    multi: "Multi-user task",
    mf: "Call microflow",
    ai: "AI agent task",
    wf: "Call workflow",
    timer: "Wait for timer",
    bell: "Wait for notification",
    jump: "Jump",
    step: "Activity"
};

/** Type colour family (Cards style); the Editor style draws everything in grey like Studio Pro. */
const TONE: Record<MIcon, string> = { user: "user", multi: "user", mf: "flow", wf: "flow", ai: "ai", timer: "misc", bell: "misc", jump: "misc", step: "misc" };

export interface StepTipTarget {
    node: MNode;
    rect: DOMRect; // the step on screen
}

/** Hover card for a step: what it is, and what happened to it. */
export function StepTip({ node: n, rect, bounds }: StepTipTarget & { bounds?: DOMRect }): ReactElement {
    const kind = n.icon ? TYPE_NAME[n.icon] : n.kind === "dec" ? "Decision" : n.kind === "par" ? "Parallel split" : n.kind === "join" ? "Parallel join" : n.kind === "start" ? "Start" : "End";
    const rows: Array<[string, string]> = [];
    if (n.microflow) rows.push(["Microflow", n.microflow]);
    if (n.workflow) rows.push(["Workflow", n.workflow]);
    if (n.taskPage) rows.push(["Page", n.taskPage]);
    if (n.detail) rows.push(["Expression", n.detail]);
    rows.push(["State", STATE_WORD[n.state]]);
    const r = n.record;
    if (r) {
        if (r.start) rows.push(["Started", formatTime(r.start)]);
        if (r.end) rows.push(["Finished", formatTime(r.end)]);
        // the record's actor is whoever acted on the step last (not necessarily its assignee)
        if (r.actor) rows.push([n.state === "done" ? "Completed by" : "Last action by", r.actor]);
        if (r.due) rows.push(["Due", formatTime(r.due)]);
        if (r.outcome) rows.push(["Outcome", outcomeLabel(r.outcome) ?? r.outcome]);
        if (r.visits > 1) rows.push(["Runs", String(r.visits)]);
    }
    // Below the step, or above it when the card does not fit there; kept inside the widget (an app sidebar may
    // cover the window's left edge) and the window. The height is measured once the card is drawn.
    const ref = useRef<HTMLDivElement>(null);
    const [height, setHeight] = useState(0);
    useLayoutEffect(() => {
        if (ref.current) setHeight(ref.current.offsetHeight);
    }, [n, rect]);
    const lo = Math.max(8, bounds ? bounds.left + 4 : 8);
    const hi = Math.min(window.innerWidth - 8, bounds ? bounds.right - 4 : window.innerWidth - 8);
    const W = Math.max(200, Math.min(340, hi - lo));
    const left = Math.max(lo, Math.min(hi - W, rect.left + rect.width / 2 - W / 2));
    const below = rect.bottom + 8 + height <= window.innerHeight - 8 || rect.top - 8 - height < 8;
    const top = below ? rect.bottom + 8 : rect.top - 8 - height;
    return (
        <div ref={ref} className="wfv-step-tip" style={{ left, top, width: W, visibility: height ? "visible" : "hidden" }} role="tooltip">
            <div className="wfv-step-tip-title">{n.label}</div>
            <div className="wfv-step-tip-kind">{kind}</div>
            <dl className="wfv-step-tip-rows">
                {rows.map(([k, v]) => [
                    <dt key={`${k}-k`}>{k}</dt>,
                    // long qualified names may wrap after a dot or underscore, never mid-word
                    <dd key={`${k}-v`}>{v.split(/(?<=[._])/).map((part, i) => [i > 0 && <wbr key={i} />, part])}</dd>
                ])}
            </dl>
        </div>
    );
}

/** 16x16 outline glyphs; the Call microflow glyph is the Studio Pro play-in-circle. */
function Glyph({ icon }: { icon: MIcon }): ReactElement {
    const s = { fill: "none", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
    switch (icon) {
        case "user":
            return (
                <g {...s} strokeWidth={1.4}>
                    <circle cx="8" cy="5.2" r="2.7" />
                    <path d="M2.8 14c.4-3 2.5-4.6 5.2-4.6s4.8 1.6 5.2 4.6" />
                </g>
            );
        case "multi":
            return (
                <g {...s}>
                    <circle cx="6" cy="5.5" r="2.3" />
                    <path d="M1.6 13.5c.4-2.6 2.1-3.9 4.4-3.9s4 1.3 4.4 3.9" />
                    <circle cx="11" cy="4.5" r="2" />
                    <path d="M11.6 8.6c1.7.3 2.8 1.4 3.1 3.3" />
                </g>
            );
        case "mf":
            return (
                <g {...s}>
                    <circle cx="8" cy="8" r="6.6" />
                    <path d="M6.4 5.2 L11 8 L6.4 10.8 Z" />
                </g>
            );
        case "ai":
            return (
                <g fill="currentColor">
                    <path d="M7 1.8l1.2 3.5 3.5 1.2-3.5 1.2L7 11.2 5.8 7.7 2.3 6.5l3.5-1.2z" />
                    <path d="M12.2 9.6l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z" />
                </g>
            );
        case "wf":
            return (
                <g {...s}>
                    <rect x="1.8" y="3" width="12.4" height="10" rx="1.6" />
                    <circle cx="5" cy="8" r="1.3" />
                    <path d="M7 8h2.6" />
                    <rect x="9.8" y="6.6" width="2.6" height="2.8" rx=".6" />
                </g>
            );
        case "timer":
            return (
                <g {...s}>
                    <circle cx="8" cy="8.6" r="5.6" />
                    <path d="M8 5.6v3.2l2.1 1.4M6.2 1.6h3.6" />
                </g>
            );
        case "bell":
            return (
                <g {...s}>
                    <path d="M4 11.4V7.6a4 4 0 018 0v3.8l1.2 1.2H2.8z" />
                    <path d="M6.6 14.2h2.8" />
                </g>
            );
        case "jump":
            return (
                <g {...s} strokeWidth={1.5}>
                    <path d="M3 13V7.5A3.5 3.5 0 016.5 4H12" />
                    <path d="M10 1.6L12.6 4 10 6.4" />
                </g>
            );
        default:
            return (
                <g {...s}>
                    <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
                </g>
            );
    }
}

function Badge({ x, y, state }: { x: number; y: number; state: StepState }): ReactElement | null {
    if (state === "done")
        return (
            <g className="wfv-m-badge wfv-m-badge-done">
                <circle cx={x} cy={y} r={8} />
                <path d={`M${x - 4} ${y + 0.3} l2.6 2.5 L${x + 4} ${y - 2.6}`} fill="none" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
            </g>
        );
    if (state === "current" || state === "overdue" || state === "paused")
        return (
            <g className={`wfv-m-badge wfv-m-badge-${state}`}>
                <circle cx={x} cy={y} r={8} />
                <circle cx={x} cy={y} r={3} className="wfv-m-badge-core" />
            </g>
        );
    if (state === "failed" || state === "aborted")
        return (
            <g className="wfv-m-badge wfv-m-badge-failed">
                <circle cx={x} cy={y} r={8} />
                <path d={`M${x} ${y - 4}v4.5M${x} ${y + 3.6}v.4`} fill="none" strokeWidth={2} strokeLinecap="round" />
            </g>
        );
    return null;
}

type TipHandler = (target: StepTipTarget | null) => void;

function renderNode(n: MNode, editor: boolean, horizontal: boolean, onTip?: TipHandler): ReactElement {
    const cls = classNames("wfv-m-node", `wfv-m-${n.kind}`, `wfv-m-${n.state}`, n.icon && !editor ? `wfv-m-tone-${TONE[n.icon]}` : undefined);
    const live = n.state === "current" || n.state === "overdue" || n.state === "paused";
    // drawn around (0, 0) and moved into place with a transform, so a new layout glides each step to its spot
    const cx = 0;
    const cy = 0;
    const pos = { transform: `translate(${n.x}px, ${n.y}px)` };
    const hover =
        onTip && n.kind !== "merge"
            ? {
                  onMouseEnter: (e: MouseEvent<SVGGElement>) => onTip({ node: n, rect: e.currentTarget.getBoundingClientRect() }),
                  onMouseLeave: () => onTip(null)
              }
            : {};
    if (n.kind === "card" && n.icon) {
        if (editor) {
            const x = cx - TILE / 2;
            const y = cy - TILE / 2;
            return (
                <g key={n.id} className={cls} style={pos} {...hover}>
                    {live && <rect x={x - 3} y={y - 3} width={TILE + 6} height={TILE + 6} rx={6} className="wfv-m-ring" />}
                    <rect x={x} y={y} width={TILE} height={TILE} rx={4} className="wfv-m-box" />
                    <svg x={cx - 16} y={cy - 16} width={32} height={32} viewBox="0 0 16 16" className="wfv-m-glyph">
                        <Glyph icon={n.icon} />
                    </svg>
                    {n.lines.map((l, i) => (
                        <text key={i} x={cx} y={y + TILE + 20 + i * 16} textAnchor="middle" className="wfv-m-cap wfv-m-halo">
                            {l}
                        </text>
                    ))}
                    <Badge x={x + TILE - 2} y={y + 2} state={n.state} />
                </g>
            );
        }
        const x = cx - CARD_W / 2;
        const y = cy - CARD_H / 2;
        const two = n.lines.length > 1;
        return (
            <g key={n.id} className={cls} style={pos} {...hover}>
                {live && <rect x={x - 2} y={y - 2} width={CARD_W + 4} height={CARD_H + 4} rx={8} className="wfv-m-ring" />}
                <rect x={x} y={y} width={CARD_W} height={CARD_H} rx={6} className="wfv-m-box" />
                <rect x={x + 8} y={y + 12} width={28} height={28} rx={5} className="wfv-m-tile" />
                <svg x={x + 13} y={y + 17} width={18} height={18} viewBox="0 0 16 16" className="wfv-m-glyph">
                    <Glyph icon={n.icon} />
                </svg>
                {n.lines.map((l, i) => (
                    <text key={i} x={x + 46} y={y + (two ? 22 : 30) + i * 15} className="wfv-m-cap">
                        {l}
                    </text>
                ))}
                <Badge x={x + CARD_W - 2} y={y + 2} state={n.state} />
            </g>
        );
    }
    if (n.kind === "dec" || n.kind === "par" || n.kind === "join") {
        const label = n.kind === "join" ? "" : n.label;
        return (
            <g key={n.id} className={cls} style={pos} {...hover}>
                <path d={`M${cx} ${cy - 22} L${cx + 22} ${cy} L${cx} ${cy + 22} L${cx - 22} ${cy} Z`} className="wfv-m-gate" />
                {n.kind === "dec" ? (
                    <text x={cx} y={cy + 5} textAnchor="middle" className="wfv-m-gate-mark">
                        ?
                    </text>
                ) : (
                    <path d={`M${cx - 7} ${cy}h14M${cx} ${cy - 7}v14`} className="wfv-m-gate-plus" />
                )}
                {label &&
                    (horizontal ? (
                        <text x={cx + 10} y={cy + 40} textAnchor="end" className="wfv-m-evl wfv-m-halo">
                            {label}
                        </text>
                    ) : (
                        <text x={cx + 32} y={cy + (n.detail ? -2 : 4)} className="wfv-m-evl wfv-m-halo">
                            {label}
                        </text>
                    ))}
                {n.detail && (
                    <text x={horizontal ? cx + 10 : cx + 32} y={horizontal ? cy + 55 : cy + 13} textAnchor={horizontal ? "end" : "start"} className="wfv-m-sub wfv-m-halo">
                        {n.detail}
                    </text>
                )}
                <Badge x={cx + 16} y={cy - 16} state={n.state} />
            </g>
        );
    }
    if (n.kind === "start" || n.kind === "end") {
        const start = n.kind === "start";
        return (
            <g key={n.id} className={cls} style={pos} {...hover}>
                <circle cx={cx} cy={cy} r={18} className="wfv-m-event" />
                {start ? <path d={`M${cx - 4} ${cy - 7} L${cx + 7} ${cy} L${cx - 4} ${cy + 7} Z`} className="wfv-m-event-mark" /> : <rect x={cx - 6} y={cy - 6} width={12} height={12} rx={2} className="wfv-m-event-mark" />}
                {start && !horizontal ? (
                    <text x={cx + 28} y={cy + 4} className="wfv-m-evl wfv-m-halo">
                        {n.label}
                    </text>
                ) : (
                    <text x={cx} y={start ? cy - 28 : cy + 36} textAnchor="middle" className="wfv-m-evl wfv-m-halo">
                        {n.label}
                    </text>
                )}
                <Badge x={cx + 14} y={cy - 14} state={n.state} />
            </g>
        );
    }
    return (
        <g key={n.id} className={cls} style={pos} {...hover}>
            <circle cx={cx} cy={cy} r={6} className="wfv-m-merge" />
        </g>
    );
}

const MORPH_MS = 450;
let diagramCount = 0; // gives each diagram its own SVG marker ids (two widgets on a page would share them)

export function ModelerDiagram({
    layout,
    editor,
    horizontal,
    status,
    lanes,
    onTip
}: {
    layout: ModelerLayout;
    editor: boolean;
    horizontal: boolean;
    status: boolean;
    lanes: boolean;
    onTip?: TipHandler;
}): ReactElement {
    const { width, height } = layout;
    // While the steps glide to a new direction / lane layout, the lines, labels and lanes (which cannot morph
    // between layouts with different bends) fade out and come back on the new layout.
    const [morphing, setMorphing] = useState(false);
    const [uid] = useState(() => `wfv-m${++diagramCount}`);
    const first = useRef(true);
    useEffect(() => {
        if (first.current) {
            first.current = false;
            return undefined;
        }
        setMorphing(true);
        const t = window.setTimeout(() => setMorphing(false), MORPH_MS);
        return () => window.clearTimeout(t);
    }, [horizontal, lanes, editor]);
    const body = useMemo(
        () => (
            <g>
                <g className="wfv-m-lanes wfv-m-fade">
                    {layout.lanes.map((l, i) => (
                        <g key={l.name} className="wfv-m-lane">
                            <rect x={l.x} y={l.y} width={l.w} height={l.h} className={i % 2 ? "wfv-m-lane-b" : "wfv-m-lane-a"} />
                            {i > 0 &&
                                (horizontal ? (
                                    <line x1={0} x2={width} y1={l.y} y2={l.y} className="wfv-m-lane-line" />
                                ) : (
                                    <line x1={l.x} x2={l.x} y1={0} y2={height} className="wfv-m-lane-line" />
                                ))}
                        </g>
                    ))}
                </g>
                <g className="wfv-m-fade">
                    {layout.edges.map(e => (
                        <path
                            key={e.id}
                            d={e.d}
                            className={`wfv-m-edge wfv-m-edge-${e.state}`}
                            markerEnd={e.arrow ? `url(#${uid}-${status && e.state === "taken" ? "arrow-taken" : "arrow"})` : undefined}
                        />
                    ))}
                    {layout.pills.map(p => (
                        <g key={p.id} className={classNames("wfv-m-pill", p.state && `wfv-m-pill-${p.state}`)}>
                            <rect x={p.x - p.w / 2} y={p.y - 10} width={p.w} height={20} rx={10} />
                            <text x={p.x} y={p.y + 4} textAnchor="middle">
                                {p.label}
                            </text>
                        </g>
                    ))}
                </g>
                <g>{layout.nodes.map(n => renderNode(n, editor, horizontal, onTip))}</g>
            </g>
        ),
        [layout, editor, horizontal, status, width, height, onTip, uid]
    );
    return (
        <svg
            className={classNames("wfv-modeler", { "wfv-m-editor": editor, "wfv-m-nostatus": !status, "wfv-m-morphing": morphing })}
            width={width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
        >
            <defs>
                <marker id={`${uid}-arrow`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                    <path d="M0 1 L9 5 L0 9 z" className="wfv-m-arrowhead" />
                </marker>
                <marker id={`${uid}-arrow-taken`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                    <path d="M0 1 L9 5 L0 9 z" className="wfv-m-arrowhead-taken" />
                </marker>
            </defs>
            {body}
        </svg>
    );
}
