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
    group: string;
    /** A starting point for the depth selector, never written automatically. */
    suggestedDepth: 'superficial' | 'moderate' | 'deep';
}

export const BODY_REGIONS: BodyRegion[] = [
    // Head / face
    { id: 'head', label: 'Head', side: 'front', group: 'Head & face', suggestedDepth: 'moderate' },
    { id: 'back_of_head', label: 'Back of head', side: 'back', group: 'Head & face', suggestedDepth: 'moderate' },
    { id: 'face', label: 'Face', side: 'front', group: 'Head & face', suggestedDepth: 'superficial' },
    { id: 'jaw_tmj', label: 'Jaw / TMJ', side: 'front', group: 'Head & face', suggestedDepth: 'moderate' },
    { id: 'left_temple', label: 'Left temple', side: 'front', group: 'Head & face', suggestedDepth: 'moderate' },
    { id: 'right_temple', label: 'Right temple', side: 'front', group: 'Head & face', suggestedDepth: 'moderate' },
    { id: 'left_eye', label: 'Left eye', side: 'front', group: 'Head & face', suggestedDepth: 'superficial' },
    { id: 'right_eye', label: 'Right eye', side: 'front', group: 'Head & face', suggestedDepth: 'superficial' },
    { id: 'left_ear', label: 'Left ear', side: 'front', group: 'Head & face', suggestedDepth: 'superficial' },
    { id: 'right_ear', label: 'Right ear', side: 'front', group: 'Head & face', suggestedDepth: 'superficial' },
    { id: 'nose_sinus', label: 'Nose / sinus', side: 'front', group: 'Head & face', suggestedDepth: 'superficial' },
    { id: 'teeth_mouth', label: 'Teeth / mouth', side: 'front', group: 'Head & face', suggestedDepth: 'superficial' },
    { id: 'throat', label: 'Throat', side: 'front', group: 'Head & face', suggestedDepth: 'moderate' },

    // Neck / torso
    { id: 'neck', label: 'Neck', side: 'front', group: 'Neck & torso', suggestedDepth: 'moderate' },
    { id: 'upper_back', label: 'Upper back', side: 'back', group: 'Neck & torso', suggestedDepth: 'moderate' },
    { id: 'mid_back', label: 'Mid back', side: 'back', group: 'Neck & torso', suggestedDepth: 'moderate' },
    { id: 'lower_back', label: 'Lower back', side: 'back', group: 'Neck & torso', suggestedDepth: 'deep' },
    { id: 'chest', label: 'Chest', side: 'front', group: 'Neck & torso', suggestedDepth: 'deep' },
    { id: 'left_ribs', label: 'Left ribs', side: 'front', group: 'Neck & torso', suggestedDepth: 'moderate' },
    { id: 'right_ribs', label: 'Right ribs', side: 'front', group: 'Neck & torso', suggestedDepth: 'moderate' },
    { id: 'upper_abdomen', label: 'Upper abdomen', side: 'front', group: 'Neck & torso', suggestedDepth: 'deep' },
    { id: 'lower_abdomen', label: 'Lower abdomen', side: 'front', group: 'Neck & torso', suggestedDepth: 'deep' },
    { id: 'pelvis_groin', label: 'Pelvis / groin', side: 'front', group: 'Neck & torso', suggestedDepth: 'deep' },
    { id: 'tailbone', label: 'Tailbone', side: 'back', group: 'Neck & torso', suggestedDepth: 'deep' },

    // Shoulders / arms
    { id: 'left_shoulder', label: 'Left shoulder', side: 'front', group: 'Shoulders & arms', suggestedDepth: 'moderate' },
    { id: 'right_shoulder', label: 'Right shoulder', side: 'front', group: 'Shoulders & arms', suggestedDepth: 'moderate' },
    { id: 'left_upper_arm', label: 'Left upper arm', side: 'front', group: 'Shoulders & arms', suggestedDepth: 'moderate' },
    { id: 'right_upper_arm', label: 'Right upper arm', side: 'front', group: 'Shoulders & arms', suggestedDepth: 'moderate' },
    { id: 'left_elbow', label: 'Left elbow', side: 'front', group: 'Shoulders & arms', suggestedDepth: 'moderate' },
    { id: 'right_elbow', label: 'Right elbow', side: 'front', group: 'Shoulders & arms', suggestedDepth: 'moderate' },
    { id: 'left_forearm', label: 'Left forearm', side: 'front', group: 'Shoulders & arms', suggestedDepth: 'moderate' },
    { id: 'right_forearm', label: 'Right forearm', side: 'front', group: 'Shoulders & arms', suggestedDepth: 'moderate' },
    { id: 'left_wrist', label: 'Left wrist', side: 'front', group: 'Shoulders & arms', suggestedDepth: 'moderate' },
    { id: 'right_wrist', label: 'Right wrist', side: 'front', group: 'Shoulders & arms', suggestedDepth: 'moderate' },
    { id: 'left_hand', label: 'Left hand', side: 'front', group: 'Shoulders & arms', suggestedDepth: 'superficial' },
    { id: 'right_hand', label: 'Right hand', side: 'front', group: 'Shoulders & arms', suggestedDepth: 'superficial' },
    { id: 'left_fingers', label: 'Left fingers', side: 'front', group: 'Shoulders & arms', suggestedDepth: 'superficial' },
    { id: 'right_fingers', label: 'Right fingers', side: 'front', group: 'Shoulders & arms', suggestedDepth: 'superficial' },

    // Hips / legs
    { id: 'left_hip', label: 'Left hip', side: 'front', group: 'Hips & legs', suggestedDepth: 'deep' },
    { id: 'right_hip', label: 'Right hip', side: 'front', group: 'Hips & legs', suggestedDepth: 'deep' },
    { id: 'left_glute', label: 'Left glute', side: 'back', group: 'Hips & legs', suggestedDepth: 'moderate' },
    { id: 'right_glute', label: 'Right glute', side: 'back', group: 'Hips & legs', suggestedDepth: 'moderate' },
    { id: 'left_thigh', label: 'Left thigh', side: 'front', group: 'Hips & legs', suggestedDepth: 'moderate' },
    { id: 'right_thigh', label: 'Right thigh', side: 'front', group: 'Hips & legs', suggestedDepth: 'moderate' },
    { id: 'left_knee', label: 'Left knee', side: 'front', group: 'Hips & legs', suggestedDepth: 'deep' },
    { id: 'right_knee', label: 'Right knee', side: 'front', group: 'Hips & legs', suggestedDepth: 'deep' },
    { id: 'left_shin', label: 'Left shin', side: 'front', group: 'Hips & legs', suggestedDepth: 'moderate' },
    { id: 'right_shin', label: 'Right shin', side: 'front', group: 'Hips & legs', suggestedDepth: 'moderate' },
    { id: 'left_calf', label: 'Left calf', side: 'back', group: 'Hips & legs', suggestedDepth: 'moderate' },
    { id: 'right_calf', label: 'Right calf', side: 'back', group: 'Hips & legs', suggestedDepth: 'moderate' },
    { id: 'left_ankle', label: 'Left ankle', side: 'front', group: 'Hips & legs', suggestedDepth: 'moderate' },
    { id: 'right_ankle', label: 'Right ankle', side: 'front', group: 'Hips & legs', suggestedDepth: 'moderate' },
    { id: 'left_foot', label: 'Left foot', side: 'front', group: 'Hips & legs', suggestedDepth: 'moderate' },
    { id: 'right_foot', label: 'Right foot', side: 'front', group: 'Hips & legs', suggestedDepth: 'moderate' },
    { id: 'left_heel', label: 'Left heel', side: 'back', group: 'Hips & legs', suggestedDepth: 'moderate' },
    { id: 'right_heel', label: 'Right heel', side: 'back', group: 'Hips & legs', suggestedDepth: 'moderate' },
    { id: 'left_toes', label: 'Left toes', side: 'front', group: 'Hips & legs', suggestedDepth: 'superficial' },
    { id: 'right_toes', label: 'Right toes', side: 'front', group: 'Hips & legs', suggestedDepth: 'superficial' },
];

export const regionLabel = (id: string): string =>
    BODY_REGIONS.find(region => region.id === id || region.label === id)?.label
    ?? id.replace(/_/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase());

export const regionsForSide = (side: BodySide): BodyRegion[] =>
    BODY_REGIONS.filter(region => region.side === side);

export const BODY_REGION_GROUPS: string[] = Array.from(new Set(BODY_REGIONS.map(region => region.group)));
