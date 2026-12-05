package workflowvisualizer.impl;

/** The one JSON string escaper shared by the definition reader and the state request handler. */
public final class Json {

	private Json() {
	}

	/** The characters of s escaped for use inside a JSON string (without the quotes); null gives "". */
	public static String esc(String s) {
		if (s == null) return "";
		StringBuilder sb = new StringBuilder(s.length() + 8);
		appendEscaped(sb, s);
		return sb.toString();
	}

	/** Appends s as a quoted JSON string. */
	public static void quote(StringBuilder sb, String s) {
		sb.append('"');
		if (s != null) appendEscaped(sb, s);
		sb.append('"');
	}

	private static void appendEscaped(StringBuilder sb, String s) {
		for (int i = 0; i < s.length(); i++) {
			char c = s.charAt(i);
			switch (c) {
				case '"': sb.append("\\\""); break;
				case '\\': sb.append("\\\\"); break;
				case '\n': sb.append("\\n"); break;
				case '\r': sb.append("\\r"); break;
				case '\t': sb.append("\\t"); break;
				default:
					if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
					else sb.append(c);
			}
		}
	}
}
