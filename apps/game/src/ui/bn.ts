// Bangla number formatting helpers.
const DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

export function bnNum(n: number | string): string {
  return String(n).replace(/[0-9]/g, (d) => DIGITS[+d]);
}

export function bnFixed(n: number, digits = 0): string {
  return bnNum(n.toFixed(digits));
}

export function bnGear(gear: number): string {
  if (gear < 0) return 'R';
  if (gear === 0) return 'N';
  return bnNum(gear);
}

/** Taka with South-Asian digit grouping: ৳ ১২,৩৪,৫৬৭ */
export function bnMoney(n: number): string {
  return '৳ ' + bnNum(Math.round(n).toLocaleString('en-IN'));
}
