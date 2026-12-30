export interface CoverJob {
  bookId: string;
  fileId: string;
  format?: string;
}

/** Makes covers one book at a time. A file that fails is remembered and not retried. */
export async function generateCovers<Job extends CoverJob, Image>(
  jobs: Job[],
  render: (job: Job) => Promise<Image>,
  save: (bookId: string, image: Image) => Promise<unknown>,
  failed: Set<string>,
): Promise<number> {
  let done = 0;
  for (const job of jobs) {
    if (failed.has(job.fileId)) continue;
    try {
      await save(job.bookId, await render(job));
      done++;
    } catch (error) {
      console.warn('Cover generation failed:', job.fileId, error);
      failed.add(job.fileId);
    }
  }
  return done;
}
