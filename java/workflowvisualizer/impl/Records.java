package workflowvisualizer.impl;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import com.mendix.workflows.WorkflowActivityRecord;

/**
 * Activity records for flow analysis, as plain values read through the workflow Java API (once per case).
 */
final class Records {


	/** One run of one step. */
	static final class Rec {
		String guid; // the step (model GUID), lower case
		String state;
		long start; // 0 = unknown
		Long end;
		String outcome;
		String actor;
	}

	private Records() {
	}

	static Rec of(WorkflowActivityRecord r) {
		Rec x = new Rec();
		x.guid = r.getModelGUID() == null ? null : r.getModelGUID().toString().toLowerCase();
		x.state = StateRequestHandler.enumKey(r.getState());
		x.start = r.getStartTime() == null ? 0L : r.getStartTime().getTime();
		x.end = r.getEndTime().isPresent() ? r.getEndTime().get().getTime() : null;
		x.outcome = r.getOutcome().orElse(null);
		x.actor = r.getActor().isPresent() ? r.getActor().get().getName() : null;
		return x;
	}

	/** Through the Java API: one read per workflow. */
	static Map<StateRequestHandler.Instance, List<Rec>> viaApi(Collection<StateRequestHandler.Instance> cases) {
		Map<StateRequestHandler.Instance, List<Rec>> out = new HashMap<>();
		for (StateRequestHandler.Instance in : cases) {
			List<Rec> list = new ArrayList<>();
			for (WorkflowActivityRecord r : in.records()) {
				Rec x = of(r);
				if (x.guid != null) list.add(x);
			}
			out.put(in, list);
		}
		return out;
	}
}
