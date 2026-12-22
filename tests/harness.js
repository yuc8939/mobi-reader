// tests/harness.js — minimal zero-dependency test harness
'use strict';
const tests = [];

function test(name, fn) { tests.push({ name, fn }); }

function assert(cond, msg) {
  if (!cond) throw new Error('assert failed: ' + (msg || ''));
}

function assertEq(actual, expected, msg) {
  if (actual !== expected) {
    throw new Error((msg ? msg + ' — ' : 'assertEq — ') +
      'actual=' + JSON.stringify(actual) + ' expected=' + JSON.stringify(expected));
  }
}

// Run every registered test (in order) and report. Resolves true iff all pass.
async function finish(label) {
  let pass = 0, fail = 0;
  for (const t of tests) {
    try {
      await t.fn();
      pass++;
      console.log('  PASS ' + t.name);
    } catch (e) {
      fail++;
      console.log('  FAIL ' + t.name);
      console.log(String((e && e.stack) || e).split('\n').slice(0, 6)
        .map((l) => '       ' + l).join('\n'));
    }
  }
  console.log(label + ' -> ' + pass + ' passed, ' + fail + ' failed');
  return fail === 0;
}

module.exports = { test, assert, assertEq, finish };
