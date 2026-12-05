// Lays out a workflow definition the way the Studio Pro workflow editor draws it (every activity, every outcome
// branch, merges and joins), top to bottom or left to right, with optional swimlanes, and works out each step's
// run state from the activity records.
// Positions are worked out along the flow (a) and across it (c), then mapped to x/y for the chosen direction.

import { DefActivity, Definition, RecordInfo, StepState, anyOutcomeMatches, laneForTargeting, outcomeLabel } from "./definition";

export type MKind = "start" | "end" | "card" | "par" | "dec" | "merge" | "join";
export type MIcon = "user" | "multi" | "mf" | "ai" | "wf" | "timer" | "bell" | "jump" | "step";
export type MEdgeState = "taken" | "future" | "nt";

export interface MNode {
    id: string;
    kind: MKind;
    icon?: MIcon;
    label: string;
    lines: string[];
    detail?: string; // decision expression shown next to the diamond
    microflow?: string;
    workflow?: string; // called workflow
    taskPage?: string;
    state: StepState;
    record?: RecordInfo;
    x: number;
    y: number;
}

export interface MEdge {
    id: string;
    d: string;
    state: MEdgeState;
    arrow: boolean;
}

export interface MPill {
    id: string;
    x: number;
    y: number;
    w: number;
    label: string;
    state: "chosen" | "nt" | "";
}

export interface MLane {
    name: string;
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface ModelerLayout {
    nodes: MNode[];
    edges: MEdge[];
    pills: MPill[];
    lanes: MLane[];
    width: number;
    height: number;
}

export interface ModelerOptions {
    horizontal: boolean;
    lanes: boolean;
    editor: boolean;
    now: Date;
    workflowEnded?: boolean;
}

export const CARD_W = 200;
export const CARD_H = 52;
export const TILE = 72;

interface Tag {
    sourceId: string;
    value: string;
}

/** A spot across the flow owned by a split (empty outcome branches run along it). */
interface Track {
    owner: string;
    c: number;
    l: number;
    r: number;
}

/** An open end of the flow, waiting for the next activity. */
interface Port {
    from: string;
    track?: Track;
    label?: string;
    pillLv?: number;
    tag?: Tag;
}

interface RawEdge extends Port {
    to: string;
}

interface Item {
    c: number;
    l: number;
    r: number;
}

/** A node while it is being laid out. */
interface Work extends MNode, Item {
    defId?: string;
    lane: string;
    lv: number;
    a: number;
    tags: Tag[];
}

type AlongExt = { pre: number; post: number; entry: number; exit: number };

const SKIP = ["EndOfParallelSplitPath", "EndOfBoundaryEventPath"];

function iconFor(type: string): MIcon {
    switch (type) {
        case "SingleUserTask": return "user";
        case "MultiUserTask": return "multi";
        case "AIAgentTask": return "ai";
        case "CallMicroflow": return "mf";
        case "CallWorkflow": return "wf";
        case "WaitForTimer": return "timer";
        case "WaitForNotification": return "bell";
        case "JumpTo": return "jump";
        default: return "step";
    }
}

// No regular expressions on this path: Studio Pro's editor script engine (used for the Structure mode preview)
// fails on some of them.
function wrap(text: string, max: number): string[] {
    const words = text.split(" ").filter(w => w.length > 0);
    const lines: string[] = [];
    let cur = "";
    for (const w of words) {
        if (!cur) cur = w;
        else if ((cur + " " + w).length <= max) cur += " " + w;
        else {
            lines.push(cur);
            cur = w;
        }
    }
    if (cur) lines.push(cur);
    if (lines.length > 2) {
        const second = lines.slice(1).join(" ");
        return [lines[0], second.length > max ? second.substring(0, max - 1) + "…" : second];
    }
    return lines.map(l => (l.length > max + 4 ? l.substring(0, max + 3) + "…" : l));
}

const textW = (s: string | undefined, px = 6.6): number => (s ? s.length * px : 0);
const pillW = (label?: string): number => (label ? textW(label, 6.4) + 16 : 0);
const real = (acts: DefActivity[]): DefActivity[] => acts.filter(x => SKIP.indexOf(x.type) < 0);

export function buildModelerLayout(def: Definition, records: Map<string, RecordInfo>, opts: ModelerOptions): ModelerLayout {
    const { horizontal, editor } = opts;
    const nodes: Work[] = [];
    const raw: RawEdge[] = [];
    const tracks: Track[] = [];
    const byId = new Map<string, Work>();
    const pillLevels = new Map<number, number>(); // level -> half extent along the flow

    const all: DefActivity[] = [];
    const collect = (acts: DefActivity[]): void => acts.forEach(a => { all.push(a); (a.outcomes ?? []).forEach(o => collect(o.activities)); });
    collect(def.activities ?? []);
    const captionOf = (a: DefActivity): string => a.caption || a.name || a.type;

    // ---- extents of a node across the flow (l, r) ----
    const crossExt = (n: Work): [number, number] => {
        const lw = Math.max(textW(n.label), textW(n.detail, 6.3));
        switch (n.kind) {
            case "card":
                if (!editor) return horizontal ? [CARD_H / 2, CARD_H / 2] : [CARD_W / 2, CARD_W / 2];
                return horizontal ? [TILE / 2, TILE / 2 + 44] : [Math.max(TILE / 2, 76), Math.max(TILE / 2, 76)];
            case "dec":
            case "par":
            case "join":
                return horizontal ? [22, n.label ? 64 : 22] : [22, n.label ? 34 + lw : 22];
            case "start":
                return horizontal ? [42, 18] : [18, 30 + lw];
            case "end":
                return horizontal ? [18, 42] : [Math.max(18, lw / 2), Math.max(18, lw / 2)];
            default:
                return [6, 6];
        }
    };
    // ---- extents along the flow: room before/after, and where lines attach ----
    const alongExt = (n: Work): AlongExt => {
        const h = (v: number): AlongExt => ({ pre: v, post: v, entry: v, exit: v });
        switch (n.kind) {
            case "card":
                if (!editor) return h(horizontal ? CARD_W / 2 : CARD_H / 2);
                return horizontal ? { pre: 80, post: 80, entry: TILE / 2, exit: TILE / 2 } : { pre: TILE / 2, post: TILE / 2 + 46, entry: TILE / 2, exit: TILE / 2 + 46 };
            case "dec":
            case "par":
            case "join": {
                // horizontal: the caption and expression run left from just right of the diamond, under the
                // incoming line, so the room before the diamond must hold them
                const lw = n.label ? Math.max(textW(n.label, 6.2), textW(n.detail, 6.3)) : 0;
                return horizontal ? { pre: Math.max(22, lw - 10), post: 22, entry: 22, exit: 22 } : h(22);
            }
            case "start":
            case "end": {
                const half = horizontal ? Math.max(18, textW(n.label) / 2) : 18;
                return { pre: half, post: n.kind === "end" && !horizontal ? 44 : half, entry: 18, exit: 18 };
            }
            default:
                return h(6);
        }
    };

    const add = (n: Omit<Work, "c" | "l" | "r" | "a" | "x" | "y" | "state" | "lane"> & { lane?: string }): Work => {
        const w: Work = { ...n, c: 0, l: 0, r: 0, a: 0, x: 0, y: 0, state: "future", lane: n.lane ?? "" };
        [w.l, w.r] = crossExt(w);
        nodes.push(w);
        byId.set(w.id, w);
        return w;
    };
    const connect = (ports: Port[], to: string): void => ports.forEach(p => raw.push({ ...p, to }));
    const extOf = (items: Item[]): [number, number] => [Math.min(...items.map(i => i.c - i.l)), Math.max(...items.map(i => i.c + i.r))];
    const BRANCH_GAP = horizontal ? 26 : 40;

    // Lays out a sequence starting at level lv; returns the next free level, the open ends and every placed item.
    const place = (acts: DefActivity[], startLv: number, incoming: Port[], tags: Tag[]): { lv: number; ports: Port[]; items: Item[] } => {
        let lv = startLv;
        let ports = incoming;
        const items: Item[] = [];
        for (const a of real(acts)) {
            const caption = captionOf(a);
            const kind: MKind = a.type === "StartWorkflow" ? "start" : a.type === "EndWorkflow" ? "end" : a.type === "ExclusiveSplit" ? "dec" : a.type === "ParallelSplit" ? "par" : "card";
            let label = caption;
            if (a.type === "JumpTo") {
                const target = all.find(x => a.jumpTo && x.id.toLowerCase() === a.jumpTo.toLowerCase());
                label = target ? `Jump to ${captionOf(target)}` : caption;
            }
            const node = add({
                id: a.id,
                defId: a.id,
                kind,
                icon: kind === "card" ? iconFor(a.type) : undefined,
                label,
                lines: kind === "card" ? wrap(label, editor ? 20 : 22) : [label],
                detail: a.type === "ExclusiveSplit" ? a.expression : undefined,
                microflow: a.microflow,
                workflow: a.workflow,
                taskPage: a.taskPage,
                lv,
                tags,
                lane: a.type === "SingleUserTask" || a.type === "MultiUserTask" ? laneForTargeting(a) : kind === "card" ? "System" : undefined
            });
            items.push(node);
            connect(ports, node.id);
            lv++;
            if (kind === "end" || a.type === "JumpTo") {
                ports = [];
                continue;
            }
            const outcomes = a.outcomes ?? [];
            if (outcomes.length < 2 && !(kind === "par" && outcomes.length === 1)) {
                // one outcome (or none): no split to draw, but its activities still run, straight on
                const sole = outcomes.length === 1 ? real(outcomes[0].activities) : [];
                if (sole.length > 0) {
                    const sub = place(sole, lv, [{ from: node.id }], tags);
                    items.push(...sub.items);
                    ports = sub.ports;
                    lv = sub.lv;
                } else {
                    ports = [{ from: node.id }];
                }
                continue;
            }
            // ---- branches ----
            const pillLv = kind === "par" ? undefined : lv;
            const branchLv = kind === "par" ? lv : lv + 1;
            const branches = outcomes.map(o => {
                const branchLabel = kind === "par" ? undefined : outcomeLabel(o.value) ?? "(empty)";
                const tag = kind === "par" ? undefined : { sourceId: a.id, value: o.value };
                if (pillLv !== undefined && branchLabel) pillLevels.set(pillLv, Math.max(pillLevels.get(pillLv) ?? 0, horizontal ? pillW(branchLabel) / 2 : 10));
                const steps = real(o.activities);
                if (steps.length === 0) {
                    const half = horizontal ? 12 : Math.max(8, pillW(branchLabel) / 2);
                    const t: Track = { owner: node.id, c: 0, l: half, r: half };
                    tracks.push(t);
                    return { items: [t] as Item[], ports: [{ from: node.id, track: t, label: branchLabel, pillLv, tag }] as Port[], lv: branchLv };
                }
                return place(steps, branchLv, [{ from: node.id, label: branchLabel, pillLv, tag }], tag ? [...tags, tag] : tags);
            });
            // side by side; with an odd count the middle branch stays on the spine
            const offs: number[] = [];
            let edge = 0;
            branches.forEach((b, i) => {
                const [l, r] = extOf(b.items);
                offs[i] = i === 0 ? -l : edge + BRANCH_GAP - l;
                edge = offs[i] + r;
            });
            const k = branches.length;
            const shift = k % 2 ? -offs[(k - 1) / 2] : -(offs[k / 2 - 1] + offs[k / 2]) / 2;
            branches.forEach((b, i) => b.items.forEach(it => (it.c += offs[i] + shift)));
            branches.forEach(b => items.push(...b.items));
            const open = branches.reduce<Port[]>((acc, b) => acc.concat(b.ports), []);
            const endLv = Math.max(...branches.map(b => b.lv));
            if (kind === "par" || open.length > 1) {
                const m = add({ id: `${a.id}:${kind === "par" ? "join" : "merge"}`, kind: kind === "par" ? "join" : "merge", label: "", lines: [], lv: endLv, tags });
                items.push(m);
                connect(open, m.id);
                ports = [{ from: m.id }];
                lv = endLv + 1;
            } else {
                ports = open; // a single open branch runs straight on: no merge needed
                lv = endLv;
            }
        }
        return { lv, ports, items };
    };

    place(def.activities ?? [], 0, [], []);

    // adjacency, built once: edge indices into and out of each node
    const ins = new Map<string, number[]>();
    const outs = new Map<string, number[]>();
    raw.forEach((e, i) => {
        ins.set(e.to, [...(ins.get(e.to) ?? []), i]);
        outs.set(e.from, [...(outs.get(e.from) ?? []), i]);
    });

    // ---- lanes: user tasks by targeting, steps in System; the rest follows its neighbours ----
    for (let pass = 0; pass < 4; pass++) {
        for (const n of nodes) {
            if (n.lane) continue;
            const p = (ins.get(n.id) ?? []).map(i => byId.get(raw[i].from) as Work).find(x => x.lane);
            const s = (outs.get(n.id) ?? []).map(i => byId.get(raw[i].to) as Work).find(x => x.lane);
            if ((n.kind === "start" || n.kind === "merge" || n.kind === "join") && s) n.lane = s.lane;
            else if (p) n.lane = p.lane;
            else if (s) n.lane = s.lane;
        }
    }
    nodes.forEach(n => (n.lane = n.lane || "System"));

    // ---- along the flow ----
    const GAP = horizontal ? 34 : 26;
    const B = GAP / 2;
    const maxLv = Math.max(0, ...nodes.map(n => n.lv), ...Array.from(pillLevels.keys()));
    const atLevel: Work[][] = Array.from({ length: maxLv + 1 }, () => []);
    nodes.forEach(n => atLevel[n.lv].push(n));
    const pre: number[] = [];
    const post: number[] = [];
    const pos: number[] = [];
    const laneHead = opts.lanes && !horizontal ? 34 : 0; // room for the lane names above the columns
    for (let l = 0; l <= maxLv; l++) {
        const pill = pillLevels.get(l) ?? 0;
        pre[l] = Math.max(pill, ...atLevel[l].map(n => alongExt(n).pre));
        post[l] = Math.max(pill, ...atLevel[l].map(n => alongExt(n).post));
        pos[l] = l === 0 ? 40 + laneHead + pre[0] : pos[l - 1] + post[l - 1] + GAP + pre[l];
    }
    nodes.forEach(n => (n.a = pos[n.lv]));
    const alongEnd = pos[maxLv] + post[maxLv] + 40;

    // ---- across the flow: one band per lane, or everything in one space ----
    const laneOrder: string[] = [];
    atLevel.forEach(level => level.forEach(n => { if (laneOrder.indexOf(n.lane) < 0) laneOrder.push(n.lane); }));
    const groups = opts.lanes ? laneOrder : [""];
    const groupOf = (lane: string): string => (opts.lanes ? lane : "");
    const ownerGroup = (t: Track): string => groupOf((byId.get(t.owner) as Work).lane);
    const lanes: Array<{ name: string; start: number; size: number }> = [];
    const mapC = new Map<string, (c: number) => number>();
    const LPAD = opts.lanes ? (horizontal ? 18 : 24) : 40;
    const HEAD = opts.lanes && horizontal ? 26 : 0; // room for the lane names at the left of the rows
    let cursor = 0;
    for (const g of groups) {
        const members: Item[] = [...nodes.filter(n => groupOf(n.lane) === g), ...tracks.filter(t => ownerGroup(t) === g)];
        if (!members.length) continue;
        const [lo, hi] = extOf(members);
        const start = cursor;
        const size = hi - lo + LPAD * 2 + HEAD;
        mapC.set(g, c => start + HEAD + LPAD + (c - lo));
        lanes.push({ name: g, start, size });
        cursor += size;
    }
    const crossEnd = cursor;
    for (const n of nodes) n.c = (mapC.get(groupOf(n.lane)) as (c: number) => number)(n.c);
    for (const t of tracks) t.c = (mapC.get(ownerGroup(t)) as (c: number) => number)(t.c);

    const xy = (a: number, c: number): [number, number] => (horizontal ? [a, c] : [c, a]);
    nodes.forEach(n => ([n.x, n.y] = xy(n.a, n.c)));

    // ---- state ----
    const anyRecord = records.size > 0;
    for (const n of nodes) {
        const rec = n.defId ? records.get(n.defId.toLowerCase()) : undefined;
        n.record = rec;
        if (rec) {
            switch (rec.state) {
                case "Completed": n.state = "done"; break;
                case "InProgress":
                case "Created": n.state = rec.due && rec.due.getTime() < opts.now.getTime() ? "overdue" : "current"; break;
                case "Paused": n.state = "paused"; break;
                case "Failed": n.state = "failed"; break;
                case "Aborted": n.state = "aborted"; break;
                default: n.state = "current";
            }
        } else if (n.kind === "start" && anyRecord) {
            n.state = "done";
        }
        if (n.state === "future") {
            for (const t of n.tags) {
                const r = records.get(t.sourceId.toLowerCase());
                // not taken only once the latest run is done and no run chose this branch
                if (r && r.state === "Completed" && !anyOutcomeMatches(t.value, r)) {
                    n.state = "skipped";
                    break;
                }
            }
        }
    }
    const tagState = (t: Tag): "match" | "miss" | "open" => {
        const r = records.get(t.sourceId.toLowerCase());
        if (!r) return "open";
        // a branch is taken if ANY run chose it (decisions reached again through jumps run more than once)
        if (anyOutcomeMatches(t.value, r)) return "match";
        return r.state === "Completed" ? "miss" : "open";
    };
    const passThrough = (n: Work): boolean => n.kind === "merge" || n.kind === "join" || (n.kind === "end" && !n.record);
    const started = (s: StepState): boolean => s !== "future" && s !== "skipped";
    const edgeStates: MEdgeState[] = [];
    const resolved = new Set<string>();
    const resolve = (n: Work): void => {
        // merges, joins and end events have no record: they are reached once their incoming lines are
        if (!passThrough(n) || resolved.has(n.id)) return;
        resolved.add(n.id);
        const incoming = (ins.get(n.id) ?? []).map(i => edgeStates[i]).filter(s => s !== undefined);
        const done = n.kind === "join" ? incoming.length > 0 && incoming.every(s => s === "taken") : incoming.some(s => s === "taken");
        if (done) n.state = "done";
        else if (incoming.length > 0 && incoming.every(s => s === "nt")) n.state = "skipped";
    };
    raw.forEach((e, i) => {
        const S = byId.get(e.from) as Work;
        const T = byId.get(e.to) as Work;
        resolve(S);
        let st: MEdgeState;
        if (S.state === "skipped" || T.state === "skipped") st = "nt";
        else if (e.tag && tagState(e.tag) === "miss") st = "nt";
        else if (S.state !== "done" || (e.tag && tagState(e.tag) === "open")) st = "future";
        else st = passThrough(T) || started(T.state) ? "taken" : "future";
        edgeStates[i] = st;
    });
    nodes.forEach(resolve);
    if (opts.workflowEnded) {
        nodes.forEach(n => { if (n.state === "future") n.state = "skipped"; });
        edgeStates.forEach((s, i) => { if (s === "future") edgeStates[i] = "nt"; });
    }

    // ---- lines ----
    const near = (p: number, q: number): boolean => Math.abs(p - q) < 0.5;
    const R = 6;
    const poly = (pts: Array<[number, number]>): string => {
        let d = `M ${pts[0][0]} ${pts[0][1]}`;
        for (let i = 1; i < pts.length - 1; i++) {
            const [px, py] = pts[i - 1];
            const [cx, cy] = pts[i];
            const [nx, ny] = pts[i + 1];
            const r1 = Math.min(R, Math.hypot(cx - px, cy - py) / 2);
            const r2 = Math.min(R, Math.hypot(nx - cx, ny - cy) / 2);
            d += ` L ${cx - Math.sign(cx - px) * r1} ${cy - Math.sign(cy - py) * r1} Q ${cx} ${cy} ${cx + Math.sign(nx - cx) * r2} ${cy + Math.sign(ny - cy) * r2}`;
        }
        const last = pts[pts.length - 1];
        return `${d} L ${last[0]} ${last[1]}`;
    };
    const edges: MEdge[] = [];
    const pills: MPill[] = [];
    raw.forEach((e, i) => {
        const S = byId.get(e.from) as Work;
        const T = byId.get(e.to) as Work;
        const ex = S.a + alongExt(S).exit;
        const en = T.a - alongExt(T).entry;
        const track = e.track ? e.track.c : T.c;
        const pts: Array<[number, number]> = [[ex, S.c]];
        if (!near(track, S.c)) pts.push([ex + B, S.c], [ex + B, track]);
        const side = T.kind === "merge" && !near(track, T.c);
        if (near(track, T.c)) pts.push([en, T.c]);
        else if (side) pts.push([T.a, track], [T.a, T.c + Math.sign(track - T.c) * 6]);
        else pts.push([en - B, track], [en - B, T.c], [en, T.c]);
        edges.push({ id: `${e.from}>${e.to}:${i}`, d: poly(pts.map(([a, c]) => xy(a, c))), state: edgeStates[i], arrow: !editor && !side && T.kind !== "merge" });
        if (e.label && e.pillLv !== undefined) {
            const [x, y] = xy(pos[e.pillLv], track);
            const ts = e.tag ? tagState(e.tag) : "open";
            pills.push({ id: `p:${i}`, x, y, w: pillW(e.label), label: e.label, state: S.state === "skipped" || ts === "miss" ? "nt" : ts === "match" ? "chosen" : "" });
        }
    });

    const [width, height] = horizontal ? [alongEnd, crossEnd] : [crossEnd, alongEnd];
    const laneBands: MLane[] = opts.lanes
        ? lanes.map(l => (horizontal ? { name: l.name, x: 0, y: l.start, w: width, h: l.size } : { name: l.name, x: l.start, y: 0, w: l.size, h: height }))
        : [];
    const out: MNode[] = nodes.map(({ id, kind, icon, label, lines, detail, microflow, workflow, taskPage, state, record, x, y }) => ({
        id, kind, icon, label, lines, detail, microflow, workflow, taskPage, state, record, x, y
    }));
    return { nodes: out, edges, pills, lanes: laneBands, width, height };
}
