import React from 'react';
import { useChartStore } from '../../../store/useChartStore';
import { HoverTip } from './HoverTip';
import { 
  Play, Pause, Undo2, Redo2, Grid, ZoomIn, ZoomOut, 
  MousePointer, Pencil, Eraser, Guitar, Music, Drum, HelpCircle, LucideIcon,
  Gauge, Bell, Volume2, Gamepad2
} from 'lucide-react';

export const Toolbar: React.FC = () => {
  const {
    isPlaying,
    isPlaytestMode,
    playbackSpeed,
    metronomeEnabled,
    clapEnabled,
    zoomY,
    quantization,
    selectedTool,
    activeInstrument,
    activeDifficulty,
    snapToGrid,
    togglePlay,
    togglePlaytestMode,
    setPlaybackSpeed,
    toggleMetronome,
    toggleClap,
    setZoomY,
    setQuantization,
    setSelectedTool,
    setActiveInstrument,
    setActiveDifficulty,
    setSnapToGrid,
    undo,
    redo,
    historyPast,
    historyFuture
  } = useChartStore();

  const difficulties: Array<'easy' | 'medium' | 'hard' | 'expert'> = ['easy', 'medium', 'hard', 'expert'];
  const instruments: Array<{ id: 'guitar' | 'bass' | 'drums' | 'vocals', label: string, icon: LucideIcon }> = [
    { id: 'guitar', label: 'Guitarra', icon: Guitar },
    { id: 'bass', label: 'Bajo', icon: Music },
    { id: 'drums', label: 'Batería', icon: Drum },
    { id: 'vocals', label: 'Voz/Lírica', icon: HelpCircle }
  ];

  return (
    <div className="h-12 bg-dark-panel border-b border-dark-border px-2 lg:px-3 flex items-center justify-between gap-2 z-20 shrink-0 overflow-x-auto lg:overflow-visible hide-scrollbar">
      {/* 1. Playback Controls */}
      <div className="flex items-center gap-1.5 shrink-0">
        <HoverTip label={isPlaying ? 'Pausar (Espacio)' : 'Reproducir (Espacio)'} align="left">
          <button
            onClick={togglePlay}
            aria-label="Play o Pausar"
            className={`flex items-center justify-center p-1.5 rounded-lg transition-all cursor-pointer ${
              isPlaying 
                ? 'bg-rose-500 text-white shadow-lg shadow-rose-500/20 hover:bg-rose-600' 
                : 'bg-zinc-800 hover:bg-zinc-700 text-dark-text'
            }`}
          >
            {isPlaying ? <Pause size={16} /> : <Play size={16} className="ml-0.5" />}
          </button>
        </HoverTip>

        <div className="h-5 w-px bg-dark-border mx-0.5" />

        {/* Undo / Redo */}
        <HoverTip label="Deshacer (Ctrl+Z)">
          <button
            onClick={undo}
            disabled={historyPast.length === 0}
            aria-label="Deshacer"
            className="p-1.5 rounded text-dark-text hover:bg-zinc-800 disabled:opacity-30 disabled:hover:bg-transparent transition-colors cursor-pointer"
          >
            <Undo2 size={15} />
          </button>
        </HoverTip>
        <HoverTip label="Rehacer (Ctrl+Y)">
          <button
            onClick={redo}
            disabled={historyFuture.length === 0}
            aria-label="Rehacer"
            className="p-1.5 rounded text-dark-text hover:bg-zinc-800 disabled:opacity-30 disabled:hover:bg-transparent transition-colors cursor-pointer"
          >
            <Redo2 size={15} />
          </button>
        </HoverTip>

        <div className="h-5 w-px bg-dark-border mx-0.5" />

        {/* Playback Speed */}
        <HoverTip label="Velocidad de reproducción">
          <label className="flex items-center gap-1 bg-zinc-900 border border-dark-border rounded-lg px-1.5 py-1 text-[11px] text-dark-muted">
            <Gauge size={13} className="text-blue-400" />
            <select
              aria-label="Velocidad de reproducción"
              value={playbackSpeed}
              onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
              className="bg-transparent text-zinc-200 font-mono text-[11px] focus:outline-none cursor-pointer"
            >
              <option value={0.5} className="bg-zinc-900">0.5x</option>
              <option value={0.75} className="bg-zinc-900">0.75x</option>
              <option value={1} className="bg-zinc-900">1.0x</option>
              <option value={1.25} className="bg-zinc-900">1.25x</option>
              <option value={1.5} className="bg-zinc-900">1.5x</option>
            </select>
          </label>
        </HoverTip>

        {/* Metronome & Note Clap Toggles */}
        <HoverTip label={metronomeEnabled ? 'Desactivar Metrónomo' : 'Activar Metrónomo (beat)'}>
          <button
            onClick={toggleMetronome}
            aria-label="Metrónomo"
            className={`p-1.5 rounded-lg border transition-all cursor-pointer ${
              metronomeEnabled
                ? 'bg-amber-950/40 border-amber-700 text-amber-400'
                : 'bg-zinc-900 border-dark-border text-dark-muted hover:text-dark-text'
            }`}
          >
            <Bell size={14} />
          </button>
        </HoverTip>
        <HoverTip label={clapEnabled ? 'Desactivar Clap de notas' : 'Activar Clap al cruzar notas'}>
          <button
            onClick={toggleClap}
            aria-label="Note Clap"
            className={`p-1.5 rounded-lg border transition-all cursor-pointer ${
              clapEnabled
                ? 'bg-purple-950/40 border-purple-700 text-purple-400'
                : 'bg-zinc-900 border-dark-border text-dark-muted hover:text-dark-text'
            }`}
          >
            <Volume2 size={14} />
          </button>
        </HoverTip>
        <HoverTip label={isPlaytestMode ? 'Salir de Modo Playtest' : 'Modo Playtest en vivo (Teclas A S J K L)'}>
          <button
            onClick={togglePlaytestMode}
            aria-label="Modo Playtest"
            className={`p-1.5 rounded-lg border transition-all flex items-center gap-1 text-[11px] font-bold cursor-pointer ${
              isPlaytestMode
                ? 'bg-emerald-600 border-emerald-400 text-white shadow-lg shadow-emerald-500/20'
                : 'bg-zinc-900 border-dark-border text-dark-muted hover:text-dark-text'
            }`}
          >
            <Gamepad2 size={14} />
            <span className="hidden 2xl:inline">Playtest</span>
          </button>
        </HoverTip>
      </div>

      {/* 2. Tools Selection */}
      <div className="flex items-center bg-zinc-900 rounded-lg p-0.5 border border-dark-border shrink-0">
        <HoverTip label="Seleccionar notas (Q)">
          <button
            onClick={() => setSelectedTool('select')}
            aria-label="Seleccionar"
            className={`p-1.5 rounded-md flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
              selectedTool === 'select' ? 'bg-zinc-800 text-white' : 'text-dark-muted hover:text-dark-text'
            }`}
          >
            <MousePointer size={14} />
            <span className="hidden 2xl:inline">Seleccionar</span>
          </button>
        </HoverTip>
        <HoverTip label="Dibujar notas (W)">
          <button
            onClick={() => setSelectedTool('pencil')}
            aria-label="Dibujar"
            className={`p-1.5 rounded-md flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
              selectedTool === 'pencil' ? 'bg-zinc-800 text-white' : 'text-dark-muted hover:text-dark-text'
            }`}
          >
            <Pencil size={14} />
            <span className="hidden 2xl:inline">Dibujar</span>
          </button>
        </HoverTip>
        <HoverTip label="Borrar notas (E)">
          <button
            onClick={() => setSelectedTool('eraser')}
            aria-label="Borrar"
            className={`p-1.5 rounded-md flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
              selectedTool === 'eraser' ? 'bg-zinc-800 text-white' : 'text-dark-muted hover:text-dark-text'
            }`}
          >
            <Eraser size={14} />
            <span className="hidden 2xl:inline">Borrar</span>
          </button>
        </HoverTip>
      </div>

      {/* 3. Instrument & Difficulty tabs */}
      <div className="flex items-center gap-1.5 lg:gap-2 shrink-0">
        {/* Instrument buttons */}
        <div className="flex items-center bg-zinc-900 border border-dark-border rounded-lg p-0.5">
          {instruments.map((inst) => {
            const Icon = inst.icon;
            const active = activeInstrument === inst.id;
            return (
              <HoverTip key={inst.id} label={`Instrumento: ${inst.label}`}>
                <button
                  onClick={() => setActiveInstrument(inst.id)}
                  aria-label={inst.label}
                  className={`p-1.5 rounded-md flex items-center gap-1 text-xs font-medium transition-all cursor-pointer ${
                    active 
                      ? 'bg-blue-600 text-white glow-blue' 
                      : 'text-dark-muted hover:text-dark-text'
                  }`}
                >
                  <Icon size={14} />
                  <span className="hidden 2xl:inline">{inst.label}</span>
                </button>
              </HoverTip>
            );
          })}
        </div>

        {/* Difficulty buttons */}
        <div className="flex bg-zinc-900 border border-dark-border rounded-lg p-0.5">
          {difficulties.map((diff) => {
            const shortCode = diff === 'easy' ? 'E' : diff === 'medium' ? 'M' : diff === 'hard' ? 'H' : 'X';
            return (
              <HoverTip key={diff} label={`Dificultad: ${diff.toUpperCase()}`}>
                <button
                  onClick={() => setActiveDifficulty(diff)}
                  aria-label={`Dificultad ${diff}`}
                  className={`px-2 py-1 rounded-md text-[10px] uppercase font-bold tracking-wider transition-all cursor-pointer ${
                    activeDifficulty === diff
                      ? 'bg-zinc-700 text-zinc-100'
                      : 'text-dark-muted hover:text-dark-text'
                  }`}
                >
                  <span className="xl:hidden">{shortCode}</span>
                  <span className="hidden xl:inline">{diff}</span>
                </button>
              </HoverTip>
            );
          })}
        </div>
      </div>

      {/* 4. Grid, Quantization & Zoom Controls */}
      <div className="flex items-center gap-1.5 lg:gap-2 shrink-0 pr-1 lg:pr-0">
        {/* Snap to Grid */}
        <HoverTip label={snapToGrid ? 'Snap a cuadrícula activo' : 'Snap a cuadrícula desactivado'}>
          <button
            onClick={() => setSnapToGrid(!snapToGrid)}
            aria-label="Ajustar a la cuadrícula"
            className={`p-1.5 rounded-lg border transition-all cursor-pointer ${
              snapToGrid 
                ? 'bg-emerald-950/40 border-emerald-800 text-emerald-400' 
                : 'bg-zinc-900 border-dark-border text-dark-muted'
            }`}
          >
            <Grid size={15} />
          </button>
        </HoverTip>

        {/* Quantization select */}
        <HoverTip label="Subdivisión del Grid (Cuantización)">
          <select
            aria-label="Subdivisión del grid"
            value={quantization}
            onChange={(e) => setQuantization(Number(e.target.value))}
            className="bg-zinc-900 text-dark-text text-[11px] border border-dark-border rounded-lg py-1 px-1.5 focus:outline-none cursor-pointer"
          >
            <option value="4">1/4</option>
            <option value="8">1/8</option>
            <option value="12">1/12</option>
            <option value="16">1/16</option>
            <option value="24">1/24</option>
            <option value="32">1/32</option>
            <option value="48">1/48</option>
            <option value="64">1/64</option>
          </select>
        </HoverTip>

        {/* Vertical Zoom */}
        <div className="flex items-center bg-zinc-900 border border-dark-border rounded-lg px-1 py-0.5 gap-0.5">
          <HoverTip label="Alejar zoom vertical">
            <button
              onClick={() => setZoomY(zoomY - 0.2)}
              aria-label="Zoom Out Vertical"
              className="p-1 hover:bg-zinc-800 rounded text-dark-muted hover:text-dark-text cursor-pointer"
            >
              <ZoomOut size={13} />
            </button>
          </HoverTip>
          <span className="text-[10px] font-mono text-dark-muted w-8 text-center">Y:{zoomY.toFixed(1)}</span>
          <HoverTip label="Acercar zoom vertical" align="right">
            <button
              onClick={() => setZoomY(zoomY + 0.2)}
              aria-label="Zoom In Vertical"
              className="p-1 hover:bg-zinc-800 rounded text-dark-muted hover:text-dark-text cursor-pointer"
            >
              <ZoomIn size={13} />
            </button>
          </HoverTip>
        </div>
      </div>
    </div>
  );
};
