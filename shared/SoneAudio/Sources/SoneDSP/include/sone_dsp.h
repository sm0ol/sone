#ifndef SONE_DSP_H
#define SONE_DSP_H

#include <stdint.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

#define SONE_DSP_ABI_VERSION 2u
#define SONE_DSP_MAX_ATMOSPHERES 10u
#define SONE_DSP_SCOPE_FRAMES 512u
#define SONE_MUSIC_METERS 10u
#define SONE_DSP_MAX_BLOCK_FRAMES 1024u

#if defined(__wasm__)
#define SONE_API __attribute__((visibility("default")))
#elif defined(_WIN32)
#define SONE_API __declspec(dllexport)
#else
#define SONE_API __attribute__((visibility("default")))
#endif

typedef enum SoneMode {
    SONE_MODE_PURE = 0,
    SONE_MODE_RELAX = 1,
    SONE_MODE_FOCUS = 2,
    SONE_MODE_ADHD_BETA = 3,
    SONE_MODE_ADHD_GAMMA = 4
} SoneMode;

typedef enum SoneSoundSource {
    SONE_SOURCE_AMBIENT = 0,
    SONE_SOURCE_LOFI = 1,
    SONE_SOURCE_HYBRID = 2
} SoneSoundSource;

typedef enum SoneOutputRoute {
    SONE_ROUTE_AUTO = 0,
    SONE_ROUTE_HEADPHONES = 1,
    SONE_ROUTE_LAPTOP = 2,
    SONE_ROUTE_PHONE = 3,
    SONE_ROUTE_EXTERNAL = 4,
    SONE_ROUTE_SPEAKERS = 5
} SoneOutputRoute;

typedef enum SoneToneStyle {
    SONE_TONE_VELVET = 0,
    SONE_TONE_PURE = 1
} SoneToneStyle;

typedef enum SoneDeliveryMode {
    SONE_DELIVERY_AUTO = 0,
    SONE_DELIVERY_BINAURAL = 1,
    SONE_DELIVERY_ISOCHRONIC = 2
} SoneDeliveryMode;

typedef enum SoneLofiGroove {
    SONE_GROOVE_AUTO = 0,
    SONE_GROOVE_BOOM_BAP = 1,
    SONE_GROOVE_HALFTIME_RIM = 2,
    SONE_GROOVE_MINIMAL_PULSE = 3,
    SONE_GROOVE_BROKEN_NEOSOUL = 4
} SoneLofiGroove;

typedef enum SoneLofiTimbre {
    SONE_TIMBRE_AUTO = 0,
    SONE_TIMBRE_FELT_PIANO = 1,
    SONE_TIMBRE_LAYERED_KEYS = 2,
    SONE_TIMBRE_DUSTY_RHODES = 3
} SoneLofiTimbre;

typedef enum SoneAmbientChapter {
    SONE_CHAPTER_AUTO = 0,
    SONE_CHAPTER_WARM_ANALOG_CLOUD = 1,
    SONE_CHAPTER_FIFTHS_SHIMMER = 2,
    SONE_CHAPTER_DEEP_SUB_OCEAN = 3,
    SONE_CHAPTER_CRYSTALLINE_PULSE = 4,
    SONE_CHAPTER_FELT_PIANO = 5
} SoneAmbientChapter;

typedef enum SoneCircadianPhase {
    SONE_CIRCADIAN_DAWN = 0,
    SONE_CIRCADIAN_DAY = 1,
    SONE_CIRCADIAN_GOLDEN = 2,
    SONE_CIRCADIAN_MOONLIT = 3
} SoneCircadianPhase;

typedef enum SoneAtmosphereIndex {
    SONE_ATMOS_BROWN = 0,
    SONE_ATMOS_PINK = 1,
    SONE_ATMOS_WHITE = 2,
    SONE_ATMOS_RAIN = 3,
    SONE_ATMOS_VINYL = 4,
    SONE_ATMOS_FIRE = 5,
    SONE_ATMOS_WIND = 6,
    SONE_ATMOS_WAVES = 7,
    SONE_ATMOS_THUNDER = 8,
    SONE_ATMOS_BOWL = 9
} SoneAtmosphereIndex;

typedef enum SoneSampleBank {
    SONE_BANK_PIANO = 0,
    SONE_BANK_RHODES = 1,
    SONE_BANK_BASS = 2,
    SONE_BANK_SHIMMER = 3,
    SONE_BANK_CELLO = 4,
    SONE_BANK_GUITAR = 5,
    SONE_BANK_DRUMS = 6,
    SONE_BANK_ATMOSPHERE = 7
} SoneSampleBank;

typedef enum SoneDrumKind {
    SONE_DRUM_KICK = 0,
    SONE_DRUM_SNARE = 1,
    SONE_DRUM_RIM = 2,
    SONE_DRUM_HAT_CLOSED = 3,
    SONE_DRUM_HAT_OPEN = 4,
    SONE_DRUM_SHAKER = 5
} SoneDrumKind;

typedef enum SoneChimeKind {
    SONE_CHIME_FOCUS_END = 0,
    SONE_CHIME_BREAK_END = 1
} SoneChimeKind;

typedef enum SoneFoleyKind {
    SONE_FOLEY_MODE = 0,
    SONE_FOLEY_TOGGLE = 1,
    SONE_FOLEY_SKIP = 2,
    SONE_FOLEY_STAMP = 3
} SoneFoleyKind;

typedef enum SoneEnsemblePalette {
    SONE_PALETTE_AUTO = 0,
    SONE_PALETTE_TIDE = 1,
    SONE_PALETTE_FELT = 2,
    SONE_PALETTE_HEARTH = 3,
    SONE_PALETTE_LATTICE = 4,
    SONE_PALETTE_EMBER = 5,
    SONE_PALETTE_HALO = 6,
    SONE_PALETTE_NOCTURNE = 7
} SoneEnsemblePalette;

typedef enum SoneStatus {
    SONE_OK = 0,
    SONE_ERR_INVALID = 1,
    SONE_ERR_OUT_OF_MEMORY = 2,
    SONE_ERR_ABI_MISMATCH = 3
} SoneStatus;

typedef struct SoneEngineConfig {
    uint32_t struct_size;
    uint32_t abi_version;

    int32_t mode;                  /* SoneMode */
    int32_t is_playing;            /* 0 = paused/faded out, 1 = playing */
    float master_volume;           /* 0..1 */
    float sleep_fade_gain;         /* 0..1 */
    float sleep_remaining_sec;     /* Host countdown snapshot */
    float sleep_window_sec;        /* 0 disables the audio-clock countdown */
    float master_warmth_tilt;      /* -1 (Warm) .. 0 .. +1 (Crisp) */
    int32_t output_route;          /* SoneOutputRoute */
    int32_t circadian_phase;       /* SoneCircadianPhase */
    float session_age_sec;         /* Continuous playback age in seconds */

    /* Music settings */
    int32_t music_source;          /* SoneSoundSource */
    float hybrid_balance;          /* 0 = ambient .. 1 = lofi */
    float music_volume;            /* 0..1 */
    float bpm;                     /* 56..108 */
    float brightness;              /* 0..1 */
    int32_t key_index;             /* 0..3 legacy lock index */
    int32_t user_locked_key;       /* 0 = generative 12-key, 1 = lock to key_index */
    int32_t drums_enabled;         /* 0 or 1 */
    int32_t lofi_groove;           /* SoneLofiGroove */
    int32_t lofi_timbre;           /* SoneLofiTimbre */
    int32_t melody_enabled;        /* 0 or 1 */
    int32_t ambient_chapter;       /* SoneAmbientChapter */
    int32_t pressing_active;       /* 0 = generative, 1 = external pressing stream */
    float pressing_root_hz;        /* > 0 when pressing supplies a root pitch */

    /* Binaural settings */
    int32_t binaural_enabled;      /* 0 or 1 */
    float binaural_beat_hz;        /* 1..45 */
    float binaural_carrier_hz;     /* 100..350 */
    int32_t binaural_harmonic_lock;/* 0 or 1 */
    int32_t binaural_tone_style;   /* SoneToneStyle */
    int32_t binaural_delivery;     /* SoneDeliveryMode */
    float binaural_volume;         /* 0..1 */

    /* Neural AM settings */
    int32_t neural_enabled;        /* 0 or 1 */
    float neural_mod_rate_hz;      /* 1..40 */
    float neural_depth;            /* 0..1 */
    int32_t neural_spatial_motion; /* 0 or 1 */
    int32_t neural_bypass;         /* 0 or 1 (A/B live bypass) */
    float arc_beat_override_hz;    /* <= 0 means inactive */
    float arc_neural_override_hz;  /* <= 0 means inactive */

    /* Noise & Atmosphere faders + sculpt */
    float atmos_level[SONE_DSP_MAX_ATMOSPHERES];
    float noise_warmth;            /* 0..1 */
    float noise_motion;            /* 0..1 */
    int32_t noise_meander;         /* 0 or 1 */
    float atmos_tone[SONE_DSP_MAX_ATMOSPHERES];   /* < 0 = inherit noise_warmth */
    float atmos_motion[SONE_DSP_MAX_ATMOSPHERES]; /* < 0 = inherit noise_motion */

    /* Next-gen ensemble palette & rhythm-coherent neural lock */
    int32_t palette;               /* SoneEnsemblePalette: 0 = auto */
    int32_t neural_rhythm_lock;    /* 0 = free, 1 = snap AM to tempo subdivision */
} SoneEngineConfig;

typedef struct SoneTelemetry {
    uint32_t struct_size;
    int32_t is_playing;
    int32_t active_delivery_mode;  /* 1 = binaural, 2 = isochronic */
    int32_t output_route;          /* SoneOutputRoute */
    float left_ear_hz;
    float right_ear_hz;
    float active_carrier_hz;
    float active_beat_hz;
    float musical_root_hz;
    int32_t sample_kit_loaded;
    int32_t active_voices;
    float rms_left;
    float rms_right;
    float peak_linear;
    float gain_reduction_db;
    uint32_t fault_count;
    uint32_t frame_lo;
    uint32_t frame_hi;
    char chord_name[32];
    char key_label[24];
    char modal_family[24];
    char macro_phase_label[32];
} SoneTelemetry;

typedef struct SoneEngine SoneEngine;

/* ABI & lifecycle */
SONE_API uint32_t sone_dsp_abi_version(void);
SONE_API uint32_t sone_dsp_engine_bytes(void);
SONE_API uint32_t sone_dsp_engine_align(void);
SONE_API void sone_dsp_default_config(SoneEngineConfig* out_config);

/* Caller-owned arena initialization (real-time safe, works identically in WASM and native). */
SONE_API SoneEngine* sone_dsp_init_in_place(
    void* arena_mem,
    uint32_t arena_bytes,
    float sample_rate,
    uint32_t seed_lo,
    uint32_t seed_hi
);

/* Convenience heap create/destroy for native hosts & CLI (not used on RT thread). */
SONE_API SoneEngine* sone_dsp_create(float sample_rate, uint32_t seed_lo, uint32_t seed_hi);
SONE_API void sone_dsp_destroy(SoneEngine* engine);

SONE_API int32_t sone_dsp_set_sample_rate(SoneEngine* engine, float sample_rate);
SONE_API int32_t sone_dsp_set_config(SoneEngine* engine, const SoneEngineConfig* cfg);

/* Discrete musical & cue actions */
SONE_API void sone_dsp_next_variation(SoneEngine* engine);
SONE_API void sone_dsp_trigger_chime(SoneEngine* engine, int32_t chime_kind);
SONE_API void sone_dsp_trigger_foley(SoneEngine* engine, int32_t foley_kind);
SONE_API void sone_dsp_reset_session_age(SoneEngine* engine);

/* Sample ingestion: caller retains or copies PCM into engine's external sample pool.
 * For bank == SONE_BANK_DRUMS, midi_note encodes SoneDrumKind (0..5).
 * For bank == SONE_BANK_ATMOSPHERE, midi_note encodes SoneAtmosphereIndex (3..8).
 * velocity_tier: 0 = soft, 1 = med.
 * pcm_left must remain valid if zero_copy != 0; if zero_copy == 0, engine copies into its sample arena.
 */
SONE_API int32_t sone_dsp_set_sample_arena(SoneEngine* engine, float* sample_mem, uint32_t float_capacity);
SONE_API int32_t sone_dsp_register_sample(
    SoneEngine* engine,
    int32_t bank,
    int32_t midi_note,
    int32_t velocity_tier,
    float tune_cents,
    float source_sample_rate,
    int32_t channels,
    uint32_t num_frames,
    const float* pcm_left,
    const float* pcm_right
);
SONE_API void sone_dsp_clear_samples(SoneEngine* engine);

/* Core real-time render callback: ZERO allocations, ZERO locks, ZERO syscalls.
 * pressing_left / pressing_right may be NULL if no external pressing is playing.
 */
SONE_API void sone_dsp_render(
    SoneEngine* engine,
    const float* pressing_left,
    const float* pressing_right,
    float* out_left,
    float* out_right,
    uint32_t num_frames
);

/* Telemetry & visualizer scope reads */
SONE_API void sone_dsp_get_telemetry(const SoneEngine* engine, SoneTelemetry* out_telemetry);
SONE_API uint32_t sone_dsp_read_scope(
    const SoneEngine* engine,
    float* out_left,
    float* out_right,
    uint32_t max_frames
);
/* Four music RMS bands, five note registers (low to high), percussion.
 * Reading at scope cadence enables the tap for the next 250 ms. */
SONE_API void sone_dsp_read_music_meters(SoneEngine* engine, float* out_meters);
SONE_API uint32_t sone_dsp_latency_frames(const SoneEngine* engine);

#ifdef __cplusplus
}
#endif

#endif /* SONE_DSP_H */
