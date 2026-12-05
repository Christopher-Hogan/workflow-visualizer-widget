// A small sample process for Studio Pro's previews (Design and Structure mode cannot reach the running app, so they
// draw this instead of a real workflow): parallel checks, an AI step, a decision, a user task and a hand-over.

import { Definition, RecordInfo } from "./definition";

const role = (r: string): { type: string; xpath: string } => ({ type: "XPathUserTargeting", xpath: `[System.UserRoles = '[%UserRole_${r}%]']` });

export const SAMPLE_DEFINITION: Definition = {
    qualifiedName: "Sample.WF_Process",
    title: "Sample process",
    activities: [
        { id: "start", type: "StartWorkflow", caption: "Start" },
        {
            id: "checks",
            type: "ParallelSplit",
            caption: "Checks",
            outcomes: [
                { value: "", activities: [{ id: "credit", type: "CallMicroflow", caption: "Credit check", microflow: "Sample.SUB_CreditCheck" }] },
                { value: "", activities: [{ id: "records", type: "CallMicroflow", caption: "Records check", microflow: "Sample.SUB_RecordsCheck" }] }
            ]
        },
        { id: "assess", type: "AIAgentTask", caption: "AI assessment" },
        {
            id: "review-needed",
            type: "ExclusiveSplit",
            caption: "Review needed?",
            outcomes: [
                {
                    value: "true",
                    activities: [
                        {
                            id: "review",
                            type: "SingleUserTask",
                            caption: "Review",
                            targeting: role("Reviewer"),
                            outcomes: [
                                { value: "Approve", activities: [] },
                                { value: "Reject", activities: [{ id: "rejected", type: "EndWorkflow", caption: "Rejected" }] }
                            ]
                        }
                    ]
                },
                { value: "false", activities: [] }
            ]
        },
        { id: "confirm", type: "SingleUserTask", caption: "Confirm with customer", targeting: role("Agent") },
        { id: "issue", type: "CallMicroflow", caption: "Issue", microflow: "Sample.SUB_Issue" },
        { id: "end", type: "EndWorkflow", caption: "End" }
    ]
};

/** Sample run: the checks and the assessment are done, the decision chose a review, which is in progress. */
export function sampleRecords(): Map<string, RecordInfo> {
    const t = new Date(Date.now() - 3600000);
    const done = (outcome?: string): RecordInfo => ({ state: "Completed", start: t, end: t, outcome, visits: 1, outcomes: outcome != null ? [outcome] : [] });
    return new Map<string, RecordInfo>([
        ["credit", done()],
        ["records", done()],
        ["assess", done("Medium")],
        ["review-needed", done("true")],
        ["review", { state: "InProgress", start: t, visits: 1, outcomes: [] }]
    ]);
}
