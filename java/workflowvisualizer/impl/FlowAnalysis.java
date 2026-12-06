package workflowvisualizer.impl;

import static workflowvisualizer.impl.Json.esc;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Set;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import com.mendix.core.Core;
import com.mendix.logging.ILogNode;
import com.mendix.m2ee.api.IMxRuntimeRequest;
import com.mendix.m2ee.api.IMxRuntimeResponse;
import com.mendix.systemwideinterfaces.core.IContext;
import com.mendix.systemwideinterfaces.core.IMendixIdentifier;
import com.mendix.systemwideinterfaces.core.IMendixObject;
import com.mendix.systemwideinterfaces.core.ISession;
import com.mendix.workflows.Workflow;
import com.mendix.workflows.WorkflowActivityRecord;
import com.mendix.workflows.WorkflowRecord;

/**
 * POST {app}/workflowvisualizer/flow   body: {"ids":["123","456",...],"workflow":"Module.Name"}
 *
 * Flow analysis over a set of context objects (the widget's "Cases for flow analysis" list):
 * 1. Each object is retrieved in the caller's own context, so only objects the user may read count.
 * 2. Every workflow instance of those objects that runs the analysed definition is one case. The definition is the
 *    workflow parameter when given, else the one most of the instances run.
 * 3. Returns the definition, the cases grouped by identical path ("patterns": per step its latest state, how often
 *    it ran and the outcome of every completed run; the widget turns a pattern into lines with its own layout code),
 *    and per step summed figures: completions, median and mean time in step, completions per user and per outcome.
 * Activity records only; nothing is stored.
 */
final class FlowAnalysis {

	private static final ILogNode LOG = Core.getLogger("WorkflowVisualizer");
	/** Most context objects one request analyses; the answer says when the list was cut. */
	static final int MAX_OBJECTS = 2000;
	private static final int MAX_BODY = 64 * 1024 + MAX_OBJECTS * 24;
	private static final Pattern ID = Pattern.compile("\"(\\d{1,19})\"|(?<![\\w.])(\\d{1,19})(?![\\w.])");
	private static final Pattern IDS = Pattern.compile("\"ids\"\\s*:\\s*\\[([^\\]]*)\\]");
	private static final Pattern WORKFLOW = Pattern.compile("\"workflow\"\\s*:\\s*\"([A-Za-z0-9_.]*)\"");
	/** Compare mode: the case (context object) compared to the set, its instance, and whether to keep only cases on its route. */
	private static final Pattern COMPARE = Pattern.compile("\"compare\"\\s*:\\s*\"?(\\d{1,19})");
	private static final Pattern INSTANCE = Pattern.compile("\"instance\"\\s*:\\s*\"?(\\d{1,19})");
	private static final Pattern SAME_ROUTE = Pattern.compile("\"sameRoute\"\\s*:\\s*true");
	/** Points sent for a distribution (sorted values or evenly spaced quantiles). */
	private static final int SAMPLE = 101;

	private FlowAnalysis() {
	}

	static void handle(IMxRuntimeRequest request, IMxRuntimeResponse response, ISession session) throws Exception {
		String body = readBody(request.getInputStream());
		if (body == null) {
			StateRequestHandler.send(response, 413, "{\"error\":\"request too large\"}");
			return;
		}
		List<IMendixIdentifier> ids = new ArrayList<>();
		boolean truncated = false;
		Matcher list = IDS.matcher(body);
		if (list.find()) {
			Matcher m = ID.matcher(list.group(1));
			while (m.find()) {
				if (ids.size() >= MAX_OBJECTS) {
					truncated = true;
					break;
				}
				long id;
				try {
					id = Long.parseLong(m.group(1) != null ? m.group(1) : m.group(2));
				} catch (NumberFormatException e) {
					StateRequestHandler.send(response, 400, "{\"error\":\"bad id\"}");
					return;
				}
				ids.add(Core.createMendixIdentifier(id));
			}
		}
		if (ids.isEmpty()) {
			StateRequestHandler.send(response, 400, "{\"error\":\"POST a JSON body with ids\"}");
			return;
		}
		Matcher wm = WORKFLOW.matcher(body);
		String workflowName = wm.find() && !wm.group(1).isEmpty() ? wm.group(1) : null;
		Matcher cm = COMPARE.matcher(body);
		String compareId = cm.find() ? cm.group(1) : null;
		Matcher im = INSTANCE.matcher(body);
		String compareInstance = im.find() ? im.group(1) : null;
		boolean sameRoute = SAME_ROUTE.matcher(body).find();
		Long compareLong = null;
		if (compareId != null) {
			try {
				compareLong = Long.parseLong(compareId);
			} catch (NumberFormatException e) {
				StateRequestHandler.send(response, 400, "{\"error\":\"bad compare id\"}");
				return;
			}
		}

		long t0 = System.currentTimeMillis();
		try {
			// 1. Authorise: only the objects the user can read (retrieved with the user's own context).
			IContext userCtx = session.createContext();
			Scope.begin(userCtx);
			List<IMendixObject> objects = ids.isEmpty() ? Collections.emptyList() : Core.retrieveIdList(userCtx, ids);
			int noAccess = ids.size() - objects.size();

			// 2. The instances of the analysed definition.
			IContext sys = Core.createSystemContext();
			workflowName = StateRequestHandler.currentName(sys, workflowName);

			// compare mode: resolve the compared case first (with the user's own access check), so the set is analysed
			// against the definition of the workflow being compared, not the one most cases in the list happen to run
			StateRequestHandler.Instance target = null;
			if (compareLong != null) {
				List<IMendixObject> mine = Core.retrieveIdList(userCtx, Collections.singletonList(Core.createMendixIdentifier(compareLong)));
				if (!mine.isEmpty()) {
					List<StateRequestHandler.Instance> theirs = StateRequestHandler.listInstances(sys, mine.get(0), workflowName, compareInstance);
					if (!theirs.isEmpty()) target = theirs.get(0);
				}
				if (target != null && (workflowName == null || workflowName.isEmpty()) && target.definitionName != null) workflowName = target.definitionName;
			}
			List<StateRequestHandler.Instance> all = new ArrayList<>();
			Map<String, IMendixObject> contextOfDefinition = new HashMap<>();
			Map<String, Integer> perDefinition = new HashMap<>();
			for (IMendixObject o : objects) {
				// compare mode: the compared case is never part of the set it is compared to
				if (compareId != null && compareId.equals(String.valueOf(o.getId().toLong()))) continue;
				for (StateRequestHandler.Instance in : StateRequestHandler.listInstances(sys, o, workflowName, null)) {
					if (target != null && target.id.equals(in.id)) continue; // the same run reached through another object
					all.add(in);
					String d = in.definitionName == null ? "" : in.definitionName;
					perDefinition.merge(d, 1, Integer::sum);
					contextOfDefinition.putIfAbsent(d, o);
				}
			}
			String definitionName = workflowName;
			if (definitionName == null || definitionName.isEmpty()) {
				definitionName = perDefinition.entrySet().stream().max(Map.Entry.comparingByValue()).map(Map.Entry::getKey).orElse(null);
			}
			IMendixObject sample = definitionName == null ? null : contextOfDefinition.get(definitionName);
			if (sample == null && !objects.isEmpty()) sample = objects.get(0);
			String definitionJson = sample == null ? null : StateRequestHandler.findDefinition(sys, definitionName, sample);
			if (definitionJson == null) {
				StateRequestHandler.send(response, 404, "{\"error\":\"no workflow definition for these objects\"}");
				return;
			}

			// 3. Patterns and per-step figures, for the cases of the analysed definition and for the workflows they call.
			List<StateRequestHandler.Instance> cases = new ArrayList<>();
			for (StateRequestHandler.Instance in : all) {
				if (definitionName != null && definitionName.equals(in.definitionName == null ? "" : in.definitionName)) cases.add(in);
			}
			// every case's activity records, read once through the workflow API (a bulk XPath read of
			// System.WorkflowActivity was tried and dropped: slower on 300 cases, and its State values and outcomes differ)
			Map<StateRequestHandler.Instance, List<Records.Rec>> recs = Records.viaApi(cases);
			StringBuilder sb = new StringBuilder(definitionJson.length() + 4096);
			String compareJson = null;
			if (compareId != null) {
				// the compared case's route (the set of steps it ran)
				int all2 = cases.size();
				int same = 0;
				if (target != null) {
					String route = routeOf(Records.viaApi(Collections.singletonList(target)).get(target));
					List<StateRequestHandler.Instance> onRoute = new ArrayList<>();
					for (StateRequestHandler.Instance in : cases) {
						if (route.equals(routeOf(recs.get(in)))) onRoute.add(in);
					}
					same = onRoute.size();
					if (sameRoute) cases = onRoute;
				}
				compareJson = "{\"found\":" + (target != null) + ",\"allCases\":" + all2 + ",\"routeCases\":" + same + ",\"sameRoute\":" + sameRoute + "}";
			}
			appendAnalysis(sb, sys, definitionJson, cases, recs, objects.size(), noAccess, truncated, 0);
			sb.setLength(sb.length() - 1);
			if (compareJson != null) sb.append(",\"compare\":").append(compareJson);
			sb.append('}');
			if (LOG.isDebugEnabled()) LOG.debug("Flow analysis of " + cases.size() + " cases: " + (System.currentTimeMillis() - t0) + " ms");
			StateRequestHandler.send(response, 200, sb.toString());
		} catch (Exception e) {
			LOG.warn("Workflow flow analysis failed for " + ids.size() + " objects: " + e.getMessage(), e);
			StateRequestHandler.send(response, 500, "{\"error\":\"could not analyse the workflows\"}");
		}
	}

	/**
	 * {definition, cases, objects, noAccess, truncated, maxObjects, caseStates, patterns, stats, subFlows}. subFlows: the same
	 * analysis over the runs that each Call workflow step started in these cases (keyed by the activity id), for the
	 * widget's drill-down; a called workflow that never ran in these cases is left out.
	 */
	private static void appendAnalysis(StringBuilder sb, IContext sys, String definitionJson, List<StateRequestHandler.Instance> cases, Map<StateRequestHandler.Instance, List<Records.Rec>> recs, int objects, int noAccess, boolean truncated, int depth) throws Exception {
		Map<String, int[]> patterns = new LinkedHashMap<>(); // signature (= the path as JSON) -> [count]
		Map<String, StepStats> stats = new LinkedHashMap<>();
		Map<String, Integer> caseStates = new HashMap<>();
		List<Long> totals = new ArrayList<>(); // completed cases: start to end
		List<Long> extraRuns = new ArrayList<>(); // per case: repeats of its most-repeated step (loops, jumps, retries)
		for (StateRequestHandler.Instance in : cases) {
			caseStates.merge(in.state, 1, Integer::sum);
			List<Records.Rec> mine = recs.get(in);
			if (mine == null) mine = Records.viaApi(Collections.singletonList(in)).get(in);
			patterns.computeIfAbsent(addCase(mine, stats), k -> new int[1])[0]++;
			if (in.end != null && in.start > 0) totals.add(Math.max(0L, in.end - in.start));
			extraRuns.add((long) extraRunsOf(mine));
		}
		// each person's outcomes on the user tasks (one query for all cases)
		if (!cases.isEmpty()) {
			Set<IMendixIdentifier> runs = new HashSet<>();
			for (StateRequestHandler.Instance in : cases) runs.add(in.wf.getMendixObject().getId());
			for (Votes.Vote v : Votes.ofWorkflows(sys, runs)) {
				if (v.user == null || v.outcome == null) continue;
				stats.computeIfAbsent(v.modelGuid, k -> new StepStats()).votes.computeIfAbsent(v.user, k -> new HashMap<>()).merge(v.outcome, 1, Integer::sum);
			}
		}
		sb.append("{\"definition\":").append(definitionJson);
		sb.append(",\"cases\":").append(cases.size());
		sb.append(",\"objects\":").append(objects);
		sb.append(",\"noAccess\":").append(noAccess);
		sb.append(",\"truncated\":").append(truncated);
		sb.append(",\"maxObjects\":").append(MAX_OBJECTS);
		sb.append(",\"caseStates\":");
		appendCounts(sb, caseStates);
		sb.append(",\"totals\":");
		appendSample(sb, totals);
		sb.append(",\"extraRuns\":");
		appendSample(sb, extraRuns);
		sb.append(",\"patterns\":[");
		boolean first = true;
		for (Map.Entry<String, int[]> e : patterns.entrySet()) {
			if (!first) sb.append(',');
			first = false;
			sb.append("{\"n\":").append(e.getValue()[0]).append(",\"steps\":").append(e.getKey()).append('}');
		}
		sb.append("],\"stats\":{");
		first = true;
		for (Map.Entry<String, StepStats> e : stats.entrySet()) {
			if (!first) sb.append(',');
			first = false;
			sb.append('"').append(esc(e.getKey())).append("\":");
			e.getValue().append(sb);
		}
		sb.append('}');
		if (depth < StateRequestHandler.MAX_SUB_DEPTH) {
			boolean any = false;
			for (String[] call : StateRequestHandler.callActivities(definitionJson)) {
				List<StateRequestHandler.Instance> runs = new ArrayList<>();
				for (StateRequestHandler.Instance in : cases) {
					for (WorkflowActivityRecord r : in.records()) {
						if (r.getModelGUID() == null || !call[0].equals(r.getModelGUID().toString().toLowerCase())) continue;
						WorkflowRecord run = StateRequestHandler.subWorkflowOf(r);
						Workflow live = run == null ? null : run.getWorkflow();
						if (live == null || !Scope.canRead(live)) continue; // only called workflows the user can read
						StateRequestHandler.Instance sub = new StateRequestHandler.Instance();
						sub.wf = live;
						sub.state = StateRequestHandler.enumKey(run.getState());
						sub.definitionName = call[1];
						runs.add(sub);
					}
				}
				if (runs.isEmpty()) continue;
				String childJson = StateRequestHandler.definitionByName(sys, call[1]);
				if (childJson == null) continue;
				sb.append(any ? "," : ",\"subFlows\":{");
				any = true;
				sb.append('"').append(call[0]).append("\":");
				appendAnalysis(sb, sys, childJson, runs, Records.viaApi(runs), runs.size(), 0, false, depth + 1);
			}
			if (any) sb.append('}');
		}
		sb.append('}');
	}

	/** One step's runs within one case. */
	private static final class Runs {
		String state;
		long lastStart = Long.MIN_VALUE;
		int visits;
		/** runs that completed (an aborted or failed run that was retried does not count as a pass) */
		int completed;
		List<String> outcomes = new ArrayList<>();
	}

	/**
	 * Adds the case's completed runs to the per-step figures and returns its path as JSON, which is also the
	 * signature that groups identical cases: [[modelGuid, latest state, runs, [outcomes of completed runs]], ...].
	 */
	private static String addCase(List<Records.Rec> list, Map<String, StepStats> stats) {
		List<Records.Rec> records = new ArrayList<>(list);
		records.sort(Comparator.comparingLong(r -> r.start));
		Map<String, Runs> steps = new HashMap<>();
		for (Records.Rec r : records) {
			if (r.guid == null) continue;
			String guid = r.guid;
			Runs runs = steps.computeIfAbsent(guid, k -> new Runs());
			String state = r.state;
			long start = r.start;
			runs.visits++;
			if (start >= runs.lastStart) {
				runs.lastStart = start;
				runs.state = state;
			}
			if (!"Completed".equals(state)) continue;
			runs.completed++;
			String outcome = r.outcome;
			if (outcome != null) runs.outcomes.add(outcome);
			StepStats s = stats.computeIfAbsent(guid, k -> new StepStats());
			s.completions++;
			if (r.start > 0 && r.end != null) {
				s.durations.add(Math.max(0L, r.end - start));
			}
			if (r.actor != null) s.users.merge(r.actor, 1, Integer::sum);
			if (outcome != null) s.outcomes.merge(outcome, 1, Integer::sum);
		}
		for (Map.Entry<String, Runs> e : steps.entrySet()) stats.computeIfAbsent(e.getKey(), k -> new StepStats()).runsPerCase.add((long) e.getValue().visits);
		List<String> guids = new ArrayList<>(steps.keySet());
		Collections.sort(guids);
		StringBuilder sb = new StringBuilder(guids.size() * 64);
		sb.append('[');
		for (int i = 0; i < guids.size(); i++) {
			Runs runs = steps.get(guids.get(i));
			if (i > 0) sb.append(',');
			sb.append("[\"").append(guids.get(i)).append("\",\"").append(esc(runs.state)).append("\",").append(runs.visits).append(",[");
			for (int j = 0; j < runs.outcomes.size(); j++) {
				if (j > 0) sb.append(',');
				sb.append('"').append(esc(runs.outcomes.get(j))).append('"');
			}
			sb.append("],").append(runs.completed).append(']');
		}
		return sb.append(']').toString();
	}

	/** Summed figures of one step over all cases. */
	private static final class StepStats {
		int completions;
		List<Long> durations = new ArrayList<>();
		Map<String, Integer> users = new HashMap<>();
		Map<String, Integer> outcomes = new HashMap<>();
		/** user -> outcome -> how often that person chose it */
		Map<String, Map<String, Integer>> votes = new HashMap<>();
		/** per case that reached the step: how often it ran there */
		List<Long> runsPerCase = new ArrayList<>();

		void append(StringBuilder sb) {
			sb.append("{\"completions\":").append(completions);
			if (!durations.isEmpty()) {
				Collections.sort(durations);
				int n = durations.size();
				long median = n % 2 == 1 ? durations.get(n / 2) : (durations.get(n / 2 - 1) + durations.get(n / 2)) / 2;
				long sum = 0;
				for (long d : durations) sum += d;
				sb.append(",\"timed\":").append(n).append(",\"medianMs\":").append(median).append(",\"meanMs\":").append(sum / n);
				// the spread of one run's time in the step, for compare mode
				sb.append(",\"spreadMs\":");
				appendSample(sb, durations);
			}
			if (!runsPerCase.isEmpty()) {
				Collections.sort(runsPerCase);
				sb.append(",\"reached\":").append(runsPerCase.size()).append(",\"runsMedian\":").append(runsPerCase.get(runsPerCase.size() / 2));
			}
			sb.append(",\"users\":");
			appendCounts(sb, users);
			sb.append(",\"outcomes\":");
			appendCounts(sb, outcomes);
			if (!votes.isEmpty()) {
				sb.append(",\"votes\":{");
				boolean first = true;
				for (Map.Entry<String, Map<String, Integer>> e : votes.entrySet()) {
					if (!first) sb.append(',');
					first = false;
					sb.append('"').append(esc(e.getKey())).append("\":");
					appendCounts(sb, e.getValue());
				}
				sb.append('}');
			}
			sb.append('}');
		}
	}

	/**
	 * A distribution as at most SAMPLE sorted values: all of them when there are few, else evenly spaced quantiles
	 * (first = minimum, last = maximum). The widget reads medians, bands and percentiles from it.
	 */
	static void appendSample(StringBuilder sb, List<Long> values) {
		List<Long> v = new ArrayList<>(values);
		Collections.sort(v);
		sb.append('[');
		int n = v.size();
		int k = Math.min(n, SAMPLE);
		for (int i = 0; i < k; i++) {
			if (i > 0) sb.append(',');
			int idx = k == n ? i : (int) Math.round((double) i * (n - 1) / (k - 1));
			sb.append(v.get(idx));
		}
		sb.append(']');
	}

	/** The steps a case ran, as one sorted key: cases with the same key took the same route (loops not counted). */
	static String routeOf(List<Records.Rec> recs) {
		java.util.TreeSet<String> guids = new java.util.TreeSet<>();
		if (recs != null) for (Records.Rec r : recs) {
			if (r.guid != null) guids.add(r.guid);
		}
		return String.join(",", guids);
	}

	/** Loops: how often the case repeated its most-repeated step (0 = no step ran twice). */
	static int extraRunsOf(List<Records.Rec> recs) {
		Map<String, Integer> visits = new HashMap<>();
		for (Records.Rec r : recs) {
			if (r.guid != null) visits.merge(r.guid, 1, Integer::sum);
		}
		int most = 0;
		for (int v : visits.values()) most = Math.max(most, v - 1);
		return most;
	}

	private static void appendCounts(StringBuilder sb, Map<String, Integer> counts) {
		sb.append('{');
		boolean first = true;
		for (Map.Entry<String, Integer> e : counts.entrySet()) {
			if (!first) sb.append(',');
			first = false;
			sb.append('"').append(esc(e.getKey())).append("\":").append(e.getValue());
		}
		sb.append('}');
	}

	/** The request body as text, or null when it is larger than any valid request. */
	private static String readBody(InputStream in) throws Exception {
		if (in == null) return "";
		ByteArrayOutputStream out = new ByteArrayOutputStream();
		byte[] buf = new byte[8192];
		int n;
		while ((n = in.read(buf)) > 0) {
			out.write(buf, 0, n);
			if (out.size() > MAX_BODY) return null;
		}
		return out.toString(StandardCharsets.UTF_8.name());
	}
}
