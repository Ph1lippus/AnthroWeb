import React, { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ExportRangeDays } from '../services/exportService';
import { exportAllData } from '../services/exportService';
import { importBackup, parseBackup, previewBackup, readBackupFile } from '../services/importService';
import type { BackupFile, BackupPreview, ImportResult } from '../services/importService';

interface ExportRangeModalProps {
    open: boolean;
    onClose: () => void;
}

const OPTIONS: { label: string; days: ExportRangeDays }[] = [
    { label: '7 Days', days: 7 },
    { label: '14 Days', days: 14 },
    { label: '30 Days', days: 30 },
    { label: '90 Days', days: 90 },
    { label: 'Forever', days: null },
];

const ExportRangeModal: React.FC<ExportRangeModalProps> = ({ open, onClose }) => {
    const queryClient = useQueryClient();
    const fileInput = useRef<HTMLInputElement | null>(null);
    const [tab, setTab] = useState<'export' | 'import'>('export');
    const [busy, setBusy] = useState(false);
    const [progress, setProgress] = useState<string>('');
    const [error, setError] = useState<string | null>(null);
    const [file, setFile] = useState<BackupFile | null>(null);
    const [preview, setPreview] = useState<BackupPreview | null>(null);
    const [mode, setMode] = useState<'skip' | 'merge'>('skip');
    const [result, setResult] = useState<ImportResult | null>(null);

    if (!open) return null;

    const reset = () => {
        setBusy(false);
        setProgress('');
        setError(null);
        setFile(null);
        setPreview(null);
        setResult(null);
    };

    const close = () => {
        if (busy) return;
        reset();
        onClose();
    };

    const handleExport = async (days: ExportRangeDays) => {
        setBusy(true);
        setError(null);
        setProgress('Starting export…');
        try {
            await exportAllData(days, p => {
                setProgress(`Exporting ${p.done}/${p.total}: ${p.current}`);
            });
            reset();
            onClose();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Export failed.');
        } finally {
            setBusy(false);
        }
    };

    const chooseFile = async (selected: File | undefined) => {
        if (!selected) return;
        setError(null);
        setResult(null);
        try {
            const parsed = await readBackupFile(selected);
            setFile(parsed);
            setPreview(previewBackup(parsed));
        } catch (err) {
            setFile(null);
            setPreview(null);
            setError(err instanceof Error ? err.message : 'Could not read that file.');
        }
    };

    const handleImport = async () => {
        if (!file) return;
        setBusy(true);
        setError(null);
        setProgress('Restoring backup…');
        try {
            // Re-validate so a stale in-memory selection cannot bypass parsing.
            const parsed = parseBackup(JSON.stringify(file));
            const outcome = await importBackup(parsed, { mode });
            setResult(outcome);
            setProgress('');
            // A restore can touch almost every table; drop the persisted cache
            // so no page shows a pre-import snapshot or autosaves it back.
            await queryClient.clear();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Import failed.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="import-modal-overlay" onClick={close}>
            <div
                className="import-modal-card delete-modal-card confirm-modal-card"
                role="dialog"
                aria-modal="true"
                aria-label="Backup data"
                onClick={e => e.stopPropagation()}
            >
                <h3 className="confirm-modal-title">Backup data</h3>
                <div className="flex gap-2 justify-center mt-3">
                    <button
                        type="button"
                        className={tab === 'export' ? 'btn-form-submit' : 'btn-form-cancel'}
                        onClick={() => { setTab('export'); setError(null); setProgress(''); }}
                    >
                        Export
                    </button>
                    <button
                        type="button"
                        className={tab === 'import' ? 'btn-form-submit' : 'btn-form-cancel'}
                        onClick={() => { setTab('import'); setError(null); setProgress(''); }}
                    >
                        Import
                    </button>
                </div>

                {tab === 'export' ? (
                    <>
                        <p className="confirm-modal-description mt-3">
                            Choose how far back to include date-based records. Reference data is always included in full.
                            Notes, settings and vault contents are never exported.
                        </p>
                        <div className="flex flex-col gap-2 mt-4">
                            {OPTIONS.map(opt => (
                                <button
                                    key={String(opt.days)}
                                    type="button"
                                    className="btn-form-submit"
                                    disabled={busy}
                                    onClick={() => { void handleExport(opt.days); }}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>
                    </>
                ) : (
                    <>
                        <p className="confirm-modal-description mt-3">
                            Restore a backup JSON file. Existing records are kept by default; only missing records are added.
                            Notes, settings and vault contents are never imported.
                        </p>
                        <input
                            ref={fileInput}
                            type="file"
                            accept=".json,application/json"
                            style={{ display: 'none' }}
                            onChange={e => { void chooseFile(e.target.files?.[0]); e.target.value = ''; }}
                        />
                        <button
                            type="button"
                            className="btn-form-submit mt-3"
                            disabled={busy}
                            onClick={() => fileInput.current?.click()}
                        >
                            Choose backup file
                        </button>

                        {preview && file && (
                            <div className="confirm-modal-description mt-3" style={{ textAlign: 'left' }}>
                                <strong>{preview.totalRows} records</strong>
                                {preview.exportedAt ? ` · exported ${preview.exportedAt.slice(0, 10)}` : ''}
                                <div style={{ maxHeight: '140px', overflowY: 'auto', marginTop: '0.4rem', fontSize: '0.85em' }}>
                                    {preview.counts.map(c => (
                                        <div key={c.table}>{c.table}: {c.rows}</div>
                                    ))}
                                </div>
                                {preview.warnings.map(w => (
                                    <div key={w} style={{ color: 'var(--color-warning, #ffb84d)', marginTop: '0.3rem' }}>{w}</div>
                                ))}
                                <div className="flex gap-2 justify-center mt-3">
                                    <button
                                        type="button"
                                        className={mode === 'skip' ? 'btn-form-submit' : 'btn-form-cancel'}
                                        onClick={() => setMode('skip')}
                                    >
                                        Skip existing (safe)
                                    </button>
                                    <button
                                        type="button"
                                        className={mode === 'merge' ? 'btn-form-submit' : 'btn-form-cancel'}
                                        onClick={() => setMode('merge')}
                                    >
                                        Update existing
                                    </button>
                                </div>
                                <button
                                    type="button"
                                    className="btn-form-submit mt-3"
                                    disabled={busy || preview.totalRows === 0}
                                    onClick={() => { void handleImport(); }}
                                >
                                    {busy ? 'Importing…' : `Import ${preview.totalRows} records`}
                                </button>
                            </div>
                        )}

                        {result && (
                            <p className="confirm-modal-description mt-3">
                                Imported {result.inserted}, updated {result.updated}, skipped {result.skipped}.
                                {result.errors.length > 0 ? ` ${result.errors.length} errors.` : ''}
                            </p>
                        )}
                    </>
                )}

                {progress && busy && (
                    <p className="confirm-modal-description mt-3">{progress}</p>
                )}
                {error && (
                    <p className="confirm-modal-description mt-3" style={{ color: 'var(--color-danger, #ff5555)' }}>
                        {error}
                    </p>
                )}
                {result?.errors.slice(0, 5).map((message, i) => (
                    <p key={i} className="confirm-modal-description" style={{ color: 'var(--color-danger, #ff5555)', fontSize: '0.8em' }}>
                        {message}
                    </p>
                ))}
                <div className="flex gap-2 justify-center mt-4">
                    <button
                        type="button"
                        onClick={close}
                        className="btn-form-cancel"
                        disabled={busy}
                    >
                        Cancel
                    </button>
                </div>
            </div>
        </div>
    );
};

export default ExportRangeModal;
