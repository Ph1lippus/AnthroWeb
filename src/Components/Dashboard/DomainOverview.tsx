import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
    Award, HeartPulse, Pill, Scale, Utensils, Wallet,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useFinance } from '../../hooks/useFinance';
import { useHealth } from '../../hooks/useHealth';
import { useNutrition } from '../../hooks/useNutrition';
import { useGoals } from '../../hooks/useGoals';
import { useUserSettings } from '../../hooks/useUserSettings';
import {
    activeGoalFor,
} from '../../services/goalsService';
import { monthWindow, netWorth, periodTotals } from '../../services/financeService';
import { dueDosesForDate, unscheduledLogsForDate } from '../../utils/health';
import { todayString, addDays } from '../../utils/dates';

/**
 * The dashboard's cross-domain strip.
 *
 * The rest of the dashboard is about the daily log: the score, the mood, the
 * charts built from it. This row is the answer to "what else is going on" --
 * money, food, health and the long-range goals -- so the new pages are visible
 * without every one of them needing its own block of charts.
 *
 * Every card is independent: it renders `--` while its own query is in flight and
 * simply does not appear when its domain has no data yet. One slow or empty
 * source never leaves a hole in the row.
 */

interface Card {
    key: string;
    to: string;
    label: string;
    value: string;
    hint: string;
    icon: LucideIcon;
    tone: 'good' | 'warn' | 'flat';
}

const money = (value: number, currency: string): string => {
    try {
        return new Intl.NumberFormat(undefined, {
            style: 'currency',
            currency,
            maximumFractionDigits: value >= 1000 ? 0 : 2,
        }).format(value);
    } catch {
        return `${Math.round(value)} ${currency}`;
    }
};

const daysUntil = (date: string | null | undefined): number | null => {
    if (!date) return null;
    const target = new Date(`${date}T00:00:00`).getTime();
    if (!Number.isFinite(target)) return null;
    return Math.ceil((target - new Date().setHours(0, 0, 0, 0)) / 86400000);
};

const DomainOverview: React.FC = () => {
    const today = todayString();
    const { settings } = useUserSettings();
    const { accounts, transactions, isLoading: financeLoading } = useFinance();
    const { medications, schedules, logs, pain, isLoading: healthLoading } = useHealth();
    const { goals } = useGoals();
    const { totals } = useNutrition(today);

    const cards = useMemo<Card[]>(() => {
        const out: Card[] = [];
        const currency = settings?.display_currency ?? 'EUR';

        if (accounts.length > 0 || financeLoading) {
            const worth = netWorth(accounts, transactions);
            const window = monthWindow(today);
            const month = periodTotals(transactions, window.from, window.to);
            out.push({
                key: 'networth',
                to: '/Money',
                label: 'Net worth',
                value: financeLoading ? '--' : money(worth, currency),
                hint: financeLoading
                    ? ' '
                    : `${month.net >= 0 ? '+' : ''}${money(month.net, currency)} this month`,
                icon: Wallet,
                tone: month.net >= 0 ? 'good' : 'warn',
            });
        }

        const calorieGoal = (settings?.active_goals as
            | { nutrition?: { calories?: number } }
            | undefined)?.nutrition?.calories ?? null;
        out.push({
            key: 'nutrition',
            to: `/Nutrition?date=${today}`,
            label: 'Today’s food',
            value: totals.calories > 0 ? `${Math.round(totals.calories)} kcal` : '--',
            hint: calorieGoal && Number.isFinite(calorieGoal)
                ? `of ${calorieGoal} kcal · ${Math.round(totals.protein)}g protein`
                : totals.calories > 0 ? `${Math.round(totals.protein)}g protein` : 'Nothing logged yet',
            icon: Utensils,
            tone: totals.calories > 0 ? 'good' : 'flat',
        });

        const painWindowStart = addDays(today, -7);
        const recentPain = pain.filter(entry => entry.pain_date >= painWindowStart);
        if (healthLoading || recentPain.length > 0) {
            const average = recentPain.length > 0
                ? recentPain.reduce((sum, entry) => sum + entry.intensity, 0) / recentPain.length
                : null;
            out.push({
                key: 'pain',
                to: '/Health',
                label: 'Pain, 7 days',
                value: healthLoading ? '--' : `${recentPain.length}`,
                hint: average == null ? 'No pain logged' : `avg ${average.toFixed(1)}/10`,
                icon: HeartPulse,
                tone: average == null ? 'flat' : average >= 6 ? 'warn' : 'good',
            });
        }

        const doses = dueDosesForDate(medications, schedules, logs, today);
        const adHocTaken = unscheduledLogsForDate(logs, today)
            .filter(log => log.status === 'taken').length;
        if (healthLoading || doses.length > 0 || adHocTaken > 0) {
            const taken = doses.filter(dose => dose.status === 'taken').length + adHocTaken;
            const total = doses.length + adHocTaken;
            out.push({
                key: 'meds',
                to: '/Health',
                label: 'Doses today',
                value: healthLoading ? '--' : `${taken}/${total}`,
                hint: total === 0 ? 'Nothing scheduled' : taken === total ? 'All taken' : 'Some still due',
                icon: Pill,
                tone: total > 0 && taken === total ? 'good' : 'flat',
            });
        }

        const weightGoal = activeGoalFor(goals, 'weight');
        const weightTarget = weightGoal?.target_value ?? settings?.target_weight ?? null;
        if (weightTarget != null) {
            const days = daysUntil(weightGoal?.target_date);
            out.push({
                key: 'weight-goal',
                to: '/Settings/Goals',
                label: 'Weight goal',
                value: `${weightTarget} kg`,
                hint: days == null ? 'No deadline' : days >= 0 ? `${days} days left` : `${Math.abs(days)} days past`,
                icon: Scale,
                tone: 'flat',
            });
        }

        const gpaGoal = activeGoalFor(goals, 'gpa');
        if (gpaGoal?.target_value != null) {
            const days = daysUntil(gpaGoal.target_date);
            out.push({
                key: 'gpa-goal',
                to: '/Academic',
                label: 'GPA goal',
                value: String(gpaGoal.target_value),
                hint: days == null ? 'No deadline' : days >= 0 ? `${days} days left` : `${Math.abs(days)} days past`,
                icon: Award,
                tone: 'flat',
            });
        }

        return out;
    }, [accounts, transactions, financeLoading, settings, totals, pain, healthLoading, medications, schedules, logs, goals, today]);

    if (cards.length === 0) return null;

    return (
        <>
            {cards.map(card => {
                const Icon = card.icon;
                return (
                    <Link
                        key={card.key}
                        to={card.to}
                        className={`analysis-card analysis-card--${card.tone} domain-overview-card`}
                    >
                        <div className="analysis-card-head">
                            <Icon className="analysis-card-icon" size={15} aria-hidden="true" />
                            <span className="analysis-card-label">{card.label}</span>
                        </div>
                        <div className="analysis-card-value">{card.value}</div>
                        <div className="analysis-card-hint">{card.hint}</div>
                    </Link>
                );
            })}
        </>
    );
};

export default React.memo(DomainOverview);
