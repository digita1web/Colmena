import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createRequire } from "node:module";
import sharp from "sharp";
import {
  buildNpmInvocation,
  SHARP_REGISTRY,
  buildSharpInstallArgs,
  createSharpLoader,
  type SharpInstallProgress,
} from "../sharp-loader.js";

const tempDirs: string[] = [];
const require = createRequire(import.meta.url);
const sharpPackagePath = path.join(path.dirname(require.resolve("sharp")), "..", "package.json");
const SHARP_VERSION: string = JSON.parse(fs.readFileSync(sharpPackagePath, "utf8")).version;

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Sharp loader reuses a CLI installation without notifying or installing", async () => {
  const storageRoot = createTempDir("deepcode-sharp-loader-cli-");
  let notificationCount = 0;
  let installCount = 0;
  const loader = createSharpLoader(
    {
      workspaceRoot: storageRoot,
      storageRoot,
      sharpVersion: SHARP_VERSION,
      notifyInstalling: async (task) => {
        notificationCount += 1;
        return await task(() => {});
      },
    },
    {
      findCliAnchors: () => ["cli-package.json"],
      loadSharpFromAnchor: (anchor) => (anchor === "cli-package.json" ? sharp : null),
      installSharp: async () => {
        installCount += 1;
      },
    }
  );

  assert.equal(await loader(), sharp);
  assert.equal(notificationCount, 0);
  assert.equal(installCount, 0);
});

test("Sharp loader installs once for concurrent first calls and reuses the cache", async () => {
  const storageRoot = createTempDir("deepcode-sharp-loader-cache-");
  let installed = false;
  let notificationCount = 0;
  let installCount = 0;
  const progressUpdates: SharpInstallProgress[] = [];
  const loader = createSharpLoader(
    {
      workspaceRoot: storageRoot,
      storageRoot,
      sharpVersion: SHARP_VERSION,
      notifyInstalling: async (task) => {
        notificationCount += 1;
        return await task((progress) => progressUpdates.push(progress));
      },
    },
    {
      findCliAnchors: () => [],
      loadSharpFromAnchor: () => (installed ? sharp : null),
      installSharp: async (_installRoot, _version, report) => {
        installCount += 1;
        report({ percent: 20, message: "Downloading..." });
        report({ percent: 90, message: "Installing..." });
        installed = true;
      },
    }
  );

  const [first, second] = await Promise.all([loader(), loader()]);
  const third = await loader();

  assert.equal(first, sharp);
  assert.equal(second, sharp);
  assert.equal(third, sharp);
  assert.equal(notificationCount, 1);
  assert.equal(installCount, 1);
  assert.deepEqual(
    progressUpdates.map(({ percent }) => percent),
    [10, 20, 90, 95, 100]
  );
});

test("Sharp loader retries installation after a failure", async () => {
  const storageRoot = createTempDir("deepcode-sharp-loader-retry-");
  let installed = false;
  let installCount = 0;
  const loader = createSharpLoader(
    {
      workspaceRoot: storageRoot,
      storageRoot,
      sharpVersion: SHARP_VERSION,
      notifyInstalling: async (task) => await task(() => {}),
    },
    {
      findCliAnchors: () => [],
      loadSharpFromAnchor: () => (installed ? sharp : null),
      installSharp: async () => {
        installCount += 1;
        if (installCount === 1) {
          throw new Error("offline");
        }
        installed = true;
      },
    }
  );

  await assert.rejects(loader(), /offline/);
  assert.equal(await loader(), sharp);
  assert.equal(installCount, 2);
});

test("Sharp installs from the official npm registry", () => {
  const args = buildSharpInstallArgs("/tmp/sharp", SHARP_VERSION);

  assert.deepEqual(args.slice(-5), ["--registry", SHARP_REGISTRY, "--prefix", "/tmp/sharp", `sharp@${SHARP_VERSION}`]);
});

test("Windows npm invocation runs npm.cmd through the shell", () => {
  const invocation = buildNpmInvocation(["root", "-g"], "win32", "npm.cmd");

  assert.equal(invocation.shell, true);
  assert.deepEqual(invocation.args, []);
  assert.equal(invocation.command, 'npm.cmd "root" "-g"');
});

test("Windows npm invocation quotes arguments so paths with spaces survive the shell", () => {
  const invocation = buildNpmInvocation(
    buildSharpInstallArgs("C:\\Users\\Some User\\AppData\\Roaming\\Code\\User\\globalStorage\\sharp", SHARP_VERSION),
    "win32",
    "npm.cmd"
  );

  assert.match(invocation.command, /--prefix" "C:\\Users\\Some User\\/);
});

test("Posix npm invocation keeps an argv list without a shell", () => {
  const invocation = buildNpmInvocation(["root", "-g"], "darwin", "npm");

  assert.deepEqual(invocation, { command: "npm", args: ["root", "-g"], shell: false });
});

test("Sharp tests run against the declared dependency version", () => {
  assert.equal(sharp.versions.sharp, SHARP_VERSION);
});

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

test("Sharp is never loaded from the open workspace, and npm is resolved outside it", () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-ws-"));
  try {
    fs.mkdirSync(path.join(workspace, "node_modules", "@vegamo", "deepcode-cli"), { recursive: true });
    fs.writeFileSync(path.join(workspace, "node_modules", "@vegamo", "deepcode-cli", "package.json"), "{}");
    const anchors: string[] = [];
    const loader = createSharpLoader(
      {
        workspaceRoot: workspace,
        storageRoot: workspace,
        sharpVersion: SHARP_VERSION,
        notifyInstalling: async (task) => task(() => {}),
      },
      {
        loadSharpFromAnchor: (anchor) => {
          anchors.push(anchor);
          return sharp;
        },
      }
    );
    return loader().then(() => {
      assert.ok(anchors.length > 0);
      assert.ok(
        anchors.every((anchor) => !anchor.startsWith(path.join(workspace, "node_modules"))),
        `no anchor in the workspace: ${anchors.join(", ")}`
      );
    });
  } finally {
    // The loader resolves synchronously up to the first anchor; cleanup after the assertion runs.
    setTimeout(() => fs.rmSync(workspace, { recursive: true, force: true }), 1000).unref();
  }
});

test("Sharp is not loaded through a CLI that resolves into the workspace (npm link of a checkout)", async () => {
  const workspace = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "colmena-ws-")));
  try {
    const cliPackage = path.join(workspace, "packages", "cli", "package.json");
    fs.mkdirSync(path.dirname(cliPackage), { recursive: true });
    fs.writeFileSync(cliPackage, "{}");
    const tried: string[] = [];
    const loader = createSharpLoader(
      {
        workspaceRoot: workspace,
        storageRoot: path.join(workspace, ".."),
        sharpVersion: SHARP_VERSION,
        notifyInstalling: async (task) => task(() => {}),
      },
      {
        findCliAnchors: () => [cliPackage],
        loadSharpFromAnchor: (anchor) => {
          tried.push(anchor);
          return sharp;
        },
      }
    );
    await loader();
    assert.equal(tried.includes(cliPackage), false);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});
