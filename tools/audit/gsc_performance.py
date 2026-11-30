"""Search Console : lecture « performance » qui complète gsc_marque (30/11/2026).

    python3 tools/audit/gsc_performance.py          # 90 jours finissant avant-hier
    AUDIT_JOURS_PERF=28 python3 tools/audit/gsc_performance.py

Ce que gsc_marque ne montre pas :
- la part des clics sur requêtes ANONYMISÉES (longue traîne masquée par Google) : le CTR global n'a de sens
  qu'en séparant marque / hors marque visible / anonymisé ;
- les anomalies de CTR : requêtes bien placées (position <= 10) avec beaucoup d'impressions et (presque) pas de clic
  → titre / meta description / intention à revoir (ex. « reprise jeep », position 5, 1 088 impressions, 0 clic) ;
- les pages qui consomment des impressions sans clic (position > 20) → à pousser par liens ou à ne pas prioriser ;
- les pages qui convertissent déjà (CTR >= 3 %, position <= 20) → modèles à reproduire (villes moyennes, situations) ;
- la performance par famille de pages « situation » et « article » sur la période longue.
"""
import os

from commun import MARQUE, agreger, ecrire, fenetres, gsc, tableau, type_page

JOURS = int(os.environ.get('AUDIT_JOURS_PERF', 90))
court = lambda u: u.replace('https://www.lunicar.fr', '').replace('https://lunicar.fr', '') or '/'


def principal():
    debut, fin, _, _ = fenetres(JOURS)
    total = agreger(gsc(debut, fin, ['date']))
    req = gsc(debut, fin, ['query'])
    pages = gsc(debut, fin, ['page'])

    marque = [r for r in req if MARQUE.search(r['keys'][0])]
    hm = [r for r in req if not MARQUE.search(r['keys'][0])]
    cm, im, _ = agreger(marque)
    ch, ih, _ = agreger(hm)
    ca, ia = total[0] - cm - ch, total[1] - im - ih
    ctr = lambda c, i: f'{100 * c / i:.1f} %' if i else '—'
    repartition = [
        ['Total', total[0], total[1], ctr(total[0], total[1])],
        ['Marque', cm, im, ctr(cm, im)],
        ['Hors marque (requêtes visibles)', ch, ih, ctr(ch, ih)],
        ['Anonymisé (longue traîne masquée)', ca, ia, ctr(ca, ia)],
    ]

    anomalies = sorted([r for r in hm if r['position'] <= 10 and r['impressions'] >= 50 and r['ctr'] < 0.01],
                       key=lambda r: -r['impressions'])[:20]
    gaspillage = sorted([r for r in pages if r['impressions'] >= 500 and r['position'] > 20 and r['ctr'] < 0.005],
                        key=lambda r: -r['impressions'])[:20]
    gagnantes = sorted([r for r in pages if r['clicks'] >= 3 and r['ctr'] >= 0.03 and r['position'] <= 20 and court(r['keys'][0]) != '/'],
                       key=lambda r: -r['clicks'])[:25]

    familles = {}
    for r in pages:
        a = familles.setdefault(type_page(r['keys'][0]), [0, 0, 0, 0.0])
        a[0] += 1; a[1] += r['clicks']; a[2] += r['impressions']; a[3] += r['position'] * r['impressions']
    familles_l = sorted(([k, a[0], a[1], a[2], ctr(a[1], a[2]), round(a[3] / a[2], 1) if a[2] else 0]
                         for k, a in familles.items()), key=lambda x: -x[2])

    ligne_q = lambda r: [r['keys'][0], r['clicks'], r['impressions'], ctr(r['clicks'], r['impressions']), round(r['position'], 1)]
    ligne_p = lambda r: [court(r['keys'][0]), r['clicks'], r['impressions'], ctr(r['clicks'], r['impressions']), round(r['position'], 1)]
    res = {
        'fenetre': [str(debut), str(fin)], 'repartition': repartition,
        'anomalies_ctr': [ligne_q(r) for r in anomalies], 'pages_gaspillage': [ligne_p(r) for r in gaspillage],
        'pages_gagnantes': [ligne_p(r) for r in gagnantes], 'familles': familles_l,
    }
    ecrire('gsc_performance.json', res)

    md = f"## Search Console — performance {debut} → {fin} ({JOURS} j)\n\n"
    md += '### D\'où viennent les clics\n' + tableau(repartition, ['', 'Clics', 'Impressions', 'CTR'])
    md += ("\nLe CTR global mélange la marque (très cliquée), le hors-marque visible et la longue traîne anonymisée. "
           "Un CTR faible sur des requêtes en position > 20 est un problème de **position**, pas de titre.\n")
    md += '\n### Anomalies de CTR : position ≤ 10, ≥ 50 impressions, CTR < 1 % → revoir titre, description ou intention\n'
    md += tableau(res['anomalies_ctr'], ['Requête', 'Clics', 'Impressions', 'CTR', 'Position']) if anomalies else 'Aucune.\n'
    md += '\n### Pages qui gagnent déjà (≥ 3 clics, CTR ≥ 3 %, position ≤ 20) → modèles à reproduire\n'
    md += tableau(res['pages_gagnantes'], ['Page', 'Clics', 'Impressions', 'CTR', 'Position']) if gagnantes else 'Aucune.\n'
    md += '\n### Impressions sans clic (≥ 500 impressions, position > 20) → liens / maillage, ou ne pas prioriser\n'
    md += tableau(res['pages_gaspillage'], ['Page', 'Clics', 'Impressions', 'CTR', 'Position']) if gaspillage else 'Aucune.\n'
    md += '\n### Familles de pages (période longue)\n' + tableau(familles_l, ['Famille', 'Pages', 'Clics', 'Impressions', 'CTR', 'Position'])
    print(md)


if __name__ == '__main__':
    principal()
