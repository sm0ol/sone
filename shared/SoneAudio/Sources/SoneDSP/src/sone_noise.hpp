#pragma once
#include "sone_master.hpp"

namespace sone {
namespace noise_detail {

inline float three_point(float t, const float (&v)[3], bool log_frequency) {
    int i = t > .5f;
    float u = 2 * t - i;
    return log_frequency ? v[i] * pow_f(v[i + 1] / v[i], u) : v[i] + u * (v[i + 1] - v[i]);
}

struct Profile {
    float sub, mono, width, lufs, speaker_hp, resonance, v3_peak;
    static Profile for_route(int route) {
        switch (route) {
        case SONE_ROUTE_HEADPHONES:
        case SONE_ROUTE_EXTERNAL:
            return {25, 120, 1, -18, 0, 0, 0};
        case SONE_ROUTE_LAPTOP:
        case SONE_ROUTE_SPEAKERS:
            return {105, 220, .75f, -16, 170, 220, -3.5f};
        case SONE_ROUTE_PHONE:
            return {185, 300, .6f, -17, 420, 700, -6.1f};
        default:
            return {85, 200, .8f, -16, 170, 220, -3.5f};
        }
    }
};

struct SpectralFilter {
    static constexpr unsigned white_sections = 11;
    StereoBiquad sub[2], base_hp, tilt[white_sections], warm, lp;
    Biquad mid[2], side[2];
    KelletPink pink[2];
    double brown_state[2]{}, brown_last[2]{}, leak = 0;
    unsigned n_tilt = 0, color = 0;
    float side_scale = 0, gain = 1;

    void design(unsigned c, Profile p, double sr, float tone) {
        color = c;
        constexpr double q[] = {.541196100146, 1.30656296488};
        sub[0].set_highpass(p.sub, p.speaker_hp ? q[0] : kInvSqrt2, sr);
        if (p.speaker_hp)
            sub[1].set_highpass(p.sub, q[1], sr);
        else
            sub[1].set_identity();
        leak = exp_d(-kTwoPi / sr); // 1 Hz leak lies well below every route HP.
        if (color == SONE_ATMOS_WHITE) {
            base_hp.set_highpass(60, kInvSqrt2, sr);
            n_tilt = 0;
            // Half-octave shelf increments realize the fractional white tilt.
            double nyquist = sr * .5;
            for (double f = 1200; f < nyquist && n_tilt < white_sections; f *= kSqrt2) {
                double span = mind(.5, log2_d(nyquist / f));
                tilt[n_tilt++].set_highshelf(f * pow2_d(.5 * span), -2 * span, sr);
            }
        }
        // Complementary spectral factors: side power is width/2 times an
        // order-four Butterworth HP. Mid power is exactly 1 - side power.
        // Transition centered at 2*mono gives ~0.4% / 99.6% at its edges.
        side_scale = sqrt_f(.5f * p.width);
        double k = tan_d(kPi * 2 * p.mono / sr), scale = pow_d(1 - .5 * p.width, .125);
        for (unsigned i = 0; i < 2; ++i) {
            side[i].set_highpass(2 * p.mono, q[i], sr);
            double den = 1 + k / q[i] + k * k;
            mid[i].b0 = (scale * scale + scale * k / q[i] + k * k) / den;
            mid[i].b1 = 2 * (k * k - scale * scale) / den;
            mid[i].b2 = (scale * scale - scale * k / q[i] + k * k) / den;
            mid[i].a1 = side[i].a1;
            mid[i].a2 = side[i].a2;
        }
        constexpr float hz[] = {700, 1500, 3000};
        constexpr float shelf[][3] = {{-8, 0, 3}, {-6, -1, 0}, {-6, 0, 3}};
        constexpr float cutoff[][3] = {{1800, 7000, 14000}, {4000, 10000, 16000}, {7000, 13000, 18000}};
        warm.set_highshelf(hz[c], three_point(tone, shelf[c], false), sr);
        lp.set_lowpass(mind(.45 * sr, three_point(tone, cutoff[c], true)), kInvSqrt2, sr);
    }
    double power(double f, double sr) const {
        double w = kTwoPi * f / sr, shape = 1;
        if (color == SONE_ATMOS_BROWN) {
            // Two-tap correction of the discrete integrator's HF rise.
            double c = cos_d(w);
            shape = (.82 * .82 + .18 * .18 + 2 * .82 * .18 * c) /
                    ((1 - leak) * (1 - leak) + 2 * leak * (1 - c));
        } else if (color == SONE_ATMOS_PINK) {
            shape = KelletPink::power_at(w);
        } else {
            shape = base_hp.l.power_at(f, sr);
            for (unsigned i = 0; i < n_tilt; ++i)
                shape *= tilt[i].l.power_at(f, sr);
        }
        double stereo = mid[0].power_at(f, sr) * mid[1].power_at(f, sr) +
                        side_scale * side_scale * side[0].power_at(f, sr) * side[1].power_at(f, sr);
        return shape * stereo * sub[0].l.power_at(f, sr) * sub[1].l.power_at(f, sr) *
               warm.l.power_at(f, sr) * lp.l.power_at(f, sr);
    }
    void solve(Profile profile, const ComfortTone &master, double sr) {
        Biquad k_hp, k_shelf;
        k_hp.set_highpass(38.1355, .500327, sr);
        k_shelf.set_highshelf(1681.97, 3.99984, sr);
        double rms = 0, loud = 0, excursion = 0;
        // Integrate unit-variance innovations (one-sided PSD 2/fs), using the
        // implemented transfer functions up to Nyquist. No buffer RMS estimate.
        constexpr int bins = 384;
        double step = log_d(sr * .5 / .25) / bins, ratio = exp_d(step);
        double edge = .25;
        for (int i = 0; i < bins; ++i) {
            double next = edge * ratio, f = .5 * (edge + next);
            double e = power(f, sr) * master.power_at(f, sr) * (2 / sr) * (next - edge);
            rms += e;
            double k = e * k_hp.power_at(f, sr) * k_shelf.power_at(f, sr);
            if (profile.speaker_hp) {
                double h = profile.speaker_hp / f;
                h *= h;
                h *= h;
                h *= h;
                k /= 1 + h;
                double x = f / profile.resonance;
                excursion += e / (1 + x * x * x * x);
            }
            loud += k;
            edge = next;
        }
        double g = pow10_d(-18.4 / 20) / sqrt_d(maxd(1e-20, rms));
        g = mind(g, sqrt_d(pow10_d((profile.lufs + .691) / 10) / (2 * maxd(loud, 1e-20))));
        if (profile.speaker_hp)
            g = mind(g, pow10_d((profile.v3_peak - 5) / 20) / (3.8906 * sqrt_d(maxd(excursion, 1e-20))));
        gain = static_cast<float>(g);
    }
    void process(float m, float s, float &l, float &r) {
        if (color == SONE_ATMOS_PINK) {
            m = pink[0].process(m);
            s = pink[1].process(s);
        } else if (color == SONE_ATMOS_BROWN) {
            float *channel[] = {&m, &s};
            for (unsigned i = 0; i < 2; ++i) {
                double x = *channel[i];
                brown_state[i] = flush_denormal_d(leak * brown_state[i] + .82 * x + .18 * brown_last[i]);
                brown_last[i] = x;
                *channel[i] = static_cast<float>(brown_state[i]);
            }
        } else {
            base_hp.process(m, s);
            for (unsigned i = 0; i < n_tilt; ++i)
                tilt[i].process(m, s);
        }
        for (auto &f : sub)
            f.process(m, s);
        m = mid[1].process(mid[0].process(m));
        s = side_scale * side[1].process(side[0].process(s));
        l = (m + s) * gain;
        r = (m - s) * gain;
        warm.process(l, r);
        lp.process(l, r);
    }
};

struct Color {
    Rng innovation[2];
    SpectralFilter current, previous;
    unsigned fade = 0, fade_length = 1;
    float last_tone = -1;
    void design(unsigned id, Profile p, const ComfortTone &master, double sr, float tone, bool changed) {
        if (!changed && last_tone == tone)
            return;
        previous = current;
        current.design(id, p, sr, tone);
        current.solve(p, master, sr);
        fade_length = static_cast<unsigned>(sr * .05);
        fade = last_tone < 0 ? 0 : fade_length;
        last_tone = tone;
    }
    void process(float &l, float &r) {
        float m = innovation[0].next_gauss(), s = innovation[1].next_gauss();
        current.process(m, s, l, r);
        if (fade) {
            float a, b;
            previous.process(m, s, a, b);
            float t = static_cast<float>(fade--) / fade_length;
            l += t * (a - l);
            r += t * (b - r);
        }
    }
};

// Two asynchronous grain heads per layer. Each crossfade is the falling
// half-Hann of one grain and rising half-Hann of its successor. Adjacent
// randomized hop lengths set a grain's total duration and sum to 1.2–3.6 s.
struct GrainPlayer {
    const float *left = nullptr, *right = nullptr;
    uint32_t frames = 0, hop = 0, elapsed = 0, next_hop = 0;
    double step = 1, sr = 48000, source_rate = 48000, last_start = -1;
    struct Head {
        double pos = 0, spread = 0;
        bool live = false;
    } head[2];
    Rng rng;
    void set(const float *l, const float *r, uint32_t n, float rate) {
        left = l;
        right = r ? r : l;
        frames = l && n >= 4 && is_finite_f32(rate) && rate >= 1000 && rate <= 384000 ? n : 0;
        source_rate = frames ? rate : sr;
        step = source_rate / sr;
        hop = elapsed = next_hop = 0;
        head[0] = head[1] = {};
        last_start = -1;
    }
    uint32_t duration() {
        // Short clips use shorter grains with room for random source offsets.
        double max_hop = (frames - 2) / step * .36;
        return static_cast<uint32_t>(maxd(1, mind(max_hop, sr * rng.range(.6f, 1.8f))));
    }
    void launch() {
        head[0] = head[1];
        hop = next_hop ? next_hop : duration();
        next_hop = duration();
        double room = maxd(0, frames - 2 - step * (hop + next_hop));
        double spread = mind(room * .05, source_rate * .008) * rng.next_f32();
        double limit = room - spread;
        double start = rng.next_f32() * limit;
        if (last_start >= 0 && limit > 0) {
            double min_gap = mind(limit * .24, source_rate * 1.2);
            double a = clampd(last_start - min_gap, 0, limit);
            double b = clampd(last_start + min_gap, 0, limit);
            double u = rng.next_f32() * (a + limit - b);
            start = u < a ? u : b + u - a;
        }
        head[1] = {start, spread, true};
        last_start = start;
        elapsed = 0;
    }
    float read(const float *pcm, double pos) const {
        pos = clampd(pos, 0, static_cast<double>(frames - 1));
        uint32_t i = static_cast<uint32_t>(pos);
        float a = audio_input(pcm[i]);
        if (i >= frames - 1)
            return a;
        return static_cast<float>(a + (pos - i) * (audio_input(pcm[i + 1]) - a));
    }
    float process(float &l, float &r) {
        l = r = 0;
        if (!frames)
            return 0;
        if (elapsed >= hop)
            launch();
        double w = .5 - .5 * cos_d(kPi * elapsed / hop);
        float coverage = 0;
        for (unsigned i = 0; i < 2; ++i) {
            Head &h = head[i];
            if (!h.live)
                continue;
            float gain = static_cast<float>(i ? w : 1 - w);
            l += gain * read(left, h.pos);
            r += gain * read(right, h.pos + h.spread);
            coverage += gain;
            h.pos += step;
        }
        ++elapsed;
        return coverage;
    }
};

struct Atmosphere {
    struct Impact {
        CyclePhase phase;
        double hz = 0, end_hz = 0, sweep = 0, env = 0, decay = 0, attack = 1, onset = 0;
        float pan = 0;
    } impacts[12];
    struct Roll {
        double age = 0, duration = 0;
        float amp = 0, pan = 0;
    } rolls[4];
    GrainPlayer grains;
    Rng rng;
    PinkDriftLfo gust;
    CyclePhase bowl[4][2];
    StereoBiquad tone_lp, hp, dip, body, foam;
    ZdfSvf formants[2];
    SmoothedParam root;
    unsigned control = 0, next_impact = 0, cluster = 0, id = 0;
    double sr = 48000, event_in = 0, wave_age = 0, wave_duration = 9;
    float tone = -1, motion = 0, formant_hz[2]{}, foam_level = 0;
    float carry_l = 0, carry_r = 0, last_l = 0, last_r = 0, carry_decay = 0;

    void init(unsigned index, double rate, uint64_t seed) {
        sr = rate;
        id = index;
        rng.seed(seed, 0x4100 + id);
        gust.init(seed, 0x4200 + id);
        grains.rng.seed(seed, 0x4300 + id);
        grains.sr = sr;
        carry_decay = exp_f(-1 / (.012f * sr));
        root.reset(136.1f);
        root.set_time_constant(.35f, sr);
        body.set_lowpass(id == SONE_ATMOS_THUNDER ? 125 : 170, kInvSqrt2, sr);
        foam.set_highpass(1600, kInvSqrt2, sr);
        if (id == SONE_ATMOS_RAIN || id == SONE_ATMOS_FIRE) {
            bool rain = id == SONE_ATMOS_RAIN;
            hp.set_highpass(rain ? 62 : 56, kInvSqrt2, sr);
            dip.set_peaking(rain ? 3900 : 3800, rain ? 1.1 : 1.05, rain ? -2.4 : -1.8, sr);
        }
        wave_duration = rng.range(7, 13);
        wave_age = rng.next_f32() * wave_duration;
        event_in = id == SONE_ATMOS_THUNDER ? sr * rng.range(.2f, 2.f) : 0;
    }
    void configure(float t, float m, float musical_root) {
        motion = m;
        if (id == SONE_ATMOS_BOWL) {
            double f = clampd(musical_root, 20, 4000);
            while (f > 190)
                f *= .5;
            while (f < 95)
                f *= 2;
            root.set_target(static_cast<float>(f));
        }
        if (tone == t)
            return;
        tone = t;
        constexpr float cuts[][3] = {{1200, 3800, 9500}, {1200, 3000, 6800},  {1200, 4200, 9500},
                                     {850, 1900, 4400},  {950, 3200, 8200},   {105, 240, 560},
                                     {420, 2200, 6000}};
        tone_lp.set_lowpass(three_point(t, cuts[id - 3], true), kInvSqrt2, sr);
        if (id == SONE_ATMOS_RAIN || id == SONE_ATMOS_FIRE || id == SONE_ATMOS_WAVES || id == SONE_ATMOS_WIND)
            dip.set_peaking(3700, 0.95, -3.5, sr);
        constexpr float wind_l[] = {240, 520, 1150}, wind_r[] = {280, 580, 1280};
        formant_hz[0] = three_point(t, wind_l, true);
        formant_hz[1] = three_point(t, wind_r, true);
    }
    void set_sample(const float *l, const float *r, uint32_t frames, float rate) {
        // Retain only a fading sample value when the caller releases old PCM.
        carry_l = last_l;
        carry_r = last_r;
        grains.set(l, r, frames, rate);
    }
    void scatter() {
        if (--event_in > 0)
            return;
        if (id == SONE_ATMOS_THUNDER) {
            double offset = 0;
            for (auto &roll : rolls) {
                roll = {-offset, rng.range(1.8f, 5.5f), rng.range(.45f, 1.1f), rng.range(-.45f, .45f)};
                offset += rng.range(.4f, 1.7f);
            }
            event_in = sr * (offset + 5 + rng.next_exp(.07f));
            return;
        }
        Impact &v = impacts[next_impact++ % 12];
        v = {};
        float tail, amp, attack;
        if (id == SONE_ATMOS_RAIN) {
            // Minnaert resonance in water, f ~= 3.26/r for radius in metres.
            v.hz = 3.26 / rng.range(.00085f, .0038f);
            v.end_hz = v.hz * rng.range(1.08f, 1.42f);
            tail = rng.range(.002f, .010f);
            amp = rng.range(.008f, .045f);
            attack = .0006f;
            event_in = sr * rng.next_exp(19);
        } else if (id == SONE_ATMOS_FIRE) {
            if (!cluster)
                cluster = rng.range_int(1, 5);
            v.hz = rng.range(350, 2800);
            v.end_hz = v.hz * .43;
            tail = rng.range(.0014f, .013f);
            amp = rng.range(.025f, .15f);
            attack = .00035f;
            event_in = sr * rng.next_exp(--cluster ? 32 : 2.3f);
        } else {
            v.hz = rng.range(800, 3400);
            v.end_hz = v.hz * .7;
            tail = rng.range(.0006f, .0028f);
            amp = rng.range(.02f, .11f);
            attack = .00022f;
            event_in = sr * rng.next_exp(1.9f);
        }
        v.decay = exp_d(-1 / (sr * tail));
        v.sweep = 1 - exp_d(-1 / (sr * tail * .65));
        v.attack = 1 - exp_d(-1 / (sr * attack));
        v.env = amp;
        v.pan = rng.range(-.75f, .75f);
    }
    void transients(float &l, float &r) {
        scatter();
        for (auto &v : impacts) {
            if (v.env < 1e-7)
                continue;
            v.hz += v.sweep * (v.end_hz - v.hz);
            v.onset += v.attack * (1 - v.onset);
            double resonance = v.phase.sine(v.hz / sr);
            if (id != SONE_ATMOS_RAIN)
                resonance = .55 * resonance + .45 * rng.next_bipolar();
            float y = static_cast<float>(v.env * v.onset * resonance);
            l += (1 - v.pan) * y;
            r += (1 + v.pan) * y;
            v.env *= v.decay;
        }
    }
    void bronze(float &l, float &r) {
        constexpr double ratios[] = {1, 2.756, 5.404, 8.933}, beats[] = {.173, .291, .467, .313};
        constexpr float amps[] = {.44f, .18f, .075f, .030f}, spread[] = {.24f, .38f, .48f, .56f};
        // Organic 1/f wander + gentle randomized breath swells prevent periodic singing-bowl loop peaks
        float drift = gust.tick(0.37f, sr);
        if ((wave_age += 1 / sr) >= wave_duration) {
            wave_age = 0;
            wave_duration = rng.range(7.3f, 15.9f);
            foam_level = rng.range(.62f, 1.0f);
        }
        double u = wave_age / wave_duration;
        float swell = static_cast<float>(0.55 + 0.45 * foam_level * (0.5 - 0.5 * cos_d(kTwoPi * u)));
        float f = root.next() * (1.0f + 0.0022f * drift);
        l = r = 0;
        for (unsigned j = 0; j < 4; ++j) {
            double beat_w = beats[j] * (1.0 + 0.35 * static_cast<double>(drift) * ((j & 1) ? -1.0 : 1.0));
            float a = static_cast<float>(bowl[j][0].sine((f * ratios[j] - .5 * beat_w) / sr));
            float b = static_cast<float>(bowl[j][1].sine((f * ratios[j] + .5 * beat_w) / sr));
            float g = amps[j] * .55f * swell * (1.0f + (j == 0 ? 0.14f : -0.18f) * drift);
            float near_gain = static_cast<float>(cos_d((1 - spread[j]) * kPi / 4));
            float far_gain = static_cast<float>(sin_d((1 - spread[j]) * kPi / 4));
            l += g * (near_gain * a + far_gain * b);
            r += g * (near_gain * b + far_gain * a);
        }
    }
    void process(float &l, float &r) {
        float a = rng.next_bipolar(), b = .46f * a + .54f * rng.next_bipolar();
        float event_l = 0, event_r = 0;
        switch (id) {
        case SONE_ATMOS_RAIN:
            a *= .13f;
            b *= .16f;
            transients(event_l, event_r);
            break;
        case SONE_ATMOS_VINYL:
            a *= .030f;
            b *= .033f;
            transients(event_l, event_r);
            break;
        case SONE_ATMOS_FIRE:
            body.process(a, b);
            a *= .63f;
            b *= .7f;
            transients(event_l, event_r);
            break;
        case SONE_ATMOS_WIND: {
            float wind = gust.tick(1.21f, sr);
            if (!(control++ & 63)) {
                formants[0].set(formant_hz[0] * (1 + .52f * motion * wind), .8f, sr);
                formants[1].set(formant_hz[1] * (1 + .5f * motion * wind), .82f, sr);
            }
            float g = .46f * (1 + .55f * wind);
            a = g * (formants[0].process_bp(a) + .095f * a);
            b = g * (formants[1].process_bp(b) + .095f * b);
            break;
        }
        case SONE_ATMOS_WAVES: {
            if ((wave_age += 1 / sr) >= wave_duration) {
                wave_age = 0;
                wave_duration = rng.range(6.1f, 14.3f);
                foam_level = rng.range(.7f, 1.2f);
            }
            double u = wave_age / wave_duration, split = .31;
            double sea = .5 - .5 * cos_d(kPi * (u < split ? u / split : (1 - u) / (1 - split)));
            float fa = a, fb = b;
            foam.process(fa, fb);
            body.process(a, b);
            a *= .35f + 1.2f * sea;
            b *= .4f + 1.3f * sea;
            double retreat = u > split ? sin_d(kPi * (u - split) / (1 - split)) : 0;
            event_l = .14f * foam_level * retreat * fa;
            event_r = .17f * foam_level * retreat * fb;
            break;
        }
        case SONE_ATMOS_THUNDER: {
            scatter();
            body.process(a, b);
            float gl = 0, gr = 0;
            for (auto &roll : rolls) {
                if (roll.duration <= 0 || roll.age >= roll.duration)
                    continue;
                roll.age += 1 / sr;
                if (roll.age < 0)
                    continue;
                double wave = sin_d(kPi * roll.age / roll.duration);
                float env = static_cast<float>(roll.amp * wave * wave);
                gl += env * (1 - roll.pan);
                gr += env * (1 + roll.pan);
            }
            event_l = a * gl;
            event_r = b * gr;
            a = b = 0;
            break;
        }
        case SONE_ATMOS_BOWL:
            bronze(a, b);
            break;
        }
        float sample_l, sample_r;
        float cover = grains.process(sample_l, sample_r);
        carry_l = flush_denormal(carry_l * carry_decay);
        carry_r = flush_denormal(carry_r * carry_decay);
        float bed = 1 - .82f * cover;
        l = bed * a + event_l * (1 - .55f * cover) + .78f * sample_l + carry_l;
        r = bed * b + event_r * (1 - .55f * cover) + .78f * sample_r + carry_r;
        last_l = .78f * sample_l + carry_l;
        last_r = .78f * sample_r + carry_r;
        hp.process(l, r);
        dip.process(l, r);
        tone_lp.process(l, r);
    }
};

} // namespace noise_detail

class NoiseAndAtmosphereEngine {
    noise_detail::Color colors[3];
    noise_detail::Atmosphere atmos[7];
    SmoothedParam level[10];
    float swell[10]{}, modulation[10]{}, sr = 48000, tilt = -2;
    int route = -1;
    double age = 0, calibrated_age = -100, t = 0;
    float last_stamp = -1;
    bool meander = false;
    unsigned until_mod = 0;
    static float effective(float local, float global) {
        return unit_param((local >= 0 ? unit_param(local) : .5f) + unit_param(global) - .5f);
    }
    void update_motion() {
        constexpr double first[] = {.059, .067, .073, .061, .043, .079, .047, .053, .037, .073};
        constexpr double second[] = {.097, .109, .119, .099, .029, .123, .073, .086, .061, .047};
        constexpr double periods[] = {211, 173, 157, 191, 251, 163, 139, 229, 277, 241};
        constexpr double phases[] = {.4, 1.9, 3.1, 0, 2.3, 4.2, 1.1, 5, 2.8, .9};
        for (unsigned i = 0; i < 10; ++i) {
            double g = 1;
            if (swell[i] > 0)
                g -= swell[i] *
                     (1 - .65 * sin_d(kTwoPi * t * first[i]) - .35 * sin_d(kTwoPi * t * second[i]));
            if (meander)
                g *= .89 + .11 * (.7 * sin_d(kTwoPi * t / periods[i] + phases[i]) +
                                  .3 * sin_d(kTwoPi * t / (.618 * periods[i]) + 1.7 * phases[i]));
            modulation[i] = static_cast<float>(clampd(g, 0, 1));
        }
    }

public:
    void init(float rate, uint64_t seed = 1) {
        // Avoid a large temporary on the audio thread's stack on reinitialization.
        sr = audio_rate(rate);
        route = -1;
        tilt = -2;
        age = t = 0;
        calibrated_age = -100;
        last_stamp = -1;
        until_mod = 0;
        for (unsigned i = 0; i < 10; ++i) {
            level[i].reset(0);
            level[i].set_time_constant(.055f, sr);
            swell[i] = 0;
            modulation[i] = 1;
            if (i < 3) {
                colors[i] = {};
                for (unsigned ch = 0; ch < 2; ++ch)
                    colors[i].innovation[ch].seed(seed, 0x5100 + 2 * i + ch);
            } else {
                atmos[i - 3] = {};
                atmos[i - 3].init(i, sr, seed);
            }
        }
        meander = false;
    }
    // Call on control changes, outside the inner render loop. Recalibrate
    // only when a spectral shape or its downstream comfort response changes.
    void configure(const SoneEngineConfig &c, float musical_root_hz) {
        float stamp = clampf(sanitize_f32(c.session_age_sec), 0, 1e9f);
        if (last_stamp != stamp) {
            age = stamp;
            last_stamp = stamp;
        }
        double polish_age = clampd(age, 1800, 21600);
        float new_tilt = clampf(sanitize_f32(c.master_warmth_tilt), -1, 1);
        bool changed =
            route != c.output_route || new_tilt != tilt || absd(polish_age - calibrated_age) >= 15;
        if (changed)
            calibrated_age = polish_age;
        route = c.output_route;
        tilt = new_tilt;
        noise_detail::Profile profile = noise_detail::Profile::for_route(route);
        ComfortTone master;
        bool have_master = false;
        float power = 0, gains[10];
        float root = sanitize_f32(musical_root_hz, 136.1f);
        if (root <= 10)
            root = 136.1f;
        constexpr float trim[] = {1, 1, 1, .86f, .22f, .78f, .95f, .8f, .86f, .54f};
        constexpr float mid[] = {.05f, .05f, .05f, .16f, .12f, .07f, .14f, .08f, .08f, .12f};
        constexpr float max[] = {.14f, .15f, .15f, .26f, .22f, .17f, .24f, .22f, .2f, .24f};
        for (unsigned i = 0; i < 10; ++i) {
            float f = unit_param(c.atmos_level[i]);
            gains[i] = f > .005f ? pow_f(f, 1.25f) : 0;
            power += gains[i] * gains[i];
            float tone = effective(c.atmos_tone[i], c.noise_warmth);
            float motion = effective(c.atmos_motion[i], c.noise_motion);
            swell[i] = motion <= .5f ? mid[i] * maxf(0, motion - .02f) / .48f
                                     : mid[i] + (max[i] - mid[i]) * (2 * motion - 1);
            if (i >= 3)
                atmos[i - 3].configure(tone, motion, root);
            else if (changed || colors[i].last_tone != tone) {
                if (!have_master) {
                    master.set(sr, route, tilt, calibrated_age, true);
                    have_master = true;
                }
                colors[i].design(i, profile, master, sr, tone, changed);
            }
        }
        float stack = power > 1.05f ? 1 / sqrt_f(power) : 1;
        for (unsigned i = 0; i < 10; ++i)
            level[i].set_target(gains[i] * stack * trim[i]);
        meander = c.noise_meander != 0;
        until_mod = 0;
    }
    // PCM remains caller-owned until the next serialized registration/clear.
    void set_sample(int index, const float *left, const float *right, uint32_t frames,
                    float source_rate) {
        if (index >= SONE_ATMOS_RAIN && index <= SONE_ATMOS_BOWL)
            atmos[index - 3].set_sample(left, right, frames, source_rate);
    }
    void clear_samples() {
        for (auto &a : atmos)
            a.set_sample(nullptr, nullptr, 0, 0);
    }
    void process(float &out_spectral_l, float &out_spectral_r, float &out_atmos_l, float &out_atmos_r) {
        out_spectral_l = out_spectral_r = out_atmos_l = out_atmos_r = 0;
        if (until_mod == 0) {
            update_motion();
            until_mod = 64;
        }
        --until_mod;
        t += 1. / sr;
        age += 1. / sr;
        for (unsigned i = 0; i < 10; ++i) {
            float gain = level[i].next() * modulation[i];
            if (gain <= 1e-8f)
                continue;
            float l, r;
            if (i < 3) {
                colors[i].process(l, r);
                out_spectral_l += gain * l;
                out_spectral_r += gain * r;
            } else {
                atmos[i - 3].process(l, r);
                out_atmos_l += gain * l;
                out_atmos_r += gain * r;
            }
        }
    }
};

} // namespace sone
