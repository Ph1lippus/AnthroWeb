import { LocalNotifications } from '@capacitor/local-notifications';

export const scheduleNotifications = async () => {
    // Request permissions
    const permission = await LocalNotifications.requestPermissions();
    if (permission.display !== 'granted') return;

    // Clear existing
    await LocalNotifications.cancelAll();

    // Schedule 9am, 4pm, 10pm notifications
    await LocalNotifications.schedule({
        notifications: [
            {
                id: 1,
                title: 'AnthroWeb: Morning Check-in',
                body: 'Time to check in on wellbeing, sleep, and journal entry.',
                schedule: {
                    at: new Date(new Date().setHours(9, 0, 0, 0)),
                    every: 'day'
                }
            },
            {
                id: 2,
                title: 'AnthroWeb: Afternoon Check-in',
                body: 'Time to check in on your wellbeing.',
                schedule: {
                    at: new Date(new Date().setHours(16, 0, 0, 0)),
                    every: 'day'
                }
            },
            {
                id: 3,
                title: 'AnthroWeb: Evening Check-in',
                body: 'Time to check in on wellbeing, nutrition, and journal entry.',
                schedule: {
                    at: new Date(new Date().setHours(22, 0, 0, 0)),
                    every: 'day'
                }
            }
        ]
    });
};
