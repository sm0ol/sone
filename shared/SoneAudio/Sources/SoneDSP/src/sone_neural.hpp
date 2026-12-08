#pragma once
#include "../include/sone_dsp.h"
#include "sone_biquad.hpp"

namespace sone {

class NeuralDspRack {
    struct Split {
        StereoBiquad lp[2], hp[2];
        void init(double hz, double sr) {
            for (auto &f : lp)
                f.set_lowpass(hz, kInvSqrt2, sr);
            for (auto &f : hp)
                f.set_highpass(hz, kInvSqrt2, sr);
        }
        void process(float &lo_l, float &lo_r, float &hi_l, float &hi_r) {
            hi_l = lo_l;
            hi_r = lo_r;
            for (auto &f : lp)
                f.process(lo_l, lo_r);
            for (auto &f : hp)
                f.process(hi_l, hi_r);
        }
    } lower, upper;
    StereoBiquad match;
    SmoothedParam index, hz, spatial, wet;
    CyclePhase am, pan_a, pan_b;
    double sr = 48000, age = 0;
    float last_age = -1, base_index = 0, base_rate = 10;
    unsigned until_update = 0;

    void evolve() {
        double wave = .6 * sin_d(age * .037) + .4 * cos_d(age * .021);
        index.set_target(static_cast<float>(mind(.24, base_index * (.96 + .10 * wave))));
        // Keep micro-drift whisper-tight (+/- 0.08 Hz max) so ASSR neural entrainment stays sharply locked
        hz.set_target(static_cast<float>(
            clampd(base_rate + mind(.08, .006 * base_rate) * sin_d(age * .053), 1, 40)));
    }

public:
    void init(float rate, uint64_t = 1) {
        *this = {};
        sr = audio_rate(rate);
        lower.init(1200, sr);
        upper.init(5500, sr);
        match.set_allpass(5500, kInvSqrt2, sr);
        hz.reset(10);
        hz.set_time_constant(.055f, sr);
        index.set_time_constant(.055f, sr);
        spatial.set_time_constant(.08f, sr);
        wet.set_time_constant(.025f, sr);
    }
    void configure(const SoneEngineConfig &c, float rhythm_locked_hz = 0.0f) {
        float stamp = clampf(sanitize_f32(c.session_age_sec), 0, 1e9f);
        if (stamp != last_age) {
            age = stamp;
            last_age = stamp;
        }
        float rate = c.arc_neural_override_hz > 0
            ? c.arc_neural_override_hz
            : (c.neural_rhythm_lock && rhythm_locked_hz > 0.5f ? rhythm_locked_hz : c.neural_mod_rate_hz);
        base_rate = clampf(sanitize_f32(rate, 10), 1, 40);
        // Gentle rate-tapered depth cap (0.24 up to 18 Hz -> 0.18 at 40 Hz) to prevent high-rate roughness
        float rate_taper = 1.0f - 0.25f * clampf((base_rate - 18.0f) / 22.0f, 0.0f, 1.0f);
        base_index = 0.24f * rate_taper * pow_f(unit_param(c.neural_depth), 1.25f);
        spatial.set_target(c.neural_spatial_motion && base_index > 0 ? 1 : 0);
        wet.set_target(c.neural_enabled && !c.neural_bypass ? 1 : 0);
        evolve();
    }
    void process(float &l, float &r) {
        if (until_update == 0) {
            evolve();
            until_update = 256;
        }
        --until_update;
        age += 1 / sr;
        float low_l = audio_input(l), low_r = audio_input(r);
        float mid_l, mid_r, high_l, high_r;
        lower.process(low_l, low_r, mid_l, mid_r);
        upper.process(mid_l, mid_r, high_l, high_r);
        match.process(low_l, low_r);
        double p = kTwoPi * am.next(hz.next() / sr);
        double m = index.next(), norm = 1 / sqrt_d(1 + .5 * m * m);
        double space = spatial.next(), blend = wet.next(), co = cos_d(p);
        constexpr double angle = 32 * kPi / 180;
        double right = co + space * ((cos_d(angle) - 1) * co + sin_d(angle) * sin_d(p));
        double pan = space * (.10 * pan_a.sine(.083 / sr) + .06 * pan_b.sine(.137 / sr));
        // Both sides of the A/B share the LR phase response; interpolate only
        // the presence gain. At zero depth there is no filtering difference.
        double gain_l = norm * (1 + m * co) * sqrt_d(1 - pan);
        double gain_r = norm * (1 + m * right) * sqrt_d(1 + pan);
        l = sanitize_f32(static_cast<float>(low_l + high_l + mid_l * (1 + blend * (gain_l - 1))));
        r = sanitize_f32(static_cast<float>(low_r + high_r + mid_r * (1 + blend * (gain_r - 1))));
    }
};

} // namespace sone
