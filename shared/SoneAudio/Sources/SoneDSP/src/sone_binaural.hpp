#pragma once
#include "../include/sone_dsp.h"
#include "sone_biquad.hpp"
#include "sone_rng.hpp"

namespace sone {

class BinauralEngine {
    struct Ear {
        CyclePhase main_phase, sub_phase;
        Rng rng;
        KelletPink pink;
        Biquad hp[2], velvet_lp;
    } ear[2];
    CyclePhase common_main, common_sub, pulse, breath_a, breath_b;
    SmoothedParam carrier, beat, velvet, iso, level;
    double sr = 48000, age = 0;
    float last_age = -1, root = 196, manual_carrier = 196;
    unsigned slot = 0;
    int route = SONE_ROUTE_AUTO;
    bool locked = false, velvet_style = true, speaker_pulse = false;

    float anchor() const {
        float base = manual_carrier;
        if (locked) {
            constexpr double ratios[] = {1, 1.5, 4. / 3};
            float anchors[3]{};
            unsigned n = 0;
            for (double ratio : ratios) {
                double f = root * ratio;
                while (f < 140)
                    f *= 2;
                while (f > 240)
                    f *= .5;
                if (f >= 140)
                    anchors[n++] = static_cast<float>(f);
            }
            base = n ? anchors[velvet_style ? slot % n : 0] : 196;
        }
        // D9 fix: lift speaker-isochronic carrier cleanly above small-driver HP corners
        // (phone >= 670 Hz, laptop >= 272 Hz) while preserving exact musical octave lock!
        if (speaker_pulse) {
            float min_speaker_hz = route == SONE_ROUTE_PHONE ? 670.0f
                                 : (route == SONE_ROUTE_LAPTOP || route == SONE_ROUTE_SPEAKERS) ? 272.0f
                                 : 0.0f;
            if (min_speaker_hz > 0.0f) {
                double f = base;
                while (f < min_speaker_hz && f < 1600.0)
                    f *= 2.0;
                base = static_cast<float>(f);
            }
        }
        return base;
    }

public:
    void init(float rate, uint64_t seed = 1) {
        *this = {};
        sr = audio_rate(rate);
        carrier.reset(196);
        beat.reset(10);
        carrier.set_time_constant(.16f, sr);
        beat.set_time_constant(.08f, sr);
        velvet.set_time_constant(.08f, sr);
        iso.set_time_constant(.08f, sr);
        level.set_time_constant(.045f, sr);
        for (unsigned i = 0; i < 2; ++i) {
            Ear &e = ear[i];
            e.rng.seed(seed, i ? 0x27182818 : 0x31415926);
            e.hp[0].set_highpass(310, .541196100146, sr);
            e.hp[1].set_highpass(310, 1.30656296488, sr);
            e.velvet_lp.set_lowpass(560, kInvSqrt2, sr);
        }
    }
    void configure(const SoneEngineConfig &c, float musical_root_hz) {
        root = clampf(sanitize_f32(musical_root_hz, 196), 10, 4000);
        if (musical_root_hz <= 10)
            root = 196;
        manual_carrier = clampf(sanitize_f32(c.binaural_carrier_hz, 196), 100, 350);
        locked = c.binaural_harmonic_lock != 0;
        velvet_style = c.binaural_tone_style == SONE_TONE_VELVET;
        route = c.output_route;
        bool speaker = route == SONE_ROUTE_LAPTOP || route == SONE_ROUTE_PHONE ||
                       route == SONE_ROUTE_SPEAKERS;
        float raw_beat = c.arc_beat_override_hz > 0 ? c.arc_beat_override_hz : c.binaural_beat_hz;
        float clamped_beat = clampf(sanitize_f32(raw_beat, 10), 1, 45);
        // D7 fix: in Velvet Auto mode on headphones, Gamma (> 26 Hz) smoothly uses 90-deg
        // quadrature AM delivery so Lucid 40 Hz avoids a dissonant minor-third ear pitch split.
        bool auto_gamma_am = c.binaural_delivery == SONE_DELIVERY_AUTO && !speaker &&
                             velvet_style && clamped_beat > 26.0f;
        speaker_pulse = c.binaural_delivery == SONE_DELIVERY_ISOCHRONIC ||
                        (c.binaural_delivery == SONE_DELIVERY_AUTO && speaker) ||
                        auto_gamma_am;
        float stamp = clampf(sanitize_f32(c.session_age_sec), 0, 1e9f);
        if (stamp != last_age) {
            age = stamp;
            last_age = stamp;
        }
        slot = static_cast<unsigned>(age / 320);
        float target_carrier = anchor();
        carrier.set_target(target_carrier);
        double lp_hz = speaker_pulse ? maxd(560.0, static_cast<double>(target_carrier) * 2.2) : 560.0;
        for (unsigned i = 0; i < 2; ++i)
            ear[i].velvet_lp.set_lowpass(lp_hz, kInvSqrt2, sr);
        beat.set_target(clamped_beat);
        velvet.set_target(velvet_style ? 1 : 0);
        iso.set_target(speaker_pulse ? 1 : 0);
        bool tuck = c.music_source == SONE_SOURCE_AMBIENT || c.music_volume < .28f;
        level.set_target(c.binaural_enabled
                             ? .2f * pow_f(unit_param(c.binaural_volume), 1.85f) * (tuck ? .7943f : 1) *
                                   (velvet_style ? .96f : 1) * (speaker_pulse ? 1.12f : 1)
                             : 0);
    }
    int delivery_mode() const {
        return speaker_pulse ? SONE_DELIVERY_ISOCHRONIC : SONE_DELIVERY_BINAURAL;
    }
    float carrier_hz() const { return carrier.current; }
    float beat_hz() const { return beat.current; }
    float left_ear_hz() const { return carrier_hz() - (speaker_pulse ? 0 : .5f * beat_hz()); }
    float right_ear_hz() const { return carrier_hz() + (speaker_pulse ? 0 : .5f * beat_hz()); }

    void process(float &l, float &r) {
        age += 1 / sr;
        if (age >= (slot + 1) * 320.) {
            ++slot;
            carrier.set_target(anchor());
        }
        double f = carrier.next(), b = beat.next(), mix = iso.next(), v = velvet.next();
        double common_m = kTwoPi * common_main.next(f / sr);
        double common_s = kTwoPi * common_sub.next(f * .5 / sr);
        double gamma = clampd((b - 26) / 14, 0, 1);
        gamma *= gamma * (3 - 2 * gamma);
        double depth = (.44 - .10 * v) * (1 - .45 * gamma);
        double p_cycle = pulse.next(b / sr);
        double pulse_l = 1 - depth * (1 - cos_d(kTwoPi * p_cycle));
        // Quadrature 90-deg offset on headphones Gamma AM; mono in-phase on speaker routes
        bool is_speaker_route = route == SONE_ROUTE_LAPTOP || route == SONE_ROUTE_PHONE ||
                                route == SONE_ROUTE_SPEAKERS;
        double pulse_r = is_speaker_route
            ? pulse_l
            : (1 - depth * (1 - cos_d(kTwoPi * p_cycle + kHalfPi)));
        double amplitude =
            level.next() * (1 + v * (.032 * breath_a.sine(.043 / sr) + .022 * breath_b.sine(.067 / sr)));
        float out[2];
        for (unsigned i = 0; i < 2; ++i) {
            Ear &e = ear[i];
            double sign = i ? .5 : -.5;
            double pm = kTwoPi * e.main_phase.next(maxd(40.0, f + sign * b) / sr);
            // D8 fix: sub-octave carries the EXACT same target beat frequency (c/2 +/- b/2), not b/2!
            double ps = kTwoPi * e.sub_phase.next(maxd(30.0, f * .5 + sign * b) / sr);
            double pg = i ? pulse_r : pulse_l;
            double fundamental = (1 - mix) * sin_d(pm) + mix * pg * sin_d(common_m);
            double sub = (1 - mix) * sin_d(ps) + mix * pg * sin_d(common_s);
            float pink = e.hp[1].process(e.hp[0].process(e.pink.process(e.rng.next_bipolar())));
            float soft = e.velvet_lp.process(static_cast<float>(fundamental + .126 * sub + .024 * pink));
            out[i] =
                sanitize_f32(static_cast<float>(amplitude * (fundamental + v * (soft - fundamental))));
        }
        l = out[0];
        r = out[1];
    }
};

} // namespace sone
