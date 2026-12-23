// Veille concurrentielle continue (23/12/2026) : ce que font ceux qui sont devant LUNICAR, dès qu'ils le font.
//
// Toutes les 6 h (2 h, 8 h, 14 h, 20 h, heure de Paris), pour chaque concurrent suivi :
//   1. Sitemaps (robots.txt + emplacements usuels, index récursifs, .gz) → nombre de pages, pages ajoutées / retirées,
//      répartition par famille (villes, marques, situations, contenus, annonces), nouveaux sitemaps.
//   2. Pages clés (accueil + une page par intention : panne, sans CT, rapide, domicile, Paris, IDF…) → titre, H1,
//      début de page, promesses, FAQ, données structurées, formulaire ; changement de texte mesuré (bardeaux de mots).
//   3. Une fois par jour : avis Trustpilot (nombre, note), llms.txt, règles robots.txt pour les robots IA.
//   4. Une fois par site : historique reconstitué depuis la Wayback Machine (pages du sitemap et titre d'accueil, par mois).
// Chaque différence devient un « événement » (fort / moyen / info). Les forts partent en notification sur l'app
// (jamais entre 22 h et 8 h : regroupés au matin). Citations ChatGPT : importées depuis les relevés geo_suivi.
// Le lundi matin (et à la demande), Claude lit tout et rédige « ce qui marche chez eux, quoi faire chez nous ».
//
// Stockage à part du CRM : DATA_DIR/concurrents/ (etat.json + un fichier par site + ses URL).
// Lecture seule de pages publiques, une requête à la fois par site, user-agent honnête. Rien n'est jamais posté.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const DIR = path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'concurrents');
const UA = 'Mozilla/5.0 (compatible; LunicarVeille/1.0; +https://lunicar.fr)';
const MODELE = process.env.CONCURRENTS_MODEL || process.env.ESTIMATION_MODEL || 'claude-sonnet-5-5';
const MAX_EVTS = 2000, MAX_SITEMAPS = 60, MAX_OCTETS_SITE = 60e6, MAX_URLS_GARDEES = 25000;
const NOUS = 'lunicar.fr';

// Liste de départ : sites marchands cités par ChatGPT dans les relevés de décembre 2026 + concurrents connus.
const DEPART = ['allovendu.com', 'autoeasy.fr', 'delivauto.fr', 'manocar.fr', 'kambioo.fr', 'speedauto.fr', 'capcar.fr',
    'lacentrale.fr', 'aramisauto.com', 'spoticar.fr', 'vendezvotrevoiture.fr', 'autosphere.fr', 'gobriocar.com',
    'easy-rachat-auto.fr', 'recyclermonvehicule.fr', 'centralerachatauto.com', 'rachatautodirect.fr', 'fabre-mobilite.com',
    'car-spot.io', 'rachat-vehicule.fr', 'labonnecote-auto.fr', 'vendezcash.fr', 'autobiz.fr', 'rachat-cash-voiture.fr',
    'carventures.fr', 'autocashexpress.fr', 'cotecars.fr', 'rachat-voiture.fr', NOUS];

const INTENTIONS = {
    panne: /panne|hors-d-usage|ne-demarre|non-roulant/,
    'sans-ct': /sans-ct|sans-controle/,
    accidentee: /accident|sinistr/,
    rapide: /rapide|vite|express|immediat/,
    domicile: /domicile|sans-se-deplacer|sans-vous-deplacer|enlevement/,
    paris: /(^|\/|-)paris(\/|$|-7)/,
    idf: /ile-de-france|idf/,
    vieille: /vieille|ancienne|kilometr/,
    estimation: /estimation|estimer|cote|valeur/,
    comment: /comment-ca-marche|fonctionnement|comment-vendre|comment-ca-fonctionne/
};
const PAGES_NOUS = { accueil: '/', panne: '/rachat-voiture-en-panne', 'sans-ct': '/rachat-voiture-sans-controle-technique',
    accidentee: '/rachat-voiture-accidentee', rapide: '/rachat-voiture-rapide', paris: '/reprise-auto-paris',
    idf: '/rachat-voiture-ile-de-france', vieille: '/vendre-vieille-voiture', estimation: '/reprise' };
const PROMESSES = {
    'paiement immédiat': /paiement imm[ée]diat|pay[ée]s? imm[ée]diatement|paiement instantan/i,
    'virement instantané': /virement instantan/i,
    'délai chiffré': /\b(24|48) ?h\b|le jour m[êe]me|en 1 ?h\b|sous \d+ ?(h|heures|jours)\b/i,
    'offre ferme': /offre ferme|prix ferme/i,
    'cash / comptant': /\bcash\b|comptant/i,
    'gratuit / sans frais': /gratuit|sans frais|offert/i,
    'à domicile': /domicile|enl[èe]vement|on vient|sans (vous|se) d[ée]placer/i,
    "en l'état": /en l'[ée]tat|m[êe]me (en panne|hors d'usage|accident)|tous (les )?[ée]tats/i,
    'partout en France': /partout en france|toute la france|france enti[èe]re/i,
    'meilleur prix': /meilleur prix|prix le plus haut|au plus haut/i,
    'garanti': /garanti/i
};
const MARQUES = 'peugeot|renault|citroen|dacia|volkswagen|vw|toyota|ford|opel|fiat|bmw|audi|mercedes|nissan|seat|skoda|kia|hyundai|mini|tesla|volvo|jeep|suzuki|mazda|honda|ds|alfa-romeo|land-rover|porsche|smart|mitsubishi|lexus|byd|mg|cupra|lancia|chevrolet';
const RE_MARQUE = new RegExp(`(^|[/-])(${MARQUES})([/-]|$)`);
const RE_UTILE = /reprise|rachat|rachete|vendre|vente|estimation|cote|blog|conseil|guide|actualit|article|faq|question|achat-voiture|cash/;

let VILLES = null;
function villes() {
    if (VILLES) return VILLES;
    VILLES = new Set();
    try { for (const c of require('../data/cities.json')) if (c.slug && c.slug.length > 3) VILLES.add(c.slug); } catch (e) { /* rien */ }
    return VILLES;
}
function famille(p) {
    const s = p.toLowerCase();
    if (/\/(tag|tags|category|categorie|author|auteur|page)\/|\/feed\/?$/.test(s)) return 'archives';
    if (/annonce|\/occasion\/[a-z-]+\/[a-z0-9-]+|voitures?-occasion\/[^/]+\/[^/]+|\/vehicule\/|\/stock\/|\d{6,}/.test(s)) return 'annonces';
    if (/blog|actualit|conseil|guide|article|news|magazine|astuce|question|faq|dossier/.test(s)) return 'contenus';
    const dernier = s.split('/').filter(Boolean).pop() || '';
    if (dernier.split('-').length >= 7) return 'contenus';
    if (/panne|accident|sans-ct|sans-controle|epave|gage|non-roulant|kilometr|vieille|ancienne|sinistr|leasing|lld|loa|succession|deces|utilitaire|camping|crit-?air|zfe|moteur/.test(s)) return 'situations';
    const segs = s.split('/').filter(Boolean);
    const v = villes();
    for (const seg of segs) {
        const parts = seg.split('-');
        for (let k = 1; k <= Math.min(5, parts.length); k++) if (v.has(parts.slice(-k).join('-'))) return 'villes';
        if (/^\d{5}$|-\d{2}$|-\d{5}$/.test(seg)) return 'villes';
    }
    if (/\/(villes?|agences?|regions?|departements?|zones?)\//.test(s)) return 'villes';
    if (RE_MARQUE.test(s)) return 'marques';
    return 'autres';
}

// ------------------------------------------------------------------ stockage
const f = n => path.join(DIR, n);
function lire(n, defaut) { try { return JSON.parse(fs.readFileSync(f(n), 'utf8')); } catch (e) { return defaut; } }
function ecrire(n, v) {
    fs.mkdirSync(DIR, { recursive: true });
    const tmp = f(n) + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(v));
    fs.renameSync(tmp, f(n));
}
const nomFichier = d => d.replace(/[^a-z0-9.-]/gi, '_');
const lireSite = d => lire(`site-${nomFichier(d)}.json`, null);
const ecrireSite = s => ecrire(`site-${nomFichier(s.domaine)}.json`, s);
const lireUrls = d => lire(`urls-${nomFichier(d)}.json`, null);
const ecrireUrls = (d, u) => ecrire(`urls-${nomFichier(d)}.json`, u);

function etat() {
    const e = lire('etat.json', null) || {};
    e.domaines = e.domaines || DEPART.slice();
    e.evenements = e.evenements || [];
    e.citations = e.citations || [];
    e.passages = e.passages || [];
    return e;
}
const sauverEtat = e => { e.evenements = e.evenements.slice(-MAX_EVTS); e.passages = e.passages.slice(-60); ecrire('etat.json', e); };

// ------------------------------------------------------------------ réseau
const pause = ms => new Promise(r => setTimeout(r, ms));
async function get(url, { max = 8e6, delai = 25000 } = {}) {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'fr-FR,fr;q=0.9', Accept: '*/*' }, redirect: 'follow', signal: AbortSignal.timeout(delai) });
    if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
    let buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > max) buf = buf.subarray(0, max);
    if (buf[0] === 0x1f && buf[1] === 0x8b) { try { buf = zlib.gunzipSync(buf); } catch (e) { /* tronqué */ } }
    return { url: r.url, texte: buf.toString('utf8'), octets: buf.length };
}
const loc = s => dec(String(s || '').replace(/<!\[CDATA\[|\]\]>/g, '')).trim();
const dec = s => String(s || '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&#x27;|&rsquo;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&eacute;/g, 'é').replace(/&egrave;/g, 'è').replace(/&agrave;/g, 'à')
    .replace(/&#(\d+);/g, (m, c) => String.fromCharCode(c)).replace(/&#x([0-9a-f]+);/gi, (m, c) => String.fromCharCode(parseInt(c, 16)));
const texte = h => dec(String(h).replace(/<(script|style|noscript|svg|template)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const cheminDe = u => { try { const x = new URL(u); return (x.pathname || '/') + (x.search || ''); } catch (e) { return u; } };

// ------------------------------------------------------------------ sitemaps
async function lireSitemaps(domaine) {
    const bases = [`https://www.${domaine}`, `https://${domaine}`];
    let depart = [], base = null, robots = '';
    for (const b of bases) {
        try { const r = await get(b + '/robots.txt', { max: 3e5 }); robots = r.texte; base = new URL(r.url).origin; break; } catch (e) { /* suivant */ }
    }
    base = base || bases[0];
    depart = [...robots.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map(m => m[1]);
    if (!depart.length) depart = [base + '/sitemap.xml', base + '/sitemap_index.xml', base + '/wp-sitemap.xml'];
    const vus = new Set(), sitemaps = {}, urls = new Set(), lastmods = {};
    let octets = 0, total = 0;
    const file = depart.slice();
    while (file.length && vus.size < MAX_SITEMAPS && octets < MAX_OCTETS_SITE) {
        const sm = file.shift();
        if (vus.has(sm)) continue;
        vus.add(sm);
        let x;
        try { x = await get(sm, { max: 25e6 }); } catch (e) { if (vus.size <= depart.length) continue; sitemaps[cheminDe(sm)] = -1; continue; }
        octets += x.octets;
        const subs = [...x.texte.matchAll(/<sitemap>[\s\S]*?<loc>([\s\S]*?)<\/loc>/gi)].map(m => loc(m[1]));
        if (subs.length) { file.push(...subs.filter(s => !vus.has(s))); continue; }
        const locs = [...x.texte.matchAll(/<url>[\s\S]*?<loc>([\s\S]*?)<\/loc>([\s\S]*?)<\/url>/gi)];
        sitemaps[cheminDe(sm)] = locs.length;
        total += locs.length;
        for (const m of locs) {
            const p = cheminDe(loc(m[1]));
            urls.add(p);
            const lm = /<lastmod>\s*(?:<!\[CDATA\[)?\s*(\d{4}-\d{2}-\d{2})/i.exec(m[2]);
            if (lm) lastmods[p] = lm[1];
        }
        await pause(400);
    }
    return { base, robots, sitemaps, total, urls: [...urls], lastmods, incomplet: file.length > 0 };
}

// ------------------------------------------------------------------ pages
function lirePage(h, url) {
    const corps = h.replace(/<(nav|footer|header)[^>]*>[\s\S]*?<\/\1>/gi, ' ');
    const t = texte(corps);
    const titre = texte((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(h) || [])[1] || '');
    const desc = dec((/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)/i.exec(h) || /<meta[^>]+content=["']([^"']*)["'][^>]*name=["']description["']/i.exec(h) || [])[1] || '').trim();
    const h1 = texte((/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(h) || [])[1] || '');
    const i = h1 ? t.toLowerCase().indexOf(h1.toLowerCase().slice(0, 30)) : -1;
    const debut = t.slice(i >= 0 ? i + h1.length : 0).trim().slice(0, 420);
    const forms = (h.match(/<form[\s\S]*?<\/form>/gi) || []).join(' ');
    const types = new Set([...h.matchAll(/"@type"\s*:\s*\[?\s*"([A-Za-z]+)"/g)].map(m => m[1]));
    const tete = `${titre} ${h1} ${debut.slice(0, 200)}`;
    return {
        url, titre, description: desc, h1, debut, mots: t.split(' ').length,
        promesses_tete: Object.keys(PROMESSES).filter(k => PROMESSES[k].test(tete)),
        promesses: Object.keys(PROMESSES).filter(k => PROMESSES[k].test(t)),
        faq: (h.match(/"@type"\s*:\s*"Question"/g) || []).length,
        h2: [...h.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/gi)].map(m => texte(m[1])).filter(Boolean).slice(0, 30),
        schema: [...types].filter(x => /LocalBusiness|AutoDealer|Organization|FAQPage|AggregateRating|Review|Service|HowTo|VideoObject|Product|Offer|Article|BreadcrumbList/.test(x)).sort(),
        note: (/"ratingValue"\s*:\s*"?([\d.,]+)/.exec(h) || [])[1] || null,
        nb_avis: (/"(?:reviewCount|ratingCount)"\s*:\s*"?(\d+)/.exec(h) || [])[1] || null,
        champs: (forms.match(/<(input|select|textarea)(?![^>]*type=["']?(hidden|submit|button))/gi) || []).length,
        plaque: /immat|plaque/i.test(forms), tel: /href=["']tel:/i.test(h), whatsapp: /wa\.me|whatsapp/i.test(h),
        video: /youtube\.com\/embed|<video/i.test(h),
        prix: (t.match(/\d[\d\s.]{0,6}\s?€/g) || []).length,
        maj: (/"dateModified"\s*:\s*"([^"]{10})/.exec(h) || [])[1] || null,
        corps: t.slice(0, 12000)
    };
}
function bardeaux(s) {
    const m = String(s || '').toLowerCase().replace(/[^a-z0-9àâçéèêëîïôûùüÿœ ]+/g, ' ').split(/\s+/).filter(Boolean);
    const o = new Set();
    for (let i = 0; i + 5 <= m.length; i++) o.add(m.slice(i, i + 5).join(' '));
    return o;
}
function ressemblance(a, b) {
    const A = bardeaux(a), B = bardeaux(b);
    if (!A.size && !B.size) return 1;
    let c = 0; for (const x of A) if (B.has(x)) c++;
    return c / (A.size + B.size - c || 1);
}
function phrasesAjoutees(avant, apres) {
    const vieilles = new Set(String(avant || '').split(/(?<=[.!?])\s+/).map(s => s.trim().toLowerCase()));
    return String(apres || '').split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(s => s.length > 40 && s.length < 300 && !vieilles.has(s.toLowerCase())).slice(0, 4);
}
function choisirPages(urls) {
    const out = { accueil: '/' };
    const propres = urls.filter(u => !/\?|\.(pdf|jpg|png|xml)$|\/(blog|actualites?|articles?|conseils?|tag|category|auteur|author|agents?)\//i.test(u) && famille(u) !== 'annonces');
    for (const [cle, re] of Object.entries(INTENTIONS)) {
        const c = propres.filter(u => re.test(u.toLowerCase())).sort((a, b) => a.length - b.length);
        if (c.length) out[cle] = c[0];
    }
    return out;
}

// ------------------------------------------------------------------ Trustpilot, Wayback
async function trustpilot(domaine) {
    try {
        const { texte: h } = await get(`https://fr.trustpilot.com/review/${domaine}`, { max: 3e6 });
        const n = (/"numberOfReviews"\s*:\s*\{?\s*"?total"?\s*:?\s*(\d+)/.exec(h) || /"numberOfReviews"\s*:\s*(\d+)/.exec(h) || /"reviewCount"\s*:\s*"?(\d+)/.exec(h) || [])[1];
        const note = (/"trustScore"\s*:\s*([\d.]+)/.exec(h) || /"ratingValue"\s*:\s*"?([\d.]+)/.exec(h) || [])[1];
        return n == null ? null : { n: Number(n), note: note ? Number(note) : null };
    } catch (e) { return e.status === 404 ? { n: 0, note: null, absent: true } : null; }
}
// Wayback Machine : ~15 requêtes/min tolérées ; au-delà, 429 → on attend et on réessaie.
async function getWB(url, opts) {
    for (let i = 0; i < 4; i++) {
        try { const r = await get(url, opts); await pause(4500); return r; }
        catch (e) { if (e.status !== 429 && e.status !== 503) { await pause(4500); throw e; } await pause(30000 * (i + 1)); }
    }
    throw new Error('Wayback saturé');
}
async function wayback(domaine, journal) {
    const res = { pages: [], titres: [] };
    const cdx = async (u, extra = '') => {
        const r = await getWB(`https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(u)}&output=json&fl=timestamp,original&filter=statuscode:200&collapse=timestamp:6&from=2025${extra}`, { max: 2e6, delai: 60000 });
        const j = JSON.parse(r.texte || '[]'); return j.slice(1);
    };
    try {
        for (const [ts, orig] of (await cdx(`${domaine}/`)).slice(-18)) {
            try {
                const { texte: h } = await getWB(`https://web.archive.org/web/${ts}id_/${orig}`, { max: 2e6, delai: 45000 });
                res.titres.push([`${ts.slice(0, 4)}-${ts.slice(4, 6)}`, texte((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(h) || [])[1] || '').slice(0, 160)]);
            } catch (e) { /* mois manquant */ }
            
        }
    } catch (e) { journal.push(`wayback ${domaine} accueil : ${e.message}`); }
    try {
        let lignes = [];
        for (const nom of ['sitemap.xml', 'sitemap_index.xml', 'wp-sitemap.xml']) {
            lignes = await cdx(`${domaine}/${nom}`).catch(() => []);
            if (lignes.length) break;
            
        }
        for (const [ts, orig] of lignes.slice(-12)) {
            let n = 0, partiel = false;
            try {
                const { texte: x } = await getWB(`https://web.archive.org/web/${ts}id_/${orig}`, { max: 20e6, delai: 60000 });
                const subs = [...x.matchAll(/<sitemap>[\s\S]*?<loc>([\s\S]*?)<\/loc>/gi)].map(m => loc(m[1]));
                n = (x.match(/<url>/gi) || []).length;
                for (const s of subs.slice(0, 12)) {
                    
                    try { const r = await getWB(`https://web.archive.org/web/${ts}id_/${s}`, { max: 20e6, delai: 60000 }); n += (r.texte.match(/<url>/gi) || []).length; }
                    catch (e) { partiel = true; }
                }
                if (subs.length > 12) partiel = true;
                res.pages.push([`${ts.slice(0, 4)}-${ts.slice(4, 6)}`, n, partiel]);
            } catch (e) { /* mois manquant */ }
            
        }
    } catch (e) { journal.push(`wayback ${domaine} sitemap : ${e.message}`); }
    return res;
}

// ------------------------------------------------------------------ un site
function compterFamilles(urls) {
    const o = {};
    for (const u of urls) { const k = famille(u); o[k] = (o[k] || 0) + 1; }
    return o;
}
const jourParis = (d = new Date()) => d.toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' });
const heureParis = (d = new Date()) => Number(d.toLocaleString('en-US', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' }));

async function releverSite(domaine, ctx) {
    const evts = [];
    const quand = new Date().toISOString();
    const ev = (niveau, type, resume, detail) => evts.push({ id: crypto.randomBytes(5).toString('hex'), date: quand, domaine, niveau, type, resume, ...(detail ? { detail } : {}) });
    const ancien = lireSite(domaine);
    const s = ancien || { domaine, ajoute: quand, serie: [], pages: {}, avis: null };
    const premier = !ancien;
    s.erreur = null;

    // 1. Sitemaps
    let sm;
    try { sm = await lireSitemaps(domaine); } catch (e) { s.erreur = 'sitemap : ' + e.message; }
    const vieilles = lireUrls(domaine);
    if (sm && sm.total > 0) {
        const garder = sm.urls.length > MAX_URLS_GARDEES ? sm.urls.filter(u => RE_UTILE.test(u.toLowerCase())).slice(0, MAX_URLS_GARDEES) : sm.urls;
        const fam = compterFamilles(sm.urls.length > 150000 ? garder : sm.urls);
        const avantTotal = s.nb_urls;
        s.nb_urls = sm.total; s.familles = fam; s.base = sm.base; s.incomplet = sm.incomplet;
        const anciensSm = s.sitemaps || {};
        s.sitemaps = sm.sitemaps;
        // fraîcheur : pages modifiées (lastmod) dans les 30 derniers jours
        const il30 = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
        s.maj_30j = Object.values(sm.lastmods).filter(d => d >= il30).length;
        const jour = jourParis();
        s.serie = (s.serie || []).filter(p => p[0] !== jour).concat([[jour, sm.total, fam]]).slice(-400);
        if (vieilles && !premier) {
            const V = new Set(vieilles), N = new Set(garder);
            const ajout = garder.filter(u => !V.has(u)), retrait = vieilles.filter(u => !N.has(u));
            if (ajout.length) {
                const parFam = compterFamilles(ajout);
                const dejaFam = s.familles_avant || {};
                const echantillon = [];
                for (const u of ajout.filter(u => !['annonces', 'archives'].includes(famille(u))).slice(0, 12)) {
                    try { const { texte: h } = await get(sm.base + u, { max: 2e6 }); const p = lirePage(h, u); echantillon.push({ url: u, titre: p.titre, h1: p.h1, mots: p.mots, famille: famille(u) }); }
                    catch (e) { echantillon.push({ url: u, famille: famille(u) }); }
                    await pause(800);
                }
                const horsAnnonces = ajout.length - (parFam.annonces || 0) - (parFam.archives || 0);
                const nouvelleFam = Object.keys(parFam).some(k => !['annonces', 'autres', 'archives'].includes(k) && !(dejaFam[k] > 0) && parFam[k] >= 3);
                if (horsAnnonces > 0) {
                    ev(horsAnnonces >= 10 || nouvelleFam ? 'fort' : horsAnnonces >= 3 ? 'moyen' : 'info', 'pages',
                        `${horsAnnonces} page${horsAnnonces > 1 ? 's' : ''} ajoutée${horsAnnonces > 1 ? 's' : ''} (${Object.entries(parFam).filter(([k]) => !['annonces', 'archives'].includes(k)).map(([k, n]) => `${n} ${k}`).join(', ')})${nouvelleFam ? ' : nouveau type de pages' : ''}`,
                        { familles: parFam, echantillon, urls: ajout.slice(0, 200) });
                }
            }
            const retraitUtile = retrait.filter(u => !['annonces', 'archives'].includes(famille(u)));
            if (retraitUtile.length >= 5) ev(retraitUtile.length >= 50 ? 'fort' : 'moyen', 'retrait', `${retraitUtile.length} pages retirées du sitemap (${Object.entries(compterFamilles(retraitUtile)).map(([k, n]) => `${n} ${k}`).join(', ')})`, { urls: retraitUtile.slice(0, 200) });
            const nouveauxSm = Object.keys(sm.sitemaps).filter(k => !(k in anciensSm) && sm.sitemaps[k] > 0);
            if (nouveauxSm.length && Object.keys(anciensSm).length) ev('fort', 'sitemap', `Nouveau sitemap : ${nouveauxSm.slice(0, 3).join(', ')} (${nouveauxSm.reduce((a, k) => a + sm.sitemaps[k], 0)} pages)`, { sitemaps: nouveauxSm });
        } else if (avantTotal && Math.abs(sm.total - avantTotal) >= 20) {
            ev('moyen', 'pages', `${sm.total - avantTotal > 0 ? '+' : ''}${sm.total - avantTotal} pages au sitemap (${avantTotal} → ${sm.total})`);
        }
        s.familles_avant = fam;
        ecrireUrls(domaine, garder);
    } else if (sm && !s.erreur) { s.erreur = 'sitemap fermé aux robots : pages clés seulement'; }

    // 2. Pages clés (choisies une fois, recalculées si la page disparaît)
    let urls = lireUrls(domaine) || [];
    const base0 = (sm && sm.base) || s.base || `https://www.${domaine}`;
    if (!urls.length) {
        // Sitemap fermé aux robots (grands sites) : pages clés trouvées dans les liens de l'accueil.
        try {
            const { texte: h, url: fin } = await get(base0 + '/', { max: 4e6 });
            const hote = new URL(fin).host;
            urls = [...new Set([...h.matchAll(/href=["']([^"'#]+)["']/gi)].map(m => { try { const u = new URL(dec(m[1]), fin); return u.host === hote ? u.pathname : null; } catch (e) { return null; } }).filter(Boolean))];
            s.sans_sitemap = true;
        } catch (e) { /* accueil illisible */ }
    }
    const cibles = domaine === NOUS ? PAGES_NOUS : { ...choisirPages(urls), ...(s.cibles_fixes || {}) };
    const base = base0;
    for (const [cle, chemin] of Object.entries(cibles)) {
        let p;
        try { const r = await get(base + chemin, { max: 4e6 }); p = lirePage(r.texte, chemin); if (new URL(r.url).pathname === '/' && chemin !== '/') p.redirige_accueil = true; }
        catch (e) { if (cle === 'accueil') s.erreur = s.erreur || ('accueil : ' + e.message); continue; }
        if (/a cess[ée] son activit[ée]|site ferm[ée]|liquidation/i.test(`${p.titre} ${p.h1}`)) { if (!s.ferme) ev('fort', 'fermeture', `Le site annonce la fin d'activité : « ${p.titre} »`); s.ferme = true; }
        const a = s.pages[cle];
        if (a && !premier) {
            const lieu = cle === 'accueil' ? "l'accueil" : `la page ${cle} (${chemin})`;
            if (a.url !== p.url) { /* autre page choisie : pas de comparaison */ }
            else {
                if (a.titre !== p.titre && p.titre) ev('fort', 'titre', `Titre de ${lieu} : « ${a.titre} » → « ${p.titre} »`, { avant: a.titre, apres: p.titre, url: chemin });
                if (a.h1 !== p.h1 && p.h1) ev('moyen', 'h1', `H1 de ${lieu} : « ${a.h1} » → « ${p.h1} »`, { avant: a.h1, apres: p.h1, url: chemin });
                const plus = p.promesses_tete.filter(x => !a.promesses_tete.includes(x)), moins = a.promesses_tete.filter(x => !p.promesses_tete.includes(x));
                if (plus.length || moins.length) ev('fort', 'promesse', `${lieu[0].toUpperCase() + lieu.slice(1)} ${plus.length ? `met en tête : ${plus.join(', ')}` : ''}${plus.length && moins.length ? ' ; ' : ''}${moins.length ? `retire de la tête : ${moins.join(', ')}` : ''}`, { plus, moins, url: chemin });
                const r = ressemblance(a.corps, p.corps);
                if (r < 0.8 && Math.abs(p.mots - a.mots) + 1 > 0) ev(r < 0.5 ? 'fort' : 'moyen', 'contenu', `${lieu[0].toUpperCase() + lieu.slice(1)} réécrite à ${Math.round((1 - r) * 100)} % (${a.mots} → ${p.mots} mots)`, { ajouts: phrasesAjoutees(a.corps, p.corps), url: chemin });
                const sch = p.schema.filter(x => !a.schema.includes(x));
                if (sch.length) ev('moyen', 'schema', `${lieu[0].toUpperCase() + lieu.slice(1)} ajoute des données structurées : ${sch.join(', ')}`, { url: chemin });
                if (p.faq - a.faq >= 3) ev('moyen', 'faq', `${lieu[0].toUpperCase() + lieu.slice(1)} : FAQ ${a.faq} → ${p.faq} questions`, { url: chemin });
                if (a.champs !== p.champs && cle === 'accueil') ev('moyen', 'formulaire', `Formulaire de l'accueil : ${a.champs} → ${p.champs} champs${p.plaque && !a.plaque ? ', champ plaque ajouté' : ''}`);
            }
        }
        s.pages[cle] = p;
        await pause(700);
    }

    // 3. Une fois par jour : avis, llms.txt, robots IA
    const jour = jourParis();
    if (s.jour_quotidien !== jour) {
        s.jour_quotidien = jour;
        // Trustpilot bloque souvent les robots : à défaut, la note balisée sur l'accueil du site.
        const acc = s.pages.accueil || {};
        const tp = (await trustpilot(domaine)) || (acc.nb_avis ? { n: Number(acc.nb_avis), note: acc.note ? Number(String(acc.note).replace(',', '.')) : null, source: 'site' } : null);
        if (tp) {
            const av = s.avis;
            if (av && !premier && tp.n - av.n >= 3) ev(tp.n - av.n >= 20 ? 'fort' : 'moyen', 'avis', `${tp.source === 'site' ? 'Avis affichés' : 'Trustpilot'} : +${tp.n - av.n} avis (${av.n} → ${tp.n}${tp.note ? `, note ${tp.note}` : ''})`);
            s.avis = { ...tp, date: jour };
            s.serie_avis = (s.serie_avis || []).filter(p => p[0] !== jour).concat([[jour, tp.n, tp.note]]).slice(-400);
        }
        let llms = false;
        try { const r = await get(base + '/llms.txt', { max: 5e5 }); llms = /^#\s/m.test(r.texte) && !/<html/i.test(r.texte.slice(0, 300)); } catch (e) { /* absent */ }
        if (!premier && llms && !s.llms) ev('moyen', 'llms', 'Publie un fichier llms.txt (résumé du site pour les IA)');
        s.llms = llms;
        const robotsIA = sm ? sm.robots.split(/\n/).filter(l => /gptbot|oai-searchbot|chatgpt|claudebot|perplexity|google-extended|bingbot/i.test(l)).join('|') : s.robots_ia;
        if (!premier && sm && robotsIA !== (s.robots_ia || '')) ev('moyen', 'robots', 'Change ses règles robots.txt pour les robots IA', { avant: s.robots_ia, apres: robotsIA });
        if (sm) s.robots_ia = robotsIA;
    }

    if (premier) ev('info', 'suivi', `Mis sous surveillance : ${s.nb_urls || 0} pages au sitemap`);
    s.derniere = quand;
    ecrireSite(s);
    return evts;
}

// ------------------------------------------------------------------ passages
let enCours = null;
async function passage(origine = 'auto') {
    if (enCours) return enCours;
    enCours = (async () => {
        const e = etat();
        const debut = Date.now(), journal = [];
        const nouveaux = [];
        const liste = e.domaines.slice();
        // 3 sites à la fois au maximum (chacun reste séquentiel, pause entre deux requêtes)
        for (let i = 0; i < liste.length; i += 3) {
            const lot = await Promise.all(liste.slice(i, i + 3).map(d => releverSite(d, { journal }).catch(err => { journal.push(`${d} : ${err.message}`); return []; })));
            lot.forEach(x => nouveaux.push(...x));
        }
        const e2 = etat();
        e2.evenements.push(...nouveaux);
        const forts = nouveaux.filter(x => x.niveau === 'fort' && x.domaine !== NOUS);
        e2.a_notifier = (e2.a_notifier || []).concat(forts.map(x => x.id)).slice(-200);
        e2.passages.push({ date: new Date().toISOString(), origine, duree_s: Math.round((Date.now() - debut) / 1000), sites: liste.length, evenements: nouveaux.length, forts: forts.length, erreurs: journal.slice(0, 20) });
        sauverEtat(e2);
        historique(journal).catch(() => {});
        return { evenements: nouveaux.length, forts: forts.length };
    })().finally(() => { enCours = null; });
    return enCours;
}

// Historique Wayback : un site non encore reconstitué à la fois, en tâche de fond (lent : la Wayback Machine limite le débit).
let histEnCours = false;
async function historique(journal = []) {
    if (histEnCours) return;
    histEnCours = true;
    try {
        const d = etat().domaines.find(x => { const s = lireSite(x); return s && !s.wayback; });
        if (!d) return;
        const w = await wayback(d, journal);
        const s = lireSite(d);
        s.wayback = { ...w, date: new Date().toISOString() };
        ecrireSite(s);
    } finally { histEnCours = false; }
}

// Notification groupée des événements forts (jamais entre 22 h et 8 h, heure de Paris).
async function notifier(push) {
    const h = heureParis();
    if (h < 8 || h >= 22) return;
    const e = etat();
    const ids = new Set(e.a_notifier || []);
    if (!ids.size) return;
    const evs = e.evenements.filter(x => ids.has(x.id));
    e.a_notifier = [];
    sauverEtat(e);
    if (!evs.length) return;
    const sites = [...new Set(evs.map(x => x.domaine))];
    await push.notifier({
        titre: `🔭 ${sites.length > 2 ? `${sites.length} concurrents bougent` : sites.join(' et ') + (sites.length > 1 ? ' bougent' : ' bouge')}`,
        texte: evs.slice(0, 3).map(x => `${x.domaine} : ${x.resume}`).join(' · ').slice(0, 220),
        onglet: 'concurrents', fil: 'concurrents'
    });
}

// ------------------------------------------------------------------ citations ChatGPT (relevés geo_suivi)
const NON_CONCURRENT = /gouv\.fr|wikipedia|reddit|youtube|lemonde|leparisien|leboncoin|largus|autoplus|caradisiac|ouest-france|20minutes|francebleu|service-public|ants|legifrance|quechoisir|capital\.fr|linternaute|journaldunet|autojournal|notaires|economie|justice|roole|toyota\.fr|peugeot\.fr|renault\.fr|presse\./;
function importerCitations({ date, questions, cites }) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) || !cites || typeof cites !== 'object') throw new Error('Relevé illisible (date AAAA-MM-JJ et cites attendus)');
    const propre = {};
    for (const [d, n] of Object.entries(cites)) if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(d) && Number(n) > 0) propre[d.toLowerCase().replace(/^www\./, '')] = Math.round(Number(n));
    const e = etat();
    e.citations = e.citations.filter(c => c.date !== date).concat([{ date, questions: Number(questions) || null, cites: propre }]).sort((a, b) => a.date.localeCompare(b.date)).slice(-60);
    // Tout site marchand cité au moins 3 fois entre automatiquement dans la veille.
    const ajoutes = Object.entries(propre).filter(([d, n]) => n >= 3 && !NON_CONCURRENT.test(d) && !e.domaines.includes(d)).map(([d]) => d);
    e.domaines.push(...ajoutes);
    // Évolution des citations par rapport au relevé précédent
    const i = e.citations.findIndex(c => c.date === date), avant = e.citations[i - 1];
    if (avant) {
        for (const d of new Set([...Object.keys(propre), ...Object.keys(avant.cites)])) {
            if (NON_CONCURRENT.test(d)) continue;
            const a = avant.cites[d] || 0, b = propre[d] || 0;
            if (Math.abs(b - a) >= 3) e.evenements.push({ id: crypto.randomBytes(5).toString('hex'), date: new Date().toISOString(), domaine: d, niveau: d === NOUS ? 'fort' : Math.abs(b - a) >= 5 ? 'fort' : 'moyen', type: 'citations', resume: `Cité par ChatGPT sur ${b} questions (${a} au relevé du ${avant.date})`, detail: { avant: a, apres: b } });
        }
    }
    sauverEtat(e);
    return { ajoutes, total: Object.keys(propre).length };
}

// ------------------------------------------------------------------ lecture pour l'admin
function serieJour(serie, n = 120) { return (serie || []).slice(-n).map(p => [p[0], p[1]]); }
function delta(serie, jours) {
    if (!serie || !serie.length) return null;
    const fin = serie[serie.length - 1], lim = new Date(Date.now() - jours * 864e5).toISOString().slice(0, 10);
    const deb = serie.find(p => p[0] >= lim) || serie[0];
    return fin[1] - deb[1];
}
function resume() {
    const e = etat();
    const derniereCit = e.citations[e.citations.length - 1], avantCit = e.citations[e.citations.length - 2];
    const sites = e.domaines.map(d => {
        const s = lireSite(d);
        if (!s) return { domaine: d, nous: d === NOUS, attente: true };
        const a = s.pages.accueil || {};
        return {
            domaine: d, nous: d === NOUS, nb_urls: s.nb_urls || 0, familles: s.familles || {},
            nb_utiles: Math.max(0, (s.nb_urls || 0) - ((s.familles || {}).archives || 0) - ((s.familles || {}).annonces || 0)), incomplet: !!s.incomplet,
            d7: delta(s.serie, 7), d30: delta(s.serie, 30), serie: serieJour(s.serie), maj_30j: s.maj_30j || 0,
            wayback: s.wayback ? s.wayback.pages : null, avis: s.avis, llms: s.llms, ferme: !!s.ferme, erreur: s.erreur,
            titre: a.titre || '', promesses_tete: a.promesses_tete || [], champs: a.champs, derniere: s.derniere,
            cit: derniereCit ? (derniereCit.cites[d] || 0) : null, cit_avant: avantCit ? (avantCit.cites[d] || 0) : null,
            evts_7j: e.evenements.filter(x => x.domaine === d && x.niveau !== 'info' && Date.now() - new Date(x.date) < 7 * 864e5).length
        };
    });
    return {
        sites, evenements: e.evenements.slice(-400).reverse().map(({ detail, ...x }) => ({ ...x, a_detail: !!detail })),
        citations: e.citations.map(c => ({ date: c.date, questions: c.questions, nous: c.cites[NOUS] || 0 })),
        synthese: e.synthese || null, passage: e.passages[e.passages.length - 1] || null, en_cours: !!enCours, synthese_en_cours: !!syntheseEnCours
    };
}
function detailSite(d) {
    const s = lireSite(d);
    if (!s) return null;
    const e = etat();
    const pages = {};
    for (const [k, p] of Object.entries(s.pages || {})) { const { corps, ...reste } = p; pages[k] = reste; }
    return {
        domaine: d, base: s.base, nb_urls: s.nb_urls, familles: s.familles, sitemaps: s.sitemaps, pages, avis: s.avis, serie_avis: s.serie_avis,
        wayback: s.wayback || null, serie: s.serie ? s.serie.map(p => [p[0], p[1]]) : [], llms: s.llms, robots_ia: s.robots_ia, maj_30j: s.maj_30j,
        citations: e.citations.map(c => [c.date, c.cites[d] || 0]),
        evenements: e.evenements.filter(x => x.domaine === d).slice(-150).reverse()
    };
}
function evenement(id) { return etat().evenements.find(x => x.id === id) || null; }
function ajouterSite(d) {
    const dom = String(d || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(dom)) throw new Error('Domaine invalide');
    const e = etat();
    if (!e.domaines.includes(dom)) { e.domaines.push(dom); sauverEtat(e); }
    return dom;
}
function retirerSite(d) {
    const e = etat();
    if (d === NOUS) throw new Error('LUNICAR reste dans la veille (point de comparaison)');
    e.domaines = e.domaines.filter(x => x !== d);
    sauverEtat(e);
}

// ------------------------------------------------------------------ synthèse Claude
let syntheseEnCours = null;
async function synthese(demandesParSemaine) {
    if (syntheseEnCours) return syntheseEnCours;
    if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY absente du serveur');
    syntheseEnCours = (async () => {
        const Anthropic = require('@anthropic-ai/sdk');
        const r = resume();
        const il21 = Date.now() - 21 * 864e5;
        const evts = etat().evenements.filter(x => new Date(x.date) > il21 && x.niveau !== 'info')
            .map(x => ({ date: x.date.slice(0, 10), site: x.domaine, niveau: x.niveau, type: x.type, resume: x.resume,
                ...(x.detail && x.detail.echantillon ? { exemples: x.detail.echantillon.slice(0, 5).map(p => p.titre || p.url) } : {}),
                ...(x.detail && x.detail.ajouts ? { phrases_ajoutees: x.detail.ajouts } : {}) })).slice(-250);
        const sites = r.sites.filter(s => !s.attente).map(s => ({ site: s.domaine, pages: s.nb_urls, d30: s.d30, familles: s.familles, maj_30j: s.maj_30j,
            citations_chatgpt: s.cit, citations_avant: s.cit_avant, avis_trustpilot: s.avis, titre_accueil: s.titre, promesses_en_tete: s.promesses_tete,
            historique_pages: s.wayback, ferme: s.ferme }));
        const consigne = `Tu es le stratège acquisition de LUNICAR (rachat de voitures de particuliers partout en France ; ~110 demandes/semaine,
dont l'essentiel vient de ChatGPT puis de Google). Voici la veille concurrentielle automatique : chiffres par site (pages au sitemap,
variation 30 j, types de pages, fraîcheur, citations dans un relevé ChatGPT de ~68 questions de vendeurs, avis Trustpilot, titre et
promesses d'accueil, historique Wayback) et les événements des 21 derniers jours. Nos demandes par semaine et par canal : ${JSON.stringify(demandesParSemaine || {})}.

Écris en français, court et concret, en Markdown :
## Ce qui a bougé
5 à 8 puces, les mouvements qui comptent (qui, quoi, quand).
## Ce qui semble marcher
3 à 5 puces : relie les actions des concurrents à leurs gains de citations ChatGPT, de pages ou d'avis. Dis « probable » quand ce n'est qu'une corrélation.
## À faire chez LUNICAR cette semaine
3 à 5 actions précises et faisables, classées par effet attendu sur le nombre de demandes.
Règles LUNICAR à respecter dans tes actions : jamais de cote ni de prix publiés, jamais de faux avis ni de preuve sociale inventée, jamais d'adresse
physique, pas de démarchage de garages, pas de noindex sur les pages villes, ne jamais modifier 15 pages d'un coup (une page à la fois, mesurée),
titre et début de page = réponse claire + « partout en France » / « toutes marques ». Ne propose pas de travailler les demandes non traitées
ni la notoriété / les mentions externes : le dirigeant l'exclut.`;
        const resp = await new Anthropic({ timeout: 3 * 60 * 1000, maxRetries: 2 }).messages.create({
            model: MODELE, max_tokens: 3000,
            messages: [{ role: 'user', content: `${consigne}\n\nSITES :\n${JSON.stringify(sites)}\n\nÉVÉNEMENTS :\n${JSON.stringify(evts)}\n\nRELEVÉS CHATGPT (LUNICAR) :\n${JSON.stringify(r.citations)}` }]
        });
        const texteSyn = resp.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
        const e = etat();
        e.synthese = { date: new Date().toISOString(), texte: texteSyn, modele: resp.model };
        sauverEtat(e);
        return e.synthese;
    })().finally(() => { syntheseEnCours = null; });
    return syntheseEnCours;
}

module.exports = { passage, historique, notifier, resume, detailSite, evenement, ajouterSite, retirerSite, importerCitations, synthese, heureParis, jourParis, etat, famille };
