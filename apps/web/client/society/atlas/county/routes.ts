import { towns } from './model';

// The federation publishes endpoints and distances, no county coordinates.
// Scene roads and the flow overlay sample exactly the same schematic curves.
export function route(from: string, to: string) {
  const a = towns.get(from)!,
    b = towns.get(to)!;
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const dx = (b.x - a.x) / length,
    dy = (b.y - a.y) / length;
  const bend = (from < to ? 1 : -1) * (from === 'hewan' || to === 'hewan' ? 30 : 64);
  return (t: number, lane = 0) => {
    const offset = bend * Math.sin(t * Math.PI) + lane;
    return { x: a.x + (b.x - a.x) * t - dy * offset, y: a.y + (b.y - a.y) * t + dx * offset };
  };
}
