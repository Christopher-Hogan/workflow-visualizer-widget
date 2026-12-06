// Workflow definition (from the WorkflowDefinitionSnapshot JSON) and activity records, plus display helpers
// shared by the layout, the diagram and the component.

export interface DefActivity {
    id: string;
    type: string;
    name?: string;
    caption?: string;
    microflow?: string;
    workflow?: string; // called workflow (CallWorkflow only)
    taskPage?: string; // user tasks
    targeting?: { type: string; xpath?: string; microflow?: string; roles?: string[] };
    jumpTo?: string; // PersistentId of the target activity (JumpTo only)
    expression?: string; // decision expression (ExclusiveSplit only)
    outcomes?: DefOutcome[];
    /** Timers on the activity (module 1.1.0 and later); each path ends in an End, a Jump or the end of its path. */
    boundaryEvents?: DefBoundaryEvent[];
}

export interface DefBoundaryEvent {
    id: string; // PersistentId, which the timer's activity records carry as ModelGUID
    type: string; // InterruptingTimer | NonInterruptingTimer
    caption?: string;
    activities: DefActivity[];
}

export interface DefOutcome {
    value: string;
    /** Enumeration caption in the app's default language (module 1.1.0 and later). */
    caption?: string;
    activities: DefActivity[];
}

export interface Definition {
    qualifiedName: string;
    title: string;
    activities: DefActivity[];
    /** Event sub-processes: separate flows, each started by its own event (a notification or a timer). */
    eventSubProcesses?: Array<{ name?: string; caption?: string; activities: DefActivity[] }>;
}

export interface RecordInfo {
    state: string;
    outcome?: string;
    start?: Date;
    end?: Date;
    due?: Date;
    actor?: string;
    visits: number; // how many times the activity ran (loops / jumps / retries); the rest is the latest run
    /** Outcomes of every completed run, in run order: a decision reached again through a jump keeps all its branches. */
    outcomes: string[];
    /** Runs that completed, when known (flow analysis): a failed or aborted run that was retried is not a pass. */
    completed?: number;
    /** Each person's outcome on every run of a user task (several on a multi-user task), in run and time order. */
    votes?: Array<{ user: string; outcome?: string; time?: Date; run: number }>;
    /** Every run of the activity, in run order (run n is runs[n - 1]). */
    runs?: RunInfo[];
}

export interface RunInfo {
    state: string;
    outcome?: string;
    start?: Date;
    end?: Date;
}

/** Whether any completed run of the activity chose this outcome. */
export function anyOutcomeMatches(value: string, r: RecordInfo): boolean {
    return r.outcomes.some(o => outcomeMatches(value, o));
}

export type StepState = "done" | "current" | "overdue" | "future" | "skipped" | "failed" | "paused" | "aborted";

export const STATE_WORD: Record<StepState, string> = {
    done: "Completed",
    current: "In progress",
    overdue: "Overdue",
    future: "Upcoming",
    skipped: "Not taken",
    failed: "Failed",
    paused: "Paused",
    aborted: "Aborted"
};

export function formatTime(d?: Date): string {
    return d ? d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
}

/** "Dec 5, 10:10 AM \u2192 10:12 AM": the end drops the date when it is the same day as the start. */
export function formatSpan(start?: Date, end?: Date): string {
    if (!start) return end ? `\u2192 ${formatTime(end)}` : "";
    if (!end) return `${formatTime(start)} \u2192 \u2026`;
    const sameDay = start.toDateString() === end.toDateString();
    const e = sameDay ? end.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : formatTime(end);
    return `${formatTime(start)} \u2192 ${e}`;
}

function shortValue(value: string): string {
    if (!value) return "";
    const i = value.lastIndexOf(".");
    return i >= 0 ? value.substring(i + 1) : value;
}

// enumeration captions from the loaded definitions, by full value (Module.Enumeration.Key) and by key alone
// (activity records hold the outcome in either form)
const captions = new Map<string, string>();

/** Remembers the enumeration captions of a definition's decisions, for outcomeLabel. */
export function registerCaptions(activities: DefActivity[]): void {
    for (const a of activities) {
        for (const o of a.outcomes ?? []) {
            if (o.caption) {
                captions.set(o.value, o.caption);
                captions.set(shortValue(o.value).toLowerCase(), o.caption);
            }
            registerCaptions(o.activities);
        }
    }
}

/** Whether any enumeration branch in these activities has a caption (other than its key). */
export function hasOutcomeCaptions(activities: DefActivity[]): boolean {
    return activities.some(
        a =>
            (a.outcomes ?? []).some(o => (o.caption !== undefined && o.caption !== shortValue(o.value)) || hasOutcomeCaptions(o.activities)) ||
            (a.boundaryEvents ?? []).some(b => hasOutcomeCaptions(b.activities))
    );
}

let useCaptions = true;

/** Branch labels: enumeration captions (default) or keys, as the Studio Pro workflow editor shows them. */
export function setBranchLabels(mode: "caption" | "key"): void {
    useCaptions = mode !== "key";
}

/** Outcome value as users read it: true/false as Yes/No, enumeration values by their caption (or key). */
export function outcomeLabel(value?: string): string | undefined {
    if (value === "true") return "Yes";
    if (value === "false") return "No";
    if (!value) return undefined;
    const caption = useCaptions ? captions.get(value) ?? captions.get(shortValue(value).toLowerCase()) : undefined;
    return caption ?? (shortValue(value) || undefined);
}

export function outcomeMatches(value: string, recorded?: string): boolean {
    if (recorded === undefined || recorded === null) return false;
    if (value === recorded) return true;
    return value !== "" && shortValue(value).toLowerCase() === shortValue(recorded).toLowerCase();
}

const isNameChar = (c: number): boolean => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;

export function laneForTargeting(a: DefActivity): string {
    const t = a.targeting;
    if (!t) return "Unassigned";
    if (t.xpath) {
        // the role name after "UserRole_" (string scanning, not a regular expression: Studio Pro's editor script
        // engine, which also runs this for the Structure mode preview, fails on some of them)
        const at = t.xpath.indexOf("UserRole_");
        if (at >= 0) {
            let end = at + "UserRole_".length;
            while (end < t.xpath.length && /* letters, digits, _ */ isNameChar(t.xpath.charCodeAt(end))) end++;
            const role = t.xpath.substring(at + "UserRole_".length, end);
            if (role) return role.split("_").join(" ");
        }
        return "Targeted users";
    }
    if (t.type.indexOf("Group") >= 0) return "Workflow group";
    // the roles the targeting microflow selects, or the only role allowed on the task page (module 1.1.0 and later)
    if (t.roles && t.roles.length > 0) return t.roles.map(r => r.split("_").join(" ")).join(" / ");
    if (t.microflow) return "Assigned users";
    return "Unassigned";
}
