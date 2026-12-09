// The "Day tiles" look (approved 2026-12-09): ShiftBuddy's cream page and sage, light and dark.
const COLORS = {
    page: '#f4f1ea',
    card: '#ffffff',
    ink: '#2b2a25',
    soft: '#6f6d63',
    line: '#e8e3d8',
    sage: '#527558',
    onSage: '#ffffff',
    danger: '#aa4f42',
};

const DARK = { page: '#1d1c19', card: '#272622', ink: '#ece8df', soft: '#a8a499', line: '#3a3833', sage: '#86ad8c', onSage: '#16251a' };

// Email apps don't load web fonts reliably: each device's own UI font
// Single quotes inside: the list ends up in style="…" attributes, where a double quote would end the attribute
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

module.exports = { COLORS, DARK, FONT };
