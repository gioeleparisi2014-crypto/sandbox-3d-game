import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Crosshair,
  Eye,
  Hand,
  RotateCcw,
  Star,
  Sun,
  Sunset,
  Moon,
  User,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { FrontierEngine } from './game/FrontierEngine';
import {
  DEFAULT_PLAYER_APPEARANCE,
  type ActiveWeapon,
  type GameHudState,
  type HatStyle,
  type PlayerAppearance,
  type TimeOfDayPreset,
} from './game/types';

const INITIAL_HUD: GameHudState = {
  started: false,
  loading: true,
  loadingText: 'Initializing Rapier3D physics…',
  pointerLocked: false,
  health: 100,
  maxHealth: 100,
  stamina: 100,
  deadEye: 100,
  deadEyeActive: false,
  ammo: 15,
  maxAmmo: 15,
  reloading: false,
  money: 45,
  honor: 15,
  wantedLevel: 0,
  bounty: 0,
  witnessActive: false,
  witnessProgress: 0,
  witnessLabel: '',
  ridingHorse: false,
  nearHorse: false,
  vehicleLabel: 'Car',
  vehicleDamage: 0,
  activeWeapon: 'revolver',
  playerX: 0,
  playerZ: 18,
  playerYaw: Math.PI,
  regionName: 'Red Mesa Downtown',
  speed: 0,
  npcAliveCount: 16,
  npcTotalCount: 16,
  timePreset: 'sunset',
  soundMuted: false,
  isAiming: false,
  targetNpc: null,
  speechBubbles: [],
  notifications: [],
  minimapBlips: [],
  hitMarker: 0,
  damageFlash: 0,
  playerDead: false,
  playerRagdolled: false,
  deathFade: 0,
  customizeOpen: false,
  appearance: { ...DEFAULT_PLAYER_APPEARANCE },
};

const WEAPONS: { id: ActiveWeapon; label: string; key: string }[] = [
  { id: 'revolver', label: 'Glock 19', key: '1' },
  { id: 'deagle', label: 'Deagle .50', key: '2' },
  { id: 'shotgun', label: 'M870', key: '3' },
  { id: 'repeater', label: 'M4A1', key: '4' },
  { id: 'lasso', label: 'Grapple', key: '5' },
  { id: 'fists', label: 'Fists', key: '6' },
];

const HAT_STYLES: { id: HatStyle; label: string }[] = [
  { id: 'cap', label: 'Cap' },
  { id: 'beanie', label: 'Beanie' },
  { id: 'helmet', label: 'Helmet' },
  { id: 'fedora', label: 'Fedora' },
  { id: 'none', label: 'None' },
];

const COAT_SWATCHES = [0x3b2a1e, 0x181a1f, 0x1e3a5f, 0x4b5320, 0x7f1d1d, 0x475569, 0xb45309, 0xd6d3d1];
const SHIRT_SWATCHES = [0xddd1b8, 0xf8fafc, 0x1e293b, 0x991b1b, 0x0f766e, 0x1d4ed8];
const PANTS_SWATCHES = [0x262d38, 0x14161a, 0x3f3a34, 0x4b5563, 0x312e81, 0x57534e];
const SKIN_SWATCHES = [0xf1c29b, 0xd4a07a, 0xc68642, 0xa8704a, 0x7c4f31, 0x4b2e1e];
const HAT_SWATCHES = [0x2d2119, 0x14161a, 0x1e3a8a, 0x7f1d1d, 0x365314, 0x94a3b8, 0xd97706];
const MASK_SWATCHES = [0x181a1f, 0x7f1d1d, 0x1e3a5f, 0x3f4736, 0x475569, 0xe5e7eb];

function toHex(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<FrontierEngine | null>(null);
  const [hud, setHud] = useState<GameHudState>(INITIAL_HUD);
  const [dockOpen, setDockOpen] = useState(true);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    const engine = new FrontierEngine(el, (state) => {
      setHud(state);
    });
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const honorPct = Math.max(0, Math.min(100, (hud.honor + 100) / 2));
  const mapRange = 145;
  const mapRadius = 56;

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#0d1117] text-[#e6edf3]">
      {/* Dedicated WebGL Canvas Container (smooth GTA 4 black-and-white filter on death) */}
      <div
        ref={mountRef}
        className="w-full h-full cursor-crosshair"
        style={
          hud.deathFade > 0.01
            ? {
                filter: `grayscale(${Math.round(hud.deathFade * 100)}%) contrast(${(1 + hud.deathFade * 0.22).toFixed(2)}) brightness(${(1 - hud.deathFade * 0.24).toFixed(2)})`,
              }
            : undefined
        }
      />

      {/* Slow-Mo focus tint overlay */}
      {hud.deadEyeActive && (
        <div className="pointer-events-none absolute inset-0 dead-eye-vignette z-10" />
      )}

      {/* Damage flash overlay */}
      {hud.damageFlash > 0.02 && (
        <div
          className="pointer-events-none absolute inset-0 damage-vignette z-10"
          style={{ opacity: hud.damageFlash }}
        />
      )}

      {/* World-Space Projected Speech Bubbles */}
      {hud.started && (
        <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
          {hud.speechBubbles.map((b) => {
            const borderColor =
              b.tone === 'hostile'
                ? 'border-[#ef4444]'
                : b.tone === 'witness'
                  ? 'border-[#f59e0b]'
                  : b.tone === 'friendly'
                    ? 'border-[#22c55e]'
                    : b.tone === 'panic'
                      ? 'border-[#f97316]'
                      : 'border-[#334155]';
            return (
              <div
                key={b.id}
                className={`absolute -translate-x-1/2 -translate-y-full px-3 py-1.5 rounded-md bg-[#0f1318]/94 border ${borderColor} text-[#f1f5f9] shadow-lg max-w-[230px] text-center`}
                style={{ left: b.x, top: b.y - 12, opacity: b.opacity }}
              >
                <div className="text-[12.5px] leading-snug font-medium">
                  “{b.text}”
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Center Reticle & Hit Marker */}
      {hud.started && !hud.playerDead && (
        <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-20 flex items-center justify-center">
          <div
            className={`w-2 h-2 rounded-full border transition-transform duration-100 ${
              hud.isAiming
                ? 'scale-125 border-[#38bdf8] bg-[#38bdf8]/40'
                : 'border-[#f8fafc]/90 bg-transparent'
            }`}
          />
          {hud.hitMarker > 0.05 && (
            <Crosshair
              className="absolute w-7 h-7 text-[#ef4444]"
              style={{ opacity: hud.hitMarker }}
            />
          )}
        </div>
      )}

      {/* Top-Left Minimal Region & Stats Readout */}
      {hud.started && (
        <div className="pointer-events-none absolute top-4 left-5 z-20">
          <div className="font-western-display text-lg font-bold tracking-tight text-[#f8fafc] drop-shadow-[0_2px_4px_rgba(0,0,0,0.85)]">
            {hud.regionName}
          </div>
          <div className="flex items-center gap-2 text-[13px] text-[#cbd5e1] tabular-nums drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
            <span>${hud.money}</span>
            <span aria-hidden="true" className="text-[#64748b]">·</span>
            <span>
              {hud.reloading
                ? 'Reloading…'
                : hud.activeWeapon === 'deagle'
                  ? `Deagle .50 ${hud.ammo}/${hud.maxAmmo}`
                  : hud.activeWeapon === 'shotgun'
                    ? `M870 ${hud.ammo}/${hud.maxAmmo}`
                    : hud.activeWeapon === 'repeater'
                      ? `M4A1 ${hud.ammo}/${hud.maxAmmo}`
                      : `Glock 19 ${hud.ammo}/${hud.maxAmmo}`}
            </span>
            <span aria-hidden="true" className="text-[#64748b]">·</span>
            <span>
              Citizens {hud.npcAliveCount}/{hud.npcTotalCount}
            </span>
            {hud.ridingHorse && (
              <>
                <span aria-hidden="true" className="text-[#64748b]">·</span>
                <span className={hud.vehicleDamage > 60 ? 'text-[#f87171]' : 'text-[#fbbf24]'}>
                  {hud.vehicleLabel} {hud.speed} mph{hud.vehicleDamage > 0 ? ` · ${hud.vehicleDamage}% DMG` : ''}
                </span>
              </>
            )}
          </div>
        </div>
      )}

      {/* Top-Right Customize, Wanted / Bounty & Witness Bar */}
      {hud.started && (
        <div className="pointer-events-none absolute top-4 right-5 z-20 flex flex-col items-end gap-2">
          {!hud.playerDead && (
            <button
              onClick={() => engineRef.current?.toggleCustomizeOpen()}
              className="pointer-events-auto flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold bg-[#0f1318]/90 hover:bg-[#1e293b] border border-[#334155] text-[#e2e8f0] cursor-pointer transition-colors"
              title="Customize Character [C]"
            >
              <User className="w-3.5 h-3.5 text-[#60a5fa]" />
              <span>Customize [C]</span>
            </button>
          )}
          {hud.wantedLevel > 0 && (
            <div className="bg-[#181214]/94 border border-[#dc2626] px-3.5 py-2 rounded-md text-right">
              <div className="flex items-center justify-end gap-1.5 text-[#fecaca] text-xs font-bold tracking-wider">
                <span>WANTED</span>
                <span className="tabular-nums text-[#fbbf24]">${hud.bounty}</span>
              </div>
              <div className="flex items-center justify-end gap-0.5 mt-1">
                {[1, 2, 3, 4, 5].map((i) => (
                  <Star
                    key={i}
                    className={`w-4 h-4 ${
                      i <= hud.wantedLevel
                        ? 'text-[#ef4444] fill-[#ef4444]'
                        : 'text-[#475569]'
                    }`}
                  />
                ))}
              </div>
            </div>
          )}

          {hud.witnessActive && (
            <div className="bg-[#171a20]/95 border border-[#f59e0b] px-3.5 py-2 rounded-md w-[215px]">
              <div className="flex items-center gap-1.5 text-[#fde68a] text-xs font-semibold tracking-wider uppercase">
                <Eye className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{hud.witnessLabel}</span>
              </div>
              <div className="w-full h-1.5 bg-[#334155] rounded-full overflow-hidden mt-1.5">
                <div
                  className="h-full bg-[#f59e0b]"
                  style={{ width: `${Math.round(hud.witnessProgress * 100)}%` }}
                />
              </div>
              <div className="text-[11px] text-[#cbd5e1] mt-1">
                Tackle [F], Grapple [Q], or Intimidate [T]
              </div>
            </div>
          )}

          {/* Recent Notifications */}
          <div className="flex flex-col items-end gap-1.5 mt-1">
            {hud.notifications.map((n) => (
              <div
                key={n.id}
                className={`px-3 py-1 rounded-md text-xs font-medium bg-[#0f1318]/92 border ${
                  n.kind === 'honor_up'
                    ? 'border-[#22c55e] text-[#dcfce7]'
                    : n.kind === 'honor_down' || n.kind === 'bounty'
                      ? 'border-[#ef4444] text-[#fee2e2]'
                      : n.kind === 'witness'
                        ? 'border-[#f59e0b] text-[#fef3c7]'
                        : 'border-[#334155] text-[#e2e8f0]'
                }`}
              >
                {n.text}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Bottom-Left Tactical Minimap + Vitals & Reputation Bar */}
      {hud.started && (
        <div className="pointer-events-none absolute bottom-5 left-5 z-20 flex items-end gap-3.5">
          <div className="relative w-[132px] h-[132px] rounded-full bg-[#0f1318]/92 border-2 border-[#334155] shadow-[0_6px_18px_rgba(0,0,0,0.65)] overflow-hidden">
            {/* Inner map ring & cardinal ticks */}
            <div className="absolute inset-2 rounded-full border border-[#334155]/75" />
            <div className="absolute top-1 left-1/2 -translate-x-1/2 text-[10px] font-bold text-[#94a3b8]">
              N
            </div>
            {/* Minimap blips */}
            {hud.minimapBlips.map((b, idx) => {
              const dx = b.x - hud.playerX;
              const dz = b.z - hud.playerZ;
              const cos = Math.cos(hud.playerYaw);
              const sin = Math.sin(hud.playerYaw);
              const rx = dx * cos - dz * sin;
              const ry = dx * sin + dz * cos;
              const scaledX = (rx / mapRange) * mapRadius;
              const scaledY = (ry / mapRange) * mapRadius;
              const mag = Math.hypot(scaledX, scaledY);
              const clamp = mag > mapRadius - 6 ? (mapRadius - 6) / mag : 1;
              const px = 66 + scaledX * clamp;
              const py = 66 + scaledY * clamp;

              if (b.kind === 'town' || b.kind === 'camp') {
                return (
                  <div
                    key={idx}
                    className={`absolute w-2.5 h-2.5 -translate-x-1/2 -translate-y-1/2 border ${
                      b.kind === 'town'
                        ? 'bg-[#38bdf8]/25 border-[#38bdf8]/80 rotate-45'
                        : 'bg-[#f97316]/45 border-[#fb923c]'
                    }`}
                    style={{ left: px, top: py }}
                  />
                );
              }
              const color =
                b.kind === 'horse'
                  ? 'bg-[#f97316] w-2.5 h-2.5 ring-1 ring-[#0f1318]'
                  : b.kind === 'witness'
                    ? 'bg-[#f59e0b] w-2.5 h-2.5'
                    : b.kind === 'law'
                      ? 'bg-[#3b82f6] w-2 h-2'
                      : b.kind === 'outlaw'
                        ? 'bg-[#ef4444] w-2 h-2'
                        : b.kind === 'dead'
                          ? 'bg-[#475569] w-1.5 h-1.5 opacity-60'
                          : 'bg-[#cbd5e1] w-1.5 h-1.5';
              return (
                <div
                  key={idx}
                  className={`absolute rounded-full -translate-x-1/2 -translate-y-1/2 ${color}`}
                  style={{ left: px, top: py }}
                />
              );
            })}
            {/* Center player chevron */}
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-0 h-0 border-l-[5px] border-r-[5px] border-b-[10px] border-l-transparent border-r-transparent border-b-[#f8fafc]" />
          </div>

          {/* Health, Stamina, Focus & Reputation */}
          <div className="flex flex-col gap-1.5 w-[144px] pb-1">
            <div>
              <div className="flex justify-between text-[11px] font-semibold tracking-wider text-[#e2e8f0] tabular-nums">
                <span>HEALTH</span>
                <span>{hud.health}</span>
              </div>
              <div className="w-full h-2 bg-[#0f1318] border border-[#334155] rounded-sm overflow-hidden">
                <div className="h-full bg-[#ef4444]" style={{ width: `${(hud.health / hud.maxHealth) * 100}%` }} />
              </div>
            </div>
            <div>
              <div className="flex justify-between text-[11px] font-semibold tracking-wider text-[#e2e8f0] tabular-nums">
                <span>STAMINA</span>
                <span>{hud.stamina}</span>
              </div>
              <div className="w-full h-1.5 bg-[#0f1318] border border-[#334155] rounded-sm overflow-hidden">
                <div className="h-full bg-[#eab308]" style={{ width: `${hud.stamina}%` }} />
              </div>
            </div>
            <div>
              <div className="flex justify-between text-[11px] font-semibold tracking-wider text-[#e2e8f0] tabular-nums">
                <span>SLOW-MO [X]</span>
                <span>{hud.deadEye}</span>
              </div>
              <div className="w-full h-1.5 bg-[#0f1318] border border-[#334155] rounded-sm overflow-hidden">
                <div className="h-full bg-[#38bdf8]" style={{ width: `${hud.deadEye}%` }} />
              </div>
            </div>
            <div className="pt-0.5">
              <div className="flex justify-between text-[10px] font-medium tracking-wider text-[#94a3b8]">
                <span>Wanted</span>
                <span>Clean</span>
              </div>
              <div className="relative w-full h-1.5 bg-gradient-to-r from-[#dc2626] via-[#475569] to-[#38bdf8] rounded-sm">
                <div
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-[#f8fafc] border border-[#0f1318]"
                  style={{ left: `${honorPct}%` }}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Active Target NPC Interaction Bar */}
      {hud.started && hud.targetNpc && !hud.playerDead && (
        <div className="absolute bottom-[92px] left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1.5">
          <div className="flex items-center gap-2 text-sm text-[#f8fafc] drop-shadow-[0_2px_3px_rgba(0,0,0,0.9)]">
            <span className="font-western-display tracking-tight font-bold">
              {hud.targetNpc.name}
            </span>
            <span className="text-xs text-[#94a3b8] capitalize">
              {hud.targetNpc.role}
            </span>
            <span aria-hidden="true" className="text-[#475569]">·</span>
            <span className="text-xs text-[#cbd5e1] capitalize">
              {hud.targetNpc.state}
            </span>
          </div>
          <div className="flex items-center gap-1.5 bg-[#0f1318]/95 border border-[#334155] px-2.5 py-1.5 rounded-md">
            <button
              onClick={() => engineRef.current?.triggerAction('greet')}
              className="px-2.5 py-1 text-xs font-semibold rounded bg-[#1e3a2f] hover:bg-[#264c3d] text-[#dcfce7] transition-colors whitespace-nowrap"
            >
              [G] Greet
            </button>
            <button
              onClick={() => engineRef.current?.triggerAction('antagonize')}
              className="px-2.5 py-1 text-xs font-semibold rounded bg-[#3b2f1e] hover:bg-[#4e3e27] text-[#fef3c7] transition-colors whitespace-nowrap"
            >
              [T] Antagonize
            </button>
            <button
              onClick={() => engineRef.current?.triggerAction('shove')}
              className="px-2.5 py-1 text-xs font-semibold rounded bg-[#431d1d] hover:bg-[#5c2727] text-[#fee2e2] transition-colors whitespace-nowrap"
            >
              [F] Shove
            </button>
            <button
              onClick={() => engineRef.current?.triggerAction('rob')}
              className="px-2.5 py-1 text-xs font-semibold rounded bg-[#1e3347] hover:bg-[#274461] text-[#dbeafe] transition-colors whitespace-nowrap"
            >
              [R] Rob
            </button>
            <button
              onClick={() => engineRef.current?.triggerAction('lasso')}
              className="px-2.5 py-1 text-xs font-semibold rounded bg-[#272f3a] hover:bg-[#333e4d] text-[#f1f5f9] transition-colors whitespace-nowrap"
            >
              [Q] Grapple
            </button>
          </div>
        </div>
      )}

      {/* Vehicle Drive Prompt */}
      {hud.started && hud.nearHorse && !hud.targetNpc && (
        <div className="pointer-events-none absolute bottom-[96px] left-1/2 -translate-x-1/2 z-20 bg-[#0f1318]/94 border border-[#334155] px-4 py-1.5 rounded-md text-sm text-[#f1f5f9]">
          Press <span className="font-bold text-[#fb923c]">[E]</span> to Drive {hud.vehicleLabel}
        </div>
      )}

      {/* Collapsible Unified Bottom Control Dock */}
      {hud.started && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 flex flex-col items-center">
          <button
            onClick={() => setDockOpen((v) => !v)}
            className="flex items-center gap-1 px-3 py-0.5 text-[11px] font-semibold tracking-wider bg-[#0f1318]/95 border border-b-0 border-[#334155] rounded-t-md text-[#94a3b8] hover:text-white transition-colors"
          >
            {dockOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
            <span>{dockOpen ? 'Hide Dock' : 'Controls'}</span>
          </button>

          {dockOpen && (
            <div className="flex items-center gap-2 bg-[#0f1318]/95 border border-[#334155] px-3 py-2 rounded-md shadow-[0_8px_24px_rgba(0,0,0,0.65)] max-w-[94vw] overflow-x-auto">
              {/* Weapons */}
              <div className="flex items-center gap-1 pr-2 border-r border-[#1e293b]">
                {WEAPONS.map((w) => (
                  <button
                    key={w.id}
                    onClick={() => engineRef.current?.setWeapon(w.id)}
                    className={`px-2.5 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap flex items-center gap-1 ${
                      hud.activeWeapon === w.id
                        ? 'bg-[#2563eb] text-white'
                        : 'bg-[#1a222c] text-[#cbd5e1] hover:bg-[#24303e]'
                    }`}
                  >
                    {w.id === 'fists' && <Hand className="w-3 h-3" />}
                    <span>
                      [{w.key}] {w.label}
                    </span>
                  </button>
                ))}
              </div>

              {/* Slow-Mo, Ragdoll & ATV */}
              <div className="flex items-center gap-1 pr-2 border-r border-[#1e293b]">
                <button
                  onClick={() => engineRef.current?.toggleDeadEye()}
                  className={`px-2.5 py-1.5 text-xs font-semibold rounded whitespace-nowrap transition-colors ${
                    hud.deadEyeActive
                      ? 'bg-[#0284c7] text-white'
                      : 'bg-[#1a222c] text-[#7dd3fc] hover:bg-[#24303e]'
                  }`}
                >
                  Slow-Mo [X]
                </button>
                <button
                  onClick={() => engineRef.current?.togglePlayerRagdoll()}
                  className={`px-2.5 py-1.5 text-xs font-semibold rounded whitespace-nowrap transition-colors ${
                    hud.playerRagdolled
                      ? 'bg-[#dc2626] text-white'
                      : 'bg-[#1a222c] text-[#e2e8f0] hover:bg-[#24303e]'
                  }`}
                >
                  {hud.playerRagdolled ? 'Stand Up [B]' : 'Ragdoll [B]'}
                </button>
                <button
                  onClick={() => engineRef.current?.whistleHorse()}
                  className="px-2.5 py-1.5 text-xs font-semibold rounded bg-[#1a222c] text-[#fdba74] hover:bg-[#24303e] whitespace-nowrap transition-colors"
                >
                  Call ATV [H]
                </button>
                {hud.ridingHorse && (
                  <button
                    onClick={() => engineRef.current?.toggleMountHorse()}
                    className="px-2.5 py-1.5 text-xs font-semibold rounded bg-[#ea580c] text-white hover:bg-[#f97316] whitespace-nowrap"
                  >
                    Exit [E]
                  </button>
                )}
              </div>

              {/* Time of day lighting */}
              <div className="flex items-center gap-1 pr-2 border-r border-[#1e293b]">
                {(['noon', 'sunset', 'night'] as TimeOfDayPreset[]).map((p) => (
                  <button
                    key={p}
                    onClick={() => engineRef.current?.setTimePreset(p)}
                    aria-label={p}
                    title={p[0].toUpperCase() + p.slice(1)}
                    className={`p-1.5 rounded transition-colors ${
                      hud.timePreset === p
                        ? 'bg-[#334155] text-white'
                        : 'bg-[#1a222c] text-[#94a3b8] hover:bg-[#24303e]'
                    }`}
                  >
                    {p === 'noon' ? (
                      <Sun className="w-3.5 h-3.5" />
                    ) : p === 'sunset' ? (
                      <Sunset className="w-3.5 h-3.5" />
                    ) : (
                      <Moon className="w-3.5 h-3.5" />
                    )}
                  </button>
                ))}
              </div>

              {/* Audio & Reset */}
              <div className="flex items-center gap-1">
                <button
                  onClick={() => engineRef.current?.toggleMute()}
                  title="Toggle sound"
                  className="p-1.5 rounded bg-[#1a222c] text-[#cbd5e1] hover:bg-[#24303e] transition-colors"
                >
                  {hud.soundMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                </button>
                <button
                  onClick={() => engineRef.current?.resetWorld()}
                  title="Reset city"
                  className="px-2 py-1.5 rounded bg-[#1a222c] text-[#cbd5e1] hover:bg-[#24303e] transition-colors flex items-center gap-1 text-xs font-semibold whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Subtle unlocked mouse-lock hint */}
      {hud.started && !hud.pointerLocked && !hud.playerDead && (
        <div className="pointer-events-none absolute top-16 left-1/2 -translate-x-1/2 z-20 px-3 py-1 rounded-md bg-[#0f1318]/88 border border-[#334155] text-[11px] font-semibold tracking-wider uppercase text-[#e2e8f0] drop-shadow-[0_2px_4px_rgba(0,0,0,0.85)]">
          Click screen to lock mouse · Esc to unlock
        </div>
      )}

      {/* Quiet bottom-right control hint */}
      {hud.started && (
        <div className="pointer-events-none hidden lg:flex flex-col items-end gap-0.5 absolute bottom-5 right-5 z-20 text-[11px] text-[#cbd5e1]/85 tracking-wide drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
          <span>WASD Move / Drive · Space Jump / Drift</span>
          <span>Click Fire · Right-Click Aim · E Enter/Exit Car</span>
          <span>B Ragdoll · C Customize · Shift Sprint/Boost</span>
        </div>
      )}

      {/* GTA 4 Style Black & White WASTED Overlay */}
      {hud.playerDead && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/25 pointer-events-none">
          <div
            className="flex flex-col items-center transition-opacity duration-500"
            style={{ opacity: Math.min(1, hud.deathFade * 1.35) }}
          >
            <div className="px-10 py-3 border-y border-white/35 bg-black/65">
              <div className="font-western-display text-6xl md:text-7xl font-bold tracking-[0.22em] text-[#f1f5f9] drop-shadow-[0_4px_20px_rgba(0,0,0,0.95)] pl-[0.22em]">
                WASTED
              </div>
            </div>
            <div className="text-xs uppercase tracking-[0.28em] text-[#cbd5e1] mt-3 drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]">
              {hud.appearance.name} went down
            </div>
            <button
              onClick={() => engineRef.current?.respawnNow()}
              className="pointer-events-auto mt-5 px-6 py-2 rounded-md bg-white/90 hover:bg-white text-[#0f172a] text-xs font-bold uppercase tracking-widest shadow-lg transition-colors cursor-pointer"
            >
              Respawn Now [R]
            </button>
          </div>
        </div>
      )}

      {/* Live Player Customization Panel */}
      {hud.customizeOpen && (
        <div
          className="absolute top-16 right-5 bottom-16 w-[300px] z-50 flex flex-col rounded-lg bg-[#0f1318]/96 border border-[#334155] shadow-[0_12px_36px_rgba(0,0,0,0.75)] overflow-hidden"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between px-4 py-3 border-b border-[#1e293b]">
            <div className="flex items-center gap-2 text-sm font-bold tracking-wide text-[#f8fafc]">
              <User className="w-4 h-4 text-[#60a5fa]" />
              <span>Customize Player</span>
            </div>
            <button
              onClick={() => engineRef.current?.setCustomizeOpen(false)}
              className="p-1 rounded hover:bg-[#1e293b] text-[#94a3b8] hover:text-white cursor-pointer"
              aria-label="Close customize panel"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4 text-xs">
            {/* Name */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#94a3b8] mb-1">
                Name
              </label>
              <input
                type="text"
                maxLength={20}
                value={hud.appearance.name}
                onChange={(e) =>
                  engineRef.current?.setPlayerAppearance({
                    ...hud.appearance,
                    name: e.target.value,
                  })
                }
                className="w-full px-2.5 py-1.5 rounded bg-[#1a202c] border border-[#334155] text-[#f8fafc] text-xs focus:outline-none focus:border-[#3b82f6]"
              />
            </div>

            {/* Headgear Style */}
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#94a3b8] mb-1.5">
                Headgear
              </div>
              <div className="grid grid-cols-5 gap-1">
                {HAT_STYLES.map((h) => (
                  <button
                    key={h.id}
                    onClick={() =>
                      engineRef.current?.setPlayerAppearance({
                        ...hud.appearance,
                        hatStyle: h.id,
                      })
                    }
                    className={`py-1.5 rounded text-[10px] font-semibold border cursor-pointer transition-colors ${
                      hud.appearance.hatStyle === h.id
                        ? 'bg-[#2563eb] border-[#60a5fa] text-white'
                        : 'bg-[#1a202c] border-[#334155] text-[#cbd5e1] hover:bg-[#273142]'
                    }`}
                  >
                    {h.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Color Swatches */}
            {(
              [
                { label: 'Jacket', key: 'coatColor', list: COAT_SWATCHES },
                { label: 'Shirt', key: 'shirtColor', list: SHIRT_SWATCHES },
                { label: 'Pants', key: 'pantsColor', list: PANTS_SWATCHES },
                { label: 'Skin Tone', key: 'skinColor', list: SKIN_SWATCHES },
                { label: 'Hat Color', key: 'hatColor', list: HAT_SWATCHES },
              ] as { label: string; key: keyof PlayerAppearance; list: number[] }[]
            ).map((row) => (
              <div key={row.key}>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#94a3b8] mb-1.5">
                  {row.label}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {row.list.map((c) => {
                    const active = hud.appearance[row.key] === c;
                    return (
                      <button
                        key={c}
                        onClick={() =>
                          engineRef.current?.setPlayerAppearance({
                            ...hud.appearance,
                            [row.key]: c,
                          })
                        }
                        className={`w-6 h-6 rounded border-2 cursor-pointer transition-transform ${
                          active ? 'border-[#60a5fa] scale-110' : 'border-[#334155]'
                        }`}
                        style={{ backgroundColor: toHex(c) }}
                        aria-label={`${row.label} ${toHex(c)}`}
                      />
                    );
                  })}
                </div>
              </div>
            ))}

            {/* Toggles */}
            <div className="space-y-2 pt-1 border-t border-[#1e293b]">
              <button
                onClick={() =>
                  engineRef.current?.setPlayerAppearance({
                    ...hud.appearance,
                    hasMask: !hud.appearance.hasMask,
                  })
                }
                className={`w-full flex items-center justify-between px-3 py-2 rounded border text-xs font-semibold cursor-pointer ${
                  hud.appearance.hasMask
                    ? 'bg-[#1e3a8a]/50 border-[#3b82f6] text-[#eff6ff]'
                    : 'bg-[#1a202c] border-[#334155] text-[#cbd5e1]'
                }`}
              >
                <span>Face Mask</span>
                <span>{hud.appearance.hasMask ? 'ON' : 'OFF'}</span>
              </button>

              {hud.appearance.hasMask && (
                <div className="flex flex-wrap gap-1.5 pl-1">
                  {MASK_SWATCHES.map((c) => (
                    <button
                      key={c}
                      onClick={() =>
                        engineRef.current?.setPlayerAppearance({
                          ...hud.appearance,
                          maskColor: c,
                        })
                      }
                      className={`w-6 h-6 rounded border-2 cursor-pointer ${
                        hud.appearance.maskColor === c ? 'border-[#60a5fa] scale-110' : 'border-[#334155]'
                      }`}
                      style={{ backgroundColor: toHex(c) }}
                    />
                  ))}
                </div>
              )}

              <button
                onClick={() =>
                  engineRef.current?.setPlayerAppearance({
                    ...hud.appearance,
                    hasMustache: !hud.appearance.hasMustache,
                  })
                }
                className={`w-full flex items-center justify-between px-3 py-2 rounded border text-xs font-semibold cursor-pointer ${
                  hud.appearance.hasMustache
                    ? 'bg-[#1e3a8a]/50 border-[#3b82f6] text-[#eff6ff]'
                    : 'bg-[#1a202c] border-[#334155] text-[#cbd5e1]'
                }`}
              >
                <span>Mustache</span>
                <span>{hud.appearance.hasMustache ? 'ON' : 'OFF'}</span>
              </button>
            </div>
          </div>

          <div className="px-4 py-2.5 border-t border-[#1e293b] flex items-center justify-between gap-2">
            <button
              onClick={() =>
                engineRef.current?.setPlayerAppearance({ ...DEFAULT_PLAYER_APPEARANCE })
              }
              className="px-3 py-1.5 rounded text-xs font-semibold bg-[#1a202c] hover:bg-[#273142] border border-[#334155] text-[#cbd5e1] cursor-pointer"
            >
              Reset
            </button>
            <button
              onClick={() => engineRef.current?.setCustomizeOpen(false)}
              className="px-4 py-1.5 rounded text-xs font-bold bg-[#2563eb] hover:bg-[#3b82f6] text-white cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Start Overlay directly over live animated 3D Red Mesa City */}
      {!hud.started && !hud.customizeOpen && (
        <div className="absolute inset-0 z-40 start-scrim flex flex-col items-center justify-center text-center px-6">
          <h1 className="font-western-display text-5xl md:text-6xl font-bold tracking-tight text-[#f8fafc] drop-shadow-[0_4px_18px_rgba(0,0,0,0.8)]">
            Red Mesa City
          </h1>
          <p className="text-base md:text-lg text-[#cbd5e1] max-w-xl mt-3 drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)]">
            A vast modern 3D urban physics sandbox powered by Rapier3D. Drive real raycast-suspension cars, customize your character, and test Glock 19, M870, M4A1, and grapple cable.
          </p>

          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <button
              disabled={hud.loading}
              onClick={() => engineRef.current?.start()}
              className="px-9 py-3 rounded-md font-western-display text-lg font-bold tracking-wide bg-[#2563eb] hover:bg-[#3b82f6] disabled:opacity-60 text-white border border-[#60a5fa]/60 shadow-[0_8px_24px_rgba(0,0,0,0.55)] transition-colors cursor-pointer"
            >
              {hud.loading ? hud.loadingText || 'Loading…' : 'Enter Red Mesa'}
            </button>
            <button
              disabled={hud.loading}
              onClick={() => engineRef.current?.setCustomizeOpen(true)}
              className="flex items-center gap-2 px-6 py-3 rounded-md font-western-display text-base font-bold tracking-wide bg-[#0f1318]/90 hover:bg-[#1e293b] disabled:opacity-60 text-[#f1f5f9] border border-[#475569] shadow-[0_8px_24px_rgba(0,0,0,0.55)] transition-colors cursor-pointer"
            >
              <User className="w-4 h-4 text-[#60a5fa]" />
              <span>Customize</span>
            </button>
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-[#cbd5e1]/90 tracking-wide">
            <span>WASD Move / Drive</span>
            <span aria-hidden="true">·</span>
            <span>E Drive Car / ATV</span>
            <span aria-hidden="true">·</span>
            <span>Space Jump / Drift</span>
            <span aria-hidden="true">·</span>
            <span>C Customize</span>
            <span aria-hidden="true">·</span>
            <span>B Ragdoll</span>
            <span aria-hidden="true">·</span>
            <span>X Slow-Mo</span>
          </div>
        </div>
      )}
    </div>
  );
}
