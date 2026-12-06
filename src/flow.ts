// Flow analysis: turns the /workflowvisualizer/flow answer (cases grouped by identical path plus per-step figures)
// into a layout whose line widths are the share of cases and whose human steps are coloured by time in step.
import { Definition, RecordInfo, outcomeLabel, registerCaptions } from "./definition";
import { HeatScale, HeatStat, formatDuration, heatScale } from "./heat";
import { ModelerLayout, ModelerOptions, buildModelerLayout } from "./modeler";

export interface FlowStepStats {
    completions: number;
    timed?: number;
    medianMs?: number;
    meanMs?: number;
    users: Record<string, number>;
    outcomes: Record<string, number>;
    /** Each person's outcomes on the task (module 1.1.0 and later): user -> outcome -> count. */
    votes?: Record<string, Record<string, number>>;
    /** One run's time in the step over the set, sorted (ms; at most 101 points: all values or evenly spaced quantiles). */
    spreadMs?: number[];
    /** Cases that ran the step, and the median number of runs among them. */
    reached?: number;
    runsMedian?: number;
}

/** Compare mode: what the server found about the compared case and its route. */
export interface FlowCompare {
    found: boolean;
    /** Cases in the set before and on the compared case's route (same steps run, loops not counted). */
    allCases: number;
    routeCases: number;
    sameRoute: boolean;
}

export interface FlowResponse {
    definition: Definition;
    cases: number;
    objects: number;
    noAccess: number;
    truncated: boolean;
    maxObjects: number;
    caseStates: Record<string, number>;
    /** Cases with an identical path: per step [model guid, latest state, runs, outcomes of completed runs]. */
    patterns: Array<{ n: number; steps: Array<[string, string, number, string[], number?]> }>;
    stats: Record<string, FlowStepStats>;
    /** Called workflows (module 1.1.0 and later): the same analysis over the sub-workflow runs, keyed by the Call workflow activity id. */
    subFlows?: Record<string, FlowResponse>;
    /** Completed cases' total time, sorted (ms; at most 101 points). */
    totals?: number[];
    /** Per case, runs beyond the first of every step (loops, jumps, retries), sorted (at most 101 points). */
    extraRuns?: number[];
    compare?: FlowCompare;
}

export type FlowCount = "passes" | "cases";

export interface FlowView {
    layout: ModelerLayout;
    /** Line width as 0..1: share of cases, or passes relative to the busiest line. */
    edgeShare: Record<string, number>;
    /** Hover text per line: both counts. */
    edgeTitles: Record<string, string>;
    scale: HeatScale;
    /** Most passes on any line (the width reference in passes mode). */
    maxPasses: number;
}

/** A percentage that never rounds a part up to 100 or down to 0. */
export function pct(part: number, whole: number): string {
    if (whole <= 0 || part <= 0) return "0%";
    if (part >= whole) return "100%";
    return `${Math.min(99, Math.max(1, Math.round((part / whole) * 100)))}%`;
}

const HUMAN = new Set(["SingleUserTask", "MultiUserTask", "UserTask"]);

function humanSteps(def: Definition): Set<string> {
    const out = new Set<string>();
    const walk = (list: Definition["activities"]): void => {
        for (const a of list) {
            if (HUMAN.has(a.type) || a.type.indexOf("UserTask") >= 0) out.add(a.id.toLowerCase());
            for (const o of a.outcomes ?? []) walk(o.activities);
        }
    };
    walk(def.activities);
    return out;
}

const sorted = (m: Record<string, number>): Array<[string, number]> => Object.entries(m).sort((a, b) => b[1] - a[1]);
/** Per person, most votes first: [user, total, "Done 12 · Reject 3"]; only where several people voted (multi-user tasks). */
const votesBy = (v?: Record<string, Record<string, number>>): Array<[string, number, string]> | undefined => {
    if (!v || Object.keys(v).length < 2) return undefined;
    return Object.entries(v)
        .map(([user, outs]): [string, number, string] => [user, Object.values(outs).reduce((a, b) => a + b, 0), sorted(outs).map(([o, n]) => `${outcomeLabel(o) ?? o} ${n}`).join(" · ")])
        .sort((a, b) => b[1] - a[1]);
};

export function buildFlowView(
    flow: FlowResponse,
    opts: Omit<ModelerOptions, "workflowEnded">,
    stat: HeatStat,
    thresholdHours: number | undefined,
    count: FlowCount
): FlowView {
    const def = flow.definition;
    registerCaptions(def.activities);
    const edgeCases: Record<string, number> = {};
    const nodeCases: Record<string, number> = {};
    const pillCases: Record<string, number> = {};
    const edgePasses: Record<string, number> = {};
    const pillPasses: Record<string, number> = {};
    const pillOf: Record<string, number> = {};
    for (const p of flow.patterns) {
        const records = new Map<string, RecordInfo>();
        for (const [guid, state, visits, outcomes, completed] of p.steps) {
            records.set(guid, { state, visits, outcomes, completed, outcome: outcomes.length ? outcomes[outcomes.length - 1] : undefined });
        }
        const L = buildModelerLayout(def, records, { ...opts, workflowEnded: true });
        for (const e of L.edges) {
            // a case counts once it passed the line at least once, also when a later rework took it elsewhere
            if (e.state === "taken" || e.passes > 0) edgeCases[e.id] = (edgeCases[e.id] ?? 0) + p.n;
            edgePasses[e.id] = (edgePasses[e.id] ?? 0) + e.passes * p.n;
        }
        for (const nd of L.nodes) if (nd.state === "done") nodeCases[nd.id] = (nodeCases[nd.id] ?? 0) + p.n;
        for (const pl of L.pills) {
            if (pl.state === "chosen" || (pl.passes ?? 0) > 0) pillCases[pl.id] = (pillCases[pl.id] ?? 0) + p.n;
            pillPasses[pl.id] = (pillPasses[pl.id] ?? 0) + (pl.passes ?? 0) * p.n;
            pillOf[pl.id] = (pillOf[pl.id] ?? 0) + (pl.of ?? 0) * p.n;
        }
    }
    const base = buildModelerLayout(def, new Map(), { ...opts, workflowEnded: true });
    const total = Math.max(1, flow.cases);
    const maxPasses = Math.max(1, ...Object.values(edgePasses));
    const edgeShare: Record<string, number> = {};
    const edgeTitles: Record<string, string> = {};
    for (const e of base.edges) {
        const c = edgeCases[e.id] ?? 0;
        const n = edgePasses[e.id] ?? 0;
        edgeShare[e.id] = count === "passes" ? n / maxPasses : c / total;
        edgeTitles[e.id] = `${n} passes · ${c} of ${flow.cases} cases (${pct(c, flow.cases)})`;
    }

    // time in step per human step, in hours, by the chosen statistic
    const human = humanSteps(def); // also leaves out records of activities the definition does not draw (e.g. timers)
    const hours: Record<string, number> = {};
    for (const [guid, s] of Object.entries(flow.stats)) {
        const ms = stat === "mean" ? s.meanMs : s.medianMs;
        if (human.has(guid) && typeof ms === "number") hours[guid] = ms / 3600000;
    }
    const scale = heatScale(Object.values(hours), thresholdHours);

    const layout: ModelerLayout = {
        ...base,
        nodes: base.nodes.map(nd => {
            const s = flow.stats[nd.id.toLowerCase()];
            const h = hours[nd.id.toLowerCase()];
            const heat =
                s && h !== undefined
                    ? {
                          t: scale.t(h),
                          label: formatDuration(h),
                          stat,
                          completions: s.completions,
                          users: sorted(s.users),
                          outcomes: Object.keys(s.outcomes).length > 1 ? sorted(s.outcomes).map(([o, n]) => [outcomeLabel(o) ?? o, n] as [string, number]) : undefined,
                          votes: votesBy(s.votes)
                      }
                    : undefined;
            return { ...nd, heat, state: nodeCases[nd.id] ? ("done" as const) : ("skipped" as const) };
        }),
        pills: base.pills.map(p => {
            const c = pillCases[p.id] ?? 0;
            const n = pillPasses[p.id] ?? 0;
            const of = pillOf[p.id] ?? 0;
            // passes: share of the decision's runs, so a decision's branches add up to 100%
            const label = count === "passes" ? `${p.label} · ${pct(n, of)}` : `${p.label} · ${c}/${flow.cases}`;
            const title = `${p.label}: chosen ${n} of ${of} times the decision ran (${pct(n, of)}) · in ${c} of ${flow.cases} cases (${pct(c, flow.cases)})`;
            return { ...p, label, title, w: label.length * 6.4 + 16, state: c > 0 ? ("chosen" as const) : ("nt" as const) };
        })
    };
    return { layout, edgeShare, edgeTitles, scale, maxPasses };
}
