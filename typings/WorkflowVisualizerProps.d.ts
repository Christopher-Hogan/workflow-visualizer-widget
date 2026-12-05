/**
 * This file was generated from WorkflowVisualizer.xml
 * WARNING: All changes made to this file will be overwritten
 * @author Mendix Widgets Framework Team
 */
import { ActionValue, DynamicValue, ObjectItem } from "mendix";
import { CSSProperties } from "react";

export type ModelerStyleEnum = "cards" | "editor";

export type ModelerDirectionEnum = "vertical" | "horizontal";

export type InitialZoomEnum = "fit" | "actual";

export type FocusCurrentEnum = "off" | "onLoad";

export type ColorSchemeEnum = "app" | "appStatus" | "siemens";

export interface WorkflowVisualizerContainerProps {
    name: string;
    class: string;
    style?: CSSProperties;
    tabIndex?: number;
    context: DynamicValue<ObjectItem>;
    workflowName: string;
    modelerStyle: ModelerStyleEnum;
    modelerDirection: ModelerDirectionEnum;
    modelerStatus: boolean;
    showViewToggle: boolean;
    swimlanes: boolean;
    showLaneToggle: boolean;
    initialZoom: InitialZoomEnum;
    focusCurrent: FocusCurrentEnum;
    colorScheme: ColorSchemeEnum;
    accentColor: string;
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
    modelerStyle: ModelerStyleEnum;
    modelerDirection: ModelerDirectionEnum;
    modelerStatus: boolean;
    showViewToggle: boolean;
    swimlanes: boolean;
    showLaneToggle: boolean;
    initialZoom: InitialZoomEnum;
    focusCurrent: FocusCurrentEnum;
    colorScheme: ColorSchemeEnum;
    accentColor: string;
    closeAction: {} | null;
    refreshInterval: number | null;
}
