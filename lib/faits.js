/**
 * LUNICAR - Faits officiels sourcés (data/faits.json).
 *
 * Chaque fait a été lu sur sa page source (SDES, service-public, UTAC, Banque de France,
 * Code civil…) avant publication. Ce sont des faits de marché ou de réglementation,
 * jamais des chiffres sur LUNICAR. Ils servent à deux choses :
 * - l'encadré « Bon à savoir » des pages piliers (2 ou 3 faits choisis par page) ;
 * - la page de référence /chiffres-cles-vente-voiture-occasion, très citée par les IA.
 * Mettre à jour une fois par an (nouveaux chiffres SDES au 1er trimestre).
 */
const fs = require('fs');
const path = require('path');
const { esc } = require('./config');

const FAITS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'faits.json'), 'utf-8'));
const parId = Object.fromEntries(FAITS.map(f => [f.id, f]));
const PAGE_SLUG = 'chiffres-cles-vente-voiture-occasion';

// Faits affichés par page (chemin -> identifiants), choisis selon le sujet de la page.
const PAR_PAGE = {
    '/': ['ct-dispenses-vente', 'cession-declaration-15-jours', 'paiement-especes-professionnel', 'marche-vo-volume-2025'],
    '/reprise': ['marche-vo-age-moyen-2025', 'kilometrage-annuel-2025', 'ct-taux-contre-visite-2025'],
    '/rachat-voiture-france': ['marche-vo-volume-2025', 'parc-age-moyen-2026', 'cession-declaration-15-jours'],
    '/reprise-auto-paris': ['parc-critair-2026', 'cession-declaration-15-jours', 'paiement-especes-professionnel'],
    '/rachat-voiture-ile-de-france': ['parc-critair-2026', 'ct-dispenses-vente', 'cession-declaration-15-jours', 'paiement-especes-professionnel'],
    '/rachat-voiture-en-panne': ['ct-dispenses-vente', 'cession-declaration-15-jours', 'ct-taux-contre-visite-2025', 'vices-caches-delai'],
    '/rachat-voiture-en-panne-paris': ['ct-taux-contre-visite-2025', 'ct-dispenses-vente', 'vices-caches-delai'],
    '/rachat-voiture-accidentee': ['vices-caches-definition', 'vices-caches-delai', 'cession-csa-15-jours'],
    '/rachat-voiture-accidentee-paris': ['vices-caches-definition', 'vices-caches-delai', 'cession-csa-15-jours'],
    '/rachat-voiture-sans-controle-technique': ['ct-dispenses-vente', 'ct-moins-6-mois', 'ct-contre-visite-2-mois'],
    '/vendre-voiture-sans-controle-technique-paris': ['ct-dispenses-vente', 'ct-moins-6-mois', 'ct-contre-visite-2-mois'],
    '/rachat-voiture-rapide': ['paiement-especes-professionnel', 'arnaque-escroquerie-peine', 'arnaque-cheque-delai'],
    '/rachat-voiture-cash-paris': ['paiement-especes-professionnel', 'arnaque-escroquerie-peine', 'arnaque-cheque-delai'],
    '/reprise-voiture-diesel': ['parc-diesel-2026', 'marche-vo-diesel-2025', 'parc-critair-2026'],
    '/reprise-voiture-haut-kilometrage': ['kilometrage-annuel-2025', 'marche-vo-plus-15-ans-2025', 'ct-taux-contre-visite-2025'],
    '/vendre-vieille-voiture': ['marche-vo-plus-15-ans-2025', 'prime-conversion-supprimee', 'ct-dispenses-vente'],
    '/reprise-voiture-occasion': ['marche-vo-volume-2025', 'marche-vo-part-achats-2025', 'marche-vo-age-moyen-2025'],
    '/comparatif-reprise-auto': ['vices-caches-delai', 'paiement-especes-particuliers', 'arnaque-cheque-delai'],
    '/vendre-voiture-credit': ['cession-csa-15-jours', 'opposition-vente-bloquee', 'cession-declaration-15-jours'],
    '/reprise-voiture-succession': ['heritage-vente-3-mois', 'cession-declaration-15-jours', 'cotitulaires-signature', 'assurance-suspension-vente'],
    '/rachat-vehicule-utilitaire': ['paiement-especes-professionnel', 'cession-declaration-15-jours'],
    '/rachat-utilitaire-paris': ['paiement-especes-professionnel', 'cession-declaration-15-jours'],
    // Régions (décembre 2026) : trois règles nationales relues le 06/12/2026, plus un repère propre à la région.
    '/rachat-voiture-auvergne-rhone-alpes': ['ct-dispenses-vente', 'cession-declaration-15-jours', 'paiement-especes-professionnel', 'zfe-lyon-2025'],
    '/rachat-voiture-occitanie': ['ct-dispenses-vente', 'cession-declaration-15-jours', 'paiement-especes-professionnel', 'zfe-montpellier-phase-2'],
    '/rachat-voiture-provence-alpes-cote-d-azur': ['ct-dispenses-vente', 'cession-declaration-15-jours', 'paiement-especes-professionnel', 'parc-critair-2026'],
    '/rachat-voiture-nouvelle-aquitaine': ['ct-dispenses-vente', 'cession-declaration-15-jours', 'paiement-especes-professionnel', 'parc-age-moyen-2026'],
    '/rachat-voiture-pays-de-la-loire': ['ct-dispenses-vente', 'cession-declaration-15-jours', 'paiement-especes-professionnel', 'marche-vo-volume-2025'],
    '/rachat-voiture-normandie': ['ct-dispenses-vente', 'cession-declaration-15-jours', 'paiement-especes-professionnel', 'parc-age-moyen-2026'],
    '/rachat-voiture-bretagne': ['ct-dispenses-vente', 'cession-declaration-15-jours', 'paiement-especes-professionnel', 'marche-vo-plus-15-ans-2025'],
    '/rachat-voiture-grand-est': ['ct-dispenses-vente', 'cession-declaration-15-jours', 'paiement-especes-professionnel', 'parc-diesel-2026'],
    '/rachat-voiture-hauts-de-france': ['ct-dispenses-vente', 'cession-declaration-15-jours', 'paiement-especes-professionnel', 'marche-vo-volume-2025'],
    '/rachat-voiture-bourgogne-franche-comte': ['ct-dispenses-vente', 'cession-declaration-15-jours', 'paiement-especes-professionnel', 'parc-age-moyen-2026'],
    '/rachat-voiture-centre-val-de-loire': ['ct-dispenses-vente', 'cession-declaration-15-jours', 'paiement-especes-professionnel', 'marche-vo-age-moyen-2025'],
    '/rachat-voiture-corse': ['ct-dispenses-vente', 'cession-declaration-15-jours', 'paiement-especes-professionnel', 'vhu-remise-gratuite'],
    // Villes sans source d'autorité jusqu'ici (audit du 06/12/2026) : règles ZFE lues sur les sites officiels.
    '/reprise-auto-lyon': ['zfe-lyon-2025', 'zfe-lyon-amende-derogation', 'zfe-renforce-paris-lyon'],
    '/reprise-auto-montpellier': ['zfe-montpellier-phase-2', 'zfe-montpellier-derogations', 'zfe-renforce-paris-lyon']
};

const source = f => `<a href="${esc(f.source_url)}" rel="noopener" target="_blank">${esc(f.source_titre)}</a>`;
// Date de dernière lecture de la source, affichée à côté d'elle (un fait daté est plus sûr à citer).
const dateLongue = iso => (iso ? new Date(iso + 'T12:00:00Z').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '');
const verifie = f => (f.verifie_le ? ` · vérifié le <time datetime="${esc(f.verifie_le)}">${dateLongue(f.verifie_le)}</time>` : '');

// Encadré « Bon à savoir » : vide si la page n'a pas de faits attribués.
function bloc(chemin) {
    const ids = PAR_PAGE[chemin];
    if (!ids) return '';
    const items = ids.map(id => parId[id]).filter(Boolean);
    if (!items.length) return '';
    return `
<section class="section section-faits">
    <div class="wrap narrow">
        <p class="eyebrow">Bon à savoir</p>
        <ul class="faits">
            ${items.map(f => `<li><p>${esc(f.fait)}</p><p class="fait-source">Source : ${source(f)}${verifie(f)}</p></li>`).join('')}
        </ul>
        <p><a class="text-link" href="/${PAGE_SLUG}">Tous les chiffres clés de la vente d'une voiture d'occasion</a></p>
    </div>
</section>`;
}

// Faits regroupés par thème, dans l'ordre du fichier.
function parTheme() {
    const groupes = new Map();
    FAITS.forEach(f => { if (!groupes.has(f.theme)) groupes.set(f.theme, []); groupes.get(f.theme).push(f); });
    return [...groupes.entries()];
}

const derniereVerif = () => FAITS.reduce((m, f) => (f.verifie_le > m ? f.verifie_le : m), '');

// Articles liés par page (maillage interne vers les conseils, peu liés jusqu'ici).
const ARTICLES_PAR_PAGE = {
    '/': ['combien-vaut-une-voiture-ancienne', 'documents-necessaires-vente-voiture', 'vendre-sa-voiture-particulier-ou-professionnel'],
    '/reprise': ['combien-vaut-une-voiture-ancienne', 'combien-vaut-une-voiture-en-panne', 'comment-bien-preparer-son-vehicule-pour-la-revente'],
    '/rachat-voiture-france': ['documents-necessaires-vente-voiture', 'impots-vente-voiture-particulier', 'vendre-sa-voiture-particulier-ou-professionnel'],
    '/reprise-auto-paris': ['vendre-voiture-crit-air-ile-de-france', 'preparer-voiture-immobilisee-avant-vente', 'declaration-de-cession-ants-etapes', 'comment-bien-preparer-son-vehicule-pour-la-revente'],
    '/rachat-voiture-ile-de-france': ['vendre-voiture-crit-air-ile-de-france', 'preparer-voiture-immobilisee-avant-vente', 'documents-necessaires-vente-voiture', 'vendre-sa-voiture-particulier-ou-professionnel'],
    '/rachat-voiture-en-panne': ['combien-vaut-une-voiture-en-panne', 'preparer-voiture-immobilisee-avant-vente', 'controle-technique-vente-voiture'],
    '/rachat-voiture-en-panne-paris': ['combien-vaut-une-voiture-en-panne', 'preparer-voiture-immobilisee-avant-vente', 'controle-technique-vente-voiture'],
    '/rachat-voiture-accidentee': ['combien-vaut-une-voiture-en-panne', 'vendre-voiture-opposition-amendes-impayees', 'documents-necessaires-vente-voiture'],
    '/rachat-voiture-accidentee-paris': ['combien-vaut-une-voiture-en-panne', 'documents-necessaires-vente-voiture', 'declaration-de-cession-ants-etapes'],
    '/rachat-voiture-sans-controle-technique': ['controle-technique-vente-voiture', 'vendre-sa-voiture-particulier-ou-professionnel', 'documents-necessaires-vente-voiture'],
    '/vendre-voiture-sans-controle-technique-paris': ['controle-technique-vente-voiture', 'vendre-sa-voiture-particulier-ou-professionnel', 'documents-necessaires-vente-voiture'],
    '/rachat-voiture-rapide': ['documents-necessaires-vente-voiture', 'vendre-voiture-opposition-amendes-impayees', 'assurance-voiture-apres-vente'],
    '/rachat-voiture-cash-paris': ['documents-necessaires-vente-voiture', 'declaration-de-cession-ants-etapes', 'comment-bien-preparer-son-vehicule-pour-la-revente'],
    '/reprise-voiture-diesel': ['vendre-voiture-crit-air-ile-de-france', 'prime-a-la-conversion-que-faire-vieille-voiture', 'combien-vaut-une-voiture-ancienne'],
    '/reprise-voiture-haut-kilometrage': ['combien-vaut-une-voiture-ancienne', 'controle-technique-vente-voiture', 'comment-bien-preparer-son-vehicule-pour-la-revente'],
    '/vendre-vieille-voiture': ['combien-vaut-une-voiture-ancienne', 'prime-a-la-conversion-que-faire-vieille-voiture', 'vendre-voiture-parent-age'],
    '/reprise-voiture-succession': ['vendre-voiture-defunt-delai-3-mois', 'certificat-cession-voiture-personne-decedee', 'vendre-voiture-succession-desaccord-heritiers', 'vendre-voiture-defunt-accepter-succession', 'vendre-voiture-defunt-sans-notaire', 'voiture-conjoint-decede', 'heritier-garder-voiture-defunt', 'valeur-voiture-declaration-succession'],
    '/vendre-voiture-personne-agee-ehpad': ['vendre-voiture-parent-age', 'parent-age-arreter-de-conduire', 'vendre-voiture-parent-troubles-memoire', 'mandat-protection-future-vente-voiture', 'vendre-voiture-personne-sous-tutelle-curatelle', 'donner-sa-voiture-a-son-enfant'],
    '/vendre-voiture-credit': ['vendre-voiture-opposition-amendes-impayees', 'documents-necessaires-vente-voiture', 'declaration-de-cession-ants-etapes'],
    '/reprise-voiture-leasing': ['documents-necessaires-vente-voiture', 'vendre-sa-voiture-particulier-ou-professionnel'],
    '/comparatif-reprise-auto': ['vendre-sa-voiture-particulier-ou-professionnel', 'controle-technique-vente-voiture', 'documents-necessaires-vente-voiture'],
    '/reprise-voiture-occasion': ['combien-vaut-une-voiture-ancienne', 'vendre-voiture-deux-titulaires-carte-grise', 'documents-necessaires-vente-voiture']
};

// articles.json (≈ 600 Ko) relu seulement s'il a changé (modifiable depuis l'admin) : évite de le reparser à chaque page.
const ARTICLES_PATH = path.join(__dirname, '..', 'data', 'articles.json');
let articlesCache = { mtime: 0, list: [] };
function lireArticles() {
    let mtime = 0;
    try { mtime = fs.statSync(ARTICLES_PATH).mtimeMs; } catch (e) { return []; }
    if (mtime !== articlesCache.mtime) articlesCache = { mtime, list: JSON.parse(fs.readFileSync(ARTICLES_PATH, 'utf-8')) };
    return articlesCache.list;
}

function articlesLies(chemin) {
    const ids = ARTICLES_PAR_PAGE[chemin];
    if (!ids) return '';
    const tous = lireArticles();
    const liste = ids.map(id => tous.find(a => a.slug === id)).filter(Boolean);
    if (!liste.length) return '';
    return `
<section class="section">
    <div class="wrap">
        <p class="eyebrow">Pour aller plus loin</p>
        <h2>Nos conseils sur le sujet</h2>
        <ul class="article-list">
            ${liste.map(a => `<li><a href="/article/${a.slug}"><span class="article-cat">${esc(a.categorie)}</span><strong>${esc(a.titre)}</strong><span>${esc(a.extrait)}</span></a></li>`).join('')}
        </ul>
    </div>
</section>`;
}

module.exports = { FAITS, PAGE_SLUG, bloc, parTheme, derniereVerif, source, articlesLies, lireArticles };
