/**
 * This file was generated from WorkflowVisualizer.xml
 * WARNING: All changes made to this file will be overwritten
 * @author Mendix Widgets Framework Team
 */
import { ActionValue, DynamicValue, ListValue, ObjectItem } from "mendix";
import { CSSProperties } from "react";

export type ModeEnum = "auto" | "single" | "flow" | "compare";

export type ModelerStyleEnum = "cards" | "editor";

export type ModelerDirectionEnum = "vertical" | "horizontal";

export type BranchLabelsEnum = "caption" | "key";

export type InitialZoomEnum = "fit" | "actual";

export type FocusCurrentEnum = "off" | "onLoad";

export type ColorSchemeEnum = "app" | "appStatus" | "siemens";

export type FlowCountEnum = "passes" | "cases";

export type CompareBandEnum = "mid" | "wide";

export type HeatStatEnum = "median" | "mean";

export type HeatThresholdUnitEnum = "minutes" | "hours" | "days";

export interface WorkflowVisualizerContainerProps {
    name: string;
    class: string;
    style?: CSSProperties;
    tabIndex?: number;
    context?: DynamicValue<ObjectItem>;
    workflowName: string;
    cases?: ListValue;
    mode: ModeEnum;
    modelerStyle: ModelerStyleEnum;
    modelerDirection: ModelerDirectionEnum;
    branchLabels: BranchLabelsEnum;
    modelerStatus: boolean;
    showViewToggle: boolean;
    swimlanes: boolean;
    showLaneToggle: boolean;
    initialZoom: InitialZoomEnum;
    focusCurrent: FocusCurrentEnum;
    colorScheme: ColorSchemeEnum;
    accentColor?: DynamicValue<string>;
    pathColor?: DynamicValue<string>;
    heatLowColor?: DynamicValue<string>;
    heatHighColor?: DynamicValue<string>;
    flowCount: FlowCountEnum;
    userColours: boolean;
    compareBand: CompareBandEnum;
    heatStat: HeatStatEnum;
    heatThresholdValue: number;
    heatThresholdUnit: HeatThresholdUnitEnum;
    closeAction?: ActionValue;
    refreshInterval: number;
}

export interface WorkflowVisualizerPreviewProps {
    /**
     * @deprecated Deprecated since version 9.18.0. Please use class property instead.
     */
    className: string;
    class: string;
    style: string;
    styleObject?: CSSProperties;
    readOnly: boolean;
    renderMode: "design" | "xray" | "structure";
    translate: (text: string) => string;
    context: {} | { caption: string } | { type: string } | null;
    workflowName: string;
    cases: {} | { caption: string } | { type: string } | null;
    mode: ModeEnum;
    modelerStyle: ModelerStyleEnum;
    modelerDirection: ModelerDirectionEnum;
    branchLabels: BranchLabelsEnum;
    modelerStatus: boolean;
    showViewToggle: boolean;
    swimlanes: boolean;
    showLaneToggle: boolean;
    initialZoom: InitialZoomEnum;
    focusCurrent: FocusCurrentEnum;
    colorScheme: ColorSchemeEnum;
    accentColor: string;
    pathColor: string;
    heatLowColor: string;
    heatHighColor: string;
    flowCount: FlowCountEnum;
    userColours: boolean;
    compareBand: CompareBandEnum;
    heatStat: HeatStatEnum;
    heatThresholdValue: number | null;
    heatThresholdUnit: HeatThresholdUnitEnum;
    closeAction: {} | null;
    refreshInterval: number | null;
}
