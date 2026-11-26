export interface CompanySettings {
  id: number;
  officeLatitude: number | null;
  officeLongitude: number | null;
  officeRadiusMeters: number;
  morningWindowStart: string;
  morningWindowEnd: string;
  afternoonWindowStart: string;
  afternoonWindowEnd: string;
  lunchStartTime: string;
  breakMinutes: number;
  // Decimal serializado como string (ej. "6.00"), % sobre el sueldo bruto.
  pensionRatePct: string;
  aovRatePct: string;
  azvRatePct: string;
  updatedAt: string;
}
