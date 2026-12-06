package workflowvisualizer.impl;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import com.mendix.core.Core;
import com.mendix.logging.ILogNode;
import com.mendix.systemwideinterfaces.core.IContext;
import com.mendix.systemwideinterfaces.core.IMendixIdentifier;
import com.mendix.systemwideinterfaces.core.IMendixObject;
import com.mendix.systemwideinterfaces.core.meta.IMetaAssociation;
import com.mendix.systemwideinterfaces.core.meta.IMetaObject;
import com.mendix.systemwideinterfaces.core.meta.IMetaPrimitive;

/**
 * Each person's outcome on a user task (a multi-user task has one per voter): System.WorkflowActivityUserTaskOutcome,
 * which the platform keeps after the task has ended (the task inbox's own outcome objects are deleted). The workflow
 * Java API has no call for these, so they are read from the System entities; member names are looked up in the
 * runtime metadata (case-insensitively), and when the entities are not there (other Mendix versions) there are simply
 * no votes.
 */
final class Votes {

	private static final ILogNode LOG = Core.getLogger("WorkflowVisualizer");
	private static final String OUTCOME = "System.WorkflowActivityUserTaskOutcome";
	private static final String ACTIVITY = "System.WorkflowActivity";

	/** One vote: who, which outcome, when, and which run of which step it belongs to. */
	static final class Vote {
		String user;
		String outcome;
		long time;
		String activityKey; // the run's ActivityGUID (= WorkflowActivityRecord.getActivityKey)
		String modelGuid; // the step
		long runStart;
		IMendixIdentifier workflow;
	}

	private Votes() {
	}

	/** Workflows per vote query: keeps each XPath short while the set stays one query per batch. */
	private static final int BATCH = 100;

	/** Votes in one workflow run. */
	static List<Vote> ofWorkflow(IContext sys, IMendixIdentifier workflow) {
		return query(sys, java.util.Collections.singletonList(workflow));
	}

	/**
	 * Votes in the given workflow runs only, read in batches of BATCH runs (never all votes of the definition: an app
	 * keeps every vote of every run it ever had).
	 */
	static List<Vote> ofWorkflows(IContext sys, Set<IMendixIdentifier> workflows) {
		List<Vote> out = new ArrayList<>();
		List<IMendixIdentifier> list = new ArrayList<>(workflows);
		for (int i = 0; i < list.size(); i += BATCH) out.addAll(query(sys, list.subList(i, Math.min(list.size(), i + BATCH))));
		out.sort((x, y) -> Long.compare(x.time, y.time));
		return out;
	}

	private static List<Vote> query(IContext sys, List<IMendixIdentifier> workflows) {
		List<Vote> out = new ArrayList<>();
		if (workflows.isEmpty()) return out;
		Set<IMendixIdentifier> only = new HashSet<>(workflows);
		try {
			IMetaObject outcomeMeta = Core.getMetaObject(OUTCOME);
			IMetaObject activityMeta = Core.getMetaObject(ACTIVITY);
			if (outcomeMeta == null || activityMeta == null) return out;
			String toActivity = association(outcomeMeta, OUTCOME + "_WorkflowActivity");
			String toUser = association(outcomeMeta, OUTCOME + "_User");
			String toWorkflow = association(activityMeta, ACTIVITY + "_Workflow");
			if (toActivity == null || toWorkflow == null) return out;
			// ids are numbers from the platform, not user text, so they go into the query as literals
			StringBuilder or = new StringBuilder();
			for (IMendixIdentifier w : workflows) {
				if (or.length() > 0) or.append(" or ");
				or.append(toWorkflow).append(" = ").append(w.toLong());
			}
			List<IMendixObject> votes = Core.createXPathQuery("//" + OUTCOME + "[" + toActivity + "/" + ACTIVITY + "[" + or + "]]").execute(sys);
			if (votes.isEmpty()) return out;

			String outcomeAttr = primitive(outcomeMeta, "Outcome");
			String timeAttr = primitive(outcomeMeta, "Time");
			String keyAttr = primitive(activityMeta, "ActivityGUID");
			String guidAttr = primitive(activityMeta, "ModelGUID");
			String startAttr = primitive(activityMeta, "StartTime");

			Set<IMendixIdentifier> activityIds = new HashSet<>();
			Set<IMendixIdentifier> userIds = new HashSet<>();
			for (IMendixObject v : votes) {
				IMendixIdentifier a = v.getValue(sys, toActivity);
				if (a != null) activityIds.add(a);
				IMendixIdentifier u = toUser == null ? null : v.getValue(sys, toUser);
				if (u != null) userIds.add(u);
			}
			Map<IMendixIdentifier, IMendixObject> activities = byId(sys, activityIds);
			Map<IMendixIdentifier, String> users = new HashMap<>();
			for (IMendixObject u : byId(sys, userIds).values()) users.put(u.getId(), u.getValue(sys, "Name"));

			for (IMendixObject v : votes) {
				IMendixObject a = activities.get((IMendixIdentifier) v.getValue(sys, toActivity));
				if (a == null) continue;
				IMendixIdentifier wf = a.getValue(sys, toWorkflow);
				if (!only.contains(wf)) continue;
				Vote vote = new Vote();
				vote.workflow = wf;
				vote.user = toUser == null ? null : users.get((IMendixIdentifier) v.getValue(sys, toUser));
				vote.outcome = outcomeAttr == null ? null : v.getValue(sys, outcomeAttr);
				vote.time = millis(timeAttr == null ? null : v.getValue(sys, timeAttr));
				vote.activityKey = lower(keyAttr == null ? null : a.getValue(sys, keyAttr));
				vote.modelGuid = lower(guidAttr == null ? null : a.getValue(sys, guidAttr));
				vote.runStart = millis(startAttr == null ? null : a.getValue(sys, startAttr));
				if (vote.modelGuid != null) out.add(vote);
			}
			out.sort((x, y) -> Long.compare(x.time, y.time));
		} catch (Exception e) {
			LOG.warn("Could not read user task votes; they are left out of the answer: " + e.getMessage(), e);
		}
		return out;
	}

	/** Votes per run of a step: keyed by the run's activity key, and by "modelGuid|start" for runs without a key. */
	static Map<String, List<Vote>> byRun(List<Vote> votes) {
		Map<String, List<Vote>> out = new HashMap<>();
		for (Vote v : votes) {
			if (v.activityKey != null) out.computeIfAbsent(v.activityKey, k -> new ArrayList<>()).add(v);
			out.computeIfAbsent(v.modelGuid + "|" + v.runStart, k -> new ArrayList<>()).add(v);
		}
		return out;
	}

	static Map<IMendixIdentifier, IMendixObject> byId(IContext sys, Collection<IMendixIdentifier> ids) throws Exception {
		Map<IMendixIdentifier, IMendixObject> out = new HashMap<>();
		if (ids.isEmpty()) return out;
		List<IMendixIdentifier> list = new ArrayList<>(ids);
		for (int i = 0; i < list.size(); i += 1000) {
			for (IMendixObject o : Core.retrieveIdList(sys, list.subList(i, Math.min(list.size(), i + 1000)))) out.put(o.getId(), o);
		}
		return out;
	}

	static String association(IMetaObject meta, String name) {
		for (IMetaAssociation a : meta.getMetaAssociationsParent()) {
			if (a.getName().equalsIgnoreCase(name)) return a.getName();
		}
		return null;
	}

	static String primitive(IMetaObject meta, String name) {
		for (IMetaPrimitive p : meta.getMetaPrimitives()) {
			if (p.getName().equalsIgnoreCase(name)) return p.getName();
		}
		return null;
	}

	static long millis(Object d) {
		return d instanceof Date ? ((Date) d).getTime() : 0L;
	}

	static String lower(Object s) {
		return s == null ? null : s.toString().toLowerCase();
	}
}
