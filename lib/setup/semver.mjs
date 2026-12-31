export function compare_semver(a, b) {
  const parse = raw => {
    const [core = '0', pre = ''] = String(raw || '0').trim().replace(/^v/i, '').split('-', 2);
    const nums = core.split('.').map(n => Number.parseInt(n, 10) || 0);
    return { nums, pre };
  };
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.nums.length, pb.nums.length, 3);
  for (let i = 0; i < len; i++) {
    const d = (pa.nums[i] || 0) - (pb.nums[i] || 0);
    if (d !== 0) return d;
  }
  if (!pa.pre && !pb.pre) return 0;
  if (!pa.pre) return 1;
  if (!pb.pre) return -1;
  return pa.pre.localeCompare(pb.pre, 'en', { numeric: true });
}

// LendárioOS restarted at 0.0.1. These numbers came before the restart, so instructions they installed are older.
const OLD_NUMBERING = ['0.6.0', '0.7.0', '0.7.1', '0.8.0'];

export function compare_product_version(a, b) {
  const old = version => OLD_NUMBERING.includes(String(version).replace(/^v/i, ''));
  const restarted = version => compare_semver(version, '0.5.0') < 0;
  if (old(b) && restarted(a)) return 1;
  if (old(a) && restarted(b)) return -1;
  return compare_semver(a, b);
}
