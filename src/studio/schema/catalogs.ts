import type {
  BhsEquipmentType,
  Category,
  ConstructionStatusDef,
  FlowColorPalette,
  GraphicStyle,
  LayerViewPreset,
  LayerVisibilityState,
  Lot,
  SeparationRule,
} from './types';

export const DEFAULT_FLOW_COLORS: FlowColorPalette = {
  departure: '#2563EB', // blue
  arrival: '#10B981',   // green
  transfer: '#8B5CF6',  // violet
  public: '#F59E0B',    // orange/amber
  staff: '#64748B',     // slate gray
  baggage: '#06B6D4',   // cyan
  vehicle: '#F97316',   // warm orange
  prm: '#EC4899',       // magenta accessibility
};

export const DEFAULT_GRAPHIC_STYLE: GraphicStyle = {
  id: 'style-default',
  name: 'KJL Standard',
  flowColors: { ...DEFAULT_FLOW_COLORS },
  zoneFillOpacity: 0.24,
  backgroundOpacity: 0.72,
  particleDensity: 1.0,
  glowEnabled: true,
};

export const DEFAULT_VISIBILITY: LayerVisibilityState = {
  dwgGeometry: true,
  functionalZoning: true,
  lots: false,
  landside: true,
  airside: true,
  paxDeparture: true,
  paxArrival: true,
  paxTransfer: true,
  bhs: true,
  vehicles: true,
  equipment: true,
  securityZones: true,
  constructionZones: false,
  anomalies: true,
  legend: true,
  labels: true,
  areaLabels: false,
  grid: true,
  heatmap: false,
};

export const DEFAULT_LAYER_PRESETS: LayerViewPreset[] = [
  {
    id: 'preset-arch',
    name: 'Plan Architectural',
    nameEn: 'Architectural Plan',
    symbology: 'CATEGORY',
    visibility: {
      ...DEFAULT_VISIBILITY,
      functionalZoning: false, landside: false, airside: false, paxDeparture: false,
      paxArrival: false, paxTransfer: false, bhs: false, vehicles: false, equipment: false,
      securityZones: false, constructionZones: false, anomalies: false, areaLabels: false,
    },
  },
  {
    id: 'preset-zoning',
    name: 'Zonage Fonctionnel',
    nameEn: 'Functional Zoning',
    symbology: 'CATEGORY',
    visibility: {
      ...DEFAULT_VISIBILITY,
      functionalZoning: true, landside: false, airside: false, paxDeparture: false,
      paxArrival: false, paxTransfer: false, bhs: false, vehicles: false, equipment: false,
      areaLabels: true,
    },
  },
  {
    id: 'preset-landside',
    name: 'Flux Landside & Accès',
    nameEn: 'Landside Flows',
    symbology: 'DOMAIN',
    visibility: {
      ...DEFAULT_VISIBILITY,
      landside: true, airside: false, paxDeparture: true, paxArrival: true,
      paxTransfer: false, bhs: false, vehicles: true, equipment: false,
    },
  },
  {
    id: 'preset-airside-dep',
    name: 'Airside Départs',
    nameEn: 'Airside Departures',
    symbology: 'ACCESS',
    visibility: {
      ...DEFAULT_VISIBILITY,
      landside: false, airside: true, paxDeparture: true, paxArrival: false,
      paxTransfer: false, bhs: false, vehicles: false, equipment: false,
    },
  },
  {
    id: 'preset-airside-arr',
    name: 'Airside Arrivées',
    nameEn: 'Airside Arrivals',
    symbology: 'ACCESS',
    visibility: {
      ...DEFAULT_VISIBILITY,
      landside: false, airside: true, paxDeparture: false, paxArrival: true,
      paxTransfer: false, bhs: false, vehicles: false, equipment: false,
    },
  },
  {
    id: 'preset-transfer',
    name: 'Correspondances',
    nameEn: 'Passenger Transfer',
    symbology: 'ACCESS',
    visibility: {
      ...DEFAULT_VISIBILITY,
      landside: false, airside: true, paxDeparture: false, paxArrival: false,
      paxTransfer: true, bhs: false, vehicles: false, equipment: false,
    },
  },
  {
    id: 'preset-bhs',
    name: 'Schéma BHS Bagages',
    nameEn: 'BHS Diagram',
    symbology: 'CATEGORY',
    visibility: {
      ...DEFAULT_VISIBILITY,
      landside: false, airside: false, paxDeparture: false, paxArrival: false,
      paxTransfer: false, bhs: true, vehicles: false, equipment: true,
    },
  },
  {
    id: 'preset-construction',
    name: 'Avancement Travaux',
    nameEn: 'Construction Progress',
    symbology: 'CONSTRUCTION_STATUS',
    visibility: {
      ...DEFAULT_VISIBILITY,
      functionalZoning: false, landside: false, airside: false, paxDeparture: false,
      paxArrival: false, paxTransfer: false, bhs: false, vehicles: false, equipment: false,
      securityZones: false, constructionZones: true, areaLabels: true,
    },
  },
];

export const DEFAULT_CATEGORIES: Category[] = [
  // Unclassified safety bucket
  { id: 'cat-unclassified', code: 'UNC', name: 'Non classée', nameEn: 'Unclassified', domain: 'CUSTOM', colorHex: '#94A3B8', defaultAccessLevel: 'PUBLIC' },
  // Landside Public
  { id: 'cat-public-hall', code: 'PUB', name: 'Hall Public', nameEn: 'Public Hall', domain: 'LANDSIDE_PUBLIC', colorHex: '#60A5FA', defaultAccessLevel: 'PUBLIC' },
  { id: 'cat-dep-hall', code: 'DEP', name: 'Hall Départs', nameEn: 'Departure Hall', domain: 'LANDSIDE_PUBLIC', colorHex: '#3B82F6', defaultAccessLevel: 'PUBLIC' },
  { id: 'cat-arr-hall', code: 'ARR', name: 'Hall Arrivées', nameEn: 'Arrival Hall', domain: 'LANDSIDE_PUBLIC', colorHex: '#10B981', defaultAccessLevel: 'PUBLIC' },
  { id: 'cat-checkin', code: 'CHK', name: 'Enregistrement / Check-in', nameEn: 'Check-in Hall', domain: 'LANDSIDE_PUBLIC', colorHex: '#2563EB', defaultAccessLevel: 'PUBLIC' },
  { id: 'cat-ticketing', code: 'TCK', name: 'Billetterie', nameEn: 'Ticketing', domain: 'LANDSIDE_PUBLIC', colorHex: '#38BDF8', defaultAccessLevel: 'PUBLIC' },
  { id: 'cat-waiting', code: 'WAI', name: 'Attente Publique', nameEn: 'Public Waiting Area', domain: 'LANDSIDE_PUBLIC', colorHex: '#93C5FD', defaultAccessLevel: 'PUBLIC' },
  { id: 'cat-retail', code: 'RET', name: 'Commerce / Duty Free', nameEn: 'Retail / Commercial', domain: 'LANDSIDE_PUBLIC', colorHex: '#F59E0B', defaultAccessLevel: 'PUBLIC' },
  { id: 'cat-fb', code: 'F&B', name: 'Restauration', nameEn: 'Restaurants / F&B', domain: 'LANDSIDE_PUBLIC', colorHex: '#F97316', defaultAccessLevel: 'PUBLIC' },
  { id: 'cat-toilets', code: 'WC', name: 'Sanitaires', nameEn: 'Toilets', domain: 'LANDSIDE_PUBLIC', colorHex: '#94A3B8', defaultAccessLevel: 'PUBLIC' },
  { id: 'cat-pub-circ', code: 'CIR', name: 'Circulation Publique', nameEn: 'Public Circulation', domain: 'LANDSIDE_PUBLIC', colorHex: '#CBD5E1', defaultAccessLevel: 'PUBLIC' },
  { id: 'cat-dropoff', code: 'DRP', name: 'Dépose-minute / Curbside', nameEn: 'Drop-off / Curbside', domain: 'EXTERNAL_VEHICLE', colorHex: '#FB923C', defaultAccessLevel: 'VEHICLE_ONLY' },
  { id: 'cat-parking', code: 'PRK', name: 'Parking', nameEn: 'Parking', domain: 'EXTERNAL_VEHICLE', colorHex: '#A8A29E', defaultAccessLevel: 'PUBLIC' },
  // Airside Controlled
  { id: 'cat-security', code: 'SEC', name: 'Contrôle Sûreté (PIF)', nameEn: 'Security Screening', domain: 'AIRSIDE_CONTROLLED', colorHex: '#EF4444', defaultAccessLevel: 'SECURITY_RESTRICTED' },
  { id: 'cat-passport', code: 'PAS', name: 'Contrôle Passeports / Immigration', nameEn: 'Passport Control', domain: 'AIRSIDE_CONTROLLED', colorHex: '#EC4899', defaultAccessLevel: 'SECURITY_RESTRICTED' },
  { id: 'cat-lounge', code: 'LNG', name: 'Salle / Salon Embarquement', nameEn: 'Departure Lounge', domain: 'AIRSIDE_CONTROLLED', colorHex: '#6366F1', defaultAccessLevel: 'AIRSIDE_STERILE' },
  { id: 'cat-gate', code: 'GTE', name: 'Porte d’Embarquement', nameEn: 'Boarding Gate', domain: 'AIRSIDE_CONTROLLED', colorHex: '#4F46E5', defaultAccessLevel: 'AIRSIDE_STERILE' },
  { id: 'cat-arr-corridor', code: 'ARC', name: 'Couloir Arrivées', nameEn: 'Arrival Corridor', domain: 'AIRSIDE_CONTROLLED', colorHex: '#059669', defaultAccessLevel: 'AIRSIDE_STERILE' },
  { id: 'cat-transfer', code: 'TRF', name: 'Zone Correspondances / Transit', nameEn: 'Transfer / Transit Area', domain: 'AIRSIDE_CONTROLLED', colorHex: '#8B5CF6', defaultAccessLevel: 'INTERNATIONAL_TRANSIT' },
  { id: 'cat-reclaim', code: 'RCL', name: 'Livraison Bagages', nameEn: 'Baggage Reclaim', domain: 'AIRSIDE_CONTROLLED', colorHex: '#14B8A6', defaultAccessLevel: 'AIRSIDE_STERILE' },
  { id: 'cat-customs', code: 'CST', name: 'Douane', nameEn: 'Customs', domain: 'AIRSIDE_CONTROLLED', colorHex: '#F43F5E', defaultAccessLevel: 'SECURITY_RESTRICTED' },
  // Operational
  { id: 'cat-airline-off', code: 'ARL', name: 'Bureaux Compagnies', nameEn: 'Airline Offices', domain: 'OPERATIONAL', colorHex: '#64748B', defaultAccessLevel: 'STAFF_ONLY' },
  { id: 'cat-admin', code: 'ADM', name: 'Administration / Exploitation', nameEn: 'Airport Ops & Admin', domain: 'OPERATIONAL', colorHex: '#475569', defaultAccessLevel: 'STAFF_ONLY' },
  { id: 'cat-tech', code: 'TEC', name: 'Locaux Techniques / MEP', nameEn: 'Technical Rooms', domain: 'OPERATIONAL', colorHex: '#78716C', defaultAccessLevel: 'STAFF_ONLY' },
  { id: 'cat-storage', code: 'STR', name: 'Stockage / Maintenance', nameEn: 'Storage & Maintenance', domain: 'OPERATIONAL', colorHex: '#57534E', defaultAccessLevel: 'STAFF_ONLY' },
  // BHS
  { id: 'cat-bhs-input', code: 'BHI', name: 'BHS · Injection Bagages', nameEn: 'BHS Check-in Input', domain: 'BHS', colorHex: '#06B6D4', defaultAccessLevel: 'BHS_RESTRICTED' },
  { id: 'cat-bhs-screen', code: 'BHS', name: 'BHS · Sûreté / X-ray', nameEn: 'BHS Screening', domain: 'BHS', colorHex: '#0891B2', defaultAccessLevel: 'BHS_RESTRICTED' },
  { id: 'cat-bhs-sort', code: 'SRT', name: 'BHS · Tri Automatique', nameEn: 'BHS Sorting', domain: 'BHS', colorHex: '#0E7490', defaultAccessLevel: 'BHS_RESTRICTED' },
  { id: 'cat-bhs-makeup', code: 'MKU', name: 'BHS · Make-up / Départ', nameEn: 'BHS Make-up', domain: 'BHS', colorHex: '#0284C7', defaultAccessLevel: 'BHS_RESTRICTED' },
  { id: 'cat-bhs-ebs', code: 'EBS', name: 'BHS · Stockage Anticipé (EBS)', nameEn: 'Early Baggage Storage', domain: 'BHS', colorHex: '#0369A1', defaultAccessLevel: 'BHS_RESTRICTED' },
  { id: 'cat-bhs-transfer', code: 'BTF', name: 'BHS · Bagages Transfert', nameEn: 'BHS Transfer', domain: 'BHS', colorHex: '#7C3AED', defaultAccessLevel: 'BHS_RESTRICTED' },
  { id: 'cat-bhs-oog', code: 'OOG', name: 'BHS · Hors Format', nameEn: 'Oversize Baggage', domain: 'BHS', colorHex: '#D97706', defaultAccessLevel: 'BHS_RESTRICTED' },
];

export const DEFAULT_LOTS: Lot[] = [
  { id: 'lot-unassigned', code: 'LOT-00', name: 'Non affecté', nameEn: 'Unassigned', colorHex: '#94A3B8', order: 0, visible: true },
  { id: 'lot-go', code: 'LOT-01', name: 'Gros Œuvre & Structure', nameEn: 'Civil & Structure', colorHex: '#2563EB', order: 1, visible: true },
  { id: 'lot-curb', code: 'LOT-02', name: 'Voirie, Curbside & Façade', nameEn: 'Curbside & Envelope', colorHex: '#D97706', order: 2, visible: true },
  { id: 'lot-mep', code: 'LOT-03', name: 'CVC, Électricité & MEP', nameEn: 'HVAC & MEP', colorHex: '#0D9488', order: 3, visible: true },
  { id: 'lot-bhs', code: 'LOT-04', name: 'Système BHS Bagages', nameEn: 'BHS Equipment', colorHex: '#06B6D4', order: 4, visible: true },
  { id: 'lot-sec', code: 'LOT-05', name: 'Sûreté, IT & Systèmes Spéciaux', nameEn: 'Security & Special IT', colorHex: '#7C3AED', order: 5, visible: true },
  { id: 'lot-fitout', code: 'LOT-06', name: 'Second Œuvre & Aménagement', nameEn: 'Interior Fit-Out', colorHex: '#10B981', order: 6, visible: true },
];

export const DEFAULT_CONSTRUCTION_STATUSES: ConstructionStatusDef[] = [
  { id: 'NOT_STARTED', labelFr: 'Non démarré', labelEn: 'Not Started', colorHex: '#94A3B8', isDefault: true },
  { id: 'PREPARATION', labelFr: 'Préparation', labelEn: 'Preparation', colorHex: '#38BDF8', isDefault: true },
  { id: 'IN_PROGRESS', labelFr: 'En cours', labelEn: 'In Progress', colorHex: '#2563EB', isDefault: true },
  { id: 'SUSPENDED', labelFr: 'Suspendu', labelEn: 'Suspended', colorHex: '#EF4444', isDefault: true },
  { id: 'ON_HOLD', labelFr: 'En attente', labelEn: 'On Hold', colorHex: '#F59E0B', isDefault: true },
  { id: 'COMPLETED', labelFr: 'Terminé', labelEn: 'Completed', colorHex: '#10B981', isDefault: true },
  { id: 'TO_INSPECT', labelFr: 'À inspecter', labelEn: 'To Inspect', colorHex: '#8B5CF6', isDefault: true },
  { id: 'ACCEPTED', labelFr: 'Réceptionné', labelEn: 'Accepted', colorHex: '#059669', isDefault: true },
];

export const DEFAULT_SEPARATION_RULES: SeparationRule[] = [
  {
    id: 'sep-dep-arr',
    name: 'Séparation Départs / Arrivées (Zone stérile)',
    flowTypeA: 'DEPARTURE',
    flowTypeB: 'ARRIVAL',
    severity: 'critical',
    enabled: true,
    description: 'Éviter le mélange des passagers contrôlés au départ avec les arrivées non contrôlées.',
  },
  {
    id: 'sep-ped-veh',
    name: 'Séparation Piétons / Véhicules',
    flowTypeA: 'PEDESTRIAN',
    flowTypeB: 'VEHICLE',
    severity: 'warning',
    enabled: true,
    description: 'Signaler tout croisement à niveau entre flux piétons Landside et voies véhicules.',
  },
];

export interface BhsCatalogItem {
  type: BhsEquipmentType;
  labelFr: string;
  labelEn: string;
  shortCode: string;
  group: 'INPUT' | 'TRANSPORT' | 'SECURITY_SORT' | 'STORAGE_MAKEUP' | 'ARRIVAL_SPEC';
  defaultWidthM: number;
  defaultLengthM: number;
  colorHex: string;
  /** Explicitly NO hardcoded OEM capacities */
  capacityHintFr: string;
}

export const BHS_EQUIPMENT_CATALOG: BhsCatalogItem[] = [
  { type: 'CHECKIN_COUNTER', labelFr: 'Banque Check-in', labelEn: 'Check-in Counter', shortCode: 'CHK', group: 'INPUT', defaultWidthM: 2.2, defaultLengthM: 4.0, colorHex: '#2563EB', capacityHintFr: 'À saisir selon procédure compagnie' },
  { type: 'BAG_DROP', labelFr: 'Dépose bagages auto', labelEn: 'Baggage Drop-off', shortCode: 'DRP', group: 'INPUT', defaultWidthM: 2.0, defaultLengthM: 3.0, colorHex: '#3B82F6', capacityHintFr: 'À saisir selon spécification fournie' },
  { type: 'BAGGAGE_INPUT', labelFr: 'Point d’injection BHS', labelEn: 'Baggage Input', shortCode: 'INP', group: 'INPUT', defaultWidthM: 1.8, defaultLengthM: 2.5, colorHex: '#0EA5E9', capacityHintFr: 'Débit nominal à renseigner' },
  { type: 'CONVEYOR_BELT', labelFr: 'Convoyeur à bande', labelEn: 'Conveyor Belt', shortCode: 'CNV', group: 'TRANSPORT', defaultWidthM: 1.2, defaultLengthM: 8.0, colorHex: '#06B6D4', capacityHintFr: 'Saisir capacité (bags/h) et vitesse (m/s)' },
  { type: 'INCLINED_CONVEYOR', labelFr: 'Convoyeur incliné / Élévateur', labelEn: 'Inclined Conveyor', shortCode: 'INC', group: 'TRANSPORT', defaultWidthM: 1.4, defaultLengthM: 7.0, colorHex: '#0891B2', capacityHintFr: 'Liaison inter-niveaux à configurer' },
  { type: 'DIVERTER', labelFr: 'Aiguillage / Diverter', labelEn: 'Diverter', shortCode: 'DIV', group: 'TRANSPORT', defaultWidthM: 2.0, defaultLengthM: 2.6, colorHex: '#0E7490', capacityHintFr: 'Débit de tri max à saisir' },
  { type: 'SCREENING_EQUIPMENT', labelFr: 'Poste de contrôle sûreté', labelEn: 'Screening Equipment', shortCode: 'SCR', group: 'SECURITY_SORT', defaultWidthM: 2.6, defaultLengthM: 5.5, colorHex: '#DC2626', capacityHintFr: 'Saisir capacité EDS validée' },
  { type: 'XRAY_SCREENING', labelFr: 'Contrôle X-ray', labelEn: 'X-ray Screening', shortCode: 'XRY', group: 'SECURITY_SORT', defaultWidthM: 2.4, defaultLengthM: 4.5, colorHex: '#EF4444', capacityHintFr: 'Temps de traitement à renseigner' },
  { type: 'AUTO_SORTATION', labelFr: 'Trieur automatique', labelEn: 'Automatic Sortation', shortCode: 'SRT', group: 'SECURITY_SORT', defaultWidthM: 6.0, defaultLengthM: 12.0, colorHex: '#0284C7', capacityHintFr: 'Capacité boucle de tri à saisir' },
  { type: 'MANUAL_SORTING', labelFr: 'Tri manuel', labelEn: 'Manual Sorting', shortCode: 'MSR', group: 'SECURITY_SORT', defaultWidthM: 4.0, defaultLengthM: 6.0, colorHex: '#6366F1', capacityHintFr: 'À définir selon effectifs' },
  { type: 'RECONCILIATION', labelFr: 'Réconciliation bagages', labelEn: 'Baggage Reconciliation', shortCode: 'REC', group: 'SECURITY_SORT', defaultWidthM: 2.8, defaultLengthM: 4.0, colorHex: '#7C3AED', capacityHintFr: 'Poste BRS à paramétrer' },
  { type: 'EARLY_BAGGAGE_STORAGE', labelFr: 'Stockage anticipé (EBS)', labelEn: 'Early Baggage Storage', shortCode: 'EBS', group: 'STORAGE_MAKEUP', defaultWidthM: 10.0, defaultLengthM: 14.0, colorHex: '#0369A1', capacityHintFr: 'Capacité en nombre de bagages à saisir' },
  { type: 'MAKE_UP_AREA', labelFr: 'Zone Make-up', labelEn: 'Make-up Area', shortCode: 'MKU', group: 'STORAGE_MAKEUP', defaultWidthM: 8.0, defaultLengthM: 12.0, colorHex: '#1D4ED8', capacityHintFr: 'Carrousel / glissière à définir' },
  { type: 'BAGGAGE_PIER', labelFr: 'Jetée bagages', labelEn: 'Baggage Pier', shortCode: 'BPR', group: 'STORAGE_MAKEUP', defaultWidthM: 5.0, defaultLengthM: 10.0, colorHex: '#1E40AF', capacityHintFr: 'Capacité nominale à saisir' },
  { type: 'LOADING_POINT', labelFr: 'Point de chargement chariot', labelEn: 'Loading Point', shortCode: 'LOD', group: 'STORAGE_MAKEUP', defaultWidthM: 3.5, defaultLengthM: 5.0, colorHex: '#F97316', capacityHintFr: 'Débit chargement à saisir' },
  { type: 'BAGGAGE_CART', labelFr: 'Chariot bagages / Dolly', labelEn: 'Baggage Cart', shortCode: 'CRT', group: 'STORAGE_MAKEUP', defaultWidthM: 1.8, defaultLengthM: 3.2, colorHex: '#EA580C', capacityHintFr: 'Contenance chariot à saisir' },
  { type: 'TRANSFER_BAGGAGE', labelFr: 'Injection Transfert', labelEn: 'Transfer Baggage', shortCode: 'TBF', group: 'ARRIVAL_SPEC', defaultWidthM: 3.0, defaultLengthM: 4.5, colorHex: '#8B5CF6', capacityHintFr: 'À configurer selon trafic correspondances' },
  { type: 'OVERSIZE_BAGGAGE', labelFr: 'Hors format (OOG)', labelEn: 'Oversize Baggage', shortCode: 'OOG', group: 'ARRIVAL_SPEC', defaultWidthM: 3.2, defaultLengthM: 5.5, colorHex: '#D97706', capacityHintFr: 'Circuit spécifique hors tri standard' },
  { type: 'RECLAIM_CAROUSEL', labelFr: 'Carrousel Livraison Arrivée', labelEn: 'Baggage Reclaim Carousel', shortCode: 'RCL', group: 'ARRIVAL_SPEC', defaultWidthM: 5.0, defaultLengthM: 14.0, colorHex: '#14B8A6', capacityHintFr: 'Longueur utile / débit à renseigner' },
];
