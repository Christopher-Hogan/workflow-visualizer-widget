# Workflow Visualizer widget

Mendix pluggable web widget (`icxfactory.workflowvisualizer.WorkflowVisualizer`) that draws a workflow
definition and the live state of an instance. It is the client half of the Workflow Visualizer module
(Marketplace 309764).

## Layout

- `src/`: the pluggable widget (TypeScript/React), built with `@mendix/pluggable-widgets-tools`.
- `java/workflowvisualizer/`: the module's Java code, copied from the Mendix app's `javasource/workflowvisualizer/`
  (generated proxies left out).
  - `actions/JA_ReadWorkflowDefinitions.java`: Java action, called after startup, that reads the workflow
    definitions from the deployed model and stores them as `WorkflowDefinitionSnapshot` objects.
  - `impl/StateRequestHandler.java`: request handler at `/workflowvisualizer/state` that returns a definition plus
    the activity records of the instance the widget is showing.
  - `impl/Json.java`: small JSON helper.

  The app is the source of truth for these files; copy them here when they change.

## Build

```
npm ci
npm run build      # dist/<version>/icxfactory.WorkflowVisualizer.mpk
```

Copy the .mpk into the app's `widgets/` folder and run *App > Synchronize App Directory* in Studio Pro.
The version comes from `package.json`.

History: moved here from `Agent_Auto_Test/.concord/widgets/workflowvisualizer`; the first commit is the source
of the published 1.0.0 (identical to the source map in that package).

## License

Apache License 2.0, see [LICENSE](LICENSE).
