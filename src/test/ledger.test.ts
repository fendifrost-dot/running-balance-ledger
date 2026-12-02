import { describe, expect, it } from "vitest";
import { computeLedger, parseAmount, parseSignedAmount } from "@/lib/ledger";

describe("computeLedger", () => {
  it("calculates running balance, deposits total, and ending balance", () => {
    const result = computeLedger(1000, [
      { id: "1", item: "Paycheck", deposit: 500, withdrawal: 0 },
      { id: "2", item: "Rent", deposit: 0, withdrawal: 350.25 },
      { id: "3", item: "Refund", deposit: 45.5, withdrawal: 0 },
    ]);

    expect(result.depositsTotal).toBe(545.5);
    expect(result.withdrawalsTotal).toBe(350.25);
    expect(result.endingBalance).toBe(1195.25);
    expect(result.rows.map((r) => r.runningBalance)).toEqual([1500, 1149.75, 1195.25]);
  });

  it("recalculates ending balance when starting balance changes with no transactions", () => {
    const result = computeLedger(250.75, []);
    expect(result.depositsTotal).toBe(0);
    expect(result.endingBalance).toBe(250.75);
  });

  it("rejects negative and non-numeric transaction amounts", () => {
    expect(parseAmount("-10")).toBeNull();
    expect(parseAmount("abc")).toBeNull();
    expect(parseAmount("$1,234.50")).toBe(1234.5);
    expect(parseSignedAmount("-50.25")).toBe(-50.25);
  });
});