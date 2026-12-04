# Sone Pressings

Drop curated, open-licensed (CC0 / CC-BY / ACE-Step) ambient or lo-fi audio streams here — or host them on Cloudflare R2, GitHub Releases, or any CORS-enabled CDN — and register them in `manifest.json` with zero code changes.

Every pressing automatically routes through Sone's full audio rack:
- **Velvet Binaural Beats** (Harmonic Carrier Lock automatically aligns to `rootHz` when provided)
- **Neural Phase-Locking (1.2 – 5.5 kHz upper-harmonic shimmer)**
- **Atmosphere & Noise Floor** (Brown, Pink, Rain, Vinyl)

## Manifest Entry Schema

```json
{
  "version": 1,
  "tracks": [
    {
      "id": "kyoto-rain-01",
      "title": "Kyoto Rain Study",
      "edition": "Pressing 01",
      "mode": "focus",
      "genre": "lofi",
      "url": "/pressings/kyoto-rain-01.mp3",
      "rootHz": 146.83,
      "bpm": 74,
      "license": "CC0 1.0",
      "attribution": "Sone Studio"
    }
  ]
}
```

## Hosting Notes

- **Local files**: Place `.mp3`, `.m4a`, or `.ogg` files in `public/pressings/` and reference them with a leading slash (e.g. `"/pressings/track.mp3"`). Sone automatically prefixes `BASE_URL` for subpath deployments such as GitHub Pages (`/sone/`).
- **External CDN / Cloudflare R2**: Use the full `https://...` URL and enable `Access-Control-Allow-Origin: *` so Web Audio's `MediaElementAudioSourceNode` (`crossOrigin="anonymous"`) can process the stream through the DSP rack.
- **Offline fallback**: If a remote pressing is unreachable offline, Sone gracefully falls back to its built-in generative synth with zero silence.
