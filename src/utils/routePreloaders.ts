import type { ComponentType } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import { queryKeys } from './queryKeys';

type PageModule = { default: ComponentType };
type PageLoader = () => Promise<PageModule>;

export const pageLoaders: Record<string, PageLoader> = {
    '/Dashboard': () => import('../Pages/DashboardPage'),
    '/Daily-Log': () => import('../Pages/DailyLogPage'),
    '/Daily-Log/Setup': () => import('../Pages/DailyLogGoalSetupPage'),
    '/Daily-Log/History': () => import('../Pages/DailyLogHistoryPage'),
    '/Journal': () => import('../Pages/JournalPage'),
    '/Journal/Edit': () => import('../Pages/JournalEditPage'),
    '/Mind-Charts': () => import('../Pages/MindChartsPage'),
    '/Measurements': () => import('../Pages/MeasurementsPage'),
    '/Books': () => import('../Pages/BooksPage'),
    '/Reading': () => import('../Pages/ReadingPage'),
    '/Nutrition': () => import('../Pages/NutritionPage'),
    '/Nutrition/Saved-Foods': () => import('../Pages/SavedFoodsPage'),
    '/Health': () => import('../Pages/HealthPage'),
    '/Money': () => import('../Pages/MoneyPage'),
    '/Workouts': () => import('../Pages/WorkoutsPage'),
    '/Projects': () => import('../Pages/ProjectsPage'),
    '/Abstinence': () => import('../Pages/AbstinencePage'),
    '/Academic': () => import('../Pages/AcademicPage'),
    '/Timer': () => import('../Pages/TimerPage'),
    '/Notes': () => import('../Pages/NotesPage'),
    '/Settings': () => import('../Pages/SettingsPage'),
    '/Settings/App': () => import('../Pages/AppPage'),
    '/Settings/Security': () => import('../Pages/SecurityPage'),
    '/Settings/Account': () => import('../Pages/AccountPage'),
    '/Settings/Goals': () => import('../Pages/GoalsPage'),
    '/Settings/Journal': () => import('../Pages/JournalSettingsPage'),
    '/Profile': () => import('../Pages/ProfilePage'),
    '/Profile/Edit': () => import('../Pages/EditProfilePage'),
    '/credits': () => import('../Pages/CreditsPage'),
    '/privacy-policy': () => import('../Pages/PrivacyPolicyPage'),
    '/terms-of-service': () => import('../Pages/TermsOfServicePage'),
};

const preloaded = new Map<string, Promise<PageModule>>();

export const isRoutePreloaded = (path: string): boolean => {
    const basePath = path.replace(/\/[^/]+$/, '') || path;
    const cacheKey = pageLoaders[path] ? path : basePath;
    return preloaded.has(cacheKey);
};

type DataLoader = {
    key: readonly unknown[];
    load: () => Promise<unknown>;
};

const dataLoaders: Record<string, DataLoader[]> = {
    '/Dashboard': [
        { key: queryKeys.dailyLogs, load: () => import('../services/dailyLogService').then(module => module.getUserDailyLogs()) },
        { key: queryKeys.habits, load: () => import('../services/habitService').then(module => module.getUserHabits()) },
        { key: queryKeys.habitLogs, load: () => import('../services/habitService').then(module => module.getAllHabitLogs()) },
        { key: queryKeys.userSettings, load: () => import('../services/profileService').then(module => module.fetchUserSettings()) },
        { key: queryKeys.goals, load: () => import('../services/goalsService').then(module => module.getGoals()) },
    ],
    '/Daily-Log': [
        // `fetchUserSettings`, not `getUserSettings`, and it has to match what
        // `useUserSettings` uses for this key. A prefetch populates the very
        // cache the hook then reads: a loader that swallowed a failure would
        // leave a cached `null` behind for thirty seconds, and the daily log
        // reads a null as "no goals have ever been set" -- so a blip while
        // hovering the nav bar could send someone to onboarding and cost them
        // their goal history. Same key, same semantics, or the cache lies.
        { key: queryKeys.userSettings, load: () => import('../services/profileService').then(module => module.fetchUserSettings()) },
        { key: queryKeys.habits, load: () => import('../services/habitService').then(module => module.getUserHabits()) },
    ],
    '/Measurements': [
        { key: queryKeys.bodyMeasurements, load: () => import('../services/measurementService').then(module => module.getBodyMeasurements()) },
    ],
    '/Notes': [
        { key: queryKeys.notes, load: () => import('../services/noteService').then(module => module.getUserNotes()) },
    ],
    // The mind charts are drawn entirely from the daily-log list, which the
    // dashboard has already asked for. Prefetching it here is what makes opening
    // the page instant rather than a spinner over an empty graph.
    '/Mind-Charts': [
        { key: queryKeys.dailyLogs, load: () => import('../services/dailyLogService').then(module => module.getUserDailyLogs()) },
        { key: queryKeys.userSettings, load: () => import('../services/profileService').then(module => module.fetchUserSettings()) },
    ],
    '/Journal': [
        // The page needs the settings row anyway (it decides whether a save may
        // run), and now also the full log list for `#` completion.
        { key: queryKeys.userSettings, load: () => import('../services/profileService').then(module => module.fetchUserSettings()) },
        { key: queryKeys.dailyLogs, load: () => import('../services/dailyLogService').then(module => module.getUserDailyLogs()) },
    ],
    '/Settings/Journal': [
        // The alias editor reads the vocabulary the journal already uses, so it
        // wants the same two caches the journal page asks for.
        { key: queryKeys.userSettings, load: () => import('../services/profileService').then(module => module.fetchUserSettings()) },
        { key: queryKeys.dailyLogs, load: () => import('../services/dailyLogService').then(module => module.getUserDailyLogs()) },
    ],
    '/Academic': [
        { key: queryKeys.academicSemesters, load: () => import('../services/academicService').then(module => module.getUserAcademicSemesters()) },
        { key: queryKeys.academicCourses, load: () => import('../services/academicService').then(module => module.getUserAcademicCourses()) },
        { key: queryKeys.academicItems, load: () => import('../services/academicService').then(module => module.getUserAcademicItems()) },
        { key: queryKeys.gpaScales, load: () => import('../services/academicService').then(module => module.ensureDefaultGpaScales()) },
    ],
    '/Nutrition': [
        { key: queryKeys.foods, load: () => import('../services/nutritionService').then(module => module.getFoods()) },
    ],
    '/Health': [
        { key: queryKeys.medications, load: () => import('../services/healthService').then(module => module.getMedications()) },
        { key: queryKeys.medicationSchedules, load: () => import('../services/healthService').then(module => module.getMedicationSchedules()) },
        { key: queryKeys.medicationLogs, load: () => import('../services/healthService').then(module => module.getMedicationLogs()) },
        { key: queryKeys.painEntries, load: () => import('../services/healthService').then(module => module.getPainEntries()) },
    ],
    '/Money': [
        { key: queryKeys.financeAccounts, load: () => import('../services/financeService').then(module => module.getFinanceAccounts()) },
        { key: queryKeys.financeTransactions, load: () => import('../services/financeService').then(module => module.getFinanceTransactions()) },
        { key: queryKeys.financeCategories, load: () => import('../services/financeService').then(module => module.getFinanceCategories()) },
    ],
    '/Reading': [
        { key: queryKeys.books, load: () => import('../services/bookService').then(module => module.getUserBooks()) },
    ],
    // The timer page paints from localStorage first, so it does not *need* these
    // to open. Prefetching them anyway means the preset and alarm lists are
    // already there when the panel is switched to, rather than filling in a beat
    // after the ring is already running.
    '/Timer': [
        { key: queryKeys.timerAlarms, load: () => import('../services/timerService').then(module => module.getTimerAlarms()) },
    ],
};

export const preloadRoute = (path: string, queryClient?: QueryClient): void => {
    const basePath = path.replace(/\/[^/]+$/, '') || path;
    const loader = pageLoaders[path] ?? pageLoaders[basePath];
    const cacheKey = pageLoaders[path] ? path : basePath;
    if (!loader || preloaded.has(cacheKey)) return;

    const promise = loader();
    preloaded.set(cacheKey, promise);
    void promise.catch(() => {
        preloaded.delete(cacheKey);
    });

    if (queryClient) {
        for (const dataLoader of dataLoaders[basePath] ?? []) {
            void queryClient.prefetchQuery({
                queryKey: dataLoader.key,
                queryFn: dataLoader.load,
            });
        }
    }
};
