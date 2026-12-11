#pragma once

#include <stdint.h>
#include <stddef.h>
#include "../include/sone_dsp.h"
#include "sone_math.hpp"
#include "sone_rng.hpp"
#include "sone_instruments.hpp"

/*
 * sone_composer.hpp — the generative musical brain.
 *
 * Time is kept in seconds (double) and advances in 16th-note steps. All random
 * draws happen in step and phrase handlers, never per block, so the event
 * stream for one seed is the same at every sample rate and block size.
 *
 * Call order per render block:
 *   composer.advance_block(num_frames, cfg, inst);   // BEFORE the block's frames
 *   for each frame: inst.process(...);
 * advance_block schedules the notes of the NEXT 16th step with a frame delay,
 * so micro-timing (swing, pocket, ensemble drift) is sample accurate.
 *
 * Structure:  world (12 tonics x 9 modes) -> piece (ensemble, themes, motifs,
 * section plan) -> phrase (4..8 bars: chords, bass line, voicings, melody) ->
 * step (comp, bass, drums, melody, pads).
 */

namespace sone {

class GenerativeComposer {
public:
    /* Room and tape profile of the current ensemble (smoothed). The engine
     * passes these to HadamardReverb::set_params and TapeWarmth::set_params. */
    float out_reverb_rt60;
    float out_reverb_shimmer;
    float out_tape_drive;
    float out_tape_wow;
    float out_reverb_predelay_ms;
    float out_reverb_damping_hz;
    float out_tape_cutoff_hz;

    void init(float sample_rate, uint64_t seed) {
        mem_zero(this, sizeof(*this));
        sr_ = audio_rate(sample_rate);
        /* Rng::seed sets bit 0 of its input, so seeds 2k and 2k+1 would give the
         * same session. The mixer spreads every seed bit first. */
        seed_ = mix64(seed);
        rng_world_.seed(seed_, 0x776F726C64ull);
        rng_time_.seed(seed_, 0x74696D65ull);
        rng_pad_.seed(seed_, 0x70616473ull);
        rng_human_.seed(seed_, 0x68756D61ull);
        bpm_ = 72.0f;
        c_.mode = SONE_MODE_FOCUS;
        c_.source = SONE_SOURCE_HYBRID;
        c_.bpm = 72.0f;
        c_.brightness = 0.5f;
        c_.hybrid = 0.5f;
        c_.drums = true;
        c_.melody = true;
        c_.playing = true;
        c_.volume = 1.0f;
        sig_ = 0xFFFFFFFFu;
        build_tonnetz();
        const EnsDef& e = kEns[eFelt];
        out_reverb_rt60 = e.rt60;
        out_reverb_shimmer = e.shimmer;
        out_tape_drive = e.drive;
        out_tape_wow = e.wow;
        out_reverb_predelay_ms = e.predelay;
        out_reverb_damping_hz = e.damping;
        out_tape_cutoff_hz = e.tape_cut;
        static constexpr float kPadStart[kPads] = {45.0f, 57.0f, 64.0f, 71.0f};
        for (int i = 0; i < kPads; ++i) {
            pad_midi_[i] = kPadStart[i];
            pad_phase_[i] = 0.93f + 0.015f * i;      /* each voice starts exhaled, just before its first breath */
        }
        pos_ = -1;
        next_ready_ = false;
    }

    /* Stores the fields the composer reads. A change of mode, source, palette
     * or a legacy pin starts a bridge to a new piece. */
    void configure(const SoneEngineConfig& cfg) {
        c_.mode = cfg.mode;
        c_.source = cfg.music_source;
        c_.palette = cfg.palette;
        c_.timbre = cfg.lofi_timbre;
        c_.chapter = cfg.ambient_chapter;
        c_.groove = cfg.lofi_groove;
        c_.circadian = cfg.circadian_phase;
        c_.route = cfg.output_route;
        c_.playing = cfg.is_playing != 0;
        c_.pressing = cfg.pressing_active != 0;
        c_.drums = cfg.drums_enabled != 0;
        c_.melody = cfg.melody_enabled != 0;
        c_.locked = cfg.user_locked_key != 0;
        c_.rhythm_lock = cfg.neural_rhythm_lock != 0;
        c_.key_index = ((cfg.key_index % 4) + 4) % 4;
        c_.bpm = clampf(sanitize_f32(cfg.bpm, 72.0f), 40.0f, 140.0f);
        c_.brightness = unit_param(cfg.brightness);
        c_.hybrid = unit_param(cfg.hybrid_balance);
        c_.volume = sanitize_f32(cfg.music_volume);
        c_.pressing_root = sanitize_f32(cfg.pressing_root_hz);
        const uint32_t sig = static_cast<uint32_t>(c_.mode) | (static_cast<uint32_t>(c_.source) << 4) |
            (static_cast<uint32_t>(c_.palette) << 8) | (static_cast<uint32_t>(c_.timbre) << 12) |
            (static_cast<uint32_t>(c_.chapter) << 16) | (static_cast<uint32_t>(c_.locked ? 1 + c_.key_index : 0) << 20) |
            (static_cast<uint32_t>(c_.source == SONE_SOURCE_HYBRID ? c_.hybrid * 4.0f + 0.5f : 0.0f) << 24);
        if (sig != sig_) {
            if (started_ && sig_ != 0xFFFFFFFFu) { cfg_pending_ = true; cfg_change_time_ = time_; }
            sig_ = sig;
        }
        if (!started_) bpm_ = c_.bpm;
    }

    /* Starts a smooth bridge to a new piece at the end of the current bar. */
    void trigger_next_variation() { if (started_) want_bridge_ = true; }

    void advance_block(uint32_t num_frames, const SoneEngineConfig& cfg, InstrumentEngine& inst) {
        configure(cfg);
        /* The music stops for a pause, PURE mode, an external pressing stream, and
         * a music volume of zero (the same rule as the legacy engine). */
        const bool run = c_.playing && !c_.pressing && c_.mode != SONE_MODE_PURE && c_.volume > 0.001f;
        if (!run) {
            if (running_) {
                inst.all_notes_off();
                inst.set_pedal_down(false, 48.0f + static_cast<float>(cur_piece().tonic));
                running_ = false;
            }
            for (int i = 0; i < kPads; ++i) inst.set_pad_target(i, pad_midi_[i], c_.brightness, false, 0.0f);
            return;
        }
        if (!started_) start_session();
        if (!running_) {
            running_ = true;
            next_step_time_ = time_;      /* resume on the next frame */
        }
        const double t0 = time_;
        const double t1 = t0 + static_cast<double>(num_frames) / sr_;
        for (int guard = 0; guard < 8 && next_step_time_ < t1; ++guard) {
            double off = (next_step_time_ - t0) * sr_;
            if (off < 0.0) off = 0.0;
            /* A settings change starts a bridge after the settings stay the same
             * for 1.6 s, so one slider movement gives one bridge. */
            if (cfg_pending_ && next_step_time_ >= cfg_change_time_ + 1.6) {
                cfg_pending_ = false;
                cfg_bridge_ = true;
            }
            bpm_ += (c_.bpm - bpm_) * 0.25f;
            step_sec_ = 15.0f / bpm_;
            on_step(static_cast<uint32_t>(off), inst);
            next_step_time_ += static_cast<double>(step_sec_);
        }
        time_ = t1;
        update_pads(inst, static_cast<float>(num_frames) / sr_);
        update_room(static_cast<float>(num_frames) / sr_);
    }

    /* Buffers may be null. Labels: chord "Dm9/F", key "D Dorian", modal family
     * (the four legacy family ids), phase "Hearth - A'". */
    void get_harmony_telemetry(
        float& root_hz,
        char* chord_buf, size_t chord_cap,
        char* key_buf, size_t key_cap,
        char* modal_buf, size_t modal_cap,
        char* phase_buf, size_t phase_cap
    ) const {
        const Piece& p = cur_piece();
        /* Sharp names in sharp keys (G, D, A, E, B, F# major and their modes). */
        const int parent = pc(p.tonic + kParentMajor[p.mode]);
        const char* const* name = kNoteName[(parent == 7 || parent == 2 || parent == 9 || parent == 4 || parent == 11 || parent == 6) ? 1 : 0];
        root_hz = (c_.pressing && c_.pressing_root > 0.0f) ? c_.pressing_root : midi_to_hz(48.0f + static_cast<float>(p.tonic));
        Text t{chord_buf, chord_cap, 0};
        if (started_) {
            const Chord& ch = now_chord_;
            t.add(name[ch.root]);
            t.add(kQual[ch.qual].suffix);
            if (ch.bass != ch.root) { t.add("/"); t.add(name[ch.bass]); }
        }
        t.end();
        Text k{key_buf, key_cap, 0};
        k.add(name[p.tonic]);
        k.add(" ");
        k.add(kModeName[p.mode]);
        k.end();
        static constexpr const char* kFamily[kModeCount] = {
            "lydian-major", "lydian-major", "dorian-warmth", "dorian-warmth", "velvet-minor",
            "velvet-minor", "velvet-minor", "lydian-major", "quartal-drift"
        };
        str_copy(modal_buf, modal_cap, kFamily[p.mode]);
        Text f{phase_buf, phase_cap, 0};
        f.add(kEns[p.ens].name);
        f.add(" - ");
        f.add(kSecName[started_ ? ph_[cur_].sec : sIntro]);
        f.end();
    }

    /* With neural_rhythm_lock on, returns the tempo subdivision nearest to
     * requested_hz when it is within +/-12 %. Otherwise returns requested_hz.
     * PURE mode has no musical clock, so it returns requested_hz. */
    float get_rhythm_locked_am_hz(float requested_hz, int mode) const {
        if (!c_.rhythm_lock || mode == SONE_MODE_PURE || !is_finite_f32(requested_hz) || requested_hz <= 0.0f) return requested_hz;
        static constexpr float kRatio[] = {0.25f, 0.5f, 1.0f, 1.5f, 2.0f, 3.0f, 4.0f, 6.0f, 8.0f, 12.0f, 16.0f, 24.0f, 32.0f, 48.0f};
        const float beat = bpm_ / 60.0f;
        float best = requested_hz, best_err = 1e9f;
        for (float ratio : kRatio) {
            const float f = beat * ratio;
            const float err = absf(f - requested_hz) / requested_hz;
            if (err < best_err) { best_err = err; best = f; }
        }
        return best_err <= 0.12f ? best : requested_hz;
    }

    /* Read-only state for tests and visualizers. */
    float current_bpm() const { return bpm_; }
    int current_tonic() const { return cur_piece().tonic; }
    int current_mode() const { return cur_piece().mode; }
    int current_ensemble() const { return cur_piece().ens; }
    int current_section() const { return started_ ? ph_[cur_].sec : 0; }
    int current_phrase_bars() const { return started_ ? ph_[cur_].bars : 0; }
    uint32_t piece_index() const { return cur_piece().index; }
    uint32_t phrase_count() const { return phrase_count_; }
    uint32_t phrases_played() const { return played_count_; }
    /* Share of 16th steps in the current phrase with no melody note (0..1). */
    float current_melody_rest() const { return started_ ? ph_[cur_].rest_ratio : 1.0f; }
    bool in_bridge() const { return started_ && ph_[cur_].is_bridge; }

private:
    /* ------------------------------------------------------------- vocabulary */
    enum : uint8_t { kIonian, kLydian, kMixolydian, kDorian, kAeolian, kPhrygian, kMelodicMinor, kPentatonic, kQuartal, kModeCount };
    enum : uint8_t { qMaj7, qMaj7s11, qSix9, qDom9, qSus9, qMin9, qMin7, qMin11, qMin6, qMinMaj, qM7b5, qSus2, qAdd9, qQuartal, qMaj, qMin, kQualCount };
    enum : uint8_t { eTide, eFelt, eHearth, eLattice, eEmber, eHalo, eNocturne, kEnsCount };
    enum : uint8_t { sIntro, sA, sA1, sB, sA2, sDev, sReturn, sOutro, sBridge, kSecCount };
    enum : uint8_t { gFunctional, gModal, gTonnetz, kGenCount };
    enum : uint8_t { rDrums, rBass, rComp, rLead, rAnswer, rTexture, kRoleCount };
    enum : uint8_t { csBlock, csStabs, csArp, csLattice };
    enum : uint8_t { bsNone, bsSustain, bsSparse, bsLofi };
    enum : uint8_t { txDroplets, txFill, txSwell, txInterlock, txOffbeat };
    enum : uint8_t { dfNone, dfBoomBap, dfHalftime, dfMinimal, dfNeoSoul, dfBrush, dfShaker, kDrumFamCount };
    enum : uint8_t { vtDrop2, vtRootlessA, vtRootlessB, vtQuartal, vtSpread, kVoicingTypes };
    enum : uint8_t { cadClosed, cadHalf, cadDeceptive, cadBackdoor };
    enum : uint8_t { brPivot, brCommonTone, brTonnetz };
    enum : uint8_t { opSequence, opInversion, opRetrograde, opAugment, opFragment, opNone };
    enum : uint8_t { nfChordTone = 1, nfSecondEns = 2, nfSwap = 4 };

    static constexpr int kPads = 4;
    static constexpr int kMaxSlots = 16;
    static constexpr int kMaxNotes = 128;
    static constexpr int kMaxCand = 24;
    static constexpr int kTmpCand = 56;
    static constexpr int kLedgerPieces = 12;
    static constexpr int kLedgerGrams = 16;

    struct Chord { uint8_t root, qual, bass, fn; };
    struct QualDef { int8_t third, fifth, seventh, ninth, ext; const char* suffix; };
    struct Slot {
        Chord ch;
        uint8_t start, len;        /* 16th steps inside the phrase */
        int8_t bass_midi;
        uint8_t n, vtype;
        int8_t v[5];
        uint16_t scale;            /* pitch-class mask for melody over this chord */
    };
    struct PNote { uint8_t step, dur, vel, role, flags; int8_t midi; };
    struct MNote { uint8_t step, dur, acc; int8_t deg; };
    struct Motif { MNote n[12]; uint8_t count, span, cls; };
    struct SecPlan { uint8_t sec, phrases; };
    struct Phrase {
        Slot slots[kMaxSlots];
        PNote notes[kMaxNotes];
        uint8_t drum[4][16];
        uint8_t comp[16];
        uint8_t bass[16];
        uint8_t n_slots, n_notes, bars, sec, piece, piece2, switch_step, drum_fam, drum_mask, bridge_type;
        bool last_in_section, is_bridge;
        float energy, rest_ratio;
    };
    struct Piece {
        uint8_t tonic, mode, ens, groove, piano_style, gen[2], n_theme[2], n_secs;
        Chord theme[2][kMaxSlots];
        Motif motif[2];
        SecPlan secs[12];
        Rng r_form, r_harm, r_bass, r_voice, r_motif, r_groove;
        uint32_t index;
    };
    struct EnsDef {
        const char* name;
        uint8_t comp, comp_style, lead, answer, bass, bass_style, tex, tex_style, drum_fam, chord_steps;
        int8_t comp_lo, comp_hi, lead_center, answer_center, tex_center;
        float motion, pad_level;
        uint8_t pad_breath;        /* bit i set: pad voice i is a breath pad */
        float swing, wet;
        float rt60, shimmer, drive, wow, predelay, damping, tape_cut;
        float type_bias[kVoicingTypes];
    };
    struct Cfg {
        int mode, source, palette, timbre, chapter, groove, circadian, route, key_index;
        bool playing, pressing, drums, melody, locked, rhythm_lock;
        float bpm, brightness, hybrid, pressing_root, volume;
    };
    struct Text {
        char* buf; size_t cap; size_t len;
        void add(const char* s) {
            if (!buf || cap == 0 || !s) return;
            while (*s && len + 1 < cap) buf[len++] = *s++;
        }
        void end() { if (buf && cap > 0) buf[len < cap ? len : cap - 1] = '\0'; }
    };

    /* ----------------------------------------------------------------- tables */
    static constexpr const char* kNoteName[2][12] = {
        {"C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"},
        {"C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"}
    };
    /* Semitones from the mode tonic up to the tonic of its parent major key. */
    static constexpr int8_t kParentMajor[kModeCount] = {0, 7, 5, 10, 3, 8, 3, 0, 10};
    static constexpr const char* kModeName[kModeCount] = {
        "Ionian", "Lydian", "Mixolydian", "Dorian", "Aeolian", "Phrygian", "Melodic Minor", "Open Pentatonic", "Quartal"
    };
    static constexpr const char* kSecName[kSecCount] = {"Intro", "A", "A'", "B", "A''", "Dev", "Return", "Outro", "Bridge"};
    /* Parent scales. Lydian has a true #4. Pentatonic and Quartal use a parent
     * scale for chord building and a narrower mask for melody. */
    static constexpr int8_t kScale[kModeCount][7] = {
        {0, 2, 4, 5, 7, 9, 11}, {0, 2, 4, 6, 7, 9, 11}, {0, 2, 4, 5, 7, 9, 10}, {0, 2, 3, 5, 7, 9, 10}, {0, 2, 3, 5, 7, 8, 10},
        {0, 1, 3, 5, 7, 8, 10}, {0, 2, 3, 5, 7, 9, 11}, {0, 2, 4, 5, 7, 9, 11}, {0, 2, 3, 5, 7, 9, 10}
    };
    static constexpr uint16_t kMelodyMask[kModeCount] = {
        0xAB5, 0xAD5, 0x6B5, 0x6AD, 0x5AD, 0x5AB, 0xAAD, 0x295, 0x4AD
    };
    static constexpr QualDef kQual[kQualCount] = {
        {4, 7, 11, 14, 21, "maj7"}, {4, 7, 11, 14, 18, "maj7#11"}, {4, 7, 9, 14, -1, "6/9"}, {4, 7, 10, 14, 21, "9"},
        {5, 7, 10, 14, -1, "9sus4"}, {3, 7, 10, 14, 17, "m9"}, {3, 7, 10, 17, -1, "m7"}, {3, 7, 10, 14, 17, "m11"},
        {3, 7, 9, 14, -1, "m6"}, {3, 7, 11, 14, -1, "m(maj7)"}, {3, 6, 10, 17, -1, "m7b5"}, {2, 7, -1, 14, -1, "sus2"},
        {4, 7, -1, 14, -1, "add9"}, {5, 7, 10, 15, -1, "7sus4"}, {4, 7, -1, 14, -1, ""}, {3, 7, -1, 14, -1, "m"}
    };
    /* Functional degrees per mode: tonic / predominant / dominant (-1 = none). */
    static constexpr int8_t kFn[kModeCount][3][3] = {
        {{0, 5, 2}, {1, 3, -1}, {4, -1, -1}}, {{0, 5, 2}, {1, 6, -1}, {4, -1, -1}}, {{0, 5, -1}, {3, 1, -1}, {6, 4, -1}},
        {{0, 2, -1}, {3, 1, -1}, {4, 6, -1}}, {{0, 2, 5}, {3, 5, -1}, {4, 6, -1}}, {{0, 2, -1}, {3, 5, -1}, {1, 6, -1}},
        {{0, -1, -1}, {3, 1, -1}, {4, -1, -1}}, {{0, 5, -1}, {1, 3, -1}, {4, -1, -1}}, {{0, 2, -1}, {3, 1, -1}, {4, 6, -1}}
    };
    static constexpr bool kMinorFamily[kModeCount] = {false, false, false, true, true, true, true, false, true};
    /* Warm 5-note singing pentatonic core per mode (zero harsh avoid-note clashes!). */
    static constexpr uint16_t kPentaCore[kModeCount] = {
        0x295, /* Ionian: 0,2,4,7,9 (major pentatonic) */
        0x295, /* Lydian: 0,2,4,7,9 (major pentatonic; #4 is subtle color only) */
        0x295, /* Mixolydian: 0,2,4,7,9 */
        0x4A9, /* Dorian: 0,3,5,7,10 (minor pentatonic) */
        0x4A9, /* Aeolian: 0,3,5,7,10 (minor pentatonic) */
        0x4A9, /* Phrygian: 0,3,5,7,10 */
        0x4A9, /* MelodicMinor: 0,3,5,7,10 */
        0x295, /* Pentatonic: 0,2,4,7,9 */
        0x4A9  /* Quartal: 0,3,5,7,10 */
    };
    /* Emotional 4-chord Lofi Girl & Melodic-Chill progressions per mode (100% consonant!). */
    struct VC { int8_t off; uint8_t q; };
    static constexpr VC kVamp[kModeCount][6][4] = {
        /* Ionian (Warm Nostalgic Major — Porter Robinson / Kupla / Lofi Girl canon) */
        {{{5, qMaj7}, {7, qAdd9}, {4, qMin7}, {9, qMin9}},      /* IVmaj7 -> Vadd9 -> iii7 -> vi9 (Royal Road!) */
         {{9, qMin9}, {5, qMaj7}, {0, qAdd9}, {7, qSus9}},      /* vi9 -> IVmaj7 -> Iadd9 -> Vsus9 (Melodic anthem) */
         {{0, qAdd9}, {7, qAdd9}, {9, qMin9}, {5, qMaj7}},      /* Iadd9 -> Vadd9 -> vi9 -> IVmaj7 (Warm ballad) */
         {{2, qMin9}, {7, qSus9}, {0, qMaj7}, {9, qMin9}},      /* ii9 -> Vsus9 -> Imaj7 -> vi9 (Classic lofi) */
         {{5, qMaj7}, {0, qMaj7}, {7, qAdd9}, {9, qMin9}},      /* IVmaj7 -> Imaj7 -> Vadd9 -> vi9 (Golden sunset) */
         {{0, qMaj7}, {4, qMin7}, {9, qMin9}, {5, qMaj7}}},     /* Imaj7 -> iii7 -> vi9 -> IVmaj7 (Sunlit morning) */
        /* Lydian (Dreamy Floating Major) */
        {{{0, qMaj7}, {2, qAdd9}, {9, qMin9}, {7, qAdd9}},      /* Imaj7 -> IIadd9 -> vi9 -> Vadd9 */
         {{0, qMaj7}, {2, qAdd9}, {4, qMin7}, {9, qMin9}},      /* Imaj7 -> IIadd9 -> iii7 -> vi9 */
         {{0, qSix9}, {7, qAdd9}, {2, qAdd9}, {0, qMaj7}},      /* I6/9 -> Vadd9 -> IIadd9 -> Imaj7 */
         {{9, qMin9}, {2, qAdd9}, {0, qMaj7}, {7, qSus9}},      /* vi9 -> IIadd9 -> Imaj7 -> Vsus9 */
         {{0, qMaj7}, {4, qMin7}, {2, qAdd9}, {9, qMin9}},      /* Imaj7 -> iii7 -> IIadd9 -> vi9 */
         {{2, qAdd9}, {9, qMin9}, {0, qMaj7}, {7, qAdd9}}},     /* IIadd9 -> vi9 -> Imaj7 -> Vadd9 */
        /* Mixolydian (Warm Sunlit Gold) */
        {{{0, qAdd9}, {10, qMaj7}, {5, qMaj7}, {0, qSix9}},     /* Iadd9 -> bVIImaj7 -> IVmaj7 -> I6/9 */
         {{0, qSix9}, {7, qMin9}, {5, qMaj7}, {10, qAdd9}},     /* I6/9 -> v9 -> IVmaj7 -> bVIIadd9 */
         {{5, qMaj7}, {10, qAdd9}, {0, qAdd9}, {7, qMin9}},     /* IVmaj7 -> bVIIadd9 -> Iadd9 -> v9 */
         {{9, qMin9}, {5, qMaj7}, {10, qAdd9}, {0, qAdd9}},     /* vi9 -> IVmaj7 -> bVIIadd9 -> Iadd9 */
         {{0, qAdd9}, {5, qMaj7}, {10, qMaj7}, {5, qSix9}},     /* Iadd9 -> IVmaj7 -> bVIImaj7 -> IV6/9 */
         {{10, qMaj7}, {5, qMaj7}, {0, qAdd9}, {7, qMin7}}},    /* bVIImaj7 -> IVmaj7 -> Iadd9 -> v7 */
        /* Dorian (Warm Soulful Evening Lofi) */
        {{{0, qMin9}, {5, qAdd9}, {10, qMaj7}, {0, qMin9}},     /* i9 -> IVadd9 -> bVIImaj7 -> i9 */
         {{0, qMin9}, {3, qMaj7}, {5, qAdd9}, {10, qMaj7}},     /* i9 -> bIIImaj7 -> IVadd9 -> bVIImaj7 */
         {{2, qMin7}, {5, qAdd9}, {0, qMin9}, {10, qMaj7}},     /* ii7 -> IVadd9 -> i9 -> bVIImaj7 */
         {{3, qMaj7}, {5, qAdd9}, {0, qMin9}, {2, qMin7}},      /* bIIImaj7 -> IVadd9 -> i9 -> ii7 */
         {{0, qMin9}, {5, qSix9}, {2, qMin7}, {10, qMaj7}},     /* i9 -> IV6/9 -> ii7 -> bVIImaj7 */
         {{10, qMaj7}, {5, qAdd9}, {3, qMaj7}, {0, qMin9}}},    /* bVIImaj7 -> IVadd9 -> bIIImaj7 -> i9 */
        /* Aeolian (Emotional Melodic Minor — Sleepermane / Purrple Cat / Seven Lions acoustic) */
        {{{0, qMin9}, {8, qMaj7}, {3, qMaj7}, {10, qAdd9}},     /* i9 -> bVImaj7 -> bIIImaj7 -> bVIIadd9 */
         {{8, qMaj7}, {10, qAdd9}, {0, qMin9}, {3, qMaj7}},     /* bVImaj7 -> bVIIadd9 -> i9 -> bIIImaj7 */
         {{0, qMin9}, {10, qAdd9}, {8, qMaj7}, {5, qMin9}},     /* i9 -> bVIIadd9 -> bVImaj7 -> iv9 */
         {{5, qMin9}, {8, qMaj7}, {0, qMin9}, {10, qAdd9}},     /* iv9 -> bVImaj7 -> i9 -> bVIIadd9 */
         {{8, qMaj7}, {3, qMaj7}, {10, qAdd9}, {0, qMin9}},     /* bVImaj7 -> bIIImaj7 -> bVIIadd9 -> i9 */
         {{0, qMin9}, {5, qMin9}, {8, qMaj7}, {10, qSus9}}},    /* i9 -> iv9 -> bVImaj7 -> bVIIsus9 */
        /* Phrygian (unused in auto, kept consonant if ever forced) */
        {{{0, qMin7}, {10, qMin7}, {8, qMaj7}, {5, qMin9}},
         {{0, qMin9}, {8, qMaj7}, {3, qMaj7}, {10, qAdd9}},
         {{0, qMin7}, {5, qMin9}, {8, qMaj7}, {10, qMin7}},
         {{0, qMin9}, {8, qMaj7}, {3, qMaj7}, {10, qAdd9}},
         {{0, qMin7}, {10, qMin7}, {8, qMaj7}, {5, qMin9}},
         {{0, qMin7}, {5, qMin9}, {8, qMaj7}, {10, qMin7}}},
        /* MelodicMinor (unused in auto, kept consonant) */
        {{{0, qMin9}, {5, qAdd9}, {3, qMaj7}, {10, qAdd9}},
         {{0, qMin9}, {2, qMin7}, {5, qAdd9}, {0, qMin9}},
         {{0, qMin9}, {5, qAdd9}, {7, qMin7}, {0, qMin9}},
         {{0, qMin9}, {5, qAdd9}, {3, qMaj7}, {10, qAdd9}},
         {{0, qMin9}, {2, qMin7}, {5, qAdd9}, {0, qMin9}},
         {{0, qMin9}, {5, qAdd9}, {7, qMin7}, {0, qMin9}}},
        /* Open Pentatonic (Airy, Pure, Zero Tension) */
        {{{0, qAdd9}, {9, qMin7}, {5, qMaj7}, {7, qSus2}},
         {{9, qMin7}, {5, qMaj7}, {0, qAdd9}, {7, qSus2}},
         {{0, qSix9}, {2, qMin7}, {9, qMin7}, {7, qSus2}},
         {{5, qMaj7}, {0, qAdd9}, {9, qMin7}, {7, qSus2}},
         {{0, qAdd9}, {7, qSus2}, {9, qMin7}, {5, qMaj7}},
         {{0, qSix9}, {9, qMin7}, {2, qMin7}, {7, qSus2}}},
        /* Quartal (unused in auto, kept consonant) */
        {{{0, qMin9}, {5, qAdd9}, {10, qMaj7}, {0, qMin9}},
         {{0, qMin9}, {3, qMaj7}, {5, qAdd9}, {10, qMaj7}},
         {{0, qMin9}, {5, qAdd9}, {2, qMin7}, {10, qMaj7}},
         {{0, qMin9}, {5, qAdd9}, {10, qMaj7}, {0, qMin9}},
         {{0, qMin9}, {3, qMaj7}, {5, qAdd9}, {10, qMaj7}},
         {{0, qMin9}, {5, qAdd9}, {2, qMin7}, {10, qMaj7}}}
    };
    static constexpr EnsDef kEns[kEnsCount] = {
        {"Tide", HARP, csArp, VIBRAPHONE, CHAMBER_CELLO, SUB_BASS, bsSustain, CELESTA, txDroplets, dfNone, 32,
            48, 76, 72, 55, 74, 0.00f, 1.00f, 0x0C, 0.00f, 1.15f, 5.4f, 0.28f, 0.16f, 0.00f, 30.0f, 4400.0f, 11500.0f, {0.5f, 0.0f, 0.0f, 0.0f, -5.0f}},
        {"Felt", FELT_PIANO, csBlock, FELT_PIANO, CHAMBER_CELLO, UPRIGHT_BASS, bsSparse, HARP, txFill, dfNone, 16,
            45, 72, 72, 55, 69, 0.30f, 0.42f, 0x0F, 0.00f, 0.78f, 3.0f, 0.05f, 0.16f, 0.00f, 26.0f, 5400.0f, 13000.0f, {-1.5f, 1.0f, 1.0f, 2.5f, -5.0f}},
        {"Hearth", WURLITZER, csStabs, FELT_PIANO, NYLON_GUITAR, UPRIGHT_BASS, bsLofi, KALIMBA, txFill, dfBrush, 16,
            48, 72, 71, 67, 74, 0.82f, 0.28f, 0x00, 0.11f, 0.68f, 2.2f, 0.00f, 0.28f, 0.00f, 24.0f, 5600.0f, 11500.0f, {-1.5f, 0.5f, 0.5f, 2.0f, -3.5f}},
        {"Lattice", MARIMBA, csLattice, VIBRAPHONE, KALIMBA, SUB_BASS, bsSustain, VIBRAPHONE, txInterlock, dfShaker, 16,
            50, 74, 72, 71, 72, 0.50f, 0.32f, 0x0A, 0.00f, 0.78f, 2.8f, 0.12f, 0.14f, 0.00f, 24.0f, 6200.0f, 13500.0f, {0.0f, 0.0f, 0.0f, -1.0f, -1.5f}},
        {"Ember", MODELED_RHODES, csStabs, FELT_PIANO, VIBRAPHONE, UPRIGHT_BASS, bsLofi, NYLON_GUITAR, txOffbeat, dfBoomBap, 16,
            48, 72, 72, 74, 64, 1.00f, 0.24f, 0x00, 0.14f, 0.64f, 2.0f, 0.00f, 0.32f, 0.00f, 22.0f, 5400.0f, 11000.0f, {-1.5f, 0.5f, 0.5f, 2.0f, -3.5f}},
        {"Halo", HARP, csArp, VIBRAPHONE, CELESTA, SUB_BASS, bsSustain, CHAMBER_CELLO, txSwell, dfNone, 32,
            50, 75, 72, 74, 52, 0.12f, 1.00f, 0x0F, 0.00f, 1.10f, 5.4f, 0.34f, 0.12f, 0.00f, 32.0f, 5800.0f, 13000.0f, {0.5f, 0.0f, 0.0f, 0.5f, -5.0f}},
        {"Nocturne", FELT_PIANO, csBlock, FELT_PIANO, MODELED_RHODES, UPRIGHT_BASS, bsSparse, CHAMBER_CELLO, txSwell, dfBrush, 16,
            45, 72, 72, 69, 55, 0.62f, 0.32f, 0x03, 0.08f, 0.78f, 2.8f, 0.04f, 0.20f, 0.00f, 26.0f, 5200.0f, 12500.0f, {-1.5f, 1.0f, 1.0f, 2.5f, -5.0f}}
    };
    /* Ensemble weight per SoneMode (PURE, RELAX, FOCUS, ADHD_BETA, ADHD_GAMMA). */
    static constexpr float kEnsMode[5][kEnsCount] = {
        {1.0f, 1.0f, 1.0f, 1.0f, 1.0f, 1.0f, 1.0f},
        {0.95f, 1.00f, 0.35f, 0.25f, 0.20f, 0.85f, 0.70f},
        {0.45f, 0.95f, 0.85f, 0.65f, 0.80f, 0.45f, 0.85f},
        {0.15f, 0.45f, 0.90f, 0.80f, 1.00f, 0.20f, 0.60f},
        {0.30f, 0.75f, 0.60f, 0.90f, 0.75f, 0.65f, 0.55f}
    };
    /* Pure lush emotional modes only: Ionian, Lydian, gentle Mixolydian, Dorian, Aeolian, Pentatonic.
     * Phrygian, Melodic Minor, and Quartal disabled (0.0) so harmony is never sour or discordant! */
    static constexpr float kModeWeight[5][kModeCount] = {
        {1.0f, 0.8f, 0.15f, 0.8f, 1.0f, 0.0f, 0.0f, 0.6f, 0.0f},
        {0.90f, 0.95f, 0.10f, 0.65f, 0.85f, 0.0f, 0.0f, 0.75f, 0.0f},
        {1.00f, 0.75f, 0.15f, 0.85f, 1.00f, 0.0f, 0.0f, 0.55f, 0.0f},
        {1.00f, 0.55f, 0.20f, 0.80f, 1.00f, 0.0f, 0.0f, 0.45f, 0.0f},
        {0.95f, 1.00f, 0.15f, 0.60f, 0.75f, 0.0f, 0.0f, 0.65f, 0.0f}
    };
    /* Song-like melodic presence (~55-68% active melody with natural breath between phrases). */
    static constexpr float kRest[5][2] = {{0.42f, 0.56f}, {0.42f, 0.56f}, {0.34f, 0.48f}, {0.26f, 0.40f}, {0.30f, 0.44f}};
    static constexpr float kEnergy[kSecCount] = {0.45f, 0.65f, 0.74f, 0.84f, 0.72f, 0.86f, 0.78f, 0.48f, 0.42f};
    /* Drum skeletons: 9..5 = fixed hit, 4..1 = ghost probability, 0 = empty.
     * Lanes: kick, snare/rim/tap, hat/swirl, shaker/open hat. */
    static constexpr uint8_t kSkel[kDrumFamCount][4][16] = {
        {{0}, {0}, {0}, {0}},
        {{9, 0, 0, 0, 0, 0, 0, 2, 0, 0, 6, 0, 0, 0, 0, 1}, {0, 0, 0, 0, 9, 0, 0, 1, 0, 1, 0, 0, 9, 0, 0, 1},
         {7, 0, 5, 0, 7, 0, 5, 1, 7, 0, 5, 0, 7, 0, 5, 2}, {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0}},
        {{9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0}, {0, 0, 0, 0, 0, 0, 0, 0, 9, 0, 0, 0, 0, 0, 1, 0},
         {6, 0, 0, 0, 5, 0, 0, 0, 6, 0, 0, 0, 5, 0, 2, 0}, {3, 1, 4, 1, 3, 1, 4, 1, 3, 1, 4, 1, 3, 1, 4, 1}},
        {{8, 0, 0, 0, 0, 0, 0, 0, 7, 0, 0, 0, 0, 0, 0, 0}, {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0},
         {0, 0, 5, 0, 0, 0, 5, 0, 0, 0, 5, 0, 0, 0, 5, 0}, {0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0}},
        {{9, 0, 0, 3, 0, 0, 5, 0, 0, 2, 6, 0, 0, 0, 0, 2}, {0, 0, 0, 0, 8, 0, 0, 2, 0, 1, 0, 0, 8, 0, 0, 2},
         {6, 3, 5, 3, 6, 3, 5, 3, 6, 3, 5, 3, 6, 3, 5, 3}, {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0}},
        {{6, 0, 0, 0, 0, 0, 0, 0, 2, 0, 3, 0, 0, 0, 0, 0}, {0, 0, 0, 0, 5, 0, 0, 1, 0, 0, 1, 0, 5, 0, 1, 0},
         {6, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0}, {0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 1, 0}},
        {{4, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0}, {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0},
         {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0}, {6, 0, 4, 1, 5, 0, 4, 0, 6, 0, 4, 1, 5, 0, 4, 2}}
    };
    /* Tight, cohesive pro pocket (zero sloppy hand-to-hand lag!). */
    static constexpr float kPocket[kRoleCount] = {0.0f, 0.002f, 0.003f, 0.001f, 0.003f, 0.002f};
    static constexpr float kPadCycle[kPads] = {13.7f, 19.3f, 23.9f, 31.1f};
    static constexpr float kPadCenter[kPads] = {50.0f, 57.0f, 64.0f, 71.0f};

    /* ---------------------------------------------------------------- helpers */
    static uint64_t mix64(uint64_t x) {
        x ^= x >> 30; x *= 0xBF58476D1CE4E5B9ull;
        x ^= x >> 27; x *= 0x94D049BB133111EBull;
        return x ^ (x >> 31);
    }
    static int pc(int x) { x %= 12; return x < 0 ? x + 12 : x; }
    static uint16_t bit(int p) { return static_cast<uint16_t>(1u << pc(p)); }
    static bool has(uint16_t mask, int p) { return (mask & bit(p)) != 0; }
    static uint16_t rotate(uint16_t mask, int tonic) {
        return static_cast<uint16_t>(((mask << tonic) | (mask >> (12 - tonic))) & 0xFFFu);
    }
    static uint16_t parent_mask(int tonic, int mode) {
        uint16_t m = 0;
        for (int i = 0; i < 7; ++i) m |= bit(tonic + kScale[mode][i]);
        return m;
    }
    static uint16_t chord_mask(const Chord& c) {
        const QualDef& q = kQual[c.qual];
        uint16_t m = static_cast<uint16_t>(bit(c.root) | bit(c.root + q.third) | bit(c.root + q.fifth));
        if (q.seventh >= 0) m |= bit(c.root + q.seventh);
        if (q.ninth >= 0) m |= bit(c.root + q.ninth);
        return m;
    }
    static int pick(Rng& r, const float* w, int n) {
        float total = 0.0f;
        for (int i = 0; i < n; ++i) total += w[i] > 0.0f ? w[i] : 0.0f;
        if (total <= 0.0f) return 0;
        float x = r.next_f32() * total;
        for (int i = 0; i < n; ++i) {
            const float wi = w[i] > 0.0f ? w[i] : 0.0f;
            if (x < wi) return i;
            x -= wi;
        }
        return n - 1;
    }
    static Chord make(int root, int qual, int fn = 0) {
        return Chord{static_cast<uint8_t>(pc(root)), static_cast<uint8_t>(qual), static_cast<uint8_t>(pc(root)), static_cast<uint8_t>(fn)};
    }
    /* Warm consonant chord on a scale degree (never emits harsh m7b5, m(maj7), or #11 clashes). */
    static Chord diatonic(int tonic, int mode, int degree, int fn = 0) {
        const int8_t* sc = kScale[mode];
        degree = ((degree % 7) + 7) % 7;
        const int r = sc[degree];
        const int t = pc(sc[(degree + 2) % 7] - r), f = pc(sc[(degree + 4) % 7] - r);
        const int s = pc(sc[(degree + 6) % 7] - r), n = pc(sc[(degree + 1) % 7] - r);
        int q = qAdd9;
        if (t == 4 && f == 7 && s == 11) q = qMaj7;
        else if (t == 4 && f == 7 && s == 10) q = (n == 2) ? qAdd9 : qSus9;
        else if (t == 3 && f == 7 && s == 10) q = (n == 2) ? qMin9 : qMin7;
        else if (t == 3 && f == 6) return make(tonic + sc[(degree + 2) % 7], qMin7, fn); /* substitute warm relative minor */
        else if (t == 3 && f == 7 && s == 11) q = qMin9;
        else if (t == 4) q = qAdd9;
        else q = qMin7;
        return make(tonic + r, q, fn);
    }
    const Piece& cur_piece() const { return pieces_[started_ ? ph_[cur_].piece : 0]; }
    const EnsDef& ens_of(const Phrase& ph, int step) const {
        const int p = (ph.switch_step != 255 && step >= ph.switch_step) ? ph.piece2 : ph.piece;
        return kEns[pieces_[p].ens];
    }
    bool speaker_route() const {
        return c_.route == SONE_ROUTE_LAPTOP || c_.route == SONE_ROUTE_PHONE || c_.route == SONE_ROUTE_SPEAKERS;
    }

    /* ---------------------------------------------------- neo-Riemannian space */
    /* Triad id = root + 12 * minor. Operations P, L, R, N, S. */
    static int tonnetz_op(int id, int op) {
        const int root = id % 12;
        const bool minor = id >= 12;
        static constexpr int8_t kMajor[5] = {0, 4, 9, 5, 1};
        static constexpr int8_t kMinorStep[5] = {0, 8, 3, 7, 11};
        return minor ? pc(root + kMinorStep[op]) : pc(root + kMajor[op]) + 12;
    }
    void build_tonnetz() {
        for (int a = 0; a < 24; ++a) {
            for (int b = 0; b < 24; ++b) tz_dist_[a][b] = 99;
            tz_dist_[a][a] = 0;
            int queue[24];
            int head = 0, tail = 0;
            queue[tail++] = a;
            while (head < tail) {
                const int x = queue[head++];
                for (int op = 0; op < 5; ++op) {
                    const int y = tonnetz_op(x, op);
                    if (tz_dist_[a][y] == 99) { tz_dist_[a][y] = static_cast<uint8_t>(tz_dist_[a][x] + 1); queue[tail++] = y; }
                }
            }
        }
    }
    /* Colors a bare triad with the warmest consonant extension inside the key. */
    static Chord color_triad(int id, uint16_t key) {
        const int root = id % 12;
        if (id >= 12) return make(root, has(key, root + 2) && has(key, root + 10) ? qMin9 : (has(key, root + 10) ? qMin7 : qMin));
        if (has(key, root + 11)) return make(root, qMaj7);
        return make(root, has(key, root + 2) ? qAdd9 : qMaj);
    }
    static int triad_of(const Chord& c) {
        return c.root + (kQual[c.qual].third == 3 ? 12 : 0);
    }

    /* -------------------------------------------------------- world selection */
    int pinned_ensemble() const {
        if (c_.palette >= 1 && c_.palette <= kEnsCount) return c_.palette - 1;
        const bool lofi_side = c_.source == SONE_SOURCE_LOFI || (c_.source == SONE_SOURCE_HYBRID && c_.hybrid >= 0.5f);
        if (lofi_side || c_.source == SONE_SOURCE_LOFI) {
            if (c_.timbre == SONE_TIMBRE_FELT_PIANO) return eNocturne;
            if (c_.timbre == SONE_TIMBRE_LAYERED_KEYS) return eHearth;
            if (c_.timbre == SONE_TIMBRE_DUSTY_RHODES) return eEmber;
        }
        if (!lofi_side || c_.source == SONE_SOURCE_AMBIENT) {
            switch (c_.chapter) {
                case SONE_CHAPTER_WARM_ANALOG_CLOUD: return eTide;
                case SONE_CHAPTER_FIFTHS_SHIMMER: return eHalo;
                case SONE_CHAPTER_DEEP_SUB_OCEAN: return eTide;
                case SONE_CHAPTER_CRYSTALLINE_PULSE: return eLattice;
                case SONE_CHAPTER_FELT_PIANO: return eFelt;
                default: break;
            }
        }
        return -1;
    }
    int choose_ensemble(int previous) {
        const int pinned = pinned_ensemble();
        float w[kEnsCount];
        const int mode = clampi(c_.mode, 0, 4);
        for (int e = 0; e < kEnsCount; ++e) {
            const float s = kEns[e].motion;
            float x = kEnsMode[mode][e];
            if (c_.source == SONE_SOURCE_AMBIENT) x *= s <= 0.32f ? 1.0f : (s <= 0.55f ? 0.35f : 0.0f);
            else if (c_.source == SONE_SOURCE_LOFI) x *= s >= 0.6f ? 1.0f : (s >= 0.45f ? 0.5f : (s >= 0.28f ? 0.2f : 0.0f));
            else {
                const float d = (s - c_.hybrid) / 0.30f;
                x *= exp_f(-0.5f * d * d);
            }
            const uint32_t age = piece_counter_ - ens_last_[e];
            if (ens_last_[e] != 0u) x *= 1.0f - exp_f(-static_cast<float>(age) / 2.5f);
            if (e == previous) x *= 0.15f;
            w[e] = x + 1e-5f;
        }
        const int chosen = pick(rng_world_, w, kEnsCount);    /* always draw: keeps the stream aligned */
        return pinned >= 0 ? pinned : chosen;
    }
    void choose_key(Piece& np, const Piece* prev) {
        static constexpr float kInterval[12] = {0.15f, 0.30f, 0.70f, 0.80f, 0.60f, 1.00f, 0.30f, 1.00f, 0.60f, 0.80f, 0.70f, 0.30f};
        static constexpr float kCircadian[4][kModeCount] = {
            {1.3f, 1.3f, 1.0f, 0.9f, 0.7f, 0.6f, 0.8f, 1.3f, 1.0f}, {1.0f, 1.0f, 1.0f, 1.0f, 1.0f, 1.0f, 1.0f, 1.0f, 1.0f},
            {1.0f, 0.9f, 1.2f, 1.2f, 1.0f, 0.9f, 1.0f, 1.0f, 1.0f}, {0.7f, 0.8f, 0.8f, 1.3f, 1.3f, 1.3f, 1.1f, 0.8f, 1.1f}
        };
        static constexpr uint8_t kLegacyTonic[4] = {0, 2, 5, 7};
        const int mode = clampi(c_.mode, 0, 4);
        const int phase = clampi(c_.circadian, 0, 3);
        const bool lofi = kEns[np.ens].motion >= 0.6f;
        float total = 0.0f;
        for (int t = 0; t < 12; ++t) {
            for (int m = 0; m < kModeCount; ++m) {
                float w = kModeWeight[mode][m] * kCircadian[phase][m];
                if (prev) w *= kInterval[pc(t - prev->tonic)];
                if (prev && m == prev->mode) w *= 0.35f;
                if (lofi && (m == kDorian || m == kAeolian || m == kMixolydian || m == kMelodicMinor)) w *= 1.3f;
                if (np.ens == eLattice && (m == kPentatonic || m == kQuartal || m == kLydian)) w *= 1.4f;
                const uint32_t last = cell_last_[t][m][np.ens];
                if (last != 0u) w *= 1.0f - exp_f(-static_cast<float>(piece_counter_ - last) / 24.0f);
                if (tonic_last_[t] != 0u) w *= 1.0f - exp_f(-static_cast<float>(piece_counter_ - tonic_last_[t]) / 3.0f);
                if (c_.locked) {
                    const bool major_key = c_.key_index == 2;
                    if (t != kLegacyTonic[c_.key_index] || kMinorFamily[m] == major_key) w = 0.0f;
                }
                key_w_[t * kModeCount + m] = w;
                total += w;
            }
        }
        int idx = pick(rng_world_, key_w_, 12 * kModeCount);
        if (total <= 0.0f) idx = (c_.locked ? kLegacyTonic[c_.key_index] : 0) * kModeCount + (c_.locked && c_.key_index == 2 ? kIonian : kAeolian);
        np.tonic = static_cast<uint8_t>(idx / kModeCount);
        np.mode = static_cast<uint8_t>(idx % kModeCount);
    }

    /* ------------------------------------------------------ harmony generators */
    /* Open Pentatonic uses only chords that stay inside the five notes. */
    Chord fn_chord(const Piece& p, int fn, Rng& r, int avoid_root = -1) const {
        if (p.mode == kPentatonic) {
            if (fn == 1) return make(p.tonic + 2, qSus9, 1);
            if (fn == 2) return make(p.tonic + 7, qSus2, 2);
            const Chord c = r.chance(0.5f) ? make(p.tonic + 9, qMin7, 0) : make(p.tonic, qSix9, 0);
            return c.root == avoid_root ? make(p.tonic, qAdd9, 0) : c;
        }
        int options[3], n = 0;
        for (int i = 0; i < 3; ++i) if (kFn[p.mode][fn][i] >= 0) options[n++] = kFn[p.mode][fn][i];
        Chord c = diatonic(p.tonic, p.mode, options[r.range_int(0, n - 1)], fn);
        if (n > 1 && c.root == avoid_root) c = diatonic(p.tonic, p.mode, options[r.range_int(0, n - 1)], fn);
        return c;
    }
    Chord dominant(const Piece& p, Rng& r) const {
        Chord d = fn_chord(p, 2, r);
        /* Softened dominant: the sus chord keeps the pull and removes the tritone. */
        if (kMinorFamily[p.mode] ? r.chance(0.45f) : (d.qual == qDom9 && r.chance(0.5f))) d = make(p.tonic + 7, qSus9, 2);
        return d;
    }
    Chord tonic_chord(const Piece& p) const {
        if (p.mode == kPentatonic) return make(p.tonic, qSix9, 0);
        if (p.mode == kQuartal) return make(p.tonic, qQuartal, 0);
        return diatonic(p.tonic, p.mode, 0, 0);
    }
    /* The chord of a deceptive resolution: bVI in minor, vi in major. */
    Chord deceptive_chord(const Piece& p) const {
        if (p.mode == kPentatonic) return make(p.tonic + 9, qMin7, 0);
        return kMinorFamily[p.mode] ? make(p.tonic + 8, qMaj7, 0) : diatonic(p.tonic, p.mode, 5, 0);
    }
    /* Pitch classes that chord colors may use. */
    static uint16_t key_mask(const Piece& p) {
        return p.mode == kPentatonic ? rotate(kMelodyMask[kPentatonic], p.tonic) : parent_mask(p.tonic, p.mode);
    }

    /* T-prolong -> PD -> D -> T, with softened secondary dominants, deceptive
     * resolutions and the backdoor bVII9 -> I. */
    void gen_functional(const Piece& p, Chord* out, int n, int cadence, bool off_tonic, Rng& r) const {
        const bool minor = kMinorFamily[p.mode];
        if (cadence == cadBackdoor && (minor || n < 4)) cadence = cadClosed;
        int n_pd = n >= 6 ? 2 : (n >= 3 ? 1 : 0);
        int n_d = (cadence == cadHalf) ? 0 : (n >= 3 ? 1 : 0);
        int n_t = n - 1 - n_d - n_pd;
        if (n_t < 1) { n_pd = 0; n_t = n - 1 - n_d; }
        if (n_t < 1) { n_d = 0; n_t = n - 1; }
        int i = 0;
        for (int k = 0; k < n_t; ++k, ++i) {
            if (k == 0) out[i] = off_tonic ? fn_chord(p, 1, r) : tonic_chord(p);
            else out[i] = fn_chord(p, 0, r, out[i - 1].root);
        }
        for (int k = 0; k < n_pd; ++k, ++i) out[i] = fn_chord(p, 1, r, i > 0 ? out[i - 1].root : -1);
        /* Softened secondary dominant in front of the first predominant. */
        if (n_t >= 3 && n_pd >= 1 && r.chance(0.4f)) out[n_t - 1] = make(out[n_t].root + 7, qSus9, 3);
        if (cadence == cadBackdoor) {
            out[i - 1] = make(p.tonic + 5, qMin9, 1);
            if (n_d > 0) out[i++] = make(p.tonic + 10, qDom9, 2);
        } else if (n_d > 0) {
            out[i++] = dominant(p, r);
        }
        if (cadence == cadHalf) out[i++] = dominant(p, r);
        else if (cadence == cadDeceptive) out[i++] = deceptive_chord(p);
        else out[i++] = (!minor && r.chance(0.3f)) ? make(p.tonic, qSix9, 0) : tonic_chord(p);
        while (i < n) { out[i] = tonic_chord(p); ++i; }
    }

    /* Pure emotional 4-chord Lofi Girl / Melodic-Chill progression (100% diatonic & consonant). */
    void gen_modal(const Piece& p, Chord* out, int n, int vamp, Rng& r) const {
        (void)r;
        const VC* v = kVamp[p.mode][((vamp % 6) + 6) % 6];
        for (int i = 0; i < n; ++i) {
            out[i] = make(p.tonic + v[i & 3].off, v[i & 3].q, (i & 3) == 0 ? 0 : 1);
        }
    }

    /* Smooth P/L/R/N/S walk. A step is allowed only when the walk can still
     * reach the home triad by the last chord (home-key gravity). */
    void gen_tonnetz(const Piece& p, Chord* out, int n, bool end_home, Rng& r) const {
        static constexpr float kOpWeight[5] = {0.8f, 1.2f, 1.4f, 0.5f, 0.25f};
        const int home = p.tonic + (kMinorFamily[p.mode] ? 12 : 0);
        const uint16_t key = key_mask(p);
        int cur = home, last_op = -1;
        out[0] = tonic_chord(p);
        for (int i = 1; i < n; ++i) {
            const int budget = n - 1 - i + (end_home ? 0 : 1);
            float w[5];
            for (int op = 0; op < 5; ++op) {
                const int next = tonnetz_op(cur, op);
                const int d = tz_dist_[next][home];
                float x = kOpWeight[op];
                if (d > budget) x = 0.0f;
                x *= exp_f(-0.5f * static_cast<float>(d));
                const int root = next % 12;
                const int third = next >= 12 ? 3 : 4;
                /* Home-key gravity: triads inside the key pull strongly, and a
                 * triad outside the key is rare when it is two steps from home. */
                if (has(key, root) && has(key, root + third) && has(key, root + 7)) x *= 2.0f;
                else if (d >= 2) x *= 0.35f;
                if (op == last_op) x *= 0.3f;        /* each operation is its own inverse */
                if (next == home && i < n - 1) x *= 0.5f;
                w[op] = x;
            }
            float sum = 0.0f;
            for (float x : w) sum += x;
            if (sum <= 0.0f) { cur = home; last_op = -1; }
            else { last_op = pick(r, w, 5); cur = tonnetz_op(cur, last_op); }
            out[i] = color_triad(cur, key);
            out[i].fn = static_cast<uint8_t>(cur == home ? 0 : 1);
        }
        if (end_home && n > 1) out[n - 1] = tonic_chord(p);
    }

    void gen_theme(Piece& p, int which, int n, Rng& r) const {
        /* 75% curated 4-chord emotional progressions (guaranteed song-like & consonant),
         * 25% diatonic functional harmony — zero out-of-key Tonnetz dissonance! */
        const int gen = p.gen[which];
        if (gen == gFunctional) {
            gen_functional(p, p.theme[which], n, which == 0 ? cadHalf : cadDeceptive, which == 1, r);
        } else {
            const int base_vamp = which == 0 ? r.range_int(0, 5) : (r.range_int(1, 5));
            gen_modal(p, p.theme[which], n, base_vamp, r);
        }
        p.n_theme[which] = static_cast<uint8_t>(n);
    }

    /* 4-gram novelty: tokens are relative to the tonic, so a progression that
     * returns in another key still counts as a repeat. */
    int theme_grams(const Piece& p, uint32_t* out) const {
        const int n = p.n_theme[0];
        if (n < 2) return 0;
        int count = 0;
        for (int i = 0; i < n && count < kLedgerGrams; ++i) {
            uint32_t g = 0;
            for (int k = 0; k < 4; ++k) {
                const Chord& c = p.theme[0][(i + k) % n];
                g = (g << 8) | static_cast<uint32_t>(pc(c.root - p.tonic) * 16 + c.qual);
            }
            out[count++] = g;
        }
        return count;
    }
    float theme_overlap(const uint32_t* grams, int n) const {
        float worst = 0.0f;
        for (int k = 0; k < kLedgerPieces; ++k) {
            if (ledger_n_[k] == 0 || n == 0) continue;
            int hits = 0;
            for (int i = 0; i < n; ++i) {
                for (int j = 0; j < ledger_n_[k]; ++j) if (ledger_[k][j] == grams[i]) { ++hits; break; }
            }
            const float overlap = static_cast<float>(hits) / static_cast<float>(n);
            if (overlap > worst) worst = overlap;
        }
        return worst;
    }

    /* ---------------------------------------------------------- motif grammar */
    /* Metrical rhythm tree: a span splits in two (even, or 3:1 / 1:3 for
     * syncopation) until a leaf is an onset or a rest. */
    void rhythm_tree(Motif& m, int start, int len, int depth, float density, Rng& r) const {
        float p_split;
        if (len >= 32) p_split = 1.0f;
        else if (len >= 16) p_split = 0.95f;
        else if (len >= 8) p_split = 0.55f + 0.30f * density;
        else if (len >= 4) p_split = 0.25f + 0.40f * density;
        else if (len >= 2) p_split = 0.06f + 0.14f * density;
        else p_split = 0.0f;
        if (len >= 2 && r.next_f32() < p_split) {
            int left = len / 2;
            if (len >= 8 && r.chance(0.25f)) left = r.chance(0.5f) ? (len * 3) / 4 : len / 4;
            rhythm_tree(m, start, left, depth + 1, density, r);
            rhythm_tree(m, start + left, len - left, depth + 1, density, r);
            return;
        }
        const bool strong = (start % 8) == 0;
        const float p_on = m.count == 0 ? 1.0f : 0.42f + 0.40f * density + (strong ? 0.15f : 0.0f);
        if (m.count < 12 && r.next_f32() < p_on) {
            MNote& n = m.n[m.count++];
            n.step = static_cast<uint8_t>(start);
            n.dur = static_cast<uint8_t>(len > 12 ? 12 : len);
            n.acc = static_cast<uint8_t>((start % 16) == 0 ? 2 : (strong ? 1 : 0));
            n.deg = 0;
        }
    }
    /* Meyer gap-fill: a leap opens a gap, the next notes fill it by step in the
     * other direction. The contour class sets the general direction. */
    void contour_walk(Motif& m, Rng& r) const {
        int deg = m.cls == 1 ? 3 : (m.cls == 2 ? -2 : 0);
        int fill = 0;
        for (int i = 0; i < m.count; ++i) {
            if (i > 0) {
                int dir;
                const float where = static_cast<float>(i) / static_cast<float>(m.count);
                switch (m.cls) {
                    case 0: dir = where < 0.5f ? 1 : -1; break;               /* arch */
                    case 1: dir = -1; break;                                   /* descending */
                    case 2: dir = 1; break;                                    /* ascending */
                    case 3: dir = (i & 1) ? 1 : -1; break;                     /* pendulum */
                    case 4: dir = r.chance(0.5f) ? 1 : -1; break;              /* static with neighbors */
                    default: dir = i == 1 ? 1 : -1; break;                     /* leap, then fill */
                }
                if (fill != 0) {
                    const int s = fill > 0 ? 1 : -1;
                    deg += s;
                    fill -= s;
                } else {
                    const float p_leap = m.cls == 5 && i == 1 ? 1.0f : (m.cls == 4 ? 0.05f : 0.20f);
                    if (r.next_f32() < p_leap) {
                        const int leap = dir * r.range_int(2, 4);
                        deg += leap;
                        fill = -(leap > 0 ? leap - 1 : leap + 1);
                    } else if (m.cls == 4 && r.chance(0.45f)) {
                        /* repeated note */
                    } else {
                        deg += r.chance(0.82f) ? dir : -dir;
                    }
                }
                deg = clampi(deg, -6, 8);
            }
            m.n[i].deg = static_cast<int8_t>(deg);
        }
        if (m.count > 0) m.n[m.count - 1].acc = 2;       /* the last note resolves to a chord tone */
    }
    /* Curated Lofi Girl & Melodic-EDM 2-bar rhythmic hooks + smooth singing contour.
     * Each hook has memorable rhythmic phrasing, singing held notes, and natural breath. */
    void gen_motif(Motif& m, int cls, float density, Rng& r) const {
        struct HookStep { uint8_t step, dur, acc; };
        struct Hook { uint8_t count, span; HookStep n[9]; };
        static constexpr Hook kHooks[12] = {
            /* 0: Iconic Lofi Girl lyrical arch (1 bar + breath) */
            {5, 16, {{0,3,2}, {3,3,0}, {6,4,1}, {10,2,0}, {12,4,2}}},
            /* 1: Melodic-EDM dotted-8th bounce (3-3-2 syncopation) */
            {6, 32, {{0,3,2}, {3,3,0}, {6,2,1}, {8,4,1}, {14,2,0}, {16,8,2}}},
            /* 2: Porter / Nurture singing pickup into soaring hold */
            {6, 32, {{2,2,0}, {4,2,1}, {6,4,1}, {12,4,0}, {16,6,2}, {22,6,2}}},
            /* 3: Gentle descending sigh (Kupla / Sleepermane style) */
            {5, 32, {{0,4,2}, {4,2,0}, {6,6,1}, {14,2,0}, {16,10,2}}},
            /* 4: Bright melodic-chill anthem call */
            {7, 32, {{0,2,2}, {2,2,0}, {4,4,1}, {8,3,1}, {11,3,0}, {14,2,0}, {16,8,2}}},
            /* 5: Syncopated sunset whisper (late-bar lift) */
            {5, 16, {{2,4,1}, {6,2,0}, {8,4,2}, {12,2,0}, {14,4,2}}},
            /* 6: Flowing 8th-note piano melody (song-like) */
            {7, 32, {{0,2,2}, {2,2,0}, {4,2,1}, {6,4,1}, {12,2,0}, {14,2,0}, {16,10,2}}},
            /* 7: Emotional high-peak hold + stepwise float down */
            {6, 32, {{0,6,2}, {6,2,0}, {8,4,1}, {12,4,0}, {16,4,1}, {20,8,2}}},
            /* 8: Dreamy Drift floating phrase (spacious, warm) */
            {4, 32, {{0,6,2}, {6,6,1}, {14,4,0}, {18,10,2}}},
            /* 9: Melodic-EDM upbeat pulse hook */
            {7, 32, {{0,3,2}, {3,3,1}, {6,4,1}, {10,2,0}, {12,2,0}, {14,2,1}, {16,8,2}}},
            /* 10: Intimate 3-note call + tender 3-note answer */
            {6, 32, {{0,4,2}, {4,2,0}, {6,6,1}, {16,4,1}, {20,2,0}, {22,6,2}}},
            /* 11: Gentle nocturnal waltz-feel over 4/4 */
            {5, 32, {{0,4,2}, {6,4,1}, {12,4,0}, {16,6,2}, {24,6,2}}}
        };
        /* Bias hook choice slightly by mode energy (spacious hooks for Drift, buoyant hooks for Pulse/Lucid). */
        int idx;
        if (density < 0.42f) {
            static constexpr int kCalm[6] = {0, 3, 5, 8, 10, 11};
            idx = kCalm[r.range_int(0, 5)];
        } else if (density > 0.62f) {
            static constexpr int kEnergetic[6] = {1, 2, 4, 6, 7, 9};
            idx = kEnergetic[r.range_int(0, 5)];
        } else {
            idx = r.range_int(0, 11);
        }
        const Hook& h = kHooks[idx];
        m.count = h.count;
        m.span = h.span;
        m.cls = static_cast<uint8_t>(cls);
        /* Build a smooth, singable pentatonic-ladder contour (steps & sweet 3rds, zero wild jumps). */
        int deg = (cls == 1) ? 3 : ((cls == 2) ? -1 : 1);
        for (int i = 0; i < h.count; ++i) {
            m.n[i].step = h.n[i].step;
            m.n[i].dur = h.n[i].dur;
            m.n[i].acc = h.n[i].acc;
            if (i > 0) {
                const float where = static_cast<float>(i) / static_cast<float>(h.count);
                int dir;
                switch (cls) {
                    case 0: dir = where < 0.45f ? 1 : -1; break;      /* classic singing arch */
                    case 1: dir = -1; break;                          /* tender descent */
                    case 2: dir = where < 0.75f ? 1 : -1; break;      /* hopeful climb + soft landing */
                    case 3: dir = (i & 1) ? 1 : -1; break;            /* gentle sway */
                    case 4: dir = r.chance(0.55f) ? 1 : -1; break;    /* lingering center */
                    default: dir = i == 1 ? 1 : -1; break;            /* emotional leap up, float down */
                }
                if (cls == 5 && i == 1) deg += 2;
                else if (r.chance(0.18f)) { /* sweet repeated singing note */ }
                else if (r.chance(0.22f)) deg += dir * 2;             /* warm 3rd/4th interval */
                else deg += dir;                                       /* smooth stepwise motion */
                deg = clampi(deg, -3, 5);
            }
            m.n[i].deg = static_cast<int8_t>(deg);
        }
        if (m.count > 0) m.n[m.count - 1].acc = 2; /* always resolve cleanly to a chord tone */
    }
    /* Development operators. `amount` is the sequence interval in scale steps. */
    static void develop(const Motif& src, Motif& dst, int op, int amount) {
        dst = src;
        if (src.count == 0) return;
        switch (op) {
            case opSequence:
                for (int i = 0; i < dst.count; ++i) dst.n[i].deg = static_cast<int8_t>(src.n[i].deg + amount);
                break;
            case opInversion:
                for (int i = 0; i < dst.count; ++i) dst.n[i].deg = static_cast<int8_t>(2 * src.n[0].deg - src.n[i].deg);
                break;
            case opRetrograde:
                for (int i = 0; i < dst.count; ++i) dst.n[i].deg = src.n[src.count - 1 - i].deg;
                break;
            case opAugment: {
                int count = 0;
                for (int i = 0; i < src.count; ++i) {
                    if (src.n[i].step * 2 >= 32) break;
                    dst.n[count] = src.n[i];
                    dst.n[count].step = static_cast<uint8_t>(src.n[i].step * 2);
                    dst.n[count].dur = static_cast<uint8_t>(src.n[i].dur * 2 > 14 ? 14 : src.n[i].dur * 2);
                    ++count;
                }
                dst.count = static_cast<uint8_t>(count);
                dst.span = 32;
                break;
            }
            case opFragment: {
                /* The head of the motif, stated twice; the second time one step lower. */
                const int head = src.count >= 4 ? 3 : 2;
                const int shift = src.span / 2;
                int count = 0;
                for (int rep = 0; rep < 2; ++rep) {
                    for (int i = 0; i < head && count < 12; ++i) {
                        if (src.n[i].step >= shift) break;
                        dst.n[count] = src.n[i];
                        dst.n[count].step = static_cast<uint8_t>(src.n[i].step + rep * shift);
                        dst.n[count].deg = static_cast<int8_t>(src.n[i].deg - rep * (amount ? amount : 1));
                        ++count;
                    }
                }
                dst.count = static_cast<uint8_t>(count);
                break;
            }
            default: break;
        }
    }

    /* ----------------------------------------------------------- piece builder */
    void prepare_piece(Piece& np, const Piece* prev) {
        ++piece_counter_;
        np.index = piece_counter_;
        np.ens = static_cast<uint8_t>(choose_ensemble(prev ? prev->ens : -1));
        choose_key(np, prev);
        /* Counter-based streams: every stream of a piece depends only on the
         * session seed, the piece index and the stream id. */
        const uint64_t s = mix64(seed_ ^ (static_cast<uint64_t>(np.index) * 0xD1B54A32D192ED03ull));
        np.r_form.seed(s, 0x666F726Dull);
        np.r_harm.seed(s, 0x6861726Dull);
        np.r_bass.seed(s, 0x62617373ull);
        np.r_voice.seed(s, 0x766F6963ull);
        np.r_motif.seed(s, 0x6D6F7466ull);
        np.r_groove.seed(s, 0x67727576ull);
        const EnsDef& e = kEns[np.ens];
        const bool ambient = e.motion < 0.4f;

        /* Groove family: explicit pin, else the family of the ensemble. */
        np.groove = e.drum_fam;
        if (e.drum_fam != dfNone && e.drum_fam != dfShaker) {
            static constexpr float kFam[4] = {1.0f, 0.8f, 0.6f, 0.8f};
            const int drawn = dfBoomBap + pick(np.r_groove, kFam, 4);
            if (c_.groove >= SONE_GROOVE_BOOM_BAP && c_.groove <= SONE_GROOVE_BROKEN_NEOSOUL) np.groove = static_cast<uint8_t>(c_.groove);
            else if (e.drum_fam != dfBrush || np.r_groove.chance(0.30f)) np.groove = static_cast<uint8_t>(drawn);
        }

        /* Piano accompaniment pattern variety (4 flowing broken-chord / pulse styles per piece). */
        np.piano_style = static_cast<uint8_t>(np.r_groove.range_int(0, 3));

        /* Themes: 75% curated 4-chord emotional progressions + 25% diatonic functional harmony.
         * Zero chromatic Tonnetz detours! */
        float gw[kGenCount] = {0.25f, 0.75f, 0.0f};
        const int theme_len = 4;
        Chord best[kMaxSlots];
        uint8_t best_gen = gModal;
        float best_overlap = 9.0f;
        uint32_t grams[kLedgerGrams];
        for (int attempt = 0; attempt < 6; ++attempt) {
            np.gen[0] = static_cast<uint8_t>(pick(np.r_harm, gw, kGenCount));
            gen_theme(np, 0, theme_len, np.r_harm);
            const int n = theme_grams(np, grams);
            const float overlap = theme_overlap(grams, n);
            if (overlap < best_overlap) {
                best_overlap = overlap;
                best_gen = np.gen[0];
                for (int i = 0; i < theme_len; ++i) best[i] = np.theme[0][i];
            }
            if (overlap <= 0.5f) break;
        }
        np.gen[0] = best_gen;
        for (int i = 0; i < theme_len; ++i) np.theme[0][i] = best[i];
        np.n_theme[0] = static_cast<uint8_t>(theme_len);
        /* Theme B: contrasting 4-chord emotional progression from the same key. */
        np.gen[1] = gModal;
        gen_modal(np, np.theme[1], 4, (np.index + np.r_harm.range_int(1, 5)) % 6, np.r_harm);
        np.n_theme[1] = 4;

        /* Ledger. */
        const int slot = static_cast<int>(np.index % kLedgerPieces);
        ledger_n_[slot] = static_cast<uint8_t>(theme_grams(np, ledger_[slot]));
        cell_last_[np.tonic][np.mode][np.ens] = np.index;
        tonic_last_[np.tonic] = np.index;
        ens_last_[np.ens] = np.index;

        /* Motifs: rotate the contour class so the last three classes do not return. */
        const int rest_mode = clampi(c_.mode, 0, 4);
        const float density = clampf(1.15f - 1.2f * 0.5f * (kRest[rest_mode][0] + kRest[rest_mode][1]) + 0.25f * (e.motion - 0.5f), 0.1f, 0.9f);
        for (int which = 0; which < 2; ++which) {
            float cw[6];
            for (int k = 0; k < 6; ++k) {
                cw[k] = 1.0f;
                for (int j = 0; j < 3; ++j) if (motif_recent_[j] == k + 1) cw[k] = 0.0f;
            }
            const int cls = pick(np.r_motif, cw, 6);
            motif_recent_[motif_recent_i_] = static_cast<uint8_t>(cls + 1);
            motif_recent_i_ = static_cast<uint8_t>((motif_recent_i_ + 1) % 3);
            gen_motif(np.motif[which], cls, which == 0 ? density : clampf(density + 0.15f, 0.1f, 0.95f), np.r_motif);
        }

        /* Stochastic form: Intro, A, A', B, A'', Dev, Return, Outro, Bridge. */
        Rng& f = np.r_form;
        int n = 0;
        auto add = [&](uint8_t sec, int phrases) { if (n < 12) np.secs[n++] = SecPlan{sec, static_cast<uint8_t>(phrases)}; };
        if (!prev || f.chance(0.5f)) add(sIntro, 1);
        add(sA, f.chance(0.7f) ? 2 : 1);
        if (f.chance(0.85f)) add(sA1, f.chance(0.4f) ? 2 : 1);
        if (f.chance(0.90f)) add(sB, f.chance(0.5f) ? 2 : 1);
        if (f.chance(0.60f)) add(sA2, 1);
        if (f.chance(0.70f)) add(sDev, f.chance(0.5f) ? 2 : 1);
        if (f.chance(0.85f)) add(sReturn, f.chance(0.5f) ? 2 : 1);
        add(sOutro, 1);
        add(sBridge, 1);
        np.n_secs = static_cast<uint8_t>(n);
    }

    /* ---------------------------------------------------------- phrase planner */
    int draw_phrase_bars(const EnsDef& e, int sec, Rng& r) {
        /* Uneven lengths 4..8. The previous length is unlikely to repeat. */
        float w[5] = {1.0f, 0.8f, 1.0f, 0.7f, 0.9f};
        if (e.chord_steps == 32) { w[1] = 0.55f; w[3] = 0.5f; }
        if (sec == sIntro || sec == sOutro) { w[3] = 0.2f; w[4] = 0.2f; }
        if (last_bars_ >= 4 && last_bars_ <= 8) w[last_bars_ - 4] *= 0.2f;
        const int bars = 4 + pick(r, w, 5);
        last_bars_ = static_cast<uint8_t>(bars);
        return bars;
    }
    void layout_slots(Phrase& ph, int bars, int chord_steps, bool split_last, Rng& r) {
        const int total = bars * 16;
        int at = 0, n = 0;
        while (at < total && n < kMaxSlots) {
            int len = chord_steps;
            if (total - at < len) len = total - at;
            /* A half-bar change in the bar before the cadence. */
            if (split_last && len == 16 && total - at == 32 && n < kMaxSlots - 2 && r.chance(0.45f)) len = 8;
            if (total - at - len > 0 && total - at - len < 8) len = total - at;
            ph.slots[n].start = static_cast<uint8_t>(at);
            ph.slots[n].len = static_cast<uint8_t>(len);
            at += len;
            ++n;
        }
        if (at < total && n > 0) ph.slots[n - 1].len = static_cast<uint8_t>(ph.slots[n - 1].len + (total - at));
        ph.n_slots = static_cast<uint8_t>(n);
        ph.bars = static_cast<uint8_t>(bars);
    }
    /* Places theme chords on the slots, then sets the cadence chord. */
    void fill_from_theme(const Piece& p, Phrase& ph, int which, int cadence, Rng& r) const {
        const int n = ph.n_slots, tn = p.n_theme[which];
        for (int i = 0; i < n; ++i) ph.slots[i].ch = p.theme[which][i % tn];
        if (n < 2) return;
        if (cadence == cadClosed) {
            ph.slots[n - 1].ch = tonic_chord(p);
            if (n >= 3 && ph.slots[n - 2].ch.root == p.tonic) ph.slots[n - 2].ch = dominant(p, r);
        } else if (cadence == cadHalf) {
            ph.slots[n - 1].ch = dominant(p, r);
        } else if (cadence == cadDeceptive) {
            ph.slots[n - 1].ch = deceptive_chord(p);
        } else if (!kMinorFamily[p.mode] && p.mode != kPentatonic && n >= 3) {
            /* Warm plagal cadence (IVmaj7 -> Imaj7) in major/Lydian, or bVIIadd9 -> I in Mixolydian */
            ph.slots[n - 2].ch = (p.mode == kMixolydian) ? make(p.tonic + 10, qAdd9, 2) : make(p.tonic + 5, qMaj7, 1);
            ph.slots[n - 1].ch = tonic_chord(p);
        }
    }
    /* 100% diatonic gentle turnaround variation (never introduces out-of-key sour chords). */
    void reharmonize(const Piece& p, Phrase& ph, int count, Rng& r) const {
        const int n = ph.n_slots;
        if (n < 4) return;
        const int at = n - 2; /* gently brighten or soften the pre-cadence bar only */
        if (count > 0 && r.chance(0.45f)) {
            const bool minor = kMinorFamily[p.mode];
            if (minor) ph.slots[at].ch = r.chance(0.5f) ? make(p.tonic + 5, qMin9, 1) : make(p.tonic + 10, qAdd9, 2);
            else ph.slots[at].ch = r.chance(0.5f) ? make(p.tonic + 2, qMin9, 1) : make(p.tonic + 7, qSus9, 2);
        }
    }

    /* Bridge harmony from the old key to the new key (pivot chord, common-tone
     * hold, or a P/L/R path). Returns the bridge type. */
    int bridge_chords(const Piece& from, const Piece& to, Phrase& ph, Rng& r) {
        const int n = ph.n_slots;
        const uint16_t key_a = key_mask(from), key_b = key_mask(to);
        Chord seq[kMaxSlots];
        int len = 0;
        seq[len++] = tonic_chord(from);
        /* Pivot: a chord that is diatonic in both keys. */
        Chord pivot{};
        bool have_pivot = false;
        for (int tries = 0; tries < 7 && !have_pivot; ++tries) {
            const int da = (tries * 3 + 1) % 7;
            const Chord a = diatonic(from.tonic, from.mode, da);
            if (a.root == from.tonic) continue;
            for (int db = 0; db < 7; ++db) {
                const Chord b = diatonic(to.tonic, to.mode, db);
                if (a.root == b.root && kQual[a.qual].third == kQual[b.qual].third && a.qual != qM7b5) { pivot = b; have_pivot = true; break; }
            }
        }
        const int home_a = from.tonic + (kMinorFamily[from.mode] ? 12 : 0);
        const int home_b = to.tonic + (kMinorFamily[to.mode] ? 12 : 0);
        /* Always prefer warm pivot-chord or common-tone bridges over chromatic Tonnetz detours. */
        float tw[3] = {have_pivot ? 0.65f : 0.0f, 0.35f, 0.0f};
        const int type = pick(r, tw, 3);
        if (type == brPivot) {
            seq[len++] = pivot;
            seq[len++] = fn_chord(to, 1, r, pivot.root);
        } else if (type == brCommonTone) {
            /* A chord of the old key that holds a tone of the new tonic chord. */
            const uint16_t target = chord_mask(tonic_chord(to));
            Chord hold = diatonic(from.tonic, from.mode, 3);
            for (int d = 1; d < 7; ++d) {
                const Chord c = diatonic(from.tonic, from.mode, (d * 2 + 1) % 7);
                if (c.qual != qM7b5 && (chord_mask(c) & target) != 0) { hold = c; break; }
            }
            seq[len++] = hold;
            seq[len++] = fn_chord(to, 1, r, hold.root);
        } else {
            int cur = home_a;
            for (int guard = 0; guard < 6 && cur != home_b && len < n - 1; ++guard) {
                int options[5], count = 0;
                for (int op = 0; op < 5; ++op)
                    if (tz_dist_[tonnetz_op(cur, op)][home_b] == tz_dist_[cur][home_b] - 1) options[count++] = op;
                if (count == 0) break;
                cur = tonnetz_op(cur, options[r.range_int(0, count - 1)]);
                if (cur != home_b) seq[len++] = color_triad(cur, static_cast<uint16_t>(len * 2 < n ? key_a : key_b));
            }
        }
        seq[len++] = make(to.tonic + 7, qSus9, 2);        /* the new dominant, softened */
        /* Stretch the sequence over the slots. The old tonic and the new dominant get the extra time. */
        for (int i = 0; i < n; ++i) {
            int k = (i * len) / n;
            if (i == n - 1) k = len - 1;
            ph.slots[i].ch = seq[k];
            ph.slots[i].scale = 0;
        }
        /* Remember where the new key takes over for scales. */
        bridge_key_switch_ = static_cast<uint8_t>(n / 2);
        return type;
    }

    /* Clean, consonant bass line: strictly chord roots (80%) or smooth stepwise
     * 1st-inversion 3rds (20%, e.g. I/3 or V/7). Zero clashing pedal or chromatic notes! */
    void plan_bass(const Piece& p, Phrase& ph, const EnsDef& e, Rng& r) {
        (void)p;
        const int n = ph.n_slots;
        const bool sub = e.bass == SUB_BASS;
        const int lo = sub ? 28 : 31, hi = sub ? 45 : 48;
        const bool allow_inv = !ph.is_bridge && r.chance(0.35f);
        int prev = prev_bass_ > 0 ? prev_bass_ : 36;
        for (int i = 0; i < n; ++i) {
            Slot& sl = ph.slots[i];
            const QualDef& q = kQual[sl.ch.qual];
            int target_pc = sl.ch.root;
            /* Allow a smooth 1st-inversion slash chord (like V/7 or I/3) ONLY on interior
             * chords when the 3rd creates a gentle stepwise bass line to/from its neighbor. */
            if (allow_inv && i > 0 && i < n - 1 && q.third == 4) {
                const int third_pc = pc(sl.ch.root + q.third);
                int d_root = pc(sl.ch.root - prev); if (d_root > 6) d_root = 12 - d_root;
                int d_third = pc(third_pc - prev); if (d_third > 6) d_third = 12 - d_third;
                if (d_third >= 1 && d_third <= 2 && d_third < d_root) {
                    target_pc = third_pc;
                }
            }
            /* Octave nearest to the previous note, inside the warm bass register. */
            int midi = prev - pc(prev - target_pc);
            if (prev - midi > 6) midi += 12;
            while (midi < lo) midi += 12;
            while (midi > hi) midi -= 12;
            sl.ch.bass = static_cast<uint8_t>(target_pc);
            sl.bass_midi = static_cast<int8_t>(midi);
            prev = midi;
        }
        prev_bass_ = static_cast<int8_t>(prev);
    }

    /* ------------------------------------------------- Viterbi voice leading */
    float local_cost(const int8_t* v, int n, int type, const Slot& sl, const EnsDef& e) const {
        const QualDef& q = kQual[sl.ch.qual];
        float cost = e.type_bias[type];
        if (sl.ch.qual == qQuartal || plan_quartal_) cost += type == vtQuartal ? -4.0f : 2.0f;
        bool third = false, seventh = false;
        for (int i = 0; i < n; ++i) {
            const int rel = pc(v[i] - sl.ch.root);
            if (rel == q.third) third = true;
            if (q.seventh >= 0 && rel == pc(q.seventh)) seventh = true;
            if (i + 1 < n) {
                const int gap = v[i + 1] - v[i];
                if (gap == 1) cost += 48.0f;                              /* adjacent minor second */
                if (gap <= 4 && v[i] < 52) cost += 14.0f;                 /* low-interval mud */
                else if (gap < 7 && v[i] < 45) cost += 14.0f;
            }
            for (int j = i + 1; j < n; ++j) if (v[j] - v[i] == 13) cost += 12.0f;   /* minor ninth inside the voicing */
        }
        if (!third) cost += 5.0f;
        if (q.seventh >= 0 && !seventh) cost += 3.0f;
        const float center = 0.5f * static_cast<float>(v[0] + v[n - 1]);
        const float target = 0.5f * static_cast<float>(e.comp_lo + e.comp_hi);
        cost += 0.35f * absf(center - target);
        if (v[n - 1] - v[0] > 24) cost += 6.0f;
        if (v[0] - sl.bass_midi < 3) cost += 10.0f;
        if (pc(v[0] - sl.bass_midi) == 1) cost += 12.0f;                  /* minor ninth above the bass */
        const int top = pc(v[n - 1] - sl.ch.root);
        if (top == pc(q.ninth) || top == q.fifth || top == q.third) cost -= 1.5f;
        if (top == 0) cost += 1.0f;
        return cost;
    }
    static float move_cost(const int8_t* a, int na, int bass_a, const int8_t* b, int nb, int bass_b) {
        float move = 0.0f;
        for (int i = 0; i < nb; ++i) {
            int best = 99;
            for (int j = 0; j < na; ++j) { const int d = b[i] > a[j] ? b[i] - a[j] : a[j] - b[i]; if (d < best) best = d; }
            move += static_cast<float>(best);
        }
        for (int j = 0; j < na; ++j) {
            int best = 99;
            for (int i = 0; i < nb; ++i) { const int d = b[i] > a[j] ? b[i] - a[j] : a[j] - b[i]; if (d < best) best = d; }
            move += static_cast<float>(best);
        }
        float cost = 0.5f * move;
        const int top = b[nb - 1] - a[na - 1];
        const int top_abs = top < 0 ? -top : top;
        cost += 0.6f * static_cast<float>(top_abs);
        if (top_abs > 5) cost += 3.0f;
        /* Outer-voice parallel fifths and octaves. */
        const int bass_move = bass_b - bass_a;
        if (top != 0 && bass_move != 0 && (top > 0) == (bass_move > 0)) {
            const int ia = pc(a[na - 1] - bass_a), ib = pc(b[nb - 1] - bass_b);
            if (ia == ib && (ia == 7 || ia == 0)) cost += 4.0f;
        }
        if (move == 0.0f) cost += 1.5f;      /* an identical voicing twice is static */
        return cost;
    }
    void push_candidate(const int* notes, int n, int type, const Slot& sl, const EnsDef& e) {
        static constexpr int kBase[3] = {36, 48, 60};
        for (int b = 0; b < 3; ++b) {
            if (tmp_n_ >= kTmpCand) return;
            const int low = kBase[b] + sl.ch.root + notes[0];
            const int high = kBase[b] + sl.ch.root + notes[n - 1];
            const int floor_note = type == vtSpread ? e.comp_lo - 7 : e.comp_lo;
            if (low < floor_note || low < 36 || high > e.comp_hi + 3) continue;
            int8_t* v = tmp_v_[tmp_n_];
            for (int i = 0; i < n; ++i) v[i] = static_cast<int8_t>(kBase[b] + sl.ch.root + notes[i]);
            tmp_cnt_[tmp_n_] = static_cast<uint8_t>(n);
            tmp_type_[tmp_n_] = static_cast<uint8_t>(type);
            tmp_cost_[tmp_n_] = local_cost(v, n, type, sl, e);
            ++tmp_n_;
        }
    }
    static int above(int prev, int interval) {
        int x = pc(interval);
        while (x <= prev) x += 12;
        return x;
    }
    /* Candidate voicings: drop-2, rootless A/B, quartal stack, spread triad + tension. */
    void build_candidates(const Slot& sl, const EnsDef& e, int slot_index) {
        const QualDef& q = kQual[sl.ch.qual];
        const int t = q.third, f = q.fifth;
        /* A chord with no seventh uses the root in that place. A ninth that
         * repeats the third (sus2) gives its place to the fifth. */
        const int s = q.seventh >= 0 ? q.seventh : 12;
        const int n9 = (q.ninth >= 0 && pc(q.ninth) != pc(t)) ? q.ninth : f;
        tmp_n_ = 0;
        int v[5];
        /* Rootless A (3-5-7-9) and its tension variant (3-7-9-ext). */
        v[0] = t; v[1] = above(v[0], f); v[2] = above(v[1], s); v[3] = above(v[2], n9);
        push_candidate(v, 4, vtRootlessA, sl, e);
        if (q.ext >= 0) {
            v[0] = t; v[1] = above(v[0], s); v[2] = above(v[1], n9); v[3] = above(v[2], q.ext);
            push_candidate(v, 4, vtRootlessA, sl, e);
        }
        /* Rootless B (7-9-3-5). */
        v[0] = pc(s); v[1] = above(v[0], n9); v[2] = above(v[1], t); v[3] = above(v[2], f);
        push_candidate(v, 4, vtRootlessB, sl, e);
        /* Drop-2 of each close-position inversion. The pitch classes are sorted
         * first, so the close position is always inside one octave. A chord with
         * three different tones gives an open triad. */
        int tones4[4] = {0, pc(t), pc(f), pc(q.seventh >= 0 ? s : n9)};
        for (int a = 1; a < 4; ++a) {
            const int x = tones4[a];
            int b = a;
            while (b > 0 && tones4[b - 1] > x) { tones4[b] = tones4[b - 1]; --b; }
            tones4[b] = x;
        }
        int distinct = 0;
        for (int a = 0; a < 4; ++a) if (distinct == 0 || tones4[a] != tones4[distinct - 1]) tones4[distinct++] = tones4[a];
        for (int inv = 0; inv < distinct && distinct >= 3; ++inv) {
            int c[4];
            for (int k = 0; k < distinct; ++k) c[k] = tones4[(inv + k) % distinct] + (inv + k >= distinct ? 12 : 0);
            if (distinct == 4) { v[0] = c[2] - 12; v[1] = c[0]; v[2] = c[1]; v[3] = c[3]; }
            else { v[0] = c[1] - 12; v[1] = c[0]; v[2] = c[2]; }
            if (v[0] < 0) { for (int k = 0; k < distinct; ++k) v[k] += 12; }
            push_candidate(v, distinct, vtDrop2, sl, e);
        }
        /* Quartal stacks on chord tones. Every note must be a chord or scale tone. */
        const uint16_t tones = chord_mask(sl.ch);
        const int starts[5] = {0, t, pc(s), pc(n9), f};
        for (int k = 0; k < 5; ++k) {
            const int a = starts[k];
            int inside = 0, chordal = 0;
            for (int j = 0; j < 3; ++j) {
                const int note = sl.ch.root + a + 5 * j;
                if (has(tones, note) || has(sl.scale, note)) ++inside;
                if (has(tones, note)) ++chordal;
            }
            if (inside < 3 || chordal < 2) continue;
            v[0] = a; v[1] = a + 5; v[2] = a + 10;
            int count = 3;
            if (has(tones, sl.ch.root + a + 15) || has(sl.scale, sl.ch.root + a + 15)) v[count++] = a + 15;
            else if (has(tones, sl.ch.root + a + 14)) v[count++] = a + 14;      /* "So What": a third on top */
            push_candidate(v, count, vtQuartal, sl, e);
        }
        /* Spread triad + tension: root, fifth, tenth, color on top. */
        v[0] = 0; v[1] = f; v[2] = 12 + t; v[3] = above(v[2], q.seventh >= 0 ? s : n9);
        push_candidate(v, 4, vtSpread, sl, e);
        v[0] = 0; v[1] = f; v[2] = above(v[1], n9); v[3] = above(v[2], t);
        push_candidate(v, 4, vtSpread, sl, e);
        if (tmp_n_ == 0) {       /* always leave one candidate */
            v[0] = t; v[1] = above(v[0], f); v[2] = above(v[1], s);
            int8_t* out = tmp_v_[0];
            for (int i = 0; i < 3; ++i) out[i] = static_cast<int8_t>(48 + sl.ch.root + v[i]);
            tmp_cnt_[0] = 3; tmp_type_[0] = vtRootlessA; tmp_cost_[0] = 0.0f; tmp_n_ = 1;
        }
        /* Keep the kMaxCand candidates with the lowest local cost. */
        int kept = 0;
        while (kept < kMaxCand && kept < tmp_n_) {
            int best = -1;
            for (int i = 0; i < tmp_n_; ++i) if (tmp_cost_[i] < 1e8f && (best < 0 || tmp_cost_[i] < tmp_cost_[best])) best = i;
            if (best < 0) break;
            for (int i = 0; i < 5; ++i) cand_v_[slot_index][kept][i] = tmp_v_[best][i];
            cand_cnt_[slot_index][kept] = tmp_cnt_[best];
            cand_type_[slot_index][kept] = tmp_type_[best];
            dp_[slot_index][kept] = tmp_cost_[best];
            tmp_cost_[best] = 1e9f;
            ++kept;
        }
        cand_n_[slot_index] = static_cast<uint8_t>(kept);
    }
    /* Global minimum of voice motion over the whole phrase. The first slot
     * connects to the last voicing of the previous phrase, so a section change,
     * bridge or modulation never resets the voice leading. */
    void plan_voicings(Phrase& ph, int from_slot = 0) {
        const int n = ph.n_slots;
        for (int s = from_slot; s < n; ++s) build_candidates(ph.slots[s], ens_of(ph, ph.slots[s].start), s);
        for (int s = from_slot; s < n; ++s) {
            const Slot& sl = ph.slots[s];
            for (int c = 0; c < cand_n_[s]; ++c) {
                float best = 0.0f;
                int best_p = 0;
                if (s == from_slot) {
                    if (s > 0) {
                        const Slot& pr = ph.slots[s - 1];
                        best = move_cost(pr.v, pr.n, pr.bass_midi, cand_v_[s][c], cand_cnt_[s][c], sl.bass_midi);
                    } else if (prev_n_ > 0) {
                        best = move_cost(prev_v_, prev_n_, prev_voicing_bass_, cand_v_[s][c], cand_cnt_[s][c], sl.bass_midi);
                    }
                } else {
                    best = 1e9f;
                    const Slot& pr = ph.slots[s - 1];
                    for (int p = 0; p < cand_n_[s - 1]; ++p) {
                        const float x = dp_[s - 1][p] + move_cost(cand_v_[s - 1][p], cand_cnt_[s - 1][p], pr.bass_midi, cand_v_[s][c], cand_cnt_[s][c], sl.bass_midi);
                        if (x < best) { best = x; best_p = p; }
                    }
                }
                dp_[s][c] += best;
                bp_[s][c] = static_cast<uint8_t>(best_p);
            }
        }
        int best = 0;
        for (int c = 1; c < cand_n_[n - 1]; ++c) if (dp_[n - 1][c] < dp_[n - 1][best]) best = c;
        for (int s = n - 1; s >= from_slot; --s) {
            Slot& sl = ph.slots[s];
            sl.n = cand_cnt_[s][best];
            sl.vtype = cand_type_[s][best];
            for (int i = 0; i < sl.n; ++i) sl.v[i] = cand_v_[s][best][i];
            best = bp_[s][best];
        }
        const Slot& last = ph.slots[n - 1];
        prev_n_ = last.n;
        for (int i = 0; i < last.n; ++i) prev_v_[i] = last.v[i];
        prev_voicing_bass_ = last.bass_midi;
    }

    /* ------------------------------------------------------------ melody plan */
    static int slot_at(const Phrase& ph, int step) {
        for (int i = ph.n_slots - 1; i > 0; --i) if (step >= ph.slots[i].start) return i;
        return 0;
    }
    /* Scale-degree ladder over the chord scale, anchored on the chord tone
     * nearest to `center`. */
    static int degree_to_midi(const Slot& sl, int center, int deg, bool chord_tone) {
        const uint16_t tones = chord_mask(sl.ch);
        const uint16_t scale = sl.scale ? sl.scale : tones;
        int anchor = center;
        for (int d = 0; d < 12; ++d) {
            if (has(tones, center - d)) { anchor = center - d; break; }
            if (has(tones, center + d)) { anchor = center + d; break; }
        }
        int note = anchor;
        const int dir = deg > 0 ? 1 : -1;
        for (int k = deg > 0 ? deg : -deg; k > 0; --k) {
            for (int guard = 0; guard < 12; ++guard) { note += dir; if (has(scale, note)) break; }
        }
        if (chord_tone && !has(tones, note)) {
            for (int d = 1; d < 6; ++d) {
                if (has(tones, note - d)) { note -= d; break; }
                if (has(tones, note + d)) { note += d; break; }
            }
        }
        return clampi(note, 36, 100);
    }
    void add_note(Phrase& ph, int step, int dur, int midi, float vel, int role, int flags) {
        if (ph.n_notes >= kMaxNotes || step < 0 || step >= ph.bars * 16) return;
        PNote& n = ph.notes[ph.n_notes++];
        n.step = static_cast<uint8_t>(step);
        n.dur = static_cast<uint8_t>(clampi(dur, 1, 64));
        n.vel = static_cast<uint8_t>(clampf(vel, 0.05f, 1.0f) * 127.0f);
        n.role = static_cast<uint8_t>(role);
        n.flags = static_cast<uint8_t>(flags);
        n.midi = static_cast<int8_t>(clampi(midi, 24, 108));
    }
    void place_motif(Phrase& ph, const Motif& m, int bar, int role, int center, float vel, int flags) {
        const int total = ph.bars * 16;
        /* Keep the register of the instrument: move a motif that drifted far
         * from the center by a scale octave, then fold single notes. */
        int lo = 127, hi = -127;
        for (int i = 0; i < m.count; ++i) {
            if (m.n[i].deg < lo) lo = m.n[i].deg;
            if (m.n[i].deg > hi) hi = m.n[i].deg;
        }
        const int mid = (lo + hi) / 2;
        int shift = 0;
        while (mid + shift > 4) shift -= 7;
        while (mid + shift < -3) shift += 7;
        for (int i = 0; i < m.count; ++i) {
            const int step = bar * 16 + m.n[i].step;
            if (step >= total) break;
            const Slot& sl = ph.slots[slot_at(ph, step)];
            int midi = degree_to_midi(sl, center, m.n[i].deg + shift, m.n[i].acc == 2);
            while (midi > center + 14) midi -= 12;
            while (midi < center - 10) midi += 12;
            const float accent = m.n[i].acc == 2 ? 1.0f : (m.n[i].acc == 1 ? 0.9f : 0.78f);
            add_note(ph, step, m.n[i].dur, midi, vel * accent, role, flags | (m.n[i].acc == 2 ? nfChordTone : 0));
        }
    }
    float melody_coverage(const Phrase& ph) const {
        uint8_t cover[32];
        for (int i = 0; i < 32; ++i) cover[i] = 0;
        const int total = ph.bars * 16;
        for (int i = 0; i < ph.n_notes; ++i) {
            const PNote& n = ph.notes[i];
            if (n.role != rLead && n.role != rAnswer) continue;
            for (int s = n.step; s < n.step + n.dur && s < total; ++s) cover[s >> 3] |= static_cast<uint8_t>(1u << (s & 7));
        }
        int count = 0;
        for (int s = 0; s < total; ++s) if (cover[s >> 3] & (1u << (s & 7))) ++count;
        return static_cast<float>(count) / static_cast<float>(total);
    }
    /* Conversational floor: lead states, answer replies, the rest of the phrase
     * is silence for the melody. The negative-space budget of the mode sets
     * how many statements fit. */
    void plan_melody(const Piece& p, Phrase& ph, Rng& r) {
        const EnsDef& e = kEns[p.ens];
        const int mode = clampi(c_.mode, 0, 4);
        const float rest = kRest[mode][0] + (kRest[mode][1] - kRest[mode][0]) * r.next_f32();
        const float max_sound = 1.0f - kRest[mode][0];
        const float want_sound = 1.0f - rest;
        const int sec = ph.sec;
        /* The plan always holds the melody. melody_enabled is a gate in
         * schedule_step, so the toggle acts on the next 16th step. */
        if (sec == sIntro) {
            /* Tender opening statement on bars 2..3 so the melody welcomes the listener early! */
            if (ph.bars >= 4) {
                const int role = rLead;
                place_motif(ph, p.motif[0], 2, role, e.lead_center, 0.60f, 0);
            }
        } else {
            Motif var;
            int bar = sec == sBridge ? 1 : 0;
            int turn = 0;
            const int seq = r.chance(0.55f) ? 1 : -1;
            const bool harmonic_bloom = (sec == sB || sec == sReturn || sec == sDev);
            while (bar < ph.bars && turn < 8) {
                const bool answer = (turn & 1) == 1;
                const Motif& base = p.motif[(sec == sB || (sec == sDev && (turn & 2))) ? 1 : 0];
                int op = opNone, amount = 0, flags = 0;
                switch (sec) {
                    case sA: op = answer ? opSequence : opNone; amount = seq; break;
                    case sA1: op = answer ? opSequence : opNone; amount = answer ? seq : 0; break;
                    case sB: op = answer ? opSequence : opNone; amount = answer ? 1 : 2; break; /* emotional chorus lift! */
                    case sA2: op = answer ? opFragment : opSequence; amount = answer ? 1 : seq; break;
                    case sDev: {
                        op = answer ? opFragment : opSequence;
                        amount = seq;
                        if (r.chance(0.35f)) flags |= nfSwap;
                        break;
                    }
                    case sReturn: op = answer ? opSequence : opNone; amount = seq; break;
                    case sOutro: op = opAugment; break;
                    default: op = opAugment; flags |= nfSecondEns; break;
                }
                develop(base, var, op, amount);
                const int role = (answer && sec != sBridge && sec != sOutro) ? rAnswer : rLead;
                const EnsDef& voice = (flags & nfSecondEns) ? kEns[pieces_[ph.piece2].ens] : e;
                const int center = role == rLead ? voice.lead_center : voice.answer_center;
                const float vel = (role == rLead ? 0.72f : 0.60f) * (0.76f + 0.34f * ph.energy);
                const int before = ph.n_notes;
                place_motif(ph, var, bar, role, center, vel, flags);
                /* Lush 3rd/6th double-stop harmony on accented peak notes in B / Return / Dev! */
                if (harmonic_bloom && role == rLead && (voice.lead == FELT_PIANO || voice.lead == MODELED_RHODES)) {
                    const int added_end = ph.n_notes;
                    for (int ni = before; ni < added_end; ++ni) {
                        const PNote lead_n = ph.notes[ni];
                        if ((lead_n.flags & nfChordTone) && lead_n.dur >= 4 && lead_n.midi >= 64) {
                            const Slot& sl = ph.slots[slot_at(ph, lead_n.step)];
                            /* Find a sweet consonant 3rd or 6th below (3, 4, 8, or 9 semitones down inside scale) */
                            static constexpr int kHarm[4] = {4, 3, 9, 8};
                            for (int h = 0; h < 4; ++h) {
                                const int hm = lead_n.midi - kHarm[h];
                                if (has(sl.scale, hm)) {
                                    add_note(ph, lead_n.step, lead_n.dur, hm, (lead_n.vel / 127.0f) * 0.62f, rLead, 0);
                                    break;
                                }
                            }
                        }
                    }
                }
                if (melody_coverage(ph) > max_sound + 0.06f && turn > 0) { ph.n_notes = static_cast<uint8_t>(before); break; }
                const int span_bars = (var.span + 15) / 16;
                const int gap = melody_coverage(ph) >= want_sound ? 1 : (r.chance(0.35f) ? 1 : 0);
                bar += span_bars + gap;
                ++turn;
            }
            /* Too much silence: state a fragment in the first empty bar, then
             * lengthen notes toward the next onset (both with fixed caps). */
            const float min_sound = 1.0f - kRest[mode][1];
            for (int guard = 0; guard < 6 && sec != sBridge && melody_coverage(ph) < min_sound; ++guard) {
                int empty = -1;
                for (int b = 0; b < ph.bars && empty < 0; ++b) {
                    bool used = false;
                    for (int i = 0; i < ph.n_notes && !used; ++i)
                        used = (ph.notes[i].role == rLead || ph.notes[i].role == rAnswer) && ph.notes[i].step / 16 == b;
                    if (!used) empty = b;
                }
                if (empty < 0) break;
                develop(p.motif[guard & 1], var, opFragment, 1 + guard);
                const int role = (guard & 1) ? rAnswer : rLead;
                const int before = ph.n_notes;
                place_motif(ph, var, empty, role, role == rLead ? e.lead_center : e.answer_center, 0.5f * (0.7f + 0.5f * ph.energy), 0);
                if (ph.n_notes == before) break;
                if (melody_coverage(ph) > max_sound) { ph.n_notes = static_cast<uint8_t>(before); break; }
            }
            for (int round = 0; round < 12 && sec != sBridge && melody_coverage(ph) < min_sound; ++round) {
                bool grew = false;
                for (int i = 0; i < ph.n_notes && melody_coverage(ph) < min_sound; ++i) {
                    PNote& n = ph.notes[i];
                    if (n.role != rLead && n.role != rAnswer) continue;
                    int limit = ph.bars * 16;
                    for (int j = 0; j < ph.n_notes; ++j) {
                        const PNote& o = ph.notes[j];
                        if ((o.role == rLead || o.role == rAnswer) && o.step > n.step && o.step < limit) limit = o.step;
                    }
                    if (n.step + n.dur < limit && n.dur < 32) { ++n.dur; grew = true; }
                }
                if (!grew) break;
            }
            /* Thin the weakest notes until the budget holds (fixed cap). */
            for (int guard = 0; guard < 24 && melody_coverage(ph) > max_sound; ++guard) {
                int weakest = -1;
                for (int i = 0; i < ph.n_notes; ++i) {
                    const PNote& n = ph.notes[i];
                    if (n.role != rLead && n.role != rAnswer) continue;
                    if (weakest < 0 || n.vel < ph.notes[weakest].vel || (n.vel == ph.notes[weakest].vel && (n.step & 3) != 0)) weakest = i;
                }
                if (weakest < 0) break;
                ph.notes[weakest] = ph.notes[--ph.n_notes];
            }
        }
        ph.rest_ratio = 1.0f - melody_coverage(ph);       /* measured, for telemetry and tests */
        plan_texture(p, ph, r);
    }
    void plan_texture(const Piece& p, Phrase& ph, Rng& r) {
        const EnsDef& e = kEns[p.ens];
        const float en = ph.energy;
        if (ph.is_bridge) {
            /* The thread: one long guide tone per chord on the next ensemble's lead. */
            const EnsDef& next = kEns[pieces_[ph.piece2].ens];
            for (int i = 0; i < ph.n_slots; i += 2) {
                const Slot& sl = ph.slots[i];
                add_note(ph, sl.start, sl.len > 24 ? 24 : sl.len, degree_to_midi(sl, next.lead_center - 5, 0, true), 0.40f, rTexture, nfSecondEns | nfSwap);
            }
            return;
        }
        switch (e.tex_style) {
            case txSwell:
                for (int i = 0; i < ph.n_slots; ++i) {
                    const Slot& sl = ph.slots[i];
                    if (ph.sec == sIntro && i == 0) continue;
                    if (!r.chance(0.55f + 0.3f * en)) continue;
                    add_note(ph, sl.start, sl.len, degree_to_midi(sl, e.tex_center, r.range_int(0, 1), true), 0.36f + 0.25f * en, rTexture, 0);
                }
                break;
            case txDroplets:
                for (int bar = 0; bar < ph.bars; ++bar) {
                    if (!r.chance(0.30f + 0.35f * en)) continue;
                    const int step = bar * 16 + 2 * r.range_int(1, 7);
                    const Slot& sl = ph.slots[slot_at(ph, step)];
                    add_note(ph, step, 6, degree_to_midi(sl, e.tex_center, r.range_int(-2, 3), true), 0.30f + 0.2f * r.next_f32(), rTexture, 0);
                    if (r.chance(0.4f)) add_note(ph, step + 3, 6, degree_to_midi(sl, e.tex_center, r.range_int(1, 5), false), 0.26f, rTexture, 0);
                }
                break;
            case txFill: {
                /* A rising figure over the last chord of the phrase. */
                if (!r.chance(0.35f + 0.4f * en)) break;
                const int start = (ph.bars - 1) * 16 + 8;
                const Slot& sl = ph.slots[slot_at(ph, start)];
                const int count = r.range_int(3, 5);
                for (int i = 0; i < count; ++i)
                    add_note(ph, start + i * 2, 5, degree_to_midi(sl, e.tex_center, i * 2 - 2, i == count - 1), 0.34f + 0.05f * i, rTexture, 0);
                break;
            }
            case txOffbeat:
                for (int bar = 0; bar < ph.bars; ++bar) {
                    if (!r.chance(0.25f + 0.3f * en)) continue;
                    static constexpr uint8_t kOffbeat[3] = {6, 10, 14};
                    const int step = bar * 16 + kOffbeat[r.range_int(0, 2)];
                    const Slot& sl = ph.slots[slot_at(ph, step)];
                    add_note(ph, step, 3, degree_to_midi(sl, e.tex_center, 0, true), 0.36f, rTexture, 0);
                    add_note(ph, step, 3, degree_to_midi(sl, e.tex_center, 2, true), 0.32f, rTexture, 0);
                }
                break;
            default: break;      /* txInterlock is generated per step */
        }
    }

    /* ----------------------------------------------------------- groove plan */
    /* A new groove for each section: the fixed hits of the family skeleton plus
     * ghost notes drawn from a metrical probability field. */
    void gen_patterns(const Piece& p, Phrase& ph, Rng& r) {
        const EnsDef& e = kEns[p.ens];
        const float en = ph.energy;
        const int fam = p.groove;
        ph.drum_fam = static_cast<uint8_t>(fam);
        for (int lane = 0; lane < 4; ++lane) {
            for (int st = 0; st < 16; ++st) {
                const int d = kSkel[fam][lane][st];
                int vel = 0;
                if (d >= 5) vel = 50 + d * 8;
                else if (d >= 1) { if (r.next_f32() < d * 0.13f * (0.5f + en)) vel = 28 + d * 6; }
                else if (lane == 1 || lane == 2) {
                    const float field = (st & 1) ? 1.0f : ((st & 3) == 2 ? 0.6f : 0.2f);
                    if (fam != dfNone && fam != dfShaker && fam != dfBrush && r.next_f32() < 0.05f * field * en) vel = 24 + r.range_int(0, 10);
                }
                ph.drum[lane][st] = static_cast<uint8_t>(vel);
            }
        }
        /* Move one secondary kick by a 16th. */
        if (fam != dfNone && r.chance(0.3f)) {
            for (int st = 4; st < 15; ++st) {
                if (ph.drum[0][st] > 0 && ph.drum[0][st] < 122 && ph.drum[0][st + 1] == 0 && ph.drum[0][st - 1] == 0) {
                    const int to = r.chance(0.5f) ? st + 1 : st - 1;
                    ph.drum[0][to] = ph.drum[0][st];
                    ph.drum[0][st] = 0;
                    break;
                }
            }
        }
        /* Comp rhythm. */
        for (int st = 0; st < 16; ++st) ph.comp[st] = 0;
        if (e.comp_style == csStabs) {
            static constexpr float kStab[16] = {0.9f, 0, 0, 0.25f, 0, 0, 0.5f, 0, 0.25f, 0, 0.4f, 0.15f, 0, 0, 0.3f, 0};
            for (int st = 0; st < 16; ++st) if (r.next_f32() < kStab[st] * (0.6f + 0.6f * en)) ph.comp[st] = static_cast<uint8_t>(st == 0 ? 96 : 58 + r.range_int(0, 22));
            ph.comp[0] = ph.comp[0] ? ph.comp[0] : 90;
        } else if (e.comp_style == csArp) {
            if (p.ens == eHalo) {
                for (int st = 0; st < 16; st += 2) if (r.next_f32() < 0.55f + 0.35f * en) ph.comp[st] = static_cast<uint8_t>((st & 7) == 0 ? 84 : 60);
            } else {
                static constexpr float kArp[16] = {1.0f, 0, 0, 0, 0, 0, 0.6f, 0, 0.3f, 0, 0, 0, 0.55f, 0, 0.2f, 0};
                for (int st = 0; st < 16; ++st) if (r.next_f32() < kArp[st] * (0.7f + 0.4f * en)) ph.comp[st] = static_cast<uint8_t>(st == 0 ? 84 : 62);
            }
            ph.comp[0] = ph.comp[0] ? ph.comp[0] : 80;
        } else if (e.comp_style == csLattice) {
            /* Breathing minimalist Euclidean pulse (hypnotic, never frantic). */
            const int k = 4 + r.range_int(0, 2) + (en > 0.78f ? 1 : 0);
            const int rot = r.range_int(0, 15);
            for (int st = 0; st < 16; ++st) if (((st * k) % 16) < k) ph.comp[(st + rot) & 15] = static_cast<uint8_t>(56 + r.range_int(0, 18));
        }
        /* Bass rhythm for the lo-fi style: 1 root, 2 fifth, 3 octave, 4 approach note. */
        for (int st = 0; st < 16; ++st) ph.bass[st] = 0;
        ph.bass[0] = 1;
        if (e.bass_style == bsLofi) {
            if (r.chance(0.15f)) ph.bass[3] = 1;
            if (r.chance(0.35f)) ph.bass[6] = 2;
            else if (r.chance(0.2f)) ph.bass[7] = 1;
            if (r.chance(0.5f)) ph.bass[8] = static_cast<uint8_t>(r.chance(0.7f) ? 1 : 3);
            if (r.chance(0.4f * (0.5f + en))) ph.bass[10] = static_cast<uint8_t>(r.chance(0.5f) ? 2 : 1);
            if (r.chance(0.45f)) ph.bass[14] = 4;
            else if (r.chance(0.15f)) ph.bass[15] = 4;
        }
    }
    static uint8_t section_drum_mask(int sec, int fam) {
        if (fam == dfNone) return 0;
        switch (sec) {
            case sIntro: return fam == dfShaker ? 0x08 : 0x00;
            case sA: return fam == dfBrush ? 0x0F : 0x0D;
            case sOutro: return 0x0C;
            case sBridge: return 0x00;
            default: return 0x0F;
        }
    }
    /* Per-bar variation: one or two small changes, and a fill in the last bar. */
    void plan_bar(const Phrase& ph, int bar, Rng& r) {
        for (int lane = 0; lane < 4; ++lane) for (int st = 0; st < 16; ++st) bar_drum_[lane][st] = ph.drum[lane][st];
        const int fam = ph.drum_fam;
        const int changes = 1 + (r.chance(0.5f) ? 1 : 0);
        for (int k = 0; k < changes; ++k) {
            const int lane = r.chance(0.15f) ? 0 : r.range_int(1, 3);
            const int st = r.range_int(1, 15);
            uint8_t& hit = bar_drum_[lane][st];
            if (fam == dfNone) continue;
            if (hit > 0 && hit < 50) hit = 0;
            else if (hit == 0 && (st & 1) && kSkel[fam][lane][st & 14] > 0 && lane != 0) hit = static_cast<uint8_t>(26 + r.range_int(0, 10));
            else if (hit >= 50 && (st & 3) != 0) hit = static_cast<uint8_t>(clampi(hit + r.range_int(-12, 12), 50, 122));
        }
        if (fam == dfBrush) {
            /* Organic multi-bar jazz brush variation: never play the same 1-bar loop twice */
            const bool quiet_bar = (bar & 3) == 2 && r.chance(0.45f);
            if (quiet_bar) {
                /* Let the piano & upright bass breathe with just a single gentle brush whisper */
                for (int st = 0; st < 16; ++st) { bar_drum_[1][st] = 0; bar_drum_[2][st] = 0; }
                bar_drum_[2][0] = static_cast<uint8_t>(48 + r.range_int(0, 16));
                if (r.chance(0.5f)) bar_drum_[1][12] = static_cast<uint8_t>(38 + r.range_int(0, 14));
            } else {
                /* Vary swirl placement & swell length across bars */
                if ((bar & 1) == 1 && r.chance(0.55f)) {
                    bar_drum_[2][0] = 0;
                    bar_drum_[2][4] = static_cast<uint8_t>(56 + r.range_int(0, 18));
                } else {
                    bar_drum_[2][0] = static_cast<uint8_t>(54 + r.range_int(0, 24));
                }
                if (r.chance(0.35f)) bar_drum_[1][4] = 0;
                else bar_drum_[1][4] = static_cast<uint8_t>(44 + r.range_int(0, 24));
                if (r.chance(0.30f)) bar_drum_[1][12] = 0;
                else bar_drum_[1][12] = static_cast<uint8_t>(42 + r.range_int(0, 26));
                /* Occasional swung jazz skip ghost note */
                if (r.chance(0.45f)) bar_drum_[1][r.chance(0.5f) ? 7 : 15] = static_cast<uint8_t>(26 + r.range_int(0, 14));
            }
        }
        const bool fill = bar == ph.bars - 1 && fam != dfNone;
        const bool do_fill = r.chance(0.75f);
        if (fill && do_fill) {
            if (fam == dfBoomBap || fam == dfNeoSoul) {
                if (r.chance(0.6f)) bar_drum_[1][13] = 34;
                if (r.chance(0.6f)) bar_drum_[1][14] = 46;
                if (r.chance(0.5f)) bar_drum_[1][15] = 58;
                if (r.chance(0.3f)) bar_drum_[0][15] = 70;
                if (r.chance(0.4f)) bar_drum_[3][14] = 60;
            } else if (fam == dfHalftime) {
                bar_drum_[1][14] = 52;
                if (r.chance(0.5f)) bar_drum_[1][11] = 36;
            } else if (fam == dfMinimal) {
                for (int st = 12; st < 16; ++st) bar_drum_[2][st] = static_cast<uint8_t>(36 + 6 * (st - 12));
            } else if (fam == dfBrush) {
                bar_drum_[2][12] = static_cast<uint8_t>(78 + r.range_int(0, 12));
                if (r.chance(0.55f)) bar_drum_[1][14] = static_cast<uint8_t>(34 + r.range_int(0, 14));
                if (r.chance(0.35f)) bar_drum_[1][15] = static_cast<uint8_t>(44 + r.range_int(0, 14));
            } else if (fam == dfShaker) {
                for (int st = 12; st < 16; ++st) bar_drum_[3][st] = static_cast<uint8_t>(60 + 8 * (st - 12));
            }
        }
    }

    /* --------------------------------------------------------- phrase assembly */
    void plan_next_phrase(bool force_bridge) {
        Phrase& ph = ph_[1 - cur_];
        mem_zero(&ph, sizeof(Phrase));
        ph.switch_step = 255;
        Piece* p = &pieces_[plan_piece_];
        /* Form cursor. */
        int sec, phrase_in_sec, phrases_in_sec;
        if (force_bridge) {
            while (sec_i_ < p->n_secs - 1) ++sec_i_;
            sec_phrase_ = 0;
        }
        if (sec_i_ >= p->n_secs) sec_i_ = static_cast<uint8_t>(p->n_secs - 1);
        sec = p->secs[sec_i_].sec;
        phrases_in_sec = p->secs[sec_i_].phrases;
        phrase_in_sec = sec_phrase_;
        const bool new_section = phrase_in_sec == 0;
        ph.sec = static_cast<uint8_t>(sec);
        ph.piece = plan_piece_;
        ph.piece2 = plan_piece_;
        ph.last_in_section = phrase_in_sec == phrases_in_sec - 1;
        ph.energy = clampf(kEnergy[sec] + 0.06f * phrase_in_sec, 0.2f, 1.0f);
        ph.is_bridge = sec == sBridge;
        const EnsDef& e = kEns[p->ens];
        Rng& rf = p->r_form;
        Rng& rh = p->r_harm;

        if (ph.is_bridge) {
            /* Choose the next piece now: the bridge needs its key and ensemble. */
            const uint8_t other = static_cast<uint8_t>(1 - plan_piece_);
            prepare_piece(pieces_[other], p);
            ph.piece2 = other;
            const float bar_sec = 240.0f / bpm_;
            const float want_sec = user_bridge_ ? 21.0f : 22.0f + 16.0f * rf.next_f32();      /* 20..45 s */
            const int max_bars = e.chord_steps == 32 ? 14 : 15;
            int bars = clampi(static_cast<int>(want_sec / bar_sec + 0.5f), 4, max_bars);
            while (static_cast<float>(bars) * bar_sec < 20.0f && bars < max_bars) ++bars;
            user_bridge_ = false;
            layout_slots(ph, bars, bars > 8 ? 32 : 16, false, rf);
            ph.bridge_type = static_cast<uint8_t>(bridge_chords(*p, pieces_[other], ph, rh));
            ph.switch_step = ph.slots[ph.n_slots * 3 / 5].start;      /* the next ensemble enters here */
            last_bars_ = 0;
        } else {
            layout_slots(ph, draw_phrase_bars(e, sec, rf), e.chord_steps, e.motion >= 0.6f, rf);
            const int n = ph.n_slots;
            const int cad_draw = rh.range_int(0, 9);
            int cadence = ph.last_in_section ? (cad_draw < 6 ? cadClosed : (cad_draw < 8 ? cadDeceptive : cadBackdoor)) : (cad_draw < 6 ? cadHalf : cadClosed);
            Chord fresh[kMaxSlots];
            switch (sec) {
                case sIntro:
                    fill_from_theme(*p, ph, 0, cadHalf, rh);
                    break;
                case sB:
                    fill_from_theme(*p, ph, 1, cadence, rh);
                    break;
                case sDev:
                    /* Contrasting diatonic emotional progression (never chromatic out-of-key Tonnetz!) */
                    gen_modal(*p, fresh, n, (p->index + 2) % 6, rh);
                    for (int i = 0; i < n; ++i) ph.slots[i].ch = fresh[i];
                    break;
                case sOutro:
                    fill_from_theme(*p, ph, 0, cadClosed, rh);
                    break;
                default:
                    fill_from_theme(*p, ph, 0, cadence, rh);
                    if (sec == sA1 || sec == sA2) reharmonize(*p, ph, 1, rh);
                    break;
            }
        }
        /* Singing pentatonic-core melody scale per chord: warm 5-note pentatonic core + sweet chord tones,
         * strictly excluding avoid notes (semitone above any chord tone). */
        for (int i = 0; i < ph.n_slots; ++i) {
            Slot& sl = ph.slots[i];
            const Piece& key_piece = (ph.is_bridge && i >= bridge_key_switch_) ? pieces_[ph.piece2] : *p;
            const uint16_t tones = chord_mask(sl.ch);
            const uint16_t penta = rotate(kPentaCore[key_piece.mode], key_piece.tonic);
            uint16_t clash = 0;      /* avoid notes: a semitone above a chord tone */
            for (int t = 0; t < 12; ++t) if (has(tones, t)) clash |= bit(t + 1);
            sl.scale = static_cast<uint16_t>(tones | (penta & ~clash));
        }
        plan_bass(*p, ph, e, p->r_bass);
        plan_quartal_ = p->mode == kQuartal && !ph.is_bridge;
        plan_voicings(ph);
        /* Patterns: a new groove per section, the same groove inside a section. */
        const Phrase& old = ph_[cur_];
        if (new_section || !started_ || old.piece != ph.piece || groove_seen_ != c_.groove) {
            if (groove_seen_ != c_.groove && c_.groove >= SONE_GROOVE_BOOM_BAP && c_.groove <= SONE_GROOVE_BROKEN_NEOSOUL &&
                kEns[p->ens].drum_fam != dfNone && kEns[p->ens].drum_fam != dfShaker) p->groove = static_cast<uint8_t>(c_.groove);
            groove_seen_ = c_.groove;
            gen_patterns(*p, ph, p->r_groove);
        } else {
            for (int lane = 0; lane < 4; ++lane) for (int st = 0; st < 16; ++st) ph.drum[lane][st] = old.drum[lane][st];
            for (int st = 0; st < 16; ++st) { ph.comp[st] = old.comp[st]; ph.bass[st] = old.bass[st]; }
            ph.drum_fam = old.drum_fam;
        }
        ph.drum_mask = section_drum_mask(sec, ph.drum_fam);
        if (sec == sA && phrase_in_sec > 0) ph.drum_mask = section_drum_mask(sA1, ph.drum_fam);
        plan_melody(*p, ph, p->r_motif);

        /* Advance the form cursor. */
        if (ph.is_bridge) {
            plan_piece_ = ph.piece2;
            sec_i_ = 0;
            sec_phrase_ = 0;
        } else if (++sec_phrase_ >= phrases_in_sec) {
            sec_phrase_ = 0;
            ++sec_i_;
        }
        next_ready_ = true;
        ++phrase_count_;
    }

    void start_session() {
        started_ = true;
        plan_piece_ = 0;
        prepare_piece(pieces_[0], nullptr);
        sec_i_ = 0;
        sec_phrase_ = 0;
        cur_ = 1;                 /* plan_next_phrase writes into ph_[1 - cur_] = ph_[0] */
        ph_[1].piece = 0;
        started_ = false;         /* the first plan must not read an old phrase */
        plan_next_phrase(false);
        started_ = true;
        cur_ = 0;
        next_ready_ = false;
        pos_ = -1;
        pad_level_ = kEns[pieces_[0].ens].pad_level;
        now_chord_ = ph_[0].slots[0].ch;
    }

    /* ---------------------------------------------------------- step sequencer */
    uint32_t when(uint32_t base, int role, int st, float extra_sec) const {
        float t = kPocket[role] + 0.6f * (drift_shared_[0] + drift_shared_[1]) + 0.4f * (drift_ind_[role][0] + drift_ind_[role][1]) + extra_sec;
        if (st & 1) t += swing_sec_;
        const float frames = static_cast<float>(base) + t * sr_;
        return frames < 0.0f ? 0u : static_cast<uint32_t>(frames);
    }
    float human(float vel) { return clampf(vel * (1.0f + 0.08f * rng_human_.next_bipolar()), 0.04f, 1.0f); }
    static float ou(float x, float dt, float tau, float sigma, Rng& r) {
        const float a = exp_f(-dt / tau);
        return x * a + sigma * sqrt_f(1.0f - a * a) * r.next_gauss();
    }

    void on_step(uint32_t off, InstrumentEngine& inst) {
        /* 1. Phrase rollover. */
        if (pos_ >= 0 && pos_ >= ph_[cur_].bars * 16) {
            if (!next_ready_) plan_next_phrase(false);
            cur_ = static_cast<uint8_t>(1 - cur_);
            next_ready_ = false;
            after_bridge_ = ph_[1 - cur_].is_bridge;
            pos_ = 0;
            ++played_count_;
        }
        Phrase& ph = ph_[cur_];
        const int total = ph.bars * 16;

        /* 2. Tight, subtle human micro-timing (no sloppy hand lag!). */
        drift_shared_[0] = ou(drift_shared_[0], step_sec_, 1.6f, 0.0012f, rng_time_);
        drift_shared_[1] = ou(drift_shared_[1], step_sec_, 14.0f, 0.0018f, rng_time_);
        for (int i = 0; i < kRoleCount; ++i) {
            drift_ind_[i][0] = ou(drift_ind_[i][0], step_sec_, 1.1f, 0.0010f, rng_time_);
            drift_ind_[i][1] = ou(drift_ind_[i][1], step_sec_, 9.0f, 0.0010f, rng_time_);
        }

        /* 3. Things that happen exactly now. */
        if (pos_ >= 0) {
            const int si = slot_at(ph, pos_);
            const Slot& sl = ph.slots[si];
            if (sl.start == pos_) {
                now_chord_ = sl.ch;
                const EnsDef& e = ens_of(ph, pos_);
                /* Pedal change on each new chord. Only a piano comp presses it again. */
                inst.set_pedal_down(false, 36.0f + sl.ch.root);
                pedal_repress_ = e.comp == FELT_PIANO;
            } else if (pedal_repress_) {
                inst.set_pedal_down(true, 36.0f + sl.ch.root);
                pedal_repress_ = false;
            }
            /* Pad cycles advance on the step grid, so retunes are deterministic. */
            for (int i = 0; i < kPads; ++i) {
                pad_phase_[i] += step_sec_ / kPadCycle[i];
                if (pad_phase_[i] >= 1.0f) { pad_phase_[i] -= 1.0f; retune_pad(i); }
            }
        }

        /* 4. A requested variation ends the phrase at the end of this bar. The
         *    first phrase after a bridge plays to its end, so two bridges never
         *    touch. A settings change also replaces a bridge that is planned but
         *    not yet audible, because that bridge leads to the old settings. */
        if (ph.is_bridge) {
            want_bridge_ = false;        /* this bridge is the variation */
        } else if (pos_ >= 0 && (want_bridge_ || cfg_bridge_)) {
            const bool planned = next_ready_ && ph_[1 - cur_].is_bridge;
            const int new_end = after_bridge_ ? total : (pos_ / 16 + 1) * 16;
            if (planned && !cfg_bridge_) {
                want_bridge_ = false;    /* the planned bridge serves the request */
            } else if (pos_ + 1 < new_end) {
                if (new_end < total) {
                    ph.bars = static_cast<uint8_t>(new_end / 16);
                    int n = 0;
                    while (n < ph.n_slots && ph.slots[n].start < new_end) ++n;
                    ph.n_slots = static_cast<uint8_t>(n);
                    Slot& last = ph.slots[n - 1];
                    last.len = static_cast<uint8_t>(new_end - last.start);
                }
                /* The bridge continues from the voicing that sounds last. */
                const Slot& last = ph.slots[ph.n_slots - 1];
                prev_n_ = last.n;
                for (int i = 0; i < last.n; ++i) prev_v_[i] = last.v[i];
                prev_voicing_bass_ = last.bass_midi;
                prev_bass_ = last.bass_midi;
                plan_piece_ = ph.piece;
                user_bridge_ = true;
                plan_next_phrase(true);
                want_bridge_ = false;
                cfg_bridge_ = false;
            }
        }

        /* 5. Plan the next phrase one bar before this one ends. */
        const int end_now = ph.bars * 16;
        if (pos_ >= 0 && !next_ready_ && pos_ >= end_now - 16) plan_next_phrase(false);

        /* 6. Schedule the notes of the next step. */
        const float swing_base = ens_of(ph, pos_ < 0 ? 0 : pos_).swing;
        swing_sec_ = swing_base * step_sec_ * clampf(1.35f - (bpm_ - 56.0f) / 80.0f, 0.55f, 1.35f);
        const uint32_t base = off + static_cast<uint32_t>(step_sec_ * sr_);
        const int target = pos_ + 1;
        if (target >= end_now) {
            if (next_ready_) schedule_step(ph_[1 - cur_], 0, base, inst);
        } else {
            schedule_step(ph, target, base, inst);
        }
        ++pos_;
    }

    void schedule_step(const Phrase& ph, int s, uint32_t base, InstrumentEngine& inst) {
        const Piece& piece = pieces_[ph.piece];
        Rng& rg = pieces_[ph.piece].r_groove;
        const int st = s & 15;
        if (st == 0) plan_bar(ph, s / 16, rg);
        const int si = slot_at(ph, s);
        const Slot& sl = ph.slots[si];
        const bool slot_start = sl.start == s;
        const EnsDef& e = ens_of(ph, s);
        const float en = ph.energy;
        const float bright = clampf(c_.brightness * (0.75f + 0.4f * en), 0.0f, 1.0f);
        const bool speaker = speaker_route();
        /* A bridge fades the old ensemble out and the new one in. */
        float fade = 1.0f;
        if (ph.is_bridge) {
            const float x = static_cast<float>(s) / static_cast<float>(ph.bars * 16);
            fade = (ph.switch_step != 255 && s >= ph.switch_step) ? 0.55f + 0.35f * x : 1.0f - 0.6f * x;
        }
        const float dur_step = step_sec_;

        /* --- comp (mode-blended pianist accompaniment: flowing broken-chord in Drift/Steady,
         *     buoyant melodic-EDM piano pulse in Pulse/Lucid; tight 3-4ms pro hand sync!) */
        const float comp_vel = (0.46f + 0.26f * en) * fade;
        const bool is_keys = e.comp == FELT_PIANO || e.comp == MODELED_RHODES || e.comp == WURLITZER;
        const bool edm_pulse = (c_.mode == SONE_MODE_ADHD_BETA || c_.mode == SONE_MODE_ADHD_GAMMA);
        switch (e.comp_style) {
            case csBlock:
            case csStabs: {
                if (sl.n == 0) break;
                const InstrumentKind ck = static_cast<InstrumentKind>(e.comp);
                const float tight_roll = 0.0035f; /* 3.5 ms/note (~12 ms max total: crisp, zero hand lag!) */
                int lh = sl.bass_midi;
                while (lh > 48) lh -= 12;
                while (lh < 36) lh += 12;
                /* Use the chord's true 5th above lh (never lh+7 on a 1st-inversion slash chord!). */
                const int fifth_pc = pc(sl.ch.root + kQual[sl.ch.qual].fifth);
                int lh5 = lh + pc(fifth_pc - lh);
                if (lh5 < lh + 3) lh5 += 12;
                const int lh8 = lh + 12;
                const int rel_step = s - sl.start;
                const float rem_dur = static_cast<float>(sl.len - rel_step) * dur_step * 0.96f;

                if (is_keys && !edm_pulse) {
                    /* FLOWING BROKEN-CHORD / ROLLING LOFI GIRL PIANO (Drift & Steady) */
                    if (slot_start) {
                        /* Warm left-hand root + clean right-hand shell landing TOGETHER */
                        float off_sec = 0.0f;
                        if (sl.v[0] > lh + 3) {
                            inst.trigger_note(ck, static_cast<float>(lh), human(comp_vel * 0.94f),
                                rem_dur, -0.22f, bright, 0.20f * e.wet, speaker, when(base, rComp, st, 0.0f));
                            off_sec = tight_roll;
                        }
                        for (int i = 0; i < sl.n; ++i) {
                            const float v = comp_vel * (i == sl.n - 1 ? 0.96f : 0.78f + 0.04f * i);
                            inst.trigger_note(ck, sl.v[i], human(v), minf(rem_dur, 10.0f * dur_step),
                                -0.14f + 0.10f * i, bright, 0.20f * e.wet, speaker,
                                when(base, rComp, st, off_sec + tight_roll * i));
                        }
                    } else if (!ph.is_bridge) {
                        /* Gentle rolling 8th-note inner motion so the piano flows like water */
                        int note_a = -1, note_b = -1;
                        float vel_mul = 0.0f;
                        float ndur = 3.2f * dur_step;
                        const int pat = piece.piano_style & 3;
                        const int n_top = sl.n - 1;
                        const int v0 = sl.v[0];
                        const int v1 = sl.v[n_top >= 1 ? 1 : 0];
                        const int vt = sl.v[n_top];
                        if (pat == 0) {
                            /* Classic Lofi Girl rolling 1-5-v0-v1-vt-v1-5-v0 */
                            switch (st) {
                                case 2:  note_a = lh5; vel_mul = 0.56f; break;
                                case 4:  note_a = v0;  vel_mul = 0.62f; break;
                                case 6:  note_a = v1;  vel_mul = 0.58f; break;
                                case 8:  note_a = vt;  vel_mul = 0.64f; ndur = 4.0f * dur_step; break;
                                case 10: note_a = v1;  vel_mul = 0.52f; break;
                                case 12: note_a = lh5; vel_mul = 0.56f; break;
                                case 14: note_a = v0;  vel_mul = 0.50f; break;
                                default: break;
                            }
                        } else if (pat == 1) {
                            /* Porter / Nurture acoustic arpeggio with open breath at bar end */
                            switch (st) {
                                case 2:  note_a = lh5; vel_mul = 0.56f; break;
                                case 4:  note_a = (lh8 < v1) ? lh8 : v0; vel_mul = 0.62f; break;
                                case 6:  note_a = v1;  vel_mul = 0.60f; break;
                                case 8:  note_a = vt;  vel_mul = 0.66f; ndur = 4.5f * dur_step; break;
                                case 10: note_a = v0;  vel_mul = 0.52f; break;
                                case 12: note_a = lh5; vel_mul = 0.54f; break;
                                default: break;
                            }
                        } else if (pat == 2) {
                            /* Warm ballad syncopated inner pulse */
                            switch (st) {
                                case 4:  note_a = lh5; vel_mul = 0.58f; break;
                                case 6:  note_a = v0; note_b = v1; vel_mul = 0.64f; ndur = 4.0f * dur_step; break;
                                case 10: note_a = vt;  vel_mul = 0.60f; break;
                                case 12: note_a = lh5; vel_mul = 0.54f; break;
                                case 14: note_a = v1;  vel_mul = 0.52f; break;
                                default: break;
                            }
                        } else {
                            /* Intimate dotted-8th ripple */
                            switch (st) {
                                case 3:  note_a = lh5; vel_mul = 0.58f; break;
                                case 6:  note_a = v1;  vel_mul = 0.64f; break;
                                case 8:  note_a = lh; note_b = vt; vel_mul = 0.60f; ndur = 4.0f * dur_step; break;
                                case 12: note_a = v0;  vel_mul = 0.54f; break;
                                case 14: note_a = v1;  vel_mul = 0.50f; break;
                                default: break;
                            }
                        }
                        if (note_a > 0) {
                            const float pan_a = clampf((static_cast<float>(note_a) - 60.0f) / 32.0f, -0.35f, 0.35f);
                            inst.trigger_note(ck, static_cast<float>(note_a), human(comp_vel * vel_mul),
                                minf(rem_dur, ndur), pan_a, bright * 0.92f, 0.22f * e.wet, speaker,
                                when(base, rComp, st, 0.0f));
                        }
                        if (note_b > 0 && note_b != note_a) {
                            const float pan_b = clampf((static_cast<float>(note_b) - 60.0f) / 32.0f, -0.35f, 0.35f);
                            inst.trigger_note(ck, static_cast<float>(note_b), human(comp_vel * vel_mul * 0.92f),
                                minf(rem_dur, ndur), pan_b, bright * 0.94f, 0.22f * e.wet, speaker,
                                when(base, rComp, st, tight_roll));
                        }
                    }
                } else {
                    /* BRIGHTER MELODIC-EDM PIANO PULSE (Pulse & Lucid — buoyant 3-3-2 syncopated lift!) */
                    const int pat = piece.piano_style & 1;
                    /* Pattern 0: 0 (full), 3 (arp), 6 (push), 10 (push), 12 (warm), 14 (sparkle pickup)
                     * Pattern 1: 0 (full), 4 (arp), 6 (push), 8 (bass+top), 12 (push), 14 (pickup) */
                    int hit = 0; /* 1=full chord, 2=upper push, 3=single sparkle arp */
                    if (slot_start || st == 0) hit = 1;
                    else if (pat == 0) {
                        if (st == 6 || st == 10) hit = 2;
                        else if (st == 3 || st == 12 || st == 14) hit = 3;
                    } else {
                        if (st == 6 || st == 12) hit = 2;
                        else if (st == 4 || st == 8 || st == 14) hit = 3;
                    }
                    if (hit == 1) {
                        const float dur = 4.5f * dur_step;
                        float off_sec = 0.0f;
                        if (sl.v[0] > lh + 3) {
                            inst.trigger_note(ck, static_cast<float>(lh), human(comp_vel * 0.96f),
                                minf(rem_dur, 6.0f * dur_step), -0.20f, bright, 0.18f * e.wet, speaker,
                                when(base, rComp, st, 0.0f));
                            off_sec = tight_roll;
                        }
                        for (int i = 0; i < sl.n; ++i) {
                            const float v = comp_vel * (i == sl.n - 1 ? 1.04f : 0.84f);
                            inst.trigger_note(ck, sl.v[i], human(v), minf(rem_dur, dur),
                                -0.16f + 0.11f * i, minf(1.0f, bright + 0.08f), 0.18f * e.wet, speaker,
                                when(base, rComp, st, off_sec + tight_roll * i));
                        }
                    } else if (hit == 2) {
                        const float dur = 3.2f * dur_step;
                        const int start_i = sl.n > 3 ? 1 : 0;
                        if (st == 6) {
                            inst.trigger_note(ck, static_cast<float>(lh5), human(comp_vel * 0.62f),
                                dur, -0.16f, bright, 0.16f * e.wet, speaker, when(base, rComp, st, 0.0f));
                        }
                        for (int i = start_i; i < sl.n; ++i) {
                            const float v = comp_vel * (st == 6 ? 0.84f : 0.72f);
                            inst.trigger_note(ck, sl.v[i], human(v), minf(rem_dur, dur),
                                -0.12f + 0.11f * i, minf(1.0f, bright + 0.10f), 0.18f * e.wet, speaker,
                                when(base, rComp, st, tight_roll * (i - start_i)));
                        }
                    } else if (hit == 3) {
                        const int n_top = sl.n - 1;
                        const int note = (st == 3 || st == 4) ? lh5 : ((st == 14) ? sl.v[n_top] : sl.v[n_top >= 1 ? 1 : 0]);
                        inst.trigger_note(ck, static_cast<float>(note), human(comp_vel * 0.58f),
                            2.4f * dur_step, 0.12f, minf(1.0f, bright + 0.08f), 0.20f * e.wet, speaker,
                            when(base, rComp, st, 0.0f));
                    }
                }
                break;
            }
            case csArp: {
                const int v = ph.comp[st];
                if (v == 0 || sl.n == 0) break;
                if (slot_start) arp_i_ = 0;
                /* 3 organic harp broken-chord patterns instead of a mechanical up-down triangle loop. */
                static constexpr uint8_t kHarpPat[3][6] = {
                    {0, 2, 1, 3, 2, 3},
                    {0, 1, 3, 2, 1, 3},
                    {0, 2, 3, 1, 2, 0}
                };
                const int pat = piece.piano_style % 3;
                const int raw_idx = kHarpPat[pat][arp_i_ % 6];
                const int idx = raw_idx < sl.n ? raw_idx : sl.n - 1;
                ++arp_i_;
                const int oct_lift = (en > 0.72f && st == 8 && idx == sl.n - 1) ? 12 : 0;
                const int midi = sl.v[idx] + oct_lift;
                inst.trigger_note(static_cast<InstrumentKind>(e.comp), static_cast<float>(midi), human(comp_vel * static_cast<float>(v) / 86.0f),
                    3.2f, -0.32f + 0.64f * static_cast<float>(idx) / static_cast<float>(sl.n), bright, 0.38f * e.wet, speaker, when(base, rComp, st, 0.0f));
                break;
            }
            default: { /* csLattice */
                const int v = ph.comp[st];
                if (v == 0 || sl.n == 0) break;
                if (slot_start && (s % 32) == 0) lat_i_ = 0;
                const int idx = (lat_i_ * 2 + (lat_i_ / sl.n)) % sl.n;       /* stride 2, shifts each cycle */
                const bool accent = (lat_i_ % 4) == 0;
                ++lat_i_;
                inst.trigger_note(static_cast<InstrumentKind>(e.comp), static_cast<float>(sl.v[idx] + (accent && idx == sl.n - 1 && en > 0.75f ? 12 : 0)),
                    human(comp_vel * (accent ? 0.96f : 0.74f) * static_cast<float>(v) / 92.0f), 0.75f,
                    (lat_i_ & 1) ? -0.26f : 0.26f, bright * 0.92f, 0.32f * e.wet, speaker, when(base, rComp, st, 0.0f));
                break;
            }
        }
        /* Interlocking texture voice: warm vibraphone sparkle woven gently against the marimba pulse. */
        if (e.tex_style == txInterlock && !ph.is_bridge && ph.sec != sIntro && sl.n > 0) {
            if (((s * 3) % 8) < 2 && ((s + 3) % (en > 0.75f ? 2 : 4)) == 0) {
                const int idx = (s / 3) % sl.n;
                inst.trigger_note(static_cast<InstrumentKind>(e.tex), static_cast<float>(sl.v[idx] + 12), human(0.22f + 0.14f * en), 1.4f,
                    0.36f, bright * 0.90f, 0.42f * e.wet, speaker, when(base, rTexture, st, 0.0f));
            }
        }

        /* --- bass */
        if (e.bass_style != bsNone) {
            const InstrumentKind bk = static_cast<InstrumentKind>(e.bass);
            const float bv = (0.55f + 0.25f * en) * fade;
            if (e.bass_style == bsSustain) {
                if (slot_start || ((s - sl.start) % 32) == 0) {
                    const int left = sl.len - (s - sl.start);
                    inst.trigger_note(bk, sl.bass_midi, human(bv * (slot_start ? 1.0f : 0.8f)), minf(12.0f, static_cast<float>(left > 32 ? 32 : left) * dur_step * 0.96f),
                        0.0f, bright, 0.05f, speaker, when(base, rBass, st, 0.0f));
                }
            } else if (e.bass_style == bsSparse) {
                if (slot_start) {
                    inst.trigger_note(bk, sl.bass_midi, human(bv), static_cast<float>(sl.len > 10 ? 10 : sl.len) * dur_step, 0.0f, bright, 0.06f, speaker, when(base, rBass, st, 0.0f));
                } else if (st == 10 && rg.chance(0.3f * en)) {
                    const int fpc = pc(sl.ch.root + kQual[sl.ch.qual].fifth);
                    int fifth = sl.bass_midi + pc(fpc - sl.bass_midi);
                    if (fifth > 50) fifth -= 12;
                    inst.trigger_note(bk, static_cast<float>(fifth), human(bv * 0.7f), 3.0f * dur_step, 0.0f, bright, 0.06f, speaker, when(base, rBass, st, 0.0f));
                }
            } else {
                const int kind = slot_start ? 1 : ph.bass[st];
                if (kind != 0) {
                    int midi = sl.bass_midi;
                    float vel = bv;
                    if (kind == 2) {
                        const int fpc = pc(sl.ch.root + kQual[sl.ch.qual].fifth);
                        midi = sl.bass_midi + pc(fpc - sl.bass_midi);
                        if (midi > 50) midi -= 12;
                        vel *= 0.8f;
                    } else if (kind == 3) { midi = sl.bass_midi + 12 <= 52 ? sl.bass_midi + 12 : sl.bass_midi; vel *= 0.75f; }
                    else if (kind == 4) {
                        /* Clean diatonic scale approach to the next bass note (never chromatic clash!). */
                        const int next = si + 1 < ph.n_slots ? ph.slots[si + 1].bass_midi : (next_ready_ ? ph_[1 - cur_].slots[0].bass_midi : sl.bass_midi);
                        const int dir = next >= sl.bass_midi ? -1 : 1;
                        if (has(sl.scale, next + dir)) midi = next + dir;
                        else if (has(sl.scale, next + 2 * dir)) midi = next + 2 * dir;
                        else midi = sl.bass_midi;
                        vel *= 0.7f;
                    }
                    int gap = 1;
                    while (gap < 8 && ph.bass[(st + gap) & 15] == 0) ++gap;
                    inst.trigger_note(bk, static_cast<float>(midi), human(vel), static_cast<float>(gap) * dur_step * 0.9f, 0.0f, bright, 0.04f, speaker, when(base, rBass, st, 0.0f));
                }
            }
        }

        /* --- drums */
        if (c_.drums && ph.drum_fam != dfNone && ph.drum_mask != 0) {
            static constexpr int8_t kLane1[kDrumFamCount] = {0, SONE_DRUM_SNARE, SONE_DRUM_RIM, SONE_DRUM_RIM, SONE_DRUM_SNARE, SONE_DRUM_SNARE, SONE_DRUM_RIM};
            static constexpr float kLanePan[4] = {0.0f, 0.08f, -0.22f, 0.30f};
            static constexpr float kLaneLate[4] = {0.0f, 0.008f, -0.004f, 0.003f};
            const bool brush = ph.drum_fam == dfBrush;
            for (int lane = 0; lane < 4; ++lane) {
                const int v = bar_drum_[lane][st];
                if (v == 0 || !(ph.drum_mask & (1u << lane))) continue;
                int kind = SONE_DRUM_KICK;
                if (lane == 1) kind = kLane1[ph.drum_fam];
                else if (lane == 2) kind = (brush && v >= 76) ? SONE_DRUM_HAT_OPEN : SONE_DRUM_HAT_CLOSED;
                else if (lane == 3) kind = ph.drum_fam == dfBoomBap ? SONE_DRUM_HAT_OPEN : SONE_DRUM_SHAKER;
                const float vel = human(static_cast<float>(v) / 127.0f * (0.72f + 0.36f * en));
                const float soft = lane == 0 ? 900.0f + 2600.0f * c_.brightness : 2200.0f + 9000.0f * c_.brightness * (0.4f + 0.6f * en);
                inst.trigger_drum(kind, vel, kLanePan[lane], soft, brush && lane != 0, when(base, rDrums, st, kLaneLate[lane]));
            }
        }

        /* --- melody and texture */
        for (int i = 0; i < ph.n_notes; ++i) {
            const PNote& n = ph.notes[i];
            if (n.step != s) continue;
            const EnsDef& voice = (n.flags & nfSecondEns) ? kEns[pieces_[ph.piece2].ens] : kEns[piece.ens];
            int kind;
            float pan, send;
            if (n.role == rTexture) {
                kind = (n.flags & nfSwap) ? voice.lead : voice.tex;
                pan = (i & 1) ? 0.40f : -0.40f;
                send = 0.50f;
            } else {
                const bool lead = (n.role == rLead) != ((n.flags & nfSwap) != 0);
                kind = lead ? voice.lead : voice.answer;
                pan = n.role == rLead ? -0.12f : 0.28f;
                send = n.role == rLead ? 0.35f : 0.40f;
            }
            const bool sustained = kind == CHAMBER_CELLO;
            const float dur = static_cast<float>(n.dur) * dur_step * (sustained ? 1.05f : 0.92f);
            /* The velocity draw comes before the gate, so the toggle does not move the stream. */
            const float vel = human(static_cast<float>(n.vel) / 127.0f * (ph.is_bridge ? 0.85f : 1.0f));
            if (!c_.melody && n.role != rTexture) continue;
            inst.trigger_note(static_cast<InstrumentKind>(kind), n.midi, vel, dur, pan, bright, send * voice.wet, speaker, when(base, n.role, st, 0.0f));
        }
    }

    /* ------------------------------------------------------- asynchronous pads */
    /* The chord that sounds `seconds` from now, read from the phrase plan. */
    const Slot& slot_ahead(float seconds) const {
        int step = (pos_ < 0 ? 0 : pos_) + static_cast<int>(seconds / step_sec_);
        const Phrase& ph = ph_[cur_];
        const int total = ph.bars * 16;
        if (step < total) return ph.slots[slot_at(ph, step)];
        if (next_ready_) {
            const Phrase& nx = ph_[1 - cur_];
            step -= total;
            const int nt = nx.bars * 16;
            return nx.slots[slot_at(nx, step < nt ? step : nt - 1)];
        }
        return ph.slots[ph.n_slots - 1];
    }
    /* Called while voice i is exhaled. It reads the chords of its next breath
     * and takes the tone that most of them share without semitone clashes. */
    void retune_pad(int i) {
        float score[12];
        for (int k = 0; k < 12; ++k) score[k] = 0.0f;
        const float cycle = kPadCycle[i];
        const Piece& p = cur_piece();
        const int key_tonic = pc(p.tonic);
        const int key_fifth = pc(p.tonic + 7);
        for (int k = 0; k < 8; ++k) {
            const Slot& sl = slot_ahead(cycle * (0.15f + 0.065f * k));      /* the audible part of the breath */
            const QualDef& q = kQual[sl.ch.qual];
            const float early = 1.0f - 0.05f * k;
            const int root = sl.ch.root;
            const uint16_t tones = chord_mask(sl.ch);
            if (i == 0) {
                /* Low foundation pad: lock strictly to pedal-safe key tonic or key 5th
                 * so a slow breath never rubs a semitone against a moving bass line! */
                score[key_tonic] += (has(tones, key_tonic) ? 1.4f : 0.7f) * early;
                score[key_fifth] += (has(tones, key_fifth) ? 1.3f : 0.6f) * early;
                for (int t = 0; t < 12; ++t) {
                    if (t != key_tonic && t != key_fifth) score[t] -= 4.0f;
                }
            } else {
                score[pc(root + q.fifth)] += 0.9f * early;
                score[root] += 0.7f * early;
                score[pc(root + q.third)] += 0.8f * early;
                if (q.seventh >= 0) score[pc(root + q.seventh)] += 0.75f * early;
                if (q.ninth >= 0) score[pc(root + q.ninth)] += 0.75f * early;
            }
            /* Penalize any semitone rub against upcoming chord tones. */
            for (int t = 0; t < 12; ++t) {
                if (has(tones, t)) {
                    if (!has(tones, t + 1)) score[pc(t + 1)] -= 1.2f * early;
                    if (!has(tones, t + 11)) score[pc(t + 11)] -= 0.8f * early;
                }
            }
        }
        int best = 0;
        float best_score = -1e9f;
        for (int k = 0; k < 12; ++k) {
            float x = score[k] + 0.15f * rng_pad_.next_f32();
            for (int j = 0; j < kPads; ++j) {
                if (j == i) continue;
                const int other = pc(static_cast<int>(pad_midi_[j] + 0.5f));
                const int d = pc(k - other);
                if (d == 1 || d == 11) x -= 3.0f;
                else if (d == 0) x -= i == 0 || j == 0 ? 0.4f : 1.2f;
            }
            if (x > best_score) { best_score = x; best = k; }
        }
        int midi = static_cast<int>(kPadCenter[i]);
        midi += pc(best - midi);
        if (static_cast<float>(midi) - kPadCenter[i] > 6.0f) midi -= 12;
        pad_midi_[i] = static_cast<float>(midi);
    }
    void update_pads(InstrumentEngine& inst, float dt) {
        const Phrase& ph = ph_[cur_];
        const EnsDef& e = kEns[pieces_[ph.piece].ens];
        float target = e.pad_level;
        if (ph.is_bridge) {
            const float x = clampf(static_cast<float>(pos_) / static_cast<float>(ph.bars * 16), 0.0f, 1.0f);
            target = maxf(0.6f, e.pad_level + (kEns[pieces_[ph.piece2].ens].pad_level - e.pad_level) * x);   /* pads carry the bridge */
        }
        pad_level_ += (target - pad_level_) * clampf(dt / 2.5f, 0.0f, 1.0f);
        const uint8_t breath = kEns[pieces_[(ph.is_bridge && pos_ >= ph.switch_step) ? ph.piece2 : ph.piece].ens].pad_breath;
        /* Phase between steps, for a smooth envelope at any block size. */
        const float since = static_cast<float>(time_ - (next_step_time_ - static_cast<double>(step_sec_)));
        for (int i = 0; i < kPads; ++i) {
            float phase = pad_phase_[i] + clampf(since, 0.0f, step_sec_) / kPadCycle[i];
            if (phase > 1.0f) phase = 1.0f;
            float env;
            if (phase < 0.38f) env = 0.5f - 0.5f * cos_f(kPiF * phase / 0.38f);           /* inhale */
            else if (phase < 0.55f) env = 1.0f;                                           /* hold */
            else if (phase < 0.92f) env = 0.5f + 0.5f * cos_f(kPiF * (phase - 0.55f) / 0.37f);   /* exhale */
            else env = 0.0f;                                                              /* rest: retune here */
            inst.set_pad_target(i, pad_midi_[i], c_.brightness, (breath >> i) & 1u, env * pad_level_);
        }
    }
    void update_room(float dt) {
        const Phrase& ph = ph_[cur_];
        const EnsDef* e = &kEns[pieces_[ph.piece].ens];
        if (ph.is_bridge && pos_ * 2 >= ph.bars * 16) e = &kEns[pieces_[ph.piece2].ens];
        const float a = clampf(dt / 4.0f, 0.0f, 1.0f);
        out_reverb_rt60 += (e->rt60 - out_reverb_rt60) * a;
        out_reverb_shimmer += (e->shimmer - out_reverb_shimmer) * a;
        out_tape_drive += (e->drive - out_tape_drive) * a;
        out_tape_wow += (e->wow - out_tape_wow) * a;
        out_reverb_predelay_ms += (e->predelay - out_reverb_predelay_ms) * a;
        out_reverb_damping_hz += (e->damping - out_reverb_damping_hz) * a;
        out_tape_cutoff_hz += (e->tape_cut - out_tape_cutoff_hz) * a;
    }

    /* ------------------------------------------------------------------ state */
    float sr_;
    uint64_t seed_;
    Cfg c_;
    uint32_t sig_;
    bool started_, running_, want_bridge_, cfg_pending_, cfg_bridge_, after_bridge_, user_bridge_, next_ready_, pedal_repress_, plan_quartal_;
    double time_, next_step_time_, cfg_change_time_;
    float bpm_, step_sec_, swing_sec_;
    int pos_;
    uint8_t cur_, plan_piece_, sec_i_, sec_phrase_, last_bars_, bridge_key_switch_;
    int groove_seen_;
    uint32_t piece_counter_, phrase_count_, played_count_;
    Rng rng_world_, rng_time_, rng_pad_, rng_human_;
    Chord now_chord_;
    float drift_shared_[2], drift_ind_[kRoleCount][2];
    float pad_phase_[kPads], pad_midi_[kPads], pad_level_;
    int arp_i_, lat_i_;
    int8_t prev_v_[5], prev_voicing_bass_, prev_bass_;
    uint8_t prev_n_;
    uint8_t motif_recent_[3], motif_recent_i_;
    uint8_t bar_drum_[4][16];
    /* Novelty and recency ledger. */
    uint32_t cell_last_[12][kModeCount][kEnsCount];
    uint32_t tonic_last_[12], ens_last_[kEnsCount];
    uint32_t ledger_[kLedgerPieces][kLedgerGrams];
    uint8_t ledger_n_[kLedgerPieces];
    uint8_t tz_dist_[24][24];
    /* Scratch for planning (members, not stack: the WASM stack is small). */
    float key_w_[12 * kModeCount];
    int8_t tmp_v_[kTmpCand][5];
    uint8_t tmp_cnt_[kTmpCand], tmp_type_[kTmpCand];
    float tmp_cost_[kTmpCand];
    int tmp_n_;
    int8_t cand_v_[kMaxSlots][kMaxCand][5];
    uint8_t cand_cnt_[kMaxSlots][kMaxCand], cand_type_[kMaxSlots][kMaxCand], bp_[kMaxSlots][kMaxCand], cand_n_[kMaxSlots];
    float dp_[kMaxSlots][kMaxCand];
    Piece pieces_[2];
    Phrase ph_[2];
};

static_assert(sizeof(GenerativeComposer) < 64 * 1024, "GenerativeComposer must stay under 64 KiB");
static_assert(sizeof(SampleBankRegistry) + sizeof(InstrumentEngine) + sizeof(GenerativeComposer) < 1536 * 1024,
              "musical core must stay under 1.5 MiB");

} // namespace sone
