import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inspectSettings } from "colmena-core/settings-diagnostics";
import { inspectApi, formatDoctorReport, redactDoctorText } from "../doctor";
import { inspectUpdates, checkWritable, executablePaths, runDoctorCommand, type CommandRunner } from "../doctor-system";

function fixture(t: TestContext) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "doctor-cli-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const write = (relative: string, value: unknown) => {
    const file = path.join(home, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value));
  };
  return { home, projectRoot: path.join(home, "project"), env: {}, write };
}

test("the API doctor checks only the configured API; a DeepCode Plus key left behind is never sent", async (t) => {
  const f = fixture(t);
  const key = "sk-" + "a".repeat(26);
  f.write(".deepcode/settings.json", {
    model: "deepseek-flash",
    env: { API_KEY: "regular-secret", BASE_URL: "https://api.example/v1" },
  });
  f.write(".deepcode-plus/settings.json", { env: { PLUS_API_KEY: key }, subscriptionPlan: "on" });
  const seen: Array<{ apiKey: string; baseURL: string }> = [];
  const checks = await inspectApi(inspectSettings(f), async (options) => {
    seen.push(options);
    return { outcome: "available", httpStatus: 200, modelListed: true, detail: "Accessible" };
  });
  assert.deepEqual(
    seen.map((item) => [item.apiKey, item.baseURL]),
    [["regular-secret", "https://api.example/v1"]]
  );
  assert.ok(checks.some((check) => check.name === "Selected API" && check.status === "PASS"));
  assert.equal(
    checks.some((check) => check.name.includes("Plus")),
    false
  );
  assert.equal(checks.filter((check) => check.status === "FAIL").length, 0);
});

test("missing required key and invalid base URL fail without sending a request", async (t) => {
  const f = fixture(t);
  let count = 0;
  const probe = async () => {
    count++;
    return { outcome: "available" as const, detail: "Accessible" };
  };
  assert.ok(
    (await inspectApi(inspectSettings(f), probe)).some(
      (check) => check.name === "Selected API" && check.status === "FAIL"
    )
  );
  f.write(".deepcode/settings.json", { env: { API_KEY: "secret", BASE_URL: "file:///tmp/models" } });
  assert.ok(
    (await inspectApi(inspectSettings(f), probe)).some(
      (check) => check.name === "Regular API" && check.status === "FAIL"
    )
  );
  assert.equal(count, 0);
});

test("report redacts credentials, URL userinfo and parameters, and terminal control sequences", () => {
  const secret = "do/not-print-me";
  const report = formatDoctorReport(
    [
      {
        name: "Test",
        checks: [
          {
            status: "FAIL",
            name: "Example",
            detail: `https://user:password@host.test/v1?token=123#private ${secret} ${encodeURIComponent(secret)} sk-test-secret\u001b[2J\nnext`,
          },
        ],
      },
    ],
    [secret]
  );
  assert.doesNotMatch(report, /password|token=123|private|do\/not-print-me|do%2Fnot-print-me|sk-test-secret|\u001b/);
  assert.match(report, /1 failed/);
  assert.match(redactDoctorText("https://host.test/v1?key=a&secret=b"), /key=redacted&secret=redacted/);
});

test("updates inspect registry, target permissions and cached state without running installation", async (t) => {
  const f = fixture(t);
  f.write(".deepcode/update-check.json", { pending: { latestVersion: "9.0.0" }, ignoredVersions: ["9.0.0"] });
  const commands: string[] = [];
  const run: CommandRunner = async (_command, args) => {
    const arg = args.join(" ");
    commands.push(arg);
    const values: Record<string, string> = {
      "--version": "10.9.4",
      "config get registry": "https://custom.invalid/",
      "prefix -g": f.home,
      "root -g": path.join(f.home, "lib/node_modules"),
      "config get cache": path.join(f.home, "cache"),
    };
    return { code: 0, stdout: values[arg], stderr: "" };
  };
  const registries: string[] = [];
  const checks = await inspectUpdates({
    home: f.home,
    run,
    registryProbe: async (registry) => {
      registries.push(registry);
      return { status: "PASS", name: "Test registry", detail: registry };
    },
  });
  assert.ok(registries.includes("https://custom.invalid/"));
  assert.ok(checks.some((check) => check.name === "Ignored updates"));
  assert.ok(checks.some((check) => check.name === "Pending update" && check.detail.includes("9.0.0")));
  assert.ok(commands.every((command) => !/install|view|update/.test(command)));
  assert.equal(fs.existsSync(path.join(f.home, "cache")), false);
  const missing = await inspectUpdates({
    home: f.home,
    run: async () => ({ code: null, stdout: "", stderr: "", error: "ENOENT" }),
  });
  assert.equal(missing[0].status, "WARN");
});

test("directory checks and PATH inspection use existing files without creating state", (t) => {
  const f = fixture(t);
  assert.equal(checkWritable(path.join(f.home, "not-created"), "State").status, "PASS");
  assert.equal(fs.existsSync(path.join(f.home, "not-created")), false);
  const file = path.join(f.home, process.platform === "win32" ? "colmena.cmd" : "colmena");
  fs.writeFileSync(file, "test", { mode: 0o755 });
  assert.equal(checkWritable(file, "State").status, "FAIL");
  assert.deepEqual(executablePaths("colmena", { PATH: f.home }), [file]);
});

test("command runner bounds output and reports missing executables", async () => {
  const result = await runDoctorCommand(process.execPath, ["-e", "process.stdout.write('x'.repeat(100000))"]);
  assert.equal(result.code, 0);
  assert.equal(result.stdout.length, 65536);
  assert.equal((await runDoctorCommand("colmena-nonexistent-command", [])).error, "ENOENT");
});

test("doctor bootstrap runs with broken settings, no TTY, no npm, and no normal app import", (t) => {
  const f = fixture(t);
  const settings = path.join(f.home, "broken.json");
  fs.writeFileSync(settings, '{"secret":"do-not-print-me", broken');
  const cli = fileURLToPath(new URL("../cli.tsx", import.meta.url));
  const tsx = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
  const config = fileURLToPath(new URL("../../tsconfig.json", import.meta.url));
  const result = spawnSync(process.execPath, ["--import", tsx, cli, "--doctor", "--settings", settings], {
    cwd: f.home,
    encoding: "utf8",
    timeout: 15000,
    // The report is read in English; Spanish is the default language.
    env: { HOME: f.home, USERPROFILE: f.home, PATH: "", TSX_TSCONFIG_PATH: config, COLMENA_LANGUAGE: "en" },
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /Invalid JSON/);
  assert.match(result.stdout, /API checks/);
  assert.match(result.stdout, /npm/);
  assert.doesNotMatch(result.stdout + result.stderr, /do-not-print-me|Unhandled|UpdatePrompt/);
  assert.equal(fs.existsSync(path.join(f.home, ".deepcode")), false);
});

test("registry diagnostics classify public metadata, access failures and malformed responses", async (t) => {
  const { inspectRegistry } = await import("../doctor-system");
  const responses = [
    new Response(JSON.stringify({ version: "1.2.3" })),
    new Response("denied", { status: 403 }),
    new Response("not json"),
    new Response(JSON.stringify({ version: "unexpected-secret" })),
    new Response("x".repeat(65537)),
  ];
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL) => {
    requests.push(url.toString());
    return responses.shift()!;
  });
  assert.equal((await inspectRegistry("https://registry.example/npm/")).status, "PASS");
  assert.match(requests[0], /\/npm\/@digita1web%2fcolmena\/latest$/);
  assert.match((await inspectRegistry("https://registry.example/")).detail, /HTTP 403/);
  assert.match((await inspectRegistry("https://registry.example/")).detail, /Invalid package metadata/);
  assert.doesNotMatch((await inspectRegistry("https://registry.example/")).detail, /unexpected-secret/);
  assert.match((await inspectRegistry("https://registry.example/")).detail, /oversized/);
  assert.equal((await inspectRegistry("file:///tmp/private")).status, "WARN");
  assert.equal(requests.length, 5);
});

test("Windows shell diagnosis uses bounded commands and reports missing Git Bash", async () => {
  const { inspectShell } = await import("../doctor-system");
  const calls: string[] = [];
  const result = await inspectShell(async (command, args) => {
    calls.push([command, ...args].join(" "));
    return { code: 1, stdout: "", stderr: "" };
  }, "win32");
  assert.ok(calls.includes("where.exe bash"));
  assert.ok(calls.includes("git --exec-path"));
  if (process.platform !== "win32") {
    assert.equal(result.status, "FAIL");
    assert.match(result.detail, /Git Bash/);
  }
});

test("the doctor lists MCP connectors with their key, sign-in and approval, without connecting", async () => {
  const { inspectMcpServers } = await import("../doctor");
  const { mcpAuthKey } = await import("colmena-core/mcp/mcp-auth-store");
  const signedInKey = mcpAuthKey("https://mcp.supabase.com/mcp");
  const store = { read: (key: string) => (key === signedInKey ? { tokens: { access_token: "x" } } : undefined) };
  const checks = inspectMcpServers(
    {
      mcpServers: {
        github: { url: "https://api.githubcopilot.com/mcp/", headers: { Authorization: "Bearer ${GITHUB_TOKEN}" } },
        supabase: { url: "https://mcp.supabase.com/mcp" },
        deepwiki: { url: "https://mcp.deepwiki.com/mcp", approval: "never" },
        playwright: { command: "npx", args: ["-y", "@playwright/mcp@latest"] },
        insecure: { url: "http://mcp.example.com/mcp" },
      },
    },
    store,
    {}
  );
  const byName = new Map(checks.map((check) => [check.name, check]));
  assert.equal(byName.get("github")?.status, "WARN");
  assert.match(byName.get("github")?.detail ?? "", /Uses GITHUB_TOKEN, which is not set/);
  assert.match(byName.get("supabase")?.detail ?? "", /Signed in with the browser\. Asks before tools that may write\./);
  assert.match(byName.get("deepwiki")?.detail ?? "", /No saved sign-in.*Never asks \(trusted\)/);
  assert.match(byName.get("playwright")?.detail ?? "", /^local: npx -y @playwright\/mcp@latest\./);
  assert.equal(byName.get("insecure")?.status, "FAIL");
  const ready = inspectMcpServers(
    {
      mcpServers: {
        github: { url: "https://api.githubcopilot.com/mcp/", headers: { Authorization: "Bearer ${GITHUB_TOKEN}" } },
      },
    },
    store,
    { GITHUB_TOKEN: "ghp_x" }
  );
  assert.equal(ready[0]?.status, "PASS");
  assert.match(ready[0]?.detail ?? "", /Key from GITHUB_TOKEN/);
  assert.equal(inspectMcpServers({}, store, {})[0]?.status, "SKIP");
});

test("in privacy mode the doctor shows the exit address, and stops before probing when the proxy fails", async (t) => {
  const f = fixture(t);
  const { setPrivacyProxy } = await import("colmena-core/common/network-dispatcher");
  t.after(() => setPrivacyProxy(null));
  f.write(".colmena/settings.json", {
    model: "deepseek-flash",
    env: { API_KEY: "secret", BASE_URL: "https://api.example/v1" },
    privacy: { enabled: true, proxy: "socks5://127.0.0.1:9050" },
  });
  let probed = 0;
  const probe = async () => {
    probed += 1;
    return { outcome: "available" as const, httpStatus: 200, modelListed: true, detail: "ok" };
  };
  const tor = await inspectApi(inspectSettings(f), probe, async () => ({
    outcome: "ok",
    ip: "185.220.101.1",
    tor: true,
  }));
  assert.ok(tor.some((check) => check.status === "PASS" && check.detail.includes("185.220.101.1")));
  assert.equal(probed, 1);
  const down = await inspectApi(inspectSettings(f), probe, async () => ({ outcome: "failed", detail: "refused" }));
  assert.ok(down.some((check) => check.status === "FAIL" && check.detail.includes("refused")));
  assert.equal(probed, 1, "the API was probed although the proxy failed");

  f.write(".colmena/settings.json", {
    model: "deepseek-flash",
    env: { API_KEY: "secret", BASE_URL: "https://api.example/v1" },
    privacy: { enabled: true },
  });
  const bare = await inspectApi(inspectSettings(f), probe, async () => ({ outcome: "ok", ip: "x", tor: true }));
  assert.ok(bare.some((check) => check.status === "WARN" && /IP/.test(check.detail)));
});
