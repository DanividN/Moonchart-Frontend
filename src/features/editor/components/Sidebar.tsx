import React from 'react';
import { useChartStore } from '../../../store/useChartStore';
import { computeTapTempoBpm, tickToSeconds } from '../../../core/utils/timeUtils';
import {
  Sliders, Cpu, Sparkles, AlertTriangle, Waves,
  Volume2, Activity, Trash2, Check, RefreshCw, Upload, Clock, X, Plus, Edit2, Layers, Flag
} from 'lucide-react';
import Swal from 'sweetalert2';
import { APIClient, AuthenticationError } from '../../../core/api';
import { audioEngine } from '../../../core/audio/audioEngine';
import { autoFixChartIssues, validateChartPlayability } from '../../../core/chartValidator';
import { buildVocalNotesFromStanzas, parseTimestampedLyrics, TimestampedLyricLine } from '../../../core/lyricsParser';
import { AI_GENRE_OPTIONS } from '../constants/genres';

export const Sidebar: React.FC = () => {
  const {
    songVolume,
    guitarVolume,
    bassVolume,
    drumsVolume,
    vocalsVolume,
    backingVolume,
    notes,
    audioFile,
    sessionEpoch,
    processingStatus,
    aiSuggestions,
    validationWarnings,
    activeInstrument,
    activeDifficulty,
    setStemVolume,
    acceptAllSuggestions,
    acceptAISuggestion,
    dismissAISuggestion,
    clearSuggestions,
    clearNotes,
    lyricsText,
    setLyricsText,
    updateNoteLyric,
    toggleVocalPhraseMarker,
    removeNote,
    setProcessingJob,
    setMasterAsset,
    setWarnings,
    loadStemFile,
    setSuggestions,
    setBpm,
    setCurrentTick,
    bpms,
    timeSignatures,
    sections,
    metadata,
    currentTick,
    addBPMChange,
    removeBPMChange,
    addTimeSignatureChange,
    removeTimeSignatureChange,
    addSection,
    removeSection,
    updateMetadata,
    generateDifficultiesFromExpert,
    pushHistory,
    setAuthModalOpen
  } = useChartStore();

  const liveQaWarnings = React.useMemo(
    () =>
      validateChartPlayability({
        notes,
        activeInstrument,
        activeDifficulty,
      }),
    [notes, activeInstrument, activeDifficulty]
  );

  const filteredWarnings = React.useMemo(
    () => [...liveQaWarnings, ...validationWarnings],
    [liveQaWarnings, validationWarnings]
  );

  const hasFixableQaIssues = React.useMemo(
    () =>
      liveQaWarnings.some(
        (w) => w.id.startsWith('qa-overlap-') || w.id.startsWith('qa-empty-phrase-')
      ),
    [liveQaWarnings]
  );

  const handleAutoFixChart = () => {
    pushHistory();
    const fixed = autoFixChartIssues(notes, activeInstrument, activeDifficulty);
    useChartStore.setState({ notes: fixed, hasUnsavedChanges: true });
  };

  const [newBpmInput, setNewBpmInput] = React.useState('120');
  const [newTsNum, setNewTsNum] = React.useState('4');
  const [newTsDenom, setNewTsDenom] = React.useState('4');
  const [newSectionInput, setNewSectionInput] = React.useState('Intro');
  const tapTimestampsRef = React.useRef<number[]>([]);
  const [tapBpmReadout, setTapBpmReadout] = React.useState<number | null>(null);

  const handleTapTempo = () => {
    const now = performance.now();
    const recent = [...tapTimestampsRef.current.filter((t) => now - t <= 2500), now].slice(-10);
    tapTimestampsRef.current = recent;
    const computed = computeTapTempoBpm(recent);
    if (computed !== null) {
      setTapBpmReadout(computed);
      setNewBpmInput(String(computed));
    }
  };

  const nudgeAudioOffset = (deltaSec: number) => {
    const currentOffset = Number(metadata.offset || 0);
    const next = Math.max(0, Math.round((currentOffset + deltaSec) * 1000) / 1000);
    updateMetadata({ offset: next });
  };

  const [lyricsMode, setLyricsMode] = React.useState<'simple' | 'timestamped'>('simple');
  const [stemFile, setStemFile] = React.useState<File | null>(null);
  const [aiSourceMode, setAiSourceMode] = React.useState<'stem' | 'demucs'>('stem');
  const [aiGenre, setAiGenre] = React.useState<string>('auto');
  const [aiSensitivity, setAiSensitivity] = React.useState<number>(60);
  const [minConfidence, setMinConfidence] = React.useState<number>(0.55);
  const [detectedBpm, setDetectedBpm] = React.useState<number | null>(null);

  const visibleSuggestions = React.useMemo(
    () => aiSuggestions.filter((s) => s.confidence >= minConfidence),
    [aiSuggestions, minConfidence]
  );

  const vocalTimelineNotes = React.useMemo(
    () =>
      activeInstrument === 'vocals'
        ? notes
            .filter((n) => n.instrument === 'vocals' && n.difficulty === activeDifficulty)
            .sort((a, b) => a.tick - b.tick)
        : [],
    [notes, activeInstrument, activeDifficulty]
  );
  const activeTicksPerBeat = useChartStore((s) => s.ticksPerBeat);

  React.useEffect(() => {
    setStemFile(null);
  }, [activeInstrument, sessionEpoch]);

  const handleStemUpload = (stemId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      loadStemFile(stemId, file);
    }
  };

  const parsedTimestampedStanzas = React.useMemo(
    () => (lyricsMode === 'timestamped' ? parseTimestampedLyrics(lyricsText) : []),
    [lyricsMode, lyricsText]
  );

  const applySyncedStanzas = (parsed: TimestampedLyricLine[], fileLabel?: string) => {
    const { bpms, ticksPerBeat, activeDifficulty, notes, pushHistory } = useChartStore.getState();
    pushHistory();

    const { nextNotes, newVocalNotes } = buildVocalNotesFromStanzas({
      stanzas: parsed,
      bpms,
      ticksPerBeat,
      activeDifficulty,
      existingNotes: notes,
    });

    useChartStore.setState({ notes: nextNotes, hasUnsavedChanges: true });
    Swal.fire({
      title: fileLabel ? '¡Letra Importada y Sincronizada!' : '¡Sincronización Exitosa!',
      html: `Se sincronizaron <strong>${parsed.length}</strong> estrofas (<strong>${newVocalNotes.length}</strong> palabras) en la pista de voz correctamente.`,
      icon: 'success',
      background: '#09090b',
      color: '#f4f4f5',
      confirmButtonColor: '#06b6d4',
    });
  };

  const handleLyricsFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const rawText = typeof event.target?.result === 'string' ? event.target.result : '';
      const cleanedText = rawText.replace(/^\uFEFF/, '');
      setLyricsText(cleanedText);

      const parsed = parseTimestampedLyrics(cleanedText);
      if (parsed.length > 0) {
        setLyricsMode('timestamped');
        const { notes, activeDifficulty } = useChartStore.getState();
        const hasExistingVocals = notes.some(
          (n) => n.instrument === 'vocals' && n.difficulty === activeDifficulty
        );
        if (!hasExistingVocals) {
          applySyncedStanzas(parsed, file.name);
        } else {
          Swal.fire({
            title: 'Archivo de letra cargado',
            text: `Se detectaron ${parsed.length} estrofas con tiempo en ${file.name}. ¿Deseas reemplazar las notas de voz actuales ahora?`,
            icon: 'question',
            showCancelButton: true,
            confirmButtonText: 'Sincronizar ahora',
            cancelButtonText: 'Solo cargar texto',
            background: '#09090b',
            color: '#f4f4f5',
            confirmButtonColor: '#06b6d4',
          }).then((res) => {
            if (res.isConfirmed) {
              applySyncedStanzas(parsed, file.name);
            }
          });
        }
      } else {
        setLyricsMode('simple');
      }
      input.value = '';
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleSyncTimestampedLyrics = () => {
    if (!lyricsText.trim()) {
      Swal.fire({
        title: 'Líricas Vacías',
        text: 'Por favor, ingresa o carga un archivo .lrc, .srt, .vtt o texto con marcas de tiempo primero.',
        icon: 'warning',
        background: '#09090b',
        color: '#f4f4f5',
        confirmButtonColor: '#8b5cf6',
      });
      return;
    }

    const parsed = parseTimestampedLyrics(lyricsText);
    if (parsed.length === 0) {
      Swal.fire({
        title: 'Formato Incorrecto',
        text: 'No se detectaron marcas de tiempo válidas (.lrc, .srt, .vtt, [00:12] o [12]).',
        icon: 'warning',
        background: '#09090b',
        color: '#f4f4f5',
        confirmButtonColor: '#8b5cf6',
      });
      return;
    }

    applySyncedStanzas(parsed);
  };

  const handleLocalDSPAnalysis = async () => {
    const targetFile = stemFile || audioFile;
    if (!targetFile) {
      Swal.fire({
        title: 'Falta Archivo de Audio',
        text: 'Carga un archivo MP3/WAV maestro en el encabezado o selecciona un Stem antes de analizar localmente.',
        icon: 'warning',
        background: '#09090b',
        color: '#f4f4f5',
        confirmButtonColor: '#8b5cf6',
      });
      return;
    }

    const runEpoch = useChartStore.getState().sessionEpoch;
    setProcessingJob('local-dsp', 'processing');
    try {
      const { bpms: activeBpms, ticksPerBeat } = useChartStore.getState();
      const peaks = await audioEngine.analyzeFilePeaks(targetFile, activeBpms, ticksPerBeat, activeInstrument);
      if (useChartStore.getState().sessionEpoch !== runEpoch) return;
      setSuggestions(peaks);
      setWarnings([]);
      setProcessingJob('local-dsp', 'completed');

      if (peaks.length === 0) {
        Swal.fire({
          title: 'Sin Transientes Detectados',
          text: 'No se detectaron picos rítmicos claros por encima del umbral en este audio.',
          icon: 'info',
          background: '#09090b',
          color: '#f4f4f5',
          confirmButtonColor: '#8b5cf6',
        });
      }
    } catch (err) {
      if (useChartStore.getState().sessionEpoch !== runEpoch) return;
      console.warn('Local DSP peak analysis failed:', err);
      setProcessingJob(null, 'failed');
      Swal.fire({
        title: 'Error en Análisis Local',
        text: 'No se pudo decodificar el archivo de audio en el navegador.',
        icon: 'error',
        background: '#09090b',
        color: '#f4f4f5',
        confirmButtonColor: '#8b5cf6',
      });
    }
  };

  const handleTriggerAI = async () => {
    const isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    
    if (!isLocal) {
      Swal.fire({
        title: 'Función en Desarrollo',
        text: 'La autogeneración de notas con IA está temporalmente en mantenimiento para esta versión Beta. Pronto estará disponible.',
        icon: 'info',
        background: '#09090b',
        color: '#f4f4f5',
        confirmButtonColor: '#8b5cf6',
      });
      return;
    }

    if (!useChartStore.getState().authUser) {
      setAuthModalOpen(true);
      Swal.fire({
        title: 'Inicia Sesión Requerida',
        text: 'Debes iniciar sesión o registrarte para usar el procesamiento de audio con IA.',
        icon: 'info',
        background: '#09090b',
        color: '#f4f4f5',
        confirmButtonColor: '#8b5cf6',
      });
      return;
    }

    if (!useChartStore.getState().authUser?.email_verified) {
      setAuthModalOpen(true);
      return;
    }
    const {
      audioFile: currentAudioFile,
      masterAssetId,
      masterAssetFile,
      activeDifficulty: targetDifficulty,
      activeCloudProjectId,
    } = useChartStore.getState();
    if (!currentAudioFile) {
      Swal.fire({
        title: 'Falta Archivo Maestro',
        text: 'Por favor, selecciona y carga un archivo de audio MP3 o WAV en el encabezado primero.',
        icon: 'warning',
        background: '#09090b',
        color: '#f4f4f5',
        confirmButtonColor: '#8b5cf6',
      });
      return;
    }

    const useIsolatedStem = aiSourceMode === 'stem' && activeInstrument !== 'vocals';
    if (useIsolatedStem && !stemFile) {
      Swal.fire({
        title: 'Falta Stem Aislado',
        text: `Debes subir el stem aislado para ${activeInstrument === 'drums' ? 'batería' : activeInstrument === 'bass' ? 'bajo' : 'guitarra'} o cambiar al modo "Auto Demucs".`,
        icon: 'warning',
        background: '#09090b',
        color: '#f4f4f5',
        confirmButtonColor: '#8b5cf6',
      });
      return;
    }

    const runEpoch = useChartStore.getState().sessionEpoch;
    setProcessingJob('api-job', 'processing');
    setDetectedBpm(null);

    try {
      const cloudProjectId = activeCloudProjectId ?? undefined;

      // 1. Upload Master Audio only if not already cached for this File instance
      let resolvedMasterId = masterAssetFile === currentAudioFile ? masterAssetId : null;
      if (!resolvedMasterId) {
        const masterAsset = await APIClient.uploadAudio(currentAudioFile, cloudProjectId);
        if (useChartStore.getState().sessionEpoch !== runEpoch) return;
        resolvedMasterId = masterAsset.id;
        setMasterAsset(currentAudioFile, resolvedMasterId);
      }

      // 1.5 Upload Stem File if using isolated stem mode
      let resolvedStemId: string | null = null;
      if (useIsolatedStem && stemFile) {
        const stemAsset = await APIClient.uploadStem(stemFile, cloudProjectId);
        if (useChartStore.getState().sessionEpoch !== runEpoch) return;
        resolvedStemId = stemAsset.id;
      }

      // 2. Trigger Celery audio separator / Neural & DSP analyzer
      const {
        bpms: activeBpms,
        timeSignatures: activeTS,
        ticksPerBeat,
        quantization: activeQuant,
        metadata: activeMetadata,
        lyricsText: activeLyricsText,
      } = useChartStore.getState();
      const initialBpm = activeBpms[0]?.bpm ?? 120;
      const jobResponse = await APIClient.triggerAnalysis({
        instrument: activeInstrument,
        bpm: initialBpm,
        bpms: activeBpms,
        timeSignatures: activeTS,
        audioOffset: activeMetadata.offset ?? 0,
        quantization: activeQuant,
        ticksPerBeat,
        difficulty: targetDifficulty,
        genre: aiGenre,
        sensitivity: aiSensitivity,
        isIsolatedStem: useIsolatedStem,
        useNeuralModel: true,
        guideLyrics: activeInstrument === 'vocals' ? activeLyricsText : undefined,
        masterAssetId: resolvedMasterId,
        stemAssetId: resolvedStemId,
        projectId: cloudProjectId,
      });
      if (useChartStore.getState().sessionEpoch !== runEpoch) return;
      const jobId = jobResponse.id;

      // 3. Poll Job status
      const job = await APIClient.pollJob(jobId);
      if (useChartStore.getState().sessionEpoch !== runEpoch) return;

      // Load separated audio stems from backend dynamically!
      await audioEngine.loadStemsFromBackend(jobId);
      if (useChartStore.getState().sessionEpoch !== runEpoch) return;

      // 4. Complete and update state store
      setProcessingJob(jobId, 'completed');

      const generatedNotes = job.result_data?.notes || [];
      setSuggestions(generatedNotes);
      setWarnings(job.result_data?.warnings || []);
      if (typeof job.result_data?.detected_bpm === 'number') {
        setDetectedBpm(job.result_data.detected_bpm);
      }
    } catch (err) {
      if (useChartStore.getState().sessionEpoch !== runEpoch) return;
      console.warn("Connection to FastAPI failed.", err);
      setProcessingJob('api-job', 'failed');
      if (err instanceof AuthenticationError) {
        setAuthModalOpen(true);
        Swal.fire({
          title: 'Sesión Expirada',
          text: err.message,
          icon: 'warning',
          background: '#09090b',
          color: '#f4f4f5',
          confirmButtonColor: '#8b5cf6',
        });
        return;
      }
      const errorMsg = err instanceof Error ? err.message : 'Fallo la conexión con el Backend de IA.';
      Swal.fire({
        title: 'Error de Servidor',
        text: `${errorMsg} Revisa que FastAPI y Celery estén corriendo y que el archivo sea válido.`,
        icon: 'error',
        background: '#09090b',
        color: '#f4f4f5',
        confirmButtonColor: '#8b5cf6',
      });
    }
  };

  const stems = [
    { id: 'song', label: 'Banda Sonora (Master)', vol: songVolume },
    { id: 'guitar', label: 'Guitarra Stem', vol: guitarVolume },
    { id: 'bass', label: 'Bajo Stem', vol: bassVolume },
    { id: 'drums', label: 'Batería Stem', vol: drumsVolume },
    { id: 'vocals', label: 'Vocales (Voz) Stem', vol: vocalsVolume },
    { id: 'backing', label: 'Acompañamiento', vol: backingVolume },
  ] as const;



  return (
    <div className="w-full sm:w-80 bg-dark-panel border-l border-dark-border flex flex-col h-full shrink-0 z-10 overflow-y-auto">
      
      {/* 1. Stems Sound Mixer */}
      <div className="p-4 border-b border-dark-border">
        <div className="flex items-center gap-2 mb-3 text-zinc-300 font-semibold text-xs tracking-wider uppercase">
          <Sliders size={14} className="text-blue-500" />
          <span>Mezclador de Stems (Multitrack)</span>
        </div>

        <div className="space-y-3">
          {stems.map((stem) => (
            <div key={stem.id} className="space-y-1">
              <div className="flex justify-between items-center text-[11px]">
                <div className="flex items-center gap-1.5">
                  <span className="text-dark-muted font-medium">{stem.label}</span>
                  <label className="cursor-pointer text-zinc-500 hover:text-blue-400 transition-colors" title={`Subir archivo local para ${stem.label}`}>
                    <Upload size={10} />
                    <input 
                      type="file" 
                      accept=".mp3,.wav,.ogg" 
                      className="hidden" 
                      onChange={(e) => handleStemUpload(stem.id, e)} 
                    />
                  </label>
                </div>
                <span className="font-mono text-zinc-400">{(stem.vol * 100).toFixed(0)}%</span>
              </div>
              <div className="flex items-center gap-2">
                <Volume2 size={12} className="text-dark-muted" />
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.01"
                  value={stem.vol}
                  onChange={(e) => setStemVolume(stem.id, parseFloat(e.target.value))}
                  className="w-full h-1 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-blue-500"
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 1.5. Tempo Map (BPMs) & Compás (Time Signatures) */}
      <div className="p-4 border-b border-dark-border shrink-0">
        <div className="flex items-center gap-2 mb-3 text-zinc-300 font-semibold text-xs tracking-wider uppercase">
          <Clock size={14} className="text-emerald-500" />
          <span>Mapa de Tempo (BPMs) y Compás</span>
        </div>

        <div className="space-y-2 mb-3">
          <div className="flex gap-1.5 items-center">
            <input 
              type="number" 
              value={newBpmInput}
              onChange={(e) => setNewBpmInput(e.target.value)}
              className="w-full min-w-0 bg-zinc-950 border border-dark-border text-xs rounded px-2 py-1.5 focus:border-emerald-500 outline-none"
              placeholder="Ej: 125.5"
            />
            <button
              type="button"
              onClick={handleTapTempo}
              title="Haz clic rítmicamente al compás de la canción para medir el BPM"
              className="shrink-0 px-2 py-1.5 rounded bg-zinc-900 hover:bg-emerald-950/60 border border-dark-border hover:border-emerald-500/60 text-[10px] font-bold text-emerald-300 transition-colors cursor-pointer active:scale-95"
            >
              Tap{tapBpmReadout ? ` ${tapBpmReadout}` : ''}
            </button>
            <button 
              onClick={() => {
                const val = parseFloat(newBpmInput);
                if (!isNaN(val) && val > 0) {
                  addBPMChange(currentTick, val);
                }
              }}
              className="bg-emerald-600 hover:bg-emerald-500 text-white p-1.5 rounded transition-colors cursor-pointer shrink-0"
              title="Añadir BPM en el Tick actual"
            >
              <Plus size={14} />
            </button>
          </div>
          <div className="flex items-center justify-between gap-1 text-[9px] text-dark-muted">
            <span>Offset: <strong className="font-mono text-zinc-300">{(metadata.offset || 0).toFixed(2)}s</strong></span>
            <div className="flex items-center gap-1">
              {[-0.05, -0.01, 0.01, 0.05].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => nudgeAudioOffset(d)}
                  className="px-1 py-0.5 rounded bg-zinc-900 hover:bg-zinc-800 border border-dark-border font-mono text-[9px] text-zinc-300 cursor-pointer"
                  title={`Ajustar inicio de audio ${d > 0 ? '+' : ''}${Math.round(d * 1000)} ms`}
                >
                  {d > 0 ? '+' : ''}{Math.round(d * 1000)}ms
                </button>
              ))}
            </div>
          </div>
          <p className="text-[9px] text-dark-muted">El marcador se añadirá en el tick actual ({currentTick}).</p>
        </div>

        <div className="space-y-1 max-h-32 overflow-y-auto pr-1">
          {(() => {
            let activeTick = bpms[0]?.tick || 0;
            for (let i = 1; i < bpms.length; i++) {
              if (currentTick >= bpms[i].tick) {
                activeTick = bpms[i].tick;
              } else {
                break;
              }
            }
            return bpms.map((bpmItem) => {
              const isActive = activeTick === bpmItem.tick;
              return (
              <div 
                key={bpmItem.tick} 
                className={`flex items-center justify-between border rounded px-2 py-1 text-xs cursor-pointer transition-colors ${
                  isActive 
                    ? 'bg-emerald-900/30 border-emerald-500/50 text-white' 
                    : 'bg-zinc-900 border-dark-border hover:bg-zinc-800'
                }`}
                onClick={() => useChartStore.setState({ currentTick: bpmItem.tick })}
                title="Clic para saltar a este Tick"
              >
                <span className={`font-mono text-[10px] ${isActive ? 'text-emerald-300' : 'text-zinc-400'}`}>Tick {bpmItem.tick}</span>
                <div className="flex items-center gap-2">
                  <span className={`font-bold ${isActive ? 'text-emerald-400' : 'text-emerald-500/80'}`}>{bpmItem.bpm}</span>
                  <div className="flex items-center gap-1">
                    {bpmItem.tick > 0 && (
                      <button 
                        onClick={(e) => { 
                          e.stopPropagation(); 
                          Swal.fire({
                            title: 'Editar Marcador de BPM',
                            html: `
                              <label class="block text-left text-xs mb-1 text-zinc-400">Tick Inicial</label>
                              <input id="swal-tick" type="number" class="swal2-input !mt-0 mb-3 bg-zinc-900 border-dark-border text-white text-sm" value="${bpmItem.tick}">
                              <label class="block text-left text-xs mb-1 text-zinc-400">Valor BPM</label>
                              <input id="swal-bpm" type="number" step="0.1" class="swal2-input !mt-0 bg-zinc-900 border-dark-border text-white text-sm" value="${bpmItem.bpm}">
                            `,
                            showCancelButton: true,
                            background: '#09090b',
                            color: '#f4f4f5',
                            confirmButtonColor: '#10b981',
                            cancelButtonColor: '#3f3f46',
                            confirmButtonText: 'Guardar',
                            cancelButtonText: 'Cancelar',
                            preConfirm: () => {
                              const tick = parseFloat((document.getElementById('swal-tick') as HTMLInputElement).value);
                              const bpm = parseFloat((document.getElementById('swal-bpm') as HTMLInputElement).value);
                              if (isNaN(tick) || isNaN(bpm) || tick <= 0 || bpm <= 0) {
                                Swal.showValidationMessage('Valores inválidos. Asegúrate de que el tick y BPM sean mayores a 0.');
                                return false;
                              }
                              return { tick, bpm };
                            }
                          }).then(res => {
                            if (res.isConfirmed) {
                              removeBPMChange(bpmItem.tick);
                              addBPMChange(res.value.tick, res.value.bpm);
                              useChartStore.setState({ currentTick: res.value.tick });
                            }
                          });
                        }}
                        className="text-blue-400 hover:text-blue-300 p-1 rounded hover:bg-blue-400/20"
                        title="Editar Marcador"
                      >
                        <Edit2 size={12} />
                      </button>
                    )}
                    {bpmItem.tick > 0 && (
                      <button 
                        onClick={(e) => { e.stopPropagation(); removeBPMChange(bpmItem.tick); }}
                        className="text-red-400 hover:text-red-300 p-1 rounded hover:bg-red-400/20"
                        title="Eliminar Marcador"
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )});
          })()}
        </div>

        {/* Compas / Time Signatures Subsection */}
        <div className="mt-3 pt-3 border-t border-dark-border/60 space-y-2">
          <div className="flex items-center justify-between text-[10px]">
            <span className="font-bold text-cyan-400 uppercase tracking-wider">Compás (Time Signature)</span>
            <div className="flex items-center gap-1">
              {[
                { label: '4/4', n: 4, d: 4 },
                { label: '3/4', n: 3, d: 4 },
                { label: '6/8', n: 6, d: 8 },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setNewTsNum(String(preset.n));
                    setNewTsDenom(String(preset.d));
                    addTimeSignatureChange(currentTick, preset.n, preset.d);
                  }}
                  title={`Aplicar compás ${preset.label} en tick ${currentTick}`}
                  className="px-1.5 py-0.5 rounded bg-zinc-900 hover:bg-cyan-950/60 border border-dark-border hover:border-cyan-600/50 text-[9px] font-mono font-bold text-zinc-300 hover:text-cyan-300 transition-colors cursor-pointer"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <input
              type="number"
              min={1}
              max={32}
              aria-label="Numerador del compás"
              value={newTsNum}
              onChange={(e) => setNewTsNum(e.target.value)}
              className="w-14 bg-zinc-950 border border-dark-border text-xs font-mono text-center rounded px-1.5 py-1 focus:border-cyan-500 outline-none text-zinc-200"
            />
            <span className="text-zinc-500 font-bold text-xs">/</span>
            <select
              aria-label="Denominador del compás"
              value={newTsDenom}
              onChange={(e) => setNewTsDenom(e.target.value)}
              className="bg-zinc-950 border border-dark-border text-xs font-mono rounded px-2 py-1 focus:border-cyan-500 outline-none text-zinc-200 cursor-pointer flex-grow"
            >
              <option value="2">2 (Blanca)</option>
              <option value="4">4 (Negra)</option>
              <option value="8">8 (Corchea)</option>
              <option value="16">16 (Semicorchea)</option>
            </select>
            <button
              type="button"
              onClick={() => {
                const n = parseInt(newTsNum, 10);
                const d = parseInt(newTsDenom, 10);
                if (Number.isFinite(n) && n >= 1 && Number.isFinite(d)) {
                  addTimeSignatureChange(currentTick, n, d);
                }
              }}
              className="bg-cyan-600 hover:bg-cyan-500 text-white p-1.5 rounded transition-colors cursor-pointer shrink-0"
              title={`Añadir compás en Tick ${currentTick}`}
            >
              <Plus size={14} />
            </button>
          </div>

          <div className="space-y-1 max-h-24 overflow-y-auto pr-1">
            {(() => {
              let activeTsTick = timeSignatures[0]?.tick || 0;
              for (let i = 1; i < timeSignatures.length; i++) {
                if (currentTick >= timeSignatures[i].tick) {
                  activeTsTick = timeSignatures[i].tick;
                } else {
                  break;
                }
              }
              return timeSignatures.map((tsItem) => {
                const isActive = activeTsTick === tsItem.tick;
                return (
                  <div
                    key={tsItem.tick}
                    onClick={() => useChartStore.setState({ currentTick: tsItem.tick })}
                    title="Clic para saltar a este cambio de compás"
                    className={`flex items-center justify-between border rounded px-2 py-1 text-xs cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-cyan-950/35 border-cyan-500/50 text-white'
                        : 'bg-zinc-900 border-dark-border hover:bg-zinc-800'
                    }`}
                  >
                    <span className={`font-mono text-[10px] ${isActive ? 'text-cyan-300' : 'text-zinc-400'}`}>
                      Tick {tsItem.tick}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className={`font-mono font-bold ${isActive ? 'text-cyan-300' : 'text-cyan-400/80'}`}>
                        {tsItem.numerator}/{tsItem.denominator}
                      </span>
                      {tsItem.tick > 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeTimeSignatureChange(tsItem.tick);
                          }}
                          className="text-red-400 hover:text-red-300 p-0.5 rounded hover:bg-red-400/20"
                          title="Eliminar cambio de compás"
                        >
                          <X size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              });
            })()}
          </div>
        </div>

        {/* Secciones ([Events] Clone Hero Practice Markers) */}
        <div className="mt-3 pt-3 border-t border-dark-border/60 space-y-2">
          <div className="flex items-center justify-between text-[10px]">
            <span className="font-bold text-amber-400 uppercase tracking-wider flex items-center gap-1">
              <Flag size={11} />
              Secciones ([Events])
            </span>
          </div>
          <div className="flex flex-wrap gap-1">
            {['Intro', 'Verse', 'Chorus', 'Solo', 'Bridge', 'Outro'].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => addSection(currentTick, preset)}
                title={`Añadir sección "${preset}" en Tick ${currentTick}`}
                className="px-1.5 py-0.5 rounded bg-zinc-900 hover:bg-amber-950/60 border border-dark-border hover:border-amber-500/50 text-[9px] font-semibold text-zinc-300 hover:text-amber-300 transition-colors cursor-pointer"
              >
                +{preset}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={newSectionInput}
              onChange={(e) => setNewSectionInput(e.target.value)}
              placeholder="Ej: Guitar Solo 1"
              className="min-w-0 flex-1 bg-zinc-950 border border-dark-border text-xs rounded px-2 py-1 focus:border-amber-500 outline-none text-zinc-200"
            />
            <button
              type="button"
              onClick={() => addSection(currentTick, newSectionInput)}
              title={`Añadir sección en Tick ${currentTick}`}
              className="bg-amber-600 hover:bg-amber-500 text-black p-1.5 rounded transition-colors cursor-pointer shrink-0"
            >
              <Plus size={14} />
            </button>
          </div>
          {sections.length > 0 && (
            <div className="space-y-1 max-h-24 overflow-y-auto pr-1">
              {sections.map((sec) => (
                <div
                  key={`${sec.tick}-${sec.name}`}
                  onClick={() => setCurrentTick(sec.tick)}
                  className="flex items-center justify-between bg-zinc-900 border border-dark-border hover:bg-zinc-800 rounded px-2 py-1 text-[10px] cursor-pointer"
                >
                  <span className="font-mono text-zinc-400">Tick {sec.tick}</span>
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-amber-300">{sec.name}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeSection(sec.tick);
                      }}
                      className="text-red-400 hover:text-red-300 p-0.5 cursor-pointer"
                      title="Eliminar sección"
                    >
                      <X size={11} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 2. AI Copilot Intelligence Center */}
      <div className="p-4 border-b border-dark-border shrink-0 flex flex-col">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2 text-zinc-300 font-semibold text-xs tracking-wider uppercase">
            <Cpu size={14} className="text-purple-500" />
            <span>AI Copilot (Madmom Engine)</span>
          </div>
          {processingStatus === 'processing' && (
            <RefreshCw size={12} className="text-purple-400 animate-spin" />
          )}
        </div>

        {/* If vocals are active, render lyrics uploader before the AI Trigger */}
        {activeInstrument === 'vocals' && (
          <div className="mb-4 bg-zinc-900/50 p-3 rounded-lg border border-dark-border flex flex-col flex-grow gap-3">
            <div className="flex items-center justify-between border-b border-dark-border pb-2 shrink-0">
              <div className="text-[10px] font-bold text-cyan-400 uppercase tracking-wider">
                Letras de la Canción
              </div>
              <div className="flex bg-zinc-950 p-0.5 rounded border border-dark-border">
                <button
                  onClick={() => setLyricsMode('simple')}
                  className={`px-2 py-0.5 text-[9px] font-bold rounded transition-all ${
                    lyricsMode === 'simple'
                      ? 'bg-cyan-600 text-white shadow'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Texto Plano
                </button>
                <button
                  onClick={() => setLyricsMode('timestamped')}
                  className={`px-2 py-0.5 text-[9px] font-bold rounded transition-all ${
                    lyricsMode === 'timestamped'
                      ? 'bg-cyan-600 text-white shadow'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Estrofas con Segundos
                </button>
              </div>
            </div>

            <label className="shrink-0 block w-full py-1.5 px-3 rounded bg-zinc-800 hover:bg-zinc-700 text-[10px] font-bold text-zinc-200 border border-dark-border text-center cursor-pointer transition-all">
              📁 Subir archivo (.lrc, .srt, .vtt, .txt)
              <input
                type="file"
                accept=".lrc,.srt,.vtt,.txt,text/plain"
                onChange={handleLyricsFileUpload}
                className="hidden"
              />
            </label>

            {lyricsMode === 'simple' ? (
              <div className="flex flex-col flex-grow gap-2">
                <p className="text-[10px] text-dark-muted shrink-0">
                  Sube un .txt o pega la letra en el orden en que se canta, incluidas las repeticiones. Pulsa «Alinear letra con la voz» para obtener los tiempos de cada palabra.
                </p>
                <textarea
                  value={lyricsText}
                  onChange={(e) => setLyricsText(e.target.value)}
                  placeholder="Escribe o edita la letra aquí..."
                  className="w-full flex-grow min-h-[150px] bg-zinc-950 border border-dark-border text-[10px] text-zinc-300 rounded p-2 outline-none resize-none font-mono focus:border-cyan-500"
                />
                <button
                  onClick={handleLocalDSPAnalysis}
                  disabled={processingStatus === 'processing' || !audioFile}
                  className={`w-full shrink-0 py-1.5 px-2 font-bold text-[10px] rounded border transition-all flex items-center justify-center gap-1.5 ${
                    processingStatus === 'processing' || !audioFile
                      ? 'bg-zinc-800 text-zinc-500 border-zinc-700/50 cursor-not-allowed'
                      : 'bg-cyan-700 hover:bg-cyan-600 text-white border-cyan-500/30 active:scale-[0.98] cursor-pointer'
                  }`}
                >
                  <Waves size={12} />
                  {processingStatus === 'processing' ? 'Analizando audio...' : 'Detectar Picos Vocales (DSP Offline)'}
                </button>
              </div>
            ) : (
              <div className="flex flex-col flex-grow gap-2">
                <p className="text-[10px] text-dark-muted shrink-0">
                  Sube un <code className="text-cyan-400 bg-zinc-950 px-1 py-0.2 rounded font-mono">.lrc</code>, <code className="text-cyan-400 bg-zinc-950 px-1 py-0.2 rounded font-mono">.srt</code> o <code className="text-cyan-400 bg-zinc-950 px-1 py-0.2 rounded font-mono">.vtt</code>, o pega líneas como <code className="text-cyan-400 bg-zinc-950 px-1 py-0.2 rounded font-mono">[00:12.50] hola mundo</code>.
                </p>
                <textarea
                  value={lyricsText}
                  onChange={(e) => setLyricsText(e.target.value)}
                  placeholder="Ejemplo:&#10;[00:12.50] lo mejor de esta vida&#10;[00:18.00] se me escapa volando"
                  className="w-full flex-grow min-h-[150px] bg-zinc-950 border border-dark-border text-[10px] text-zinc-300 rounded p-2 outline-none resize-none font-mono focus:border-cyan-500"
                />
                <button
                  onClick={handleSyncTimestampedLyrics}
                  className="w-full shrink-0 py-1.5 px-2 bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 text-white font-bold text-[10px] rounded border border-cyan-400/20 active:scale-[0.98] transition-all flex items-center justify-center gap-1"
                >
                  ⚡ Sincronizar Estrofas en el Editor{parsedTimestampedStanzas.length > 0 ? ` (${parsedTimestampedStanzas.length})` : ''}
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={handleTriggerAI}
              disabled={processingStatus === 'processing' || !audioFile}
              title="Usa la pista vocal para situar cada palabra en el karaoke."
              className={`w-full shrink-0 py-1.5 px-2 font-bold text-[10px] rounded border transition-all flex items-center justify-center gap-1.5 ${
                processingStatus === 'processing' || !audioFile
                  ? 'bg-zinc-800 text-zinc-500 border-zinc-700/50 cursor-not-allowed'
                  : 'bg-purple-600 hover:bg-purple-500 text-white border-purple-400/30 active:scale-[0.98] cursor-pointer'
              }`}
            >
              <Sparkles size={12} />
              {processingStatus === 'processing'
                ? 'Alineando voces con IA...'
                : lyricsText.trim()
                  ? 'Alinear letra con la voz'
                  : 'Transcribir Voces con IA (Demucs + Whisper)'}
            </button>

            {/* Synchronized Vocal Words & Phrase Editor */}
            {vocalTimelineNotes.length > 0 && (
              <div className="pt-2 border-t border-dark-border/60 space-y-1.5">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-bold text-cyan-300 uppercase tracking-wider">
                    Línea Lírica ({vocalTimelineNotes.length})
                  </span>
                  <span className="text-[9px] text-dark-muted">I = Inicio · F = Fin frase</span>
                </div>
                <div className="max-h-44 overflow-y-auto space-y-1 pr-0.5">
                  {vocalTimelineNotes.map((vNote) => {
                    const secLabel = tickToSeconds(vNote.tick, bpms, activeTicksPerBeat).toFixed(1);
                    return (
                      <div
                        key={vNote.id}
                        className="flex items-center gap-1 bg-zinc-950/90 border border-zinc-800 rounded px-1.5 py-1 text-[10px]"
                      >
                        <button
                          type="button"
                          onClick={() => setCurrentTick(vNote.tick)}
                          title={`Ir al tick ${vNote.tick} (${secLabel}s)`}
                          className="font-mono text-[9px] text-cyan-400 hover:text-cyan-200 shrink-0 px-1 py-0.5 rounded bg-cyan-950/40 cursor-pointer"
                        >
                          {secLabel}s{vNote.vocalPitch != null && ` · MIDI ${vNote.vocalPitch}`}
                        </button>
                        <input
                          type="text"
                          placeholder="Letra"
                          defaultValue={vNote.lyric ?? ''}
                          key={`${vNote.id}-${vNote.lyric || ''}`}
                          onBlur={(e) => {
                            const nextVal = e.target.value.trim();
                            if (nextVal && nextVal !== (vNote.lyric || '')) {
                              updateNoteLyric(vNote.id, nextVal);
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              (e.target as HTMLInputElement).blur();
                            }
                          }}
                          className="min-w-0 flex-1 bg-zinc-900 border border-zinc-800 focus:border-cyan-500 rounded px-1.5 py-0.5 text-[10px] text-zinc-100 outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => toggleVocalPhraseMarker(vNote.id, 'phraseStart')}
                          title="Marcar Inicio de Frase (phrase_start)"
                          className={`px-1 py-0.5 rounded text-[9px] font-bold cursor-pointer ${
                            vNote.phraseStart
                              ? 'bg-emerald-600 text-white'
                              : 'bg-zinc-900 text-zinc-500 hover:text-zinc-200'
                          }`}
                        >
                          I
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleVocalPhraseMarker(vNote.id, 'phraseEnd')}
                          title="Marcar Fin de Frase (phrase_end)"
                          className={`px-1 py-0.5 rounded text-[9px] font-bold cursor-pointer ${
                            vNote.phraseEnd
                              ? 'bg-amber-600 text-white'
                              : 'bg-zinc-900 text-zinc-500 hover:text-zinc-200'
                          }`}
                        >
                          F
                        </button>
                        <button
                          type="button"
                          onClick={() => removeNote(vNote.id)}
                          title="Eliminar sílaba"
                          className="text-zinc-500 hover:text-rose-400 p-0.5 cursor-pointer"
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {activeInstrument !== 'vocals' && (
          <>
            <div className="mb-3 space-y-3 bg-zinc-900/50 p-3 rounded-lg border border-dark-border">
              {/* Source Mode Toggle: Isolated Stem vs Demucs */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Fuente IA</span>
                <div className="flex bg-zinc-950 p-0.5 rounded border border-dark-border">
                  <button
                    type="button"
                    onClick={() => setAiSourceMode('stem')}
                    className={`px-2 py-0.5 text-[9px] font-bold rounded transition-all cursor-pointer ${
                      aiSourceMode === 'stem'
                        ? 'bg-purple-600 text-white shadow'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Stem aislado
                  </button>
                  <button
                    type="button"
                    onClick={() => setAiSourceMode('demucs')}
                    className={`px-2 py-0.5 text-[9px] font-bold rounded transition-all cursor-pointer ${
                      aiSourceMode === 'demucs'
                        ? 'bg-purple-600 text-white shadow'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Auto Demucs
                  </button>
                </div>
              </div>

              {aiSourceMode === 'stem' ? (
                <div>
                  <span className="text-[10px] text-zinc-300 font-medium block mb-1">
                    Stem de {activeInstrument === 'drums' ? 'Batería' : activeInstrument === 'bass' ? 'Bajo' : 'Guitarra'}
                  </span>
                  <p className="text-[9px] text-dark-muted mb-2 leading-tight">
                    Sube la pista aislada para detección rápida sin ejecutar separación neuronal.
                  </p>
                  <label className="block w-full py-2 px-3 rounded bg-zinc-950 border border-dark-border border-dashed hover:border-purple-500 hover:text-purple-400 text-[10px] font-bold text-zinc-400 text-center cursor-pointer transition-all">
                    {stemFile ? `🎵 ${stemFile.name}` : '📁 Seleccionar Stem (.mp3, .wav, .ogg)'}
                    <input
                      type="file"
                      accept=".mp3,.wav,.ogg"
                      key={`${sessionEpoch}-${activeInstrument}`}
                      onChange={(e) => setStemFile(e.target.files?.[0] || null)}
                      className="hidden"
                    />
                  </label>
                </div>
              ) : (
                <p className="text-[9px] text-purple-300/80 bg-purple-950/20 border border-purple-900/30 rounded p-2 leading-tight">
                  El worker Celery separará el audio maestro en 6 pistas usando <strong>Demucs (htdemucs_6s)</strong>: guitarra aislada, bajo, batería, voz y acompañamiento (con caché por canción).
                </p>
              )}

              {/* Genre Profile & Sensitivity */}
              <div className="pt-1 border-t border-dark-border/60 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[10px]">
                  <span className="text-dark-muted shrink-0">Género / Estilo</span>
                  <select
                    value={aiGenre}
                    onChange={(e) => setAiGenre(e.target.value)}
                    title="Calibra densidad rítmica, filtro de ruido y acordes según el estilo de la canción"
                    className="bg-zinc-900 border border-zinc-700/80 rounded px-1.5 py-0.5 text-[10px] text-zinc-200 focus:outline-none focus:border-purple-500 max-w-[155px]"
                  >
                    {AI_GENRE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-dark-muted">Sensibilidad IA</span>
                    <span className="font-mono text-zinc-300">
                      {aiSensitivity}% · <strong className="uppercase text-purple-400">{activeDifficulty}</strong>
                    </span>
                  </div>
                  <input
                    type="range"
                    min={20}
                    max={100}
                    step={5}
                    value={aiSensitivity}
                    onChange={(e) => setAiSensitivity(Number(e.target.value))}
                    className="w-full h-1 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-purple-500"
                  />
                </div>
              </div>
            </div>

            {/* Trigger analysis buttons */}
            <div className="space-y-2">
              <button
                onClick={handleTriggerAI}
                disabled={processingStatus === 'processing' || (aiSourceMode === 'stem' ? !stemFile : !audioFile)}
                className={`w-full py-2 px-3 rounded-lg flex items-center justify-center gap-2 text-xs font-bold transition-all ${
                  processingStatus === 'processing'
                    ? 'bg-purple-950/40 border border-purple-800 text-purple-400 cursor-not-allowed'
                    : (aiSourceMode === 'stem' ? !stemFile : !audioFile)
                      ? 'bg-zinc-800 text-zinc-500 cursor-not-allowed border border-zinc-700/50'
                      : 'bg-purple-600 hover:bg-purple-700 text-white shadow-lg shadow-purple-600/10 active:scale-[0.98] cursor-pointer'
                }`}
              >
                <Sparkles size={14} />
                {processingStatus === 'processing'
                  ? 'Analizando audio...'
                  : aiSourceMode === 'demucs'
                    ? 'Separar con Demucs y Generar Notas'
                    : 'Autogenerar Notas con IA'}
              </button>

              <button
                onClick={handleLocalDSPAnalysis}
                disabled={processingStatus === 'processing' || (!stemFile && !audioFile)}
                title="Analiza transientes en tu navegador sin depender del servidor FastAPI"
                className={`w-full py-1.5 px-3 rounded-lg flex items-center justify-center gap-2 text-[11px] font-bold border transition-all ${
                  processingStatus === 'processing' || (!stemFile && !audioFile)
                    ? 'bg-zinc-900 text-zinc-500 border-zinc-800 cursor-not-allowed'
                    : 'bg-zinc-900 hover:bg-zinc-800 text-blue-400 hover:text-blue-300 border-blue-900/50 active:scale-[0.98] cursor-pointer'
                }`}
              >
                <Waves size={13} />
                Analizar localmente (DSP Offline)
              </button>

              <button
                type="button"
                onClick={() => {
                  const ok = generateDifficultiesFromExpert();
                  if (!ok) {
                    Swal.fire({
                      title: 'Faltan notas en Expert',
                      text: 'Primero genera o dibuja notas en la dificultad EXPERT de este instrumento para poder derivar Hard, Medium y Easy.',
                      icon: 'info',
                      background: '#09090b',
                      color: '#f4f4f5',
                      confirmButtonColor: '#8b5cf6',
                    });
                    return;
                  }
                  const updated = useChartStore.getState().notes.filter((n) => n.instrument === activeInstrument);
                  const countByDiff = (d: string) => updated.filter((n) => n.difficulty === d).length;
                  Swal.fire({
                    title: 'Dificultades Generadas',
                    text: `Expert: ${countByDiff('expert')} · Hard: ${countByDiff('hard')} · Medium: ${countByDiff('medium')} · Easy: ${countByDiff('easy')}`,
                    icon: 'success',
                    timer: 2600,
                    showConfirmButton: false,
                    background: '#09090b',
                    color: '#f4f4f5',
                  });
                }}
                disabled={!notes.some((n) => n.instrument === activeInstrument && n.difficulty === 'expert')}
                title="Reduce automáticamente la pista Expert en Hard (5c), Medium (4c) y Easy (3c) con un clic"
                className={`w-full py-1.5 px-3 rounded-lg flex items-center justify-center gap-2 text-[11px] font-bold border transition-all ${
                  !notes.some((n) => n.instrument === activeInstrument && n.difficulty === 'expert')
                    ? 'bg-zinc-900 text-zinc-500 border-zinc-800 cursor-not-allowed'
                    : 'bg-zinc-900 hover:bg-zinc-800 text-emerald-400 hover:text-emerald-300 border-emerald-900/50 active:scale-[0.98] cursor-pointer'
                }`}
              >
                <Layers size={13} />
                Generar H / M / E desde Expert
              </button>
            </div>
          </>
        )}

            {/* Detected BPM suggestion banner */}
            {detectedBpm !== null && Math.abs(detectedBpm - (bpms[0]?.bpm ?? 120)) >= 2 && (
              <div className="mt-3 bg-blue-950/30 border border-blue-800/50 rounded-lg p-2 flex items-center justify-between gap-2 text-[10px]">
                <span className="text-blue-200">
                  BPM detectado: <strong className="font-mono text-white">{detectedBpm}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setBpm(detectedBpm);
                    setDetectedBpm(null);
                  }}
                  className="px-2 py-0.5 rounded bg-blue-600 hover:bg-blue-500 text-white font-bold transition-colors cursor-pointer"
                >
                  Aplicar BPM
                </button>
              </div>
            )}

            {/* AI Recommendations Dashboard */}
            <div className="mt-4 flex flex-col">
              <div className="flex items-center justify-between mb-1.5 gap-1">
                <span className="text-[10px] font-bold text-dark-muted uppercase tracking-wider">
                  Sugerencias ({visibleSuggestions.length}/{aiSuggestions.length})
                </span>
                {aiSuggestions.length > 0 && (
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => acceptAllSuggestions(minConfidence)}
                      disabled={visibleSuggestions.length === 0}
                      className="text-[10px] font-bold text-purple-400 hover:text-white transition-all bg-purple-950/40 hover:bg-purple-600 px-2 py-0.5 rounded border border-purple-800/40 cursor-pointer active:scale-95 disabled:opacity-40"
                      title="Aceptar y agregar las sugerencias filtradas a la pista"
                    >
                      Aceptar ({visibleSuggestions.length})
                    </button>
                    <button
                      onClick={clearSuggestions}
                      className="text-[10px] font-bold text-zinc-400 hover:text-rose-300 transition-all bg-zinc-900 hover:bg-rose-950/40 px-1.5 py-0.5 rounded border border-dark-border cursor-pointer"
                      title="Descartar todas las sugerencias"
                    >
                      Limpiar
                    </button>
                  </div>
                )}
              </div>

              {aiSuggestions.length > 0 && (
                <div className="mb-2 flex items-center gap-2 text-[9px] text-dark-muted">
                  <span className="shrink-0">Confianza ≥ {(minConfidence * 100).toFixed(0)}%</span>
                  <input
                    type="range"
                    min={0.3}
                    max={0.95}
                    step={0.05}
                    value={minConfidence}
                    onChange={(e) => setMinConfidence(Number(e.target.value))}
                    className="w-full h-1 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-purple-500"
                  />
                </div>
              )}

              <div className="space-y-2 max-h-48 overflow-y-auto pr-1 flex-grow">
                {visibleSuggestions.length === 0 ? (
                  <div className="border border-dashed border-dark-border rounded-lg p-4 text-center text-xs text-dark-muted flex flex-col items-center justify-center gap-2">
                    <Activity size={18} className="text-dark-muted opacity-40 animate-pulse" />
                    <span>
                      {aiSuggestions.length === 0
                        ? 'No hay sugerencias de notas listas. Ejecuta el análisis de IA o DSP local.'
                        : 'Ninguna sugerencia supera el filtro de confianza actual.'}
                    </span>
                  </div>
                ) : (
                  visibleSuggestions.map((sug) => (
                    <div 
                      key={sug.id}
                      onClick={() => setCurrentTick(sug.tick)}
                      title="Clic para saltar al Tick en el editor"
                      className="bg-zinc-900 border border-dark-border rounded-lg p-2 flex items-center justify-between gap-2 group hover:border-purple-600/40 transition-colors cursor-pointer"
                    >
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] bg-purple-950 text-purple-400 px-1 py-0.2 rounded font-mono font-semibold shrink-0">
                            Tick {sug.tick}
                          </span>
                          <span className="text-[10px] font-bold text-zinc-300 truncate">
                            {sug.reason}
                          </span>
                        </div>
                        <span className="text-[9px] text-dark-muted">
                          Carril {sug.lane === 7 ? 'Open' : sug.lane + 1} · Confianza: {(sug.confidence * 100).toFixed(0)}%
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            acceptAISuggestion(sug.id);
                          }}
                          className="p-1 rounded bg-purple-950/40 hover:bg-purple-600 text-purple-400 hover:text-white transition-colors cursor-pointer"
                          title="Aceptar nota y agregar a pista"
                        >
                          <Check size={12} />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            dismissAISuggestion(sug.id);
                          }}
                          className="p-1 rounded bg-zinc-800 hover:bg-rose-600 text-zinc-400 hover:text-white transition-colors cursor-pointer"
                          title="Descartar sugerencia"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {filteredWarnings.length > 0 && (
              <div className="mt-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold text-amber-400 uppercase tracking-wider flex items-center gap-1">
                    <AlertTriangle size={11} /> QA y Alertas ({filteredWarnings.length})
                  </span>
                  {hasFixableQaIssues && (
                    <button
                      type="button"
                      onClick={handleAutoFixChart}
                      className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-950/50 hover:bg-emerald-700 text-emerald-300 hover:text-white border border-emerald-700/40 transition-colors cursor-pointer"
                      title="Recortar sustains solapados y limpiar frases vacías"
                    >
                      Auto-Corregir
                    </button>
                  )}
                </div>
                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                  {filteredWarnings.map((warn) => {
                    const style =
                      warn.severity === 'error'
                        ? 'bg-rose-950/25 border-rose-900/50 text-rose-200 hover:border-rose-600/60'
                        : warn.severity === 'info'
                          ? 'bg-blue-950/25 border-blue-900/50 text-blue-200 hover:border-blue-600/60'
                          : 'bg-amber-950/20 border-amber-900/40 text-amber-200 hover:border-amber-600/60';
                    const iconColor =
                      warn.severity === 'error'
                        ? 'text-rose-400'
                        : warn.severity === 'info'
                          ? 'text-blue-400'
                          : 'text-amber-400';

                    return (
                      <button
                        type="button"
                        key={warn.id}
                        onClick={() => setCurrentTick(warn.tick)}
                        title="Clic para ir al tick en el editor"
                        className={`w-full text-left border rounded-lg px-2.5 py-1.5 text-[10px] flex items-start gap-1.5 transition-colors cursor-pointer ${style}`}
                      >
                        <AlertTriangle size={11} className={`${iconColor} shrink-0 mt-0.5`} />
                        <span>{warn.message}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
      </div>

      {/* 3. Real-time Clear Panel */}
      <div className="p-4 bg-zinc-950/50 shrink-0 mt-auto">
        <button
          onClick={clearNotes}
          className="w-full py-1.5 rounded-lg border border-red-900/50 hover:bg-red-950/20 text-red-400 hover:text-red-300 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
        >
          <Trash2 size={13} /> Limpiar todo el Chart
        </button>
      </div>

    </div>
  );
};
