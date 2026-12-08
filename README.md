# Workflow Visualizer widget

Mendix pluggable web widget (`icxfactory.workflowvisualizer.WorkflowVisualizer`) that draws a workflow
definition and the live state of an instance. It is the client half of the Workflow Visualizer module
(Marketplace 309764).

## Screenshots

1. One case, live: completed steps are checked, the three parallel impact reviews in progress are outlined, and the steps still to come are greyed out. Hover any step for its state and times.

![One case, live: completed steps are checked, the three parallel impact reviews in progress are outlined, and the steps still to come are greyed out. Hover any step for its state and times.](docs/screenshots/01-single-case-live.png)

2. Flow analysis: 200 change orders on one map. Line width shows how often each path was taken; step colour shows the median time in step, from 20 h to 3.9 d.

![Flow analysis: 200 change orders on one map. Line width shows how often each path was taken; step colour shows the median time in step, from 20 h to 3.9 d.](docs/screenshots/02-flow-analysis-heatmap.png)

3. Compare one case with the set: total time, loops, route and the steps that stand out, with slower steps in orange and repeated steps in purple.

![Compare one case with the set: total time, loops, route and the steps that stand out, with slower steps in orange and repeated steps in purple.](docs/screenshots/03-compare-diagram.png)

4. Compare as a list: each step's time strip against the set, with numbered markers for repeat runs and extra time split into extra runs and speed.

![Compare as a list: each step's time strip against the set, with numbered markers for repeat runs and extra time split into extra runs and speed.](docs/screenshots/04-compare-list.png)

5. A boundary timer drawn on its task with its own path, and each person's vote on the multi-user task.

![A boundary timer drawn on its task with its own path, and each person's vote on the multi-user task.](docs/screenshots/05-case-votes-and-timer.png)

6. Event sub-processes appear as cards above the diagram; open one in place to see how it ran for this case.

![Event sub-processes appear as cards above the diagram; open one in place to see how it ran for this case.](docs/screenshots/06-event-sub-process.png)

7. Drill down into a called workflow, with a breadcrumb back to the parent (up to 3 levels).

![Drill down into a called workflow, with a breadcrumb back to the parent (up to 3 levels).](docs/screenshots/07-call-workflow-drilldown.png)

8. Editor style, horizontal, like the Studio Pro workflow editor: the path taken is solid, branches not taken are dashed, and the timer that fired has its own path.

![Editor style, horizontal, like the Studio Pro workflow editor: the path taken is solid, branches not taken are dashed, and the timer that fired has its own path.](docs/screenshots/08-single-case-editor-style.png)

9. In Studio Pro: drop the widget on a page and it shows a sample process in Design mode. Every option is in the Properties pane.

![In Studio Pro: drop the widget on a page and it shows a sample process in Design mode. Every option is in the Properties pane.](docs/screenshots/09-designer-page-editor.png)

10. Point the widget at a case, a list of cases, or both. Mode picks single case, flow analysis or compare, or Auto decides from what is set.

![Point the widget at a case, a list of cases, or both. Mode picks single case, flow analysis or compare, or Auto decides from what is set.](docs/screenshots/10-designer-properties.png)
## Layout

- `src/`: the pluggable widget (TypeScript/React), built with `@mendix/pluggable-widgets-tools`.
- `java/workflowvisualizer/`: the module's Java code, copied from the Mendix app's `javasource/workflowvisualizer/`
  (generated proxies left out).
  - `actions/JA_ReadWorkflowDefinitions.java`: Java action, called after startup, that reads the workflow
    definitions from the deployed model and stores them as `WorkflowDefinitionSnapshot` objects.
  - `impl/StateRequestHandler.java`: request handler at `/workflowvisualizer/state` (GET) that returns a definition
    plus the activity records of the instance the widget is showing, and the workflows it called (drill-down).
  - `impl/FlowAnalysis.java`: `/workflowvisualizer/flow` (POST, JSON body `{ids, workflow, compare?, instance?,
    sameRoute?}`): paths and time in step over a list of cases (Flow analysis), or one case against that
    list (Compare). At most 2,000 objects per request.
  - `impl/Records.java`: a case's activity records, read through the workflow Java API.
  - `impl/Votes.java`: each person's outcome on a user task (`System.WorkflowActivityUserTaskOutcome`).
  - `impl/Scope.java`: per-request user context, for access checks on called workflows.
  - `impl/Json.java`: small JSON helper.

  The app is the source of truth for these files; copy them here when they change.

## Access and personal data

Both handlers follow the app's entity access for the current session (including anonymous users, if the app allows
them). They answer only for objects that session can read: each id is retrieved with the user's own context, ids it
cannot read are counted as `noAccess` and left out, and a called workflow is shown only when the user can read its
own context object. Workflow records are then read in a system context.

The answers include who completed each step and how each person voted on multi-user tasks, to any user who can
read the case. Limit who can open the pages and read the cases if names should stay private.

## Build

```
npm ci
npm run build      # dist/<version>/icxfactory.WorkflowVisualizer.mpk
```

Copy the .mpk into the app's `widgets/` folder and run *App > Synchronize App Directory* in Studio Pro.
The version comes from `package.json`.

## Spacing

The widget adds no padding of its own, so it fits inside cards, tabs and panes. To keep it off the page edges,
give it room on the page, for example *Class* `spacing-inner-large` on the widget or a container around it (Atlas).

## Upgrading from 1.0

- *Accent colour* is now an expression (so it can come from a settings object). A colour set in 1.0 as `#00cccc`
  must be entered as `'#00cccc'` (with quotes) after the upgrade.
- *Workflow context* is now optional: a widget can take a case list instead (Flow analysis), or both (Compare).
- The module's Java changed too: update the module from the Marketplace, or copy `java/workflowvisualizer/` into the
  app's `javasource/workflowvisualizer/` (new files: `impl/FlowAnalysis.java`, `impl/Votes.java`, `impl/Scope.java`),
  then restart the app. Flow analysis and Compare need the new Java (`/workflowvisualizer/flow`).

History: moved here from `Agent_Auto_Test/.concord/widgets/workflowvisualizer`; the first commit is the source
of the published 1.0.0 (identical to the source map in that package).

## License

Apache License 2.0, see [LICENSE](LICENSE).

The toolbar icons are [Lucide](https://lucide.dev) outlines (ISC License, some derived from Feather, MIT); see
[THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt). The same notices are kept as a comment in the built widget
JavaScript, so they ship inside the .mpk.
