import React, { useCallback, useEffect, useState } from 'react';
import {
  Cloud, LogOut, User, Lock, Mail, Plus, Trash2,
  FolderOpen, RefreshCw, X, AlertCircle, CheckCircle2
} from 'lucide-react';
import { APIClient, CloudProject } from '../../../core/api';
import { useChartStore } from '../../../store/useChartStore';
import { loadDraftFromStorage, LEGACY_DRAFT_KEY } from '../../../core/autosave';
import { AccountControls } from './AccountControls';

interface CloudProjectsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const CloudProjectsModal: React.FC<CloudProjectsModalProps> = ({ isOpen, onClose }) => {
  const {
    authUser,
    authNotice,
    draftOwner,
    activeCloudProjectId,
    activeCloudProjectTitle,
    metadata,
    bpms,
    restoreWorkspace,
    setActiveCloudProject,
    markSaved,
  } = useChartStore();

  const [authTab, setAuthTab] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [isSubmittingAuth, setIsSubmittingAuth] = useState(false);

  const [projects, setProjects] = useState<CloudProject[]>([]);
  const [isLoadingProjects, setIsLoadingProjects] = useState(false);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [isSavingCloud, setIsSavingCloud] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const fetchProjects = useCallback(async () => {
    setIsLoadingProjects(true);
    setProjectsError(null);
    try {
      const list = await APIClient.listProjects();
      setProjects(list);
    } catch (err) {
      setProjectsError(err instanceof Error ? err.message : 'Error al cargar proyectos');
    } finally {
      setIsLoadingProjects(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setAuthError(null);
    setStatusMessage(null);
    if (authUser) {
      fetchProjects();
    }
  }, [isOpen, authUser, fetchProjects]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingAuth) return;

    const trimmedEmail = email.trim();
    if (!trimmedEmail || password.length < 8) {
      setAuthError('Ingresa un correo válido y una contraseña de al menos 8 caracteres.');
      return;
    }

    setIsSubmittingAuth(true);
    setAuthError(null);
    try {
      if (authTab === 'register') {
        await APIClient.register(trimmedEmail, password);
      }
      const user = await APIClient.login(trimmedEmail, password);
      const old = useChartStore.getState();
      const hasGuestWork = old.hasUnsavedChanges || old.notes.length > 0 || !!old.harmonyMidi || !!old.audioFile;
      const copyGuest = !old.draftOwner && hasGuestWork && !loadDraftFromStorage(user.id)
        && window.confirm('¿Quieres copiar el proyecto de invitado a tu cuenta? Cancelar abre tu espacio personal.');
      restoreWorkspace(user, false, copyGuest);
      setPassword('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'No se pudo autenticar');
    } finally {
      setIsSubmittingAuth(false);
    }
  };

  const handleLogout = async () => {
    try {
      await APIClient.accountAction('logout');
      restoreWorkspace(null);
    } catch (err) { setProjectsError(err instanceof Error ? err.message : 'No se pudo cerrar la sesión.'); }
  };

  const buildChartPayload = () => {
    const state = useChartStore.getState();
    state.persistDraft();
    const jsonStr = state.exportProject();
    return JSON.parse(jsonStr) as Record<string, unknown>;
  };

  const handleSaveCloud = async (asNew: boolean) => {
    if (isSavingCloud) return;
    const epoch = useChartStore.getState().sessionEpoch;
    setIsSavingCloud(true);
    setProjectsError(null);
    setStatusMessage(null);

    try {
      const chartData = buildChartPayload();
      const title = metadata.name.trim() || 'Sin Título';
      const artist = metadata.artist.trim() || 'Unknown Artist';
      const bpmBase = bpms[0]?.bpm ?? 120;

      if (!asNew && activeCloudProjectId) {
        const updated = await APIClient.updateProject(activeCloudProjectId, {
          title,
          artist,
          bpm_base: bpmBase,
          chart_data: chartData,
        });
        if (useChartStore.getState().sessionEpoch !== epoch) return;
        setActiveCloudProject(updated.id, updated.title);
        setStatusMessage(`Proyecto "${updated.title}" actualizado en PostgreSQL.`);
      } else {
        const created = await APIClient.createProject({
          title,
          artist,
          bpm_base: bpmBase,
          chart_data: chartData,
        });
        if (useChartStore.getState().sessionEpoch !== epoch) return;
        setActiveCloudProject(created.id, created.title);
        setStatusMessage(`Proyecto "${created.title}" guardado en PostgreSQL.`);
      }

      useChartStore.getState().persistDraft();
      markSaved();
      await fetchProjects();
    } catch (err) {
      setProjectsError(err instanceof Error ? err.message : 'Error al guardar en la nube');
    } finally {
      setIsSavingCloud(false);
    }
  };

  const handleLoadCloudProject = (proj: CloudProject) => {
    if (!proj.chart_data) {
      setProjectsError('Este proyecto no contiene datos de chart guardados.');
      return;
    }
    const ok = useChartStore.getState().loadProject(JSON.stringify(proj.chart_data));
    if (ok) {
      setActiveCloudProject(proj.id, proj.title);
      useChartStore.getState().persistDraft();
      onClose();
    } else {
      setProjectsError('No se pudo cargar el formato de chart de este proyecto.');
    }
  };

  const handleDeleteCloudProject = async (proj: CloudProject) => {
    try {
      await APIClient.deleteProject(proj.id);
      if (activeCloudProjectId === proj.id) {
        setActiveCloudProject(null);
      }
      setProjects((prev) => prev.filter((p) => p.id !== proj.id));
    } catch (err) {
      setProjectsError(err instanceof Error ? err.message : 'No se pudo eliminar el proyecto');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="bg-zinc-950 border border-dark-border rounded-xl w-full max-w-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between p-4 border-b border-dark-border bg-zinc-900/50">
          <div className="flex items-center gap-2">
            <Cloud size={18} className="text-blue-400" />
            <span className="text-sm font-bold text-zinc-100 uppercase tracking-wider">
              {authUser ? 'Cuenta y Proyectos en la Nube' : 'Iniciar Sesión en Mooncharts'}
            </span>
          </div>
          <button
            onClick={onClose}
            aria-label="Cerrar cuenta y proyectos"
            className="text-dark-muted hover:text-dark-text p-1 hover:bg-zinc-800 rounded transition-colors cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {authNotice && <p role="status" className="text-sm text-amber-200">{authNotice}</p>}
          {!authUser && draftOwner && <button className="text-xs text-blue-300" onClick={() => restoreWorkspace(null)}>
            Abrir el espacio de invitado
          </button>}
          <AccountControls user={authUser} />
          {loadDraftFromStorage(null, true) && <button className="text-xs text-amber-300" onClick={() => {
            if (!window.confirm('¿Recuperar en este espacio el borrador de la versión anterior? Reemplazará el chart abierto.')) return;
            const legacy = loadDraftFromStorage(null, true);
            const state = useChartStore.getState();
            if (legacy && state.loadProject(legacy.projectJson) && state.persistDraft()) {
              localStorage.removeItem(LEGACY_DRAFT_KEY);
              useChartStore.setState({ hasUnsavedChanges: true });
              onClose();
            }
          }}>Recuperar borrador anterior de este navegador</button>}
          {!authUser ? (
            <>
              <div className="flex bg-zinc-900 p-1 rounded-lg border border-dark-border">
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('login');
                    setAuthError(null);
                  }}
                  className={`flex-1 py-1.5 text-xs font-bold rounded-md transition-all cursor-pointer ${
                    authTab === 'login' ? 'bg-blue-600 text-white' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Iniciar Sesión
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('register');
                    setAuthError(null);
                  }}
                  className={`flex-1 py-1.5 text-xs font-bold rounded-md transition-all cursor-pointer ${
                    authTab === 'register' ? 'bg-blue-600 text-white' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Crear Cuenta
                </button>
              </div>

              <form onSubmit={handleAuthSubmit} className="space-y-3">
                <div className="space-y-1">
                  <label htmlFor="login-email" className="text-[10px] font-bold text-dark-muted uppercase">Correo Electrónico</label>
                  <div className="relative">
                    <Mail size={13} className="absolute left-3 top-2.5 text-dark-muted" />
                    <input
                      id="login-email"
                      autoComplete="username"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="tu@correo.com"
                      className="w-full bg-zinc-900 border border-dark-border focus:border-blue-500 rounded-lg py-2 pl-9 pr-3 text-xs text-zinc-200 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label htmlFor="login-password" className="text-[10px] font-bold text-dark-muted uppercase">Contraseña (mín. 8 caracteres)</label>
                  <div className="relative">
                    <Lock size={13} className="absolute left-3 top-2.5 text-dark-muted" />
                    <input
                      id="login-password"
                      autoComplete={authTab === 'register' ? 'new-password' : 'current-password'}
                      type="password"
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full bg-zinc-900 border border-dark-border focus:border-blue-500 rounded-lg py-2 pl-9 pr-3 text-xs text-zinc-200 focus:outline-none"
                    />
                  </div>
                </div>

                {authError && (
                  <div className="flex items-center gap-2 text-xs text-rose-300 bg-rose-950/30 border border-rose-900/50 rounded-lg p-2.5">
                    <AlertCircle size={14} className="shrink-0 text-rose-400" />
                    <span>{authError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isSubmittingAuth}
                  className="w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-xs font-bold text-white transition-all cursor-pointer"
                >
                  {isSubmittingAuth
                    ? 'Procesando...'
                    : authTab === 'login'
                      ? 'Iniciar sesión'
                      : 'Registrarme y Entrar'}
                </button>
              </form>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between bg-zinc-900/60 border border-dark-border rounded-lg p-3">
                <div className="flex items-center gap-2 text-xs">
                  <User size={14} className="text-emerald-400" />
                  <span className="text-zinc-200 font-semibold">{authUser.email}</span>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="flex items-center gap-1 text-[11px] font-semibold text-rose-400 hover:text-rose-300 bg-rose-950/30 border border-rose-900/40 px-2.5 py-1 rounded cursor-pointer"
                >
                  <LogOut size={12} /> Cerrar Sesión
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 bg-zinc-900/40 border border-dark-border rounded-lg p-3">
                {activeCloudProjectId && (
                  <button
                    type="button"
                    disabled={isSavingCloud}
                    onClick={() => handleSaveCloud(false)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-xs font-bold text-white cursor-pointer"
                  >
                    <Cloud size={13} /> Actualizar "{activeCloudProjectTitle || metadata.name}"
                  </button>
                )}
                <button
                  type="button"
                  disabled={isSavingCloud}
                  onClick={() => handleSaveCloud(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-xs font-bold text-white cursor-pointer"
                >
                  <Plus size={13} /> Guardar como Nuevo en Nube
                </button>
              </div>

              {statusMessage && (
                <div className="flex items-center gap-2 text-xs text-emerald-300 bg-emerald-950/30 border border-emerald-900/50 rounded-lg p-2.5">
                  <CheckCircle2 size={14} className="shrink-0 text-emerald-400" />
                  <span>{statusMessage}</span>
                </div>
              )}

              {projectsError && (
                <div className="flex items-center gap-2 text-xs text-rose-300 bg-rose-950/30 border border-rose-900/50 rounded-lg p-2.5">
                  <AlertCircle size={14} className="shrink-0 text-rose-400" />
                  <span>{projectsError}</span>
                </div>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-dark-muted uppercase tracking-wider">
                    Mis Proyectos en PostgreSQL ({projects.length})
                  </span>
                  <button
                    type="button"
                    onClick={fetchProjects}
                    className="text-[10px] text-zinc-400 hover:text-zinc-200 flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw size={11} className={isLoadingProjects ? 'animate-spin' : ''} /> Actualizar
                  </button>
                </div>

                {isLoadingProjects ? (
                  <div className="text-center py-6 text-xs text-dark-muted">Cargando proyectos...</div>
                ) : projects.length === 0 ? (
                  <div className="border border-dashed border-dark-border rounded-lg p-6 text-center text-xs text-dark-muted">
                    No tienes proyectos guardados en la nube todavía.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {projects.map((proj) => {
                      const noteCount = Array.isArray(proj.chart_data?.notes)
                        ? proj.chart_data.notes.length
                        : 0;
                      const isActive = proj.id === activeCloudProjectId;
                      return (
                        <div
                          key={proj.id}
                          className={`p-3 rounded-lg border flex items-center justify-between gap-3 ${
                            isActive
                              ? 'bg-blue-950/20 border-blue-700/60'
                              : 'bg-zinc-900 border-dark-border'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-zinc-100 truncate">
                              {proj.title} — <span className="text-zinc-400 font-normal">{proj.artist}</span>
                            </div>
                            <div className="text-[10px] text-dark-muted font-mono">
                              {proj.bpm_base} BPM · {noteCount} notas
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleLoadCloudProject(proj)}
                              className="flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-800 hover:bg-blue-600 text-zinc-200 hover:text-white text-[10px] font-bold transition-colors cursor-pointer"
                            >
                              <FolderOpen size={11} /> Abrir
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteCloudProject(proj)}
                              className="p-1.5 rounded bg-zinc-800 hover:bg-rose-600 text-zinc-400 hover:text-white transition-colors cursor-pointer"
                              title="Eliminar proyecto"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
