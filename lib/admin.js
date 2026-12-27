// API de l'espace admin (/admino) : demandes, suivi, estimations, photos par dossier, import Gmail.
const express = require('express');
const multer = require('multer');
const archiver = require('archiver');
const store = require('./store');
const estimation = require('./estimation');
const gmail = require('./gmail-import');
const fichePlaque = require('./vehicule');
const assistant = require('./assistant');
const relances = require('./relances');
const push = require('./push');
const compta = require('./compta');
const calendrier = require('./calendrier');
const ocr = require('./ocr');
const cession = require('./cession');
const vente = require('./vente');
const contact = require('./contact-client');
const veille = require('./veille');
const annonces = require('./annonces');
const boite = require('./boite');
const boiteIa = require('./boite-ia');
const { origine, canal } = require('./origine');
const dossier = require('./dossier');
const banque = require('./banque');

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 15 * 1024 * 1024, files: 30 },
    fileFilter: (req, f, cb) => cb(null, /^(image\/|application\/pdf)/.test(f.mimetype))
});

// Médias du dossier de vente (vidéo moteur comprise) : limite plus haute, un fichier à la fois.
const media = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 120 * 1024 * 1024, files: 1 },
    fileFilter: (req, f, cb) => cb(null, /^(image\/|video\/|application\/pdf)/.test(f.mimetype))
}).single('fichier');

// Pièces jointes des e-mails envoyés depuis l'admin (fiche demande, boîte mail) : 10 fichiers, 20 Mo au total.
// Tous types sauf les exécutables, que les messageries refusent de toute façon.
const EXECUTABLE = /\.(exe|bat|cmd|com|scr|msi|vbs|js|jar|ps1|sh|app|dmg|pkg)$/i;
const pjMail = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 20 * 1024 * 1024, files: 10 },
    fileFilter: (req, f, cb) => cb(null, !EXECUTABLE.test(f.originalname || ''))
}).array('pieces', 10);
const avecPj = fn => (req, res, next) => pjMail(req, res, e => e ? res.status(400).json({ error: e.code === 'LIMIT_FILE_SIZE' ? 'Pièce jointe trop lourde (20 Mo maximum).' : e.code === 'LIMIT_FILE_COUNT' ? '10 pièces jointes au maximum.' : e.message }) : fn(req, res, next));
// multer lit le nom en latin1 : on le remet en UTF-8 (accents des noms de fichiers).
function piecesJointes(req) {
    const l = (req.files || []).map(f => ({ nom: Buffer.from(f.originalname || 'piece', 'latin1').toString('utf8').slice(0, 120), contenu: f.buffer, type: f.mimetype || 'application/octet-stream' }));
    if (l.reduce((t, p) => t + p.contenu.length, 0) > 20 * 1024 * 1024) throw Object.assign(new Error('Pièces jointes trop lourdes : 20 Mo au total au maximum.'), { status: 400 });
    return l;
}

let importEnCours = null;

module.exports = function adminRouter(authAdmin) {
    const r = express.Router();
    r.use('/api/admin', authAdmin);
    const ok = fn => (req, res) => Promise.resolve(fn(req, res)).catch(e => {
        console.error('Admin :', e.message);
        res.status(e.status || 500).json({ error: e.message });
    });

    r.get('/api/admin/etat', ok(async (req, res) => {
        res.json({
            stockage: store.distant ? 'supabase' : store.disque ? 'disque' : 'local',
            estimation: estimation.etat(),
            email: !!(process.env.SMTP_USER && process.env.SMTP_PASS),
            sms: await require('./sms').etat(),
            telephone: (require('./config').SITE.phone || {}).display || '',
            technicien: { nom: require('./config').TECHNICIEN.nom, tel: (require('./config').TECHNICIEN.tel || {}).display || '' },
            conseiller: { tel: (require('./config').CONSEILLER.tel || {}).display || '' },
            import_gmail: { en_cours: !!importEnCours, dernier: await store.lireReglage('gmail_import', null) },
            statuts: store.STATUTS,
            resultats: Object.fromEntries(Object.entries(relances.RESULTATS).map(([k, v]) => [k, v.libelle])),
            aujourdhui: relances.aujourdhui()
        });
    }));

    // ---------------- Notifications de l'app iOS
    r.post('/api/admin/push', ok(async (req, res) => {
        await push.enregistrer((req.body || {}).token, { nom: (req.body || {}).nom });
        res.json({ success: true, actif: push.actif() });
    }));

    // ---------------- Demandes
    // Chaque demande porte son canal (pub, google, ia, autres, inconnu) pour le tableau de bord.
    r.get('/api/admin/demandes', ok(async (req, res) => res.json((await store.listerDemandes()).map(d => {
        const x = d.data || {};
        return { ...d, canal: canal(x), origine_txt: x.origine || (x.provenance || x.clic_ads ? origine(x) : '') };
    }))));

    r.get('/api/admin/demandes/:ref', ok(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        return d ? res.json(d) : res.status(404).json({ error: 'Demande introuvable' });
    }));

    // Suivi : statut, notes, offre faite, prix d'achat, prix retenus à la main. Chaque changement est historisé.
    // Contact ou offre : on relance le vendeur 4 jours ouvrés plus tard (le décompte repart à chaque échange).
    const programmer = (suivi, histo) => {
        // Un rappel convenu avec le client (date à venir) n'est pas écrasé par la relance automatique.
        if (suivi.rappel_convenu && String(suivi.rappel_le || '').slice(0, 10) >= relances.aujourdhui()) return;
        suivi.rappel_convenu = false; suivi.rappel_heure = '';
        suivi.rappel_le = relances.ajouterJoursOuvres(relances.aujourdhui(), relances.DELAI);
        histo.unshift({ date: new Date().toISOString(), quoi: `Relance programmée le ${suivi.rappel_le.split('-').reverse().join('/')}` });
    };

    // Correction des informations saisies par le client (véhicule, vendeur, adresse). Chaque changement est historisé.
    const INFOS = { marque: 'Marque', modele: 'Modèle', finition: 'Finition', motorisation: 'Motorisation', carrosserie_type: 'Carrosserie', vehicule: 'Titre', annee: 'Année', kilometrage: 'Kilométrage',
        carburant: 'Carburant', boite: 'Boîte', plaque: 'Plaque', vin: 'VIN', numero_formule: 'N° de formule', nom_titulaire: 'Titulaire de la carte grise',
        mecanique: 'État mécanique', carrosserie: 'Carrosserie', controle_technique: 'Contrôle technique', delai: 'Délai de vente', projet_achat: 'Autre voiture', cles: 'Clés', carnet: 'Carnet / factures', premiere_main: 'Première main', prenom: 'Prénom', nom: 'Nom', telephone: 'Téléphone', email: 'E-mail', adresse: 'Adresse', code_postal: 'Code postal', ville: 'Ville', prix_souhaite: 'Prix souhaité' };
    r.get('/api/admin/catalogue/marques', ok(async (req, res) => res.json(require('./catalogue').MARQUES)));
    r.get('/api/admin/catalogue/finitions', ok(async (req, res) => res.json(await require('./catalogue').finitions(req.query.marque, req.query.modele, req.query.annee))));
    r.patch('/api/admin/demandes/:ref/infos', ok(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        const b = req.body || {}, data = { ...d.data }, faites = [], maintenant = new Date().toISOString();
        for (const [k, lib] of Object.entries(INFOS)) {
            if (b[k] === undefined) continue;
            let v = String(b[k] == null ? '' : b[k]).trim().slice(0, k === 'adresse' ? 300 : 160);
            if (k === 'kilometrage' || k === 'prix_souhaite') v = v.replace(/[^\d]/g, '');
            if (k === 'plaque') v = v.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^([A-Z]{2})(\d{3})([A-Z]{2})$/, '$1-$2-$3');
            if (k === 'code_postal' && v && !/^\d{5}$/.test(v)) return res.status(400).json({ error: 'Code postal à 5 chiffres' });
            if (k === 'email' && v && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) return res.status(400).json({ error: 'Adresse e-mail invalide' });
            if (v === String(data[k] || '')) continue;
            faites.push(`${lib} : ${data[k] || '—'} → ${v || '—'}`);
            data.corrections = [...(data.corrections || []), { champ: k, avant: data[k] || '', apres: v, date: maintenant }].slice(-50);
            data[k] = v;
            if (k === 'telephone') delete data.telephone_intl;
        }
        if (!faites.length) return res.json(d);
        const suivi = { ...d.suivi, historique: [{ date: maintenant, quoi: `Infos corrigées : ${faites.join(' · ')}` }, ...((d.suivi || {}).historique || [])].slice(0, 300) };
        res.json(await store.majDemande(d.ref, { data, suivi }));
    }));

    r.patch('/api/admin/demandes/:ref', ok(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        const b = req.body || {};
        const suivi = { ...d.suivi };
        const histo = [...(suivi.historique || [])];
        const champs = {};
        // Une demande achetée ne change plus de statut (le suivi continue dans « Nos véhicules »).
        if (b.statut && d.statut === 'achetee' && b.statut !== 'achetee') return res.status(400).json({ error: 'Véhicule déjà acheté : le statut ne peut plus revenir en arrière' });
        if (b.statut && store.STATUTS[b.statut] && b.statut !== d.statut) {
            champs.statut = b.statut;
            histo.unshift({ date: new Date().toISOString(), quoi: `Statut : ${store.STATUTS[b.statut]}` });
            // Contact établi ou offre faite : relance automatique à J+4 ouvrés (sauf date choisie à la main).
            if (['contactee', 'offre'].includes(b.statut) && b.rappel_le === undefined) programmer(suivi, histo);
            if (!relances.ACTIFS.includes(b.statut)) suivi.rappel_le = '';
            if (b.statut === 'sans_suite' && !suivi.archivee) { suivi.archivee = true; histo.unshift({ date: new Date().toISOString(), quoi: 'Archivée' }); }
        }
        // Drapeau « À appeler » : la demande remonte en tête de liste jusqu'au prochain appel enregistré.
        if (typeof b.a_appeler === 'boolean' && b.a_appeler !== !!suivi.a_appeler) {
            suivi.a_appeler = b.a_appeler;
            histo.unshift({ date: new Date().toISOString(), quoi: b.a_appeler ? 'Marquée « À appeler »' : 'Drapeau « À appeler » retiré' });
        }
        // Favori (cœur) : commun à tous les appareils, reste posé jusqu'à ce qu'on le retire.
        if (typeof b.favori === 'boolean' && b.favori !== !!suivi.favori) {
            suivi.favori = b.favori;
            histo.unshift({ date: new Date().toISOString(), quoi: b.favori ? 'Ajoutée aux favoris' : 'Retirée des favoris' });
        }
        // Utilitaire marqué à la main : true / false, null = détection automatique.
        if (b.utilitaire !== undefined && (b.utilitaire === null || typeof b.utilitaire === 'boolean') && b.utilitaire !== (suivi.utilitaire ?? null)) {
            if (b.utilitaire === null) delete suivi.utilitaire; else suivi.utilitaire = b.utilitaire;
            histo.unshift({ date: new Date().toISOString(), quoi: b.utilitaire === true ? 'Marquée utilitaire' : b.utilitaire === false ? 'Marquée « pas un utilitaire »' : 'Utilitaire : détection automatique' });
        }
        const LIB = { offre: 'Offre faite', prix_achat: 'Prix d\'achat final', rappel_le: 'Relance prévue le', prix_manuel_max: 'Prix max retenu', prix_manuel_vente: 'Prix de vente retenu' };
        const lisible = (k, v) => !v ? 'effacé' : k === 'rappel_le' ? String(v).slice(0, 10).split('-').reverse().join('/') : `${Number(v).toLocaleString('fr-FR')} €`;
        if (b.rappel_le !== undefined && String(b.rappel_le || '').slice(0, 10) !== String(suivi.rappel_le || '').slice(0, 10)) { suivi.rappel_convenu = false; suivi.rappel_heure = ''; }
        for (const k of ['notes', 'offre', 'prix_achat', 'rappel_le', 'prix_manuel_max', 'prix_manuel_vente']) {
            if (b[k] === undefined) continue;
            const v = typeof b[k] === 'string' ? b[k].slice(0, 5000) : b[k];
            if (k !== 'notes' && String(v) !== String(suivi[k] || '')) histo.unshift({ date: new Date().toISOString(), quoi: `${LIB[k]}${k === 'rappel_le' ? '' : ' :'} ${lisible(k, v)}` });
            suivi[k] = v;
        }
        // Nouvelle offre saisie : statut « Offre faite » et relance à J+4 ouvrés (sauf date de relance changée à la main).
        const nouvelleOffre = b.offre !== undefined && String(b.offre || '') && String(b.offre) !== String((d.suivi || {}).offre || '');
        const rappelManuel = b.rappel_le !== undefined && String(b.rappel_le || '') !== String((d.suivi || {}).rappel_le || '').slice(0, 10);
        if (nouvelleOffre && ['nouvelle', 'contactee'].includes(champs.statut || d.statut)) {
            champs.statut = 'offre';
            histo.unshift({ date: new Date().toISOString(), quoi: `Statut : ${store.STATUTS.offre}` });
        }
        if (nouvelleOffre && relances.ACTIFS.includes(champs.statut || d.statut) && !rappelManuel) programmer(suivi, histo);
        suivi.historique = histo.slice(0, 300);
        const maj = await store.majDemande(d.ref, { ...champs, suivi });
        // Achetée : le véhicule entre dans la compta (une seule fois) ; le prix d'achat saisi ensuite le complète.
        const v = await compta.syncDemande(maj).catch(e => { console.error('Compta :', e.message); return null; });
        if (v && v.id && maj.statut === 'achetee' && b.prix_achat !== undefined && Number(b.prix_achat) && !Number(v.prix_achat)) await compta.majVehicule(v.id, { prix_achat: b.prix_achat }).catch(() => {});
        res.json(maj);
    }));

    // Analyse Sonar Pricing (Leboncoin Pro) + filtrage manuel des annonces concurrentes, rédigée hors du site
    // (voir la méthode « prix juste »). Stockée dans suivi.sonar, affichée sous l'analyse de prix existante.
    r.put('/api/admin/demandes/:ref/sonar', ok(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        const b = req.body || {};
        if (JSON.stringify(b).length > 60000) return res.status(400).json({ error: 'Analyse trop longue' });
        const n = v => Number(String(v == null ? '' : v).replace(/[^\d.-]/g, '')) || 0;
        const sonar = { ...b, date: b.date || new Date().toISOString(), prix_conseille: n(b.prix_conseille), plancher: n(b.plancher), achat_max: n(b.achat_max) };
        const suivi = { ...d.suivi, sonar };
        suivi.historique = [{ date: new Date().toISOString(), quoi: `Analyse Sonar : revente ${sonar.prix_conseille.toLocaleString('fr-FR')} €, achat max ${sonar.achat_max.toLocaleString('fr-FR')} €` }, ...(suivi.historique || [])].slice(0, 300);
        res.json(await store.majDemande(d.ref, { suivi }));
    }));

    // Note de suivi : ajoutée au fil (les notes ne s'écrasent plus).
    r.post('/api/admin/demandes/:ref/note', ok(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        const texte = String((req.body || {}).texte || '').trim().slice(0, 5000);
        if (!texte) return res.status(400).json({ error: 'Note vide' });
        const suivi = { ...d.suivi };
        const histo = [{ date: new Date().toISOString(), quoi: texte, type: 'note' }, ...(suivi.historique || [])];
        const champs = {};
        // Une note = un échange avec le vendeur : « Nouvelle » passe à « Contactée », et le décompte de relance repart à J+4 ouvrés.
        if (d.statut === 'nouvelle') {
            champs.statut = 'contactee';
            histo.unshift({ date: new Date().toISOString(), quoi: `Statut : ${store.STATUTS.contactee}` });
        }
        if (relances.ACTIFS.includes(champs.statut || d.statut) && !suivi.archivee) programmer(suivi, histo);
        suivi.historique = histo.slice(0, 300);
        res.json(await store.majDemande(d.ref, { ...champs, suivi }));
    }));

    // ---------------- E-mails au client (fil de conversation de la fiche). Rien ne part sans clic de l'admin.
    const essai = fn => async (req, res) => {
        try { await fn(req, res); } catch (e) {
            if (!e.status) console.error('E-mail client :', e.message);
            res.status(e.status || 500).json({ error: e.message });
        }
    };
    const fusionEmails = contact.fusionEmails;

    r.get('/api/admin/demandes/:ref/email', ok(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        res.json({ etat: contact.etat(), objet: contact.objetPar(d), modeles: contact.modeles(d), refus: contact.refus(d), signature: contact.signature(),
            email_valide: contact.emailValide(String((d.data || {}).email || '').trim()), limites: { objet: contact.LIMITE_OBJET, texte: contact.LIMITE_TEXTE } });
    }));

    // Message libre (modèles insérables côté interface). Un e-mail envoyé = un échange : « Nouvelle » passe à « Contactée », relance à J+4 ouvrés.
    r.post('/api/admin/demandes/:ref/email', avecPj(essai(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        const b = req.body || {};
        const m = await contact.envoyer(d, { objet: b.objet, texte: b.texte, type: b.renvoi ? 'renvoi' : /^confirmation/.test(String(b.type || '')) ? 'confirmation_rdv' : 'libre', cci: String(b.cci || '').trim(), cc: String(b.cc || '').trim(), pieces: piecesJointes(req) });
        const frais = (await store.lireDemande(d.ref)) || d;
        const suivi = { ...frais.suivi }, histo = [...(suivi.historique || [])], champs = {};
        suivi.emails = fusionEmails(suivi.emails, [m]);
        histo.unshift({ date: m.date, type: 'email', quoi: `E-mail envoyé au client : ${m.objet}${m.pieces ? ` (${m.pieces} pièce${m.pieces > 1 ? 's' : ''} jointe${m.pieces > 1 ? 's' : ''})` : ''}` });
        if (frais.statut === 'nouvelle') { champs.statut = 'contactee'; histo.unshift({ date: m.date, quoi: `Statut : ${store.STATUTS.contactee}` }); }
        if (relances.ACTIFS.includes(champs.statut || frais.statut) && !suivi.archivee) programmer(suivi, histo);
        suivi.historique = histo.slice(0, 300);
        res.json(await store.majDemande(d.ref, { ...champs, suivi }));
    })));

    // Confirmation de rendez-vous en un envoi : e-mail long au client + SMS court au client + SMS au technicien.
    // Chaque canal part indépendamment ; on rend compte de ce qui est parti et de ce qui a échoué.
    r.post('/api/admin/demandes/:ref/confirmation', essai(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        const b = req.body || {}, sms = require('./sms'), tech = require('./config').TECHNICIEN;
        // Chaque envoi est enveloppé DÈS sa création : une promesse rejetée sans gestionnaire ferait tomber le serveur.
        const tenter = fn => { try { return Promise.resolve().then(fn).then(v => ({ ok: true, v }), e => ({ ok: false, erreur: e.message })); } catch (e) { return Promise.resolve({ ok: false, erreur: e.message }); } };
        const [mail, smsC, smsT] = await Promise.all([
            tenter(() => { if (!b.mail) throw new Error('non demandé'); if (!(d.data || {}).email) throw new Error('pas d\'adresse e-mail'); return contact.envoyer(d, { objet: b.objet, texte: b.mail, type: 'confirmation_rdv' }); }),
            tenter(() => { if (!b.sms) throw new Error('non demandé'); return sms.envoyer((d.data || {}).telephone, b.sms); }),
            tenter(() => { if (!b.sms_tech) throw new Error('non demandé'); if (!tech.tel) throw new Error('numéro du technicien non configuré'); return sms.envoyer(tech.tel.display, b.sms_tech); })
        ]);
        const R = { mail, sms: smsC, tech: smsT };
        const frais = (await store.lireDemande(d.ref)) || d;
        const suivi = { ...frais.suivi }, histo = [...(suivi.historique || [])], champs = {}, maintenant = new Date().toISOString();
        if (R.mail.ok) { suivi.emails = fusionEmails(suivi.emails, [R.mail.v]); histo.unshift({ date: R.mail.v.date, type: 'email', quoi: `E-mail envoyé au client : ${R.mail.v.objet}` }); }
        if (R.sms.ok) { suivi.sms = [{ ...R.sms.v, type: 'confirmation_rdv' }, ...(suivi.sms || [])].slice(0, 50); histo.unshift({ date: R.sms.v.date, type: 'sms', quoi: 'SMS envoyé au client : confirmation du rendez-vous', texte: R.sms.v.texte }); }
        if (R.tech.ok) { suivi.sms = [{ ...R.tech.v, type: 'technicien' }, ...(suivi.sms || [])].slice(0, 50); histo.unshift({ date: R.tech.v.date, type: 'sms', quoi: 'SMS envoyé au technicien : rendez-vous transmis', texte: R.tech.v.texte }); }
        if ((R.mail.ok || R.sms.ok) && suivi.rdv) suivi.rdv = { ...suivi.rdv, confirme_le: maintenant };
        if ((R.mail.ok || R.sms.ok) && frais.statut === 'nouvelle') { champs.statut = 'contactee'; histo.unshift({ date: maintenant, quoi: `Statut : ${store.STATUTS.contactee}` }); }
        suivi.historique = histo.slice(0, 300);
        const maj = (R.mail.ok || R.sms.ok || R.tech.ok) ? await store.majDemande(d.ref, { ...champs, suivi }) : frais;
        res.json({ demande: maj, resultats: { mail: { ok: R.mail.ok, erreur: R.mail.erreur }, sms: { ok: R.sms.ok, erreur: R.sms.erreur }, tech: { ok: R.tech.ok, erreur: R.tech.erreur } } });
    }));

    // Estimation de reprise envoyée au client (SMS et/ou e-mail) après un échange : la fourchette envoyée est
    // historisée dans suivi.estimations_envoyees pour la retrouver au prochain contact.
    r.post('/api/admin/demandes/:ref/estimation-envoi', essai(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        const b = req.body || {}, sms = require('./sms');
        const min = Math.round(Number(b.min) || 0), max = Math.round(Number(b.max) || 0);
        if (!min || !max || min > max) return res.status(400).json({ error: 'Montant invalide : indiquez un prix, ou une fourchette dont le « de » est inférieur ou égal au « à ».' });
        if (!b.sms && !b.mail) return res.status(400).json({ error: 'Choisissez le SMS, l\'e-mail ou les deux.' });
        const tenter = fn => { try { return Promise.resolve().then(fn).then(v => ({ ok: true, v }), e => ({ ok: false, erreur: e.message })); } catch (e) { return Promise.resolve({ ok: false, erreur: e.message }); } };
        const [mail, smsC] = await Promise.all([
            tenter(() => { if (!b.mail) throw new Error('non demandé'); if (!(d.data || {}).email) throw new Error('pas d\'adresse e-mail'); return contact.envoyer(d, { objet: b.objet || 'Votre estimation LUNICAR', texte: b.mail, type: 'estimation' }); }),
            tenter(() => { if (!b.sms) throw new Error('non demandé'); if (!(d.data || {}).telephone) throw new Error('pas de téléphone'); return sms.envoyer((d.data || {}).telephone, b.sms); })
        ]);
        const R = { mail, sms: smsC };
        if (!R.mail.ok && !R.sms.ok) return res.status(502).json({ error: [b.mail && 'E-mail : ' + R.mail.erreur, b.sms && 'SMS : ' + R.sms.erreur].filter(Boolean).join(' · ') });
        const frais = (await store.lireDemande(d.ref)) || d;
        const suivi = { ...frais.suivi }, histo = [...(suivi.historique || [])], champs = {}, maintenant = new Date().toISOString();
        const fmt = v => v.toLocaleString('fr-FR') + ' €';
        const canaux = [R.sms.ok && 'SMS', R.mail.ok && 'e-mail'].filter(Boolean);
        if (R.mail.ok) suivi.emails = fusionEmails(suivi.emails, [R.mail.v]);
        if (R.sms.ok) suivi.sms = [{ ...R.sms.v, type: 'estimation' }, ...(suivi.sms || [])].slice(0, 50);
        suivi.estimations_envoyees = [{ id: require('crypto').randomUUID(), date: maintenant, min, max, canaux, prix_max: Math.round(Number(b.prix_max) || 0) || null }, ...(suivi.estimations_envoyees || [])].slice(0, 30);
        histo.unshift({ date: maintenant, type: R.sms.ok ? 'sms' : 'email', quoi: `Estimation envoyée au client (${canaux.join(' + ')}) : ${min === max ? fmt(min) : `${fmt(min)} – ${fmt(max)}`}`, texte: R.sms.ok ? R.sms.v.texte : undefined });
        if (frais.statut === 'nouvelle') { champs.statut = 'contactee'; histo.unshift({ date: maintenant, quoi: `Statut : ${store.STATUTS.contactee}` }); }
        if (relances.ACTIFS.includes(champs.statut || frais.statut) && !suivi.archivee) programmer(suivi, histo);
        suivi.historique = histo.slice(0, 300);
        const maj = await store.majDemande(d.ref, { ...champs, suivi });
        res.json({ demande: maj, resultats: { mail: { ok: R.mail.ok, erreur: R.mail.erreur }, sms: { ok: R.sms.ok, erreur: R.sms.erreur } } });
    }));

    // Lien public de la demande (comme une annonce Leboncoin) ; les photos se préparent (plaques floutées) en tâche de fond.
    r.get('/api/admin/demandes/:ref/partage', essai(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        const P = require('./partage');
        P.preparer(d).catch(() => {});
        res.json({ url: await P.lien(d.ref), texte: P.resume(d.data || {}), photos: P.photosVehicule(d).length });
    }));

    // Liens propres à la demande, envoyés au client par SMS : photo de la carte grise, photos de la voiture.
    r.get('/api/admin/demandes/:ref/liens', essai(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        res.json(await require('./envoi-client').liens(d.ref));
    }));

    // SMS de test vers un numéro interne (pour voir ce que reçoit le client) : rien n'est historisé sur une fiche.
    r.post('/api/admin/sms/test', essai(async (req, res) => {
        const b = req.body || {};
        res.json(await require('./sms').envoyer(b.tel, b.texte));
    }));

    // Statut de remise d'un SMS de la fiche (interroge OVH, garde le dernier état dans suivi.sms).
    r.get('/api/admin/demandes/:ref/sms/:id/statut', essai(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        const m = ((d.suivi || {}).sms || []).find(s => s.id === req.params.id);
        if (!m) return res.status(404).json({ error: 'SMS introuvable dans la fiche' });
        const st = await require('./sms').statut(m.job);
        if (st.etat !== 'inconnu' && (m.remise || {}).etat !== st.etat) {
            const frais = (await store.lireDemande(d.ref)) || d;
            const suivi = { ...frais.suivi, sms: ((frais.suivi || {}).sms || []).map(s => s.id === m.id ? { ...s, remise: { etat: st.etat, libelle: st.libelle, le: new Date().toISOString() } } : s) };
            await store.majDemande(d.ref, { suivi });
        }
        res.json(st);
    }));
    r.get('/api/admin/sms/derniers', essai(async (req, res) => res.json(await require('./sms').derniers(Number(req.query.n) || 10))));

    // SMS au client via OVH (confirmation de rendez-vous ou message libre), historisé dans la fiche.
    r.post('/api/admin/demandes/:ref/sms', essai(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        const b = req.body || {};
        const m = await require('./sms').envoyer((d.data || {}).telephone, b.texte);
        const DEMANDES = { demande_carte_grise: 'demande de la carte grise', demande_photos: 'demande de photos', injoignable: 'appel sans réponse, rappel demandé au conseiller', avis_google: 'demande d\'avis Google' };
        m.type = /^confirmation/.test(String(b.type || '')) ? 'confirmation_rdv' : DEMANDES[b.type] ? b.type : 'libre';
        const frais = (await store.lireDemande(d.ref)) || d;
        const suivi = { ...frais.suivi }, histo = [...(suivi.historique || [])], champs = {};
        suivi.sms = [m, ...(suivi.sms || [])].slice(0, 50);
        histo.unshift({ date: m.date, type: 'sms', quoi: `SMS envoyé au client${m.type === 'confirmation_rdv' ? ' : confirmation du rendez-vous' : DEMANDES[m.type] ? ' : ' + DEMANDES[m.type] : ''}`, texte: m.texte });
        if (frais.statut === 'nouvelle') { champs.statut = 'contactee'; histo.unshift({ date: m.date, quoi: `Statut : ${store.STATUTS.contactee}` }); }
        suivi.historique = histo.slice(0, 300);
        res.json(await store.majDemande(d.ref, { ...champs, suivi }));
    }));

    // Aperçu d'un message à des adresses internes (rien n'est historisé, le statut ne bouge pas).
    r.post('/api/admin/demandes/:ref/email/apercu', avecPj(essai(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        const b = req.body || {};
        res.json(await contact.apercu(d, { objet: b.objet, texte: b.texte, a: b.a, pieces: piecesJointes(req) }));
    })));

    // « Pas intéressé » : e-mail de refus (texte relu et modifiable), puis statut « Sans suite ».
    // Si l'e-mail ne part pas, rien ne change, sauf choix explicite « marquer sans envoyer » (sans_envoi).
    // Fusion des doublons à la demande (sinon automatique toutes les 15 min, après 30 min pour laisser arriver les photos).
    r.post('/api/admin/doublons/fusionner', essai(async (req, res) => {
        const l = await require('./doublons').fusionnerTout({ ageMin: 5 });
        res.json({ fusions: l.map(f => ({ garde: f.garde, supprimees: f.supprimees })) });
    }));
    r.post('/api/admin/demandes/:ref/pas-interesse', essai(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        if (d.statut === 'achetee') return res.status(400).json({ error: 'Véhicule déjà acheté : il ne peut plus passer « Sans suite »' });
        const b = req.body || {};
        const m = null; // plus aucun e-mail de refus (décision du 14/12/2026)
        const frais = (await store.lireDemande(d.ref)) || d;
        const suivi = { ...frais.suivi }, histo = [...(suivi.historique || [])], champs = {}, maintenant = new Date().toISOString();
        if (m) {
            suivi.emails = fusionEmails(suivi.emails, [m]);
            histo.unshift({ date: m.date, type: 'email', quoi: `E-mail de refus envoyé au client : ${m.objet}` });
        }
        histo.unshift({ date: maintenant, quoi: m ? 'Pas intéressé : véhicule non retenu, client prévenu par e-mail' : 'Pas intéressé : véhicule non retenu, classée sans e-mail au client' });
        if (frais.statut !== 'sans_suite') { champs.statut = 'sans_suite'; histo.unshift({ date: maintenant, quoi: `Statut : ${store.STATUTS.sans_suite}` }); }
        if (suivi.rdv && suivi.rdv.statut === 'prevu') {
            suivi.rdv = { ...suivi.rdv, statut: 'annule', motif: 'Véhicule non retenu', maj: maintenant };
            histo.unshift({ date: maintenant, quoi: 'Rendez-vous annulé (véhicule non retenu)' });
        }
        suivi.motif_fin = 'non_retenue';
        suivi.rappel_le = ''; suivi.a_appeler = false;
        // Sans suite = archivée (sort de la liste de travail, reste dans « Archivées »).
        if (!suivi.archivee) { suivi.archivee = true; histo.unshift({ date: maintenant, quoi: 'Archivée' }); }
        suivi.historique = histo.slice(0, 300);
        const maj = await store.majDemande(d.ref, { ...champs, suivi });
        await compta.syncDemande(maj).catch(e => console.error('Compta :', e.message));
        res.json(maj);
    }));

    // Réponses du client : lues dans la boîte IMAP de contact et ajoutées au fil (sans doublon).
    r.post('/api/admin/demandes/:ref/email/reponses', essai(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        const recus = await contact.lireReponses(d);
        const frais = (await store.lireDemande(d.ref)) || d;
        const avant = (frais.suivi || {}).emails || [];
        const dejaLa = new Set(avant.map(m => m.id || m.message_id));
        // Pièces jointes des nouvelles réponses (carte grise, photos…) → photos de la demande, carte grise lue et fiche complétée.
        const fichiers = [];
        for (const m of recus) { if (!dejaLa.has(m.id) && !dejaLa.has(m.message_id)) fichiers.push(...(m.fichiers || [])); delete m.fichiers; }
        const pj = fichiers.length ? await require('./carte-grise').traiterPieces(d.ref, fichiers, { origine: 'réponse e-mail du client' }).catch(e => { console.error('Pièces jointes :', e.message); return { photos: 0 }; }) : { photos: 0 };
        const ajoutees = fichiers.slice(0, pj.photos).map(f => f.nom);
        const apres = (await store.lireDemande(d.ref)) || frais;
        const emails = fusionEmails(avant, recus);
        const nouveaux = emails.length - avant.length;
        const suivi = { ...apres.suivi, emails, reponses_lues: new Date().toISOString() };
        if (nouveaux) suivi.historique = [{ date: new Date().toISOString(), type: 'email', quoi: `${nouveaux} réponse${nouveaux > 1 ? 's' : ''} du client récupérée${nouveaux > 1 ? 's' : ''}` }, ...(suivi.historique || [])].slice(0, 300);
        res.json({ ...(await store.majDemande(d.ref, { suivi })), nouveaux, pieces: pj.photos, carte_grise: !!pj.carte_grise });
    }));

    // ---------------- Rendez-vous (fixé au téléphone : date, heure, lieu, prix convenu, qui y va)
    const jj = iso => String(iso || '').slice(0, 10).split('-').reverse().join('/');
    const AVEC = { abdoul: 'Abdoul-Khader', youssouf: 'Youssouf', deux: 'Les deux' };
    // Assistant de planification : meilleurs jours pour la visite (Youssouf), en regroupant avec les visites prévues.
    r.get('/api/admin/demandes/:ref/planning', ok(async (req, res) => { res.json(await require('./planning').suggerer(req.params.ref, { lat: req.query.lat, lon: req.query.lon })); }));
    // Temps de route réel entre deux points (pour caler un rendez-vous après un autre).
    r.get('/api/admin/trajet', ok(async (req, res) => {
        const [la, lo] = String(req.query.de || '').split(','), [lb, lob] = String(req.query.a || '').split(',');
        if (!Number(la) || !Number(lo) || !Number(lb) || !Number(lob)) return res.status(400).json({ error: 'Coordonnées manquantes' });
        res.json(await require('./deplacement').trajet({ lat: la, lon: lo }, { lat: lb, lon: lob }));
    }));
    // Carte de France : rendez-vous prévus, voitures achetées à récupérer, binômes possibles.
    r.get('/api/admin/demandes/:ref/agenda', ok(async (req, res) => res.json(await require('./planning').agenda(String(req.params.ref).toUpperCase(), String(req.query.lundi || ''))))); 
    r.get('/api/admin/carte', ok(async (req, res) => res.json(await require('./planning').carte())));

    r.post('/api/admin/demandes/:ref/rdv', ok(async (req, res) => {
        require('./planning').invalider();
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        const b = req.body || {};
        if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date || '') || !/^\d{2}:\d{2}$/.test(b.heure || '')) return res.status(400).json({ error: 'Date et heure du rendez-vous obligatoires' });
        const suivi = { ...d.suivi }, histo = [...(suivi.historique || [])], champs = {}, maintenant = new Date().toISOString();
        const avant = suivi.rdv && suivi.rdv.statut === 'prevu' ? suivi.rdv : null;
        // Fourchette annoncée au vendeur (le prix définitif se fixe sur place, selon l'état constaté).
        const eurN = v => Math.max(0, Math.round(Number(String(v || '').replace(',', '.').replace(/[^\d.]/g, '')) || 0));
        let pmin = eurN(b.prix_min), pmax = eurN(b.prix_max);
        if (!pmin && !pmax && b.prix) pmin = pmax = eurN(b.prix);
        if (pmin && pmax && pmin > pmax) [pmin, pmax] = [pmax, pmin];
        if (!pmax) pmax = pmin; if (!pmin) pmin = pmax;
        const prix = pmax;
        const fourch = pmin && pmax ? (pmin === pmax ? `${pmin.toLocaleString('fr-FR')} €` : `${pmin.toLocaleString('fr-FR')} – ${pmax.toLocaleString('fr-FR')} €`) : '';
        suivi.rdv = {
            date: b.date, heure: b.heure, duree: Math.min(240, Math.max(15, parseInt(b.duree, 10) || 45)),
            lieu: String(b.lieu || '').trim().slice(0, 300), prix, prix_min: pmin, prix_max: pmax, avec: AVEC[b.avec] ? b.avec : 'youssouf',
            note: String(b.note || '').trim().slice(0, 1000), statut: 'prevu', cree_le: avant ? avant.cree_le : maintenant, maj: maintenant
        };
        histo.unshift({ date: maintenant, quoi: `${avant ? 'Rendez-vous déplacé' : 'Rendez-vous fixé'} : ${jj(b.date)} à ${b.heure}${fourch ? ` · ${pmin === pmax ? 'prix annoncé' : 'fourchette annoncée'} ${fourch}` : ''}` });
        if (!['achetee'].includes(d.statut) && d.statut !== 'rdv') { champs.statut = 'rdv'; histo.unshift({ date: maintenant, quoi: `Statut : ${store.STATUTS.rdv}` }); }
        // Appel de confirmation la veille (jour ouvré), plus de relance automatique d'ici là.
        const veille = (() => { let x = new Date(b.date + 'T12:00:00Z'); do { x = new Date(x.getTime() - 864e5); } while (!relances.ouvre(x.toISOString().slice(0, 10))); return x.toISOString().slice(0, 10); })();
        suivi.rappel_le = veille >= relances.aujourdhui() ? veille : '';
        suivi.a_appeler = false;
        suivi.historique = histo.slice(0, 300);
        const maj = await store.majDemande(d.ref, { ...champs, suivi });
        await compta.syncDemande(maj).catch(e => console.error('Compta :', e.message));
        res.json(maj);
    }));

    // Rendez-vous fait (voiture achetée ou non) ou annulé.
    r.patch('/api/admin/demandes/:ref/rdv', ok(async (req, res) => {
        require('./planning').invalider();
        const d = await store.lireDemande(req.params.ref);
        if (!d || !(d.suivi || {}).rdv) return res.status(404).json({ error: 'Rendez-vous introuvable' });
        const b = req.body || {}, suivi = { ...d.suivi }, histo = [...(suivi.historique || [])], champs = {}, maintenant = new Date().toISOString();
        // Adresse du rendez-vous corrigée (crayon de la fiche, 16/12/2026).
        if (!b.statut && b.lieu !== undefined) {
            const lieu = String(b.lieu || '').replace(/\s+/g, ' ').trim().slice(0, 300);
            if (lieu.length < 4) return res.status(400).json({ error: 'Indiquez l\'adresse du rendez-vous' });
            const avantL = suivi.rdv.lieu || '';
            suivi.rdv = { ...suivi.rdv, lieu, maj: maintenant };
            histo.unshift({ date: maintenant, quoi: `Adresse du rendez-vous modifiée : ${avantL ? avantL + ' → ' : ''}${lieu}` });
            suivi.historique = histo.slice(0, 300);
            const maj = await store.majDemande(d.ref, { suivi });
            await compta.syncDemande(maj).catch(e => console.error('Compta :', e.message));
            return res.json(maj);
        }
        // Fourchette renégociée au téléphone : on ne touche qu'aux prix du rendez-vous.
        if (!b.statut && (b.prix_min !== undefined || b.prix_max !== undefined)) {
            const eurN = v => Math.max(0, Math.round(Number(String(v || '').replace(',', '.').replace(/[^\d.]/g, '')) || 0));
            let pmin = eurN(b.prix_min), pmax = eurN(b.prix_max);
            if (pmin && pmax && pmin > pmax) [pmin, pmax] = [pmax, pmin];
            if (!pmax) pmax = pmin; if (!pmin) pmin = pmax;
            if (!pmax) return res.status(400).json({ error: 'Indiquez au moins un prix' });
            const avant = [suivi.rdv.prix_min, suivi.rdv.prix_max].filter(Boolean).map(v => Number(v).toLocaleString('fr-FR')).join(' – ');
            suivi.rdv = { ...suivi.rdv, prix_min: pmin, prix_max: pmax, prix: pmax, maj: maintenant };
            histo.unshift({ date: maintenant, quoi: `${pmin === pmax ? 'Prix annoncé' : 'Fourchette'} du rendez-vous modifié${pmin === pmax ? '' : 'e'} : ${avant ? avant + ' € → ' : ''}${pmin === pmax ? pmin.toLocaleString('fr-FR') : `${pmin.toLocaleString('fr-FR')} – ${pmax.toLocaleString('fr-FR')}`} €` });
            suivi.historique = histo.slice(0, 300);
            const maj = await store.majDemande(d.ref, { suivi });
            await compta.syncDemande(maj).catch(e => console.error('Compta :', e.message));
            return res.json(maj);
        }
        if (!['fait', 'annule'].includes(b.statut)) return res.status(400).json({ error: 'Statut inconnu' });
        suivi.rdv = { ...suivi.rdv, statut: b.statut, maj: maintenant, ...(b.motif ? { motif: String(b.motif).slice(0, 300) } : {}) };
        if (b.statut === 'fait' && b.achetee) {
            const prix = Math.round(Number(String(b.prix_achat || suivi.rdv.prix || '').replace(',', '.')) || 0);
            if (prix) suivi.prix_achat = prix;
            champs.statut = 'achetee'; suivi.rappel_le = '';
            histo.unshift({ date: maintenant, quoi: `Rendez-vous fait : voiture achetée${prix ? ` ${prix.toLocaleString('fr-FR')} €` : ''}` }, { date: maintenant, quoi: `Statut : ${store.STATUTS.achetee}` });
        } else if (b.statut === 'fait') {
            histo.unshift({ date: maintenant, quoi: `Rendez-vous fait, pas d'achat${b.motif ? ` (${b.motif})` : ''}` });
            suivi.rappel_le = relances.ajouterJoursOuvres(relances.aujourdhui(), 2);
            if (d.statut === 'rdv') champs.statut = 'offre';
        } else {
            histo.unshift({ date: maintenant, quoi: `Rendez-vous annulé${b.motif ? ` (${b.motif})` : ''}` });
            suivi.rappel_le = relances.ajouterJoursOuvres(relances.aujourdhui(), 1);
            if (d.statut === 'rdv') champs.statut = 'offre';
        }
        suivi.historique = histo.slice(0, 300);
        const maj = await store.majDemande(d.ref, { ...champs, suivi });
        await compta.syncDemande(maj).catch(e => console.error('Compta :', e.message));
        res.json(maj);
    }));

    // Un rendez-vous en .ics (bouton « Ajouter au calendrier » de la fiche).
    r.get('/api/admin/demandes/:ref/rdv.ics', ok(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d || !(d.suivi || {}).rdv) return res.status(404).send('Rendez-vous introuvable');
        res.type('text/calendar; charset=utf-8').set('Content-Disposition', `attachment; filename="rdv-${d.ref}.ics"`).send(calendrier.ics([d]));
    }));

    // Journal d'appel : résultat -> statut, historique et prochaine relance (jours ouvrés).
    r.post('/api/admin/demandes/:ref/appel', ok(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        const res_ = relances.RESULTATS[(req.body || {}).resultat];
        if (!res_) return res.status(400).json({ error: 'Résultat inconnu' });
        const b = req.body || {};
        const note = String(b.note || '').trim().slice(0, 4000);
        // L'appel est passé : le drapeau « À appeler » tombe.
        const suivi = { ...d.suivi, a_appeler: false, nb_appels: (Number((d.suivi || {}).nb_appels) || 0) + 1, dernier_appel: new Date().toISOString() };
        if (!suivi.premier_contact && req.body.resultat !== 'injoignable') suivi.premier_contact = suivi.dernier_appel;
        const champs = {};
        let statut = res_.statut;
        if (!statut && d.statut === 'nouvelle' && req.body.resultat !== 'injoignable') statut = 'contactee';
        if (statut && statut !== d.statut) champs.statut = statut;
        suivi.rappel_le = res_.relance ? relances.ajouterJoursOuvres(relances.aujourdhui(), res_.relance) : '';
        // Rappel convenu avec le client : la date (et l'heure) saisies remplacent la relance automatique.
        let convenu = '';
        if (res_.dateConvenue) {
            const jour = /^\d{4}-\d{2}-\d{2}$/.test(String(b.rappel_date || '')) ? b.rappel_date : '';
            if (!jour || jour < relances.aujourdhui()) return res.status(400).json({ error: 'Indiquez la date du rappel convenu (aujourd\'hui ou plus tard).' });
            const heure = /^\d{2}:\d{2}$/.test(String(b.rappel_heure || '')) ? b.rappel_heure : '';
            suivi.rappel_le = jour; suivi.rappel_heure = heure; suivi.rappel_convenu = true;
            convenu = `rappel convenu le ${jour.split('-').reverse().join('/')}${heure ? ` à ${heure.replace(':', ' h ')}` : ''}`;
        } else { suivi.rappel_heure = ''; suivi.rappel_convenu = false; }
        const histo = [...(suivi.historique || [])], maintenant = new Date().toISOString();
        // Informations corrigées au téléphone : elles remplacent celles du formulaire (anciennes valeurs gardées).
        const CORR = { kilometrage: 'Kilométrage', prix_souhaite: 'Prix souhaité', mecanique: 'État mécanique', controle_technique: 'Contrôle technique', carrosserie: 'Carrosserie', delai: 'Vendre quand', annee: 'Année' };
        const data = { ...d.data }, faites = [];
        for (const [k, lib] of Object.entries(CORR)) {
            const v = b.corrections && b.corrections[k] !== undefined ? String(b.corrections[k]).trim().slice(0, 200) : '';
            if (!v || v === String(data[k] || '')) continue;
            faites.push(`${lib} : ${data[k] || '—'} → ${v}`);
            data.corrections = [...(data.corrections || []), { champ: k, avant: data[k] || '', apres: v, date: maintenant }].slice(-50);
            data[k] = k === 'kilometrage' || k === 'prix_souhaite' ? v.replace(/[^\d]/g, '') : v;
        }
        // Offre annoncée au téléphone : une fourchette (offre min – offre max) ou un montant unique.
        const eurA = v => Math.round(Number(String(v || '').replace(/[^\d.]/g, '')) || 0);
        let omin = eurA(b.offre_min), omax = eurA(b.offre_max) || eurA(b.offre);
        if (omin && omax && omin > omax) [omin, omax] = [omax, omin];
        if (!omax) omax = omin;
        const offre = omax;
        if (offre && (String(offre) !== String(suivi.offre || '') || String(omin || '') !== String(suivi.offre_min || ''))) {
            suivi.offre = offre; suivi.offre_min = omin && omin !== omax ? omin : '';
            histo.unshift({ date: maintenant, quoi: `Offre faite : ${suivi.offre_min ? `${omin.toLocaleString('fr-FR')} – ` : ''}${offre.toLocaleString('fr-FR')} €` });
            if (['nouvelle', 'contactee'].includes(champs.statut || d.statut) && !res_.statut) champs.statut = 'offre';
        }
        suivi.appels = [{ date: maintenant, resultat: b.resultat, libelle: convenu ? `Rappel prévu · ${convenu.replace('rappel convenu ', '')}` : res_.libelle, texte: note, corrections: faites, offre: offre || null }, ...(suivi.appels || [])].slice(0, 50);
        histo.unshift({ date: maintenant, type: 'appel', quoi: `Appel : ${res_.libelle}${convenu ? ` · ${convenu}` : suivi.rappel_le ? ` · relance le ${suivi.rappel_le.split('-').reverse().join('/')}` : ''}`, texte: note, corrections: faites });
        suivi.historique = histo.slice(0, 300);
        const maj = await store.majDemande(d.ref, { ...champs, suivi, ...(faites.length ? { data } : {}) });
        // Estimation remise à jour avec ce qui a été dit (sur demande).
        if (b.reestimer && estimation.actif() && (maj.data || {}).vehicule) estimation.planifier(maj.ref);
        await compta.syncDemande(maj).catch(() => {});
        res.json(maj);
    }));

    // Actions groupées sur une sélection de demandes.
    r.post('/api/admin/lot', ok(async (req, res) => {
        const { refs, action, valeur } = req.body || {};
        if (!Array.isArray(refs) || !refs.length || refs.length > 1000) return res.status(400).json({ error: 'Sélection vide' });
        let n = 0, envoyes = 0;
        const echecs = [];
        for (const ref of refs) {
            const d = await store.lireDemande(ref);
            if (!d) continue;
            const suivi = { ...d.suivi };
            const histo = [...(suivi.historique || [])];
            const noter = quoi => histo.unshift({ date: new Date().toISOString(), quoi });
            if (action === 'supprimer') { await store.supprimerDemande(d.ref); n++; continue; }
            if (action === 'estimer') { if (estimation.actif() && (d.data || {}).vehicule) { estimation.planifier(d.ref); n++; } continue; }
            const champs = {};
            if (action === 'statut' && d.statut === 'achetee') continue; // achetée : statut figé
            if (action === 'statut' && valeur === 'sans_suite') {
                // Plus aucun e-mail de refus (décision du 14/12/2026).
                if (d.statut !== 'sans_suite') { champs.statut = 'sans_suite'; noter(`Statut : ${store.STATUTS.sans_suite} (action groupée)`); }
                suivi.motif_fin = 'non_retenue'; suivi.rappel_le = ''; suivi.a_appeler = false;
                if (suivi.rdv && suivi.rdv.statut === 'prevu') { suivi.rdv = { ...suivi.rdv, statut: 'annule', motif: 'Véhicule non retenu' }; noter('Rendez-vous annulé (véhicule non retenu)'); }
                if (!suivi.archivee) { suivi.archivee = true; noter('Archivée'); }
            } else if (action === 'statut' && store.STATUTS[valeur] && valeur !== d.statut) {
                champs.statut = valeur; noter(`Statut : ${store.STATUTS[valeur]} (action groupée)`);
                if (['contactee', 'offre'].includes(valeur)) suivi.rappel_le = relances.ajouterJoursOuvres(relances.aujourdhui(), relances.DELAI);
                if (!relances.ACTIFS.includes(valeur)) suivi.rappel_le = '';
            } else if (action === 'rappel' && /^\d{4}-\d{2}-\d{2}$/.test(String(valeur || ''))) {
                suivi.rappel_le = valeur; noter(`Relance programmée le ${valeur.split('-').reverse().join('/')} (action groupée)`);
            } else if (action === 'appeler' || action === 'pas_appeler') {
                if (suivi.a_appeler === (action === 'appeler')) continue;
                suivi.a_appeler = action === 'appeler'; noter(suivi.a_appeler ? 'Marquée « À appeler » (action groupée)' : 'Drapeau « À appeler » retiré (action groupée)');
            } else if (action === 'favori' || action === 'pas_favori') {
                if (!!suivi.favori === (action === 'favori')) continue;
                suivi.favori = action === 'favori'; noter(suivi.favori ? 'Ajoutée aux favoris (action groupée)' : 'Retirée des favoris (action groupée)');
            } else if (action === 'archiver') { suivi.archivee = true; noter('Archivée');
            } else if (action === 'desarchiver') { suivi.archivee = false; noter('Désarchivée');
            } else continue;
            suivi.historique = histo.slice(0, 300);
            const maj = await store.majDemande(d.ref, { ...champs, suivi });
            if (champs.statut) await compta.syncDemande(maj).catch(() => {});
            n++;
        }
        res.json({ success: true, traitees: n, emails: envoyes, echecs });
    }));

    // Suppression ponctuelle des photos d'une liste de demandes (aucune règle automatique).
    r.post('/api/admin/photos/vider', ok(async (req, res) => {
        const refs = Array.isArray(req.body && req.body.refs) ? req.body.refs.map(String).slice(0, 500) : [];
        if (!refs.length) return res.status(400).json({ error: 'refs manquantes' });
        res.json(await store.viderPhotosDe(refs, String((req.body && req.body.motif) || 'suppression manuelle').slice(0, 80)));
    }));
    r.delete('/api/admin/demandes/:ref', ok(async (req, res) => res.json({ success: await store.supprimerDemande(req.params.ref) })));

    // ---------------- Estimations
    r.post('/api/admin/demandes/:ref/estimer', ok(async (req, res) => {
        if (!estimation.actif()) return res.status(400).json({ error: 'ANTHROPIC_API_KEY non défini sur le serveur' });
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        estimation.planifier(d.ref);
        res.status(202).json({ success: true });
    }));

    r.post('/api/admin/estimer-tout', ok(async (req, res) => {
        if (!estimation.actif()) return res.status(400).json({ error: 'ANTHROPIC_API_KEY non défini sur le serveur' });
        const max = Math.min(200, parseInt((req.body || {}).max, 10) || 20);
        const a = (await store.listerDemandes()).filter(d => !d.estimation && d.type !== 'rappel' && (d.data || {}).vehicule).slice(0, max);
        a.forEach(d => estimation.planifier(d.ref));
        res.status(202).json({ success: true, planifiees: a.length });
    }));

    // Prix vendezvotrevoiture obtenu pour cette voiture : point de calage de notre cote reprise pro (« nos propres cotes »).
    r.patch('/api/admin/demandes/:ref/reference', ok(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        const prix = Math.round(Number(String((req.body || {}).prix_vvv || '').replace(/[^\d.]/g, '')) || 0), maintenant = new Date().toISOString();
        const suivi = { ...d.suivi, reference_vvv: prix ? { prix, date: maintenant } : null };
        suivi.historique = [{ date: maintenant, quoi: prix ? `Prix vendezvotrevoiture noté : ${prix.toLocaleString('fr-FR')} € (sert au calage de nos cotes)` : 'Prix vendezvotrevoiture retiré' }, ...((d.suivi || {}).historique || [])].slice(0, 300);
        res.json(await store.majDemande(d.ref, { suivi }));
    }));
    r.get('/api/admin/calibration', ok(async (req, res) => res.json(await estimation.calibration())));
    r.get('/api/admin/reglages', ok(async (req, res) => res.json(await estimation.reglagesCalibres())));
    r.put('/api/admin/reglages', ok(async (req, res) => {
        const b = req.body || {};
        const v = {};
        for (const k of Object.keys(estimation.REGLAGES_DEFAUT)) {
            if (b[k] === undefined || b[k] === '') continue;
            if (k === 'depart_cp') { if (/^\d{5}$/.test(String(b[k]).trim())) v[k] = String(b[k]).trim(); continue; }
            if (k === 'mode') { if (['marchand', 'particulier'].includes(b[k])) v[k] = b[k]; continue; }
            v[k] = Math.max(0, Number(String(b[k]).replace(',', '.')) || 0);
        }
        await store.ecrireReglage('estimation', v);
        res.json(await estimation.reglages());
    }));

    // ---------------- API plaque à la demande (consomme le quota du forfait)
    r.post('/api/admin/demandes/:ref/plaque', ok(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        const plaque = String((req.body || {}).plaque || (d.data || {}).plaque || '').toUpperCase();
        if (!plaque) return res.status(400).json({ error: 'Aucune plaque sur cette demande' });
        const r2 = await fichePlaque.ficheAdmin(plaque);
        if (r2.erreur) return res.status(400).json({ error: r2.erreur });
        const f = r2.fiche;
        const data = { ...fichePlaque.enrichirNom(d.data, r2.brut), plaque, fiche_api: r2.brut, vin: (r2.brut && r2.brut.vin) || d.data.vin || '',
            vehicule_siv: [f.marque, f.modele, f.version].filter(Boolean).join(' '), energie_siv: f.energie, boite_siv: f.boite,
            annee_siv: f.annee, puissance_siv: f.puissanceFiscale ? `${f.puissanceFiscale} CV` : '' };
        res.json({ ...(await store.majDemande(d.ref, { data })), quota: r2.quota });
    }));

    // Rattrapage : nomme avec le modèle de la plaque les demandes au titre pauvre (« Opel 2009 »). Aucun appel API.
    r.post('/api/admin/noms-modeles', ok(async (req, res) => {
        const faits = [];
        for (const d of await store.listerDemandes()) {
            const x = d.data || {};
            if (!x.fiche_api || !fichePlaque.titrePauvre(x.vehicule)) continue;
            const data = fichePlaque.enrichirNom(x, x.fiche_api);
            if (data.vehicule === x.vehicule) continue;
            await store.majDemande(d.ref, { data });
            faits.push({ ref: d.ref, avant: x.vehicule || '', apres: data.vehicule });
        }
        res.json({ ok: true, n: faits.length, faits });
    }));

    // ---------------- Assistant IA : pannes connues et questions libres
    r.post('/api/admin/demandes/:ref/assistant', ok(async (req, res) => {
        if (!assistant.actif()) return res.status(400).json({ error: 'ANTHROPIC_API_KEY non défini sur le serveur' });
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        const rep = await assistant.demander(d, (req.body || {}).question);
        const frais = await store.lireDemande(d.ref);
        const suivi = { ...frais.suivi, assistant: [rep, ...((frais.suivi || {}).assistant || [])].slice(0, 20) };
        res.json(await store.majDemande(d.ref, { suivi }));
    }));

    // ---------------- Photos (un dossier par demande)
    r.get('/api/admin/photo', ok(async (req, res) => {
        const { buffer, type } = await store.lirePhoto(String(req.query.path || ''));
        res.set('Cache-Control', 'private, max-age=3600').type(type).send(buffer);
    }));

    // Carte grise scannée depuis l'admin : rangée avec les photos, lue en entier par l'IA, et la fiche est mise à jour
    // avec les valeurs officielles (anciennes valeurs gardées dans data.corrections et citées dans l'historique).
    r.post('/api/admin/demandes/:ref/carte-grise', upload.single('photo'), ok(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        if (!req.file) return res.status(400).json({ error: 'Aucune photo' });
        const ocr = require('./ocr'), cg = require('./carte-grise');
        const lu = await ocr.lireCarteGrise(req.file);
        const jour = new Date().toISOString().slice(0, 10), ext = /pdf/i.test(req.file.mimetype) ? 'pdf' : 'jpg';
        const photo = await store.ajouterPhoto(d.dossier, `${jour}_carte-grise_${Date.now()}.${ext}`, req.file.buffer);
        const frais = (await store.lireDemande(d.ref)) || d, maintenant = new Date().toISOString();
        const reconnue = cg.estCarteGrise(lu);
        const r = reconnue ? cg.integrer(frais.data || {}, lu, photo.path) : { data: { ...frais.data, carte_grise: { ...lu, photo: photo.path, lue_le: maintenant } }, remplis: [], ecarts: [] };
        const quoi = reconnue
            ? `Carte grise scannée et lue${lu.titulaire ? ' : ' + lu.titulaire : ''}${r.remplis.length ? ` · fiche mise à jour : ${r.remplis.join(', ')}` : ' · fiche déjà conforme'}${r.ecarts.length ? ` · à vérifier — ${r.ecarts.join(' ; ')}` : ''}`
            : 'Photo scannée comme carte grise, mais non reconnue : rien n\'a été modifié';
        const suivi = { ...frais.suivi, historique: [{ date: maintenant, quoi }, ...((frais.suivi || {}).historique || [])].slice(0, 300) };
        const maj = await store.majDemande(d.ref, { photos: [...(frais.photos || []), photo], data: r.data, suivi });
        res.json({ demande: maj, lu, reconnue, remplis: r.remplis, ecarts: r.ecarts });
    }));

    r.post('/api/admin/demandes/:ref/photos', upload.array('photos', 30), ok(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        const jour = new Date().toISOString().slice(0, 10);
        const ajout = [];
        for (const [i, f] of (req.files || []).entries()) ajout.push(await store.ajouterPhoto(d.dossier, `${jour}_admin_${Date.now()}_${i + 1}_${f.originalname}`, f.buffer));
        res.json(await store.majDemande(d.ref, { photos: [...(d.photos || []), ...ajout] }));
    }));

    // ---------------- Compta : véhicules achetés, dépenses, soldes entre associés
    const justif = upload.single('justificatif');
    // Compta + données de carte grise de chaque voiture (Espace vente) : reprises par l'admin yakservices pour la facture et la cession.
    r.get('/api/admin/compta', ok(async (req, res) => {
        const c = await compta.tout();
        if (req.query.cg !== '1') return res.json(c);   // l'admin LUNICAR : rapide, sans les cartes grises
        const CG = ['immatriculation', 'vin', 'date_immatriculation', 'type_version', 'genre', 'denomination', 'numero_formule'];
        const vehicules = await Promise.all((c.vehicules || []).filter(v => !['prospect', 'perdu'].includes(v.statut)).map(async v => {
            const ve = await vente.preparer(v).then(p => p.vehicule).catch(() => null);
            return ve ? { ...v, carte_grise: Object.fromEntries(CG.map(k => [k, ve[k] || ''])) } : v;
        }));
        res.json({ ...c, vehicules });
    }));
    r.get('/api/admin/compta/export.csv', ok(async (req, res) => {
        res.attachment(`lunicar-compta-${new Date().toISOString().slice(0, 10)}.csv`).type('text/csv; charset=utf-8').send(await compta.csv());
    }));
    r.post('/api/admin/compta/vehicules', ok(async (req, res) => {
        const b = req.body || {};
        if (b.ref) {
            const d = await store.lireDemande(b.ref); const v = d && await compta.syncDemande(d); if (v && v.id) return res.json(v);
            // Pas encore de rendez-vous ni d'achat : le véhicule est créé avec les infos de la demande, pas vide.
            if (d) { const x = d.data || {}; return res.json(await compta.creerVehicule({ libelle: [x.vehicule, x.annee].filter(Boolean).join(' '), plaque: x.plaque, annee: x.annee, kilometrage: x.kilometrage, vin: x.vin, statut: 'prospect', ...b })); }
        }
        res.json(await compta.creerVehicule(b));
    }));
    // Travaux à prévoir sur un véhicule acheté.
    r.post('/api/admin/compta/vehicules/:id/travaux', ok(async (req, res) => res.json(await compta.ajouterTravaux(req.params.id, req.body || {}))));
    r.patch('/api/admin/compta/vehicules/:id/travaux/:tid', ok(async (req, res) => res.json(await compta.majTravaux(req.params.id, req.params.tid, req.body || {}))));
    r.delete('/api/admin/compta/vehicules/:id/travaux/:tid', ok(async (req, res) => res.json(await compta.supprimerTravaux(req.params.id, req.params.tid))));
    r.patch('/api/admin/compta/vehicules/:id', ok(async (req, res) => {
        require('./planning').invalider();
        const v = await compta.majVehicule(req.params.id, req.body || {});
        // Prix d'achat saisi ici : reporté sur la demande d'origine pour que la fiche affiche le même chiffre.
        if (v.ref && (req.body || {}).prix_achat !== undefined) {
            const d = await store.lireDemande(v.ref);
            if (d && String((d.suivi || {}).prix_achat || '') !== String(v.prix_achat || '')) await store.majDemande(d.ref, { suivi: { ...d.suivi, prix_achat: v.prix_achat || '' } });
        }
        res.json(v);
    }));
    r.delete('/api/admin/compta/vehicules/:id', ok(async (req, res) => { const success = await compta.supprimerVehicule(req.params.id); if (success) await dossier.supprimer(req.params.id).catch(() => {}); res.json({ success }); }));
    r.post('/api/admin/compta/depenses', justif, ok(async (req, res) => res.json(await compta.ajouterDepense(req.body || {}, req.file))));
    r.patch('/api/admin/compta/depenses/:id', justif, ok(async (req, res) => res.json(await compta.majDepense(req.params.id, req.body || {}, req.file))));
    // Note de frais : lecture automatique du justificatif (photo ou PDF) pour pré-remplir la saisie.
    r.post('/api/admin/compta/lire', justif, ok(async (req, res) => {
        if (!req.file) return res.status(400).json({ error: 'Aucun fichier' });
        const c = await compta.tout();
        res.json(await ocr.lire(req.file, [...new Set([...c.categories.vehicule, ...c.categories.generales])]));
    }));
    // Documents d'un véhicule
    // Mail de remerciement après la vente : documents de cession en pièces jointes + liens d'avis Google et Trustpilot.
    r.post('/api/admin/compta/vehicules/:id/remerciement', essai(async (req, res) => {
        const b = req.body || {}, c = await compta.tout(), v = c.vehicules.find(x => x.id === req.params.id);
        if (!v) return res.status(404).json({ error: 'Véhicule introuvable' });
        const d = v.ref ? await store.lireDemande(v.ref) : null;
        if (!d) return res.status(400).json({ error: 'Pas de demande liée à ce véhicule : adresse e-mail du client inconnue' });
        const chemins = new Set([].concat(b.documents || []));
        const docs = (v.documents || []).filter(x => chemins.has(x.path));
        const pieces = [];
        for (const x of docs) {
            const { buffer, type } = await store.lirePhoto(x.path);
            const ext = (String(x.name || x.path).match(/\.(pdf|jpe?g|png|webp|heic)$/i) || ['', /pdf/.test(type) ? 'pdf' : 'jpg'])[1].toLowerCase();
            pieces.push({ nom: `${(x.libelle || 'Document').replace(/[^\w\sÀ-ÿ'-]/g, '').trim()} - ${String(v.plaque || d.ref).replace(/[^\w-]/g, '')}.${ext}`, contenu: buffer, type });
        }
        // Aperçu vers des adresses internes : même mail, mêmes pièces jointes, rien n'est historisé.
        if (b.apercu) return res.json(await contact.apercu(d, { objet: b.objet, texte: b.texte, a: b.apercu, pieces }));
        const m = await contact.envoyer(d, { objet: b.objet, texte: b.texte, type: 'remerciement', pieces });
        const frais = (await store.lireDemande(d.ref)) || d;
        const suivi = { ...frais.suivi }, maintenant = new Date().toISOString();
        suivi.emails = fusionEmails(suivi.emails, [m]);
        suivi.remerciement_le = maintenant;
        suivi.historique = [{ date: m.date, type: 'email', quoi: `Mail de remerciement envoyé avec ${pieces.length} document${pieces.length > 1 ? 's' : ''} (${docs.map(x => x.libelle).join(', ')}) et liens d'avis Google + Trustpilot` }, ...(suivi.historique || [])].slice(0, 300);
        await store.majDemande(d.ref, { suivi });
        res.json(await compta.majVehicule(v.id, { remerciement_le: maintenant }));
    }));

    r.post('/api/admin/compta/vehicules/:id/documents', justif, ok(async (req, res) => {
        if (!req.file) return res.status(400).json({ error: 'Aucun fichier' });
        res.json(await compta.ajouterDocument(req.params.id, (req.body || {}).type, req.file));
    }));
    r.delete('/api/admin/compta/vehicules/:id/documents', ok(async (req, res) => res.json(await compta.supprimerDocument(req.params.id, String(req.query.path || '')))));

    // Dossier de vente (fiche remarkauto) : lecture, enregistrement bloc par bloc, médias, envoi.
    r.get('/api/admin/compta/vehicules/:id/dossier', ok(async (req, res) => res.json(await dossier.lire(req.params.id))));
    r.put('/api/admin/compta/vehicules/:id/dossier', ok(async (req, res) => res.json(await dossier.ecrire(req.params.id, req.body || {}))));
    r.post('/api/admin/compta/vehicules/:id/dossier/medias', media, ok(async (req, res) => {
        if (!req.file) return res.status(400).json({ error: 'Fichier manquant ou type non accepté' });
        res.json(await dossier.ajouterMedia(req.params.id, String(req.body.type || 'photo'), req.file, req.body));
    }));
    r.delete('/api/admin/compta/vehicules/:id/dossier/medias', ok(async (req, res) => res.json(await dossier.supprimerMedia(req.params.id, String(req.query.path || '')))));
    r.post('/api/admin/compta/vehicules/:id/dossier/pousser', ok(async (req, res) => res.json(await dossier.pousser(req.params.id))));
    // Certificat de cession : données pré-remplies (véhicule, vendeur, société), puis PDF du Cerfa 15776*01.
    r.get('/api/admin/compta/vehicules/:id/cession', ok(async (req, res) => {
        const c = await compta.tout(), v = c.vehicules.find(x => x.id === req.params.id);
        if (!v) return res.status(404).json({ error: 'Véhicule introuvable' });
        const d = v.ref ? await store.lireDemande(v.ref) : null, x = (d && d.data) || {}, f = x.fiche_api || {}, soc = await compta.societe();
        const cg = x.carte_grise || {};
        const dateIso = t => { const m = /(\d{2})[-/](\d{2})[-/](\d{4})/.exec(String(t || '')); return m ? `${m[3]}-${m[2]}-${m[1]}` : /^\d{4}-\d{2}-\d{2}/.test(String(t || '')) ? String(t).slice(0, 10) : ''; };
        res.json({
            immatriculation: v.plaque || x.plaque || cg.immatriculation || '', vin: v.vin || cg.vin || x.vin || f.vin || '',
            date_immatriculation: cg.date_premiere_immatriculation || dateIso(f.date1erCir_fr || f.date1erCir || ''), marque: String(cg.marque || f.marque || (x.vehicule || v.libelle || '').split(' ')[0] || '').toUpperCase(),
            // D.2 (type, variante, version) et D.3 (dénomination commerciale) : uniquement lus sur la carte grise scannée.
            type_version: cg.type_variante_version || '', genre: cg.genre || f.genreVCGNGC || f.genre || 'VP',
            denomination: cg.denomination_commerciale || '',
            // Kilométrage : rempli à la main par le technicien (nom du vendeur repris de la carte grise scannée).
            kilometrage: '',
            certificat_present: true, numero_formule: x.numero_formule || cg.numero_formule || '', date_certificat: '', motif_absence: '',
            vendeur_morale: !!cg.personne_morale, vendeur_sexe: '', vendeur_nom: cg.titulaire || x.nom_titulaire || '', vendeur_siret: '',
            // Date / heure / lieu de cession : complétés à la main le jour de la vente.
            // Adresse du vendeur : celle de la carte grise scannée, sinon complétée à la main.
            vendeur_num: cg.numero || '', vendeur_extension: cg.extension || '', vendeur_type_voie: cg.type_voie || '', vendeur_voie: cg.voie || '', vendeur_cp: cg.code_postal || '', vendeur_commune: cg.commune || '',
            date_vente: '', heure_vente: '',
            destruction: false, certif_situation: true, sans_transformation: true, lieu_signature: '',
            acheteur_nom: soc.raison, acheteur_siret: soc.siret, acheteur_num: soc.num, acheteur_extension: soc.extension, acheteur_type_voie: soc.type_voie,
            acheteur_voie: soc.voie, acheteur_cp: soc.cp, acheteur_commune: soc.commune
        });
    }));
    r.post('/api/admin/compta/vehicules/:id/cession', ok(async (req, res) => {
        const b = req.body || {}, c = await compta.tout(), v = c.vehicules.find(x => x.id === req.params.id);
        if (!v) return res.status(404).json({ error: 'Véhicule introuvable' });
        // Société : ce qui est saisi ici (SIRET compris) devient la valeur par défaut des prochaines cessions.
        await compta.majSociete({ raison: b.acheteur_nom, siret: b.acheteur_siret, num: b.acheteur_num, extension: b.acheteur_extension, type_voie: b.acheteur_type_voie, voie: b.acheteur_voie, cp: b.acheteur_cp, commune: b.acheteur_commune });
        const bool = k => b[k] === true || b[k] === 'true' || b[k] === 'on';
        const pdf = await cession.generer({ ...b, certificat_present: bool('certificat_present'), vendeur_morale: bool('vendeur_morale'), destruction: bool('destruction'), certif_situation: bool('certif_situation'), sans_transformation: bool('sans_transformation') });
        const nom = `certificat-cession-${String(b.immatriculation || v.plaque || v.id).replace(/[^\w-]/g, '')}.pdf`;
        // Rangé dans les documents du véhicule ; une nouvelle génération remplace la précédente.
        for (const dd of (v.documents || []).filter(x => x.type === 'cession_achat' && x.genere)) await compta.supprimerDocument(v.id, dd.path).catch(() => {});
        let w = await compta.ajouterDocument(v.id, 'cession_achat', { originalname: nom, buffer: pdf }, `${new Date().toISOString().slice(0, 10)}_${nom}`);
        const doc = w.documents[w.documents.length - 1];
        await compta.marquerGenere(v.id, doc.path);
        res.json({ ok: true, document: doc });
    }));
    // Espace vente : une saisie (acheteur, prix, date, km) → bon de commande, certificat de cession (vente) et facture.
    r.get('/api/admin/compta/vehicules/:id/vente', ok(async (req, res) => {
        const v = (await compta.tout()).vehicules.find(x => x.id === req.params.id);
        if (!v) return res.status(404).json({ error: 'Véhicule introuvable' });
        res.json(await vente.preparer(v));
    }));
    // Données de la carte grise (relevées à la lettre sur le scan) : elles priment sur la fiche pour tous les documents de vente.
    const CHAMPS_CG = ['immatriculation', 'vin', 'date_immatriculation', 'marque', 'modele', 'type_version', 'denomination', 'genre', 'numero_formule', 'energie', 'puissance', 'kilometrage'];
    r.put('/api/admin/compta/vehicules/:id/carte-grise', ok(async (req, res) => {
        const v = (await compta.tout()).vehicules.find(x => x.id === req.params.id);
        if (!v) return res.status(404).json({ error: 'Véhicule introuvable' });
        const b = req.body || {}, cg = {};
        for (const k of CHAMPS_CG) if (b[k] !== undefined && b[k] !== null) cg[k] = String(b[k]).trim().slice(0, 80);
        const garde = await store.lireReglage('vente:' + v.id, {}) || {};
        await store.ecrireReglage('vente:' + v.id, { ...garde, vehicule: { ...(garde.vehicule || {}), ...cg }, carte_grise_le: new Date().toISOString() });
        const maj = {};
        if (cg.immatriculation) maj.plaque = cg.immatriculation;
        if (cg.vin) maj.vin = cg.vin;
        if (Object.keys(maj).length) await compta.majVehicule(v.id, maj);
        res.json((await vente.preparer((await compta.tout()).vehicules.find(x => x.id === v.id))).vehicule);
    }));
    r.post('/api/admin/compta/vehicules/:id/vente', ok(async (req, res) => {
        const b = req.body || {};
        // Coordonnées du vendeur et RIB modifiés dans l'écran : gardés pour les prochaines ventes.
        if (b.vendeur) await store.ecrireReglage('bon_commande', b.vendeur);
        res.json(await vente.generer(req.params.id, b));
    }));
    // Annuler un achat ou une vente saisis par erreur (motif obligatoire, tracé dans l'historique de la demande).
    r.post('/api/admin/compta/vehicules/:id/annuler', ok(async (req, res) => {
        const motif = String((req.body || {}).motif || '').trim().slice(0, 300);
        if (!motif) return res.status(400).json({ error: 'Indiquez la raison de l\'annulation' });
        const avant = (await compta.tout()).vehicules.find(x => x.id === req.params.id);
        const { v, quoi } = await compta.annulerAchat(req.params.id);
        const ref = (avant && avant.ref) || null;
        if (ref && quoi === 'achat') {
            const d = await store.lireDemande(ref);
            if (d) {
                const suivi = { ...d.suivi, prix_achat: '' }, maintenant = new Date().toISOString();
                const histo = [{ date: maintenant, quoi: `Achat annulé (erreur) : ${motif}` }, ...(suivi.historique || [])];
                let statut = d.statut;
                if (suivi.rdv) { suivi.rdv = { ...suivi.rdv, statut: 'prevu', maj: maintenant }; statut = 'rdv'; } else statut = suivi.offre ? 'offre' : 'contactee';
                histo.unshift({ date: maintenant, quoi: `Statut : ${store.STATUTS[statut]}` });
                suivi.historique = histo.slice(0, 300);
                await store.majDemande(d.ref, { statut, suivi });
            }
        } else if (ref && quoi === 'vente') {
            const d = await store.lireDemande(ref);
            if (d) await store.majDemande(d.ref, { suivi: { ...d.suivi, historique: [{ date: new Date().toISOString(), quoi: `Vente annulée (erreur) : ${motif}` }, ...((d.suivi || {}).historique || [])].slice(0, 300) } });
        }
        res.json({ ok: true, quoi, vehicule: v, ref });
    }));
    // Banque Qonto (lecture seule) : lecture des opérations, attribution à une voiture / aux frais de gestion.
    r.get('/api/admin/banque', ok(async (req, res) => res.json(await banque.etat())));
    r.post('/api/admin/banque/sync', ok(async (req, res) => { const s = await banque.synchroniser(!!(req.body || {}).force); res.json({ ...s, ...(await banque.etat()) }); }));
    r.put('/api/admin/banque/identifiants', ok(async (req, res) => { const b = req.body || {}; await banque.enregistrerIdentifiants(b.login, b.cle); res.json(await banque.etat()); }));
    r.post('/api/admin/banque/:id/attribuer', ok(async (req, res) => { const r2 = await banque.attribuer(req.params.id, req.body || {}); res.json({ ...r2, ...(await banque.etat()) }); }));
    r.delete('/api/admin/banque/:id/attribuer', ok(async (req, res) => { await banque.desattribuer(req.params.id); res.json(await banque.etat()); }));
    r.patch('/api/admin/banque/:id', ok(async (req, res) => { await banque.expliquer(req.params.id, (req.body || {}).explication); res.json(await banque.etat()); }));
    r.get('/api/admin/banque/export.csv', ok(async (req, res) => {
        res.attachment(`lunicar-banque-expliquee-${new Date().toISOString().slice(0, 10)}.csv`).type('text/csv; charset=utf-8').send(await banque.csv());
    }));
    r.post('/api/admin/banque/:id/fichiers', justif, ok(async (req, res) => { await banque.joindre(req.params.id, req.file); res.json(await banque.etat()); }));
    r.delete('/api/admin/banque/:id/fichiers', ok(async (req, res) => { await banque.retirerFichier(req.params.id, String(req.query.path || '')); res.json(await banque.etat()); }));
    r.post('/api/admin/banque/rapprocher', ok(async (req, res) => { const r2 = await banque.rapprocher(!!(req.body || {}).appliquer); res.json({ ...r2, etat: await banque.etat() }); }));
    r.delete('/api/admin/banque/regles/:id', ok(async (req, res) => { await banque.supprimerRegle(req.params.id); res.json(await banque.etat()); }));
    r.get('/api/admin/compta/societe', ok(async (req, res) => res.json(await compta.societe())));
    r.put('/api/admin/compta/societe', ok(async (req, res) => res.json(await compta.majSociete(req.body || {}))));
    r.delete('/api/admin/compta/depenses/:id', ok(async (req, res) => res.json({ success: await compta.supprimerDepense(req.params.id) })));

    // ---------------- Diagnostic mécanique : explication libre + captures de la valise (codes défaut, ediag…).
    // Pris en compte par l'estimation, prioritaire sur l'état déclaré par le vendeur.
    r.post('/api/admin/demandes/:ref/diagnostic', upload.array('captures', 12), ok(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        const diag = { texte: '', captures: [], ...((d.suivi || {}).diagnostic || {}) };
        const avant = { t: diag.texte, n: diag.captures.length };
        if (typeof (req.body || {}).texte === 'string') diag.texte = req.body.texte.trim().slice(0, 8000);
        const jour = new Date().toISOString().slice(0, 10);
        for (const [i, f] of (req.files || []).entries()) {
            if (!/^image\//.test(f.mimetype || '') && !/\.(jpe?g|png|webp|heic|heif)$/i.test(f.originalname)) continue;
            diag.captures.push(await store.ajouterPhoto(d.dossier, `${jour}_diag_${Date.now()}_${i + 1}_${f.originalname}`, f.buffer));
        }
        diag.maj = new Date().toISOString();
        const suivi = { ...d.suivi, diagnostic: diag };
        const quoi = [diag.texte !== avant.t && 'explication', diag.captures.length > avant.n && `${diag.captures.length - avant.n} capture(s)`].filter(Boolean).join(' et ');
        if (quoi) suivi.historique = [{ date: diag.maj, quoi: `Diagnostic mécanique : ${quoi} ajouté(es)` }, ...(suivi.historique || [])].slice(0, 300);
        res.json(await store.majDemande(d.ref, { suivi }));
    }));

    r.delete('/api/admin/demandes/:ref/diagnostic', ok(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        const p = String(req.query.path || '');
        const diag = ((d && d.suivi) || {}).diagnostic;
        if (!diag || !(diag.captures || []).some(x => x.path === p)) return res.status(404).json({ error: 'Capture introuvable' });
        await store.supprimerPhoto(p).catch(() => {});
        res.json(await store.majDemande(d.ref, { suivi: { ...d.suivi, diagnostic: { ...diag, captures: diag.captures.filter(x => x.path !== p) } } }));
    }));

    r.delete('/api/admin/demandes/:ref/photos', ok(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        const p = String(req.query.path || '');
        if (!d || !(d.photos || []).some(x => x.path === p)) return res.status(404).json({ error: 'Photo introuvable' });
        await store.supprimerPhoto(p);
        res.json(await store.majDemande(d.ref, { photos: d.photos.filter(x => x.path !== p) }));
    }));

    // Tout le dossier en .zip (photos + fiche texte de la demande)
    r.get('/api/admin/demandes/:ref/zip', ok(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        res.attachment(`${d.dossier}.zip`);
        const zip = archiver('zip', { zlib: { level: 1 } });
        zip.on('error', e => { console.error('Zip :', e.message); res.end(); });
        zip.pipe(res);
        zip.append(ficheTexte(d), { name: `${d.dossier}/fiche.txt` });
        for (const p of d.photos || []) {
            try { zip.append((await store.lirePhoto(p.path)).buffer, { name: `${d.dossier}/${p.name}` }); } catch (e) { /* photo manquante */ }
        }
        await zip.finalize();
    }));

    // ---------------- Export
    r.get('/api/admin/export.csv', ok(async (req, res) => {
        const cols = ['ref', 'date', 'statut', 'origine', 'type', 'prenom', 'nom', 'telephone', 'email', 'code_postal', 'ville', 'vehicule', 'annee', 'kilometrage', 'plaque', 'mecanique', 'carrosserie', 'controle_technique', 'prix_souhaite', 'prix_max_achat', 'prix_leboncoin', 'cote_argus', 'prix_vente_estime', 'offre', 'prix_achat', 'nb_photos', 'notes'];
        const cell = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
        const choix = req.query.refs ? new Set(String(req.query.refs).toUpperCase().split(',')) : null;
        const lignes = (await store.listerDemandes()).filter(d => !choix || choix.has(d.ref)).map(d => {
            const x = d.data || {}; const p = (d.estimation || {}).prix || {}; const s = d.suivi || {};
            return [d.ref, d.created_at.slice(0, 16).replace('T', ' '), store.STATUTS[d.statut] || d.statut, d.origine, d.type, x.prenom, x.nom, x.telephone, x.email, x.code_postal, x.ville, x.vehicule, x.annee, x.kilometrage, x.plaque, x.mecanique, x.carrosserie, x.controle_technique, x.prix_souhaite, s.prix_manuel_max || p.max_achat, p.leboncoin, p.argus, s.prix_manuel_vente || p.vente_estime, s.offre, s.prix_achat, (d.photos || []).length, s.notes].map(cell).join(';');
        });
        res.attachment(`lunicar-demandes-${new Date().toISOString().slice(0, 10)}.csv`).type('text/csv; charset=utf-8')
            .send('﻿' + [cols.join(';'), ...lignes].join('\r\n'));
    }));

    // Conversions hors ligne Google Ads : les voitures achetées issues d'un clic publicitaire.
    // À importer dans Google Ads > Objectifs > Conversions > Importer (fichier CSV).
    r.get('/api/admin/conversions-ads.csv', ok(async (req, res) => {
        res.attachment(`lunicar-conversions-ads-${new Date().toISOString().slice(0, 10)}.csv`).type('text/csv; charset=utf-8')
            .send(csvConversions(await store.listerDemandes()));
    }));

    // ---------------- Import Gmail (anciennes demandes)
    r.post('/api/admin/import-gmail', ok(async (req, res) => {
        if (importEnCours) return res.status(409).json({ error: 'Import déjà en cours' });
        importEnCours = gmail.importer({ depuis: (req.body || {}).depuis })
            .catch(e => { console.error('Import Gmail :', e.message); return store.ecrireReglage('gmail_import', { date: new Date().toISOString(), erreur: e.message }); })
            .finally(() => { importEnCours = null; });
        res.status(202).json({ success: true });
    }));

    // ---------------- Messages de contact
    r.get('/api/admin/messages', ok(async (req, res) => res.json(await store.listerMessages())));
    r.patch('/api/admin/messages/:id', ok(async (req, res) => { await store.marquerMessage(req.params.id, (req.body || {}).lu); res.json({ success: true }); }));

    // ---------------- Veille forums : suggestions de réponses à poster à la main (le robot ne poste jamais)
    r.get('/api/admin/veille', ok(async (req, res) => {
        const journal = (await store.lireReglage('veille_journal', [])) || [];
        res.json({ suggestions: await veille.lireSuggestions(), etat: veille.etat(), dernier: journal[0] || null });
    }));
    r.post('/api/admin/veille/chercher', ok(async (req, res) => {
        const deja = veille.etat().en_cours;
        if (!deja) veille.passage('manuel').catch(e => console.error('Veille :', e.message));
        res.status(202).json({ success: true, deja_en_cours: deja });
    }));
    r.patch('/api/admin/veille/:id', ok(async (req, res) => {
        const s = await veille.majSuggestion(req.params.id, req.body || {});
        return s ? res.json(s) : res.status(404).json({ error: 'Suggestion introuvable' });
    }));

    // ---------------- Annonces Leboncoin : tri des e-mails d'alertes (le robot ne visite pas leboncoin.fr)
    r.get('/api/admin/annonces', ok(async (req, res) => {
        const journal = (await store.lireReglage('annonces_journal', [])) || [];
        const total = journal.reduce((s, j) => s + (j.alertes || 0), 0);
        res.json({ annonces: await annonces.lireAnnonces(), etat: await annonces.etat(), dernier: journal[0] || null, alertes_recues: total });
    }));
    r.post('/api/admin/annonces/relever', ok(async (req, res) => {
        const deja = (await annonces.etat()).en_cours;
        if (!deja) annonces.passage('manuel').then(j => annonces.notifier(j.interessantes)).catch(e => console.error('Annonces :', e.message));
        res.status(202).json({ success: true, deja_en_cours: deja });
    }));
    r.patch('/api/admin/annonces/:id', ok(async (req, res) => {
        const b = req.body || {};
        const a = await annonces.majAnnonce(req.params.id, { statut: b.statut, ...(typeof b.note === 'string' ? { note: b.note } : {}) });
        return a ? res.json(a) : res.status(404).json({ error: 'Annonce introuvable' });
    }));
    // Estimation complète (avec recherche web, ≈ 0,15 à 0,30 €) : seulement à la demande, une à la fois.
    r.post('/api/admin/annonces/:id/estimation', ok(async (req, res) => {
        const id = req.params.id;
        const a = (await annonces.lireAnnonces()).find(x => x.id === id);
        if (!a) return res.status(404).json({ error: 'Annonce introuvable' });
        if (!estimation.actif()) return res.status(503).json({ error: 'ANTHROPIC_API_KEY non défini : estimation désactivée' });
        if (a.estimation_complete_statut === 'en_cours') return res.status(202).json({ success: true, deja_en_cours: true });
        await annonces.majAnnonce(id, { estimation_complete_statut: 'en_cours', estimation_complete_erreur: null });
        const d = { ref: 'LBC', created_at: new Date().toISOString(), data: annonces.versDemande(a), suivi: {}, photos: [] };
        estimation.estimer(d)
            .then(e => annonces.majAnnonce(id, { estimation_complete: { prix: e.prix, resume: e.resume, attractivite: e.attractivite && { score: e.attractivite.score, verdict: e.attractivite.verdict, resume: e.attractivite.resume }, points_attention: (e.points_attention || []).slice(0, 4), questions_a_poser: (e.questions_a_poser || []).slice(0, 5), date: e.date, modele: e.modele }, estimation_complete_statut: 'ok' }))
            .catch(e => { console.error('Annonces, estimation complète :', e.message); return annonces.majAnnonce(id, { estimation_complete_statut: 'erreur', estimation_complete_erreur: e.message.slice(0, 300) }); });
        res.status(202).json({ success: true });
    }));
    // Crée une demande dans le CRM, origine « Leboncoin », pré-remplie avec l'annonce (sans téléphone : on contacte via Leboncoin).
    r.post('/api/admin/annonces/:id/demande', ok(async (req, res) => {
        const id = req.params.id;
        const a = (await annonces.lireAnnonces()).find(x => x.id === id);
        if (!a) return res.status(404).json({ error: 'Annonce introuvable' });
        if (a.demande_ref && await store.lireDemande(a.demande_ref)) return res.json({ ref: a.demande_ref, existante: true });
        const ligne = store.ligneDepuisDemande({ id: require('crypto').randomUUID(), createdAt: new Date().toISOString(), type: 'estimation', ...annonces.versDemande(a) }, { origine: 'leboncoin' });
        if (a.estimation_complete && a.estimation_complete.prix) ligne.suivi = { notes: `Estimation complète faite depuis l'écran Annonces : prix max ${a.estimation_complete.prix.max_achat} €, revente ${a.estimation_complete.prix.vente_estime} €.` };
        const d = await store.enregistrerDemande(ligne);
        await annonces.majAnnonce(id, { demande_ref: d.ref });
        res.json({ ref: d.ref });
    }));

    // ---------------- Base marché Leboncoin (Sonar) : clé de collecte et état
    r.post('/api/admin/marche/cle', ok(async (req, res) => { const b = req.body || {}; const c = require('./marche').nouvelleCle({ jours: b.jours, nom: b.nom }); res.json({ cle: c.valeur, expire: new Date(c.expire).toISOString(), nom: c.nom }); }));
    r.get('/api/admin/marche/releves', ok(async (req, res) => {
        const l = require('./marche').tous();
        if (req.query.plaque) return res.json(require('./marche').releve(req.query.plaque));
        res.json(l.map(x => ({ plaque: x.plaque, ref: x.ref, v: (x.version || {}).label, an: (x.version || {}).annee, km: x.km, moy: x.moyenne, fia: x.fiabilite, tba: (x.tranches[0] || [])[2], ventes: x.ventes && [x.ventes.prix, x.ventes.jours, x.ventes.nb],
            od: (x.offre_demande || [])[0], ann: x.annonces && [x.annonces.mediane, x.annonces.nb, x.annonces.age_median], pts: (x.points || []).length, err: x.erreur, sugg: (x.version || {}).suggeree })));
    }));
    // Estimation par le marché Leboncoin (lib/marche-analyse.js) : une analyse par demande, la matrice par modèle, les réglages.
    const MA = require('./marche-analyse');
    r.get('/api/admin/marche/analyses', ok(async (req, res) => res.json(await MA.analyses(await store.listerDemandes()))));

    // ---- Analyse approfondie du Mac mini (lib/analyse-vehicule.js)
    const AV = require('./analyse-vehicule');
    // Résumés pour la liste (badge annonce Leboncoin, offre, risques rouges) : lus dans le fichier des analyses, sans recalcul.
    r.get('/api/admin/analyses-vehicules', ok(async (req, res) => {
        const l = AV.lire().analyses, o = {};
        for (const [ref, a] of Object.entries(l)) if (a.resume || a.etat) o[ref] = { ...(a.resume || {}), etat: a.etat };
        res.json(o);
    }));
    r.get('/api/admin/demandes/:ref/analyse', ok(async (req, res) => {
        const d = await store.lireDemande(req.params.ref);
        if (!d) return res.status(404).json({ error: 'Demande introuvable' });
        res.json(await AV.calculer(d));
    }));
    // Relancer : le Mac mini la reprend au prochain tour (recherches Leboncoin et lecture des textes refaites).
    r.post('/api/admin/demandes/:ref/analyse/relancer', ok(async (req, res) => {
        AV.majAnalyse(req.params.ref, { relancer: true, etat: 'a_refaire' });
        res.json({ ok: true });
    }));
    // Annonce Leboncoin : « c'est la sienne » ou « pas la sienne » (elle ne reviendra pas).
    r.post('/api/admin/demandes/:ref/analyse/annonce', ok(async (req, res) => {
        const b = req.body || {}, a = AV.analyse(req.params.ref) || {}, id = String(b.id || '').slice(0, 20);
        if (!id) return res.status(400).json({ error: 'Annonce manquante' });
        const champs = b.decision === 'oui' ? { annonce_confirmee: id } : { annonce_refusees: [...new Set([...(a.annonce_refusees || []), id])], ...(a.annonce_confirmee === id ? { annonce_confirmee: null } : {}) };
        AV.majAnalyse(req.params.ref, champs);
        const d = await store.lireDemande(req.params.ref);
        const c = await AV.calculer(d); AV.majAnalyse(req.params.ref, { resume: AV.resume(c) });
        res.json(c);
    }));
    // Fiches moteur : liste, validation (le brouillon entre alors dans le prix), modification.
    r.post('/api/admin/analyse/relancer-lot', ok(async (req, res) => res.json(await AV.relancerLot(req.body || {}))));
    r.get('/api/admin/macmini', ok(async (req, res) => res.json(await require('./macmini').statut())));
    r.get('/api/admin/fiches-moteur', ok(async (req, res) => res.json(AV.fiches())));
    r.put('/api/admin/fiches-moteur/:id', ok(async (req, res) => res.json(AV.validerFiche(req.params.id, req.body || {}))));
    r.get('/api/admin/analyse/bareme', ok(async (req, res) => res.json({ ...AV.BAREME, ...((await store.lireReglage('analyse_bareme', {})) || {}) })));
    r.put('/api/admin/analyse/bareme', ok(async (req, res) => { await store.ecrireReglage('analyse_bareme', req.body || {}); res.json({ ok: true }); }));
    r.get('/api/admin/marche/matrice', ok(async (req, res) => res.json({ lignes: MA.matrice(), reglages: { ...(await MA.reglages()), frais: MA.fraisDe(await MA.reglages()) } })));
    r.put('/api/admin/marche/reglages', ok(async (req, res) => {
        const b = req.body || {}, v = { ...(await store.lireReglage('marche_reglages', {})) };
        for (const k of Object.keys(MA.DEFAUT)) if (b[k] != null && b[k] !== '') v[k] = Math.max(0, Number(String(b[k]).replace(',', '.')) || 0);
        await store.ecrireReglage('marche_reglages', v);
        res.json({ ...(await MA.reglages()), frais: MA.fraisDe(await MA.reglages()) });
    }));
    r.get('/api/admin/marche/etat', ok(async (req, res) => {
        const l = require('./marche').tous();
        res.json({ releves: l.length, avec_prix: l.filter(x => x.moyenne).length, avec_ventes: l.filter(x => x.ventes && x.ventes.nb).length, points_km: l.reduce((t, x) => t + (x.points || []).length, 0), erreurs: l.filter(x => x.erreur).length, maj: require('./marche').lire().maj });
    }));

    // ---------------- Boîte mail contact@ : lecture, réponse avec le gabarit LUNICAR, lien avec le CRM
    const resumeDemande = d => d ? { ref: d.ref, nom: [((d.data || {}).prenom), ((d.data || {}).nom)].filter(Boolean).join(' '), vehicule: (d.data || {}).vehicule || '', statut: d.statut } : null;
    r.get('/api/admin/boite', ok(async (req, res) => {
        const journal = (await store.lireReglage('boite_journal', [])) || [];
        res.json({ messages: await boite.lister(), etat: await boite.etat(), dernier: journal[0] || null });
    }));
    r.post('/api/admin/boite/relever', ok(async (req, res) => {
        if (!boite.imap()) return res.status(503).json({ error: 'Boîte non configurée (CONTACT_IMAP_USER / CONTACT_IMAP_PASS).' });
        const deja = (await boite.etat()).en_cours;
        if (!deja) boite.relever('manuel').catch(e => console.error('Boîte :', e.message));
        res.status(202).json({ success: true, deja_en_cours: deja });
    }));
    r.get('/api/admin/boite/:id', ok(async (req, res) => {
        const l = await boite.lire(req.params.id);
        if (!l) return res.status(404).json({ error: 'E-mail introuvable' });
        const d = l.message.ref ? await store.lireDemande(l.message.ref) : null;
        res.json({ ...l, demande: resumeDemande(d), objet_re: boite.reObjet(l.message.objet), modeles: boite.modeles(l.message, d),
            a: l.message.reply_to || l.message.de, tous: boite.autresDestinataires(l.message), signature: contact.signature(),
            ia: boiteIa.active(), champs_ia: boiteIa.CHAMPS, listes_ia: { mecanique: boiteIa.MECANIQUE, carrosserie: boiteIa.CARROSSERIE },
            etat: contact.etat(), limites: { objet: contact.LIMITE_OBJET, texte: contact.LIMITE_TEXTE } });
    }));
    r.patch('/api/admin/boite/:id', ok(async (req, res) => {
        const b = req.body || {};
        const m = await boite.maj(req.params.id, { ...(typeof b.lu === 'boolean' ? { lu: b.lu } : {}), ...(b.categorie ? { categorie: b.categorie } : {}) });
        if (m && m.formulaire && typeof b.lu === 'boolean') await store.marquerMessage(m.id.replace(/^form-/, ''), b.lu).catch(() => {});
        return m ? res.json(m) : res.status(404).json({ error: 'E-mail introuvable' });
    }));
    // Réponse : en réponse au fil (In-Reply-To/References), gabarit LUNICAR ; copie dans la fiche si une demande est liée.
    // Message d'origine cité (réponse) ou en-tête de transfert.
    const quand = iso => new Date(iso).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const citationDe = (m, transfert) => ({
        entete: transfert ? ['---------- Message transféré ----------', `De : ${m.nom ? m.nom + ' ' : ''}<${m.de}>`, `Date : ${quand(m.date)}`, `Objet : ${m.objet || ''}`, m.a ? `À : ${m.a}` : ''].filter(Boolean).join('\n')
            : `Le ${quand(m.date)}, ${m.nom ? m.nom + ' <' + m.de + '>' : m.de} a écrit :`,
        texte: contact.citation(m.texte || '') || m.texte || ''
    });
    const oui = v => v === true || v === '1' || v === 'true';
    // Envoi depuis la boîte : mode « repondre » (défaut), « tous » ou « transferer ». Champs : a, cc, cci, objet, texte,
    // citer (message d'origine sous la réponse), joindre_origine (transfert : pièces jointes reçues), pieces (fichiers).
    async function envoiBoite(m, b, req) {
        const mode = ['tous', 'transferer'].includes(b.mode) ? b.mode : 'repondre', transfert = mode === 'transferer';
        const d = !transfert && m.ref ? await store.lireDemande(m.ref) : null;
        const pieces = [...(transfert && oui(b.joindre_origine) ? await boite.piecesOrigine(m) : []), ...piecesJointes(req)];
        if (pieces.reduce((t, p) => t + p.contenu.length, 0) > 20 * 1024 * 1024) throw Object.assign(new Error('Pièces jointes trop lourdes : 20 Mo au total au maximum.'), { status: 400 });
        const a = String(b.a || '').trim() || (transfert ? '' : m.reply_to || m.de);
        const envoye = await contact.envoyerReponse({ a, cc: b.cc, cci: b.cci, objet: b.objet, texte: b.texte, pieces,
            citation: transfert || oui(b.citer) ? citationDe(m, transfert) : null, type: transfert ? 'transfert_boite' : 'reponse_boite',
            ...(transfert ? {} : { inReplyTo: m.message_id, references: m.references }), ref: d ? d.ref : '' });
        return { envoye, d, mode };
    }
    r.post('/api/admin/boite/:id/repondre', avecPj(essai(async (req, res) => {
        const l = await boite.lire(req.params.id);
        if (!l) return res.status(404).json({ error: 'E-mail introuvable' });
        const m = l.message, b = req.body || {};
        const { envoye, d, mode } = await envoiBoite(m, b, req);
        const fiche = await boite.maj(m.id, { reponse: { date: envoye.date, mode, objet: envoye.objet, texte: envoye.texte, a: envoye.a, ...(envoye.copie ? { copie: envoye.copie } : {}), ...(envoye.fichiers_joints ? { fichiers_joints: envoye.fichiers_joints } : {}), message_id: envoye.message_id } });
        let demande = null;
        if (d) {
            const frais = (await store.lireDemande(d.ref)) || d;
            const suivi = { ...frais.suivi }, histo = [...(suivi.historique || [])], champs = {};
            // Le message reçu d'abord (s'il n'est pas encore dans le fil), puis la réponse.
            suivi.emails = fusionEmails(suivi.emails, [boite.versFil(m), envoye]);
            histo.unshift({ date: envoye.date, type: 'email', quoi: `E-mail envoyé au client (réponse depuis la boîte) : ${envoye.objet}` });
            if (frais.statut === 'nouvelle') { champs.statut = 'contactee'; histo.unshift({ date: envoye.date, quoi: `Statut : ${store.STATUTS.contactee}` }); }
            if (relances.ACTIFS.includes(champs.statut || frais.statut) && !suivi.archivee) programmer(suivi, histo);
            suivi.historique = histo.slice(0, 300);
            demande = resumeDemande(await store.majDemande(d.ref, { ...champs, suivi }));
        }
        res.json({ success: true, message: fiche, envoye: { date: envoye.date, a: envoye.a, objet: envoye.objet }, demande });
    })));
    r.post('/api/admin/boite/:id/apercu', avecPj(essai(async (req, res) => {
        const l = await boite.lire(req.params.id);
        if (!l) return res.status(404).json({ error: 'E-mail introuvable' });
        const b = req.body || {}, transfert = b.mode === 'transferer';
        const pieces = [...(transfert && oui(b.joindre_origine) ? await boite.piecesOrigine(l.message) : []), ...piecesJointes(req)];
        res.json(await contact.apercu({ ref: l.message.ref || 'BOITE' }, { objet: b.objet, texte: b.texte, a: b.a_apercu, pieces,
            citation: transfert || oui(b.citer) ? citationDe(l.message, transfert) : null, ...(l.message.ref ? {} : { pied: 'Vous recevez cet e-mail en réponse à votre message à LUNICAR.' }) }));
    })));
    // Nouveau message libre depuis la boîte contact (partenaires, médias…) : hors fil, hors CRM, signature ajoutée.
    r.post('/api/admin/boite/nouveau', avecPj(essai(async (req, res) => {
        const b = req.body || {};
        const envoye = await contact.envoyerReponse({ a: b.a, cc: b.cc, cci: b.cci, objet: b.objet, texte: contact.signer(b.texte),
            pieces: piecesJointes(req), type: 'nouveau_boite', pied: 'LUNICAR · rachat de voitures · lunicar.fr' });
        res.json({ success: true, envoye: { date: envoye.date, a: envoye.a, objet: envoye.objet } });
    })));
    // Pièce jointe reçue, relue sur la boîte (lecture seule) et ouverte dans l'admin.
    r.get('/api/admin/boite/:id/pieces/:n', essai(async (req, res) => {
        const l = await boite.lire(req.params.id);
        if (!l) return res.status(404).json({ error: 'E-mail introuvable' });
        const p = (await boite.piecesOrigine(l.message))[Number(req.params.n)];
        if (!p) return res.status(404).json({ error: 'Pièce jointe introuvable' });
        const affichable = /^(image\/(png|jpe?g|gif|webp)|application\/pdf|text\/plain)$/i.test(p.type);
        res.set('Content-Type', affichable ? p.type : 'application/octet-stream');
        res.set('Content-Disposition', `${affichable ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(p.nom)}`);
        res.set('X-Content-Type-Options', 'nosniff');
        res.send(p.contenu);
    }));

    // Analyse IA : vendeur + véhicule lus dans l'e-mail, gardés sur la fiche de l'e-mail.
    r.post('/api/admin/boite/:id/analyse', essai(async (req, res) => {
        const l = await boite.lire(req.params.id);
        if (!l) return res.status(404).json({ error: 'E-mail introuvable' });
        const analyse = await boiteIa.analyser(l.message);
        res.json({ analyse, message: await boite.maj(l.message.id, { analyse }) });
    }));
    // Fiche depuis l'analyse (champs relus dans l'admin) : complète la demande liée (champs vides seulement)
    // ou crée une demande « E-mail » ; les photos et PDF du mail y sont rangés (carte grise lue au passage).
    r.post('/api/admin/boite/:id/fiche', essai(async (req, res) => {
        const l = await boite.lire(req.params.id);
        if (!l) return res.status(404).json({ error: 'E-mail introuvable' });
        const m = l.message, b = req.body || {}, saisis = b.champs || {};
        const a = (m.reply_to || m.de || '').toLowerCase();
        const champs = {};
        for (const k of Object.keys(boiteIa.CHAMPS)) { const v = String(saisis[k] == null ? '' : saisis[k]).trim().slice(0, 200); if (v) champs[k] = v; }
        if (champs.plaque) champs.plaque = champs.plaque.toUpperCase();
        if (champs.kilometrage) champs.kilometrage = champs.kilometrage.replace(/[^\d]/g, '');
        if (champs.prix_souhaite) champs.prix_souhaite = champs.prix_souhaite.replace(/[^\d]/g, '');
        if (champs.telephone) { const t = require('./config').parsePhone(champs.telephone); if (t) { champs.telephone = t.display; champs.telephone_intl = t.intl; } }
        const defauts = String(b.defauts || '').trim().slice(0, 1000);
        let d = m.ref ? await store.lireDemande(m.ref) : null, creee = false;
        if (!d && contact.emailValide(a)) d = boite.indexDemandes(await store.listerDemandes()).get(a) || null;
        if (d) {
            const x = d.data || {}, ajout = {};
            for (const [k, v] of Object.entries(champs)) if (!String(x[k] || '').trim()) ajout[k] = v;
            if (defauts && !String(x.message || '').includes(defauts)) ajout.message = [x.message, `Défauts cités par e-mail : ${defauts}`].filter(Boolean).join('\n\n');
            const suivi = { ...(d.suivi || {}) };
            suivi.historique = [{ date: new Date().toISOString(), quoi: `Fiche complétée depuis l'e-mail « ${m.objet || 'sans objet'} » (analyse IA) : ${Object.keys(ajout).map(k => boiteIa.CHAMPS[k] || 'défauts').join(', ') || 'rien de nouveau'}` }, ...(suivi.historique || [])].slice(0, 300);
            d = await store.majDemande(d.ref, { data: { ...x, ...ajout }, suivi });
        } else {
            const corps = (contact.citation(m.texte || '') || m.texte || '').slice(0, 3000);
            const mots = String(m.nom || '').replace(/[<>"]/g, '').trim().split(/\s+/).filter(Boolean);
            const ligne = store.ligneDepuisDemande({
                id: require('crypto').randomUUID(), createdAt: new Date().toISOString(), type: 'estimation',
                ...champs, prenom: champs.prenom || mots[0] || '', nom: champs.nom || mots.slice(1).join(' '), email: contact.emailValide(a) ? a : '', origine: 'E-mail',
                // Le mail complet reste dans la boîte (lié à la fiche) : la fiche ne garde que les défauts, sinon le texte du mail.
                message: defauts || [`E-mail reçu le ${new Date(m.date).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' })} : « ${m.objet || 'sans objet'} »`, corps].join('\n\n')
            }, { origine: 'email' });
            d = await store.enregistrerDemande(ligne); creee = true;
        }
        const memes = (await boite.lister()).filter(x => x.categorie === 'utile' && !x.ref && ((x.reply_to || x.de) === a || x.de === a)).map(x => x.id);
        await boite.lier([...new Set([m.id, ...memes])], d.ref);
        // Photos et PDF du mail rangés dans la fiche (carte grise lue au passage).
        let pieces = 0;
        if ((m.pieces || []).some(p => /^(image\/|application\/pdf)/.test(p.type))) {
            try {
                const f = (await boite.piecesOrigine(m)).filter(p => /^(image\/|application\/pdf)/.test(p.type) && p.contenu.length <= 10 * 1024 * 1024).slice(0, 10);
                pieces = f.length;
                if (f.length) await require('./carte-grise').traiterPieces(d.ref, f, { origine: 'e-mail du client' });
            } catch (e) { console.error('Boîte, pièces vers la fiche :', e.message); }
        }
        res.json({ ref: d.ref, creee, pieces });
    }));
    // Crée une demande (origine « E-mail ») depuis un e-mail non lié : nom, adresse, texte ; les e-mails de la même adresse y sont reliés.
    r.post('/api/admin/boite/:id/demande', ok(async (req, res) => {
        const l = await boite.lire(req.params.id);
        if (!l) return res.status(404).json({ error: 'E-mail introuvable' });
        const m = l.message;
        if (m.ref && await store.lireDemande(m.ref)) return res.json({ ref: m.ref, existante: true });
        const a = (m.reply_to || m.de || '').toLowerCase();
        if (!contact.emailValide(a)) return res.status(400).json({ error: 'Adresse de l\'expéditeur invalide' });
        const deja = boite.indexDemandes(await store.listerDemandes()).get(a);
        let ref = deja && deja.ref;
        if (!ref) {
            const mots = String(m.nom || '').replace(/[<>"]/g, '').trim().split(/\s+/).filter(Boolean);
            const corps = (contact.citation(m.texte || '') || m.texte || '').slice(0, 3000);
            const ligne = store.ligneDepuisDemande({
                id: require('crypto').randomUUID(), createdAt: new Date().toISOString(), type: 'estimation',
                prenom: mots[0] || '', nom: mots.slice(1).join(' '), email: a,
                message: `E-mail reçu le ${new Date(m.date).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' })} : « ${m.objet || 'sans objet'} »\n\n${corps}`,
                origine: 'E-mail'
            }, { origine: 'email' });
            ref = (await store.enregistrerDemande(ligne)).ref;
        }
        const memes = (await boite.lister()).filter(x => x.categorie === 'utile' && !x.ref && ((x.reply_to || x.de) === a || x.de === a)).map(x => x.id);
        await boite.lier([...new Set([m.id, ...memes])], ref);
        res.json({ ref, existante: !!deja });
    }));

    // Fiche Google Business : avis, réponses (relues avant publication), statistiques, publications, infos.
    const gbp = require('./gbp');
    const gb = fn => async (req, res) => {
        try { await fn(req, res); } catch (e) { res.status(e.status || 500).json({ error: e.message, code: e.code }); }
    };
    r.get('/api/admin/gbp/etat', gb(async (req, res) => res.json(await gbp.etat())));
    r.get('/api/admin/gbp/avis', gb(async (req, res) => res.json(await gbp.avis())));
    r.post('/api/admin/gbp/avis/proposition', gb(async (req, res) => res.json({ texte: await gbp.proposerReponse(req.body || {}) })));
    r.put('/api/admin/gbp/avis/:id/reponse', gb(async (req, res) => res.json(await gbp.repondre(req.params.id, (req.body || {}).texte))));
    r.delete('/api/admin/gbp/avis/:id/reponse', gb(async (req, res) => res.json(await gbp.supprimerReponse(req.params.id))));
    r.get('/api/admin/gbp/stats', gb(async (req, res) => res.json(await gbp.stats(Math.min(Math.max(Number(req.query.jours) || 28, 7), 180)))));
    r.get('/api/admin/gbp/publications', gb(async (req, res) => res.json(await gbp.publications())));
    r.post('/api/admin/gbp/publications', gb(async (req, res) => res.json(await gbp.publier(req.body || {}))));
    r.post('/api/admin/gbp/publications/proposition', gb(async (req, res) => res.json({ texte: await gbp.proposerPublication((req.body || {}).sujet) })));
    r.get('/api/admin/gbp/infos', gb(async (req, res) => res.json(await gbp.infos())));

    return r;
};

// Conversions hors ligne pour Google Ads, à partir du gclid enregistré avec la demande (aucun cookie requis).
// Niveau 1 « Lead qualifié » : toute demande envoyée depuis un clic Ads, à sa date de réception (formulaires abandonnés
// et demandes rangées « Sans suite » — les fantaisistes — exclus). Niveau 2 « Voiture achetée » : achat, marge en valeur.
function csvConversions(demandes, entete = true) {
    const lignes = [];
    const heure = iso => {
        const d = new Date(iso), local = d.toLocaleString('sv-SE', { timeZone: 'Europe/Paris' });
        if (entete) return local;
        const ecart = Math.round((new Date(local.replace(' ', 'T') + 'Z') - d) / 60000);
        const p = n => String(Math.floor(Math.abs(n))).padStart(2, '0');
        return `${local.replace(' ', 'T')}${ecart >= 0 ? '+' : '-'}${p(ecart / 60)}:${p(ecart % 60)}`;
    };
    for (const d of demandes) {
        const clic = (d.data || {}).clic_ads || '';
        if (!clic || d.origine === 'abandon' || d.statut === 'sans_suite') continue;
        const [type, id] = clic.split('=');
        const ids = [type === 'gclid' ? id : '', type === 'gbraid' ? id : '', type === 'wbraid' ? id : ''];
        const s = d.suivi || {}, histo = s.historique || [];
        // Google refuse une conversion plus de 90 jours après le clic (≈ la date de la demande).
        const limite = new Date(d.created_at).getTime() + 88 * 864e5;
        lignes.push([...ids, 'Lead qualifié', heure(d.created_at), '', '']);
        if (d.statut === 'achetee') {
            const quand = (histo.find(h => /Achetée/.test(h.quoi)) || {}).date || d.updated_at;
            const vente = Number(s.prix_manuel_vente || ((d.estimation || {}).prix || {}).vente_estime) || 0;
            const marge = vente && Number(s.prix_achat) ? Math.max(0, vente - Number(s.prix_achat)) : '';
            if (new Date(quand).getTime() <= limite) lignes.push([...ids, 'Voiture achetée', heure(quand), marge, marge === '' ? '' : 'EUR']);
        }
    }
    // Guillemets seulement si nécessaire (le Gestionnaire de données valide mal les champs vides entre guillemets).
    const cell = v => /[",\r\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
    return [...(entete ? ['Parameters:TimeZone=Europe/Paris'] : []), 'Google Click ID,GBRAID,WBRAID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency',
        ...lignes.map(l => l.map(cell).join(','))].join('\r\n');
}

function ficheTexte(d) {
    const x = d.data || {}; const e = d.estimation; const s = d.suivi || {};
    const l = [`LUNICAR · demande ${d.ref} · ${d.created_at.slice(0, 16).replace('T', ' ')}`, ''];
    const champs = [['Vendeur', [x.prenom, x.nom].filter(Boolean).join(' ')], ['Téléphone', x.telephone], ['E-mail', x.email], ['Ville', [x.code_postal, x.ville].filter(Boolean).join(' ')],
        ['Véhicule', x.vehicule], ['Année', x.annee], ['Kilométrage', x.kilometrage], ['Plaque', x.plaque], ['VIN', x.vin || (x.fiche_api || {}).vin],
        ['Mécanique', x.mecanique], ['Carrosserie', x.carrosserie], ['Contrôle technique', x.controle_technique], ['Prix souhaité', x.prix_souhaite], ['Message', x.message],
        ['Statut', store.STATUTS[d.statut]], ['Offre faite', s.offre], ['Prix d\'achat', s.prix_achat], ['Notes', s.notes]];
    champs.forEach(([k, v]) => v && l.push(`${k} : ${v}`));
    if (e && e.prix) {
        l.push('', 'ESTIMATION', `Prix max d'achat : ${e.prix.max_achat} €`, `Leboncoin (médiane) : ${e.prix.leboncoin} €`, `Cote Argus : ${e.prix.argus} €`, `Prix de vente estimé : ${e.prix.vente_estime} €`, '', e.resume || '');
    }
    return l.join('\n');
}

module.exports.csvConversions = csvConversions;
