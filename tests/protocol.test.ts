import assert from "node:assert/strict";
import { test } from "node:test";
import {
  gitOperation,
  MAX_ADVERTISEMENT_BRANCHES,
  MAX_ADVERTISEMENT_BYTES,
  MalformedAdvertisementError,
  OversizedAdvertisementError,
  parseRefs,
  UnsupportedAdvertisementError,
} from "../src/modules/git/protocol";

test("only allowlisted smart HTTP methods and endpoints are accepted", () => {
  assert.equal(gitOperation("GET", "info/refs", "git-upload-pack"), "read");
  assert.equal(gitOperation("GET", "info/refs", "git-receive-pack"), "write");
  assert.equal(gitOperation("POST", "git-receive-pack", null), "write");
  assert.equal(gitOperation("POST", "git-upload-pack", null), "read");
  for (const [method, path, service] of [
    ["DELETE", "info/refs", "git-upload-pack"],
    ["GET", "HEAD", null],
    ["POST", "git-receive-pack", "git-upload-pack"],
    ["GET", "info/refs", "other"],
  ] as const)
    assert.equal(gitOperation(method, path, service), null);
});

const encoder = new TextEncoder();
const hash = "a".repeat(40);
const otherHash = "B".repeat(40);
const zero = "0".repeat(40);
const packet = (text: string) =>
  (encoder.encode(text).length + 4).toString(16).padStart(4, "0") + text;
const advertisement = (...records: string[]) =>
  encoder.encode(`${records.map(packet).join("")}0000`);
const branch = `${hash} refs/heads/main\0multi_ack object-format=sha1\n`;
const preamble = `${packet("# service=git-upload-pack\n")}0000`;

function rejectsMalformed(bytes: Uint8Array, label?: string) {
  assert.throws(() => parseRefs(bytes), MalformedAdvertisementError, label);
}

test("parses raw and Smart HTTP v0/v1 without external client negotiation", () => {
  for (const envelope of ["", preamble]) {
    for (const version of ["", packet("version 1\n"), packet("version 1")]) {
      assert.deepEqual(parseRefs(encoder.encode(`${envelope + version + packet(branch)}0000`)), [
        { name: "main", hash },
      ]);
    }
  }
  // LF is optional, lengths are hexadecimal (including uppercase digits).
  const payload = advertisement(`${hash} refs/heads/main`);
  const header = encoder.encode(new TextDecoder().decode(payload.subarray(0, 4)).toUpperCase());
  payload.set(header);
  assert.deepEqual(parseRefs(payload), [{ name: "main", hash }]);
});

test("preserves Unicode, slashes and exact names; excludes HEAD and tags including peeled tags", () => {
  assert.deepEqual(
    parseRefs(
      advertisement(
        `${hash} HEAD\0symref=HEAD:refs/heads/feat/日本語 multi_ack\n`,
        `${hash} refs/heads/feat/日本語\n`,
        `${otherHash} refs/heads/emoji/🚀\n`,
        `${hash} refs/heads/cafe\u0301\n`,
        `${hash} refs/tags/v1\n`,
        `${otherHash} refs/tags/v1^{}\n`,
        `${hash} refs/notes/review\n`,
      ),
    ),
    [
      { name: "feat/日本語", hash },
      { name: "emoji/🚀", hash: otherHash },
      { name: "cafe\u0301", hash },
    ],
  );
  assert.deepEqual(parseRefs(advertisement(`${hash} HEAD`, `${hash} refs/tags/v1`)), []);
});

for (const [label, separator] of [
  ["U+2028", "\u2028"],
  ["U+2029", "\u2029"],
] as const) {
  test(`preserves ${label} in branch names`, () => {
    const name = `feat/before${separator}after`;
    assert.deepEqual(parseRefs(advertisement(`${hash} refs/heads/${name}\n`)), [{ name, hash }]);
  });

  test(`accepts ${label} in symref targets`, () => {
    const name = `feat/before${separator}after`;
    assert.deepEqual(
      parseRefs(
        advertisement(
          `${hash} HEAD\0symref=HEAD:refs/heads/${name} multi_ack\n`,
          `${hash} refs/heads/${name}\n`,
        ),
      ),
      [{ name, hash }],
    );
    // Isolate capability parsing from the branch-record regression.
    assert.deepEqual(
      parseRefs(advertisement(`${hash} HEAD\0symref=HEAD:refs/heads/${name}\n`)),
      [],
    );
  });
}

test("still rejects ASCII controls in branches and symref targets", () => {
  // NUL and spaces delimit capabilities; their framing is covered separately.
  for (const codepoint of [...Array.from({ length: 31 }, (_, index) => index + 1), 127]) {
    const name = `feat/before${String.fromCharCode(codepoint)}after`;
    rejectsMalformed(advertisement(`${hash} refs/heads/${name}\n`), `branch ASCII ${codepoint}`);
    rejectsMalformed(
      advertisement(`${hash} HEAD\0symref=HEAD:refs/heads/${name}\n`),
      `symref ASCII ${codepoint}`,
    );
  }
});

test("accepts a valid empty-repository capability sentinel", () => {
  const sentinel = `${packet(`${zero} capabilities^{}\0multi_ack object-format=sha1\n`)}0000`;
  for (const envelope of ["", preamble]) {
    for (const version of ["", packet("version 1\n")]) {
      assert.deepEqual(parseRefs(encoder.encode(envelope + version + sentinel)), []);
    }
  }
  for (const records of [
    [`${zero} capabilities^{}`],
    [`${hash} capabilities^{}\0multi_ack`],
    [`${zero} capabilities^{}\0multi_ack`, `${hash} refs/heads/main`],
    [`${hash} HEAD`, `${zero} capabilities^{}\0multi_ack`],
    [`${zero} refs/heads/main\0multi_ack`],
  ])
    rejectsMalformed(advertisement(...records));
});

test("accepts complete flush-only empty upload-pack v0/v1 advertisements", () => {
  // Stock git upload-pack --advertise-refs emits this form for an empty repo.
  for (const envelope of ["", preamble]) {
    for (const version of ["", packet("version 1\n")]) {
      assert.deepEqual(parseRefs(encoder.encode(`${envelope}${version}0000`)), []);
      rejectsMalformed(encoder.encode(`${envelope}${version}`));
      rejectsMalformed(encoder.encode(`${envelope}${version}0000trailing`));
    }
  }
});

test("rejects non-hex headers, all control packets, invalid sizes and truncated data", () => {
  for (const text of [
    "",
    "0",
    "000",
    "0008aa",
    "0g08aaaa",
    "00 8aaaa",
    "+008aaaa",
    "-008aaaa",
    "0x08aaaa",
    "Ｇ008aaaa",
    "0001",
    "0002",
    "0003",
    "0004",
    "ffff",
    "fff1",
    preamble,
    `${packet("# service=git-upload-pack\n") + packet(branch)}0000`,
    `${packet("# service=git-receive-pack\n")}0000${packet(branch)}0000`,
  ])
    rejectsMalformed(encoder.encode(text), JSON.stringify(text));
  const complete = encoder.encode(`${preamble + packet("version 1\n") + packet(branch)}0000`);
  for (let size = 0; size < complete.length; size++) {
    rejectsMalformed(complete.subarray(0, size), `truncation at ${size}`);
  }
});

test("never returns a valid prefix when later records, controls or trailing bytes are invalid", () => {
  for (const suffix of [
    "0001",
    "0002",
    "0003",
    "0004",
    "xyz0",
    "0008aa",
    `${packet("not a ref")}0000`,
    "0000x",
    "00000000",
    `0000${packet(branch)}`,
  ])
    rejectsMalformed(encoder.encode(packet(branch) + suffix), suffix);
  rejectsMalformed(advertisement(branch, `${hash} refs/heads/main`));
  rejectsMalformed(advertisement(branch, `${hash} refs/tags/missing^{}`));
});

test("uses fatal UTF-8 decoding without silently stripping a BOM", () => {
  const prefix = encoder.encode(`${hash} refs/heads/`);
  for (const invalid of [[0xff], [0xc0, 0xaf], [0xe2, 0x82], [0xed, 0xa0, 0x80]]) {
    const payload = Uint8Array.from([...prefix, ...invalid]);
    const header = encoder.encode((payload.length + 4).toString(16).padStart(4, "0"));
    rejectsMalformed(Uint8Array.from([...header, ...payload, ...encoder.encode("0000")]));
  }
  rejectsMalformed(advertisement(`\ufeff${hash} refs/heads/main`));
  rejectsMalformed(encoder.encode(`${packet("# service=git-upload-pack\xff\n")}0000`));
});

test("rejects illegal capability placement, NULs, whitespace and controls", () => {
  for (const records of [
    [branch, `${hash} refs/heads/next\0multi_ack`],
    [`${hash} refs/heads/main\0multi_ack\0side-band`],
    [`${hash} refs/heads/main\0`],
    [`${hash} refs/heads/main\0multi_ack  side-band`],
    [`${hash} refs/heads/main\0 multi_ack`],
    [`${hash} refs/heads/main\0multi_ack `],
    [`${hash} refs/heads/main\0multi_ack\r`],
    [`${hash} refs/heads/main\0multi_ack\tthin-pack`],
    [`${hash} refs/heads/main\0agent=日本語`],
    [`${hash} refs/heads/main\0object-format=`],
    [`${hash} refs/heads/main\0symref`],
    [`${hash} refs/heads/main\0symref=HEAD:refs/heads/a..b`],
    [`${hash} refs/heads/main\0symref=HEAD`],
    [`${hash} refs/heads/main\0multi_ack\n\n`],
    [`${hash}\0 refs/heads/main`],
  ])
    rejectsMalformed(advertisement(...records));
});

test("validates SHA-1 and Git ref syntax without trimming names", () => {
  for (const objectId of ["a".repeat(39), "a".repeat(41), "g".repeat(40), "", ` ${hash}`]) {
    rejectsMalformed(advertisement(`${objectId} refs/heads/main`), objectId);
  }
  for (const name of [
    "main",
    "head",
    "refs/heads/",
    "refs/heads//main",
    "refs/heads/.main",
    "refs/heads/a/.b",
    "refs/heads/main.lock",
    "refs/heads/a.lock/b",
    "refs/heads/a..b",
    "refs/heads/main.",
    "refs/heads/a@{b",
    "refs/heads/a~b",
    "refs/heads/a^b",
    "refs/heads/a:b",
    "refs/heads/a?b",
    "refs/heads/a*b",
    "refs/heads/a[b",
    "refs/heads/a\\b",
    "refs/heads/a b",
    "refs/heads/main ",
    "refs/heads/a\tb",
    "refs/heads/a\nb",
    "refs/heads/main\r",
    "refs/heads/a\x01b",
    "refs/heads/a\x7fb",
    "refs/heads/main^{}",
    "refs/tags/v1^{}",
  ])
    rejectsMalformed(advertisement(`${hash} ${name}\n`), JSON.stringify(name));
});

test("reports unsupported protocol versions and object formats explicitly", () => {
  for (const bytes of [
    encoder.encode(`${packet("version 2\n") + packet("ls-refs\n")}0000`),
    encoder.encode(`${preamble + packet("version 2\n")}0000`),
    encoder.encode(`${packet("version 3\n")}0000`),
    advertisement(`${hash} refs/heads/main\0object-format=sha256`),
    advertisement(`${"a".repeat(64)} refs/heads/main`),
    advertisement(branch, `${"a".repeat(64)} refs/tags/v1`),
  ])
    assert.throws(() => parseRefs(bytes), UnsupportedAdvertisementError);
});

test("bounds branches at 1000 and does not count tags or HEAD as branches", () => {
  const records = Array.from(
    { length: MAX_ADVERTISEMENT_BRANCHES },
    (_, index) => `${hash} refs/heads/branch-${index}\n`,
  );
  assert.equal(
    parseRefs(advertisement(`${hash} HEAD`, ...records, `${hash} refs/tags/v1`)).length,
    1000,
  );
  assert.throws(
    () => parseRefs(advertisement(...records, `${hash} refs/heads/one-too-many`)),
    (error: unknown) => error instanceof OversizedAdvertisementError && error.limit === "branches",
  );
});

test("accepts exactly 1 MiB and rejects one byte more before parsing", () => {
  const records = Array.from({ length: 17 }, (_, index) => {
    const size = index < 16 ? 65520 : MAX_ADVERTISEMENT_BYTES - 16 * 65520 - 4;
    const prefix = `${hash} refs/other/${index}/`;
    return `${prefix + "a".repeat(size - 4 - prefix.length - 1)}\n`;
  });
  const exact = advertisement(...records);
  assert.equal(exact.length, MAX_ADVERTISEMENT_BYTES);
  assert.deepEqual(parseRefs(exact), []);
  assert.throws(
    () => parseRefs(Uint8Array.from([...exact, 0])),
    (error: unknown) => error instanceof OversizedAdvertisementError && error.limit === "bytes",
  );
  // A single pkt-line cannot exceed Git's 65520-byte maximum even below 1 MiB.
  rejectsMalformed(advertisement(`${hash} refs/other/${"a".repeat(65521 - 4 - 52)}`));
});
