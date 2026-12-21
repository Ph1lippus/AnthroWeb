import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getFoodEntries, getFoods, totalsByMeal, totalsFor } from '../services/nutritionService';
import { queryKeys } from '../utils/queryKeys';

export const useNutrition = (date: string) => {
    const foods = useQuery({ queryKey: queryKeys.foods, queryFn: getFoods, staleTime: 60_000 });
    const entries = useQuery({
        queryKey: queryKeys.foodEntries(date),
        queryFn: () => getFoodEntries(date),
        enabled: !!date,
        staleTime: 15_000,
    });

    const dayEntries = useMemo(() => entries.data ?? [], [entries.data]);
    const totals = useMemo(() => totalsFor(dayEntries), [dayEntries]);
    const byMeal = useMemo(() => totalsByMeal(dayEntries), [dayEntries]);

    return {
        foods: foods.data ?? [],
        entries: dayEntries,
        totals,
        byMeal,
        isLoading: foods.isLoading || entries.isLoading,
    };
};
