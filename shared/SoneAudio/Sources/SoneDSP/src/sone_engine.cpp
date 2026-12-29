#include "../include/sone_dsp.h"

#include "sone_math.hpp"
#include "sone_rng.hpp"
#include "sone_biquad.hpp"
#include "sone_samples.hpp"
#include "sone_reverb.hpp"
#include "sone_tape.hpp"
#include "sone_neural.hpp"
#include "sone_binaural.hpp"
#include "sone_noise.hpp"
#include "sone_master.hpp"
#include "sone_instruments.hpp"
#include "sone_composer.hpp"
#include "sone_music_meters.hpp"

#ifndef SONE_DSP_WASM
#include <stdlib.h>
#endif

using namespace sone;

namespace {

constexpr uint32_t kCueQueueCap = 16u;
constexpr uint32_t kCueQueueMask = kCueQueueCap - 1u;

struct CueEvent {
    int32_t kind;
};

struct LockFreeCueRing {
    CueEvent items[kCueQueueCap]{};
    uint32_t write_idx = 0;
    uint32_t read_idx = 0;

    void reset() {
        write_idx = 0;
        read_idx = 0;
    }

    void push(int32_t kind) {
        uint32_t w = __atomic_load_n(&write_idx, __ATOMIC_RELAXED);
        uint32_t r = __atomic_load_n(&read_idx, __ATOMIC_ACQUIRE);
        if ((w - r) >= kCueQueueCap) return;
        items[w & kCueQueueMask].kind = kind;
        __atomic_store_n(&write_idx, w + 1u, __ATOMIC_RELEASE);
    }

    bool pop(int32_t& out_kind) {
        uint32_t r = __atomic_load_n(&read_idx, __ATOMIC_RELAXED);
        uint32_t w = __atomic_load_n(&write_idx, __ATOMIC_ACQUIRE);
        if (r == w) return false;
        out_kind = items[r & kCueQueueMask].kind;
        __atomic_store_n(&read_idx, r + 1u, __ATOMIC_RELEASE);
        return true;
    }
};

} // namespace

struct SoneEngine {
    float sample_rate = 48000.0f;
    uint64_t master_seed = 0x504E4531ull;
    uint64_t total_frames = 0;
    uint32_t fault_count = 0;

    /* Double-buffered wait-free config handoff (control thread -> RT thread) */
    SoneEngineConfig cfg_slots[2]{};
    uint32_t cfg_published_idx = 0;
    uint32_t cfg_published_seq = 0;
    uint32_t cfg_applied_seq = 0;
    SoneEngineConfig active_cfg{};

    /* Wait-free discrete command queues */
    uint32_t cmd_next_var_req = 0;
    uint32_t cmd_next_var_done = 0;
    uint32_t cmd_reset_age_req = 0;
    uint32_t cmd_reset_age_done = 0;
    LockFreeCueRing chime_ring{};
    LockFreeCueRing foley_ring{};

    /* Render-thread cursor into the published sample registry. */
    uint32_t bound_samples = 0;
    uint32_t sample_generation = 0;

    /* Wait-free double-buffered telemetry (RT thread -> UI/host thread) */
    SoneTelemetry tel_slots[2]{};
    uint32_t tel_read_idx = 0;

    /* Wait-free circular scope buffer (RT thread -> Visualizer) */
    float scope_l[SONE_DSP_SCOPE_FRAMES]{};
    float scope_r[SONE_DSP_SCOPE_FRAMES]{};
    uint32_t scope_write_pos = 0;
    MusicMeters music_meters{};

    /* Smooth transport & bus envelopes */
    SmoothedParam play_env{};
    SmoothedParam master_gain{};
    SmoothedParam sleep_gain{};
    double sleep_remaining = 0;
    SmoothedParam music_bus_gain{};
    SmoothedParam bin_bus_gain{};
    SmoothedParam atmos_bus_gain{};
    SmoothedParam noise_bus_gain{};
    SmoothedParam skip_dip_gain{};
    float skip_dip_timer_sec = 0.0f;
    bool skip_swap_pending = false;

    /* Running session play age (seconds) & RMS meters */
    double play_age_sec = 0.0;
    float last_cfg_age = -1.0f;
    float last_sync_root_hz = -1.0f;
    float last_sync_locked_am = -1.0f;
    float last_sync_body_db = -99.0f;
    float last_sync_pres_db = -99.0f;
    double last_sync_noise_age_sec = -100.0;
    float rms_l_sq = 0.0f;
    float rms_r_sq = 0.0f;
    float peak_hold = 0.0f;

    /* Sub-engines (100% static, zero heap allocation) */
    SampleBankRegistry samples{};
    GenerativeComposer composer{};
    InstrumentEngine instruments{};
    HadamardReverb reverb{};
    TapeWarmth tape{};
    StereoBiquad music_body_shelf{};
    StereoBiquad music_presence_shelf{};
    NeuralDspRack neural{};
    BinauralEngine binaural{};
    NoiseAndAtmosphereEngine noise{};
    MasterComfortAndCeiling master{};
    ChimeAndFoleyEngine cues{};

    void init_subsystems(float sr, uint64_t seed) {
        sample_rate = audio_rate(sr);
        master_seed = seed ? seed : 0x534F4E4532303236ull;
        total_frames = 0;
        fault_count = 0;
        play_age_sec = 0.0;
        last_cfg_age = -1.0f;
        last_sync_root_hz = -1.0f;
        last_sync_locked_am = -1.0f;
        last_sync_body_db = -99.0f;
        last_sync_pres_db = -99.0f;
        last_sync_noise_age_sec = -100.0;
        rms_l_sq = 0.0f;
        rms_r_sq = 0.0f;
        peak_hold = 0.0f;
        skip_dip_timer_sec = 0.0f;
        skip_swap_pending = false;

        sone_dsp_default_config(&active_cfg);
        cfg_slots[0] = active_cfg;
        cfg_slots[1] = active_cfg;
        cfg_published_idx = 0;
        cfg_published_seq = 0;
        cfg_applied_seq = 0;

        cmd_next_var_req = cmd_next_var_done = 0;
        cmd_reset_age_req = cmd_reset_age_done = 0;
        chime_ring.reset();
        foley_ring.reset();
        bound_samples = sample_generation = 0;

        mem_zero(scope_l, sizeof(scope_l));
        mem_zero(scope_r, sizeof(scope_r));
        scope_write_pos = 0;

        samples.init();
        composer.init(sample_rate, master_seed ^ 0x1111ull);
        instruments.init(sample_rate, master_seed ^ 0x2222ull);
        music_meters.reset(sample_rate);
        reverb.init(sample_rate, master_seed ^ 0x3333ull);
        tape.init(sample_rate, master_seed ^ 0x4444ull);
        music_body_shelf.reset_state();
        music_body_shelf.set_lowshelf(185.0, 2.8, sample_rate, 0.72);
        music_presence_shelf.reset_state();
        music_presence_shelf.set_highshelf(3000.0, 0.6, sample_rate, 0.75);
        neural.init(sample_rate, master_seed ^ 0x5555ull);
        binaural.init(sample_rate, master_seed ^ 0x6666ull);
        noise.init(sample_rate, master_seed ^ 0x7777ull);
        master.init(sample_rate, master_seed ^ 0x8888ull);
        cues.init(sample_rate, master_seed ^ 0x9999ull);

        play_env.reset(0.0f);
        play_env.set_time_constant(0.65f, sample_rate);
        master_gain.reset(pow_f(active_cfg.master_volume, 1.15f));
        master_gain.set_time_constant(0.035f, sample_rate);
        sleep_gain.reset(1.0f);
        sleep_gain.set_time_constant(0.08f, sample_rate);
        music_bus_gain.reset(0.72f);
        music_bus_gain.set_time_constant(0.06f, sample_rate);
        bin_bus_gain.reset(1.0f);
        bin_bus_gain.set_time_constant(0.08f, sample_rate);
        atmos_bus_gain.reset(1.08f);
        atmos_bus_gain.set_time_constant(0.08f, sample_rate);
        noise_bus_gain.reset(0.62f);
        noise_bus_gain.set_time_constant(0.08f, sample_rate);
        skip_dip_gain.reset(1.0f);
        skip_dip_gain.set_time_constant(0.045f, sample_rate);

        apply_config_rt(active_cfg);
        publish_telemetry_rt(0);
    }

    void reinit_sample_rate(float sr) {
        if (sample_rate == audio_rate(sr)) return;
        bound_samples = 0; // Rebind existing grains after noise.init, without copying PCM.
        sample_rate = audio_rate(sr);
        composer.init(sample_rate, master_seed ^ 0x1111ull);
        instruments.init(sample_rate, master_seed ^ 0x2222ull);
        music_meters.reset(sample_rate);
        reverb.init(sample_rate, master_seed ^ 0x3333ull);
        tape.init(sample_rate, master_seed ^ 0x4444ull);
        music_body_shelf.reset_state();
        music_body_shelf.set_lowshelf(185.0, 2.8, sample_rate, 0.72);
        music_presence_shelf.reset_state();
        music_presence_shelf.set_highshelf(3000.0, 0.6, sample_rate, 0.75);
        neural.init(sample_rate, master_seed ^ 0x5555ull);
        binaural.init(sample_rate, master_seed ^ 0x6666ull);
        noise.init(sample_rate, master_seed ^ 0x7777ull);
        master.init(sample_rate, master_seed ^ 0x8888ull);
        cues.init(sample_rate, master_seed ^ 0x9999ull);

        play_env.set_time_constant(active_cfg.is_playing ? 0.65f : 0.055f, sample_rate);
        master_gain.set_time_constant(0.035f, sample_rate);
        sleep_gain.set_time_constant(0.08f, sample_rate);
        music_bus_gain.set_time_constant(0.06f, sample_rate);
        bin_bus_gain.set_time_constant(0.08f, sample_rate);
        atmos_bus_gain.set_time_constant(0.08f, sample_rate);
        noise_bus_gain.set_time_constant(0.08f, sample_rate);
        skip_dip_gain.set_time_constant(0.045f, sample_rate);

        apply_config_rt(active_cfg);
    }

    void apply_config_rt(const SoneEngineConfig& cfg) {
        const bool was_playing = active_cfg.is_playing != 0;
        if (cfg.sleep_remaining_sec != active_cfg.sleep_remaining_sec ||
            cfg.sleep_window_sec != active_cfg.sleep_window_sec) {
            sleep_remaining = maxd(0, sanitize_f32(cfg.sleep_remaining_sec));
        }
        if (cfg.master_volume <= 0 && active_cfg.master_volume > 0) cues.silence();
        active_cfg = cfg;
        const bool now_playing = cfg.is_playing != 0;

        if (now_playing && !was_playing) {
            /* Gentle ~2.4s organic ease-in when starting playback */
            play_env.set_time_constant(0.55f, sample_rate);
        } else if (!now_playing && was_playing) {
            /* Crisp silky ~240ms fade-out on pause */
            play_env.set_time_constant(0.052f, sample_rate);
        }
        play_env.set_target(now_playing ? 1.0f : 0.0f);

        float stamp = clampf(sanitize_f32(cfg.session_age_sec), 0.0f, 1e9f);
        if (stamp != last_cfg_age) {
            if (stamp > 0.0f || last_cfg_age < 0.0f) {
                play_age_sec = static_cast<double>(stamp);
            }
            last_cfg_age = stamp;
        }

        const bool is_pure = cfg.mode == SONE_MODE_PURE;
        const float vol = clampf(sanitize_f32(cfg.master_volume, 0.78f), 0.0f, 1.0f);
        master_gain.set_target(pow_f(vol, 1.15f));
        // A delayed UI reset must never raise the gain during the transport tail.
        const float fade = unit_param(cfg.sleep_fade_gain);
        if (now_playing || fade < sleep_gain.target) sleep_gain.set_target(fade);

        const float mvol = is_pure ? 0.0f : clampf(sanitize_f32(cfg.music_volume, 0.72f), 0.0f, 1.0f);
        if (play_env.current < 1e-4f) {
            music_bus_gain.reset(mvol);
        } else {
            music_bus_gain.set_target(mvol);
        }
        const bool small_spk = cfg.output_route == SONE_ROUTE_PHONE || cfg.output_route == SONE_ROUTE_LAPTOP;
        const float body_db = small_spk ? minf(2.2f, composer.out_body_shelf_db) : composer.out_body_shelf_db;
        const float pres_db = composer.out_presence_shelf_db;
        music_body_shelf.set_lowshelf(175.0, static_cast<double>(body_db), sample_rate, 0.72);
        music_presence_shelf.set_highshelf(2500.0, static_cast<double>(pres_db), sample_rate, 0.72);
        last_sync_body_db = body_db;
        last_sync_pres_db = pres_db;
        const float bin_target = (is_pure || !cfg.binaural_enabled) ? 0.0f : 1.0f;
        if (play_env.current < 1e-4f) {
            bin_bus_gain.reset(bin_target);
        } else {
            bin_bus_gain.set_target(bin_target);
        }
        atmos_bus_gain.set_target(is_pure ? 1.58f : 1.08f);
        noise_bus_gain.set_target(is_pure ? 1.0f : 0.62f);

        SoneEngineConfig eff = cfg;
        eff.session_age_sec = static_cast<float>(play_age_sec);

        composer.configure(eff);
        float root_hz = 196.0f;
        composer.get_harmony_telemetry(root_hz, nullptr, 0, nullptr, 0, nullptr, 0, nullptr, 0);
        if (eff.pressing_active && eff.pressing_root_hz > 20.0f) {
            root_hz = eff.pressing_root_hz;
        }

        float locked_am = composer.get_rhythm_locked_am_hz(eff.neural_mod_rate_hz, eff.mode);
        neural.configure(eff, locked_am);
        binaural.configure(eff, root_hz);
        noise.configure(eff, root_hz);
        master.configure(eff);
        last_sync_root_hz = root_hz;
        last_sync_locked_am = locked_am;
        last_sync_noise_age_sec = play_age_sec;
    }

    void drain_commands_rt() {
        uint32_t seq = __atomic_load_n(&cfg_published_seq, __ATOMIC_ACQUIRE);
        if (seq != cfg_applied_seq) {
            uint32_t idx = __atomic_load_n(&cfg_published_idx, __ATOMIC_ACQUIRE) & 1u;
            SoneEngineConfig next = cfg_slots[idx];
            cfg_applied_seq = seq;
            apply_config_rt(next);
        }

        const uint32_t generation = samples.generation();
        if (sample_generation != generation) {
            sample_generation = generation;
            bound_samples = 0;
            noise.clear_samples();
        }
        const uint32_t count = samples.count();
        while (bound_samples < count) {
            const auto* e = samples.entry(bound_samples++);
            if (e && e->bank == SONE_BANK_ATMOSPHERE) {
                noise.set_sample(e->midi_note, e->pcm_left,
                                 e->channels >= 2 ? e->pcm_right : e->pcm_left,
                                 e->num_frames, e->source_sample_rate);
            }
        }

        uint32_t rst = __atomic_load_n(&cmd_reset_age_req, __ATOMIC_ACQUIRE);
        if (rst != cmd_reset_age_done) {
            cmd_reset_age_done = rst;
            play_age_sec = 0.0;
            active_cfg.session_age_sec = 0.0f;
            master.configure(active_cfg);
            noise.configure(active_cfg, last_sync_root_hz > 20.0f ? last_sync_root_hz : 196.0f);
            last_sync_noise_age_sec = 0.0;
        }

        uint32_t nv = __atomic_load_n(&cmd_next_var_req, __ATOMIC_ACQUIRE);
        if (nv != cmd_next_var_done) {
            cmd_next_var_done = nv;
            /* Silky 140ms dip on music bus only (binaural & atmospheres uninterrupted!) */
            skip_dip_gain.set_time_constant(0.042f, sample_rate);
            skip_dip_gain.set_target(0.18f);
            skip_dip_timer_sec = 0.14f;
            skip_swap_pending = true;
        }

        int32_t kind = 0;
        while (chime_ring.pop(kind)) {
            if (active_cfg.master_volume > 0) cues.trigger_chime(kind);
        }
        while (foley_ring.pop(kind)) {
            if (active_cfg.is_playing && active_cfg.master_volume >= .02f) {
                cues.trigger_foley(kind);
            }
        }
    }

    void publish_telemetry_rt(int active_voices) {
        uint32_t cur = __atomic_load_n(&tel_read_idx, __ATOMIC_RELAXED) & 1u;
        uint32_t dst = cur ^ 1u;
        SoneTelemetry& t = tel_slots[dst];
        t.struct_size = sizeof(SoneTelemetry);
        t.is_playing = active_cfg.is_playing;
        t.active_delivery_mode = binaural.delivery_mode();
        t.output_route = active_cfg.output_route;
        t.left_ear_hz = binaural.left_ear_hz();
        t.right_ear_hz = binaural.right_ear_hz();
        t.active_carrier_hz = binaural.carrier_hz();
        t.active_beat_hz = binaural.beat_hz();
        t.sample_kit_loaded = samples.has_music_samples() ? 1 : 0;
        t.active_voices = active_voices;
        t.rms_left = sqrt_f(maxf(0.0f, rms_l_sq));
        t.rms_right = sqrt_f(maxf(0.0f, rms_r_sq));
        t.peak_linear = peak_hold;
        t.gain_reduction_db = master.reduction_db();
        t.fault_count = fault_count;
        t.frame_lo = static_cast<uint32_t>(total_frames & 0xFFFFFFFFull);
        t.frame_hi = static_cast<uint32_t>((total_frames >> 32) & 0xFFFFFFFFull);

        float root_hz = 196.0f;
        composer.get_harmony_telemetry(
            root_hz,
            t.chord_name, sizeof(t.chord_name),
            t.key_label, sizeof(t.key_label),
            t.modal_family, sizeof(t.modal_family),
            t.macro_phase_label, sizeof(t.macro_phase_label)
        );
        t.musical_root_hz = root_hz;
        __atomic_store_n(&tel_read_idx, dst, __ATOMIC_RELEASE);
    }

    void render_block(
        const float* pressing_l,
        const float* pressing_r,
        float* out_l,
        float* out_r,
        uint32_t num_frames
    ) {
        drain_commands_rt();

        const double dt_block = static_cast<double>(num_frames) / static_cast<double>(sample_rate);
        if (active_cfg.is_playing) {
            play_age_sec += dt_block;
            // Continue on the audio clock even when the UI stops sending ticks.
            const double window = active_cfg.sleep_window_sec;
            if (window > 0) {
                sleep_remaining = maxd(0, sleep_remaining - dt_block);
                if (sleep_remaining <= window) {
                    const double u = sleep_remaining / window;
                    sleep_gain.set_target(static_cast<float>(pow_d(.5 - .5 * cos_d(kPi * u), 1.45)));
                }
            }
        }

        /* Handle skip-dip state machine sample-accurately without setTimeout */
        if (skip_swap_pending) {
            skip_dip_timer_sec -= static_cast<float>(dt_block);
            if (skip_dip_timer_sec <= 0.0f) {
                skip_swap_pending = false;
                composer.trigger_next_variation();
                skip_dip_gain.set_time_constant(0.085f, sample_rate);
                skip_dip_gain.set_target(1.0f);
            }
        }

        const bool is_pure = active_cfg.mode == SONE_MODE_PURE;
        const bool want_music = !is_pure && active_cfg.is_playing &&
                                !active_cfg.pressing_active && active_cfg.music_volume > 0.001f;

        const bool meter = music_meters.begin_block(!is_pure && active_cfg.is_playing, num_frames, sample_rate);
        instruments.begin_meter_block(meter && want_music, static_cast<float>(dt_block));

        /* Advance generative composer for this block */
        if (want_music) {
            composer.advance_block(num_frames, active_cfg, instruments);
            reverb.set_params(
                composer.out_reverb_rt60,
                composer.out_reverb_predelay_ms,
                composer.out_reverb_damping_hz,
                composer.out_reverb_shimmer
            );
            tape.set_params(
                composer.out_tape_drive,
                composer.out_tape_wow,
                composer.out_tape_cutoff_hz
            );
            const bool small_spk = active_cfg.output_route == SONE_ROUTE_PHONE || active_cfg.output_route == SONE_ROUTE_LAPTOP;
            const float body_db = small_spk ? minf(2.2f, composer.out_body_shelf_db) : composer.out_body_shelf_db;
            const float pres_db = composer.out_presence_shelf_db;
            if (absf(body_db - last_sync_body_db) > 0.05f || absf(pres_db - last_sync_pres_db) > 0.05f) {
                music_body_shelf.set_lowshelf(175.0, static_cast<double>(body_db), sample_rate, 0.72);
                music_presence_shelf.set_highshelf(2500.0, static_cast<double>(pres_db), sample_rate, 0.72);
                last_sync_body_db = body_db;
                last_sync_pres_db = pres_db;
            }
        }

        /* Sync harmonic root & rhythm-locked AM rate only when changed or at 15s comfort ticks */
        float live_root_hz = last_sync_root_hz > 20.0f ? last_sync_root_hz : 196.0f;
        if (want_music) {
            composer.get_harmony_telemetry(live_root_hz, nullptr, 0, nullptr, 0, nullptr, 0, nullptr, 0);
        } else if (active_cfg.pressing_active && active_cfg.pressing_root_hz > 20.0f) {
            live_root_hz = active_cfg.pressing_root_hz;
        }
        const bool root_changed = absf(live_root_hz - last_sync_root_hz) > 0.05f;
        const float locked_am = want_music
            ? composer.get_rhythm_locked_am_hz(active_cfg.neural_mod_rate_hz, active_cfg.mode)
            : last_sync_locked_am;
        const bool am_changed = absf(locked_am - last_sync_locked_am) > 0.01f;
        const bool noise_age_due = active_cfg.is_playing &&
            (play_age_sec - last_sync_noise_age_sec >= 15.0) &&
            (play_age_sec <= 21700.0);

        if (root_changed || am_changed || noise_age_due) {
            SoneEngineConfig eff = active_cfg;
            eff.session_age_sec = static_cast<float>(play_age_sec);
            if (root_changed) {
                binaural.configure(eff, live_root_hz);
                last_sync_root_hz = live_root_hz;
            }
            if (am_changed) {
                neural.configure(eff, locked_am);
                last_sync_locked_am = locked_am;
            }
            if (root_changed || noise_age_due) {
                noise.configure(eff, live_root_hz);
                last_sync_noise_age_sec = play_age_sec;
            }
        }

        const bool use_pressing = active_cfg.pressing_active && pressing_l != nullptr && pressing_r != nullptr;
        int active_voices = 0;
        const float rms_alpha = clampf(8.0f / maxf(1.0f, sample_rate), 1e-5f, 0.05f);
        uint32_t sw = scope_write_pos;
        peak_hold *= 0.96f;

        for (uint32_t i = 0; i < num_frames; ++i) {
            const float p_env = play_env.next();
            const float m_gain = master_gain.next();
            const float s_gain = sleep_gain.next();
            const float mus_fader = music_bus_gain.next();
            const float bin_gate = bin_bus_gain.next();
            const float atm_bus = atmos_bus_gain.next();
            const float nse_bus = noise_bus_gain.next();
            const float dip_g = skip_dip_gain.next();

            /* 1. Music path: Instruments -> Reverb + Tape -> Neural LR4 AM */
            float mus_l = 0.0f, mus_r = 0.0f;
            if (use_pressing) {
                mus_l = audio_input(pressing_l[i]);
                mus_r = audio_input(pressing_r[i]);
            } else if (mus_fader > 1e-5f && p_env > 1e-5f) {
                float dry_l = 0.0f, dry_r = 0.0f;
                float send_l = 0.0f, send_r = 0.0f;
                instruments.process(samples, dry_l, dry_r, send_l, send_r, active_voices);
                float rev_l = 0.0f, rev_r = 0.0f;
                reverb.process(send_l, send_r, rev_l, rev_r);
                mus_l = dry_l * 1.18f + rev_l * 0.62f;
                mus_r = dry_r * 1.18f + rev_r * 0.62f;
                tape.process(mus_l, mus_r);
                music_body_shelf.process(mus_l, mus_r);
                music_presence_shelf.process(mus_l, mus_r);
            }

            if (mus_fader > 1e-5f) {
                neural.process(mus_l, mus_r);
                const float mg = mus_fader * dip_g;
                mus_l *= mg;
                mus_r *= mg;
            } else {
                mus_l = 0.0f;
                mus_r = 0.0f;
            }

            /* 2. True-stereo Binaural / Velvet / Isochronic (strictly bypasses reverb & neural) */
            float bin_l = 0.0f, bin_r = 0.0f;
            if (bin_gate > 1e-5f && p_env > 1e-5f) {
                binaural.process(bin_l, bin_r);
                bin_l *= bin_gate;
                bin_r *= bin_gate;
            }

            /* 3. Continuous Spectral Noise + Non-Repeating Atmospheres (two clean paths!) */
            float spec_l = 0.0f, spec_r = 0.0f;
            float atm_l = 0.0f, atm_r = 0.0f;
            if (p_env > 1e-5f) {
                noise.process(spec_l, spec_r, atm_l, atm_r);
            }

            /* 4. Chimes & UI Foley (ring cleanly even when playback is paused) */
            float cue_l = 0.0f, cue_r = 0.0f;
            cues.process(cue_l, cue_r);

            /* 5. Sum buses with exact Sone calibration */
            const float mix_scale = m_gain * 1.18f * s_gain * p_env;
            if (meter) music_meters.sample(0.5f * (mus_l + mus_r) * mix_scale);
            const float ml = (mus_l + bin_l + atm_l * atm_bus) * mix_scale + cue_l * m_gain;
            const float mr = (mus_r + bin_r + atm_r * atm_bus) * mix_scale + cue_r * m_gain;

            const float noise_scale = minf(1.0f, m_gain) * s_gain * p_env * nse_bus;
            const float nl = spec_l * noise_scale;
            const float nr = spec_r * noise_scale;

            /* 6. Dual-path 8-Hour Master Comfort + 3ms Lookahead True-Peak Limiter (-1.0 dBTP) */
            float fl = 0.0f, fr = 0.0f;
            master.process(ml, mr, nl, nr, fl, fr);

            if (!is_finite_f32(fl) || !is_finite_f32(fr)) {
                fl = 0.0f;
                fr = 0.0f;
                ++fault_count;
            }

            out_l[i] = fl;
            out_r[i] = fr;

            /* 7. Scope & meter taps */
            scope_l[sw & (SONE_DSP_SCOPE_FRAMES - 1u)] = fl;
            scope_r[sw & (SONE_DSP_SCOPE_FRAMES - 1u)] = fr;
            ++sw;

            rms_l_sq += (fl * fl - rms_l_sq) * rms_alpha;
            rms_r_sq += (fr * fr - rms_r_sq) * rms_alpha;
            const float pk = maxf(absf(fl), absf(fr));
            if (pk > peak_hold) peak_hold = pk;
        }

        if (meter) {
            const float gain = static_cast<float>(music_bus_gain.current * master_gain.current *
                sleep_gain.current * play_env.current * skip_dip_gain.current);
            music_meters.publish(instruments.attacks, gain);
        }
        __atomic_store_n(&scope_write_pos, sw, __ATOMIC_RELEASE);
        total_frames += num_frames;
        publish_telemetry_rt(active_voices);
    }
};

static_assert(sizeof(SoneEngine) < 3u * 1024u * 1024u, "SoneEngine must fit inside 4 MiB WASM arena");

extern "C" {

SONE_API uint32_t sone_dsp_abi_version(void) {
    return SONE_DSP_ABI_VERSION;
}

SONE_API uint32_t sone_dsp_engine_bytes(void) {
    return static_cast<uint32_t>(sizeof(SoneEngine));
}

SONE_API uint32_t sone_dsp_engine_align(void) {
    return static_cast<uint32_t>(alignof(SoneEngine));
}

SONE_API void sone_dsp_default_config(SoneEngineConfig* out_config) {
    if (!out_config) return;
    mem_zero(out_config, sizeof(SoneEngineConfig));
    out_config->struct_size = sizeof(SoneEngineConfig);
    out_config->abi_version = SONE_DSP_ABI_VERSION;
    out_config->mode = SONE_MODE_FOCUS;
    out_config->is_playing = 0;
    out_config->master_volume = 0.78f;
    out_config->sleep_fade_gain = 1.0f;
    out_config->master_warmth_tilt = 0.0f;
    out_config->output_route = SONE_ROUTE_AUTO;
    out_config->circadian_phase = SONE_CIRCADIAN_GOLDEN;
    out_config->session_age_sec = 0.0f;

    out_config->music_source = SONE_SOURCE_HYBRID;
    out_config->hybrid_balance = 0.55f;
    out_config->music_volume = 0.72f;
    out_config->bpm = 74.0f;
    out_config->brightness = 0.58f;
    out_config->key_index = 0;
    out_config->user_locked_key = 0;
    out_config->drums_enabled = 1;
    out_config->lofi_groove = SONE_GROOVE_AUTO;
    out_config->lofi_timbre = SONE_TIMBRE_AUTO;
    out_config->melody_enabled = 1;
    out_config->ambient_chapter = SONE_CHAPTER_AUTO;
    out_config->pressing_active = 0;
    out_config->pressing_root_hz = 0.0f;

    out_config->binaural_enabled = 1;
    out_config->binaural_beat_hz = 14.0f;
    out_config->binaural_carrier_hz = 196.0f;
    out_config->binaural_harmonic_lock = 1;
    out_config->binaural_tone_style = SONE_TONE_VELVET;
    out_config->binaural_delivery = SONE_DELIVERY_AUTO;
    out_config->binaural_volume = 0.28f;

    out_config->neural_enabled = 1;
    out_config->neural_mod_rate_hz = 14.0f;
    out_config->neural_depth = 0.42f;
    out_config->neural_spatial_motion = 1;
    out_config->neural_bypass = 0;
    out_config->arc_beat_override_hz = 0.0f;
    out_config->arc_neural_override_hz = 0.0f;

    out_config->atmos_level[SONE_ATMOS_BROWN] = 0.14f;
    out_config->atmos_level[SONE_ATMOS_PINK] = 0.06f;
    out_config->atmos_level[SONE_ATMOS_RAIN] = 0.14f;
    out_config->noise_warmth = 0.5f;
    out_config->noise_motion = 0.5f;
    out_config->noise_meander = 0;
    for (uint32_t i = 0; i < SONE_DSP_MAX_ATMOSPHERES; ++i) {
        out_config->atmos_tone[i] = -1.0f;
        out_config->atmos_motion[i] = -1.0f;
    }
    out_config->palette = SONE_PALETTE_AUTO;
    out_config->neural_rhythm_lock = 1;
}

SONE_API SoneEngine* sone_dsp_init_in_place(
    void* arena_mem,
    uint32_t arena_bytes,
    float sample_rate,
    uint32_t seed_lo,
    uint32_t seed_hi
) {
    if (!arena_mem || arena_bytes < sizeof(SoneEngine)) return nullptr;
    uintptr_t addr = reinterpret_cast<uintptr_t>(arena_mem);
    uintptr_t align = alignof(SoneEngine);
    uintptr_t aligned = (addr + (align - 1u)) & ~(align - 1u);
    if ((aligned - addr) + sizeof(SoneEngine) > arena_bytes) return nullptr;
    SoneEngine* eng = reinterpret_cast<SoneEngine*>(aligned);
    mem_zero(eng, sizeof(SoneEngine));
    uint64_t seed = static_cast<uint64_t>(seed_lo) | (static_cast<uint64_t>(seed_hi) << 32);
    eng->init_subsystems(sample_rate, seed);
    return eng;
}

SONE_API SoneEngine* sone_dsp_create(float sample_rate, uint32_t seed_lo, uint32_t seed_hi) {
#ifdef SONE_DSP_WASM
    (void)sample_rate;
    (void)seed_lo;
    (void)seed_hi;
    return nullptr;
#else
    void* mem = nullptr;
    size_t align = alignof(SoneEngine) < 64 ? 64 : alignof(SoneEngine);
    if (posix_memalign(&mem, align, sizeof(SoneEngine)) != 0 || !mem) {
        return nullptr;
    }
    mem_zero(mem, sizeof(SoneEngine));
    SoneEngine* eng = reinterpret_cast<SoneEngine*>(mem);
    uint64_t seed = static_cast<uint64_t>(seed_lo) | (static_cast<uint64_t>(seed_hi) << 32);
    eng->init_subsystems(sample_rate, seed);
    return eng;
#endif
}

SONE_API void sone_dsp_destroy(SoneEngine* engine) {
#ifdef SONE_DSP_WASM
    (void)engine;
#else
    if (engine) free(engine);
#endif
}

SONE_API int32_t sone_dsp_set_sample_rate(SoneEngine* engine, float sample_rate) {
    if (!engine || !is_finite_f32(sample_rate) || sample_rate < 8000.0f || sample_rate > 192000.0f) {
        return SONE_ERR_INVALID;
    }
    engine->reinit_sample_rate(sample_rate);
    return SONE_OK;
}

SONE_API int32_t sone_dsp_set_config(SoneEngine* engine, const SoneEngineConfig* cfg) {
    if (!engine || !cfg) return SONE_ERR_INVALID;
    if (cfg->abi_version != 0 && cfg->abi_version != SONE_DSP_ABI_VERSION) {
        return SONE_ERR_ABI_MISMATCH;
    }
    uint32_t cur = __atomic_load_n(&engine->cfg_published_idx, __ATOMIC_RELAXED) & 1u;
    uint32_t next_idx = cur ^ 1u;
    engine->cfg_slots[next_idx] = *cfg;
    __atomic_store_n(&engine->cfg_published_idx, next_idx, __ATOMIC_RELEASE);
    uint32_t next_seq = __atomic_load_n(&engine->cfg_published_seq, __ATOMIC_RELAXED) + 1u;
    __atomic_store_n(&engine->cfg_published_seq, next_seq, __ATOMIC_RELEASE);
    return SONE_OK;
}

SONE_API void sone_dsp_next_variation(SoneEngine* engine) {
    if (!engine) return;
    uint32_t v = __atomic_load_n(&engine->cmd_next_var_req, __ATOMIC_RELAXED) + 1u;
    __atomic_store_n(&engine->cmd_next_var_req, v, __ATOMIC_RELEASE);
}

SONE_API void sone_dsp_trigger_chime(SoneEngine* engine, int32_t chime_kind) {
    if (!engine) return;
    engine->chime_ring.push(chime_kind);
}

SONE_API void sone_dsp_trigger_foley(SoneEngine* engine, int32_t foley_kind) {
    if (!engine) return;
    engine->foley_ring.push(foley_kind);
}

SONE_API void sone_dsp_reset_session_age(SoneEngine* engine) {
    if (!engine) return;
    uint32_t v = __atomic_load_n(&engine->cmd_reset_age_req, __ATOMIC_RELAXED) + 1u;
    __atomic_store_n(&engine->cmd_reset_age_req, v, __ATOMIC_RELEASE);
}

SONE_API int32_t sone_dsp_set_sample_arena(SoneEngine* engine, float* sample_mem, uint32_t float_capacity) {
    if (!engine) return SONE_ERR_INVALID;
    engine->samples.set_arena(sample_mem, float_capacity);
    return SONE_OK;
}

SONE_API int32_t sone_dsp_register_sample(
    SoneEngine* engine,
    int32_t bank,
    int32_t midi_note,
    int32_t velocity_tier,
    float tune_cents,
    float source_sample_rate,
    int32_t channels,
    uint32_t num_frames,
    const float* pcm_left,
    const float* pcm_right
) {
    if (!engine) return SONE_ERR_INVALID;
    return engine->samples.register_sample(
        bank, midi_note, velocity_tier, tune_cents,
        source_sample_rate, channels, num_frames, pcm_left, pcm_right
    );
}

SONE_API void sone_dsp_clear_samples(SoneEngine* engine) {
    if (!engine) return;
    engine->samples.clear();
}

SONE_API void sone_dsp_render(
    SoneEngine* engine,
    const float* pressing_left,
    const float* pressing_right,
    float* out_left,
    float* out_right,
    uint32_t num_frames
) {
    if (!engine || !out_left || !out_right || num_frames == 0) return;
    uint32_t done = 0;
    while (done < num_frames) {
        uint32_t chunk = num_frames - done;
        if (chunk > SONE_DSP_MAX_BLOCK_FRAMES) chunk = SONE_DSP_MAX_BLOCK_FRAMES;
        engine->render_block(
            pressing_left ? pressing_left + done : nullptr,
            pressing_right ? pressing_right + done : nullptr,
            out_left + done,
            out_right + done,
            chunk
        );
        done += chunk;
    }
}

SONE_API void sone_dsp_get_telemetry(const SoneEngine* engine, SoneTelemetry* out_telemetry) {
    if (!engine || !out_telemetry) return;
    uint32_t idx = __atomic_load_n(&engine->tel_read_idx, __ATOMIC_ACQUIRE) & 1u;
    *out_telemetry = engine->tel_slots[idx];
}

SONE_API uint32_t sone_dsp_read_scope(
    const SoneEngine* engine,
    float* out_left,
    float* out_right,
    uint32_t max_frames
) {
    if (!engine || !out_left || !out_right || max_frames == 0) return 0;
    uint32_t n = max_frames > SONE_DSP_SCOPE_FRAMES ? SONE_DSP_SCOPE_FRAMES : max_frames;
    uint32_t wp = __atomic_load_n(&engine->scope_write_pos, __ATOMIC_ACQUIRE);
    uint32_t start = wp - n;
    for (uint32_t i = 0; i < n; ++i) {
        uint32_t slot = (start + i) & (SONE_DSP_SCOPE_FRAMES - 1u);
        out_left[i] = engine->scope_l[slot];
        out_right[i] = engine->scope_r[slot];
    }
    return n;
}

SONE_API void sone_dsp_read_music_meters(SoneEngine* engine, float* out_meters) {
    if (engine && out_meters) engine->music_meters.read(out_meters);
}

SONE_API uint32_t sone_dsp_latency_frames(const SoneEngine* engine) {
    if (!engine) return 0;
    return engine->master.latency_frames() + engine->instruments.latency_frames();
}

} // extern "C"
