import { useQuery } from '@tanstack/react-query';
import { getGoals } from '../services/goalsService';
import { queryKeys } from '../utils/queryKeys';

export const useGoals = () => {
    const { data, isLoading, refetch } = useQuery({
        queryKey: queryKeys.goals,
        queryFn: getGoals,
        staleTime: 30_000,
    });
    return { goals: data ?? [], isLoading, refetch: () => void refetch() };
};
