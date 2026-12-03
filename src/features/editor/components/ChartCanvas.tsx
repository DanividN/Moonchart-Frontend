import React, { useRef, useEffect, useState } from 'react';
import Swal from 'sweetalert2';
import { Note, useChartStore } from '../../../store/useChartStore';
import { audioEngine } from '../../../core/audio/audioEngine';
import type { WaveformEnvelope } from '../../../core/audio/waveform';
import {
  calculateTrackStats,
  ClipboardNote,
  copyNotesSelection,
  findNoteAtCanvasPoint,
  isNoteInsideStarPower,
  mirrorSelectedNotes,
  moveSelectedNotesSafely,
  pasteNotesAtTick,
  quantizeSelectedNotes,
  shiftSelectedLanes,
} from '../../../core/chartHelpers';
import {
  getCrossedBeatsInInterval,
  getGridLinesInRange,
  getMeasureMarkersUpTo,
  secondsToTick,
  tickToSeconds,
} from '../../../core/utils/timeUtils';

export const ChartCanvas: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pendingHistorySnapshotRef = useRef<Note[] | null>(null);
  const liveTickRef = useRef<number>(useChartStore.getState().currentTick);
  const minimapCacheRef = useRef<{
    key: string;
    canvas: HTMLCanvasElement;
    songEndTick: number;
  } | null>(null);
  const [waveformEnvelope, setWaveformEnvelope] = useState<WaveformEnvelope | null>(
    () => audioEngine.getWaveformEnvelope()
  );

  useEffect(() => {
    setWaveformEnvelope(audioEngine.getWaveformEnvelope());
    return audioEngine.onWaveformReady(setWaveformEnvelope);
  }, []);
  
  // Connect Zustand Store states
  const {
    notes,
    bpms,
    timeSignatures,
    sections,
    isPlaying,
    isPlaytestMode,
    currentTick,
    ticksPerBeat,
    zoomX,
    zoomY,
    quantization,
    selectedTool,
    activeInstrument,
    activeDifficulty,
    snapToGrid,
    aiSuggestions,
    addNote,
    removeNote,
    setCurrentTick,
    setZoomX,
    setZoomY,
    setSelectedTool,
    togglePlay,
    togglePlaytestMode,
    undo,
    redo,
    updateNoteDuration,
    pushHistory,
    commitHistorySnapshot,
    activeNoteType,
    updateNoteLyric,
  } = useChartStore();

  const [draggedNoteId, setDraggedNoteId] = useState<string | null>(null);
  const [hoveredNoteId, setHoveredNoteId] = useState<string | null>(null);

  // Multi-Selection State Variables
  const [selectedNoteIds, setSelectedNoteIds] = useState<Set<string>>(new Set());
  const [clipboardNotes, setClipboardNotes] = useState<ClipboardNote[]>([]);
  const [selectionBox, setSelectionBox] = useState<{ startX: number; startY: number; endX: number; endY: number } | null>(null);
  const [isSelecting, setIsSelecting] = useState(false);
  const [isDraggingSelected, setIsDraggingSelected] = useState(false);
  const [dragStartTick, setDragStartTick] = useState<number | null>(null);
  const [dragStartLane, setDragStartLane] = useState<number | null>(null);
  const [originalPositions, setOriginalPositions] = useState<Map<string, { tick: number; lane: number }>>(new Map());

  const [hoveredPhraseId, setHoveredPhraseId] = useState<string | null>(null);
  const [hoveredPhraseEdge, setHoveredPhraseEdge] = useState<'top' | 'bottom' | null>(null);
  const [isHoveringBPM, setIsHoveringBPM] = useState(false);
  const [draggedPhraseId, setDraggedPhraseId] = useState<string | null>(null);
  const [draggedPhraseEdge, setDraggedPhraseEdge] = useState<'top' | 'bottom' | null>(null);
  const [isDraggingMinimap, setIsDraggingMinimap] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState<string>('');

  const [hoveredLane, setHoveredLane] = useState<number | null>(null);
  const [hoveredTick, setHoveredTick] = useState<number | null>(null);

  const [isDraggingOffset, setIsDraggingOffset] = useState(false);
  const [dragOffsetStartY, setDragOffsetStartY] = useState<number | null>(null);
  const [dragOffsetStartValue, setDragOffsetStartValue] = useState<number>(0);
  const [isHoveringOffsetHandle, setIsHoveringOffsetHandle] = useState(false);

  const playtestRef = useRef<{
    hitIds: Set<string>;
    missedIds: Set<string>;
    flashByLane: Map<number, { color: string; untilMs: number }>;
    score: number;
    combo: number;
    maxCombo: number;
    hits: number;
    misses: number;
    judgment: string;
  }>({
    hitIds: new Set(),
    missedIds: new Set(),
    flashByLane: new Map(),
    score: 0,
    combo: 0,
    maxCombo: 0,
    hits: 0,
    misses: 0,
    judgment: 'LISTO (A S J K L)',
  });
  const [playtestHud, setPlaytestHud] = useState({
    score: 0,
    combo: 0,
    maxCombo: 0,
    hits: 0,
    misses: 0,
    judgment: 'LISTO (A S J K L)',
  });

  useEffect(() => {
    playtestRef.current = {
      hitIds: new Set(),
      missedIds: new Set(),
      flashByLane: new Map(),
      score: 0,
      combo: 0,
      maxCombo: 0,
      hits: 0,
      misses: 0,
      judgment: 'LISTO (A S J K L)',
    };
    setPlaytestHud({
      score: 0,
      combo: 0,
      maxCombo: 0,
      hits: 0,
      misses: 0,
      judgment: 'LISTO (A S J K L)',
    });
  }, [isPlaytestMode, activeInstrument, activeDifficulty]);

  // Configuration Constants
  const LANE_COUNT = activeInstrument === 'drums' ? 5 : 5; // standard 5-fret/lane layout
  const LANE_WIDTH = 55 * zoomX; 

  // Mapping Helpers
  // We scroll vertically: 0 tick is at the bottom, higher ticks are at the top (like Moonscraper/Guitar Hero editors)
  const getCanvasX = (lane: number, width: number) => {
    const totalHighwayWidth = LANE_COUNT * LANE_WIDTH;
    const startX = (width - totalHighwayWidth) / 2;
    return startX + lane * LANE_WIDTH;
  };

  const tickToY = (tick: number, height: number) => {
    // Current playhead is positioned at 20% of the screen height from the bottom
    const playheadY = height * 0.8;
    const ticksDiff = tick - currentTick;
    // 1 tick = zoomY pixels
    return playheadY - (ticksDiff * zoomY);
  };

  const yToTick = (y: number, height: number) => {
    const playheadY = height * 0.8;
    const yDiff = playheadY - y;
    const unquantizedTick = currentTick + (yDiff / zoomY);
    
    if (!snapToGrid) return Math.max(0, Math.floor(unquantizedTick));

    // Snap to nearest quantization interval
    const ticksPerInterval = ticksPerBeat / (quantization / 4);
    return Math.max(0, Math.round(unquantizedTick / ticksPerInterval) * ticksPerInterval);
  };

  const getLaneFromX = (x: number, width: number) => {
    const totalHighwayWidth = LANE_COUNT * LANE_WIDTH;
    const startX = (width - totalHighwayWidth) / 2;
    const relativeX = x - startX;
    
    if (relativeX < 0 || relativeX > totalHighwayWidth) return null;
    const lane = Math.floor(relativeX / LANE_WIDTH);
    return Math.min(LANE_COUNT - 1, Math.max(0, lane));
  };

  // Color mappings
  const LANE_COLORS = [
    '#10b981', // Green
    '#f43f5e', // Red
    '#fbbf24', // Yellow
    '#3b82f6', // Blue
    '#f97316', // Orange
  ];

  const LANE_COLORS_DARK = [
    'rgba(16, 185, 129, 0.15)',
    'rgba(244, 63, 94, 0.15)',
    'rgba(251, 191, 36, 0.15)',
    'rgba(59, 130, 246, 0.15)',
    'rgba(249, 115, 22, 0.15)',
  ];

  // Precompute track notes and Star Power membership once per edit (O(1) per frame during playback)
  const visibleNotes = React.useMemo(
    () => notes.filter((n) => n.difficulty === activeDifficulty && n.instrument === activeInstrument),
    [notes, activeDifficulty, activeInstrument]
  );

  const starPowerNoteIds = React.useMemo(() => {
    const ids = new Set<string>();
    const spPhrases = visibleNotes.filter((n) => n.type === 'star_power' && n.duration > 0);
    if (spPhrases.length === 0) return ids;
    for (const note of visibleNotes) {
      if (isNoteInsideStarPower(note, spPhrases)) {
        ids.add(note.id);
      }
    }
    return ids;
  }, [visibleNotes]);

  const trackStats = React.useMemo(
    () => calculateTrackStats(visibleNotes, bpms, ticksPerBeat),
    [visibleNotes, bpms, ticksPerBeat]
  );

  const vocalPhraseGroups = React.useMemo(() => {
    const vocalNotes = notes
      .filter((n) => n.instrument === 'vocals' && n.difficulty === activeDifficulty)
      .sort((a, b) => a.tick - b.tick);
    const groups: Note[][] = [];
    let current: Note[] = [];
    for (let i = 0; i < vocalNotes.length; i++) {
      const wn = vocalNotes[i];
      const prev = i > 0 ? vocalNotes[i - 1] : null;
      const startNew =
        wn.phraseStart ||
        current.length === 0 ||
        (wn.phraseStart === undefined && ((prev && wn.tick - prev.tick > 768) || current.length >= 8));
      if (startNew && current.length > 0) {
        groups.push(current);
        current = [];
      }
      current.push(wn);
      if (wn.phraseEnd) {
        groups.push(current);
        current = [];
      }
    }
    if (current.length > 0) {
      groups.push(current);
    }
    return groups;
  }, [notes, activeDifficulty]);

  useEffect(() => {
    setSelectedNoteIds(new Set());
    setSelectionBox(null);
    setEditingNoteId(null);
  }, [activeDifficulty, activeInstrument]);

  useEffect(() => {
    if (!isPlaying) {
      liveTickRef.current = currentTick;
    }
  }, [currentTick, isPlaying]);

  // Draw & Playback Loop (locked cleanly to display VSync via requestAnimationFrame)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationId: number;
    let lastFrameTime = performance.now();
    let lastStoreSyncTime = lastFrameTime;
    let prevCueTick = liveTickRef.current;
    const hasAudioOnStart = isPlaying && audioEngine.getDuration() > 0;

    const render = (now: number) => {
      // Advance playhead smoothly at display refresh rate using sub-millisecond Web Audio clock
      if (isPlaying) {
        const dtSec = Math.min(0.1, Math.max(0, (now - lastFrameTime) / 1000));
        lastFrameTime = now;

        const stateNow = useChartStore.getState();
        const activeBpms = stateNow.bpms;
        const activeTpb = stateNow.ticksPerBeat;
        const speed = stateNow.playbackSpeed || 1.0;
        const audioOffset = stateNow.metadata.offset || 0;

        let nextTick: number;
        if (hasAudioOnStart) {
          const chartTimeNow = tickToSeconds(liveTickRef.current, activeBpms, activeTpb) + dtSec * speed;
          if (chartTimeNow < audioOffset) {
            if (audioEngine.getIsPlaying()) {
              audioEngine.pause();
            }
            nextTick = secondsToTick(chartTimeNow, activeBpms, activeTpb);
          } else {
            if (!audioEngine.getIsPlaying()) {
              audioEngine.seek(chartTimeNow - audioOffset);
              audioEngine.play();
            }
            nextTick = secondsToTick(audioEngine.getCurrentTime() + audioOffset, activeBpms, activeTpb);
          }
        } else {
          const nextTimeOffline = tickToSeconds(liveTickRef.current, activeBpms, activeTpb) + dtSec * speed;
          nextTick = secondsToTick(nextTimeOffline, activeBpms, activeTpb);
        }

        liveTickRef.current = nextTick;

        // Fire metronome & note clap cues without waiting on React state updates
        if (nextTick > prevCueTick) {
          if (stateNow.metronomeEnabled) {
            const crossedBeats = getCrossedBeatsInInterval(
              prevCueTick,
              nextTick,
              activeTpb,
              stateNow.timeSignatures
            );
            for (const beat of crossedBeats) {
              audioEngine.playMetronomeTick(beat.isDownbeat);
            }
          }
          if (stateNow.clapEnabled) {
            const crossedPlayableNote = visibleNotes.some(
              (n) => n.type !== 'star_power' && n.type !== 'solo' && n.tick > prevCueTick && n.tick <= nextTick
            );
            if (crossedPlayableNote) {
              audioEngine.playNoteClap();
            }
          }
        }
        prevCueTick = nextTick;

        // Throttle React store updates (~10 Hz) so header/badges stay fresh without hurting 60/120fps scrolling
        if (now - lastStoreSyncTime >= 100) {
          lastStoreSyncTime = now;
          setCurrentTick(Math.round(nextTick));
        }
      }

      const renderTick = isPlaying ? liveTickRef.current : useChartStore.getState().currentTick;

      const targetWidth = canvas.parentElement?.clientWidth || 800;
      const targetHeight = canvas.parentElement?.clientHeight || 600;
      if (canvas.width !== targetWidth) canvas.width = targetWidth;
      if (canvas.height !== targetHeight) canvas.height = targetHeight;
      const width = canvas.width;
      const height = canvas.height;

      const playheadY = height * 0.8;
      const renderTickToY = (tick: number) => playheadY - (tick - renderTick) * zoomY;

      // 1. Clear background
      ctx.fillStyle = '#09090b'; // zinc-950
      ctx.fillRect(0, 0, width, height);

      const totalHighwayWidth = LANE_COUNT * LANE_WIDTH;
      const startX = (width - totalHighwayWidth) / 2;

      // 2. Draw Side Board Borders (Moonscraper highway style)
      ctx.strokeStyle = '#27272a'; // zinc-800
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(startX, 0);
      ctx.lineTo(startX, height);
      ctx.moveTo(startX + totalHighwayWidth, 0);
      ctx.lineTo(startX + totalHighwayWidth, height);
      ctx.stroke();

      // 3. Draw Lanes backgrounds
      if (activeInstrument === 'vocals') {
        const grad = ctx.createLinearGradient(startX, 0, startX + totalHighwayWidth, 0);
        grad.addColorStop(0, 'rgba(6, 182, 212, 0.08)');
        grad.addColorStop(1, 'rgba(99, 102, 241, 0.08)');
        ctx.fillStyle = grad;
        ctx.fillRect(startX, 0, totalHighwayWidth, height);
        
        ctx.fillStyle = 'rgba(6, 182, 212, 0.25)';
        ctx.font = 'bold 12px "JetBrains Mono", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('🎤 PISTA DE LÍRICA VOCAL 🎤', startX + totalHighwayWidth / 2, 40);
      } else {
        for (let i = 0; i < LANE_COUNT; i++) {
          ctx.fillStyle = LANE_COLORS_DARK[i];
          ctx.fillRect(startX + i * LANE_WIDTH, 0, LANE_WIDTH, height);
          
          // Lane separating lines
          if (i > 0) {
            ctx.strokeStyle = 'rgba(39, 39, 42, 0.4)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(startX + i * LANE_WIDTH, 0);
            ctx.lineTo(startX + i * LANE_WIDTH, height);
            ctx.stroke();
          }
        }
      }

      // Add BPM alternating background tint
      bpms.forEach((bpmChange, idx) => {
        const nextTickBpm = idx < bpms.length - 1 ? bpms[idx+1].tick : Math.max(renderTick + 192000, bpmChange.tick + 192000);
        const yStart = renderTickToY(bpmChange.tick);
        const yEnd = renderTickToY(nextTickBpm);
        
        const topY = Math.min(yStart, yEnd);
        const bottomY = Math.max(yStart, yEnd);

        if (bottomY >= 0 && topY <= height) {
          if (idx % 2 === 1) {
             ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
             ctx.fillRect(startX, Math.max(0, topY), totalHighwayWidth, Math.min(height, bottomY) - Math.max(0, topY));
          }
        }
      });

      // 4. Draw Beat & Measure Grid Lines (Dynamic frustum, supporting variable time signatures)
      const visibleBottomTick = Math.max(0, renderTick + (playheadY - height) / zoomY);
      const visibleTopTick = Math.max(0, renderTick + playheadY / zoomY);
      const startVisibleTick = Math.max(0, visibleBottomTick - 100);
      const endVisibleTick = visibleTopTick + 100;

      const gridLines = getGridLinesInRange({
        startTick: startVisibleTick,
        endTick: endVisibleTick,
        ticksPerBeat,
        quantization,
        timeSignatures,
      });

      for (const line of gridLines) {
        const y = renderTickToY(line.tick);
        if (y < 0 || y > height) continue;

        if (line.isMeasure) {
          ctx.strokeStyle = 'rgba(244, 244, 245, 0.42)'; // zinc-100
          ctx.lineWidth = 2;
          ctx.fillStyle = 'rgba(244, 244, 245, 0.35)';
          ctx.font = '10px JetBrains Mono';
          ctx.textAlign = 'left';
          ctx.fillText(`M ${line.measureNumber}`, startX - 38, y + 4);
        } else if (line.isBeat) {
          ctx.strokeStyle = 'rgba(113, 113, 122, 0.32)'; // zinc-500
          ctx.lineWidth = 1.5;
        } else {
          ctx.strokeStyle = 'rgba(63, 63, 70, 0.15)'; // zinc-700
          ctx.lineWidth = 1;
        }

        ctx.beginPath();
        ctx.moveTo(startX, y);
        ctx.lineTo(startX + totalHighwayWidth, y);
        ctx.stroke();
      }

      // 4b. Draw BPM & Time Signature Markers
      const bpmLabelTicks = new Set(bpms.map((b) => b.tick));
      ctx.fillStyle = 'rgba(16, 185, 129, 0.85)'; // Green text
      ctx.font = 'bold 10px Inter';
      ctx.textAlign = 'left';
      bpms.forEach(bpmChange => {
        const y = renderTickToY(bpmChange.tick);
        if (y < -20 || y > height + 20) return;

        ctx.fillText(`${bpmChange.bpm} BPM`, startX + totalHighwayWidth + 10, y + 4);

        ctx.strokeStyle = 'rgba(16, 185, 129, 0.6)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(startX, y);
        ctx.lineTo(startX + totalHighwayWidth + 8, y);
        ctx.stroke();
      });

      ctx.fillStyle = 'rgba(34, 211, 238, 0.9)'; // Cyan text for Compas
      ctx.font = 'bold 10px JetBrains Mono';
      ctx.textAlign = 'left';
      timeSignatures.forEach((tsChange) => {
        const y = renderTickToY(tsChange.tick);
        if (y < -20 || y > height + 20) return;
        const labelOffsetX = bpmLabelTicks.has(tsChange.tick) ? 68 : 10;

        ctx.fillText(`${tsChange.numerator}/${tsChange.denominator}`, startX + totalHighwayWidth + labelOffsetX, y + 4);

        ctx.strokeStyle = 'rgba(34, 211, 238, 0.55)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(startX, y);
        ctx.lineTo(startX + totalHighwayWidth + 8, y);
        ctx.stroke();
        ctx.setLineDash([]);
      });

      // 4c. Draw Song Section Markers ([Events] section)
      sections.forEach((sec) => {
        const y = renderTickToY(sec.tick);
        if (y < -20 || y > height + 20) return;

        ctx.save();
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.78)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(startX, y);
        ctx.lineTo(startX + totalHighwayWidth, y);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.font = 'bold 10px Inter';
        const tagW = Math.min(totalHighwayWidth - 12, ctx.measureText(sec.name).width + 14);
        ctx.fillStyle = 'rgba(245, 158, 11, 0.92)';
        ctx.beginPath();
        ctx.roundRect(startX + 4, y - 16, tagW, 14, 4);
        ctx.fill();
        ctx.fillStyle = '#09090b';
        ctx.textAlign = 'left';
        ctx.fillText(sec.name, startX + 10, y - 6);
        ctx.restore();
      });

      // 5. Render real audio waveform envelope (or subtle center reference line when idle)
      const audioOffset = useChartStore.getState().metadata.offset || 0;
      ctx.strokeStyle = waveformEnvelope ? 'rgba(59, 130, 246, 0.28)' : 'rgba(59, 130, 246, 0.08)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (waveformEnvelope) {
        const maxAmplitude = totalHighwayWidth * 0.42;

        for (let y = 0; y < height; y += 4) {
          const rawTick = renderTick + (playheadY - y) / zoomY;
          if (rawTick < 0) continue;
          const timeSecs = tickToSeconds(rawTick, bpms, ticksPerBeat) - audioOffset;
          const bin = Math.floor(timeSecs * waveformEnvelope.binsPerSecond);
          if (bin < 0 || bin >= waveformEnvelope.peaks.length) continue;

          const amplitude = Math.max(1.5, waveformEnvelope.peaks[bin] * maxAmplitude);
          ctx.moveTo(width / 2 - amplitude, y);
          ctx.lineTo(width / 2 + amplitude, y);
        }
      } else {
        ctx.moveTo(width / 2, 0);
        ctx.lineTo(width / 2, height);
      }
      ctx.stroke();

      // 5b. Draw Audio Offset Handle (Zero-line marker)
      const offsetTick = secondsToTick(audioOffset, bpms, ticksPerBeat);
      const offsetY = renderTickToY(offsetTick);
      if (offsetY >= 0 && offsetY <= height) {
        ctx.strokeStyle = isHoveringOffsetHandle || isDraggingOffset ? '#10b981' : 'rgba(16, 185, 129, 0.4)';
        ctx.lineWidth = isHoveringOffsetHandle || isDraggingOffset ? 3 : 2;
        ctx.setLineDash([8, 4]);
        ctx.beginPath();
        ctx.moveTo(startX, offsetY);
        ctx.lineTo(startX + totalHighwayWidth, offsetY);
        ctx.stroke();
        ctx.setLineDash([]);

        // Handle Tab
        const tabW = 200;
        const tabH = 22;
        ctx.fillStyle = isHoveringOffsetHandle || isDraggingOffset ? '#10b981' : 'rgba(16, 185, 129, 0.8)';
        ctx.beginPath();
        ctx.roundRect(startX + totalHighwayWidth / 2 - tabW / 2, offsetY - tabH / 2, tabW, tabH, 4);
        ctx.fill();

        ctx.fillStyle = '#09090b';
        ctx.font = 'bold 10px Inter';
        ctx.textAlign = 'center';
        ctx.fillText(`↕ INICIO DEL AUDIO (OFFSET: ${audioOffset.toFixed(2)}s)`, startX + totalHighwayWidth / 2, offsetY + 3);
      }

      // 6. Draw AI suggestions as semi-transparent neon circles
      aiSuggestions.forEach((sug) => {
        const y = renderTickToY(sug.tick);
        if (y < -20 || y > height + 20) return;

        const isSpecial = sug.lane === 7 || sug.type === 'kick_pedal';
        const color = sug.lane === 7 ? '#a855f7' : (sug.type === 'kick_pedal' ? '#d946ef' : LANE_COLORS[sug.lane] || '#ffffff');
        const x = isSpecial ? startX + totalHighwayWidth / 2 : getCanvasX(sug.lane, width) + LANE_WIDTH / 2;

        ctx.strokeStyle = color;
        ctx.fillStyle = 'rgba(24, 24, 27, 0.6)';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([4, 2]); // Dashed indicator for suggestions
        
        ctx.beginPath();
        if (isSpecial) {
           ctx.roundRect(startX + 4, y - 4, totalHighwayWidth - 8, 8, 3);
        } else {
           ctx.arc(x, y, 16, 0, Math.PI * 2);
        }
        ctx.fill();
        ctx.stroke();
        ctx.setLineDash([]);

        // AI Chip Tag
        ctx.fillStyle = color;
        ctx.font = '8px Inter';
        ctx.textAlign = 'center';
        ctx.fillText(`AI ${(sug.confidence * 100).toFixed(0)}%`, x, y - (isSpecial ? 12 : 22));
      });

      // 7. Render placed MIDI Notes (Frustum Culled)
      // Pass 1: Underlay highlights for special sections (Star Power / Solo)
      visibleNotes.forEach((note) => {
        if (note.duration <= 0) return;
        const y = renderTickToY(note.tick);
        const endY = renderTickToY(note.tick + note.duration);

        if (Math.min(y, endY) > height + 50 || Math.max(y, endY) < -50) return;

        if (note.type === 'star_power') {
          // pulsing white glow
          const pulse = 0.12 + 0.05 * Math.sin(now / 250);
          ctx.fillStyle = `rgba(255, 255, 255, ${pulse})`;
          ctx.fillRect(startX, endY, totalHighwayWidth, y - endY);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(startX, endY, totalHighwayWidth, y - endY);
          
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 10px "JetBrains Mono", sans-serif';
          ctx.textAlign = 'left';
          ctx.fillText('⚡ STAR POWER ⚡', startX + 10, y - 8);
        } else if (note.type === 'solo') {
          // pulsing electric crimson glow
          const pulse = 0.12 + 0.04 * Math.sin(now / 200);
          ctx.fillStyle = `rgba(239, 68, 68, ${pulse})`;
          ctx.fillRect(startX, endY, totalHighwayWidth, y - endY);
          ctx.strokeStyle = '#ef4444';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(startX, endY, totalHighwayWidth, y - endY);
          
          ctx.fillStyle = '#ef4444';
          ctx.font = 'bold 10px "JetBrains Mono", sans-serif';
          ctx.textAlign = 'left';
          ctx.fillText('🔥 SOLO SECTION 🔥', startX + 10, y - 8);
        }
      });

      // Pass 2: Main note rendering (Jewels, sustains, kicks)
      visibleNotes.forEach((note) => {
        const y = renderTickToY(note.tick);
        const endY = renderTickToY(note.tick + note.duration);

        // Skip rendering if fully out of screen
        if (Math.min(y, endY) > height + 50 || Math.max(y, endY) < -50) return;

        const x = getCanvasX(note.lane, width) + LANE_WIDTH / 2;

        // A. SPECIAL: Vocals Lyric Pill
        if (activeInstrument === 'vocals') {
          const vocalX = startX + totalHighwayWidth / 2;
          const lyricVal = note.lyric || 'la';
          
          ctx.font = 'bold 11px "JetBrains Mono", sans-serif';
          const textWidth = ctx.measureText(lyricVal).width;
          const pillW = Math.max(55, textWidth + 24);
          const pillH = 22;

          // Draw a beautiful glowing transparent extension capsule if duration > 0
          if (note.duration > 0) {
            ctx.save();
            ctx.shadowBlur = 15;
            ctx.shadowColor = '#06b6d4';
            
            const tailGrad = ctx.createLinearGradient(vocalX, y, vocalX, endY);
            tailGrad.addColorStop(0, 'rgba(6, 182, 212, 0.35)');
            tailGrad.addColorStop(1, 'rgba(99, 102, 241, 0.05)');
            ctx.fillStyle = tailGrad;

            ctx.strokeStyle = 'rgba(6, 182, 212, 0.8)';
            ctx.lineWidth = 2;
            
            ctx.beginPath();
            ctx.roundRect(vocalX - pillW / 2 + 4, endY, pillW - 8, y - endY, 8);
            ctx.fill();
            ctx.stroke();
            ctx.restore();

            // Draw a subtle connecting glow line in the center
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(vocalX, y - pillH / 2);
            ctx.lineTo(vocalX, endY);
            ctx.stroke();
          }
          
          ctx.shadowBlur = 12;
          ctx.shadowColor = '#06b6d4'; // Cyan glow
          
          // Gradient fill
          const grad = ctx.createLinearGradient(vocalX - pillW / 2, y, vocalX + pillW / 2, y);
          grad.addColorStop(0, '#06b6d4');
          grad.addColorStop(1, '#6366f1');
          ctx.fillStyle = grad;
          
          ctx.beginPath();
          ctx.roundRect(vocalX - pillW / 2, y - pillH / 2, pillW, pillH, 11);
          ctx.fill();
          
          // White border
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.5;
          ctx.shadowBlur = 0;
          ctx.stroke();
          
          // Render lyric text
          ctx.fillStyle = '#ffffff';
          ctx.textAlign = 'center';
          ctx.fillText(lyricVal, vocalX, y + 4);
          
          // Quick hint
          const isHovered = hoveredLane !== null && hoveredTick !== null && Math.abs(note.tick - hoveredTick) < ticksPerBeat / 8;
          if (isHovered && editingNoteId !== note.id) {
            ctx.fillStyle = 'rgba(244, 244, 245, 0.7)';
            ctx.font = '8px Inter';
            ctx.fillText('Doble clic para editar / Arrastrar para alargar', vocalX, y - pillH / 2 - 4);
          }
          return;
        }

        // Open Note (Lane 7) rendering as a wide horizontal purple bar
        if (note.lane === 7) {
          // Draw Sustain tail for Open Note (covering all 5 lanes visually)
          if (note.duration > 0) {
            ctx.save();
            const grad = ctx.createLinearGradient(width / 2, y, width / 2, endY);
            grad.addColorStop(0, 'rgba(168, 85, 247, 0.5)');
            grad.addColorStop(1, 'rgba(168, 85, 247, 0.12)');

            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.roundRect(startX + 4, endY, totalHighwayWidth - 8, y - endY, 4);
            ctx.fill();

            // Subtle glowing borders on both sides of the sustain
            ctx.strokeStyle = 'rgba(168, 85, 247, 0.6)';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(startX + 4, y);
            ctx.lineTo(startX + 4, endY);
            ctx.moveTo(startX + totalHighwayWidth - 4, y);
            ctx.lineTo(startX + totalHighwayWidth - 4, endY);
            ctx.stroke();
            ctx.restore();
          }

          ctx.shadowBlur = 15;
          ctx.shadowColor = '#a855f7'; // Purple glow
          
          ctx.fillStyle = '#a855f7';
          ctx.beginPath();
          ctx.roundRect(startX + 4, y - 4, totalHighwayWidth - 8, 8, 3);
          ctx.fill();
          
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.5;
          ctx.shadowBlur = 0;
          ctx.beginPath();
          ctx.roundRect(startX + 8, y - 2, totalHighwayWidth - 16, 4, 1);
          ctx.stroke();
          return;
        }

        // B. SPECIAL: Drum Kick Pedal rendered as a wide horizontal fuchsia bar
        if (note.type === 'kick_pedal' || (activeInstrument === 'drums' && note.lane === 0)) {
          ctx.shadowBlur = 15;
          ctx.shadowColor = '#d946ef'; // Fuchsia glow
          
          ctx.fillStyle = '#d946ef';
          ctx.beginPath();
          ctx.roundRect(startX + 4, y - 6, totalHighwayWidth - 8, 12, 4);
          ctx.fill();
          
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.5;
          ctx.shadowBlur = 0;
          ctx.beginPath();
          ctx.roundRect(startX + 8, y - 3, totalHighwayWidth - 16, 6, 2);
          ctx.stroke();
          return;
        }

        // B. Draw Sustain tail if duration > 0
        const inStarPower = starPowerNoteIds.has(note.id);
        const noteColor =
          note.type === 'star_power' || inStarPower
            ? '#eab308'
            : note.type === 'solo'
              ? '#ef4444'
              : LANE_COLORS[note.lane];

        if (note.duration > 0) {
          const grad = ctx.createLinearGradient(x, y, x, endY);
          grad.addColorStop(0, noteColor);
          grad.addColorStop(1, 'rgba(24, 24, 27, 0.1)');

          ctx.strokeStyle = grad;
          ctx.lineWidth = 14;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x, endY);
          ctx.stroke();
        }

        // C. Draw Premium glossy note jewel (vector halo avoids expensive per-note shadowBlur)
        const isHoveredOrDragged = note.id === hoveredNoteId;
        const isSelected = selectedNoteIds.has(note.id);
        if (isSelected || isHoveredOrDragged) {
          ctx.strokeStyle = isSelected ? '#3b82f6' : '#ffffff';
          ctx.lineWidth = isSelected ? 4 : 3;
          ctx.beginPath();
          ctx.arc(x, y, 19, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Subtle fast outer halo ring
        ctx.fillStyle = noteColor;
        ctx.globalAlpha = 0.22;
        ctx.beginPath();
        ctx.arc(x, y, 18, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1.0;

        const isProCymbal = activeInstrument === 'drums' && note.type === 'cymbal' && note.lane >= 2 && note.lane <= 4;
        if (isProCymbal) {
          // Pro Drums Cymbal: dome + bronze/white bow rim for instant Cymbal vs Tom contrast
          ctx.fillStyle = noteColor;
          ctx.beginPath();
          ctx.ellipse(x, y, 18, 12, 0, 0, Math.PI * 2);
          ctx.fill();

          ctx.strokeStyle = '#fde68a';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.ellipse(x, y, 14, 9, 0, Math.PI * 1.05, Math.PI * 1.95);
          ctx.stroke();

          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(x, y, 6, 0, Math.PI * 2);
          ctx.stroke();

          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(x, y, 2.5, 0, Math.PI * 2);
          ctx.fill();
          return;
        }

        ctx.fillStyle = noteColor;
        ctx.beginPath();
        ctx.arc(x, y, 15, 0, Math.PI * 2);
        ctx.fill();

        // Outer ring
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(x, y, 12, 0, Math.PI * 2);
        ctx.stroke();

        // Inner metallic cap (Hopo notes get white glossy centers, tap notes get flat centers, strums get standard zinc)
        const isHopo = note.type === 'hopo';
        const isTap = note.type === 'tap';
        
        ctx.fillStyle = isHopo ? '#ffffff' : (isTap ? noteColor : '#18181b');
        ctx.beginPath();
        ctx.arc(x, y, 6, 0, Math.PI * 2);
        ctx.fill();
      });

      // 8. Draw Cursor Placement Preview
      if (hoveredLane !== null && hoveredTick !== null && selectedTool === 'pencil') {
        const y = renderTickToY(hoveredTick);
        const x = getCanvasX(hoveredLane, width) + LANE_WIDTH / 2;

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
        ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, 14, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // 9. Draw Synchronized Playhead Line (The hit zone)
      ctx.strokeStyle = '#f43f5e'; // Vibrant Rose
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(startX - 20, playheadY);
      ctx.lineTo(startX + totalHighwayWidth + 20, playheadY);
      ctx.stroke();

      // 9a. Playback Strikeline Hit-Flash Receptors
      if (isPlaying) {
        const hitWindowTicks = Math.max(18, Math.round(ticksPerBeat / 10));
        const activeHits = visibleNotes.filter(
          (n) =>
            n.type !== 'star_power' &&
            n.type !== 'solo' &&
            (Math.abs(n.tick - renderTick) <= hitWindowTicks ||
              (n.duration > 0 && renderTick >= n.tick && renderTick <= n.tick + n.duration))
        );
        for (const hitNote of activeHits) {
          if (hitNote.lane === 7 || hitNote.type === 'kick_pedal' || (activeInstrument === 'drums' && hitNote.lane === 0)) {
            const flashColor = hitNote.lane === 7 ? 'rgba(168, 85, 247, 0.48)' : 'rgba(217, 70, 239, 0.48)';
            ctx.fillStyle = flashColor;
            ctx.fillRect(startX + 4, playheadY - 7, totalHighwayWidth - 8, 14);
          } else if (hitNote.lane >= 0 && hitNote.lane <= 4) {
            const rx = getCanvasX(hitNote.lane, width) + LANE_WIDTH / 2;
            const flashColor = LANE_COLORS[hitNote.lane] || '#ffffff';
            ctx.save();
            ctx.fillStyle = flashColor;
            ctx.globalAlpha = 0.42;
            ctx.beginPath();
            ctx.arc(rx, playheadY, 22, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.globalAlpha = 0.9;
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.arc(rx, playheadY, 15, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
        }
      }

      // 9b2. Playtest Mode Receptors & Missed Note Tracking
      if (isPlaytestMode) {
        const nowMs = performance.now();
        const pt = playtestRef.current;
        const missThresholdTicks = Math.max(48, Math.round(ticksPerBeat * 0.35));

        if (isPlaying) {
          let missAdded = false;
          for (const note of visibleNotes) {
            if (note.type === 'star_power' || note.type === 'solo') continue;
            if (note.tick < renderTick - missThresholdTicks && !pt.hitIds.has(note.id) && !pt.missedIds.has(note.id)) {
              pt.missedIds.add(note.id);
              pt.misses += 1;
              pt.combo = 0;
              pt.judgment = 'MISS';
              missAdded = true;
            }
          }
          if (missAdded) {
            setPlaytestHud({
              score: pt.score,
              combo: pt.combo,
              maxCombo: pt.maxCombo,
              hits: pt.hits,
              misses: pt.misses,
              judgment: pt.judgment,
            });
          }
        }

        const keyLabels = ['A', 'S', 'J', 'K', 'L'];
        for (let laneIdx = 0; laneIdx < LANE_COUNT; laneIdx++) {
          const rx = getCanvasX(laneIdx, width) + LANE_WIDTH / 2;
          const flash = pt.flashByLane.get(laneIdx);
          const isFlashing = flash && flash.untilMs > nowMs;

          ctx.save();
          ctx.beginPath();
          ctx.arc(rx, playheadY, isFlashing ? 18 : 14, 0, Math.PI * 2);
          ctx.fillStyle = isFlashing ? flash.color : 'rgba(24, 24, 27, 0.85)';
          ctx.globalAlpha = isFlashing ? 0.6 : 0.9;
          ctx.fill();
          ctx.globalAlpha = 1.0;
          ctx.strokeStyle = LANE_COLORS[laneIdx] || '#ffffff';
          ctx.lineWidth = isFlashing ? 3 : 2;
          ctx.stroke();

          ctx.fillStyle = '#f4f4f5';
          ctx.font = 'bold 10px JetBrains Mono';
          ctx.textAlign = 'center';
          ctx.fillText(keyLabels[laneIdx] || String(laneIdx + 1), rx, playheadY + 3.5);
          ctx.restore();
        }
      }

      // Playhead handle arrows
      ctx.fillStyle = '#f43f5e';
      ctx.beginPath();
      ctx.moveTo(startX - 20, playheadY - 6);
      ctx.lineTo(startX - 10, playheadY);
      ctx.lineTo(startX - 20, playheadY + 6);
      ctx.fill();

      // 9b. Render Drag Selection Box
      if (selectionBox) {
        ctx.fillStyle = 'rgba(59, 130, 246, 0.12)';
        ctx.strokeStyle = '#3b82f6';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 3]);
        
        const boxX = Math.min(selectionBox.startX, selectionBox.endX);
        const boxY = Math.min(selectionBox.startY, selectionBox.endY);
        const boxW = Math.abs(selectionBox.startX - selectionBox.endX);
        const boxH = Math.abs(selectionBox.startY - selectionBox.endY);
        
        ctx.fillRect(boxX, boxY, boxW, boxH);
        ctx.strokeRect(boxX, boxY, boxW, boxH);
        ctx.setLineDash([]);
      }

      // FPS tracking or Time signature legend
      const timeInSecs = tickToSeconds(renderTick, bpms, ticksPerBeat);
      ctx.fillStyle = 'rgba(244, 244, 245, 0.5)';
      ctx.font = '11px JetBrains Mono';
      ctx.textAlign = 'right';
      ctx.fillText(`TIME: ${timeInSecs.toFixed(2)}s | TICK: ${Math.floor(renderTick)}`, width - 100, height - 20);

      // 9c. Live Karaoke Lyrics Overlay (visible in vocals track or when playing vocal phrases)
      if (vocalPhraseGroups.length > 0 && (activeInstrument === 'vocals' || isPlaying)) {
        const activeIdx = vocalPhraseGroups.findIndex((grp) => {
          const gStart = grp[0].tick - ticksPerBeat;
          const lastW = grp[grp.length - 1];
          const gEnd = lastW.tick + Math.max(96, lastW.duration) + ticksPerBeat;
          return renderTick >= gStart && renderTick <= gEnd;
        });
        const displayIdx =
          activeIdx !== -1
            ? activeIdx
            : vocalPhraseGroups.findIndex((grp) => grp[0].tick > renderTick && grp[0].tick - renderTick <= ticksPerBeat * 8);

        if (displayIdx !== -1) {
          const phrase = vocalPhraseGroups[displayIdx];
          const nextPhrase = vocalPhraseGroups[displayIdx + 1];
          const lineText = phrase.map((w) => w.lyric || 'la').join(' ');
          ctx.save();
          ctx.font = 'bold 14px Inter';
          const textW = Math.min(totalHighwayWidth + 140, Math.max(240, ctx.measureText(lineText).width + 48));
          const boxH = nextPhrase ? 48 : 32;
          const boxX = (width - textW) / 2;
          const boxY = Math.max(46, playheadY - 62);

          ctx.fillStyle = 'rgba(9, 9, 11, 0.84)';
          ctx.strokeStyle = 'rgba(6, 182, 212, 0.45)';
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.roundRect(boxX, boxY, textW, boxH, 10);
          ctx.fill();
          ctx.stroke();

          // Render phrase words with word-by-word highlight synced to renderTick
          const wordWidths = phrase.map((w) => ctx.measureText(`${w.lyric || 'la'} `).width);
          const totalLineW = wordWidths.reduce((acc, w) => acc + w, 0);
          let cursorX = width / 2 - totalLineW / 2;
          ctx.textAlign = 'left';
          phrase.forEach((w, wIdx) => {
            const wordText = `${w.lyric || 'la'} `;
            const wordEnd = w.tick + Math.max(48, w.duration);
            const isSung = renderTick >= w.tick && renderTick <= wordEnd;
            const isPast = renderTick > wordEnd;
            ctx.fillStyle = isSung ? '#fde047' : isPast ? '#22d3ee' : '#e4e4e7';
            ctx.fillText(wordText, cursorX, boxY + 20);
            cursorX += wordWidths[wIdx];
          });

          if (nextPhrase) {
            ctx.font = '11px Inter';
            ctx.textAlign = 'center';
            ctx.fillStyle = 'rgba(161, 161, 170, 0.72)';
            ctx.fillText(nextPhrase.map((w) => w.lyric || 'la').join(' '), width / 2, boxY + 39);
          }
          ctx.restore();
        }
      }

      // 10. Draw VS Code style high-tech minimap (static notes cached offscreen)
      const duration = audioEngine.getDuration() || 180;
      const maxNoteTick = visibleNotes.length > 0 ? visibleNotes[visibleNotes.length - 1].tick : 0;
      const songEndTick = Math.max(
        secondsToTick(duration, bpms, ticksPerBeat),
        maxNoteTick > 0 ? maxNoteTick + 1920 : 19200
      );

      const minimapX = width - 85;
      const minimapWidth = 70;
      const minimapY = 20;
      const minimapHeight = height - 60; // leave some space at the bottom
      const measureOffsetX = 36;
      const tsSignatureKey = timeSignatures.map((t) => `${t.tick}:${t.numerator}/${t.denominator}`).join(',');
      const cacheKey = `${height}-${songEndTick}-${ticksPerBeat}-${visibleNotes.length}-${bpms.length}-${tsSignatureKey}-${activeInstrument}-${activeDifficulty}`;

      if (!minimapCacheRef.current || minimapCacheRef.current.key !== cacheKey) {
        const offCanvas = minimapCacheRef.current?.canvas || document.createElement('canvas');
        offCanvas.width = minimapWidth + measureOffsetX + 4;
        offCanvas.height = minimapHeight + 12;
        const mCtx = offCanvas.getContext('2d');
        if (mCtx) {
          mCtx.clearRect(0, 0, offCanvas.width, offCanvas.height);
          const localX = measureOffsetX;
          const localY = 6;

          mCtx.fillStyle = 'rgba(9, 9, 11, 0.85)';
          mCtx.strokeStyle = 'rgba(63, 63, 70, 0.4)';
          mCtx.lineWidth = 1;
          mCtx.beginPath();
          mCtx.roundRect(localX, localY, minimapWidth, minimapHeight, 6);
          mCtx.fill();
          mCtx.stroke();

          // Render Star Power and Solo sections inside minimap as colored zones
          visibleNotes.forEach((note) => {
            if (note.duration > 0 && (note.type === 'star_power' || note.type === 'solo')) {
              const yStart = localY + minimapHeight - (note.tick / songEndTick) * minimapHeight;
              const yEnd = localY + minimapHeight - ((note.tick + note.duration) / songEndTick) * minimapHeight;
              mCtx.fillStyle = note.type === 'star_power' ? 'rgba(234, 179, 8, 0.25)' : 'rgba(239, 68, 68, 0.25)';
              mCtx.fillRect(localX + 1, yEnd, minimapWidth - 2, Math.max(3, yStart - yEnd));
            }
          });

          // Render mini notes in minimap (O(1) StarPower color lookup)
          visibleNotes.forEach((note) => {
            const noteMinimapY = localY + minimapHeight - (note.tick / songEndTick) * minimapHeight;
            const laneNorm = note.lane === 7 ? 0 : note.lane;
            const noteMinimapX = localX + 6 + (laneNorm / 5) * (minimapWidth - 16);
            const inSp = starPowerNoteIds.has(note.id);
            mCtx.fillStyle = inSp
              ? '#ffffff'
              : note.type === 'star_power'
                ? '#ffffff'
                : note.type === 'solo'
                  ? '#ef4444'
                  : LANE_COLORS[laneNorm] || '#ffffff';
            mCtx.fillRect(noteMinimapX, noteMinimapY - 1, 8, 2);
          });

          // Render BPM & Time Signature markers in minimap
          bpms.forEach((bpmChange) => {
            const y = localY + minimapHeight - (bpmChange.tick / songEndTick) * minimapHeight;
            if (y >= localY && y <= localY + minimapHeight) {
              mCtx.strokeStyle = 'rgba(16, 185, 129, 0.8)';
              mCtx.lineWidth = 1;
              mCtx.beginPath();
              mCtx.moveTo(localX, y);
              mCtx.lineTo(localX + minimapWidth, y);
              mCtx.stroke();
            }
          });

          timeSignatures.forEach((tsChange) => {
            const y = localY + minimapHeight - (tsChange.tick / songEndTick) * minimapHeight;
            if (y >= localY && y <= localY + minimapHeight) {
              mCtx.strokeStyle = 'rgba(34, 211, 238, 0.8)';
              mCtx.lineWidth = 1;
              mCtx.beginPath();
              mCtx.moveTo(localX, y);
              mCtx.lineTo(localX + minimapWidth, y);
              mCtx.stroke();
            }
          });

          // Measure ticks indicators along minimap (every 10 measures, respecting time signatures)
          mCtx.fillStyle = 'rgba(244, 244, 245, 0.3)';
          mCtx.font = '7px "JetBrains Mono"';
          mCtx.textAlign = 'right';
          const measureMarkers = getMeasureMarkersUpTo(songEndTick, ticksPerBeat, timeSignatures, 10);
          for (const marker of measureMarkers) {
            const mY = localY + minimapHeight - (marker.tick / songEndTick) * minimapHeight;
            if (mY >= localY && mY <= localY + minimapHeight) {
              mCtx.fillText(`M${marker.measureNumber}`, localX - 4, mY + 2.5);
              mCtx.strokeStyle = 'rgba(113, 113, 122, 0.2)';
              mCtx.beginPath();
              mCtx.moveTo(localX, mY);
              mCtx.lineTo(localX + 6, mY);
              mCtx.stroke();
            }
          }
        }
        minimapCacheRef.current = { key: cacheKey, canvas: offCanvas, songEndTick };
      }

      ctx.drawImage(minimapCacheRef.current.canvas, minimapX - measureOffsetX, minimapY - 6);

      // Draw dynamic Viewport Box (currently visible tick range)
      const vY1 = Math.min(minimapY + minimapHeight, Math.max(minimapY, minimapY + minimapHeight - (visibleBottomTick / songEndTick) * minimapHeight));
      const vY2 = Math.min(minimapY + minimapHeight, Math.max(minimapY, minimapY + minimapHeight - (visibleTopTick / songEndTick) * minimapHeight));

      const boxTop = Math.min(vY1, vY2);
      const boxBottom = Math.max(vY1, vY2);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(minimapX, boxTop, minimapWidth, Math.max(6, boxBottom - boxTop), 4);
      ctx.fill();
      ctx.stroke();

      animationId = requestAnimationFrame(render);
    };

    animationId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animationId);
    };
  }, [visibleNotes, starPowerNoteIds, vocalPhraseGroups, bpms, timeSignatures, sections, ticksPerBeat, waveformEnvelope, isPlaying, isPlaytestMode, zoomX, zoomY, quantization, hoveredLane, hoveredTick, selectedTool, activeInstrument, activeDifficulty, aiSuggestions, hoveredNoteId, selectedNoteIds, selectionBox, isHoveringOffsetHandle, isDraggingOffset]);

  const handleCopySelection = React.useCallback(() => {
    const copied = copyNotesSelection(notes, selectedNoteIds);
    if (copied.length > 0) {
      setClipboardNotes(copied);
    }
    return copied;
  }, [notes, selectedNoteIds]);

  const handlePasteAt = React.useCallback(
    (targetTick: number) => {
      if (clipboardNotes.length === 0) return;
      pushHistory();
      const { nextNotes, pastedIds } = pasteNotesAtTick({
        clipboard: clipboardNotes,
        targetTick,
        existingNotes: useChartStore.getState().notes,
        activeInstrument,
        activeDifficulty,
      });
      useChartStore.setState({ notes: nextNotes, hasUnsavedChanges: true });
      setSelectedNoteIds(new Set(pastedIds));
    },
    [clipboardNotes, pushHistory, activeInstrument, activeDifficulty]
  );

  const handleQuantizeSelection = React.useCallback(() => {
    if (selectedNoteIds.size === 0) return;
    const stepTicks = Math.max(12, Math.round(ticksPerBeat / (quantization / 4)));
    pushHistory();
    const quantized = quantizeSelectedNotes(useChartStore.getState().notes, selectedNoteIds, stepTicks);
    useChartStore.setState({ notes: quantized, hasUnsavedChanges: true });
  }, [selectedNoteIds, ticksPerBeat, quantization, pushHistory]);

  const handleMirrorSelection = React.useCallback(() => {
    if (selectedNoteIds.size === 0) return;
    pushHistory();
    const mirrored = mirrorSelectedNotes(useChartStore.getState().notes, selectedNoteIds);
    useChartStore.setState({ notes: mirrored, hasUnsavedChanges: true });
  }, [selectedNoteIds, pushHistory]);

  const handleShiftSelectionLanes = React.useCallback(
    (delta: number) => {
      if (selectedNoteIds.size === 0) return;
      pushHistory();
      const shifted = shiftSelectedLanes(useChartStore.getState().notes, selectedNoteIds, delta);
      useChartStore.setState({ notes: shifted, hasUnsavedChanges: true });
    },
    [selectedNoteIds, pushHistory]
  );

  // Selection & Editor Key Shortcut Handlers
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Avoid hotkeys if typing in a text input (like lyric editing)
      if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA' || document.activeElement?.tagName === 'SELECT') {
        return;
      }

      const keyLower = e.key.toLowerCase();

      // Playtest mode fret & open/kick input handling while playing
      if (isPlaytestMode && isPlaying && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const keyLaneMap: Record<string, number> = {
          a: 0,
          '1': 0,
          s: 1,
          '2': 1,
          j: 2,
          '3': 2,
          k: 3,
          '4': 3,
          l: 4,
          '5': 4,
          f: activeInstrument === 'drums' ? 0 : 7,
          enter: activeInstrument === 'drums' ? 0 : 7,
        };
        if (keyLower in keyLaneMap && !e.repeat) {
          e.preventDefault();
          const targetLane = keyLaneMap[keyLower];
          const pt = playtestRef.current;
          const nowTick = liveTickRef.current;
          const hitWindowTicks = Math.max(48, Math.round(ticksPerBeat * 0.35));

          const candidates = visibleNotes
            .filter(
              (n) =>
                n.type !== 'star_power' &&
                n.type !== 'solo' &&
                n.lane === targetLane &&
                !pt.hitIds.has(n.id) &&
                !pt.missedIds.has(n.id) &&
                Math.abs(n.tick - nowTick) <= hitWindowTicks
            )
            .sort((a, b) => Math.abs(a.tick - nowTick) - Math.abs(b.tick - nowTick));

          const displayLane = targetLane === 7 ? 2 : targetLane;
          if (candidates.length > 0) {
            const matched = candidates[0];
            pt.hitIds.add(matched.id);
            pt.hits += 1;
            pt.combo += 1;
            pt.maxCombo = Math.max(pt.maxCombo, pt.combo);
            const mult = Math.min(4, 1 + Math.floor(pt.combo / 10));
            pt.score += 50 * mult;
            pt.judgment = Math.abs(matched.tick - nowTick) <= hitWindowTicks * 0.45 ? '¡PERFECTO!' : '¡BIEN!';
            pt.flashByLane.set(displayLane, { color: '#10b981', untilMs: performance.now() + 180 });
          } else {
            pt.combo = 0;
            pt.misses += 1;
            pt.judgment = 'MISS';
            pt.flashByLane.set(displayLane, { color: '#f43f5e', untilMs: performance.now() + 180 });
          }
          setPlaytestHud({
            score: pt.score,
            combo: pt.combo,
            maxCombo: pt.maxCombo,
            hits: pt.hits,
            misses: pt.misses,
            judgment: pt.judgment,
          });
          return;
        }
      }

      // Ctrl + Z / Ctrl + Y / Ctrl + Shift + Z: Undo / Redo
      if ((e.ctrlKey || e.metaKey) && keyLower === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          redo();
        } else {
          undo();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && keyLower === 'y') {
        e.preventDefault();
        redo();
        return;
      }

      // Ctrl + A: Select all visible notes
      if ((e.ctrlKey || e.metaKey) && keyLower === 'a') {
        e.preventDefault();
        const visible = notes.filter(n => n.difficulty === activeDifficulty && n.instrument === activeInstrument);
        setSelectedNoteIds(new Set(visible.map(n => n.id)));
        return;
      }

      // Ctrl + C / Ctrl + X / Ctrl + V: Copy / Cut / Paste selected notes
      if ((e.ctrlKey || e.metaKey) && keyLower === 'c' && selectedNoteIds.size > 0) {
        e.preventDefault();
        handleCopySelection();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && keyLower === 'x' && selectedNoteIds.size > 0) {
        e.preventDefault();
        const copied = handleCopySelection();
        if (copied.length > 0) {
          pushHistory();
          useChartStore.setState((state) => ({
            notes: state.notes.filter((n) => !selectedNoteIds.has(n.id)),
            hasUnsavedChanges: true,
          }));
          setSelectedNoteIds(new Set());
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && keyLower === 'v' && clipboardNotes.length > 0) {
        e.preventDefault();
        const targetTick = hoveredTick !== null ? hoveredTick : currentTick;
        handlePasteAt(targetTick);
        return;
      }

      // K: Quantize selected notes to active grid step
      if (!e.ctrlKey && !e.metaKey && !e.altKey && keyLower === 'k' && selectedNoteIds.size > 0) {
        e.preventDefault();
        handleQuantizeSelection();
        return;
      }

      // ArrowUp / ArrowDown: Step playhead by grid interval (or nudge selection with Shift)
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        const stepTicks = Math.max(12, Math.round(ticksPerBeat / (quantization / 4)));
        const delta = e.key === 'ArrowUp' ? stepTicks : -stepTicks;
        if (e.shiftKey && selectedNoteIds.size > 0) {
          const orig = new Map<string, { tick: number; lane: number }>();
          notes.forEach((n) => {
            if (selectedNoteIds.has(n.id)) orig.set(n.id, { tick: n.tick, lane: n.lane });
          });
          const moved = moveSelectedNotesSafely(
            notes,
            selectedNoteIds,
            orig,
            delta,
            0,
            activeInstrument,
            activeDifficulty
          );
          if (moved) {
            pushHistory();
            useChartStore.setState({ notes: moved, hasUnsavedChanges: true });
          }
        } else {
          setCurrentTick(Math.max(0, currentTick + delta));
        }
        return;
      }

      // Space: Play / Pause
      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        togglePlay();
        return;
      }

      // Tool switching: Q (Select), W (Pencil), E (Eraser)
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (keyLower === 'q') {
          setSelectedTool('select');
          return;
        }
        if (keyLower === 'w') {
          setSelectedTool('pencil');
          return;
        }
        if (keyLower === 'e') {
          setSelectedTool('eraser');
          return;
        }
      }

      // Escape: Clear selection
      if (e.key === 'Escape') {
        setSelectedNoteIds(new Set());
      }

      // Delete / Backspace: Remove all selected notes
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedNoteIds.size > 0) {
        pushHistory();
        const idsToDelete = Array.from(selectedNoteIds);
        useChartStore.setState((state) => ({
          notes: state.notes.filter(n => !idsToDelete.includes(n.id)),
          hasUnsavedChanges: true,
        }));
        setSelectedNoteIds(new Set());
      }

      // '0': Place Open Note (Lane 7) at the hovered tick or current playhead tick
      if (e.key === '0' && activeInstrument !== 'vocals') {
        e.preventDefault();
        const targetTick = hoveredTick !== null ? hoveredTick : currentTick;
        addNote({
          tick: targetTick,
          lane: 7,
          duration: 0,
        });
      }

      // '1'-'5': Place note in lanes 0-4 at the hovered tick or current playhead tick
      if (['1', '2', '3', '4', '5'].includes(e.key) && activeInstrument !== 'vocals') {
        e.preventDefault();
        const laneIndex = parseInt(e.key, 10) - 1;
        const targetTick = hoveredTick !== null ? hoveredTick : currentTick;
        addNote({
          tick: targetTick,
          lane: laneIndex,
          duration: 0,
        });
      }
    };
    
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [notes, visibleNotes, activeDifficulty, activeInstrument, isPlaytestMode, isPlaying, selectedNoteIds, clipboardNotes, hoveredTick, currentTick, ticksPerBeat, quantization, addNote, pushHistory, undo, redo, togglePlay, setSelectedTool, setCurrentTick, handleCopySelection, handlePasteAt, handleQuantizeSelection]);

  // Commit exact paused playhead tick cleanly when playback stops
  const wasPlayingRef = useRef(isPlaying);
  useEffect(() => {
    if (wasPlayingRef.current && !isPlaying) {
      setCurrentTick(Math.round(liveTickRef.current));
    }
    wasPlayingRef.current = isPlaying;
  }, [isPlaying, setCurrentTick]);

  const ensureDragHistoryCommitted = () => {
    if (pendingHistorySnapshotRef.current) {
      commitHistorySnapshot(pendingHistorySnapshotRef.current);
      pendingHistorySnapshotRef.current = null;
    }
  };

  // Mouse Interactions
  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const totalHighwayWidth = LANE_COUNT * LANE_WIDTH;
    const startX = (canvas.width - totalHighwayWidth) / 2;

    // 0a. Handle Selection box drag updates
    if (isSelecting && selectionBox) {
      setSelectionBox(box => box ? { ...box, endX: x, endY: y } : null);
      
      const boxX = Math.min(selectionBox.startX, x);
      const boxW = Math.abs(selectionBox.startX - x);
      const boxY = Math.min(selectionBox.startY, y);
      const boxH = Math.abs(selectionBox.startY - y);

      const visible = notes.filter((n) => n.difficulty === activeDifficulty && n.instrument === activeInstrument);

      const newlySelected = new Set<string>();
      visible.forEach(note => {
        const noteY = tickToY(note.tick, canvas.height);
        let isInsideX = false;

        if (note.lane === 7) {
          isInsideX = (boxX <= startX + totalHighwayWidth) && ((boxX + boxW) >= startX);
        } else {
          const noteX = note.instrument === 'vocals'
            ? (startX + totalHighwayWidth / 2)
            : (getCanvasX(note.lane, canvas.width) + LANE_WIDTH / 2);
          isInsideX = noteX >= boxX && noteX <= boxX + boxW;
        }
        
        if (isInsideX && noteY >= boxY && noteY <= boxY + boxH) {
          newlySelected.add(note.id);
        }
      });
      
      if (e.shiftKey) {
        setSelectedNoteIds(prev => {
          const combined = new Set(prev);
          newlySelected.forEach(id => combined.add(id));
          return combined;
        });
      } else {
        setSelectedNoteIds(newlySelected);
      }
      return;
    }

    // Offset visual dragging
    if (isDraggingOffset && dragOffsetStartY !== null) {
      const deltaY = e.clientY - rect.top - dragOffsetStartY;
      const initialBpm = useChartStore.getState().bpms[0].bpm;
      const pixelsPerSecond = zoomY * ticksPerBeat * (initialBpm / 60);
      const deltaSeconds = deltaY / pixelsPerSecond;
      
      const newOffset = Math.max(0, dragOffsetStartValue - deltaSeconds);
      
      useChartStore.setState(state => ({
         metadata: { ...state.metadata, offset: parseFloat(newOffset.toFixed(3)) }
      }));
      return;
    }

    // Check Offset Handle Hover
    const audioOffset = useChartStore.getState().metadata.offset || 0;
    const offsetTick = secondsToTick(audioOffset, useChartStore.getState().bpms, useChartStore.getState().ticksPerBeat);
    const offsetY = tickToY(offsetTick, canvas.height);
    
    if (x >= startX && x <= startX + totalHighwayWidth && Math.abs(y - offsetY) < 15) {
       setIsHoveringOffsetHandle(true);
       canvas.style.cursor = 'ns-resize';
    } else {
       setIsHoveringOffsetHandle(false);
       canvas.style.cursor = 'default';
    }

    // 0. Handle Minimap dragging
    if (isDraggingMinimap && y !== null) {
      const duration = audioEngine.getDuration() || 180;
      const songEndTick = Math.max(
        secondsToTick(duration, bpms, ticksPerBeat),
        notes.length > 0 ? Math.max(...notes.map(n => n.tick)) + 1920 : 19200
      );
      const minimapHeight = canvas.height - 60;
      const pct = 1 - ((y - 20) / minimapHeight);
      const targetTick = Math.max(0, Math.min(songEndTick, pct * songEndTick));
      setCurrentTick(targetTick);
      return;
    }

    const lane = getLaneFromX(x, canvas.width);
    const tick = yToTick(y, canvas.height);

    setHoveredLane(lane);
    setHoveredTick(tick);

    // 0b. Handle Dragging Multiple Selected Notes
    if (isDraggingSelected && dragStartTick !== null && dragStartLane !== null && tick !== null) {
      const tickDiff = tick - dragStartTick;
      const laneDiff = lane !== null ? (lane - dragStartLane) : 0;

      if (tickDiff === 0 && laneDiff === 0) {
        return;
      }

      const currentNotes = useChartStore.getState().notes;
      const movedNotes = moveSelectedNotesSafely(
        currentNotes,
        selectedNoteIds,
        originalPositions,
        tickDiff,
        laneDiff,
        activeInstrument,
        activeDifficulty,
        LANE_COUNT
      );

      if (movedNotes) {
        ensureDragHistoryCommitted();
        useChartStore.setState({ notes: movedNotes });
      }
      return;
    }

    // 1. Detect Hover over Star Power / Solo Phrase boundaries
    let foundHoveredPhrase: string | null = null;
    let foundHoveredEdge: 'top' | 'bottom' | null = null;

    if (tick !== null) {
      const visiblePhrases = notes.filter(n => 
        (n.type === 'star_power' || n.type === 'solo') &&
        n.duration > 0 &&
        n.difficulty === activeDifficulty &&
        n.instrument === activeInstrument
      );

      for (const phrase of visiblePhrases) {
        const bottomY = tickToY(phrase.tick, canvas.height);
        const topY = tickToY(phrase.tick + phrase.duration, canvas.height);

        if (Math.abs(y - bottomY) < 10) {
          foundHoveredPhrase = phrase.id;
          foundHoveredEdge = 'bottom';
          break;
        } else if (Math.abs(y - topY) < 10) {
          foundHoveredPhrase = phrase.id;
          foundHoveredEdge = 'top';
          break;
        }
      }
    }

    setHoveredPhraseId(foundHoveredPhrase);
    setHoveredPhraseEdge(foundHoveredEdge);

    // 2. Detect Hover over Note Jewels
    const visibleNotes = notes.filter((n) => n.difficulty === activeDifficulty && n.instrument === activeInstrument);
    const foundHoveredNote = findNoteAtCanvasPoint({
      x,
      y,
      visibleNotes,
      canvasWidth: canvas.width,
      canvasHeight: canvas.height,
      laneCount: LANE_COUNT,
      laneWidth: LANE_WIDTH,
      tickToY,
      getCanvasX,
      tolerancePx: 18,
    });

    setHoveredNoteId(foundHoveredNote ? foundHoveredNote.id : null);

    // 3. Handle Phrase edge dragging (non-destructive: underlying note types are preserved)
    if (draggedPhraseId && draggedPhraseEdge && tick !== null) {
      const phrase = notes.find(n => n.id === draggedPhraseId);
      if (phrase) {
        let nextTick = phrase.tick;
        let nextDuration = phrase.duration;

        if (draggedPhraseEdge === 'top') {
          nextDuration = Math.max(48, tick - phrase.tick);
        } else {
          const oldTopTick = phrase.tick + phrase.duration;
          nextTick = Math.max(0, Math.min(oldTopTick - 48, tick));
          nextDuration = oldTopTick - nextTick;
        }

        if (nextTick !== phrase.tick || nextDuration !== phrase.duration) {
          ensureDragHistoryCommitted();
          useChartStore.setState((state) => ({
            notes: state.notes.map(n =>
              n.id === draggedPhraseId
                ? { ...n, tick: nextTick, duration: nextDuration }
                : n
            )
          }));
        }
      }
    }

    // 5. Dynamic drag-to-sustain for regular notes
    if (draggedNoteId && tick !== null) {
      const draggedNote = notes.find(n => n.id === draggedNoteId);
      if (draggedNote) {
        const duration = Math.max(0, tick - draggedNote.tick);
        if (duration !== draggedNote.duration) {
          ensureDragHistoryCommitted();
          updateNoteDuration(draggedNoteId, duration);
        }
      }
    }

    // 6. Detect Hover over BPM markers
    let hoveringBPM = false;
    const currentState = useChartStore.getState();
    for (const bpmChange of currentState.bpms) {
      const bpmY = tickToY(bpmChange.tick, canvas.height);
      if (Math.abs(y - bpmY) < 15 && x >= startX && x <= startX + totalHighwayWidth + 40) {
        hoveringBPM = true;
        break;
      }
    }
    setIsHoveringBPM(hoveringBPM);
  };

  const handleMouseLeave = () => {
    setHoveredLane(null);
    setHoveredTick(null);
    setDraggedNoteId(null);
    setDraggedPhraseId(null);
    setDraggedPhraseEdge(null);
    setHoveredNoteId(null);
    pendingHistorySnapshotRef.current = null;
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const totalHighwayWidth = LANE_COUNT * LANE_WIDTH;
    const startX = (canvas.width - totalHighwayWidth) / 2;

    // A. Minimap Click & Drag Start (Highest Priority)
    const minimapX = canvas.width - 85;
    const minimapWidth = 70;
    const minimapHeight = canvas.height - 60;
    if (x >= minimapX && x <= minimapX + minimapWidth && y >= 20 && y <= 20 + minimapHeight) {
      setIsDraggingMinimap(true);
      const duration = audioEngine.getDuration() || 180;
      const songEndTick = Math.max(
        secondsToTick(duration, bpms, ticksPerBeat),
        notes.length > 0 ? Math.max(...notes.map(n => n.tick)) + 1920 : 19200
      );
      const pct = 1 - ((y - 20) / minimapHeight);
      const targetTick = Math.max(0, Math.min(songEndTick, pct * songEndTick));
      setCurrentTick(targetTick);
      return;
    }

    // Offset visual dragging (Clicking on the Offset Handle)
    const audioOffset = useChartStore.getState().metadata.offset || 0;
    const offsetTick = secondsToTick(audioOffset, useChartStore.getState().bpms, useChartStore.getState().ticksPerBeat);
    const offsetY = tickToY(offsetTick, canvas.height);

    if (x >= startX && x <= startX + totalHighwayWidth && Math.abs(y - offsetY) < 15) {
      setIsDraggingOffset(true);
      setDragOffsetStartY(e.clientY - rect.top);
      setDragOffsetStartValue(audioOffset);
      return;
    }

    // Legacy: Alt + Click on canvas
    const hasRealWaveform = Boolean(waveformEnvelope) || audioEngine.getWaveformData().length > 0;
    if (e.altKey && hasRealWaveform) {
      setIsDraggingOffset(true);
      setDragOffsetStartY(e.clientY - rect.top);
      setDragOffsetStartValue(useChartStore.getState().metadata.offset || 0);
      return;
    }

    const visibleNotes = notes.filter((n) => n.difficulty === activeDifficulty && n.instrument === activeInstrument);
    const clickedNoteJewel = findNoteAtCanvasPoint({
      x,
      y,
      visibleNotes,
      canvasWidth: canvas.width,
      canvasHeight: canvas.height,
      laneCount: LANE_COUNT,
      laneWidth: LANE_WIDTH,
      tickToY,
      getCanvasX,
      tolerancePx: 22,
    });

    // B. Selection Mode: Select/Move Notes or Draw Selection Box
    if (selectedTool === 'select') {
      if (clickedNoteJewel) {
        const isCurrentlySelected = selectedNoteIds.has(clickedNoteJewel.id);

        let nextSelection = new Set(selectedNoteIds);
        if (!isCurrentlySelected) {
          if (!e.shiftKey) {
            nextSelection = new Set();
          }
          nextSelection.add(clickedNoteJewel.id);
          setSelectedNoteIds(nextSelection);
        } else if (e.shiftKey) {
          nextSelection.delete(clickedNoteJewel.id);
          setSelectedNoteIds(nextSelection);
          return;
        }

        // Snapshot notes lazily; only commit to undo history if drag actually moves notes
        pendingHistorySnapshotRef.current = JSON.parse(JSON.stringify(notes)) as Note[];
        setIsDraggingSelected(true);
        setDragStartTick(clickedNoteJewel.tick);
        setDragStartLane(clickedNoteJewel.lane);

        const positions = new Map<string, { tick: number; lane: number }>();
        notes.forEach(n => {
          if (nextSelection.has(n.id)) {
            positions.set(n.id, { tick: n.tick, lane: n.lane });
          }
        });
        setOriginalPositions(positions);
        return;
      }

      if (!e.shiftKey) {
        setSelectedNoteIds(new Set());
      }
      setIsSelecting(true);
      setSelectionBox({ startX: x, startY: y, endX: x, endY: y });
      return;
    }

    // Clear selection when switching to Pencil / Eraser action
    if (!e.shiftKey) {
      setSelectedNoteIds(new Set());
    }

    // C. Eraser Mode: Delete clicked jewel, phrase edge, or tick/lane note immediately
    if (selectedTool === 'eraser') {
      if (clickedNoteJewel) {
        removeNote(clickedNoteJewel.id);
        return;
      }
      if (hoveredPhraseId) {
        removeNote(hoveredPhraseId);
        return;
      }
      if (hoveredLane === null || hoveredTick === null) return;

      const noteToDelete = visibleNotes.find(
        (n) =>
          (activeInstrument === 'vocals' || n.lane === 7 || n.lane === hoveredLane) &&
          Math.abs(n.tick - hoveredTick) < ticksPerBeat / 8
      );
      if (noteToDelete) {
        removeNote(noteToDelete.id);
      }
      return;
    }

    // D. Pencil Mode requires click inside a valid lane on the track
    if (hoveredLane === null || hoveredTick === null) return;

    // First priority inside track: resize phrase if hovering a phrase edge
    if (hoveredPhraseId && hoveredPhraseEdge) {
      pendingHistorySnapshotRef.current = JSON.parse(JSON.stringify(notes)) as Note[];
      setDraggedPhraseId(hoveredPhraseId);
      setDraggedPhraseEdge(hoveredPhraseEdge);
      return;
    }

    // Drag-to-sustain on an existing note head or sustain tail
    const clickedSustainNote =
      clickedNoteJewel ||
      visibleNotes.find(
        (n) =>
          (activeInstrument === 'vocals' || n.lane === 7 || n.lane === hoveredLane) &&
          (n.lane !== 7 || activeNoteType === 'open' || Math.abs(n.tick - hoveredTick) < ticksPerBeat / 4) &&
          (Math.abs(n.tick - hoveredTick) < ticksPerBeat / 4 ||
            (n.duration > 0 && hoveredTick >= n.tick && hoveredTick <= n.tick + n.duration + ticksPerBeat / 4))
      );

    if (clickedSustainNote) {
      pendingHistorySnapshotRef.current = JSON.parse(JSON.stringify(notes)) as Note[];
      setDraggedNoteId(clickedSustainNote.id);
      return;
    }

    // Place new note (addNote pushes history itself)
    const isPhrase = activeNoteType === 'star_power' || activeNoteType === 'solo';
    let targetLane = activeNoteType === 'open' ? 7 : hoveredLane;

    if (activeInstrument === 'drums') {
      if (activeNoteType === 'kick_pedal') {
        targetLane = 0; // Strictly force Lane 0 (Bombo/Kick) regardless of click X coordinate
      } else if (targetLane === 0) {
        targetLane = 1; // Map leftmost lane to Red Snare if standard Pads is active
      }
    }

    const newNote = addNote({
      tick: hoveredTick,
      lane: targetLane,
      duration: isPhrase ? 192 : 0, // default 1 beat duration for newly placed phrases
    });

    // Enable immediate drag-to-sustain on newly placed notes (history already pushed by addNote)
    if (newNote && !isPhrase) {
      pendingHistorySnapshotRef.current = null;
      setDraggedNoteId(newNote.id);
    }
  };

  const handleMouseUp = () => {
    setDraggedNoteId(null);
    setDraggedPhraseId(null);
    setDraggedPhraseEdge(null);
    setIsDraggingMinimap(false);
    pendingHistorySnapshotRef.current = null;

    if (isDraggingOffset) {
      setIsDraggingOffset(false);
      setDragOffsetStartY(null);
      pushHistory();
    }

    // Multi-Selection dragging / box selection cleanups
    setIsSelecting(false);
    setSelectionBox(null);
    setIsDraggingSelected(false);
    setDragStartTick(null);
    setDragStartLane(null);
    setOriginalPositions(new Map());
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    if (e.altKey) {
      const delta = e.deltaY > 0 ? -0.1 : 0.1;
      setZoomX(zoomX + delta);
      return;
    }
    if (isPlaying) {
      togglePlay(); // Pause playback on manual scroll
    }

    if (e.shiftKey) {
      const zoomStep = e.deltaY > 0 ? -0.05 : 0.05;
      setZoomY(zoomY + zoomStep);
    } else {
      const ticksPerInterval = ticksPerBeat / (quantization / 4);
      const scrollDirection = e.deltaY > 0 ? -1 : 1;
      const nextTick = currentTick + (scrollDirection * ticksPerInterval);
      setCurrentTick(Math.max(0, nextTick));
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const totalHighwayWidth = LANE_COUNT * LANE_WIDTH;
    const startX = (canvas.width - totalHighwayWidth) / 2;
    
    // Check BPMs
    const currentState = useChartStore.getState();
    for (const bpmChange of currentState.bpms) {
      const bpmY = tickToY(bpmChange.tick, canvas.height);
      if (Math.abs(y - bpmY) < 15 && x >= startX && x <= startX + totalHighwayWidth + 40) {
        Swal.fire({
          title: 'Editar BPM',
          input: 'number',
          inputLabel: `BPM actual: ${bpmChange.bpm}`,
          inputValue: bpmChange.bpm,
          showCancelButton: true,
          background: '#09090b',
          color: '#f4f4f5',
          confirmButtonColor: '#10b981',
          inputValidator: (value) => {
            if (!value || parseFloat(value) <= 0) return 'El BPM debe ser mayor a 0';
          }
        }).then(res => {
          if (res.isConfirmed) {
            currentState.addBPMChange(bpmChange.tick, parseFloat(res.value));
          }
        });
        return;
      }
    }

    if (activeInstrument !== 'vocals') return;

    // Find if double click was near any vocal lyric note
    const clickedNote = notes.find(n => 
      n.instrument === 'vocals' &&
      n.difficulty === activeDifficulty &&
      Math.abs(tickToY(n.tick, canvas.height) - y) < 16
    );

    if (clickedNote) {
      setEditingNoteId(clickedNote.id);
      setEditingText(clickedNote.lyric || 'la');
    }
  };

  const getEditingInputStyle = () => {
    const canvas = canvasRef.current;
    if (!canvas || !editingNoteId) return {};

    const note = notes.find(n => n.id === editingNoteId);
    if (!note) return {};

    const y = tickToY(note.tick, canvas.height);
    const totalHighwayWidth = LANE_COUNT * LANE_WIDTH;
    const startX = (canvas.width - totalHighwayWidth) / 2;
    const vocalX = startX + totalHighwayWidth / 2;

    return {
      left: `${vocalX}px`,
      top: `${y}px`,
      transform: 'translate(-50%, -50%)',
      width: '120px',
    };
  };

  return (
    <div className="relative w-full h-full flex-grow overflow-hidden bg-dark-bg">
      <canvas
        ref={canvasRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        onMouseDown={handleMouseDown}
        onMouseUp={handleMouseUp}
        onWheel={handleWheel}
        onDoubleClick={handleDoubleClick}
        onContextMenu={(e) => e.preventDefault()}
        className="block w-full h-full"
        style={{
          cursor: isHoveringOffsetHandle || isDraggingOffset
            ? 'ns-resize'
            : isHoveringBPM
              ? 'text'
              : isDraggingSelected
                ? 'grabbing'
                : selectedTool === 'eraser'
                  ? 'pointer'
                  : (draggedPhraseId || hoveredPhraseId)
                    ? 'ns-resize'
                    : hoveredNoteId && selectedTool === 'select'
                      ? 'grab'
                      : 'crosshair'
        }}
      />

      {trackStats.totalNotes > 0 && (
        <div className="absolute top-3 left-3 z-20 pointer-events-none flex items-center gap-2 bg-zinc-900/85 border border-zinc-800 rounded-full px-2.5 py-1 text-[10px] font-mono text-zinc-300 backdrop-blur-sm">
          <span className="text-zinc-400">Notas: <strong className="text-white">{trackStats.totalNotes}</strong></span>
          <span className="text-zinc-600">·</span>
          <span className="text-zinc-400">NPS: <strong className="text-emerald-400">{trackStats.avgNps}</strong></span>
          <span className="text-zinc-600">·</span>
          <span className="text-zinc-400">Pico: <strong className="text-amber-400">{trackStats.peakNps}/s</strong></span>
        </div>
      )}

      {isPlaytestMode && (
        <div className="absolute top-12 left-3 z-20 flex flex-col gap-1 bg-zinc-950/90 border border-emerald-700/60 rounded-xl px-3 py-2 text-[10px] font-mono text-zinc-200 shadow-lg backdrop-blur-sm">
          <div className="flex items-center justify-between gap-3">
            <span className="font-bold text-emerald-400 uppercase tracking-wider">🎮 Playtest</span>
            <button
              type="button"
              onClick={togglePlaytestMode}
              className="text-zinc-400 hover:text-white text-[10px] font-bold px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-700 cursor-pointer"
            >
              Salir
            </button>
          </div>
          <div className="flex items-center gap-2.5">
            <span>Pts: <strong className="text-white">{playtestHud.score}</strong></span>
            <span>Combo: <strong className="text-amber-400">{playtestHud.combo}x</strong></span>
            <span>
              Precisión:{' '}
              <strong className="text-cyan-400">
                {playtestHud.hits + playtestHud.misses > 0
                  ? Math.round((playtestHud.hits / (playtestHud.hits + playtestHud.misses)) * 100)
                  : 100}%
              </strong>
            </span>
          </div>
          <div className="text-[9px] text-zinc-400 flex items-center justify-between gap-2">
            <span className={playtestHud.judgment === 'MISS' ? 'text-rose-400 font-bold' : 'text-emerald-300 font-bold'}>
              {playtestHud.judgment}
            </span>
            <span>Teclas: A S J K L · F/Enter</span>
          </div>
        </div>
      )}

      {(selectedNoteIds.size > 0 || clipboardNotes.length > 0) && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 bg-zinc-900/95 border border-zinc-700 rounded-full px-3 py-1.5 shadow-xl text-[11px] text-zinc-200 backdrop-blur-sm">
          {selectedNoteIds.size > 0 && (
            <>
              <span className="font-mono font-bold text-blue-400 mr-1">
                {selectedNoteIds.size} sel.
              </span>
              <button
                type="button"
                onClick={handleCopySelection}
                className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-semibold transition-colors cursor-pointer"
                title="Copiar selección (Ctrl+C)"
              >
                Copiar
              </button>
              <button
                type="button"
                onClick={handleQuantizeSelection}
                className="px-2 py-0.5 rounded bg-purple-950/60 hover:bg-purple-700 text-purple-300 hover:text-white border border-purple-700/40 font-semibold transition-colors cursor-pointer"
                title="Cuantizar selección al grid actual (K)"
              >
                Cuantizar
              </button>
              <button
                type="button"
                onClick={() => handleShiftSelectionLanes(-1)}
                className="px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-semibold transition-colors cursor-pointer"
                title="Mover carriles a la izquierda"
              >
                ◀
              </button>
              <button
                type="button"
                onClick={() => handleShiftSelectionLanes(1)}
                className="px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-semibold transition-colors cursor-pointer"
                title="Mover carriles a la derecha"
              >
                ▶
              </button>
              <button
                type="button"
                onClick={handleMirrorSelection}
                className="px-2 py-0.5 rounded bg-cyan-950/60 hover:bg-cyan-700 text-cyan-300 hover:text-white border border-cyan-700/40 font-semibold transition-colors cursor-pointer"
                title="Invertir/Espejo horizontal de carriles seleccionados"
              >
                Espejo
              </button>
              <button
                type="button"
                onClick={() => {
                  pushHistory();
                  useChartStore.setState((state) => ({
                    notes: state.notes.filter((n) => !selectedNoteIds.has(n.id)),
                    hasUnsavedChanges: true,
                  }));
                  setSelectedNoteIds(new Set());
                }}
                className="px-2 py-0.5 rounded bg-rose-950/50 hover:bg-rose-700 text-rose-300 hover:text-white border border-rose-800/40 font-semibold transition-colors cursor-pointer"
                title="Eliminar selección (Del)"
              >
                Borrar
              </button>
            </>
          )}
          {clipboardNotes.length > 0 && (
            <button
              type="button"
              onClick={() => handlePasteAt(currentTick)}
              className="px-2 py-0.5 rounded bg-emerald-950/50 hover:bg-emerald-700 text-emerald-300 hover:text-white border border-emerald-700/40 font-semibold transition-colors cursor-pointer"
              title="Pegar en el playhead actual (Ctrl+V)"
            >
              Pegar ({clipboardNotes.length})
            </button>
          )}
        </div>
      )}

      {editingNoteId && (
        <input
          type="text"
          value={editingText}
          onChange={(e) => setEditingText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              updateNoteLyric(editingNoteId, editingText);
              setEditingNoteId(null);
            } else if (e.key === 'Escape') {
              setEditingNoteId(null);
            }
          }}
          onBlur={() => {
            updateNoteLyric(editingNoteId, editingText);
            setEditingNoteId(null);
          }}
          className="absolute bg-zinc-900 border-2 border-cyan-500 text-white font-mono text-xs rounded px-2 py-0.5 outline-none shadow-lg text-center z-20"
          style={getEditingInputStyle()}
          autoFocus
        />
      )}
    </div>
  );
};
