// 날짜·주차 계산
export const WD = ["일", "월", "화", "수", "목", "금", "토"];

export const pad = (n) => String(n).padStart(2, "0");
export const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

export function mondayOf(d) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const wd = (x.getDay() + 6) % 7; // 월=0
  return addDays(x, -wd);
}

// ISO 주차 (W51 등) — 목요일이 속한 해 기준
export function isoWeek(d) {
  const thu = addDays(mondayOf(d), 3);
  const yearStart = new Date(thu.getFullYear(), 0, 1);
  const week = Math.floor((thu - yearStart) / 86400000 / 7) + 1;
  return { year: thu.getFullYear(), week };
}

export function weekId(monday) {
  const { year, week } = isoWeek(monday);
  return `${year}-W${pad(week)}`;
}

// "26년 12월 3주차 (W51)" — 목요일이 속한 달 기준
export function weekLabel(monday, short = false) {
  const thu = addDays(monday, 3);
  const n = Math.ceil(thu.getDate() / 7);
  const { week } = isoWeek(monday);
  const yy = String(thu.getFullYear()).slice(2);
  return short ? `${thu.getMonth() + 1}월 ${n}주차 (W${week})` : `${yy}년 ${thu.getMonth() + 1}월 ${n}주차 (W${week})`;
}

export function weekDays(monday) {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

export const md = (d) => `${d.getMonth() + 1}.${pad(d.getDate())}`;
