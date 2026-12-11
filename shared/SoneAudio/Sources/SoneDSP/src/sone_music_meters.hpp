#pragma once

#include "../include/sone_dsp.h"
#include "sone_math.hpp"

namespace sone {

// Read-only tap on the music bus. Keep transients between 25 Hz scope polls,
// including notes that start and end outside the short stereo scope window.
struct MusicMeters {
    float coeff[3]{}, low[3]{}, power[4]{};
    float follow = 0;
    uint32_t published[SONE_MUSIC_METERS]{};
    uint32_t requests = 0, seen = 0, remaining = 0;

    void reset(float sr) {
        const float hz[] = {155, 550, 1900};
        for (int i = 0; i < 3; ++i)
            coeff[i] = 1 - exp_f(-kTwoPiF * hz[i] / sr);
        follow = 1 - exp_f(-1.0f / (0.038f * sr));
        clear();
    }

    void clear() {
        remaining = 0;
        mem_zero(low, sizeof(low));
        mem_zero(power, sizeof(power));
        for (auto& value : published) __atomic_store_n(&value, 0u, __ATOMIC_RELAXED);
    }

    // No ongoing analysis when the phone locks or scope delivery stops.
    bool begin_block(bool playing, uint32_t frames, float sr) {
        const auto request = __atomic_load_n(&requests, __ATOMIC_RELAXED);
        if (request != seen) {
            seen = request;
            if (playing) remaining = static_cast<uint32_t>(sr * 0.25f);
        }
        if (!remaining) return false;
        if (!playing || remaining <= frames) {
            clear();
            return false;
        }
        remaining -= frames;
        return true;
    }

    void sample(float mono) {
        for (int i = 0; i < 3; ++i) low[i] += coeff[i] * (mono - low[i]);
        const float bands[] = {low[0], low[1] - low[0], low[2] - low[1], mono - low[2]};
        for (int i = 0; i < 4; ++i)
            power[i] += follow * (bands[i] * bands[i] - power[i]);
    }

    void publish(const float (&attacks)[6], float gain) {
        // Independent fixed-point scalars keep concurrent reads wait-free.
        for (uint32_t i = 0; i < SONE_MUSIC_METERS; ++i) {
            const float v = i < 4 ? sqrt_f(power[i]) : attacks[i - 4] * gain;
            const auto q = static_cast<uint32_t>(clampf(sanitize_f32(v), 0, 1) * 65535);
            __atomic_store_n(&published[i], q, __ATOMIC_RELAXED);
        }
    }

    void read(float* out) {
        __atomic_add_fetch(&requests, 1u, __ATOMIC_RELAXED);
        for (uint32_t i = 0; i < SONE_MUSIC_METERS; ++i)
            out[i] = __atomic_load_n(&published[i], __ATOMIC_RELAXED) / 65535.0f;
    }
};

} // namespace sone
