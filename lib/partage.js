// Lien public d'une demande, à partager comme une annonce Leboncoin (WhatsApp, SMS, Messenger…) : /v/<ref>/<jeton>.
// Aucune donnée du vendeur (nom, téléphone, e-mail, plaque, adresse, prix souhaité) : le véhicule, son état et ses photos.
// Photos : jamais la carte grise ni un document ; chaque photo passe par l'anonymiseur (plaques pixelisées) et n'est
// servie que s'il la juge sûre. Résultat gardé sur le disque pour ne payer l'analyse qu'une fois.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const store = require('./store');
const { SITE, esc } = require('./config');

let secret = null;
async function cle() {
    if (secret) return secret;
    secret = await store.lireReglage('partage_secret', null);
    if (!secret) { secret = crypto.randomBytes(32).toString('hex'); await store.ecrireReglage('partage_secret', secret); }
    return secret;
}
const signer = async ref => crypto.createHmac('sha256', await cle()).update(`partage:${ref}`).digest('hex').slice(0, 16);
const egal = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const lien = async ref => `${SITE.baseUrl}/v/${ref.toLowerCase()}/${await signer(ref)}`;

// Photos montrables : images du véhicule, sans carte grise, CT, facture ni PDF.
const DOC = /carte[-_ ]?grise|^cg[-_]|certificat|controle|contr[oô]le|^ct[-_]|facture|devis|carnet|permis|identite|cni|rib|\.pdf$/i;
function photosVehicule(d) {
    const cg = ((d.data || {}).carte_grise || {}).photo;
    return (d.photos || []).filter(p => p && p.path && p.path !== cg && /\.(jpe?g|png|webp|heic|heif)$/i.test(p.name || p.path) && !DOC.test(p.name || ''));
}

// Cache disque (DATA_DIR) + mémoire ; une seule analyse à la fois par photo.
const DIR = path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'uploads'), 'partage');
const enCours = new Map();
const nomCache = p => crypto.createHash('sha1').update(p).digest('hex');
function photoSure(p) {
    const base = path.join(DIR, nomCache(p));
    if (fs.existsSync(base + '.jpg')) return Promise.resolve(fs.readFileSync(base + '.jpg'));
    if (fs.existsSync(base + '.non')) return Promise.resolve(null);
    if (enCours.has(p)) return enCours.get(p);
    const t = (async () => {
        const sharp = require('sharp');
        const brut = (await store.lirePhoto(p)).buffer;
        const img = await sharp(brut).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
        const r = await require('./anonymiseur').anonymiser(img, 'vehicule');
        fs.mkdirSync(DIR, { recursive: true });
        if (r.actif && r.certitude !== 'erreur' && r.floutee) {
            const out = await sharp(r.buffer).jpeg({ quality: 80, mozjpeg: true }).toBuffer();
            fs.writeFileSync(base + '.jpg', out);
            return out;
        }
        if (r.actif && r.certitude !== 'erreur') fs.writeFileSync(base + '.non', r.certitude || '');   // jugée non sûre : jamais montrée
        return null;   // clé absente ou erreur : on réessaiera plus tard
    })().catch(e => { console.log('partage photo :', e.message); return null; }).finally(() => enCours.delete(p));
    enCours.set(p, t);
    return t;
}
// Prépare les photos en tâche de fond (à l'ouverture de la fiche) : l'aperçu WhatsApp est prêt quand on partage.
async function preparer(d) {
    for (const p of photosVehicule(d).slice(0, 12)) await photoSure(p.path);
}

const titreVeh = x => {
    const t = [x.marque, x.modele, x.finition].filter(Boolean).join(' ').trim() || String(x.vehicule || 'Véhicule').trim();
    return t.replace(/\s+/g, ' ');
};
const km = v => v && Number(String(v).replace(/\D/g, '')) ? Number(String(v).replace(/\D/g, '')).toLocaleString('fr-FR') + ' km' : '';
const lieu = x => { const cp = String(x.code_postal || '').trim(); return [x.ville, cp ? `(${cp.slice(0, 2)})` : ''].filter(Boolean).join(' '); };
const resume = x => [titreVeh(x), x.annee, km(x.kilometrage), x.carburant, x.boite].filter(Boolean).join(' · ');

function page(d, base, photos) {
    const x = d.data || {};
    const titre = titreVeh(x), sousTitre = [x.annee, km(x.kilometrage), x.carburant, x.boite].filter(Boolean).join(' · ');
    const lignes = [['Année', x.annee], ['Kilométrage', km(x.kilometrage)], ['Carburant', x.carburant], ['Boîte', x.boite], ['Mécanique', x.mecanique], ['Carrosserie', x.carrosserie], ['Contrôle technique', x.controle_technique], ['Localisation', lieu(x)]].filter(([, v]) => v);
    const og = photos.length ? `${base}/photo/0` : `${SITE.baseUrl}/images/logo-lunicar.png`;
    const desc = [sousTitre, lieu(x)].filter(Boolean).join(' · ') || 'Véhicule proposé par LUNICAR';
    return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>${esc(titre)} · LUNICAR</title>
<meta property="og:type" content="website"><meta property="og:site_name" content="LUNICAR"><meta property="og:title" content="${esc(titre)}"><meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${esc(og)}"><meta property="og:url" content="${esc(base)}"><meta name="twitter:card" content="summary_large_image">
<style>
:root{--n:#0D2541;--f:#F5F1E8;--t:#1B1F27;--s:#5B6472}
*{box-sizing:border-box}body{margin:0;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;color:var(--t);background:var(--f)}
header{background:var(--n);padding:14px 18px}header img{height:28px;display:block}
main{max-width:760px;margin:0 auto;padding:0 0 40px}
.gal{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;gap:4px;background:#000}.gal img{flex:0 0 100%;width:100%;aspect-ratio:4/3;object-fit:contain;scroll-snap-align:center;background:#000}
.nb{font-size:13px;color:var(--s);padding:6px 16px 0}
.txt{padding:16px}h1{font-size:24px;line-height:1.2;margin:0 0 4px;color:var(--n)}.st{color:var(--s);margin:0 0 18px}
dl{display:grid;grid-template-columns:auto 1fr;gap:10px 18px;margin:0;background:#fff;border-radius:14px;padding:16px}dt{color:var(--s)}dd{margin:0;font-weight:600}
small{display:block;padding:18px 16px;color:var(--s);font-size:13px}
</style></head><body><header><img src="${SITE.baseUrl}/images/logo-lunicar-blanc-h.png" alt="LUNICAR"></header><main>
${photos.length ? `<div class="gal">${photos.map((_, i) => `<img src="${base}/photo/${i}" alt="${esc(titre)} : photo ${i + 1}" loading="${i ? 'lazy' : 'eager'}" onerror="this.remove()">`).join('')}</div><div class="nb">${photos.length} photo${photos.length > 1 ? 's' : ''} · faites glisser</div>` : ''}
<div class="txt"><h1>${esc(titre)}</h1>${sousTitre ? `<p class="st">${esc(sousTitre)}</p>` : ''}
${lignes.length ? `<dl>${lignes.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : ''}</div>
<small>Fiche partagée par LUNICAR · ${esc(SITE.baseUrl.replace(/^https?:\/\//, ''))}</small></main>
<script src="/v-admin.js" data-ref="${esc(d.ref)}"></script></body></html>`;
}

async function verifier(req) {
    const ref = String(req.params.ref || '').toUpperCase(), jeton = String(req.params.jeton || '').toLowerCase();
    if (!/^[0-9A-Z-]{4,40}$/.test(ref) || !/^[0-9a-f]{16}$/.test(jeton) || !egal(jeton, await signer(ref))) return null;
    return store.lireDemande(ref).catch(() => null);
}

// Un membre de l'équipe connecté à l'admin (jeton dans ce navigateur) qui ouvre le lien arrive directement sur la fiche admin.
const SCRIPT_ADMIN = `(function(){var s=document.currentScript,r=s&&s.getAttribute('data-ref');try{if(r&&localStorage.getItem('lunicarAdmin'))location.replace('/admino/demande/'+encodeURIComponent(r));}catch(e){}})();`;

function routes(app) {
    app.get('/v-admin.js', (req, res) => res.set('Cache-Control', 'public, max-age=3600').type('application/javascript').send(SCRIPT_ADMIN));
    const nonIndex = res => res.set('X-Robots-Tag', 'noindex, nofollow');
    app.get('/v/:ref/:jeton', async (req, res) => {
        const d = await verifier(req);
        if (!d) return nonIndex(res).status(404).type('html').send('<!doctype html><meta charset="utf-8"><title>Lien invalide</title><p style="font-family:sans-serif;padding:24px">Ce lien n\'est plus valide.</p>');
        const ph = photosVehicule(d);
        // Seules les photos déjà validées (plaques floutées) sont listées ; les autres se préparent pour la prochaine ouverture.
        const sures = [];
        for (const p of ph) { if (fs.existsSync(path.join(DIR, nomCache(p.path) + '.jpg'))) sures.push(p); }
        if (sures.length < ph.length) preparer(d).catch(() => {});
        nonIndex(res).set('Cache-Control', 'no-store').type('html').send(page(d, `${SITE.baseUrl}/v/${d.ref.toLowerCase()}/${req.params.jeton.toLowerCase()}`, sures));
    });
    app.get('/v/:ref/:jeton/photo/:i', async (req, res) => {
        const d = await verifier(req);
        if (!d) return res.status(404).end();
        const sures = photosVehicule(d).filter(p => fs.existsSync(path.join(DIR, nomCache(p.path) + '.jpg')));
        const p = sures[Number(req.params.i)];
        const buf = p && await photoSure(p.path);
        if (!buf) return res.status(404).end();
        nonIndex(res).set('Cache-Control', 'public, max-age=86400').type('jpeg').send(buf);
    });
}

module.exports = { routes, lien, preparer, photosVehicule, resume };
