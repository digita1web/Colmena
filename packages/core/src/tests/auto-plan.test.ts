import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager, type SessionManagerOptions, type SessionMessage } from "../session";
import { DEFAULT_SUBAGENTS, type ResolvedSubagents } from "../common/subagent";
import { DEFAULT_QUALITY_GATE } from "../common/quality-gate";
import {
  PLAN_CLASSIFIER_PROMPT,
  formatPlanIncompleteFeedback,
  isPlanCandidate,
  parseNeedsPlan,
  pendingPlanSteps,
} from "../common/auto-plan";

test("only requests of a few words or more are worth classifying", () => {
  assert.equal(isPlanCandidate("fix the typo"), false);
  assert.equal(isPlanCandidate("/plan add pagination to the orders API"), false, "slash commands are not tasks");
  assert.equal(isPlanCandidate("   "), false);
  assert.equal(isPlanCandidate("agrega paginación a la API de pedidos"), true);
});

test("the classifier's answer is read strictly", () => {
  assert.equal(parseNeedsPlan('{"needsPlan": true}'), true);
  assert.equal(parseNeedsPlan('{"needsPlan": false}'), false);
  assert.equal(parseNeedsPlan('{"needsPlan": "yes"}'), null);
  assert.equal(parseNeedsPlan("done"), null);
  assert.equal(parseNeedsPlan('{"skillNames": []}'), null);
});

test("pending steps are the unchecked and in-progress items of the task list", () => {
  const plan = [
    "## Plan",
    "- [x] read the code",
    "- [>] add the page size limit",
    "- [ ] write the tests",
    "1. [ ] update the README",
    "* [x] done already",
    "Notes: [ ] in a sentence is not a step",
  ].join("\n");
  assert.deepEqual(pendingPlanSteps(plan), [
    "- [>] add the page size limit",
    "- [ ] write the tests",
    "1. [ ] update the README",
  ]);
  assert.deepEqual(pendingPlanSteps("- [x] a\n- [x] b"), []);
  assert.match(formatPlanIncompleteFeedback(["- [ ] write the tests"]), /- \[ \] write the tests/);
});

type Reply = { content: string } | { updatePlan: string };

/**
 * The parent session runs for real with a scripted model: the plan classifier answers through the
 * client, the agent's turns through requestSessionCompletion, and the planning subagent is replaced.
 */
async function fixture(
  t: TestContext,
  options: {
    request: string;
    needsPlan?: boolean | "error";
    replies?: Reply[];
    plan?: string;
    subagents?: Partial<ResolvedSubagents>;
    planMode?: boolean;
  }
) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-auto-plan-"));
  const project = path.join(root, "project");
  fs.mkdirSync(project, { recursive: true });
  const classifierRequests: any[] = [];
  const client = {
    chat: {
      completions: {
        create: async (request: any) => {
          if (request.messages?.[0]?.content === PLAN_CLASSIFIER_PROMPT) {
            classifierRequests.push(request);
            if (options.needsPlan === "error") throw new Error("network down");
            return {
              choices: [{ message: { content: JSON.stringify({ needsPlan: options.needsPlan ?? false }) } }],
              usage: { prompt_tokens: 120, completion_tokens: 8, total_tokens: 128 },
            };
          }
          return { choices: [{ message: { content: '{"skillNames": []}' } }] };
        },
      },
    },
  };
  const manager = new SessionManager({
    projectRoot: project,
    createOpenAIClient: () => ({ client: client as any, model: "deepseek-flash", thinkingEnabled: true }),
    getResolvedSettings: () => ({
      model: "deepseek-flash",
      history: { persistence: "none", maxBytes: 0 },
      // The plan is off by default; these tests turn it on unless they say otherwise.
      subagents: { ...DEFAULT_SUBAGENTS, autoPlan: true, ...options.subagents },
      qualityGate: { ...DEFAULT_QUALITY_GATE, enabled: false },
    }),
    renderMarkdown: (text) => text,
    onAssistantMessage: () => {},
  });
  t.after(() => {
    manager.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const internal = manager as any;
  internal.getProjectStorage = () => ({
    projectCode: "test",
    projectDir: path.join(root, "storage"),
    sessionsIndexPath: path.join(root, "storage", "sessions-index.json"),
  });
  internal.maybeGenerateSessionTitle = () => {};
  manager.listSkills = async () => [];
  const childRuns: Array<{ options: SessionManagerOptions; prompt: string }> = [];
  internal.createSubagentManager = (childOptions: SessionManagerOptions) => {
    const run = { options: childOptions, prompt: "" };
    childRuns.push(run);
    const usage = { prompt_tokens: 2000, completion_tokens: 300, total_tokens: 2300 };
    return {
      handleUserPrompt: async (prompt: { text: string }) => {
        run.prompt = prompt.text;
      },
      getActiveSessionId: () => "child",
      getSession: () => ({
        status: "completed",
        assistantReply: options.plan ?? "Approach: add a limit.\n1. Change src/orders.js and test it with npm test.",
        failReason: null,
        usage,
        usagePerModel: { "deepseek-v4-pro": { ...usage, total_reqs: 2 } },
      }),
      interruptActiveSession: () => {},
      dispose: () => {},
    };
  };
  const shown: SessionMessage[] = [];
  internal.onAssistantMessage = (message: SessionMessage) => shown.push(message);

  const activate = internal.runSessionIterations;
  internal.runSessionIterations = async () => {};
  const id = await manager.createSession({ text: options.request, planMode: options.planMode === true });
  internal.runSessionIterations = activate;

  const requests: string[][] = [];
  const replies = options.replies ?? [{ content: "done" }];
  let index = 0;
  internal.requestSessionCompletion = async () => {
    requests.push(manager.listSessionMessages(id).map((message) => message.content ?? ""));
    const reply = replies[Math.min(index++, replies.length - 1)];
    const message =
      "updatePlan" in reply
        ? {
            content: "",
            tool_calls: [
              {
                id: `call-${index}`,
                type: "function",
                function: { name: "UpdatePlan", arguments: JSON.stringify({ plan: reply.updatePlan }) },
              },
            ],
          }
        : { content: reply.content };
    return { choices: [{ message }] };
  };
  const planFeedback = () =>
    manager.listSessionMessages(id).filter((message: SessionMessage) => message.meta?.isPlanFeedback);
  return { manager, id, internal, requests, childRuns, classifierRequests, planFeedback, shown };
}

const LARGE = "Add pagination to the orders API with a maximum page size and tests";

test("a large task gets a plan from deepseek-v4-pro before the agent's first step", async (t) => {
  const f = await fixture(t, { request: LARGE, needsPlan: true, plan: "Approach: X.\n1. Change src/orders.js." });

  assert.equal(f.classifierRequests.length, 1);
  const [classifier] = f.classifierRequests;
  assert.equal(classifier.messages[1].content, LARGE, "the classifier sees the request word for word");
  assert.equal(classifier.response_format?.type, "json_object");
  assert.deepEqual(classifier.thinking, { type: "disabled" }, "the classifier does not think");

  assert.equal(f.childRuns.length, 1);
  const [run] = f.childRuns;
  assert.equal(run.options.createOpenAIClient().model, "deepseek-v4-pro");
  assert.ok(run.options.getResolvedSettings().permissions?.deny.includes("write-in-cwd"), "the planner is read-only");
  assert.match(run.prompt, /plan how to implement the task/);
  assert.ok(run.prompt.includes(LARGE));

  const [feedback] = f.planFeedback();
  assert.equal(feedback.visible, false, "the plan is for the model, not a chat message");
  assert.match(feedback.content ?? "", /planning subagent on deepseek-v4-pro/);
  assert.match(feedback.content ?? "", /1\. Change src\/orders\.js\./);
  assert.match(feedback.content ?? "", /UpdatePlan/);
  assert.ok(
    f.shown.some((message) => /deepseek-v4-pro/.test(message.content ?? "")),
    "the user sees that a plan is being written"
  );

  await f.manager.activateSession(f.id);
  assert.ok(
    f.requests[0].some((content) => content.includes("1. Change src/orders.js.")),
    "the agent receives the plan"
  );
  const usage = f.manager.getSession(f.id)?.usagePerModel as Record<string, { total_tokens: number }>;
  assert.equal(usage["deepseek-v4-pro"].total_tokens, 2300, "the planner's tokens count in the session");
});

test("a task the classifier calls small runs without a plan", async (t) => {
  const f = await fixture(t, { request: LARGE, needsPlan: false });
  assert.equal(f.classifierRequests.length, 1);
  assert.equal(f.childRuns.length, 0);
  assert.deepEqual(f.planFeedback(), []);
});

test("short requests, plan mode and autoPlan off skip the classifier", async (t) => {
  const short = await fixture(t, { request: "fix the typo", needsPlan: true });
  assert.equal(short.classifierRequests.length, 0);
  const planMode = await fixture(t, { request: LARGE, needsPlan: true, planMode: true });
  assert.equal(planMode.classifierRequests.length, 0, "in plan mode the agent writes the plan itself");
  const off = await fixture(t, { request: LARGE, needsPlan: true, subagents: { autoPlan: false } });
  assert.equal(off.classifierRequests.length, 0);
  const disabled = await fixture(t, { request: LARGE, needsPlan: true, subagents: { enabled: false } });
  assert.equal(disabled.classifierRequests.length, 0);
});

test("a classifier error leaves the task unplanned instead of failing it", async (t) => {
  const f = await fixture(t, { request: LARGE, needsPlan: "error" });
  assert.equal(f.childRuns.length, 0);
  assert.deepEqual(f.planFeedback(), []);
  await f.manager.activateSession(f.id);
  assert.equal(f.manager.getSession(f.id)?.status, "completed");
});

test("a planned task with steps left undone is sent back once, then allowed to finish", async (t) => {
  const f = await fixture(t, {
    request: LARGE,
    needsPlan: true,
    replies: [
      { updatePlan: "- [x] read the code\n- [ ] add the limit\n- [ ] write the tests" },
      { content: "done" },
      { content: "still done" },
    ],
  });
  await f.manager.activateSession(f.id);
  const feedback = f.planFeedback();
  assert.equal(feedback.length, 2, "the plan, then one reminder");
  assert.match(feedback[1].content ?? "", /steps that are not done/);
  assert.match(feedback[1].content ?? "", /- \[ \] add the limit/);
  assert.match(feedback[1].content ?? "", /- \[ \] write the tests/);
  assert.equal(f.requests.length, 3, "the agent got one more turn after the reminder, and no more");
  assert.equal(f.manager.getSession(f.id)?.status, "completed");
});

test("a planned task whose task list is all done finishes without a reminder", async (t) => {
  const f = await fixture(t, {
    request: LARGE,
    needsPlan: true,
    replies: [{ updatePlan: "- [x] read the code\n- [x] add the limit" }, { content: "done" }],
  });
  await f.manager.activateSession(f.id);
  assert.equal(f.planFeedback().length, 1);
  assert.equal(f.requests.length, 2);
});
