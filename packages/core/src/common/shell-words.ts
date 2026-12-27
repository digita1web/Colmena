/**
 * A strict reader for the small part of shell syntax a read-only command needs: words, quotes,
 * pipelines and lists, and redirections to the terminal or /dev/null. It returns the words as the
 * shell would pass them to each program, quotes removed, so checks see "-delete" whether it was
 * written -delete, '-delete' or "-de""lete".
 *
 * Anything it does not fully understand makes it give up (null), and a command it gives up on is
 * not read-only: subshells beyond a plain ( ... ), groups and function definitions, brace expansion,
 * command and process substitution, $'...', backslashes, variables other than $HOME and $PWD,
 * here-documents, and globs that could expand into an option name.
 */

export type ShellSegment = string[];

const SEPARATORS = ["&&", "||", "|&", ";", "|", "&", "\n"];
const VARIABLES: Readonly<Record<string, string>> = { HOME: "~", PWD: "." };
/** Redirection targets that cannot write a file. */
const HARMLESS_TARGETS = new Set(["/dev/null", "/dev/stderr", "/dev/stdout"]);

/** The segments of a command (each one a program and its words), or null when it cannot be read safely. */
export function parseShellWords(command: string): ShellSegment[] | null {
  if (/\/dev\/(tcp|udp)\//.test(command)) return null;
  const segments: ShellSegment[] = [];
  let words: string[] = [];
  let word = "";
  let inWord = false;
  let globAt = -1;
  let subshells = 0;
  let index = 0;

  const endWord = (): boolean => {
    if (!inWord) return true;
    // An unquoted glob could match a file named like an option (-delete, --output=x): only one under
    // a folder ("src/*.ts", "./*.md"), whose matches start with that folder, is accepted.
    if (globAt !== -1 && !word.slice(0, globAt).includes("/")) return false;
    words.push(word);
    word = "";
    inWord = false;
    globAt = -1;
    return true;
  };
  const endSegment = () => {
    if (words.length > 0) segments.push(words);
    words = [];
  };
  const readVariable = (): string | null => {
    // At "$": only $HOME, $PWD, ${HOME} and ${PWD}.
    const match = /^\$(?:\{(HOME|PWD)\}|(HOME|PWD)(?![A-Za-z0-9_]))/.exec(command.slice(index));
    if (!match) return null;
    index += match[0].length;
    return VARIABLES[(match[1] ?? match[2])!]!;
  };

  while (index < command.length) {
    const char = command[index]!;
    const rest = command.slice(index);
    const separator = rest.startsWith("&>") ? undefined : SEPARATORS.find((candidate) => rest.startsWith(candidate));
    if (separator) {
      if (!endWord()) return null;
      endSegment();
      index += separator.length;
      continue;
    }
    if (char === " " || char === "\t") {
      if (!endWord()) return null;
      index += 1;
      continue;
    }
    if (char === "#" && !inWord) {
      // A comment runs to the end of the line.
      while (index < command.length && command[index] !== "\n") index += 1;
      continue;
    }
    if (char === "(") {
      // Only a plain subshell around whole commands: "(cd sub && npm test)".
      if (inWord || words.length > 0) return null;
      subshells += 1;
      index += 1;
      continue;
    }
    if (char === ")") {
      if (subshells === 0 || !endWord()) return null;
      subshells -= 1;
      endSegment();
      index += 1;
      continue;
    }
    if (char === ">" || char === "<" || (char === "&" && rest.startsWith("&>"))) {
      // An fd number written just before (2>&1, 2>/dev/null) is part of the redirection, not a word.
      if (inWord && /^\d+$/.test(word)) {
        word = "";
        inWord = false;
      }
      if (!endWord()) return null;
      const operator = /^(&>>?|>>?&?|<<<|<<|<>|<&|<)/.exec(rest)![0];
      if (operator === "<<" || operator === "<<<" || operator === "<>" || operator === "<&") return null;
      index += operator.length;
      while (command[index] === " ") index += 1;
      const target = /^[^\s;&|<>()]+/.exec(command.slice(index))?.[0] ?? "";
      index += target.length;
      if (operator.endsWith("&")) {
        if (!/^[012]$/.test(target)) return null;
      } else if (operator === "<") {
        if (!target || /[$`'"\\*?[{]/.test(target)) return null;
      } else if (!HARMLESS_TARGETS.has(target)) {
        return null;
      }
      continue;
    }
    if (char === "'") {
      const end = command.indexOf("'", index + 1);
      if (end === -1) return null;
      word += command.slice(index + 1, end);
      inWord = true;
      index = end + 1;
      continue;
    }
    if (char === '"') {
      index += 1;
      let closed = false;
      while (index < command.length) {
        const inner = command[index]!;
        if (inner === '"') {
          closed = true;
          index += 1;
          break;
        }
        if (inner === "\\" || inner === "`") return null;
        if (inner === "$") {
          const value = readVariable();
          if (value === null) return null;
          word += value;
          continue;
        }
        word += inner;
        index += 1;
      }
      if (!closed) return null;
      inWord = true;
      continue;
    }
    if (char === "$") {
      const value = readVariable();
      if (value === null) return null;
      word += value;
      inWord = true;
      continue;
    }
    if (char === "\\" || char === "`" || char === "{" || char === "}" || char === "!") return null;
    if ((char === "*" || char === "?" || char === "[") && globAt === -1) globAt = word.length;
    if (char === "~" && !inWord) {
      word += "~";
      inWord = true;
      index += 1;
      continue;
    }
    word += char;
    inWord = true;
    index += 1;
  }
  if (subshells !== 0 || !endWord()) return null;
  endSegment();
  return segments;
}
