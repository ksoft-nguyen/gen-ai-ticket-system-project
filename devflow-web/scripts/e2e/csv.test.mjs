import test from "node:test";
import assert from "node:assert/strict";
import { parseCsv } from "./csv.mjs";
test("CSV preserves escaped quotes, embedded newlines, commas and CRLF", () => {
  assert.deepEqual(
    parseCsv('ID,Title,Expected\r\nA,"Two, parts","Line 1\nLine ""2"""\r\n'),
    [{ ID: "A", Title: "Two, parts", Expected: 'Line 1\nLine "2"' }],
  );
});
test("CSV rejects truncated, ambiguous or inconsistent input", () => {
  for (const source of ["A,B\nx", "A,A\nx,y", 'A\n"missing', 'A\n"done"bad'])
    assert.throws(() => parseCsv(source));
});
