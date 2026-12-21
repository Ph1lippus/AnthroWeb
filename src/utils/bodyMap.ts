/**
 * The vocabulary the body map writes into `pain_entries.regions`.
 *
 * Region names are plain text rather than a foreign key because the map is the
 * only source of them: a migration per body part would be friction for no gain,
 * and a free-text region the user types is just as valid as a clicked one.
 *
 * `depth` is a suggestion, not a diagnosis. Clicking a surface region proposes
 * "superficial"; the user still chooses. The point is to help someone who knows
 * where it hurts but not what the area is called.
 */

export type BodySide = 'front' | 'back';

export interface BodyRegion {
    id: string;
    label: string;
    side: BodySide;
    /** A starting point for the depth selector, never written automatically. */
    suggestedDepth: 'superficial' | 'moderate' | 'deep';
}

export const BODY_REGIONS: BodyRegion[] = [
    { id: 'head', label: 'Head', side: 'front', suggestedDepth: 'moderate' },
    { id: 'face', label: 'Face', side: 'front', suggestedDepth: 'superficial' },
    { id: 'neck', label: 'Neck', side: 'front', suggestedDepth: 'moderate' },
    { id: 'left_shoulder', label: 'Left shoulder', side: 'front', suggestedDepth: 'moderate' },
    { id: 'right_shoulder', label: 'Right shoulder', side: 'front', suggestedDepth: 'moderate' },
    { id: 'chest', label: 'Chest', side: 'front', suggestedDepth: 'deep' },
    { id: 'upper_abdomen', label: 'Upper abdomen', side: 'front', suggestedDepth: 'deep' },
    { id: 'lower_abdomen', label: 'Lower abdomen', side: 'front', suggestedDepth: 'deep' },
    { id: 'left_upper_arm', label: 'Left upper arm', side: 'front', suggestedDepth: 'moderate' },
    { id: 'right_upper_arm', label: 'Right upper arm', side: 'front', suggestedDepth: 'moderate' },
    { id: 'left_forearm', label: 'Left forearm', side: 'front', suggestedDepth: 'moderate' },
    { id: 'right_forearm', label: 'Right forearm', side: 'front', suggestedDepth: 'moderate' },
    { id: 'left_hand', label: 'Left hand', side: 'front', suggestedDepth: 'superficial' },
    { id: 'right_hand', label: 'Right hand', side: 'front', suggestedDepth: 'superficial' },
    { id: 'left_thigh', label: 'Left thigh', side: 'front', suggestedDepth: 'moderate' },
    { id: 'right_thigh', label: 'Right thigh', side: 'front', suggestedDepth: 'moderate' },
    { id: 'left_knee', label: 'Left knee', side: 'front', suggestedDepth: 'deep' },
    { id: 'right_knee', label: 'Right knee', side: 'front', suggestedDepth: 'deep' },
    { id: 'left_shin', label: 'Left shin', side: 'front', suggestedDepth: 'moderate' },
    { id: 'right_shin', label: 'Right shin', side: 'front', suggestedDepth: 'moderate' },
    { id: 'left_foot', label: 'Left foot', side: 'front', suggestedDepth: 'moderate' },
    { id: 'right_foot', label: 'Right foot', side: 'front', suggestedDepth: 'moderate' },
    { id: 'upper_back', label: 'Upper back', side: 'back', suggestedDepth: 'moderate' },
    { id: 'mid_back', label: 'Mid back', side: 'back', suggestedDepth: 'moderate' },
    { id: 'lower_back', label: 'Lower back', side: 'back', suggestedDepth: 'deep' },
    { id: 'left_glute', label: 'Left glute', side: 'back', suggestedDepth: 'moderate' },
    { id: 'right_glute', label: 'Right glute', side: 'back', suggestedDepth: 'moderate' },
    { id: 'left_calf', label: 'Left calf', side: 'back', suggestedDepth: 'moderate' },
    { id: 'right_calf', label: 'Right calf', side: 'back', suggestedDepth: 'moderate' },
];

export const regionLabel = (id: string): string =>
    BODY_REGIONS.find(region => region.id === id)?.label
    ?? id.replace(/_/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase());

export const regionsForSide = (side: BodySide): BodyRegion[] =>
    BODY_REGIONS.filter(region => region.side === side);
