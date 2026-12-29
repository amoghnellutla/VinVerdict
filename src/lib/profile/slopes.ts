/**
 * How a price moves with miles and with the model year among cars of one configuration: least squares on the log of the
 * price, as lib/deal/rank does for one car, but once for a whole group. A slope that runs backwards (more miles for more
 * money) or can't be measured is 0: nothing is moved by it. Pure.
 */
export function fitSlopes(cars: { cost: number; miles: number; year: number }[]): { mile: number; year: number } {
  const n = cars.length;
  if (n < 8) return { mile: 0, year: 0 };
  const mean = (f: (c: (typeof cars)[number]) => number) => cars.reduce((s, c) => s + f(c), 0) / n;
  const [my, mm, mx] = [mean((c) => Math.log(c.cost)), mean((c) => c.miles), mean((c) => c.year)];
  let [mm2, xx, mxy, my1, xy] = [0, 0, 0, 0, 0];
  for (const c of cars) {
    const [y, m, x] = [Math.log(c.cost) - my, c.miles - mm, c.year - mx];
    mm2 += m * m;
    xx += x * x;
    mxy += m * x;
    my1 += m * y;
    xy += x * y;
  }
  const det = mm2 * xx - mxy * mxy;
  // Miles and years that move together (or one model year only) can't be told apart: miles alone.
  if (xx === 0 || det <= 1e-6 * mm2 * xx) return { mile: mm2 > 0 ? Math.min(0, my1 / mm2) : 0, year: 0 };
  const [mile, year] = [(my1 * xx - xy * mxy) / det, (xy * mm2 - my1 * mxy) / det];
  if (mile > 0) return { mile: 0, year: Math.max(0, xy / xx) };
  if (year < 0) return { mile: Math.min(0, mm2 > 0 ? my1 / mm2 : 0), year: 0 };
  return { mile, year };
}
