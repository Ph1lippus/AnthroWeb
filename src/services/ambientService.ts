/**
 * Weather and air quality for the ambient bar.
 *
 * Open-Meteo is used because it needs no key, no account and no attribution
 * beyond a link, and it returns both a forecast and an air-quality reading from
 * two small JSON endpoints. Everything here degrades to `null`: offline, blocked
 * or rate-limited should hide the chip, not break the shell it sits in.
 */

export interface AmbientWeather {
    temperature: number;
    apparent: number;
    humidity: number;
    wind: number;
    weatherCode: number;
    aqi: number | null;
    pm25: number | null;
    pm10: number | null;
    fetchedAt: string;
}

export interface CityResult {
    name: string;
    country: string;
    admin1?: string;
    latitude: number;
    longitude: number;
}

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const AIR_URL = 'https://air-quality-api.open-meteo.com/v1/air-quality';
const GEOCODE_URL = 'https://geocoding-api.open-meteo.com/v1/search';

export interface WeatherCodeInfo {
    label: string;
    icon: string;
}

/** WMO weather codes, collapsed to the handful of labels worth showing. */
export const weatherCodeInfo = (code: number): WeatherCodeInfo => {
    if (code === 0) return { label: 'Clear', icon: 'sun' };
    if (code === 1) return { label: 'Mostly clear', icon: 'sun' };
    if (code === 2) return { label: 'Partly cloudy', icon: 'cloud-sun' };
    if (code === 3) return { label: 'Overcast', icon: 'cloud' };
    if (code === 45 || code === 48) return { label: 'Fog', icon: 'cloud-fog' };
    if (code >= 51 && code <= 57) return { label: 'Drizzle', icon: 'cloud-drizzle' };
    if (code >= 61 && code <= 67) return { label: 'Rain', icon: 'cloud-rain' };
    if (code >= 71 && code <= 77) return { label: 'Snow', icon: 'cloud-snow' };
    if (code >= 80 && code <= 82) return { label: 'Showers', icon: 'cloud-rain' };
    if (code === 85 || code === 86) return { label: 'Snow showers', icon: 'cloud-snow' };
    if (code >= 95) return { label: 'Thunderstorm', icon: 'cloud-lightning' };
    return { label: 'Weather', icon: 'cloud' };
};

/** European AQI bands, which is what Open-Meteo returns for this endpoint. */
export const aqiBand = (aqi: number | null): { label: string; tone: string } => {
    if (aqi == null) return { label: 'Unknown', tone: 'muted' };
    if (aqi <= 20) return { label: 'Good', tone: 'good' };
    if (aqi <= 40) return { label: 'Fair', tone: 'good' };
    if (aqi <= 60) return { label: 'Moderate', tone: 'warn' };
    if (aqi <= 80) return { label: 'Poor', tone: 'bad' };
    if (aqi <= 100) return { label: 'Very poor', tone: 'bad' };
    return { label: 'Extremely poor', tone: 'bad' };
};

const getJson = async (url: string): Promise<Record<string, unknown> | null> => {
    try {
        const response = await fetch(url);
        if (!response.ok) return null;
        return (await response.json()) as Record<string, unknown>;
    } catch {
        return null;
    }
};

export const getAmbientWeather = async (
    latitude: number,
    longitude: number,
    units: 'metric' | 'imperial',
): Promise<AmbientWeather | null> => {
    const temperatureUnit = units === 'imperial' ? 'fahrenheit' : 'celsius';
    const windUnit = units === 'imperial' ? 'mph' : 'kmh';

    const forecastUrl =
        `${FORECAST_URL}?latitude=${latitude}&longitude=${longitude}` +
        '&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code' +
        `&temperature_unit=${temperatureUnit}&wind_speed_unit=${windUnit}&timezone=auto`;

    const airUrl =
        `${AIR_URL}?latitude=${latitude}&longitude=${longitude}` +
        '&current=pm2_5,pm10,european_aqi&timezone=auto';

    const [forecast, air] = await Promise.all([getJson(forecastUrl), getJson(airUrl)]);
    if (!forecast) return null;

    const current = (forecast.current ?? {}) as Record<string, number>;
    const airCurrent = (air?.current ?? {}) as Record<string, number>;

    return {
        temperature: Number(current.temperature_2m ?? 0),
        apparent: Number(current.apparent_temperature ?? current.temperature_2m ?? 0),
        humidity: Number(current.relative_humidity_2m ?? 0),
        wind: Number(current.wind_speed_10m ?? 0),
        weatherCode: Number(current.weather_code ?? 0),
        aqi: airCurrent.european_aqi != null ? Number(airCurrent.european_aqi) : null,
        pm25: airCurrent.pm2_5 != null ? Number(airCurrent.pm2_5) : null,
        pm10: airCurrent.pm10 != null ? Number(airCurrent.pm10) : null,
        fetchedAt: new Date().toISOString(),
    };
};

export const searchCity = async (query: string): Promise<CityResult[]> => {
    const trimmed = query.trim();
    if (trimmed.length < 2) return [];
    const url = `${GEOCODE_URL}?name=${encodeURIComponent(trimmed)}&count=6&language=en&format=json`;
    const data = await getJson(url);
    const results = (data?.results ?? []) as Array<Record<string, unknown>>;
    return results.map(row => ({
        name: String(row.name ?? ''),
        country: String(row.country ?? ''),
        admin1: row.admin1 ? String(row.admin1) : undefined,
        latitude: Number(row.latitude),
        longitude: Number(row.longitude),
    }));
};

/** The saved location, or null when the user has not set one. */
export const savedLocation = (settings: {
    weather_lat?: number | null;
    weather_lon?: number | null;
    weather_place?: string | null;
} | null): { lat: number; lon: number; place: string } | null => {
    if (!settings || settings.weather_lat == null || settings.weather_lon == null) return null;
    return {
        lat: Number(settings.weather_lat),
        lon: Number(settings.weather_lon),
        place: settings.weather_place ?? 'Saved location',
    };
};
