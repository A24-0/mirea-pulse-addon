export type Job = { id: string; title: string; due: number; open: () => void };
export type Choice = { length?: number; start?: number; done?: boolean };
export const minutes = (clock: string) =>
  Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
export const clock = (n: number) =>
  [Math.floor(n / 60), n % 60].map((v) => String(v).padStart(2, '0')).join(':');

export function arrange(
  jobs: Job[],
  busy: number[][],
  now: number,
  choices: Record<string, Choice>,
) {
  const blocks = [...busy];
  const order = [...jobs].sort((a, b) => a.due - b.due || a.id.localeCompare(b.id));
  const rows = order.map((job) => ({
    ...job,
    ...choices[job.id],
    length: choices[job.id]?.length ?? 30,
  }));
  return rows
    .sort((a, b) => Number(a.start === undefined) - Number(b.start === undefined))
    .map((job) => {
      const limit = Math.min(22 * 60, job.due);
      const free = (t: number) =>
        t >= Math.max(now, 480) &&
        t + job.length <= limit &&
        !blocks.some(([s, e]) => t < e && t + job.length > s);
      let slot: number | undefined;
      if (!job.done) {
        if (job.start !== undefined) {
          if (free(job.start)) slot = job.start;
        } else {
          for (let t = Math.max(480, Math.ceil(now / 5) * 5); t + job.length <= limit; t += 5)
            if (free(t)) {
              slot = t;
              break;
            }
        }
      }
      if (slot !== undefined) blocks.push([slot, slot + job.length]);
      return { ...job, slot };
    })
    .sort((a, b) => Number(!!a.done) - Number(!!b.done) || (a.slot ?? 1440) - (b.slot ?? 1440));
}
