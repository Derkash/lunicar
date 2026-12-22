/**
 * LUNICAR - Rendu des pages publiques.
 * Chaque fonction renvoie le document HTML complet, prêt à être envoyé.
 *
 * Contenus rédigés : lib/idf.js (départements, situations), data/guides.json
 * (marques et guides), data/local.json (Paris, villes, France, à propos),
 * data/articles.json (conseils). Les gabarits n'ajoutent que la structure.
 */

const PR = require('./promesse');
const fs = require('fs');
const path = require('path');
const { SITE, esc, aVille, deVille } = require('./config');
const L = require('./layout');
const idf = require('./idf');
const zones = require('./zones');
const F = require('./faits');
const V = require('./videos');
const DEPTS = require('./departements');

// Date de la dernière révision éditoriale des gabarits (pages sans date propre).
const TEMPLATE_DATE = '2026-10-22';

// ---------- Blocs propres au maillage ----------

const SITUATION_CARDS = [
    { href: '/vendre-vieille-voiture', t: 'Voiture ancienne', d: 'Plus de 15 ans, peu roulée : un technicien vient la voir chez vous.' },
    { href: '/rachat-voiture-rapide', t: 'Vendre vite, sans se déplacer', d: 'Technicien chez vous dès 24 h : nouvelle voiture commandée, voiture qui ne sert plus, pas le temps.' },
    { href: '/vendre-voiture-credit', t: 'Crédit en cours', d: 'Le solde est réglé au prêteur, la différence vous revient.' },
    { href: '/reprise-voiture-leasing', t: 'Fin de LOA ou LLD', d: 'Lever l\'option puis revendre : quand c\'est intéressant.' },
    { href: '/reprise-voiture-succession', t: 'Succession', d: 'Le véhicule d\'un proche, vendu simplement et sans déplacement.' },
    { href: '/reprise-voiture-haut-kilometrage', t: 'Fort kilométrage', d: '200 000 km et plus : l\'entretien compte plus que le compteur.' },
    { href: '/reprise-voiture-diesel', t: 'Diesel et Crit\'Air', d: 'Une vignette défavorable n\'empêche pas de vendre.' },
    { href: '/rachat-voiture-sans-controle-technique', t: 'Sans contrôle technique', d: 'Non exigé pour une vente à un professionnel.' },
    { href: '/comparatif-reprise-auto', t: 'Comparer les solutions', d: 'Particulier, concession ou professionnel : délais, prix, risques.' },
    { href: '/vendre-voiture-personne-agee-ehpad', t: 'Parent âgé ou en EHPAD', d: 'Qui signe, procuration, tutelle : vendre la voiture d\'un proche.' },
    { href: '/vendre-voiture-gagee', t: 'Voiture gagée', d: 'Gage de crédit ou opposition : ce qui bloque, ce qui se lève.' },
    { href: '/vendre-voiture-de-societe', t: 'Voiture de société', d: 'Kbis, TVA, facture : vendre un véhicule au nom de l\'entreprise.' },
    { href: '/vendre-voiture-critair-zfe', t: 'Crit\'Air et ZFE', d: 'Vignette 3, 4, 5 ou non classée : vendre reste possible, voici comment.' },
    { href: '/vendre-voiture-grosse-reparation', t: 'Grosse réparation à prévoir', d: 'Embrayage, distribution, turbo, FAP : vendre plutôt que réparer.' },
    { href: '/vendre-sa-voiture-guide-complet', t: 'Le guide complet', d: 'Documents, estimation, acheteur, cession, assurance : tout le parcours.' }
];
const REPRISE_UPDATED = '2026-10-22';
// Accueil et Île-de-France rafraîchis le 06/12/2026 (réponse courte, faits datés, FAQ sur les anciennes promesses).
const HOME_UPDATED = '2026-12-20';
const HUB_UPDATED = '2026-12-20';

// Question qui corrige les promesses que des pages anciennes ou des résumés d'assistants IA répètent encore
// (paiement en espèces, délai fixe, offre valable un nombre de jours donné). Ajoutée à l'accueil, aux régions et à la panne.
const FAQ_PROMESSES = PR.FAQ;

function situationGrid(title, intro) {
    return `
<section class="section section-tint">
    <div class="wrap">
        <p class="eyebrow">Votre situation</p>
        <h2>${title}</h2>
        ${intro ? `<p class="lede">${intro}</p>` : ''}
        <ul class="cases">
            ${SITUATION_CARDS.map(c => `<li><a href="${c.href}"><strong>${c.t}</strong><span>${c.d}</span></a></li>`).join('')}
        </ul>
    </div>
</section>`;
}

function deptLinks(exceptCode) {
    const all = [idf.PARIS, ...idf.DEPARTMENTS].filter(d => d.code !== exceptCode);
    return `<ul class="pill-links">${all.map(d => `<li><a href="/${d.slug}">${esc(d.departement)} <span>${d.code}</span></a></li>`).join('')}</ul>`;
}

function cityLinks(cities, label = 'Rachat voiture') {
    return `<ul class="city-links">${cities.map(c => `<li><a href="/reprise-auto-${c.slug}">${label ? label + ' ' : ''}${esc(c.nom)}</a></li>`).join('')}</ul>`;
}

function brandLinks(guides) {
    const brands = zones.BRANDS.map(b => guides.find(g => g.slug === `reprise-${b}`)).filter(Boolean);
    return `
<section class="section">
    <div class="wrap">
        <p class="eyebrow">Toutes marques</p>
        <h2>Vendre sa voiture, marque par marque</h2>
        <ul class="pill-links">${brands.map(g => `<li><a href="/${g.slug}">${esc(g.brand)}</a></li>`).join('')}<li><a href="/reprise-voiture-occasion">Toutes les autres marques</a></li></ul>
    </div>
</section>`;
}

const keptIdf = cities => zones.IDF_CITIES.map(s => cities.find(c => c.slug === s)).filter(Boolean);

// Villes importantes pas encore indexées par Google (data/villes-prioritaires.json, tiré de l'inspection
// d'URL Search Console) : on les relie depuis les pages fortes pour que Google les explore plus souvent.
const PRIO = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'villes-prioritaires.json'), 'utf8')).villes || []; } catch (e) { return []; } })();
const PRIO_RANG = new Map(PRIO.map((v, i) => [v.slug, i]));
const IDF_DEPS = ['75', '77', '78', '91', '92', '93', '94', '95'];
function prioCities(cities, test = () => true, n = 24) {
    return PRIO.filter(test).map(v => cities.find(c => c.slug === v.slug)).filter(c => c && zones.isKeptCity(c)).slice(0, n);
}
function prioSection(list, eyebrow, h2, lede, tint = false) {
    if (!list.length) return '';
    return `
<section class="section${tint ? ' section-tint' : ''}">
    <div class="wrap">
        <p class="eyebrow">${eyebrow}</p>
        <h2>${h2}</h2>
        ${lede ? `<p class="lede">${lede}</p>` : ''}
        ${cityLinks(list)}
    </div>
</section>`;
}

// ---------- « Près de chez vous » : maillage local depuis les pages qui convertissent ----------
// Les pages situation, guides, fiches modèle et articles sont les plus lues (Google, Bing, ChatGPT) mais ne
// renvoyaient que vers les mêmes grandes villes. Chacune relie désormais 4 départements et 8 communes,
// choisis de façon stable (même page = mêmes liens à chaque rendu) et différents d'une page à l'autre,
// pour que le poids de ces pages descende jusqu'aux communes.
const hashSlug = s => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
let ROTATION = null;
function rotation() {
    if (ROTATION) return ROTATION;
    let villes = [];
    try { villes = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'cities.json'), 'utf8')); } catch (e) { villes = []; }
    const grandes = new Set(['paris', 'lyon', 'marseille', 'toulouse', 'nice', 'nantes', 'montpellier', 'bordeaux', 'lille']);
    const communes = villes.filter(c => zones.isKeptCity(c) && !grandes.has(c.slug)).sort((a, b) => hashSlug(a.slug) - hashSlug(b.slug));
    const depts = [...idf.DEPARTMENTS.map(d => ({ slug: d.slug, nom: d.departement, code: d.code })), ...DEPTS.LIST.map(d => ({ slug: d.slug, nom: d.nom, code: d.code }))]
        .sort((a, b) => hashSlug(a.slug) - hashSlug(b.slug));
    ROTATION = { communes, depts };
    return ROTATION;
}
const ANCRES = [c => `Vendre sa voiture ${esc(aVille(c.nom))}`, c => `Rachat auto ${esc(c.nom)}`, c => `Reprise voiture ${esc(c.nom)}`, c => esc(c.nom)];
function presDeChezVous(seed, nCommunes = 8, nDepts = 4) {
    const { communes, depts } = rotation();
    if (!communes.length) return '';
    const h = hashSlug(seed);
    const pick = (list, n, k) => Array.from({ length: Math.min(n, list.length) }, (_, i) => list[(k + i) % list.length]);
    const cs = pick(communes, nCommunes, (h % Math.ceil(communes.length / nCommunes)) * nCommunes);
    const ds = pick(depts, nDepts, (h >>> 8) % depts.length);
    return `
<section class="section">
    <div class="wrap">
        <p class="eyebrow">Près de chez vous</p>
        <h2>Nous rachetons votre voiture près de chez vous</h2>
        <p class="lede">Le technicien Lunicar se déplace partout en France, sans frais, dans votre département comme dans les plus petites communes.</p>
        <ul class="pill-links">${ds.map(d => `<li><a href="/${d.slug}">${esc(d.nom)} <span>${esc(d.code)}</span></a></li>`).join('')}<li><a href="/${zones.FRANCE_SLUG}">Tous les départements</a></li></ul>
        <ul class="city-links">${cs.map((c, i) => `<li><a href="/reprise-auto-${c.slug}">${ANCRES[(h + i) % ANCRES.length](c)}</a></li>`).join('')}</ul>
    </div>
</section>`;
}

// Tous les départements à un clic de l'accueil (avant : seulement les 8 d'Île-de-France, les autres à 2 clics
// derrière des pages région de 500 à 800 liens).
function tousDepartements() {
    const { depts } = rotation();
    const liste = [...depts].sort((a, b) => String(a.code).localeCompare(String(b.code), 'fr', { numeric: true }));
    return `
<section class="section section-tint">
    <div class="wrap">
        <p class="eyebrow">Votre département</p>
        <h2>Rachat de voiture dans votre département</h2>
        <p class="lede">Choisissez votre département : vous y trouverez les communes où nous intervenons et la façon dont se passe la vente près de chez vous.</p>
        <ul class="pill-links">${liste.map(d => `<li><a href="/${d.slug}">${esc(d.nom)} <span>${esc(d.code)}</span></a></li>`).join('')}</ul>
    </div>
</section>`;
}

// Villes gardées les plus proches : même département d'abord, puis code postal voisin.
// Villes gardées les plus proches : même département d'abord, puis même région.
// Jamais une ville d'une autre région (l'écart de codes postaux ne dit rien de la distance).
// Villes voisines : les plus proches à vol d'oiseau (coordonnées de data/cities.json),
// toutes régions confondues ; à défaut, même région et code postal le plus proche.
function nearbyCities(city, cities, n = 8) {
    const pool = cities.filter(c => c.slug !== city.slug && c.slug !== 'paris' && zones.isKeptCity(c));
    if (city.lat != null) {
        const k = Math.cos(city.lat * Math.PI / 180);
        const d2 = c => (c.lat - city.lat) ** 2 + ((c.lon - city.lon) * k) ** 2;
        const proches = pool.filter(c => c.lat != null).sort((a, b) => d2(a) - d2(b));
        // Les vraies voisines seulement : les villes prioritaires ont leurs propres liens (accueil, départements).
        return proches.slice(0, n);
    }
    const cp = parseInt(city.codePostal, 10) || 0;
    return pool
        .filter(c => c.region === city.region)
        .sort((a, b) => (b.departement === city.departement) - (a.departement === city.departement)
            || Math.abs((parseInt(a.codePostal, 10) || 0) - cp) - Math.abs((parseInt(b.codePostal, 10) || 0) - cp))
        .slice(0, n);
}

function deptCode(city) {
    const d = idf.deptByName(city.departement);
    if (d && idf.isIdf(city)) return d.code;
    return String(city.codePostal || '').slice(0, 2);
}

const service = (name, url, areaServed) => ({
    '@context': 'https://schema.org', '@type': 'Service',
    name, serviceType: 'Rachat de véhicules d\'occasion',
    provider: { '@id': `${SITE.baseUrl}/#organisation` },
    areaServed, url: `${SITE.baseUrl}${url}`
});

// ---------- Accueil ----------

function home({ cities, guides, articles }) {
    const faqs = [
        { question: 'Quelles voitures LUNICAR peut-il étudier ?', answer: 'Toute voiture peut faire l\'objet d\'une demande d\'estimation, toutes marques et tous âges : voitures récentes encore sous garantie, occasions courantes, SUV, premium, électriques et hybrides, utilitaires, fort kilométrage, sans contrôle technique. Une voiture en panne peut aussi être étudiée ; selon la panne, une offre n\'est pas toujours possible.' },
        { question: 'Comment LUNICAR rachète-t-il ma voiture ?', answer: 'Vous décrivez le véhicule en deux minutes. Après étude, un conseiller vous rappelle rapidement avec une fourchette de prix indicative. Si elle vous convient, un technicien Lunicar vient vérifier le véhicule à votre adresse, puis nous vous présentons le prix définitif. Si vous l\'acceptez, le virement instantané est envoyé ; une fois l\'argent visible sur votre compte, et seulement alors, vous signez le certificat de cession. Le détail est sur la page <a href="/comment-ca-marche">comment fonctionne Lunicar</a>.' },
        { question: 'Le contrôle technique est-il obligatoire pour vous vendre ma voiture ?', answer: 'Non. Le contrôle technique de moins de six mois n\'est exigé que pour une vente à un particulier. LUNICAR étant un professionnel de l\'automobile, vous pouvez vendre avec un contrôle expiré, refusé ou inexistant.' },
        { question: 'Comment suis-je payé ?', answer: 'Par virement instantané à la conclusion de la vente, sous réserve des conditions de la banque. Nous ne payons ni en espèces ni par chèque : le virement est traçable et ne peut pas être contrefait. Et vous ne signez le certificat de cession qu\'une fois l\'argent arrivé sur votre compte : voir <a href="/lunicar-fiable-vente-securisee">LUNICAR est-il fiable ?</a>' },
        FAQ_PROMESSES,
        { question: 'LUNICAR est-il fiable ?', answer: 'LUNICAR est la marque de YAK SERVICES, société de commerce automobile immatriculée (SIREN 131 930 059), qui achète, paie et fait le changement de carte grise. La règle de la vente : vous êtes payé par virement instantané et vous ne signez le certificat de cession qu\'une fois l\'argent visible sur votre compte. Tout est expliqué sur la page <a href="/lunicar-fiable-vente-securisee">LUNICAR est-il fiable ?</a>' },
        { question: 'Dois-je acheter une autre voiture chez vous ?', answer: 'Non. Le rachat se fait sans aucune obligation d\'achat. C\'est la différence avec une reprise en concession.' },
        { question: 'Dans quelles villes intervenez-vous ?', answer: 'Partout en France, des grandes villes au plus petit village : Paris, Lyon, Marseille, Bordeaux, Toulouse, Lille, Nantes, Nice, Montpellier et toutes les autres communes. Un technicien Lunicar vient à votre adresse, souvent sous 24 à 48 h selon vos disponibilités, sans frais, et repart avec la voiture si la vente est conclue.' },
        { question: 'Comment vendre ma voiture rapidement sans me déplacer ?', answer: PR.reponse('partout en France') },
        { question: 'Quels documents faut-il pour vendre ?', answer: 'La carte grise à votre nom, une pièce d\'identité en cours de validité et un RIB. Le certificat de cession et la déclaration de cession sont préparés avec vous au rendez-vous.' },
        { question: 'L\'estimation m\'engage-t-elle ?', answer: 'Non. La demande est gratuite et vous restez libre d\'accepter ou de refuser le prix définitif, y compris le jour du rendez-vous.' }
    ];
    const idfMain = keptIdf(cities).filter(c => c.slug !== 'paris').slice(0, 16);
    const franceMain = zones.FRANCE_CITIES.slice(0, 24).map(sl => cities.find(c => c.slug === sl)).filter(Boolean);

    const body = `
${L.showcase({
        eyebrow: 'Rachat de voiture · partout en France',
        h1: 'Vendez votre voiture sans vous déplacer, <em>partout en France.</em>',
        lede: PR.phrase('partout en France'),
        image: 'accueil',
        alt: 'Une Renault Clio 4 grise garée dans une rue haussmannienne de Paris, un acheteur s\'en approche'
    })}
${L.reponseDirecte(PR.reponse('partout en France'), HOME_UPDATED)}
${PR.bloc(esc, 'partout en France', '', 'Comment vendre sa voiture rapidement sans se déplacer ?')}
${L.avisDefilants()}
${V.bloc('/')}
${L.carTypes(null, 'Une citadine de trois ans, un SUV hybride, un utilitaire de société ou une berline qui ne démarre plus : chaque véhicule peut être étudié. Selon son état, une offre n\'est pas toujours possible, et nous vous le disons franchement.')}
<section class="section section-ink offer" id="offre">
    <div class="wrap offer-in">
        <div class="offer-text">
            <p class="eyebrow">Votre estimation</p>
            <h2>Combien vaut votre voiture aujourd'hui ?</h2>
            <p>Quatre informations sur le véhicule, trois pour vous joindre. Un conseiller étudie votre demande et vous rappelle avec une fourchette de prix indicative.</p>
            <ul class="offer-points">
                <li><strong>Gratuit et sans engagement.</strong> Vous pouvez refuser le prix définitif, même le jour du rendez-vous.</li>
                <li><strong>Un prix expliqué.</strong> Modèle, année, kilométrage, état, entretien : vous savez ce qui fait l'estimation.</li>
                <li><strong>Vos données restent chez nous.</strong> Elles servent uniquement à étudier votre demande.</li>
            </ul>
        </div>
        ${L.leadForm({ source: 'accueil' })}
    </div>
</section>
${L.steps(null, true, true)}
<section class="section section-tint" id="ile-de-france">
    <div class="wrap">
        <p class="eyebrow">Zone d'intervention</p>
        <h2>Rachat de voiture à Paris et en Île-de-France</h2>
        <p class="lede">Nous intervenons à Paris et dans les sept autres départements, sans frais. Le technicien Lunicar vient chez vous, sur votre lieu de travail ou là où le véhicule est stationné, y compris en parking souterrain.</p>
        ${deptLinks()}
        ${cityLinks(idfMain)}
        <p><a class="text-link" href="/reprise-auto-paris">Rachat de voiture à Paris ${L.ICONS.arrow}</a> &nbsp; <a class="text-link" href="/${idf.HUB_SLUG}">Toute l'Île-de-France ${L.ICONS.arrow}</a></p>
    </div>
</section>
${prioSection(prioCities(cities, v => IDF_DEPS.includes(v.dep), 16).concat(prioCities(cities, v => !IDF_DEPS.includes(v.dep), 12)), 'Nous rachetons aussi', 'Nous rachetons aussi votre voiture dans ces villes', 'Dans toutes ces villes, un technicien Lunicar vient vérifier le véhicule à votre adresse, sans frais.')}
<section class="section">
    <div class="wrap">
        <p class="eyebrow">Partout en France</p>
        <h2>Rachat de voiture dans toute la France</h2>
        <p class="lede">Lyon, Marseille, Bordeaux, Toulouse, Lille, Nantes ou une plus petite ville : décrivez votre voiture, nous vous rappelons rapidement avec une fourchette indicative et un technicien Lunicar vient à votre adresse, sans frais.</p>
        <ul class="pill-links">${Object.entries(zones.REGIONS).map(([name, slug]) => `<li><a href="/${slug}">${esc(name)}</a></li>`).join('')}</ul>
        ${cityLinks(franceMain)}
        <p><a class="text-link" href="/${zones.FRANCE_SLUG}">Rachat de voiture partout en France ${L.ICONS.arrow}</a></p>
    </div>
</section>
${tousDepartements()}
${L.comparison()}
${situationGrid('Quelle que soit la raison pour laquelle vous vendez')}
${brandLinks(guides)}
${F.bloc('/')}
${F.articlesLies('/')}
${L.callback()}
<section class="section section-tint">
    <div class="wrap">
        <p class="eyebrow">Conseils</p>
        <h2>Avant de vendre</h2>
        <ul class="article-list">
            ${articles.slice(0, 4).map(a => `<li><a href="/article/${a.slug}"><span class="article-cat">${esc(a.categorie)}</span><strong>${esc(a.titre)}</strong><span>${esc(a.extrait)}</span></a></li>`).join('')}
        </ul>
        <p><a class="text-link" href="/articles">Tous les conseils ${L.ICONS.arrow}</a></p>
    </div>
</section>
${L.faqSection('Vendre sa voiture à LUNICAR', faqs)}
${L.finalCta('Recevez votre estimation, gratuitement')}`;

    return L.page({
        path: '/',
        title: 'LUNICAR : vendre sa voiture sans se déplacer, partout en France',
        description: 'Un technicien vient chez vous dès 24 h, partout en France : offre ferme sur place, virement instantané avant de signer, il repart avec la voiture.',
        preloadImage: 'accueil',
        modified: HOME_UPDATED,
        body,
        schemas: [
            { '@context': 'https://schema.org', '@type': 'WebSite', '@id': `${SITE.baseUrl}/#site`, name: 'LUNICAR', url: SITE.baseUrl, inLanguage: 'fr-FR', publisher: { '@id': `${SITE.baseUrl}/#organisation` } },
            L.ORGANIZATION,
            L.webPage({ path: '/', name: 'LUNICAR : vendre sa voiture sans se déplacer, partout en France', description: 'Un technicien vient chez vous dès 24 h, partout en France : offre ferme sur place, virement instantané avant de signer, il repart avec la voiture.', modified: HOME_UPDATED }),
            L.faqSchema(faqs)
        ]
    });
}

// ---------- Estimation ----------

function reprise() {
    const faqs = [
        { question: 'Combien vaut ma voiture ?', answer: 'Cela dépend du modèle et de la motorisation, de l\'année, du kilométrage, de l\'entretien et de l\'état réel. Aucun prix sérieux ne se donne sans ces informations : décrivez votre voiture en deux minutes et un conseiller vous rappelle rapidement avec une fourchette de prix indicative.' },
        { question: 'L\'estimation est-elle vraiment gratuite et sans engagement ?', answer: 'Oui. Vous recevez une fourchette indicative, puis un prix définitif après vérification du véhicule, et vous décidez librement de l\'accepter ou non, même le jour du rendez-vous. Il n\'y a aucun frais de dossier.' },
        { question: 'Puis-je estimer ma voiture avec la plaque d\'immatriculation ?', answer: 'Oui. Saisissez votre plaque au début du formulaire : elle permet de retrouver la version exacte du véhicule (motorisation, finition, date de mise en circulation). La plaque est facultative : la marque, le modèle, l\'année et le kilométrage suffisent pour une première estimation.' },
        { question: 'Pourquoi une offre de rachat est-elle inférieure au prix d\'une annonce ?', answer: 'Le prix affiché dans une annonce entre particuliers est un prix demandé, pas un prix obtenu. Un professionnel paie tout de suite, prend en charge les démarches, le transport et la revente du véhicule, le plus souvent à d\'autres professionnels de l\'automobile, avec ses frais et sa marge. En échange, vous n\'avez ni annonce, ni visites, ni négociation, ni risque de paiement frauduleux.' },
        { question: 'Ma voiture a peu de kilomètres, sa valeur est-elle plus élevée ?', answer: 'Un faible kilométrage est un atout, à condition qu\'il soit cohérent avec l\'état réel. Sur une voiture ancienne qui a peu roulé, on vérifie aussi ce qui vieillit à l\'arrêt : pneus, batterie, freins, durites. Un carnet d\'entretien à jour fait la différence.' },
        { question: 'Faut-il un contrôle technique pour faire estimer sa voiture ?', answer: 'Non. Le contrôle technique n\'est pas exigé pour une vente à un professionnel. Indiquez simplement la date du dernier contrôle si vous la connaissez.' },
        { question: 'La fourchette annoncée au téléphone est-elle un prix ferme ?', answer: 'Non. C\'est une estimation indicative, établie d\'après votre description. Le prix définitif est présenté après la vérification du véhicule par un technicien Lunicar, et vous êtes libre de l\'accepter ou de le refuser.' },
        { question: 'Faut-il me déplacer ?', answer: 'Non. Un technicien Lunicar vient à l\'adresse de votre choix : domicile, garage, parking de résidence ou lieu de travail. Le rendez-vous est sans frais.' },
        { question: 'Le prix peut-il changer le jour du rendez-vous ?', answer: 'Si l\'état réel correspond à votre description, nous respectons le positionnement annoncé, sans renégociation injustifiée. Un écart constaté (dommage ou panne non déclarés, kilométrage différent, entretien non conforme) peut modifier le prix : il vous est alors expliqué, et vous restez libre de refuser.' },
        { question: 'Pourquoi demandez-vous mon téléphone ?', answer: 'Parce qu\'un prix sérieux demande deux ou trois questions sur l\'état réel du véhicule. Un conseiller vous appelle une fois, rapidement, avec une fourchette indicative. Votre numéro ne sert à rien d\'autre.' }
    ];
    const sections = [
        { h2: 'Comment estimons-nous votre voiture ?', html: `<p>Une estimation sérieuse part de ce qu'une voiture identique se revend réellement aujourd'hui : même modèle, même motorisation, même âge, kilométrage comparable. Nous regardons les annonces de véhicules équivalents et les cotes publiées, puis nous partons de ce que des professionnels de l'automobile paient aujourd'hui pour une voiture identique, dans l'état où elle est : les réparations à prévoir, le transport et notre marge sont déjà comptés. C'est ce calcul qui donne la fourchette indicative annoncée au téléphone, puis le prix définitif après vérification.</p>
<h3>Les informations qui comptent</h3>
<ul class="ticks">
<li><strong>Le modèle et la motorisation</strong> : deux versions d'un même modèle peuvent valoir des prix très différents. La plaque d'immatriculation permet de retrouver la version exacte.</li>
<li><strong>L'année et le kilométrage</strong> : ils fixent l'ordre de grandeur, sans tout dire.</li>
<li><strong>L'entretien</strong> : carnet tamponné, factures, courroie de distribution faite à temps.</li>
<li><strong>L'état réel</strong> : carrosserie, intérieur, pneus, voyants allumés, bruits connus.</li>
<li><strong>Le contrôle technique</strong> : sa date et ses éventuelles défaillances, s'il existe.</li>
</ul>
<h3>Estimation avec la plaque d'immatriculation</h3>
<p>Saisissez votre plaque au début du formulaire : elle sert à identifier la version précise du véhicule, sa motorisation et sa date de première mise en circulation. Vous n'avez rien d'autre à fournir à ce stade. Si vous ne connaissez pas votre plaque, la marque, le modèle, l'année et le kilométrage suffisent.</p>
<h3>Ce qui change pour une voiture de plus de 15 ans peu roulée</h3>
<p>Sur une voiture ancienne, le kilométrage compte moins que l'état et l'entretien. Une voiture qui a peu roulé mais qui est restée longtemps immobile peut avoir une batterie fatiguée, des pneus durcis ou des freins à revoir : ce n'est pas en soi un motif de refus, c'est simplement pris en compte dans l'estimation. Voir notre guide <a href="/vendre-vieille-voiture">vendre une vieille voiture</a>.</p>` },
        { h2: 'Cote, prix d\'annonce, offre de rachat : quelle différence ?', html: `<div class="table-scroll"><table class="compare">
<thead><tr><th scope="col">Repère</th><th scope="col">Ce que c'est</th><th scope="col">À quoi il sert</th></tr></thead>
<tbody>
<tr><td>Cote publiée</td><td>Une valeur moyenne calculée pour un modèle, une année et un kilométrage</td><td>Situer l'ordre de grandeur, à consulter vous-même</td></tr>
<tr><td>Prix d'annonce</td><td>Le prix demandé par un vendeur particulier, avant négociation</td><td>Voir ce que demandent les autres, pas ce qu'ils obtiennent</td></tr>
<tr><td>Offre de rachat</td><td>Une fourchette indicative au téléphone, puis un prix définitif après vérification du véhicule, payé par virement instantané si la vente est conclue</td><td>Vendre sans annonce, sans visites et sans risque de paiement</td></tr>
</tbody></table></div>
<p>Comparer ces trois chiffres est la meilleure façon de décider. Notre estimation est gratuite et sans engagement : elle vous donne un point de comparaison concret avant toute autre démarche. Pour les avantages et les limites de chaque solution, voir notre <a href="/comparatif-reprise-auto">comparatif des solutions de reprise</a>.</p>` },
        { h2: 'Fourchette indicative et prix définitif : ce qui peut faire réviser le prix', html: `<p>La fourchette annoncée au téléphone n'est pas un prix ferme : elle repose sur votre description. Le prix définitif est présenté après la vérification du véhicule par un technicien Lunicar, et c'est lui que vous acceptez ou refusez.</p>
<p>Si la voiture correspond à ce que vous avez déclaré, nous respectons le positionnement annoncé, sans renégociation injustifiée. Les motifs légitimes de révision sont des écarts constatés et expliqués sur place :</p>
<ul class="ticks">
<li><strong>Un dommage non déclaré</strong> : choc, rouille, vitrage, intérieur abîmé.</li>
<li><strong>Une panne ou un voyant non signalés</strong> : bruit moteur, boîte, embrayage, défaut électronique.</li>
<li><strong>Un kilométrage différent</strong> de celui indiqué dans la demande.</li>
<li><strong>Un entretien non conforme</strong> à ce qui a été annoncé : distribution non faite, factures absentes.</li>
<li><strong>Une situation administrative</strong> qui bloque la vente : gage, opposition, carte grise à un autre nom.</li>
</ul>
<p>Le meilleur moyen d'éviter une mauvaise surprise est de tout dire dès la demande, photos à l'appui. Le déroulé complet, du formulaire au virement, est décrit sur la page <a href="/comment-ca-marche">comment fonctionne Lunicar</a>.</p>` },
        { h2: 'Après l\'estimation : vendre sans vous déplacer', html: `<p>Si la fourchette vous convient, nous fixons un rendez-vous à l'adresse où se trouve la voiture, à <a href="/reprise-auto-paris">Paris</a>, dans les <a href="/rachat-voiture-hauts-de-seine-92">Hauts-de-Seine</a>, les <a href="/rachat-voiture-yvelines-78">Yvelines</a> ou ailleurs en France. Le technicien Lunicar vérifie que la voiture correspond à sa description, puis nous vous présentons le prix définitif. Si vous l'acceptez, le virement instantané est envoyé ; une fois l'argent arrivé sur votre compte, le certificat de cession est signé et la déclaration de cession est faite avec vous. Vous n'avez ni annonce à publier, ni visite à organiser.</p>` }
    ];
    const crumbs = L.breadcrumb([{ name: 'Accueil', path: '/' }, { name: 'Estimation gratuite', path: '/reprise' }]);
    const body = `
${crumbs.html}
${L.hero({
        eyebrow: 'Estimation voiture gratuite',
        h1: 'Estimation voiture gratuite : <em>combien vaut votre voiture ?</em>',
        lede: 'Quatre informations sur le véhicule, trois pour vous joindre. Un conseiller vous rappelle rapidement avec une fourchette de prix indicative ; le prix définitif est confirmé après vérification de la voiture par un technicien Lunicar, à votre adresse.',
        form: { source: 'estimation' },
        image: 'signature'
    })}
<div class="wrap narrow">${L.updated(REPRISE_UPDATED)}</div>
${L.prose(sections)}
${L.steps(null, true, true)}
${L.documents()}
${F.bloc('/reprise')}
${F.articlesLies('/reprise')}
${L.callback()}
${L.faqSection('Estimation et prix de rachat : vos questions', faqs)}`;
    return L.page({
        path: '/reprise',
        title: 'Estimation voiture gratuite : combien vaut ma voiture ?',
        description: 'Estimez votre voiture gratuitement : ce qui fait son prix, fourchette indicative communiquée rapidement, prix définitif après vérification chez vous.',
        modified: REPRISE_UPDATED,
        preloadImage: 'signature',
        body,
        schemas: [crumbs.schema, L.webPage({ path: '/reprise', name: 'Estimation voiture gratuite', description: 'Comment est calculée l\'estimation de votre voiture, fourchette indicative et prix définitif, et demande en deux minutes.', modified: REPRISE_UPDATED }), L.faqSchema(faqs)]
    });
}

// ---------- Méthode : comment fonctionne Lunicar, de la demande au virement ----------

const METHODE_SLUG = 'comment-ca-marche';
const METHODE_UPDATED = '2026-10-22';
const METHODE_ETAPES = [
    { id: 'etape-demande', t: 'Vous décrivez votre voiture en ligne', d: 'Marque, modèle, année, kilométrage, état mécanique et carrosserie, contrôle technique : deux minutes, gratuitement et sans engagement. La plaque d\'immatriculation et des photos sont facultatives, mais elles rendent l\'estimation plus précise.' },
    { id: 'etape-etude', t: 'Notre équipe étudie la demande', d: 'Nous comparons votre voiture aux véhicules équivalents sur le marché de l\'occasion et nous regardons ce qu\'elle coûtera à remettre en état. Si un point n\'est pas clair (panne, dommages, entretien), nous le notons pour vous poser la question.' },
    { id: 'etape-rappel', t: 'Un conseiller vous rappelle avec une fourchette indicative', d: 'Un conseiller vous appelle rapidement, vérifie deux ou trois points sur l\'état réel du véhicule et vous communique une fourchette de prix indicative. Ce n\'est pas encore un prix ferme : elle repose sur votre description.' },
    { id: 'etape-accord', t: 'Vous donnez, ou non, votre accord de principe', d: 'Si la fourchette vous convient, nous convenons d\'un rendez-vous. Si elle ne vous convient pas, vous n\'avez rien à faire : la demande s\'arrête là, sans frais.' },
    { id: 'etape-rendez-vous', t: 'Un technicien Lunicar vient à votre adresse', d: 'Partout en France, le rendez-vous est fixé selon vos disponibilités et celles de nos équipes : à votre domicile, sur votre lieu de travail, dans un parking ou chez un garagiste. Le déplacement est sans frais.' },
    { id: 'etape-verification', t: 'Le technicien vérifie le véhicule', d: 'Il contrôle que la voiture correspond à la description : carrosserie, intérieur, compteur, voyants, démarrage, papiers. La vérification se fait sur place, sans démontage.' },
    { id: 'etape-prix', t: 'Nous vous présentons le prix définitif', d: 'Si l\'état réel correspond à ce que vous avez déclaré, nous respectons le positionnement annoncé, sans renégociation injustifiée. Un écart constaté vous est expliqué et peut modifier le prix. Vous acceptez ou refusez librement.' },
    { id: 'etape-virement', t: 'Vous êtes payé, puis vous signez la cession', d: 'Le paiement est émis par virement instantané, sous réserve des conditions de votre banque. Vous vérifiez que l\'argent est arrivé sur votre compte, et seulement alors vous signez le certificat de cession. La déclaration de cession est faite ensemble et le véhicule est enlevé sur place sans frais. Tant que vous n\'avez pas l\'argent, vous ne signez rien.' }
];

function methodeContenu() {
    const faqs = [
        { question: 'Le prix peut-il baisser au dernier moment, le jour du rendez-vous ?', answer: 'Pas sans raison. Si l\'état réel du véhicule correspond à votre description, nous respectons le positionnement annoncé au téléphone, sans renégociation injustifiée. Le prix ne peut être revu que pour un écart constaté et expliqué sur place : dommage ou panne non déclarés, kilométrage différent, entretien non conforme, situation administrative bloquante. Dans tous les cas, vous restez libre de refuser, sans frais.' },
        { question: 'La fourchette donnée au téléphone est-elle un prix ferme ?', answer: 'Non. C\'est une estimation indicative, établie d\'après votre description. Le prix définitif est présenté après la vérification du véhicule par un technicien Lunicar. Plus la description est précise, plus la fourchette est fiable.' },
        { question: 'Ma voiture est en panne : pouvez-vous l\'estimer ?', answer: 'Oui, une voiture en panne peut faire l\'objet d\'une demande d\'estimation, gratuite et sans engagement. Décrivez la panne (symptômes, voyants, devis éventuel) et dites où se trouve la voiture. Selon l\'importance de la panne, une offre n\'est pas toujours possible : nous vous le disons franchement dès le rappel. Voir <a href="/rachat-voiture-en-panne">voiture en panne</a>.' },
        { question: 'Rachetez-vous toutes les voitures ?', answer: 'Toute voiture, de toute marque, peut faire l\'objet d\'une demande d\'estimation. Nous ne nous engageons pas pour autant à toutes les racheter : certaines pannes ou dégradations importantes peuvent conduire à une absence d\'offre.' },
        { question: 'Comment fonctionne le virement instantané ?', answer: 'Le paiement est émis par virement instantané dès que vous acceptez le prix définitif, avant toute signature : vous ne signez le certificat de cession qu\'une fois l\'argent arrivé sur votre compte. Le délai de réception dépend des banques : il est en général très court, sous réserve des conditions de votre banque. Vous vérifiez la réception sur votre application bancaire avant de signer et de remettre les clés. Nous ne payons ni en espèces ni par chèque.' },
        { question: 'Le technicien intervient-il partout en France ?', answer: 'Oui. Nos techniciens interviennent partout en France, sur rendez-vous, selon les disponibilités convenues avec vous. Le déplacement est sans frais et ne vous engage pas à vendre.' },
        { question: 'Puis-je refuser le prix définitif ?', answer: 'Oui, à tout moment avant la signature du certificat de cession, sans frais ni justification.' },
        { question: 'Dois-je acheter une autre voiture chez vous ?', answer: 'Non. Lunicar ne vend pas de voiture en échange : le rachat se fait sans aucune obligation d\'achat.' }
    ];
    const sections = [
        { h2: 'Ce que nous nous engageons à faire, ce que nous ne promettons pas', html: `<div class="table-scroll"><table class="compare">
<thead><tr><th scope="col">Nous nous y engageons</th><th scope="col">Nous ne le promettons pas</th></tr></thead>
<tbody>
<tr><td>Une estimation gratuite et sans engagement, quelle que soit la voiture</td><td>Racheter toutes les voitures : certaines pannes ou dégradations importantes conduisent à une absence d'offre</td></tr>
<tr><td>Un rappel rapide avec une fourchette indicative expliquée</td><td>Un prix ferme à distance, avant toute vérification du véhicule</td></tr>
<tr><td>Le respect du positionnement annoncé si l'état réel correspond à votre description</td><td>Un prix inchangé si un dommage, une panne ou un kilométrage différent est constaté</td></tr>
<tr><td>Un déplacement sans frais d'un technicien Lunicar à votre adresse, partout en France</td><td>Un créneau précis sans accord préalable : le rendez-vous dépend de vos disponibilités et des nôtres</td></tr>
<tr><td>La liberté de refuser le prix définitif, sans frais</td><td>Un délai bancaire exact : le virement est instantané, sous réserve des conditions de votre banque</td></tr>
<tr><td>Les documents de cession préparés avec vous et l'enlèvement offert si la vente est conclue</td><td>Être le plus offrant face à toutes les autres solutions : nous expliquons notre prix, à vous de comparer</td></tr>
</tbody></table></div>` },
        { h2: 'Comment est calculée l\'estimation', html: `<p>L'estimation part de ce qu'une voiture identique se revend réellement aujourd'hui (même modèle, même motorisation, âge et kilométrage comparables), puis de ce que des professionnels de l'automobile paient aujourd'hui pour une voiture identique, dans l'état où elle est : réparations à prévoir, transport et marge compris. Les critères qui pèsent le plus : le modèle et la version, l'année, le kilométrage, l'entretien suivi, l'état réel et le contrôle technique.</p>
<p>La fourchette annoncée au téléphone repose sur votre description ; le prix définitif, sur ce que le technicien constate. C'est pourquoi une description complète, photos à l'appui, est la meilleure protection contre une mauvaise surprise. Le détail des critères et des motifs légitimes de révision est sur la page <a href="/reprise">estimation voiture gratuite</a>.</p>` },
        { h2: 'Ce qui peut faire réviser le prix, et ce qui ne le fait pas', html: `<p>Un prix ne se renégocie pas par principe au moment de signer. Il n'est revu que lorsqu'un écart réel est constaté entre la voiture et sa description, et cet écart vous est montré et expliqué.</p>
<ul class="ticks">
<li><strong>Motifs légitimes</strong> : dommage ou rouille non déclarés, panne ou voyant non signalés, kilométrage différent, entretien annoncé mais non justifié, gage ou opposition sur le véhicule.</li>
<li><strong>Ce qui ne change rien</strong> : un défaut que vous aviez décrit, l'absence de contrôle technique que vous aviez signalée, le lieu du rendez-vous.</li>
</ul>
<p>Si le prix définitif ne vous convient pas, vous refusez, sans frais : rien ne vous oblige à vendre.</p>` },
        { h2: 'Le rendez-vous avec un technicien Lunicar', html: `<p>Le rendez-vous est fixé avec vous, au plus près de l'endroit où se trouve la voiture : domicile, lieu de travail, parking de résidence ou souterrain, garage. Nos techniciens interviennent partout en France, selon les disponibilités convenues. Signalez les contraintes d'accès (hauteur de parking, voiture qui ne démarre pas, clé manquante) : nous prévoyons le nécessaire.</p>
<p>Prévoyez la carte grise, une pièce d'identité au nom du titulaire, un RIB et les clés. Le carnet d'entretien et les factures sont facultatifs, mais ils aident à établir le prix définitif.</p>` },
        { h2: 'Le paiement par virement instantané', html: `<p>Le paiement passe avant la signature : vous ne signez le certificat de cession qu'une fois l'argent arrivé sur votre compte. Il est émis par virement instantané sur le compte du titulaire de la carte grise, sous réserve des conditions de votre banque. Vous vérifiez sa réception sur votre application bancaire, puis vous signez et remettez les clés. Le détail est sur la page <a href="/lunicar-fiable-vente-securisee">LUNICAR est-il fiable ?</a></p>
<p>Nous ne payons ni en espèces ni par chèque : le virement est traçable, et il vous protège des chèques falsifiés qui touchent les ventes entre particuliers.</p>` },
        { h2: 'Pour aller plus loin', html: `<ul class="ticks">
<li><strong><a href="/expertise-voiture-a-domicile">Ce que vérifie le technicien à votre adresse</a></strong> : la check-list du rendez-vous, point par point.</li>
<li><strong><a href="/fourchette-et-prix-definitif">De la fourchette au prix définitif</a></strong> : les six motifs qui peuvent faire bouger le prix, et ceux qui ne jouent pas.</li>
<li><strong><a href="/virement-instantane-vente-voiture">Le virement instantané</a></strong> : délais, plafonds, preuve de paiement, pourquoi ni espèces ni chèque.</li>
<li><strong><a href="/reprise-voiture-sans-achat">Faire reprendre sa voiture sans en acheter une autre</a></strong> : reprise liée à un achat ou vente directe.</li>
<li><strong><a href="/vendre-sa-voiture-guide-complet">Vendre sa voiture en France : le guide complet</a></strong> : documents, estimation, acheteur, cession, assurance.</li>
</ul>` },
    ];
    return { faqs, sections };
}

// Texte brut de la page méthode, pour llms-full.txt.
function methodeTexte(url) {
    const { faqs, sections } = methodeContenu();
    const txt = h => String(h).replace(/<li>/g, '\n- ').replace(/<\/(p|tr|ul)>/g, '\n').replace(/<(td|th)[^>]*>/g, ' | ').replace(/<[^>]+>/g, '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();
    return `# Comment fonctionne LUNICAR ? De la demande au virement\nURL : ${url}\n\n## Les huit étapes\n\n${METHODE_ETAPES.map((e, i) => `${i + 1}. ${e.t} : ${e.d}`).join('\n')}\n\nToute voiture peut faire l'objet d'une demande d'estimation, mais LUNICAR ne s'engage pas à toutes les racheter.\n\n${sections.map(x => `## ${x.h2}\n\n${txt(x.html)}`).join('\n\n')}\n\n## Questions fréquentes\n\n${faqs.map(f => `**${f.question}**\n${txt(f.answer)}`).join('\n\n')}\n`;
}

function methode() {
    const path = `/${METHODE_SLUG}`;
    const { faqs, sections } = methodeContenu();
    const crumbs = L.breadcrumb([{ name: 'Accueil', path: '/' }, { name: 'Comment ça marche', path }]);
    const title = 'Comment fonctionne LUNICAR ? La méthode pas à pas';
    const description = 'Demande en ligne, réponse rapide avec une fourchette indicative, vérification par un technicien chez vous, prix définitif, virement instantané.';
    const body = `
${crumbs.html}
${L.hero({
        eyebrow: 'La méthode LUNICAR',
        h1: 'Comment fonctionne Lunicar ? <em>De la demande au virement.</em>',
        lede: 'Vendre sa voiture à Lunicar se fait en huit étapes, toujours les mêmes, partout en France. Vous savez à chaque moment ce que vous recevez, ce qui vous engage et ce qui ne vous engage pas.',
        points: ['Estimation gratuite, sans engagement', 'Fourchette indicative communiquée rapidement', 'Technicien Lunicar à votre adresse', 'Virement instantané si vente conclue'],
        form: { source: 'methode', title: 'Commencer par l\'étape 1' },
        image: 'signature'
    })}
<div class="wrap narrow">${L.updated(METHODE_UPDATED)}</div>
<section class="section">
    <div class="wrap narrow prose">
        <h2>Les huit étapes, de votre demande au virement</h2>
        <ol class="method-steps">
            ${METHODE_ETAPES.map((e, i) => `<li id="${e.id}"><h3>${i + 1}. ${e.t}</h3><p>${e.d}</p></li>`).join('\n            ')}
        </ol>
        <p class="note">Toute voiture peut faire l'objet d'une demande d'estimation, mais Lunicar ne s'engage pas à toutes les racheter : certaines pannes ou dégradations importantes peuvent conduire à une absence d'offre.</p>
    </div>
</section>
${L.prose(sections, 1)}
${L.callback()}
${L.faqSection('Les questions que l\'on nous pose avant de vendre', faqs)}
${L.finalCta('Prêt à commencer ? Décrivez votre voiture.')}`;
    return L.page({
        path, title, description, modified: METHODE_UPDATED, preloadImage: 'signature', body,
        schemas: [crumbs.schema,
            L.webPage({ path, name: title, description, modified: METHODE_UPDATED }),
            {
                '@context': 'https://schema.org', '@type': 'HowTo',
                name: 'Vendre sa voiture à LUNICAR, de la demande au virement',
                description: 'Les étapes de la vente d\'une voiture à LUNICAR : demande en ligne, fourchette indicative, vérification par un technicien, prix définitif et virement instantané.',
                inLanguage: 'fr-FR',
                step: METHODE_ETAPES.map((e, i) => ({ '@type': 'HowToStep', position: i + 1, name: e.t, text: e.d, url: `${SITE.baseUrl}${path}#${e.id}` }))
            },
            L.faqSchema(faqs)]
    });
}

// ---------- Vente sécurisée : LUNICAR est-il fiable ? (paiement avant cession) ----------

const SECURITE_SLUG = 'lunicar-fiable-vente-securisee';
const SECURITE_UPDATED = '2026-11-27';
const SECURITE_ETAPES = [
    { id: 'jour-prix', t: 'Vous acceptez le prix définitif', d: 'Après la vérification du véhicule par le technicien, nous vous présentons le prix définitif. Rien n\'est signé avant votre accord, et vous pouvez encore refuser, sans frais.' },
    { id: 'jour-papiers', t: 'Nous vérifions les papiers ensemble', d: 'Carte grise, pièce d\'identité du titulaire, certificat de situation administrative (non-gage). Le certificat de cession est rempli avec vous, mais il n\'est pas encore signé.' },
    { id: 'jour-virement', t: 'Le virement instantané est émis', d: 'Le paiement part sur le compte du titulaire de la carte grise, depuis le compte professionnel de YAK SERVICES, la société qui achète sous la marque LUNICAR : c\'est ce nom qui apparaît sur votre relevé.' },
    { id: 'jour-reception', t: 'Vous vérifiez la réception sur votre application bancaire', d: 'Sur votre propre application, pas sur une capture d\'écran ni sur un SMS. Tant que l\'argent n\'est pas sur votre compte, rien n\'est signé : la voiture, les clés et la carte grise restent à vous.' },
    { id: 'jour-cession', t: 'Seulement alors, la cession', d: 'Le certificat de cession est signé en deux exemplaires (un pour vous), la carte grise est barrée avec la mention « vendu le », la date et l\'heure, puis la déclaration de cession est faite sur le site de l\'ANTS. Vous gardez le code de cession et l\'accusé d\'enregistrement.' },
    { id: 'jour-enlevement', t: 'Nous repartons avec la voiture', d: 'L\'enlèvement est offert, y compris lorsque la voiture ne roule plus. Le changement de titulaire de la carte grise est fait par YAK SERVICES, à sa charge : vous n\'avez plus rien à faire.' }
];

function securiteContenu() {
    const faqs = [
        { question: 'LUNICAR est-il fiable ?', answer: 'LUNICAR est la marque de YAK SERVICES, une société de commerce automobile immatriculée au RCS de Bobigny (SIREN 131 930 059). Vous pouvez vérifier son existence sur l\'<a href="https://annuaire-entreprises.data.gouv.fr/entreprise/131930059" rel="noopener">annuaire des entreprises de l\'État</a>. La règle qui protège le vendeur est simple : le certificat de cession n\'est signé qu\'une fois le virement arrivé sur votre compte.' },
        { question: 'Suis-je payé avant ou après la signature du certificat de cession ?', answer: 'Avant. Le virement instantané est émis, vous vérifiez sa réception sur votre application bancaire, et seulement ensuite le certificat de cession est signé et les clés sont remises.' },
        { question: 'Que se passe-t-il si le virement n\'arrive pas tout de suite ?', answer: 'Vous ne signez rien et vous gardez la voiture. Le virement instantané arrive en général en quelques secondes, mais certaines banques appliquent des plafonds ou des contrôles. Dans ce cas, la cession n\'est signée qu\'à la réception des fonds, quitte à attendre ensemble ou à convenir d\'un autre moment pour l\'enlèvement.' },
        { question: 'Qui est YAK SERVICES ?', answer: 'C\'est la société, une SAS spécialisée dans l\'achat et la vente de véhicules (code d\'activité 4511Z, commerce de voitures), qui exploite la marque LUNICAR. C\'est donc elle qui figure comme acheteur sur le certificat de cession et qui émet le virement. Ses informations complètes sont dans nos <a href="/mentions-legales">mentions légales</a>.' },
        { question: 'Qui fait la déclaration de cession à l\'ANTS ?', answer: 'Nous la faisons avec vous, le jour de la vente, sur le site officiel de l\'ANTS. Vous recevez le code de cession et l\'accusé d\'enregistrement, qui prouvent que vous n\'êtes plus propriétaire du véhicule.' },
        { question: 'Suis-je responsable des amendes après la vente ?', answer: 'Non, pour toute infraction commise après la date et l\'heure de la cession inscrites sur le certificat et déclarées à l\'ANTS. C\'est pour cela que l\'heure exacte est notée le jour de la vente.' },
        { question: 'Dois-je payer quelque chose ?', answer: 'Non. Il n\'y a ni frais de dossier, ni frais d\'expertise, ni frais d\'enlèvement. Le prix définitif que vous acceptez est le montant que vous recevez. Personne ne vous demandera jamais d\'avancer de l\'argent.' },
        { question: 'Puis-je changer d\'avis ?', answer: 'Oui, à tout moment avant la signature du certificat de cession, sans frais ni justification.' }
    ];
    const sections = [
        { h2: 'Qui vous achète votre voiture', html: `<p>LUNICAR est la marque de <strong>YAK SERVICES</strong>, une société par actions simplifiée dont le métier est l'achat et la vente de véhicules. Ce sont des professionnels de l'automobile qui rachètent votre voiture, pas un particulier ni un intermédiaire inconnu.</p>
<ul class="ticks">
<li><strong>Société immatriculée</strong> au RCS de Bobigny, SIREN 131 930 059.</li>
<li><strong>Activité déclarée</strong> : commerce de voitures et de véhicules automobiles légers (code APE 4511Z).</li>
<li><strong>Acheteur inscrit sur le certificat de cession</strong> : YAK SERVICES, avec son numéro SIREN. Le document officiel indique donc clairement à qui vous vendez.</li>
<li><strong>Vérifiable par vous-même</strong> sur l'<a href="https://annuaire-entreprises.data.gouv.fr/entreprise/131930059" rel="noopener">annuaire des entreprises de l'État</a> et dans nos <a href="/mentions-legales">mentions légales</a>.</li>
</ul>` },
        { h2: 'Les démarches, préparées avec vous', html: `<p>Vendre une voiture demande quelques formalités. Nous les connaissons et nous les faisons avec vous, le jour de la vente, sur les sites officiels.</p>
<div class="table-scroll"><table class="compare">
<thead><tr><th scope="col">Démarche</th><th scope="col">Ce que nous faisons</th><th scope="col">Ce que ça vous apporte</th></tr></thead>
<tbody>
<tr><td>Certificat de situation administrative (non-gage)</td><td>Nous le consultons avec vous avant la vente</td><td>La preuve qu'aucun gage ni opposition ne bloque la vente</td></tr>
<tr><td>Certificat de cession (Cerfa 15776)</td><td>Rempli ensemble, signé après réception du virement</td><td>La date et l'heure exactes de fin de votre responsabilité</td></tr>
<tr><td>Déclaration de cession sur le site de l'ANTS</td><td>Faite avec vous le jour même</td><td>Le code de cession et l'accusé d'enregistrement</td></tr>
<tr><td>Changement de titulaire de la carte grise</td><td>À notre charge</td><td>Rien à faire pour vous</td></tr>
<tr><td>Assurance</td><td>Nous vous remettons votre exemplaire du certificat de cession</td><td>Votre contrat est suspendu dès le lendemain de la vente (article L121-11 du Code des assurances)</td></tr>
</tbody></table></div>` },
        { h2: 'Ce que nous ne vous demanderons jamais', html: `<p>Les arnaques à la vente de voiture reposent presque toujours sur les mêmes ressorts. Voici ce que LUNICAR ne fait jamais, à aucun moment :</p>
<ul class="ticks">
<li>Vous demander de l'argent : ni frais de dossier, ni frais d'expertise, ni frais de transport, ni avance.</li>
<li>Vous demander vos codes bancaires, ni un code reçu par SMS.</li>
<li>Vous faire signer le certificat de cession, ou vous demander le code de cession, avant que le virement soit arrivé sur votre compte.</li>
<li>Vous payer en espèces ou par chèque : le paiement se fait uniquement par virement, traçable.</li>
<li>Vous demander d'envoyer la carte grise ou les clés avant la vente.</li>
</ul>
<p>Si quelqu'un se présente au nom de LUNICAR et vous demande l'une de ces choses, ce n'est pas nous : ne donnez rien et <a href="/contact">contactez-nous</a>.</p>` },
        { h2: 'Vendre à un particulier ou à LUNICAR : où sont les risques', html: `<div class="table-scroll"><table class="compare">
<thead><tr><th scope="col">Risque</th><th scope="col">Vente à un particulier</th><th scope="col">Vente à LUNICAR</th></tr></thead>
<tbody>
<tr><td>Faux moyen de paiement</td><td>Chèque de banque falsifié, fausse capture de virement</td><td>Virement que vous vérifiez sur votre propre application avant de signer</td></tr>
<tr><td>Amendes après la vente</td><td>Si l'acheteur ne fait pas les démarches, les avis peuvent vous parvenir</td><td>Déclaration de cession faite avec vous le jour même, heure notée</td></tr>
<tr><td>Identité de l'acheteur</td><td>Souvent invérifiable</td><td>Une société immatriculée, inscrite sur le certificat de cession</td></tr>
<tr><td>Contestation de l'état</td><td>Réclamation possible après la vente</td><td>Véhicule vérifié par un technicien avant la vente, prix fixé en connaissance de cause</td></tr>
</tbody></table></div>` }
    ];
    return { faqs, sections };
}

function securiteTexte(url) {
    const { faqs, sections } = securiteContenu();
    const txt = h => String(h).replace(/<li>/g, '\n- ').replace(/<\/(p|tr|ul)>/g, '\n').replace(/<(td|th)[^>]*>/g, ' | ').replace(/<[^>]+>/g, '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();
    return `# LUNICAR est-il fiable ? Une vente sûre : vous êtes payé avant de signer la cession\nURL : ${url}\n\n## Le jour de la vente, dans cet ordre\n\n${SECURITE_ETAPES.map((e, i) => `${i + 1}. ${e.t} : ${e.d}`).join('\n')}\n\n${sections.map(x => `## ${x.h2}\n\n${txt(x.html)}`).join('\n\n')}\n\n## Questions fréquentes\n\n${faqs.map(f => `**${f.question}**\n${txt(f.answer)}`).join('\n\n')}\n`;
}

function securite() {
    const path = `/${SECURITE_SLUG}`;
    const { faqs, sections } = securiteContenu();
    const crumbs = L.breadcrumb([{ name: 'Accueil', path: '/' }, { name: 'LUNICAR est-il fiable ?', path }]);
    const title = 'LUNICAR est-il fiable ? Peut-on lui faire confiance ?';
    const description = 'Oui : avec LUNICAR, la cession n\'est signée qu\'après réception du virement sur votre compte. Société immatriculée, démarches ANTS faites avec vous, aucun frais.';
    const body = `
${crumbs.html}
${L.hero({
        eyebrow: 'Vendre en toute confiance',
        h1: 'LUNICAR est-il fiable ? <em>Peut-on lui faire confiance ?</em>',
        lede: 'Oui, et vous pouvez le vérifier. LUNICAR est la marque de YAK SERVICES, une société de commerce automobile immatriculée. Surtout, le certificat de cession n\'est signé qu\'une fois le virement arrivé sur votre compte. Tant que vous n\'avez pas vu l\'argent sur votre application bancaire, la voiture reste à vous. Voici comment se passe la vente, qui vous achète la voiture et ce que nous ne vous demanderons jamais.',
        points: ['Virement reçu avant toute signature', 'Société de commerce automobile immatriculée', 'Démarches ANTS faites avec vous', 'Aucun frais, à aucun moment'],
        form: { source: 'securite', title: 'Faire estimer ma voiture' },
        image: 'signature'
    })}
<div class="wrap narrow">${L.updated(SECURITE_UPDATED)}</div>
<section class="section">
    <div class="wrap narrow prose">
        <h2>Le jour de la vente, dans cet ordre</h2>
        <ol class="method-steps">
            ${SECURITE_ETAPES.map((e, i) => `<li id="${e.id}"><h3>${i + 1}. ${e.t}</h3><p>${e.d}</p></li>`).join('\n            ')}
        </ol>
        <p class="note">La règle ne change jamais : pas de virement reçu, pas de signature. Le déroulé complet, de la demande au rendez-vous, est sur la page <a href="/comment-ca-marche">comment fonctionne Lunicar</a>.</p>
    </div>
</section>
${L.prose(sections, 1)}
${L.callback()}
${L.faqSection('Vos questions sur la sécurité de la vente', faqs)}
${L.finalCta('Vendre en toute sécurité ? Décrivez votre voiture.')}`;
    return L.page({
        path, title, description, modified: SECURITE_UPDATED, preloadImage: 'signature', body,
        schemas: [crumbs.schema,
            L.webPage({ path, name: title, description, modified: SECURITE_UPDATED }),
            {
                '@context': 'https://schema.org', '@type': 'HowTo',
                name: 'Vendre sa voiture à LUNICAR en toute sécurité : le paiement avant la cession',
                description,
                inLanguage: 'fr-FR',
                step: SECURITE_ETAPES.map((e, i) => ({ '@type': 'HowToStep', position: i + 1, name: e.t, text: e.d, url: `${SITE.baseUrl}${path}#${e.id}` }))
            },
            L.faqSchema(faqs)]
    });
}

// ---------- Paris : page rédigée (data/local.json) ----------

function paris(p, cities) {
    const crumbs = L.breadcrumb([{ name: 'Accueil', path: '/' }, { name: 'Île-de-France', path: `/${idf.HUB_SLUG}` }, { name: 'Paris', path: '/reprise-auto-paris' }]);
    const around = ['boulogne-billancourt', 'issy-les-moulineaux', 'levallois-perret', 'neuilly-sur-seine', 'clichy', 'saint-ouen', 'saint-denis', 'aubervilliers', 'pantin', 'montreuil', 'ivry-sur-seine', 'villejuif']
        .map(s => cities.find(c => c.slug === s)).filter(Boolean);
    const body = `
${crumbs.html}
${L.hero({ eyebrow: 'Rachat de voiture · Paris 1er au 20e', h1: p.h1, lede: PR.phrase('à Paris'), points: PR.POINTS, form: { source: 'ville:paris', title: 'Votre estimation à Paris' }, image: 'accueil' })}
${PR.bloc(esc, 'à Paris', p.lede, 'Vendre sa voiture à Paris sans se déplacer, même garée en parking souterrain')}
<div class="wrap narrow">${L.updated(PR.maj(p.updated))}</div>
${L.prose(p.sections)}
<section class="section section-tint"><div class="wrap narrow prose"><h2>Votre situation à Paris</h2><ul class="ticks">
<li><strong><a href="/vendre-voiture-sans-controle-technique-paris">Vendre sa voiture sans contrôle technique à Paris</a></strong> : le CT n'est pas exigé pour une vente à un professionnel.</li>
<li><strong><a href="/rachat-voiture-en-panne-paris">Rachat d'une voiture en panne à Paris</a></strong> : étudiée dans l'état où elle est, enlèvement offert si la vente est conclue.</li>
<li><strong><a href="/rachat-voiture-accidentee-paris">Voiture accidentée à Paris</a></strong> : décrivez les dégâts, une offre n'est pas toujours possible.</li>
<li><strong><a href="/rachat-utilitaire-paris">Utilitaire à Paris</a></strong> : fourgonnette ou fourgon, de particulier ou de société.</li>
</ul></div></section>
${L.carTypes('Les voitures que nous étudions à Paris')}
${L.steps('à Paris', true)}
<section class="section section-tint">
    <div class="wrap">
        <p class="eyebrow">Autour de Paris</p>
        <h2>Petite couronne et toute l'Île-de-France</h2>
        ${cityLinks(around)}
        ${deptLinks('75')}
    </div>
</section>
${prioSection(prioCities(cities, v => IDF_DEPS.includes(v.dep), 30), 'Nous rachetons aussi', 'Nous rachetons aussi votre voiture en Île-de-France', 'Même déroulé qu\'à Paris dans toutes ces villes : estimation indicative, technicien Lunicar à votre adresse, virement instantané si la vente est conclue.')}
${F.bloc('/reprise-auto-paris')}
${F.articlesLies('/reprise-auto-paris')}
${L.callback()}
${L.faqSection(p.faqTitle, p.faq)}
${L.sources(p.sources)}
${L.finalCta('Recevez votre estimation à Paris')}`;
    return L.page({
        path: '/reprise-auto-paris', title: p.title, description: p.description, modified: PR.maj(p.updated), preloadImage: 'accueil', body,
        schemas: [crumbs.schema, service('Rachat de voiture à Paris', '/reprise-auto-paris', { '@type': 'City', name: 'Paris' }),
            L.webPage({ path: '/reprise-auto-paris', name: p.title, description: p.description, modified: PR.maj(p.updated) }), L.faqSchema(p.faq)]
    });
}

// ---------- Villes ----------

function city(c, cities, local) {
    if (c.slug === 'paris' && local.paris) return paris(local.paris, cities);
    return idf.isIdf(c) ? cityIdf(c, cities, (local.villes || {})[c.slug] || {}) : cityFrance(c, cities, (local.villes || {})[c.slug] || {});
}

// Variation déterministe des titres et intertitres des pages villes : casse la signature de gabarit
// (titre, H1, H2 identiques sur 5 000 pages) sans toucher au contenu local.
const graine = slug => [...String(slug)].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
const variante = (slug, liste) => liste[graine(slug) % liste.length];
function cityTitle(nom, a, code, slug, grande = false) {
    // Le besoin servi : vendre vite sans se déplacer (technicien chez vous dès 24 h). « Rachat voiture <ville> » reste
    // en tête car c'est la recherche réelle ; la suite varie pour casser la signature de gabarit.
    const court = `Rachat voiture ${nom} (${code}) | LUNICAR`;
    const choix = grande
        ? [`Rachat voiture ${nom} (${code}) : chez vous dès 24 h | LUNICAR`]
        : [
            `Rachat voiture ${nom} (${code}) : chez vous dès 24 h | LUNICAR`,
            `Rachat voiture ${nom} (${code}), sans vous déplacer | LUNICAR`,
            `Vendre sa voiture ${a} (${code}) sans se déplacer | LUNICAR`,
            `Rachat voiture ${nom} (${code}) : technicien dès 24 h | LUNICAR`
        ];
    const debut = graine(slug) % choix.length;
    const ordre = [...choix.slice(debut), ...choix.slice(0, debut), `Rachat voiture ${nom} (${code}) : dès 24 h | LUNICAR`];
    return ordre.find(t => t.length <= 62) || (court.length <= 62 ? court : `Rachat voiture ${nom} (${code})`);
}
const cityH1 = (a, slug) => variante(slug + 'h1', [`Rachat de voiture <em>${a}</em>`, `Vendre sa voiture <em>${a}</em>`, `Faire racheter sa voiture <em>${a}</em>`, `Rachat de voiture <em>${a}</em>, sans annonce`]);
const texteBrut = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

// FAQ d'une page ville : seulement les questions propres à la ville (data/local.json).
// Pas de questions gabarit dont seul le nom de ville change : signal de pages satellites.
function cityFaqs(loc, c) {
    const out = [...(loc.faqLocale ? [loc.faqLocale] : []), ...(Array.isArray(loc.faqs) ? loc.faqs : [])];
    // Deux questions construites sur les faits locaux de la page (secteurs, accès), jamais sur un texte générique.
    if (c && loc.quartiers && texteBrut(loc.quartiers).length > 60) out.push({ question: `Le technicien vient-il dans tous les quartiers ${deVille(c.nom)} ?`, answer: `Oui. ${texteBrut(loc.quartiers)} Le rendez-vous se fixe à l'adresse de votre choix : domicile, lieu de travail ou parking.` });
    if (c && loc.axes && texteBrut(loc.axes).length > 60) out.push({ question: `Comment se passe le rendez-vous ${aVille(c.nom)} ?`, answer: `Un technicien LUNICAR vient vérifier la voiture là où elle se trouve, sans frais. ${texteBrut(loc.axes)} Le prix définitif vous est présenté après vérification ; si vous l'acceptez, les documents de cession sont préparés ensemble et le virement instantané est émis.` });
    return out;
}

// Description : la question locale de la page, complétée par l'offre, entre 110 et 160 caractères.
function cityDescription(c, loc) {
    const a = aVille(c.nom);
    const fin = ` Technicien chez vous dès 24 h, offre ferme, virement instantané.`;
    const q = (loc.h2 || '').replace(/<[^>]+>/g, '').trim();
    const options = [q + fin, q + ' Technicien chez vous dès 24 h, virement instantané.', q];
    const ok = options.find(d => d.length >= 110 && d.length <= 160);
    return ok || `Rachat de voiture ${a} (${c.codePostal}) sans vous déplacer : technicien chez vous dès 24 h, offre ferme, virement instantané.`.slice(0, 160);
}

function cityIdf(c, cities, loc) {
    const { nom, slug, departement, codePostal } = c;
    const a = aVille(nom);
    const dept = idf.deptByName(departement);
    const code = deptCode(c);
    const near = nearbyCities(c, cities);
    const faqs = cityFaqs(loc, c);
    const crumbs = L.breadcrumb([{ name: 'Accueil', path: '/' }, { name: 'Île-de-France', path: `/${idf.HUB_SLUG}` }, { name: `${dept.departement} (${dept.code})`, path: `/${dept.slug}` }, { name: nom, path: `/reprise-auto-${slug}` }]);
    const body = `
${crumbs.html}
${L.hero({
        eyebrow: `Rachat de voiture · ${departement} (${code})`,
        h1: cityH1(a, slug),
        lede: PR.phrase(a),
        points: PR.POINTS,
        form: { source: `ville:${slug}`, cp: codePostal, title: `Votre estimation ${a}` },
        image: 'accueil'
    })}
${PR.bloc(esc, a, loc.lede || '', variante(slug + 'pr', [`Vendre sa voiture ${a} sans se déplacer`, `Rachat de voiture ${a} : le technicien vient chez vous`, `Vendre vite sa voiture ${a}, sans bouger de chez soi`]))}
<section class="section">
    <div class="wrap narrow prose">
        <p class="eyebrow">${esc(nom)} · ${codePostal}</p>
        <h2>${loc.h2 || `Vendre sa voiture ${a}`}</h2>
        ${loc.intro || `<p>${esc(nom)} fait partie du département ${dept.de} (${dept.code}), où nous intervenons toute la semaine. ${dept.profil}</p>`}
        ${loc.quartiers ? `<p><strong>Secteurs desservis.</strong> ${loc.quartiers}</p>` : ''}
        ${loc.axes ? `<p><strong>Accès.</strong> ${loc.axes}</p>` : ''}
        <p>Votre voiture est ancienne et roule peu ? Voir <a href="/vendre-vieille-voiture">vendre une vieille voiture sans vous déplacer</a>. Pour connaître sa valeur, commencez par une <a href="/reprise">estimation gratuite</a>.</p>
        ${L.updated(PR.maj(loc.updated))}
    </div>
</section>
${loc.bloc2 ? `
<section class="section section-tint">
    <div class="wrap narrow prose">
        <h2>${loc.bloc2.h2}</h2>
        ${loc.bloc2.html}
    </div>
</section>` : ''}
${loc.bloc3 ? `
<section class="section">
    <div class="wrap narrow prose">
        <h2>${loc.bloc3.h2}</h2>
        ${loc.bloc3.html}
    </div>
</section>` : ''}
${L.steps(a)}
<section class="section section-tint">
    <div class="wrap">
        <p class="eyebrow">Autour ${deVille(nom)}</p>
        <h2>${variante(slug + 'pres', [`Rachat de voiture ${dept.dans} et à proximité`, `Nous intervenons aussi autour ${deVille(nom)}`, `Les communes voisines ${deVille(nom)}`])}</h2>
        ${near.length ? cityLinks(near) : ''}
        <p><a class="text-link" href="/${dept.slug}">Tout le département ${dept.de} ${L.ICONS.arrow}</a></p>
    </div>
</section>
${L.callback()}
${faqs.length ? L.faqSection(`Vendre sa voiture ${a} : vos questions`, faqs) : ''}
${L.finalCta(`Recevez votre estimation ${a}`)}`;
    return L.page({
        path: `/reprise-auto-${slug}`,
        title: cityTitle(nom, a, code, slug, !!(loc && loc.lede)),
        description: cityDescription(c, loc),
        modified: PR.maj(loc.updated),
        preloadImage: 'accueil',
        body,
        schemas: [crumbs.schema, service(`Rachat de voiture ${a}`, `/reprise-auto-${slug}`, { '@type': 'City', name: nom, containedInPlace: { '@type': 'AdministrativeArea', name: departement } }),
            L.webPage({ path: `/reprise-auto-${slug}`, name: `Rachat de voiture ${a}`, description: cityDescription(c, loc), modified: PR.maj(loc.updated) }), ...(faqs.length ? [L.faqSchema(faqs)] : [])]
    });
}

// Hors Île-de-France : texte local rédigé (data/local.json) ; un technicien Lunicar se déplace sur rendez-vous.
function cityFrance(c, cities, loc) {
    const { nom, slug, departement, region, codePostal } = c;
    const a = aVille(nom);
    const code = deptCode(c);
    const regionSlug = zones.REGIONS[region];
    const near = nearbyCities(c, cities, 8);
    const faqs = cityFaqs(loc, c);
    const dpt = DEPTS.ofCity(c);
    const crumbs = L.breadcrumb([{ name: 'Accueil', path: '/' }, ...(regionSlug ? [{ name: region, path: `/${regionSlug}` }] : [{ name: 'Partout en France', path: `/${zones.FRANCE_SLUG}` }]), ...(dpt ? [{ name: `${dpt.nom} (${dpt.code})`, path: `/${dpt.slug}` }] : []), { name: nom, path: `/reprise-auto-${slug}` }]);
    const body = `
${crumbs.html}
${L.hero({
        eyebrow: `Rachat de voiture · ${esc(departement)} (${code})`,
        h1: cityH1(a, slug),
        lede: PR.phrase(a),
        points: PR.POINTS,
        form: { source: `ville:${slug}`, cp: codePostal, title: `Votre estimation ${a}` },
        image: 'accueil'
    })}
${PR.bloc(esc, a, loc.lede || '', variante(slug + 'pr', [`Vendre sa voiture ${a} sans se déplacer`, `Rachat de voiture ${a} : le technicien vient chez vous`, `Vendre vite sa voiture ${a}, sans bouger de chez soi`]))}
<section class="section">
    <div class="wrap narrow prose">
        <p class="eyebrow">${esc(nom)} · ${codePostal}</p>
        <h2>${loc.h2 || `Vendre sa voiture ${a}`}</h2>
        ${loc.intro || ''}
        ${loc.quartiers ? `<p><strong>Secteurs.</strong> ${loc.quartiers}</p>` : ''}
        ${loc.axes ? `<p><strong>Accès.</strong> ${loc.axes}</p>` : ''}
        ${L.updated(PR.maj(loc.updated))}
    </div>
</section>
${loc.bloc2 ? `
<section class="section section-tint">
    <div class="wrap narrow prose">
        <h2>${loc.bloc2.h2}</h2>
        ${loc.bloc2.html}
    </div>
</section>` : ''}
${loc.bloc3 ? `
<section class="section">
    <div class="wrap narrow prose">
        <h2>${loc.bloc3.h2}</h2>
        ${loc.bloc3.html}
    </div>
</section>` : ''}
${F.bloc(`/reprise-auto-${slug}`)}
${L.steps(a, false, true)}
<section class="section section-tint">
    <div class="wrap">
        <p class="eyebrow">${esc(region)}</p>
        <h2>${variante(slug + 'pres', [`Rachat de voiture près ${deVille(nom)}`, `Nous intervenons aussi autour ${deVille(nom)}`, `Les communes voisines ${deVille(nom)}`])}</h2>
        ${near.length ? cityLinks(near) : ''}
        <p>${dpt ? `<a class="text-link" href="/${dpt.slug}">Tout le département ${esc(dpt.de)} ${L.ICONS.arrow}</a> &nbsp; ` : ''}${regionSlug ? `<a class="text-link" href="/${regionSlug}">Toute la région ${esc(region)} ${L.ICONS.arrow}</a> &nbsp; ` : ''}<a class="text-link" href="/${zones.FRANCE_SLUG}">Partout en France ${L.ICONS.arrow}</a></p>
    </div>
</section>
${L.callback()}
${faqs.length ? L.faqSection(`Vendre sa voiture ${a} : vos questions`, faqs) : ''}
${L.finalCta(`Recevez votre estimation ${a}`)}`;
    return L.page({
        path: `/reprise-auto-${slug}`,
        title: cityTitle(nom, a, code, slug, !!(loc && loc.lede)),
        description: cityDescription(c, loc),
        modified: PR.maj(loc.updated),
        body,
        schemas: [crumbs.schema, service(`Rachat de voiture ${a}`, `/reprise-auto-${slug}`, { '@type': 'City', name: nom, containedInPlace: { '@type': 'AdministrativeArea', name: region } }),
            L.webPage({ path: `/reprise-auto-${slug}`, name: `Rachat de voiture ${a}`, description: cityDescription(c, loc), modified: PR.maj(loc.updated) }), ...(faqs.length ? [L.faqSchema(faqs)] : [])]
    });
}

// Région hors Île-de-France : texte rédigé + toutes les communes de la base.
// Villes d'une région groupées par département, avec le lien vers la page département quand elle existe.
function regionByDept(kept) {
    const groups = new Map();
    kept.forEach(c => { const k = c.departement; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(c); });
    return [...groups.entries()].sort((x, y) => x[0].localeCompare(y[0], 'fr')).map(([name, list]) => {
        const d = DEPTS.ofCity(list[0]);
        const head = d ? `<a href="/${d.slug}">${esc(name)} (${d.code})</a>` : `${esc(name)}`;
        return `<h3>${head}</h3>${cityLinks(list, null)}`;
    }).join('\n');
}

// ---------- Départements hors Île-de-France (lib/departements.js) ----------

function departement(d, cities) {
    const list = cities.filter(c => c.dep === d.code && zones.isKeptCity(c)).sort((x, y) => x.nom.localeCompare(y.nom, 'fr'));
    const region = list[0] ? list[0].region : d.region;
    const regionSlug = zones.REGIONS[region];
    const others = DEPTS.LIST.filter(x => x.code !== d.code && x.region === region);
    const faqs = d.faq || [];
    const modified = PR.maj(d.updated);
    const crumbs = L.breadcrumb([{ name: 'Accueil', path: '/' }, ...(regionSlug ? [{ name: region, path: `/${regionSlug}` }] : []), { name: `${d.nom} (${d.code})`, path: `/${d.slug}` }]);
    const body = `
${crumbs.html}
${L.hero({
        eyebrow: `Rachat de voiture · ${esc(d.nom)} (${d.code})`,
        h1: `Rachat de voiture <em>${esc(d.dans)}</em>`,
        lede: PR.phrase(esc(d.dans)),
        points: PR.POINTS,
        form: { source: d.slug, title: `Votre estimation ${esc(d.dans)}` },
        image: 'accueil'
    })}
${PR.bloc(esc, esc(d.dans), '', `Vendre sa voiture ${esc(d.dans)} sans se déplacer, jusque dans le plus petit village`)}
<section class="section">
    <div class="wrap narrow prose">
        <p class="eyebrow">${esc(d.nom)} · ${d.code}</p>
        <h2>${d.h2}</h2>
        ${d.intro}
        ${L.updated(modified)}
    </div>
</section>
<section class="section section-tint">
    <div class="wrap">
        <p class="eyebrow">${list.length} villes</p>
        <h2>Rachat de voiture dans les villes ${esc(d.de)}</h2>
        ${prioCities(cities, v => v.dep === d.code, 20).length ? `<h3 class="sub">Nous rachetons aussi à</h3>${cityLinks(prioCities(cities, v => v.dep === d.code, 20))}<h3 class="sub">Toutes les villes ${esc(d.de)}</h3>` : ''}
        ${cityLinks(list)}
        ${others.length ? `<p class="eyebrow">Départements voisins</p><ul class="pill-links">${others.map(x => `<li><a href="/${x.slug}">${esc(x.nom)} (${x.code})</a></li>`).join('')}</ul>` : ''}
        <p>${regionSlug ? `<a class="text-link" href="/${regionSlug}">Toute la région ${esc(region)} ${L.ICONS.arrow}</a>` : ''}</p>
    </div>
</section>
${L.steps(esc(d.dans), false, true)}
${L.callback()}
${faqs.length ? L.faqSection(`Vendre sa voiture ${esc(d.dans)} : vos questions`, faqs) : ''}
${L.finalCta(`Recevez votre estimation ${esc(d.dans)}`)}`;
    // Titre distinct de celui d'une ville homonyme (Mayenne, Vienne…) : forme « dans le département ».
    const title = `Rachat voiture ${d.nom} (${d.code}) : chez vous dès 24 h | LUNICAR`;
    return L.page({
        path: `/${d.slug}`,
        title: title.length <= 62 ? title : `Rachat voiture ${d.nom} (${d.code}), dès 24 h | LUNICAR`,
        description: d.description,
        modified,
        body,
        schemas: [crumbs.schema, service(`Rachat de voiture ${d.dans}`, `/${d.slug}`, { '@type': 'AdministrativeArea', name: d.nom }),
            L.webPage({ path: `/${d.slug}`, name: `Rachat de voiture ${d.dans} (${d.code})`, description: d.description, modified }), ...(faqs.length ? [L.faqSchema(faqs)] : [])]
    });
}

function region(p, cities) {
    const all = cities.filter(c => c.region === p.region).sort((x, y) => x.nom.localeCompare(y.nom, 'fr'));
    const kept = all.filter(zones.isKeptCity);
    const crumbs = L.breadcrumb([{ name: 'Accueil', path: '/' }, { name: 'Partout en France', path: `/${zones.FRANCE_SLUG}` }, { name: p.region, path: `/${p.slug}` }]);
    const modified = PR.maj(p.updated);
    const faq = [...(p.faq || []), FAQ_PROMESSES];
    const body = `
${crumbs.html}
${L.hero({ eyebrow: `Rachat de voiture · ${esc(p.region)}`, h1: p.h1, lede: PR.phrase(`en ${esc(p.region)}`), points: PR.POINTS, form: { source: p.slug, title: `Votre estimation en ${esc(p.region)}` }, image: p.image || 'ile-de-france' })}
${PR.bloc(esc, `en ${esc(p.region)}`, p.lede, `Vendre sa voiture en ${esc(p.region)} sans se déplacer, jusque dans le plus petit village`)}
${L.reponseDirecte(p.reponse, modified)}
${L.prose(p.sections)}
${F.bloc(`/${p.slug}`)}
<section class="section section-tint">
    <div class="wrap">
        <p class="eyebrow">${kept.length} villes</p>
        <h2>Rachat de voiture dans les villes de la région, par département</h2>
        ${regionByDept(kept)}
    </div>
</section>
${prioSection(prioCities(cities, v => kept.some(c => c.slug === v.slug), 24), 'Nous rachetons aussi', 'Nous rachetons aussi votre voiture dans ces villes de la région', '')}
${L.carTypes(`Les voitures que nous étudions en ${esc(p.region)}`)}
${L.steps(null, false, true)}
<section class="section">
    <div class="wrap">
        <p class="eyebrow">Autres régions</p>
        <h2>Partout en France</h2>
        <ul class="pill-links">${Object.entries(zones.REGIONS).filter(([, sl]) => sl !== p.slug).map(([name, sl]) => `<li><a href="/${sl}">${esc(name)}</a></li>`).join('')}<li><a href="/${idf.HUB_SLUG}">Île-de-France</a></li></ul>
    </div>
</section>
${L.callback()}
${L.faqSection(p.faqTitle, faq)}
${L.sources(p.sources)}
${L.finalCta(`Votre voiture est en ${esc(p.region)} ? Faites-la estimer.`)}`;
    return L.page({
        path: `/${p.slug}`, title: (`Rachat voiture ${p.region} : chez vous dès 24 h | LUNICAR`.length <= 62 ? `Rachat voiture ${p.region} : chez vous dès 24 h | LUNICAR` : `Rachat voiture ${p.region}, sans vous déplacer | LUNICAR`), description: p.description, modified, body,
        schemas: [crumbs.schema, service(`Rachat de voiture en ${p.region}`, `/${p.slug}`, { '@type': 'AdministrativeArea', name: p.region }),
            L.webPage({ path: `/${p.slug}`, name: p.title, description: p.description, modified }), L.faqSchema(faq)]
    });
}

// ---------- Île-de-France : région, départements, situations ----------

function hub(cities) {
    const kept = keptIdf(cities);
    const byDept = [idf.PARIS, ...idf.DEPARTMENTS].map(d => ({ d, list: cities.filter(c => idf.isIdf(c) && c.departement === d.departement).sort((x, y) => x.nom.localeCompare(y.nom, 'fr')) }));
    const faqs = [
        { question: 'Dans quels départements d\'Île-de-France intervenez-vous ?', answer: 'Dans les huit : Paris (75), Hauts-de-Seine (92), Seine-Saint-Denis (93), Val-de-Marne (94), Val-d\'Oise (95), Essonne (91), Yvelines (78) et Seine-et-Marne (77).' },
        { question: 'Le rendez-vous est-il facturé ?', answer: 'Non. Le rendez-vous à votre adresse et l\'enlèvement du véhicule sont à notre charge dans toute l\'Île-de-France.' },
        { question: 'Étudiez-vous les voitures diesel ou mal classées Crit\'Air ?', answer: 'Oui. Une vignette Crit\'Air défavorable n\'empêche pas la vente à un professionnel : les diesels et les essences anciens sont étudiés, quel que soit leur classement.' },
        { question: 'Étudiez-vous aussi les voitures récentes ?', answer: 'Oui. Toute voiture peut être étudiée, des modèles de moins de trois ans encore sous garantie aux véhicules en panne ; pour une panne ou des dommages importants, une offre n\'est pas toujours possible.' },
        { question: 'En combien de temps la vente est-elle conclue ?', answer: 'Un conseiller vous rappelle rapidement avec une fourchette indicative. Si elle vous convient, le rendez-vous avec un technicien Lunicar est fixé selon vos disponibilités, et la vente peut se conclure lors de ce rendez-vous, après présentation du prix définitif.' },
        { question: 'Comment suis-je payé ?', answer: 'Par virement instantané à la conclusion de la vente, sous réserve des conditions de la banque.' },
        FAQ_PROMESSES
    ];
    const crumbs = L.breadcrumb([{ name: 'Accueil', path: '/' }, { name: 'Île-de-France', path: `/${idf.HUB_SLUG}` }]);
    const body = `
${crumbs.html}
${L.hero({
        eyebrow: 'Paris · 92 · 93 · 94 · 95 · 91 · 78 · 77',
        h1: 'Rachat de voiture <em>en Île-de-France</em>',
        lede: PR.phrase('en Île-de-France'),
        points: PR.POINTS,
        form: { source: 'idf', title: 'Votre estimation en Île-de-France' },
        image: 'ile-de-france'
    })}
${L.reponseDirecte(PR.reponse('en Île-de-France') + ' À Paris comme dans les sept autres départements, y compris en parking souterrain ; une vignette Crit\'Air défavorable n\'empêche pas la vente.', HUB_UPDATED)}
${PR.bloc(esc, 'en Île-de-France', '', 'Vendre sa voiture en Île-de-France sans se déplacer')}
<section class="section">
    <div class="wrap narrow prose">
        <p class="eyebrow">En région parisienne</p>
        <h2>Vendre sa voiture en Île-de-France : ce qui change par rapport à ailleurs</h2>
        <p>La région concentre des contraintes qu'on ne rencontre pas au même degré dans le reste du pays. Le stationnement est rare et souvent payant, donc une voiture qui ne sert plus coûte chaque mois. Beaucoup de véhicules dorment en parking souterrain, d'où il faut les sortir pour un contrôle technique ou une visite. Et les trajets pour rencontrer un acheteur se comptent en heures de bouchons.</p>
        <p>Résultat : en Île-de-France plus qu'ailleurs, on garde trop longtemps un véhicule dont on ne veut plus. Nous prenons le problème à l'envers : un technicien Lunicar vient jusqu'au véhicule, où qu'il soit dans la région, qu'il roule ou non.</p>
        <p>Les vignettes Crit'Air pèsent aussi sur la valeur des diesels et des essences anciens dans la métropole, et les règles de circulation ont beaucoup évolué. Si votre voiture est concernée, mieux vaut connaître son prix maintenant : nous l'étudions quel que soit son classement. Voir notre guide <a href="/article/vendre-voiture-crit-air-ile-de-france">vendre une voiture Crit'Air en Île-de-France</a>.</p>
    </div>
</section>
<section class="section section-tint">
    <div class="wrap">
        <p class="eyebrow">Huit départements</p>
        <h2>Rachat de voiture par département</h2>
        ${deptLinks()}
        ${prioCities(cities, v => IDF_DEPS.includes(v.dep), 40).length ? `<h3 class="sub">Nous rachetons aussi à</h3>${cityLinks(prioCities(cities, v => IDF_DEPS.includes(v.dep), 40))}` : ''}
        <h3 class="sub">Principales villes</h3>
        ${cityLinks(kept)}
    </div>
</section>
${L.carTypes('Les voitures que nous étudions en Île-de-France')}
${L.steps('en Île-de-France')}
${L.comparison()}
<section class="section">
    <div class="wrap">
        <p class="eyebrow">${cities.filter(idf.isIdf).length} communes</p>
        <h2>Toutes les communes desservies</h2>
        <p class="lede">Nous intervenons dans toutes les communes ci-dessous, et dans toutes les autres communes de la région.</p>
        ${byDept.map(({ d, list }) => `<h3 class="sub"><a href="/${d.slug}">${esc(d.departement)} (${d.code})</a></h3><p class="commune-list">${list.map(c => zones.isKeptCity(c) ? `<a href="/reprise-auto-${c.slug}">${esc(c.nom)}</a>` : esc(c.nom)).join(' · ')}</p>`).join('')}
    </div>
</section>
${L.documents()}
${F.bloc(`/${idf.HUB_SLUG}`)}
${F.articlesLies(`/${idf.HUB_SLUG}`)}
${L.callback()}
${L.faqSection('Rachat de voiture en Île-de-France : vos questions', faqs)}
${L.finalCta('Votre voiture est en Île-de-France ? Faites-la estimer.')}`;
    return L.page({
        path: `/${idf.HUB_SLUG}`,
        title: 'Rachat voiture Île-de-France : chez vous dès 24 h | LUNICAR',
        description: 'Rachat de voiture en Île-de-France (75 à 95) sans vous déplacer : technicien chez vous dès 24 h, offre ferme, virement instantané.',
        modified: HUB_UPDATED,
        body,
        schemas: [crumbs.schema, service('Rachat de voiture en Île-de-France', `/${idf.HUB_SLUG}`, { '@type': 'AdministrativeArea', name: 'Île-de-France' }), L.ORGANIZATION, L.faqSchema(faqs)]
    });
}

function department(d, cities) {
    const list = cities.filter(c => c.departement === d.departement && idf.isIdf(c)).sort((x, y) => x.nom.localeCompare(y.nom, 'fr'));
    const kept = list.filter(zones.isKeptCity);
    const voisins = d.voisins.map(idf.deptByCode).filter(Boolean);
    const faqs = [
        { question: `Dans quelles communes ${d.de} intervenez-vous ?`, answer: `Dans tout le département, ${deVille(d.prefecture)} aux communes les plus éloignées${list.length ? `, notamment ${list.slice(0, 6).map(c => c.nom).join(', ')}` : ''}. Le rendez-vous a lieu à votre adresse.` },
        { question: `Le rendez-vous ${d.dans} est-il payant ?`, answer: 'Non. Le rendez-vous à votre adresse et l\'enlèvement du véhicule sont à notre charge.' },
        { question: 'Quelles voitures étudiez-vous ?', answer: 'Toutes les marques : voitures récentes, occasions courantes, électriques et hybrides, utilitaires, fort kilométrage, sans contrôle technique.' },
        { question: `Faut-il se rendre à la préfecture ${deVille(d.prefecture)} pour la cession ?`, answer: 'Non. Les démarches d\'immatriculation ne se font plus au guichet depuis 2017 mais en ligne, sur le site de l\'ANTS. Nous préparons avec vous le certificat de cession et la déclaration de cession lors du rendez-vous.' },
        { question: 'Sous quel délai pouvez-vous venir ?', answer: 'Un conseiller vous rappelle rapidement avec une fourchette indicative. Si elle vous convient, le rendez-vous avec un technicien Lunicar est fixé selon vos disponibilités.' },
        { question: 'Comment suis-je payé ?', answer: 'Par virement instantané à la conclusion de la vente, sous réserve des conditions de la banque. Nous ne réglons ni en espèces ni par chèque.' }
    ];
    const crumbs = L.breadcrumb([{ name: 'Accueil', path: '/' }, { name: 'Île-de-France', path: `/${idf.HUB_SLUG}` }, { name: `${d.departement} (${d.code})`, path: `/${d.slug}` }]);
    const body = `
${crumbs.html}
${L.hero({
        eyebrow: `Département ${d.code} · Île-de-France`,
        h1: d.h1 || `Rachat de voiture <em>${d.dans} (${d.code})</em>`,
        lede: PR.phrase(d.dans),
        points: PR.POINTS,
        form: { source: `dept:${d.code}`, title: `Votre estimation dans le ${d.code}` },
        image: 'ile-de-france'
    })}
${PR.bloc(esc, d.dans, `Nous intervenons ${deVille(d.prefecture)} à ${d.sousPrefectures.join(', ')} et dans toutes les communes du département.`, `Vendre sa voiture ${d.dans} sans se déplacer`)}
<section class="section">
    <div class="wrap narrow prose">
        <p class="eyebrow">${d.departement}</p>
        <h2>Vendre sa voiture ${d.dans}</h2>
        <p>${d.profil}</p>
        <p>Nos techniciens circulent dans le département par ses grands axes (${d.axes}) et le rendez-vous est fixé là où se trouve le véhicule : à domicile, sur un parking d'entreprise, dans une résidence ou chez un garagiste. Le véhicule n'a pas besoin de rouler.</p>
        <p>Côté administratif, rien ne se fait plus au guichet de la préfecture ${deVille(d.prefecture)} ni des sous-préfectures (${d.sousPrefectures.join(', ')}) : la déclaration de cession s'enregistre en ligne sur le site de l'ANTS. Nous la préparons avec vous si la vente est conclue.</p>
        ${d.local || ''}
        ${L.updated(PR.maj(d.updated))}
    </div>
</section>
<section class="section section-tint">
    <div class="wrap">
        <p class="eyebrow">${list.length} communes</p>
        <h2>Rachat de voiture dans les communes du ${d.code}</h2>
        ${prioCities(cities, v => v.dep === d.code, 20).length ? `<h3 class="sub">Nous rachetons aussi à</h3>${cityLinks(prioCities(cities, v => v.dep === d.code, 20))}<h3 class="sub">Toutes les villes du ${d.code}</h3>` : ''}
        ${kept.length ? cityLinks(kept) : ''}
        <p class="commune-list">${list.filter(c => !zones.isKeptCity(c)).map(c => `${esc(c.nom)} <span>${c.codePostal}</span>`).join(' · ')}</p>
    </div>
</section>
${L.carTypes(`Les voitures que nous étudions ${d.dans}`)}
${L.steps(d.dans)}
${L.comparison()}
<section class="section section-tint">
    <div class="wrap">
        <p class="eyebrow">Départements voisins</p>
        <h2>Autour ${d.de}</h2>
        <ul class="pill-links">${voisins.map(v => `<li><a href="/${v.slug}">${esc(v.departement)} <span>${v.code}</span></a></li>`).join('')}<li><a href="/${idf.HUB_SLUG}">Toute l'Île-de-France</a></li></ul>
    </div>
</section>
${L.callback()}
${L.faqSection(`Rachat de voiture dans le ${d.code} : vos questions`, faqs)}
${L.finalCta(`Votre voiture est dans le ${d.code} ? Faites-la estimer.`)}`;
    const title = `Rachat voiture ${d.departement} (${d.code}) : chez vous dès 24 h | LUNICAR`;
    return L.page({
        path: `/${d.slug}`,
        title: title.length <= 62 ? title : `Rachat voiture ${d.departement} (${d.code}), dès 24 h | LUNICAR`,
        description: d.description || `Rachat de voiture ${d.dans} (${d.code}) sans vous déplacer : ${d.prefecture} et tout le département. Technicien chez vous dès 24 h, offre ferme, virement instantané.`.slice(0, 160),
        modified: PR.maj(d.updated),
        preloadImage: 'ile-de-france',
        body,
        schemas: [crumbs.schema, service(`Rachat de voiture ${d.dans}`, `/${d.slug}`, { '@type': 'AdministrativeArea', name: d.departement }),
            L.webPage({ path: `/${d.slug}`, name: `Rachat de voiture ${d.dans} (${d.code})`, description: d.description || '', modified: PR.maj(d.updated) }), L.faqSchema(faqs)]
    });
}

function situation(s) {
    const crumbs = L.breadcrumb([{ name: 'Accueil', path: '/' }, { name: 'Île-de-France', path: `/${idf.HUB_SLUG}` }, { name: s.nav, path: `/${s.slug}` }]);
    const others = idf.SITUATIONS.filter(o => o.slug !== s.slug);
    const body = `
${crumbs.html}
${L.hero({
        eyebrow: `${s.nav} · Paris et Île-de-France`,
        h1: s.h1,
        lede: s.lede,
        points: s.points,
        form: { source: `situation:${s.slug}`, etat: s.etat },
        image: s.image
    })}
<div class="wrap narrow">${L.updated(s.updated || TEMPLATE_DATE)}</div>
${L.prose(s.sections)}
${L.steps('à Paris et en Île-de-France')}
<section class="section section-tint">
    <div class="wrap">
        <p class="eyebrow">Zone d'intervention</p>
        <h2>Nous intervenons dans toute l'Île-de-France</h2>
        ${deptLinks()}
        <h3 class="sub">Autres situations</h3>
        <ul class="pill-links">${others.map(o => `<li><a href="/${o.slug}">${o.nav}</a></li>`).join('')}<li><a href="/reprise-voiture-occasion">Toutes les voitures</a></li></ul>
    </div>
</section>
${L.documents()}
${F.bloc(`/${s.slug}`)}
${F.articlesLies(`/${s.slug}`)}
${presDeChezVous(s.slug)}
${L.callback()}
${L.faqSection(s.faqTitle, s.faq)}
${L.finalCta('Faites étudier votre véhicule, en l\'état')}`;
    return L.page({
        path: `/${s.slug}`,
        title: s.title,
        description: s.description,
        modified: s.updated || TEMPLATE_DATE,
        body,
        schemas: [
            crumbs.schema,
            service(s.h1.replace(/<[^>]+>/g, ''), `/${s.slug}`, { '@type': 'AdministrativeArea', name: 'Île-de-France' }),
            L.webPage({ path: `/${s.slug}`, name: s.title, description: s.description, modified: s.updated || TEMPLATE_DATE }),
            L.faqSchema(s.faq)
        ]
    });
}

// ---------- Guides rédigés (data/guides.json) : marques, situations, comparatif ----------

function guide(g, guides, models = []) {
    const isBrand = !!g.brand;
    const parent = isBrand ? { name: 'Toutes les voitures', path: '/reprise-voiture-occasion' } : null;
    const crumbItems = [{ name: 'Accueil', path: '/' }, ...(parent && g.slug !== parent.path.slice(1) ? [parent] : []), { name: g.nav, path: `/${g.slug}` }];
    const crumbs = L.breadcrumb(crumbItems);
    const related = isBrand
        ? guides.filter(o => o.brand && o.slug !== g.slug)
        : guides.filter(o => !o.brand && o.slug !== g.slug);
    const modified = g.updated || TEMPLATE_DATE;
    // Fiches modèle : en tête des pages marques (Google et les visiteurs y cherchent d'abord leur modèle), en bas ailleurs.
    const ms = g.slug === 'reprise-voiture-occasion' ? models : models.filter(m => m.brandSlug === g.slug);
    const modelsBlock = ms.length ? `<section class="section"><div class="wrap"><p class="eyebrow">Par modèle</p><h2>${isBrand ? `Reprise ${esc(g.brand)} : choisissez votre modèle` : 'Vendre sa voiture, modèle par modèle'}</h2><ul class="pill-links">${ms.map(m => `<li><a href="/${m.slug}">${isBrand ? `Reprise ${esc(m.nav)}` : esc(m.nav)}</a></li>`).join('')}</ul></div></section>` : '';
    const body = `
${crumbs.html}
${L.hero({ eyebrow: isBrand ? `Rachat ${esc(g.brand)} · partout en France` : `${esc(g.nav)} · partout en France`, h1: g.h1, lede: g.lede, points: g.points, form: { source: `guide:${g.slug}`, etat: g.etat || [] }, image: g.image || 'accueil' })}
${g.slug === 'rachat-voiture-rapide' ? PR.bloc(esc, 'partout en France', '', 'Comment vendre sa voiture rapidement sans se déplacer ?') : ''}
${L.reponseDirecte(g.reponse, modified)}
${V.bloc(`/${g.slug}`)}
${isBrand ? modelsBlock : ''}
${L.prose(g.sections)}
${g.slug === 'reprise-voiture-occasion' ? L.carTypes('Par type de véhicule') : ''}
${isBrand ? '' : modelsBlock}
${L.steps(null, false, true)}
<section class="section section-tint">
    <div class="wrap">
        <p class="eyebrow">À voir aussi</p>
        <h2>${isBrand ? 'Les autres marques' : 'Autres guides'}</h2>
        <ul class="pill-links">${related.map(o => `<li><a href="/${o.slug}">${esc(o.brand || o.nav)}</a></li>`).join('')}${isBrand ? '<li><a href="/reprise-voiture-occasion">Toutes les marques</a></li>' : ''}</ul>
        <h3 class="sub">Partout en France</h3>
        <ul class="pill-links">${Object.entries(zones.REGIONS).map(([name, slug]) => `<li><a href="/${slug}">${esc(name)}</a></li>`).join('')}<li><a href="/${idf.HUB_SLUG}">Île-de-France</a></li></ul>
    </div>
</section>
${F.bloc(`/${g.slug}`)}
${F.articlesLies(`/${g.slug}`)}
${presDeChezVous(g.slug)}
${L.callback()}
${L.faqSection(g.faqTitle, g.faq)}
${L.sources(g.sources)}
${L.finalCta('Recevez votre estimation')}`;
    return L.page({
        path: `/${g.slug}`, title: g.title, description: g.description, modified, body,
        schemas: [
            crumbs.schema,
            service(g.h1.replace(/<[^>]+>/g, ''), `/${g.slug}`, { '@type': 'Country', name: 'France' }),
            L.webPage({ path: `/${g.slug}`, name: g.title, description: g.description, modified }),
            L.faqSchema(g.faq)
        ]
    });
}

// ---------- Pages modèles (data/models.json) : un modèle = une page rédigée, propre au modèle ----------

function model(m, models, guides) {
    const brandGuide = guides.find(g => g.slug === m.brandSlug);
    const crumbs = L.breadcrumb([{ name: 'Accueil', path: '/' }, { name: 'Toutes les voitures', path: '/reprise-voiture-occasion' },
        ...(brandGuide ? [{ name: m.brand, path: `/${m.brandSlug}` }] : []), { name: m.nav, path: `/${m.slug}` }]);
    const modified = m.updated || '2026-10-18';
    const list = items => `<ul class="ticks">${(items || []).map(t => `<li>${esc(t)}</li>`).join('')}</ul>`;
    const sameBrand = models.filter(o => o.brandSlug === m.brandSlug && o.slug !== m.slug);
    const others = models.filter(o => o.brandSlug !== m.brandSlug);
    // « Que vaut ma X ? » : jamais de prix ni de cote, la réponse renvoie vers l'estimation de la voiture elle-même.
    const valeur = m.valeur ? [{ h2: `Que vaut ${m.masculin || /^[aeiouyéè]/i.test(m.nav) ? 'mon' : 'ma'} ${esc(m.nav)} ?`, html: `<p>${esc(m.valeur.intro)}</p>
<h3>Ce qui fait la valeur d'${m.masculin ? 'un' : 'une'} ${esc(m.nav)}</h3>${list(m.valeur.facteurs)}
<p>Voir aussi <a href="/fourchette-et-prix-definitif">comment LUNICAR passe de la fourchette indicative au prix définitif</a> et <a href="/vendre-voiture-en-l-etat">vendre sa voiture en l'état</a>.</p>` }] : [];
    const sections = [
        ...valeur,
        { h2: `La ${esc(m.nav)} en bref`, html: `<p>La ${esc(m.nav)} a été produite de ${esc(m.annees)}. Voici ses principales générations et ce qui les distingue.</p>
<ul class="ticks">${(m.generations || []).map(g => `<li><strong>${esc(g.nom)}</strong> (${esc(g.annees)}) : ${esc(g.notes)}</li>`).join('')}</ul>` },
        { h2: `Motorisations, courroie ou chaîne de distribution`, html: `<p>Le type de distribution et son entretien comptent beaucoup dans la valeur d'une ${esc(m.nav)} d'occasion. Les intervalles indiqués sont des repères : seul le carnet d'entretien de votre voiture fait foi.</p>
<div class="table-scroll"><table class="compare">
<thead><tr><th scope="col">Motorisation</th><th scope="col">Carburant</th><th scope="col">Distribution</th><th scope="col">Entretien</th><th scope="col">Points d'attention</th></tr></thead>
<tbody>${(m.motorisations || []).map(x => `<tr><th scope="row">${esc(x.nom)}</th><td>${esc(x.carburant)}</td><td>${esc(x.distribution)}</td><td>${esc(x.entretien)}</td><td>${esc(x.points)}</td></tr>`).join('')}</tbody>
</table></div>` },
        { h2: `Avantages et inconvénients de la ${esc(m.nav)}`, html: `<h3>Ses points forts</h3>${list(m.avantages)}<h3>Ses points faibles</h3>${list(m.inconvenients)}` },
        { h2: `Les problèmes connus sur la ${esc(m.nav)}`, html: `<ul class="ticks">${(m.problemes || []).map(p => `<li><strong>${esc(p.titre)}</strong> : ${esc(p.detail)}</li>`).join('')}</ul>
<p>Un problème connu n'empêche pas d'étudier la vente : décrivez simplement la voiture telle qu'elle est, l'estimation en tient compte et vous n'avez rien à réparer avant.</p>` },
        { h2: `Un modèle ancien ? En bon état, ça change tout`, html: `<p>${esc(m.age)}</p>
<h3>Ce qui soutient la valeur d'une ${esc(m.nav)}</h3>${list(m.valeurPlus)}
<h3>Ce qui la fait baisser</h3>${list(m.valeurMoins)}` },
        { h2: `Ce que nous vérifions au rendez-vous`, html: `${list(m.controles)}<p>Un technicien Lunicar fait la vérification chez vous, sans démontage. Si la voiture correspond à sa description, nous respectons le positionnement annoncé ; le prix définitif vous est présenté à l'issue de la vérification.</p>` },
        { h2: `Préparer la vente de votre ${esc(m.nav)}`, html: `${list(m.preparation)}<p>Voir aussi <a href="/article/preparer-voiture-immobilisee-avant-vente">préparer une voiture restée longtemps immobile</a> et <a href="/article/documents-necessaires-vente-voiture">les documents nécessaires pour vendre sa voiture</a>.</p>` },
        { h2: `Faire estimer et vendre votre ${esc(m.nav)}, sans obligation d'achat`, html: `<p>Décrivez votre ${esc(m.nav)} en deux minutes, avec la plaque si vous l'avez. Un conseiller vous rappelle rapidement avec une fourchette de prix indicative, gratuite et sans engagement. Vous n'avez aucun autre véhicule à acheter : nous étudions le rachat de votre voiture seule. Si la fourchette vous convient, un technicien Lunicar vient la vérifier chez vous, à <a href="/reprise-auto-paris">Paris</a>, dans les <a href="/rachat-voiture-hauts-de-seine-92">Hauts-de-Seine</a>, les <a href="/rachat-voiture-yvelines-78">Yvelines</a> ou ailleurs en France ; si vous acceptez le prix définitif, le paiement se fait par virement instantané. Le contrôle technique n'est pas exigé.</p>
<p>Votre voiture a plus de quinze ans ? Voir <a href="/vendre-vieille-voiture">vendre une vieille voiture sans vous déplacer</a> et <a href="/article/combien-vaut-une-voiture-ancienne">combien vaut une voiture ancienne</a>.</p>` }
    ];
    const body = `
${crumbs.html}
${L.hero({
        eyebrow: `${esc(m.nav)} · estimation gratuite`,
        h1: m.h1,
        lede: m.lede,
        points: ['Estimation gratuite, sans engagement', 'Aucune obligation d\'achat', 'Un technicien vient chez vous', 'Virement instantané à la vente'],
        form: { source: `modele:${m.slug}`, vehicule: `${m.brand} ${m.model}`, title: `Faites estimer votre ${esc(m.nav)}` },
        image: 'accueil'
    })}
<div class="wrap narrow">${L.updated(modified)}</div>
${L.prose(sections)}
${L.steps(null, false, true)}
<section class="section section-tint">
    <div class="wrap">
        <p class="eyebrow">Par modèle</p>
        <h2>${sameBrand.length ? `Les autres ${esc(m.brand)}` : 'Autres modèles'}</h2>
        <ul class="pill-links">${sameBrand.map(o => `<li><a href="/${o.slug}">${esc(o.nav)}</a></li>`).join('')}${brandGuide ? `<li><a href="/${brandGuide.slug}">Toutes les ${esc(m.brand)}</a></li>` : ''}</ul>
        ${others.length ? `<h3 class="sub">Autres modèles</h3><ul class="pill-links">${others.map(o => `<li><a href="/${o.slug}">${esc(o.nav)}</a></li>`).join('')}</ul>` : ''}
    </div>
</section>
${presDeChezVous('modele-' + m.slug)}
${L.callback()}
${L.faqSection(`Vendre sa ${esc(m.nav)} : vos questions`, m.faq)}
${L.sources(m.sources)}
${L.finalCta(`Faites estimer votre ${esc(m.nav)}`)}`;
    return L.page({
        path: `/${m.slug}`, title: m.title, description: m.description, modified, preloadImage: 'accueil', body,
        schemas: [crumbs.schema,
            service(`Rachat de ${m.nav}`, `/${m.slug}`, { '@type': 'Country', name: 'France' }),
            L.webPage({ path: `/${m.slug}`, name: m.title, description: m.description, modified }),
            L.faqSchema(m.faq)]
    });
}

// Page nationale et page « Qui sommes-nous » : même mécanique, sans formulaire de marque.
function standalone(p, opts = {}) {
    const crumbs = L.breadcrumb([{ name: 'Accueil', path: '/' }, { name: p.nav, path: `/${p.slug}` }]);
    const modified = PR.maj(p.updated);
    const body = `
${crumbs.html}
${L.hero({ eyebrow: opts.eyebrow || p.nav, h1: p.h1, lede: p.lede, points: p.points, form: { source: p.slug, title: opts.formTitle }, image: p.image || 'signature' })}
<div class="wrap narrow">${L.updated(modified)}</div>
${L.prose(p.sections)}
${opts.after || ''}
${F.bloc(`/${p.slug}`)}
${F.articlesLies(`/${p.slug}`)}
${L.faqSection(p.faqTitle, p.faq)}
${L.sources(p.sources)}
${L.finalCta('Recevez votre estimation')}`;
    return L.page({
        path: `/${p.slug}`, title: p.title, description: p.description, modified, body,
        schemas: [crumbs.schema, opts.type === 'about'
            ? { '@context': 'https://schema.org', '@type': 'AboutPage', url: `${SITE.baseUrl}/${p.slug}`, name: p.title, dateModified: modified, mainEntity: { '@id': `${SITE.baseUrl}/#organisation` } }
            : L.webPage({ path: `/${p.slug}`, name: p.title, description: p.description, modified }),
        L.ORGANIZATION, L.faqSchema(p.faq)]
    });
}

function france(p, cities) {
    const groups = Object.entries(zones.REGIONS).map(([name, slug]) => ({
        name, slug,
        // Les 12 premières villes de la région (ordre de zones.FRANCE_CITIES : grandes villes d'abord) ; la page région liste tout.
        list: zones.FRANCE_CITIES.map(sl => cities.find(c => c.slug === sl)).filter(c => c && c.region === name).slice(0, 12)
    }));
    return standalone(p, {
        eyebrow: 'Partout en France',
        formTitle: 'Votre estimation',
        after: `${PR.bloc(esc, 'partout en France', '', 'Vendre sa voiture sans se déplacer, partout en France')}
<section class="section section-tint"><div class="wrap"><p class="eyebrow">Régions et villes</p><h2>Rachat de voiture par région</h2>
${groups.map(g => `<h3 class="sub"><a href="/${g.slug}">${esc(g.name)}</a></h3>${g.list.length ? cityLinks(g.list) : ''}<p class="sub"><a class="text-link" href="/${g.slug}">Toutes les communes couvertes en ${esc(g.name)} ${L.ICONS.arrow}</a></p>`).join('')}
<h3 class="sub"><a href="/${idf.HUB_SLUG}">Île-de-France</a></h3>${cityLinks(keptIdf(cities).slice(0, 16))}</div></section>
${L.carTypes()}`
    });
}

function aPropos(p) {
    return standalone(p, { eyebrow: 'Qui sommes-nous', type: 'about', after: `${L.steps(null, true)}` });
}

// ---------- Conseils (articles) ----------

// ---------- Auteurs (data/auteurs.json) ----------
let AUTEURS = [];
try { AUTEURS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'auteurs.json'), 'utf-8')); } catch (e) { AUTEURS = []; }
const auteurDe = nom => AUTEURS.find(x => x.nom === nom) || null;
const absUrl = u => (/^https?:\/\//.test(u) ? u : SITE.baseUrl + u);

// Bloc « saisissez votre plaque » inséré au milieu de chaque article : envoie vers /reprise?immat=…
// (le formulaire complet reprend la plaque, cf. public/js/app.js).
function plateCta(slug) {
    const id = `plaque-${String(slug || 'article').replace(/[^a-z0-9-]/g, '').slice(0, 40)}`;
    return `
<aside class="plate-cta" aria-label="Faire estimer votre voiture">
    <p class="plate-cta-title"><strong>Vous pensez à vendre votre voiture ?</strong></p>
    <p>Saisissez votre plaque d'immatriculation : le formulaire d'estimation s'ouvre avec votre véhicule. Gratuit, sans obligation de vendre.</p>
    <form class="quick plate-cta-form" action="/reprise" method="get" novalidate>
        <label class="quick-label" for="${id}">Votre immatriculation</label>
        <div class="quick-row">
            <span class="plate"><span class="plate-eu">F</span><input id="${id}" type="text" name="immat" inputmode="text" autocomplete="off" autocapitalize="characters" maxlength="10" placeholder="AB-123-CD"></span>
            <button type="submit" class="btn btn-gold">Estimer ma voiture</button>
        </div>
        <a class="quick-alt" href="/reprise">Je n'ai pas la plaque sous la main</a>
    </form>
</aside>`;
}

// Place le bloc plaque avant le H2 du milieu (ou après le paragraphe du milieu s'il y a peu de H2).
function withMidCta(html, slug) {
    const h = String(html || '');
    if (h.includes('<!--plate-cta-->')) return h.replace('<!--plate-cta-->', plateCta(slug));
    const h2 = [...h.matchAll(/<h2[\s>]/g)].map(m => m.index);
    if (h2.length >= 3) { const i = h2[Math.floor(h2.length / 2)]; return h.slice(0, i) + plateCta(slug) + h.slice(i); }
    const ends = [...h.matchAll(/<\/p>/g)].map(m => m.index + 4);
    if (ends.length >= 2) { const i = ends[Math.floor(ends.length / 2) - 1]; return h.slice(0, i) + plateCta(slug) + h.slice(i); }
    return h + plateCta(slug);
}

function authorSchema(nom) {
    const au = auteurDe(nom);
    return au ? { '@type': 'Person', name: au.nom, url: `${SITE.baseUrl}/auteur/${au.slug}` }
        : { '@type': 'Organization', name: nom || 'Rédaction LUNICAR', url: `${SITE.baseUrl}/a-propos` };
}

// Google (données structurées « Page de profil ») exige une date ET une heure avec fuseau pour dateModified :
// « 2026-11-30 » est refusé (Search Console, 30/11/2026). Minuit à l'heure de Paris, décalage été/hiver calculé.
function dateHeureParis(d) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d))) return d;
    const midi = new Date(`${d}T12:00:00Z`);
    const tz = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', timeZoneName: 'longOffset' }).formatToParts(midi).find(x => x.type === 'timeZoneName').value;
    const decalage = (tz.match(/[+-]\d{2}:\d{2}/) || ['+01:00'])[0];
    return `${d}T00:00:00${decalage}`;
}

function auteur(au, list) {
    const p = `/auteur/${au.slug}`;
    const mine = list.filter(a => a.auteur === au.nom);
    const crumbs = L.breadcrumb([{ name: 'Accueil', path: '/' }, { name: 'Conseils', path: '/articles' }, { name: au.nom, path: p }]);
    const modified = mine.reduce((m, a) => ((a.dateModified || a.dateISO) > m ? (a.dateModified || a.dateISO) : m), au.updated || TEMPLATE_DATE);
    const body = `
${crumbs.html}
<section class="page-head">
    <div class="wrap narrow">
        <p class="eyebrow">Auteur</p>
        <p class="author-avatar" aria-hidden="true">${esc(au.nom.split(/\s+/).map(w => w.charAt(0)).join('').slice(0, 2).toUpperCase())}</p>
        <h1>${esc(au.nom)}</h1>
        ${au.role ? `<p class="hero-lede">${esc(au.role)}</p>` : ''}
    </div>
</section>
<section class="section">
    <div class="wrap narrow prose">
        ${au.bio || ''}
        <p>Chaque article cite ses sources officielles en bas de page (Service-Public, Légifrance, ministères, organismes publics). Une erreur ou une question ? Écrivez-nous depuis la page <a href="/contact">contact</a>.</p>
    </div>
</section>
<section class="section section-tint">
    <div class="wrap">
        <h2>Articles de ${esc(au.nom)}</h2>
        <ul class="article-list">
            ${mine.map(a => `<li><a href="/article/${a.slug}"><span class="article-cat">${esc(a.categorie)} · ${esc(a.date || a.dateISO)}</span><strong>${esc(a.titre)}</strong><span>${esc(a.extrait)}</span></a></li>`).join('')}
        </ul>
    </div>
</section>`;
    return L.page({
        path: p, hasForm: false, ogType: 'profile', modified,
        title: `${au.nom}, auteur des conseils auto | LUNICAR`,
        description: au.description || `Les articles de ${au.nom} sur lunicar.fr : actualité auto, réglementation, démarches et vente de voiture, sources officielles à l'appui.`,
        body,
        schemas: [crumbs.schema, {
            '@context': 'https://schema.org', '@type': 'ProfilePage', url: SITE.baseUrl + p, dateModified: dateHeureParis(modified),
            mainEntity: { '@type': 'Person', name: au.nom, url: SITE.baseUrl + p, ...(au.role ? { jobTitle: au.role } : {}), ...(au.sameAs && au.sameAs.length ? { sameAs: au.sameAs } : {}) }
        }]
    });
}

// ---------- Blog : rubriques pensées pour le vendeur (filtres en haut de /articles) ----------

const RUBRIQUES = [
    { slug: 'prix-estimation', nom: 'Prix et estimation', titre: 'Prix et estimation de votre voiture', intro: 'Combien vaut votre voiture, ce qui fait varier son prix et comment l\'estimer avant de la vendre.' },
    { slug: 'papiers-demarches', nom: 'Papiers et démarches', titre: 'Papiers et démarches pour vendre sa voiture', intro: 'Certificat de cession, carte grise, ANTS, gage, crédit en cours : les formalités de la vente, pas à pas.' },
    { slug: 'controle-technique-etat', nom: 'Contrôle technique et état', titre: 'Contrôle technique et état de la voiture', intro: 'Contrôle technique, contre-visite, panne, rappel constructeur : vendre une voiture selon son état.' },
    { slug: 'bien-vendre', nom: 'Bien vendre', titre: 'Bien vendre sa voiture', intro: 'Particulier ou professionnel, préparation, paiement, arnaques : les bons réflexes pour vendre sereinement.' },
    { slug: 'succession-famille', nom: 'Succession et famille', titre: 'Vendre une voiture en succession ou en famille', intro: 'Voiture d\'un défunt, parent âgé, divorce, tutelle : vendre quand la situation familiale complique les choses.' },
    { slug: 'reglementation-actualite', nom: 'Règles et actualité', titre: 'Règles et actualité : ce qui change pour vendre', intro: 'Malus, Crit\'Air, normes, impôts, vices cachés : les règles officielles qui changent la vente et la valeur de votre voiture.' }
];
const RUB_DEFAUT = { 'Prix et estimation': 'prix-estimation', 'Démarches': 'papiers-demarches', 'Guides': 'papiers-demarches', 'Conseils': 'bien-vendre', 'Réglementation': 'reglementation-actualite', 'Actualité': 'reglementation-actualite' };
const rubriqueDe = a => RUBRIQUES.find(r => r.slug === (a.rubrique || RUB_DEFAUT[a.categorie])) || RUBRIQUES[3];
const dateCourte = iso => (iso || '').split('-').reverse().join('/');

function carteArticle(a, une = false) {
    const r = rubriqueDe(a);
    return `<li class="bcard${une ? ' bcard-une' : ''}"><a href="/article/${a.slug}">
        <span class="bcard-img">${a.image ? `<img src="${esc(a.image)}" alt="${esc(a.imageAlt || '')}" width="1200" height="675" loading="${une ? 'eager' : 'lazy'}" decoding="async">` : ''}</span>
        <span class="bcard-body">
            <span class="bcard-pills"><span class="bcard-tag">${esc(r.nom)}</span>${une ? '<span class="bcard-une-label">À la une</span>' : ''}</span>
            <strong class="bcard-title">${esc(a.titre)}</strong>
            <span class="bcard-ext">${esc(a.extrait)}</span>
            <span class="bcard-meta">${esc(dateCourte(a.dateISO))} · ${esc(a.auteur || 'Rédaction LUNICAR')} · ${esc(a.tempsLecture)} min de lecture</span>
        </span>
    </a></li>`;
}

function articles(list, rubSlug) {
    const rub = rubSlug ? RUBRIQUES.find(r => r.slug === rubSlug) : null;
    if (rubSlug && !rub) return null;
    const items = rub ? list.filter(a => rubriqueDe(a).slug === rub.slug) : list;
    const path = rub ? `/articles/${rub.slug}` : '/articles';
    const crumbs = L.breadcrumb([{ name: 'Accueil', path: '/' }, { name: 'Conseils', path: '/articles' }, ...(rub ? [{ name: rub.nom, path }] : [])]);
    const chips = [{ slug: '', nom: 'Tout le blog', n: list.length }, ...RUBRIQUES.map(r => ({ ...r, n: list.filter(a => rubriqueDe(a).slug === r.slug).length }))]
        .filter(c => c.n > 0)
        .map(c => { const on = (rub ? rub.slug : '') === c.slug; return `<a class="bchip${on ? ' is-on' : ''}" href="${c.slug ? `/articles/${c.slug}` : '/articles'}"${on ? ' aria-current="page"' : ''}>${esc(c.nom)} <span>${c.n}</span></a>`; }).join('');
    const body = `
${crumbs.html}
<section class="page-head blog-head">
    <div class="wrap">
        <p class="eyebrow">${rub ? 'Blog · ' + esc(rub.nom) : 'Blog · Vendre sa voiture'}</p>
        <h1>${esc(rub ? rub.titre : 'Vendre sa voiture : toutes vos questions')}</h1>
        <p class="blog-count">${items.length} article${items.length > 1 ? 's' : ''}</p>
        <p class="hero-lede">${esc(rub ? rub.intro : 'Prix, papiers, contrôle technique, succession, paiement : les réponses aux questions que l\'on se pose avant de vendre sa voiture, avec les sources officielles à l\'appui.')}</p>
    </div>
</section>
<nav class="bfilters" aria-label="Rubriques du blog"><div class="wrap"><div class="bchips">${chips}</div></div></nav>
<section class="section blog-list">
    <div class="wrap">
        ${items.length ? `<ul class="bgrid">${carteArticle(items[0], true)}${items.slice(1).map(a => carteArticle(a)).join('')}</ul>` : '<p>Aucun article pour le moment.</p>'}
    </div>
</section>
${L.finalCta('Prêt à vendre ? Faites estimer votre voiture.', null).replace('#estimation', '/reprise')}`;
    const name = rub ? rub.titre : 'Conseils pour vendre sa voiture';
    return L.page({
        path, hasForm: false,
        title: rub ? `${rub.titre} | LUNICAR` : 'Vendre sa voiture : conseils, démarches, prix | LUNICAR',
        description: rub ? `${rub.intro} ${items.length} articles sourcés.`.slice(0, 160) : 'Toutes les questions pour vendre sa voiture : prix, papiers, contrôle technique, succession, paiement, règles officielles. Articles sourcés.',
        modified: items.reduce((m, a) => (a.dateModified || a.dateISO) > m ? (a.dateModified || a.dateISO) : m, TEMPLATE_DATE),
        ogImage: items[0] && items[0].image ? absUrl(items[0].image) : null,
        body, schemas: [crumbs.schema, {
            '@context': 'https://schema.org', '@type': 'CollectionPage', url: `${SITE.baseUrl}${path}`, name,
            hasPart: items.map(a => ({ '@type': 'Article', headline: a.titre, url: `${SITE.baseUrl}/article/${a.slug}` }))
        }]
    });
}

function article(a, list) {
    const crumbs = L.breadcrumb([{ name: 'Accueil', path: '/' }, { name: 'Conseils', path: '/articles' }, { name: rubriqueDe(a).nom, path: `/articles/${rubriqueDe(a).slug}` }, { name: a.titre, path: `/article/${a.slug}` }]);
    // « À lire aussi » : articles choisis (champ lies), complétés par les plus récents.
    const choisis = (a.lies || []).map(s => list.find(o => o.slug === s)).filter(Boolean);
    const others = [...choisis, ...list.filter(o => o.slug !== a.slug && !choisis.includes(o))].slice(0, 3);
    const modified = a.dateModified || a.dateISO;
    const body = `
${crumbs.html}
<article class="section">
    <div class="wrap narrow prose">
        <p class="eyebrow"><a href="/articles/${rubriqueDe(a).slug}">${esc(rubriqueDe(a).nom)}</a> · ${esc(a.tempsLecture)} min de lecture</p>
        <h1 class="article-title">${esc(a.titre)}</h1>
        <p class="article-meta">Par ${auteurDe(a.auteur) ? `<a href="/auteur/${auteurDe(a.auteur).slug}" rel="author">${esc(a.auteur)}</a>` : esc(a.auteur || 'Rédaction LUNICAR')} · ${a.dateISO && a.dateISO !== modified ? `Publié le ${esc(a.date || a.dateISO)} · ` : ''}${L.updated(modified).replace(/<\/?p[^>]*>/g, '')}</p>
        <p class="lede">${esc(a.extrait)}</p>
        ${a.image ? `<figure class="article-hero"><img src="${esc(a.image)}" alt="${esc(a.imageAlt || '')}" width="1200" height="675" fetchpriority="high" decoding="async">${a.imageCredit ? `<figcaption>${esc(a.imageCredit)}</figcaption>` : ''}</figure>` : ''}
        ${withMidCta(a.contenu, a.slug)}
        <aside class="inline-cta">
            <p><strong>Vous vendez votre voiture ?</strong> Décrivez-la en deux minutes, nous vous rappelons avec une fourchette de prix indicative.</p>
            <a class="btn btn-gold" href="/reprise">Estimer ma voiture gratuitement</a>
        </aside>
    </div>
</article>
${a.faq && a.faq.length ? L.faqSection('Questions fréquentes', a.faq) : ''}
${L.sources(a.sources)}
<section class="section section-tint">
    <div class="wrap">
        <h2>À lire aussi</h2>
        <ul class="bgrid bgrid-3">${others.map(o => carteArticle(o)).join('')}</ul>
    </div>
</section>
${presDeChezVous('article-' + a.slug)}`;
    return L.page({
        path: `/article/${a.slug}`, hasForm: false, ogType: 'article', modified,
        ogImage: a.image ? absUrl(a.image) : null, published: a.dateISO, section: a.categorie,
        title: a.metaTitle || `${a.titre} | LUNICAR`,
        description: a.metaDescription || a.extrait,
        body,
        schemas: [crumbs.schema, {
            '@context': 'https://schema.org', '@type': 'Article',
            headline: a.titre, description: a.metaDescription || a.extrait,
            datePublished: a.dateISO, dateModified: modified, inLanguage: 'fr-FR',
            image: a.image ? absUrl(a.image) : `${SITE.baseUrl}/images/og-lunicar.jpg`,
            author: authorSchema(a.auteur),
            ...(a.tags && a.tags.length ? { keywords: a.tags.join(', ') } : {}), articleSection: a.categorie,
            publisher: { '@id': `${SITE.baseUrl}/#organisation` },
            mainEntityOfPage: `${SITE.baseUrl}/article/${a.slug}`,
            ...(a.sources && a.sources.length ? { citation: a.sources.map(s => s.url) } : {})
        }, ...(a.faq && a.faq.length ? [L.faqSchema(a.faq)] : [])]
    });
}

// ---------- Chiffres clés : faits officiels sourcés (lib/faits.js) ----------

function chiffres() {
    const path = `/${F.PAGE_SLUG}`;
    const modified = F.derniereVerif() || TEMPLATE_DATE;
    const crumbs = L.breadcrumb([{ name: 'Accueil', path: '/' }, { name: 'Conseils', path: '/articles' }, { name: 'Chiffres clés', path }]);
    const fait = id => F.FAITS.find(f => f.id === id) || {};
    const faqs = [
        { question: 'Combien de voitures d\'occasion sont vendues chaque année en France ?', answer: fait('marche-vo-volume-2025').fait },
        { question: 'Quel est l\'âge moyen des voitures en France ?', answer: fait('parc-age-moyen-2026').fait },
        { question: 'Combien de kilomètres une voiture fait-elle par an en moyenne ?', answer: fait('kilometrage-annuel-2025').fait },
        { question: 'Dans quel délai faut-il déclarer la vente de sa voiture ?', answer: fait('cession-declaration-15-jours').fait },
        { question: 'Faut-il un contrôle technique pour vendre sa voiture ?', answer: fait('ct-dispenses-vente').fait },
        { question: 'Peut-on payer une voiture en espèces à un professionnel ?', answer: fait('paiement-especes-professionnel').fait },
        { question: 'Que devient l\'assurance auto après la vente de la voiture ?', answer: fait('assurance-suspension-vente').fait },
        { question: 'Faut-il payer des impôts quand on vend sa voiture ?', answer: fait('impots-voiture-exoneree').fait },
        { question: 'La prime à la casse existe-t-elle encore ?', answer: fait('prime-conversion-supprimee').fait }
    ].filter(f => f.answer);
    const body = `
${crumbs.html}
<section class="page-head">
    <div class="wrap narrow">
        <p class="eyebrow">Chiffres clés · vérifiés le ${new Date(modified + 'T12:00:00Z').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}</p>
        <h1>Vendre sa voiture d'occasion en France : les chiffres clés</h1>
        <p class="hero-lede">Marché de l'occasion, âge du parc, contrôle technique, démarches de cession, paiement, arnaques, vices cachés, assurance, impôts : ${F.FAITS.length} repères officiels, chacun avec sa source, pour vendre en connaissance de cause.</p>
    </div>
</section>
${F.parTheme().map(([theme, items], i) => `
<section class="section${i % 2 ? ' section-tint' : ''}">
    <div class="wrap narrow prose">
        <h2>${esc(theme)}</h2>
        <ul class="faits">
            ${items.map(f => `<li id="${esc(f.id)}"><p>${esc(f.fait)}</p><p class="fait-source">Source : ${F.source(f)}${f.annee ? ` · donnée ${esc(f.annee)}` : ''}</p></li>`).join('')}
        </ul>
    </div>
</section>`).join('')}
<section class="section">
    <div class="wrap narrow prose">
        <h2>Comment ces chiffres ont été établis</h2>
        <p>Chaque chiffre provient d'une source publique ou de référence (statistiques du ministère de la Transition écologique, service-public.gouv.fr, organisme technique du contrôle technique, Banque de France, Code civil) et a été relu sur la page d'origine à la date indiquée. Ce sont des données nationales : elles ne disent rien du prix d'une voiture en particulier.</p>
        <p>Pour connaître la valeur de la vôtre, décrivez-la en deux minutes : un conseiller vous rappelle rapidement avec une fourchette de prix indicative. <a href="/reprise">Faire estimer ma voiture</a>.</p>
    </div>
</section>
${L.faqSection('Les questions les plus posées', faqs)}
${L.finalCta('Faites estimer votre voiture').replace('#estimation', '/reprise')}`;
    const title = 'Vente de voiture d\'occasion : chiffres clés 2026 | LUNICAR';
    const description = 'Marché de l\'occasion, âge du parc, contrôle technique, cession, paiement, vices cachés : les chiffres officiels pour vendre sa voiture, sources à l\'appui.';
    return L.page({
        path, hasForm: false, title, description, modified, body,
        schemas: [crumbs.schema,
            { ...L.webPage({ path, name: title, description, modified }), citation: [...new Set(F.FAITS.map(f => f.source_url))] },
            L.faqSchema(faqs)]
    });
}

// ---------- Garanties, contact, pages légales, 404 ----------

function garanties() {
    const items = [
        ['Pas de renégociation injustifiée', 'Si l\'état réel du véhicule correspond à votre description, nous respectons le positionnement annoncé. Seul un écart constaté et expliqué (dommage ou panne non déclarés, kilométrage différent) peut modifier le prix.'],
        ['Payé avant de signer', 'Le règlement se fait par virement instantané, sous réserve des conditions de la banque, et vous ne signez le certificat de cession qu\'une fois l\'argent arrivé sur votre compte. Ni espèces, ni chèque : la transaction est traçable de bout en bout.'],
        ['Démarches prises en charge', 'Certificat de cession, certificat de situation administrative, déclaration de cession sur le site de l\'ANTS : nous les préparons avec vous.'],
        ['Rendez-vous et enlèvement à notre charge', 'Partout en France, un technicien Lunicar vient à l\'adresse de votre choix ; si la vente est conclue, l\'enlèvement du véhicule est offert, y compris lorsqu\'il ne roule plus.'],
        ['Prix expliqué', 'Nous vous disons ce qui fait le prix : modèle, année, kilométrage, état, marché de l\'occasion. Vous savez d\'où vient la fourchette, puis le prix définitif.'],
        ['Aucun engagement', 'La demande est gratuite. Vous pouvez refuser le prix définitif, y compris le jour du rendez-vous, sans frais.']
    ];
    const faqs = [
        { question: 'Puis-je refuser le prix après la vérification du véhicule ?', answer: 'Oui. Si le prix définitif présenté sur place ne vous convient pas, vous êtes libre de refuser, sans aucun frais.' },
        { question: 'Mon véhicule a des défauts, peut-il être étudié ?', answer: 'Oui. Rayures, bosses, problèmes mécaniques, fort kilométrage : décrivez-les honnêtement lors de la demande pour obtenir une fourchette réaliste dès le premier appel. Pour une panne ou des dommages importants, une offre n\'est pas toujours possible.' },
        { question: 'Que se passe-t-il une fois le certificat de cession signé ?', answer: 'La vente est définitive et votre responsabilité sur le véhicule cesse à la date et l\'heure de la cession. Vous recevez un exemplaire du certificat pour votre assureur.' },
        { question: 'Y a-t-il des frais de dossier ?', answer: 'Non. Le prix définitif que vous acceptez est le montant que vous recevez.' },
        { question: 'La fourchette donnée au téléphone est-elle un prix définitif ?', answer: 'Non, c\'est une estimation indicative. Si la voiture correspond à votre description, nous respectons le positionnement annoncé ; le prix définitif est confirmé après vérification. Voir <a href="/comment-ca-marche">comment fonctionne Lunicar</a>.' }
    ];
    const crumbs = L.breadcrumb([{ name: 'Accueil', path: '/' }, { name: 'Garanties', path: '/garanties' }]);
    const body = `
${crumbs.html}
<section class="page-head">
    <div class="wrap narrow">
        <p class="eyebrow">Nos engagements</p>
        <h1>Ce à quoi nous nous engageons</h1>
        <p class="hero-lede">Six règles simples, les mêmes pour chaque vente, quel que soit le véhicule.</p>
    </div>
</section>
<section class="section">
    <div class="wrap">
        <ol class="pledges">
            ${items.map(([t, d], i) => `<li><span class="case-n">${String(i + 1).padStart(2, '0')}</span><h2>${t}</h2><p>${d}</p></li>`).join('')}
        </ol>
    </div>
</section>
${L.photoBand('signature', 'Le certificat de cession est signé une fois le virement arrivé sur votre compte.', 'Signature d\'un document sur le capot d\'une voiture, clés à côté')}
${L.faqSection('Garanties : vos questions', faqs)}
${L.finalCta('Recevez votre estimation').replace('#estimation', '/reprise')}`;
    return L.page({
        path: '/garanties', hasForm: false, modified: TEMPLATE_DATE,
        title: 'Nos engagements : prix expliqué, virement | LUNICAR',
        description: 'Les engagements de LUNICAR pour le rachat de votre voiture : prix expliqué, pas de renégociation injustifiée, virement instantané, démarches, aucun frais.',
        body, schemas: [crumbs.schema, L.webPage({ path: '/garanties', name: 'Nos engagements', description: 'Les engagements de LUNICAR pour le rachat de votre voiture : prix expliqué, pas de renégociation injustifiée, virement instantané, démarches, aucun frais.', modified: TEMPLATE_DATE }), L.faqSchema(faqs)]
    });
}

function contact() {
    const crumbs = L.breadcrumb([{ name: 'Accueil', path: '/' }, { name: 'Contact', path: '/contact' }]);
    const body = `
${crumbs.html}
<section class="page-head">
    <div class="wrap narrow">
        <p class="eyebrow">Contact</p>
        <h1>Nous contacter</h1>
        <p class="hero-lede">Pour faire estimer votre voiture, le plus rapide reste <a href="/reprise">la demande d'estimation</a>. Pour toute autre question, écrivez-nous ici.</p>
    </div>
</section>
<section class="section">
    <div class="wrap contact-grid">
        <div class="prose">
            <h2>Coordonnées</h2>
            <ul class="contact-list">
                ${SITE.phone ? `<li><span>Téléphone</span>${L.phoneLink('text-link')}</li>` : ''}
                ${SITE.whatsapp ? `<li><span>WhatsApp</span>${L.whatsappLink('text-link', SITE.whatsapp.display)}</li>` : ''}
                <li><span>E-mail</span><a class="text-link" href="mailto:${SITE.email}">${SITE.email}</a></li>
                <li><span>Horaires</span>${SITE.hours}</li>
                <li><span>Zone</span>Partout en France, un technicien Lunicar vient à votre adresse sans frais</li>
                <li><span>Société</span><a href="/mentions-legales">Mentions légales</a></li>
            </ul>
            ${SITE.social && SITE.social.length ? `<h2>Suivez-nous</h2><p>Conseils pour vendre votre voiture, coulisses des rachats et réponses à vos questions.</p>${L.socialLinks('social-links social-links-light')}` : ''}
        </div>
        <form class="contact-form" id="contactForm" novalidate>
            <label class="field"><span class="field-label">Nom</span><input type="text" name="nom" required autocomplete="name"></label>
            <div class="field-row">
                <label class="field"><span class="field-label">E-mail</span><input type="email" name="email" required autocomplete="email"></label>
                <label class="field"><span class="field-label">Téléphone <em>facultatif</em></span><input type="tel" name="telephone" autocomplete="tel"></label>
            </div>
            <label class="field"><span class="field-label">Votre message</span><textarea name="message" rows="5" required></textarea></label>
            <label class="hp" aria-hidden="true">Ne pas remplir <input type="text" name="site_web" tabindex="-1" autocomplete="off"></label>
            <button type="submit" class="btn btn-gold">Envoyer</button>
            <p class="callback-msg" role="status" hidden></p>
            <p class="lead-legal">Vos informations servent uniquement à vous répondre. <a href="/politique-confidentialite">Confidentialité</a></p>
        </form>
    </div>
</section>`;
    return L.page({
        path: '/contact', hasForm: false,
        title: 'Contact | LUNICAR, rachat de voiture partout en France',
        description: 'Contactez LUNICAR : une question sur le rachat de votre voiture, une demande en cours ou un document à transmettre. Réponse rapide par e-mail.',
        body, schemas: [crumbs.schema, { '@context': 'https://schema.org', '@type': 'ContactPage', url: `${SITE.baseUrl}/contact`, mainEntity: { '@id': `${SITE.baseUrl}/#organisation` } }]
    });
}

function legal(slug, title, description) {
    const html = fs.readFileSync(path.join(__dirname, '..', 'content', `${slug}.html`), 'utf-8');
    return L.page({
        path: `/${slug}`, hasForm: false, title, description,
        body: `<div class="legal">${html}</div>`
    });
}

function notFound() {
    return L.page({
        path: '/404', hasForm: false, noindex: true,
        title: 'Page introuvable | LUNICAR',
        description: 'Cette page n\'existe pas ou plus.',
        body: `
<section class="page-head">
    <div class="wrap narrow">
        <p class="eyebrow">Erreur 404</p>
        <h1>Cette page n'existe pas</h1>
        <p class="hero-lede">L'adresse a peut-être changé. Vous pouvez repartir de l'accueil ou demander directement une estimation.</p>
        <p class="final-cta-actions"><a class="btn btn-gold" href="/reprise">Faire estimer ma voiture</a> <a class="btn btn-outline" href="/">Accueil</a></p>
    </div>
</section>`
    });
}

module.exports = { HOME_UPDATED, HUB_UPDATED, methode, methodeTexte, METHODE_SLUG, METHODE_UPDATED, securite, securiteTexte, SECURITE_SLUG, SECURITE_UPDATED, departement, chiffres, TEMPLATE_DATE, model, home, reprise, city, hub, department, situation, guide, region, france, aPropos, articles, article, auteur, AUTEURS, RUBRIQUES, garanties, contact, legal, notFound };
