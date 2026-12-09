#pragma once
#include "../include/sone_dsp.h"
#include "sone_biquad.hpp"
#include "sone_rng.hpp"

namespace sone {

// The noise solver evaluates these very same coefficients before choosing its gain.
struct ComfortTone {
    StereoBiquad low, high, dip, fatigue, air;
    static bool speaker(int route) {
        return route == SONE_ROUTE_PHONE || route == SONE_ROUTE_LAPTOP || route == SONE_ROUTE_SPEAKERS;
    }
    void set(double sr, int route, float tilt, double age, bool noise) {
        double t = clampf(sanitize_f32(tilt), -1, 1);
        double bass = -t * (t < 0 ? 2.8 : 1.8);
        if (speaker(route) || (noise && route != SONE_ROUTE_EXTERNAL && route != SONE_ROUTE_HEADPHONES))
            bass = mind(bass, 0);
        low.set_lowshelf(220, bass, sr);
        high.set_highshelf(3800, t * (t < 0 ? 4.8 : 3.2), sr);
        double u = clampd((age - 1800) / 19800, 0, 1);
        double ease = .5 - .5 * cos_d(kPi * u);
        dip.set_peaking(3500, 1.05, -1.6 - 1.1 * ease, sr);
        fatigue.set_highshelf(2800, -1.6 * ease, sr);
        air.set_highshelf(12000, -.5, sr);
    }
    void polish(float &l, float &r) {
        dip.process(l, r);
        fatigue.process(l, r);
        air.process(l, r);
    }
    double power_at(double f, double sr) const {
        return low.l.power_at(f, sr) * high.l.power_at(f, sr) * dip.l.power_at(f, sr) *
               fatigue.l.power_at(f, sr) * air.l.power_at(f, sr);
    }
};

class MasterComfortAndCeiling {
    struct Compressor {
        double threshold = 0, knee = 1, slope = 0, attack = 1, release = 1, gain = 1;
        void set(double t, double k, double ratio, double a, double r, double sr) {
            threshold = t;
            knee = k;
            slope = 1 / ratio - 1;
            attack = 1 - exp_d(-1 / (sr * a));
            release = 1 - exp_d(-1 / (sr * r));
            gain = 1;
        }
        void process(float &l, float &r) {
            double over = lin_to_db(maxf(absf(l), absf(r))) - threshold;
            double reduction = 0;
            if (over >= knee * .5)
                reduction = slope * over;
            else if (over > -knee * .5) {
                double x = over + knee * .5;
                reduction = slope * x * x / (2 * knee);
            }
            double target = reduction < 0 ? pow10_d(reduction * .05) : 1;
            gain += (target - gain) * (target < gain ? attack : release);
            l *= gain;
            r *= gain;
        }
    } glue, protector;
    ComfortTone music, noise;
    StereoBiquad hp[2];
    SmoothedParam headroom;
    float sr = 48000, tilt = 0, last_stamp = -1;
    double age = 0, tone_age = -100;
    int route = -1;
    unsigned music_idle = 0, noise_idle = 0;

    // Monotone minimum queue keeps *every* necessary gain through its delayed
    // transient. A short moving average supplies a finite-time linear attack.
    static constexpr unsigned mask = 511;
    float delay[2][512]{}, command[512]{};
    struct Peak {
        unsigned time;
        float gain;
    } peaks[512]{};
    unsigned front = 0, back = 0, time = 0, latency = 144, attack_frames = 96;
    double sum = 0, limiter_gain = 1, release = 0;

    // Band-limited detector for high-frequency signals whose reconstruction
    // peaks are underestimated by cubic interpolation (e.g. fs/4 at 45 deg).
    float sinc[3][32]{};
    unsigned taps = 32, detector_hold = 0;
    void design_detector() {
        taps = latency < 40 ? 16 : 32;
        for (unsigned phase = 0; phase < 3; ++phase) {
            double sum_weights = 0;
            for (unsigned i = 0; i < taps; ++i) {
                double t = i - (taps * .5 - 1 + (phase + 1) * .25);
                double w = .42 + .5 * cos_d(kTwoPi * t / taps) + .08 * cos_d(2 * kTwoPi * t / taps);
                sinc[phase][i] = static_cast<float>(w * sin_d(kPi * t) / (kPi * t));
                sum_weights += sinc[phase][i];
            }
            for (unsigned i = 0; i < taps; ++i)
                sinc[phase][i] /= sum_weights;
        }
    }
    double reconstructed_peak(const float *x) const {
        double value[3]{};
        for (unsigned i = 0; i < taps; ++i) {
            float sample = x[(time + 1 - taps + i) & mask];
            for (unsigned phase = 0; phase < 3; ++phase)
                value[phase] += sinc[phase][i] * sample;
        }
        return maxd(absd(value[0]), maxd(absd(value[1]), absd(value[2])));
    }
    static double cubic(double a, double b, double c, double d, double t) {
        return b + .5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
    }
    double peak(unsigned ch) const {
        const float *x = delay[ch];
        double a = x[(time - 3) & mask], b = x[(time - 2) & mask], c = x[(time - 1) & mask],
               d = x[time & mask];
        double p = maxd(absd(b), absd(c));
        for (int i = 1; i < 4; ++i)
            p = maxd(p, absd(cubic(a, b, c, d, i * .25)));
        // A cubic can peak between the four detector phases. On each 1/4
        // interval its linear interpolation error is <= max|p''| / 128.
        double curvature0 = 2 * a - 5 * b + 4 * c - d;
        double curvature1 = curvature0 + 3 * (3 * (b - c) + d - a);
        return maxd(absd(d), p + maxd(absd(curvature0), absd(curvature1)) / 128);
    }
    static float guard(double x) {
        double a = absd(x);
        if (a <= .8)
            return sanitize_f32(static_cast<float>(x));
        double y = .8 + .13 * tanh_d((a - .8) / .13);
        return static_cast<float>(x < 0 ? -y : y);
    }
    void refresh() {
        music.set(sr, route, tilt, age, false);
        noise.set(sr, route, tilt, age, true);
        tone_age = age;
    }

public:
    void init(float rate, uint64_t = 1) {
        *this = {};
        sr = audio_rate(rate);
        latency = static_cast<unsigned>(.003 * sr + .5);
        design_detector();
        attack_frames = latency - taps;
        for (float &c : command)
            c = 1;
        sum = attack_frames;
        release = 1 - exp_d(-1 / (.12 * sr));
        headroom.reset(.95f);
        headroom.set_time_constant(.12f, sr);
        glue.set(-10, 24, 1.5, .065, .45, sr);
        protector.set(-3, 12, 8, .035, .30, sr);
        configure(SoneEngineConfig{});
    }
    void configure(const SoneEngineConfig &c) {
        bool changed = route != c.output_route || tilt != c.master_warmth_tilt;
        if (route != c.output_route) {
            route = c.output_route;
            bool small = ComfortTone::speaker(route);
            hp[0].set_highpass(small ? 74 : 30, kInvSqrt2, sr);
            hp[1].set_highpass(small ? 62 : 24, kInvSqrt2, sr);
            headroom.set_target(small ? .84f : .96f);
        }
        tilt = clampf(sanitize_f32(c.master_warmth_tilt), -1, 1);
        float stamp = clampf(sanitize_f32(c.session_age_sec), 0, 1e9f);
        if (stamp != last_stamp) {
            age = stamp;
            last_stamp = stamp;
        }
        if (changed || absd(age - tone_age) >= 15 || (age == 0 && tone_age != 0))
            refresh();
    }
    unsigned latency_frames() const { return latency; }
    float reduction_db() const {
        return -lin_to_db(static_cast<float>(limiter_gain * glue.gain * protector.gain));
    }
    void process(float ml, float mr, float nl, float nr, float &l, float &r) {
        ml = audio_input(ml);
        mr = audio_input(mr);
        nl = audio_input(nl);
        nr = audio_input(nr);
        age += 1. / sr;
        if (age - tone_age >= 15 && tone_age < 21600)
            refresh();
        const float trim = headroom.next();
        if (ml == 0.0f && mr == 0.0f) {
            if (music_idle < 8192u)
                ++music_idle;
        } else {
            music_idle = 0;
        }
        if (music_idle < 8192u) {
            music.low.process(ml, mr);
            music.high.process(ml, mr);
            for (auto &f : hp)
                f.process(ml, mr);
            music.polish(ml, mr);
            glue.process(ml, mr);
            ml *= trim;
            mr *= trim;
            protector.process(ml, mr);
        } else {
            glue.gain = 1.0;
            protector.gain = 1.0;
        }
        if (nl == 0.0f && nr == 0.0f) {
            if (noise_idle < 8192u)
                ++noise_idle;
        } else {
            noise_idle = 0;
        }
        if (noise_idle < 8192u) {
            noise.low.process(nl, nr);
            noise.high.process(nl, nr);
            noise.polish(nl, nr);
        }
        delay[0][time & mask] = sanitize_f32(ml + nl);
        delay[1][time & mask] = sanitize_f32(mr + nr);
        constexpr double ceiling = .8912509381337456;
        double p = maxd(peak(0), peak(1));
        if (maxf(absf(delay[0][time & mask]), absf(delay[1][time & mask])) > .20f)
            detector_hold = taps;
        if (detector_hold) {
            p = maxd(p, maxd(reconstructed_peak(delay[0]), reconstructed_peak(delay[1])));
            --detector_hold;
        }
        float demand = static_cast<float>(ceiling / maxd(p, ceiling));
        while (front != back && time - peaks[front & mask].time > latency + 3)
            ++front;
        while (front != back && peaks[(back - 1) & mask].gain >= demand)
            --back;
        peaks[back++ & mask] = {time, demand};
        double target = peaks[front & mask].gain;
        limiter_gain = target < limiter_gain ? target : limiter_gain + release * (target - limiter_gain);
        float next = static_cast<float>(limiter_gain);
        sum += static_cast<double>(next) - command[(time - attack_frames) & mask];
        command[time & mask] = next;
        double g = clampd(sum / attack_frames, 0, 1);
        l = guard(g * delay[0][(time - latency) & mask]);
        r = guard(g * delay[1][(time - latency) & mask]);
        ++time;
    }
};

class ChimeAndFoleyEngine {
    struct Voice {
        CyclePhase phase;
        Biquad filter;
        double freq = 0, freq_mul = 1, freq_target = 0, amp = 0, decay = 1;
        float peak = 0, pan_l = 1, pan_r = 1, sweep_from = 0, sweep_to = 0, q = 1;
        int age = 0, length = 0, attack = 1;
        float paper_low = 0;
        bool noise = false;
    };
    Voice voices[32]{};
    Rng rng;
    double sr = 48000;
    unsigned cursor = 0;
    bool any_active = false;

    Voice &start(float hz, float amp, float attack, float duration, float offset, float pan) {
        any_active = true;
        // Prefer a free voice; under a burst steal the oldest scheduled slot.
        for (unsigned i = 0; i < 32; ++i) {
            unsigned pos = (cursor + i) & 31;
            if (voices[pos].age >= voices[pos].length) {
                cursor = pos;
                break;
            }
        }
        Voice &v = voices[cursor++ & 31];
        v = {};
        v.freq = hz;
        v.peak = amp;
        v.pan_l = static_cast<float>(cos_d((1 + pan) * kPi * .25));
        v.pan_r = static_cast<float>(sin_d((1 + pan) * kPi * .25));
        v.age = -static_cast<int>(offset * sr);
        v.attack = static_cast<int>(attack * sr) + 1;
        v.length = static_cast<int>(duration * sr) + 1;
        v.decay = exp_d(log_d(.0001 / maxd(.00011, amp)) / (v.length - v.attack));
        return v;
    }
    void bowl(float hz, float scale, float offset, float duration, float pan) {
        constexpr float ratio[] = {1, 1.0038f, 2, 2.756f}, amp[] = {.58f, .34f, .16f, .075f};
        constexpr float decay[] = {1, .92f, .65f, .42f};
        for (unsigned i = 0; i < 4; ++i)
            start(hz * ratio[i], scale * amp[i], .032f, duration * decay[i], offset, pan);
    }
    void paper(float from, float to, float q, float amp, float attack, float duration) {
        Voice &v = start(0, amp, attack, duration, .002f, 0);
        v.noise = true;
        v.sweep_from = from;
        v.sweep_to = to;
        v.q = q;
        v.filter.set_bandpass(from, q, sr);
    }
    Voice &thump(float from, float to, float sweep, float amp, float attack, float duration) {
        Voice &v = start(from, amp, attack, duration, .002f, 0);
        v.freq_mul = pow_d(to / from, 1 / (sweep * sr));
        v.freq_target = to;
        return v;
    }

public:
    void init(float rate, uint64_t seed = 1) {
        *this = {};
        sr = audio_rate(rate);
        rng.seed(seed, 0x666f6c65);
    }
    void trigger_chime(int kind, float master_volume) {
        float gain = .7f * .45f * maxf(.35f, unit_param(master_volume));
        if (kind == SONE_CHIME_BREAK_END) {
            bowl(440, .85f * gain, .02f, 2.7f, -.18f);
            bowl(659.25f, .78f * gain, .26f, 3.1f, .18f);
        } else if (kind == SONE_CHIME_FOCUS_END) {
            bowl(528, .95f * gain, .02f, 3.8f, 0);
            bowl(264, .48f * gain, .08f, 4.1f, -.1f);
        }
    }
    void trigger_foley(int kind, float master_volume) {
        float vol = unit_param(master_volume);
        if (vol < .02f)
            return;
        float g = .7f * pow_f(vol, 1.05f);
        switch (kind) {
        case SONE_FOLEY_MODE:
            paper(1450, 1640, 1.45f, .132f * g, .007f, .034f);
            break;
        case SONE_FOLEY_SKIP:
            paper(1580, 2240, 1.75f, .126f * g, .006f, .027f);
            break;
        case SONE_FOLEY_TOGGLE:
            thump(920, 520, .011f, .122f * g, .0015f, .012f);
            paper(2400, 2400, 2.1f, .068f * g, .001f, .006f);
            break;
        case SONE_FOLEY_STAMP:
            thump(145, 72, .055f, .185f * g, .004f, .066f).filter.set_lowpass(340, kInvSqrt2, sr);
            paper(1150, 1150, 1.2f, .075f * g, .003f, .022f);
            break;
        }
    }
    void process(float &l, float &r) {
        l = r = 0;
        if (!any_active)
            return;
        bool still_active = false;
        for (auto &v : voices) {
            if (v.age >= v.length)
                continue;
            still_active = true;
            if (v.age < 0) {
                ++v.age;
                continue;
            }
            if (v.noise && v.sweep_from != v.sweep_to && !(v.age & 15))
                v.filter.set_bandpass(v.sweep_from + (v.sweep_to - v.sweep_from) * v.age / v.length, v.q,
                                      sr);
            if (v.age < v.attack)
                v.amp = v.peak * (v.age + 1) / v.attack;
            else
                v.amp *= v.decay;
            float x = v.noise ? rng.next_bipolar() : static_cast<float>(v.phase.sine(v.freq / sr));
            if (v.noise) {
                v.paper_low = flush_denormal(v.paper_low + .55f * (x - v.paper_low));
                x = v.paper_low;
            }
            if (v.freq_mul != 1)
                v.freq = maxd(v.freq_target, v.freq * v.freq_mul);
            float sample = static_cast<float>(v.amp * v.filter.process(x));
            l += v.pan_l * sample;
            r += v.pan_r * sample;
            ++v.age;
        }
        any_active = still_active;
    }
};

} // namespace sone
