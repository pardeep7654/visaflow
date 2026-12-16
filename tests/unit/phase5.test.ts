import { describe, expect, it } from "vitest";
import { TASK_TRANSITIONS } from "@/lib/finance/constants";
import { allocateToInstalments, computeInvoice, computeLine, fiscalYearOf, formatDocumentNumber, gstTypeFor, rateToDecimal } from "@/lib/finance/gst";
import { divRoundHalfUp, formatAmount, fromPaise, toPaise } from "@/lib/finance/money";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import {
  billableServiceSchema,
  expenseSchema,
  financeSettingsSchema,
  gstRate,
  invoiceDraftSchema,
  paymentSchema,
  refundSchema,
} from "@/lib/validations/finance";
import { taskSchema } from "@/lib/validations/tasks";

describe("money in integer paise", () => {
  it("parses and prints exactly, without floating point", () => {
    expect(toPaise("1234.5")).toBe(123450);
    expect(toPaise("0.1")).toBe(10);
    expect(toPaise(0.1 + 0.2)).toBe(30); // number input is rounded to 2 decimals first
    expect(toPaise({ toString: () => "99999999.99" })).toBe(9_999_999_999);
    expect(fromPaise(123450)).toBe("1234.50");
    expect(fromPaise(5)).toBe("0.05");
    expect(fromPaise(-5)).toBe("-0.05");
    expect(() => toPaise("1.234")).toThrow();
    expect(() => toPaise("abc")).toThrow();
  });
  it("rounds half up and formats Indian grouping", () => {
    expect(divRoundHalfUp(5n, 2n)).toBe(3n);
    expect(divRoundHalfUp(4n, 2n)).toBe(2n);
    expect(divRoundHalfUp(149n, 100n)).toBe(1n);
    expect(formatAmount(12_345_678_90)).toBe("1,23,45,678.90");
    expect(formatAmount(99_900)).toBe("999.00");
  });
});

describe("GST arithmetic", () => {
  it("chooses the GST type from the agency's explicit tax mode and the place of supply", () => {
    expect(gstTypeFor({ taxMode: "NOT_REGISTERED", agencyState: "Punjab", placeOfSupply: "Punjab" })).toBe("NONE");
    expect(gstTypeFor({ taxMode: "GST_REGISTERED", agencyState: "Punjab", placeOfSupply: "punjab" })).toBe("INTRA_STATE");
    expect(gstTypeFor({ taxMode: "GST_REGISTERED", agencyState: "Punjab", placeOfSupply: "Haryana" })).toBe("INTER_STATE");
  });

  it("splits intra-state tax into equal CGST + SGST and inter-state into IGST", () => {
    const intra = computeLine({ quantity: 1, unitPrice: "25000", gstRate: 18 }, "INTRA_STATE");
    expect(intra).toMatchObject({ taxable: 2_500_000, cgst: 225_000, sgst: 225_000, igst: 0, tax: 450_000, total: 2_950_000, cgstRateBp: 900, sgstRateBp: 900 });
    const inter = computeLine({ quantity: 1, unitPrice: "25000", gstRate: 18 }, "INTER_STATE");
    expect(inter).toMatchObject({ igst: 450_000, cgst: 0, sgst: 0, tax: 450_000, igstRateBp: 1800 });
    expect(computeLine({ quantity: 1, unitPrice: "25000", gstRate: 18 }, "NONE")).toMatchObject({ tax: 0, gstRateBp: 0, total: 2_500_000 });
  });

  it("uses the configured rate (no universal 18%) and rounds each component to the paisa", () => {
    expect(computeLine({ quantity: 1, unitPrice: "1000", gstRate: 5 }, "INTRA_STATE")).toMatchObject({ cgst: 2500, sgst: 2500 });
    expect(computeLine({ quantity: 1, unitPrice: "1000", gstRate: 0 }, "INTRA_STATE")).toMatchObject({ tax: 0 });
    // 99.99 × 3 = 299.97; 9% of 299.97 = 26.9973 → 27.00 each half
    expect(computeLine({ quantity: 3, unitPrice: "99.99", gstRate: 18 }, "INTRA_STATE")).toMatchObject({ taxable: 29_997, cgst: 2_700, sgst: 2_700 });
    // Fractional quantity: 2.5 × 333.33 = 833.325 → 833.33
    expect(computeLine({ quantity: "2.5", unitPrice: "333.33", gstRate: 0 }, "NONE").taxable).toBe(83_333);
    expect(rateToDecimal(1800)).toBe("18.00");
    expect(rateToDecimal(5)).toBe("0.05");
  });

  it("totals mixed-rate invoices exactly", () => {
    const { totals } = computeInvoice(
      [
        { quantity: 1, unitPrice: "30000", gstRate: 18 },
        { quantity: 2, unitPrice: "1500", gstRate: 5 },
        { quantity: 1, unitPrice: "2000", gstRate: 0 },
      ],
      "INTRA_STATE",
    );
    expect(totals).toEqual({ subtotal: 3_500_000, cgst: 277_500, sgst: 277_500, igst: 0, tax: 555_000, total: 4_055_000 });
  });

  it("uses the Indian financial year (April–March, IST) and ≤16-character numbers", () => {
    expect(fiscalYearOf(new Date("2027-03-31T18:00:00Z"))).toBe("2026-27"); // 31 Mar 23:30 IST
    expect(fiscalYearOf(new Date("2027-03-31T18:30:00Z"))).toBe("2027-28"); // 1 Apr 00:00 IST
    expect(fiscalYearOf(new Date("2099-12-31T00:00:00Z"))).toBe("2099-00");
    const n = formatDocumentNumber("RCPT", "2026-27", 12);
    expect(n).toBe("RCPT/26-27/0012");
    expect(n.length).toBeLessThanOrEqual(16);
  });
});

describe("instalment allocation", () => {
  it("applies net payments oldest-first and is deterministic after refunds", () => {
    const amounts = [50_000, 30_000, 20_000];
    expect(allocateToInstalments(0, amounts).map((a) => a.status)).toEqual(["PENDING", "PENDING", "PENDING"]);
    expect(allocateToInstalments(65_000, amounts)).toEqual([
      { paid: 50_000, status: "PAID" },
      { paid: 15_000, status: "PARTIALLY_PAID" },
      { paid: 0, status: "PENDING" },
    ]);
    expect(allocateToInstalments(100_000, amounts).every((a) => a.status === "PAID")).toBe(true);
    // After a refund the net amount shrinks and the schedule re-opens.
    expect(allocateToInstalments(40_000, amounts)[0]).toEqual({ paid: 40_000, status: "PARTIALLY_PAID" });
    expect(allocateToInstalments(-1, amounts)[0]!.status).toBe("PENDING");
  });
});

describe("Phase 5 permissions", () => {
  it("adds 4 permissions (40 in total) with the approved defaults; counsellors get no finance access", () => {
    expect(PERMISSIONS).toHaveLength(41); // + automation:manage (Phase 7)
    for (const p of ["payments:refund", "invoices:void", "expenses:manage"] as const) {
      expect(hasPermission("ACCOUNTANT", p)).toBe(true);
      expect(hasPermission("ADMIN", p)).toBe(true);
    }
    expect(hasPermission("BRANCH_MANAGER", "tasks:read_all")).toBe(true);
    expect(hasPermission("BRANCH_MANAGER", "expenses:manage")).toBe(true);
    expect(hasPermission("BRANCH_MANAGER", "payments:refund")).toBe(false);
    for (const p of ["payments:read", "payments:manage", "payments:refund", "invoices:void", "expenses:manage", "reports:view", "tasks:read_all"] as const) {
      expect(hasPermission("COUNSELLOR", p)).toBe(false);
    }
  });
});

describe("Phase 5 validation", () => {
  const id = "0196f2a0-0000-7000-8000-000000000001";
  it("GST rates are explicit, bounded and splittable", () => {
    for (const ok of ["18", "5", "0", "28", "40", "1.5", "0.1", 12]) expect(gstRate.safeParse(ok).success).toBe(true);
    for (const bad of ["", "-1", "101", "18.555", "0.25", "abc"]) expect(gstRate.safeParse(bad).success).toBe(false);
  });
  it("finance settings require an explicit tax mode and the accountant-review confirmation", () => {
    const base = { taxMode: "GST_REGISTERED", documentTitle: "Tax Invoice", invoicePrefix: "inv", receiptPrefix: "RCPT", refundPrefix: "RF", paymentTermsDays: "7" };
    expect(financeSettingsSchema.safeParse(base).success).toBe(false);
    expect(financeSettingsSchema.safeParse({ ...base, confirmReviewed: true }).data?.invoicePrefix).toBe("INV");
    expect(financeSettingsSchema.safeParse({ ...base, taxMode: undefined, confirmReviewed: true }).success).toBe(false);
    expect(financeSettingsSchema.safeParse({ ...base, invoicePrefix: "INVOICE", confirmReviewed: true }).success).toBe(false);
  });
  it("payments and refunds must be positive; tasks link to one record", () => {
    expect(paymentSchema.safeParse({ invoiceId: id, amount: "0", method: "UPI", receivedOn: "2027-01-01" }).success).toBe(false);
    expect(refundSchema.safeParse({ paymentId: id, amount: "10", method: "UPI", refundedOn: "2027-01-01", reason: "" }).success).toBe(false);
    expect(taskSchema.safeParse({ title: "Call back", leadId: id, studentId: id }).success).toBe(false);
  });

  const cases: [string, { parse: (v: unknown) => unknown }, unknown][] = [
    ["finance settings", financeSettingsSchema, { taxMode: "NOT_REGISTERED", documentTitle: " Invoice ", invoicePrefix: "inv", receiptPrefix: "rc", refundPrefix: "rf", paymentTermsDays: "15", bankDetails: "", upiId: "", footerNote: "", confirmReviewed: true }],
    ["service", billableServiceSchema, { name: "Visa file processing", sacCode: "998311", gstRate: "18", defaultPrice: "25000" }],
    ["invoice draft", invoiceDraftSchema, { studentId: id, applicationId: "", placeOfSupply: "Punjab", notes: "", lines: [{ description: "Counselling", quantity: "1", unitPrice: "5000", gstRate: "18", sacCode: "" }], instalments: [{ dueDate: "2027-02-01", amount: "5900" }] }],
    ["payment", paymentSchema, { invoiceId: id, amount: "1500.5", method: "UPI", reference: "", receivedOn: "2027-01-10", notes: "" }],
    ["refund", refundSchema, { paymentId: id, amount: "500", method: "BANK_TRANSFER", reference: "", refundedOn: "2027-01-12", reason: "Visa refused" }],
    ["expense", expenseSchema, { branchId: id, category: "RENT", description: "Office rent", amount: "30000", spentOn: "2027-01-01", vendor: "", reference: "", notes: "" }],
    ["task", taskSchema, { title: "Collect IELTS TRF", description: "", priority: "HIGH", dueAt: "2027-01-10T10:00:00.000Z", assignedMembershipId: "", studentId: id }],
  ];
  it.each(cases)("%s schema is idempotent", (_n, schema, input) => {
    const once = schema.parse(input);
    expect(schema.parse(once)).toEqual(once);
  });
});

describe("task workflow", () => {
  it("done and cancelled tasks can only be reopened", () => {
    expect(TASK_TRANSITIONS.DONE).toEqual(["OPEN"]);
    expect(TASK_TRANSITIONS.CANCELLED).toEqual(["OPEN"]);
  });
});

describe("amount in words (Indian system)", () => {
  it("uses crore / lakh / thousand", async () => {
    const { amountInWords } = await import("@/server/finance/pdf");
    expect(amountInWords(2_950_000)).toBe("Twenty Nine Thousand Five Hundred Rupees Only");
    expect(amountInWords(1_234_567_850)).toBe("One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Rupees and Fifty Paise Only");
    expect(amountInWords(5)).toBe("Five Paise Only");
    expect(amountInWords(0)).toBe("Zero Rupees Only");
  });
});

