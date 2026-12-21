// The pane's projected depth can skip parents or reset at a pin/search hit.
// Match the native tree by physical depth and real children instead.
function toolboxGlyph(row) {
    if (row.kind === 'book') return 'book';
    if (!row.hasSubDocs) return 'file';
    switch (row.sourceDepth) {
        case 1: return 'solid';
        case 2: return 'outline';
        case 3: return 'square';
        default: return 'bar';
    }
}

function luminance(rgb) {
    const [r, g, b] = rgb.map(channel => {
        const v = channel / 255;
        return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
    });
    return .2126 * r + .7152 * g + .0722 * b;
}

function toLab(color) {
    const [r, g, b] = color.map(v => v <= 10 ? v / 3294.6 : ((v / 255 + .055) / 1.055) ** 2.4);
    const l = Math.cbrt(.4122214708*r + .5363325363*g + .0514459929*b);
    const m = Math.cbrt(.2119034982*r + .6806995451*g + .1073969566*b);
    const s = Math.cbrt(.0883024619*r + .2817188376*g + .6299787005*b);
    return [
        .2104542553*l + .793617785*m - .0040720468*s,
        1.9779984951*l - 2.428592205*m + .4505937099*s,
        .0259040371*l + .7827717662*m - .808675766*s,
    ];
}

function fromLab(L, a, b) {
    const l = (L + .3963377774*a + .2158037573*b) ** 3;
    const m = (L - .1055613458*a - .0638541728*b) ** 3;
    const s = (L - .0894841775*a - 1.291485548*b) ** 3;
    return [
        4.0767416621*l - 3.3077115913*m + .2309699292*s,
        -1.2684380046*l + 2.6097574011*m - .3413193965*s,
        -.0041960863*l - .7034186147*m + 1.707614701*s,
    ];
}

function atLightness(L, a, b) {
    const fits = channels => channels.every(v => v >= -1e-7 && v <= 1.0000001);
    let linear = fromLab(L, a, b);
    // Reduce chroma only when the desired shade falls outside sRGB.
    if (!fits(linear)) {
        let low = 0, high = 1;
        for (let i = 0; i < 13; i++) {
            const t = (low + high) / 2;
            if (fits(fromLab(L, a*t, b*t))) low = t;
            else high = t;
        }
        linear = fromLab(L, a*low, b*low);
    }
    return linear.map(v => {
        const c = v <= .0031308 ? 12.92*v : 1.055*v**(1/2.4) - .055;
        return Math.round(255 * Math.max(0, Math.min(1, c)));
    });
}

// Preserve the selected hue and chroma. Opacity affects only the surface
// used to find the closest displayable shade to 3:1 contrast.
function steadyInk([, a, b], surface, dark) {
    const base = luminance(surface) + .05;
    // Prefer dark icons on light pages and light icons on dark pages.
    // Reverse polarity if that choice would put the target beyond black or white.
    const lighter = dark ? base * 3 <= 1.05 : base < 3 * .05;
    const goal = (lighter ? base * 3 : base / 3) - .05;
    let low = 0, high = 1, best, error = Infinity;
    for (let i = 0; i < 18; i++) {
        const L = (low + high) / 2;
        const ink = atLightness(L, a, b);
        const y = luminance(ink);
        if (Math.abs(y - goal) < error) {
            best = ink;
            error = Math.abs(y - goal);
        }
        if (y < goal) low = L;
        else high = L;
    }
    const color = '#' + best.map(v => v.toString(16).padStart(2, '0')).join('');
    return { color, lighter, inkY: luminance(best) };
}

// Resolve by physical IDs, independent of projection, order, titles and depth.
// hasBackground includes an explicitly configured 0% wash, never text alone.
const validId = id => typeof id === 'string' && /^\d{14}-[a-z0-9]{7}$/.test(id);
function resolveIconSource(bookId, pathIds, hasBackground) {
    if (!validId(bookId) || !Array.isArray(pathIds)) return '';
    const seen = new Set([bookId]);
    for (const id of pathIds) {
        if (!validId(id) || seen.has(id)) return '';
        seen.add(id);
    }
    for (let i = pathIds.length - 1; i >= 0; i--) {
        const entry = 'doc/' + pathIds[i];
        if (hasBackground(entry)) return entry;
    }
    const book = 'book/' + bookId;
    return hasBackground(book) ? book : '';
}

function locationSource(location, hasBackground) {
    const path = location?.path;
    if (typeof path !== 'string' || !path.startsWith('/')) return '';
    if (path === '/') return resolveIconSource(location.book, [], hasBackground);
    if (!path.endsWith('.sy')) return '';
    return resolveIconSource(location.book, path.slice(1, -3).split('/'), hasBackground);
}

function nativeSource(key, hasBackground) {
    if (typeof key !== 'string' || !key.startsWith('notebook:')) return '';
    const [book, ...ids] = key.slice('notebook:'.length).split('/');
    return resolveIconSource(book, ids, hasBackground);
}

// The selector count is independent of the number of backgrounds. The
// existing Toolbox glyphs still consume --two-nav-tree-icon-color.
const iconRows = ':is(.two-nav-panel.live .level[data-nav-source],.file-tree__items li.file-tree__row[data-tree-key^="notebook:"][data-two-nav-source])';
const iconSheet =
    'html[data-twosak-tree]:not([data-theme-mode="dark"]) ' + iconRows + '{--two-nav-tree-icon-color:var(--two-nav-icon-light)}\n' +
    'html[data-twosak-tree][data-theme-mode="dark"] ' + iconRows + '{--two-nav-tree-icon-color:var(--two-nav-icon-dark)}';

function treeIconPalette(entry, wash, batch) {
    if (typeof entry !== 'string' || !/^(book|doc)\/\d{14}-[a-z0-9]{7}$/.test(entry)) return null;
    if (typeof wash !== 'string' || !/^#[\da-f]{6}([\da-f]{2})?$/i.test(wash)) return null;
    if (batch?.has(wash)) return batch.get(wash);
    const [r, g, b, alpha = 255] = wash.slice(1).match(/../g).map(v => parseInt(v, 16));
    const rgb = [r, g, b];
    const source = toLab(rgb);
    const palette = {plain: {}, painted: {}};
    for (const dark of [false, true]) {
        const mode = dark ? 'dark' : 'light';
        const page = dark ? 30 : 255;
        const surface = rgb.map(v => Math.round(page + (v - page) * alpha / 255));
        const { color: painted, lighter, inkY } = steadyInk(source, surface, dark);
        // A wash can be darker than the dark theme itself. Even light ink
        // on that wash may lose contrast on an unpainted row. Check the
        // rounded ink against the page, allowing 2% around the 3:1 target.
        const paper = [page, page, page];
        const tooDim = dark && (inkY + .05) / (luminance(paper) + .05) < 3 * .98;
        const plain = lighter === dark && !tooDim ? painted : steadyInk(source, paper, dark).color;
        palette.plain[mode] = plain;
        palette.painted[mode] = painted;
    }
    batch?.set(wash, palette);
    return palette;
}

// Both virtual native rows and existing navigator rows can change sources
// without being replaced. Only touch the two properties owned by Navigator.
function applyIconInk(style, ink) {
    for (const mode of ['light', 'dark']) {
        const property = '--two-nav-icon-' + mode;
        const value = ink?.[mode] || '';
        if (style.getPropertyValue(property) === value) continue;
        if (value) style.setProperty(property, value);
        else style.removeProperty(property);
    }
}

function treeEntry(row) {
    return (row.kind === 'book' ? 'book/' : 'doc/') + row.id;
}
module.exports = { toolboxGlyph, treeEntry, treeIconPalette, iconSheet, applyIconInk, resolveIconSource, locationSource, nativeSource };
