import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeReasoningDetails, readReasoningDetails, type ReasoningDetail } from "../common/reasoning-details";

test("mergeReasoningDetails joins streamed pieces of the same block by index", () => {
  const gathered: ReasoningDetail[] = [];
  mergeReasoningDetails(gathered, [
    { type: "reasoning.text", text: "Let me ", index: 0, format: "anthropic-claude-v1" },
  ]);
  mergeReasoningDetails(gathered, [{ type: "reasoning.text", text: "check.", index: 0 }]);
  mergeReasoningDetails(gathered, [{ type: "reasoning.text", signature: "sig-123", index: 0 }]);
  mergeReasoningDetails(gathered, [{ type: "reasoning.encrypted", data: "abc", index: 1 }]);
  mergeReasoningDetails(gathered, undefined);
  mergeReasoningDetails(gathered, ["junk", null]);
  assert.deepEqual(gathered, [
    { type: "reasoning.text", text: "Let me check.", index: 0, format: "anthropic-claude-v1", signature: "sig-123" },
    { type: "reasoning.encrypted", data: "abc", index: 1 },
  ]);
});

test("mergeReasoningDetails numbers pieces without an index in arrival order", () => {
  const gathered: ReasoningDetail[] = [];
  mergeReasoningDetails(gathered, [
    { type: "reasoning.summary", summary: "a" },
    { type: "reasoning.text", text: "b" },
  ]);
  assert.deepEqual(
    gathered.map((block) => block.index),
    [0, 1]
  );
});

test("readReasoningDetails keeps only non-empty arrays of objects", () => {
  assert.equal(readReasoningDetails(undefined), null);
  assert.equal(readReasoningDetails([]), null);
  assert.equal(readReasoningDetails(["x"]), null);
  assert.deepEqual(readReasoningDetails([{ type: "reasoning.text" }]), [{ type: "reasoning.text" }]);
});
