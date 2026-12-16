// A file-backed job queue: jobs are retried up to MAX_ATTEMPTS, then dropped.
import fs from "node:fs";

export const MAX_ATTEMPTS = 5;

export function openQueue(file) {
  const jobs = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
  const persist = () => fs.writeFileSync(file, JSON.stringify(jobs));
  return {
    push(payload) {
      jobs.push({ payload, attempts: 0 });
      persist();
    },
    async drain(handler) {
      const done = [];
      while (jobs.length) {
        const job = jobs.shift();
        try {
          await handler(job.payload);
          done.push(job.payload);
        } catch {
          job.attempts += 1;
          if (job.attempts < MAX_ATTEMPTS) jobs.push(job);
        }
        persist();
      }
      return done;
    },
    size: () => jobs.length,
  };
}
