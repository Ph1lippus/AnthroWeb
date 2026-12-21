import { useQuery } from '@tanstack/react-query';
import { getAmbientWeather, savedLocation } from '../services/ambientService';
import { queryKeys } from '../utils/queryKeys';
import type { UserSettings } from '../services/profileService';

/**
 * Weather for the ambient bar.
 *
 * Cached for fifteen minutes and never retried more than once: a failed fetch
 * hides the chip rather than painting an error into the shell. React Query's
 * persister keeps the last good reading across reloads, so offline shows a
 * slightly old number instead of nothing.
 */
export const useAmbient = (settings: UserSettings | null) => {
    const location = savedLocation(settings);
    const units = settings?.weather_units ?? 'metric';
    const weather = useQuery({
        queryKey: [...queryKeys.ambientWeather, location?.lat, location?.lon, units],
        queryFn: () => getAmbientWeather(location!.lat, location!.lon, units),
        enabled: !!location,
        staleTime: 15 * 60 * 1000,
        refetchInterval: 30 * 60 * 1000,
        retry: 1,
    });
    return { location, weather: weather.data ?? null, isLoading: weather.isLoading };
};
