# Workflow Visualizer widget

Mendix pluggable web widget (`icxfactory.workflowvisualizer.WorkflowVisualizer`) that draws a workflow
definition and the live state of an instance. It is the client half of the Workflow Visualizer module
(Marketplace 309764); the Java side (`JA_ReadWorkflowDefinitions`, `StateRequestHandler`) lives in the Mendix app.

## Build

```
npm ci
npm run build      # dist/<version>/icxfactory.WorkflowVisualizer.mpk
```

Copy the .mpk into the app's `widgets/` folder and run *App > Synchronize App Directory* in Studio Pro.
The version comes from `package.json`.

History: moved here from `Agent_Auto_Test/.concord/widgets/workflowvisualizer`; the first commit is the source
of the published 1.0.0 (identical to the source map in that package).
