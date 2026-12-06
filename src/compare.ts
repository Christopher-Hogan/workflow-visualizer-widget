// Compare mode: one case (from the single-case answer) against a set of cases (from the flow analysis).
// Per step: this case's time per run against the set's spread, extra runs, and steps most cases run but this one did not.
import { RecordInfo } from "./definition";
import { FlowResponse, FlowStepStats } from "./flow";

/** Which part of the set counts as normal: the middle 50% (quartiles) or the middle 80% (10th to 90th percentile). */
export type CompareBand = "mid" | "wide";

export type CompareState = "slow" | "fast" | "spike" | "loop" | "skip" | "ok" | "none";

export interface StepCompare {
    state: CompareState;
    /** Short verdict for the badge and the list ("2.4× slower", "ran 3× (usual 1)"). */
    label: string;
    /** This case: completed runs, their times (hours), median per run and the sum. */
    runs: number;
    runHours: number[];
    perRun?: number;
    total?: number;
    /** The set: median, normal band and middle 80% of one run (hours); cases that ran the step; usual runs. */
    median?: number;
    lo?: number;
    hi?: number;
    p10?: number;
    p25?: number;
    p75?: number;
    p90?: number;
    reachedPct: number;
    usualRuns: number;
    /** This case's total time in the step minus a typical case's (median × usual runs), hours. */
    extra?: number;
    /** Where one run of this case sits in the set (0..100). */
    percentile?: number;
    /** No case in the set ran this step; only this one did. */
    onlyHere?: boolean;
    /** Runs of this case outside the normal range (only when it ran more than once). */
    slowRuns?: number;
    fastRuns?: number;
    /** "Ran 3× (usual 1)", shown as a second pill when the main verdict is about speed. */
    ranNote?: string;
    /** The set's sorted spread (hours), for the strip in the hover card. */
    spread?: number[];
}

/** Value at quantile q (0..1) of a sorted sample, interpolated. */
export function quantile(sorted: number[], q: number): number | undefined {
    if (!sorted.length) return undefined;
    const pos = (sorted.length - 1) * Math.max(0, Math.min(1, q));
    const i = Math.floor(pos);
    const f = pos - i;
    return i + 1 < sorted.length ? sorted[i] * (1 - f) + sorted[i + 1] * f : sorted[i];
}

/** Share of the sample below x, with ties counted half (0..100). */
export function percentileOf(sorted: number[], x: number): number | undefined {
    if (!sorted.length) return undefined;
    let below = 0;
    let equal = 0;
    for (const v of sorted) {
        if (v < x) below++;
        else if (v === x) equal++;
    }
    return Math.round(((below + equal / 2) / sorted.length) * 100);
}

const H = 3600000;
const ratio = (a: number, b: number): string => {
    const r = a / b;
    return r >= 10 ? Math.round(r).toString() : r.toFixed(1);
};

/** Completed runs' durations (hours) of one step in this case. */
function runHours(rec?: RecordInfo): number[] {
    if (!rec) return [];
    const runs = rec.runs ?? [{ state: rec.state, outcome: rec.outcome, start: rec.start, end: rec.end }];
    return runs.filter(r => r.state === "Completed" && r.start && r.end).map(r => Math.max(0, (r.end as Date).getTime() - (r.start as Date).getTime()) / H);
}

/**
 * The verdict for one step. human: user tasks (the only steps whose time means something to compare); system steps
 * only report extra runs and steps skipped. A step most of the set runs that this case skipped is "skip".
 */
export function compareStep(rec: RecordInfo | undefined, s: FlowStepStats | undefined, cases: number, band: CompareBand, human: boolean, caseEnded: boolean): StepCompare | undefined {
    if (!s) {
        // no case in the set ran this step, but this one did: that is a deviation in itself
        if (rec && rec.visits > 0 && cases > 0) {
            const hrs = runHours(rec);
            const total = hrs.reduce((a, b) => a + b, 0);
            const per = hrs.length ? (quantile([...hrs].sort((a, b) => a - b), 0.5) as number) : undefined;
            return { state: "loop", label: "Only this case ran it", onlyHere: true, runs: rec.visits, runHours: hrs, perRun: per, total: hrs.length ? total : undefined, reachedPct: 0, usualRuns: 0 };
        }
        return undefined;
    }
    const reached = s.reached ?? s.completions;
    const reachedPct = cases > 0 ? Math.round((reached / cases) * 100) : 0;
    const usualRuns = s.runsMedian ?? 1;
    const spread = (s.spreadMs ?? []).map(v => v / H);
    const hrs = runHours(rec);
    const visits = rec ? rec.visits : 0;
    const out: StepCompare = { state: "ok", label: "Typical", runs: visits, runHours: hrs, reachedPct, usualRuns, spread: spread.length ? spread : undefined };
    if (!rec) {
        // most cases run it, this one did not (once it has ended; a running case may still get there)
        if (caseEnded && reachedPct >= 50) return { ...out, state: "skip", label: `Skipped (${reachedPct}% run it)` };
        return { ...out, state: "none", label: "Not run" };
    }
    const extraRuns = visits - usualRuns;
    if (human && spread.length >= 4 && hrs.length) {
        const sorted = [...hrs].sort((a, b) => a - b);
        const per = quantile(sorted, 0.5) as number;
        const med = quantile(spread, 0.5) as number;
        const [p10, p25, p75, p90] = [0.1, 0.25, 0.75, 0.9].map(q => quantile(spread, q) as number);
        const lo = band === "mid" ? p25 : p10;
        const hi = band === "mid" ? p75 : p90;
        const total = hrs.reduce((a, b) => a + b, 0);
        Object.assign(out, { perRun: per, total, median: med, lo, hi, p10, p25, p75, p90, extra: total - med * usualRuns, percentile: percentileOf(spread, per) });
        const n = hrs.length;
        const ranNote = extraRuns > 0 ? `Ran ${visits}×` : undefined;
        if (n > 1) {
            // judged run by run: each run is its own marker on the strip
            const slowRuns = hrs.filter(h => h > hi).length;
            const fastRuns = hrs.filter(h => h < lo).length;
            Object.assign(out, { slowRuns, fastRuns, ranNote });
            if (slowRuns) Object.assign(out, { state: "slow", label: `${slowRuns} of ${n} runs slow` });
            else if (fastRuns) Object.assign(out, { state: "fast", label: fastRuns === n ? `All ${n} runs fast` : `${fastRuns} of ${n} runs fast` });
            else if (ranNote) Object.assign(out, { state: "loop", label: ranNote, ranNote: undefined });
            else Object.assign(out, { label: "All runs typical" });
            return out;
        }
        if (per > hi) Object.assign(out, { state: "slow", label: med > 0 ? `${ratio(per, med)}× slower` : "Slower" });
        else if (per < lo) Object.assign(out, { state: "fast", label: per > 0 ? `${ratio(med, per)}× faster` : "Faster" });
        if (ranNote) {
            if (out.state === "slow" || out.state === "fast") out.ranNote = ranNote;
            else Object.assign(out, { state: "loop", label: ranNote });
        }
        return out;
    }
    if (extraRuns > 0) return { ...out, state: "loop", label: `Ran ${visits}×` };
    if (reachedPct > 0 && reachedPct < 20) return { ...out, state: "loop", label: `Rare: ${reachedPct}% of cases` };
    return out;
}

export interface CaseCompare {
    totalHours?: number;
    /** Share of completed cases that took less time (0..100). */
    totalPercentile?: number;
    setMedianHours?: number;
    extraRuns: number;
    setExtraRunsMedian?: number;
    /** Share of cases with at most as many extra runs (0..100). */
    extraRunsPercentile?: number;
    routeCases?: number;
    allCases?: number;
    sameRoute: boolean;
    found: boolean;
}

export function compareCase(flow: FlowResponse, records: Map<string, RecordInfo>, start?: Date, end?: Date): CaseCompare {
    // loops: repeats of the most-repeated step (a rework round repeats many steps once each; it counts once)
    let extra = 0;
    records.forEach(r => (extra = Math.max(extra, r.visits - 1)));
    const totals = (flow.totals ?? []).map(v => v / H);
    const extraRuns = flow.extraRuns ?? [];
    const totalHours = start && end ? Math.max(0, end.getTime() - start.getTime()) / H : undefined;
    return {
        totalHours,
        totalPercentile: totalHours !== undefined ? percentileOf(totals, totalHours) : undefined,
        setMedianHours: quantile(totals, 0.5),
        extraRuns: extra,
        setExtraRunsMedian: quantile(extraRuns, 0.5),
        extraRunsPercentile: extraRuns.length ? Math.round((extraRuns.filter(v => v <= extra).length / extraRuns.length) * 100) : undefined,
        routeCases: flow.compare ? flow.compare.routeCases : undefined,
        allCases: flow.compare ? flow.compare.allCases : undefined,
        sameRoute: !!(flow.compare && flow.compare.sameRoute),
        found: !!(flow.compare && flow.compare.found)
    };
}
