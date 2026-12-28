/**
 * DeepSeek V4 writes tool calls in a markup of its own, DSML, which the server turns into ordinary
 * tool calls. When that fails (a self-hosted server without DeepSeek's parser, a proxy, long context,
 * or a call written inside the reasoning), the agent gets the markup as text and the task stops.
 * This reads it back, following vLLM's DeepSeek V4 parser tests (see
 * docs/investigacion/deepseek-agente.md):
 *
 *   <｜DSML｜tool_calls>
 *   <｜DSML｜invoke name="bash">
 *   <｜DSML｜parameter name="command" string="true">ls > out.txt</｜DSML｜parameter>
 *   </｜DSML｜invoke>
 *   </｜DSML｜tool_calls>
 *
 * - The wrapper is optional: at long context the model leaves out the opening <｜DSML｜tool_calls>
 *   (vLLM #48931), and V3.2 named it function_calls. Calls are found by their invoke.
 * - `string="true"` is text as written; otherwise the value is JSON (a number, a list...).
 * - A value runs to its own closing tag, so a `>` inside it (a shell redirect) does not end it.
 * - An invoke without its closing tag, or with a parameter cut short, is not a call: nothing runs
 *   from half a call. The caller asks the model to repeat it.
 *
 * The markers use the full-width bar (｜, U+FF5C), as DeepSeek writes them; the ASCII bar is
 * accepted too, since some proxies normalize it.
 */

export type DsmlToolCall = { name: string; arguments: string };
export type DsmlParse =
  | { status: "none" }
  | { status: "calls"; calls: DsmlToolCall[]; text: string }
  | { status: "incomplete"; text: string };

const BAR = "[｜|]";
const MARK = `<${BAR}DSML${BAR}`;
const CLOSE = `</${BAR}DSML${BAR}`;
const INVOKE = new RegExp(`${MARK}invoke\\s+name="([^"]+)"\\s*>([\\s\\S]*?)${CLOSE}invoke>`, "g");
const PARAMETER = new RegExp(
  `${MARK}parameter\\s+name="([^"]+)"(?:\\s+string="(true|false)")?\\s*>([\\s\\S]*?)${CLOSE}parameter>`,
  "g"
);
const ANY_MARK = new RegExp(`</?${BAR}DSML${BAR}`);
const WRAPPER = new RegExp(`</?${BAR}DSML${BAR}(?:tool_calls|function_calls)>\\s*`, "g");
const TOOL_NAME = /^[A-Za-z0-9_.:-]{1,64}$/;

/** The tool calls written as DSML in `text`, and the text without them. */
export function parseDsmlToolCalls(text: string): DsmlParse {
  if (!ANY_MARK.test(text)) return { status: "none" };
  const calls: DsmlToolCall[] = [];
  let incomplete = false;
  const remaining = text.replace(INVOKE, (_whole, name: string, body: string) => {
    if (!TOOL_NAME.test(name)) {
      incomplete = true;
      return "";
    }
    const args: Record<string, unknown> = {};
    const leftover = body.replace(PARAMETER, (_param, key: string, isString: string | undefined, value: string) => {
      if (isString === "true") {
        args[key] = value;
      } else {
        try {
          args[key] = JSON.parse(value);
        } catch {
          args[key] = value;
        }
      }
      return "";
    });
    // Markup left inside the invoke means a parameter was cut short.
    if (ANY_MARK.test(leftover)) incomplete = true;
    calls.push({ name, arguments: JSON.stringify(args) });
    return "";
  });
  const cleaned = remaining.replace(WRAPPER, "");
  // An invoke with no closing tag, or any other markup left over, is half a call.
  if (incomplete || ANY_MARK.test(cleaned))
    return { status: "incomplete", text: cleaned.replace(new RegExp(`${MARK}[\\s\\S]*$`), "").trim() };
  if (calls.length === 0) return { status: "none" };
  return { status: "calls", calls, text: cleaned.trim() };
}
