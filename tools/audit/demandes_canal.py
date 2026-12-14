"""Demandes réelles par canal (admin LUNICAR) : Google naturel, ChatGPT / IA, pub, autres, par semaine.

Identifiant lu dans le Trousseau macOS (élément « lunicar-admino », compte = identifiant, mot de passe = secret).
Rien n'est affiché ni écrit en clair ; le jeton n'est gardé qu'en mémoire.
Pour ajouter l'élément sur un Mac : double-cliquer lunicar-audit/outils/ajouter-identifiant-admin.command.

    python3 tools/audit/demandes_canal.py
"""
import collections
import datetime as dt
import json
import subprocess
import sys
import urllib.request

sys.path.insert(0, __import__('os').path.dirname(__file__))
from commun import ecrire, tableau  # noqa: E402

BASE = 'https://lunicar.fr'
LIBELLES = {'google': 'Google naturel', 'ia': 'ChatGPT / IA', 'pub': 'Google Ads', 'pub_ia': 'ChatGPT Ads',
            'autres': 'Autres', 'inconnu': 'Inconnu'}


def trousseau():
    def lire(*args):
        r = subprocess.run(['security', 'find-generic-password', '-s', 'lunicar-admino', *args],
                           capture_output=True, text=True)
        return r.returncode, r.stdout
    code, sortie = lire()
    if code:
        return None, None
    compte = next((l.split('=', 1)[1].strip().strip('"') for l in sortie.splitlines() if '"acct"' in l), None)
    code, mdp = lire('-w')
    return compte, (mdp.rstrip('\n') if not code else None)


def appel(chemin, jeton=None, corps=None):
    req = urllib.request.Request(BASE + chemin, data=json.dumps(corps).encode() if corps else None,
                                 headers={'Content-Type': 'application/json', 'User-Agent': 'LunicarAudit/1.0',
                                          **({'Authorization': 'Bearer ' + jeton} if jeton else {})})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def date_demande(d):
    for k in ('created_at', 'date', 'cree_le'):
        v = d.get(k) or (d.get('data') or {}).get(k)
        if v:
            try:
                return dt.datetime.fromisoformat(str(v).replace('Z', '+00:00')).date()
            except ValueError:
                pass
    return None


def main():
    compte, mdp = trousseau()
    print('## Demandes réelles par canal (admin)\n')
    if not compte or not mdp:
        print("Élément « lunicar-admino » absent du Trousseau de ce Mac : section non calculée. "
              "Double-cliquer `lunicar-audit/outils/ajouter-identifiant-admin.command` pour l'ajouter.")
        return
    jeton = appel('/api/admin/login', corps={'identifiant': compte, 'password': mdp}).get('token')
    mdp = None
    demandes = appel('/api/admin/demandes', jeton)
    aujourd_hui = dt.date.today()
    debut = aujourd_hui - dt.timedelta(days=27)
    semaines = collections.OrderedDict()
    for i in range(4):
        lundi = debut + dt.timedelta(days=7 * i)
        semaines[lundi] = collections.Counter()
    total = collections.Counter()
    for d in demandes:
        j = date_demande(d)
        if not j or j < debut or j > aujourd_hui:
            continue
        c = d.get('canal') or 'inconnu'
        total[c] += 1
        semaines[debut + dt.timedelta(days=7 * min(3, (j - debut).days // 7))][c] += 1
    canaux = [c for c in LIBELLES if total[c]] or list(LIBELLES)
    lignes = [[f"{l:%d/%m} → {l + dt.timedelta(days=6):%d/%m}"] + [str(s[c]) for c in canaux] + [str(sum(s.values()))]
              for l, s in semaines.items()]
    lignes.append(['**28 j**'] + [f"**{total[c]}**" for c in canaux] + [f"**{sum(total.values())}**"])
    print(tableau(lignes, ['Semaine'] + [LIBELLES[c] for c in canaux] + ['Total']))
    ecrire('demandes_canal.json', {'du': str(debut), 'au': str(aujourd_hui), 'total': dict(total),
                              'semaines': {str(k): dict(v) for k, v in semaines.items()}})


if __name__ == '__main__':
    main()
