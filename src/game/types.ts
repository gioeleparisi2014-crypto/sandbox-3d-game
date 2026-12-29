export type NpcRole =
  | 'townsfolk'
  | 'sheriff'
  | 'deputy'
  | 'outlaw'
  | 'brawler'
  | 'barkeep'
  | 'drifter';

export type NpcState =
  | 'idle'
  | 'patrol'
  | 'greeted'
  | 'annoyed'
  | 'fight'
  | 'shoot'
  | 'flee'
  | 'surrender'
  | 'witness'
  | 'limp'
  | 'ragdoll'
  | 'lassoed'
  | 'recover'
  | 'dead';

export type HitZone = 'head' | 'torso' | 'arm' | 'leg';

export type InteractionAction =
  | 'greet'
  | 'antagonize'
  | 'shove'
  | 'rob'
  | 'lasso';

export type TimeOfDayPreset = 'noon' | 'sunset' | 'night';

export type ActiveWeapon = 'revolver' | 'deagle' | 'shotgun' | 'repeater' | 'lasso' | 'fists';

export type HatStyle = 'cap' | 'beanie' | 'helmet' | 'fedora' | 'none';

export interface PlayerAppearance {
  name: string;
  coatColor: number;
  shirtColor: number;
  pantsColor: number;
  skinColor: number;
  hatStyle: HatStyle;
  hatColor: number;
  hasMask: boolean;
  maskColor: number;
  hasMustache: boolean;
}

export const DEFAULT_PLAYER_APPEARANCE: PlayerAppearance = {
  name: 'The Drifter',
  coatColor: 0x3b2a1e,
  shirtColor: 0xddd1b8,
  pantsColor: 0x262d38,
  skinColor: 0xd4a07a,
  hatStyle: 'cap',
  hatColor: 0x2d2119,
  hasMask: false,
  maskColor: 0x181a1f,
  hasMustache: true,
};

export interface MinimapBlip {
  x: number;
  z: number;
  kind: 'npc' | 'law' | 'outlaw' | 'witness' | 'horse' | 'dead' | 'town' | 'camp';
}

export interface SpeechBubbleView {
  id: number;
  text: string;
  x: number;
  y: number;
  opacity: number;
  tone: 'neutral' | 'friendly' | 'hostile' | 'witness' | 'panic';
  name: string;
}

export interface TargetNpcHud {
  id: number;
  name: string;
  role: NpcRole;
  health: number;
  maxHealth: number;
  state: NpcState;
  disposition: number; // -100 hostile to +100 friendly
  armed: boolean;
  distance: number;
  screenX: number;
  screenY: number;
}

export interface HudNotification {
  id: number;
  text: string;
  kind: 'honor_up' | 'honor_down' | 'bounty' | 'witness' | 'loot' | 'info' | 'clear';
}

export interface GameHudState {
  started: boolean;
  loading: boolean;
  loadingText: string;
  pointerLocked: boolean;
  health: number;
  maxHealth: number;
  stamina: number;
  deadEye: number;
  deadEyeActive: boolean;
  ammo: number;
  maxAmmo: number;
  reloading: boolean;
  money: number;
  honor: number; // -100 (Wanted) to +100 (Clean)
  wantedLevel: number; // 0 to 5
  bounty: number;
  witnessActive: boolean;
  witnessProgress: number; // 0 to 1
  witnessLabel: string;
  ridingHorse: boolean;
  nearHorse: boolean;
  vehicleLabel: string;
  vehicleDamage: number;
  activeWeapon: ActiveWeapon;
  playerX: number;
  playerZ: number;
  playerYaw: number;
  regionName: string;
  speed: number;
  npcAliveCount: number;
  npcTotalCount: number;
  timePreset: TimeOfDayPreset;
  soundMuted: boolean;
  isAiming: boolean;
  targetNpc: TargetNpcHud | null;
  speechBubbles: SpeechBubbleView[];
  notifications: HudNotification[];
  minimapBlips: MinimapBlip[];
  hitMarker: number; // 0..1 flash
  damageFlash: number; // 0..1 flash
  playerDead: boolean;
  playerRagdolled: boolean;
  deathFade: number; // 0..1 grayscale ramp for GTA 4 style death
  customizeOpen: boolean;
  appearance: PlayerAppearance;
}
