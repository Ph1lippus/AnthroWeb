import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Cake, CalendarClock, Check, Cloud, ListChecks, MapPin, Wind } from 'lucide-react';
import { useUserSettings } from '../hooks/useUserSettings';
import { useAmbient } from '../hooks/useAmbient';
import { useAcademicAlerts } from '../hooks/useAcademicAlerts';
import { useAuthSession } from '../hooks/useAuthSession';
import { aqiBand, weatherCodeInfo } from '../services/ambientService';
import { getDailyLogByDate } from '../services/dailyLogService';
import { dailyCheckinsFor } from '../utils/dailyCheckins';
import { queryKeys } from '../utils/queryKeys';
import { todayString } from '../utils/dates';

/**
 * The thin bar that sits across the top of the app.
 *
 * The clock, weather and birthday are ambient; the check-in list and next
 * deadline are interactive because they point to the page that answers them.
 *
 * Weather is behind a hover/focus panel because three numbers and a label do not
 * fit a 34px strip, and showing temperature alone was the version that made it
 * look like the air quality did not exist. The provider is Open-Meteo: no key,
 * no account, and a graceful null when it cannot be reached.
 */
const AmbientBar: React.FC = () => {
    const { settings } = useUserSettings();
    const { user } = useAuthSession();
    const { data: alerts } = useAcademicAlerts();
    const { location, weather } = useAmbient(settings);
    const [now, setNow] = useState(() => new Date());
    const [weatherOpen, setWeatherOpen] = useState(false);
    const [checkinsHovered, setCheckinsHovered] = useState(false);
    const [checkinsFocused, setCheckinsFocused] = useState(false);
    const [checkinsTouchOpen, setCheckinsTouchOpen] = useState(false);
    const checkinsRef = useRef<HTMLDivElement>(null);
    const checkinsOpen = checkinsHovered || checkinsFocused || checkinsTouchOpen;
    const today = todayString();
    const { data: dailyLog, isError: dailyLogError } = useQuery({
        queryKey: queryKeys.dailyLogByDate(today),
        queryFn: () => getDailyLogByDate(today),
        enabled: !!user,
        staleTime: 30_000,
    });

    useEffect(() => {
        const timer = window.setInterval(() => setNow(new Date()), 1000);
        return () => window.clearInterval(timer);
    }, []);

    const ambientEnabled = !!user && settings?.ambient_bar_enabled !== false;

    // Reserving the strip from the body rather than each page keeps the offset
    // in one place. A page that forgets to add it would have its first row under
    // the bar, and there are too many page wrappers to trust every one of them
    // to remember.
    useEffect(() => {
        if (!ambientEnabled) return;
        document.body.classList.add('ambient-bar-visible');
        return () => document.body.classList.remove('ambient-bar-visible');
    }, [ambientEnabled]);

    const name = useMemo(() => {
        const metadata = (user?.user_metadata ?? {}) as Record<string, unknown>;
        const candidate = metadata.username ?? metadata.full_name ?? metadata.name
            ?? user?.email?.split('@')[0] ?? '';
        return String(candidate);
    }, [user]);

    // On phones the fixed ambient bar sits under the status bar / notch. Read its
    // actual height (including safe-area padding) so content is pushed down by the
    // real bar height, not a hard-coded 34px.
    const hasNextAlert = !!(alerts ?? [])[0];
    useEffect(() => {
        if (!ambientEnabled) return;
        const update = () => {
            const bar = document.querySelector<HTMLElement>('.ambient-bar');
            const height = bar ? Math.ceil(bar.getBoundingClientRect().height) : 34;
            document.body.style.setProperty('--ambient-bar-height', `${height}px`);
        };
        update();
        window.addEventListener('resize', update);
        return () => {
            window.removeEventListener('resize', update);
            document.body.style.removeProperty('--ambient-bar-height');
        };
    }, [ambientEnabled, settings?.date_of_birth, location?.place, weather?.temperature, weather?.weatherCode, weather?.aqi, hasNextAlert, name]);

    const clock24h = settings?.clock_24h ?? true;
    const imperial = settings?.weather_units === 'imperial';
    const tempUnit = imperial ? '°F' : '°C';
    const windUnit = imperial ? 'mph' : 'km/h';

    const time = now.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: !clock24h,
    });
    const date = now.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });



    // A birthday is a date comparison, not a time one: the year in
    // `date_of_birth` is the birth year, not this year.
    const birthday = useMemo(() => {
        const dob = settings?.date_of_birth;
        if (!dob) return false;
        const [, month, day] = dob.split('-');
        return Number(month) === now.getMonth() + 1 && Number(day) === now.getDate();
    }, [settings?.date_of_birth, now]);
    const currentHour = now.getHours();
    const checkins = useMemo(
        () => dailyLog === undefined ? [] : dailyCheckinsFor(dailyLog, currentHour),
        [dailyLog, currentHour],
    );

    useEffect(() => {
        if (!checkinsTouchOpen) return;
        const closeOnOutsidePointer = (event: PointerEvent) => {
            if (event.target instanceof Node && !checkinsRef.current?.contains(event.target)) {
                setCheckinsTouchOpen(false);
            }
        };
        document.addEventListener('pointerdown', closeOnOutsidePointer);
        return () => document.removeEventListener('pointerdown', closeOnOutsidePointer);
    }, [checkinsTouchOpen]);

    if (!ambientEnabled) return null;

    const info = weather ? weatherCodeInfo(weather.weatherCode) : null;
    const aqi = weather ? aqiBand(weather.aqi) : null;
    const nextAlert = (alerts ?? [])[0];
    const firstName = name.split(/[\s._-]/)[0];

    return (
        <div className="ambient-bar" role="region" aria-label="Ambient information">
            <div className="ambient-bar-left">
                {birthday ? (
                    <span className="ambient-birthday">
                        <Cake size={13} aria-hidden="true" />
                        Happy birthday{firstName ? `, ${firstName}` : ''}
                    </span>
                ) : (
                    <span className="ambient-date">{date}</span>
                )}
                {location && (
                    <Link to="/Settings/App" className="ambient-place">
                        <MapPin size={11} aria-hidden="true" /> {location.place}
                    </Link>
                )}
            </div>

            <time className="ambient-clock" dateTime={now.toISOString()} aria-label="Current time">
                {time}
            </time>

            <div className="ambient-bar-right">
                <div
                    ref={checkinsRef}
                    className="ambient-checkins"
                    onMouseEnter={() => setCheckinsHovered(true)}
                    onMouseLeave={() => setCheckinsHovered(false)}
                    onFocusCapture={() => setCheckinsFocused(true)}
                    onBlurCapture={event => {
                        const next = event.relatedTarget;
                        if (!(next instanceof Node) || !event.currentTarget.contains(next)) {
                            setCheckinsFocused(false);
                        }
                    }}
                >
                    <button
                        type="button"
                        className={`ambient-checkins-trigger${dailyLog !== undefined && checkins.length ? ' ambient-checkins-trigger--pending' : ''}`}
                        aria-expanded={checkinsOpen}
                        aria-label={dailyLogError ? "Today's check-ins unavailable" : dailyLog === undefined ? "Checking today's entries" : checkins.length ? `${checkins.length} check-ins left today` : 'All due check-ins complete'}
                        onClick={() => {
                            if (typeof window !== 'undefined' && window.matchMedia('(hover: none), (pointer: coarse)').matches) {
                                setCheckinsTouchOpen(open => !open);
                            }
                        }}
                    >
                        {dailyLog !== undefined && !dailyLogError && !checkins.length
                            ? <Check size={13} aria-hidden="true" />
                            : <ListChecks size={13} aria-hidden="true" />}
                        {dailyLogError ? 'Unavailable' : dailyLog === undefined ? 'Checking…' : checkins.length ? `${checkins.length} left` : 'All set'}
                    </button>
                    {checkinsOpen && (
                        <div className="ambient-checkins-panel" role="status">
                            {dailyLogError ? (
                                <p>Could not load today’s check-ins. Try again in a moment.</p>
                            ) : dailyLog === undefined ? (
                                <p>Loading today’s entries…</p>
                            ) : checkins.length ? (
                                <>
                                    <strong>Still to check in</strong>
                                    <ul>
                                        {checkins.map(item => (
                                            <li key={item.label}>
                                                <Link
                                                    to={item.to}
                                                    onClick={() => {
                                                        setCheckinsHovered(false);
                                                        setCheckinsFocused(false);
                                                        setCheckinsTouchOpen(false);
                                                    }}
                                                >
                                                    {item.label}
                                                </Link>
                                            </li>
                                        ))}
                                    </ul>
                                </>
                            ) : (
                                <>
                                    <strong>You’re all caught up</strong>
                                    <p>Nothing due at this time.</p>
                                </>
                            )}
                        </div>
                    )}
                </div>
                {weather && (
                    <div
                        className="ambient-weather"
                        onMouseEnter={() => setWeatherOpen(true)}
                        onMouseLeave={() => setWeatherOpen(false)}
                    >
                        <button
                            type="button"
                            className="ambient-weather-trigger"
                            aria-expanded={weatherOpen}
                            aria-label={`Weather: ${Math.round(weather.temperature)}${tempUnit}, ${info?.label}. ${aqi?.label ?? 'Air quality unknown'}.`}
                            onFocus={() => setWeatherOpen(true)}
                            onBlur={() => setWeatherOpen(false)}
                            onClick={() => setWeatherOpen(open => !open)}
                        >
                            <Cloud size={13} aria-hidden="true" />
                            {Math.round(weather.temperature)}{tempUnit}
                            {aqi && aqi.tone !== 'muted' && (
                                <span className={`ambient-aqi ambient-aqi--${aqi.tone}`} aria-hidden="true" />
                            )}
                        </button>

                        <div className={`ambient-weather-panel${weatherOpen ? ' is-open' : ''}`} role="status">
                            <div className="ambient-weather-head">
                                <span>{info?.label}</span>
                                <span>{Math.round(weather.temperature)}{tempUnit}</span>
                            </div>
                            <div className="ambient-weather-row">
                                <span>Feels like</span>
                                <span>{Math.round(weather.apparent)}{tempUnit}</span>
                            </div>
                            <div className="ambient-weather-row">
                                <span>Humidity</span>
                                <span>{Math.round(weather.humidity)}%</span>
                            </div>
                            <div className="ambient-weather-row">
                                <span className="ambient-weather-row__label"><Wind size={11} aria-hidden="true" /> Wind</span>
                                <span>{Math.round(weather.wind)} {windUnit}</span>
                            </div>
                            <div className="ambient-weather-rule" />
                            <div className="ambient-weather-row">
                                <span>Air quality</span>
                                <span className={`ambient-aqi-text ambient-aqi-text--${aqi?.tone ?? 'muted'}`}>
                                    {aqi?.label}{weather.aqi != null ? ` (${Math.round(weather.aqi)})` : ''}
                                </span>
                            </div>
                            {weather.pm25 != null && (
                                <div className="ambient-weather-row">
                                    <span>PM2.5</span>
                                    <span>{Math.round(weather.pm25)} µg/m³</span>
                                </div>
                            )}
                            {weather.pm10 != null && (
                                <div className="ambient-weather-row">
                                    <span>PM10</span>
                                    <span>{Math.round(weather.pm10)} µg/m³</span>
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {!location && (
                    <Link to="/Settings/App" className="ambient-weather-missing">
                        Set weather
                    </Link>
                )}

                {nextAlert && (
                    <Link to="/Academic" className={`ambient-deadline${nextAlert.urgent ? ' ambient-deadline--urgent' : ''}`}>
                        <CalendarClock size={12} aria-hidden="true" />
                        {nextAlert.text}
                    </Link>
                )}
            </div>
        </div>
    );
};

export default AmbientBar;
