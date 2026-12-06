package workflowvisualizer.impl;

import com.mendix.core.Core;
import com.mendix.systemwideinterfaces.core.IContext;
import com.mendix.systemwideinterfaces.core.IMendixObject;
import com.mendix.workflows.Workflow;

/**
 * Per-request state for /state and /flow: the requesting user's context, for access checks deeper in the answer.
 */
final class Scope {

	private static final ThreadLocal<IContext> USER = new ThreadLocal<>();

	private Scope() {
	}

	static void begin(IContext user) {
		USER.set(user);
	}

	static void end() {
		USER.remove();
	}

	/**
	 * Can the requesting user read this (called) workflow's own context object? Read access to the parent case alone
	 * does not open a called workflow, which may run on another entity with its own access rules.
	 */
	static boolean canRead(Workflow wf) {
		IContext user = USER.get();
		if (user == null || wf == null) return false;
		try {
			IMendixObject ctx = wf.getWorkflowContext();
			return ctx != null && Core.retrieveId(user, ctx.getId()) != null;
		} catch (Exception e) {
			return false;
		}
	}
}
