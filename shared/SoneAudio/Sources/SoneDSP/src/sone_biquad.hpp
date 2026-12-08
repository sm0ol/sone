#pragma once

#include "sone_math.hpp"

namespace sone {

/**
 * Click-free 1-pole exponential parameter smoother (matches setTargetAtTime).
 */
struct SmoothedParam {
    double current = 0.0;
    float target = 0.0f;
    float coeff = 0.01f;

    void reset(float value) {
        current = value;
        target = value;
    }

    void set_time_constant(float tau_sec, float sample_rate) {
        if (tau_sec <= 1e-5f || sample_rate <= 1.0f) {
            coeff = 1.0f;
        } else {
            coeff = static_cast<float>(1.0 - exp_d(-1.0 / (static_cast<double>(tau_sec) * static_cast<double>(sample_rate))));
        }
    }

    void set_target(float v) {
        target = v;
    }

    inline float next() {
        current += (target - current) * coeff;
        if (absd(target - current) < 1e-9) current = target;
        return current;
    }

    inline void skip(uint32_t frames) {
        if (frames == 0 || current == target) return;
        double rem = pow_d(1.0 - static_cast<double>(coeff), static_cast<double>(frames));
        current = target + (current - target) * rem;
        if (absd(target - current) < 1e-9) current = target;
    }
};

/**
 * Exact Transposed Direct Form II Biquad using Robert Bristow-Johnson equations
 * with STRICT LINEAR Q (Butterworth = 1/sqrt(2) = 0.70710678).
 * Permanently eliminates Web Audio's dB-Q pitfall so Linkwitz-Riley LR4
 * crossovers sum flat to 0.00 dB across the entire spectrum.
 */
struct Biquad {
    double b0 = 1.0, b1 = 0.0, b2 = 0.0;
    double a1 = 0.0, a2 = 0.0;
    double z1 = 0.0, z2 = 0.0;

    void reset_state() {
        z1 = 0.0;
        z2 = 0.0;
    }

    void set_identity() {
        b0 = 1.0; b1 = 0.0; b2 = 0.0;
        a1 = 0.0; a2 = 0.0;
    }

    void set_lowpass(double f0, double q, double sr) {
        double fc = clampd(f0, 4.0, sr * 0.485);
        double w0 = kTwoPi * fc / sr;
        double cw = cos_d(w0);
        double sw = sin_d(w0);
        double alpha = sw / (2.0 * maxd(0.05, q));
        double a0 = 1.0 + alpha;
        double inv = 1.0 / a0;
        b0 = ((1.0 - cw) * 0.5) * inv;
        b1 = (1.0 - cw) * inv;
        b2 = b0;
        a1 = (-2.0 * cw) * inv;
        a2 = (1.0 - alpha) * inv;
    }

    void set_highpass(double f0, double q, double sr) {
        double fc = clampd(f0, 4.0, sr * 0.485);
        double w0 = kTwoPi * fc / sr;
        double cw = cos_d(w0);
        double sw = sin_d(w0);
        double alpha = sw / (2.0 * maxd(0.05, q));
        double a0 = 1.0 + alpha;
        double inv = 1.0 / a0;
        b0 = ((1.0 + cw) * 0.5) * inv;
        b1 = -(1.0 + cw) * inv;
        b2 = b0;
        a1 = (-2.0 * cw) * inv;
        a2 = (1.0 - alpha) * inv;
    }

    void set_bandpass(double f0, double q, double sr) {
        double fc = clampd(f0, 10.0, sr * 0.485);
        double w0 = kTwoPi * fc / sr;
        double cw = cos_d(w0);
        double sw = sin_d(w0);
        double alpha = sw / (2.0 * maxd(0.05, q));
        double a0 = 1.0 + alpha;
        double inv = 1.0 / a0;
        b0 = alpha * inv;
        b1 = 0.0;
        b2 = -alpha * inv;
        a1 = (-2.0 * cw) * inv;
        a2 = (1.0 - alpha) * inv;
    }

    void set_allpass(double f0, double q, double sr) {
        double fc = clampd(f0, 10.0, sr * 0.485);
        double w0 = kTwoPi * fc / sr;
        double cw = cos_d(w0);
        double sw = sin_d(w0);
        double alpha = sw / (2.0 * maxd(0.05, q));
        double a0 = 1.0 + alpha;
        double inv = 1.0 / a0;
        b0 = (1.0 - alpha) * inv;
        b1 = (-2.0 * cw) * inv;
        b2 = (1.0 + alpha) * inv;
        a1 = (-2.0 * cw) * inv;
        a2 = (1.0 - alpha) * inv;
    }

    void set_peaking(double f0, double q, double gain_db, double sr) {
        if (absd(gain_db) < 1e-4) { set_identity(); return; }
        double fc = clampd(f0, 10.0, sr * 0.485);
        double w0 = kTwoPi * fc / sr;
        double cw = cos_d(w0);
        double sw = sin_d(w0);
        double A = pow10_d(gain_db / 40.0);
        double alpha = sw / (2.0 * maxd(0.05, q));
        double a0 = 1.0 + alpha / A;
        double inv = 1.0 / a0;
        b0 = (1.0 + alpha * A) * inv;
        b1 = (-2.0 * cw) * inv;
        b2 = (1.0 - alpha * A) * inv;
        a1 = (-2.0 * cw) * inv;
        a2 = (1.0 - alpha / A) * inv;
    }

    void set_lowshelf(double f0, double gain_db, double sr, double slope = 1.0) {
        if (absd(gain_db) < 1e-4) { set_identity(); return; }
        double fc = clampd(f0, 10.0, sr * 0.485);
        double w0 = kTwoPi * fc / sr;
        double cw = cos_d(w0);
        double sw = sin_d(w0);
        double A = pow10_d(gain_db / 40.0);
        double alpha = (sw * 0.5) * sqrt_d((A + 1.0 / A) * (1.0 / slope - 1.0) + 2.0);
        double two_sqrtA_alpha = 2.0 * sqrt_d(A) * alpha;
        double a0 = (A + 1.0) + (A - 1.0) * cw + two_sqrtA_alpha;
        double inv = 1.0 / a0;
        b0 = A * ((A + 1.0) - (A - 1.0) * cw + two_sqrtA_alpha) * inv;
        b1 = 2.0 * A * ((A - 1.0) - (A + 1.0) * cw) * inv;
        b2 = A * ((A + 1.0) - (A - 1.0) * cw - two_sqrtA_alpha) * inv;
        a1 = -2.0 * ((A - 1.0) + (A + 1.0) * cw) * inv;
        a2 = ((A + 1.0) + (A - 1.0) * cw - two_sqrtA_alpha) * inv;
    }

    void set_highshelf(double f0, double gain_db, double sr, double slope = 1.0) {
        if (absd(gain_db) < 1e-4) { set_identity(); return; }
        double fc = clampd(f0, 10.0, sr * 0.485);
        double w0 = kTwoPi * fc / sr;
        double cw = cos_d(w0);
        double sw = sin_d(w0);
        double A = pow10_d(gain_db / 40.0);
        double alpha = (sw * 0.5) * sqrt_d((A + 1.0 / A) * (1.0 / slope - 1.0) + 2.0);
        double two_sqrtA_alpha = 2.0 * sqrt_d(A) * alpha;
        double a0 = (A + 1.0) - (A - 1.0) * cw + two_sqrtA_alpha;
        double inv = 1.0 / a0;
        b0 = A * ((A + 1.0) + (A - 1.0) * cw + two_sqrtA_alpha) * inv;
        b1 = -2.0 * A * ((A - 1.0) + (A + 1.0) * cw) * inv;
        b2 = A * ((A + 1.0) + (A - 1.0) * cw - two_sqrtA_alpha) * inv;
        a1 = 2.0 * ((A - 1.0) - (A + 1.0) * cw) * inv;
        a2 = ((A + 1.0) - (A - 1.0) * cw - two_sqrtA_alpha) * inv;
    }

    /* Exact squared magnitude response |H(e^{jw})|^2 at frequency f (Hz). */
    double power_at(double f, double sr) const {
        double w = kTwoPi * f / sr;
        double cw = cos_d(w);
        double sw = sin_d(w);
        double c2 = cos_d(2.0 * w);
        double s2 = sin_d(2.0 * w);
        double nr = b0 + b1 * cw + b2 * c2;
        double ni = -(b1 * sw + b2 * s2);
        double dr = 1.0 + a1 * cw + a2 * c2;
        double di = -(a1 * sw + a2 * s2);
        return (nr * nr + ni * ni) / maxd(1e-24, dr * dr + di * di);
    }

    inline float process(float x) {
        double xd = static_cast<double>(x);
        double y = b0 * xd + z1;
        z1 = flush_denormal_d(b1 * xd - a1 * y + z2);
        z2 = flush_denormal_d(b2 * xd - a2 * y);
        return static_cast<float>(y);
    }
};

struct StereoBiquad {
    Biquad l{}, r{};

    void reset_state() { l.reset_state(); r.reset_state(); }
    void set_identity() { l.set_identity(); r.set_identity(); }
    void set_lowpass(double f0, double q, double sr) { l.set_lowpass(f0, q, sr); r.set_lowpass(f0, q, sr); }
    void set_highpass(double f0, double q, double sr) { l.set_highpass(f0, q, sr); r.set_highpass(f0, q, sr); }
    void set_bandpass(double f0, double q, double sr) { l.set_bandpass(f0, q, sr); r.set_bandpass(f0, q, sr); }
    void set_allpass(double f0, double q, double sr) { l.set_allpass(f0, q, sr); r.set_allpass(f0, q, sr); }
    void set_peaking(double f0, double q, double db, double sr) { l.set_peaking(f0, q, db, sr); r.set_peaking(f0, q, db, sr); }
    void set_lowshelf(double f0, double db, double sr, double s = 1.0) { l.set_lowshelf(f0, db, sr, s); r.set_lowshelf(f0, db, sr, s); }
    void set_highshelf(double f0, double db, double sr, double s = 1.0) { l.set_highshelf(f0, db, sr, s); r.set_highshelf(f0, db, sr, s); }

    inline void process(float& xl, float& xr) {
        xl = l.process(xl);
        xr = r.process(xr);
    }
};

/**
 * Cytomic / Andrew Simper Zero-Delay-Feedback State-Variable Filter (ZDF SVF).
 * Unconditionally stable under rapid audio-rate cutoff & resonance modulation
 * with zero zipper noise (ideal for lush analog pads, resonant felt piano dampers,
 * and breathing wind/ocean filters).
 */
struct ZdfSvf {
    float ic1eq = 0.0f;
    float ic2eq = 0.0f;
    float g = 0.1f;
    float k = 1.41421356f;
    float a1 = 0.0f, a2 = 0.0f, a3 = 0.0f;

    void reset() {
        ic1eq = 0.0f;
        ic2eq = 0.0f;
    }

    void set(float cutoff_hz, float q, float sr) {
        float fc = clampf(cutoff_hz, 12.0f, sr * 0.45f);
        g = static_cast<float>(tan_d(kPi * static_cast<double>(fc) / static_cast<double>(sr)));
        k = 1.0f / maxf(0.15f, q);
        a1 = 1.0f / (1.0f + g * (g + k));
        a2 = g * a1;
        a3 = g * a2;
    }

    inline float process_lp(float v0) {
        float v3 = v0 - ic2eq;
        float v1 = a1 * ic1eq + a2 * v3;
        float v2 = ic2eq + a2 * ic1eq + a3 * v3;
        ic1eq = flush_denormal(2.0f * v1 - ic1eq);
        ic2eq = flush_denormal(2.0f * v2 - ic2eq);
        return v2;
    }

    inline float process_bp(float v0) {
        float v3 = v0 - ic2eq;
        float v1 = a1 * ic1eq + a2 * v3;
        float v2 = ic2eq + a2 * ic1eq + a3 * v3;
        ic1eq = flush_denormal(2.0f * v1 - ic1eq);
        ic2eq = flush_denormal(2.0f * v2 - ic2eq);
        return v1;
    }

    inline float process_hp(float v0) {
        float v3 = v0 - ic2eq;
        float v1 = a1 * ic1eq + a2 * v3;
        float v2 = ic2eq + a2 * ic1eq + a3 * v3;
        ic1eq = flush_denormal(2.0f * v1 - ic1eq);
        ic2eq = flush_denormal(2.0f * v2 - ic2eq);
        return v0 - k * v1 - v2;
    }
};

struct DcBlocker {
    float x1 = 0.0f;
    float y1 = 0.0f;
    float r = 0.9992f;

    void reset() { x1 = 0.0f; y1 = 0.0f; }
    void set_sample_rate(float sr) {
        r = static_cast<float>(exp_d(-kTwoPi * 7.0 / maxd(1000.0, static_cast<double>(sr))));
    }
    inline float process(float x) {
        float y = x - x1 + r * y1;
        x1 = x;
        y1 = flush_denormal(y);
        return y;
    }
};

} // namespace sone
