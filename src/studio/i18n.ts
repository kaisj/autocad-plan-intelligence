import type { AppLanguage, ModuleId } from './schema/types';

export interface ModuleNavItem {
  id: ModuleId;
  group: 'project' | 'design' | 'analysis' | 'execution';
  labelFr: string;
  labelEn: string;
  shortFr: string;
  shortEn: string;
  descFr: string;
  descEn: string;
}

export const MODULE_NAV: ModuleNavItem[] = [
  { id: 'overview', group: 'project', labelFr: 'Vue d’ensemble', labelEn: 'Project Overview', shortFr: 'Aperçu', shortEn: 'Overview', descFr: 'Synthèse multi-niveaux & indicateurs clés', descEn: 'Multi-level summary & KPIs' },
  { id: 'plans', group: 'project', labelFr: 'Plans & DWG', labelEn: 'DWG & Plan Manager', shortFr: 'Plans', shortEn: 'Plans', descFr: 'Connexion AutoCAD, niveaux & assistant DXF', descEn: 'AutoCAD bridge, levels & DXF wizard' },

  { id: 'zoning', group: 'design', labelFr: 'Zonage fonctionnel', labelEn: 'Functional Zoning', shortFr: 'Zonage', shortEn: 'Zoning', descFr: 'Détection, classification, fusion/séparation', descEn: 'Detection, classification, merge/split' },
  { id: 'landside', group: 'design', labelFr: 'Circulation Landside', labelEn: 'Landside Circulation', shortFr: 'Landside', shortEn: 'Landside', descFr: 'Accès ville, dépose-minute, parking, bus', descEn: 'Curbside, parking, bus & taxi access' },
  { id: 'airside', group: 'design', labelFr: 'Circulation Airside', labelEn: 'Airside Circulation', shortFr: 'Airside', shortEn: 'Airside', descFr: 'Départs, arrivées, correspondances & séparation', descEn: 'Departures, arrivals, transfers & rules' },
  { id: 'bhs', group: 'design', labelFr: 'Système BHS Bagages', labelEn: 'BHS System', shortFr: 'BHS', shortEn: 'BHS', descFr: 'Équipements, convoyeurs, capacités & déviations', descEn: 'Equipment, conveyors, capacities & reroutes' },
  { id: 'vehicles', group: 'design', labelFr: 'Circulation Véhicules', labelEn: 'Vehicle Circulation', shortFr: 'Véhicules', shortEn: 'Vehicles', descFr: 'Voies, bus, taxis, service & conflits', descEn: 'Lanes, buses, taxis, service & conflicts' },

  { id: 'passenger-flow', group: 'analysis', labelFr: 'Flux Passagers', labelEn: 'Passenger Flow', shortFr: 'Passagers', shortEn: 'Pax Flow', descFr: 'Flux OD, débits horaires & charges', descEn: 'OD flows, hourly rates & segment loads' },
  { id: 'scenarios', group: 'analysis', labelFr: 'Scénarios Opérationnels', labelEn: 'Operational Scenarios', shortFr: 'Scénarios', shortEn: 'Scenarios', descFr: 'Variantes isolées & comparaison côte à côte', descEn: 'Isolated variants & comparison' },
  { id: 'animation', group: 'analysis', labelFr: 'Visualisation Animée', labelEn: 'Animated Visualization', shortFr: 'Animation', shortEn: 'Animation', descFr: 'Lecture des flux, particules & légendes', descEn: 'Flow playback, particles & legends' },
  { id: 'analytics', group: 'analysis', labelFr: 'Capacités & Analytics', labelEn: 'Capacity & Analytics', shortFr: 'Analytics', shortEn: 'Analytics', descFr: 'Surfaces, utilisation & hypothèses', descEn: 'Areas, utilization & assumptions' },

  { id: 'construction', group: 'execution', labelFr: 'Avancement Travaux', labelEn: 'Construction Progress', shortFr: 'Chantier', shortEn: 'Progress', descFr: 'Suivi indépendant par lot, statut & entreprise', descEn: 'Independent lot, status & contractor tracking' },
  { id: 'reports', group: 'execution', labelFr: 'Rapports & Exports', labelEn: 'Reports & Export', shortFr: 'Exports', shortEn: 'Exports', descFr: 'SVG, PNG, PDF, Excel, CSV, JSON & ZIP', descEn: 'SVG, PNG, PDF, Excel, CSV, JSON & ZIP' },
  { id: 'settings', group: 'execution', labelFr: 'Paramètres & Normes', labelEn: 'Settings & Standards', shortFr: 'Réglages', shortEn: 'Settings', descFr: 'Bibliothèques, palettes, règles & sécurité', descEn: 'Libraries, palettes, rules & security' },
];

export const GROUP_LABELS: Record<ModuleNavItem['group'], { fr: string; en: string }> = {
  project: { fr: 'PROJET', en: 'PROJECT' },
  design: { fr: 'CONCEPTION', en: 'DESIGN' },
  analysis: { fr: 'FLUX & ANALYSE', en: 'FLOW & ANALYSIS' },
  execution: { fr: 'CHANTIER & SORTIES', en: 'DELIVERY' },
};

export function modLabel(id: ModuleId, lang: AppLanguage): string {
  const m = MODULE_NAV.find((x) => x.id === id);
  return m ? (lang === 'fr' ? m.labelFr : m.labelEn) : id;
}

export const ACCESS_LABELS: Record<string, { fr: string; en: string; color: string }> = {
  PUBLIC: { fr: 'Public', en: 'Public', color: '#3B82F6' },
  SECURITY_RESTRICTED: { fr: 'Contrôle sûreté', en: 'Security', color: '#EF4444' },
  AIRSIDE_STERILE: { fr: 'Airside stérile', en: 'Airside Sterile', color: '#6366F1' },
  INTERNATIONAL_TRANSIT: { fr: 'Transit Int.', en: 'Int. Transit', color: '#8B5CF6' },
  STAFF_ONLY: { fr: 'Personnel', en: 'Staff Only', color: '#64748B' },
  BHS_RESTRICTED: { fr: 'Zone BHS', en: 'BHS Restricted', color: '#06B6D4' },
  VEHICLE_ONLY: { fr: 'Véhicules', en: 'Vehicle Only', color: '#F97316' },
  FORBIDDEN: { fr: 'Interdit', en: 'Forbidden', color: '#DC2626' },
};
