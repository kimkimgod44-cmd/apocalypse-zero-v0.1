/* APOCALYPSE ZERO · versión jugable 0.1 (cliente Babylon.js)
   Partida local: sin cuentas ni multijugador todavía (pendientes). */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
  const CONFIG_KEY = 'apocalypse-zero:config';

  // ---------- configuración ----------
  function detectQuality() {
    const mem = navigator.deviceMemory || 4;
    const cores = navigator.hardwareConcurrency || 4;
    if (mem <= 3 || cores <= 4) return 'low';
    if (mem <= 4) return 'medium';
    return 'high';
  }
  const config = { quality: detectQuality(), sens: 1 };
  try { Object.assign(config, JSON.parse(localStorage.getItem(CONFIG_KEY) || '{}')); } catch (e) { /* sin almacenamiento */ }
  const saveConfig = () => { try { localStorage.setItem(CONFIG_KEY, JSON.stringify(config)); } catch (e) { /* ignorar */ } };

  // ---------- motor y escena ----------
  const canvas = $('scene');
  const engine = new BABYLON.Engine(canvas, config.quality !== 'low', { stencil: false, preserveDrawingBuffer: false, alpha: true, premultipliedAlpha: false }, true);
  engine.setHardwareScalingLevel({ low: 1.6, medium: 1.25, high: 1 }[config.quality] || 1.25);

  const scene = new BABYLON.Scene(engine);
  scene.clearColor = new BABYLON.Color4(0, 0, 0, 0);
  scene.fogMode = BABYLON.Scene.FOGMODE_EXP2;
  scene.fogDensity = config.quality === 'low' ? 0.02 : 0.012;
  scene.fogColor = new BABYLON.Color3(0.04, 0.04, 0.05);

  const hemi = new BABYLON.HemisphericLight('hemi', new BABYLON.Vector3(0, 1, 0), scene);
  hemi.intensity = 0.7;
  hemi.groundColor = new BABYLON.Color3(0.08, 0.08, 0.09);
  const sun = new BABYLON.DirectionalLight('sun', new BABYLON.Vector3(-0.5, -1, -0.35), scene);
  sun.position = new BABYLON.Vector3(60, 90, 40);
  sun.intensity = 0.9;
  // linterna que sigue al personaje (solo en calidad media y alta)
  const torch = new BABYLON.PointLight('torch', new BABYLON.Vector3(0, 2, 0), scene);
  torch.intensity = config.quality === 'low' ? 0 : 0.6;
  torch.range = 16;

  let shadows = null;
  if (config.quality !== 'low') {
    shadows = new BABYLON.ShadowGenerator(config.quality === 'high' ? 1024 : 512, sun);
    shadows.bias = 0.002;
  }
  const cast = (mesh) => {
    if (shadows) shadows.addShadowCaster(mesh);
    mesh.receiveShadows = true;
    return mesh;
  };

  function pbr(name, rgb, rough, metal) {
    const m = new BABYLON.PBRMaterial(name, scene);
    m.albedoColor = new BABYLON.Color3(rgb[0], rgb[1], rgb[2]);
    m.roughness = rough;
    m.metallic = metal || 0;
    return m;
  }
  const M = {
    ground: pbr('ground', [0.09, 0.09, 0.09], 0.98),
    road: pbr('road', [0.05, 0.05, 0.055], 0.9),
    concrete: pbr('concrete', [0.32, 0.31, 0.3], 0.85),
    brick: pbr('brick', [0.22, 0.16, 0.14], 0.9),
    car: pbr('car', [0.18, 0.14, 0.14], 0.5, 0.3),
    bark: pbr('bark', [0.14, 0.1, 0.07], 0.95),
    leaves: pbr('leaves', [0.07, 0.12, 0.07], 0.9),
    skin: pbr('skin', [0.55, 0.5, 0.45], 0.6),
    cloth: pbr('cloth', [0.16, 0.16, 0.18], 0.8),
    pants: pbr('pants', [0.1, 0.1, 0.12], 0.85),
    wood: pbr('wood', [0.35, 0.25, 0.15], 0.7),
    pickup: pbr('pickup', [0.8, 0.8, 0.8], 0.35, 0.2),
  };
  M.pickup.emissiveColor = new BABYLON.Color3(0.25, 0.25, 0.25);
  const RED = new BABYLON.Color3(0.5, 0, 0);
  const NONE = new BABYLON.Color3(0, 0, 0);

  // Generador determinista: el mapa es igual en todos los dispositivos.
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const rr = (a, b) => a + rnd() * (b - a);

  // ---------- colisiones (cajas alineadas a los ejes) ----------
  const colliders = [];
  function addCollider(x, z, w, d) {
    colliders.push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2 });
  }
  function blocked(x, z, r) {
    for (const b of colliders) {
      if (x > b.x0 - r && x < b.x1 + r && z > b.z0 - r && z < b.z1 + r) return true;
    }
    return false;
  }
  function pushOut(x, z, r) {
    for (const b of colliders) {
      const cx = clamp(x, b.x0, b.x1);
      const cz = clamp(z, b.z0, b.z1);
      const dx = x - cx, dz = z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2), k = (r - d) / d;
        x += dx * k; z += dz * k;
      } else {
        // el centro está dentro de la caja: sacarlo por el lado más cercano
        const opts = [[b.x0 - r - x, 0], [b.x1 + r - x, 0], [0, b.z0 - r - z], [0, b.z1 + r - z]];
        let best = opts[0];
        for (const o of opts) if (Math.abs(o[0]) + Math.abs(o[1]) < Math.abs(best[0]) + Math.abs(best[1])) best = o;
        x += best[0]; z += best[1];
      }
    }
    return [x, z];
  }

  // ---------- mundo: suelo, calles, edificios, árboles, restos de coches ----------
  const WORLD = 145;
  const BLOCK = 34;

  // ---------- texturas procedurales (solo visuales) ----------
  const groundTex = new BABYLON.DynamicTexture('groundTex', { width: 256, height: 256 }, scene, true);
  {
    const c = groundTex.getContext();
    c.fillStyle = '#2b2a26';
    c.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 900; i++) {
      c.fillStyle = Math.random() < 0.5 ? 'rgba(0,0,0,0.28)' : 'rgba(96,92,80,0.16)';
      c.fillRect(Math.random() * 256, Math.random() * 256, 2 + Math.random() * 4, 2 + Math.random() * 4);
    }
    groundTex.update();
  }
  groundTex.uScale = groundTex.vScale = (WORLD * 2) / 10;
  M.ground.albedoTexture = groundTex;
  M.ground.albedoColor = new BABYLON.Color3(1, 1, 1);

  // fachada: 2x2 ventanas por tile de 6 m; algunas iluminadas
  const facadeTex = new BABYLON.DynamicTexture('facadeTex', { width: 256, height: 256 }, scene, true);
  {
    const c = facadeTex.getContext();
    c.fillStyle = '#55524d';
    c.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 400; i++) {
      c.fillStyle = 'rgba(0,0,0,' + (Math.random() * 0.2).toFixed(3) + ')';
      c.fillRect(Math.random() * 256, Math.random() * 256, 3, 3);
    }
    for (let gy = 0; gy < 2; gy++) {
      for (let gx = 0; gx < 2; gx++) {
        const x = gx * 128 + 26, y = gy * 128 + 22;
        c.fillStyle = '#2a2d33';
        c.fillRect(x - 5, y - 5, 78, 72);
        c.fillStyle = Math.random() < 0.25 ? '#d9a84c' : '#0e1217';
        c.fillRect(x, y, 68, 62);
        c.fillStyle = '#777';
        c.fillRect(x - 7, y + 62, 82, 5);
      }
    }
    facadeTex.update();
  }
  const facadeMats = [];
  function facadeMat(tint) {
    const m = new BABYLON.PBRMaterial('facade' + facadeMats.length, scene);
    m.albedoTexture = facadeTex;
    m.albedoColor = new BABYLON.Color3(tint, tint, tint);
    m.roughness = 0.9;
    m.metallic = 0;
    facadeMats.push(m);
    return m;
  }

  // calles: las rayas blancas van en el sentido de la calle
  function roadTex(name, along) {
    const t = new BABYLON.DynamicTexture(name, { width: 128, height: 128 }, scene, true);
    const c = t.getContext();
    c.fillStyle = '#1e1f22';
    c.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 160; i++) {
      c.fillStyle = 'rgba(0,0,0,0.3)';
      c.fillRect(Math.random() * 128, Math.random() * 128, 2, 2);
    }
    c.fillStyle = '#6b6b66';
    const edge = (p) => { if (along) c.fillRect(p, 0, 3, 128); else c.fillRect(0, p, 128, 3); };
    edge(4);
    edge(121);
    c.fillStyle = '#c9c1a0';
    for (let p = 0; p < 128; p += 32) {
      if (along) c.fillRect(62, p + 4, 4, 18);
      else c.fillRect(p + 4, 62, 18, 4);
    }
    t.update();
    t.uScale = along ? 1 : (WORLD * 2) / 14;
    t.vScale = along ? (WORLD * 2) / 14 : 1;
    return t;
  }
  const roadMatX = new BABYLON.PBRMaterial('roadMatX', scene);
  roadMatX.albedoTexture = roadTex('roadTexX', true);
  roadMatX.albedoColor = new BABYLON.Color3(1, 1, 1);
  roadMatX.roughness = 0.9;
  const roadMatZ = new BABYLON.PBRMaterial('roadMatZ', scene);
  roadMatZ.albedoTexture = roadTex('roadTexZ', false);
  roadMatZ.albedoColor = new BABYLON.Color3(1, 1, 1);
  roadMatZ.roughness = 0.9;
  const ground = BABYLON.MeshBuilder.CreateGround('ground', { width: WORLD * 2, height: WORLD * 2 }, scene);
  ground.material = M.ground;
  ground.receiveShadows = true;

  // calles: centradas en 34·k + 17, anchura 14
  const onRoad = (v) => { const u = (((v - 17) % BLOCK) + BLOCK) % BLOCK; return Math.min(u, BLOCK - u) < 8; };
  for (let k = -5; k <= 4; k++) {
    const c = k * BLOCK + 17;
    const a = BABYLON.MeshBuilder.CreatePlane('roadX', { width: 14, height: WORLD * 2 }, scene);
    a.rotation.x = Math.PI / 2; a.position.set(c, 0.02, 0); a.material = roadMatX; a.receiveShadows = true;
    const b = BABYLON.MeshBuilder.CreatePlane('roadZ', { width: WORLD * 2, height: 14 }, scene);
    b.rotation.x = Math.PI / 2; b.position.set(0, 0.02, c); b.material = roadMatZ; b.receiveShadows = true;
  }

  // manzanas con edificios (la manzana central queda libre: plaza de aparición)
  for (let i = -3; i <= 3; i++) {
    for (let j = -3; j <= 3; j++) {
      if (i === 0 && j === 0) continue;
      if (rnd() < 0.22) continue; // solar vacío
      const w = rr(12, 19), d = rr(12, 19), h = rr(8, 26);
      const x = i * BLOCK + rr(-2, 2), z = j * BLOCK + rr(-2, 2);
      const fu = w / 6, fv = h / 6, du = d / 6;
      const faceUV = [
        new BABYLON.Vector4(0, 0, fu, fv), new BABYLON.Vector4(0, 0, fu, fv),
        new BABYLON.Vector4(0, 0, du, fv), new BABYLON.Vector4(0, 0, du, fv),
        new BABYLON.Vector4(0, 0, 1, 1), new BABYLON.Vector4(0, 0, 1, 1),
      ];
      const b = BABYLON.MeshBuilder.CreateBox('bld', { width: w, height: h, depth: d, faceUV }, scene);
      b.position.set(x, h / 2, z);
      b.material = facadeMat(0.7 + rnd() * 0.3);
      cast(b);
      addCollider(x, z, w, d);
    }
  }

  // restos de coches en las calles
  for (let n = 0; n < 8; n++) {
    const x = (Math.floor(rr(-5, 5)) * BLOCK) + 17, z = rr(-120, 120);
    const car = BABYLON.MeshBuilder.CreateBox('car', { width: 2.2, height: 1.5, depth: 4.4 }, scene);
    car.position.set(x, 0.75, z);
    car.rotation.y = rnd() < 0.5 ? 0 : Math.PI / 2;
    car.material = M.car;
    cast(car);
    addCollider(x, z, car.rotation.y ? 4.4 : 2.2, car.rotation.y ? 2.2 : 4.4);
  }

  // árboles y arbustos fuera de las calles
  for (let n = 0; n < 130; n++) {
    const x = rr(-140, 140), z = rr(-140, 140);
    if (onRoad(x) || onRoad(z) || Math.hypot(x, z) < 10 || blocked(x, z, 1.5)) continue;
    const trunk = BABYLON.MeshBuilder.CreateCylinder('trunk', { height: 4.5, diameter: 0.45, tessellation: 6 }, scene);
    trunk.position.set(x, 2.25, z); trunk.material = M.bark; cast(trunk);
    const crown = BABYLON.MeshBuilder.CreateSphere('crown', { diameter: rr(3, 4.5), segments: 6 }, scene);
    crown.position.set(x, 5, z); crown.scaling.y = 0.8; crown.material = M.leaves; cast(crown);
    addCollider(x, z, 0.5, 0.5);
  }

  const cityMeshes = scene.meshes.slice(); // todo lo construido hasta aquí es la ciudad

  // ---------- personajes (esqueleto simple con articulaciones) ----------
  function part(parent, name, w, h, d, mat, x, y, z) {
    const m = BABYLON.MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, scene);
    m.parent = parent; m.material = mat; m.position.set(x, y, z);
    return cast(m);
  }
  function buildHuman(name, mats) {
    const root = new BABYLON.TransformNode(name, scene);
    part(root, name + '-torso', 0.52, 0.72, 0.3, mats.cloth, 0, 1.2, 0);
    const head = BABYLON.MeshBuilder.CreateSphere(name + '-head', { diameter: 0.28, segments: 8 }, scene);
    head.parent = root; head.material = mats.skin; head.position.set(0, 1.7, 0); cast(head);
    const limb = (x, y, len, mat) => {
      const pivot = new BABYLON.TransformNode(name + '-pivot', scene);
      pivot.parent = root; pivot.position.set(x, y, 0);
      part(pivot, name + '-limb', 0.18, len, 0.18, mat, 0, -len / 2, 0);
      return pivot;
    };
    const h = {
      root,
      legL: limb(-0.13, 0.8, 0.8, mats.pants),
      legR: limb(0.13, 0.8, 0.8, mats.pants),
      armL: limb(-0.36, 1.5, 0.62, mats.arm || mats.cloth),
      armR: limb(0.36, 1.5, 0.62, mats.arm || mats.cloth),
    };
    return h;
  }
  function animateHuman(h, t, amp, armsUp) {
    h.legL.rotation.x = Math.sin(t) * amp;
    h.legR.rotation.x = -Math.sin(t) * amp;
    if (armsUp) {
      h.armL.rotation.x = -1.2; h.armR.rotation.x = -1.2;
    } else {
      h.armL.rotation.x = -Math.sin(t) * amp * 0.8;
      h.armR.rotation.x = Math.sin(t) * amp * 0.8;
    }
  }

  // ---------- objetos ----------
  const ITEMS = {
    bat: { name: 'Bate de béisbol', cat: 'Armas', w: 1.2, rarity: 'Común', dur: 100, equip: true, dmg: 34 },
    wrench: { name: 'Llave inglesa', cat: 'Herramientas', w: 0.9, rarity: 'Común', dur: 80, equip: true, dmg: 22 },
    water: { name: 'Agua embotellada', cat: 'Bebidas', w: 0.5, rarity: 'Común' },
    food: { name: 'Lata de comida', cat: 'Alimentos', w: 0.4, rarity: 'Común', heal: 5 },
    bandage: { name: 'Vendaje', cat: 'Medicamentos', w: 0.1, rarity: 'Poco común', heal: 25 },
    scrap: { name: 'Chatarra', cat: 'Materiales', w: 1.0, rarity: 'Común' },
    jacket: { name: 'Chaqueta de cuero', cat: 'Ropa', w: 1.5, rarity: 'Raro' },
  };
  const DROPS = ['water', 'food', 'bandage', 'wrench', 'scrap', 'jacket'];
  const MAX_W = 15, MAX_SLOTS = 16;
  let inventory = [{ id: 'bat', qty: 1, dur: 100 }, { id: 'water', qty: 1, dur: null }];
  let equipped = 'bat';
  const invWeight = () => inventory.reduce((s, it) => s + ITEMS[it.id].w * it.qty, 0);
  function addItem(id) {
    const def = ITEMS[id];
    if (invWeight() + def.w > MAX_W) return 'peso';
    const stack = !def.dur && inventory.find((s) => s.id === id);
    if (stack) { stack.qty++; return 'ok'; }
    if (inventory.length >= MAX_SLOTS) return 'espacio';
    inventory.push({ id, qty: 1, dur: def.dur || null });
    return 'ok';
  }
  function removeOne(stack) {
    if (--stack.qty <= 0) inventory.splice(inventory.indexOf(stack), 1);
  }

  const pickups = [];
  function spawnPickup(id) {
    let x, z, tries = 0;
    do { x = rr(-120, 120); z = rr(-120, 120); tries++; } while (blocked(x, z, 1) && tries < 30);
    const mesh = BABYLON.MeshBuilder.CreateBox('pickup', { size: 0.4 }, scene);
    mesh.position.set(x, 0.2, z);
    mesh.material = M.pickup;
    pickups.push({ id, x, z, mesh });
  }

  // ---------- jugador ----------
  const P = { x: 0, z: 12, y: 0, vy: 0, hp: 100, alive: true, grounded: true, crouch: false, scale: 1, t: 0, meleeCd: 0, swing: 0 };
  let yaw = 0, pitch = 0.1, jumpReq = false;
  const human = buildHuman('player', { cloth: M.cloth, pants: M.pants, skin: M.skin, arm: M.cloth });
  const batMesh = BABYLON.MeshBuilder.CreateCylinder('bat', { height: 0.8, diameter: 0.06, tessellation: 6 }, scene);
  batMesh.parent = human.armR; batMesh.position.set(0, -0.6, 0); batMesh.material = M.wood;

  // ---------- zombis ----------
  const zombies = [];
  // Tipos de zombi (esta versión: normal, rápido y resistente)
  const ZTYPES = {
    normal: { hp: 70, spd: 1.7, dmg: 10, scale: 1, color: [0.5, 0.64, 0.4] },
    rapido: { hp: 45, spd: 3.3, dmg: 8, scale: 0.92, color: [0.7, 0.5, 0.36] },
    resistente: { hp: 160, spd: 1.2, dmg: 18, scale: 1.18, color: [0.36, 0.5, 0.36] },
  };
  function pickZType() {
    const r = rnd();
    return r < 0.6 ? 'normal' : r < 0.85 ? 'rapido' : 'resistente';
  }
  const barMat = new BABYLON.StandardMaterial('zbarMat', scene);
  barMat.disableLighting = true;
  barMat.emissiveColor = new BABYLON.Color3(0.85, 0.85, 0.85);
  barMat.backFaceCulling = false;
  // detalles de los zombis: ropa variada, ojos brillantes y manchas de sangre
  const SHIRTS = [[0.22, 0.24, 0.3], [0.36, 0.1, 0.08], [0.25, 0.3, 0.2], [0.42, 0.38, 0.26], [0.12, 0.12, 0.13]];
  const PANTS = [[0.14, 0.16, 0.22], [0.24, 0.2, 0.14], [0.1, 0.1, 0.11]];
  const eyeMat = new BABYLON.StandardMaterial('zeye', scene);
  eyeMat.emissiveColor = new BABYLON.Color3(1, 0.55, 0.1);
  eyeMat.disableLighting = true;
  const bloodMat = pbr('zblood', [0.22, 0.02, 0.02], 0.4);
  function decorateZombie(h) {
    for (const sx of [-0.065, 0.065]) {
      const eye = BABYLON.MeshBuilder.CreateSphere('zeye', { diameter: 0.07, segments: 4 }, scene);
      eye.parent = h.root;
      eye.position.set(sx, 1.72, 0.14);
      eye.material = eyeMat;
    }
    part(h.root, 'zblood', 0.22, 0.3, 0.01, bloodMat, 0.06, 1.2, 0.155);
    part(h.root, 'zrip', 0.12, 0.08, 0.01, bloodMat, -0.1, 0.9, 0.155);
  }
  function makeZombie() {
    const type = pickZType();
    const def = ZTYPES[type];
    const mat = pbr('zombie-' + type, def.color, 0.7);
    const shirt = SHIRTS[(Math.random() * SHIRTS.length) | 0];
    const pants = PANTS[(Math.random() * PANTS.length) | 0];
    const h = buildHuman('zombie', {
      cloth: pbr('zshirt-' + zombies.length, shirt, 0.9),
      pants: pbr('zpants-' + zombies.length, pants, 0.9),
      skin: mat, arm: mat,
    });
    decorateZombie(h);
    h.root.scaling.setAll(def.scale);
    const bar = BABYLON.MeshBuilder.CreatePlane('zbar', { width: 0.9, height: 0.09 }, scene);
    bar.parent = h.root;
    bar.position.set(0, 2.05, 0);
    bar.billboardMode = BABYLON.Mesh.BILLBOARDMODE_ALL;
    bar.material = barMat;
    bar.setEnabled(false);
    h.armL.rotation.x = -1.2; h.armR.rotation.x = -1.2;
    const z = { type, def, h, mat, bar, x: 0, z: 0, hp: def.hp, state: 'wander', cool: 0, tx: 0, tz: 0, wt: 0, dead: false, respawn: 0, flash: 0, yaw: 0, anim: 0, home: { x: 0, z: 0 }, alertT: 0 };
    zombies.push(z);
    return z;
  }
  // Sonido: los zombis cercanos al ruido (golpes) se alertan durante unos segundos
  function alertZombies(x, z, radius) {
    for (const zo of zombies) {
      if (zo.dead) continue;
      if (Math.hypot(zo.x - x, zo.z - z) <= radius) { zo.state = 'chase'; zo.alertT = 6; }
    }
  }
  function reviveZombie(z) {
    let x, zz, tries = 0;
    do { x = rr(-130, 130); zz = rr(-130, 130); tries++; }
    while ((Math.hypot(x - P.x, zz - P.z) < 28 || blocked(x, zz, 1)) && tries < 40);
    z.x = x; z.z = zz; z.home = { x, z: zz }; z.tx = x; z.tz = zz; z.wt = 0;
    z.hp = z.def.hp; z.dead = false; z.state = 'wander'; z.cool = 0; z.flash = 0; z.alertT = 0;
    z.h.root.setEnabled(true);
  }
  function updateZombie(z, dt) {
    if (z.dead) {
      z.respawn -= dt;
      if (z.respawn <= 0) reviveZombie(z);
      return;
    }
    const dx = P.x - z.x, dz = P.z - z.z;
    const d = Math.hypot(dx, dz) || 0.001;
    if (z.alertT > 0) z.alertT -= dt;
    if (P.alive && d < 22) z.state = 'chase';
    else if (z.state === 'chase' && d > 34 && z.alertT <= 0) z.state = 'wander';

    let mx = 0, mz = 0, sp = 0;
    if (z.state === 'chase') {
      if (d > 1.3) { mx = dx / d; mz = dz / d; sp = z.def.spd; }
      else {
        z.cool -= dt;
        if (z.cool <= 0 && P.alive) { z.cool = 1.2; hurtPlayer(z.def.dmg, z.x, z.z); }
      }
    } else {
      z.wt -= dt;
      if (z.wt <= 0) {
        z.wt = 2 + rnd() * 3;
        const a = rnd() * Math.PI * 2;
        z.tx = z.home.x + Math.sin(a) * 6; z.tz = z.home.z + Math.cos(a) * 6;
      }
      const wx = z.tx - z.x, wz = z.tz - z.z, wd = Math.hypot(wx, wz);
      if (wd > 0.5) { mx = wx / wd; mz = wz / wd; sp = 0.6; }
    }
    if (sp > 0) {
      const p = pushOut(z.x + mx * sp * dt, z.z + mz * sp * dt, 0.45);
      z.x = clamp(p[0], -WORLD, WORLD); z.z = clamp(p[1], -WORLD, WORLD);
      z.yaw = Math.atan2(mx, mz);
      z.anim += dt * sp * 2;
    }
    z.mat.emissiveColor = z.flash > 0 ? RED : NONE;
    z.flash = Math.max(0, z.flash - dt);
    z.h.root.position.set(z.x, 0, z.z);
    z.h.root.rotation.y = z.yaw;
    z.bar.scaling.x = Math.max(0.01, z.hp / z.def.hp);
    z.bar.setEnabled(z.state === 'chase' || z.flash > 0);
    animateHuman(z.h, z.anim, sp > 0 ? 0.6 : 0, true);
  }
  function killZombie(z) {
    z.dead = true; z.respawn = 20;
    z.h.root.setEnabled(false);
    kills++; score += 100;
    toast('Zombi eliminado');
  }

  // ---------- autos conducibles ----------
  const cars = [];
  let driving = null; // auto en el que vas (null = a pie)
  const tireMat = pbr('tire', [0.04, 0.04, 0.04], 0.9);
  const glassMat = pbr('glass', [0.05, 0.07, 0.09], 0.15, 0.6);
  const CAR_COLORS = [[0.12, 0.12, 0.14], [0.32, 0.32, 0.34], [0.3, 0.06, 0.06], [0.5, 0.5, 0.53]];
  function makeCar(x, z, yaw, colorIdx) {
    const root = new BABYLON.TransformNode('car', scene);
    const mat = pbr('car-body-' + cars.length, CAR_COLORS[colorIdx % CAR_COLORS.length], 0.45, 0.4);
    part(root, 'car-body', 2.0, 0.8, 4.2, mat, 0, 0.7, 0);
    part(root, 'car-cabin', 1.8, 0.7, 2.2, glassMat, 0, 1.4, -0.2);
    for (const [wx, wz] of [[-1, -1.4], [1, -1.4], [-1, 1.4], [1, 1.4]]) {
      const w = BABYLON.MeshBuilder.CreateCylinder('wheel', { height: 0.4, diameter: 0.8, tessellation: 10 }, scene);
      w.rotation.z = Math.PI / 2;
      w.parent = root;
      w.position.set(wx, 0.4, wz);
      w.material = tireMat;
      cast(w);
    }
    root.position.set(x, 0, z);
    root.rotation.y = yaw;
    const car = { root, x, z, yaw, speed: 0 };
    cars.push(car);
    return car;
  }
  function enterCar(car) {
    driving = car;
    car.speed = 0;
  }
  function exitCar() {
    const c = driving;
    if (!c) return;
    // baja por el lado derecho del auto, si hay sitio
    const p = pushOut(c.x + Math.cos(c.yaw) * 2.2, c.z - Math.sin(c.yaw) * 2.2, 0.4);
    P.x = clamp(p[0], -WORLD, WORLD);
    P.z = clamp(p[1], -WORLD, WORLD);
    P.y = 0; P.vy = 0; P.grounded = true;
    yaw = c.yaw;
    driving = null;
  }
  function updateDriving(dt) {
    const c = driving;
    jumpReq = false; // no hay saltos dentro del auto
    const throttle = clamp((keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) + joy.y, -1, 1);
    const steer = clamp((keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + joy.x, -1, 1);
    if (throttle > 0.05) c.speed = Math.min(16, c.speed + 14 * throttle * dt);
    else if (throttle < -0.05) c.speed = Math.max(-6, c.speed + 10 * throttle * dt);
    else c.speed *= Math.max(0, 1 - 2.5 * dt); // rozamiento
    if (Math.abs(c.speed) > 0.05) c.yaw += steer * (c.speed / 16) * 1.8 * dt * Math.sign(c.speed);
    const nx = c.x + Math.sin(c.yaw) * c.speed * dt;
    const nz = c.z + Math.cos(c.yaw) * c.speed * dt;
    const p = pushOut(nx, nz, 1.3);
    if (Math.hypot(p[0] - nx, p[1] - nz) > 0.01) c.speed *= 0.3; // choque contra edificio o coche
    c.x = clamp(p[0], -WORLD, WORLD);
    c.z = clamp(p[1], -WORLD, WORLD);
    c.root.position.set(c.x, 0, c.z);
    c.root.rotation.y = c.yaw;
    // el jugador viaja dentro del auto
    P.x = c.x; P.z = c.z; P.y = 0; P.vy = 0; P.grounded = true;
    yaw = c.yaw;
    // atropellar zombis a velocidad
    if (Math.abs(c.speed) > 4) {
      const now = performance.now();
      for (const z of zombies) {
        if (z.dead || now - (z.carHitAt || 0) < 500) continue;
        if (Math.hypot(z.x - c.x, z.z - c.z) < 2.2) {
          z.carHitAt = now;
          z.hp -= 60;
          z.flash = 0.2;
          z.state = 'chase';
          if (z.hp <= 0) killZombie(z);
        }
      }
    }
  }

  // ---------- acciones ----------
  let state = 'menu';
  let camMode = 'third';
  let invReturn = 'menu';
  let hurtFlash = 0;
  let runActive = false, runT0 = 0;
  let kills = 0, score = 0;
  const joy = { x: 0, y: 0 };
  const input = { run: false };
  const keys = {};

  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => el.classList.remove('show'), 1600);
  }
  let dirTimer = 0;
  function showDir(rel) {
    const el = $('dmgDir');
    el.style.transform = 'rotate(' + (rel * 180) / Math.PI + 'deg)';
    el.classList.add('show');
    clearTimeout(dirTimer);
    dirTimer = setTimeout(() => el.classList.remove('show'), 1200);
  }
  function hurtPlayer(n, fromX, fromZ) {
    if (!P.alive) return;
    P.hp = Math.max(0, P.hp - n);
    hurtFlash = 1;
    if (fromX !== undefined) showDir(Math.atan2(fromX - P.x, fromZ - P.z) - yaw);
    if (P.hp <= 0) { P.alive = false; endRun('death'); setState('dead'); }
  }
  function equippedDef() { return inventory.find((s) => s.id === equipped); }

  function attack() {
    if (P.meleeCd > 0 || !P.alive) return;
    P.meleeCd = 0.55;
    P.swing = 0.25;
    alertZombies(P.x, P.z, 25);
    const stack = equippedDef();
    const dmg = stack ? ITEMS[stack.id].dmg : 8;
    if (stack && stack.dur !== null) {
      stack.dur--;
      if (stack.dur <= 0) {
        inventory.splice(inventory.indexOf(stack), 1);
        equipped = null;
        toast('El arma se ha roto');
      }
    }
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    let hit = false;
    for (const z of zombies) {
      if (z.dead) continue;
      const dx = z.x - P.x, dz = z.z - P.z;
      const d = Math.hypot(dx, dz);
      if (d > 2.4 || d < 0.001) continue;
      if ((dx * fx + dz * fz) / d < 0.5) continue; // dentro de un cono de 120°
      hit = true;
      z.hp -= dmg;
      z.flash = 0.15;
      z.state = 'chase';
      if (z.hp <= 0) killZombie(z);
    }
    if (!hit) toast('Golpe al aire');
  }

  function interact() {
    if (driving) { exitCar(); toast('Bajaste del auto'); return; }
    let nearCar = null, nd = 3.5;
    for (const c of cars) {
      const d = Math.hypot(c.x - P.x, c.z - P.z);
      if (d < nd) { nd = d; nearCar = c; }
    }
    if (nearCar) { enterCar(nearCar); toast('Conduces. INTERACTUAR para bajar.'); return; }
    let best = null, bd = 2.5;
    for (const p of pickups) {
      const d = Math.hypot(p.x - P.x, p.z - P.z);
      if (d < bd) { bd = d; best = p; }
    }
    if (!best) { toast('Nada cerca'); return; }
    const res = addItem(best.id);
    if (res !== 'ok') { toast(res === 'peso' ? 'Demasiado peso' : 'Inventario lleno'); return; }
    best.mesh.dispose();
    pickups.splice(pickups.indexOf(best), 1);
    toast('Recogido: ' + ITEMS[best.id].name);
  }

  function useStack(stack) {
    const def = ITEMS[stack.id];
    if (!def.heal) return;
    P.hp = Math.min(100, P.hp + def.heal);
    removeOne(stack);
    toast('+' + def.heal + ' salud');
    renderInventory();
  }
  function equipStack(stack) {
    equipped = stack.id;
    toast('Equipado: ' + ITEMS[stack.id].name);
    renderInventory();
  }

  function toggleCam() {
    camMode = camMode === 'third' ? 'first' : 'third';
    $('btnCam').textContent = camMode === 'third' ? 'CÁMARA 3ª' : 'CÁMARA 1ª';
    syncPlayerVisible();
  }
  function act(a) {
    if (a === 'pause') { if (state === 'play') setState('pause'); else if (state === 'pause') setState('play'); return; }
    if (a === 'inventory') { if (state === 'play') openInventory('play'); else if (state === 'inv') setState(invReturn); return; }
    if (state !== 'play') return;
    if (a === 'jump') jumpReq = true;
    else if (a === 'crouch') P.crouch = !P.crouch;
    else if (a === 'attack') attack();
    else if (a === 'interact') interact();
    else if (a === 'camera') toggleCam();
  }

  // ---------- estado y pantallas ----------
  const OVERLAYS = { menu: 'menu', config: 'config', pause: 'pause', inv: 'inventory', dead: 'dead' };
  function inRun() { return state === 'play' || state === 'pause' || state === 'inv' || state === 'dead'; }
  function syncPlayerVisible() {
    const lobby = state === 'menu' || state === 'config';
    human.root.setEnabled(lobby || (inRun() && camMode === 'third' && !driving));
  }
  function setLobby(on) {
    document.body.classList.toggle('lobby', on);
    cityMeshes.forEach((m) => m.setEnabled(!on));
    cars.forEach((c) => c.root.setEnabled(!on));
    pickups.forEach((p) => p.mesh.setEnabled(!on));
    zombies.forEach((z) => z.h.root.setEnabled(!on && !z.dead));
    torch.intensity = on || config.quality === 'low' ? 0 : 0.6;
  }
  function setState(s) {
    if (s === 'menu') endRun('quit');
    state = s;
    for (const id of Object.values(OVERLAYS)) $(id).classList.toggle('open', OVERLAYS[s] === id);
    $('hud').classList.toggle('open', inRun());
    joy.x = 0; joy.y = 0; input.run = false;
    for (const k in keys) keys[k] = false;
    if (s === 'inv') renderInventory();
    setLobby(s === 'menu' || s === 'config');
    syncPlayerVisible();
  }
  function openInventory(from) { invReturn = from; setState('inv'); }

  function startRun() {
    P.x = 0; P.z = 12; P.y = 0; P.vy = 0; P.hp = 100; P.alive = true; P.crouch = false; P.scale = 1;
    yaw = 0; pitch = 0.1; kills = 0; score = 0;
    for (const p of pickups) p.mesh.dispose();
    pickups.length = 0;
    for (let n = 0; n < 8; n++) spawnPickup(DROPS[n % DROPS.length]);
    for (const z of zombies) reviveZombie(z);
    driving = null;
    runActive = true;
    runT0 = performance.now();
    setState('play');
    toast('Sobrevive. Hay zombis cerca.');
  }

  function renderInventory() {
    $('invStats').textContent = 'Peso ' + invWeight().toFixed(1) + ' / ' + MAX_W + ' kg · Espacios ' + inventory.length + ' / ' + MAX_SLOTS;
    const list = $('invList');
    list.textContent = '';
    if (!inventory.length) {
      const p = document.createElement('p'); p.className = 'muted'; p.textContent = 'Inventario vacío.';
      list.appendChild(p);
      return;
    }
    const cats = [...new Set(inventory.map((s) => ITEMS[s.id].cat))];
    for (const cat of cats) {
      const h = document.createElement('h3'); h.textContent = cat; list.appendChild(h);
      for (const s of inventory) {
        const def = ITEMS[s.id];
        if (def.cat !== cat) continue;
        const row = document.createElement('div'); row.className = 'row';
        const info = document.createElement('div'); info.className = 'info';
        const name = document.createElement('b'); name.textContent = def.name + (s.qty > 1 ? ' ×' + s.qty : '');
        const meta = document.createElement('span');
        meta.textContent = def.rarity + ' · ' + def.w.toFixed(1) + ' kg' + (s.dur !== null ? ' · Durabilidad ' + s.dur : '') + (equipped === s.id ? ' · Equipado' : '');
        info.appendChild(name); info.appendChild(meta);
        row.appendChild(info);
        if (def.equip) {
          const b = document.createElement('button');
          b.textContent = equipped === s.id ? 'EQUIPADO' : 'EQUIPAR';
          b.disabled = equipped === s.id;
          b.addEventListener('click', () => equipStack(s));
          row.appendChild(b);
        }
        if (def.heal) {
          const b = document.createElement('button');
          b.textContent = 'USAR';
          b.disabled = state !== 'inv' || invReturn !== 'play';
          b.addEventListener('click', () => useStack(s));
          row.appendChild(b);
        }
        list.appendChild(row);
      }
    }
  }

  // ---------- entrada: joystick, mirar, botones, teclado ----------
  function bindStick(zone, knob) {
    const R = 55;
    let id = null, cx = 0, cy = 0;
    const move = (e) => {
      let dx = e.clientX - cx, dy = e.clientY - cy;
      const d = Math.hypot(dx, dy);
      if (d > R) { dx *= R / d; dy *= R / d; }
      knob.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
      joy.x = dx / R;
      joy.y = -dy / R;
    };
    zone.addEventListener('pointerdown', (e) => {
      if (id !== null) return;
      id = e.pointerId;
      zone.setPointerCapture(id);
      const r = zone.getBoundingClientRect();
      cx = r.left + r.width / 2; cy = r.top + r.height / 2;
      move(e);
    });
    zone.addEventListener('pointermove', (e) => { if (e.pointerId === id) move(e); });
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null; joy.x = 0; joy.y = 0;
      knob.style.transform = 'translate(0px,0px)';
    };
    zone.addEventListener('pointerup', end);
    zone.addEventListener('pointercancel', end);
  }
  bindStick($('stick'), $('knob'));

  let lookId = null, lastX = 0, lastY = 0;
  const lookZone = $('lookZone');
  lookZone.addEventListener('pointerdown', (e) => {
    if (lookId !== null) return;
    lookId = e.pointerId;
    lastX = e.clientX; lastY = e.clientY;
    lookZone.setPointerCapture(lookId);
  });
  lookZone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== lookId) return;
    const k = 0.0035 * config.sens;
    yaw += (e.clientX - lastX) * k;
    pitch = clamp(pitch - (e.clientY - lastY) * k, -1.1, 1.1);
    lastX = e.clientX; lastY = e.clientY;
  });
  const endLook = (e) => { if (e.pointerId === lookId) lookId = null; };
  lookZone.addEventListener('pointerup', endLook);
  lookZone.addEventListener('pointercancel', endLook);

  document.querySelectorAll('[data-hold]').forEach((b) => {
    const key = b.dataset.hold;
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      input[key] = true; b.classList.add('on');
      b.setPointerCapture(e.pointerId);
    });
    const up = () => { input[key] = false; b.classList.remove('on'); };
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('lostpointercapture', up);
  });
  document.querySelectorAll('[data-act]').forEach((b) => {
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      act(b.dataset.act);
    });
  });
  document.querySelectorAll('[data-go]').forEach((b) => {
    b.addEventListener('click', () => setState(b.dataset.go));
  });
  document.querySelectorAll('[data-start]').forEach((b) => {
    b.addEventListener('click', () => startRun());
  });
  document.querySelectorAll('[data-inv-menu]').forEach((b) => {
    b.addEventListener('click', () => openInventory('menu'));
  });
  document.querySelectorAll('[data-close-inv]').forEach((b) => {
    b.addEventListener('click', () => setState(invReturn));
  });

  window.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
    keys[e.code] = true;
    if (e.repeat) return;
    switch (e.code) {
      case 'Space': e.preventDefault(); act('jump'); break;
      case 'KeyC': act('crouch'); break;
      case 'KeyF': act('attack'); break;
      case 'KeyE': act('interact'); break;
      case 'Tab': e.preventDefault(); act('camera'); break;
      case 'KeyI': act('inventory'); break;
      case 'Escape': act('pause'); break;
      default: break;
    }
  });
  window.addEventListener('keyup', (e) => { keys[e.code] = false; });
  window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; joy.x = 0; joy.y = 0; input.run = false; });

  // ---------- INICIAR: carga 0→100 %, después bienvenida / registro / acceso ----------
  // Las cuentas son las mismas de CLONE XIT (servidor zombi-servidor, base de datos Neon).
  const API = 'https://zombi-servidor.onrender.com';
  const SESSION_KEY = 'apocalypse-zero:session';
  let session = null;
  try { session = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch (e) { session = null; }
  function saveSession(s) {
    session = s;
    try { localStorage.setItem(SESSION_KEY, JSON.stringify(s)); } catch (e) { /* ignorar */ }
  }
  function setProfileName(name) {
    const b = document.querySelector('.profile b');
    const a = document.querySelector('.profile .avatar');
    if (b) b.textContent = name;
    if (a) a.textContent = name.charAt(0).toUpperCase();
  }
  function updateProfile() {
    const s = document.querySelector('.profile span');
    if (!s) return;
    s.textContent = session && session.stats
      ? session.stats.kills + ' bajas · ' + session.stats.games + ' partidas'
      : 'Sin cuenta · sesión local';
  }
  if (session && session.name) setProfileName(session.name);
  updateProfile();

  // Estadísticas de partidas pendientes de enviar. Se usa /api/sync, que SUMA a la cuenta
  // existente sin tocar el progreso guardado de CLONE XIT (/api/save reemplaza ese bloque).
  const PENDING_KEY = 'apocalypse-zero:pending';
  let pendingStats = [];
  try { pendingStats = JSON.parse(localStorage.getItem(PENDING_KEY) || '[]'); } catch (e) { pendingStats = []; }
  function savePending() {
    try { localStorage.setItem(PENDING_KEY, JSON.stringify(pendingStats)); } catch (e) { /* ignorar */ }
  }
  async function flushStats() {
    if (!session || !session.token || !pendingStats.length) return;
    const d = pendingStats.reduce((a, s) => ({
      kills: a.kills + s.kills, pts: a.pts + s.pts, games: a.games + s.games,
      deaths: a.deaths + s.deaths, play: a.play + s.play,
    }), { kills: 0, pts: 0, games: 0, deaths: 0, play: 0 });
    try {
      const r = await api('/api/sync', { token: session.token, d });
      pendingStats = [];
      savePending();
      if (r && r.user) {
        session.stats = { kills: r.user.kills, games: r.user.games };
        saveSession(session);
        updateProfile();
      }
    } catch (e) {
      // se conserva para reintentarlo en la siguiente partida
    }
  }
  function endRun(reason) {
    if (!runActive) return;
    runActive = false;
    pendingStats.push({
      kills, pts: score, games: 1,
      deaths: reason === 'death' ? 1 : 0,
      play: Math.round((performance.now() - runT0) / 1000),
    });
    savePending();
    flushStats();
  }

  function showFlow(id) {
    mapOpen = id === 'mapa';
    document.querySelectorAll('.flow').forEach((el) => el.classList.toggle('open', el.id === id));
  }
  async function api(path, body) {
    const r = await fetch(API + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    let data = {};
    try { data = await r.json(); } catch (e) { /* respuesta vacía */ }
    if (!r.ok) throw new Error(data.err || 'No se pudo completar la acción.');
    return data;
  }

  function startLoading() {
    showFlow('loading');
    const fill = $('lbFill'), pct = $('lbPct');
    const t0 = performance.now();
    let done = false, online = false, cur = 0;
    // el servidor gratuito de Render puede tardar en despertar: la carga espera hasta 12 s
    fetch(API + '/api/ping')
      .then((r) => { online = r.ok; })
      .catch(() => { online = false; })
      .finally(() => { done = true; });
    setTimeout(() => { done = true; }, 12000);
    const set = (v) => { fill.style.width = v + '%'; pct.textContent = Math.round(v) + '%'; };
    const timer = setInterval(() => {
      if (!done) cur = Math.min(95, Math.max(cur + 0.8, ((performance.now() - t0) / 3000) * 95));
      else cur = Math.min(100, cur + 4);
      set(cur);
      if (cur >= 100) {
        clearInterval(timer);
        setTimeout(() => afterLoading(online), 300);
      }
    }, 40);
  }
  function afterLoading(online) {
    flushStats();
    if (session && session.token) { showFlow(''); return; }
    showFlow('auth-welcome');
    if (!online) $('wMsg').textContent = 'Sin conexión con el servidor de cuentas. Puedes intentarlo más tarde.';
  }

  function enterGame(d) {
    saveSession({ token: d.token, name: d.user.n, uid: d.user.uid, stats: { kills: d.user.kills, games: d.user.games } });
    setProfileName(d.user.n);
    updateProfile();
    showFlow('');
    setState('menu');
  }
  async function doRegister() {
    const name = $('rName').value.trim();
    const email = $('rEmail').value.trim().toLowerCase();
    const pw = $('rPw').value;
    const pw2 = $('rPw2').value;
    if (!name || !email || !pw) { $('rMsg').textContent = 'Rellena todos los campos.'; return; }
    if (pw !== pw2) { $('rMsg').textContent = 'Las contraseñas no coinciden.'; return; }
    $('rMsg').textContent = 'Creando cuenta...';
    try {
      enterGame(await api('/api/register', { name, email, pw }));
    } catch (e) {
      $('rMsg').textContent = e.message;
    }
  }
  async function doLogin() {
    const email = $('lEmail').value.trim().toLowerCase();
    const pw = $('lPw').value;
    if (!email || !pw) { $('lMsg').textContent = 'Escribe tu correo y contraseña.'; return; }
    $('lMsg').textContent = 'Entrando...';
    try {
      enterGame(await api('/api/login', { name: email, pw }));
    } catch (e) {
      $('lMsg').textContent = e.message;
    }
  }

  document.querySelectorAll('[data-flow-go]').forEach((b) => {
    b.addEventListener('click', () => showFlow(b.dataset.flowGo));
  });
  document.querySelector('[data-flow-start]').addEventListener('click', () => {
    if (session && session.token) startRun(); else showFlow('auth-welcome');
  });
  $('rSubmit').addEventListener('click', doRegister);
  $('lSubmit').addEventListener('click', doLogin);
  $('lForgot').addEventListener('click', () => { $('lMsg').textContent = 'Recuperación de contraseña: pendiente.'; });

  // ---------- CLASIFICACIÓN: datos reales del servidor de cuentas (/api/top) ----------
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  let rankField = 'kills';
  async function loadRank() {
    const list = $('rankList');
    list.textContent = 'Cargando clasificación...';
    try {
      const r = await fetch(API + '/api/top?f=' + rankField);
      let data = {};
      try { data = await r.json(); } catch (e) { /* respuesta vacía */ }
      if (!r.ok) throw new Error(data.err || 'No se pudo cargar.');
      list.textContent = '';
      if (!data.list || !data.list.length) { list.textContent = 'Aún no hay jugadores en la clasificación.'; return; }
      const me = session && session.name ? session.name.toLowerCase() : null;
      data.list.forEach((p, i) => {
        const row = el('div', 'rk-row' + (me && p.n.toLowerCase() === me ? ' me' : ''));
        const name = el('div', 'rk-name');
        name.appendChild(el('b', null, p.n));
        name.appendChild(el('span', null, 'ID ' + p.uid));
        row.append(
          el('div', 'rk-pos', String(i + 1)),
          el('div', 'rk-av', p.n.charAt(0).toUpperCase()),
          name,
          el('div', 'rk-val', String(p[rankField] || 0)),
        );
        list.appendChild(row);
      });
    } catch (e) {
      list.textContent = 'Sin conexión con el servidor de cuentas. Inténtalo de nuevo.';
    }
  }
  document.querySelectorAll('[data-rank]').forEach((b) => {
    b.addEventListener('click', () => { showFlow('ranking'); loadRank(); });
  });
  document.querySelectorAll('[data-rank-field]').forEach((b) => {
    b.addEventListener('click', () => {
      rankField = b.dataset.rankField;
      document.querySelectorAll('[data-rank-field]').forEach((x) => x.classList.toggle('on', x === b));
      loadRank();
    });
  });
  document.querySelectorAll('[data-flow-close]').forEach((b) => {
    b.addEventListener('click', () => showFlow(''));
  });

  // ---------- PERFIL, AMIGOS, MAPA, y pantallas pendientes ----------
  let mapOpen = false;
  const ID_DIGITS = (v) => String(v || '').replace(/\D/g, '');
  const kv = (label, value) => {
    const row = el('div', 'kv');
    row.append(el('span', null, label), el('b', null, String(value)));
    return row;
  };
  const needLogin = (msgId) => {
    $(msgId).textContent = session && session.token ? '' : 'Inicia sesión para usar esta función.';
    return !(session && session.token);
  };

  // PERFIL
  async function showProfile(uid) {
    if (needLogin('pfMsg')) return;
    const body = $('pfBody');
    if (!uid) { body.textContent = ''; $('pfMsg').textContent = 'Vuelve a iniciar sesión para ver tu ID.'; return; }
    $('pfMsg').textContent = 'Cargando...';
    try {
      const d = await api('/api/player', { token: session.token, uid });
      const p = d.player;
      body.textContent = '';
      body.append(
        kv('Jugador', p.n), kv('ID', p.uid), kv('Clan', p.clan || '—'),
        kv('Bajas', p.kills), kv('Puntos', p.pts), kv('Partidas', p.games),
        kv('Muertes', p.deaths || 0), kv('Mejor ronda', p.best),
        kv('Precisión', p.shots ? Math.round((p.hits / p.shots) * 100) + '%' : '—'),
      );
      $('pfMsg').textContent = d.rel === 'self' ? '' : 'Relación: ' + ({
        friends: 'amigos', sent: 'solicitud enviada', received: 'te envió una solicitud', none: 'sin relación',
      }[d.rel] || d.rel);
    } catch (e) {
      $('pfMsg').textContent = e.message;
    }
  }
  $('pfSearch').addEventListener('click', () => showProfile(ID_DIGITS($('pfId').value)));
  document.querySelectorAll('[data-open-profile]').forEach((b) => {
    b.addEventListener('click', () => {
      showFlow('perfil');
      showProfile(session && session.uid);
    });
  });

  // AMIGOS (solicitudes reales en el servidor de cuentas)
  function personRow(p, actions) {
    const row = el('div', 'rk-row');
    const name = el('div', 'rk-name');
    name.appendChild(el('b', null, p.n));
    name.appendChild(el('span', null, 'ID ' + p.uid));
    const box = el('div');
    actions.forEach(([label, fn]) => {
      const b = el('button', 'sc-act', label);
      b.addEventListener('click', fn);
      box.appendChild(b);
    });
    row.append(el('div', 'rk-av', p.n.charAt(0).toUpperCase()), name, box);
    row.style.gridTemplateColumns = '38px 1fr auto';
    return row;
  }
  async function loadFriends() {
    if (needLogin('amMsg')) return;
    try {
      const d = await api('/api/friends', { token: session.token });
      const fill = (id, list, actions, empty) => {
        const box = $(id);
        box.textContent = '';
        if (!list.length) { box.appendChild(el('p', 'rk-note', empty)); return; }
        list.forEach((p) => box.appendChild(personRow(p, actions(p))));
      };
      const respond = async (p, accept) => {
        try { await api('/api/friend/respond', { token: session.token, uid: p.uid, accept }); } catch (e) { $('amMsg').textContent = e.message; }
        loadFriends();
      };
      const remove = async (p) => {
        try { await api('/api/friend/remove', { token: session.token, uid: p.uid }); } catch (e) { $('amMsg').textContent = e.message; }
        loadFriends();
      };
      fill('amIn', d.incoming, (p) => [['ACEPTAR', () => respond(p, true)], ['RECHAZAR', () => respond(p, false)]], 'Ninguna.');
      fill('amOut', d.outgoing, (p) => [['CANCELAR', () => remove(p)]], 'Ninguna.');
      fill('amList', d.friends, (p) => [['ELIMINAR', () => remove(p)]], 'Aún no tienes amigos agregados.');
      $('amMsg').textContent = '';
    } catch (e) {
      $('amMsg').textContent = e.message;
    }
  }
  $('amAdd').addEventListener('click', async () => {
    if (needLogin('amMsg')) return;
    const uid = ID_DIGITS($('amId').value);
    if (!uid) { $('amMsg').textContent = 'Escribe el ID del jugador.'; return; }
    try {
      const d = await api('/api/friend/request', { token: session.token, uid });
      $('amMsg').textContent = d.rel === 'friends' ? 'Ahora son amigos.' : 'Solicitud enviada.';
      $('amId').value = '';
      loadFriends();
    } catch (e) {
      $('amMsg').textContent = e.message;
    }
  });
  document.querySelectorAll('[data-open-friends]').forEach((b) => {
    b.addEventListener('click', () => { showFlow('amigos'); loadFriends(); });
  });

  // MAPA (ciudad actual, en vivo)
  const mapCanvas = $('mapCanvas');
  const mctx = mapCanvas.getContext('2d');
  let mapZoom = 1, mapCx = 0, mapCz = 0;
  function drawMap() {
    const S = mapCanvas.width;
    const k = S / ((WORLD * 2) / mapZoom);
    const X = (x) => (x - mapCx) * k + S / 2;
    const Y = (z) => (z - mapCz) * k + S / 2;
    mctx.fillStyle = '#0b0c0a';
    mctx.fillRect(0, 0, S, S);
    // calles y líneas centrales
    mctx.fillStyle = '#26282a';
    for (let c = -5; c <= 4; c++) {
      const v = c * BLOCK + 17;
      mctx.fillRect(X(v - 7), 0, 14 * k, S);
      mctx.fillRect(0, Y(v - 7), S, 14 * k);
    }
    mctx.fillStyle = '#5d5a46';
    for (let c = -5; c <= 4; c++) {
      const v = c * BLOCK + 17;
      mctx.fillRect(X(v) - 1, 0, 2, S);
      mctx.fillRect(0, Y(v) - 1, S, 2);
    }
    // edificios (grandes, con borde) y árboles (puntos verdes)
    for (const b of colliders) {
      const w = b.x1 - b.x0, d = b.z1 - b.z0;
      if (w > 6 || d > 6) {
        const x = X(b.x0), y = Y(b.z0), ww = w * k, hh = d * k;
        mctx.fillStyle = '#3d3f44';
        mctx.fillRect(x, y, ww, hh);
        mctx.strokeStyle = '#6a6e76';
        mctx.lineWidth = 1;
        mctx.strokeRect(x + 0.5, y + 0.5, ww - 1, hh - 1);
      } else if (w <= 2 && d <= 2) {
        mctx.fillStyle = '#2c4628';
        mctx.beginPath();
        mctx.arc(X((b.x0 + b.x1) / 2), Y((b.z0 + b.z1) / 2), 2.2, 0, Math.PI * 2);
        mctx.fill();
      }
    }
    // coches
    mctx.fillStyle = '#8a8a8a';
    for (const c of cars) mctx.fillRect(X(c.x) - 4, Y(c.z) - 2, 8, 4);
    // objetos
    mctx.fillStyle = '#e8e0a0';
    for (const p of pickups) mctx.fillRect(X(p.x) - 2.5, Y(p.z) - 2.5, 5, 5);
    if (inRun()) {
      // zombis vivos
      for (const z of zombies) {
        if (z.dead) continue;
        const zx = X(z.x), zy = Y(z.z);
        mctx.fillStyle = '#000';
        mctx.beginPath();
        mctx.arc(zx, zy, 4.5, 0, Math.PI * 2);
        mctx.fill();
        mctx.fillStyle = '#ff3b3b';
        mctx.beginPath();
        mctx.arc(zx, zy, 3.2, 0, Math.PI * 2);
        mctx.fill();
      }
      // jugador: flecha que apunta hacia donde mira
      const px = X(P.x), py = Y(P.z);
      const fx = Math.sin(yaw), fy = Math.cos(yaw), L = 11, Wd = 6;
      mctx.beginPath();
      mctx.moveTo(px + fx * L, py + fy * L);
      mctx.lineTo(px - fy * Wd - fx * L * 0.4, py + fx * Wd - fy * L * 0.4);
      mctx.lineTo(px + fy * Wd - fx * L * 0.4, py - fx * Wd - fy * L * 0.4);
      mctx.closePath();
      mctx.fillStyle = '#ffffff';
      mctx.fill();
      mctx.strokeStyle = '#000';
      mctx.lineWidth = 1.5;
      mctx.stroke();
    }
  }
  document.querySelectorAll('[data-open-map]').forEach((b) => {
    b.addEventListener('click', () => {
      if (inRun()) { mapCx = P.x; mapCz = P.z; }
      showFlow('mapa');
    });
  });
  $('mapZoomIn').addEventListener('click', () => { mapZoom = Math.min(6, mapZoom * 1.5); });
  $('mapZoomOut').addEventListener('click', () => { mapZoom = Math.max(0.5, mapZoom / 1.5); });
  $('mapCenter').addEventListener('click', () => {
    mapCx = inRun() ? P.x : 0;
    mapCz = inRun() ? P.z : 0;
  });

  // Pantallas pendientes: explican qué falta, sin botones decorativos
  const PENDING_INFO = {
    MULTIJUGADOR: ['Multijugador', 'Partidas online con otros jugadores. Necesita sincronizar posiciones en tiempo real con el servidor (WebSocket). Pendiente de conectar.'],
    EVENTOS: ['Eventos', 'Eventos mundiales, invasiones y suministros con cuenta regresiva. Pendiente de crear en el servidor.'],
    MISIONES: ['Misiones', 'Misiones principales, diarias y semanales con recompensas. Pendiente de crear.'],
  };
  document.querySelectorAll('[data-pending]').forEach((b) => {
    b.addEventListener('click', () => {
      const info = PENDING_INFO[b.dataset.pending] || [b.dataset.pending, 'Pendiente.'];
      $('pdTitle').textContent = info[0].toUpperCase();
      $('pdText').textContent = info[1];
      showFlow('pendiente');
    });
  });

  // ---------- configuración ----------
  $('qualitySel').value = config.quality;
  $('qualitySel').addEventListener('change', (e) => {
    config.quality = e.target.value; saveConfig();
    $('cfgNote').textContent = 'Calidad guardada. Se aplica al reabrir la app.';
  });
  $('sensRange').value = String(config.sens);
  $('sensRange').addEventListener('input', (e) => { config.sens = Number(e.target.value); saveConfig(); });

  // ---------- bucle principal ----------
  function updatePlayer(dt) {
    let kx = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + joy.x;
    let ky = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) + joy.y;
    const m = Math.hypot(kx, ky);
    if (m > 1) { kx /= m; ky /= m; }
    const moving = m > 0.05;
    const run = (keys.ShiftLeft || input.run) && !P.crouch && moving && P.alive;
    const sp = P.crouch ? 1.8 : run ? 6.5 : 3.8;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const wx = rx * kx + fx * ky, wz = rz * kx + fz * ky;
    if (moving && P.alive) {
      const p = pushOut(P.x + wx * sp * dt, P.z + wz * sp * dt, 0.4);
      P.x = clamp(p[0], -WORLD, WORLD);
      P.z = clamp(p[1], -WORLD, WORLD);
    }
    if (jumpReq && P.grounded && P.alive) { P.vy = 7; P.grounded = false; }
    jumpReq = false;
    P.vy -= 20 * dt;
    P.y += P.vy * dt;
    if (P.y <= 0) { P.y = 0; P.vy = 0; P.grounded = true; }

    P.scale += ((P.crouch ? 0.6 : 1) - P.scale) * Math.min(1, dt * 10);
    if (moving && P.grounded) P.t += dt * sp * 2.2;
    animateHuman(human, P.t, moving && P.grounded ? (run ? 1 : 0.7) : 0, false);
    if (P.swing > 0) { human.armR.rotation.x = -2.2; P.swing -= dt; }

    human.root.position.set(P.x, P.y, P.z);
    human.root.rotation.y = yaw;
    human.root.scaling.y = P.scale;
    batMesh.setEnabled(!!equippedDef());
  }

  function updateCamera() {
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const dx = Math.sin(yaw) * cp, dy = sp, dz = Math.cos(yaw) * cp;
    if (!inRun()) {
      // lobby: el personaje queda centrado, de frente a la cámara, girando despacio
      human.root.position.set(0, 0, 0);
      human.root.rotation.y = Math.sin(performance.now() / 4000) * 0.5;
      human.root.scaling.y = 1;
      animateHuman(human, 0, 0, false);
      cam.position.set(0, 1.45, -4.6);
      cam.setTarget(new BABYLON.Vector3(0, 1.0, 0));
      return;
    }
    if (camMode === 'first') {
      const eyeH = P.crouch ? 1.0 : 1.6;
      const eye = new BABYLON.Vector3(P.x, P.y + eyeH * P.scale, P.z);
      cam.position.copyFrom(eye);
      cam.setTarget(eye.add(new BABYLON.Vector3(dx, dy, dz)));
    } else {
      const pivot = new BABYLON.Vector3(P.x, P.y + 1.4 * P.scale, P.z);
      const pos = pivot.subtract(new BABYLON.Vector3(dx, dy, dz).scale(4.2));
      if (pos.y < 0.3) pos.y = 0.3;
      cam.position.copyFrom(pos);
      cam.setTarget(pivot);
    }
  }

  const cam = new BABYLON.FreeCamera('cam', new BABYLON.Vector3(0, 10, -40), scene);
  cam.inputs.clear();
  cam.minZ = 0.05;
  cam.maxZ = 400;
  cam.fov = 0.95;

  // Zombis iniciales (todavía sin partida: se colocan en el menú)
  for (let n = 0; n < 6; n++) makeZombie();
  for (const z of zombies) reviveZombie(z);
  for (let n = 0; n < 8; n++) spawnPickup(DROPS[n % DROPS.length]);
  for (let n = 0; n < 4; n++) {
    const k = Math.floor(rr(-4, 4)), along = rr(-120, 120);
    if (rnd() < 0.5) makeCar(k * BLOCK + 17, along, 0, n);
    else makeCar(along, k * BLOCK + 17, Math.PI / 2, n);
  }
  setState('menu');
  startLoading();

  engine.runRenderLoop(() => {
    const dt = Math.min(engine.getDeltaTime() / 1000, 0.05);
    if (state === 'play') {
      if (driving) updateDriving(dt); else updatePlayer(dt);
      for (const z of zombies) updateZombie(z, dt);
      for (const p of pickups) p.mesh.rotation.y += dt * 1.5;
      if (P.meleeCd > 0) P.meleeCd -= dt;
    }
    updateCamera();
    if (mapOpen) drawMap();
    if (inRun()) {
      torch.position.set(P.x, P.y + 1.6, P.z);
      $('hpFill').style.width = P.hp + '%';
      $('weapon').textContent = driving ? 'Conduciendo' : equippedDef() ? ITEMS[equippedDef().id].name : 'Sin arma';
      $('hurt').style.opacity = String(hurtFlash * 0.9);
      hurtFlash = Math.max(0, hurtFlash - dt * 1.5);
    }
    scene.render();
  });
  window.addEventListener('resize', () => engine.resize());
  document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'play') setState('pause'); });
})();
