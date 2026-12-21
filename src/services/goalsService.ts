import { supabase, getCurrentUserId } from './supabaseClient';

/**
 * One generic goal, evaluated by the feature that owns its domain.
 *
 * The table deliberately does not cache a `current_value`: that would be a
 * second source of truth which goes stale the moment a measurement or a grade is
 * edited. Each card reads the live value and asks this row only for the target
 * and the deadline.
 */
export type GoalDomain = 'weight' | 'gpa' | 'money' | 'reading' | 'study' | 'custom';
export type GoalStatus = 'active' | 'achieved' | 'paused' | 'abandoned';

export interface Goal {
    id?: string;
    user_id?: string;
    domain: GoalDomain;
    title: string;
    metric?: string | null;
    start_value?: number | null;
    target_value?: number | null;
    start_date?: string | null;
    target_date?: string | null;
    status: GoalStatus;
    metadata?: Record<string, unknown>;
    notes?: string | null;
    created_at?: string;
    updated_at?: string;
}

export const getGoals = async (): Promise<Goal[]> => {
    const userId = await getCurrentUserId();
    if (!userId) return [];

    const { data, error } = await supabase
        .from('goals')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });

    if (error) {
        console.error('Error fetching goals:', error.message);
        return [];
    }
    return (data ?? []) as Goal[];
};

/**
 * Save a goal, and mirror the weight target into `user_settings`.
 *
 * `user_settings.target_weight` is what every existing screen reads, so it stays
 * the number of record for weight. This function is the only writer that keeps
 * the two in step -- writing the settings column directly, rather than through
 * `updateUserSettings`, which would rewrite every unrelated column with whatever
 * a partial object happened to carry.
 */
export const saveGoal = async (goal: Goal): Promise<Goal> => {
    const userId = await getCurrentUserId();
    if (!userId) throw new Error('No user found');

    const row = {
        user_id: userId,
        domain: goal.domain,
        title: goal.title,
        metric: goal.metric ?? null,
        start_value: goal.start_value ?? null,
        target_value: goal.target_value ?? null,
        start_date: goal.start_date ?? null,
        target_date: goal.target_date ?? null,
        status: goal.status,
        metadata: goal.metadata ?? {},
        notes: goal.notes ?? null,
        updated_at: new Date().toISOString(),
    };

    const query = goal.id
        ? supabase.from('goals').update(row).eq('id', goal.id).eq('user_id', userId)
        : supabase.from('goals').insert(row);

    const { data, error } = await query.select().single();
    if (error) {
        console.error('Error saving goal:', error.message);
        throw error;
    }

    if (goal.domain === 'weight') {
        const { error: settingsError } = await supabase
            .from('user_settings')
            .update({ target_weight: goal.target_value ?? null, updated_at: new Date().toISOString() })
            .eq('user_id', userId);
        if (settingsError) console.error('Could not mirror the weight target:', settingsError.message);
    }

    return data as Goal;
};

export const deleteGoal = async (id: string): Promise<void> => {
    const userId = await getCurrentUserId();
    if (!userId) throw new Error('No user found');
    const { error } = await supabase.from('goals').delete().eq('id', id).eq('user_id', userId);
    if (error) {
        console.error('Error deleting goal:', error.message);
        throw error;
    }
};

/** The active goal for a domain, or null. Domains are allowed to have history. */
export const activeGoalFor = (goals: Goal[], domain: GoalDomain): Goal | null =>
    goals.find(goal => goal.domain === domain && goal.status === 'active') ?? null;
