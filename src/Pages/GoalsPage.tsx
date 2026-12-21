import React, { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Award, Scale, Target, Wallet } from 'lucide-react';
import Title from '../Components/Title';
import { useGoals } from '../hooks/useGoals';
import { useUserSettings } from '../hooks/useUserSettings';
import { activeGoalFor, saveGoal } from '../services/goalsService';
import type { Goal, GoalDomain } from '../services/goalsService';
import { queryKeys } from '../utils/queryKeys';

/**
 * The goals the daily log does not own.
 *
 * Daily goals -- calories, sleep, steps -- are versioned against every log and
 * edited on their own setup page. These are the longer horizons: a weight target
 * with a deadline, a GPA, a net-worth number. They share the `goals` table so a
 * dashboard card can read a target and a date without knowing which page wrote
 * it; weight is also mirrored into `user_settings.target_weight`, which remains
 * the single number the measurements pages read.
 */

interface GoalForm {
    target: string;
    date: string;
}

const toForm = (goal: Goal | null): GoalForm => ({
    target: goal?.target_value != null ? String(goal.target_value) : '',
    date: goal?.target_date ?? '',
});

const GoalCard: React.FC<{
    domain: GoalDomain;
    title: string;
    description: string;
    unit: string;
    step?: string;
    icon: React.ReactNode;
    current: string | null;
    goal: Goal | null;
    busy: boolean;
    onSave: (domain: GoalDomain, form: GoalForm) => void;
}> = ({ domain, title, description, unit, step = '1', icon, current, goal, busy, onSave }) => {
    const [form, setForm] = useState<GoalForm>(() => toForm(goal));

    return (
        <article className="card puzzle-card goals-card">
            <header className="card-header">
                <h3 className="card-title">
                    {icon}
                    {title}
                </h3>
                {current && <span className="goals-current">{current}</span>}
            </header>
            <div className="card-body">
                <p className="domain-hint">{description}</p>
                <div className="scored-input-wrap">
                    <input
                        className="scored-input"
                        type="number"
                        step={step}
                        value={form.target}
                        placeholder=" "
                        onChange={event => setForm(prev => ({ ...prev, target: event.target.value }))}
                    />
                    <label className="scored-input-label">
                        Target<span className="scored-input-goal-inline">{unit}</span>
                    </label>
                </div>
                <label className="goals-field">
                    <span>Deadline</span>
                    <input
                        className="form-control"
                        type="date"
                        value={form.date}
                        onChange={event => setForm(prev => ({ ...prev, date: event.target.value }))}
                    />
                </label>
                <div className="domain-actions">
                    <button
                        type="button"
                        className="btn-primary"
                        disabled={busy}
                        onClick={() => onSave(domain, form)}
                    >
                        Save
                    </button>
                </div>
            </div>
        </article>
    );
};

const GoalsPage: React.FC = () => {
    const queryClient = useQueryClient();
    const { goals } = useGoals();
    const { settings } = useUserSettings();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const weightGoal = useMemo(() => activeGoalFor(goals, 'weight'), [goals]);
    const gpaGoal = useMemo(() => activeGoalFor(goals, 'gpa'), [goals]);
    const moneyGoal = useMemo(() => activeGoalFor(goals, 'money'), [goals]);

    const handleSave = async (domain: GoalDomain, form: GoalForm) => {
        setError(null);
        const existing = activeGoalFor(goals, domain);
        const target = form.target.trim() === '' ? null : Number(form.target);
        if (target != null && !Number.isFinite(target)) {
            setError('That target is not a number.');
            return;
        }
        setBusy(true);
        try {
            await saveGoal({
                ...(existing ?? {}),
                domain,
                title: existing?.title ?? domain,
                status: 'active',
                target_value: target,
                target_date: form.date || null,
            });
            await queryClient.invalidateQueries({ queryKey: queryKeys.goals });
            if (domain === 'weight') {
                await queryClient.invalidateQueries({ queryKey: queryKeys.userSettings });
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not save that goal.');
        } finally {
            setBusy(false);
        }
    };

    const currentWeight = settings?.target_weight != null
        ? `Current target ${settings.target_weight} kg`
        : null;

    return (
        <>
            <Title title="Goals" />
            <div className="daily-logs-page-wrapper">
                <div className="dashboard-section daily-logs-section">
                    <div className="goals-head">
                        <h2>Goals</h2>
                        <p>Long-range targets with a date attached, so the dashboard can say how far away they are.</p>
                    </div>

                    {error && <div className="domain-error">{error}</div>}

                    <div className="goals-grid">
                        <GoalCard
                            key={`weight-${weightGoal?.id ?? 'new'}-${weightGoal?.target_value ?? ''}-${weightGoal?.target_date ?? ''}`}
                            domain="weight"
                            title="Weight"
                            description="The measurements page and the dashboard both read this target. Your starting weight comes from your profile."
                            unit="kg"
                            step="0.1"
                            icon={<Scale size={15} aria-hidden="true" />}
                            current={currentWeight}
                            goal={weightGoal}
                            busy={busy}
                            onSave={(domain, form) => void handleSave(domain, form)}
                        />
                        <GoalCard
                            key={`gpa-${gpaGoal?.id ?? 'new'}-${gpaGoal?.target_value ?? ''}-${gpaGoal?.target_date ?? ''}`}
                            domain="gpa"
                            title="GPA"
                            description="The GPA you are working towards. Shown against your earned GPA on the academic page and the dashboard."
                            unit="GPA"
                            step="0.01"
                            icon={<Award size={15} aria-hidden="true" />}
                            current={null}
                            goal={gpaGoal}
                            busy={busy}
                            onSave={(domain, form) => void handleSave(domain, form)}
                        />
                        <GoalCard
                            key={`money-${moneyGoal?.id ?? 'new'}-${moneyGoal?.target_value ?? ''}-${moneyGoal?.target_date ?? ''}`}
                            domain="money"
                            title="Net worth"
                            description="A savings or net-worth target. The money page computes the current figure from your accounts and transactions."
                            unit="net worth"
                            step="0.01"
                            icon={<Wallet size={15} aria-hidden="true" />}
                            current={null}
                            goal={moneyGoal}
                            busy={busy}
                            onSave={(domain, form) => void handleSave(domain, form)}
                        />
                    </div>

                    <p className="domain-hint goals-footnote">
                        <Target size={13} aria-hidden="true" /> Goals are kept even after they are reached, so the
                        history stays readable. Only one goal per domain is active at a time.
                    </p>
                </div>
            </div>
        </>
    );
};

export default GoalsPage;
