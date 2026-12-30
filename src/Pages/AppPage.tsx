import React, { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import Title from '../Components/Title';
import { getNightThemeOverride, setNightThemeOverride, type ThemeOverride } from '../hooks/useNightTheme';
import { RotateCw, Download, Info, ChevronRight, MapPin, X } from 'lucide-react';
import { checkForDesktopUpdate, checkForUpdate, downloadAndInstall, fetchLatestUpdate, getCurrentVersion, isCapacitorApp, isTauriApp } from '../services/updateService';
import type { DesktopUpdate, UpdateInfo } from '../services/updateService';
import { useInlineError } from '../Components/Feedback/useNotice';
import { useUserSettings } from '../hooks/useUserSettings';
import { updateUserSettings } from '../services/profileService';
import { savedLocation, searchCity } from '../services/ambientService';
import type { CityResult } from '../services/ambientService';
import { queryKeys } from '../utils/queryKeys';

type CheckStatus = 'idle' | 'checking' | 'up-to-date' | 'available' | 'unavailable';

const AppPage: React.FC = () => {
    const [latestUpdate, setLatestUpdate] = useState<UpdateInfo | null>(null);
    const [checkingUpdate, setCheckingUpdate] = useState(true);
    const [currentVersion, setCurrentVersion] = useState<string | null>(null);
    const [checkStatus, setCheckStatus] = useState<CheckStatus>('idle');
    const [checkedUpdate, setCheckedUpdate] = useState<UpdateInfo | null>(null);
    const [installing, setInstalling] = useState(false);
    const [installProgress, setInstallProgress] = useState(0);
    const [desktopUpdate, setDesktopUpdate] = useState<DesktopUpdate | null>(null);
    const [themeOverride, setThemeOverride] = useState<ThemeOverride>(() => getNightThemeOverride());
    const [, raiseInstallError, clearInstallError] = useInlineError();

    const queryClient = useQueryClient();
    const { settings, refetch } = useUserSettings();
    const [weatherQuery, setWeatherQuery] = useState('');
    const [weatherResults, setWeatherResults] = useState<CityResult[]>([]);
    const [weatherSearching, setWeatherSearching] = useState(false);
    const [savingApp, setSavingApp] = useState(false);
    const location = savedLocation(settings);

    const patchSettings = async (patch: Record<string, unknown>) => {
        if (!settings || savingApp) return;
        setSavingApp(true);
        try {
            await updateUserSettings({ ...settings, ...patch } as typeof settings);
            await queryClient.invalidateQueries({ queryKey: queryKeys.userSettings });
            refetch();
        } finally {
            setSavingApp(false);
        }
    };

    const findCity = async () => {
        const query = weatherQuery.trim();
        if (query.length < 2) return;
        setWeatherSearching(true);
        try {
            setWeatherResults(await searchCity(query));
        } finally {
            setWeatherSearching(false);
        }
    };

    const chooseCity = async (city: CityResult) => {
        await patchSettings({
            weather_lat: city.latitude,
            weather_lon: city.longitude,
            weather_place: [city.name, city.country].filter(Boolean).join(', '),
        });
        setWeatherResults([]);
        setWeatherQuery('');
    };

    useEffect(() => {
        let cancelled = false;
        const load = async () => {
            if (isTauriApp()) {
                const [current, update] = await Promise.all([
                    getCurrentVersion(),
                    checkForDesktopUpdate().catch(() => null),
                ]);
                if (cancelled) return;
                setCurrentVersion(current);
                setDesktopUpdate(update);
                if (update) {
                    setLatestUpdate({ version: update.version, url: '', notes: update.notes });
                }
                setCheckingUpdate(false);
                return;
            }
            const [update, current] = await Promise.all([
                fetchLatestUpdate(),
                getCurrentVersion(),
            ]);
            if (!cancelled) {
                setLatestUpdate(update);
                setCurrentVersion(current);
                setCheckingUpdate(false);
            }
        };
        load();
        return () => { cancelled = true; };
    }, []);

    const handleCheck = async () => {
        setCheckStatus('checking');
        clearInstallError();

        if (isTauriApp()) {
            try {
                const found = await checkForDesktopUpdate();
                setDesktopUpdate(found);
                const info = found
                    ? { version: found.version, url: '', notes: found.notes }
                    : null;
                if (info) setLatestUpdate(info);
                setCheckedUpdate(info);
                setCheckStatus(info ? 'available' : 'up-to-date');
            } catch {
                setCheckedUpdate(null);
                setCheckStatus('unavailable');
            }
            return;
        }

        const latest = await fetchLatestUpdate();
        if (!latest) {
            setLatestUpdate(null);
            setCheckedUpdate(null);
            setCheckStatus('unavailable');
            return;
        }
        setLatestUpdate(latest);
        if (!isCapacitorApp()) {
            setCheckedUpdate(latest);
            setCheckStatus('available');
            return;
        }
        const result = await checkForUpdate();
        if (result) {
            setCheckedUpdate(result.update);
            setCheckStatus('available');
        } else {
            setCheckedUpdate(null);
            setCheckStatus('up-to-date');
        }
    };

    const handleInstall = async (update?: UpdateInfo) => {
        if (isTauriApp()) {
            if (!desktopUpdate) return;
            setInstalling(true);
            setInstallProgress(0);
            clearInstallError();
            try {
                await desktopUpdate.install(setInstallProgress);
            } catch (err) {
                raiseInstallError(err instanceof Error ? err.message : 'Update failed. Please try again.');
            } finally {
                setInstalling(false);
            }
            return;
        }
        const target = update ?? checkedUpdate ?? latestUpdate;
        if (!target) return;
        if (!isCapacitorApp()) {
            window.open(target.url, '_blank');
            return;
        }
        setInstalling(true);
        clearInstallError();
        try {
            await downloadAndInstall(target.url, setInstallProgress);
        } catch (err) {
            raiseInstallError(err instanceof Error ? err.message : 'Update failed. Please try again.');
        } finally {
            setInstalling(false);
        }
    };

    const versionLabel = currentVersion
        ? `v${currentVersion}`
        : latestUpdate
            ? `v${latestUpdate.version}`
            : checkingUpdate
                ? 'checking for updates...'
                : 'unknown';

    const checkDescription =
        checkStatus === 'checking' ? 'Checking for the latest release...'
        : checkStatus === 'up-to-date' ? `You're on the latest version (v${latestUpdate?.version ?? currentVersion ?? 'latest'})`
        : checkStatus === 'available' ? `Update to v${checkedUpdate?.version} is available`
        : checkStatus === 'unavailable' ? 'Could not check for updates. Try again later.'
        : 'Check if a newer version of the app is available';

    return (
        <>
            <Title title="App" />
            <div className="settings-container">
                    <div className="settings-header">
                        <p className="settings-subtitle">AnthroWeb {versionLabel}</p>
                    </div>

                    <div className="settings-list">
                        <div className="settings-item" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                            <div className="settings-item-content">
                                <span className="settings-item-title">Primary background</span>
                                <span className="settings-item-description">
                                    Auto follows the hour (green by day, red at night). A manual choice lasts until the next scheduled change.
                                </span>
                            </div>
                            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
                                {(['auto', 'day', 'night'] as ThemeOverride[]).map(mode => (
                                    <button
                                        key={mode}
                                        type="button"
                                        className="btn-action"
                                        onClick={() => {
                                            setNightThemeOverride(mode);
                                            setThemeOverride(mode);
                                        }}
                                        style={{ opacity: themeOverride === mode ? 1 : 0.5 }}
                                    >
                                        {mode === 'auto' ? 'Auto' : mode === 'day' ? 'Green' : 'Red'}
                                    </button>
                                ))}
                            </div>
                        </div>
                        <button
                            className="settings-item"
                            onClick={handleCheck}
                            disabled={checkStatus === 'checking'}
                        >
                            <RotateCw />
                            <div className="settings-item-content">
                                <span className="settings-item-title">Check for Updates</span>
                                <span className="settings-item-description">{checkDescription}</span>
                            </div>
                            <div className="settings-item-arrow">
                                <ChevronRight />
                            </div>
                        </button>

                        <div className="settings-item" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                            <div className="settings-item-content">
                                <span className="settings-item-title">Ambient bar</span>
                                <span className="settings-item-description">
                                    The clock, weather, next deadline and birthday across the top of the app.
                                </span>
                            </div>
                            <div className="app-settings-row">
                                <label className="app-settings-check">
                                    <input
                                        type="checkbox"
                                        checked={settings?.ambient_bar_enabled !== false}
                                        disabled={!settings || savingApp}
                                        onChange={event => void patchSettings({ ambient_bar_enabled: event.target.checked })}
                                    />
                                    Show bar
                                </label>
                                <label className="app-settings-check">
                                    <input
                                        type="checkbox"
                                        checked={settings?.clock_24h !== false}
                                        disabled={!settings || savingApp}
                                        onChange={event => void patchSettings({ clock_24h: event.target.checked })}
                                    />
                                    24-hour clock
                                </label>
                                <label className="app-settings-check">
                                    Units
                                    <select
                                        className="form-control app-settings-select"
                                        value={settings?.weather_units ?? 'metric'}
                                        disabled={!settings || savingApp}
                                        onChange={event => void patchSettings({ weather_units: event.target.value })}
                                    >
                                        <option value="metric">°C</option>
                                        <option value="imperial">°F</option>
                                    </select>
                                </label>
                            </div>

                            <div className="app-settings-location">
                                <span className="form-label">Weather location</span>
                                {location ? (
                                    <div className="app-settings-place">
                                        <span><MapPin size={13} aria-hidden="true" /> {location.place}</span>
                                        <button
                                            type="button"
                                            className="domain-icon-btn domain-icon-btn--danger"
                                            aria-label="Clear weather location"
                                            disabled={savingApp}
                                            onClick={() => void patchSettings({ weather_lat: null, weather_lon: null, weather_place: null })}
                                        >
                                            <X size={13} />
                                        </button>
                                    </div>
                                ) : (
                                    <span className="settings-item-description">No location set, so the bar has no weather.</span>
                                )}
                                <div className="domain-inline-form">
                                    <input
                                        className="form-control"
                                        value={weatherQuery}
                                        placeholder="Search a city"
                                        onChange={event => setWeatherQuery(event.target.value)}
                                        onKeyDown={event => { if (event.key === 'Enter') void findCity(); }}
                                    />
                                    <button type="button" className="btn-secondary" disabled={weatherSearching} onClick={() => void findCity()}>
                                        Search
                                    </button>
                                </div>
                                {weatherResults.length > 0 && (
                                    <div className="app-settings-results">
                                        {weatherResults.map(city => (
                                            <button
                                                key={`${city.latitude},${city.longitude}`}
                                                type="button"
                                                onClick={() => void chooseCity(city)}
                                            >
                                                {city.name}{city.admin1 ? `, ${city.admin1}` : ''} · {city.country}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="settings-item">
                            <div className="settings-item-content">
                                <span className="settings-item-title">Display currency</span>
                                <span className="settings-item-description">Used for the Money page and dashboard totals.</span>
                            </div>
                            <select
                                className="form-control app-settings-select"
                                value={settings?.display_currency ?? 'EUR'}
                                disabled={!settings || savingApp}
                                onChange={event => void patchSettings({ display_currency: event.target.value })}
                                aria-label="Display currency"
                            >
                                {['EUR', 'USD', 'GBP', 'CHF', 'SEK', 'PLN'].map(code => (
                                    <option key={code} value={code}>{code}</option>
                                ))}
                            </select>
                        </div>
                    </div>

                    {checkStatus === 'available' && checkedUpdate && (
                        <div className="settings-update-box">
                            <div className="settings-update-info">
                                <span className="settings-update-title">
                                    AnthroWeb v{checkedUpdate.version}
                                </span>
                                <span className="settings-update-note">
                                    <Info />
                                    {checkedUpdate.notes || 'A new version is available.'}
                                </span>
                            </div>
                            <button
                                className="settings-update-btn"
                                onClick={() => handleInstall(checkedUpdate)}
                                disabled={installing}
                            >
                                <Download />
                                {installing
                                    ? isTauriApp()
                                        ? `Installing ${installProgress}%`
                                        : installProgress > 0
                                            ? `Downloading ${installProgress}%`
                                            : 'Downloading...'
                                    : isTauriApp() || isCapacitorApp()
                                        ? 'Update & Install'
                                        : 'Download APK'}
                            </button>
                        </div>
                    )}

                    <div className="settings-footer">
                        <p className="settings-version">AnthroWeb {versionLabel}</p>
                    </div>
                </div>
        </>
    );
};

export default AppPage;
