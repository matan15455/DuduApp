// Local calendar-date helpers ("YYYY-MM-DD"), shared by the personal and team
// schedule engines. Noon avoids DST edge cases when parsing.
export const iso = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
export const parse = (day) => new Date(`${day}T12:00:00`);
export function addDays(day, count) {
  const d = parse(day);
  d.setDate(d.getDate() + count);
  return iso(d);
}
export function addMonth(day, count) {
  const d = parse(day);
  const n = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + count);
  d.setDate(
    Math.min(n, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()),
  );
  return iso(d);
}
export function diffDays(a, b) {
  const x = parse(a),
    y = parse(b);
  return (
    (Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()) -
      Date.UTC(y.getFullYear(), y.getMonth(), y.getDate())) /
    86400000
  );
}
