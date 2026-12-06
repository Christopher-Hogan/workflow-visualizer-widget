package workflowvisualizer.impl;

import static workflowvisualizer.impl.Json.esc;

import java.io.Writer;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import com.mendix.core.Core;
import com.mendix.externalinterface.connector.RequestHandler;
import com.mendix.logging.ILogNode;
import com.mendix.m2ee.api.IMxRuntimeRequest;
import com.mendix.m2ee.api.IMxRuntimeResponse;
import com.mendix.systemwideinterfaces.core.IContext;
import com.mendix.systemwideinterfaces.core.IMendixIdentifier;
import com.mendix.systemwideinterfaces.core.IMendixObject;
import com.mendix.systemwideinterfaces.core.ISession;
import com.mendix.systemwideinterfaces.core.IUser;
import com.mendix.workflows.Workflow;
import com.mendix.workflows.WorkflowActivityRecord;
import com.mendix.workflows.WorkflowRecord;

/**
 * GET {app}/workflowvisualizer/state?context={object guid}[&workflow={Module.WorkflowName}][&instance={workflow id}]
 *
 * Generic data endpoint for the Workflow visualizer widget. Works for any workflow context entity:
 * 1. The caller must have a session and read access to the context object (the user's own security applies).
 * 2. Finds the object's workflows with the public workflow API and shows the requested instance (only when it
 *    belongs to this object), else the running one (else the latest). A System.Workflow as context shows only
 *    that instance: read access to one workflow does not open its siblings.
 * 3. Returns the definition snapshot (only one whose context entity fits the object) plus the live activity
 *    records as JSON, and a summary of every instance (newest MAX_INSTANCES) for the widget's instance selector.
 * When the object has no workflow yet, the definition is chosen by the workflow parameter or by the context entity.
 */
public class StateRequestHandler extends RequestHandler {

	public static final String PATH = "workflowvisualizer/";
	private static final ILogNode LOG = Core.getLogger("WorkflowVisualizer");
	private static final String SNAPSHOT = "WorkflowVisualizer.WorkflowDefinitionSnapshot";
	private static final int MAX_INSTANCES = 20;
	private static boolean registered = false;

	public static synchronized void register() {
		if (!registered) {
			Core.addRequestHandler(PATH, new StateRequestHandler());
			registered = true;
			LOG.info("Registered request handler /" + PATH + "state");
		}
	}

	/** Called after the definition snapshots were (re)read: cached name lookups may be out of date. */
	public static void definitionsChanged() {
		CURRENT_NAMES.clear();
	}

	@Override
	protected void processRequest(IMxRuntimeRequest request, IMxRuntimeResponse response, String path) throws Exception {
		response.addHeader("Cache-Control", "no-store");
		if (!"state".equals(path) && !"flow".equals(path)) {
			send(response, 404, "{\"error\":\"not found\"}");
			return;
		}
		ISession session = getSessionFromRequest(request);
		if (session == null) {
			send(response, 401, "{\"error\":\"not signed in\"}");
			return;
		}
		try {
			if ("flow".equals(path)) {
				FlowAnalysis.handle(request, response, session);
				return;
			}
			handleState(request, response, session);
		} finally {
			Scope.end();
		}
	}

	private void handleState(IMxRuntimeRequest request, IMxRuntimeResponse response, ISession session) throws Exception {
		String guid = request.getParameter("context");
		String workflowName = request.getParameter("workflow");
		if (guid == null || !guid.matches("\\d{1,19}")) {
			send(response, 400, "{\"error\":\"context parameter missing\"}");
			return;
		}

		// 1. Authorise: the user must be able to read the context object.
		IContext userCtx = session.createContext();
		Scope.begin(userCtx);
		IMendixObject contextObject;
		try {
			contextObject = Core.retrieveId(userCtx, Core.createMendixIdentifier(Long.parseLong(guid)));
		} catch (Exception e) {
			contextObject = null;
		}
		if (contextObject == null) {
			send(response, 403, "{\"error\":\"no access to the context object\"}");
			return;
		}

		IContext sys = Core.createSystemContext();
		try {
			// A System.Workflow as context (the module's own Workflow_Process page) shows exactly that instance;
			// its context object supplies the definition.
			String instanceId = request.getParameter("instance");
			String onlyInstance = null;
			if (contextObject.getMetaObject().isSubClassOf("System.Workflow")) {
				Workflow direct = Core.workflows().getWorkflow(sys, contextObject);
				IMendixObject wfContext = direct == null ? null : direct.getWorkflowContext();
				if (wfContext == null) {
					send(response, 404, "{\"error\":\"the workflow has no context object\"}");
					return;
				}
				onlyInstance = String.valueOf(contextObject.getId().toLong());
				instanceId = onlyInstance;
				contextObject = wfContext;
				workflowName = null;
			}

			// 2. Find the object's workflow instances (optionally of one definition) and the one to show.
			workflowName = currentName(sys, workflowName);
			List<Instance> instances = listInstances(sys, contextObject, workflowName, onlyInstance);
			Instance picked = pickInstance(instances, instanceId);
			String definitionName = picked != null ? picked.definitionName : null;
			if (definitionName == null || definitionName.isEmpty()) definitionName = workflowName;

			// 3. Definition snapshot: by name, else the only workflow for this context entity.
			String definitionJson = findDefinition(sys, definitionName, contextObject);
			if (definitionJson == null) {
				send(response, 404, "{\"error\":\"no workflow definition snapshot for " + esc(contextObject.getType()) + "\"}");
				return;
			}

			StringBuilder sb = new StringBuilder(definitionJson.length() + 2048);
			sb.append("{\"definition\":").append(definitionJson);
			sb.append(",\"workflow\":");
			if (picked == null) {
				sb.append("null");
			} else {
				sb.append("{\"id\":\"").append(picked.id).append("\",\"state\":\"").append(esc(picked.state)).append("\"}");
			}
			sb.append(",\"instances\":[");
			for (int i = 0; i < instances.size() && i < MAX_INSTANCES; i++) {
				if (i > 0) sb.append(',');
				appendInstance(sb, instances.get(i));
			}
			// the shown instance is always in the list, even when it is older than the cap
			if (picked != null && instances.indexOf(picked) >= MAX_INSTANCES) {
				sb.append(',');
				appendInstance(sb, picked);
			}
			sb.append(']');
			sb.append(",\"records\":[");
			if (picked != null) {
				Map<String, List<Votes.Vote>> votes = Votes.byRun(Votes.ofWorkflow(sys, picked.wf.getMendixObject().getId()));
				boolean first = true;
				for (WorkflowActivityRecord r : picked.records()) {
					if (!first) sb.append(',');
					first = false;
					appendRecord(sb, r, votes);
				}
			}
			sb.append(']');
			appendSubWorkflows(sb, sys, definitionJson, picked == null ? null : picked.records(), 0);
			sb.append('}');
			send(response, 200, sb.toString());
		} catch (Exception e) {
			LOG.warn("Workflow state request failed for context " + guid + ": " + e.getMessage(), e);
			send(response, 500, "{\"error\":\"could not read workflow state\"}");
		}
	}

	/** One workflow instance of the context object, with what the instance selector shows. */
	static final class Instance {
		Workflow wf;
		String id;
		String state;
		boolean running;
		long start;
		Long end;
		String name;
		String definitionName;
		String definitionTitle;
		List<String> currentSteps = new ArrayList<>();
		private List<WorkflowActivityRecord> records;

		/** The instance's activity records, read once per request. */
		List<WorkflowActivityRecord> records() {
			if (records == null) {
				records = new ArrayList<>();
				for (WorkflowActivityRecord r : wf.getWorkflowActivityRecords()) records.add(r);
			}
			return records;
		}
	}

	/**
	 * The object's instances, running ones first, then newest first (also the default pick order). With
	 * onlyInstance set, just that one.
	 */
	static List<Instance> listInstances(IContext sys, IMendixObject contextObject, String workflowName, String onlyInstance) throws Exception {
		Collection<? extends Workflow> all = Core.workflows().getWorkflows(sys, contextObject);
		Map<IMendixIdentifier, String[]> definitions = new HashMap<>();
		List<Instance> out = new ArrayList<>();
		for (Workflow wf : all) {
			IMendixObject o = wf.getMendixObject();
			String id = String.valueOf(o.getId().toLong());
			if (onlyInstance != null && !onlyInstance.equals(id)) continue;
			String[] def = definitionOf(sys, o, definitions);
			if (workflowName != null && !workflowName.isEmpty() && !workflowName.equals(def[0])) continue;
			Instance in = new Instance();
			in.wf = wf;
			in.id = id;
			in.state = enumKey(wf.state());
			in.running = "InProgress".equals(in.state) || "Paused".equals(in.state) || "Incompatible".equals(in.state) || "Failed".equals(in.state);
			Object start = o.getValue(sys, "StartTime");
			in.start = start instanceof Date ? ((Date) start).getTime() : 0L;
			Object end = o.getValue(sys, "EndTime");
			in.end = end instanceof Date ? ((Date) end).getTime() : null;
			Object name = o.getValue(sys, "Name");
			in.name = name == null ? "" : name.toString();
			in.definitionName = def[0];
			in.definitionTitle = def[1];
			out.add(in);
		}
		out.sort((a, b) -> a.running != b.running ? (a.running ? -1 : 1) : Long.compare(b.start, a.start));
		// The selector shows where each running instance is; only the listed ones need their records read.
		for (int i = 0; i < out.size() && i < MAX_INSTANCES; i++) {
			Instance in = out.get(i);
			if (!in.running) continue;
			for (WorkflowActivityRecord r : in.records()) {
				String s = enumKey(r.getState());
				if (!r.getEndTime().isPresent() && !"Completed".equals(s) && !"Aborted".equals(s) && r.getCaption() != null) in.currentSteps.add(r.getCaption());
			}
		}
		return out;
	}

	/** The requested instance when it belongs to this object, else the default (running first, then newest). */
	private static Instance pickInstance(List<Instance> instances, String instanceId) {
		if (instanceId != null && instanceId.matches("\\d{1,19}")) {
			for (Instance in : instances) {
				if (in.id.equals(instanceId)) return in;
			}
		}
		return instances.isEmpty() ? null : instances.get(0);
	}

	/** [qualified name, title] of the instance's definition, cached per definition object. */
	private static String[] definitionOf(IContext sys, IMendixObject workflow, Map<IMendixIdentifier, String[]> cache) {
		try {
			Object ref = workflow.getValue(sys, "System.Workflow_WorkflowDefinition");
			if (ref instanceof IMendixIdentifier) {
				IMendixIdentifier id = (IMendixIdentifier) ref;
				String[] cached = cache.get(id);
				if (cached != null) return cached;
				IMendixObject def = Core.retrieveId(sys, id);
				Object name = def == null ? null : def.getValue(sys, "Name");
				Object title = def == null ? null : def.getValue(sys, "Title");
				String[] result = { name == null ? null : name.toString(), title == null ? "" : title.toString() };
				cache.put(id, result);
				return result;
			}
		} catch (Exception e) {
			LOG.debug("Could not read workflow definition name: " + e.getMessage());
		}
		return new String[] { null, "" };
	}

	private static void appendInstance(StringBuilder sb, Instance in) {
		sb.append("{\"id\":\"").append(in.id).append('"');
		sb.append(",\"state\":\"").append(esc(in.state)).append('"');
		sb.append(",\"name\":\"").append(esc(in.name)).append('"');
		sb.append(",\"definition\":\"").append(esc(in.definitionName)).append('"');
		sb.append(",\"definitionTitle\":\"").append(esc(in.definitionTitle)).append('"');
		if (in.start > 0) sb.append(",\"start\":").append(in.start);
		if (in.end != null) sb.append(",\"end\":").append(in.end);
		sb.append(",\"currentSteps\":[");
		for (int i = 0; i < in.currentSteps.size(); i++) {
			if (i > 0) sb.append(',');
			sb.append('"').append(esc(in.currentSteps.get(i))).append('"');
		}
		sb.append("]}");
	}

	// ---- definition snapshots ----

	private static final Map<String, String> CURRENT_NAMES = new ConcurrentHashMap<>();
	private static final Set<String> WARNED_RENAMES = ConcurrentHashMap.newKeySet();
	private static final Pattern PERSISTENT_ID = Pattern.compile(",\"id\":\"([0-9a-f-]{36})\"");
	private static final Pattern CONTEXT_ENTITY = Pattern.compile("\"contextEntity\":\"([^\"]+)\"");

	/**
	 * The widget's workflowName is plain text, so Studio Pro does not update it when the workflow is renamed or
	 * moved. The snapshot under the old name is kept, and its id (the workflow's PersistentId, which a rename keeps)
	 * leads to the newest snapshot of the same workflow, i.e. the current name. Snapshots only change when the app
	 * starts, so the answer is cached until definitionsChanged().
	 */
	static String currentName(IContext sys, String workflowName) throws Exception {
		if (workflowName == null || workflowName.isEmpty()) return workflowName;
		String cached = CURRENT_NAMES.get(workflowName);
		if (cached != null) return cached;
		List<IMendixObject> byName = snapshotsNamed(sys, workflowName);
		// the name comes from the request, so only names that have a snapshot are cached (keeps the cache bounded)
		if (byName.isEmpty()) return workflowName;
		String current = workflowName;
		String id = persistentIdOf(json(sys, byName.get(0)));
		IMendixObject newest = id == null ? null : newestOf(sys, allSnapshots(sys), id);
		if (newest != null) current = (String) newest.getValue(sys, "QualifiedName");
		if (current == null) current = workflowName;
		if (!current.equals(workflowName) && WARNED_RENAMES.add(workflowName + ">" + current)) {
			LOG.warn("Widget property workflowName '" + workflowName + "' refers to a workflow that is now called '" + current + "'; update the widget property.");
		}
		CURRENT_NAMES.put(workflowName, current);
		return current;
	}

	/**
	 * The snapshot JSON to draw: the named one when given (and it belongs with this object's entity), else the
	 * current snapshot of the only workflow whose context entity fits the object.
	 */
	static String findDefinition(IContext sys, String qualifiedName, IMendixObject contextObject) throws Exception {
		if (qualifiedName != null && !qualifiedName.isEmpty()) {
			List<IMendixObject> byName = snapshotsNamed(sys, qualifiedName);
			if (!byName.isEmpty()) {
				String json = json(sys, byName.get(0));
				// a caller-supplied name only gives the definition of a workflow this object could run
				if (fits(json, contextObject)) return json;
				LOG.debug("Definition " + qualifiedName + " does not fit context entity " + contextObject.getType());
			}
		}
		// No usable name: the workflows whose context entity fits; old names of a renamed workflow count once.
		Map<String, IMendixObject> newestByWorkflow = new HashMap<>();
		for (IMendixObject s : allSnapshots(sys)) {
			String json = json(sys, s);
			if (!fits(json, contextObject)) continue;
			String id = persistentIdOf(json);
			String key = id == null ? (String) s.getValue(sys, "QualifiedName") : id;
			IMendixObject seen = newestByWorkflow.get(key);
			if (seen == null || readAt(sys, s) > readAt(sys, seen)) newestByWorkflow.put(key, s);
		}
		return newestByWorkflow.size() == 1 ? json(sys, newestByWorkflow.values().iterator().next()) : null;
	}

	/** True when the snapshot's context entity is the object's entity or one of its generalisations. */
	private static boolean fits(String json, IMendixObject contextObject) {
		if (json == null) return false;
		Matcher m = CONTEXT_ENTITY.matcher(json);
		return m.find() && contextObject.getMetaObject().isSubClassOf(m.group(1));
	}

	/** The newest snapshot (by ReadAt) of the workflow with this PersistentId; the first match when none is newer. */
	private static IMendixObject newestOf(IContext sys, List<IMendixObject> snapshots, String persistentId) {
		IMendixObject newest = null;
		for (IMendixObject s : snapshots) {
			if (!persistentId.equals(persistentIdOf(json(sys, s)))) continue;
			if (newest == null || readAt(sys, s) > readAt(sys, newest)) newest = s;
		}
		return newest;
	}

	private static List<IMendixObject> snapshotsNamed(IContext sys, String qualifiedName) throws Exception {
		return Core.createXPathQuery("//" + SNAPSHOT + "[QualifiedName = $qn]").setVariable("qn", qualifiedName).execute(sys);
	}

	private static List<IMendixObject> allSnapshots(IContext sys) throws Exception {
		return Core.createXPathQuery("//" + SNAPSHOT).execute(sys);
	}

	private static String json(IContext sys, IMendixObject snapshot) {
		return (String) snapshot.getValue(sys, "DefinitionJson");
	}

	/** The workflow's own id is the first "id" in the snapshot JSON (right after qualifiedName and title). */
	private static String persistentIdOf(String json) {
		if (json == null) return null;
		Matcher m = PERSISTENT_ID.matcher(json);
		return m.find() ? m.group(1) : null;
	}

	private static long readAt(IContext sys, IMendixObject snapshot) {
		Object d = snapshot.getValue(sys, "ReadAt");
		return d instanceof Date ? ((Date) d).getTime() : 0L;
	}

	// ---- called workflows ----

	/** Call workflow activities in a snapshot: {"id":"<PersistentId>","type":"CallWorkflow",...,"workflow":"<name>"}. */
	private static final Pattern CALL_WORKFLOW = Pattern.compile("\\{\"id\":\"([0-9a-f-]{36})\",\"type\":\"CallWorkflow\"[^{}\\[\\]]*?\"workflow\":\"([^\"]+)\"");
	/** Levels of called workflows below the shown one (also stops a workflow that calls itself). */
	static final int MAX_SUB_DEPTH = 3;

	/** [activity id, called workflow name] of every Call workflow activity in the snapshot. */
	static List<String[]> callActivities(String definitionJson) {
		List<String[]> out = new ArrayList<>();
		if (definitionJson == null) return out;
		Matcher m = CALL_WORKFLOW.matcher(definitionJson);
		while (m.find()) out.add(new String[] { m.group(1), m.group(2) });
		return out;
	}

	/** The snapshot JSON of a called workflow (by its current name), or null. */
	static String definitionByName(IContext sys, String qualifiedName) throws Exception {
		List<IMendixObject> byName = snapshotsNamed(sys, currentName(sys, qualifiedName));
		return byName.isEmpty() ? null : json(sys, byName.get(0));
	}

	/** The sub-workflow run a Call workflow activity record started, or null (other activities, run gone). */
	static WorkflowRecord subWorkflowOf(WorkflowActivityRecord r) {
		try {
			Optional<? extends WorkflowRecord> sub = r.getSubWorkflow();
			return sub == null ? null : sub.orElse(null);
		} catch (RuntimeException | LinkageError e) {
			return null;
		}
	}

	/** The records of a sub-workflow run; empty when the run is gone. */
	static List<WorkflowActivityRecord> recordsOf(WorkflowRecord run) {
		List<WorkflowActivityRecord> out = new ArrayList<>();
		try {
			Workflow live = run.getWorkflow();
			if (live != null) for (WorkflowActivityRecord r : live.getWorkflowActivityRecords()) out.add(r);
		} catch (RuntimeException e) {
			LOG.debug("Could not read sub-workflow records: " + e.getMessage());
		}
		return out;
	}

	/** The latest sub-workflow run that the Call workflow activity with this id started, or null. */
	static WorkflowRecord latestRun(List<WorkflowActivityRecord> records, String activityId) {
		WorkflowRecord run = null;
		long latest = Long.MIN_VALUE;
		if (records == null) return null;
		for (WorkflowActivityRecord r : records) {
			if (r.getModelGUID() == null || !activityId.equals(r.getModelGUID().toString().toLowerCase())) continue;
			long start = r.getStartTime() == null ? 0L : r.getStartTime().getTime();
			if (start < latest) continue;
			WorkflowRecord sub = subWorkflowOf(r);
			if (sub != null) {
				run = sub;
				latest = start;
			}
		}
		return run;
	}

	/**
	 * ,"subWorkflows":{"<Call workflow activity id>":{definition, workflow, records, subWorkflows}} for the widget's
	 * drill-down: the latest run the step started, or only the called workflow's definition when the step has not run.
	 */
	private static void appendSubWorkflows(StringBuilder sb, IContext sys, String definitionJson, List<WorkflowActivityRecord> records, int depth) throws Exception {
		if (depth >= MAX_SUB_DEPTH) return;
		boolean any = false;
		for (String[] call : callActivities(definitionJson)) {
			String childJson = definitionByName(sys, call[1]);
			if (childJson == null) continue;
			WorkflowRecord run = latestRun(records, call[0]);
			// a called workflow's run is shown only when the user can read its own context object
			if (run != null && !Scope.canRead(run.getWorkflow())) run = null;
			sb.append(any ? "," : ",\"subWorkflows\":{");
			any = true;
			sb.append('"').append(call[0]).append("\":{\"definition\":").append(childJson).append(",\"workflow\":");
			List<WorkflowActivityRecord> childRecords = run == null ? null : recordsOf(run);
			Map<String, List<Votes.Vote>> childVotes = null;
			if (run != null) {
				Workflow live = run.getWorkflow();
				if (live != null) childVotes = Votes.byRun(Votes.ofWorkflow(sys, live.getMendixObject().getId()));
			}
			if (run == null) sb.append("null");
			else sb.append("{\"id\":\"").append(esc(run.getWorkflowKey())).append("\",\"state\":\"").append(esc(enumKey(run.getState()))).append("\"}");
			sb.append(",\"records\":[");
			if (childRecords != null) {
				for (int i = 0; i < childRecords.size(); i++) {
					if (i > 0) sb.append(',');
					appendRecord(sb, childRecords.get(i), childVotes);
				}
			}
			sb.append(']');
			appendSubWorkflows(sb, sys, childJson, childRecords, depth + 1);
			sb.append('}');
		}
		if (any) sb.append('}');
	}

	// ---- JSON output ----

	static void appendRecord(StringBuilder sb, WorkflowActivityRecord r, Map<String, List<Votes.Vote>> votes) {
		sb.append('{');
		sb.append("\"modelGuid\":\"").append(r.getModelGUID() == null ? "" : r.getModelGUID().toString().toLowerCase()).append('"');
		sb.append(",\"state\":\"").append(esc(enumKey(r.getState()))).append('"');
		r.getOutcome().ifPresent(o -> opt(sb, "outcome", o));
		if (r.getStartTime() != null) sb.append(",\"start\":").append(r.getStartTime().getTime());
		r.getEndTime().ifPresent(d -> sb.append(",\"end\":").append(d.getTime()));
		r.getTaskDueDate().ifPresent(d -> sb.append(",\"due\":").append(d.getTime()));
		Optional<? extends IUser> actor = r.getActor();
		actor.ifPresent(u -> opt(sb, "actor", u.getName()));
		// B1: the run chain (ActivityKey -> PreviousActivityKey), read by reflection so the module still runs on
		// Mendix versions whose API does not have these methods
		String key = keyOf(r, "getActivityKey");
		opt(sb, "key", key);
		opt(sb, "prev", keyOf(r, "getPreviousActivityKey"));
		// each person's outcome on a user task (several on a multi-user task)
		List<Votes.Vote> mine = null;
		if (votes != null) {
			mine = key == null ? null : votes.get(key);
			if (mine == null && r.getModelGUID() != null && r.getStartTime() != null) {
				mine = votes.get(r.getModelGUID().toString().toLowerCase() + "|" + r.getStartTime().getTime());
			}
		}
		if (mine != null && !mine.isEmpty()) {
			sb.append(",\"votes\":[");
			for (int i = 0; i < mine.size(); i++) {
				Votes.Vote v = mine.get(i);
				if (i > 0) sb.append(',');
				sb.append('{');
				sb.append("\"user\":\"").append(esc(v.user)).append('"');
				opt(sb, "outcome", v.outcome);
				if (v.time > 0) sb.append(",\"time\":").append(v.time);
				sb.append('}');
			}
			sb.append(']');
		}
		sb.append('}');
	}

	private static String keyOf(WorkflowActivityRecord r, String method) {
		try {
			Object v = WorkflowActivityRecord.class.getMethod(method).invoke(r); // the public interface, not the runtime class
			if (v instanceof Optional) v = ((Optional<?>) v).orElse(null);
			return v == null ? null : v.toString().toLowerCase();
		} catch (ReflectiveOperationException | RuntimeException e) {
			return null;
		}
	}

	private static void opt(StringBuilder sb, String key, String value) {
		if (value != null) {
			sb.append(",\"").append(key).append("\":\"").append(esc(value)).append('"');
		}
	}

	static void send(IMxRuntimeResponse response, int status, String body) throws Exception {
		response.setStatus(status);
		response.setContentType("application/json; charset=utf-8");
		Writer w = response.getWriter();
		w.write(body);
		w.flush();
	}

	/** IN_PROGRESS -> InProgress, so states match the System enumeration keys (System.WorkflowActivityRecord.State). */
	static String enumKey(Object state) {
		String raw = String.valueOf(state);
		if (raw.indexOf('_') < 0 && !raw.equals(raw.toUpperCase())) return raw;
		StringBuilder sb = new StringBuilder(raw.length());
		for (String part : raw.toLowerCase().split("_")) {
			if (!part.isEmpty()) sb.append(Character.toUpperCase(part.charAt(0))).append(part.substring(1));
		}
		return sb.toString();
	}
}
