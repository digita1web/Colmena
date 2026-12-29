import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { execFileSync } from "node:child_process";
import { GitFileHistory } from "../common/file-history";

const git = (gitDir: string, args: string[], input?: string) =>
  execFileSync("git", [`--git-dir=${gitDir}`, ...args], { encoding: "utf8", input });

test("checkpoints saved before 0.9.8, with the old manifest name, can still be restored", (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "colmena-file-history-legacy-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const workspace = path.join(root, "project");
  const gitDir = path.join(root, "history", ".git");
  fs.mkdirSync(workspace, { recursive: true });
  const file = path.join(workspace, "a.txt");
  fs.writeFileSync(file, "before\n");

  const history = new GitFileHistory(workspace, gitDir);
  const sessionId = "11111111-1111-4111-8111-111111111111";
  history.ensureSession(sessionId);
  const checkpoint = history.recordCheckpoint(sessionId, [file], "checkpoint");
  assert.ok(checkpoint);

  // The same checkpoint as an older version wrote it: the manifest under .deepcode-file-history.json.
  const tree = git(gitDir, ["ls-tree", "-z", `${checkpoint}^{tree}`]);
  assert.match(tree, /\.colmena-file-history\.json/);
  const legacyTree = git(
    gitDir,
    ["mktree", "-z"],
    tree.replace(".colmena-file-history.json", ".deepcode-file-history.json")
  ).trim();
  const legacy = execFileSync(
    "git",
    [`--git-dir=${gitDir}`, "commit-tree", legacyTree, "-p", checkpoint!, "-m", "legacy"],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@t",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@t",
      },
    }
  ).trim();

  fs.writeFileSync(file, "after\n");
  history.restore(sessionId, legacy);
  assert.equal(fs.readFileSync(file, "utf8"), "before\n");
});
