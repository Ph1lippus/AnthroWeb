import React, { useCallback, useEffect, useRef, useState } from 'react';
import { App } from '@capacitor/app';
import { AlertCircle, ArrowRight, Download, Sparkles, X } from 'lucide-react';
import {
    checkForDesktopUpdate,
    checkForUpdate,
    downloadAndInstall,
    getCurrentVersion,
    isCapacitorApp,
    isTauriApp,
} from '../services/updateService';
import type { DesktopUpdate } from '../services/updateService';

interface PendingUpdate {
    version: string;
    notes: string;
    kind: 'android' | 'desktop';
    url?: string;
}

const UpdateModal: React.FC = () => {
    const [update, setUpdate] = useState<PendingUpdate | null>(null);
    const [current, setCurrent] = useState<string | null>(null);
    const [downloading, setDownloading] = useState(false);
    const [progress, setProgress] = useState(0);
    const [error, setError] = useState<string | null>(null);
    const desktopUpdate = useRef<DesktopUpdate | null>(null);
    const downloadingRef = useRef(false);
    const modalOpen = useRef(false);

    useEffect(() => {
        let cancelled = false;

        if (!isCapacitorApp() && !isTauriApp()) return;

        const checkAndroid = async () => {
            const result = await checkForUpdate();
            if (cancelled || !result) return;
            modalOpen.current = true;
            setUpdate({ ...result.update, kind: 'android' });
            setCurrent(result.current);
        };

        const checkDesktop = async () => {
            try {
                const result = await checkForDesktopUpdate();
                if (cancelled || !result) return;
                desktopUpdate.current = result;
                modalOpen.current = true;
                setUpdate({ version: result.version, notes: result.notes, kind: 'desktop' });
                setCurrent(await getCurrentVersion());
            } catch {
                // Endpoint unreachable; the manual check on the App page reports it.
            }
        };

        const run = () => {
            if (isTauriApp()) {
                checkDesktop();
            } else {
                checkAndroid();
            }
        };
        run();

        // Desktop apps have no Capacitor resume event, so re-check when the
        // window regains focus (the app can stay open for days).
        const onFocus = () => {
            if (isTauriApp() && !downloadingRef.current && !modalOpen.current) run();
        };
        window.addEventListener('focus', onFocus);

        let resumeListener: Promise<{ remove: () => Promise<void> }> | null = null;
        if (isCapacitorApp()) {
            resumeListener = App.addListener('resume', () => {
                run();
            });
        }

        return () => {
            cancelled = true;
            window.removeEventListener('focus', onFocus);
            resumeListener?.then(listener => listener.remove());
        };
    }, []);

    const handleDismiss = useCallback(async () => {
        if (downloading) return;
        modalOpen.current = false;
        setUpdate(null);
        setError(null);
        const pending = desktopUpdate.current;
        desktopUpdate.current = null;
        if (pending) {
            try {
                await pending.close();
            } catch {
                // Already closed or never downloaded; nothing to clean up.
            }
        }
    }, [downloading]);

    useEffect(() => {
        if (!update) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && !downloadingRef.current) void handleDismiss();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [update, handleDismiss]);

    const handleInstall = async () => {
        if (!update) return;
        downloadingRef.current = true;
        setDownloading(true);
        setProgress(0);
        setError(null);
        try {
            if (update.kind === 'desktop') {
                await desktopUpdate.current?.install(setProgress);
                modalOpen.current = false;
                setUpdate(null);
            } else if (update.url) {
                await downloadAndInstall(update.url, setProgress);
                modalOpen.current = false;
                setUpdate(null);
            } else {
                throw new Error('No download link was provided for this release.');
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Update failed. Please try again.');
        } finally {
            downloadingRef.current = false;
            setDownloading(false);
        }
    };

    if (!update) return null;

    const isDesktop = update.kind === 'desktop';
    const installLabel = downloading
        ? isDesktop
            ? `Installing ${progress}%`
            : progress > 0
                ? `Downloading ${progress}%`
                : 'Downloading...'
        : isDesktop
            ? 'Update & restart'
            : 'Download & install';

    return (
        <div
            className="update-modal-overlay"
            onClick={() => { if (!downloading) void handleDismiss(); }}
        >
            <div
                className="update-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="update-modal-title"
                aria-busy={downloading}
                onClick={(e) => e.stopPropagation()}
            >
                <div className="update-modal-header">
                    <div className="update-modal-icon" aria-hidden="true">
                        <Sparkles size={20} />
                    </div>
                    <div className="update-modal-heading">
                        <h3 id="update-modal-title" className="update-modal-title">Update available</h3>
                        <p className="update-modal-subtitle">A newer version of AnthroWeb is ready</p>
                    </div>
                    <button
                        type="button"
                        className="update-modal-close"
                        onClick={() => void handleDismiss()}
                        disabled={downloading}
                        aria-label="Dismiss update"
                    >
                        <X size={16} />
                    </button>
                </div>

                <div className="update-modal-body">
                    <div className="update-modal-versions">
                        {current && (
                            <>
                                <span className="update-modal-version update-modal-version--current">v{current}</span>
                                <ArrowRight size={14} className="update-modal-version-arrow" aria-hidden="true" />
                            </>
                        )}
                        <span className="update-modal-version update-modal-version--latest">v{update.version}</span>
                    </div>

                    {update.notes.trim() && (
                        <div className="update-modal-notes">
                            <p className="update-modal-notes-label">What's new</p>
                            <pre className="update-modal-notes-body">{update.notes}</pre>
                        </div>
                    )}

                    {downloading && (
                        <div className="update-modal-progress">
                            <div className="update-modal-progress-track" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
                                <div
                                    className="update-modal-progress-fill"
                                    style={{ width: `${Math.max(progress, 4)}%` }}
                                />
                            </div>
                            <span className="update-modal-progress-label">
                                {progress > 0 ? `${progress}%` : 'Preparing download…'}
                            </span>
                        </div>
                    )}

                    {error && (
                        <p className="update-modal-error" role="alert">
                            <AlertCircle size={15} aria-hidden="true" />
                            <span>{error}</span>
                        </p>
                    )}
                </div>

                <div className="update-modal-actions">
                    <button
                        type="button"
                        className="update-modal-btn update-modal-btn-cancel"
                        onClick={() => void handleDismiss()}
                        disabled={downloading}
                    >
                        Later
                    </button>
                    <button
                        type="button"
                        className="update-modal-btn update-modal-btn-confirm"
                        onClick={() => void handleInstall()}
                        disabled={downloading}
                    >
                        <Download size={15} aria-hidden="true" />
                        {installLabel}
                    </button>
                </div>

                <p className="update-modal-hint">
                    {isDesktop
                        ? 'The update downloads in the background and the app restarts when it is ready.'
                        : 'The APK downloads and opens the Android installer automatically.'}
                </p>
            </div>
        </div>
    );
};

export default UpdateModal;
