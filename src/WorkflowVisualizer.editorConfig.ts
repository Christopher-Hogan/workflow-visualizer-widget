// Studio Pro integration: the Structure mode preview (a thumbnail of the sample process, drawn from the widget's
// own layout so it follows the configured style, direction and swimlanes) and consistency checks.

import { WorkflowVisualizerPreviewProps } from "../typings/WorkflowVisualizerProps";
import { CARD_H, CARD_W, ModelerLayout, TILE, buildModelerLayout } from "./modeler";
import { SAMPLE_DEFINITION, sampleRecords } from "./sample";

type Problem = {
    property?: string;
    severity?: "error" | "warning" | "deprecation";
    message: string;
    studioMessage?: string;
    url?: string;
    studioUrl?: string;
};

type BaseProps = { type: "Image" | "Container" | "RowLayout" | "Text" | "DropZone" | "Selectable" | "Datasource"; grow?: number };
type ImageProps = BaseProps & { type: "Image"; document?: string; data?: string; width?: number; height?: number };
type ContainerProps = BaseProps & {
    type: "Container" | "RowLayout";
    children: PreviewProps[];
    borders?: boolean;
    borderRadius?: number;
    backgroundColor?: string;
    borderWidth?: number;
    padding?: number;
};
type RowLayoutProps = ContainerProps & { type: "RowLayout"; columnSize?: "fixed" | "grow" };
type TextProps = BaseProps & { type: "Text"; content: string; fontSize?: number; fontColor?: string; bold?: boolean; italic?: boolean };
type PreviewProps = ImageProps | ContainerProps | RowLayoutProps | TextProps;

/** Every property is shown (exported so Studio Pro does not report the module as incomplete). */
export function getProperties(_values: WorkflowVisualizerPreviewProps, defaultProperties: unknown): unknown {
    return defaultProperties;
}

export function check(values: WorkflowVisualizerPreviewProps): Problem[] {
    const problems: Problem[] = [];
    const name = (values.workflowName ?? "").trim();
    if (name && !/^[A-Za-z_][\w]*\.[A-Za-z_][\w]*$/.test(name)) {
        problems.push({ property: "workflowName", severity: "warning", message: `"${name}" is not a qualified workflow name (Module.WorkflowName). Use for example MyModule.WF_Approval.` });
    }
    if (values.refreshInterval !== null && values.refreshInterval < 0) {
        problems.push({ property: "refreshInterval", severity: "error", message: "The refresh interval cannot be negative. Use 0 to turn refreshing off." });
    }
    return problems;
}

const PALETTE = {
    light: { page: "#f5f6f8", surface: "#ffffff", line: "#c9ccd4", ink: "#2a2f3a", muted: "#6b7280", path: "#00a3a3", done: "#00846e", current: "#00cccc", laneA: "#ffffff", laneB: "#eceef2", gate: "#e08a00", start: "#2e9e5b", end: "#d6404e" },
    dark: { page: "#25272c", surface: "#2f3238", line: "#555a64", ink: "#e6e8ec", muted: "#a3a9b5", path: "#3cc8c8", done: "#4cc59a", current: "#3fe0e0", laneA: "#2f3238", laneB: "#363a41", gate: "#f0a43a", start: "#4cc27c", end: "#f06c78" }
};

// split/join instead of regular expressions: Studio Pro's editor script engine fails on some of them
const xmlEsc = (s: string): string => s.split("&").join("&amp;").split("<").join("&lt;").split(">").join("&gt;").split('"').join("&quot;");

/**
 * The sample layout as a standalone SVG document (Structure mode shows images, not React). It is shown as a small
 * thumbnail, so line widths and lane names are scaled up to stay visible at the thumbnail size (at most THUMB_W wide
 * and THUMB_H tall; Studio Pro's image renderer ignores vector-effect) and step captions are left out.
 */
const THUMB_W = 420;
const THUMB_H = 220;
function toSvg(l: ModelerLayout, editor: boolean, status: boolean, dark: boolean): string {
    const p = dark ? PALETTE.dark : PALETTE.light;
    const font = `font-family="Segoe UI, Arial, sans-serif"`;
    const k = Math.max(1, l.width / THUMB_W, l.height / THUMB_H); // diagram units per thumbnail pixel
    const sw = (px: number): number => Math.round(px * k * 10) / 10; // a line px pixels wide in the thumbnail
    const out: string[] = [];
    out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Math.round(l.width)} ${Math.round(l.height)}" width="${Math.round(l.width)}" height="${Math.round(l.height)}">`);
    out.push(`<rect width="100%" height="100%" fill="${p.page}"/>`);
    l.lanes.forEach((ln, i) => {
        out.push(`<rect x="${ln.x}" y="${ln.y}" width="${ln.w}" height="${ln.h}" fill="${i % 2 ? p.laneB : p.laneA}"/>`);
        out.push(`<text x="${ln.x + 6 * k}" y="${ln.y + 14 * k}" ${font} font-size="${10 * k}" font-weight="600" fill="${p.muted}">${xmlEsc(ln.name)}</text>`);
    });
    for (const e of l.edges) {
        const colour = status && e.state === "taken" ? p.path : p.line;
        const dash = status && e.state === "nt" ? ` stroke-dasharray="${sw(4)} ${sw(3)}"` : "";
        out.push(`<path d="${e.d}" fill="none" stroke="${colour}" stroke-width="${sw(status && e.state === "taken" ? 2 : 1.2)}"${dash}/>`);
    }
    for (const n of l.nodes) {
        const live = status && (n.state === "current" || n.state === "overdue" || n.state === "paused");
        const doneBadge = (bx: number, by: number): string => (status && n.state === "done" ? `<circle cx="${bx}" cy="${by}" r="${Math.max(7, 3 * k)}" fill="${p.done}"/>` : "");
        const stroke = live ? p.current : p.line;
        if (n.kind === "card") {
            const [w, h] = editor ? [TILE, TILE] : [CARD_W, CARD_H];
            out.push(`<rect x="${n.x - w / 2}" y="${n.y - h / 2}" width="${w}" height="${h}" rx="${editor ? 4 : 6}" fill="${p.surface}" stroke="${stroke}" stroke-width="${sw(live ? 2 : 1.2)}"/>`);
            out.push(doneBadge(n.x + w / 2 - 2, n.y - h / 2 + 2));
        } else if (n.kind === "dec" || n.kind === "par" || n.kind === "join") {
            out.push(`<path d="M${n.x} ${n.y - 20} L${n.x + 20} ${n.y} L${n.x} ${n.y + 20} L${n.x - 20} ${n.y} Z" fill="${p.surface}" stroke="${editor ? p.line : p.gate}" stroke-width="${sw(1.4)}"/>`);
            out.push(doneBadge(n.x + 15, n.y - 15));
        } else if (n.kind === "start" || n.kind === "end") {
            const c = editor ? p.muted : n.kind === "start" ? p.start : p.end;
            out.push(`<circle cx="${n.x}" cy="${n.y}" r="17" fill="${p.surface}" stroke="${c}" stroke-width="${sw(n.kind === "end" ? 2.5 : 1.4)}"/>`);
            out.push(doneBadge(n.x + 13, n.y - 13));
        } else {
            out.push(`<circle cx="${n.x}" cy="${n.y}" r="5" fill="${p.surface}" stroke="${p.line}" stroke-width="${sw(1.2)}"/>`);
        }
    }
    out.push("</svg>");
    return out.join("");
}

/** The widget's caption in Structure mode and the page outline. */
export function getCustomCaption(values: WorkflowVisualizerPreviewProps): string {
    const name = (values.workflowName ?? "").trim();
    return name ? `Workflow visualizer [${name}]` : "Workflow visualizer";
}

export function getPreview(values: WorkflowVisualizerPreviewProps, isDarkMode: boolean): PreviewProps {
    try {
        return buildPreview(values, isDarkMode);
    } catch (e) {
        // Studio Pro falls back to a plain box when this throws; say why instead
        return { type: "Text", content: `Workflow visualizer (preview failed: ${e instanceof Error ? e.message : String(e)})` };
    }
}

function buildPreview(values: WorkflowVisualizerPreviewProps, isDarkMode: boolean): PreviewProps {
    const editor = values.modelerStyle === "editor";
    const horizontal = values.modelerDirection === "horizontal";
    const layout = buildModelerLayout(SAMPLE_DEFINITION, sampleRecords(), { horizontal, lanes: values.swimlanes, editor, now: new Date() });
    const name = (values.workflowName ?? "").trim() || "workflow of the context object";
    const settings = [editor ? "Editor" : "Cards", horizontal ? "horizontal" : "vertical", values.swimlanes ? "swimlanes" : "no swimlanes", values.modelerStatus ? "run status" : "no run status"].join(", ");
    // fit the thumbnail box, keeping the diagram's aspect ratio (Studio Pro wants both sizes)
    const scale = Math.min(THUMB_W / layout.width, THUMB_H / layout.height, 1);
    const size = { width: Math.round(layout.width * scale), height: Math.round(layout.height * scale) };
    const ink = isDarkMode ? PALETTE.dark.ink : PALETTE.light.ink;
    const muted = isDarkMode ? PALETTE.dark.muted : PALETTE.light.muted;
    return {
        type: "Container",
        borders: true,
        borderRadius: 4,
        padding: 8,
        children: [
            { type: "Text", content: "Workflow visualizer", bold: true, fontColor: ink },
            { type: "Text", content: `${name} · ${settings}`, fontSize: 8, fontColor: muted },
            // tall vertical diagrams are capped; the image keeps its aspect ratio
            { type: "Image", document: toSvg(layout, editor, values.modelerStatus, isDarkMode), width: size.width, height: size.height }
        ]
    };
}
