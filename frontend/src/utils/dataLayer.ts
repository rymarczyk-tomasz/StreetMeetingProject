// Google Tag Manager's dataLayer. Events carry no personal data (no e-mail, name or user id).
type DataLayerWindow = Window & { dataLayer?: unknown[] };

function dataLayer() {
    const w = window as DataLayerWindow;
    w.dataLayer = w.dataLayer || [];
    return w.dataLayer;
}

export function pushDataLayerEvent(event: string, params: Record<string, string> = {}) {
    dataLayer().push({ event, ...params });
}

// gtag() pushes its arguments object, not an array: GTM tells commands from events that way
export function gtag(..._args: unknown[]) {
    // eslint-disable-next-line prefer-rest-params
    dataLayer().push(arguments);
}
