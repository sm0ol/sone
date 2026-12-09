#pragma once

#include <stdint.h>
#include <stddef.h>
#include "../include/sone_dsp.h"
#include "sone_math.hpp"
#include "sone_rng.hpp"

/*
 * sone_samples.hpp — fixed-capacity registry for the decoded micro-sample kit.
 *
 * Bank contents (see scripts/build-heirloom-kit.mjs):
 *   SONE_BANK_PIANO    Salamander grand, minor-third anchors, soft + med
 *   SONE_BANK_RHODES   Wurlitzer EP200, soft and med on DIFFERENT anchors, with tune_cents
 *   SONE_BANK_BASS     Rubner double bass pizzicato
 *   SONE_BANK_SHIMMER  VCSL vibraphone
 *   SONE_BANK_CELLO    Karoryfer bowed cello sustains (loop points are found here)
 *   SONE_BANK_GUITAR   Karoryfer acoustic guitar
 *   SONE_BANK_DRUMS    midi_note = SoneDrumKind, several entries per kind = round robin
 *   SONE_BANK_ATMOSPHERE  midi_note = SoneAtmosphereIndex, stereo
 *
 * Threading: one writer (register_sample / clear) and one reader (the render
 * thread). An entry is complete before `count` makes it visible. `generation`
 * changes on clear() so a reader can drop PCM pointers that are no longer valid.
 */

namespace sone {

struct SampleEntry {
    int32_t bank = 0;
    int32_t midi_note = 0;
    int32_t velocity_tier = 0;        /* 0 = soft, 1 = med */
    float tune_cents = 0.0f;          /* added to the playback pitch (SFZ `tune`) */
    float source_sample_rate = 44100.0f;
    int32_t channels = 1;
    uint32_t num_frames = 0;
    const float* pcm_left = nullptr;
    const float* pcm_right = nullptr;

    /* Derived at registration. */
    float peak = 0.0f;                /* max |x| of the left channel */
    double loop_start = 0.0;          /* source frames; loop_len == 0 means no loop */
    double loop_len = 0.0;
    float loop_xfade = 0.0f;          /* source frames */
    float loop_corr = 0.0f;           /* normalized correlation across the loop seam, 0..1 */
};

/* 4-point cubic Hermite (Catmull-Rom) read. All four taps are clamped to
 * [0, len-1], so no position can read outside the buffer. */
inline float sample_hermite(const float* buf, uint32_t len, double pos) {
    if (!buf || len == 0 || !is_finite_f64(pos)) return 0.0f;
    if (pos <= 0.0) return buf[0];
    const uint32_t last = len - 1u;
    if (pos >= static_cast<double>(last)) return buf[last];
    const uint32_t i1 = static_cast<uint32_t>(pos);   /* 0 <= i1 <= last - 1 */
    const float t = static_cast<float>(pos - static_cast<double>(i1));
    const uint32_t i0 = i1 > 0u ? i1 - 1u : 0u;
    const uint32_t i2 = i1 + 1u;
    const uint32_t i3 = i2 < last ? i2 + 1u : last;
    const float y0 = buf[i0], y1 = buf[i1], y2 = buf[i2], y3 = buf[i3];
    const float c1 = 0.5f * (y2 - y0);
    const float c2 = y0 - 2.5f * y1 + 2.0f * y2 - 0.5f * y3;
    const float c3 = 0.5f * (y3 - y0) + 1.5f * (y1 - y2);
    return ((c3 * t + c2) * t + c1) * t + y1;
}

class SampleBankRegistry {
public:
    static constexpr uint32_t kMaxEntries = 256;
    static constexpr int32_t kBankCount = 8;

    /* Sets every field. Safe on raw memory (no constructor needs to run first). */
    void init() {
        for (uint32_t i = 0; i < kMaxEntries; ++i) entries_[i] = SampleEntry{};
        for (int32_t b = 0; b < kBankCount; ++b) bank_count_[b] = 0;
        arena_ = nullptr;
        arena_capacity_ = 0;
        arena_used_ = 0;
        generation_ = 1;
        publish_count(0);
    }

    /* Storage for copied PCM. Passing nullptr selects zero-copy registration.
     * A new arena invalidates all entries. */
    void set_arena(float* mem, uint32_t capacity) {
        clear();
        arena_ = mem;
        arena_capacity_ = mem ? capacity : 0u;
        arena_used_ = 0;
    }

    void clear() {
        publish_count(0);
        for (int32_t b = 0; b < kBankCount; ++b) bank_count_[b] = 0;
        arena_used_ = 0;
        __atomic_store_n(&generation_, generation_ + 1u, __ATOMIC_RELEASE);
    }

    /* Returns SONE_OK (0), SONE_ERR_INVALID or SONE_ERR_OUT_OF_MEMORY.
     * With an arena the PCM is copied; without one the pointers must stay valid. */
    SoneStatus register_sample(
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
        if (bank < 0 || bank >= kBankCount || !pcm_left || num_frames < 4u) return SONE_ERR_INVALID;
        if (!is_finite_f32(source_sample_rate) || source_sample_rate < 4000.0f || source_sample_rate > 200000.0f)
            return SONE_ERR_INVALID;
        const uint32_t n = load_count();
        if (n >= kMaxEntries) return SONE_ERR_OUT_OF_MEMORY;
        const bool stereo = channels >= 2 && pcm_right != nullptr;

        SampleEntry e{};
        e.bank = bank;
        e.midi_note = midi_note;
        e.velocity_tier = velocity_tier <= 0 ? 0 : 1;
        e.tune_cents = clampf(sanitize_f32(tune_cents), -200.0f, 200.0f);
        e.source_sample_rate = source_sample_rate;
        e.channels = stereo ? 2 : 1;
        e.num_frames = num_frames;

        float peak = 0.0f;
        if (arena_) {
            const uint64_t need = static_cast<uint64_t>(num_frames) * (stereo ? 2u : 1u);
            if (need > static_cast<uint64_t>(arena_capacity_ - arena_used_)) return SONE_ERR_OUT_OF_MEMORY;
            float* dst_l = arena_ + arena_used_;
            for (uint32_t i = 0; i < num_frames; ++i) {
                const float v = clampf(sanitize_f32(pcm_left[i]), -8.0f, 8.0f);
                dst_l[i] = v;
                const float a = absf(v);
                if (a > peak) peak = a;
            }
            e.pcm_left = dst_l;
            if (stereo) {
                float* dst_r = dst_l + num_frames;
                for (uint32_t i = 0; i < num_frames; ++i) {
                    const float vr = clampf(sanitize_f32(pcm_right[i]), -8.0f, 8.0f);
                    dst_r[i] = vr;
                    const float ar = absf(vr);
                    if (ar > peak) peak = ar;
                }
                e.pcm_right = dst_r;
            }
            arena_used_ += static_cast<uint32_t>(need);
        } else {
            for (uint32_t i = 0; i < num_frames; ++i) {
                const float a = absf(pcm_left[i]);
                if (a > peak && is_finite_f32(a)) peak = a;
            }
            if (stereo) {
                for (uint32_t i = 0; i < num_frames; ++i) {
                    const float ar = absf(pcm_right[i]);
                    if (ar > peak && is_finite_f32(ar)) peak = ar;
                }
            }
            e.pcm_left = pcm_left;
            e.pcm_right = stereo ? pcm_right : nullptr;
        }
        e.peak = peak;
        if (bank == SONE_BANK_CELLO) find_sustain_loop(e);

        entries_[n] = e;
        ++bank_count_[bank];
        publish_count(n + 1u);    /* the entry becomes visible only now */
        return SONE_OK;
    }

    uint32_t count() const { return load_count(); }
    uint32_t generation() const { return __atomic_load_n(&generation_, __ATOMIC_ACQUIRE); }
    uint32_t bank_size(int32_t bank) const { return (bank >= 0 && bank < kBankCount) ? bank_count_[bank] : 0u; }
    const SampleEntry* entry(uint32_t index) const { return index < load_count() ? &entries_[index] : nullptr; }
    uint32_t arena_floats_used() const { return arena_used_; }

    /* True when at least one of piano, electric piano or drums is loaded. */
    bool has_music_samples() const {
        return load_count() > 0u &&
            (bank_count_[SONE_BANK_PIANO] > 0u || bank_count_[SONE_BANK_RHODES] > 0u || bank_count_[SONE_BANK_DRUMS] > 0u);
    }

    /* Nearest anchor to target_midi in each velocity layer. If a layer has no
     * entry, both outputs point to the layer that exists, so a velocity morph
     * between them is a no-op. Returns false when the bank is empty. */
    bool find_melodic_pair(
        int32_t bank,
        float target_midi,
        const SampleEntry*& soft_entry,
        const SampleEntry*& med_entry
    ) const {
        soft_entry = nullptr;
        med_entry = nullptr;
        if (bank < 0 || bank >= kBankCount || bank_count_[bank] == 0u) return false;
        const uint32_t n = load_count();
        float best_soft = 1e9f, best_med = 1e9f;
        for (uint32_t i = 0; i < n; ++i) {
            const SampleEntry& e = entries_[i];
            if (e.bank != bank) continue;
            /* A small bias prefers the anchor below the target: pitching a
             * sample up keeps its attack tighter than pitching it down. */
            const float delta = static_cast<float>(e.midi_note) - target_midi;
            const float d = delta > 0.0f ? delta * 1.08f : -delta;
            if (e.velocity_tier == 0) {
                if (d < best_soft) { best_soft = d; soft_entry = &e; }
            } else {
                if (d < best_med) { best_med = d; med_entry = &e; }
            }
        }
        if (!soft_entry) soft_entry = med_entry;
        if (!med_entry) med_entry = soft_entry;
        return soft_entry != nullptr;
    }

    /* Round-robin drum lookup. `last_idx` is the caller's memory for this drum
     * kind (start it at -1). The same entry never plays twice in a row when the
     * kind has more than one usable sample. Returns nullptr when the kind has
     * no sample; the caller then uses its synthesized fallback. */
    const SampleEntry* find_drum_round_robin(int32_t drum_kind, float velocity_0_1, Rng& rng, int& last_idx) const {
        if (bank_count_[SONE_BANK_DRUMS] == 0u) return nullptr;
        const uint32_t n = load_count();
        int32_t soft[kMaxRoundRobin], med[kMaxRoundRobin];
        int32_t n_soft = 0, n_med = 0;
        for (uint32_t i = 0; i < n; ++i) {
            const SampleEntry& e = entries_[i];
            if (e.bank != SONE_BANK_DRUMS || e.midi_note != drum_kind) continue;
            if (e.velocity_tier == 0) { if (n_soft < kMaxRoundRobin) soft[n_soft++] = static_cast<int32_t>(i); }
            else { if (n_med < kMaxRoundRobin) med[n_med++] = static_cast<int32_t>(i); }
        }
        if (n_soft + n_med == 0) return nullptr;
        /* Probabilistic layer choice: no hard velocity threshold. */
        const float v = unit_param(velocity_0_1);
        float t = clampf((v - 0.30f) / 0.40f, 0.0f, 1.0f);
        t = t * t * (3.0f - 2.0f * t);
        bool use_med = rng.next_f32() < t;
        if (use_med && n_med == 0) use_med = false;
        if (!use_med && n_soft == 0) use_med = true;
        const int32_t* pool = use_med ? med : soft;
        int32_t pool_n = use_med ? n_med : n_soft;
        /* If the chosen layer holds only the entry that played last, borrow the other layer. */
        if (pool_n == 1 && pool[0] == last_idx) {
            const int32_t other_n = use_med ? n_soft : n_med;
            if (other_n > 0) { pool = use_med ? soft : med; pool_n = other_n; }
        }
        int32_t pick = pool[0];
        if (pool_n > 1) {
            int32_t k = rng.range_int(0, pool_n - 1);
            if (pool[k] == last_idx) k = (k + 1 + rng.range_int(0, pool_n - 2)) % pool_n;
            pick = pool[k];
        }
        last_idx = pick;
        return &entries_[pick];
    }

    /* Atmosphere bed lookup (midi_note = SoneAtmosphereIndex). */
    const SampleEntry* find_atmosphere(int32_t atmosphere_index) const {
        if (bank_count_[SONE_BANK_ATMOSPHERE] == 0u) return nullptr;
        const uint32_t n = load_count();
        for (uint32_t i = 0; i < n; ++i) {
            const SampleEntry& e = entries_[i];
            if (e.bank == SONE_BANK_ATMOSPHERE && e.midi_note == atmosphere_index) return &e;
        }
        return nullptr;
    }

private:
    static constexpr int32_t kMaxRoundRobin = 16;

    uint32_t load_count() const { return __atomic_load_n(&count_, __ATOMIC_ACQUIRE); }
    void publish_count(uint32_t n) { __atomic_store_n(&count_, n, __ATOMIC_RELEASE); }

    /* Finds a pitch-synchronous sustain loop for a bowed sample.
     *
     * The loop ends before the recorded release and starts after the bow has
     * settled. Its length starts at a whole number of nominal pitch periods and
     * is then refined by a bounded search (at most 1024 x 192 products) for the
     * length where the signal one loop earlier matches the seam best. */
    static void find_sustain_loop(SampleEntry& e) {
        e.loop_start = 0.0;
        e.loop_len = 0.0;
        e.loop_xfade = 0.0f;
        e.loop_corr = 0.0f;
        const double sr = static_cast<double>(e.source_sample_rate);
        const double n = static_cast<double>(e.num_frames);
        if (n < 0.9 * sr) return;
        const double natural_hz = midi_to_hz_d(static_cast<double>(e.midi_note)) * pow2_d(-static_cast<double>(e.tune_cents) / 1200.0);
        const double period = sr / clampd(natural_hz, 20.0, 4000.0);
        const double seam_end = n - maxd(0.35 * sr, 0.18 * n);         /* loop end B */
        const double earliest = maxd(0.45 * sr, 0.30 * n);             /* earliest loop start A */
        const double avail = seam_end - earliest;
        if (avail < 0.5 * sr || avail < 12.0 * period) return;
        double xfade = clampd(0.18 * sr, 8.0 * period, 0.30 * avail);
        xfade = floor_d(xfade / period + 0.5) * period;
        const double cycles = floor_d(avail / period);
        const double nominal = cycles * period;
        const double span = mind(0.5 * period, 512.0);

        /* Compare s(t) with s(t - L) over a window that ends at the seam. */
        const double window = mind(xfade, 6.0 * period);
        constexpr int32_t kTaps = 192;
        const double hop = maxd(1.0, window / kTaps);
        const float* s = e.pcm_left;
        const int64_t last = static_cast<int64_t>(e.num_frames) - 1;
        const int64_t lo = static_cast<int64_t>(nominal - span);
        const int64_t hi = static_cast<int64_t>(nominal + span);
        double energy_ref = 1e-12;
        for (int32_t k = 0; k < kTaps; ++k) {
            const int64_t t = static_cast<int64_t>(seam_end - window + hop * k);
            if (t < 0 || t > last) continue;
            energy_ref += static_cast<double>(s[t]) * s[t];
        }
        double best = -2.0;
        int64_t best_len = static_cast<int64_t>(nominal);
        for (int64_t len = lo; len <= hi; ++len) {
            double dot = 0.0, energy = 1e-12;
            for (int32_t k = 0; k < kTaps; ++k) {
                const int64_t t = static_cast<int64_t>(seam_end - window + hop * k);
                const int64_t u = t - len;
                if (u < 0 || t < 0 || t > last) continue;
                const double b = s[u];
                dot += static_cast<double>(s[t]) * b;
                energy += b * b;
            }
            const double corr = dot / sqrt_d(energy_ref * energy);
            if (corr > best) { best = corr; best_len = len; }
        }
        const double loop_len = static_cast<double>(best_len);
        const double loop_start = seam_end - loop_len;
        if (loop_len < 8.0 * period || loop_start - xfade < 1.0) return;
        e.loop_start = loop_start;
        e.loop_len = loop_len;
        e.loop_xfade = static_cast<float>(xfade);
        e.loop_corr = static_cast<float>(clampd(best, 0.0, 1.0));
    }

    SampleEntry entries_[kMaxEntries];
    uint32_t bank_count_[kBankCount];
    float* arena_;
    uint32_t arena_capacity_;
    uint32_t arena_used_;
    uint32_t count_;
    uint32_t generation_;
};

static_assert(sizeof(SampleBankRegistry) < 64 * 1024, "SampleBankRegistry must stay small");

} // namespace sone
