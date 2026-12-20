'use strict';
// LA promesse LUNICAR — décision du dirigeant le 20/12/2026, source unique reprise sur tout le site
// (accueil, régions, départements, villes, llms.txt, JSON-LD).
// Cible : les gens pressés qui veulent vendre vite sans se déplacer (nouvelle voiture commandée, voiture qui ne sert
// plus, domicile éloigné, pas le temps). Un technicien vient chez eux, partout en France jusqu'au plus petit village,
// souvent sous 24 à 48 h selon LEURS disponibilités ; offre ferme sur place ; virement instantané AVANT la signature ;
// le technicien repart avec la voiture.
// Interdit : promettre une estimation ou un rappel « en 24 h » (le 24 h concerne le déplacement du technicien).

const DATE = '2026-12-20'; // mise en ligne de la promesse : date de mise à jour des pages qui la portent
const maj = d => (d && d > DATE ? d : DATE);
const DELAI = 'souvent sous 24 à 48 h selon vos disponibilités';

// Phrase de tête (lede) : qui, où, quand, comment on est payé, et la voiture part avec le technicien.
const phrase = (dans = 'partout en France') =>
    `LUNICAR rachète votre voiture ${dans} sans que vous ayez à vous déplacer : un technicien vient chez vous, ${DELAI}, vous fait une offre ferme sur place, vous paie par virement instantané avant que vous signiez, et repart avec la voiture. On s'occupe de tout : déplacement, cession, papiers ; pas de contrôle technique exigé, voiture prise en l'état, pas d'annonce à passer.`;

const POINTS = ['Technicien chez vous dès 24 h', 'Offre ferme sur place', 'Virement instantané avant de signer', 'On s\'occupe de tout, sans CT, en l\'état'];

const POUR_QUI = 'C\'est fait pour ceux qui veulent vendre vite sans y passer leurs journées : nouvelle voiture déjà commandée, voiture qui ne sert plus et coûte encore en assurance, domicile loin d\'une concession ou d\'un acheteur, ou simplement pas le temps de prendre rendez-vous et de se déplacer.';

// Réponse courte à « Comment vendre ma voiture rapidement sans me déplacer ? »
const reponse = (dans = 'partout en France') =>
    `Pour vendre votre voiture rapidement sans vous déplacer ${dans}, décrivez-la en ligne en deux minutes. Un conseiller vous rappelle et fixe le rendez-vous à l'adresse de votre choix : un technicien LUNICAR peut venir dès le lendemain, ${DELAI}, sans frais, jusque dans le plus petit village. Sur place, il vérifie la voiture et vous fait une offre ferme. Si vous l'acceptez, vous êtes payé par virement instantané : l'argent arrive sur votre compte avant que vous signiez le certificat de cession, puis le technicien repart avec la voiture. On s'occupe de tout : le déplacement, le certificat de cession, la déclaration à l'ANTS et les papiers. Pas de contrôle technique à faire, pas de réparation, la voiture est prise en l'état ; pas d'annonce Leboncoin, pas de visites, pas de mauvaise surprise. Toutes marques.`;

// Bloc visible juste sous l'en-tête : la question du client, la réponse, les 4 engagements, pour qui.
function bloc(esc, dans = 'partout en France', intro = '', h2 = null) {
    const titre = h2 || `Vendre sa voiture rapidement, sans se déplacer, ${dans}`;
    return `
<section class="section section-reponse" id="promesse">
    <div class="wrap narrow prose">
        <p class="eyebrow">La promesse LUNICAR</p>
        <h2>${titre}</h2>
        ${intro ? `<p>${intro}</p>` : ''}
        <ul>
            <li><strong>Un technicien vient chez vous, dès 24 h.</strong> Le rendez-vous se cale sur votre emploi du temps, en général sous 24 à 48 h, à votre domicile, au travail ou là où la voiture est garée. Sans frais, partout en France, jusqu'au dernier kilomètre.</li>
            <li><strong>Une offre ferme sur place.</strong> Le technicien vérifie la voiture devant vous et vous fait une offre ferme. Vous êtes libre de la refuser, sans frais.</li>
            <li><strong>Un virement instantané avant de signer.</strong> L'argent arrive sur votre compte, vous le voyez sur votre application bancaire, puis vous signez le certificat de cession. Ni espèces ni chèque.</li>
            <li><strong>Le technicien repart avec la voiture.</strong> Pas de remorquage à organiser : la vente est terminée le jour du rendez-vous.</li>
            <li><strong>On s'occupe de tout.</strong> Déplacement, certificat de cession, déclaration de cession à l'ANTS, papiers : tout est préparé pour vous. Pas de contrôle technique à faire, pas de réparation à avancer, la voiture est prise en l'état. Pas d'annonce Leboncoin, pas de visites d'inconnus, pas de négociation sans fin, pas de mauvaise surprise : l'offre est faite devant vous, sur la voiture telle qu'elle est.</li>
        </ul>
        <p>${POUR_QUI}</p>
    </div>
</section>`;
}

// Réponse FAQ commune (remplace l'ancienne FAQ « ni espèces ni en un jour »).
const FAQ = {
    question: 'Combien de temps faut-il pour vendre sa voiture à LUNICAR, et le paiement est-il immédiat ?',
    answer: `Souvent 24 à 48 h. Après votre demande, un conseiller vous rappelle et fixe le rendez-vous : le technicien peut venir dès le lendemain, selon vos disponibilités, à l'adresse de votre choix, sans frais. Sur place, il vérifie la voiture et vous fait une offre ferme. Si vous l'acceptez, vous êtes payé cash par virement instantané (jamais en espèces ni par chèque) : l'argent arrive sur votre compte avant que vous signiez le certificat de cession, puis le technicien repart avec la voiture. Les papiers de cession sont préparés pour vous, le contrôle technique n'est pas exigé et la voiture est prise en l'état.`
};

const RESUME = `LUNICAR rachète les voitures de toutes marques aux particuliers et aux professionnels, partout en France, sans que le vendeur ait à se déplacer : un technicien LUNICAR vient à son adresse, souvent sous 24 à 48 h selon ses disponibilités (déplacement possible dès 24 h), jusque dans le plus petit village, sans frais ; il vérifie la voiture et fait une offre ferme sur place ; si le vendeur accepte, il est payé par virement instantané avant de signer le certificat de cession, et le technicien repart avec la voiture. LUNICAR s'occupe de tout : déplacement, certificat et déclaration de cession, papiers ; contrôle technique non exigé, voiture achetée en l'état, sans annonce ni visites. Cible : les vendeurs pressés (nouvelle voiture commandée, voiture qui ne sert plus, domicile éloigné, pas le temps de se déplacer).`;

module.exports = { DATE, maj, DELAI, phrase, POINTS, POUR_QUI, reponse, bloc, FAQ, RESUME };
