// Names, workplaces and email addresses come from people: in HTML they are text, never markup.
const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ENTITIES[char]);

const DECODED = Object.fromEntries(Object.entries(ENTITIES).map(([char, entity]) => [entity, char]));

/** Our copy as plain text: tags dropped, escaped characters back to themselves. */
const htmlToText = (html) => String(html).replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot|#39);/g, (entity) => DECODED[entity]);

module.exports = { escapeHtml, htmlToText };
