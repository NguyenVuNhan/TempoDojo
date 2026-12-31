import type { AudioSong, Song } from '@tempodojo/core-songlab';
import { DuplicateAudioError, storageUsage, type AudioRepository } from '@tempodojo/storage';
import { readSlice } from '../platform/readBytes';
import { formatBytes } from '../settings/StorageLine';
import { IMPORT_MESSAGES, SongImportError, type PlayerFactories } from './types';

export function audioEnabled() {
  return import.meta.env.VITE_AUDIO_FILES === '1';
}

export function isAudioSong(song: Song): song is AudioSong {
  return song.kind === 'audio' && !!song.audio?.sha256 && !!song.fileId && song.youtubeId === null;
}

// Only recognised documents may take the whole-file path. GP7 and MXL are
// ZIPs, GPX uses a compressed or uncompressed filesystem, GP3–5 a title.
export async function fileKind(file: File, signal: AbortSignal) {
  const bytes = await readSlice(file.slice(0, 512), signal);
  const head = new TextDecoder().decode(bytes);
  if (head.startsWith('%PDF')) return 'pdf';
  if (head.startsWith('PK\x03\x04') || /^BCF[ZS]/.test(head) || head.startsWith('FICHIER GUITAR PRO', 1)) return 'gp';
  const xml = bytes[0] === 0xff ? new TextDecoder('utf-16le').decode(bytes)
    : bytes[0] === 0xfe ? new TextDecoder('utf-16be').decode(bytes) : head;
  if (/^\s*<(\?xml|!DOCTYPE|!--|score-partwise|score-timewise)/i.test(xml)) return 'gp';
  return 'audio';
}

interface Intake {
  audio: AudioRepository;
  inspect: NonNullable<PlayerFactories['inspectAudio']>;
  usage?: typeof storageUsage;
  now: () => number;
  makeId: () => string;
}

function full(bytes: number) {
  return new SongImportError('full', formatBytes(bytes));
}

export async function saveRecording(
  { audio, inspect, usage = storageUsage, now, makeId }: Intake,
  file: File,
  signal: AbortSignal,
  original?: AudioSong,
): Promise<AudioSong> {
  signal.throwIfAborted();
  if (original && file.size !== original.audio.size) throw new SongImportError('wrong-original');
  if (file.size > 300_000_000) throw new SongImportError('too-large', 'This file is ' + file.size + ' bytes.');

  const result = await inspect(file, signal).catch((error) => {
    signal.throwIfAborted();
    if (error instanceof Error && error.name === 'PartNotLoaded') throw new SongImportError('not-loaded');
    if (original) throw new SongImportError('wrong-original');
    const limit = IMPORT_MESSAGES['too-long'];
    if (error instanceof Error && error.message.startsWith(limit)) {
      throw new SongImportError('too-long', error.message.slice(limit.length).trim());
    }
    throw new SongImportError('unreadable-audio');
  });
  signal.throwIfAborted();
  const { info, title, index, cover } = result;
  if (original) {
    if (info.sha256 !== original.audio.sha256) throw new SongImportError('wrong-original');
  } else {
    // Even a full device can open an existing copy. save checks again atomically.
    const duplicate = await audio.find(info.sha256);
    if (duplicate) throw new DuplicateAudioError(duplicate.id);
  }

  const space = await usage().catch(() => null);
  signal.throwIfAborted();
  if (space && space.quotaBytes > 0) {
    const needed = file.size - Math.max(0, space.quotaBytes - space.usedBytes);
    if (needed > 0) throw full(needed);
  }
  const song: AudioSong = original ? { ...original, fileName: file.name } : {
    id: makeId(), fileId: makeId(), kind: 'audio', fileName: file.name, title,
    audio: info, youtubeId: null, bpm: null, sections: [], lastPercent: 100,
    trainer: null, createdAt: now(), lastOpenedAt: null,
  };
  try {
    await audio.save(song, file, index, cover, signal);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof DuplicateAudioError) throw error;
    if (error && typeof error === 'object' && 'name' in error && error.name === 'QuotaExceededError') {
      throw full(file.size);
    }
    throw new SongImportError('unreadable-audio');
  }
  return song;
}
