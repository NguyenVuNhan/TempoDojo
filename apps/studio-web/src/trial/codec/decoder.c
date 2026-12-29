/*
 * Streaming MP3 and WAV decoder compiled to WebAssembly for TempoDojo.
 * Wraps pinned dr_mp3.h and dr_wav.h (MIT-0 / Public Domain) with bounded
 * slice I/O, single-pass MP3 seek indexing, exact-phase windowed-sinc
 * resampling to 44.1 kHz stereo Int16, and live allocation accounting.
 */

#define DR_MP3_IMPLEMENTATION
#define DR_MP3_NO_STDIO
#define DR_MP3_NO_SIMD

#define DR_WAV_IMPLEMENTATION
#define DR_WAV_NO_STDIO

#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include "dr_mp3.h"
#include "dr_wav.h"

#define EXPORT __attribute__((visibility("default")))

#define TARGET_RATE 44100u
#define MAX_OUT_FRAMES 476280000ULL /* 3 hours at 44.1 kHz */
#define SINC_RADIUS 8
#define SINC_TAPS (SINC_RADIUS * 2)
#define SINC_PHASES 512
#define SRC_RING_FRAMES 4096

#define FORMAT_AUTO 0u
#define FORMAT_MP3  1u
#define FORMAT_WAV  2u

#define BITRATE_PCM         0u
#define BITRATE_CBR         1u
#define BITRATE_VBR_XING    2u
#define BITRATE_VBR_NO_XING 3u

#define ERR_OK               0
#define ERR_INVALID_ARGS     1
#define ERR_UNSUPPORTED_FMT  2
#define ERR_DECODE_OPEN      3
#define ERR_EMPTY_AUDIO      4
#define ERR_TOO_LONG         5
#define ERR_OUT_OF_MEMORY    6
#define ERR_IO               7
#define ERR_SEEK             8
#define ERR_NEED_DATA        9

/* Host-supplied bounded slice reader.
 * Returns bytes read, 0xFFFFFFFE if async host must fetch a new window first,
 * or 0xFFFFFFFF on fatal I/O error. */
__attribute__((import_module("env"), import_name("io_read")))
extern uint32_t env_io_read(uint32_t handle, double offset, uint32_t dst_ptr, uint32_t len);

/* ---- Tracked allocator ---- */

typedef struct {
  size_t size;
  size_t pad;
} AllocHeader;

static uint32_t g_alloc_live = 0;
static uint32_t g_alloc_peak = 0;
static int32_t g_last_error = ERR_OK;

static void* tracked_malloc(size_t sz, void* user_data) {
  (void)user_data;
  if (sz == 0) sz = 1;
  AllocHeader* h = (AllocHeader*)malloc(sizeof(AllocHeader) + sz);
  if (!h) return NULL;
  h->size = sz;
  h->pad = 0;
  g_alloc_live += (uint32_t)sz;
  if (g_alloc_live > g_alloc_peak) g_alloc_peak = g_alloc_live;
  return (void*)(h + 1);
}

static void tracked_free(void* p, void* user_data) {
  (void)user_data;
  if (!p) return;
  AllocHeader* h = ((AllocHeader*)p) - 1;
  if (g_alloc_live >= (uint32_t)h->size) g_alloc_live -= (uint32_t)h->size;
  else g_alloc_live = 0;
  free(h);
}

static void* tracked_realloc(void* p, size_t sz, void* user_data) {
  if (!p) return tracked_malloc(sz, user_data);
  if (sz == 0) {
    tracked_free(p, user_data);
    return NULL;
  }
  AllocHeader* old_h = ((AllocHeader*)p) - 1;
  size_t old_sz = old_h->size;
  AllocHeader* new_h = (AllocHeader*)realloc(old_h, sizeof(AllocHeader) + sz);
  if (!new_h) return NULL;
  new_h->size = sz;
  if (sz >= old_sz) {
    g_alloc_live += (uint32_t)(sz - old_sz);
  } else {
    uint32_t diff = (uint32_t)(old_sz - sz);
    g_alloc_live = g_alloc_live >= diff ? g_alloc_live - diff : 0;
  }
  if (g_alloc_live > g_alloc_peak) g_alloc_peak = g_alloc_live;
  return (void*)(new_h + 1);
}

static const drmp3_allocation_callbacks g_mp3_alloc = {
  NULL, tracked_malloc, tracked_realloc, tracked_free
};

static const drwav_allocation_callbacks g_wav_alloc = {
  NULL, tracked_malloc, tracked_realloc, tracked_free
};

EXPORT uint32_t codec_alloc(uint32_t bytes) {
  return (uint32_t)(uintptr_t)tracked_malloc((size_t)bytes, NULL);
}

EXPORT void codec_free(uint32_t ptr) {
  tracked_free((void*)(uintptr_t)ptr, NULL);
}

EXPORT uint32_t codec_live_alloc_bytes(void) {
  return g_alloc_live;
}

EXPORT uint32_t codec_peak_alloc_bytes(void) {
  return g_alloc_peak;
}

EXPORT void codec_reset_peak_alloc(void) {
  g_alloc_peak = g_alloc_live;
}

EXPORT uint32_t codec_wasm_memory_bytes(void) {
  return (uint32_t)(__builtin_wasm_memory_size(0) * 65536u);
}

EXPORT int32_t codec_last_error(void) {
  return g_last_error;
}

/* ---- Decoder instance ---- */

typedef struct {
  uint64_t byte_pos;
  uint64_t pcm_frame;
  uint64_t mp3_frame;
} FrameHistory;

typedef struct {
  int32_t active;
  uint32_t max_points;
  uint64_t step_pcm;
  uint64_t next_target;
  FrameHistory hist[DRMP3_SEEK_LEADING_MP3_FRAMES + 1];
  uint32_t hist_count;
  uint64_t running_pcm;
  uint64_t running_mp3;
  uint32_t pt_count;
  int min_br;
  int max_br;
  uint32_t valid_frames;
  drmp3_seek_point* pts;
} IndexState;

typedef struct {
  uint32_t io_handle;
  uint64_t file_size;
  uint64_t cursor;
  int32_t io_error; /* 0 = ok, 1 = fatal, 2 = need_data */
  uint64_t need_offset;

  uint32_t format; /* FORMAT_MP3 or FORMAT_WAV */
  uint32_t channels;
  uint32_t sample_rate;
  uint32_t bitrate_kind;
  uint32_t has_xing;
  uint32_t delay_frames;
  uint32_t padding_frames;
  uint64_t total_src_frames;
  uint64_t total_out_frames;
  uint64_t src_cursor;
  int32_t src_cursor_valid;

  drmp3 mp3;
  drwav wav;
  int32_t mp3_init;
  int32_t wav_init;

  drmp3_seek_point* seek_points;
  uint32_t seek_count;
  IndexState idx;

  /* Reusable small scratch buffers for stereo conversion & resampling. */
  int32_t sinc_ready;
  float sinc_table[SINC_PHASES + 1][SINC_TAPS];
  float src_ring_l[SRC_RING_FRAMES];
  float src_ring_r[SRC_RING_FRAMES];
  int16_t raw_chunk[2048 * 8];
  float raw_f32[2048 * 8];
} Decoder;

static size_t io_on_read(void* user_data, void* out_buf, size_t bytes_to_read) {
  Decoder* d = (Decoder*)user_data;
  if (d->io_error || d->cursor >= d->file_size || bytes_to_read == 0) return 0;
  uint64_t avail = d->file_size - d->cursor;
  uint32_t want = bytes_to_read > avail ? (uint32_t)avail : (uint32_t)bytes_to_read;
  uint8_t* dst = (uint8_t*)out_buf;
  uint32_t total = 0;
  /* dr_mp3 and dr_wav treat any short read as EOF, so loop across bounded host windows. */
  while (total < want) {
    uint32_t got = env_io_read(d->io_handle, (double)d->cursor, (uint32_t)(uintptr_t)(dst + total), want - total);
    if (got == 0xFFFFFFFEu) {
      d->io_error = 2;
      d->need_offset = d->cursor;
      return (size_t)total;
    }
    if (got == 0xFFFFFFFFu) {
      d->io_error = 1;
      return (size_t)total;
    }
    if (got == 0) break;
    d->cursor += got;
    total += got;
  }
  return (size_t)total;
}

static drmp3_bool32 io_on_seek_mp3(void* user_data, int offset, drmp3_seek_origin origin) {
  Decoder* d = (Decoder*)user_data;
  int64_t next = 0;
  if (origin == DRMP3_SEEK_SET) next = (int64_t)offset;
  else if (origin == DRMP3_SEEK_CUR) next = (int64_t)d->cursor + (int64_t)offset;
  else if (origin == DRMP3_SEEK_END) next = (int64_t)d->file_size + (int64_t)offset;
  else return DRMP3_FALSE;
  if (next < 0 || (uint64_t)next > d->file_size) return DRMP3_FALSE;
  d->cursor = (uint64_t)next;
  return DRMP3_TRUE;
}

static drmp3_bool32 io_on_tell_mp3(void* user_data, drmp3_int64* out_cursor) {
  Decoder* d = (Decoder*)user_data;
  *out_cursor = (drmp3_int64)d->cursor;
  return DRMP3_TRUE;
}

static drwav_bool32 io_on_seek_wav(void* user_data, int offset, drwav_seek_origin origin) {
  Decoder* d = (Decoder*)user_data;
  int64_t next = 0;
  if (origin == DRWAV_SEEK_SET) next = (int64_t)offset;
  else if (origin == DRWAV_SEEK_CUR) next = (int64_t)d->cursor + (int64_t)offset;
  else if (origin == DRWAV_SEEK_END) next = (int64_t)d->file_size + (int64_t)offset;
  else return DRWAV_FALSE;
  if (next < 0 || (uint64_t)next > d->file_size) return DRWAV_FALSE;
  d->cursor = (uint64_t)next;
  return DRWAV_TRUE;
}

static drwav_bool32 io_on_tell_wav(void* user_data, drwav_int64* out_cursor) {
  Decoder* d = (Decoder*)user_data;
  *out_cursor = (drwav_int64)d->cursor;
  return DRWAV_TRUE;
}

static void mp3_on_meta(void* user_data, const drmp3_metadata* meta) {
  Decoder* d = (Decoder*)user_data;
  if (meta->type == DRMP3_METADATA_TYPE_XING || meta->type == DRMP3_METADATA_TYPE_VBRI) {
    d->has_xing = 1;
  }
}

static uint64_t scale_frames(uint64_t count, uint32_t num, uint32_t den) {
  if (den == 0) return 0;
  if (num == den) return count;
  uint64_t q = count / den;
  uint64_t r = count % den;
  return q * num + (r * num) / den;
}

static int detect_wav_magic(const uint8_t* hdr, uint32_t n) {
  if (n < 12) return 0;
  int is_riff = (hdr[0] == 'R' && hdr[1] == 'I' && hdr[2] == 'F' && hdr[3] == 'F') ||
                (hdr[0] == 'R' && hdr[1] == 'F' && hdr[2] == '6' && hdr[3] == '4') ||
                (hdr[0] == 'R' && hdr[1] == 'I' && hdr[2] == 'F' && hdr[3] == 'X');
  int is_wave = (hdr[8] == 'W' && hdr[9] == 'A' && hdr[10] == 'V' && hdr[11] == 'E');
  if (is_riff && is_wave) return 1;
  /* Wave64 GUID starts with "riff" + 0x2e, 0x91, 0xcf, 0x11 */
  if (hdr[0] == 'r' && hdr[1] == 'i' && hdr[2] == 'f' && hdr[3] == 'f' &&
      hdr[4] == 0x2e && hdr[5] == 0x91 && hdr[6] == 0xcf && hdr[7] == 0x11) {
    return 1;
  }
  return 0;
}

static int is_supported_wav_format(const drwav* w) {
  drwav_uint16 fmt = drwav_fmt_get_format(&w->fmt);
  return fmt == DR_WAVE_FORMAT_PCM || fmt == DR_WAVE_FORMAT_IEEE_FLOAT;
}

EXPORT void codec_close(uint32_t dec_ptr) {
  Decoder* d = (Decoder*)(uintptr_t)dec_ptr;
  if (!d) return;
  if (d->mp3_init) {
    drmp3_uninit(&d->mp3);
    d->mp3_init = 0;
  }
  if (d->wav_init) {
    drwav_uninit(&d->wav);
    d->wav_init = 0;
  }
  if (d->idx.pts) {
    tracked_free(d->idx.pts, NULL);
    d->idx.pts = NULL;
  }
  if (d->seek_points) {
    tracked_free(d->seek_points, NULL);
    d->seek_points = NULL;
  }
  tracked_free(d, NULL);
}

EXPORT double codec_need_offset(uint32_t dec_ptr) {
  Decoder* d = (Decoder*)(uintptr_t)dec_ptr;
  return d ? (double)d->need_offset : 0.0;
}

EXPORT uint32_t codec_open(uint32_t io_handle, double file_size, uint32_t format_hint) {
  g_last_error = ERR_OK;
  if (file_size < 16.0) {
    g_last_error = ERR_DECODE_OPEN;
    return 0;
  }

  Decoder* d = (Decoder*)tracked_malloc(sizeof(Decoder), NULL);
  if (!d) {
    g_last_error = ERR_OUT_OF_MEMORY;
    return 0;
  }
  memset(d, 0, sizeof(Decoder));
  d->io_handle = io_handle;
  d->file_size = (uint64_t)file_size;

  uint8_t magic[16];
  memset(magic, 0, sizeof(magic));
  uint32_t got = env_io_read(io_handle, 0.0, (uint32_t)(uintptr_t)magic, 16u);
  if (got == 0xFFFFFFFEu) {
    g_last_error = ERR_NEED_DATA;
    codec_close((uint32_t)(uintptr_t)d);
    return 0;
  }
  if (got == 0xFFFFFFFFu || got < 12u) {
    g_last_error = ERR_IO;
    codec_close((uint32_t)(uintptr_t)d);
    return 0;
  }

  uint32_t chosen = format_hint;
  if (chosen == FORMAT_AUTO) {
    chosen = detect_wav_magic(magic, got) ? FORMAT_WAV : FORMAT_MP3;
  }

  if (chosen == FORMAT_WAV) {
    d->cursor = 0;
    if (!drwav_init(&d->wav, io_on_read, io_on_seek_wav, io_on_tell_wav, d, &g_wav_alloc)) {
      g_last_error = d->io_error == 2 ? ERR_NEED_DATA : ERR_DECODE_OPEN;
      codec_close((uint32_t)(uintptr_t)d);
      return 0;
    }
    d->wav_init = 1;
    if (!is_supported_wav_format(&d->wav) ||
        d->wav.channels < 1 || d->wav.channels > 8 ||
        d->wav.sampleRate < 8000 || d->wav.sampleRate > 192000) {
      g_last_error = ERR_UNSUPPORTED_FMT;
      codec_close((uint32_t)(uintptr_t)d);
      return 0;
    }
    if (d->wav.totalPCMFrameCount == 0) {
      g_last_error = ERR_EMPTY_AUDIO;
      codec_close((uint32_t)(uintptr_t)d);
      return 0;
    }
    d->format = FORMAT_WAV;
    d->channels = d->wav.channels;
    d->sample_rate = d->wav.sampleRate;
    d->bitrate_kind = BITRATE_PCM;
    d->total_src_frames = d->wav.totalPCMFrameCount;
    d->total_out_frames = scale_frames(d->total_src_frames, TARGET_RATE, d->sample_rate);
    if (d->total_out_frames == 0) {
      g_last_error = ERR_EMPTY_AUDIO;
      codec_close((uint32_t)(uintptr_t)d);
      return 0;
    }
    if (d->total_out_frames > MAX_OUT_FRAMES) {
      g_last_error = ERR_TOO_LONG;
      codec_close((uint32_t)(uintptr_t)d);
      return 0;
    }
    d->src_cursor = 0;
    d->src_cursor_valid = 1;
    return (uint32_t)(uintptr_t)d;
  }

  /* MP3 */
  d->cursor = 0;
  if (!drmp3_init(&d->mp3, io_on_read, io_on_seek_mp3, io_on_tell_mp3, mp3_on_meta, d, &g_mp3_alloc)) {
    g_last_error = d->io_error == 2 ? ERR_NEED_DATA : ERR_DECODE_OPEN;
    codec_close((uint32_t)(uintptr_t)d);
    return 0;
  }
  d->mp3_init = 1;
  if (d->mp3.channels < 1 || d->mp3.channels > 2 ||
      d->mp3.sampleRate < 8000 || d->mp3.sampleRate > 96000) {
    g_last_error = ERR_UNSUPPORTED_FMT;
    codec_close((uint32_t)(uintptr_t)d);
    return 0;
  }
  d->format = FORMAT_MP3;
  d->channels = d->mp3.channels;
  d->sample_rate = d->mp3.sampleRate;
  d->delay_frames = d->mp3.delayInPCMFrames;
  d->padding_frames = d->mp3.paddingInPCMFrames;
  d->bitrate_kind = d->has_xing ? BITRATE_VBR_XING : BITRATE_CBR;
  d->src_cursor = 0;
  d->src_cursor_valid = 1;
  return (uint32_t)(uintptr_t)d;
}

/* Resumable single-pass MP3 frame scan.
 * Returns >= 0 (seek point count) when complete, -2 when host must fetch window at codec_need_offset(),
 * or -1 on error. */
EXPORT int32_t codec_index_begin(uint32_t dec_ptr, uint32_t max_points) {
  Decoder* d = (Decoder*)(uintptr_t)dec_ptr;
  g_last_error = ERR_OK;
  if (!d) {
    g_last_error = ERR_INVALID_ARGS;
    return -1;
  }
  if (d->format == FORMAT_WAV) return 0;

  if (max_points < 16) max_points = 16;
  if (max_points > 8192) max_points = 8192;

  drmp3* p = &d->mp3;
  d->io_error = 0;
  if (!drmp3_seek_to_start_of_stream(p)) {
    g_last_error = ERR_SEEK;
    return -1;
  }

  if (d->idx.pts) {
    tracked_free(d->idx.pts, NULL);
    d->idx.pts = NULL;
  }
  memset(&d->idx, 0, sizeof(d->idx));
  d->idx.pts = (drmp3_seek_point*)tracked_malloc(sizeof(drmp3_seek_point) * max_points, NULL);
  if (!d->idx.pts) {
    g_last_error = ERR_OUT_OF_MEMORY;
    return -1;
  }
  d->idx.active = 1;
  d->idx.max_points = max_points;
  d->idx.step_pcm = (uint64_t)p->sampleRate;
  if (d->idx.step_pcm < 22050) d->idx.step_pcm = 22050;
  d->idx.next_target = (uint64_t)p->delayInPCMFrames + d->idx.step_pcm;
  return 0;
}

EXPORT int32_t codec_index_step(uint32_t dec_ptr) {
  Decoder* d = (Decoder*)(uintptr_t)dec_ptr;
  g_last_error = ERR_OK;
  if (!d) {
    g_last_error = ERR_INVALID_ARGS;
    return -1;
  }
  if (d->format == FORMAT_WAV) return 0;
  if (!d->idx.active) {
    g_last_error = ERR_INVALID_ARGS;
    return -1;
  }

  drmp3* p = &d->mp3;
  IndexState* st = &d->idx;
  d->io_error = 0;

  for (;;) {
    uint64_t byte_pos = p->streamCursor - p->dataSize;
    drmp3dec_frame_info info;
    memset(&info, 0, sizeof(info));
    drmp3_uint32 pcm_in = drmp3_decode_next_frame_ex(p, NULL, &info, NULL);

    if (d->io_error == 2) {
      /* Host needs to fetch the next bounded window. Rewind stream cursor cleanly to byte_pos so resuming skips nothing. */
      d->io_error = 0;
      d->cursor = byte_pos;
      p->streamCursor = byte_pos;
      p->dataSize = 0;
      p->dataConsumed = 0;
      p->atEnd = DRMP3_FALSE;
      g_last_error = ERR_NEED_DATA;
      return -2;
    }
    if (d->io_error == 1) {
      tracked_free(st->pts, NULL);
      st->pts = NULL;
      st->active = 0;
      g_last_error = ERR_IO;
      return -1;
    }
    if (pcm_in == 0) {
      break;
    }

    if (st->hist_count == DRMP3_SEEK_LEADING_MP3_FRAMES + 1) {
      for (uint32_t i = 0; i < DRMP3_SEEK_LEADING_MP3_FRAMES; i++) {
        st->hist[i] = st->hist[i + 1];
      }
      st->hist_count--;
    }
    st->hist[st->hist_count].byte_pos = byte_pos;
    st->hist[st->hist_count].pcm_frame = st->running_pcm;
    st->hist[st->hist_count].mp3_frame = st->running_mp3;
    st->hist_count++;

    st->valid_frames++;
    if (info.bitrate_kbps > 0) {
      if (st->min_br == 0 || info.bitrate_kbps < st->min_br) st->min_br = info.bitrate_kbps;
      if (info.bitrate_kbps > st->max_br) st->max_br = info.bitrate_kbps;
    }

    st->running_mp3 += 1 + p->mp3FramesSkipped;
    st->running_pcm += pcm_in;

    if (st->running_pcm >= st->next_target && st->hist_count > 0) {
      uint32_t last_idx = st->hist_count - 1;
      if (st->hist[last_idx].pcm_frame >= p->delayInPCMFrames) {
        if (st->pt_count >= st->max_points) {
          uint32_t dst = 0;
          for (uint32_t i = 0; i < st->pt_count; i += 2) {
            st->pts[dst++] = st->pts[i];
          }
          st->pt_count = dst;
          st->step_pcm *= 2;
        }
        st->pts[st->pt_count].seekPosInBytes = st->hist[0].byte_pos;
        st->pts[st->pt_count].pcmFrameIndex = st->hist[last_idx].pcm_frame;
        st->pts[st->pt_count].mp3FramesToDiscard = (drmp3_uint16)(st->hist[last_idx].mp3_frame - st->hist[0].mp3_frame);
        st->pts[st->pt_count].pcmFramesToDiscard = 0;
        st->pt_count++;
        st->next_target = st->running_pcm + st->step_pcm;
      }
    }
  }

  st->active = 0;
  drmp3_seek_point* pts = st->pts;
  st->pts = NULL;

  if (st->valid_frames == 0 || st->running_pcm == 0) {
    tracked_free(pts, NULL);
    g_last_error = ERR_EMPTY_AUDIO;
    return -1;
  }

  uint64_t effective_total = st->running_pcm;
  if (p->totalPCMFrameCount != DRMP3_UINT64_MAX && p->totalPCMFrameCount < effective_total) {
    effective_total = p->totalPCMFrameCount;
  }
  uint64_t usable = effective_total;
  if (usable >= p->delayInPCMFrames) {
    usable -= p->delayInPCMFrames;
  }
  if (p->totalPCMFrameCount != DRMP3_UINT64_MAX &&
      effective_total == p->totalPCMFrameCount &&
      usable >= p->paddingInPCMFrames) {
    usable -= p->paddingInPCMFrames;
  }

  if (usable == 0) {
    tracked_free(pts, NULL);
    g_last_error = ERR_EMPTY_AUDIO;
    return -1;
  }

  uint64_t out_frames = scale_frames(usable, TARGET_RATE, d->sample_rate);
  if (out_frames == 0) {
    tracked_free(pts, NULL);
    g_last_error = ERR_EMPTY_AUDIO;
    return -1;
  }
  if (out_frames > MAX_OUT_FRAMES) {
    tracked_free(pts, NULL);
    g_last_error = ERR_TOO_LONG;
    return -1;
  }

  if (st->min_br > 0 && st->max_br > st->min_br) {
    d->bitrate_kind = d->has_xing ? BITRATE_VBR_XING : BITRATE_VBR_NO_XING;
  } else {
    d->bitrate_kind = BITRATE_CBR;
  }

  d->total_src_frames = usable;
  d->total_out_frames = out_frames;
  d->delay_frames = p->delayInPCMFrames;
  d->padding_frames = p->paddingInPCMFrames;

  if (d->seek_points) tracked_free(d->seek_points, NULL);
  if (st->pt_count > 0) {
    drmp3_seek_point* exact = (drmp3_seek_point*)tracked_realloc(pts, sizeof(drmp3_seek_point) * st->pt_count, NULL);
    d->seek_points = exact ? exact : pts;
    d->seek_count = st->pt_count;
    drmp3_bind_seek_table(p, st->pt_count, d->seek_points);
  } else {
    tracked_free(pts, NULL);
    d->seek_points = NULL;
    d->seek_count = 0;
    drmp3_bind_seek_table(p, 0, NULL);
  }

  if (!drmp3_seek_to_start_of_stream(p)) {
    g_last_error = ERR_SEEK;
    return -1;
  }
  d->src_cursor = 0;
  d->src_cursor_valid = 1;
  return (int32_t)d->seek_count;
}

EXPORT int32_t codec_build_index(uint32_t dec_ptr, uint32_t max_points) {
  int32_t rc = codec_index_begin(dec_ptr, max_points);
  if (rc < 0) return rc;
  return codec_index_step(dec_ptr);
}

/* Bind a previously saved AudioIndex so cold opens skip scanning the MP3 stream. */
EXPORT int32_t codec_bind_index(
  uint32_t dec_ptr,
  uint32_t count,
  uint32_t points_f64_ptr,
  double total_src_frames,
  uint32_t bitrate_kind
) {
  Decoder* d = (Decoder*)(uintptr_t)dec_ptr;
  if (!d) {
    g_last_error = ERR_INVALID_ARGS;
    return -1;
  }
  if (d->format == FORMAT_WAV) {
    return 0;
  }

  if (d->seek_points) {
    tracked_free(d->seek_points, NULL);
    d->seek_points = NULL;
    d->seek_count = 0;
  }

  if (count > 0) {
    const double* src = (const double*)(uintptr_t)points_f64_ptr;
    drmp3_seek_point* pts = (drmp3_seek_point*)tracked_malloc(sizeof(drmp3_seek_point) * count, NULL);
    if (!pts) {
      g_last_error = ERR_OUT_OF_MEMORY;
      return -1;
    }
    for (uint32_t i = 0; i < count; i++) {
      pts[i].seekPosInBytes = (drmp3_uint64)src[i * 4 + 0];
      pts[i].pcmFrameIndex = (drmp3_uint64)src[i * 4 + 1];
      pts[i].mp3FramesToDiscard = (drmp3_uint16)src[i * 4 + 2];
      pts[i].pcmFramesToDiscard = (drmp3_uint16)src[i * 4 + 3];
    }
    d->seek_points = pts;
    d->seek_count = count;
    drmp3_bind_seek_table(&d->mp3, count, d->seek_points);
  } else {
    drmp3_bind_seek_table(&d->mp3, 0, NULL);
  }

  d->total_src_frames = (uint64_t)total_src_frames;
  d->total_out_frames = scale_frames(d->total_src_frames, TARGET_RATE, d->sample_rate);
  d->bitrate_kind = bitrate_kind;
  d->src_cursor = 0;
  d->src_cursor_valid = 1;
  return 0;
}

/* ---- Metadata getters ---- */

EXPORT uint32_t codec_info_format(uint32_t dec_ptr) { return ((Decoder*)(uintptr_t)dec_ptr)->format; }
EXPORT uint32_t codec_info_channels(uint32_t dec_ptr) { return ((Decoder*)(uintptr_t)dec_ptr)->channels; }
EXPORT uint32_t codec_info_sample_rate(uint32_t dec_ptr) { return ((Decoder*)(uintptr_t)dec_ptr)->sample_rate; }
EXPORT uint32_t codec_info_bitrate_kind(uint32_t dec_ptr) { return ((Decoder*)(uintptr_t)dec_ptr)->bitrate_kind; }
EXPORT uint32_t codec_info_delay(uint32_t dec_ptr) { return ((Decoder*)(uintptr_t)dec_ptr)->delay_frames; }
EXPORT uint32_t codec_info_padding(uint32_t dec_ptr) { return ((Decoder*)(uintptr_t)dec_ptr)->padding_frames; }
EXPORT double codec_info_src_frames(uint32_t dec_ptr) { return (double)((Decoder*)(uintptr_t)dec_ptr)->total_src_frames; }
EXPORT double codec_info_out_frames(uint32_t dec_ptr) { return (double)((Decoder*)(uintptr_t)dec_ptr)->total_out_frames; }
EXPORT uint32_t codec_info_seek_count(uint32_t dec_ptr) { return ((Decoder*)(uintptr_t)dec_ptr)->seek_count; }

EXPORT void codec_export_seek_points(uint32_t dec_ptr, uint32_t out_f64_ptr) {
  Decoder* d = (Decoder*)(uintptr_t)dec_ptr;
  double* dst = (double*)(uintptr_t)out_f64_ptr;
  for (uint32_t i = 0; i < d->seek_count; i++) {
    dst[i * 4 + 0] = (double)d->seek_points[i].seekPosInBytes;
    dst[i * 4 + 1] = (double)d->seek_points[i].pcmFrameIndex;
    dst[i * 4 + 2] = (double)d->seek_points[i].mp3FramesToDiscard;
    dst[i * 4 + 3] = (double)d->seek_points[i].pcmFramesToDiscard;
  }
}

/* ---- Source seek + stereo read helpers ---- */

static int seek_src(Decoder* d, uint64_t frame, int force_seek) {
  if (!force_seek && d->src_cursor_valid && d->src_cursor == frame) {
    return 1;
  }
  int ok = 0;
  if (d->format == FORMAT_WAV) {
    ok = drwav_seek_to_pcm_frame(&d->wav, frame) ? 1 : 0;
  } else {
    ok = drmp3_seek_to_pcm_frame(&d->mp3, frame) ? 1 : 0;
  }
  if (!ok || d->io_error) {
    d->src_cursor_valid = 0;
    return 0;
  }
  d->src_cursor = frame;
  d->src_cursor_valid = 1;
  return 1;
}

static uint32_t read_src_stereo_s16(Decoder* d, uint32_t frames, int16_t* dst) {
  uint32_t ch = d->channels;
  uint32_t done = 0;
  while (done < frames) {
    uint32_t batch = frames - done;
    if (batch > 2048u) batch = 2048u;
    uint64_t got = 0;
    if (d->format == FORMAT_WAV) {
      got = drwav_read_pcm_frames_s16(&d->wav, batch, d->raw_chunk);
    } else {
      got = drmp3_read_pcm_frames_s16(&d->mp3, batch, d->raw_chunk);
    }
    if (d->io_error) {
      d->src_cursor_valid = 0;
      return done;
    }
    if (got == 0) break;
    uint32_t n = (uint32_t)got;
    if (ch == 2) {
      memcpy(dst + done * 2, d->raw_chunk, (size_t)n * 4);
    } else if (ch == 1) {
      for (uint32_t i = 0; i < n; i++) {
        int16_t s = d->raw_chunk[i];
        dst[(done + i) * 2] = s;
        dst[(done + i) * 2 + 1] = s;
      }
    } else {
      for (uint32_t i = 0; i < n; i++) {
        dst[(done + i) * 2] = d->raw_chunk[i * ch];
        dst[(done + i) * 2 + 1] = d->raw_chunk[i * ch + 1];
      }
    }
    done += n;
    d->src_cursor += n;
  }
  return done;
}

static uint32_t read_src_stereo_f32(Decoder* d, uint32_t frames, float* out_l, float* out_r) {
  uint32_t ch = d->channels;
  uint32_t done = 0;
  while (done < frames) {
    uint32_t batch = frames - done;
    if (batch > 2048u) batch = 2048u;
    uint64_t got = 0;
    if (d->format == FORMAT_WAV) {
      got = drwav_read_pcm_frames_f32(&d->wav, batch, d->raw_f32);
    } else {
      got = drmp3_read_pcm_frames_f32(&d->mp3, batch, d->raw_f32);
    }
    if (d->io_error) {
      d->src_cursor_valid = 0;
      return done;
    }
    if (got == 0) break;
    uint32_t n = (uint32_t)got;
    if (ch == 1) {
      for (uint32_t i = 0; i < n; i++) {
        float s = d->raw_f32[i];
        out_l[done + i] = s;
        out_r[done + i] = s;
      }
    } else {
      for (uint32_t i = 0; i < n; i++) {
        out_l[done + i] = d->raw_f32[i * ch];
        out_r[done + i] = d->raw_f32[i * ch + 1];
      }
    }
    done += n;
    d->src_cursor += n;
  }
  return done;
}

static inline int16_t float_to_s16(float x) {
  float scaled = x * 32768.0f;
  if (scaled >= 32767.0f) return 32767;
  if (scaled <= -32768.0f) return -32768;
  return (int16_t)(scaled >= 0.0f ? (scaled + 0.5f) : (scaled - 0.5f));
}

/*
 * Precomputes 512+1 phases of a 16-tap Blackman-windowed sinc FIR kernel (32.8 KiB)
 * once per non-44.1 kHz stream so resampling runs in pure multiply-adds with zero
 * inner-loop transcendental calls while staying 100% deterministic and seek-invariant.
 */
static void ensure_sinc_table(Decoder* d) {
  if (d->sinc_ready) return;
  const double pi = 3.14159265358979323846;
  const double cutoff = d->sample_rate > TARGET_RATE
    ? ((double)TARGET_RATE / (double)d->sample_rate) * 0.96
    : 0.96;

  for (uint32_t p = 0; p <= SINC_PHASES; p++) {
    double frac = (double)p / (double)SINC_PHASES;
    double w_sum = 0.0;
    double tmp[SINC_TAPS];
    for (int t = 0; t < SINC_TAPS; t++) {
      int k = t - (SINC_RADIUS - 1);
      double x = (double)k - frac;
      double sinc;
      if (fabs(x) < 1e-9) {
        sinc = cutoff;
      } else {
        double arg = pi * x * cutoff;
        sinc = sin(arg) / (pi * x);
      }
      double u = (x + (double)SINC_RADIUS) / (2.0 * (double)SINC_RADIUS);
      double win = (u <= 0.0 || u >= 1.0)
        ? 0.0
        : (0.42 - 0.5 * cos(2.0 * pi * u) + 0.08 * cos(4.0 * pi * u));
      tmp[t] = sinc * win;
      w_sum += tmp[t];
    }
    double inv = w_sum > 1e-12 ? (1.0 / w_sum) : 1.0;
    for (int t = 0; t < SINC_TAPS; t++) {
      d->sinc_table[p][t] = (float)(tmp[t] * inv);
    }
  }
  d->sinc_ready = 1;
}

static int32_t decode_resampled(
  Decoder* d,
  uint64_t out_start,
  uint32_t out_count,
  int16_t* dst,
  int force_seek
) {
  ensure_sinc_table(d);
  const uint32_t src_rate = d->sample_rate;

  uint64_t first_src_center = scale_frames(out_start, src_rate, TARGET_RATE);
  int64_t first_need = (int64_t)first_src_center - (SINC_RADIUS - 1);
  uint64_t seek_target = first_need > 0 ? (uint64_t)first_need : 0ULL;

  if (!seek_src(d, seek_target, force_seek)) {
    g_last_error = d->io_error ? ERR_IO : ERR_SEEK;
    return -1;
  }

  /* Sliding buffer holds source frames [buf_base, buf_base + buf_len). */
  uint64_t buf_base = seek_target;
  uint32_t buf_len = 0;

  for (uint32_t i = 0; i < out_count; i++) {
    uint64_t n = out_start + i;
    uint64_t q = n / TARGET_RATE;
    uint64_t r = n % TARGET_RATE;
    uint64_t num = r * (uint64_t)src_rate;
    uint64_t center = q * (uint64_t)src_rate + (num / TARGET_RATE);
    double frac = (double)(num % TARGET_RATE) / (double)TARGET_RATE;

    int64_t lo = (int64_t)center - (SINC_RADIUS - 1);
    int64_t hi = (int64_t)center + SINC_RADIUS;
    uint64_t want_end = hi >= 0 ? (uint64_t)hi + 1ULL : 0ULL;
    if (want_end > d->total_src_frames) want_end = d->total_src_frames;

    /* Refill / shift sliding window if want_end exceeds currently buffered source frames. */
    if (want_end > buf_base + buf_len) {
      int64_t keep_from = lo > 0 ? lo : 0;
      if ((uint64_t)keep_from > buf_base && (uint64_t)keep_from < buf_base + buf_len) {
        uint32_t drop = (uint32_t)((uint64_t)keep_from - buf_base);
        uint32_t remain = buf_len - drop;
        memmove(d->src_ring_l, d->src_ring_l + drop, remain * sizeof(float));
        memmove(d->src_ring_r, d->src_ring_r + drop, remain * sizeof(float));
        buf_base += drop;
        buf_len = remain;
      } else if ((uint64_t)keep_from >= buf_base + buf_len) {
        buf_base = (uint64_t)keep_from;
        buf_len = 0;
        if (d->src_cursor != buf_base) {
          if (!seek_src(d, buf_base, 1)) {
            g_last_error = d->io_error ? ERR_IO : ERR_SEEK;
            return -1;
          }
        }
      }

      uint32_t room = SRC_RING_FRAMES - buf_len;
      uint64_t left_in_file = d->total_src_frames > (buf_base + buf_len)
        ? d->total_src_frames - (buf_base + buf_len)
        : 0ULL;
      uint32_t to_read = room;
      if ((uint64_t)to_read > left_in_file) to_read = (uint32_t)left_in_file;
      if (to_read > 0) {
        uint32_t got = read_src_stereo_f32(d, to_read, d->src_ring_l + buf_len, d->src_ring_r + buf_len);
        if (d->io_error) {
          g_last_error = ERR_IO;
          return -1;
        }
        buf_len += got;
      }
    }

    double pf = frac * (double)SINC_PHASES;
    uint32_t p0 = (uint32_t)pf;
    if (p0 >= SINC_PHASES) p0 = SINC_PHASES - 1;
    float alpha = (float)(pf - (double)p0);
    float one_minus = 1.0f - alpha;
    const float* row0 = d->sinc_table[p0];
    const float* row1 = d->sinc_table[p0 + 1];

    float sum_l = 0.0f;
    float sum_r = 0.0f;
    if (lo >= (int64_t)buf_base && (uint64_t)(lo + SINC_TAPS) <= buf_base + buf_len) {
      uint32_t base_off = (uint32_t)((uint64_t)lo - buf_base);
      const float* sl = d->src_ring_l + base_off;
      const float* sr = d->src_ring_r + base_off;
      for (int t = 0; t < SINC_TAPS; t++) {
        float w = row0[t] * one_minus + row1[t] * alpha;
        sum_l += w * sl[t];
        sum_r += w * sr[t];
      }
    } else {
      for (int t = 0; t < SINC_TAPS; t++) {
        int64_t idx = lo + t;
        if (idx >= (int64_t)buf_base && (uint64_t)idx < buf_base + buf_len) {
          uint32_t off = (uint32_t)((uint64_t)idx - buf_base);
          float w = row0[t] * one_minus + row1[t] * alpha;
          sum_l += w * d->src_ring_l[off];
          sum_r += w * d->src_ring_r[off];
        }
      }
    }

    dst[i * 2] = float_to_s16(sum_l);
    dst[i * 2 + 1] = float_to_s16(sum_r);
  }

  return (int32_t)out_count;
}

EXPORT int32_t codec_decode_range(
  uint32_t dec_ptr,
  double out_start_frame,
  uint32_t out_frame_count,
  uint32_t out_s16_ptr,
  uint32_t force_seek
) {
  Decoder* d = (Decoder*)(uintptr_t)dec_ptr;
  g_last_error = ERR_OK;
  if (!d || out_start_frame < 0.0) {
    g_last_error = ERR_INVALID_ARGS;
    return -1;
  }
  d->io_error = 0;

  uint64_t start = (uint64_t)out_start_frame;
  if (start >= d->total_out_frames || out_frame_count == 0) {
    return 0;
  }
  uint64_t avail = d->total_out_frames - start;
  uint32_t want = out_frame_count;
  if ((uint64_t)want > avail) want = (uint32_t)avail;

  int16_t* dst = (int16_t*)(uintptr_t)out_s16_ptr;

  if (d->sample_rate == TARGET_RATE) {
    if (!seek_src(d, start, force_seek != 0)) {
      g_last_error = d->io_error == 2 ? ERR_NEED_DATA : (d->io_error ? ERR_IO : ERR_SEEK);
      return d->io_error == 2 ? -2 : -1;
    }
    uint32_t got = read_src_stereo_s16(d, want, dst);
    if (d->io_error == 2) {
      g_last_error = ERR_NEED_DATA;
      return -2;
    }
    if (d->io_error) {
      g_last_error = ERR_IO;
      return -1;
    }
    if (got < want) {
      memset(dst + got * 2, 0, (size_t)(want - got) * 4);
    }
    return (int32_t)want;
  }

  int32_t res = decode_resampled(d, start, want, dst, force_seek != 0);
  if (d->io_error == 2) {
    g_last_error = ERR_NEED_DATA;
    return -2;
  }
  return res;
}
