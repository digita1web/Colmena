import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager, type SessionMessage } from "../session";
import {
  DEFAULT_MODEL_PRICES,
  estimateCostUsd,
  extractUsageNumbers,
  findModelPrice,
  isDeepSeekPeakTime,
  parseModelPrices,
} from "../common/usage-pricing";
import { appendUsageRecord, readUsageRecords, summarizeUsage, type UsageRecord } from "../common/usage-log";
import { resolveSettings, resolveSettingsSources } from "../settings";

const directories: string[] = [];
const originalHome = process.env.HOME;
const originalUserProfile = process.env.USERPROFILE;

afterEach(() => {
  if (originalHome === undefined) delete process.env.HOME;
  else process.env.HOME = originalHome;
  if (originalUserProfile === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = originalUserProfile;
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deepcode-usage-"));
  directories.push(dir);
  return dir;
}

// ---------------------------------------------------------------------------
// Usage extraction
// ---------------------------------------------------------------------------

test("DeepSeek usage fields are read, including cache hits, misses and reasoning tokens", () => {
  assert.deepEqual(
    extractUsageNumbers({
      prompt_tokens: 1000,
      completion_tokens: 300,
      prompt_cache_hit_tokens: 800,
      prompt_cache_miss_tokens: 200,
      completion_tokens_details: { reasoning_tokens: 120 },
    }),
    { promptTokens: 1000, cacheHitTokens: 800, cacheMissTokens: 200, completionTokens: 300, reasoningTokens: 120 }
  );
});

test("OpenAI-style cached_tokens is used and the miss is derived when absent", () => {
  assert.deepEqual(
    extractUsageNumbers({ prompt_tokens: 1000, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 600 } }),
    { promptTokens: 1000, cacheHitTokens: 600, cacheMissTokens: 400, completionTokens: 10, reasoningTokens: 0 }
  );
});

test("missing or malformed usage yields null", () => {
  assert.equal(extractUsageNumbers(null), null);
  assert.equal(extractUsageNumbers([]), null);
  assert.equal(extractUsageNumbers({ total_tokens: 5 }), null);
  assert.equal(extractUsageNumbers({ prompt_tokens: -1, completion_tokens: "x" }), null);
});

// ---------------------------------------------------------------------------
// Pricing
// ---------------------------------------------------------------------------

test("peak hours are Monday to Friday 01-04 and 06-10 UTC", () => {
  // 2026-12-21 is a Monday.
  assert.equal(isDeepSeekPeakTime(new Date("2026-12-21T00:59:59Z")), false);
  assert.equal(isDeepSeekPeakTime(new Date("2026-12-21T01:00:00Z")), true);
  assert.equal(isDeepSeekPeakTime(new Date("2026-12-21T03:59:59Z")), true);
  assert.equal(isDeepSeekPeakTime(new Date("2026-12-21T04:00:00Z")), false);
  assert.equal(isDeepSeekPeakTime(new Date("2026-12-21T06:00:00Z")), true);
  assert.equal(isDeepSeekPeakTime(new Date("2026-12-21T09:59:59Z")), true);
  assert.equal(isDeepSeekPeakTime(new Date("2026-12-21T10:00:00Z")), false);
  // Saturday and Sunday are always off-peak.
  assert.equal(isDeepSeekPeakTime(new Date("2026-12-19T07:00:00Z")), false);
  assert.equal(isDeepSeekPeakTime(new Date("2026-12-20T02:00:00Z")), false);
});

test("cost uses cache-hit, cache-miss and output prices, halved off-peak", () => {
  const usage = {
    promptTokens: 2_000_000,
    cacheHitTokens: 1_000_000,
    cacheMissTokens: 1_000_000,
    completionTokens: 1_000_000,
    reasoningTokens: 0,
  };
  const price = DEFAULT_MODEL_PRICES["deepseek-flash"];
  const peak = estimateCostUsd(usage, price, new Date("2026-12-21T07:00:00Z"));
  const offPeak = estimateCostUsd(usage, price, new Date("2026-12-21T12:00:00Z"));
  assert.ok(Math.abs(peak - (0.006 + 0.3 + 1.2)) < 1e-12, `peak ${peak}`);
  assert.ok(Math.abs(offPeak - peak / 2) < 1e-12, `off-peak ${offPeak}`);
});

test("a price without an off-peak multiplier is the same at every hour", () => {
  const usage = {
    promptTokens: 1_000_000,
    cacheHitTokens: 0,
    cacheMissTokens: 1_000_000,
    completionTokens: 0,
    reasoningTokens: 0,
  };
  const price = { cacheHit: 0, cacheMiss: 2, output: 0 };
  assert.equal(estimateCostUsd(usage, price, new Date("2026-12-21T07:00:00Z")), 2);
  assert.equal(estimateCostUsd(usage, price, new Date("2026-12-21T12:00:00Z")), 2);
});

test("price lookup is case-insensitive and overrides win over built-in prices", () => {
  assert.equal(findModelPrice("DeepSeek-Flash"), DEFAULT_MODEL_PRICES["deepseek-flash"]);
  assert.equal(findModelPrice("unknown-model"), undefined);
  const override = { cacheHit: 1, cacheMiss: 2, output: 3 };
  assert.equal(findModelPrice("deepseek-flash", { "deepseek-flash": override }), override);
});

test("invalid price entries in settings are ignored", () => {
  assert.equal(parseModelPrices(undefined), undefined);
  assert.equal(parseModelPrices([]), undefined);
  assert.deepEqual(
    parseModelPrices({
      good: { cacheHit: 0.1, cacheMiss: 0.2, output: 0.3 },
      offPeak: { cacheHit: 0.1, cacheMiss: 0.2, output: 0.3, offPeakMultiplier: 0.5 },
      negative: { cacheHit: -1, cacheMiss: 0.2, output: 0.3 },
      missing: { cacheHit: 0.1, output: 0.3 },
      badMultiplier: { cacheHit: 0.1, cacheMiss: 0.2, output: 0.3, offPeakMultiplier: "half" },
      " ": { cacheHit: 0.1, cacheMiss: 0.2, output: 0.3 },
    }),
    {
      good: { cacheHit: 0.1, cacheMiss: 0.2, output: 0.3 },
      offPeak: { cacheHit: 0.1, cacheMiss: 0.2, output: 0.3, offPeakMultiplier: 0.5 },
    }
  );
});

test("project prices extend and override user prices model by model", () => {
  const defaults = { model: "default-model", baseURL: "https://default.example.com" };
  const user = {
    pricing: { a: { cacheHit: 1, cacheMiss: 1, output: 1 }, b: { cacheHit: 1, cacheMiss: 1, output: 1 } },
  };
  const project = { pricing: { b: { cacheHit: 2, cacheMiss: 2, output: 2 } } };
  const resolved = resolveSettingsSources(user, project, defaults, {});
  assert.deepEqual(resolved.pricing, {
    a: { cacheHit: 1, cacheMiss: 1, output: 1 },
    b: { cacheHit: 2, cacheMiss: 2, output: 2 },
  });
  assert.equal(resolveSettings({}, defaults, {}).pricing, undefined);
});

// ---------------------------------------------------------------------------
// Usage log
// ---------------------------------------------------------------------------

function request(overrides: Partial<UsageRecord> = {}): UsageRecord {
  return {
    v: 1,
    kind: "request",
    purpose: "turn",
    time: "2026-12-21T12:00:00.000Z",
    model: "deepseek-flash",
    peak: false,
    costUsd: 0.01,
    promptTokens: 1000,
    cacheHitTokens: 900,
    cacheMissTokens: 100,
    completionTokens: 50,
    reasoningTokens: 10,
    ...overrides,
  } as UsageRecord;
}

test("the log survives a cut line and keeps the rest", () => {
  const file = path.join(tempDir(), "usage", "s.jsonl");
  appendUsageRecord(file, request());
  fs.appendFileSync(file, '{"v":1,"kind":"request","time":"x"\n');
  fs.appendFileSync(file, "not json\n");
  appendUsageRecord(file, { v: 1, kind: "prune", time: "2026-12-21T12:01:00.000Z", messages: 3, tokens: 45_000 });
  const records = readUsageRecords(file);
  assert.equal(records.length, 2);
  assert.equal(records[1].kind, "prune");
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  }
});

test("reading a missing log returns no records", () => {
  assert.deepEqual(readUsageRecords(path.join(tempDir(), "absent.jsonl")), []);
});

test("the report totals tokens, cost, cache rate, models, compactions and pruning", () => {
  const report = summarizeUsage([
    request(),
    request({
      purpose: "compaction",
      promptTokens: 5000,
      cacheHitTokens: 0,
      cacheMissTokens: 5000,
      costUsd: 0.02,
    } as any),
    request({ model: "custom", costUsd: null, promptTokens: 2000, cacheHitTokens: 1000, cacheMissTokens: 1000 } as any),
    { v: 1, kind: "prune", time: "2026-12-21T13:00:00.000Z", messages: 3, tokens: 45_000 },
  ]);
  assert.equal(report.requests, 3);
  assert.equal(report.turns, 2);
  assert.equal(report.compactions, 1);
  assert.equal(report.promptTokens, 8000);
  assert.equal(report.completionTokens, 150);
  assert.equal(report.reasoningTokens, 30);
  assert.ok(Math.abs(report.costUsd - 0.03) < 1e-12);
  assert.equal(report.unpricedRequests, 1);
  assert.equal(report.cacheHitRate, 1900 / 8000);
  assert.equal(report.byModel["deepseek-flash"].requests, 2);
  assert.equal(report.byModel.custom.unpricedRequests, 1);
  assert.deepEqual(report.prune, { events: 1, messages: 3, tokens: 45_000 });
  assert.equal(report.lastPromptTokens, 2000, "compaction requests do not count as the current context");
  assert.equal(report.firstTime, "2026-12-21T12:00:00.000Z");
  assert.equal(report.lastTime, "2026-12-21T13:00:00.000Z");
});

test("an empty log gives an empty report", () => {
  const report = summarizeUsage([]);
  assert.equal(report.requests, 0);
  assert.equal(report.cacheHitRate, null);
  assert.equal(report.lastPromptTokens, null);
});

// ---------------------------------------------------------------------------
// Integration with SessionManager
// ---------------------------------------------------------------------------

const SESSION = "usage-test";

function msg(id: string, role: SessionMessage["role"], content: string, extra: Partial<SessionMessage> = {}) {
  return {
    id,
    sessionId: SESSION,
    role,
    content,
    contentParams: null,
    messageParams: null,
    visible: true,
    compacted: false,
    createTime: "2026-01-01T00:00:00Z",
    updateTime: "2026-01-01T00:00:00Z",
    ...extra,
  } satisfies SessionMessage;
}

function fixture(
  history: SessionMessage[],
  usage: unknown,
  model = "deepseek-flash",
  connection: { baseURL?: string; thinkingEnabled?: boolean; message?: Record<string, unknown> } = {}
) {
  const requests: Record<string, unknown>[] = [];
  const root = tempDir();
  process.env.HOME = root;
  process.env.USERPROFILE = root;
  const manager = new SessionManager({
    projectRoot: root,
    createOpenAIClient: () => ({
      model,
      baseURL: connection.baseURL,
      thinkingEnabled: connection.thinkingEnabled ?? false,
      reasoningEffort: "high",
      client: {
        chat: {
          completions: {
            create: async (body: Record<string, unknown>) => {
              requests.push(body);
              return { choices: [{ message: connection.message ?? { content: "ok" }, finish_reason: "stop" }], usage };
            },
          },
        },
      } as any,
    }),
    getResolvedSettings: () => ({ model, contextWindow: 1_000_000, autoCompactWindow: 800_000 }),
    renderMarkdown: (text) => text,
    onAssistantMessage: () => undefined,
  });
  const internal = manager as any;
  internal.saveSessionMessages(SESSION, history);
  return {
    manager,
    internal,
    requests,
    run: () => internal.requestSessionCompletion(SESSION, new AbortController().signal, 0),
  };
}

test("each model request is logged with its cost and shows up in the session report", async () => {
  const f = fixture([msg("u1", "user", "hi")], {
    prompt_tokens: 1000,
    completion_tokens: 100,
    prompt_cache_hit_tokens: 600,
    prompt_cache_miss_tokens: 400,
  });
  await f.run();
  await f.run();

  const report = f.manager.getSessionUsageReport(SESSION);
  assert.equal(report.requests, 2);
  assert.equal(report.turns, 2);
  assert.equal(report.promptTokens, 2000);
  assert.equal(report.cacheHitRate, 0.6);
  assert.equal(report.unpricedRequests, 0);
  assert.ok(report.costUsd > 0);
  const usageFile = f.internal.getSessionUsagePath(SESSION);
  assert.match(usageFile, /[\\/]usage[\\/]usage-test\.jsonl$/);
});

test("requests to models without a known price are counted but not priced", async () => {
  const f = fixture([msg("u1", "user", "hi")], { prompt_tokens: 10, completion_tokens: 1 }, "some-other-model");
  await f.run();
  const report = f.manager.getSessionUsageReport(SESSION);
  assert.equal(report.requests, 1);
  assert.equal(report.unpricedRequests, 1);
  assert.equal(report.costUsd, 0);
});

test("a response without usage writes nothing", async () => {
  const f = fixture([msg("u1", "user", "hi")], undefined);
  await f.run();
  assert.equal(f.manager.getSessionUsageReport(SESSION).requests, 0);
});

test("pruning is logged with the tokens it saves", async () => {
  const big = "x".repeat(50_000);
  const calls = ["c1", "c2", "c3", "c4", "c5", "c6"];
  const history = [
    msg("u1", "user", "read"),
    msg("a1", "assistant", "", {
      messageParams: {
        tool_calls: calls.map((id) => ({ id, type: "function", function: { name: "read", arguments: "{}" } })),
      },
    }),
    ...calls.map((id, index) =>
      msg(`t${index}`, "tool", JSON.stringify({ ok: true, name: "read", output: big }), {
        messageParams: { tool_call_id: id },
      })
    ),
    msg("u2", "user", "fix"),
    msg("u3", "user", "go"),
  ];
  const f = fixture(history, { prompt_tokens: 10, completion_tokens: 1 });
  await f.run();
  const report = f.manager.getSessionUsageReport(SESSION);
  assert.equal(report.prune.events, 1);
  assert.equal(report.prune.messages, 3);
  assert.ok(report.prune.tokens > 40_000 && report.prune.tokens < 50_000, `saved ${report.prune.tokens}`);
});

test("deleting a session also deletes its usage log", async () => {
  const f = fixture([msg("u1", "user", "hi")], { prompt_tokens: 10, completion_tokens: 1 });
  await f.run();
  const usageFile = f.internal.getSessionUsagePath(SESSION);
  assert.ok(fs.existsSync(usageFile));
  f.internal.removeSessionMessages([SESSION]);
  assert.equal(fs.existsSync(usageFile), false);
});

test("OpenRouter's reported cost is used as the real cost, even for models without a price", async () => {
  const f = fixture(
    [msg("u1", "user", "hi")],
    { prompt_tokens: 100, completion_tokens: 10, cost: 0.0123 },
    "anthropic/claude-sonnet-4.5",
    { baseURL: "https://openrouter.ai/api/v1" }
  );
  await f.run();
  const report = f.manager.getSessionUsageReport(SESSION);
  assert.equal(report.unpricedRequests, 0);
  assert.equal(report.costUsd, 0.0123);
});

test("a cost field from a server that is not OpenRouter is not trusted", async () => {
  const f = fixture(
    [msg("u1", "user", "hi")],
    { prompt_tokens: 10, completion_tokens: 1, cost: 5 },
    "some-other-model",
    {
      baseURL: "https://proxy.example.com/v1",
    }
  );
  await f.run();
  const report = f.manager.getSessionUsageReport(SESSION);
  assert.equal(report.unpricedRequests, 1);
  assert.equal(report.costUsd, 0);
});

test("requests to OpenRouter carry its reasoning object and replay reasoning_details, never DeepSeek's thinking", async () => {
  const details = [{ type: "reasoning.text", text: "plan", signature: "sig", index: 0 }];
  const f = fixture(
    [
      msg("u1", "user", "hi"),
      msg("a1", "assistant", "", {
        messageParams: {
          reasoning_content: "plan",
          reasoning_details: details,
          tool_calls: [{ id: "c1", type: "function", function: { name: "read", arguments: "{}" } }],
        },
      }),
      msg("t1", "tool", "file contents", { messageParams: { tool_call_id: "c1" } }),
    ],
    { prompt_tokens: 10, completion_tokens: 1, cost: 0.001 },
    "google/gemini-3-pro-preview",
    { baseURL: "https://openrouter.ai/api/v1", thinkingEnabled: true }
  );
  await f.run();
  const body = f.requests[0]!;
  assert.deepEqual(body.reasoning, { effort: "high" });
  assert.equal("thinking" in body, false);
  assert.equal("reasoning_effort" in body, false);
  const assistant = (body.messages as Array<Record<string, unknown>>).find((m) => m.role === "assistant");
  assert.deepEqual(assistant?.reasoning_details, details);
});
