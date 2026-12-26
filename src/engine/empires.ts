/**
 * Empires that held the same lands, for the timeline on an empire's answer card. Overlapping
 * empires (Achaemenid, Roman, Byzantine, Ottoman) are hard to tell apart by outline alone; their
 * order and their capitals are easier to hold than four separate dates.
 */

export type EmpireLike = {
  id: string;
  countries: readonly string[];
  period: readonly [number, number];
};

/** Shared countries, as a share of the smaller empire, for two empires to count as related. */
export const RELATED_SHARE = 0.5;

/**
 * This empire and every empire that shares at least half the countries of the smaller of the
 * two, oldest first (by start, then end).
 */
export function relatedEmpires<T extends EmpireLike>(empire: T, all: readonly T[]): T[] {
  const own = new Set(empire.countries);
  const related = all.filter((other) => {
    if (other.id === empire.id) return true;
    const shared = other.countries.filter((c) => own.has(c)).length;
    const smaller = Math.min(own.size, other.countries.length);
    return shared > 0 && smaller > 0 && shared / smaller >= RELATED_SHARE;
  });
  return related.sort((a, b) => a.period[0] - b.period[0] || a.period[1] - b.period[1]);
}

/** Where a period sits on an axis from `from` to `to`, as left offset and width from 0 to 1. */
export function spanOnAxis(
  period: readonly [number, number],
  from: number,
  to: number,
): { left: number; width: number } {
  const total = Math.max(1, to - from);
  return { left: (period[0] - from) / total, width: Math.max(0, period[1] - period[0]) / total };
}

/**
 * Capitals of the empires, where one city is well established. Mali is left out: its capital
 * is not known for certain.
 */
export const EMPIRE_CAPITALS: Record<string, { en: string; nb: string }> = {
  Q389688: { en: "Persepolis", nb: "Persepolis" },
  Q2277: { en: "Rome", nb: "Roma" },
  Q12544: { en: "Constantinople", nb: "Konstantinopel" },
  Q12560: { en: "Istanbul", nb: "Istanbul" },
  Q31929: { en: "Aachen", nb: "Aachen" },
  Q12557: { en: "Karakorum", nb: "Karakorum" },
  Q34266: { en: "St Petersburg", nb: "St. Petersburg" },
  Q206789: { en: "Koumbi Saleh", nb: "Koumbi Saleh" },
  Q202687: { en: "Gao", nb: "Gao" },
  Q201705: { en: "Angkor", nb: "Angkor" },
  Q2608489: { en: "Tenochtitlan", nb: "Tenochtitlan" },
  Q28573: { en: "Cusco", nb: "Cusco" },
  Q33296: { en: "Agra and Delhi", nb: "Agra og Delhi" },
  Q62943: { en: "Pataliputra", nb: "Pataliputra" },
  Q7209: { en: "Chang'an", nb: "Chang'an" },
  Q8733: { en: "Beijing", nb: "Beijing" },
  Q80702: { en: "Madrid", nb: "Madrid" },
  Q8680: { en: "London", nb: "London" },
};
