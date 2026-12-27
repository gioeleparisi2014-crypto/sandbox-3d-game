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
  | 'lasso'
  | 'dynamite';

export type TimeOfDayPreset = 'noon' | 'sunset' | 'night';

export type ActiveWeapon = 'revolver' | 'shotgun' | 'repeater' | 'lasso' | 'dynamite' | 'fists';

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
  dynamiteCount: number;
  money: number;
  honor: number; // -100 (Outlaw) to +100 (Hero)
  wantedLevel: number; // 0 to 5
  bounty: number;
  witnessActive: boolean;
  witnessProgress: number; // 0 to 1
  witnessLabel: string;
  ridingHorse: boolean;
  nearHorse: boolean;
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
}
