import { bnNum } from './bn';

const DIRS = ['উত্তর', 'উত্তর-পূর্ব', 'পূর্ব', 'দক্ষিণ-পূর্ব', 'দক্ষিণ', 'দক্ষিণ-পশ্চিম', 'পশ্চিম', 'উত্তর-পশ্চিম'];

/** Compass bearing in degrees (0 = north, 90 = east) from a bus yaw (0 = north, + = counter-clockwise). */
export const bearingDeg = (yaw: number) => ((((-yaw * 180) / Math.PI) % 360) + 360) % 360;

export function headingText(yaw: number) {
  const b = bearingDeg(yaw);
  return `${DIRS[Math.round(b / 45) % 8]} ${bnNum(Math.round(b))}°`;
}
