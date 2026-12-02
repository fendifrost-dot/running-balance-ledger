import { describe, expect, it } from "vitest";
import { parseCsvStatement } from "@/lib/statement-parser";

describe("parseCsvStatement", () => {
  it("parses separate deposit and withdrawal columns and infers starting balance", () => {
    const csv = [
      "Date,Description,Deposit,Withdrawal,Balance",
      "2026-03-01,Payroll Direct Deposit,2000.00,,4500.00",
      '2026-03-02,"Rent, Apt 4B",,1200.00,3300.00',
      "2026-03-03,Coffee Shop,,6.50,3293.50",
    ].join("\n");

    const result = parseCsvStatement(csv);
    expect(result.startingBalance).toBe(2500);
    expect(result.transactions).toEqual([
      { item: "Payroll Direct Deposit", deposit: 2000, withdrawal: 0 },
      { item: "Rent, Apt 4B", deposit: 0, withdrawal: 1200 },
      { item: "Coffee Shop", deposit: 0, withdrawal: 6.5 },
    ]);
  });

  it("parses a single signed amount column including parenthesized withdrawals", () => {
    const csv = [
      "Item,Amount",
      'Starting Balance,"$1,000.00"',
      "Client Payment,$450.25",
      "Electric Utility,-82.40",
      "Streaming Service,($15.99)",
    ].join("\n");

    const result = parseCsvStatement(csv);
    expect(result.startingBalance).toBe(1000);
    expect(result.transactions).toEqual([
      { item: "Client Payment", deposit: 450.25, withdrawal: 0 },
      { item: "Electric Utility", deposit: 0, withdrawal: 82.4 },
      { item: "Streaming Service", deposit: 0, withdrawal: 15.99 },
    ]);
  });
});