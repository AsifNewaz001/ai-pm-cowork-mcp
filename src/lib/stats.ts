// Small, dependency-free statistics used by the experiment and survey tools.
// Every function here is covered by tests against published reference values.

const SQRT2 = Math.SQRT2;

/** Complementary error function. Fractional error below 1.2e-7 everywhere. */
export function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const r =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t *
                      (-0.18628806 +
                        t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277))))))))
    );
  return x >= 0 ? r : 2 - r;
}

/** Standard normal cumulative distribution function. */
export function normalCdf(z: number): number {
  return 0.5 * erfc(-z / SQRT2);
}

/** Inverse of the standard normal CDF (Acklam's rational approximation). */
export function normalInv(p: number): number {
  if (!(p > 0 && p < 1)) {
    throw new Error("normalInv needs a probability strictly between 0 and 1");
  }
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const low = 0.02425;
  if (p < low) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - low) {
    return -normalInv(1 - p);
  }
  const q = p - 0.5;
  const r = q * q;
  return (
    ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
  );
}

/** Natural log of the gamma function (Lanczos approximation). */
export function lgamma(x: number): number {
  const g = 7;
  const coef = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7
  ];
  if (x < 0.5) {
    return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lgamma(1 - x);
  }
  const xm = x - 1;
  let sum = coef[0];
  const t = xm + g + 0.5;
  for (let i = 1; i < g + 2; i += 1) {
    sum += coef[i] / (xm + i);
  }
  return 0.5 * Math.log(2 * Math.PI) + (xm + 0.5) * Math.log(t) - t + Math.log(sum);
}

function betaContinuedFraction(a: number, b: number, x: number): number {
  const tiny = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < tiny) d = tiny;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 300; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 3e-14) break;
  }
  return h;
}

/** Regularized incomplete beta function I_x(a, b). */
export function incompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) {
    return (front * betaContinuedFraction(a, b, x)) / a;
  }
  return 1 - (front * betaContinuedFraction(b, a, 1 - x)) / b;
}

/** Two-sided p-value for a Student t statistic. */
export function tTestPValue(t: number, df: number): number {
  return incompleteBeta(df / (df + t * t), df / 2, 0.5);
}

/** Critical t value for a two-sided test at significance alpha (found by bisection). */
export function tCritical(alpha: number, df: number): number {
  let lo = 0;
  let hi = 1000;
  for (let i = 0; i < 200; i += 1) {
    const mid = (lo + hi) / 2;
    if (tTestPValue(mid, df) > alpha) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Regularized lower incomplete gamma function P(a, x). */
export function incompleteGamma(a: number, x: number): number {
  if (x <= 0) return 0;
  if (x < a + 1) {
    let term = 1 / a;
    let sum = term;
    for (let n = 1; n < 1000; n += 1) {
      term *= x / (a + n);
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * 1e-15) break;
    }
    return sum * Math.exp(-x + a * Math.log(x) - lgamma(a));
  }
  const tiny = 1e-300;
  let b = x + 1 - a;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 1000; i += 1) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-15) break;
  }
  return 1 - Math.exp(-x + a * Math.log(x) - lgamma(a)) * h;
}

/** Upper-tail p-value of a chi-square statistic. */
export function chiSquarePValue(statistic: number, df: number): number {
  return 1 - incompleteGamma(df / 2, statistic / 2);
}

export interface ProportionTest {
  rateA: number;
  rateB: number;
  absoluteDiff: number;
  relativeLift: number | null;
  z: number;
  pValue: number;
  ciLow: number;
  ciHigh: number;
  standardError: number;
}

/**
 * Two-proportion z-test (pooled variance for the test, unpooled for the interval).
 * A is the control, B is the variant; the difference is B minus A.
 */
export function twoProportionTest(conversionsA: number, usersA: number, conversionsB: number, usersB: number, alpha = 0.05): ProportionTest {
  const rateA = conversionsA / usersA;
  const rateB = conversionsB / usersB;
  const pooled = (conversionsA + conversionsB) / (usersA + usersB);
  const pooledSe = Math.sqrt(pooled * (1 - pooled) * (1 / usersA + 1 / usersB));
  const z = pooledSe === 0 ? 0 : (rateB - rateA) / pooledSe;
  const pValue = pooledSe === 0 ? 1 : 2 * (1 - normalCdf(Math.abs(z)));
  const se = Math.sqrt((rateA * (1 - rateA)) / usersA + (rateB * (1 - rateB)) / usersB);
  const zCrit = normalInv(1 - alpha / 2);
  const diff = rateB - rateA;
  return {
    rateA,
    rateB,
    absoluteDiff: diff,
    relativeLift: rateA === 0 ? null : diff / rateA,
    z,
    pValue,
    ciLow: diff - zCrit * se,
    ciHigh: diff + zCrit * se,
    standardError: se
  };
}

export interface MeanTest {
  diff: number;
  relativeLift: number | null;
  t: number;
  df: number;
  pValue: number;
  ciLow: number;
  ciHigh: number;
  standardError: number;
}

/** Welch's unequal-variance t-test from summary statistics. Difference is B minus A. */
export function welchTest(meanA: number, sdA: number, nA: number, meanB: number, sdB: number, nB: number, alpha = 0.05): MeanTest {
  const va = (sdA * sdA) / nA;
  const vb = (sdB * sdB) / nB;
  const se = Math.sqrt(va + vb);
  const diff = meanB - meanA;
  const t = se === 0 ? 0 : diff / se;
  const df = se === 0 ? nA + nB - 2 : ((va + vb) * (va + vb)) / ((va * va) / (nA - 1) + (vb * vb) / (nB - 1));
  const pValue = se === 0 ? 1 : tTestPValue(t, df);
  const crit = tCritical(alpha, df);
  return {
    diff,
    relativeLift: meanA === 0 ? null : diff / meanA,
    t,
    df,
    pValue,
    ciLow: diff - crit * se,
    ciHigh: diff + crit * se,
    standardError: se
  };
}

/** Sample ratio mismatch: chi-square goodness of fit of observed group sizes against the planned split. */
export function sampleRatioMismatch(observed: number[], expectedShares: number[]): { statistic: number; pValue: number } {
  const total = observed.reduce((sum, value) => sum + value, 0);
  const shareTotal = expectedShares.reduce((sum, value) => sum + value, 0);
  let statistic = 0;
  observed.forEach((count, index) => {
    const expected = (total * expectedShares[index]) / shareTotal;
    statistic += ((count - expected) * (count - expected)) / expected;
  });
  return { statistic, pValue: chiSquarePValue(statistic, observed.length - 1) };
}

/** Users needed per group to detect a change from p1 to p2 in a conversion rate. */
export function sampleSizeProportions(p1: number, p2: number, alpha = 0.05, power = 0.8): number {
  const zAlpha = normalInv(1 - alpha / 2);
  const zBeta = normalInv(power);
  const pBar = (p1 + p2) / 2;
  const numerator = zAlpha * Math.sqrt(2 * pBar * (1 - pBar)) + zBeta * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2));
  return Math.ceil((numerator * numerator) / ((p1 - p2) * (p1 - p2)));
}

/** Users needed per group to detect an absolute difference `delta` in a mean with standard deviation `sd`. */
export function sampleSizeMeans(sd: number, delta: number, alpha = 0.05, power = 0.8): number {
  const zAlpha = normalInv(1 - alpha / 2);
  const zBeta = normalInv(power);
  return Math.ceil((2 * (zAlpha + zBeta) * (zAlpha + zBeta) * sd * sd) / (delta * delta));
}

/** Wilson score interval for a single proportion. */
export function wilsonInterval(successes: number, n: number, alpha = 0.05): { low: number; high: number } {
  if (n === 0) return { low: 0, high: 0 };
  const z = normalInv(1 - alpha / 2);
  const p = successes / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}
