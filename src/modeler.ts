// Lays out a workflow definition the way the Studio Pro workflow editor draws it (every activity, every outcome
// branch, merges and joins), top to bottom or left to right, with optional swimlanes, and works out each step's
// run state from the activity records.
// Positions are worked out along the flow (a) and across it (c), then mapped to x/y for the chosen direction.

import { StepCompare } from "./compare";
import { DefActivity, Definition, RecordInfo, StepState, anyOutcomeMatches, laneForTargeting, outcomeLabel, outcomeMatches, registerCaptions } from "./definition";

export type MKind = "start" | "end" | "card" | "par" | "dec" | "merge" | "join";
export type MIcon = "user" | "multi" | "mf" | "ai" | "wf" | "timer" | "bell" | "jump" | "step";
export type MEdgeState = "taken" | "future" | "nt";

/** Flow analysis figures for one step, over the analysed set of instances. */
export interface StepHeat {
    /** 0..1 position on the duration scale: 0 = the "low" heat colour, 1 = the "high" heat colour. */
    t: number;
    /** Figure printed on the card, e.g. "3.2 d", and which statistic it is. */
    label: string;
    stat?: "median" | "mean";
    /** Hover breakdown for human steps: completions, who completed them and which outcome, most first. */
    completions?: number;
    users?: Array<[string, number]>;
    outcomes?: Array<[string, number]>;
    /** Multi-user tasks: per person [user, votes, "Done 12 · Reject 3"], most votes first. */
    votes?: Array<[string, number, string]>;
}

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
    /** Flow analysis: where the step sits on the duration scale and what its hover card shows. */
    heat?: StepHeat;
    /** Compare mode: this case's step against the set. */
    cmp?: StepCompare;
}

export interface MEdge {
    id: string;
    d: string;
    state: MEdgeState;
    arrow: boolean;
    /** How many times the line was followed in this run (loops count every pass). */
    passes: number;
    /** The dotted line from a task to one of its timers (boundary events). */
    boundary?: boolean;
}

export interface MPill {
    id: string;
    x: number;
    y: number;
    w: number;
    label: string;
    state: "chosen" | "nt" | "";
    /** How many times this outcome was chosen, and how often its decision ran (flow analysis). */
    passes?: number;
    of?: number;
    /** Hover text. */
    title?: string;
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
    /** Set on a timer path: taken when the timer has a record, not taken once its task ended without it. */
    boundaryId?: string;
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
    boundary?: boolean;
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
        case "WaitForTimer":
        case "InterruptingTimer":
        case "NonInterruptingTimer": return "timer";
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
    registerCaptions(def.activities);
    const nodes: Work[] = [];
    const raw: RawEdge[] = [];
    const tracks: Track[] = [];
    const byId = new Map<string, Work>();
    const pillLevels = new Map<number, number>(); // level -> half extent along the flow

    const all: DefActivity[] = [];
    const collect = (acts: DefActivity[]): void =>
        acts.forEach(a => {
            all.push(a);
            (a.outcomes ?? []).forEach(o => collect(o.activities));
            (a.boundaryEvents ?? []).forEach(b => collect(b.activities));
        });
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
        const timers: Array<{ node: Work; a: DefActivity }> = [];
        for (const a of real(acts)) {
            const caption = captionOf(a);
            const kind: MKind = a.type === "StartWorkflow" || a.type.endsWith("EventSubProcessStart") ? "start" : a.type === "EndWorkflow" || (a.type.startsWith("End") && a.type.indexOf("EventSubProcess") >= 0) ? "end" : a.type === "ExclusiveSplit" ? "dec" : a.type === "ParallelSplit" ? "par" : "card";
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
                // a timer sits in its task's lane (resolved from the line into it); other steps run in System
                lane: a.type === "SingleUserTask" || a.type === "MultiUserTask" ? laneForTargeting(a) : kind === "card" && !a.type.endsWith("ingTimer") ? "System" : undefined
            });
            items.push(node);
            connect(ports, node.id);
            if (a.boundaryEvents && a.boundaryEvents.length > 0) timers.push({ node, a });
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
        // timers (boundary events): each path starts with a timer step at the level after its task and runs beside
        // this sequence, right of everything in it at those levels. The paths never rejoin (they end in an End, a
        // Jump or the end of the path), and being part of this sequence's items they push its neighbours aside.
        for (const { node, a } of timers) {
            for (const b of a.boundaryEvents ?? []) {
                const tag: Tag = { sourceId: a.id, value: "", boundaryId: b.id };
                const timer: DefActivity = { id: b.id, type: b.type, caption: b.caption || "Timer" };
                const sub = place([timer, ...b.activities], node.lv + 1, [{ from: node.id, tag, boundary: true }], [...node.tags, tag]);
                const [l] = extOf(sub.items);
                let right = node.c + node.r;
                for (const it of items) {
                    const itLv = (it as Work).lv;
                    if (itLv === undefined || (itLv > node.lv && itLv < sub.lv)) right = Math.max(right, it.c + it.r);
                }
                const shift = right + BRANCH_GAP - l;
                sub.items.forEach(it => (it.c += shift));
                // the sequence ends after its timer paths too, so whatever follows it (a join, a merge, the next
                // step of an enclosing sequence) is not drawn on top of them
                lv = Math.max(lv, sub.lv);
                // the whole timer path stays in its task's lane (with lanes on, System would draw it far away)
                sub.items.forEach(it => {
                    const w = it as Work;
                    if (w.lane === "System") w.lane = "";
                });
                items.push(...sub.items);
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
    const GAP = horizontal ? 40 : 48; // room between levels: lines crossing there keep clear of the steps (thick flow lines too)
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
                // not taken only once the latest run is done and no run chose this branch
                if (tagState(t) === "miss") {
                    n.state = "skipped";
                    break;
                }
            }
        }
    }
    function tagState(t: Tag): "match" | "miss" | "open" {
        const r = records.get(t.sourceId.toLowerCase());
        if (t.boundaryId) {
            if (records.has(t.boundaryId.toLowerCase())) return "match";
            return r && (r.state === "Completed" || r.state === "Aborted") ? "miss" : "open";
        }
        if (!r) return "open";
        // a branch is taken if ANY run chose it (decisions reached again through jumps run more than once)
        if (anyOutcomeMatches(t.value, r)) return "match";
        return r.state === "Completed" ? "miss" : "open";
    }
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
        // a timer fires while its task is still open (or interrupts it), so its line does not wait for the task
        if (e.boundary && e.tag) st = S.state === "skipped" ? "nt" : ({ match: "taken", miss: "nt", open: "future" } as const)[tagState(e.tag)];
        else if (S.state === "skipped" || T.state === "skipped") st = "nt";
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

    // ---- passes: how often each line was followed (loops count every pass) ----
    // completed runs: from the server's count or the run list when known, else assume only the latest run is unfinished
    const visitsOf = (n: Work): number | undefined => {
        const r = n.record;
        if (!r) return undefined;
        if (r.completed !== undefined) return r.completed;
        if (r.runs && r.runs.length) return r.runs.filter(x => x.state === "Completed").length;
        return r.state === "Completed" ? r.visits : Math.max(0, r.visits - 1);
    };
    const edgePasses: number[] = [];
    const passFor = (i: number, depth = 0): number => {
        if (edgePasses[i] !== undefined) return edgePasses[i];
        const e = raw[i];
        const S = byId.get(e.from) as Work;
        const T = byId.get(e.to) as Work;
        let p: number;
        if (e.tag && e.tag.boundaryId) {
            p = T.record ? T.record.visits : 0;
        } else if (e.tag) {
            const r = records.get(e.tag.sourceId.toLowerCase());
            p = r ? r.outcomes.filter(o => outcomeMatches(e.tag!.value, o)).length : 0;
        } else if (S.record && !passThrough(S)) {
            // the source's completed runs: the target may also be reached by jumps, which draw no line
            p = visitsOf(S) ?? 0;
        } else if (T.record && !passThrough(T)) {
            p = T.record.visits;
        } else if (depth < 50) {
            // out of a merge or join: what flowed in (a join waits for all its paths, so the busiest one)
            const inc = (ins.get(S.id) ?? []).map(j => passFor(j, depth + 1));
            p = S.kind === "join" ? Math.max(0, ...inc) : inc.reduce((a, b) => a + b, 0);
        } else p = 0;
        edgePasses[i] = p;
        return p;
    };
    raw.forEach((_, i) => passFor(i));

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
    // does a line along the flow at cross position c, between a0 and a1, pass through any step other than s and t?
    const runBlocked = (c: number, a0: number, a1: number, s: Work, t: Work): boolean =>
        nodes.some(n => {
            if (n === s || n === t) return false;
            const x = alongExt(n);
            return n.a + x.post > a0 && n.a - x.pre < a1 && c > n.c - n.l - 4 && c < n.c + n.r + 4;
        });
    // does a line across the flow at along position a, between cross positions c0 and c1, pass through any step other than s?
    const crossBlocked = (a: number, c0: number, c1: number, s: Work): boolean =>
        nodes.some(n => {
            if (n === s) return false;
            const x = alongExt(n);
            return a > n.a - x.pre - 4 && a < n.a + x.post + 4 && n.c + n.r > Math.min(c0, c1) && n.c - n.l < Math.max(c0, c1);
        });
    // a task's timers leave from its side, as in the Studio Pro editor; several timers on one task each get their own exit
    const timerSlot = new Map<number, [number, number]>();
    raw.forEach((e, i) => {
        if (!e.boundary) return;
        const mine = raw.filter(o => o.boundary && o.from === e.from);
        timerSlot.set(i, [mine.indexOf(e), mine.length]);
    });
    const edges: MEdge[] = [];
    const pills: MPill[] = [];
    raw.forEach((e, i) => {
        const S = byId.get(e.from) as Work;
        const T = byId.get(e.to) as Work;
        const slot = timerSlot.get(i);
        if (slot && S.kind === "card" && !(editor && horizontal)) { // the horizontal editor prints the caption on that side
            const dir = T.c >= S.c ? 1 : -1;
            const c0 = S.c + dir * (editor ? TILE / 2 : horizontal ? CARD_H / 2 : CARD_W / 2); // the box edge (not its caption)
            const half = Math.max(4, alongExt(S).exit - 8);
            const a0 = S.a + Math.max(-half, Math.min(half, (slot[0] - (slot[1] - 1) / 2) * 10));
            const en0 = T.a - alongExt(T).entry;
            if (!near(T.c, S.c) && !crossBlocked(a0, c0, T.c, S) && !runBlocked(T.c, a0, en0, S, T)) {
                edges.push({ id: `${e.from}>${e.to}:${i}`, d: poly([xy(a0, c0), xy(a0, T.c), xy(en0, T.c)]), state: edgeStates[i], arrow: !editor, passes: edgePasses[i] ?? 0, boundary: true });
                return;
            }
        }
        const ex = S.a + alongExt(S).exit;
        const en = T.a - alongExt(T).entry;
        const track = e.track ? e.track.c : T.c;
        // cross moves run in the gap after the source's level and before the target's, clear of every step in
        // those levels (a small diamond next to tall tiles would otherwise send the line along their edge)
        // a timer's dotted line turns early, so it runs beside (not on top of) the task's own outcome lines
        // (in the horizontal editor it also clears the caption printed under the tile)
        const capClear = editor && horizontal && S.kind === "card" ? Math.max(0, ...S.lines.map(t => textW(t, 6) / 2 - TILE / 2 + 4)) : 0;
        const exB = e.boundary ? ex + Math.max(Math.round(B * 0.5), capClear) : Math.max(ex + B, pos[S.lv] + post[S.lv] + B);
        const enB = Math.min(en - B, pos[T.lv] - pre[T.lv] - B);
        const pts: Array<[number, number]> = [[ex, S.c]];
        const side = T.kind === "merge" && !near(track, T.c);
        // a long line that would cross over to the target's row early and then run through other steps on it
        // stays on the source's row instead and crosses over just before the target
        const late = !e.track && !side && !near(S.c, T.c) && runBlocked(T.c, exB, enB, S, T) && !runBlocked(S.c, ex, enB, S, T);
        if (late) pts.push([enB, S.c], [enB, T.c], [en, T.c]);
        else if (!near(track, S.c)) pts.push([exB, S.c], [exB, track]);
        if (late) { /* already at the target */ }
        else if (near(track, T.c)) pts.push([en, T.c]);
        else if (side) pts.push([T.a, track], [T.a, T.c + Math.sign(track - T.c) * 6]);
        else pts.push([enB, track], [enB, T.c], [en, T.c]);
        edges.push({ id: `${e.from}>${e.to}:${i}`, d: poly(pts.map(([a, c]) => xy(a, c))), state: edgeStates[i], arrow: !editor && !side && T.kind !== "merge", passes: edgePasses[i] ?? 0, boundary: e.boundary });
        if (e.label && e.pillLv !== undefined) {
            const [x, y] = xy(pos[e.pillLv], track);
            const ts = e.tag ? tagState(e.tag) : "open";
            const dec = e.tag ? records.get(e.tag.sourceId.toLowerCase()) : undefined;
            pills.push({ id: `p:${i}`, x, y, w: pillW(e.label), label: e.label, state: S.state === "skipped" || ts === "miss" ? "nt" : ts === "match" ? "chosen" : "", passes: edgePasses[i] ?? 0, of: dec ? dec.outcomes.length : 0 });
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
