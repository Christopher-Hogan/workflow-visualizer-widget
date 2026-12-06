// Compare mode: the summary above the diagram, the step list, and the spread strip used by both and by the hover card.
import { ReactElement, useEffect, useRef, useState } from "react";
import classNames from "classnames";
import { CaseCompare, CompareBand, CompareState, StepCompare } from "./compare";
import { formatDuration } from "./heat";

const FLAGGED: CompareState[] = ["slow", "fast", "spike", "loop", "skip"];
export const isFlagged = (c: StepCompare): boolean => FLAGGED.indexOf(c.state) >= 0;
const signed = (h: number): string => (h >= 0 ? `+${formatDuration(h)}` : `−${formatDuration(-h)}`);
const pillTitle = (c: StepCompare): string | undefined =>
    c.state === "loop" && c.runs > c.usualRuns ? `This case ran it ${c.runs}×; most cases run it ${c.usualRuns}×` : c.slowRuns || c.fastRuns ? `Runs outside the normal range: ${c.slowRuns ?? 0} slower, ${c.fastRuns ?? 0} faster` : undefined;
/** Round times for the strip's axis (hours), and their labels. */
const TICKS: Array<[number, string]> = [[1 / 3600, "1 s"], [10 / 3600, "10 s"], [1 / 60, "1 min"], [10 / 60, "10 min"], [1, "1 h"], [10, "10 h"], [24, "1 d"], [168, "1 wk"], [720, "30 d"]];

/** The set's spread for one step as bars on a log time axis (taller = more runs took that long), the normal band shaded, the median dashed, this case as a marker. */
export function CompareStrip({ c, width = 220, band }: { c: StepCompare; width?: number; band: CompareBand }): ReactElement | null {
    const spread = c.spread;
    if (!spread || !spread.length || c.median === undefined) return null;
    const MIN = 1 / 3600;
    const vals = [...spread, ...c.runHours].map(v => Math.max(MIN, v));
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const lo = Math.log(minV * 0.8);
    const hi = Math.log(maxV * 1.25);
    const x = (h: number): number => 6 + ((Math.log(Math.max(MIN, h)) - lo) / Math.max(1e-9, hi - lo)) * (width - 12);
    const bLo = band === "mid" ? c.p25 : c.p10;
    const bHi = band === "mid" ? c.p75 : c.p90;
    const verdict = (h: number): string => (bHi !== undefined && h > bHi ? "slow" : bLo !== undefined && h < bLo ? "fast" : "ok");
    const per = c.perRun ?? c.runHours[0];
    // share of the set's runs that took about this long: one bar per slice of the (log) time axis
    const BINS = Math.max(20, Math.min(60, Math.round((width - 12) / 6)));
    const binW = (width - 12) / BINS;
    const bars = new Array<number>(BINS).fill(0);
    for (const v of spread) bars[Math.min(BINS - 1, Math.max(0, Math.floor((x(v) - 6) / binW)))]++;
    const maxBin = Math.max(1, ...bars);
    // round times along the axis; skip ones that would crowd the previous label
    const ticks: Array<[number, string]> = [];
    for (const tk of TICKS) {
        const px = x(tk[0]);
        if (px < 14 || px > width - 14) continue;
        if (ticks.length && px - x(ticks[ticks.length - 1][0]) < 34) continue;
        ticks.push(tk);
    }
    return (
        <svg width={width} height={50} className="wfv-cmp-strip" role="img" aria-label={stripText(c, bLo, bHi)}>
            <title>{stripText(c, bLo, bHi)}</title>
            {bLo !== undefined && bHi !== undefined && <rect x={x(bLo)} y={8} width={Math.max(1, x(bHi) - x(bLo))} height={22} className="wfv-cmp-strip-band" />}
            {bars.map((n, i) =>
                n > 0 ? <rect key={i} x={6 + i * binW + 0.5} y={30 - (n / maxBin) * 22} width={Math.max(1, binW - 1)} height={(n / maxBin) * 22} className="wfv-cmp-strip-bar" /> : null
            )}
            <line x1={x(c.median)} x2={x(c.median)} y1={6} y2={32} className="wfv-cmp-strip-med" />
            {c.runHours.length > 1
                ? c.runHours.map((h, i) => (
                      <g key={`r${i}`} className={`wfv-cmp-strip-case wfv-cmp-${verdict(h)}`}>
                          <rect x={x(h) - 1} y={10} width={2} height={24} />
                          <circle cx={x(h)} cy={7} r={6} />
                          <text x={x(h)} y={10} textAnchor="middle" className="wfv-cmp-strip-num">
                              {i + 1}
                          </text>
                      </g>
                  ))
                : per !== undefined && (
                      <g className={`wfv-cmp-strip-case wfv-cmp-${verdict(per)}`}>
                          <rect x={x(per) - 1.25} y={2} width={2.5} height={32} />
                          <path d={`M${x(per)} 8 l-5 -6 h10 z`} />
                      </g>
                  )}
            {ticks.map(([v, t]) => (
                <g key={t} className="wfv-cmp-strip-axis">
                    <line x1={x(v)} x2={x(v)} y1={36} y2={39} />
                    <text x={x(v)} y={48} textAnchor="middle">
                        {t}
                    </text>
                </g>
            ))}
        </svg>
    );
}

/** What one strip says, in words (hover text and screen readers). */
function stripText(c: StepCompare, bLo?: number, bHi?: number): string {
    const parts = [`Bars: how long runs of this step took across the set (taller = more runs took about that long). Dashed line: set median ${formatDuration(c.median ?? 0)}`];
    if (bLo !== undefined && bHi !== undefined) parts.push(`normal range ${formatDuration(bLo)} – ${formatDuration(bHi)}`);
    if (c.runHours.length) parts.push(c.runHours.length > 1 ? `numbered markers: this case's ${c.runHours.length} runs in order (${c.runHours.map(h => formatDuration(h)).join(", ")})` : `marker: this case ${formatDuration(c.runHours[0])}`);
    return parts.join(" · ") + ". Log scale: each step to the right is a multiple, not a fixed amount.";
}

/** The key under the step list: what the parts of a "Where it sits" strip mean. */
function StripKey({ band }: { band: CompareBand }): ReactElement {
    return (
        <div className="wfv-cmp-key-row" aria-label="How to read Where it sits">
            <span className="wfv-cmp-key-title">Where it sits:</span>
            <span>
                <svg width="22" height="12" aria-hidden="true">
                    <rect x="1" y="7" width="4" height="5" className="wfv-cmp-strip-bar" />
                    <rect x="6" y="1" width="4" height="11" className="wfv-cmp-strip-bar" />
                    <rect x="11" y="4" width="4" height="8" className="wfv-cmp-strip-bar" />
                    <rect x="16" y="9" width="4" height="3" className="wfv-cmp-strip-bar" />
                </svg>
                runs in the set: left to right = time per run, taller = more runs took that long
            </span>
            <span>
                <svg width="22" height="12" aria-hidden="true">
                    <rect x="1" y="1" width="20" height="10" className="wfv-cmp-strip-band" />
                </svg>
                normal range (middle {band === "mid" ? "50%" : "80%"} of runs)
            </span>
            <span>
                <svg width="10" height="14" aria-hidden="true">
                    <line x1="5" x2="5" y1="0" y2="14" className="wfv-cmp-strip-med" />
                </svg>
                set median
            </span>
            <span>
                <svg width="12" height="16" aria-hidden="true">
                    <g className="wfv-cmp-strip-case">
                        <rect x="4.75" y="6" width="2.5" height="10" />
                        <path d="M6 6 l-5 -6 h10 z" />
                    </g>
                </svg>
                this case
            </span>
            <span>
                <svg width="30" height="16" aria-hidden="true">
                    <g className="wfv-cmp-strip-case">
                        <rect x="6" y="10" width="2" height="6" />
                        <circle cx="7" cy="6" r="6" />
                        <text x="7" y="9" textAnchor="middle" className="wfv-cmp-strip-num">1</text>
                    </g>
                    <g className="wfv-cmp-strip-case wfv-cmp-slow">
                        <rect x="22" y="10" width="2" height="6" />
                        <circle cx="23" cy="6" r="6" />
                        <text x="23" y="9" textAnchor="middle" className="wfv-cmp-strip-num">2</text>
                    </g>
                </svg>
                each run, in order, when it ran more than once
            </span>
            <span>
                colour: <b className="wfv-cmp-key-slow">orange</b> slower, <b className="wfv-cmp-key-fast">teal</b> faster, black within the normal range
            </span>
            <span className="wfv-cmp-key-note">The time axis under each strip is stretched: from 1 s to 10 s takes the same room as from 1 h to 10 h, so short and long times both fit.</span>
        </div>
    );
}

/** Hover card section for a step in compare mode. */
export function CompareBreakdown({ c, band }: { c: StepCompare; band: CompareBand }): ReactElement {
    const rows: Array<[string, string]> = [];
    if (c.runHours.length) rows.push(["This case", c.runHours.length > 1 ? `${c.runHours.length} runs · ${formatDuration(c.perRun ?? 0)} per run · ${formatDuration(c.total ?? 0)} in all` : formatDuration(c.runHours[0])]);
    else if (c.runs) rows.push(["This case", `ran ${c.runs}×`]);
    if (c.median !== undefined) rows.push(["Set median", `${formatDuration(c.median)} per run`]);
    if (c.p25 !== undefined && c.p75 !== undefined) rows.push(["Middle 50%", `${formatDuration(c.p25)} – ${formatDuration(c.p75)}`]);
    if (c.p10 !== undefined && c.p90 !== undefined) rows.push(["Middle 80%", `${formatDuration(c.p10)} – ${formatDuration(c.p90)}`]);
    rows.push(["Run in", `${c.reachedPct}% of cases${c.usualRuns > 1 ? ` · usually ${c.usualRuns}×` : ""}`]);
    if (c.extra !== undefined) rows.push(["Extra time", `${signed(c.extra)} vs a typical case`]);
    return (
        <div className="wfv-tip-bd wfv-tip-cmp">
            <div className="wfv-tip-bd-title">
                Compared to the set <span className={classNames("wfv-cmp-pill", `wfv-cmp-${c.state}`)}>{c.label}</span>
            </div>
            <dl className="wfv-step-tip-rows">
                {rows.map(([k, v]) => [<dt key={`${k}-k`}>{k}</dt>, <dd key={`${k}-v`}>{v}</dd>])}
            </dl>
            <CompareStrip c={c} width={280} band={band} />
        </div>
    );
}

export function CompareSummary({ c, cases, steps }: { c: CaseCompare; cases: number; steps: Array<{ id: string; label: string; cmp: StepCompare }> }): ReactElement {
    const flagged = steps.filter(s => isFlagged(s.cmp));
    const p = c.totalPercentile;
    return (
        <div className="wfv-cmp-sum" role="group" aria-label="This case compared to the set">
            <div className="wfv-cmp-card">
                <div className="wfv-cmp-k">Total time</div>
                <div className="wfv-cmp-v">{c.totalHours !== undefined ? formatDuration(c.totalHours) : "Running"}</div>
                <div className="wfv-cmp-s">
                    {c.setMedianHours !== undefined ? `set median ${formatDuration(c.setMedianHours)}` : "no completed cases in the set"}
                    {p !== undefined && c.totalHours !== undefined && (
                        <span className={classNames("wfv-cmp-pill", p >= 75 ? "wfv-cmp-slow" : p <= 25 ? "wfv-cmp-fast" : "wfv-cmp-ok")}>{p >= 50 ? `slower than ${p}%` : `faster than ${100 - p}%`}</span>
                    )}
                </div>
            </div>
            <div className="wfv-cmp-card">
                <div className="wfv-cmp-k">Loops</div>
                <div className="wfv-cmp-v">{c.extraRuns}</div>
                <div className="wfv-cmp-s">
                    {c.extraRuns > 0 ? `most-repeated step ran ${c.extraRuns + 1}× · ` : "no step ran twice · "}
                    {c.setExtraRunsMedian !== undefined ? `set median ${Math.round(c.setExtraRunsMedian)}` : ""}
                    {c.extraRunsPercentile !== undefined && c.extraRuns > 0 ? ` · ${100 - c.extraRunsPercentile}% of cases loop more` : ""}
                </div>
            </div>
            <div className="wfv-cmp-card">
                <div className="wfv-cmp-k">Route</div>
                <div className="wfv-cmp-v">{c.allCases ? `${Math.round(((c.routeCases ?? 0) / c.allCases) * 100)}%` : "–"}</div>
                <div className="wfv-cmp-s">{c.allCases ? `${c.routeCases} of ${c.allCases} cases ran the same steps` : ""}{c.sameRoute ? ` · comparing with those ${cases}` : ""}</div>
            </div>
            <div className="wfv-cmp-card">
                <div className="wfv-cmp-k">Steps that stand out</div>
                <div className="wfv-cmp-v">{flagged.length}</div>
                <div className="wfv-cmp-s">{flagged.length ? flagged.slice(0, 3).map(s => s.label).join(", ") + (flagged.length > 3 ? ` +${flagged.length - 3}` : "") : "every step is in the normal range"}</div>
            </div>
        </div>
    );
}

/** The strip at the width of its table cell, so it uses the room the column has (re-measured on resize). */
function FluidStrip({ c, band }: { c: StepCompare; band: CompareBand }): ReactElement {
    const ref = useRef<HTMLDivElement>(null);
    const [w, setW] = useState(0);
    useEffect(() => {
        const el = ref.current;
        if (!el) return undefined;
        const measure = (): void => setW(Math.floor(el.clientWidth));
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    return (
        <div ref={ref} className="wfv-cmp-strip-cell">
            {w > 0 ? <CompareStrip c={c} band={band} width={Math.max(160, w)} /> : null}
        </div>
    );
}

export function CompareList({ steps, band }: { steps: Array<{ id: string; label: string; cmp: StepCompare }>; band: CompareBand }): ReactElement {
    const rows = [...steps].filter(s => s.cmp.median !== undefined || isFlagged(s.cmp)).sort((a, b) => Math.abs(b.cmp.extra ?? 0) - Math.abs(a.cmp.extra ?? 0) || Number(isFlagged(b.cmp)) - Number(isFlagged(a.cmp)));
    const max = Math.max(1e-9, ...rows.map(r => Math.abs(r.cmp.extra ?? 0)));
    const timed = rows.filter(r => r.cmp.median !== undefined);
    const other = rows.filter(r => r.cmp.median === undefined);
    const [otherOpen, setOtherOpen] = useState(false);
    const renderRow = ({ id, label, cmp: c }: { id: string; label: string; cmp: StepCompare }): ReactElement => (
                        <tr key={id}>
                            <td className="wfv-cmp-step">{label}</td>
                            <td>
                                <span className={classNames("wfv-cmp-pill", `wfv-cmp-${c.state}`)} title={pillTitle(c)}>{c.label}</span>
                                {c.ranNote && <span className="wfv-cmp-pill wfv-cmp-loop wfv-cmp-pill-2" title={`Most cases run it ${c.usualRuns}×`}>{c.ranNote}</span>}
                            </td>
                            <td className="wfv-num">{c.perRun !== undefined ? (c.runHours.length > 1 ? c.runHours.map(h => formatDuration(h)).join(", ") : formatDuration(c.perRun)) : c.runs ? `${c.runs}×` : "–"}</td>
                            <td className="wfv-num">{c.median !== undefined ? formatDuration(c.median) : "–"}</td>
                            <td className="wfv-cmp-where">{c.spread && c.median !== undefined ? <FluidStrip c={c} band={band} /> : null}</td>
                            <td>
                                {c.extra !== undefined ? (
                                    <span className="wfv-cmp-extra">
                                        <span className="wfv-cmp-extra-bar">
                                            <span className={c.extra >= 0 ? "wfv-cmp-slow" : "wfv-cmp-fast"} style={{ width: `${(Math.abs(c.extra) / max) * 100}%` }} />
                                        </span>
                                        {signed(c.extra)}
                                        {c.runHours.length > c.usualRuns && c.median !== undefined && (
                                            <span className="wfv-cmp-extra-why">
                                                {signed((c.runHours.length - c.usualRuns) * c.median)} from {c.runHours.length - c.usualRuns} extra run{c.runHours.length - c.usualRuns > 1 ? "s" : ""}
                                                {Math.abs(c.extra - (c.runHours.length - c.usualRuns) * c.median) >= 1 / 3600 ? `, ${signed(c.extra - (c.runHours.length - c.usualRuns) * c.median)} from speed` : ""}
                                            </span>
                                        )}
                                    </span>
                                ) : (
                                    "–"
                                )}
                            </td>
                        </tr>);
    return (
        <div className="wfv-cmp-list">
            <StripKey band={band} />
            <table>
                <thead>
                    <tr>
                        <th>Step</th>
                        <th>Verdict</th>
                        <th className="wfv-num">This case</th>
                        <th className="wfv-num">Set median</th>
                        <th className="wfv-cmp-where" title="Where this case falls among the cases in the set; see the key above the list">Where it sits ⓘ</th>
                        <th>Extra time</th>
                    </tr>
                </thead>
                <tbody>{timed.map(renderRow)}</tbody>
                {other.length > 0 && (
                    <tbody className="wfv-cmp-other">
                        <tr className="wfv-cmp-group">
                            <td colSpan={6}>
                                <button type="button" className="wfv-cmp-group-btn" aria-expanded={otherOpen} onClick={() => setOtherOpen(o => !o)} title="Automatic steps (set stage, jumps, timers, microflows) finish almost at once or wait a fixed time, so only how often they ran is compared">
                                    <span className="wfv-cmp-caret">{otherOpen ? "▾" : "▸"}</span> Other steps · run counts only <span className="wfv-cmp-group-n">({other.length})</span>
                                </button>
                            </td>
                        </tr>
                        {otherOpen && other.map(renderRow)}
                    </tbody>
                )}
            </table>
            <p className="wfv-cmp-foot">Extra time = this case's time in the step minus a typical case's (the set's median per run × its usual number of runs). Largest difference first.</p>
        </div>
    );
}
