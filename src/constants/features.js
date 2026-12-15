// Parts of the app a user can switch on or off (Settings › Features in both apps).
// Saved on the account, so the phone and the web show the same app. A key the
// account hasn't stored uses its default here, so a new part reaches everyone
// without a migration. Shifts, jobs, the calendar, clashes and Home's next-shift
// card are the app itself and always on.

const FEATURE_DEFAULTS = {
    /** When to leave for a shift, routes, and how early to arrive */
    leaveBy: true,
    /** The temperature on the next shift and what to wear */
    weather: true,
    /** Clock in and out, hours worked, pay periods, and the "add your hours?" prompt */
    timesheet: false,
    /** Estimated pay and deductions */
    pay: false,
    /** Schedules people share with you, beside your own on Home's calendar */
    sharedOnHome: true,
    /** The hours-and-pay card above the calendar */
    calendarSummary: true,
    /** With the timesheet on: a finished shift's scheduled hours are added by themselves */
    autoHours: false,
    /**
     * The assistant keeps the conversation (on the account, for every device) and notes
     * like "INC = International Clothiers". Off unless they choose it: it's their words.
     */
    rememberChats: false,
    /** As the viewer of a shared schedule: an email when its shifts change */
    shareChangeEmails: true,
    /** Tuesday (and Wednesday) evening: an email when next week has no shifts yet */
    weekReminder: true,
    /** Check-ins: getting started (no shift yet), a question after two weeks, after a quiet month */
    tipsEmails: true,
    /** Sunday evening: next week's shifts, hours and pay */
    weeklyPreview: true,
    /** An email when a new kind of device or browser signs in */
    signInAlerts: true,
};

const FEATURE_KEYS = Object.keys(FEATURE_DEFAULTS);

module.exports = { FEATURE_DEFAULTS, FEATURE_KEYS };
