// Échange avec l'admin yakservices.fr (même société) : LUNICAR est la référence pour le parc (achats, dépenses,
// travaux, cartes grises), yakservices le relit à chaque ouverture. Seule écriture dans l'autre sens : la vente
// enregistrée sur yakservices (facture) passe la voiture « vendue » ici.
// Accès par la clé partagée YAK_SYNC_KEY (en-tête x-yak-sync), jamais par le mot de passe admin.
const crypto = require('crypto');
const express = require('express');
const compta = require('./compta');
const store = require('./store');
const vente = require('./vente');

const plaque = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const CG = ['immatriculation', 'vin', 'date_immatriculation', 'type_version', 'genre', 'denomination', 'numero_formule', 'kilometrage'];

function autorise(req) {
    const cle = process.env.YAK_SYNC_KEY || '', recue = String(req.get('x-yak-sync') || '');
    if (cle.length < 24 || recue.length !== cle.length) return false;
    return crypto.timingSafeEqual(Buffer.from(cle), Buffer.from(recue));
}

module.exports = function syncYak() {
    const r = express.Router();
    r.use('/api/sync/yak', express.json({ limit: '50kb' }), (req, res, next) => autorise(req) ? next() : res.status(403).json({ error: 'Accès refusé' }));

    // Le parc tel qu'il est dans LUNICAR (lecture brute, sans calcul de marché : rapide).
    r.get('/api/sync/yak/parc', async (req, res) => {
        try {
            const c = await store.lireReglage('compta', null) || {};
            const vehicules = await Promise.all((c.vehicules || []).filter(v => !['prospect', 'perdu'].includes(v.statut)).map(async v => {
                const p = await vente.preparer(v).catch(() => null), ve = (p && p.vehicule) || {};
                return { ...v, statut: v.statut === 'stock' ? 'preparation' : v.statut, carte_grise: Object.fromEntries(CG.map(k => [k, ve[k] || ''])) };
            }));
            res.json({ vehicules, depenses: c.depenses || [], lu_le: new Date().toISOString() });
        } catch (e) { console.error('[sync-yak] parc', e); res.status(500).json({ error: 'Lecture impossible' }); }
    });

    // Étape changée sur yakservices : vente (facture, prix et date) ou voiture remise en vente / en préparation.
    const STATUT = { vendu: 'vendu', pret: 'en_vente', preparation: 'preparation' };
    r.post(['/api/sync/yak/vente', '/api/sync/yak/statut'], async (req, res) => {
        try {
            const b = req.body || {};
            const c = await store.lireReglage('compta', null) || {};
            const v = (c.vehicules || []).find(x => plaque(x.plaque) && plaque(x.plaque) === plaque(b.plaque));
            if (!v) return res.status(404).json({ error: 'Voiture inconnue dans LUNICAR' });
            const maj = { statut: STATUT[b.etape] || 'vendu' };
            if (maj.statut === 'vendu' && Number(b.prix_vente) > 0) maj.prix_vente = Number(b.prix_vente);
            if (maj.statut === 'vendu' && /^\d{4}-\d{2}-\d{2}$/.test(String(b.date_vente || ''))) maj.date_vente = b.date_vente;
            await compta.majVehicule(v.id, maj);
            console.log(`[sync-yak] ${maj.statut} ${v.plaque} ${maj.prix_vente || ''} ${maj.date_vente || ''} (facture ${b.facture || '?'})`);
            res.json({ ok: true, id: v.id });
        } catch (e) { console.error('[sync-yak] vente', e); res.status(400).json({ error: e.message || 'Erreur' }); }
    });
    return r;
};
