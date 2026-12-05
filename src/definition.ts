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
    targeting?: { type: string; xpath?: string; microflow?: string };
    jumpTo?: string; // PersistentId of the target activity (JumpTo only)
    expression?: string; // decision expression (ExclusiveSplit only)
    outcomes?: DefOutcome[];
}

export interface DefOutcome {
    value: string;
    activities: DefActivity[];
}

export interface Definition {
    qualifiedName: string;
    title: string;
    activities: DefActivity[];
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

function shortValue(value: string): string {
    if (!value) return "";
    const i = value.lastIndexOf(".");
    return i >= 0 ? value.substring(i + 1) : value;
}

/** Outcome value as users read it: true/false as Yes/No, enumeration values without their module prefix. */
export function outcomeLabel(value?: string): string | undefined {
    if (value === "true") return "Yes";
    if (value === "false") return "No";
    return shortValue(value ?? "") || undefined;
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
    if (t.microflow) return "Assigned users";
    return "Unassigned";
}
