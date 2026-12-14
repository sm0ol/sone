import { type AudioTelemetry, type BinauralConfig, type NeuralDspConfig } from '../../types/audio';
import { Choice, MoreControls, Fader, Toggle, type Editor } from './Controls';

export function Depth({ mix, original, edit, telemetry }: Editor & {
  telemetry: AudioTelemetry;
}) {
  const { binaural: tone, neural: pulse } = mix;
  const updateTone = (patch: Partial<BinauralConfig>, continuing?: boolean) =>
    edit({ binaural: { ...tone, ...patch } }, continuing);
  const updatePulse = (patch: Partial<NeuralDspConfig>, continuing?: boolean) =>
    edit({ neural: { ...pulse, ...patch } }, continuing);
  const hasMusic = mix.music.volume > 0;
  const speakers = tone.deliveryMode === 'isochronic' ||
    (tone.deliveryMode !== 'binaural' && telemetry.activeDeliveryMode === 'isochronic');
  return <>
    <p className="lab-note">The Depth dial on Home changes both levels together.</p>
    <Fader label="Focus tone" value={tone.enabled ? tone.volume : 0}
      original={original.binaural.enabled ? original.binaural.volume : 0}
      hint={speakers ? 'A gentle pulsing tone beneath the mix' : 'A steady tone beneath the mix'}
      onChange={(volume, drag) => updateTone({ volume, enabled: volume > 0 }, drag)} />
    {hasMusic ? (
      <Fader label="Music pulse" value={pulse.enabled ? pulse.depth : 0}
        original={original.neural.enabled ? original.neural.depth : 0}
        hint="A rhythmic swell in the music"
        onChange={(depth, drag) => updatePulse({ depth, enabled: depth > 0 }, drag)} />
    ) : <p className="lab-note">Turn up music in the mix to hear its pulse.</p>}
    {tone.enabled && <div className="lab-delivery" role="group" aria-label="Tone delivery">
      <h3>Tone delivery</h3>
      <div>
        {([['auto', 'Auto'], ['binaural', 'Headphones'], ['isochronic', 'Speakers']] as const).map(([key, label]) =>
          <button type="button" key={key} aria-pressed={(tone.deliveryMode ?? 'auto') === key}
            onClick={() => { if (tone.deliveryMode !== key) updateTone({ deliveryMode: key }); }}>{label}</button>)}
      </div>
      <small>{speakers ? 'A pulsing tone for speakers' : 'Use headphones for the stereo tone'}</small>
    </div>}
    <MoreControls label="More depth controls"
      hint={tone.enabled ? 'Beat rate, pitch and stereo sway' : hasMusic && pulse.enabled ? 'Pulse speed and stereo sway' : undefined}>
      <Toggle label="Focus tone" checked={tone.enabled}
        onChange={enabled => updateTone({ enabled, volume: tone.volume || 0.28 })} />
      {tone.enabled && <>
        <Fader label="Beat rate" value={tone.beatHz} original={original.binaural.beatHz}
          min={1} max={45} step={0.5} unit="Hz" ends={['Slower', 'Faster']}
          hint={telemetry.isPlaying && telemetry.activeCarrierHz > 0
            ? speakers ? `Pulsing at ${telemetry.activeBeatHz.toFixed(1)} Hz`
              : `Left ${telemetry.leftEarHz.toFixed(1)} Hz, right ${telemetry.rightEarHz.toFixed(1)} Hz`
            : undefined}
          onChange={(beatHz, drag) => updateTone({ beatHz }, drag)} />
        <Choice label="Tone texture" value={tone.toneStyle} options={{ velvet: 'Velvet', pure: 'Pure sine' }}
          onChange={toneStyle => updateTone({ toneStyle })} />
        <Toggle label="Match the music’s key" checked={tone.harmonicLock}
          onChange={harmonicLock => updateTone({ harmonicLock })} />
        {!tone.harmonicLock && <Fader label="Base pitch" value={tone.carrierHz} original={original.binaural.carrierHz}
          min={100} max={350} step={1} unit="Hz" ends={['Lower', 'Higher']}
          onChange={(carrierHz, drag) => updateTone({ carrierHz }, drag)} />}
      </>}
      {hasMusic && <Toggle label="Music pulse" checked={pulse.enabled}
        onChange={enabled => updatePulse({ enabled, depth: pulse.depth || 0.42 })} />}
      {hasMusic && pulse.enabled && <>
        <Fader label="Pulse speed" value={pulse.modRateHz} original={original.neural.modRateHz}
          min={1} max={40} step={0.5} unit="Hz" ends={['Slower', 'Faster']}
          onChange={(modRateHz, drag) => updatePulse({ modRateHz }, drag)} />
        <Toggle label="Stereo sway" hint="Gentle left-to-right drift on headphones" checked={pulse.spatialMotion}
          onChange={spatialMotion => updatePulse({ spatialMotion })} />
        <Toggle label="Follow the rhythm" hint="Align the pulse with the music’s tempo" checked={!!pulse.rhythmLock}
          onChange={rhythmLock => updatePulse({ rhythmLock })} />
      </>}
    </MoreControls>
  </>;
}
