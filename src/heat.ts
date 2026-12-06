/** Flow analysis: time-in-step statistics and the fast-to-slow colour scale for steps. */

export type DurationUnit = "minutes" | "hours" | "days";

const PER_HOUR: Record<DurationUnit, number> = { minutes: 1 / 60, hours: 1, days: 24 };

/** A threshold from the widget properties in hours; 0 or less means "not set". */
export function toHours(value: number | undefined, unit: DurationUnit): number | undefined {
    return value && value > 0 ? value * PER_HOUR[unit] : undefined;
}

/** Shortest unit that reads well: 45 min, 5.5 h, 3.2 d. */
export function formatDuration(hours: number): string {
    if (hours * 60 < 1) return `${Math.max(1, Math.round(hours * 3600))} s`;
    if (hours < 1) return `${Math.round(hours * 60)} min`;
    if (hours < 24) return `${hours.toFixed(hours < 10 ? 1 : 0)} h`;
    return `${(hours / 24).toFixed(1)} d`;
}

export interface HeatScale {
    /** Set: steps at or below this many hours are fast, above it slow (two colours). */
    threshold?: number;
    /** Range of the blend when no threshold is set: quickest and slowest step (hours). */
    fast: number;
    slow: number;
    /** 0..1 position of a duration: 0 = fast colour, 1 = slow colour. */
    t: (hours: number) => number;
}

/**
 * Scale for the step colours. With a threshold: at or below it is fast, above it slow, nothing in between.
 * Without one: steps blend from the quickest to the slowest step in the analysed set, on a log scale so a
 * 20-minute step and a 4-day step are both told apart.
 */
export function heatScale(stepHours: number[], threshold?: number): HeatScale {
    const MIN = 1 / 3600; // one second; keeps the log finite
    const known = stepHours.filter(h => h > 0);
    const fast = Math.max(MIN, known.length ? Math.min(...known) : MIN);
    const slow = Math.max(fast, known.length ? Math.max(...known) : MIN);
    if (threshold !== undefined && threshold > 0) {
        return { threshold, fast, slow, t: hours => (hours > threshold ? 1 : 0) };
    }
    const lo = Math.log(fast);
    const span = Math.log(slow) - lo;
    const t = (hours: number): number => (span <= 0 ? 0 : Math.max(0, Math.min(1, (Math.log(Math.max(MIN, hours)) - lo) / span)));
    return { fast, slow, t };
}

export type HeatStat = "median" | "mean";
