// Its own file so the archive and its ZIP library stay out of the start file.
import { reindexAudio } from '@tempodojo/stem-player';
import { createArchive, type Repositories } from '@tempodojo/storage';

export const archivePort = (repos: Repositories) => createArchive(repos, reindexAudio);
