import { useQuery } from '@tanstack/react-query';
import {
    getMedicationLogs,
    getMedicationSchedules,
    getMedications,
    getPainEntries,
} from '../services/healthService';
import { queryKeys } from '../utils/queryKeys';

export const useHealth = () => {
    const medications = useQuery({ queryKey: queryKeys.medications, queryFn: getMedications, staleTime: 60_000 });
    const schedules = useQuery({ queryKey: queryKeys.medicationSchedules, queryFn: getMedicationSchedules, staleTime: 60_000 });
    const logs = useQuery({ queryKey: queryKeys.medicationLogs, queryFn: getMedicationLogs, staleTime: 15_000 });
    const pain = useQuery({ queryKey: queryKeys.painEntries, queryFn: getPainEntries, staleTime: 30_000 });

    return {
        medications: medications.data ?? [],
        schedules: schedules.data ?? [],
        logs: logs.data ?? [],
        pain: pain.data ?? [],
        isLoading: medications.isLoading || schedules.isLoading || logs.isLoading,
    };
};
