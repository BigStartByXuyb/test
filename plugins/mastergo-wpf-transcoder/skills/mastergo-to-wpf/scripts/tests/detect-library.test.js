#!/usr/bin/env node
"use strict";

// 自动选库回归：设计稿快照里的组件实例 → 每个库的命中数 → 选最高分；0 命中 / 并列 / 空库 / 无实例一律 fail-closed。
// 判据与映射生成器共用 lib/family-match.js（componentSet 与 match.property 两条命中路径都在这里过一遍）。

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const DETECT = path.join(__dirname, "..", "core", "detect-library.js");

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2), "utf8");
}

// 两个可用库（alpha 按组件集名命中，beta 按公开属性命中）+ 一个空库（占位，必须不参与候选）。
function makeWorld() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mg-detect-"));
  const libraries = path.join(root, "libraries");

  writeJson(path.join(libraries, "alpha", "library.json"), { id: "alpha", name: "甲库" });
  writeJson(path.join(libraries, "alpha", "components.json"), {
    componentTemplates: {
      match: { componentSet: true },
      emit: { kind: "buttonGroup" },
      variants: { V1: { componentSet: "方-icon", slots: [] } }
    }
  });
  writeJson(path.join(libraries, "alpha", "type-map.json"), { extends: "components.json" });

  writeJson(path.join(libraries, "beta", "library.json"), { id: "beta", name: "乙库" });
  writeJson(path.join(libraries, "beta", "components.json"), {
    componentTemplates: {
      match: { property: "属性 1" },
      emit: { kind: "controlButton" },
      variants: { "刀A": { slots: [] } }
    }
  });
  writeJson(path.join(libraries, "beta", "type-map.json"), { extends: "components.json" });

  writeJson(path.join(libraries, "empty", "library.json"), { id: "empty", name: "空库" });
  writeJson(path.join(libraries, "empty", "components.json"), { _meta: { note: "占位" } });
  writeJson(path.join(libraries, "empty", "type-map.json"), { extends: "components.json" });

  return { root, libraries };
}

function instance(id, name, properties) {
  return { id, type: "INSTANCE", name, componentInfo: { properties: properties || {} } };
}

function snapshot(root, name, children) {
  const file = path.join(root, name + ".json");
  writeJson(file, { dsl: { nodes: [{ id: "page", type: "FRAME", children }] } });
  return file;
}

function run(world, dsl) {
  const out = path.join(world.root, "result.json");
  const result = spawnSync(process.execPath, [DETECT, "--dsl", dsl, "--libraries", world.libraries, "--out", out], {
    encoding: "utf8"
  });
  return { status: result.status, stderr: result.stderr, result: result.status === 0 ? JSON.parse(fs.readFileSync(out, "utf8")) : null };
}

const world = makeWorld();
try {
  // 1) 组件集名命中：甲库
  const alphaDsl = snapshot(world.root, "alpha-dsl", [instance("i1", "方-icon")]);
  const alpha = run(world, alphaDsl);
  assert.strictEqual(alpha.status, 0, alpha.stderr);
  assert.strictEqual(alpha.result.library, "alpha");
  assert.strictEqual(alpha.result.total, 1);
  assert.deepStrictEqual(alpha.result.scores.map((item) => item.id).sort(), ["alpha", "beta"], "空库不得出现在候选里");
  assert.strictEqual(alpha.result.scores.find((item) => item.id === "beta").matched, 0);

  // 2) 公开属性命中：乙库（走 match.property，而不是 componentSet）
  const betaDsl = snapshot(world.root, "beta-dsl", [instance("i1", "随手起的名字", { "属性 1": "刀A" })]);
  const beta = run(world, betaDsl);
  assert.strictEqual(beta.status, 0, beta.stderr);
  assert.strictEqual(beta.result.library, "beta");

  // 3) 两库各命中一半：并列 → 失败，不猜
  const tieDsl = snapshot(world.root, "tie-dsl", [
    instance("i1", "方-icon"),
    instance("i2", "随手起的名字", { "属性 1": "刀A" })
  ]);
  const tie = run(world, tieDsl);
  assert.strictEqual(tie.status, 2, "并列必须失败");
  assert.match(tie.stderr, /并列/);

  // 4) 一个都不命中：失败，并给出每个库的命中数
  const noneDsl = snapshot(world.root, "none-dsl", [instance("i1", "没登记过的组件")]);
  const none = run(world, noneDsl);
  assert.strictEqual(none.status, 2);
  assert.match(none.stderr, /没有被任何已登记库命中/);
  assert.match(none.stderr, /alpha 0\/1/);
  assert.match(none.stderr, /beta 0\/1/);

  // 5) 没有组件实例：多个库时失败（判不出用哪个库）
  const emptyDsl = snapshot(world.root, "empty-dsl", [{ id: "t1", type: "TEXT", name: "标题" }]);
  const empty = run(world, emptyDsl);
  assert.strictEqual(empty.status, 2);
  assert.match(empty.stderr, /没有组件实例/);

  // 6) 只有一个可用库、也没有实例：就是它（不需要选）
  fs.rmSync(path.join(world.libraries, "beta"), { recursive: true, force: true });
  const single = run(world, emptyDsl);
  assert.strictEqual(single.status, 0, single.stderr);
  assert.strictEqual(single.result.library, "alpha");
  assert.strictEqual(single.result.total, 0);

  // 7) 只有一个可用库、但实例一个都没命中：仍然失败（空库/未登记时给出可执行的报错）
  const singleNone = run(world, noneDsl);
  assert.strictEqual(singleNone.status, 2);
  assert.match(singleNone.stderr, /alpha 0\/1/);
}
finally {
  fs.rmSync(world.root, { recursive: true, force: true });
}

console.log("PASS 自动选库（命中打分 / 并列与 0 命中 fail-closed / 空库不参与）回归测试");
