#pragma once
#include "sone_biquad.hpp"

namespace sone {

class HadamardReverb {
    struct Diffuser {
        FractionalDelay<2048> delay;
        unsigned length = 1;
        float g = 0;
        float tick(float x) {
            float y = delay.read(length) - g * x;
            delay.push(x + g * y);
            return y;
        }
    };
    struct Line {
        FractionalDelay<8192> delay;
        CyclePhase lfo;
        double length = 1, increment = 0;
        float low = 0, gain = 0;
    };
    Line lines[8];
    Diffuser diffusion[2][4];
    FractionalDelay<4096> pre[2];
    FractionalDelay<4096> octave[2];
    StereoBiquad highpass;
    CyclePhase grain;
    float sr = 48000, predelay = 1200, damp = .5f, shimmer = 0;

    static unsigned prime_length(double samples) {
        unsigned n = static_cast<unsigned>(samples) | 1u;
        for (;; n += 2) {
            bool prime = true;
            for (unsigned d = 3; d * d <= n; d += 2)
                if (n % d == 0) {
                    prime = false;
                    break;
                }
            if (prime)
                return n;
        }
    }
    static void scatter(float (&v)[8]) {
        for (unsigned step = 1; step < 8; step *= 2)
            for (unsigned base = 0; base < 8; base += 2 * step)
                for (unsigned j = base; j < base + step; ++j) {
                    float a = v[j], b = v[j + step];
                    v[j] = a + b;
                    v[j + step] = a - b;
                }
        for (float &x : v)
            x *= .3535533905932738f;
    }
    float pitch_up(unsigned ch, double phase, double weight) const {
        double other = phase < .5 ? phase + .5 : phase - .5;
        // Lag decreases by one sample per sample: both read heads run at 2x.
        double span = .035 * sr;
        return static_cast<float>(weight * octave[ch].read(2 + (1 - phase) * span) +
                                  (1 - weight) * octave[ch].read(2 + (1 - other) * span));
    }

public:
    void init(float rate, uint64_t seed = 1) {
        sr = audio_rate(rate);
        constexpr double ms[] = {29.1, 33.7, 38.9, 43.7, 49.9, 56.3, 64.1, 72.7};
        for (unsigned i = 0; i < 8; ++i) {
            Line &line = lines[i];
            line.delay.clear();
            line.low = 0;
            line.length = prime_length(ms[i] * sr * .001);
            line.lfo.phase = ((seed % 997) / 997.0 + i * .61803398875);
            line.lfo.phase -= floor_d(line.lfo.phase);
            line.increment = (.071 + .01273 * i) / sr;
        }
        constexpr double diffuse_ms[] = {4.77, 3.59, 12.73, 9.31};
        for (unsigned ch = 0; ch < 2; ++ch) {
            pre[ch].clear();
            octave[ch].clear();
            for (unsigned i = 0; i < 4; ++i) {
                Diffuser &ap = diffusion[ch][i];
                ap.delay.clear();
                ap.length = prime_length(sr * .001 * diffuse_ms[i] * (1 + .027 * ch));
                ap.g = i < 2 ? .75f : .625f;
            }
        }
        grain = {};
        highpass.reset_state();
        highpass.set_highpass(210, kInvSqrt2, sr);
        set_params(3.2f, 24, 5200, 0);
    }
    void set_params(float rt60, float pre_ms, float damping_hz, float shimmer_amount) {
        double seconds = clampf(sanitize_f32(rt60, 3.2f), 1.2f, 7);
        predelay = sr * .001f * clampf(sanitize_f32(pre_ms, 24), 18, 35);
        damp = 1 - exp_f(-kTwoPiF * clampf(sanitize_f32(damping_hz, 5200), 200, .45f * sr) / sr);
        shimmer = .18f * unit_param(shimmer_amount);
        for (auto &line : lines)
            line.gain = static_cast<float>(pow10_d(-3 * line.length / (sr * seconds)));
    }
    // Stereo wet return. Dry/wet and send gain belong to the calling bus.
    void process(float in_l, float in_r, float &out_l, float &out_r) {
        float input[] = {audio_input(in_l), audio_input(in_r)};
        highpass.process(input[0], input[1]);
        for (unsigned ch = 0; ch < 2; ++ch) {
            float x = pre[ch].read(predelay);
            pre[ch].push(input[ch]);
            for (auto &ap : diffusion[ch])
                x = ap.tick(x);
            input[ch] = x;
        }
        float v[8];
        for (unsigned i = 0; i < 8; ++i) {
            Line &line = lines[i];
            double lag = line.length + .00015 * sr * line.lfo.sine(line.increment);
            line.low = sanitize_f32(line.low + damp * (line.delay.read(lag) - line.low));
            v[i] = line.low;
        }
        // Two orthogonal unit projections of the tank.
        out_l = .5f * (v[0] - v[2] + v[4] - v[6]);
        out_r = .5f * (v[1] - v[3] + v[5] - v[7]);
        scatter(v);
        double p = grain.next(1 / (.035 * sr));
        double w = .5 - .5 * cos_d(kTwoPi * p);
        float shifted[2]{};
        if (shimmer > 0) {
            shifted[0] = pitch_up(0, p, w);
            shifted[1] = pitch_up(1, p, w);
        }
        octave[0].push(out_l);
        octave[1].push(out_r);
        for (unsigned i = 0; i < 8; ++i) {
            // Convex feedback budget: shimmer replaces ordinary feedback. The
            // stereo return is distributed by a norm-one 2->8 projection, with
            // another 6 dB reserved for time-varying grain overlap.
            float feedback = (1 - shimmer) * v[i] + shimmer * .25f * shifted[i & 1];
            float x = lines[i].gain * feedback + .5f * input[i & 1] * ((i & 4) ? -1.f : 1.f);
            // Passive, unity below +6 dB. Bounds all stored energy even on
            // pathological full-scale sends or abrupt delay/parameter changes.
            if (absf(x) > 2)
                x = (x < 0 ? -1.f : 1.f) * (3 - 1 / (absf(x) - 1));
            lines[i].delay.push(x);
        }
    }
};
static_assert(sizeof(HadamardReverb) < 1200 * 1024);

} // namespace sone
