import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Toolbar } from './features/editor/components/Toolbar';
import { Sidebar } from './features/editor/components/Sidebar';
import { ChartCanvas } from './features/editor/components/ChartCanvas';
import { NoteTypePalette } from './features/editor/components/NoteTypePalette';
import { KeyboardLegend } from './features/editor/components/KeyboardLegend';
import { useChartStore } from './store/useChartStore';
import { Disc, Music4, Cpu, Cloud, CloudOff, RefreshCw, Upload, Download, FileCode2 } from 'lucide-react';
import { MetadataModal } from './features/editor/components/MetadataModal';
import { APIClient } from './core/api';
import { exportToChartFile, generateSongIniContent } from './core/chartExporter';
import { parseChartFile } from './core/chartImporter';
import Swal from 'sweetalert2';

const HEALTHCHECK_INTERVAL_MS = 15_000;

const App: React.FC = () => {
  const { 
    notes, 
    activeInstrument, 
    activeDifficulty, 
    bpm, 
    songName, 
    audioFile, 
    metadata, 
    processingJobId, 
    setAudioFile,
    setBpm,
    importChartData,
    coverFile,
    videoFile
  } = useChartStore();
  
  const [isMetadataOpen, setIsMetadataOpen] = useState(false);
  const [bpmDraft, setBpmDraft] = useState(String(bpm));
  const [apiHealth, setApiHealth] = useState<{
    state: 'checking' | 'connected' | 'offline';
    pipelineReady: boolean;
    detail?: string;
  }>({
    state: 'checking',
    pipelineReady: false,
  });

  const currentChartNotes = notes.filter(n => n.instrument === activeInstrument && n.difficulty === activeDifficulty);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const chartInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setBpmDraft(String(bpm));
  }, [bpm]);

  const runHealthCheck = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setApiHealth({
        state: 'offline',
        pipelineReady: false,
        detail: 'Navegador sin conexión',
      });
      return;
    }

    setApiHealth(prev => ({ ...prev, state: prev.state === 'connected' ? 'connected' : 'checking' }));
    const result = await APIClient.checkHealth();
    setApiHealth({
      state: result.connected ? 'connected' : 'offline',
      pipelineReady: result.pipelineReady,
      detail: result.detail,
    });
  }, []);

  useEffect(() => {
    runHealthCheck();
    const intervalId = setInterval(runHealthCheck, HEALTHCHECK_INTERVAL_MS);
    window.addEventListener('online', runHealthCheck);
    window.addEventListener('offline', runHealthCheck);

    return () => {
      clearInterval(intervalId);
      window.removeEventListener('online', runHealthCheck);
      window.removeEventListener('offline', runHealthCheck);
    };
  }, [runHealthCheck]);

  const commitBpmDraft = () => {
    const parsed = parseFloat(bpmDraft);
    if (Number.isFinite(parsed) && parsed > 0) {
      setBpm(parsed);
    } else {
      setBpmDraft(String(bpm));
    }
  };

  const handleAudioUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setAudioFile(file);
    }
  };

  const handleChartImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = parseChartFile(text);
      if (parsed.notes.length === 0) {
        Swal.fire({
          title: 'Chart Vacío',
          text: 'No se encontraron notas o letras válidas en el archivo .chart seleccionado.',
          icon: 'warning',
          background: '#09090b',
          color: '#f4f4f5',
          confirmButtonColor: '#8b5cf6',
        });
        return;
      }

      importChartData(parsed);
      Swal.fire({
        title: 'Chart Importado',
        text: `Se cargaron ${parsed.notes.length} notas/eventos a ${parsed.bpm} BPM (Resolución ${parsed.ticksPerBeat}).`,
        icon: 'success',
        background: '#09090b',
        color: '#f4f4f5',
        confirmButtonColor: '#8b5cf6',
      });
    } catch (err) {
      console.error('Failed to import .chart file:', err);
      Swal.fire({
        title: 'Error al Importar',
        text: 'No se pudo leer el archivo .chart.',
        icon: 'error',
        background: '#09090b',
        color: '#f4f4f5',
        confirmButtonColor: '#8b5cf6',
      });
    }
  };

  const handleExportChart = async (customMeta?: typeof metadata) => {
    try {
      const activeMeta = customMeta || metadata;
      const JSZip = (await import('jszip')).default;
      const zip = new JSZip();

      // 1. Generate notes.chart
      const chartContent = exportToChartFile(notes, bpm, activeMeta, activeDifficulty);
      zip.file("notes.chart", chartContent);

      // 2. Generate song.ini metadata file using customized fields
      const songIniContent = generateSongIniContent(notes, bpm, activeMeta);
      zip.file("song.ini", songIniContent);

      // 2b. Package Album Cover Art (album.png) with client-side canvas resizing to 512x512
      if (coverFile) {
        try {
          const resizePromise = () => new Promise<Blob>((resolve) => {
            const img = new Image();
            const coverObjectUrl = URL.createObjectURL(coverFile);
            img.src = coverObjectUrl;
            img.onload = () => {
              URL.revokeObjectURL(coverObjectUrl);
              const canvas = document.createElement('canvas');
              canvas.width = 512;
              canvas.height = 512;
              const ctx = canvas.getContext('2d');
              if (ctx) {
                // Center-crop and scale to 512x512
                const size = Math.min(img.width, img.height);
                const offsetX = (img.width - size) / 2;
                const offsetY = (img.height - size) / 2;
                ctx.drawImage(img, offsetX, offsetY, size, size, 0, 0, 512, 512);
                canvas.toBlob((blob) => {
                  resolve(blob || coverFile);
                }, 'image/png');
              } else {
                resolve(coverFile);
              }
            };
            img.onerror = () => {
              URL.revokeObjectURL(coverObjectUrl);
              resolve(coverFile);
            };
          });
          
          const coverBlob = await resizePromise();
          const coverData = await coverBlob.arrayBuffer();
          zip.file("album.png", coverData);
          console.log("Successfully optimized and packed album.png!");
        } catch (err) {
          console.error("Failed to compress/resize album cover. Packing original.", err);
          const coverData = await coverFile.arrayBuffer();
          zip.file("album.png", coverData);
        }
      }

      // 2c. Package Background Video (video.mp4) directly
      if (videoFile) {
        try {
          const videoData = await videoFile.arrayBuffer();
          const ext = videoFile.name.split('.').pop() || 'mp4';
          zip.file(`video.${ext}`, videoData);
          console.log(`Successfully packed video.${ext}!`);
        } catch (err) {
          console.error("Failed to pack video file", err);
        }
      }

      // 3. Dynamic audio embed: Fetch high-fidelity song.ogg from backend if processed, else fall back to local file
      let audioData: ArrayBuffer | null = null;
      let isOgg = false;

      if (processingJobId && !processingJobId.startsWith('mock') && !processingJobId.startsWith('api-')) {
        try {
          audioData = await APIClient.downloadStem(processingJobId, 'song');
          isOgg = true;
          console.log("Successfully fetched song.ogg from backend Celery MSS output!");
        } catch (err) {
          console.warn("FastAPI offline or failed to fetch song.ogg, falling back to original upload.", err);
        }
      }

      if (!isOgg && audioFile) {
        audioData = await audioFile.arrayBuffer();
      }

      if (audioData) {
        const ext = isOgg ? 'ogg' : (audioFile?.name.split('.').pop() || 'mp3');
        zip.file(`song.${ext}`, audioData);
      }

      // 4. Generate the ZIP blob and trigger browser download with standardized filename
      const zipFileName = `${activeMeta.name} - ${activeMeta.artist}`;
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(zipBlob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${zipFileName}.zip`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error("Failed to generate Clone Hero song folder zip", err);
      Swal.fire({
        title: 'Error de Exportación',
        text: 'Error al generar la carpeta del chart. Asegúrate de tener cargada una canción.',
        icon: 'error',
        background: '#09090b',
        color: '#f4f4f5',
        confirmButtonColor: '#8b5cf6',
      });
    }
  };

  return (
    <div className="flex flex-col h-screen w-screen bg-dark-bg font-sans overflow-hidden select-none">
      
      {/* Premium Header */}
      <header className="h-12 bg-zinc-950 border-b border-dark-border px-4 flex items-center justify-between gap-4 z-10 shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="h-7 w-7 rounded-lg bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center glow-blue text-white shadow-lg">
            <Disc size={15} className="animate-spin" style={{ animationDuration: '4s' }} />
          </div>
          <div className="flex flex-col">
            <span className="text-xs font-black uppercase tracking-wider text-zinc-100">Mooncharts</span>
            <span className="text-[9px] font-medium text-dark-muted -mt-0.5">ESTILO MOONSCRAPER PRO CHART EDITOR</span>
          </div>
        </div>

        {/* Dynamic Project Status Pills */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 px-2 py-0.8 rounded-full bg-zinc-900 border border-dark-border text-[10px] text-dark-muted">
            <Music4 size={11} className="text-blue-500" />
            <span>Pista: <strong className="text-zinc-200">{songName}</strong></span>
          </div>
          <label
            className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-zinc-900 border border-dark-border focus-within:border-blue-500 text-[10px] text-dark-muted transition-colors"
            title="Editar tempo (20 - 400 BPM)"
          >
            <span>BPM:</span>
            <input
              type="number"
              min={20}
              max={400}
              step={0.5}
              aria-label="BPM de la canción"
              value={bpmDraft}
              onChange={(e) => setBpmDraft(e.target.value)}
              onBlur={commitBpmDraft}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  commitBpmDraft();
                  e.currentTarget.blur();
                } else if (e.key === 'Escape') {
                  setBpmDraft(String(bpm));
                  e.currentTarget.blur();
                }
              }}
              className="w-12 bg-transparent text-zinc-100 font-bold font-mono text-[11px] text-center focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
            />
          </label>
          <div className="flex items-center gap-1.5 px-2 py-0.8 rounded-full bg-zinc-900 border border-dark-border text-[10px] text-dark-muted">
            <span>Notas en Pista: <strong className="text-zinc-200">{currentChartNotes.length}</strong></span>
          </div>
        </div>

        {/* Load & Export Actions */}
        <div className="flex items-center gap-2.5">
          <input 
            type="file" 
            ref={fileInputRef} 
            onChange={handleAudioUpload} 
            accept=".mp3,.wav" 
            className="hidden" 
          />
          <input
            type="file"
            ref={chartInputRef}
            onChange={handleChartImport}
            accept=".chart"
            className="hidden"
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-dark-border text-[11px] font-bold text-zinc-300 hover:text-white transition-all active:scale-95 cursor-pointer"
            title="Cargar archivo MP3 o WAV"
          >
            <Upload size={13} className="text-blue-400" />
            <span>Cargar MP3/WAV</span>
          </button>

          <button
            onClick={() => chartInputRef.current?.click()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-dark-border text-[11px] font-bold text-zinc-300 hover:text-white transition-all active:scale-95 cursor-pointer"
            title="Importar archivo notes.chart existente"
          >
            <FileCode2 size={13} className="text-purple-400" />
            <span>Importar .chart</span>
          </button>
          
          <button
            onClick={() => setIsMetadataOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-[11px] font-bold text-white shadow-lg shadow-emerald-600/15 transition-all active:scale-95 glow-green cursor-pointer"
            title="Personalizar propiedades y exportar como carpeta Clone Hero"
          >
            <Download size={13} />
            <span>Exportar Carpeta</span>
          </button>
        </div>

        {/* API connection state */}
        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            onClick={runHealthCheck}
            title={apiHealth.detail ? `Estado: ${apiHealth.detail} (clic para verificar)` : 'Clic para verificar conexión con FastAPI'}
            className={`flex items-center gap-1.5 px-2 py-0.5 rounded-md font-semibold text-[10px] border transition-colors cursor-pointer ${
              apiHealth.state === 'connected'
                ? 'text-emerald-400 bg-emerald-950/20 border-emerald-900/40 hover:bg-emerald-950/40'
                : apiHealth.state === 'checking'
                  ? 'text-amber-400 bg-amber-950/20 border-amber-900/40'
                  : 'text-rose-400 bg-rose-950/20 border-rose-900/40 hover:bg-rose-950/40'
            }`}
          >
            {apiHealth.state === 'connected' ? (
              <>
                <Cloud size={11} /> FastAPI Conectado
              </>
            ) : apiHealth.state === 'checking' ? (
              <>
                <RefreshCw size={11} className="animate-spin" /> Verificando FastAPI...
              </>
            ) : (
              <>
                <CloudOff size={11} /> FastAPI Desconectado
              </>
            )}
          </button>

          <div
            className={`flex items-center gap-1.5 px-2 py-0.5 rounded-md font-semibold text-[10px] border ${
              apiHealth.state === 'connected' && apiHealth.pipelineReady
                ? 'text-purple-400 bg-purple-950/20 border-purple-900/40'
                : 'text-zinc-400 bg-zinc-900/60 border-dark-border'
            }`}
          >
            <Cpu size={11} />
            {apiHealth.state === 'connected' && apiHealth.pipelineReady
              ? 'Madmom/Demucs Pipeline Ready'
              : 'Pipeline Offline'}
          </div>
        </div>
      </header>

      {/* Editor Main Area */}
      <div className="flex flex-row flex-grow w-full h-0 relative">
        <div className="flex flex-col flex-grow h-full overflow-hidden relative">
          {/* Main Controls Panel (Vite + Toolbar) */}
          <Toolbar />
          
          {/* Timeline canvas drawing frame */}
          <div className="relative w-full flex-grow flex flex-row overflow-hidden bg-dark-bg">
            <NoteTypePalette />
            <ChartCanvas />
            
            {/* Keyboard short legend panel */}
            <KeyboardLegend />
          </div>
        </div>

        {/* Stems mixers & AI recommendation board */}
        <Sidebar />
      </div>

      {/* Modal interactivo de personalización de metadatos */}
      <MetadataModal 
        isOpen={isMetadataOpen} 
        onClose={() => setIsMetadataOpen(false)} 
        onConfirmExport={handleExportChart} 
      />

    </div>
  );
};

export default App;
