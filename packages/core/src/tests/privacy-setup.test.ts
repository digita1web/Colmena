import { test } from "node:test";
import assert from "node:assert/strict";
import * as net from "node:net";
import { detectTorPort, previewPrivacy, torInstall } from "../common/privacy/setup";

test("Tor is found on the first local port that answers, and not found when none does", async (t) => {
  const server = net.createServer((socket) => socket.end());
  const port = await new Promise<number>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve((server.address() as net.AddressInfo).port))
  );
  t.after(() => server.close());
  const closed = port === 65535 ? 65534 : port + 1;
  assert.equal(await detectTorPort([closed, port]), port);
  assert.equal(await detectTorPort([closed]), null);
});

test("the install command fits the system, and Windows gets the Tor Browser", () => {
  assert.deepEqual(torInstall("win32"), {
    kind: "download",
    url: "https://www.torproject.org/download/",
    system: "Windows",
  });
  assert.equal(torInstall("darwin").kind === "command" && torInstall("darwin").system, "macOS");
  const ubuntu = torInstall("linux", "ID=ubuntu\nID_LIKE=debian\n");
  assert.ok(ubuntu.kind === "command" && ubuntu.command.startsWith("sudo apt install"));
  const fedora = torInstall("linux", 'ID="fedora"\n');
  assert.ok(fedora.kind === "command" && fedora.command.startsWith("sudo dnf install"));
  const arch = torInstall("linux", "ID=arch\n");
  assert.ok(arch.kind === "command" && arch.command.startsWith("sudo pacman"));
});

test("the preview shows the text as the model would receive it", () => {
  const masked = previewPrivacy("Soy de Acme SAS, mi correo es ana@cliente.co", ["Acme SAS"]);
  assert.equal(masked.includes("ana@cliente.co"), false);
  assert.equal(masked.includes("Acme SAS"), false);
  assert.match(masked, /<EMAIL_ADDRESS_[0-9a-f]{10}>/);
});
