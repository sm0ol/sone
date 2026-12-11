#include "sone_dsp.h"

#ifdef SONE_DSP_WASM

#define WASM_EXPORT(name) __attribute__((export_name(name)))

namespace {

constexpr uint32_t kEngineArenaBytes = 4u * 1024u * 1024u;
constexpr uint32_t kSampleArenaFloats = 15u * 1024u * 1024u;
constexpr uint32_t kSampleStageFrames = 512u * 1024u;
constexpr uint32_t kPackedConfigFloats = 80u;
constexpr uint32_t kPackedTelemetryFloats = 24u;
constexpr uint32_t kPackedStringsBytes = 128u;

alignas(64) uint8_t g_engine_arena[kEngineArenaBytes];
alignas(16) float g_sample_arena[kSampleArenaFloats];
alignas(16) float g_sample_stage_l[kSampleStageFrames];
alignas(16) float g_sample_stage_r[kSampleStageFrames];
alignas(16) float g_in_l[SONE_DSP_MAX_BLOCK_FRAMES];
alignas(16) float g_in_r[SONE_DSP_MAX_BLOCK_FRAMES];
alignas(16) float g_out_l[SONE_DSP_MAX_BLOCK_FRAMES];
alignas(16) float g_out_r[SONE_DSP_MAX_BLOCK_FRAMES];
alignas(16) float g_music_meters[SONE_MUSIC_METERS];
alignas(16) float g_scope_l[SONE_DSP_SCOPE_FRAMES];
alignas(16) float g_scope_r[SONE_DSP_SCOPE_FRAMES];
alignas(16) float g_packed_cfg[kPackedConfigFloats];
alignas(16) float g_packed_tel[kPackedTelemetryFloats];
alignas(16) uint8_t g_packed_str[kPackedStringsBytes];

SoneEngine* g_engine = nullptr;

inline void copy_str_slice(uint8_t* dst, uint32_t dst_off, const char* src, uint32_t max_len) {
    uint32_t i = 0;
    while (i + 1 < max_len && src[i] != '\0') {
        dst[dst_off + i] = static_cast<uint8_t>(src[i]);
        ++i;
    }
    while (i < max_len) {
        dst[dst_off + i] = 0;
        ++i;
    }
}

} // namespace

extern "C" {

WASM_EXPORT("wasm_abi_version")
uint32_t wasm_abi_version(void) {
    return sone_dsp_abi_version();
}

WASM_EXPORT("wasm_init")
int32_t wasm_init(float sample_rate, uint32_t seed_lo, uint32_t seed_hi) {
    g_engine = sone_dsp_init_in_place(g_engine_arena, kEngineArenaBytes, sample_rate, seed_lo, seed_hi);
    if (!g_engine) return SONE_ERR_OUT_OF_MEMORY;
    sone_dsp_set_sample_arena(g_engine, g_sample_arena, kSampleArenaFloats);
    return SONE_OK;
}

WASM_EXPORT("wasm_set_sample_rate")
int32_t wasm_set_sample_rate(float sample_rate) {
    if (!g_engine) return SONE_ERR_INVALID;
    return sone_dsp_set_sample_rate(g_engine, sample_rate);
}

WASM_EXPORT("wasm_packed_config_ptr")
float* wasm_packed_config_ptr(void) {
    return g_packed_cfg;
}

/* Packed config layout (indices 0..72):
 *  0: mode (0..4)
 *  1: is_playing (0/1)
 *  2: master_volume
 *  3: sleep_fade_gain
 *  4: master_warmth_tilt
 *  5: output_route
 *  6: circadian_phase
 *  7: session_age_sec
 *  8: music_source
 *  9: hybrid_balance
 * 10: music_volume
 * 11: bpm
 * 12: brightness
 * 13: key_index
 * 14: user_locked_key
 * 15: drums_enabled
 * 16: lofi_groove
 * 17: lofi_timbre
 * 18: melody_enabled
 * 19: ambient_chapter
 * 20: pressing_active
 * 21: pressing_root_hz
 * 22: binaural_enabled
 * 23: binaural_beat_hz
 * 24: binaural_carrier_hz
 * 25: binaural_harmonic_lock
 * 26: binaural_tone_style
 * 27: binaural_delivery
 * 28: binaural_volume
 * 29: neural_enabled
 * 30: neural_mod_rate_hz
 * 31: neural_depth
 * 32: neural_spatial_motion
 * 33: neural_bypass
 * 34: arc_beat_override_hz
 * 35: arc_neural_override_hz
 * 36..45: atmos_level[0..9]
 * 46: noise_warmth
 * 47: noise_motion
 * 48: noise_meander
 * 49..58: atmos_tone[0..9]
 * 59..68: atmos_motion[0..9]
 * 69: palette (0..7)
 * 70: neural_rhythm_lock (0/1)
 * 71..72: sleep_remaining_sec, sleep_window_sec
 */
WASM_EXPORT("wasm_commit_packed_config")
int32_t wasm_commit_packed_config(void) {
    if (!g_engine) return SONE_ERR_INVALID;
    SoneEngineConfig cfg{};
    sone_dsp_default_config(&cfg);
    const float* p = g_packed_cfg;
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
    return sone_dsp_set_config(g_engine, &cfg);
}

WASM_EXPORT("wasm_in_left_ptr")
float* wasm_in_left_ptr(void) { return g_in_l; }

WASM_EXPORT("wasm_in_right_ptr")
float* wasm_in_right_ptr(void) { return g_in_r; }

WASM_EXPORT("wasm_out_left_ptr")
float* wasm_out_left_ptr(void) { return g_out_l; }

WASM_EXPORT("wasm_out_right_ptr")
float* wasm_out_right_ptr(void) { return g_out_r; }

WASM_EXPORT("wasm_render")
void wasm_render(uint32_t num_frames, int32_t has_pressing) {
    if (!g_engine) return;
    uint32_t n = num_frames > SONE_DSP_MAX_BLOCK_FRAMES ? SONE_DSP_MAX_BLOCK_FRAMES : num_frames;
    sone_dsp_render(
        g_engine,
        has_pressing ? g_in_l : nullptr,
        has_pressing ? g_in_r : nullptr,
        g_out_l,
        g_out_r,
        n
    );
}

WASM_EXPORT("wasm_next_variation")
void wasm_next_variation(void) {
    if (g_engine) sone_dsp_next_variation(g_engine);
}

WASM_EXPORT("wasm_trigger_chime")
void wasm_trigger_chime(int32_t kind) {
    if (g_engine) sone_dsp_trigger_chime(g_engine, kind);
}

WASM_EXPORT("wasm_trigger_foley")
void wasm_trigger_foley(int32_t kind) {
    if (g_engine) sone_dsp_trigger_foley(g_engine, kind);
}

WASM_EXPORT("wasm_reset_session_age")
void wasm_reset_session_age(void) {
    if (g_engine) sone_dsp_reset_session_age(g_engine);
}

WASM_EXPORT("wasm_sample_stage_left_ptr")
float* wasm_sample_stage_left_ptr(void) { return g_sample_stage_l; }

WASM_EXPORT("wasm_sample_stage_right_ptr")
float* wasm_sample_stage_right_ptr(void) { return g_sample_stage_r; }

WASM_EXPORT("wasm_sample_stage_max_frames")
uint32_t wasm_sample_stage_max_frames(void) { return kSampleStageFrames; }

WASM_EXPORT("wasm_register_staged_sample")
int32_t wasm_register_staged_sample(
    int32_t bank,
    int32_t midi_note,
    int32_t velocity_tier,
    float tune_cents,
    float source_sample_rate,
    int32_t channels,
    uint32_t num_frames
) {
    if (!g_engine) return SONE_ERR_INVALID;
    uint32_t safe_frames = num_frames > kSampleStageFrames ? kSampleStageFrames : num_frames;
    return sone_dsp_register_sample(
        g_engine,
        bank,
        midi_note,
        velocity_tier,
        tune_cents,
        source_sample_rate,
        channels,
        safe_frames,
        g_sample_stage_l,
        channels >= 2 ? g_sample_stage_r : nullptr
    );
}

WASM_EXPORT("wasm_clear_samples")
void wasm_clear_samples(void) {
    if (g_engine) sone_dsp_clear_samples(g_engine);
}

WASM_EXPORT("wasm_packed_telemetry_ptr")
float* wasm_packed_telemetry_ptr(void) { return g_packed_tel; }

WASM_EXPORT("wasm_packed_strings_ptr")
uint8_t* wasm_packed_strings_ptr(void) { return g_packed_str; }

/* Packed telemetry scalars (0..15) + strings (0..31 chord, 32..55 key, 56..79 modal, 80..111 phase) */
WASM_EXPORT("wasm_refresh_telemetry")
void wasm_refresh_telemetry(void) {
    if (!g_engine) return;
    SoneTelemetry t{};
    t.struct_size = sizeof(SoneTelemetry);
    sone_dsp_get_telemetry(g_engine, &t);
    g_packed_tel[0] = static_cast<float>(t.is_playing);
    g_packed_tel[1] = static_cast<float>(t.active_delivery_mode);
    g_packed_tel[2] = static_cast<float>(t.output_route);
    g_packed_tel[3] = t.left_ear_hz;
    g_packed_tel[4] = t.right_ear_hz;
    g_packed_tel[5] = t.active_carrier_hz;
    g_packed_tel[6] = t.active_beat_hz;
    g_packed_tel[7] = t.musical_root_hz;
    g_packed_tel[8] = static_cast<float>(t.sample_kit_loaded);
    g_packed_tel[9] = static_cast<float>(t.active_voices);
    g_packed_tel[10] = t.rms_left;
    g_packed_tel[11] = t.rms_right;
    g_packed_tel[12] = t.peak_linear;
    g_packed_tel[13] = t.gain_reduction_db;
    g_packed_tel[14] = static_cast<float>(t.fault_count);
    g_packed_tel[15] = static_cast<float>(sone_dsp_latency_frames(g_engine));

    copy_str_slice(g_packed_str, 0, t.chord_name, 32);
    copy_str_slice(g_packed_str, 32, t.key_label, 24);
    copy_str_slice(g_packed_str, 56, t.modal_family, 24);
    copy_str_slice(g_packed_str, 80, t.macro_phase_label, 32);
}

WASM_EXPORT("wasm_music_meters_ptr")
float* wasm_music_meters_ptr(void) { return g_music_meters; }

WASM_EXPORT("wasm_scope_left_ptr")
float* wasm_scope_left_ptr(void) { return g_scope_l; }

WASM_EXPORT("wasm_scope_right_ptr")
float* wasm_scope_right_ptr(void) { return g_scope_r; }

WASM_EXPORT("wasm_refresh_scope")
uint32_t wasm_refresh_scope(uint32_t max_frames) {
    if (!g_engine) return 0;
    uint32_t n = max_frames > SONE_DSP_SCOPE_FRAMES ? SONE_DSP_SCOPE_FRAMES : max_frames;
    sone_dsp_read_music_meters(g_engine, g_music_meters);
    return sone_dsp_read_scope(g_engine, g_scope_l, g_scope_r, n);
}

} // extern "C"

#endif /* SONE_DSP_WASM */
