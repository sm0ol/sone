#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <chrono>
#include <sys/resource.h>
#include <string>
#include <vector>

#include "sone_dsp.h"

namespace {

struct PcmAsset {
    int32_t bank;
    int32_t midi;
    int32_t vel_tier;
    float tune_cents;
    float sample_rate;
    int32_t channels;
    std::vector<float> left;
    std::vector<float> right;
};

static bool load_pcm_pack(const char* path, std::vector<PcmAsset>& out) {
    FILE* f = fopen(path, "rb");
    if (!f) return false;
    uint32_t magic = 0, count = 0;
    if (fread(&magic, 4, 1, f) != 1 || magic != 0x534F4E50u) { fclose(f); return false; }
    if (fread(&count, 4, 1, f) != 1) { fclose(f); return false; }
    out.reserve(count);
    for (uint32_t i = 0; i < count; ++i) {
        PcmAsset a{};
        uint32_t frames = 0;
        if (fread(&a.bank, 4, 1, f) != 1 ||
            fread(&a.midi, 4, 1, f) != 1 ||
            fread(&a.vel_tier, 4, 1, f) != 1 ||
            fread(&a.tune_cents, 4, 1, f) != 1 ||
            fread(&a.sample_rate, 4, 1, f) != 1 ||
            fread(&a.channels, 4, 1, f) != 1 ||
            fread(&frames, 4, 1, f) != 1) {
            fclose(f);
            return false;
        }
        a.left.resize(frames);
        if (fread(a.left.data(), sizeof(float), frames, f) != frames) { fclose(f); return false; }
        if (a.channels >= 2) {
            a.right.resize(frames);
            if (fread(a.right.data(), sizeof(float), frames, f) != frames) { fclose(f); return false; }
        }
        out.push_back(std::move(a));
    }
    fclose(f);
    return true;
}

static void write_wav_16(const char* path, const std::vector<float>& L, const std::vector<float>& R, uint32_t sr) {
    FILE* f = fopen(path, "wb");
    if (!f) { fprintf(stderr, "Cannot open %s\n", path); exit(1); }
    uint32_t frames = static_cast<uint32_t>(L.size());
    uint32_t data_bytes = frames * 4u;
    uint32_t riff_size = 36u + data_bytes;
    uint16_t audio_fmt = 1, channels = 2, block_align = 4, bits = 16;
    uint32_t fmt_size = 16, byte_rate = sr * 4u;
    fwrite("RIFF", 1, 4, f); fwrite(&riff_size, 4, 1, f);
    fwrite("WAVEfmt ", 1, 8, f); fwrite(&fmt_size, 4, 1, f);
    fwrite(&audio_fmt, 2, 1, f); fwrite(&channels, 2, 1, f);
    fwrite(&sr, 4, 1, f); fwrite(&byte_rate, 4, 1, f);
    fwrite(&block_align, 2, 1, f); fwrite(&bits, 2, 1, f);
    fwrite("data", 1, 4, f); fwrite(&data_bytes, 4, 1, f);

    std::vector<int16_t> pcm(frames * 2u);
    for (uint32_t i = 0; i < frames; ++i) {
        float fl = fmaxf(-1.0f, fminf(1.0f, L[i]));
        float fr = fmaxf(-1.0f, fminf(1.0f, R[i]));
        pcm[i * 2] = static_cast<int16_t>(lrintf(fl * 32767.0f));
        pcm[i * 2 + 1] = static_cast<int16_t>(lrintf(fr * 32767.0f));
    }
    fwrite(pcm.data(), sizeof(int16_t), pcm.size(), f);
    fclose(f);
}

static void configure_scenario(SoneEngineConfig& cfg, const std::string& sc) {
    sone_dsp_default_config(&cfg);
    cfg.is_playing = 1;
    for (uint32_t i = 0; i < SONE_DSP_MAX_ATMOSPHERES; ++i) cfg.atmos_level[i] = 0.0f;

    if (sc == "pure-brown" || sc == "pure-brown-warm") {
        cfg.mode = SONE_MODE_PURE;
        cfg.binaural_enabled = 0;
        cfg.neural_enabled = 0;
        cfg.atmos_level[SONE_ATMOS_BROWN] = 0.55f;
        cfg.noise_warmth = (sc == "pure-brown-warm") ? 0.15f : 0.46f;
        cfg.noise_motion = 0.22f;
        if (sc == "pure-brown-warm") cfg.master_warmth_tilt = -0.5f;
    } else if (sc == "pure-rain-fire") {
        cfg.mode = SONE_MODE_PURE;
        cfg.binaural_enabled = 0;
        cfg.neural_enabled = 0;
        cfg.atmos_level[SONE_ATMOS_RAIN] = 0.52f;
        cfg.atmos_level[SONE_ATMOS_FIRE] = 0.45f;
        cfg.noise_warmth = 0.5f;
        cfg.noise_motion = 0.45f;
    } else if (sc == "pure-waves-wind") {
        cfg.mode = SONE_MODE_PURE;
        cfg.binaural_enabled = 0;
        cfg.neural_enabled = 0;
        cfg.atmos_level[SONE_ATMOS_WAVES] = 0.55f;
        cfg.atmos_level[SONE_ATMOS_WIND] = 0.42f;
        cfg.noise_warmth = 0.5f;
        cfg.noise_motion = 0.55f;
    } else if (sc == "pure-thunder-bowl") {
        cfg.mode = SONE_MODE_PURE;
        cfg.binaural_enabled = 0;
        cfg.neural_enabled = 0;
        cfg.atmos_level[SONE_ATMOS_THUNDER] = 0.48f;
        cfg.atmos_level[SONE_ATMOS_BOWL] = 0.42f;
        cfg.noise_warmth = 0.45f;
        cfg.noise_motion = 0.5f;
    } else if (sc == "drift-ambient") {
        cfg.mode = SONE_MODE_RELAX;
        cfg.master_volume = 0.72f;
        cfg.music_source = SONE_SOURCE_AMBIENT;
        cfg.hybrid_balance = 0.10f;
        cfg.music_volume = 0.76f;
        cfg.bpm = 66.0f;
        cfg.brightness = 0.38f;
        cfg.binaural_enabled = 1;
        cfg.binaural_beat_hz = 8.0f;
        cfg.binaural_carrier_hz = 174.0f;
        cfg.binaural_volume = 0.32f;
        cfg.neural_enabled = 1;
        cfg.neural_mod_rate_hz = 6.0f;
        cfg.neural_depth = 0.28f;
        cfg.neural_rhythm_lock = 0;
        cfg.atmos_level[SONE_ATMOS_BROWN] = 0.08f;
        cfg.atmos_level[SONE_ATMOS_PINK] = 0.12f;
        cfg.atmos_level[SONE_ATMOS_RAIN] = 0.26f;
        cfg.atmos_level[SONE_ATMOS_VINYL] = 0.06f;
    } else if (sc == "steady-hybrid") {
        cfg.mode = SONE_MODE_FOCUS;
        cfg.master_volume = 0.78f;
        cfg.music_source = SONE_SOURCE_HYBRID;
        cfg.hybrid_balance = 0.55f;
        cfg.music_volume = 0.72f;
        cfg.bpm = 74.0f;
        cfg.brightness = 0.58f;
        cfg.binaural_enabled = 1;
        cfg.binaural_beat_hz = 14.0f;
        cfg.binaural_carrier_hz = 196.0f;
        cfg.binaural_volume = 0.28f;
        cfg.neural_enabled = 1;
        cfg.neural_mod_rate_hz = 14.0f;
        cfg.neural_depth = 0.42f;
        cfg.neural_rhythm_lock = 0;
        cfg.atmos_level[SONE_ATMOS_BROWN] = 0.14f;
        cfg.atmos_level[SONE_ATMOS_PINK] = 0.06f;
        cfg.atmos_level[SONE_ATMOS_RAIN] = 0.14f;
    } else if (sc == "pulse-lofi" || sc == "pulse-lofi-sessionB") {
        cfg.mode = SONE_MODE_ADHD_BETA;
        cfg.master_volume = 0.80f;
        cfg.music_source = SONE_SOURCE_LOFI;
        cfg.hybrid_balance = 0.80f;
        cfg.music_volume = 0.78f;
        cfg.bpm = 80.0f;
        cfg.brightness = 0.68f;
        cfg.binaural_enabled = 1;
        cfg.binaural_beat_hz = 18.0f;
        cfg.binaural_carrier_hz = 220.0f;
        cfg.binaural_volume = 0.31f;
        cfg.neural_enabled = 1;
        cfg.neural_mod_rate_hz = 18.0f;
        cfg.neural_depth = 0.72f;
        cfg.neural_rhythm_lock = 0;
        cfg.atmos_level[SONE_ATMOS_BROWN] = 0.16f;
        cfg.atmos_level[SONE_ATMOS_RAIN] = 0.06f;
        cfg.atmos_level[SONE_ATMOS_VINYL] = 0.12f;
    } else if (sc == "lucid-gamma") {
        cfg.mode = SONE_MODE_ADHD_GAMMA;
        cfg.master_volume = 0.80f;
        cfg.music_source = SONE_SOURCE_HYBRID;
        cfg.hybrid_balance = 0.35f;
        cfg.music_volume = 0.68f;
        cfg.bpm = 84.0f;
        cfg.brightness = 0.72f;
        cfg.binaural_enabled = 1;
        cfg.binaural_beat_hz = 40.0f;
        cfg.binaural_carrier_hz = 200.0f;
        cfg.binaural_volume = 0.40f;
        cfg.neural_enabled = 1;
        cfg.neural_mod_rate_hz = 20.0f;
        cfg.neural_depth = 0.78f;
        cfg.neural_rhythm_lock = 0;
        cfg.atmos_level[SONE_ATMOS_BROWN] = 0.24f;
        cfg.atmos_level[SONE_ATMOS_PINK] = 0.08f;
        cfg.atmos_level[SONE_ATMOS_VINYL] = 0.10f;
    } else if (sc == "binaural-iso-check") {
        cfg.mode = SONE_MODE_FOCUS;
        cfg.master_volume = 0.85f;
        cfg.music_volume = 0.0f;
        cfg.binaural_enabled = 1;
        cfg.binaural_harmonic_lock = 0;
        cfg.binaural_carrier_hz = 200.0f;
        cfg.binaural_beat_hz = 14.0f;
        cfg.binaural_tone_style = SONE_TONE_PURE;
        cfg.binaural_delivery = SONE_DELIVERY_BINAURAL;
        cfg.binaural_volume = 0.90f;
        cfg.neural_enabled = 0;
    } else if (sc.rfind("ensemble-", 0) == 0) {
        std::string ens = sc.substr(9);
        cfg.mode = SONE_MODE_FOCUS;
        cfg.master_volume = 0.78f;
        cfg.music_source = SONE_SOURCE_HYBRID;
        cfg.music_volume = 0.78f;
        cfg.binaural_enabled = 1;
        cfg.binaural_volume = 0.24f;
        cfg.neural_enabled = 1;
        cfg.neural_depth = 0.38f;
        cfg.atmos_level[SONE_ATMOS_BROWN] = 0.10f;
        cfg.atmos_level[SONE_ATMOS_RAIN] = 0.10f;
        if (ens == "tide") { cfg.palette = SONE_PALETTE_TIDE; cfg.hybrid_balance = 0.12f; cfg.mode = SONE_MODE_RELAX; }
        else if (ens == "felt") { cfg.palette = SONE_PALETTE_FELT; cfg.hybrid_balance = 0.30f; cfg.bpm = 62.0f; }
        else if (ens == "hearth") { cfg.palette = SONE_PALETTE_HEARTH; cfg.hybrid_balance = 0.78f; cfg.bpm = 78.0f; }
        else if (ens == "lattice") { cfg.palette = SONE_PALETTE_LATTICE; cfg.hybrid_balance = 0.86f; cfg.bpm = 92.0f; cfg.mode = SONE_MODE_ADHD_GAMMA; }
        else if (ens == "ember") { cfg.palette = SONE_PALETTE_EMBER; cfg.hybrid_balance = 0.62f; cfg.bpm = 82.0f; }
        else if (ens == "halo") { cfg.palette = SONE_PALETTE_HALO; cfg.hybrid_balance = 0.45f; cfg.bpm = 76.0f; }
        else if (ens == "nocturne") { cfg.palette = SONE_PALETTE_NOCTURNE; cfg.hybrid_balance = 0.05f; cfg.mode = SONE_MODE_RELAX; }
    }
}

static long peak_rss_kib() {
    struct rusage usage{};
    if (getrusage(RUSAGE_SELF, &usage) != 0) return -1;
#ifdef __APPLE__
    return usage.ru_maxrss / 1024;
#else
    return usage.ru_maxrss;
#endif
}

} // namespace

int main(int argc, char** argv) {
    std::string scenario = "steady-hybrid";
    std::string out_path = "/tmp/sone_out.wav";
    std::string pack_path;
    float duration_sec = 48.0f;
    float sample_rate = 44100.0f;
    uint64_t seed = 0x534F4E4512345678ull;
    float hours = 0.0f;
    int32_t route = SONE_ROUTE_HEADPHONES;
    uint32_t block_size = 128;
    bool stream = false;

    for (int i = 1; i < argc; ++i) {
        std::string a = argv[i];
        if (a == "--stream") stream = true;
        else if (a == "--scenario" && i + 1 < argc) scenario = argv[++i];
        else if (a == "--out" && i + 1 < argc) out_path = argv[++i];
        else if (a == "--samples-pack" && i + 1 < argc) pack_path = argv[++i];
        else if (a == "--duration" && i + 1 < argc) duration_sec = static_cast<float>(atof(argv[++i]));
        else if (a == "--rate" && i + 1 < argc) sample_rate = static_cast<float>(atof(argv[++i]));
        else if (a == "--seed" && i + 1 < argc) seed = strtoull(argv[++i], nullptr, 0);
        else if (a == "--hours" && i + 1 < argc) hours = static_cast<float>(atof(argv[++i]));
        else if (a == "--block" && i + 1 < argc) block_size = static_cast<uint32_t>(atoi(argv[++i]));
        else if (a == "--route" && i + 1 < argc) {
            std::string r = argv[++i];
            if (r == "auto") route = SONE_ROUTE_AUTO;
            else if (r == "headphones") route = SONE_ROUTE_HEADPHONES;
            else if (r == "laptop") route = SONE_ROUTE_LAPTOP;
            else if (r == "phone") route = SONE_ROUTE_PHONE;
            else if (r == "external") route = SONE_ROUTE_EXTERNAL;
            else if (r == "speakers") route = SONE_ROUTE_SPEAKERS;
        }
    }

    const double frames = static_cast<double>(duration_sec) * sample_rate;
    if (!(sample_rate >= 8000 && sample_rate <= 192000 && frames >= 1 &&
          frames <= (stream ? UINT32_MAX : (UINT32_MAX - 36) / 4) &&
          block_size > 0 && block_size <= SONE_DSP_MAX_BLOCK_FRAMES)) return 2;

    SoneEngine* eng = sone_dsp_create(sample_rate, static_cast<uint32_t>(seed & 0xFFFFFFFFu), static_cast<uint32_t>(seed >> 32));
    if (!eng) { fprintf(stderr, "Failed to create SoneEngine\n"); return 1; }

    std::vector<PcmAsset> assets;
    std::vector<float> sample_arena;
    if (!pack_path.empty()) {
        if (!load_pcm_pack(pack_path.c_str(), assets) || assets.empty()) {
            fprintf(stderr, "Cannot load sample pack %s\n", pack_path.c_str());
            return 1;
        }
        size_t total_floats = 0;
        for (const auto& a : assets) total_floats += a.left.size() * (a.channels >= 2 ? 2u : 1u) + 16u;
        sample_arena.resize(total_floats + 1024u);
        sone_dsp_set_sample_arena(eng, sample_arena.data(), static_cast<uint32_t>(sample_arena.size()));
        for (const auto& a : assets) {
            if (sone_dsp_register_sample(
                eng, a.bank, a.midi, a.vel_tier, a.tune_cents,
                a.sample_rate, a.channels, static_cast<uint32_t>(a.left.size()),
                a.left.data(), a.channels >= 2 ? a.right.data() : nullptr
            ) != SONE_OK) {
                fprintf(stderr, "Sample registration failed for bank %d note %d\n", a.bank, a.midi);
                return 1;
            }
        }
    }

    SoneEngineConfig cfg{};
    configure_scenario(cfg, scenario);
    cfg.output_route = route;
    cfg.session_age_sec = hours * 3600.0f;
    sone_dsp_set_config(eng, &cfg);

    const uint32_t total_frames = static_cast<uint32_t>(frames);
    const uint32_t capacity = stream ? block_size : total_frames;
    std::vector<float> L(capacity), R(capacity);
    long baseline_kib = peak_rss_kib();
    double energy = 0;
    float peak = 0;
    uint32_t silent_frames = 0;
    std::vector<std::string> chords;
    std::string last_chord;

    auto t0 = std::chrono::steady_clock::now();
    uint32_t pos = 0;
    while (pos < total_frames) {
        uint32_t n = total_frames - pos;
        if (n > block_size) n = block_size;
        const uint32_t offset = stream ? 0 : pos;
        sone_dsp_render(eng, nullptr, nullptr, L.data() + offset, R.data() + offset, n);
        for (uint32_t j = offset; j < offset + n; ++j) {
            const float level = fmaxf(fabsf(L[j]), fabsf(R[j]));
            silent_frames = level < 1e-6f ? silent_frames + 1 : 0;
            if (!isfinite(L[j]) || !isfinite(R[j]) || level >= 1 || silent_frames > 2 * sample_rate) {
                fprintf(stderr, "Invalid, clipped or silent signal near frame %u\n", pos);
                return 1;
            }
            peak = fmaxf(peak, level);
            energy += L[j] * L[j] + R[j] * R[j];
        }
        pos += n;
        if ((pos % 4096u) < block_size) {
            SoneTelemetry tel{};
            sone_dsp_get_telemetry(eng, &tel);
            if (tel.chord_name[0] != '\0' && last_chord != tel.chord_name) {
                last_chord = tel.chord_name;
                if (chords.size() < 24) chords.push_back(last_chord);
            }
        }
    }
    auto t1 = std::chrono::steady_clock::now();
    double render_ms = std::chrono::duration<double, std::milli>(t1 - t0).count();

    SoneTelemetry tel{};
    sone_dsp_get_telemetry(eng, &tel);
    if (!stream) write_wav_16(out_path.c_str(), L, R, static_cast<uint32_t>(sample_rate));
    const long rss_kib = peak_rss_kib();
    const long growth_kib = rss_kib - baseline_kib;
    if (stream && (baseline_kib < 0 || rss_kib < 0 || growth_kib > 16384)) {
        fprintf(stderr, "RSS measurement failed or grew by more than 16 MiB (%ld KiB)\n", growth_kib);
        return 1;
    }

    printf("{\"scenario\":\"%s\",\"durationSec\":%.1f,\"sampleRate\":%.0f,\"renderMs\":%.2f,\"realtimePct\":%.3f,\"faultCount\":%u,\"latencyFrames\":%u,\"samplesLoaded\":%zu,\"keyLabel\":\"%s\",\"modalFamily\":\"%s\",\"macroPhase\":\"%s\",\"chords\":[",
        scenario.c_str(), duration_sec, sample_rate, render_ms,
        100.0 * (render_ms / 1000.0) / duration_sec,
        tel.fault_count, sone_dsp_latency_frames(eng), assets.size(),
        tel.key_label, tel.modal_family, tel.macro_phase_label);
    for (size_t i = 0; i < chords.size(); ++i) {
        printf("%s\"%s\"", i ? "," : "", chords[i].c_str());
    }
    printf("],\"peak\":%.6f,\"rms\":%.6f,\"peakRssKiB\":%ld,\"growthKiB\":%ld}\n",
           peak, sqrt(energy / (2.0 * total_frames)), rss_kib, growth_kib);

    sone_dsp_destroy(eng);
    return tel.fault_count == 0 ? 0 : 1;
}
