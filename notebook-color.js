// The same book keeps its hue when renamed, reordered or reopened.
// No list position, other notebooks, stored settings or document data are needed.
function notebookColor(id) {
    let hash = 2166136261;
    for (let i = 0; i < id.length; i++) {
        hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
    }
    hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
    hash = (hash ^ (hash >>> 13)) >>> 0;
    const hue = (hash % 3600) / 10;
    // Reduce lightness in the yellow/green range for use as an icon on white.
    const light = hue < 30 ? 44 : hue < 70 ? 36 : hue < 190 ? 33 : hue < 265 ? 49 : 43;
    return `hsl(${hue} 76% ${light}%)`;
}
module.exports = { notebookColor };
