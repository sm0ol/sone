/*
 * Sone Video Studio native frame compositor.
 *
 * Writes every 1920x1080 video frame as BT.709 TV-range planar YUV420p (I420)
 * to stdout, for ffmpeg to read as rawvideo. Each frame shows the live playing
 * Sanctuary wave from src/components/BinauralVisualizer.tsx, driven by the
 * same 512-frame stereo PCM window the app's DspScopeBank holds, read from the
 * rendered programme audio (audio.s16le).
 *
 * Chrome paints the static assets once (cotton-paper plates, sky label sprites,
 * and a coverage atlas of the bottom-left row glyphs). This program does the rest:
 *   - converts each plate to YUV420p once at start-up;
 *   - per frame: copies or cross-fades the plates, rasterises the secondary and
 *     primary wave strokes as anti-aliased coverage masks, and composites the
 *     sky label and the bottom-left row (mode, Hz, clock or Pomodoro timer and
 *     its hairline);
 *   - keeps only a small ring of frames in memory, so RAM stays constant for
 *     any length.
 *
 * Wave Y values depend on earlier frames (Pure energy smoothing, beat glide),
 * so the main thread computes them in frame order. Workers then render frames
 * in parallel and the main thread writes them to stdout in order.
 *
 * Usage: sone_video_frames <job file>
 * Job file (one directive per line, '#' starts a comment):
 *   size <w> <h>                      frame size (even)
 *   fps <n>
 *   frames <n>                        frames to write
 *   rate <hz>                         PCM sample rate
 *   program_frames <n>                stereo frames in the PCM file
 *   pcm <path>                        interleaved stereo s16le
 *   loop <0|1>                        loop: cross-fade the wave tail into frame 0
 *   wave <sanctuary|pure>
 *   noise_tone <warmth> <motion>      Pure ribbon tone (0..1 each)
 *   beat <sec> <hz>                   Sanctuary beat Hz from <sec> on (sorted)
 *   threads <n>                       worker threads (0 = auto)
 *   sky <idx> <plate.rgba> <ar> <ag> <ab> <ir> <ig> <ib>
 *   label <idx> <label.rgba> <x> <y> <w> <h>
 *   sky_order <idx...>                circadian order (one index = pinned sky)
 *   label_fade_sec <sec>
 *   hud_atlas <atlas.rgba> <w> <h>    glyph atlas (coverage in alpha)
 *   hud_title <sx> <sy> <w> <h> <dx> <dy> <advance>
 *   hud_glyph <code> <phase> <sx> <sy> <w> <h> <dx> <dy>
 *   hud_advance <code> <advance>
 *   hud_phases <n>
 *   hud_layout <x0> <y_serif> <y_mono> <gap> <alpha>
 *   hud_hz <text>                     Hz label (rest of line), optional
 *   pomodoro <work_sec> <break_sec> <blocks>
 *   rule <x> <y> <w> <base_alpha> <fill_alpha>
 *
 * Progress lines go to stderr as "progress <done> <total> <elapsed_sec>",
 * and a final "stats {json}" line. stdout carries only video.
 */
#include <errno.h>
#include <fcntl.h>
#include <math.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <map>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace {

constexpr int kWaveSamples = 160;    // BinauralVisualizer.tsx WAVE_SAMPLES
constexpr int kScopeFrames = 512;    // DspScopeBank frameCount
constexpr float kPadX = 134.0f;      // 1080p horizontal wave inset
constexpr float kMidY = 548.0f;
constexpr float kBandH = 620.0f;     // vertical scale (canvas height in the app)
constexpr float kPrimaryWidth = 2.2f;     // ~1.1 CSS px at 2x DPR
constexpr float kSecondaryWidth = 1.7f;   // 0.85 CSS px at 2x DPR
constexpr float kPrimaryAlpha = 0.94f;
constexpr float kSecondaryAlpha = 0.22f;
constexpr double kPureEnergyLiveRate = 5.0;  // PURE_ENERGY_LIVE_RATE
constexpr double kBeatGlideSec = 0.6;        // beat Hz glide on Pomodoro swaps
constexpr int kRingSlots = 16;
constexpr double kPi = 3.14159265358979323846;

[[noreturn]] void die(const char* fmt, const char* arg = "") {
    fprintf(stderr, "sone_video_frames: ");
    fprintf(stderr, fmt, arg);
    fprintf(stderr, "\n");
    exit(1);
}

template <typename T>
T clampv(T v, T lo, T hi) { return v < lo ? lo : (v > hi ? hi : v); }

// -----------------------------------------------------------------------------
// BT.709 TV range (the same matrix ffmpeg uses for out_color_matrix=bt709)
// -----------------------------------------------------------------------------
struct Yuv { float y, u, v; };

Yuv rgb_to_yuv(float r, float g, float b) {
    const float ey = 0.2126f * r + 0.7152f * g + 0.0722f * b;
    return {
        16.0f + 219.0f * ey / 255.0f,
        128.0f + 224.0f * ((b - ey) / 1.8556f) / 255.0f,
        128.0f + 224.0f * ((r - ey) / 1.5748f) / 255.0f,
    };
}

uint8_t to_u8(float v) { return (uint8_t)clampv((int)lrintf(v), 0, 255); }

struct Frame {
    int w = 0, h = 0;
    std::vector<uint8_t> data;  // Y, then U, then V
    uint8_t* Y() { return data.data(); }
    uint8_t* U() { return data.data() + (size_t)w * h; }
    uint8_t* V() { return data.data() + (size_t)w * h + (size_t)(w / 2) * (h / 2); }
    void alloc(int ww, int hh) { w = ww; h = hh; data.assign((size_t)w * h * 3 / 2, 0); }
};

std::vector<uint8_t> read_file(const std::string& path, size_t expect) {
    FILE* fp = fopen(path.c_str(), "rb");
    if (!fp) die("cannot open %s", path.c_str());
    std::vector<uint8_t> buf(expect);
    if (fread(buf.data(), 1, expect, fp) != expect) die("short read from %s", path.c_str());
    fclose(fp);
    return buf;
}

/** RGBA plate -> I420. Chroma is the 2x2 box average (centred siting). */
void rgba_to_i420(const uint8_t* rgba, Frame& out) {
    const int w = out.w, h = out.h;
    uint8_t* Y = out.Y();
    uint8_t* U = out.U();
    uint8_t* V = out.V();
    for (int y = 0; y < h; y++)
        for (int x = 0; x < w; x++) {
            const uint8_t* p = rgba + ((size_t)y * w + x) * 4;
            Y[(size_t)y * w + x] = to_u8(rgb_to_yuv(p[0], p[1], p[2]).y);
        }
    for (int y = 0; y < h / 2; y++)
        for (int x = 0; x < w / 2; x++) {
            float r = 0, g = 0, b = 0;
            for (int dy = 0; dy < 2; dy++)
                for (int dx = 0; dx < 2; dx++) {
                    const uint8_t* p = rgba + ((size_t)(2 * y + dy) * w + 2 * x + dx) * 4;
                    r += p[0]; g += p[1]; b += p[2];
                }
            const Yuv c = rgb_to_yuv(r * 0.25f, g * 0.25f, b * 0.25f);
            U[(size_t)y * (w / 2) + x] = to_u8(c.u);
            V[(size_t)y * (w / 2) + x] = to_u8(c.v);
        }
}

/**
 * Straight-alpha RGBA sprite pre-converted for I420 compositing: per-pixel
 * alpha and premultiplied Y, per-block mean alpha and premultiplied U/V.
 * The sprite origin must sit on even frame coordinates.
 */
struct SpriteYuv {
    int x = 0, y = 0, w = 0, h = 0;  // w, h even
    std::vector<float> a, ypm;
    std::vector<float> ablk, upm, vpm;
};

SpriteYuv make_sprite(const uint8_t* rgba, int x, int y, int w, int h) {
    if ((x | y | w | h) & 1) die("sprite boxes must be even-aligned");
    SpriteYuv s;
    s.x = x; s.y = y; s.w = w; s.h = h;
    s.a.resize((size_t)w * h);
    s.ypm.resize((size_t)w * h);
    s.ablk.resize((size_t)(w / 2) * (h / 2));
    s.upm.resize(s.ablk.size());
    s.vpm.resize(s.ablk.size());
    for (int j = 0; j < h; j++)
        for (int i = 0; i < w; i++) {
            const uint8_t* p = rgba + ((size_t)j * w + i) * 4;
            const float a = p[3] / 255.0f;
            s.a[(size_t)j * w + i] = a;
            s.ypm[(size_t)j * w + i] = rgb_to_yuv(p[0], p[1], p[2]).y * a;
        }
    for (int j = 0; j < h / 2; j++)
        for (int i = 0; i < w / 2; i++) {
            float asum = 0, usum = 0, vsum = 0;
            for (int dy = 0; dy < 2; dy++)
                for (int dx = 0; dx < 2; dx++) {
                    const uint8_t* p = rgba + ((size_t)(2 * j + dy) * w + 2 * i + dx) * 4;
                    const float a = p[3] / 255.0f;
                    const Yuv c = rgb_to_yuv(p[0], p[1], p[2]);
                    asum += a; usum += c.u * a; vsum += c.v * a;
                }
            const size_t k = (size_t)j * (w / 2) + i;
            s.ablk[k] = asum * 0.25f;
            s.upm[k] = usum * 0.25f;
            s.vpm[k] = vsum * 0.25f;
        }
    return s;
}

void composite_sprite(Frame& f, const SpriteYuv& s, float mult) {
    if (mult <= 0.001f) return;
    uint8_t* Y = f.Y();
    uint8_t* U = f.U();
    uint8_t* V = f.V();
    const int cw = f.w / 2;
    for (int j = 0; j < s.h; j++) {
        uint8_t* row = Y + (size_t)(s.y + j) * f.w + s.x;
        for (int i = 0; i < s.w; i++) {
            const float a = s.a[(size_t)j * s.w + i] * mult;
            if (a <= 0.0f) continue;
            row[i] = to_u8(row[i] * (1.0f - a) + s.ypm[(size_t)j * s.w + i] * mult);
        }
    }
    for (int j = 0; j < s.h / 2; j++)
        for (int i = 0; i < s.w / 2; i++) {
            const size_t k = (size_t)j * (s.w / 2) + i;
            const float a = s.ablk[k] * mult;
            if (a <= 0.0f) continue;
            const size_t o = (size_t)(s.y / 2 + j) * cw + s.x / 2 + i;
            U[o] = to_u8(U[o] * (1.0f - a) + s.upm[k] * mult);
            V[o] = to_u8(V[o] * (1.0f - a) + s.vpm[k] * mult);
        }
}

// -----------------------------------------------------------------------------
// Coverage mask with per-column dirty spans (touches only what a stroke hits)
// -----------------------------------------------------------------------------
struct Mask {
    int w = 0, h = 0;
    std::vector<uint8_t> cov;
    std::vector<int> ymin, ymax;

    void alloc(int ww, int hh) {
        w = ww; h = hh;
        cov.assign((size_t)w * h, 0);
        ymin.assign(w, INT32_MAX);
        ymax.assign(w, -1);
    }
    void mark(int x, int y0, int y1) {
        ymin[x] = std::min(ymin[x], y0);
        ymax[x] = std::max(ymax[x], y1);
    }

    /** Union coverage of a round-capped segment (box-filtered 1 px edge). */
    void segment(float x0, float y0, float x1, float y1, float halfW) {
        const float reach = halfW + 1.0f;
        const int bx0 = std::max(0, (int)floorf(std::min(x0, x1) - reach));
        const int bx1 = std::min(w - 1, (int)ceilf(std::max(x0, x1) + reach));
        const int by0 = std::max(0, (int)floorf(std::min(y0, y1) - reach));
        const int by1 = std::min(h - 1, (int)ceilf(std::max(y0, y1) + reach));
        const float dx = x1 - x0, dy = y1 - y0;
        const float len2 = dx * dx + dy * dy;
        const float inv = len2 > 1e-12f ? 1.0f / len2 : 0.0f;
        for (int px = bx0; px <= bx1; px++) {
            int lo = INT32_MAX, hi = -1;
            const float cx = px + 0.5f;
            for (int py = by0; py <= by1; py++) {
                const float cy = py + 0.5f;
                float t = ((cx - x0) * dx + (cy - y0) * dy) * inv;
                t = clampv(t, 0.0f, 1.0f);
                const float ex = cx - (x0 + t * dx), ey = cy - (y0 + t * dy);
                const float d = sqrtf(ex * ex + ey * ey);
                const float c = halfW + 0.5f - d;
                if (c <= 0.0f) continue;
                const uint8_t v = (uint8_t)lrintf(std::min(1.0f, c) * 255.0f);
                uint8_t& m = cov[(size_t)py * w + px];
                if (v > m) m = v;
                lo = std::min(lo, py);
                hi = std::max(hi, py);
            }
            if (hi >= 0) mark(px, lo, hi);
        }
    }

    void polyline(const float* xs, const float* ys, int n, float width) {
        for (int i = 0; i + 1 < n; i++) segment(xs[i], ys[i], xs[i + 1], ys[i + 1], width * 0.5f);
    }

    /** Alpha mask with "over" accumulation (glyphs drawn one after another). */
    void blit_alpha(const uint8_t* atlas, int atlasW, int sx, int sy, int sw, int sh, int dx, int dy) {
        for (int i = 0; i < sw; i++) {
            const int px = dx + i;
            if (px < 0 || px >= w) continue;
            int lo = INT32_MAX, hi = -1;
            for (int j = 0; j < sh; j++) {
                const int py = dy + j;
                if (py < 0 || py >= h) continue;
                const uint8_t g = atlas[((size_t)(sy + j) * atlasW + sx + i) * 4 + 3];
                if (!g) continue;
                uint8_t& m = cov[(size_t)py * w + px];
                m = (uint8_t)(m + g - (m * g + 127) / 255);
                lo = std::min(lo, py);
                hi = std::max(hi, py);
            }
            if (hi >= 0) mark(px, lo, hi);
        }
    }

    /** Horizontal 1 px rule on row y covering [x0, x1) with fractional ends. */
    void hrule(float x0, float x1, int y) {
        for (int px = std::max(0, (int)floorf(x0)); px < std::min(w, (int)ceilf(x1)); px++) {
            const float c = std::min(x1, (float)px + 1.0f) - std::max(x0, (float)px);
            if (c <= 0.0f) continue;
            cov[(size_t)y * w + px] = (uint8_t)lrintf(std::min(1.0f, c) * 255.0f);
            mark(px, y, y);
        }
    }

    /** Blends `color` at `alpha` x coverage into the frame, then clears the mask. */
    void composite(Frame& f, const Yuv& color, float alpha) {
        uint8_t* Y = f.Y();
        uint8_t* U = f.U();
        uint8_t* V = f.V();
        const int cw = f.w / 2;
        const float k = alpha / 255.0f;
        for (int x = 0; x < w; x += 2) {
            const int lo = std::min(ymin[x], ymin[x + 1]);
            const int hi = std::max(ymax[x], ymax[x + 1]);
            if (hi < 0) continue;
            const int r0 = lo & ~1;
            const int r1 = std::min(h - 1, hi | 1);
            for (int y = r0; y <= r1; y += 2) {
                float asum = 0.0f;
                for (int dy = 0; dy < 2; dy++)
                    for (int dx = 0; dx < 2; dx++) {
                        const size_t o = (size_t)(y + dy) * w + x + dx;
                        const uint8_t c = cov[o];
                        if (!c) continue;
                        const float a = c * k;
                        Y[o] = to_u8(Y[o] + (color.y - Y[o]) * a);
                        asum += a;
                        cov[o] = 0;
                    }
                if (asum <= 0.0f) continue;
                const float a = asum * 0.25f;
                const size_t o = (size_t)(y / 2) * cw + x / 2;
                U[o] = to_u8(U[o] + (color.u - U[o]) * a);
                V[o] = to_u8(V[o] + (color.v - V[o]) * a);
            }
            ymin[x] = ymin[x + 1] = INT32_MAX;
            ymax[x] = ymax[x + 1] = -1;
        }
    }
};

// -----------------------------------------------------------------------------
// Job
// -----------------------------------------------------------------------------
struct Sky {
    std::string platePath;
    float accent[3] = {0, 0, 0};
    float ink[3] = {0, 0, 0};
    Frame plate;
    bool hasLabel = false;
    SpriteYuv label;
};

struct GlyphRect { int sx, sy, w, h, dx, dy; };

struct Job {
    int w = 1920, h = 1080;
    double fps = 24;
    int64_t frames = 0;
    double rate = 48000;
    int64_t programFrames = 0;
    std::string pcmPath;
    bool loop = false;
    bool pure = false;
    double warmth = 0.5, motion = 0.5;
    std::vector<std::pair<double, double>> beats;  // (sec, hz)
    int threads = 0;
    std::map<int, Sky> skies;
    std::vector<int> skyOrder;
    double labelFadeSec = 1.5;
    // bottom-left row
    std::string atlasPath;
    int atlasW = 0, atlasH = 0;
    std::vector<uint8_t> atlas;
    GlyphRect title{};
    double titleAdvance = 0;
    std::map<int, std::vector<GlyphRect>> glyphs;  // code -> per phase
    std::map<int, double> advances;
    int phases = 4;
    double hudX0 = 64, hudYSerif = 1030, hudYMono = 1031, hudGap = 24, hudAlpha = 0.64;
    std::string hzText;
    bool pomodoro = false;
    double workSec = 0, breakSec = 0;
    int blocks = 1;
    double ruleX = 64, ruleW = 420, ruleBaseA = 0.16, ruleFillA = 0.52;
    int ruleY = 1008;
};

Job parse_job(const char* path) {
    FILE* fp = fopen(path, "r");
    if (!fp) die("cannot open job %s", path);
    Job job;
    char line[8192];
    while (fgets(line, sizeof line, fp)) {
        std::string s(line);
        while (!s.empty() && (s.back() == '\n' || s.back() == '\r')) s.pop_back();
        if (s.empty() || s[0] == '#') continue;
        const size_t sp = s.find(' ');
        const std::string key = s.substr(0, sp);
        const std::string rest = sp == std::string::npos ? "" : s.substr(sp + 1);
        const char* r = rest.c_str();
        char buf[4096];
        if (key == "size") sscanf(r, "%d %d", &job.w, &job.h);
        else if (key == "fps") job.fps = atof(r);
        else if (key == "frames") job.frames = atoll(r);
        else if (key == "rate") job.rate = atof(r);
        else if (key == "program_frames") job.programFrames = atoll(r);
        else if (key == "pcm") job.pcmPath = rest;
        else if (key == "loop") job.loop = atoi(r) != 0;
        else if (key == "wave") job.pure = rest == "pure";
        else if (key == "noise_tone") sscanf(r, "%lf %lf", &job.warmth, &job.motion);
        else if (key == "beat") {
            double t, hz;
            if (sscanf(r, "%lf %lf", &t, &hz) != 2) die("bad beat line: %s", r);
            job.beats.push_back({t, hz});
        } else if (key == "threads") job.threads = atoi(r);
        else if (key == "sky") {
            int idx;
            float a[3], k[3];
            if (sscanf(r, "%d %4095s %f %f %f %f %f %f", &idx, buf, &a[0], &a[1], &a[2], &k[0], &k[1], &k[2]) != 8) die("bad sky line: %s", r);
            Sky& sky = job.skies[idx];
            sky.platePath = buf;
            for (int i = 0; i < 3; i++) { sky.accent[i] = a[i]; sky.ink[i] = k[i]; }
        } else if (key == "label") {
            int idx, x, y, w, h;
            if (sscanf(r, "%d %4095s %d %d %d %d", &idx, buf, &x, &y, &w, &h) != 6) die("bad label line: %s", r);
            const std::vector<uint8_t> px = read_file(buf, (size_t)w * h * 4);
            Sky& sky = job.skies[idx];
            sky.label = make_sprite(px.data(), x, y, w, h);
            sky.hasLabel = true;
        } else if (key == "sky_order") {
            int n = 0, v;
            const char* p = r;
            while (sscanf(p, "%d%n", &v, &n) == 1) { job.skyOrder.push_back(v); p += n; }
        } else if (key == "label_fade_sec") job.labelFadeSec = atof(r);
        else if (key == "hud_atlas") {
            if (sscanf(r, "%4095s %d %d", buf, &job.atlasW, &job.atlasH) != 3) die("bad hud_atlas line");
            job.atlasPath = buf;
        } else if (key == "hud_title") {
            GlyphRect& g = job.title;
            if (sscanf(r, "%d %d %d %d %d %d %lf", &g.sx, &g.sy, &g.w, &g.h, &g.dx, &g.dy, &job.titleAdvance) != 7) die("bad hud_title line");
        } else if (key == "hud_glyph") {
            int code, phase;
            GlyphRect g{};
            if (sscanf(r, "%d %d %d %d %d %d %d %d", &code, &phase, &g.sx, &g.sy, &g.w, &g.h, &g.dx, &g.dy) != 8) die("bad hud_glyph line");
            auto& v = job.glyphs[code];
            if ((int)v.size() <= phase) v.resize(phase + 1);
            v[phase] = g;
        } else if (key == "hud_advance") {
            int code;
            double adv;
            if (sscanf(r, "%d %lf", &code, &adv) != 2) die("bad hud_advance line");
            job.advances[code] = adv;
        } else if (key == "hud_phases") job.phases = atoi(r);
        else if (key == "hud_layout") sscanf(r, "%lf %lf %lf %lf %lf", &job.hudX0, &job.hudYSerif, &job.hudYMono, &job.hudGap, &job.hudAlpha);
        else if (key == "hud_hz") job.hzText = rest;
        else if (key == "pomodoro") {
            job.pomodoro = true;
            sscanf(r, "%lf %lf %d", &job.workSec, &job.breakSec, &job.blocks);
        } else if (key == "rule") sscanf(r, "%lf %d %lf %lf %lf", &job.ruleX, &job.ruleY, &job.ruleW, &job.ruleBaseA, &job.ruleFillA);
        else die("unknown directive %s", key.c_str());
    }
    fclose(fp);
    if ((job.w | job.h) & 1) die("frame size must be even");
    if (job.frames <= 0 || job.programFrames <= 0 || job.pcmPath.empty()) die("job needs frames, program_frames and pcm");
    if (job.skyOrder.empty()) die("job needs sky_order");
    for (int k : job.skyOrder)
        if (!job.skies.count(k)) die("sky_order names a sky without a plate");
    if (job.beats.empty()) job.beats.push_back({0.0, 8.0});
    if (job.atlasPath.empty()) die("job needs hud_atlas");
    return job;
}

// -----------------------------------------------------------------------------
// Sky schedule (port of skyWeights() from the old visual.js frame path)
// -----------------------------------------------------------------------------
struct SkyWeight { int key; float w; };

int sky_weights(const Job& job, double t, SkyWeight out[2]) {
    const int n = (int)job.skyOrder.size();
    if (n == 1) {
        out[0] = {job.skyOrder[0], 1.0f};
        return 1;
    }
    const double D = job.frames / job.fps;
    const double seg = D / n;
    const double fade = seg * 0.34;
    const double tt = job.loop ? fmod(fmod(t, D) + D, D) : clampv(t, 0.0, D);
    const int idx = std::min(n - 1, (int)floor(tt / seg));
    const double local = tt - idx * seg;
    const int nextIdx = job.loop ? (idx + 1) % n : idx + 1;
    const int prevIdx = job.loop ? (idx - 1 + n) % n : idx - 1;
    if (local > seg - fade / 2 && nextIdx < n) {
        const float w = (float)((local - (seg - fade / 2)) / fade);
        out[0] = {job.skyOrder[idx], 1.0f - w};
        out[1] = {job.skyOrder[nextIdx], w};
        return 2;
    }
    if (local < fade / 2 && prevIdx >= 0) {
        const float w = (float)(0.5 + local / fade);
        out[0] = {job.skyOrder[prevIdx], 1.0f - w};
        out[1] = {job.skyOrder[idx], w};
        return 2;
    }
    out[0] = {job.skyOrder[idx], 1.0f};
    return 1;
}

/** Old label fades out just before the crossfade midpoint, the new one fades in after it. */
float label_alpha(const Job& job, float w) {
    const int n = (int)job.skyOrder.size();
    if (n == 1) return w;
    const double fade = (job.frames / job.fps) / n * 0.34;
    const double fadeLen = std::min(job.labelFadeSec, fade / 4.0);
    return (float)clampv((w - 0.5) * fade / fadeLen, 0.0, 1.0);
}

// -----------------------------------------------------------------------------
// Bottom-left row (port of bottomRowState()/drawBottomRow())
// -----------------------------------------------------------------------------
std::string pad2(int64_t n) {
    char b[32];
    snprintf(b, sizeof b, "%02lld", (long long)n);
    return b;
}
std::string fmt_hms(double sec) {
    const int64_t s = std::max<int64_t>(0, (int64_t)floor(sec));
    return pad2(s / 3600) + ":" + pad2((s % 3600) / 60) + ":" + pad2(s % 60);
}
std::string fmt_ms(double sec) {
    const int64_t s = std::max<int64_t>(0, (int64_t)ceil(sec - 1e-6));
    return pad2(s / 60) + ":" + pad2(s % 60);
}

struct RowState {
    std::vector<std::string> segs;
    double progress = -1;  // < 0: no hairline
};

RowState bottom_row_state(const Job& job, double t) {
    RowState st;
    const double D = job.frames / job.fps;
    if (job.pomodoro) {
        const double period = job.workSec + job.breakSec;
        const double tt = job.loop ? fmod(fmod(t, D) + D, D) : t;
        const int block = std::min(job.blocks - 1, (int)floor(tt / period));
        const double inPeriod = tt - block * period;
        const bool isWork = inPeriod < job.workSec;
        const double remain = isWork ? job.workSec - inPeriod : period - inPeriod;
        const double phaseLen = isWork ? job.workSec : job.breakSec;
        if (!job.loop) st.segs.push_back("Block " + std::to_string(block + 1) + " of " + std::to_string(job.blocks));
        st.segs.push_back(std::string(isWork ? "Focus " : "Break ") + fmt_ms(remain));
        st.progress = clampv(1.0 - remain / phaseLen, 0.0, 1.0);
        return st;
    }
    if (!job.hzText.empty()) st.segs.push_back(job.hzText);
    if (!job.loop) st.segs.push_back(fmt_hms(t));
    return st;
}

void draw_bottom_row(const Job& job, Mask& mask, double t) {
    const RowState st = bottom_row_state(job, t);
    const GlyphRect& T = job.title;
    mask.blit_alpha(job.atlas.data(), job.atlasW, T.sx, T.sy, T.w, T.h,
                    (int)job.hudX0 + T.dx, (int)job.hudYSerif + T.dy);
    double x = job.hudX0 + job.titleAdvance + job.hudGap;
    const int yMono = (int)job.hudYMono;
    for (const std::string& s : st.segs) {
        for (unsigned char ch : s) {
            auto adv = job.advances.find(ch);
            if (adv == job.advances.end()) die("bottom row glyph missing from atlas: %s", s.c_str());
            auto g = job.glyphs.find(ch);
            if (g != job.glyphs.end()) {
                double ix = floor(x);
                int phase = (int)lrint((x - ix) * job.phases);
                if (phase >= job.phases) { phase = 0; ix += 1; }
                const GlyphRect& r = g->second[phase];
                mask.blit_alpha(job.atlas.data(), job.atlasW, r.sx, r.sy, r.w, r.h, (int)ix + r.dx, yMono + r.dy);
            }
            x += adv->second;
        }
        x += job.hudGap;
    }
}

// -----------------------------------------------------------------------------
// Live wave (BinauralVisualizer.tsx:533-648)
// -----------------------------------------------------------------------------
struct WaveState {
    double pureEnergy = 0.22;
    double beatHz = 8.0;
    double beatPhase = 0.0;
    bool started = false;
};

struct PcmReader {
    int fd = -1;
    int64_t programFrames = 0;
    std::vector<int16_t> raw;
    float left[kScopeFrames], right[kScopeFrames];

    void open_file(const std::string& path, int64_t frames) {
        fd = open(path.c_str(), O_RDONLY);
        if (fd < 0) die("cannot open %s", path.c_str());
        programFrames = frames;
        raw.resize(kScopeFrames * 2);
    }
    /** The 512 stereo frames that end at `end` (clamped), zero-padded before 0. */
    void window(int64_t end) {
        end = clampv<int64_t>(end, 0, programFrames);
        const int64_t start = end - kScopeFrames;
        const int64_t from = std::max<int64_t>(0, start);
        const int pad = (int)(from - start);
        const size_t want = (size_t)(end - from) * 4;
        std::fill(raw.begin(), raw.end(), 0);
        size_t got = 0;
        while (got < want) {
            const ssize_t r = pread(fd, (char*)(raw.data() + pad * 2) + got, want - got, from * 4 + (off_t)got);
            if (r <= 0) die("PCM read failed");
            got += (size_t)r;
        }
        constexpr float inv = 1.0f / 32768.0f;
        for (int i = 0; i < kScopeFrames; i++) {
            left[i] = raw[i * 2] * inv;
            right[i] = raw[i * 2 + 1] * inv;
        }
    }
};

double beat_at(const Job& job, double t) {
    double hz = job.beats[0].second;
    for (const auto& b : job.beats) {
        if (b.first <= t + 1e-9) hz = b.second;
        else break;
    }
    return hz;
}

/** Computes one frame's 160 primary + 160 secondary Y values; advances `st`. */
void compute_wave(const Job& job, PcmReader& pcm, WaveState& st, int64_t f, float* py, float* sy) {
    const double dt = 1.0 / job.fps;
    const double t = f / job.fps;
    pcm.window((int64_t)llround((f + 1) * job.rate / job.fps));
    const float* L = pcm.left;
    const float* R = pcm.right;

    if (job.pure) {
        double sumSq = 0;
        int count = 0;
        for (int i = 0; i < kScopeFrames; i += 2) {
            const double s = 0.5 * (L[i] + R[i]);
            sumSq += s * s;
            count++;
        }
        const double rms = sqrt(sumSq / count);
        const double target = clampv(rms * 5.2, 0.08, 1.0);
        st.pureEnergy += (target - st.pureEnergy) * (1.0 - exp(-dt * kPureEnergyLiveRate));

        const double warmth = clampv(job.warmth, 0.0, 1.0);
        const double motion = clampv(job.motion, 0.0, 1.0);
        const double e = st.pureEnergy;
        for (int i = 0; i < kWaveSamples; i++) {
            const double u = (double)i / (kWaveSamples - 1);
            // Primary: tranquil breathing ink ribbon
            const double taper = pow(sin(u * kPi), 0.72);
            const double breathSpeed = 0.24 + motion * 0.42;
            const double swaySpeed = 0.14 + motion * 0.48;
            const double breath = 0.76 + 0.24 * sin(t * breathSpeed);
            const double energyLift = 0.72 + e * 0.56;
            const double lowSwellCycles = 0.75 + warmth * 0.45;
            const double lowSwell = sin(u * kPi * 2 * lowSwellCycles - t * swaySpeed) * (0.68 - warmth * 0.16);
            const double gentleArch = 0.34 * sin(u * kPi) * cos(t * breathSpeed * 0.7);
            const double driftSway = motion * 0.3 * sin(u * kPi * 2 * 1.45 + t * (0.28 + motion * 0.35));
            const double airyRipple = pow(warmth, 1.15) * 0.22 *
                                      sin(u * kPi * 2 * (4.2 + warmth * 2.2) - t * (0.55 + motion * 0.55));
            const double amp = (0.095 + motion * 0.055) * breath * energyLift;
            const double pNorm = -(lowSwell + gentleArch + driftSway + airyRipple) * amp * taper;
            py[i] = (float)(kMidY + pNorm * kBandH);
            // Secondary: faint mist line
            const double sTaper = pow(sin(u * kPi), 0.88);
            const double mistSpeed = 0.18 + motion * 0.3;
            const double mist = sin(u * kPi * 1.6 + t * mistSpeed + 0.9) * (0.045 + motion * 0.025) * (0.8 + e * 0.35);
            const double sNorm = -(mist - 0.03) * sTaper;
            sy[i] = (float)(kMidY + sNorm * kBandH);
        }
        return;
    }

    double energy = 0;
    for (int i = 0; i < kScopeFrames; i += 4) energy += fabs(L[i]) + fabs(R[i]);
    const bool hasLiveAudio = energy > 0.004;

    // Beat Hz glides over ~0.6 s and its phase integrates, so a Pomodoro swap
    // between work and break mixes never makes the wave jump.
    const double targetHz = beat_at(job, t);
    if (!st.started) {
        st.beatHz = targetHz;
        st.beatPhase = t * std::min(st.beatHz, 20.0) * 0.14;
        st.started = true;
    } else {
        st.beatHz += (targetHz - st.beatHz) * (1.0 - exp(-dt / kBeatGlideSec));
        st.beatPhase += dt * std::min(st.beatHz, 20.0) * 0.14;
    }
    constexpr double carrierCycles = 3.2;
    const double beatCycles = clampv(st.beatHz * 0.075, 0.8, 3.4);

    for (int i = 0; i < kWaveSamples; i++) {
        const double u = (double)i / (kWaveSamples - 1);
        const double taper = pow(sin(u * kPi), 0.62);
        const double beatEnv = 0.55 + 0.45 * cos(u * beatCycles * kPi - st.beatPhase);
        double val = sin(u * carrierCycles * kPi * 2 - t * 1.45) * beatEnv;
        if (hasLiveAudio) {
            const int idx = (int)floor(u * (kScopeFrames - 1));
            const double liveMono = (L[idx] + R[idx]) * 0.5;
            const double clamped = clampv(liveMono * 2.1, -1.0, 1.0);
            val = val * 0.64 + clamped * 0.36;
        }
        py[i] = (float)(kMidY - val * 0.27 * kBandH * taper);

        const double sTaper = pow(sin(u * kPi), 0.78);
        const double phase = u * (carrierCycles * 0.5) * kPi * 2 - t * 0.85;
        sy[i] = (float)(kMidY - sin(phase) * (0.27 * 0.38) * kBandH * sTaper);
    }
}

double smoothstep01(double x) {
    x = clampv(x, 0.0, 1.0);
    return x * x * (3.0 - 2.0 * x);
}

// -----------------------------------------------------------------------------
// Rendering
// -----------------------------------------------------------------------------
struct Slot {
    int64_t frame = -1;
    float py[kWaveSamples], sy[kWaveSamples];
    Frame out;
    enum State { Free, Ready, Rendering, Done } state = Free;
};

struct Renderer {
    const Job& job;
    float xs[kWaveSamples];

    explicit Renderer(const Job& j) : job(j) {
        const float innerW = std::max(1.0f, job.w - kPadX * 2);
        for (int i = 0; i < kWaveSamples; i++) xs[i] = kPadX + (float)i / (kWaveSamples - 1) * innerW;
    }

    void render(Slot& slot, Mask& mask) const {
        Frame& out = slot.out;
        const double t = slot.frame / job.fps;
        SkyWeight sw[2];
        const int n = sky_weights(job, t, sw);

        // 1. Paper: copy or cross-fade the pre-converted plates
        const Frame& a = job.skies.at(sw[0].key).plate;
        if (n == 1) {
            memcpy(out.data.data(), a.data.data(), out.data.size());
        } else {
            const Frame& b = job.skies.at(sw[1].key).plate;
            const uint32_t w1 = (uint32_t)clampv((int)lrintf(sw[1].w * 256.0f), 0, 256);
            const uint32_t w0 = 256 - w1;
            const uint8_t* pa = a.data.data();
            const uint8_t* pb = b.data.data();
            uint8_t* po = out.data.data();
            const size_t len = out.data.size();
            for (size_t i = 0; i < len; i++) po[i] = (uint8_t)((pa[i] * w0 + pb[i] * w1 + 128) >> 8);
        }

        // Blended accent and ink (rounded like blendedColors())
        float accent[3] = {0, 0, 0}, ink[3] = {0, 0, 0};
        for (int k = 0; k < n; k++) {
            const Sky& s = job.skies.at(sw[k].key);
            for (int c = 0; c < 3; c++) {
                accent[c] += s.accent[c] * sw[k].w;
                ink[c] += s.ink[c] * sw[k].w;
            }
        }
        for (int c = 0; c < 3; c++) { accent[c] = roundf(accent[c]); ink[c] = roundf(ink[c]); }
        const Yuv accentYuv = rgb_to_yuv(accent[0], accent[1], accent[2]);
        const Yuv inkYuv = rgb_to_yuv(ink[0], ink[1], ink[2]);

        // 2. Live wave: faint secondary harmonic, then the crisp primary line
        mask.polyline(xs, slot.sy, kWaveSamples, kSecondaryWidth);
        mask.composite(out, accentYuv, kSecondaryAlpha);
        mask.polyline(xs, slot.py, kWaveSamples, kPrimaryWidth);
        mask.composite(out, accentYuv, kPrimaryAlpha);

        // 3. Top-right sky label(s)
        for (int k = 0; k < n; k++) {
            const Sky& s = job.skies.at(sw[k].key);
            if (s.hasLabel) composite_sprite(out, s.label, label_alpha(job, sw[k].w));
        }

        // 4. Bottom-left row (mode, Hz, clock or Pomodoro timer) and hairline
        draw_bottom_row(job, mask, t);
        mask.composite(out, inkYuv, (float)job.hudAlpha);
        if (job.pomodoro) {
            const RowState st = bottom_row_state(job, t);
            mask.hrule((float)job.ruleX, (float)(job.ruleX + job.ruleW), job.ruleY);
            mask.composite(out, inkYuv, (float)job.ruleBaseA);
            mask.hrule((float)job.ruleX, (float)(job.ruleX + std::max(0.5, job.ruleW * st.progress)), job.ruleY);
            mask.composite(out, inkYuv, (float)job.ruleFillA);
        }
    }
};

bool write_all(int fd, const uint8_t* p, size_t n) {
    while (n > 0) {
        const ssize_t r = write(fd, p, n);
        if (r < 0) {
            if (errno == EINTR) continue;
            return false;
        }
        p += r;
        n -= (size_t)r;
    }
    return true;
}

}  // namespace

int main(int argc, char** argv) {
    if (argc != 2) die("usage: sone_video_frames <job file>");
    signal(SIGPIPE, SIG_IGN);
    const auto t0 = std::chrono::steady_clock::now();
    Job job = parse_job(argv[1]);

    // Static assets -> I420 once
    const size_t plateBytes = (size_t)job.w * job.h * 4;
    for (auto& [idx, sky] : job.skies) {
        if (sky.platePath.empty()) die("a label has no matching sky plate");
        const std::vector<uint8_t> rgba = read_file(sky.platePath, plateBytes);
        sky.plate.alloc(job.w, job.h);
        rgba_to_i420(rgba.data(), sky.plate);
    }
    job.atlas = read_file(job.atlasPath, (size_t)job.atlasW * job.atlasH * 4);

    PcmReader pcm;
    pcm.open_file(job.pcmPath, job.programFrames);
    WaveState wave;

    // Loop: the wave tail cross-fades into frame 0's live wave. Pure energy is
    // warmed up on the last 3 s first so frame 0 already matches the tail.
    const double D = job.frames / job.fps;
    const double loopFadeSec = job.loop ? std::min(2.0, D * 0.1) : 0.0;
    std::vector<float> head(kWaveSamples * 2);
    if (job.loop) {
        if (job.pure) {
            const int64_t pre = std::min<int64_t>(job.frames - 1, (int64_t)llround(3.0 * job.fps));
            std::vector<float> scratch(kWaveSamples * 2);
            for (int64_t f = job.frames - pre; f < job.frames; f++) compute_wave(job, pcm, wave, f, scratch.data(), scratch.data() + kWaveSamples);
        }
        WaveState probe = wave;
        compute_wave(job, pcm, probe, 0, head.data(), head.data() + kWaveSamples);
    }

    int threads = job.threads;
    if (threads <= 0) threads = (int)std::clamp(std::thread::hardware_concurrency(), 2u, 16u) - 2;
    threads = std::clamp(threads, 1, 16);

    std::vector<Slot> slots(kRingSlots);
    for (auto& s : slots) s.out.alloc(job.w, job.h);

    std::mutex mu;
    std::condition_variable cvWork, cvDone;
    bool stop = false;
    int64_t produced = 0;  // frames whose wave is computed and queued
    int64_t claimed = 0;   // frames taken by a worker

    Renderer renderer(job);
    std::vector<std::thread> pool;
    for (int i = 0; i < threads; i++) {
        pool.emplace_back([&]() {
            Mask mask;
            mask.alloc(job.w, job.h);
            for (;;) {
                Slot* slot = nullptr;
                {
                    std::unique_lock<std::mutex> lk(mu);
                    cvWork.wait(lk, [&] { return stop || claimed < produced; });
                    if (stop && claimed >= produced) return;
                    slot = &slots[claimed % kRingSlots];
                    slot->state = Slot::Rendering;
                    claimed++;
                }
                renderer.render(*slot, mask);
                {
                    std::lock_guard<std::mutex> lk(mu);
                    slot->state = Slot::Done;
                }
                cvDone.notify_all();
            }
        });
    }

    auto lastPrint = t0;
    int64_t written = 0;
    bool ok = true;
    while (written < job.frames) {
        // Queue as many frames as the ring allows (wave math runs in frame order here).
        for (;;) {
            Slot* slot = nullptr;
            {
                std::lock_guard<std::mutex> lk(mu);
                if (produced >= job.frames || produced - written >= kRingSlots) break;
                slot = &slots[produced % kRingSlots];
            }
            const int64_t f = produced;
            compute_wave(job, pcm, wave, f, slot->py, slot->sy);
            if (job.loop && loopFadeSec > 0) {
                const double t = f / job.fps;
                const double s = smoothstep01((t - (D - loopFadeSec)) / loopFadeSec);
                if (s > 0) {
                    for (int i = 0; i < kWaveSamples; i++) {
                        slot->py[i] += (float)((head[i] - slot->py[i]) * s);
                        slot->sy[i] += (float)((head[kWaveSamples + i] - slot->sy[i]) * s);
                    }
                }
            }
            {
                std::lock_guard<std::mutex> lk(mu);
                slot->frame = f;
                slot->state = Slot::Ready;
                produced++;
            }
            cvWork.notify_one();
        }
        Slot& next = slots[written % kRingSlots];
        {
            std::unique_lock<std::mutex> lk(mu);
            cvDone.wait(lk, [&] { return next.state == Slot::Done; });
        }
        if (!write_all(1, next.out.data.data(), next.out.data.size())) {
            fprintf(stderr, "sone_video_frames: write to the encoder failed (%s)\n", strerror(errno));
            ok = false;
            break;
        }
        {
            std::lock_guard<std::mutex> lk(mu);
            next.state = Slot::Free;
            written++;
        }
        const auto now = std::chrono::steady_clock::now();
        if (written == job.frames || now - lastPrint > std::chrono::milliseconds(500)) {
            lastPrint = now;
            fprintf(stderr, "progress %lld %lld %.3f\n", (long long)written, (long long)job.frames,
                    std::chrono::duration<double>(now - t0).count());
        }
    }

    {
        std::lock_guard<std::mutex> lk(mu);
        stop = true;
        produced = std::min(produced, claimed);  // drop queued work on failure
    }
    cvWork.notify_all();
    for (auto& th : pool) th.join();
    if (!ok) return 2;

    const double el = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
    fprintf(stderr, "stats {\"frames\":%lld,\"threads\":%d,\"elapsedSec\":%.3f,\"fps\":%.1f,\"realtimeX\":%.1f}\n",
            (long long)written, threads, el, written / el, (written / job.fps) / el);
    return 0;
}
