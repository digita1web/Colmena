import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getCompletedProposedPlan,
  getImplementationPrompt,
  PLAN_IMPLEMENTATION_CHOICES,
} from "../common/plan-implementation";
import { getLanguage, setLanguage } from "../common/i18n";

test("plan choices have a shared order and labels", () => {
  assert.deepEqual(PLAN_IMPLEMENTATION_CHOICES, [
    { value: "implement", label: "implement this plan" },
    { value: "clear-context", label: "clear context and implement" },
    { value: "stay", label: "stay in Plan mode" },
    { value: "default", label: "switch to Default mode" },
  ]);
});

test("only a completed Plan request with a complete non-empty plan triggers the chooser", () => {
  const reply = "Here is the plan.\n<proposed_plan>\n# Plan\n\n- Verify the change\n</proposed_plan>";
  assert.equal(getCompletedProposedPlan(true, "completed", reply), "# Plan\n\n- Verify the change");
  assert.equal(getCompletedProposedPlan(false, "completed", reply), null);
  for (const status of ["processing", "pending", "waiting_for_user", "ask_permission", "interrupted", "failed", null]) {
    assert.equal(getCompletedProposedPlan(true, status, reply), null);
  }
  for (const text of [null, "", "No plan", "<proposed_plan>Partial", "<proposed_plan>\n </proposed_plan>"]) {
    assert.equal(getCompletedProposedPlan(true, "completed", text), null);
  }
});

test("plan choices follow the interface language, and a plan in Spanish is implemented in Spanish", () => {
  const before = getLanguage();
  const env = process.env.COLMENA_LANGUAGE;
  try {
    // The environment variable wins over setLanguage, as it does for users.
    process.env.COLMENA_LANGUAGE = "es";
    setLanguage("es");
    assert.deepEqual(
      PLAN_IMPLEMENTATION_CHOICES.map((choice) => choice.label),
      ["implementar este plan", "limpiar el contexto e implementar", "seguir en modo plan", "volver al modo normal"]
    );
  } finally {
    if (env === undefined) delete process.env.COLMENA_LANGUAGE;
    else process.env.COLMENA_LANGUAGE = env;
    setLanguage(before);
  }
  assert.equal(
    getImplementationPrompt("Agregar la paginación: así se evitará más tráfico, según el diseño, ¿sí?"),
    "Implementa el plan."
  );
  assert.equal(getImplementationPrompt("Add pagination to the list."), "Implement the plan.");
});
