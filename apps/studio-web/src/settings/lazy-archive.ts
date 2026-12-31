import type { ArchivePort, Repositories } from '@tempodojo/storage';

/** The streaming archive, fetched when the backup screen first asks for it. */
export function lazyArchive(repos: Repositories): ArchivePort {
  let port: Promise<ArchivePort> | undefined;
  const load = () => (port ??= import('./archive-port').then(
    (m) => m.archivePort(repos),
    () => {
      port = undefined;
      throw Object.assign(new Error('The backup code did not load.'), { name: 'PartNotLoaded' });
    },
  ));
  return {
    estimate: async (mode) => (await load()).estimate(mode),
    write: async (mode, sink, job) => (await load()).write(mode, sink, job),
    stage: async (parts, job) => (await load()).stage(parts, job),
  };
}
