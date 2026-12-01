// @vitest-environment jsdom
import { beforeEach, describe, expect, test } from "vitest";
import { plural } from "./plural";
import { decisionQuestion } from "./decisionQuestion";
import { nextStep, submissionSteps } from "./submissionSteps";
import { dragHeroCrop } from "./hero";
import {
    applyQueue,
    enqueueCheckin,
    loadQueue,
    loadSavedCars,
    removeFromQueue,
    saveCars,
    tokenFromCode,
} from "./gateOffline";
import { buildEventJsonLd, formatEditionHours } from "./edition";
import { consentModeState, hasCookieBanner, marketingTransition } from "./cookieConsent";
import { faqFirstNumbers } from "./faq";
import { transformWordHtml } from "./wordPaste";

describe("plural", () => {
    test.each([
        [1, "1 zdjęcie"],
        [2, "2 zdjęcia"],
        [4, "4 zdjęcia"],
        [5, "5 zdjęć"],
        [0, "0 zdjęć"],
        [12, "12 zdjęć"],
        [14, "14 zdjęć"],
        [21, "21 zdjęć"],
        [22, "22 zdjęcia"],
        [112, "112 zdjęć"],
        [124, "124 zdjęcia"],
    ])("%i", (count, expected) => {
        expect(plural(count, "zdjęcie", "zdjęcia", "zdjęć")).toBe(expected);
    });
});

describe("dragHeroCrop", () => {
    const frame = { width: 400, height: 200 };
    // covers the frame at 400x400: 200 px spare vertically, none horizontally
    const square = { width: 1000, height: 1000 };
    const centre = { x: 50, y: 50, zoom: 1 };

    test("przeciągnięcie w dół odsłania górę zdjęcia, oś bez zapasu stoi", () => {
        expect(dragHeroCrop(centre, { dx: 30, dy: 50 }, frame, square)).toEqual({ x: 50, y: 25, zoom: 1 });
    });

    test("zatrzymuje się na krawędzi zdjęcia", () => {
        expect(dragHeroCrop(centre, { dx: 0, dy: 500 }, frame, square).y).toBe(0);
        expect(dragHeroCrop(centre, { dx: 0, dy: -500 }, frame, square).y).toBe(100);
    });

    test("po przybliżeniu przesuwa się też w poziomie", () => {
        const next = dragHeroCrop({ ...centre, zoom: 2 }, { dx: -100, dy: 0 }, frame, square);
        expect(next.x).toBe(75);
        expect(next.y).toBe(50);
    });

    test("obrócona ramka: ruch w prawo to ruch zdjęcia w górę", () => {
        // frame 200x400 on screen = 400x200 box for the photo
        const next = dragHeroCrop(centre, { dx: 50, dy: 0 }, { width: 200, height: 400 }, square, true);
        expect(next).toEqual({ x: 50, y: 75, zoom: 1 });
    });
});

describe("submissionSteps", () => {
    const states = (submission) => submissionSteps(submission).map((step) => step.state);

    test("oczekujące", () => {
        expect(states({ status: "pending", paymentStatus: "unpaid" })).toEqual(["done", "current", "todo", "todo"]);
    });

    test("zaakceptowane czeka na opłatę", () => {
        expect(states({ status: "approved", paymentStatus: "unpaid", payment: { complete: true } })).toEqual([
            "done",
            "done",
            "current",
            "todo",
        ]);
    });

    test("bez danych do przelewu opłata nie jest jeszcze bieżącym krokiem", () => {
        expect(states({ status: "approved", paymentStatus: "unpaid", payment: { complete: false } })[2]).toBe("todo");
    });

    test("opłacone = gotowe do wjazdu", () => {
        expect(states({ status: "approved", paymentStatus: "paid" })).toEqual(["done", "done", "done", "done"]);
    });

    test("odrzucone i rezygnacja", () => {
        expect(states({ status: "rejected" })[1]).toBe("failed");
        expect(submissionSteps({ status: "withdrawn" })[1].label).toBe("Rezygnacja");
    });

    test("opłata i wjazd liczą się tylko przy zaakceptowanym", () => {
        const paidCheckedIn = { paymentStatus: "paid", checkedInAt: "2027-05-29 10:00:00" };
        for (const status of ["rejected", "waitlist", "pending"]) {
            const steps = submissionSteps({ ...paidCheckedIn, status });
            expect(steps.slice(2).map((step) => step.state)).toEqual(["todo", "todo"]);
            expect(steps[3].label).toBe("Gotowe do wjazdu");
        }
    });

    test("prośba o poprawki: krok i podpowiedź", () => {
        const asked = { status: "pending", paymentStatus: "unpaid", changesRequestedAt: "2027-01-01 10:00:00" };
        expect(submissionSteps(asked)[1].label).toBe("Do poprawy");
        expect(nextStep(asked)).toMatch(/Wyślij poprawki/);
        expect(nextStep({ status: "pending", changesSubmittedAt: "2027-01-02 10:00:00" })).toMatch(/Poprawki wysłane/);
    });

    test("nextStep: po terminie", () => {
        const text = nextStep({ status: "approved", paymentStatus: "unpaid", paymentOverdue: true, payment: { complete: true } });
        expect(text).toMatch(/Termin opłaty minął/);
    });

    test("nextStep: kwota i termin w treści", () => {
        const text = nextStep({
            status: "approved",
            paymentStatus: "unpaid",
            payment: { complete: true, amount: "150 zł", deadline: "2027-06-01" },
        });
        expect(text).toContain("150 zł");
        expect(text).toContain("1 czerwca");
    });
});

describe("gateOffline", () => {
    beforeEach(() => localStorage.clear());

    const entry = (id, at, checkedIn = true) => ({ id, at, checkedIn, licensePlate: `GD ${id}` });

    test("tokenFromCode rozumie te same formaty co serwer", () => {
        const token = "0123456789abcdef01234567";
        expect(tokenFromCode(`https://streetshow.pl/wjazd?kod=SSP-${token}`)).toBe(token);
        expect(tokenFromCode(`SSP-${token.toUpperCase()}`)).toBe(token);
        expect(tokenFromCode("SSP-ABCD-EFGH")).toBe("abcdefgh");
        expect(tokenFromCode("ssp abcd efgh")).toBe("abcdefgh");
        expect(tokenFromCode("SSP-ABCD-EFG1")).toBeNull(); // 1 is not in the alphabet
        expect(tokenFromCode("https://x.pl/?kod=%E0%A4%A")).toBeNull();
        expect(tokenFromCode("")).toBeNull();
    });

    test("kolejka trzyma jeden wpis na auto, ostatni wygrywa", () => {
        enqueueCheckin(entry(1, "2027-06-01T10:00:00.000Z"));
        enqueueCheckin(entry(2, "2027-06-01T10:01:00.000Z"));
        enqueueCheckin(entry(1, "2027-06-01T10:02:00.000Z", false));
        const queue = loadQueue();
        expect(queue.map((item) => item.id)).toEqual([2, 1]);
        expect(queue[1].checkedIn).toBe(false);
    });

    test("wysłany wpis nie usuwa nowszego kliknięcia tego samego auta", () => {
        const sent = entry(1, "2027-06-01T10:00:00.000Z");
        enqueueCheckin(sent);
        enqueueCheckin(entry(1, "2027-06-01T10:05:00.000Z"));
        expect(removeFromQueue(sent)).toHaveLength(1);
        removeFromQueue(entry(1, "2027-06-01T10:05:00.000Z"));
        expect(loadQueue()).toEqual([]);
    });

    test("applyQueue nakłada lokalne check-iny na listę", () => {
        const cars = [{ id: 1, checkedInAt: null }, { id: 2, checkedInAt: "2027-06-01 09:00:00" }];
        const result = applyQueue(cars, [entry(1, "2027-06-01T10:00:00.000Z"), entry(2, "2027-06-01T10:01:00.000Z", false)]);
        expect(result[0]).toMatchObject({ checkedInAt: "2027-06-01 10:00:00", pendingSync: true });
        expect(result[1]).toMatchObject({ checkedInAt: null, pendingSync: true });
    });

    test("zepsuty localStorage nie wywraca bramki", () => {
        localStorage.setItem("gate.cars.v1", "{nie json");
        localStorage.setItem("gate.queue.v1", '{"a":1}');
        expect(loadSavedCars()).toBeNull();
        expect(loadQueue()).toEqual([]);
        saveCars([{ id: 1 }], "2027-06-01T10:00:00.000Z");
        expect(loadSavedCars()?.cars).toEqual([{ id: 1 }]);
    });
});

describe("edition", () => {
    test("godziny", () => {
        expect(formatEditionHours({ startTime: "12:00", endTime: "18:00" })).toBe("12:00 – 18:00");
        expect(formatEditionHours({ startTime: "12:00" })).toBe("od 12:00");
        expect(formatEditionHours({})).toBe("");
    });

    test("JSON-LD tylko gdy jest data", () => {
        expect(buildEventJsonLd({ dateText: "Termin wkrótce" }, { contact: null })).toBeNull();
        const ld = buildEventJsonLd(
            { name: "Street Show 2027", date: "2027-06-01", startTime: "12:00", venueName: "Arena" },
            { contact: { facebookUrl: "https://fb.com/x", instagramUrl: "" } },
        );
        expect(ld.startDate).toBe("2027-06-01T12:00:00+02:00");
        expect(ld).not.toHaveProperty("endDate");
        expect(ld).not.toHaveProperty("offers");
        expect(ld.organizer.sameAs).toEqual(["https://fb.com/x"]);
        expect(ld.image).toEqual(["https://www.streetshow.pl/img/og-image.jpg"]);
        expect(ld).not.toHaveProperty("description");
    });

    test("JSON-LD: oferta biletów tylko z linkiem i ceną", () => {
        const edition = { name: "Street Show 2027", date: "2027-05-29", startTime: "12:00", venueName: "Arena" };
        const withPrice = buildEventJsonLd(edition, {
            contact: null,
            home: { ticketUrl: "https://bkb.pl/x", ticketPriceFrom: "65", ticketSaleFrom: "2026-11-01" },
        });
        expect(withPrice.offers).toEqual({
            "@type": "Offer",
            url: "https://bkb.pl/x",
            price: "65",
            priceCurrency: "PLN",
            availability: "https://schema.org/InStock",
            validFrom: "2026-11-01T00:00:00+01:00",
        });

        const noDate = buildEventJsonLd(edition, { contact: null, home: { ticketUrl: "https://bkb.pl/x", ticketPriceFrom: "65" } });
        expect(noDate.offers).not.toHaveProperty("validFrom");
        expect(buildEventJsonLd(edition, { contact: null, home: { ticketUrl: "https://bkb.pl/x" } })).not.toHaveProperty("offers");
        expect(buildEventJsonLd(edition, { contact: null, home: { ticketPriceFrom: "65" } })).not.toHaveProperty("offers");
    });

    test("JSON-LD: opis, zdjęcie, adres w częściach i czas zimowy", () => {
        const ld = buildEventJsonLd(
            { date: "2027-12-04", startTime: "10:00", endTime: "18:00", venueAddress: "ul. Testowa 1, 80-560 Gdańsk" },
            { contact: null, description: "Opis", image: "/uploads/content/hero.webp" },
        );
        expect(ld.description).toBe("Opis");
        expect(ld.image).toEqual(["https://www.streetshow.pl/uploads/content/hero.webp"]);
        expect(ld.endDate).toBe("2027-12-04T18:00:00+01:00");
        expect(ld.location.address).toEqual({
            "@type": "PostalAddress",
            streetAddress: "ul. Testowa 1",
            postalCode: "80-560",
            addressLocality: "Gdańsk",
            addressCountry: "PL",
        });
        const loose = buildEventJsonLd({ date: "2027-12-04", venueAddress: "Gdańsk, stadion" }, { contact: null });
        expect(loose.location.address).toBe("Gdańsk, stadion");
    });
});

test("baner cookies na streetshow.pl i serwerze testowym", () => {
    expect(hasCookieBanner("www.streetshow.pl")).toBe(true);
    expect(hasCookieBanner("streetshow.pl")).toBe(true);
    expect(hasCookieBanner("streetshow.tojest.dev")).toBe(true);
    expect(hasCookieBanner("localhost")).toBe(false);
    expect(hasCookieBanner("streetshow.pl.zly.example")).toBe(false);
});

test("Consent Mode: statystyki i marketing osobno", () => {
    expect(consentModeState(["necessary"])).toEqual({
        analytics_storage: "denied",
        ad_storage: "denied",
        ad_user_data: "denied",
        ad_personalization: "denied",
    });
    expect(consentModeState(["necessary", "analytics"]).analytics_storage).toBe("granted");
    expect(consentModeState(["necessary", "analytics"]).ad_storage).toBe("denied");
    expect(consentModeState(["necessary", "marketing"]).ad_user_data).toBe("granted");
});

test("zgoda marketingowa: zdarzenie tylko przy faktycznej zmianie", () => {
    expect(marketingTransition(false, ["necessary", "marketing"])).toBe("granted");
    expect(marketingTransition(true, ["necessary"])).toBe("revoked");
    expect(marketingTransition(true, ["necessary", "analytics", "marketing"])).toBeNull();
    expect(marketingTransition(false, ["necessary", "analytics"])).toBeNull();
});

test("faqFirstNumbers numeruje pytania przez kategorie", () => {
    expect(faqFirstNumbers({ categories: [{ items: [1, 2] }, { items: [] }, { items: [1] }] })).toEqual([1, 3, 3]);
});

describe("wklejanie z Worda", () => {
    const p = (level, marker, text, list = "l0") =>
        `<p style="mso-list:${list} level${level} lfo1"><span style="mso-list:Ignore">${marker}</span>${text}</p>`;

    test("zwykły html przechodzi bez zmian", () => {
        expect(transformWordHtml("<p>abc</p>")).toBe("<p>abc</p>");
    });

    test("odbudowuje zagnieżdżoną listę numerowaną", () => {
        const html = transformWordHtml(p(1, "1.", "Pierwszy") + p(2, "a)", "Pod") + p(1, "2.", "Drugi"));
        expect(html).toBe('<ol><li>Pierwszy<ol type="a"><li>Pod</li></ol></li><li>Drugi</li></ol>');
    });

    test("punktory dają ul, a akapit przerywa listę", () => {
        const html = transformWordHtml(p(1, "•", "A") + "<p>przerwa</p>" + p(1, "•", "B"));
        expect(html).toBe("<ul><li>A</li></ul><p>przerwa</p><ul><li>B</li></ul>");
    });
});

describe("decisionQuestion", () => {
    const car = { carBrand: "BMW", licensePlate: "GD 1", status: "pending" };

    test("asks before every decision that e-mails the participant", () => {
        expect(decisionQuestion(car, "approved", "", "tunel")?.message).toContain("miejsce: Tunel");
        expect(decisionQuestion(car, "waitlist")?.title).toBe("Przenieść na listę rezerwową?");
        expect(decisionQuestion(car, "rejected")?.danger).toBe(true);
        expect(decisionQuestion(car, "pending")).toBeNull();
    });

    test("mentions the comment and a lost place", () => {
        const message = decisionQuestion({ ...car, status: "approved" }, "rejected", "Za mało zdjęć")?.message;
        expect(message).toContain("komentarzem");
        expect(message).toContain("straci przyznane miejsce");
    });
});