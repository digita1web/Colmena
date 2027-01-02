/**
 * The macOS sandbox: a Seatbelt profile for /usr/bin/sandbox-exec, built for each command from the
 * same rules bubblewrap applies on Linux (see sandbox.ts). Codex, Gemini CLI and Anthropic's
 * sandbox-runtime sandbox commands on macOS the same way; the base of this profile (which operations
 * are denied outright, and the Mach services, sockets and devices given back) follows
 * sandbox-runtime's "allow by default" profile, Apache-2.0 (see NOTICE).
 *
 * Seatbelt cannot hide a folder behind an empty one or mount a file over another, as bubblewrap does,
 * so the same result is reached with rules:
 *
 * - Reading the home folder, /tmp and /var/tmp is denied, then the toolchains, the project and the
 *   sandbox's own caches are allowed again, and credential folders are denied once more at the end.
 * - Writing is denied everywhere except the project, the sandbox's caches and private temporary
 *   folder, the user's own temporary folder under /var/folders and what the user allowed. Inside the
 *   project, .git, the protected names and *.code-workspace are denied again, and so are the
 *   protected names and the .git/hooks and .git/config of any repository at any depth (outside
 *   node_modules): creating .vscode or .claude fails right away instead of being removed after the
 *   command. Seatbelt matches these names whatever their case on APFS (checked on a Mac: a rule for
 *   .vscode also stops .VSCODE). Folders holding a read-only path by its fixed location cannot be
 *   renamed, since `mv sub other` would move `sub/...` out of its rule (Codex's seatbelt.rs).
 * - Other processes cannot be signalled or inspected, the keychain and most system services are out
 *   of reach, Unix sockets connect only inside the project and the sandbox's folders, and without
 *   "network" nothing is reachable, localhost included unless the user sets sandbox.allowLocalhost
 *   (sandbox-runtime's allowLocalBinding, off by default too).
 *
 * In Seatbelt the last rule that matches an operation decides, so the order below matters.
 */

export type SeatbeltPolicy = {
  network: boolean;
  /** Folders (and everything below) the command may write to. */
  writable: string[];
  /** Paths inside writable folders that stay read-only: the path itself and everything below it. */
  readOnly: string[];
  /** Regular expressions over full paths that stay read-only (*.code-workspace in the project). */
  readOnlyPatterns: string[];
  /** Folders whose contents cannot be read... */
  hidden: string[];
  /** ...except these, inside them... */
  readable: string[];
  /** ...and never these, whatever comes before. */
  neverVisible: string[];
  /** ...except the user's skill folders inside them, read-only, so a skill's own scripts run. */
  skillFolders?: string[];
  /**
   * Regular expressions that stay read-only unless the path also matches `except`: protected names
   * at any depth of the project, except inside node_modules.
   */
  readOnlyUnless?: Array<{ pattern: string; except: string }>;
  /**
   * Folders that cannot be renamed or removed, because a read-only path above (by its fixed path)
   * lies inside them: `mv sub other` would otherwise move `sub/.git` out of its rule.
   */
  pinnedFolders?: string[];
  /** Folders where Unix sockets may be created and connected to. */
  socketDirs: string[];
  /** Without the network, whether localhost is reachable (off by default: it reaches the user's own services). */
  allowLocalhost?: boolean;
};

/** A string literal for the profile. JSON's escaping is valid in Seatbelt's Scheme strings. */
function quote(value: string): string {
  return JSON.stringify(value);
}

/** A path as an anchored regular expression prefix. */
export function regexPath(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, (char) => `\\${char}`);
}

function rule(action: "allow" | "deny", operations: string, filters: string[]): string[] {
  if (filters.length === 0) return [];
  return [`(${action} ${operations}`, ...filters.map((filter) => `  ${filter}`), ")"];
}

const subpaths = (paths: readonly string[]) => [...new Set(paths)].map((target) => `(subpath ${quote(target)})`);

/** Mach services every command may use: logging, notifications, user and group lookups, fonts. */
const BASE_MACH_SERVICES = [
  "com.apple.audio.systemsoundserver",
  "com.apple.distributed_notifications@Uv3",
  "com.apple.FontObjectsServer",
  "com.apple.fonts",
  "com.apple.logd",
  "com.apple.lsd.mapdb",
  "com.apple.PowerManagement.control",
  "com.apple.system.logger",
  "com.apple.system.notification_center",
  "com.apple.system.opendirectoryd.libinfo",
  "com.apple.system.opendirectoryd.membership",
  "com.apple.bsd.dirhelper",
  "com.apple.coreservices.launchservicesd",
];

/** Added for commands with the network: name resolution and certificate checks. */
const NETWORK_MACH_SERVICES = [
  "com.apple.SystemConfiguration.configd",
  "com.apple.SystemConfiguration.DNSConfiguration",
  "com.apple.dnssd.service",
  "com.apple.networkd",
  "com.apple.trustd.agent",
  "com.apple.ocspd",
];

/** Where the system resolver listens; commands with the network need it to look up names. */
const RESOLVER_SOCKET = "/private/var/run/mDNSResponder";

export function buildSeatbeltProfile(policy: SeatbeltPolicy): string {
  const lines: string[] = [
    "(version 1)",
    "(allow default)",
    // What could reach other hosts or programs outside the sandbox, denied first and given back below
    // only where needed.
    "(deny appleevent-send file-mount job-creation lsopen mach-lookup mach-priv-task-port mach-task-name network* process-info-setcontrol signal system-socket)",
    '(deny file-ioctl (regex #"^/dev/bpf"))',
    // Other processes: no signals, no looking at them (their arguments and environment hold tokens).
    "(deny process-info*)",
    '(deny sysctl-read (sysctl-name-prefix "kern.procargs"))',
    "(allow process-info* (target same-sandbox))",
    "(allow signal (target same-sandbox))",
    "(allow signal (signal-number 0))",
    "(allow mach-priv-task-port (target same-sandbox))",
    ...rule(
      "allow",
      "mach-lookup",
      [...BASE_MACH_SERVICES, ...(policy.network ? NETWORK_MACH_SERVICES : [])].map(
        (name) => `(global-name ${quote(name)})`
      )
    ),
    "(allow system-socket (require-all (socket-domain AF_SYSTEM) (socket-protocol 2)))",
    "(allow system-socket (socket-domain AF_UNIX))",
  ];

  // Network.
  if (policy.network) {
    lines.push("(allow network*)");
    // With the network, Unix sockets are still limited: the Docker socket is root on the host, and
    // the SSH agent and the editor's sockets act outside the sandbox.
    lines.push('(deny network-outbound (remote unix-socket (path-regex #"^/")))');
    lines.push('(deny network-bind (local unix-socket (path-regex #"^/")))');
    lines.push(`(allow network-outbound (remote unix-socket (path-literal ${quote(RESOLVER_SOCKET)})))`);
  } else if (policy.allowLocalhost) {
    // The user allowed it (sandbox.allowLocalhost): tests may start and reach servers on localhost.
    // bind and inbound take "*:*" because a dual-stack socket bound to 127.0.0.1 shows up as
    // ::ffff:127.0.0.1, which Seatbelt's "localhost" does not match (as sandbox-runtime notes).
    lines.push('(allow network-bind (local ip "*:*"))');
    lines.push('(allow network-inbound (local ip "*:*"))');
    lines.push('(allow network-outbound (remote ip "localhost:*"))');
  }
  for (const dir of new Set(policy.socketDirs)) {
    // Only for sockets: macOS refuses to link a file into a folder that allows more for it.
    lines.push(
      "(with-filter (vnode-type SOCKET)",
      `  (allow network-bind (local unix-socket (subpath ${quote(dir)})))`,
      `  (allow network-outbound (remote unix-socket (subpath ${quote(dir)})))`,
      ")"
    );
  }

  // Reading.
  lines.push(...rule("deny", "file-read*", subpaths(policy.hidden)));
  lines.push(...rule("allow", "file-read*", subpaths(policy.readable)));
  // Folders can still be looked up on the way to an allowed path (the shell checks each one).
  lines.push("(allow file-read-metadata (vnode-type DIRECTORY))");
  lines.push(...rule("deny", "file-read*", subpaths(policy.neverVisible)));
  lines.push(...rule("allow", "file-read*", subpaths(policy.skillFolders ?? [])));

  // Writing.
  lines.push("(deny file-write*)");
  lines.push(...rule("allow", "file-write*", subpaths(policy.writable)));
  lines.push(
    ...rule("allow", "file-write*", [
      '(literal "/dev/null")',
      '(literal "/dev/zero")',
      '(literal "/dev/tty")',
      '(literal "/dev/stdout")',
      '(literal "/dev/stderr")',
      '(literal "/dev/dtracehelper")',
      '(literal "/dev/ptmx")',
      '(regex #"^/dev/fd/")',
      '(regex #"^/dev/ttys")',
    ])
  );
  lines.push(
    ...rule("deny", "file-write*", [
      ...subpaths(policy.readOnly),
      ...policy.readOnlyPatterns.map((pattern) => `(regex ${quote(pattern)})`),
      ...(policy.readOnlyUnless ?? []).map(
        ({ pattern, except }) => `(require-all (regex ${quote(pattern)}) (require-not (regex ${quote(except)})))`
      ),
    ])
  );
  // A rename is an unlink of the old name: denied for these folders, nothing above can move them.
  lines.push(
    ...rule(
      "deny",
      "file-write-unlink",
      [...new Set(policy.pinnedFolders ?? [])].map(
        (dir) => `(require-all (vnode-type DIRECTORY) (literal ${quote(dir)}))`
      )
    )
  );
  // Typing into the user's terminal. Last, so nothing above allows it again.
  lines.push("(if (defined? 'TIOCSTI) (deny file-ioctl (ioctl-command TIOCSTI)))");
  return lines.join("\n");
}
