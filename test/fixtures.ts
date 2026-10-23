// All values are obviously fake. EIN 00-0000000 is a placeholder, not a real taxpayer.
export const base941 = () => ({
  filer: { ein: "00-0000000", businessName: "Test Co Mock" },
  taxYear: 2025,
  quarter: 1,
  numberOfEmployees: 5,
  wages: 100000,
  fitWithheld: 10000,
  ssWages: 100000,
  medicareWages: 100000,
  totalDeposits: 25300,
  depositSchedule: "monthly",
  monthlyLiability: { month1: 8433.33, month2: 8433.33, month3: 8433.34 },
});

export const base940 = () => ({
  filer: { ein: "00-0000000", businessName: "Test Co Mock" },
  taxYear: 2025,
  stateCode: "ZZ".replace("ZZ", "CA"),
  totalPayments: 50000,
  exemptPayments: 5000,
  paymentsOverWageBase: 25000,
  futaDeposited: 120,
});

export const base944 = () => ({
  filer: { ein: "00-0000000", businessName: "Test Co Mock" },
  taxYear: 2025,
  wages: 5000,
  fitWithheld: 0,
  ssWages: 5000,
  medicareWages: 5000,
  totalDeposits: 765,
  depositSchedule: "lessThan2500",
});

// ---- Part 1 additions: all values obviously fake ----
export const hdr941 = () => ({ softwareId: "25990001", etin: "00001", testIndicator: "test" as const });
export const hdr944 = () => ({ softwareId: "25880001", etin: "00001", testIndicator: "test" as const });

export const base941X = () => ({
  filer: { ein: "00-0000000", businessName: "Test Co Mock" },
  taxYear: 2025,
  quarter: 1,
  processType: "adjustment" as const,
  ssWages: { corrected: 110000, previous: 100000 },
  medicareWages: { corrected: 110000, previous: 100000 },
  dateDiscovered: "2026-01-15",
  explanation: "Fake test correction of wages",
});

export const bank = () => ({ routing: "000000000", account: "0000", accountType: "checking" as const });

export const base4868 = () => ({
  taxYear: 2025,
  taxpayer: { ssn: "000-00-0000", firstName: "Test", lastName: "Person", address: { line1: "1 Mock St", city: "Nowhere", state: "ZZ", zip: "00000" } },
  estimatedTaxLiability: 5000,
  totalPayments: 5000,
});

export const base7004 = () => ({
  filer: { ein: "00-0000000", businessName: "Test Co Mock", address: { line1: "1 Mock St", city: "Nowhere", state: "ZZ", zip: "00000" } },
  returnType: "1120",
  taxYear: 2026,
  taxPeriodEnd: "2026-12-31",
  tentativeTotalTax: 10000,
  totalPayments: 10000,
});
