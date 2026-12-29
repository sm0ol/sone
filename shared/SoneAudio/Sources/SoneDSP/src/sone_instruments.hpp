#pragma once

#include <stdint.h>
#include <stddef.h>
#include "../include/sone_dsp.h"
#include "sone_math.hpp"
#include "sone_rng.hpp"
#include "sone_biquad.hpp"
#include "sone_samples.hpp"

/*
 * sone_instruments.hpp — the Exciter -> Resonator -> Body -> Space instrument engine.
 *
 * 48 pool voices + 4 reserved pad slots. Every trigger goes through a fixed
 * event queue, so a caller can schedule a note `delay_frames` ahead and get
 * sample-accurate timing inside a render block.
 *
 * API (called from the render thread only):
 *   init(sample_rate, seed)            sets every field; safe on raw memory; call again to change rate
 *   trigger_note(...)                  one note of any InstrumentKind
 *   trigger_drum(...)                  SoneDrumKind 0..5, kDrumBrushSwirl (6), kDrumBrushTap (7)
 *   set_pad_target(slot, ...)          4 persistent pad voices; pitch changes only while exhaled
 *   set_pedal_down(down, root_midi)    sustain pedal + tuning of the sympathetic strings
 *   process(samples, ...)              ONE stereo frame: dry + reverb send, both after the
 *                                      transient controller (latency_frames() = 2 ms)
 *
 * Signal path per voice: sample layers / modal bank / string / oscillators ->
 * pickup or reed shaper -> velocity-to-brightness ZDF filter -> envelope ->
 * equal-power pan -> keys bus (ducked by the kick) or rhythm bus -> body
 * resonators and sympathetic strings -> look-ahead transient controller.
 */

namespace sone {

enum InstrumentKind : int32_t {
    FELT_PIANO = 0,
    MODELED_RHODES = 1,
    WURLITZER = 2,
    CHAMBER_CELLO = 3,
    NYLON_GUITAR = 4,
    HARP = 5,
    ANALOG_POLY_PAD = 6,
    BREATH_PAD = 7,
    MARIMBA = 8,
    VIBRAPHONE = 9,
    KALIMBA = 10,
    CELESTA = 11,
    UPRIGHT_BASS = 12,
    SUB_BASS = 13,
    DRUM_KIT = 14,
    INSTRUMENT_KIND_COUNT = 15
};

struct InstrumentTone {
    float keys_lp_scale = 1.0f;
    float piano_gain_mul = 1.0f;
    float rhodes_gain_mul = 1.0f;
    float cello_gain_mul = 1.0f;
    float guitar_gain_mul = 1.0f;
    float guitar_lp_hz = 0.0f;
    bool lofi_bass = false;
    float bass_sub_blend = 0.48f;
    float bass_lp_hz = 640.0f;
    float bass_gain_mul = 1.24f;
    uint8_t pad_mode = 0; /* 0 = stock, 1 = lofi chord cushion, 2 = ambient lush cloud */
    float pad_lp_hz = 1100.0f;
    float pad_attack_sec = 0.9f;
    float pad_release_sec = 3.2f;
    float duck_depth = 0.28f;
    float duck_rel_sec = 0.62f;
    float duck_reverb_scale = 0.0f;
    bool custom_drums = false;
    bool kick_sub_thump = false;
    float drum_gain[6] = {0.54f, 0.34f, 0.28f, 0.15f, 0.13f, 0.13f};
    bool relax_tame = false;
};

class InstrumentEngine {
public:
    static constexpr int kPoolVoices = 48;
    static constexpr int kPadSlots = 4;
    static constexpr int kVoices = kPoolVoices + kPadSlots;
    static constexpr int kDrumBrushSwirl = 6;
    static constexpr int kDrumBrushTap = 7;
    static constexpr int kDrumKinds = 8;

    void init(float sample_rate, uint64_t seed) {
        mem_zero(this, sizeof(*this));
        sr_ = audio_rate(sample_rate);
        inv_sr_ = 1.0f / sr_;
        rng_.seed(seed, 0x696E7374ull);
        ctl_n_ = static_cast<uint32_t>(sr_ / 3000.0f + 0.5f);
        if (ctl_n_ < 1u) ctl_n_ = 1u;
        ctl_dt_ = static_cast<float>(ctl_n_) * inv_sr_;
        slow_dt_ = ctl_dt_ * kSlowDiv;
        steal_dec_ = 1.0f / (0.005f * sr_);
        level_decay_ = t60_mul(0.35f);
        hp_r_ = static_cast<float>(exp_d(-kTwoPi * 18.0 / sr_));
        for (int i = 0; i < kVoices; ++i) { voices_[i].line = -1; voices_[i].body = kNoBody; }
        for (int i = 0; i < kDrumKinds; ++i) rr_last_[i] = -1;
        bass_voice_ = -1;
        open_hat_voice_ = -1;
        next_due_ = ~0ull;

        /* Global modulators (coupled-form sine oscillators). */
        set_rotor(trem_, 4.7f);
        set_rotor(motor_, 5.3f);

        /* Kick-to-keys ducking: smooth attack, slow release, no reset on retrigger. */
        tone_ = InstrumentTone{};
        duck_att_ = 1.0f - t60_mul(0.030f);
        duck_rel_ = t60_mul(0.62f);

        init_bodies();
        pedal_coef_ = 1.0f - t60_mul(0.12f);
        symp_root_ = 48.0f;
        tune_sympathetic();

        /* Transient controller. */
        tame_delay_ = static_cast<uint32_t>(0.002f * sr_ + 0.5f);
        if (tame_delay_ > kTameLen - 1u) tame_delay_ = kTameLen - 1u;
        if (tame_delay_ < 1u) tame_delay_ = 1u;
        tame_gain_ = 1.0f;
        tame_peak_rel_ = t60_mul(0.012f);
        tame_slow_c_ = 1.0f - static_cast<float>(exp_d(-1.0 / (0.20 * sr_)));
        tame_mid_c_ = 1.0f - static_cast<float>(exp_d(-1.0 / (0.025 * sr_)));
        tame_att_c_ = 1.0f - static_cast<float>(exp_d(-1.0 / (0.0007 * sr_)));
        tame_rel_c_ = 1.0f - static_cast<float>(exp_d(-1.0 / (0.09 * sr_)));
        for (int i = 0; i < kPadSlots; ++i) pads_[i].midi = 60.0f;
    }

    // These envelopes observe actual voice starts, after scheduling and
    // voice stealing. They are never used in synthesis or voice selection.
    float attacks[6]{};
    bool observe_attacks = false;

    void begin_meter_block(bool enabled, float seconds) {
        if (enabled || observe_attacks) {
            const float decay = enabled ? exp_f(-seconds / 0.115f) : 0;
            for (auto& a : attacks) a *= decay;
        }
        observe_attacks = enabled;
    }

    /* delay_frames schedules the note that many frames after the next process() call. */
    void trigger_note(
        InstrumentKind kind,
        float midi,
        float velocity,
        float dur_sec,
        float pan,
        float brightness,
        float reverb_send,
        bool speaker_route,
        uint32_t delay_frames = 0
    ) {
        if (kind == DRUM_KIT) {
            trigger_drum(static_cast<int>(midi + 0.5f), velocity, pan, 0.0f, false, delay_frames);
            return;
        }
        if (kind < 0 || kind >= INSTRUMENT_KIND_COUNT || !is_finite_f32(midi)) return;
        Event ev{};
        ev.due = now_ + delay_frames;
        ev.kind = static_cast<uint8_t>(kind);
        ev.midi = clampf(midi, 12.0f, 120.0f);
        ev.vel = unit_param(velocity);
        ev.dur = clampf(sanitize_f32(dur_sec, 0.4f), 0.02f, 120.0f);
        ev.pan = clampf(sanitize_f32(pan), -1.0f, 1.0f);
        ev.bright = unit_param(brightness);
        ev.send = unit_param(reverb_send);
        ev.flags = speaker_route ? kFlagSpeaker : 0u;
        if (ev.vel <= 0.0f) return;
        push_event(ev);
    }

    /* softness_hz is a low-pass cutoff for the hit (<= 0 means open).
     * brush_style maps snare/rim to a brush tap and hats to a brush swirl. */
    void trigger_drum(
        int drum_kind,
        float velocity,
        float pan,
        float softness_hz,
        bool brush_style,
        uint32_t delay_frames = 0
    ) {
        if (drum_kind < 0 || drum_kind >= kDrumKinds) return;
        Event ev{};
        ev.due = now_ + delay_frames;
        ev.kind = static_cast<uint8_t>(DRUM_KIT);
        ev.drum = static_cast<uint8_t>(drum_kind);
        ev.vel = unit_param(velocity);
        ev.pan = clampf(sanitize_f32(pan), -1.0f, 1.0f);
        ev.soft_hz = sanitize_f32(softness_hz);
        ev.send = 0.12f;
        ev.bright = 0.5f;
        ev.dur = 0.5f;
        ev.flags = static_cast<uint8_t>(kFlagDrum | (brush_style ? kFlagBrush : 0u));
        if (ev.vel <= 0.0f) return;
        push_event(ev);
    }

    /* Persistent pad voice. `gain` is the breath envelope (0 = exhaled). A new
     * pitch or style takes effect only while the voice is exhaled; if the
     * caller changes pitch while the voice sounds, the voice exhales first. */
    void set_pad_target(int voice_slot, float midi, float brightness, bool breath_style, float gain) {
        if (voice_slot < 0 || voice_slot >= kPadSlots || !is_finite_f32(midi)) return;
        PadTarget& p = pads_[voice_slot];
        p.midi = clampf(midi, 24.0f, 96.0f);
        p.bright = unit_param(brightness);
        p.breath = breath_style;
        p.gain = unit_param(gain);
    }

    /* Sustain pedal for FELT_PIANO. root_midi tunes the sympathetic strings. */
    void set_pedal_down(bool down, float root_midi) {
        if (is_finite_f32(root_midi) && absf(root_midi - symp_root_) > 0.01f) {
            symp_root_ = clampf(root_midi, 24.0f, 72.0f);
            tune_sympathetic();
        }
        if (down == pedal_down_) return;
        pedal_down_ = down;
        tune_sympathetic();
        if (!down) {
            for (int i = 0; i < kPoolVoices; ++i) {
                Voice& v = voices_[i];
                if (v.state == kHeld && v.pedal_hold) v.state = kReleased;
            }
        }
    }

    /* Releases every pool voice and exhales the pads (for pause or source change). */
    void all_notes_off() {
        n_events_ = 0;
        next_due_ = ~0ull;
        for (int i = 0; i < kPoolVoices; ++i)
            if (voices_[i].state == kHeld) voices_[i].state = kReleased;
        for (int i = 0; i < kPadSlots; ++i) pads_[i].gain = 0.0f;
    }

    void set_style_tone(const InstrumentTone& t) {
        tone_ = t;
        duck_att_ = 1.0f - t60_mul(t.kick_sub_thump ? 0.012f : 0.030f);
        duck_rel_ = t60_mul(clampf(t.duck_rel_sec, 0.12f, 1.2f));
    }

    uint32_t latency_frames() const { return tame_delay_; }
    int active_voices() const { return active_; }
    float kick_duck() const { return duck_env_; }
    float transient_gain() const { return tame_gain_; }

    void process(
        const SampleBankRegistry& samples,
        float& dry_l,
        float& dry_r,
        float& wet_send_l,
        float& wet_send_r,
        int& out_active_voices
    ) {
        const uint32_t generation = samples.generation();
        if (generation != smp_gen_) { smp_gen_ = generation; drop_sample_layers(); }
        if (n_events_ > 0 && now_ >= next_due_) fire_events(samples);
        if (++ctl_count_ >= ctl_n_) { ctl_count_ = 0; control_tick(samples); }
        ++now_;

        spin(trem_);
        spin(motor_);
        acc_kl_ = acc_kr_ = acc_rl_ = acc_rr_ = acc_wl_ = acc_wr_ = 0.0f;
        acc_symp_ = 0.0f;

        for (int i = 0; i < kVoices; ++i) {
            Voice& v = voices_[i];
            if (v.state != kOff) render(v, samples);
        }

        /* Body resonators (wood). */
        for (int b = 0; b < kBodyCount; ++b) {
            Body& body = bodies_[b];
            if (body.active == 0u) continue;
            --body.active;
            const float in_l = body.in_l, in_r = body.in_r;
            body.in_l = body.in_r = 0.0f;
            float out_l = 0.0f, out_r = 0.0f;
            for (int k = 0; k < body.n; ++k) {
                out_l += body.g[k] * body.bp[k].l.process(in_l);
                out_r += body.g[k] * body.bp[k].r.process(in_r);
            }
            if (b == kBodyBass) { acc_rl_ += out_l; acc_rr_ += out_r; }
            else { acc_kl_ += out_l; acc_kr_ += out_r; }
            acc_wl_ += 0.25f * out_l;
            acc_wr_ += 0.25f * out_r;
        }

        /* Sympathetic string resonance: fed at -28 dB while the pedal is down. */
        pedal_amt_ += ((pedal_down_ ? 1.0f : 0.0f) - pedal_amt_) * pedal_coef_;
        if (symp_active_ > 0u) {
            --symp_active_;
            const float feed = acc_symp_ * 0.0398f * pedal_amt_;
            float s_l = 0.0f, s_r = 0.0f;
            for (int k = 0; k < kSympStrings; ++k) {
                Mode& m = symp_[k];
                const float re = m.re * m.cr - m.im * m.ci + feed * m.gain;
                const float im = m.re * m.ci + m.im * m.cr;
                m.re = re;
                m.im = im;
                if (k & 1) s_r += im; else s_l += im;
            }
            acc_kl_ += 0.8f * s_l + 0.2f * s_r;
            acc_kr_ += 0.2f * s_l + 0.8f * s_r;
            acc_wl_ += 0.5f * s_l;
            acc_wr_ += 0.5f * s_r;
        }

        /* Kick-to-keys ducking. Both stages are continuous, so a retrigger cannot click. */
        duck_trig_ *= duck_rel_;
        duck_env_ += (duck_trig_ - duck_env_) * duck_att_;
        const float duck = 1.0f - tone_.duck_depth * duck_env_;
        const float rev_duck = 1.0f - tone_.duck_depth * tone_.duck_reverb_scale * duck_env_;
        float l = acc_kl_ * duck + acc_rl_;
        float r = acc_kr_ * duck + acc_rr_;
        float wl = acc_wl_ * rev_duck;
        float wr = acc_wr_ * rev_duck;

        if (!is_finite_f32(l + r + wl + wr)) {
            panic();
            l = r = wl = wr = 0.0f;
        }
        tame(l, r, wl, wr);
        dry_l = l;
        dry_r = r;
        wet_send_l = wl;
        wet_send_r = wr;
        out_active_voices = active_;
    }

private:
    /* ------------------------------------------------------------------ types */
    enum : uint8_t { kOff = 0, kHeld = 1, kReleased = 2, kSteal = 3 };
    enum : uint8_t { kFlagSpeaker = 1, kFlagBrush = 2, kFlagDrum = 4 };
    enum : uint8_t {
        kAlgoPlain = 0, kAlgoRhodes, kAlgoWurli, kAlgoString, kAlgoAnalog, kAlgoBreath, kAlgoCelloSaw
    };
    enum : uint8_t { kTickGlide = 1, kTickVib = 2, kTickPad = 4, kTickBreath = 8, kTickDrum = 16 };
    enum : uint8_t { kBodyPiano = 0, kBodyCello, kBodyGuitar, kBodyHarp, kBodyBass, kBodyCount, kNoBody = 255 };
    static constexpr int kMaxModes = 16;
    static constexpr int kMaxLayers = 4;
    static constexpr int kLines = 16;
    static constexpr uint32_t kLineLen = 2048;
    static constexpr uint32_t kLineMask = kLineLen - 1;
    static constexpr int kSympStrings = 14;
    static constexpr int kMaxEvents = 96;
    static constexpr uint32_t kTameLen = 256;
    static constexpr uint32_t kSlowDiv = 16;

    /* Coupled-form resonator: z <- z * (cr + j ci) + x, output Im(z).
     * |cr + j ci| < 1 gives an exact damped sinusoid; == 1 gives an oscillator. */
    struct Mode { float re, im, cr, ci, gain; };

    struct Layer {
        const float* pcm;
        const float* pcm_r;
        uint32_t len;
        bool on;
        double pos, inc, step, end;
        double loop_end, loop_len;
        float xfade, xfade_inv, rho;
        float gain, fade_inv, gl, gr, vib_off;
    };

    struct Event {
        uint64_t due;
        float midi, vel, dur, pan, bright, send, soft_hz;
        uint8_t kind, drum, flags;
    };

    struct Voice {
        uint8_t state, kind, drum, algo;
        uint8_t n_modes, n_layers, n_part, body;
        uint8_t tick, trem, nb_mode;
        int8_t line;
        bool stereo, use_filt, use_hp, pedal_hold, ducked, symp, is_pad, has_pending, nb_up, pad_hold;
        uint32_t age, hold, noise;
        float env, atk_inc, rel_coef, gain, gl, gr, send, body_send, level, steal;
        float midi, hz, vel, bright, hard;
        ZdfSvf filt, filt2, nfilt;
        float hp_x, hp_y, hp_x2, hp_y2;
        /* noise burst */
        float nb_env, nb_atk, nb_decay, nb_gain, nb_mod, nb_mod_target;
        float nb_pink;
        /* sample layers + modal tail */
        Layer lay[kMaxLayers];
        float tail_lo, tail_hi;
        Mode modes[kMaxModes];
        float mode_hz[kMaxModes];
        /* glide */
        float glide, glide0, glide_inv;
        uint32_t glide_ticks, glide_total;
        /* vibrato */
        float vib_phase, vib_inc, vib_depth, vib_target, vib_ramp;
        uint32_t vib_wait;
        /* oscillators (analog pad, cello fallback) */
        float ph[3], inc[3], base_inc[3];
        float drift, cutoff, cutoff_target;
        /* pad slot */
        float pad_gain, pad_target, pad_coef;
        /* breath pad */
        float amp_target[kMaxModes], wander[kMaxModes][2], morph_w, mist_w;
        /* pickup / reed shaper */
        float sh_drive, sh_bias, sh_dc, sh_norm;
        /* string */
        uint32_t st_w, st_n;
        float st_c, st_ap_x, st_ap_y, st_lp, st_b, st_d, st_inject;
        /* drum synthesis */
        float stir_phase, stir_inc;
        uint32_t grain_count;
        Event pending;
    };

    struct Body {
        StereoBiquad bp[4];
        float g[4];
        int n;
        float in_l, in_r;
        uint32_t active;
    };

    struct PadTarget { float midi, bright, gain; bool breath; };
    struct Rotor { float re, im, cr, ci; };

    /* ---------------------------------------------------------------- helpers */
    float t60_mul(float seconds) const {
        return static_cast<float>(exp_d(-6.907755 / (maxd(1e-4, static_cast<double>(seconds)) * sr_)));
    }
    static float smooth01(float x) {
        x = clampf(x, 0.0f, 1.0f);
        return x * x * (3.0f - 2.0f * x);
    }
    static float vel_curve(float v) { return 0.10f + 0.90f * v * sqrt_f(v); }
    static float blep(float t, float dt) {
        if (t < dt) { t /= dt; return t + t - t * t - 1.0f; }
        if (t > 1.0f - dt) { t = (t - 1.0f) / dt; return t * t + t + t + 1.0f; }
        return 0.0f;
    }
    /* atan for x >= 0 (two half-angle reductions, then a series). Error < 1e-8. */
    static double atan_pos(double x) {
        const bool flip = x > 1.0;
        if (flip) x = 1.0 / x;
        x = x / (1.0 + sqrt_d(1.0 + x * x));
        x = x / (1.0 + sqrt_d(1.0 + x * x));
        const double x2 = x * x;
        double a = x * (1.0 - x2 * (1.0 / 3.0 - x2 * (1.0 / 5.0 - x2 * (1.0 / 7.0 - x2 / 9.0))));
        a *= 4.0;
        return flip ? kHalfPi - a : a;
    }
    void set_rotor(Rotor& o, float hz) const {
        const double w = kTwoPi * hz / sr_;
        o.cr = static_cast<float>(cos_d(w));
        o.ci = static_cast<float>(sin_d(w));
        o.re = 1.0f;
        o.im = 0.0f;
    }
    static void spin(Rotor& o) {
        const float re = o.re * o.cr - o.im * o.ci;
        o.im = o.re * o.ci + o.im * o.cr;
        o.re = re;
    }
    static void renorm(float& re, float& im) {
        const float m2 = re * re + im * im;
        const float k = 1.5f - 0.5f * m2;      /* one Newton step toward |z| = 1 */
        re *= k;
        im *= k;
    }
    void set_mode(Mode& m, float hz, float t60_sec, float amp) const {
        const double w = kTwoPi * static_cast<double>(hz) / sr_;
        const double r = t60_sec > 0.0f ? exp_d(-6.907755 / (static_cast<double>(t60_sec) * sr_)) : 1.0;
        m.cr = static_cast<float>(r * cos_d(w));
        m.ci = static_cast<float>(r * sin_d(w));
        m.re = amp;
        m.im = 0.0f;
        m.gain = 1.0f;
    }
    /* Changes the frequency and keeps both the decay rate and the ringing state. */
    void retune_mode(Mode& m, float hz) const {
        const double r = sqrt_d(static_cast<double>(m.cr) * m.cr + static_cast<double>(m.ci) * m.ci);
        const double w = kTwoPi * static_cast<double>(hz) / sr_;
        m.cr = static_cast<float>(r * cos_d(w));
        m.ci = static_cast<float>(r * sin_d(w));
    }
    int add_mode(Voice& v, float hz, float t60_sec, float amp) const {
        if (v.n_modes >= kMaxModes || hz >= 0.42f * sr_ || hz < 8.0f) return -1;
        const int i = v.n_modes++;
        set_mode(v.modes[i], hz, t60_sec, amp);
        v.mode_hz[i] = hz;
        return i;
    }
    /* Scales the modal amplitudes so their sum is `total`. */
    static void normalize_modes(Voice& v, float total) {
        float sum = 0.0f;
        for (int i = 0; i < v.n_modes; ++i) sum += absf(v.modes[i].re);
        if (sum < 1e-6f) return;
        const float k = total / sum;
        for (int i = 0; i < v.n_modes; ++i) v.modes[i].re *= k;
    }
    void set_noise(Voice& v, uint8_t mode, float hz, float q, float attack_sec, float t60_sec, float gain) const {
        v.nb_mode = mode;
        v.nfilt.reset();
        v.nfilt.set(hz, q, sr_);
        v.nb_env = 0.0f;
        v.nb_up = true;
        v.nb_atk = 1.0f / maxf(1.0f, attack_sec * sr_);
        v.nb_decay = t60_sec > 0.0f ? t60_mul(t60_sec) : 1.0f;
        v.nb_gain = gain;
        v.nb_mod = 1.0f;
        v.nb_mod_target = 1.0f;
    }

    /* ------------------------------------------------------------ sample layers */
    Layer* add_layer(Voice& v, const SampleEntry* e, float midi, float gain, float detune_cents, bool loop) const {
        if (!e || !e->pcm_left || e->num_frames < 8u || v.n_layers >= kMaxLayers) return nullptr;
        Layer& L = v.lay[v.n_layers++];
        L.pcm = e->pcm_left;
        L.pcm_r = (e->channels >= 2 && e->pcm_right) ? e->pcm_right : nullptr;
        if (L.pcm_r) v.stereo = true;
        L.len = e->num_frames;
        L.on = true;
        L.pos = 0.0;
        const double semis = static_cast<double>(midi) - e->midi_note + (static_cast<double>(e->tune_cents) + detune_cents) * 0.01;
        L.inc = clampd(static_cast<double>(e->source_sample_rate) / sr_ * pow2_d(semis / 12.0), 0.05, 8.0);
        L.step = L.inc;
        L.end = static_cast<double>(e->num_frames - 1u);
        L.gain = gain / maxf(e->peak, 0.05f);
        const float fade = minf(0.35f * e->source_sample_rate, 0.4f * static_cast<float>(e->num_frames));
        L.fade_inv = 1.0f / maxf(8.0f, fade);
        L.gl = 1.0f;
        L.gr = 1.0f;
        L.loop_len = 0.0;
        if (loop && e->loop_len > 0.0) {
            L.loop_len = e->loop_len;
            L.loop_end = e->loop_start + e->loop_len;
            L.xfade = e->loop_xfade;
            L.xfade_inv = 1.0f / maxf(1.0f, e->loop_xfade);
            L.rho = clampf(e->loop_corr, 0.0f, 1.0f);
        }
        return &L;
    }
    /* Adds the soft and med layers with an equal-power morph by velocity. Each
     * layer has its own anchor, tuning and source rate. Returns false when the
     * bank is empty or the nearest anchor is more than an octave away. */
    bool add_pair(Voice& v, const SampleBankRegistry& smp, int32_t bank, float gain, bool loop) const {
        const SampleEntry* soft = nullptr;
        const SampleEntry* med = nullptr;
        if (!smp.find_melodic_pair(bank, v.midi, soft, med)) return false;
        if (absf(static_cast<float>(soft->midi_note) - v.midi) > 12.5f &&
            absf(static_cast<float>(med->midi_note) - v.midi) > 12.5f) return false;
        if (soft == med) return add_layer(v, soft, v.midi, gain, 0.0f, loop) != nullptr;
        const float w = smooth01((v.vel - 0.18f) / 0.64f);
        const float g_soft = cos_f(w * kHalfPiF), g_med = sin_f(w * kHalfPiF);
        bool any = false;
        if (g_soft > 0.03f) any |= add_layer(v, soft, v.midi, gain * g_soft, 0.0f, loop) != nullptr;
        if (g_med > 0.03f) any |= add_layer(v, med, v.midi, gain * g_med, 0.0f, loop) != nullptr;
        return any;
    }
    void drop_sample_layers() {
        for (int i = 0; i < kVoices; ++i) {
            Voice& v = voices_[i];
            if (v.n_layers == 0) continue;
            v.n_layers = 0;
            /* A voice that has no other sound source stops here. */
            if (v.state != kOff && v.n_modes == 0 && v.algo == kAlgoPlain && v.nb_gain == 0.0f) free_voice(v);
        }
    }

    /* ---------------------------------------------------------- event handling */
    void push_event(const Event& ev) {
        if (n_events_ >= kMaxEvents) return;
        events_[n_events_++] = ev;
        if (ev.due < next_due_) next_due_ = ev.due;
    }
    void fire_events(const SampleBankRegistry& smp) {
        uint64_t next = ~0ull;
        int i = 0;
        while (i < n_events_) {
            if (events_[i].due <= now_) {
                const Event ev = events_[i];
                events_[i] = events_[--n_events_];
                start_event(smp, ev);
            } else {
                if (events_[i].due < next) next = events_[i].due;
                ++i;
            }
        }
        next_due_ = next;
    }
    static bool needs_line(const Event& ev, const SampleBankRegistry& smp) {
        if (ev.kind == HARP) return true;
        if (ev.kind == NYLON_GUITAR) {
            const SampleEntry* s = nullptr;
            const SampleEntry* m = nullptr;
            return !smp.find_melodic_pair(SONE_BANK_GUITAR, ev.midi, s, m);
        }
        return false;
    }
    int free_line() const {
        for (int i = 0; i < kLines; ++i) if (!line_used_[i]) return i;
        return -1;
    }
    void steal(Voice& v, const Event& ev) {
        v.state = kSteal;
        v.pending = ev;
        v.has_pending = true;
    }
    void start_event(const SampleBankRegistry& smp, const Event& ev) {
        if (needs_line(ev, smp) && free_line() < 0) {
            /* Take the string from the quietest string voice. */
            int victim = -1;
            float quiet = 1e9f;
            for (int i = 0; i < kPoolVoices; ++i) {
                const Voice& v = voices_[i];
                if (v.state == kOff || v.state == kSteal || v.line < 0) continue;
                if (v.level < quiet) { quiet = v.level; victim = i; }
            }
            if (victim >= 0) steal(voices_[victim], ev);
            return;
        }
        for (int i = 0; i < kPoolVoices; ++i) {
            if (voices_[i].state == kOff) { start_voice(smp, voices_[i], i, ev); return; }
        }
        /* Pool is full: the quietest voice gets a 5 ms fade, then the new note starts in its slot. */
        int victim = -1;
        float quiet = 1e9f;
        for (int i = 0; i < kPoolVoices; ++i) {
            const Voice& v = voices_[i];
            if (v.state == kSteal) continue;
            const float score = v.level * (v.state == kReleased ? 0.25f : 1.0f);
            if (score < quiet) { quiet = score; victim = i; }
        }
        if (victim >= 0) steal(voices_[victim], ev);
    }
    void free_voice(Voice& v) {
        if (v.line >= 0) line_used_[v.line] = false;
        v.line = -1;
        if (v.state != kOff && active_ > 0) --active_;
        v.state = kOff;
        v.has_pending = false;
    }

    /* -------------------------------------------------------------- voice setup */
    void start_voice(const SampleBankRegistry& smp, Voice& v, int index, const Event& ev) {
        if (v.state != kOff) free_voice(v);
        mem_zero(&v, sizeof(Voice));
        v.line = -1;
        v.body = kNoBody;
        v.state = kHeld;
        ++active_;
        if (observe_attacks) {
            if (ev.kind == DRUM_KIT) {
                attacks[5] = maxf(attacks[5], ev.vel);
            } else {
                // Interpolate between octave centers so chord voicing matters.
                const float pitch = clampf((ev.midi - 36) / 12, 0, 4);
                for (int k = 0; k < 5; ++k) {
                    const float weight = maxf(0, 1 - absf(pitch - k));
                    attacks[k] = minf(1, attacks[k] + weight * ev.vel);
                }
            }
        }
        v.kind = ev.kind;
        v.drum = ev.drum;
        v.midi = ev.midi;
        v.hz = midi_to_hz(ev.midi);
        v.vel = ev.vel;
        v.bright = ev.bright;
        v.hard = clampf(0.18f + 0.82f * ev.vel * (0.45f + 0.55f * ev.bright), 0.05f, 1.0f);
        const float angle = (ev.pan + 1.0f) * 0.25f * kPiF;
        v.gl = cos_f(angle);
        v.gr = sin_f(angle);
        v.send = ev.send;
        v.hold = static_cast<uint32_t>(ev.dur * sr_);
        v.steal = 1.0f;
        v.ducked = true;
        v.glide = 1.0f;
        v.tail_lo = 1.0f;
        v.tail_hi = 1.0f;
        v.nb_mod = 1.0f;
        v.noise = static_cast<uint32_t>(rng_.next_u64()) | 1u;
        v.atk_inc = 1.0f / (0.0015f * sr_);
        v.rel_coef = t60_mul(0.2f);
        const bool speaker = (ev.flags & kFlagSpeaker) != 0u;
        switch (ev.kind) {
            case FELT_PIANO: setup_piano(v, smp); break;
            case MODELED_RHODES: setup_rhodes(v, smp); break;
            case WURLITZER: setup_wurlitzer(v, smp); break;
            case CHAMBER_CELLO: setup_cello(v, smp); break;
            case NYLON_GUITAR: setup_string(v, smp, false); break;
            case HARP: setup_string(v, smp, true); break;
            case ANALOG_POLY_PAD: setup_analog(v); break;
            case BREATH_PAD: setup_breath(v); break;
            case MARIMBA:
            case VIBRAPHONE:
            case KALIMBA:
            case CELESTA: setup_mallet(v, smp); break;
            case UPRIGHT_BASS: setup_bass(v, smp, index, speaker, false); break;
            case SUB_BASS: setup_bass(v, smp, index, speaker, true); break;
            default: setup_drum(v, smp, index, ev); break;
        }
        v.level = maxf(v.gain, 1e-3f);
    }

    void set_main_filter(Voice& v, float cutoff_hz, float q) const {
        v.use_filt = true;
        v.cutoff = clampf(cutoff_hz, 80.0f, 0.42f * sr_);
        v.cutoff_target = v.cutoff;
        v.filt.reset();
        v.filt.set(v.cutoff, q, sr_);
        v.filt2 = v.filt;
    }

    void setup_piano(Voice& v, const SampleBankRegistry& smp) {
        const bool has = add_pair(v, smp, SONE_BANK_PIANO, 1.0f, false);
        /* When the real stereo Salamander Yamaha C5 Grand samples are loaded, let the
         * acoustic recording carry 100% of the attack & body (no synthetic sine overlay!),
         * keeping only an imperceptible sustain cushion if pedal-held past 4.5s. */
        v.tail_lo = has ? 0.0f : 1.0f;
        v.tail_hi = has ? 0.05f : 1.0f;
        const int want = has ? 3 : 11;
        const double b_inharm = 7e-5 * pow2_d((static_cast<double>(v.midi) - 33.0) / 11.5);
        const float t60_1 = static_cast<float>(clampd(8.5 * pow2_d(-(static_cast<double>(v.midi) - 48.0) / 18.0), 1.4, 13.0));
        const double corner = 550.0 + 3800.0 * v.hard;
        for (int k = 1; k <= want; ++k) {
            const double fk = static_cast<double>(v.hz) * k * sqrt_d((1.0 + b_inharm * k * k) / (1.0 + b_inharm));
            if (fk > 0.42 * sr_) break;
            const double ratio = fk / corner;
            double amp = exp_d(-0.5 * ratio * ratio) / k;
            amp *= 0.25 + 0.75 * absd(sin_d(kPi * k / 8.3));       /* hammer strike position */
            const float t60 = t60_1 / static_cast<float>(1.0 + 0.25 * pow_d(k - 1.0, 1.25));
            if (k <= 2) {
                /* Two strings per unison: slow beating and a longer aftersound. */
                const float cents = 0.9f + 0.8f * rng_.next_f32();
                add_mode(v, static_cast<float>(fk), t60, static_cast<float>(0.72 * amp));
                add_mode(v, static_cast<float>(fk * pow2_d(cents / 1200.0)), t60 * 1.6f, static_cast<float>(0.5 * amp));
            } else {
                add_mode(v, static_cast<float>(fk), t60, static_cast<float>(amp));
            }
        }
        normalize_modes(v, 0.9f);
        /* Only synthesize a felt-hammer thump when falling back to modeled piano;
         * the real Yamaha C5 samples already have authentic felt/hammer acoustics. */
        if (!has) {
            set_noise(v, 0, 380.0f + 520.0f * v.hard, 0.6f, 0.001f, 0.030f, 0.10f * (0.4f + 0.6f * v.vel));
        }
        /* Open, natural acoustic velocity filter so real wood/string presence breathes. */
        const float lp_hz = (has
            ? (1950.0f * static_cast<float>(pow2_d(2.55 * v.hard)) + 2.6f * v.hz)
            : (850.0f * static_cast<float>(pow2_d(3.2 * v.hard)) + 2.5f * v.hz)) * tone_.keys_lp_scale;
        set_main_filter(v, lp_hz, 0.56f);
        /* Real grand pianos have much bigger bass-string weight than peak-normalized samples. */
        const float bass_weight = 1.0f + 0.58f * clampf((58.0f - v.midi) / 22.0f, 0.0f, 1.0f);
        /* Pianist-perspective stereo image: bass strings slightly left, treble slightly right. */
        const float key_pan = clampf((v.midi - 60.0f) / 30.0f, -1.0f, 1.0f) * 0.24f;
        const float cur_pan = clampf((v.gr * v.gr - v.gl * v.gl) * 0.5f + key_pan, -0.55f, 0.55f);
        const float angle = (cur_pan + 1.0f) * 0.25f * kPiF;
        v.gl = cos_f(angle);
        v.gr = sin_f(angle);
        v.gain = (has ? 0.44f : 0.48f) * vel_curve(v.vel) * bass_weight * tone_.piano_gain_mul;
        v.atk_inc = 1.0f / ((tone_.keys_lp_scale < 0.7f ? 0.0045f : 0.0012f) * sr_);
        v.rel_coef = t60_mul(0.28f);
        v.body = kBodyPiano;
        v.body_send = has ? 0.30f : 0.52f;
        v.symp = true;
    }

    void setup_rhodes(Voice& v, const SampleBankRegistry& smp) {
        const bool has = add_pair(v, smp, SONE_BANK_RHODES, 1.0f, false);
        v.tail_lo = has ? 0.0f : 1.0f;
        v.tail_hi = has ? 0.08f : 1.0f;
        const float pitch = clampf((v.midi - 36.0f) / 48.0f, 0.0f, 1.0f);
        const float t60 = static_cast<float>(clampd(9.0 * pow2_d(-(static_cast<double>(v.midi) - 40.0) / 16.0), 1.5, 10.0));
        add_mode(v, v.hz, t60, 1.0f);                                       /* tine fundamental */
        /* Bell: the 6.27 x f beam partial. Subtle Rhodes tine sparkle over real EP body. */
        const float bell_t60 = 3.0f * (0.22f - 0.13f * pitch);
        add_mode(v, 6.27f * v.hz, bell_t60, (has ? 0.16f : 0.28f) * v.vel * sqrt_f(v.vel) * (0.45f + 0.55f * v.bright));
        if (!has) add_mode(v, 17.55f * v.hz, 0.12f, 0.06f * v.vel * v.vel);
        /* Pickup: y = (x + d) / (1 + (x + d)^2). Gentle warm suitcase tube bloom + bark on samples. */
        v.algo = kAlgoRhodes;
        v.sh_drive = has ? (0.40f + 0.55f * v.vel) : (0.35f + 0.70f * v.vel);
        v.sh_bias = has ? (0.08f + 0.20f * v.vel) : (0.10f + 0.40f * v.vel);
        const float d2 = v.sh_bias * v.sh_bias;
        v.sh_dc = v.sh_bias / (1.0f + d2);
        v.sh_norm = (1.0f + d2) * (1.0f + d2) / ((1.0f - d2) * v.sh_drive);
        if (!has) {
            set_noise(v, 0, 620.0f, 0.6f, 0.0008f, 0.022f, 0.06f * v.vel);  /* hammer pulse */
        }
        set_main_filter(v, ((has ? 2100.0f : 1700.0f) + 5400.0f * v.hard) * tone_.keys_lp_scale, 0.58f);
        v.use_hp = true;
        v.trem = 0; /* grounded stereo image — zero ear-to-ear suitcase autopan ricochet */
        const float bass_weight = 1.0f + 0.44f * clampf((56.0f - v.midi) / 20.0f, 0.0f, 1.0f);
        v.gain = (has ? 0.36f : 0.30f) * vel_curve(v.vel) * bass_weight * tone_.rhodes_gain_mul;
        v.atk_inc = 1.0f / (0.001f * sr_);
        v.rel_coef = t60_mul(0.18f);
    }

    void setup_wurlitzer(Voice& v, const SampleBankRegistry& smp) {
        const bool has = add_pair(v, smp, SONE_BANK_RHODES, 1.0f, false);
        v.tail_lo = has ? 0.0f : 1.0f;
        v.tail_hi = has ? 0.08f : 1.0f;
        /* Reed spectrum: strong odd harmonics. Only sustains after the sample ends. */
        static constexpr float kReed[5] = {1.0f, 0.22f, 0.42f, 0.08f, 0.14f};
        const float t60 = static_cast<float>(clampd(4.5 * pow2_d(-(static_cast<double>(v.midi) - 48.0) / 20.0), 1.2, 6.0));
        for (int k = 1; k <= 5; ++k)
            add_mode(v, v.hz * k, t60 / (1.0f + 0.5f * (k - 1)), kReed[k - 1] * (k > 1 ? 0.4f + 0.6f * v.hard : 1.0f));
        normalize_modes(v, 0.9f);
        v.algo = kAlgoWurli;
        v.sh_drive = has ? (0.34f + 0.52f * v.vel) : (0.5f + 0.85f * v.vel);
        v.sh_bias = has ? (0.06f + 0.12f * v.vel) : (0.10f + 0.20f * v.vel);
        v.sh_dc = fast_tanh_f(v.sh_bias);
        v.sh_norm = 1.0f / (v.sh_drive * (1.0f - v.sh_dc * v.sh_dc));
        set_main_filter(v, (1900.0f + 5000.0f * v.hard) * tone_.keys_lp_scale, 0.58f);
        v.use_hp = true;
        v.trem = 0;
        const float bass_weight = 1.0f + 0.42f * clampf((56.0f - v.midi) / 20.0f, 0.0f, 1.0f);
        v.gain = (has ? 0.34f : 0.46f) * vel_curve(v.vel) * bass_weight * tone_.rhodes_gain_mul;
        v.rel_coef = t60_mul(0.16f);
    }

    void setup_mallet(Voice& v, const SampleBankRegistry& smp) {
        float r2 = 4.0f, r3 = 10.0f, t1 = 2.0f, t2 = 0.3f, t3 = 0.1f, a2 = 0.2f, a3 = 0.1f, level = 0.24f;
        float twin = 0.0f, cutoff = 6000.0f, release = 0.3f;
        const double midi = v.midi;
        const float h = v.hard;
        bool has = false;
        if (v.kind == MARIMBA) {
            r2 = 4.0f; r3 = 9.9f;
            t1 = static_cast<float>(clampd(2.0 * pow2_d(-(midi - 48.0) / 14.0), 0.45, 2.8));
            t2 = 0.18f; t3 = 0.05f;
            a2 = 0.18f * (0.3f + 0.6f * h); a3 = 0.04f * h;
            level = 0.25f; cutoff = 1500.0f + 3800.0f * h; release = 0.32f;
            set_noise(v, 0, 760.0f, 0.55f, 0.0008f, 0.012f, 0.05f * (0.3f + 0.7f * v.vel));
        } else if (v.kind == VIBRAPHONE) {
            has = add_pair(v, smp, SONE_BANK_SHIMMER, 1.0f, false);
            r2 = 4.0f; r3 = 10.0f;
            t1 = static_cast<float>(clampd(7.0 * pow2_d(-(midi - 60.0) / 18.0), 2.5, 9.0));
            t2 = 2.2f; t3 = 0.5f;
            a2 = 0.08f + 0.30f * h; a3 = 0.12f * h * h;
            twin = 0.35f; level = 0.24f; cutoff = 2500.0f + 7000.0f * h; release = 0.4f;
            v.trem = 0;
        } else if (v.kind == KALIMBA) {
            r2 = 6.27f; r3 = 17.5f;
            t1 = static_cast<float>(clampd(2.4 * pow2_d(-(midi - 60.0) / 16.0), 0.8, 3.5));
            t2 = 0.16f; t3 = 0.035f;
            a2 = 0.11f * (0.4f + 0.5f * h); a3 = 0.025f * h;
            level = 0.23f; cutoff = 1900.0f + 4000.0f * h; release = 0.38f;
            set_noise(v, 1, 2100.0f, 1.0f, 0.0005f, 0.008f, 0.04f * v.vel);
        } else { /* CELESTA */
            r2 = 4.0f; r3 = 9.5f;
            t1 = static_cast<float>(clampd(3.0 * pow2_d(-(midi - 72.0) / 20.0), 1.2, 4.5));
            t2 = 0.65f; t3 = 0.16f;
            a2 = 0.14f + 0.12f * h; a3 = 0.03f + 0.04f * h;
            twin = 0.35f; level = 0.18f; cutoff = 2400.0f + 4200.0f * h; release = 0.48f;
            set_noise(v, 0, 1300.0f, 0.6f, 0.0006f, 0.006f, 0.025f * v.vel);
        }
        v.tail_lo = has ? 0.35f : 1.0f;
        v.tail_hi = has ? 0.90f : 1.0f;
        add_mode(v, v.hz, t1, 1.0f);
        if (twin > 0.0f) add_mode(v, v.hz * static_cast<float>(pow2_d(0.8 / 1200.0)), t1 * 1.1f, twin);
        add_mode(v, v.hz * r2, t2, a2);
        add_mode(v, v.hz * r3, t3, a3);
        normalize_modes(v, 0.9f);
        set_main_filter(v, cutoff, 0.6f);
        v.gain = level * (has ? 1.0f : 1.4f) * vel_curve(v.vel);
        v.atk_inc = 1.0f / (0.0008f * sr_);
        v.rel_coef = t60_mul(release);
    }

    void setup_bass(Voice& v, const SampleBankRegistry& smp, int index, bool speaker, bool sub) {
        v.ducked = false;
        /* Mono legato: slide from the previous bass note when it still sounds. */
        float from = 0.0f;
        if (bass_voice_ >= 0 && bass_voice_ != index) {
            Voice& prev = voices_[bass_voice_];
            const bool sounding = (prev.state == kHeld || prev.state == kReleased) &&
                (prev.kind == UPRIGHT_BASS || prev.kind == SUB_BASS) && prev.level > 2e-3f;
            if (sounding) {
                from = prev.midi - v.midi;
                prev.state = kReleased;
                prev.rel_coef = t60_mul(0.09f);
            }
        }
        bass_voice_ = index;
        if (sub) {
            /* Sine + 2nd/3rd harmonics. Small speakers cannot play the fundamental,
             * so on speaker routes the harmonics carry the pitch. */
            add_mode(v, v.hz, 9.0f, speaker ? 0.62f : 1.0f);
            add_mode(v, v.hz * 2.0f, 6.0f, speaker ? 0.55f : 0.10f);
            add_mode(v, v.hz * 3.0f, 4.0f, speaker ? 0.36f : 0.04f);
            normalize_modes(v, 0.95f);
            v.gain = 0.28f * vel_curve(v.vel);
            v.atk_inc = 1.0f / (0.014f * sr_);
            v.rel_coef = t60_mul(0.16f);
        } else {
            const bool has = add_pair(v, smp, SONE_BANK_BASS, 1.0f, false);
            if (tone_.lofi_bass) {
                v.tail_lo = has ? tone_.bass_sub_blend : 1.0f;
                v.tail_hi = has ? maxf(0.45f, tone_.bass_sub_blend) : 1.0f;
                add_mode(v, v.hz, 3.8f, 1.0f);
                add_mode(v, v.hz * 2.0f, 2.2f, speaker ? 0.45f : 0.18f);
                normalize_modes(v, 0.85f);
                set_main_filter(v, tone_.bass_lp_hz + (speaker ? 400.0f : 0.0f), 0.62f);
                v.gain = (has ? 0.44f : 0.52f) * tone_.bass_gain_mul * vel_curve(v.vel);
                v.atk_inc = 1.0f / (0.005f * sr_);
                v.rel_coef = t60_mul(0.24f);
                v.body = kBodyBass;
                v.body_send = 0.24f;
            } else {
                v.tail_lo = has ? 0.05f : 1.0f;
                v.tail_hi = has ? 0.28f : 1.0f;
                static constexpr float kPluck[5] = {1.0f, 0.354f, 0.192f, 0.125f, 0.089f};
                const float t60 = static_cast<float>(clampd(3.2 * pow2_d(-(static_cast<double>(v.midi) - 36.0) / 20.0), 1.2, 4.0));
                const float upper = (0.35f + 0.65f * v.hard) * (speaker ? 1.7f : 1.0f);
                for (int k = 1; k <= 5; ++k) add_mode(v, v.hz * k, t60 / k, kPluck[k - 1] * (k > 1 ? upper : 1.0f));
                normalize_modes(v, 0.9f);
                if (!has) set_noise(v, 0, 280.0f, 0.6f, 0.001f, 0.018f, 0.12f * v.vel);
                set_main_filter(v, 1100.0f + 2800.0f * v.hard + (speaker ? 600.0f : 0.0f), 0.58f);
                v.gain = (has ? 0.44f : 0.52f) * vel_curve(v.vel);
                v.atk_inc = 1.0f / (0.002f * sr_);
                v.rel_coef = t60_mul(0.22f);
                v.body = kBodyBass;
                v.body_send = has ? 0.22f : 0.5f;
            }
        }
        if (from != 0.0f && absf(from) <= 7.01f) {
            const float seconds = 0.045f + 0.040f * absf(from) / 7.0f;     /* 45..85 ms */
            v.glide0 = static_cast<float>(pow2_d(from / 12.0));
            v.glide = v.glide0;
            v.glide_total = static_cast<uint32_t>(seconds / ctl_dt_) + 1u;
            v.glide_ticks = v.glide_total;
            v.glide_inv = 1.0f / static_cast<float>(v.glide_total);
            v.tick |= kTickGlide;
            apply_glide(v);
        }
    }

    void setup_cello(Voice& v, const SampleBankRegistry& smp) {
        v.stereo = true;
        const float spread = 0.55f;
        const bool has = add_pair(v, smp, SONE_BANK_CELLO, 1.0f, true);
        if (has) {
            /* Ensemble: one or two more players from the dominant layer, detuned and offset. */
            const SampleEntry* soft = nullptr;
            const SampleEntry* med = nullptr;
            smp.find_melodic_pair(SONE_BANK_CELLO, v.midi, soft, med);
            const SampleEntry* base = v.vel >= 0.5f ? med : soft;
            const int extra = v.vel > 0.3f ? 2 : 1;
            for (int i = 0; i < extra; ++i) {
                /* Lush chamber cello unison (+/- 3.5c max, never seasick against in-tune piano). */
                const float cents = i == 0 ? 3.0f : -3.5f;
                Layer* L = add_layer(v, base, v.midi, i == 0 ? 0.36f : 0.30f, cents, true);
                if (!L) break;
                L->pos = static_cast<double>(base->source_sample_rate) * (0.011 + 0.013 * i);
                L->gl = i == 0 ? 1.0f + spread : 1.0f - spread;
                L->gr = i == 0 ? 1.0f - spread : 1.0f + spread;
                L->vib_off = i == 0 ? 1.7f : 3.9f;
            }
            set_main_filter(v, 1600.0f + 5200.0f * v.hard, 0.58f);
            v.body_send = 0.22f;
            v.gain = 0.21f * vel_curve(v.vel) * tone_.cello_gain_mul;
        } else {
            /* Fallback: bowed saws into the body formants. */
            v.algo = kAlgoCelloSaw;
            static constexpr float kDetune[3] = {0.0f, 3.0f, -3.5f};
            for (int i = 0; i < 3; ++i) {
                v.ph[i] = rng_.next_f32();
                v.base_inc[i] = v.hz * static_cast<float>(pow2_d(kDetune[i] / 1200.0)) * inv_sr_;
                v.inc[i] = v.base_inc[i];
            }
            set_noise(v, 1, 2200.0f, 0.7f, 0.06f, 0.0f, 0.02f);            /* bow hair */
            set_main_filter(v, 800.0f + 1900.0f * v.hard + v.hz, 0.85f);
            v.body_send = 0.9f;
            v.gain = 0.13f * vel_curve(v.vel);
        }
        v.body = kBodyCello;
        /* Gentle singing vibrato: 4.4..5.4 Hz, +/- 3.5..7 cents (warm, zero wobble clash). */
        const float rate = 4.4f + 1.0f * rng_.next_f32();
        v.vib_inc = kTwoPiF * rate * ctl_dt_;
        v.vib_phase = kTwoPiF * rng_.next_f32();
        v.vib_target = (3.5f + 3.5f * v.vel) * 0.00057779f;               /* cents -> ratio */
        v.vib_wait = static_cast<uint32_t>(0.30f / ctl_dt_);
        v.vib_ramp = v.vib_target / (0.45f / ctl_dt_);
        v.tick |= kTickVib;
        v.atk_inc = 1.0f / ((0.06f + 0.14f * (1.0f - v.vel)) * sr_);
        v.rel_coef = t60_mul(0.42f);
    }

    /* Extended Karplus-Strong string: integer delay + all-pass fractional delay
     * + one-pole loss filter. The loop is filled with one period of the ideal
     * plucked-string waveform for the pluck position, so the comb of the pluck
     * position is exact. */
    void setup_string(Voice& v, const SampleBankRegistry& smp, bool harp) {
        if (!harp && add_pair(v, smp, SONE_BANK_GUITAR, 1.0f, false)) {
            /* Full real studio acoustic guitar recordings instead of 35 ms Karplus-Strong! */
            v.tail_lo = 0.0f;
            v.tail_hi = 0.0f;
            const float lp = tone_.guitar_lp_hz > 100.0f
                ? (tone_.guitar_lp_hz + 1200.0f * v.hard)
                : (2200.0f + 4600.0f * v.hard);
            set_main_filter(v, lp, 0.56f);
            const float bass_weight = 1.0f + 0.32f * clampf((54.0f - v.midi) / 18.0f, 0.0f, 1.0f);
            v.gain = 0.40f * vel_curve(v.vel) * bass_weight * tone_.guitar_gain_mul;
            v.atk_inc = 1.0f / (0.0015f * sr_);
            v.rel_coef = t60_mul(0.36f);
            v.body = kBodyGuitar;
            v.body_send = 0.24f;
            v.use_hp = true;
            return;
        }
        const int line = free_line();
        if (line < 0) { free_voice(v); return; }
        line_used_[line] = true;
        v.line = static_cast<int8_t>(line);
        v.algo = kAlgoString;
        double f0 = v.hz;
        while (sr_ / f0 > kLineLen - 8.0) f0 *= 2.0;
        while (sr_ / f0 < 6.0) f0 *= 0.5;
        const double midi = v.midi;
        const double t60 = harp ? clampd(7.5 * pow2_d(-(midi - 48.0) / 30.0), 5.0, 8.0)
                                : clampd(3.6 * pow2_d(-(midi - 45.0) / 24.0), 1.6, 4.2);
        const double t_hf = harp ? 1.2 * (0.7 + 0.6 * v.bright) : 0.55 * (0.6 + 0.8 * v.bright);
        const double w_ref = kTwoPi * 2500.0 / sr_;
        const double k = 2.0 * 6.907755 / (t_hf * f0 * w_ref * w_ref);
        const double d = k < 1e-6 ? k : ((2.0 * k + 1.0) - sqrt_d(4.0 * k + 1.0)) / (2.0 * k);
        const double g = exp_d(-6.907755 / (f0 * t60));
        const double w0 = kTwoPi * f0 / sr_;
        const double lp_delay = atan_pos(d * sin_d(w0) / (1.0 - d * cos_d(w0))) / w0;
        const double total = sr_ / f0 - lp_delay;
        uint32_t n = static_cast<uint32_t>(total - 0.25);
        if (n < 2u) n = 2u;
        const double frac = total - n;
        v.st_n = n;
        v.st_c = static_cast<float>(sin_d(0.5 * (1.0 - frac) * w0) / sin_d(0.5 * (1.0 + frac) * w0));
        v.st_d = static_cast<float>(d);
        v.st_b = static_cast<float>(g * (1.0 - d));

        /* Excitation: optional first 35 ms of the real guitar sample. */
        bool has = false;
        if (!harp) {
            const SampleEntry* soft = nullptr;
            const SampleEntry* med = nullptr;
            if (smp.find_melodic_pair(SONE_BANK_GUITAR, v.midi, soft, med)) {
                const SampleEntry* e = v.vel >= 0.5f ? med : soft;
                if (absf(static_cast<float>(e->midi_note) - v.midi) <= 9.5f) {
                    Layer* L = add_layer(v, e, v.midi, 0.45f, 0.0f, false);
                    if (L) {
                        const double window = 0.035 * e->source_sample_rate;
                        L->end = mind(L->end, window);
                        L->fade_inv = static_cast<float>(1.0 / (0.4 * window));
                        has = true;
                    }
                }
            }
        }
        v.st_inject = has ? 0.6f : 0.0f;

        /* Initial loop content: triangle (displacement) blended with its
         * derivative (bridge force), plus a little noise for the nail. */
        const float beta = harp ? 0.3333f : 0.17f + 0.08f * rng_.next_f32();
        const float edge = harp ? 0.10f + 0.25f * v.hard : 0.30f + 0.50f * v.hard;
        const float grit = harp ? 0.02f : 0.05f + 0.10f * v.hard;
        float* buf = lines_[line];
        const uint32_t count = n + 1u;
        for (uint32_t i = 0; i < count; ++i) {
            const float ph = static_cast<float>(i) / static_cast<float>(count);
            const float tri = ph < beta ? 2.0f * ph / beta - 1.0f : 1.0f - 2.0f * (ph - beta) / (1.0f - beta);
            const float pulse = ph < beta ? 2.0f * (1.0f - beta) : -2.0f * beta;
            buf[i] = (1.0f - edge) * tri + edge * pulse + grit * rng_.next_bipolar();
        }
        /* Round the corners (two circular one-pole passes), then set the level. */
        const float smooth = clampf(1.0f - static_cast<float>(exp_d(-kTwoPi * (harp ? 1500.0 + 2500.0 * v.hard : 2200.0 + 5200.0 * v.hard) / sr_)), 0.02f, 1.0f);
        for (int pass = 0; pass < 2; ++pass) {
            float y = buf[count - 1u];
            for (uint32_t i = 0; i < count; ++i) { y += smooth * (buf[i] - y); buf[i] = y; }
        }
        float mean = 0.0f;
        for (uint32_t i = 0; i < count; ++i) mean += buf[i];
        mean /= static_cast<float>(count);
        float energy = 1e-9f;
        for (uint32_t i = 0; i < count; ++i) { buf[i] -= mean; energy += buf[i] * buf[i]; }
        const float scale = (has ? 0.36f : 0.48f) / sqrt_f(energy / static_cast<float>(count));
        for (uint32_t i = 0; i < count; ++i) buf[i] *= scale;
        for (uint32_t i = count; i < kLineLen; ++i) buf[i] = 0.0f;
        /* The next n reads take buf[w - n .. w - 1]. */
        v.st_w = count;

        v.gain = (harp ? 0.24f : 0.26f) * vel_curve(v.vel);
        if (harp && tone_.pad_mode == 2) {
            set_main_filter(v, 2200.0f + 2400.0f * v.hard, 0.55f);
            v.atk_inc = 1.0f / (0.008f * sr_);
        } else {
            v.atk_inc = 1.0f / (0.0008f * sr_);
        }
        v.rel_coef = t60_mul(harp ? 1.1f : 0.32f);
        v.body = harp ? kBodyHarp : kBodyGuitar;
        v.body_send = harp ? 0.35f : 0.55f;
        v.use_hp = true;
    }

    void setup_analog(Voice& v) {
        v.algo = kAlgoAnalog;
        v.stereo = true;
        v.ph[0] = rng_.next_f32();
        v.ph[1] = rng_.next_f32();
        const double det = tone_.pad_mode == 1 ? 1.5 : (tone_.pad_mode == 2 ? 4.2 : 3.2);
        v.base_inc[0] = v.hz * static_cast<float>(pow2_d(-det / 1200.0)) * inv_sr_;
        v.base_inc[1] = v.hz * static_cast<float>(pow2_d(det / 1200.0)) * inv_sr_;
        v.inc[0] = v.base_inc[0];
        v.inc[1] = v.base_inc[1];
        const int sub = add_mode(v, v.hz * 0.5f, 0.0f, 1.0f);              /* warm sub, one octave down */
        if (sub >= 0) v.modes[sub].gain = tone_.pad_mode == 2 ? 0.52f : 0.42f;
        v.drift = 0.0f;
        set_main_filter(v, analog_cutoff(v), tone_.pad_mode == 2 ? 0.62f : 0.72f);
        v.tick |= kTickPad;
        if (tone_.pad_mode == 1) {
            v.gain = 0.14f * (0.35f + 0.65f * v.vel);
            v.atk_inc = 1.0f / (0.12f * sr_);
            v.rel_coef = t60_mul(0.42f);
        } else if (tone_.pad_mode == 2) {
            v.gain = 0.16f * (0.25f + 0.75f * v.vel);
            v.atk_inc = 1.0f / (clampf(tone_.pad_attack_sec, 0.4f, 4.0f) * sr_);
            v.rel_coef = t60_mul(clampf(tone_.pad_release_sec, 1.0f, 6.0f));
        } else {
            v.gain = 0.10f * (0.35f + 0.65f * v.vel);
            v.atk_inc = 1.0f / (0.9f * sr_);
            v.rel_coef = t60_mul(3.2f);
        }
    }
    float analog_cutoff(const Voice& v) const {
        if (tone_.pad_mode == 1) {
            return minf(tone_.pad_lp_hz, 240.0f + 480.0f * v.bright + 0.8f * v.hz);
        }
        if (tone_.pad_mode == 2) {
            return clampf(tone_.pad_lp_hz * (0.65f + 0.65f * v.bright) + 0.6f * v.hz, 220.0f, 3800.0f);
        }
        return 280.0f * static_cast<float>(pow2_d(3.3 * v.bright)) + 1.5f * v.hz;
    }

    void setup_breath(Voice& v) {
        v.algo = kAlgoBreath;
        v.stereo = true;
        const float top = minf(5200.0f, 0.40f * sr_);
        int n = static_cast<int>(top / v.hz);
        n = clampi(n, 3, 14);
        v.n_part = static_cast<uint8_t>(n);
        for (int i = 0; i < n; ++i) {
            const float cents = 2.5f * rng_.next_bipolar();
            const float hz = v.hz * (i + 1) * static_cast<float>(pow2_d(cents / 1200.0));
            set_mode(v.modes[i], hz, 0.0f, 1.0f);
            const float phase = kTwoPiF * rng_.next_f32();                  /* random phases keep the crest low */
            v.modes[i].re = cos_f(phase);
            v.modes[i].im = sin_f(phase);
            v.mode_hz[i] = hz;
            v.wander[i][0] = 0.6f * rng_.next_bipolar();
            v.wander[i][1] = 0.6f * rng_.next_bipolar();
        }
        v.morph_w = 0.5f * rng_.next_bipolar();
        breath_targets(v);
        for (int i = 0; i < n; ++i) v.modes[i].gain = v.amp_target[i];
        set_noise(v, 1, 1400.0f, 0.8f, 0.4f, 0.0f, 0.008f);                /* ultra-soft air */
        v.tick |= kTickBreath;
        if (tone_.pad_mode == 2) {
            v.gain = 0.14f * (0.25f + 0.75f * v.vel);
            v.atk_inc = 1.0f / (clampf(tone_.pad_attack_sec, 0.4f, 4.0f) * 1.15f * sr_);
            v.rel_coef = t60_mul(clampf(tone_.pad_release_sec, 1.0f, 6.0f) * 1.15f);
        } else {
            v.gain = 0.095f * (0.35f + 0.65f * v.vel);
            v.atk_inc = 1.0f / (1.2f * sr_);
            v.rel_coef = t60_mul(3.6f);
        }
    }
    /* Silky 1/f harmonic cloud (smooth warmth without narrow nasal vowel-formant reed buzz). */
    void breath_targets(Voice& v) const {
        float sum = 1e-9f;
        const float roll = 2.15f - 0.75f * v.bright;
        for (int i = 0; i < v.n_part; ++i) {
            const float h = static_cast<float>(i + 1);
            const float tilt = 1.0f / pow_f(h, roll);
            const float w = 0.35f * v.wander[i][0] + 0.45f * v.wander[i][1];
            const float lively = clampf(1.0f + 0.45f * w, 0.35f, 1.55f);
            const float a = tilt * lively;
            v.amp_target[i] = a;
            sum += a * a;
        }
        const float norm = 1.0f / sqrt_f(sum);
        for (int i = 0; i < v.n_part; ++i) v.amp_target[i] *= norm;
    }

    void setup_drum(Voice& v, const SampleBankRegistry& smp, int index, const Event& ev) {
        v.ducked = false;
        v.hold = 0xFFFFFFFFu;
        int kind = ev.drum;
        const bool brush = (ev.flags & kFlagBrush) != 0u;
        bool long_swirl = false;
        if (brush) {
            if (kind == SONE_DRUM_SNARE || kind == SONE_DRUM_RIM) kind = kDrumBrushTap;
            else if (kind == SONE_DRUM_HAT_CLOSED) kind = kDrumBrushSwirl;
            else if (kind == SONE_DRUM_HAT_OPEN) { kind = kDrumBrushSwirl; long_swirl = true; }
        }
        v.drum = static_cast<uint8_t>(kind);
        static constexpr float kLevel[kDrumKinds] = {0.55f, 0.36f, 0.28f, 0.20f, 0.18f, 0.30f, 0.12f, 0.24f};
        const float vc = vel_curve(v.vel);
        v.gain = kLevel[kind] * vc;
        v.atk_inc = 1.0f / (0.0005f * sr_);
        v.rel_coef = t60_mul(0.08f);
        if (ev.soft_hz > 40.0f && ev.soft_hz < 0.42f * sr_) set_main_filter(v, ev.soft_hz, 0.7f);

        if (kind == SONE_DRUM_KICK) duck_trig_ = maxf(duck_trig_, 0.4f + 0.6f * v.vel);
        if (kind == SONE_DRUM_HAT_CLOSED && open_hat_voice_ >= 0) {
            Voice& open = voices_[open_hat_voice_];
            if (open.state == kHeld && open.kind == DRUM_KIT && open.drum == SONE_DRUM_HAT_OPEN) {
                open.state = kReleased;
                open.rel_coef = t60_mul(0.06f);
            }
        }
        if (kind == SONE_DRUM_HAT_OPEN) open_hat_voice_ = index;

        if (kind <= SONE_DRUM_SHAKER) {
            const SampleEntry* e = smp.find_drum_round_robin(kind, v.vel, rng_, rr_last_[kind]);
            if (e) {
                Layer* L = add_layer(v, e, static_cast<float>(e->midi_note), 1.0f, -e->tune_cents + 10.0f * rng_.next_bipolar(), false);
                if (L) {
                    /* Keep the recorded level, only tame a sample that is hotter than full scale. */
                    L->gain = e->peak > 1.0f ? 1.0f / e->peak : 1.0f;
                    L->fade_inv = 1.0f / maxf(8.0f, 0.02f * e->source_sample_rate);
                    static constexpr float kSampleLevel[6] = {0.54f, 0.34f, 0.28f, 0.15f, 0.13f, 0.13f};
                    if (tone_.custom_drums) {
                        v.gain = tone_.drum_gain[kind] * vc;
                        if (kind == SONE_DRUM_KICK) {
                            v.send = 0.02f;
                            if (tone_.kick_sub_thump) {
                                v.tail_lo = 0.26f;
                                v.tail_hi = 0.26f;
                                add_mode(v, 106.0f, 0.26f, 0.72f);
                                v.tick |= kTickDrum;
                            }
                        } else if (kind == SONE_DRUM_SNARE || kind == SONE_DRUM_RIM) {
                            v.send = 0.22f;
                        } else {
                            v.send = 0.10f;
                        }
                    } else {
                        v.gain = kSampleLevel[kind] * vc;
                    }
                    return;
                }
            }
        }
        /* Real studio soft-snare sample for brush taps: authentic coated head + shell body! */
        if (kind == kDrumBrushTap) {
            const SampleEntry* e = smp.find_drum_round_robin(SONE_DRUM_SNARE, 0.15f, rng_, rr_last_[SONE_DRUM_SNARE]);
            if (e) {
                Layer* L = add_layer(v, e, static_cast<float>(e->midi_note), 1.0f, -e->tune_cents + 28.0f * rng_.next_bipolar(), false);
                if (L) {
                    L->gain = e->peak > 1.0f ? 1.0f / e->peak : 1.0f;
                    L->fade_inv = 1.0f / maxf(8.0f, 0.03f * e->source_sample_rate);
                    set_main_filter(v, 2200.0f + 1800.0f * v.vel, 0.55f);
                    v.atk_inc = 1.0f / (0.0028f * sr_); /* softer brush-bristle contact */
                    v.gain = 0.24f * vc;
                    return;
                }
            }
        }
        /* Synthesized fallbacks and warm coated-head brush swirl. */
        switch (kind) {
            case SONE_DRUM_KICK:
                /* Velvet kick: 110 -> 48 Hz in 60 ms, sine start (no click), soft beater. */
                add_mode(v, 110.0f, 0.42f, 1.0f);
                set_noise(v, 0, 1800.0f, 0.6f, 0.0003f, 0.006f, 0.10f);
                v.tick |= kTickDrum;
                break;
            case SONE_DRUM_SNARE:
                add_mode(v, 185.0f, 0.14f, 0.60f);
                add_mode(v, 330.0f, 0.09f, 0.35f);
                set_noise(v, 1, 2600.0f, 0.7f, 0.0005f, 0.16f, 0.55f);
                break;
            case SONE_DRUM_RIM:
                add_mode(v, 830.0f, 0.05f, 0.7f);
                add_mode(v, 1760.0f, 0.035f, 0.5f);
                set_noise(v, 2, 3000.0f, 0.7f, 0.0003f, 0.004f, 0.3f);
                break;
            case SONE_DRUM_HAT_CLOSED:
                set_noise(v, 2, 7500.0f, 1.2f, 0.0004f, 0.05f, 1.0f);
                break;
            case SONE_DRUM_HAT_OPEN:
                set_noise(v, 2, 7000.0f, 1.2f, 0.0006f, 0.40f, 1.0f);
                break;
            case SONE_DRUM_SHAKER:
                /* Granular shaker: a swell of small noise grains. */
                set_noise(v, 1, 5600.0f, 1.0f, 0.022f, 0.06f, 1.0f);
                v.nb_mod = 0.3f;
                v.tick |= kTickDrum;
                break;
            case kDrumBrushSwirl: {
                /* Warm coated-snare brush sweep: pink-tilted low-passed bristle friction
                 * (1.3..2.1 kHz, zero thin 3.4 kHz fizz) + gentle 195 Hz snare shell warmth. */
                add_mode(v, 195.0f + 18.0f * rng_.next_bipolar(), 0.09f, 0.12f);
                set_noise(v, 0, 1450.0f + 550.0f * rng_.next_f32(), 0.52f, 0.11f, 0.0f, 1.0f);
                v.stir_phase = kTwoPiF * rng_.next_f32();
                v.stir_inc = kTwoPiF * (1.2f + 1.1f * rng_.next_f32()) * ctl_dt_;
                v.atk_inc = 1.0f / ((long_swirl ? 0.14f : 0.09f) * sr_);
                v.hold = static_cast<uint32_t>((long_swirl ? 0.85f : 0.38f) * sr_);
                v.rel_coef = t60_mul(long_swirl ? 0.65f : 0.42f);
                v.tick |= kTickDrum;
                break;
            }
            default: /* kDrumBrushTap fallback */
                add_mode(v, 185.0f + 12.0f * rng_.next_bipolar(), 0.09f, 0.42f);
                set_noise(v, 0, 1900.0f + 400.0f * rng_.next_f32(), 0.55f, 0.0015f, 0.08f, 0.65f);
                break;
        }
    }

    /* ------------------------------------------------------------ control rate */
    void apply_glide(Voice& v) const {
        for (int i = 0; i < v.n_layers; ++i) v.lay[i].step = v.lay[i].inc * v.glide;
        for (int i = 0; i < v.n_modes; ++i) retune_mode(v.modes[i], v.mode_hz[i] * v.glide);
    }

    void control_tick(const SampleBankRegistry& smp) {
        const bool slow = (++slow_count_ >= kSlowDiv);
        if (slow) slow_count_ = 0;
        for (int i = 0; i < kVoices; ++i) {
            Voice& v = voices_[i];
            if (v.state == kOff) continue;
            if (v.tick) tick_voice(v, slow);
            if (!slow) continue;
            /* Drop finished partials and stop voices that have decayed. */
            if (v.algo != kAlgoBreath) {
                while (v.n_modes > 1 && absf(v.modes[v.n_modes - 1].re) + absf(v.modes[v.n_modes - 1].im) < 1e-6f) --v.n_modes;
                for (int k = 0; k < v.n_modes; ++k) {
                    Mode& m = v.modes[k];
                    if (absf(m.re) + absf(m.im) < 1e-18f) m.re = m.im = 0.0f;
                }
            }
            if (!v.is_pad && v.age > static_cast<uint32_t>(0.06f * sr_) && v.level < 2e-5f) free_voice(v);
        }
        if (slow) {
            renorm(trem_.re, trem_.im);
            renorm(motor_.re, motor_.im);
            for (int k = 0; k < kSympStrings; ++k) {
                Mode& m = symp_[k];
                if (absf(m.re) + absf(m.im) < 1e-18f) m.re = m.im = 0.0f;
            }
            for (int s = 0; s < kPadSlots; ++s) update_pad_slot(smp, s);
        }
    }

    void tick_voice(Voice& v, bool slow) {
        if (v.tick & kTickGlide) {
            if (v.glide_ticks > 0u) {
                --v.glide_ticks;
                v.glide = 1.0f + (v.glide0 - 1.0f) * static_cast<float>(v.glide_ticks) * v.glide_inv;
                apply_glide(v);
            } else {
                v.tick &= static_cast<uint8_t>(~kTickGlide);
            }
        }
        if (v.tick & kTickVib) {
            if (v.vib_wait > 0u) --v.vib_wait;
            else if (v.vib_depth < v.vib_target) v.vib_depth += v.vib_ramp;
            v.vib_phase += v.vib_inc;
            if (v.vib_phase > kTwoPiF) v.vib_phase -= kTwoPiF;
            if (v.algo == kAlgoCelloSaw) {
                static constexpr float kOff3[3] = {0.0f, 1.7f, 3.9f};
                for (int i = 0; i < 3; ++i) v.inc[i] = v.base_inc[i] * (1.0f + v.vib_depth * sin_f(v.vib_phase * (1.0f - 0.04f * i) + kOff3[i]));
            } else {
                for (int i = 0; i < v.n_layers; ++i) {
                    Layer& L = v.lay[i];
                    L.step = L.inc * (1.0 + static_cast<double>(v.vib_depth * sin_f(v.vib_phase + L.vib_off)));
                }
            }
        }
        if ((v.tick & kTickPad) && slow) {
            /* Gentle Ornstein-Uhlenbeck pitch warmth: sigma = 1.5 cents, tau = 14 s. */
            const float a = slow_dt_ / 14.0f;
            v.drift += -v.drift * a + 1.5f * sqrt_f(2.0f * a) * rng_.next_gauss();
            const float ratio = 1.0f + v.drift * 0.00057779f;
            v.inc[0] = v.base_inc[0] * ratio;
            v.inc[1] = v.base_inc[1] * (2.0f - ratio);        /* the second oscillator drifts the other way */
            v.cutoff += (v.cutoff_target - v.cutoff) * minf(1.0f, slow_dt_ / 0.5f);
            v.filt.set(v.cutoff, 0.78f, sr_);
            v.filt2.g = v.filt.g; v.filt2.k = v.filt.k;
            v.filt2.a1 = v.filt.a1; v.filt2.a2 = v.filt.a2; v.filt2.a3 = v.filt.a3;
            if (v.n_modes > 0) renorm(v.modes[0].re, v.modes[0].im);
        }
        if (v.tick & kTickBreath) {
            const float c = minf(1.0f, ctl_dt_ / 0.12f);
            for (int i = 0; i < v.n_part; ++i) v.modes[i].gain += (v.amp_target[i] - v.modes[i].gain) * c;
            v.nb_mod += (v.nb_mod_target - v.nb_mod) * c;
            if (slow) {
                /* Two time scales per partial (about 1.3 s and 7 s) approximate a 1/f wander. */
                const float a0 = slow_dt_ / 1.3f, a1 = slow_dt_ / 7.0f;
                const float s0 = 0.55f * sqrt_f(2.0f * a0) * 1.7320508f, s1 = 0.55f * sqrt_f(2.0f * a1) * 1.7320508f;
                for (int i = 0; i < v.n_part; ++i) {
                    v.wander[i][0] += -v.wander[i][0] * a0 + s0 * lcg(v);
                    v.wander[i][1] += -v.wander[i][1] * a1 + s1 * lcg(v);
                    renorm(v.modes[i].re, v.modes[i].im);
                }
                const float am = slow_dt_ / 9.0f;
                v.morph_w += -v.morph_w * am + 0.6f * sqrt_f(2.0f * am) * 1.7320508f * lcg(v);
                v.mist_w += -v.mist_w * a0 + s0 * lcg(v);
                v.nb_mod_target = clampf(0.6f + 0.5f * v.mist_w, 0.15f, 1.3f);
                breath_targets(v);
            }
        }
        if (v.tick & kTickDrum) {
            if (v.drum == SONE_DRUM_KICK) {
                const float t = static_cast<float>(v.age) * inv_sr_;
                if (t < 0.06f) {
                    const float hz = 48.0f * static_cast<float>(pow2_d(1.19632 * (1.0 - t / 0.06)));   /* log2(110/48) */
                    if (v.n_modes > 0) retune_mode(v.modes[0], hz);
                } else {
                    if (v.n_modes > 0) retune_mode(v.modes[0], 48.0f);
                    v.tick &= static_cast<uint8_t>(~kTickDrum);
                }
            } else if (v.drum == SONE_DRUM_SHAKER) {
                if (++v.grain_count >= 4u) {
                    v.grain_count = 0;
                    v.nb_mod_target = 0.15f + 0.85f * absf(lcg(v));
                }
                v.nb_mod += (v.nb_mod_target - v.nb_mod) * 0.5f;
            } else if (v.drum == kDrumBrushSwirl) {
                v.stir_phase += v.stir_inc;
                if (v.stir_phase > kTwoPiF) v.stir_phase -= kTwoPiF;
                const float s = sin_f(v.stir_phase);
                const float s2 = sin_f(0.618f * v.stir_phase + 1.3f);
                v.nb_mod = clampf(0.58f + 0.26f * s + 0.16f * s2, 0.20f, 1.0f);
                if (slow) v.nfilt.set(1650.0f * (1.0f + 0.24f * s2), 0.52f, sr_);
            }
        }
    }

    void update_pad_slot(const SampleBankRegistry& smp, int slot) {
        (void)smp;
        PadTarget& p = pads_[slot];
        Voice& v = voices_[kPoolVoices + slot];
        const uint8_t kind = static_cast<uint8_t>(p.breath ? BREATH_PAD : ANALOG_POLY_PAD);
        if (v.state == kOff) {
            if (p.gain <= 1e-4f) return;
            start_pad(v, kind, p);
            return;
        }
        const bool retune = absf(v.midi - p.midi) > 0.01f || v.kind != kind;
        if (retune) {
            if (v.pad_gain < 0.02f) {
                /* Exhaled: change pitch or style now. The gain is near zero, so it cannot click. */
                const float keep = v.pad_gain;
                start_pad(v, kind, p);
                v.pad_gain = keep;
            } else {
                v.pad_hold = true;          /* exhale first */
            }
        } else {
            v.pad_hold = false;
        }
        v.bright = p.bright;
        if (v.algo == kAlgoAnalog) v.cutoff_target = clampf(analog_cutoff(v), 80.0f, 0.42f * sr_);
        v.pad_target = v.pad_hold ? 0.0f : p.gain;
        v.pad_coef = 1.0f - static_cast<float>(exp_d(-1.0 / ((v.pad_hold ? 0.30 : 0.12) * sr_)));
        if (p.gain <= 1e-4f && v.pad_gain < 1e-4f) free_voice(v);
    }
    void start_pad(Voice& v, uint8_t kind, const PadTarget& p) {
        if (v.state != kOff) free_voice(v);
        mem_zero(&v, sizeof(Voice));
        v.line = -1;
        v.body = kNoBody;
        v.state = kHeld;
        ++active_;
        v.kind = kind;
        v.is_pad = true;
        v.midi = p.midi;
        v.hz = midi_to_hz(p.midi);
        v.vel = 1.0f;
        v.bright = p.bright;
        v.hard = 0.5f;
        /* Fixed stereo positions keep the four voices apart. */
        const int slot = static_cast<int>(&v - &voices_[kPoolVoices]);
        static constexpr float kPan[kPadSlots] = {-0.12f, 0.38f, -0.42f, 0.16f};
        const float angle = (kPan[slot & 3] + 1.0f) * 0.25f * kPiF;
        v.gl = cos_f(angle);
        v.gr = sin_f(angle);
        v.send = 0.55f;
        v.hold = 0xFFFFFFFFu;
        v.steal = 1.0f;
        v.ducked = true;
        v.glide = 1.0f;
        v.tail_lo = v.tail_hi = 1.0f;
        v.nb_mod = 1.0f;
        v.noise = static_cast<uint32_t>(rng_.next_u64()) | 1u;
        v.env = 1.0f;
        if (kind == BREATH_PAD) setup_breath(v); else setup_analog(v);
        v.gain = kind == BREATH_PAD ? 0.085f : 0.10f;
        v.pad_gain = 0.0f;
        v.pad_target = p.gain;
        v.pad_coef = 1.0f - static_cast<float>(exp_d(-1.0 / (0.12 * sr_)));
        v.level = 1e-3f;
    }

    /* --------------------------------------------------------------- per sample */
    static float lcg(Voice& v) {
        v.noise = v.noise * 1664525u + 1013904223u;
        return static_cast<float>(static_cast<int32_t>(v.noise)) * 4.656613e-10f;
    }

    void render(Voice& v, const SampleBankRegistry& smp) {
        float xl = 0.0f, xr = 0.0f;
        float presence = 0.0f;        /* 1 while the first sample layer plays, 0 after its end fade */

        if (v.n_layers > 0) {
            int alive = 0;
            for (int i = 0; i < v.n_layers; ++i) {
                Layer& L = v.lay[i];
                if (!L.on) continue;
                float sl = sample_hermite(L.pcm, L.len, L.pos);
                float sr_s = L.pcm_r ? sample_hermite(L.pcm_r, L.len, L.pos) : sl;
                float g = L.gain;
                if (L.loop_len > 0.0) {
                    /* Pitch-synchronous sustain loop with a correlation-aware crossfade. */
                    const double to_seam = L.loop_end - L.pos;
                    if (to_seam < static_cast<double>(L.xfade)) {
                        const float b = clampf(1.0f - static_cast<float>(to_seam) * L.xfade_inv, 0.0f, 1.0f);
                        const float a = 1.0f - b;
                        const float norm = 1.0f / sqrt_f(a * a + b * b + 2.0f * L.rho * a * b);
                        const float early_l = sample_hermite(L.pcm, L.len, L.pos - L.loop_len);
                        sl = (a * sl + b * early_l) * norm;
                        if (L.pcm_r) {
                            const float early_r = sample_hermite(L.pcm_r, L.len, L.pos - L.loop_len);
                            sr_s = (a * sr_s + b * early_r) * norm;
                        } else {
                            sr_s = sl;
                        }
                    }
                    L.pos += L.step;
                    if (L.pos >= L.loop_end) L.pos -= L.loop_len;
                    if (i == 0) presence = 1.0f;
                    ++alive;
                } else {
                    const float left = clampf(static_cast<float>(L.end - L.pos) * L.fade_inv, 0.0f, 1.0f);
                    g *= left;
                    if (i == 0) presence = left;
                    L.pos += L.step;
                    if (L.pos >= L.end) L.on = false; else ++alive;
                }
                xl += sl * g * L.gl;
                xr += sr_s * g * L.gr;
            }
            if (alive == 0) v.n_layers = 0;
        }

        float modal = 0.0f;
        if (v.n_modes > 0) {
            Mode* md = v.modes;
            const int n = v.n_modes;
            for (int i = 0; i < n; ++i) {
                const float re = md[i].re * md[i].cr - md[i].im * md[i].ci;
                const float im = md[i].re * md[i].ci + md[i].im * md[i].cr;
                md[i].re = re;
                md[i].im = im;
                modal += im * md[i].gain;
            }
            /* The modeled tail is quiet under the sample and takes over as the sample ends. */
            modal *= v.tail_hi - (v.tail_hi - v.tail_lo) * presence;
        }

        switch (v.algo) {
            case kAlgoRhodes: {
                const float tl = (xl + modal) * v.sh_drive + v.sh_bias;
                xl = (tl / (1.0f + tl * tl) - v.sh_dc) * v.sh_norm;
                if (v.stereo) {
                    const float tr = (xr + modal) * v.sh_drive + v.sh_bias;
                    xr = (tr / (1.0f + tr * tr) - v.sh_dc) * v.sh_norm;
                }
                break;
            }
            case kAlgoWurli: {
                const float tl = (xl + modal) * v.sh_drive + v.sh_bias;
                xl = (fast_tanh_f(tl) - v.sh_dc) * v.sh_norm;
                if (v.stereo) {
                    const float tr = (xr + modal) * v.sh_drive + v.sh_bias;
                    xr = (fast_tanh_f(tr) - v.sh_dc) * v.sh_norm;
                }
                break;
            }
            case kAlgoString: {
                float* buf = lines_[v.line];
                const uint32_t w = v.st_w;
                const float out = buf[(w - v.st_n) & kLineMask];
                const float ap = v.st_c * (out - v.st_ap_y) + v.st_ap_x;
                v.st_ap_x = out;
                v.st_ap_y = ap;
                v.st_lp = flush_denormal(ap * v.st_b + v.st_lp * v.st_d);
                buf[w & kLineMask] = v.st_lp + xl * v.st_inject;
                v.st_w = w + 1u;
                xl += ap;
                break;
            }
            case kAlgoAnalog: {
                float p0 = v.ph[0] + v.inc[0];
                if (p0 >= 1.0f) p0 -= 1.0f;
                float p1 = v.ph[1] + v.inc[1];
                if (p1 >= 1.0f) p1 -= 1.0f;
                v.ph[0] = p0;
                v.ph[1] = p1;
                const float s0 = 2.0f * p0 - 1.0f - blep(p0, v.inc[0]);
                const float s1 = 2.0f * p1 - 1.0f - blep(p1, v.inc[1]);
                xl += 0.60f * s0 + 0.24f * s1 + modal;
                xr += 0.24f * s0 + 0.60f * s1 + modal;
                break;
            }
            case kAlgoBreath: {
                float odd = 0.0f, even = 0.0f;
                Mode* md = v.modes;
                const int n = v.n_part;
                for (int i = 0; i < n; ++i) {
                    const float re = md[i].re * md[i].cr - md[i].im * md[i].ci;
                    const float im = md[i].re * md[i].ci + md[i].im * md[i].cr;
                    md[i].re = re;
                    md[i].im = im;
                    if (i & 1) even += im * md[i].gain; else odd += im * md[i].gain;
                }
                xl += 0.80f * odd + 0.42f * even;
                xr += 0.42f * odd + 0.80f * even;
                break;
            }
            case kAlgoCelloSaw: {
                float s[3];
                for (int i = 0; i < 3; ++i) {
                    float p = v.ph[i] + v.inc[i];
                    if (p >= 1.0f) p -= 1.0f;
                    v.ph[i] = p;
                    s[i] = 2.0f * p - 1.0f - blep(p, v.inc[i]);
                }
                xl += 0.55f * s[0] + 0.45f * s[1] + 0.10f * s[2];
                xr += 0.55f * s[0] + 0.10f * s[1] + 0.45f * s[2];
                break;
            }
            default:
                xl += modal;
                if (v.stereo) xr += modal;
                break;
        }

        if (v.nb_gain != 0.0f) {
            float n = lcg(v);
            if (v.kind == DRUM_KIT && (v.drum == kDrumBrushSwirl || v.drum == kDrumBrushTap)) {
                /* Warm pink-tilted coated-skin brush friction instead of harsh raw white noise */
                v.nb_pink = flush_denormal(0.72f * v.nb_pink + 0.28f * n);
                n = v.nb_pink * 1.45f;
            }
            n = v.nb_mode == 0 ? v.nfilt.process_lp(n) : (v.nb_mode == 1 ? v.nfilt.process_bp(n) : v.nfilt.process_hp(n));
            float e = v.nb_env;
            if (v.nb_up) {
                e += v.nb_atk;
                if (e >= 1.0f) { e = 1.0f; v.nb_up = false; }
            } else {
                e *= v.nb_decay;
                if (e < 1e-5f) v.nb_gain = 0.0f;
            }
            v.nb_env = e;
            n *= e * v.nb_gain * v.nb_mod;
            xl += n;
            if (v.stereo) xr += n;
        }

        if (v.use_hp) {
            const float y = xl - v.hp_x + hp_r_ * v.hp_y;
            v.hp_x = xl;
            v.hp_y = flush_denormal(y);
            xl = y;
            if (v.stereo) {
                const float y2 = xr - v.hp_x2 + hp_r_ * v.hp_y2;
                v.hp_x2 = xr;
                v.hp_y2 = flush_denormal(y2);
                xr = y2;
            }
        }
        if (v.use_filt) {
            xl = v.filt.process_lp(xl);
            if (v.stereo) xr = v.filt2.process_lp(xr);
        }

        /* Envelope and lifecycle. */
        float amp;
        ++v.age;
        if (v.is_pad) {
            v.pad_gain += (v.pad_target - v.pad_gain) * v.pad_coef;
            amp = v.pad_gain * v.gain;
        } else {
            if (v.state == kHeld) {
                if (v.env < 1.0f) { v.env += v.atk_inc; if (v.env > 1.0f) v.env = 1.0f; }
                if (v.age >= v.hold) {
                    if (v.kind == FELT_PIANO && pedal_down_) v.pedal_hold = true;
                    else v.state = kReleased;
                }
            } else if (v.state == kReleased) {
                v.env *= v.rel_coef;
                if (v.env < 1e-4f) { free_voice(v); return; }
            } else { /* kSteal: 5 ms fade, then the pending note takes this slot */
                v.steal -= steal_dec_;
                if (v.steal <= 0.0f) {
                    const bool pending = v.has_pending;
                    const Event ev = v.pending;
                    const int index = static_cast<int>(&v - voices_);
                    free_voice(v);
                    if (pending) start_voice(smp, v, index, ev);
                    return;
                }
            }
            amp = v.env * v.gain * v.steal;
        }

        float out_l, out_r;
        if (v.stereo) {
            out_l = xl * amp * v.gl * 1.41421356f;
            out_r = xr * amp * v.gr * 1.41421356f;
        } else {
            const float m = xl * amp;
            out_l = m * v.gl;
            out_r = m * v.gr;
        }
        if (v.trem == 1) {            /* stereo suitcase tremolo */
            const float d = 0.30f * trem_.im;
            out_l *= 1.0f + d;
            out_r *= 1.0f - d;
        } else if (v.trem == 2) {     /* gentle amplitude tremolo */
            const float d = 1.0f + 0.09f * motor_.im;
            out_l *= d;
            out_r *= d;
        }

        const float a = maxf(absf(out_l), absf(out_r));
        v.level = a > v.level ? a : v.level * level_decay_;

        if (v.ducked) { acc_kl_ += out_l; acc_kr_ += out_r; }
        else { acc_rl_ += out_l; acc_rr_ += out_r; }
        acc_wl_ += out_l * v.send;
        acc_wr_ += out_r * v.send;
        if (v.body != kNoBody) {
            Body& body = bodies_[v.body];
            body.in_l += out_l * v.body_send;
            body.in_r += out_r * v.body_send;
            body.active = body_tail_;
        }
        if (v.symp) {
            acc_symp_ += 0.5f * (out_l + out_r);
            symp_active_ = symp_tail_;
        }
    }

    /* -------------------------------------------------------------------- buses */
    void init_bodies() {
        body_tail_ = static_cast<uint32_t>(1.5f * sr_);
        symp_tail_ = static_cast<uint32_t>(8.0f * sr_);
        struct Spec { float hz, q, g; };
        static constexpr Spec kSpec[kBodyCount][4] = {
            {{98.0f, 1.35f, 0.52f}, {192.0f, 1.55f, 0.36f}, {340.0f, 1.80f, 0.20f}, {0.0f, 1.0f, 0.0f}},      /* grand piano soundboard */
            {{104.0f, 4.0f, 0.55f}, {185.0f, 4.5f, 0.55f}, {520.0f, 3.5f, 0.35f}, {2100.0f, 2.2f, 0.25f}},   /* cello */
            {{105.0f, 4.5f, 0.55f}, {205.0f, 4.5f, 0.40f}, {395.0f, 4.0f, 0.25f}, {0.0f, 1.0f, 0.0f}},        /* guitar */
            {{140.0f, 3.5f, 0.45f}, {260.0f, 3.5f, 0.35f}, {520.0f, 3.5f, 0.22f}, {0.0f, 1.0f, 0.0f}},        /* harp */
            {{78.0f, 2.2f, 0.52f}, {142.0f, 2.5f, 0.40f}, {250.0f, 2.8f, 0.24f}, {0.0f, 1.0f, 0.0f}},         /* double bass */
        };
        for (int b = 0; b < kBodyCount; ++b) {
            Body& body = bodies_[b];
            body.n = 0;
            body.in_l = body.in_r = 0.0f;
            body.active = 0;
            for (int k = 0; k < 4; ++k) {
                body.bp[k].set_identity();
                body.bp[k].reset_state();
                body.g[k] = 0.0f;
                if (kSpec[b][k].hz <= 0.0f) continue;
                body.bp[body.n].set_bandpass(kSpec[b][k].hz, kSpec[b][k].q, sr_);
                body.g[body.n] = kSpec[b][k].g;
                ++body.n;
            }
        }
    }

    /* 14 strings on the root, fifth and ninth across four octaves. These are
     * neutral in every mode, so the resonance never adds a wrong third. */
    void tune_sympathetic() {
        static constexpr int kOffsets[kSympStrings] = {0, 7, 12, 14, 19, 24, 26, 31, 36, 38, 43, 48, 50, 55};
        float base = symp_root_;
        while (base >= 36.0f) base -= 12.0f;
        while (base < 24.0f) base += 12.0f;
        for (int k = 0; k < kSympStrings; ++k) {
            const float midi = base + static_cast<float>(kOffsets[k]);
            const double hz = midi_to_hz_d(midi);
            const double t60 = pedal_down_ ? clampd(4.2 - 0.045 * kOffsets[k], 1.6, 4.2) : 0.25;
            const double r = exp_d(-6.907755 / (t60 * sr_));
            const double w = kTwoPi * hz / sr_;
            Mode& m = symp_[k];
            m.cr = static_cast<float>(r * cos_d(w));
            m.ci = static_cast<float>(r * sin_d(w));
            /* A sustained partial exactly on the string reaches 4x the feed level. */
            m.gain = static_cast<float>((1.0 - exp_d(-6.907755 / (clampd(4.2 - 0.045 * kOffsets[k], 1.6, 4.2) * sr_))) * 4.0);
        }
    }

    /* Transient controller: 2 ms look-ahead, soft knee, at most 6 dB of reduction.
     * Detector 1 holds the peak against the 200 ms level (crest <= 16 dB).
     * Detector 2 holds the 25 ms level against the 200 ms level (rise <= 6 dB). */
    void tame(float& l, float& r, float& wl, float& wr) {
        const float peak = maxf(absf(l), absf(r));
        tame_peak_ = peak > tame_peak_ ? peak : tame_peak_ * tame_peak_rel_;
        const float power = 0.5f * (l * l + r * r);
        tame_slow_ += (power - tame_slow_) * tame_slow_c_;
        tame_mid_ += (power - tame_mid_) * tame_mid_c_;
        const float reference = sqrt_f(maxf(tame_slow_, 1.44e-4f));      /* floor: -38 dBFS */
        const float crest_limit = tone_.relax_tame ? 9.5f : 6.31f;
        const float rise_limit = tone_.relax_tame ? 3.2f : 2.0f;
        const float crest = tame_peak_ / (reference * crest_limit);
        const float rise = sqrt_f(tame_mid_) / (reference * rise_limit);
        const float over = maxf(crest, rise) - 0.85f;
        float target = 1.0f;
        if (over > 0.0f) target = maxf(0.5f, 1.0f / sqrt_f(1.0f + over));
        tame_gain_ += (target - tame_gain_) * (target < tame_gain_ ? tame_att_c_ : tame_rel_c_);

        const uint32_t w = tame_w_ & (kTameLen - 1u);
        const uint32_t rd = (tame_w_ - tame_delay_) & (kTameLen - 1u);
        tame_buf_[0][w] = l;
        tame_buf_[1][w] = r;
        tame_buf_[2][w] = wl;
        tame_buf_[3][w] = wr;
        ++tame_w_;
        l = tame_buf_[0][rd] * tame_gain_;
        r = tame_buf_[1][rd] * tame_gain_;
        wl = tame_buf_[2][rd] * tame_gain_;
        wr = tame_buf_[3][rd] * tame_gain_;
    }

    /* A non-finite sample stops every voice and clears every filter state. */
    void panic() {
        for (int i = 0; i < kVoices; ++i) free_voice(voices_[i]);
        active_ = 0;
        for (int b = 0; b < kBodyCount; ++b) {
            bodies_[b].in_l = bodies_[b].in_r = 0.0f;
            for (int k = 0; k < 4; ++k) bodies_[b].bp[k].reset_state();
        }
        for (int k = 0; k < kSympStrings; ++k) symp_[k].re = symp_[k].im = 0.0f;
        mem_zero(tame_buf_, sizeof(tame_buf_));
        tame_peak_ = tame_slow_ = tame_mid_ = 0.0f;
        tame_gain_ = 1.0f;
        duck_trig_ = duck_env_ = 0.0f;
        ++fault_count_;
    }

public:
    uint32_t fault_count() const { return fault_count_; }

private:
    /* -------------------------------------------------------------------- state */
    float sr_, inv_sr_, ctl_dt_, slow_dt_, steal_dec_, level_decay_, hp_r_;
    uint32_t ctl_n_, ctl_count_, slow_count_;
    uint64_t now_, next_due_;
    Rng rng_;
    int active_;
    int n_events_;
    uint32_t smp_gen_;
    uint32_t fault_count_;
    int rr_last_[kDrumKinds];
    int bass_voice_, open_hat_voice_;
    bool pedal_down_;
    float pedal_amt_, pedal_coef_, symp_root_;
    uint32_t symp_active_, symp_tail_, body_tail_;
    float duck_trig_, duck_env_, duck_att_, duck_rel_;
    Rotor trem_, motor_;
    float acc_kl_, acc_kr_, acc_rl_, acc_rr_, acc_wl_, acc_wr_, acc_symp_;
    uint32_t tame_w_, tame_delay_;
    float tame_peak_, tame_slow_, tame_mid_, tame_gain_;
    float tame_peak_rel_, tame_slow_c_, tame_mid_c_, tame_att_c_, tame_rel_c_;
    InstrumentTone tone_;
    PadTarget pads_[kPadSlots];
    Mode symp_[kSympStrings];
    Body bodies_[kBodyCount];
    Event events_[kMaxEvents];
    bool line_used_[kLines];
    Voice voices_[kVoices];
    float tame_buf_[4][kTameLen];
    float lines_[kLines][kLineLen];
};

static_assert(sizeof(InstrumentEngine) < 512 * 1024, "InstrumentEngine must stay under 512 KiB");

} // namespace sone
