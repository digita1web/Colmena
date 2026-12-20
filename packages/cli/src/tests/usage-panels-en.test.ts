import { test } from "node:test";
import assert from "node:assert/strict";
import { setLanguage, t } from "@vegamo/deepcode-core";
import { formatInteger, formatPercent, formatUsd, formatUsageStatus } from "../ui/core/usage-format";
import { pruningOptions } from "../ui/components/SettingsDropdown";

// English interface; each test file runs in its own process.
process.env.COLMENA_LANGUAGE = "en";
setLanguage("en");

test("English numbers use comma grouping, a decimal point and no space before %", () => {
  assert.equal(formatInteger(1234567), "1,234,567");
  assert.equal(formatPercent(0.756), "76%");
  assert.equal(formatUsd(1234.5), "US$ 1,234.50");
  assert.equal(formatUsd(0.0123), "US$ 0.0123");
});

test("English texts are used for panels, menus and the status line", () => {
  assert.equal(t("usagePanel.title"), "Usage");
  assert.equal(formatUsageStatus({ requests: 1, costUsd: 0.5, cacheHitRate: 0.5 }), "cache 50% · ≈ US$ 0.5000");
  assert.deepEqual(
    pruningOptions().map((option) => option.label),
    ["On (recommended)", "Off"]
  );
});
