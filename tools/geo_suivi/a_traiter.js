/**
 * File de travail GEO : à partir du dernier relevé ChatGPT, liste les questions à traiter en priorité.
 *
 *   node tools/geo_suivi/a_traiter.js            dernier relevé de geo-suivi/
 *   node tools/geo_suivi/a_traiter.js 2026-12-14
 *
 * Écrit geo-suivi/A-TRAITER.json et A-TRAITER.md. Cette file est lue chaque matin par la tâche
 * planifiée « lunicar-blog-quotidien » (prioritaire sur le backlog concurrents) :
 *   - « absent »   : ChatGPT cite des sites mais pas LUNICAR → renforcer la page la plus proche
 *                    (réponse courte en tête, chiffres et sources officielles, date) ou créer la page manquante ;
 *   - « promesse » : ChatGPT attribue à LUNICAR une promesse retirée (24 h, cash, 7 jours…) ;
 *   - les questions sans aucun site cité ne sont pas actionnables (le modèle répond de mémoire).
 * Une question traitée est notée dans geo-suivi/traitees.json ({ id: { date, action, url } }) pour ne pas
 * la reprendre avant le relevé suivant.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const RACINE = path.join(__dirname, '..', '..');
const DOSSIER = process.env.GEO_SUIVI_DIR
    || path.join(os.homedir(), 'Library/Mobile Documents/com~apple~CloudDocs/Projects/work/lunicar-audit/geo-suivi');

const VIDES = new Set('a au aux avec ce ces comment dans de des du elle en est et faire faut il ils je la le les leur ma mais me mes mon ne on ou par pas peut plus pour qu que qui quand sa sans se ses son sur ta te un une vos votre vous y d l s c j n m qu est-ce ça cela tout tous quel quelle quels quelles avant après chez être avoir'.split(' '));
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ');
const mots = s => new Set(norm(s).split(' ').filter(m => m.length > 2 && !VIDES.has(m)).map(m => m.replace(/s$/, '')));

async function pages() {
    const out = [];
    const articles = JSON.parse(fs.readFileSync(path.join(RACINE, 'data', 'articles.json'), 'utf-8'));
    for (const a of articles) out.push({ url: `https://lunicar.fr/article/${a.slug}`, texte: `${a.titre} ${a.slug} ${(a.tags || []).join(' ')}` });
    // Pages piliers (hors articles) : slugs lus dans le sitemap en ligne ; sans réseau, les articles suffisent.
    try {
        for (const sm of ['sitemap-pages.xml', 'sitemap-villes.xml']) {
            const xml = await (await fetch('https://lunicar.fr/' + sm)).text();
            for (const [, u] of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
                if (u.includes('/article/')) continue;
                const v = u.match(/\/reprise-auto-([a-z0-9-]+)$/);
                if (v && sm === 'sitemap-villes.xml') out.villes = [...(out.villes || []), { url: u, ville: ' ' + v[1].replace(/-/g, ' ') + ' ' }];
                else out.push({ url: u, texte: u.replace('https://lunicar.fr/', '').replace(/-/g, ' ') });
            }
        }
    } catch (e) { /* hors ligne */ }
    return out;
}

// Mots rares (ville, modèle, situation) pondérés plus fort que « voiture », « rachat »… (IDF sur toutes les pages).
function proche(question, liste) {
    // Ville nommée dans la question → sa page ville (le nom de ville le plus long l'emporte : « Saint-Denis » > « Denis »).
    const qn = ' ' + norm(question).replace(/\s+/g, ' ') + ' ';
    const ville = (liste.villes || []).filter(v => qn.includes(v.ville)).sort((a, b) => b.ville.length - a.ville.length)[0];
    if (ville) return { url: ville.url, score: 1 };
    if (!liste.idf) {
        const df = {}; liste.forEach(p => { p.m = mots(p.texte); p.m.forEach(x => { df[x] = (df[x] || 0) + 1; }); });
        liste.idf = x => Math.log((liste.length + 1) / ((df[x] || 0) + 1));
    }
    const q = [...mots(question)];
    const max = q.reduce((t, x) => t + liste.idf(x), 0) || 1;
    let best = null;
    for (const p of liste) {
        let n = 0; for (const x of q) if (p.m.has(x)) n += liste.idf(x);
        // À score égal, la page la plus courte (la plus centrée sur le sujet) gagne.
        const score = n / max - p.m.size / 1e4;
        if (!best || score > best.score) best = { url: p.url, score };
    }
    return best && best.score >= 0.3 ? { url: best.url, score: Math.round(best.score * 100) / 100 } : null;
}

(async () => {
    const fichiers = fs.readdirSync(DOSSIER).filter(f => /^\d{4}-\d{2}-\d{2}(-[a-z-]+)?\.json$/.test(f) && !/ga4/.test(f)).sort();
    const nom = process.argv[2] ? `${process.argv[2]}.json` : fichiers[fichiers.length - 1];
    const rel = JSON.parse(fs.readFileSync(path.join(DOSSIER, nom), 'utf-8'));
    const traitees = fs.existsSync(path.join(DOSSIER, 'traitees.json')) ? JSON.parse(fs.readFileSync(path.join(DOSSIER, 'traitees.json'), 'utf-8')) : {};
    const liste = await pages();
    const file = [];
    for (const x of rel.resultats) {
        const deja = traitees[x.id] && traitees[x.id].date >= rel.date;
        if ((x.erreurs_factuelles || []).length) file.push({ id: x.id, type: x.type, question: x.question, action: 'promesse', detail: x.erreurs_factuelles, sites_cites: x.sites_cites, deja_traitee: !!deja });
        if (x.lunicar_cite || !x.nb_sites_cites) continue;
        const p = proche(x.question, liste);
        file.push({
            id: x.id, type: x.type, question: x.question,
            action: p ? 'renforcer' : 'creer',
            page_lunicar: p ? p.url : null, ressemblance: p ? p.score : null,
            sites_cites: x.sites_cites, deja_traitee: !!deja
        });
    }
    // Priorité : promesses, puis pages à créer, puis questions où peu de sites sont cités (place plus facile à prendre).
    const ordre = { promesse: 0, creer: 1, renforcer: 2 };
    file.sort((a, b) => (a.deja_traitee - b.deja_traitee) || (ordre[a.action] - ordre[b.action]) || (a.sites_cites.length - b.sites_cites.length));
    const r = rel.resultats; const avecSites = r.filter(x => x.nb_sites_cites > 0);
    const sortie = { releve: rel.date, methode: rel.methode, cite: r.filter(x => x.lunicar_cite).length, total: r.length,
        avec_sites: avecSites.length, cite_avec_sites: avecSites.filter(x => x.lunicar_cite).length, file };
    fs.writeFileSync(path.join(DOSSIER, 'A-TRAITER.json'), JSON.stringify(sortie, null, 2));
    const md = `# File GEO à traiter (relevé ChatGPT du ${rel.date})

${rel.methode} · LUNICAR cité ${sortie.cite}/${sortie.total} · sur les questions où ChatGPT cite des sites : **${sortie.cite_avec_sites}/${sortie.avec_sites}**

Traitée chaque matin par la tâche « lunicar-blog-quotidien » (1 question par jour, avant le backlog concurrents).

| # | Type | Question | Action | Page LUNICAR la plus proche | Sites cités à la place | Fait |
|---|---|---|---|---|---|---|
${file.map(f => `| ${f.id} | ${f.type} | ${f.question} | ${f.action}${f.detail ? ' (' + f.detail.join(', ') + ')' : ''} | ${f.page_lunicar || '-'} | ${f.sites_cites.slice(0, 4).join(', ')} | ${f.deja_traitee ? 'oui' : ''} |`).join('\n')}
`;
    fs.writeFileSync(path.join(DOSSIER, 'A-TRAITER.md'), md);
    console.log(`${file.length} question(s) à traiter → ${path.join(DOSSIER, 'A-TRAITER.md')}`);
})();
