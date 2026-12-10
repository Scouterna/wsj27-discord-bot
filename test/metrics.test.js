import { test } from "node:test";
import assert from "node:assert/strict";
import { Registry, escapeLabelValue, serveMetrics } from "../src/metrics.js";

test("a counter renders HELP, TYPE and one line per label set", () => {
  const r = new Registry();
  const c = r.counter("x_total", "Things", ["area"]);
  c.inc({ area: "ist" });
  c.inc({ area: "ist" }, 2);
  c.inc({ area: "cmt" });
  assert.equal(
    r.render(),
    ["# HELP x_total Things", "# TYPE x_total counter", 'x_total{area="ist"} 3', 'x_total{area="cmt"} 1', ""].join(
      "\n",
    ),
  );
});

test("a metric without labels renders without braces", () => {
  const r = new Registry();
  r.gauge("up", "Up").set({}, 1);
  assert.match(r.render(), /^up 1$/m);
});

test("label values escape backslash, quote and newline", () => {
  assert.equal(escapeLabelValue('a\\b"c\nd'), 'a\\\\b\\"c\\nd');
});

test("a counter cannot go down, and a missing label is a bug", () => {
  const c = new Registry().counter("x_total", "X", ["area"]);
  assert.throws(() => c.inc({ area: "a" }, -1), /cannot decrease/);
  assert.throws(() => c.inc({}), /missing label/);
});

test("replace drops label sets that are no longer there", () => {
  const r = new Registry();
  const g = r.gauge("g", "G", ["troop"]);
  g.replace([{ labels: { troop: "01" }, value: 3 }]);
  g.replace([{ labels: { troop: "02" }, value: 1 }]);
  const out = r.render();
  assert.doesNotMatch(out, /troop="01"/);
  assert.match(out, /g\{troop="02"\} 1/);
});

test("collectors run before each render, and a throwing one does not hide the rest", () => {
  const r = new Registry();
  const g = r.gauge("g", "G");
  let n = 0;
  r.collect(() => {
    throw new Error("boom");
  });
  r.collect(() => g.set({}, ++n));
  const original = console.error;
  console.error = () => {};
  try {
    assert.match(r.render(), /^g 1$/m);
    assert.match(r.render(), /^g 2$/m);
  } finally {
    console.error = original;
  }
});

test("duplicate and invalid names are refused", () => {
  const r = new Registry();
  r.gauge("a", "A");
  assert.throws(() => r.gauge("a", "A"), /duplicate/);
  assert.throws(() => r.gauge("bad-name", "B"), /invalid metric name/);
});

test("the server answers /metrics and nothing else", async () => {
  const r = new Registry();
  r.gauge("up", "Up").set({}, 1);
  const original = console.log;
  console.log = () => {};
  const server = serveMetrics(r, 0);
  console.log = original;
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  try {
    const ok = await fetch(`http://127.0.0.1:${port}/metrics`);
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get("content-type"), /version=0\.0\.4/);
    assert.match(await ok.text(), /^up 1$/m);
    const other = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(other.status, 404);
  } finally {
    server.close();
  }
});
