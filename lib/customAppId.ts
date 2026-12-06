// Tizen app IDs are digits (e.g. 3201907018807) or dotted package IDs (e.g. kIciSQlYEM.plex).
const APP_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{4,}$/;

/**
 * An autocomplete result for an app ID typed by the user, for apps that are not in the list.
 */
export function customAppIdResult(
    query: string,
    apps: {appId: string}[],
    description: string,
): {name: string; description: string; appId: string; dialId: string} | undefined {
    const appId = (query || '').trim();
    if (!APP_ID_PATTERN.test(appId) || !/[\d.]/.test(appId)) {
        return undefined;
    }
    if (apps.some(app => app.appId === appId)) {
        return undefined;
    }
    return {name: appId, description, appId, dialId: ''};
}
