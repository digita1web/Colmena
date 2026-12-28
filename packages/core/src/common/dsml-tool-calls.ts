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

/**
 * The tool calls written as DSML at the end of `text`, and the text before them.
 *
 * Only a block that ends the text and starts outside a ``` code fence counts, as vLLM expects the
 * calls at the end of the answer: DSML quoted in the middle of an answer, inside a code example, or
 * mentioned in prose is left as text, since running it would let a file or page the model merely
 * quotes run commands. A block cut short at the end is incomplete: nothing runs, and the text is
 * returned unchanged.
 */
export function parseDsmlToolCalls(text: string): DsmlParse {
  const start = trailingBlockStart(text);
  if (start === null) return { status: "none" };
  const before = text.slice(0, start);
  const block = text.slice(start);
  const calls: DsmlToolCall[] = [];
  let incomplete = false;
  const remaining = block.replace(INVOKE, (_whole, name: string, body: string) => {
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
  // Plain text between or after the calls: this is prose about DSML, not a block of calls.
  if (!incomplete && cleaned.replace(new RegExp(`${MARK}[\\s\\S]*$`), "").trim()) return { status: "none" };
  // An invoke with no closing tag, or markup left over, is half a call.
  if (incomplete || ANY_MARK.test(cleaned)) return { status: "incomplete", text };
  if (calls.length === 0) return { status: "none" };
  return { status: "calls", calls, text: before.trim() };
}

/**
 * Where a block of DSML that ends the text begins: the first marker after which only DSML (calls,
 * wrappers, whitespace) follows, outside a ``` fence. Null when there is none.
 */
function trailingBlockStart(text: string): number | null {
  const marker = new RegExp(`</?${BAR}DSML${BAR}`, "g");
  for (let match = marker.exec(text); match; match = marker.exec(text)) {
    const fences = (text.slice(0, match.index).match(/```/g) ?? []).length;
    if (fences % 2 === 1) continue;
    const rest = text.slice(match.index);
    const withoutCalls = rest.replace(INVOKE, "").replace(WRAPPER, "");
    if (!withoutCalls.trim() || isCutShortCall(withoutCalls)) return match.index;
  }
  return null;
}

/**
 * Whether `tail` (what follows the complete calls) is a call cut off at the end of the answer: only
 * DSML tags and whitespace, except the value of a parameter that was being written. Prose that
 * mentions a tag, such as "use <|DSML|invoke name="x"> in the docs", has text outside any value and
 * is not a call.
 */
function isCutShortCall(tail: string): boolean {
  const trimmed = tail.trimStart();
  if (!new RegExp(`^${MARK}`).test(trimmed)) return false;
  const tag = new RegExp(`</?${BAR}DSML${BAR}[^>]*>`, "g");
  const lastParameter = [...trimmed.matchAll(new RegExp(`${MARK}parameter\\s+name="[^"]+"[^>]*>`, "g"))].at(-1);
  const head = lastParameter ? trimmed.slice(0, lastParameter.index! + lastParameter[0].length) : trimmed;
  const value = lastParameter ? trimmed.slice(lastParameter.index! + lastParameter[0].length) : "";
  if (head.replace(tag, "").trim()) return false;
  // The value being written must not hold another tag: a closed parameter would have been parsed.
  return !value.includes("DSML") || !new RegExp(`${CLOSE}parameter>`).test(value);
}
