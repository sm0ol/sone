#pragma once

#include <stdint.h>
#include "sone_math.hpp"

namespace sone {

inline uint64_t splitmix64(uint64_t& state) {
    uint64_t z = (state += 0x9E3779B97F4A7C15ull);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
    return z ^ (z >> 31);
}

/**
 * Independent deterministic Xoshiro256++ PRNG stream.
 * Each subsystem (harmony, melody, groove, noise, rain, fire, reverb, etc.) owns
 * its own stream derived from the master session seed so toggling an atmosphere
 * never perturbs the musical composition timeline.
 */
struct Rng {
    uint64_t s[4]{};
    bool has_spare_gauss = false;
    float spare_gauss = 0.0f;

    void seed(uint64_t master_seed, uint64_t stream_salt = 0) {
        uint64_t x = master_seed + (stream_salt * 0x9E3779B97F4A7C15ull) + 0xD1B54A32D192ED03ull;
        s[0] = splitmix64(x);
        s[1] = splitmix64(x);
        s[2] = splitmix64(x);
        s[3] = splitmix64(x);
        if ((s[0] | s[1] | s[2] | s[3]) == 0ull) s[0] = 0x9E3779B97F4A7C15ull;
        has_spare_gauss = false;
        spare_gauss = 0.0f;
    }

    static inline uint64_t rotl(uint64_t x, int k) {
        return (x << k) | (x >> (64 - k));
    }

    inline uint64_t next_u64() {
        const uint64_t result = rotl(s[0] + s[3], 23) + s[0];
        const uint64_t t = s[1] << 17;
        s[2] ^= s[0];
        s[3] ^= s[1];
        s[1] ^= s[2];
        s[0] ^= s[3];
        s[2] ^= t;
        s[3] = rotl(s[3], 45);
        return result;
    }

    /* Uniform [0, 1) */
    inline float next_f32() {
        return static_cast<float>((next_u64() >> 40) * (1.0 / 16777216.0));
    }

    /* Uniform [-1, 1) */
    inline float next_bipolar() {
        return next_f32() * 2.0f - 1.0f;
    }

    inline float range(float lo, float hi) {
        return lo + next_f32() * (hi - lo);
    }

    inline int32_t range_int(int32_t lo, int32_t hi) {
        if (hi <= lo) return lo;
        uint64_t span = static_cast<uint64_t>(hi - lo + 1);
        return lo + static_cast<int32_t>(next_u64() % span);
    }

    inline bool chance(float p) {
        return next_f32() < p;
    }

    /* Standard normal N(0, 1) via Marsaglia polar method (bounded rejection). */
    inline float next_gauss() {
        if (has_spare_gauss) {
            has_spare_gauss = false;
            return spare_gauss;
        }
        for (int tries = 0; tries < 16; ++tries) {
            float u = next_bipolar();
            float v = next_bipolar();
            float s2 = u * u + v * v;
            if (s2 > 1e-12f && s2 < 1.0f) {
                float mul = sqrt_f(-2.0f * log_f(s2) / s2);
                spare_gauss = v * mul;
                has_spare_gauss = true;
                return u * mul;
            }
        }
        return 0.0f;
    }

    /* Exponential inter-arrival time (seconds) for Poisson event scatterers. */
    inline float next_exp(float rate_hz) {
        float u = maxf(1e-6f, 1.0f - next_f32());
        return -log_f(u) / maxf(1e-4f, rate_hz);
    }
};

/**
 * Voss-McCartney 8-octave 1/f organic modulation drift generator.
 * Replaces mechanical periodic sine LFOs for tape wow, wind swells, pan drift,
 * and harmonic warmth breathing so the ear never detects a cyclic pattern.
 */
struct PinkDriftLfo {
    static constexpr int kOctaves = 8;
    float rows[kOctaves]{};
    float running_sum = 0.0f;
    uint32_t counter = 0;
    float phase = 0.0f;
    float smooth = 0.0f;
    float target = 0.0f;
    Rng rng{};

    void init(uint64_t seed, uint64_t salt) {
        rng.seed(seed, salt);
        running_sum = 0.0f;
        for (int i = 0; i < kOctaves; ++i) {
            rows[i] = rng.next_bipolar();
            running_sum += rows[i];
        }
        counter = 0;
        phase = 0.0f;
        target = clampf(running_sum / 3.2f, -1.0f, 1.0f);
        smooth = target;
    }

    inline float tick(float rate_hz, float sample_rate) {
        phase += rate_hz / maxf(1.0f, sample_rate);
        if (phase >= 1.0f) {
            phase -= floor_f(phase);
            ++counter;
            uint32_t changed = counter & (~counter + 1u);
            int idx = 0;
            while (idx < kOctaves - 1 && (changed & 1u) == 0u) {
                changed >>= 1;
                ++idx;
            }
            running_sum -= rows[idx];
            rows[idx] = rng.next_bipolar();
            running_sum += rows[idx];
            target = clampf(running_sum / 3.2f, -1.0f, 1.0f);
        }
        float alpha = clampf((rate_hz * 2.5f) / maxf(1.0f, sample_rate), 1e-6f, 0.25f);
        smooth += (target - smooth) * alpha;
        return flush_denormal(smooth);
    }
};

// Kellet's parallel IIR approximation. power_at and process use the same transfer,
// including the delayed white term. The input variance is supplied by the caller.
struct KelletPink {
    static constexpr double pole[] = {.99886, .99332, .96900, .86650, .55000, -.7616};
    static constexpr double tap[] = {.0555179, .0750759, .1538520, .3104856, .5329522, -.0168980};
    double state[6]{}, previous = 0;
    float process(float white) {
        double sum = .5362 * white + .115926 * previous;
        previous = white;
        for (unsigned i = 0; i < 6; ++i) {
            state[i] = flush_denormal_d(pole[i] * state[i] + tap[i] * white);
            sum += state[i];
        }
        return static_cast<float>(.11 * sum);
    }
    static double power_at(double w) {
        double c = cos_d(w), s = sin_d(w);
        double re = .5362 + .115926*c, im = -.115926*s;
        for (unsigned i = 0; i < 6; ++i) {
            double a = 1 - pole[i]*c, b = pole[i]*s;
            double g = tap[i] / (a*a + b*b);
            re += g*a;
            im -= g*b;
        }
        return .0121 * (re*re + im*im);
    }
};

} // namespace sone
