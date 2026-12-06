// Studio Pro Design mode: the sample process drawn with the widget's own layout and diagram, following the
// configured style, direction, swimlanes, run status and colours (the editor cannot reach the running app).

import { ReactElement, useMemo } from "react";
import classNames from "classnames";

import { WorkflowVisualizerPreviewProps } from "../typings/WorkflowVisualizerProps";
import { buildModelerLayout } from "./modeler";
import { ModelerDiagram } from "./ModelerDiagram";
import { SAMPLE_DEFINITION, sampleRecords } from "./sample";

export function preview(props: WorkflowVisualizerPreviewProps): ReactElement {
    const editor = props.modelerStyle === "editor";
    const horizontal = props.modelerDirection === "horizontal";
    const layout = useMemo(
        () => buildModelerLayout(SAMPLE_DEFINITION, sampleRecords(), { horizontal, lanes: props.swimlanes, editor, now: new Date() }),
        [horizontal, props.swimlanes, editor]
    );
    // the preview gets the expression's text: show a literal like '#00cccc', ignore attribute paths
    const literal = (props.accentColor ?? "").trim().replace(/^'(.*)'$/, "$1");
    const accent = /^#[0-9a-f]{3,8}$/i.test(literal) ? { ["--wfv-accent" as string]: literal } : {};
    const name = props.workflowName && props.workflowName.trim() ? props.workflowName.trim() : "the context object's workflow";
    return (
        <div className={classNames("wfv", "wfv-preview", `wfv-scheme-${props.colorScheme}`, props.class)} style={{ ...props.styleObject, ...accent }}>
            <div className="wfv-preview-head">
                <span className="wfv-preview-title">Workflow visualizer</span>
                <span className="wfv-preview-meta">
                    {name} · sample process shown in the editor
                </span>
            </div>
            {/* the whole sample, scaled to fit the box (the stage is exactly as big as the scaled diagram) */}
            <div className="wfv-preview-canvas">
                <div className="wfv-preview-stage" style={{ aspectRatio: `${layout.width} / ${layout.height}` }}>
                    <ModelerDiagram layout={layout} editor={editor} horizontal={horizontal} status={props.modelerStatus} lanes={props.swimlanes} />
                    {/* lane names: the running widget pins them with sticky labels; here they sit at the start of each lane */}
                    {layout.lanes.map(l => (
                        <span key={l.name} className="wfv-preview-lane" style={{ left: `${((l.x + 10) / layout.width) * 100}%`, top: `${((l.y + 10) / layout.height) * 100}%` }}>
                            {l.name}
                        </span>
                    ))}
                </div>
            </div>
        </div>
    );
}

// the widget tools bundle the stylesheet as a string for the editor
declare function require(path: string): string;

export function getPreviewCss(): string {
    return require("./ui/WorkflowVisualizer.css");
}
