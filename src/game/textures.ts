import * as THREE from 'three';

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface FrontierTextures {
  sandAlbedo: THREE.CanvasTexture;
  sandBump: THREE.CanvasTexture;
  woodAlbedo: THREE.CanvasTexture;
  woodDarkAlbedo: THREE.CanvasTexture;
  woodBump: THREE.CanvasTexture;
  crateAlbedo: THREE.CanvasTexture;
  barrelAlbedo: THREE.CanvasTexture;
  dynamiteAlbedo: THREE.CanvasTexture;
  signSaloon: THREE.CanvasTexture;
  signSheriff: THREE.CanvasTexture;
  signStore: THREE.CanvasTexture;
  signBank: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function configureTex(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  repeatX = 1,
  repeatY = 1,
  maxAnisotropy = 4,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

function createWoodCanvas(
  baseHex: string,
  grainHex: string,
  plankCount: number,
  seed: number,
): [HTMLCanvasElement, HTMLCanvasElement] {
  const rand = mulberry32(seed);
  const [c, ctx] = makeCanvas(256, 256);
  const [b, bctx] = makeCanvas(256, 256);

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);
  bctx.fillStyle = '#888';
  bctx.fillRect(0, 0, 256, 256);

  const plankH = 256 / plankCount;
  for (let i = 0; i < plankCount; i++) {
    const y0 = i * plankH;
    const toneShift = (rand() - 0.5) * 26;
    ctx.fillStyle = `rgba(${toneShift > 0 ? 255 : 0},${toneShift > 0 ? 235 : 0},${toneShift > 0 ? 200 : 0},${Math.abs(toneShift) / 255})`;
    ctx.fillRect(0, y0, 256, plankH);

    // Grain lines
    ctx.strokeStyle = grainHex;
    bctx.strokeStyle = '#626262';
    for (let g = 0; g < 18; g++) {
      const gy = y0 + rand() * plankH;
      ctx.globalAlpha = 0.08 + rand() * 0.16;
      ctx.lineWidth = 1 + rand() * 2;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.bezierCurveTo(85, gy + (rand() - 0.5) * 6, 170, gy + (rand() - 0.5) * 6, 256, gy);
      ctx.stroke();

      bctx.globalAlpha = 0.2;
      bctx.beginPath();
      bctx.moveTo(0, gy);
      bctx.lineTo(256, gy + (rand() - 0.5) * 3);
      bctx.stroke();
    }
    ctx.globalAlpha = 1;
    bctx.globalAlpha = 1;

    // Plank seam
    ctx.fillStyle = 'rgba(20,12,6,0.58)';
    ctx.fillRect(0, y0, 256, 2);
    bctx.fillStyle = '#1d1d1d';
    bctx.fillRect(0, y0, 256, 3);

    // Nails
    ctx.fillStyle = 'rgba(35,30,25,0.75)';
    for (const nx of [12, 244]) {
      ctx.beginPath();
      ctx.arc(nx, y0 + plankH * 0.35, 1.8, 0, Math.PI * 2);
      ctx.arc(nx, y0 + plankH * 0.72, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return [c, b];
}

function createSignCanvas(title: string, subtitle: string, bg: string, fg: string, border: string): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(512, 160);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 160);

  // Subtle brushed aluminum panel sheen
  const grad = ctx.createLinearGradient(0, 0, 0, 160);
  grad.addColorStop(0, 'rgba(255,255,255,0.08)');
  grad.addColorStop(1, 'rgba(0,0,0,0.18)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 160);

  // Modern clean border strip
  ctx.strokeStyle = border;
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, 496, 144);
  ctx.fillStyle = border;
  ctx.fillRect(8, 134, 496, 10);

  // Title
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 58px system-ui, -apple-system, sans-serif';
  ctx.fillText(title, 256, subtitle ? 66 : 80);

  if (subtitle) {
    ctx.font = '600 20px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = border;
    ctx.fillText(subtitle, 256, 112);
  }
  return c;
}

export function createFrontierTextures(maxAnisotropy: number): FrontierTextures {
  // Sand albedo & bump
  const rand = mulberry32(42);
  const [sandC, sandCtx] = makeCanvas(256, 256);
  const [sandB, sandBCtx] = makeCanvas(256, 256);
  sandCtx.fillStyle = '#c89b6e';
  sandCtx.fillRect(0, 0, 256, 256);
  sandBCtx.fillStyle = '#808080';
  sandBCtx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 4200; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const r = 0.8 + rand() * 3.5;
    const light = rand() > 0.5;
    sandCtx.fillStyle = light ? 'rgba(232,196,148,0.16)' : 'rgba(130,84,48,0.16)';
    sandCtx.beginPath();
    sandCtx.arc(x, y, r, 0, Math.PI * 2);
    sandCtx.fill();

    sandBCtx.fillStyle = light ? 'rgba(200,200,200,0.22)' : 'rgba(70,70,70,0.22)';
    sandBCtx.fillRect(x, y, r, r);
  }
  // Subtle wind ripples
  for (let y = 0; y < 256; y += 16) {
    sandCtx.strokeStyle = 'rgba(165,112,68,0.12)';
    sandCtx.lineWidth = 4;
    sandCtx.beginPath();
    sandCtx.moveTo(0, y);
    sandCtx.bezierCurveTo(85, y + 6, 170, y - 6, 256, y);
    sandCtx.stroke();
  }

  const [woodC, woodB] = createWoodCanvas('#9ea3a8', '#686e75', 5, 101);
  const [woodDarkC] = createWoodCanvas('#32373d', '#1c1f24', 5, 202);

  // Modern tactical shipping crate texture
  const [crateC, crateCtx] = makeCanvas(256, 256);
  crateCtx.fillStyle = '#5a636b';
  crateCtx.fillRect(0, 0, 256, 256);
  crateCtx.fillStyle = '#3e464d';
  for (let y = 40; y < 220; y += 44) crateCtx.fillRect(0, y, 256, 4);
  crateCtx.lineWidth = 20;
  crateCtx.strokeStyle = '#2d3339';
  crateCtx.strokeRect(10, 10, 236, 236);
  crateCtx.fillStyle = '#e0a938';
  crateCtx.fillRect(28, 114, 200, 24);
  crateCtx.fillStyle = '#1d2024';
  crateCtx.font = 'bold 16px system-ui, sans-serif';
  crateCtx.textAlign = 'center';
  crateCtx.textBaseline = 'middle';
  crateCtx.fillText('SUPPLY · FRAGILE', 128, 126);

  // Modern blue/steel 55-gallon industrial drum
  const [barrelC, barrelCtx] = makeCanvas(256, 256);
  barrelCtx.fillStyle = '#2e5178';
  barrelCtx.fillRect(0, 0, 256, 256);
  barrelCtx.fillStyle = '#1f3754';
  barrelCtx.fillRect(0, 62, 256, 12);
  barrelCtx.fillRect(0, 182, 256, 12);
  barrelCtx.fillStyle = '#4776a8';
  barrelCtx.fillRect(0, 118, 256, 20);

  // Red flammable fuel drum
  const [dynC, dynCtx] = makeCanvas(256, 256);
  dynCtx.fillStyle = '#b91f1f';
  dynCtx.fillRect(0, 0, 256, 256);
  dynCtx.fillStyle = '#201e1e';
  dynCtx.fillRect(0, 28, 256, 14);
  dynCtx.fillRect(0, 214, 256, 14);
  dynCtx.fillStyle = '#f5c542';
  dynCtx.fillRect(0, 108, 256, 40);
  dynCtx.fillStyle = '#1a1412';
  dynCtx.font = '800 26px system-ui, sans-serif';
  dynCtx.textAlign = 'center';
  dynCtx.textBaseline = 'middle';
  dynCtx.fillText('FUEL', 64, 128);
  dynCtx.fillText('FUEL', 192, 128);

  // Contact shadow disc
  const [shadC, shadCtx] = makeCanvas(128, 128);
  const grad = shadCtx.createRadialGradient(64, 64, 8, 64, 64, 60);
  grad.addColorStop(0, 'rgba(10,12,16,0.58)');
  grad.addColorStop(0.55, 'rgba(10,12,16,0.28)');
  grad.addColorStop(1, 'rgba(10,12,16,0)');
  shadCtx.fillStyle = grad;
  shadCtx.fillRect(0, 0, 128, 128);

  const sandAlbedo = configureTex(sandC, true, 36, 36, maxAnisotropy);
  const sandBump = configureTex(sandB, false, 36, 36, maxAnisotropy);
  const woodAlbedo = configureTex(woodC, true, 2, 2, maxAnisotropy);
  const woodDarkAlbedo = configureTex(woodDarkC, true, 2, 2, maxAnisotropy);
  const woodBump = configureTex(woodB, false, 2, 2, maxAnisotropy);
  const crateAlbedo = configureTex(crateC, true, 1, 1, maxAnisotropy);
  const barrelAlbedo = configureTex(barrelC, true, 1, 1, maxAnisotropy);
  const dynamiteAlbedo = configureTex(dynC, true, 1, 1, maxAnisotropy);
  const signSaloon = configureTex(
    createSignCanvas('MESA DINER', 'OPEN 24 HOURS · BURGERS & COFFEE', '#1e2630', '#f8fafc', '#f59e0b'),
    true,
    1,
    1,
    maxAnisotropy,
  );
  const signSheriff = configureTex(
    createSignCanvas('POLICE PD', 'PRECINCT 04 · EMERGENCY 911', '#10203a', '#f1f5f9', '#3b82f6'),
    true,
    1,
    1,
    maxAnisotropy,
  );
  const signStore = configureTex(
    createSignCanvas('24/7 MARKET', 'GROCERIES · ATM · TACTICAL GEAR', '#182b24', '#f1f5f9', '#22c55e'),
    true,
    1,
    1,
    maxAnisotropy,
  );
  const signBank = configureTex(
    createSignCanvas('METRO BANK', 'COMMERCIAL TRUST · FDIC', '#1c2026', '#f8fafc', '#eab308'),
    true,
    1,
    1,
    maxAnisotropy,
  );

  const contactShadow = new THREE.CanvasTexture(shadC);
  contactShadow.colorSpace = THREE.SRGBColorSpace;
  contactShadow.needsUpdate = true;

  const all = [
    sandAlbedo,
    sandBump,
    woodAlbedo,
    woodDarkAlbedo,
    woodBump,
    crateAlbedo,
    barrelAlbedo,
    dynamiteAlbedo,
    signSaloon,
    signSheriff,
    signStore,
    signBank,
    contactShadow,
  ];

  return {
    sandAlbedo,
    sandBump,
    woodAlbedo,
    woodDarkAlbedo,
    woodBump,
    crateAlbedo,
    barrelAlbedo,
    dynamiteAlbedo,
    signSaloon,
    signSheriff,
    signStore,
    signBank,
    contactShadow,
    dispose: () => {
      for (const t of all) t.dispose();
    },
  };
}
