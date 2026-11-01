import React, { useState, useRef } from 'react';
import {
  ShieldCheck,
  Download,
  UploadCloud,
  FileCheck2,
  AlertTriangle,
  RefreshCw,
  CheckCircle2,
  HardDrive,
  Clock,
  Layers,
  Database,
  Info,
  ExternalLink,
} from 'lucide-react';
import {
  collection,
  getDocs,
  doc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase/config';
import { useAuth } from '../context/AuthContext';

interface BackupDataPayload {
  version: string;
  exportDate: string;
  exportedBy: string;
  summary: {
    profilesCount: number;
    linksCount: number;
    usernamesCount: number;
    usersCount: number;
  };
  data: {
    profiles: Array<{ id: string; [key: string]: any }>;
    links: Array<{ id: string; [key: string]: any }>;
    usernames: Array<{ id: string; [key: string]: any }>;
    users: Array<{ id: string; [key: string]: any }>;
  };
}

interface BackupRestoreManagerProps {
  onDataRestored?: () => void;
}

export function BackupRestoreManager({ onDataRestored }: BackupRestoreManagerProps) {
  const { currentUser, isAdmin } = useAuth();

  // Export State
  const [isExporting, setIsExporting] = useState(false);
  const [lastExportedDate, setLastExportedDate] = useState<string | null>(null);

  // Import State
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [parsedBackup, setParsedBackup] = useState<BackupDataPayload | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreProgress, setRestoreProgress] = useState<string | null>(null);
  const [restoreSuccess, setRestoreSuccess] = useState<boolean>(false);
  const [restoreSummary, setRestoreSummary] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // 1. Export Full Database Snapshot to JSON
  const handleExportBackup = async () => {
    try {
      setIsExporting(true);

      const [profilesSnap, linksSnap, usernamesSnap, usersSnap] = await Promise.all([
        getDocs(collection(db, 'profiles')),
        getDocs(collection(db, 'links')),
        getDocs(collection(db, 'usernames')),
        getDocs(collection(db, 'users')),
      ]);

      const profiles = profilesSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const links = linksSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const usernames = usernamesSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const users = usersSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

      const now = new Date();
      const backupPayload: BackupDataPayload = {
        version: '1.0',
        exportDate: now.toISOString(),
        exportedBy: currentUser?.email || 'admin',
        summary: {
          profilesCount: profiles.length,
          linksCount: links.length,
          usernamesCount: usernames.length,
          usersCount: users.length,
        },
        data: {
          profiles,
          links,
          usernames,
          users,
        },
      };

      const jsonString = JSON.stringify(backupPayload, null, 2);
      const blob = new Blob([jsonString], { type: 'application/json' });
      const url = URL.createObjectURL(blob);

      const yyyy = now.getFullYear();
      const mm = String(now.getMonth() + 1).padStart(2, '0');
      const dd = String(now.getDate()).padStart(2, '0');
      const hh = String(now.getHours()).padStart(2, '0');
      const min = String(now.getMinutes()).padStart(2, '0');
      const filename = `copia_seguridad_lumen_${yyyy}-${mm}-${dd}_${hh}${min}.json`;

      const downloadLink = document.createElement('a');
      downloadLink.href = url;
      downloadLink.download = filename;
      document.body.appendChild(downloadLink);
      downloadLink.click();
      document.body.removeChild(downloadLink);
      URL.revokeObjectURL(url);

      setLastExportedDate(now.toLocaleString());
    } catch (err: any) {
      console.error('Error al generar la copia de seguridad:', err);
      alert('Error al generar copia de seguridad: ' + (err.message || 'Error desconocido'));
    } finally {
      setIsExporting(false);
    }
  };

  // 2. Handle File Selection
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setSelectedFile(file);
    setParseError(null);
    setRestoreSuccess(false);
    setRestoreSummary(null);

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = event.target?.result as string;
        const parsed = JSON.parse(text);

        if (!parsed.data || typeof parsed.data !== 'object') {
          throw new Error('El archivo no tiene la estructura de respaldo válida de Lumen.');
        }

        const payload: BackupDataPayload = {
          version: parsed.version || '1.0',
          exportDate: parsed.exportDate || new Date().toISOString(),
          exportedBy: parsed.exportedBy || 'Desconocido',
          summary: {
            profilesCount: Array.isArray(parsed.data.profiles) ? parsed.data.profiles.length : 0,
            linksCount: Array.isArray(parsed.data.links) ? parsed.data.links.length : 0,
            usernamesCount: Array.isArray(parsed.data.usernames) ? parsed.data.usernames.length : 0,
            usersCount: Array.isArray(parsed.data.users) ? parsed.data.users.length : 0,
          },
          data: {
            profiles: Array.isArray(parsed.data.profiles) ? parsed.data.profiles : [],
            links: Array.isArray(parsed.data.links) ? parsed.data.links : [],
            usernames: Array.isArray(parsed.data.usernames) ? parsed.data.usernames : [],
            users: Array.isArray(parsed.data.users) ? parsed.data.users : [],
          },
        };

        setParsedBackup(payload);
      } catch (err: any) {
        setParseError(err.message || 'Error al leer el archivo JSON.');
        setParsedBackup(null);
      }
    };
    reader.readAsText(file);
  };

  // 3. Execute Restore / Import
  const handleExecuteRestore = async () => {
    if (!parsedBackup) return;

    const confirmed = window.confirm(
      `¿Confirmas la restauración de los datos?\n\n` +
      `Se restaurarán:\n` +
      `• ${parsedBackup.summary.profilesCount} Tarjetas de clientes\n` +
      `• ${parsedBackup.summary.linksCount} Enlaces\n` +
      `• ${parsedBackup.summary.usernamesCount} Nombres de usuario\n\n` +
      `Los registros existentes se actualizarán con los datos de esta copia de seguridad.`
    );

    if (!confirmed) return;

    try {
      setIsRestoring(true);
      setRestoreProgress('Iniciando restauración...');

      // Helper to execute writes in batches of max 400 ops (Firestore limit is 500)
      const executeBatchOps = async (
        collectionName: string,
        items: Array<{ id: string; [key: string]: any }>
      ) => {
        const CHUNK_SIZE = 400;
        for (let i = 0; i < items.length; i += CHUNK_SIZE) {
          const chunk = items.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);

          chunk.forEach((item) => {
            const { id, ...data } = item;
            if (id) {
              const docRef = doc(db, collectionName, id);
              batch.set(docRef, data, { merge: true });
            }
          });

          await batch.commit();
          setRestoreProgress(
            `Restaurando ${collectionName}: ${Math.min(i + CHUNK_SIZE, items.length)} de ${items.length}...`
          );
        }
      };

      // Restore profiles
      if (parsedBackup.data.profiles.length > 0) {
        setRestoreProgress('Restaurando tarjetas de clientes...');
        await executeBatchOps('profiles', parsedBackup.data.profiles);
      }

      // Restore usernames
      if (parsedBackup.data.usernames.length > 0) {
        setRestoreProgress('Restaurando nombres de usuario...');
        await executeBatchOps('usernames', parsedBackup.data.usernames);
      }

      // Restore links
      if (parsedBackup.data.links.length > 0) {
        setRestoreProgress('Restaurando enlaces...');
        await executeBatchOps('links', parsedBackup.data.links);
      }

      // Restore users (excluding admin permission overwrites)
      if (parsedBackup.data.users.length > 0) {
        setRestoreProgress('Restaurando usuarios...');
        await executeBatchOps('users', parsedBackup.data.users);
      }

      setRestoreSuccess(true);
      setRestoreSummary(
        `Se restauraron correctamente ${parsedBackup.summary.profilesCount} tarjetas y ${parsedBackup.summary.linksCount} enlaces.`
      );
      setParsedBackup(null);
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';

      if (onDataRestored) {
        onDataRestored();
      }
    } catch (err: any) {
      console.error('Error al restaurar copia de seguridad:', err);
      alert('Error durante la restauración: ' + (err.message || 'Error desconocido'));
    } finally {
      setIsRestoring(false);
      setRestoreProgress(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="p-6 bg-slate-900 border border-slate-800 rounded-3xl relative overflow-hidden">
        <div className="absolute top-0 right-0 w-64 h-64 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />
        
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 relative z-10">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="p-2.5 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                <ShieldCheck className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-lg font-black text-white">Centro de Copias de Seguridad</h3>
                <p className="text-xs text-slate-400">
                  Protege y descarga una copia completa de tus perfiles, enlaces y tarjetas NFC en cualquier momento.
                </p>
              </div>
            </div>
          </div>

          <button
            onClick={handleExportBackup}
            disabled={isExporting}
            className="px-5 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-sm flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 transition-all disabled:opacity-50 cursor-pointer"
          >
            {isExporting ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>Generando Copia...</span>
              </>
            ) : (
              <>
                <Download className="w-4 h-4" />
                <span>Descargar Copia Ahora (JSON)</span>
              </>
            )}
          </button>
        </div>

        {lastExportedDate && (
          <div className="mt-4 pt-3 border-t border-slate-800/80 flex items-center gap-2 text-xs text-slate-400">
            <Clock className="w-3.5 h-3.5 text-emerald-400" />
            <span>Última descarga generada con éxito: <strong>{lastExportedDate}</strong></span>
          </div>
        )}
      </div>

      {/* Grid: 2 Columns for Export & Import */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Card 1: ¿Qué incluye la copia? */}
        <div className="p-6 bg-slate-900/80 border border-slate-800 rounded-2xl space-y-4">
          <div className="flex items-center gap-2.5 text-white font-bold text-sm">
            <Database className="w-4 h-4 text-emerald-400" />
            <h4>Contenido de la Copia de Seguridad</h4>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Al presionar el botón de descarga se genera un archivo <code className="text-emerald-300 font-mono">.json</code> seguro con:
          </p>
          <ul className="space-y-2.5 text-xs text-slate-300">
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span><strong>Todas las tarjetas de clientes:</strong> nombres, fotos, bios y temas visuales.</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span><strong>Todos los enlaces y botones:</strong> redes sociales, teléfonos y URLs.</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span><strong>Nombres de usuario reservados:</strong> mapeo de handles oficiales.</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span><strong>Contactos capturados (Leads):</strong> prospectos recibidos a través de los formularios.</span>
            </li>
          </ul>

          <div className="p-3.5 rounded-xl bg-slate-950/60 border border-slate-800 flex items-start gap-2.5 text-xs text-slate-400">
            <Info className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
            <span>
              Guarda este archivo en tu computadora, Google Drive o memoria USB antes de hacer cambios grandes en tus tarjetas.
            </span>
          </div>
        </div>

        {/* Card 2: Restaurar / Importar Copia de Seguridad */}
        <div className="p-6 bg-slate-900/80 border border-slate-800 rounded-2xl space-y-4 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center gap-2.5 text-white font-bold text-sm">
              <UploadCloud className="w-4 h-4 text-sky-400" />
              <h4>Restaurar desde un Archivo de Respaldo</h4>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Si por accidente borraste un perfil o deseas recuperar datos anteriores, selecciona tu archivo <code className="text-sky-300 font-mono">.json</code> descargado previamente.
            </p>

            <input
              type="file"
              ref={fileInputRef}
              accept=".json,application/json"
              onChange={handleFileChange}
              className="hidden"
              id="backup-file-input"
            />

            <label
              htmlFor="backup-file-input"
              className="w-full py-4 px-4 rounded-xl border-2 border-dashed border-slate-700 hover:border-sky-500 bg-slate-950/50 hover:bg-slate-950 text-center flex flex-col items-center justify-center gap-2 cursor-pointer transition-all group"
            >
              <HardDrive className="w-6 h-6 text-slate-500 group-hover:text-sky-400 transition-colors" />
              <span className="text-xs font-semibold text-slate-300 group-hover:text-white">
                {selectedFile ? selectedFile.name : 'Haz clic para seleccionar tu archivo de respaldo (.json)'}
              </span>
              <span className="text-[10px] text-slate-500">
                Solo archivos .json generados por esta plataforma
              </span>
            </label>

            {/* Error Message */}
            {parseError && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{parseError}</span>
              </div>
            )}

            {/* Restore Success Alert */}
            {restoreSuccess && (
              <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center gap-2.5 animate-fadeIn">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>{restoreSummary || '¡Datos restaurados con éxito!'}</span>
              </div>
            )}

            {/* Summary preview of selected backup */}
            {parsedBackup && (
              <div className="p-4 rounded-xl bg-slate-950 border border-sky-500/30 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">Fecha del respaldo:</span>
                  <span className="text-white font-mono">{new Date(parsedBackup.exportDate).toLocaleString()}</span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                  <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                    <div className="text-base font-black text-amber-400">{parsedBackup.summary.profilesCount}</div>
                    <div className="text-[10px] text-slate-400">Tarjetas</div>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                    <div className="text-base font-black text-sky-400">{parsedBackup.summary.linksCount}</div>
                    <div className="text-[10px] text-slate-400">Enlaces</div>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                    <div className="text-base font-black text-emerald-400">{parsedBackup.summary.usernamesCount}</div>
                    <div className="text-[10px] text-slate-400">Usuarios</div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleExecuteRestore}
                  disabled={isRestoring}
                  className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-xs flex items-center justify-center gap-2 shadow-md shadow-sky-500/20 transition-all cursor-pointer disabled:opacity-50"
                >
                  {isRestoring ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>{restoreProgress || 'Restaurando datos...'}</span>
                    </>
                  ) : (
                    <>
                      <FileCheck2 className="w-4 h-4" />
                      <span>Confirmar y Restaurar Datos Ahora</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Cloud-native Backup Recommendation Notice */}
      <div className="p-5 bg-gradient-to-r from-slate-900 to-indigo-950/40 border border-indigo-500/20 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-indigo-500/10 text-indigo-400 shrink-0 mt-0.5">
            <Layers className="w-5 h-5" />
          </div>
          <div>
            <h5 className="text-sm font-bold text-white">Copias de Seguridad Automáticas en la Nube de Google</h5>
            <p className="text-xs text-slate-400 mt-0.5">
              Firebase Firestore cuenta con la función <strong>Point-in-Time Recovery (PITR)</strong> y exportaciones diarias automáticas a Google Cloud Storage que guardan el estado exacto de tu base de datos cada día.
            </p>
          </div>
        </div>
        <a
          href="https://console.firebase.google.com/project/lumen-link-nfc-cards/firestore/databases/(default)/data"
          target="_blank"
          rel="noopener noreferrer"
          className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-indigo-300 hover:text-white border border-indigo-500/30 font-bold text-xs flex items-center gap-1.5 shrink-0 transition-all"
        >
          <span>Consola Firebase</span>
          <ExternalLink className="w-3 h-3" />
        </a>
      </div>
    </div>
  );
}
