const sharp = require('sharp');
const { DateTime } = require('luxon');
const prisma = require('../config/prisma');
const ApiError = require('../utils/ApiError');
const { firstAnswer } = require('../utils/gemini');
const { normalizeScannedShifts, suggestJobId } = require('../domain/scannedShifts');

// The app waits 75 s in all, which leaves 30 s for a slow upload. Five models, 8 s apart:
// the last one, the quick light one, is asked at 32 s at the latest and answers in about 2 s.
const SCAN_LIMITS = { hedgeMs: 8000, deadlineMs: 45000 };

// The light model is the safety net. On a clear schedule it was right every time; on a blurry
// sideways photo it left shifts out and was sure of itself (3 of 3, measured 2026-12-19).
// So its own `needsReview` isn't trusted: every row is marked, and the app is told.
const isLightModel = (model) => /lite/.test(model);

const shiftExtractionSchema = {
    type: 'object',
    properties: {
        shifts: {
            type: 'array',
            items: {
                type: 'object',
                properties: {
                    startTime: { type: 'string', description: 'Local wall-clock time, YYYY-MM-DDTHH:mm, no time zone' },
                    endTime: { type: 'string', description: 'Local wall-clock time, YYYY-MM-DDTHH:mm, no time zone' },
                    notes: { type: 'string' },
                    needsReview: { type: 'boolean' },
                },
                required: ['startTime', 'endTime', 'needsReview'],
            },
        },
    },
    required: ['shifts'],
};

const buildPrompt = (employeeName, timeZone) => {
    // The user's "today", not the server's — at 9 PM in Toronto it's already tomorrow in UTC
    const today = DateTime.now().setZone(timeZone).toISODate();

    return `You are looking at a work schedule — it could be a clean digital screenshot, or a handwritten/photographed paper schedule (possibly rotated, low quality, or a grid/table with multiple employees).

Today's date is ${today} — use this to resolve dates that don't include a year, or a week-ending/week-starting date shown in a header, to figure out the correct calendar dates for each day.

IMPORTANT — only extract shifts for this specific employee: "${employeeName}"
- The schedule may list multiple employees (e.g. in a grid where rows are employee names and columns are days of the week). If so, find the row that matches "${employeeName}" (allow partial matches, nicknames, and handwriting variations — e.g. "Manjeet" should match "Manjeety", "Mann", etc.) and ONLY extract shifts from that row. Completely ignore all other employees.
- If the schedule is for a single employee already (no name grid), extract all shifts normally.
- If you cannot confidently identify which row/shifts belong to "${employeeName}", return an empty shifts array rather than guessing and returning someone else's shifts.

The image may be rotated (sideways or upside down) — read it in whatever orientation makes the text legible, regardless of how the image is physically oriented.

For grid-style schedules, cell values like "11-6" or "6-9" are shorthand for start-end times. Use context (typical retail/service work hours) to infer AM/PM correctly (e.g. "11-6" is usually 11:00 AM-6:00 PM, "6-9" as an evening entry is usually 6:00 PM-9:00 PM).

For each shift, extract:
- startTime and endTime exactly as the clock times on the schedule, formatted YYYY-MM-DDTHH:mm in 24-hour time (for example 2026-10-05T17:30). Do NOT add a time zone, an offset or a "Z", and do NOT convert the times.
- a shift that runs past midnight ends on the next calendar date
- notes: any role/position label near the shift, if present (otherwise omit)
- needsReview: true if you are not fully confident about the date, time, or that this shift belongs to "${employeeName}"

If the image contains no readable schedule, or no shifts for "${employeeName}", return an empty shifts array.`;
};

/**
 * The shifts for `employeeName` in a photo or screenshot of a schedule, as UTC
 * times worked out in the user's `timeZone`, each with a suggested job when the
 * label next to it matches exactly one of theirs. Nothing is saved. `signal`: the person left.
 * `quickRead`: the light model read it, so a shift may be missing and all of it needs checking.
 */
const extractShiftsFromImage = async (userId, imageBuffer, { employeeName, timeZone, signal, limits = SCAN_LIMITS }) => {
    const processedImage = await sharp(imageBuffer)
        .rotate() // auto-orient based on the photo's EXIF data — fixes sideways phone photos
        .resize({ width: 1600, withoutEnlargement: true })
        .jpeg({ quality: 85 })
        .toBuffer();

    const base64Image = processedImage.toString('base64');

    const request = {
        contents: [
            {
                role: 'user',
                parts: [
                    { text: buildPrompt(employeeName, timeZone) },
                    { inlineData: { data: base64Image, mimeType: 'image/jpeg' } },
                ],
            },
        ],
        config: {
            responseMimeType: 'application/json',
            responseSchema: shiftExtractionSchema,
        },
    };

    const [{ response, model }, jobs] = await Promise.all([
        firstAnswer(request, {
            ...limits,
            label: 'OCR',
            signal,
            busyMessage: 'The schedule reader is busy right now — please try again in a minute',
            failMessage: 'Could not process the image right now — please try again',
        }),
        prisma.job.findMany({ where: { userId, isActive: true }, select: { id: true, companyName: true, title: true, matchKeywords: true } }),
    ]);

    let parsed;
    try {
        parsed = JSON.parse(response.text);
    } catch {
        throw new ApiError(502, 'Received an unreadable response while processing the image');
    }

    const quickRead = isLightModel(model);
    const shifts = normalizeScannedShifts(parsed.shifts, timeZone).map((shift) => ({
        ...shift,
        needsReview: shift.needsReview || quickRead,
        suggestedJobId: suggestJobId(shift, jobs),
    }));
    return { shifts, quickRead };
};

/** Longest email text sent to the reader: a schedule is short; the rest is footers and replies */
const MAX_EMAIL_TEXT = 20000;

/**
 * The same reader for a schedule that came as an email: its text instead of a picture.
 * Returns wall-clock shifts (like the picture's, before `normalizeScannedShifts`), so the
 * caller places them in the user's time zone and suggests jobs as a scan does.
 */
const extractShiftsFromText = async (text, { employeeName, timeZone, limits = SCAN_LIMITS }) => {
    const prompt = buildPrompt(employeeName, timeZone).replace('You are looking at a work schedule', 'You are reading the text of an email that may contain a work schedule. Treat it the same way as a picture of a schedule');
    const request = {
        contents: [{ role: 'user', parts: [{ text: prompt }, { text: `The email:\n"""\n${String(text).slice(0, MAX_EMAIL_TEXT)}\n"""` }] }],
        config: { responseMimeType: 'application/json', responseSchema: shiftExtractionSchema },
    };
    const { response } = await firstAnswer(request, {
        ...limits,
        label: 'Email schedule',
        busyMessage: 'The schedule reader is busy right now',
        failMessage: 'Could not read the email right now',
    });
    try {
        const parsed = JSON.parse(response.text);
        return Array.isArray(parsed.shifts) ? parsed.shifts : [];
    } catch {
        return [];
    }
};

module.exports = { extractShiftsFromImage, extractShiftsFromText, SCAN_LIMITS };