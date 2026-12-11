/*
 * Sone Video Studio native audio renderer.
 *
 * Renders one continuous programme from Sone's shared C++20 DSP core
 * (shared/SoneAudio/Sources/SoneDSP) and streams it to disk as interleaved
 * stereo s16le PCM. Memory stays constant for any length: the engine renders
 * 4096-frame I/O blocks (in 128-frame DSP quanta, the same quantum as the web
 * AudioWorklet), each block is converted and written at once, and only the
 * 8 s loop head is held in memory when --loop is on.
 *
 * render-video.mjs writes the job file. Every SoneEngineConfig in it comes
 * from the app's own packEngineConfig() (src/audio/wasmConfigPack.ts) as the
 * 73-float packed layout, and is unpacked here exactly like
 * wasm_commit_packed_config() in sone_wasm_exports.cpp.
 *
 * Job file (one directive per line, '#' starts a comment):
 *   rate <hz>                     engine and output sample rate
 *   seed <lo> <hi>                engine seed words
 *   warm_frames <n>               rendered, then discarded (loop only)
 *   program_frames <n>            frames in the final programme
 *   xfade_frames <n>              loop: tail frames cross-faded into the head
 *   env_hop <frames>              RMS envelope window (sample_rate / fps)
 *   dsp_block <n>                 frames per sone_dsp_render call (<= 1024)
 *   io_block <n>                  frames per write
 *   pack <path>                   PCM sample pack (magic "SONP")
 *   require_samples <0|1>         fail if the music kit did not load
 *   pcm_out <path>                s16le output
 *   env_out <path>                float32 RMS envelope output
 *   config <73 floats>            initial packed config
 *   event <render_frame> config <73 floats>
 *   event <render_frame> chime <kind>
 *
 * Render frames count from the first rendered sample (warm-up included).
 * Stats JSON goes to stdout; progress lines go to stderr.
 */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <algorithm>
#include <chrono>
#include <string>
#include <vector>

#include "sone_dsp.h"

namespace {

constexpr int kPackedConfigLength = 73;
/* Soft knee from -1 dBFS that never passes -0.5 dBFS, so AAC overshoot stays
 * under -0.1 dBFS. The engine's own limiter holds -1 dBTP, so this only
 * rounds loop-crossfade sums of two uncorrelated signals. */
constexpr float kKnee = 0.891f;     /* -1.0 dBFS */
constexpr float kCeiling = 0.944f;  /* -0.5 dBFS */
constexpr float kKneeRoom = kCeiling - kKnee;

[[noreturn]] void die(const char* fmt, const char* arg = "") {
    fprintf(stderr, "sone_video_audio: ");
    fprintf(stderr, fmt, arg);
    fprintf(stderr, "\n");
    exit(1);
}

struct Event {
    uint64_t frame = 0;
    bool has_config = false;
    float packed[kPackedConfigLength] = {};
    int32_t chime = -1;
};

struct Job {
    float rate = 48000.0f;
    uint32_t seed_lo = 0x12345678u;
    uint32_t seed_hi = 0x534F4E45u;
    uint64_t warm = 0;
    uint64_t program = 0;
    uint64_t xfade = 0;
    double env_hop = 2000.0;
    uint32_t dsp_block = 128;
    uint32_t io_block = 4096;
    std::string pack;
    bool require_samples = false;
    std::string pcm_out;
    std::string env_out;
    bool has_config = false;
    float packed[kPackedConfigLength] = {};
    std::vector<Event> events;
};

/* Mirrors wasm_commit_packed_config(): start from the defaults, then set every field. */
SoneEngineConfig unpack_config(const float* p) {
    SoneEngineConfig cfg{};
    sone_dsp_default_config(&cfg);
    cfg.mode = static_cast<int32_t>(p[0]);
    cfg.is_playing = static_cast<int32_t>(p[1]);
    cfg.master_volume = p[2];
    cfg.sleep_fade_gain = p[3];
    cfg.master_warmth_tilt = p[4];
    cfg.output_route = static_cast<int32_t>(p[5]);
    cfg.circadian_phase = static_cast<int32_t>(p[6]);
    cfg.session_age_sec = p[7];
    cfg.music_source = static_cast<int32_t>(p[8]);
    cfg.hybrid_balance = p[9];
    cfg.music_volume = p[10];
    cfg.bpm = p[11];
    cfg.brightness = p[12];
    cfg.key_index = static_cast<int32_t>(p[13]);
    cfg.user_locked_key = static_cast<int32_t>(p[14]);
    cfg.drums_enabled = static_cast<int32_t>(p[15]);
    cfg.lofi_groove = static_cast<int32_t>(p[16]);
    cfg.lofi_timbre = static_cast<int32_t>(p[17]);
    cfg.melody_enabled = static_cast<int32_t>(p[18]);
    cfg.ambient_chapter = static_cast<int32_t>(p[19]);
    cfg.pressing_active = static_cast<int32_t>(p[20]);
    cfg.pressing_root_hz = p[21];
    cfg.binaural_enabled = static_cast<int32_t>(p[22]);
    cfg.binaural_beat_hz = p[23];
    cfg.binaural_carrier_hz = p[24];
    cfg.binaural_harmonic_lock = static_cast<int32_t>(p[25]);
    cfg.binaural_tone_style = static_cast<int32_t>(p[26]);
    cfg.binaural_delivery = static_cast<int32_t>(p[27]);
    cfg.binaural_volume = p[28];
    cfg.neural_enabled = static_cast<int32_t>(p[29]);
    cfg.neural_mod_rate_hz = p[30];
    cfg.neural_depth = p[31];
    cfg.neural_spatial_motion = static_cast<int32_t>(p[32]);
    cfg.neural_bypass = static_cast<int32_t>(p[33]);
    cfg.arc_beat_override_hz = p[34];
    cfg.arc_neural_override_hz = p[35];
    for (uint32_t i = 0; i < SONE_DSP_MAX_ATMOSPHERES; ++i) {
        cfg.atmos_level[i] = p[36 + i];
        cfg.atmos_tone[i] = p[49 + i];
        cfg.atmos_motion[i] = p[59 + i];
    }
    cfg.noise_warmth = p[46];
    cfg.noise_motion = p[47];
    cfg.noise_meander = static_cast<int32_t>(p[48]);
    cfg.palette = static_cast<int32_t>(p[69]);
    cfg.neural_rhythm_lock = static_cast<int32_t>(p[70]);
    cfg.sleep_remaining_sec = p[71];
    cfg.sleep_window_sec = p[72];
    return cfg;
}

void read_floats(char*& cursor, float* out, int n, const char* what) {
    for (int i = 0; i < n; ++i) {
        char* end = nullptr;
        out[i] = strtof(cursor, &end);
        if (end == cursor) die("job file: %s needs 73 packed floats", what);
        cursor = end;
    }
}

Job parse_job(const char* path) {
    FILE* f = fopen(path, "rb");
    if (!f) die("cannot open job file %s", path);
    Job job;
    std::vector<char> line(1 << 16);
    while (fgets(line.data(), static_cast<int>(line.size()), f)) {
        char* c = line.data();
        while (*c == ' ' || *c == '\t') ++c;
        if (*c == '#' || *c == '\n' || *c == '\r' || *c == '\0') continue;
        char key[32] = {};
        int used = 0;
        if (sscanf(c, "%31s%n", key, &used) != 1) continue;
        char* rest = c + used;
        const std::string k = key;
        if (k == "rate") job.rate = strtof(rest, nullptr);
        else if (k == "seed") {
            char* end = nullptr;
            job.seed_lo = static_cast<uint32_t>(strtoul(rest, &end, 0));
            job.seed_hi = static_cast<uint32_t>(strtoul(end, nullptr, 0));
        } else if (k == "warm_frames") job.warm = strtoull(rest, nullptr, 10);
        else if (k == "program_frames") job.program = strtoull(rest, nullptr, 10);
        else if (k == "xfade_frames") job.xfade = strtoull(rest, nullptr, 10);
        else if (k == "env_hop") job.env_hop = strtod(rest, nullptr);
        else if (k == "dsp_block") job.dsp_block = static_cast<uint32_t>(strtoul(rest, nullptr, 10));
        else if (k == "io_block") job.io_block = static_cast<uint32_t>(strtoul(rest, nullptr, 10));
        else if (k == "require_samples") job.require_samples = strtol(rest, nullptr, 10) != 0;
        else if (k == "pack" || k == "pcm_out" || k == "env_out") {
            while (*rest == ' ' || *rest == '\t') ++rest;
            std::string v = rest;
            while (!v.empty() && (v.back() == '\n' || v.back() == '\r')) v.pop_back();
            if (k == "pack") job.pack = v;
            else if (k == "pcm_out") job.pcm_out = v;
            else job.env_out = v;
        } else if (k == "config") {
            read_floats(rest, job.packed, kPackedConfigLength, "config");
            job.has_config = true;
        } else if (k == "event") {
            Event ev;
            char* end = nullptr;
            ev.frame = strtoull(rest, &end, 10);
            rest = end;
            char kind[16] = {};
            if (sscanf(rest, "%15s%n", kind, &used) != 1) die("job file: event needs a kind");
            rest += used;
            if (strcmp(kind, "config") == 0) {
                read_floats(rest, ev.packed, kPackedConfigLength, "event config");
                ev.has_config = true;
            } else if (strcmp(kind, "chime") == 0) {
                ev.chime = static_cast<int32_t>(strtol(rest, nullptr, 10));
            } else {
                die("job file: unknown event kind %s", kind);
            }
            job.events.push_back(ev);
        } else {
            die("job file: unknown directive %s", key);
        }
    }
    fclose(f);
    if (!job.has_config) die("job file: missing config%s");
    if (job.program == 0) die("job file: program_frames must be > 0%s");
    if (job.xfade > job.program / 2) die("job file: xfade_frames is too long for the programme%s");
    if (job.pcm_out.empty() || job.env_out.empty()) die("job file: pcm_out and env_out are required%s");
    if (job.dsp_block == 0 || job.dsp_block > SONE_DSP_MAX_BLOCK_FRAMES) job.dsp_block = 128;
    if (job.io_block < job.dsp_block) job.io_block = 4096;
    std::stable_sort(job.events.begin(), job.events.end(),
                     [](const Event& a, const Event& b) { return a.frame < b.frame; });
    return job;
}

/*
 * Streams the PCM pack into the engine one asset at a time. The engine copies
 * each sample into its arena, so the host never holds the whole pack twice.
 * Returns the number of registered samples.
 */
uint32_t load_pack(SoneEngine* eng, const std::string& path, std::vector<float>& arena) {
    FILE* f = fopen(path.c_str(), "rb");
    if (!f) die("cannot open sample pack %s", path.c_str());
    uint32_t magic = 0, count = 0;
    if (fread(&magic, 4, 1, f) != 1 || magic != 0x534F4E50u) die("bad sample pack magic in %s", path.c_str());
    if (fread(&count, 4, 1, f) != 1) die("truncated sample pack %s", path.c_str());

    /* Pass 1: size the arena from the headers. */
    const long data_start = ftell(f);
    uint64_t total_floats = 0;
    for (uint32_t i = 0; i < count; ++i) {
        int32_t hdr[7];
        if (fread(hdr, 4, 7, f) != 7) die("truncated sample pack header in %s", path.c_str());
        const uint32_t frames = static_cast<uint32_t>(hdr[6]);
        const uint32_t ch = hdr[5] >= 2 ? 2u : 1u;
        total_floats += static_cast<uint64_t>(frames) * ch;
        if (fseek(f, static_cast<long>(frames) * 4L * ch, SEEK_CUR) != 0) die("truncated sample pack %s", path.c_str());
    }
    if (total_floats + 1024u > 0xFFFFFFFFull) die("sample pack is too large%s");
    arena.assign(static_cast<size_t>(total_floats + 1024u), 0.0f);
    sone_dsp_set_sample_arena(eng, arena.data(), static_cast<uint32_t>(arena.size()));

    /* Pass 2: register. */
    fseek(f, data_start, SEEK_SET);
    std::vector<float> left, right;
    uint32_t registered = 0;
    for (uint32_t i = 0; i < count; ++i) {
        int32_t bank = 0, midi = 0, vel = 0, channels = 1;
        float tune = 0.0f, sr = 44100.0f;
        uint32_t frames = 0;
        if (fread(&bank, 4, 1, f) != 1 || fread(&midi, 4, 1, f) != 1 || fread(&vel, 4, 1, f) != 1 ||
            fread(&tune, 4, 1, f) != 1 || fread(&sr, 4, 1, f) != 1 || fread(&channels, 4, 1, f) != 1 ||
            fread(&frames, 4, 1, f) != 1) {
            die("truncated sample pack %s", path.c_str());
        }
        left.resize(frames);
        if (fread(left.data(), sizeof(float), frames, f) != frames) die("truncated sample pack %s", path.c_str());
        if (channels >= 2) {
            right.resize(frames);
            if (fread(right.data(), sizeof(float), frames, f) != frames) die("truncated sample pack %s", path.c_str());
        }
        const int32_t st = sone_dsp_register_sample(eng, bank, midi, vel, tune, sr, channels, frames, left.data(),
                                                    channels >= 2 ? right.data() : nullptr);
        if (st == SONE_OK) ++registered;
    }
    fclose(f);
    return registered;
}

inline float soft_knee(float x) {
    const float a = fabsf(x);
    if (a <= kKnee) return x;
    return copysignf(kKnee + kKneeRoom * tanhf((a - kKnee) / kKneeRoom), x);
}

inline int16_t to_s16(float x) {
    const float v = fmaxf(-1.0f, fminf(1.0f, x));
    return static_cast<int16_t>(lrintf(v < 0.0f ? v * 32768.0f : v * 32767.0f));
}

/* Final programme writer: knee, s16 conversion, RMS envelope, peak and clip stats. */
struct Writer {
    FILE* pcm = nullptr;
    FILE* env = nullptr;
    double hop = 2000.0;
    double env_sum = 0.0;
    uint64_t env_count = 0;
    uint64_t env_frames = 0;
    uint64_t written = 0;
    float peak_in = 0.0f;   /* before the knee */
    float peak_out = 0.0f;  /* after the knee */
    uint64_t knee_hits = 0;
    uint64_t full_scale = 0;
    double sum_sq = 0.0;
    std::vector<int16_t> buf;

    void open(const Job& job) {
        pcm = fopen(job.pcm_out.c_str(), "wb");
        if (!pcm) die("cannot open %s", job.pcm_out.c_str());
        env = fopen(job.env_out.c_str(), "wb");
        if (!env) die("cannot open %s", job.env_out.c_str());
        hop = job.env_hop;
        buf.resize(static_cast<size_t>(job.io_block) * 2u);
    }

    void push(const float* l, const float* r, uint32_t n) {
        if (buf.size() < static_cast<size_t>(n) * 2u) buf.resize(static_cast<size_t>(n) * 2u);
        for (uint32_t i = 0; i < n; ++i) {
            const float al = fabsf(l[i]), ar = fabsf(r[i]);
            peak_in = fmaxf(peak_in, fmaxf(al, ar));
            if (al > kKnee || ar > kKnee) ++knee_hits;
            const int16_t sl = to_s16(soft_knee(l[i]));
            const int16_t sr = to_s16(soft_knee(r[i]));
            if (sl == 32767 || sl == -32768 || sr == 32767 || sr == -32768) ++full_scale;
            buf[i * 2] = sl;
            buf[i * 2 + 1] = sr;
            const float ol = sl / 32768.0f, orr = sr / 32768.0f;
            peak_out = fmaxf(peak_out, fmaxf(fabsf(ol), fabsf(orr)));
            sum_sq += 0.5 * (static_cast<double>(ol) * ol + static_cast<double>(orr) * orr);
            /* Same formula as the old ProgramWriter.accumulateEnvelope(): mono mid RMS. */
            const double m = (static_cast<double>(sl) + static_cast<double>(sr)) / 65536.0;
            env_sum += m * m;
            ++env_count;
            if (static_cast<double>(env_count) >= hop) flush_env();
        }
        if (fwrite(buf.data(), sizeof(int16_t), static_cast<size_t>(n) * 2u, pcm) != static_cast<size_t>(n) * 2u) {
            die("write failed (disk full?)%s");
        }
        written += n;
    }

    void flush_env() {
        const float v = static_cast<float>(sqrt(env_sum / static_cast<double>(env_count)));
        fwrite(&v, sizeof(float), 1, env);
        ++env_frames;
        env_sum = 0.0;
        env_count = 0;
    }

    void close() {
        if (env_count > 0) flush_env();
        fclose(pcm);
        fclose(env);
    }
};

} // namespace

int main(int argc, char** argv) {
    if (argc < 2) {
        fprintf(stderr, "usage: sone_video_audio <job-file>\n");
        return 2;
    }
    const Job job = parse_job(argv[1]);

    SoneEngine* eng = sone_dsp_create(job.rate, job.seed_lo, job.seed_hi);
    if (!eng) die("sone_dsp_create failed%s");

    std::vector<float> arena;
    uint32_t samples_loaded = 0;
    if (!job.pack.empty()) samples_loaded = load_pack(eng, job.pack, arena);

    const SoneEngineConfig initial = unpack_config(job.packed);
    if (sone_dsp_set_config(eng, &initial) != SONE_OK) die("sone_dsp_set_config rejected the initial config%s");

    const uint64_t total = job.warm + job.program + job.xfade;
    const uint64_t loop_keep_from = job.warm;              /* head starts here */
    const uint64_t body_from = job.warm + job.xfade;       /* straight output starts here */
    const uint64_t tail_from = job.warm + job.program;     /* cross-fade region starts here */

    Writer w;
    w.open(job);
    std::vector<float> head_l(job.xfade), head_r(job.xfade);
    std::vector<float> bl(job.io_block), br(job.io_block);
    std::vector<float> ol(job.io_block), orr(job.io_block);

    size_t next_event = 0;
    int32_t chimes = 0, config_events = 0;
    bool kit_checked = false;
    SoneTelemetry tel{};
    uint32_t max_faults = 0;
    uint32_t delivery = 0;
    float left_hz = 0.0f, right_hz = 0.0f;
    char key_label[24] = {};

    const auto t0 = std::chrono::steady_clock::now();
    auto last_progress = t0;
    uint64_t pos = 0;
    while (pos < total) {
        const uint32_t n = static_cast<uint32_t>(std::min<uint64_t>(job.io_block, total - pos));
        /* Render in DSP quanta, splitting at event frames so every event lands sample-exact. */
        uint32_t done = 0;
        while (done < n) {
            const uint64_t g = pos + done;
            while (next_event < job.events.size() && job.events[next_event].frame <= g) {
                const Event& ev = job.events[next_event++];
                if (ev.has_config) {
                    const SoneEngineConfig c = unpack_config(ev.packed);
                    if (sone_dsp_set_config(eng, &c) != SONE_OK) die("sone_dsp_set_config rejected an event config%s");
                    ++config_events;
                }
                if (ev.chime >= 0) {
                    sone_dsp_trigger_chime(eng, ev.chime);
                    ++chimes;
                }
            }
            uint32_t step = std::min<uint32_t>(job.dsp_block, n - done);
            if (next_event < job.events.size()) {
                const uint64_t to_event = job.events[next_event].frame - g;
                if (to_event < step) step = static_cast<uint32_t>(to_event);
            }
            sone_dsp_render(eng, nullptr, nullptr, bl.data() + done, br.data() + done, step);
            done += step;
        }

        sone_dsp_get_telemetry(eng, &tel);
        max_faults = std::max(max_faults, tel.fault_count);
        if (!kit_checked && pos + n >= static_cast<uint64_t>(job.rate)) {
            kit_checked = true;
            if (job.require_samples && !tel.sample_kit_loaded) {
                die("the music sample kit did not load (%s); refusing to render without samples", job.pack.c_str());
            }
        }

        /* Route rendered frames: warm-up -> discard, head -> hold, body -> write, tail -> cross-fade. */
        uint32_t out_n = 0;
        for (uint32_t i = 0; i < n; ++i) {
            const uint64_t g = pos + i;
            if (g < loop_keep_from) continue;
            if (g < body_from) {
                head_l[g - loop_keep_from] = bl[i];
                head_r[g - loop_keep_from] = br[i];
                continue;
            }
            if (g < tail_from) {
                ol[out_n] = bl[i];
                orr[out_n] = br[i];
                ++out_n;
                continue;
            }
            const uint64_t j = g - tail_from;
            const double th = (M_PI / 2.0) * (static_cast<double>(j) / static_cast<double>(job.xfade));
            const float g_out = static_cast<float>(cos(th));
            const float g_in = static_cast<float>(sin(th));
            ol[out_n] = bl[i] * g_out + head_l[j] * g_in;
            orr[out_n] = br[i] * g_out + head_r[j] * g_in;
            ++out_n;
        }
        if (out_n > 0) w.push(ol.data(), orr.data(), out_n);
        pos += n;

        const auto now = std::chrono::steady_clock::now();
        if (std::chrono::duration<double>(now - last_progress).count() >= 1.0 || pos == total) {
            last_progress = now;
            const double el = std::chrono::duration<double>(now - t0).count();
            fprintf(stderr, "progress %llu %llu %.3f\n", static_cast<unsigned long long>(pos),
                    static_cast<unsigned long long>(total), el);
            fflush(stderr);
        }
    }
    const double render_sec = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
    w.close();

    sone_dsp_get_telemetry(eng, &tel);
    max_faults = std::max(max_faults, tel.fault_count);
    delivery = static_cast<uint32_t>(tel.active_delivery_mode);
    left_hz = tel.left_ear_hz;
    right_hz = tel.right_ear_hz;
    memcpy(key_label, tel.key_label, sizeof(key_label) - 1);
    for (char& ch : key_label) {
        if (ch == '"' || ch == '\\' || (ch != 0 && ch < 32)) ch = ' ';
    }

    if (w.written != job.program) {
        fprintf(stderr, "sone_video_audio: wrote %llu of %llu frames\n", static_cast<unsigned long long>(w.written),
                static_cast<unsigned long long>(job.program));
        return 1;
    }

    const double rms = sqrt(w.sum_sq / static_cast<double>(std::max<uint64_t>(1, w.written)));
    printf(
        "{\"renderSec\":%.3f,\"renderedFrames\":%llu,\"programFrames\":%llu,\"envFrames\":%llu,"
        "\"realtimeX\":%.2f,\"samplesLoaded\":%u,\"sampleKitLoaded\":%d,\"faultCount\":%u,"
        "\"peakPreKneeDb\":%.3f,\"peakDb\":%.3f,\"rmsDb\":%.3f,\"kneeFrames\":%llu,\"fullScaleFrames\":%llu,"
        "\"deliveryMode\":%u,\"leftEarHz\":%.3f,\"rightEarHz\":%.3f,\"configEvents\":%d,\"chimes\":%d,"
        "\"keyLabel\":\"%s\",\"latencyFrames\":%u}\n",
        render_sec, static_cast<unsigned long long>(total), static_cast<unsigned long long>(w.written),
        static_cast<unsigned long long>(w.env_frames),
        (static_cast<double>(total) / job.rate) / std::max(1e-9, render_sec), samples_loaded, tel.sample_kit_loaded,
        max_faults, 20.0 * log10(std::max(1e-9, static_cast<double>(w.peak_in))),
        20.0 * log10(std::max(1e-9, static_cast<double>(w.peak_out))), 20.0 * log10(std::max(1e-12, rms)),
        static_cast<unsigned long long>(w.knee_hits), static_cast<unsigned long long>(w.full_scale), delivery,
        left_hz, right_hz, config_events, chimes, key_label, sone_dsp_latency_frames(eng));

    sone_dsp_destroy(eng);
    return 0;
}
