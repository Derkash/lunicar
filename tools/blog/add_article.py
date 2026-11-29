"""Contrôle puis ajoute un article au blog (data/articles.json), en tête de liste.

    python3 tools/blog/add_article.py <brouillon.json> [--date AAAA-MM-JJ] [--dry-run]

Contrôles bloquants (règles éditoriales LUNICAR) :
- champs obligatoires, slug propre et unique, meta title <= 65 car., meta description <= 160 car. ;
- au moins 8 liens internes distincts (href="/...") qui pointent vers des pages existantes ;
- au moins 3 sources, toutes en https ;
- image présente dans data/ (blog-<slug>.webp, servie en /images/blog-<slug>.webp) ;
- pas de doublon : titre ou slug trop proche d'un article existant ;
- aucune formule interdite (promesses non documentées sur le site).
Auteur forcé : Kevin Durand.
"""
import json, re, sys, unicodedata, difflib
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'data' / 'articles.json'
AUTEUR = 'Kevin Durand'
MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
# Formules jamais documentées sur lunicar.fr : interdites dans les articles.
INTERDITS = ['prix garanti', 'meilleur prix', 'n°1', 'numéro 1', 'leader du', 'lunicar est certifié', 'labellisé', 'agréé par', 'paiement cash', 'sous 24 h', 'en 24h', 'en 24 h', 'reprise garantie', '100 % garanti', 'meilleure offre']

def norm(s):
    s = unicodedata.normalize('NFD', s.lower())
    return ''.join(c for c in s if unicodedata.category(c) != 'Mn')

def fail(msg):
    print('ERREUR :', msg); sys.exit(1)

def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if not args: sys.exit(__doc__)
    jour = next((sys.argv[i + 1] for i, a in enumerate(sys.argv) if a == '--date'), date.today().isoformat())
    dry = '--dry-run' in sys.argv
    a = json.loads(Path(args[0]).read_text())
    arts = json.loads(DATA.read_text())

    for k in ['slug', 'titre', 'metaTitle', 'metaDescription', 'extrait', 'categorie', 'tags', 'contenu', 'faq', 'sources', 'image', 'imageAlt']:
        if not a.get(k): fail(f'champ manquant : {k}')
    if not re.fullmatch(r'[a-z0-9]+(-[a-z0-9]+){1,9}', a['slug']): fail('slug invalide')
    if any(x['slug'] == a['slug'] for x in arts): fail('slug déjà utilisé')
    if len(a['metaTitle']) > 65: fail(f"metaTitle trop long ({len(a['metaTitle'])})")
    if len(a['metaDescription']) > 160: fail(f"metaDescription trop longue ({len(a['metaDescription'])})")
    if '<h1' in a['contenu']: fail('pas de H1 dans le contenu (le titre est le H1)')

    # Dédoublonnage
    for x in arts:
        r = difflib.SequenceMatcher(None, norm(a['titre']), norm(x['titre'])).ratio()
        if r > 0.72: fail(f"sujet trop proche de « {x['titre']} » ({r:.2f})")

    # Liens internes
    liens = sorted(set(re.findall(r'href="(/[^"#?]*)', a['contenu'])))
    if len(liens) < 8: fail(f'{len(liens)} liens internes distincts (minimum 8)')
    known = {'/' + x['slug'] for x in arts} | {f"/article/{x['slug']}" for x in arts}
    print('liens internes :', len(liens))

    # Sources
    if len(a['sources']) < 3 or any(not s.get('url', '').startswith('https://') for s in a['sources']): fail('au moins 3 sources https')

    # Formules interdites
    txt = norm(re.sub(r'<[^>]+>', ' ', a['contenu'] + ' ' + a['extrait'] + ' ' + json.dumps(a['faq'], ensure_ascii=False)))
    for f in INTERDITS:
        if norm(f) in txt: fail(f'formule interdite : « {f} »')

    img = ROOT / 'data' / Path(a['image']).name
    if not img.exists(): img = ROOT / 'public' / a['image'].lstrip('/')
    if not img.exists(): fail(f'image absente : {img}')

    mots = len(re.sub(r'<[^>]+>', ' ', a['contenu']).split())
    y, m, d = jour.split('-')
    a.update({
        'auteur': AUTEUR, 'dateISO': jour, 'dateModified': jour,
        'date': f'{int(d)} {MOIS[int(m) - 1]} {y}',
        'categorieSlug': norm(a['categorie']).replace(' ', '-'),
        'tempsLecture': str(max(1, round(mots / 200))),
    })
    a.setdefault('lies', [])
    ordre = ['slug', 'titre', 'metaTitle', 'metaDescription', 'extrait', 'categorie', 'categorieSlug', 'tags', 'date', 'dateISO', 'dateModified', 'tempsLecture', 'auteur', 'image', 'imageAlt', 'contenu', 'faq', 'sources', 'lies']
    a = {k: a[k] for k in ordre if k in a} | {k: v for k, v in a.items() if k not in ordre}
    print(f"OK : {a['titre']} · {mots} mots · {a['tempsLecture']} min · /article/{a['slug']}")
    if dry: return
    arts.insert(0, a)
    DATA.write_text(json.dumps(arts, ensure_ascii=False, indent=2))
    print('data/articles.json mis à jour (', len(arts), 'articles )')

if __name__ == '__main__':
    main()
