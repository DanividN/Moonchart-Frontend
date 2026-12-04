import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Toolbar } from './features/editor/components/Toolbar';
import { Sidebar } from './features/editor/components/Sidebar';
import { ChartCanvas } from './features/editor/components/ChartCanvas';
import { NoteTypePalette } from './features/editor/components/NoteTypePalette';
import { KeyboardLegend } from './features/editor/components/KeyboardLegend';
import { useChartStore } from './store/useChartStore';
import {
  Disc, Music4, Cpu, Cloud, CloudOff, RefreshCw, Upload, Download,
  FileCode2, FilePlus2, Save, FolderOpen, Menu, X, User
} from 'lucide-react';
import { MetadataModal } from './features/editor/components/MetadataModal';
import { CloudProjectsModal } from './features/editor/components/CloudProjectsModal';
import { HoverTip } from './features/editor/components/HoverTip';
import { APIClient, AuthenticationError, SESSION_EVENT } from './core/api';
import { audioEngine } from './core/audio/audioEngine';
import { exportToChartFile, generateSongIniContent } from './core/chartExporter';
import { parseChartFile } from './core/chartImporter';
import { exportToMidiFile } from './core/midi/midiExporter';
import { parseMidiFile } from './core/midi/midiImporter';
import { getBPMAtTick, getTimeSignatureAtTick } from './core/utils/timeUtils';
import { AccountLinkDialog, readAccountLink } from './features/editor/components/AccountControls';
import Swal from 'sweetalert2';

const HEALTHCHECK_INTERVAL_MS = 15_000;

const App: React.FC = () => {
  const { 
    notes, 
    activeInstrument, 
    activeDifficulty, 
    bpm,
    bpms,
    timeSignatures,
    sections,
    quantization,
    ticksPerBeat,
    currentTick,
    songName, 
    audioFile, 
    metadata,
    lyricsText,
    aiSuggestions,
    hasUnsavedChanges,
    processingJobId,
    authUser,
    draftStorageFailed,
    draftOwner,
    isAuthModalOpen,
    setAudioFile,
    setBpm,
    setAuthUser,
    setAuthModalOpen,
    markSaved,
    importChartData,
    coverFile,
    videoFile
  } = useChartStore();
  
  const [isMetadataOpen, setIsMetadataOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [accountLink, setAccountLink] = useState(readAccountLink);
  const [editorKey, setEditorKey] = useState(0);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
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
  const projectInputRef = useRef<HTMLInputElement>(null);
  const chartInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setBpmDraft(String(bpm));
  }, [bpm, draftOwner]);

  // Debounced autosave to localStorage for all exported project fields (even before the first note)
  useEffect(() => {
    if (!ready || !hasUnsavedChanges) return;
    const timer = setTimeout(() => {
      useChartStore.getState().persistDraft();
    }, 1000);
    return () => clearTimeout(timer);
  }, [ready, authUser, notes, bpms, timeSignatures, sections, metadata, quantization, lyricsText, aiSuggestions, hasUnsavedChanges]);

  // Warn before closing tab if there are unsaved changes
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!hasUnsavedChanges) return;
      useChartStore.getState().persistDraft();
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges]);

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

  useEffect(() => {
    let active = true;
    let version = 0;
    let initial = true;
    try { localStorage.removeItem('mooncharts_auth_token'); } catch { /* Private browsing */ }
    const expire = () => {
      setAuthUser(null);
      useChartStore.setState({ isAuthModalOpen: true, authNotice: 'La sesión caducó. Vuelve a entrar para continuar con tu proyecto.' });
    };
    const sync = async (signedOut = false) => {
      const request = ++version;
      const previous = APIClient.accountId;
      try {
        const user = await APIClient.getMe();
        if (!active || request !== version || previous !== APIClient.accountId) return;
        APIClient.accountId = user.id;
        useChartStore.getState().restoreWorkspace(user, initial);
      } catch (err) {
        if (!active || request !== version || previous !== APIClient.accountId) return;
        if (initial || err instanceof AuthenticationError) {
          APIClient.accountId = null;
          const current = useChartStore.getState();
          if (initial || signedOut || !current.draftOwner) current.restoreWorkspace(null, initial);
          else if (current.authUser) expire();
        }
      } finally {
        if (active && request === version) { initial = false; setReady(true); }
      }
    };
    void sync();
    const refresh = () => { void sync(); };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== SESSION_EVENT) return;
      const action = event.newValue?.split(':')[0] ?? '';
      void sync(['logout', 'logout-all', 'change-password'].includes(action));
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('online', refresh);
    window.addEventListener('focus', refresh);
    const unsubscribe = APIClient.onUnauthorized(() => {
      version++;
      expire();
    });
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('online', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [setAuthUser]);

  useEffect(() => {
    const capture = () => {
      const link = readAccountLink();
      if (link) {
        setAccountLink(link);
        history.replaceState(history.state, '', location.pathname + location.search);
      }
    };
    capture();
    window.addEventListener('hashchange', capture);
    return () => window.removeEventListener('hashchange', capture);
  }, []);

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
    e.target.value = '';
    if (file) {
      setAudioFile(file);
    }
  };

  const handleProjectLoad = (e: React.ChangeEvent<HTMLInputElement>) => {
    const epoch = useChartStore.getState().sessionEpoch;
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        if (useChartStore.getState().sessionEpoch !== epoch) return;
        const jsonStr = event.target?.result as string;
        if (jsonStr) {
          const success = useChartStore.getState().loadProject(jsonStr);
          if (success) {
            Swal.fire({
              title: 'Proyecto Cargado',
              text: 'Se ha restaurado el proyecto exitosamente.',
              icon: 'success',
              background: '#09090b',
              color: '#f4f4f5',
              confirmButtonColor: '#8b5cf6',
              timer: 2000,
              showConfirmButton: false
            });
          } else {
            Swal.fire({
              title: 'Error',
              text: 'El archivo de proyecto es inválido o está corrupto.',
              icon: 'error',
              background: '#09090b',
              color: '#f4f4f5',
              confirmButtonColor: '#8b5cf6',
            });
          }
        }
      };
      reader.readAsText(file);
    }
  };

  const handleSaveProject = () => {
    const jsonStr = useChartStore.getState().exportProject();
    useChartStore.getState().persistDraft();
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${metadata.name.replace(/\s+/g, '_')}_project.moonproject`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    markSaved();
  };

  const handleNewProject = async () => {
    const current = useChartStore.getState();
    if (current.hasUnsavedChanges) {
      const choice = await Swal.fire({
        title: '¿Crear un proyecto nuevo?',
        text: 'Hay cambios sin guardar. Puedes descargar el proyecto actual como archivo .moonproject antes de continuar.',
        icon: 'warning',
        showDenyButton: true,
        showCancelButton: true,
        confirmButtonText: 'Guardar y crear',
        denyButtonText: 'Descartar y crear',
        cancelButtonText: 'Cancelar',
        background: '#09090b',
        color: '#f4f4f5',
        confirmButtonColor: '#8b5cf6',
      });
      if (choice.isDismissed || useChartStore.getState().sessionEpoch !== current.sessionEpoch) return;
      if (choice.isConfirmed) handleSaveProject();
    }
    current.newProject();
    setEditorKey(key => key + 1);
    setIsMobileSidebarOpen(false);
  };

  const handleChartImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const epoch = useChartStore.getState().sessionEpoch;
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (notes.length > 0 || useChartStore.getState().harmonyMidi) {
      const confirmation = await Swal.fire({
        title: '¿Importar Chart?',
        text: 'Esto reemplazará todas las notas y metadatos actuales del proyecto. ¿Estás seguro?',
        icon: 'warning',
        showCancelButton: true,
        background: '#09090b',
        color: '#f4f4f5',
        confirmButtonColor: '#ef4444',
        cancelButtonColor: '#3f3f46',
        confirmButtonText: 'Sí, reemplazar',
        cancelButtonText: 'Cancelar'
      });
      if (!confirmation.isConfirmed) return;
    }

    try {
      const headerBuf = await file.slice(0, 4).arrayBuffer();
      if (useChartStore.getState().sessionEpoch !== epoch) return;
      const headerMagic = new TextDecoder('latin1').decode(headerBuf);
      const lowerName = file.name.toLowerCase();

      if (headerMagic === 'CON ' || headerMagic === 'LIVE' || headerMagic === 'PIRS') {
        if (!useChartStore.getState().authUser) {
          Swal.fire({
            title: 'Inicia sesión para importar CON',
            text: 'Desempaquetar un archivo Xbox 360 CON (.mogg multipista) requiere estar autenticado en la API.',
            icon: 'info',
            background: '#09090b',
            color: '#f4f4f5',
            confirmButtonColor: '#8b5cf6',
          });
          setAuthModalOpen(true);
          return;
        }

        if (!useChartStore.getState().authUser?.email_verified) {
          setAuthModalOpen(true);
          return;
        }
        Swal.fire({
          title: 'Importando paquete CON...',
          text: 'Extrayendo metadatos, MIDI y pistas de audio (.mogg)...',
          allowOutsideClick: false,
          background: '#09090b',
          color: '#f4f4f5',
          didOpen: () => {
            Swal.showLoading();
          },
        });

        const conResult = await APIClient.importConPackage(file);
        if (useChartStore.getState().sessionEpoch !== epoch) return;

        const dtaMeta = conResult.metadata || {};
        const fallbackMeta = {
          name: dtaMeta.name || file.name,
          artist: dtaMeta.artist || 'Artista Desconocido',
          album: dtaMeta.album || '',
          charter: dtaMeta.charter || '',
          year: dtaMeta.year || '',
          genre: dtaMeta.genre || 'Rock',
          diff_guitar: dtaMeta.ranks?.guitar,
          diff_bass: dtaMeta.ranks?.bass,
          diff_drums: dtaMeta.ranks?.drum,
          diff_vocals: dtaMeta.ranks?.vocals,
          diff_band: dtaMeta.ranks?.band,
        };

        let parsed;
        if (conResult.midi_base64) {
          const bin = atob(conResult.midi_base64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) {
            bytes[i] = bin.charCodeAt(i);
          }
          parsed = parseMidiFile(bytes, fallbackMeta);
        } else if (conResult.chart_text) {
          parsed = parseChartFile(conResult.chart_text);
        } else {
          throw new Error('El paquete CON no contiene archivo .mid ni .chart.');
        }

        importChartData(parsed);
        const postImportEpoch = useChartStore.getState().sessionEpoch;
        const songArrayBuf = await audioEngine.loadStemsFromBackend(conResult.job_id);
        if (useChartStore.getState().sessionEpoch !== postImportEpoch) return;

        const cleanSlug = (parsed.metadata.name || 'song').replace(/[^\w.-]+/g, '_');
        const masterAudioFile = songArrayBuf
          ? new File([songArrayBuf], `${cleanSlug}.ogg`, { type: 'audio/ogg' })
          : null;

        useChartStore.setState({
          audioFile: masterAudioFile,
          songName: parsed.metadata.name || cleanSlug,
          masterAssetId: conResult.master_asset_id,
          masterAssetFile: masterAudioFile,
          processingJobId: conResult.job_id,
          processingStatus: 'completed',
        });

        Swal.fire({
          title: 'Paquete CON Importado',
          text: `Se cargó ${parsed.metadata.name || file.name} (${parsed.notes.length} notas a ${parsed.bpm} BPM) con pistas: ${conResult.stems.join(', ')}.` +
            (parsed.harmonyNames?.length ? ` Se conservaron ${parsed.harmonyNames.join(', ')}.` : ''),
          icon: 'success',
          background: '#09090b',
          color: '#f4f4f5',
          confirmButtonColor: '#8b5cf6',
        });
        return;
      }

      if (headerMagic === 'MThd' || lowerName.endsWith('.mid') || lowerName.endsWith('.midi')) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (useChartStore.getState().sessionEpoch !== epoch) return;
        const parsed = parseMidiFile(bytes, {
          name: file.name.replace(/\.(mid|midi)$/i, ''),
        });
        if (parsed.notes.length === 0 && !parsed.harmonyMidi) {
          Swal.fire({
            title: 'MIDI Vacío',
            text: 'No se encontraron notas o pistas estándar (PART GUITAR, BASS, DRUMS, VOCALS) en el archivo .mid.',
            icon: 'warning',
            background: '#09090b',
            color: '#f4f4f5',
            confirmButtonColor: '#8b5cf6',
          });
          return;
        }

        importChartData(parsed);
        Swal.fire({
          title: 'MIDI Importado',
          text: `Se cargaron ${parsed.notes.length} notas/eventos a ${parsed.bpm} BPM (Resolución ${parsed.ticksPerBeat}).` +
            (parsed.harmonyNames?.length ? ` Se conservaron ${parsed.harmonyNames.join(', ')}.` : ''),
          icon: 'success',
          background: '#09090b',
          color: '#f4f4f5',
          confirmButtonColor: '#8b5cf6',
        });
        return;
      }

      const text = await file.text();
      if (useChartStore.getState().sessionEpoch !== epoch) return;
      const parsed = parseChartFile(text);
      if (parsed.notes.length === 0) {
        Swal.fire({
          title: 'Chart Vacío',
          text: 'No se encontraron notas o letras válidas en el archivo seleccionado.',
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
      console.error('Failed to import chart/MIDI/CON file:', err);
      Swal.fire({
        title: 'Error al Importar',
        text: err instanceof Error ? err.message : 'No se pudo leer el archivo seleccionado.',
        icon: 'error',
        background: '#09090b',
        color: '#f4f4f5',
        confirmButtonColor: '#8b5cf6',
      });
    }
  };

  const handleExportChart = async (customMeta?: typeof metadata, exportFormat: 'chart' | 'mid' = 'chart') => {
    const exportingProject = useChartStore.getState();
    try {
      const activeMeta = customMeta || metadata;
      const JSZip = (await import('jszip')).default;
      const zip = new JSZip();

      const { bpms: activeBpms, timeSignatures: activeTS, sections: activeSections } = exportingProject;

      // 1. Generate notes file (chart or mid)
      if (exportFormat === 'chart') {
        const chartContent = exportToChartFile(
          notes,
          activeBpms,
          activeMeta,
          activeDifficulty,
          ticksPerBeat,
          activeTS,
          activeSections
        );
        zip.file("notes.chart", chartContent);
      } else {
        const midiContent = exportToMidiFile(notes, activeBpms, activeMeta, ticksPerBeat, activeTS, exportingProject.harmonyMidi);
        zip.file("notes.mid", midiContent);
      }

      // 2. Generate song.ini metadata file using customized fields
      const songIniContent = generateSongIniContent(notes, bpms, activeMeta);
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

      if (processingJobId && !processingJobId.startsWith('mock') && !processingJobId.startsWith('api-') && processingJobId !== 'local-dsp') {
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
      if (useChartStore.getState().sessionEpoch === exportingProject.sessionEpoch) markSaved();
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

  if (!ready) return <main className="p-6 text-zinc-200">Abriendo el editor…</main>;
  return (
    <div className="flex flex-col h-screen w-screen bg-dark-bg font-sans overflow-hidden select-none">
      
      {/* Premium Header */}
      <header className="h-12 bg-zinc-950 border-b border-dark-border px-2 lg:px-3 flex items-center justify-between gap-2 z-30 shrink-0 overflow-x-auto lg:overflow-visible hide-scrollbar">
        <div className="flex items-center gap-2 shrink-0">
          <div className="h-7 w-7 rounded-lg bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center glow-blue text-white shadow-lg">
            <Disc size={15} className="animate-spin" style={{ animationDuration: '4s' }} />
          </div>
          <div className="hidden sm:flex flex-col">
            <span className="text-xs font-black uppercase tracking-wider text-zinc-100">Mooncharts</span>
            <span className="hidden 2xl:block text-[9px] font-medium text-dark-muted -mt-0.5">ESTILO MOONSCRAPER PRO CHART EDITOR</span>
          </div>
        </div>

        {/* Dynamic Project Status Pills */}
        <div className="flex items-center gap-1.5 lg:gap-2 shrink-0">
          <div className="hidden md:flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-zinc-900 border border-dark-border text-[10px] text-dark-muted shrink-0">
            <Music4 size={11} className="text-blue-500" />
            <strong className="text-zinc-200 truncate max-w-[90px] xl:max-w-[140px] inline-block align-bottom">{songName}</strong>
          </div>
          <label
            className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-900 border border-dark-border focus-within:border-blue-500 text-[10px] text-dark-muted transition-colors"
            title="Editar tempo base (20 - 400 BPM)"
          >
            <span className="hidden sm:inline">BPM:</span>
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
              className="w-11 bg-transparent text-zinc-100 font-bold font-mono text-[11px] text-center focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
            />
          </label>
          <div className="hidden xl:flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-900 border border-dark-border text-[10px] text-dark-muted shrink-0">
            <span title="Compás activo en la posición actual">
              Compás:{' '}
              <strong className="text-cyan-400 font-mono">
                {(() => {
                  const activeTs = getTimeSignatureAtTick(currentTick, timeSignatures);
                  return `${activeTs.numerator}/${activeTs.denominator}`;
                })()}
              </strong>
            </span>
          </div>
          <div className="hidden 2xl:flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-zinc-900 border border-dark-border text-[10px] text-dark-muted">
            <span title="BPM en la posición actual">BPM Actual: <strong className="text-emerald-400">{getBPMAtTick(currentTick, bpms)}</strong></span>
          </div>
          <div className="hidden 2xl:flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-zinc-900 border border-dark-border text-[10px] text-dark-muted shrink-0">
            <span>Notas: <strong className="text-zinc-200">{currentChartNotes.length}</strong></span>
          </div>
        </div>

        {/* Load & Export Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Project Load / Save */}
          <input 
            type="file" 
            ref={projectInputRef} 
            onChange={handleProjectLoad} 
            accept=".moonproject,.json" 
            className="hidden" 
          />
          <HoverTip label="Nuevo proyecto">
            <button
              type="button"
              onClick={handleNewProject}
              aria-label="Nuevo proyecto"
              className="flex items-center gap-1.5 p-1.5 2xl:px-2.5 2xl:py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-dark-border text-[11px] font-bold text-zinc-300 hover:text-white transition-all active:scale-95 cursor-pointer"
            >
              <FilePlus2 size={14} className="text-sky-400" />
              <span className="hidden 2xl:inline">Nuevo</span>
            </button>
          </HoverTip>
          <HoverTip label="Cargar Proyecto (.moonproject)">
            <button
              onClick={() => projectInputRef.current?.click()}
              aria-label="Cargar Proyecto"
              className="flex items-center gap-1.5 p-1.5 2xl:px-2.5 2xl:py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-dark-border text-[11px] font-bold text-zinc-300 hover:text-white transition-all active:scale-95 cursor-pointer"
            >
              <FolderOpen size={14} className="text-amber-400" />
              <span className="hidden 2xl:inline">Cargar</span>
            </button>
          </HoverTip>

          <HoverTip label="Guardar Proyecto (.moonproject)">
            <button
              onClick={handleSaveProject}
              aria-label="Guardar Proyecto"
              className="flex items-center gap-1.5 p-1.5 2xl:px-2.5 2xl:py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-dark-border text-[11px] font-bold text-zinc-300 hover:text-white transition-all active:scale-95 cursor-pointer"
            >
              <Save size={14} className="text-indigo-400" />
              <span className="hidden 2xl:inline">Guardar</span>
            </button>
          </HoverTip>

          <div className="w-px h-5 bg-dark-border mx-0.5"></div>

          <input 
            type="file" 
            ref={chartInputRef} 
            onChange={handleChartImport} 
            className="hidden" 
          />
          <HoverTip label="Importar .chart, .mid o paquete Xbox 360 CON">
            <button
              onClick={() => chartInputRef.current?.click()}
              aria-label="Importar chart, MIDI o paquete CON"
              className="flex items-center gap-1.5 p-1.5 2xl:px-2.5 2xl:py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-dark-border text-[11px] font-bold text-zinc-300 hover:text-white transition-all active:scale-95 cursor-pointer"
            >
              <FileCode2 size={14} className="text-purple-400" />
              <span className="hidden 2xl:inline">Importar</span>
            </button>
          </HoverTip>

          <input 
            type="file" 
            ref={fileInputRef} 
            onChange={handleAudioUpload} 
            accept=".mp3,.wav" 
            className="hidden" 
          />
          <HoverTip label="Cargar Audio (MP3 / WAV)">
            <button
              onClick={() => fileInputRef.current?.click()}
              aria-label="Cargar Audio"
              className="flex items-center gap-1.5 p-1.5 2xl:px-2.5 2xl:py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-dark-border text-[11px] font-bold text-zinc-300 hover:text-white transition-all active:scale-95 cursor-pointer"
            >
              <Upload size={14} className="text-blue-400" />
              <span className="hidden 2xl:inline">Cargar Audio</span>
            </button>
          </HoverTip>

          <HoverTip label="Exportar Carpeta Clone Hero">
            <button
              onClick={() => setIsMetadataOpen(true)}
              aria-label="Exportar Carpeta"
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-[11px] font-bold text-white shadow-lg shadow-emerald-600/15 transition-all active:scale-95 glow-green cursor-pointer"
            >
              <Download size={13} />
              <span className="hidden sm:inline">Exportar</span>
            </button>
          </HoverTip>

          {/* Mobile Sidebar Toggle */}
          <button
            onClick={() => setIsMobileSidebarOpen(!isMobileSidebarOpen)}
            className="lg:hidden flex items-center justify-center p-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white shadow-lg shadow-purple-600/20 transition-all active:scale-95 glow-purple"
            title="Abrir Mezclador y AI"
          >
            {isMobileSidebarOpen ? <X size={16} /> : <Menu size={16} />}
          </button>
        </div>

        {/* API connection & Auth state */}
        <div className="flex items-center gap-1.5 text-xs shrink-0">
          <HoverTip label={authUser ? `Cuenta: ${authUser.email}` : 'Cuenta / Proyectos en la Nube'} align="right">
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              aria-label="Cuenta y Nube"
              className={`flex items-center gap-1.5 p-1.5 2xl:px-2.5 2xl:py-1 rounded-md font-semibold text-[10px] border transition-colors cursor-pointer ${
                authUser
                  ? 'text-blue-300 bg-blue-950/30 border-blue-800/50 hover:bg-blue-950/50'
                  : 'text-zinc-300 bg-zinc-900 border-dark-border hover:border-blue-500/60 hover:text-white'
              }`}
            >
              <User size={13} />
              <span className="hidden 2xl:inline max-w-[140px] truncate">{authUser ? authUser.email : 'Cuenta / Nube'}</span>
            </button>
          </HoverTip>

          <HoverTip
            label={
              apiHealth.state === 'connected'
                ? `FastAPI Conectado · ${apiHealth.pipelineReady ? 'Pipeline Demucs Listo' : 'Celery Offline'} (clic para verificar)`
                : apiHealth.state === 'checking'
                  ? 'Verificando FastAPI...'
                  : `FastAPI Desconectado${apiHealth.detail ? `: ${apiHealth.detail}` : ''}`
            }
            align="right"
          >
            <button
              type="button"
              onClick={runHealthCheck}
              aria-label="Estado del Servidor Backend"
              className={`flex items-center gap-1.5 p-1.5 xl:px-2 xl:py-1 rounded-md font-semibold text-[10px] border transition-colors cursor-pointer ${
                apiHealth.state === 'connected'
                  ? 'text-emerald-400 bg-emerald-950/20 border-emerald-900/40 hover:bg-emerald-950/40'
                  : apiHealth.state === 'checking'
                    ? 'text-amber-400 bg-amber-950/20 border-amber-900/40'
                    : 'text-rose-400 bg-rose-950/20 border-rose-900/40 hover:bg-rose-950/40'
              }`}
            >
              {apiHealth.state === 'connected' ? (
                <>
                  <Cloud size={13} />
                  <Cpu size={12} className={apiHealth.pipelineReady ? 'text-purple-400' : 'text-zinc-500'} />
                  <span className="hidden 2xl:inline">
                    {apiHealth.pipelineReady ? 'API · Demucs Ready' : 'API · Worker Off'}
                  </span>
                </>
              ) : apiHealth.state === 'checking' ? (
                <>
                  <RefreshCw size={13} className="animate-spin" />
                  <span className="hidden 2xl:inline">Verificando...</span>
                </>
              ) : (
                <>
                  <CloudOff size={13} />
                  <span className="hidden 2xl:inline">API Offline</span>
                </>
              )}
            </button>
          </HoverTip>
        </div>
      </header>

      {/* Editor Main Area */}
      <div key={editorKey + ':' + (draftOwner ?? 'guest')} className="flex flex-row flex-grow w-full h-0 relative">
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

        {/* Stems mixers & AI recommendation board (Responsive Off-canvas on Mobile) */}
        <div 
          className={`
            absolute lg:relative right-0 top-0 h-full z-40 transition-transform duration-300 ease-in-out
            ${isMobileSidebarOpen ? 'translate-x-0' : 'translate-x-full lg:translate-x-0'}
            shadow-[-10px_0_30px_rgba(0,0,0,0.5)] lg:shadow-none
          `}
        >
          <Sidebar />
        </div>

        {/* Mobile Backdrop for Sidebar */}
        {isMobileSidebarOpen && (
          <div 
            className="absolute inset-0 bg-black/60 z-30 lg:hidden backdrop-blur-sm"
            onClick={() => setIsMobileSidebarOpen(false)}
          />
        )}
      </div>

      {/* Modal interactivo de personalización de metadatos */}
      <MetadataModal key={draftOwner ?? 'guest'}
        isOpen={isMetadataOpen} 
        onClose={() => setIsMetadataOpen(false)} 
        onConfirmExport={handleExportChart} 
      />

      {draftStorageFailed && <p role="alert" className="fixed bottom-4 left-4 z-50 rounded bg-amber-950 p-3 text-xs text-amber-100">
        El navegador no pudo guardar el borrador. Usa Guardar para descargar tu proyecto antes de cerrar esta pestaña.
      </p>}
      {accountLink && <AccountLinkDialog key={accountLink.token} link={accountLink} onClose={() => setAccountLink(null)} />}
      <CloudProjectsModal key={authUser?.id ?? 'guest'}
        isOpen={isAuthModalOpen}
        onClose={() => setAuthModalOpen(false)}
      />

    </div>
  );
};

export default App;
