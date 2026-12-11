#pragma once
#include "sone_biquad.hpp"
#include "sone_rng.hpp"

namespace sone {

class TapeWarmth {
    // A symmetric 63-tap Blackman half-band FIR. At 2x, the odd phase is
    // exactly the central 0.5 tap. Both converters share the same kernel.
    struct Channel {
        float input[32]{}, even[32]{}, odd[32]{};
        FractionalDelay<1024> wow;
        DcBlocker dc;
    } ch[2];
    float taps[32]{}, sr = 48000;
    unsigned pos = 0;
    StereoBiquad bump, warmth;
    SmoothedParam drive, depth;
    PinkDriftLfo slow, fast;

    static float shape(float x, float d) {
        if (d <= 0)
            return x;
        double g = 1 + 3 * d, bias = .14 * d;
        double wet = (tanh_d(g * x + bias) - tanh_d(bias)) / g;
        return static_cast<float>(x + d * (wet - x));
    }
    float convert(Channel &c, float x, float d) const {
        c.input[pos] = x;
        double even = 0;
        for (unsigned j = 0; j < 32; ++j)
            even += taps[j] * c.input[(pos - j) & 31];
        c.even[pos] = shape(static_cast<float>(2 * even), d);
        c.odd[pos] = shape(c.input[(pos - 15) & 31], d);
        double out = .5 * c.odd[(pos - 16) & 31];
        for (unsigned j = 0; j < 32; ++j)
            out += taps[j] * c.even[(pos - j) & 31];
        return static_cast<float>(out);
    }

public:
    void init(float rate, uint64_t seed = 1) {
        sr = audio_rate(rate);
        pos = 0;
        double sum = 0;
        for (int j = 0; j < 32; ++j) {
            int n = 2 * j, t = n - 31;
            double window = .42 - .5 * cos_d(kTwoPi * n / 62) + .08 * cos_d(2 * kTwoPi * n / 62);
            taps[j] = static_cast<float>(window * sin_d(kHalfPi * t) / (kPi * t));
            sum += taps[j];
        }
        for (float &w : taps)
            w = static_cast<float>(.5 * w / sum);
        for (Channel &c : ch) {
            c = {};
            c.dc.set_sample_rate(sr);
        }
        slow.init(seed, 0x74617065);
        fast.init(seed, 0x776f77);
        bump.reset_state();
        warmth.reset_state();
        bump.set_lowshelf(90, .8, sr);
        drive.reset(.25f);
        depth.reset(.25f);
        drive.set_time_constant(.035f, sr);
        depth.set_time_constant(.12f, sr);
        set_params(.25f, .25f, 14500);
    }
    void set_params(float d, float wow_depth, float cutoff_hz) {
        drive.set_target(unit_param(d));
        depth.set_target(unit_param(wow_depth));
        warmth.set_lowpass(clampf(sanitize_f32(cutoff_hz, 14500), 300, sr * .485f), kInvSqrt2, sr);
    }
    void process(float &l, float &r) {
        float d = drive.next();
        float w = depth.next();
        float x[] = {audio_input(l), audio_input(r)};
        if (w > 1e-4f) {
            float lag =
                2 + sr * .00045f *
                        (1 + w * (.84f * slow.tick(1.1f, sr) + .16f * fast.tick(6.5f, sr)));
            for (unsigned i = 0; i < 2; ++i) {
                Channel &c = ch[i];
                float y = convert(c, x[i], d);
                x[i] = c.wow.read(lag);
                c.wow.push(y);
            }
        } else {
            for (unsigned i = 0; i < 2; ++i) {
                x[i] = convert(ch[i], x[i], d);
            }
        }
        pos = (pos + 1) & 31;
        bump.process(x[0], x[1]);
        warmth.process(x[0], x[1]);
        l = sanitize_f32(ch[0].dc.process(x[0]));
        r = sanitize_f32(ch[1].dc.process(x[1]));
    }
};

} // namespace sone
