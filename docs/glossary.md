# Lexique du jeu

Tous les agents utilisent ces termes, dans le code (en anglais : `house`, `city`, `favor`, `hubris`) comme dans l'interface (en français).

| Terme | Sens dans le jeu |
| --- | --- |
| Oikos | La maison du joueur : famille, domaine, affaires, trésor |
| Polis | Une cité, communauté de 100 à 400 joueurs actifs |
| Agora | Le marché de la cité, et par extension l'espace public (forum) |
| Séquestre | Monnaie qu'un achat en attente à l'agora retient hors de la trésorerie (prix limite × reste), rendue à l'annulation (`escrow`) |
| Fortune (wealth) | Ce que possède une maison : trésorerie, séquestre, stocks et cargaisons au prix de référence de la configuration en vigueur, coffre net de sa banque, dépôts et prêts consentis, moins ses dettes, sans sites, navires ni logements ; elle sert à l'Hybris et au Gini (`wealth`) |
| Fortune liquide (liquid wealth) | Monnaie dont une maison dispose : trésorerie, séquestre, dépôts en banque et fonds propres du coffre de sa banque, sans stocks, navires ni biens ; assiette de la désignation et du dû des liturgies (`house_liquid_wealth`) |
| Drachme | Monnaie courante. 6 oboles = 1 drachme, 6 000 drachmes = 1 talent |
| Charis | Faveur divine d'une maison envers un dieu, entière, gagnée par les offrandes et les actes ; elle décline à chaque clôture et ne se transfère pas (`favor`) |
| Timè | Honneur, réputation publique de la maison, entière, tenue par un journal en ajout seul ; elle monte et baisse par des motifs du jeu, dans ses bornes, et ne s'achète ni ne se transfère (`honor`) |
| Hybris | Démesure : jauge cachée d'une maison de joueur, entière, tenue par un journal en ajout seul ; elle monte quand la maison domine trop (part de marché, fortune, liturgies refusées) et baisse par les offrandes, le mécénat et un déclin quotidien (`hubris`) |
| Némésis (nemesis) | Sanction divine de la démesure : quand la jauge d'Hybris d'une maison dépasse le seuil, un présage l'annonce, et à l'échéance, si la jauge n'est pas redescendue, l'incendie d'un entrepôt, un procès, un artisan qui déserte ou un navire perdu la frappe, proportionné à l'excès (`nemesis`) |
| Présage (omen) | Annonce d'une sanction de Némésis, adressée par la clôture à la maison qu'elle menace, quelques jours avant l'échéance (`nemesis_omens`, `my_omens`) |
| Palier d'Hybris (hubris tier) | Seule mesure de sa jauge d'Hybris qu'un joueur lit : le nombre de bornes de la configuration qu'elle atteint (`hubris.tiers`, `my_hubris_tier`) |
| Liturgie | Dépense publique imposée aux plus riches, source de prestige |
| Marchand PNJ (merchant) | Marchand étranger, non joueur, qui fait escale dans une cité pour acheter ou vendre au prix affiché ; ses achats créent de la monnaie et sortent les biens de l'Archipel, ses ventes en détruisent et y font entrer des biens (`merchants`) |
| Contre-offre (counter-offer) | Prix qu'une maison propose à un marchand PNJ pour une quantité d'une offre ; dans sa réserve, il conclut le marché à ce prix, sinon il répond par son prix suivant, en quelques tours par jour (`merchant.counterOffer`) |
| Dialogue (merchant dialogue) | Message libre d'un joueur à un marchand PNJ (`merchant.submitDialogue`) : l'IA y lit une proposition de contre-offre, dont le prix et la quantité sont écrits dans le texte, et écrit la réplique du marchand ; elle ne conclut rien, le formulaire de contre-offre reste la voie du jeu |
| Réserve (reserve price) | Prix le plus favorable à la maison qu'un marchand PNJ accepte : son prix affiché relevé ou abaissé de sa concession, que la Timè élargit et les abandons réduisent, jamais au-delà des bornes de la configuration ; jamais lue par les joueurs |
| Escale (merchant visit) | Séjour d'un marchand PNJ dans une cité, de quelques jours, planifié par la clôture avec ses offres : un bien, un sens, une quantité et un prix affiché (`merchant_visits`, `merchant_offers`) |
| Faste (splendor) | Ce qu'une maison paie au-delà du dû de sa liturgie, dans une borne, pour plus de Timè et de Charis (`splendor`) |
| Trapeza (bank) | Banque d'une maison de joueur, une au plus par maison, dans la cité de sa citoyenneté : elle tient un coffre, collecte des dépôts et prêtera sur garantie (`bank`) |
| Coffre (vault) | Compte du grand livre d'une banque, ouvert par la base à sa fondation, jamais débiteur : la masse monétaire le compte, et la fortune de la maison de la banque aussi (`vault`) |
| Dépôt (deposit) | Créance d'une maison sur une banque qui n'est pas la sienne, tenue en table et grossie chaque jour de son intérêt ; ce n'est pas de la monnaie (`deposit`) |
| Prêt maritime (bottomry loan) | Prêt d'une banque garanti par le voyage d'un navire de l'emprunteur sur une route : versé au départ, remboursé à l'arrivée, principal et prime, éteint sans paiement si la cargaison est perdue en mer ; c'est l'assurance du jeu (`bottomryLoan`) |
| Ruée (bank run) | Retraits des déposants jusqu'au coffre vide : un retrait que le coffre ne couvre pas est refusé (`VAULT_SHORT`) |
| Dérobade (evasion) | Liturgie non accomplie à son échéance : prélevée d'office sur la trésorerie, puis le séquestre, les dépôts et le capital de sa banque (#1029), sans dette, avec une perte de Timè (`liturgy_evaded`) |
| Olympiade | Cycle de 16 semaines réelles, conclu par les Jeux |
| Titre (title) | Distinction permanente gagnée à un rang d'une épreuve des Jeux de l'Olympiade : elle ne s'achète pas, ne se perd pas et ne change pas (`titles`) |
| Palmarès (games results) | Les rangs de chaque épreuve de chaque Olympiade conclue, avec la maison ou la cité classée et sa récompense (`games_results`) |
| Âge | Un monde de jeu (un serveur) |
| Olympe (Olympus) | Le back-office : l'outil des administrateurs, distinct du client joueur |
| Vigie (Watch) | Module d'Olympe qui surveille joueurs, commandes, ticks et file de tâches |
| Caboteur (coaster) | Petit navire de commerce, rapide, qui longe les côtes d'une cité à l'autre (`coaster`) |
| Navire rond (round ship) | Grand navire de commerce, plus lent que le caboteur, qui porte plus de fret (`round_ship`) |
| Galère d'escorte (escort galley) | Navire de guerre qui ne porte aucune cargaison ; parti avec un navire de commerce de sa maison, il réduit le risque de perte de sa cargaison (`lossRiskReductionBps`) |
| Convoi (convoy) | Un navire de commerce et les galères d'escorte qui partent et arrivent avec lui, à la vitesse du plus lent (`escorted_voyage_id`) |
| Métèque (metic) | Maison accueillie dans une cité sans en être citoyenne : elle y travaille et commerce, mais n'y vote pas (`metic`) |
| Citoyen (citizen) | Maison citoyenne de sa cité, après quelques jours de jeu comme métèque : elle vote et peut être élue (`citizen`) |
| Archonte (archon) | Magistrat élu par les citoyens d'une cité pour une année de jeu (4 semaines) ; seul magistrat de la phase 2 (`archon`) |
| Ligue (league) | Alliance d'une à cinq cités d'un monde (sa fondatrice seule, jusqu'à la première admission), fondée, rejointe et quittée par décret ; une cité est dans une ligue au plus (`league`) |
| Hégémon (hegemon) | Cité membre qui conduit une ligue et y admet les cités qui le demandent : sa fondatrice, puis la cité qu'élisent à chaque mandat les archontes des cités membres, ou le plus ancien membre si l'hégémon s'en va (`hegemon`) |
| Trésor de la ligue (league treasury) | Compte du grand livre d'une ligue, alimenté par les contributions de ses cités membres, versé à ses dernières cités à sa dissolution (`league treasury`) |
| Tarif préférentiel (preferential tariff) | Remise sur le droit de port d'un navire d'une maison d'une cité membre arrivant dans le port d'une cité de la même ligue (`portDuesDiscountBps`) |
| Conflit (conflict) | Embargo, blocus ou guerre de course qu'une cité déclare par décret à une cité ou à une ligue, pour un nombre de jours ; les ligues des deux cités y entrent, et il finit à son terme ou par la paix des deux camps (`conflict`) |
| Camp (side) | Ensemble des cités d'un conflit qui le déclarent (`declarer`) ou le subissent (`target`), écrit à la déclaration (`conflict_sides`) |
| Embargo (embargo) | Conflit qui majore le droit de port des navires des maisons du camp visé dans les ports du camp déclarant (`embargo`) |
| Blocus (blockade) | Conflit qui ferme les routes entre les deux camps : aucun départ de l'un vers l'autre (`blockade`) |
| Guerre de course (privateering) | Conflit qui allonge les trajets entre les deux camps comme une tempête, sans rien faire perdre (`privateering`) |
| Contribution (contribution) | Oboles, vivres ou galères qu'une maison citoyenne verse au camp de sa cité dans un conflit en cours ; sa valeur fait le score du camp (`conflict contribution`) |
| Tribut (tribute) | Part du trésor de chaque cité vaincue qu'un conflit, à son terme, verse aux trésors des cités victorieuses (`tribute`) |
| Droit de port (port dues) | Forfait par classe de navire que la cité d'arrivée perçoit d'un voyage, payé au départ ; une part est détruite, le reste va au trésor de la cité (`port dues`) |
| Désarmé (laid up) | Se dit d'un navire dont l'entretien n'a pas été payé à la clôture : il ne part plus jusqu'à une clôture qui le paie (`laid_up_at`) |
| Canal de la cité (city channel) | Discussion commune d'une cité, où écrit toute maison de la cité, citoyenne ou métèque (`channel`, de type `city`) |
| Conversation privée (direct conversation) | Discussion entre deux maisons d'un même monde (`channel`, de type `direct`) |
| Signalement (report) | Message d'une autre maison désigné à la modération par une maison qui le lit, sous un motif de la configuration (`report`) |
| Sanction (sanction) | Mesure de la modération sur un compte, graduée : avertissement (`warning`), silence (`silence`), suspension (`suspension`), exclusion définitive (`ban`) |
| Appel (appeal) | Contestation d'une sanction pas encore finie par le compte sanctionné, une fois par sanction (`appeal`) |
| Validation d'une exclusion (exclusion confirmation) | Seconde personne qui confirme une exclusion proposée, autre que son auteur et que le compte exclu : l'exclusion commence alors (`confirmExclusion`) |
| Levée (lift) | Fin avancée d'une sanction pas encore finie, quand son appel est accueilli : elle finit à cet instant (`lift`) |
| Traitement d'un signalement (report resolution) | Décision de la modération sur un signalement ouvert : écarté (`dismissed`) ou retenu (`upheld`) |
| Bien immobilier (property) | Logement d'une cité, d'abord détenu par elle, qu'une maison achète, rénove et entretient (`property`) |
| Maison de ville (townhouse) | Petit logement, la plus petite des deux tailles de bien immobilier (`townhouse`) ; à ne pas confondre avec la maison du joueur (oikos) |
| Immeuble de rapport (tenement) | Grand logement de plusieurs foyers, la plus grande des deux tailles de bien immobilier (`tenement`) |
| État, vétusté (condition, wear) | État d'un bien immobilier, de 0 à 10 000 (neuf) ; la vétusté lui en retire chaque jour, la rénovation le rend neuf (`condition`, `dailyWear`) |
| Offre (listing) | Mise en vente à prix affiché ou en location d'un bien immobilier par la maison qui le possède ; une seule ouverte par bien (`property_listings`) |
| Bail, loyer (lease, rent) | Location d'un bien immobilier d'une maison à une autre, sans durée ; le locataire paie au propriétaire un loyer quotidien à chaque clôture (`leases`, `lease.rent`) |
| Propriétaire, locataire (landlord, tenant) | Les deux parties d'un bail (`landlord`, `tenant`) ; à ne pas confondre avec le propriétaire de la base de données |
| Revente (resale) | Achat d'un bien immobilier mis en vente par une autre maison, taxé comme un échange de l'agora (`property.sale`) |
| Offrande (offering) | Don d'oboles, détruites, et de biens, retirés de la circulation, qu'une maison fait à un dieu pour gagner de la Charis (`offerings`, `temple.makeOffering`) |
| Déclin (decay) | Part de sa Charis qu'une maison perd envers chaque dieu à chaque clôture, arrondie vers zéro (`dailyDecayBps`) |
| Charis de cité (city Charis) | Charis des citoyens d'une cité envers son dieu protecteur, sommée et pondérée par le dieu (`city_charis`) |
| Grâce (grace) | Pouvoir actif d'un dieu qu'une maison invoque en dépensant de la Charis ; il s'applique une fois à sa prochaine action admise, puis se recharge (`graces`, `temple.invokeGrace`, `graces_used`) |
| Récolte bénie (blessed harvest) | Grâce qui ajoute un pourcentage, arrondi vers le bas, à la prochaine récolte d'un site de matière première (`blessed_harvest`) |
| Atelier inspiré (inspired workshop) | Grâce qui ajoute un pourcentage, arrondi vers le bas, à la prochaine récolte d'un atelier, sans intrant de plus (`inspired_workshop`) |
| Vent favorable (fair wind) | Grâce qui raccourcit le prochain départ d'un navire de la maison (`fair_wind`) |
| Recharge (cooldown) | Jours de jeu, comptés depuis le jour de son invocation, avant qu'une grâce consommée se réinvoque (`cooldownDays`, `ready_at`) |
| Événement du monde (world event) | Événement planifié par le moteur quelques jours à l'avance, tiré de la graine du monde ; les joueurs ne le voient qu'à son début (`world_events`) |
| Graine du monde (world seed) | Valeur secrète tirée à la création d'un monde, jamais modifiée, dont se dérive l'aléa des événements de chaque jour (`worlds.seed`) |
| Sécheresse (drought) | Événement du monde qui réduit, pendant ses jours, le rendement des champs d'une cité (`drought`) |
| Bonne année (good year) | Événement du monde qui accroît, pendant ses jours, le rendement des vergers d'une cité (`good_year`) |
| Tempête (storm) | Événement du monde qui allonge les trajets partis sur une route pendant ses jours, sans rien faire perdre (`storm`) |
| Caravane étrangère (foreign caravan) | Événement du monde qui accroît, pendant ses jours, la demande des PNJ d'une cité pour un bien (`caravan`) |
| Intendant (steward) | PNJ qu'une maison embauche pour un de ses sites et qui mène, dans leur ordre, les règles d'une grammaire fermée qu'elle lui donne : récolter, vendre, racheter ; payé chaque jour à la clôture, il n'agit qu'une fois payé (`stewards`, `steward.hire`) |
| Maison PNJ de secours (rescue NPC house) | Maison du monde sans compte, tenue par le jeu, qui tient une filière vitale qu'aucun joueur n'occupe dans une cité ; jamais citoyenne, écartée des classements (`houses.kind = 'npc'`, `npc_houses`, 8.3) |
| Pythie (Pythia) | Prêtresse d'Apollon qui rend, contre une offrande de monnaie, les oracles des événements à venir de la cité de la maison (`temple.consultOracle`) |
| Oracle (oracle) | Annonce volontairement ambiguë d'un événement du monde à venir, écrite à la main et parfois réécrite par l'IA, sans chiffre ni nom de cité (`oracles`) |
| Consultation (consultation) | Offrande de monnaie qui paie la lecture des oracles de la cité de la maison (`oracle_consultations`, `temple.oracle`) |
