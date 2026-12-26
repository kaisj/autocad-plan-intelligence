/**
 * Animation Engine — STRICTLY VISUAL particle & flow path interpolation engine.
 * Works completely independently of quantitative simulation!
 * Never modifies geometry or simulates queues — clearly labeled VISUAL_ANIM.
 */
import type { Point2D } from '../schema/types';
import { polylineLength, samplePointAlongPolyline } from './geometryEngine';

export interface AnimatedTrack {
  id: string;
  kind: 'PASSENGER' | 'BAGGAGE' | 'VEHICLE';
  colorHex: string;
  points: Point2D[];
  lengthMeters: number;
  particleCount: number;
  speedScale: number; // relative visual speed factor
  label?: string;
}

export interface AnimatedParticle {
  key: string;
  trackId: string;
  kind: AnimatedTrack['kind'];
  colorHex: string;
  x: number;
  y: number;
  angleDeg: number;
  opacity: number;
}

/**
 * Computes deterministic particle positions for a given normalized timeline position (0..1+)
 * and visual speed multiplier. Pure function: easy to unit test and scrub smoothly!
 */
export function computeParticlesAtTime(
  tracks: AnimatedTrack[],
  timelineSeconds: number,
  options: {
    densityFactor?: number; // 0.25..2.0
    baseVisualSpeedMps?: number;
    progressiveReveal?: boolean;
  } = {}
): AnimatedParticle[] {
  const density = options.densityFactor ?? 1.0;
  const baseSpeed = options.baseVisualSpeedMps ?? 16; // visual speed in meters/sec on screen
  const particles: AnimatedParticle[] = [];

  for (const track of tracks) {
    if (track.points.length < 2) continue;
    const len = track.lengthMeters > 0 ? track.lengthMeters : polylineLength(track.points);
    if (len < 0.5) continue;

    const count = Math.max(1, Math.min(28, Math.round(track.particleCount * density)));
    const cycleSec = Math.max(2, len / (baseSpeed * Math.max(0.2, track.speedScale)));

    for (let i = 0; i < count; i++) {
      const phaseOffset = i / count;
      const rawT = (timelineSeconds / cycleSec + phaseOffset) % 1;
      const t = rawT < 0 ? rawT + 1 : rawT;
      if (options.progressiveReveal && timelineSeconds < cycleSec * phaseOffset * 0.45) continue;

      const { point, angleRad } = samplePointAlongPolyline(track.points, t);
      const fadeIn = Math.min(1, t * 8);
      const fadeOut = Math.min(1, (1 - t) * 8);

      particles.push({
        key: `${track.id}-${i}`,
        trackId: track.id,
        kind: track.kind,
        colorHex: track.colorHex,
        x: point.x,
        y: point.y,
        angleDeg: (-angleRad * 180) / Math.PI, // invert for SVG Y-down coords
        opacity: Number((Math.min(fadeIn, fadeOut) * 0.95).toFixed(3)),
      });
    }
  }
  return particles;
}
