/** Spanish public holidays (national + Comunidad de Madrid), by date, for the
 *  driver schedule. Regional dates follow the usual Madrid calendar; anything
 *  else a project observes comes from roster "holiday" days. */
function easter(year: number): Date {
  // Anonymous Gregorian algorithm.
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}
const iso = (d: Date) => d.toISOString().slice(0, 10);

export function spainHolidays(year: number): Record<string, string> {
  const e = easter(year);
  const shift = (n: number) => iso(new Date(e.getTime() + n * 86400000));
  const list: Record<string, string> = {
    [`${year}-01-01`]: "New Year's Day · Año Nuevo",
    [`${year}-01-06`]: "Epiphany · Reyes",
    [shift(-3)]: "Holy Thursday · Jueves Santo",
    [shift(-2)]: "Good Friday · Viernes Santo",
    [`${year}-05-01`]: "Labour Day · Día del Trabajo",
    [`${year}-05-02`]: "Madrid Day · Día de la Comunidad",
    [`${year}-08-15`]: "Assumption · Asunción",
    [`${year}-10-12`]: "National Day · Fiesta Nacional",
    [`${year}-11-01`]: "All Saints · Todos los Santos",
    [`${year}-12-06`]: "Constitution Day · Constitución",
    [`${year}-12-08`]: "Immaculate Conception · Inmaculada",
    [`${year}-12-25`]: "Christmas · Navidad",
  };
  // Madrid moves a fixed national holiday that falls on a Sunday to the
  // Monday (e.g. Constitution Day 2026 → Mon 7 Dec).
  for (const [d, name] of Object.entries({ ...list })) {
    const day = new Date(d + "T00:00:00Z");
    if (day.getUTCDay() === 0 && !/Easter|Santo/.test(name)) {
      const monday = iso(new Date(day.getTime() + 86400000));
      if (!list[monday]) list[monday] = `${name} (moved)`;
    }
  }
  return list;
}

/** Holidays between two dates (inclusive), keyed by YYYY-MM-DD. */
export function holidaysBetween(from: string, to: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++)
    for (const [d, name] of Object.entries(spainHolidays(y))) if (d >= from && d <= to) out[d] = name;
  return out;
}
