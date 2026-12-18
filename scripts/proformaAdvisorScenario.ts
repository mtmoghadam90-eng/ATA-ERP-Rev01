import { orderTableEvidence, referencedLine, catalogueContains } from "../src/utils/agentHandoff";
import { unrecordedDifferences, advisorTechnicalPatch } from "../src/utils/proformaAdvisorPatch";
import { normalizeSuggestion } from "../src/utils/advisorSuggestion";
import assert from "node:assert/strict";
import { advisorPriceBeforeTax } from "../src/utils/proformaAdvisorPricing";
import { advisorId } from "../src/server/services/assistant/proformaAdvisorSession";

assert.equal(advisorPriceBeforeTax(80, 20, true), 100);
assert.equal(advisorPriceBeforeTax(72, 20, false, 10), 100);
assert.equal(advisorPriceBeforeTax(72, 20, false, 100), null);
assert.equal(advisorPriceBeforeTax(8, 30, false), 11.43);
assert.equal(advisorPriceBeforeTax(80, 0, true), 80);
for (const [cost, margin] of [[undefined, 20], [0, 20], [80, Infinity], [80, 100], [80, -1]] as const) {
  assert.equal(advisorPriceBeforeTax(cost, margin, true), null);
}
assert.equal(advisorId("6af9fdb2-a3dc-8191-8a17-2f3936a16071"), true);
for (const invalid of [null, "", "../../project", "a".repeat(37), {}]) assert.equal(advisorId(invalid), false);
assert.equal(referencedLine("برای ردیف دوم قیمت بده"), 2);
assert.equal(referencedLine("ردیف ۱۲ را برگردان"), 12);
assert.equal(referencedLine("حاشیه ۲۰ درصد"), undefined);
assert.equal(catalogueContains("TX-316", "TX-316-L"), false);
assert.equal(catalogueContains("TX-316", "Model TX-316 (25 bar)"), true);
assert.equal(catalogueContains("TX", "TX-316 or TX"), true);
const parts = [{ code: "TX", quote: "TX Transmitter", location: "p1" }, { code: "F", separator: "-", quote: "F Flange", location: "p2" }];
assert.equal(orderTableEvidence("TX-F", parts, "TX Transmitter F Flange", "doc")?.length, 2);
assert.equal(orderTableEvidence("TX-F", parts, "TX Transmitter G Flange", "doc"), undefined);
assert.equal(orderTableEvidence("TX-G", parts, "TX Transmitter F Flange", "doc"), undefined);
const diffs = unrecordedDifferences("Body: SS316L", "Body: SS304", []);
assert.equal(diffs.length, 1);
assert.equal(unrecordedDifferences("Body: SS316L", "Body: SS304", diffs).length, 0);
console.log("Proforma advisor: input scope and pre-tax pricing assertions passed.");


const proposal = normalizeSuggestion({ productName: "TX", productId: "p-1", variantId: "v-1", match: "exact",
  specs: [{ label: "Body", value: "SS316" }], orderCode: "TX-316-2F",
  sources: [{ field: "orderCode", file: "manual.pdf", location: "2" }],
  deviations: [{ requested: "SS316L", offered: "SS316" }],
});
assert.ok("error" in advisorTechnicalPatch({ productName: "Another", productId: "p-1", variantId: "v-2" }, proposal));
assert.ok("error" in advisorTechnicalPatch({ productName: "Different product", productId: "p-2" }, proposal));
assert.equal(normalizeSuggestion({ orderCode: "UNVERIFIED" }).orderCode, undefined);
const changed = advisorTechnicalPatch({ productName: "old", productCode: "OLD" }, proposal);
assert.ok("patch" in changed);
assert.equal(changed.patch.productCode, "TX-316-2F");
assert.equal(changed.patch.unitPriceRIYAL, 0);
assert.equal(changed.patch.deviations?.[0].requested, "SS316L");
const sameSku = advisorTechnicalPatch({ productName: "TX", productId: "p-1", variantId: "v-1" }, proposal);
assert.ok("patch" in sameSku);
assert.equal(sameSku.patch.productCode, undefined);
assert.match(sameSku.patch.techSpecs || "", /Order code: TX-316-2F/);
