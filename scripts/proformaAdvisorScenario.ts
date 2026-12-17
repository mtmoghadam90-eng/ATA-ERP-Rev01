import assert from "node:assert/strict";
import { advisorPriceBeforeTax } from "../src/utils/proformaAdvisorPricing";
import { advisorId } from "../src/server/services/assistant/proformaAdvisorSession";

assert.equal(advisorPriceBeforeTax(80, 20, true), 100);
assert.equal(advisorPriceBeforeTax(8, 30, false), 11.43);
assert.equal(advisorPriceBeforeTax(80, 0, true), 80);
for (const [cost, margin] of [[undefined, 20], [0, 20], [80, Infinity], [80, 100], [80, -1]] as const) {
  assert.equal(advisorPriceBeforeTax(cost, margin, true), null);
}
assert.equal(advisorId("6af9fdb2-a3dc-8191-8a17-2f3936a16071"), true);
for (const invalid of [null, "", "../../project", "a".repeat(37), {}]) assert.equal(advisorId(invalid), false);
console.log("Proforma advisor: input scope and pre-tax pricing assertions passed.");
