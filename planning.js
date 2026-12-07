// Les dates de présence sont des jours civils, y compris au changement d’heure.
export const WEEKDAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
export const WORKWEEK = [1, 2, 3, 4, 5];

export function parseLocal(value) {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(2000, 0, 1, 12);
  date.setFullYear(year, month - 1, day);
  return date;
}

export function fmtDate(date) {
  return [String(date.getFullYear()).padStart(4, '0'), String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')].join('-');
}

export function addDays(date, count) {
  const result = new Date(date);
  result.setHours(12, 0, 0, 0);
  result.setDate(result.getDate() + count);
  return result;
}

export function monday(date) {
  return addDays(date, -((date.getDay() + 6) % 7));
}

export function planPeriod(start, end, weekdays) {
  for (const value of [start, end]) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || fmtDate(parseLocal(value)) !== value) {
      return {error: 'Choisissez les dates de début et de fin.'};
    }
  }
  if (end < start) return {error: 'La date de fin doit suivre ou égaler la date de début.'};
  const days = new Set(weekdays);
  if (!days.size) return {error: 'Cochez au moins un jour de la semaine.'};

  const first = parseLocal(start);
  const span = (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
  let count = Math.floor(span / 7) * days.size;
  for (let offset = 0; offset < span % 7; offset++) {
    if (days.has((first.getDay() + offset) % 7)) count++;
  }
  if (!count) return {error: 'Aucun des jours cochés ne tombe dans cette période.'};

  return {start, end, count, dates() {
    const dates = [];
    for (let offset = 0, date = first; offset < span; offset++, date = addDays(date, 1)) {
      if (days.has(date.getDay())) dates.push(fmtDate(date));
    }
    return dates;
  }};
}
