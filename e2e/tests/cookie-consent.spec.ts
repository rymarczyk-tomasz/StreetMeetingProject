// dataLayer for Google Tag Manager: Consent Mode updates from the cookie banner (localhost shows it
// with ?cookies) and conversion events. GTM itself loads only on streetshow.pl, never here.
import { test, expect, linkFrom, register, uniqueEmail, waitForMail, type Page } from "./fixtures";

type Entry = unknown[] | Record<string, unknown>;

async function dataLayer(page: Page): Promise<Entry[]> {
    // gtag() pushes arguments objects, events are plain objects
    return page.evaluate(() =>
        ((window as any).dataLayer || []).map((entry: any) =>
            Object.prototype.toString.call(entry) === "[object Arguments]" ? Array.from(entry) : entry,
        ),
    );
}

async function lastConsentUpdate(page: Page) {
    const updates = (await dataLayer(page)).filter(
        (entry) => Array.isArray(entry) && entry[0] === "consent" && entry[1] === "update",
    ) as unknown[][];
    return updates.at(-1)?.[2];
}

async function events(page: Page, name: string) {
    return (await dataLayer(page)).filter((entry) => !Array.isArray(entry) && entry.event === name);
}

async function fbqCalls(page: Page) {
    return page.evaluate(() => (window as any).fbqCalls as unknown[][]);
}

test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
        // the library hides the banner from bots (navigator.webdriver)
        Object.defineProperty(navigator, "webdriver", { get: () => false });
        // stands in for a Meta Pixel loaded by GTM
        (window as any).fbqCalls = [];
        (window as any).fbq = (...args: unknown[]) => (window as any).fbqCalls.push(args);
    });
});

const DENIED = {
    analytics_storage: "denied",
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
};

async function savePreferences(page: Page, { analytics, marketing }: { analytics: boolean; marketing: boolean }) {
    const modal = page.getByRole("dialog", { name: "Ustawienia cookies" });
    await expect(modal).toBeVisible();
    for (const [name, on] of [
        ["Statystyki", analytics],
        ["Marketing", marketing],
    ] as const) {
        const toggle = modal.getByRole("checkbox", { name });
        // the visible switch, as a person clicks it
        if ((await toggle.isChecked()) !== on) await modal.locator("label", { has: page.getByRole("checkbox", { name }) }).click();
        await expect(toggle).toBeChecked({ checked: on });
    }
    await modal.getByRole("button", { name: "Zapisz wybór" }).click();
    await expect(modal).toBeHidden();
}

test("pierwsza wizyta: zapis bez zaznaczonych kategorii odmawia wszystkich zgód", async ({ page, consoleErrors }) => {
    await page.goto("/?cookies");
    await page.getByRole("button", { name: "Wybieram sam" }).click();
    await savePreferences(page, { analytics: false, marketing: false });
    await expect.poll(() => lastConsentUpdate(page)).toEqual(DENIED);
    expect(await events(page, "marketing_consent_granted")).toHaveLength(0);
    expect(await fbqCalls(page)).toEqual([]);
    void consoleErrors;
});

test("po „Akceptuję wszystkie” odznaczenie w „Ustawienia cookies” cofa zgody i Pixel", async ({ page, consoleErrors }) => {
    await page.goto("/?cookies");
    await page.getByRole("button", { name: "Akceptuję wszystkie" }).first().click();
    await expect.poll(() => lastConsentUpdate(page)).toMatchObject({ ad_storage: "granted" });
    await expect.poll(() => events(page, "marketing_consent_granted")).toEqual([{ event: "marketing_consent_granted" }]);

    // after a reload the saved choice is applied again, but it isn't a new consent
    await page.reload();
    await expect.poll(() => lastConsentUpdate(page)).toMatchObject({ ad_storage: "granted" });
    expect(await events(page, "marketing_consent_granted")).toHaveLength(0);

    await page.getByRole("button", { name: "Ustawienia cookies" }).click();
    await savePreferences(page, { analytics: false, marketing: false });
    await expect.poll(() => lastConsentUpdate(page)).toEqual(DENIED);
    const layer = await dataLayer(page);
    expect(layer.at(-1)).toEqual(["set", "ads_data_redaction", true]);
    expect(await fbqCalls(page)).toEqual([["consent", "revoke"]]);
    void consoleErrors;
});

test("marketing_consent_granted raz, po aktualizacji zgód, nie przy ponownym zapisie", async ({ page, consoleErrors }) => {
    await page.goto("/?cookies");
    await page.getByRole("button", { name: "Wybieram sam" }).click();
    await savePreferences(page, { analytics: false, marketing: false });

    await page.getByRole("button", { name: "Ustawienia cookies" }).click();
    await savePreferences(page, { analytics: false, marketing: true });
    await expect.poll(() => events(page, "marketing_consent_granted")).toHaveLength(1);
    const layer = await dataLayer(page);
    const update = layer.findLastIndex((e) => Array.isArray(e) && e[1] === "update");
    const event = layer.findIndex((e) => !Array.isArray(e) && e.event === "marketing_consent_granted");
    expect((layer[update] as unknown[])[2]).toMatchObject({ ad_storage: "granted", analytics_storage: "denied" });
    expect(event).toBeGreaterThan(update);

    // saved again without a change: nothing new
    await page.getByRole("button", { name: "Ustawienia cookies" }).click();
    await savePreferences(page, { analytics: false, marketing: true });
    // statistics only: still granted marketing, no second event
    await page.getByRole("button", { name: "Ustawienia cookies" }).click();
    await savePreferences(page, { analytics: true, marketing: true });
    await expect.poll(() => lastConsentUpdate(page)).toMatchObject({ analytics_storage: "granted" });
    expect(await events(page, "marketing_consent_granted")).toHaveLength(1);
    expect(await fbqCalls(page)).toEqual([]);
    void consoleErrors;
});

test("registration_success i email_verification_success raz, bez danych osobowych", async ({ page, consoleErrors }) => {
    const email = uniqueEmail("konwersja");
    await register(page, email);
    expect(await events(page, "registration_success")).toEqual([{ event: "registration_success" }]);

    const link = linkFrom(await waitForMail(email, /potwierdź adres e-mail/), "/potwierdz-email");
    await page.goto(link);
    await expect(page.getByText(/potwierdzony/i).first()).toBeVisible();
    expect(await events(page, "email_verification_success")).toEqual([{ event: "email_verification_success" }]);

    // the same link again: an error and no event
    await page.goto(link);
    await expect(page.getByRole("alert")).toContainText("nieprawidłowy");
    expect(await events(page, "email_verification_success")).toHaveLength(0);
    void consoleErrors;
});
