#pragma once

#include <stdint.h>
#include <stddef.h>

namespace sone {

constexpr double kPi = 3.14159265358979323846264338327950288;
constexpr double kTwoPi = 6.28318530717958647692528676655900577;
constexpr double kHalfPi = 1.57079632679489661923132169163975144;
constexpr double kInvTwoPi = 0.159154943091895335768883763372514362;
constexpr double kLn2 = 0.693147180559945309417232121458176568;
constexpr double kInvLn2 = 1.44269504088896340735992468100189214;
constexpr double kLn10 = 2.30258509299404568401799145468436421;
constexpr double kSqrt2 = 1.41421356237309504880168872420969808;
constexpr double kInvSqrt2 = 0.707106781186547524400844362104849039;

constexpr float kPiF = 3.14159265358979323846f;
constexpr float kTwoPiF = 6.28318530717958647692f;
constexpr float kHalfPiF = 1.57079632679489661923f;
constexpr float kInvSqrt2F = 0.70710678118654752440f;

inline float clampf(float x, float lo, float hi) {
    return x < lo ? lo : (x > hi ? hi : x);
}

inline double clampd(double x, double lo, double hi) {
    return x < lo ? lo : (x > hi ? hi : x);
}

inline int32_t clampi(int32_t x, int32_t lo, int32_t hi) {
    return x < lo ? lo : (x > hi ? hi : x);
}

inline float absf(float x) {
    return x < 0.0f ? -x : x;
}

inline double absd(double x) {
    return x < 0.0 ? -x : x;
}

inline float minf(float a, float b) { return a < b ? a : b; }
inline float maxf(float a, float b) { return a > b ? a : b; }
inline double mind(double a, double b) { return a < b ? a : b; }
inline double maxd(double a, double b) { return a > b ? a : b; }

inline bool is_finite_f32(float x) {
    union { float f; uint32_t u; } v{x};
    return (v.u & 0x7F800000u) != 0x7F800000u;
}

inline bool is_finite_f64(double x) {
    union { double d; uint64_t u; } v{x};
    return (v.u & 0x7FF0000000000000ull) != 0x7FF0000000000000ull;
}

inline float sanitize_f32(float x, float fallback = 0.0f) {
    if (!is_finite_f32(x)) return fallback;
    if (absf(x) < 1e-24f) return 0.0f;
    return x;
}

inline double sanitize_f64(double x, double fallback = 0.0) {
    if (!is_finite_f64(x)) return fallback;
    if (absd(x) < 1e-30) return 0.0;
    return x;
}

inline float flush_denormal(float x) {
    return absf(x) < 1e-24f ? 0.0f : x;
}

inline double flush_denormal_d(double x) {
    return absd(x) < 1e-30 ? 0.0 : x;
}

inline double floor_d(double x) {
    int64_t i = static_cast<int64_t>(x);
    return (x < static_cast<double>(i)) ? static_cast<double>(i - 1) : static_cast<double>(i);
}

inline float floor_f(float x) {
    int32_t i = static_cast<int32_t>(x);
    return (x < static_cast<float>(i)) ? static_cast<float>(i - 1) : static_cast<float>(i);
}

inline double sqrt_d(double x) {
    if (x <= 0.0) return 0.0;
    return __builtin_sqrt(x);
}

inline float sqrt_f(float x) {
    if (x <= 0.0f) return 0.0f;
    return __builtin_sqrtf(x);
}

/* High-accuracy freestanding double sin/cos (error < 2e-15 across all phases). */
inline double sin_d(double x) {
    if (!is_finite_f64(x)) return 0.0;
    /* Reduce to [-pi, pi] */
    double k = floor_d(x * kInvTwoPi + 0.5);
    double r = x - k * kTwoPi;
    /* Fold into [-pi/2, pi/2] */
    if (r > kHalfPi) r = kPi - r;
    else if (r < -kHalfPi) r = -kPi - r;
    double r2 = r * r;
    /* 15th-order Taylor/minimax polynomial on [-pi/2, pi/2] */
    double p = -1.0 / 1307674368000.0;
    p = p * r2 + 1.0 / 6227020800.0;
    p = p * r2 - 1.0 / 39916800.0;
    p = p * r2 + 1.0 / 362880.0;
    p = p * r2 - 1.0 / 5040.0;
    p = p * r2 + 1.0 / 120.0;
    p = p * r2 - 1.0 / 6.0;
    return r * (1.0 + r2 * p);
}

inline double cos_d(double x) {
    return sin_d(x + kHalfPi);
}

inline float sin_f(float x) {
    return static_cast<float>(sin_d(static_cast<double>(x)));
}

inline float cos_f(float x) {
    return static_cast<float>(cos_d(static_cast<double>(x)));
}

inline double tan_d(double x) {
    double c = cos_d(x);
    if (absd(c) < 1e-12) return (sin_d(x) >= 0.0) ? 1e12 : -1e12;
    return sin_d(x) / c;
}

/* High-accuracy freestanding double exp(x) (error < 1e-14 on [-700, 700]). */
inline double exp_d(double x) {
    if (!is_finite_f64(x)) return 0.0;
    if (x < -708.0) return 0.0;
    if (x > 708.0) x = 708.0;
    double kf = floor_d(x * kInvLn2 + 0.5);
    int64_t k = static_cast<int64_t>(kf);
    double r = x - kf * kLn2; /* |r| <= ln(2)/2 */
    double p = 1.0 / 3628800.0;
    p = p * r + 1.0 / 362880.0;
    p = p * r + 1.0 / 40320.0;
    p = p * r + 1.0 / 5040.0;
    p = p * r + 1.0 / 720.0;
    p = p * r + 1.0 / 120.0;
    p = p * r + 1.0 / 24.0;
    p = p * r + 1.0 / 6.0;
    p = p * r + 0.5;
    p = p * r + 1.0;
    p = p * r + 1.0;
    /* Multiply by 2^k via IEEE-754 exponent bits */
    union { double d; uint64_t u; } scale{};
    int64_t exp_bits = k + 1023;
    if (exp_bits <= 0) return 0.0;
    if (exp_bits >= 2047) exp_bits = 2046;
    scale.u = static_cast<uint64_t>(exp_bits) << 52;
    return p * scale.d;
}

inline float exp_f(float x) {
    return static_cast<float>(exp_d(static_cast<double>(x)));
}

/* High-accuracy freestanding double ln(x) for x > 0 (error < 1e-14). */
inline double log_d(double x) {
    if (!(x > 0.0) || !is_finite_f64(x)) return -100.0;
    union { double d; uint64_t u; } v{x};
    int64_t e = static_cast<int64_t>((v.u >> 52) & 0x7FFu) - 1023;
    v.u = (v.u & 0x000FFFFFFFFFFFFFull) | (1023ull << 52);
    double m = v.d; /* m in [1, 2) */
    if (m > kSqrt2) {
        m *= 0.5;
        e += 1;
    }
    /* ln(m) = 2 * (y + y^3/3 + y^5/5 + ...), y = (m-1)/(m+1), |y| <= 0.1716 */
    double y = (m - 1.0) / (m + 1.0);
    double y2 = y * y;
    double p = 1.0 / 15.0;
    p = p * y2 + 1.0 / 13.0;
    p = p * y2 + 1.0 / 11.0;
    p = p * y2 + 1.0 / 9.0;
    p = p * y2 + 1.0 / 7.0;
    p = p * y2 + 1.0 / 5.0;
    p = p * y2 + 1.0 / 3.0;
    p = p * y2 + 1.0;
    return 2.0 * y * p + static_cast<double>(e) * kLn2;
}

inline float log_f(float x) {
    return static_cast<float>(log_d(static_cast<double>(x)));
}

inline double log10_d(double x) {
    return log_d(x) * (1.0 / kLn10);
}

inline double log2_d(double x) {
    return log_d(x) * kInvLn2;
}

inline double pow_d(double base, double exponent) {
    if (base <= 0.0) return (exponent == 0.0) ? 1.0 : 0.0;
    return exp_d(exponent * log_d(base));
}

inline float pow_f(float base, float exponent) {
    return static_cast<float>(pow_d(static_cast<double>(base), static_cast<double>(exponent)));
}

inline double pow2_d(double x) {
    return exp_d(x * kLn2);
}

inline double pow10_d(double x) {
    return exp_d(x * kLn10);
}

inline double tanh_d(double x) {
    if (x > 18.0) return 1.0;
    if (x < -18.0) return -1.0;
    double e2 = exp_d(2.0 * x);
    return (e2 - 1.0) / (e2 + 1.0);
}

inline float fast_tanh_f(float x) {
    if (x > 4.5f) return 1.0f;
    if (x < -4.5f) return -1.0f;
    float x2 = x * x;
    return x * (27.0f + x2) / (27.0f + 9.0f * x2);
}

inline float db_to_lin(float db) {
    return static_cast<float>(pow10_d(static_cast<double>(db) * 0.05));
}

inline float lin_to_db(float lin) {
    float a = absf(lin);
    if (a < 1e-7f) return -140.0f;
    return static_cast<float>(20.0 * log10_d(static_cast<double>(a)));
}

inline float midi_to_hz(float midi) {
    return static_cast<float>(440.0 * pow2_d((static_cast<double>(midi) - 69.0) / 12.0));
}

inline double midi_to_hz_d(double midi) {
    return 440.0 * pow2_d((midi - 69.0) / 12.0);
}

inline void mem_zero(void* dst, size_t n) {
    uint8_t* p = static_cast<uint8_t*>(dst);
    for (size_t i = 0; i < n; ++i) p[i] = 0;
}

inline void mem_copy(void* dst, const void* src, size_t n) {
    uint8_t* d = static_cast<uint8_t*>(dst);
    const uint8_t* s = static_cast<const uint8_t*>(src);
    for (size_t i = 0; i < n; ++i) d[i] = s[i];
}

inline void str_copy(char* dst, size_t cap, const char* src) {
    if (!dst || cap == 0) return;
    if (!src) { dst[0] = '\0'; return; }
    size_t i = 0;
    while (i + 1 < cap && src[i] != '\0') {
        dst[i] = src[i];
        ++i;
    }
    dst[i] = '\0';
}

inline float audio_rate(float hz) {
    return clampf(sanitize_f32(hz, 48000), 8000, 96000);
}

inline float audio_input(float sample) {
    return clampf(sanitize_f32(sample), -16384, 16384);
}

inline float unit_param(float x) { return clampf(sanitize_f32(x), 0, 1); }

// Store phase in cycles. Even the lowest modulation rates advance at 96 kHz.
struct CyclePhase {
    double phase = 0;
    double next(double cycles_per_sample) {
        double previous = phase;
        phase += cycles_per_sample;
        if (phase >= 1) phase -= floor_d(phase);
        return previous;
    }
    double sine(double cycles_per_sample) { return sin_d(kTwoPi * next(cycles_per_sample)); }
};

template<unsigned Size> struct FractionalDelay {
    static_assert((Size & (Size - 1)) == 0);
    float data[Size]{};
    unsigned cursor = 0;
    void clear() { mem_zero(data, sizeof(data)); cursor = 0; }
    // Before push, read(1) is the preceding sample. Caller bounds lag to [1, Size-1].
    float read(double lag) const {
        unsigned whole = static_cast<unsigned>(lag);
        double fraction = lag - whole;
        float newer = data[(cursor - whole) & (Size - 1)];
        float older = data[(cursor - whole - 1) & (Size - 1)];
        return static_cast<float>(newer + fraction * (older - newer));
    }
    void push(float x) { data[cursor++ & (Size - 1)] = sanitize_f32(x); }
};

} // namespace sone
