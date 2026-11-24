import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  MAX_PUSH_REPORT_BYTES,
  PushProtocolError,
  parsePushCommands,
  parsePushReport,
  ZERO_OID,
} from "../src/modules/git/push-protocol";

const encoder = new TextEncoder();
const bytes = (value: string) => encoder.encode(value);
const pkt = (value: string) => (bytes(value).length + 4).toString(16).padStart(4, "0") + value;
const a = "a".repeat(40),
  b = "b".repeat(40);
const request = (caps = "report-status", ref = "refs/heads/main") =>
  bytes(`${pkt(`${ZERO_OID} ${a} ${ref}\0${caps}\n`)}0000`);
const parsed = (body: Uint8Array) => {
  const result = parsePushCommands(body);
  assert.ok(result);
  return result;
};
const status = (lines: string[]) =>
  bytes(`${lines.map((value) => pkt(`${value}\n`)).join("")}0000`);
const failure = (fn: () => unknown, reason = "malformed") =>
  assert.throws(fn, (e) => e instanceof PushProtocolError && e.reason === reason);

test("push commands parse incrementally through flush without interpreting PACK or push options", () => {
  const body = request(
    "report-status-v2 side-band-64k push-options object-format=sha1",
    "refs/heads/feature/λ\u2028",
  );
  for (let n = 0; n < body.length; n++)
    assert.equal(parsePushCommands(body.subarray(0, n)), undefined);
  const full = new Uint8Array(body.length + 2 * 1024 * 1024);
  full.set(body);
  full.set(bytes(`${pkt("option-value")}0000PACK`), body.length);
  const commands = parsed(full);
  assert.equal(commands.prefixLength, body.length);
  assert.equal(commands.report, "v2");
  assert.equal(commands.sideband, true);
  assert.deepEqual(commands.updates, [
    { ref: "refs/heads/feature/λ\u2028", oldOid: ZERO_OID, newOid: a },
  ]);
  assert.equal(
    parsed(bytes(pkt(`shallow ${b}\n`) + new TextDecoder().decode(body))).updates.length,
    1,
  );
});
test("push command validation rejects controls, duplicate refs, invalid IDs and unsupported object format", () => {
  for (const ref of [
    "refs/heads/../escape",
    "refs/heads/bad name",
    "refs/heads/main\n",
    "refs/heads/x\\y",
    "refs/heads/x.lock",
  ])
    failure(() => parsed(request("report-status", ref)));
  const command = pkt(`${ZERO_OID} ${a} refs/heads/main\n`);
  failure(() => parsePushCommands(bytes(`${command + command}0000`)));
  failure(() => parsePushCommands(bytes("0000")));
  failure(() => parsePushCommands(bytes("0001")));
  failure(() =>
    parsePushCommands(bytes(`${pkt(`${ZERO_OID} ${ZERO_OID} refs/heads/main\n`)}0000`)),
  );
  failure(() => parsed(request("object-format=sha256")), "unsupported");
  failure(() => parsePushCommands(bytes(pkt("push-cert\0report-status\n"))), "unsupported");
  failure(() => parsed(request("report-status\0bad")));
});
test("complete report distinguishes accepted and rejected refs independently of HTTP success", () => {
  const commands = parsed(
    bytes(
      pkt(`${ZERO_OID} ${a} refs/heads/main\0report-status\n`) +
        pkt(`${ZERO_OID} ${b} refs/heads/other\n`) +
        "0000",
    ),
  );
  const report = parsePushReport(
    status(["unpack ok", "ng refs/heads/main rejected", "ok refs/heads/other"]),
    commands,
  );
  assert.equal(report.unpacked, true);
  assert.deepEqual(
    report.results.map((r) => [r.ref, r.ok]),
    [
      ["refs/heads/main", false],
      ["refs/heads/other", true],
    ],
  );
  failure(() => parsePushReport(status(["unpack ok", "ok refs/heads/main"]), commands));
  failure(() =>
    parsePushReport(
      status(["unpack failed", "ok refs/heads/main", "ng refs/heads/other failed"]),
      commands,
    ),
  );
  assert.equal(
    parsePushReport(
      status(["unpack failed", "ng refs/heads/main failed", "ng refs/heads/other failed"]),
      commands,
    ).unpacked,
    false,
  );
});
test("sideband channel one carries nested report even across packet-header boundaries", () => {
  const commands = parsed(request("report-status-v2 side-band-64k"));
  const inner = new TextDecoder().decode(status(["unpack ok", "ok refs/heads/main"]));
  const wire = bytes(
    `${pkt("\x02progress\r") + pkt(`\x01${inner.slice(0, 2)}`) + pkt(`\x01${inner.slice(2)}`)}0000`,
  );
  assert.equal(parsePushReport(wire, commands).results[0].ok, true);
  failure(() => parsePushReport(bytes(`${pkt(`\x03${inner}`)}0000`), commands));
  failure(() => parsePushReport(wire.subarray(0, wire.length - 1), commands));
  failure(() => parsePushReport(bytes(`${new TextDecoder().decode(wire)}0000`), commands));
});
test("report v2 supports explicit rewritten refs and rejects contradictory or incomplete outcomes", () => {
  const commands = parsed(request("report-status-v2"));
  const report = parsePushReport(
    status([
      "unpack ok",
      "ok refs/heads/main",
      "option refname refs/heads/actual",
      `option old-oid ${ZERO_OID}`,
      `option new-oid ${b}`,
      "option forced-update",
    ]),
    commands,
  );
  assert.deepEqual(report.results, [
    { command: "refs/heads/main", ref: "refs/heads/actual", oldOid: ZERO_OID, newOid: b, ok: true },
  ]);
  for (const lines of [
    ["unpack ok", "ok refs/heads/unknown"],
    ["unpack ok", "ok refs/heads/main", "ok refs/heads/main"],
    ["unpack ok", "ng refs/heads/main no", "option refname refs/heads/actual"],
    ["unpack ok", "ok refs/heads/main", "option new-oid bad"],
  ])
    failure(() => parsePushReport(status(lines), commands));
  failure(() => parsePushReport(new Uint8Array(MAX_PUSH_REPORT_BYTES + 1), commands), "oversized");
  failure(
    () =>
      parsePushReport(status(["unpack ok", "ok refs/heads/main"]), { ...commands, report: null }),
    "unsupported",
  );
});
test("real Git receive-pack reports v2 sideband success and partial rejection", async () => {
  const root = await mkdtemp(join(tmpdir(), "simplerepos-git-wire-"));
  const local = join(root, "source"),
    remote = join(root, "remote.git");
  const git = (args: string[], cwd = root, input?: Uint8Array | string) =>
    execFileSync("git", args, {
      cwd,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Fixture",
        GIT_AUTHOR_EMAIL: "fixture@example.invalid",
        GIT_COMMITTER_NAME: "Fixture",
        GIT_COMMITTER_EMAIL: "fixture@example.invalid",
      },
      input,
      maxBuffer: 2 * 1024 * 1024,
      stdio: ["pipe", "pipe", "pipe"],
    });
  try {
    git(["init", "-q", local]);
    git(["init", "--bare", "-q", remote]);
    git(["config", "gc.auto", "0"], remote);
    git(["config", "user.name", "Fixture"], local);
    git(["config", "user.email", "fixture@example.invalid"], local);
    await writeFile(join(local, "file.txt"), "immutable content\n");
    git(["add", "file.txt"], local);
    git(["commit", "-qm", "Initial fixture"], local);
    const hash = git(["rev-parse", "HEAD"], local).toString().trim();
    const pack = git(["pack-objects", "--stdout", "--revs"], local, `${hash}\n`);
    const first = bytes(
      `${pkt(`${ZERO_OID} ${hash} refs/heads/main\0report-status-v2 side-band-64k\n`)}0000`,
    );
    const firstOutput = git(
      ["receive-pack", "--stateless-rpc", remote],
      root,
      Buffer.concat([first, pack]),
    );
    assert.equal(parsePushReport(firstOutput, parsed(first)).results[0].ok, true);
    const second = bytes(
      pkt(`${ZERO_OID} ${hash} refs/heads/main\0report-status-v2 side-band-64k\n`) +
        pkt(`${ZERO_OID} ${hash} refs/heads/other\n`) +
        "0000",
    );
    const secondOutput = git(
      ["receive-pack", "--stateless-rpc", remote],
      root,
      Buffer.concat([second, pack]),
    );
    assert.deepEqual(
      parsePushReport(secondOutput, parsed(second)).results.map((r) => [r.ref, r.ok]),
      [
        ["refs/heads/main", false],
        ["refs/heads/other", true],
      ],
    );
    assert.equal(git(["rev-parse", "refs/heads/other"], remote).toString().trim(), hash);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("stream prefix reader handles tiny chunks and preserves all post-flush bytes", async () => {
  const { PushCommandReader } = await import("../src/modules/git/push-protocol");
  const source = request();
  const reader = new PushCommandReader();
  for (let n = 0; n < source.length - 1; n++)
    assert.equal(reader.append(source.subarray(n, n + 1)), undefined);
  const tail = bytes("PACK-exact-binary-tail");
  const final = new Uint8Array(1 + tail.length);
  final[0] = source.at(-1) ?? 0;
  final.set(tail, 1);
  const result = reader.append(final);
  assert.ok(result);
  assert.deepEqual(result.prefix, source);
  assert.deepEqual(result.remainder, tail);
  reader.finish();
  const unfinished = new PushCommandReader();
  unfinished.append(source.subarray(0, 3));
  failure(() => unfinished.finish());
});

test("command byte budget includes preamble and never accepts an oversized prefix", async () => {
  const { MAX_PUSH_COMMAND_BYTES, PushCommandReader } = await import(
    "../src/modules/git/push-protocol"
  );
  const shallow = pkt(`shallow ${a}\n`);
  const oversized = bytes(
    shallow.repeat(Math.ceil(MAX_PUSH_COMMAND_BYTES / bytes(shallow).length)) +
      new TextDecoder().decode(request()),
  );
  failure(() => parsePushCommands(oversized), "oversized");
  failure(() => new PushCommandReader().append(oversized), "oversized");
});

test("native send-pack's leading capability separator is supported without whitespace normalization", () => {
  assert.equal(parsed(request(" report-status-v2 side-band-64k")).report, "v2");
  assert.equal(parsed(request(" report-status-v2 side-band-64k")).sideband, true);
  assert.equal(parsed(request("")).report, null);
  for (const caps of [
    " ",
    "  report-status",
    "\treport-status",
    " report-status  quiet",
    " report-status ",
  ])
    failure(() => parsed(request(caps)));
});
