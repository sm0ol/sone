import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from '@ui-sdk/react/dialog';
import {
  Bookmark, Check, ChevronRight, Ellipsis, Pause, Play, RotateCcw, Share2, Undo2, X,
} from 'lucide-react';
import { describeMix } from '../lighting/mixIdentity';
import { postNativeHaptic } from '../native/macBridge';
import { atCurrentVolume, mixKey } from '../storage/durability';
import {
  MODE_META, changeMixSound, type AtmosphereKey, type AudioMixConfig,
  type AudioTelemetry, type SavedPreset, type UiFoleyKind,
} from '../types/audio';
import { TuneDialGlyph } from './LabTriggerIcon';
import { SavedMixSlip } from './SavedMixSlip';
import { Sounds, SoundPicker, soundName } from './lab/Atmospheres';
import { Compare, type Edit } from './lab/Controls';
import { Depth } from './lab/Depth';
import { Music } from './lab/Music';
import { LabWave } from './lab/LabWave';
import './lab/lab.css';

interface LabModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenExplore?: () => void;
  inlinePage?: boolean;
  config: AudioMixConfig;
  telemetry: AudioTelemetry;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onResetCurrentMode: () => void;
  onMixChange: (config: AudioMixConfig) => void;
  onCompare: (original: AudioMixConfig | null) => void;
  selectedSounds: readonly AtmosphereKey[];
  presets: SavedPreset[];
  onLoadPreset: (config: AudioMixConfig, name: string) => void;
  onSavePreset: (name: string, config: AudioMixConfig) => Promise<SavedPreset>;
  onToggleFavorite: (id: string) => Promise<void>;
  onDeletePreset: (id: string) => Promise<void>;
  onShareUrl: () => void;
  shareCopied: boolean;
  onNotify: (message: string) => void;
  onTriggerFoley: (kind: UiFoleyKind) => void;
}

const undoLimit = 50;
const sections = ['Sounds', 'Music', 'Depth'] as const;
type Section = typeof sections[number];
const titles = { more: 'Mix options', saved: 'Saved mixes', save: 'Save this mix', reset: 'Reset mode', pick: 'Add a sound' };

function CloseTune() {
  return <DialogClose className="lab-icon" aria-label="Close Tune" title="Close (Esc)"><X /></DialogClose>;
}

function SaveMix({ config, onSavePreset, onTriggerFoley, onNotify, onSaved }: LabModalProps & { onSaved: () => void }) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const mode = MODE_META[config.mode].name;
  async function save(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const preset = await onSavePreset(name.trim() || mode + ' Mix', config);
      onTriggerFoley('stamp');
      onNotify(`Saved “${preset.name}”`);
      onSaved();
    } catch {
      onNotify('Could not save this mix');
    } finally {
      setSaving(false);
    }
  }
  return (
    <form className="lab-save-form" onSubmit={save}>
      <div>{mode}<small>{describeMix(config, true)}</small></div>
      <p className="lab-note">Find this version in Saved mixes, even after you change {mode}.</p>
      <label>Mix name
        <input type="text" placeholder={mode + ' Mix'} value={name} maxLength={48} onChange={e => setName(e.target.value)} />
      </label>
      <button className="lab-primary" disabled={saving} type="submit">{saving ? 'Saving…' : 'Save mix'}</button>
    </form>
  );
}

function LabSession(props: LabModalProps) {
  const {
    config: mix, telemetry, inlinePage, isPlaying, onTogglePlay, onOpenExplore,
    onMixChange, onCompare, onResetCurrentMode,
    selectedSounds, onShareUrl, shareCopied, presets, onLoadPreset,
    onToggleFavorite, onDeletePreset, onNotify, onTriggerFoley,
  } = props;
  const [original] = useState(mix);
  const [history, setHistory] = useState<{ mix: AudioMixConfig; sound?: AtmosphereKey }[]>([]);
  const [section, setSection] = useState<Section>('Sounds');
  const [sheet, setSheet] = useState<keyof typeof titles | null>(null);
  const [selected, setSelected] = useState<AtmosphereKey | undefined>(selectedSounds[0]);
  const [outgoing, setOutgoing] = useState<AtmosphereKey | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const current = selected && selectedSounds.includes(selected) ? selected : undefined;
  const mode = MODE_META[mix.mode].name;
  const pure = mix.mode === 'pure';
  const changed = useMemo(() => mixKey(mix) !== mixKey(original), [mix, original]);

  function remember() {
    setHistory(entries => [...entries.slice(1 - undoLimit), { mix, sound: current }]);
  }
  const edit: Edit = (patch, continuing = false) => {
    if (!continuing) remember();
    if (patch.music && (patch.music.drumsEnabled !== mix.music.drumsEnabled ||
        patch.music.melodyEnabled !== mix.music.melodyEnabled || patch.music.source !== mix.music.source ||
        patch.music.palette !== mix.music.palette)) {
      onTriggerFoley('toggle');
    }
    onMixChange({ ...mix, ...patch });
  };
  const editor = { mix, original, edit };
  function undo() {
    const entry = history.at(-1);
    if (!entry) return;
    setHistory(history.slice(0, -1));
    setSelected(entry.sound);
    onMixChange(atCurrentVolume(entry.mix, mix));
    postNativeHaptic('tap');
  }
  function changeSound(from: AtmosphereKey | null, to: AtmosphereKey | null) {
    const next = changeMixSound(mix, selectedSounds, from, to);
    if (next !== mix) {
      remember();
      onTriggerFoley('toggle');
      onMixChange(next);
      setSelected(to ?? undefined);
    }
    setSheet(null);
  }
  const title = sheet === 'pick' && outgoing ? 'Replace ' + soundName(outgoing) : sheet && titles[sheet];
  return (
    <div className="lab-sheet" data-playing={isPlaying}>
      <header className="lab-head">
        <span className="lab-brand"><TuneDialGlyph active isPlaying={isPlaying} size={20} />Tune</span>
        <button className="lab-link lab-saved" type="button" onClick={() => setSheet('saved')}>
          <Bookmark />Saved mixes
        </button>
        <button className="lab-icon" type="button" aria-label="Mix options" title="Share or reset mix" onClick={() => setSheet('more')}><Ellipsis /></button>
        {!inlinePage && <CloseTune />}
      </header>
      <div className="lab-hero">
        <div className="lab-hero-id">
          <h2>{mode}</h2>
          {onOpenExplore && (
            <button type="button" className="lab-explore-btn" onClick={onOpenExplore}>
              Change style<ChevronRight aria-hidden="true" />
            </button>
          )}
        </div>
        <LabWave kind="mix" />
        {!inlinePage && <button type="button" className="lab-seal"
          aria-label={isPlaying ? 'Pause live audio' : 'Play live audio'} onClick={onTogglePlay}>
          {isPlaying ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
        </button>}
      </div>
      {!pure && <div className="lab-tabs" role="group" aria-label="Mix controls">
        {sections.map(name => <button key={name} type="button" aria-pressed={name === section}
          onClick={() => {
            postNativeHaptic('tick');
            setSection(name);
            if (panel.current) panel.current.scrollTop = 0;
          }}>{name}</button>)}
      </div>}
      <div className="lab-body" ref={panel} role="region" aria-label={section} tabIndex={0}>
        <div className="lab-page" key={section}>
          {section === 'Music' && <Music {...editor} />}
          {section === 'Sounds' && <Sounds {...editor} selected={selectedSounds} current={current} select={setSelected}
            pick={key => { setOutgoing(key); setSheet('pick'); }} remove={key => changeSound(key, null)} />}
          {section === 'Depth' && <Depth {...editor} telemetry={telemetry} />}

          <div className="lab-help-wrap">
            <button
              type="button"
              className="lab-help-bar"
              aria-expanded={helpOpen}
              onClick={() => setHelpOpen(v => !v)}
            >
              <span>I don&apos;t know what I&apos;m doing</span>
              <span className="lab-help-tag">{helpOpen ? 'Close' : 'Help'}</span>
            </button>
            {helpOpen && (
              <div className="lab-help-card">
                <p>
                  <strong>Quick guide:</strong> Slide a sound&apos;s bar to change its volume, or tap a row to adjust Brightness (deeper or crisper) and Motion (steady blanket or gentle waves).
                </p>
                <div className="lab-help-actions">
                  {onOpenExplore && (
                    <button type="button" className="lab-help-pill" onClick={onOpenExplore}>
                      Pick a new style
                    </button>
                  )}
                  <button type="button" className="lab-help-pill" onClick={() => setSheet('reset')}>
                    Reset {mode}
                  </button>
                  <a
                    href="mailto:hello@sone.audio?subject=Sone%20feedback"
                    className="lab-help-pill"
                  >
                    Send feedback
                  </a>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      <footer className="lab-foot">
        <button type="button" className="lab-link lab-undo" onClick={undo} disabled={!history.length}>
          <Undo2 />Undo
        </button>
        <Compare enabled={isPlaying && changed} original={original} onCompare={onCompare} />
        <button type="button" className="lab-primary" onClick={() => setSheet('save')}>Save mix</button>
      </footer>
      <Dialog open={sheet !== null} onOpenChange={open => { if (!open) setSheet(null); }}>
        <DialogBackdrop />
        <DialogContent className="lab-popup" initialFocus="content">
          <div className="lab-sheet">
            <div className="lab-line">
              <DialogTitle>{title}</DialogTitle>
              <DialogClose className="lab-link">{sheet === 'saved' || sheet === 'more' ? 'Done' : 'Cancel'}</DialogClose>
            </div>
            {sheet === 'pick' && <>
              <p className="lab-note">{outgoing
                ? mix.noise[outgoing] ? `The new sound keeps this slider at ${Math.round(mix.noise[outgoing] * 100)}% on the player.` : 'The new sound stays muted on the player.'
                : 'Choose a sound for your mix.'}</p>
              <SoundPicker selected={selectedSounds} replacing={!!outgoing} choose={key => changeSound(outgoing, key)} />
            </>}
            {sheet === 'more' && <>
              <p className="lab-note">Changes are remembered for {mode}. Saved mixes stay as they were.</p>
              <button type="button" className="lab-row" onClick={onShareUrl}>
                {shareCopied ? 'Link copied' : 'Share mix'}{shareCopied ? <Check /> : <Share2 />}
              </button>
              <button type="button" className="lab-row" onClick={() => setSheet('reset')}>Reset {mode} <RotateCcw /></button>
            </>}
            {sheet === 'reset' && <>
              <p className="lab-note">Restore the original {mode} mix? Your volume and saved mixes will stay the same.</p>
              <button type="button" className="lab-primary" onClick={() => {
                remember();
                onResetCurrentMode();
                setSheet(null);
              }}>Reset {mode}</button>
            </>}
            {sheet === 'save' && <SaveMix {...props} onSaved={() => setSheet(null)} />}
            {sheet === 'saved' && (presets.length ? <ul>
              {presets.map(preset => <SavedMixSlip key={preset.id} preset={preset}
                onLoad={() => { onTriggerFoley('mode'); onLoadPreset(preset.config, preset.name); }}
                onFavorite={() => void onToggleFavorite(preset.id)}
                onDelete={async () => {
                  try {
                    await onDeletePreset(preset.id);
                    onNotify(`Deleted “${preset.name}”`);
                  } catch { onNotify('Could not delete this mix'); }
                }} />)}
            </ul> : <p className="lab-note">Use Save mix to keep a version of {mode} here.</p>)}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function LabModal(props: LabModalProps) {
  const content = props.open ? <LabSession key={props.config.mode} {...props} /> : null;
  if (props.inlinePage) return <main className="lab-inline" aria-label="Tune">{content}</main>;
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogBackdrop />
      <DialogContent aria-label="Tune" initialFocus="content" className="lab-dialog">
        <DialogTitle className="sr-only">Tune</DialogTitle>
        {content}
      </DialogContent>
    </Dialog>
  );
}
