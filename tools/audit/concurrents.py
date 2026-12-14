"""Bench des concurrents (tour de contrôle) : titres, promesses, longueur, données structurées, parcours, évolutions.

Concurrents = liste fixe + sites marchands cités au moins 2 fois dans le dernier relevé ChatGPT (geo-suivi/*.json).
Pour chacun : accueil + pages des intentions clés trouvées dans son sitemap (panne, sans CT, accidentée, rapide,
Paris, Île-de-France…), comparées à la page LUNICAR de la même intention.
Instantané daté dans lunicar-audit/concurrents/AAAA-MM-JJ.json ; comparaison avec l'instantané précédent
(nouvelles pages, titres changés, promesses ajoutées) ; recommandations pour LUNICAR à la fin.

    python3 tools/audit/concurrents.py
"""
import datetime as dt
import glob
import html
import json
import os
import re
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(__file__))
from commun import ecrire, tableau  # noqa: E402

ICLOUD = os.path.expanduser('~/Library/Mobile Documents/com~apple~CloudDocs/Projects/work/lunicar-audit')
DOSSIER = os.path.join(ICLOUD, 'concurrents')
FIXES = ['kambioo.fr', 'manocar.fr', 'speedauto.fr', 'ovecar.fr', 'centralerachatauto.com', 'rachatautodirect.fr',
         'vendezvotrevoiture.fr', 'capcar.fr', 'allovendu.com', 'reprizauto.fr', 'fabre-mobilite.com']
# Domaines cités par ChatGPT qui ne sont pas des concurrents (sources, médias, forums, annonces).
NON = re.compile(r'gouv\.fr|wikipedia|reddit|youtube|lemonde|leparisien|lacentrale|leboncoin|largus|autoplus|'
                 r'caradisiac|ouest-france|20minutes|francebleu|service-public|ants|legifrance|lunicar|quechoisir|'
                 r'capital\.fr|linternaute|journaldunet|autojournal|moniteurautomobile|peugeot\.fr|renault\.fr|'
                 r'citroen\.fr|toyota\.fr|ca-|credit|banque|axa|maif|macif|allianz|paris\.fr|metropole|tf1|bfm')
# Intention → motifs d'URL concurrent, page LUNICAR correspondante.
INTENTIONS = {
    'accueil': (None, '/'),
    'panne': (r'panne|hors-d-usage|ne-demarre', '/rachat-voiture-en-panne'),
    'sans-ct': (r'sans-ct|sans-controle', '/rachat-voiture-sans-controle-technique'),
    'accidentee': (r'accident', '/rachat-voiture-accidentee'),
    'rapide': (r'rapide|vite|express', '/rachat-voiture-rapide'),
    'paris': (r'paris(?!-)', '/reprise-auto-paris'),
    'idf': (r'ile-de-france|idf', '/rachat-voiture-ile-de-france'),
    'epave': (r'epave', '/vendre-vieille-voiture'),
}
PROMESSES = {
    'paiement immédiat': r'paiement imm[ée]diat|pay[ée]s? imm[ée]diatement|paiement instantan',
    'virement instantané': r'virement instantan',
    'délai chiffré (24/48 h, jour même)': r'\b(24|48) ?h|le jour m[êe]me|en 1 ?h\b|sous \d+ ?(h|heures|jours)',
    'offre ferme': r'offre ferme|prix ferme',
    'cash / comptant': r'\bcash\b|comptant',
    'gratuit / sans frais': r'gratuit|sans frais|offert',
    'à domicile / enlèvement': r'domicile|enl[èe]vement|on vient',
    'en l\'état / toutes pannes': r"en l'[ée]tat|m[êe]me (en panne|hors d'usage|accident)|tous (les )?[ée]tats",
    'partout en France': r'partout en france|toute la france|france enti[èe]re',
    'garanti': r'garanti',
}


def get(url, delai=20):
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (Macintosh) LunicarBench/1.0',
                                               'Accept-Language': 'fr-FR,fr'})
    with urllib.request.urlopen(req, timeout=delai) as r:
        return r.geturl(), r.read(2_500_000).decode('utf-8', 'ignore')


def texte(h):
    h = re.sub(r'(?is)<(script|style|noscript|svg)[^>]*>.*?</\1>', ' ', h)
    return re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', ' ', h))).strip()


def lire_page(url):
    try:
        final, h = get(url)
    except Exception as e:  # noqa: BLE001
        return {'url': url, 'erreur': str(e)[:80]}
    corps = re.sub(r'(?is)<(nav|footer|header)[^>]*>.*?</\1>', ' ', h)
    t = texte(corps)
    tl = t.lower()
    titre = re.search(r'(?is)<title[^>]*>(.*?)</title>', h)
    desc = re.search(r'(?is)<meta[^>]+name=["\']description["\'][^>]+content=["\']([^"\']*)', h)
    h1 = re.search(r'(?is)<h1[^>]*>(.*?)</h1>', h)
    h1t = texte(h1.group(1)) if h1 else ''
    i = tl.find(h1t.lower()[:30]) if h1t else -1
    formulaires = re.findall(r'(?is)<form.*?</form>', h)
    champs = len(re.findall(r'(?i)<(input|select|textarea)(?![^>]*type=["\']?(hidden|submit|button))', ''.join(formulaires)))
    return {
        'url': final,
        'titre': html.unescape(titre.group(1).strip()) if titre else '',
        'description': html.unescape(desc.group(1).strip()) if desc else '',
        'h1': h1t,
        'debut': t[i if i >= 0 else 0:][:400],
        'mots': len(t.split()),
        'promesses_titre': [p for p, r in PROMESSES.items() if re.search(r, (titre.group(1) if titre else '') + ' ' + h1t, re.I)],
        'promesses_page': [p for p, r in PROMESSES.items() if re.search(r, tl, re.I)],
        'schema': sorted(set(re.findall(r'"@type"\s*:\s*"([A-Za-z]+)"', h)) & {
            'LocalBusiness', 'AutoDealer', 'Organization', 'FAQPage', 'AggregateRating', 'Review', 'Service',
            'HowTo', 'BreadcrumbList', 'VideoObject', 'Product', 'Offer'}),
        'note': (re.search(r'"ratingValue"\s*:\s*"?([\d.,]+)', h) or [None, None])[1],
        'nb_avis': (re.search(r'"(?:reviewCount|ratingCount)"\s*:\s*"?(\d+)', h) or [None, None])[1],
        'parcours': {
            'formulaire_sur_page': bool(formulaires), 'champs': champs,
            'champ_plaque': bool(re.search(r'(?i)immat|plaque', ''.join(formulaires))),
            'telephone': bool(re.search(r'href=["\']tel:', h)), 'whatsapp': 'wa.me' in h or 'whatsapp' in h.lower(),
            'cta': list(dict.fromkeys(texte(b) for b in re.findall(
                r'(?is)<(?:a|button)[^>]*class=["\'][^"\']*(?:btn|button|cta)[^"\']*["\'][^>]*>(.*?)</(?:a|button)>', h)
                if 2 < len(texte(b)) < 45))[:4],
        },
    }


def sitemap(domaine):
    urls, lastmods = [], []
    for base in (f'https://www.{domaine}', f'https://{domaine}'):
        try:
            _, x = get(base + '/sitemap.xml')
        except Exception:  # noqa: BLE001
            continue
        subs = re.findall(r'<sitemap>\s*<loc>([^<]+)</loc>', x)
        for s in subs[:8]:
            try:
                x += get(s)[1]
            except Exception:  # noqa: BLE001
                pass
        urls = re.findall(r'<url>\s*<loc>([^<]+)</loc>', x)
        lastmods = re.findall(r'<lastmod>(\d{4}-\d{2})', x)
        if urls:
            break
    return urls, lastmods


def concurrents():
    cites = {}
    fichiers = sorted(f for f in glob.glob(os.path.join(ICLOUD, 'geo-suivi', '2*.json')) if 'ga4' not in f)
    if fichiers:
        for x in json.load(open(fichiers[-1]))['resultats']:
            for d in x.get('sites_cites', []):
                if not NON.search(d):
                    cites[d] = cites.get(d, 0) + 1
    liste = list(dict.fromkeys(FIXES + [d for d, n in sorted(cites.items(), key=lambda kv: -kv[1]) if n >= 2]))
    return liste[:18], cites


def bench_site(domaine):
    urls, lastmods = sitemap(domaine)
    pages = {'accueil': lire_page(f'https://www.{domaine}/')}
    if pages['accueil'].get('erreur'):
        pages['accueil'] = lire_page(f'https://{domaine}/')
    for cle, (motif, _) in INTENTIONS.items():
        if not motif:
            continue
        cand = sorted((u for u in urls if re.search(motif, u.split('/', 3)[-1], re.I) and '/blog/' not in u
                       and '/article' not in u), key=len)
        if cand:
            pages[cle] = lire_page(cand[0])
    mois = {}
    for m in lastmods:
        mois[m] = mois.get(m, 0) + 1
    return {'domaine': domaine, 'nb_urls': len(urls), 'lastmod_par_mois': dict(sorted(mois.items())[-4:]),
            'urls': sorted(urls)[:3000], 'pages': pages}


def main():
    liste, cites = concurrents()
    with ThreadPoolExecutor(6) as ex:
        sites = list(ex.map(bench_site, liste))
    lunicar = {cle: lire_page('https://lunicar.fr' + chemin) for cle, (_, chemin) in INTENTIONS.items()}
    aujourd_hui = str(dt.date.today())
    snap = {'date': aujourd_hui, 'cites_chatgpt': cites, 'sites': sites, 'lunicar': lunicar}
    os.makedirs(DOSSIER, exist_ok=True)
    precedents = sorted(f for f in glob.glob(os.path.join(DOSSIER, '2*.json')) if not f.endswith(aujourd_hui + '.json'))
    json.dump(snap, open(os.path.join(DOSSIER, aujourd_hui + '.json'), 'w'), ensure_ascii=False, indent=1)
    ecrire('concurrents.json', {k: v for k, v in snap.items() if k != 'sites'} | {
        'sites': [{k: v for k, v in s.items() if k != 'urls'} for s in sites]})

    print('## Bench concurrents (tour de contrôle)\n')
    print(f"{len(sites)} concurrents : liste fixe + sites marchands cités ≥ 2 fois par ChatGPT dans le dernier relevé. "
          f"Instantané : lunicar-audit/concurrents/{aujourd_hui}.json\n")
    lignes = []
    for s in sites:
        a = s['pages'].get('accueil', {})
        p = a.get('parcours', {})
        lignes.append([s['domaine'], cites.get(s['domaine'], 0), s['nb_urls'],
                       ' '.join(f"{k[2:]}:{v}" for k, v in s['lastmod_par_mois'].items()) or '-',
                       (a.get('titre') or a.get('erreur', ''))[:70], a.get('mots', '-'),
                       ', '.join(a.get('promesses_titre', [])) or '-',
                       f"{a.get('note')}/{a.get('nb_avis')}" if a.get('note') else '-',
                       f"{p.get('champs', '-')} ch.{' plaque' if p.get('champ_plaque') else ''}{' tél' if p.get('telephone') else ''}{' WA' if p.get('whatsapp') else ''}"])
    a = lunicar['accueil']
    lignes.append(['**lunicar.fr**', '-', '≈ 5 300', '-', a.get('titre', '')[:70], a.get('mots'),
                   ', '.join(a.get('promesses_titre', [])) or '-', f"{a.get('note')}/{a.get('nb_avis')}" if a.get('note') else '-',
                   f"{a['parcours']['champs']} ch.{' plaque' if a['parcours']['champ_plaque'] else ''}{' tél' if a['parcours']['telephone'] else ''}"])
    print('### Accueils\n')
    print(tableau(lignes, ['Site', 'Cité ChatGPT', 'URL sitemap', 'Pages mises à jour (mois)', 'Titre',
                           'Mots', 'Promesse dans le titre/H1', 'Note/avis (balisage)', 'Parcours (formulaire)']))

    print('### Par intention : titres concurrents vs LUNICAR\n')
    for cle, (motif, chemin) in INTENTIONS.items():
        if cle == 'accueil':
            continue
        lignes = [[s['domaine'], s['pages'][cle].get('titre', '')[:80], s['pages'][cle].get('mots', '-'),
                   ', '.join(s['pages'][cle].get('promesses_titre', [])) or '-']
                  for s in sites if cle in s['pages'] and not s['pages'][cle].get('erreur')]
        if not lignes:
            continue
        l = lunicar[cle]
        lignes.append([f'**lunicar.fr{chemin}**', l.get('titre', '')[:80], l.get('mots', '-'), ', '.join(l.get('promesses_titre', [])) or '-'])
        print(f"**{cle}**\n")
        print(tableau(lignes, ['Site', 'Titre', 'Mots', 'Promesse dans le titre/H1']))

    # Évolutions depuis l'instantané précédent
    print('### Évolutions depuis le bench précédent\n')
    if not precedents:
        print('Premier instantané : les évolutions seront mesurées au prochain audit.\n')
    else:
        avant = json.load(open(precedents[-1]))
        av = {s['domaine']: s for s in avant['sites']}
        rien = True
        for s in sites:
            b = av.get(s['domaine'])
            if not b:
                print(f"- **{s['domaine']}** : nouveau dans le bench (cité {cites.get(s['domaine'], 0)} fois par ChatGPT).")
                rien = False
                continue
            nouvelles = sorted(set(s['urls']) - set(b.get('urls', [])))
            if nouvelles:
                print(f"- **{s['domaine']}** : {len(nouvelles)} nouvelle(s) page(s) ({s['nb_urls'] - b['nb_urls']:+d}), ex. {', '.join(u.split('/', 3)[-1] for u in nouvelles[:5])}")
                rien = False
            for cle, p in s['pages'].items():
                q = b['pages'].get(cle, {})
                if p.get('titre') and q.get('titre') and p['titre'] != q['titre']:
                    print(f"- **{s['domaine']}** {cle} : titre « {q['titre']} » → « {p['titre']} »")
                    rien = False
                ajout = set(p.get('promesses_page', [])) - set(q.get('promesses_page', []))
                if q and ajout:
                    print(f"- **{s['domaine']}** {cle} : nouvelle(s) promesse(s) {', '.join(sorted(ajout))}")
                    rien = False
        if rien:
            print('Aucun changement repéré.')
        print()

    # Recommandations automatiques
    print('### Ce que LUNICAR doit intégrer\n')
    recos = []
    for cle, (_, chemin) in INTENTIONS.items():
        conc = [s['pages'][cle] for s in sites if cle in s['pages'] and not s['pages'][cle].get('erreur')]
        if not conc:
            continue
        l = lunicar[cle]
        part = lambda p: sum(1 for c in conc if p in c.get('promesses_titre', [])) / len(conc)  # noqa: E731
        for prom in ('paiement immédiat', "en l'état / toutes pannes", 'à domicile / enlèvement'):
            if part(prom) >= 0.3 and prom not in l.get('promesses_titre', []):
                recos.append(f"{chemin} : {round(part(prom) * 100)} % des concurrents mettent « {prom} » dans le titre ou le H1, pas LUNICAR.")
        mots = sorted(c['mots'] for c in conc if c.get('mots'))
        if mots and l.get('mots') and l['mots'] > 2.5 * mots[len(mots) // 2]:
            recos.append(f"{chemin} : {l['mots']} mots contre {mots[len(mots) // 2]} en médiane chez les concurrents. "
                         "Garder la profondeur, mais réponse commerciale (paiement immédiat, en l'état, technicien chez vous) dans les 2 premières phrases.")
    nb_note = sum(1 for s in sites if s['pages'].get('accueil', {}).get('note'))
    if nb_note and not lunicar['accueil'].get('note'):
        recos.append(f"{nb_note} concurrent(s) balisent une note moyenne. LUNICAR : ne baliser qu'une note issue d'avis réels et vérifiables (Google, Trustpilot), jamais une note déclarée.")
    print('\n'.join(f'- {r}' for r in recos) or '- Rien de nouveau à intégrer.')
    print('\nRègle : ne reprendre que des promesses vraies pour LUNICAR (voir REGLES-EDITORIALES.md). '
          'Les entrées sont reprises dans geo-suivi/A-TRAITER.md par la tâche du matin.')


if __name__ == '__main__':
    main()
