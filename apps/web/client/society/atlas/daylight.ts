const ease = (x: number) => {
  const t = Math.max(0, Math.min(x, 1));
  return t * t * (3 - 2 * t);
};

// A winter light curve on the same simulation calendar as the transport clock.
export function winterLight(at: number) {
  const hour = (at % 86_400_000) / 3_600_000;
  const day = ease((hour - 5.5) / 2.5) * (1 - ease((hour - 16) / 2.5));
  const dusk = 4 * day * (1 - day);
  const lamps = 1 - ease((day - 0.25) / 0.7);
  const label = day === 0 ? '夜晚' : day === 1 ? '白昼' : hour < 12 ? '清晨' : '黄昏';
  return { day, dusk, lamps, label };
}
