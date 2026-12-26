/**
 * Talks to the code intelligence worker (see code-intel-worker.ts). The worker starts on first use
 * and is shared by every session in the process. When the worker file is not there (tests, or a
 * build without it), the features turn themselves off and the agent works as before.
 */
import fs from "fs";
import path from "path";
import { Worker } from "worker_threads";
import type { CheckResult, CodeIntel, PackageLookup } from "./code-intel";

export type CodeIntelRequest =
  | { id: number; op: "check"; projectRoot: string; file: string; before: string | null; after: string }
  | { id: number; op: "lookup"; projectRoot: string; fromDir: string; name: string; symbol?: string };

/** A request before it gets its id; distributes over the union so each variant keeps its fields. */
type RequestBody = CodeIntelRequest extends infer R ? (R extends unknown ? Omit<R, "id"> : never) : never;

export type CodeIntelResponse = { id: number; result?: unknown; error?: string };

type Pending = { resolve: (value: unknown) => void; timer: NodeJS.Timeout };

export const WORKER_FILE = "code-intel-worker.cjs";

/** The worker file beside the bundle: dist/ for the terminal (code may sit in dist/chunks/), out/ for VS Code. */
export function findWorkerFile(): string | null {
  if (typeof __dirname === "undefined") return null;
  for (const dir of [__dirname, path.dirname(__dirname)]) {
    const candidate = path.join(dir, WORKER_FILE);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export class CodeIntelClient {
  private worker: Worker | null = null;
  private broken = false;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();

  constructor(
    private readonly workerFile: string | null = findWorkerFile(),
    /** Runs the compiler in this thread instead; only for tests. */
    private readonly inline?: CodeIntel
  ) {}

  get available(): boolean {
    return Boolean(this.inline) || (!this.broken && this.workerFile !== null);
  }

  /** Type errors an edit introduced; null when the check is unavailable, failed or took too long. */
  async check(
    projectRoot: string,
    file: string,
    before: string | null,
    after: string,
    timeoutMs: number
  ): Promise<CheckResult | null> {
    if (this.inline) return this.inline.checkFile(projectRoot, file, before, after);
    return (await this.request({ op: "check", projectRoot, file, before, after }, timeoutMs)) as CheckResult | null;
  }

  async lookup(
    projectRoot: string,
    fromDir: string,
    name: string,
    symbol: string | undefined,
    timeoutMs: number
  ): Promise<PackageLookup | null> {
    if (this.inline) return this.inline.lookupPackage(projectRoot, fromDir, name, symbol);
    return (await this.request(
      { op: "lookup", projectRoot, fromDir, name, symbol },
      timeoutMs
    )) as PackageLookup | null;
  }

  dispose(): void {
    for (const [, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.resolve(null);
    }
    this.pending.clear();
    void this.worker?.terminate();
    this.worker = null;
  }

  /** Forgets a request; with none left, the worker stops holding the process open. */
  private settle(id: number): void {
    this.pending.delete(id);
    if (this.pending.size === 0) this.worker?.unref();
  }

  private start(): Worker | null {
    if (this.worker) return this.worker;
    if (this.broken || !this.workerFile) return null;
    try {
      // Large projects need memory for their types; the limit keeps a runaway check from taking the machine.
      const worker = new Worker(this.workerFile, { resourceLimits: { maxOldGenerationSizeMb: 2048 } });
      worker.on("message", (response: CodeIntelResponse) => {
        const pending = this.pending.get(response.id);
        if (!pending) return;
        this.settle(response.id);
        clearTimeout(pending.timer);
        pending.resolve(response.error ? null : response.result);
      });
      const fail = () => {
        // A crash (out of memory, a compiler bug) turns the features off for this process.
        this.broken = true;
        this.worker = null;
        this.dispose();
      };
      worker.on("error", fail);
      worker.on("exit", (code) => {
        if (code !== 0) fail();
        else this.worker = null;
      });
      // Idle, the worker must not keep `colmena -p` from exiting; it is ref'd only while a request
      // waits (see settle). This comes after the listeners, because adding one refs it again.
      worker.unref();
      this.worker = worker;
      return worker;
    } catch {
      this.broken = true;
      return null;
    }
  }

  private request(body: RequestBody, timeoutMs: number): Promise<unknown> {
    const worker = this.start();
    if (!worker) return Promise.resolve(null);
    const id = this.nextId++;
    return new Promise((resolve) => {
      // On timeout the answer is dropped but the worker keeps going: the first check of a big
      // project builds its program, and the next checks reuse it.
      const timer = setTimeout(() => {
        this.settle(id);
        resolve(null);
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      // A pending promise alone does not keep Node running: without this, `colmena -p` would exit
      // in the middle of a turn while the worker is still answering.
      worker.ref();
      worker.postMessage({ ...body, id } as CodeIntelRequest);
    });
  }
}

let shared: CodeIntelClient | null = null;

export function getCodeIntelClient(): CodeIntelClient {
  shared ??= new CodeIntelClient();
  return shared;
}

/** Replaces the shared client; tests pass one that runs inline. */
export function setCodeIntelClient(client: CodeIntelClient | null): void {
  shared?.dispose();
  shared = client;
}
