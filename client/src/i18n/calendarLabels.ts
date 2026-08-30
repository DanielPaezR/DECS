import type { TFunction } from "i18next";
import { getMonthIndex, getWeekdayIndex } from "../utils/calendarLocale";

/**
 * Nombres de dia/mes traducidos via i18next (common.json → calendar.*),
 * indexados por getWeekdayIndex/getMonthIndex — ver calendarLocale.ts para
 * el porque de no usar Intl/toLocaleDateString aca.
 */
export function weekdayShort(t: TFunction, date: Date): string {
  const days = t("calendar.weekdaysShort", { ns: "common", returnObjects: true }) as string[];
  return days[getWeekdayIndex(date)];
}

export function weekdayLong(t: TFunction, date: Date): string {
  const days = t("calendar.weekdaysLong", { ns: "common", returnObjects: true }) as string[];
  return days[getWeekdayIndex(date)];
}

export function monthShort(t: TFunction, date: Date): string {
  const months = t("calendar.monthsShort", { ns: "common", returnObjects: true }) as string[];
  return months[getMonthIndex(date)];
}

export function monthLong(t: TFunction, date: Date): string {
  const months = t("calendar.monthsLong", { ns: "common", returnObjects: true }) as string[];
  return months[getMonthIndex(date)];
}
